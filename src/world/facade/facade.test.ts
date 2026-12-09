import { describe, expect, it } from 'vitest';
import type { FacadeBuilding, FacadeWall } from '../facadeFormat';
import { buildChunkFacades, openingOutline } from './facadeGeometry';
import { layoutWall, rectInside, subtractIntervals, wallFrame, type Point2 } from './facadeLayout';

/** A 12 m wide, 10 m high south wall (normal −north) of a building whose ground is at 0. */
const southWall = (overrides: Partial<FacadeWall> = {}): FacadeWall => ({
  ring: [0, 0, 0, 12, 0, 0, 12, 0, 10, 0, 0, 10],
  normal: [0, -1],
  street: true,
  ...overrides,
});

/** East gable wall (normal +east), 8 m deep, eaves at 10, ridge at 14. */
const gableWall: FacadeWall = {
  ring: [12, 0, 0, 12, 8, 0, 12, 8, 10, 12, 4, 14, 12, 0, 10],
  normal: [1, 0],
  street: false,
};

const building = (overrides: Partial<FacadeBuilding> = {}): FacadeBuilding => ({
  id: 'DENW_TEST',
  style: 'oldtown',
  material: 'plaster',
  wallColor: 0xeeddcc,
  roofColor: 0x884433,
  trimColor: 0xffffff,
  groundUp: 0,
  eaveUp: 10,
  storeys: 3,
  groundFloorHeight: 3.6,
  floorHeight: 3.2,
  shop: false,
  walls: [southWall(), gableWall],
  ...overrides,
});

const insideWall = (outline: Point2[], points: Point2[]) =>
  points.every(([s, v]) => rectInside(outline, s, s, v, v, 0));

describe('wallFrame', () => {
  it('maps the wall into (s, v) with tangent × up = normal', () => {
    const frame = wallFrame(building(), southWall());
    // Normal (0, −1) → tangent (1, 0): s runs east.
    expect(frame.tangent).toEqual([1, 0]);
    expect(frame.sMin).toBeCloseTo(0);
    expect(frame.sMax).toBeCloseTo(12);
    expect(frame.vMax).toBeCloseTo(10);
    expect(frame.gable).toBe(false);
    expect(wallFrame(building(), gableWall).gable).toBe(true);
  });
});

describe('layoutWall', () => {
  it('places windows on every storey and a door on the street side', () => {
    const { openings, frame } = layoutWall(building(), southWall(), 0);
    const doors = openings.filter((o) => o.kind === 'door');
    const windows = openings.filter((o) => o.kind === 'window');
    expect(doors).toHaveLength(1);
    expect(windows.length).toBeGreaterThanOrEqual(3 * 4 - 1);
    for (const o of openings) expect(insideWall(frame.outline, openingOutline(o))).toBe(true);
    // Windows of a storey stay below the next floor line.
    for (const o of windows) {
      const floorTop = o.v0 < 3.6 ? 3.6 : o.v0 < 6.8 ? 6.8 : 10;
      expect(o.v1).toBeLessThanOrEqual(floorTop);
    }
  });

  it('puts shopfronts with signs on street-facing ground floors of shops', () => {
    const { openings, trims } = layoutWall(building({ shop: true }), southWall(), 0);
    expect(openings.some((o) => o.kind === 'shop')).toBe(true);
    expect(openings.filter((o) => o.kind === 'window' && o.v0 < 3.6)).toHaveLength(0);
    expect(trims.some((t) => !t.minor && t.v0 > 2 && t.v1 < 3.6 && t.w1 > 0.05)).toBe(true);
  });

  it('keeps back walls free of doors and shops', () => {
    const { openings } = layoutWall(building({ shop: true }), southWall({ street: false }), 0);
    expect(openings.some((o) => o.kind === 'door' || o.kind === 'shop')).toBe(false);
  });

  it('leaves walls covered by a neighbour without openings below its roof', () => {
    const covered = layoutWall(building(), southWall({ coveredUp: 10 }), 0);
    expect(covered.openings).toHaveLength(0);
    const partly = layoutWall(building(), southWall({ coveredUp: 5 }), 0);
    expect(partly.openings.length).toBeGreaterThan(0);
    for (const o of partly.openings) expect(o.v0).toBeGreaterThan(5);
  });

  it('adds a gable window and keeps everything inside the gable outline', () => {
    const { openings, frame } = layoutWall(building(), gableWall, 1);
    expect(openings.some((o) => o.kind === 'gable')).toBe(true);
    for (const o of openings) expect(insideWall(frame.outline, openingOutline(o))).toBe(true);
  });

  it('gives garages doors on the street side only', () => {
    const garage = building({ style: 'garage', storeys: 1, eaveUp: 2.6, groundFloorHeight: 2.6 });
    const wall = southWall({ ring: [0, 0, 0, 6, 0, 0, 6, 0, 2.6, 0, 0, 2.6] });
    expect(layoutWall(garage, wall, 0).openings.map((o) => o.kind)).toEqual(['garage', 'garage']);
    expect(layoutWall(garage, { ...wall, street: false }, 0).openings).toHaveLength(0);
  });

  it('gives churches tall pointed windows', () => {
    const church = building({
      style: 'church',
      material: 'sandstone',
      storeys: 1,
      eaveUp: 16,
      groundFloorHeight: 16,
    });
    const wall = southWall({ ring: [0, 0, 0, 30, 0, 0, 30, 0, 16, 0, 0, 16] });
    const lancets = layoutWall(church, wall, 0).openings.filter((o) => o.kind === 'lancet');
    expect(lancets.length).toBeGreaterThanOrEqual(4);
    for (const o of lancets) {
      expect(o.arch).toBeGreaterThan(0);
      expect(o.v1 - o.v0).toBeGreaterThan(4);
    }
  });

  it('keeps openings above the ground in front of the wall on slopes', () => {
    const { openings } = layoutWall(building(), southWall({ terrainUp: 1.5 }), 0);
    expect(openings.length).toBeGreaterThan(0);
    for (const o of openings) expect(o.v0).toBeGreaterThanOrEqual(1.5);
    const door = openings.find((o) => o.kind === 'door');
    expect(door?.v0).toBeCloseTo(1.55);
  });

  it('fills taller walls of a building with more storeys', () => {
    const tall = southWall({ ring: [0, 0, 0, 12, 0, 0, 12, 0, 16.5, 0, 0, 16.5] });
    const rows = new Set(
      layoutWall(building(), tall, 0)
        .openings.filter((o) => o.kind === 'window')
        .map((o) => Math.round(o.v0)),
    );
    expect(rows.size).toBe(5); // ground floor + 4 upper floors of 3.2 m below 16.5 m
  });

  it('glazes glass facades bay by bay with shops below', () => {
    const glass = building({ style: 'modern', material: 'glass', shop: true });
    const { openings } = layoutWall(glass, southWall(), 0);
    const panes = openings.filter((o) => o.kind === 'curtain');
    expect(panes.length).toBeGreaterThanOrEqual(2 * 3);
    expect(openings.some((o) => o.kind === 'shop')).toBe(true);
  });

  it('is deterministic', () => {
    expect(layoutWall(building(), southWall(), 0)).toEqual(layoutWall(building(), southWall(), 0));
  });
});

