// Moteur local : analyse du prompt, configuration du jeu, plan de map et modèles 3D.
// Tout est déterministe (seed = prompt) pour qu'une même demande produise le même projet.

const PALETTE = ['#7c3aed', '#3b82f6', '#06b6d4', '#a855f7', '#ec4899', '#22c55e', '#f59e0b', '#ef4444'];
const MATERIALS = ['Neon', 'SmoothPlastic', 'Plastic', 'Metal', 'Glass', 'Marble', 'Slate', 'Concrete', 'Ice', 'Grass'];

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Sérialisation Lua
// ---------------------------------------------------------------------------
function luaString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '').replace(/\t/g, '\\t')}"`;
}

const IDENT_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function toLua(value, indent = 0) {
  const pad = '    '.repeat(indent);
  const innerPad = '    '.repeat(indent + 1);
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return luaString(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '{}';
    const items = value.map((item) => `${innerPad}${toLua(item, indent + 1)},`).join('\n');
    return `{\n${items}\n${pad}}`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '{}';
  const items = entries.map(([key, item]) => {
    const keyText = IDENT_KEY.test(key) ? key : `[${luaString(key)}]`;
    return `${innerPad}${keyText} = ${toLua(item, indent + 1)},`;
  }).join('\n');
  return `{\n${items}\n${pad}}`;
}

// ---------------------------------------------------------------------------
// Analyse du prompt
// ---------------------------------------------------------------------------
const GENRE_RULES = [
  {
    id: 'survival',
    label: 'Survie',
    keywords: ['survie', 'surviv', 'tsunami', 'vague', 'vagues', 'wave', 'waves', 'zombie', 'monstre', 'catastrophe', 'tempête', 'tempete', 'apocalypse', 'évasion', 'evasion'],
    currency: { name: 'Survivors', icon: '🌊' },
  },
  {
    id: 'tycoon',
    label: 'Tycoon',
    keywords: ['tycoon', 'base', 'bases', 'usine', 'entreprise', 'ferme', 'business', 'empire', 'mine', 'mines'],
    currency: { name: 'Dollars', icon: '💰' },
  },
  {
    id: 'clicker',
    label: 'Clicker 3D',
    keywords: ['clicker', 'clique', 'clic', 'clicks', 'click', 'forcer', 'force', 'murs', 'mur', 'wall', 'walls', 'casser', 'casse', 'taper'],
    currency: { name: 'Force', icon: '⚡' },
  },
  {
    id: 'simulator',
    label: 'Simulateur',
    keywords: ['simulateur', 'simulator', 'sim', 'pets', 'pet', 'animaux', 'compagnons', 'brainrot', 'brainrots', 'œufs', 'oeufs', 'monde', 'mondes', 'améliorations', 'ameliorations', 'upgrades'],
    currency: { name: 'Coins', icon: '🪙' },
  },
  {
    id: 'obby',
    label: 'Obby',
    keywords: ['obby', 'parcours', 'obstacle', 'obstacles', 'saut', 'sauts', 'checkpoint', 'parkour', 'labyrinthe'],
    currency: { name: 'Trophées', icon: '🏆' },
  },
];

const FEATURE_RULES = [
  { key: 'rebirth', words: ['rebirth', 'renaissance', 'renaître', 'renaitre', 'prestige'] },
  { key: 'shop', words: ['boutique', 'shop', 'magasin', 'boutique'] },
  { key: 'save', words: ['sauvegarde', 'sauvegarder', 'save', 'datastore'] },
  { key: 'pets', words: ['pets', 'pet', 'animaux', 'brainrot', 'brainrots', 'compagnons'] },
  { key: 'worlds', words: ['monde', 'mondes', 'world', 'worlds', 'dimension'] },
  { key: 'waves', words: ['vague', 'vagues', 'tsunami', 'wave', 'waves'] },
  { key: 'walls', words: ['mur', 'murs', 'wall', 'walls'] },
  { key: 'bases', words: ['base', 'bases'] },
  { key: 'particles', words: ['animation', 'animations', 'effet', 'effets', 'particule', 'effets visuels', 'vfx'] },
  { key: 'multiplayer', words: ['multijoueur', 'multiplayer', 'coop', 'coopératif', 'entre amis'] },
  { key: 'trading', words: ['échange', 'echange', 'trade', 'trading'] },
  { key: 'boss', words: ['boss', 'bosses', 'combat', 'ennemi', 'ennemis'] },
];

const COUNT_WORDS = {
  monde: 'worlds', mondes: 'worlds', world: 'worlds', worlds: 'worlds',
  pets: 'pets', pet: 'pets', brainrot: 'pets', brainrots: 'pets',
  mur: 'walls', murs: 'walls', wall: 'walls', walls: 'walls',
  vague: 'waves', vagues: 'waves', wave: 'waves', waves: 'waves',
  amelioration: 'upgrades', ameliorations: 'upgrades', amélioration: 'upgrades', améliorations: 'upgrades',
  upgrade: 'upgrades', upgrades: 'upgrades',
  base: 'bases', bases: 'bases',
  etage: 'stages', etages: 'stages', étage: 'stages', étages: 'stages', stage: 'stages', stages: 'stages', obstacle: 'stages', obstacles: 'stages',
};

export function analyzePrompt(prompt) {
  const text = String(prompt || '').trim();
  const lower = text.toLowerCase();
  const tokens = lower.split(/[^a-zà-ÿ0-9]+/).filter(Boolean);

  // 1. genre
  const scores = GENRE_RULES.map((rule) => {
    let score = 0;
    const hits = [];
    for (const kw of rule.keywords) {
      if (tokens.includes(kw) || lower.includes(kw)) {
        score += 2;
        hits.push(kw);
      }
    }
    return { rule, score, hits };
  }).sort((a, b) => b.score - a.score);

  let genre = scores[0].score > 0 ? scores[0].rule.id : 'simulator';
  // "brainrot" + "tsunami" → survie ; "simulateur de pets avec 10 mondes" → simulator
  if (scores[0].rule.id === 'simulator' && /tsunami|surviv|vague/.test(lower)) genre = 'survival';
  if (/clicker|clique|force/.test(lower) && /mur|wall|casser/.test(lower)) genre = 'clicker';

  const genreRule = GENRE_RULES.find((rule) => rule.id === genre);
  const recognizedKeywords = [...new Set(scores.flatMap((s) => s.hits))].slice(0, 12);

  // 2. quantités demandées
  const counts = {};
  for (const m of lower.matchAll(/(\d+)\s+([a-zà-ÿ]+)/g)) {
    const key = COUNT_WORDS[m[2]];
    if (key && !counts[key]) counts[key] = Math.min(Number(m[1]), 60);
  }
  if (/centaines?\s+d.?(améliorations|ameliorations|upgrades)/.test(lower)) counts.upgrades = 120;
  if (/dizaines?\s+d.?pets/.test(lower)) counts.pets = Math.max(counts.pets || 0, 24);

  // 3. fonctionnalités
  const features = {};
  for (const rule of FEATURE_RULES) {
    features[rule.key] = rule.words.some((word) => lower.includes(word));
  }
  features.save = true; // la sauvegarde est toujours générée
  if (genre === 'survival') features.waves = true;
  if (genre === 'obby') features.stages = true;
  if (['simulator', 'tycoon'].includes(genre)) features.pets = features.pets || genre === 'simulator';
  if (genre === 'clicker') features.walls = true;

  const title = deriveTitle(text, genre);
  return {
    prompt: text,
    genre,
    genreLabel: genreRule.label,
    currency: genreRule.currency,
    title,
    seed: hashString(text),
    keywords: recognizedKeywords,
    counts,
    features,
    detected: {
      numbers: Object.entries(counts).map(([key, value]) => `${value} ${key}`),
      features: Object.entries(features).filter(([, v]) => v).map(([k]) => k),
    },
  };
}

function deriveTitle(text, genre) {
  const cleaned = text
    .replace(/^(crée|créé|creer|créer|je veux|fais|génère|genere|construis|build|make)\s+/i, '')
    .replace(/^(un|une)\s+/i, '')
    .split(/[.!?\n]/)[0]
    .trim();
  const short = cleaned.length > 0 ? cleaned.slice(0, 42) : 'Jeu Roblox';
  const words = short.split(/\s+/).slice(0, 6).join(' ');
  const suffix = { clicker: 'Clicker', simulator: 'Simulator', tycoon: 'Tycoon', survival: 'Survival', obby: 'Obby' }[genre] || 'Game';
  return cap(words.replace(/[",;:]/g, '')) + ' — ' + suffix;
}

function cap(value) {
  if (!value) return 'Jeu Roblox';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

// ---------------------------------------------------------------------------
// Configuration du jeu (GameConfig.lua)
// ---------------------------------------------------------------------------
const ADJECTIVES = ['Puissant', 'Rapide', 'Cosmique', 'Néon', 'Titanesque', 'Divin', 'Énorme', 'Ultra', 'Méga', 'Légendaire', 'Secret', 'Quantique', 'Absolu', 'Éternel', 'Charmant', 'Féroce', 'Brillant', 'Sauvage'];
const NOUNS_BY_KIND = {
  ClickPower: ['Force brute', 'Poigne', 'Énergie de clic', 'Puissance', 'Impact'],
  Income: ['Revenu passif', 'Générateur', 'Rendement', 'Production', 'Rente'],
  PetPower: ['Affinité pets', 'Synergie', 'Lien animal', 'Bond de puissance', 'Meute'],
  WallDamage: ['Brise-mur', 'Défonce', 'Perforation', 'Choc', 'Bélier'],
  Multiplier: ['Multiplicateur', 'Prime', 'Bonus global', 'Élan', 'Boost'],
};

const WORLD_THEMES = {
  clicker: ['Atelier de force', 'Forge néon', 'Cité de puissance', 'Réacteur cosmique', 'Temple du clic', 'Dimension titane', 'Sanctuaire divin', 'Vortex quantique'],
  simulator: ['Prairie des pets', 'Île cristal', 'Vallée dorée', 'Volcan mythique', 'Royaume céleste', 'Nébuleuse secrète', 'Empire du vide', 'Jardin éternel'],
  tycoon: ['Terrain de départ', 'Quartier industriel', 'Zone orbitale', 'Métropole néon', 'Plateforme solaire', 'Citadelle financière', 'Île privée', 'Base lunaire'],
  survival: ['Plage de départ', 'Île refuge', 'Falaises hautes', 'Plateforme anti-tsunami', 'Abri sous-marin', 'Citadelle résistante'],
  obby: ['Tour de saut', 'Labyrinthe aérien', 'Chemin des nuages', 'Usine à obstacles', 'Spirale cosmique', 'Sommet légendaire'],
  generic: ['Monde de départ', 'Monde néon', 'Monde cristal', 'Monde céleste', 'Monde secret'],
};

export function buildConfig(spec) {
  const rng = mulberry32(spec.seed + 7);
  const genre = spec.genre;
  const c = spec.counts;
  const feats = spec.features;
  const currency = spec.currency;
  const theme = WORLD_THEMES[genre] || WORLD_THEMES.generic;

  const worldCount = Math.max(c.worlds || 0, genre === 'simulator' ? 10 : genre === 'survival' ? 2 : genre === 'obby' ? 1 : 3);
  const worlds = [];
  for (let i = 0; i < worldCount; i++) {
    const radius = 60 + i * 4;
    worlds.push({
      Id: i + 1,
      Name: `Monde ${i + 1} — ${theme[i % theme.length]}`,
      Cost: i === 0 ? 0 : Math.floor(2500 * Math.pow(4.5, i - 1)),
      Multiplier: Math.floor(Math.pow(2.2, i) * 100) / 100,
      Color: PALETTE[i % PALETTE.length],
      Material: i % 3 === 0 ? 'Neon' : i % 3 === 1 ? 'SmoothPlastic' : 'Marble',
      Radius: radius,
      PlatformX: i * 200,
    });
  }

  // Améliorations
  const upgradeKinds = {
    clicker: ['ClickPower', 'WallDamage', 'Income', 'Multiplier'],
    simulator: ['Income', 'PetPower', 'ClickPower'],
    tycoon: ['Income', 'ClickPower', 'Multiplier'],
    survival: ['ClickPower', 'Income', 'PetPower'],
    obby: ['ClickPower', 'Income'],
    generic: ['ClickPower', 'Income', 'Multiplier'],
  }[genre];
  const upgradeCount = c.upgrades || (genre === 'simulator' ? 24 : 8);
  const upgrades = [];
  for (let i = 0; i < upgradeCount; i++) {
    const kind = upgradeKinds[i % upgradeKinds.length];
    const nouns = NOUNS_BY_KIND[kind];
    const tier = Math.floor(i / upgradeKinds.length);
    const adj = ADJECTIVES[(i * 3 + tier) % ADJECTIVES.length];
    const noun = nouns[(i + tier) % nouns.length];
    const name = tier === 0 ? noun : `${noun} ${adj}`;
    const scale = 1.28 + (i % 4) * 0.05;
    const baseCost = Math.floor(20 * Math.pow(1.55, i % 18) * (1 + i * 0.22));
    const valueByKind = { ClickPower: 1 + Math.floor(i / 6), Income: 1 + Math.floor(i / 5), PetPower: 0.05 + Math.floor(i / 10) * 0.05, WallDamage: 2 + Math.floor(i / 5), Multiplier: 0.05 };
    upgrades.push({
      Id: `up_${kind.toLowerCase()}_${i + 1}`,
      Name: name,
      Description: kind === 'ClickPower' ? `+${valueByKind[kind]} ${currency.name} par clic`
        : kind === 'Income' ? `+${valueByKind[kind]} ${currency.name} par seconde`
        : kind === 'PetPower' ? `+${Math.round(valueByKind[kind] * 100)}% de puissance des pets`
        : kind === 'WallDamage' ? `+${valueByKind[kind]} dégâts sur les murs`
        : `+${Math.round(valueByKind[kind] * 100)}% à tous les gains`,
      BaseCost: baseCost,
      CostScale: Math.floor(scale * 100) / 100,
      MaxLevel: 25 + (i % 5) * 5,
      Effect: { Kind: kind, Value: valueByKind[kind] },
    });
  }

  // Pets
  const petCount = ['simulator', 'survival', 'tycoon'].includes(genre) ? (c.pets || (genre === 'simulator' ? 12 : 4)) : 0;
  const petRarities = [
    { name: 'Commun', color: '#94a3b8', mult: 1 },
    { name: 'Rare', color: '#3b82f6', mult: 2.2 },
    { name: 'Épique', color: '#a855f7', mult: 4.5 },
    { name: 'Légendaire', color: '#f59e0b', mult: 9 },
    { name: 'Mythique', color: '#ec4899', mult: 20 },
    { name: 'Brainrot Divin', color: '#22d3ee', mult: 45 },
  ];
  const petNames = ['Blob', 'Chroma', 'Volty', 'Nimbus', 'Pyro', 'Glimmo', 'Zappy', 'Lunix', 'Toxi', 'Frosty', 'Rexy', 'Bubulle', 'Mochi', 'Pixel', 'Zigzag'];
  const pets = [];
  for (let i = 0; i < petCount; i++) {
    const rarity = petRarities[Math.min(petRarities.length - 1, Math.floor(i / Math.max(1, Math.ceil(petCount / petRarities.length))))];
    const baseName = petNames[i % petNames.length];
    pets.push({
      Id: `pet_${i + 1}`,
      Name: `${baseName}${i >= petNames.length ? ' ' + (Math.floor(i / petNames.length) + 1) : ''}`,
      Rarity: rarity.name,
      Color: rarity.color,
      Cost: Math.floor(150 * Math.pow(1.8, i) * (1 + i * 0.1)),
      Value: Math.round(0.05 * rarity.mult * (1 + i * 0.15) * 100) / 100,
    });
  }

  // Murs (clicker)
  const wallCount = genre === 'clicker' ? (c.walls || 8) : 0;
  const walls = [];
  for (let i = 0; i < wallCount; i++) {
    walls.push({
      Id: `wall_${i + 1}`,
      Name: `Mur ${i + 1}`,
      PartName: `Wall_${i + 1}`,
      Health: Math.floor(40 * Math.pow(1.9, i)),
      Reward: Math.floor(60 * Math.pow(2.1, i)),
      Color: PALETTE[i % PALETTE.length],
    });
  }

  // Vagues (survival)
  const waveCount = genre === 'survival' ? (c.waves || 10) : 0;
  const waves = [];
  for (let i = 0; i < waveCount; i++) {
    waves.push({
      Index: i + 1,
      Name: i % 4 === 3 ? `Tsunami majeur ${i + 1}` : `Vague ${i + 1}`,
      Duration: 14 + i * 2,
      Reward: Math.floor(150 * Math.pow(1.8, i)),
      Damage: 8 + i * 4,
      Height: 22 + i * 2,
      Width: 70,
      Depth: 18,
    });
  }

  // Bases (tycoon)
  const baseCount = genre === 'tycoon' ? (c.bases || 4) : 0;
  const bases = [];
  for (let i = 0; i < baseCount; i++) {
    bases.push({
      Id: `base_${i + 1}`,
      Name: `Base ${i + 1} — ${theme[i % theme.length]}`,
      PartName: `Base_${i + 1}`,
      Cost: Math.floor(500 * Math.pow(3.4, i)),
      IncomePerSecond: Math.floor(5 * Math.pow(2.6, i)),
      Color: PALETTE[i % PALETTE.length],
    });
  }

  // Étages (obby)
  const stageCount = genre === 'obby' ? (c.stages || 8) : 0;
  const stages = [];
  for (let i = 0; i < stageCount; i++) {
    stages.push({
      Id: `stage_${i + 1}`,
      Index: i + 1,
      Name: `Étape ${i + 1}`,
      PartName: `Stage_${i + 1}`,
      Reward: Math.floor(120 * Math.pow(1.6, i)),
      Color: PALETTE[i % PALETTE.length],
    });
  }

  // Boutique
  const shop = [
    { Id: 'boost_x2', Name: 'Boost x2 (15 min)', Description: 'Double tous les gains pendant 15 minutes.', Kind: 'Boost', Cost: 750, Value: 2, Duration: 900 },
    { Id: 'boost_x5', Name: 'Boost x5 (10 min)', Description: 'Multiplie tous les gains par 5 pendant 10 minutes.', Kind: 'Boost', Cost: 4000, Value: 5, Duration: 600 },
    { Id: 'coin_pack', Name: `Sac de ${currency.name}`, Description: `Ajoute immédiatement des ${currency.name}.`, Kind: 'Currency', Cost: 500, Value: 2500 },
    { Id: 'vip_pass', Name: 'Pass VIP (GamePass)', Description: 'GamePass Roblox : à configurer avec un AssetId réel pour être vendu.', Kind: 'GamePass', Cost: 0, Value: 3, Duration: 3600, AssetId: 0 },
  ];
  if (!feats.shop) shop.splice(1, 1);

  const conceptLoops = {
    clicker: [
      `Clique sur la cible pour gagner des ${currency.name}.`,
      'Utilise tes gains pour améliorer la puissance de clic et les dégâts sur les murs.',
      'Brise les murs pour recevoir des récompenses de plus en plus grosses.',
      'Débloque les mondes suivants, achète des pets et fais des rebirths.',
    ],
    simulator: [
      `Collecte des ${currency.name} en cliquant et via tes pets.`,
      'Achète des œufs, équipe les meilleurs pets et améliore leur puissance.',
      'Débloque de nouveaux mondes pour multiplier tes revenus.',
      'Rebirth pour recommencer avec un bonus permanent.',
    ],
    tycoon: [
      `Gagne des ${currency.name} et achète des bases de plus en plus rentables.`,
      'Collecte les revenus de chaque base et améliore-la.',
      'Débloque d\'autres bases et mondes pour étendre ton empire.',
      'Rebirth pour conserver tes pets et gagner un multiplicateur permanent.',
    ],
    survival: [
      'Survis à des vagues de tsunamis successives qui montent chaque round.',
      'Réfugie-toi dans les abris et laisse les Brainrots t\'aider.',
      `Élimine les ennemis et encaisse des ${currency.name} pour progresser.`,
      'Améliore ton survivant et débloque de nouvelles vagues et zones.',
    ],
    obby: [
      'Traverse une série d\'étages de plus en plus difficiles.',
      'Évite les zones de danger et atteins chaque point de contrôle.',
      `Ramasse les ${currency.name} cachées sur les plateformes.`,
      'Termine le parcours pour recevoir les grosses récompenses.',
    ],
    generic: [
      `Gagne des ${currency.name} en jouant et en explorant le monde.`,
      'Achète des améliorations pour progresser plus vite.',
      'Débloque de nouveaux mondes et récompenses.',
    ],
  };
  const loops = conceptLoops[genre] || conceptLoops.generic;
  const objectives = [
    `Atteindre 1 000 ${currency.name}`, 
    `Débloquer le monde 2 (${worlds[1] ? worlds[1].Name : 'Monde 2'})`,
    'Posséder au moins un pet et l\'équiper',
    'Effectuer un premier rebirth',
    worlds.length > 3 ? `Débloquer les ${worlds.length} mondes` : 'Maxer toutes les améliorations',
  ];

  const game = {
    Name: spec.title,
    Tagline: `${spec.genreLabel} 3D multijoueur — ${loops[0]}`,
    Description: `Jeu Roblox de type ${spec.genreLabel} généré depuis le prompt : "${spec.prompt.slice(0, 180)}". Boucle principale : ${loops.join(' ')}`,
    CoreLoop: loops,
    Objectives: objectives,
    Genre: genre,
    GenreLabel: spec.genreLabel,
    CurrencyName: currency.name,
    CurrencyIcon: currency.icon,
    StartingCurrency: 0,
    ClickBasePower: genre === 'clicker' ? 1 : 1,
    BaseIncomePerSecond: genre === 'tycoon' ? 0 : 0,
    MaxClicksPerSecond: 25,
    SaveInterval: 60,
    DataStoreName: `RBG_${(genre + '_' + Math.abs(spec.seed % 100000)).replace(/[^A-Za-z0-9_]/g, '')}_v1`,
    Version: '1.0.0',
    MaxPetsEquipped: 4,
    PetPowerPerOwned: 1,
    GeneratedBy: 'ROBLOX AI GAME BUILDER',
    Prompt: spec.prompt.slice(0, 400),
  };

  const rebirth = {
    Enabled: feats.rebirth || ['clicker', 'simulator', 'tycoon', 'survival'].includes(genre),
    RequiredCurrency: Math.floor(5000 * Math.pow(1, 1)),
    MultiplierPerRebirth: 0.25,
    CostGrowth: 2.4,
    KeepPets: true,
    ResetWorlds: false,
  };

  return {
    Game: game,
    Worlds: worlds,
    Upgrades: upgrades,
    Pets: pets,
    Walls: walls,
    Waves: waves,
    Bases: bases,
    ObbyStages: stages,
    Shop: shop,
    Rebirth: rebirth,
    Rng: rng,
  };
}

// ---------------------------------------------------------------------------
// Plan de map + objets 3D
// ---------------------------------------------------------------------------
export function buildMap(spec, config) {
  const rng = mulberry32(spec.seed + 13);
  const parts = [];
  const zones = [];
  const spawn = { position: [0, 4, 0], size: [14, 1, 14] };

  config.Worlds.forEach((world, index) => {
    const cx = world.PlatformX;
    const radius = world.Radius;
    zones.push({
      id: `world_${world.Id}`,
      name: world.Name,
      center: [cx, 0, 0],
      radius,
      unlockedByDefault: index === 0,
      cost: world.Cost,
      multiplier: world.Multiplier,
    });

    // plateforme principale du monde
    parts.push({
      name: `WorldPlatform_${world.Id}`,
      shape: 'cylinder',
      position: [cx, -2, 0],
      size: [radius * 2, 4, radius * 2],
      color: world.Color,
      material: world.Material,
      tag: `World_${world.Id}`,
    });
    // anneau lumineux
    parts.push({
      name: `WorldRing_${world.Id}`,
      shape: 'cylinder',
      position: [cx, 0.6, 0],
      size: [radius * 1.4, 0.4, radius * 1.4],
      color: PALETTE[(index + 2) % PALETTE.length],
      material: 'Neon',
      transparency: 0.35,
      canCollide: false,
    });
    // colonnes décoratives
    const columnCount = 6;
    for (let i = 0; i < columnCount; i++) {
      const angle = (i / columnCount) * Math.PI * 2;
      const dist = radius * 0.82;
      const height = 14 + Math.floor(rng() * 18);
      parts.push({
        name: `Pillar_${world.Id}_${i + 1}`,
        shape: 'block',
        position: [cx + Math.cos(angle) * dist, height / 2, Math.sin(angle) * dist],
        size: [4, height, 4],
        color: PALETTE[(i + index) % PALETTE.length],
        material: i % 2 === 0 ? 'Neon' : 'SmoothPlastic',
        tag: 'Decoration',
      });
    }

    // éléments spécifiques au genre
    if (spec.genre === 'clicker') {
      for (const wall of config.Walls) {
        const number = Number(wall.PartName.split('_')[1]);
        const row = Math.floor((number - 1) / 4);
        const col = (number - 1) % 4;
        parts.push({
          name: wall.PartName,
          shape: 'block',
          position: [cx - 18 + col * 12, 6 + row * 14, 22 + row * 4],
          size: [10, 11, 2.5],
          color: wall.Color,
          material: 'Neon',
          tag: 'Wall',
        });
      }
    }
    if (spec.genre === 'tycoon') {
      config.Bases.forEach((base, baseIndex) => {
        const offset = (baseIndex - (config.Bases.length - 1) / 2) * 26;
        parts.push({
          name: base.PartName,
          shape: 'cylinder',
          position: [cx + offset, 0.5, 26],
          size: [16, 1.6, 16],
          color: base.Color,
          material: 'DiamondPlate',
          tag: 'Base',
        });
      });
    }
    if (spec.genre === 'obby') {
      config.ObbyStages.forEach((stage) => {
        const idx = stage.Index - 1;
        parts.push({
          name: stage.PartName,
          shape: 'block',
          position: [cx + Math.sin(idx * 0.9) * 30, 6 + idx * 9, -34 - idx * 6],
          size: [14, 2, 14],
          color: stage.Color,
          material: 'Glass',
          tag: 'Stage',
        });
      });
    }
    if (spec.genre === 'survival') {
      parts.push({
        name: `Shelter_${world.Id}`,
        shape: 'block',
        position: [cx, 10, -30],
        size: [30, 20, 4],
        color: '#334155',
        material: 'Concrete',
        tag: 'Shelter',
      });
      parts.push({
        name: `HazardZone_${world.Id}`,
        shape: 'block',
        position: [cx, 0.2, 40],
        size: [70, 0.5, 14],
        color: '#38bdf8',
        material: 'Neon',
        transparency: 0.5,
        canCollide: false,
        tag: 'HazardZone',
      });
    }
  });

  // lien entre les mondes
  for (let i = 1; i < config.Worlds.length; i++) {
    const prevX = (i - 1) * 200 + 90;
    parts.push({
      name: `Bridge_${i}`,
      shape: 'block',
      position: [prevX, 1, 0],
      size: [30, 2, 12],
      color: '#1e1b4b',
      material: 'Metal',
      tag: 'Bridge',
    });
  }

  // zone d'affichage publicitaire (panneau du nom du jeu)
  parts.push({
    name: 'GameSign',
    shape: 'block',
    position: [0, 16, -46],
    size: [42, 12, 1],
    color: '#150f33',
    material: 'SmoothPlastic',
    tag: 'Sign',
  });

  return {
    style: `${config.Game.GenreLabel} 3D — pièces générées procéduralement, palette violette/bleue`,
    spawn,
    zones,
    parts,
  };
}

export { PALETTE, MATERIALS };
