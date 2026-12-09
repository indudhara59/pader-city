import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../..');

/**
 * The playable area. The origin sits next to Paderborn Cathedral; the bounds
 * reach the Hauptbahnhof in the west, the university in the south-east and
 * the Paderquellgebiet in the north.
 */
export const AREA = {
  name: 'Paderborn – Innenstadt',
  origin: { easting: 483_100, northing: 5_729_770 },
  /** Local metres relative to the origin. Multiples of chunkSize. */
  bounds: { minEast: -1250, maxEast: 1250, minNorth: -1500, maxNorth: 500 },
  chunkSize: 250,
} as const;

export const TERRAIN = {
  /** Height grid spacing in metres (source data is 1 m). */
  spacing: 2,
} as const;

export const ORTHO = {
  /** Pixels per chunk edge; 1024 px / 250 m ≈ 0.24 m per pixel. */
  size: 1024,
  quality: 80,
} as const;

/** Aerial photos are sampled at this size per chunk (≈0.5 m per pixel) to measure roof colours. */
export const ROOF_SAMPLE_SIZE = 512;

export const SOURCES = {
  lod2: 'https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/',
  dgm1: 'https://www.opengeodata.nrw.de/produkte/geobasis/hm/dgm1_tiff/dgm1_tiff/',
  dopWms: 'https://www.wms.nrw.de/geobasis/wms_nw_dop',
  overpass: ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'],
} as const;

export const ATTRIBUTION = [
  '© OpenStreetMap contributors (ODbL)',
  'Geobasis NRW (Datenlizenz Deutschland – Zero – 2.0)',
];

export const PATHS = {
  raw: path.join(ROOT, 'tools/data/raw'),
  output: path.join(ROOT, 'public/assets/map'),
  /** Versioned so that a changed Overpass query downloads fresh data. */
  osm: path.join(ROOT, 'tools/data/raw/osm-v2.json'),
} as const;

/** 1 km source tiles (in km of easting/northing) that intersect the area. */
export function sourceTiles(): { e: number; n: number }[] {
  const { origin, bounds } = AREA;
  const tiles: { e: number; n: number }[] = [];
  const e0 = Math.floor((origin.easting + bounds.minEast) / 1000);
  const e1 = Math.floor((origin.easting + bounds.maxEast - 0.001) / 1000);
  const n0 = Math.floor((origin.northing + bounds.minNorth) / 1000);
  const n1 = Math.floor((origin.northing + bounds.maxNorth - 0.001) / 1000);
  for (let e = e0; e <= e1; e++) for (let n = n0; n <= n1; n++) tiles.push({ e, n });
  return tiles;
}

/** Chunk grid indices covering the area. */
export function chunkIndices(): { i: number; j: number }[] {
  const { bounds, chunkSize } = AREA;
  const result: { i: number; j: number }[] = [];
  for (let j = bounds.minNorth / chunkSize; j < bounds.maxNorth / chunkSize; j++) {
    for (let i = bounds.minEast / chunkSize; i < bounds.maxEast / chunkSize; i++) result.push({ i, j });
  }
  return result;
}
