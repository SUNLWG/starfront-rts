import { AshLayer } from './ash';
import { TILE, worldToTile } from '../engine/grid';
import { FACTIONS, buildingDef, unitDef } from '../sim/defs';
import { LUMEN_EDGE, SCRAP_EDGE, paletteFor } from '../sim/colors';
import { FOG_EXPLORED, FOG_INTERVAL, FOG_UNSEEN, FOG_VISIBLE } from '../sim/fog';
import { EKind } from '../sim/types';
import type { Effect, Entity, PlayerId } from '../sim/types';
import type { World } from '../sim/world';
import { drawStructure } from './structures';
import { groundShadow } from './structures/common';
import { Camera } from './camera';
import { detectMapType, terrainFor } from './terrain';
import type { TerrainLayer } from './terrain';
import type { MapType } from '../sim/mapgen';
import { drawUnitShape, lookForRole, unitAnim } from './shapes';
import { Effects } from './effects';
import { drawResourceField } from './resources';

/** Font per damage tier, pre-built so the strings are never re-concatenated. */
const DMG_FONTS = ['bold 9px monospace', 'bold 11px monospace', 'bold 14px monospace'];
const GAIN_FONT = 'bold 12px monospace';

/** How an entity relates to the player whose screen this is. */
type Relation = 'own' | 'ally' | 'enemy';

/** Health bar fill at [healthy, hurt, critical] for each relation. */
const HEALTH_TONES: Record<Relation, [string, string, string]> = {
  own: ['#3ad47c', '#e8c43a', '#e04a4a'],
  ally: ['#e0d44a', '#e8b03a', '#e04a4a'],
  enemy: ['#e05543', '#e08a3a', '#c43030'],
};

/** Selection ring / bracket colour per relation. */
const SELECT_TONES: Record<Relation, string> = {
  own: '#8dffd0',
  ally: '#ffe98a',
  enemy: '#ff8a7a',
};

export interface ViewState {
  pid: PlayerId;
  selection: Set<number>;
  /** defId of the structure being placed, or null. */
  placing: string | null;
  placeValid: boolean;
  placeTileX: number;
  placeTileY: number;
  /** Screen-space drag rectangle while box-selecting. */
  dragging: boolean;
  dragX0: number;
  dragY0: number;
  dragX1: number;
  dragY1: number;
  hoverId: number;
  /** Fades out the right-click move marker. */
  pingX: number;
  pingY: number;
  pingAge: number;
  pingHostile: boolean;
}


export class Renderer {
  readonly terrain: TerrainLayer;
  private fogCanvas: HTMLCanvasElement;
  private fogCtx: CanvasRenderingContext2D | null;
  private fogImage: ImageData | null;
  /** Grey mask, blended with 'saturation' to drain colour from remembered ground. */
  private desatCanvas: HTMLCanvasElement | null = null;
  private desatCtx: CanvasRenderingContext2D | null = null;
  private desatImage: ImageData | null = null;
  /** Ping-pong buffers for the fog blur, allocated on first use. */
  private fogA: Float32Array | null = null;
  private fogB: Float32Array | null = null;
  /** Screen shake state. */
  private shake = 0;
  private shakeTickSeen = -1;
  /** Fog is re-rasterised only when the simulation recomputes visibility. */
  private fogKey = -1;
  /** Reused per-frame buckets for batched damage text; never reallocated. */
  private dmgBuckets: Effect[][] = [[], [], []];
  private gainList: Effect[] = [];
  /** Cosmetic particles: sparks, debris, smoke, dust. */
  readonly fx: Effects;
  /** Building-death scorches stamped so far, to vary their shapes. */
  private scorchCount = 0;
  /** Ground blast marks stamped this frame, capped to bound the cost. */
  private blastsThisFrame = 0;
  /** Dust puffs still allowed this frame, so a marching horde stays cheap. */
  private dustBudget = 0;
  /** Frame counter, for spreading periodic per-entity emitters. */
  private frame = 0;
  /** Rolling frame-time stats (ms) for profiling: last and smoothed. */
  lastFrameMs = 0;
  avgFrameMs = 0;

  /**
   * @param mapType picks the terrain palette; when omitted it is recovered by
   * re-running map generation for the seed (see detectMapType).
   */
  /** Falling ash, snow or embers over the map. */
  private ash: AshLayer;

