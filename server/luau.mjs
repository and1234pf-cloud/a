// Vérificateur et correcteur Luau : tokenizer, contrôle de blocs, contrôles sémantiques
// spécifiques à Roblox, et auto-correction déterministe des erreurs réparables.

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in',
  'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while',
]);

export const KNOWN_SERVICES = new Set([
  'Players', 'Workspace', 'Lighting', 'ReplicatedStorage', 'ReplicatedFirst', 'ServerScriptService',
  'ServerStorage', 'StarterGui', 'StarterPlayer', 'StarterPack', 'Teams', 'SoundService', 'Chat',
  'TextChatService', 'DataStoreService', 'MarketplaceService', 'HttpService', 'TweenService',
  'RunService', 'UserInputService', 'ContextActionService', 'GuiService', 'Debris', 'PhysicsService',
  'CollectionService', 'PathfindingService', 'TeleportService', 'BadgeService', 'GroupService',
  'MessagingService', 'MemoryStoreService', 'InsertService', 'SocialService', 'NotificationService',
  'AnalyticsService', 'LocalizationService', 'PolicyService', 'ProximityPromptService', 'VRService',
  'AssetService', 'ContentProvider', 'HapticService', 'ScriptContext', 'VoiceChatService',
]);

const SERVER_ONLY = ['DataStoreService', 'ServerStorage', 'ServerScriptService', 'MessagingService', 'MemoryStoreService'];
const CLIENT_ONLY_PATTERNS = [
  { re: /\bLocalPlayer\b/, label: 'Players.LocalPlayer' },
  { re: /\bUserInputService\b/, label: 'UserInputService' },
  { re: /\bScreenGui\b/, label: 'ScreenGui (interface côté client)' },
];

const EXPR_OPS = new Set(['=', '(', ',', '{', '..', '+', '-', '*', '/', '%', '^', '==', '~=', '<', '>', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '^=', '//']);

function countNewlines(str) {
  let n = 0;
  for (let i = 0; i < str.length; i++) if (str.charCodeAt(i) === 10) n++;
  return n;
}

export function tokenize(source) {
  const tokens = [];
  const errors = [];
  const n = source.length;
  let i = 0;
  let line = 1;
  const push = (type, value, atLine) => tokens.push({ type, value, line: atLine ?? line });

  while (i < n) {
    const ch = source[i];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }

    // commentaires
    if (ch === '-' && source[i + 1] === '-') {
      if (source[i + 2] === '[') {
        const m = /^\[(=*)\[/.exec(source.slice(i + 2));
        if (m) {
          const closer = ']' + m[1] + ']';
          const end = source.indexOf(closer, i + 2 + m[0].length);
          if (end === -1) {
            errors.push({ code: 'E_UNCLOSED_COMMENT', message: 'Commentaire long non fermé', line });
            i = n;
            continue;
          }
          line += countNewlines(source.slice(i, end));
          i = end + closer.length;
          continue;
        }
      }
      const nl = source.indexOf('\n', i);
      i = nl === -1 ? n : nl;
      continue;
    }

    // chaînes longues [[ ]] / [==[ ]==]
    if (ch === '[') {
      const m = /^\[(=*)\[/.exec(source.slice(i));
      if (m) {
        const closer = ']' + m[1] + ']';
        const end = source.indexOf(closer, i + m[0].length);
        if (end === -1) {
          errors.push({ code: 'E_UNCLOSED_STRING', message: 'Chaîne longue non fermée', line });
          i = n;
          continue;
        }
        const value = source.slice(i + m[0].length, end);
        line += countNewlines(value);
        push('string', value);
        i = end + closer.length;
        continue;
      }
    }

    // chaînes courtes
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let closed = false;
      let value = '';
      while (j < n) {
        const c = source[j];
        if (c === '\\') { value += c + (source[j + 1] ?? ''); j += 2; continue; }
        if (c === ch) { closed = true; break; }
        if (c === '\n') break;
        value += c;
        j++;
      }
      if (!closed) errors.push({ code: 'E_UNCLOSED_STRING', message: 'Chaîne non fermée', line });
      push('string', value);
      i = closed ? j + 1 : j;
      continue;
    }

    // identifiants / mots-clés
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_]/.test(source[j])) j++;
      const word = source.slice(i, j);
      push(KEYWORDS.has(word) ? 'keyword' : 'ident', word);
      i = j;
      continue;
    }

    // nombres
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < n && /[0-9a-fA-FxXoObB._]/.test(source[j])) j++;
      push('number', source.slice(i, j));
      i = j;
      continue;
    }

    // opérateurs
    const three = source.slice(i, i + 3);
    if (three === '...' || three === '//=') { push('op', three); i += 3; continue; }
    const two = source.slice(i, i + 2);
    if (['..', '==', '~=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '^=', '//', '::', '->'].includes(two)) {
      push('op', two);
      i += 2;
      continue;
    }
    push('op', ch);
    i++;
  }

  return { tokens, errors };
}

