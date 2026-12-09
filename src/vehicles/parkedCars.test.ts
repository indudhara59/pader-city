import { describe, expect, it } from 'vitest';
import type { RoadNetwork } from '../world/mapFormat';
import { findParkingSpots } from './parkedCars';

// A residential street running north, a footway, and a short service stub.
const network: RoadNetwork = {
  nodes: [
    [0, 0, 0],
    [0, 40, 0],
    [0, 80, 0],
    [20, 0, 0],
    [20, 40, 0],
    [40, 0, 0],
    [40, 5, 0],
  ],
  ways: [
    { id: 1, kind: 'residential', oneway: false, nodes: [0, 1, 2] },
    { id: 2, kind: 'footway', oneway: false, nodes: [3, 4] },
    { id: 3, kind: 'service', oneway: false, nodes: [5, 6] },
  ],
};

describe('findParkingSpots', () => {
  const spots = findParkingSpots(
    network,
    { east: 0, north: 0 },
    { count: 10, radius: 200, spacing: 10, minDistance: 0 },
  );

  it('parks only on streets with kerbside parking and long enough segments', () => {
    expect(spots).toHaveLength(2);
  });

  it('places cars on the right-hand side, facing along the street', () => {
    for (const spot of spots) {
      expect(spot.east).toBeCloseTo(3.3); // half width 3 m + 0.3 m (half on the pavement), east of a northbound street
      expect(spot.heading).toBeCloseTo(0); // facing north
    }
  });

  it('keeps the requested spacing and count', () => {
    const one = findParkingSpots(
      network,
      { east: 0, north: 0 },
      { count: 1, radius: 200, spacing: 10, minDistance: 0 },
    );
    expect(one).toHaveLength(1);
    const far = findParkingSpots(
      network,
      { east: 0, north: 0 },
      { count: 10, radius: 200, spacing: 100, minDistance: 0 },
    );
    expect(far).toHaveLength(1);
  });
});
