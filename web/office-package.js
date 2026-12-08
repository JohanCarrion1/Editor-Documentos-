import { unzipSync, zipSync } from 'fflate';

const parser = new DOMParser();
const serializer = new XMLSerializer();
const encoder = new TextEncoder();

export function descendants(parent, name, namespace = parent.namespaceURI) {
  return Array.from(parent.getElementsByTagNameNS(namespace ?? '*', name));
}

export function children(parent, name) {
  return Array.from(parent.children).filter(child => child.localName === name && child.namespaceURI === parent.namespaceURI);
}

export function child(parent, name) {
  return children(parent, name)[0];
}

export function element(parent, name, text) {
  const qualified = parent.prefix ? parent.prefix + ':' + name : name;
  const result = parent.ownerDocument.createElementNS(parent.namespaceURI, qualified);
  if (text !== undefined) result.textContent = text;
  return result;
}

export function setSpace(node, text) {
  node.textContent = text;
  if (/^\s|\s$/.test(text)) node.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  else node.removeAttributeNS('http://www.w3.org/XML/1998/namespace', 'space');
}

export function validXmlText(value) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(value)) throw new Error('El texto contiene caracteres que Office no admite.');
  return value;
}

export function decodeText(bytes) {
  const utf16 = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(utf16, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('La codificación del archivo no es UTF-8 ni UTF-16.');
  }
}

function relationshipPart(path) {
  const directory = path.slice(0, path.lastIndexOf('/') + 1);
  return directory + '_rels/' + path.slice(directory.length) + '.rels';
}

function resolvePart(source, target) {
  if (!target || /^[\w+.-]+:/.test(target) || target.includes('\\')) return null;
  const path = target.startsWith('/') ? target.slice(1) : source.slice(0, source.lastIndexOf('/') + 1) + target;
  const segments = [];
  for (const item of path.split('/')) {
    if (item === '..') {
      if (!segments.length) return null;
      segments.pop();
    } else if (item && item !== '.') segments.push(item);
  }
  return segments.join('/');
}

export function relationshipId(node) {
  return Array.from(node.attributes).find(attr => attr.localName === 'id' && attr.namespaceURI?.endsWith('/relationships'))?.value;
}

