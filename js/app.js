// Page glue: home screen (project library), Blockly workspace, connection menu, run/stop, command listing, log.
// Views: #/ = home, #/project/<id> = editor.
import { T, lang, isRtl } from './i18n.js';
import { defineBlocks, toolbox, EXAMPLE, COLORS, registerRoundCategory } from './blocks.js';
import { compile, programText, CompileError } from './compiler.js';
import { Runner, RobotError } from './runner.js';
import { SerialLink, LinkLost, LinkTimeout } from './link.js';
import { SimLink } from './sim.js';
import { ProjectStore } from './projects.js';
import { Home } from './home.js';
import { setupProcedureLook, registerMyBlocks } from './myblocks.js';

const $ = (id) => document.getElementById(id);
const BLANK = { blocks: { languageVersion: 0, blocks: [{ type: 'robot_start', x: 40, y: 40 }] } };

const store = new ProjectStore();
let home = null;
let current = null;     // the open project

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

// ---------------- texts ----------------
function applyTexts() {
  document.documentElement.lang = lang;
  document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
  document.title = T.appTitle;
  document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = T[el.dataset.t]; });
  document.querySelectorAll('[data-title]').forEach((el) => { el.title = T[el.dataset.title]; el.setAttribute('aria-label', T[el.dataset.title]); });
  $('btnLang').textContent = T.langSwitch;
  $('sendInput').placeholder = T.sendPlaceholder;
}

function message(text, kind = '') {
  const m = $('message');
  m.textContent = text || '';
  m.className = `message ${kind}`;
}

// ---------------- log ----------------
function log(text, cls = '') {
  const box = $('log');
  const div = document.createElement('div');
  if (!cls) {
    if (text.startsWith('OK') || /^(R|RT|RM),0,/.test(text) || /^RA,[AB],0,/.test(text)) cls = 'ok';
    else if (text.startsWith('ERR') || text.startsWith('E,') || /^(R|RT|RM),[1-3],/.test(text) || /^RA,[AB],[1-3],/.test(text)) cls = 'err';
    else if (text.startsWith('W,') || text.startsWith('READY')) cls = 'info';
  }
  div.className = cls;
  div.textContent = text;
  box.appendChild(div);
  while (box.childNodes.length > 600) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

// ---------------- workspace ----------------
let ws;
function initWorkspace() {
  defineBlocks();
  setupProcedureLook();
  registerRoundCategory();
  const style = (c) => ({ colourPrimary: c });
  const theme = Blockly.Theme.defineTheme('robot', {
    name: 'robot',
    base: Blockly.Themes.Classic,
    blockStyles: {
      loop_blocks: style(COLORS.control),
      logic_blocks: style(COLORS.operators),
      math_blocks: style(COLORS.operators),
      variable_blocks: style(COLORS.variables),
      procedure_blocks: style(COLORS.myblocks),
    },
    componentStyles: {
      workspaceBackgroundColour: '#0d1117',
      toolboxBackgroundColour: '#131820',
      toolboxForegroundColour: '#e6edf3',
      flyoutBackgroundColour: '#1c2330',
      flyoutForegroundColour: '#c9d1d9',
      flyoutOpacity: 0.97,
      scrollbarColour: '#3a4554',
      scrollbarOpacity: 0.8,
      insertionMarkerColour: '#ffffff',
      insertionMarkerOpacity: 0.3,
      selectedGlowColour: '#ffe34d',
      cursorColour: '#d0d0d0',
    },
  });
  ws = Blockly.inject('blockly', {
    theme,
    toolbox: toolbox(),
    rtl: isRtl,
    renderer: 'zelos',
    media: 'vendor/blockly/media/',
    trashcan: true,
    grid: { spacing: 24, length: 2, colour: '#2a323d', snap: true },
    zoom: { controls: true, wheel: true, startScale: 0.8, maxScale: 2, minScale: 0.4 },
    move: { scrollbars: true, drag: true, wheel: false },
  });
  registerMyBlocks(ws);
  ws.addChangeListener((ev) => {
    if (ev.isUiEvent || !current) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(saveThumb, 1500);
  });
}

// ---------------- autosave into the project library ----------------
let saveTimer = null, thumbTimer = null;
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!current) return;
  current.workspace = Blockly.serialization.workspaces.save(ws);
  current.modified = Date.now();
  refreshCommands();
  await store.save(current).catch((e) => message(e.message, 'err'));
}
async function saveThumb() {
  clearTimeout(thumbTimer); thumbTimer = null;
  if (!current) return;
  current.thumb = makeThumb();
  await store.save(current).catch(() => {});
}
async function flushSave() {
  if (saveTimer) await saveNow();
  if (thumbTimer) await saveThumb();
}

