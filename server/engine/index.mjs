// Assembleur de projet : transforme une spécification en projet Roblox complet et cohérent,
// puis le vérifie et l'auto-corrige.
import { analyzePrompt, buildConfig, buildMap, toLua } from './config.mjs';
import { buildGameConfigModule, buildNetModule, sharedModules, serverCommonModules, buildServerMain } from './luau-common.mjs';
import { clientModules } from './luau-client.mjs';
import { buildGenreModule } from './luau-gameplay.mjs';
import { buildPlaceXml } from '../rbxlx.mjs';
import { verifyFiles, autoFixSource, classNameForPath, statsForSources } from '../luau.mjs';

export const REMOTES = ['Click', 'BuyUpgrade', 'BuyShopItem', 'SetWorld', 'BuyPet', 'BuyBase', 'CollectBase', 'Rebirth', 'RequestState', 'State', 'Notify'];

const GENRE_LABELS = {
  clicker: 'Clicker 3D',
  simulator: 'Simulateur',
  tycoon: 'Tycoon multijoueur',
  survival: 'Survie',
  obby: 'Obby / Parkour',
  generic: 'Aventure',
};

export function specFromPrompt(prompt) {
  return analyzePrompt(String(prompt || '').trim());
}

export function configFromSpec(spec) {
  const config = buildConfig(spec);
  const map = buildMap(spec, config);
  return { config, map };
}

/** Dérive la liste des modèles 3D (familles de pièces) utilisés par la map générée. */
export function deriveModels(parts = []) {
  const families = [
    { key: 'World', name: 'Plateformes de monde', description: 'cylindres de plateforme par monde, anneaux néon et colonnes lumineuses' },
    { key: 'Wall', name: 'Murs destructibles', description: 'blocs à points de vie que les joueurs brisent au clic' },
    { key: 'Base', name: 'Bases de tycoon', description: 'plateaux de base achetables avec caisses de revenus' },
    { key: 'Stage', name: 'Étages de parkour', description: 'plateformes d\'étapes avec points de contrôle' },
    { key: 'Shelter', name: 'Abris anti-tsunami', description: 'plateformes surélevées qui protègent des vagues' },
    { key: 'HazardZone', name: 'Zones de danger', description: 'surfaces qui blessent ou ralentissent le joueur' },
    { key: 'Decoration', name: 'Décorations', description: 'colonnes, arches et panneaux décoratifs néon' },
    { key: 'Bridge', name: 'Passerelles', description: 'ponts reliant les mondes entre eux' },
    { key: 'Sign', name: 'Panneau du jeu', description: 'panneau affichant le nom du jeu' },
  ];
  const models = [];
  for (const family of families) {
    const matched = parts.filter((p) => String(p.tag || '').startsWith(family.key));
    if (matched.length) {
      models.push({ name: family.name, key: family.key, count: matched.length, description: family.description, parts: matched.slice(0, 3).map((p) => p.name) });
    }
  }
  return models;
}

/** Construit tous les fichiers du projet (scripts Luau, config JSON, modèles, docs, place). */
export function assembleProject(spec, config, map) {
  const files = [];
  const push = (entry) => files.push(entry);

  push(buildGameConfigModule(config, map, REMOTES));
  push(buildNetModule(REMOTES));
  for (const f of sharedModules()) push(f);
  for (const f of serverCommonModules()) push(f);

  const genre = buildGenreModule(spec, config);
  push(genre.file);
  push(buildServerMain(genre.name));
  for (const f of clientModules()) push(f);

  // Dossier de configuration / données du projet
  push({ path: 'src/ReplicatedStorage/Shared/config.json', source: JSON.stringify(projectConfigJson(config), null, 2) });

  // Rojo
  push({ path: 'default.project.json', source: rojoProject() });

  return files;
}

export function projectConfigJson(config) {
  return { Game: config.Game, Worlds: config.Worlds, Upgrades: config.Upgrades, Shop: config.Shop, Pets: config.Pets, Bases: config.Bases, Rebirth: config.Rebirth, Walls: config.Walls, Waves: config.Waves, ObbyStages: config.ObbyStages, Remotes: REMOTES };
}

