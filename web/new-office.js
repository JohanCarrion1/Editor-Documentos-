import word from './templates/nuevo.docx?url';
import sheet from './templates/nuevo.xlsx?url';
import slides from './templates/nuevo.pptx?url';

const templates = { docx: word, xlsx: sheet, pptx: slides };

export async function newOfficeFile(name, format) {
  let bytes = '';
  if (templates[format.key]) {
    const response = await fetch(templates[format.key]);
    if (!response.ok) throw new Error('No se pudo cargar el documento en blanco.');
    bytes = await response.arrayBuffer();
  }
  return new File([bytes], name, { type: format.type });
}
