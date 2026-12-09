import { parseLayerInfo, type I3SLayerInfo, type I3SNode } from './i3s';

type PageState =
  { status: 'loading' } | { status: 'loaded'; nodes: I3SNode[] } | { status: 'failed'; retryAt: number };

const MAX_CONCURRENT_PAGES = 6;
const RETRY_DELAY_MS = 8000;

/**
 * Node pages of an I3S layer, fetched on demand. `node()` answers from the
 * cache and queues the page if it is missing, so callers can traverse the
 * tree every frame without waiting.
 */
export class I3SNodeSource {
  private readonly pages = new Map<number, PageState>();
  private readonly queue: number[] = [];
  private active = 0;
  private disposed = false;

  private constructor(
    readonly layerUrl: string,
    readonly info: I3SLayerInfo,
    private readonly onPage: () => void,
  ) {}

  /** Read and check the layer description. */
  static async open(layerUrl: string, onPage: () => void = () => undefined): Promise<I3SNodeSource> {
    const response = await fetch(`${layerUrl}?f=json`);
    if (!response.ok) throw new Error(`Mesh layer not available (HTTP ${response.status})`);
    return new I3SNodeSource(layerUrl, parseLayerInfo(await response.json()), onPage);
  }

  get pageCount(): number {
    return this.pages.size;
  }

  node(index: number): I3SNode | undefined {
    const page = Math.floor(index / this.info.nodesPerPage);
    const state = this.pages.get(page);
    if (state?.status === 'loaded') return state.nodes[index - page * this.info.nodesPerPage];
    if (!state || (state.status === 'failed' && performance.now() >= state.retryAt)) this.enqueue(page);
    return undefined;
  }

  geometryUrl(node: I3SNode): string | undefined {
    const resource = node.mesh?.geometry.resource;
    // Buffer 0 is the uncompressed layout, buffer 1 the Draco one.
    return resource === undefined ? undefined : `${this.layerUrl}/nodes/${resource}/geometries/1`;
  }

  textureUrl(node: I3SNode): string | undefined {
    const resource = node.mesh?.material?.resource;
    return resource === undefined
      ? undefined
      : `${this.layerUrl}/nodes/${resource}/textures/${this.info.textureName}`;
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
  }

  private enqueue(page: number): void {
    this.pages.set(page, { status: 'loading' });
    this.queue.push(page);
    this.pump();
  }

  private pump(): void {
    while (this.active < MAX_CONCURRENT_PAGES && this.queue.length > 0) {
      const page = this.queue.shift();
      if (page === undefined) break;
      this.active++;
      void this.fetchPage(page).finally(() => {
        this.active--;
        if (!this.disposed) this.pump();
      });
    }
  }

  private async fetchPage(page: number): Promise<void> {
    try {
      const response = await fetch(`${this.layerUrl}/nodepages/${page}?f=json`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { nodes } = (await response.json()) as { nodes: I3SNode[] };
      this.pages.set(page, { status: 'loaded', nodes });
      if (!this.disposed) this.onPage();
    } catch (error) {
      console.warn(`Mesh node page ${page} failed to load`, error);
      this.pages.set(page, { status: 'failed', retryAt: performance.now() + RETRY_DELAY_MS });
    }
  }
}
