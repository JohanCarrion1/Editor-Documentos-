import './style.css';
import { icon } from './icons.js';
import { fileFormat } from './formats.js';
import { documents, rememberDocument, updateDocument } from './library.js';
import { draftSession, restoreVersion } from './drafts.js';
import { markPages, processBatch, requireUnsigned } from './page-tools.js';
import {
  PDFDocument, StandardFonts, degrees, rgb, PDFHexString,
  viewPdf, renderPage, pageText, newPdf, imagePdf, imagePage, qpdf, recognize, dataUrl, editableText, replaceTextSpan
} from './pdf.js';

const $ = id => document.getElementById(id);
const by = selector => document.querySelector(selector);
const sheet = $('sheet');
const form = $('sheet-form');
const stage = $('stage');
const paper = $('paper');
const pageCanvas = $('page');
const overlay = $('overlay');
const picker = $('picker');
const dock = $('dock');
const state = { bytes: null, pdf: null, name: '', page: 0, zoom: 1, viewport: null, history: [], mode: null, busy: false };
const mimePdf = 'application/pdf';
let noticeTimer;
let renderQueue = Promise.resolve();
let renderId = 0;
let pickAction;
let swipe;
let gesture;
let otherFile;
let pdfDraft;
let pdfInline;
const toolTones = {
  edit: 'pink', draw: 'pink', comment: 'pink',
  create: 'lilac', plus: 'lilac', pen: 'lilac', spark: 'lilac',
  merge: 'orange', highlight: 'orange', stamp: 'orange',
  pages: 'mint', scan: 'mint', crop: 'mint',
  download: 'cyan', share: 'cyan', print: 'cyan', image: 'cyan',
};

function searchKey(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

function node(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label) element.textContent = label;
  return element;
}

function button(label, glyph, onClick, className = 'tool') {
  const result = node('button', className);
  result.type = 'button';
  if (glyph) result.dataset.tone = toolTones[glyph] || 'blue';
  if (glyph) {
    const mark = node('span');
    mark.innerHTML = icon(glyph);
    result.append(mark);
  }
  if (label) result.append(node('span', '', label));
  result.onclick = () => run(onClick);
  return result;
}

function notify(message, persistent = false) {
  clearTimeout(noticeTimer);
  $('status').textContent = message;
  $('status').hidden = !message;
  if (message && !persistent) noticeTimer = setTimeout(() => { $('status').hidden = true; }, 4200);
}

async function run(action, finish = true) {
  if (state.busy) return;
  state.busy = true;
  $('app').setAttribute('aria-busy', 'true');
  try {
    if (finish && pdfInline) await finishPdfText();
    await action();
  } catch (error) {
    console.error(error);
    notify(error?.message || 'No se pudo completar la operación.');
  } finally {
    state.busy = false;
    $('app').setAttribute('aria-busy', 'false');
  }
}

function dialog(title, content) {
  form.replaceChildren();
  const header = node('div', 'sheet-head');
  const close = button('', 'close', () => sheet.close(), 'icon-button');
  close.setAttribute('aria-label', 'Cerrar');
  const heading = node('h2', '', title);
  heading.id = 'sheet-title';
  header.append(heading, close);
  form.append(header, content);
  if (!sheet.open) sheet.showModal();
  form.onsubmit = event => event.preventDefault();
}

function fields(title, items, action, { hint, confirm = 'Aplicar' } = {}) {
  const body = node('div');
  if (hint) body.append(node('p', 'sheet-note', hint));
  for (const item of items) {
    const label = node('label', 'field', item.label);
    const field = node(item.type === 'textarea' || item.type === 'select' ? item.type : 'input');
    for (const [value, text] of item.options || []) {
      const option = node('option', '', text);
      option.value = value;
      field.append(option);
    }
    field.name = item.name;
    if (field.tagName === 'INPUT') field.type = item.type || 'text';
    if (item.min !== undefined) field.min = item.min;
    if (item.max !== undefined) field.max = item.max;
    if (item.maxLength !== undefined) field.maxLength = item.maxLength;
    if (item.type === 'checkbox') {
      label.classList.add('check-field');
      field.checked = item.checked ?? false;
      field.value = 'yes';
    } else {
      field.value = item.value ?? '';
      field.required = item.required ?? true;
    }
    label.append(field);
    body.append(label);
  }
  const submit = node('button', 'primary sheet-submit', confirm);
  submit.type = 'submit';
  body.append(submit);
  dialog(title, body);
  form.onsubmit = event => {
    event.preventDefault();
    if (state.busy) return;
    const values = Object.fromEntries(new FormData(form));
    sheet.close();
    run(() => action(values));
  };
}

function showText(title, text, exportName) {
  const body = node('div');
  body.append(node('p', 'sheet-note', text || 'No se encontró texto.'));
  if (text && exportName) {
    body.append(button('Guardar texto', 'download', () => send(new Blob([text], {type: 'text/plain'}), exportName), 'primary sheet-submit'));
  }
  dialog(title, body);
}

function selectFiles(accept, multiple, action) {
  picker.value = '';
  picker.accept = accept;
  picker.multiple = multiple;
  pickAction = action;
  picker.click();
}

picker.onchange = () => {
  const files = Array.from(picker.files);
  if (files.length) run(() => pickAction(files));
};

function baseName() { return state.name.replace(/\.pdf$/i, ''); }
function pdfBlob(bytes = state.bytes) { return new Blob([bytes], { type: mimePdf }); }

