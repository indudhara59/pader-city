/**
 * Measures the real colour of each roof from the aerial photos (DOP), so the
 * game can paint roofs as they are without shipping the photos themselves.
 */
import { distanceToSegment, type Point } from './buildingAnalysis';
import { pointInPolygon } from './features';

export interface OrthoTile {
  /** RGB, row-major, first row = north edge. */
  data: Uint8Array;
  width: number;
  height: number;
  minEast: number;
  minNorth: number;
  /** Edge length in metres (tiles are square). */
  size: number;
}

/** Aerial photo tiles on a regular grid, looked up by local position. */
export class OrthoMosaic {
  private readonly tiles = new Map<string, OrthoTile>();

  constructor(private readonly tileSize: number) {}

  add(i: number, j: number, tile: OrthoTile): void {
    this.tiles.set(`${i}_${j}`, tile);
  }

  /** sRGB colour at a local position, or undefined outside the photos. */
  sample(east: number, north: number): [number, number, number] | undefined {
    const i = Math.floor(east / this.tileSize);
    const j = Math.floor(north / this.tileSize);
    const tile = this.tiles.get(`${i}_${j}`);
    if (!tile) return undefined;
    const x = Math.min(tile.width - 1, Math.floor(((east - tile.minEast) / tile.size) * tile.width));
    const y = Math.min(tile.height - 1, Math.floor((1 - (north - tile.minNorth) / tile.size) * tile.height));
    if (x < 0 || y < 0) return undefined;
    const k = (y * tile.width + x) * 3;
    return [tile.data[k] ?? 0, tile.data[k + 1] ?? 0, tile.data[k + 2] ?? 0];
  }
}

const toLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (l: number) => {
  const s = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, s)) * 255);
};

/**
 * Typical colour of the area inside the outlines: samples every `step` metres
 * away from the edges (gutters, walls and neighbours), drops the darkest
 * samples (shadows, dormers) and the brightest (glare, skylights), and
 * averages the rest in linear light. Returns 0xRRGGBB, or undefined if too
 * few samples fell inside.
 */
export function measureColour(
  outlines: Point[][],
  sample: (east: number, north: number) => [number, number, number] | undefined,
  step = 0.5,
  edgeMargin = 0.6,
): number | undefined {
  const samples: [number, number, number, number][] = [];
  for (const polygon of outlines) {
    if (polygon.length < 3) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of polygon) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
    for (let x = minX + step / 2; x < maxX; x += step) {
      for (let y = minY + step / 2; y < maxY; y += step) {
        const p: Point = [x, y];
        if (!pointInPolygon(p, polygon) || nearEdge(p, polygon, edgeMargin)) continue;
        const rgb = sample(x, y);
        if (!rgb) continue;
        const luminance = 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
        samples.push([rgb[0], rgb[1], rgb[2], luminance]);
      }
    }
  }
  if (samples.length < 4) return undefined;
  samples.sort((a, b) => a[3] - b[3]);
  const from = Math.floor(samples.length * 0.35);
  const to = Math.max(from + 1, Math.floor(samples.length * 0.92));
  let r = 0;
  let g = 0;
  let b = 0;
  for (let k = from; k < to; k++) {
    const s = samples[k] as [number, number, number, number];
    r += toLinear(s[0]);
    g += toLinear(s[1]);
    b += toLinear(s[2]);
  }
  const count = to - from;
  return (toSrgb(r / count) << 16) | (toSrgb(g / count) << 8) | toSrgb(b / count);
}

function nearEdge(p: Point, polygon: Point[], margin: number): boolean {
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    if (distanceToSegment(p, polygon[j] as Point, polygon[i] as Point) < margin) return true;
  }
  return false;
}

/**
 * White balance for a set of measured colours (grey-world on the grey ones):
 * roofs with little colour (slate, concrete, gravel) should come out neutral,
 * so their average tint is the photos' colour cast. Returns per-channel gains
 * in linear light that remove it while keeping brightness.
 */
export function greyWorldGains(colours: number[]): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (const hex of colours) {
    const c = [toLinear((hex >> 16) & 0xff), toLinear((hex >> 8) & 0xff), toLinear(hex & 0xff)] as const;
    const max = Math.max(...c);
    const min = Math.min(...c);
    if (max < 0.02 || max > 0.8 || (max - min) / max > 0.35) continue;
    r += c[0];
    g += c[1];
    b += c[2];
    count++;
  }
  if (count < 20) return [1, 1, 1];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [luminance / r, luminance / g, luminance / b];
}

/** Apply linear per-channel gains to an sRGB colour. */
export function applyGains(hex: number, [gr, gg, gb]: [number, number, number]): number {
  const r = toSrgb(toLinear((hex >> 16) & 0xff) * gr);
  const g = toSrgb(toLinear((hex >> 8) & 0xff) * gg);
  const b = toSrgb(toLinear(hex & 0xff) * gb);
  return (r << 16) | (g << 8) | b;
}
