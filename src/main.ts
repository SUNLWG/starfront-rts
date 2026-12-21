import './style.css';
import { TILE, worldToTile } from './engine/grid';
import { dist } from './engine/math';
import { AiController } from './sim/ai';
import type { AiDifficulty } from './sim/ai';
import { buildingDef, unitDef } from './sim/defs';
import { createMatch } from './sim/mapgen';
import type { FactionId } from './sim/types';
import { EKind, TICK_RATE } from './sim/types';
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

const TICK_MS = 1000 / TICK_RATE;
const PID: PlayerId = 1;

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

  constructor(seed: number, playerFaction: FactionId, enemyFaction: FactionId, diff: AiDifficulty) {
    this.world = createMatch({ seed, playerFaction, enemyFaction });
    this.ais = [new AiController(2, diff)];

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

    this.resize();
    const start = this.world.players[PID];
    this.cam.centerOn(start.startX, start.startY);

    this.bindEvents();
    this.lastFrame = performance.now();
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

  private bindEvents(): void {
    window.addEventListener('resize', this.resize);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    this.canvas.addEventListener('mouseenter', () => (this.mouseInside = true));
    this.canvas.addEventListener('mouseleave', () => (this.mouseInside = false));
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });

    this.miniCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.miniCanvas.addEventListener('mousedown', this.onMiniDown);
    this.miniCanvas.addEventListener('mousemove', this.onMiniMove);
    window.addEventListener('mouseup', () => (this.miniDragging = false));

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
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

    if (k === 'escape') {
      if (this.view.placing) this.view.placing = null;
      else this.view.selection.clear();
      return;
    }
    if (k === ' ') {
      e.preventDefault();
      this.paused = !this.paused;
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
    else this.view.selection.add(e.id);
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
    if (!r.ok && r.reason) this.world.notice(r.reason, PID);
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
      this.world.notice(check.reason ?? 'Cannot build there', PID);
      return;
    }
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

  private panCamera(dtMs: number): void {
    const speed = (900 / this.cam.zoom) * (dtMs / 1000);
    let dx = 0;
    let dy = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= speed;
    if (this.keys.has('d') || this.keys.has('arrowright')) dx += speed;
    if (this.keys.has('w') || this.keys.has('arrowup')) dy -= speed;
    if (this.keys.has('s') || this.keys.has('arrowdown')) dy += speed;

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

  private frame = (now: number): void => {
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

    const alpha = Math.max(0, Math.min(1, this.accumulator / TICK_MS));
    this.renderer.render(this.ctx, this.cam, this.view, alpha, now);
    this.minimap.render(this.miniCtx, this.cam, PID);
    this.hud.update(this.view.selection, this.world.tick);

    requestAnimationFrame(this.frame);
  };
}

// --- boot -------------------------------------------------------------------

function boot(): void {
  const menu = document.getElementById('menu');
  const startBtn = document.getElementById('start') as HTMLButtonElement | null;
  const factionSel = document.getElementById('faction') as HTMLSelectElement | null;
  const diffSel = document.getElementById('difficulty') as HTMLSelectElement | null;
  if (!menu || !startBtn || !factionSel || !diffSel) return;

  startBtn.addEventListener('click', () => {
    const playerFaction = factionSel.value as FactionId;
    const enemyFaction: FactionId = playerFaction === 'concord' ? 'tessellate' : 'concord';
    const diff = diffSel.value as AiDifficulty;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    menu.classList.add('hidden');
    document.getElementById('app')?.classList.remove('hidden');
    new Game(seed, playerFaction, enemyFaction, diff);
  });
}

boot();
