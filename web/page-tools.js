import { PDFDocument, PDFName, PDFSignature, StandardFonts, degrees, rgb } from 'pdf-lib';

function pageFrame(page) {
  const { x, y, width, height } = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;

  switch (angle) {
    case 90:
      return { width: height, height: width, angle, point: (left, bottom) => [x + width - bottom, y + left] };
    case 180:
      return { width, height, angle, point: (left, bottom) => [x + width - left, y + height - bottom] };
    case 270:
      return { width: height, height: width, angle, point: (left, bottom) => [x + bottom, y + height - left] };
    default:
      return { width, height, angle, point: (left, bottom) => [x + left, y + bottom] };
  }
}

export function requireUnsigned(doc) {
  if (!doc.catalog.getAcroForm()) return;
  const signed = doc.getForm().getFields().some(field =>
    field instanceof PDFSignature && field.acroField.dict.has(PDFName.of('V'))
  );
  if (signed) throw new Error('Este PDF contiene una firma digital. Modificarlo invalidaría esa firma.');
}

export async function markPages(doc, { watermark = '', opacity = 20, numbering = false, rotate = false }) {
  requireUnsigned(doc);
  const regular = numbering ? await doc.embedFont(StandardFonts.Helvetica) : null;
  const bold = watermark ? await doc.embedFont(StandardFonts.HelveticaBold) : null;
  const watermarkWidth = bold && bold.widthOfTextAtSize(watermark, 1);
  const pages = doc.getPages();

  for (const [index, page] of pages.entries()) {
    if (rotate) page.setRotation(degrees(page.getRotation().angle + 90));
    const frame = pageFrame(page);
    if (bold) {
      const size = Math.min(54, frame.width * 0.72 / watermarkWidth, frame.height * 0.18);
      const tilt = Math.PI / 6;
      const halfWidth = watermarkWidth * size / 2;
      const [x, y] = frame.point(frame.width / 2 - halfWidth * Math.cos(tilt),
        frame.height / 2 - halfWidth * Math.sin(tilt) - size * 0.25);
      page.drawText(watermark, {
        x, y, size, font: bold, rotate: degrees(frame.angle + 30),
        opacity: opacity / 100, color: rgb(0.28, 0.3, 0.34),
      });
    }
    if (regular) {
      const text = (index + 1) + ' / ' + pages.length;
      const size = Math.min(10, frame.width / 10, frame.height / 12);
      const labelWidth = regular.widthOfTextAtSize(text, size);
      const [x, y] = frame.point((frame.width - labelWidth) / 2, size * 1.25);
      page.drawText(text, { x, y, size, font: regular, rotate: degrees(frame.angle), color: rgb(0.24, 0.25, 0.28) });
    }
  }
}

const maxArchiveBytes = 32 * 1024 * 1024;

export async function processBatch(files, options, progress) {
  if (files.length > 20 || files.reduce((total, file) => total + file.size, 0) > maxArchiveBytes) {
    throw new Error('Selecciona hasta 20 PDF y un máximo de 32 MB en total.');
  }
  const entries = Object.create(null);
  const failures = [];
  const names = new Set();
  let completed = 0;
  let outputBytes = 0;

  for (const [index, file] of files.entries()) {
    progress(index + 1, files.length);
    let output;
    try {
      const doc = await PDFDocument.load(await file.arrayBuffer());
      await markPages(doc, options);
      output = await doc.save({ updateFieldAppearances: false });
    } catch (error) {
      const description = error.message?.startsWith('Este PDF contiene una firma digital')
        ? 'contiene una firma digital'
        : 'no se pudo procesar; revisa si está dañado, protegido o tiene una marca con caracteres no admitidos';
      failures.push(file.name + ' · ' + description);
      continue;
    }
    outputBytes += output.byteLength;
    if (outputBytes > maxArchiveBytes) throw new Error('El resultado supera los 32 MB. Divide el lote en grupos más pequeños.');
    const base = file.name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\p{Cc}]+/gu, '_').slice(0, 110) || 'Documento';
    let name = base + '-procesado.pdf';
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = base + '-procesado-' + suffix + '.pdf';
    names.add(name.toLowerCase());
    entries[name] = output;
    completed++;
  }

  if (!completed) return { completed, failures };
  const { zipSync } = await import('fflate');
  return { completed, failures, archive: zipSync(entries, { level: 0 }) };
}
