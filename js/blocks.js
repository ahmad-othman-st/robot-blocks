// Our own blocks and the toolbox (block palette).
// The blocks only DESCRIBE a program. compiler.js turns them into a command list.
// Movement / Motors copy the SPIKE app blocks; they run on the firmware's LEGO engine (docs/MOVEMENT_API.md §4).
// Gyro is our own category (precise moves, angle from the gyro).
import { T } from './i18n.js';

export const COLORS = {
  events: '#FFBF00',
  control: '#FFAB19',
  gyro: '#0FA89A',
  movement: '#E85DB2',
  motors: '#2E8BEA',
  sensors: '#56B847',
  operators: '#59C059',
  variables: '#FF8C1A',
  myblocks: '#FF6680',
};

const NUM = 'Number';
const drop = (name, options) => ({ type: 'field_dropdown', name, options });
const dirDrop = () => drop('DIR', [[T.bForward, 'FWD'], [T.bBackward, 'BACK']]);
const motorDirDrop = () => drop('DIR', [[T.bCw, 'FWD'], [T.bCcw, 'BACK']]);
const turnDirDrop = () => drop('DIR', [[T.bLeft, 'LEFT'], [T.bRight, 'RIGHT']]);
const typeDrop = () => drop('TYPE', [[T.bSpin, '0'], [T.bPivotFwd, '1'], [T.bPivotBack, '2']]);
const unitDrop = () => drop('UNIT', [[T.uCm, 'CM'], [T.uIn, 'IN'], [T.uRot, 'ROT'], [T.uDeg, 'DEG'], [T.uSec, 'SEC']]);
const motorUnitDrop = () => drop('UNIT', [[T.uRot, 'ROT'], [T.uDeg, 'DEG'], [T.uSec, 'SEC']]);
const motorDrop = () => drop('PORT', [[T.mLeft, 'L'], [T.mRight, 'R'], [T.mBoth, 'LR']]);
const oneMotorDrop = () => drop('PORT', [[T.mLeft, 'L'], [T.mRight, 'R']]);
const stopActDrop = () => drop('ACT', [[T.sBrake, 'BRAKE'], [T.sHold, 'HOLD'], [T.sCoast, 'COAST']]);
const gotoDrop = () => drop('WAY', [[T.wShortest, 'SHORTEST'], [T.wCw, 'CW'], [T.wCcw, 'CCW']]);
const onOffDrop = () => drop('ON', [[T.bOn, '1'], [T.bOff, '0']]);
const val = (name, check = NUM) => ({ type: 'input_value', name, check });
const stmt = (extra) => ({ previousStatement: null, nextStatement: null, ...extra });
const rep = (extra) => ({ output: NUM, ...extra });

