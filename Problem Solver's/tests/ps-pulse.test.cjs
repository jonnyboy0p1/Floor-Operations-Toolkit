// Logic tests for PS Pulse. All logins, names and numbers are synthetic.
// Run: node --test "Problem Solver's/tests/ps-pulse.test.cjs"
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'PS_Pulse.user.js'), 'utf8');
  const context = vm.createContext({ __PSP_TEST__: {}, console, URL });
  vm.runInContext(source, context);
  return context.__PSP_TEST__.api;
}
const api = load();
// Values made inside the vm have another realm's prototypes; compare them as plain JSON.
const plain = v => JSON.parse(JSON.stringify(v));
const S = Object.assign({}, api.DEFAULTS);
const T = (d, h, m, s = 0) => new Date(2026, 10, d, h, m, s).getTime(); // November 2026, local time
const MIN = 60e3;

// Nights 11/23 19:00 -> 11/24 06:30 (MET), board looked at 22:04
const NOW = T(23, 22, 4);
const win = api.shiftWindow(NOW, S);
const ctx = (extra = {}) => Object.assign({ win, now: NOW, s: S, psFns: [{ lname: 'ib problem solve', side: 'IB' }, { lname: 'ob problem solve', side: 'OB' }] }, extra);
const scan = (at, tool, qty = 1, action = '') => ({ at, tool, qty, action, unit: 'EACH', size: '', ref: '' });
const seg = (title, start, end) => Object.assign({ title, start, end, minutes: 0 }, api.timeKind(title));

test('shift window: nights with MET, breaks anchored inside the shift', () => {
  assert.equal(win.type, 'nights');
  assert.equal(win.start, T(23, 19, 0));
  assert.equal(win.end, T(24, 6, 30));
  assert.deepEqual(plain(win.breaks), [[T(23, 22, 30), T(23, 23, 0)], [T(24, 2, 30), T(24, 3, 0)]]);
  // 03:00 still belongs to the night that started the day before
  assert.equal(api.shiftWindow(T(24, 3, 0), S).start, T(23, 19, 0));
  // MET holds days until 18:30, then nights
  const d = api.shiftWindow(T(23, 18, 15), S);
  assert.equal(d.type, 'days');
  assert.equal(d.start, T(23, 7, 0));
  assert.equal(d.end, T(23, 18, 30));
  assert.equal(api.shiftWindow(T(23, 18, 45), S).type, 'nights');
  const noMet = api.shiftWindow(T(23, 18, 15), Object.assign({}, S, { met: false }));
  assert.equal(noMet.type, 'nights');
});

test('active shift uses scheduled hours and retains the previous start date after midnight', () => {
  assert.equal(api.activeShiftWindow(T(24, 3, 0), S).start, T(23, 19, 0));
  assert.equal(api.activeShiftWindow(T(24, 12, 0), S).start, T(24, 7, 0));
  assert.equal(api.activeShiftWindow(T(24, 22, 0), S).start, T(24, 19, 0));
  assert.equal(api.activeShiftWindow(T(24, 6, 45), S), undefined);
  assert.equal(api.activeShiftWindow(T(24, 18, 40), { ...S, nightsStart: '18:30' }).start, T(24, 18, 30));
});

test('night header follows the Wednesday rotation and the shift start date', () => {
  const headerAt = (month, day, hour = 22) => api.shiftHeaderLabel(api.shiftWindow(new Date(2026, month - 1, day, hour).getTime(), S));
  assert.equal(headerAt(11, 18), 'BHN');
  assert.equal(headerAt(11, 24), 'FHN');
  assert.equal(headerAt(11, 25), 'FHN');
  assert.equal(headerAt(11, 26, 3), 'FHN');
  assert.equal(headerAt(11, 26), 'BHN');
  assert.equal(headerAt(12, 1), 'FHN');
  assert.equal(headerAt(12, 2), 'BHN');
  assert.equal(headerAt(12, 9), 'FHN');
  assert.equal(headerAt(12, 9, 12), 'Days');
});

test('break minutes come out of counted time', () => {
  assert.equal(api.breakOverlap(T(23, 22, 20), T(23, 23, 10), win), 30);
  assert.equal(api.countedMins(T(23, 22, 20), T(23, 23, 10), win), 20);
  assert.equal(api.countedMins(T(23, 20, 0), T(23, 21, 0), win), 60);
});

test('LMS date formats', () => {
  assert.equal(api.parseLmsDate('2026/11/23 22:01:07'), T(23, 22, 1, 7));
  assert.equal(api.parseLmsDate('2026-11-23 22:01:07'), T(23, 22, 1, 7));
  assert.equal(api.parseLmsDate('11/23/2026 10:01:07 PM'), T(23, 22, 1, 7));
  assert.equal(api.parseLmsDate('11/24-00:09:48', 2026), T(24, 0, 9, 48));
  assert.equal(api.parseLmsDate(''), null);
  assert.equal(api.parseDurationMinutes('839:00'), 839);
});

test('PS titles, sides and rate tools', () => {
  const c = ctx();
  assert.ok(api.isPsTitle('Receive Support♦IB Problem Solve', c));
  assert.ok(api.isPsTitle('OB PS', c));
  assert.ok(!api.isPsTitle('Stow to Prime', c));
  assert.equal(api.titleSide('Receive Support♦IB Problem Solve', c), 'IB');
  assert.equal(api.titleSide('Sort Problem Solve', c), 'OB');
  assert.equal(api.titleSide('Outbound Dock Problem Solve', c), 'OB');
  assert.equal(api.rowSide(scan(0, 'AuditToolWebsite')), 'OB');
  assert.equal(api.rowSide(scan(0, 'FCReceiveWebUIWebsite')), 'IB');
  assert.equal(api.rowSide(scan(0, 'Carton Predictor')), 'IB');
  assert.equal(api.rowSide(scan(0, 'StowApp')), '');
  assert.deepEqual(plain(api.roleSides(['IB PS', 'UIS Problem Solve'])), ['IB', 'OB']);
});