async function send(blob, name, action = 'save') {
  if (window.DocumentsAndroid) {
    const encoded = (await dataUrl(blob)).split(',')[1];
    window.DocumentsAndroid.exportFile(name, blob.type, encoded, action);
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (action === 'share' && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = node('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function showHome(show) {
  $('home').hidden = !show;
  $('home-controls').hidden = !show;
  by('.header').hidden = !show;
}

async function openAny(file, entry) {
  const format = fileFormat(file.name, file.type);
  if (!format) {
    throw new Error('Formato no compatible. Abre un PDF, DOCX, XLSX, PPTX, TXT, Markdown, JSON, CSV, TSV, JPG, PNG o WebP.');
  }
  if (format.key === 'pdf') return openFile(file, undefined, entry);
  if (file.size > 32 * 1024 * 1024) throw new Error('Para este formato, selecciona un archivo de hasta 32 MB.');
  const original = new Uint8Array(await file.arrayBuffer());
  const saved = entry || await rememberSafely(original, file.name, format.type);
  const bytes = saved?.draft ? new Uint8Array(await saved.draft.arrayBuffer()) : original;
  const { mountFileEditor } = await import('./file-editor.js');
  const draft = draftSession(saved, message => { $('file-save-status').textContent = message; });
  const view = mountFileEditor($('file-workspace'), { bytes, file, format, fields, run,
    onChange: () => draft.schedule(view.write),
    selectImages: action => selectFiles('image/png,image/jpeg,image/webp', false, ([image]) => action(image)),
    convert: async image => {
      const pdf = await imagePdf([image]);
      dismissOther();
      await loadFresh(pdf, image.name.replace(/\.[^.]+$/, '') + '.pdf');
    },
  });
  otherFile = { view, file, format, draft };
  $('file-name').textContent = file.name;
  $('file-format').textContent = format.label;
  showHome(false);
  $('file-editor').hidden = false;
}

async function rememberSafely(bytes, name, type) {
  try { return await rememberDocument(bytes, name, type); } catch (error) { console.warn(error); return null; }
}

function dismissOther() {
  otherFile.view.close();
  otherFile = null;
  $('file-editor').hidden = true;
  showHome(true);
}

async function closeOther() {
  const close = async () => {
    dismissOther();
    await renderLibrary();
  };
  const saved = await otherFile.draft.flush();
  if (!otherFile.view.dirty || saved) return close();
  fields('Cerrar el documento', [], close, {
    hint: 'El último cambio no quedó guardado localmente. Puedes volver al documento y exportar una copia.',
    confirm: 'Cerrar documento',
  });
}

async function sendOther(action) {
  const { view, file, format, draft } = otherFile;
  await draft.flush();
  return send(new Blob([view.write()], { type: format.type }), file.name, action);
}

function pickAny() {
  selectFiles('', false, ([file]) => openAny(file));
}

async function loadDocument(bytes, name, { remember = false, page = 0 } = {}) {
  const pdf = await viewPdf(bytes);
  if (remember) {
    state.history.push({ bytes: state.bytes, page: state.page });
    if (state.history.length > 8) state.history.shift();
  }
  const previous = state.pdf;
  state.bytes = bytes;
  state.pdf = pdf;
  state.name = name;
  state.page = Math.min(page, pdf.numPages - 1);
  state.mode = null;
  showHome(false);
  $('editor').hidden = false;
  $('filename').textContent = name;
  const saving = remember ? pdfDraft?.save(bytes, state.page) : null;
  await refresh();
  await saving;
  if (previous) {
    try { await previous.destroy(); } catch (error) { console.warn(error); }
  }
}

async function openFile(file, next, entry) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    await loadFresh(bytes, file.name, bytes, entry);
    await next?.();
  } catch (error) {
    if (error.name !== 'PasswordException') throw error;
    fields('Abrir PDF protegido', [{ name: 'password', label: 'Contraseña', type: 'password' }], async ({ password }) => {
      try {
        const decrypted = await qpdf(bytes, ['--password=' + password, '--decrypt', '/entrada.pdf', '/salida.pdf']);
        await loadFresh(decrypted, file.name, bytes, entry);
      } catch {
        notify('La contraseña es incorrecta o el PDF no se puede abrir.');
        return;
      }
      await next?.();
    }, { confirm: 'Abrir' });
  }
}

async function loadFresh(bytes, name, original = bytes, entry) {
  const protectedPdf = bytes !== original;
  const existing = !protectedPdf && entry;
  const source = existing?.draft ? new Uint8Array(await existing.draft.arrayBuffer()) : bytes;
  state.zoom = 1;
  await loadDocument(source, name, { page: existing?.pending?.page ?? existing?.page ?? 0 });
  state.history = [];
  const saved = entry || await rememberSafely(original, name, mimePdf);
  pdfDraft = protectedPdf ? null : draftSession(saved, message => { $('doc-save-status').textContent = message; });
  if (protectedPdf) {
    $('doc-save-status').textContent = 'PDF protegido · sin autoguardado';
    return;
  }
  if (saved?.draft && !existing) {
    const draft = new Uint8Array(await saved.draft.arrayBuffer());
    await loadDocument(draft, name, { page: saved.pending?.page ?? saved.page ?? 0 });
  }
  if (saved?.pending) {
    const pending = saved.pending;
    const page = await state.pdf.getPage(state.page + 1);
    const selection = { viewport: page.getViewport({ scale: 1 }), spans: pending.spans };
    const span = selection.spans[pending.index];
    if (span) startPdfText(selection, span, pending.text, false);
  }
  updateControls();
}

async function edit(handler, page = state.page) {
  const doc = await PDFDocument.load(state.bytes);
  await handler(doc, doc.getPage(state.page));
  await loadDocument(await doc.save(), state.name, { remember: true, page });
}

async function undo() {
  const previous = state.history.pop();
  if (!previous) return;
  try {
    await loadDocument(previous.bytes, state.name, { page: previous.page });
    await pdfDraft?.save(previous.bytes, previous.page);
  } catch (error) {
    state.history.push(previous);
    throw error;
  }
}

function updateControls() {
  const total = state.pdf.numPages;
  $('doc-info').textContent = total + (total === 1 ? ' página' : ' páginas');
  $('page-count').textContent = (state.page + 1) + ' / ' + total;
  $('previous').disabled = state.page === 0;
  $('next').disabled = state.page === total - 1;
  $('undo').disabled = !state.history.length;
  $('zoom-out').disabled = state.zoom <= 1;
  $('zoom-in').disabled = state.zoom >= 3;
  $('mode-bar').hidden = !state.mode;
  overlay.hidden = !state.mode;
}

function refresh() {
  const ticket = ++renderId;
  renderQueue = renderQueue.catch(() => {}).then(async () => {
    if (!state.pdf || ticket !== renderId) return;
    updateControls();
    const page = await state.pdf.getPage(state.page + 1);
    const base = page.getViewport({ scale: 1 });
    const width = Math.max(1, Math.min(780, stage.clientWidth - 24)) * state.zoom;
    const scale = width / base.width;
    state.viewport = page.getViewport({ scale });
    paper.style.width = width + 'px';
    paper.style.height = state.viewport.height + 'px';
    await renderPage(state.pdf, state.page, scale * Math.min(2, devicePixelRatio), pageCanvas);
    overlay.width = Math.round(width);
    overlay.height = Math.round(state.viewport.height);
    state.mode?.paint?.(overlay.getContext('2d'), state.viewport);
    positionPdfText();
  });
  return renderQueue;
}

async function go(index) {
  state.page = Math.max(0, Math.min(index, state.pdf.numPages - 1));
  state.mode = null;
  stage.scrollTo(0, 0);
  await refresh();
}

function setMode(mode) {
  state.mode = mode;
  $('mode-label').textContent = mode.label;
  overlay.getContext('2d').clearRect(0, 0, overlay.width, overlay.height);
  updateControls();
  mode.paint?.(overlay.getContext('2d'), state.viewport);
}

function stopMode() {
  state.mode = null;
  gesture = null;
  updateControls();
}

function point(event) {
  const bounds = overlay.getBoundingClientRect();
  return [
    Math.max(0, Math.min(event.clientX - bounds.left, bounds.width)),
    Math.max(0, Math.min(event.clientY - bounds.top, bounds.height)),
  ];
}

function box(points) {
  const [a, b] = [points[0], points.at(-1)];
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
}

function trace(context, points) {
  const [first, ...rest] = points;
  context.beginPath();
  context.moveTo(...first);
  for (const next of rest) context.lineTo(...next);
  context.stroke();
}

overlay.onpointerdown = event => {
  if (gesture || !state.mode || state.busy || !event.isPrimary) return;
  overlay.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, points: [point(event)] };
};
overlay.onpointermove = event => {
  if (gesture?.id !== event.pointerId) return;
  gesture.points.push(point(event));
  if (state.mode.kind === 'point') return;
  const context = overlay.getContext('2d');
  context.clearRect(0, 0, overlay.width, overlay.height);
  context.strokeStyle = '#486ae9';
  context.fillStyle = '#576cf066';
  context.lineWidth = 2;
  context.lineCap = 'round';
  if (state.mode.kind === 'rect') {
    context.fillRect(...box(gesture.points));
    context.strokeRect(...box(gesture.points));
  } else if (state.mode.kind === 'line') {
    trace(context, state.mode.free ? gesture.points : [gesture.points[0], gesture.points.at(-1)]);
  }
};
overlay.onpointerup = event => {
  if (gesture?.id !== event.pointerId) return;
  const points = [...gesture.points, point(event)];
  const mode = state.mode;
  const viewport = state.viewport;
  stopMode();
  if (mode.kind === 'rect' && (box(points)[2] < 5 || box(points)[3] < 5)) {
    setMode(mode);
    return;
  }
  run(() => mode.apply(points, viewport));
};
overlay.onpointercancel = () => { if (state.mode) { gesture = null; setMode(state.mode); } };

