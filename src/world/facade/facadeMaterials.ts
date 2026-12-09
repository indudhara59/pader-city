import {
  CanvasTexture,
  Color,
  FrontSide,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { createRandom } from '../../core/random';
import type { FacadeMaterial } from '../facadeFormat';

/**
 * Materials for detailed facades. Surface textures are drawn procedurally at
 * start-up (no downloads) in neutral tones; each building's own colour comes
 * from vertex colours. Wall UVs are in metres, so `repeat` = 1 / tile size.
 */
export class FacadeMaterials {
  readonly walls: Record<FacadeMaterial, MeshStandardMaterial>;
  readonly glass: MeshStandardMaterial;
  readonly trim: MeshStandardMaterial;
  private readonly textures: Texture[] = [];
  private readonly uniforms = { uNight: { value: 0 } };

  constructor(renderer: WebGLRenderer) {
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const texture = (canvas: HTMLCanvasElement, metresX: number, metresY: number): Texture => {
      const t = new CanvasTexture(canvas);
      t.wrapS = RepeatWrapping;
      t.wrapT = RepeatWrapping;
      t.repeat.set(1 / metresX, 1 / metresY);
      t.anisotropy = anisotropy;
      t.colorSpace = SRGBColorSpace;
      this.textures.push(t);
      return t;
    };
    const wall = (name: FacadeMaterial, map: Texture, roughness: number, metalness = 0) =>
      new MeshStandardMaterial({
        name: `facade-${name}`,
        map,
        roughness,
        metalness,
        vertexColors: true,
        side: FrontSide,
      });

    this.walls = {
      plaster: wall('plaster', texture(drawPlaster(), 2, 2), 0.93),
      brick: wall('brick', texture(drawBrick(), 1.0, 0.5), 0.9),
      sandstone: wall('sandstone', texture(drawAshlar(), 1.2, 0.6), 0.86),
      concrete: wall('concrete', texture(drawConcrete(), 3, 3), 0.82),
      glass: wall('glass', texture(drawSpandrel(), 1.5, 1), 0.25, 0.4),
      metal: wall('metal', texture(drawCladding(), 1, 1), 0.5, 0.55),
    };

    this.trim = new MeshStandardMaterial({ name: 'facade-trim', roughness: 0.78, metalness: 0 });

    this.glass = new MeshStandardMaterial({
      name: 'facade-glass',
      vertexColors: true,
      roughness: 0.08,
      metalness: 0.0,
      envMapIntensity: 1.3,
      emissive: new Color(0xffffff),
    });
    this.glass.onBeforeCompile = (shader) => {
      shader.uniforms['uNight'] = this.uniforms.uNight;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 aWindow;
          attribute vec2 aInfo;
          varying vec4 vWindow;
          varying vec2 vInfo;
          varying vec2 vPane;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWindow = aWindow;
          vInfo = aInfo;
          vPane = uv;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uNight;
          varying vec4 vWindow;
          varying vec2 vInfo;
          varying vec2 vPane;
          float paneFrame;
          float paneLit;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            vec2 p = vPane;
            float w = vWindow.x;
            float h = vWindow.y;
            float mullions = vWindow.z;
            float transom = vWindow.w;
            int kind = int(vInfo.y + 0.5);
            float frameWidth = kind == 1 ? 0.06 : kind == 3 ? 0.05 : 0.075;
            float bar = kind == 3 ? 0.05 : 0.035;
            float edge = min(min(p.x, w - p.x), min(p.y, h - p.y));
            float frame = 1.0 - smoothstep(frameWidth - 0.01, frameWidth, edge);
            if (mullions > 0.5) {
              float cell = w / (mullions + 1.0);
              float k = floor(p.x / cell + 0.5);
              if (k >= 1.0 && k <= mullions) frame = max(frame, 1.0 - smoothstep(bar - 0.01, bar, abs(p.x - k * cell)));
            }
            if (transom > 0.0) frame = max(frame, 1.0 - smoothstep(bar - 0.01, bar, abs(p.y - h * transom)));
            if (kind == 2) {
              // Leaded panes in church windows.
              vec2 lead = abs(fract(p / vec2(0.32, 0.42)) - 0.5);
              frame = max(frame, 0.6 * (1.0 - smoothstep(0.43, 0.47, 0.5 - min(lead.x, lead.y))));
            }
            paneFrame = frame;
            // Glass: dark, slightly blue; a little lighter towards the bottom (interior light).
            vec3 glassColour = kind == 2 ? vec3(0.05, 0.06, 0.09) : vec3(0.025, 0.035, 0.045);
            diffuseColor.rgb = mix(glassColour, diffuseColor.rgb, frame);
            // Lit at night: a share of windows by their seed; shops nearly always.
            float seed = vInfo.x;
            float share = kind == 1 ? 0.9 : kind == 2 ? 0.55 : kind == 3 ? 0.5 : 0.42;
            paneLit = step(seed, share) * (0.55 + 0.9 * fract(seed * 13.7));
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.65, paneFrame);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          {
            int kind = int(vInfo.y + 0.5);
            vec3 warm = kind == 3 ? vec3(0.85, 0.92, 1.0) : kind == 2 ? vec3(1.0, 0.62, 0.3) : vec3(1.0, 0.72, 0.42);
            float gradient = 0.65 + 0.35 * (1.0 - clamp(vPane.y / max(vWindow.y, 0.1), 0.0, 1.0));
            totalEmissiveRadiance = warm * paneLit * (1.0 - paneFrame) * uNight * gradient * 1.6;
          }`,
        );
    };
  }

  /** 0 by day, 1 at night: lights up a share of the windows. */
  setNight(night: number): void {
    this.uniforms.uNight.value = night;
  }

  dispose(): void {
    for (const material of Object.values(this.walls)) material.dispose();
    this.glass.dispose();
    this.trim.dispose();
    for (const texture of this.textures) texture.dispose();
  }
}

function canvas(width: number, height = width): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const ctx = element.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [element, ctx];
}

function noise(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  count: number,
  strength: number,
  seed: number,
): void {
  const random = createRandom(seed);
  for (let k = 0; k < count; k++) {
    const shade = random() - 0.5;
    ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade * strength})` : `rgba(0,0,0,${-shade * strength})`;
    const size = 1 + random() * 2.5;
    ctx.fillRect(random() * width, random() * height, size, size);
  }
}

const grey = (value: number) => `rgb(${value},${value},${value})`;

/** Smooth plaster with faint blotches (2 m tile). */
function drawPlaster(): HTMLCanvasElement {
  const [element, ctx] = canvas(256);
  ctx.fillStyle = grey(236);
  ctx.fillRect(0, 0, 256, 256);
  const random = createRandom(31);
  for (let k = 0; k < 40; k++) {
    ctx.fillStyle = `rgba(0,0,0,${0.015 + random() * 0.02})`;
    ctx.beginPath();
    ctx.arc(random() * 256, random() * 256, 10 + random() * 40, 0, Math.PI * 2);
    ctx.fill();
  }
  noise(ctx, 256, 256, 5000, 0.1, 32);
  return element;
}

/** Stretcher-bond brick, 1.0 × 0.5 m tile (bricks 24 × 7 cm with 1 cm joints). */
function drawBrick(): HTMLCanvasElement {
  const [element, ctx] = canvas(256, 128);
  ctx.fillStyle = grey(215); // mortar
  ctx.fillRect(0, 0, 256, 128);
  const random = createRandom(41);
  const rows = 8;
  const rowHeight = 128 / rows;
  const brickWidth = 256 / 4;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : brickWidth / 2;
    for (let col = -1; col < 4; col++) {
      const shade = 150 + Math.floor(random() * 60);
      ctx.fillStyle = grey(shade);
      ctx.fillRect(col * brickWidth + offset + 1.5, row * rowHeight + 1.5, brickWidth - 3, rowHeight - 3);
    }
  }
  noise(ctx, 256, 128, 3000, 0.12, 42);
  return element;
}