export function defineBlocks() {
  // "when program starts" gets a rounded hat like SPIKE's event blocks
  if (!Blockly.Extensions.isRegistered('rb_hat')) {
    Blockly.Extensions.register('rb_hat', function () { this.hat = 'cap'; });
  }
  const c = COLORS;

  Blockly.defineBlocksWithJsonArray([
    // ---------- events / control ----------
    { type: 'robot_start', message0: T.bStart, nextStatement: null, colour: c.events, extensions: ['rb_hat'] },
    stmt({ type: 'robot_wait', message0: T.bWait, args0: [val('SEC')], inputsInline: true, colour: c.control }),
    stmt({ type: 'robot_wait_until', message0: T.bWaitUntil, args0: [val('COND', 'Boolean')], colour: c.control }),
    {
      type: 'robot_forever', message0: T.bForever, message1: '%1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null, colour: c.control,
    },
    { type: 'robot_stop_program', message0: T.bStopProgram, previousStatement: null, colour: c.control },

    // ---------- gyro (our own) ----------
    stmt({ type: 'gyro_drive', message0: T.bGyroDrive, args0: [dirDrop(), val('CM')], inputsInline: true, colour: c.gyro, tooltip: T.tipGyroDrive }),
    stmt({ type: 'gyro_turn', message0: T.bGyroTurn, args0: [turnDirDrop(), val('DEG'), typeDrop()], inputsInline: true, colour: c.gyro, tooltip: T.tipGyroTurn }),
    stmt({ type: 'gyro_turn_to', message0: T.bGyroTurnTo, args0: [val('DEG'), typeDrop()], inputsInline: true, colour: c.gyro, tooltip: T.tipGyroTurnTo }),
    stmt({ type: 'gyro_set_heading', message0: T.bSetHeading, args0: [val('DEG')], inputsInline: true, colour: c.gyro, tooltip: T.tipSetHeading }),
    stmt({ type: 'gyro_drive_speed', message0: T.bDriveSpeed, args0: [val('V')], inputsInline: true, colour: c.gyro, tooltip: T.tipDriveSpeed }),
    stmt({ type: 'gyro_turn_speed', message0: T.bTurnSpeed, args0: [val('W')], inputsInline: true, colour: c.gyro, tooltip: T.tipSpeed }),
    stmt({ type: 'gyro_assist', message0: T.bGyroAssist, args0: [onOffDrop()], colour: c.gyro, tooltip: T.tipGyroAssist }),
    rep({ type: 'gyro_heading', message0: T.bHeading, colour: c.gyro, tooltip: T.tipHeading }),

    // ---------- Movement (SPIKE) ----------
    stmt({ type: 'move_for', message0: T.bMoveFor, args0: [dirDrop(), val('AMT'), unitDrop()], inputsInline: true, colour: c.movement, tooltip: T.tipMoveFor }),
    stmt({ type: 'move_start', message0: T.bStartMoving, args0: [dirDrop()], colour: c.movement, tooltip: T.tipStart }),
    stmt({ type: 'move_steer', message0: T.bSteer, args0: [val('STEER'), val('AMT'), unitDrop()], inputsInline: true, colour: c.movement, tooltip: T.tipSteer }),
    stmt({ type: 'move_steer_start', message0: T.bSteerStart, args0: [val('STEER')], inputsInline: true, colour: c.movement, tooltip: T.tipSteer }),
    stmt({ type: 'move_tank', message0: T.bTank, args0: [val('L'), val('R'), val('AMT'), unitDrop()], inputsInline: true, colour: c.movement, tooltip: T.tipTank }),
    stmt({ type: 'move_tank_start', message0: T.bTankStart, args0: [val('L'), val('R')], inputsInline: true, colour: c.movement, tooltip: T.tipTank }),
    stmt({ type: 'move_stop', message0: T.bStopMoving, colour: c.movement }),
    stmt({ type: 'move_speed', message0: T.bMoveSpeed, args0: [val('PCT')], inputsInline: true, colour: c.movement }),
    stmt({ type: 'move_rotation', message0: T.bMotorRot, args0: [val('CM')], inputsInline: true, colour: c.movement, tooltip: T.tipMotorRot }),
    stmt({ type: 'move_stop_action', message0: T.bMoveStopAct, args0: [stopActDrop()], colour: c.movement }),

    // ---------- Motors (SPIKE) ----------
    stmt({ type: 'motor_run_for', message0: T.bMotorRun, args0: [motorDrop(), motorDirDrop(), val('AMT'), motorUnitDrop()], inputsInline: true, colour: c.motors, tooltip: T.tipMotors }),
    stmt({ type: 'motor_go_to', message0: T.bMotorGoTo, args0: [motorDrop(), val('DEG'), gotoDrop()], inputsInline: true, colour: c.motors, tooltip: T.tipGoTo }),
    stmt({ type: 'motor_start', message0: T.bMotorStart, args0: [motorDrop(), motorDirDrop()], colour: c.motors }),
    stmt({ type: 'motor_stop', message0: T.bMotorStop, args0: [motorDrop()], colour: c.motors }),
    stmt({ type: 'motor_speed', message0: T.bMotorSpeed, args0: [motorDrop(), val('PCT')], inputsInline: true, colour: c.motors }),
    stmt({ type: 'motor_stop_action', message0: T.bMotorStopAct, args0: [motorDrop(), stopActDrop()], colour: c.motors }),
    stmt({ type: 'motor_reset_pos', message0: T.bMotorReset, args0: [motorDrop()], colour: c.motors }),
    rep({ type: 'motor_position', message0: T.bMotorPos, args0: [oneMotorDrop()], colour: c.motors, tooltip: T.tipMotorPos }),
    rep({ type: 'motor_rel_position', message0: T.bMotorRelPos, args0: [oneMotorDrop()], colour: c.motors }),
    rep({ type: 'motor_speed_value', message0: T.bMotorSpeedVal, args0: [oneMotorDrop()], colour: c.motors }),

    // ---------- Sensors (timer now; the real sensors come with docs/SENSORS_API.md) ----------
    rep({ type: 'sensor_timer', message0: T.bTimer, colour: c.sensors }),
    stmt({ type: 'sensor_reset_timer', message0: T.bResetTimer, colour: c.sensors }),
  ]);
}

// ---------- toolbox ----------
const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
const blk = (type, inputs, extra) => ({ kind: 'block', type, ...(inputs ? { inputs } : {}), ...(extra || {}) });
const label = (text) => ({ kind: 'label', text });
const gap = (n = 24) => ({ kind: 'sep', gap: n });
const cat = (name, colour, contents, extra) => ({ kind: 'category', name, colour, contents, ...(extra || {}) });

