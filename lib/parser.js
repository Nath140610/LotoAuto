// Lecture des cartons de loto à partir du texte positionné d'une page (PDF ou OCR)
/* Colonne d'un numéro dans une grille de loto : 1-9 | 10-19 | ... | 80-90 */
const COL = n => n >= 90 ? 8 : (n < 10 ? 0 : Math.floor(n / 10));
/* N° de série d'un carton, ex. "33-0078" */
const LABEL_RE = /^\s*(?:[A-Z]{1,3}\s?)?\d{1,4}\s?[-–\/]\s?\d{2,6}\s*$|^\s*(?:N°|No|#)\s*\d{1,6}\s*$/i;

/* Découpe des chiffres collés ("2035" -> [20,35]) en numéros 1-90 croissants par colonne */
function splitDigits(s) {
  const memo = new Map();
  function best(i, last) {
    if (i === s.length) return { cost: 0, parts: [] };
    const key = i * 20 + last + 1;
    if (memo.has(key)) return memo.get(key);
    let res = null;
    for (const L of [2, 1]) {
      if (i + L > s.length) continue;
      const p = s.slice(i, i + L);
      if (p[0] === '0') continue;
      const n = +p;
      if (n < 1 || n > 90) continue;
      const c = COL(n);
      const sub = best(i + L, c);
      if (!sub) continue;
      const cost = sub.cost + 1 + (c <= last ? 100 : 0);
      if (!res || cost < res.cost) res = { cost, parts: [n, ...sub.parts] };
    }
    memo.set(key, res);
    return res;
  }
  const r = best(0, -1);
  return r ? r.parts : null;
}

const median = a => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };

/* raw : [{str, x0, x1, y (centre, vers le bas), h}] -> lignes de texte de même taille */
function groupLines(raw) {
  raw = [...raw].sort((a, b) => a.y - b.y);
  const lines = [];
  for (const t of raw) {
    let L = null;
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 8; i--) {
      const l = lines[i], lo = Math.min(l.h, t.h), hi = Math.max(l.h, t.h);
      if (hi / lo < 1.6 && Math.abs(t.y - l.y) < lo * 0.5) { L = l; break; }
    }
    if (L) { L.items.push(t); L.y += (t.y - L.y) / L.items.length; }
    else lines.push({ y: t.y, h: t.h, items: [t] });
  }
  return lines;
}

function lineNumbers(line) {
  const items = [...line.items].sort((a, b) => a.x0 - b.x0);
  const chars = [];
  let prevEnd = null;
  for (const it of items) {
    if (prevEnd !== null && it.x0 - prevEnd > it.h * 0.25) chars.push(null);
    const s = it.str, w = (it.x1 - it.x0) / Math.max(1, s.length);
    for (let i = 0; i < s.length; i++)
      chars.push(/\d/.test(s[i]) ? { c: s[i], x0: it.x0 + i * w, x1: it.x0 + (i + 1) * w } : null);
    prevEnd = it.x1;
  }
  chars.push(null);
  const nums = [];
  let run = [];
  for (const ch of chars) {
    if (ch) { run.push(ch); continue; }
    if (run.length) {
      const parts = splitDigits(run.map(r => r.c).join(''));
      if (parts) {
        let k = 0;
        for (const n of parts) {
          const len = String(n).length, a = run[k], b = run[k + len - 1];
          nums.push({ n, x: (a.x0 + b.x1) / 2, w: b.x1 - a.x0 });
          k += len;
        }
      }
      run = [];
    }
  }
  return nums;
}

