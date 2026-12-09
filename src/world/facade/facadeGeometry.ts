/**
 * Builds the 3D geometry of detailed facades as plain arrays (no three.js),
 * so it can run in a worker:
 *
 * - wall surfaces with real holes for every opening, per facade material;
 * - reveals: the inner sides of each opening, down to the recessed glass;
 * - glass panes (frames and glazing bars are drawn by the glass shader);
 * - trim boxes (sills, surrounds, cornices, plinths, doors, signs) as
 *   instance transforms of a unit box.
 *
 * Output positions are in three.js world axes (x = east, y = up, z = −north).
 */
import earcut from 'earcut';
import { hexToLinearRgb } from '../colour';
import type { ChunkFacades, FacadeBuilding, FacadeMaterial } from '../facadeFormat';
import { layoutWall, type Opening, type Point2, type Trim, type WallFrame } from './facadeLayout';

export const FACADE_MATERIALS: readonly FacadeMaterial[] = [
  'plaster',
  'brick',
  'sandstone',
  'concrete',
  'glass',
  'metal',
];

/** Glass kinds, as passed to the glass shader. */
export const GLASS_KIND = { window: 0, shop: 1, lancet: 2, curtain: 3 } as const;

export class SurfaceArrays {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }
}

export class GlassArrays extends SurfaceArrays {
  /** Per vertex: opening width, height, mullions, transom fraction. */
  window: number[] = [];
  /** Per vertex: lighting seed, kind. */
  info: number[] = [];
}

export class BoxArrays {
  /** Column-major 4×4 matrices. */
  matrices: number[] = [];
  /** Linear RGB per box. */
  colors: number[] = [];

  get count(): number {
    return this.colors.length / 3;
  }
}

export interface FacadeGeometry {
  walls: Record<FacadeMaterial, SurfaceArrays>;
  glass: GlassArrays;
  /** Doors, signs, plinths and cornices: visible from further away. */
  majorBoxes: BoxArrays;
  /** Sills, surrounds and string courses: close up only. */
  minorBoxes: BoxArrays;
  openings: number;
}

type Vec3 = [number, number, number];

/** Maps wall coordinates (s, v, w) of one wall to three.js world positions. */
class WallSpace {
  readonly normal3: Vec3;
  constructor(
    private readonly frame: WallFrame,
    private readonly groundUp: number,
  ) {
    this.normal3 = [frame.normal[0], 0, -frame.normal[1]];
  }

  point(s: number, v: number, w: number): Vec3 {
    const { tangent, normal, planeOffset } = this.frame;
    const east = tangent[0] * s + normal[0] * (planeOffset + w);
    const north = tangent[1] * s + normal[1] * (planeOffset + w);
    return [east, v + this.groundUp, -north];
  }

  /** Direction in the wall plane (ds along the wall, dv up) as a three.js vector. */
  direction(ds: number, dv: number): Vec3 {
    const { tangent } = this.frame;
    return [tangent[0] * ds, dv, -tangent[1] * ds];
  }
}

export function buildChunkFacades(
  data: ChunkFacades,
  options: { minor: boolean } = { minor: true },
): FacadeGeometry {
  const walls = Object.fromEntries(FACADE_MATERIALS.map((m) => [m, new SurfaceArrays()])) as Record<
    FacadeMaterial,
    SurfaceArrays
  >;
  const result: FacadeGeometry = {
    walls,
    glass: new GlassArrays(),
    majorBoxes: new BoxArrays(),
    minorBoxes: new BoxArrays(),
    openings: 0,
  };
  for (const building of data.buildings) addBuilding(result, building, options.minor);
  return result;
}

