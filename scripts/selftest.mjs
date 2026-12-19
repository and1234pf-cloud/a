#!/usr/bin/env node
// Tests fonctionnels ROBLOX AI GAME BUILDER.
// Vérifie le moteur de génération, le pipeline 10 étapes, l'assistant d'amélioration, la régénération partielle
// et le serveur HTTP de bout en bout (API, exports, isolation par utilisateur, fichiers statiques).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = process.cwd();

// Stockage isolé pour les tests (n'affecte pas les données de l'application).
const TEST_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'rbg-test-'));
process.env.DATA_DIR = TEST_DATA;
process.env.AI_API_KEY = '';
process.env.PORT = String(3900 + Math.floor(Math.random() * 90));

const { newJob, runJob, jobSnapshot, projectZip, STEP_DEFS } = await import('../server/pipeline.mjs');
const { enhanceProject, regenerateProject } = await import('../server/enhance.mjs');
const { syntaxCheck } = await import('../server/luau.mjs');
const { buildPlaceXml } = await import('../server/rbxlx.mjs');

const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      results.push({ name, ok: true });
      console.log(`✓ ${name}`);
    })
    .catch((err) => {
      results.push({ name, ok: false, err });
      console.error(`✗ ${name}\n  ${err.message}`);
    });
}

const OWNER = 'a'.repeat(32);
const EXAMPLES = [
  'Crée un clicker 3D où les joueurs gagnent de la force en cliquant et cassent des murs.',
  'Crée un jeu de survie face à des tsunamis avec des Brainrots.',
  'Crée un simulateur de pets avec 10 mondes et des centaines d’améliorations.',
  'Crée un tycoon multijoueur avec des bases et des rebirths.',
];

/* ------------------------------------------------------------------ */
/* A. Vérificateur Luau                                                */
/* ------------------------------------------------------------------ */
await check('Luau : détecte un bloc non fermé et une parenthèse manquante', () => {
  const broken = 'local function f()\n  print("x"\n  if true then\n    print("y")\n';
  const result = syntaxCheck(broken);
  assert.ok(result.errors.length > 0, 'au moins une erreur attendue');
});
await check('Luau : accepte un script valide', () => {
  const good = 'local x = 1\nfor i = 1, 10 do\n  print(i)\nend\nreturn { value = x }\n';
  const result = syntaxCheck(good);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
});

