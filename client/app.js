// ROBLOX AI GAME BUILDER — interface client (vanilla JS, sans dépendance).
// Routes : #/ (accueil), #/job/:id (tableau de bord de génération), #/projects, #/project/:id, #/config.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmt = (n) => new Intl.NumberFormat('fr-FR').format(Number(n) || 0);

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const s = Math.floor(diff / 1000);
  if (s < 10) return "à l'instant";
  if (s < 60) return `il y a ${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `il y a ${d} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDate(ts) {
  return new Date(ts).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function statusLabel(status) {
  return {
    ready: 'Prêt pour Roblox Studio',
    generated_with_errors: 'Généré avec erreurs',
    running: 'Génération en cours',
    failed: 'Échec',
  }[status] || status;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    method: options.method || (options.body ? 'POST' : 'GET'),
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) throw new Error(data?.error || `Erreur HTTP ${res.status}`);
  return data;
}

function toast(message, kind = '') {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6500 : 4200);
}

const state = {
  view: 'home',
  projects: [],
  project: null,
  job: null,
  tab: 'overview',
  openFile: null,
  openSource: null,
  jobTimer: null,
  aiStatus: null,
  loading: false,
};

const STEPS_FALLBACK = [
  { id: 'analyze', title: 'Analyse du prompt' },
  { id: 'concept', title: 'Création du concept' },
  { id: 'map', title: 'Création du plan de la map' },
  { id: 'scripts', title: 'Génération des scripts' },
  { id: 'systems', title: 'Création des systèmes de jeu' },
  { id: 'models', title: 'Génération des objets et modèles' },
  { id: 'verify', title: 'Vérification des erreurs' },
  { id: 'fix', title: 'Correction automatique des scripts' },
  { id: 'finalize', title: 'Préparation du projet final' },
  { id: 'export', title: 'Exportation' },
];

const EXAMPLES = [
  'Crée un clicker 3D où les joueurs gagnent de la force en cliquant et cassent des murs.',
  'Crée un jeu de survie face à des tsunamis avec des Brainrots.',
  'Crée un simulateur de pets avec 10 mondes et des centaines d’améliorations.',
  'Crée un tycoon multijoueur avec des bases et des rebirths.',
];

const ENHANCE_SUGGESTIONS = [
  'Ajoute 5 mondes',
  'Rends les pets plus puissants',
  'Ajoute une boutique',
  'Améliore la map en 3D',
  'Ajoute des animations',
  'Corrige les bugs',
  'Ajoute un système de rebirth',
  'Ajoute un système de sauvegarde',
  'Rends le jeu plus amusant',
];

/* ------------------------------------------------------------------ */
/* Navigation                                                          */
/* ------------------------------------------------------------------ */

function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean).map(decodeURIComponent);
  if (!parts.length) return { name: 'home' };
  if (parts[0] === 'projects') return { name: 'projects' };
  if (parts[0] === 'job' && parts[1]) return { name: 'job', id: parts[1] };
  if (parts[0] === 'project' && parts[1]) return { name: 'project', id: parts[1] };
  if (parts[0] === 'config') return { name: 'config' };
  return { name: 'home' };
}

