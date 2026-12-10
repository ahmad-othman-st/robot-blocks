// A pretend robot that answers like the firmware, to try programs without the robot.
// Gyro: x/stop, hz, h, d, t, th.   LEGO (SPIKE): mv, mvs, tank, tanks, mvstop, mvspeed, mvrot, mvstopact,
// mvgyro, mvreset, mrun, mstart, mstop, mgoto, mspeed, mstopact, mreset, mpos.   Other: info, help, p, tel, st.
// Moves take a time that depends on distance and speed (docs/MOVEMENT_API.md has the real behaviour).
import { LineLink } from './link.js';
import { fmt } from './compiler.js';

const ROT_CM = 20.72;    // one wheel rotation (cpr 2542 / tpc 122.69)
const SPD100 = 60;       // LEGO 100 % = 60 cm/s
const TRACK = 13.55;     // cm between the wheels
const RAD = 180 / Math.PI;
const UNITS = ['cm', 'in', 'rot', 'deg', 's', 'sec'];
const STOPS = ['brake', 'hold', 'coast'];

export class SimLink extends LineLink {
  constructor({ timeScale = 1 } = {}) {
    super('sim');
    this.timeScale = timeScale;   // tests use a small value so moves finish fast
    this.epoch = Date.now();
    this.hdg = 0; this.hdgRef = 0; this.x = 0; this.y = 0;
    this.timer = null; this.pending = null;            // gyro move
    // wheels: position (cm) = p0 + v * (t - t0), until tEnd
    this.wheels = [0, 1].map(() => ({ p0: 0, t0: 0, v: 0, tEnd: 0, zero: 0 }));
    this.lastWheel = [0, 0];
    this.jobs = [null, null, null];                     // 0 movement, 1 motor A, 2 motor B
    this._resetBlocks();
  }

  _resetBlocks() {
    this.mvSpeed = 50; this.mvRot = 0; this.mvStop = 'brake'; this.mvGyro = true;
    this.mSpeed = [75, 75]; this.mStop = ['brake', 'brake'];
  }

  async connect() {
    this.connected = true;
    setTimeout(() => this._receive('READY,SIM,params=saved,imu=1,rst=1,boots=1'), 0);
  }
  async disconnect() { this._stopMove(); this._stopJobs(null); this._closed('closed'); }

  _say(l) { setTimeout(() => this.connected && this._receive(l), 0); }
  _now() { return (Date.now() - this.epoch) / this.timeScale; }      // simulated ms

  // ---------- wheels ----------
  _pos(s, t = this._now()) {
    const w = this.wheels[s];
    return w.p0 + w.v * (Math.min(t, w.tEnd) - w.t0) / 1000;
  }
  _speed(s, t = this._now()) { const w = this.wheels[s]; return t < w.tEnd ? w.v : 0; }
  _drive(s, v, ms) {           // from now: speed v (cm/s) for ms (Infinity = until stopped)
    const t = this._now();
    const w = this.wheels[s];
    w.p0 = this._pos(s, t); w.t0 = t; w.v = v; w.tEnd = t + ms;
  }
  _halt(s) { this._drive(s, 0, 0); }
  // the heading follows the wheels (LEGO moves): + = left
  _sync() {
    const L = this._pos(0), R = this._pos(1);
    const dL = L - this.lastWheel[0], dR = R - this.lastWheel[1];
    this.lastWheel = [L, R];
    if (!this._gyroHolds) this.hdg += (dR - dL) / TRACK * RAD;
  }
  _relDeg(s) { return (this._pos(s) - this.wheels[s].zero) / ROT_CM * 360; }

  _stopMove() { clearTimeout(this.timer); this.timer = null; const p = this.pending; this.pending = null; return p; }

