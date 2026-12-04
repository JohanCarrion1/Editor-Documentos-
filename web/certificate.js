import forge from 'node-forge';
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';

const placeholderSize = 24576;
const encoder = new TextEncoder();
const decoder = new TextDecoder('latin1');
const hex = PDFHexString.of;

function readCertificate(bytes, password) {
  let p12;
  try {
    const der = forge.asn1.fromDer(forge.util.binary.raw.encode(bytes));
    p12 = forge.pkcs12.pkcs12FromAsn1(der, false, password);
  } catch {
    throw new Error('No se pudo abrir el certificado. Revisa el archivo PKCS#12 y su contraseña.');
  }
  const getBags = oid => p12.getBags({ bagType: oid })[oid] || [];
  const keys = [...getBags(forge.pki.oids.pkcs8ShroudedKeyBag), ...getBags(forge.pki.oids.keyBag)];
  const certificates = getBags(forge.pki.oids.certBag).map(bag => bag.cert).filter(Boolean);
  for (const { key } of keys) {
    if (!key?.n || !key?.e) continue;
    const certificate = certificates.find(({ publicKey }) => publicKey.n?.equals(key.n) && publicKey.e?.equals(key.e));
    if (!certificate) continue;
    const now = new Date();
    if (now < certificate.validity.notBefore || now > certificate.validity.notAfter) {
      throw new Error('El certificado está fuera de su periodo de vigencia.');
    }
    return { key, certificate, certificates };
  }
  throw new Error('El archivo debe contener un certificado RSA con su clave privada.');
}

async function signaturePdf(bytes, pageIndex, marker) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(pageIndex);
  const form = doc.getForm();
  if (form.getFields().some(field => field.acroField.dict.get(PDFName.of('FT'))?.toString() === '/Sig')) {
    throw new Error('El PDF contiene un campo de firma existente. Se requiere un archivo sin firmas previas.');
  }
  const date = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const signature = doc.context.register(doc.context.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: 'adbe.pkcs7.detached',
    ByteRange: [0, marker, marker, marker],
    Contents: hex('0'.repeat(placeholderSize * 2)),
    M: PDFHexString.fromText('D:' + date + 'Z'),
  }));
  const widget = doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [0, 0, 0, 0],
    T: PDFHexString.fromText('Firma digital'), F: 4, V: signature, P: page.ref,
  }));
  page.node.addAnnot(widget);
  form.acroForm.addField(widget);
  form.acroForm.dict.set(PDFName.of('SigFlags'), doc.context.obj(3));
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

function fillByteRange(bytes, marker) {
  // Decode only to locate ASCII delimiters. Latin-1 preserves every byte offset.
  const text = decoder.decode(bytes);
  const reserved = '[ 0 /' + marker + ' /' + marker + ' /' + marker + ' ]';
  const rangeAt = text.indexOf(reserved);
  const contents = '/Contents <' + '0'.repeat(placeholderSize * 2) + '>';
  const contentsAt = text.indexOf(contents, rangeAt + reserved.length);
  if (rangeAt < 0 || contentsAt < 0) throw new Error('No se pudo reservar espacio para la firma.');
  const start = contentsAt + '/Contents '.length;
  const end = start + contents.length - '/Contents '.length;
  const range = '[0 ' + start + ' ' + end + ' ' + (bytes.length - end) + ']';
  if (range.length > reserved.length) throw new Error('El PDF es demasiado grande para firmarlo.');
  bytes.set(encoder.encode(range.padEnd(reserved.length, ' ')), rangeAt);
  const signed = new Uint8Array(bytes.length - (end - start));
  signed.set(bytes.subarray(0, start));
  signed.set(bytes.subarray(end), start);
  return { signed, start };
}

export async function signCertificate(pdf, pageIndex, certificateBytes, password) {
  const { key, certificate, certificates } = readCertificate(certificateBytes, password);
  const marker = 'Firma' + crypto.randomUUID().replaceAll('-', '');
  const bytes = await signaturePdf(pdf, pageIndex, marker);
  const { signed, start } = fillByteRange(bytes, marker);
  const cms = forge.pkcs7.createSignedData();
  cms.content = forge.util.createBuffer(forge.util.binary.raw.encode(signed));
  for (const item of certificates) cms.addCertificate(item);
  cms.addSigner({
    key, certificate, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  cms.sign({ detached: true });
  const der = forge.asn1.toDer(cms.toAsn1()).toHex();
  if (der.length > placeholderSize * 2) throw new Error('La cadena del certificado supera el tamaño admitido.');
  bytes.set(encoder.encode(der.toUpperCase()), start + 1);
  return bytes;
}