const pdfPoint = (point, viewport) => viewport.convertToPdfPoint(...point);

function addText(title = 'Añadir texto', preset = '') {
  fields(title, [
    { name: 'text', label: 'Texto', type: 'textarea', value: preset },
    { name: 'size', label: 'Tamaño en puntos', type: 'number', value: 14, min: 7, max: 80 },
  ], ({ text, size }) => setMode({
    label: 'Toca donde quieras colocar el texto', kind: 'point',
    apply: (points, viewport) => edit(async (doc, page) => {
      const [x, y] = pdfPoint(points[0], viewport);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      page.drawText(text.replace(/\r/g, ''), {
        x, y, size: Number(size), font,
        color: rgb(0.09, 0.16, 0.13), rotate: degrees(viewport.rotation)
      });
    }),
  }));
}

function draw(title, color) {
  setMode({
    label: title, kind: 'line', free: true,
    apply: (points, viewport) => edit((doc, page) => {
      for (let i = 1; i < points.length; i++) {
        const [x1, y1] = pdfPoint(points[i - 1], viewport);
        const [x2, y2] = pdfPoint(points[i], viewport);
        if (x1 !== x2 || y1 !== y2) page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 1.7, color, lineCap: 1 });
      }
    }),
  });
}

function rectangle(title, handler) {
  setMode({ label: title, kind: 'rect', apply: (points, viewport) => handler(box(points), viewport) });
}

function rectToPdf(rectangle, viewport) {
  const [x, y, w, h] = rectangle;
  const a = viewport.convertToPdfPoint(x, y);
  const b = viewport.convertToPdfPoint(x + w, y + h);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
}

function highlight() {
  rectangle('Arrastra sobre el área que quieras resaltar', (area, viewport) => edit((doc, page) => {
    page.drawRectangle({ ...rectToPdf(area, viewport), color: rgb(1, 0.85, 0.16), opacity: 0.32 });
  }));
}

async function rasterEdit(area, viewport, replacement) {
  const source = await PDFDocument.load(state.bytes);
  const target = await PDFDocument.create();
  const page = state.page;
  const normalized = area.map((value, index) => value / (index % 2 ? viewport.height : viewport.width));
  for (let index = 0; index < source.getPageCount(); index++) {
    if (index === page) {
      await imagePage(target, state.pdf, index, {
        rectangle: normalized, scale: 2, fill: replacement ? '#fff' : '#000',
      });
      if (replacement) {
        const edited = target.getPage(index);
        const [left, top, width, height] = normalized;
        const font = await target.embedFont(StandardFonts.Helvetica);
        const size = Math.min(18, height * edited.getHeight() * 0.7,
          width * edited.getWidth() / font.widthOfTextAtSize(replacement, 1));
        edited.drawText(replacement, {
          x: left * edited.getWidth(), y: (1 - top - height) * edited.getHeight() + size * 0.15,
          font, size, color: rgb(0.09, 0.16, 0.13),
        });
      }
    } else if (replacement) {
      const [copy] = await target.copyPages(source, [index]);
      target.addPage(copy);
    } else {
      await imagePage(target, state.pdf, index);
    }
  }
  await loadDocument(await target.save(), state.name, { page, remember: true });
}

function redact() {
  fields('Censurar contenido', [], () => {
    rectangle('Arrastra sobre la información que quieras eliminar', rasterEdit);
  }, {
    hint: 'La copia censurada convierte todas las páginas en imágenes y elimina el texto seleccionable, archivos adjuntos y campos interactivos. El área marcada queda cubierta en la imagen.',
    confirm: 'Seleccionar área',
  });
}

async function editExistingText(forceOcr = false) {
  let selection;
  notify('Detectando texto de la página…', true);
  try {
    selection = await editableText(state.pdf, state.page, progress => {
      if (progress.status === 'recognizing text') {
        notify('Reconociendo el escaneo · ' + Math.round(progress.progress * 100) + '%', true);
      }
    }, forceOcr);
  } finally {
    notify('');
  }
  if (!selection.spans.length) {
    notify('No se detectó texto en esta página. Puedes marcar un área manualmente.');
    return;
  }
  const mode = {
    kind: 'point', label: 'Toca el texto que quieres cambiar',
    paint(context, viewport) {
      const ratio = viewport.width / selection.viewport.width;
      context.fillStyle = '#607fff38';
      for (const span of selection.spans) {
        context.fillRect(span.x * ratio, span.y * ratio, span.width * ratio, span.height * ratio);
      }
    },
    apply(points, viewport) {
      const ratio = selection.viewport.width / viewport.width;
      const [x, y] = points[0].map(value => value * ratio);
      const candidates = selection.spans.map(span => {
        const dx = Math.max(span.x - x, x - span.x - span.width, 0);
        const dy = Math.max(span.y - y, y - span.y - span.height, 0);
        return { span, distance: Math.hypot(dx, dy) };
      }).sort((a, b) => a.distance - b.distance);
      const closest = candidates[0];
      if (closest.distance > 9 * ratio) {
        setMode(mode);
        notify('Toca uno de los fragmentos resaltados.');
        return;
      }
      startPdfText(selection, closest.span);
    },
  };
  setMode(mode);
}

function startPdfText(selection, span, value = span.text, focus = true) {
  const input = node('input', 'pdf-inline');
  input.type = 'text';
  input.value = value;
  input.setAttribute('aria-label', 'Texto en la página');
  input.setAttribute('enterkeyhint', 'done');
  pdfInline = { input, selection, span };
  $('paper').append(input);
  $('inline-bar').hidden = false;
  positionPdfText();
  const journal = () => pdfDraft?.journal(input.value === span.text ? null : {
    text: input.value, page: state.page, index: selection.spans.indexOf(span), spans: selection.spans,
  });
  input.oninput = event => { if (!event.isComposing) journal(); };
  input.oncompositionend = journal;
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      run(() => {});
    }
    if (event.key === 'Escape') run(cancelPdfText, false);
  };
  if (focus) {
    input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    input.focus({ preventScroll: true });
    input.setSelectionRange(value.length, value.length);
  }
}

function positionPdfText() {
  if (!pdfInline || !state.viewport) return;
  const { input, selection, span } = pdfInline;
  const ratio = state.viewport.width / selection.viewport.width;
  const left = Math.max(0, span.x * ratio);
  input.style.left = left + 'px';
  input.style.top = Math.max(0, span.y * ratio - 4) + 'px';
  input.style.width = Math.min(state.viewport.width - left, Math.max(65, span.width * ratio + 14)) + 'px';
  input.style.fontSize = Math.max(13, span.height * ratio) + 'px';
}

function clearPdfText() {
  pdfInline?.input.remove();
  pdfInline = null;
  $('inline-bar').hidden = true;
}

async function cancelPdfText() {
  clearPdfText();
  await pdfDraft?.journal(null);
}