  constructor(private world: World, seed: number, mapType?: MapType) {
    this.terrain = terrainFor(world.grid, seed, mapType ?? detectMapType(world, seed));
    this.ash = new AshLayer(this.terrain.mapType);
    this.fx = new Effects(this.terrain.pal.drift);
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = world.grid.w;
    this.fogCanvas.height = world.grid.h;
    this.fogCtx = this.fogCanvas.getContext('2d');
    this.fogImage = this.fogCtx
      ? this.fogCtx.createImageData(world.grid.w, world.grid.h)
      : null;
    this.desatCanvas = document.createElement('canvas');
    this.desatCanvas.width = world.grid.w;
    this.desatCanvas.height = world.grid.h;
    this.desatCtx = this.desatCanvas.getContext('2d');
    this.desatImage = this.desatCtx
      ? this.desatCtx.createImageData(world.grid.w, world.grid.h)
      : null;
    if (!this.desatCtx) this.desatCanvas = null;
  }

  /**
   * @param alpha fraction of a tick elapsed, for position interpolation.
   */
  render(
    ctx: CanvasRenderingContext2D,
    cam: Camera,
    view: ViewState,
    alpha: number,
    timeMs: number,
  ): void {
    const t0 = performance.now();
    const w = this.world;
    this.frame++;
    this.blastsThisFrame = 0;
    this.dustBudget = 14;
    ctx.save();
    ctx.fillStyle = this.terrain.pal.void;
    ctx.fillRect(0, 0, cam.viewW, cam.viewH);

    // Screen shake — accumulate once per simulation tick.
    if (w.tick !== this.shakeTickSeen) {
      this.shakeTickSeen = w.tick;
      for (const fx of w.effects) {
        if (fx.age > 1) continue;
        if (fx.kind === 'explosion') this.shake = Math.min(14, this.shake + fx.size * 0.26);
        else if (fx.kind === 'collapse') this.shake = Math.min(14, this.shake + fx.size * 0.16);
      }
    }
    this.shake *= 0.76;
    if (this.shake > 0.5) {
      ctx.translate(
        (Math.random() - 0.5) * this.shake * 2,
        (Math.random() - 0.5) * this.shake * 2,
      );
    }

    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    const b = cam.bounds(TILE * 2);

    // Blit only the visible slice of the terrain. On an eight-player map the
    // full canvas is ~3500px square; handing the whole thing over every frame
    // makes the compositor do work that is immediately clipped away.
    this.terrain.draw(ctx, cam.x - 1, cam.y - 1, cam.x + cam.spanW + 1, cam.y + cam.spanH + 1);

    const fog = w.players[view.pid].fog;
    const gw = w.grid.w;
    const gh = w.grid.h;
    const phase = timeMs / 420;

    // New simulation effects spawn cosmetic particles (only where the local
    // player can see, so smoke never betrays a fight in the dark).
    const visibleAt = (x: number, y: number): boolean => {
      const tx = worldToTile(x);
      const ty = worldToTile(y);
      if (tx < 0 || ty < 0 || tx >= gw || ty >= gh) return false;
      return fog[ty * gw + tx] === FOG_VISIBLE;
    };
    this.fx.ingest(w.effects, visibleAt, (e, building) => {
      if (building) {
        this.terrain.stampScorch(e.x, e.y, e.size * 0.95, 0x9e3779b9 ^ (this.scorchCount++ * 2654435761));
      } else if (this.blastsThisFrame < 4) {
        this.blastsThisFrame++;
        this.terrain.stampBlast(e.x, e.y, Math.min(26, e.size * 0.55));
      }
    });
    this.fx.update(timeMs);

    // --- resource fields (remembered once explored) ---
    const animRes = cam.zoom > 0.5;
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Resource) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      const lit = fog[worldToTile(e.y) * gw + worldToTile(e.x)];
      if (lit === FOG_UNSEEN) continue;
      drawResourceField(
        ctx,
        e.resKind,
        e.id,
        e.x,
        e.y,
        e.maxHp > 0 ? e.amount / e.maxHp : 0,
        timeMs,
        animRes && lit === FOG_VISIBLE,
      );
    }

    // --- placement ghost ---
    if (view.placing) {
      const def = buildingDef(view.placing);
      const px = view.placeTileX * TILE;
      const py = view.placeTileY * TILE;
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = view.placeValid ? '#5ef0b0' : '#ff6a5c';
      ctx.fillRect(px, py, def.tilesW * TILE, def.tilesH * TILE);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = view.placeValid ? '#bdf5e0' : '#ffc9bf';
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, def.tilesW * TILE, def.tilesH * TILE);
      ctx.restore();
    }

    // --- ground particles: dust and debris settle under everything ---
    this.fx.drawGround(ctx, b.x0, b.y0, b.x1, b.y1);

    // --- buildings ---
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Building) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      // Structures are remembered on explored ground; units are not.
      if (e.owner !== view.pid) {
        const lit = fog[worldToTile(e.y) * gw + worldToTile(e.x)];
        const mobile = e.mobility !== 'anchored';
        if (mobile ? lit !== FOG_VISIBLE : lit === FOG_UNSEEN) continue;
      }
      this.drawBuilding(ctx, e, view, phase, alpha);
    }

    // --- units ---
    // Zoomed out, per-unit flourishes cost more than they communicate, so
    // shadows and ground rings drop out below this threshold.
    const detail = cam.zoom > 0.62;
    for (const e of w.entities) {
      if (!e.alive || e.kind !== EKind.Unit) continue;
      if (e.x < b.x0 || e.x > b.x1 || e.y < b.y0 || e.y > b.y1) continue;
      if (e.owner !== view.pid) {
        if (fog[worldToTile(e.y) * gw + worldToTile(e.x)] !== FOG_VISIBLE) continue;
      }
      this.drawUnit(ctx, e, view, alpha, detail);
    }

    // --- projectiles (trail + glowing tip) ---
    ctx.save();
    ctx.lineCap = 'round';
    for (const p of w.projectiles) {
      if (!p.alive) continue;
      const x = p.px + (p.x - p.px) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
      if (fog[worldToTile(y) * gw + worldToTile(x)] !== FOG_VISIBLE) continue;
      // Tracer: a tapered streak from where it was last tick.
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * 2.4;
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = p.size * 0.55;
      ctx.beginPath();
      ctx.moveTo(p.px + (x - p.px) * 0.4, p.py + (y - p.py) * 0.4);
      ctx.lineTo(x, y);
      ctx.stroke();
      // Glowing head from a cached sprite instead of a gradient per shot.
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1;
      const r = p.size * 2;
      ctx.drawImage(this.fx.glow(p.color), x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();

    // --- simulation effects: flashes, heals, arcs ---
    // Explosions and collapses are told by the particle system instead.
    for (const fx of w.effects) {
      const t = fx.age / fx.life;
      if (t >= 1) continue;
      if (fx.kind === 'dmg' || fx.kind === 'gain' || fx.kind === 'explosion' || fx.kind === 'collapse') continue;
      if (fx.x < b.x0 || fx.x > b.x1 || fx.y < b.y0 || fx.y > b.y1) continue;
      const lit = fog[worldToTile(fx.y) * gw + worldToTile(fx.x)];
      if (lit === FOG_UNSEEN) continue;
      ctx.save();
      if (fx.kind === 'muzzle' || fx.kind === 'hit' || fx.kind === 'spark') {
        if (lit !== FOG_VISIBLE) {
          ctx.restore();
          continue;
        }
        // Additive flash: tinted halo plus a white-hot core, both from sprites.
        const e = 1 - t;
        const base = fx.kind === 'muzzle' ? fx.size * 1.5 : fx.size * 1.7;
        const r = base * (fx.kind === 'muzzle' ? 1 - t * 0.4 : 0.7 + t * 0.6);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = e * e;
        ctx.drawImage(this.fx.glow(fx.color), fx.x - r, fx.y - r, r * 2, r * 2);
      } else if (fx.kind === 'heal') {
        // Floating green cross / plus rising upward.
        const hy = fx.y - t * fx.size * 3;
        ctx.globalAlpha = t < 0.5 ? t * 2 : (1 - t) * 2;
        ctx.fillStyle = fx.color;
        const hs = fx.size * (0.8 + t * 0.4);
        ctx.fillRect(fx.x - hs * 0.22, hy - hs * 0.7, hs * 0.44, hs * 1.4);
        ctx.fillRect(fx.x - hs * 0.7, hy - hs * 0.22, hs * 1.4, hs * 0.44);
      } else if (fx.kind === 'arc') {
        // Refraction: a jagged crystal bolt jumping from one target to the next.
        const x2 = fx.x2 ?? fx.x;
        const y2 = fx.y2 ?? fx.y;
        const dx = x2 - fx.x;
        const dy = y2 - fx.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        // Kinks are fixed by the endpoints, so the bolt holds still while it fades.
        const k1 = Math.sin(fx.x * 0.37 + fx.y * 0.11) * Math.min(7, len * 0.18);
        const k2 = Math.cos(x2 * 0.29 + y2 * 0.17) * Math.min(7, len * 0.18);
        ctx.globalAlpha = (1 - t) * (1 - t * 0.5);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(fx.x, fx.y);
        ctx.lineTo(fx.x + dx * 0.35 + nx * k1, fx.y + dy * 0.35 + ny * k1);
        ctx.lineTo(fx.x + dx * 0.68 - nx * k2, fx.y + dy * 0.68 - ny * k2);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = fx.color + '66';
        ctx.lineWidth = fx.size * 3.2;
        ctx.stroke();
        ctx.strokeStyle = '#f2feff';
        ctx.lineWidth = fx.size * 0.9;
        ctx.stroke();
        // Flash where it lands.
        ctx.fillStyle = fx.color;
        ctx.beginPath();
        ctx.arc(x2, y2, 3.5 * (1 - t) + 1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // --- airborne particles: smoke, sparks, embers, blast flashes ---
    this.fx.drawAir(ctx, b.x0, b.y0, b.x1, b.y1);

    // --- floating damage numbers (batched) ---
    this.drawDamageNumbers(ctx, fog, gw, b);

    // --- move / attack ping ---
    if (view.pingAge < 26) {
      const t = view.pingAge / 26;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = view.pingHostile ? '#ff7a6b' : '#8df3c6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(view.pingX, view.pingY, 6 + t * 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    this.drawFog(ctx, view.pid, b);
    ctx.restore();

    // --- weather: ash, snow or embers drifting over everything ---
    this.ash.draw(ctx, cam, timeMs, this.avgFrameMs);

    // --- selection rectangle, in screen space ---
    if (view.dragging) {
      const x = Math.min(view.dragX0, view.dragX1);
      const y = Math.min(view.dragY0, view.dragY1);
      const dw = Math.abs(view.dragX1 - view.dragX0);
      const dh = Math.abs(view.dragY1 - view.dragY0);
      ctx.save();
      ctx.fillStyle = 'rgba(110, 240, 190, 0.12)';
      ctx.strokeStyle = 'rgba(160, 255, 215, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x, y, dw, dh);
      ctx.strokeRect(x, y, dw, dh);
      ctx.restore();
    }

    this.lastFrameMs = performance.now() - t0;
    this.avgFrameMs += (this.lastFrameMs - this.avgFrameMs) * 0.05;
  }

  /**
   * Floating damage numbers, grouped by font size so `ctx.font` is assigned a
   * handful of times a frame rather than once per number. Assigning the font
   * forces a text-style reparse, which dominates the cost of drawing these.
   */
  private drawDamageNumbers(
    ctx: CanvasRenderingContext2D,
    fog: Uint8Array,
    gw: number,
    b: { x0: number; y0: number; x1: number; y1: number },
  ): void {
    const w = this.world;
    const buckets = this.dmgBuckets;
    for (const list of buckets) list.length = 0;

    const gains = this.gainList;
    gains.length = 0;
    for (const fx of w.effects) {
      if (fx.kind !== 'dmg' && fx.kind !== 'gain') continue;
      if (fx.age >= fx.life) continue;
      if (fx.x < b.x0 || fx.x > b.x1 || fx.y < b.y0 || fx.y > b.y1) continue;
      if (fog[worldToTile(fx.y) * gw + worldToTile(fx.x)] !== FOG_VISIBLE) continue;
      if (fx.kind === 'gain') {
        gains.push(fx);
        continue;
      }
      // Three size tiers: chip damage, solid hit, heavy hit.
      const tier = fx.size >= 25 ? 2 : fx.size >= 12 ? 1 : 0;
      buckets[tier].push(fx);
    }

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let tier = 0; tier < buckets.length; tier++) {
      const list = buckets[tier];
      if (list.length === 0) continue;
      ctx.font = DMG_FONTS[tier];
      for (const fx of list) {
        const t = fx.age / fx.life;
        ctx.globalAlpha = t < 0.25 ? t / 0.25 : (1 - t) * (1 - t);
        ctx.fillStyle = fx.color;
        ctx.fillText(fx.label ?? String(fx.size), fx.x, fx.y - t * 18);
      }
    }
    // Resource gains: outlined so they read over any terrain, and rising
    // slower than damage so they linger where they were earned.
    if (gains.length > 0) {
      ctx.font = GAIN_FONT;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(12, 10, 6, 0.85)';
      for (const fx of gains) {
        const t = fx.age / fx.life;
        ctx.globalAlpha = t < 0.15 ? t / 0.15 : t > 0.6 ? (1 - t) / 0.4 : 1;
        const gy = fx.y - t * 14;
        const text = fx.label ?? `+${fx.size}`;
        ctx.strokeText(text, fx.x, gy);
        ctx.fillStyle = fx.color;
        ctx.fillText(text, fx.x, gy);
      }
    }
    ctx.restore();
  }

  private drawBuilding(
    ctx: CanvasRenderingContext2D,
    e: Entity,
    view: ViewState,
    phase: number,
    alpha = 1,
  ): void {
    const def = buildingDef(e.defId);
    const pal = paletteFor(e.owner);
    const style = FACTIONS[def.faction].style;
    const w = def.tilesW * TILE - 3;
    const h = def.tilesH * TILE - 3;
    // A walking structure moves at 30 Hz like a unit, so it needs the same
    // interpolation or it visibly judders against units rendered at 60 fps.
    const moving = e.mobility === 'walking';
    const bx = moving ? e.px + (e.x - e.px) * alpha : e.x;
    const by = moving ? e.py + (e.y - e.py) * alpha : e.y;

    ctx.save();
    ctx.translate(bx, by);
    const art = { look: lookForRole(def.role), w, h, pal, phase, facing: e.facing, walking: moving };

    if (e.underConstruction) {
      // The structure painter draws the whole construction site: pad, survey
      // grid, scaffolding and the building rising behind a glowing work line.
      drawStructure(ctx, style, { ...art, facing: 0, build: e.buildProgress });
    } else {
      // Crystal structures are round-ish: a squared shadow pad shows around them.
      groundShadow(ctx, w, h, style === 'crystal' ? 0.42 : 0.12);
      drawStructure(ctx, style, art);
    }
    ctx.restore();

    // Battle damage: smoke from a badly hurt structure, flames when critical.
    const frac = e.hp / e.maxHp;
    if (!e.underConstruction && frac < 0.5 && this.isVisible(view.pid, bx, by)) {
      if (Math.random() < (0.5 - frac) * 0.45) this.fx.damageSmoke(bx, by, w, h, frac);
      if (frac < 0.3) this.drawFlames(ctx, e.id, bx, by, w, h, frac);
    }

    if (view.selection.has(e.id)) {
      this.selectionBrackets(ctx, bx, by, w + 8, h + 8, this.relationOf(view.pid, e.owner));

      // Rally line. Players set these and then have no way to see where they
      // point, which makes a mis-set rally invisible until units start walking
      // somewhere surprising.
      const rallySet = Math.hypot(e.rallyX - e.x, e.rallyY - e.y) > TILE;
      if (def.produces.length > 0 && rallySet && e.owner === view.pid) {
        ctx.save();
        ctx.lineCap = 'round';
        // Dark under-stroke keeps the line legible on any ground; the dashes
        // march toward the rally point so its direction reads at a glance.
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(e.rallyX, e.rallyY);
        ctx.stroke();
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = pal.glow;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -(phase * 4.2) % 12;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(e.rallyX, e.rallyY);
        ctx.stroke();
        ctx.setLineDash([]);
        // Ground marker and pennant at the far end.
        ctx.strokeStyle = 'rgba(0,0,0,0.7)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(e.rallyX, e.rallyY, 6, 3.6, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = pal.glow;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(e.rallyX - 1.2, e.rallyY - 15, 2.4, 15);
        ctx.fillStyle = '#e8e4da';
        ctx.fillRect(e.rallyX - 0.6, e.rallyY - 14.5, 1.2, 14.5);
        ctx.fillStyle = pal.glow;
        ctx.beginPath();
        ctx.moveTo(e.rallyX + 0.6, e.rallyY - 14.5);
        ctx.lineTo(e.rallyX + 10, e.rallyY - 11.5);
        ctx.lineTo(e.rallyX + 0.6, e.rallyY - 8.5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.restore();
      }
    }

    // A foundation's HP climbs as it is built, so its health bar would read
    // as critical damage; the progress bar below says everything instead.
    const damaged = e.hp < e.maxHp;
    if (!e.underConstruction && (damaged || view.selection.has(e.id))) {
      this.healthBar(
        ctx,
        bx,
        by - h / 2 - 8,
        w * 0.9,
        e.hp / e.maxHp,
        this.relationOf(view.pid, e.owner),
      );
    }
    if (e.underConstruction) {
      this.progressBar(ctx, bx, by + h / 2 + 5, w * 0.9, e.buildProgress);
    } else if (e.mobility === 'packing' || e.mobility === 'unpacking') {
      // Pack and unpack are long, committed actions — show how far along they
      // are so the player can judge whether to cancel.
      const spec = def.mobile;
      if (spec) {
        const total = e.mobility === 'packing' ? spec.packTicks : spec.unpackTicks;
        this.progressBar(ctx, bx, by + h / 2 + 5, w * 0.9, 1 - e.phaseTimer / total);
      }
    }
  }

  private drawUnit(
    ctx: CanvasRenderingContext2D,
    e: Entity,
    view: ViewState,
    alpha: number,
    detail: boolean,
  ): void {
    const def = unitDef(e.defId);
    const pal = paletteFor(e.owner);
    const x = e.px + (e.x - e.px) * alpha;
    const y = e.py + (e.y - e.py) * alpha;

    if (view.selection.has(e.id)) {
      // Attack or heal range circle (semi-transparent) — StarCraft style.
      // Range rings only for a lone selection: on an army they stack into a
      // blob that hides the fight.
      const lone = view.selection.size === 1;
      if (lone && !def.worker && !def.heals && def.range > 0) {
        ctx.save();
        ctx.globalAlpha = 0.045;
        ctx.fillStyle = pal.glow;
        ctx.beginPath();
        ctx.arc(x, y, def.range + def.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.18;
        ctx.strokeStyle = pal.glow;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(x, y, def.range + def.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (lone && def.heals && def.healRange) {
        // Green heal aura circle for medics.
        ctx.save();
        ctx.globalAlpha = 0.06;
        ctx.fillStyle = '#44ff99';
        ctx.beginPath();
        ctx.arc(x, y, def.healRange + def.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.22;
        ctx.strokeStyle = '#44ff99';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(x, y, def.healRange + def.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      // Selection ring on the ground plane: a dark under-stroke, a crisp
      // relation-coloured ring and a faint fill, the same recipe as the
      // building brackets so every selection reads alike.
      const r = def.radius + 4;
      const col = SELECT_TONES[this.relationOf(view.pid, e.owner)];
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, y + def.radius * 0.18, r, r * 0.82, 0, 0, Math.PI * 2);
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // A faint dust trail behind moving ground units, emitted a few times a
    // second per unit (staggered by id) so a crowd stays cheap.
    if (detail && !def.flying && this.dustBudget > 0 && (this.frame + e.id) % 6 === 0) {
      const mdx = e.x - e.px;
      const mdy = e.y - e.py;
      if (mdx * mdx + mdy * mdy > 0.2) {
        const back = def.radius * 0.9;
        const len = Math.hypot(mdx, mdy);
        this.dustBudget--;
        this.fx.trail(x - (mdx / len) * back, y - (mdy / len) * back + def.radius * 0.3, 2 + def.radius * 0.35);
      }
    }

    if (detail) {
      // Soft contact shadow lifts units off the terrain.
      ctx.save();
      ctx.globalAlpha = 0.32;
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.ellipse(x, y + def.radius * 0.52, def.radius, def.radius * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      // Player-colour ground ring. With eight players on one map the silhouette
      // alone is not enough to tell armies apart; a flat colour disc under the
      // unit reads instantly, even in a crowd.
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = pal.body;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(x, y + def.radius * 0.5, def.radius * 0.82, 0.15, Math.PI - 0.15);
      ctx.stroke();
      ctx.restore();
    } else {
      // Zoomed far out the art is a few pixels wide: a solid team-colour disc
      // keeps armies (and how big they are) readable at a glance.
      ctx.save();
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = pal.body;
      ctx.beginPath();
      ctx.arc(x, y, def.radius * 1.05, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(e.facing);
    drawUnitShape(ctx, def.shape, def.size, pal, unitAnim(e));
    ctx.restore();

    // Cargo pip on loaded workers.
    if (e.cargo > 0) {
      ctx.save();
      ctx.fillStyle = e.cargoKind === 'lumen' ? LUMEN_EDGE : SCRAP_EDGE;
      ctx.beginPath();
      ctx.arc(x + def.radius * 0.7, y - def.radius * 0.8, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (e.hp < e.maxHp || view.selection.has(e.id)) {
      this.healthBar(
        ctx,
        x,
        y - def.radius - 7,
        def.radius * 2.2,
        e.hp / e.maxHp,
        this.relationOf(view.pid, e.owner),
      );
    }
  }

  /** Corner brackets around a selected structure, with a dark under-stroke. */
  private selectionBrackets(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    relation: Relation,
  ): void {
    const x0 = x - w / 2;
    const y0 = y - h / 2;
    const x1 = x + w / 2;
    const y1 = y + h / 2;
    const k = Math.min(12, Math.min(w, h) * 0.28);
    ctx.save();
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(x0, y0 + k); ctx.lineTo(x0, y0); ctx.lineTo(x0 + k, y0);
    ctx.moveTo(x1 - k, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + k);
    ctx.moveTo(x1, y1 - k); ctx.lineTo(x1, y1); ctx.lineTo(x1 - k, y1);
    ctx.moveTo(x0 + k, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - k);
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = SELECT_TONES[relation];
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = SELECT_TONES[relation];
    ctx.fillRect(x0, y0, w, h);
    ctx.restore();
  }

  /** Own / allied / enemy, the three tints health bars are drawn in. */
  private relationOf(viewer: PlayerId, owner: number): Relation {
    if (owner === viewer) return 'own';
    if (owner !== 0 && this.world.areAllied(viewer, owner as PlayerId)) return 'ally';
    return 'enemy';
  }

  /**
   * Health bars follow the usual RTS reading: your units green, teammates
   * yellow, everyone else red, darkening as they take damage. Drawn with flat
   * fills — a gradient per unit per frame is one of the most expensive things
   * you can do in a crowd, and at this size it is indistinguishable.
   */
  private healthBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    frac: number,
    relation: Relation,
  ): void {
    const bh = 4;
    const f = Math.max(0, Math.min(1, frac));
    const bx = Math.round(x - width / 2);
    y = Math.round(y);
    width = Math.round(width);
    ctx.save();
    // Shadow + background track, as plain rects.
    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.fillRect(bx - 1, y - 1, width + 2, bh + 2);
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fillRect(bx, y, width, bh);

    if (f > 0) {
      const tones = HEALTH_TONES[relation];
      ctx.fillStyle = f > 0.6 ? tones[0] : f > 0.3 ? tones[1] : tones[2];
      ctx.fillRect(bx, y, width * f, bh);
      // Single flat highlight stripe instead of a gradient.
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(bx, y, width * f, 1);
      // Segment ticks every so often so big health pools read as chunks.
      if (width >= 36) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        const step = width >= 70 ? width / 10 : width / 5;
        for (let sx = bx + step; sx < bx + width - 1; sx += step) ctx.fillRect(Math.round(sx), y, 1, bh);
      }
    }
    ctx.restore();
  }

  private progressBar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    frac: number,
  ): void {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, 5);
    ctx.fillStyle = '#6fd3ff';
    ctx.fillRect(x - width / 2, y, width * Math.max(0, Math.min(1, frac)), 3);
    ctx.restore();
  }

  /**
   * Fog is rasterised at one pixel per tile and scaled up with smoothing,
   * which gives soft edges for free instead of a blocky checkerboard.
   */
  private drawFog(
    ctx: CanvasRenderingContext2D,
    pid: PlayerId,
    b: { x0: number; y0: number; x1: number; y1: number },
  ): void {
    if (!this.fogCtx || !this.fogImage) return;
    const w = this.world;

    // The simulation only recomputes visibility every FOG_INTERVAL ticks, so
    // rebuilding this texture every frame burns four full-grid blur passes for
    // an identical result. Rasterise once per fog update and blit the rest.
    const key = Math.floor(w.tick / FOG_INTERVAL);
    if (key !== this.fogKey) {
      this.fogKey = key;
      this.rasteriseFog(pid);
    }

    // Upscaling one pixel per tile by 24x is costly over a whole large map, so
    // only the visible slice is stretched. The blur baked into the texture
    // already does the softening; default filtering is enough here.
    const sx = Math.max(0, Math.floor(b.x0 / TILE));
    const sy = Math.max(0, Math.floor(b.y0 / TILE));
    const sx1 = Math.min(w.grid.w, Math.ceil(b.x1 / TILE));
    const sy1 = Math.min(w.grid.h, Math.ceil(b.y1 / TILE));
    const sw = Math.max(1, sx1 - sx);
    const sh = Math.max(1, sy1 - sy);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // Remembered ground loses its colour before it loses its light, so the
    // eye separates 'seen before' from 'seen now' even in a dark palette.
    if (this.desatCanvas) {
      ctx.globalCompositeOperation = 'saturation';
      ctx.drawImage(
        this.desatCanvas,
        sx, sy, sw, sh,
        sx * TILE, sy * TILE, sw * TILE, sh * TILE,
      );
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.drawImage(
      this.fogCanvas,
      sx, sy, sw, sh,
      sx * TILE, sy * TILE, sw * TILE, sh * TILE,
    );
    ctx.restore();
  }

  /** Is a world point inside the local player's current vision? */
  private isVisible(pid: PlayerId, x: number, y: number): boolean {
    const g = this.world.grid;
    const tx = worldToTile(x);
    const ty = worldToTile(y);
    if (tx < 0 || ty < 0 || tx >= g.w || ty >= g.h) return false;
    return this.world.players[pid].fog[ty * g.w + tx] === FOG_VISIBLE;
  }

  /** Flickering fires on a structure near destruction, at stable spots. */
  private drawFlames(
    ctx: CanvasRenderingContext2D,
    id: number,
    x: number,
    y: number,
    w: number,
    h: number,
    frac: number,
  ): void {
    const n = frac < 0.15 ? 3 : 2;
    const t = performance.now();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const outer = this.fx.glow('#ff6a1a');
    const inner = this.fx.glow('#ffc864');
    for (let i = 0; i < n; i++) {
      const sx = x + Math.sin(id * 12.9898 + i * 78.233) * w * 0.3;
      const sy = y + Math.cos(id * 4.1414 + i * 19.19) * h * 0.25;
      const flick = 0.7 + 0.3 * Math.sin(t / 70 + i * 2.3 + id) * Math.sin(t / 113 + i);
      const r = (6 + w * 0.06) * flick;
      // A licking flame: a broad base glow and tongues that rise and sway.
      ctx.globalAlpha = 0.75 * flick;
      ctx.drawImage(outer, sx - r * 1.5, sy - r * 1.5, r * 3, r * 3);
      for (let k = 0; k < 3; k++) {
        const rise = ((t / 380 + k / 3 + i * 0.37) % 1);
        const fx = sx + Math.sin(t / 160 + k * 2 + i) * r * 0.25;
        const fy = sy - rise * r * 2.2;
        const fr = r * (0.9 - rise * 0.6);
        ctx.globalAlpha = (1 - rise) * 0.8;
        ctx.drawImage(inner, fx - fr * 0.6, fy - fr, fr * 1.2, fr * 1.6);
      }
    }
    ctx.restore();
  }

  private rasteriseFog(pid: PlayerId): void {
    if (!this.fogCtx || !this.fogImage) return;
    const w = this.world;
    const fog = w.players[pid].fog;
    const data = this.fogImage.data;
    const gw = w.grid.w;
    const gh = w.grid.h;

    if (!this.fogA || !this.fogB) {
      this.fogA = new Float32Array(gw * gh);
      this.fogB = new Float32Array(gw * gh);
    }
    const a = this.fogA;
    const b = this.fogB;

    for (let i = 0; i < fog.length; i++) {
      const v = fog[i];
      a[i] = v === FOG_VISIBLE ? 0 : v === FOG_EXPLORED ? 122 : 250;
    }

    // Two separable 3-tap box passes ≈ a Gaussian. Bilinear upscaling alone
    // leaves hard tile edges because neighbouring tiles share one flat value;
    // blurring the alpha first is what actually makes the fog read as fog.
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < gh; y++) {
        const row = y * gw;
        for (let x = 0; x < gw; x++) {
          const l = a[row + (x > 0 ? x - 1 : 0)];
          const c = a[row + x];
          const r = a[row + (x < gw - 1 ? x + 1 : gw - 1)];
          b[row + x] = (l + c + c + r) * 0.25;
        }
      }
      for (let x = 0; x < gw; x++) {
        for (let y = 0; y < gh; y++) {
          const u = b[(y > 0 ? y - 1 : 0) * gw + x];
          const c = b[y * gw + x];
          const d = b[(y < gh - 1 ? y + 1 : gh - 1) * gw + x];
          a[y * gw + x] = (u + c + c + d) * 0.25;
        }
      }
    }

    const desat = this.desatImage?.data;
    // Fog takes the map's own void colour, so unexplored ground and the
    // world's edge are one continuous darkness.
    const vc = parseInt(this.terrain.pal.void.slice(1), 16);
    const vr = (vc >> 16) & 255;
    const vg = (vc >> 8) & 255;
    const vb = vc & 255;
    for (let i = 0; i < a.length; i++) {
      const o = i * 4;
      data[o] = vr;
      data[o + 1] = vg;
      data[o + 2] = vb;
      data[o + 3] = a[i] | 0;
      if (desat) {
        desat[o] = desat[o + 1] = desat[o + 2] = 128;
        desat[o + 3] = Math.min(255, a[i] * 1.5);
      }
    }
    this.fogCtx.putImageData(this.fogImage, 0, 0);
    if (this.desatCtx && this.desatImage) this.desatCtx.putImageData(this.desatImage, 0, 0);
  }
}

export function factionLabel(world: World, pid: PlayerId): string {
  return FACTIONS[world.players[pid].faction].name;
}
