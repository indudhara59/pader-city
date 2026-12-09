/**
 * Downloads the open data for the playable area into tools/data/raw.
 * Files that already exist are kept, so the script can be re-run cheaply.
 *
 *   npm run map:fetch
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { AREA, chunkIndices, ORTHO, PATHS, SOURCES, sourceTiles } from './config';
import { areaLatLonBox } from './lib/geo';
import { download, mapLimit } from './lib/http';
import { overpassQuery } from './lib/osm';
import { chunkId } from '../../src/world/mapFormat';

const expectXml = (marker: string) => (body: Buffer) => {
  const head = body.subarray(0, 4096).toString('utf8');
  if (!head.includes(marker)) throw new Error(`unexpected content (missing "${marker}")`);
};

async function fetchBuildings(): Promise<void> {
  const tiles = sourceTiles();
  console.log(`LoD2 building tiles: ${tiles.length}`);
  await mapLimit(tiles, 3, async ({ e, n }) => {
    const name = `LoD2_32_${e}_${n}_1_NW.gml`;
    const body = await download(`${SOURCES.lod2}${name}`, path.join(PATHS.raw, 'lod2', name), {
      validate: expectXml('CityModel'),
    });
    console.log(`  ${name} (${(body.length / 1e6).toFixed(1)} MB)`);
  });
}

async function fetchTerrain(): Promise<void> {
  const listing = (
    await download(SOURCES.dgm1, path.join(PATHS.raw, 'dgm1', 'listing.xml'), { validate: expectXml('<') })
  ).toString('utf8');
  const tiles = sourceTiles();
  console.log(`DGM1 terrain tiles: ${tiles.length}`);
  await mapLimit(tiles, 3, async ({ e, n }) => {
    const pattern = new RegExp(`name="(dgm1_32_${e}_${n}_1_nw(?:_\\d{4})?\\.tif)"`, 'g');
    const names = [...listing.matchAll(pattern)].map((m) => m[1] as string).sort();
    const name = names[names.length - 1];
    if (!name) throw new Error(`No DGM1 tile listed for ${e}/${n}`);
    const body = await download(
      `${SOURCES.dgm1}${name}`,
      path.join(PATHS.raw, 'dgm1', `dgm1_${e}_${n}.tif`),
      {
        validate: (data) => {
          const magic = data.subarray(0, 2).toString('latin1');
          if (magic !== 'II' && magic !== 'MM') throw new Error('not a TIFF file');
        },
      },
    );
    console.log(`  ${name} (${(body.length / 1e6).toFixed(1)} MB)`);
  });
}

async function fetchOrthophotos(): Promise<void> {
  const chunks = chunkIndices();
  console.log(`Aerial photos: ${chunks.length} chunks`);
  const size = AREA.chunkSize;
  let done = 0;
  await mapLimit(chunks, 3, async ({ i, j }) => {
    const minE = AREA.origin.easting + i * size;
    const minN = AREA.origin.northing + j * size;
    const params = new URLSearchParams({
      SERVICE: 'WMS',
      VERSION: '1.3.0',
      REQUEST: 'GetMap',
      LAYERS: 'nw_dop_rgb',
      STYLES: '',
      CRS: 'EPSG:25832',
      BBOX: `${minE},${minN},${minE + size},${minN + size}`,
      WIDTH: String(ORTHO.size),
      HEIGHT: String(ORTHO.size),
      FORMAT: 'image/jpeg',
    });
    await download(
      `${SOURCES.dopWms}?${params.toString()}`,
      path.join(PATHS.raw, 'dop', `${chunkId(i, j)}.jpg`),
      {
        validate: (body, type) => {
          if (!type.startsWith('image/') || body[0] !== 0xff || body[1] !== 0xd8) {
            throw new Error(`WMS returned ${type}: ${body.subarray(0, 200).toString('utf8')}`);
          }
        },
      },
    );
    done++;
    if (done % 10 === 0 || done === chunks.length) console.log(`  ${done}/${chunks.length}`);
  });
}

async function fetchOpenStreetMap(): Promise<void> {
  const file = path.join(PATHS.raw, 'osm.json');
  const query = overpassQuery(areaLatLonBox());
  let lastError: unknown;
  for (const endpoint of SOURCES.overpass) {
    try {
      const body = await download(endpoint, file, {
        init: {
          method: 'POST',
          body: new URLSearchParams({ data: query }),
        },
        validate: (data) => {
          const parsed = JSON.parse(data.toString('utf8')) as { elements?: unknown[] };
          if (!Array.isArray(parsed.elements) || parsed.elements.length === 0) throw new Error('no elements');
        },
        retries: 2,
      });
      console.log(`OpenStreetMap: ${(body.length / 1e6).toFixed(1)} MB from ${endpoint}`);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

await fs.mkdir(PATHS.raw, { recursive: true });
await fetchOpenStreetMap();
await fetchTerrain();
await fetchBuildings();
await fetchOrthophotos();
console.log('Fetch complete.');
