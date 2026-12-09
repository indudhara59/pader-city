import type { ChunkMaterialName } from '../../../src/world/mapFormat';

/** Growable vertex/index buffers for one material. */
export class MeshPart {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  /**
   * Add a vertex given in local east/north/up metres; stored in three.js
   * world axes (x = east, y = up, z = -north).
   */
  vertex(
    east: number,
    north: number,
    up: number,
    normal: [number, number, number],
    uv: [number, number],
    color?: [number, number, number],
  ): number {
    this.positions.push(round(east), round(up), round(-north));
    this.normals.push(normal[0], normal[2], -normal[1]);
    this.uvs.push(uv[0], uv[1]);
    if (color) this.colors.push(color[0], color[1], color[2]);
    return this.vertexCount - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }
}

/** All geometry of one map chunk, grouped by material. */
export class ChunkGeometry {
  readonly parts = new Map<ChunkMaterialName, MeshPart>();
  buildings = 0;

  part(material: ChunkMaterialName): MeshPart {
    let part = this.parts.get(material);
    if (!part) {
      part = new MeshPart();
      this.parts.set(material, part);
    }
    return part;
  }

  get isEmpty(): boolean {
    for (const part of this.parts.values()) if (part.triangleCount > 0) return false;
    return true;
  }
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** sRGB hex colour → linear [r, g, b], as glTF expects vertex colours in linear space. */
export function hexToLinear(hex: number): [number, number, number] {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [toLinear((hex >> 16) & 0xff), toLinear((hex >> 8) & 0xff), toLinear(hex & 0xff)];
}

/** Stable 32-bit hash of a string (FNV-1a), for deterministic per-building variation. */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
