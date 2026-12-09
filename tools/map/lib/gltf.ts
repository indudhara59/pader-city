import { Document, Logger, NodeIO, type Material } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import type { ChunkMaterialName } from '../../../src/world/mapFormat';
import type { ChunkGeometry } from './meshBuilder';
import { MATERIAL_ORDER } from './overlays';

/** Placeholder look per material; the game replaces these with its own materials by name. */
const MATERIAL_DEFAULTS: Record<
  ChunkMaterialName,
  { color: [number, number, number, number]; roughness: number; doubleSided: boolean }
> = {
  wall: { color: [1, 1, 1, 1], roughness: 0.85, doubleSided: true },
  roof: { color: [1, 1, 1, 1], roughness: 0.8, doubleSided: true },
  road: { color: [0.05, 0.05, 0.06, 1], roughness: 0.9, doubleSided: false },
  paving: { color: [0.35, 0.33, 0.3, 1], roughness: 0.85, doubleSided: false },
  water: { color: [0.05, 0.12, 0.13, 1], roughness: 0.1, doubleSided: false },
  marking: { color: [0.9, 0.9, 0.88, 1], roughness: 0.7, doubleSided: false },
  stone: { color: [1, 1, 1, 1], roughness: 0.9, doubleSided: true },
  slate: { color: [1, 1, 1, 1], roughness: 0.6, doubleSided: true },
  wallplain: { color: [1, 1, 1, 1], roughness: 0.9, doubleSided: true },
};

let io: NodeIO | undefined;

async function getIO(): Promise<NodeIO> {
  if (!io) {
    await MeshoptEncoder.ready;
    io = new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  }
  return io;
}

/** Encode a chunk as a meshopt-compressed binary glTF. */
export async function writeChunkGlb(id: string, geometry: ChunkGeometry): Promise<Uint8Array> {
  const document = new Document().setLogger(new Logger(Logger.Verbosity.ERROR));
  const buffer = document.createBuffer();
  const mesh = document.createMesh(`chunk_${id}`);
  const materials = new Map<ChunkMaterialName, Material>();

  for (const name of MATERIAL_ORDER) {
    const part = geometry.parts.get(name);
    if (!part || part.triangleCount === 0) continue;

    let material = materials.get(name);
    if (!material) {
      const defaults = MATERIAL_DEFAULTS[name];
      material = document
        .createMaterial(name)
        .setBaseColorFactor(defaults.color)
        .setRoughnessFactor(defaults.roughness)
        .setMetallicFactor(0)
        .setDoubleSided(defaults.doubleSided);
      materials.set(name, material);
    }

    const primitive = document
      .createPrimitive()
      .setMaterial(material)
      .setAttribute(
        'POSITION',
        document
          .createAccessor()
          .setType('VEC3')
          .setArray(new Float32Array(part.positions))
          .setBuffer(buffer),
      )
      .setAttribute(
        'NORMAL',
        document.createAccessor().setType('VEC3').setArray(new Float32Array(part.normals)).setBuffer(buffer),
      )
      .setAttribute(
        'TEXCOORD_0',
        document.createAccessor().setType('VEC2').setArray(new Float32Array(part.uvs)).setBuffer(buffer),
      )
      .setIndices(
        document.createAccessor().setType('SCALAR').setArray(new Uint32Array(part.indices)).setBuffer(buffer),
      );

    if (part.colors.length === part.positions.length) {
      primitive.setAttribute(
        'COLOR_0',
        document.createAccessor().setType('VEC3').setArray(new Float32Array(part.colors)).setBuffer(buffer),
      );
    }
    mesh.addPrimitive(primitive);
  }

  const node = document.createNode(`chunk_${id}`).setMesh(mesh);
  document.createScene('chunk').addChild(node);

  const encoder = await getIO();
  await document.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  return encoder.writeBinary(document);
}
