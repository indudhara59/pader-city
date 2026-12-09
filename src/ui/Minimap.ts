import type { GameSystem } from '../core/GameSystem';
import type { Input } from '../core/Input';
import type { MapManifest, RoadNetwork } from '../world/mapFormat';

export interface MapMarker {
  /** Local east/north. */
  at: [number, number];
  colour: string;
  label?: string;
  /** Targets are clamped to the minimap edge when off-screen; start points are not. */
  kind: 'target' | 'start';
}

export interface MapView {
  east: number;
  north: number;
  /** Player facing (radians, 0 = north). */
  heading: number;
  /** Camera heading, which the minimap rotates to. */
  cameraHeading: number;
  /** Zoomed out while driving fast. */
  driving: boolean;
  markers: MapMarker[];
}

const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'secondary_link', 'tertiary']);
const MINOR = new Set(['unclassified', 'residential', 'living_street', 'service', 'busway']);
const SIZE = 200;
/** Pixels of the pre-rendered city map per metre. */
const BASE_SCALE = 1;

/**
 * Circular minimap (bottom left) that rotates with the camera, and a full
 * city map (M). Both draw from one canvas of the real road network rendered
 * once at start-up.
 */
export class Minimap implements GameSystem {
  readonly name = 'minimap';
  readonly runWhilePaused = true;
  open = false;

  private readonly base: HTMLCanvasElement;
  private readonly mini: HTMLCanvasElement;
  private readonly full: HTMLCanvasElement;
  private readonly wrapper: HTMLDivElement;
  private sinceDraw = 0;

  constructor(
    parent: HTMLElement,
    private readonly manifest: MapManifest,
    network: RoadNetwork,
    private readonly input: Input,
    private readonly view: () => MapView,
  ) {
    this.base = renderBase(manifest, network);

    this.wrapper = document.createElement('div');
    this.wrapper.className = 'minimap';
    this.mini = document.createElement('canvas');
    const ratio = Math.min(window.devicePixelRatio, 2);
    this.mini.width = SIZE * ratio;
    this.mini.height = SIZE * ratio;
    this.wrapper.appendChild(this.mini);
    parent.appendChild(this.wrapper);

    this.full = document.createElement('canvas');
    this.full.className = 'fullmap';
    this.full.hidden = true;
    parent.appendChild(this.full);
  }

  update(dt: number): void {
    if (this.input.wasPressed('KeyM')) this.toggle();
    this.sinceDraw += dt;
    if (this.sinceDraw < 1 / 30) return; // 30 fps is plenty for a map
    this.sinceDraw = 0;
    const view = this.view();
    if (this.open) this.drawFull(view);
    else this.drawMini(view);
  }

  toggle(): void {
    this.open = !this.open;
    this.full.hidden = !this.open;
    this.wrapper.hidden = this.open;
  }

  dispose(): void {
    this.wrapper.remove();
    this.full.remove();
  }

  private toCanvas(east: number, north: number): [number, number] {
    return [
      (east - this.manifest.bounds.minEast) * BASE_SCALE,
      (this.manifest.bounds.maxNorth - north) * BASE_SCALE,
    ];
  }

  private drawMini(view: MapView): void {
    const ctx = this.mini.getContext('2d');
    if (!ctx) return;
    const ratio = this.mini.width / SIZE;
    const r = SIZE / 2;
    const zoom = view.driving ? 0.55 : 1.0; // px per metre
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#1b241d';
    ctx.fillRect(0, 0, SIZE, SIZE);

    // Map rotated so the camera's view direction points up.
    ctx.translate(r, r);
    ctx.rotate(view.cameraHeading);
    ctx.scale(zoom / BASE_SCALE, zoom / BASE_SCALE);
    const [px, py] = this.toCanvas(view.east, view.north);
    ctx.drawImage(this.base, -px, -py);
    ctx.restore();

    // Markers, rotated with the map; targets stick to the rim when far away.
    for (const marker of view.markers) {
      const dx = (marker.at[0] - view.east) * zoom;
      const dy = -(marker.at[1] - view.north) * zoom;
      const c = Math.cos(view.cameraHeading);
      const s = Math.sin(view.cameraHeading);
      let x = dx * c - dy * s;
      let y = dx * s + dy * c;
      const length = Math.hypot(x, y);
      const edge = r - 10;
      if (length > edge) {
        if (marker.kind === 'start') continue;
        x = (x / length) * edge;
        y = (y / length) * edge;
      }
      dot(ctx, r + x, r + y, marker.kind === 'target' ? 6 : 5, marker.colour);
    }

    // North marker on the rim.
    const nx = r + Math.sin(view.cameraHeading) * (r - 12);
    const ny = r - Math.cos(view.cameraHeading) * (r - 12);
    ctx.fillStyle = '#e8eef5';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);