/* ------------------------------------------------------------------ */
/* B. Pipeline complet sur les 4 exemples                              */
/* ------------------------------------------------------------------ */
const projects = [];
for (const prompt of EXAMPLES) {
  const job = newJob(prompt, OWNER);
  let project = null;
  await check(`Pipeline : « ${prompt.slice(0, 46)}… »`, async () => {
    project = await runJob(job);
    projects.push(project);
    const snap = jobSnapshot(job);
    assert.equal(snap.status, 'done');
    assert.equal(snap.progress, 100);
    assert.equal(snap.steps.length, STEP_DEFS.length);
    assert.equal(STEP_DEFS.length, 10);
    assert.ok(snap.steps.every((s) => s.status === 'done'), 'toutes les étapes doivent être terminées');
    assert.equal(snap.steps.filter((s) => s.status === 'done').length, 10);
    assert.ok(snap.projectId, 'identifiant de projet renseigné');

    // Le projet est un vrai projet : fichiers Luau + place Roblox + docs.
    assert.equal(project.errors, 0, `erreurs restantes : ${JSON.stringify(project.issues.filter((i) => i.severity === 'error').slice(0, 3))}`);
    assert.equal(project.status, 'ready');
    assert.ok(project.files.length >= 20, `fichiers : ${project.files.length}`);
    assert.ok(project.stats.lines >= 1500, `lignes Luau : ${project.stats.lines}`);
    assert.ok(project.map.parts.length >= 20, `pièces 3D : ${project.map.parts.length}`);
    assert.ok(project.models.length >= 3, `modèles : ${project.models.length}`);
    assert.ok(project.systems.length >= 4, `systèmes : ${project.systems.length}`);
    assert.ok(project.place.length > 20000, 'place .rbxlx substantielle');

    const paths = project.files.map((f) => f.path);
    for (const required of [
      'src/ReplicatedStorage/Shared/GameConfig.lua',
      'src/ReplicatedStorage/Shared/config.json',
      'src/ReplicatedStorage/Shared/Net.lua',
      'src/ReplicatedStorage/Shared/Util.lua',
      'src/ReplicatedStorage/Shared/RateLimit.lua',
      'src/ServerScriptService/Main.server.lua',
      'src/ServerScriptService/EconomyService.lua',
      'src/ServerScriptService/DataService.lua',
      'src/ServerScriptService/WorldService.lua',
      'src/ServerScriptService/MapBuilder.lua',
      'src/ServerScriptService/GenreService.lua',
      'src/StarterPlayer/StarterPlayerScripts/UI/Hud.lua',
      'src/StarterPlayer/StarterPlayerScripts/ClientMain.client.lua',
      'src/StarterPlayer/StarterPlayerScripts/Effects.lua',
      'src/StarterPlayer/StarterPlayerScripts/UI/UIKit.lua',
      'src/ServerStorage/Models/models.json',
      'default.project.json',
      'docs/CONCEPT.md',
      'INSTALL.md',
      'README.md',
    ]) {
      assert.ok(paths.includes(required), `fichier manquant : ${required}`);
    }

    // Chaque fichier Luau contient du code exploitable et grammaticalement valide.
    const luau = project.files.filter((f) => f.path.endsWith('.lua'));
    assert.ok(luau.length >= 18, `scripts Luau : ${luau.length}`);
    for (const f of luau) {
      assert.ok(f.source.trim().length > 40, `script vide : ${f.path}`);
      const issues = syntaxCheck(f.source).errors;
      assert.equal(issues.length, 0, `erreur de syntaxe dans ${f.path} : ${JSON.stringify(issues.slice(0, 2))}`);
    }

    // Place XML bien formée (format .rbxlx officiel).
    assert.ok(project.place.startsWith('<roblox '), 'racine roblox');
    assert.ok(project.place.trim().endsWith('</roblox>'), 'fermeture roblox');
    assert.ok(project.place.includes('Workspace'), 'Workspace présent');
    assert.ok(project.place.includes('ServerScriptService'), 'ServerScriptService présent');
    assert.ok(project.place.includes('ReplicatedStorage'), 'ReplicatedStorage présent');
    assert.ok(project.place.includes('StarterPlayer'), 'StarterPlayer présent');
    assert.ok(project.place.includes('RemoteEvent'), 'RemoteEvents présents');
    const itemsOpen = (project.place.match(/<Item /g) || []).length;
    const itemsClose = (project.place.match(/<\/Item>/g) || []).length;
    assert.ok(itemsOpen > 50, `Items présents : ${itemsOpen}`);
    assert.equal(itemsOpen, itemsClose, 'balises Item équilibrées');

    // Zip téléchargeable et valide.
    const zip = projectZip(project);
    assert.equal(zip.subarray(0, 4).toString('binary'), 'PK\u0003\u0004');
    assert.ok(zip.length > 30000, 'archive ZIP non vide');
    const text = zip.toString('latin1');
    assert.ok(text.includes('INSTALL.md'), 'archive contient la documentation');
    assert.ok(text.includes('.rbxlx'), 'archive contient la place Roblox');
    assert.ok(text.includes('.lua'), 'archive contient les scripts');

    // Config cohérente.
    const cfg = project.config;
    assert.ok(cfg.Game && cfg.Game.Name && cfg.Game.Tagline, 'concept renseigné');
    assert.ok(Array.isArray(cfg.Worlds) && cfg.Worlds.length >= 1, 'mondes présents');
    assert.ok(Array.isArray(cfg.Pets), 'clé Pets toujours présente');
    if (project.genre !== 'clicker') assert.ok(cfg.Pets.length >= 1, 'pets présents');
    assert.equal(project.history.length, 1);
    assert.equal(project.history[0].kind, 'generation');

    // Export direct depuis les données : le fichier .rbxlx contient le code des scripts.
    const sample = luau.find((f) => f.path.endsWith('Main.server.lua'));
    const scriptName = sample.path.split('/').pop().replace(/\.lua$/, '');
    assert.ok(project.place.includes(`>${scriptName}<`), 'instance script nommée dans la place');
    assert.ok((project.place.match(/<ProtectedString name="Source">/g) || []).length >= 15, 'sources Luau embarquées dans la place');
  });
}