test('time details: current PS LT, PS minutes and time off task', () => {
  const rows = [
    seg('OnClock/Paid', T(23, 18, 55), null),
    seg('Receive Support♦IB Problem Solve', T(23, 19, 10), null),
  ];
  const t = api.analyzeTime(rows, null, ctx());
  assert.equal(t.onClock, true);
  assert.equal(t.currentIsPs, true);
  assert.equal(t.clockIn, T(23, 19, 0)); // clipped to shift start
  assert.equal(Math.round(t.psMins), 174 - 0); // 19:10 -> 22:04, no break yet
  assert.equal(Math.round(t.tot), 10); // 19:00-19:10 paid but not LT'd
  // LMS's own Hours on Task header wins when the page has it
  const withHot = api.analyzeTime(rows, { task: 2.5, paid: 3.0 }, ctx());
  assert.equal(Math.round(withHot.tot), 30);
  assert.equal(withHot.totSource, 'LMS Hours on Task');
});

test('last shift = the latest one that has finished, Days or Nights', () => {
  const at = t => { const w = api.lastShiftWindow(t, S); return `${w.type} ${new Date(w.start).getDate()}`; };
  assert.equal(at(T(24, 12, 0)), 'nights 23', 'midday: last night');
  assert.equal(at(T(24, 3, 0)), 'days 23', 'mid-night: that day');
  assert.equal(at(T(24, 6, 45)), 'nights 23', 'right after the night (MET to 06:30)');
  assert.equal(at(T(24, 19, 30)), 'days 24', 'early night: that day');
});

test('clock-in and clock-out times: the real punches, not clipped to the window', () => {
  const rows = [seg('OnClock/Paid', T(23, 18, 56), T(24, 3, 12)), seg('Receive Support♦IB Problem Solve', T(23, 19, 0), T(24, 3, 12))];
  const t = api.analyzeTime(rows, null, ctx({ now: T(24, 5, 0) }));
  assert.equal(t.onClock, false);
  assert.equal(t.clockInAt, T(23, 18, 56));
  assert.equal(t.clockIn, T(23, 19, 0), 'the window start still bounds the counted time');
  assert.equal(t.clockOutAt, T(24, 3, 12));
  const on = api.analyzeTime([seg('OnClock/Paid', T(23, 18, 56), null)], null, ctx());
  assert.equal(on.onClock, true);
  assert.equal(on.clockOutAt, null);
});

test('time details: LT ended earlier = no current LT; clocked out is off clock', () => {
  const t = api.analyzeTime([
    seg('OnClock/Paid', T(23, 19, 0), null),
    seg('IB Problem Solve', T(23, 19, 0), T(23, 20, 0)),
    seg('Stow to Prime', T(23, 20, 0), T(23, 21, 0)),
  ], null, ctx());
  assert.equal(t.current, '');
  assert.equal(t.lastLt, 'Stow to Prime');
  assert.equal(Math.round(t.tot), 64);
  const out = api.analyzeTime([seg('OnClock/Paid', T(23, 19, 0), T(23, 21, 0)), seg('IB Problem Solve', T(23, 19, 0), T(23, 21, 0))], null, ctx());
  assert.equal(out.onClock, false);
  assert.equal(out.clockOut, T(23, 21, 0));
});

test('rate: PS units over PS LT time, units outside the LT window do not count', () => {
  const t = api.analyzeTime([seg('OnClock/Paid', T(23, 19, 0), null), seg('IB Problem Solve', T(23, 20, 0), null)], null, ctx());
  const rows = [scan(T(23, 19, 30), 'FCReceiveWebUIWebsite', 50)]; // before the PS LT: not counted
  for (let m = 0; m < 124; m += 2) rows.push(scan(T(23, 20, 0) + m * MIN, 'FCReceiveWebUIWebsite', 4)); // 62 scans x 4 = 248 units
  const a = api.analyzeActivity(rows, t, ctx());
  assert.equal(a.rateSource, 'LT');
  assert.equal(a.units.IB, 248);
  assert.equal(Math.round(a.countedMins), 124);
  assert.equal(Math.round(a.pct), Math.round(248 / (124 / 60) / 110 * 100));
  assert.equal(a.actSide, 'IB');
});

test('rate with no PS LT runs from the first PS scan; OB goal is 70', () => {
  const t = api.analyzeTime([seg('OnClock/Paid', T(23, 19, 0), null), seg('Stow to Prime', T(23, 19, 0), null)], null, ctx());
  const rows = [];
  for (let m = 0; m <= 120; m += 4) rows.push(scan(T(23, 20, 4) + m * MIN, 'AuditToolWebsite', 4)); // 31 scans x 4 = 124 units
  const a = api.analyzeActivity(rows, t, ctx());
  assert.equal(a.rateSource, 'scans');
  assert.equal(a.units.OB, 124);
  assert.equal(Math.round(a.countedMins), 120); // 20:04 -> 22:04
  assert.equal(Math.round(a.pct), Math.round(124 / 2 / 70 * 100));
  assert.equal(a.recentPsScans, 8); // 21:36..22:04 inside the last 30 min
});

