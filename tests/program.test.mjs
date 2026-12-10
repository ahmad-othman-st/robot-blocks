// node --test tests/   (npm test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, programText, CompileError } from '../js/compiler.js';
import { Runner } from '../js/runner.js';
import { SimLink } from '../js/sim.js';
import { EXAMPLE } from '../js/blocks.js';
import { ProjectStore, memoryBackend } from '../js/projects.js';

// tiny helpers to build Blockly-like JSON
const n = (v) => ({ shadow: { type: 'math_number', fields: { NUM: v } } });
const chain = (...bs) => {
  for (let i = bs.length - 2; i >= 0; i--) bs[i].next = { block: bs[i + 1] };
  return bs[0];
};
const ws = (...bs) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'robot_start', id: 'start', next: { block: chain(...bs) } }] } });
const drive = (cm, dir = 'FWD') => ({ type: 'gyro_drive', id: `d${cm}`, fields: { DIR: dir }, inputs: { CM: n(cm) } });
const turn = (deg, dir = 'LEFT', type = '0') => ({ type: 'gyro_turn', id: `t${deg}`, fields: { DIR: dir, TYPE: type }, inputs: { DEG: n(deg) } });

async function runOn(program, { stopAfterMs } = {}) {
  const link = new SimLink({ timeScale: 0.01 });
  const sent = [];
  link.onSend = (l) => sent.push(l);
  await link.connect();
  const r = new Runner(link);
  if (stopAfterMs) setTimeout(() => r.stop(), stopAfterMs);
  const how = await r.run(program);
  return { how, sent, link };
}

test('example square compiles to a command listing', () => {
  const { program } = compile(EXAMPLE);
  assert.equal(program.main[0].op, 'repeat');
  const text = programText(program);
  assert.match(text, /^x; hz; mvreset/);
  assert.match(text, /repeat 4:\n {2}d 40\n {2}t 90/);
});

test('no start block is an error', () => {
  assert.throws(() => compile({ blocks: { blocks: [drive(10)] } }), CompileError);
});

test('disabled blocks are skipped, unsupported or empty blocks are errors', () => {
  const off = { type: 'move_for', id: 'm', disabledReasons: ['MANUALLY_DISABLED'], fields: {}, inputs: {} };
  const { program } = compile(ws(drive(10), off, drive(20)));
  assert.deepEqual(program.main.map((s) => s.op), ['drive', 'drive']);
  const empty = { type: 'move_for', id: 'm2', fields: {}, inputs: {} };
  assert.throws(() => compile(ws(empty)), (e) => e instanceof CompileError && e.blockId === 'm2');
  const unknown = { type: 'nope', id: 'm3' };
  assert.throws(() => compile(ws(unknown)), (e) => e instanceof CompileError && e.blockId === 'm3');
});

test('runner sends the square as commands', async () => {
  const { program } = compile(EXAMPLE);
  const { how, sent } = await runOn(program);
  assert.equal(how, 'finished');
  assert.deepEqual(sent, ['x', 'hz', 'mvreset', ...Array(4).fill(['d 40', 't 90']).flat(), 'x']);
});

test('speeds, backward, right pivot and absolute turn', async () => {
  const speed = { type: 'gyro_drive_speed', id: 'v', inputs: { V: n(35) } };
  const tspeed = { type: 'gyro_turn_speed', id: 'w', inputs: { W: n(120) } };
  const to = { type: 'gyro_turn_to', id: 'th', fields: { TYPE: '0' }, inputs: { DEG: n(180) } };
  const { program } = compile(ws(drive(10, 'BACK'), turn(90, 'RIGHT', '1'), speed, tspeed, drive(20), to));
  const { sent } = await runOn(program);
  assert.deepEqual(sent.slice(3, -1), ['d -10', 't -90 0 1', 'd 20 35', 'th 180 120']);
});

test('variables, if and the heading sensor', async () => {
  const set = { type: 'variables_set', id: 's', fields: { VAR: { id: 'v1' } }, inputs: { VALUE: n(15) } };
  const get = { block: { type: 'variables_get', fields: { VAR: { id: 'v1' } } } };
  const d = { type: 'gyro_drive', id: 'dv', fields: { DIR: 'FWD' }, inputs: { CM: { ...n(1), ...get } } };
  const cond = { block: { type: 'logic_compare', fields: { OP: 'GT' }, inputs: { A: { block: { type: 'gyro_heading' } }, B: n(45) } } };
  const iff = { type: 'controls_if', id: 'if', inputs: { IF0: cond, DO0: { block: drive(99) } }, extraState: { hasElse: true } };
  iff.inputs.ELSE = { block: drive(11) };
  const json = ws(set, d, turn(90), iff);
  json.variables = [{ name: 'len', id: 'v1' }];
  const { program } = compile(json);
  assert.match(programText(program), /len = 15\nd \{len\}/);
  const { sent } = await runOn(program);
  assert.deepEqual(sent.slice(3, -1), ['d 15', 't 90', 'h', 'd 99']);
});

