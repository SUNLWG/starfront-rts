import { FACTIONS, buildingDef, unitDef } from '../sim/defs';
import type { BuildingDef, MobileSpec, UnitDef } from '../sim/defs';
import { drawBuildingShape, drawUnitShape, drawResourceShape, lookForRole } from '../render/shapes';
import { LUMEN_COLOR, LUMEN_EDGE, SCRAP_COLOR, SCRAP_EDGE, paletteFor, PLAYER_COLORS } from '../sim/colors';
import { EKind, TICK_RATE } from '../sim/types';
import type { Entity, Player, PlayerId } from '../sim/types';
import type { World } from '../sim/world';

/** Player names come from a lobby, so they are never trusted as markup. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

export interface CommandButton {
  key: string;
  label: string;
  sub: string;
  costScrap: number;
  costLumen: number;
  enabled: boolean;
  reason: string;
  action: () => void;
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

/** Everything the DOM HUD needs for one frame. */
export class Hud {
  private resEl: HTMLElement;
  private selEl: HTMLElement;
  private cmdEl: HTMLElement;
  private noticeEl: HTMLElement;
  private bannerEl: HTMLElement;
  /** Winning player the banner markup was built for; 0 while the match runs. */
  private bannerFor = 0;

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
  }

  /** Current mission objective, or null in a skirmish. */
  private objective: { text: string; progress: string } | null = null;

  /** Radio chatter on screen, and the tick it stops showing. */
  private transmission: { from: string; text: string; until: number } | null = null;
  /** Campaign debrief for the victory screen. */
  private debrief: string | null = null;

  showTransmission(from: string, text: string): void {
    // Long lines stay up longer: roughly reading speed, never under 8 seconds.
    const seconds = Math.max(8, text.length / 14);
    this.transmission = { from, text, until: this.world.tick + Math.round(seconds * TICK_RATE) };
  }

  setDebrief(text: string | null): void {
    this.debrief = text;
  }

  setObjective(o: { text: string; progress: string } | null): void {
    this.objective = o;
  }

  update(selection: Set<number>, elapsedTicks: number): void {
    this.renderResources(elapsedTicks);
    const ents = [...selection]
      .map((id) => this.world.get(id))
      .filter((e): e is Entity => !!e);
    this.renderSelection(ents);
    this.renderCommands(ents);
    this.renderNotices();
    this.renderBanner();
  }

  private renderResources(elapsedTicks: number): void {
    const p = this.world.players[this.pid];
    const secs = Math.floor(elapsedTicks / TICK_RATE);
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    const over = p.supplyUsed >= p.supplyCap;

    this.resEl.innerHTML = `
      <span class="res res-scrap"><i></i>${p.scrap}</span>
      <span class="res res-lumen"><i></i>${p.lumen}</span>
      <span class="res res-supply${over ? ' warn' : ''}"><i></i>${p.supplyUsed}/${p.supplyCap}</span>
      <span class="res res-clock">${mm}:${ss}</span>
      <span class="res res-faction">${FACTIONS[p.faction].name}</span>
    `;
  }

  private renderSelection(ents: Entity[]): void {
    if (ents.length === 0) {
      this.selEl.innerHTML = `<div class="sel-empty">Nothing selected</div>`;
      return;
    }

    if (ents.length === 1) {
      const e = ents[0];
      if (e.kind === EKind.Building) {
        const def = buildingDef(e.defId);
        this.selEl.innerHTML = `
          <div class="sel-title">${def.name}</div>
          <div class="sel-role">${def.role}</div>
          <div class="sel-hp">${Math.ceil(e.hp)} / ${def.hp} HP</div>
          ${e.underConstruction ? `<div class="sel-note">Building ${Math.round(e.buildProgress * 100)}%</div>` : ''}
          <div class="sel-blurb">${def.blurb}</div>
          ${this.queueHtml(e)}
        `;
        this.wireQueue(e);
      } else if (e.kind === EKind.Unit) {
        const def = unitDef(e.defId);
        this.selEl.innerHTML = `
          <div class="sel-title">${def.name}</div>
          <div class="sel-role">${def.role}</div>
          <div class="sel-hp">${Math.ceil(e.hp)} / ${def.hp} HP</div>
          <div class="sel-stats">
            <span>DMG ${def.damage}</span>
            <span>RNG ${(def.range / 24).toFixed(1)}</span>
            <span>ARM ${def.armor}</span>
          </div>
          ${e.cargo > 0 ? `<div class="sel-note">Carrying ${e.cargo} ${e.cargoKind}</div>` : ''}
          <div class="sel-blurb">${def.blurb}</div>
        `;
      } else {
        this.selEl.innerHTML = `
          <div class="sel-title">${e.resKind === 'scrap' ? 'Scrap Field' : 'Lumen Vent'}</div>
          <div class="sel-hp">${e.amount} remaining</div>
        `;
      }
      this.drawPortrait(e);
      return;
    }

    // Group multi-selections by type.
    const counts = new Map<string, number>();
    for (const e of ents) {
      counts.set(e.defId, (counts.get(e.defId) ?? 0) + 1);
    }
    const chips = [...counts.entries()]
      .map(([defId, n]) => {
        const name = this.world.isUnit(defId) ? unitDef(defId).name : buildingDef(defId).name;
        return `<span class="chip">${name} ×${n}</span>`;
      })
      .join('');
    this.selEl.innerHTML = `
      <div class="sel-title">${ents.length} selected</div>
      <div class="chips">${chips}</div>
    `;
  }

  private drawPortrait(e: Entity): void {
    const portrait = document.createElement('canvas');
    portrait.width = portrait.height = 128;
    portrait.className = 'selection-portrait';
    portrait.setAttribute('aria-hidden', 'true');
    const ctx = portrait.getContext('2d');
    if (!ctx) return;
    ctx.translate(64, 64);
    const palette = paletteFor(e.owner);
    if (e.kind === EKind.Building) {
      const def = buildingDef(e.defId);
      drawBuildingShape(ctx, lookForRole(def.role), 118, 118, palette, FACTIONS[def.faction].style, 0);
    } else if (e.kind === EKind.Unit) {
      drawUnitShape(ctx, unitDef(e.defId).shape, 44, palette);
    } else {
      const scrap = e.resKind === 'scrap';
      drawResourceShape(ctx, e.resKind, 44, scrap ? SCRAP_COLOR : LUMEN_COLOR,
        scrap ? SCRAP_EDGE : LUMEN_EDGE, 1, 0);
    }
    this.selEl.prepend(portrait);
  }

  private queueHtml(e: Entity): string {
    if (e.queue.length === 0) return '';
    const items = e.queue
      .map((q, i) => {
        const pct = Math.round((1 - q.remaining / q.total) * 100);
        return `<button class="qitem" data-qi="${i}" data-qd="${q.defId}" title="Click to cancel">
            <span class="qname">${unitDef(q.defId).name}</span>
            <span class="qbar"><span style="width:${i === 0 ? pct : 0}%"></span></span>
          </button>`;
      })
      .join('');
    return `<div class="queue">${items}</div>`;
  }

  private wireQueue(e: Entity): void {
    this.selEl.querySelectorAll<HTMLButtonElement>('.qitem').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.qi);
        this.cb.onCancelQueue(e, i, btn.dataset.qd ?? '');
      });
    });
  }

  private renderCommands(ents: Entity[]): void {
    const buttons = this.buildCommands(ents);
    if (buttons.length === 0) {
      this.cmdEl.innerHTML = '';
      return;
    }
    this.cmdEl.innerHTML = buttons
      .map(
        (b, i) => `
      <button class="cmd${b.enabled ? '' : ' disabled'}" data-ci="${i}" ${b.enabled ? '' : 'disabled'}
              title="${escapeAttr(b.reason || b.sub)}">
        <span class="cmd-key">${b.key}</span>
        <span class="cmd-label">${b.label}</span>
        ${
          b.costScrap || b.costLumen
            ? `<span class="cmd-cost">
                 ${b.costScrap ? `<em class="c-scrap">${b.costScrap}</em>` : ''}
                 ${b.costLumen ? `<em class="c-lumen">${b.costLumen}</em>` : ''}
               </span>`
            : `<span class="cmd-cost">${b.sub}</span>`
        }
      </button>`,
      )
      .join('');

    this.cmdEl.querySelectorAll<HTMLButtonElement>('.cmd').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = buttons[Number(btn.dataset.ci)];
        if (b.enabled) b.action();
      });
    });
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
          enabled,
          reason: reason || u.blurb,
          action: () => this.cb.onTrain(b, unitId),
        });
      }

      // One button whose meaning follows the structure's state, so the control
      // never competes with the production hotkeys above.
      if (def.mobile) out.push(this.mobileButton(b, def.mobile, p));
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
        action: () => this.cb.onAttackMove(),
      });
      out.push({
        key: 'S',
        label: 'Stop',
        sub: '',
        costScrap: 0,
        costLumen: 0,
        enabled: true,
        reason: 'Cancel current orders',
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
        return {
          key: 'P',
          label: 'Pack Up',
          sub: `${secs(spec.packTicks)}s`,
          costScrap: spec.costScrap,
          costLumen: spec.costLumen,
          enabled: afford && !b.underConstruction,
          reason: afford
            ? `Fold up and walk. Trains nothing, accepts no cargo and supplies no population until it anchors again.`
            : 'Not enough resources',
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
          reason: 'Plant here. Right-click the map to walk somewhere first.',
          action: () => this.cb.onAnchor(b),
        };
      default:
        return {
          key: 'P',
          label: 'Cancel',
          sub: `${Math.ceil(b.phaseTimer / TICK_RATE)}s left`,
          costScrap: 0,
          costLumen: 0,
          enabled: true,
          reason:
            b.mobility === 'packing'
              ? 'Stop packing. The cost already paid is not refunded.'
              : 'Abandon the landing and keep walking.',
          action: () => this.cb.onCancelPhase(b),
        };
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

  private objectiveHtml(): string {
    const o = this.objective;
    if (!o) return '';
    return `<div class="objective">
        <b>Objective</b>
        <span>${escapeHtml(o.text)}</span>
        ${o.progress ? `<i>${escapeHtml(o.progress)}</i>` : ''}
      </div>`;
  }

  private renderNotices(): void {
    const w = this.world;
    const recent = w.notices
      .filter((n) => n.player === this.pid || n.player === 0)
      .filter((n) => w.tick - n.tick < TICK_RATE * 5)
      .slice(-3);
    const t = this.transmission && w.tick < this.transmission.until ? this.transmission : null;
    const radio = t
      ? `<div class="radio"><b>${escapeHtml(t.from)}</b><span>${escapeHtml(t.text)}</span></div>`
      : '';
    this.noticeEl.innerHTML =
      this.objectiveHtml() + radio + recent.map((n) => `<div>${escapeHtml(n.text)}</div>`).join('');
  }

  private renderBanner(): void {
    const w = this.world;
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
        ? `Objective complete — ${escapeHtml(this.objective.text.toLowerCase())}.`
        : 'Your forces were wiped out before the objective was met.'
      : null;
    const subtitle = missionLine ?? (won
      ? allies.length > 0
        ? 'Your team holds the field.'
        : 'The opposing base has been levelled.'
      : 'Your base has fallen.');

    this.bannerEl.innerHTML = `
      <h1>${won ? 'Victory' : 'Defeat'}</h1>
      <p>${subtitle}</p>
      ${won && this.debrief ? `<p class="debrief">${escapeHtml(this.debrief)}</p>` : ''}
      <div class="summary">
        <span>Scrap mined <b>${me.scrapMined}</b></span>
        <span>Lumen mined <b>${me.lumenMined}</b></span>
        <span>Units built <b>${me.unitsBuilt}</b></span>
        <span>Units lost <b>${me.unitsLost}</b></span>
      </div>
      ${standings}
      <button id="replay">New match</button>
    `;
    const btn = this.bannerEl.querySelector<HTMLButtonElement>('#replay');
    if (btn) btn.addEventListener('click', () => window.location.reload());
  }
}

function must(root: Document, id: string): HTMLElement {
  const el = root.getElementById(id);
  if (!el) throw new Error(`Missing HUD element #${id}`);
  return el;
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
