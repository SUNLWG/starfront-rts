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

interface Sheet {
  image: HTMLImageElement;
  colors: Map<string, HTMLCanvasElement>;
}

const sprites = new Map<ShapeId, { sheet: Sheet; index: number }>();

function loadSprites(): void {
  for (const { url, shapes } of sheets) {
    const sheet: Sheet = { image: new Image(), colors: new Map() };
    sheet.image.src = url;
    shapes.forEach((shape, index) => sprites.set(shape, { sheet, index }));
  }
}

// Repaint teal armor while retaining the shading, wear and neutral materials.
function colorSheet(image: HTMLImageElement, color: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  const rgb = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (!data[i + 3] || g < b * 0.83 || b < g * 0.64) continue;
    const weight = Math.min(1, Math.max(0, (Math.min(g, b) - r - 5) / 24));
    if (weight === 0) continue;
    const shade = Math.max(g, b) / 176;
    for (let c = 0; c < 3; c++) {
      data[i + c] += (rgb[c] * shade - data[i + c]) * weight;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

export function drawUnitSprite(
  ctx: CanvasRenderingContext2D, shape: ShapeId, size: number, palette: PlayerPalette,
): boolean {
  if (!sprites.size) loadSprites();
  const sprite = sprites.get(shape);
  if (!sprite) return false;
  const { sheet, index } = sprite;
  if (!sheet.image.complete || !sheet.image.naturalWidth) return false;
  let atlas = sheet.colors.get(palette.body);
  if (!atlas) {
    atlas = colorSheet(sheet.image, palette.body);
    sheet.colors.set(palette.body, atlas);
  }
  const cell = atlas.width / 4;
  const side = size * 2.65;
  ctx.drawImage(atlas, (index % 4) * cell, Math.floor(index / 4) * cell,
    cell, cell, -side / 2, -side / 2, side, side);
  return true;
}
