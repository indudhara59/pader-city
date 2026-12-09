/**
 * Decoding worker for NRW 3D-mesh tiles: downloads a node's Draco geometry and
 * JPEG texture, decodes both and sends back typed arrays in game axes plus an
 * ImageBitmap, so the main thread only has to upload them to the GPU.
 *
 * Runs as a classic worker because the Draco decoder (from three.js, Apache-2.0)
 * is a classic script loaded with importScripts.
 */
import type { MeshRequest, MeshResponse } from './meshMessages';
import { compactIndices, fitTexture, flipWinding, toGameAxes } from './meshTransform';

interface DracoStatus {
  ok(): boolean;
  error_msg(): string;
}
interface DracoPointer {
  ptr: number;
}
interface DracoMesh extends DracoPointer {
  num_points(): number;
  num_faces(): number;
}
interface DracoAttribute extends DracoPointer {
  num_components(): number;
}
interface DracoDecoder extends DracoPointer {
  DecodeArrayToMesh(data: Int8Array, size: number, mesh: DracoMesh): DracoStatus;
  GetAttributeId(mesh: DracoMesh, type: number): number;
  GetAttribute(mesh: DracoMesh, id: number): DracoAttribute;
  GetAttributeMetadata(mesh: DracoMesh, id: number): DracoPointer;
  GetAttributeDataArrayForAllPoints(
    mesh: DracoMesh,
    attribute: DracoAttribute,
    dataType: number,
    byteLength: number,
    pointer: number,
  ): boolean;
  GetTrianglesUInt32Array(mesh: DracoMesh, byteLength: number, pointer: number): boolean;
}
interface DracoMetadataQuerier extends DracoPointer {
  HasEntry(metadata: DracoPointer, name: string): boolean;
  GetDoubleEntry(metadata: DracoPointer, name: string): number;
}
interface DracoModule {
  Decoder: new () => DracoDecoder;
  Mesh: new () => DracoMesh;
  MetadataQuerier: new () => DracoMetadataQuerier;
  POSITION: number;
  TEX_COORD: number;
  DT_FLOAT32: number;
  HEAPF32: Float32Array;
  HEAPU32: Uint32Array;
  _malloc(bytes: number): number;
  _free(pointer: number): void;
  destroy(object: DracoPointer): void;
}
type DracoFactory = (config: {
  wasmBinary: ArrayBuffer;
  onModuleLoaded?: (module: DracoModule) => void;
}) => unknown;

interface WorkerScope {
  postMessage(message: MeshResponse, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<MeshRequest>) => void) | null;
  importScripts(...urls: string[]): void;
  DracoDecoderModule?: DracoFactory;
}

const scope = self as unknown as WorkerScope;
let dracoPromise: Promise<DracoModule> | undefined;

function loadDraco(baseUrl: string): Promise<DracoModule> {
  dracoPromise ??= (async () => {
    scope.importScripts(`${baseUrl}draco_wasm_wrapper.js`);
    const factory = scope.DracoDecoderModule;
    if (!factory) throw new Error('Draco decoder did not load');
    const response = await fetch(`${baseUrl}draco_decoder.wasm`);
    if (!response.ok) throw new Error(`Draco decoder wasm: HTTP ${response.status}`);
    const wasmBinary = await response.arrayBuffer();
    return new Promise<DracoModule>((resolve) => {
      factory({ wasmBinary, onModuleLoaded: resolve });
    });
  })();
  return dracoPromise;
}

function readFloats(
  draco: DracoModule,
  decoder: DracoDecoder,
  mesh: DracoMesh,
  type: number,
): { values: Float32Array; attributeId: number } | undefined {
  const attributeId = decoder.GetAttributeId(mesh, type);
  if (attributeId < 0) return undefined;
  const attribute = decoder.GetAttribute(mesh, attributeId);
  const count = mesh.num_points() * attribute.num_components();
  const byteLength = count * 4;
  const pointer = draco._malloc(byteLength);
  try {
    decoder.GetAttributeDataArrayForAllPoints(mesh, attribute, draco.DT_FLOAT32, byteLength, pointer);
    return { values: new Float32Array(draco.HEAPF32.buffer, pointer, count).slice(), attributeId };
  } finally {
    draco._free(pointer);
  }
}

