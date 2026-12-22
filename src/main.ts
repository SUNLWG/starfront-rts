import './style.css';
import { TILE, worldToTile } from './engine/grid';
import { dist } from './engine/math';
import { AiController } from './sim/ai';
import type { AiDifficulty } from './sim/ai';
import { FACTIONS, FACTION_IDS, buildingDef, opposingFaction, parseFaction, unitDef } from './sim/defs';
import { createMatch } from './sim/mapgen';
import type { MapType } from './sim/mapgen';
import { activeSlots, applyTeamPreset, defaultSlotName, defaultSlots, toPlayerSetups } from './sim/match';
import type { MatchConfig, Slot, TeamPreset } from './sim/match';
import type { FactionId } from './sim/types';
import { EKind, MAX_PLAYERS, TICK_RATE } from './sim/types';
import type { Entity, PlayerId } from './sim/types';
import {
  cancelConstruction,
  cancelQueueItem,
  canPlaceBuilding,
  enqueueUnit,
  placeBuilding,
} from './sim/production';
import { stepWorld } from './sim/step';
import { clearPath, setMoveTarget } from './sim/units';
import type { World } from './sim/world';
import { Camera } from './render/camera';
import { Minimap } from './render/minimap';
import { Renderer } from './render/renderer';
import type { ViewState } from './render/renderer';
import { Hud } from './ui/hud';
import { AudioEngine } from './audio/sound';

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

  constructor(config: MatchConfig) {
    this.config = config;
    PID = config.localPid;
    this.view.pid = config.localPid;

    this.world = createMatch({
      seed: config.seed,
      players: toPlayerSetups(config),
      mapType: config.mapType,
    });

    // Every AI slot gets a controller; human slots are driven by input or net.
    this.ais = activeSlots(config)
      .filter((s) => s.kind === 'ai')
      .map((s) => new AiController(s.id, s.aiDifficulty));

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
    this.renderer = new Renderer(this.world, seed);
    this.minimap = new Minimap(this.world, this.miniCanvas.width);

    this.hud = new Hud(this.world, PID, {
      onTrain: (b, u) => this.train(b, u),
      onBeginPlace: (defId) => this.beginPlace(defId),
      onCancelQueue: (b, i) => cancelQueueItem(this.world, b, i),
      onCancelSite: (s) => cancelConstruction(this.world, s),
      onStop: () => this.orderStop(),
      onHold: () => this.orderHold(),
      onAttackMove: () => this.armAttackMove(),
    });

    this.alarmEl = document.getElementById('alarm');
    this.resize();
    const start = this.world.players[PID];
    this.cam.centerOn(start.startX, start.startY);

    this.bindEvents();
    this.lastFrame = performance.now();
    // Queue up the faction ambient music — it will start on the first user gesture.
    this.audio.startMusic(this.world.players[PID].faction);
    requestAnimationFrame(this.frame);
  }

  // -- plumbing ------------------------------------------------------------

  private resize = (): void => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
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
        btnSound.textContent = muted ? '\u{1F507}' : '\u{1F50A}';
        btnSound.setAttribute('aria-pressed', String(muted));
      });
    }

    const resume = this.byId('gm-resume');
    if (resume) this.on(resume, 'click', () => this.toggleMenu(false));
    const gmHelp = this.byId('gm-help');
    if (gmHelp)
      this.on(gmHelp, 'click', () => {
        this.toggleMenu(false);
        this.toggleHelp();
      });
    const restart = this.byId('gm-restart');
    if (restart) this.on(restart, 'click', () => this.onRestart());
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
    this.audio.stopMusic();
    for (const off of this.cleanups) off();
    this.cleanups.length = 0;
    this.byId('gamemenu')?.classList.add('hidden');
    this.byId('help')?.classList.add('hidden');
    this.byId('alarm')?.classList.remove('on');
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
      this.issueContextOrder(p.x, p.y);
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
    if (this.view.placing) {
      const wpt = this.cam.screenToWorld(p.x, p.y);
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
      else this.view.selection.clear();
      return;
    }
    if (k === ' ') {
      e.preventDefault();
      this.manualPause = !this.manualPause;
      this.paused = this.manualPause || this.menuOpen;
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
    this.attackMoveArmed = true;
  }

  private issueContextOrder(sx: number, sy: number): void {
    const target = this.entityAt(sx, sy);
    const wpt = this.cam.screenToWorld(sx, sy);
    this.issueWorldOrder(wpt.x, wpt.y, target);
  }

  private issueWorldOrder(wx: number, wy: number, target: Entity | null): void {
    const mine = this.selectedMine();
    if (mine.length === 0) return;

    // Right-clicking with only structures selected sets the rally point.
    const units = mine.filter((e) => e.kind === EKind.Unit);
    const buildings = mine.filter((e) => e.kind === EKind.Building);
    if (units.length === 0 && buildings.length > 0) {
      for (const b of buildings) {
        b.rallyX = wx;
        b.rallyY = wy;
      }
      this.ping(wx, wy, false);
      return;
    }

    const hostile = !!target && target.owner !== 0 && target.owner !== PID;
    this.ping(wx, wy, hostile);

    for (const e of units) {
      const def = unitDef(e.defId);

      if (hostile && target) {
        e.order.kind = 'attack';
        e.order.targetId = target.id;
        clearPath(e);
        continue;
      }

      if (target && target.kind === EKind.Resource && def.worker) {
        e.order.kind = 'harvest';
        e.order.targetId = target.id;
        e.nodeId = target.id;
        clearPath(e);
        continue;
      }

      if (target && target.owner === PID && target.kind === EKind.Building) {
        if (def.worker && target.underConstruction) {
          e.order.kind = 'build';
          e.order.targetId = target.id;
          setMoveTarget(this.world, e, target.x, target.y);
          continue;
        }
        if (def.worker && e.cargo > 0 && buildingDef(target.defId).dropOff) {
          e.order.kind = 'returnCargo';
          e.depotId = target.id;
          clearPath(e);
          continue;
        }
      }

      e.order.kind = this.attackMoveArmed ? 'attackMove' : 'move';
      e.order.targetId = -1;
      setMoveTarget(this.world, e, wx, wy);
    }
    this.attackMoveArmed = false;
  }

  private ping(x: number, y: number, hostile: boolean): void {
    this.view.pingX = x;
    this.view.pingY = y;
    this.view.pingAge = 0;
    this.view.pingHostile = hostile;
  }

  private orderStop(): void {
    for (const e of this.selectedMine()) {
      if (e.kind !== EKind.Unit) continue;
      e.order.kind = 'idle';
      e.order.targetId = -1;
      clearPath(e);
    }
  }

  private orderHold(): void {
    for (const e of this.selectedMine()) {
      if (e.kind !== EKind.Unit) continue;
      e.order.kind = 'hold';
      e.order.targetId = -1;
      clearPath(e);
    }
  }

  private train(building: Entity, unitId: string): void {
    const r = enqueueUnit(this.world, building, unitId);
    if (r.ok) {
      this.audio.play('select');
    } else if (r.reason) {
      this.audio.play('denied');
      this.world.notice(r.reason, PID);
    }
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
    this.audio.play('place');
    // Send the closest worker; the rest keep mining.
    let builder = workers[0];
    let bestD = Infinity;
    const cx = this.view.placeTileX * TILE;
    const cy = this.view.placeTileY * TILE;
    for (const wkr of workers) {
      const d = dist(wkr.x, wkr.y, cx, cy);
      if (d < bestD) {
        bestD = d;
        builder = wkr;
      }
    }
    placeBuilding(this.world, PID, defId, this.view.placeTileX, this.view.placeTileY, [builder], true);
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

  private frame = (now: number): void => {
    if (!this.running) return;
    const dtMs = Math.min(120, now - this.lastFrame);
    this.lastFrame = now;

    this.panCamera(dtMs);

    if (!this.paused && this.world.winner === 0) {
      this.accumulator += dtMs;
      // Cap catch-up so a background tab does not stall on resume.
      let steps = 0;
      while (this.accumulator >= TICK_MS && steps < 5) {
        stepWorld(this.world, this.ais);
        this.accumulator -= TICK_MS;
        steps++;
        this.view.pingAge++;
      }
      if (steps === 5) this.accumulator = 0;
    }

    // Drop dead entities from the selection.
    for (const id of [...this.view.selection]) {
      if (!this.world.get(id)) this.view.selection.delete(id);
    }

    this.updateAlarm();

    // Drain whatever the simulation raised this frame. The engine throttles
    // each cue type itself, so a big battle thins out instead of clipping.
    const cues = this.world.soundQueue;
    for (let i = 0; i < cues.length; i++) this.audio.play(cues[i]);
    cues.length = 0;

    const alpha = Math.max(0, Math.min(1, this.accumulator / TICK_MS));
    this.renderer.render(this.ctx, this.cam, this.view, alpha, now);
    this.minimap.render(this.miniCtx, this.cam, PID);
    this.hud.update(this.view.selection, this.world.tick);

    requestAnimationFrame(this.frame);
  };
}

