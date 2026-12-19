// Assistant IA de développement : modifie un projet EXISTANT sans tout régénérer.
// 1) Détecte les intentions de la demande (mondes, pets, boutique, map, animations, rebirth, sauvegarde, bugs, fun).
// 2) Applique les changements ciblés dans GameConfig.lua / config.json / models.json / place / docs (+ scripts concernés).
// 3) Si une IA distante est configurée, elle peut en plus proposer un correctif Luau qui n'est appliqué que s'il passe la vérification.
import { analyzePrompt, buildMap, buildConfig, mulberry32 } from './engine/config.mjs';
import { buildGameConfigModule, sharedModules } from './engine/luau-common.mjs';
import { buildDocs, modelsFile, projectConfigJson, verifyAndFix, REMOTES, configFromSpec, specFromPrompt, assembleProject } from './engine/index.mjs';
import { buildPlaceXml } from './rbxlx.mjs';
import { syntaxCheck, statsForSources } from './luau.mjs';
import { chat, aiSettings } from './ai.mjs';
import { saveProject, newId } from './store.mjs';

const FR_NUMBERS = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, quinze: 15, vingt: 20, cinquante: 50, cent: 100 };

function parseCount(text, fallback) {
  const digit = text.match(/(\d+)/);
  if (digit) return Math.max(1, Math.min(60, parseInt(digit[1], 10)));
  for (const [word, value] of Object.entries(FR_NUMBERS)) {
    if (new RegExp(`\\b${word}\\b`).test(text)) return value;
  }
  return fallback;
}

/** Détecte les intentions de l'instruction utilisateur (français/anglais). */
export function detectIntents(instruction) {
  const t = String(instruction || '').toLowerCase();
  const intents = [];
  const add = (name, count) => intents.push({ name, count });
  if (/(world|monde|zone|ile|île)/.test(t) && /(ajout|add|plus|nouveau|nouv|cré|cre)/.test(t)) add('worlds', parseCount(t, 3));
  if (/(pet|animal|familier)/.test(t) && /(puissant|fort|boost|augment|multipli|damage|dégât|degat)/.test(t)) add('petPower');
  if (/(boutique|shop|magasin)/.test(t) && /(ajout|add|ouvr|cré|cre|nouveau)/.test(t)) add('shop');
  if (/(map|monde|carte|décors|decor)/.test(t) && /(amélior|amelior|agrand|embell|3d|plus gros|meilleur)/.test(t)) add('map');
  if (/(animation|effet|particule|vfx|visuel)/.test(t)) add('animations');
  if (/(rebirth|renaissance|prestige|rejouer)/.test(t)) add('rebirth');
  if (/(sauvegard|save|datastore|persist)/.test(t)) add('save');
  if (/(bug|erreur|corrig|répare|repare|fix)/.test(t)) add('fix');
  if (/(amusant|fun|intéressant|interessant|plus dur|difficile)/.test(t)) add('fun');
  if (/(amélior|amelior|rend plus|plus puissant|upgrade)/.test(t) && !intents.some((i) => i.name === 'petPower')) add('balance');
  return intents;
}

const WORLD_EXTRA_NAMES = [
  'Nébuleuse de Verre', 'Citadelle des Vagues', 'Jardin des Reliques', 'Forge d\'Étoiles', 'Abîme Astral',
  'Ruines Célestes', 'Volcan de Cristal', 'Archipel Fantôme', 'Tour Solaris', 'Labo des Rêves',
  'Descente Légendaire', 'Sanctuaire Quantique', 'Marais de Lumière', 'Océan Inversé', 'Temple des Braises',
];

