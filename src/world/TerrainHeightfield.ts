import type { TerrainInfo } from './mapFormat';

/**
 * The terrain height grid of the whole map, kept in memory for fast height
 * queries (camera ground clamp now, character and vehicle physics later).
 */
export class TerrainHeightfield {
  readonly maxEast: number;
  readonly maxNorth: number;

  constructor(
    readonly info: TerrainInfo,
    readonly heights: Float32Array,
  ) {
    if (heights.length !== info.columns * info.rows) {
      throw new Error(`Terrain size mismatch: ${heights.length} values for ${info.columns}×${info.rows}`);
    }
    this.maxEast = info.minEast + (info.columns - 1) * info.spacing;
    this.maxNorth = info.minNorth + (info.rows - 1) * info.spacing;
  }

  static async load(url: string, info: TerrainInfo): Promise<TerrainHeightfield> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Terrain download failed: HTTP ${response.status}`);
    let bytes = new Uint8Array(await response.arrayBuffer());

    // Servers may already have removed the gzip layer via Content-Encoding.
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    }

    const centimetres = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
    const heights = new Float32Array(centimetres.length);
    for (let k = 0; k < centimetres.length; k++) heights[k] = (centimetres[k] as number) / 100;
    return new TerrainHeightfield(info, heights);
  }

  /** Raw grid value, clamped to the grid edges. */
  at(column: number, row: number): number {
    const c = Math.min(Math.max(column, 0), this.info.columns - 1);
    const r = Math.min(Math.max(row, 0), this.info.rows - 1);
    return this.heights[r * this.info.columns + c] as number;
  }

  contains(east: number, north: number): boolean {
    return (
      east >= this.info.minEast &&
      east <= this.maxEast &&
      north >= this.info.minNorth &&
      north <= this.maxNorth
    );
  }

  /**
   * Height at a local east/north position, interpolated across the same two
   * triangles per cell that the terrain mesh uses.
   */
  heightAt(east: number, north: number): number {
    const { minEast, minNorth, spacing, columns, rows } = this.info;
    const fx = (east - minEast) / spacing;
    const fy = (north - minNorth) / spacing;
    const c = Math.min(Math.max(Math.floor(fx), 0), columns - 2);
    const r = Math.min(Math.max(Math.floor(fy), 0), rows - 2);
    const tx = Math.min(Math.max(fx - c, 0), 1);
    const ty = Math.min(Math.max(fy - r, 0), 1);
    const h00 = this.at(c, r);
    const h10 = this.at(c + 1, r);
    const h01 = this.at(c, r + 1);
    const h11 = this.at(c + 1, r + 1);
    return tx >= ty ? h00 + (h10 - h00) * tx + (h11 - h10) * ty : h00 + (h11 - h01) * tx + (h01 - h00) * ty;
  }

  /** Height at a three.js world position (x = east, z = -north). */
  heightAtWorld(x: number, z: number): number {
    return this.heightAt(x, -z);
  }
}
