// Générateur de fichier Place Roblox (.rbxlx, format XML version 4).
// Produit une place ouvrable dans Roblox Studio : services, dossiers, scripts Luau et géométrie de map.
import { classNameForPath } from './luau.mjs';

const MATERIAL_TOKENS = {
  Plastic: 256,
  SmoothPlastic: 272,
  Neon: 288,
  Wood: 512,
  WoodPlanks: 528,
  Marble: 784,
  Slate: 800,
  Concrete: 816,
  Granite: 832,
  Brick: 848,
  Pebble: 864,
  Cobblestone: 880,
  Grass: 1280,
  Sand: 1296,
  Ice: 1536,
  Glass: 1568,
  Metal: 1088,
  DiamondPlate: 1056,
  Foil: 1072,
  CorrodedMetal: 1040,
  ForceField: 1584,
};

const SERVICE_CLASSES = new Set([
  'Workspace', 'ReplicatedStorage', 'ServerScriptService', 'ServerStorage', 'StarterGui',
  'StarterPlayer', 'Lighting', 'SoundService', 'Teams', 'ReplicatedFirst',
]);

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function color3uint8(hex) {
  const clean = String(hex || '#ffffff').replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return 0xff000000 + (r << 16) + (g << 8) + b;
}

function num(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 1000) / 1000);
}

class Ref {
  constructor() { this.n = 0; }
  next() { return `RBX${this.n++}`; }
}

function partXml(part, ref, indent) {
  const pad = ' '.repeat(indent);
  const [x, y, z] = part.position;
  const [sx, sy, sz] = part.size;
  const material = MATERIAL_TOKENS[part.material] || MATERIAL_TOKENS.Plastic;
  const shape = part.shape === 'ball' ? 0 : part.shape === 'cylinder' ? 2 : 1;
  const lines = [];
  lines.push(`${pad}<Item class="Part" referent="${ref.next()}">`);
  lines.push(`${pad}  <Properties>`);
  lines.push(`${pad}    <string name="Name">${escapeXml(part.name)}</string>`);
  lines.push(`${pad}    <CoordinateFrame name="CFrame">`);
  lines.push(`${pad}      <X>${num(x)}</X><Y>${num(y)}</Y><Z>${num(z)}</Z>`);
  lines.push(`${pad}      <R00>1</R00><R01>0</R01><R02>0</R02>`);
  lines.push(`${pad}      <R10>0</R10><R11>1</R11><R12>0</R12>`);
  lines.push(`${pad}      <R20>0</R20><R21>0</R21><R22>1</R22>`);
  lines.push(`${pad}    </CoordinateFrame>`);
  lines.push(`${pad}    <Vector3 name="size"><X>${num(sx)}</X><Y>${num(sy)}</Y><Z>${num(sz)}</Z></Vector3>`);
  lines.push(`${pad}    <Color3uint8 name="Color3uint8">${color3uint8(part.color)}</Color3uint8>`);
  lines.push(`${pad}    <bool name="Anchored">true</bool>`);
  lines.push(`${pad}    <token name="shape">${shape}</token>`);
  lines.push(`${pad}    <token name="Material">${material}</token>`);
  if (part.transparency) {
    lines.push(`${pad}    <float name="Transparency">${num(part.transparency)}</float>`);
  }
  if (part.canCollide === false) lines.push(`${pad}    <bool name="CanCollide">false</bool>`);
  if (part.tag) {
    lines.push(`${pad}    <BinaryString name="AttributesSerialize"></BinaryString>`);
  }
  lines.push(`${pad}  </Properties>`);
  if (part.tag) {
    lines.push(`${pad}  <Item class="StringValue" referent="${ref.next()}">`);
    lines.push(`${pad}    <Properties>`);
    lines.push(`${pad}      <string name="Name">RBG_Tag</string>`);
    lines.push(`${pad}      <string name="Value">${escapeXml(part.tag)}</string>`);
    lines.push(`${pad}    </Properties>`);
    lines.push(`${pad}  </Item>`);
  }
  lines.push(`${pad}</Item>`);
  return lines.join('\n');
}

