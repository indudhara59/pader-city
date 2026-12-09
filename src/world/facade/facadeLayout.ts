/**
 * Where the openings and trim go on each wall of a building.
 *
 * Every wall is handled in its own plane: `s` runs horizontally along the wall
 * (metres), `v` is the height above the building's ground, and `w` is the
 * offset along the outward normal (negative = recessed into the wall).
 * Openings are laid out per storey and per window bay, by architectural style,
 * and only where they fit inside the real wall outline and above any
 * neighbouring building that covers the wall.
 */
import { createRandom } from '../../core/random';
import type { FacadeBuilding, FacadeStyle, FacadeWall } from '../facadeFormat';

export type Point2 = [number, number];

export interface WallFrame {
  /** Horizontal direction along the wall in local (east, north); tangent × up = normal. */
  tangent: Point2;
  normal: Point2;
  /** Position of the wall plane along the normal. */
  planeOffset: number;
  /** Outline in (s, v). */
  outline: Point2[];
  sMin: number;
  sMax: number;
  vMin: number;
  vMax: number;
  /**
   * Height (v) of this wall's eaves: the lower of the wall's top at its two
   * ends. Buildings with parts of different heights have walls of different heights.
   */
  eaveV: number;
  /** The wall rises above its eaves in the middle (a gable or a stepped wall). */
  gable: boolean;
  /** v below which a neighbour covers the wall. */
  coveredV: number;
  /** v of the ground in front of the wall (0 on flat ground, higher on slopes). */
  groundV: number;
}

export type OpeningKind = 'window' | 'shop' | 'door' | 'garage' | 'lancet' | 'curtain' | 'gable';

export interface Opening {
  kind: OpeningKind;
  s0: number;
  s1: number;
  v0: number;
  v1: number;
  /** Depth of the glass or door leaf behind the wall surface. */
  depth: number;
  /** Height of a pointed arch on top of the opening (included in v1); 0 for rectangles. */
  arch: number;
  /** Number of vertical glazing bars and the transom height as a fraction of the opening (0 = none). */
  mullions: number;
  transom: number;
  /** 0…1, decides whether and how brightly the window is lit at night. */
  seed: number;
}

/** A box of trim on the wall: sill, surround, cornice, plinth, door leaf, fascia. */
export interface Trim {
  s0: number;
  s1: number;
  v0: number;
  v1: number;
  /** Extent along the outward normal; w0 < w1. */
  w0: number;
  w1: number;
  /** sRGB 0xRRGGBB. */
  color: number;
  /** Small details that are only drawn close up. */
  minor: boolean;
}

export interface WallLayout {
  frame: WallFrame;
  openings: Opening[];
  trims: Trim[];
}

interface StyleRules {
  bay: number;
  window: Point2;
  sill: number;
  depth: number;
  surround: boolean;
  cornice: boolean;
  plinth: boolean;
  courses: boolean;
  door: Point2;
}

const RULES: Record<FacadeStyle, StyleRules> = {
  house: {
    bay: 2.8,
    window: [1.2, 1.35],
    sill: 0.9,
    depth: 0.16,
    surround: false,
    cornice: false,
    plinth: true,
    courses: false,
    door: [1.1, 2.15],
  },
  oldtown: {
    bay: 2.35,
    window: [1.05, 1.65],
    sill: 0.8,
    depth: 0.2,
    surround: true,
    cornice: true,
    plinth: true,
    courses: true,
    door: [1.2, 2.4],
  },
  modern: {
    bay: 3.1,
    window: [2.3, 1.55],
    sill: 0.85,
    depth: 0.12,
    surround: false,
    cornice: true,
    plinth: false,
    courses: false,
    door: [2, 2.4],
  },
  industrial: {
    bay: 5,
    window: [3.4, 1.1],
    sill: 0,
    depth: 0.1,
    surround: false,
    cornice: false,
    plinth: true,
    courses: false,
    door: [4, 4],
  },
  garage: {
    bay: 3,
    window: [0, 0],
    sill: 0,
    depth: 0.12,
    surround: false,
    cornice: false,
    plinth: false,
    courses: false,
    door: [2.4, 2.05],
  },
  church: {
    bay: 5.5,
    window: [1.7, 6],
    sill: 0,
    depth: 0.35,
    surround: true,
    cornice: true,
    plinth: true,
    courses: false,
    door: [2.2, 3.6],
  },
  civic: {
    bay: 3.2,
    window: [1.35, 2.2],
    sill: 0.95,
    depth: 0.25,
    surround: true,
    cornice: true,
    plinth: true,
    courses: true,
    door: [1.9, 2.9],
  },
};

