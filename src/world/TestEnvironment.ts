import {
  BoxGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  InstancedMesh,
  MathUtils,
  Matrix4,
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

/** Placeholder city layout; replaced by real Paderborn data in Stage 1. */
const CITY = {
  halfExtent: 420,
  blockSize: 64,
  roadWidth: 14,
  sidewalkHeight: 0.15,
  seed: 1036, // Paderborn received city rights around 1036.
} as const;

/**
 * Stage 0 test world: physically based sky, sun with shadows, image-based
 * ambient light, a ground plane and a procedural block city to check scale,
 * lighting and performance before real map data is imported.
 */
export class TestEnvironment implements GameSystem {
  readonly name = 'test-environment';

  private readonly root = new Object3D();
  private readonly sun: DirectionalLight;
  private readonly sunDirection = new Vector3();
  private readonly lookAhead = new Vector3();
  private readonly disposables: { dispose(): void }[] = [];
  private envMap: Texture | undefined;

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
    this.createBlockCity();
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

    this.scene.fog = new Fog(new Color(0xa9b8c6), 300, CONFIG.camera.far * 0.6);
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

    const grassTexture = makeGridTexture('#5d7347', '#53683f', this.renderer);
    grassTexture.repeat.set(size / tileMetres, size / tileMetres);
    const ground = new Mesh(
      new PlaneGeometry(size, size),
      new MeshStandardMaterial({ map: grassTexture, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.root.add(ground);

    const citySize = CITY.halfExtent * 2;
    const asphaltTexture = makeGridTexture('#3b3d40', '#34363a', this.renderer);
    asphaltTexture.repeat.set(citySize / tileMetres, citySize / tileMetres);
    const asphalt = new Mesh(
      new PlaneGeometry(citySize, citySize),
      new MeshStandardMaterial({ map: asphaltTexture, roughness: 0.85 }),
    );
    asphalt.rotation.x = -Math.PI / 2;
    asphalt.position.y = 0.02;
    asphalt.receiveShadow = true;
    this.root.add(asphalt);

    this.disposables.push(
      ground.geometry,
      ground.material,
      grassTexture,
      asphalt.geometry,
      asphalt.material,
      asphaltTexture,
    );
  }

  /**
   * Low-rise blocks (Paderborn's centre is mostly 3–6 storeys) plus one tall
   * landmark at the origin to give a sense of scale. Instancing keeps this to
   * two draw calls regardless of building count.
   */
  private createBlockCity(): void {
    const random = createRandom(CITY.seed);
    const unitBox = new BoxGeometry(1, 1, 1);
    unitBox.translate(0, 0.5, 0); // pivot at the base so scale.y = height

    const plots: { x: number; z: number; w: number; d: number; h: number }[] = [];
    const sidewalks: { x: number; z: number; size: number }[] = [];

    const step = CITY.blockSize + CITY.roadWidth;
    const blocksPerSide = Math.floor((CITY.halfExtent * 2) / step);
    const start = -((blocksPerSide - 1) * step) / 2;

    for (let i = 0; i < blocksPerSide; i++) {
      for (let j = 0; j < blocksPerSide; j++) {
        const cx = start + i * step;
        const cz = start + j * step;
        sidewalks.push({ x: cx, z: cz, size: CITY.blockSize });

        // Keep a plaza free around the landmark.
        if (Math.hypot(cx, cz) < step * 0.75) continue;

        const inner = CITY.blockSize - 8;
        const split = random() < 0.5 ? 1 : 2;
        const cell = inner / split;
        for (let a = 0; a < split; a++) {
          for (let b = 0; b < split; b++) {
            if (random() < 0.12) continue; // occasional courtyard / empty lot
            const w = cell * (0.7 + random() * 0.28);
            const d = cell * (0.7 + random() * 0.28);
            const h = 9 + Math.floor(random() * 5) * 3.2;
            plots.push({
              x: cx - inner / 2 + cell * (a + 0.5),
              z: cz - inner / 2 + cell * (b + 0.5),
              w,
              d,
              h,
            });
          }
        }
      }
    }

    // Landmark placeholder roughly the height of the cathedral tower.
    plots.push({ x: 0, z: 0, w: 14, d: 14, h: 93 });

    const matrix = new Matrix4();
    const position = new Vector3();
    const scale = new Vector3();
    const identity = new Object3D().quaternion;
    const colour = new Color();
    const facadePalette = [0xd9cfc1, 0xc9b8a3, 0xe6e1d6, 0xb7a58f, 0xd6c3a5, 0xa9a39a];

    const buildings = new InstancedMesh(
      unitBox,
      new MeshStandardMaterial({ roughness: 0.82, metalness: 0 }),
      plots.length,
    );
    plots.forEach((plot, index) => {
      position.set(plot.x, CITY.sidewalkHeight, plot.z);
      scale.set(plot.w, plot.h, plot.d);
      buildings.setMatrixAt(index, matrix.compose(position, identity, scale));
      const base = facadePalette[Math.floor(random() * facadePalette.length)] ?? 0xd9cfc1;
      buildings.setColorAt(index, colour.setHex(base).offsetHSL(0, 0, (random() - 0.5) * 0.06));
    });
    buildings.castShadow = true;
    buildings.receiveShadow = true;
    buildings.computeBoundingSphere();

    const kerbs = new InstancedMesh(
      unitBox,
      new MeshStandardMaterial({ color: 0x9a9893, roughness: 0.9 }),
      sidewalks.length,
    );
    sidewalks.forEach((walk, index) => {
      position.set(walk.x, 0, walk.z);
      scale.set(walk.size, CITY.sidewalkHeight, walk.size);
      kerbs.setMatrixAt(index, matrix.compose(position, identity, scale));
    });
    kerbs.receiveShadow = true;
    kerbs.computeBoundingSphere();

    this.root.add(kerbs, buildings);
    this.disposables.push(unitBox, buildings.material, kerbs.material, buildings, kerbs);
  }
}

function setUniform(uniforms: Record<string, { value: unknown }>, key: string, value: number): void {
  const uniform = uniforms[key];
  if (uniform) uniform.value = value;
}

/** Procedural tiling texture: a base colour with a subtle 1-tile border grid and noise. */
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
