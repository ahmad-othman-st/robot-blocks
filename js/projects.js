// The project library (like the SPIKE app's "My projects"): every project is kept in the browser (IndexedDB),
// so it is there next time, also offline. A project:
//   { id, name, type: 'blocks', created, modified, workspace (Blockly JSON), thumb (SVG text or null) }
// Files (.json) are only for moving a project to another computer.

const DB_NAME = 'robot-blocks';
const STORE = 'projects';

// ---------- backends ----------
function idbBackend() {
  let dbp = null;
  const db = () => {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  };
  const run = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  return {
    all: () => run('readonly', (s) => s.getAll()),
    get: (id) => run('readonly', (s) => s.get(id)),
    put: (p) => run('readwrite', (s) => s.put(p)),
    del: (id) => run('readwrite', (s) => s.delete(id)),
  };
}

export function memoryBackend() {
  const m = new Map();
  const copy = (x) => (x ? structuredClone(x) : x);
  return {
    all: async () => [...m.values()].map(copy),
    get: async (id) => copy(m.get(id)),
    put: async (p) => { m.set(p.id, copy(p)); },
    del: async (id) => { m.delete(id); },
  };
}

// ---------- the library ----------
export class ProjectStore {
  constructor(backend) {
    this.b = backend || (typeof indexedDB !== 'undefined' ? idbBackend() : memoryBackend());
  }

  // newest first, like SPIKE
  async list() {
    const all = await this.b.all();
    return all.sort((a, b) => b.modified - a.modified);
  }
  get(id) { return this.b.get(id); }
  async save(p) { await this.b.put(p); return p; }
  remove(id) { return this.b.del(id); }

  async create({ name, type = 'blocks', workspace = null, thumb = null }) {
    const now = Date.now();
    const p = { id: newId(), name: await this.uniqueName(name), type, created: now, modified: now, workspace, thumb };
    return this.save(p);
  }

  async duplicate(id, suffix) {
    const p = await this.get(id);
    if (!p) return null;
    return this.create({ name: `${p.name} ${suffix}`, type: p.type, workspace: p.workspace, thumb: p.thumb });
  }

  async rename(id, name) {
    const p = await this.get(id);
    if (!p) return null;
    p.name = name;
    p.modified = Date.now();
    return this.save(p);
  }

  // "My program", "My program 2", ...
  async uniqueName(name) {
    const base = (name || '').trim() || 'Project';
    const taken = new Set((await this.b.all()).map((p) => p.name));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
  }
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