// A picture of the blocks for the project card: the block canvas as a stand-alone SVG,
// with the colours and fonts copied from the page (the copy has no access to Blockly's CSS).
const THUMB_STYLE = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'display',
  'visibility', 'font-family', 'font-size', 'font-weight', 'dominant-baseline', 'text-anchor'];
function makeThumb() {
  if (!ws.getTopBlocks(false).length) return null;
  try {
    const canvas = ws.getCanvas();
    const box = ws.getBlocksBoundingBox();
    const copy = canvas.cloneNode(true);
    const from = canvas.querySelectorAll('*'), to = copy.querySelectorAll('*');
    for (let i = 0; i < from.length; i++) {
      const cs = getComputedStyle(from[i]);
      to[i].setAttribute('style', THUMB_STYLE.map((k) => `${k}:${cs.getPropertyValue(k)}`).join(';'));
      to[i].removeAttribute('filter');
      to[i].removeAttribute('id');
      to[i].removeAttribute('data-id');
    }
    copy.querySelectorAll('image').forEach((n) => n.remove());
    copy.removeAttribute('transform');
    copy.removeAttribute('class');
    const pad = 12;
    const w = box.right - box.left + 2 * pad, h = box.bottom - box.top + 2 * pad;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.left - pad} ${box.top - pad} ${w} ${h}">${new XMLSerializer().serializeToString(copy)}</svg>`;
  } catch (e) {
    console.warn('thumbnail', e);
    return null;
  }
}

// blocks dragged out while Movement/Motors were "coming soon" were saved disabled: switch them on
function enableOldBlocks(json) {
  const walk = (b) => {
    if (!b || typeof b !== 'object') return;
    if (Array.isArray(b.disabledReasons)) {
      b.disabledReasons = b.disabledReasons.filter((r) => r !== 'NOT_READY');
      if (!b.disabledReasons.length) delete b.disabledReasons;
    }
    Object.values(b).forEach(walk);
  };
  walk(json);
  return json;
}

// load without change events, so loading is not saved as an edit
function loadWorkspace(json) {
  Blockly.Events.disable();
  try {
    ws.clear();
    try {
      Blockly.serialization.workspaces.load(enableOldBlocks(structuredClone(json || BLANK)), ws);
    } catch (e) {
      console.error(e);
      ws.clear();
      Blockly.serialization.workspaces.load(BLANK, ws);
    }
  } finally {
    Blockly.Events.enable();
  }
  ws.clearUndo();
}

function compileNow() {
  return compile(Blockly.serialization.workspaces.save(ws), { msg: T });
}

function refreshCommands() {
  const pre = $('commands');
  try {
    const { program } = compileNow();
    pre.textContent = program.main.length ? programText(program, { autoHzNote: T.autoHz, endNote: T.endNote }) : T.emptyProgram;
    pre.classList.remove('error');
  } catch (e) {
    pre.textContent = e.message;
    pre.classList.add('error');
  }
}

let highlighted = null;
function highlight(id) {
  if (highlighted) ws.getBlockById(highlighted)?.getSvgRoot()?.classList.remove('rb-running');
  highlighted = id;
  if (id) ws.getBlockById(id)?.getSvgRoot()?.classList.add('rb-running');
}

// ---------------- connection ----------------
let link = null;
let runner = null;

