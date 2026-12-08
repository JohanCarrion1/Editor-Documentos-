import { child, children, descendants, element, officeRelationshipNamespace, officeRoot, relationshipId, setSpace, validXmlText } from './office-package.js';

function editableParagraph(paragraph, nodes, locked, onChange) {
  const text = nodes.map(node => node.textContent).join('');
  return {
    text, locked,
    update(value) {
      validXmlText(value);
      if (locked || this.text === value) return;
      const before = this.text;
      let first = 0;
      while (first < before.length && first < value.length && before[first] === value[first]) first++;
      if (first && /[\uD800-\uDBFF]/.test(before[first - 1])) first--;
      let tail = 0;
      while (tail < before.length - first && tail < value.length - first &&
        before[before.length - tail - 1] === value[value.length - tail - 1]) tail++;
      if (tail && /[\uDC00-\uDFFF]/.test(before[before.length - tail])) tail--;
      const end = before.length - tail;
      const change = value.slice(first, value.length - tail);
      if (!nodes.length) {
        const run = element(paragraph, 'r');
        const textNode = element(run, 't');
        run.append(textNode);
        paragraph.insertBefore(run, child(paragraph, 'endParaRPr') || null);
        nodes.push(textNode);
      }
      let begin = 0;
      let inserted = false;
      for (const node of nodes) {
        const content = node.textContent;
        const next = begin + content.length;
        if (next >= first && begin <= end) {
          const left = content.slice(0, Math.max(0, first - begin));
          const right = content.slice(Math.max(0, end - begin));
          setSpace(node, left + (inserted ? '' : change) + right);
          inserted = true;
        }
        begin = next;
      }
      this.text = value;
      onChange();
    },
  };
}

function paragraphNodes(paragraph) {
  return Array.from(paragraph.getElementsByTagNameNS(paragraph.namespaceURI, 't'))
    .filter(node => {
      let owner = node.parentElement;
      while (owner && owner.localName !== 'p') owner = owner.parentElement;
      return owner === paragraph;
    });
}

function markupPresent(paragraph, names) {
  return names.some(name => paragraph.getElementsByTagNameNS(paragraph.namespaceURI, name).length);
}

export function readWord(doc) {
  const path = officeRoot(doc);
  const root = doc.xml(path);
  const body = child(root, 'body');
  if (!body) throw new Error('El paquete seleccionado no es un documento de Word.');
  const settingsPart = doc.relationships(path).find(item => item.type.endsWith('/settings'));
  const settings = settingsPart && doc.xml(settingsPart.path, true);
  const protection = settings && child(settings, 'documentProtection');
  const enforce = protection?.getAttributeNS(settings.namespaceURI, 'enforcement');
  const protectedDoc = ['true', '1', 'on'].includes(enforce);

  const blocks = descendants(body, 'p').map(paragraph => {
    const locked = protectedDoc || markupPresent(paragraph, ['fldChar', 'instrText', 'fldSimple', 'br', 'tab', 'del', 'ins']);
    const nodes = paragraphNodes(paragraph);
    if (!nodes.length && markupPresent(paragraph, ['drawing', 'pict'])) return { text: 'Imagen', locked: true };
    const result = editableParagraph(paragraph, nodes, locked, () => doc.change(path));
    const properties = child(paragraph, 'pPr');
    const style = properties && child(properties, 'pStyle')?.getAttributeNS(root.namespaceURI, 'val');
    result.heading = /^(heading|t[ií]tulo)/i.test(style || '');
    return result;
  });
  function append(text, style = 'normal') {
    if (protectedDoc) throw new Error('El documento está protegido contra cambios.');
    validXmlText(text);
    const paragraph = element(body, 'p');
    const run = element(paragraph, 'r');
    if (style !== 'normal') {
      const properties = element(run, 'rPr');
      properties.append(element(run, style === 'cursiva' ? 'i' : 'b'));
      if (style === 'titulo') {
        const size = element(run, 'sz');
        size.setAttributeNS(root.namespaceURI, (root.prefix || 'w') + ':val', '36');
        properties.append(size);
      }
      run.append(properties);
    }
    const textNode = element(run, 't');
    setSpace(textNode, text);
    run.append(textNode);
    paragraph.append(run);
    body.insertBefore(paragraph, child(body, 'sectPr') || null);
    const block = editableParagraph(paragraph, [textNode], false, () => doc.change(path));
    block.heading = style === 'titulo';
    blocks.push(block);
    doc.change(path);
  }
  function appendImage(image) {
    if (protectedDoc) throw new Error('El documento está protegido contra cambios.');
    const folder = path.slice(0, path.lastIndexOf('/') + 1);
    const media = doc.addMedia(folder + 'media/', image.bytes);
    const namespace = officeRelationshipNamespace(doc, path);
    const relationship = doc.addRelationship(path, namespace + '/image', 'media/' + media);
    const { cx, cy } = fitImage(image, 5030000, 5400000);
    const id = descendants(root, 'docPr', '*').reduce((max, node) => Math.max(max, Number(node.getAttribute('id')) || 0), 0) + 1;
    const picture = parseFragment('<w:p xmlns:w="' + root.namespaceURI + '" xmlns:wp="' + wordDrawing + '" ' +
      'xmlns:a="' + drawing + '" xmlns:pic="' + drawingPicture + '" xmlns:r="' + namespace + '">' +
      '<w:r><w:drawing><wp:inline><wp:extent cx="' + cx + '" cy="' + cy + '"/>' +
      '<wp:docPr id="' + id + '" name="Imagen ' + id + '"/><a:graphic>' +
      '<a:graphicData uri="' + drawingPicture + '"><pic:pic><pic:nvPicPr>' +
      '<pic:cNvPr id="0" name="Imagen"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="' + relationship + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData>' +
      '</a:graphic></wp:inline></w:drawing></w:r></w:p>');
    body.insertBefore(body.ownerDocument.importNode(picture, true), child(body, 'sectPr') || null);
    blocks.push({ text: 'Imagen', locked: true });
    doc.change(path);
  }
  return { kind: 'word', blocks, append, appendImage: root.namespaceURI.startsWith('http://schemas.openxmlformats.org/') ? appendImage : null, writable: !protectedDoc, write: doc.write };
}

