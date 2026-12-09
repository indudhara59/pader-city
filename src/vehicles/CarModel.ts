import {
  BoxGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Path,
  Shape,
  SRGBColorSpace,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAR } from './vehicleConfig';
import type { WheelPose } from './VehiclePhysics';

/**
 * A compact hatchback/sedan built from code: no external model, so there is
 * nothing to license. Geometry is shared between all cars; only the paint
 * material differs. Dimensions match the physics chassis in vehicleConfig.
 */

const LENGTH = 4.4;
const WIDTH = 1.78;
const ARCH_RADIUS = CAR.wheelRadius + 0.06;

/** Side profile: (position along the car from front -2.2 to rear +2.2, height above ground). */
function bodyProfile(): Shape {
  const s = new Shape();
  const bottom = 0.3;
  s.moveTo(-2.18, bottom);
  s.lineTo(-2.22, 0.5);
  s.quadraticCurveTo(-2.24, 0.68, -2.05, 0.74); // nose
  s.lineTo(-1.0, 0.92); // bonnet
  s.lineTo(1.55, 0.98); // belt line to the boot
  s.quadraticCurveTo(2.2, 0.98, 2.22, 0.82); // boot lid
  s.lineTo(2.22, 0.45);
  s.quadraticCurveTo(2.2, bottom, 2.0, bottom);
  // Underside with wheel arches, back to front.
  for (const z of [CAR.rearZ, CAR.frontZ]) {
    s.lineTo(z + ARCH_RADIUS, bottom);
    s.absarc(z, bottom - 0.02, ARCH_RADIUS, 0, Math.PI, false);
  }
  s.lineTo(-2.0, bottom);
  s.lineTo(-2.18, bottom);
  return s;
}

/** Glasshouse above the belt line. */
function cabinProfile(): Shape {
  const s = new Shape();
  s.moveTo(-1.02, 0.9);
  s.lineTo(-0.34, 1.36); // windscreen
  s.lineTo(0.78, 1.37); // roof
  s.lineTo(1.58, 0.99); // rear window
  s.closePath();
  return s;
}

function extrudeAlongWidth(shape: Shape | Path, width: number, bevel: number): BufferGeometry {
  const geometry = new ExtrudeGeometry(shape as Shape, {
    depth: width - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  // Shape x → car length (-z forward), shape y → up, extrusion → across the car.
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(width / 2 - bevel, 0, 0);
  geometry.computeVertexNormals();
  return geometry;
}

/** Geometry shared by every car, already merged per material so a car costs few draw calls. */
interface SharedParts {
  paint: BufferGeometry;
  glass: BufferGeometry;
  trim: BufferGeometry;
  headlights: BufferGeometry;
  taillights: BufferGeometry;
  plates: BufferGeometry;
  tyre: BufferGeometry;
  rim: BufferGeometry;
  materials: {
    glass: Material;
    trim: Material;
    tyre: Material;
    rim: Material;
    headlight: MeshStandardMaterial;
    taillight: MeshStandardMaterial;
    plate: Material;
  };
}

let shared: SharedParts | undefined;
const paints = new Map<number, MeshPhysicalMaterial>();

function plateTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f4f4f0';
    ctx.fillRect(0, 0, 256, 56);
    ctx.fillStyle = '#1d3e9c'; // EU band
    ctx.fillRect(0, 0, 26, 56);
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, 253, 53);
    ctx.fillStyle = '#111';
    ctx.font = 'bold 36px "DejaVu Sans Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText('PB·PC 2026', 34, 30);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Copy of `geometry` moved (and optionally turned) into place, for merging. */
function placed(
  geometry: BufferGeometry,
  x: number,
  y: number,
  z: number,
  rotateY = 0,
  rotateX = 0,
): BufferGeometry {
  const copy = geometry.clone();
  if (rotateX) copy.rotateX(rotateX);
  if (rotateY) copy.rotateY(rotateY);
  copy.translate(x, y, z);
  return copy;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  // Extruded and box geometries carry different attribute sets (e.g. groups); keep the common ones.
  const cleaned = parts.map((part) => {
    const geometry = part.index ? part.toNonIndexed() : part;
    for (const name of Object.keys(geometry.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geometry.deleteAttribute(name);
    }
    geometry.clearGroups();
    return geometry;
  });
  const merged = mergeGeometries(cleaned, false) as BufferGeometry | null; // null when attributes differ
  if (!merged) throw new Error('Car geometry could not be merged');
  return merged;
}

function getShared(): SharedParts {
  if (shared) return shared;

  const pillar = new BoxGeometry(0.04, 0.42, 0.1);
  const mirror = new BoxGeometry(0.16, 0.09, 0.1);
  const bumper = new BoxGeometry(WIDTH - 0.04, 0.16, 0.12);
  const light = new BoxGeometry(0.34, 0.1, 0.05);
  const plate = new BoxGeometry(0.52, 0.12, 0.02);
  const side = (fn: (s: number) => BufferGeometry) => [fn(-1), fn(1)];

  const tyre = new CylinderGeometry(CAR.wheelRadius, CAR.wheelRadius, CAR.wheelWidth, 24, 1);
  tyre.rotateZ(Math.PI / 2);
  const hub = new CylinderGeometry(
    CAR.wheelRadius * 0.62,
    CAR.wheelRadius * 0.62,
    CAR.wheelWidth + 0.01,
    20,
    1,
  );
  hub.rotateZ(Math.PI / 2);
  const spoke = new BoxGeometry(CAR.wheelWidth * 0.3, CAR.wheelRadius * 1.15, 0.05);
  const rim = merge([hub, ...[0, 1, 2, 3, 4].map((k) => placed(spoke, 0, 0, 0, 0, (k / 5) * Math.PI))]);

  shared = {
    paint: merge([
      extrudeAlongWidth(bodyProfile(), WIDTH, 0.06),
      placed(new BoxGeometry(WIDTH - 0.26, 0.05, 1.05), 0, 1.37, 0.22),
      ...side((s) => placed(pillar, s * (WIDTH / 2 - 0.1), 1.13, 0.28)),
      ...side((s) => placed(mirror, s * (WIDTH / 2 + 0.06), 0.98, -0.85)),
    ]),
    glass: merge([extrudeAlongWidth(cabinProfile(), WIDTH - 0.16, 0.04)]),
    trim: merge([placed(bumper, 0, 0.38, -2.2), placed(bumper, 0, 0.38, 2.2)]),
    headlights: merge(side((s) => placed(light, s * 0.6, 0.68, -2.2))),
    taillights: merge(side((s) => placed(light, s * 0.62, 0.82, 2.21))),
    plates: merge([placed(plate, 0, 0.5, -2.27), placed(plate, 0, 0.6, 2.27, Math.PI)]),
    tyre,
    rim,
    materials: {
      glass: new MeshPhysicalMaterial({ color: 0x1b252e, roughness: 0.05, metalness: 0.1, clearcoat: 1 }),
      trim: new MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.6 }),
      tyre: new MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.92 }),
      rim: new MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.25, metalness: 0.9 }),
      headlight: new MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dc, emissiveIntensity: 0.6 }),
      taillight: new MeshStandardMaterial({ color: 0x8a0d0d, emissive: 0xb01010, emissiveIntensity: 0.5 }),
      plate: new MeshStandardMaterial({ map: plateTexture(), roughness: 0.5 }),
    },
  };
  return shared;
}

