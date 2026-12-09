import { lonLatToLocal } from './geo';

interface OverpassNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}
interface OverpassWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}
interface OverpassRelation {
  type: 'relation';
  id: number;
  members: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
}
type OverpassElement = OverpassNode | OverpassWay | OverpassRelation;

export interface OsmWay {
  id: number;
  tags: Record<string, string>;
  nodeIds: number[];
  /** Local [east, north] per node. */
  points: [number, number][];
  closed: boolean;
}

export interface OsmArea {
  id: number;
  tags: Record<string, string>;
  /** Outer rings as local [east, north] points (open, without repeated first point). */
  outers: [number, number][][];
}

/** A tagged node such as a tree, bench or pedestrian crossing. */
export interface OsmPoint {
  id: number;
  tags: Record<string, string>;
  /** Local east/north. */
  point: [number, number];
}

export interface OsmData {
  ways: OsmWay[];
  areas: OsmArea[];
  points: OsmPoint[];
}

export function overpassQuery([south, west, north, east]: [number, number, number, number]): string {
  const bbox = `${south},${west},${north},${east}`;
  return `[out:json][timeout:180];
(
  way["highway"](${bbox});
  way["natural"="water"](${bbox});
  relation["natural"="water"](${bbox});
  way["waterway"~"^(river|stream|canal)$"](${bbox});
  node["natural"="tree"](${bbox});
  way["natural"="tree_row"](${bbox});
  way["leisure"~"^(park|garden|playground)$"](${bbox});
  relation["leisure"="park"](${bbox});
  way["landuse"~"^(grass|forest|meadow|recreation_ground|village_green|cemetery)$"](${bbox});
  way["natural"~"^(wood|scrub)$"](${bbox});
  relation["natural"="wood"](${bbox});
  relation["landuse"="forest"](${bbox});
  node["highway"~"^(crossing|bus_stop)$"](${bbox});
  node["amenity"="bench"](${bbox});
  node["barrier"="bollard"](${bbox});
  way["amenity"~"^(place_of_worship|townhall)$"](${bbox});
  relation["amenity"~"^(place_of_worship|townhall)$"](${bbox});
  way["building"](${bbox});
  relation["building"](${bbox});
  way["building:part"](${bbox});
  node["shop"](${bbox});
  node["amenity"~"^(restaurant|cafe|fast_food|bar|pub|biergarten|ice_cream|bank|pharmacy|cinema|theatre)$"](${bbox});
  node["office"](${bbox});
);
out body;
>;
out skel qt;`;
}

export function parseOverpass(json: unknown): OsmData {
  const elements = (json as { elements?: OverpassElement[] }).elements;
  if (!Array.isArray(elements)) throw new Error('Overpass response has no elements array');

  const nodes = new Map<number, [number, number]>();
  const points: OsmPoint[] = [];
  for (const element of elements) {
    if (element.type !== 'node') continue;
    const point = lonLatToLocal(element.lon, element.lat);
    nodes.set(element.id, point);
    if (element.tags && Object.keys(element.tags).length > 0)
      points.push({ id: element.id, tags: element.tags, point });
  }

  const waysById = new Map<number, OsmWay>();
  const ways: OsmWay[] = [];
  for (const element of elements) {
    if (element.type !== 'way') continue;
    const points: [number, number][] = [];
    const nodeIds: number[] = [];
    for (const id of element.nodes) {
      const point = nodes.get(id);
      if (point) {
        points.push(point);
        nodeIds.push(id);
      }
    }
    if (points.length < 2) continue;
    const way: OsmWay = {
      id: element.id,
      tags: element.tags ?? {},
      nodeIds,
      points,
      closed: element.nodes.length > 3 && element.nodes[0] === element.nodes[element.nodes.length - 1],
    };
    waysById.set(way.id, way);
    if (element.tags) ways.push(way);
  }

  const areas: OsmArea[] = [];
  for (const element of elements) {
    if (element.type !== 'relation' || element.tags?.['type'] !== 'multipolygon') continue;
    const outerWays = element.members
      .filter((m) => m.type === 'way' && m.role !== 'inner')
      .map((m) => waysById.get(m.ref))
      .filter((w): w is OsmWay => w !== undefined);
    const outers = assembleRings(outerWays);
    if (outers.length > 0) areas.push({ id: element.id, tags: element.tags, outers });
  }
  for (const way of ways) {
    if (way.closed) areas.push({ id: way.id, tags: way.tags, outers: [way.points.slice(0, -1)] });
  }

  return { ways, areas, points };
}

/** Join way segments that share end nodes into closed rings (multipolygon assembly). */
export function assembleRings(ways: OsmWay[]): [number, number][][] {
  const pending = ways.map((w) => ({ ids: [...w.nodeIds], points: [...w.points] }));
  const rings: [number, number][][] = [];

  while (pending.length > 0) {
    const current = pending.shift();
    if (!current) break;
    let progress = true;
    while (current.ids[0] !== current.ids[current.ids.length - 1] && progress) {
      progress = false;
      for (let k = 0; k < pending.length; k++) {
        const other = pending[k];
        if (!other) continue;
        const tail = current.ids[current.ids.length - 1];
        if (other.ids[0] === tail) {
          current.ids.push(...other.ids.slice(1));
          current.points.push(...other.points.slice(1));
        } else if (other.ids[other.ids.length - 1] === tail) {
          current.ids.push(...[...other.ids].reverse().slice(1));
          current.points.push(...[...other.points].reverse().slice(1));
        } else {
          continue;
        }
        pending.splice(k, 1);
        progress = true;
        break;
      }
    }
    if (current.ids.length > 3 && current.ids[0] === current.ids[current.ids.length - 1]) {
      rings.push(current.points.slice(0, -1));
    }
  }
  return rings;
}