test('stop during a move stops the program and the robot', async () => {
  const forever = { type: 'robot_forever', id: 'f', inputs: { DO: { block: drive(500) } } };
  const { how, sent } = await runOn(compile(ws(forever)).program, { stopAfterMs: 50 });
  assert.equal(how, 'stopped');
  assert.equal(sent.at(-1), 'x');
});

// ---------- SPIKE Movement / Motors ----------
const blk = (type, fields = {}, inputs = {}) => ({ type, id: `${type}${Math.random()}`, fields, inputs });
const nums = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, n(v)]));

test('SPIKE movement blocks send the LEGO commands and wait for RM', async () => {
  const prog = ws(
    blk('move_speed', {}, nums({ PCT: 40 })),
    blk('move_for', { DIR: 'FWD', UNIT: 'CM' }, nums({ AMT: 10 })),
    blk('move_for', { DIR: 'BACK', UNIT: 'ROT' }, nums({ AMT: 1 })),
    blk('move_steer', { UNIT: 'DEG' }, nums({ STEER: 30, AMT: 360 })),
    blk('move_tank', { UNIT: 'SEC' }, nums({ L: 50, R: -50, AMT: 0.5 })),
    blk('move_rotation', {}, nums({ CM: 17.5 })),
    blk('move_stop_action', { ACT: 'HOLD' }),
    blk('gyro_assist', { ON: '0' }),
  );
  const { program } = compile(prog);
  const { how, sent, link } = await runOn(program);
  assert.equal(how, 'finished');
  assert.deepEqual(sent.slice(3, -1), [
    'mvspeed 40', 'mv 0 10 cm', 'mv 0 -1 rot', 'mv 30 360 deg', 'tank 50 -50 0.5 s',
    'mvrot 17.5', 'mvstopact hold', 'mvgyro 0',
  ]);
  // 10 cm forward and 1 rotation back: the straight blocks end near -10.72 cm on both wheels
  assert.ok(Math.abs(link._pos(0) - link._pos(1)) > 1, 'steering / tank turned the robot');
  assert.match(programText(program), /mv 0 -1 rot\nmv 30 360 deg\ntank 50 -50 0.5 s/);
});

test('start moving runs until stop moving; program end sends x', async () => {
  const prog = ws(
    blk('move_start', { DIR: 'BACK' }),
    blk('robot_wait', {}, nums({ SEC: 0.05 })),
    blk('move_steer_start', {}, nums({ STEER: -20 })),
    blk('move_tank_start', {}, nums({ L: 30, R: 60 })),
    blk('move_stop'),
  );
  const { sent } = await runOn(compile(prog).program);
  assert.deepEqual(sent.slice(3), ['mvs 0 -1', 'mvs -20', 'tanks 30 60', 'mvstop', 'x']);
});

test('SPIKE motor blocks: A+B sends two commands and waits for both RA lines', async () => {
  const prog = ws(
    blk('motor_speed', { PORT: 'LR' }, nums({ PCT: 100 })),
    blk('motor_run_for', { PORT: 'LR', DIR: 'FWD', UNIT: 'ROT' }, nums({ AMT: 1 })),
    blk('motor_run_for', { PORT: 'R', DIR: 'BACK', UNIT: 'DEG' }, nums({ AMT: 90 })),
    blk('motor_go_to', { PORT: 'L', WAY: 'SHORTEST' }, nums({ DEG: 90 })),
    blk('motor_stop_action', { PORT: 'L', ACT: 'COAST' }),
    blk('motor_reset_pos', { PORT: 'R' }),
    blk('motor_start', { PORT: 'L', DIR: 'BACK' }),
    blk('motor_stop', { PORT: 'L' }),
  );
  const { how, sent } = await runOn(compile(prog).program);
  assert.equal(how, 'finished');
  assert.deepEqual(sent.slice(3, -1), [
    'mspeed A 100', 'mspeed B 100', 'mrun A cw 1 rot', 'mrun B cw 1 rot', 'mrun B ccw 90 deg',
    'mgoto A 90 shortest', 'mstopact A coast', 'mreset B', 'mstart A ccw', 'mstop A',
  ]);
});

test('motor position reporters read mpos; timer and modulo work', async () => {
  const set = (id, value) => ({ type: 'variables_set', id: `s${id}`, fields: { VAR: { id } }, inputs: { VALUE: value } });
  const rep = (type, port) => ({ block: { type, fields: { PORT: port } } });
  const prog = ws(
    blk('motor_run_for', { PORT: 'L', DIR: 'FWD', UNIT: 'DEG' }, nums({ AMT: 450 })),
    set('p', rep('motor_position', 'L')),
    set('r', rep('motor_rel_position', 'L')),
    set('t', { block: { type: 'sensor_timer' } }),
    set('m', { block: { type: 'math_modulo', inputs: nums({ DIVIDEND: -7, DIVISOR: 3 }) } }),
  );
  prog.variables = ['p', 'r', 't', 'm'].map((id) => ({ id, name: id }));
  const link = new SimLink({ timeScale: 0.01 });
  const sent = [];
  link.onSend = (l) => sent.push(l);
  await link.connect();
  const r = new Runner(link);
  await r.run(compile(prog).program);
  assert.ok(sent.includes('mpos A'));
  assert.ok(Math.abs(r.vars.get('r') - 450) < 2, `relative ${r.vars.get('r')}`);
  assert.ok(Math.abs(r.vars.get('p') - 90) < 2, `position ${r.vars.get('p')}`);
  assert.ok(r.vars.get('t') >= 0);
  assert.equal(r.vars.get('m'), 2);
});