function updateUi() {
  const on = !!link?.connected;
  const running = !!runner?.running;
  $('connText').textContent = on ? T.disconnect : T.connect;
  $('btnConnect').classList.toggle('on', on);
  $('connState').textContent = on ? T.connectedTo + (link.name === 'sim' ? T.connSim : link.name) : T.notConnected;
  $('connState').className = `pill ${on ? 'on' : 'off'}`;
  $('runState').textContent = on ? (running ? T.stateRunning : T.stateIdle) : '';
  $('runState').className = `pill ${running ? 'busy' : ''}`;
  $('runState').hidden = !on;
  $('btnRun').disabled = !on || running;
  $('btnStop').disabled = !on;
  $('playBox').classList.toggle('running', running);
  $('sendInput').disabled = !on;
  ['btnHz', 'btnMreset', 'btnCal'].forEach((id) => { $(id).disabled = !on || running; });
}

// ---------------- robot panel (like the SPIKE hub view) ----------------
const hub = { hdg: null, ref: null, A: null, B: null };
function drawHub() {
  const f = (v) => (v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1));
  $('hdgVal').textContent = f(hub.hdg);
  $('refVal').textContent = f(hub.ref);
  // + = left (counter-clockwise): turn the needle the other way round
  $('hdgNeedle').setAttribute('transform', `rotate(${-(hub.hdg || 0)})`);
  $('refNeedle').setAttribute('transform', `rotate(${-(hub.ref || 0)})`);
  for (const p of ['A', 'B']) {
    const m = hub[p];
    const tile = $(`tile${p}`);
    tile.querySelector('.rel').textContent = m ? Math.round(m.rel) : '–';
    tile.querySelector('.pos').textContent = m ? Math.round(m.pos) : '–';
    tile.querySelector('.spd').textContent = m ? Math.round(m.speed) : '–';
    tile.querySelector('.mneedle').setAttribute('transform', `rotate(${m ? m.pos : 0})`);
  }
}
function hubLine(line) {
  const f = line.split(',');
  if (f[0] === 'H') { hub.hdg = Number(f[1]); hub.ref = Number(f[2]); }
  else if (f[0] === 'MP') hub[f[1]] = { rel: Number(f[2]), pos: Number(f[3]), speed: Number(f[4]) };
  else if (f[0] === 'RT') { hub.hdg = Number(f[3]); hub.ref = Number(f[2]); }
  else return;
  drawHub();
}
function drawTicks() {
  const g = document.querySelector('.gyro-tile .ticks');
  let html = '';
  for (let a = 0; a < 360; a += 30) {
    const big = a % 90 === 0;
    html += `<line y1="-44" y2="${big ? -36 : -40}" transform="rotate(${a})" class="${big ? 'tick big' : 'tick'}"/>`;
  }
  g.innerHTML = html;
}

// poll h / mpos while connected, idle and the Robot tab is open; those lines stay out of the log
let pollBusy = 0;
const POLL_LINE = /^(h|mpos [AB]|H,.*|MP,.*|OK h|OK mpos)$/;
async function poll() {
  if (!link?.connected || runner?.running || $('pane-robot').hidden || document.hidden || pollBusy) return;
  pollBusy++;
  try {
    for (const c of ['h', 'mpos A', 'mpos B']) await link.request(c, 1500);
  } catch { /* not answered: try again next time */ }
  pollBusy--;
}
setInterval(poll, 500);

async function connect(kind) {
  let l;
  if (kind === 'serial') {
    if (!SerialLink.supported()) { message(T.noSerial, 'err'); return; }
    l = new SerialLink();
  } else if (kind === 'sim') {
    l = new SimLink();
  } else return;
  l.onLine = (line) => { hubLine(line); if (!(pollBusy && POLL_LINE.test(line))) log(line); };
  l.onSend = (line) => { if (!(pollBusy && POLL_LINE.test(line))) log(line, 'sent'); };
  l.onClose = (reason) => {
    if (link === l) { link = null; runner = null; }
    log(`${T.lost} (${reason})`, 'info');
    updateUi();
  };
  try {
    await l.connect();
  } catch (e) {
    if (e.name !== 'NotFoundError') message(e.message, 'err');   // NotFoundError = the user closed the port picker
    return;
  }
  link = l;
  runner = new Runner(link, {
    onBlock: highlight,
    resultText: (s) => T.resultFail[s] ?? `status ${s}`,
    tooDeep: T.tooDeep,
  });
  message('');
  updateUi();
  setTimeout(() => link?.request('info').catch(() => {}), 400);
}

