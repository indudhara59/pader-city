/**
 * Types and helpers for the textured 3D mesh of North Rhine-Westphalia
 * ("3D-Mesh NW" by Geobasis NRW, Datenlizenz Deutschland – Zero – 2.0),
 * served as an I3S 1.7 IntegratedMesh scene layer.
 *
 * Facts this code relies on (checked against the live service):
 * - Coordinates are ETRS89 / UTM 32N (EPSG:25832) with DHHN2016 heights,
 *   the same reference as the game's terrain and LoD2 data.
 * - Geometry is Draco compressed. Vertex positions are east/north/up offsets
 *   from the node's OBB centre; east and north are stored divided by the
 *   attribute metadata `i3s-scale_x` / `i3s-scale_y`.
 * - Textures are JPEG, one per node, with the UV origin in the top-left corner.
 * - Level of detail uses `maxScreenThresholdSQ`: the screen area (px²) of the
 *   node's bounding sphere above which its children should be shown.
 */

export const MESH_SERVICE = {
  layerUrl: 'https://www.gis.nrw.de/geobasis/3D_mesh/SceneServer/layers/0',
  /** EPSG code the game's coordinates use. */
  wkid: 25832,
} as const;

export type Vec3 = [number, number, number];

export interface I3SNode {
  index: number;
  obb: { center: Vec3; halfSize: Vec3; quaternion: [number, number, number, number] };
  lodThreshold?: number;
  children?: number[];
  mesh?: {
    geometry: { resource: number; vertexCount?: number };
    material?: { resource: number; texelCountHint?: number };
  };
}

/** The parts of the layer description the loader needs. */
export interface I3SLayerInfo {
  nodesPerPage: number;
  rootIndex: number;
  /** Name of the JPEG texture format (used in the texture URL). */
  textureName: string;
  copyright: string;
}

interface LayerJson {
  layerType?: string;
  spatialReference?: { wkid?: number; latestWkid?: number };
  nodePages?: { nodesPerPage?: number; rootIndex?: number; lodSelectionMetricType?: string };
  textureSetDefinitions?: { formats?: { name: string; format: string }[] }[];
  geometryDefinitions?: { geometryBuffers?: { compressedAttributes?: { encoding?: string } }[] }[];
  copyrightText?: string;
}

/** Check that the layer is the kind of mesh this loader understands. */
export function parseLayerInfo(json: unknown): I3SLayerInfo {
  const layer = json as LayerJson;
  const wkid = layer.spatialReference?.latestWkid ?? layer.spatialReference?.wkid;
  if (wkid !== MESH_SERVICE.wkid)
    throw new Error(`Mesh layer uses EPSG:${String(wkid)}, expected ${MESH_SERVICE.wkid}`);
  const pages = layer.nodePages;
  if (!pages?.nodesPerPage) throw new Error('Mesh layer has no node pages');
  if (pages.lodSelectionMetricType !== 'maxScreenThresholdSQ') {
    throw new Error(`Unsupported LOD metric ${String(pages.lodSelectionMetricType)}`);
  }
  const draco = layer.geometryDefinitions?.[0]?.geometryBuffers?.some(
    (buffer) => buffer.compressedAttributes?.encoding === 'draco',
  );
  if (!draco) throw new Error('Mesh layer has no Draco geometry');
  const jpeg = layer.textureSetDefinitions?.[0]?.formats?.find((format) => format.format === 'jpg');
  if (!jpeg) throw new Error('Mesh layer has no JPEG textures');
  return {
    nodesPerPage: pages.nodesPerPage,
    rootIndex: pages.rootIndex ?? 0,
    textureName: jpeg.name,
    copyright: layer.copyrightText ?? '',
  };
}

/** Radius of the sphere around the node's oriented bounding box. */
export function boundingRadius(node: I3SNode): number {
  const [x, y, z] = node.obb.halfSize;
  return Math.hypot(x, y, z);
}

/** Distance from a point (EPSG:25832 + height) to the node's bounding sphere; 0 inside it. */
export function distanceToNode(node: I3SNode, east: number, north: number, up: number): number {
  const [cx, cy, cz] = node.obb.center;
  return Math.max(0, Math.hypot(cx - east, cy - north, cz - up) - boundingRadius(node));
}

/**
 * Screen diameter (px) at which the node's children should replace it.
 * `maxScreenThresholdSQ` is the projected circle's area, so d = 2·√(A/π).
 */
export function thresholdDiameter(node: I3SNode): number {
  return 2 * Math.sqrt(Math.max(0, node.lodThreshold ?? 0) / Math.PI);
}
