import { describe, expect, it } from 'vitest';
import { compactIndices, fitTexture, flipWinding, toGameAxes } from './meshTransform';

describe('mesh transform', () => {
  it('scales east/north and maps them to game axes', () => {
    // Offsets as stored for the cathedral tile: scale_x 1.1469, scale_y 1.0815.
    const positions = new Float32Array([24.414, -24.414, 10, 0, 1, -2]);
    toGameAxes(positions, 1.1469, 1.0815);
    expect(positions[0]).toBeCloseTo(28.0, 1); // east = half size of the OBB
    expect(positions[1]).toBeCloseTo(10); // up
    expect(positions[2]).toBeCloseTo(26.4, 1); // −north
    expect(positions[3]).toBeCloseTo(0);
    expect(positions[4]).toBeCloseTo(-2);
    expect(positions[5]).toBeCloseTo(-1.0815);
  });

  it('flips triangle winding', () => {
    const indices = new Uint16Array([0, 1, 2, 3, 4, 5]);
    flipWinding(indices);
    expect([...indices]).toEqual([0, 2, 1, 3, 5, 4]);
  });

  it('uses 16-bit indices for small meshes only', () => {
    expect(compactIndices(new Uint32Array([0, 1, 2]), 3)).toBeInstanceOf(Uint16Array);
    expect(compactIndices(new Uint32Array([0, 1, 70000]), 70001)).toBeInstanceOf(Uint32Array);
  });

  it('fits textures into the size limit', () => {
    expect(fitTexture(2048, 1024, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fitTexture(512, 512, 1024)).toEqual({ width: 512, height: 512 });
  });
});
