/**
 * Normal maps from the procedural height patterns the game draws at start-up
 * (mortar joints, stone blocks, roof tiles): light areas are high, dark areas
 * are low. The result tiles seamlessly like its source.
 */

/** Tangent-space normals (RGBA bytes) from a height field; `strength` scales the slopes. */
export function heightToNormals(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(width * height * 4));
  const at = (x: number, y: number) => heights[((y + height) % height) * width + ((x + width) % width)] ?? 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Sobel gradient; canvas y runs down while texture v runs up.
      const dx =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x - 1, y) -
        at(x - 1, y + 1);
      const dy =
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1) -
        at(x - 1, y - 1) -
        2 * at(x, y - 1) -
        at(x + 1, y - 1);
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1;
      const length = Math.hypot(nx, ny, nz);
      nx /= length;
      ny /= length;
      nz /= length;
      const k = (y * width + x) * 4;
      out[k] = Math.round((nx * 0.5 + 0.5) * 255);
      out[k + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[k + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[k + 3] = 255;
    }
  }
  return out;
}

/** Luminance (0…1) of a canvas, used as height. */
export function canvasHeights(canvas: HTMLCanvasElement): Float32Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const heights = new Float32Array(canvas.width * canvas.height);
  for (let i = 0; i < heights.length; i++) {
    heights[i] =
      (0.2126 * (data[i * 4] ?? 0) + 0.7152 * (data[i * 4 + 1] ?? 0) + 0.0722 * (data[i * 4 + 2] ?? 0)) / 255;
  }
  return heights;
}

/** A canvas holding the normal map of another canvas (dark = low, or light = low when `invert`). */
export function normalCanvas(source: HTMLCanvasElement, strength: number, invert = false): HTMLCanvasElement {
  const { width, height } = source;
  const heights = canvasHeights(source);
  if (invert) for (let i = 0; i < heights.length; i++) heights[i] = 1 - (heights[i] ?? 0);
  const normals = heightToNormals(heights, width, height, strength);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.putImageData(new ImageData(normals, width, height), 0, 0);
  return canvas;
}
