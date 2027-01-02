import './style.css';
import { PLAYER_COLORS } from './sim/colors';
import { drawStructure } from './render/structures';
import './menu.css';
import { TILE, worldToTile } from './engine/grid';
import { dist } from './engine/math';
import { AiController } from './sim/ai';
import type { AiDifficulty } from './sim/ai';
import { FACTIONS, FACTION_IDS, buildingDef, opposingFaction, parseFaction, unitDef } from './sim/defs';
import { createMatch } from './sim/mapgen';
import type { MapType } from './sim/mapgen';
import { activeSlots, applyTeamPreset, defaultSlotName, defaultSlots, toPlayerSetups } from './sim/match';
import {
  evaluateObjective,
  markCompleted,
  missionById,
  applyMissionTiming,
  prepareMissionWorld,
  transmissionsDue,
} from './sim/campaign';
import type { ObjectiveMemory } from './sim/campaign';
import type { Mission } from './sim/campaign';
import type { MatchConfig, Slot, TeamPreset } from './sim/match';
import type { FactionId } from './sim/types';
import { EKind, MAX_PLAYERS, TICK_RATE } from './sim/types';
import type { Entity, PlayerId } from './sim/types';
import { canEnqueueUnit, canPlaceBuilding } from './sim/production';
import { applyCommand, nearestWorker } from './sim/commands';
import type { GameCommand } from './sim/commands';
import { CHECKSUM_INTERVAL, ChecksumLedger, worldChecksum } from './sim/checksum';
import { LockstepNet, NET_BUFFER } from './net/lockstep';
import { GuestTransport, HostTransport } from './net/transport';
import type { MatchTransport } from './net/transport';
import { CampaignScreen } from './ui/campaignScreen';
import { GuestLobby, HostLobby } from './ui/lobby';
import { OpenGamesList } from './ui/openGames';
import { codeFromAddress, normalizeRoomCode } from './net/room';
import { GAME_VERSION } from './version';
import { recordResult } from './net/account';
import { bootAccount } from './ui/accountPanel';
import type { LobbyHooks } from './ui/lobby';
import { stepWorld } from './sim/step';
import type { World } from './sim/world';
import { Camera } from './render/camera';
import { Minimap } from './render/minimap';
import { Renderer } from './render/renderer';
import type { ViewState } from './render/renderer';
import { Hud } from './ui/hud';
import { AudioEngine } from './audio/sound';
import { voices } from './audio/voice';

const TICK_MS = 1000 / TICK_RATE;
/**
 * The slot this client drives. Set once per match before the Game is built —
 * in multiplayer each machine gets a different one.
 */
let PID: PlayerId = 1;

class Game {
  world: World;
  cam: Camera;
  renderer: Renderer;
  minimap: Minimap;
  hud: Hud;
  ais: AiController[];

  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  miniCanvas: HTMLCanvasElement;
  miniCtx: CanvasRenderingContext2D;

  view: ViewState = {
    pid: PID,
    selection: new Set<number>(),
    placing: null,
    placeValid: false,
    placeTileX: 0,
    placeTileY: 0,
    dragging: false,
    dragX0: 0,
    dragY0: 0,
    dragX1: 0,
    dragY1: 0,
    hoverId: -1,
    pingX: 0,
    pingY: 0,
    pingAge: 999,
    pingHostile: false,
  };

  private accumulator = 0;
  private lastFrame = 0;
  /**
   * Canvas pixels per CSS pixel. Starts at the display density (capped at 2)
   * and steps down while frames run slow: a Retina canvas is four times the
   * pixels of a plain one, and fill rate is what slows most machines down.
   */
  private renderScale = Math.min(2, window.devicePixelRatio || 1);
  private slowFrameMs = 0;
  private quickFrameMs = 0;
  private paused = false;
  private keys = new Set<string>();
  private groups = new Map<number, number[]>();
  private mouseX = 0;
  private mouseY = 0;
  private mouseInside = false;
  private dragStartedAt = 0;
  private miniDragging = false;
  private lastClickTime = 0;
  private lastClickId = -1;
  /** Middle-mouse drag panning, replacing the old WASD binding. */
  private panDragging = false;
  private panLastX = 0;
  private panLastY = 0;
  private helpOpen = false;
  private alarmEl: HTMLElement | null = null;
  private alarmOn = false;
  private alarmCheck = 0;
  private cleanups: Array<() => void> = [];
  private running = true;
  private audio = new AudioEngine();
  private menuOpen = false;
  /** Space-pause, kept separate so closing the menu doesn't unpause it. */
  private manualPause = false;
  readonly config: MatchConfig;
  /** Set when this match is a campaign mission rather than a skirmish. */
  private mission: Mission | null = null;
  private missionOutcome: 'playing' | 'won' | 'lost' = 'playing';
  /** Lockstep input coordinator. Present even solo, so one code path runs. */
  readonly net: LockstepNet;
  private transport: MatchTransport | null = null;
  private checksums = new ChecksumLedger();
  private stalling = false;
  private desyncReported = false;

  constructor(config: MatchConfig, transport: MatchTransport | null = null) {
    this.config = config;
    this.transport = transport;
    this.mission = config.missionId ? missionById(config.missionId) ?? null : null;
    PID = config.localPid;
    this.view.pid = config.localPid;

    // Human slots are the ones whose input must travel; AI slots are
    // reproduced locally from identical world state on every client.
    const humans = activeSlots(config).filter((s) => s.kind === 'human').map((s) => s.id);
    // Solo play needs no input delay, so commands land on the next tick and
    // the game stays as responsive as it was before lockstep existed.
    this.net = new LockstepNet(config.localPid, humans, humans.length > 1 ? NET_BUFFER : 0);
    if (transport) {
      transport.onFrame = (f) => this.net.receive(f);
      transport.onChecksum = (tick, pid, sum) => this.checksums.record(tick, pid, sum);
      transport.onDrop = (pid, afterTick) => {
        this.net.drop(pid, afterTick);
        this.world.notice(`${this.world.players[pid]?.name ?? `Player ${pid}`} left`, PID);
      };
    }

    this.world = createMatch({
      seed: config.seed,
      players: toPlayerSetups(config),
      mapType: config.mapType,
    });
    if (this.mission) prepareMissionWorld(this.world, this.mission, config.localPid);

    // Every AI slot gets a controller; human slots are driven by input or net.
    this.ais = activeSlots(config)
      .filter((s) => s.kind === 'ai')
      .map((s) => new AiController(s.id, s.aiDifficulty));
    if (this.mission) applyMissionTiming(this.ais, this.mission, this.world, config.localPid);

    const seed = config.seed;

    this.canvas = document.getElementById('game') as HTMLCanvasElement;
    const c = this.canvas.getContext('2d');
    if (!c) throw new Error('2D canvas unavailable');
    this.ctx = c;

    this.miniCanvas = document.getElementById('minimap') as HTMLCanvasElement;
    const mc = this.miniCanvas.getContext('2d');
    if (!mc) throw new Error('2D canvas unavailable');
    this.miniCtx = mc;

    this.cam = new Camera(this.world.grid.worldW, this.world.grid.worldH);
    this.renderer = new Renderer(this.world, seed, config.mapType);
    this.minimap = new Minimap(this.world, this.miniCanvas.width);

    this.hud = new Hud(this.world, PID, {
      onTrain: (b, u) => this.train(b, u),
      onBeginPlace: (defId) => this.beginPlace(defId),
      onCancelQueue: (b, i, defId) => this.submit({ k: 'cancelQueue', bid: b.id, index: i, defId }),
      onCancelSite: (s) => this.submit({ k: 'cancelSite', bid: s.id }),
      onStop: () => this.orderStop(),
      onHold: () => this.orderHold(),
      onAttackMove: () => this.armAttackMove(),
      onPackUp: (b) => this.submit({ k: 'pack', bid: b.id }),
      onAnchor: (b) => this.submit({ k: 'anchor', bid: b.id }),
      onCancelPhase: (b) => this.submit({ k: 'cancelPhase', bid: b.id }),
    });

    this.hud.setDebrief(this.mission?.debrief ?? null);

    this.alarmEl = document.getElementById('alarm');
    this.resize();
    const start = this.world.players[PID];
    this.cam.centerOn(start.startX, start.startY);

    this.bindEvents();
    this.lastFrame = performance.now();
    // Queue up the faction ambient music — it will start on the first user gesture.
    this.audio.startMusic(this.world.players[PID].faction);
    // Campaign dialogue comes over the radio, with the music dipping under it.
    voices.stop();
    voices.setEnabled(true);
    voices.onLineIntro = () => this.audio.radioClick();
    voices.onTalkStart = () => this.audio.duckMusic(true);
    voices.onTalkEnd = () => this.audio.duckMusic(false);
    requestAnimationFrame(this.frame);
  }