  async _write(text) {
    const [c, ...a] = text.trim().split(/[\s,]+/);
    const n = a.map(Number);
    this._sync();
    switch (c) {
      case 'x': case 'stop': {
        const p = this._stopMove();
        if (p) this._say(p.result(4, p.frac()));
        this._stopJobs(4);
        this._say('OK x');
        return;
      }
      case 'h': this._say(`H,${fmt(this.hdg)},${fmt(this.hdgRef)}`); this._say('OK h'); return;
      case 'info': this._say('I,SIM,bt=0,imu=1,rst=1,boots=1'); this._say('OK info'); return;
      case 'help': case '?': this._say('Commands: d t th hz h x mv mvs tank tanks mvstop mrun mstart mstop mgoto mpos ... (simulator)'); this._say('OK help'); return;
      case 'p': this._say('P,vMax,30.00000'); this._say('P,wTurn,180.00000'); this._say(`P,spd100,${SPD100}.00000`); this._say('OK p'); return;
      case 'tel': this._say('OK tel'); return;
      case 'st': this._say(`S,${Math.round(this._pos(0) * 122.69)},${Math.round(this._pos(1) * 122.69)},0,0,${fmt(this.hdg - this.hdgRef)},0,0,0,0`); this._say('OK st'); return;
    }
    if (this._lego(c, a, n)) return;
    if (this.pending) { this._say('ERR busy (send x first)'); return; }
    switch (c) {
      case 'hz': this.hdg = this.hdgRef = n[0] || 0; this._say('OK hz'); return;
      case 'd': {
        if (this.jobs[0] || this.jobs[1] || this.jobs[2]) { this._say('ERR busy (send x first)'); return; }
        const dist = n[0], v = n[1] > 0 ? Math.min(n[1], 68) : 30;
        this._say('OK d');
        const start = this.hdgRef;
        const err = (Math.random() - 0.5) * 0.4;
        const ms = Math.abs(dist) / v * 1000 + 600;
        const sv = Math.sign(dist) * v;
        this._drive(0, sv, ms - 600); this._drive(1, sv, ms - 600);
        this._gyroHolds = true;
        this._begin(ms, (status, f) => {
          this._gyroHolds = false;
          this._sync();
          this.hdg = start + err * f;
          const d = dist * f;
          this.x += d * Math.cos(start / RAD);
          this.y += d * Math.sin(start / RAD);
          if (status) { this._halt(0); this._halt(1); }
          return `R,${status},${fmt(dist)},${fmt(d)},${fmt(dist - d)},${fmt(err * f)},0.00,${Math.round(ms * f)},0`;
        });
        return;
      }
      case 't': case 'th': {
        if (this.jobs[0] || this.jobs[1] || this.jobs[2]) { this._say('ERR busy (send x first)'); return; }
        let target = c === 't' ? this.hdgRef + n[0] : n[0];
        if (c === 'th') target += 360 * Math.round((this.hdg - target) / 360);
        const type = [0, 1, 2].includes(n[2]) ? n[2] : 0;
        const w = Math.min(n[1] > 0 ? n[1] : 180, type ? 125 : 250);
        this._say(`OK ${c}`);
        const from = this.hdg;
        this.hdgRef = target;
        const err = (Math.random() - 0.5) * 0.4;
        const ms = Math.abs(target - from) / w * 1000 + 600;
        // wheels: spin = both half the arc, opposite; pivot = one wheel the whole arc
        const arc = (target - from) / RAD * TRACK;            // + = left: right wheel forward
        const turnMs = ms - 600;
        const vv = turnMs > 0 ? arc / turnMs * 1000 : 0;
        const sgn = type === 2 ? -1 : 1;
        if (type === 0) { this._drive(0, -vv / 2, turnMs); this._drive(1, vv / 2, turnMs); }
        else if (vv * sgn > 0) this._drive(1, vv, turnMs);  // turn left: right wheel moves
        else this._drive(0, -vv, turnMs);
        this._gyroHolds = true;
        this._begin(ms, (status, f) => {
          this._gyroHolds = false;
          this._sync();
          this.hdg = from + (target - from) * f + err * f;
          if (status) { this._halt(0); this._halt(1); this.hdgRef = this.hdg; }
          return `RT,${status},${fmt(target)},${fmt(this.hdg)},${fmt(target - this.hdg)},${Math.round(ms * f)},0,0.00,0.00,0.0,0.00`;
        });
        return;
      }
      default: this._say('ERR unknown command (help)');
    }
  }

  _begin(ms, result) {
    const real = ms * this.timeScale;
    const t0 = Date.now();
    this.pending = { result, frac: () => Math.min(1, (Date.now() - t0) / real) };
    this.timer = setTimeout(() => {
      const p = this._stopMove();
      if (p) this._say(p.result(0, 1));
    }, real);
  }

  // ---------- LEGO (SPIKE) blocks ----------
  _report(k, status) {
    const j = this.jobs[k];
    const t = this._now();
    const ms = Math.round(t - j.t0);
    if (k === 0) {
      return `RM,${status},${fmt(this._pos(0) - j.start[0])},${fmt(this._pos(1) - j.start[1])},${ms},0.000,0.000`;
    }
    const s = k - 1;
    return `RA,${'AB'[s]},${status},${fmt((this._pos(s) - j.start[s]) / ROT_CM * 360)},${ms},0.000`;
  }