    arrow(ctx, r, r, view.cameraHeading - view.heading, 9);

    ctx.strokeStyle = 'rgba(232,238,245,0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(r, r, r - 2, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawFull(view: MapView): void {
    const ratio = Math.min(window.devicePixelRatio, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (this.full.width !== width * ratio || this.full.height !== height * ratio) {
      this.full.width = width * ratio;
      this.full.height = height * ratio;
    }
    const ctx = this.full.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = 'rgba(10,16,24,0.92)';
    ctx.fillRect(0, 0, width, height);

    const margin = 60;
    const scale = Math.min((width - margin * 2) / this.base.width, (height - margin * 2) / this.base.height);
    const ox = (width - this.base.width * scale) / 2;
    const oy = (height - this.base.height * scale) / 2;
    ctx.drawImage(this.base, ox, oy, this.base.width * scale, this.base.height * scale);

    const project = (east: number, north: number): [number, number] => {
      const [x, y] = this.toCanvas(east, north);
      return [ox + x * scale, oy + y * scale];
    };
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const marker of view.markers) {
      const [x, y] = project(marker.at[0], marker.at[1]);
      dot(ctx, x, y, 7, marker.colour);
      if (marker.label) {
        ctx.fillStyle = '#e8eef5';
        ctx.fillText(marker.label, x + 11, y);
      }
    }
    const [x, y] = project(view.east, view.north);
    arrow(ctx, x, y, -view.heading, 11);

    ctx.fillStyle = '#e8eef5';
    ctx.font = '800 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.manifest.name, width / 2, 30);
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillStyle = '#9fb0c2';
    ctx.fillText('M  close map', width / 2, height - 26);
  }
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, colour: string): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.stroke();
}

/** Player arrow; `angle` 0 points up, positive turns clockwise. */
function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.7, size * 0.8);
  ctx.lineTo(0, size * 0.4);
  ctx.lineTo(-size * 0.7, size * 0.8);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#111';
  ctx.stroke();
  ctx.restore();
}

/** Draw the whole road network once, north up, BASE_SCALE pixels per metre. */
function renderBase(manifest: MapManifest, network: RoadNetwork): HTMLCanvasElement {
  const { minEast, maxEast, minNorth, maxNorth } = manifest.bounds;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((maxEast - minEast) * BASE_SCALE);
  canvas.height = Math.ceil((maxNorth - minNorth) * BASE_SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#263329';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const pass = (filter: (kind: string) => boolean, colour: string, width: number) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width * BASE_SCALE;
    ctx.beginPath();
    for (const way of network.ways) {
      if (!filter(way.kind)) continue;
      way.nodes.forEach((index, k) => {
        const node = network.nodes[index];
        if (!node) return;
        const x = (node[0] - minEast) * BASE_SCALE;
        const y = (maxNorth - node[1]) * BASE_SCALE;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
    }
    ctx.stroke();
  };
  pass((k) => k === 'footway' || k === 'pedestrian' || k === 'steps', '#566359', 2.5);
  pass((k) => MINOR.has(k), '#8b948d', 6);
  pass((k) => MAJOR.has(k), '#d9c98f', 10);
  return canvas;
}