test('a LEGO block during a gyro move is refused by the simulator like the firmware', async () => {
  const link = new SimLink({ timeScale: 0.01 });
  await link.connect();
  await link.request('d 50');
  await assert.rejects(link.request('mv 0 10 cm'), /busy/);
  await link.request('x');
  await link.request('mstart A cw');
  await assert.rejects(link.request('mv 0 10 cm'), /motor block is running/);
  await link.request('x');
});

// ---------- project library ----------
test('project library: newest first, unique names, duplicate, rename, delete', async () => {
  const st = new ProjectStore(memoryBackend());
  const a = await st.create({ name: 'My program', workspace: EXAMPLE });
  await new Promise((r) => setTimeout(r, 5));
  const b = await st.create({ name: 'My program' });
  assert.equal(b.name, 'My program 2');
  assert.deepEqual((await st.list()).map((p) => p.id), [b.id, a.id]);
  await new Promise((r) => setTimeout(r, 5));
  const c = await st.duplicate(a.id, '(copy)');
  assert.equal(c.name, 'My program (copy)');
  assert.deepEqual(c.workspace, EXAMPLE);
  assert.notEqual(c.id, a.id);
  await st.rename(b.id, 'Mission 2');
  assert.equal((await st.list())[0].name, 'Mission 2');
  await st.remove(a.id);
  assert.deepEqual((await st.list()).map((p) => p.name).sort(), ['Mission 2', 'My program (copy)']);
});

// ---------- My Blocks ----------
test('My Blocks: define with inputs, call with values, inputs hide globals, empty input = 0', async () => {
  const side = { type: 'variables_get', fields: { VAR: { id: 'vs' } } };
  const def = {
    type: 'procedures_defnoreturn', id: 'def', fields: { NAME: 'square side' },
    extraState: { params: [{ name: 'side', id: 'vs' }, { name: 'turns', id: 'vt' }] },
    inputs: {
      STACK: {
        block: {
          type: 'controls_repeat_ext', id: 'rep',
          inputs: {
            TIMES: { block: { type: 'math_arithmetic', fields: { OP: 'ADD' }, inputs: { A: { block: { type: 'variables_get', fields: { VAR: { id: 'vt' } } } }, B: n(2) } } },
            DO: { block: { type: 'gyro_drive', id: 'dd', fields: { DIR: 'FWD' }, inputs: { CM: { ...n(1), block: side } } } },
          },
        },
      },
    },
  };
  const call = (id, ...args) => ({
    type: 'procedures_callnoreturn', id, extraState: { name: 'square side', params: ['side', 'turns'] },
    inputs: Object.fromEntries(args.map((a, i) => [`ARG${i}`, a])),
  });
  const setSide = { type: 'variables_set', id: 'g', fields: { VAR: { id: 'vs' } }, inputs: { VALUE: n(99) } };
  const json = ws(setSide, call('c1', n(30), n(0)), call('c2', n(12)), { type: 'gyro_drive', id: 'after', fields: { DIR: 'FWD' }, inputs: { CM: { ...n(1), block: side } } });
  json.blocks.blocks.push(def);
  json.variables = [{ name: 'side', id: 'vs' }, { name: 'turns', id: 'vt' }];
  const { program } = compile(json);
  assert.deepEqual(program.procs['square side'].params, ['side', 'turns']);
  assert.match(programText(program), /square side\(30, 0\)[\s\S]*define square side\(side, turns\):\n {2}repeat \{\(turns \+ 2\)\}:\n {4}d \{side\}/);
  const { sent } = await runOn(program);
  // call 1: 2 drives of 30; call 2: turns empty = 0 -> 2 drives of 12; after: the global side = 99
  assert.deepEqual(sent.slice(3, -1), ['d 30', 'd 30', 'd 12', 'd 12', 'd 99']);
});

test('My Blocks: a call without its define block is an error; endless self-call stops', async () => {
  const lone = { type: 'procedures_callnoreturn', id: 'lone', extraState: { name: 'ghost' } };
  assert.throws(() => compile(ws(lone)), (e) => e instanceof CompileError && e.blockId === 'lone');
  const self = { type: 'procedures_callnoreturn', id: 'self', extraState: { name: 'loop' } };
  const def = { type: 'procedures_defnoreturn', id: 'd', fields: { NAME: 'loop' }, inputs: { STACK: { block: self } } };
  const json = ws({ ...self, id: 'start-call' });
  json.blocks.blocks.push(def);
  const link = new SimLink({ timeScale: 0.01 });
  await link.connect();
  await assert.rejects(new Runner(link).run(compile(json).program), /too many/);
});
