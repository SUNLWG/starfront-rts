import { FACTIONS, buildingDef, unitDef } from '../sim/defs';
import type { BuildingDef, FactionInfo, MobileSpec, UnitDef } from '../sim/defs';
import { drawUnitShape, drawResourceShape, lookForRole } from '../render/shapes';
import { drawStructure } from '../render/structures';
import { LUMEN_COLOR, LUMEN_EDGE, SCRAP_COLOR, SCRAP_EDGE, paletteFor, PLAYER_COLORS } from '../sim/colors';
import { EKind, TICK_RATE } from '../sim/types';
import type { Entity, Player, PlayerId } from '../sim/types';
import type { World } from '../sim/world';

/**
 * A touch screen with no mouse: instructions say tap and hold instead of
 * click and right-click, which a phone player cannot do.
 */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
const ORDER = TOUCH ? 'hold your finger on' : 'right-click';

/** Player names come from a lobby, so they are never trusted as markup. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

/** Glyphs drawn for buttons that are orders rather than things to buy. */
type Glyph = 'attack' | 'stop' | 'hold' | 'pack' | 'anchor' | 'cancel' | 'weapon' | 'armor';

export interface CommandButton {
  key: string;
  label: string;
  sub: string;
  costScrap: number;
  costLumen: number;
  enabled: boolean;
  reason: string;
  action: () => void;
  /** Population the order costs, shown on the card. */
  supply?: number;
  /** Optional art: a unit or structure def, or an order glyph. */
  icon?: { unit?: string; building?: string; glyph?: Glyph };
  /** Longer description for the tooltip. */
  blurb?: string;
  /** Seconds of production, for the tooltip. */
  time?: number;
  /** Parks the button in the bottom-right slot (the caravan control). */
  corner?: boolean;
}

export interface HudCallbacks {
  onTrain: (building: Entity, unitId: string) => void;
  onBeginPlace: (defId: string) => void;
  onCancelQueue: (building: Entity, index: number, defId: string) => void;
  onCancelSite: (site: Entity) => void;
  onStop: () => void;
  onHold: () => void;
  onAttackMove: () => void;
  onPackUp: (building: Entity) => void;
  onAnchor: (building: Entity) => void;
  onCancelPhase: (building: Entity) => void;
}

/** Command card geometry: five columns by three rows, like a console keypad. */
const CMD_COLS = 5;
const CMD_SLOTS = 15;
/** Most unit tiles shown for a multi-selection before collapsing to "+N". */
const MAX_TILES = 36;
/** Production slots drawn under a structure (the first is the active job). */
const QUEUE_SLOTS = 5;

/**
 * Procedural icon cache. Every portrait is painted once with the same
 * painters the battlefield uses, then reused as a data URL, so rebuilding a
 * panel never repaints anything. Markup carries only the cache key
 * (data-icon) and `write` fills the image in afterwards, which keeps the
 * per-frame markup comparison short.
 */
const iconCache = new Map<string, string>();

function paintIcon(
  key: string,
  size: number,
  paint: (ctx: CanvasRenderingContext2D, s: number) => void,
  fit = false,
): string {
  const hit = iconCache.get(key);
  if (hit !== undefined) return key;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  let url = '';
  if (ctx) {
    if (fit) fitInto(ctx, size, paint);
    else paint(ctx, size);
    url = c.toDataURL();
  }
  iconCache.set(key, url);
  return key;
}

/**
 * Paints once on scratch to measure what was actually drawn, then paints
 * again scaled so that box fills the icon. Silhouettes differ a lot in how far they reach past
 * their nominal size, so this is what makes every portrait fill its frame
 * the same way without per-unit tuning.
 */
