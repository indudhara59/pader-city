import { describe, expect, it } from 'vitest';
import { buildFeatures, isLandmark, pointInPolygon, PolygonIndex } from './features';
import { Heightfield } from './heightfield';
import { dashes, offsetPolyline } from './overlays';
import type { OsmArea, OsmPoint, OsmWay } from './osm';

const square: [number, number][] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

describe('pointInPolygon / PolygonIndex', () => {
  it('detects points inside and outside', () => {
    expect(pointInPolygon([5, 5], square)).toBe(true);
    expect(pointInPolygon([15, 5], square)).toBe(false);
    const index = new PolygonIndex(4);
    index.add(square);
    expect(index.contains([9.5, 9.5])).toBe(true);
    expect(index.contains([-1, 5])).toBe(false);
  });
});

describe('marking geometry', () => {
  it('cuts lines into 3 m dashes with 6 m gaps', () => {
    const parts = dashes(
      [
        [0, 0],
        [0, 30],
      ],
      3,
      6,
    );
    expect(parts).toHaveLength(4); // dashes start at 0, 9, 18, 27
    expect(parts[1]?.[0]?.[1]).toBeCloseTo(9);
    expect(parts[1]?.[parts[1].length - 1]?.[1]).toBeCloseTo(12);
  });

  it('offsets to the right of travel', () => {
    const shifted = offsetPolyline(
      [
        [0, 0],
        [0, 10],
      ],
      2,
    );
    expect(shifted[0]?.[0]).toBeCloseTo(2);
  });
});

describe('buildFeatures', () => {
  const terrain = Heightfield.build(-200, -200, 10, 41, 41, () => 1);
  const road: OsmWay = {
    id: 1,
    tags: { highway: 'residential' },
    nodeIds: [1, 2],
    points: [
      [-150, 0],
      [150, 0],
    ],
    closed: false,
  };
  const park: OsmArea = {
    id: 2,
    tags: { leisure: 'park' },
    outers: [
      [
        [-100, 20],
        [100, 20],
        [100, 120],
        [-100, 120],
      ],
    ],
  };
  const points: OsmPoint[] = [
    { id: 10, tags: { natural: 'tree' }, point: [0, 1] }, // on the road: rejected
    { id: 11, tags: { natural: 'tree' }, point: [20, 6] },
    { id: 12, tags: { amenity: 'bench' }, point: [30, 5] },
    { id: 13, tags: { highway: 'bus_stop' }, point: [40, 4] },
  ];
  const buildings = new PolygonIndex();
  buildings.add([
    [-100, 20],
    [0, 20],
    [0, 120],
    [-100, 120],
  ]);
  const features = buildFeatures({ ways: [road], areas: [park], points }, buildings, terrain);

  it('fills parks but keeps trees off roads and out of buildings', () => {
    expect(features.trees.length).toBeGreaterThan(30);
    for (const [east, north] of features.trees) {
      expect(Math.abs(north)).toBeGreaterThan(3);
      expect(east > 0 || north < 20).toBe(true);
    }
    expect(features.trees.some(([e, n]) => e === 20 && n === 6)).toBe(true);
  });

  it('places furniture facing along the nearest road', () => {
    expect(features.furniture.map(([kind]) => kind).sort()).toEqual(['bench', 'bus_stop']);
    for (const item of features.furniture) expect(Math.abs(Math.sin(item[4]))).toBeCloseTo(1);
  });

  it('recognises landmarks', () => {
    expect(isLandmark({ building: 'cathedral' })).toBe(true);
    expect(isLandmark({ amenity: 'townhall' })).toBe(true);
    expect(isLandmark({ building: 'house' })).toBe(false);
  });
});
