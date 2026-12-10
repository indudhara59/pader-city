import { describe, expect, it } from 'vitest';
import {
  analyseBuilding,
  classifyStyle,
  footprintOf,
  FootprintIndex,
  functionGroup,
  heightsOf,
  localWalls,
  OsmBuildings,
  parseOsmColour,
  storeyLayout,
  StreetIndex,
  type StyleContext,
} from './buildingAnalysis';
import { photoToAlbedo } from '../../../src/world/colour';
import type { CityBuilding } from './citygml';
import type { OsmWay } from './osm';
import { applyGains, greyWorldGains, measureColour } from './roofColour';

const ORIGIN = { easting: 1000, northing: 2000, height: 100 };

/**
 * A box building with a gable roof running east–west, in source coordinates.
 * Walls are wound counter-clockwise seen from outside (outward normals).
 */
function box(
  id: string,
  e0: number,
  n0: number,
  width: number,
  depth: number,
  eave: number,
  ridge: number,
): CityBuilding {
  const E = ORIGIN.easting + e0;
  const N = ORIGIN.northing + n0;
  const g = ORIGIN.height;
  const top = g + eave;
  const peak = g + ridge;
  const wall = (pts: number[][]) => ({ kind: 'wall' as const, rings: [pts.flat()] });
  const roof = (pts: number[][]) => ({ kind: 'roof' as const, rings: [pts.flat()] });
  const midN = N + depth / 2;
  return {
    id,
    attributes: { function: '31001_1000', roofType: '3100' },
    footprint: [[E, N, g, E + width, N, g, E + width, N + depth, g, E, N + depth, g, E, N, g]],
    polygons: [
      // south wall (normal −north)
      wall([
        [E, N, g],
        [E + width, N, g],
        [E + width, N, top],
        [E, N, top],
        [E, N, g],
      ]),
      // east wall (normal +east), gable
      wall([
        [E + width, N, g],
        [E + width, N + depth, g],
        [E + width, N + depth, top],
        [E + width, midN, peak],
        [E + width, N, top],
        [E + width, N, g],
      ]),
      // north wall (normal +north)
      wall([
        [E + width, N + depth, g],
        [E, N + depth, g],
        [E, N + depth, top],
        [E + width, N + depth, top],
        [E + width, N + depth, g],
      ]),
      // west wall (normal −east), gable
      wall([
        [E, N + depth, g],
        [E, N, g],
        [E, N, top],
        [E, midN, peak],
        [E, N + depth, top],
        [E, N + depth, g],
      ]),
      roof([
        [E, N, top],
        [E + width, N, top],
        [E + width, midN, peak],
        [E, midN, peak],
        [E, N, top],
      ]),
      roof([
        [E, midN, peak],
        [E + width, midN, peak],
        [E + width, N + depth, top],
        [E, N + depth, top],
        [E, midN, peak],
      ]),
    ],
  };
}

const street = (points: [number, number][], highway = 'residential'): OsmWay => ({
  id: 1,
  tags: { highway },
  nodeIds: points.map((_, k) => k),
  points,
  closed: false,
});

describe('wall geometry', () => {
  const building = box('A', 0, 0, 10, 8, 6, 9);
  const walls = localWalls(building, ORIGIN);

  it('finds the four vertical walls with outward normals', () => {
    expect(walls).toHaveLength(4);
    expect(walls.map((w) => w.polygon)).toEqual([0, 1, 2, 3]);
    const normals = walls.map((w) => w.normal.map((v) => Math.round(v)));
    expect(normals).toEqual([
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]);
  });

  it('leaves walls that bend round a corner to the plain mesh', () => {
    const bent: CityBuilding = {
      ...building,
      polygons: [
        {
          kind: 'wall',
          // One polygon covering two faces of a corner: (0,0)→(10,0)→(10,5) on the ground.
          rings: [
            [0, 0, 0, 10, 0, 0, 10, 5, 0, 10, 5, 6, 10, 0, 6, 0, 0, 6, 0, 0, 0].map((v, k) =>
              k % 3 === 0 ? v + ORIGIN.easting : k % 3 === 1 ? v + ORIGIN.northing : v + ORIGIN.height,
            ),
          ],
        },
      ],
    };
    expect(localWalls(bent, ORIGIN)).toHaveLength(0);
  });

  it('measures length, height and base centre', () => {
    const south = walls[0];
    expect(south?.length).toBeCloseTo(10);
    expect(south?.bottom).toBeCloseTo(0);
    expect(south?.top).toBeCloseTo(6);
    expect(south?.mid[0]).toBeCloseTo(5);
    expect(south?.mid[1]).toBeCloseTo(0);
    expect(walls[1]?.top).toBeCloseTo(9); // gable
  });

  it('takes ground, eave and ridge heights from walls and roofs', () => {
    expect(heightsOf(building, ORIGIN)).toEqual({ groundUp: 0, eaveUp: 6, topUp: 9 });
  });
});

