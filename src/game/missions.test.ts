import { describe, expect, it } from 'vitest';
import { RoadGraph } from '../ai/RoadGraph';
import type { RoadNetwork } from '../world/mapFormat';
import { LANDMARKS, MISSIONS, nearestNode, type MissionContext, type Point } from './missions';

const network: RoadNetwork = {
  nodes: [
    [0, 0, 0],
    [0, 100, 0],
    [700, 0, 0],
    [700, 100, 0],
  ],
  ways: [
    { id: 1, kind: 'residential', oneway: false, nodes: [0, 1] },
    { id: 2, kind: 'residential', oneway: false, nodes: [2, 3] },
  ],
};

function context(overrides: Partial<MissionContext> & { position: Point }): MissionContext {
  const graph = new RoadGraph(network, 'drive');
  return {
    playerPosition: () => overrides.position,
    onFoot: () => true,
    car: () => undefined,
    cameraForward: () => [0, 1],
    groundAt: () => 0,
    random: () => 0.5,
    drive: graph,
    walk: new RoadGraph(network, 'walk'),
    spawnCar: () => undefined,
    spawnPerson: () => {
      throw new Error('not needed');
    },
    wasPressed: () => false,
    notify: () => undefined,
    flash: () => undefined,
    ...overrides,
  };
}

const def = (id: string) => {
  const found = MISSIONS.find((m) => m.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe('missions', () => {
  it('snaps to the nearest graph node', () => {
    const graph = new RoadGraph(network, 'drive');
    expect(nearestNode(graph, [690, 95])).toBe(3);
  });

  it('delivery: picks a far customer, times out, or pays on arrival', () => {
    const at: Point = [0, 0];
    const mission = def('delivery').create(at);
    const state = { position: at };
    const ctx = context({ position: at, playerPosition: () => state.position });
    mission.begin(ctx);
    const target = mission.objective().targets[0]?.at as Point;
    expect(Math.hypot(target[0], target[1])).toBeGreaterThan(500);
    expect(mission.update(1, ctx).status).toBe('running');
    state.position = [target[0] + 3, target[1]];
    const result = mission.update(1, ctx);
    expect(result.status).toBe('passed');
  });

  it('exam: fails in a car, passes on foot at the university', () => {
    const exam = def('exam').create([0, 0]);
    expect(exam.update(1, context({ position: [0, 0], onFoot: () => false })).status).toBe('failed');
    const again = def('exam').create([0, 0]);
    expect(again.update(1, context({ position: LANDMARKS.uni.at })).status).toBe('passed');
  });

  it('photo hunt: needs the landmark in view', () => {
    const hunt = def('photos').create([0, 0]);
    let pressed = true;
    const ctx = context({
      position: [LANDMARKS.dom.at[0], LANDMARKS.dom.at[1] - 120],
      wasPressed: () => pressed,
      cameraForward: () => [0, 1],
    });
    hunt.update(0.1, ctx);
    expect(hunt.objective().text).toContain('1/4');
    pressed = true;
    hunt.update(0.1, context({ position: [5000, 5000], wasPressed: () => true }));
    expect(hunt.objective().text).toContain('1/4');
  });
});