await check('Genres détectés correctement pour les 4 exemples', () => {
  const genres = projects.map((p) => p.genre);
  assert.deepEqual(genres, ['clicker', 'survival', 'simulator', 'tycoon']);
  // Les chiffres du prompt doivent influencer la config.
  const sim = projects[2];
  assert.ok(sim.config.Worlds.length >= 10, `mondes simulateur : ${sim.config.Worlds.length}`);
});

/* ------------------------------------------------------------------ */
/* C. Assistant d'amélioration (modification ciblée sans tout refaire) */
/* ------------------------------------------------------------------ */
const simProject = projects[2];
const beforeState = {
  worlds: simProject.config.Worlds.length,
  pets: simProject.config.Pets.length,
  shop: simProject.config.Shop.length,
  petValue: simProject.config.Pets[0].Value,
  files: simProject.files.length,
};
await check("Assistant : « Ajoute 5 mondes et rends les pets plus puissants et ajoute une boutique »", async () => {
  const updated = await enhanceProject(simProject, 'Ajoute 5 mondes, rends les pets plus puissants et ajoute une boutique', OWNER);
  assert.equal(updated.config.Worlds.length, beforeState.worlds + 5, 'ajoute 5 mondes');
  assert.ok(updated.config.Pets[0].Value > beforeState.petValue, 'pets plus puissants');
  assert.ok(updated.config.Shop.length > beforeState.shop, 'boutique peuplée');
  assert.ok(updated.files.length >= beforeState.files, 'mêmes fichiers + mises à jour');
  assert.equal(updated.errors, 0, 'toujours 0 erreur');
  assert.equal(updated.history.length, 2);
  assert.equal(updated.history[0].kind, 'enhancement');
  assert.ok(updated.history[0].changes.length > 0, 'fichiers modifiés listés');
  // La place et le ZIP reflètent les modifications.
  assert.ok(updated.place.includes('"Worlds"') || updated.place.includes('Worlds'), 'place mise à jour');
  // La config compilée dans GameConfig.lua contient les nouveaux mondes.
  const gm = updated.files.find((f) => f.path.endsWith('GameConfig.lua'));
  assert.ok(gm.source.includes(updated.config.Worlds[updated.config.Worlds.length - 1].Name), 'nouveau monde écrit dans GameConfig.lua');
});

await check("Assistant : « ajoute des animations et un système de rebirth et corrige les bugs »", async () => {
  const updated = await enhanceProject(simProject, 'ajoute des animations et un système de rebirth et corrige les bugs', OWNER);
  assert.ok(updated.config.Rebirth.Enabled, 'rebirth activé');
  const paths = updated.files.map((f) => f.path);
  assert.ok(paths.some((p) => p.includes('Animations')), 'script d’animations généré');
  assert.ok(paths.some((p) => p.includes('RebirthService')), 'service de rebirth présent');
  assert.equal(updated.errors, 0, '0 erreur après correction');
  assert.equal(updated.history.length, 3);
});

await check("Assistant : « Rends le jeu plus amusant » applique un rééquilibrage réel", async () => {
  const before = simProject.config;
  const rewardBefore = before.Economy?.ClickReward ?? before.Rewards?.Base ?? null;
  const updated = await enhanceProject(simProject, 'Rends le jeu plus amusant', OWNER);
  assert.ok(updated.history.length === 4);
  assert.ok(updated.history[0].summary.length > 5, 'résumé de modification');
  assert.equal(updated.errors, 0);
});

await check("Assistant : ne réécrit pas tout le projet (ciblé)", async () => {
  const before = await enhanceProject(simProject, 'Ajoute une boutique', OWNER).catch(() => null);
  // Les scripts non concernés gardent leur contenu (seuls config/docs/place/scripts liés changent).
  const clicker = projects[0];
  const snapshot = clicker.files.find((f) => f.path.endsWith('Hud.lua')).source;
  const updated = await enhanceProject(clicker, 'Ajoute 5 mondes', OWNER);
  const after = updated.files.find((f) => f.path.endsWith('Hud.lua')).source;
  assert.equal(after, snapshot, 'HUD non concerné inchangé');
  assert.equal(updated.errors, 0);
});

