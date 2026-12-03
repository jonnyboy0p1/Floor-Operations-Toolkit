const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Execute the shipped userscript without booting its timers or browser UI.
function load(fetch = async () => ({ ok: true, json: async () => [] })) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'WYA-PS-Board.user.js'), 'utf8');
  const context = vm.createContext({
    window: {}, location: { pathname: '/roster/site1/ib/iq/' },
    localStorage: { getItem: () => null }, fetch, console,
  });
  vm.runInContext(source.slice(0, source.indexOf('  // ---------- boot ----------')) + `
    globalThis.api = {
      availableAssociatesFrom, canWork, suggestMoves,
      loadAvailablePsAssociates,
      collect: (...args) => collectPsAssociates(...args),
      setPool: people => { psPool = { status: 'ok', people, errors: [], departmentsLoaded: 6 }; },
      setBoard: board => { lastBoard = board; }, psLocationsFor,
      available: (people, board = []) => availablePsCandidates(people, board),
      trainingSide, skipPull, cyclePull, clearPullSkips,
      setPiles: p => { piles = p; }, pickCount, activeReports, pilesAreaStatus,
      nextTheme, isDarkColor, isTransparent, isIqBoardPath, themeMode: () => themeMode,
    };
  })();`, context);
  return context.api;
}
const aa = (id, profiles, clock = 'in') => ({
  user_id: id, employee_name: id, latest_clocked: clock,
  permission_profiles: profiles.map(name => ({ name })),
});
const scan = (dept, area, staffing = {}, available = []) => ({ dept, area, label: area.toUpperCase(), staffing, available });
const need = (dept, area, delta = 100) => ({
  name: area, status: 'need', ps: 0, trend: { delta, latest: 100 },
  group: { dept, area, label: area, locations: [{ dept, area, name: 'PS', open: true, planned: 1, people: [] }] },
});

test('loads the live available endpoint and scans non-PS staffing in all six departments', async () => {
  const allowed = ['ib/ibd', 'ib/rpnd', 'ob/flow', 'ob/fluid', 'ob/obd', 'ob/uis'];
  const api = load(async url => {
    const match = url.match(/^\/roster\/api\/site1\/(ib\/ibd|ib\/rpnd|ob\/flow|ob\/fluid|ob\/obd|ob\/uis)\/live\/(available_associates|current_staffing)\/$/);
    if (!match) return { ok: false, status: 404 };
    const data = match[2] === 'current_staffing'
      ? { 'SORT_Station': [aa(match[1], ['IB PS'])] } : [];
    return { ok: true, json: async () => data };
  });
  const pool = await api.loadAvailablePsAssociates(new Map(), []);
  assert.deepEqual(Array.from(pool.people, p => p.id).sort(), allowed.sort());
  assert.equal(pool.departmentsLoaded, 6);
  assert.equal(pool.errors.length, 0);
});

test('deduplicates logins, merges training, preserves staffed origins and marks existing PS', () => {
  const api = load();
  const board = [{ dept: 'ob', area: 'uis', locations: [{ key: 'PROBLEM-SOLVE_Bank-1' }] }];
  const people = api.collect([
    scan('ob', 'uis', { 'SORT_Station-1': [aa('Dual', ['OB PS'])], 'PROBLEM-SOLVE_Bank-1': [aa('psnow', ['OB PS'])] }),
    scan('ib', 'ibd', {}, [aa('dual', ['IB PS']), aa('none', ['IB Receive']), aa('off', ['IB PS'], 'out'), aa('rest', ['IB PS'], 'on break')]),
  ], board);
  assert.deepEqual(Array.from(people, p => p.id).sort(), ['dual', 'psnow', 'rest']);
  const dual = people.find(p => p.id === 'dual');
  assert.equal(dual.from.area, 'uis');
  assert.equal(dual.assigned, true);
  assert.equal(api.canWork(dual.a, 'ob', { dept: 'ib' }), true);
  assert.equal(people.find(p => p.id === 'psnow').inPs, true);
});

test('same-department employment never substitutes for destination PS training', () => {
  const api = load();
  assert.equal(api.canWork(aa('ibonly', ['IB PS']), 'ob', { dept: 'ob' }), false);
  assert.equal(api.canWork(aa('obonly', ['UIS Problem Solve']), 'ib', { dept: 'ib' }), false);
  assert.equal(api.canWork(aa('ob', ['RC Sort Problem Solve']), 'ib', { dept: 'ob' }), true);
});

