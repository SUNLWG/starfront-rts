import { TILE } from '../engine/grid';
import { buildingDef, isBuildingDef, isUnitDef, unitDef } from './defs';
import { cancelConstruction, cancelQueueItem, canPlaceBuilding, enqueueUnit, placeBuilding } from './production';
import { beginAnchor, beginPack, cancelPhase, orderRelocate } from './mobile';
import { EKind } from './types';
import type { Entity, PlayerId } from './types';
import { clearPath, setMoveTarget } from './units';
import type { World } from './world';

/**
 * Everything a player can do to the world, as plain serialisable data.
 *
 * Commands carry entity *ids*, never references, for two reasons. They have to
 * survive a trip over the wire; and the ids pin down choices that would
 * otherwise be made independently on each client. Picking "the closest worker"
 * locally would iterate a Set whose order is insertion order — different on
 * every machine — so the issuing client decides and everyone replays that
 * decision.
 */
export type GameCommand =
  /**
   * `force`: attack the target even if it is your own or an ally's (friendly
   * fire). Only ever set by an explicit attack command, never a plain click.
   */
  | { k: 'order'; ids: number[]; x: number; y: number; targetId: number; attackMove: boolean; force?: boolean }
  | { k: 'rally'; ids: number[]; x: number; y: number }
  | { k: 'stop'; ids: number[] }
  | { k: 'hold'; ids: number[] }
  | { k: 'train'; bid: number; unit: string }
  | { k: 'cancelQueue'; bid: number; index: number; defId: string }
  | { k: 'cancelSite'; bid: number }
  | { k: 'place'; defId: string; tx: number; ty: number; builder: number }
  // Mobile structures. These write to grid.blocked — shared simulation state —
  // so they absolutely cannot be applied straight off a click.
  | { k: 'pack'; bid: number }
  | { k: 'anchor'; bid: number }
  | { k: 'relocate'; bid: number; x: number; y: number }
  | { k: 'cancelPhase'; bid: number };

export interface CommandOutcome {
  ok: boolean;
  /** Shown to the issuing player only; never pushed into shared world state. */
  reason?: string;
}

const NUM = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const IDS = (v: unknown): boolean =>
  Array.isArray(v) && v.length <= 512 && v.every((n) => typeof n === 'number' && Number.isInteger(n));

/**
 * Checks that a value off the wire really is a command before it is applied.
 *
 * Commands arrive as parsed JSON from another machine, so nothing about their
 * shape is guaranteed — a peer on a different build, or anyone with a console
 * open, can send whatever they like. Without this, `{k:'order', ids: 17}`
 * reaches `for (const id of ids)`, throws a TypeError out of the tick loop,
 * and because the loop re-arms itself at the end of the frame the game never
 * renders again. Validating shape here turns that into a dropped command.
 *
 * This is about shape only. Whether the sender is ALLOWED to do it is decided
 * by applyCommand, identically on every client.
 */
export function isValidCommand(v: unknown): v is GameCommand {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  switch (c.k) {
    case 'order':
      return (
        IDS(c.ids) &&
        NUM(c.x) &&
        NUM(c.y) &&
        NUM(c.targetId) &&
        typeof c.attackMove === 'boolean' &&
        (c.force === undefined || typeof c.force === 'boolean')
      );
    case 'rally':
      return IDS(c.ids) && NUM(c.x) && NUM(c.y);
    case 'stop':
    case 'hold':
      return IDS(c.ids);
    case 'train':
      return NUM(c.bid) && typeof c.unit === 'string' && isUnitDef(c.unit);
    case 'cancelQueue':
      return NUM(c.bid) && NUM(c.index) && typeof c.defId === 'string';
    case 'cancelSite':
    case 'pack':
    case 'anchor':
    case 'cancelPhase':
      return NUM(c.bid);
    case 'relocate':
      return NUM(c.bid) && NUM(c.x) && NUM(c.y);
    case 'place':
      return typeof c.defId === 'string' && isBuildingDef(c.defId) && NUM(c.tx) && NUM(c.ty) && NUM(c.builder);
    default:
      return false;
  }
}

