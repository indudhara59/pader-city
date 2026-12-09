/**
 * Builds detailed facade geometry for one map chunk off the main thread:
 * downloads the chunk's facade descriptions and returns typed arrays.
 */
import type { ChunkFacades } from '../facadeFormat';
import { buildChunkFacades, FACADE_MATERIALS, type SurfaceArrays } from './facadeGeometry';
import type { FacadeBuffers, FacadeRequest, FacadeResponse, SurfaceBuffers } from './facadeMessages';

interface WorkerScope {
  postMessage(message: FacadeResponse, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<FacadeRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;

function surface(arrays: SurfaceArrays, transfer: Transferable[]): SurfaceBuffers {
  const buffers: SurfaceBuffers = {
    positions: new Float32Array(arrays.positions),
    normals: new Float32Array(arrays.normals),
    uvs: new Float32Array(arrays.uvs),
    colors: new Float32Array(arrays.colors),
    indices: new Uint32Array(arrays.indices),
  };
  transfer.push(
    buffers.positions.buffer,
    buffers.normals.buffer,
    buffers.uvs.buffer,
    buffers.colors.buffer,
    buffers.indices.buffer,
  );
  return buffers;
}

async function handle(request: FacadeRequest): Promise<void> {
  const response = await fetch(request.url);
  if (!response.ok) throw new Error(`Facades: HTTP ${response.status}`);
  const data = (await response.json()) as ChunkFacades;
  const geometry = buildChunkFacades(data);
  const transfer: Transferable[] = [];
  const walls: FacadeBuffers['walls'] = {};
  for (const material of FACADE_MATERIALS) {
    const arrays = geometry.walls[material];
    if (arrays.indices.length > 0) walls[material] = surface(arrays, transfer);
  }
  const glassSurface = surface(geometry.glass, transfer);
  const glass = {
    ...glassSurface,
    window: new Float32Array(geometry.glass.window),
    info: new Float32Array(geometry.glass.info),
  };
  transfer.push(glass.window.buffer, glass.info.buffer);
  const boxes = (list: { matrices: number[]; colors: number[] }) => {
    const out = { matrices: new Float32Array(list.matrices), colors: new Float32Array(list.colors) };
    transfer.push(out.matrices.buffer, out.colors.buffer);
    return out;
  };
  scope.postMessage(
    {
      id: request.id,
      ok: true,
      walls,
      glass,
      majorBoxes: boxes(geometry.majorBoxes),
      minorBoxes: boxes(geometry.minorBoxes),
      openings: geometry.openings,
    },
    transfer,
  );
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