/** Analyse syntaxique : blocs, parenthèses, chaînes. */
export function syntaxCheck(source) {
  const { tokens, errors } = tokenize(source);
  const stack = [];
  const brackets = [];
  const pairs = { ')': '(', ']': '[', '}': '{' };

  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx];

    if (t.type === 'op') {
      if (t.value === '(' || t.value === '[' || t.value === '{') {
        brackets.push({ value: t.value, line: t.line });
      } else if (t.value === ')' || t.value === ']' || t.value === '}') {
        const open = brackets.pop();
        if (!open) {
          errors.push({ code: 'E_BRACKET', message: `Parenthesis " ${t.value}" sans ouverture`, line: t.line });
        } else if (open.value !== pairs[t.value]) {
          errors.push({ code: 'E_BRACKET', message: `Fermeture "${t.value}" ne correspond pas à "${open.value}" (ligne ${open.line})`, line: t.line });
        }
      }
      continue;
    }

    if (t.type !== 'keyword') continue;

    if (t.value === 'function' || t.value === 'if' || t.value === 'for' || t.value === 'while' || t.value === 'repeat') {
      let type = t.value;
      if (type === 'if') {
        const prev = tokens[idx - 1];
        const isExpr = prev && ((prev.type === 'op' && EXPR_OPS.has(prev.value))
          || (prev.type === 'keyword' && ['return', 'and', 'or', 'not'].includes(prev.value)));
        if (isExpr) type = 'ifexpr';
      }
      stack.push({ type, line: t.line, hasDo: false });
      continue;
    }

    if (t.value === 'do') {
      const top = stack[stack.length - 1];
      if (top && (top.type === 'for' || top.type === 'while') && !top.hasDo) top.hasDo = true;
      else stack.push({ type: 'do', line: t.line, hasDo: true });
      continue;
    }

    if (t.value === 'end') {
      const top = stack.pop();
      if (!top) {
        errors.push({ code: 'E_UNEXPECTED_END', message: '"end" inattendu (aucun bloc ouvert)', line: t.line });
      } else if (top.type === 'repeat') {
        errors.push({ code: 'E_BLOCK_MISMATCH', message: `"end" ferme un bloc "repeat" ouvert ligne ${top.line} (attendu : until)`, line: t.line });
      }
      continue;
    }

    if (t.value === 'until') {
      const top = stack.pop();
      if (!top) errors.push({ code: 'E_UNEXPECTED_UNTIL', message: '"until" inattendu (aucun repeat ouvert)', line: t.line });
      else if (top.type !== 'repeat') {
        errors.push({ code: 'E_BLOCK_MISMATCH', message: `"until" ferme un bloc "${top.type}" ouvert ligne ${top.line}`, line: t.line });
      }
      continue;
    }

    if (t.value === 'else') {
      const top = stack[stack.length - 1];
      if (top && top.type === 'ifexpr') stack.pop();
      continue;
    }
  }

  for (const open of stack) {
    errors.push({ code: 'E_UNCLOSED_BLOCK', message: `Bloc "${open.type}" ouvert ligne ${open.line} non fermé`, line: open.line });
  }
  for (const open of brackets) {
    errors.push({ code: 'E_UNCLOSED_BRACKET', message: `"${open.value}" ouvert ligne ${open.line} non fermé`, line: open.line });
  }

  return { errors, tokens, openBlocks: stack };
}

export function classifyFile(filePath) {
  if (filePath.endsWith('.client.lua')) return 'client';
  if (filePath.endsWith('.server.lua')) return 'server';
  if (filePath.includes('StarterPlayer') || filePath.includes('StarterGui')) return 'client';
  if (filePath.includes('ServerScriptService') || filePath.includes('ServerStorage')) return 'server';
  return 'shared';
}

export function classNameForPath(filePath) {
  if (filePath.endsWith('.server.lua')) return 'Script';
  if (filePath.endsWith('.client.lua')) return 'LocalScript';
  if (filePath.endsWith('.lua')) return 'ModuleScript';
  return null;
}

function lineColForOffset(source, offset) {
  return source.slice(0, offset).split('\n').length;
}

/**
 * Vérification complète d'un projet (fichiers Luau + contexte des remotes).
 * @returns {{issues: object[], checked: number}}
 */