/** Sandstone ashlar blocks, 1.2 × 0.6 m tile. */
function drawAshlar(): HTMLCanvasElement {
  const [element, ctx] = canvas(256, 128);
  ctx.fillStyle = grey(190);
  ctx.fillRect(0, 0, 256, 128);
  const random = createRandom(51);
  const rows = 2;
  const rowHeight = 128 / rows;
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : 64;
    for (let col = -1; col < 3; col++) {
      ctx.fillStyle = grey(210 + Math.floor(random() * 35));
      ctx.fillRect(col * 128 + offset + 1, row * rowHeight + 1, 126, rowHeight - 2);
    }
  }
  noise(ctx, 256, 128, 6000, 0.14, 52);
  return element;
}

/** Precast concrete panels with joints, 3 × 3 m tile. */
function drawConcrete(): HTMLCanvasElement {
  const [element, ctx] = canvas(256);
  ctx.fillStyle = grey(220);
  ctx.fillRect(0, 0, 256, 256);
  noise(ctx, 256, 256, 7000, 0.1, 61);
  ctx.fillStyle = grey(150);
  ctx.fillRect(0, 0, 256, 2);
  ctx.fillRect(0, 0, 2, 256);
  // Rain streaks.
  const random = createRandom(62);
  for (let k = 0; k < 25; k++) {
    ctx.fillStyle = `rgba(0,0,0,${0.02 + random() * 0.03})`;
    ctx.fillRect(random() * 256, 2, 2 + random() * 4, 40 + random() * 180);
  }
  return element;
}

/** Opaque curtain-wall panels between the glass: smooth with a faint joint (1.5 × 1 m tile). */
function drawSpandrel(): HTMLCanvasElement {
  const [element, ctx] = canvas(128);
  ctx.fillStyle = grey(150);
  ctx.fillRect(0, 0, 128, 128);
  noise(ctx, 128, 128, 600, 0.05, 71);
  ctx.fillStyle = grey(120);
  ctx.fillRect(0, 0, 128, 1);
  return element;
}

/** Trapezoidal metal cladding with vertical ribs every 25 cm, 1 m tile. */
function drawCladding(): HTMLCanvasElement {
  const [element, ctx] = canvas(128);
  for (let x = 0; x < 128; x++) {
    const phase = (x % 32) / 32;
    const shade = phase < 0.3 ? 235 : phase < 0.4 ? 175 : phase < 0.9 ? 205 : 165;
    ctx.fillStyle = grey(shade);
    ctx.fillRect(x, 0, 1, 128);
  }
  return element;
}
