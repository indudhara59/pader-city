import { BufferAttribute, BufferGeometry } from 'three';
import type { TerrainHeightfield } from './TerrainHeightfield';

/**
 * Build the ground mesh for one chunk from the shared heightfield.
 *
 * Vertices sit exactly on grid points, cells are split along the same
 * diagonal the pipeline uses for draping, and normals are computed from the
 * global grid so lighting is seamless across chunk borders. UVs map the
 * chunk's aerial photo 1:1.
 */
export function buildTerrainGeometry(
  field: TerrainHeightfield,
  i: number,
  j: number,
  chunkSize: number,
): BufferGeometry {
  const { minEast, minNorth, spacing } = field.info;
  const cells = Math.round(chunkSize / spacing);
  const size = cells + 1;
  const c0 = Math.round((i * chunkSize - minEast) / spacing);
  const r0 = Math.round((j * chunkSize - minNorth) / spacing);

  const positions = new Float32Array(size * size * 3);
  const normals = new Float32Array(size * size * 3);
  const uvs = new Float32Array(size * size * 2);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const gc = c0 + c;
      const gr = r0 + r;
      const east = minEast + gc * spacing;
      const north = minNorth + gr * spacing;
      const k = r * size + c;

      positions[k * 3] = east;
      positions[k * 3 + 1] = field.at(gc, gr);
      positions[k * 3 + 2] = -north;

      // Central differences; d/dnorth flips sign in world z.
      const dhdE = (field.at(gc + 1, gr) - field.at(gc - 1, gr)) / (2 * spacing);
      const dhdN = (field.at(gc, gr + 1) - field.at(gc, gr - 1)) / (2 * spacing);
      const nx = -dhdE;
      const ny = 1;
      const nz = dhdN;
      const length = Math.hypot(nx, ny, nz);
      normals[k * 3] = nx / length;
      normals[k * 3 + 1] = ny / length;
      normals[k * 3 + 2] = nz / length;

      uvs[k * 2] = c / cells;
      uvs[k * 2 + 1] = r / cells;
    }
  }

  const indices = new Uint16Array(cells * cells * 6);
  let t = 0;
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const a = r * size + c; // south-west
      const b = a + 1; // south-east
      const d = a + size; // north-west
      const e = d + 1; // north-east
      // Diagonal from south-west to north-east, counter-clockwise from above.
      indices[t++] = a;
      indices[t++] = b;
      indices[t++] = e;
      indices[t++] = a;
      indices[t++] = e;
      indices[t++] = d;
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
