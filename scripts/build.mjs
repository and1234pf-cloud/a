#!/usr/bin/env node
// Build du client : vérifie la syntaxe de chaque module JS puis copie client/ vers dist/.
import { cp, mkdir, rm, readdir, readFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clientDir = path.join(root, 'client');
const distDir = path.join(root, 'dist');

async function listJs(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listJs(full)));
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

async function checkServer() {
  const serverDir = path.join(root, 'server');
  const files = await listJs(serverDir);
  for (const file of files) {
    await execFileAsync(process.execPath, ['--check', file]);
  }
  return files.length;
}

async function main() {
  const jsFiles = await listJs(clientDir);
  for (const file of jsFiles) {
    try {
      await execFileAsync(process.execPath, ['--check', file]);
    } catch (err) {
      console.error(`✗ Syntaxe invalide : ${path.relative(root, file)}\n${err.stderr || err.message}`);
      process.exit(1);
    }
  }
  const serverCount = await checkServer();
  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });
  await cp(clientDir, distDir, { recursive: true });

  const indexHtml = await readFile(path.join(distDir, 'index.html'), 'utf8');
  if (!indexHtml.includes('ROBLOX AI GAME BUILDER')) {
    console.error('✗ dist/index.html ne contient pas le titre attendu.');
    process.exit(1);
  }
  const size = (await stat(path.join(distDir, 'styles.css'))).size;
  console.log(`✓ Build terminé : ${jsFiles.length} modules client + ${serverCount} modules serveur vérifiés, dist/ prêt (styles.css ${(size / 1024).toFixed(1)} Ko).`);
}

main().catch((err) => {
  console.error('✗ Échec du build :', err);
  process.exit(1);
});
