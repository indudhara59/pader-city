import { describe, expect, it } from 'vitest';
import { Heightfield } from '../../tools/map/lib/heightfield';
import { TerrainHeightfield } from './TerrainHeightfield';

describe('TerrainHeightfield', () => {
  const info = {
    file: 'heights.bin.gz',
    spacing: 2,
    columns: 4,
    rows: 3,
    minEast: -4,
    minNorth: -2,
    minHeight: 0,
    maxHeight: 0,
  };
  const values = Float32Array.from([0, 1, 5, 2, 3, 0, 4, 1, 2, 6, 0, 3]);
  const runtime = new TerrainHeightfield(info, values);
  const pipeline = new Heightfield(
    info.minEast,
    info.minNorth,
    info.spacing,
    info.columns,
    info.rows,
    values,
  );

  it('matches the pipeline interpolation used for draping roads and water', () => {
    for (let east = -4; east <= 2; east += 0.37) {
      for (let north = -2; north <= 2; north += 0.41) {
        expect(runtime.heightAt(east, north)).toBeCloseTo(pipeline.sample(east, north), 6);
      }
    }
  });

  it('converts world coordinates (z = -north)', () => {
    expect(runtime.heightAtWorld(-2, 0)).toBeCloseTo(runtime.heightAt(-2, 0));
    expect(runtime.heightAtWorld(0, -2)).toBeCloseTo(runtime.heightAt(0, 2));
  });

  it('reports the covered area', () => {
    expect(runtime.contains(2, 2)).toBe(true);
    expect(runtime.contains(2.1, 0)).toBe(false);
  });
});