async function finishPdfText() {
  const { input, selection, span } = pdfInline;
  const text = input.value;
  if (text === span.text) return cancelPdfText();
  const page = state.page;
  const left = stage.scrollLeft;
  const top = stage.scrollTop;
  input.readOnly = true;
  try {
    const updated = await replaceTextSpan(state.bytes, state.pdf, page, selection, span, text.trim());
    await loadDocument(updated, state.name, { page, remember: true });
    clearPdfText();
    stage.scrollTo(left, top);
  } catch (error) {
    input.readOnly = false;
    throw error;
  }
}

function replaceRegion() {
  fields('Reemplazar texto en un área', [{ name: 'text', label: 'Texto nuevo' }], ({ text }) => {
    const replacement = text.trim();
    if (!replacement) return;
    rectangle('Arrastra sobre el texto que quieres reemplazar', (area, viewport) => rasterEdit(area, viewport, replacement));
  }, {
    hint: 'El texto nuevo se coloca sobre un fondo blanco. El resto del contenido de esta página se conserva como imagen.',
    confirm: 'Seleccionar área',
  });
}

function measure() {
  setMode({
    label: 'Arrastra entre dos puntos', kind: 'line',
    apply: (points, viewport) => {
      const [x1, y1] = pdfPoint(points[0], viewport);
      const [x2, y2] = pdfPoint(points.at(-1), viewport);
      const mm = Math.hypot(x2 - x1, y2 - y1) * 25.4 / 72;
      showText('Medición', new Intl.NumberFormat('es', { maximumFractionDigits: 2 }).format(mm) + ' mm en el PDF');
    },
  });
}

function comment() {
  fields('Agregar comentario', [{ name: 'text', label: 'Comentario', type: 'textarea' }], ({ text }) => setMode({
    label: 'Toca donde quieras anclar el comentario', kind: 'point',
    apply: (points, viewport) => edit(async (doc, page) => {
      const [x, y] = pdfPoint(points[0], viewport);
      const annotation = doc.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [x, y - 18, x + 18, y],
        Contents: PDFHexString.fromText(text), Name: 'Comment', C: [0.96, 0.72, 0.17],
        T: PDFHexString.fromText('Editor de Documentos'),
      });
      page.node.addAnnot(doc.context.register(annotation));
    }),
  }));
}

function prepareForm() {
  fields('Añadir campo de formulario', [{ name: 'name', label: 'Nombre del campo' }], ({ name }) => {
    rectangle('Dibuja el área del campo de texto', (area, viewport) => edit((doc, page) => {
      const field = doc.getForm().createTextField(name.trim());
      field.addToPage(page, { ...rectToPdf(area, viewport), borderWidth: 1 });
    }));
  });
}

async function fillForm() {
  const doc = await PDFDocument.load(state.bytes);
  const entries = doc.getForm().getFields().filter(field => typeof field.getText === 'function');
  if (!entries.length) return showText('Rellenar formulario', 'Este PDF no tiene campos de texto interactivos. Puedes añadirlos desde Preparar formulario.');
  fields('Rellenar formulario', entries.map(field => ({
    name: field.getName(), label: field.getName(), value: field.getText(), required: false,
  })), values => edit(target => {
    const form = target.getForm();
    for (const [name, value] of Object.entries(values)) form.getTextField(name).setText(value);
  }), { confirm: 'Guardar campos' });
}

function imageOverlay() {
  selectFiles('image/*', false, ([file]) => {
    rectangle('Arrastra para definir el área de la imagen', (area, viewport) => edit(async (doc, page) => {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const image = await doc.embedPng(canvas.toDataURL('image/png'));
      const bounds = rectToPdf(area, viewport);
      const size = image.scaleToFit(bounds.width, bounds.height);
      page.drawImage(image, { ...size, x: bounds.x, y: bounds.y });
    }));
  });
}

function rotate() {
  return edit((doc, page) => page.setRotation(degrees((page.getRotation().angle + 90) % 360)));
}

function pageOrder() {
  fields('Reordenar o extraer páginas', [
    { name: 'order', label: 'Orden de páginas', value: Array.from({ length: state.pdf.numPages }, (_, i) => i + 1).join(', ') },
  ], async ({ order }) => {
    const values = [];
    const count = state.pdf.numPages;
    for (const part of order.split(',')) {
      const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!match) throw new Error('Usa números o rangos separados por comas.');
      const a = Number(match[1]);
      const b = Number(match[2] || a);
      if (a < 1 || b < 1 || a > count || b > count || values.length + Math.abs(a - b) >= 1000) {
        throw new Error('Revisa los números o reduce la selección de páginas.');
      }
      const direction = a <= b ? 1 : -1;
      for (let i = a; i !== b + direction; i += direction) values.push(i - 1);
    }
    const bytes = await qpdf(state.bytes, ['/entrada.pdf', '--pages', '.', values.map(i => i + 1).join(','), '--', '/salida.pdf']);
    await loadDocument(bytes, state.name, { remember: true });
  }, { hint: 'Escribe 3,1-2 para colocar primero la página 3. Omite páginas para extraer solo las que indiques.' });
}

function cropPage() {
  fields('Recortar página', [], () => {
    rectangle('Arrastra para marcar la parte visible', (area, viewport) => edit((doc, page) => {
      requireUnsigned(doc);
      const visible = rectToPdf(area, viewport);
      page.setCropBox(visible.x, visible.y, visible.width, visible.height);
    }));
  }, { hint: 'El recorte oculta los bordes. Usa Censurar para eliminar información del archivo.', confirm: 'Marcar área' });
}

function watermark() {
  fields('Marca de agua', [
    { name: 'text', label: 'Texto de la marca' },
    { name: 'opacity', label: 'Opacidad (%)', type: 'number', min: 5, max: 60, value: 20 },
  ], ({ text, opacity }) => {
    if (!text.trim()) throw new Error('Escribe el texto de la marca de agua.');
    return edit(doc => markPages(doc, { watermark: text.trim(), opacity: Number(opacity) }));
  }, { hint: 'Se aplica en diagonal a todas las páginas.', confirm: 'Aplicar marca' });
}

function numberPages() {
  fields('Numerar páginas', [], () => edit(doc => markPages(doc, { numbering: true })),
    { hint: 'Añade número y total al pie de cada página.', confirm: 'Numerar documento' });
}

function batch() {
  selectFiles('.pdf,application/pdf', true, files => {
    fields('Procesar por lotes', [
      { name: 'watermark', label: 'Marca de agua (opcional)', required: false },
      { name: 'numbering', label: 'Numerar páginas', type: 'checkbox', checked: true },
      { name: 'rotate', label: 'Girar todas las páginas 90°', type: 'checkbox' },
    ], async values => {
      const options = { watermark: values.watermark.trim(), numbering: Boolean(values.numbering), rotate: Boolean(values.rotate) };
      if (!options.watermark && !options.numbering && !options.rotate) throw new Error('Selecciona al menos una operación.');
      let result;
      try {
        result = await processBatch(files, options, (index, total) => notify('Procesando ' + index + ' de ' + total + ' PDF…', true));
      } finally {
        notify('');
      }
      const body = node('div');
      body.append(node('p', 'sheet-note', result.completed + ' de ' + files.length + ' PDF procesados.'));
      if (result.failures.length) body.append(node('p', 'sheet-note', result.failures.join('\n')));
      if (result.archive) {
        body.append(button('Guardar ZIP', 'download',
          () => send(new Blob([result.archive], { type: 'application/zip' }), 'PDF-procesados.zip'), 'primary sheet-submit'));
      }
      dialog('Resultado del lote', body);
    }, { hint: files.length + ' PDF seleccionados. Los resultados se guardan juntos en un ZIP.', confirm: 'Procesar archivos' });
  });
}

