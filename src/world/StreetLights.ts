import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import { HALF_WIDTH } from '../ai/RoadGraph';
import type { GameSystem } from '../core/GameSystem';
import type { RoadNetwork } from './mapFormat';

export const STREET_LIGHTS = {
  /** Distance between lamps along a street (m), alternating sides. */
  spacing: 32,
  /** Lamps closer than this to an existing one are skipped (junctions, parallel ways). */
  minSeparation: 14,
  poleHeight: 6,
  /** Real point lights placed at the lamps nearest the camera. */
  dynamicLights: 6,
  dynamicRange: 120,
  glowRadius: 7,
} as const;

/** Streets and squares that get lamps. */
const LIT = new Set(['secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian']);
const LAMP_COLOUR = new Color(0xffc98a);

interface Lamp {
  east: number;
  north: number;
  up: number;
  /** Direction (unit east/north) from the pole towards the street. */
  toward: [number, number];
}

/**
 * Street lamps along real streets. At night their heads glow, a soft pool
 * of light is drawn on the ground under each one, and the few lamps nearest
 * the camera get real point lights so people and cars are lit as they pass.
 * Everything is instanced: three draw calls for all lamps.
 */
export class StreetLights implements GameSystem {
  readonly name = 'street-lights';
  readonly lamps: Lamp[];
  private readonly root = new Object3D();
  private readonly headMaterial: MeshStandardMaterial;
  private readonly glowMaterial: MeshBasicMaterial;
  private readonly lights: PointLight[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private sinceAssign = Infinity;
  private night = 0;

  constructor(
    private readonly scene: Scene,
    private readonly camera: Camera,
    network: RoadNetwork,
    groundAt: (east: number, north: number) => number,
  ) {
    this.lamps = placeLamps(network, groundAt);
    this.root.name = 'StreetLights';
    scene.add(this.root);

    const count = this.lamps.length;
    const poleGeometry = new CylinderGeometry(0.06, 0.09, STREET_LIGHTS.poleHeight, 6);
    poleGeometry.translate(0, STREET_LIGHTS.poleHeight / 2, 0);
    const armGeometry = new BoxGeometry(0.08, 0.08, 1.1);
    armGeometry.translate(0, STREET_LIGHTS.poleHeight - 0.05, -0.55);
    const headGeometry = new BoxGeometry(0.34, 0.12, 0.6);
    headGeometry.translate(0, STREET_LIGHTS.poleHeight - 0.15, -1.05);
    const glowGeometry = new PlaneGeometry(STREET_LIGHTS.glowRadius * 2, STREET_LIGHTS.glowRadius * 2);
    glowGeometry.rotateX(-Math.PI / 2);
    glowGeometry.translate(0, 0.15, -1.05);

    const metal = new MeshStandardMaterial({ color: 0x3b3f44, roughness: 0.55, metalness: 0.6 });
    this.headMaterial = new MeshStandardMaterial({
      color: 0xdedad2,
      emissive: LAMP_COLOUR,
      emissiveIntensity: 0,
    });
    this.glowMaterial = new MeshBasicMaterial({
      map: glowTexture(),
      color: LAMP_COLOUR,
      transparent: true,
      opacity: 0,
      blending: AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });

    const poles = new InstancedMesh(poleGeometry, metal, count);
    const arms = new InstancedMesh(armGeometry, metal, count);
    const heads = new InstancedMesh(headGeometry, this.headMaterial, count);
    const glows = new InstancedMesh(glowGeometry, this.glowMaterial, count);
    glows.renderOrder = 2;
    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const scale = new Vector3(1, 1, 1);
    const position = new Vector3();
    const up = new Vector3(0, 1, 0);
    this.lamps.forEach((lamp, index) => {
      // Local -Z (the arm) points towards the street.
      rotation.setFromAxisAngle(up, Math.atan2(-lamp.toward[0], lamp.toward[1]));
      position.set(lamp.east, lamp.up, -lamp.north);
      matrix.compose(position, rotation, scale);
      poles.setMatrixAt(index, matrix);
      arms.setMatrixAt(index, matrix);
      heads.setMatrixAt(index, matrix);
      glows.setMatrixAt(index, matrix);
    });
    for (const mesh of [poles, arms, heads, glows]) mesh.computeBoundingSphere();
    poles.castShadow = true;
    this.root.add(poles, arms, heads, glows);

    // A fixed number of lights (intensity 0 by day) so shaders never need recompiling.
    for (let k = 0; k < STREET_LIGHTS.dynamicLights; k++) {
      const light = new PointLight(LAMP_COLOUR, 0, 22, 1.6);
      this.root.add(light);
      this.lights.push(light);
    }

    this.disposables.push(
      poleGeometry,
      armGeometry,
      headGeometry,
      glowGeometry,
      metal,
      this.headMaterial,
      this.glowMaterial,
    );
    this.disposables.push(this.glowMaterial.map as CanvasTexture);
  }

  /** 0 by day, 1 at night: lamps switch on at dusk. */
  setNight(night: number): void {
    this.night = Math.min(Math.max((night - 0.25) / 0.5, 0), 1);
    this.headMaterial.emissiveIntensity = this.night * 3;
    this.glowMaterial.opacity = this.night * 0.5;
    this.glowMaterial.visible = this.night > 0.01;
  }

  update(dt: number): void {
    this.sinceAssign += dt;
    if (this.night <= 0.01) {
      for (const light of this.lights) light.intensity = 0;
      return;
    }
    if (this.sinceAssign < 0.5) return;
    this.sinceAssign = 0;

    // Point lights go to the lamps nearest the camera.
    const east = this.camera.position.x;
    const north = -this.camera.position.z;
    const range = STREET_LIGHTS.dynamicRange;
    const nearest = this.lamps
      .filter((lamp) => Math.abs(lamp.east - east) < range && Math.abs(lamp.north - north) < range)
      .map((lamp) => ({ lamp, d: Math.hypot(lamp.east - east, lamp.north - north) }))
      .sort((a, b) => a.d - b.d);
    this.lights.forEach((light, k) => {
      const entry = nearest[k];
      if (!entry) {
        light.intensity = 0;
        return;
      }
      const { lamp } = entry;
      light.position.set(
        lamp.east + lamp.toward[0] * 1.05,
        lamp.up + STREET_LIGHTS.poleHeight - 0.4,
        -(lamp.north + lamp.toward[1] * 1.05),
      );
      light.intensity = 26 * this.night;
    });
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const item of this.disposables) item.dispose();
  }
}