const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const drawingPicture = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const wordDrawing = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';

function parseFragment(content) {
  return new DOMParser().parseFromString(content, 'application/xml').documentElement;
}

function fitImage(image, width, height) {
  const scale = Math.min(width / image.width, height / image.height, 9525);
  return { cx: Math.max(1, Math.round(image.width * scale)), cy: Math.max(1, Math.round(image.height * scale)) };
}
const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';

export function readSlides(doc) {
  const path = officeRoot(doc);
  const root = doc.xml(path);
  const list = child(root, 'sldIdLst');
  if (root.localName !== 'presentation') throw new Error('El paquete seleccionado no es una presentación de PowerPoint.');
  const relationships = new Map(doc.relationships(path).map(rel => [rel.id, rel]));
  const relNamespace = officeRelationshipNamespace(doc, path);
  const dimensions = child(root, 'sldSz');
  const width = Number(dimensions?.getAttribute('cx')) || 9144000;
  const height = Number(dimensions?.getAttribute('cy')) || 5143500;
  function editor(slidePath) {
    const slide = doc.xml(slidePath);
    const paragraphs = descendants(slide, 'p', '*').filter(paragraph =>
      paragraph.namespaceURI?.includes('/drawingml/') && paragraph.namespaceURI.endsWith('/main'));
    const blocks = paragraphs.map(paragraph => editableParagraph(paragraph, paragraphNodes(paragraph),
      markupPresent(paragraph, ['br', 'fld']), () => doc.change(slidePath)));

    blocks.push(...descendants(slide, 'pic').map(() => ({ text: 'Imagen', locked: true })));

    function append(text) {
      validXmlText(text);
      const tree = child(child(slide, 'cSld'), 'spTree');
      const ids = descendants(tree, 'cNvPr').map(node => Number(node.getAttribute('id')) || 0);
      const id = ids.reduce((max, value) => Math.max(max, value), 0) + 1;
      const position = Math.min(Math.round(height * 0.12) * Math.max(1, ids.length), Math.round(height * 0.78));
      const shape = parseFragment(
        '<p:sp xmlns:p="' + presentation + '" xmlns:a="' + drawing + '">' +
        '<p:nvSpPr><p:cNvPr id="' + id + '" name="Cuadro ' + id + '"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
        '<p:spPr><a:xfrm><a:off x="' + Math.round(width * 0.10) + '" y="' + position + '"/>' +
        '<a:ext cx="' + Math.round(width * 0.8) + '" cy="' + Math.round(height * 0.15) + '"/></a:xfrm>' +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>' +
        '<p:txBody><a:bodyPr wrap="square"><a:spAutoFit/></a:bodyPr><a:lstStyle/>' +
        '<a:p><a:r><a:rPr lang="es" sz="2200"/><a:t/></a:r></a:p></p:txBody></p:sp>');
      const added = tree.ownerDocument.importNode(shape, true);
      const paragraph = descendants(added, 'p', drawing)[0];
      const textNode = descendants(paragraph, 't')[0];
      setSpace(textNode, text);
      blocks.push(editableParagraph(paragraph, [textNode], false, () => doc.change(slidePath)));
      tree.insertBefore(added, child(tree, 'extLst') || null);
      doc.change(slidePath);
    }
    function appendImage(image) {
      const tree = child(child(slide, 'cSld'), 'spTree');
      const id = descendants(tree, 'cNvPr').reduce((max, item) => Math.max(max, Number(item.getAttribute('id')) || 0), 0) + 1;
      const directory = path.slice(0, path.lastIndexOf('/') + 1);
      const asset = doc.addMedia(directory + 'media/', image.bytes);
      const relationship = doc.addRelationship(slidePath, relNamespace + '/image', '/' + directory + 'media/' + asset);
      const { cx, cy } = fitImage(image, width * 0.78, height * 0.65);
      const picture = parseFragment('<p:pic xmlns:p="' + presentation + '" xmlns:a="' + drawing + '" xmlns:r="' + relNamespace + '">' +
        '<p:nvPicPr><p:cNvPr id="' + id + '" name="Imagen ' + id + '"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>' +
        '<p:blipFill><a:blip r:embed="' + relationship + '"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
        '<p:spPr><a:xfrm><a:off x="' + Math.round((width - cx) / 2) + '" y="' + Math.round((height - cy) / 2) + '"/>' +
        '<a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>');
      tree.insertBefore(tree.ownerDocument.importNode(picture, true), child(tree, 'extLst') || null);
      blocks.push({ text: 'Imagen', locked: true });
      doc.change(slidePath);
    }
    return { blocks, append, appendImage, path: slidePath };
  }

  const slides = list ? children(list, 'sldId').flatMap(entry => {
    const target = relationships.get(relationshipId(entry));
    return target?.type.endsWith('/slide') ? [editor(target.path)] : [];
  }) : [];

  function appendSlide() {
    const first = slides[0];
    const layout = first && doc.relationships(first.path).find(item => item.type.endsWith('/slideLayout'));
    if (!list || !layout) throw new Error('La presentación no tiene un diseño base para crear diapositivas.');
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const name = doc.availablePart(directory + 'slides/', 'editor-slide');
    const slidePath = directory + 'slides/' + name;
    const newSlide = doc.addXml(slidePath, presentation, 'p:sld');
    const content = element(newSlide, 'cSld');
    const tree = element(content, 'spTree');
    const nonVisual = element(tree, 'nvGrpSpPr');
    const nonVisualCore = element(nonVisual, 'cNvPr');
    nonVisualCore.setAttribute('id', '1');
    nonVisualCore.setAttribute('name', '');
    nonVisual.append(nonVisualCore, element(nonVisual, 'cNvGrpSpPr'), element(nonVisual, 'nvPr'));
    tree.append(nonVisual, element(tree, 'grpSpPr'));
    content.append(tree);
    newSlide.append(content);
    doc.addContentType(slidePath, 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml');
    const link = doc.addRelationship(path, relNamespace + '/slide', 'slides/' + name);
    doc.addRelationship(slidePath, relNamespace + '/slideLayout', '/' + layout.path);
    const id = element(list, 'sldId');
    const nextId = children(list, 'sldId').reduce((max, entry) => Math.max(max, Number(entry.getAttribute('id')) || 0), 255) + 1;
    id.setAttribute('id', nextId);
    id.setAttributeNS(relNamespace, 'r:id', link);
    list.append(id);
    doc.change(path);
    const result = editor(slidePath);
    slides.push(result);
    return result;
  }

  const writable = root.namespaceURI === presentation;
  return { kind: 'slides', slides, writable, appendSlide, write: doc.write };
}
