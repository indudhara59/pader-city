import { describe, expect, it } from 'vitest';
import { blendWeather, daylight, formatClock, skyDirection, sunPosition, WEATHER } from './atmosphere';

describe('sunPosition', () => {
  it('peaks in the south around solar noon', () => {
    const noon = sunPosition(13.4);
    expect(noon.azimuth).toBeCloseTo(180, 0);
    expect(noon.elevation).toBeGreaterThan(48);
    expect(noon.elevation).toBeLessThan(53);
  });

  it('rises in the east-north-east and sets in the west-north-west in spring', () => {
    const morning = sunPosition(6.5);
    const evening = sunPosition(20.3);
    expect(morning.elevation).toBeGreaterThan(-3);
    expect(morning.elevation).toBeLessThan(5);
    expect(morning.azimuth).toBeGreaterThan(60);
    expect(morning.azimuth).toBeLessThan(80);
    expect(evening.azimuth).toBeGreaterThan(280);
  });

  it('is below the horizon at midnight', () => {
    expect(sunPosition(1).elevation).toBeLessThan(-20);
  });
});

describe('sky helpers', () => {
  it('converts azimuth/elevation into world axes', () => {
    const [x, y, z] = skyDirection(0, 90); // due east on the horizon
    expect(x).toBeCloseTo(1);
    expect(y).toBeCloseTo(0);
    expect(z).toBeCloseTo(0);
    expect(skyDirection(0, 0)[2]).toBeCloseTo(-1); // north is -Z
  });

  it('fades daylight through dusk', () => {
    expect(daylight(30)).toBe(1);
    expect(daylight(-20)).toBe(0);
    expect(daylight(0)).toBeGreaterThan(0.2);
    expect(daylight(0)).toBeLessThan(0.8);
  });

  it('blends weather states', () => {
    const half = blendWeather(WEATHER.clear, WEATHER.rain, 0.5);
    expect(half.rain).toBeCloseTo(0.5);
    expect(half.fogFar).toBeCloseTo((1300 + 600) / 2);
  });

  it('formats the clock', () => {
    expect(formatClock(21.0833)).toBe('21:04');
    expect(formatClock(24.5)).toBe('00:30');
  });
});
