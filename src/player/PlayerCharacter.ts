import {
  AnimationAction,
  AnimationMixer,
  AnimationUtils,
  Group,
  LoopRepeat,
  MathUtils,
  Mesh,
  type AnimationClip,
  type Material,
  type Object3D,
} from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { PLAYER } from './playerConfig';

export interface LocomotionState {
  /** Horizontal speed in m/s. */
  speed: number;
  grounded: boolean;
}

/**
 * The visible player model and its animation blending.
 *
 * Idle, walk and run clips are blended by ground speed and their playback
 * rate is matched to the speed so the feet do not slide. While airborne a
 * mid-stride pose taken from the run clip is shown.
 */
export class PlayerCharacter {
  readonly root = new Group();
  private readonly mixer: AnimationMixer;
  private readonly idle: AnimationAction;
  private readonly walk: AnimationAction;
  private readonly run: AnimationAction;
  private readonly air: AnimationAction;
  private airWeight = 0;

  constructor(gltf: GLTF) {
    this.root.name = 'Player';
    const model = gltf.scene;
    // The model faces -Z; the root's yaw then gives the facing direction.
    model.traverse((object: Object3D) => {
      if (object instanceof Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
        // Skinned meshes move outside their bind-pose bounds; skip culling.
        object.frustumCulled = false;
        (object.material as Material).needsUpdate = true;
      }
    });
    this.root.add(model);

    this.mixer = new AnimationMixer(model);
    const clip = (name: string): AnimationClip => {
      const found = gltf.animations.find((c) => c.name === name);
      if (!found) throw new Error(`Player model has no "${name}" animation`);
      return found;
    };
    const runClip = clip('Run');
    // One frame of the run cycle with both legs apart reads as a jump/fall pose.
    const fps = 30;
    const airFrame = Math.round(runClip.duration * fps * 0.3);
    const airClip = AnimationUtils.subclip(runClip, 'Air', airFrame, airFrame + 1, fps);

    this.idle = this.start(clip('Idle'), 1);
    this.walk = this.start(clip('Walk'), 0);
    this.run = this.start(runClip, 0);
    this.air = this.start(airClip, 0);
  }

  update(dt: number, state: LocomotionState): void {
    const { walkClipSpeed, runClipSpeed, walkSpeed, runSpeed } = PLAYER;
    const speed = state.speed;

    // Ground blend: idle → walk → run.
    const moving = MathUtils.smoothstep(speed, 0.05, walkSpeed * 0.6);
    const running = MathUtils.clamp((speed - walkSpeed) / (runSpeed - walkSpeed), 0, 1);

    const targetAir = state.grounded ? 0 : 1;
    this.airWeight += (targetAir - this.airWeight) * (1 - Math.exp(-12 * dt));
    const ground = 1 - this.airWeight;

    this.idle.setEffectiveWeight(ground * (1 - moving));
    this.walk.setEffectiveWeight(ground * moving * (1 - running));
    this.run.setEffectiveWeight(ground * moving * running);
    this.air.setEffectiveWeight(this.airWeight);

    this.walk.setEffectiveTimeScale(MathUtils.clamp(speed / walkClipSpeed, 0.6, 1.6));
    this.run.setEffectiveTimeScale(MathUtils.clamp(speed / runClipSpeed, 0.7, 1.7));

    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.root.removeFromParent();
  }

  private start(clip: AnimationClip, weight: number): AnimationAction {
    const action = this.mixer.clipAction(clip);
    action.setLoop(LoopRepeat, Infinity);
    action.enabled = true;
    action.setEffectiveWeight(weight);
    action.play();
    return action;
  }
}