export function toolbox() {
  return {
    kind: 'categoryToolbox',
    contents: [
      cat(T.catMovement, COLORS.movement, [
        blk('move_for', { AMT: num(10) }),
        blk('move_start'),
        gap(),
        blk('move_steer', { STEER: num(30), AMT: num(10) }),
        blk('move_steer_start', { STEER: num(30) }),
        gap(),
        blk('move_tank', { L: num(50), R: num(50), AMT: num(10) }),
        blk('move_tank_start', { L: num(50), R: num(50) }),
        gap(),
        blk('move_stop'),
        blk('move_speed', { PCT: num(50) }),
        gap(),
        label(T.lblMoreMovement),
        blk('move_rotation', { CM: num(20.72) }),
        blk('move_stop_action'),
      ]),
      cat(T.catGyro, COLORS.gyro, [
        label(T.lblGyro),
        blk('gyro_drive', { CM: num(20) }),
        blk('gyro_turn', { DEG: num(90) }),
        blk('gyro_turn_to', { DEG: num(0) }),
        gap(),
        blk('gyro_drive_speed', { V: num(30) }),
        blk('gyro_turn_speed', { W: num(180) }),
        gap(),
        blk('gyro_set_heading', { DEG: num(0) }),
        blk('gyro_heading'),
        gap(),
        blk('gyro_assist'),
      ]),
      cat(T.catMotors, COLORS.motors, [
        blk('motor_run_for', { AMT: num(1) }, { fields: { PORT: 'L', UNIT: 'ROT' } }),
        blk('motor_go_to', { DEG: num(0) }, { fields: { PORT: 'L' } }),
        blk('motor_start', null, { fields: { PORT: 'L' } }),
        blk('motor_stop', null, { fields: { PORT: 'L' } }),
        blk('motor_speed', { PCT: num(75) }, { fields: { PORT: 'L' } }),
        blk('motor_position'),
        blk('motor_speed_value'),
        gap(),
        label(T.lblMoreMotors),
        blk('motor_reset_pos', null, { fields: { PORT: 'L' } }),
        blk('motor_rel_position'),
        blk('motor_stop_action', null, { fields: { PORT: 'L' } }),
      ]),
      cat(T.catSensors, COLORS.sensors, [
        blk('sensor_timer'),
        blk('sensor_reset_timer'),
        label(T.soonSensors),
      ]),
      cat(T.catEvents, COLORS.events, [
        blk('robot_start'),
      ]),
      cat(T.catControl, COLORS.control, [
        blk('robot_wait', { SEC: num(1) }),
        blk('controls_repeat_ext', { TIMES: num(10) }),
        blk('robot_forever'),
        blk('controls_if'),
        blk('controls_if', null, { extraState: { hasElse: true } }),
        blk('robot_wait_until'),
        blk('controls_whileUntil', null, { fields: { MODE: 'UNTIL' } }),
        blk('robot_stop_program'),
      ]),
      cat(T.catOperators, COLORS.operators, [
        blk('math_arithmetic', { A: num(1), B: num(1) }),
        blk('math_random_int', { FROM: num(1), TO: num(10) }),
        blk('logic_compare', { A: num(0), B: num(50) }, { fields: { OP: 'GT' } }),
        blk('logic_compare', { A: num(0), B: num(50) }, { fields: { OP: 'LT' } }),
        blk('logic_compare', { A: num(0), B: num(50) }),
        blk('logic_operation'),
        blk('logic_operation', null, { fields: { OP: 'OR' } }),
        blk('logic_negate'),
        blk('math_modulo', { DIVIDEND: num(10), DIVISOR: num(3) }),
        blk('math_round', { NUM: num(3.5) }),
        blk('math_single', { NUM: num(9) }, { fields: { OP: 'ABS' } }),
        blk('logic_boolean'),
      ]),
      { kind: 'category', name: T.catVariables, colour: COLORS.variables, custom: 'VARIABLE' },
      { kind: 'category', name: T.catMyBlocks, colour: COLORS.myblocks, custom: 'MY_BLOCKS' },
    ],
  };
}

// SPIKE-like toolbox: a coloured circle per category with the name under it (see app.js RoundCategory).
export function registerRoundCategory() {
  class RoundCategory extends Blockly.ToolboxCategory {
    addColourBorder_(colour) {
      if (this.iconDom_) this.iconDom_.style.backgroundColor = colour;
    }
    createIconDom_() {
      const icon = document.createElement('span');
      icon.className = 'rb-cat-dot';
      return icon;
    }
    setSelected(isSelected) {
      super.setSelected(isSelected);
      // keep the row background neutral; the dot shows the colour
      if (this.rowDiv_) this.rowDiv_.style.backgroundColor = '';
      this.rowDiv_?.classList.toggle('rb-cat-selected', isSelected);
    }
  }
  Blockly.registry.register(Blockly.registry.Type.TOOLBOX_ITEM, Blockly.ToolboxCategory.registrationName, RoundCategory, true);
}

// The first program a new user sees: a 40 cm square with the gyro.
export const EXAMPLE = {
  blocks: {
    languageVersion: 0,
    blocks: [{
      type: 'robot_start', x: 40, y: 40,
      next: {
        block: {
          type: 'controls_repeat_ext', inputs: {
            TIMES: { shadow: { type: 'math_number', fields: { NUM: 4 } } },
            DO: {
              block: {
                type: 'gyro_drive', fields: { DIR: 'FWD' },
                inputs: { CM: { shadow: { type: 'math_number', fields: { NUM: 40 } } } },
                next: {
                  block: {
                    type: 'gyro_turn', fields: { DIR: 'LEFT', TYPE: '0' },
                    inputs: { DEG: { shadow: { type: 'math_number', fields: { NUM: 90 } } } },
                  },
                },
              },
            },
          },
        },
      },
    }],
  },
};