test('idle: biggest block between scans, breaks out, start-up grace, still-idle tail', () => {
  const t = api.analyzeTime([seg('OnClock/Paid', T(23, 19, 0), null), seg('IB Problem Solve', T(23, 19, 0), null)], null, ctx());
  const rows = [
    scan(T(23, 19, 25), 'apex'),          // 25 min after clock-in - 10 grace = 15
    scan(T(23, 20, 0), 'apex'),
    scan(T(23, 20, 40), 'apex'),
    scan(T(23, 22, 50), 'apex'),
    scan(T(23, 23, 40), 'apex'),          // 50 min raw, 10 of it on break
    scan(T(23, 23, 50), 'apex'),
  ];
  const later = ctx({ now: T(24, 0, 20) });
  const a = api.analyzeActivity(rows, api.analyzeTime([seg('OnClock/Paid', T(23, 19, 0), null), seg('IB Problem Solve', T(23, 19, 0), null)], null, later), later);
  assert.equal(Math.round(a.idleMax.mins), 110); // 20:40 -> 22:50, minus 20 min of break
  assert.equal(a.idleMax.start, T(23, 20, 40));
  assert.equal(Math.round(a.idleNow), 30); // 23:50 -> 00:20
  assert.equal(a.lastAt, T(23, 23, 50));
  assert.ok(t.known);
});

test('nobody scanned at all: the whole time since clock-in is one idle block', () => {
  const t = api.analyzeTime([seg('OnClock/Paid', T(23, 19, 0), null)], null, ctx());
  const a = api.analyzeActivity([], t, ctx());
  assert.equal(Math.round(a.idleMax.mins), 184 - 10); // 19:00 -> 22:04 minus start-up grace
  assert.equal(a.pct, null);
  assert.equal(a.lastAt, null);
});

function person(over) {
  return Object.assign({ key: 'x', empId: '1', login: 'aa', name: 'AA', sources: new Set(['LT']), rollup: { IB: null, OB: null }, zr: null, placed: true }, over);
}
function evalWith(timeRows, actRows, over = {}, c = ctx()) {
  const p = person(over);
  p.time = api.analyzeTime(timeRows, null, c);
  p.act = api.analyzeActivity(actRows, p.time, c);
  return api.evaluate(p, c);
}
const steady = (tool, from, to, every, qty) => { const out = []; for (let t = from; t <= to; t += every * MIN) out.push(scan(t, tool, qty)); return out; };

test('who is problem solving: PS ✓, NO LT, NOT PSing, board, off PS, off clock', () => {
  const clock = seg('OnClock/Paid', T(23, 19, 0), null);
  const psLt = seg('IB Problem Solve', T(23, 19, 0), null);
  const stow = seg('Stow to Prime', T(23, 19, 0), null);
  const fast = steady('FCReceiveWebUIWebsite', T(23, 19, 5), T(23, 22, 3), 2, 5);

  const ok = evalWith([clock, psLt], fast);
  assert.equal(ok.state, 'ps');
  assert.equal(ok.status, 'fine');
  assert.deepEqual(plain(ok.issues), []);

  const noLt = evalWith([clock, stow], fast);
  assert.equal(noLt.state, 'no-lt');
  assert.ok(noLt.issues.includes('lt'));
  assert.equal(noLt.status, 'behind');

  const notPsing = evalWith([clock, psLt], steady('StowApp', T(23, 19, 5), T(23, 22, 3), 3, 1));
  assert.equal(notPsing.state, 'lt-no-work');
  assert.ok(notPsing.issues.includes('work'));

  const board = evalWith([clock, stow], steady('StowApp', T(23, 19, 5), T(23, 22, 3), 3, 1), { zr: { inPs: true, clock: 'in', dept: 'ib', perms: ['IB PS'] } });
  assert.equal(board.state, 'board');
  assert.ok(board.active);

  const offPs = evalWith([clock, stow], steady('StowApp', T(23, 19, 5), T(23, 22, 3), 3, 1));
  assert.equal(offPs.state, 'off-ps');
  assert.equal(offPs.active, false);

  const gone = evalWith([seg('OnClock/Paid', T(23, 19, 0), T(23, 21, 0)), seg('IB Problem Solve', T(23, 19, 0), T(23, 21, 0))], fast);
  assert.equal(gone.state, 'off-clock');
  assert.equal(gone.status, 'off');
});

test('issues: below rate, idle, TOT and missing PS function role', () => {
  const clock = seg('OnClock/Paid', T(23, 19, 0), null);
  const psLt = seg('OB Problem Solve', T(23, 19, 0), null);
  // 1 OB unit every 2 min = 30/hr against 70, plus a 40 min hole
  const rows = [...steady('AuditToolWebsite', T(23, 19, 2), T(23, 20, 30), 2, 1), ...steady('AuditToolWebsite', T(23, 21, 10), T(23, 22, 3), 2, 1)];
  const p = evalWith([clock, psLt], rows, { zr: { inPs: true, clock: 'in', dept: 'ob', perms: ['IB PS'] } });
  assert.equal(p.side, 'OB');
  assert.equal(p.goal, 70);
  assert.ok(p.pct < 50);
  for (const i of ['rate', 'idle', 'role']) assert.ok(p.issues.includes(i), i);
  assert.equal(p.status, 'behind');
  // 90-99% is only a watch
  const close = evalWith([clock, psLt], steady('AuditToolWebsite', T(23, 19, 1), T(23, 22, 3), 1, 1.1));
  assert.ok(close.pct >= 90 && close.pct < 100, String(close.pct));
  assert.equal(close.status, 'watch');
});