function spawnXml(spawn, ref, indent) {
  const pad = ' '.repeat(indent);
  const [x, y, z] = spawn.position;
  const [sx, sy, sz] = spawn.size || [12, 1, 12];
  return [
    `${pad}<Item class="SpawnLocation" referent="${ref.next()}">`,
    `${pad}  <Properties>`,
    `${pad}    <string name="Name">SpawnLocation</string>`,
    `${pad}    <CoordinateFrame name="CFrame">`,
    `${pad}      <X>${num(x)}</X><Y>${num(y)}</Y><Z>${num(z)}</Z>`,
    `${pad}      <R00>1</R00><R01>0</R01><R02>0</R02>`,
    `${pad}      <R10>0</R10><R11>1</R11><R12>0</R12>`,
    `${pad}      <R20>0</R20><R21>0</R21><R22>1</R22>`,
    `${pad}    </CoordinateFrame>`,
    `${pad}    <Vector3 name="size"><X>${num(sx)}</X><Y>${num(sy)}</Y><Z>${num(sz)}</Z></Vector3>`,
    `${pad}    <bool name="Anchored">true</bool>`,
    `${pad}    <bool name="Neutral">true</bool>`,
    `${pad}    <Color3uint8 name="Color3uint8">${color3uint8('#7c3aed')}</Color3uint8>`,
    `${pad}  </Properties>`,
    `${pad}</Item>`,
  ].join('\n');
}

function scriptItemXml(name, className, source, ref, indent) {
  const pad = ' '.repeat(indent);
  return [
    `${pad}<Item class="${className}" referent="${ref.next()}">`,
    `${pad}  <Properties>`,
    `${pad}    <string name="Name">${escapeXml(name)}</string>`,
    `${pad}    <ProtectedString name="Source">${escapeXml(source)}</ProtectedString>`,
    `${pad}    <bool name="Disabled">false</bool>`,
    `${pad}  </Properties>`,
    `${pad}</Item>`,
  ].join('\n');
}

function folderItemXml(name, className, childrenXml, ref, indent) {
  const pad = ' '.repeat(indent);
  const out = [
    `${pad}<Item class="${className}" referent="${ref.next()}">`,
    `${pad}  <Properties>`,
    `${pad}    <string name="Name">${escapeXml(name)}</string>`,
    `${pad}  </Properties>`,
  ];
  if (childrenXml) out.push(childrenXml);
  out.push(`${pad}</Item>`);
  return out.join('\n');
}

function baseName(filePath) {
  return filePath.split('/').pop().replace(/\.(server|client)?lua$/, '');
}

