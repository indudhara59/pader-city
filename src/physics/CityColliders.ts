import type { Collider } from '@dimforge/rapier3d-compat';
import { Mesh, Vector3, type BufferGeometry, type Group, type Material } from 'three';
import type { GameSystem } from '../core/GameSystem';
import type { CityStreamer } from '../world/CityStreamer';
import type { ChunkInfo } from '../world/mapFormat';
import type { PhysicsWorld } from './PhysicsWorld';

export const COLLIDERS = {
  /** Chunks whose centre is within this distance of the player get building colliders. */
  buildRadius: 320,
  /** Colliders are removed again beyond this distance. */
  releaseRadius: 450,
} as const;

/** Materials of chunk meshes that are solid. Roads, paving and water lie on the terrain. */
const SOLID = new Set(['wall', 'roof', 'stone', 'slate', 'wallplain']);

interface Entry {
  chunk: ChunkInfo;
  group: Group;
  collider: Collider | undefined;
}

/**
 * Turns the buildings of streamed chunks near the player into static
 * triangle-mesh colliders. At most one chunk is converted per frame so
 * walking into a new area never causes a long stall.
 */
export class CityColliders implements GameSystem {
  readonly name = 'city-colliders';

  private readonly entries = new Map<string, Entry>();
  private readonly unsubscribe: () => void;

  constructor(
    city: CityStreamer,
    private readonly physics: PhysicsWorld,
    private readonly focus: () => { x: number; z: number },
    private readonly chunkSize: () => number,
  ) {
    this.unsubscribe = city.onChunk({
      loaded: (chunk, group) => this.entries.set(chunk.id, { chunk, group, collider: undefined }),
      unloaded: (chunk) => {
        const entry = this.entries.get(chunk.id);
        if (entry?.collider) this.physics.removeCollider(entry.collider);
        this.entries.delete(chunk.id);
      },
    });
  }

  get activeCount(): number {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.collider) count++;
    return count;
  }

  update(): void {
    const { x, z } = this.focus();
    const east = x;
    const north = -z;
    const half = this.chunkSize() / 2;

    let nearest: { entry: Entry; distance: number } | undefined;
    for (const entry of this.entries.values()) {
      const distance = Math.hypot(
        entry.chunk.i * this.chunkSize() + half - east,
        entry.chunk.j * this.chunkSize() + half - north,
      );
      if (entry.collider && distance > COLLIDERS.releaseRadius) {
        this.physics.removeCollider(entry.collider);
        entry.collider = undefined;
      } else if (!entry.collider && distance <= COLLIDERS.buildRadius && entry.chunk.mesh) {
        if (!nearest || distance < nearest.distance) nearest = { entry, distance };
      }
    }
    if (nearest) this.build(nearest.entry);
  }

  /** Build colliders for everything near the player right away (used when spawning). */
  buildAllNear(): void {
    for (let k = 0; k < this.entries.size; k++) {
      const before = this.activeCount;
      this.update();
      if (this.activeCount === before) break;
    }
  }

  dispose(): void {
    this.unsubscribe();
    for (const entry of this.entries.values())
      if (entry.collider) this.physics.removeCollider(entry.collider);
    this.entries.clear();
  }

  private build(entry: Entry): void {
    const positions: number[] = [];
    const indices: number[] = [];
    const point = new Vector3();

    entry.group.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const mesh = object as Mesh<BufferGeometry, Material>;
      if (!SOLID.has(mesh.material.name)) return;
      const position = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.getIndex();
      const base = positions.length / 3;
      // Attributes may be quantized; fromBufferAttribute de-normalises, matrixWorld undoes the quantization scale.
      for (let k = 0; k < position.count; k++) {
        point.fromBufferAttribute(position, k).applyMatrix4(mesh.matrixWorld);
        positions.push(point.x, point.y, point.z);
      }
      if (index) for (let k = 0; k < index.count; k++) indices.push(base + index.getX(k));
      else for (let k = 0; k < position.count; k++) indices.push(base + k);
    });

    if (indices.length === 0) {
      entry.chunk = { ...entry.chunk, mesh: null };
      return;
    }
    entry.collider = this.physics.addTriangleMesh(new Float32Array(positions), new Uint32Array(indices));
  }
}