/* Une page -> cartons {rows, pts:[{n,x,y,w,h}], box:[x0,y0,x1,y1], name} en coordonnées de page */
function pageCards(raw) {
  const labels = raw.filter(t => LABEL_RE.test(t.str));
  raw = raw.filter(t => !LABEL_RE.test(t.str));
  const lines = groupLines(raw)
    .map(l => ({ y: l.y, h: l.h, nums: lineNumbers(l) }))
    .filter(l => l.nums.length >= 3);
  if (!lines.length) return [];

  // Un nouveau carton commence quand la colonne cesse de croître
  const segs = [];
  for (const l of lines) {
    let cur = [];
    const push = () => { if (cur.length >= 2) segs.push({ pts: cur.map(t => ({ ...t, y: l.y, h: l.h })), y: l.y, h: l.h }); cur = []; };
    for (const t of l.nums) {
      if (cur.length && COL(t.n) <= COL(cur[cur.length - 1].n)) push();
      cur.push(t);
    }
    push();
  }
  if (!segs.length) return [];

  const ratios = [];
  for (const s of segs) for (let i = 1; i < s.pts.length; i++) {
    const dc = COL(s.pts[i].n) - COL(s.pts[i - 1].n);
    if (dc > 0) ratios.push((s.pts[i].x - s.pts[i - 1].x) / dc);
  }
  const cellW = median(ratios) || 20;
  for (const s of segs) s.left = s.pts[0].x - COL(s.pts[0].n) * cellW;

  const byLeft = [...segs].sort((a, b) => a.left - b.left);
  const colsOfCards = [];
  for (const s of byLeft) {
    const C = colsOfCards[colsOfCards.length - 1];
    if (C && s.left - C.last < cellW * 4) { C.segs.push(s); C.last = s.left; }
    else colsOfCards.push({ segs: [s], last: s.left });
  }

  const cards = [];
  for (const C of colsOfCards) {
    const ss = C.segs.sort((a, b) => a.y - b.y);
    const gaps = [];
    for (let i = 1; i < ss.length; i++) gaps.push(ss[i].y - ss[i - 1].y);
    const sorted = [...gaps].sort((a, b) => a - b);
    const g = sorted[Math.floor((sorted.length - 1) / 3)] || 0, G = sorted[sorted.length - 1] || 0;
    const cut = G > g * 1.15 ? (g + G) / 2 : Infinity;
    const groups = [[ss[0]]];
    for (let i = 1; i < ss.length; i++) {
      if (gaps[i - 1] > cut) groups.push([]);
      groups[groups.length - 1].push(ss[i]);
    }
    for (const grp of groups) for (let i = 0; i < grp.length; i += 3) {
      const part = grp.slice(i, i + 3);
      if (part.length < 2) continue;
      const h = median(part.map(s => s.h)), left = Math.min(...part.map(s => s.left));
      cards.push({
        rows: part.map(s => s.pts.map(p => p.n)),
        pts: part.flatMap(s => s.pts),
        y: part[0].y, h, left,
        box: [left - cellW * 0.6, part[0].y - h * 0.6, left + cellW * 8.6, part[part.length - 1].y + h * 0.6]
      });
    }
  }

  const dist = (b, x, y) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));
  for (const t of labels) {
    const cx = (t.x0 + t.x1) / 2;
    let best = null, bd = Infinity;
    for (const c of cards) { const d = dist(c.box, cx, t.y); if (d < bd) { bd = d; best = c; } }
    if (best && bd < best.h * 2 && (!best.labelD || bd < best.labelD)) {
      best.labelD = bd; best.name = t.str.trim(); best.labelBox = [t.x0, t.y - t.h * 0.55, t.x1, t.y + t.h * 0.55];
    }
  }
  for (const c of cards) {
    if (c.labelBox) c.box = [Math.min(c.box[0], c.labelBox[0]), Math.min(c.box[1], c.labelBox[1]), Math.max(c.box[2], c.labelBox[2]), Math.max(c.box[3], c.labelBox[3])];
    const p = cellW * 0.2;
    c.box = [c.box[0] - p, c.box[1] - (c.labelBox ? 0 : p), c.box[2] + p, c.box[3] + p];
    delete c.labelD; delete c.labelBox;
  }

  cards.sort((a, b) => a.y - b.y);
  const bands = [];
  for (const c of cards) {
    const B = bands[bands.length - 1];
    if (B && c.y - B[0].y < c.h * 1.5) B.push(c); else bands.push([c]);
  }
  return bands.flatMap(b => b.sort((a, b2) => a.left - b2.left));
}

module.exports = { COL, LABEL_RE, splitDigits, groupLines, lineNumbers, pageCards };