function organize() {
  showTools('Organizar páginas', [
    ['Reordenar o extraer', 'pages', pageOrder],
    ['Girar 90°', 'undo', rotate],
    ['Duplicar página', 'pages', () => edit(async (doc, page) => {
      requireUnsigned(doc);
      const [copy] = await doc.copyPages(doc, [state.page]);
      doc.insertPage(state.page + 1, copy);
    }, state.page + 1)],
    ['Insertar otro PDF', 'merge', insertPdf],
    ['Recortar página', 'crop', cropPage],
    ['Numerar páginas', 'pages', numberPages],
    ['Añadir página en blanco', 'plus', () => edit(doc => doc.insertPage(state.page + 1, [595, 842]), state.page + 1)],
    ['Eliminar esta página', 'close', () => {
      if (state.pdf.numPages <= 1) return notify('El documento debe conservar al menos una página.');
      fields('Eliminar página ' + (state.page + 1), [], () => edit(doc => doc.removePage(state.page)), { confirm: 'Eliminar página' });
    }],
  ]);
}

function insertPdf() {
  selectFiles('.pdf,application/pdf', false, ([file]) => edit(async doc => {
    requireUnsigned(doc);
    const source = await PDFDocument.load(await file.arrayBuffer());
    const pages = await doc.copyPages(source, source.getPageIndices());
    for (const [index, page] of pages.entries()) doc.insertPage(state.page + 1 + index, page);
  }, state.page + 1));
}

function merge() {
  selectFiles('.pdf,application/pdf', true, async files => {
    if (!state.pdf && files.length < 2) throw new Error('Selecciona al menos dos archivos PDF.');
    const target = await PDFDocument.create();
    const sources = state.pdf ? [state.bytes] : [];
    for (const file of files) sources.push(await file.arrayBuffer());
    for (const bytes of sources) {
      const source = await PDFDocument.load(bytes);
      const pages = await target.copyPages(source, source.getPageIndices());
      for (const page of pages) target.addPage(page);
    }
    const bytes = await target.save();
    if (state.pdf) await loadDocument(bytes, state.name, { remember: true });
    else await loadFresh(bytes, 'Documentos combinados.pdf');
  });
}

function createFromText() {
  fields('Crear PDF', [
    { name: 'name', label: 'Nombre del documento', value: 'Nuevo documento' },
    { name: 'text', label: 'Contenido', type: 'textarea', required: false },
  ], async ({ name, text }) => loadFresh(await newPdf(text), name.replace(/\.pdf$/i, '') + '.pdf'), { confirm: 'Crear PDF' });
}

function convertImages(capture = false) {
  if (capture) picker.setAttribute('capture', 'environment');
  selectFiles('image/*', !capture, async files => loadFresh(await imagePdf(files), 'Imágenes.pdf'));
  picker.removeAttribute('capture');
}

function createMenu() {
  showTools('Crear PDF', [
    ['Texto o página en blanco', 'edit', createFromText],
    ['Convertir imágenes a PDF', 'image', convertImages],
  ]);
}

function createOffice(key, label) {
  fields('Crear ' + label, [
    { name: 'name', label: 'Nombre del archivo', value: 'Nuevo documento', maxLength: 110 },
  ], async ({ name }) => {
    const base = name.trim().replace(new RegExp('\\.' + key + '$', 'i'), '');
    if (!base || /[\\/]/.test(base)) throw new Error('Escribe un nombre de archivo sin barras.');
    const filename = base + '.' + key;
    const { newOfficeFile } = await import('./new-office.js');
    await openAny(await newOfficeFile(filename, fileFormat(filename)));
  }, { confirm: 'Crear documento' });
}

function createAny() {
  showTools('Crear documento', [
    ['PDF', 'file', createMenu],
    ['Word', 'edit', () => createOffice('docx', 'Word')],
    ['Excel', 'grid', () => createOffice('xlsx', 'Excel')],
    ['PowerPoint', 'pages', () => createOffice('pptx', 'PowerPoint')],
    ['Texto', 'form', () => createOffice('txt', 'texto')],
    ['CSV', 'grid', () => createOffice('csv', 'CSV')],
    ['Markdown', 'comment', () => createOffice('md', 'Markdown')],
    ['Fotos a PDF', 'image', convertImages],
  ]);
}

async function documentText(pdf = state.pdf) {
  const pages = [];
  for (let i = 0; i < pdf.numPages; i++) pages.push(await pageText(pdf, i));
  return pages;
}

function find() {
  fields('Buscar en el PDF', [{ name: 'query', label: 'Texto a buscar', type: 'search' }], async ({ query }) => {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return;
    const pages = await documentText();
    const list = node('div', 'result-list');
    pages.forEach((text, index) => {
      const at = text.toLocaleLowerCase().indexOf(term);
      if (at < 0) return;
      const snippet = text.slice(Math.max(0, at - 27), at + term.length + 55).trim();
      list.append(button('Página ' + (index + 1) + ' · ' + snippet, '', async () => {
        sheet.close();
        await go(index);
      }, ''));
    });
    if (!list.childElementCount) list.append(node('p', 'sheet-note', 'No hay coincidencias.'));
    dialog('Resultados de búsqueda', list);
  }, { confirm: 'Buscar' });
}

async function exportText() {
  const pages = await documentText();
  const text = pages.join('\n\n');
  if (!text.trim()) return notify('No hay texto seleccionable. Prueba Digitalizar y OCR.');
  await send(new Blob([text], { type: 'text/plain' }), baseName() + '.txt');
}

async function exportImage() {
  const { canvas } = await renderPage(state.pdf, state.page, 2);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  await send(blob, baseName() + '-p' + (state.page + 1) + '.png');
}

function exportsMenu() {
  showTools('Exportar y compartir', [
    ['Guardar PDF', 'download', () => send(pdfBlob(), state.name)],
    ['Compartir PDF', 'share', () => send(pdfBlob(), state.name, 'share')],
    ['Exportar texto', 'file', exportText],
    ['Exportar página en PNG', 'image', exportImage],
    ['Imprimir PDF', 'print', () => send(pdfBlob(), state.name, 'print')],
  ]);
}

function protect() {
  fields('Proteger PDF con contraseña', [
    { name: 'password', label: 'Contraseña de apertura', type: 'password' },
    { name: 'again', label: 'Confirmar contraseña', type: 'password' },
  ], async ({ password, again }) => {
    if (password !== again || !password.trim()) throw new Error('Escribe la misma contraseña en ambos campos.');
    const owner = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, '0')).join('');
    const bytes = await qpdf(state.bytes, ['--encrypt', password, owner, '256', '--', '/entrada.pdf', '/salida.pdf']);
    await send(pdfBlob(bytes), baseName() + '-protegido.pdf');
  }, { hint: 'Se guarda una copia con cifrado AES de 256 bits.', confirm: 'Cifrar y guardar' });
}