const SIGN_COLOURS = [0x1f3a2e, 0x5a1f24, 0x1c2a44, 0x222222, 0xece8dd, 0x7a5a2a, 0x2c4f5c];
const DOOR_COLOURS = [0x4a2e1f, 0x5b3a26, 0x2f3b45, 0x6b2420, 0x3a3a3a, 0x24452f];
const GARAGE_COLOURS = [0xd9d8d2, 0xbfc2c4, 0x8a8f93, 0x5b4a3c, 0xe6e2d6];

/** Stable 32-bit hash (FNV-1a). */
export function hash32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function wallFrame(building: FacadeBuilding, wall: FacadeWall): WallFrame {
  const [ne, nn] = wall.normal;
  const tangent: Point2 = [-nn, ne];
  const outline: Point2[] = [];
  let sMin = Infinity;
  let sMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  let offset = 0;
  const count = wall.ring.length / 3;
  for (let k = 0; k < count; k++) {
    const e = wall.ring[k * 3] as number;
    const n = wall.ring[k * 3 + 1] as number;
    const u = wall.ring[k * 3 + 2] as number;
    const s = e * tangent[0] + n * tangent[1];
    const v = u - building.groundUp;
    offset += e * ne + n * nn;
    outline.push([s, v]);
    sMin = Math.min(sMin, s);
    sMax = Math.max(sMax, s);
    vMin = Math.min(vMin, v);
    vMax = Math.max(vMax, v);
  }
  let leftTop = -Infinity;
  let rightTop = -Infinity;
  for (const [s, v] of outline) {
    if (s <= sMin + 0.3) leftTop = Math.max(leftTop, v);
    if (s >= sMax - 0.3) rightTop = Math.max(rightTop, v);
  }
  const eaveV = Math.min(leftTop, rightTop);
  return {
    tangent,
    normal: [ne, nn],
    planeOffset: offset / count,
    outline,
    sMin,
    sMax,
    vMin,
    vMax,
    eaveV,
    gable: vMax > eaveV + 0.6,
    coveredV: wall.coveredUp !== undefined ? wall.coveredUp - building.groundUp : -Infinity,
    groundV: Math.max(0, vMin, wall.terrainUp !== undefined ? wall.terrainUp - building.groundUp : 0),
  };
}

