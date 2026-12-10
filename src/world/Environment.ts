import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Fog,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CONFIG } from '../config';
import type { GameSystem } from '../core/GameSystem';
import { createRandom } from '../core/random';
import {
  blendWeather,
  daylight,
  skyDirection,
  smoothstep,
  sunPosition,
  WEATHER,
  WEATHER_KINDS,
  type WeatherKind,
  type WeatherState,
} from './atmosphere';

export const TIME = {
  /** Game minutes per real second: a full day takes 24 minutes. */
  minutesPerSecond: 1,
  startHour: 10.5,
  /** Seconds a weather change takes to blend in. */
  weatherBlend: 25,
  /** Real seconds between automatic weather changes (random in this range). */
  autoWeather: [360, 720] as const,
} as const;

const FOG_COLOURS: Record<WeatherKind, Color> = {
  clear: new Color(0xa9b8c6),
  cloudy: new Color(0x9ea5ad),
  rain: new Color(0x7f878f),
  fog: new Color(0xb3b8bc),
};
const NIGHT_FOG = new Color(0x0b111c);
const SUN_LOW = new Color(0xff9a52);
const SUN_HIGH = new Color(0xffe9cc);
const MOON = new Color(0x9bb2ff);
const DAY_SKY_LIGHT = new Color(0xcfe3ff);
const DAY_GROUND_LIGHT = new Color(0x5a5040);
const NIGHT_SKY_LIGHT = new Color(0x3a4f7c);
const NIGHT_GROUND_LIGHT = new Color(0x221d16);

/**
 * Sky, sun, moon, ambient light, fog and the ground beyond the map, driven by
 * a day/night clock and a weather system (clear, cloudy, rain, fog) that
 * blends smoothly between states.
 */
export class Environment implements GameSystem {
  readonly name = 'environment';

  /** Local clock time in hours (0–24). */
  hours: number = TIME.startHour;
  paused = false;

  /** Current blended conditions (read by materials, rain, lights and sound). */
  readonly conditions = {
    daylight: 1,
    /** 1 at night, 0 in daylight. */
    night: 0,
    overcast: 0,
    wetness: 0,
    rain: 0,
    sunElevation: 0,
  };

  private weatherFrom: WeatherKind = 'clear';
  private weatherTo: WeatherKind = 'clear';
  private blend = 1;
  private untilAutoWeather: number;
  private readonly random = createRandom(42);

  private readonly root = new Object3D();
  private readonly sky: Sky;
  private readonly clouds: Mesh<SphereGeometry, MeshBasicMaterial>;
  private readonly stars: Points<BufferGeometry, PointsMaterial>;
  private readonly sun: DirectionalLight;
  private readonly moon: DirectionalLight;
  private readonly hemi: HemisphereLight;
  private readonly fog: Fog;
  private ground: Mesh | undefined;