function compress() {
  showTools('Comprimir PDF', [
    ['Optimizar sin rasterizar', 'file', async () => {
      const bytes = await qpdf(state.bytes, ['--object-streams=generate', '--recompress-flate', '--compression-level=9', '/entrada.pdf', '/salida.pdf']);
      await saveSmaller(bytes);
    }],
    ['Crear copia de menor resolución', 'image', () => fields('Compresión de imágenes', [], async () => {
      const doc = await PDFDocument.create();
      for (let index = 0; index < state.pdf.numPages; index++) {
        notify('Comprimiendo página ' + (index + 1) + ' de ' + state.pdf.numPages, true);
        await imagePage(doc, state.pdf, index, { scale: 1.05, quality: 0.59 });
      }
      notify('');
      await saveSmaller(await doc.save());
    }, { hint: 'La copia pierde el texto seleccionable y los campos interactivos.', confirm: 'Comprimir copia' })],
  ]);
}

async function saveSmaller(bytes) {
  if (bytes.length >= state.bytes.length) return notify('Este ajuste no reduce el tamaño del PDF.');
  await send(pdfBlob(bytes), baseName() + '-comprimido.pdf');
}

function ocr() {
  showTools('Digitalizar y OCR', [
    ['Reconocer esta página', 'scan', runOcr],
    ['Digitalizar desde imágenes', 'image', convertImages],
  ]);
}

async function runOcr() {
  let result;
  notify('Preparando reconocimiento local…', true);
  try {
    result = await recognize(state.pdf, state.page, progress => {
      if (progress.status === 'recognizing text') notify('OCR · ' + Math.round(progress.progress * 100) + '%', true);
    });
  } finally {
    notify('');
  }
  if (!result.text) return showText('Resultado OCR', 'No se encontró texto en esta página.');
  const body = node('div');
  body.append(node('p', 'sheet-note', result.text));
  body.append(button('Guardar texto OCR', 'download', () => send(new Blob([result.text], { type: 'text/plain' }), baseName() + '-ocr.txt')));
  body.append(button('Añadir capa de texto al PDF', 'file', async () => {
    sheet.close();
    await edit(async (doc, page) => {
      const font = await doc.embedFont(StandardFonts.Helvetica);
      for (const word of result.words) {
        const text = [...word.text].filter(character => font.getCharacterSet().includes(character.codePointAt(0))).join('');
        if (!text) continue;
        const { x0, x1, y0, y1 } = word.bbox;
        const [x, y] = result.viewport.convertToPdfPoint(x0, y1);
        const width = (x1 - x0) / result.viewport.scale;
        const size = Math.min(width / font.widthOfTextAtSize(text, 1), (y1 - y0) / result.viewport.scale);
        if (size > 0) page.drawText(text, { x, y, font, size, opacity: 0, rotate: degrees(result.viewport.rotation) });
      }
    });
    notify('Capa OCR añadida');
  }));
  dialog('Resultado OCR', body);
}

function summary() {
  return documentText().then(pages => {
    const sentences = pages.join(' ').match(/[^.!?]+[.!?]?/g) || [];
    const useful = sentences.map(s => s.trim()).filter(s => s.length >= 28 && s.length <= 420);
    const frequencies = new Map();
    const words = text => text.toLocaleLowerCase().match(/\p{L}{5,}/gu) || [];
    for (const sentence of useful) {
      for (const word of new Set(words(sentence))) frequencies.set(word, (frequencies.get(word) || 0) + 1);
    }
    const ranked = useful.map((sentence, index) => {
      const terms = words(sentence);
      const score = terms.reduce((sum, word) => sum + (frequencies.get(word) || 0), 0) / Math.sqrt(terms.length || 1);
      return { sentence, score, index };
    });
    const text = ranked.sort((a, b) => b.score - a.score).slice(0, 5).sort((a, b) => a.index - b.index)
      .map(entry => '• ' + entry.sentence).join('\n\n');
    showText('Resumen extractivo', text, baseName() + '-resumen.txt');
  });
}

function queryDocument() {
  fields('Consultar el documento', [{ name: 'question', label: 'Pregunta o palabras clave', type: 'search' }], async ({ question }) => {
    const terms = [...new Set(question.toLocaleLowerCase().match(/\p{L}{4,}|\d+/gu) || [])];
    const pages = await documentText();
    const results = [];
    pages.forEach((page, index) => {
      for (const passage of page.split(/(?<=[.!?])\s+|\n/)) {
        const normalized = passage.toLocaleLowerCase();
        const score = terms.filter(term => normalized.includes(term)).length;
        if (score) results.push({ index, passage: passage.trim(), score });
      }
    });
    results.sort((a, b) => b.score - a.score);
    const body = node('div','result-list');
    for (const entry of results.slice(0, 8)) {
      body.append(button('Página ' + (entry.index + 1) + ' · ' + entry.passage.slice(0, 230), '', async () => {
        sheet.close();
        await go(entry.index);
      }, ''));
    }
    if (!results.length) body.append(node('p', 'sheet-note', 'No se encontraron pasajes relacionados.'));
    dialog('Pasajes relacionados', body);
  }, { hint: 'La búsqueda local encuentra pasajes del PDF a partir de tu pregunta.', confirm: 'Buscar pasajes' });
}

function compare() {
  selectFiles('.pdf,application/pdf', false, async ([file]) => {
    const other = await viewPdf(new Uint8Array(await file.arrayBuffer()));
    try {
      const [original, comparison] = await Promise.all([documentText(), documentText(other)]);
      const count = Math.max(original.length, comparison.length);
      const result = [];
      for (let index = 0; index < count; index++) {
        if (original[index] === undefined) result.push('Página ' + (index + 1) + ' · Añadida en el segundo archivo');
        else if (comparison[index] === undefined) result.push('Página ' + (index + 1) + ' · Ausente en el segundo archivo');
        else if (!original[index] && !comparison[index]) result.push('Página ' + (index + 1) + ' · Sin texto seleccionable');
        else if (original[index] !== comparison[index]) result.push('Página ' + (index + 1) + ' · El texto difiere');
      }
      showText('Comparación de texto', result.join('\n') || 'El texto extraído coincide en todas las páginas.', baseName() + '-comparacion.txt');
    } finally {
      await other.destroy();
    }
  });
}

async function commentsList() {
  const list = node('div', 'result-list');
  for (let i = 0; i < state.pdf.numPages; i++) {
    const page = await state.pdf.getPage(i + 1);
    const annotations = await page.getAnnotations();
    for (const annotation of annotations.filter(item => item.subtype === 'Text')) {
      const text = annotation.contentsObj?.str;
      if (!text) continue;
      list.append(button('Página ' + (i + 1) + ' · ' + text, 'comment', async () => {
        sheet.close();
        await go(i);
      }));
    }
  }
  if (!list.childElementCount) list.append(node('p', 'sheet-note', 'Este documento no tiene comentarios de texto.'));
  dialog('Comentarios', list);
}

function metadata() {
  const document = state.pdf;
  return document.getMetadata().then(({ info }) => {
    fields('Título, autor e idioma', [
      { name: 'title', label: 'Título del documento', value: info.Title || baseName() },
      { name: 'author', label: 'Autor', value: info.Author, required: false },
      { name: 'language', label: 'Código de idioma', value: info.Language || 'es' },
    ], values => edit(doc => {
      doc.setTitle(values.title, { showInWindowTitleBar: true });
      doc.setAuthor(values.author);
      doc.setLanguage(values.language);
    }));
  });
}

function signWithCertificate() {
  selectFiles('.p12,.pfx,application/x-pkcs12', false, ([file]) => {
    fields('Firmar con certificado', [{ name: 'password', label: 'Contraseña del certificado', type: 'password', required: false }],
      async ({ password }) => {
        const { signCertificate } = await import('./certificate.js');
        const signed = await signCertificate(state.bytes, state.page, new Uint8Array(await file.arrayBuffer()), password);
        await send(pdfBlob(signed), baseName() + '-firmado.pdf');
      }, { hint: 'El certificado RSA y su clave se procesan en el dispositivo. La firma se guarda en una copia del PDF.', confirm: 'Firmar y guardar' });
  });
}