/** Lay out openings and trim on one wall. `index` makes walls of a building differ slightly. */
export function layoutWall(building: FacadeBuilding, wall: FacadeWall, index: number): WallLayout {
  const frame = wallFrame(building, wall);
  const rules = RULES[building.style];
  const random = createRandom(hash32(building.id) + index * 7919);
  const openings: Opening[] = [];
  const trims: Trim[] = [];
  const layout: WallLayout = { frame, openings, trims };
  const fullyCovered = frame.coveredV >= frame.vMax - 0.3;
  if (fullyCovered) return layout;

  const ground = frame.groundV;
  // Openings keep 18 cm of wall around them, except doors and shopfronts at street level,
  // whose bottom only has to stay inside the wall and above the ground.
  const fits = (o: Opening) => {
    if (o.v0 < frame.coveredV + 0.25 || o.v0 < ground) return false;
    if (o.v0 >= ground + 0.4) return rectInside(frame.outline, o.s0, o.s1, o.v0, o.v1, 0.18);
    return (
      rectInside(frame.outline, o.s0, o.s1, o.v0 + 0.3, o.v1, 0.18) &&
      rectInside(frame.outline, o.s0, o.s1, o.v0, o.v0 + 0.3, 0.03)
    );
  };
  const add = (opening: Opening): boolean => {
    if (!fits(opening)) return false;
    openings.push(opening);
    return true;
  };

  const edge = building.style === 'church' ? 1.4 : building.style === 'garage' ? 0.3 : 0.55;
  const left = frame.sMin + edge;
  const right = frame.sMax - edge;
  const usable = right - left;
  const trim = building.trimColor;
  const wallTop = Math.min(frame.eaveV, frame.vMax);
  const wallHeight = wallTop - ground;

  // ---------------------------------------------------------------- garages
  if (building.style === 'garage') {
    const [width, height] = rules.door;
    const doors = Math.min(4, Math.floor((usable + 0.3) / (width + 0.3)));
    if (doors < 1 || !wall.street) return layout;
    const step = usable / doors;
    const colour = GARAGE_COLOURS[Math.floor(random() * GARAGE_COLOURS.length)] as number;
    for (let k = 0; k < doors; k++) {
      const centre = left + step * (k + 0.5);
      const door: Opening = {
        kind: 'garage',
        s0: centre - width / 2,
        s1: centre + width / 2,
        v0: ground + 0.05,
        v1: ground + Math.min(height, wallHeight - 0.35),
        depth: rules.depth,
        arch: 0,
        mullions: 0,
        transom: 0,
        seed: random(),
      };
      if (door.v1 - door.v0 > 1.6 && add(door)) trims.push(leaf(door, colour, false));
    }
    return layout;
  }

  // ---------------------------------------------------------------- storeys
  // Floor lines are level across the building; the ground floor starts at the
  // ground in front of this wall, and storeys continue up to this wall's eaves.
  const floors: { v: number; height: number }[] = [];
  const groundFloorTop = building.groundFloorHeight;
  if (groundFloorTop - ground >= 1.9 && groundFloorTop <= wallTop + 0.3)
    floors.push({ v: ground, height: groundFloorTop - ground });
  for (let k = 1; k < 60; k++) {
    const v = groundFloorTop + (k - 1) * building.floorHeight;
    if (v + building.floorHeight > wallTop + 0.3) break;
    if (v + rules.sill >= ground + 0.1) floors.push({ v, height: building.floorHeight });
  }

  const bays = Math.max(1, Math.floor(usable / rules.bay));
  const spacing = usable / bays;
  const centres = Array.from({ length: bays }, (_, k) => left + spacing * (k + 0.5));
  // Slightly different window sizes per building, the same on all its walls.
  const sizeRandom = createRandom(hash32(building.id));
  const windowWidth = Math.min(rules.window[0] * (0.9 + sizeRandom() * 0.2), spacing - 0.5);
  const windowHeight = rules.window[1] * (0.92 + sizeRandom() * 0.16);

  const groundOpenings: { s0: number; s1: number }[] = [];

  if (building.style === 'church') {
    // One tier of tall pointed windows.
    const v0 = ground + Math.max(2.2, wallHeight * 0.22);
    const height = Math.min(windowHeight * (wallHeight / 12), wallTop - v0 - 1.2, 11);
    const width = Math.min(rules.window[0], spacing - 1);
    if (height > 2 && width > 0.6) {
      for (const centre of centres) {
        const arch = width * 0.75;
        const lancet: Opening = {
          kind: 'lancet',
          s0: centre - width / 2,
          s1: centre + width / 2,
          v0,
          v1: v0 + height,
          depth: rules.depth,
          arch,
          mullions: width > 1.3 ? 1 : 0,
          transom: 0,
          seed: random(),
        };
        if (add(lancet)) trims.push(...surround(lancet, trim, 0.18, 0.06));
      }
    }
    if (wall.street && usable > rules.door[0] + 1) {
      const centre = (left + right) / 2;
      const door: Opening = {
        kind: 'door',
        s0: centre - rules.door[0] / 2,
        s1: centre + rules.door[0] / 2,
        v0: ground + 0.05,
        v1: ground + rules.door[1],
        depth: 0.45,
        arch: rules.door[0] * 0.5,
        mullions: 0,
        transom: 0,
        seed: 0,
      };
      if (!openings.some((o) => overlaps(o, door, 0.3)) && add(door)) {
        trims.push(leaf(door, 0x4a2e1f, false));
        groundOpenings.push(door);
      }
    }
  } else if (building.material === 'glass' && building.style === 'modern') {
    // Curtain wall: one glazed band per storey with mullions every ~1.5 m.
    for (const { v, height } of floors) {
      const band: Opening = {
        kind: 'curtain',
        s0: left,
        s1: right,
        v0: v + 0.75,
        v1: v + height - 0.2,
        depth: 0.08,
        arch: 0,
        mullions: Math.max(0, Math.round(usable / 1.5) - 1),
        transom: 0,
        seed: random(),
      };
      add(band);
    }
  } else if (building.style === 'industrial') {
    const top = wallTop - 0.8;
    for (const centre of centres) {
      add({
        kind: 'window',
        s0: centre - windowWidth / 2,
        s1: centre + windowWidth / 2,
        v0: top - windowHeight,
        v1: top,
        depth: rules.depth,
        arch: 0,
        mullions: Math.max(1, Math.round(windowWidth / 1.1) - 1),
        transom: 0,
        seed: random(),
      });
    }
    if (wall.street && usable > rules.door[0] + 1) {
      const centre = left + spacing * 0.5;
      const door: Opening = {
        kind: 'garage',
        s0: centre - rules.door[0] / 2,
        s1: centre + rules.door[0] / 2,
        v0: ground + 0.05,
        v1: Math.min(ground + rules.door[1], top - windowHeight - 0.5),
        depth: 0.15,
        arch: 0,
        mullions: 0,
        transom: 0,
        seed: 0,
      };
      if (door.v1 - door.v0 > 2.5 && !openings.some((o) => overlaps(o, door, 0.2)) && add(door)) {
        trims.push(leaf(door, 0x8a8f93, false));
        groundOpenings.push(door);
      }
    }
  } else {
    // Houses, old town, modern and civic buildings: storeys × bays.
    const shopFront = building.shop && wall.street;
    floors.forEach(({ v, height }) => {
      // Entrances only on the storey at street level.
      const streetLevel = v === ground;
      if (streetLevel && shopFront) {
        addShops(v, height);
        return;
      }
      const doorBay = streetLevel && wall.street ? Math.floor(bays / 2) : -1;
      centres.forEach((centre, bay) => {
        if (bay === doorBay) {
          const [width, doorHeight] = rules.door;
          const door: Opening = {
            kind: 'door',
            s0: centre - Math.min(width, spacing - 0.4) / 2,
            s1: centre + Math.min(width, spacing - 0.4) / 2,
            v0: v + 0.05,
            v1: v + Math.min(doorHeight, height - 0.3),
            depth: rules.depth + 0.1,
            arch: 0,
            mullions: 0,
            transom: 0,
            seed: 0,
          };
          if (add(door)) {
            trims.push(leaf(door, DOOR_COLOURS[Math.floor(random() * DOOR_COLOURS.length)] as number, false));
            if (rules.surround) trims.push(...surround(door, trim, 0.14, 0.05));
            groundOpenings.push(door);
            return;
          }
        }
        const v0 = v + rules.sill;
        const v1 = Math.min(v0 + windowHeight, v + height - 0.35);
        if (v1 - v0 < 0.6) return;
        const window: Opening = {
          kind: 'window',
          s0: centre - windowWidth / 2,
          s1: centre + windowWidth / 2,
          v0,
          v1,
          depth: rules.depth,
          arch: 0,
          mullions: windowWidth > 1.5 ? Math.round(windowWidth / 1.1) - 1 : windowWidth > 0.8 ? 1 : 0,
          transom: v1 - v0 > 1.3 ? 0.72 : 0,
          seed: random(),
        };
        if (!add(window)) return;
        if (building.style !== 'modern') trims.push(sill(window, trim));
        if (rules.surround) trims.push(...surround(window, trim, 0.13, 0.045));
      });
    });

    // A small window in the gable.
    if (frame.gable && frame.vMax - frame.eaveV > 2.6) {
      const centre = sCentreAt(frame, frame.eaveV + 0.6);
      const width = 0.8;
      add({
        kind: 'gable',
        s0: centre - width / 2,
        s1: centre + width / 2,
        v0: frame.eaveV + 0.45,
        v1: frame.eaveV + 1.45,
        depth: rules.depth,
        arch: 0,
        mullions: 1,
        transom: 0,
        seed: random(),
      });
    }
  }

  function addShops(v: number, height: number): void {
    const units = Math.max(1, Math.round(usable / 5.5));
    const unitWidth = usable / units;
    const top = Math.min(v + height - 0.75, v + 3.3);
    for (let k = 0; k < units; k++) {
      const s0 = left + unitWidth * k + 0.25;
      const s1 = left + unitWidth * (k + 1) - 0.25;
      if (s1 - s0 < 1.5 || top - v < 2.2) continue;
      const doorWidth = Math.min(1.2, (s1 - s0) * 0.3);
      const doorLeft = random() < 0.5;
      const door: Opening = {
        kind: 'door',
        s0: doorLeft ? s0 : s1 - doorWidth,
        s1: doorLeft ? s0 + doorWidth : s1,
        v0: v + 0.05,
        v1: Math.min(v + 2.3, top),
        depth: 0.3,
        arch: 0,
        mullions: 0,
        transom: 0,
        seed: 0,
      };
      const glass: Opening = {
        kind: 'shop',
        s0: doorLeft ? door.s1 + 0.2 : s0,
        s1: doorLeft ? s1 : door.s0 - 0.2,
        v0: v + 0.4,
        v1: top,
        depth: 0.22,
        arch: 0,
        mullions: Math.max(0, Math.round((s1 - s0 - doorWidth) / 1.8) - 1),
        transom: 0.8,
        seed: random(),
      };
      if (add(door)) {
        trims.push(leaf({ ...door, depth: door.depth }, 0x2b2b2b, false));
        groundOpenings.push(door);
      }
      if (glass.s1 - glass.s0 > 0.8 && add(glass)) groundOpenings.push(glass);
      // Fascia (shop sign board) above the unit.
      trims.push({
        s0: s0 - 0.1,
        s1: s1 + 0.1,
        v0: top + 0.12,
        v1: top + 0.6,
        w0: 0,
        w1: 0.09,
        color: SIGN_COLOURS[Math.floor(random() * SIGN_COLOURS.length)] as number,
        minor: false,
      });
    }
  }

  // ---------------------------------------------------------------- bands
  if (rules.plinth && frame.coveredV < ground + 0.5) {
    const colour =
      building.style === 'church' || building.style === 'civic' ? trim : darken(building.wallColor, 0.72);
    for (const [s0, s1] of subtractIntervals([frame.sMin, frame.sMax], groundOpenings)) {
      if (s1 - s0 > 0.2 && rectInside(frame.outline, s0, s1, ground + 0.01, ground + 0.55, -0.01))
        trims.push({ s0, s1, v0: ground, v1: ground + 0.55, w0: 0, w1: 0.035, color: colour, minor: false });
    }
  }
  if (rules.cornice && !frame.gable && frame.vMax - frame.eaveV < 0.3 && frame.vMax > 2.5) {
    const modern = building.style === 'modern';
    trims.push({
      s0: frame.sMin - (modern ? 0 : 0.12),
      s1: frame.sMax + (modern ? 0 : 0.12),
      v0: frame.vMax - (modern ? 0.18 : 0.34),
      v1: frame.vMax,
      w0: 0,
      w1: modern ? 0.06 : 0.22,
      color: modern ? darken(building.wallColor, 0.55) : trim,
      minor: false,
    });
  }
  if (rules.courses) {
    for (const { v } of floors.slice(1)) {
      if (v < frame.coveredV + 0.2) continue;
      if (rectInside(frame.outline, frame.sMin, frame.sMax, v - 0.12, v + 0.06, -0.01))
        trims.push({
          s0: frame.sMin,
          s1: frame.sMax,
          v0: v - 0.12,
          v1: v + 0.06,
          w0: 0,
          w1: 0.05,
          color: trim,
          minor: true,
        });
    }
  }

  return layout;
}

