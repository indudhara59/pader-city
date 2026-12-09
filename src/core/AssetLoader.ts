import { LoadingManager } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export interface LoadProgress {
  loaded: number;
  total: number;
  url: string;
}

/**
 * Loads and caches game assets.
 *
 * City chunks will be exported as meshopt-compressed glTF (.glb) files, which
 * are several times smaller than raw meshes, so the decoder is registered up
 * front. Requests for the same URL share one download.
 */
export class AssetLoader {
  readonly manager = new LoadingManager();
  private readonly gltfLoader: GLTFLoader;
  private readonly gltfCache = new Map<string, Promise<GLTF>>();
  private readonly progressListeners = new Set<(progress: LoadProgress) => void>();

  constructor() {
    this.gltfLoader = new GLTFLoader(this.manager);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    this.manager.onProgress = (url, loaded, total) => {
      for (const listener of this.progressListeners) listener({ url, loaded, total });
    };
  }

  loadGLTF(url: string): Promise<GLTF> {
    let pending = this.gltfCache.get(url);
    if (!pending) {
      pending = this.gltfLoader.loadAsync(url);
      // Do not cache failures, so a later retry can succeed.
      pending.catch(() => this.gltfCache.delete(url));
      this.gltfCache.set(url, pending);
    }
    return pending;
  }

  onProgress(listener: (progress: LoadProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  dispose(): void {
    this.gltfCache.clear();
    this.progressListeners.clear();
  }
}
