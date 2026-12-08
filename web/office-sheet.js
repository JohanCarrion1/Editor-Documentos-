import { child, children, descendants, element, officeRelationshipNamespace, officeRoot, relationshipId, setSpace, validXmlText } from './office-package.js';

export const maxRow = 1048576;
export const maxColumn = 16384;

export function columnName(column) {
  let name = '';
  for (let value = column + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + (value - 1) % 26) + name;
  }
  return name;
}

export function coordinate(value) {
  const match = /^\$?([a-z]{1,3})\$?(\d{1,7})$/i.exec(value || '');
  if (!match) return null;
  let column = 0;
  for (const letter of match[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (row < 1 || row > maxRow || column > maxColumn) return null;
  return { row: row - 1, column: column - 1 };
}

function area(reference) {
  if (!reference) return null;
  const [start, end = start] = reference.split(':');
  const first = coordinate(start);
  const last = coordinate(end);
  return first && last ? { first, last } : null;
}

function inside({ first, last }, row, column) {
  return row >= first.row && row <= last.row && column >= first.column && column <= last.column;
}

function richText(root) {
  if (!root) return '';
  return Array.from(root.children).flatMap(item => {
    if (item.namespaceURI !== root.namespaceURI) return [];
    if (item.localName === 't') return [item.textContent];
    if (item.localName === 'r') return [child(item, 't')?.textContent || ''];
    return [];
  }).join('');
}

function readCell(node, strings) {
  const formula = child(node, 'f');
  const value = child(node, 'v')?.textContent ?? '';
  const type = node.getAttribute('t');
  if (formula) return { value: formula.textContent ? '=' + formula.textContent : '', display: value || (formula.textContent ? '=' + formula.textContent : 'Fórmula vinculada') };
  if (type === 's') return { value: strings[Number(value)] ?? '' };
  if (type === 'inlineStr') return { value: richText(child(node, 'is')) };
  if (type === 'b') return { value: value === '1' ? 'TRUE' : 'FALSE' };
  return { value };
}

function addCellValue(cell, value) {
  for (const node of Array.from(cell.children)) {
    if (node.namespaceURI === cell.namespaceURI && ['f', 'v', 'is'].includes(node.localName)) node.remove();
  }
  cell.removeAttribute('t');
  const extension = child(cell, 'extLst') || null;
  if (value.startsWith('=') && value.length > 1) {
    cell.insertBefore(element(cell, 'f', value.slice(1)), extension);
  } else if (value === 'TRUE' || value === 'FALSE') {
    cell.setAttribute('t', 'b');
    cell.insertBefore(element(cell, 'v', value === 'TRUE' ? '1' : '0'), extension);
  } else if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value)) &&
      value.split(/e/i)[0].replace(/\D/g, '').replace(/^0+/, '').length <= 15) {
    cell.insertBefore(element(cell, 'v', value), extension);
  } else if (value) {
    cell.setAttribute('t', 'inlineStr');
    const inline = element(cell, 'is');
    const t = element(inline, 't');
    setSpace(t, value);
    inline.append(t);
    cell.insertBefore(inline, extension);
  }
}

function worksheet(doc, path, name, strings, markChanged) {
  const root = doc.xml(path);
  const data = child(root, 'sheetData');
  if (!data) throw new Error('No se encontró la cuadrícula de la hoja «' + name + '».');
  const protectedSheet = Boolean(child(root, 'sheetProtection'));
  const merges = descendants(root, 'mergeCell').map(node => area(node.getAttribute('ref'))).filter(Boolean);
  const formulaRanges = [];
  const rows = new Map();
  let lastRow = -1;
  for (const source of children(data, 'row')) {
    lastRow = source.hasAttribute('r') ? Number(source.getAttribute('r')) - 1 : lastRow + 1;
    let lastColumn = -1;
    const cells = new Map();
    for (const cell of children(source, 'c')) {
      const position = coordinate(cell.getAttribute('r'));
      lastColumn = position?.column ?? lastColumn + 1;
      cells.set(lastColumn, cell);
      const formula = child(cell, 'f');
      if (formula && ['shared', 'array', 'dataTable'].includes(formula.getAttribute('t'))) {
        const range = area(formula.getAttribute('ref'));
        if (range) formulaRanges.push(range);
      }
    }
    rows.set(lastRow, { node: source, cells });
  }

  function get(row, column) {
    const cell = rows.get(row)?.cells.get(column);
    const formula = cell && child(cell, 'f');
    const locked = protectedSheet ||
      merges.some(range => inside(range, row, column) && (row !== range.first.row || column !== range.first.column)) ||
      formulaRanges.some(range => inside(range, row, column)) ||
      (formula && ['shared', 'array', 'dataTable'].includes(formula.getAttribute('t')));
    return { ...(cell ? readCell(cell, strings) : { value: '' }), locked: Boolean(locked) };
  }

  function update(row, column, value) {
    validXmlText(value);
    const current = get(row, column);
    if (current.locked) throw new Error('Esta celda forma parte de un rango bloqueado o de una hoja protegida.');
    if (current.value === value) return false;
    let record = rows.get(row);
    if (!record) {
      const node = element(data, 'row');
      node.setAttribute('r', row + 1);
      const next = [...rows.keys()].sort((a, b) => a - b).find(index => index > row);
      data.insertBefore(node, rows.get(next)?.node || null);
      record = { node, cells: new Map() };
      rows.set(row, record);
    }
    let cell = record.cells.get(column);
    if (!cell) {
      cell = element(record.node, 'c');
      cell.setAttribute('r', columnName(column) + (row + 1));
      const next = [...record.cells.keys()].sort((a, b) => a - b).find(index => index > column);
      record.node.insertBefore(cell, record.cells.get(next) || child(record.node, 'extLst') || null);
      record.cells.set(column, cell);
      record.node.removeAttribute('spans');
    }
    addCellValue(cell, value);
    child(root, 'dimension')?.remove();
    doc.change(path);
    markChanged();
    return true;
  }

  return { name, get, update, maxRow, maxColumn };
}

