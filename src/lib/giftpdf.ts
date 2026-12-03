// PDF della card regalo, generato nel browser (pdf-lib): A4 orizzontale da piegare a metà.
// Metà destra = copertina blu notte; metà sinistra = interno crema con messaggio, codice e QR.
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import qrcode from 'qrcode-generator';

export interface CardData { code: string; tierName: string; people: number; recipient: string; from: string; message: string; expires: string; url: string; lang: 'en' | 'it' }

const INK = rgb(11 / 255, 10 / 255, 31 / 255), CREAM = rgb(243 / 255, 239 / 255, 230 / 255), LILAC = rgb(185 / 255, 182 / 255, 224 / 255), GREY = rgb(0.38, 0.37, 0.47);
const W = 841.89, H = 595.28, HALF = W / 2;

/** Solo i caratteri che il font ha: prova senza accento, altrimenti salta (emoji, alfabeti non latini). */
function safe(font: PDFFont, text: string) {
  const set = new Set(font.getCharacterSet());
  let out = '';
  for (const ch of text) {
    if (set.has(ch.codePointAt(0)!)) { out += ch; continue; }
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base && [...base].every((c) => set.has(c.codePointAt(0)!))) out += base;
  }
  return out.replace(/\s+/g, ' ').trim();
}
function wrap(font: PDFFont, text: string, size: number, max: number) {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let line = '';
    for (const word of safe(font, para).split(' ')) {
      const t = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(t, size) <= max || !line) line = t; else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}
function center(page: PDFPage, text: string, font: PDFFont, size: number, cx: number, y: number, color = INK, spacing = 0) {
  const s = safe(font, text);
  const w = font.widthOfTextAtSize(s, size) + spacing * Math.max(0, s.length - 1);
  page.drawText(s, { x: cx - w / 2, y, size, font, color, characterSpacing: spacing });
}
async function logoPng(): Promise<Uint8Array | null> {
  try {
    const img = new Image(); img.src = '/assets/koccio_light.svg'; await img.decode();
    const c = document.createElement('canvas'); c.width = 600; c.height = Math.round(600 * (img.naturalHeight || 35) / (img.naturalWidth || 52));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    return b ? new Uint8Array(await b.arrayBuffer()) : null;
  } catch { return null; }
}