function decodeGeometry(draco: DracoModule, data: ArrayBuffer): DecodedGeometry {
  const decoder = new draco.Decoder();
  const mesh = new draco.Mesh();
  const querier = new draco.MetadataQuerier();
  try {
    const bytes = new Int8Array(data);
    const status = decoder.DecodeArrayToMesh(bytes, bytes.byteLength, mesh);
    if (!status.ok() || mesh.ptr === 0) throw new Error(`Draco decoding failed: ${status.error_msg()}`);

    const position = readFloats(draco, decoder, mesh, draco.POSITION);
    if (!position) throw new Error('Mesh tile has no positions');
    const metadata = decoder.GetAttributeMetadata(mesh, position.attributeId);
    const scale = (name: string) =>
      metadata.ptr !== 0 && querier.HasEntry(metadata, name) ? querier.GetDoubleEntry(metadata, name) : 1;
    const positions = toGameAxes(position.values, scale('i3s-scale_x'), scale('i3s-scale_y'));
    const uvs = readFloats(draco, decoder, mesh, draco.TEX_COORD)?.values;

    const indexCount = mesh.num_faces() * 3;
    const byteLength = indexCount * 4;
    const pointer = draco._malloc(byteLength);
    let indices: Uint16Array | Uint32Array;
    try {
      decoder.GetTrianglesUInt32Array(mesh, byteLength, pointer);
      indices = compactIndices(new Uint32Array(draco.HEAPU32.buffer, pointer, indexCount), mesh.num_points());
      if (indices instanceof Uint32Array) indices = indices.slice();
    } finally {
      draco._free(pointer);
    }
    flipWinding(indices);
    return uvs ? { positions, uvs, indices } : { positions, indices };
  } finally {
    draco.destroy(querier);
    draco.destroy(mesh);
    draco.destroy(decoder);
  }
}

interface DecodedGeometry {
  positions: Float32Array;
  uvs?: Float32Array;
  indices: Uint16Array | Uint32Array;
}

async function loadTexture(url: string, maxSize: number): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Texture: HTTP ${response.status}`);
  const blob = await response.blob();
  const full = await createImageBitmap(blob);
  const size = fitTexture(full.width, full.height, maxSize);
  if (size.width === full.width && size.height === full.height) return full;
  const scaled = await createImageBitmap(full, {
    resizeWidth: size.width,
    resizeHeight: size.height,
    resizeQuality: 'medium',
  });
  full.close();
  return scaled;
}

async function handle(request: MeshRequest): Promise<void> {
  const [draco, geometryData, texture] = await Promise.all([
    loadDraco(request.dracoUrl),
    fetch(request.geometryUrl).then((response) => {
      if (!response.ok) throw new Error(`Geometry: HTTP ${response.status}`);
      return response.arrayBuffer();
    }),
    request.textureUrl ? loadTexture(request.textureUrl, request.maxTextureSize) : Promise.resolve(undefined),
  ]);
  const geometry = decodeGeometry(draco, geometryData);
  const transfer: Transferable[] = [geometry.positions.buffer, geometry.indices.buffer];
  if (geometry.uvs) transfer.push(geometry.uvs.buffer);
  if (texture) transfer.push(texture);
  const response: MeshResponse = { id: request.id, ok: true, ...geometry, ...(texture ? { texture } : {}) };
  scope.postMessage(response, transfer);
}

scope.onmessage = (event) => {
  const request = event.data;
  handle(request).catch((error: unknown) => {
    scope.postMessage(
      { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) },
      [],
    );
  });
};
