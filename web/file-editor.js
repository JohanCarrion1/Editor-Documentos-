import { icon } from './icons.js';
import { columnName, coordinate } from './office-sheet.js';
import { readFileContent } from './file-content.js';
import './file-editor.css';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function action(label, glyph, handler) {
  const button = node('button', 'file-action');
  button.type = 'button';
  if (glyph) {
    const mark = node('span');
    mark.innerHTML = icon(glyph);
    button.append(mark);
  }
  button.append(node('span', '', label));
  button.onclick = handler;
  return button;
}

function selector(label, values, change) {
  const box = node('label', 'file-select', label);
  const select = node('select');
  select.setAttribute('aria-label', label);
  values.forEach(value => select.append(node('option', '', value)));
  select.onchange = () => change(select.selectedIndex);
  box.append(select);
  return box;
}

function inlineEdit(target, label, value, update, restore, multiline = false) {
  const input = node('textarea', 'file-inline');
  input.rows = 1;
  let touched = false;
  input.value = value;
  input.setAttribute('aria-label', label);
  input.setAttribute('enterkeyhint', 'done');
  input.spellcheck = multiline;
  const resize = () => {
    if (!multiline) return;
    input.style.height = 'auto';
    input.style.height = Math.max(44, input.scrollHeight) + 'px';
  };
  function apply() {
    if (multiline && /[\r\n]/.test(input.value)) input.value = input.value.replace(/\r?\n/g, ' ');
    try {
      update(input.value);
      input.setCustomValidity('');
    } catch (error) {
      input.setCustomValidity(error.message);
      input.reportValidity();
    }
    resize();
  }
  input.oninput = event => {
    touched = true;
    if (!event.isComposing) apply();
  };
  input.oncompositionend = () => { touched = true; apply(); };
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && (multiline || !event.shiftKey)) {
      event.preventDefault();
      input.blur();
    }
  };
  input.onblur = () => {
    if (touched) apply();
    if (input.isConnected) input.replaceWith(restore());
  };
  target.replaceWith(input);
  resize();
  input.focus({ preventScroll: true });
  input.setSelectionRange(value.length, value.length);
  input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function imageForOffice(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = node('canvas');
  const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!png) throw new Error('No se pudo preparar la imagen.');
  return { width: canvas.width, height: canvas.height, bytes: new Uint8Array(await png.arrayBuffer()) };
}

