import {
  Vector2,
  CanvasTexture,
  Color,
  DoubleSide,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { createRandom } from '../core/random';
import type { ChunkMaterialName } from './mapFormat';
import { normalCanvas } from './textures/normalMap';

/**
 * Shared materials for all map chunks. Textures are generated procedurally
 * at start-up, so they cost no download, and they are tinted per building by
 * the vertex colours baked into the chunk meshes.
 *
 * Texture repeat sizes must match the UV scales used by the pipeline:
 * facade 3.0 m × 3.2 m (one window bay × one floor), roof 2 m, road 6 m,
 * paving 2 m, water 8 m.
 */
export class CityMaterials {
  readonly byName: Record<ChunkMaterialName, MeshStandardMaterial>;
  private readonly textures: Texture[] = [];

  constructor(renderer: WebGLRenderer) {
    const anisotropy = renderer.capabilities.getMaxAnisotropy();
    const track = (texture: Texture, colour = true): Texture => {
      texture.wrapS = RepeatWrapping;
      texture.wrapT = RepeatWrapping;
      texture.anisotropy = anisotropy;
      if (colour) texture.colorSpace = SRGBColorSpace;
      this.textures.push(texture);
      return texture;
    };

    const facade = drawFacade();
    const roofTiles = drawRoofTiles();
    const sandstone = drawSandstone();
    const slate = drawSlate();
    const paving = drawPaving();
    // Shared with the window shader patch below; changed at runtime by setConditions.
    this.litFraction = { value: 0.45 };
    const overlay = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };

    this.byName = {
      wall: new MeshStandardMaterial({
        name: 'wall',
        map: track(facade.colour),
        roughnessMap: track(facade.roughness, false),
        emissiveMap: track(facade.windows),
        emissive: new Color(0xffc27a),
        emissiveIntensity: 0,
        roughness: 1,
        metalness: 0,
        vertexColors: true,
        side: DoubleSide,
      }),
      roof: new MeshStandardMaterial({
        name: 'roof',
        map: track(roofTiles),
        normalMap: track(new CanvasTexture(normalCanvas(roofTiles.image, 3)), false),
        roughness: 0.75,
        metalness: 0,
        vertexColors: true,
        side: DoubleSide,
      }),
      road: new MeshStandardMaterial({
        name: 'road',
        map: track(drawAsphalt()),
        roughness: 0.92,
        metalness: 0,
        ...overlay,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      paving: new MeshStandardMaterial({
        name: 'paving',
        map: track(paving),
        normalMap: track(new CanvasTexture(normalCanvas(paving.image, 2)), false),
        roughness: 0.88,
        metalness: 0,
        ...overlay,
      }),
      water: new MeshStandardMaterial({
        name: 'water',
        color: new Color(0x2f5252),
        normalMap: track(drawRipples(), false),
        normalScale: new Vector2(0.16, 0.16),
        roughness: 0.05,
        metalness: 0.1,
        ...overlay,
      }),
      marking: new MeshStandardMaterial({
        name: 'marking',
        color: new Color(0xe9e9e4),
        roughness: 0.7,
        metalness: 0,
        ...overlay,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
      stone: new MeshStandardMaterial({
        name: 'stone',
        map: track(sandstone),
        normalMap: track(new CanvasTexture(normalCanvas(sandstone.image, 2)), false),
        roughness: 0.9,
        metalness: 0,
        vertexColors: true,
        side: DoubleSide,
      }),
      wallplain: new MeshStandardMaterial({
        name: 'wallplain',
        map: track(drawPlaster()),
        roughness: 0.95,
        metalness: 0,
        vertexColors: true,
        side: DoubleSide,
      }),
      slate: new MeshStandardMaterial({
        name: 'slate',
        map: track(slate),
        normalMap: track(new CanvasTexture(normalCanvas(slate.image, 2.5)), false),
        roughness: 0.55,
        metalness: 0.05,
        vertexColors: true,
        side: DoubleSide,
      }),
    };
    // Landmark walls use larger bays (6 m) and storeys (9.6 m) than houses: one tall church window per tile.
    this.byName.stone.map?.repeat.set(3 / 6, 3.2 / 9.6);
    this.byName.stone.normalMap?.repeat.set(3 / 6, 3.2 / 9.6);

    // Light only some windows: hash each window cell (one per bay and floor).
    this.byName.wall.onBeforeCompile = (shader) => {
      shader.uniforms['uLitFraction'] = this.litFraction;
      shader.fragmentShader = `uniform float uLitFraction;\n${shader.fragmentShader}`.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float windowHash = fract(sin(dot(floor(vEmissiveMapUv), vec2(12.9898, 78.233))) * 43758.5453);
        totalEmissiveRadiance *= step(windowHash, uLitFraction) * (0.6 + 0.8 * fract(windowHash * 7.13));`,
      );
    };
  }

  /**
   * Adapt to time of day and weather: windows light up at night (a random
   * share of them, different per window), and roads, pavements and roofs get
   * darker and shinier when wet.
   */
  setConditions(night: number, wetness: number): void {
    const { wall, roof, road, paving } = this.byName;
    wall.emissiveIntensity = night * 1.4;
    roof.roughness = lerp(0.75, 0.42, wetness);
    this.byName.slate.roughness = lerp(0.55, 0.3, wetness);
    road.roughness = lerp(0.92, 0.32, wetness);
    road.color.setScalar(lerp(1, 0.5, wetness));
    paving.roughness = lerp(0.88, 0.45, wetness);
    paving.color.setScalar(lerp(1, 0.6, wetness));
  }

  /** Animate water ripples. */
  tick(dt: number): void {
    const ripples = this.byName.water.normalMap;
    if (ripples) {
      ripples.offset.x = (ripples.offset.x + dt * 0.02) % 1;
      ripples.offset.y = (ripples.offset.y + dt * 0.013) % 1;
    }
  }

  /** Material for a chunk mesh part, by the name the pipeline gave it. */
  get(name: string): Material | undefined {
    return (this.byName as Record<string, Material | undefined>)[name];
  }

  private readonly litFraction: { value: number };

  dispose(): void {
    for (const material of Object.values(this.byName)) material.dispose();
    for (const texture of this.textures) texture.dispose();
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement('canvas');
  element.width = size;
  element.height = size;
  const ctx = element.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [element, ctx];
}

function speckle(
  ctx: CanvasRenderingContext2D,
  size: number,
  count: number,
  strength: number,
  seed: number,
): void {
  const random = createRandom(seed);
  for (let k = 0; k < count; k++) {
    const shade = random() - 0.5;
    ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade * strength})` : `rgba(0,0,0,${-shade * strength})`;
    const s = 1 + random() * 2;
    ctx.fillRect(random() * size, random() * size, s, s);
  }
}

/** Plain plaster without windows, for walls the facade generator does not replace. */
function drawPlaster(): CanvasTexture {
  const size = 128;
  const [element, ctx] = canvas(size);
  ctx.fillStyle = '#d9d5cd';
  ctx.fillRect(0, 0, size, size);
  speckle(ctx, size, 900, 0.12, 21);
  return new CanvasTexture(element);
}

/**
 * One window bay (3.0 m wide) by one floor (3.2 m high). The texture is
 * light so the per-building vertex colour sets the plaster tone; the glass
 * stays dark and gets a low roughness so it reflects the sky.
 */
function drawFacade(): { colour: CanvasTexture; roughness: CanvasTexture; windows: CanvasTexture } {
  const size = 256;
  const [colourCanvas, c] = canvas(size);
  const [roughCanvas, r] = canvas(size);
  const [windowCanvas, w] = canvas(size);
  w.fillStyle = '#000';
  w.fillRect(0, 0, size, size);

  // Plaster.
  c.fillStyle = '#d9d5cd';
  c.fillRect(0, 0, size, size);
  speckle(c, size, 3000, 0.12, 7);
  r.fillStyle = 'rgb(0,235,0)'; // roughness is read from the green channel
  r.fillRect(0, 0, size, size);

  // Window: 1.3 m wide, sill at 0.85 m, 1.6 m tall (canvas y runs downwards).
  const px = (metres: number, total: number) => (metres / total) * size;
  const x0 = px(0.85, 3.0);
  const x1 = px(2.15, 3.0);
  const yTop = size - px(0.85 + 1.6, 3.2);
  const yBottom = size - px(0.85, 3.2);

  // Reveal / shadow around the opening.
  c.fillStyle = 'rgba(0,0,0,0.25)';
  c.fillRect(x0 - 3, yTop - 3, x1 - x0 + 6, yBottom - yTop + 6);

  // Frame.
  c.fillStyle = '#e9e7e2';
  c.fillRect(x0, yTop, x1 - x0, yBottom - yTop);

  // Glass with a vertical sky gradient.
  const frame = 5;
  const glass = c.createLinearGradient(0, yTop, 0, yBottom);
  glass.addColorStop(0, '#5b6b78');
  glass.addColorStop(1, '#27313a');
  c.fillStyle = glass;
  c.fillRect(x0 + frame, yTop + frame, x1 - x0 - frame * 2, yBottom - yTop - frame * 2);
  // Mullion and transom.
  c.fillStyle = '#e9e7e2';
  c.fillRect((x0 + x1) / 2 - 2, yTop, 4, yBottom - yTop);
  c.fillRect(x0, yTop + (yBottom - yTop) * 0.3, x1 - x0, 3);

  r.fillStyle = 'rgb(0,40,0)';
  r.fillRect(x0 + frame, yTop + frame, x1 - x0 - frame * 2, yBottom - yTop - frame * 2);

  // Night glow mask: the glass, warmer towards the bottom like a lit room.
  const glow = w.createLinearGradient(0, yTop, 0, yBottom);
  glow.addColorStop(0, '#b08a60');
  glow.addColorStop(1, '#ffffff');
  w.fillStyle = glow;
  w.fillRect(x0 + frame, yTop + frame, x1 - x0 - frame * 2, yBottom - yTop - frame * 2);
  w.fillStyle = '#000';
  w.fillRect((x0 + x1) / 2 - 2, yTop, 4, yBottom - yTop);

  // Sill.
  c.fillStyle = '#c9c5bd';
  c.fillRect(x0 - 6, yBottom, x1 - x0 + 12, 5);
  c.fillStyle = 'rgba(0,0,0,0.18)';
  c.fillRect(x0 - 6, yBottom + 5, x1 - x0 + 12, 3);

  // Faint floor line.
  c.fillStyle = 'rgba(0,0,0,0.06)';
  c.fillRect(0, size - 3, size, 3);

  return {
    colour: new CanvasTexture(colourCanvas),
    roughness: new CanvasTexture(roughCanvas),
    windows: new CanvasTexture(windowCanvas),
  };
}

/** Clay tiles: 8 rows per 2 m with staggered tile edges. Kept light for tinting. */
function drawRoofTiles(): CanvasTexture {
  const size = 256;
  const [element, ctx] = canvas(size);
  const random = createRandom(11);
  ctx.fillStyle = '#d9d6d2';
  ctx.fillRect(0, 0, size, size);
  const rows = 8;
  const cols = 8;
  const h = size / rows;
  const w = size / cols;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : w / 2;
    for (let col = -1; col < cols; col++) {
      const x = col * w + offset;
      const y = row * h;
      const shade = 0.88 + random() * 0.12;
      const v = Math.round(255 * shade);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x + 1, y, w - 2, h - 2);
      // Shadow under each row's overlapping edge.
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(x, y + h - 4, w, 4);
    }
  }
  speckle(ctx, size, 1500, 0.1, 12);
  return new CanvasTexture(element);
}

function drawAsphalt(): CanvasTexture {
  const size = 256;
  const [element, ctx] = canvas(size);
  ctx.fillStyle = '#3a3b3d';
  ctx.fillRect(0, 0, size, size);
  speckle(ctx, size, 9000, 0.22, 21);
  // A few repair patches and cracks.
  const random = createRandom(22);
  for (let k = 0; k < 4; k++) {
    ctx.fillStyle = `rgba(0,0,0,${0.06 + random() * 0.06})`;
    ctx.fillRect(random() * size, random() * size, 30 + random() * 60, 20 + random() * 40);
  }
  ctx.strokeStyle = 'rgba(20,20,20,0.35)';
  ctx.lineWidth = 1;
  for (let k = 0; k < 6; k++) {
    ctx.beginPath();
    let x = random() * size;
    let y = random() * size;
    ctx.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += (random() - 0.5) * 30;
      y += (random() - 0.5) * 30;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return new CanvasTexture(element);
}

/** Concrete paving stones, 8 × 8 per 2 m (25 cm stones). */
function drawPaving(): CanvasTexture {
  const size = 256;
  const [element, ctx] = canvas(size);
  const random = createRandom(31);
  ctx.fillStyle = '#6f6b66';
  ctx.fillRect(0, 0, size, size);
  const n = 8;
  const s = size / n;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const v = 128 + Math.floor(random() * 28);
      ctx.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
      ctx.fillRect(col * s + 1.5, row * s + 1.5, s - 3, s - 3);
    }
  }
  speckle(ctx, size, 3000, 0.12, 32);
  return new CanvasTexture(element);
}

/**
 * Sandstone ashlar for churches and the town hall: block courses with one
 * tall pointed window per 6 m × 9.6 m tile.
 */
function drawSandstone(): CanvasTexture {
  const width = 256;
  const height = 410;
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const ctx = element.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  const random = createRandom(61);
  const course = height / 24; // 0.4 m courses
  for (let row = 0; row < 24; row++) {
    let x = row % 2 === 0 ? 0 : -20;
    while (x < width) {
      const blockWidth = 30 + random() * 26;
      const v = 205 + Math.floor(random() * 30);
      ctx.fillStyle = `rgb(${v},${v - 6},${v - 22})`;
      ctx.fillRect(x + 1, row * course + 1, blockWidth - 2, course - 2);
      x += blockWidth;
    }
  }
  speckle(ctx, width, 4000, 0.14, 62);

  // Pointed (lancet) window, 1.6 m wide, sill at 1.5 m, 6 m tall.
  const px = width / 6;
  const py = height / 9.6;
  const w = 1.6 * px;
  const x0 = width / 2 - w / 2;
  const bottom = height - 1.5 * py;
  const top = height - 7.5 * py;
  ctx.fillStyle = 'rgba(60,45,30,0.35)';
  ctx.beginPath();
  ctx.moveTo(x0 - 5, bottom + 4);
  ctx.lineTo(x0 - 5, top + w * 0.6);
  ctx.quadraticCurveTo(x0 - 5, top - 6, width / 2, top - 8);
  ctx.quadraticCurveTo(x0 + w + 5, top - 6, x0 + w + 5, top + w * 0.6);
  ctx.lineTo(x0 + w + 5, bottom + 4);
  ctx.fill();
  const glass = ctx.createLinearGradient(0, top, 0, bottom);
  glass.addColorStop(0, '#3f4f5e');
  glass.addColorStop(1, '#1f2832');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(x0, bottom);
  ctx.lineTo(x0, top + w * 0.6);
  ctx.quadraticCurveTo(x0, top, width / 2, top - 2);
  ctx.quadraticCurveTo(x0 + w, top, x0 + w, top + w * 0.6);
  ctx.lineTo(x0 + w, bottom);
  ctx.fill();
  // Tracery: a mullion and lead lines.
  ctx.strokeStyle = 'rgba(190,175,150,0.9)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(width / 2, top + 6);
  ctx.lineTo(width / 2, bottom);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(20,20,20,0.5)';
  ctx.lineWidth = 1;
  for (let y = top + 18; y < bottom; y += 12) {
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x0 + w, y);
    ctx.stroke();
  }
  return new CanvasTexture(element);
}

/** Small slate tiles; light so the vertex colour sets the shade. */
function drawSlate(): CanvasTexture {
  const size = 256;
  const [element, ctx] = canvas(size);
  const random = createRandom(71);
  ctx.fillStyle = '#cfd1d4';
  ctx.fillRect(0, 0, size, size);
  const rows = 16;
  const cols = 12;
  const h = size / rows;
  const w = size / cols;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : w / 2;
    for (let col = -1; col < cols; col++) {
      const v = Math.round(255 * (0.82 + random() * 0.18));
      ctx.fillStyle = `rgb(${v},${v},${v + 3})`;
      ctx.fillRect(col * w + offset + 1, row * h, w - 2, h - 1);
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(col * w + offset, row * h + h - 2, w, 2);
    }
  }
  return new CanvasTexture(element);
}

/** Tileable normal map of soft ripples for water surfaces. */
function drawRipples(): CanvasTexture {
  const size = 128;
  const [element, ctx] = canvas(size);
  const image = ctx.createImageData(size, size);
  const height = (x: number, y: number) => {
    const t = (2 * Math.PI) / size;
    return (
      Math.sin(x * t * 3 + Math.sin(y * t * 2) * 1.5) * 0.5 +
      Math.sin(y * t * 5 + Math.cos(x * t * 4)) * 0.3 +
      Math.sin((x + y) * t * 7) * 0.2
    );
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = height(x + 1, y) - height(x - 1, y);
      const dy = height(x, y + 1) - height(x, y - 1);
      const length = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      image.data[i] = Math.round(((-dx / length) * 0.5 + 0.5) * 255);
      image.data[i + 1] = Math.round(((-dy / length) * 0.5 + 0.5) * 255);
      image.data[i + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return new CanvasTexture(element);
}