// --- boot -------------------------------------------------------------------

/** The live match, so Restart can tear the old one down cleanly. */
let current: Game | null = null;

/** Boots a match from a fully-resolved roster. */
export function startMatch(config: MatchConfig): void {
  document.getElementById('menu')?.classList.add('hidden');
  document.getElementById('lobby')?.classList.add('hidden');
  document.getElementById('app')?.classList.remove('hidden');
  current?.destroy();
  current = new Game(config);
  // Dev-only handle, so a match can be inspected or driven from the console.
  if (import.meta.env.DEV) {
    (window as unknown as { __ashfall?: unknown }).__ashfall = current;
  }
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
      // Spread factions across the table rather than mirroring the player, so
      // a big game shows off all three.
      const faction = opposingFaction(playerFaction, s.id - 1);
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
  const startBtn = document.getElementById('start') as HTMLButtonElement | null;
  const factionSel = document.getElementById('faction') as HTMLSelectElement | null;
  const diffSel = document.getElementById('difficulty') as HTMLSelectElement | null;
  if (!startBtn || !factionSel || !diffSel) return;

  // Build the faction menu from the data table, so adding a faction to
  // FACTIONS is enough to make it playable — the menu cannot drift out of date.
  factionSel.innerHTML = '';
  for (const id of FACTION_IDS) {
    const info = FACTIONS[id];
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = `${info.name} — ${info.tagline}`;
    factionSel.appendChild(opt);
  }

  const mapSel = document.getElementById('maptype') as HTMLSelectElement | null;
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
      parseFaction(factionSel.value),
      diffSel.value as AiDifficulty,
      (mapSel?.value ?? 'ashfall') as MapType,
      Number(playersSel?.value ?? 2),
      (teamsSel?.value ?? 'ffa') as TeamPreset,
    );
  });

  bootMultiplayer();
}

