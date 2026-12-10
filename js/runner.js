// Runs a program (from compiler.js) by sending commands to the robot, one at a time.
// For now the runner lives on the site ("send and run now"). Later the same program
// format will be stored on the robot and run there from a button.
import { fmt, legoCommands, LEGO_NUMS, LEGO_RESULT } from './compiler.js';

export class StopSignal extends Error {}
export class RobotError extends Error {}

const MOVE_TIMEOUT = 90000;   // the firmware has its own stall/segment timeouts; this is only a safety net

export class Runner {
  constructor(link, { onBlock, onLog, resultText, tooDeep } = {}) {
    this.link = link;
    this.onBlock = onBlock || (() => {});      // (blockId|null) highlight the running block
    this.onLog = onLog || (() => {});
    this.resultText = resultText || ((s) => `status ${s}`);
    this.tooDeep = tooDeep || 'the block calls itself too many times';
    this.running = false;
    this._stop = false;
    this._wakers = new Set();
  }

  async run(program) {
    if (this.running) throw new Error('busy');
    this.running = true;
    this._stop = false;
    this.vars = new Map();
    this.procs = program.procs || {};
    this.frames = [];       // My Blocks: the inputs of the block that runs now
    this.v = 0;   // drive speed cm/s, 0 = robot default
    this.w = 0;   // turn speed deg/s, 0 = robot default
    this.t0 = Date.now();   // timer block
    try {
      await this.link.request('x');      // make sure the robot is idle
      await this.link.request('hz');     // heading 0 = direction at program start
      await this.link.request('mvreset');   // SPIKE block settings back to default (speed 50 %, brake, ...)
      await this.block(program.main);
      await this.link.request('x');      // program end: all motors stop, like SPIKE
      return 'finished';
    } catch (e) {
      if (e instanceof StopSignal) return 'stopped';
      throw e;
    } finally {
      this.running = false;
      this.onBlock(null);
    }
  }

  // Stop button: stop the program and the motors right now.
  async stop() {
    if (!this.running) { if (this.link.connected) await this.link.send('x').catch(() => {}); return; }
    this._stop = true;
    for (const wake of this._wakers) wake();
    if (this.link.connected) await this.link.send('x').catch(() => {});
  }

  _check() { if (this._stop) throw new StopSignal(); }