test('Who to pull includes trained non-PS workers and excludes wrong-side training', () => {
  const api = load();
  api.setPool(api.collect([scan('ob', 'flow', {
    'SORT_Station': [aa('trained', ['IB PS'], 'on clock'), aa('wrongside', ['OB PS'])],
  })], []));
  const moves = api.suggestMoves([need('ib', 'ibd')]);
  assert.deepEqual(Array.from(moves[0].picks, p => p.id), ['trained']);
  assert.equal(moves[0].picks[0].from.area, 'flow');
});

test('Who to pull never drains a donor, repeats a person, or mutates staffing counts', () => {
  const api = load();
  const workers = [aa('spare1', ['OB PS']), aa('spare2', ['OB PS']), aa('spare3', ['OB PS'])];
  const location = { dept: 'ob', area: 'uis', name: 'PS', key: 'PROBLEM-SOLVE_PS', open: true, planned: 1, people: workers };
  const donor = { name: 'Sort', status: 'spare', ps: 3, trend: { latest: 10, delta: -100 },
    group: { dept: 'ob', area: 'uis', locations: [location] } };
  api.setPool(api.collect([scan('ob', 'uis', { 'PROBLEM-SOLVE_PS': workers })], [donor.group]));
  const statuses = [need('ob', 'obd', 200), need('ob', 'fluid'), donor];
  const moves = api.suggestMoves(statuses);
  const ids = Array.from(moves).flatMap(m => Array.from(m.picks, p => p.id));
  assert.equal(ids.length, 2);
  assert.equal(new Set(ids).size, 2);
  assert.equal(donor.ps, 3);
  assert.equal(api.suggestMoves(statuses)[0].picks.length, 2);
});

test('a cached per-refresh staffing request is reused instead of fetching the same roster again', async () => {
  const api = load(async url => {
    if (url === '/roster/api/site1/ob/flow/live/current_staffing/') throw new Error('duplicate staffing fetch');
    return { ok: true, json: async () => url.endsWith('/current_staffing/') ? {} : [] };
  });
  const requests = new Map([['ob/flow', Promise.resolve({ 'SORT_Line': [aa('reused', ['IB PS'])] })]]);
  const pool = await api.loadAvailablePsAssociates(requests, []);
  assert.deepEqual(Array.from(pool.people, p => p.id), ['reused']);
  assert.equal(pool.errors.length, 0);
});

test('closed PS destinations are never recommended', () => {
  const api = load();
  api.setPool(api.collect([scan('ib', 'ibd', {}, [aa('ready', ['IB PS'])])], []));
  const target = need('ib', 'rpnd');
  target.group.locations[0].open = false;
  assert.equal(api.suggestMoves([target])[0].picks.length, 0);
});

test('cached donor staffing errors survive the piles mapping and prevent recommendations', () => {
  const api = load();
  api.setPool([]);
  api.setBoard([{ dept: 'ob', area: 'uis', label: 'UIS', error: 'Showing cached staffing',
    locations: [{ name: 'PS', planned: 0, people: [aa('stale1', ['OB PS']), aa('stale2', ['OB PS'])] }] }]);
  const donor = { name: 'Sort', status: 'spare', ps: 2, trend: { delta: -100, latest: 100 }, group: api.psLocationsFor('Sort') };
  assert.equal(api.suggestMoves([need('ob', 'obd'), donor])[0].picks.length, 0);
});

test('failure is exposed as a partial scan; it is never presented as a successful empty list', async () => {
  const api = load(async () => ({ ok: false, status: 429 }));
  const pool = await api.loadAvailablePsAssociates(new Map(), []);
  assert.equal(pool.status, 'error');
  assert.equal(pool.departmentsLoaded, 0);
  assert.equal(pool.people.length, 0);
  assert.ok(pool.errors.length > 0);
});

