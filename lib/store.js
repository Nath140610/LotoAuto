// Stockage durable de la planche partagée.
// - Sur Render : dans un dépôt GitHub PRIVÉ (variables GITHUB_TOKEN + DATA_REPO), car le disque gratuit de Render s'efface.
// - En local : dans le dossier ./data
const fs = require('fs/promises');
const path = require('path');

class DiskStore {
  constructor(dir) { this.dir = dir; this.kind = 'disk'; }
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
      if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub ${r.status} ${await r.text()}`);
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
    if (!r.ok && r.status !== 404) throw new Error(`GitHub ${r.status} ${await r.text()}`);
  }
}

const { GITHUB_TOKEN, DATA_REPO, DATA_BRANCH } = process.env;
module.exports = GITHUB_TOKEN && DATA_REPO
  ? new GitHubStore(GITHUB_TOKEN, DATA_REPO, DATA_BRANCH || 'main')
  : new DiskStore(path.join(__dirname, '..', 'data'));