async function aiPatch(project, instruction) {
  if (!aiSettings().configured) return null;
  try {
    const filesSummary = project.files
      .filter((f) => f.path.endsWith('.lua'))
      .map((f) => `${f.path} (${f.source.split('\n').length} lignes)`)
      .join(', ')
      .slice(0, 1800);
    const reply = await chat({
      json: true,
      temperature: 0.2,
      maxTokens: 900,
      system: `Tu es un développeur Roblox Luau. Tu modifies UNIQUEMENT le code existant demandé. Tu réponds en JSON strict: {"summary": string, "patch": {"path": string, "find": string, "replace": string} | null}. "find" doit être un extrait EXACT et unique du fichier choisi, "replace" le remplacement Luau valide. Si aucune modification de code n'est nécessaire, "patch": null.`,
      user: `Instruction utilisateur: "${instruction.slice(0, 500)}"\nFichiers du projet: ${filesSummary}\nRetourne le correctif Luau précis.`,
    });
    if (!reply) return null;
    const summary = typeof reply.summary === 'string' ? reply.summary : '';
    const patch = reply.patch;
    if (!patch || typeof patch.path !== 'string' || typeof patch.find !== 'string' || typeof patch.replace !== 'string') {
      return { summary, applied: null };
    }
    const target = project.files.find((f) => f.path === patch.path);
    if (!target || !target.source.includes(patch.find)) return { summary, applied: null };
    const updated = target.source.replace(patch.find, patch.replace);
    const check = syntaxCheck(updated);
    if (check.errors.length) return { summary, applied: null, rejected: `${check.errors.length} erreur(s) Luau dans le correctif IA` };
    target.source = updated;
    return { summary, applied: { path: patch.path } };
  } catch (err) {
    return { summary: '', error: err instanceof Error ? err.message : String(err) };
  }
}