export function mountFileEditor(root, { bytes, file, format, fields, run, convert, selectImages, onChange }) {
  const model = readFileContent(bytes, format);
  let dirty = false;
  let url;
  const changed = () => { dirty = true; onChange(); };
  root.replaceChildren();
  root.dataset.kind = model.kind;

  function blocksView(blocks, offset = 0) {
    const list = node('div', 'office-blocks');
    if (!blocks.length) list.append(node('p', 'office-muted', 'No hay texto editable en esta sección.'));
    blocks.forEach((block, index) => {
      const title = 'Párrafo ' + (offset + index + 1);
      if (block.locked) {
        const row = node('div', 'office-block locked', block.text || 'Párrafo protegido o con elementos especiales');
        row.title = 'Este fragmento se conserva en el archivo original.';
        list.append(row);
        return;
      }
      function paragraphButton() {
        const button = node('button', block.heading ? 'office-block office-heading' : 'office-block');
        button.type = 'button';
        button.setAttribute('aria-label', 'Editar ' + title.toLocaleLowerCase());
        const content = node('span', '', block.text || 'Párrafo vacío');
        const mark = node('span', 'office-edit-icon');
        mark.innerHTML = icon('edit');
        button.append(content, mark);
        button.onclick = () => inlineEdit(button, title, block.text, value => {
          if (block.text === value) return;
          block.update(value);
          changed();
        }, paragraphButton, true);
        return button;
      }
      list.append(paragraphButton());
    });
    return list;
  }

  function word() {
    const chunk = 40;
    const controls = node('div', 'file-tools');
    const preview = node('div', 'file-scroll word-scroll');
    const navigation = node('div', 'office-navigation');
    function render(index) {
      const position = index * chunk;
      preview.replaceChildren(blocksView(model.blocks.slice(position, position + chunk), position));
      preview.scrollTop = 0;
    }
    function updateNavigation(index) {
      const count = Math.ceil(model.blocks.length / chunk);
      const sizes = Array.from({ length: count }, (_, section) => {
        const start = section * chunk + 1;
        return start + '–' + Math.min(start + chunk - 1, model.blocks.length);
      });
      navigation.replaceChildren();
      if (count > 1) {
        const choice = selector('Párrafos', sizes, render);
        choice.querySelector('select').selectedIndex = index;
        navigation.append(choice);
      }
      render(index);
    }
    controls.append(node('p', 'office-muted', 'Toca un párrafo para editarlo.'));
    controls.append(navigation);
    if (model.writable) controls.append(action('Añadir párrafo', 'plus', () => run(() => fields('Añadir párrafo', [
      { name: 'text', label: 'Texto', required: false },
      { name: 'style', label: 'Estilo', type: 'select', value: 'normal', options: [
        ['normal', 'Normal'], ['titulo', 'Título'], ['negrita', 'Negrita'], ['cursiva', 'Cursiva'],
      ] },
    ], ({ text, style }) => {
      model.append(text, style);
      changed();
      updateNavigation(Math.floor((model.blocks.length - 1) / chunk));
      preview.scrollTop = preview.scrollHeight;
    }))));
    if (model.writable && model.appendImage) controls.append(action('Añadir imagen', 'image', () => run(() => selectImages(async file => {
      model.appendImage(await imageForOffice(file));
      changed();
      updateNavigation(Math.floor((model.blocks.length - 1) / chunk));
      preview.scrollTop = preview.scrollHeight;
    }))));
    root.append(controls, preview);
    updateNavigation(0);
  }

  function slides() {
    const controls = node('div', 'file-tools');
    const navigation = node('div', 'office-navigation');
    const preview = node('div', 'file-scroll slide-scroll');
    let selected = 0;
    function render(index) {
      selected = index;
      const slide = model.slides[index];
      if (!slide) {
        preview.replaceChildren(node('p', 'office-muted', 'No se encontraron diapositivas.'));
        return;
      }
      const slideCard = node('section', 'slide-card');
      slideCard.append(node('h2', 'slide-title', 'Diapositiva ' + (index + 1)), blocksView(slide.blocks));
      preview.replaceChildren(slideCard);
      preview.scrollTop = 0;
    }
    function updateNavigation(index) {
      navigation.replaceChildren();
      if (model.slides.length) {
        const choice = selector('Diapositiva', model.slides.map((_, i) => String(i + 1)), render);
        choice.querySelector('select').selectedIndex = index;
        navigation.append(choice);
      }
      render(index);
    }
    controls.append(navigation);
    if (model.writable && model.slides.length) {
      controls.append(action('Añadir diapositiva', 'plus', () => run(() => {
        model.appendSlide();
        changed();
        updateNavigation(model.slides.length - 1);
      })));
      controls.append(action('Añadir cuadro de texto', 'edit', () => run(() => fields('Añadir cuadro de texto', [
        { name: 'text', label: 'Texto' },
      ], ({ text }) => {
        model.slides[selected].append(text);
        changed();
        render(selected);
      }))));
      controls.append(action('Añadir imagen', 'image', () => run(() => selectImages(async file => {
        model.slides[selected].appendImage(await imageForOffice(file));
        changed();
        render(selected);
      }))));
    }
    controls.append(node('p', 'office-muted', 'Edita el texto por diapositiva. Las imágenes se ven al abrir el archivo guardado.'));
    root.append(controls, preview);
    updateNavigation(0);
  }

  function grid() {
    const controls = node('div', 'file-tools grid-tools');
    const actions = node('div', 'grid-actions');
    const scroll = node('div', 'file-scroll grid-scroll');
    const pages = node('div', 'grid-pager');
    const rows = 16;
    const columns = 8;
    let rowStart = 0;
    let columnStart = 0;
    let sheet;
    const back = action('Anterior', 'back', () => moveRows(-rows));
    const next = action('Siguientes', 'next', () => moveRows(rows));
    const range = node('span', 'office-muted');
    pages.append(back, range, next);
    const go = action('Ir a celda', 'grid', () => run(() => fields('Ir a celda', [
      { name: 'cell', label: 'Referencia', value: columnName(columnStart) + (rowStart + 1) },
    ], ({ cell }) => {
      const position = coordinate(cell.trim());
      if (!position || position.row >= sheet.maxRow || position.column >= sheet.maxColumn) {
        throw new Error('Escribe una referencia válida para esta hoja, por ejemplo A1.');
      }
      rowStart = Math.floor(position.row / rows) * rows;
      columnStart = Math.floor(position.column / columns) * columns;
      render();
      const target = scroll.querySelector('[data-address="' + columnName(position.column) + (position.row + 1) + '"]');
      target?.focus();
    }, { confirm: 'Ir' })));
    const navigation = node('div', 'office-navigation');
    controls.append(navigation);
    if (model.appendSheet) controls.append(action('Añadir hoja', 'plus', () => run(() => fields('Añadir hoja', [
      { name: 'name', label: 'Nombre de la hoja', maxLength: 31 },
    ], ({ name }) => {
      model.appendSheet(name.trim());
      changed();
      updateNavigation(model.sheets.length - 1);
    }))));
    function updateNavigation(index) {
      navigation.replaceChildren();
      if (model.sheets.length) {
        const choice = selector('Hoja', model.sheets.map(item => item.name), selected => run(() => openSheet(selected)));
        choice.querySelector('select').selectedIndex = index;
        navigation.append(choice);
      }
      openSheet(index);
    }
    actions.append(go);
    const colBack = action('Columnas anteriores', 'back', () => moveColumns(-columns));
    const colNext = action('Columnas siguientes', 'next', () => moveColumns(columns));
    actions.append(colBack, colNext);
    controls.append(actions);
    root.append(controls, scroll, pages);

    function moveRows(amount) {
      rowStart = Math.max(0, rowStart + amount);
      render();
    }
    function moveColumns(amount) {
      columnStart = Math.max(0, columnStart + amount);
      render();
    }
    function openSheet(index) {
      sheet = model.sheets[index]?.read();
      rowStart = 0;
      columnStart = 0;
      render();
    }
    function render() {
      if (!sheet) {
        scroll.replaceChildren(node('p', 'office-muted', 'No se encontraron hojas editables.'));
        go.disabled = colBack.disabled = colNext.disabled = back.disabled = next.disabled = true;
        return;
      }
      const lastRow = Math.min(rowStart + rows, sheet.maxRow);
      const lastColumn = Math.min(columnStart + columns, sheet.maxColumn);
      const table = node('table', 'sheet-grid');
      table.setAttribute('aria-label', 'Celdas de ' + sheet.name);
      const headings = node('tr');
      headings.append(node('th'));
      for (let column = columnStart; column < lastColumn; column++) {
        const th = node('th', '', columnName(column));
        th.scope = 'col';
        headings.append(th);
      }
      const head = node('thead');
      head.append(headings);
      const body = node('tbody');
      for (let row = rowStart; row < lastRow; row++) {
        const line = node('tr');
        const rowLabel = node('th', '', String(row + 1));
        rowLabel.scope = 'row';
        line.append(rowLabel);
        for (let column = columnStart; column < lastColumn; column++) {
          const address = columnName(column) + (row + 1);
          const td = node('td');
          function cellButton() {
            const current = sheet.get(row, column);
            const edit = node('button', 'grid-cell', current.display ?? current.value);
            edit.type = 'button';
            edit.disabled = Boolean(current.locked);
            edit.dataset.address = address;
            edit.setAttribute('aria-label', 'Celda ' + address + (current.value ? ', ' + current.value : ''));
            edit.onclick = () => inlineEdit(edit, 'Editar celda ' + address, current.value, value => {
              if (sheet.update(row, column, value)) changed();
            }, cellButton);
            return edit;
          }
          td.append(cellButton());
          line.append(td);
        }
        body.append(line);
      }
      table.append(head, body);
      scroll.replaceChildren(table);
      scroll.scrollTo(0, 0);
      range.textContent = columnName(columnStart) + (rowStart + 1) + '–' + columnName(lastColumn - 1) + lastRow;
      back.disabled = rowStart === 0;
      next.disabled = lastRow >= sheet.maxRow;
      colBack.disabled = columnStart === 0;
      colNext.disabled = lastColumn >= sheet.maxColumn;
    }
    updateNavigation(0);
  }

  if (model.kind === 'word') word();
  if (model.kind === 'slides') slides();
  if (model.kind === 'grid') grid();
  if (model.kind === 'plain') {
    const textarea = node('textarea', 'plain-file');
    textarea.value = model.text;
    textarea.setAttribute('aria-label', 'Contenido del archivo');
    textarea.spellcheck = false;
    textarea.oninput = () => {
      model.text = textarea.value;
      changed();
    };
    root.append(textarea);
  }
  if (model.kind === 'image') {
    const controls = node('div', 'file-tools');
    controls.append(action('Convertir a PDF', 'image', () => run(() => convert(file))));
    const img = node('img', 'image-preview');
    img.alt = file.name;
    url = URL.createObjectURL(new Blob([bytes], { type: format.type }));
    img.src = url;
    const preview = node('div', 'file-scroll image-scroll');
    preview.append(img);
    root.append(controls, preview);
  }

  return {
    get dirty() { return dirty; },
    write: () => model.write(),
    close() {
      if (url) URL.revokeObjectURL(url);
      root.replaceChildren();
    },
  };
}
