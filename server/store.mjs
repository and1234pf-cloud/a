// Stockage des projets sur disque (data/projects/<id>.json), par utilisateur (cookie anonyme).
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data', 'projects');
const INDEX_FILE = '_index.json';
let writeQueue = Promise.resolve();

async function ensureDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

function safeId(id) {
  return /^[a-z0-9_-]{4,40}$/i.test(String(id)) ? String(id) : null;
}

export function newId() {
  return `p_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

function serialize(op) {
  writeQueue = writeQueue.then(op, op);
  return writeQueue;
}

export async function listProjects(ownerId) {
  await ensureDir();
  let index = [];
  try {
    index = JSON.parse(await fs.readFile(path.join(DATA_DIR, INDEX_FILE), 'utf8'));
  } catch {
    index = [];
  }
  const filter = ownerId || null;
  const out = [];
  for (const meta of index) {
    if (filter && meta.ownerId !== filter) continue;
    out.push(meta);
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

async function readIndex() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(DATA_DIR, INDEX_FILE), 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function writeIndex(index) {
  await fs.writeFile(path.join(DATA_DIR, INDEX_FILE), JSON.stringify(index, null, 2));
}

export async function getProject(id) {
  const sid = safeId(id);
  if (!sid) return null;
  await ensureDir();
  try {
    const raw = await fs.readFile(path.join(DATA_DIR, `${sid}.json`), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function saveProject(project) {
  const sid = safeId(project.id);
  if (!sid) throw new Error('Identifiant de projet invalide');
  await ensureDir();
  return serialize(async () => {
    const next = { ...project, updatedAt: new Date().toISOString() };
    await fs.writeFile(path.join(DATA_DIR, `${sid}.json`), JSON.stringify(next, null, 2));
    const index = await readIndex();
    const meta = {
      id: next.id,
      ownerId: next.ownerId,
      name: next.name,
      description: next.description,
      genre: next.genre,
      genreLabel: next.genreLabel,
      status: next.status,
      createdAt: next.createdAt,
      updatedAt: next.updatedAt,
      fileCount: (next.files || []).length,
      stats: next.stats || {},
      provider: next.provider || 'local',
      thumbnail: next.thumbnail || null,
      hasPlace: Boolean(next.placeXml),
      versions: (next.history || []).length,
      prompt: next.prompt || '',
    };
    const idx = index.filter((m) => m.id !== meta.id);
    idx.unshift(meta);
    await writeIndex(idx);
    return next;
  });
}

export async function deleteProject(id, ownerId) {
  const sid = safeId(id);
  if (!sid) return false;
  const project = await getProject(sid);
  if (!project) return false;
  if (ownerId && project.ownerId !== ownerId) return false;
  return serialize(async () => {
    try {
      await fs.unlink(path.join(DATA_DIR, `${sid}.json`));
    } catch {
      /* ignore */
    }
    const index = (await readIndex()).filter((m) => m.id !== sid);
    await writeIndex(index);
    return true;
  });
}