test('fine first, then watch, then behind; blanks sink', () => {
  const mk = (login, status, pct) => ({ login, status, pct, act: {}, issues: [] });
  const list = [mk('d', 'behind', 41), mk('a', 'fine', 120), mk('e', 'watch', 95), mk('b', 'fine', 255), mk('c', 'fine', null), mk('f', 'behind', 81)];
  assert.deepEqual(plain(api.sortPeople(list, 'fine').map(p => p.login)), ['b', 'a', 'c', 'e', 'f', 'd']);
  assert.deepEqual(plain(api.sortPeople(list, 'issues').map(p => p.login)), ['d', 'f', 'e', 'a', 'b', 'c']);
  assert.deepEqual(plain(api.sortPeople(list, 'rate').map(p => p.login)), ['b', 'a', 'e', 'f', 'd', 'c']);
});

test('candidates: rollup + Roster PS zones + watch list, matched by learned IDs and names', () => {
  const rollups = {
    IB: { people: { 111111111: { empId: '111111111', name: 'Sample,Avery', hours: 2 }, 222222222: { empId: '222222222', name: 'Example,Blair J', hours: 1 } }, functions: [] },
    OB: { people: { 333333333: { empId: '333333333', name: 'Test,Casey', hours: 3 } }, functions: [] },
  };
  const zr = { people: {
    avsample: { login: 'avsample', name: 'Avery Sample', inPs: true, clock: 'in' },         // matched by learned id
    blairex: { login: 'blairex', name: 'Blair Example', inPs: true, clock: 'in' },          // matched by name
    dakota: { login: 'dakota', name: 'Dakota Only', inPs: true, clock: 'in', empId: '444444444' },
    offclk: { login: 'offclk', name: 'Off Clock', inPs: true, clock: 'out' },              // ignored
    stower: { login: 'stower', name: 'Not Ps', inPs: false, clock: 'in' },                 // ignored
  } };
  const ids = { avsample: '111111111' };
  const watch = api.parseWatch('555555555 (watchme), loginonly\n333333333');
  const people = api.buildCandidates(rollups, zr, watch, ids);
  const by = k => people.find(p => p.key === k);
  assert.equal(people.length, 6);
  assert.equal(by('e111111111').login, 'avsample');
  assert.deepEqual([...by('e111111111').sources].sort(), ['LT', 'Roster']);
  assert.equal(by('e222222222').login, 'blairex');
  assert.ok(by('e444444444'));
  assert.ok(by('e555555555').sources.has('Watch'));
  assert.ok(by('lloginonly'));
  assert.deepEqual([...by('e333333333').sources].sort(), ['LMS', 'LT', 'Watch']);   // LT'd into PS, Roster doesn't list them
  // LMS decides: PS-zone placements, the watch list and anyone LT'd into PS that Roster doesn't staff elsewhere
  assert.equal(by('e111111111').placed, true);   // LT + on a PS zone
  assert.equal(by('e222222222').placed, true);   // matched to a PS zone by name
  assert.equal(by('e333333333').placed, true);   // watch list
  assert.equal(by('e444444444').placed, true);
  const ltOnly = api.buildCandidates({ IB: { people: {
    999999999: { empId: '999999999', name: 'Station,Sam', hours: 1 },     // Roster doesn't list them: LMS decides
    888888888: { empId: '888888888', name: 'Ps,Not', hours: 1 },          // Roster has them staffed off PS (stower)
  } }, OB: null }, zr, [], {});
  assert.equal(ltOnly.find(p => p.key === 'e999999999').placed, true);
  assert.ok(ltOnly.find(p => p.key === 'e999999999').sources.has('LMS'));
  assert.equal(ltOnly.find(p => p.key === 'e888888888').placed, false);
  // Roster unreadable: fall back to everyone LT'd into PS
  const noZr = api.buildCandidates(rollups, null, [], {});
  assert.ok(noZr.every(p => p.placed));
});

test('LMS Time on Task report (CSV): on-task %, untracked minutes by Empl ID', () => {
  const csv = 'Employee ID,Employee Name,Manager,Time on Task Hours,Total Hours,Time on Task %\n' +
    '111111111,"Sample, Avery",mgr,3.00,3.50,85.7\n666666666,"Zed,Finley",mgr,0.00,3.07,0.0\nTotal,,,3,6.57,45.7\n';
  const m = api.parseTotReport(csv);
  assert.equal(m.size, 2);
  const a = m.get('111111111');
  assert.equal(a.name, 'Sample, Avery');
  assert.equal(a.pct, 85.7);
  assert.equal(Math.round(a.untrackedMins), 30);
  assert.equal(m.get('666666666').pct, 0);
});

