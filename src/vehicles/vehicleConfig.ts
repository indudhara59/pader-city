/**
 * Vehicle tuning. Units: metres, kilograms, newtons, seconds.
 * Local car axes: x = right, y = up, -z = forward (same as the player model).
 */
export const CAR = {
  mass: 1350,
  /** Chassis collision boxes: [halfX, halfY, halfZ, centreY, centreZ]. */
  body: [0.88, 0.32, 2.15, -0.25, 0] as const,
  cabin: [0.76, 0.25, 1.05, 0.32, 0.2] as const,
  centreOfMassY: -0.3,

  wheelRadius: 0.33,
  wheelWidth: 0.23,
  /** Wheel attachment points relative to the chassis origin. */
  wheelX: 0.78,
  wheelY: -0.16,
  frontZ: -1.36,
  rearZ: 1.34,
  suspensionRestLength: 0.3,
  suspensionTravel: 0.22,
  suspensionStiffness: 28,
  suspensionCompression: 3.2,
  suspensionRelaxation: 3.8,
  maxSuspensionForce: 30000,
  frictionSlip: 2.2,
  sideFrictionStiffness: 1.0,

  /** Engine force per driven (rear) wheel. */
  engineForce: 4200,
  reverseForce: 1400,
  brakeForce: 45,
  handbrakeForce: 70,
  /** Rolling resistance as a light brake when coasting. */
  coastBrake: 2,
  topSpeed: 38, // m/s ≈ 137 km/h
  reverseTopSpeed: 8,
  maxSteer: 0.6, // rad at standstill
  /** Steering is reduced with speed for stability: steer = maxSteer / (1 + speed / steerFalloffSpeed). */
  steerFalloffSpeed: 14,
  steerRate: 3.2, // rad/s
  /** Rear grip multiplier while the handbrake is pulled (lets the back slide). */
  handbrakeRearGrip: 0.45,

  /** Linear and angular damping of the chassis. */
  linearDamping: 0.05,
  angularDamping: 0.6,

  /** Distance from the chassis origin down to the ground when resting. */
  groundOffset: 0.72,
} as const;

export const CHASE_CAMERA = {
  distance: 6.2,
  height: 2.1,
  lookHeight: 1.0,
  minDistance: 3.5,
  maxDistance: 14,
  /** How fast the camera swings behind the car (1/s). */
  followRate: 3.5,
  /** Seconds after the last mouse movement before the camera recentres. */
  recentreDelay: 1.6,
  lookSensitivity: 0.0025,
  wallMargin: 0.3,
  fovBase: 62,
  fovFast: 74,
  /** Speed (m/s) at which the field of view is widest. */
  fovSpeed: 35,
} as const;

/** How close (m) the player must be to a car door to get in. */
export const ENTER_DISTANCE = 2.6;
