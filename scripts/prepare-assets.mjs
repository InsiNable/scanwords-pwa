import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pwaRoot = path.resolve(__dirname, '..');
const assetsDir = path.join(pwaRoot, 'public', 'assets');
const lexiconPath = path.join(assetsDir, 'lexicon', 'ru_scanwords_v1.tsv');
const packsDir = path.join(assetsDir, 'packs');

if (!fs.existsSync(lexiconPath)) {
  console.error(`[prepare-assets] Missing lexicon file: ${lexiconPath}`);
  process.exit(1);
}

if (!fs.existsSync(packsDir)) {
  console.error(`[prepare-assets] Missing packs directory: ${packsDir}`);
  process.exit(1);
}

const packFiles = fs
  .readdirSync(packsDir)
  .filter((f) => f.endsWith('.scw.json'))
  .sort();

if (packFiles.length === 0) {
  console.error(`[prepare-assets] No .scw.json starter packs found in ${packsDir}`);
  process.exit(1);
}

// Write manifest of starter pack filenames so the client discovers packs dynamically
const packsIndexPath = path.join(packsDir, 'index.json');
fs.writeFileSync(packsIndexPath, JSON.stringify(packFiles, null, 2) + '\n', 'utf8');

console.log(
  `[prepare-assets] Verified lexicon and indexed ${packFiles.length} starter pack(s) in public/assets.`,
);
