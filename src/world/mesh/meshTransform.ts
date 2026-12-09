/**
 * Convert decoded I3S positions (east, north, up offsets with east/north
 * divided by the `i3s-scale_x/y` metadata) to the game's axes in place:
 * x = east, y = up, z = −north.
 */
export function toGameAxes(positions: Float32Array, scaleX: number, scaleY: number): Float32Array {
  for (let i = 0; i < positions.length; i += 3) {
    const east = (positions[i] ?? 0) * scaleX;
    const north = (positions[i + 1] ?? 0) * scaleY;
    const up = positions[i + 2] ?? 0;
    positions[i] = east;
    positions[i + 1] = up;
    positions[i + 2] = -north;
  }
  return positions;
}

/**
 * Flipping one axis (north → −z) mirrors the mesh, which reverses triangle
 * winding; swap two corners of every triangle so front faces stay in front.
 */
export function flipWinding(indices: Uint16Array | Uint32Array): void {
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const b = indices[i + 1] ?? 0;
    indices[i + 1] = indices[i + 2] ?? 0;
    indices[i + 2] = b;
  }
}

/** Use 16-bit indices when the vertex count allows it (half the memory). */
export function compactIndices(indices: Uint32Array, vertexCount: number): Uint16Array | Uint32Array {
  return vertexCount <= 0xffff ? Uint16Array.from(indices) : indices;
}

/** Size that fits within `max` px on the longest edge, keeping the aspect ratio. */
export function fitTexture(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