/** Door or garage leaf: a panel set back in the opening. */
function leaf(opening: Opening, color: number, minor: boolean): Trim {
  return {
    s0: opening.s0,
    s1: opening.s1,
    v0: opening.v0,
    v1: opening.v1 - opening.arch,
    w0: -opening.depth,
    w1: -opening.depth + 0.06,
    color,
    minor,
  };
}

function sill(opening: Opening, color: number): Trim {
  return {
    s0: opening.s0 - 0.08,
    s1: opening.s1 + 0.08,
    v0: opening.v0 - 0.07,
    v1: opening.v0,
    w0: -0.04,
    w1: 0.07,
    color,
    minor: true,
  };
}

/** Stone or stucco frame around an opening (sides and lintel). */
function surround(opening: Opening, color: number, width: number, protrude: number): Trim[] {
  const top = opening.v1 - opening.arch;
  return [
    {
      s0: opening.s0 - width,
      s1: opening.s0,
      v0: opening.v0,
      v1: top,
      w0: 0,
      w1: protrude,
      color,
      minor: true,
    },
    {
      s0: opening.s1,
      s1: opening.s1 + width,
      v0: opening.v0,
      v1: top,
      w0: 0,
      w1: protrude,
      color,
      minor: true,
    },
    {
      s0: opening.s0 - width,
      s1: opening.s1 + width,
      v0: opening.v1,
      v1: opening.v1 + width * 1.4,
      w0: 0,
      w1: protrude,
      color,
      minor: true,
    },
  ];
}

