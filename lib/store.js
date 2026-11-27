// Stockage durable de la planche partagée.
// - Sur Render : dans un dépôt GitHub PRIVÉ (variables GITHUB_TOKEN + DATA_REPO), car le disque gratuit de Render s'efface.
// - En local : dans le dossier ./data
const fs = require('fs/promises');
const path = require('path');

class DiskStore {
  constructor(dir) { this.dir = dir; this.kind = 'disk'; }
  async check() { return null; }
  async diag() { return { stockage: 'dossier local (pas de GITHUB_TOKEN / DATA_REPO)' }; }
  file(p) { return path.join(this.dir, p); }
  async get(p) { try { return await fs.readFile(this.file(p)); } catch { return null; } }
  async put(p, buf) { await fs.mkdir(path.dirname(this.file(p)), { recursive: true }); await fs.writeFile(this.file(p), buf); }
  async del(p) { await fs.rm(this.file(p), { force: true }); }
}

class GitHubStore {
  constructor(token, repo, branch) { this.token = token; this.repo = repo; this.branch = branch; this.kind = 'github'; }
  url(p) { return `https://api.github.com/repos/${this.repo}/contents/${p.split('/').map(encodeURIComponent).join('/')}`; }
  headers(extra) {
    return { Authorization: `Bearer ${this.token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'lotoauto', ...extra };
  }
  // Vérifie au démarrage que le jeton peut bien écrire dans le dépôt
  async check() {
    const r = await fetch(`https://api.github.com/repos/${this.repo}`, { headers: this.headers({ Accept: 'application/vnd.github+json' }) });
    if (r.status === 401) return 'GITHUB_TOKEN invalide ou expiré : recréez un jeton.';
    if (r.status === 404) return `Le jeton n’a pas accès au dépôt « ${this.repo} » : vérifiez DATA_REPO et que ce dépôt est bien coché dans le jeton (Only select repositories).`;
    if (!r.ok) return `GitHub ${r.status}`;
    const j = await r.json();
    if (j.permissions && j.permissions.push === false) return 'Le jeton n’a pas le droit d’écrire : mettez « Contents » sur « Read and write ».';
    return null;
  }
  // Diagnostic sans révéler le jeton : quel compte, quels dépôts il voit
  async diag() {
    const h = this.headers({ Accept: 'application/vnd.github+json' });
    const out = { depot_utilise: this.repo, jeton: `${this.token.slice(0, 11)}… (${this.token.length} caractères)` };
    const u = await fetch('https://api.github.com/user', { headers: h });
    out.compte = u.ok ? (await u.json()).login : `erreur ${u.status} (jeton invalide ou expiré)`;
    const r = await fetch('https://api.github.com/user/repos?per_page=100', { headers: h });
    out.depots_visibles_par_le_jeton = r.ok ? (await r.json()).map(x => `${x.full_name} (écriture : ${x.permissions?.push ? 'oui' : 'non'})`) : `erreur ${r.status}`;
    out.probleme = await this.check();
    return out;
  }
  explain(status, text) {
    if (status === 404) return `Le jeton n’a pas accès au dépôt « ${this.repo} » (vérifiez DATA_REPO et le dépôt coché dans le jeton).`;
    if (status === 403) return 'Le jeton n’a pas le droit d’écrire : mettez « Contents » sur « Read and write ».';
    if (status === 401) return 'GITHUB_TOKEN invalide ou expiré.';
    return `GitHub ${status} ${text}`;
  }
  async sha(p) {
    const r = await fetch(this.url(p) + `?ref=${this.branch}`, { headers: this.headers({ Accept: 'application/vnd.github+json' }) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub ${r.status} ${await r.text()}`);
    return (await r.json()).sha;
  }
  async get(p) {
    const r = await fetch(this.url(p) + `?ref=${this.branch}`, { headers: this.headers({ Accept: 'application/vnd.github.raw+json' }) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub ${r.status} ${await r.text()}`);
    return Buffer.from(await r.arrayBuffer());
  }
  async put(p, buf) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const sha = await this.sha(p).catch(() => null);
      const r = await fetch(this.url(p), {
        method: 'PUT', headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ message: `maj ${p}`, content: buf.toString('base64'), branch: this.branch, ...(sha ? { sha } : {}) })
      });
      if (r.ok) return;
      if (r.status !== 409 && r.status !== 422) throw new Error(this.explain(r.status, await r.text()));
    }
    throw new Error('GitHub : écriture impossible (conflit)');
  }
  async del(p) {
    const sha = await this.sha(p);
    if (!sha) return;
    const r = await fetch(this.url(p), {
      method: 'DELETE', headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ message: `suppression ${p}`, sha, branch: this.branch })
    });
    if (!r.ok && r.status !== 404) throw new Error(this.explain(r.status, await r.text()));
  }
}

// .trim() : un espace ou un retour à la ligne collé par erreur dans Render casse tout
const clean = v => (v || '').trim().replace(/^["']|["']$/g, '').trim();
const GITHUB_TOKEN = clean(process.env.GITHUB_TOKEN);
const DATA_REPO = clean(process.env.DATA_REPO).replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
const DATA_BRANCH = clean(process.env.DATA_BRANCH);
module.exports = GITHUB_TOKEN && DATA_REPO
  ? new GitHubStore(GITHUB_TOKEN, DATA_REPO, DATA_BRANCH || 'main')
  : new DiskStore(path.join(__dirname, '..', 'data'));