async function loadProjects() {
  try {
    const data = await api('/api/projects');
    state.projects = data.projects || [];
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function loadAiStatus() {
  try {
    let status;
    try {
      status = await api('/api/ai/status');
    } catch {
      const health = await api('/api/health');
      status = {
        configured: !!health.ai?.configured,
        model: health.ai?.model || null,
        envVars: ['AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL'],
        note: health.ai?.configured ? 'IA distante configurée.' : 'Moteur local déterministe actif (aucune clé IA).',
      };
    }
    state.aiStatus = status;
    const badge = $('#ai-badge');
    if (status.configured) {
      badge.className = 'badge badge-ai on';
      badge.textContent = `IA active : ${status.model || 'modèle configuré'}`;
      badge.title = 'Enrichissement IA connecté côté serveur';
    } else {
      badge.className = 'badge badge-ai local';
      badge.textContent = 'Moteur IA local';
      badge.title = 'Générateur local vérifié — ajoutez AI_API_KEY pour l’enrichissement IA';
    }
  } catch {
    const badge = $('#ai-badge');
    badge.className = 'badge badge-ai';
    badge.textContent = 'IA indisponible';
  }
}

/* ------------------------------------------------------------------ */
/* Rendu accueil                                                       */
/* ------------------------------------------------------------------ */

function projectCard(p) {
  return `<article class="card">
    <a class="card-link" href="#/project/${encodeURIComponent(p.id)}" aria-label="Ouvrir ${esc(p.name)}"></a>
    <div class="card-top">
      <div>
        <h3>${esc(p.name)}</h3>
        <div class="genre">${esc(p.genreLabel || p.genre || 'Projet Roblox')}</div>
      </div>
      <span class="status status-${esc(p.status)}">${esc(statusLabel(p.status))}</span>
    </div>
    <p class="desc">${esc(p.description || p.prompt)}</p>
    <div class="meta">
      <span><b>${fmt(p.stats?.lines || 0)}</b> lignes Luau</span>
      <span><b>${fmt(p.stats?.files || 0)}</b> fichiers</span>
      <span><b>${fmt(p.stats?.parts || 0)}</b> pièces 3D</span>
      <span>${fmt(p.errors || 0)} erreur(s)</span>
      <span>Modifié ${esc(timeAgo(p.updatedAt))}</span>
    </div>
    <div class="card-actions">
      <a class="btn btn-secondary btn-sm" href="#/project/${encodeURIComponent(p.id)}">Ouvrir</a>
      <a class="btn btn-ghost btn-sm" href="/api/projects/${encodeURIComponent(p.id)}/export.zip" download>Télécharger</a>
    </div>
  </article>`;
}

function renderHome() {
  const apiConfigured = state.aiStatus?.configured;
  const recent = state.projects.slice(0, 6);
  const html = `
    <section class="hero">
      <span class="eyebrow">Plateforme de création de jeux Roblox par IA</span>
      <h1>Décris ton idée.<br /><span class="grad">L'IA construit ton jeu Roblox.</span></h1>
      <p class="lead">ROBLOX AI GAME BUILDER génère un véritable projet Roblox Studio : concept, map 3D, scripts Luau serveur et client, systèmes de progression, interfaces, sauvegarde, place <code>.rbxlx</code> et documentation d'installation.</p>
    </section>

    <section class="prompt-panel" aria-label="Création de jeu">
      <div class="prompt-label">
        <span>Décris ton jeu en détail</span>
        <span class="count" id="prompt-count">0 / 4000</span>
      </div>
      <textarea id="prompt-input" maxlength="4000" placeholder="Décris le jeu Roblox que tu veux créer..." aria-label="Décris le jeu Roblox que tu veux créer..."></textarea>
      <div class="prompt-actions">
        <button class="btn btn-primary btn-lg" id="btn-generate">⚡ GÉNÉRER MON JEU</button>
        <button class="btn btn-secondary btn-lg" id="btn-enhance">✨ AMÉLIORER MON JEU</button>
        <a class="btn btn-ghost btn-lg" href="#/projects" id="btn-projects">📁 MES PROJETS</a>
      </div>
      <div class="examples" aria-label="Exemples de prompts">
        ${EXAMPLES.map((ex) => `<button class="example-chip" data-example="${esc(ex)}">${esc(ex)}</button>`).join('')}
      </div>
      ${apiConfigured ? '' : `<p class="lead" style="margin-top:16px;font-size:13px;">Moteur local vérifié actif : les projets sont réellement générés (scripts Luau contrôlés, place Roblox). Ajoutez une clé IA dans <a href="#/config">l'onglet IA</a> pour enrichir le concept et les correctifs.</p>`}
    </section>

    <section class="section" id="recent-section">
      <div class="section-head">
        <div>
          <h2>Tes créations précédentes</h2>
          <p class="sub">${state.projects.length ? `${state.projects.length} projet(s) sauvegardé(s)` : 'Aucun projet pour le moment — lance ta première génération.'}</p>
        </div>
        ${state.projects.length > 6 ? `<a class="btn btn-ghost btn-sm" href="#/projects">Voir tous les projets</a>` : ''}
      </div>
      ${recent.length
        ? `<div class="grid">${recent.map(projectCard).join('')}</div>`
        : `<div class="empty"><h3>Aucune création encore</h3><p>Écris ton premier prompt ci-dessus : le pipeline en 10 étapes produit un projet complet ouvrable dans Roblox Studio.</p></div>`}
    </section>

    <section class="section">
      <div class="section-head"><div><h2>Ce que l'IA produit réellement</h2><p class="sub">Chaque génération exécute 10 étapes vérifiables.</p></div></div>
      <div class="grid">
        ${STEPS_FALLBACK.map((s, i) => `<div class="card" style="padding:15px;">
          <div class="card-top"><div><h3 style="font-size:15px;"><span class="grad" style="font-size:13px;">ÉTAPE ${i + 1}</span> · ${esc(s.title)}</h3></div></div>
        </div>`).join('')}
      </div>
    </section>`;
  $('#app').innerHTML = html;

  const input = $('#prompt-input');
  const count = $('#prompt-count');
  input.addEventListener('input', () => {
    count.textContent = `${input.value.length} / 4000`;
  });
  input.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') startGeneration();
  });

  $$('.example-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      input.value = chip.dataset.example;
      count.textContent = `${input.value.length} / 4000`;
      input.focus();
    });
  });

  $('#btn-generate').addEventListener('click', startGeneration);
  $('#btn-enhance').addEventListener('click', () => openEnhanceModal());
  return input;
}

async function startGeneration() {
  const input = $('#prompt-input');
  const prompt = input.value.trim();
  if (prompt.length < 8) {
    toast('Décris ton jeu avec un peu plus de détails (8 caractères minimum).', 'error');
    input.focus();
    return;
  }
  const btn = $('#btn-generate');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> CRÉATION EN COURS';
  try {
    const job = await api('/api/generate', { body: { prompt } });
    navigate(`#/job/${job.id}`);
  } catch (err) {
    toast(err.message, 'error');
    btn.disabled = false;
    btn.textContent = '⚡ GÉNÉRER MON JEU';
  }
}

/* ------------------------------------------------------------------ */
/* Tableau de bord de génération                                       */
/* ------------------------------------------------------------------ */

function stepIcon(status) {
  if (status === 'done') return '✓';
  if (status === 'failed') return '!';
  if (status === 'running') return '◈';
  return '•';
}

function renderJobDashboard() {
  const job = state.job;
  const steps = job?.steps?.length ? job.steps : STEPS_FALLBACK.map((s) => ({ ...s, status: 'pending', note: '' }));
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const progress = job ? job.progress : Math.round((doneCount / steps.length) * 100);
  const finished = job && (job.status === 'done' || job.status === 'failed');

  const html = `
    <div class="job-layout">
      <section class="panel">
        <h2>Génération du jeu ${job?.status === 'running' ? '<span class="spinner" style="margin-left:6px;vertical-align:middle"></span>' : ''}</h2>
        <p class="prompt-recap">${esc(job?.prompt || '')}</p>
        <div class="progress-wrap">
          <div class="progress-bar"><div class="progress-fill" id="progress-fill" style="width:${progress}%"></div></div>
          <div class="progress-meta">
            <span id="progress-label">${job ? job.currentLabel || 'Initialisation…' : 'En attente'}</span>
            <span id="progress-count">${doneCount} / ${steps.length} étapes · ${progress}%</span>
          </div>
        </div>
        ${finished
          ? job.status === 'done'
            ? `<div class="done-banner" id="done-banner">
                <h3>Projet prêt : ${esc(job.projectName || 'ton jeu Roblox')}</h3>
                <p>${esc(job.summary || '')}</p>
                <div class="card-actions">
                  <a class="btn btn-primary" href="#/project/${encodeURIComponent(job.projectId)}">Ouvrir le projet</a>
                  <a class="btn btn-secondary" href="/api/projects/${encodeURIComponent(job.projectId)}/export.zip" download>Télécharger le ZIP</a>
                  <a class="btn btn-ghost" href="/api/projects/${encodeURIComponent(job.projectId)}/place" download>Place .rbxlx</a>
                </div>
                <p style="margin-top:12px;font-size:12.5px;color:var(--dim);">Le projet est un vrai projet Roblox Studio : scripts Luau, config, modèles 3D et documentation. Le jeu complet reste à tester dans Roblox Studio avant publication.</p>
              </div>`
            : `<div class="done-banner" style="background:rgba(248,113,113,.12);border-color:rgba(248,113,113,.4)">
                <h3>Échec de la génération</h3>
                <p>${esc(job.error || 'Erreur inattendue')}</p>
                <div class="card-actions"><a class="btn btn-primary" href="#/">Réessayer</a></div>
              </div>`
          : ''}
      </section>

      <section class="panel">
        <h2>Étapes de création</h2>
        <p class="sub" style="color:var(--dim);font-size:12.5px;margin:4px 0 0">La progression reflète uniquement les tâches réellement terminées.</p>
        <ol class="steps" id="steps-list">
          ${steps.map((s, i) => `
            <li class="step" data-status="${esc(s.status)}" data-step="${esc(s.id)}">
              <span class="step-icon">${stepIcon(s.status)}</span>
              <div>
                <div class="step-title">${i + 1}. ${esc(s.title)}</div>
                <div class="step-detail">${esc(s.detail || '')}</div>
                <div class="step-note" id="note-${esc(s.id)}">${esc(s.note || '')}</div>
              </div>
              <span class="step-status">${esc(s.status === 'done' ? 'Terminé' : s.status === 'running' ? 'En cours' : s.status === 'failed' ? 'Échec' : 'En attente')}</span>
            </li>`).join('')}
        </ol>
      </section>
    </div>`;
  $('#app').innerHTML = html;
}

function updateJobDashboard() {
  const job = state.job;
  const steps = job.steps || [];
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const fill = $('#progress-fill');
  if (fill) fill.style.width = `${job.progress}%`;
  const label = $('#progress-label');
  if (label) label.textContent = job.currentLabel || 'Génération…';
  const count = $('#progress-count');
  if (count) count.textContent = `${doneCount} / ${steps.length} étapes · ${job.progress}%`;
  for (const s of steps) {
    const li = $(`.step[data-step="${s.id}"]`);
    if (!li) continue;
    li.dataset.status = s.status;
    $('.step-icon', li).textContent = stepIcon(s.status);
    $('.step-status', li).textContent = s.status === 'done' ? 'Terminé' : s.status === 'running' ? 'En cours' : s.status === 'failed' ? 'Échec' : 'En attente';
    const note = $('.step-detail', li);
    if (note && s.detail) note.textContent = s.detail;
    const noteEl = $(`#note-${s.id}`);
    if (noteEl) noteEl.textContent = s.note || '';
  }
  if (job.status === 'done' || job.status === 'failed') renderJobDashboard();
}

async function pollJob(id) {
  try {
    const job = await api(`/api/jobs/${encodeURIComponent(id)}`);
    state.job = job;
    if (state.view !== 'job') return;
    if (!state.jobPolled) {
      state.jobPolled = true;
      renderJobDashboard();
    } else {
      updateJobDashboard();
    }
    if (job.status === 'running') {
      state.jobTimer = setTimeout(() => pollJob(id), 600);
    } else {
      state.jobTimer = null;
      loadProjects();
    }
  } catch (err) {
    state.jobTimer = null;
    if (state.view === 'job') {
      $('#app').innerHTML = `<div class="empty"><h3>Génération expirée ou introuvable</h3><p>${esc(err.message)}</p><a class="btn btn-primary" href="#/">Lancer une nouvelle génération</a></div>`;
    }
  }
}

function renderJob(id) {
  clearTimeout(state.jobTimer);
  state.job = null;
  state.jobPolled = false;
  if (state.job?.id === id && state.job?.status === 'done') return renderJobDashboard();
  $('#app').innerHTML = `<div class="empty"><span class="spinner"></span><p style="margin-top:12px">Chargement de la génération…</p></div>`;
  pollJob(id);
}

/* ------------------------------------------------------------------ */
/* Liste des projets                                                   */
/* ------------------------------------------------------------------ */

function renderProjects() {
  const html = `
    <div class="section-head">
      <div><h2>Mes projets</h2><p class="sub">${state.projects.length} projet(s) sauvegardé(s) pour ce navigateur</p></div>
      <a class="btn btn-primary" href="#/">+ Nouveau jeu</a>
    </div>
    ${state.projects.length
      ? `<div class="grid">${state.projects.map(projectCard).join('')}</div>`
      : `<div class="empty"><h3>Aucun projet</h3><p>Décris une idée de jeu sur la page principale pour générer ton premier projet Roblox complet.</p><a class="btn btn-primary" href="#/">Créer un jeu</a></div>`}`;
  $('#app').innerHTML = html;
}

/* ------------------------------------------------------------------ */
/* Page projet                                                         */
/* ------------------------------------------------------------------ */

function fileGroups(files) {
  const groups = new Map();
  for (const f of files) {
    const parts = f.path.split('/');
    let group = 'Racine du projet';
    if (parts[0] === 'src' && parts.length > 2) group = `src/${parts[1]}/${parts[2]}`;
    else if (parts[0] === 'src') group = `src/${parts[1]}`;
    else if (parts[0] === 'docs') group = 'docs';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(f);
  }
  return groups;
}

function highlight(source) {
  const escapeAll = esc(source);
  const lines = escapeAll.split('\n');
  return lines.map((line, i) => {
    let html = line
      // commentaires
      .replace(/(--[^\n]*$)/g, '<span class="c">$1</span>')
      // chaînes
      .replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;|&#39;(?:[^&]|&(?!39;))*?&#39;)/g, '<span class="s">$1</span>');
    return `<span class="ln">${i + 1}</span>${html}`;
  }).join('\n');
}

function renderOverviewTab(p) {
  const cfg = p.config || {};
  return `<div class="two-col">
    <div class="panel">
      <h2>Concept du jeu</h2>
      <dl class="kv" style="margin-top:12px">
        <dt>Nom</dt><dd>${esc(cfg.Game?.Name)}</dd>
        <dt>Genre</dt><dd>${esc(cfg.Game?.GenreLabel || p.genreLabel)}</dd>
        <dt>Tagline</dt><dd>${esc(cfg.Game?.Tagline)}</dd>
        <dt>Description</dt><dd>${esc(cfg.Game?.Description)}</dd>
        <dt>Boucle de jeu</dt><dd><ul class="list-clean" style="margin-top:4px">${(cfg.Game?.Loop || []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul></dd>
        <dt>Objectifs</dt><dd><ul class="list-clean" style="margin-top:4px">${(cfg.Game?.Goals || []).map((l) => `<li>${esc(l)}</li>`).join('')}</ul></dd>
      </dl>
    </div>
    <div>
      <div class="panel">
        <h2>Map 3D</h2>
        <p class="sub" style="color:var(--dim);font-size:12.5px;margin:4px 0 10px">Style : <b>${esc(p.map?.style || '')}</b> · ${fmt(p.map?.partCount || 0)} pièces générées</p>
        <ul class="list-clean">
          ${(p.map?.zones || []).map((z) => `<li><b>${esc(z.name || z.id || z)}</b>${z.description ? ` — ${esc(z.description)}` : ''}</li>`).join('')}
        </ul>
      </div>
      <div class="panel" style="margin-top:16px">
        <h2>Modèles 3D (${fmt((p.models || []).length)})</h2>
        <ul class="list-clean" style="margin-top:10px">
          ${(p.models || []).slice(0, 14).map((m) => `<li><b>${esc(m.name || m.Name || m.id)}</b> — ${esc((m.description || m.kind || '') + '')}</li>`).join('')}
        </ul>
      </div>
    </div>
  </div>
  <div class="panel" style="margin-top:16px">
    <h2>Systèmes de jeu générés</h2>
    <div class="grid" style="margin-top:12px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
      ${(p.systems || []).map((s) => `<div class="stat"><div class="v" style="font-size:15px">${esc(s.title || s.name || s)}</div><div class="k">${esc(s.description || s.detail || '')}</div></div>`).join('')}
    </div>
  </div>`;
}

function renderFilesTab(p) {
  const groups = fileGroups(p.files);
  return `<div class="files-layout">
    <div class="file-tree" id="file-tree">
      ${[...groups.entries()].map(([group, files]) => `
        <div class="file-group">
          <h4>${esc(group)}</h4>
          ${files.map((f) => `<button class="file-btn ${state.openFile === f.path ? 'active' : ''}" data-file="${esc(f.path)}">
            <span>${esc(f.path.split('/').pop())}</span><span class="lines">${fmt(f.lines)} l.</span>
          </button>`).join('')}
        </div>`).join('')}
    </div>
    <div class="code-panel" id="code-panel">
      ${state.openFile && state.openSource
        ? `<div class="code-head"><span>${esc(state.openFile)}</span><div class="actions">
            <button class="btn btn-ghost btn-sm" id="btn-copy-file">Copier</button>
            <button class="btn btn-ghost btn-sm" id="btn-download-file">Télécharger</button>
          </div></div>
          <pre class="code-body" tabindex="0">${highlight(state.openSource)}</pre>`
        : `<div class="code-empty">Sélectionne un fichier dans le projet pour afficher son code source.</div>`}
    </div>
  </div>`;
}

function renderVerifyTab(p) {
  const errors = (p.issues || []).filter((i) => i.severity === 'error');
  const warnings = (p.issues || []).filter((i) => i.severity === 'warning');
  const infos = (p.issues || []).filter((i) => i.severity === 'info');
  const issueRow = (i) => `<div class="issue ${esc(i.severity)}"><span class="tag">${esc(i.severity === 'error' ? 'erreur' : i.severity === 'warning' ? 'alerte' : 'info')}</span>
    <div><div>${esc(i.message)}</div><div class="loc">${esc(i.file || '')}${i.line ? `:${i.line}` : ''} · ${esc(i.code || '')}</div></div></div>`;
  return `<div class="panel">
    <h2>Rapport de vérification</h2>
    <p class="sub" style="color:var(--dim);font-size:12.5px;margin:4px 0 12px">Analyse statique Luau (structure, équilibrage des blocs, RemoteEvents déclarés, API utilisées) + corrections automatiques appliquées.</p>
    <div class="stats-row" style="margin-top:0">
      <div class="stat ${errors.length ? 'red' : 'green'}"><div class="v">${fmt(errors.length)}</div><div class="k">Erreurs restantes</div></div>
      <div class="stat amber"><div class="v">${fmt(warnings.length)}</div><div class="k">Avertissements</div></div>
      <div class="stat"><div class="v">${fmt((p.applied || []).length)}</div><div class="k">Corrections appliquées</div></div>
      <div class="stat"><div class="v">${fmt(infos.length)}</div><div class="k">Notes</div></div>
    </div>
    <div style="margin-top:16px">
      ${[...errors, ...warnings, ...infos].length ? [...errors, ...warnings, ...infos].map(issueRow).join('') : `<div class="empty" style="padding:24px"><h3>✓ Tous les contrôles passent</h3><p>Aucune erreur ni avertissement sur les ${fmt(p.files.length)} fichiers du projet.</p></div>`}
    </div>
    ${(p.applied || []).length ? `<h2 style="margin-top:20px;font-size:16px">Corrections automatiques</h2><ul class="list-clean" style="margin-top:10px">${p.applied.map((a) => `<li><b>${esc(a.file)}</b>${a.line ? `:${a.line}` : ''} — ${esc(a.reason || a.code || '')}</li>`).join('')}</ul>` : ''}
  </div>`;
}

function renderHistoryTab(p) {
  const history = p.history || [];
  if (!history.length) return `<div class="empty"><h3>Aucun historique</h3><p>Les modifications futures apparaîtront ici.</p></div>`;
  return `<ul class="history">${history.map((h) => `<li>
    <div class="h-head"><span class="h-title">${esc(h.title)}</span><span class="h-time">${esc(formatDate(h.at))} · ${esc(timeAgo(h.at))}</span></div>
    <div class="h-body">${esc(h.summary || '')}</div>
    ${h.source ? `<div class="h-body" style="color:var(--dim);font-size:12px;">Source : ${esc(h.source)}</div>` : ''}
    ${(h.changes || []).length ? `<div class="h-changes">${h.changes.slice(0, 24).map((c) => `<span>${esc(c)}</span>`).join('')}${h.changes.length > 24 ? `<span>+${h.changes.length - 24}</span>` : ''}</div>` : ''}
  </li>`).join('')}</ul>`;
}

function renderProject() {
  const p = state.project;
  if (!p) return;
  const tabs = [
    ['overview', 'Aperçu & concept'],
    ['files', 'Fichiers'],
    ['verify', `Vérification${p.errors ? ` (${p.errors})` : ''}`],
    ['history', `Historique (${(p.history || []).length})`],
  ];
  const html = `
    <div class="project-head">
      <div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
          <a class="btn btn-ghost btn-sm" href="#/projects">← Mes projets</a>
          <span class="status status-${esc(p.status)}">${esc(statusLabel(p.status))}</span>
        </div>
        <h1>${esc(p.name)}</h1>
        <p class="sub">${esc(p.description || p.prompt)}</p>
        <div class="project-badges">
          <span class="pill">Genre <b>${esc(p.genreLabel || p.genre)}</b></span>
          <span class="pill">Dernière modification <b>${esc(timeAgo(p.updatedAt))}</b></span>
          <span class="pill">Source <b>${esc(p.source || 'moteur local')}</b></span>
          <span class="pill">Place .rbxlx <b>${esc(fmt(Math.round((p.placeBytes || 0) / 1024)))} Ko</b></span>
        </div>
      </div>
      <div class="project-actions">
        <button class="btn btn-primary btn-sm" id="btn-enhance-project">✨ Améliorer mon jeu</button>
        <a class="btn btn-secondary btn-sm" href="/api/projects/${encodeURIComponent(p.id)}/export.zip" download>⬇ Export ZIP</a>
        <a class="btn btn-ghost btn-sm" href="/api/projects/${encodeURIComponent(p.id)}/place" download>Place .rbxlx</a>
      </div>
    </div>

    <div class="stats-row">
      <div class="stat"><div class="v">${fmt(p.stats?.lines || 0)}</div><div class="k">Lignes Luau</div></div>
      <div class="stat"><div class="v">${fmt(p.stats?.files || 0)}</div><div class="k">Fichiers</div></div>
      <div class="stat"><div class="v">${fmt(p.stats?.scripts || 0)}</div><div class="k">Scripts</div></div>
      <div class="stat"><div class="v">${fmt(p.stats?.parts || 0)}</div><div class="k">Pièces 3D</div></div>
      <div class="stat"><div class="v">${fmt(p.stats?.models || 0)}</div><div class="k">Modèles 3D</div></div>
      <div class="stat ${p.errors ? 'red' : 'green'}"><div class="v">${fmt(p.errors || 0)}</div><div class="k">Erreurs</div></div>
    </div>

    <div class="panel" style="margin-top:16px">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between">
        <div><b style="font-size:14px">Régénérer une partie du projet</b><div style="color:var(--dim);font-size:12.5px;margin-top:2px">Sans recommencer tout le jeu : choisissez ce qui doit être reconstruit.</div></div>
        <div class="card-actions">
          <button class="btn btn-ghost btn-sm" data-regen="config">Config</button>
          <button class="btn btn-ghost btn-sm" data-regen="map">Map 3D</button>
          <button class="btn btn-ghost btn-sm" data-regen="scripts">Scripts</button>
          <button class="btn btn-ghost btn-sm" data-regen="verify">Vérifier</button>
          <button class="btn btn-secondary btn-sm" data-regen="all">Tout régénérer</button>
        </div>
      </div>
    </div>

    <div class="tabs" role="tablist">
      ${tabs.map(([id, label]) => `<button class="tab ${state.tab === id ? 'active' : ''}" data-tab="${id}" role="tab" aria-selected="${state.tab === id}">${esc(label)}</button>`).join('')}
    </div>
    <div class="tab-body" id="tab-body">
      ${state.tab === 'overview' ? renderOverviewTab(p) : state.tab === 'files' ? renderFilesTab(p) : state.tab === 'verify' ? renderVerifyTab(p) : renderHistoryTab(p)}
    </div>`;
  $('#app').innerHTML = html;
  bindProjectEvents();
}

function bindProjectEvents() {
  const p = state.project;
  $('.project-actions #btn-enhance-project')?.addEventListener('click', () => openEnhanceModal(p.id));
  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.tab = tab.dataset.tab;
      renderProject();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  $$('[data-regen]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const scope = btn.dataset.regen;
      btn.disabled = true;
      const old = btn.textContent;
      btn.innerHTML = '<span class="spinner"></span>';
      try {
        const res = await api(`/api/projects/${encodeURIComponent(p.id)}/regenerate`, { body: { scope } });
        state.project = res.project;
        toast(`Régénération terminée : ${res.entry?.summary || scope}`, 'ok');
        renderProject();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = old;
      }
    });
  });
  $$('#file-tree .file-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const path = btn.dataset.file;
      try {
        const data = await api(`/api/projects/${encodeURIComponent(p.id)}/file?path=${encodeURIComponent(path)}`);
        state.openFile = path;
        state.openSource = data.source;
        renderProject();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });
  $('#btn-copy-file')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.openSource || '');
      toast('Fichier copié dans le presse-papiers.', 'ok');
    } catch {
      toast('Copie impossible dans ce navigateur.', 'error');
    }
  });
  $('#btn-download-file')?.addEventListener('click', () => {
    const blob = new Blob([state.openSource || ''], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = state.openFile.split('/').pop();
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

async function openProject(id) {
  $('#app').innerHTML = `<div class="empty"><span class="spinner"></span><p style="margin-top:12px">Chargement du projet…</p></div>`;
  state.project = null;
  state.openFile = null;
  state.openSource = null;
  state.tab = 'overview';
  try {
    state.project = await api(`/api/projects/${encodeURIComponent(id)}`);
    renderProject();
  } catch (err) {
    $('#app').innerHTML = `<div class="empty"><h3>Projet introuvable</h3><p>${esc(err.message)}</p><a class="btn btn-primary" href="#/projects">Mes projets</a></div>`;
  }
}

/* ------------------------------------------------------------------ */
/* Modal d'amélioration                                                */
/* ------------------------------------------------------------------ */

function closeModal() {
  $('#modal-root').innerHTML = '';
  document.removeEventListener('keydown', onModalKey);
}
function onModalKey(e) {
  if (e.key === 'Escape') closeModal();
}

async function openEnhanceModal(preselect = '') {
  if (!state.projects.length) await loadProjects();
  if (!state.projects.length) {
    toast('Génère d’abord un projet, puis tu pourras l’améliorer.', 'error');
    if (state.view === 'home') $('#prompt-input')?.focus();
    return;
  }
  const selected = preselect || state.projects[0].id;
  $('#modal-root').innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="enhance-title">
        <h3 id="enhance-title">✨ Améliorer mon jeu</h3>
        <p class="hint">L'assistant IA de développement comprend le contexte du projet et modifie uniquement les fichiers concernés (config, map, scripts, docs).</p>
        <label for="enhance-project">Projet à modifier</label>
        <select id="enhance-project">
          ${state.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} — ${esc(p.genreLabel || p.genre)}</option>`).join('')}
        </select>
        <label for="enhance-instruction">Instruction</label>
        <textarea id="enhance-instruction" maxlength="1200" placeholder="Ex. : Ajoute 5 mondes, rends les pets plus puissants et ajoute une boutique"></textarea>
        <div class="examples" style="margin-top:10px">
          ${ENHANCE_SUGGESTIONS.map((s) => `<button class="example-chip" data-suggestion="${esc(s)}">${esc(s)}</button>`).join('')}
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="enhance-cancel">Annuler</button>
          <button class="btn btn-primary" id="enhance-submit">Améliorer le jeu</button>
        </div>
      </div>
    </div>`;
  document.addEventListener('keydown', onModalKey);
  const box = $('#enhance-instruction');
  box.focus();
  $$('[data-suggestion]').forEach((chip) => {
    chip.addEventListener('click', () => {
      box.value = box.value.trim() ? `${box.value.trim()}, ${chip.dataset.suggestion}` : chip.dataset.suggestion;
      box.focus();
    });
  });
  $('#modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  $('#enhance-cancel').addEventListener('click', closeModal);
  $('#enhance-submit').addEventListener('click', async () => {
    const projectId = $('#enhance-project').value;
    const instruction = box.value.trim();
    if (instruction.length < 4) {
      toast('Décris la modification souhaitée.', 'error');
      box.focus();
      return;
    }
    const btn = $('#enhance-submit');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> MODIFICATION…';
    try {
      const res = await api(`/api/projects/${encodeURIComponent(projectId)}/enhance`, { body: { instruction } });
      closeModal();
      await loadProjects();
      toast(`Jeu amélioré : ${res.entry?.summary || instruction}`, 'ok');
      if (state.view === 'project' && state.project?.id === projectId) {
        state.project = res.project;
        state.tab = 'overview';
        renderProject();
      } else {
        navigate(`#/project/${encodeURIComponent(projectId)}`);
      }
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Améliorer le jeu';
    }
  });
}

/* ------------------------------------------------------------------ */
/* Page configuration IA                                               */
/* ------------------------------------------------------------------ */

function renderConfig() {
  const s = state.aiStatus || {};
  $('#app').innerHTML = `
    <div class="section-head">
      <div><h2>Intelligence artificielle & configuration</h2><p class="sub">Architecture sécurisée : la clé IA reste côté serveur, jamais exposée aux utilisateurs.</p></div>
    </div>
    <div class="panel">
      <h2>État actuel</h2>
      <div class="project-badges" style="margin-top:10px">
        <span class="pill">Mode <b>${s.configured ? 'Enrichissement IA distante actif' : 'Moteur local déterministe'}</b></span>
        <span class="pill">Modèle <b>${esc(s.model || 'non configuré')}</b></span>
      </div>
      <p class="hint" style="margin-top:12px;color:var(--muted);font-size:13.5px;line-height:1.55">${esc(s.note || '')}</p>
    </div>
    <div class="panel" style="margin-top:16px">
      <h2>Activer une IA de génération de code</h2>
      <p class="hint" style="margin:8px 0 12px;color:var(--muted);font-size:13.5px;line-height:1.55">Le serveur appelle une API compatible OpenAI (chat completions) côté serveur : elle enrichit le concept du jeu et génère des correctifs Luau, qui sont ensuite vérifiés par le contrôleur statique. Sans clé, le moteur local génère et vérifie quand même les projets.</p>
      <table class="env-table">
        <tr><th>Variable d'environnement</th><th>Rôle</th></tr>
        <tr><td><code>AI_API_KEY</code></td><td>Clé API secrète du fournisseur IA (obligatoire pour activer l'IA)</td></tr>
        <tr><td><code>AI_BASE_URL</code></td><td>Endpoint compatible OpenAI (défaut : <code>https://api.openai.com/v1</code>)</td></tr>
        <tr><td><code>AI_MODEL</code></td><td>Modèle à utiliser (défaut : <code>gpt-4o-mini</code>)</td></tr>
      </table>
      <p class="hint" style="margin-top:12px;color:var(--dim);font-size:12.5px">Dans AppJet : Settings → Environment variables, puis redéploie l'application. Les variables ne sont jamais injectées dans le navigateur.</p>
    </div>
    <div class="panel" style="margin-top:16px">
      <h2>Comment le projet généré s'ouvre dans Roblox Studio</h2>
      <ol class="list-clean" style="margin-top:12px;padding-left:0">
        <li><b>1.</b> Télécharge le projet au format ZIP (ou la place <code>.rbxlx</code>).</li>
        <li><b>2.</b> Installateur Roblox : l'archive contient les scripts Luau, la configuration et les modèles 3D à placer dans <code>ServerScriptService</code>, <code>ServerStorage</code>, <code>ReplicatedStorage</code>, <code>StarterPlayer</code>.</li>
        <li><b>3.</b> Le fichier <code>.rbxlx</code> peut être ouvert directement dans Roblox Studio (File → Open), la place contient la map, le spawn, les RemoteEvents et les scripts.</li>
        <li><b>4.</b> Le fichier <code>docs/INSTALLATION.md</code> décrit la structure complète dossier par dossier.</li>
      </ol>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Boucle de rendu                                                     */
/* ------------------------------------------------------------------ */

async function render() {
  clearTimeout(state.jobTimer);
  state.jobTimer = null;
  const route = parseRoute();
  state.view = route.name;
  $$('.nav-link').forEach((link) => link.classList.toggle('active', link.dataset.nav === (route.name === 'job' || route.name === 'project' ? 'projects' : route.name)));

  if (route.name === 'home') {
    await loadProjects();
    const input = renderHome();
    if (!document.activeElement || document.activeElement === document.body) input?.focus();
  } else if (route.name === 'projects') {
    await loadProjects();
    renderProjects();
  } else if (route.name === 'job') {
    renderJob(route.id);
  } else if (route.name === 'project') {
    await openProject(route.id);
  } else if (route.name === 'config') {
    if (!state.aiStatus) await loadAiStatus();
    renderConfig();
  }
}

window.addEventListener('hashchange', () => {
  window.scrollTo({ top: 0 });
  render();
});

(async function boot() {
  await loadAiStatus();
  await render();
})();