export function readWorkbook(doc) {
  const path = officeRoot(doc);
  const root = doc.xml(path);
  const list = child(root, 'sheets');
  if (!list) throw new Error('El paquete seleccionado no es un libro de Excel.');
  const relationships = doc.relationships(path);
  const byId = new Map(relationships.map(rel => [rel.id, rel]));
  const stringsPart = relationships.find(rel => rel.type.endsWith('/sharedStrings'));
  let strings;
  function sharedStrings() {
    if (strings) return strings;
    strings = stringsPart ? children(doc.xml(stringsPart.path), 'si').map(richText) : [];
    return strings;
  }

  let recalculate = false;
  function markChanged() {
    if (recalculate) return;
    recalculate = true;
    let calc = child(root, 'calcPr');
    if (!calc) {
      calc = element(root, 'calcPr');
      const following = new Set(['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes',
        'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst']);
      root.insertBefore(calc, Array.from(root.children).find(node => following.has(node.localName)) || null);
    }
    calc.setAttribute('fullCalcOnLoad', '1');
    calc.setAttribute('forceFullCalc', '1');
    calc.setAttribute('calcCompleted', '0');
    const oldChain = relationships.find(rel => rel.type.endsWith('/calcChain'));
    if (oldChain) doc.removeRelationship(oldChain);
    doc.change(path);
  }

  const sheets = children(list, 'sheet').flatMap(sheet => {
    const rel = byId.get(relationshipId(sheet));
    if (!rel?.type.endsWith('/worksheet')) return [];
    const name = sheet.getAttribute('name') || 'Hoja';
    let model;
    return [{ name, read: () => model ??= worksheet(doc, rel.path, name, sharedStrings(), markChanged) }];
  });
  function appendSheet(name) {
    validXmlText(name);
    if (!name || name.length > 31 || /[\\/?*:\[\]]/.test(name) || /^'|'$/.test(name)) {
      throw new Error('Usa un nombre de 1 a 31 caracteres sin /, ?, *, :, [ ni ].');
    }
    if (children(list, 'sheet').some(sheet => sheet.getAttribute('name').toLocaleLowerCase() === name.toLocaleLowerCase())) {
      throw new Error('Ya existe una hoja con ese nombre.');
    }
    if (child(root, 'workbookProtection')?.getAttribute('lockStructure') === '1' ||
        child(root, 'workbookProtection')?.getAttribute('lockStructure') === 'true') {
      throw new Error('La estructura del libro está protegida.');
    }
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const filename = doc.availablePart(directory + 'worksheets/', 'editor-sheet');
    const target = directory + 'worksheets/' + filename;
    const worksheetRoot = doc.addXml(target, root.namespaceURI, 'worksheet');
    worksheetRoot.append(element(worksheetRoot, 'sheetData'));
    doc.addContentType(target, 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml');
    const namespace = officeRelationshipNamespace(doc, path);
    const id = doc.addRelationship(path, namespace + '/worksheet', 'worksheets/' + filename);
    const item = element(list, 'sheet');
    const next = children(list, 'sheet').reduce((max, sheet) => Math.max(max, Number(sheet.getAttribute('sheetId')) || 0), 0) + 1;
    item.setAttribute('name', name);
    item.setAttribute('sheetId', next);
    item.setAttributeNS(namespace, 'r:id', id);
    list.append(item);
    doc.change(path);
    let model;
    sheets.push({ name, read: () => model ??= worksheet(doc, target, name, sharedStrings(), markChanged) });
  }

  return { kind: 'grid', sheets, appendSheet, write: doc.write };
}