/** Lamps every `spacing` metres along lit streets, alternating sides, with duplicates removed. */
export function placeLamps(network: RoadNetwork, groundAt: (east: number, north: number) => number): Lamp[] {
  const lamps: Lamp[] = [];
  const cell = STREET_LIGHTS.minSeparation;
  const grid = new Map<string, Lamp[]>();
  const tooClose = (east: number, north: number) => {
    const cx = Math.floor(east / cell);
    const cy = Math.floor(north / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const other of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (Math.hypot(other.east - east, other.north - north) < cell) return true;
        }
      }
    }
    return false;
  };

  for (const way of network.ways) {
    if (!LIT.has(way.kind)) continue;
    const offset = (HALF_WIDTH[way.kind] ?? 3) + 0.8;
    let carry = STREET_LIGHTS.spacing / 2;
    let side = 1;
    for (let k = 0; k < way.nodes.length - 1; k++) {
      const a = network.nodes[way.nodes[k] as number];
      const b = network.nodes[way.nodes[k + 1] as number];
      if (!a || !b) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.1) continue;
      const ue = (b[0] - a[0]) / length;
      const un = (b[1] - a[1]) / length;
      for (let d = carry; d < length; d += STREET_LIGHTS.spacing) {
        // Right-hand normal (un, -ue), flipped for alternate lamps.
        const re = un * side;
        const rn = -ue * side;
        const east = a[0] + ue * d + re * offset;
        const north = a[1] + un * d + rn * offset;
        side = -side;
        if (tooClose(east, north)) continue;
        const lamp: Lamp = { east, north, up: groundAt(east, north), toward: [-re, -rn] };
        lamps.push(lamp);
        const key = `${Math.floor(east / cell)}:${Math.floor(north / cell)}`;
        let list = grid.get(key);
        if (!list) grid.set(key, (list = []));
        list.push(lamp);
      }
      carry = (((carry - length) % STREET_LIGHTS.spacing) + STREET_LIGHTS.spacing) % STREET_LIGHTS.spacing;
    }
  }
  return lamps;
}

/** Radial falloff used for the pool of light under each lamp. */
function glowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