/**
 * Resolves an id to a live entity the player actually owns.
 *
 * Every client runs this same check, so a malformed or hostile command is
 * rejected identically everywhere. That matters as much as the rejection
 * itself: a command accepted on one machine and refused on another is a
 * desync, which is far worse than a command that simply does nothing.
 */
function owned(w: World, pid: PlayerId, id: number, kind?: EKind): Entity | null {
  const e = w.get(id);
  if (!e || e.owner !== pid) return null;
  if (kind !== undefined && e.kind !== kind) return null;
  return e;
}

/** Runs an action against an owned building, or reports why it could not. */
function withBuilding(
  w: World,
  pid: PlayerId,
  bid: number,
  fn: (b: Entity) => CommandOutcome,
): CommandOutcome {
  const b = owned(w, pid, bid, EKind.Building);
  if (!b) return { ok: false, reason: 'Not yours' };
  return fn(b);
}

/** Live, owned units from a command's id list, in the order given. */
function ownedUnits(w: World, pid: PlayerId, ids: number[]): Entity[] {
  const out: Entity[] = [];
  for (const id of ids) {
    const e = owned(w, pid, id, EKind.Unit);
    if (e) out.push(e);
  }
  return out;
}

/**
 * Applies one command to the world on behalf of `pid`.
 *
 * This is the ONLY way a player mutates the simulation. It must be a pure
 * function of (world, pid, command) — no wall-clock, no Math.random, no
 * reading render or input state — because every client calls it with the same
 * arguments on the same tick and must land in the same place.
 */
export function applyCommand(w: World, pid: PlayerId, c: GameCommand): CommandOutcome {
  switch (c.k) {
    case 'order':
      return doOrder(w, pid, c);
    case 'rally':
      return doRally(w, pid, c);
    case 'stop':
    case 'hold':
      return doStopOrHold(w, pid, c);
    case 'train':
      return doTrain(w, pid, c);
    case 'cancelQueue':
      return doCancelQueue(w, pid, c);
    case 'cancelSite':
      return doCancelSite(w, pid, c);
    case 'place':
      return doPlace(w, pid, c);
    case 'pack':
      return withBuilding(w, pid, c.bid, (b) => beginPack(w, b, pid));
    case 'anchor':
      return withBuilding(w, pid, c.bid, (b) => beginAnchor(w, b, pid));
    case 'relocate':
      return withBuilding(w, pid, c.bid, (b) => orderRelocate(w, b, pid, c.x, c.y));
    case 'cancelPhase':
      return withBuilding(w, pid, c.bid, (b) => cancelPhase(w, b, pid));
    default: {
      const _exhaustive: never = c;
      void _exhaustive;
      return { ok: false, reason: 'Unknown command' };
    }
  }
}

function doOrder(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'order' }>,
): CommandOutcome {
  const units = ownedUnits(w, pid, c.ids);
  if (units.length === 0) return { ok: false };

  // The target is resolved from the world, not trusted from the command, so a
  // stale or invented id simply degrades to a move order.
  const target = c.targetId >= 0 ? w.get(c.targetId) ?? null : null;
  const hostile = !!target && w.isHostile(pid, target.owner);
  // Friendly fire: a forced attack on your own or an ally's unit or building.
  const attackIt = !!target && target.kind !== EKind.Resource && (hostile || c.force === true);

  for (const e of units) {
    const def = unitDef(e.defId);

    // A unit ordered to attack itself just stays where it is.
    if (attackIt && target && target.id !== e.id) {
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

    if (target && target.owner === pid && target.kind === EKind.Building) {
      if (def.worker && target.underConstruction) {
        e.order.kind = 'build';
        e.order.targetId = target.id;
        setMoveTarget(w, e, target.x, target.y);
        continue;
      }
      if (def.worker && e.cargo > 0 && buildingDef(target.defId).dropOff) {
        e.order.kind = 'returnCargo';
        e.depotId = target.id;
        clearPath(e);
        continue;
      }
    }

    e.order.kind = c.attackMove ? 'attackMove' : 'move';
    e.order.targetId = -1;
    setMoveTarget(w, e, c.x, c.y);
  }
  return { ok: true };
}

function doRally(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'rally' }>,
): CommandOutcome {
  let any = false;
  for (const id of c.ids) {
    const b = owned(w, pid, id, EKind.Building);
    if (!b) continue;
    b.rallyX = c.x;
    b.rallyY = c.y;
    any = true;
  }
  return { ok: any };
}

