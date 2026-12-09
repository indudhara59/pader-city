import RAPIER, { type Collider } from '@dimforge/rapier3d-compat';
import type { GameSystem } from '../core/GameSystem';
import type { TerrainHeightfield } from '../world/TerrainHeightfield';

export { RAPIER };

/** Collision groups: 16 membership bits << 16 | 16 filter bits. */
export const GROUPS = {
  world: (0x0001 << 16) | 0xffff,
  player: (0x0002 << 16) | 0xffff,
  vehicle: (0x0004 << 16) | 0xffff,
  /** Pedestrians only block the player on foot (cars are steered around them instead). */
  pedestrian: (0x0008 << 16) | 0x0002,
  /** Rays that only hit static world geometry (the car chase camera, surface checks). */
  cameraRay: (0xffff << 16) | 0x0001,
  /** On-foot camera rays also stop at cars, so the view never ends up inside one. */
  followRay: (0xffff << 16) | 0x0005,
  /** Wheel rays hit the world and other cars, not pedestrians. */
  wheelRay: (0xffff << 16) | 0x0005,
} as const;

export interface RayHit {
  distance: number;
  collider: Collider;
}

/**
 * Rapier physics world (WebAssembly). Steps at the game's fixed rate and owns
 * the static colliders of the map: terrain heightfield, map boundary and
 * streamed building meshes.
 */
export class PhysicsWorld implements GameSystem {
  readonly name = 'physics';
  readonly world: RAPIER.World;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  }

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  fixedUpdate(dt: number): void {
    this.world.timestep = dt;
    this.world.step();
  }

  /**
   * Terrain as one heightfield collider plus invisible walls along the map
   * edge so nobody can leave the generated area.
   */
  addTerrain(terrain: TerrainHeightfield): void {
    const { columns, rows, spacing, minEast, minNorth } = terrain.info;

    // Rapier: (rows × columns) cells, values column-major, row index along +z
    // and column index along +x. Our rows go north, i.e. towards -z, so flip.
    const heights = new Float32Array(columns * rows);
    for (let c = 0; c < columns; c++) {
      for (let r = 0; r < rows; r++) {
        heights[c * rows + r] = terrain.at(c, rows - 1 - r);
      }
    }
    const width = (columns - 1) * spacing;
    const depth = (rows - 1) * spacing;
    const centreEast = minEast + width / 2;
    const centreNorth = minNorth + depth / 2;

    const ground = RAPIER.ColliderDesc.heightfield(rows - 1, columns - 1, heights, {
      x: width,
      y: 1,
      z: depth,
    })
      .setTranslation(centreEast, 0, -centreNorth)
      .setCollisionGroups(GROUPS.world)
      .setFriction(0.8);
    this.world.createCollider(ground);

    const wallHeight = 400;
    const thickness = 2;
    const walls: [number, number, number, number][] = [
      // centre east, centre north, half east, half north
      [centreEast, minNorth - thickness, width / 2 + thickness, thickness],
      [centreEast, minNorth + depth + thickness, width / 2 + thickness, thickness],
      [minEast - thickness, centreNorth, thickness, depth / 2 + thickness],
      [minEast + width + thickness, centreNorth, thickness, depth / 2 + thickness],
    ];
    for (const [east, north, halfEast, halfNorth] of walls) {
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(halfEast, wallHeight, halfNorth)
          .setTranslation(east, 0, -north)
          .setCollisionGroups(GROUPS.world),
      );
    }
  }

  /** Static triangle mesh collider (world-space vertices). */
  addTriangleMesh(vertices: Float32Array, indices: Uint32Array): Collider {
    const desc = RAPIER.ColliderDesc.trimesh(
      vertices,
      indices,
      RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
    ).setCollisionGroups(GROUPS.world);
    return this.world.createCollider(desc);
  }

  removeCollider(collider: Collider): void {
    this.world.removeCollider(collider, false);
  }

  /** Nearest hit along a ray, or undefined. `direction` must be normalised. */
  castRay(
    origin: { x: number; y: number; z: number },
    direction: { x: number; y: number; z: number },
    maxDistance: number,
    groups: number = GROUPS.cameraRay,
  ): RayHit | undefined {
    const ray = new RAPIER.Ray(origin, direction);
    const hit = this.world.castRay(ray, maxDistance, true, undefined, groups);
    return hit ? { distance: hit.timeOfImpact, collider: hit.collider } : undefined;
  }

  dispose(): void {
    this.world.free();
  }
}
