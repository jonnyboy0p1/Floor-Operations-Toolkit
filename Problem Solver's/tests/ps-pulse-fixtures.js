// Synthetic LMS + Roster for PS Pulse: used by the browser test and the demo page.
// Every login, name and number here is made up.
//
// The "live" night is 11/23/2026 19:00 -> 11/24 06:30, looked at 22:04. Every earlier shift (Nights 19:00 and
// Days 07:00, same crew) is generated with a different pace per shift, so past shifts and date ranges have data.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PSPFixtures = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const MIN = 60e3;
  const BASE_DAY = new Date(2026, 10, 23);
  const NOW = new Date(2026, 10, 23, 22, 4, 0).getTime();
  const IB_PS = 'Receive Support♦IB Problem Solve', OB_PS = 'Sort♦OB Problem Solve', STOW = 'Stow♦Stow to Prime';
  const SHIFT_END = 690;                          // 06:30 / 18:30, minutes after 19:00 / 07:00
  // Minutes after the shift start: Nights 22:30-23:00 and 02:30-03:00, Days 11:00-11:30 and 14:30-15:00 (PS Pulse defaults)
  const BREAKS = { nights: [[210, 240], [450, 480]], days: [[240, 270], [450, 480]] };

  // Offsets are minutes after the shift start. scan: [tool, from, to on the live night, every (s), qty, job action].
  // Every other shift runs the same pattern to 10 min before the end, skips breaks, and paces × a per-shift factor.
  const AAS = [
    { id: '111111111', login: 'avsample', name: 'Sample,Avery', zrName: 'Avery Sample', area: 'rpnd', key: 'PROBLEM-SOLVE_GARAGE', perms: ['IB PS'], lt: () => [[IB_PS, 2]], scan: ['FCReceiveWebUIWebsite', 5, 182, 60, 3] },
    { id: '222222222', login: 'blairex', name: 'Example,Blair', zrName: 'Blair Example', area: 'rpnd', key: 'PROBLEM-SOLVE_EAST-JP', perms: ['IB PS'], lt: () => [[IB_PS, 0]], scan: ['FCReceiveWebUIWebsite', 3, 181, 60, 1] },
    { id: '333333333', login: 'caseyt', name: 'Test,Casey', zrName: 'Casey Test', area: 'uis', key: 'UIS_UIS-PS', perms: ['OB PS'], lt: () => [[OB_PS, 0]], scan: ['AuditToolWebsite', 4, 183, 45, 1, 'Sideline'] },
    // LT'd to Stow every third night while doing PS work: "NO LT"
    { id: '444444444', login: 'dakotao', name: 'Only,Dakota', zrName: 'Dakota Only', area: 'rpnd', key: 'PROBLEM-SOLVE_10-11', perms: ['IB PS'], zrEmpId: '444444444', lt: n => [[n % 3 === 0 ? STOW : IB_PS, 0]], scan: ['FCReceiveWebUIWebsite', 30, 183, 90, 3] },
    // Stops scanning for a long stretch every night; PS trained, but OB PS on an IB zone ("no IB PS role")
    { id: '555555555', login: 'emersonq', name: 'Quinn,Emerson', zrName: 'Emerson Quinn', area: 'rpnd', key: 'PROBLEM-SOLVE_12-13', perms: ['OB PS'], lt: () => [[IB_PS, 0]], scan: ['apex', 6, 140, 60, 2], gap: [140, 185] },
    // On a PS zone, never LT'd, never scans
    { id: '666666666', login: 'finleyz', name: 'Zed,Finley', zrName: 'Finley Zed', area: 'uis', key: 'UIS_UIS-PS', perms: ['OB PS'], lt: () => [], scan: null },
    // LT'd into PS for an hour, then Stow; placed on Stow
    { id: '777777777', login: 'grayw', name: 'West,Gray', zrName: 'Gray West', area: 'ibd', key: 'STOW_Zone-2', perms: ['IB PS'], lt: () => [[IB_PS, 0, 60], [STOW, 60]], scan: ['StowApp', 65, 182, 60, 4] },
    { id: '999999991', login: 'dockps', name: 'Dock,Pat', zrName: 'Pat Dock', area: 'ibd', key: 'PROBLEM-SOLVE_DOCK-PS', perms: ['IB PS'], lt: () => [[IB_PS, 0]], scan: ['FCReceiveWebUIWebsite', 5, 183, 60, 2] },
    // LT'd into IB PS and scanning receive, but placed at STATION-10: not a Problem Solver
    { id: '888888881', login: 'stationx', name: 'Station,Sam', zrName: 'Sam Station', area: 'rpnd', key: 'STATION_STATION-10', perms: ['IB PS'], lt: () => [[IB_PS, 0]], scan: ['FCReceiveWebUIWebsite', 5, 182, 120, 1] },
    // On a PS zone but not PS trained (Pack roles only): not a Problem Solver
    { id: '999999992', login: 'packaa', name: 'Pack,Lee', zrName: 'Lee Pack', area: 'rpnd', key: 'PROBLEM-SOLVE_WEST-JP', perms: ['Pack', 'Dock Loader'], lt: () => [], scan: null },
    // LT'd into OB PS and doing Sideline work, but Roster doesn't list them anywhere: LMS alone finds them
    { id: '999999993', login: 'floatob', name: 'Float,Robin', zrName: 'Robin Float', area: null, key: null, perms: [], lt: () => [[OB_PS, 0]], scan: ['AuditToolWebsite', 7, 181, 50, 1, 'Sideline'] },
  ];
  const byId = Object.fromEntries(AAS.map(a => [a.id, a]));
  const byLogin = Object.fromEntries(AAS.map(a => [a.login, a]));
  const PACE = [1, 0.9, 1.15, 0.95, 1.25, 0.85, 1.05];

  const dayOf = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const nightIndex = day => Math.round((BASE_DAY - dayOf(day)) / 864e5);   // 0 = 11/23, 1 = 11/22, ...
  const shiftStart = (day, type) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), type === 'days' ? 7 : 19, 0).getTime();
  const lmsTs = t => { const d = new Date(t); return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const tdTs = t => { const d = new Date(t); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}-${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // One AA's shift: LT segments, paid clock and scans (absolute times). The 11/23 night is the live one.
  function night(aa, day, type) {
    type = type || 'nights';
    const n = nightIndex(day);
    if (n < 0) return null;
    const t0 = shiftStart(day, type);
    const live = n === 0 && type === 'nights';
    const k = n * 2 + (type === 'days' ? 1 : 0);
    const segs = aa.lt(n).map(([title, from, to]) => ({ title, start: t0 + from * MIN, end: to != null ? t0 + to * MIN : (live ? null : t0 + SHIFT_END * MIN) }));
    const clock = { title: 'OnClock/Paid', start: t0 - 4 * MIN, end: live ? null : t0 + SHIFT_END * MIN };
    const scans = [];
    if (aa.scan) {
      const [tool, from, to, every, qty, action] = aa.scan;
      const pace = live ? 1 : PACE[(AAS.indexOf(aa) + k) % PACE.length];
      const until = live ? to : SHIFT_END - 10;
      for (let s = from * 60; s <= until * 60; s += every * pace) {
        const m = s / 60;
        if (!live && (BREAKS[type].some(([a, b]) => m >= a && m < b) || (aa.gap && m > aa.gap[0] && m < aa.gap[1]))) continue;
        scans.push({ at: t0 + Math.round(s) * 1000, tool, qty, action: action || 'Process' });
      }
    }
    return { segs, clock, scans };
  }

  function windowOf(q) {
    const at = (d, h, m) => { const x = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(d || ''); return x ? new Date(+x[1], +x[2] - 1, +x[3], +h || 0, +m || 0).getTime() : null; };
    return { from: at(q.get('startDateIntraday'), q.get('startHourIntraday'), q.get('startMinuteIntraday')), to: at(q.get('endDateIntraday'), q.get('endHourIntraday'), q.get('endMinuteIntraday')) };
  }
  // Which shift a window belongs to: 07:00-18:59 is Days; 19:00 on and before 07:00 is the night that started at 19:00.
  function shiftFor(from) {
    const d = new Date(from), h = d.getHours();
    if (h >= 7 && h < 19) return { day: dayOf(from), type: 'days' };
    return { day: h < 7 ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1) : dayOf(from), type: 'nights' };
  }

  const badgeOf = aa => '7' + aa.id.slice(-5);   // made-up badge numbers
  const header = aa => `<table class="emp"><tr><td>Name</td><td>${aa.name}</td></tr><tr><td>Login</td><td>${aa.login}</td></tr><tr><td>Empl ID</td><td>${aa.id}</td></tr><tr><td>Badge</td><td>${badgeOf(aa)}</td></tr></table>`;
  // Time Details layout: 'plain' (header and rows line up), 'extraHead' (an empty header cell the rows don't have)
  // or 'extraCell' (an icon cell on each row the header doesn't have). Real LMS pages have been seen a column off.
  const layout = { time: 'plain' };
  function timeHtml(aa, w) {
    const sh = shiftFor(w.from);
    const ni = night(aa, sh.day, sh.type);
    const lead = layout.time === 'extraCell' ? '<td>▸</td>' : '';
    const rows = ni ? [ni.clock, ...ni.segs].map(r => `<tr>${lead}<td>${esc(r.title)}</td><td>${tdTs(r.start)}</td><td>${r.end ? tdTs(r.end) : ''}</td><td></td></tr>`).join('') : '';
    const head = `${layout.time === 'extraHead' ? '<th></th>' : ''}<th>Title</th><th>Start</th><th>End</th><th>Duration</th>`;
    const disp = t => { const d = new Date(t); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const gaps = ni ? uncoded(ni) : [];
    const fixes = gaps.map(g => `<a href="#" onclick="firePopup('${disp(g.start)}','${new Date(g.start).toISOString()}','${g.end ? disp(g.end) : ''}','${g.end ? new Date(g.end).toISOString() : ''}','','','${aa.id}','true','');return false">Fix</a>`).join(' ');
    return `<html><body>${header(aa)}<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table><div class="fixes">${fixes}</div></body></html>`;
  }
  // Paid time with no labor code: clock-in to the first LT, between LTs, and after the last one (open while live).
  function uncoded(ni) {
    const end = ni.clock.end || NOW;
    const segs = ni.segs.map(g => [g.start, g.end || end]).sort((a, b) => a[0] - b[0]);
    const out = [];
    let at = ni.clock.start;
    segs.forEach(([a, b]) => { if (a - at >= MIN) out.push({ start: at, end: a }); at = Math.max(at, b); });
    if (end - at >= MIN) out.push({ start: at, end: ni.clock.end || (segs.length && segs[segs.length - 1][1] >= end ? end : null) });
    return out;
  }
  // LMS's Time on Task report as CSV, for everyone who worked in the window
  function timeOnTaskCsv(w) {
    const sh = shiftFor(w.from);
    const lines = ['Employee ID,Employee Name,Manager,Time on Task Hours,Total Hours,Time on Task %'];
    AAS.forEach(aa => {
      const ni = night(aa, sh.day, sh.type);
      if (!ni) return;
      const to = Math.min(w.to || NOW, NOW), clip = (a, b) => Math.max(0, Math.min(b || to, to) - Math.max(a, w.from));
      const total = clip(ni.clock.start, ni.clock.end);
      if (!total) return;
      const task = ni.segs.reduce((m, g) => m + clip(g.start, g.end), 0);
      const h = ms => (ms / 36e5).toFixed(2);
      lines.push(`${aa.id},"${aa.name}",mgrsample,${h(task)},${h(total)},${(task / total * 100).toFixed(1)}`);
    });
    return lines.join('\n');
  }
  function activityHtml(aa, w) {
    const sh = shiftFor(w.from);
    const ni = night(aa, sh.day, sh.type);
    const rows = (ni ? ni.scans : []).filter(r => r.at >= w.from && (!w.to || r.at <= w.to))
      .map(r => `<tr><td>${lmsTs(r.at)}</td><td>${r.action}</td><td>X00SAMPLE</td><td>EACH</td><td>${r.qty}</td><td>${r.tool}</td><td>REF</td></tr>`).join('')
      || '<tr><td class="dataTables_empty" colspan="7">No data available in table</td></tr>';
    return `<html><body>${header(aa)}<table><thead><tr><th>Event Date/Time</th><th>Job Action</th><th>FCSKU/ASIN</th><th>Unit Type</th><th>Qty</th><th>Tool</th><th>Reference ID</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }
  function rollupHtml(processId) {
    const ib = processId === '01002980';
    const ids = ib ? ['111111111', '222222222', '555555555', '777777777', '888888881', '999999991'] : ['333333333', '999999993'];
    const fnId = ib ? '4300006787' : '4300006776';
    const rows = ids.map(id => `<tr><td>AMZN</td><td>${id}</td><td>${byId[id].name}</td><td>mgrsample</td><td>2.9</td><td>300</td><td>103</td><td>300</td><td>103</td></tr>`).join('');
    return `<html><body><h2>Function Rollup</h2>
<div><h3>${ib ? 'IB' : 'OB'} Problem Solve</h3><table id="function-${fnId}"><thead><tr><th colspan="5"></th><th colspan="2">EACH</th><th colspan="2">Total</th></tr>
<tr><th>Type</th><th>ID</th><th>Name</th><th>Manager</th><th>Paid Hours-Total</th><th>Units</th><th>UPH</th><th>Units</th><th>UPH</th></tr></thead>
<tbody>${rows}<tr><td></td><td>Total</td><td></td><td></td><td>9</td><td></td><td></td><td>900</td><td>100</td></tr></tbody></table></div>
<div><h3>Receive Lead</h3><table id="function-9999999"><thead><tr><th>Type</th><th>ID</th><th>Name</th><th>Manager</th><th>Paid Hours-Total</th></tr></thead>
<tbody><tr><td>AMZN</td><td>888888888</td><td>Lead,Not Ps</td><td>m</td><td>3</td></tr></tbody></table></div></body></html>`;
  }

  // ---------- Roster ----------
  const AREAS = [['ib', 'ibd', 'IB Dock'], ['ib', 'rpnd', 'RPND'], ['ob', 'uis', 'UIS'], ['ib', 'learn', 'Learning']];
  const PS_ZONES = ['NON-CON', 'GARAGE', 'EAST-JP', 'WEST-JP', '10-11', '12-13'];
  const LAYOUTS = {
    ibd: [{ section_name: 'STOW', order: 1, zones: [{ zone_name: 'Zone-2', order: 1 }] }, { section_name: 'PROBLEM-SOLVE', order: 2, zones: [{ zone_name: 'DOCK-PS', order: 1 }] }],
    rpnd: [{ section_name: 'STATION', order: 1, zones: [{ zone_name: 'STATION-10', order: 1 }] }, { section_name: 'PROBLEM-SOLVE', order: 2, zones: PS_ZONES.map((zone_name, order) => ({ zone_name, order })) }],
    uis: [{ section_name: 'UIS', order: 1, zones: [{ zone_name: 'UIS-PS', order: 1, permission_profile_name: 'UIS Problem Solve' }] }],
  };
  const zrPerson = aa => Object.assign({ user_id: aa.login, employee_name: aa.zrName, latest_clocked: 'in', badge_id: badgeOf(aa), shift_pattern: 'FHN', manager_login: 'mgrsample',
    permission_profiles: aa.perms.map(name => ({ name })) }, aa.zrEmpId ? { employee_id: aa.zrEmpId } : {});
  function staffing(area) {
    const out = {};
    AAS.filter(a => a.area === area).forEach(a => { (out[a.key] = out[a.key] || []).push(zrPerson(a)); });
    return out;
  }
  // Staffing history: everyone on their zone every shift; blairex left PS for STATION-10 at 20:00 on the live night.
  function history(fromIso, toIso) {
    const from = Date.parse(fromIso), to = Date.parse(toIso);
    const out = [];
    for (let day = dayOf(from - 864e5); day.getTime() <= to; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
      const n = nightIndex(day);
      if (n < 0) continue;
      ['days', 'nights'].forEach(type => {
        const t0 = shiftStart(day, type);
        if (t0 > to || t0 + SHIFT_END * MIN < from) return;
        const live = n === 0 && type === 'nights';
        AAS.filter(aa => aa.key).forEach(aa => {
          const [section, zone] = aa.key.split('_');
          const rec = (sec, zn, s, e) => out.push({ associate: aa.login, associate_name: aa.zrName, section: sec, zone: zn, location: `${sec}-${zn}`,
            start_time: new Date(s).toISOString(), end_time: e ? new Date(e).toISOString() : null, is_active: !e, staffed_by: 'sample' });
          const end = live ? null : t0 + SHIFT_END * MIN;
          if (aa.login === 'blairex' && live) { rec(section, zone, t0, t0 + 60 * MIN); rec('STATION', 'STATION-10', t0 + 60 * MIN, null); }
          else rec(section, zone, t0 - 2 * MIN, end);
        });
      });
    }
    return out;
  }

  function rosterPage() {
    const card = (login, first) => `<div class="new-associate-card associate-card" id="${login}" data-user-id="${login}" style="width:96px;min-height:104px;margin:6px auto;background:#e8fbe8;border-radius:8px;padding:8px 4px;text-align:center;font:600 13px Arial">
    <div style="width:52px;height:52px;border-radius:8px;margin:0 auto 6px;background:#b9e7b9"></div>${first}</div>`;
    const zone = (name, logins) => `<div style="border:2px dashed #8fdc8f;border-radius:8px;padding:6px;min-height:150px"><div style="font:700 12px Arial;text-align:center;background:#d7f7d7;padding:3px;border-radius:4px">${name}</div>${logins.map(([l, f]) => card(l, f)).join('')}</div>`;
    const ps = { GARAGE: [['avsample', 'Avery']], 'EAST-JP': [['blairex', 'Blair']], '10-11': [['dakotao', 'Dakota']], '12-13': [['emersonq', 'Emerson']] };
    return `<!doctype html><html><head><meta charset="utf-8"><title>Roster RPND (test page)</title></head><body style="margin:0;font-family:Arial;background:#f3f4f6">
<div style="background:#232f3e;color:#fff;padding:12px 18px;font-weight:700">Roster · SITE1 · RPND (synthetic test page)</div>
<div style="display:flex;gap:16px;padding:16px;align-items:flex-start">
  <div style="width:150px;background:#fff;border-radius:10px;padding:10px"><div style="font-weight:700;margin-bottom:8px">STATION</div>${zone('STATION-10', [['stationx', 'Sam']])}</div>
  <div id="ps-section" style="flex:1;background:#22e04a;border-radius:10px;padding:10px"><div style="font-weight:700;margin-bottom:8px">PROBLEM-SOLVE</div>
    <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:8px">${PS_ZONES.map(z => zone(z, ps[z] || [])).join('')}</div></div>
</div></body></html>`;
  }
  const lmsPage = () => '<!doctype html><html><head><meta charset="utf-8"><title>LMS Portal</title></head><body style="font-family:Arial;margin:0;background:#f3f4f6"><div style="background:#232f3e;color:#fff;padding:14px 20px;font-weight:700">LMS Portal (test page)</div><p style="padding:20px">Synthetic page for the PS Pulse browser test.</p></body></html>';

  // Answer one request the way LMS / Roster would: { status, contentType, body }.
  function handle(urlString) {
    const u = new URL(urlString);
    const html = body => ({ status: 200, contentType: 'text/html', body });
    const json = data => ({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    if (u.host === 'roster.example.net') {
      const p = u.pathname;
      if (p === '/shared/api/site1/get_available_areas_list/') return json(AREAS.map(([d, a, l]) => ({ department_short_name: d, area_name: a, area_long_name: l })));
      let m;
      if ((m = /^\/layout\/api\/site1\/(\w+)\/(\w+)\/sections_zones\/$/.exec(p))) return json(LAYOUTS[m[2]] || []);
      if ((m = /^\/roster\/api\/site1\/(\w+)\/(\w+)\/live\/current_staffing\/$/.exec(p))) return json(staffing(m[2]));
      if (p === '/staffing-history/site1/api/data/') {
        const results = history(u.searchParams.get('start_time'), u.searchParams.get('end_time'));
        return json({ results, total_pages: 1, total: results.length });
      }
      if (p.includes('/api/')) return json({});
      return html(rosterPage());
    }
    if (u.pathname === '/reports/functionRollup') return html(rollupHtml(u.searchParams.get('processId')));
    if (u.pathname === '/reports/timeOnTask') return { status: 200, contentType: 'text/csv', body: timeOnTaskCsv(windowOf(u.searchParams)) };
    if (u.pathname === '/employee/timeDetails' || u.pathname === '/employee/activityDetails') {
      const raw = u.searchParams.get('employeeId');
      const aa = byId[raw] || byLogin[raw];
      if (!aa) return html('<html><body>Not found</body></html>');
      const w = windowOf(u.searchParams);
      return html(u.pathname === '/employee/timeDetails' ? timeHtml(aa, w) : activityHtml(aa, w));
    }
    return html(lmsPage());
  }

  return { NOW, AAS, handle, history, night, layout };
});
