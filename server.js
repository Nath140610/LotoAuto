// Loto Auto — serveur (Render) : lit les PDF, garde la planche partagée, envoie sur Discord
const express = require('express');
const path = require('path');
const store = require('./lib/store');
const { readUpload } = require('./lib/reader');
const { gamePdf, recapPdf, recapStats, restoreLink, status, LEVELS } = require('./lib/report');

const PORT = process.env.PORT || 3000;
const WEBHOOK = (process.env.DISCORD_WEBHOOK || '').trim();
const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

/* ---------- Planche partagée (tous les appareils) ---------- */
let planche = { version: 0, updatedAt: 0, cards: [], pages: [] };
const pageCache = new Map();   // id -> JPEG
const tmpPages = new Map();    // pages lues mais pas encore validées : id -> {buf, w, h, at}
let queue = Promise.resolve(); // les écritures passent une par une
const serial = fn => (queue = queue.then(fn, fn));

async function persist() {
  planche.version++; planche.updatedAt = Date.now();
  await store.put('state.json', Buffer.from(JSON.stringify(planche)));
}
async function prunePages() {
  const used = new Set(planche.cards.map(c => c.page).filter(Boolean));
  for (const p of planche.pages.filter(p => !used.has(p.id))) {
    await store.del(`pages/${p.id}.jpg`).catch(e => console.error('suppression page', e.message));
    pageCache.delete(p.id);
  }
  planche.pages = planche.pages.filter(p => used.has(p.id));
}
const cleanCard = c => ({
  id: String(c.id || Math.random().toString(36).slice(2, 10)).slice(0, 20),
  name: String(c.name || 'Carton').slice(0, 40),
  rows: (Array.isArray(c.rows) ? c.rows : []).slice(0, 3).map(r => (Array.isArray(r) ? r : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 99).slice(0, 9)),
  ...(c.page ? { page: String(c.page), box: (c.box || []).map(Number).slice(0, 4), pts: (c.pts || []).slice(0, 30).map(p => ({ n: +p.n, x: +p.x, y: +p.y, w: +p.w, h: +p.h })) } : {})
});
let storageError = null;
const publicPlanche = () => ({ ...planche, storage: store.kind, storageError, discord: !!WEBHOOK });

app.get('/api/planche', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(publicPlanche()); });
app.get('/api/diag', async (req, res) => {
  try { const d = await store.diag(); storageError = d.probleme || null; res.set('Cache-Control', 'no-store'); res.json(d); }
  catch (e) { res.status(500).json({ erreur: e.message }); }
});

let reading = Promise.resolve();
app.post('/api/read', express.raw({ type: () => true, limit: '40mb' }), (req, res) => {
  reading = reading.then(async () => {
    try {
      if (!req.body?.length) throw new Error('Fichier vide');
      const out = await readUpload(req.body, req.headers['content-type']);
      for (const p of out.pages) tmpPages.set(p.id, { buf: p.jpeg, w: p.w, h: p.h, at: Date.now() });
      res.json({ cards: out.cards, pages: out.pages.map(({ id, w, h }) => ({ id, w, h })), ocr: out.ocr });
    } catch (e) {
      console.error('lecture', e);
      res.status(400).json({ error: 'Lecture impossible : ' + e.message });
    }
  });
});
setInterval(() => { const lim = Date.now() - 3600e3; for (const [k, v] of tmpPages) if (v.at < lim) tmpPages.delete(k); }, 600e3).unref();

app.get('/api/tmp/:id.jpg', (req, res) => {
  const t = tmpPages.get(req.params.id);
  if (!t) return res.sendStatus(404);
  res.type('jpg').send(t.buf);
});
app.get('/api/pages/:id.jpg', async (req, res) => {
  const id = req.params.id.replace(/[^a-z0-9]/gi, '');
  let buf = pageCache.get(id) || tmpPages.get(id)?.buf;
  if (!buf) { buf = await store.get(`pages/${id}.jpg`).catch(() => null); if (buf) pageCache.set(id, buf); }
  if (!buf) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type('jpg').send(buf);
});