export function darken(hex: number, factor: number): number {
  const r = Math.round(((hex >> 16) & 0xff) * factor);
  const g = Math.round(((hex >> 8) & 0xff) * factor);
  const b = Math.round((hex & 0xff) * factor);
  return (r << 16) | (g << 8) | b;
}

function overlaps(
  a: { s0: number; s1: number; v0: number; v1: number },
  b: typeof a,
  margin: number,
): boolean {
  return a.s0 < b.s1 + margin && b.s0 < a.s1 + margin && a.v0 < b.v1 + margin && b.v0 < a.v1 + margin;
}

/** The interval minus the s-ranges of the given openings. */
export function subtractIntervals(range: Point2, holes: { s0: number; s1: number }[]): Point2[] {
  let parts: Point2[] = [range];
  for (const hole of holes) {
    const next: Point2[] = [];
    for (const [a, b] of parts) {
      if (hole.s1 <= a || hole.s0 >= b) next.push([a, b]);
      else {
        if (hole.s0 > a) next.push([a, hole.s0]);
        if (hole.s1 < b) next.push([hole.s1, b]);
      }
    }
    parts = next;
  }
  return parts;
}

/** Horizontal centre of the wall outline at height v (middle of the gable). */
function sCentreAt(frame: WallFrame, v: number): number {
  const crossings: number[] = [];
  const { outline } = frame;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[j] as Point2;
    const b = outline[i] as Point2;
    if (a[1] > v !== b[1] > v) crossings.push(a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
  }
  if (crossings.length < 2) return (frame.sMin + frame.sMax) / 2;
  return (Math.min(...crossings) + Math.max(...crossings)) / 2;
}

