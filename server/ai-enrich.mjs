// Enrichissement IA de la spécification : l'IA (si configurée) transforme le prompt en
// game design exploitable (nom, description, objectifs, noms d'améliorations/mondes) qui alimente
// le générateur déterministe — les scripts produits restent ainsi cohérents et vérifiables.
import { chat, aiSettings } from './ai.mjs';

const SYSTEM = `Tu es un game designer Roblox senior. Tu réponds UNIQUEMENT en JSON valide.
Tu conçois des jeux Roblox (Luau) : boucle de gameplay claire, progression chiffrée, noms accrocheurs en français.
Interdiction d'inventer des services Roblox ou des API inexistantes.`;

function buildPrompt(spec, config) {
  return `Prompt du joueur :
"${spec.prompt}"

Genre détecté par le moteur : ${spec.genre} (${config.Game.GenreLabel})
Devise : ${config.Game.CurrencyName}

Retourne un JSON avec EXACTEMENT ces clés :
{
  "name": "nom du jeu (max 32 caractères, accrocheur)",
  "tagline": "phrase d'accroche (max 90 caractères)",
  "description": "description du jeu en 3 à 6 phrases",
  "currency_name": "nom de la monnaie (max 20 caractères)",
  "core_loop": ["étape 1", "étape 2", "étape 3", "étape 4"],
  "objectives": ["objectif 1", "objectif 2", "objectif 3"],
  "upgrade_names": ["6 noms d'améliorations courtes"],
  "world_names": ["6 noms de mondes/zones courts"],
  "shop_items": ["4 noms d'objets de boutique"],
  "fun_idea": "une idée originale marquante à ajouter"
}`;
}

function sanitizeText(value, max, fallback) {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/\s+/g, ' ').trim().slice(0, max);
  return clean || fallback;
}

function sanitizeList(value, maxItems, maxLen) {
  if (!Array.isArray(value)) return null;
  const out = value
    .filter((v) => typeof v === 'string')
    .map((v) => v.replace(/\s+/g, ' ').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
  return out.length ? out : null;
}

/**
 * Enrichit la spécification avec le modèle IA. Retourne null si l'IA n'est pas configurée
 * ou si la réponse est inexploitable (le moteur local reste alors la source de vérité).
 */
export async function enrichSpecWithAI(spec, config) {
  const settings = aiSettings();
  if (!settings.configured) return null;
  try {
    const raw = await chat({
      system: SYSTEM,
      user: buildPrompt(spec, config),
      temperature: 0.7,
      maxTokens: 1200,
      json: true,
      timeoutMs: 45000,
    });
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    const enrichment = {
      name: sanitizeText(parsed.name, 32, null),
      tagline: sanitizeText(parsed.tagline, 90, null),
      description: sanitizeText(parsed.description, 700, null),
      currencyName: sanitizeText(parsed.currency_name, 20, null),
      coreLoop: sanitizeList(parsed.core_loop, 6, 120),
      objectives: sanitizeList(parsed.objectives, 5, 120),
      upgradeNames: sanitizeList(parsed.upgrade_names, 8, 40),
      worldNames: sanitizeList(parsed.world_names, 12, 40),
      shopItems: sanitizeList(parsed.shop_items, 6, 40),
      funIdea: sanitizeText(parsed.fun_idea, 200, null),
    };
    const hasContent = Object.values(enrichment).some((v) => v != null);
    return hasContent ? enrichment : null;
  } catch (err) {
    console.warn('[RBG] Enrichissement IA ignoré :', err.code || err.message);
    return null;
  }
}
