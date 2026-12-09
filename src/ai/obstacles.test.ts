import { describe, expect, it } from 'vitest';
import { idmAcceleration, ObstacleField, type Obstacle } from './obstacles';

const driver = { maxAccel: 1.8, comfortDecel: 2.6, minGap: 2.2, headway: 1.3 };

describe('idmAcceleration', () => {
  it('accelerates on a free road and stops accelerating at the desired speed', () => {
    expect(idmAcceleration(0, 13.9, Infinity, 0, driver)).toBeCloseTo(1.8);
    expect(idmAcceleration(13.9, 13.9, Infinity, 0, driver)).toBeCloseTo(0);
  });

  it('brakes hard when closing in on a stopped car', () => {
    expect(idmAcceleration(13.9, 13.9, 10, 13.9, driver)).toBeLessThan(-5);
  });

  it('keeps a standstill gap behind a stopped car', () => {
    expect(idmAcceleration(0, 8.3, 1.5, 0, driver)).toBeLessThan(0);
    expect(idmAcceleration(0, 8.3, 10, 0, driver)).toBeGreaterThan(0);
  });
});

describe('ObstacleField', () => {
  const make = (id: number, east: number, north: number): Obstacle => ({
    id,
    east,
    north,
    heading: 0,
    speed: 0,
    halfLength: 1,
    halfWidth: 1,
    kind: 'car',
  });

  it('collects from providers on refresh and finds nearby obstacles', () => {
    const field = new ObstacleField();
    field.addProvider(() => [make(1, 0, 0), make(2, 50, 0)]);
    field.addProvider(() => [make(3, 3, 3)]);
    field.refresh();
    expect(field.list).toHaveLength(3);
    expect([...field.near(0, 0, 5)].map((o) => o.id)).toEqual([1, 3]);
  });
});