export function pointInPolygon(p: Point2, polygon: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i] as Point2;
    const b = polygon[j] as Point2;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0])
      inside = !inside;
  }
  return inside;
}

function distanceToEdges(p: Point2, polygon: Point2[]): number {
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j] as Point2;
    const b = polygon[i] as Point2;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    const t =
      lengthSq > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq)) : 0;
    best = Math.min(best, Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)));
  }
  return best;
}

/**
 * True if the rectangle lies inside the outline with at least `margin` metres
 * to its edges (a negative margin allows touching). Corners, edge midpoints and
 * the centre are tested, which is enough for the convex-ish wall outlines of LoD2.
 */
export function rectInside(
  outline: Point2[],
  s0: number,
  s1: number,
  v0: number,
  v1: number,
  margin: number,
): boolean {
  const sm = (s0 + s1) / 2;
  const vm = (v0 + v1) / 2;
  const points: Point2[] = [
    [s0, v0],
    [s1, v0],
    [s1, v1],
    [s0, v1],
    [sm, v0],
    [sm, v1],
    [s0, vm],
    [s1, vm],
    [sm, vm],
  ];
  for (const p of points) {
    const inside = pointInPolygon(p, outline);
    const distance = distanceToEdges(p, outline);
    if (margin >= 0 ? !inside || distance < margin : !inside && distance > -margin) return false;
  }
  return true;
}
