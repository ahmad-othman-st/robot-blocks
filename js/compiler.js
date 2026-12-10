// Blocks -> program.
// Input: the workspace as Blockly saves it (plain JSON), so this file needs no Blockly and can be tested in Node.
// Output: a program = a tree of commands (see PROGRAM.md). No code is generated.
//
// Program:   { format: 'robot-program', version: 1, main: [stmt, ...] }
// Statement: { op, id, ... }   id = block id, used to highlight the running block
// Expression:{ k, ... }        number, variable, sensor value, arithmetic, comparison, logic

export class CompileError extends Error {
  constructor(msg, blockId) { super(msg); this.blockId = blockId; }
}

const ARITH = { ADD: '+', MINUS: '-', MULTIPLY: '*', DIVIDE: '/', POWER: '^' };
const CMP = { EQ: '=', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' };
const SINGLE = { ROOT: 'sqrt', ABS: 'abs', NEG: 'neg', LN: 'ln', LOG10: 'log10', EXP: 'exp', POW10: 'pow10' };
const ROUND = { ROUND: 'round', ROUNDUP: 'ceil', ROUNDDOWN: 'floor' };

const UNIT = { CM: 'cm', IN: 'in', ROT: 'rot', DEG: 'deg', SEC: 's' };
const PORTS = { L: ['A'], R: ['B'], LR: ['A', 'B'] };
const STOPACT = { BRAKE: 'brake', HOLD: 'hold', COAST: 'coast' };
const WAY = { SHORTEST: 'shortest', CW: 'cw', CCW: 'ccw' };
const MOTOR_REP = { motor_position: 'pos', motor_rel_position: 'rel', motor_speed_value: 'speed' };

// LEGO (SPIKE) ops: which fields are number expressions, and which result line ends them (docs/MOVEMENT_API.md §4-6)
export const LEGO_NUMS = {
  moveFor: ['steer', 'amt'], moveStart: ['steer'], tankFor: ['l', 'r', 'amt'], tankStart: ['l', 'r'],
  moveStop: [], moveSpeed: ['pct'], moveRot: ['cm'], moveStopAct: [], moveGyro: [],
  motorRun: ['amt'], motorGoTo: ['deg'], motorStart: [], motorStop: [], motorSpeed: ['pct'], motorStopAct: [], motorReset: [],
};
export const LEGO_RESULT = { moveFor: 'RM', tankFor: 'RM', motorRun: 'RA', motorGoTo: 'RA' };
export const LEGO_CONTINUOUS = new Set(['moveStart', 'tankStart', 'motorStart']);

// The firmware command(s) of a LEGO op. val(field, sign) gives the number as text.
export function legoCommands(s, val) {
  const each = (f) => s.ports.map(f);
  const rot = s.dir < 0 ? 'ccw' : 'cw';
  switch (s.op) {
    case 'moveFor': return [`mv ${val('steer')} ${val('amt', s.dir)} ${s.unit}`];
    case 'moveStart': return [`mvs ${val('steer')}${s.dir < 0 ? ' -1' : ''}`];
    case 'tankFor': return [`tank ${val('l')} ${val('r')} ${val('amt')} ${s.unit}`];
    case 'tankStart': return [`tanks ${val('l')} ${val('r')}`];
    case 'moveStop': return ['mvstop'];
    case 'moveSpeed': return [`mvspeed ${val('pct')}`];
    case 'moveRot': return [`mvrot ${val('cm')}`];
    case 'moveStopAct': return [`mvstopact ${s.act}`];
    case 'moveGyro': return [`mvgyro ${s.on ? 1 : 0}`];
    case 'motorRun': return each((p) => `mrun ${p} ${rot} ${val('amt')} ${s.unit}`);
    case 'motorGoTo': return each((p) => `mgoto ${p} ${val('deg')} ${s.way}`);
    case 'motorStart': return each((p) => `mstart ${p} ${rot}`);
    case 'motorStop': return each((p) => `mstop ${p}`);
    case 'motorSpeed': return each((p) => `mspeed ${p} ${val('pct')}`);
    case 'motorStopAct': return each((p) => `mstopact ${p} ${s.act}`);
    case 'motorReset': return each((p) => `mreset ${p}`);
  }
  return null;
}

const isDisabled = (b) => b.enabled === false || (Array.isArray(b.disabledReasons) && b.disabledReasons.length > 0);

export function compile(wsJson, { msg = {} } = {}) {
  const blocks = wsJson?.blocks?.blocks || [];
  const varNames = new Map((wsJson?.variables || []).map((v) => [v.id, v.name]));
  const warnings = [];
  const starts = blocks.filter((b) => b.type === 'robot_start' && !isDisabled(b));
  if (!starts.length) throw new CompileError(msg.noStart || 'no start block');
  if (starts.length > 1) warnings.push(msg.manyStarts || 'more than one start block');

  const varName = (field) => {
    const id = field?.id;
    const name = varNames.get(id) ?? field?.name;
    if (name == null) throw new CompileError('unknown variable');
    return name;
  };

  // value input -> expression (a real block wins over its shadow)
  function input(b, name, empty) {
    const slot = b.inputs?.[name];
    const vb = slot?.block || slot?.shadow;
    if (!vb) {
      if (empty) return empty;
      throw new CompileError(`empty slot ${name}`, b.id);
    }
    return expr(vb);
  }

  function expr(b) {
    if (isDisabled(b)) throw new CompileError('disabled block', b.id);
    const f = b.fields || {};
    switch (b.type) {
      case 'math_number': {
        const v = Number(f.NUM);
        if (!Number.isFinite(v)) throw new CompileError('bad number', b.id);
        return { k: 'num', v };
      }
      case 'logic_boolean': return { k: 'bool', v: f.BOOL === 'TRUE' };
      case 'variables_get': return { k: 'var', name: varName(f.VAR) };
      case 'gyro_heading': return { k: 'heading' };
      case 'motor_position': case 'motor_rel_position': case 'motor_speed_value':
        return { k: 'motor', port: f.PORT === 'R' ? 'B' : 'A', what: MOTOR_REP[b.type] };
      case 'sensor_timer': return { k: 'timer' };
      case 'math_modulo': return { k: 'bin', op: '%', a: input(b, 'DIVIDEND'), b: input(b, 'DIVISOR') };
      case 'math_arithmetic': return { k: 'bin', op: ARITH[f.OP] || '+', a: input(b, 'A'), b: input(b, 'B') };
      case 'math_single': return { k: 'fn', f: SINGLE[f.OP] || 'abs', a: input(b, 'NUM') };
      case 'math_round': return { k: 'fn', f: ROUND[f.OP] || 'round', a: input(b, 'NUM') };
      case 'math_random_int': return { k: 'rand', a: input(b, 'FROM'), b: input(b, 'TO') };
      case 'logic_compare': return { k: 'cmp', op: CMP[f.OP] || '=', a: input(b, 'A'), b: input(b, 'B') };
      case 'logic_operation': return { k: f.OP === 'OR' ? 'or' : 'and', a: input(b, 'A'), b: input(b, 'B') };
      case 'logic_negate': return { k: 'not', a: input(b, 'BOOL') };
      default: throw new CompileError(`block not supported yet: ${b.type}`, b.id);
    }
  }

  const ZERO = { k: 'num', v: 0 };
  const dirOf = (f) => (f.DIR === 'BACK' ? -1 : 1);
  const unitOf = (f, def = 'CM') => UNIT[f.UNIT || def] || 'cm';
  const portsOf = (f) => PORTS[f.PORT || 'L'] || ['A'];

  // statement chain (b, b.next.block, ...) -> list
  function chain(b) {
    const out = [];
    for (; b; b = b.next?.block) {
      if (isDisabled(b)) continue;          // disabled blocks are skipped, like in SPIKE
      out.push(statement(b));
    }
    return out;
  }
  const body = (b, name) => chain(b.inputs?.[name]?.block);

  function statement(b) {
    const f = b.fields || {};
    const id = b.id;
    switch (b.type) {
      case 'gyro_drive': return { op: 'drive', id, dir: f.DIR === 'BACK' ? -1 : 1, cm: input(b, 'CM') };
      case 'gyro_turn': return { op: 'turn', id, dir: f.DIR === 'RIGHT' ? -1 : 1, deg: input(b, 'DEG'), type: Number(f.TYPE || 0) };
      case 'gyro_turn_to': return { op: 'turnTo', id, deg: input(b, 'DEG'), type: Number(f.TYPE || 0) };
      case 'gyro_set_heading': return { op: 'setHeading', id, deg: input(b, 'DEG') };
      case 'gyro_drive_speed': return { op: 'driveSpeed', id, v: input(b, 'V') };
      case 'gyro_turn_speed': return { op: 'turnSpeed', id, w: input(b, 'W') };
      case 'gyro_assist': return { op: 'moveGyro', id, on: f.ON !== '0' };
      // SPIKE movement
      case 'move_for': return { op: 'moveFor', id, steer: ZERO, dir: dirOf(f), amt: input(b, 'AMT'), unit: unitOf(f) };
      case 'move_start': return { op: 'moveStart', id, steer: ZERO, dir: dirOf(f) };
      case 'move_steer': return { op: 'moveFor', id, steer: input(b, 'STEER'), dir: 1, amt: input(b, 'AMT'), unit: unitOf(f) };
      case 'move_steer_start': return { op: 'moveStart', id, steer: input(b, 'STEER'), dir: 1 };
      case 'move_tank': return { op: 'tankFor', id, l: input(b, 'L'), r: input(b, 'R'), amt: input(b, 'AMT'), unit: unitOf(f) };
      case 'move_tank_start': return { op: 'tankStart', id, l: input(b, 'L'), r: input(b, 'R') };
      case 'move_stop': return { op: 'moveStop', id };
      case 'move_speed': return { op: 'moveSpeed', id, pct: input(b, 'PCT') };
      case 'move_rotation': return { op: 'moveRot', id, cm: input(b, 'CM') };
      case 'move_stop_action': return { op: 'moveStopAct', id, act: STOPACT[f.ACT] || 'brake' };
      // SPIKE motors (A = left wheel, B = right wheel)
      case 'motor_run_for': return { op: 'motorRun', id, ports: portsOf(f), dir: dirOf(f), amt: input(b, 'AMT'), unit: unitOf(f, 'ROT') };
      case 'motor_go_to': return { op: 'motorGoTo', id, ports: portsOf(f), deg: input(b, 'DEG'), way: WAY[f.WAY] || 'shortest' };
      case 'motor_start': return { op: 'motorStart', id, ports: portsOf(f), dir: dirOf(f) };
      case 'motor_stop': return { op: 'motorStop', id, ports: portsOf(f) };
      case 'motor_speed': return { op: 'motorSpeed', id, ports: portsOf(f), pct: input(b, 'PCT') };
      case 'motor_stop_action': return { op: 'motorStopAct', id, ports: portsOf(f), act: STOPACT[f.ACT] || 'brake' };
      case 'motor_reset_pos': return { op: 'motorReset', id, ports: portsOf(f) };
      case 'sensor_reset_timer': return { op: 'resetTimer', id };
      // My Blocks: run the steps of a "define" block with these input values (an empty input = 0)
      case 'procedures_callnoreturn': {
        const name = b.extraState?.name ?? f.NAME;
        if (!procNames.has(name)) throw new CompileError(`${msg.noDefine || 'no define block for'} "${name}"`, id);
        const n = (b.extraState?.params || []).length;
        const args = [];
        for (let i = 0; i < n; i++) args.push(input(b, `ARG${i}`, { k: 'num', v: 0 }));
        return { op: 'call', id, name, args };
      }
      case 'robot_wait': return { op: 'wait', id, s: input(b, 'SEC') };
      case 'robot_wait_until': return { op: 'waitUntil', id, cond: input(b, 'COND') };
      case 'robot_forever': return { op: 'forever', id, body: body(b, 'DO') };
      case 'robot_stop_program': return { op: 'stop', id };
      case 'controls_repeat_ext': return { op: 'repeat', id, n: input(b, 'TIMES'), body: body(b, 'DO') };
      case 'controls_repeat': return { op: 'repeat', id, n: { k: 'num', v: Number(f.TIMES) }, body: body(b, 'DO') };
      case 'controls_whileUntil':
        return { op: 'while', id, until: f.MODE === 'UNTIL', cond: input(b, 'BOOL'), body: body(b, 'DO') };
      case 'controls_if': {
        const n = (b.extraState?.elseIfCount || 0) + 1;
        const branches = [];
        for (let i = 0; i < n; i++) branches.push({ cond: input(b, `IF${i}`), body: body(b, `DO${i}`) });
        return { op: 'if', id, branches, else: b.extraState?.hasElse ? body(b, 'ELSE') : null };
      }
      case 'variables_set': return { op: 'setVar', id, name: varName(f.VAR), value: input(b, 'VALUE') };
      case 'math_change': return { op: 'changeVar', id, name: varName(f.VAR), by: input(b, 'DELTA') };
      default: throw new CompileError(`block not supported yet: ${b.type}`, id);
    }
  }

  // My Blocks: every enabled "define" block becomes a procedure: { params: [names], body: [stmt] }
  const defBlocks = blocks.filter((b) => b.type === 'procedures_defnoreturn' && !isDisabled(b));
  const procNames = new Set(defBlocks.map((b) => b.fields?.NAME));
  const procs = {};
  for (const d of defBlocks) {
    const params = (d.extraState?.params || []).map((p) => varNames.get(p.id) ?? p.name);
    procs[d.fields.NAME] = { id: d.id, params, body: body(d, 'STACK') };
  }

  const main = chain(starts[0].next?.block);
  const program = { format: 'robot-program', version: 1, main };
  if (defBlocks.length) program.procs = procs;
  return { program, warnings };
}

// ---------- program -> readable command listing (the "Commands" tab) ----------
export function exprText(e) {
  switch (e.k) {
    case 'num': return fmt(e.v);
    case 'bool': return e.v ? 'true' : 'false';
    case 'var': return e.name;
    case 'heading': return 'heading';
    case 'motor': return `motor ${e.port} ${e.what}`;
    case 'timer': return 'timer';
    case 'bin': return `(${exprText(e.a)} ${e.op} ${exprText(e.b)})`;
    case 'cmp': return `${exprText(e.a)} ${e.op} ${exprText(e.b)}`;
    case 'and': case 'or': return `(${exprText(e.a)} ${e.k} ${exprText(e.b)})`;
    case 'not': return `not ${exprText(e.a)}`;
    case 'fn': return `${e.f}(${exprText(e.a)})`;
    case 'rand': return `random(${exprText(e.a)}, ${exprText(e.b)})`;
    default: return '?';
  }
}

export function fmt(v) {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

// numbers known now: print the exact command; otherwise print the expression in { }
function signed(dir, e) {
  if (e.k === 'num') return fmt(dir * e.v);
  return dir < 0 ? `-{${exprText(e)}}` : `{${exprText(e)}}`;
}
const arg = (e) => (e.k === 'num' ? fmt(e.v) : `{${exprText(e)}}`);

export function programText(program, { autoHzNote = 'auto', endNote = 'end' } = {}) {
  const lines = [`x; hz; mvreset   # ${autoHzNote}`];
  let v = '0', w = '0';  // speeds known so far (0 = robot default)
  const speedArgs = (sp, extra) => {
    if (sp === '0' && !extra) return '';
    return ` ${sp}${extra ? ` ${extra}` : ''}`;
  };
  function walk(list, ind) {
    const p = '  '.repeat(ind);
    for (const s of list) {
      switch (s.op) {
        case 'drive': lines.push(`${p}d ${signed(s.dir, s.cm)}${v === '0' ? '' : ` ${v}`}`); break;
        case 'turn': lines.push(`${p}t ${signed(s.dir, s.deg)}${speedArgs(w, s.type ? String(s.type) : '')}`); break;
        case 'turnTo': lines.push(`${p}th ${arg(s.deg)}${speedArgs(w, s.type ? String(s.type) : '')}`); break;
        case 'setHeading': lines.push(`${p}hz ${arg(s.deg)}`); break;
        case 'driveSpeed': v = arg(s.v); lines.push(`${p}# drive speed = ${v} cm/s`); break;
        case 'turnSpeed': w = arg(s.w); lines.push(`${p}# turn speed = ${w} deg/s`); break;
        case 'wait': lines.push(`${p}wait ${arg(s.s)} s`); break;
        case 'waitUntil': lines.push(`${p}wait until ${exprText(s.cond)}`); break;
        case 'repeat': lines.push(`${p}repeat ${arg(s.n)}:`); walk(s.body, ind + 1); break;
        case 'forever': lines.push(`${p}forever:`); walk(s.body, ind + 1); break;
        case 'while': lines.push(`${p}${s.until ? 'repeat until' : 'while'} ${exprText(s.cond)}:`); walk(s.body, ind + 1); break;
        case 'if':
          s.branches.forEach((br, i) => { lines.push(`${p}${i ? 'else if' : 'if'} ${exprText(br.cond)}:`); walk(br.body, ind + 1); });
          if (s.else) { lines.push(`${p}else:`); walk(s.else, ind + 1); }
          break;
        case 'setVar': lines.push(`${p}${s.name} = ${exprText(s.value)}`); break;
        case 'changeVar': lines.push(`${p}${s.name} += ${exprText(s.by)}`); break;
        case 'stop': lines.push(`${p}stop`); break;
        case 'resetTimer': lines.push(`${p}reset timer`); break;
        case 'call': lines.push(`${p}${s.name}(${s.args.map(exprText).join(', ')})`); break;
        default: {
          const cmds = legoCommands(s, (f, sign = 1) => signed(sign, s[f]));
          if (cmds) cmds.forEach((c) => lines.push(`${p}${c}`));
          else lines.push(`${p}? ${s.op}`);
        }
      }
    }
  }
  walk(program.main, 0);
  lines.push(`x               # ${endNote}`);
  for (const [name, pr] of Object.entries(program.procs || {})) {
    lines.push('', `define ${name}(${pr.params.join(', ')}):`);
    walk(pr.body, 1);
  }
  return lines.join('\n');
}
