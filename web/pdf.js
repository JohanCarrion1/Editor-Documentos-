import { getDocument, GlobalWorkerOptions, AnnotationMode, Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, degrees, rgb, PDFHexString, PDFName } from 'pdf-lib';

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

export async function renderPage(pdf, index, scale, canvas = document.createElement('canvas'), includeAnnotations = true) {
  const page = await pdf.getPage(index + 1);
  const bounds = page.getViewport({ scale: 1 });
  const safeScale = Math.min(scale, 4096 / Math.max(bounds.width, bounds.height));
  const viewport = page.getViewport({ scale: safeScale });
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, annotationMode: includeAnnotations ? AnnotationMode.ENABLE : AnnotationMode.DISABLE, background: '#ffffff' }).promise;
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
    return { text: data.text.trim(), words: data.words, lines: data.lines, viewport };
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


export async function editableText(pdf, index, progress, forceOcr = false) {
  const page = await pdf.getPage(index + 1);
  const viewport = page.getViewport({ scale: 1 });
  const { items, styles } = await page.getTextContent();
  const spans = [];
  for (const item of items) {
    if (!item.str?.trim() || item.dir === 'ttb') continue;
    const [a, b, c, d, x, baseline] = Util.transform(viewport.transform, item.transform);
    const height = Math.hypot(c, d);
    if (a <= 0 || !height || Math.abs(b) > a * 0.1) continue;
    const width = item.width * Math.hypot(viewport.transform[0], viewport.transform[1]);
    if (!width) continue;
    const style = styles[item.fontName];
    const ascent = style?.ascent ?? 0.8;
    const fontFamily = style?.fontFamily ?? '';
    const span = { text: item.str, x, y: baseline - ascent * height, width, height, baseline, fontFamily };
    const last = spans.at(-1);
    const gap = last ? x - last.x - last.width : Infinity;
    if (last && !last.endsLine && Math.abs(last.baseline - baseline) < height * 0.12 &&
        Math.abs(last.height - height) < height * 0.12 && last.fontFamily === fontFamily &&
        gap >= -1 && gap < height * 0.32) {
      last.text += (gap > height * 0.12 && !/\s$/.test(last.text) ? ' ' : '') + span.text;
      last.width = x + width - last.x;
      last.endsLine = item.hasEOL;
    } else {
      spans.push({ ...span, endsLine: item.hasEOL });
    }
  }
  if (spans.length && !forceOcr) return { viewport, spans, ocr: false };
  const result = await recognize(pdf, index, progress);
  const ratio = viewport.width / result.viewport.width;
  return { viewport, ocr: true, spans: (result.lines || []).filter(line => line.text.trim()).map(line => {
    const { x0, x1, y0, y1 } = line.bbox;
    return { text: line.text.trim(), x: x0 * ratio, y: y0 * ratio, width: (x1 - x0) * ratio,
      height: (y1 - y0) * ratio, baseline: (y1 - (y1 - y0) * 0.14) * ratio };
  }) };
}

export async function replaceTextSpan(bytes, pdf, index, selection, selected, replacement) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(index);
  const { viewport: geometry, spans } = selection;
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const serif = selected.fontFamily === 'serif';
  const mono = selected.fontFamily === 'monospace';
  const visibleFont = serif ? await doc.embedFont(StandardFonts.TimesRoman)
    : mono ? await doc.embedFont(StandardFonts.Courier) : font;
  const supported = new Set(font.getCharacterSet());
  for (const char of replacement) {
    if (!supported.has(char.codePointAt(0))) throw new Error('La fuente de reemplazo no admite uno de los caracteres.');
  }

  const { canvas } = await renderPage(pdf, index, 2.5, undefined, false);
  const ctx = canvas.getContext('2d');
  const sx = canvas.width / geometry.width;
  const sy = canvas.height / geometry.height;
  const x = Math.floor(selected.x * sx);
  const y = Math.floor(selected.y * sy);
  const w = Math.ceil(selected.width * sx);
  const h = Math.ceil(selected.height * sy);
  const sample = (px, py) => ctx.getImageData(
    Math.min(canvas.width - 1, Math.max(0, px)), Math.min(canvas.height - 1, Math.max(0, py)), 1, 1
  ).data;
  const colors = [sample(x - 2, y - 2), sample(x + w + 2, y - 2),
    sample(x - 2, y + h + 2), sample(x + w + 2, y + h + 2)];
  const background = [0, 1, 2].map(channel => {
    const values = colors.map(value => value[channel]).sort((a, b) => a - b);
    return Math.round((values[1] + values[2]) / 2);
  });
  ctx.fillStyle = 'rgb(' + background.join(',') + ')';
  ctx.fillRect(x - 1, y - 1, w + 3, h + 3);

  const image = await doc.embedPng(canvas.toDataURL('image/png'));
  const unit = Math.hypot(geometry.transform[0], geometry.transform[1]);
  const rotate = degrees(geometry.rotation);
  const [originX, originY] = geometry.convertToPdfPoint(0, geometry.height);
  // Replace the page streams in place so page links and annotations keep their target.
  page.node.set(PDFName.Contents, doc.context.obj([]));
  page.node.set(PDFName.Resources, doc.context.obj({}));
  page.drawImage(image, { x: originX, y: originY, width: geometry.width / unit,
    height: geometry.height / unit, rotate });

  const light = 0.2126 * background[0] + 0.7152 * background[1] + 0.0722 * background[2] > 135;
  for (const span of spans) {
    const changed = span === selected;
    const text = changed ? replacement : [...span.text].filter(char => supported.has(char.codePointAt(0))).join('');
    if (!text.trim()) continue;
    const chosen = changed ? visibleFont : font;
    const [x, y] = geometry.convertToPdfPoint(span.x, span.baseline);
    const size = Math.min(span.height / unit, span.width / unit / chosen.widthOfTextAtSize(text, 1));
    if (size <= 0) continue;
    page.drawText(text, { x, y, size, font: chosen, rotate, opacity: changed ? 1 : 0,
      color: light ? rgb(0.06, 0.06, 0.06) : rgb(0.96, 0.96, 0.96) });
  }
  const updated = await doc.save({ updateFieldAppearances: false });
  return qpdf(updated, ['/entrada.pdf', '/salida.pdf']);
}
