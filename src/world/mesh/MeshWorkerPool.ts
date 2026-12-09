import type { DecodedMesh, MeshRequest, MeshResponse } from './meshMessages';

interface Pending {
  resolve(mesh: DecodedMesh): void;
  reject(error: Error): void;
}

/** A few decoding workers; each request goes to the one with the fewest jobs. */
export class MeshWorkerPool {
  private readonly workers: { worker: Worker; jobs: number }[] = [];
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(size: number) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('./meshWorker.ts', import.meta.url), { name: `mesh-decoder-${i}` });
      const slot = { worker, jobs: 0 };
      worker.onmessage = (event: MessageEvent<MeshResponse>) => {
        slot.jobs--;
        this.settle(event.data);
      };
      worker.onerror = (event) => {
        console.warn('Mesh decoder worker error', event.message);
      };
      this.workers.push(slot);
    }
  }

  decode(request: Omit<MeshRequest, 'id'>): Promise<DecodedMesh> {
    const slot = this.workers.reduce((best, candidate) => (candidate.jobs < best.jobs ? candidate : best));
    const id = this.nextId++;
    slot.jobs++;
    return new Promise<DecodedMesh>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      slot.worker.postMessage({ ...request, id } satisfies MeshRequest);
    });
  }

  dispose(): void {
    for (const { worker } of this.workers) worker.terminate();
    this.workers.length = 0;
    for (const pending of this.pending.values()) pending.reject(new Error('Mesh decoder stopped'));
    this.pending.clear();
  }

  private settle(response: MeshResponse): void {
    const pending = this.pending.get(response.id);
    if (!pending) {
      if (response.ok) response.texture?.close();
      return;
    }
    this.pending.delete(response.id);
    if (response.ok) pending.resolve(response);
    else pending.reject(new Error(response.error));
  }
}