  private readonly sunDirection = new Vector3();
  private readonly lookAhead = new Vector3();
  private readonly pmrem: PMREMGenerator;
  private readonly bakeScene = new Scene();
  private envTarget: WebGLRenderTarget | undefined;
  private bakedState = { elevation: Infinity, azimuth: Infinity, overcast: Infinity };
  private sinceBake = Infinity;
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    private readonly scene: Scene,
    private readonly renderer: WebGLRenderer,
    private readonly camera: Camera,
  ) {
    this.root.name = 'Environment';
    scene.add(this.root);

    this.sky = new Sky();
    this.sky.scale.setScalar(CONFIG.camera.far * 0.9);
    this.root.add(this.sky);

    this.clouds = new Mesh(
      new SphereGeometry(CONFIG.camera.far * 0.85, 32, 16),
      new MeshBasicMaterial({
        color: 0xa6adb5,
        side: BackSide,
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
    );
    this.root.add(this.clouds);
    this.stars = createStars(CONFIG.camera.far * 0.8);
    this.root.add(this.stars);

    // A copy of sky and clouds is rendered into the environment map so
    // reflections and ambient light always match the visible sky.
    const bakeSky = new Sky();
    bakeSky.scale.setScalar(1000);
    bakeSky.material.uniforms = this.sky.material.uniforms;
    const bakeClouds = new Mesh(new SphereGeometry(900, 24, 12), this.clouds.material);
    this.bakeScene.add(bakeSky, bakeClouds);
    this.pmrem = new PMREMGenerator(renderer);

    this.hemi = new HemisphereLight(0xcfe3ff, 0x5a5040, 0.25);
    this.sun = createSun();
    this.moon = new DirectionalLight(MOON, 0);
    this.root.add(this.hemi, this.sun, this.sun.target, this.moon, this.moon.target);

    this.fog = new Fog(FOG_COLOURS.clear.clone(), CONFIG.world.fogNear, CONFIG.world.fogFar);
    scene.fog = this.fog;

    this.createGround();
    this.disposables.push(
      this.sky.geometry,
      this.sky.material,
      bakeSky.geometry,
      bakeClouds.geometry,
      this.clouds.geometry,
      this.clouds.material,
      this.stars.geometry,
      this.stars.material,
      this.pmrem,
    );
    this.untilAutoWeather = this.nextAutoWeatherDelay();
    this.apply(0);
  }

  get weather(): WeatherKind {
    return this.blend < 0.5 ? this.weatherFrom : this.weatherTo;
  }

  /** Change the weather, blending over a few seconds unless `instant`. */
  setWeather(kind: WeatherKind, instant = false): void {
    if (instant) {
      this.weatherFrom = kind;
      this.weatherTo = kind;
      this.blend = 1;
      this.conditions.wetness = WEATHER[kind].wetness;
    } else if (kind !== this.weatherTo) {
      this.weatherFrom = this.weather;
      this.weatherTo = kind;
      this.blend = 0;
    }
    this.untilAutoWeather = this.nextAutoWeatherDelay();
  }

  nextWeather(): WeatherKind {
    const index = WEATHER_KINDS.indexOf(this.weatherTo);
    const next = WEATHER_KINDS[(index + 1) % WEATHER_KINDS.length] ?? 'clear';
    this.setWeather(next);
    return next;
  }

  /** Jump the clock (wraps around midnight). */
  advanceHours(hours: number): void {
    this.hours = (((this.hours + hours) % 24) + 24) % 24;
    this.sinceBake = Infinity;
  }

  /** Put the surrounding ground plane just below the lowest point of the map. */
  setGroundLevel(y: number): void {
    if (this.ground) this.ground.position.y = y;
  }

  update(dt: number): void {
    if (!this.paused) this.advanceHours((dt * TIME.minutesPerSecond) / 60);

    this.blend = Math.min(1, this.blend + dt / TIME.weatherBlend);
    this.untilAutoWeather -= dt;
    if (this.untilAutoWeather <= 0) {
      const options = WEATHER_KINDS.filter((kind) => kind !== this.weatherTo);
      // Clear and cloudy are more common than rain and fog.
      const weights = options.map((kind) => (kind === 'clear' ? 3 : kind === 'cloudy' ? 2.5 : 1));
      let pick = this.random() * weights.reduce((a, b) => a + b, 0);
      const choice = options.find((_, i) => (pick -= weights[i] as number) <= 0) ?? 'clear';
      this.setWeather(choice);
    }

    this.apply(dt);
    this.followCamera();
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.scene.environment = null;
    this.scene.fog = null;
    this.envTarget?.dispose();
    for (const item of this.disposables) item.dispose();
  }

  private get weatherState(): WeatherState {
    const t = smoothstep(0, 1, this.blend);
    return blendWeather(WEATHER[this.weatherFrom], WEATHER[this.weatherTo], t);
  }

  private apply(dt: number): void {
    const sunPos = sunPosition(this.hours);
    const weather = this.weatherState;
    const day = daylight(sunPos.elevation);
    const night = 1 - day;
    const c = this.conditions;
    c.daylight = day;
    c.night = night;
    c.overcast = weather.overcast;
    c.rain = weather.rain;
    c.sunElevation = sunPos.elevation;
    // Surfaces get wet within a minute of rain and take a few minutes to dry.
    const rate = weather.wetness > c.wetness ? 1 / 40 : 1 / 240;
    c.wetness =
      dt === 0 ? weather.wetness : c.wetness + (weather.wetness - c.wetness) * Math.min(1, rate * dt * 4);

    // Sun and sky.
    const [sx, sy, sz] = skyDirection(sunPos.elevation, sunPos.azimuth);
    this.sunDirection.set(sx, sy, sz);
    const uniforms = this.sky.material.uniforms;
    (uniforms['sunPosition']?.value as Vector3 | undefined)?.copy(this.sunDirection);
    setUniform(uniforms, 'turbidity', weather.turbidity);
    setUniform(uniforms, 'rayleigh', 1.6 * (1 - weather.overcast * 0.6));
    setUniform(uniforms, 'mieCoefficient', 0.004 + weather.overcast * 0.01);
    setUniform(uniforms, 'mieDirectionalG', 0.8);

    const sunUp = smoothstep(-1, 12, sunPos.elevation);
    this.sun.intensity = 3.7 * sunUp * weather.sun;
    this.sun.color.copy(SUN_LOW).lerp(SUN_HIGH, smoothstep(0, 25, sunPos.elevation));

    const [mx, my, mz] = skyDirection(38, (sunPos.azimuth + 180) % 360);
    this.moon.position.set(mx, my, mz).multiplyScalar(400).add(this.moon.target.position);
    this.moon.intensity = 0.55 * night * (1 - weather.overcast * 0.6);

    // At night a dim blue sky light (moon and city glow) keeps streets readable.
    this.hemi.intensity = 0.34 - 0.12 * day;
    this.hemi.color.copy(NIGHT_SKY_LIGHT).lerp(DAY_SKY_LIGHT, day);
    this.hemi.groundColor.copy(NIGHT_GROUND_LIGHT).lerp(DAY_GROUND_LIGHT, day);

    // Overcast sky dome and stars.
    const cloudShade = 0.12 + 0.6 * day;
    this.clouds.material.color.setRGB(cloudShade, cloudShade * 1.03, cloudShade * 1.08);
    this.clouds.material.opacity = weather.overcast * 0.94;
    this.clouds.visible = weather.overcast > 0.01;
    this.stars.material.opacity = night * (1 - weather.overcast);
    this.stars.visible = this.stars.material.opacity > 0.01;

    // Fog follows the weather and gets dark at night.
    this.fog.near = weather.fogNear;
    this.fog.far = weather.fogFar;
    // The haze darkens earlier than the sky itself, or the horizon glows at dusk.
    const fogLight = smoothstep(-6, 18, sunPos.elevation);
    this.fog.color
      .copy(FOG_COLOURS[this.weatherFrom])
      .lerp(FOG_COLOURS[this.weatherTo], smoothstep(0, 1, this.blend))
      .lerp(NIGHT_FOG, 1 - fogLight);

    this.renderer.toneMappingExposure = CONFIG.render.exposure + 0.35 * night;
    this.scene.environmentIntensity = 0.33 * (0.12 + 0.88 * day) * (1 - 0.45 * weather.overcast);

    this.rebakeIfNeeded(sunPos.elevation, sunPos.azimuth, weather.overcast, dt);
  }

  /** Re-render the environment map when the sky has changed noticeably (at most twice a second). */
  private rebakeIfNeeded(elevation: number, azimuth: number, overcast: number, dt: number): void {
    this.sinceBake += dt;
    const baked = this.bakedState;
    const changed =
      Math.abs(elevation - baked.elevation) > 1.5 ||
      Math.abs(azimuth - baked.azimuth) > 3 ||
      Math.abs(overcast - baked.overcast) > 0.05;
    if (!changed || this.sinceBake < 0.5) return;

    const target = this.pmrem.fromScene(this.bakeScene);
    this.envTarget?.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture;
    this.bakedState = { elevation, azimuth, overcast };
    this.sinceBake = 0;
  }

  /** Move the shadow area with the camera so shadows work anywhere in the world. */
  private followCamera(): void {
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
    // Keep the light above the horizon for the shadow camera even at dawn.
    const shadowDirection = this.sunDirection.clone();
    shadowDirection.y = Math.max(shadowDirection.y, 0.08);
    this.sun.position.set(x, 0, z).addScaledVector(shadowDirection.normalize(), 400);
    this.moon.target.position.set(x, 0, z);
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

  private nextAutoWeatherDelay(): number {
    const [min, max] = TIME.autoWeather;
    return min + this.random() * (max - min);
  }
}

function createSun(): DirectionalLight {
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
  return sun;
}

function createStars(radius: number): Points<BufferGeometry, PointsMaterial> {
  const random = createRandom(7);
  const positions: number[] = [];
  for (let k = 0; k < 1800; k++) {
    // Uniform on the upper hemisphere.
    const y = 0.05 + random() * 0.95;
    const angle = random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    positions.push(Math.cos(angle) * r * radius, y * radius, Math.sin(angle) * r * radius);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const material = new PointsMaterial({
    color: 0xffffff,
    size: 1.6,
    sizeAttenuation: false,
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: AdditiveBlending,
  });
  const stars = new Points(geometry, material);
  stars.frustumCulled = false;
  return stars;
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