function signatures() {
  showTools('Rellenar y firmar', [
    ['Firmar con certificado', 'shield', signWithCertificate],
    ['Firma manuscrita', 'pen', () => draw('Dibuja tu firma sobre la página', rgb(0.08, 0.21, 0.43))],
    ['Rellenar campos de texto', 'form', fillForm],
    ['Compartir para revisión o firma', 'share', () => send(pdfBlob(), state.name, 'share')],
  ]);
}

function editing() {
  showTools('Editar PDF', [
    ['Editar texto existente', 'edit', editExistingText],
    ['Editar texto con OCR', 'scan', () => editExistingText(true)],
    ['Añadir texto', 'edit', addText],
    ['Reemplazar texto en un área', 'edit', replaceRegion],
    ['Resaltar área', 'edit', highlight],
    ['Dibujar a mano', 'pen', () => draw('Dibuja sobre el documento', rgb(0.08, 0.38, 0.27))],
    ['Insertar imagen', 'image', imageOverlay],
    ['Censurar contenido', 'shield', redact],
  ]);
}

function showTools(title, tools, closeOnPick = true, gallery = false) {
  const grid = node('div');
  grid.id = 'tool-grid';
  grid.classList.toggle('tool-gallery', gallery);
  if (title === 'Acciones rápidas') grid.classList.add('quick-sheet');
  for (const [label, glyph, action] of tools) {
    grid.append(button(label, glyph, () => {
      if (closeOnPick) sheet.close();
      return action();
    }));
  }
  if (!gallery) {
    dialog(title, grid);
    return;
  }
  const body = node('div');
  const label = node('label', 'field tool-filter', 'Buscar herramienta');
  const input = node('input');
  input.type = 'search';
  input.placeholder = 'Nombre de la herramienta';
  label.append(input);
  const empty = node('p', 'sheet-note', 'No se encontraron herramientas.');
  empty.hidden = true;
  empty.setAttribute('role', 'status');
  input.oninput = () => {
    const query = searchKey(input.value.trim());
    for (const item of grid.children) item.hidden = !searchKey(item.textContent).includes(query);
    empty.hidden = [...grid.children].some(item => !item.hidden);
  };
  body.append(label, grid, empty);
  dialog(title, body);
  // Keep the keyboard closed when opening the scrollable gallery.
  form.querySelector('.sheet-head button').focus({ preventScroll: true });
}

const allTools = [
  ['Procesar por lotes', 'merge', batch], ['Marca de agua', 'stamp', watermark],
  ['Numerar páginas', 'pages', numberPages], ['Recortar página', 'crop', cropPage],
  ['Exportar PDF', 'download', exportsMenu], ['Editar PDF', 'edit', editing],
  ['Crear PDF', 'plus', createMenu], ['Combinar archivos', 'merge', merge],
  ['Organizar páginas', 'pages', organize], ['Consultar documento', 'search', queryDocument],
  ['Resumen extractivo', 'spark', summary], ['Compartir para firma', 'share', () => send(pdfBlob(), state.name, 'share')],
  ['Digitalizar y OCR', 'scan', ocr], ['Proteger PDF', 'shield', protect],
  ['Censurar PDF', 'shield', redact], ['Comprimir PDF', 'file', compress],
  ['Preparar formulario', 'form', prepareForm], ['Rellenar y firmar', 'pen', signatures],
  ['Agregar comentario', 'comment', comment], ['Ver comentarios', 'comment', commentsList],
  ['Convertir imágenes a PDF', 'image', convertImages], ['Agregar sello', 'stamp', () => addText('Agregar sello de texto', 'REVISADO')],
  ['Firmar con certificado', 'shield', signWithCertificate],
  ['Imprimir', 'print', () => send(pdfBlob(), state.name, 'print')], ['Medir objetos', 'ruler', measure],
  ['Comparar texto de PDFs', 'pages', compare], ['Insertar imagen', 'image', imageOverlay],
  ['Título, autor e idioma', 'form', metadata], ['Buscar texto', 'search', find],
];

const dockTools = [
  ['Editar', 'edit', editing],
  ['Comentar', 'comment', comment],
  ['Resaltar', 'highlight', highlight],
  ['Dibujar', 'draw', () => draw('Dibuja sobre el documento', rgb(0.08, 0.38, 0.27))],
  ['Firmar', 'pen', signatures],
  ['Exportar', 'download', exportsMenu],
  ['Más', 'grid', () => showTools('Más herramientas', allTools, true, true)],
];
for (const [label, glyph, action] of dockTools) {
  dock.append(button(label, glyph, action, ''));
}

function openPdf(next) {
  selectFiles('.pdf,application/pdf', false, ([file]) => openFile(file, next));
}

const shortcuts = [
  ['Editar PDF', 'edit', () => openPdf(editing)],
  ['Crear PDF', 'create', createMenu],
  ['Organizar', 'pages', () => openPdf(organize)],
  ['Firmar', 'pen', () => openPdf(signatures)],
  ['Exportar', 'download', () => openPdf(exportsMenu)],
  ['Escanear', 'scan', convertImages],
];
for (const [label, glyph, action] of shortcuts) {
  $('shortcuts').append(button(label, glyph, action, 'shortcut'));
}

let favoritesOnly = false;
const sizeFormat = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });
const dateFormat = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });

function showHomeView(files) {
  $('home-title').textContent = files ? 'Archivos' : 'Inicio';
  $('home-widgets').hidden = files;
  $('library-heading').hidden = files;
  for (const [id, selected] of [['home-tab', !files], ['files-tab', files]]) {
    if (selected) $(id).setAttribute('aria-current', 'page');
    else $(id).removeAttribute('aria-current');
  }
  $('home').scrollTo({ top: 0 });
}

function openEntry(entry) {
  return openAny(new File([entry.blob], entry.name, { type: entry.blob.type }), entry);
}

function fileMenu(entry) {
  const versions = [];
  if (entry.draft || entry.pending) versions.push(['Recuperar original', 'undo', () => confirmVersion(entry, 'original')]);
  if (entry.checkpoint) versions.push(['Restaurar versión guardada', 'clock', () => confirmVersion(entry, 'checkpoint')]);
  showTools(entry.name, [
    ['Abrir archivo', 'folder', () => openEntry(entry)],
    ...versions,
    [entry.starred ? 'Quitar de favoritos' : 'Marcar como favorito', 'star', async () => {
      await updateDocument({ ...entry, starred: !entry.starred });
      await renderLibrary();
    }],
    ['Quitar de la biblioteca', 'close', () => fields('Quitar de la biblioteca', [], async () => {
      await updateDocument(entry, true);
      await renderLibrary();
    }, { hint: 'Se quitarán la copia local y su historial. Los archivos exportados seguirán en sus carpetas.', confirm: 'Quitar copia local' })],
  ]);
}

function confirmVersion(entry, source) {
  fields('Restaurar documento', [], async () => {
    const restored = await restoreVersion(entry.id, source);
    await openEntry(restored);
  }, { hint: 'El borrador actual se guarda como punto de restauración.', confirm: 'Restaurar' });
}

