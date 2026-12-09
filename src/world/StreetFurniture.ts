import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type Material,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RAPIER, GROUPS, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { FurnitureKind, MapFeatures } from './mapFormat';

interface Part {
  geometry: BufferGeometry;
  material: Material;
}

/** German bus stop sign: green "H" on a yellow disc. */
function busStopSign(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f2c500';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0a7a3a';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.fillStyle = '#0a7a3a';
    ctx.font = 'bold 84px "DejaVu Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', size / 2, size / 2 + 4);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const cleaned = parts.map((part) => {
    const g = part.index ? part.toNonIndexed() : part;
    for (const name of Object.keys(g.attributes))
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    return g;
  });
  return mergeGeometries(cleaned);
}

function at(geometry: BufferGeometry, x: number, y: number, z: number): BufferGeometry {
  geometry.translate(x, y, z);
  return geometry;
}

/** Geometry per kind, in local space with +Z facing away from the road (-Z towards it). */
function partsFor(
  kind: FurnitureKind,
  materials: Record<'wood' | 'metal' | 'concrete' | 'sign', Material>,
): Part[] {
  switch (kind) {
    case 'bench':
      return [
        {
          geometry: merged([
            at(new BoxGeometry(1.8, 0.05, 0.42), 0, 0.45, 0),
            at(new BoxGeometry(1.8, 0.32, 0.05), 0, 0.72, 0.2),
          ]),
          material: materials.wood,
        },
        {
          geometry: merged([
            at(new BoxGeometry(0.06, 0.45, 0.4), -0.75, 0.22, 0),
            at(new BoxGeometry(0.06, 0.45, 0.4), 0.75, 0.22, 0),
          ]),
          material: materials.metal,
        },
      ];
    case 'bollard':
      return [
        { geometry: at(new CylinderGeometry(0.08, 0.1, 0.9, 10), 0, 0.45, 0), material: materials.metal },
      ];
    case 'bus_stop': {
      const sign = new CircleGeometry(0.22, 24);
      sign.translate(0, 2.55, -0.02);
      sign.rotateY(Math.PI); // face the road
      return [
        { geometry: at(new CylinderGeometry(0.04, 0.04, 2.8, 8), 0, 1.4, 0), material: materials.metal },
        { geometry: sign, material: materials.sign },
      ];
    }
  }
}

/**
 * Benches, bollards and bus stops from OpenStreetMap, instanced per kind and
 * part (a handful of draw calls in total), with small static colliders.
 */
export class StreetFurniture {
  private readonly root = new Object3D();
  private readonly disposables: { dispose(): void }[] = [];

  constructor(
    private readonly scene: Scene,
    features: MapFeatures,
    physics: PhysicsWorld | undefined,
  ) {
    this.root.name = 'StreetFurniture';
    scene.add(this.root);
    const signTexture = busStopSign();
    const materials = {
      wood: new MeshStandardMaterial({ color: 0x8a5a36, roughness: 0.8 }),
      metal: new MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.45, metalness: 0.7 }),
      concrete: new MeshStandardMaterial({ color: 0x9a9893, roughness: 0.9 }),
      sign: new MeshStandardMaterial({ map: signTexture, roughness: 0.4 }),
    };
    this.disposables.push(signTexture, ...Object.values(materials));

    const byKind = new Map<FurnitureKind, MapFeatures['furniture']>();
    for (const item of features.furniture) {
      let list = byKind.get(item[0]);
      if (!list) byKind.set(item[0], (list = []));
      list.push(item);
    }

    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const position = new Vector3();
    const one = new Vector3(1, 1, 1);
    for (const [kind, items] of byKind) {
      for (const part of partsFor(kind, materials)) {
        const mesh = new InstancedMesh(part.geometry, part.material, items.length);
        items.forEach(([, east, north, height, heading], index) => {
          // Benches and signs stand parallel to the street; turn them to face it.
          rotation.setFromAxisAngle(up, heading + Math.PI / 2);
          position.set(east, height, -north);
          mesh.setMatrixAt(index, matrix.compose(position, rotation, one));
        });
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        this.root.add(mesh);
        this.disposables.push(part.geometry, mesh);
      }
      if (physics) {
        for (const [, east, north, height, heading] of items) {
          const half =
            kind === 'bench'
              ? { x: 0.9, y: 0.45, z: 0.25 }
              : { x: 0.1, y: kind === 'bus_stop' ? 1.4 : 0.45, z: 0.1 };
          const turn = heading + Math.PI / 2;
          physics.world.createCollider(
            RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z)
              .setTranslation(east, height + half.y, -north)
              .setRotation({ x: 0, y: Math.sin(turn / 2), z: 0, w: Math.cos(turn / 2) })
              .setCollisionGroups(GROUPS.world),
          );
        }
      }
    }
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const item of this.disposables) item.dispose();
  }
}