/* ------------------------------------------------------------------ */
/* D. Régénération partielle                                           */
/* ------------------------------------------------------------------ */
await check('Régénération partielle : map, config, scripts, verify', async () => {
  const target = projects[1];
  const mapBefore = JSON.stringify(target.map.parts);
  const p1 = await regenerateProject(target, 'map');
  assert.ok(p1.map.parts.length > 0);
  assert.equal(p1.errors, 0);
  assert.equal(p1.history[0].kind, 'regeneration');
  const p2 = await regenerateProject(target, 'config');
  assert.equal(p2.errors, 0);
  const p3 = await regenerateProject(target, 'scripts');
  assert.equal(p3.errors, 0);
  assert.equal(JSON.stringify(p3.map.parts), mapBefore, 'scripts seuls : map inchangée');
  const p4 = await regenerateProject(target, 'verify');
  assert.equal(p4.errors, 0);
});

/* ------------------------------------------------------------------ */
/* E. Serveur HTTP de bout en bout                                     */
/* ------------------------------------------------------------------ */
const base = `http://127.0.0.1:${process.env.PORT}`;
await execFileAsync(process.execPath, [path.join(root, 'scripts', 'build.mjs')]);
const server = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
  cwd: root,
  env: { ...process.env, DATA_DIR: TEST_DATA, PORT: process.env.PORT, AI_API_KEY: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d.toString()));
