/**
 * Central tuning values. Gameplay and rendering constants live here so they
 * can be adjusted in one place instead of being scattered across systems.
 */
export const CONFIG = {
  render: {
    /** Upper bound for devicePixelRatio; higher values cost a lot of GPU time on 4K/retina screens. */
    maxPixelRatio: 2,
    shadowMapSize: 2048,
    /** Half-size (metres) of the area around the camera covered by sun shadows. */
    shadowRadius: 120,
    exposure: 0.55,
  },
  camera: {
    fov: 60,
    near: 0.1,
    far: 6000,
  },
  loop: {
    /** Physics and gameplay run at a fixed 60 Hz, independent of display refresh rate. */
    fixedStep: 1 / 60,
    /** Cap on catch-up steps per frame so a long stall cannot freeze the game. */
    maxSubSteps: 5,
  },
  freeFly: {
    baseSpeed: 20,
    boostMultiplier: 4,
    minSpeed: 2,
    maxSpeed: 400,
    lookSensitivity: 0.0022,
    /** Higher = snappier movement, lower = smoother/floatier. */
    damping: 10,
    /** Minimum eye height above the terrain, in metres. */
    minHeightAboveGround: 1.7,
  },
  world: {
    /** Sun direction expressed as elevation/azimuth in degrees. */
    sunElevation: 28,
    sunAzimuth: 300,
    groundSize: 8000,
    /** Linear fog range in metres; hides where map streaming ends. */
    fogNear: 250,
    fogFar: 1300,
  },
} as const;
