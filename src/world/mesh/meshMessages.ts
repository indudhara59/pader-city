/** Messages between the game and the mesh decoding workers. */

export interface MeshRequest {
  id: number;
  geometryUrl: string;
  textureUrl?: string;
  /** Textures larger than this (px, longest edge) are scaled down in the worker. */
  maxTextureSize: number;
  /** Absolute URL of the folder with draco_wasm_wrapper.js and draco_decoder.wasm. */
  dracoUrl: string;
}

export interface DecodedMesh {
  /** Game axes (x east, y up, z south) in metres, relative to the node's OBB centre. */
  positions: Float32Array;
  uvs?: Float32Array;
  indices: Uint16Array | Uint32Array;
  texture?: ImageBitmap;
}

export type MeshResponse =
  ({ id: number; ok: true } & DecodedMesh) | { id: number; ok: false; error: string };