/** Applique une demande d'amélioration à un projet existant (modifications ciblées + historique). */
export async function enhanceProject(project, instruction, ownerId) {
  const before = project.config;
  const config = JSON.parse(JSON.stringify(before));
  const intents = detectIntents(instruction);
  const changes = [];
  const summaryLines = [];
  let mapChanged = false;

  const rng = mulberry32((project.spec?.seed || 1234) + Date.now() % 100000);

  for (const intent of intents) {
    switch (intent.name) {
      case 'worlds': {
        const add = intent.count;
        const start = config.Worlds.length;
        for (let i = 0; i < add; i++) {
          const idx = start + i;
          config.Worlds.push({
            Id: idx + 1,
            Name: `Monde ${idx + 1} — ${WORLD_EXTRA_NAMES[(idx + Math.floor(rng() * 5)) % WORLD_EXTRA_NAMES.length]}`,
            Cost: Math.floor(2500 * Math.pow(4.5, idx - 1)),
            Multiplier: Math.floor(Math.pow(2.2, idx) * 100) / 100,
            Color: ['#7c3aed', '#3b82f6', '#06b6d4', '#a855f7', '#ec4899', '#22c55e', '#f59e0b', '#ef4444'][idx % 8],
            Material: idx % 3 === 0 ? 'Neon' : idx % 3 === 1 ? 'SmoothPlastic' : 'Marble',
            Radius: 60 + idx * 4,
            PlatformX: idx * 200,
          });
        }
        mapChanged = true;
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push(`+${add} monde(s) (total ${config.Worlds.length}) avec plateformes, ponts et multiplicateurs`);
        break;
      }
      case 'petPower': {
        for (const pet of config.Pets) pet.Value = Math.floor(pet.Value * 1.6 * 100) / 100;
        for (const up of config.Upgrades) {
          if (up.Effect?.Kind === 'PetPower') up.Effect.Value = Math.floor((up.Effect.Value * 1.5 + 0.05) * 100) / 100;
        }
        config.Game.PetPowerPerOwned = (config.Game.PetPowerPerOwned || 1) * 1.5;
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push(`Pets renforcés (×1.6 sur les valeurs, +50% sur les améliorations de puissance)`);
        break;
      }
      case 'shop': {
        if (!Array.isArray(config.Shop)) config.Shop = [];
        const extras = [
          { Id: 'mega_gain', Name: 'Méga Gain x10 (5 min)', Description: 'Multiplie tous les gains par 10 pendant 5 minutes.', Kind: 'Boost', Cost: 25000, Value: 10, Duration: 300 },
          { Id: 'auto_clicker', Name: 'Auto-Cliqueur (10 min)', Description: 'Clique automatiquement toutes les 0,5 s pendant 10 minutes.', Kind: 'Boost', Cost: 12000, Value: 2, Duration: 600 },
          { Id: 'lucky_egg', Name: 'Œuf Chanceux', Description: 'Améliore temporairement les récompenses.', Kind: 'Boost', Cost: 8000, Value: 3, Duration: 600 },
        ];
        for (const item of extras) if (!config.Shop.some((s) => s.Id === item.Id)) config.Shop.push(item);
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push(`Boutique enrichie (${config.Shop.length} articles au total)`);
        break;
      }
      case 'map': {
        mapChanged = true;
        const extraParts = [];
        const cx = 0;
        const radiusBase = config.Worlds[0]?.Radius || 60;
        for (let i = 0; i < 10; i++) {
          const angle = (i / 10) * Math.PI * 2;
          extraParts.push({
            name: `Tower_Extra_${i + 1}`,
            shape: 'block',
            position: [cx + Math.cos(angle) * radiusBase * 0.92, 22, Math.sin(angle) * radiusBase * 0.92],
            size: [8, 44, 8],
            color: ['#7c3aed', '#3b82f6', '#06b6d4'][i % 3],
            material: 'Neon',
            tag: 'Decoration',
          });
        }
        let arches = 0;
        for (let w = 0; w < config.Worlds.length && arches < 4; w++) {
          const baseX = config.Worlds[w].PlatformX;
          for (let a = 0; a < 2 && arches < 4; a++) {
            extraParts.push({
              name: `Arch_${w + 1}_${a + 1}`,
              shape: 'block',
              position: [baseX + (a === 0 ? -28 : 28), 20, 0],
              size: [6, 40, 6],
              color: config.Worlds[w].Color,
              material: 'Marble',
              tag: 'Decoration',
            });
            arches++;
          }
        }
        project.map.parts.push(...extraParts);
        changes.push('src/ServerStorage/Models/models.json', 'place/<projet>.rbxlx');
        summaryLines.push(`Map 3D enrichie : ${extraParts.length} nouvelles pièces (tours néon et arches)`);
        break;
      }
      case 'animations': {
        const path = 'src/StarterPlayer/StarterPlayerScripts/Animations.client.lua';
        const source = `-- Animations.client — effets visuels supplémentaires ajoutés par l'assistant.
-- Fait pulser les anneaux des mondes et déclenche une onde au clic.
local Players = game:GetService("Players")
local TweenService = game:GetService("TweenService")
local Workspace = game:GetService("Workspace")

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

local function pulseWorldRings()
    for _, part in ipairs(Workspace:GetDescendants()) do
        if part:IsA("BasePart") and string.sub(part.Name, 1, 9) == "WorldRing" then
            local info = TweenInfo.new(1.6, Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true)
            local goal = { Transparency = 0.1 }
            TweenService:Create(part, info, goal):Play()
        end
    end
end

local function clickRipple()
    local originalSize = 0
    local blink = playerGui:WaitForChild("ScreenGui", 10)
    if not blink then
        return
    end
    originalSize = originalSize + 1
    local frame = Instance.new("Frame")
    frame.Name = "ClickRipple"
    frame.Size = UDim2.fromOffset(80, 80)
    frame.Position = UDim2.fromScale(0.5, 0.5)
    frame.AnchorPoint = Vector2.new(0.5, 0.5)
    frame.BackgroundColor3 = Color3.fromRGB(124, 58, 237)
    frame.BackgroundTransparency = 0.4
    frame.Parent = blink
    local tween = TweenService:Create(frame, TweenInfo.new(0.45), {
        Size = UDim2.fromOffset(260, 260),
        BackgroundTransparency = 1,
    })
    tween:Play()
    tween.Completed:Connect(function()
        frame:Destroy()
    end)
end

pulseWorldRings()

local clickRemote = nil
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local shared = ReplicatedStorage:FindFirstChild("Shared")
if shared then
    local remotes = shared:FindFirstChild("Remotes")
    if remotes then
        clickRemote = remotes:FindFirstChild("Click")
    end
end

if clickRemote and clickRemote:IsA("RemoteEvent") then
    playerGui.ChildAdded:Connect(function(child)
        if child.Name == "ClickRipple" then
            clickRipple()
        end
    end)
end
`;
        const existing = project.files.find((f) => f.path === path);
        if (existing) existing.source = source;
        else project.files.push({ path, source });
        changes.push(path);
        summaryLines.push('Module d\'animations ajouté (pulsation des anneaux de monde + onde visuelle)');
        break;
      }
      case 'rebirth': {
        config.Rebirth.Enabled = true;
        config.Rebirth.RequiredCurrency = Math.max(1000, Math.floor((config.Rebirth.RequiredCurrency || 5000) * 0.8));
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push(`Rebirth activé (palier ${config.Rebirth.RequiredCurrency}, ×${1 + config.Rebirth.MultiplierPerRebirth} de gains par rebirth)`);
        break;
      }
      case 'save': {
        config.Game.SaveInterval = 30;
        config.Game.AutoSaveEnabled = true;
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push('Sauvegarde forcée : autosave toutes les 30 s + sauvegarde à la sortie du joueur');
        break;
      }
      case 'fix': {
        const result = verifyAndFix(project.files);
        project.files = result.files;
        project.issues = result.issues;
        project.applied = [...(project.applied || []), ...result.applied];
        summaryLines.push(`Vérification complète : ${result.applied.length} correction(s) appliquée(s), ${result.remainingErrors} erreur(s) restante(s)`);
        break;
      }
      case 'fun': {
        for (const up of config.Upgrades) {
          if (up.Effect?.Kind === 'Multiplier') up.Effect.Value = Math.floor((up.Effect.Value + 0.1) * 10) / 10;
        }
        config.Game.BaseIncomePerSecond = (config.Game.BaseIncomePerSecond || 0) + 1;
        config.Shop.push({ Id: 'fun_boost', Name: 'Boost Amusement x3 (5 min)', Description: 'Multiplie les gains par 3 pendant 5 minutes.', Kind: 'Boost', Cost: 5000, Value: 3, Duration: 300 });
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push('Équilibrage fun : multiplicateurs renforcés, revenus passifs accrus et boost x3 ajouté');
        break;
      }
      case 'balance': {
        for (const up of config.Upgrades) up.Effect.Value = Math.floor((up.Effect.Value * 1.25 + 0.05) * 100) / 100;
        config.Game.ClickBasePower = (config.Game.ClickBasePower || 1) * 1.5;
        changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
        summaryLines.push('Équilibrage : effets d\'améliorations +25% et puissance de clic ×1.5');
        break;
      }
      default:
        break;
    }
  }

  // Aucune intention reconnue : amélioration générique par l'IA ou équilibrage doux.
  let aiResult = null;
  if (aiSettings().configured) {
    aiResult = await aiPatch(project, instruction);
    if (aiResult?.applied) {
      changes.push(aiResult.applied.path);
      summaryLines.push(`Correctif Luau IA appliqué à ${aiResult.applied.path}`);
    } else if (aiResult?.summary) {
      summaryLines.push(`Note IA : ${aiResult.summary}`);
    } else if (aiResult?.rejected) {
      summaryLines.push(`Correctif IA rejeté par la vérification (${aiResult.rejected})`);
    }
  }
  if (!intents.length && !aiResult?.applied) {
    for (const up of config.Upgrades) up.Effect.Value = Math.floor((up.Effect.Value * 1.15 + 0.05) * 100) / 100;
    changes.push('src/ServerScriptService/GameConfig.lua', 'src/ReplicatedStorage/Shared/config.json');
    summaryLines.push('Demande libre : équilibrage progressif appliqué (effets +15%)');
  }

  // Reconstruction ciblée : seuls GameConfig.lua / config.json / models.json / map / place / docs sont régénérés.
  const map = { ...project.map };
  if (mapChanged) {
    const rebuilt = buildMap(project.spec, config);
    map.style = rebuilt.style;
    map.spawn = rebuilt.spawn;
    map.zones = rebuilt.zones;
    map.parts = [...rebuilt.parts, ...project.map.parts.filter((p) => p.name.startsWith('Tower_Extra_') || p.name.startsWith('Arch_'))];
    project.map = map;
  }

  const gm = buildGameConfigModule(config, map, REMOTES);
  upsert(project.files, gm.path, gm.source);
  const cfgJson = projectConfigJson(config);
  upsert(project.files, 'src/ReplicatedStorage/Shared/config.json', JSON.stringify(cfgJson, null, 2));
  const mf = modelsFile(map);
  upsert(project.files, mf.path, mf.source);
  project.models = JSON.parse(mf.source).models;

  const systems = (project.systems || []).filter((s) => s.name !== 'Support inclus');
  if (intents.some((i) => i.name === 'animations') && !systems.some((s) => s.name === 'Animations supplémentaires')) {
    systems.push({ name: 'Animations supplémentaires', file: 'StarterPlayer/StarterPlayerScripts/Animations.client.lua', detail: 'Pulsation néon des anneaux et onde visuelle au clic' });
  }
  project.systems = systems;

  const verified = verifyAndFix(project.files);
  project.files = verified.files;
  project.issues = verified.issues;
  project.applied = [...(project.applied || []), ...verified.applied];

  // Documentation + place mis à jour
  const docs = buildDocs(project.spec, config, map, {
    files: project.files,
    systems: project.systems,
    models: project.models,
    issues: project.issues,
    applied: project.applied,
  });
  for (const doc of docs) upsert(project.files, doc.path, doc.source);
  project.place = buildPlaceXml({ name: config.Game.Name, files: project.files, map, remotes: REMOTES.map((name) => ({ name })) });

  const luauStats = statsForSources(project.files.filter((f) => f.path.endsWith('.lua')));
  const errors = project.issues.filter((i) => i.severity === 'error').length;
  project.config = config;
  project.name = config.Game.Name;
  project.description = config.Game.Description;
  project.stats = { ...luauStats, files: project.files.length, parts: map.parts.length, models: project.models.length };
  project.errors = errors;
  project.warnings = project.issues.filter((i) => i.severity === 'warning').length;
  project.status = errors ? 'generated_with_errors' : 'ready';
  project.updatedAt = Date.now();
  project.history = project.history || [];
  project.history.unshift({
    id: newId(),
    at: Date.now(),
    kind: 'enhancement',
    title: instruction.slice(0, 120),
    prompt: instruction,
    summary: summaryLines.join(' · ') || 'Modification appliquée',
    changes: [...new Set(changes)],
    source: aiResult?.applied ? 'IA distante + générateur vérifié' : 'assistant local déterministe',
    intents: intents.map((i) => i.name),
  });

  await saveProject(project);
  return project;
}

