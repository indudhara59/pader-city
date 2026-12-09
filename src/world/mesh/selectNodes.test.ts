import { describe, expect, it } from 'vitest';
import { parseLayerInfo, thresholdDiameter, type I3SNode } from './i3s';
import { textureSizeFor } from './CityMeshStreamer';
import { selectNodes, type SelectionView } from './selectNodes';

/**
 * A small tree shaped like the NRW mesh:
 *   0 (no mesh, statewide root)
 *   └─ 1 coarse tile, 400 m half size
 *      ├─ 2 fine tile west (100 m)
 *      └─ 3 fine tile east (100 m)
 *   └─ 4 tile 20 km away
 */
const node = (
  index: number,
  center: [number, number],
  half: number,
  lodThreshold: number,
  children: number[] = [],
  mesh = true,
): I3SNode => ({
  index,
  obb: { center: [center[0], center[1], 100], halfSize: [half, half, 20], quaternion: [0, 0, 0, 1] },
  lodThreshold,
  children,
  ...(mesh ? { mesh: { geometry: { resource: index } } } : {}),
});

// Thresholds expressed as screen diameters: tile 1 refines above 400 px.
const area = (diameter: number) => Math.PI * (diameter / 2) ** 2;
const NODES = new Map<number, I3SNode>([
  [0, node(0, [0, 0], 100_000, 0, [1, 4], false)],
  [1, node(1, [0, 0], 400, area(400), [2, 3])],
  [2, node(2, [-100, 0], 100, area(600))],
  [3, node(3, [100, 0], 100, area(600))],
  [4, node(4, [20_000, 0], 400, area(400))],
]);

const view = (east: number, overrides: Partial<SelectionView> = {}): SelectionView => ({
  east,
  north: 0,
  up: 101.7,
  focalPixels: 866,
  detail: 1,
  range: 5000,
  maxFallbackRadius: 2500,
  ...overrides,
});

const lookup = (index: number) => NODES.get(index);
const loadedSet =
  (...indices: number[]) =>
  (index: number) =>
    indices.includes(index);

describe('selectNodes', () => {
  it('shows the coarse tile from far away', () => {
    const result = selectNodes(0, lookup, loadedSet(1), view(4000));
    expect(result.show).toEqual([1]);
    expect(result.request).toEqual([]);
  });

  it('requests the coarse tile first when nothing is loaded', () => {
    const result = selectNodes(0, lookup, loadedSet(), view(4000));
    expect(result.show).toEqual([]);
    expect(result.request.map((r) => r.index)).toEqual([1]);
  });

  it('refines to the fine tiles up close once they are loaded', () => {
    const result = selectNodes(0, lookup, loadedSet(1, 2, 3), view(0));
    expect(result.show.sort()).toEqual([2, 3]);
  });

  it('keeps drawing the coarse tile until all fine tiles are in', () => {
    const result = selectNodes(0, lookup, loadedSet(1, 2), view(0));
    expect(result.show).toEqual([1]);
    expect(result.request.map((r) => r.index)).toEqual([3]);
  });

  it('does not load the coarse tile as a stand-in when the fine tiles are in', () => {
    const result = selectNodes(0, lookup, loadedSet(2, 3), view(0));
    expect(result.show.sort()).toEqual([2, 3]);
    expect(result.request).toEqual([]);
  });

  it('draws what it has when even the coarse tile is missing', () => {
    const result = selectNodes(0, lookup, loadedSet(2), view(0));
    expect(result.show).toEqual([2]);
    expect(result.request.map((r) => r.index)).toEqual([1, 3]);
  });

  it('ignores tiles out of range', () => {
    const result = selectNodes(0, lookup, loadedSet(), view(0));
    expect(result.request.some((r) => r.index === 4)).toBe(false);
  });

  it('loads less detail with a lower detail setting', () => {
    const result = selectNodes(0, lookup, loadedSet(1, 2, 3), view(900, { detail: 0.1 }));
    expect(result.show).toEqual([1]);
  });

  it('treats subtrees with unloaded node pages as not ready', () => {
    const partial = (index: number) => (index === 3 ? undefined : NODES.get(index));
    const result = selectNodes(0, partial, loadedSet(1, 2), view(0));
    expect(result.show).toEqual([1]);
  });

  it('does not use huge tiles as stand-ins', () => {
    const result = selectNodes(0, lookup, loadedSet(1), view(0, { maxFallbackRadius: 100 }));
    expect(result.show).toEqual([]);
    expect(result.request.some((r) => r.index === 1)).toBe(false);
  });

  it('orders requests coarse first, then by distance', () => {
    const result = selectNodes(0, lookup, loadedSet(), view(150));
    expect(result.request.map((r) => r.index)).toEqual([1, 3, 2]);
  });
});

describe('i3s helpers', () => {
  it('turns the squared-screen-size threshold into a diameter', () => {
    expect(thresholdDiameter(node(9, [0, 0], 10, area(250)))).toBeCloseTo(250);
  });

  it('accepts the NRW layer description and rejects other layers', () => {
    const layer = {
      spatialReference: { wkid: 25832, latestWkid: 25832 },
      nodePages: { nodesPerPage: 64, rootIndex: 0, lodSelectionMetricType: 'maxScreenThresholdSQ' },
      textureSetDefinitions: [{ formats: [{ format: 'jpg', name: '0' }] }],
      geometryDefinitions: [{ geometryBuffers: [{}, { compressedAttributes: { encoding: 'draco' } }] }],
    };
    expect(parseLayerInfo(layer)).toMatchObject({ nodesPerPage: 64, rootIndex: 0, textureName: '0' });
    expect(() => parseLayerInfo({ ...layer, spatialReference: { wkid: 4326 } })).toThrow(/EPSG/);
  });
});

describe('textureSizeFor', () => {
  it('matches the texture to the screen size of the tile', () => {
    // A 40 m tile 30 m away covers ~2000 px: capped at the quality limit.
    expect(textureSizeFor(40, 30, 866, 1024)).toBe(1024);
    // 100 m away: ~690 px → 512.
    expect(textureSizeFor(40, 100, 866, 1024)).toBe(512);
    // Far away tiles never go below 256.
    expect(textureSizeFor(40, 2000, 866, 1024)).toBe(256);
    expect(textureSizeFor(40, 0, 866, 512)).toBe(512);
    // Half a texel per pixel: one size smaller.
    expect(textureSizeFor(40, 100, 866, 1024, 0.5)).toBe(256);
  });
});
