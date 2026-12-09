import type { RoadNetwork, RoadWay } from '../../../src/world/mapFormat';
import { insideArea } from './geo';
import type { Heightfield } from './heightfield';
import type { OsmWay } from './osm';
import { roadStyle } from './overlays';

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Graph of drivable and walkable ways for traffic AI, navigation and the
 * minimap. Nodes shared by several ways (junctions) are stored once.
 */
export function buildRoadNetwork(ways: OsmWay[], terrain: Heightfield): RoadNetwork {
  const nodes: [number, number, number][] = [];
  const indexByOsmId = new Map<number, number>();
  const result: RoadWay[] = [];

  for (const way of ways) {
    if (!roadStyle(way.tags)) continue;
    if (!way.points.some(([e, n]) => insideArea(e, n, 100))) continue;

    const indices: number[] = [];
    way.nodeIds.forEach((osmId, k) => {
      let index = indexByOsmId.get(osmId);
      if (index === undefined) {
        const [e, n] = way.points[k] as [number, number];
        index = nodes.length;
        nodes.push([round1(e), round1(n), round1(terrain.sample(e, n))]);
        indexByOsmId.set(osmId, index);
      }
      indices.push(index);
    });

    const tags = way.tags;
    const entry: RoadWay = {
      id: way.id,
      kind: tags['highway'] ?? 'road',
      oneway: tags['oneway'] === 'yes' || tags['oneway'] === '1' || tags['junction'] === 'roundabout',
      nodes: indices,
    };
    if (tags['name']) entry.name = tags['name'];
    const lanes = Number(tags['lanes']);
    if (Number.isFinite(lanes) && lanes > 0) entry.lanes = lanes;
    const maxSpeed = Number.parseInt(tags['maxspeed'] ?? '', 10);
    if (Number.isFinite(maxSpeed)) entry.maxSpeed = maxSpeed;
    result.push(entry);
  }

  return { nodes, ways: result };
}