export function verifyFiles(files, context = {}) {
  const issues = [];
  const remotes = new Set(context.remotes || []);
  const modules = new Set(context.modules || []);

  for (const file of files) {
    const cls = classNameForPath(file.path);
    if (!cls) continue;
    const role = classifyFile(file.path);
    const src = file.source || '';
    const { errors } = syntaxCheck(src);
    for (const err of errors) {
      issues.push({ ...err, file: file.path, severity: 'error', fixable: err.code === 'E_UNCLOSED_BLOCK' });
    }

    const lines = src.split('\n');
    const push = (severity, code, message, line, fixable = false) => {
      issues.push({ severity, code, message, line, file: file.path, fixable });
    };

    // services inconnus + API interdites selon le contexte
    lines.forEach((text, index) => {
      const line = index + 1;
      for (const m of text.matchAll(/game:GetService\(\s*["']([A-Za-z0-9_]+)["']\s*\)/g)) {
        if (!KNOWN_SERVICES.has(m[1])) push('error', 'E_UNKNOWN_SERVICE', `Service Roblox inconnu : ${m[1]}`, line);
      }
      if (role === 'client') {
        for (const svc of SERVER_ONLY) {
          if (text.includes(`GetService("${svc}")`) || text.includes(`GetService('${svc}')`)) {
            push('error', 'E_SERVER_API_ON_CLIENT', `Service serveur ${svc} utilisé dans un LocalScript/module client`, line);
          }
        }
      }
      if (role === 'server') {
        for (const pattern of CLIENT_ONLY_PATTERNS) {
          if (pattern.re.test(text)) {
            push('warning', 'W_CLIENT_API_ON_SERVER', `API client "${pattern.label}" détectée dans un script serveur`, line);
          }
        }
      }
    });

    // remotes utilisés via Net.get("...")
    if (/Net\.get\(/.test(src)) {
      for (const m of src.matchAll(/Net\.get\(\s*["']([^"']+)["']\s*\)/g)) {
        if (remotes.size && !remotes.has(m[1])) {
          push('error', 'E_UNKNOWN_REMOTE', `RemoteEvent non déclaré dans le projet : ${m[1]}`, lineColForOffset(src, m.index));
        }
      }
    }

    // modules requis via require(ReplicatedStorage.Shared.X)
    if (modules.size) {
      for (const m of src.matchAll(/require\(\s*ReplicatedStorage\.Shared\.([A-Za-z0-9_]+)\s*\)/g)) {
        if (!modules.has(m[1])) {
          push('error', 'E_UNKNOWN_MODULE', `Module partagé inexistant : Shared.${m[1]}`, lineColForOffset(src, m.index));
        }
      }
    }

    // bonnes pratiques / code déprécié
    const legacy = [
      { re: /(^|[^.\w])wait\(/g, code: 'W_LEGACY_WAIT', message: 'wait() déprécié — utiliser task.wait()', fixable: true },
      { re: /(^|[^.\w])spawn\(/g, code: 'W_LEGACY_SPAWN', message: 'spawn() déprécié — utiliser task.spawn()', fixable: true },
      { re: /(^|[^.\w])delay\(/g, code: 'W_LEGACY_DELAY', message: 'delay() déprécié — utiliser task.delay()', fixable: true },
      { re: /game\.Workspace\b/g, code: 'W_LEGACY_WORKSPACE', message: 'game.Workspace — utiliser workspace', fixable: true },
    ];
    for (const rule of legacy) {
      for (const m of src.matchAll(rule.re)) {
        push('warning', rule.code, rule.message, lineColForOffset(src, m.index), rule.fixable);
      }
    }

    // boucle infinie sans yield
    for (const m of src.matchAll(/while\s+true\s+do/g)) {
      const chunk = src.slice(m.index, m.index + 600);
      const nextEnd = chunk.indexOf('\nend');
      const body = nextEnd === -1 ? chunk : chunk.slice(0, nextEnd);
      if (!/\b(task\.wait|wait)\s*\(|\bWaitForChild\b|\bRunService\b|\btask\.wait\b/.test(body)) {
        push('warning', 'W_BUSY_LOOP', 'Boucle "while true do" sans yield (task.wait) : risque de saturation', lineColForOffset(src, m.index));
      }
    }
  }

  return { issues, checked: files.length };
}

/**
 * Auto-correction déterministe : remplacements de code déprécié et fermeture des blocs oubliés.
 */
export function autoFixSource(filePath, source) {
  const applied = [];
  let out = source;
  const replacements = [
    { re: /(^|[^.\w])wait\(/g, to: '$1task.wait(', label: 'wait() → task.wait()' },
    { re: /(^|[^.\w])spawn\(/g, to: '$1task.spawn(', label: 'spawn() → task.spawn()' },
    { re: /(^|[^.\w])delay\(/g, to: '$1task.delay(', label: 'delay() → task.delay()' },
    { re: /game\.Workspace\b/g, to: 'workspace', label: 'game.Workspace → workspace' },
  ];
  for (const rep of replacements) {
    if (rep.re.test(out)) {
      out = out.replace(rep.re, rep.to);
      applied.push(rep.label);
    }
  }
  const { openBlocks } = syntaxCheck(out);
  const closers = openBlocks.filter((b) => b.type !== 'ifexpr').reverse();
  if (closers.length) {
    let addition = '';
    for (const block of closers) {
      addition += block.type === 'repeat' ? '\nuntil true -- [auto-fix]' : '\nend -- [auto-fix]';
      applied.push(`Bloc "${block.type}" (ligne ${block.line}) fermé automatiquement`);
    }
    out += addition + '\n';
  }
  return { text: out, applied };
}

export function statsForSources(files) {
  let lines = 0;
  let scripts = 0;
  for (const file of files) {
    if (!classNameForPath(file.path)) continue;
    scripts++;
    lines += (file.source || '').split('\n').length;
  }
  return { scripts, lines };
}