// ---------------------------------------------------------------------------
// Multiplayer connect UI
// ---------------------------------------------------------------------------
function bootMultiplayer(): void {
  const mpBtn = document.getElementById('btn-mp');
  const mpPanel = document.getElementById('mp-panel');
  const mpCancel = document.getElementById('mp-cancel');
  const mpHostFlow = document.getElementById('mp-host-flow');
  const mpHostBtn = document.getElementById('mp-host-btn');
  const mpJoinBtn = document.getElementById('mp-join-btn');

  // Host elements
  const mpHostSteps = document.getElementById('mp-host-steps');
  const mpOfferBox = document.getElementById('mp-offer-box') as HTMLTextAreaElement | null;
  const mpOfferCopy = document.getElementById('mp-offer-copy');
  const mpAnswerBox = document.getElementById('mp-answer-box') as HTMLTextAreaElement | null;
  const mpHostConnect = document.getElementById('mp-host-connect');
  const mpHostStatus = document.getElementById('mp-host-status');

  // Join elements
  const mpJoinSteps = document.getElementById('mp-join-steps');
  const mpJoinOffer = document.getElementById('mp-join-offer') as HTMLTextAreaElement | null;
  const mpJoinAccept = document.getElementById('mp-join-accept');
  const mpJoinStep2 = document.getElementById('mp-join-step2');
  const mpJoinAnswer = document.getElementById('mp-join-answer') as HTMLTextAreaElement | null;
  const mpJoinCopy = document.getElementById('mp-join-copy');
  const mpJoinStatus = document.getElementById('mp-join-status');

  if (!mpBtn || !mpPanel) return;

  function showPanel(): void {
    mpPanel!.classList.remove('hidden');
    mpHostSteps?.classList.add('hidden');
    mpJoinSteps?.classList.add('hidden');
    mpHostFlow?.classList.remove('hidden');
  }

  function hidePanel(): void {
    mpPanel!.classList.add('hidden');
  }

  mpBtn.addEventListener('click', showPanel);
  mpCancel?.addEventListener('click', hidePanel);

  // ---- Host flow ----
  let hostPeer: import('./net/peer').PeerConnection | null = null;

  mpHostBtn?.addEventListener('click', async () => {
    mpHostFlow?.classList.add('hidden');
    mpHostSteps?.classList.remove('hidden');
    if (mpOfferBox) mpOfferBox.value = 'Generating…';
    if (mpHostStatus) { mpHostStatus.textContent = ''; mpHostStatus.className = 'mp-status'; }

    const { PeerConnection } = await import('./net/peer');
    hostPeer = new PeerConnection('host');

    hostPeer.onConnected = () => {
      if (mpHostStatus) mpHostStatus.textContent = 'Connected! Starting match…';
      setTimeout(() => {
        hidePanel();
        const factionSel = document.getElementById('faction') as HTMLSelectElement | null;
        const diffSel = document.getElementById('difficulty') as HTMLSelectElement | null;
        const faction = parseFaction(factionSel?.value);
        const diff = (diffSel?.value ?? 'veteran') as AiDifficulty;
        startGame(faction, diff);
      }, 800);
    };

    try {
      const offer = await hostPeer.createOffer();
      if (mpOfferBox) mpOfferBox.value = offer;
    } catch (err) {
      if (mpHostStatus) { mpHostStatus.textContent = String(err); mpHostStatus.className = 'mp-status err'; }
    }
  });

  mpOfferCopy?.addEventListener('click', () => {
    void navigator.clipboard.writeText(mpOfferBox?.value ?? '');
    mpOfferCopy.textContent = 'Copied!';
    setTimeout(() => { mpOfferCopy.textContent = 'Copy code'; }, 1500);
  });

  mpHostConnect?.addEventListener('click', async () => {
    const ans = mpAnswerBox?.value.trim();
    if (!ans || !hostPeer) return;
    try {
      await hostPeer.acceptAnswer(ans);
      if (mpHostStatus) mpHostStatus.textContent = 'Waiting for connection…';
    } catch (err) {
      if (mpHostStatus) { mpHostStatus.textContent = String(err); mpHostStatus.className = 'mp-status err'; }
    }
  });

  // ---- Join flow ----
  let joinPeer: import('./net/peer').PeerConnection | null = null;

  mpJoinBtn?.addEventListener('click', () => {
    mpHostFlow?.classList.add('hidden');
    mpJoinSteps?.classList.remove('hidden');
    if (mpJoinStatus) { mpJoinStatus.textContent = ''; mpJoinStatus.className = 'mp-status'; }
  });

  mpJoinAccept?.addEventListener('click', async () => {
    const offerCode = mpJoinOffer?.value.trim();
    if (!offerCode) return;

    if (mpJoinStatus) mpJoinStatus.textContent = 'Processing…';
    const { PeerConnection } = await import('./net/peer');
    joinPeer = new PeerConnection('guest');

    joinPeer.onConnected = () => {
      if (mpJoinStatus) mpJoinStatus.textContent = 'Connected! Starting match…';
      setTimeout(() => {
        hidePanel();
        const factionSel = document.getElementById('faction') as HTMLSelectElement | null;
        const diffSel = document.getElementById('difficulty') as HTMLSelectElement | null;
        // KNOWN LIMITATION: this reads the GUEST's own faction dropdown and
        // derives an opponent from it — the host's actual pick is never sent
        // over the data channel. With two factions the derived pair happened
        // to agree; with three, host and guest can land on the same faction
        // and build different rosters. This is one symptom of the deeper
        // problem that the two clients run independent simulations rather
        // than a shared lockstep one; both are fixed together when the match
        // seed and roster are transmitted on connect.
        const localPick = parseFaction(factionSel?.value);
        const guestFaction: FactionId = opposingFaction(localPick);
        const diff = (diffSel?.value ?? 'veteran') as AiDifficulty;
        startGame(guestFaction, diff);
      }, 800);
    };

    try {
      const answerCode = await joinPeer.acceptOffer(offerCode);
      if (mpJoinAnswer) { mpJoinAnswer.value = answerCode; mpJoinAnswer.classList.remove('hidden'); }
      mpJoinStep2 && (mpJoinStep2.style.display = '');
      mpJoinCopy?.classList.remove('hidden');
      if (mpJoinStatus) mpJoinStatus.textContent = 'Answer generated — send it to the host.';
    } catch (err) {
      if (mpJoinStatus) { mpJoinStatus.textContent = String(err); mpJoinStatus.className = 'mp-status err'; }
    }
  });

  mpJoinCopy?.addEventListener('click', () => {
    void navigator.clipboard.writeText(mpJoinAnswer?.value ?? '');
    mpJoinCopy.textContent = 'Copied!';
    setTimeout(() => { mpJoinCopy.textContent = 'Copy answer'; }, 1500);
  });
}

boot();