async function saveCheckpoint(draft) {
  if (!draft || !(await draft.checkpoint())) throw new Error('El punto de restauración no se pudo guardar.');
  notify('Punto de restauración guardado en la biblioteca');
}

function libraryRows(target, entries) {
  target.replaceChildren();
  for (const entry of entries) {
    const row = node('div', 'file-row');
    const file = button('', 'file', () => {
      if (sheet.open) sheet.close();
      return openEntry(entry);
    }, 'file-open');
    const copy = node('span', 'file-copy');
    const size = entry.blob.size / 1024;
    copy.append(node('strong', '', entry.name), node('small', '',
      (entry.draft || entry.pending ? 'Borrador · ' : '') + (entry.starred ? 'Favorito · ' : '') + (fileFormat(entry.name, entry.blob.type)?.label || 'Archivo') + ' · ' + dateFormat.format(entry.opened) + ' · ' +
      (size >= 1024 ? sizeFormat.format(size / 1024) + ' MB' : sizeFormat.format(size) + ' KB')));
    file.append(copy);
    const more = button('', 'more', () => fileMenu(entry), 'icon-button');
    more.setAttribute('aria-label', 'Opciones de ' + entry.name);
    row.append(file, more);
    target.append(row);
  }
}

async function renderLibrary() {
  const list = $('library-list');
  $('recent-tab').setAttribute('aria-pressed', String(!favoritesOnly));
  $('favorite-tab').setAttribute('aria-pressed', String(favoritesOnly));
  try {
    const entries = (await documents()).filter(entry => !favoritesOnly || entry.starred);
    libraryRows(list, entries);
    if (entries.length) return;
    const empty = node('div', 'library-empty');
    const visual = node('span', 'empty-icon');
    visual.innerHTML = icon(favoritesOnly ? 'star' : 'file');
    const copy = node('div');
    copy.append(node('strong', '', favoritesOnly ? 'Aún no hay favoritos' : 'Aún no hay documentos'),
      node('p', '', favoritesOnly ? 'Marca un PDF desde sus opciones.' : 'Abre un archivo o crea un PDF para verlo aquí.'));
    empty.append(visual, copy);
    list.append(empty);
  } catch {
    list.replaceChildren(node('p', 'sheet-note', 'La biblioteca local no está disponible.'));
  }
}

async function librarySearch() {
  const entries = await documents();
  const body = node('div');
  const label = node('label', 'field', 'Nombre del archivo');
  const input = node('input');
  input.type = 'search';
  label.append(input);
  const results = node('div', 'search-results');
  function update() {
    const query = searchKey(input.value.trim());
    const matches = entries.filter(entry => searchKey(entry.name).includes(query));
    libraryRows(results, matches);
    if (!matches.length) results.append(node('p', 'sheet-note', 'No hay coincidencias.'));
  }
  input.oninput = update;
  body.append(label, results);
  dialog('Buscar en la biblioteca', body);
  update();
  input.focus();
}

function homeTools() {
  const availableWithoutPdf = new Set([createMenu, merge, convertImages, batch]);
  showTools('Herramientas PDF', allTools.map(([label, glyph, action]) =>
    [label, glyph, availableWithoutPdf.has(action) ? action : () => openPdf(action)]), true, true);
}

function quickActions() {
  showTools('Acciones rápidas', [
    ['Procesar por lotes', 'merge', batch],
    ['Abrir archivo', 'folder', pickAny],
    ['Crear documento', 'plus', createAny],
    ['Editar PDF', 'edit', () => openPdf(editing)],
    ['Combinar archivos', 'merge', merge],
    ['Convertir imágenes', 'image', convertImages],
  ]);
}

for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);

async function closeDocument() {
  const pdf = state.pdf;
  pdfDraft = null;
  state.pdf = null;
  state.bytes = null;
  state.history = [];
  state.mode = null;
  renderId++;
  $('editor').hidden = true;
  showHome(true);
  await renderLibrary();
  await renderQueue.catch(() => {});
  await pdf.destroy();
}

async function closePdf() {
  const saved = await pdfDraft?.flush();
  if (!state.history.length || saved) return closeDocument();
  fields('Cerrar el documento', [], closeDocument, {
    hint: 'El último cambio no quedó guardado localmente. Puedes volver al documento y exportar una copia.',
    confirm: 'Cerrar documento',
  });
}

const actions = {
  open: pickAny,
  'file-back': closeOther,
  'file-save': () => sendOther('save'),
  'file-share': () => sendOther('share'),
  'file-checkpoint': () => saveCheckpoint(otherFile.draft),
  'inline-done': () => {},
  'library-search': librarySearch,
  'quick-add': quickActions,
  'home-tab': () => showHomeView(false),
  'files-tab': () => showHomeView(true),
  'tools-tab': homeTools,
  'featured-edit': () => openPdf(editing),
  'featured-batch': batch,
  'viewer-share': () => send(pdfBlob(), state.name, 'share'),
  'viewer-more': () => showTools('Opciones del documento', [
    ['Resumen local', 'spark', summary],
    ['Crear punto de restauración', 'clock', () => saveCheckpoint(pdfDraft)],
    ['Organizar páginas', 'pages', organize],
    ['Exportar PDF', 'download', exportsMenu],
    ['Más herramientas', 'grid', () => showTools('Más herramientas', allTools, true, true)],
  ]),
  'recent-tab': () => { favoritesOnly = false; return renderLibrary(); },
  'favorite-tab': () => { favoritesOnly = true; return renderLibrary(); },
  create: createAny, save: () => send(pdfBlob(), state.name), undo, find,
  back: closePdf,
  previous: () => go(state.page - 1), next: () => go(state.page + 1),
  'page-count': () => fields('Ir a página', [
    { name: 'page', label: 'Número de página', type: 'number', value: state.page + 1, min: 1, max: state.pdf.numPages },
  ], ({ page }) => go(Number(page) - 1), { confirm: 'Ir a página' }),
  'zoom-in': () => { state.zoom = Math.min(3, state.zoom + 0.5); stopMode(); return refresh(); },
  'zoom-out': () => { state.zoom = Math.max(1, state.zoom - 0.5); stopMode(); return refresh(); },
  'cancel-mode': stopMode,
};

for (const [id, action] of Object.entries(actions)) $(id).onclick = () => run(action);

$('inline-cancel').onclick = () => run(cancelPdfText, false);
window.flushEditorDraft = () => {
  otherFile?.draft.flush();
  pdfDraft?.flush();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) window.flushEditorDraft();
});
$('paper').addEventListener('click', event => {
  if (pdfInline && event.target !== pdfInline.input) run(() => {});
});

renderLibrary();

let stageWidth = 0;
new ResizeObserver(() => {
  const width = stage.clientWidth;
  if (width === stageWidth) return;
  stageWidth = width;
  if (state.pdf && width && !state.busy) run(refresh);
}).observe(stage);
stage.addEventListener('touchstart', event => {
  if (!state.mode && !pdfInline && state.zoom === 1 && event.touches.length === 1) {
    const touch = event.touches[0];
    swipe = [touch.clientX, touch.clientY];
  }
}, { passive: true });
stage.addEventListener('touchcancel', () => { swipe = null; });
stage.addEventListener('touchend', event => {
  if (!swipe) return;
  const [x, y] = swipe;
  swipe = null;
  const touch = event.changedTouches[0];
  if (Math.abs(touch.clientX - x) > 65 && Math.abs(touch.clientY - y) < 36) {
    run(() => go(state.page + (touch.clientX < x ? 1 : -1)));
  }
}, { passive: true });
