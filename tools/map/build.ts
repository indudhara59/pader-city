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
import {
  AREA,
  ATTRIBUTION,
  chunkIndices,
  ORTHO,
  PATHS,
  ROOF_SAMPLE_SIZE,
  sourceTiles,
  TERRAIN,
} from './config';
import type { ChunkFacades, FacadeBuilding } from '../../src/world/facadeFormat';
import {
  analyseBuilding,
  footprintOf,
  FootprintIndex,
  heightsOf,
  OsmBuildings,
  StreetIndex,
  type Point,
} from './lib/buildingAnalysis';
import { addBuilding, buildingCentroid, roofOutlines } from './lib/buildings';
import { parseCityGml, type CityBuilding } from './lib/citygml';
import { applyGains, greyWorldGains, measureColour, OrthoMosaic } from './lib/roofColour';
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
await fs.mkdir(path.join(out, 'facades'), { recursive: true });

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
const osm = parseOverpass(JSON.parse(await fs.readFile(PATHS.osm, 'utf8')));
const landmarkAreas = osm.areas.filter((area) => isLandmark(area.tags)).flatMap((area) => area.outers);
log(
  `  ${osm.ways.length} ways, ${osm.areas.length} areas, ${osm.points.length} tagged points, ${landmarkAreas.length} landmark outlines`,
);

// ---------------------------------------------------------------- buildings
log('Parsing LoD2 building models');
const buildingMask = new PolygonIndex();
const origin = { easting: AREA.origin.easting, northing: AREA.origin.northing, height: originHeight };
const seen = new Set<string>();
interface BuildingEntry {
  building: CityBuilding;
  chunkId: string;
  footprint: Point[][];
  heights: { groundUp: number; eaveUp: number; topUp: number };
  landmark: boolean;
}
const entries: BuildingEntry[] = [];
const footprints = new FootprintIndex();
for (const { e, n } of sourceTiles()) {
  const file = path.join(PATHS.raw, 'lod2', `LoD2_32_${e}_${n}_1_NW.gml`);
  const buildings = parseCityGml(await fs.readFile(file, 'utf8'));
  let added = 0;
  for (const building of buildings) {
    if (seen.has(building.id)) continue;
    seen.add(building.id);
    const [ce, cn] = buildingCentroid(building, origin);
    // Neighbours just outside the area still matter for which walls are hidden.
    if (!insideArea(ce, cn, 60)) continue;
    const footprint = footprintOf(building, origin);
    const heights = heightsOf(building, origin);
    const owner = entries.length;
    for (const polygon of footprint) footprints.add(owner, polygon, heights.eaveUp);
    if (!insideArea(ce, cn)) {
      entries.push({ building, chunkId: '', footprint, heights, landmark: false });
      continue;
    }
    const { i, j } = chunkOf(ce, cn);
    const landmark = landmarkAreas.some((ring) => pointInPolygon([ce, cn], ring));
    entries.push({ building, chunkId: chunkId(i, j), footprint, heights, landmark });
    for (const outline of roofOutlines(building, origin)) buildingMask.add(outline);
    added++;
  }
  log(`  ${path.basename(file)}: ${buildings.length} buildings, ${added} inside the area`);
}

log('Measuring roof colours from aerial photos');
const ortho = new OrthoMosaic(AREA.chunkSize);
for (const { i, j } of chunkIndices()) {
  const id = chunkId(i, j);
  const { data, info } = await sharp(await fs.readFile(path.join(PATHS.raw, 'dop', `${id}.jpg`)))
    .resize(ROOF_SAMPLE_SIZE, ROOF_SAMPLE_SIZE, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  ortho.add(i, j, {
    data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    width: info.width,
    height: info.height,
    minEast: i * AREA.chunkSize,
    minNorth: j * AREA.chunkSize,
    size: AREA.chunkSize,
  });
}

log('Analysing buildings');
const streets = new StreetIndex(osm.ways, osm.areas);
const osmBuildings = new OsmBuildings(osm.areas, osm.points);
const facadesByChunk = new Map<string, FacadeBuilding[]>();
const styleCounts: Record<string, number> = {};
// Measure all roofs first, so the photos' colour cast can be found and removed.
const measured = entries.map((entry) =>
  entry.chunkId
    ? measureColour(roofOutlines(entry.building, origin), (e, n) => ortho.sample(e, n))
    : undefined,
);
const gains = greyWorldGains(measured.filter((c): c is number => c !== undefined));
log(`  aerial photo white balance gains: ${gains.map((g) => g.toFixed(3)).join(', ')}`);
let measuredRoofs = 0;
let streetWalls = 0;
let coveredWalls = 0;
let shopBuildings = 0;
let buildingCount = 0;
entries.forEach((entry, owner) => {
  if (!entry.chunkId) return;
  const raw = measured[owner];
  const roofColour = raw === undefined ? undefined : applyGains(raw, gains);
  if (roofColour !== undefined) measuredRoofs++;
  const { facade, facadePolygons } = analyseBuilding({
    building: entry.building,
    owner,
    origin,
    footprint: entry.footprint,
    heights: entry.heights,
    footprints,
    streets,
    osm: osmBuildings,
    landmark: entry.landmark,
    terrainAt: (e, n) => terrain.sample(e, n),
    ...(roofColour !== undefined ? { roofColour } : {}),
  });
  const landmarkLook = entry.landmark || facade.style === 'church' || facade.style === 'civic';
  addBuilding(
    chunk(entry.chunkId),
    entry.building,
    origin,
    { landmark: landmarkLook, wallColor: facade.wallColor, roofColor: facade.roofColor },
    facadePolygons,
  );
  let list = facadesByChunk.get(entry.chunkId);
  if (!list) facadesByChunk.set(entry.chunkId, (list = []));
  list.push(facade);
  styleCounts[facade.style] = (styleCounts[facade.style] ?? 0) + 1;
  for (const wall of facade.walls) {
    if (wall.street) streetWalls++;
    if (wall.coveredUp !== undefined) coveredWalls++;
  }
  if (facade.shop) shopBuildings++;
  buildingCount++;
});
log(`  ${buildingCount} buildings: ${JSON.stringify(styleCounts)}`);
log(
  `  ${measuredRoofs} roof colours measured, ${streetWalls} street-facing walls, ${coveredWalls} covered walls, ` +
    `${shopBuildings} buildings with shops`,
);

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
  let facadeName: string | null = null;
  const facades = facadesByChunk.get(id);
  if (facades && facades.length > 0) {
    facadeName = `facades/${id}.json`;
    const data: ChunkFacades = { buildings: facades };
    await fs.writeFile(path.join(out, facadeName), JSON.stringify(data));
  }
  chunks.push({
    id,
    i,
    j,
    mesh: meshName,
    ortho: orthoName,
    buildings: geometry?.buildings ?? 0,
    facades: facadeName,
  });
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