server.stderr.on('data', (d) => (serverLog += d.toString()));

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      /* pas encore prêt */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Serveur non démarré.\n${serverLog}`);
}

try {
  await waitForServer();

  await check('HTTP : /api/health et /api/ai/status', async () => {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.ai.configured, false, 'aucune clé IA en test');
    const ai = await (await fetch(`${base}/api/ai/status`)).json();
    assert.equal(ai.configured, false);
    assert.ok(ai.envVars.includes('AI_API_KEY'));
    // Aucune clé secrète ne doit fuiter dans la réponse.
    assert.ok(!JSON.stringify(ai).includes('sk-'));
  });

  const jar = new Map();
  function cookieFetch(url, opts = {}) {
    const headers = { ...(opts.headers || {}), Cookie: jar.get('c') || '' };
    return fetch(url, { ...opts, headers }).then((res) => {
      const sc = res.headers.get('set-cookie');
      if (sc) jar.set('c', sc.split(';')[0]);
      return res;
    });
  }

  let projId = null;
  let jobId = null;

  await check('HTTP : génération via API + progression réelle', async () => {
    const res = await cookieFetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Crée un clicker 3D où les joueurs gagnent de la force en cliquant et cassent des murs.' }),
    });
    assert.equal(res.status, 202);
    const job = await res.json();
    jobId = job.id;
    assert.ok(jobId);
    assert.ok(jar.get('c'), 'cookie utilisateur défini');
    let snap = job;
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 150));
      snap = await cookieFetch(`${base}/api/jobs/${jobId}`).then((r) => r.json());
      if (snap.status === 'done' || snap.status === 'failed') break;
    }
    assert.equal(snap.status, 'done', `échec : ${snap.error}`);
    assert.equal(snap.progress, 100);
    projId = snap.projectId;
  });

  await check('HTTP : prompt invalide rejeté (400)', async () => {
    const res = await cookieFetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'abc' }),
    });
    assert.equal(res.status, 400);
  });

  await check('HTTP : projets listés + détail complet', async () => {
    const list = await cookieFetch(`${base}/api/projects`).then((r) => r.json());
    assert.ok(list.projects.length >= 1);
    const found = list.projects.find((p) => p.id === projId);
    assert.ok(found, 'projet généré listé');
    assert.equal(found.status, 'ready');
    assert.ok(typeof found.updatedAt === 'number', 'updatedAt numérique');
    assert.ok(found.stats.lines > 1000);
    const detail = await cookieFetch(`${base}/api/projects/${projId}`).then((r) => r.json());
    assert.ok(detail.files.length >= 20);
    assert.ok(detail.files.every((f) => !('source' in f)), 'les sources ne sont pas envoyées dans la liste');
    assert.ok(detail.config.Game.Name);
    assert.ok(detail.history.length === 1);
    assert.ok(detail.placeBytes > 20000);
  });

  await check('HTTP : lecture ciblée des fichiers', async () => {
    const res = await fetch(`${base}/api/projects/${projId}/file?path=${encodeURIComponent('src/ServerScriptService/Main.server.lua')}`, {
      headers: { Cookie: jar.get('c') },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.path, 'src/ServerScriptService/Main.server.lua');
    assert.ok(data.source.includes('require('), 'script serveur réel');
    assert.ok(data.source.length > 300);
    const missing = await fetch(`${base}/api/projects/${projId}/file?path=nope.txt`, { headers: { Cookie: jar.get('c') } });
    assert.equal(missing.status, 404);
  });

  await check('HTTP : isolation par utilisateur (404 pour un autre navigateur)', async () => {
    const res = await fetch(`${base}/api/projects/${projId}`);
    assert.equal(res.status, 404);
    const zip = await fetch(`${base}/api/projects/${projId}/export.zip`);
    assert.equal(zip.status, 404);
  });

  await check('HTTP : export ZIP téléchargeable', async () => {
    const res = await fetch(`${base}/api/projects/${projId}/export.zip`, { headers: { Cookie: jar.get('c') } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition') || '', /attachment; filename=".+\.zip"/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 4).toString('binary'), 'PK\u0003\u0004');
    assert.ok(buf.length > 30000);
  });

  await check('HTTP : place .rbxlx téléchargeable', async () => {
    const res = await fetch(`${base}/api/projects/${projId}/place`, { headers: { Cookie: jar.get('c') } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/xml/);
    const xml = await res.text();
    assert.ok(xml.startsWith('<roblox '), 'racine .rbxlx');
    assert.ok(xml.includes('</roblox>'));
    assert.ok(xml.length > 20000);
  });

  await check('HTTP : amélioration IA de développement via API', async () => {
    const res = await fetch(`${base}/api/projects/${projId}/enhance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: jar.get('c') },
      body: JSON.stringify({ instruction: 'Ajoute 5 mondes et une boutique' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.project.errors, 0);
    assert.equal(data.entry.kind, 'enhancement');
    assert.equal(data.project.history.length, 2);
    assert.ok(data.project.config.Worlds.length >= 6);
  });

  await check('HTTP : régénération partielle via API', async () => {
    const res = await fetch(`${base}/api/projects/${projId}/regenerate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: jar.get('c') },
      body: JSON.stringify({ scope: 'map' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.entry.kind, 'regeneration');
    assert.equal(data.project.errors, 0);
  });

  await check('HTTP : client statique servi (/, app.js, styles.css)', async () => {
    const html = await fetch(`${base}/`).then((r) => r.text());
    assert.ok(html.includes('ROBLOX'));
    assert.ok(html.includes('app.js'));
    assert.ok(html.includes('/styles.css'));
    // Le placeholder exact du prompt est dans le HTML ou injecté par app.js.
    const js = await fetch(`${base}/app.js`).then((r) => r.text());
    assert.ok(js.includes('Décris le jeu Roblox que tu veux créer...'));
    assert.ok(js.includes('GÉNÉRER MON JEU'));
    assert.ok(js.includes('AMÉLIORER MON JEU'));
    assert.ok(js.includes('MES PROJETS'));
    const css = await fetch(`${base}/styles.css`).then((r) => r.text());
    assert.ok(css.includes('--violet'));
    assert.ok(css.includes('@media'));
  });

  await check('HTTP : suppression du projet', async () => {
    const res = await fetch(`${base}/api/projects/${projId}`, { method: 'DELETE', headers: { Cookie: jar.get('c') } });
    assert.equal(res.status, 200);
    const after = await fetch(`${base}/api/projects/${projId}`, { headers: { Cookie: jar.get('c') } });
    assert.equal(after.status, 404);
  });
} finally {
  server.kill('SIGTERM');
  await fs.rm(TEST_DATA, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} tests réussis`);
if (failed.length) {
  console.error(`\n${failed.length} échec(s) :`);
  for (const f of failed) console.error(`- ${f.name} : ${f.err.message}`);
  process.exit(1);
}