// Valide l'import : garde les cartons choisis + leurs pages, pour tout le monde
app.post('/api/planche', express.json({ limit: '5mb' }), (req, res) => serial(async () => {
  try {
    const cards = (req.body.cards || []).map(cleanCard);
    if (req.body.mode !== 'append') planche.cards = [];
    const known = new Set(planche.pages.map(p => p.id));
    for (const id of new Set(cards.map(c => c.page).filter(Boolean))) {
      if (known.has(id)) continue;
      const t = tmpPages.get(id);
      if (!t) { cards.filter(c => c.page === id).forEach(c => { delete c.page; delete c.box; delete c.pts; }); continue; }
      await store.put(`pages/${id}.jpg`, t.buf);
      pageCache.set(id, t.buf);
      planche.pages.push({ id, w: t.w, h: t.h });
    }
    planche.cards.push(...cards);
    await prunePages(); await persist();
    res.json(publicPlanche());
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
}));

// Modifie la liste des cartons (correction, suppression d'un carton…)
app.put('/api/cards', express.json({ limit: '5mb' }), (req, res) => serial(async () => {
  try {
    const known = new Set(planche.pages.map(p => p.id));
    planche.cards = (req.body.cards || []).map(cleanCard).map(c => { if (c.page && !known.has(c.page)) { delete c.page; delete c.box; delete c.pts; } return c; });
    await prunePages(); await persist();
    res.json(publicPlanche());
  } catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
}));

// Retire la planche de tous les appareils
app.delete('/api/planche', (req, res) => serial(async () => {
  try { planche.cards = []; await prunePages(); await persist(); res.json(publicPlanche()); }
  catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
}));

/* ---------- Discord ---------- */
const baseUrl = req => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const lastPost = new Map();
function tooSoon(req, ms) {
  const k = req.ip, t = Date.now();
  if (t - (lastPost.get(k) || 0) < ms) return true;
  lastPost.set(k, t); return false;
}
async function postDiscord(embed, file, name) {
  const fd = new FormData();
  fd.append('payload_json', JSON.stringify({ username: 'Loto Auto', embeds: [embed] }));
  fd.append('files[0]', new Blob([file], { type: 'application/pdf' }), name);
  const r = await fetch(WEBHOOK, { method: 'POST', body: fd });
  if (!r.ok) throw new Error(`Discord ${r.status} ${await r.text()}`);
}
const stamp = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }).slice(0, 16).replace(' ', '_').replace(':', 'h');
const cleanGame = g => ({
  at: +g.at || Date.now(), target: [1, 2, 3].includes(+g.target) ? +g.target : 1,
  drawn: (g.drawn || []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 99).slice(0, 100),
  cards: (g.cards || planche.cards).map(cleanCard).map(({ id, name, rows }) => ({ id, name, rows }))
});

app.post('/api/report', express.text({ type: () => true, limit: '2mb' }), async (req, res) => {
  try {
    if (!WEBHOOK) return res.status(503).json({ error: 'Discord non configuré sur le serveur' });
    if (tooSoon(req, 8000)) return res.status(429).json({ error: 'Trop rapproché' });
    const body = JSON.parse(req.body || '{}'), g = cleanGame(body);
    if (!g.drawn.length) return res.json({ ok: false });
    const link = restoreLink(baseUrl(req), g);
    const D = new Set(g.drawn), winners = g.cards.filter(c => status(c, D, g.target).need === 0);
    const why = { close: '(appli fermée)', newgame: '(fin de partie)', manual: '' }[body.reason] ?? '';
    let desc = `**${g.drawn.length}** numéros tirés · ${g.cards.length} cartons\n` +
      `Derniers : ${g.drawn.slice(-10).join(', ')}\n` +
      (winners.length ? `🏆 Gagnant${winners.length > 1 ? 's' : ''} : **${winners.map(c => c.name).join(', ')}**` : 'Pas encore de gagnant');
    desc += link.length < 3600 ? `\n\n**[▶️ Reprendre la partie](${link})**` : '\n\n(Trop de cartons pour le lien de reprise : voir le PDF)';
    await postDiscord({ title: `🎱 Partie de loto ${why} — ${LEVELS[g.target].toLowerCase()}`, description: desc, color: winners.length ? 0x34c759 : 0x0071e3, url: link.length < 2000 ? link : undefined },
      gamePdf(g, link), `loto-${stamp()}.pdf`);
    res.json({ ok: true });
  } catch (e) { console.error('report', e); res.status(500).json({ error: e.message }); }
});

app.post('/api/recap', express.json({ limit: '5mb' }), async (req, res) => {
  try {
    if (!WEBHOOK) return res.status(503).json({ error: 'Discord non configuré sur le serveur' });
    if (tooSoon(req, 5000)) return res.status(429).json({ error: 'Trop rapproché' });
    const games = (req.body.games || []).map(cleanGame).filter(g => g.drawn.length).slice(0, 40);
    if (!games.length) return res.status(400).json({ error: 'Aucune partie jouée' });
    const { parts, total, top } = recapStats(games);
    const lines = parts.map((g, i) => {
      const w = g.events.filter(e => e.level <= g.target);
      return `**Partie ${i + 1}** · ${LEVELS[g.target].toLowerCase()} · ${g.drawn.length} n°` + (w.length ? '\n' + w.map(e => `　🏆 ${e.name} : ${LEVELS[e.level].toLowerCase()} au ${e.at}e numéro`).join('\n') : '');
    });
    const desc = `${games.length} partie${games.length > 1 ? 's' : ''} · ${total} numéros tirés\n\n${lines.join('\n')}\n\nNuméros les plus sortis : ${top.slice(0, 5).map(([n, k]) => `${n} (${k}×)`).join(', ')}`;
    await postDiscord({ title: '🏁 Récap de la soirée', description: desc.slice(0, 4000), color: 0xaf52de }, recapPdf(games), `recap-loto-${stamp()}.pdf`);
    res.json({ ok: true });
  } catch (e) { console.error('recap', e); res.status(500).json({ error: e.message }); }
});

/* ---------- Appli ---------- */
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, p) => { if (/\.(html|js|webmanifest)$/.test(p)) res.set('Cache-Control', 'no-cache'); }
}));

(async () => {
  storageError = await store.check().catch(e => 'GitHub injoignable : ' + e.message);
  if (storageError) console.error('STOCKAGE :', storageError);
  try { const b = await store.get('state.json'); if (b) planche = { ...planche, ...JSON.parse(b) }; }
  catch (e) { console.error('Chargement de la planche impossible :', e.message); }
  app.listen(PORT, () => console.log(`Loto Auto sur http://localhost:${PORT} · stockage : ${store.kind} · Discord : ${WEBHOOK ? 'oui' : 'non'} · ${planche.cards.length} cartons`));
})();
