import Papa from 'papaparse';
import { decodeText, openPackage } from './office-package.js';
import { readSlides, readWord } from './office-text.js';
import { readWorkbook } from './office-sheet.js';

const encoder = new TextEncoder();

function textEncoding(bytes, value) {
  if ((bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255)) {
    const littleEndian = bytes[0] === 255;
    const output = new Uint8Array(value.length * 2 + 2);
    output.set(bytes.subarray(0, 2));
    const view = new DataView(output.buffer);
    for (let i = 0; i < value.length; i++) view.setUint16(2 + i * 2, value.charCodeAt(i), littleEndian);
    return output;
  }
  const encoded = encoder.encode(value);
  if (bytes[0] !== 239 || bytes[1] !== 187 || bytes[2] !== 191) return encoded;
  const output = new Uint8Array(encoded.length + 3);
  output.set(bytes.subarray(0, 3));
  output.set(encoded, 3);
  return output;
}

function delimited(bytes, key) {
  const text = decodeText(bytes);
  const candidates = [',', ';', '\t', '|'];
  const delimiter = key === 'tsv' ? '\t' : Papa.parse(text, {
    delimitersToGuess: candidates, skipEmptyLines: 'greedy', preview: 16,
  }).meta.delimiter;
  const parsed = Papa.parse(text, { delimiter });
  if (parsed.errors.some(error => error.type === 'Quotes')) {
    throw new Error('El archivo tiene un campo entre comillas sin cerrar o una comilla fuera de lugar.');
  }
  const rows = parsed.data;
  let columns = rows.reduce((max, row) => Math.max(max, row.length), 1);
  const trailing = /(?:\r\n|\r|\n)$/.test(text);
  if (trailing && rows.at(-1)?.length === 1 && rows.at(-1)[0] === '') rows.pop();
  let changed = false;
  const sheet = {
    name: key.toUpperCase(),
    get maxRow() { return rows.length + 1; },
    get maxColumn() { return columns + 1; },
    get(row, column) { return { value: rows[row]?.[column] ?? '' }; },
    update(row, column, value) {
      if (this.get(row, column).value === value) return false;
      while (rows.length <= row) rows.push([]);
      while (rows[row].length <= column) rows[row].push('');
      rows[row][column] = value;
      columns = Math.max(columns, column + 1);
      changed = true;
      return true;
    },
  };
  return {
    kind: 'grid', sheets: [{ name: sheet.name, read: () => sheet }],
    write() {
      if (!changed) return bytes;
      const output = Papa.unparse(rows, { delimiter: parsed.meta.delimiter, newline: parsed.meta.linebreak });
      return textEncoding(bytes, output + (trailing ? parsed.meta.linebreak : ''));
    },
  };
}

export function readFileContent(bytes, format) {
  if (format.type.startsWith('image/')) return { kind: 'image', write: () => bytes };
  if (format.key === 'docx') return readWord(openPackage(bytes));
  if (format.key === 'xlsx') return readWorkbook(openPackage(bytes));
  if (format.key === 'pptx') return readSlides(openPackage(bytes));
  if (['csv', 'tsv'].includes(format.key)) return delimited(bytes, format.key);
  const text = decodeText(bytes);
  return {
    kind: 'plain', text,
    write() {
      // Textareas normalize line breaks. Keep the original convention when saving edits.
      return this.text === text.replace(/\r\n?/g, '\n') ? bytes : textEncoding(bytes, /\r\n/.test(text)
        ? this.text.replace(/\n/g, '\r\n')
        : /\r/.test(text) ? this.text.replace(/\n/g, '\r') : this.text);
    },
  };
}
