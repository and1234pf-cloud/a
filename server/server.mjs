#!/usr/bin/env node
// Serveur HTTP : API JSON + fichiers statiques du client (dist/) + téléchargements (ZIP, .rbxlx).
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { newJob, runJob, jobSnapshot, projectZip, sanitizeName } from './pipeline.mjs';
import { enhanceProject, regenerateProject } from './enhance.mjs';
import { listProjects, getProject, deleteProject } from './store.mjs';
import { aiSettings } from './ai.mjs';

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DIST_DIR = path.join(process.cwd(), 'dist');
const MAX_BODY = 64 * 1024;
const jobs = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

/** Identifiant anonyme utilisateur (cookie httpOnly) : chaque visiteur retrouve ses projets. */
function ownerIdFor(req, res) {
  const cookies = parseCookies(req);
  let owner = cookies.rbg_owner;
  if (owner && /^[a-f0-9]{24,64}$/.test(owner)) return owner;
  owner = crypto.randomBytes(16).toString('hex');
  res.setHeader('Set-Cookie', `rbg_owner=${owner}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`);
  return owner;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Corps de requête trop volumineux'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

function toTs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function projectSummary(project) {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    genre: project.genre,
    genreLabel: project.genreLabel,
    source: project.source || 'moteur local déterministe',
    status: project.status,
    prompt: project.prompt,
    createdAt: toTs(project.createdAt),
    updatedAt: toTs(project.updatedAt),
    stats: project.stats || {},
    errors: project.errors || 0,
    warnings: project.warnings || 0,
    systems: Array.isArray(project.systems) ? project.systems : [],
    historyCount: Array.isArray(project.history) ? project.history.length : 0,
  };
}

function projectDetail(project) {
  return {
    ...projectSummary(project),
    config: project.config,
    map: {
      style: project.map?.style,
      zones: project.map?.zones,
      partCount: project.map?.parts?.length || 0,
    },
    models: project.models,
    files: project.files.map((f) => ({
      path: f.path,
      language: f.path.endsWith('.lua') ? 'luau' : f.path.endsWith('.json') ? 'json' : f.path.endsWith('.md') ? 'markdown' : 'text',
      lines: f.source.split('\n').length,
      bytes: Buffer.byteLength(f.source, 'utf8'),
    })),
    issues: project.issues.slice(0, 60),
    applied: project.applied,
    history: project.history || [],
    placeBytes: project.place ? Buffer.byteLength(project.place, 'utf8') : 0,
  };
}