export async function buildGiftPdf(d: CardData): Promise<Uint8Array> {
  const it = d.lang === 'it';
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(it ? 'Regalo Koccio' : 'Koccio gift'); doc.setAuthor('Koccio Valletta');
  const load = async (f: string) => doc.embedFont(await (await fetch(`/assets/fonts/pdf/${f}.woff`)).arrayBuffer(), { subset: true });
  const [serif, italic, sans, sansM] = await Promise.all([load('cg400'), load('cg400i'), load('hg400'), load('hg500')]);
  const page = doc.addPage([W, H]);

  // ---- copertina (metà destra)
  page.drawRectangle({ x: HALF, y: 0, width: HALF, height: H, color: INK });
  const cx = HALF + HALF / 2;
  const png = await logoPng();
  if (png) { const im = await doc.embedPng(png); const lw = 120, lh = lw * im.height / im.width; page.drawImage(im, { x: cx - lw / 2, y: H - 110 - lh, width: lw, height: lh }); }
  else center(page, 'Koccio', serif, 44, cx, H - 170, CREAM);
  center(page, it ? 'Una degustazione di vini,' : 'A wine tasting,', serif, 30, cx, 300, CREAM);
  if (d.recipient) {
    const who = `${it ? 'per' : 'for'} ${d.recipient}`; let size = 30;
    while (size > 16 && italic.widthOfTextAtSize(safe(italic, who), size) > HALF - 80) size -= 1;
    center(page, who, italic, size, cx, 262, LILAC);
  } else {
    center(page, it ? 'per' : 'for', italic, 30, cx - 110, 262, LILAC);
    page.drawLine({ start: { x: cx - 80, y: 260 }, end: { x: cx + 130, y: 260 }, thickness: 0.6, color: LILAC });
  }
  const guests = it ? (d.people === 1 ? 'per una persona' : 'per due persone') : (d.people === 1 ? 'for one guest' : 'for two guests');
  center(page, `${d.tierName} · ${guests}`.toUpperCase(), sansM, 9.5, cx, 208, CREAM, 1.6);
  center(page, 'KOCCIO · TRIQ SANTA LUCIJA 190 · VALLETTA', sans, 8, cx, 56, LILAC, 1.4);

  // ---- interno (metà sinistra)
  page.drawRectangle({ x: 0, y: 0, width: HALF, height: H, color: CREAM });
  const lx = HALF / 2, max = HALF - 110; let y = H - 86;
  if (d.message) {
    let size = 17; let lines = wrap(italic, d.message, size, max);
    while (lines.length > 8 && size > 11) { size -= 1; lines = wrap(italic, d.message, size, max); }
    for (const l of lines.slice(0, 11)) { center(page, l, italic, size, lx, y, INK); y -= size * 1.42; }
    y -= 4;
  } else if (!d.recipient) { // card fisica: righe per scrivere a mano
    for (let i = 0; i < 3; i++) { page.drawLine({ start: { x: 60, y }, end: { x: HALF - 60, y }, thickness: 0.5, color: GREY }); y -= 30; }
  }
  if (d.from) { center(page, `${it ? 'Da parte di' : 'From'} ${d.from}`, sans, 11, lx, y, GREY); y -= 30; }
  else if (!d.recipient) { page.drawText(it ? 'Da parte di' : 'From', { x: 60, y, size: 11, font: sans, color: GREY }); page.drawLine({ start: { x: 125, y: y - 1 }, end: { x: HALF - 60, y: y - 1 }, thickness: 0.5, color: GREY }); y -= 30; }

  // codice + QR, ancorati in basso
  const qr = qrcode(0, 'M'); qr.addData(d.url); qr.make();
  const n = qr.getModuleCount(), qs = 104, cell = qs / n, qx = lx - qs / 2, qy = 150;
  page.drawLine({ start: { x: 60, y: qy + qs + 78 }, end: { x: HALF - 60, y: qy + qs + 78 }, thickness: 0.5, color: rgb(0.78, 0.76, 0.72) });
  center(page, it ? 'IL TUO CODICE' : 'YOUR CODE', sansM, 8, lx, qy + qs + 56, GREY, 1.6);
  center(page, d.code, sansM, 24, lx, qy + qs + 26, INK, 2);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) page.drawRectangle({ x: qx + c * cell, y: qy + qs - (r + 1) * cell, width: cell + 0.2, height: cell + 0.2, color: INK });
  let fy = qy - 22;
  const foot = (t: string, f = sans, size = 9, col = GREY) => { center(page, t, f, size, lx, fy, col); fy -= size * 1.6; };
  foot(it ? 'Inquadra il QR o vai su kocciovalletta.com/it/degustazione-vini e inserisci il codice' : 'Scan the QR or go to kocciovalletta.com/wine-tasting and enter the code', sans, 8.5, INK);
  if (d.expires) foot(`${it ? 'Valido fino al' : 'Valid until'} ${d.expires} · ${it ? 'si usa una volta sola' : 'single use'}`);
  else foot(it ? 'Valido 6 mesi dalla consegna · si usa una volta sola' : 'Valid for 6 months from the day you receive it · single use');
  foot(it ? 'Lunedì–venerdì, alle 12:00 o alle 18:00 · Triq Santa Lucija 190, Valletta' : 'Monday to Friday, at 12:00 or 18:00 · Triq Santa Lucija 190, Valletta');
  foot(it ? '18+ · bevi responsabilmente · condizioni: kocciovalletta.com/it/condizioni-regalo' : '18+ · please drink responsibly · terms: kocciovalletta.com/gift-terms', sans, 7.5);
  // segni di piega
  for (const yy of [0, H - 8]) page.drawLine({ start: { x: HALF, y: yy }, end: { x: HALF, y: yy + 8 }, thickness: 0.4, color: rgb(0.6, 0.6, 0.6) });
  return doc.save();
}
