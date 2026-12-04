import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb, PDFHexString } from 'pdf-lib';

GlobalWorkerOptions.workerSrc = workerUrl;
const local = path => new URL(path, document.baseURI).href;
export { PDFDocument, StandardFonts, degrees, rgb, PDFHexString };

export function viewPdf(bytes) {
  return getDocument({
    data: bytes.slice(), cMapUrl: local('pdf/cmaps/'), cMapPacked: true,
    standardFontDataUrl: local('pdf/fonts/'), isEvalSupported: false
  }).promise;
}

export async function qpdf(bytes, command) {
  const [{ default: makeModule }, { default: wasm }] = await Promise.all([
    import('@neslinesli93/qpdf-wasm'), import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url')
  ]);
  const module = await makeModule({ locateFile: () => wasm, noInitialRun: true, printErr: () => {} });
  module.FS.writeFile('/entrada.pdf', bytes);
  module.callMain(command);
  return module.FS.readFile('/salida.pdf');
}

export async function renderPage(pdf, index, scale, canvas = document.createElement('canvas')) {
  const page = await pdf.getPage(index + 1);
  const bounds = page.getViewport({ scale: 1 });
  const safeScale = Math.min(scale, 4096 / Math.max(bounds.width, bounds.height));
  const viewport = page.getViewport({ scale: safeScale });
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
  return { viewport, canvas };
}

export async function pageText(pdf, index) {
  const page = await pdf.getPage(index + 1);
  const { items } = await page.getTextContent();
  return items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
}

export function wrap(text, font, size, width) {
  return text.split('\n').flatMap(paragraph => {
    const lines = [];
    let current = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const combined = current ? current + ' ' + word : word;
      if (current && font.widthOfTextAtSize(combined, size) > width) {
        lines.push(current);
        current = word;
      } else current = combined;
    }
    return [...lines, current];
  });
}

export async function newPdf(text) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let page;
  let y = 0;
  for (const line of wrap(text, font, 12, 491)) {
    if (y < 65) {
      page = doc.addPage([595, 842]);
      y = 776;
    }
    if (line) page.drawText(line, { x: 52, y, size: 12, font });
    y -= 19;
  }
  return doc.save();
}

export async function imagePdf(images) {
  const doc = await PDFDocument.create();
  for (const file of images) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const image = await doc.embedJpg(canvas.toDataURL('image/jpeg', 0.92));
    const dimensions = image.scaleToFit(539, 786);
    const page = doc.addPage([595, 842]);
    page.drawImage(image, { ...dimensions, x: (595 - dimensions.width) / 2, y: (842 - dimensions.height) / 2 });
  }
  return doc.save();
}

export async function imagePage(target, pdf, index, { quality = 0.82, scale = 1.6, rectangle, fill = '#000' } = {}) {
  const { canvas, viewport } = await renderPage(pdf, index, scale);
  if (rectangle) {
    const [x, y, width, height] = rectangle;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = fill;
    ctx.fillRect(Math.floor(x * canvas.width), Math.floor(y * canvas.height),
      Math.ceil(width * canvas.width) + 1, Math.ceil(height * canvas.height) + 1);
  }
  const format = rectangle ? 'image/png' : 'image/jpeg';
  const url = canvas.toDataURL(format, quality);
  const image = await (rectangle ? target.embedPng(url) : target.embedJpg(url));
  const dims = [viewport.width / viewport.scale, viewport.height / viewport.scale];
  target.addPage(dims).drawImage(image, { x: 0, y: 0, width: dims[0], height: dims[1] });
}

export async function recognize(pdf, index, progress, language = 'spa+eng') {
  const { createWorker } = await import('tesseract.js');
  const { canvas, viewport } = await renderPage(pdf, index, 2);
  const worker = await createWorker(language, 1, {
    workerPath: local('ocr/worker.min.js'), langPath: local('ocr'),
    corePath: local('ocr/tesseract-core-lstm.wasm.js'), workerBlobURL: false,
    gzip: false, cacheMethod: 'none', logger: progress
  });
  try {
    const { data } = await worker.recognize(canvas);
    return { text: data.text.trim(), words: data.words, viewport };
  } finally {
    await worker.terminate();
  }
}

export function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