function doStopOrHold(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'stop' | 'hold' }>,
): CommandOutcome {
  const units = ownedUnits(w, pid, c.ids);
  for (const e of units) {
    e.order.kind = c.k === 'hold' ? 'hold' : 'idle';
    e.order.targetId = -1;
    clearPath(e);
  }
  return { ok: units.length > 0 };
}

function doTrain(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'train' }>,
): CommandOutcome {
  const b = owned(w, pid, c.bid, EKind.Building);
  if (!b) return { ok: false, reason: 'Not yours' };
  return enqueueUnit(w, b, c.unit);
}

function doCancelQueue(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'cancelQueue' }>,
): CommandOutcome {
  const b = owned(w, pid, c.bid, EKind.Building);
  if (!b) return { ok: false, reason: 'Not yours' };

  // The queue can shift between the click and the apply — under lockstep that
  // is several ticks, long enough for the front item to finish. Cancelling by
  // raw index would then splice whatever slid into that slot and refund the
  // wrong price. Prefer the named item at the expected index, else the nearest
  // other entry of the same type, else refuse.
  let index = -1;
  if (b.queue[c.index]?.defId === c.defId) {
    index = c.index;
  } else {
    let bestDist = Infinity;
    for (let i = 0; i < b.queue.length; i++) {
      if (b.queue[i].defId !== c.defId) continue;
      const d = Math.abs(i - c.index);
      if (d < bestDist) {
        bestDist = d;
        index = i;
      }
    }
  }
  if (index < 0) return { ok: false, reason: 'Already gone' };

  cancelQueueItem(w, b, index);
  return { ok: true };
}

function doCancelSite(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'cancelSite' }>,
): CommandOutcome {
  const b = owned(w, pid, c.bid, EKind.Building);
  if (!b) return { ok: false, reason: 'Not yours' };
  cancelConstruction(w, b);
  return { ok: true };
}

function doPlace(
  w: World,
  pid: PlayerId,
  c: Extract<GameCommand, { k: 'place' }>,
): CommandOutcome {
  const builder = owned(w, pid, c.builder, EKind.Unit);
  if (!builder || !unitDef(builder.defId).worker) {
    return { ok: false, reason: 'Select a worker first' };
  }
  // requireExplored is false here: fog is per-player, and gating a shared
  // simulation on one player's visibility would make the command legal on
  // their client and illegal on everyone else's.
  const check = canPlaceBuilding(w, pid, c.defId, c.tx, c.ty, false);
  if (!check.ok) return check;

  const site = placeBuilding(w, pid, c.defId, c.tx, c.ty, [builder], false);
  return site ? { ok: true } : { ok: false, reason: 'Cannot build there' };
}

/**
 * Picks the worker nearest a build site from a selection.
 *
 * Run on the issuing client only; the chosen id travels in the command so
 * every client builds with the same worker. Ties break on entity id so even
 * this local choice is stable.
 */
export function nearestWorker(workers: Entity[], tx: number, ty: number): Entity | null {
  const cx = tx * TILE;
  const cy = ty * TILE;
  let best: Entity | null = null;
  let bestD = Infinity;
  for (const wkr of workers) {
    const d = Math.hypot(wkr.x - cx, wkr.y - cy);
    if (d < bestD - 0.0001 || (Math.abs(d - bestD) <= 0.0001 && best !== null && wkr.id < best.id)) {
      bestD = d;
      best = wkr;
    }
  }
  return best;
}
