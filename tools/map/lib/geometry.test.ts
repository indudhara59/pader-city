import { describe, expect, it } from 'vitest';
import { Heightfield } from './heightfield';
import { assembleRings, type OsmWay } from './osm';
import { densify, roadStyle } from './overlays';
import { openRing, triangulatePolygon3D } from './triangulate';

describe('triangulatePolygon3D', () => {
  it('triangulates a vertical wall and winds triangles along its normal', () => {
    // Wall in the east/up plane, listed counter-clockwise seen from the south (normal -north).
    const ring = [0, 0, 0, 4, 0, 0, 4, 0, 3, 0, 0, 3, 0, 0, 0];
    const result = triangulatePolygon3D([ring]);
    expect(result).toBeDefined();
    expect(result?.indices).toHaveLength(6);
    expect(result?.normal[1]).toBeCloseTo(-1);
    expect(result?.area).toBeCloseTo(12);
  });

  it('supports holes', () => {
    const outer = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0];
    const hole = [4, 4, 0, 4, 6, 0, 6, 6, 0, 6, 4, 0];
    const result = triangulatePolygon3D([outer, hole]);
    expect(result?.positions).toHaveLength(24);
    expect(result?.indices.length).toBeGreaterThanOrEqual(24);
  });

  it('rejects degenerate polygons', () => {
    expect(triangulatePolygon3D([[0, 0, 0, 1, 1, 1, 2, 2, 2]])).toBeUndefined();
  });

  it('removes the repeated closing vertex', () => {
    expect(openRing([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0])).toHaveLength(9);
  });
});

describe('Heightfield', () => {
  const field = Heightfield.build(0, 0, 2, 3, 3, (e, n) => e + 10 * n);

  it('reproduces planar terrain exactly', () => {
    expect(field.sample(1, 1)).toBeCloseTo(11);
    expect(field.sample(3.5, 0.5)).toBeCloseTo(8.5);
  });

  it('clamps outside the grid', () => {
    expect(field.sample(-10, -10)).toBeCloseTo(0);
  });

  it('fills holes from neighbours', () => {
    const holes = Heightfield.build(0, 0, 1, 3, 1, (e) => (e === 1 ? Number.NaN : 6));
    expect(holes.at(1, 0)).toBe(6);
  });
});

describe('OpenStreetMap helpers', () => {
  const way = (id: number, nodeIds: number[]): OsmWay => ({
    id,
    tags: {},
    nodeIds,
    points: nodeIds.map((n) => [n, n * 2] as [number, number]),
    closed: false,
  });

  it('assembles multipolygon rings from split and reversed ways', () => {
    const rings = assembleRings([way(1, [1, 2, 3]), way(2, [1, 4, 3])]);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(4);
  });

  it('styles roads by type and skips tunnels and areas', () => {
    expect(roadStyle({ highway: 'primary' })).toEqual({ material: 'road', width: 9 });
    expect(roadStyle({ highway: 'primary', lanes: '4' })?.width).toBeCloseTo(13.4);
    expect(roadStyle({ highway: 'pedestrian' })?.material).toBe('paving');
    expect(roadStyle({ highway: 'primary', tunnel: 'yes' })).toBeUndefined();
    expect(roadStyle({ highway: 'pedestrian', area: 'yes' })).toBeUndefined();
    expect(roadStyle({ highway: 'path' })).toBeUndefined();
  });

  it('densifies long segments', () => {
    const points = densify(
      [
        [0, 0],
        [10, 0],
      ],
      2,
    );
    expect(points).toHaveLength(6);
    expect(points[1]).toEqual([2, 0]);
  });
});