test('in TOT now: LMS\'s open uncoded gap, else on the clock with no LT', () => {
  const html = `<a onclick="firePopup('11/23/2026 18:56','x','11/23/2026 19:02','y','','','1','true','')">Fix</a>
    <a onclick="firePopup('11/23/2026 21:40','x','','','','','1','true','')">Fix</a>
    <a onclick="firePopup('11/23/2026 20:00','x','11/23/2026 20:30','y','P','F','1','false','')">Edit</a>`;
  const gaps = api.readTotGaps(html, 2026);
  assert.equal(gaps.length, 2, 'only uncoded (true) gaps');
  assert.equal(gaps[1].open, true);
  assert.equal(api.readTotGaps('<p>no links</p>', 2026), null, 'a page without them says nothing');
  const rows = [seg('OnClock/Paid', T(23, 18, 56), null), seg('Receive Support♦IB Problem Solve', T(23, 19, 2), T(23, 21, 40))];
  const byGap = api.analyzeTime(rows, null, ctx(), gaps);
  assert.equal(byGap.totNow, true);
  assert.equal(byGap.totNowSince, T(23, 21, 40));
  const noGaps = api.analyzeTime(rows, null, ctx());
  assert.equal(noGaps.totNow, true, 'on the clock, LT ended: falling into TOT');
  const lt = api.analyzeTime([seg('OnClock/Paid', T(23, 18, 56), null), seg('Receive Support♦IB Problem Solve', T(23, 19, 2), null)], null, ctx());
  assert.equal(lt.totNow, false);
  const past = api.analyzeTime(rows, null, ctx({ now: T(24, 12, 0) }), gaps);
  assert.equal(past.totNow, false, 'a finished shift is never "in TOT now"');
});

test('names: LMS "Last,First M" reads as "First Last"', () => {
  assert.equal(api.displayName('Sample,Avery J'), 'Avery Sample');
  assert.equal(api.displayName('Avery Sample'), 'Avery Sample');
  assert.equal(api.displayName(''), '');
});

test('LT into PS while placed at a station is not a Problem Solver', () => {
  const clock = seg('OnClock/Paid', T(23, 19, 0), null);
  const psLt = seg('IB Problem Solve', T(23, 19, 0), null);
  const p = evalWith([clock, psLt], steady('FCReceiveWebUIWebsite', T(23, 19, 5), T(23, 22, 3), 2, 5),
    { placed: false, zr: { inPs: false, clock: 'in', dept: 'ib', zone: 'STATION-10', perms: ['IB PS'] } });
  assert.equal(p.state, 'not-placed');
  assert.equal(p.active, false);
  assert.equal(p.status, 'off');
  const s = api.summarize([p], S, 'IB', 0);
  assert.equal(s.headcount, 0);
  assert.equal(s.rated, 0);
});

test('the PS zone decides IB vs OB', () => {
  const clock = seg('OnClock/Paid', T(23, 19, 0), null);
  const p = evalWith([clock, seg('IB Problem Solve', T(23, 19, 0), null)], [], { zr: { inPs: true, clock: 'in', dept: 'ob', perms: ['OB PS'] } });
  assert.equal(p.side, 'OB');
});

test('watch list formats and name matching', () => {
  assert.deepEqual(plain(api.parseWatch('10000003 (samplecc), abc (123456789); 987654321\nsomeone')), [
    { empId: '10000003', login: 'samplecc' }, { empId: '123456789', login: 'abc' }, { empId: '987654321', login: '' }, { empId: '', login: 'someone' },
  ]);
  assert.ok(api.nameMatch('Frances Endencia', 'Endencia,Frances M'));
  assert.ok(!api.nameMatch('Frances', 'Endencia,Frances M'));
  assert.ok(!api.nameMatch('Frances Other', 'Endencia,Frances M'));
});

test('summary tiles', () => {
  const mk = (pct, tot, issues, status, side = 'IB') => ({ active: true, pct, rate: pct == null ? null : pct * 1.1, tot, issues, status, side, time: { known: true, currentIsPs: !issues.includes('lt') } });
  const list = [mk(41, 0, ['rate', 'lt'], 'behind'), mk(255, 0, ['lt'], 'behind'), mk(477, 0, [], 'fine'), mk(null, 143, ['lt', 'tot', 'idle'], 'behind'), mk(81, null, ['rate'], 'behind')];
  const s = api.summarize(list, S, 'IB', 6);
  assert.equal(s.headcount, 5);
  assert.equal(s.atRate, 2);
  assert.equal(s.rated, 4);
  assert.equal(s.totSum, 143);
  assert.equal(s.notLt, 3);
  assert.equal(s.ltOk, 2);
  assert.equal(s.idleCount, 1);
  assert.equal(s.onBoard, 6);
});

test('an Away reason takes the AA out of the rate math and problem counts, not out of headcount', () => {
  const mk = (pct, tot, issues, status, away = '') => ({ active: true, pct, rate: pct == null ? null : pct * 1.1, tot, issues, status, side: 'IB', away, time: { known: true, currentIsPs: !issues.includes('lt') } });
  const list = [mk(41, 20, ['rate', 'lt'], 'behind', 'learning'), mk(120, 0, [], 'fine'), mk(60, 0, ['rate', 'idle'], 'behind')];
  const s = api.summarize(list, S, 'IB', 3);
  assert.equal(s.headcount, 3);
  assert.equal(s.away, 1);
  assert.equal(s.rated, 2);
  assert.equal(s.atRate, 1);
  assert.equal(s.belowRate, 1);
  assert.equal(s.notLt, 0);
  assert.equal(s.ltChecked, 2);
  assert.equal(s.behind, 1);
  assert.equal(s.totSum, 20, 'time off task still adds up for everyone');
  assert.equal(Math.round(s.avgPct), 90);
});

test('LMS sign-in pages are recognised, including the sso-auth redirect', () => {
  assert.equal(api.needsLmsSignIn('https://sso-auth.example.com/SSO/redirect?response_type=id_token', 200), true);
  assert.equal(api.needsLmsSignIn('https://sso-auth.example.com/login?next=x', 200), true);
  assert.equal(api.needsLmsSignIn('https://lms-portal.example.com/employee/timeDetails', 401), true);
  assert.equal(api.needsLmsSignIn('https://lms-portal.example.com/employee/timeDetails', 200), false);
  assert.equal(api.needsLmsSignIn('', 200), false);
});