test('an available-list duplicate is not called unassigned when a department staffing scan failed', async () => {
  const api = load(async url => {
    if (url === '/roster/api/site1/ob/flow/live/current_staffing/') return { ok: false, status: 429 };
    const data = url === '/roster/api/site1/ob/obd/live/available_associates/' ? [aa('possiblystaffed', ['IB PS'])]
      : url.endsWith('/current_staffing/') ? {} : [];
    return { ok: true, json: async () => data };
  });
  const pool = await api.loadAvailablePsAssociates(new Map(), []);
  assert.equal(pool.status, 'partial');
  assert.equal(pool.people[0].assignmentUnverified, true);
  api.setPool(pool.people);
  assert.equal(api.suggestMoves([need('ib', 'ibd')])[0].picks.length, 0);
});

test('rejects malformed available responses instead of silently calling them empty', () => {
  const api = load();
  assert.throws(() => api.availableAssociatesFrom({ detail: 'Session expired' }));
});

test('Available Associates shows only unassigned PS-trained AAs, excluding every staffed role and unverified assignment', () => {
  const api = load();
  const people = api.collect([
    scan('ib', 'ibd', { 'UNLOAD_Lane-1': [aa('placed', ['IB PS'])],
      'PROBLEM-SOLVE_EAST': [aa('psplaced', ['IB PS'])] },
    [aa('placed', ['IB PS']), aa('free', ['IB PS']), aa('offclock', ['IB PS'], 'out')]),
    scan('ob', 'uis', {}, [aa('free', ['OB PS']), aa('otherfree', ['OB PS'])]),
  ], []);
  people.push({ id: 'unknown', a: aa('unknown', ['IB PS']), assigned: false, assignmentUnverified: true });
  assert.deepEqual(Array.from(api.available(people), p => p.id).sort(), ['free', 'otherfree']);
});

test('Available Associates excludes AAs already on the board even if an available source lists them', () => {
  const api = load();
  const people = api.collect([scan('ib', 'ibd', {}, [aa('onboard', ['IB PS']), aa('free', ['OB PS'])])], []);
  const board = [{ locations: [{ people: [aa('OnBoard', ['IB PS'])] }] }];
  assert.deepEqual(Array.from(api.available(people, board), p => p.id), ['free']);
});

test('Available Associates cards label each AA with the PS side they are trained for', () => {
  const api = load();
  assert.equal(api.trainingSide(aa('both', ['IB PS', 'RC Sort Problem Solve'])), 'IB + OB PS');
  assert.equal(api.trainingSide(aa('ib', ['IB PS'])), 'IB PS');
  assert.equal(api.trainingSide(aa('ob', ['UIS Problem Solve'])), 'OB PS');
});

test('Who to pull: ✕ skips an AA for that area and the next-best match takes their place', () => {
  const api = load();
  api.setPool(api.collect([scan('ib', 'ibd', {}, ['a1', 'a2', 'a3', 'a4', 'a5'].map(id => aa(id, ['IB PS'])))], []));
  const target = need('ib', 'rpnd');
  const first = api.suggestMoves([target])[0];
  assert.deepEqual(Array.from(first.picks, p => p.id), ['a1', 'a2', 'a3']);
  assert.equal(first.total, 5);
  api.skipPull(first.key, 'a2');
  const after = api.suggestMoves([target])[0];
  assert.deepEqual(Array.from(after.picks, p => p.id), ['a1', 'a3', 'a4']);
  assert.equal(after.skippedCount, 1);
  api.clearPullSkips(first.key);
  assert.deepEqual(Array.from(api.suggestMoves([target])[0].picks, p => p.id), ['a1', 'a2', 'a3']);
});

test('Who to pull: ↻ cycles through the rest of the ranked list and wraps back to the best', () => {
  const api = load();
  api.setPool(api.collect([scan('ob', 'uis', {}, ['b1', 'b2', 'b3', 'b4', 'b5'].map(id => aa(id, ['OB PS'])))], []));
  const target = need('ob', 'obd');
  const key = api.suggestMoves([target])[0].key;
  api.cyclePull(key);
  const page2 = api.suggestMoves([target])[0];
  assert.deepEqual(Array.from(page2.picks, p => p.id), ['b4', 'b5']);
  assert.equal(page2.first, 3);
  api.cyclePull(key);
  assert.deepEqual(Array.from(api.suggestMoves([target])[0].picks, p => p.id), ['b1', 'b2', 'b3']);
});

