// Lecture d'une planche (PDF ou photo) côté serveur : texte -> cartons, pages -> images JPEG
const path = require('path');
const crypto = require('crypto');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { pageCards } = require('./parser');

const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'));
let pdfjsP = null;
const pdfjs = () => (pdfjsP ??= import('pdfjs-dist/legacy/build/pdf.mjs'));
const uid = () => crypto.randomBytes(5).toString('hex');

const SCALE = 2;      // résolution des images de page (2 = ~144 dpi)
const OCR_SCALE = 3;  // résolution utilisée pour la reconnaissance de chiffres

/* ---------- OCR (PDF scanné ou photo) : chargé seulement si nécessaire ---------- */
let ocrWorkerP = null;
async function ocr(canvas, k) {
  if (!ocrWorkerP) ocrWorkerP = (async () => {
    const { createWorker } = require('tesseract.js');
    const w = await createWorker('eng');
    await w.setParameters({ tessedit_char_whitelist: '0123456789-', tessedit_pageseg_mode: '11' });
    return w;
  })();
  const worker = await ocrWorkerP;
  const { data } = await worker.recognize(canvas.toBuffer('image/png'));
  return (data.words || []).filter(w => /\d/.test(w.text)).map(w => ({
    str: w.text, x0: w.bbox.x0 / k, x1: w.bbox.x1 / k,
    y: (w.bbox.y0 + w.bbox.y1) / 2 / k, h: Math.max(1, w.bbox.y1 - w.bbox.y0) * 1.3 / k
  }));
}

async function renderPage(page, scale) {
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas;
}

async function readPdf(buf) {
  const { getDocument } = await pdfjs();
  const pdf = await getDocument({
    data: new Uint8Array(buf),
    standardFontDataUrl: path.join(PDFJS_DIR, 'standard_fonts') + path.sep,
    cMapUrl: path.join(PDFJS_DIR, 'cmaps') + path.sep, cMapPacked: true,
    verbosity: 0
  }).promise;
  const out = { pages: [], cards: [], ocr: false };
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const raw = tc.items.filter(i => i.str && i.str.trim()).map(i => {
      const [, , c, d, e, f] = i.transform;
      const h = Math.hypot(c, d) || i.height || 10;
      const [vx, vy] = vp.convertToViewportPoint(e, f);
      return { str: i.str, x0: vx, x1: vx + i.width, y: vy - h * 0.35, h };
    });
    let cards = pageCards(raw);
    if (!cards.length) { out.ocr = true; cards = pageCards(await ocr(await renderPage(page, OCR_SCALE), OCR_SCALE)); }
    const img = await renderPage(page, SCALE);
    const id = uid();
    out.pages.push({ id, w: vp.width, h: vp.height, jpeg: img.toBuffer('image/jpeg', 85) });
    cards.forEach(c => out.cards.push({ ...c, page: id }));
    page.cleanup();
  }
  await pdf.destroy();
  return out;
}

async function readImage(buf) {
  const img = await loadImage(buf);
  const k = Math.max(1, 2400 / img.width);
  const big = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
  big.getContext('2d').drawImage(img, 0, 0, big.width, big.height);
  const small = createCanvas(img.width, img.height);
  small.getContext('2d').drawImage(img, 0, 0);
  const id = uid();
  const cards = pageCards(await ocr(big, k)).map(c => ({ ...c, page: id }));
  return { pages: [{ id, w: img.width, h: img.height, jpeg: small.toBuffer('image/jpeg', 85) }], cards, ocr: true };
}

async function readUpload(buf, type) {
  const isPdf = /pdf/.test(type || '') || buf.subarray(0, 5).toString() === '%PDF-';
  const out = isPdf ? await readPdf(buf) : await readImage(buf);
  if (out.cards.length && out.cards.every(c => c.name))
    out.cards.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
  out.cards.forEach(c => { c.id = uid(); delete c.y; delete c.left; });
  return out;
}

module.exports = { readUpload };