test('LMS query end rounds up to the next quarter hour and never passes the shift end', () => {
  assert.equal(api.queryEnd(win, T(23, 22, 4)), T(23, 22, 15));
  assert.equal(api.queryEnd(win, T(24, 6, 29)), T(24, 6, 30));
});

test('custom window: quarter hours, 24 h cap, breaks from every shift it touches', () => {
  const w = api.customWindow(T(23, 18, 50), T(24, 3, 10), S);
  assert.equal(w.start, T(23, 18, 45));
  assert.equal(w.end, T(24, 3, 15));
  assert.deepEqual(plain(w.breaks), [[T(23, 22, 30), T(23, 23, 0)], [T(24, 2, 30), T(24, 3, 0)]]);
  const long = api.customWindow(T(22, 0, 0), T(24, 12, 0), S);
  assert.equal(long.end - long.start, 24 * 60 * MIN);
});

test('board window: a past shift is history, the running one is live', () => {
  const past = api.boardWindow({ mode: 'shift', date: '2026-11-22', shift: 'nights' }, S, NOW);
  assert.equal(past.start, T(22, 19, 0));
  assert.equal(past.end, T(23, 6, 30));
  assert.equal(past.live, false);
  const days = api.boardWindow({ mode: 'shift', date: '2026-11-23', shift: 'days' }, S, NOW);
  assert.equal(days.start, T(23, 7, 0));
  assert.equal(days.live, false);
  const live = api.boardWindow({ mode: 'live' }, S, NOW);
  assert.equal(live.start, T(23, 19, 0));
  assert.equal(live.live, true);
  const custom = api.boardWindow({ mode: 'custom', from: '2026-11-23T20:00', to: '2026-11-23T21:30' }, S, NOW);
  assert.equal(custom.start, T(23, 20, 0));
  assert.equal(custom.live, false);
});

test('limiter never runs more than n jobs at once', async () => {
  const lim = api.limiter(3);
  let running = 0, peak = 0;
  const job = () => new Promise(r => { running++; peak = Math.max(peak, running); setTimeout(() => { running--; r(1); }, 5); });
  const out = await Promise.all(Array.from({ length: 10 }, () => lim(job)));
  assert.equal(out.length, 10);
  assert.equal(peak, 3);
});

test('staffing history: who was on a PS zone during the window, and where', () => {
  const layout = [
    { dept: 'ib', area: 'rpnd', label: 'RPND', psKeys: ['PROBLEM-SOLVE_GARAGE', 'PROBLEM-SOLVE_EAST-JP'] },
    { dept: 'ob', area: 'uis', label: 'UIS', psKeys: ['UIS_UIS-PS'] },
  ];
  const w = api.buildShift('nights', new Date(2026, 10, 22), S); // 11/22 19:00 -> 11/23 06:30
  const iso = t => new Date(t).toISOString();
  const recs = [
    { associate: 'psall', associate_name: 'Ps All', section: 'PROBLEM-SOLVE', zone: 'GARAGE', start_time: iso(T(22, 18, 55)), is_active: false },
    { associate: 'psall', associate_name: 'Ps All', section: 'PROBLEM-SOLVE', zone: 'GARAGE', start_time: iso(T(23, 7, 0)), is_active: true },
    { associate: 'moved', section: 'PROBLEM-SOLVE', zone: 'EAST-JP', start_time: iso(T(22, 19, 0)), end_time: iso(T(22, 20, 0)) },
    { associate: 'moved', section: 'STATION', zone: 'STATION-10', start_time: iso(T(22, 20, 0)), end_time: iso(T(23, 6, 30)) },
    { associate: 'station', section: 'STATION', zone: 'STATION-10', start_time: iso(T(22, 19, 0)), end_time: iso(T(23, 6, 30)) },
    { associate: 'uisps', section: 'UIS', zone: 'UIS-PS', start_time: iso(T(22, 19, 5)), end_time: iso(T(23, 6, 0)) },
    { associate: 'before', section: 'PROBLEM-SOLVE', zone: 'GARAGE', start_time: iso(T(22, 7, 0)), end_time: iso(T(22, 17, 0)) },
  ];
  const people = api.historyPeople(recs, layout, w, T(24, 12, 0));
  assert.equal(people.psall.inPs, true);
  assert.equal(people.psall.areaLabel, 'RPND');
  assert.equal(Math.round(people.psall.psMins), 690);   // 19:00 -> 06:30, ended by the next record
  assert.equal(people.moved.inPs, true);                // on a PS zone for part of the window
  assert.equal(Math.round(people.moved.psMins), 60);
  assert.equal(people.moved.zone, 'EAST-JP');
  assert.equal(people.station.inPs, false);
  assert.equal(people.uisps.areaLabel, 'UIS');
  assert.equal(people.uisps.dept, 'ob');
  assert.ok(!people.before, 'a placement that ended before the window is not in it');
});

