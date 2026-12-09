/** Player movement and camera tuning. Speeds in m/s, distances in metres. */
export const PLAYER = {
  modelUrl: '/assets/characters/player.glb',

  // Capsule: total height = 2 × (halfHeight + radius) = 1.8 m.
  capsuleHalfHeight: 0.6,
  capsuleRadius: 0.3,

  walkSpeed: 1.5,
  runSpeed: 4.2,
  sprintSpeed: 6.8,
  /** Ground speed at which the walk / run clips play at normal rate (measured from the clips). */
  walkClipSpeed: 1.2,
  runClipSpeed: 3.5,

  groundAcceleration: 18,
  airAcceleration: 3,
  jumpSpeed: 5.2,
  gravity: 9.81 * 1.6,
  /** Turning rate towards the movement direction (1/s). */
  turnRate: 12,

  maxSlopeDegrees: 45,
  stepHeight: 0.35,
  snapToGround: 0.4,

  /** Respawn if the player ends up this far below the lowest terrain point. */
  fallLimit: 40,
} as const;

export const FOLLOW_CAMERA = {
  /** Point the camera orbits, above the player's feet. */
  pivotHeight: 1.6,
  shoulderOffset: 0.45,
  distance: 4.2,
  minDistance: 1.8,
  maxDistance: 9,
  minPitch: -65,
  maxPitch: 55,
  lookSensitivity: 0.0022,
  /** Gap kept between the camera and walls it collides with. */
  wallMargin: 0.25,
  /** How quickly the camera follows (1/s). */
  followRate: 14,
  fovWalk: 60,
  fovSprint: 68,
} as const;
