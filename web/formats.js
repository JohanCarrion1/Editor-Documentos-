const types = {
  pdf: ['PDF', 'application/pdf'],
  docx: ['Word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xlsx: ['Excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  pptx: ['PowerPoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  csv: ['CSV', 'text/csv'],
  tsv: ['TSV', 'text/tab-separated-values'],
  txt: ['Texto', 'text/plain'],
  md: ['Markdown', 'text/markdown'],
  json: ['JSON', 'application/json'],
  log: ['Texto', 'text/plain'],
  png: ['Imagen', 'image/png'],
  jpg: ['Imagen', 'image/jpeg'],
  jpeg: ['Imagen', 'image/jpeg'],
  webp: ['Imagen', 'image/webp'],
};

export function fileFormat(name, mime) {
  const extension = name.toLowerCase().split('.').at(-1);
  const key = Object.hasOwn(types, extension) ? extension : Object.keys(types).find(id => types[id][1] === mime);
  if (!key) return null;
  const [label, type] = types[key];
  return { key, label, type };
}
