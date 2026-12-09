import { describe, expect, it } from 'vitest';
import { engineRpm } from './AudioSystem';

describe('engineRpm', () => {
  it('idles when standing and revs with throttle', () => {
    expect(engineRpm(0, 0)).toBe(850);
    expect(engineRpm(0, 1)).toBeGreaterThan(1500);
  });

  it('rises within a gear and drops after an upshift', () => {
    const lateFirst = engineRpm(8.9, 1);
    const earlySecond = engineRpm(9.2, 1);
    expect(lateFirst).toBeGreaterThan(5000);
    expect(earlySecond).toBeLessThan(lateFirst);
  });

  it('stays within a realistic range', () => {
    for (let speed = 0; speed < 60; speed += 0.5) {
      const rpm = engineRpm(speed, 1);
      expect(rpm).toBeGreaterThanOrEqual(850);
      expect(rpm).toBeLessThanOrEqual(6100);
    }
  });
});
