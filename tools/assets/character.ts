/**
 * Prepares the player character for the web: downloads the source model,
 * drops unused animations, and compresses geometry and textures.
 *
 *   npm run assets:character
 *
 * Source: "Soldier" from the three.js examples (rigged and animated with
 * Mixamo). Replace SOURCE_URL with your own Mixamo export to change the
 * character; the game expects clips named Idle, Walk and Run.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { ROOT } from '../map/config';
import { download } from '../map/lib/http';

const SOURCE_URL = 'https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/models/gltf/Soldier.glb';
const KEEP_CLIPS = new Set(['Idle', 'Walk', 'Run']);
const OUTPUT = path.join(ROOT, 'public/assets/characters/player.glb');

const source = await download(SOURCE_URL, path.join(ROOT, 'tools/data/raw/characters/Soldier.glb'));

await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const document = await io.readBinary(new Uint8Array(source));
document.setLogger(new Logger(Logger.Verbosity.WARN));

for (const animation of document.getRoot().listAnimations()) {
  if (!KEEP_CLIPS.has(animation.getName())) animation.dispose();
}
const clips = document
  .getRoot()
  .listAnimations()
  .map((a) => a.getName());
const missing = [...KEEP_CLIPS].filter((name) => !clips.includes(name));
if (missing.length > 0) throw new Error(`Character is missing animation clips: ${missing.join(', ')}`);

await document.transform(
  prune(),
  dedup(),
  resample(),
  textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [1024, 1024], quality: 82 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);

await fs.mkdir(path.dirname(OUTPUT), { recursive: true });
const output = await io.writeBinary(document);
await fs.writeFile(OUTPUT, output);
console.log(
  `Character written: ${path.relative(ROOT, OUTPUT)} (${(output.byteLength / 1e3).toFixed(0)} kB, ` +
    `source ${(source.byteLength / 1e3).toFixed(0)} kB), clips: ${clips.join(', ')}`,
);
