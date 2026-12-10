// "My Blocks" like SPIKE / Scratch: the user makes a block (a function) with a name and inputs,
// builds its steps under its "define" hat, and uses it in the program like any other block.
// Under the hood these are Blockly's procedure blocks (procedures_defnoreturn / procedures_callnoreturn);
// compiler.js turns them into program.procs + 'call' statements, runner.js runs them with their own inputs.
import { T } from './i18n.js';

export const MYBLOCKS_COLOUR = '#FF6680';
const $ = (id) => document.getElementById(id);

// Texts and shape of Blockly's procedure blocks. Call after the Blockly messages are loaded, before inject.
export function setupProcedureLook() {
  Object.assign(Blockly.Msg, {
    PROCEDURES_DEFNORETURN_TITLE: T.defineWord,
    PROCEDURES_DEFNORETURN_PROCEDURE: T.myBlockDefault,
    PROCEDURES_BEFORE_PARAMS: T.withInputs,
    PROCEDURES_CALL_BEFORE_PARAMS: '',
    PROCEDURES_DEFNORETURN_COMMENT: '',
    PROCEDURES_DEFNORETURN_TOOLTIP: T.tipDefine,
    PROCEDURES_CALLNORETURN_TOOLTIP: T.tipCall,
  });
  const def = Blockly.Blocks.procedures_defnoreturn;
  if (!def.rbHat) {
    const init = def.init;
    def.init = function () { init.call(this); this.hat = 'cap'; };   // a rounded hat like SPIKE's "define"
    def.rbHat = true;
  }
}

const defs = (ws) => ws.getBlocksByType('procedures_defnoreturn', false)
  .filter((b) => !b.isInFlyout)
  .sort((a, b) => a.getFieldValue('NAME').localeCompare(b.getFieldValue('NAME')));

// The palette of the "My Blocks" category: the button, then each block and its inputs.
export function registerMyBlocks(ws) {
  ws.registerButtonCallback('rbMakeBlock', () => openMakeBlock(ws));
  ws.registerToolboxCategoryCallback('MY_BLOCKS', (w) => {
    const items = [{ kind: 'button', text: T.makeBlock, callbackkey: 'rbMakeBlock' }];
    const list = defs(w);
    if (!list.length) items.push({ kind: 'label', text: T.myBlocksEmpty });
    for (const d of list) {
      const models = d.getVarModels();
      const inputs = {};
      models.forEach((_, i) => { inputs[`ARG${i}`] = { shadow: { type: 'math_number', fields: { NUM: 0 } } }; });
      items.push({
        kind: 'block', type: 'procedures_callnoreturn', inline: true,
        extraState: { name: d.getFieldValue('NAME'), params: models.map((m) => m.getName()) },
        inputs,
      });
      for (const m of models) items.push({ kind: 'block', type: 'variables_get', fields: { VAR: { id: m.getId() } }, gap: 8 });
      if (models.length) items.push({ kind: 'sep', gap: 24 });
    }
    return items;
  });

  // dialog buttons
  $('btnAddArg').onclick = () => { addArgRow(''); preview(); };
  $('blockName').oninput = preview;
  $('btnBlockCancel').onclick = () => $('blockDlg').close();
  $('blockForm').onsubmit = (ev) => { ev.preventDefault(); makeBlock(ws); };
}

// ---------- the "Make a Block" dialog ----------
function argNames() {
  return [...document.querySelectorAll('#argList input')].map((i) => i.value.trim());
}

function addArgRow(value) {
  const row = document.createElement('div');
  row.className = 'arg-row';
  row.innerHTML = '<span class="arg-dot"></span><input dir="auto" maxlength="20" autocomplete="off"><button type="button" class="btn ghost arg-del">✕</button>';
  const input = row.querySelector('input');
  const n = document.querySelectorAll('#argList .arg-row').length + 1;
  input.value = value || `${T.inputDefault}${n}`;
  input.oninput = preview;
  row.querySelector('.arg-del').title = T.removeInput;
  row.querySelector('.arg-del').onclick = () => { row.remove(); preview(); };
  $('argList').appendChild(row);
  input.select();
}

// a picture of the new block, like SPIKE's editor at the top of the dialog
function preview() {
  const box = $('protoPreview');
  box.replaceChildren();
  const name = document.createElement('span');
  name.textContent = $('blockName').value.trim() || T.myBlockDefault;
  box.appendChild(name);
  for (const a of argNames()) {
    const oval = document.createElement('span');
    oval.className = 'proto-arg';
    oval.textContent = a || '?';
    box.appendChild(oval);
  }
  $('blockErr').textContent = '';
}

function openMakeBlock(ws) {
  $('blockName').value = '';
  $('argList').replaceChildren();
  $('blockErr').textContent = '';
  preview();
  $('blockDlg').showModal();
  $('blockName').focus();
  $('blockDlg').dataset.ws = ws.id;
}

function makeBlock(ws) {
  const name = $('blockName').value.trim();
  const args = argNames();
  const err = (t) => { $('blockErr').textContent = t; };
  if (!name) return err(T.needBlockName);
  if (defs(ws).some((d) => d.getFieldValue('NAME').toLowerCase() === name.toLowerCase())) return err(T.nameTaken);
  if (args.some((a) => !a) || new Set(args).size !== args.length) return err(T.badInputs);

  // inputs are variables of the workspace (reuse one that has the same name)
  const vm = ws.getVariableMap();
  const params = args.map((a) => ({ name: a, id: vm.getVariable(a)?.getId() || Blockly.utils.idGenerator.genUid() }));
  const json = { type: 'procedures_defnoreturn', fields: { NAME: name } };
  if (params.length) json.extraState = { params };

  const tops = ws.getTopBlocks(false);
  const box = tops.length ? ws.getBlocksBoundingBox() : null;
  const block = Blockly.serialization.blocks.append(json, ws);
  if (box) block.moveTo(new Blockly.utils.Coordinate(ws.RTL ? box.right : box.left, box.bottom + 48));
  $('blockDlg').close();
  block.select();
  ws.centerOnBlock(block.id);
  ws.getToolbox()?.refreshSelection();
}
