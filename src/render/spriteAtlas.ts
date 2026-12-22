/** A packed sheet with one lazily generated copy per team color. */
export class SpriteAtlas {
  private image?: HTMLImageElement;
  private colors = new Map<string, HTMLCanvasElement>();

  constructor(private url: string, private columns: number) {}

  draw(
    ctx: CanvasRenderingContext2D, index: number, width: number, height: number, color?: string,
  ): boolean {
    if (!this.image) {
      this.image = new Image();
      this.image.src = this.url;
    }
    if (!this.image.complete || !this.image.naturalWidth) return false;
    let source: HTMLCanvasElement | HTMLImageElement = this.image;
    if (color) {
      let painted = this.colors.get(color);
      if (!painted) {
        painted = colorSheet(this.image, color);
        this.colors.set(color, painted);
      }
      source = painted;
    }
    const cell = this.image.naturalWidth / this.columns;
    ctx.drawImage(source, (index % this.columns) * cell, Math.floor(index / this.columns) * cell,
      cell, cell, -width / 2, -height / 2, width, height);
    return true;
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
    const r = data[i], g = data[i + 1], b = data[i + 2];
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