describe('buildChunkFacades', () => {
  const geometry = buildChunkFacades({ buildings: [building({ shop: true })] });

  it('cuts holes: the wall area shrinks by the openings', () => {
    const wall = geometry.walls.plaster;
    let area = 0;
    const p = wall.positions;
    // Front faces of the south wall lie in the plane z = 0 (north = 0) and face +z (three.js south).
    for (let t = 0; t < wall.indices.length; t += 3) {
      const [a, b, c] = [
        wall.indices[t] as number,
        wall.indices[t + 1] as number,
        wall.indices[t + 2] as number,
      ];
      if (Math.abs((p[a * 3 + 2] as number) - 0) > 1e-6 || Math.abs(wall.normals[a * 3 + 2] as number) < 0.9)
        continue;
      const ab = [
        (p[b * 3] as number) - (p[a * 3] as number),
        (p[b * 3 + 1] as number) - (p[a * 3 + 1] as number),
      ];
      const ac = [
        (p[c * 3] as number) - (p[a * 3] as number),
        (p[c * 3 + 1] as number) - (p[a * 3 + 1] as number),
      ];
      area += ((ab[0] as number) * (ac[1] as number) - (ab[1] as number) * (ac[0] as number)) / 2;
    }
    const layout = layoutWall(building({ shop: true }), southWall(), 0);
    const holes = layout.openings.reduce((sum, o) => sum + (o.s1 - o.s0) * (o.v1 - o.v0), 0);
    // Positive: all front triangles wind towards the viewer in the south (+z).
    expect(area).toBeCloseTo(12 * 10 - holes, 3);
  });

  it('creates glass, reveals and trim boxes', () => {
    expect(geometry.glass.indices.length).toBeGreaterThan(0);
    expect(geometry.glass.window.length / 4).toBe(geometry.glass.vertexCount);
    expect(geometry.majorBoxes.count).toBeGreaterThan(0);
    expect(geometry.minorBoxes.count).toBeGreaterThan(0);
    expect(geometry.majorBoxes.matrices.length).toBe(geometry.majorBoxes.count * 16);
  });

  it('can leave out minor details for distant chunks', () => {
    const far = buildChunkFacades({ buildings: [building({ shop: true })] }, { minor: false });
    expect(far.minorBoxes.count).toBe(0);
    expect(far.glass.vertexCount).toBe(geometry.glass.vertexCount);
  });
});

describe('subtractIntervals', () => {
  it('removes the openings from a band', () => {
    expect(
      subtractIntervals(
        [0, 10],
        [
          { s0: 2, s1: 3 },
          { s0: 6, s1: 8 },
        ],
      ),
    ).toEqual([
      [0, 2],
      [3, 6],
      [8, 10],
    ]);
  });
});