/** Fichier de données des modèles 3D + géométrie de la map. */
export function modelsFile(map) {
  return { path: 'src/ServerStorage/Models/models.json', source: JSON.stringify({ models: deriveModels(map.parts), parts: map.parts, zones: map.zones, style: map.style }, null, 2) };
}

/** Contexte de vérification Luau (remotes + modules partagés disponibles). */
export function luauContext(files) {
  const modules = new Set(
    files
      .map((f) => f.path)
      .filter((p) => p.startsWith('src/ReplicatedStorage/Shared/') && p.endsWith('.lua'))
      .map((p) => p.split('/').pop().replace(/\.lua$/, '')),
  );
  return { remotes: REMOTES, modules };
}

function rojoProject() {
  return JSON.stringify(
    {
      name: 'RobloxAIGame',
      tree: {
        $className: 'DataModel',
        ReplicatedStorage: {
          $className: 'ReplicatedStorage',
          Shared: { $path: 'src/ReplicatedStorage/Shared' },
        },
        ServerScriptService: { $path: 'src/ServerScriptService' },
        ServerStorage: { $path: 'src/ServerStorage' },
        StarterPlayer: {
          $className: 'StarterPlayer',
          StarterPlayerScripts: { $path: 'src/StarterPlayer/StarterPlayerScripts' },
          StarterCharacterScripts: { $path: 'src/StarterPlayer/StarterCharacterScripts' },
        },
        StarterGui: { $path: 'src/StarterGui' },
        Workspace: { $className: 'Workspace' },
      },
    },
    null,
    2,
  );
}

/** Vérification + auto-correction en boucle courte (2 passes max). */
export function verifyAndFix(files) {
  const context = luauContext(files);
  let current = files.map((f) => ({ ...f }));
  let first = verifyFiles(current, context);
  const applied = [];

  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    const fixableFiles = new Set(first.issues.filter((i) => i.fixable).map((i) => i.file));
    if (!fixableFiles.size) break;
    current = current.map((f) => {
      if (!fixableFiles.has(f.path)) return f;
      const { text, applied: fixes } = autoFixSource(f.path, f.source);
      if (text !== f.source) {
        changed = true;
        applied.push({ file: f.path, fixes });
        return { ...f, source: text };
      }
      return f;
    });
    if (!changed) break;
    first = verifyFiles(current, context);
  }

  const issues = first.issues;
  const errors = issues.filter((i) => i.severity === 'error');
  return {
    files: current,
    issues,
    applied,
    errors: errors.length,
    warnings: issues.length - errors.length,
    clean: errors.length === 0,
  };
}

