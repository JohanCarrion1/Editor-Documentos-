import { cp, mkdir, rm } from 'node:fs/promises';

// AAPT transforms assets ending in .gz. Keep the compressed data under the
// exact filename Tesseract requests and let its worker detect gzip by magic bytes.
await rm(new URL('../web/public/ocr/', import.meta.url), { recursive: true, force: true });
const copies = [
  ['pdfjs-dist/cmaps', 'pdf/cmaps'],
  ['pdfjs-dist/standard_fonts', 'pdf/fonts'],
  ['tesseract.js/dist/worker.min.js', 'ocr/worker.min.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'ocr/tesseract-core-lstm.wasm.js'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'ocr/eng.traineddata'],
  ['@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz', 'ocr/spa.traineddata'],
];
for (const [source, target] of copies) {
  const path = new URL('../web/public/' + target, import.meta.url);
  await mkdir(new URL('./', path), { recursive: true });
  await cp(new URL('../node_modules/' + source, import.meta.url), path, { recursive: true });
}