async function disconnect() {
  if (!link) return;
  if (runner?.running) await runner.stop();
  await link.disconnect();
  link = null; runner = null;
  updateUi();
}

// ---------------- run / stop ----------------
async function run() {
  if (!link?.connected) { message(T.needConnect, 'err'); return; }
  if (runner.running) { message(T.busy, 'err'); return; }
  let compiled;
  try {
    compiled = compileNow();
  } catch (e) {
    message(e.message, 'err');
    if (e instanceof CompileError && e.blockId) ws.getBlockById(e.blockId)?.select();
    return;
  }
  if (compiled.warnings.length) log(compiled.warnings.join(' / '), 'info');
  message(T.running);
  log(`--- ${T.run} ---`, 'info');
  const p = runner.run(compiled.program);
  updateUi();
  try {
    const how = await p;
    message(how === 'stopped' ? T.stopped : T.finished, how === 'stopped' ? '' : 'ok');
  } catch (e) {
    let why = e.message;
    if (e instanceof LinkLost) why = T.lost;
    else if (e instanceof LinkTimeout) why = `${T.timeout}: ${e.message}`;
    else if (!(e instanceof RobotError)) console.error(e);
    message(T.failed + why, 'err');
    if (link?.connected) link.send('x').catch(() => {});
  }
  updateUi();
}

async function stop() {
  await runner?.stop();
}

// ---------------- views: home <-> editor ----------------
function setView(v) {
  document.body.dataset.view = v;
  $('home').hidden = v !== 'home';
  $('editor').hidden = v !== 'editor';
  document.title = v === 'editor' && current ? `${current.name} – ${T.appTitle}` : T.appTitle;
}