  // end a job: status null = no result line (continuous block replaced)
  _endJob(k, status) {
    const j = this.jobs[k];
    if (!j) return;
    clearTimeout(j.timer);
    this._sync();
    for (const s of j.wheels) this._halt(s);
    if (status !== null) this._say(this._report(k, status));
    if (!j.straightGyro) this.hdgRef = this.hdg;
    this.jobs[k] = null;
  }
  _stopJobs(status) { for (let k = 0; k < 3; k++) if (this.jobs[k]) this._endJob(k, status); }

  // rL, rR: wheel ratios (outer wheel = 1); V cm/s of the outer wheel; dist cm of the outer wheel, -1 = none; secs
  _startJob(k, rL, rR, V, dist, secs) {
    const old = this.jobs[k];
    if (old) {
      clearTimeout(old.timer);
      if (old.hasEnd) this._say(this._report(k, 4));
      this.jobs[k] = null;
    }
    const hasEnd = dist >= 0 || secs > 0;
    let ms = Infinity;
    if (dist >= 0) ms = V > 0.01 ? dist / V * 1000 + 150 : 0;
    else if (secs > 0) ms = secs * 1000 + 150;
    const wheels = k === 0 ? [0, 1] : [k - 1];
    const r = [rL, rR];
    const runMs = ms === Infinity ? Infinity : Math.max(0, ms - 150);
    for (const s of wheels) this._drive(s, r[s] * V, runMs);
    const straightGyro = k === 0 && Math.abs(rL - rR) < 1e-3 && this.mvGyro;
    const j = { t0: this._now(), start: [this._pos(0), this._pos(1)], wheels, hasEnd, straightGyro };
    if (straightGyro && Math.abs(this.hdgRef - this.hdg) >= 3) this.hdgRef = this.hdg;
    this.jobs[k] = j;
    if (hasEnd) j.timer = setTimeout(() => this._endJob(k, 0), ms * this.timeScale);
  }

