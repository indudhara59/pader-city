/** Messages between the game and the facade worker. */

export interface FacadeRequest {
  id: number;
  /** Absolute URL of the chunk's facade JSON. */
  url: string;
}

export interface SurfaceBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface GlassBuffers extends SurfaceBuffers {
  window: Float32Array;
  info: Float32Array;
}

export interface BoxBuffers {
  matrices: Float32Array;
  colors: Float32Array;
}

export interface FacadeBuffers {
  walls: Partial<Record<string, SurfaceBuffers>>;
  glass: GlassBuffers;
  majorBoxes: BoxBuffers;
  minorBoxes: BoxBuffers;
  openings: number;
}

export type FacadeResponse =
  ({ id: number; ok: true } & FacadeBuffers) | { id: number; ok: false; error: string };
