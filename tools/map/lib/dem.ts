import { fromArrayBuffer } from 'geotiff';

interface DemTile {
  /** Coordinates of the centre of pixel (0, 0). */
  originE: number;
  originN: number;
  resolution: number;
  width: number;
  height: number;
  data: Float32Array;
  noData: number | null;
}

/**
 * A mosaic of digital terrain model GeoTIFF tiles that can be sampled at any
 * easting/northing with bilinear interpolation, seamlessly across tile edges.
 */
export class DemMosaic {
  private readonly tiles: DemTile[] = [];

  async addTile(buffer: Buffer, label = 'tile'): Promise<void> {
    const arrayBuffer = new Uint8Array(buffer).buffer;
    const tiff = await fromArrayBuffer(arrayBuffer);
    const image = await tiff.getImage();
    const [originX, originY] = image.getOrigin();
    const [resX, resY] = image.getResolution();
    if (originX === undefined || originY === undefined || resX === undefined || resY === undefined) {
      throw new Error(`${label}: GeoTIFF has no georeferencing`);
    }
    if (Math.abs(Math.abs(resX) - Math.abs(resY)) > 1e-6) throw new Error(`${label}: non-square pixels`);

    // PixelIsPoint rasters give the centre of the first pixel; PixelIsArea the corner.
    const geoKeys = image.getGeoKeys() as Record<string, unknown> | null;
    const pixelIsPoint = geoKeys?.['GTRasterTypeGeoKey'] === 2;
    const half = pixelIsPoint ? 0 : Math.abs(resX) / 2;

    const rasters = await image.readRasters({ interleave: true, samples: [0] });
    const data = rasters instanceof Float32Array ? rasters : Float32Array.from(rasters as ArrayLike<number>);
    const noDataRaw = image.getGDALNoData();

    const tile: DemTile = {
      originE: originX + half,
      originN: originY - half,
      resolution: Math.abs(resX),
      width: image.getWidth(),
      height: image.getHeight(),
      data,
      noData: noDataRaw ?? null,
    };
    this.tiles.push(tile);
    console.log(
      `  ${label}: ${tile.width}×${tile.height} px @ ${tile.resolution} m, ` +
        `first pixel centre ${tile.originE.toFixed(2)} / ${tile.originN.toFixed(2)}` +
        (pixelIsPoint ? ' (PixelIsPoint)' : ''),
    );
  }

  get tileCount(): number {
    return this.tiles.length;
  }

  /** Height of the pixel whose centre is nearest to (e, n), or NaN if outside all tiles / no data. */
  pixel(e: number, n: number): number {
    for (const tile of this.tiles) {
      const col = Math.round((e - tile.originE) / tile.resolution);
      const row = Math.round((tile.originN - n) / tile.resolution);
      if (col < 0 || row < 0 || col >= tile.width || row >= tile.height) continue;
      const value = tile.data[row * tile.width + col] as number;
      if (tile.noData !== null && value === tile.noData) return Number.NaN;
      if (!Number.isFinite(value) || value < -1000) return Number.NaN;
      return value;
    }
    return Number.NaN;
  }

  /** Bilinear sample at (e, n). Missing neighbours fall back to the available ones. */
  sample(e: number, n: number): number {
    const tile = this.tiles[0];
    if (!tile) throw new Error('DemMosaic has no tiles');
    const res = tile.resolution;
    // Pixel centres lie on a global lattice shared by all tiles.
    const fx = (e - tile.originE) / res;
    const fy = (tile.originN - n) / res;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;

    let sum = 0;
    let weight = 0;
    for (const [dx, dy, w] of [
      [0, 0, (1 - tx) * (1 - ty)],
      [1, 0, tx * (1 - ty)],
      [0, 1, (1 - tx) * ty],
      [1, 1, tx * ty],
    ] as const) {
      const value = this.pixel(tile.originE + (x0 + dx) * res, tile.originN - (y0 + dy) * res);
      if (!Number.isNaN(value)) {
        sum += value * w;
        weight += w;
      }
    }
    return weight > 1e-9 ? sum / weight : Number.NaN;
  }
}