test('Who to pull: cycling one area never shows an AA already suggested for another area', () => {
  const api = load();
  api.setPool(api.collect([scan('ib', 'ibd', {}, ['c1', 'c2', 'c3', 'c4'].map(id => aa(id, ['IB PS'])))], []));
  const busy = need('ib', 'rpnd', 300), other = need('ib', 'ibd', 100);
  const [top, second] = api.suggestMoves([busy, other]);
  assert.deepEqual(Array.from(top.picks, p => p.id), ['c1', 'c2', 'c3']);
  assert.deepEqual(Array.from(second.picks, p => p.id), ['c4']);
  api.cyclePull(second.key);
  const ids = Array.from(api.suggestMoves([busy, other]), m => Array.from(m.picks, p => p.id)).flat();
  assert.equal(new Set(ids).size, ids.length);
});

test('Count picker: everything is worked out as of the chosen count, and "Latest" goes back to the newest', () => {
  const api = load();
  const report = (number, total) => ({ number, complete: true, areas: [{ name: 'Inbound Dock', total, locations: [] }] });
  // Inbound Dock piles by count: 100, 300 (grew), 200 (fell), 250, 150
  api.setPiles({ status: 'ok', group: { key: '2026-10-19|Nights', shift: 'Nights', date: '2026-10-19',
    reports: [report(1, 100), report(2, 300), report(3, 200), report(4, 250), report(5, 150)] } });
  api.setBoard([{ dept: 'ib', area: 'ibd', label: 'Inbound Dock', locations: [{ name: 'EAST', open: true, planned: 1, people: [aa('ps1', ['IB PS'])] }] }]);
  const status = () => api.pilesAreaStatus().find(s => s.name === 'Inbound Dock');

  assert.deepEqual(Array.from(api.activeReports(), r => r.number), [1, 2, 3, 4, 5]);
  assert.equal(status().trend.delta, -100);            // latest: #5 vs #4
  assert.equal(status().status, 'spare');

  api.pickCount(2);
  assert.deepEqual(Array.from(api.activeReports(), r => r.number), [1, 2]);
  assert.equal(status().trend.delta, 200);             // as of #2: #2 vs #1
  assert.equal(status().status, 'need');

  api.pickCount(4);
  assert.equal(status().trend.delta, 50);              // #4 vs #3

  api.pickCount(null);
  assert.deepEqual(Array.from(api.activeReports(), r => r.number), [1, 2, 3, 4, 5]);

  api.pickCount(9);                                     // a count this shift doesn't have falls back to latest
  assert.equal(api.activeReports().length, 5);
});

test('theme button cycles Auto → Dark → Light and starts on Auto (match system)', () => {
  const api = load();
  assert.equal(api.themeMode(), 'auto');
  assert.equal(api.nextTheme('auto'), 'dark');
  assert.equal(api.nextTheme('dark'), 'light');
  assert.equal(api.nextTheme('light'), 'auto');
});

test('only solid dark page backgrounds count as an existing dark theme', () => {
  const api = load();
  assert.equal(api.isDarkColor('rgb(18, 18, 18)'), true);
  assert.equal(api.isDarkColor('rgb(241, 245, 249)'), false);
  assert.equal(api.isDarkColor('rgba(0, 0, 0, 0)'), false);
  assert.equal(api.isDarkColor('rgb(15 23 42 / 90%)'), true);
  assert.equal(api.isDarkColor(''), false);
  assert.equal(api.isTransparent('rgba(0, 0, 0, 0)'), true);
  assert.equal(api.isTransparent('transparent'), true);
  assert.equal(api.isTransparent('rgb(0 0 0 / 0)'), true);
  assert.equal(api.isTransparent('rgb(241, 245, 249)'), false);
  assert.equal(api.isTransparent('rgba(241, 245, 249, 0.5)'), false);
});

test('the PS board mounts only on IQ roster pages; every other Roster page just gets the theme', () => {
  const api = load();
  assert.equal(api.isIqBoardPath('/roster/site1/ib/iq/'), true);
  assert.equal(api.isIqBoardPath('/roster/site1/ib/iq'), true);
  assert.equal(api.isIqBoardPath('/roster/site1/ib/iq/live/'), true);
  assert.equal(api.isIqBoardPath('/roster/site1/ib/ibd/'), false);
  assert.equal(api.isIqBoardPath('/roster/site1/ib/iqa/'), false);
  assert.equal(api.isIqBoardPath('/layout/site1/ib/iq/'), false);
  assert.equal(api.isIqBoardPath('/'), false);
});
