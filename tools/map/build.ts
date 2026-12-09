/**
 * Turns the downloaded raw data into game assets in public/assets/map.
 *
 *   npm run map:build
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { chunkId, MAP_FORMAT_VERSION, type ChunkInfo, type MapManifest } from '../../src/world/mapFormat';
import { AREA, ATTRIBUTION, chunkIndices, ORTHO, PATHS, sourceTiles, TERRAIN } from './config';
import { addBuilding, buildingCentroid, roofOutlines } from './lib/buildings';
import { parseCityGml } from './lib/citygml';
import { DemMosaic } from './lib/dem';
import { insideArea, chunkOf } from './lib/geo';
import { Heightfield } from './lib/heightfield';
import { ChunkGeometry } from './lib/meshBuilder';
import { parseOverpass } from './lib/osm';
import { buildFeatures, isLandmark, pointInPolygon, PolygonIndex } from './lib/features';
import { addPedestrianAreas, addRoadMarkings, addRoads, addWater } from './lib/overlays';
import { writeChunkGlb } from './lib/gltf';
import { buildRoadNetwork } from './lib/roadNetwork';

const started = performance.now();
const log = (message: string): void => {
  console.log(`[${((performance.now() - started) / 1000).toFixed(1)}s] ${message}`);
};

const out = PATHS.output;
const previousManifest = await fs
  .readFile(path.join(out, 'manifest.json'), 'utf8')
  .then((text) => JSON.parse(text) as MapManifest)
  .catch(() => undefined);
await fs.rm(out, { recursive: true, force: true });
await fs.mkdir(path.join(out, 'chunks'), { recursive: true });
await fs.mkdir(path.join(out, 'ortho'), { recursive: true });
await fs.mkdir(path.join(out, 'terrain'), { recursive: true });

// ---------------------------------------------------------------- terrain
log('Loading terrain model');
const dem = new DemMosaic();
for (const { e, n } of sourceTiles()) {
  const file = path.join(PATHS.raw, 'dgm1', `dgm1_${e}_${n}.tif`);
  await dem.addTile(await fs.readFile(file), `dgm1 ${e}/${n}`);
}
const originHeight = Math.round(dem.sample(AREA.origin.easting, AREA.origin.northing) * 100) / 100;
if (!Number.isFinite(originHeight)) throw new Error('Terrain has no height at the origin');
log(`Origin ground height: ${originHeight} m`);

const { bounds } = AREA;
const columns = Math.round((bounds.maxEast - bounds.minEast) / TERRAIN.spacing) + 1;
const rows = Math.round((bounds.maxNorth - bounds.minNorth) / TERRAIN.spacing) + 1;
const terrain = Heightfield.build(bounds.minEast, bounds.minNorth, TERRAIN.spacing, columns, rows, (e, n) => {
  const h = dem.sample(e + AREA.origin.easting, n + AREA.origin.northing);
  return Number.isNaN(h) ? Number.NaN : h - originHeight;
});
const heightsCm = new Int16Array(terrain.heights.length);
terrain.heights.forEach((h, k) => (heightsCm[k] = Math.round(h * 100)));
await fs.writeFile(
  path.join(out, 'terrain', 'heights.bin.gz'),
  gzipSync(Buffer.from(heightsCm.buffer), { level: 9 }),
);
log(
  `Terrain grid ${columns}×${rows}, relative heights ${terrain.min.toFixed(1)} … ${terrain.max.toFixed(1)} m`,
);

// ---------------------------------------------------------------- chunks
const chunkGeometry = new Map<string, ChunkGeometry>();
const chunk = (id: string): ChunkGeometry => {
  let geometry = chunkGeometry.get(id);
  if (!geometry) {
    geometry = new ChunkGeometry();
    chunkGeometry.set(id, geometry);
  }
  return geometry;
};

// ---------------------------------------------------------------- OSM
log('Reading OpenStreetMap data');
const osm = parseOverpass(JSON.parse(await fs.readFile(path.join(PATHS.raw, 'osm.json'), 'utf8')));
const landmarkAreas = osm.areas.filter((area) => isLandmark(area.tags)).flatMap((area) => area.outers);
log(
  `  ${osm.ways.length} ways, ${osm.areas.length} areas, ${osm.points.length} tagged points, ${landmarkAreas.length} landmark outlines`,
);

// ---------------------------------------------------------------- buildings
log('Parsing LoD2 building models');
const buildingMask = new PolygonIndex();
let landmarkCount = 0;
const origin = { easting: AREA.origin.easting, northing: AREA.origin.northing, height: originHeight };
const seen = new Set<string>();
let buildingCount = 0;
for (const { e, n } of sourceTiles()) {
  const file = path.join(PATHS.raw, 'lod2', `LoD2_32_${e}_${n}_1_NW.gml`);
  const buildings = parseCityGml(await fs.readFile(file, 'utf8'));
  let added = 0;
  for (const building of buildings) {
    if (seen.has(building.id)) continue;
    seen.add(building.id);
    const [ce, cn] = buildingCentroid(building, origin);
    if (!insideArea(ce, cn)) continue;
    const { i, j } = chunkOf(ce, cn);
    const landmark = landmarkAreas.some((ring) => pointInPolygon([ce, cn], ring));
    if (landmark) landmarkCount++;
    addBuilding(chunk(chunkId(i, j)), building, origin, landmark ? 'landmark' : 'normal');
    for (const outline of roofOutlines(building, origin)) buildingMask.add(outline);
    added++;
  }
  buildingCount += added;
  log(`  ${path.basename(file)}: ${buildings.length} buildings, ${added} inside the area`);
}

log(`  ${landmarkCount} buildings dressed as landmarks`);

// ---------------------------------------------------------------- OSM overlays
log('Processing OpenStreetMap data');
const roadCount = addRoads(chunk, terrain, osm.ways);
const squareCount = addPedestrianAreas(chunk, terrain, osm.areas);
const waterCount = addWater(chunk, terrain, osm.ways, osm.areas);
log(`  ${roadCount} road/footway ribbons, ${squareCount} pedestrian areas, ${waterCount} water features`);

const markings = addRoadMarkings(
  chunk,
  terrain,
  osm.ways,
  osm.points.filter((p) => p.tags['highway'] === 'crossing'),
);
log(`  ${markings.lines} centre-line dashes, ${markings.zebras} zebra crossings`);

const features = buildFeatures(osm, buildingMask, terrain);
await fs.writeFile(path.join(out, 'features.json'), JSON.stringify(features));
const furnitureCounts = features.furniture.reduce<Record<string, number>>((counts, [kind]) => {
  counts[kind] = (counts[kind] ?? 0) + 1;
  return counts;
}, {});
log(`  ${features.trees.length} trees, furniture ${JSON.stringify(furnitureCounts)}`);

const network = buildRoadNetwork(osm.ways, terrain);
await fs.writeFile(path.join(out, 'roads.json'), JSON.stringify(network));
log(`  road network: ${network.nodes.length} nodes, ${network.ways.length} ways`);

// ---------------------------------------------------------------- write chunks
log('Writing chunks and aerial photos');
const chunks: ChunkInfo[] = [];
let triangles = 0;
for (const { i, j } of chunkIndices()) {
  const id = chunkId(i, j);
  const geometry = chunkGeometry.get(id);

  const orthoName = `ortho/${id}.jpg`;
  const orthoSource = await fs.readFile(path.join(PATHS.raw, 'dop', `${id}.jpg`));
  await sharp(orthoSource)
    .resize(ORTHO.size, ORTHO.size, { fit: 'fill' })
    .jpeg({ quality: ORTHO.quality, mozjpeg: true })
    .toFile(path.join(out, orthoName));

  let meshName: string | null = null;
  if (geometry && !geometry.isEmpty) {
    meshName = `chunks/${id}.glb`;
    await fs.writeFile(path.join(out, meshName), await writeChunkGlb(id, geometry));
    for (const part of geometry.parts.values()) triangles += part.triangleCount;
  }
  chunks.push({ id, i, j, mesh: meshName, ortho: orthoName, buildings: geometry?.buildings ?? 0 });
}

const manifest: MapManifest = {
  version: MAP_FORMAT_VERSION,
  name: AREA.name,
  crs: 'EPSG:25832',
  origin,
  bounds: { ...AREA.bounds },
  chunkSize: AREA.chunkSize,
  terrain: {
    file: 'terrain/heights.bin.gz',
    spacing: TERRAIN.spacing,
    columns,
    rows,
    minEast: bounds.minEast,
    minNorth: bounds.minNorth,
    minHeight: Math.round(terrain.min * 100) / 100,
    maxHeight: Math.round(terrain.max * 100) / 100,
  },
  chunks,
  roads: 'roads.json',
  features: 'features.json',
  attribution: ATTRIBUTION,
  generatedAt: new Date().toISOString(),
};
// Keep the previous timestamp when nothing else changed, so rebuilding the
// same data does not produce a new commit.
if (previousManifest) {
  const same =
    JSON.stringify({ ...previousManifest, generatedAt: '' }) ===
    JSON.stringify({ ...manifest, generatedAt: '' });
  if (same) manifest.generatedAt = previousManifest.generatedAt;
}
await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));

// ---------------------------------------------------------------- summary
let totalBytes = 0;
for (const entry of await fs.readdir(out, { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) totalBytes += (await fs.stat(path.join(entry.parentPath, entry.name))).size;
}
log(
  `Done: ${chunks.length} chunks, ${buildingCount} buildings, ${(triangles / 1e6).toFixed(2)} M triangles, ` +
    `${(totalBytes / 1e6).toFixed(1)} MB written to ${path.relative(process.cwd(), out)}`,
);