export function buildDocs(spec, config, map, extra = {}) {
  const models = deriveModels(map.parts);
  const structure = [];
  const byService = new Map();
  for (const f of extra.files || []) {
    if (!classNameForPath(f.path)) continue;
    const parts = f.path.split('/');
    const service = parts[1] || 'racine';
    if (!byService.has(service)) byService.set(service, []);
    byService.get(service).push(f.path);
  }
  structure.push('RobloxStudio (DataModel)');
  for (const [service, list] of byService) {
    structure.push(`├─ ${service}`);
    list.sort().forEach((p, i) => structure.push(`│  ${i === list.length - 1 ? '└─' : '├─'} ${p.split('/').slice(2).join('/')}`));
  }

  const concept = `# ${config.Game.Name} — Concept du jeu

**Genre :** ${config.Game.GenreLabel}
**Devise :** ${config.Game.CurrencyName} (${config.Game.CurrencyIcon})
**Prompt d'origine :** ${spec.prompt}

## Concept
${config.Game.Tagline}

${config.Game.Description}

## Boucle de gameplay
${config.Game.CoreLoop.map((l, i) => `${i + 1}. ${l}`).join('\n')}

## Objectifs du joueur
${config.Game.Objectives.map((l) => `- ${l}`).join('\n')}

## Progression
- Niveaux d'amélioration : ${config.Upgrades.length} améliorations (${config.Upgrades.map((u) => u.Name).join(', ')})
- Mondes / zones : ${config.Worlds.length} (${config.Worlds.map((w) => w.Name).slice(0, 8).join(', ')}${config.Worlds.length > 8 ? '…' : ''})
- Renaissance : ${config.Rebirth.Enabled ? `disponible à partir du palier ${config.Rebirth.RequiredLevel}, bonus x${config.Rebirth.Multiplier}` : 'désactivée'}
- Mondes max : ${config.Game.MaxWorlds}
${config.Pets.length ? `- Pets : ${config.Pets.length} creatures (${config.Pets.map((p) => p.Name).slice(0, 10).join(', ')}${config.Pets.length > 10 ? '…' : ''})` : '- Pets : aucun pour ce genre'}
${config.Bases.length ? `- Bases (tycoon) : ${config.Bases.length} paliers de base` : ''}
${config.Walls.length ? `- Murs à casser : ${config.Walls.length} murs avec points de vie et récompenses` : ''}
${config.Waves.length ? `- Vagues : ${config.Waves.length} vagues de tsunamis successives` : ''}
${config.ObbyStages.length ? `- Étages : ${config.ObbyStages.length} étages de parkour` : ''}

## Multijoueur
- Serveur autoritaire : toutes les récompenses et sauvegardes sont calculées côté serveur (les RemoteEvents valident chaque action avec un rate-limit).
- Classements leaderstats : ${config.Game.CurrencyName}, Renaissance, Monde.
- Monde partagé : les joueurs voient ${config.Walls.length ? 'les murs se briser' : 'les autres joueurs progresser'} en temps réel ; les vagues de tsunami blessent tous les joueurs exposés.
- Synchronisation d'état toutes les 2 secondes vers les interfaces client.

## Sauvegarde
- DataStoreService (clé par joueur, ${config.Game.Name}) avec autosave périodique, sauvegarde sur PlayerRemoving et repli mémoire si les API Services sont désactivées dans Studio.
- Données sauvegardées : monnaie, améliorations, mondes débloqués, pets, bases, murs brisés, étages, renaissances, statistiques.

## Objets et modèles 3D
Style de map : **${map.style}** — ${map.parts.length} pièces générées, ${models.length} familles de modèles réutilisables.
${models.map((m) => `- **${m.name}** (${m.count} pièces) : ${m.description}`).join('\n')}

## Interface (Roblox)
- HUD complet : barre de monnaie, boutons clic, boutique, améliorations, mondes, pets, bases, renaissance, classement.
- Notifications animées, effets de clic et particules.

## Fichiers du projet
${extra.files.filter((f) => classNameForPath(f.path)).map((f) => `- \`${f.path}\``).join('\n')}

