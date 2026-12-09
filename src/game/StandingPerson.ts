import { AnimationMixer, Mesh, type Object3D, type Scene } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/** A person waiting in one place (e.g. a taxi passenger), playing the idle animation. */
export class StandingPerson {
  readonly root: Object3D;
  private readonly mixer: AnimationMixer;

  constructor(
    private readonly scene: Scene,
    character: GLTF,
  ) {
    this.root = cloneSkinned(character.scene);
    this.root.traverse((object) => {
      if (object instanceof Mesh) {
        object.castShadow = true;
        object.frustumCulled = false;
      }
    });
    this.mixer = new AnimationMixer(this.root);
    const idle = character.animations.find((clip) => clip.name === 'Idle');
    if (idle) this.mixer.clipAction(idle).play();
    scene.add(this.root);
  }

  /** Stand at local east/north on the ground, facing `heading` (0 = north). */
  place(east: number, north: number, up: number, heading: number): void {
    this.root.position.set(east, up, -north);
    this.root.rotation.y = heading;
    this.root.visible = true;
  }

  update(dt: number): void {
    if (this.root.visible) this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.scene.remove(this.root);
  }
}
