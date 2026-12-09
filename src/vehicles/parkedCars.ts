import type { RoadNetwork } from '../world/mapFormat';

export interface ParkingSpot {
  east: number;
  north: number;
  /** Radians; 0 = facing north. */
  heading: number;
}

/** Carriageway half-widths (m) of streets where cars are parked at the kerb. */
const HALF_WIDTH: Record<string, number> = {
  residential: 3,
  unclassified: 3,
  living_street: 2.5,
  tertiary: 3.5,
  service: 1.8,
};

/**
 * Pick kerbside parking spots on real streets near a point: cars stand on
 * the right-hand side of the road (driving on the right in Germany), half on
 * the pavement and aligned with the street, at least `spacing` metres apart.
 */
export function findParkingSpots(
  network: RoadNetwork,
  near: { east: number; north: number },
  options: { count: number; radius: number; spacing: number; minDistance: number },
): ParkingSpot[] {
  const candidates: (ParkingSpot & { distance: number })[] = [];

  for (const way of network.ways) {
    const half = HALF_WIDTH[way.kind];
    if (half === undefined) continue;
    for (let k = 0; k < way.nodes.length - 1; k++) {
      const a = network.nodes[way.nodes[k] as number];
      const b = network.nodes[way.nodes[k + 1] as number];
      if (!a || !b) continue;
      const de = b[0] - a[0];
      const dn = b[1] - a[1];
      const length = Math.hypot(de, dn);
      if (length < 8) continue; // too short for a parked car

      const ue = de / length;
      const un = dn / length;
      // Right-hand normal of the direction of travel. Cars park half on the
      // pavement, as is common in German side streets, leaving the lane free.
      const re = un;
      const rn = -ue;
      const offset = half + 0.3;
      const east = (a[0] + b[0]) / 2 + re * offset;
      const north = (a[1] + b[1]) / 2 + rn * offset;
      const distance = Math.hypot(east - near.east, north - near.north);
      if (distance > options.radius || distance < options.minDistance) continue;
      candidates.push({ east, north, heading: Math.atan2(-ue, un), distance });
    }
  }

  candidates.sort((x, y) => x.distance - y.distance);
  const chosen: ParkingSpot[] = [];
  for (const spot of candidates) {
    if (chosen.length >= options.count) break;
    if (chosen.some((c) => Math.hypot(c.east - spot.east, c.north - spot.north) < options.spacing)) continue;
    chosen.push({ east: spot.east, north: spot.north, heading: spot.heading });
  }
  return chosen;
}
