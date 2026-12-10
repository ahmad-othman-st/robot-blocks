// Home screen: the project library (like the SPIKE app's start page).
// A "New project" card, then every project as a card with a picture of its blocks, newest first.
import { T, lang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const LOCALE = lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB';

export function when(t) {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  const o = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) o.year = 'numeric';
  return d.toLocaleDateString(LOCALE, o);
}

const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export class Home {
  // actions: { open(id), create(), download(project), changed(project|null, id) }
  constructor(store, actions) {
    this.store = store;
    this.a = actions;
    this.menuFor = null;
    $('projSearch').placeholder = T.searchProjects;
    $('projSearch').oninput = () => this.render();
    const menu = $('cardMenu');
    menu.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = (ev) => { ev.stopPropagation(); this.hideMenu(); this.act(b.dataset.act, this.menuFor); };
    });
    document.addEventListener('click', () => this.hideMenu());
    window.addEventListener('resize', () => this.hideMenu());
    $('home').addEventListener('scroll', () => this.hideMenu(), true);
  }

  async render() {
    const q = $('projSearch').value.trim().toLowerCase();
    const list = await this.store.list();
    const shown = list.filter((p) => !q || p.name.toLowerCase().includes(q));
    const grid = $('projGrid');
    grid.replaceChildren(this.newCard(), ...shown.map((p) => this.card(p)));
    $('projNone').hidden = !(q && !shown.length);
  }

  newCard() {
    const b = document.createElement('button');
    b.className = 'card card-new';
    b.innerHTML = '<span class="plus">+</span><span class="card-name"></span>';
    b.querySelector('.card-name').textContent = T.newProject;
    b.onclick = () => this.a.create();
    return b;
  }

  card(p) {
    const el = document.createElement('div');
    el.className = 'card';
    el.dataset.id = p.id;
    el.innerHTML = `
      <button class="card-open">
        <div class="thumb"></div>
        <div class="card-body">
          <div class="card-name"></div>
          <div class="card-meta"><span class="badge"></span><span class="date"></span></div>
        </div>
      </button>
      <button class="card-more" aria-haspopup="menu">⋮</button>`;
    const thumb = el.querySelector('.thumb');
    if (p.thumb) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = svgUrl(p.thumb);
      thumb.appendChild(img);
    } else {
      thumb.innerHTML = '<span class="thumb-empty"></span>';
      thumb.firstChild.textContent = T.emptyThumb;
    }
    el.querySelector('.card-name').textContent = p.name;
    el.querySelector('.card-name').title = p.name;
    el.querySelector('.badge').textContent = T.blocksBadge;
    el.querySelector('.date').textContent = `${T.edited} ${when(p.modified)}`;
    el.querySelector('.card-open').onclick = () => this.a.open(p.id);
    const more = el.querySelector('.card-more');
    more.title = more.ariaLabel = `${p.name}: ${T.rename} / ${T.duplicate} / ${T.deleteProject}`;
    more.onclick = (ev) => { ev.stopPropagation(); this.showMenu(more, p.id); };
    return el;
  }

  showMenu(anchor, id) {
    const menu = $('cardMenu');
    if (!menu.hidden && this.menuFor === id) { this.hideMenu(); return; }
    this.menuFor = id;
    menu.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth, h = menu.offsetHeight;
    let x = document.dir === 'rtl' ? r.left : r.right - w;
    let y = r.bottom + 4;
    if (y + h > innerHeight - 8) y = r.top - h - 4;
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }
  hideMenu() { $('cardMenu').hidden = true; }

  async act(what, id) {
    const p = await this.store.get(id);
    if (!p) return;
    switch (what) {
      case 'open': this.a.open(id); return;
      case 'rename': {
        const name = prompt(T.renamePrompt, p.name);
        if (!name || !name.trim() || name.trim() === p.name) return;
        this.a.changed(await this.store.rename(id, name.trim().slice(0, 60)), id);
        break;
      }
      case 'duplicate': await this.store.duplicate(id, T.copySuffix); break;
      case 'download': this.a.download(p); return;
      case 'delete':
        if (!confirm(T.confirmDelete.replace('%1', p.name))) return;
        await this.store.remove(id);
        this.a.changed(null, id);
        break;
    }
    this.render();
  }
}