  // returns true if c is a LEGO command (answered here)
  _lego(c, a, n) {
    const port = (t) => ({ A: 0, B: 1 })[String(t).toUpperCase()];
    const unitOk = (u) => UNITS.includes(u);
    const amount = (amt, u, rot) => {       // -> [cm, secs]
      const v = Math.abs(amt);
      switch (u) {
        case 'cm': return [v * (this.mvRot > 0 ? ROT_CM / this.mvRot : 1), 0];
        case 'in': return [v * 2.54 * (this.mvRot > 0 ? ROT_CM / this.mvRot : 1), 0];
        case 'rot': return [v * rot, 0];
        case 'deg': return [v / 360 * rot, 0];
        default: return [-1, v];
      }
    };
    const busyGyro = () => { if (this.pending) { this._say('ERR busy (send x first)'); return true; } return false; };
    const startMove = (rL, rR, pct, amt, unit, forBlock) => {
      let dist = -1, secs = 0;
      const dir = (pct < 0 ? -1 : 1) * (amt < 0 ? -1 : 1);
      if (forBlock) {
        if (!unitOk(unit)) { this._say('ERR unit (cm in rot deg s)'); return false; }
        [dist, secs] = amount(amt, unit, ROT_CM);
      }
      if (busyGyro()) return false;
      if (this.jobs[1] || this.jobs[2]) { this._say('ERR busy (a motor block is running)'); return false; }
      this._startJob(0, rL * dir, rR * dir, Math.abs(pct) / 100 * SPD100, dist, secs);
      return true;
    };
    const ratios = (steer) => {
      steer = Math.max(-100, Math.min(100, steer || 0));
      return steer >= 0 ? [1, 1 - steer / 50] : [1 + steer / 50, 1];
    };
    switch (c) {
      case 'mv': {
        if (a.length < 3) break;
        const [rL, rR] = ratios(n[0]);
        if (startMove(rL, rR, this.mvSpeed, n[1], a[2], true)) this._say('OK mv');
        return true;
      }
      case 'mvs': {
        if (a.length < 1) break;
        const [rL, rR] = ratios(n[0]);
        if (startMove(rL, rR, this.mvSpeed, a.length > 1 && n[1] < 0 ? -1 : 1, '', false)) this._say('OK mvs');
        return true;
      }
      case 'tank': case 'tanks': {
        if (a.length < (c === 'tank' ? 4 : 2)) break;
        const m = Math.max(Math.abs(n[0]), Math.abs(n[1]));
        const z = m < 0.5;
        const ok = startMove(z ? 1 : n[0] / m, z ? 1 : n[1] / m, z ? 0 : m, c === 'tank' ? n[2] : 1, a[3], c === 'tank');
        if (ok) this._say(`OK ${c}`);
        return true;
      }
      case 'mvstop': if (this.jobs[0]) this._endJob(0, 0); this._say('OK mvstop'); return true;
      case 'mvspeed': this.mvSpeed = Math.max(-100, Math.min(100, n[0] || 0)); this._say('OK mvspeed'); return true;
      case 'mvrot': this.mvRot = Math.max(0, n[0] || 0); this._say('OK mvrot'); return true;
      case 'mvstopact':
        if (!STOPS.includes(a[0])) this._say('ERR brake|hold|coast'); else { this.mvStop = a[0]; this._say('OK mvstopact'); }
        return true;
      case 'mvgyro': this.mvGyro = n[0] > 0.5; this._say('OK mvgyro'); return true;
      case 'mvreset': this._resetBlocks(); this._say('OK mvreset'); return true;
      case 'mrun': case 'mstart': {
        if (a.length < (c === 'mrun' ? 4 : 2)) break;
        const s = port(a[0]);
        if (s === undefined) { this._say('ERR port A|B'); return true; }
        let d = a[1] === 'ccw' ? -1 : 1;
        if (this.mSpeed[s] < 0) d = -d;
        let dist = -1, secs = 0;
        if (c === 'mrun') {
          const u = a[3];
          if (!['rot', 'deg', 's', 'sec'].includes(u)) { this._say('ERR unit (rot deg s)'); return true; }
          if (n[2] < 0) d = -d;
          [dist, secs] = amount(n[2], u, ROT_CM);
        }
        if (busyGyro()) return true;
        if (this.jobs[0]) { this._say('ERR busy (a movement block is running)'); return true; }
        this._startJob(1 + s, s === 0 ? d : 0, s === 1 ? d : 0, Math.abs(this.mSpeed[s]) / 100 * SPD100, dist, secs);
        this._say(`OK ${c}`);
        return true;
      }
      case 'mstop': {
        const s = port(a[0]);
        if (s === undefined) { this._say('ERR port A|B'); return true; }
        if (this.jobs[1 + s]) this._endJob(1 + s, 0);
        this._say('OK mstop');
        return true;
      }
      case 'mgoto': {
        if (a.length < 2) break;
        const s = port(a[0]);
        if (s === undefined) { this._say('ERR port A|B'); return true; }
        const cur = ((this._relDeg(s) % 360) + 360) % 360;
        const tg = ((n[1] % 360) + 360) % 360;
        const dCw = (tg - cur + 360) % 360;
        let delta = dCw;
        if (a[2] === 'ccw') delta = dCw - 360;
        else if (a[2] !== 'cw' && dCw > 180) delta = dCw - 360;
        if (Math.abs(delta) < 0.5 || Math.abs(delta) > 359.5) {
          this._say('OK mgoto');
          this._say(`RA,${'AB'[s]},0,0.0,0,0.000`);
          return true;
        }
        if (busyGyro()) return true;
        if (this.jobs[0]) { this._say('ERR busy (a movement block is running)'); return true; }
        const d = delta < 0 ? -1 : 1;
        this._startJob(1 + s, s === 0 ? d : 0, s === 1 ? d : 0, Math.abs(this.mSpeed[s]) / 100 * SPD100, Math.abs(delta) / 360 * ROT_CM, 0);
        this._say('OK mgoto');
        return true;
      }
      case 'mspeed': {
        const s = port(a[0]);
        if (s === undefined || a.length < 2) { this._say('ERR port A|B'); return true; }
        this.mSpeed[s] = Math.max(-100, Math.min(100, n[1] || 0)); this._say('OK mspeed');
        return true;
      }
      case 'mstopact': {
        const s = port(a[0]);
        if (s === undefined || !STOPS.includes(a[1])) { this._say('ERR mstopact A|B brake|hold|coast'); return true; }
        this.mStop[s] = a[1]; this._say('OK mstopact');
        return true;
      }
      case 'mreset': {
        const s = port(a[0]);
        if (s === undefined) { this._say('ERR port A|B'); return true; }
        this.wheels[s].zero = this._pos(s); this._say('OK mreset');
        return true;
      }
      case 'mpos': {
        const s = port(a[0]);
        if (s === undefined) { this._say('ERR port A|B'); return true; }
        const rel = this._relDeg(s);
        const pos = ((rel % 360) + 360) % 360;
        this._say(`MP,${'AB'[s]},${rel.toFixed(1)},${pos.toFixed(1)},${(this._speed(s) / SPD100 * 100).toFixed(1)}`);
        this._say('OK mpos');
        return true;
      }
      default: return false;
    }
    this._say(`ERR ${c}: missing arguments`);
    return true;
  }
}
