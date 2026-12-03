// Browser test for PS Pulse against synthetic LMS and Roster (tests/ps-pulse-fixtures.js; no real network or people).
// Run: node "Problem Solver's/tests/ps-pulse.browser.cjs" [screenshot-folder]
// Needs Playwright with Chromium (npm i -D playwright && npx playwright install chromium).
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const F = require('./ps-pulse-fixtures.js');

const SCRIPT = fs.readFileSync(path.join(__dirname, '..', 'PS_Pulse.user.js'), 'utf8');
const NOW = new Date(F.NOW);

async function newPage(browser, shots, opts = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  await page.clock.setFixedTime(opts.now || NOW);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // Script errors only; the browser's own "Failed to load resource" lines are expected for the simulated 429.
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const seen = { rollup: 0, rollupWindows: [], employeeReports: [], ids: new Set(), act: {}, zr: {}, history: [] };
  const fulfill = (route, res) => route.fulfill({ status: res.status, contentType: res.contentType, headers: { 'access-control-allow-origin': '*' }, body: res.body });
  await page.route('https://lms-portal.example.com/**', async route => {
    const u = new URL(route.request().url());
    const g = k => u.searchParams.get(k);
    if (u.pathname === '/reports/functionRollup') {
      seen.rollup++;
      seen.rollupWindows.push(`${g('startDateIntraday')} ${g('startHourIntraday')}:${g('startMinuteIntraday')}-${g('endDateIntraday')} ${g('endHourIntraday')}:${g('endMinuteIntraday')}`);
      assert.equal(g('spanType'), 'Intraday');
    }
    const raw = g('employeeId');
    if (raw) {
      seen.employeeReports.push({ page: u.pathname, date: g('startDateIntraday'), hour: g('startHourIntraday'), endDate: g('endDateIntraday'), endHour: g('endHourIntraday') });
      if (seen.signInRequired) return route.fulfill({ status: 401, body: 'Sign-in required' });
      const aa = F.AAS.find(a => a.id === raw || a.login === raw);
      const id = aa ? aa.id : raw;
      seen.ids.add(id);
      if (u.pathname === '/employee/activityDetails') (seen.act[id] = seen.act[id] || []).push(`${g('startHourIntraday')}:${g('startMinuteIntraday')}`);
    }
    if (u.pathname === '/employee/activityDetails') {
      if (seen.failActivity === raw) return route.fulfill({ status: 503, body: 'Temporarily unavailable' });
      if (seen.holdActivity) await seen.holdActivity;
    }
    return fulfill(route, F.handle(u.toString()));
  });
  await page.route('https://roster.example.net/**', route => {
    const u = new URL(route.request().url());
    seen.zr[u.pathname] = (seen.zr[u.pathname] || 0) + 1;
    // UIS is busy the first time it's asked: Roster's 429
    if (opts.busyUis && u.pathname === '/roster/api/site1/ob/uis/live/current_staffing/' && seen.zr[u.pathname] === 1) return route.fulfill({ status: 429, contentType: 'application/json', body: '{}' });
    if (u.pathname === '/staffing-history/site1/api/data/') seen.history.push(u.search);
    return fulfill(route, F.handle(u.toString()));
  });
  // Tampermonkey stand-ins. Cross-site requests go through the routes above.
  await page.addInitScript(() => {
    window.GM_getValue = (k, d) => localStorage.getItem(k) ?? d;
    window.GM_setValue = (k, v) => localStorage.setItem(k, v);
    window.GM_setClipboard = text => { window.__copied = text; };
    window.GM_xmlhttpRequest = o => {
      fetch(o.url, { headers: { Accept: (o.headers && o.headers.Accept) || '*/*' }, cache: 'no-store' })
        .then(r => r.text().then(responseText => o.onload({ status: r.status, finalUrl: o.url, responseText })))
        .catch(() => o.onerror && o.onerror({}));
    };
  });
  return { page, errors, seen };
}

const readRows = page => page.$$eval('#psp-table tbody tr', trs => trs.map(tr => ({
  cls: tr.className, login: tr.querySelector('.psp-who a, .psp-who b').textContent,
  // cells by column (columns can be turned off); a pending row has one wide cell
  ...(c => ({ clock: c('working'), lt: (tr.querySelector('[data-col="lt"] .psp-pill') ? tr.querySelector('[data-col="lt"] .psp-pill').textContent.trim() : c('lt')),
    rate: c('rate'), tot: c('tot'), idle: c('idle'), zone: c('zone'), who: c('who') }))(k => { const td = tr.querySelector(`[data-col="${k}"]`); return td ? td.textContent.trim() : ''; }),
  title: tr.title,
})));
const table = rows => console.table(rows.map(({ title, ...r }) => r));
const settle = page => page.waitForFunction(() => !document.getElementById('psp-progress').textContent && /updated/.test(document.getElementById('psp-foot').textContent), null, { timeout: 30000 });
const pull = async page => { await page.click('[data-act="pull"]'); await page.waitForTimeout(300); await settle(page); };

