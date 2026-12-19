// Pipeline de génération en 10 étapes réelles. Chaque étape effectue un travail vérifiable
// et met à jour une progression basée sur les tâches réellement terminées.
import { specFromPrompt, configFromSpec, assembleProject, modelsFile, buildDocs, verifyAndFix, deriveModels } from './engine/index.mjs';
import { buildMap } from './engine/config.mjs';
import { buildPlaceXml } from './rbxlx.mjs';
import { REMOTES } from './engine/index.mjs';
import { statsForSources } from './luau.mjs';
import { enrichSpecWithAI } from './ai-enrich.mjs';
import { aiSettings } from './ai.mjs';
import { saveProject, newId, getProject } from './store.mjs';
import { createZip } from './zip.mjs';

export const STEP_DEFS = [
  { id: 'analyse', title: 'Analyse du prompt', detail: 'Détection du genre, des features et des nombres' },
  { id: 'concept', title: 'Création du concept', detail: 'Nom, devise, boucle de jeu, mondes, améliorations' },
  { id: 'map', title: 'Création du plan de map', detail: 'Plateformes, zones, obstacles et géométrie 3D' },
  { id: 'scripts', title: 'Génération des scripts Luau', detail: 'Modules partagés, serveur, client et HUD' },
  { id: 'systems', title: 'Création des systèmes de jeu', detail: 'Économie, boutique, rebirth, mondes, sauvegarde' },
  { id: 'models', title: 'Génération des objets et modèles', detail: 'Familles de modèles 3D et données de map' },
  { id: 'verify', title: 'Vérification des erreurs', detail: 'Contrôle syntaxique et sémantique Luau / Roblox' },
  { id: 'autofix', title: 'Correction automatique des scripts', detail: 'Réparation des erreurs réparables et re-vérification' },
  { id: 'finalize', title: 'Préparation du projet final', detail: "Documentation, structure et fichiers d'installation" },
  { id: 'export', title: 'Exportation', detail: 'Place Roblox .rbxlx et archive ZIP téléchargeable' },
];

const yieldTick = () => new Promise((resolve) => setTimeout(resolve, 15));

export function newJob(prompt, ownerId) {
  const job = {
    id: newId(),
    prompt,
    ownerId,
    status: 'queued',
    progress: 0,
    currentStep: null,
    steps: STEP_DEFS.map((s) => ({ ...s, status: 'pending', startedAt: null, finishedAt: null, note: '' })),
    projectId: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
    source: aiSettings().configured ? 'IA distante + générateur vérifié' : 'moteur local déterministe',
  };
  return job;
}

