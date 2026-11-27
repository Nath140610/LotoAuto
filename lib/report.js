// PDF de la partie en cours, récap de fin de soirée, lien de reprise
const zlib = require('zlib');
const { jsPDF } = require('jspdf');

const COL = n => n >= 90 ? 8 : (n < 10 ? 0 : Math.floor(n / 10));
const LEVELS = ['', 'QUINE', 'DOUBLE QUINE', 'CARTON PLEIN'];

function status(card, D, target) {
  const rows = card.rows.map(r => ({ total: r.length, marked: r.filter(n => D.has(n)).length }));
  const lines = rows.filter(r => r.total && r.marked === r.total).length;
  const rem = rows.map(r => r.total - r.marked).sort((a, b) => a - b);
  return { rows, lines, need: rem.slice(0, target).reduce((a, b) => a + b, 0) };
}

/* Rejoue le tirage : à quel numéro chaque carton a fait quine / double / carton plein */
function replay(cards, drawn) {
  const D = new Set(), lv = new Map(), events = [];
  drawn.forEach((n, i) => {
    D.add(n);
    for (const c of cards) {
      const lines = status(c, D, 1).lines, prev = lv.get(c.id) || 0;
      for (let l = prev + 1; l <= lines; l++) events.push({ name: c.name, level: l, at: i + 1, n });
      if (lines > prev) lv.set(c.id, lines);
    }
  });
  return events;
}

/* Lien qui remet la partie exactement où elle en était */
function restoreLink(base, { drawn, target, cards, at }) {
  const payload = { v: 1, at: at || Date.now(), t: target, d: drawn, c: cards.map(c => [c.id, c.name, c.rows]) };
  const enc = zlib.deflateRawSync(Buffer.from(JSON.stringify(payload)), { level: 9 }).toString('base64url');
  return `${base}/#partie=${enc}`;
}

const frDate = ms => new Date(ms).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'full', timeStyle: 'short' });

function drawCards(doc, cards, D, target, y) {
  const CW = 10, CH = 7;
  cards.forEach((c, i) => {
    const col = i % 2;
    if (col === 0 && y + 30 > 287) { doc.addPage(); y = 16; }
    const x = 12 + col * 96, s = status(c, D, target);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0);
    doc.text(String(c.name), x, y + 3.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    if (s.need === 0) doc.setTextColor(36, 138, 61); else doc.setTextColor(110);
    doc.text(s.need === 0 ? LEVELS[s.lines] || 'GAGNANT' : (s.lines ? LEVELS[s.lines] + ' · ' : '') + 'manque ' + s.need, x + 90, y + 3.5, { align: 'right' });
    doc.setFontSize(10); doc.setDrawColor(200);
    for (let r = 0; r < 3; r++) {
      const row = c.rows[r] || [], full = s.rows[r] && s.rows[r].total && s.rows[r].marked === s.rows[r].total;
      for (let k = 0; k < 9; k++) {
        const ns = row.filter(n => COL(n) === k), hit = ns.length && ns.every(n => D.has(n));
        const cx = x + k * CW, cy = y + 5 + r * CH;
        if (hit) { if (full) doc.setFillColor(52, 199, 89); else doc.setFillColor(255, 204, 0); doc.rect(cx, cy, CW, CH, 'FD'); }
        else doc.rect(cx, cy, CW, CH);
        if (ns.length) { doc.setTextColor(hit && full ? 255 : 0); doc.text(ns.join('/'), cx + CW / 2, cy + CH / 2 + 1.3, { align: 'center' }); }
      }
    }
    if (col === 1 || i === cards.length - 1) y += 31;
  });
  return y;
}

function gamePdf({ drawn, target, cards, at }, link) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const D = new Set(drawn);
  const winners = cards.filter(c => status(c, D, target).need === 0);
  let y = 16;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('Loto Auto - partie en cours', 12, y);
  y += 7; doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110);
  doc.text(`${frDate(at || Date.now())}  ·  ${LEVELS[target]}  ·  ${drawn.length} numéros tirés  ·  ${cards.length} cartons`, 12, y);
  if (link) { y += 6; doc.setTextColor(0, 113, 227); doc.textWithLink('> Reprendre cette partie (cliquer ici)', 12, y, { url: link }); }
  doc.setTextColor(0);
  y += 9; doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Numéros tirés (ordre de sortie)', 12, y);
  y += 5; doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  const lines = doc.splitTextToSize(drawn.join('   ') || '-', 186); doc.text(lines, 12, y); y += lines.length * 4.6 + 4;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text(winners.length ? `Gagnant${winners.length > 1 ? 's' : ''} : ${winners.map(c => c.name).join(', ')}` : 'Aucun gagnant pour le moment', 12, y);
  drawCards(doc, cards, D, target, y + 8);
  return Buffer.from(doc.output('arraybuffer'));
}

function recapStats(games) {
  const freq = new Map(), byCard = new Map();
  let total = 0;
  const parts = games.map(g => {
    total += g.drawn.length;
    g.drawn.forEach(n => freq.set(n, (freq.get(n) || 0) + 1));
    const ev = replay(g.cards, g.drawn);
    ev.forEach(e => byCard.set(e.name, (byCard.get(e.name) || 0) + 1));
    return { ...g, events: ev };
  });
  const top = [...freq].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 10);
  const best = [...byCard].sort((a, b) => b[1] - a[1]).slice(0, 5);
  return { parts, total, top, best };
}

function recapPdf(games) {
  const { parts, total, top, best } = recapStats(games);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  let y = 18;
  const need = h => { if (y + h > 285) { doc.addPage(); y = 16; } };
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.text('Récap de la soirée', 12, y);
  y += 7; doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110);
  doc.text(`${frDate(games[0]?.at || Date.now())}  ·  ${games.length} partie${games.length > 1 ? 's' : ''}  ·  ${total} numéros tirés`, 12, y);
  doc.setTextColor(0); y += 10;
  parts.forEach((g, i) => {
    need(24);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
    doc.text(`Partie ${i + 1} - ${LEVELS[g.target]} - ${g.drawn.length} numéros`, 12, y); y += 6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    const wins = g.events.filter(e => e.level <= g.target);
    if (!wins.length) { doc.text('Aucun gain sur vos cartons', 16, y); y += 5; }
    wins.forEach(e => { need(6); doc.text(`- ${e.name} : ${LEVELS[e.level]} au ${e.at}e numéro (le ${e.n})`, 16, y); y += 5; });
    doc.setTextColor(110); doc.setFontSize(9);
    const l = doc.splitTextToSize('Tirage : ' + (g.drawn.join(' ') || '-'), 180);
    need(l.length * 4 + 4); doc.text(l, 16, y); y += l.length * 4 + 6; doc.setTextColor(0);
  });
  need(30);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text('Statistiques', 12, y); y += 6;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  doc.text('Numéros les plus sortis : ' + (top.map(([n, k]) => `${n} (${k}x)`).join(', ') || '-'), 16, y); y += 5;
  doc.text('Cartons les plus chanceux : ' + (best.map(([n, k]) => `${n} (${k} gain${k > 1 ? 's' : ''})`).join(', ') || '-'), 16, y);
  return Buffer.from(doc.output('arraybuffer'));
}

module.exports = { gamePdf, recapPdf, recapStats, restoreLink, status, replay, LEVELS };
