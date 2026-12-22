import type { FactionStyle } from '../../sim/defs';
import type { Ctx, StructureArgs, StructurePainter } from './common';
import { paintConcord } from './concord';
import { paintTessellate } from './tessellate';
import { paintWayfarer } from './wayfarer';

export type { StructureArgs } from './common';

const PAINTERS: Record<FactionStyle, StructurePainter> = {
  industrial: paintConcord,
  crystal: paintTessellate,
  nomad: paintWayfarer,
};

/** Draws one structure centred on the origin, in its faction's look. */
export function drawStructure(ctx: Ctx, style: FactionStyle, a: StructureArgs): void {
  ctx.save();
  PAINTERS[style](ctx, a);
  ctx.restore();
}