  sleep(ms) {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this._wakers.delete(done); resolve(); };
      const t = setTimeout(done, ms);
      this._wakers.add(done);
    }).then(() => this._check());
  }

  async block(list) {
    for (const s of list) {
      this._check();
      this.onBlock(s.id);
      await this.statement(s);
    }
  }

  async statement(s) {
    switch (s.op) {
      case 'drive': {
        const cm = s.dir * await this.num(s.cm);
        return this.move(`d ${fmt(cm)}${this.v ? ` ${fmt(this.v)}` : ''}`, 'R,');
      }
      case 'turn': case 'turnTo': {
        const deg = (s.op === 'turn' ? s.dir : 1) * await this.num(s.deg);
        const c = s.op === 'turn' ? 't' : 'th';
        let tail = '';
        if (s.type) tail = ` ${fmt(this.w)} ${s.type}`;
        else if (this.w) tail = ` ${fmt(this.w)}`;
        return this.move(`${c} ${fmt(deg)}${tail}`, 'RT,');
      }
      case 'setHeading': await this.link.request(`hz ${fmt(await this.num(s.deg))}`); return;
      case 'driveSpeed': this.v = Math.max(0, await this.num(s.v)); return;
      case 'turnSpeed': this.w = Math.max(0, await this.num(s.w)); return;
      case 'wait': await this.sleep(Math.max(0, await this.num(s.s)) * 1000); return;
      case 'waitUntil':
        while (!(await this.bool(s.cond))) await this.sleep(20);
        return;
      case 'repeat': {
        const n = Math.floor(await this.num(s.n));
        for (let i = 0; i < n; i++) { await this.block(s.body); await this._yield(); }
        return;
      }
      case 'forever':
        for (;;) { await this.block(s.body); await this._yield(); }
      case 'while':
        while ((await this.bool(s.cond)) !== s.until) { await this.block(s.body); await this._yield(); }
        return;
      case 'if':
        for (const br of s.branches) {
          if (await this.bool(br.cond)) return this.block(br.body);
        }
        if (s.else) await this.block(s.else);
        return;
      case 'setVar': this._scope(s.name).set(s.name, await this.eval(s.value)); return;
      case 'changeVar': {
        const by = await this.num(s.by);
        const m = this._scope(s.name);
        m.set(s.name, Number(m.get(s.name) || 0) + by);
        return;
      }
      case 'call': {
        const p = this.procs[s.name];
        if (!p) throw new RobotError(`"${s.name}": no define block`);
        if (this.frames.length >= 100) throw new RobotError(`"${s.name}": ${this.tooDeep}`);
        const vals = [];
        for (const a of s.args) vals.push(await this.eval(a));
        this.frames.push(new Map(p.params.map((n, i) => [n, vals[i] ?? 0])));
        try { await this.block(p.body); } finally { this.frames.pop(); }
        return;
      }
      case 'stop': throw new StopSignal();
      case 'resetTimer': this.t0 = Date.now(); return;
    }
    if (LEGO_NUMS[s.op]) return this.lego(s);
    throw new Error(`unknown op ${s.op}`);
  }

  // SPIKE Movement / Motors blocks. Blocks "for amount" wait for RM / RA (A+B: both RA lines).
  async lego(s) {
    const nums = {};
    for (const f of LEGO_NUMS[s.op]) nums[f] = await this.num(s[f]);
    const cmds = legoCommands(s, (f, sign = 1) => fmt(sign * nums[f]));
    const res = LEGO_RESULT[s.op];
    if (!res) {
      for (const c of cmds) { this._check(); await this.link.request(c); }
      return;
    }
    const waits = res === 'RM' ? [{ prefix: 'RM,', at: 1 }] : s.ports.map((p) => ({ prefix: `RA,${p},`, at: 2 }));
    return this.motion(cmds, waits);
  }

  // inside a My Block its inputs hide the variables of the same name
  _scope(name) {
    const top = this.frames[this.frames.length - 1];
    return top && top.has(name) ? top : this.vars;
  }

  // an empty loop must not freeze the page
  _yield() { return this.sleep(0); }

  // Send a motion command and wait for its result line (R,... or RT,...).
  move(cmd, prefix) { return this.motion([cmd], [{ prefix, at: 1 }]); }

  // Send motion command(s) and wait for all their result lines.
  // waits: [{ prefix, at }]  at = index of the status field (R/RT/RM: 1, RA: 2).
  // Every waiter is registered BEFORE the first command is sent.
  async motion(cmds, waits) {
    this._check();
    const what = cmds.join(' + ');
    const errors = [];
    const results = waits.map((w) => this.link.waitLine((l) => {
      if (l.startsWith('E,')) errors.push(l.slice(2));
      return l.startsWith(w.prefix) || l.startsWith('READY');
    }, MOVE_TIMEOUT, what));
    try {
      for (const c of cmds) await this.link.request(c);
    } catch (e) { results.forEach((r) => r.cancel()); throw e; }
    for (let i = 0; i < waits.length; i++) {
      let line;
      try { line = await results[i]; } catch (e) { results.forEach((r) => r.cancel()); throw e; }
      if (line.startsWith('READY')) { results.forEach((r) => r.cancel()); throw new RobotError(`${what}: robot restarted (${line})`); }
      const status = Number(line.split(',')[waits[i].at]);
      if (status === 4 || this._stop) { results.forEach((r) => r.cancel()); throw new StopSignal(); }
      if (status !== 0) {
        results.forEach((r) => r.cancel());
        throw new RobotError(`${what}: ${this.resultText(status)}${errors.length ? ` (${errors.join('; ')})` : ''}`);
      }
    }
  }

  async num(e) {
    const v = Number(await this.eval(e));
    if (!Number.isFinite(v)) throw new RobotError(`not a number: ${v}`);
    return v;
  }
  async bool(e) { return Boolean(await this.eval(e)); }

  async eval(e) {
    switch (e.k) {
      case 'num': case 'bool': return e.v;
      case 'var': {
        const m = this._scope(e.name);
        return m.has(e.name) ? m.get(e.name) : 0;
      }
      case 'heading': {
        const p = this.link.waitLine((l) => l.startsWith('H,'), 3000, 'h');
        await this.link.request('h').catch((err) => { p.cancel(); throw err; });
        const line = await p;
        return Number(line.split(',')[1]);
      }
      case 'motor': {
        const p = this.link.waitLine((l) => l.startsWith(`MP,${e.port},`), 3000, 'mpos');
        await this.link.request(`mpos ${e.port}`).catch((err) => { p.cancel(); throw err; });
        const f = (await p).split(',');
        return Number(f[{ rel: 2, pos: 3, speed: 4 }[e.what]]);
      }
      case 'timer': return Math.round((Date.now() - this.t0) / 10) / 100;
      case 'bin': {
        const a = await this.num(e.a), b = await this.num(e.b);
        switch (e.op) {
          case '%': return b === 0 ? NaN : ((a % b) + b) % b;
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': return a / b;
          case '^': return a ** b;
        }
        break;
      }
      case 'cmp': {
        const a = await this.eval(e.a), b = await this.eval(e.b);
        switch (e.op) {
          case '=': return a == b;     // eslint-disable-line eqeqeq
          case '!=': return a != b;    // eslint-disable-line eqeqeq
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          case '>=': return a >= b;
        }
        break;
      }
      case 'and': return (await this.bool(e.a)) && this.bool(e.b);
      case 'or': return (await this.bool(e.a)) || this.bool(e.b);
      case 'not': return !(await this.bool(e.a));
      case 'rand': {
        let a = Math.ceil(await this.num(e.a)), b = Math.floor(await this.num(e.b));
        if (a > b) [a, b] = [b, a];
        return a + Math.floor(Math.random() * (b - a + 1));
      }
      case 'fn': {
        const a = await this.num(e.a);
        const F = { sqrt: Math.sqrt, abs: Math.abs, neg: (x) => -x, ln: Math.log, log10: Math.log10, exp: Math.exp, pow10: (x) => 10 ** x, round: Math.round, ceil: Math.ceil, floor: Math.floor };
        return F[e.f](a);
      }
    }
    throw new Error(`unknown expression ${e.k}`);
  }
}
