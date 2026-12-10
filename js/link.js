// Connection to the robot. Every link speaks the same text protocol, one line per command/answer:
//   site -> robot:  "d 40", "t 90 0 1", "hz", "h", "x", ...
//   robot -> site:  "OK d", "ERR ...", "R,..." (drive result), "RT,..." (turn result), "H,..." , "E,..." ...
// Links: SerialLink (USB or the Bluetooth COM port, Web Serial), SimLink (sim.js). BLE comes later.

export class LinkLost extends Error {}
export class LinkTimeout extends Error {}

export class LineLink {
  constructor(name) {
    this.name = name;
    this.connected = false;
    this.onLine = null;      // (line) => void   every received line, for the log
    this.onSend = null;      // (line) => void   every sent line, for the log
    this.onClose = null;     // (reason) => void
    this._waiters = [];
  }

  _receive(line) {
    this.onLine?.(line);
    for (const w of [...this._waiters]) {
      if (w.pred(line)) { this._drop(w); w.resolve(line); }
    }
  }
  _drop(w) { clearTimeout(w.timer); this._waiters = this._waiters.filter((x) => x !== w); }

  // Wait for a line that matches pred. Register BEFORE sending the command that causes it.
  waitLine(pred, ms, what = 'line') {
    let w;
    const promise = new Promise((resolve, reject) => {
      w = { pred, resolve, reject };
      w.timer = ms > 0 ? setTimeout(() => { this._drop(w); reject(new LinkTimeout(what)); }, ms) : null;
      this._waiters.push(w);
    });
    promise.cancel = () => { this._drop(w); };
    promise.catch(() => {});   // the caller decides whether to await it
    return promise;
  }

  _closed(reason) {
    if (!this.connected) return;
    this.connected = false;
    for (const w of [...this._waiters]) { this._drop(w); w.reject(new LinkLost(reason || 'closed')); }
    this.onClose?.(reason);
  }

  async send(line) {
    if (!this.connected) throw new LinkLost('not connected');
    this.onSend?.(line);
    await this._write(line + '\n');
  }

  // Send a command and wait for "OK <cmd>" (or "ERR ..."). Returns the lines received meanwhile.
  async request(line, ms = 3000) {
    const c = line.trim().split(/[\s,]+/)[0];
    const got = [];
    const p = this.waitLine((l) => { got.push(l); return l === `OK ${c}` || l.startsWith(`OK ${c} `) || l.startsWith('ERR'); }, ms, line);
    try {
      await this.send(line);
    } catch (e) { p.cancel(); throw e; }
    const last = await p;
    if (last.startsWith('ERR')) throw new Error(`${line}: ${last}`);
    return got;
  }
}

const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

export class SerialLink extends LineLink {
  static supported() { return 'serial' in navigator; }

  constructor() { super('serial'); this.port = null; this._reader = null; this._buf = ''; }

  async connect() {
    let port;
    try {
      // also lists Bluetooth serial (SPP) devices in Chrome 117+ on Windows
      port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID] });
    } catch (e) {
      if (e.name !== 'TypeError') throw e;
      port = await navigator.serial.requestPort();
    }
    await port.open({ baudRate: 115200 });
    // ESP32 DevKit: DTR/RTS drive the reset circuit. Release both so the robot keeps running.
    try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch { /* BT ports have no signals */ }
    this.port = port;
    const info = port.getInfo?.() || {};
    this.name = info.bluetoothServiceClassId ? 'Bluetooth' : (info.usbVendorId ? 'USB' : 'COM');
    this.connected = true;
    this._onDisconnect = (ev) => { if (ev.target === port) this._closed('unplugged'); };
    navigator.serial.addEventListener('disconnect', this._onDisconnect);
    this._readLoop();
  }

  async _readLoop() {
    const dec = new TextDecoder();
    try {
      while (this.port?.readable && this.connected) {
        this._reader = this.port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this._reader.read();
            if (done) break;
            this._buf += dec.decode(value, { stream: true });
            let i;
            while ((i = this._buf.indexOf('\n')) >= 0) {
              const line = this._buf.slice(0, i).replace(/\r$/, '');
              this._buf = this._buf.slice(i + 1);
              if (line) this._receive(line);
            }
          }
        } finally {
          this._reader.releaseLock();
          this._reader = null;
        }
      }
    } catch (e) {
      this._closed(e.message);
      return;
    }
    this._closed('closed');
  }

  async _write(text) {
    const w = this.port.writable.getWriter();
    try { await w.write(new TextEncoder().encode(text)); } finally { w.releaseLock(); }
  }

  async disconnect() {
    const port = this.port;
    this.connected = false;
    navigator.serial.removeEventListener('disconnect', this._onDisconnect);
    try { await this._reader?.cancel(); } catch { /* already gone */ }
    try { await port?.close(); } catch { /* already gone */ }
    this.port = null;
    for (const w of [...this._waiters]) { this._drop(w); w.reject(new LinkLost('closed')); }
    this.onClose?.('closed');
  }
}