function paint(color: number): MeshPhysicalMaterial {
  let material = paints.get(color);
  if (!material) {
    material = new MeshPhysicalMaterial({
      color: new Color(color),
      metalness: 0.45,
      roughness: 0.38,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
    paints.set(color, material);
  }
  return material;
}

/** Brighter head- and tail-lights at night (0 = day, 1 = night). Affects all cars. */
export function setCarLightLevel(night: number): void {
  const m = getShared().materials;
  m.headlight.emissiveIntensity = 0.6 + night * 3;
  m.taillight.emissiveIntensity = 0.5 + night * 2;
}

/** Typical German car colours: silver, black, white, grey, dark blue, red. */
export const CAR_COLOURS = [0xb9bdc2, 0x18191b, 0xeceeee, 0x5d6166, 0x1d2f52, 0x8f1b1b, 0x2f4a3a, 0x9aa3ad];

export class CarModel {
  readonly root = new Group();
  /** Steering pivots (rotate about y) holding spinning wheels (rotate about x). */
  private readonly wheels: { pivot: Group; spin: Group }[] = [];

  constructor(color: number) {
    const parts = getShared();
    const m = parts.materials;
    const body = new Group();
    body.position.y = -CAR.groundOffset;
    this.root.add(body);

    const add = (geometry: BufferGeometry, material: Material, castShadow: boolean): void => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      body.add(mesh);
    };
    add(parts.paint, paint(color), true);
    add(parts.glass, m.glass, true);
    add(parts.trim, m.trim, true);
    add(parts.headlights, m.headlight, false);
    add(parts.taillights, m.taillight, false);
    add(parts.plates, m.plate, false);

    for (let i = 0; i < 4; i++) {
      const pivot = new Group();
      const spin = new Group();
      pivot.add(spin);
      const tyre = new Mesh(parts.tyre, m.tyre);
      tyre.castShadow = true;
      spin.add(tyre, new Mesh(parts.rim, m.rim));
      this.root.add(pivot);
      this.wheels.push({ pivot, spin });
    }
  }

  /** Place wheels from the physics state (chassis space). */
  setWheel(index: number, pose: WheelPose): void {
    const wheel = this.wheels[index];
    if (!wheel) return;
    wheel.pivot.position.set(pose.x, pose.y, pose.z);
    wheel.pivot.rotation.y = pose.steering;
    wheel.spin.rotation.x = pose.rotation;
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}

/** Approximate total length, for spacing parked cars. */
export const CAR_LENGTH = LENGTH;