test('history window: judged on the whole window, clocking out at the end is not "off clock"', () => {
  const w = Object.assign(api.buildShift('nights', new Date(2026, 10, 22), S), { live: false });
  const c = { win: w, now: w.end, s: S, live: false, psFns: [] };
  const timeRows = [seg('OnClock/Paid', T(22, 19, 0), T(23, 6, 30)), seg('IB Problem Solve', T(22, 19, 0), T(23, 6, 30))];
  const rows = steady('FCReceiveWebUIWebsite', T(22, 19, 5), T(23, 6, 25), 1, 2);
  const p = person({ zr: { inPs: true, clock: 'in', dept: 'ib', perms: ['IB PS'] } });
  p.time = api.analyzeTime(timeRows, null, c);
  p.act = api.analyzeActivity(rows, p.time, c);
  api.evaluate(p, c);
  assert.equal(p.state, 'ps');
  assert.equal(p.active, true);
  assert.equal(p.ltOk, true);
  // PS LT for the night but nothing scanned: not problem solving
  const q = person({ zr: { inPs: true, clock: 'in', dept: 'ib', perms: ['IB PS'] } });
  q.time = api.analyzeTime(timeRows, null, c);
  q.act = api.analyzeActivity(steady('StowApp', T(22, 19, 5), T(23, 6, 25), 5, 1), q.time, c);
  api.evaluate(q, c);
  assert.equal(q.state, 'lt-no-work');
});

test('date range: which shifts are pulled', () => {
  const v = (from, to, shift) => ({ rangeFrom: from, rangeTo: to, rangeShift: shift });
  const nights = api.rangeWindows(v('2026-11-20', '2026-11-23', 'nights'), S, NOW).wins;
  assert.deepEqual(plain(nights.map(w => [w.type, w.start, w.live])), [
    ['nights', T(20, 19, 0), false], ['nights', T(21, 19, 0), false], ['nights', T(22, 19, 0), false], ['nights', T(23, 19, 0), true],
  ]);
  // Both shifts, dates typed backwards, and shifts that haven't started are left out
  const both = api.rangeWindows(v('2026-11-25', '2026-11-22', 'both'), S, NOW).wins;
  assert.deepEqual(plain(both.map(w => `${w.type} ${new Date(w.start).getDate()}`)), ['days 22', 'nights 22', 'days 23', 'nights 23']);
  const big = api.rangeWindows(v('2026-09-01', '2026-11-22', 'both'), S, NOW);
  assert.equal(big.wins.length, api.CONFIG.maxRangeShifts);
  assert.equal(big.capped, true);
});

test('date range: an AA adds up across shifts (units over hours, LT counts, worst idle, TOT)', () => {
  const night = d => Object.assign(api.buildShift('nights', new Date(2026, 10, d), S), { live: false });
  // What pullWindow leaves on a person for one shift
  const shiftP = (over, act, time) => Object.assign({
    login: 'aa', empId: '', name: 'Sample,Avery', placed: true, active: true, pending: false, side: 'IB', state: 'ps', issues: [], sources: new Set(['Roster']),
    zr: { inPs: true, areaLabel: 'RPND', zone: 'GARAGE', dept: 'ib', perms: ['IB PS'] },
    act: Object.assign({ known: true, units: { IB: 0, OB: 0 }, countedMins: 0, psScans: 0, lastAt: null, lastPsAt: null, idleMax: null }, act),
    time: Object.assign({ known: true, psMins: 0, tot: 0, fnMins: {} }, time),
  }, over);
  const shifts = [
    { win: night(20), people: [shiftP({}, { units: { IB: 1100, OB: 0 }, countedMins: 600, psScans: 400, lastAt: T(21, 6, 20), idleMax: { start: T(20, 23, 40), end: T(21, 0, 5), mins: 25, kind: 'gap' } }, { psMins: 600, tot: 5 })] },
    // only known by login this shift, Empl ID learned the next: still one person
    { win: night(21), people: [shiftP({ state: 'no-lt', issues: ['lt'] }, { units: { IB: 550, OB: 0 }, countedMins: 600, psScans: 200, lastAt: T(22, 6, 10), idleMax: { start: T(21, 20, 0), end: T(21, 20, 50), mins: 50, kind: 'gap' } }, { psMins: 0, tot: 40 })] },
    { win: night(22), people: [shiftP({ empId: '111111111' }, { units: { IB: 0, OB: 140 }, countedMins: 120, psScans: 90, lastAt: T(23, 6, 25) }, { psMins: 120, tot: 0 }),
      shiftP({ login: 'other', placed: false, active: false, state: 'not-placed' })] },   // LT'd PS elsewhere: not added
  ];
  const out = api.aggregateShifts(shifts, S);
  assert.equal(out.length, 1);
  const p = out[0];
  assert.equal(p.range, true);
  assert.equal(p.shiftsDone, 3);
  assert.equal(p.empId, '111111111');
  // 1100/110 + 550/110 + 140/70 = 17 earned hours over 1320 min (22 h) = 77%
  assert.equal(Math.round(p.pct), 77);
  assert.equal(p.side, 'IB');
  assert.equal(Math.round(p.rate), Math.round(0.7727 * 110));
  assert.deepEqual(plain(p.counts), { ps: 2, noLt: 1, noWork: 0, unknown: 0, off: 0, pending: 0 });
  assert.equal(p.state, 'no-lt');
  assert.ok(p.issues.includes('lt') && p.issues.includes('rate') && p.issues.includes('idle'));
  assert.equal(p.status, 'behind');
  assert.equal(p.idleMins, 50);
  assert.equal(p.act.idleMax.start, T(21, 20, 0));
  assert.equal(p.tot, 45);
  assert.equal(p.act.psScans, 690);
  assert.equal(p.act.lastAt, T(23, 6, 25));
  assert.equal(p.lastWin.start, T(22, 19, 0));
  assert.equal(p.zr.areaLabel, 'RPND');
});

