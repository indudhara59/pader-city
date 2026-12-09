import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GameSystem } from '../core/GameSystem';
import { createRandom } from '../core/random';
import { RAPIER, GROUPS, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { MapFeatures } from './mapFormat';

export const TREES = {
  /** Trees are grouped into square cells (m) so whole groups can be culled. */
  cellSize: 250,
  /** Cells further than this from the camera are hidden (the fog covers the edge). */
  drawDistance: 950,
} as const;

const TRUNK = new Color(0x5b4636);
const LEAVES = new Color(0x4f6e35);
const NEEDLES = new Color(0x2f4a2e);

/** Apply a colour to every vertex of a geometry (used to merge trunk and crown into one mesh). */
function painted(geometry: BufferGeometry, colour: Color): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const colours = new Float32Array(g.getAttribute('position').count * 3);
  for (let i = 0; i < colours.length; i += 3) {
    colours[i] = colour.r;
    colours[i + 1] = colour.g;
    colours[i + 2] = colour.b;
  }
  g.setAttribute('color', new Float32BufferAttribute(colours, 3));
  g.deleteAttribute('uv');
  return g;
}

/** Lumpy crown: an icosphere with its vertices pushed in and out a little. */
function blob(radius: number, seed: number): BufferGeometry {
  const geometry = new IcosahedronGeometry(radius, 1);
  const random = createRandom(seed);
  const position = geometry.getAttribute('position');
  const v = new Vector3();
  // Vertices are duplicated per face; displace identical positions identically.
  const offsets = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let scale = offsets.get(key);
    if (scale === undefined) offsets.set(key, (scale = 0.82 + random() * 0.36));
    position.setXYZ(i, v.x * scale, v.y * scale * 0.9, v.z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function broadleaf(): BufferGeometry {
  const trunk = new CylinderGeometry(0.12, 0.2, 3, 6);
  trunk.translate(0, 1.5, 0);
  const crown = [blob(2.1, 1), blob(1.7, 2), blob(1.6, 3)];
  crown[0]?.translate(0, 4.6, 0);
  crown[1]?.translate(1.1, 4.0, 0.5);
  crown[2]?.translate(-0.9, 4.2, -0.7);
  const merged = mergeGeometries([painted(trunk, TRUNK), ...crown.map((c) => painted(c, LEAVES))]);
  merged.computeVertexNormals();
  return merged;
}

function conifer(): BufferGeometry {
  const trunk = new CylinderGeometry(0.1, 0.18, 2, 6);
  trunk.translate(0, 1, 0);
  const tiers = [
    { r: 2.0, h: 3.2, y: 3.0 },
    { r: 1.6, h: 2.8, y: 4.6 },
    { r: 1.1, h: 2.4, y: 6.1 },
  ].map(({ r, h, y }) => {
    const cone = new ConeGeometry(r, h, 8);
    cone.translate(0, y, 0);
    return painted(cone, NEEDLES);
  });
  const merged = mergeGeometries([painted(trunk, TRUNK), ...tiers]);
  merged.computeVertexNormals();
  return merged;
}

/**
 * Trees from the map data, drawn as instanced meshes grouped into cells so
 * distant or off-screen groups are skipped. Each tree gets its own size,
 * rotation and leaf tint, and a trunk collider so it is solid for the player
 * and for cars.
 */
export class Trees implements GameSystem {
  readonly name = 'trees';
  readonly count: number;
  private readonly root = new Object3D();
  private readonly cells: { mesh: InstancedMesh; centre: Vector3 }[] = [];
  private readonly geometries: BufferGeometry[];
  private readonly material: MeshStandardMaterial;

  constructor(
    private readonly scene: Scene,
    private readonly camera: Camera,
    features: MapFeatures,
    physics: PhysicsWorld | undefined,
  ) {
    this.root.name = 'Trees';
    scene.add(this.root);
    this.geometries = [broadleaf(), conifer()];
    this.material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    this.count = features.trees.length;

    // Group by cell and variant.
    const groups = new Map<string, MapFeatures['trees']>();
    for (const tree of features.trees) {
      const key = `${Math.floor(tree[0] / TREES.cellSize)}:${Math.floor(tree[1] / TREES.cellSize)}:${tree[4]}`;
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push(tree);
    }

    const random = createRandom(808);
    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const position = new Vector3();
    const scale = new Vector3();
    const tint = new Color();
    for (const [key, trees] of groups) {
      const variant = Number(key.split(':')[2]);
      const geometry = this.geometries[variant] ?? this.geometries[0];
      const mesh = new InstancedMesh(geometry, this.material, trees.length);
      const centre = new Vector3();
      trees.forEach(([east, north, height, size], index) => {
        rotation.setFromAxisAngle(up, random() * Math.PI * 2);
        position.set(east, height - 0.1, -north);
        scale.set(size, size * (0.9 + random() * 0.25), size);
        mesh.setMatrixAt(index, matrix.compose(position, rotation, scale));
        // Natural variation: a little lighter, darker, yellower or bluer.
        tint.setHSL(0.25 + (random() - 0.5) * 0.08, 0.15 + random() * 0.2, 0.75 + random() * 0.3);
        mesh.setColorAt(index, tint);
        centre.add(position);
      });
      centre.divideScalar(trees.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.root.add(mesh);
      this.cells.push({ mesh, centre });
    }

    // Solid trunks: one static cylinder per tree.
    if (physics) {
      for (const [east, north, height, size] of features.trees) {
        physics.world.createCollider(
          RAPIER.ColliderDesc.cylinder(1.5, 0.2 * size)
            .setTranslation(east, height + 1.5, -north)
            .setCollisionGroups(GROUPS.world),
        );
      }
    }
  }

  update(): void {
    const { x, z } = this.camera.position;
    for (const cell of this.cells) {
      cell.mesh.visible = Math.hypot(cell.centre.x - x, cell.centre.z - z) < TREES.drawDistance;
    }
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const geometry of this.geometries) geometry.dispose();
    this.material.dispose();
    for (const cell of this.cells) cell.mesh.dispose();
  }
}
