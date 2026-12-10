import { describe, expect, it } from 'vitest';
import { heightToNormals } from './normalMap';

const decode = (bytes: Uint8ClampedArray, k: number) =>
  [0, 1, 2].map((c) => ((bytes[k * 4 + c] ?? 0) / 255) * 2 - 1);

describe('heightToNormals', () => {
  it('points straight out on flat ground', () => {
    const normals = heightToNormals(new Float32Array(16).fill(0.5), 4, 4, 2);
    const [x, y, z] = decode(normals, 5);
    expect(x).toBeCloseTo(0, 1);
    expect(y).toBeCloseTo(0, 1);
    expect(z).toBeCloseTo(1, 1);
  });

  it('tilts away from higher ground', () => {
    // Height rises to the right (+u): the surface faces left (−x).
    const heights = new Float32Array(64).map((_, i) => (i % 8) / 8);
    const [x] = decode(heightToNormals(heights, 8, 8, 2), 8 * 3 + 3);
    expect(x).toBeLessThan(-0.2);
    // Height rises downwards in the canvas, i.e. towards −v: the surface faces +v.
    const down = new Float32Array(64).map((_, i) => Math.floor(i / 8) / 8);
    const [, y] = decode(heightToNormals(down, 8, 8, 2), 8 * 3 + 3);
    expect(y).toBeGreaterThan(0.2);
  });
});
