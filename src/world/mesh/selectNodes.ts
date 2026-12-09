import { boundingRadius, distanceToNode, thresholdDiameter, type I3SNode } from './i3s';

export interface SelectionView {
  /** Viewer position in EPSG:25832 metres and DHHN2016 height. */
  east: number;
  north: number;
  up: number;
  /** Focal length in screen pixels: viewport height / (2·tan(fov/2)). */
  focalPixels: number;
  /** Multiplier on screen size; below 1 loads less detail. */
  detail: number;
  /** Nodes further away than this (metres) are ignored. */
  range: number;
  /**
   * Nodes with a larger bounding sphere are never drawn as a stand-in while
   * their children load; they are too coarse to help and reach far beyond the view.
   */
  maxFallbackRadius: number;
}

export interface NodeRequest {
  index: number;
  depth: number;
  distance: number;
}

export interface Selection {
  /** Loaded nodes to draw. They never overlap: a node and its descendants are not both listed. */
  show: number[];
  /** Nodes to load, coarse levels first, then nearest first. */
  request: NodeRequest[];
  /** Every in-range node with a mesh that the traversal passed (for cache bookkeeping). */
  visited: number[];
}

interface Visit {
  /** True when this subtree is fully covered by what `show` lists. */
  ready: boolean;
  show: number[];
}

/**
 * Choose which mesh nodes to draw for a viewer. A node is replaced by its
 * children once it covers more of the screen than its LOD threshold. While
 * the children are still loading the node itself keeps being drawn, so the
 * city never shows holes once the coarse levels are in.
 *
 * `lookup` returns undefined for nodes whose node page is not loaded yet;
 * those subtrees count as not ready.
 */
export function selectNodes(
  rootIndex: number,
  lookup: (index: number) => I3SNode | undefined,
  isLoaded: (index: number) => boolean,
  view: SelectionView,
): Selection {
  const request: NodeRequest[] = [];
  const visited: number[] = [];

  const visit = (index: number, depth: number): Visit => {
    const node = lookup(index);
    if (!node) return { ready: false, show: [] };
    const distance = distanceToNode(node, view.east, view.north, view.up);
    if (distance > view.range) return { ready: true, show: [] };

    const hasMesh = node.mesh !== undefined;
    if (hasMesh) visited.push(index);
    const children = node.children ?? [];
    const refine = children.length > 0 && (!hasMesh || wantsChildren(node, distance, view));

    if (!refine) {
      if (!hasMesh) return { ready: true, show: [] };
      if (isLoaded(index)) return { ready: true, show: [index] };
      request.push({ index, depth, distance });
      return { ready: false, show: [] };
    }

    const canStandIn = hasMesh && boundingRadius(node) <= view.maxFallbackRadius;
    let ready = true;
    const show: number[] = [];
    for (const child of children) {
      const result = visit(child, depth + 1);
      if (!result.ready) ready = false;
      show.push(...result.show);
    }
    if (ready) return { ready, show };
    if (!canStandIn) return { ready: false, show };
    if (isLoaded(index)) return { ready: true, show: [index] };
    // Only worth loading as a stand-in while its finer tiles are missing.
    request.push({ index, depth, distance });
    return { ready: false, show };
  };

  const { show } = visit(rootIndex, 0);
  request.sort((a, b) => a.depth - b.depth || a.distance - b.distance);
  return { show, request, visited };
}

function wantsChildren(node: I3SNode, distance: number, view: SelectionView): boolean {
  const threshold = thresholdDiameter(node);
  if (threshold <= 0) return true;
  const diameter = (2 * boundingRadius(node) * view.focalPixels) / Math.max(distance, 0.01);
  return diameter * view.detail > threshold;
}