function addBuilding(out: FacadeGeometry, building: FacadeBuilding, minor: boolean): void {
  const wallColour = hexToLinearRgb(building.wallColor);
  const revealColour: Vec3 = [wallColour[0] * 0.82, wallColour[1] * 0.82, wallColour[2] * 0.82];
  const trimColour = hexToLinearRgb(building.trimColor);
  const surface = out.walls[building.material];
  building.walls.forEach((wall, index) => {
    const layout = layoutWall(building, wall, index);
    const space = new WallSpace(layout.frame, building.groundUp);
    const holes = layout.openings.map(openingOutline);
    addWallSurface(surface, layout.frame, holes, space, wallColour);
    layout.openings.forEach((opening, k) => {
      const outline = holes[k] as Point2[];
      addReveals(surface, outline, opening.depth, space, revealColour);
      if (opening.kind !== 'garage' && !(opening.kind === 'door' && opening.arch === 0)) {
        addGlass(out.glass, opening, outline, space, trimColour);
      }
    });
    out.openings += layout.openings.length;
    for (const trim of layout.trims) {
      if (trim.minor && !minor) continue;
      addBox(trim.minor ? out.minorBoxes : out.majorBoxes, trim, layout.frame, building.groundUp);
    }
  });
}

/** Outline of an opening in (s, v), counter-clockwise; pointed arches get a curved top. */
export function openingOutline(opening: Opening): Point2[] {
  const { s0, s1, v0, v1, arch } = opening;
  if (arch <= 0) {
    return [
      [s0, v0],
      [s1, v0],
      [s1, v1],
      [s0, v1],
    ];
  }
  const spring = v1 - arch;
  const width = s1 - s0;
  const points: Point2[] = [
    [s0, v0],
    [s1, v0],
    [s1, spring],
  ];
  // Pointed (equilateral-ish) arch: two circular arcs meeting at the apex.
  const steps = 5;
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    const angle = (t * Math.PI) / 2;
    points.push([s1 - (width / 2) * (1 - Math.cos(angle)), spring + arch * Math.sin(angle)]);
  }
  points.push([(s0 + s1) / 2, v1]);
  for (let k = steps - 1; k >= 1; k--) {
    const t = k / steps;
    const angle = (t * Math.PI) / 2;
    points.push([s0 + (width / 2) * (1 - Math.cos(angle)), spring + arch * Math.sin(angle)]);
  }
  points.push([s0, spring]);
  return points;
}

function pushVertex(target: SurfaceArrays, p: Vec3, normal: Vec3, uv: Point2, colour: Vec3): void {
  target.positions.push(p[0], p[1], p[2]);
  target.normals.push(normal[0], normal[1], normal[2]);
  target.uvs.push(uv[0], uv[1]);
  target.colors.push(colour[0], colour[1], colour[2]);
}

/** Add triangles (indices relative to `base`) so that they face `towards` (2D signed area > 0 in (s, v)). */
function pushTriangles(
  target: SurfaceArrays,
  base: number,
  triangles: number[],
  points: Point2[],
  flip: boolean,
): void {
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t] as number;
    const b = triangles[t + 1] as number;
    const c = triangles[t + 2] as number;
    const pa = points[a] as Point2;
    const pb = points[b] as Point2;
    const pc = points[c] as Point2;
    const area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (pb[1] - pa[1]);
    const ccw = area > 0 !== flip;
    if (ccw) target.indices.push(base + a, base + b, base + c);
    else target.indices.push(base + a, base + c, base + b);
  }
}

function addWallSurface(
  target: SurfaceArrays,
  frame: WallFrame,
  holes: Point2[][],
  space: WallSpace,
  colour: Vec3,
): void {
  const points: Point2[] = [...frame.outline];
  const holeIndices: number[] = [];
  for (const hole of holes) {
    holeIndices.push(points.length);
    points.push(...hole);
  }
  const flat = points.flat();
  const triangles = earcut(flat, holeIndices, 2);
  if (triangles.length === 0) return;
  const base = target.vertexCount;
  for (const [s, v] of points) pushVertex(target, space.point(s, v, 0), space.normal3, [s, v], colour);
  // In (s, v) counter-clockwise triangles face along the outward normal (tangent × up = normal).
  pushTriangles(target, base, triangles, points, false);
}

