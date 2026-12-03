// PS Rates 0.05.1: OB goal 70 and the one-time move off the old 750 default.
// Run: node --test "Problem Solver's/tests/ps-rates-goals.test.cjs"
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'PS_Rates.user.js'), 'utf8');
// Only the settings code: shiftDefs() through loadSettings(), run against a stored value.
const settingsCode = source.slice(source.indexOf('  function shiftDefs()'), source.indexOf('  function saveSettings()'));

function load(stored) {
  const ctx = vm.createContext({ STORAGE_KEY: 'lms_ps_dash_v21', GM_getValue: () => (stored === undefined ? undefined : JSON.stringify(stored)) });
  vm.runInContext(`${settingsCode}; globalThis.out = JSON.stringify({ d: getDefaults(), s: loadSettings() });`, ctx);
  return JSON.parse(ctx.out);
}

test('defaults are IB 110 / OB 70', () => {
  const { d, s } = load(undefined);
  assert.deepEqual(d.goals, { ib: 110, ob: 70 });
  assert.deepEqual(s.goals, { ib: 110, ob: 70 });
});

test('a saved 750 (the old default) moves to 70 once', () => {
  const { s } = load({ goals: { ib: 110, ob: 750 }, termsVersion: 2, minGap: 12 });
  assert.equal(s.minGap, 12); // proves the saved settings were read, not swapped for defaults
  assert.deepEqual(s.goals, { ib: 110, ob: 70 });
  assert.equal(s.goalsVersion, 2);
});

test('a goal someone picked on purpose is kept, and 750 after the move is respected', () => {
  assert.deepEqual(load({ goals: { ib: 108, ob: 80 } }).s.goals, { ib: 108, ob: 80 });
  assert.deepEqual(load({ goals: { ib: 110, ob: 750 }, goalsVersion: 2 }).s.goals, { ib: 110, ob: 750 });
});
