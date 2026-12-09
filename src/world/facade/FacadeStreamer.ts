import {
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  type Camera,
  type Material,
  type Scene,
  type WebGLRenderer,
} from 'three';
import type { GameSystem } from '../../core/GameSystem';
import { MAP_BASE_URL, mapAssetUrl, type ChunkInfo, type MapManifest } from '../mapFormat';
import { FacadeMaterials } from './facadeMaterials';
import type {
  BoxBuffers,
  FacadeBuffers,
  FacadeRequest,
  FacadeResponse,
  SurfaceBuffers,
} from './facadeMessages';

export type FacadeQuality = 'high' | 'low';

export const FACADE_STREAMING = {
  /** Chunks whose centre is closer than this (m) get detailed facades. */
  loadRadius: { high: 460, low: 300 },
  /** Released beyond this; larger than loadRadius to avoid thrashing. */
  unloadRadius: { high: 560, low: 380 },
  /** Sills, surrounds and string courses are drawn within this distance (m) of the chunk centre. */
  minorRadius: { high: 260, low: 170 },
  workers: 2,
  checkInterval: 0.3,
} as const;

/** Lets the city hide its simple walls where detailed facades are shown. */
export interface WallHider {
  setChunkWallsHidden(chunkId: string, hidden: boolean): void;
}

interface ChunkFacadeState {
  status: 'loading' | 'loaded';
  cancelled: boolean;
  group?: Group;
  minor?: Mesh | undefined;
  geometries: BufferGeometry[];
}

/**
 * Builds detailed 3D facades (window and door openings, recessed glass,
 * sills, cornices, shopfronts) for map chunks near the camera, in a worker,
 * and swaps them in for the chunks' simple walls.
 */
export class FacadeStreamer implements GameSystem {
  readonly name = 'facades';
  readonly root = new Group();
  readonly materials: FacadeMaterials;

  private manifest: MapManifest | undefined;
  private readonly states = new Map<string, ChunkFacadeState>();
  private readonly workers: Worker[] = [];
  private readonly pending = new Map<number, (response: FacadeResponse) => void>();
  private nextId = 1;
  private nextWorker = 0;
  private sinceCheck = Infinity;
  private quality: FacadeQuality = 'high';
  private readonly boxGeometry = createBoxGeometry();
  private disposed = false;

  constructor(
    private readonly scene: Scene,
    renderer: WebGLRenderer,
    private readonly camera: Camera,
    private readonly walls: WallHider,
    private readonly baseUrl = MAP_BASE_URL,
  ) {
    this.root.name = 'Facades';
    this.materials = new FacadeMaterials(renderer);
    this.scene.add(this.root);
    for (let i = 0; i < FACADE_STREAMING.workers; i++) {
      const worker = new Worker(new URL('./facadeWorker.ts', import.meta.url), { name: `facades-${i}` });
      worker.onmessage = (event: MessageEvent<FacadeResponse>) => {
        const resolve = this.pending.get(event.data.id);
        this.pending.delete(event.data.id);
        resolve?.(event.data);
      };
      this.workers.push(worker);
    }
  }

  init(manifest: MapManifest): void {
    this.manifest = manifest;
    this.sinceCheck = Infinity;
  }

  setQuality(quality: FacadeQuality): void {
    this.quality = quality;
    this.sinceCheck = Infinity;
  }

  setNight(night: number): void {
    this.materials.setNight(night);
  }

  get loadedCount(): number {
    let count = 0;
    for (const state of this.states.values()) if (state.status === 'loaded') count++;
    return count;
  }

  update(dt: number): void {
    const manifest = this.manifest;
    if (!manifest) return;
    this.sinceCheck += dt;
    if (this.sinceCheck < FACADE_STREAMING.checkInterval) return;
    this.sinceCheck = 0;

    const east = this.camera.position.x;
    const north = -this.camera.position.z;
    const half = manifest.chunkSize / 2;
    const load = FACADE_STREAMING.loadRadius[this.quality];
    const unload = FACADE_STREAMING.unloadRadius[this.quality];
    const minorRadius = FACADE_STREAMING.minorRadius[this.quality];

    const wanted: { chunk: ChunkInfo; distance: number }[] = [];
    for (const chunk of manifest.chunks) {
      if (!chunk.facades) continue;
      const distance = Math.hypot(
        chunk.i * manifest.chunkSize + half - east,
        chunk.j * manifest.chunkSize + half - north,
      );
      const state = this.states.get(chunk.id);
      if (distance <= load) {
        wanted.push({ chunk, distance });
        if (state?.minor) state.minor.visible = distance <= minorRadius;
      } else if (distance > unload && state) {
        this.release(chunk.id, state);
      }
    }
    wanted.sort((a, b) => a.distance - b.distance);
    let loading = 0;
    for (const state of this.states.values()) if (state.status === 'loading') loading++;
    for (const { chunk } of wanted) {
      if (loading >= FACADE_STREAMING.workers) break;
      const state = this.states.get(chunk.id);
      if (state?.status === 'loading' && state.cancelled) state.cancelled = false;
      if (state) continue;
      void this.load(chunk, manifest);
      loading++;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const worker of this.workers) worker.terminate();
    for (const [id, state] of this.states) this.release(id, state);
    this.scene.remove(this.root);
    this.materials.dispose();
    this.boxGeometry.dispose();
  }

