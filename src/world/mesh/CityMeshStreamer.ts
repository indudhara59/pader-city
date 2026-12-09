import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Fog,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  Sphere,
  Texture,
  Vector3,
  type PerspectiveCamera,
  type Scene,
} from 'three';
import type { GameSystem } from '../../core/GameSystem';
import { boundingRadius, MESH_SERVICE, type I3SNode } from './i3s';
import { I3SNodeSource } from './I3SNodeSource';
import type { DecodedMesh } from './meshMessages';
import { MeshWorkerPool } from './MeshWorkerPool';
import { selectNodes } from './selectNodes';

export type MeshQuality = 'high' | 'low';

export const MESH_STREAMING = {
  /** Tiles further away than this (metres) are not loaded; fog hides the edge. */
  range: 1500,
  /** Extra distance loaded beyond the end of the fog. */
  fogMargin: 150,
  /** Tiles bigger than this (bounding radius, metres) are never used as stand-ins. */
  maxFallbackRadius: 2500,
  maxConcurrentLoads: 8,
  /** New tiles added to the scene per frame, to spread texture uploads. */
  maxUploadsPerFrame: 2,
  /** How often the wanted tiles are re-evaluated, in seconds. */
  checkInterval: 0.2,
  /** A failed tile is tried again after this many seconds. */
  retryDelay: 10,
  quality: {
    high: { detail: 0.45, maxTextureSize: 1024, texelsPerPixel: 0.75, memoryBudget: 256 * 2 ** 20 },
    low: { detail: 0.28, maxTextureSize: 512, texelsPerPixel: 0.5, memoryBudget: 128 * 2 ** 20 },
  },
} as const;

export interface MeshOrigin {
  easting: number;
  northing: number;
  height: number;
}

interface Tile {
  index: number;
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  bytes: number;
  lastUsed: number;
}

/**
 * Streams the photo-textured 3D mesh of Paderborn (Geobasis NRW) around the
 * camera: fine tiles near the viewer, coarser ones further out, with the
 * coarse tile kept on screen until all of its finer replacements are ready.
 */
export class CityMeshStreamer implements GameSystem {
  readonly name = 'city-mesh';
  readonly root = new Group();

  private source: I3SNodeSource | undefined;
  private pool: MeshWorkerPool | undefined;
  private readonly tiles = new Map<number, Tile>();
  private readonly loading = new Set<number>();
  private readonly failedUntil = new Map<number, number>();
  private readonly uploads: { node: I3SNode; decoded: DecodedMesh }[] = [];
  private shown = new Set<number>();
  private bytes = 0;
  private clock = 0;
  private sinceCheck = Infinity;
  private quality: MeshQuality = 'high';
  private brightness = 1;
  private readonly dracoUrl = new URL('/draco/', window.location.href).href;
  private readonly cameraPosition = new Vector3();
  private disposed = false;

  constructor(
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly origin: MeshOrigin,
    private readonly layerUrl: string = MESH_SERVICE.layerUrl,
  ) {
    this.root.name = 'City mesh';
    this.root.matrixAutoUpdate = false;
  }

