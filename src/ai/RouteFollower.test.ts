import { describe, expect, it } from 'vitest';
import { createRandom } from '../core/random';
import type { RoadNetwork } from '../world/mapFormat';
import { RoadGraph } from './RoadGraph';
import { RouteFollower } from './RouteFollower';

/**
 *   3
 *   |
 *   1 ---- 2      a residential cross with a one-way arm towards 4
 *   |
 *   0      4 <- 1
 */
const network: RoadNetwork = {
  nodes: [
    [0, -50, 0],
    [0, 0, 0],
    [50, 0, 0],
    [0, 50, 0],
    [-50, 0, 0],
  ],
  ways: [
    { id: 1, kind: 'residential', oneway: false, nodes: [0, 1, 3] },
    { id: 2, kind: 'residential', oneway: false, nodes: [1, 2] },
    { id: 3, kind: 'residential', oneway: true, nodes: [1, 4] },
    { id: 4, kind: 'footway', oneway: false, nodes: [2, 3] },
  ],
};

describe('RoadGraph', () => {
  const drive = new RoadGraph(network, 'drive');
  const walk = new RoadGraph(network, 'walk');

  it('creates lanes in both directions on two-way streets and one on one-way streets', () => {
    expect(drive.outgoing[1]?.map((e) => e.to).sort()).toEqual([0, 2, 3, 4]);
    expect(drive.outgoing[4]).toHaveLength(0);
  });

  it('applies German default speed limits', () => {
    expect(drive.outgoing[0]?.[0]?.speedLimit).toBeCloseTo(30 / 3.6);
  });

  it('lets pedestrians use footways and street pavements, but not as cars', () => {
    expect(drive.outgoing[2]?.some((e) => e.to === 3)).toBe(false);
    expect(walk.outgoing[2]?.some((e) => e.to === 3)).toBe(true);
    expect(walk.outgoing[1]?.find((e) => e.to === 2)?.offset).toBeCloseTo(4.5);
  });

  it('marks junctions by degree', () => {
    expect(drive.degree(1)).toBeGreaterThan(2);
    expect(drive.degree(0)).toBe(1);
  });
});

describe('RouteFollower', () => {
  const graph = new RoadGraph(network, 'drive');
  const first = graph.outgoing[0]?.find((e) => e.to === 1);
  if (!first) throw new Error('test network is broken');

  it('drives on the right-hand side of the street', () => {
    const route = new RouteFollower(graph, first, 0.2, createRandom(1));
    const [east, north] = route.position;
    expect(east).toBeCloseTo(1.4); // northbound, so the right is east
    expect(north).toBeCloseTo(-40);
    expect(route.direction[1]).toBeCloseTo(1);
  });

  it('advances smoothly through junctions without jumps', () => {
    const route = new RouteFollower(graph, first, 0, createRandom(7));
    let last = route.position;
    for (let step = 0; step < 600; step++) {
      route.advance(0.5);
      const now = route.position;
      expect(Math.hypot(now[0] - last[0], now[1] - last[1])).toBeLessThan(0.75);
      last = now;
    }
  });

  it('sees corners and junctions ahead', () => {
    const route = new RouteFollower(graph, first, 0.5, createRandom(3));
    const junction = route.nextJunction(60);
    expect(junction?.node).toBe(1);
    expect(junction?.distance).toBeGreaterThan(15);
    expect(junction?.distance).toBeLessThan(26);
  });
});