async function handleApi(req, res, url, owner) {
  const parts = url.pathname.split('/').filter(Boolean);

  if (parts[1] === 'health' && req.method === 'GET') {
    const ai = aiSettings();
    return sendJson(res, 200, {
      ok: true,
      app: 'ROBLOX AI GAME BUILDER',
      ai: { configured: ai.configured, model: ai.configured ? ai.model : null, mode: ai.configured ? 'ia_distante' : 'moteur_local' },
      version: '1.0.0',
    });
  }

  if (parts[1] === 'ai' && parts[2] === 'status' && req.method === 'GET') {
    const ai = aiSettings();
    return sendJson(res, 200, {
      configured: ai.configured,
      model: ai.configured ? ai.model : null,
      envVars: ['AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL'],
      note: ai.configured
        ? 'Une IA distante est configurée côté serveur : le concept et les correctifs Luau sont enrichis par IA puis vérifiés.'
        : 'Aucune clé IA configurée : le moteur local déterministe génère les projets (scripts Luau vérifiés). Ajoutez AI_API_KEY dans Settings → Environment variables pour activer l\'enrichissement IA.',
    });
  }

  if (parts[1] === 'generate' && req.method === 'POST') {
    const body = await readBody(req);
    const prompt = String(body.prompt || '').trim();
    if (prompt.length < 8) return sendJson(res, 400, { error: 'Décris le jeu avec au moins 8 caractères.' });
    if (prompt.length > 4000) return sendJson(res, 400, { error: 'Prompt trop long (4000 caractères max).' });
    if ([...jobs.values()].filter((j) => j.ownerId === owner && j.status === 'running').length >= 2) {
      return sendJson(res, 429, { error: 'Deux générations sont déjà en cours pour ce navigateur. Patiente quelques secondes.' });
    }
    const job = newJob(prompt, owner);
    jobs.set(job.id, job);
    runJob(job).catch((err) => console.error('[pipeline] échec génération:', err));
    return sendJson(res, 202, jobSnapshot(job));
  }

  if (parts[1] === 'jobs' && parts[2] && req.method === 'GET') {
    const job = jobs.get(parts[2]);
    if (!job) return sendJson(res, 404, { error: 'Génération introuvable ou expirée.' });
    if (job.ownerId !== owner) return sendJson(res, 404, { error: 'Génération introuvable ou expirée.' });
    return sendJson(res, 200, jobSnapshot(job));
  }

  if (parts[1] === 'projects') {
    const id = parts[2];
    if (!id && req.method === 'GET') {
      const list = await listProjects(owner);
      return sendJson(res, 200, { projects: list.map(projectSummary) });
    }
    if (id) {
      const project = await getProject(id);
      if (!project || project.ownerId !== owner) return sendJson(res, 404, { error: 'Projet introuvable.' });

      if (!parts[3] && req.method === 'GET') return sendJson(res, 200, projectDetail(project));

      if (!parts[3] && req.method === 'DELETE') {
        await deleteProject(id, owner);
        return sendJson(res, 200, { ok: true });
      }

      if (parts[3] === 'file' && req.method === 'GET') {
        const wanted = url.searchParams.get('path') || '';
        const file = project.files.find((f) => f.path === wanted);
        if (!file) return sendJson(res, 404, { error: 'Fichier introuvable.' });
        return sendJson(res, 200, { path: file.path, source: file.source });
      }

      if (parts[3] === 'enhance' && req.method === 'POST') {
        const body = await readBody(req);
        const instruction = String(body.instruction || '').trim();
        if (instruction.length < 4) return sendJson(res, 400, { error: 'Décris la modification souhaitée.' });
        if (instruction.length > 1200) return sendJson(res, 400, { error: 'Instruction trop longue (1200 caractères max).' });
        await enhanceProject(project, instruction, owner);
        return sendJson(res, 200, { project: projectDetail(project), entry: project.history[0] });
      }

      if (parts[3] === 'regenerate' && req.method === 'POST') {
        const body = await readBody(req);
        const scope = String(body.scope || 'verify');
        if (!['config', 'map', 'scripts', 'verify', 'all'].includes(scope)) return sendJson(res, 400, { error: 'Portée de régénération invalide.' });
        await regenerateProject(project, scope);
        return sendJson(res, 200, { project: projectDetail(project), entry: project.history[0] });
      }

      if (parts[3] === 'export.zip' && req.method === 'GET') {
        const zip = projectZip(project);
        const filename = `${sanitizeName(project.name)}.zip`;
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': zip.length,
          'Cache-Control': 'no-store',
        });
        return res.end(zip);
      }

      if (parts[3] === 'place' && req.method === 'GET') {
        const xml = project.place || '';
        const filename = `${sanitizeName(project.name)}.rbxlx`;
        res.writeHead(200, {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': Buffer.byteLength(xml, 'utf8'),
          'Cache-Control': 'no-store',
        });
        return res.end(xml);
      }
    }
  }

  return sendJson(res, 404, { error: 'Route API inconnue.' });
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const target = path.join(DIST_DIR, path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, ''));
  if (!target.startsWith(DIST_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const data = await fs.readFile(target);
    const ext = path.extname(target);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      const owner = ownerIdFor(req, res);
      await handleApi(req, res, url, owner);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end();
    }
    await serveStatic(req, res, url);
  } catch (err) {
    console.error('[http] erreur:', err);
    if (!res.headersSent) sendJson(res, 500, { error: err instanceof Error ? err.message : 'Erreur serveur' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  const ai = aiSettings();
  console.log(`ROBLOX AI GAME BUILDER — serveur prêt sur http://${HOST}:${PORT} (${ai.configured ? `IA distante: ${ai.model}` : 'moteur local, aucune clé IA'})`);
});