async function route() {
  const m = location.hash.match(/^#\/project\/([\w-]+)/);
  if (m) await showEditor(m[1]);
  else await showHome();
}

async function showHome() {
  await flushSave();
  setView('home');
  await home.render();
}

async function showEditor(id) {
  if (current?.id !== id) {
    await flushSave();
    const p = await store.get(id);
    if (!p) { message(T.projectGone, 'err'); location.hash = '#/'; return; }
    if (runner?.running) await runner.stop();    // a program of another project must not keep running
    current = null;
    setView('editor');
    Blockly.svgResize(ws);
    loadWorkspace(p.workspace);
    current = p;
    $('progName').value = p.name;
    refreshCommands();
    if (!p.thumb && p.workspace) saveThumb();
  }
  setView('editor');
  Blockly.svgResize(ws);
}

const openProject = (id) => { location.hash = `#/project/${id}`; };

function newProjectDialog() {
  const dlg = $('newDlg');
  store.uniqueName(T.progName).then((n) => { $('newName').value = n; $('newName').select(); });
  dlg.showModal();
}

async function createFromDialog() {
  const name = $('newName').value.trim().slice(0, 60) || T.progName;
  const p = await store.create({ name, type: 'blocks', workspace: BLANK });
  $('newDlg').close();
  openProject(p.id);
}

// ---------------- files (moving a project to another computer) ----------------
function download(p) {
  const data = { format: 'robot-blocks', version: 1, name: p.name, type: p.type, workspace: p.workspace || BLANK };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${p.name.replace(/[\\/:*?"<>|]+/g, '_')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== 'robot-blocks' || !data.workspace) throw new Error('format');
    const p = await store.create({ name: data.name || file.name.replace(/\.json$/i, ''), workspace: data.workspace });
    message(T.imported, 'ok');
    openProject(p.id);
  } catch {
    message(T.badFile, 'err');
  }
}

// first start: bring over the program of the old one-program version, or add the example
async function firstStart() {
  if (localStorage.getItem('rb.projectsInit')) return;
  if (!(await store.list()).length) {
    let old = null;
    try { old = JSON.parse(localStorage.getItem('rb.workspace') || 'null'); } catch { old = null; }
    const made = [];
    if (old) made.push(await store.create({ name: localStorage.getItem('rb.name') || T.progName, workspace: old }));
    made.push(await store.create({ name: T.exampleName, workspace: EXAMPLE }));
    for (const p of made) {          // draw their card pictures now (the editor is still visible here)
      loadWorkspace(p.workspace);
      p.thumb = makeThumb();
      await store.save(p);
    }
    loadWorkspace(BLANK);
  }
  localStorage.setItem('rb.projectsInit', '1');
}

// ---------------- wiring ----------------
function wire() {
  const list = $('connList');
  $('btnConnect').onclick = (ev) => {
    ev.stopPropagation();
    if (link?.connected) { disconnect(); return; }
    list.hidden = !list.hidden;
  };
  document.addEventListener('click', () => { list.hidden = true; });
  list.querySelectorAll('[data-conn]').forEach((b) => {
    b.onclick = () => { list.hidden = true; connect(b.dataset.conn); };
  });

  $('progName').onchange = async () => {
    if (!current) return;
    const n = $('progName').value.trim().slice(0, 60);
    if (!n) { $('progName').value = current.name; return; }
    current.name = n;
    await saveNow();
    setView('editor');
  };
  $('progName').onkeydown = (ev) => { if (ev.key === 'Enter') ev.target.blur(); };
  $('btnHome').onclick = () => { location.hash = '#/'; };
  $('btnImport').onclick = () => $('fileInput').click();
  $('fileInput').onchange = (ev) => { const f = ev.target.files[0]; if (f) importFile(f); ev.target.value = ''; };
  $('newForm').onsubmit = (ev) => { ev.preventDefault(); createFromDialog(); };
  $('btnNewCancel').onclick = () => $('newDlg').close();
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
  window.addEventListener('pagehide', () => { flushSave(); });
  $('btnHz').onclick = () => link?.request('hz').then(() => link.request('h')).catch((e) => message(e.message, 'err'));
  $('btnMreset').onclick = () => link?.request('mreset A').then(() => link.request('mreset B')).catch((e) => message(e.message, 'err'));
  $('btnCal').onclick = () => link?.request('cal', 5000).catch((e) => message(e.message, 'err'));
  $('btnRun').onclick = run;
  $('btnStop').onclick = stop;
  $('btnSave').onclick = async () => { if (current) { await saveNow(); download(current); } };
  $('btnLang').onclick = async () => {
    await flushSave();
    localStorage.setItem('rb.lang', lang === 'ar' ? 'en' : 'ar');
    location.search = '';
    location.reload();
  };

  document.querySelectorAll('.tab').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.pane').forEach((p) => { p.hidden = p.id !== `pane-${tab.dataset.tab}`; });
      Blockly.svgResize(ws);
    };
  });

  $('sendForm').onsubmit = (ev) => {
    ev.preventDefault();
    const line = $('sendInput').value.trim();
    if (!line || !link?.connected) return;
    link.send(line).catch((e) => log(e.message, 'err'));
    $('sendInput').value = '';
  };
  $('btnClear').onclick = () => { $('log').innerHTML = ''; };

  // Esc = stop, like an emergency button
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && link?.connected && !$('newDlg').open && !$('blockDlg').open) stop(); });
}

async function main() {
  applyTexts();
  await loadScript(`vendor/blockly/msg/${lang}.js`);
  setView('editor');           // Blockly needs a visible box to measure itself
  initWorkspace();
  drawTicks();
  drawHub();
  home = new Home(store, {
    open: openProject,
    create: newProjectDialog,
    download,
    changed: (p, id) => {
      if (current?.id !== id) return;
      if (p) { current.name = p.name; $('progName').value = p.name; } else current = null;
    },
  });
  wire();
  updateUi();
  await firstStart();
  await route();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

// If the page cannot start (for example an old copy of a file is still in the browser cache),
// say so instead of leaving a half-built page with a dead Connect button.
main().catch((e) => {
  console.error(e);
  const m = document.getElementById('message');
  if (m) { m.textContent = `${T.startFailed} (${e.message})`; m.className = 'message err'; }
});
