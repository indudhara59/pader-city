import { describe, expect, it } from 'vitest';
import type { RoadNetwork } from './mapFormat';
import { placeLamps, STREET_LIGHTS } from './StreetLights';

const network: RoadNetwork = {
  nodes: [
    [0, 0, 0],
    [0, 200, 0],
    [0, 100, 0],
    [100, 100, 0],
    [50, -50, 0],
    [50, -10, 0],
  ],
  ways: [
    { id: 1, kind: 'residential', oneway: false, nodes: [0, 1] },
    { id: 2, kind: 'residential', oneway: false, nodes: [2, 3] },
    { id: 3, kind: 'footway', oneway: false, nodes: [4, 5] },
  ],
};

describe('placeLamps', () => {
  const lamps = placeLamps(network, () => 5);

  it('lights streets at regular spacing but not footpaths', () => {
    expect(lamps.length).toBeGreaterThan(6);
    expect(lamps.every((lamp) => lamp.east < 40 || lamp.north > 50)).toBe(true);
  });

  it('keeps lamps apart and stands them beside the carriageway, facing it', () => {
    for (const lamp of lamps) {
      for (const other of lamps) {
        if (other !== lamp) {
          expect(Math.hypot(other.east - lamp.east, other.north - lamp.north)).toBeGreaterThanOrEqual(
            STREET_LIGHTS.minSeparation,
          );
        }
      }
      expect(lamp.up).toBe(5);
    }
    const onFirstStreet = lamps.filter((lamp) => lamp.north < 90);
    for (const lamp of onFirstStreet) {
      expect(Math.abs(lamp.east)).toBeCloseTo(3.8);
      expect(Math.sign(lamp.toward[0])).toBe(-Math.sign(lamp.east));
    }
  });
});