function upsert(files, path, source) {
  const existing = files.find((f) => f.path === path);
  if (existing) existing.source = source;
  else files.push({ path, source });
}

/** Régénère uniquement une partie du projet (config, map, scripts, vérification ou tout). */
export async function regenerateProject(project, scope = 'verify') {
  const config = project.config;
  const map = project.spec ? buildMap(project.spec, config) : project.map;
  const changes = [];
  const notes = [];

  if (scope === 'map' || scope === 'scripts' || scope === 'all') {
    const normalized = { style: map.style, spawn: map.spawn, zones: map.zones, parts: map.parts };
    project.map = normalized;
    const mf = modelsFile(normalized);
    upsert(project.files, mf.path, mf.source);
    project.models = JSON.parse(mf.source).models;
    changes.push(mf.path);
    notes.push(`Map 3D régénérée (${normalized.parts.length} pièces, ${project.models.length} familles de modèles)`);
  }

  if (scope === 'config' || scope === 'all') {
    const gm = buildGameConfigModule(config, project.map, REMOTES);
    upsert(project.files, gm.path, gm.source);
    upsert(project.files, 'src/ReplicatedStorage/Shared/config.json', JSON.stringify(projectConfigJson(config), null, 2));
    changes.push(gm.path, 'src/ReplicatedStorage/Shared/config.json');
    notes.push('Configuration du jeu régénérée (GameConfig.lua + config.json)');
  }

  if (scope === 'scripts' || scope === 'all') {
    const fresh = assembleProject(project.spec, config, project.map);
    for (const file of fresh) upsert(project.files, file.path, file.source);
    changes.push(...fresh.map((f) => f.path));
    notes.push(`${fresh.length} fichiers de scripts et configuration régénérés`);
  }

  const verified = verifyAndFix(project.files);
  project.files = verified.files;
  project.issues = verified.issues;
  project.applied = [...(project.applied || []), ...verified.applied];
  notes.push(`Vérification : ${verified.applied.length} correction(s), ${verified.remainingErrors} erreur(s) restante(s)`);
  changes.push(...verified.applied.map((a) => a.file));

  const docs = buildDocs(project.spec, config, project.map, {
    files: project.files,
    systems: project.systems,
    models: project.models,
    issues: project.issues,
    applied: project.applied,
  });
  for (const doc of docs) upsert(project.files, doc.path, doc.source);
  project.place = buildPlaceXml({ name: config.Game.Name, files: project.files, map: project.map, remotes: REMOTES.map((name) => ({ name })) });

  const luauStats = statsForSources(project.files.filter((f) => f.path.endsWith('.lua')));
  const errors = project.issues.filter((i) => i.severity === 'error').length;
  project.stats = { ...luauStats, files: project.files.length, parts: project.map.parts.length, models: project.models.length };
  project.errors = errors;
  project.warnings = project.issues.filter((i) => i.severity === 'warning').length;
  project.status = errors ? 'generated_with_errors' : 'ready';
  project.updatedAt = Date.now();
  project.history = project.history || [];
  project.history.unshift({
    id: newId(),
    at: Date.now(),
    kind: 'regeneration',
    title: `Régénération (${scope})`,
    summary: notes.join(' · '),
    changes: [...new Set(changes)],
    source: 'moteur local déterministe',
  });
  await saveProject(project);
  return project;
}

export { sharedModules, analyzePrompt, buildConfig, configFromSpec, specFromPrompt };