  // -- plumbing ------------------------------------------------------------

  private resize = (): void => {
    const dpr = this.renderScale;
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cam.resize(rect.width, rect.height);
  };

  /** Registers a listener and records how to remove it again. */
  private on(
    target: Window | HTMLElement,
    type: string,
    handler: EventListenerOrEventListenerObject,
    opts?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, opts);
    this.cleanups.push(() => target.removeEventListener(type, handler, opts));
  }

  private resultRecorded = false;
  private immersive = false;
  private hadSelection = false;

  /** Switches the battlefield-fills-the-screen layout on or off. */
  private setImmersive(on: boolean): void {
    this.immersive = on;
    this.byId('app')?.classList.toggle('immersive', on);
    this.byId('btn-full')?.setAttribute('aria-pressed', String(on));
    // The stage just changed size; the canvas must follow before next frame.
    this.resize();
  }

  private byId(id: string): HTMLElement | null {
    return document.getElementById(id);
  }

  private bindEvents(): void {
    this.on(window, 'resize', this.resize);

    // Browsers block AudioContext until a real gesture, so start it on the
    // first click or keypress and then stop listening.
    const unlock = () => {
      this.audio.unlock();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    this.on(window, 'pointerdown', unlock);
    this.on(window, 'keydown', unlock);

    this.on(this.canvas, 'contextmenu', (e) => e.preventDefault());
    this.on(this.canvas, 'mousedown', this.onMouseDown as EventListener);
    this.on(window, 'mousemove', this.onMouseMove as EventListener);
    this.on(window, 'mouseup', this.onMouseUp as EventListener);
    this.on(this.canvas, 'mouseenter', () => (this.mouseInside = true));
    this.on(this.canvas, 'mouseleave', () => (this.mouseInside = false));
    this.on(this.canvas, 'wheel', this.onWheel as EventListener, { passive: false });

    const active = { passive: false };
    this.on(this.canvas, 'touchstart', this.onTouchStart as EventListener, active);
    this.on(this.canvas, 'touchmove', this.onTouchMove as EventListener, active);
    this.on(this.canvas, 'touchend', this.onTouchEnd as EventListener, active);
    this.on(this.canvas, 'touchcancel', this.onTouchEnd as EventListener, active);
    this.on(this.miniCanvas, 'touchstart', this.onMiniTouch as EventListener, active);
    this.on(this.miniCanvas, 'touchmove', this.onMiniTouch as EventListener, active);

    this.on(this.miniCanvas, 'contextmenu', (e) => e.preventDefault());
    this.on(this.miniCanvas, 'mousedown', this.onMiniDown as EventListener);
    this.on(this.miniCanvas, 'mousemove', this.onMiniMove as EventListener);
    this.on(window, 'mouseup', () => {
      this.miniDragging = false;
      this.panDragging = false;
    });

    this.on(window, 'keydown', this.onKeyDown as EventListener);
    this.on(window, 'keyup', (e: Event) => {
      this.keys.delete((e as KeyboardEvent).key.toLowerCase());
    });
    // Keys can stick if the tab loses focus mid-press.
    this.on(window, 'blur', () => this.keys.clear());

    const close = this.byId('help-close');
    if (close) this.on(close, 'click', () => this.toggleHelp());

    const btnMenu = this.byId('btn-menu');
    if (btnMenu) this.on(btnMenu, 'click', () => this.toggleMenu());
    const btnHelp = this.byId('btn-help');
    if (btnHelp) this.on(btnHelp, 'click', () => this.toggleHelp());

    const btnSound = this.byId('btn-sound');
    if (btnSound) {
      this.on(btnSound, 'click', () => {
        const muted = this.audio.toggleMute();
        voices.setEnabled(!muted);
        btnSound.textContent = muted ? '\u{1F507}' : '\u{1F50A}';
        btnSound.setAttribute('aria-pressed', String(muted));
      });
    }

    // Fullscreen mode is two things at once: the battlefield layout (the
    // console folds away into small overlays, so the map fills the screen)
    // and, where the browser allows it, real fullscreen with no browser bars.
    // iPhone Safari has no page fullscreen, so there the layout does it alone.
    this.setImmersive(loadImmersive());
    const btnFull = this.byId('btn-full');
    if (btnFull) {
      this.on(btnFull, 'click', () => {
        autoFullscreenTried = true;
        const on = !this.immersive;
        this.setImmersive(on);
        saveImmersive(on);
        if (on && !isFullscreen()) enterFullscreen();
        else if (!on && isFullscreen()) toggleFullscreen();
        btnFull.blur();
      });
    }
    const fsChange = () => {
      // Some phones resize the page a beat after the change event.
      window.setTimeout(this.resize, 250);
    };
    this.on(document as unknown as HTMLElement, 'fullscreenchange', fsChange);
    this.on(document as unknown as HTMLElement, 'webkitfullscreenchange', fsChange);
    // On a phone the browser bars eat a big slice of the screen, so the first
    // tap on the battlefield goes fullscreen (once per visit: leaving it is
    // respected). Browsers only allow this from inside a tap.
    this.on(this.canvas, 'touchend', () => {
      if (autoFullscreenTried || !this.immersive || !fullscreenSupported() || isFullscreen()) return;
      autoFullscreenTried = true;
      enterFullscreen();
    });

    const resume = this.byId('gm-resume');
    if (resume) this.on(resume, 'click', () => this.toggleMenu(false));
    const gmHelp = this.byId('gm-help');
    if (gmHelp)
      this.on(gmHelp, 'click', () => {
        this.toggleMenu(false);
        this.toggleHelp();
      });
    const restart = this.byId('gm-restart');
    // A restart is local: in a match with other people it would leave them
    // waiting on a game this client no longer plays, so it is hidden there.
    if (restart) {
      restart.classList.toggle('hidden', !this.net.isSolo);
      this.on(restart, 'click', () => this.onRestart());
    }
    const quit = this.byId('gm-quit');
    if (quit) this.on(quit, 'click', () => this.onQuit());
  }

  /** Opens or closes the pause menu. Omit `open` to toggle. */
  toggleMenu(open?: boolean): void {
    this.menuOpen = open ?? !this.menuOpen;
    this.byId('gamemenu')?.classList.toggle('hidden', !this.menuOpen);
    // The menu pauses, but an explicit Space-pause stays paused on close.
    this.paused = this.menuOpen || this.manualPause;
  }

  /** Tears down listeners and halts the loop so a new match can replace it. */
  destroy(): void {
    this.running = false;
    voices.onLineIntro = voices.onTalkStart = voices.onTalkEnd = null;
    voices.stop();
    this.audio.stopMusic();
    for (const off of this.cleanups) off();
    this.cleanups.length = 0;
    this.byId('gamemenu')?.classList.add('hidden');
    this.byId('help')?.classList.add('hidden');
    this.byId('alarm')?.classList.remove('on');
    // Close the connection so the other players see a clean drop instead of
    // waiting on this client forever.
    if (this.transport) {
      this.transport.onFrame = null;
      this.transport.onChecksum = null;
      this.transport.onDrop = null;
      this.transport.close();
      this.transport = null;
    }
  }

  private canvasPos(e: MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // -- input ---------------------------------------------------------------

  private onMouseDown = (e: MouseEvent): void => {
    const p = this.canvasPos(e);

    if (e.button === 2) {
      if (this.view.placing) {
        this.view.placing = null;
        return;
      }
      // Right-click cancels an armed attack-move and gives a plain order.
      // Ctrl/Cmd + right-click forces an attack, even on your own side.
      this.setAttackMoveArmed(false);
      this.issueContextOrder(p.x, p.y, e.ctrlKey || e.metaKey);
      return;
    }
    if (e.button === 1) {
      // Middle-drag grabs the map and pulls it.
      e.preventDefault();
      this.panDragging = true;
      this.panLastX = p.x;
      this.panLastY = p.y;
      return;
    }
    if (e.button !== 0) return;

    if (this.view.placing) {
      this.tryPlace();
      return;
    }
    // A (then left-click) is the attack-move convention: the click is the
    // target, not a new selection.
    if (this.attackMoveArmed) {
      // Aimed at a unit or building, it is an attack on that target
      // whoever owns it: this is how you fire on your own team.
      this.issueContextOrder(p.x, p.y, true);
      this.setAttackMoveArmed(false);
      return;
    }

    this.view.dragging = true;
    this.view.dragX0 = p.x;
    this.view.dragY0 = p.y;
    this.view.dragX1 = p.x;
    this.view.dragY1 = p.y;
    this.dragStartedAt = performance.now();
  };

  private onMouseMove = (e: MouseEvent): void => {
    const p = this.canvasPos(e);
    this.mouseX = p.x;
    this.mouseY = p.y;
    if (this.panDragging) {
      this.cam.pan((this.panLastX - p.x) / this.cam.zoom, (this.panLastY - p.y) / this.cam.zoom);
      this.panLastX = p.x;
      this.panLastY = p.y;
      return;
    }
    if (this.view.dragging) {
      this.view.dragX1 = p.x;
      this.view.dragY1 = p.y;
    }
    this.updatePlacement(p.x, p.y);
  };

  /** Moves the building ghost under a screen point. */
  private updatePlacement(sx: number, sy: number): void {
    if (!this.view.placing) return;
    const wpt = this.cam.screenToWorld(sx, sy);
    const def = buildingDef(this.view.placing);
    this.view.placeTileX = worldToTile(wpt.x) - (def.tilesW >> 1);
    this.view.placeTileY = worldToTile(wpt.y) - (def.tilesH >> 1);
    this.view.placeValid = canPlaceBuilding(
      this.world,
      PID,
      this.view.placing,
      this.view.placeTileX,
      this.view.placeTileY,
      true,
    ).ok;
  }

  // -- touch (phones and tablets) -----------------------------------------
  //
  // Phones send no mouse events while a finger moves, so dragging needs its
  // own handlers:
  //   one-finger drag  → box-select (like left-drag)
  //   tap              → select; double-tap grabs every visible unit of a type
  //   long-press       → contextual order (like right-click)
  //   two fingers      → drag to pan the map, pinch to zoom
  //   placing building → drag the ghost, lift to place

  private touchMode: 'none' | 'one' | 'pinch' | 'done' = 'none';
  private touchId = -1;
  private touchX0 = 0;
  private touchY0 = 0;
  private touchMoved = false;
  private longPressTimer = 0;
  private pinchMidX = 0;
  private pinchMidY = 0;
  private pinchDist = 0;

  private touchPos(t: Touch): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }

  private clearLongPress(): void {
    if (this.longPressTimer) window.clearTimeout(this.longPressTimer);
    this.longPressTimer = 0;
  }

  private startPinch(e: TouchEvent): void {
    this.clearLongPress();
    this.view.dragging = false;
    this.touchMode = 'pinch';
    const a = this.touchPos(e.touches[0]);
    const b = this.touchPos(e.touches[1]);
    this.pinchMidX = (a.x + b.x) / 2;
    this.pinchMidY = (a.y + b.y) / 2;
    this.pinchDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  }

  private onTouchStart = (e: TouchEvent): void => {
    e.preventDefault();
    if (e.touches.length >= 2) {
      this.startPinch(e);
      return;
    }
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const p = this.touchPos(t);
    this.touchMode = 'one';
    this.touchId = t.identifier;
    this.touchX0 = p.x;
    this.touchY0 = p.y;
    this.touchMoved = false;
    this.mouseX = p.x;
    this.mouseY = p.y;

    if (this.view.placing) {
      this.updatePlacement(p.x, p.y);
      return;
    }
    if (this.attackMoveArmed) return;

    this.view.dragging = true;
    this.view.dragX0 = this.view.dragX1 = p.x;
    this.view.dragY0 = this.view.dragY1 = p.y;
    this.dragStartedAt = performance.now();

    // Holding still is the phone's right-click.
    this.clearLongPress();
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = 0;
      if (this.touchMode !== 'one' || this.touchMoved) return;
      this.view.dragging = false;
      this.touchMode = 'done';
      this.issueContextOrder(this.touchX0, this.touchY0);
      navigator.vibrate?.(15);
    }, 450);
  };

  private onTouchMove = (e: TouchEvent): void => {
    e.preventDefault();
    if (this.touchMode === 'pinch' && e.touches.length >= 2) {
      const a = this.touchPos(e.touches[0]);
      const b = this.touchPos(e.touches[1]);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      this.cam.pan((this.pinchMidX - mx) / this.cam.zoom, (this.pinchMidY - my) / this.cam.zoom);
      this.cam.zoomAt(mx, my, dist / this.pinchDist);
      this.pinchMidX = mx;
      this.pinchMidY = my;
      this.pinchDist = dist;
      return;
    }
    if (this.touchMode !== 'one') return;
    const t = Array.from(e.touches).find((x) => x.identifier === this.touchId);
    if (!t) return;
    const p = this.touchPos(t);
    this.mouseX = p.x;
    this.mouseY = p.y;
    if (Math.hypot(p.x - this.touchX0, p.y - this.touchY0) > 10) {
      this.touchMoved = true;
      this.clearLongPress();
    }
    if (this.view.placing) {
      this.updatePlacement(p.x, p.y);
      return;
    }
    if (this.view.dragging) {
      this.view.dragX1 = p.x;
      this.view.dragY1 = p.y;
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();
    this.clearLongPress();
    const mode = this.touchMode;
    // After a pinch (or a long-press order), wait for every finger to lift
    // so a leftover finger doesn't start a box or a tap.
    if (mode !== 'one' || e.type === 'touchcancel') {
      this.view.dragging = false;
      this.touchMode = e.touches.length === 0 ? 'none' : 'done';
      return;
    }
    this.touchMode = e.touches.length === 0 ? 'none' : 'done';

    if (this.view.placing) {
      this.tryPlace();
      return;
    }
    if (this.attackMoveArmed) {
      this.issueContextOrder(this.touchX0, this.touchY0, true);
      this.setAttackMoveArmed(false);
      return;
    }
    if (!this.view.dragging) return;
    this.view.dragging = false;
    if (!this.touchMoved) this.clickSelect(this.touchX0, this.touchY0, false);
    else this.boxSelect(false);
  };

  private onMiniTouch = (e: TouchEvent): void => {
    e.preventDefault();
    const t = e.touches[0];
    if (!t) return;
    const r = this.miniCanvas.getBoundingClientRect();
    const scale = this.miniCanvas.width / r.width;
    const wpt = this.minimap.toWorld((t.clientX - r.left) * scale, (t.clientY - r.top) * scale);
    this.cam.centerOn(wpt.x, wpt.y);
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 1) {
      this.panDragging = false;
      return;
    }
    if (e.button !== 0 || !this.view.dragging) return;
    this.view.dragging = false;
    const dx = Math.abs(this.view.dragX1 - this.view.dragX0);
    const dy = Math.abs(this.view.dragY1 - this.view.dragY0);
    const additive = e.shiftKey;

    if (dx < 5 && dy < 5 && performance.now() - this.dragStartedAt < 400) {
      this.clickSelect(this.view.dragX0, this.view.dragY0, additive);
    } else {
      this.boxSelect(additive);
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const p = this.canvasPos(e);
    this.cam.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  private onMiniDown = (e: MouseEvent): void => {
    const r = this.miniCanvas.getBoundingClientRect();
    const scale = this.miniCanvas.width / r.width;
    const wpt = this.minimap.toWorld((e.clientX - r.left) * scale, (e.clientY - r.top) * scale);
    if (e.button === 2) {
      this.issueWorldOrder(wpt.x, wpt.y, null);
      return;
    }
    this.miniDragging = true;
    this.cam.centerOn(wpt.x, wpt.y);
  };

  private onMiniMove = (e: MouseEvent): void => {
    if (!this.miniDragging) return;
    const r = this.miniCanvas.getBoundingClientRect();
    const scale = this.miniCanvas.width / r.width;
    const wpt = this.minimap.toWorld((e.clientX - r.left) * scale, (e.clientY - r.top) * scale);
    this.cam.centerOn(wpt.x, wpt.y);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const k = e.key.toLowerCase();
    this.keys.add(k);

    if (k === 'f1' || k === '?' || k === '/') {
      e.preventDefault();
      this.toggleHelp();
      return;
    }
    // M opens the menu. Escape cannot be relied on: in fullscreen the browser
    // consumes it to exit, and the page never sees the keydown at all.
    if (k === 'm') {
      e.preventDefault();
      if (this.helpOpen) this.toggleHelp();
      else this.toggleMenu();
      return;
    }
    if (k === 'escape') {
      // Only ever cancels — never opens the menu, since it may not arrive.
      if (this.helpOpen) this.toggleHelp();
      else if (this.menuOpen) this.toggleMenu(false);
      else if (this.view.placing) this.view.placing = null;
      else if (this.attackMoveArmed) this.setAttackMoveArmed(false);
      else this.view.selection.clear();
      return;
    }
    if (k === ' ') {
      e.preventDefault();
      // Space does nothing behind the pause menu, so closing the menu never
      // leaves the game silently frozen.
      if (this.menuOpen) return;
      this.manualPause = !this.manualPause;
      this.paused = this.manualPause || this.menuOpen;
      this.byId('app')?.classList.toggle('space-paused', this.manualPause);
      return;
    }

    // Control groups: Ctrl+N assigns, N recalls.
    if (/^[1-9]$/.test(k)) {
      const n = Number(k);
      if (e.ctrlKey || e.metaKey) {
        this.groups.set(n, [...this.view.selection]);
        e.preventDefault();
      } else {
        const ids = this.groups.get(n);
        if (ids) {
          this.view.selection = new Set(ids.filter((id) => this.world.get(id)));
          const first = this.world.get([...this.view.selection][0] ?? -1);
          if (first && e.shiftKey) this.cam.centerOn(first.x, first.y);
        }
      }
      return;
    }

    if (k === 'f2') {
      this.selectAllArmy();
      return;
    }
    if (k === '`') {
      this.selectIdleWorker();
      return;
    }

    // Everything else routes through the active command card.
    const ents = [...this.view.selection]
      .map((id) => this.world.get(id))
      .filter((x): x is Entity => !!x);
    const cmds = this.hud.buildCommands(ents);
    const hit = cmds.find((c) => c.key.toLowerCase() === k);
    if (hit && hit.enabled) {
      hit.action();
      e.preventDefault();
    }
  };

  // -- selection -----------------------------------------------------------

  private entityAt(sx: number, sy: number): Entity | null {
    const wpt = this.cam.screenToWorld(sx, sy);
    const fog = this.world.players[PID].fog;
    const gw = this.world.grid.w;
    let best: Entity | null = null;
    let bestD = Infinity;

    for (const e of this.world.entities) {
      if (!e.alive) continue;
      if (e.owner !== PID) {
        const v = fog[worldToTile(e.y) * gw + worldToTile(e.x)];
        if (e.kind === EKind.Unit && v !== 2) continue;
        if (v === 0) continue;
      }
      const d = dist(e.x, e.y, wpt.x, wpt.y);
      const hit = e.kind === EKind.Building ? e.radius * 1.15 : e.radius + 5;
      if (d <= hit && d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private clickSelect(sx: number, sy: number, additive: boolean): void {
    const e = this.entityAt(sx, sy);
    if (!e) {
      if (!additive) this.view.selection.clear();
      return;
    }

    // Double-clicking a unit grabs every visible unit of that type.
    const now = performance.now();
    const isDouble = now - this.lastClickTime < 350 && this.lastClickId === e.id;
    this.lastClickTime = now;
    this.lastClickId = e.id;

    if (isDouble && e.kind === EKind.Unit && e.owner === PID) {
      const b = this.cam.bounds(0);
      if (!additive) this.view.selection.clear();
      for (const o of this.world.entities) {
        if (!o.alive || o.owner !== PID || o.kind !== EKind.Unit) continue;
        if (o.defId !== e.defId) continue;
        if (o.x < b.x0 || o.x > b.x1 || o.y < b.y0 || o.y > b.y1) continue;
        this.view.selection.add(o.id);
      }
      return;
    }

    if (!additive) this.view.selection.clear();
    if (additive && this.view.selection.has(e.id)) this.view.selection.delete(e.id);
    else {
      this.view.selection.add(e.id);
      if (e.owner === PID) this.audio.play('select');
    }
  }

  private boxSelect(additive: boolean): void {
    const a = this.cam.screenToWorld(
      Math.min(this.view.dragX0, this.view.dragX1),
      Math.min(this.view.dragY0, this.view.dragY1),
    );
    const b = this.cam.screenToWorld(
      Math.max(this.view.dragX0, this.view.dragX1),
      Math.max(this.view.dragY0, this.view.dragY1),
    );
    if (!additive) this.view.selection.clear();

    // Units win over structures: dragging a box means "grab my army".
    const units: Entity[] = [];
    const buildings: Entity[] = [];
    for (const e of this.world.entities) {
      if (!e.alive || e.owner !== PID) continue;
      if (e.x < a.x || e.x > b.x || e.y < a.y || e.y > b.y) continue;
      if (e.kind === EKind.Unit) units.push(e);
      else if (e.kind === EKind.Building) buildings.push(e);
    }

    const pool = units.length > 0 ? units : buildings;
    // Prefer fighters when the box caught a mixed crowd.
    const fighters = pool.filter((e) => e.kind === EKind.Unit && !unitDef(e.defId).worker);
    const chosen = fighters.length > 0 ? fighters : pool;
    for (const e of chosen) this.view.selection.add(e.id);
  }

  private selectAllArmy(): void {
    this.view.selection.clear();
    for (const e of this.world.entities) {
      if (!e.alive || e.owner !== PID || e.kind !== EKind.Unit) continue;
      if (unitDef(e.defId).worker) continue;
      this.view.selection.add(e.id);
    }
  }

  private selectIdleWorker(): void {
    for (const e of this.world.entities) {
      if (!e.alive || e.owner !== PID || e.kind !== EKind.Unit) continue;
      if (!unitDef(e.defId).worker || e.order.kind !== 'idle') continue;
      this.view.selection = new Set([e.id]);
      this.cam.centerOn(e.x, e.y);
      return;
    }
  }

  private selectedMine(): Entity[] {
    return [...this.view.selection]
      .map((id) => this.world.get(id))
      .filter((e): e is Entity => !!e && e.owner === PID);
  }

  // -- orders --------------------------------------------------------------

  private attackMoveArmed = false;

  private armAttackMove(): void {
    if (this.selectedMine().some((e) => e.kind === EKind.Unit)) this.setAttackMoveArmed(true);
  }

  /** Arms or clears attack-move, showing the armed state as a target cursor. */
  private setAttackMoveArmed(on: boolean): void {
    this.attackMoveArmed = on;
    this.canvas.classList.toggle('attack-armed', on);
  }

  /** @param force attack the target even if it is on your own team. */
  private issueContextOrder(sx: number, sy: number, force = false): void {
    const target = this.entityAt(sx, sy);
    const wpt = this.cam.screenToWorld(sx, sy);
    this.issueWorldOrder(wpt.x, wpt.y, target, force);
  }

  /**
   * Hands a command to the lockstep layer instead of touching the world.
   *
   * Nothing in the UI may mutate the simulation directly: a click has to land
   * on the same tick on every client, so it is queued here and applied by the
   * tick loop. Local-only feedback (sounds, the move ping) still happens
   * immediately, because it is presentation and never feeds back into the sim.
   */
  private submit(cmd: GameCommand): void {
    this.net.submit(cmd);
  }

  private issueWorldOrder(wx: number, wy: number, target: Entity | null, force = false): void {
    const mine = this.selectedMine();
    if (mine.length === 0) return;

    // Right-clicking with only structures selected sets the rally point.
    const units = mine.filter((e) => e.kind === EKind.Unit);
    const buildings = mine.filter((e) => e.kind === EKind.Building);
    if (units.length === 0 && buildings.length > 0) {
      const walking = buildings.filter((b) => b.mobility === 'walking');
      for (const b of walking) this.submit({ k: 'relocate', bid: b.id, x: wx, y: wy });
      const rest = buildings.filter((b) => b.mobility !== 'walking');
      if (rest.length) this.submit({ k: 'rally', ids: rest.map((b) => b.id), x: wx, y: wy });
      this.ping(wx, wy, false);
      return;
    }

    const hostile = !!target && this.world.isHostile(PID, target.owner);
    // Friendly fire only when asked for, and only at a real target (not at
    // scrap or crystals, and not a unit ordered to shoot only itself).
    const friendlyFire =
      force &&
      !!target &&
      !hostile &&
      target.kind !== EKind.Resource &&
      !(units.length === 1 && units[0].id === target.id);
    this.ping(wx, wy, hostile || friendlyFire);
    if (friendlyFire) this.world.notice('Friendly fire!', PID);

    this.submit({
      k: 'order',
      ids: units.map((e) => e.id),
      x: wx,
      y: wy,
      targetId: target ? target.id : -1,
      attackMove: this.attackMoveArmed && !friendlyFire,
      ...(friendlyFire ? { force: true } : {}),
    });
    this.setAttackMoveArmed(false);
  }

  private ping(x: number, y: number, hostile: boolean): void {
    this.view.pingX = x;
    this.view.pingY = y;
    this.view.pingAge = 0;
    this.view.pingHostile = hostile;
  }

  private orderStop(): void {
    const ids = this.selectedMine().filter((e) => e.kind === EKind.Unit).map((e) => e.id);
    if (ids.length) this.submit({ k: 'stop', ids });
  }

  private orderHold(): void {
    const ids = this.selectedMine().filter((e) => e.kind === EKind.Unit).map((e) => e.id);
    if (ids.length) this.submit({ k: 'hold', ids });
  }

  private train(building: Entity, unitId: string): void {
    // Affordability is re-checked when the command lands, but checking here
    // too keeps the "can't afford that" click feeling instant rather than
    // silently doing nothing for a few ticks.
    const preview = canEnqueueUnit(this.world, building, unitId);
    if (!preview.ok) {
      this.audio.play('denied');
      if (preview.reason) this.world.notice(preview.reason, PID);
      return;
    }
    this.audio.play('select');
    this.submit({ k: 'train', bid: building.id, unit: unitId });
  }

  private beginPlace(defId: string): void {
    this.view.placing = defId;
    const wpt = this.cam.screenToWorld(this.mouseX, this.mouseY);
    const def = buildingDef(defId);
    this.view.placeTileX = worldToTile(wpt.x) - (def.tilesW >> 1);
    this.view.placeTileY = worldToTile(wpt.y) - (def.tilesH >> 1);
  }

  private tryPlace(): void {
    const defId = this.view.placing;
    if (!defId) return;
    const workers = this.selectedMine().filter(
      (e) => e.kind === EKind.Unit && unitDef(e.defId).worker,
    );
    if (workers.length === 0) {
      this.world.notice('Select a worker first', PID);
      this.view.placing = null;
      return;
    }
    // Explored-ground is a local rule: it depends on this player's fog, which
    // no other client shares, so it is checked here and never in the command.
    const check = canPlaceBuilding(
      this.world,
      PID,
      defId,
      this.view.placeTileX,
      this.view.placeTileY,
      true,
    );
    if (!check.ok) {
      this.audio.play('denied');
      this.world.notice(check.reason ?? 'Cannot build there', PID);
      return;
    }
    // Send the closest worker; the rest keep mining. The choice is made here
    // and travels in the command, because picking it independently on each
    // client would iterate a Set whose order is not shared.
    // Prefer a worker that is not already building: taking the builder off
    // its site would leave that site half-finished with nobody on it.
    const free = workers.filter((e) => e.order.kind !== 'build');
    const builder = nearestWorker(free.length > 0 ? free : workers, this.view.placeTileX, this.view.placeTileY);
    if (!builder) return;

    this.audio.play('place');
    this.submit({
      k: 'place',
      defId,
      tx: this.view.placeTileX,
      ty: this.view.placeTileY,
      builder: builder.id,
    });
    this.view.placing = null;
  }

  // -- loop ----------------------------------------------------------------

  /**
   * Flags when anything hostile is inside the player's base. Without this you
   * only notice a raid once the buildings are already gone.
   */
  private updateAlarm(): void {
    if (this.alarmCheck-- > 0) return;
    this.alarmCheck = 20;

    const w = this.world;
    let threatened = false;
    for (const e of w.entities) {
      if (!e.alive || e.owner !== PID || e.kind !== EKind.Building) continue;
      const ids = w.near(e.x, e.y, TILE * 9);
      for (let i = 0; i < ids.length; i++) {
        const o = w.byId.get(ids[i]);
        if (!o || !o.alive || o.owner === 0 || o.owner === PID) continue;
        if (o.kind === EKind.Resource) continue;
        threatened = true;
        break;
      }
      if (threatened) break;
    }

    if (threatened !== this.alarmOn) {
      this.alarmOn = threatened;
      this.alarmEl?.classList.toggle('on', threatened);
      if (threatened) {
        this.audio.play('alert');
        w.notice('Your base is under attack', PID);
      }
    }
  }

  private toggleHelp(): void {
    this.helpOpen = !this.helpOpen;
    const el = document.getElementById('help');
    if (el) el.classList.toggle('hidden', !this.helpOpen);
  }

  private panCamera(dtMs: number): void {
    const speed = (900 / this.cam.zoom) * (dtMs / 1000);
    let dx = 0;
    let dy = 0;
    // Arrows only — W/A/S/D are command hotkeys (attack-move, stop, train),
    // and binding them to the camera as well made both fire at once.
    if (this.keys.has('arrowleft')) dx -= speed;
    if (this.keys.has('arrowright')) dx += speed;
    if (this.keys.has('arrowup')) dy -= speed;
    if (this.keys.has('arrowdown')) dy += speed;

    // Edge scrolling, but only while the pointer is over the battlefield.
    if (this.mouseInside && !this.view.dragging) {
      const margin = 18;
      if (this.mouseX < margin) dx -= speed;
      if (this.mouseX > this.cam.viewW - margin) dx += speed;
      if (this.mouseY < margin) dy -= speed;
      if (this.mouseY > this.cam.viewH - margin) dy += speed;
    }
    if (dx !== 0 || dy !== 0) this.cam.pan(dx, dy);
  }

  private onRestart(): void {
    if (!this.net.isSolo) return;
    const cfg = this.config;
    this.destroy();
    // Same roster and map, fresh seed.
    startMatch({ ...cfg, seed: (Math.random() * 0xffffffff) >>> 0 });
  }

  private onQuit(): void {
    this.destroy();
    document.getElementById('app')?.classList.add('hidden');
    document.getElementById('menu')?.classList.remove('hidden');
  }

  /**
   * Advances the simulation by exactly one tick, or refuses.
   *
   * This is the lockstep gate. The local player's input for tick T+buffer is
   * sealed first, then T may only run once every live player's input for T is
   * in hand. Returning false means someone is lagging and the whole match
   * waits — that is the trade lockstep makes: perfectly identical worlds, at
   * the speed of the slowest connection.
   */
  private advanceOneTick(): boolean {
    const t = this.world.tick;
    // Returns null when this tick was already sealed, which happens on every
    // retry while stalled. An empty frame is still worth sending: it is how
    // the other clients learn they are allowed to advance.
    const frame = this.net.commit(t);
    if (frame) this.transport?.sendFrame(frame);
    if (!this.net.canAdvance(t)) return false;

    // Commands are applied before the tick they belong to, in player order,
    // so every client performs them in the same sequence.
    for (const input of this.net.drain(t)) {
      for (const cmd of input.cmds) applyCommand(this.world, input.pid, cmd);
    }

    stepWorld(this.world, this.ais);
    this.checkMission();
    this.verifyChecksum();
    return true;
  }

  /**
   * Compares world hashes with the other clients at a fixed interval.
   *
   * Without this a divergence is invisible — both players keep playing their
   * own private version of the match and only notice when the results stop
   * making sense.
   */
  /**
   * Resolves a campaign mission's own win and loss conditions.
   *
   * A mission can be won without wiping the map — surviving a timer, hitting a
   * quota — so this runs alongside the normal last-team-standing check rather
   * than replacing it. Losing is still losing: if the player is eliminated the
   * mission is failed regardless of progress.
   */
  private checkMission(): void {
    const mission = this.mission;
    if (!mission || this.missionOutcome !== 'playing') return;

    // The match ended on its own (one team left standing). Wiping out every
    // enemy wins the mission even if the objective counter was not finished.
    const myTeam = this.world.players[PID].team;
    if (this.world.winner !== 0) {
      if (this.world.winnerTeam === myTeam && !this.world.players[PID].defeated) {
        this.missionOutcome = 'won';
        markCompleted(mission.id);
      } else {
        this.missionOutcome = 'lost';
      }
      return;
    }
    if (this.world.tick % 15 !== 0) return;

    if (this.world.players[PID].defeated) {
      this.missionOutcome = 'lost';
      // Hand the win to an enemy, never to an ally: the banner reads victory
      // or defeat from the winning team.
      const foe = this.world.playerIds.find((p) => this.world.players[p].team !== myTeam && !this.world.players[p].defeated)
        ?? this.world.playerIds.find((p) => this.world.players[p].team !== myTeam);
      this.world.winner = foe ?? PID;
      this.world.winnerTeam = foe !== undefined ? this.world.players[foe].team : -1;
      return;
    }

    // Radio chatter. checkMission runs every few ticks, so look back over the
    // whole gap rather than only at this exact tick.
    for (const t of transmissionsDue(mission, this.lastRadioTick, this.world.tick)) {
      this.hud.showTransmission(t.from, t.text);
      // The speaker is heard over the radio; without speech, a chime.
      if (voices.supported && !this.audio.isMuted) voices.say(t.from, t.text);
      else this.audio.play('alert');
    }
    this.lastRadioTick = this.world.tick;

    const state = evaluateObjective(this.world, PID, mission.objective, this.world.tick, this.objectiveMemory);
    this.objectiveProgress = state.progress;
    if (state.complete) {
      this.missionOutcome = 'won';
      markCompleted(mission.id);
      // Ending the world the same way a skirmish does reuses the whole
      // victory banner and teardown path.
      this.world.winner = PID;
      this.world.winnerTeam = this.world.players[PID].team;
    }
  }

  private objectiveProgress = '';
  private lastRadioTick = 0;
  private objectiveMemory: ObjectiveMemory = {};

  private verifyChecksum(): void {
    if (this.net.isSolo) return;
    if (this.world.tick % CHECKSUM_INTERVAL !== 0) return;
    const sum = worldChecksum(this.world);
    this.transport?.broadcastChecksum(this.world.tick, sum);
    const verdict = this.checksums.record(this.world.tick, PID, sum);
    if (verdict.desynced && !this.desyncReported) {
      this.desyncReported = true;
      this.world.notice('Desync detected — the match is out of sync', PID);
      this.audio.play('alert');
    }
  }

  /**
   * Says who the match is waiting for, but only once a stall has lasted a
   * second. Short hitches are normal on a real connection, and a notice for
   * each one made the game feel far choppier than it was.
   */
  private updateStallNotice(stalled: boolean, now: number): void {
    if (!stalled) {
      this.stalling = false;
      this.stallSince = 0;
      return;
    }
    if (!this.stallSince) this.stallSince = now;
    if (this.stalling || now - this.stallSince < 1000) return;
    this.stalling = true;
    const who = this.net
      .waitingOn(this.world.tick)
      .map((p) => this.world.players[p]?.name ?? `Player ${p}`)
      .join(', ');
    if (who) this.world.notice(`Waiting for ${who}…`, PID);
  }

  private stallSince = 0;
  private delayCheckAt = 0;
  private delayLowSince = 0;

  /**
   * Sizes the multiplayer input delay to the measured connection.
   *
   * A fixed delay is either too long on a fast link (sluggish orders) or too
   * short on a slow one: then every tick waits for frames that are still in
   * flight, and the match stutters for everybody. The delay covers the worst
   * round trip in the match plus a tick of slack, capped at half a second. It
   * rises at once when the link slows and falls one tick every two calm
   * seconds, so a single spike cannot make it bounce.
   */
  private tuneInputDelay(now: number): void {
    if (this.net.isSolo || !this.transport || now - this.delayCheckAt < 500) return;
    this.delayCheckAt = now;
    const ms = this.transport.latencyMs;
    if (ms <= 0) return; // Not measured yet: keep the starting delay.
    const want = Math.max(3, Math.min(15, Math.ceil(ms / TICK_MS) + 1));
    const cur = this.net.buffer;
    if (want > cur) {
      this.net.setBuffer(want);
      this.delayLowSince = 0;
    } else if (want < cur) {
      if (!this.delayLowSince) this.delayLowSince = now;
      else if (now - this.delayLowSince > 2000) {
        this.net.setBuffer(cur - 1);
        this.delayLowSince = now;
      }
    } else {
      this.delayLowSince = 0;
    }
  }

  /**
   * Drops the render resolution a step after about two seconds of frames
   * slower than ~40 fps. It never steps back up: bouncing between levels
   * would be worse than either one.
   */
  private adaptResolution(rawDt: number): void {
    // Tab switches and one-off hitches say nothing about steady speed.
    if (rawDt > 150 || this.paused) return;
    if (rawDt > 25) {
      this.slowFrameMs += rawDt;
    } else {
      this.quickFrameMs += rawDt;
      // A run of good frames forgives the odd slow one.
      if (this.quickFrameMs > 1000) {
        this.slowFrameMs = Math.max(0, this.slowFrameMs - 500);
        this.quickFrameMs = 0;
      }
    }
    if (this.slowFrameMs < 2000) return;
    this.slowFrameMs = 0;
    this.quickFrameMs = 0;
    const steps = [2, 1.5, 1.25, 1];
    const next = steps.find((s) => s < this.renderScale - 0.01);
    if (next === undefined) return;
    this.renderScale = next;
    this.resize();
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    const rawDt = now - this.lastFrame;
    const dtMs = Math.min(120, rawDt);
    this.lastFrame = now;
    this.adaptResolution(rawDt);
    this.tuneInputDelay(now);

    this.panCamera(dtMs);

    if (!this.paused && this.world.winner === 0) {
      this.accumulator += dtMs;
      // Cap catch-up so a background tab does not stall on resume.
      let steps = 0;
      let stalled = false;
      while (this.accumulator >= TICK_MS && steps < 5) {
        if (!this.advanceOneTick()) {
          stalled = true;
          break;
        }
        this.accumulator -= TICK_MS;
        steps++;
        this.view.pingAge++;
      }
      // A stall means a peer's input has not arrived. Hold the clock where it
      // is rather than letting the accumulator pile up, or the moment their
      // frame lands we would fast-forward through several ticks at once.
      if (stalled) this.accumulator = Math.min(this.accumulator, TICK_MS);
      else if (steps === 5) this.accumulator = 0;
      this.updateStallNotice(stalled, now);
    }

    // Count the result once, when the match is decided.
    if (!this.resultRecorded && this.world.winner !== 0) {
      this.resultRecorded = true;
      const me = this.world.players[PID];
      const won = this.world.winnerTeam === me.team && !me.defeated;
      recordResult(won, !this.net.isSolo);
    }

    // Drop dead entities from the selection.
    for (const id of [...this.view.selection]) {
      if (!this.world.get(id)) this.view.selection.delete(id);
    }

    this.updateAlarm();

    // Drain whatever the simulation raised this frame. The engine throttles
    // each cue type itself, so a big battle thins out instead of clipping.
    const cues = this.world.soundQueue;
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      // Owner 0 is a world event; everything else is private to that player.
      if (c.owner === 0 || c.owner === PID) this.audio.play(c.id);
    }
    cues.length = 0;

    const alpha = Math.max(0, Math.min(1, this.accumulator / TICK_MS));
    this.renderer.render(this.ctx, this.cam, this.view, alpha, now);
    this.minimap.render(this.miniCtx, this.cam, PID);
    this.hud.setObjective(
      this.mission ? { text: this.mission.objective.text, progress: this.objectiveProgress } : null,
    );
    this.hud.setFirstSteps(!this.mission);
    this.hud.update(this.view.selection, this.world.tick);
    const hasSel = this.view.selection.size > 0;
    if (hasSel !== this.hadSelection) {
      this.hadSelection = hasSel;
      this.byId('app')?.classList.toggle('has-sel', hasSel);
    }

    requestAnimationFrame(this.frame);
  };
}

// --- boot -------------------------------------------------------------------

/** The live match, so Restart can tear the old one down cleanly. */
let current: Game | null = null;

// -- fullscreen ----------------------------------------------------------------
//
// Safari on iPad still only has the webkit-prefixed calls; iPhone Safari has
// none for pages at all (the home-screen meta tags in index.html cover it).

type FsDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
  webkitFullscreenEnabled?: boolean;
};
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

let autoFullscreenTried = false;

const IMMERSIVE_KEY = 'ashfall.fullscreenMode';

/**
 * The saved choice, or on by default for phones: a short touch screen is
 * where the console costs the most battlefield.
 */
function loadImmersive(): boolean {
  try {
    const saved = localStorage.getItem(IMMERSIVE_KEY);
    if (saved === '1') return true;
    if (saved === '0') return false;
  } catch {
    // Storage blocked (private mode, sandboxed host): fall through.
  }
  return matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) <= 540;
}

function saveImmersive(on: boolean): void {
  try {
    localStorage.setItem(IMMERSIVE_KEY, on ? '1' : '0');
  } catch {
    // Not saved; the default applies next time.
  }
}

function fullscreenSupported(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

function isFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

function enterFullscreen(): void {
  const el = document.documentElement as FsEl;
  const done = () => {
    // Landscape suits the battlefield; most browsers only allow the lock
    // while fullscreen, and desktop ones refuse it — both are fine.
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    o?.lock?.('landscape').catch(() => {});
  };
  try {
    if (el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).then(done, () => {});
    else el.webkitRequestFullscreen?.();
  } catch {
    // Refused (not from a tap, or blocked by the page's host): stay windowed.
  }
}

function toggleFullscreen(): void {
  if (!isFullscreen()) {
    enterFullscreen();
    return;
  }
  const d = document as FsDoc;
  if (d.exitFullscreen) d.exitFullscreen().catch(() => {});
  else d.webkitExitFullscreen?.();
}

/** Boots a match from a fully-resolved roster. */
export function startMatch(config: MatchConfig, transport: MatchTransport | null = null): void {
  document.getElementById('menu')?.classList.add('hidden');
  document.getElementById('lobby')?.classList.add('hidden');
  document.getElementById('app')?.classList.remove('hidden');
  current?.destroy();
  current = new Game(config, transport);
  // Dev-only handle, so a match can be inspected or driven from the console.
  if (import.meta.env.DEV) {
    (window as unknown as { __ashfall?: unknown }).__ashfall = current;
  }
}

/**
 * Picks a faction for an AI slot at random.
 *
 * Rolled per slot rather than per match, so a four-player game can field any
 * mix. The slot index seeds the fallback so that if the roll keeps landing on
 * the player's own faction the table still ends up varied rather than a
 * mirror match.
 */
function randomAiFaction(playerFaction: FactionId, slotId: number): FactionId {
  const roll = FACTION_IDS[Math.floor(Math.random() * FACTION_IDS.length)];
  return roll ?? opposingFaction(playerFaction, slotId - 1);
}

/**
 * Builds a skirmish roster from the front-page controls: you in slot 1, AI in
 * every other open slot, teams laid out by the chosen preset.
 */
function startGame(
  playerFaction: FactionId,
  diff: AiDifficulty,
  mapType: MapType = 'ashfall',
  playerCount = 2,
  preset: TeamPreset = 'ffa',
): void {
  const count = Math.max(2, Math.min(MAX_PLAYERS, playerCount));

  const slots: Slot[] = defaultSlots().map((s) => {
    if (s.id === 1) {
      return { ...s, kind: 'human' as const, faction: playerFaction, aiDifficulty: diff, name: 'You' };
    }
    if (s.id <= count) {
      // Each AI rolls its own faction, so two matches with the same settings
      // are not the same matchup. Opponents are still never all identical:
      // the deterministic spread is used as a floor when the roll repeats.
      const faction = randomAiFaction(playerFaction, s.id);
      return {
        ...s,
        kind: 'ai' as const,
        faction,
        aiDifficulty: diff,
        name: defaultSlotName(s.id, 'ai', diff),
      };
    }
    return { ...s, kind: 'closed' as const };
  });

  applyTeamPreset(slots, preset);

  startMatch({
    seed: (Math.random() * 0xffffffff) >>> 0,
    mapType,
    localPid: 1,
    slots,
  });
}

function boot(): void {
  bootAccount();
  const ver = document.getElementById('game-version');
  if (ver) ver.textContent = `v${GAME_VERSION}`;
  const startBtn = document.getElementById('start') as HTMLButtonElement | null;
  const factions = document.getElementById('faction');
  const diffSel = document.getElementById('difficulty') as HTMLSelectElement | null;
  if (!startBtn || !factions || !diffSel) return;

  // Build the faction menu from the data table, so adding a faction to
  // FACTIONS is enough to make it playable — the menu cannot drift out of date.
  for (const id of FACTION_IDS) {
    const choice = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'faction';
    radio.value = id;
    radio.checked = id === FACTION_IDS[0];
    const card = document.createElement('span');
    card.className = 'faction-card';
    // The faction's HQ, drawn by the same painter the battlefield uses.
    const icon = document.createElement('canvas');
    icon.className = 'faction-icon';
    icon.width = icon.height = 116;
    icon.setAttribute('aria-hidden', 'true');
    const ictx = icon.getContext('2d');
    if (ictx) {
      ictx.translate(58, 58);
      ictx.scale(1.15, 1.15);
      drawStructure(ictx, FACTIONS[id].style, {
        look: 'hq', w: 93, h: 93, pal: PLAYER_COLORS[1], phase: 1, facing: 0, walking: false,
      });
    }
    const sp = FACTIONS[id].specialty;
    const perk = document.createElement('small');
    perk.className = 'faction-perk';
    perk.textContent = `${sp.name}: ${sp.text}`;
    card.append(icon, FACTIONS[id].name, perk);
    choice.append(radio, card);
    factions.append(choice);
  }

  const mapSel = document.getElementById('maptype') as HTMLSelectElement;
  const mapNotes: Record<MapType, string> = {
    ashfall: 'Scattered rock and a diagonal ridge.',
    canyon: 'A deep gorge with two crossings.',
    archipelago: 'Island bases linked by narrow bridges.',
    fortress: 'Walled bases with one entrance each.',
    crater: 'A cliff-ringed crater with one breach per base. The richest ground is inside.',
    glacier: 'A frozen lake slows every army crossing the middle.',
    highlands: 'Mesas split the map into lanes. Flanks and chokepoints everywhere.',
  };
  const difficultyNotes: Record<AiDifficulty, string> = {
    recruit: 'For learning: a small, slow army. First attack around minute 7, always announced.',
    cadet: 'Easy: builds an army and attacks in announced waves with breaks between.',
    veteran: 'Normal: expands, researches and attacks regularly. Waves are announced.',
    warlord: 'Hard: fast expansion, counters your army, attacks without warning.',
    nightmare: 'Expert: Warlord tactics plus a +25% mining bonus.',
  };
  const updateNotes = (): void => {
    document.getElementById('map-note')!.textContent = mapNotes[mapSel.value as MapType];
    document.getElementById('difficulty-note')!.textContent = difficultyNotes[diffSel.value as AiDifficulty];
  };
  mapSel.addEventListener('change', updateNotes);
  diffSel.addEventListener('change', updateNotes);
  updateNotes();
  const playersSel = document.getElementById('players') as HTMLSelectElement | null;
  const teamsSel = document.getElementById('teams') as HTMLSelectElement | null;

  // Free-for-all is meaningless with two players, and pairs need an even
  // table — keep the two menus honest about each other.
  const syncTeams = (): void => {
    if (!teamsSel || !playersSel) return;
    const n = Number(playersSel.value);
    teamsSel.disabled = n < 3;
    if (n < 3) teamsSel.value = 'ffa';
  };
  playersSel?.addEventListener('change', syncTeams);
  syncTeams();

  startBtn.addEventListener('click', () => {
    startGame(
      parseFaction(factions.querySelector<HTMLInputElement>('input:checked')!.value),
      diffSel.value as AiDifficulty,
      (mapSel?.value ?? 'ashfall') as MapType,
      Number(playersSel?.value ?? 2),
      (teamsSel?.value ?? 'ffa') as TeamPreset,
    );
  });

  // Play with no decisions at all. Everything the setup panel offers still
  // exists — it is just no longer in the way of someone who only wants to
  // start a game. A one-on-one against the gentlest opponent on the most
  // open map is the easiest thing to learn the controls on.
  document.getElementById('quick')?.addEventListener('click', () => {
    startGame(FACTION_IDS[0], 'recruit', 'ashfall', 2, 'ffa');
  });

  // --- screen navigation ---------------------------------------------------
  const screens = ['home', 'campaign', 'skirmish'];
  const show = (name: string): void => {
    voices.stop();
    for (const s of screens) {
      document.getElementById(`screen-${s}`)?.classList.toggle('hidden', s !== name);
    }
    if (name === 'campaign') campaign?.render();
  };
  for (const btn of document.querySelectorAll<HTMLElement>('[data-go]')) {
    btn.addEventListener('click', () => show(btn.dataset.go!));
  }

  const campaign = (() => {
    const list = document.getElementById('mission-list');
    const brief = document.getElementById('briefing');
    if (!list || !brief) return null;
    return new CampaignScreen(list, brief, document.getElementById('campaign-reset'), {
      onLaunch: (cfg) => startMatch(cfg),
    });
  })();

  // A finished campaign mission reloads here to pick the next one.
  const back = /^#campaign(?:-(\w+))?$/.exec(location.hash);
  if (back) {
    history.replaceState(null, '', location.pathname + location.search);
    if (back[1]) campaign?.openFaction(back[1]);
    show('campaign');
  }

  bootMultiplayer();
}

// ---------------------------------------------------------------------------
// Multiplayer connect UI
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Multiplayer lobby
// ---------------------------------------------------------------------------

/**
 * Wires the lobby UI to the lockstep transports.
 *
 * Both sides end up calling startMatch with the SAME MatchConfig apart from
 * localPid. That is the whole contract: identical seed, identical roster,
 * identical map — then the simulations only have to agree about input.
 */
function bootMultiplayer(): void {
  const mpBtn = document.getElementById('btn-mp');
  const mpPanel = document.getElementById('mp-panel');
  if (!mpBtn || !mpPanel) return;

  const mpCancel = document.getElementById('mp-cancel');
  const mpHostFlow = document.getElementById('mp-host-flow');
  const mpHostBtn = document.getElementById('mp-host-btn');
  const mpJoinBtn = document.getElementById('mp-join-btn');
  const mpHostSteps = document.getElementById('mp-host-steps');
  const mpJoinSteps = document.getElementById('mp-join-steps');

  const el = (id: string) => document.getElementById(id);
  const ta = (id: string) => document.getElementById(id) as HTMLTextAreaElement | null;

  const showPanel = (): void => {
    mpPanel.classList.remove('hidden');
    mpHostSteps?.classList.add('hidden');
    mpJoinSteps?.classList.add('hidden');
    mpHostFlow?.classList.remove('hidden');
  };
  const hidePanel = (): void => mpPanel.classList.add('hidden');

  mpBtn.addEventListener('click', showPanel);
  mpCancel?.addEventListener('click', hidePanel);

  const settings = () => ({
    mapType: ((document.getElementById('maptype') as HTMLSelectElement | null)?.value ??
      'ashfall') as MapType,
    diff: ((document.getElementById('difficulty') as HTMLSelectElement | null)?.value ??
      'veteran') as AiDifficulty,
  });

  const hooks: LobbyHooks = {
    onHostStart: (config, peers) => {
      const transport = new HostTransport(config.localPid);
      for (const [pid, peer] of peers) transport.addGuest(pid, peer);
      hidePanel();
      startMatch(config, transport);
    },
    onGuestStart: (config, peer, hostPid) => {
      const transport = new GuestTransport(peer, config.localPid, hostPid);
      hidePanel();
      startMatch(config, transport);
    },
  };

  // ---- Host ----
  let hostLobby: HostLobby | null = null;
  const openHost = (): HostLobby | null => {
    mpHostFlow?.classList.add('hidden');
    mpJoinSteps?.classList.add('hidden');
    mpHostSteps?.classList.remove('hidden');
    if (hostLobby) return hostLobby; // Keep the roster if they go back and forth.
    const slots = el('mp-slots');
    const invite = el('mp-invite');
    const inviteWho = el('mp-invite-who');
    const offer = ta('mp-offer-box');
    const answer = ta('mp-answer-box');
    const connect = el('mp-host-connect');
    const status = el('mp-host-status');
    const start = el('mp-start');
    if (!slots || !invite || !inviteWho || !offer || !answer || !connect || !status || !start) return null;
    hostLobby = new HostLobby(
      {
        slots,
        invite,
        inviteWho,
        offer,
        answer,
        connect,
        status,
        start,
        roomCode: el('mp-room-code'),
        roomNote: el('mp-room-note'),
        roomCopy: el('mp-room-copy'),
        roomShare: el('mp-room-share'),
        listPublic: el('mp-public') as HTMLInputElement | null,
        mapLabel: (map) =>
          (document.querySelector(`#maptype option[value="${map}"]`) as HTMLOptionElement | null)?.text ?? map,
      },
      hooks,
      settings,
    );
    return hostLobby;
  };
  mpHostBtn?.addEventListener('click', () => void openHost());

  el('mp-offer-copy')?.addEventListener('click', () => {
    void navigator.clipboard.writeText(ta('mp-offer-box')?.value ?? '');
  });

  // ---- Guest ----
  let guestLobby: GuestLobby | null = null;
  const openJoin = (): GuestLobby | null => {
    mpHostFlow?.classList.add('hidden');
    mpJoinSteps?.classList.remove('hidden');
    const offer = ta('mp-join-offer');
    const answer = ta('mp-join-answer');
    const status = el('mp-join-status');
    if (!offer || !answer || !status) return null;
    guestLobby ??= new GuestLobby(
      { offer, answer, step2: el('mp-join-step2'), copy: el('mp-join-copy'), status },
      hooks,
    );
    return guestLobby;
  };
  const joinByCode = (code: string): void => {
    if (codeInput) codeInput.value = code;
    void openJoin()?.joinRoom(code);
  };
  const openRoot = el('mp-open');
  const openList = el('mp-open-list');
  const quick = el('mp-quick') as HTMLButtonElement | null;
  const openGames =
    openRoot && openList && quick
      ? new OpenGamesList({ root: openRoot, list: openList, quick, status: el('mp-join-status') }, joinByCode, () => {
          // Nobody to join: host an open game so the next Quick match lands here.
          guestLobby?.leave();
          openHost()?.listPublicly('No open games were waiting, so this one is listed. Anyone pressing Quick match lands here.');
        })
      : null;
  mpJoinBtn?.addEventListener('click', () => {
    openJoin();
    openGames?.start();
    (el('mp-join-code') as HTMLInputElement | null)?.focus();
  });
  const codeInput = el('mp-join-code') as HTMLInputElement | null;
  el('mp-join-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normalizeRoomCode(codeInput?.value ?? '');
    const status = el('mp-join-status');
    if (!code) {
      if (status) {
        status.textContent = 'Room codes are 5 letters and numbers, like K7QPX.';
        status.className = 'mp-status err';
      }
      return;
    }
    if (codeInput) codeInput.value = code;
    codeInput?.blur();
    void openJoin()?.joinRoom(code);
  });

  // An invite link (?join=CODE) goes straight to joining that room.
  const linked = codeFromAddress();
  if (linked) {
    history.replaceState(null, '', location.pathname);
    showPanel();
    joinByCode(linked);
    openGames?.start();
  }

  el('mp-join-accept')?.addEventListener('click', () => void guestLobby?.join());
  el('mp-join-copy')?.addEventListener('click', () => {
    void navigator.clipboard.writeText(ta('mp-join-answer')?.value ?? '');
  });
}

boot();
