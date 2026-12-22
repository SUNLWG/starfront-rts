import { SpriteAtlas } from './spriteAtlas';
import type { ShapeId } from '../sim/defs';
import type { PlayerPalette } from '../sim/colors';
import concord from './art/concord.png';
import tessellate from './art/tessellate.png';
import wayfarers from './art/wayfarers.png';

const sheets = [
  { url: concord, shapes: ['drone', 'chevron', 'bulk', 'mortar', 'medic', 'raider', 'wedge'] },
  { url: tessellate, shapes: ['mote', 'sliver', 'cluster', 'monolith', 'specter', 'phantom', 'sentinel'] },
  { url: wayfarers, shapes: ['porter', 'drifter', 'rambler', 'skipper', 'lofter', 'tinker', 'braceback'] },
] satisfies { url: string; shapes: ShapeId[] }[];

const sprites = new Map<ShapeId, { atlas: SpriteAtlas; index: number }>();
for (const { url, shapes } of sheets) {
  const atlas = new SpriteAtlas(url, 4);
  shapes.forEach((shape, index) => sprites.set(shape, { atlas, index }));
}

export function drawUnitSprite(
  ctx: CanvasRenderingContext2D, shape: ShapeId, size: number, palette: PlayerPalette,
): boolean {
  const sprite = sprites.get(shape);
  const side = size * 2.65;
  return sprite?.atlas.draw(ctx, sprite.index, side, side, palette.body) ?? false;
}