/** Inner sides of an opening, from the wall surface back to the glass. */
function addReveals(
  target: SurfaceArrays,
  outline: Point2[],
  depth: number,
  space: WallSpace,
  colour: Vec3,
): void {
  let cs = 0;
  let cv = 0;
  for (const [s, v] of outline) {
    cs += s;
    cv += v;
  }
  cs /= outline.length;
  cv /= outline.length;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i] as Point2;
    const b = outline[(i + 1) % outline.length] as Point2;
    const ds = b[0] - a[0];
    const dv = b[1] - a[1];
    const length = Math.hypot(ds, dv);
    if (length < 1e-4) continue;
    // In-plane normal of the edge, pointing into the opening.
    let ns = -dv / length;
    let nv = ds / length;
    if ((cs - a[0]) * ns + (cv - a[1]) * nv < 0) {
      ns = -ns;
      nv = -nv;
    }
    const normal = space.direction(ns, nv);
    const base = target.vertexCount;
    const corners: [Point2, number][] = [
      [a, 0],
      [b, 0],
      [b, -depth],
      [a, -depth],
    ];
    corners.forEach(([p, w], k) => {
      pushVertex(target, space.point(p[0], p[1], w), normal, [k === 1 || k === 2 ? length : 0, -w], colour);
    });
    // Wind the quad so its face normal matches `normal`.
    const p0 = space.point(a[0], a[1], 0);
    const p1 = space.point(b[0], b[1], 0);
    const p2 = space.point(b[0], b[1], -depth);
    const e1: Vec3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2: Vec3 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const cross: Vec3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const facing = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] > 0;
    if (facing) target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else target.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
}

/** Glass pane at the back of an opening; the vertex colour is the frame colour. */
function addGlass(
  target: GlassArrays,
  opening: Opening,
  outline: Point2[],
  space: WallSpace,
  frame: Vec3,
): void {
  const triangles = earcut(outline.flat(), undefined, 2);
  if (triangles.length === 0) return;
  const kind =
    opening.kind === 'shop'
      ? GLASS_KIND.shop
      : opening.kind === 'lancet' || opening.kind === 'door'
        ? GLASS_KIND.lancet
        : opening.kind === 'curtain'
          ? GLASS_KIND.curtain
          : GLASS_KIND.window;
  const width = opening.s1 - opening.s0;
  const height = opening.v1 - opening.v0;
  const base = target.vertexCount;
  for (const [s, v] of outline) {
    pushVertex(
      target,
      space.point(s, v, -opening.depth),
      space.normal3,
      [s - opening.s0, v - opening.v0],
      frame,
    );
    target.window.push(width, height, opening.mullions, opening.transom);
    target.info.push(opening.seed, kind);
  }
  pushTriangles(target, base, triangles, outline, false);
}

function addBox(target: BoxArrays, trim: Trim, frame: WallFrame, groundUp: number): void {
  const { tangent, normal, planeOffset } = frame;
  const s = (trim.s0 + trim.s1) / 2;
  const v = (trim.v0 + trim.v1) / 2;
  const w = (trim.w0 + trim.w1) / 2;
  const ls = trim.s1 - trim.s0;
  const lv = trim.v1 - trim.v0;
  const lw = trim.w1 - trim.w0;
  if (ls <= 0 || lv <= 0 || lw <= 0) return;
  const east = tangent[0] * s + normal[0] * (planeOffset + w);
  const north = tangent[1] * s + normal[1] * (planeOffset + w);
  // Columns: tangent × ls, up × lv, normal × lw, translation (three.js axes).
  target.matrices.push(
    tangent[0] * ls,
    0,
    -tangent[1] * ls,
    0,
    0,
    lv,
    0,
    0,
    normal[0] * lw,
    0,
    -normal[1] * lw,
    0,
    east,
    v + groundUp,
    -north,
    1,
  );
  const colour = hexToLinearRgb(trim.color);
  target.colors.push(colour[0], colour[1], colour[2]);
}