export function openPackage(bytes) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('El archivo de Office está protegido con contraseña o tiene un formato incompatible.');
  let count = 0;
  let total = 0;
  let files;
  try {
    files = unzipSync(bytes, { filter(entry) {
      count++;
      total += entry.originalSize;
      if (count > 7000 || total > 96 * 1024 * 1024) throw new RangeError();
      if (/^_xmlsignatures\//i.test(entry.name)) throw new DOMException('', 'NotAllowedError');
      return true;
    } });
  } catch (error) {
    if (error instanceof RangeError) throw new Error('El archivo de Office es demasiado grande al descomprimirlo.');
    if (error.name === 'NotAllowedError') throw new Error('Este archivo de Office está firmado. Editarlo invalidaría la firma.');
    throw new Error('No se pudo abrir el paquete de Office. Revisa si el archivo está dañado.');
  }
  if (!Object.hasOwn(files, '[Content_Types].xml')) throw new Error('El archivo no es un documento de Office compatible.');
  const xmlParts = new Map();
  const changed = new Set();
  const removed = new Set();

  function xml(path, optional = false) {
    if (xmlParts.has(path)) return xmlParts.get(path);
    const content = Object.hasOwn(files, path) && files[path];
    if (!content) {
      if (optional) return null;
      throw new Error('Falta una parte necesaria del archivo de Office.');
    }
    if (content.length > 24 * 1024 * 1024) throw new Error('Una parte del documento supera el tamaño admitido.');
    const source = decodeText(content);
    if (/<!DOCTYPE/i.test(source)) throw new Error('El archivo contiene una declaración XML incompatible.');
    const root = parser.parseFromString(source, 'application/xml').documentElement;
    if (root.localName === 'parsererror') throw new Error('El archivo contiene datos de Office ilegibles.');
    xmlParts.set(path, root);
    return root;
  }

  function relationships(source) {
    const relPath = relationshipPart(source);
    const root = xml(relPath, true);
    return root ? children(root, 'Relationship').flatMap(node => {
      if (node.getAttribute('TargetMode') === 'External') return [];
      const path = resolvePart(source, node.getAttribute('Target'));
      if (!path) return [];
      return [{ id: node.getAttribute('Id'), type: node.getAttribute('Type') || '', path, node, relPath }];
    }) : [];
  }

  function addXml(path, namespace, name) {
    const root = document.implementation.createDocument(namespace, name).documentElement;
    xmlParts.set(path, root);
    changed.add(path);
    return root;
  }

  function addMedia(folder, bytes) {
    const name = availablePart(folder, 'editor-imagen', '.png');
    const path = folder + name;
    files[path] = bytes;
    addContentType(path, 'image/png');
    return name;
  }

  function availablePart(directory, name, extension = '.xml') {
    let sequence = 1;
    while (Object.hasOwn(files, directory + name + sequence + extension) ||
      xmlParts.has(directory + name + sequence + extension)) sequence++;
    return name + sequence + extension;
  }

  function addRelationship(source, type, target) {
    const relPath = relationshipPart(source);
    const root = xml(relPath, true) ||
      addXml(relPath, 'http://schemas.openxmlformats.org/package/2006/relationships', 'Relationships');
    const existing = new Set(children(root, 'Relationship').map(item => item.getAttribute('Id')));
    let sequence = 1;
    while (existing.has('rId' + sequence)) sequence++;
    const id = 'rId' + sequence;
    const node = element(root, 'Relationship');
    node.setAttribute('Id', id);
    node.setAttribute('Type', type);
    node.setAttribute('Target', target);
    root.append(node);
    changed.add(relPath);
    return id;
  }

  function addContentType(path, type) {
    const index = '[Content_Types].xml';
    const root = xml(index);
    const override = element(root, 'Override');
    override.setAttribute('PartName', '/' + path);
    override.setAttribute('ContentType', type);
    root.append(override);
    changed.add(index);
  }

  function removeRelationship(rel) {
    rel.node.remove();
    changed.add(rel.relPath);
    removed.add(rel.path);
    const contentTypes = '[Content_Types].xml';
    const root = xml(contentTypes);
    for (const item of children(root, 'Override')) {
      if (item.getAttribute('PartName') === '/' + rel.path) {
        item.remove();
        changed.add(contentTypes);
      }
    }
  }

  function write() {
    if (!changed.size) return bytes;
    const data = Object.create(null);
    for (const [path, content] of Object.entries(files)) {
      if (removed.has(path)) continue;
      data[path] = changed.has(path) ? encoder.encode(serializer.serializeToString(xml(path))) : content;
    }
    for (const [path, root] of xmlParts) {
      if (!Object.hasOwn(files, path) && !removed.has(path)) data[path] = encoder.encode(serializer.serializeToString(root));
    }
    return zipSync(data, { level: 3 });
  }

  return { xml, relationships, addXml, addMedia, availablePart, addRelationship, addContentType, removeRelationship, write, change: path => changed.add(path) };
}

export function officeRoot(doc) {
  const entry = doc.relationships('').find(rel => rel.type.endsWith('/officeDocument'));
  if (!entry) throw new Error('No se encontró el documento principal en el paquete de Office.');
  return entry.path;
}


export function officeRelationshipNamespace(doc, path) {
  const settings = doc.relationships(path)[0]?.type;
  if (settings) return settings.slice(0, settings.lastIndexOf('/'));
  const root = doc.xml(path);
  return root.namespaceURI?.startsWith('http://purl.oclc.org/')
    ? 'http://purl.oclc.org/ooxml/officeDocument/relationships'
    : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
}