describe('analyseBuilding', () => {
  // Two terraced houses sharing the wall at east = 10, a street 6 m south of them.
  const a = box('A', 0, 0, 10, 8, 6, 9);
  const b = box('B', 10, 0, 10, 8, 9, 12);
  const footprints = new FootprintIndex();
  const buildings = [a, b];
  buildings.forEach((building, owner) => {
    for (const polygon of footprintOf(building, ORIGIN))
      footprints.add(owner, polygon, heightsOf(building, ORIGIN).eaveUp);
  });
  const streets = new StreetIndex(
    [
      street([
        [-20, -6],
        [40, -6],
      ]),
    ],
    [],
  );
  const osm = new OsmBuildings([], []);
  const analyse = (owner: number) => {
    const building = buildings[owner] as CityBuilding;
    return analyseBuilding({
      building,
      owner,
      origin: ORIGIN,
      footprint: footprintOf(building, ORIGIN),
      heights: heightsOf(building, ORIGIN),
      footprints,
      streets,
      osm,
      landmark: false,
      roofColour: 0x884433,
    }).facade;
  };

  it('marks the wall facing the street', () => {
    const result = analyse(0);
    const south = result.walls.find((w) => w.normal[1] < -0.9);
    const north = result.walls.find((w) => w.normal[1] > 0.9);
    expect(south?.street).toBe(true);
    expect(north?.street).toBe(false);
  });

  it('marks the shared wall as covered up to the neighbour’s eaves', () => {
    const lower = analyse(0).walls.find((w) => w.normal[0] > 0.9);
    expect(lower?.coveredUp).toBeCloseTo(9); // A's east wall is fully hidden by the taller B
    const higher = analyse(1).walls.find((w) => w.normal[0] < -0.9);
    expect(higher?.coveredUp).toBeCloseTo(6); // B's west wall is free above A's eaves
  });

  it('uses the measured roof colour and fits whole storeys', () => {
    const result = analyse(1);
    expect(result.roofColor).toBe(photoToAlbedo(0x884433));
    expect(result.storeys).toBe(3);
    expect(result.style).toBe('oldtown');
  });
});

describe('classification', () => {
  const ctx = (overrides: Partial<StyleContext>): StyleContext => ({
    attributes: { function: '31001_1000', roofType: '3100' },
    osm: {},
    distanceToCentre: 2000,
    footprintArea: 120,
    wallHeight: 7,
    pointsOfInterest: 0,
    landmark: false,
    ...overrides,
  });

  it('groups ALKIS building functions', () => {
    expect(functionGroup('31001_1000')).toBe('residential');
    expect(functionGroup('31001_1100')).toBe('mixed');
    expect(functionGroup('31001_2460')).toBe('garage');
    expect(functionGroup('31001_3041')).toBe('religious');
    expect(functionGroup('31001_3044')).toBe('culture'); // parish hall
    expect(functionGroup('31001_3023')).toBe('education');
    expect(functionGroup('51009_1611')).toBe('garage');
  });

  it('chooses styles from function, roof and location', () => {
    expect(classifyStyle(ctx({}))).toBe('house');
    expect(classifyStyle(ctx({ distanceToCentre: 200 }))).toBe('oldtown');
    expect(classifyStyle(ctx({ attributes: { roofType: '1000' } }))).toBe('modern');
    expect(classifyStyle(ctx({ attributes: { function: '31001_3041' } }))).toBe('church');
    expect(classifyStyle(ctx({ attributes: { function: '31001_2460' } }))).toBe('garage');
    expect(
      classifyStyle(ctx({ attributes: { function: '31001_2000', roofType: '1000' }, footprintArea: 2000 })),
    ).toBe('industrial');
    expect(classifyStyle(ctx({ landmark: true }))).toBe('civic');
    // A department store in the centre is not an industrial hall.
    expect(
      classifyStyle(
        ctx({
          attributes: { function: '31001_2000', roofType: '1000' },
          footprintArea: 2000,
          distanceToCentre: 300,
        }),
      ),
    ).toBe('modern');
  });

  it('fits storeys between ground and eaves', () => {
    expect(storeyLayout('oldtown', false, 9.6)).toMatchObject({ storeys: 3 });
    expect(storeyLayout('oldtown', true, 13.5).storeys).toBe(4);
    expect(storeyLayout('modern', false, 20, 6)).toMatchObject({ storeys: 6 });
    // Implausible OSM levels (12 m per floor) are ignored.
    expect(storeyLayout('house', false, 6, 0.5).storeys).toBe(2);
    expect(storeyLayout('garage', false, 2.7)).toMatchObject({ storeys: 1 });
  });

  it('reads OSM colours', () => {
    expect(parseOsmColour('#ff8800')).toBe(0xff8800);
    expect(parseOsmColour('#f80')).toBe(0xff8800);
    expect(parseOsmColour('Light Grey')).toBe(0xcfcfca);
    expect(parseOsmColour('mauve-ish')).toBeUndefined();
  });
});

describe('measureColour', () => {
  it('averages the roof away from edges and shadows', () => {
    const square: [number, number][][] = [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
    ];
    // Red roof with a dark shadow band on the west third.
    const colour = measureColour(square, (e) => (e < 3 ? [20, 20, 20] : [150, 60, 40]));
    expect(colour).toBe(0x963c28);
  });

  it('gives up when nothing was sampled', () => {
    expect(
      measureColour(
        [
          [
            [0, 0],
            [1, 0],
            [0, 1],
          ],
        ],
        () => undefined,
      ),
    ).toBeUndefined();
  });
});

describe('greyWorldGains', () => {
  it('removes a blue-magenta cast from grey roofs and keeps red ones red', () => {
    const tinted = Array.from({ length: 30 }, (_, k) => 0x6e6878 + (k % 3) * 0x020202); // grey with a cast
    const gains = greyWorldGains([...tinted, 0x9a4a37]);
    const corrected = applyGains(0x6e6878, gains);
    const [r, g, b] = [(corrected >> 16) & 0xff, (corrected >> 8) & 0xff, corrected & 0xff];
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(2);
    const red = applyGains(0x9a4a37, gains);
    expect((red >> 16) & 0xff).toBeGreaterThan(red & 0xff);
  });

  it('does nothing without enough grey samples', () => {
    expect(greyWorldGains([0x9a4a37])).toEqual([1, 1, 1]);
  });
});
