import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CONFIG } from '../config';
import type { GameSystem } from '../core/GameSystem';
import { createRandom } from '../core/random';

/**
 * Sky, sun, ambient light, fog and a large ground plane that extends the
 * landscape beyond the edge of the streamed map.
 */
export class Environment implements GameSystem {
  readonly name = 'environment';

  private readonly root = new Object3D();
  private readonly sun: DirectionalLight;
  private readonly sunDirection = new Vector3();
  private readonly lookAhead = new Vector3();
  private readonly disposables: { dispose(): void }[] = [];
  private envMap: Texture | undefined;
  private ground: Mesh | undefined;

  constructor(
    private readonly scene: Scene,
    private readonly renderer: WebGLRenderer,
    private readonly camera: Camera,
  ) {
    this.root.name = 'TestEnvironment';
    scene.add(this.root);

    this.sunDirection.setFromSphericalCoords(
      1,
      MathUtils.degToRad(90 - CONFIG.world.sunElevation),
      MathUtils.degToRad(CONFIG.world.sunAzimuth),
    );

    this.createSky();
    this.sun = this.createLights();
    this.createGround();
  }

  /** Put the surrounding ground plane just below the lowest point of the map. */
  setGroundLevel(y: number): void {
    if (this.ground) this.ground.position.y = y;
  }

  /** Move the shadow area with the camera so shadows work anywhere in the world. */
  update(): void {
    const { shadowRadius, shadowMapSize } = CONFIG.render;
    // Snap to shadow-map texels; otherwise shadow edges shimmer while moving.
    const texel = (shadowRadius * 2) / shadowMapSize;
    // Centre the shadow area ahead of the camera, where the player is looking.
    this.camera.getWorldDirection(this.lookAhead);
    this.lookAhead.y = 0;
    this.lookAhead
      .normalize()
      .multiplyScalar(shadowRadius * 0.6)
      .add(this.camera.position);
    const x = Math.round(this.lookAhead.x / texel) * texel;
    const z = Math.round(this.lookAhead.z / texel) * texel;

    this.sun.target.position.set(x, 0, z);
    this.sun.position.set(x, 0, z).addScaledVector(this.sunDirection, 400);
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.scene.environment = null;
    this.scene.fog = null;
    this.envMap?.dispose();
    for (const item of this.disposables) item.dispose();
  }

  private createSky(): void {
    const sky = new Sky();
    sky.scale.setScalar(CONFIG.camera.far * 0.9);
    const uniforms = sky.material.uniforms;
    setUniform(uniforms, 'turbidity', 6);
    setUniform(uniforms, 'rayleigh', 1.6);
    setUniform(uniforms, 'mieCoefficient', 0.004);
    setUniform(uniforms, 'mieDirectionalG', 0.8);
    (uniforms['sunPosition']?.value as Vector3 | undefined)?.copy(this.sunDirection);
    this.root.add(sky);
    this.disposables.push(sky.geometry, sky.material);

    // Bake the sky into an environment map so metals, glass and wet surfaces
    // added later reflect a matching sky, and diffuse ambient light is tinted
    // realistically instead of being a flat colour.
    const pmrem = new PMREMGenerator(this.renderer);
    const skyScene = new Scene();
    const skyCopy = new Sky();
    skyCopy.scale.setScalar(1000);
    skyCopy.material.uniforms = sky.material.uniforms;
    skyScene.add(skyCopy);
    this.envMap = pmrem.fromScene(skyScene).texture;
    this.scene.environment = this.envMap;
    // The baked sky is very bright; at full strength it flattens the sun's
    // direct light and washes out shadows.
    this.scene.environmentIntensity = 0.3;
    skyCopy.geometry.dispose();
    pmrem.dispose();

    this.scene.fog = new Fog(new Color(0xa9b8c6), CONFIG.world.fogNear, CONFIG.world.fogFar);
  }

  private createLights(): DirectionalLight {
    const hemi = new HemisphereLight(0xcfe3ff, 0x5a5040, 0.25);
    this.root.add(hemi);

    const sun = new DirectionalLight(0xfff1dc, 3.2);
    sun.castShadow = true;
    const { shadowRadius, shadowMapSize } = CONFIG.render;
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sun.shadow.camera.left = -shadowRadius;
    sun.shadow.camera.right = shadowRadius;
    sun.shadow.camera.top = shadowRadius;
    sun.shadow.camera.bottom = -shadowRadius;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 900;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    this.root.add(sun, sun.target);
    return sun;
  }

  private createGround(): void {
    const size = CONFIG.world.groundSize;
    const tileMetres = 10;
    const texture = makeGridTexture('#5f6f4b', '#5a6a47', this.renderer);
    texture.repeat.set(size / tileMetres, size / tileMetres);
    const ground = new Mesh(
      new PlaneGeometry(size, size),
      new MeshStandardMaterial({ map: texture, roughness: 0.95 }),
    );
    ground.name = 'OuterGround';
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.root.add(ground);
    this.ground = ground;
    this.disposables.push(ground.geometry, ground.material, texture);
  }
}

function setUniform(uniforms: Record<string, { value: unknown }>, key: string, value: number): void {
  const uniform = uniforms[key];
  if (uniform) uniform.value = value;
}

/** Procedural tiling texture: a base colour with noise and a faint tile border. */
function makeGridTexture(base: string, line: string, renderer: WebGLRenderer): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  const random = createRandom(size);
  for (let i = 0; i < 2400; i++) {
    const shade = Math.floor(random() * 40) - 20;
    ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade / 400})` : `rgba(0,0,0,${-shade / 300})`;
    ctx.fillRect(random() * size, random() * size, 2, 2);
  }

  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, size - 2, size - 2);

  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}
