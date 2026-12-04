import { cp, mkdir } from 'node:fs/promises';

const copies = [
  ['pdfjs-dist/cmaps', 'pdf/cmaps'],
  ['pdfjs-dist/standard_fonts', 'pdf/fonts'],
  ['tesseract.js/dist/worker.min.js', 'ocr/worker.min.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'ocr/tesseract-core-lstm.wasm.js'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'ocr/eng.traineddata.gz'],
  ['@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz', 'ocr/spa.traineddata.gz'],
];
for (const [source, target] of copies) {
  const path = new URL('../web/public/' + target, import.meta.url);
  await mkdir(new URL('./', path), { recursive: true });
  await cp(new URL('../node_modules/' + source, import.meta.url), path, { recursive: true });
}