async function onLms(browser, shots) {
  const { page, errors, seen } = await newPage(browser, shots, { busyUis: true });
  await page.goto('https://lms-portal.example.com/');
  await page.addScriptTag({ content: SCRIPT });
  await page.click('#psp-fab');
  await settle(page);
  assert.match(await page.textContent('.psp-title'), /made by Jonathan Roa/);
  assert.match(await page.textContent('.psp-title'), /made by Jonathan Roa · v1\.7\.0$/);   // title line: credit + version only
  assert.equal(await page.locator('#psp-site').count(), 0);
  assert.equal(await page.locator('#psp-root').getAttribute('data-theme'), 'light');
  assert.equal(await page.getAttribute('[data-act="theme"]', 'aria-label'), 'Dark mode');
  await page.click('[data-act="theme"]');
  assert.equal(await page.locator('#psp-root').getAttribute('data-theme'), 'dark');
  assert.equal(await page.getAttribute('[data-act="theme"]', 'aria-label'), 'Light mode');
  assert.equal(await page.locator('.psp-modal').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(19, 30, 46)');
  // Header: two short lines; the exact window and the breaks are in the tooltip
  assert.equal(await page.locator('#psp-breaks').count(), 0);
  assert.match(await page.textContent('#psp-window'), /^LIVE\s*Mon Nov 23 · FHN$/);
  assert.equal(await page.getAttribute('#psp-window', 'title'), 'Nov 23, 2026 · 7:00 PM – Nov 24 6:30 AM\nScheduled breaks: 10:30 PM – 11:00 PM, 2:30 AM – 3:00 AM');
  assert.match(await page.textContent('#psp-wintext'), /Nov 23 · 7:00 PM – 6:30 AM/);
  assert.match(await page.textContent('#psp-tiles'), /At rate.*Avg to goal.*Time Off Task.*Headcount.*Idle 15m\+.*LT compliance/);
  assert.match(await page.textContent('#psp-assoc'), /Associates \(5\)/);
  // The Away reason picker is only on AAs who are behind (dakotao: NO LT), not on someone on rate
  const awayReason = page.locator('.psp-away[aria-label="Away reason for dakotao"]');
  const reasonToggle = page.locator('tr', { has: awayReason }).locator('.psp-away-reason summary');
  assert.equal(await page.locator('.psp-away[aria-label="Away reason for avsample"]').count(), 0);
  assert.equal(await awayReason.count(), 1);
  // The live night at 22:04 asks LMS for 19:00 -> 22:15 (next quarter hour)
  assert.ok(seen.rollupWindows.every(w => w === '2026/11/23 19:0-2026/11/23 22:15'), seen.rollupWindows.join(' | '));

  // PS by area, then filter to RPND
  const chips = await page.$$eval('#psp-zones [data-area]', bs => bs.map(b => b.textContent));
  assert.deepEqual(chips, ['All areas5', 'RPND4', 'IB Dock1']);
  await page.click('#psp-zones [data-area="IB Dock"]');
  assert.deepEqual((await readRows(page)).map(r => r.login), ['dockps']);
  await page.click('#psp-zones [data-area="RPND"]');
  const ib = await readRows(page);
  table(ib);
  assert.deepEqual(ib.map(r => r.login).sort(), ['avsample', 'blairex', 'dakotao', 'emersonq']);
  assert.equal(ib[0].login, 'avsample');
  assert.equal(ib[0].cls, 'st-fine');
  const row = l => ib.find(r => r.login === l);
  assert.match(row('avsample').rate, /^■ 176 /);
  assert.match(row('avsample').clock, /^● Workingscan 2 m ago · in 18:56$/);
  assert.match(row('emersonq').clock, /^◐ Idle 44 min 18:56$/);
  assert.match(row('avsample').who, /^Avery Sampleavsample↗IBIB PS$/, 'name, login, PS perms');
  assert.match(row('avsample').tot, /^2 m99% on task$/);
  assert.match(await page.textContent('#psp-tiles'), /● 3 working/);   // RPND: avsample, blairex, dakotao (emersonq is idle)
  assert.match(await page.textContent('[data-q="working"]'), /Working\s*3/);
  assert.match(row('blairex').rate, /^■ 58 /);
  assert.equal(row('blairex').cls, 'st-behind');
  assert.equal(row('dakotao').lt, 'NO LT');
  assert.equal(row('emersonq').lt, 'NOT PSing');
  const order = ib.map(r => r.cls);
  assert.deepEqual(order, [...order].sort((a, b) => ['st-fine', 'st-watch', 'st-behind'].indexOf(a) - ['st-fine', 'st-watch', 'st-behind'].indexOf(b)));
  // LT'd into PS but at STATION-10 / Stow: never read from LMS, not counted
  assert.ok(!seen.ids.has('888888881'), 'stationx was read from LMS');
  assert.ok(!seen.ids.has('777777777'), 'grayw was read from LMS');
  assert.ok(!seen.ids.has('999999992'), 'packaa (not PS trained) was read from LMS');
  assert.match(await page.textContent('#psp-foot'), /1 LT'd into PS but not on a PS zone/);   // stationx; grayw is IB Dock
  assert.match(await page.textContent('#psp-foot'), /1 on a PS zone but not PS trained/);     // packaa
  assert.match(await page.textContent('#psp-banner'), /BEHIND/);
  if (shots) await page.locator('.psp-modal').screenshot({ path: path.join(shots, 'ps-pulse-lms.png') });
  await page.click('#psp-zones [data-area="ALL"]');

  await page.click('#psp-filtbtn');
  await page.check('[data-f="showOff"]');
  const offRows = await readRows(page);
  const st = offRows.find(r => r.login === 'stationx');
  assert.ok(st && st.cls === 'st-off' && st.lt === 'Not on PS board', JSON.stringify(st));
  assert.equal(st.rate, 'not counted');
  const pk = offRows.find(r => r.login === 'packaa');
  assert.ok(pk && pk.cls === 'st-off' && pk.lt === 'Not PS trained', JSON.stringify(pk));
  await page.uncheck('[data-f="showOff"]');
  await page.click('#psp-filtbtn');

  // Filters ▾ › Columns: turn Idle off and vs Goal on, then back
  await page.click('#psp-filtbtn');
  await page.uncheck('[data-colpick="idle"]');
  await page.check('[data-colpick="goal"]');
  assert.equal(await page.locator('#psp-table th[data-col="idle"]').count(), 0);
  assert.equal(await page.locator('#psp-table th[data-col="goal"]').count(), 1);
  assert.ok(await page.locator('[data-colpick="who"]').isDisabled(), 'the Problem Solver column always shows');
  await page.check('[data-colpick="idle"]');
  await page.uncheck('[data-colpick="goal"]');
  await page.click('#psp-filtbtn');
  assert.deepEqual(await page.locator('#psp-table th').evaluateAll(ths => ths.map(t => t.dataset.col)), ['zone', 'who', 'working', 'lt', 'work', 'rate', 'tot', 'idle', 'away']);

  // Associates quick filter: below rate
  await page.click('[data-q="rate"]');
  assert.deepEqual((await readRows(page)).map(r => r.login).sort(), ['blairex', 'emersonq']);
  await page.click('[data-q="all"]');

  // UIS answered 429 the first time and was retried
  assert.equal(seen.zr['/roster/api/site1/ob/uis/live/current_staffing/'], 2);
  await page.click('.psp-tab[data-side="OB"]');
  const ob = await readRows(page);
  table(ob);
  assert.equal(ob[0].login, 'caseyt');
  assert.equal(ob[0].cls, 'st-fine');
  // LT'd into OB PS in LMS, not on Roster at all: LMS alone puts them on the board
  const flo = ob.find(r => r.login === 'floatob');
  assert.ok(flo, 'LMS-only Problem Solver is on the board');
  assert.equal(flo.zone, '—');
  assert.match(flo.who, /^Robin Floatfloatob↗OBLMS only$/);
  assert.equal(flo.lt, 'PS ✓');
  const fin = ob.find(r => r.login === 'finleyz');
  // Never LT'd: TOT is solid red and "in TOT" since clock-in (LMS's open uncoded gap)
  assert.match(fin.tot, /^3 hr 4 m● in TOT since 18:56 · 0% on task$/);
  assert.equal(await page.locator('#psp-table tr', { hasText: 'finleyz' }).locator('[data-col="tot"]').getAttribute('class'), 'psp-totc t4 now');
  assert.match(await page.textContent('[data-q="tot"]'), /In TOT now\s*1/);
  assert.ok(fin, 'Roster-only AA resolved through LMS by login');
  assert.equal(fin.lt, 'NO LT');
  assert.ok(fin.idle.startsWith('2 hr 54 m'));
  await page.click('.psp-tab[data-side="IB"]');

  await page.click('[data-act="copy"]');
  const copied = await page.evaluate(() => window.__copied);
  console.log('\n' + copied + '\n');
  assert.match(copied, /Not LT'd to PS: dakotao/);
  assert.match(copied, /Below rate: .*blairex/);
  assert.doesNotMatch(copied, /stationx|grayw|Away:/);

  // Away reason: the open picker survives the board redrawing a minute later, and the reason counts
  assert.equal(await awayReason.isVisible(), false);
  await reasonToggle.click();
  assert.equal(await awayReason.isVisible(), true);
  assert.equal(await page.locator('#psp-table .psp-away:visible').count(), 1);
  assert.equal(await awayReason.inputValue(), '');
  await page.clock.setFixedTime(new Date(F.NOW + 60e3));
  await page.dispatchEvent('#psp-q', 'input');   // redraws the board; "x m ago" has changed
  assert.equal(await awayReason.isVisible(), true, 'the picker stays open while the board redraws');
  await page.clock.setFixedTime(NOW);
  await awayReason.selectOption('learning');
  assert.equal(await awayReason.isVisible(), false, 'picking a reason closes the picker');
  assert.equal(await awayReason.inputValue(), 'learning');
  assert.equal((await readRows(page)).find(r => r.login === 'dakotao').cls, 'st-away');
  const banner = await page.textContent('#psp-banner');
  assert.match(banner, /0not LT'd/);
  assert.match(banner, /1away/);
  assert.match(await page.textContent('[data-q="away"]'), /Away\s*1/);
  assert.match(await page.textContent('[data-q="lt"]'), /Not LT'd\s*0/);
  await page.click('[data-act="copy"]');
  const copiedAway = await page.evaluate(() => window.__copied);
  assert.match(copiedAway, /Not LT'd to PS: none/);
  assert.match(copiedAway, /Away: dakotao \(Learning\)/);

  // Find an AA: suggestions as you type; Enter opens the first one's report card
  await page.fill('#psp-q', 'emer');
  await page.waitForSelector('#psp-findlist:not([hidden]) [data-find]');
  assert.match(await page.textContent('#psp-findlist [data-find="0"]'), /^emersonq/);
  await page.press('#psp-q', 'Enter');
  await page.waitForSelector('#psp-card .psp-rc-row');
  assert.match(await page.textContent('#psp-rc-who'), /emersonq/);
  await page.click('[data-cact="close"]');
  // Someone not on this board (LT'd into PS, placed on Stow): known from the rollup, looked up straight in LMS
  await page.fill('#psp-q', 'gray');
  await page.waitForSelector('#psp-findlist:not([hidden]) [data-find]');
  const grayPick = page.locator('#psp-findlist [data-find]', { hasText: 'grayw' });
  assert.match(await grayPick.textContent(), /Not on PS board · last 7 days from LMS/);
  await grayPick.click();
  await page.waitForFunction(() => /checked/.test(document.getElementById('psp-rc-sub').textContent) && !document.getElementById('psp-rc-progress').textContent);
  assert.match(await page.textContent('#psp-rc-who'), /grayw/);
  assert.match(await page.textContent('#psp-rc-sub'), /2026-11-17 → 2026-11-23 · Nights \+ Days/);
  assert.equal(await page.getAttribute('[data-cshift="both"]', 'aria-pressed'), 'true');
  await page.click('[data-cact="close"]');
  await page.fill('#psp-q', '');
  await page.dispatchEvent('#psp-q', 'input');
  assert.equal(await page.isVisible('#psp-findlist'), false);

  // A second pull reuses the PS labor rollup and only re-reads the last 30 min of activity
  const rollupsBefore = seen.rollup;
  const previousRows = await readRows(page);
  let releaseActivity;
  seen.holdActivity = new Promise(resolve => { releaseActivity = resolve; });
  try {
    await page.click('[data-act="refresh"]');
    await page.waitForFunction(() => /Reading LMS/.test(document.getElementById('psp-progress').textContent));
    assert.deepEqual(await readRows(page), previousRows, 'existing rows stay visible while refresh requests are pending');
  } finally {
    releaseActivity();
    seen.holdActivity = null;
  }
  await settle(page);
  assert.equal(seen.rollup, rollupsBefore);
  assert.equal(await awayReason.inputValue(), 'learning', 'refresh restores the away reason');
  assert.deepEqual(seen.act['111111111'], ['19:0', '21:30']);
  // Same rate after merging the short re-read into the rows already held
  assert.match((await readRows(page)).find(r => r.login === 'avsample').rate, /^■ 176 /);

  await page.click('[data-act="settings"]');
  const diag = await page.textContent('#psp-diag');
  assert.match(diag, /IB rollup: reused/);
  assert.match(diag, /Roster live: .*6\/6 areas/);
  assert.match(diag, /only re-read the last 30 min/);
  assert.ok(seen.rollup >= 2);
  await page.click('[data-act="settings"]');

  // Only these AAs: straight to LMS, and one AA opens their report card by itself
  await page.click('#psp-winchip');
  await page.fill('[data-v="only"]', 'caseyt');
  await pull(page);
  await page.waitForSelector('#psp-card .psp-rc-row');
  assert.match(await page.textContent('#psp-rc-who'), /caseyt/);
  assert.equal(await page.locator('.psp-rc').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(19, 30, 46)');
  await page.click('[data-cact="theme"]');
  assert.equal(await page.locator('#psp-root').getAttribute('data-theme'), 'light');
  await page.click('[data-cact="theme"]');
  assert.match(await page.textContent('#psp-rc-sub'), /1 shift worked of 1 checked/);
  seen.holdActivity = new Promise(resolve => { releaseActivity = resolve; });
  try {
    await page.click('[data-cact="pull"]');
    await page.waitForFunction(() => document.getElementById('psp-rc-progress').textContent);
    assert.equal(await page.locator('#psp-card .psp-rc-row').count(), 1, 'the existing report stays visible during a pull');
  } finally {
    releaseActivity();
    seen.holdActivity = null;
  }
  await page.waitForFunction(() => !document.getElementById('psp-rc-progress').textContent);
  await page.click('[data-cact="close"]');
  await page.click('.psp-tab[data-side="ALL"]');
  assert.deepEqual((await readRows(page)).map(r => r.login), ['caseyt']);
  await page.click('#psp-winchip');
  await page.fill('[data-v="only"]', '');
  await page.click('#psp-winchip');
  await page.click('.psp-tab[data-side="IB"]');
  await page.click('[data-act="settings"]');
  await page.fill('[data-s="nightsBreak1"]', '22:45');
  await page.click('[data-sact="lock"]');
  await settle(page);
  assert.match(await page.getAttribute('#psp-window', 'title'), /Scheduled breaks: 10:45 PM – 11:15 PM, 2:30 AM – 3:00 AM$/);
  assert.ok(await page.locator('[data-s="nightsBreak1"]').isDisabled());
  assert.ok(await page.isVisible('#psp-set-locked'), 'locked settings say so');
  assert.ok(await page.locator('[data-sact="reset"]').isDisabled());

  await page.reload();
  await page.addScriptTag({ content: SCRIPT });
  await page.click('#psp-fab');
  await settle(page);
  await page.click('[data-act="settings"]');
  assert.equal(await page.inputValue('[data-s="nightsBreak1"]'), '22:45');
  assert.equal(await awayReason.inputValue(), 'learning', 'reloading retains the shift annotation');
  assert.equal(await page.locator('#psp-root').getAttribute('data-theme'), 'dark');
  assert.equal(await page.getAttribute('[data-act="theme"]', 'aria-label'), 'Light mode');
  assert.ok(await page.locator('[data-sact="save"]').isDisabled());
  await page.click('[data-sact="lock"]');
  assert.ok(await page.locator('[data-s="nightsBreak1"]').isEnabled());
  assert.equal(await page.isVisible('#psp-set-locked'), false);
  await page.click('[data-sact="reset"]');
  await settle(page);
  assert.match(await page.getAttribute('#psp-window', 'title'), /10:30 PM – 11:00 PM/);

  // Close the shift in the same tab, then fail one Activity Details report on its first historical pull.
  const activityBeforeClose = seen.act['111111111'].length;
  const successfulBeforeClose = seen.act['222222222'].length;
  const rollupsBeforeClose = seen.rollup;
  await page.clock.setFixedTime(new Date(2026, 10, 24, 12, 0));
  await page.selectOption('[data-v="mode"]', 'shift');
  await page.fill('[data-v="date"]', '2026-11-23');
  await page.selectOption('[data-v="shift"]', 'nights');
  seen.failActivity = '111111111';
  await pull(page);
  assert.deepEqual(seen.act['111111111'].slice(activityBeforeClose), ['19:0'], 'history requests the full shift after a live pull');
  assert.equal(seen.rollup, rollupsBeforeClose + 2, 'history fetches fresh rollups after a live pull');
  assert.equal(seen.act['222222222'].length, successfulBeforeClose + 1);
  seen.failActivity = null;
  await page.click('[data-act="refresh"]');
  await settle(page);
  assert.equal(await awayReason.inputValue(), 'learning', 'the finished shift retains its live annotation');
  await reasonToggle.click();
  await awayReason.selectOption('');
  assert.equal(await awayReason.isVisible(), false);
  await page.click('[data-act="refresh"]');
  await settle(page);
  assert.equal(await awayReason.inputValue(), '', 'clearing the annotation persists');
  assert.deepEqual(seen.act['111111111'].slice(activityBeforeClose), ['19:0', '19:0'], 'a failed historical activity read can be retried');
  assert.equal(seen.act['222222222'].length, successfulBeforeClose + 1, 'a completed historical read is reused');
  assert.deepEqual(errors, []);
  await page.close();
}

async function onRoster(browser, shots) {
  const { page, errors, seen } = await newPage(browser, shots);
  await page.goto('https://roster.example.net/roster/site1/ib/rpnd/');
  await page.addScriptTag({ content: SCRIPT });
  // First refresh runs by itself a few seconds after load and paints the badges
  await page.waitForFunction(() => document.querySelectorAll('.psp-card-badge').length >= 4, null, { timeout: 20000 });
  const badges = await page.$$eval('.associate-card', cards => Object.fromEntries(cards.map(c => [c.id, (c.querySelector('.psp-card-badge') || {}).textContent || ''])));
  console.log(badges);
  assert.equal(badges.avsample, '⚡ 176 IB UPH');
  assert.equal(badges.blairex, '⚡ 58 IB UPH');
  assert.equal(badges.dakotao, '⚡ 120 IB UPHNO LT');
  assert.equal(badges.emersonq, '⚡ 88 IB UPHNOT PSing');
  assert.equal(badges.stationx, '', 'STATION-10 must not get a PS badge');
  assert.ok(!seen.ids.has('888888881'));
  assert.ok(await page.isVisible('#psp-fab.psp-fab-zr'));
  if (shots) await page.screenshot({ path: path.join(shots, 'ps-pulse-roster.png'), clip: { x: 0, y: 0, width: 1280, height: 320 } });

  await page.click('#psp-fab');
  await page.waitForSelector('#psp-table tbody tr');
  assert.deepEqual((await readRows(page)).map(r => r.login).sort(), ['avsample', 'blairex', 'dakotao', 'dockps', 'emersonq']);
  assert.deepEqual(errors, []);
  await page.close();
}

// Pulled the next day: a past shift and a date range, both from Roster staffing history.
async function history(browser, shots) {
  const { page, errors, seen } = await newPage(browser, shots, { now: new Date(2026, 10, 24, 12, 0) });
  await page.goto('https://lms-portal.example.com/');
  await page.addScriptTag({ content: SCRIPT });
  await page.click('#psp-fab');
  await settle(page);

  assert.match(await page.getAttribute('#psp-window', 'title'), /Scheduled breaks: 11:00 AM – 11:30 AM, 2:30 PM – 3:00 PM$/);

  // Past shift: the night of 11/23
  await page.selectOption('[data-v="mode"]', 'shift');
  await page.fill('[data-v="date"]', '2026-11-23');
  await page.dispatchEvent('[data-v="date"]', 'change');
  await page.selectOption('[data-v="shift"]', 'nights');
  await pull(page);
  assert.match(await page.textContent('#psp-window'), /^HISTORY\s*Mon Nov 23 · FHN$/);
  assert.equal(seen.history.length, 1);
  const q = new URLSearchParams(seen.history[0]);
  assert.equal(q.get('start_time'), '2026-11-23T19:00');
  assert.equal(q.get('end_time'), '2026-11-24T06:30');
  assert.ok(seen.rollupWindows.includes('2026/11/23 19:0-2026/11/24 6:30'), seen.rollupWindows.join(' | '));
  await page.click('.psp-tab[data-side="ALL"]');
  const rows = await readRows(page);
  table(rows);
  // On a PS zone that night (blairex for the first hour); stationx and grayw weren't
  assert.deepEqual(rows.map(r => r.login).sort(), ['avsample', 'blairex', 'caseyt', 'dakotao', 'dockps', 'emersonq', 'finleyz', 'floatob']);
  assert.ok(rows.every(r => r.lt !== 'Off clock'));
  assert.equal(rows.find(r => r.login === 'avsample').clock, '18:56no clock-out', 'a past shift never reads "on clock"');   // the made-up 11/23 night stops at 22:04
  assert.match(await page.textContent('#psp-foot'), /history, no auto refresh/);
  if (shots) await page.locator('.psp-modal').screenshot({ path: path.join(shots, 'ps-pulse-history.png') });

  // Date range: four nights, one staffing-history read, one row per AA
  await page.selectOption('[data-v="mode"]', 'range');
  await page.fill('[data-v="rangeFrom"]', '2026-11-20');
  await page.dispatchEvent('[data-v="rangeFrom"]', 'change');
  await page.fill('[data-v="rangeTo"]', '2026-11-23');
  await page.dispatchEvent('[data-v="rangeTo"]', 'change');
  await page.selectOption('[data-v="rangeShift"]', 'nights');
  const rollupsBefore = seen.rollup;
  // A different window replaces the board right away and fills in as it reads (the past shift isn't held up)
  let releaseRange;
  seen.holdActivity = new Promise(resolve => { releaseRange = resolve; });
  try {
    await page.click('[data-act="pull"]');
    await page.waitForFunction(() => /RANGE/.test(document.getElementById('psp-window').textContent));
    assert.ok(await page.textContent('#psp-progress'), 'the range board shows while it is still reading');
    assert.doesNotMatch(await page.textContent('#psp-window'), /HISTORY/);
  } finally {
    releaseRange();
    seen.holdActivity = null;
  }
  await page.waitForTimeout(300);
  await settle(page);
  assert.match(await page.textContent('#psp-window'), /^RANGE\s*Nov 20 – Nov 23 · Nights · 4\/4 shifts$/);
  assert.equal(seen.history.length, 2);
  assert.equal(await page.getAttribute('#psp-window', 'title'), '');
  const rq = new URLSearchParams(seen.history[1]);
  assert.equal(rq.get('start_time'), '2026-11-20T19:00');
  assert.equal(rq.get('end_time'), '2026-11-24T06:30');
  assert.ok(seen.rollup > rollupsBefore, 'LMS is the source: the PS rollup is read for each shift');
  const range = await readRows(page);
  table(range);
  assert.deepEqual(range.map(r => r.login).sort(), ['avsample', 'blairex', 'caseyt', 'dakotao', 'dockps', 'emersonq', 'finleyz', 'floatob']);
  const rr = l => range.find(r => r.login === l);
  assert.equal(rr('avsample').lt, 'PS ✓ 4/4');
  assert.equal(rr('dakotao').lt, 'NO LT 2/4');        // LT'd to Stow on 11/20 and 11/23
  assert.equal(rr('finleyz').lt, 'NO LT 4/4');
  assert.equal(rr('avsample').clock, '46 hr 0 mpaid', 'a date range shows paid hours');
  assert.match(rr('avsample').title, /Shift by shift:\n11\/20 Nights: PS ✓ · \d+ UPH/);
  assert.match(rr('emersonq').idle, /^(\d+ hr )?\d+ m11\/\d\d \d\d:\d\d–/);  // worst idle block, with its date
  await page.click('[data-act="copy"]');
  const copied = await page.evaluate(() => window.__copied);
  console.log('\n' + copied + '\n');
  assert.match(copied, /Date range 2026-11-20 → 2026-11-23 · Nights · 4 shift\(s\)/);
  assert.match(copied, /Not LT'd to PS: .*dakotao \(2\/4\)/);
  if (shots) await page.locator('.psp-modal').screenshot({ path: path.join(shots, 'ps-pulse-range.png') });

  // Report card from a board row: emersonq's four nights, built from what was already read
  await page.locator('#psp-table a[data-card]', { hasText: 'emersonq' }).click();
  await page.waitForSelector('#psp-card .psp-rc-row');
  assert.match(await page.textContent('#psp-rc-sub'), /4 shifts worked/);
  // Who: name, login, badge, Empl ID; then the shift and how long they were problem solving
  const whoText = await page.textContent('#psp-rc-who');
  assert.match(whoText, /^Emerson Quinn/);
  assert.match(whoText, /LOGINemersonq/i);
  assert.match(whoText, /BADGE755555/i);
  assert.match(whoText, /ID555555555/);
  assert.match(whoText, /Nights · FHN · Mon Nov 23/);
  assert.match(whoText, /Problem Solving \d+ hr \d+ m · since 19:00/);
  assert.match(whoText, /PS LT on 4 of 4 shifts · 42 hr 0 m in all/);
  assert.equal(await page.locator('#psp-card .psp-rc-row').count(), 4);
  assert.match(await page.textContent('#psp-rc-body'), /Average rate.*PS LT time.*Inactive.*Time off task/);
  assert.match(await page.textContent('#psp-card .psp-rc-heading'), /Shift history \(4\)/);
  assert.equal(await page.locator('#psp-card .psp-rc-row').first().locator('button').getAttribute('aria-expanded'), 'true');
  const oldestShift = page.locator('#psp-card .psp-rc-row').last().locator('button');
  await oldestShift.press('Enter');
  assert.equal(await oldestShift.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#psp-card .psp-rc-detail').count(), 1);
  assert.deepEqual(await page.locator('#psp-card .psp-tl-lane > b').allTextContents(), ['Labor tracking', 'PS scans', 'Scheduled breaks', 'Inactivity', 'Hour by hour']);
  // Hour by hour is open under the timeline (no fold to click), one box per hour, each under its time on the axis
  const hourBoxes = page.locator('#psp-card .psp-rc-detail .psp-hours-track .psp-hr');
  assert.equal(await hourBoxes.count(), 12);
  assert.ok(await hourBoxes.first().isVisible());
  const [track, first, last] = await Promise.all([page.locator('#psp-card .psp-rc-detail .psp-hours-track').boundingBox(), hourBoxes.first().boundingBox(), hourBoxes.last().boundingBox()]);
  assert.ok(Math.abs(first.x - track.x) <= 2, 'the 19:00 hour starts at the left of the track');
  assert.ok(Math.abs(last.x + last.width - (track.x + track.width)) <= 2, 'the last hour ends at the shift end');
  assert.ok(last.width < first.width * 0.6, 'the 06:00-06:30 half hour is half as wide');
  assert.match(await hourBoxes.nth(2).textContent(), /21:00/);
  assert.ok(await page.locator('#psp-card .psp-tl-track .tl-scan').count() > 0);
  const detail = await page.textContent('#psp-card .psp-rc-detail');
  assert.match(detail, /Event breakdown/);
  await page.locator('#psp-card summary').filter({ hasText: 'Scan by scan' }).click();
  const toolActivity = page.getByRole('region', { name: 'LMS activity records' });
  const toolRows = toolActivity.locator('tbody tr');
  assert.equal(await toolRows.count(), 50);
  const firstActivity = await toolRows.first().textContent();
  assert.match(firstActivity, /Nov 20 · \d\d:\d\d:\d\d|Nov 21 · \d\d:\d\d:\d\d/);
  assert.equal(await toolRows.first().locator('td').nth(3).textContent(), 'apex');
  await page.getByRole('button', { name: 'Older', exact: true }).click();
  assert.notEqual(await toolRows.first().textContent(), firstActivity);
  await page.getByRole('button', { name: 'Newer', exact: true }).click();
  assert.equal(await toolRows.first().textContent(), firstActivity);
  // Hovering a scan row lights it up, drops a marker with its time on the timeline and lights the tick for that minute
  await toolRows.first().hover();
  const marker = page.locator('#psp-card .psp-rc-detail .tl-hover');
  assert.ok(await marker.isVisible(), 'a marker shows where the hovered scan sits on the timeline');
  const rowTime = (await toolRows.first().locator('td').first().textContent()).match(/\d\d:\d\d:\d\d/)[0];
  assert.match(await marker.textContent(), new RegExp(`^${rowTime} · `));
  assert.equal(await toolRows.first().getAttribute('class'), 'hl');
  assert.equal(await page.locator('#psp-card .tl-scan.hl').count(), 1);
  // Moving along the PS scans lane snaps to the nearest scan and lights up that minute's rows
  await page.locator('#psp-card .psp-rc-detail .tl-scans').scrollIntoViewIfNeeded();
  const lastTick = await page.locator('#psp-card .psp-rc-detail .tl-scans .tl-scan[data-at]').last().boundingBox();
  await page.mouse.move(lastTick.x + lastTick.width / 2, lastTick.y + lastTick.height / 2);
  assert.match(await marker.textContent(), /PS scans?$/);
  assert.ok((await page.locator('#psp-card .psp-tool-log tbody tr.hl').count()) >= 1);
  await page.mouse.move(5, 5);
  assert.equal(await page.locator('#psp-card .hl').count(), 0);
  // Labor tracking lane: the LT block under the mouse is outlined and a band with its label covers its span
  const lane = async key => { const l = page.locator(`#psp-card .psp-rc-detail .psp-tl-track[data-lane="${key}"]`); await l.scrollIntoViewIfNeeded(); return l.boundingBox(); };
  const lt = await lane('lt');
  await page.mouse.move(lt.x + lt.width * 0.5, lt.y + lt.height / 2);
  assert.match(await marker.textContent(), /^IB Problem Solve · \d\d:\d\d–\d\d:\d\d · /);
  assert.ok(await marker.evaluate(el => el.classList.contains('band')), 'an LT block gets a band over its span');
  assert.equal(await page.locator('#psp-card .psp-tl-track[data-lane="lt"] i.hl').count(), 1);
  // Inactivity lane: the 46 m block, with its Event breakdown row lit up
  const idleBlock = await page.locator('#psp-card .psp-rc-detail .psp-tl-track[data-lane="idle"] i.tl-idle:not(.tl-short)').first().boundingBox();
  await page.mouse.move(idleBlock.x + idleBlock.width / 2, idleBlock.y + idleBlock.height / 2);
  assert.match(await marker.textContent(), /^Inactive · 21:19–22:05 · 46 m$/);
  assert.match(await page.locator('#psp-card .psp-rc-events tbody tr.hl').textContent(), /^21:19–22:05/);
  // Between blocks it says so
  const idleLane = await lane('idle');
  await page.mouse.move(idleLane.x + idleLane.width * (7 / 11.5), idleLane.y + idleLane.height / 2);   // 02:00
  assert.match(await marker.textContent(), /^02:00 · no inactive block$/);
  // And back: hovering an Event breakdown row lights up its block and bands it on the timeline
  await page.locator('#psp-card .psp-rc-events tbody tr', { hasText: 'Inactive' }).first().hover();
  assert.equal(await page.locator('#psp-card .psp-tl-track[data-lane="idle"] i.hl').count(), 1);
  assert.match(await marker.textContent(), /^Inactive · 21:19–22:05 · 46 m$/);
  await page.mouse.move(5, 5);
  assert.equal(await page.locator('#psp-card .hl').count(), 0);
  const inactivity = page.locator('#psp-card .psp-rc-events tbody tr').filter({ hasText: 'Inactive' }).first();
  assert.match(await inactivity.locator('td').nth(3).textContent(), /Problem Solve/);
  assert.match(detail, /22:30–23:0030 mScheduled break/);
  assert.match(detail, /Inactive blocks \(10 m\+\)/);
  assert.match(detail, /hour 3 of 12 · first half/);   // the stretch with no scans after 21:20
  assert.match(detail, /apex → apex/);
  // Zoom to 21:00 - 22:30: the timeline marks it; events and scan by scan keep only that stretch
  await page.fill('#psp-card [data-ctime="timeFrom"]', '21:00');
  await page.dispatchEvent('#psp-card [data-ctime="timeFrom"]', 'change');
  await page.fill('#psp-card [data-ctime="timeTo"]', '22:30');
  await page.dispatchEvent('#psp-card [data-ctime="timeTo"]', 'change');
  await page.waitForSelector('#psp-card .tl-sel');
  const zoomed = await page.locator('#psp-card .psp-rc-events tbody tr').allTextContents();
  assert.equal(zoomed.length, 1, zoomed.join(' | '));
  assert.match(zoomed[0], /^21:19–22:05/);
  const zoomScans = page.getByRole('region', { name: 'LMS activity records' }).locator('tbody tr');
  assert.ok(await zoomScans.first().isVisible(), 'scan by scan opens when zoomed');
  const times = (await zoomScans.locator('td:first-child').allTextContents()).map(t => t.match(/(\d\d):(\d\d)/).slice(1).map(Number)).map(([h, m]) => h * 60 + m);
  assert.ok(times.every(t => t >= 21 * 60 && t < 22 * 60 + 30), 'only scans between 21:00 and 22:30');
  assert.equal(await page.locator('#psp-card .psp-tool-log td.psp-gap-big').count(), 1, 'the 46 m gap is highlighted');
  await page.click('#psp-card [data-czoom="clear"]');
  assert.equal(await page.locator('#psp-card .tl-sel').count(), 0);
  assert.ok((await page.locator('#psp-card .psp-rc-events tbody tr').count()) > 1);
  await page.click('[data-cact="close"]');
  await page.locator('#psp-table a[data-card]', { hasText: 'avsample' }).click();
  await page.locator('#psp-card .psp-rc-row').last().click();
  assert.match(await page.textContent('#psp-card .psp-rc-detail'), /19:00–19:02.*cleared 19:02 → IB Problem Solve/);   // time off task until the PS LT
  await page.click('[data-cact="close"]');

  // Named AA + date range: read straight from LMS (no Roster), card opens by itself
  const historyReads = seen.history.length;
  await page.click('#psp-winchip');
  await page.fill('[data-v="only"]', 'emersonq');
  await pull(page);
  await page.waitForSelector('#psp-card .psp-rc-row');
  assert.equal(seen.history.length, historyReads, 'no Roster history read for a named AA');
  assert.match(await page.textContent('#psp-rc-sub'), /4 shifts worked of 4 checked/);
  await page.locator('#psp-card .psp-rc-row').nth(1).click();
  if (shots) await page.locator('#psp-card .psp-rc').screenshot({ path: path.join(shots, 'ps-pulse-card.png') });
  await page.click('[data-cact="copy"]');
  const cardCopy = await page.evaluate(() => window.__copied);
  console.log('\n' + cardCopy.split('\n').slice(0, 6).join('\n') + '\n');
  assert.match(cardCopy, /PS Pulse report card · emersonq/);
  assert.match(cardCopy, /Inactive: \d\d:\d\d–\d\d:\d\d \d+ m \(hour 3 of 12 · first half\)/);
  // Both: pulls the same dates for both shifts right away
  await page.click('[data-cshift="both"]');
  await page.waitForFunction(() => /8 checked/.test(document.getElementById('psp-rc-sub').textContent) && !document.getElementById('psp-rc-progress').textContent);
  // The monthly pull stops early on an expired session and does not report unread shifts as unworked.
  seen.signInRequired = true;
  const beforeSignIn = seen.employeeReports.length;
  await page.getByRole('button', { name: 'Last 30 days', exact: true }).click();
  await page.getByRole('link', { name: 'Open LMS' }).waitFor();
  assert.doesNotMatch(await page.textContent('#psp-rc-body'), /No worked shift/);
  assert.match(await page.textContent('#psp-rc-sub'), /LMS access required/);
  const blocked = seen.employeeReports.slice(beforeSignIn);
  assert.ok(blocked.length > 0 && blocked.length <= 6);
  assert.ok(blocked.every(r => r.page === '/employee/timeDetails'));
  seen.signInRequired = false;
  await page.click('[data-cact="pull"]');
  assert.equal(await page.inputValue('[data-c="from"]'), '2026-10-26');
  assert.equal(await page.inputValue('[data-c="to"]'), '2026-11-24');
  assert.equal(await page.getAttribute('[data-cshift="both"]', 'aria-pressed'), 'true', 'the presets keep the Nights / Days / Both pick');
  await page.waitForFunction(() => /59 checked/.test(document.getElementById('psp-rc-sub').textContent));

  // Click time selects the scheduled day or night, regardless of the date range the card was on.
  await page.clock.setFixedTime(new Date(2026, 10, 24, 3, 0));
  const beforeNight = seen.employeeReports.length;
  await page.click('[data-cact="this"]');
  await page.waitForFunction(() => /Nights · .* of 1 checked/.test(document.getElementById('psp-rc-sub').textContent));
  assert.equal(await page.inputValue('[data-c="from"]'), '2026-11-23');
  assert.equal(await page.getAttribute('[data-cshift="nights"]', 'aria-pressed'), 'true');
  assert.ok(seen.employeeReports.slice(beforeNight).some(r => r.date === '2026/11/23' && r.hour === '19' && r.endDate === '2026/11/24' && r.endHour === '3'));

  await page.clock.setFixedTime(new Date(2026, 10, 24, 12, 0));
  const beforeDay = seen.employeeReports.length;
  await page.click('[data-cact="this"]');
  await page.waitForFunction(() => /Days · .* of 1 checked/.test(document.getElementById('psp-rc-sub').textContent));
  assert.equal(await page.inputValue('[data-c="from"]'), '2026-11-24');
  assert.equal(await page.getAttribute('[data-cshift="days"]', 'aria-pressed'), 'true');
  assert.ok(seen.employeeReports.slice(beforeDay).some(r => r.date === '2026/11/24' && r.hour === '7' && r.endHour === '12'));
  // Last shift: the latest one that has finished (at 12:00 that's the 11/23 night)
  await page.click('[data-cact="last"]');
  await page.waitForFunction(() => /Nights · .* of 1 checked/.test(document.getElementById('psp-rc-sub').textContent) && !document.getElementById('psp-rc-progress').textContent);
  assert.equal(await page.inputValue('[data-c="from"]'), '2026-11-23');
  assert.equal(await page.getAttribute('[data-cshift="nights"]', 'aria-pressed'), 'true');
  await page.click('[data-cact="close"]');
  await page.click('[data-act="close"]');
  await page.click('#psp-fab');
  assert.equal(await page.locator('#psp-progress').textContent(), '', 'reopening reuses the completed range');
  assert.equal(await page.locator('#psp-card').count(), 0, 'reopening the board leaves the report card closed');

  await page.reload();
  await page.addScriptTag({ content: SCRIPT });
  await page.click('#psp-fab');
  await settle(page);
  assert.equal(await page.inputValue('[data-v="mode"]'), 'range');
  assert.equal(await page.inputValue('[data-v="rangeFrom"]'), '2026-11-20');
  assert.equal(await page.inputValue('[data-v="rangeTo"]'), '2026-11-23');
  assert.equal(await page.inputValue('[data-v="only"]'), '', '"Only these AAs" is not kept after a reload');
  assert.equal(await page.locator('#psp-card').count(), 0, 'restoring a selection leaves the report card closed');
  assert.deepEqual(errors, []);
  await page.close();
}

// LMS's Time Details with the header and rows a column apart, both ways: still read as LT, not as start times.
async function shiftedTimeDetails(browser) {
  for (const layout of ['extraHead', 'extraCell']) {
    F.layout.time = layout;
    try {
      const { page, errors } = await newPage(browser);
      await page.goto('https://lms-portal.example.com/');
      await page.addScriptTag({ content: SCRIPT });
      await page.click('#psp-fab');
      await settle(page);
      const rows = await readRows(page);
      const row = l => rows.find(r => r.login === l);
      assert.equal(row('avsample').lt, 'PS ✓', `${layout}: LT read from the Title column`);
      assert.match(row('avsample').clock, /in 18:56$/, `${layout}: clock-in found`);
      assert.match(row('avsample').rate, /^■ 176 /);
      assert.equal(row('dakotao').lt, 'NO LT');
      assert.ok(rows.every(r => !/\d\d\/\d\d-\d\d:\d\d/.test(r.title.split('\n')[0])), `${layout}: no start time shown as an LT`);
      await page.click('[data-act="settings"]');
      assert.match(await page.textContent('#psp-diag'), /Time Details: rows are 1 column (left|right) of the header/);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      F.layout.time = 'plain';
    }
  }
}

(async () => {
  const shots = process.argv[2];
  const browser = await chromium.launch();
  await onLms(browser, shots);
  await onRoster(browser, shots);
  await history(browser, shots);
  await shiftedTimeDetails(browser);
  await browser.close();
  console.log('PS Pulse browser test passed' + (shots ? ` · screenshots in ${shots}` : ''));
})().catch(e => { console.error(e); process.exit(1); });