function fitInto(
  out: CanvasRenderingContext2D,
  size: number,
  paint: (ctx: CanvasRenderingContext2D, s: number) => void,
): void {
  const big = size * 2;
  const tmp = document.createElement('canvas');
  tmp.width = tmp.height = big;
  const t = tmp.getContext('2d', { willReadFrequently: true });
  if (!t) {
    paint(out, size);
    return;
  }
  // Paint at the nominal scale in the middle of a canvas twice the size, so
  // anything that overshoots is still captured.
  t.translate(size / 2, size / 2);
  paint(t, size);
  const px = t.getImageData(0, 0, big, big).data;
  let x0 = big;
  let y0 = big;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < big; y++) {
    for (let x = 0; x < big; x++) {
      if (px[(y * big + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const k = Math.min(3, (size * 0.88) / Math.max(bw, bh));
  // Repaint for real with the measured box centred and scaled, so the
  // result is crisp rather than an enlarged bitmap.
  out.save();
  out.translate(size / 2, size / 2);
  out.scale(k, k);
  out.translate(-(x0 + bw / 2), -(y0 + bh / 2));
  out.translate(size / 2, size / 2);
  paint(out, size);
  out.restore();
}

function unitIcon(defId: string, owner: number, size = 96): string {
  return paintIcon(`u:${defId}:${owner}:${size}`, size, (ctx, s) => {
    const def = unitDef(defId);
    ctx.translate(s / 2, s / 2);
    // Face up-and-right, the classic three-quarter portrait angle.
    ctx.rotate(-Math.PI / 4);
    const k = (s * 0.34) / Math.max(4, def.size);
    ctx.scale(k, k);
    drawUnitShape(ctx, def.shape, def.size, paletteFor(owner as PlayerId));
  }, true);
}

function buildingIcon(defId: string, owner: number, size = 96): string {
  return paintIcon(`b:${defId}:${owner}:${size}`, size, (ctx, s) => {
    const def = buildingDef(defId);
    ctx.translate(s / 2, s / 2);
    const big = Math.max(def.tilesW, def.tilesH);
    const w = (s * 0.92 * def.tilesW) / big;
    const h = (s * 0.92 * def.tilesH) / big;
    drawStructure(ctx, FACTIONS[def.faction].style, {
      look: lookForRole(def.role),
      w,
      h,
      pal: paletteFor(owner as PlayerId),
      phase: 1,
      facing: -Math.PI / 4,
      walking: false,
    });
  }, true);
}

function resourceIcon(kind: 'scrap' | 'lumen', size = 96): string {
  return paintIcon(`r:${kind}:${size}`, size, (ctx, s) => {
    ctx.translate(s / 2, s / 2);
    const scrap = kind === 'scrap';
    drawResourceShape(ctx, kind, s * 0.34, scrap ? SCRAP_COLOR : LUMEN_COLOR, scrap ? SCRAP_EDGE : LUMEN_EDGE, 1, 0);
  });
}

/** Simple line glyphs for orders, in the faction's accent colour. */
function glyphIcon(g: Glyph, info: FactionInfo, size = 64): string {
  return paintIcon(`g:${g}:${info.id}:${size}`, size, (ctx, s) => {
    const u = s / 64;
    ctx.scale(u, u);
    ctx.translate(32, 32);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = info.accent;
    ctx.fillStyle = info.primary;
    ctx.lineWidth = 4;
    ctx.shadowColor = info.primary;
    ctx.shadowBlur = 6;
    switch (g) {
      case 'attack': {
        // A blade crossed over a target ring.
        ctx.beginPath();
        ctx.arc(0, 0, 17, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-24, 0); ctx.lineTo(-11, 0);
        ctx.moveTo(24, 0); ctx.lineTo(11, 0);
        ctx.moveTo(0, -24); ctx.lineTo(0, -11);
        ctx.moveTo(0, 24); ctx.lineTo(0, 11);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'stop': {
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = Math.PI / 8 + (i * Math.PI) / 4;
          const x = Math.cos(a) * 20;
          const y = Math.sin(a) * 20;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.globalAlpha = 0.35;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.stroke();
        ctx.fillStyle = info.accent;
        ctx.fillRect(-8, -8, 16, 16);
        break;
      }
      case 'hold': {
        ctx.beginPath();
        ctx.moveTo(0, -22);
        ctx.lineTo(18, -14);
        ctx.lineTo(16, 6);
        ctx.quadraticCurveTo(10, 18, 0, 24);
        ctx.quadraticCurveTo(-10, 18, -16, 6);
        ctx.lineTo(-18, -14);
        ctx.closePath();
        ctx.globalAlpha = 0.35;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -12); ctx.lineTo(0, 12);
        ctx.moveTo(-9, 0); ctx.lineTo(9, 0);
        ctx.stroke();
        break;
      }
      case 'pack': {
        // Folding arrows: in, then out along the road.
        ctx.beginPath();
        ctx.moveTo(-20, 10); ctx.lineTo(20, 10);
        ctx.moveTo(12, 2); ctx.lineTo(20, 10); ctx.lineTo(12, 18);
        ctx.moveTo(-14, -18); ctx.lineTo(-4, -8); ctx.lineTo(-14, 2);
        ctx.moveTo(14, -18); ctx.lineTo(4, -8); ctx.lineTo(14, 2);
        ctx.stroke();
        break;
      }
      case 'anchor': {
        ctx.beginPath();
        ctx.arc(0, -17, 5, 0, Math.PI * 2);
        ctx.moveTo(0, -12); ctx.lineTo(0, 20);
        ctx.moveTo(-12, -4); ctx.lineTo(12, -4);
        ctx.moveTo(-18, 6);
        ctx.quadraticCurveTo(-16, 20, 0, 20);
        ctx.quadraticCurveTo(16, 20, 18, 6);
        ctx.stroke();
        break;
      }
      case 'cancel': {
        ctx.strokeStyle = '#ef8a7c';
        ctx.shadowColor = '#ef6a5c';
        ctx.beginPath();
        ctx.arc(0, 0, 20, 0, Math.PI * 2);
        ctx.moveTo(-10, -10); ctx.lineTo(10, 10);
        ctx.moveTo(10, -10); ctx.lineTo(-10, 10);
        ctx.stroke();
        break;
      }
      case 'weapon': {
        // Two chevrons, like rank stripes on a gun barrel.
        ctx.beginPath();
        ctx.moveTo(-18, 4); ctx.lineTo(0, -14); ctx.lineTo(18, 4);
        ctx.moveTo(-18, 18); ctx.lineTo(0, 0); ctx.lineTo(18, 18);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -26); ctx.lineTo(4, -18); ctx.lineTo(-4, -18);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'armor': {
        ctx.beginPath();
        ctx.moveTo(-18, -18); ctx.lineTo(18, -18); ctx.lineTo(18, 2);
        ctx.quadraticCurveTo(14, 16, 0, 24);
        ctx.quadraticCurveTo(-14, 16, -18, 2);
        ctx.closePath();
        ctx.globalAlpha = 0.35;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-18, -6); ctx.lineTo(18, -6);
        ctx.moveTo(-14, 6); ctx.lineTo(14, 6);
        ctx.stroke();
        break;
      }
    }
  });
}

/** HP fraction to a health band, for colouring bars and numbers. */
function hpBand(f: number): string {
  return f > 0.6 ? 'hp-good' : f > 0.3 ? 'hp-mid' : 'hp-low';
}

const pct = (f: number) => `${Math.max(0, Math.min(100, f * 100)).toFixed(1)}%`;

/** Everything the DOM HUD needs for one frame. */
export class Hud {
  /** The newest HUD; an older one's global listeners retire themselves. */
  private static active: Hud | null = null;

  private resEl: HTMLElement;
  private selEl: HTMLElement;
  private cmdEl: HTMLElement;
  private noticeEl: HTMLElement;
  private bannerEl: HTMLElement;
  private tipEl: HTMLElement | null = null;
  /** Winning player the banner markup was built for; 0 while the match runs. */
  private bannerFor = 0;

  /** Last markup written per element, so unchanged panels are left alone. */
  private written = new Map<HTMLElement, string>();
  /** Buttons behind the command card as last drawn, slot-indexed. */
  private slots: (CommandButton | null)[] = [];
  /** Selection set handed in by the game, so unit tiles can edit it. */
  private selection: Set<number> | null = null;
  /** Ids behind the multi-selection tiles, in tile order. */
  private tileIds: number[] = [];

  // Resource bar parts, built once and patched.
  private rb: {
    scrap: HTMLElement; lumen: HTMLElement; supply: HTMLElement; clock: HTMLElement;
    scrapBox: HTMLElement; lumenBox: HTMLElement; supplyBox: HTMLElement;
  } | null = null;
  private noticeLeft: HTMLElement | null = null;
  private noticeFeed: HTMLElement | null = null;
  /** Short error line under the feed, like "Not enough scrap". */
  private alert: { text: string; until: number } | null = null;
  private tipFor = -1;

  constructor(
    private world: World,
    private pid: PlayerId,
    private cb: HudCallbacks,
    root: Document = document,
  ) {
    this.resEl = must(root, 'resourcebar');
    this.selEl = must(root, 'selinfo');
    this.cmdEl = must(root, 'cmdcard');
    this.noticeEl = must(root, 'notices');
    this.bannerEl = must(root, 'banner');
    this.tipEl = root.getElementById('cmdtip');
    Hud.active = this;

    this.applyTheme(root);
    this.buildResourceBar();
    this.buildNoticeFrame();
    this.wireCommandCard();
    this.wireSelection();

    const onKey = (e: KeyboardEvent) => {
      if (Hud.active !== this) {
        window.removeEventListener('keydown', onKey);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.cmdEl.offsetParent === null) return; // match not on screen
      const k = e.key.toLowerCase();
      const i = this.slots.findIndex((b) => b !== null && b.key.toLowerCase() === k);
      const b = i >= 0 ? this.slots[i] : null;
      if (b && !b.enabled) this.refuse(b, i);
    };
    window.addEventListener('keydown', onKey);
  }

  /** Current mission objective, or null in a skirmish. */
  private objective: { text: string; progress: string } | null = null;

  /** Radio chatter on screen, and the tick it starts and stops showing. */
  private transmission: { from: string; text: string; from_tick: number; until: number } | null = null;
  /** Campaign debrief for the victory screen. */
  private debrief: string | null = null;

  showTransmission(from: string, text: string): void {
    // Long lines stay up longer: roughly reading speed, never under 8 seconds.
    const seconds = Math.max(8, text.length / 14);
    this.transmission = {
      from,
      text,
      from_tick: this.world.tick,
      until: this.world.tick + Math.round(seconds * TICK_RATE),
    };
  }

  setDebrief(text: string | null): void {
    this.debrief = text;
  }

  setObjective(o: { text: string; progress: string } | null): void {
    this.objective = o;
  }

  update(selection: Set<number>, elapsedTicks: number): void {
    this.selection = selection;
    this.renderResources(elapsedTicks);
    const ents = [...selection]
      .map((id) => this.world.get(id))
      .filter((e): e is Entity => !!e);
    this.renderSelection(ents);
    this.renderCommands(ents);
    this.renderNotices();
    this.renderBanner();
  }

  // -- plumbing --------------------------------------------------------------

  /** Writes markup only when it differs from what is already there. */
  private write(el: HTMLElement, html: string): boolean {
    if (this.written.get(el) === html) return false;
    this.written.set(el, html);
    el.innerHTML = html;
    el.querySelectorAll<HTMLImageElement>('img[data-icon]').forEach((img) => {
      const url = iconCache.get(img.dataset.icon ?? '');
      if (url) img.src = url;
    });
    return true;
  }

  private faction(): FactionInfo {
    return FACTIONS[this.world.players[this.pid].faction];
  }

  /** The console takes on the player's faction colours and texture. */
  private applyTheme(root: Document): void {
    const app = root.getElementById('app');
    if (!app) return;
    const info = this.faction();
    app.dataset.faction = info.id;
    app.style.setProperty('--fp', info.primary);
    app.style.setProperty('--fa', info.accent);
    app.style.setProperty('--fd', info.dark);
  }

  /** A refused order: shake the button, flash the resource, say why. */
  private refuse(b: CommandButton, slot: number): void {
    const r = b.reason.toLowerCase();
    const box = r.includes('scrap')
      ? this.rb?.scrapBox
      : r.includes('lumen')
        ? this.rb?.lumenBox
        : r.includes('supply')
          ? this.rb?.supplyBox
          : null;
    if (box) restartClass(box, 'flash');
    const btn = this.cmdEl.querySelector<HTMLElement>(`[data-ci="${slot}"]`);
    if (btn) restartClass(btn, 'refused');
    this.alert = { text: b.reason || 'Not available', until: performance.now() + 1800 };
  }

  // -- resources -------------------------------------------------------------

  private buildResourceBar(): void {
    this.resEl.innerHTML = `
      <div class="rb-item rb-scrap" title="Scrap"><i class="rb-ico"></i><b></b><small>Scrap</small></div>
      <div class="rb-item rb-lumen" title="Lumen"><i class="rb-ico"></i><b></b><small>Lumen</small></div>
      <div class="rb-item rb-supply" title="Supply used / supply cap"><i class="rb-ico"></i><b></b><small>Supply</small></div>
      <div class="rb-clock"></div>
    `;
    const q = (s: string) => this.resEl.querySelector<HTMLElement>(s)!;
    this.rb = {
      scrapBox: q('.rb-scrap'),
      lumenBox: q('.rb-lumen'),
      supplyBox: q('.rb-supply'),
      scrap: q('.rb-scrap b'),
      lumen: q('.rb-lumen b'),
      supply: q('.rb-supply b'),
      clock: q('.rb-clock'),
    };
  }

  private renderResources(elapsedTicks: number): void {
    const rb = this.rb;
    if (!rb) return;
    const p = this.world.players[this.pid];
    const secs = Math.floor(elapsedTicks / TICK_RATE);
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    setText(rb.scrap, String(p.scrap));
    setText(rb.lumen, String(p.lumen));
    setText(rb.supply, `${p.supplyUsed}/${p.supplyCap}`);
    setText(rb.clock, `${mm}:${ss}`);
    // Supply-blocked pulses until fixed; an empty purse just dims.
    rb.supplyBox.classList.toggle('blocked', !p.defeated && p.supplyCap > 0 && p.supplyUsed >= p.supplyCap);
    rb.scrapBox.classList.toggle('empty', p.scrap < 25);
    rb.lumenBox.classList.toggle('empty', p.lumen < 25 && p.lumenMined > 0);
  }

  // -- selection -------------------------------------------------------------

  private wireSelection(): void {
    this.selEl.addEventListener('mousedown', (ev) => ev.preventDefault());
    this.selEl.addEventListener('click', (ev) => {
      const t = ev.target as HTMLElement;
      const q = t.closest<HTMLElement>('[data-qi]');
      if (q) {
        const id = Number(this.selEl.dataset.bid);
        const b = this.world.get(id);
        if (b) this.cb.onCancelQueue(b, Number(q.dataset.qi), q.dataset.qd ?? '');
        return;
      }
      const tile = t.closest<HTMLElement>('[data-ti]');
      if (tile && this.selection) {
        const id = this.tileIds[Number(tile.dataset.ti)];
        if (id === undefined) return;
        // Click narrows to that unit; shift-click drops it from the group.
        if (ev.shiftKey) this.selection.delete(id);
        else {
          this.selection.clear();
          this.selection.add(id);
        }
      }
    });
  }

  private renderSelection(ents: Entity[]): void {
    if (ents.length === 0) {
      delete this.selEl.dataset.bid;
      this.selEl.className = 'sel-none';
      const info = this.faction();
      // A muster roll stands in for an empty panel.
      let workers = 0;
      let army = 0;
      let structures = 0;
      for (const e of this.world.entities) {
        if (e.owner !== this.pid) continue;
        if (e.kind === EKind.Building) structures++;
        else if (e.kind === EKind.Unit) {
          if (unitDef(e.defId).worker) workers++;
          else army++;
        }
      }
      this.write(
        this.selEl,
        `<div class="sel-empty">
           <span class="sel-empty-mark"></span>
           <b>${escapeHtml(info.name)}</b>
           <small>${escapeHtml(info.tagline)}</small>
           <dl class="muster">
             <div><dt>Workers</dt><dd>${workers}</dd></div>
             <div><dt>Army</dt><dd>${army}</dd></div>
             <div><dt>Structures</dt><dd>${structures}</dd></div>
           </dl>
           <em>${TOUCH ? 'Drag a finger to select &middot; double-tap for every unit of a type &middot; hold to give an order &middot; two fingers move the map' : 'Drag to select &middot; double-click for every unit of a type &middot; F2 selects the army'}</em>
         </div>`,
      );
      return;
    }
    if (ents.length === 1) {
      this.renderSingle(ents[0]);
      return;
    }
    this.renderGroup(ents);
  }

  private ownerTag(e: Entity): string {
    if (e.owner === 0) return '';
    if (e.owner === this.pid) return '';
    const p = this.world.players[e.owner as PlayerId];
    if (!p) return '';
    const hostile = this.world.isHostile(this.pid, e.owner);
    return `<span class="sel-owner ${hostile ? 'hostile' : 'ally'}"><i style="background:${PLAYER_COLORS[e.owner as PlayerId].body}"></i>${escapeHtml(p.name)}</span>`;
  }

  private hpBlock(max: number): string {
    return `<div class="sel-hpwrap">
        <div class="hpbar"><span data-bind="hpbar"></span></div>
        <div class="sel-hp"><b data-bind="hp"></b> / ${max}</div>
      </div>`;
  }

  private renderSingle(e: Entity): void {
    this.selEl.className = 'sel-single';
    if (e.kind === EKind.Building) {
      const def = buildingDef(e.defId);
      this.selEl.dataset.bid = String(e.id);
      const mine = e.owner === this.pid;
      // A site with nobody on it never finishes; say so, or a stalled build
      // looks exactly like one in progress.
      const idleSite =
        mine &&
        e.underConstruction &&
        !this.world.entities.some(
          (u) => u.alive && u.owner === this.pid && u.kind === EKind.Unit && u.order.kind === 'build' && u.order.targetId === e.id,
        );
      const status = e.underConstruction
        ? `<div class="sel-progress"><small>${idleSite ? 'Construction halted' : 'Under construction'}</small>
             <div class="pbar"><span data-bind="build"></span></div><i data-bind="buildpct"></i></div>
           ${idleSite ? `<div class="sel-note warn">No worker on site. Select a worker and ${ORDER} the site to resume.</div>` : ''}`
        : e.mobility && e.mobility !== 'anchored'
          ? `<div class="sel-note">${e.mobility === 'walking' ? 'On the move' : e.mobility === 'packing' ? 'Packing up' : 'Anchoring'}</div>`
          : '';
      const queue = mine && !e.underConstruction && def.produces.length > 0 ? this.queueHtml(e) : '';
      this.write(
        this.selEl,
        `<div class="sel-portrait" data-owner="${e.owner}"><img alt="" data-icon="${buildingIcon(e.defId, e.owner)}"></div>
         <div class="sel-main">
           <div class="sel-head"><div class="sel-title">${escapeHtml(def.name)}</div>${this.ownerTag(e)}</div>
           <div class="sel-role">${escapeHtml(def.role)}${def.supplyAdd ? ` &middot; +${def.supplyAdd} supply` : ''}</div>
           ${this.hpBlock(def.hp)}
           ${status}
           <div class="sel-blurb">${escapeHtml(def.blurb)}</div>
         </div>
         ${queue}`,
      );
      this.patchHp(e.hp, def.hp);
      if (e.underConstruction) {
        const bar = this.selEl.querySelector<HTMLElement>('[data-bind="build"]');
        if (bar) bar.style.width = pct(e.buildProgress);
        const t = this.selEl.querySelector<HTMLElement>('[data-bind="buildpct"]');
        if (t) setText(t, `${Math.floor(e.buildProgress * 100)}%`);
      }
      this.patchQueue(e);
      return;
    }

    delete this.selEl.dataset.bid;
    if (e.kind === EKind.Unit) {
      const def = unitDef(e.defId);
      const stats: [string, string, string][] = [];
      if (def.heals) {
        stats.push(['heal', 'Heal', `${def.healAmount ?? 0}`]);
      } else if (def.damage > 0) {
        stats.push(['dmg', 'Damage', def.splash > 0 ? `${def.damage} splash` : `${def.damage}`]);
        stats.push(['rng', 'Range', def.ranged ? (def.range / 24).toFixed(1) : 'Melee']);
        stats.push(['dps', 'Rate', `${(TICK_RATE / def.cooldown).toFixed(1)}/s`]);
      }
      stats.push(['arm', 'Armor', `${def.armor}`]);
      stats.push(['spd', 'Speed', `${(def.speed / 24).toFixed(1)}`]);
      const tags = [def.flying ? 'Air' : 'Ground', def.worker ? 'Worker' : def.ranged ? 'Ranged' : def.heals ? 'Support' : 'Melee']
        .filter((t) => t.toLowerCase() !== def.role.toLowerCase());
      this.write(
        this.selEl,
        `<div class="sel-portrait" data-owner="${e.owner}"><img alt="" data-icon="${unitIcon(e.defId, e.owner)}"></div>
         <div class="sel-main">
           <div class="sel-head"><div class="sel-title">${escapeHtml(def.name)}</div>${this.ownerTag(e)}</div>
           <div class="sel-role">${escapeHtml(def.role)} &middot; ${tags.join(' &middot; ')}</div>
           ${this.hpBlock(def.hp)}
           <dl class="sel-stats">
             ${stats.map(([k, label, v]) => `<div class="st st-${k}"><dt>${label}</dt><dd>${v}</dd></div>`).join('')}
           </dl>
           ${e.cargo > 0 ? `<div class="sel-note">Carrying ${e.cargo} ${escapeHtml(e.cargoKind ?? '')}</div>` : ''}
           <div class="sel-blurb">${escapeHtml(def.blurb)}</div>
         </div>`,
      );
      this.patchHp(e.hp, def.hp);
      return;
    }

    const scrap = e.resKind === 'scrap';
    this.write(
      this.selEl,
      `<div class="sel-portrait res"><img alt="" data-icon="${resourceIcon(scrap ? 'scrap' : 'lumen')}"></div>
       <div class="sel-main">
         <div class="sel-title">${scrap ? 'Scrap Field' : 'Lumen Vent'}</div>
         <div class="sel-role">Resource &middot; ${scrap ? 'mined by workers' : 'tapped for tech'}</div>
         <div class="sel-hp res-left"><b data-bind="hp"></b> remaining</div>
       </div>`,
    );
    const t = this.selEl.querySelector<HTMLElement>('[data-bind="hp"]');
    if (t) setText(t, String(e.amount));
  }

  private patchHp(hp: number, max: number): void {
    const bar = this.selEl.querySelector<HTMLElement>('[data-bind="hpbar"]');
    if (bar) {
      bar.style.width = pct(hp / max);
      const band = hpBand(hp / max);
      const wrap = bar.parentElement;
      if (wrap && !wrap.classList.contains(band)) wrap.className = `hpbar ${band}`;
    }
    const t = this.selEl.querySelector<HTMLElement>('[data-bind="hp"]');
    if (t) setText(t, String(Math.ceil(hp)));
  }

  private queueHtml(e: Entity): string {
    const cells: string[] = [];
    for (let i = 0; i < QUEUE_SLOTS; i++) {
      const q = e.queue[i];
      if (!q) {
        cells.push(`<div class="qslot empty${i === 0 ? ' first' : ''}"></div>`);
        continue;
      }
      const u = unitDef(q.defId);
      const art = u.isUpgrade
        ? glyphIcon(u.upgradeKind === 'armor' ? 'armor' : 'weapon', this.faction())
        : unitIcon(q.defId, e.owner, 64);
      cells.push(
        `<button class="qslot${i === 0 ? ' first' : ''}" data-qi="${i}" data-qd="${q.defId}" title="${escapeAttr(`${u.name}: click to cancel and refund`)}">
           <img alt="" data-icon="${art}">
           ${i === 0 ? `<span class="qname">${escapeHtml(u.name)}</span><span class="qtime" data-bind="qtime"></span>
             <span class="pbar"><span data-bind="qbar"></span></span>` : ''}
         </button>`,
      );
    }
    const more = e.queue.length > QUEUE_SLOTS ? `<span class="qmore">+${e.queue.length - QUEUE_SLOTS}</span>` : '';
    return `<div class="queue"><div class="queue-label">Production${more}</div><div class="queue-row">${cells.join('')}</div></div>`;
  }

  private patchQueue(e: Entity): void {
    const q = e.queue[0];
    if (!q) return;
    const bar = this.selEl.querySelector<HTMLElement>('[data-bind="qbar"]');
    if (bar) bar.style.width = pct(1 - q.remaining / q.total);
    const t = this.selEl.querySelector<HTMLElement>('[data-bind="qtime"]');
    if (t) setText(t, `${Math.ceil(q.remaining / TICK_RATE)}s`);
  }

  private renderGroup(ents: Entity[]): void {
    delete this.selEl.dataset.bid;
    this.selEl.className = 'sel-group';
    const shown = ents.slice(0, MAX_TILES);
    this.tileIds = shown.map((e) => e.id);

    // Group summary: how many of each type.
    const counts = new Map<string, number>();
    for (const e of ents) counts.set(e.defId, (counts.get(e.defId) ?? 0) + 1);
    const summary = [...counts.entries()]
      .map(([defId, n]) => {
        const name = this.world.isUnit(defId) ? unitDef(defId).name : buildingDef(defId).name;
        return `<span>${escapeHtml(name)} <b>${n}</b></span>`;
      })
      .join('');

    const tiles = shown
      .map((e, i) => {
        const isUnit = e.kind === EKind.Unit;
        const art = isUnit ? unitIcon(e.defId, e.owner, 64) : e.kind === EKind.Building ? buildingIcon(e.defId, e.owner, 64) : '';
        const name = isUnit ? unitDef(e.defId).name : e.kind === EKind.Building ? buildingDef(e.defId).name : '';
        return `<button class="tile" data-ti="${i}" title="${escapeAttr(`${name}: click to select, shift-click to drop`)}">
            <img alt="" data-icon="${art}"><span class="hpbar"><span></span></span>
          </button>`;
      })
      .join('');
    const extra = ents.length > MAX_TILES ? `<div class="tile more">+${ents.length - MAX_TILES}</div>` : '';

    this.write(
      this.selEl,
      `<div class="group-head"><b>${ents.length}</b> selected<div class="group-sum">${summary}</div></div>
       <div class="tiles">${tiles}${extra}</div>`,
    );

    // Health on every tile, patched each frame.
    const bars = this.selEl.querySelectorAll<HTMLElement>('.tile .hpbar');
    shown.forEach((e, i) => {
      const bar = bars[i];
      if (!bar) return;
      const max = e.kind === EKind.Unit ? unitDef(e.defId).hp : e.kind === EKind.Building ? buildingDef(e.defId).hp : 1;
      const f = e.hp / max;
      const band = hpBand(f);
      if (!bar.classList.contains(band)) bar.className = `hpbar ${band}`;
      (bar.firstElementChild as HTMLElement).style.width = pct(f);
    });
  }

  // -- command card ------------------------------------------------------------

  private wireCommandCard(): void {
    // Mouse presses must not leave focus on a button: Space and Enter would
    // then re-fire the last command, and Space is also the pause key.
    this.cmdEl.addEventListener('mousedown', (ev) => ev.preventDefault());
    this.cmdEl.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-ci]');
      if (!btn) return;
      const i = Number(btn.dataset.ci);
      const b = this.slots[i];
      if (!b) return;
      if (b.enabled) b.action();
      else this.refuse(b, i);
    });
    this.cmdEl.addEventListener('mouseover', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-ci]');
      this.tipFor = btn ? Number(btn.dataset.ci) : -1;
      this.renderTip();
    });
    this.cmdEl.addEventListener('mouseleave', () => {
      this.tipFor = -1;
      this.renderTip();
    });
  }

  private renderTip(): void {
    const tip = this.tipEl;
    if (!tip) return;
    const b = this.tipFor >= 0 ? this.slots[this.tipFor] : null;
    if (!b) {
      tip.classList.add('hidden');
      this.write(tip, '');
      return;
    }
    tip.classList.remove('hidden');
    const cost =
      b.costScrap || b.costLumen || b.supply
        ? `<div class="tip-cost">
             ${b.costScrap ? `<span class="c-scrap"><i></i>${b.costScrap}</span>` : ''}
             ${b.costLumen ? `<span class="c-lumen"><i></i>${b.costLumen}</span>` : ''}
             ${b.supply ? `<span class="c-supply"><i></i>${b.supply}</span>` : ''}
             ${b.time ? `<span class="c-time">${b.time}s</span>` : ''}
           </div>`
        : '';
    this.write(
      tip,
      `<div class="tip-head"><kbd>${escapeHtml(b.key)}</kbd><b>${escapeHtml(b.label)}</b><small>${escapeHtml(b.sub)}</small></div>
       ${cost}
       ${b.blurb ? `<p>${escapeHtml(b.blurb)}</p>` : ''}
       ${!b.enabled && b.reason ? `<p class="tip-why">${escapeHtml(b.reason)}</p>` : ''}`,
    );
  }

  /** Arranges the command list into the 5x3 keypad: orders on top, then the rest. */
  private layout(buttons: CommandButton[]): (CommandButton | null)[] {
    const slots: (CommandButton | null)[] = new Array(CMD_SLOTS).fill(null);
    const orders = buttons.filter((b) => b.icon?.glyph && ['attack', 'stop', 'hold'].includes(b.icon.glyph));
    const mobile = buttons.filter((b) => b.corner);
    const rest = buttons.filter((b) => !orders.includes(b) && !mobile.includes(b));
    let i = 0;
    for (const b of orders) slots[i++] = b;
    if (orders.length > 0) i = CMD_COLS;
    for (const b of rest) if (i < CMD_SLOTS) slots[i++] = b;
    // The caravan control lives bottom-right, away from production keys.
    for (const b of mobile) {
      let j = CMD_SLOTS - 1;
      while (j >= 0 && slots[j]) j--;
      if (j >= 0) slots[j] = b;
    }
    return slots;
  }

  private renderCommands(ents: Entity[]): void {
    const slots = this.layout(this.buildCommands(ents));
    this.slots = slots;
    const info = this.faction();
    const html = slots
      .map((b, i) => {
        if (!b) return `<div class="cmd empty"></div>`;
        let art = '';
        if (b.icon?.unit) {
          const u = unitDef(b.icon.unit);
          art = u.isUpgrade ? glyphIcon(u.upgradeKind === 'armor' ? 'armor' : 'weapon', info) : unitIcon(b.icon.unit, this.pid, 64);
        } else if (b.icon?.building) art = buildingIcon(b.icon.building, this.pid, 64);
        else art = glyphIcon(b.icon?.glyph ?? (b.label === 'Cancel' ? 'cancel' : 'stop'), info);
        const cost =
          b.costScrap || b.costLumen
            ? `<span class="cmd-cost">${b.costScrap ? `<em class="c-scrap"><i></i>${b.costScrap}</em>` : ''}${
                b.costLumen ? `<em class="c-lumen"><i></i>${b.costLumen}</em>` : ''
              }</span>`
            : `<span class="cmd-cost sub">${escapeHtml(b.label)}</span>`;
        return `<button class="cmd${b.enabled ? '' : ' disabled'}" data-ci="${i}" aria-disabled="${!b.enabled}"
                  aria-label="${escapeAttr(`${b.label} (${b.key})${b.enabled ? '' : `: ${b.reason}`}`)}">
            <img class="cmd-art" alt="" data-icon="${art}">
            <span class="cmd-key">${escapeHtml(b.key)}</span>
            <span class="cmd-label">${escapeHtml(b.label)}</span>
            ${cost}
          </button>`;
      })
      .join('');
    if (this.write(this.cmdEl, html)) this.renderTip();
    else if (this.tipFor >= 0) this.renderTip();
  }

  /** Public so keyboard shortcuts can resolve the same command list. */
  buildCommands(ents: Entity[]): CommandButton[] {
    const mine = ents.filter((e) => e.owner === this.pid);
    if (mine.length === 0) return [];

    const w = this.world;
    const p = w.players[this.pid];
    const info = FACTIONS[p.faction];
    const out: CommandButton[] = [];

    // A single structure shows its production options.
    const buildings = mine.filter((e) => e.kind === EKind.Building);
    if (buildings.length === 1 && mine.length === 1) {
      const b = buildings[0];
      const def = buildingDef(b.defId);
      if (b.underConstruction) {
        out.push({
          key: 'Esc',
          label: 'Cancel',
          sub: 'refund',
          costScrap: 0,
          costLumen: 0,
          enabled: true,
          reason: 'Cancel construction and refund',
          blurb: 'Cancel construction and refund the cost.',
          icon: { glyph: 'cancel' },
          action: () => this.cb.onCancelSite(b),
        });
        return out;
      }
      for (const unitId of def.produces) {
        const u = unitDef(unitId);
        const { enabled, reason } = this.canTrain(u, p);
        out.push({
          key: u.hotkey,
          label: u.name,
          sub: u.role,
          costScrap: u.costScrap,
          costLumen: u.costLumen,
          supply: u.isUpgrade ? 0 : u.supply,
          time: Math.round(u.buildTime / TICK_RATE),
          enabled,
          reason: reason || u.blurb,
          blurb: u.blurb,
          icon: { unit: unitId },
          action: () => this.cb.onTrain(b, unitId),
        });
      }

      // One button whose meaning follows the structure's state, so the control
      // never competes with the production hotkeys above.
      if (def.mobile) out.push({ ...this.mobileButton(b, def.mobile, p), corner: true });
      return out;
    }

    // Workers get the build menu plus the standard order buttons.
    // (mobileButton is defined below buildCommands.)
    const workers = mine.filter(
      (e) => e.kind === EKind.Unit && unitDef(e.defId).worker,
    );
    const soldiers = mine.filter(
      (e) => e.kind === EKind.Unit && !unitDef(e.defId).worker,
    );

    if (workers.length > 0 || soldiers.length > 0) {
      out.push({
        key: 'A',
        label: 'Attack',
        sub: 'move',
        costScrap: 0,
        costLumen: 0,
        enabled: true,
        reason: 'Attack-move: engage anything on the way',
        blurb: TOUCH
          ? 'Attack: then tap the ground to attack-move, or tap a unit to attack it, even one of your own.'
          : 'Attack-move: then right-click the ground. Engages anything met on the way.',
        icon: { glyph: 'attack' },
        action: () => this.cb.onAttackMove(),
      });
      out.push({
        key: 'S',
        label: 'Stop',
        sub: 'orders',
        costScrap: 0,
        costLumen: 0,
        enabled: true,
        reason: 'Cancel current orders',
        blurb: 'Drop every current order.',
        icon: { glyph: 'stop' },
        action: () => this.cb.onStop(),
      });
      out.push({
        key: 'H',
        label: 'Hold',
        sub: 'position',
        costScrap: 0,
        costLumen: 0,
        enabled: true,
        reason: 'Hold ground and fire at anything in range',
        blurb: 'Hold ground and fire at anything in range without chasing.',
        icon: { glyph: 'hold' },
        action: () => this.cb.onHold(),
      });
    }

    if (workers.length > 0) {
      for (const defId of info.buildMenu) {
        const bd = buildingDef(defId);
        const { enabled, reason } = this.canBuild(bd, p);
        out.push({
          key: bd.hotkey,
          label: bd.name,
          sub: bd.role,
          costScrap: bd.costScrap,
          costLumen: bd.costLumen,
          enabled,
          reason: reason || bd.blurb,
          blurb: bd.blurb,
          icon: { building: defId },
          action: () => this.cb.onBeginPlace(defId),
        });
      }
    }

    return out;
  }

  /**
   * The Pack Up / Anchor / Cancel control for a mobile structure.
   *
   * One button on one hotkey, relabelled by state. Three separate buttons
   * would each be dead most of the time and would need three free hotkeys
   * that do not clash with whatever the structure produces.
   */
  private mobileButton(b: Entity, spec: MobileSpec, p: Player): CommandButton {
    const secs = (ticks: number) => Math.ceil(ticks / TICK_RATE);
    switch (b.mobility) {
      case 'anchored': {
        const afford = p.scrap >= spec.costScrap && p.lumen >= spec.costLumen;
        const blurb = 'Fold up and walk. Trains nothing, accepts no cargo and supplies no population until it anchors again.';
        return {
          key: 'P',
          label: 'Pack Up',
          sub: `${secs(spec.packTicks)}s`,
          costScrap: spec.costScrap,
          costLumen: spec.costLumen,
          enabled: afford && !b.underConstruction,
          reason: afford ? blurb : p.scrap < spec.costScrap ? 'Not enough scrap' : 'Not enough lumen',
          blurb,
          icon: { glyph: 'pack' },
          action: () => this.cb.onPackUp(b),
        };
      }
      case 'walking':
        return {
          key: 'P',
          label: 'Anchor',
          sub: `${secs(spec.unpackTicks)}s`,
          costScrap: 0,
          costLumen: 0,
          enabled: true,
          reason: `Plant here. ${TOUCH ? 'Hold your finger on' : 'Right-click'} the map to walk somewhere first.`,
          blurb: `Plant here. ${TOUCH ? 'Hold your finger on' : 'Right-click'} the map to walk somewhere first.`,
          icon: { glyph: 'anchor' },
          action: () => this.cb.onAnchor(b),
        };
      default: {
        const why =
          b.mobility === 'packing'
            ? 'Stop packing. The cost already paid is not refunded.'
            : 'Abandon the landing and keep walking.';
        return {
          key: 'P',
          label: 'Cancel',
          sub: `${Math.ceil(b.phaseTimer / TICK_RATE)}s left`,
          costScrap: 0,
          costLumen: 0,
          enabled: true,
          reason: why,
          blurb: why,
          icon: { glyph: 'cancel' },
          action: () => this.cb.onCancelPhase(b),
        };
      }
    }
  }

  private canTrain(u: UnitDef, p: { scrap: number; lumen: number; supplyUsed: number; supplyCap: number }) {
    if (p.scrap < u.costScrap) return { enabled: false, reason: 'Not enough scrap' };
    if (p.lumen < u.costLumen) return { enabled: false, reason: 'Not enough lumen' };
    if (p.supplyUsed + u.supply > p.supplyCap) {
      return { enabled: false, reason: 'Not enough supply' };
    }
    return { enabled: true, reason: '' };
  }

  private canBuild(b: BuildingDef, p: { scrap: number; lumen: number }) {
    if (b.requires && !this.world.hasCompleted(this.pid, b.requires)) {
      return { enabled: false, reason: `Requires ${buildingDef(b.requires).name}` };
    }
    if (p.scrap < b.costScrap) return { enabled: false, reason: 'Not enough scrap' };
    if (p.lumen < b.costLumen) return { enabled: false, reason: 'Not enough lumen' };
    return { enabled: true, reason: '' };
  }

  // -- notices, objective, radio ---------------------------------------------------

  private buildNoticeFrame(): void {
    this.noticeEl.innerHTML = `<div class="hud-left"></div><div class="hud-feed" aria-live="polite"></div>`;
    this.noticeLeft = this.noticeEl.querySelector<HTMLElement>('.hud-left');
    this.noticeFeed = this.noticeEl.querySelector<HTMLElement>('.hud-feed');
  }

  private firstSteps = false;
  private firstStepsDone = false;
  /** Steps stay ticked once reached, even if the count later drops. */
  private stepsReached = [false, false, false, false];

  /** Skirmish only: a self-ticking checklist of the opening moves. */
  setFirstSteps(on: boolean): void {
    this.firstSteps = on;
  }

  private firstStepsHtml(): string {
    if (!this.firstSteps || this.firstStepsDone) return '';
    const w = this.world;
    const me = w.players[this.pid];
    if (!me || me.defeated) return '';
    const info = FACTIONS[me.faction];
    let workers = 0;
    let army = 0;
    let supply = false;
    let military = false;
    for (const e of w.entities) {
      if (!e.alive || e.owner !== this.pid) continue;
      if (e.kind === EKind.Unit) {
        if (unitDef(e.defId).worker) workers++;
        else army++;
      } else if (e.kind === EKind.Building && !e.underConstruction) {
        if (e.defId === info.supplyBuilding) supply = true;
        if (e.defId === info.militaryBuilding) military = true;
      }
    }
    const steps: Array<[boolean, string]> = [
      [workers >= 8, `Select your ${buildingDef(info.hq).name} and train workers (${Math.min(workers, 8)}/8)`],
      [supply, `Select a worker and build a ${buildingDef(info.supplyBuilding).name} for more supply`],
      [military, `Build a ${buildingDef(info.militaryBuilding).name} to train an army`],
      [
        army >= 6,
        TOUCH
          ? `Train an army (${Math.min(army, 6)}/6), then hold your finger on the enemy base, or tap Attack and tap it`
          : `Train an army (${Math.min(army, 6)}/6), then right-click the enemy base, or press A and click`,
      ],
    ];
    steps.forEach((s, i) => {
      if (s[0]) this.stepsReached[i] = true;
      s[0] = this.stepsReached[i];
    });
    // Retire the card once the opening is done, or after eight minutes.
    if (steps.every((s) => s[0]) || w.tick > TICK_RATE * 60 * 8) {
      this.firstStepsDone = true;
      return '';
    }
    const next = steps.findIndex((s) => !s[0]);
    return `<div class="objective first-steps">
        <b>First steps</b>
        ${steps
          .map(([done, text], i) => `<span class="${done ? 'done' : i === next ? 'next' : ''}">${escapeHtml(text)}</span>`)
          .join('')}
      </div>`;
  }

  private objectiveHtml(): string {
    const o = this.objective;
    if (!o) return this.firstStepsHtml();
    return `<div class="objective">
        <b>Objective</b>
        <span>${escapeHtml(o.text)}</span>
        ${o.progress ? `<i>${escapeHtml(o.progress)}</i>` : ''}
      </div>`;
  }

  private renderNotices(): void {
    const w = this.world;
    const left = this.noticeLeft;
    const feed = this.noticeFeed;
    if (!left || !feed) return;

    const t = this.transmission && w.tick < this.transmission.until ? this.transmission : null;
    const radio = t
      ? `<div class="radio">
           <div class="radio-head"><span class="radio-sig"><i></i><i></i><i></i><i></i></span><b>${escapeHtml(t.from)}</b><small>Incoming</small></div>
           <span>${escapeHtml(t.text)}</span>
           <div class="radio-timer"><span data-bind="radio"></span></div>
         </div>`
      : '';
    this.write(left, this.objectiveHtml() + radio);
    if (t) {
      const bar = left.querySelector<HTMLElement>('[data-bind="radio"]');
      if (bar) bar.style.width = pct(1 - (w.tick - t.from_tick) / Math.max(1, t.until - t.from_tick));
    }

    const life = TICK_RATE * 5;
    const recent = w.notices
      .filter((n) => n.player === this.pid || n.player === 0)
      .filter((n) => w.tick - n.tick < life)
      .slice(-4);
    const now = performance.now();
    const alert = this.alert && now < this.alert.until ? this.alert : null;
    if (!alert) this.alert = null;
    const html =
      recent
        .map((n) => {
          const urgent = /attack|eliminated|desync|left/i.test(n.text);
          return `<div class="notice${urgent ? ' urgent' : ''}" data-t="${n.tick}">${escapeHtml(n.text)}</div>`;
        })
        .join('') + (alert ? `<div class="notice refusal" data-a="${alert.until}">${escapeHtml(alert.text)}</div>` : '');
    this.write(feed, html);
    // Fade each line over its last second.
    feed.querySelectorAll<HTMLElement>('.notice[data-t]').forEach((el) => {
      const age = w.tick - Number(el.dataset.t);
      const o = Math.max(0, Math.min(1, (life - age) / TICK_RATE));
      el.style.opacity = o.toFixed(2);
    });
  }

  // -- end of match ------------------------------------------------------------------

  private renderBanner(): void {
    const w = this.world;
    if (w.winner === 0 && w.players[this.pid]?.defeated) {
      // Knocked out while allies fight on: say so and offer a way out,
      // instead of leaving a silent spectator view.
      if (this.bannerFor === -1) return;
      this.bannerFor = -1;
      this.bannerEl.className = 'lose eliminated';
      this.bannerEl.innerHTML = `
        <div class="banner-card">
          <div class="banner-kicker">${escapeHtml(FACTIONS[w.players[this.pid].faction].name)}</div>
          <h1>Eliminated</h1>
          <p class="banner-sub">Your forces are gone, but your allies fight on. Keep watching, or leave the match.</p>
          <button id="replay">Quit to title</button>
        </div>`;
      this.bannerEl.querySelector('#replay')?.addEventListener('click', () => window.location.reload());
      return;
    }
    if (w.winner === 0) {
      if (this.bannerFor !== 0) {
        this.bannerEl.className = 'hidden';
        this.bannerEl.innerHTML = '';
        this.bannerFor = 0;
      }
      return;
    }
    // The banner carries a button. Rewriting innerHTML every frame replaces
    // that button between pointerdown and pointerup, so the browser never
    // fires a click on it. Build the markup once per outcome instead.
    if (this.bannerFor === w.winner) return;
    this.bannerFor = w.winner;

    const me = w.players[this.pid];
    const won = w.winnerTeam !== 0 && w.winnerTeam === me.team;
    const allies = w.playerIds.filter((id) => id !== this.pid && w.areAllied(this.pid, id));
    this.bannerEl.className = won ? 'win' : 'lose';

    // In anything bigger than a duel, show the full standings.
    const standings =
      w.playerIds.length <= 2
        ? ''
        : `<table class="standings">
            <tr><th></th><th>Player</th><th>Team</th><th>Built</th><th>Lost</th><th>Mined</th></tr>
            ${w.playerIds
              .map((id) => {
                const p = w.players[id];
                const pal = PLAYER_COLORS[id];
                const out = p.defeated ? ' class="out"' : '';
                return `<tr${out}>
                  <td><i style="background:${pal.body}"></i></td>
                  <td>${escapeHtml(p.name)}</td>
                  <td>${p.team}</td>
                  <td>${p.unitsBuilt}</td>
                  <td>${p.unitsLost}</td>
                  <td>${p.scrapMined + p.lumenMined}</td>
                </tr>`;
              })
              .join('')}
          </table>`;

    const missionLine = this.objective
      ? won
        ? `Objective complete: ${escapeHtml(this.objective.text.toLowerCase())}.`
        : 'Your forces were wiped out before the objective was met.'
      : null;
    const subtitle = missionLine ?? (won
      ? allies.length > 0
        ? 'Your team holds the field.'
        : 'The opposing base has been levelled.'
      : 'Your base has fallen.');
    const secs = Math.floor(w.tick / TICK_RATE);
    const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

    this.bannerEl.innerHTML = `
      <div class="banner-card${standings ? ' wide' : ''}">
        <div class="banner-kicker">${escapeHtml(FACTIONS[me.faction].name)} &middot; ${clock}</div>
        <h1>${won ? 'Victory' : 'Defeat'}</h1>
        <p class="banner-sub">${subtitle}</p>
        ${won && this.debrief ? `<p class="debrief">${escapeHtml(this.debrief)}</p>` : ''}
        <div class="summary">
          <div><small>Scrap mined</small><b>${me.scrapMined}</b></div>
          <div><small>Lumen mined</small><b>${me.lumenMined}</b></div>
          <div><small>Units built</small><b>${me.unitsBuilt}</b></div>
          <div><small>Units lost</small><b>${me.unitsLost}</b></div>
        </div>
        ${standings}
        <button id="replay">${this.objective ? (won ? 'Next mission' : 'Back to campaign') : 'New match'}</button>
      </div>
    `;
    const btn = this.bannerEl.querySelector<HTMLButtonElement>('#replay');
    const toCampaign = !!this.objective;
    if (btn) {
      btn.addEventListener('click', () => {
        // Campaign missions land back on the campaign screen, where the next
        // mission is now unlocked; skirmishes go to the title.
        if (toCampaign) window.location.hash = `campaign-${me.faction}`;
        window.location.reload();
      });
    }
  }
}

function must(root: Document, id: string): HTMLElement {
  const el = root.getElementById(id);
  if (!el) throw new Error(`Missing HUD element #${id}`);
  return el;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function setText(el: HTMLElement, s: string): void {
  if (el.textContent !== s) el.textContent = s;
}

/** Re-triggers a one-shot CSS animation class. */
function restartClass(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