function buildTree(files) {
  const services = new Map();
  for (const file of files) {
    const cls = classNameForPath(file.path);
    if (!cls) continue;
    const segments = file.path.replace(/^src\//, '').split('/');
    const service = segments[0];
    if (!SERVICE_CLASSES.has(service)) continue;
    if (!services.has(service)) services.set(service, { className: service, name: service, folders: new Map(), items: [] });
    let node = services.get(service);
    for (const folderName of segments.slice(1, -1)) {
      if (!node.folders.has(folderName)) {
        let folderClass = 'Folder';
        if (service === 'StarterPlayer') {
          if (folderName === 'StarterPlayerScripts') folderClass = 'StarterPlayerScripts';
          else if (folderName === 'StarterCharacterScripts') folderClass = 'StarterCharacterScripts';
        }
        node.folders.set(folderName, { className: folderClass, name: folderName, folders: new Map(), items: [], service });
      }
      node = node.folders.get(folderName);
    }
    node.items.push({ name: baseName(file.path), className: cls, source: file.source || '' });
  }
  return services;
}

function renderNode(node, ref, indent) {
  const pad = ' '.repeat(indent);
  const childPad = ' '.repeat(indent + 2);
  const children = [];
  for (const item of node.items) {
    children.push(scriptItemXml(item.name, item.className, item.source, ref, indent + 2));
  }
  for (const folder of node.folders.values()) {
    children.push(renderNode(folder, ref, indent + 2));
  }
  if (!children.length) return '';
  return `${pad}<Item class="${node.className}" referent="${ref.next()}">\n${pad}  <Properties>\n${pad}    <string name="Name">${escapeXml(node.name)}</string>\n${pad}  </Properties>\n${children.join('\n')}\n${pad}</Item>`;
}

/**
 * Construit le XML d'une place Roblox.
 * @param {{name: string, files: {path: string, source: string}[], map: {parts: object[], spawn: object}, remotes: {name: string}[]}} project
 */
export function buildPlaceXml(project) {
  const ref = new Ref();
  const services = buildTree(project.files || []);
  const body = [];

  // Workspace : géométrie de la map + spawn
  const mapParts = [];
  if (project.map?.spawn) mapParts.push(spawnXml(project.map.spawn, ref, 2));
  for (const part of project.map?.parts || []) mapParts.push(partXml(part, ref, 2));
  const mapFolder = mapParts.length
    ? `${folderItemXml('RBG_Map', 'Folder', mapParts.join('\n'), ref, 4)}`
    : '';

  const wsChildren = [];
  if (mapFolder) {
    wsChildren.push(`    <Item class="Folder" referent="${ref.next()}">\n      <Properties>\n        <string name="Name">RBG_Map</string>\n      </Properties>\n${mapParts.join('\n')}\n    </Item>`);
  }
  body.push(`  <Item class="Workspace" referent="${ref.next()}">\n    <Properties>\n      <string name="Name">Workspace</string>\n    </Properties>\n${wsChildren.join('\n')}\n  </Item>`);

  // Services standards
  body.push(`  <Item class="Lighting" referent="${ref.next()}">\n    <Properties>\n      <string name="Name">Lighting</string>\n      <float name="Brightness">2</float>\n      <float name="ClockTime">14</float>\n    </Properties>\n  </Item>`);
  body.push(`  <Item class="SoundService" referent="${ref.next()}">\n    <Properties>\n      <string name="Name">SoundService</string>\n    </Properties>\n  </Item>`);

  for (const serviceName of ['ReplicatedStorage', 'ServerScriptService', 'ServerStorage', 'StarterGui', 'StarterPlayer']) {
    const node = services.get(serviceName) || { className: serviceName, name: serviceName, folders: new Map(), items: [] };
    const inner = renderNode(node, ref, 4);
    const children = [];
    if (serviceName === 'ReplicatedStorage') {
      const remotes = (project.remotes || []);
      if (remotes.length) {
        const remoteItems = remotes.map((remote) => [
          `      <Item class="RemoteEvent" referent="${ref.next()}">`,
          '        <Properties>',
          `          <string name="Name">${escapeXml(remote.name)}</string>`,
          '        </Properties>',
          '      </Item>',
        ].join('\n'));
        children.push(`    <Item class="Folder" referent="${ref.next()}">\n      <Properties>\n        <string name="Name">Remotes</string>\n      </Properties>\n${remoteItems.join('\n')}\n    </Item>`);
      }
    }
    if (serviceName === 'StarterPlayer') {
      if (!node.folders.has('StarterPlayerScripts')) {
        children.push(`    <Item class="StarterPlayerScripts" referent="${ref.next()}">\n      <Properties>\n        <string name="Name">StarterPlayerScripts</string>\n      </Properties>\n    </Item>`);
      }
    }
    if (serviceName === 'StarterGui') {
      children.push(`    <Item class="ScreenGui" referent="${ref.next()}">\n      <Properties>\n        <string name="Name">RBG_Placeholder</string>\n        <bool name="ResetOnSpawn">false</bool>\n      </Properties>\n    </Item>`);
    }
    body.push(`  <Item class="${serviceName}" referent="${ref.next()}">\n    <Properties>\n      <string name="Name">${serviceName}</string>\n    </Properties>\n${inner ? `${inner}\n` : ''}${children.join('\n')}\n  </Item>`);
  }

  return [
    '<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">',
    '  <External>null</External>',
    '  <External>nil</External>',
    ...body,
    '</roblox>',
    '',
  ].join('\n');
}