  /** Connect to the mesh service. Rejects if it is unreachable or not the expected layer. */
  async init(): Promise<void> {
    const source = await I3SNodeSource.open(this.layerUrl, () => {
      this.sinceCheck = Infinity;
    });
    if (this.disposed) return;
    this.source = source;
    const threads = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2));
    this.pool = new MeshWorkerPool(threads);
    this.scene.add(this.root);
  }

  get ready(): boolean {
    return this.source !== undefined;
  }

  /** Number of tiles currently drawn. */
  get visibleCount(): number {
    return this.shown.size;
  }

  setQuality(quality: MeshQuality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    // Already loaded tiles keep their texture size; new ones use the new limit.
    this.sinceCheck = Infinity;
  }

  /** 0 (night) … 1 (full daylight). The aerial photos already contain daylight shading. */
  setDaylight(daylight: number): void {
    const brightness = 0.1 + 0.9 * Math.min(1, Math.max(0, daylight));
    if (Math.abs(brightness - this.brightness) < 0.005) return;
    this.brightness = brightness;
    for (const tile of this.tiles.values()) tile.mesh.material.color.setScalar(brightness);
  }

  stats(): string {
    if (!this.source) return 'city mesh: connecting';
    const mb = Math.round(this.bytes / 2 ** 20);
    return `city mesh: ${this.shown.size} shown · ${this.tiles.size} cached (${mb} MB) · ${this.loading.size} loading · ${this.source.pageCount} pages`;
  }

  update(dt: number): void {
    if (!this.source) return;
    this.clock += dt;

    for (let i = 0; i < MESH_STREAMING.maxUploadsPerFrame && this.uploads.length > 0; i++) {
      const upload = this.uploads.shift();
      if (upload) this.addTile(upload.node, upload.decoded);
    }

    this.sinceCheck += dt;
    if (this.sinceCheck < MESH_STREAMING.checkInterval) return;
    this.sinceCheck = 0;
    this.refresh(this.source);
  }

  dispose(): void {
    this.disposed = true;
    this.source?.dispose();
    this.pool?.dispose();
    for (const tile of this.tiles.values()) this.disposeTile(tile);
    this.tiles.clear();
    for (const upload of this.uploads) upload.decoded.texture?.close();
    this.uploads.length = 0;
    this.scene.remove(this.root);
  }

  private refresh(source: I3SNodeSource): void {
    const settings = MESH_STREAMING.quality[this.quality];
    this.camera.getWorldPosition(this.cameraPosition);
    const fov = (this.camera.fov * Math.PI) / 180;
    const viewportHeight = Math.max(1, window.innerHeight);

    const focalPixels = viewportHeight / (2 * Math.tan(fov / 2));
    const selection = selectNodes(
      source.info.rootIndex,
      (index) => source.node(index),
      (index) => this.tiles.has(index),
      {
        east: this.origin.easting + this.cameraPosition.x,
        north: this.origin.northing - this.cameraPosition.z,
        up: this.origin.height + this.cameraPosition.y,
        focalPixels,
        detail: settings.detail,
        range: this.visibleRange(),
        maxFallbackRadius: MESH_STREAMING.maxFallbackRadius,
      },
    );

    this.shown = new Set(selection.show);
    for (const tile of this.tiles.values()) tile.mesh.visible = this.shown.has(tile.index);
    for (const index of selection.visited) {
      const tile = this.tiles.get(index);
      if (tile) tile.lastUsed = this.clock;
    }

    for (const request of selection.request) {
      if (this.loading.size >= MESH_STREAMING.maxConcurrentLoads) break;
      if (this.loading.has(request.index)) continue;
      const retryAt = this.failedUntil.get(request.index);
      if (retryAt !== undefined && this.clock < retryAt) continue;
      const node = source.node(request.index);
      if (!node) continue;
      const textureSize = textureSizeFor(
        boundingRadius(node),
        request.distance,
        focalPixels,
        settings.maxTextureSize,
      );
      this.load(source, node, textureSize);
    }

    this.evict(settings.memoryBudget);
  }

  /** Nothing past the end of the fog is visible, so nothing past it is loaded. */
  private visibleRange(): number {
    const fog = this.scene.fog;
    const fogEnd = fog instanceof Fog ? fog.far + MESH_STREAMING.fogMargin : Infinity;
    return Math.min(MESH_STREAMING.range, fogEnd);
  }

  private load(source: I3SNodeSource, node: I3SNode, maxTextureSize: number): void {
    const geometryUrl = source.geometryUrl(node);
    const pool = this.pool;
    if (!geometryUrl || !pool) return;
    const textureUrl = source.textureUrl(node);
    this.loading.add(node.index);
    pool
      .decode({ geometryUrl, maxTextureSize, dracoUrl: this.dracoUrl, ...(textureUrl ? { textureUrl } : {}) })
      .then((decoded) => {
        if (this.disposed) {
          decoded.texture?.close();
          return;
        }
        this.uploads.push({ node, decoded });
      })
      .catch((error: unknown) => {
        if (this.disposed) return;
        console.warn(`City mesh tile ${node.index} failed`, error);
        this.loading.delete(node.index);
        this.failedUntil.set(node.index, this.clock + MESH_STREAMING.retryDelay);
      });
  }

  private addTile(node: I3SNode, decoded: DecodedMesh): void {
    this.loading.delete(node.index);
    this.failedUntil.delete(node.index);
    if (this.tiles.has(node.index)) {
      decoded.texture?.close();
      return;
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(decoded.positions, 3));
    if (decoded.uvs) geometry.setAttribute('uv', new BufferAttribute(decoded.uvs, 2));
    geometry.setIndex(new BufferAttribute(decoded.indices, 1));
    geometry.boundingSphere = new Sphere(new Vector3(), boundingRadius(node));

    let texture: Texture | undefined;
    if (decoded.texture) {
      texture = new Texture(decoded.texture);
      texture.flipY = false; // I3S UVs start at the top-left corner, like the image rows
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
    }
    const material = new MeshBasicMaterial({
      ...(texture ? { map: texture } : { color: 0x9a9a9a }),
      side: DoubleSide,
      // The photos are final colours; keep them out of the scene's tone mapping.
      toneMapped: false,
    });
    material.color.setScalar(this.brightness);

    const mesh = new Mesh(geometry, material);
    mesh.name = `mesh tile ${node.index}`;
    const [east, north, up] = node.obb.center;
    mesh.position.set(east - this.origin.easting, up - this.origin.height, -(north - this.origin.northing));
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    this.root.add(mesh);

    const textureBytes = decoded.texture ? decoded.texture.width * decoded.texture.height * 4 * (4 / 3) : 0;
    const bytes =
      decoded.positions.byteLength +
      (decoded.uvs?.byteLength ?? 0) +
      decoded.indices.byteLength +
      textureBytes;
    this.tiles.set(node.index, { index: node.index, mesh, bytes, lastUsed: this.clock });
    this.bytes += bytes;
    this.sinceCheck = Infinity; // re-select right away so the tile shows up
  }

  /**
   * Drop the least recently used tiles once over budget. Tiles the current
   * view still passes through (shown or possible stand-ins) are kept, so the
   * cache can go over budget rather than reload them right away.
   */
  private evict(budget: number): void {
    if (this.bytes <= budget) return;
    const candidates = [...this.tiles.values()]
      .filter((tile) => tile.lastUsed < this.clock && !this.shown.has(tile.index))
      .sort((a, b) => a.lastUsed - b.lastUsed);
    for (const tile of candidates) {
      if (this.bytes <= budget) break;
      this.tiles.delete(tile.index);
      this.disposeTile(tile);
    }
  }

  private disposeTile(tile: Tile): void {
    this.root.remove(tile.mesh);
    tile.mesh.geometry.dispose();
    const map = tile.mesh.material.map;
    if (map) {
      map.dispose();
      (map.image as ImageBitmap | undefined)?.close();
    }
    tile.mesh.material.dispose();
    this.bytes -= tile.bytes;
  }
}

/**
 * Texture size for a tile from its apparent size when it is loaded
 * (`texelsPerPixel` texels per screen pixel, rounded to a power of two),
 * within [256, max]. `distance` is to the bounding sphere; the apparent size
 * is taken from the centre, which does not overrate large flat ground tiles
 * seen from street level. Distant tiles get small textures.
 */
export function textureSizeFor(
  radius: number,
  distance: number,
  focalPixels: number,
  max: number,
  texelsPerPixel = 1,
): number {
  const screen = ((2 * radius * focalPixels) / Math.max(distance + radius, 1)) * texelsPerPixel;
  const size = 2 ** Math.round(Math.log2(Math.max(1, screen)));
  return Math.min(max, Math.max(256, size));
}