## Structure des dossiers Roblox Studio
\`\`\`
${structure.join('\n')}
\`\`\`
`;

  const install = `# Installation dans Roblox Studio

## Option A — Ouvrir la place générée (la plus simple)
1. Téléchargez l'archive du projet (\`${config.Game.Name}-project.zip\`).
2. Décompressez-la.
3. Ouvrez \`${config.Game.Name}.rbxlx\` avec Roblox Studio (double-clic ou \`Fichier → Ouvrir depuis un fichier\`).
4. Activez la sauvegarde : \`Affichage → Explorateur\`, clic droit sur \`ServerScriptService\` → \`Programmation de service\`… ou \`Jeu → Paramètres → Sécurité → Autoriser l'accès aux API Services\` (Studio Access to API Services).
5. Appuyez sur \`F1\` / bouton \`Jouer\` pour tester en local. Le jeu se construit automatiquement (map, remotes, sauvegarde).
6. Pour publier : \`Fichier → Publier dans Roblox\`.

## Option B — Utiliser Rojo (synchronisation des fichiers .lua)
1. Installez Rojo (VS Code + extension Rojo, ou CLI \`aftman install\`).
2. À la racine du projet : \`rojo serve\`.
3. Dans Roblox Studio, installez le plugin Rojo puis cliquez sur \`Connect\`.
4. Le fichier \`default.project.json\` place les scripts dans les bons services :
   - \`src/ReplicatedStorage/Shared\` → ReplicatedStorage.Shared (modules partagés)
   - \`src/ServerScriptService\` → ServerScriptService
   - \`src/StarterPlayer/StarterPlayerScripts\` → StarterPlayer.StarterPlayerScripts
5. La map est construite par \`MapBuilder\` au démarrage si \`RBG_Map\` n'existe pas.

## Option C — Copier les scripts à la main
Créez dans Roblox Studio l'arborescence suivante et collez chaque fichier en respectant son nom
(\`.server.lua\` → Script, \`.client.lua\` → LocalScript, \`.lua\` → ModuleScript) :

\`\`\`
${structure.join('\n')}
\`\`\`

Le script serveur \`Main.server.lua\` crée automatiquement les RemoteEvents déclarés dans \`Net.names\`.

## Vérification après ouverture
- Dans la fenêtre \`Sortie\` de Studio, vous devez voir : \`[RBG] ${config.Game.Name} (${config.Game.GenreLabel}) démarré\`.
- Le HUD apparaît à l'écran ; cliquez sur \`CLIQUEZ !\` pour gagner de la ${config.Game.CurrencyName}.
- Testez la sauvegarde avec l'option « API Services » activée.

## Limites importantes à connaître
- Ce projet est un **projet de jeu complet** (scripts, systèmes, UI, map, sauvegarde) prêt à ouvrir dans Roblox Studio **et à tester**, mais il n'a pas été exécuté dans Roblox Studio par la plateforme : la première ouverture dans Studio reste l'étape de validation finale.
- Les modèles 3D sont générés en géométrie procédurale (Parts/MeshParts colorées) : ils sont jouables mais stylisés, pas des assets sculptés. Remplacez-les par vos propres modèles Meshpart/rig dans \`RBG_Map\` si besoin.
- Les animations sont procédurales (particules, tween, mouvement de caméra/HUD) et non des animations de rig téléchargées.
- Pubs, passes de jeu, classements mondiaux et export au format \`.rbxl\` binaire ne sont pas générés : Roblox Cloud impose de publier depuis Studio.
`;

  const readme = `# ${config.Game.Name}

${config.Game.Tagline}

## Contenu
- ${extra.stats?.scripts ?? 0} scripts Luau, ${extra.stats?.lines ?? 0} lignes de code
- ${config.Upgrades.length} améliorations, ${config.Worlds.length} mondes, ${config.Pets.length} pets, ${config.Bases.length} bases
- Map 3D : ${map.parts.length} pièces (${map.style})
- Place Roblox prête à ouvrir : \`${config.Game.Name}.rbxlx\`
- Export Rojo : \`default.project.json\`

## Démarrage rapide
\`\`\`
1. Ouvrir ${config.Game.Name}.rbxlx dans Roblox Studio
2. Activer les API Services (pour la sauvegarde)
3. Jouer (Play) — le jeu se construit tout seul
\`\`\`

Voir \`INSTALL.md\` pour les instructions détaillées et \`docs/CONCEPT.md\` pour le game design.

## Vérification
${extra.verification ? `- Erreurs Luau : ${extra.verification.errors}\n- Avertissements : ${extra.verification.warnings}\n- Auto-corrections appliquées : ${extra.verification.fixes}` : '- (non vérifié)'}
`;

  return [
    { path: 'README.md', source: readme },
    { path: 'INSTALL.md', source: install },
    { path: 'docs/CONCEPT.md', source: concept },
  ];
}

/** Pipeline complet de génération (sans étapes/IO : utilisé par le pipeline et les tests). */
export function generateProject(prompt) {
  const spec = specFromPrompt(prompt);
  const { config, map } = configFromSpec(spec);
  const rawFiles = assembleProject(spec, config, map);
  const rawWithModels = [...rawFiles, modelsFile(map)];
  const verified = verifyAndFix(rawWithModels);
  const stats = statsForSources(verified.files);
  const docs = buildDocs(spec, config, map, {
    files: verified.files,
    stats,
    verification: { errors: verified.errors, warnings: verified.warnings, fixes: verified.applied.length },
  });
  const files = [...verified.files, ...docs];
  const place = buildPlaceXml({
    name: config.Game.Name,
    files: verified.files,
    map,
    remotes: REMOTES.map((name) => ({ name })),
  });
  return {
    spec,
    config,
    map,
    remotes: REMOTES,
    files,
    place,
    issues: verified.issues,
    applied: verified.applied,
    stats,
    errors: verified.errors,
    warnings: verified.warnings,
  };
}

export { toLua, GENRE_LABELS };