  private request(url: string): Promise<FacadeResponse> {
    const id = this.nextId++;
    const worker = this.workers[this.nextWorker++ % this.workers.length];
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      worker?.postMessage({ id, url } satisfies FacadeRequest);
    });
  }

  private async load(chunk: ChunkInfo, manifest: MapManifest): Promise<void> {
    if (!chunk.facades) return;
    const state: ChunkFacadeState = { status: 'loading', cancelled: false, geometries: [] };
    this.states.set(chunk.id, state);
    const url = new URL(mapAssetUrl(manifest, chunk.facades, this.baseUrl), window.location.href).href;
    const response = await this.request(url);
    if (this.disposed || state.cancelled || this.states.get(chunk.id) !== state) {
      if (this.states.get(chunk.id) === state) this.states.delete(chunk.id);
      return;
    }
    if (!response.ok) {
      console.warn(`Facades for chunk ${chunk.id} failed`, response.error);
      this.states.delete(chunk.id);
      return;
    }
    const group = this.build(chunk.id, response, state);
    this.root.add(group);
    state.group = group;
    state.status = 'loaded';
    this.walls.setChunkWallsHidden(chunk.id, true);
  }

  private build(id: string, buffers: FacadeBuffers, state: ChunkFacadeState): Group {
    const group = new Group();
    group.name = `facades ${id}`;
    for (const [material, surface] of Object.entries(buffers.walls)) {
      if (!surface) continue;
      const mesh = this.surfaceMesh(
        surface,
        this.materials.walls[material as keyof FacadeMaterials['walls']],
        state,
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (buffers.glass.indices.length > 0) {
      const glass = this.surfaceMesh(buffers.glass, this.materials.glass, state);
      glass.geometry.setAttribute('aWindow', new BufferAttribute(buffers.glass.window, 4));
      glass.geometry.setAttribute('aInfo', new BufferAttribute(buffers.glass.info, 2));
      glass.receiveShadow = true;
      group.add(glass);
    }
    const major = this.boxes(buffers.majorBoxes);
    if (major) group.add(major);
    state.minor = this.boxes(buffers.minorBoxes);
    if (state.minor) group.add(state.minor);
    return group;
  }

  private surfaceMesh(surface: SurfaceBuffers, material: Material, state: ChunkFacadeState): Mesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(surface.normals, 3));
    geometry.setAttribute('uv', new BufferAttribute(surface.uvs, 2));
    geometry.setAttribute('color', new BufferAttribute(surface.colors, 3));
    geometry.setIndex(new BufferAttribute(surface.indices, 1));
    geometry.computeBoundingSphere();
    state.geometries.push(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    return mesh;
  }

  private boxes(buffers: BoxBuffers): InstancedMesh | undefined {
    const count = buffers.colors.length / 3;
    if (count === 0) return undefined;
    const mesh = new InstancedMesh(this.boxGeometry, this.materials.trim, count);
    mesh.instanceMatrix = new InstancedBufferAttribute(buffers.matrices, 16);
    mesh.instanceColor = new InstancedBufferAttribute(buffers.colors, 3);
    mesh.computeBoundingSphere();
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    return mesh;
  }

  private release(id: string, state: ChunkFacadeState): void {
    if (state.status === 'loading') {
      state.cancelled = true;
      return;
    }
    if (state.group) {
      this.root.remove(state.group);
      for (const child of state.group.children) if (child instanceof InstancedMesh) child.dispose();
    }
    for (const geometry of state.geometries) geometry.dispose();
    this.states.delete(id);
    this.walls.setChunkWallsHidden(id, false);
  }
}

/** Unit box centred on the origin, without the face that points into the wall (−Z). */
function createBoxGeometry(): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const face = (
    normal: [number, number, number],
    u: [number, number, number],
    v: [number, number, number],
  ) => {
    const base = positions.length / 3;
    for (const [a, b] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ] as const) {
      positions.push(
        normal[0] * 0.5 + u[0] * a + v[0] * b,
        normal[1] * 0.5 + u[1] * a + v[1] * b,
        normal[2] * 0.5 + u[2] * a + v[2] * b,
      );
      normals.push(...normal);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // u × v = normal for counter-clockwise front faces.
  face([0, 0, 1], [1, 0, 0], [0, 1, 0]);
  face([1, 0, 0], [0, 0, -1], [0, 1, 0]);
  face([-1, 0, 0], [0, 0, 1], [0, 1, 0]);
  face([0, 1, 0], [1, 0, 0], [0, 0, -1]);
  face([0, -1, 0], [1, 0, 0], [0, 0, 1]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}
