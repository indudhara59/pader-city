import {
  Group,
  Mesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Camera,
  type Material,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { AssetLoader } from '../core/AssetLoader';
import type { GameSystem } from '../core/GameSystem';
import { CityMaterials } from './cityMaterials';
import { MAP_BASE_URL, MAP_FORMAT_VERSION, mapAssetUrl, type ChunkInfo, type MapManifest } from './mapFormat';
import { TerrainHeightfield } from './TerrainHeightfield';
import { buildTerrainGeometry } from './terrainMesh';

export const STREAMING = {
  /** Chunks whose centre is closer than this (horizontal metres) are loaded. */
  loadRadius: 700,
  /** Loaded chunks further away than this are released. Larger than loadRadius to avoid thrashing. */
  unloadRadius: 850,
  maxConcurrentLoads: 4,
  /** How often the wanted set of chunks is re-evaluated, in seconds. */
  checkInterval: 0.25,
} as const;

/** Chunk mesh parts that make up buildings (cast shadows). */
const BUILDING_PARTS = new Set(['wall', 'roof', 'stone', 'slate', 'wallplain']);
/** Walls that the facade generator replaces close up. */
const REPLACEABLE_WALLS = new Set(['wall', 'stone']);

type ChunkState =
  | { status: 'loading'; cancelled: boolean }
  | {
      status: 'loaded';
      group: Group;
      geometries: BufferGeometry[];
      textures: Texture[];
      materials: Material[];
      /** Wall meshes that detailed facades can replace. */
      walls: Mesh[];
    };

export interface ChunkListener {
  loaded(chunk: ChunkInfo, group: Group): void;
  unloaded(chunk: ChunkInfo): void;
}

export interface StreamProgress {
  loaded: number;
  wanted: number;
}

/**
 * Streams the city around the camera: for every chunk in range it builds the
 * terrain mesh from the heightfield, applies the chunk's aerial photo and
 * loads the buildings/roads/water glTF with shared city materials.
 */
export class CityStreamer implements GameSystem {
  readonly name = 'city-streamer';

  manifest: MapManifest | undefined;
  terrain: TerrainHeightfield | undefined;

  private readonly root = new Group();
  private readonly materials: CityMaterials;
  private readonly states = new Map<string, ChunkState>();
  private activeLoads = 0;
  private wetness = 0;
  private sinceCheck = Infinity;
  private readonly progressListeners = new Set<(progress: StreamProgress) => void>();
  private readonly chunkListeners = new Set<ChunkListener>();
  /** Chunks whose simple walls are replaced by detailed facades. */
  private readonly hiddenWalls = new Set<string>();

  constructor(
    private readonly scene: Scene,
    renderer: WebGLRenderer,
    private readonly camera: Camera,
    private readonly assets: AssetLoader,
    private readonly baseUrl = MAP_BASE_URL,
  ) {
    this.root.name = 'City';
    this.scene.add(this.root);
    this.materials = new CityMaterials(renderer);
  }

  /** Load the manifest and terrain. Must finish before chunks can stream. */
  async init(): Promise<MapManifest> {
    // Always revalidated: it decides which build of the map files is used.
    const response = await fetch(`${this.baseUrl}manifest.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`Map manifest not found (HTTP ${response.status})`);
    const manifest = (await response.json()) as MapManifest;
    if (manifest.version !== MAP_FORMAT_VERSION) {
      throw new Error(`Map format ${manifest.version} is not supported (expected ${MAP_FORMAT_VERSION})`);
    }
    this.terrain = await TerrainHeightfield.load(
      mapAssetUrl(manifest, manifest.terrain.file, this.baseUrl),
      manifest.terrain,
    );
    this.manifest = manifest;
    this.sinceCheck = Infinity;
    return manifest;
  }

  /**
   * Hide or show a chunk's simple LoD2 walls (where detailed facades take over).
   * Roofs stay, and colliders are unaffected. Remembered for chunks that load later.
   */
  setChunkWallsHidden(chunkId: string, hidden: boolean): void {
    if (hidden) this.hiddenWalls.add(chunkId);
    else this.hiddenWalls.delete(chunkId);
    const state = this.states.get(chunkId);
    if (state?.status === 'loaded') for (const wall of state.walls) wall.visible = !hidden;
  }

  /** Apply time of day and weather to the city's materials. */
  setConditions(night: number, wetness: number): void {
    this.materials.setConditions(night, wetness);
    if (Math.abs(wetness - this.wetness) < 0.005) return;
    this.wetness = wetness;
    for (const state of this.states.values()) {
      if (state.status === 'loaded')
        for (const material of state.materials) applyGroundWetness(material, wetness);
    }
  }

  /** Ground height at a world position, or undefined outside the map. */
  groundHeightAt(x: number, z: number): number | undefined {
    if (!this.terrain?.contains(x, -z)) return undefined;
    return this.terrain.heightAtWorld(x, z);
  }

  get loadedCount(): number {
    let count = 0;
    for (const state of this.states.values()) if (state.status === 'loaded') count++;
    return count;
  }

  onProgress(listener: (progress: StreamProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  /** Be told when chunks enter or leave the scene (e.g. to build colliders). */
  onChunk(listener: ChunkListener): () => void {
    this.chunkListeners.add(listener);
    // Tell late subscribers about chunks that are already in the scene.
    const manifest = this.manifest;
    if (manifest) {
      for (const chunk of manifest.chunks) {
        const state = this.states.get(chunk.id);
        if (state?.status === 'loaded') listener.loaded(chunk, state.group);
      }
    }
    return () => this.chunkListeners.delete(listener);
  }

  update(dt: number): void {
    this.materials.tick(dt);
    if (!this.manifest) return;
    this.sinceCheck += dt;
    if (this.sinceCheck < STREAMING.checkInterval) return;
    this.sinceCheck = 0;
    this.refresh(this.manifest);
  }

  dispose(): void {
    for (const [id, state] of this.states) {
      if (state.status === 'loading') state.cancelled = true;
      else this.release(id);
    }
    this.states.clear();
    this.scene.remove(this.root);
    this.materials.dispose();
    this.progressListeners.clear();
    this.chunkListeners.clear();
  }

  private refresh(manifest: MapManifest): void {
    const east = this.camera.position.x;
    const north = -this.camera.position.z;
    const half = manifest.chunkSize / 2;
    const distanceTo = (chunk: ChunkInfo) =>
      Math.hypot(chunk.i * manifest.chunkSize + half - east, chunk.j * manifest.chunkSize + half - north);

    const wanted: { chunk: ChunkInfo; distance: number }[] = [];
    for (const chunk of manifest.chunks) {
      const distance = distanceTo(chunk);
      const state = this.states.get(chunk.id);
      if (distance <= STREAMING.loadRadius) {
        wanted.push({ chunk, distance });
      } else if (distance > STREAMING.unloadRadius && state) {
        if (state.status === 'loading') state.cancelled = true;
        else {
          this.release(chunk.id);
          for (const listener of this.chunkListeners) listener.unloaded(chunk);
        }
        this.states.delete(chunk.id);
      }
    }

    wanted.sort((a, b) => a.distance - b.distance);
    for (const { chunk } of wanted) {
      if (this.activeLoads >= STREAMING.maxConcurrentLoads) break;
      const state = this.states.get(chunk.id);
      if (state?.status === 'loading' && state.cancelled) state.cancelled = false;
      if (state) continue;
      void this.load(manifest, chunk);
    }

    const loaded = wanted.filter(({ chunk }) => this.states.get(chunk.id)?.status === 'loaded').length;
    for (const listener of this.progressListeners) listener({ loaded, wanted: wanted.length });
  }

  private async load(manifest: MapManifest, chunk: ChunkInfo): Promise<void> {
    const terrain = this.terrain;
    if (!terrain) return;
    const loading: ChunkState = { status: 'loading', cancelled: false };
    this.states.set(chunk.id, loading);
    this.activeLoads++;

    const geometries: BufferGeometry[] = [];
    const textures: Texture[] = [];
    const materials: Material[] = [];
    const walls: Mesh[] = [];
    const group = new Group();
    group.name = `chunk ${chunk.id}`;

    try {
      const [ortho, gltf] = await Promise.all([
        this.assets.loadColorTexture(mapAssetUrl(manifest, chunk.ortho, this.baseUrl)),
        chunk.mesh
          ? this.assets.loadGLTFUncached(mapAssetUrl(manifest, chunk.mesh, this.baseUrl))
          : Promise.resolve(undefined),
      ]);

      ortho.anisotropy = 8;
      textures.push(ortho);
      const groundGeometry = buildTerrainGeometry(terrain, chunk.i, chunk.j, manifest.chunkSize);
      // Aerial photos are brighter than sunlit materials; tone them down slightly.
      const groundMaterial = new MeshStandardMaterial({
        map: ortho,
        color: 0xc2c2c2,
        roughness: 0.95,
        metalness: 0,
      });
      applyGroundWetness(groundMaterial, this.wetness);
      geometries.push(groundGeometry);
      materials.push(groundMaterial);
      const ground = new Mesh(groundGeometry, groundMaterial);
      ground.name = 'terrain';
      ground.receiveShadow = true;
      group.add(ground);

      if (gltf) {
        gltf.scene.traverse((object: Object3D) => {
          if (!(object instanceof Mesh)) return;
          const mesh = object as Mesh<BufferGeometry, Material>;
          geometries.push(mesh.geometry);
          const original = mesh.material;
          const replacement = this.materials.get(original.name);
          if (replacement) {
            original.dispose();
            mesh.material = replacement;
          } else {
            materials.push(original);
          }
          mesh.castShadow = BUILDING_PARTS.has(original.name);
          mesh.receiveShadow = true;
          if (REPLACEABLE_WALLS.has(original.name)) {
            walls.push(mesh);
            mesh.visible = !this.hiddenWalls.has(chunk.id);
          }
        });
        group.add(gltf.scene);
      }
    } catch (error) {
      console.warn(`Chunk ${chunk.id} failed to load`, error);
      for (const geometry of geometries) geometry.dispose();
      for (const texture of textures) texture.dispose();
      this.states.delete(chunk.id);
      this.activeLoads--;
      return;
    }

    this.activeLoads--;
    if (loading.cancelled || this.states.get(chunk.id) !== loading) {
      for (const geometry of geometries) geometry.dispose();
      for (const texture of textures) texture.dispose();
      for (const material of materials) material.dispose();
      return;
    }

    this.root.add(group);
    group.updateMatrixWorld(true);
    this.states.set(chunk.id, { status: 'loaded', group, geometries, textures, materials, walls });
    for (const listener of this.chunkListeners) listener.loaded(chunk, group);
    this.sinceCheck = Infinity; // start the next loads right away
  }

  private release(id: string): void {
    const state = this.states.get(id);
    if (state?.status !== 'loaded') return;
    this.root.remove(state.group);
    for (const geometry of state.geometries) geometry.dispose();
    for (const texture of state.textures) texture.dispose();
    for (const material of state.materials) material.dispose();
  }
}

/** Wet ground (aerial photo) is darker and reflects more of the sky. */
function applyGroundWetness(material: Material, wetness: number): void {
  if (!(material instanceof MeshStandardMaterial)) return;
  material.roughness = 0.95 - 0.22 * wetness;
  material.color.setHex(0xc2c2c2).multiplyScalar(1 - 0.35 * wetness);
}