export function jobSnapshot(job) {
  const done = job.steps.filter((s) => s.status === 'done').length;
  const failed = job.steps.some((s) => s.status === 'failed');
  const progress = Math.round((done / job.steps.length) * 100);
  return {
    id: job.id,
    prompt: job.prompt,
    status: job.status,
    progress,
    currentStep: job.currentStep,
    steps: job.steps,
    projectId: job.projectId,
    error: job.error,
    source: job.source,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

/**
 * Exécute le pipeline complet pour un job. Chaque étape produit un artefact réel.
 * @param {object} job job créé par newJob
 */
export async function runJob(job) {
  job.status = 'running';
  const state = {
    spec: null,
    config: null,
    map: null,
    scripts: [],
    systems: [],
    models: [],
    files: [],
    issues: [],
    applied: [],
    place: '',
    docs: [],
  };

  async function step(id, fn) {
    const entry = job.steps.find((s) => s.id === id);
    entry.status = 'running';
    entry.startedAt = Date.now();
    job.currentStep = id;
    try {
      const note = await fn();
      entry.status = 'done';
      entry.note = typeof note === 'string' ? note : '';
      entry.finishedAt = Date.now();
    } catch (err) {
      entry.status = 'failed';
      entry.note = err instanceof Error ? err.message : String(err);
      entry.finishedAt = Date.now();
      job.status = 'failed';
      job.error = `${entry.title} : ${entry.note}`;
      job.finishedAt = Date.now();
      throw err;
    }
  }

  try {
    await step('analyse', async () => {
      state.spec = specFromPrompt(job.prompt);
      return `Genre ${state.spec.genreLabel} | ${state.spec.keywords.length} mots-clés | devise ${state.spec.currency.name}`;
    });
    await yieldTick();

    await step('concept', async () => {
      const built = configFromSpec(state.spec);
      state.config = built.config;
      state.map = built.map;
      if (aiSettings().configured) {
        try {
          const enrichment = await enrichSpecWithAI(state.spec, state.config);
          if (enrichment) {
            applyEnrichment(state.config, enrichment);
            const rebuilt = configFromSpec(state.spec);
            state.config = rebuilt.config;
            state.map = rebuilt.map;
            noteAI = `Concept enrichi par IA : ${state.config.Game.Name}`;
          }
        } catch (err) {
          noteAI = `IA indisponible (${err instanceof Error ? err.message : 'erreur'}) — concept du moteur local utilisé`;
        }
      }
      return `${state.config.Game.Name} | ${state.config.Worlds.length} mondes | ${state.config.Upgrades.length} améliorations`;
    });
    await yieldTick();

    await step('map', async () => {
      state.map = buildMap(state.spec, state.config);
      return `${state.map.parts.length} pièces 3D | ${state.map.zones.length} zones | spawn ${state.map.spawn.position.join(', ')}`;
    });
    await yieldTick();

    await step('scripts', async () => {
      state.scripts = assembleProject(state.spec, state.config, state.map);
      const luau = state.scripts.filter((f) => f.path.endsWith('.lua'));
      const stats = statsForSources(luau);
      return `${luau.length} scripts Luau | ${stats.lines} lignes`;
    });
    await yieldTick();

    await step('systems', async () => {
      state.systems = detectSystems(state.scripts);
      return `${state.systems.length} systèmes : ${state.systems.map((s) => s.name).join(', ')}`;
    });
    await yieldTick();

    await step('models', async () => {
      state.models = deriveModels(state.map.parts);
      state.files = [...state.scripts, modelsFile(state.map)];
      return `${state.models.length} familles de modèles | ${state.map.parts.length} pièces exportées`;
    });
    await yieldTick();

    await step('verify', async () => {
      const result = verifyAndFix(state.files, { maxPasses: 0 });
      state.issues = result.issues;
      return `${state.issues.filter((i) => i.severity === 'error').length} erreurs | ${state.issues.filter((i) => i.severity === 'warning').length} avertissements`;
    });
    await yieldTick();

    await step('autofix', async () => {
      const result = verifyAndFix(state.files, { maxPasses: 3 });
      state.files = result.files;
      state.issues = result.issues;
      state.applied = result.applied;
      return `${state.applied.length} correction(s) appliquée(s) | ${result.remainingErrors} erreur(s) restante(s)`;
    });
    await yieldTick();

    await step('finalize', async () => {
      state.docs = buildDocs(state.spec, state.config, state.map, {
        files: state.files,
        systems: state.systems,
        models: state.models,
        issues: state.issues,
        applied: state.applied,
      });
      state.files = [...state.files, ...state.docs];
      return `${state.files.length} fichiers prêts | documentation d'installation incluse`;
    });
    await yieldTick();

    let project = null;
    await step('export', async () => {
      state.place = buildPlaceXml({
        name: state.config.Game.Name,
        files: state.files,
        map: state.map,
        remotes: REMOTES.map((name) => ({ name })),
      });
      const errors = state.issues.filter((i) => i.severity === 'error');
      const warnings = state.issues.filter((i) => i.severity === 'warning');
      const luauStats = statsForSources(state.files.filter((f) => f.path.endsWith('.lua')));
      project = {
        id: newId(),
        ownerId: job.ownerId,
        name: state.config.Game.Name,
        description: state.config.Game.Description,
        prompt: job.prompt,
        genre: state.spec.genre,
        genreLabel: state.spec.genreLabel,
        source: job.source,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        status: errors.length ? 'generated_with_errors' : 'ready',
        spec: state.spec,
        remotes: REMOTES,
        config: state.config,
        map: { style: state.map.style, spawn: state.map.spawn, zones: state.map.zones, parts: state.map.parts },
        files: state.files,
        place: state.place,
        systems: state.systems,
        models: state.models,
        issues: state.issues,
        applied: state.applied,
        stats: { ...luauStats, files: state.files.length, parts: state.map.parts.length, models: state.models.length },
        errors: errors.length,
        warnings: warnings.length,
        history: [
          {
            id: newId(),
            at: Date.now(),
            kind: 'generation',
            title: 'Génération initiale',
            prompt: job.prompt,
            summary: `${state.files.length} fichiers, ${luauStats.lines} lignes Luau, ${state.map.parts.length} pièces 3D`,
            changes: state.files.map((f) => f.path),
          },
        ],
      };
      await saveProject(project);
      job.projectId = project.id;
      return `${state.files.length} fichiers | place .rbxlx ${Math.round(state.place.length / 1024)} Ko | projet ${project.id}`;
    });

    job.status = 'done';
    job.finishedAt = Date.now();
    job.currentStep = null;
    return project;
  } catch (err) {
    if (job.status !== 'failed') {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : String(err);
      job.finishedAt = Date.now();
    }
    throw err;
  }
}

let noteAI = '';
export function getLastAINote() {
  return noteAI;
}

/** Applique un enrichissement IA (nom, tagline, noms d'améliorations/mondes/objets) à la config. */
export function applyEnrichment(config, enrichment) {
  if (!enrichment || typeof enrichment !== 'object') return config;
  const game = config.Game;
  if (typeof enrichment.name === 'string' && enrichment.name.trim()) game.Name = enrichment.name.trim().slice(0, 60);
  if (typeof enrichment.tagline === 'string' && enrichment.tagline.trim()) game.Tagline = enrichment.tagline.trim().slice(0, 160);
  if (typeof enrichment.description === 'string' && enrichment.description.trim()) game.Description = enrichment.description.trim().slice(0, 600);
  if (Array.isArray(enrichment.coreLoop) && enrichment.coreLoop.length) game.CoreLoop = enrichment.coreLoop.map(String).slice(0, 6);
  if (Array.isArray(enrichment.objectives) && enrichment.objectives.length) game.Objectives = enrichment.objectives.map(String).slice(0, 8);
  if (typeof enrichment.currencyName === 'string' && enrichment.currencyName.trim()) game.CurrencyName = enrichment.currencyName.trim().slice(0, 30);

  const renameList = (items, names) => {
    if (!Array.isArray(names) || !names.length) return;
    items.forEach((item, i) => {
      const candidate = names[i % names.length];
      if (typeof candidate === 'string' && candidate.trim()) item.Name = candidate.trim().slice(0, 48);
    });
  };
  renameList(config.Upgrades, enrichment.upgradeNames);
  renameList(config.Worlds, enrichment.worldNames);
  renameList(config.Pets, enrichment.petNames);
  if (Array.isArray(enrichment.shopItems)) {
    for (const raw of enrichment.shopItems.slice(0, 4)) {
      if (!raw || typeof raw !== 'object') continue;
      const name = String(raw.name || '').trim();
      const cost = Number(raw.cost);
      if (!name || !Number.isFinite(cost) || cost <= 0) continue;
      if (config.Shop.some((s) => s.Name === name)) continue;
      config.Shop.push({
        Id: `custom_${config.Shop.length + 1}`,
        Name: name.slice(0, 48),
        Description: String(raw.description || 'Objet exclusif de la boutique.').slice(0, 140),
        Kind: 'Boost',
        Cost: Math.floor(cost),
        Value: 2,
        Duration: 600,
      });
    }
  }
  return config;
}

function detectSystems(files) {
  const has = (needle) => files.some((f) => f.source.includes(needle));
  const systems = [];
  const add = (name, file, detail) => systems.push({ name, file, detail });
  if (has('DataStoreService')) add('Sauvegarde persistante', 'ServerScriptService/DataService.lua', 'DataStore + repli mémoire si API désactivée');
  if (has('function EconomyService.addCurrency')) add('Économie', 'ServerScriptService/EconomyService.lua', "Gains, coûts, multiplicateurs et achat d'améliorations");
  if (has('function ShopService')) add('Boutique', 'ServerScriptService/ShopService.lua', 'Boosts, packs de devise et GamePass');
  if (has('function RebirthService')) add('Rebirth', 'ServerScriptService/RebirthService.lua', 'Réinitialisation contre multiplicateur permanent');
  if (has('function WorldService')) add('Mondes', 'ServerScriptService/WorldService.lua', 'Déblocage et téléportation entre mondes');
  if (has('function StateSync')) add('Synchronisation client/serveur', 'ServerScriptService/StateSync.lua', 'RemoteEvents validés côté serveur');
  if (has('GenreService.onClick')) add('Gameplay du genre', 'ServerScriptService/GenreService.lua', 'Boucle de jeu principale et remotes dédiés');
  if (has('RateLimit')) add('Anti-triche / limitation', 'ReplicatedStorage/Shared/RateLimit.lua', 'Limitation de requêtes par joueur');
  if (has('local HUD')) add('Interface HUD', 'StarterPlayer/StarterPlayerScripts/HUD.lua', 'HUD complet (devise, améliorations, boutique, mondes, rebirth)');
  if (has('Effects.spawnBurst')) add('Animations et effets', 'StarterPlayer/StarterPlayerScripts/Effects.lua', 'Effets néon au clic, notifications et transitions');
  return systems;
}

/** Construit le ZIP téléchargeable d'un projet (fichiers + place .rbxlx). */
export function projectZip(project) {
  const entries = [];
  for (const file of project.files) {
    entries.push({ name: `${sanitizeName(project.name)}/${file.path}`, data: Buffer.from(file.source, 'utf8') });
  }
  if (project.place) {
    entries.push({ name: `${sanitizeName(project.name)}/place/${sanitizeName(project.name)}.rbxlx`, data: Buffer.from(project.place, 'utf8') });
  }
  entries.push({ name: `${sanitizeName(project.name)}/README.md`, data: Buffer.from(buildReadme(project), 'utf8') });
  return createZip(entries);
}

export function sanitizeName(name) {
  const cleaned = String(name || 'RobloxGame')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 _-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  return cleaned || 'RobloxGame';
}

function buildReadme(project) {
  return `# ${project.name}

${project.description}

- Genre : ${project.genreLabel}
- Généré le : ${new Date(project.createdAt || Date.now()).toISOString()}
- Fichiers : ${project.files.length} (${project.stats.lines} lignes Luau)
- Pièces 3D : ${project.stats.parts}
- Erreurs de vérification restantes : ${project.errors}

## Installation rapide (Roblox Studio)

1. Ouvre Roblox Studio et crée une nouvelle place vide.
2. Importe le fichier \`place/${sanitizeName(project.name)}.rbxlx\` via File > Open from File (ou importe le contenu du dossier \`src/\` manuellement).
3. Active **Game Settings > Security > Studio Access to API Services** pour la sauvegarde DataStore.
4. Publie le jeu (Game Settings > Permissions) puis teste en partie locale + en ligne.

## Installation manuelle / Rojo

- Le dossier \`src/\` respecte la structure Roblox : \`ReplicatedStorage/Shared\`, \`ServerScriptService\`, \`StarterPlayer/StarterPlayerScripts\`, \`StarterGui\`, \`ServerStorage/Models\`.
- \`default.project.json\` permet de synchroniser avec Rojo 7.
- Le détail de chaque système est dans \`docs/CONCEPT.md\`, les instructions complètes dans \`docs/INSTALLATION.md\`.
`;
}

export { getProject };
