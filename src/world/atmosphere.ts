/**
 * Pure functions for time of day and weather, kept free of three.js objects
 * so they can be unit tested.
 */

/** Paderborn. */
const LATITUDE = 51.72;
/** Solar declination used for the game's season (late April: long, bright days). */
const DECLINATION = 13;
/** Local clock time (CEST) of solar noon in Paderborn (8.75° E). */
const SOLAR_NOON = 13.4;

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;

export interface SunPosition {
  /** Degrees above the horizon (negative at night). */
  elevation: number;
  /** Degrees clockwise from north. */
  azimuth: number;
}

/** Position of the sun over Paderborn at a local clock time (hours, 0–24). */
export function sunPosition(hours: number): SunPosition {
  const phi = rad(LATITUDE);
  const delta = rad(DECLINATION);
  const hourAngle = rad(15 * (hours - SOLAR_NOON));
  const sinElevation =
    Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(hourAngle);
  const elevation = Math.asin(sinElevation);
  // Azimuth measured from south, positive towards the west; converted to "from north".
  const fromSouth = Math.atan2(
    Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(phi) - Math.tan(delta) * Math.cos(phi),
  );
  return { elevation: deg(elevation), azimuth: (deg(fromSouth) + 180 + 360) % 360 };
}

/** Unit vector towards a sky position, in three.js world axes (x east, y up, z south). */
export function skyDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const el = rad(elevationDeg);
  const az = rad(azimuthDeg);
  const east = Math.sin(az) * Math.cos(el);
  const north = Math.cos(az) * Math.cos(el);
  return [east, Math.sin(el), -north];
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** 1 in full daylight, 0 at night, smooth through dusk and dawn. */
export function daylight(elevation: number): number {
  return smoothstep(-7, 8, elevation);
}

export const WEATHER_KINDS = ['clear', 'cloudy', 'rain', 'fog'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

export interface WeatherState {
  /** 0 = blue sky, 1 = fully overcast. */
  overcast: number;
  /** Multiplier on direct sunlight. */
  sun: number;
  turbidity: number;
  fogNear: number;
  fogFar: number;
  /** How wet surfaces get (0–1). */
  wetness: number;
  /** Rain intensity (0–1). */
  rain: number;
}

export const WEATHER: Record<WeatherKind, WeatherState> = {
  clear: { overcast: 0, sun: 1, turbidity: 6, fogNear: 250, fogFar: 1300, wetness: 0, rain: 0 },
  cloudy: { overcast: 0.78, sun: 0.3, turbidity: 10, fogNear: 200, fogFar: 1000, wetness: 0, rain: 0 },
  rain: { overcast: 0.96, sun: 0.1, turbidity: 12, fogNear: 90, fogFar: 600, wetness: 1, rain: 1 },
  fog: { overcast: 0.88, sun: 0.22, turbidity: 14, fogNear: 10, fogFar: 230, wetness: 0.35, rain: 0 },
};

/** Linear blend of two weather states (t = 0 → a, 1 → b). */
export function blendWeather(a: WeatherState, b: WeatherState, t: number): WeatherState {
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    overcast: mix(a.overcast, b.overcast),
    sun: mix(a.sun, b.sun),
    turbidity: mix(a.turbidity, b.turbidity),
    fogNear: mix(a.fogNear, b.fogNear),
    fogFar: mix(a.fogFar, b.fogFar),
    wetness: mix(a.wetness, b.wetness),
    rain: mix(a.rain, b.rain),
  };
}

/** "21:05" style clock text. */
export function formatClock(hours: number): string {
  const total = Math.floor((((hours % 24) + 24) % 24) * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