test('on a PS zone but not PS trained: off the board', () => {
  const zr = { people: {
    trained: { login: 'trained', name: 'Has Role', inPs: true, clock: 'in', perms: ['IB PS'] },
    packer: { login: 'packer', name: 'No Role', inPs: true, clock: 'in', perms: ['Pack', 'Dock Loader'] },
    unknown: { login: 'unknown', name: 'No Perms Read', inPs: true, clock: 'in', perms: [] },
  } };
  const trainedOf = z => (z.perms.length ? api.psRoleNames(z.perms).length > 0 : null);
  const people = api.buildCandidates({ IB: null, OB: null }, zr, api.parseWatch('packer2'), {}, trainedOf);
  const by = l => people.find(p => p.login === l);
  assert.equal(by('trained').placed, true);
  assert.equal(by('packer').placed, false);
  assert.equal(by('packer').untrained, true);
  assert.equal(by('unknown').placed, true);   // roles unknown: not dropped
  const p = evalWith([seg('OnClock/Paid', T(23, 19, 0), null)], [], { placed: false, untrained: true, zr: zr.people.packer });
  assert.equal(p.state, 'untrained');
  assert.equal(p.active, false);
});

test('report card: time off task built up and cleared, part of shift, worked shifts', () => {
  const w = Object.assign(api.buildShift('nights', new Date(2026, 10, 22), S), { live: false });
  const c = { win: w, now: w.end, s: S, live: false, psFns: [] };
  const rows = [
    seg('OnClock/Paid', T(22, 18, 55), T(23, 6, 30)),
    seg('IB Problem Solve', T(22, 19, 12), T(22, 22, 0)),
    // 22:00-22:40 no LT, including 10 min of break, then Stow
    seg('Stow to Prime', T(22, 22, 40), T(22, 23, 40)),
    // 23:40-00:10 no LT, then PS
    seg('IB Problem Solve', T(23, 0, 10), T(23, 6, 0)),
    // 06:00-06:30 no LT to clock-out
  ];
  const tot = api.totBlocks(rows, c);
  assert.deepEqual(plain(tot.map(b => [b.start, b.end, Math.round(b.mins), b.cleared, b.clearedBy])), [
    [T(22, 19, 0), T(22, 19, 12), 12, true, 'IB Problem Solve'],
    [T(22, 22, 0), T(22, 22, 40), 30, true, 'Stow to Prime'],
    [T(22, 23, 40), T(23, 0, 10), 30, true, 'IB Problem Solve'],
    [T(23, 6, 0), T(23, 6, 30), 30, false, ''],
  ]);
  assert.equal(api.shiftPart(T(22, 19, 5), w).text, 'hour 1 of 12 · start of shift');
  assert.equal(api.shiftPart(T(22, 21, 30), w).text, 'hour 3 of 12 · first half');
  assert.equal(api.shiftPart(T(22, 23, 15), w).where, 'right after break');
  assert.equal(api.shiftPart(T(23, 2, 20), w).where, 'right before break');
  assert.equal(api.shiftPart(T(23, 6, 10), w).text, 'hour 12 of 12 · end of shift');
  assert.equal(Math.round(api.workedMins(rows, w, w.end)), 690);
  assert.equal(api.workedMins([], w, w.end), 0);
});

test('report card: one shift, every inactive block with where it was, hour by hour', () => {
  const w = Object.assign(api.buildShift('nights', new Date(2026, 10, 22), S), { live: false });
  const timeRows = [seg('OnClock/Paid', T(22, 18, 56), T(23, 6, 30)), seg('Receive Support♦IB Problem Solve', T(22, 19, 2), T(23, 6, 30))];
  const actRows = [...steady('FCReceiveWebUIWebsite', T(22, 19, 5), T(22, 21, 20), 1, 2), ...steady('apex', T(22, 22, 5), T(23, 6, 20), 1, 2)];
  const x = api.cardShift({ timeRows, actRows, hot: null, errors: [] }, w, S, [], T(24, 12, 0), { login: 'sample' });
  assert.equal(x.label, 'Sun 11/22 · Nights');
  assert.equal(x.p.login, 'sample');
  assert.ok(x.p.pct > 100, String(x.p.pct));
  const gap = x.idle.find(b => b.start === T(22, 21, 20));
  assert.ok(gap, 'the 45 min gap is listed');
  assert.equal(Math.round(gap.mins), 45);
  assert.equal(gap.part.text, 'hour 3 of 12 · first half');
  assert.equal(gap.before, 'FCReceiveWebUIWebsite');
  assert.equal(gap.after, 'apex');
  assert.deepEqual(plain(x.tot.map(b => [Math.round(b.mins), b.cleared])), [[2, true]]);   // 19:00-19:02 until the PS LT
  assert.equal(x.hours.length, 12);
  assert.equal(Math.round(x.hours[2].idle), 40);   // 21:20-22:00 in the 21:00 hour
  const sum = api.cardSummary([x, x], S);
  assert.equal(sum.shifts, 2);
  assert.equal(sum.idleCount, x.idle.length * 2);
  assert.equal(sum.totCount, 2);
  assert.equal(Math.round(sum.pct), Math.round(x.p.pct));
});


test('inactive event shows overlapping LT functions and gaps within its own time window', () => {
  const segs = [{ start: 30, end: 80, title: 'Learning' }, { start: 0, end: 20, title: 'Stow' }];
  assert.deepEqual(plain(api.inactiveLaborTracking(segs, 10, 60, true)), [
    { start: 10, end: 20, title: 'Stow' },
    { start: 20, end: 30, title: 'No LT recorded' },
    { start: 30, end: 60, title: 'Learning' },
  ]);
  assert.deepEqual(plain(api.inactiveLaborTracking([], 10, 60, false)), [
    { start: 10, end: 60, title: 'LT data unavailable' },
  ]);
});
