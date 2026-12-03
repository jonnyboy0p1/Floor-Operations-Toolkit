// ==UserScript==
// @name         PS Rates
// @namespace    http://tampermonkey.net/
// @version      0.05.1
// @description  Problem Solver rates for LMS. Activity Details = scan/qty/rate analytics. Time Details = time-on-task, TOT and break adherence. Night-shift aware.
// @author       Jonathan Roa
// @match        https://lms-portal.example.com/employee/activityDetails*
// @match        https://lms-portal.example.com/employee/timeDetails*
// @match        https://lms-portal-iad.iad.proxy.example.com/employee/activityDetails*
// @match        https://lms-portal-iad.iad.proxy.example.com/employee/timeDetails*
// @match        https://lms-portal-dub.dub.proxy.example.com/employee/activityDetails*
// @match        https://lms-portal-dub.dub.proxy.example.com/employee/timeDetails*
// @match        https://lms-portal-nrt.nrt.proxy.example.com/employee/activityDetails*
// @match        https://lms-portal-nrt.nrt.proxy.example.com/employee/timeDetails*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

/*
 * PS Rates - alpha 0.05.1
 * ---------------------------------------------------------------
 * CHANGED  OB PS goal is 70 units/hr (was 750), so 100% at EOS = 630 OB
 *          units. Saved settings still on the old 750 move to 70 once.
 *
 * alpha 0.05.0
 * CHANGED  IB / OB PS is detected from the tools on every row; no toggle.
 *          OB PS = Sideline. IB PS = apex, Receive, Prep, Carton Predictor,
 *          Decant. Mixed work is scored in earned hours (IB unit = 1/110 h,
 *          OB unit = 1/750 h), so 100% at EOS = 990 IB or 6750 OB units.
 *
 * alpha 0.04.0
 * CHANGED  Goal is the shift total in units: IB 110/hr x 9 h = 990, OB
 *          750/hr x 9 h = 6750. % to goal is pace against that total.
 * CHANGED  Each path has its own rate tools. OB PS: Sideline. IB PS: Sideline,
 *          Receive, Carton Predictor.
 *
 * alpha 0.03.0
 * ADDED    Whole shift, SOS to EOS. LMS only shows 100 entries per page; the
 *          dashboard now re-reads the full report in the background, so every
 *          entry counts without flipping pages.
 * ADDED    Live shifts re-read the report every minute, so new scans show up
 *          without reloading LMS.
 * ADDED    Rate goals: IB PS 110/hr, OB PS 750/hr. IB/OB toggle per
 *          associate, % to goal tile, Hour by hour coloured against the goal,
 *          roster ranked by % to goal.
 * FIXED    LMS's DataTables was read through the Tampermonkey sandbox window,
 *          where it does not exist. Now read through unsafeWindow.
 * Full history in CHANGELOG.md; old builds live in archive/.
 */

(function () {
  'use strict';

  var VERSION = '0.05.1';
  var BUILD = 'alpha';
  // Storage keys are kept from the v2.x line so saved settings and the PS
  // roster carry over. Do not rename without a migration.
  var STORAGE_KEY = 'lms_ps_dash_v21';
  var PENDING_LOGIN_KEY = 'psDashPendingEmployeeLogin';
  var REDIRECT_GUARD_KEY = 'psRatesRedirectLog';
  var NL = String.fromCharCode(10);
  var FULL_SCAN_TTL_MS = 5 * 60 * 1000;
  var REPORT_REFRESH_MS = 60 * 1000;

  var settings = null;
  var liveTimer = null;
  var associateHistory = [];
  var fullScanRows = [];
  var fullScanAt = 0;
  var fullScanStatus = '';
  var collecting = false;
  var lastError = '';
  var tableObserver = null;
  var observedTable = null;
  var mutationRenderTimer = null;
  var autoCollectAttempted = false;
  var activityCoverage = { analyzed: 0, available: 0, complete: false, source: 'visible table' };
  var historyEnrichmentStarted = false;
  var rosterImportStatus = '';
  var operationalShiftKey = null;
  var shiftBoundaryTimer = null;
  // Rows from re-reading the full LMS report (see fetchWholeShift).
  var report = { rows: [], at: 0, okAt: 0, complete: false, inFlight: false, error: '' };

  // ---------------------------------------------------------------- shifts

  // Two shifts only. Days is Nights inverted. MET is the single extra hour
  // straight after the base end and is never part of the base shift.
  function shiftDefs() {
    return {
      nights: { label: 'Nights', start: '19:00', end: '05:30', metEnd: '06:30', breaks: { b1s: '23:00', b1e: '23:30', b2s: '02:30', b2e: '03:00' } },
      days:   { label: 'Days',   start: '07:00', end: '17:30', metEnd: '18:30', breaks: { b1s: '11:00', b1e: '11:30', b2s: '14:30', b2e: '15:00' } }
    };
  }

  function getDefaults() {
    var defs = shiftDefs();
    return {
      minGap: 10,
      warnGap: 15,
      dangerGap: 30,
      live: true,
      liveSeconds: 30,
      metEnabled: true,
      controlsCollapsed: false,
      showNative: false,
      associateLookupMode: 'auto',
      breaks: { nights: Object.assign({}, defs.nights.breaks), days: Object.assign({}, defs.days.breaks) },
      // Rate standard in PS units per hour counted. IB was 108, rounded to 110.
      goals: { ib: 110, ob: 70 },
      // Last detected PS type per associate (Empl ID or login), for the roster.
      associatePaths: {},
      associateMix: {},
      // Hours the shift goal is built on: 110/hr x 9 = 990 (IB), 70/hr x 9 =
      // 630 (OB). MET adds one hour when it is on.
      productiveHours: 9,
      // Tools / job actions that decide whether a row is IB PS or OB PS work.
      // Matched as text fragments in Tool, Job action, Unit type or Size,
      // ignoring case and spaces. A row matching neither does not feed the rate.
      pathTerms: {
        // Specific tools first so the LMS summary shows what fed the rate;
        // apex last as the catch-all for any other apex job action.
        ib: { include: ['Receive', 'Prep', 'CartonPred', 'Decant', 'apex'], exclude: [] },
        ob: { include: ['Sideline', 'AuditToolWebsite'], exclude: [] }
      },
      termsVersion: 2,
      // 2: OB goal 750 -> 70 (0.05.1)
      goalsVersion: 2
    };
  }

  function loadSettings() {
    var d = getDefaults();
    try {
      var stored = GM_getValue(STORAGE_KEY);
      if (stored && typeof stored === 'string') stored = JSON.parse(stored);
      var merged = Object.assign({}, d, stored || {});
      var b = merged.breaks || {};
      merged.breaks = {
        nights: Object.assign({}, d.breaks.nights, b.nights),
        days: Object.assign({}, d.breaks.days, b.days)
      };
      merged.goals = Object.assign({}, d.goals, merged.goals);
      // Up to 0.05.0 the OB default was 750. A saved 750 is that old default,
      // not a choice, so it moves to 70 once; any other saved goal is kept.
      if ((Number(stored && stored.goalsVersion) || 0) < d.goalsVersion) {
        if (Number(merged.goals.ob) === 750) merged.goals.ob = d.goals.ob;
        merged.goalsVersion = d.goalsVersion;
      }
      merged.associatePaths = Object.assign({}, merged.associatePaths);
      merged.associateMix = Object.assign({}, merged.associateMix);
      var pt = merged.pathTerms || {};
      // 0.04.0 lists put Sideline under IB. Sideline is OB PS, so older lists
      // are replaced once with the corrected defaults.
      // Read the stored version, not merged: the defaults would fill it in.
      if ((Number(stored && stored.termsVersion) || 0) < d.termsVersion) { pt = {}; merged.termsVersion = d.termsVersion; }
      merged.pathTerms = {
        ib: Object.assign({}, d.pathTerms.ib, pt.ib),
        ob: Object.assign({}, d.pathTerms.ob, pt.ob)
      };
      // Leftovers from older builds: Auto/Custom presets (0.02.0), the single PS
      // keyword list (0.04.0), the manual IB/OB toggle and PS only (0.05.0).
      ['preset', 'shiftStart', 'shiftEnd', 'break1Start', 'break1End', 'break2Start', 'break2End', 'migratedTo22',
        'includeTerms', 'excludeTerms', 'defaultPath', 'psOnly']
        .forEach(function (k) { delete merged[k]; });
      return merged;
    } catch (e) {
      return d;
    }
  }

  function saveSettings() {
    try { GM_setValue(STORAGE_KEY, settings); } catch (e) { /* storage denied */ }
  }

  // ---------------------------------------------------------------- goals

  // PS type is detected from the tools, row by row: no toggle. OB is checked
  // first because Sideline is the more specific tool.
  function pathDefs() {
    return { ib: { label: 'IB PS' }, ob: { label: 'OB PS' } };
  }

  function associateKey(emp) {
    if (!emp) return '';
    if (emp.employeeId && emp.employeeId !== 'unknown') return String(emp.employeeId);
    return emp.login && emp.login !== 'unknown' ? lower(emp.login) : '';
  }

  // Last detected main type, used by the roster for people not open right now.
  function pathFor(key) {
    var p = key && settings.associatePaths[key];
    return pathDefs()[p] ? p : 'ib';
  }

  // Which path a row feeds, and the rate tool it matched. Fields are checked
  // one at a time so words never join across columns.
  function rowMatch(row) {
    var fields = [row.tool, row.action, row.unit, row.size];
    var order = ['ob', 'ib'];
    for (var i = 0; i < order.length; i++) {
      var t = settings.pathTerms[order[i]];
      if (!t || fields.some(function (f) { return hasAny(f, t.exclude); })) continue;
      var term = (t.include || []).filter(function (k) {
        return fields.some(function (f) { return hasAny(f, [k]); });
      })[0];
      if (term) return { path: order[i], term: term };
    }
    return null;
  }

  function rowPath(row) { var m = rowMatch(row); return m ? m.path : null; }

  // Units, transactions and earned hours by PS type. An IB unit earns 1/110 h,
  // an OB unit 1/70 h, so mixed work blends at each path's own rate. The
  // main type is whichever earned more time.
  function rateMix(rows) {
    var mix = { ib: { qty: 0, scans: 0, earned: 0 }, ob: { qty: 0, scans: 0, earned: 0 }, earned: 0 };
    rows.forEach(function (r) {
      var p = rowPath(r);
      if (!p) return;
      var g = goalFor(p);
      mix[p].qty += r.qty;
      mix[p].scans += 1;
      if (g > 0) mix[p].earned += r.qty / g;
    });
    mix.earned = mix.ib.earned + mix.ob.earned;
    mix.main = mix.ob.earned > mix.ib.earned ? 'ob' : 'ib';
    var other = mix.main === 'ib' ? 'ob' : 'ib';
    var share = mix.earned > 0 ? Math.round(mix[mix.main].earned / mix.earned * 100) : 100;
    mix.mixed = mix[other].qty > 0 && mix[mix.main].qty > 0;
    mix.label = mix.mixed
      ? 'Mixed, mostly ' + pathDefs()[mix.main].label + ' (' + share + '%)'
      : pathDefs()[mix.main].label;
    // Everything expressed in the main type's units, e.g. IB units plus OB
    // units converted at 110:70.
    mix.equivUnits = mix.earned * goalFor(mix.main);
    return mix;
  }

  function goalFor(path) { return Number(settings.goals[path]) || 0; }

  function productiveHours(win) {
    return (Number(settings.productiveHours) || 9) + (win && win.met ? 1 : 0);
  }

  // The standard is a shift total in units: 110/hr x 9 h = 990 (IB),
  // 70/hr x 9 h = 630 (OB). MET adds one more hour of goal.
  function shiftTarget(path, win) {
    return Math.round(goalFor(path) * productiveHours(win || shiftWindow()));
  }

  // Hours the dashboard counts for the whole shift, breaks out: 9.5 on Nights
  // or Days, 10.5 with MET.
  function countedHoursFull(win) {
    return Math.max(0, minutes(win.start, win.end) - breakOverlap(win.start, win.end)) / 60;
  }

  // The shift target spread over the counted hours, so being at 100% all
  // shift lands exactly on the target at EOS (990 / 9.5 h = 104.2/hr).
  function goalPerCountedHour(path, win) {
    win = win || shiftWindow();
    var h = countedHoursFull(win);
    return h > 0 ? shiftTarget(path, win) / h : goalFor(path);
  }

  // % to goal = pace against the shift target. Same answer whether you take
  // units/hr against the hourly pace or units so far against the prorated target.
  function goalPct(rateValue, path) {
    var g = goalPerCountedHour(path);
    return g > 0 && Number.isFinite(rateValue) ? (rateValue / g) * 100 : null;
  }

  // 100%+ meets, 90-99 close, 75-89 behind, under 75 well behind.
  function goalClass(p) {
    if (p === null || p === undefined) return '';
    return p >= 100 ? 'good' : p >= 90 ? 'blue' : p >= 75 ? 'warn' : 'danger';
  }

  // ---------------------------------------------------------------- helpers

  function pad(n) { return String(n).padStart(2, '0'); }
  function lower(x) { return String(x == null ? '' : x).toLowerCase().trim(); }

  function norm(x) {
    return String(x == null ? '' : x)
      .replace(/\u00a0/g, ' ')
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .replace(/[\u25b2\u25bc\u25b4\u25be\u2191\u2193\u2b06\u2b07]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normLower(x) { return norm(x).toLowerCase(); }
  function qty(x) { var n = Number(String(x == null ? '' : x).replace(/,/g, '').trim()); return Number.isFinite(n) ? n : 0; }
  function minutes(a, b) { return (b.getTime() - a.getTime()) / 60000; }
  function rate(n) { return Number.isFinite(n) ? n.toFixed(1) : '0.0'; }
  function pct(n) { return Number.isFinite(n) ? n.toFixed(1) + '%' : '0.0%'; }
  function time(d) { return d ? pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) : '--'; }
  function dateTime(d) { return d ? d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + time(d) : '--'; }
  function addDays(d, n) { var c = new Date(d.getTime()); c.setDate(c.getDate() + n); return c; }
  function hm(d) { return d ? pad(d.getHours()) + ':' + pad(d.getMinutes()) : '--'; }
  function dayLabel(d) { return d ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) : '--'; }

  function minsText(m) {
    if (!Number.isFinite(m) || m < 0) return '0m';
    var h = Math.floor(m / 60);
    var mm = Math.round(m % 60);
    return h ? h + 'h ' + pad(mm) + 'm' : mm + 'm';
  }

  function html(x) {
    return String(x == null ? '' : x)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function cellText(td) {
    if (!td) return '';
    return norm(td.innerText || td.textContent || '');
  }

  // Case and spaces ignored, so "Carton Predictor" matches CartonPredictor.
  function hasAny(text, terms) {
    var t = lower(text).replace(/\s+/g, '');
    return (terms || []).some(function (term) {
      var k = lower(term).replace(/\s+/g, '');
      return k && t.indexOf(k) >= 0;
    });
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function isTimeDetailsPage() { return location.pathname.indexOf('timeDetails') >= 0; }

  // ---------------------------------------------------------------- dates

  // Year is not printed on Time Details rows, so pull it off the page header.
  function pageYear() {
    var m = document.body.innerText.match(/(20\d{2})[\/-]\d{2}[\/-]\d{2}/);
    if (m) return Number(m[1]);
    var u = new URL(location.href);
    var s = u.searchParams.get('startDate') || u.searchParams.get('startTime') || '';
    var y = s.match(/(20\d{2})/);
    if (y) return Number(y[1]);
    return new Date().getFullYear();
  }

  // Understands:
  //   2026/08/25 23:41:07     2026-08-25 23:41:07
  //   08/25/2026 11:41:07 PM  08/25-00:09:48   08/25 00:09:48
  function parseDate(text) {
    var raw = norm(text);
    if (!raw) return null;

    var ampm = null;
    var ap = raw.match(/\b(am|pm)\b/i);
    if (ap) { ampm = ap[1].toLowerCase(); raw = raw.replace(/\b(am|pm)\b/i, '').trim(); }

    // Match patterns directly. Splitting on '-' destroys ISO dates.
    var t = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!t) return null;

    var y, mo, da, m;

    if ((m = raw.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/))) {          // 2026/08/25 or 2026-08-25
      y = +m[1]; mo = +m[2]; da = +m[3];
    } else if ((m = raw.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/))) {   // 08/25/2026
      mo = +m[1]; da = +m[2]; y = +m[3];
    } else if ((m = raw.match(/(\d{1,2})\/(\d{1,2})/))) {                    // 08/25, year implied
      mo = +m[1]; da = +m[2]; y = pageYear();
    } else {
      return null;
    }

    var h = +t[1];
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;

    if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(da) || !Number.isFinite(h)) return null;
    if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23) return null;
    return new Date(y, mo - 1, da, h, +t[2] || 0, +t[3] || 0);
  }

  // Time Details duration column is MM:SS, e.g. 839:00 = 839 minutes.
  function parseDurationMinutes(text) {
    var t = norm(text);
    if (!t) return 0;
    var p = t.split(':').map(Number);
    if (p.length === 2 && Number.isFinite(p[0])) return p[0] + (Number(p[1]) || 0) / 60;
    if (p.length === 3) return (p[0] * 60) + p[1] + (p[2] || 0) / 60;
    var n = Number(t);
    return Number.isFinite(n) ? n : 0;
  }

  function timeOnDay(day, hhmm) {
    if (!hhmm || hhmm.indexOf(':') < 0) return null;
    var p = hhmm.split(':').map(Number);
    if (p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    if (p[0] > 23 || p[1] > 59) return null;
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), p[0], p[1], 0);
  }

  function shiftTypeOf(d) {
    var h = d.getHours();
    return h >= 5 && h < 15 ? 'days' : 'nights';
  }

  // Base hours run start -> end. MET is the one hour end -> metEnd and is only
  // inside the window while MET is switched on.
  function buildShiftWindow(type, startDay, source) {
    var def = shiftDefs()[type] || shiftDefs().nights;
    var day = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate());
    var start = timeOnDay(day, def.start);
    var baseEnd = timeOnDay(day, def.end);
    var metEnd = timeOnDay(day, def.metEnd);
    if (baseEnd.getTime() <= start.getTime()) baseEnd = addDays(baseEnd, 1);
    if (metEnd.getTime() <= start.getTime()) metEnd = addDays(metEnd, 1);
    var met = !!(settings && settings.metEnabled);
    return {
      type: shiftDefs()[type] ? type : 'nights',
      label: def.label,
      start: start,
      baseEnd: baseEnd,
      metEnd: metEnd,
      met: met,
      end: met ? metEnd : baseEnd,
      key: type + '-' + lmsDateParam(start),
      source: source || 'Shift'
    };
  }

  // Operational dates roll at shift handoff, not at midnight. Standard handoff
  // is 06:00/18:00; MET holds the current shift until 06:30/18:30.
  function currentShiftWindow(now) {
    now = now || new Date();
    var clock = now.getHours() * 60 + now.getMinutes();
    var met = settings && settings.metEnabled;
    var morningHandoff = met ? 390 : 360;
    var eveningHandoff = met ? 1110 : 1080;
    var isDay = clock >= morningHandoff && clock < eveningHandoff;
    var anchor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!isDay && clock < morningHandoff) anchor = addDays(anchor, -1);
    return buildShiftWindow(isDay ? 'days' : 'nights', anchor, 'Current shift');
  }

  // The shift this page is showing. The LMS intraday start decides Nights vs
  // Days and the date; with no intraday range, fall back to the live shift.
  function pageShiftWindow() {
    var uw = urlWindow();
    if (uw && uw.source === 'LMS intraday range') {
      var type = shiftTypeOf(uw.start);
      var anchor = uw.start;
      if (type === 'nights' && uw.start.getHours() < 12) anchor = addDays(anchor, -1);
      return buildShiftWindow(type, anchor, 'LMS intraday range');
    }
    return currentShiftWindow(new Date());
  }

  // LMS puts the exact reporting window in the query string. Prefer it over
  // any preset: it is correct for every associate, span type and date.
  function urlWindow() {
    var p = new URL(location.href).searchParams;

    function datePart(name) {
      var v = p.get(name);
      if (!v) return null;
      var m = decodeURIComponent(v).match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
      return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
    }
    function num(name, fallback) {
      var v = p.get(name);
      return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback;
    }

    var sd = datePart('startDateIntraday');
    var ed = datePart('endDateIntraday');
    var sh = num('startHourIntraday', null);

    if (sd && sh !== null) {
      var s = new Date(sd.y, sd.m, sd.d, sh, num('startMinuteIntraday', 0), 0);
      var eh = num('endHourIntraday', null);
      var base = ed || sd;
      var e = eh !== null ? new Date(base.y, base.m, base.d, eh, num('endMinuteIntraday', 0), 0) : null;
      if (e && e.getTime() <= s.getTime()) e = addDays(e, 1);
      if (e) return { start: s, end: e, source: 'LMS intraday range' };
    }

    var dd = datePart('startDateDay') || datePart('startDateWeek');
    if (dd) {
      var d0 = new Date(dd.y, dd.m, dd.d, 0, 0, 0);
      return { start: d0, end: addDays(d0, 1), source: 'LMS day span' };
    }

    return null;
  }

  function lmsDateParam(d) {
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate());
  }

  function activityDetailsPath(pathname) {
    if (/\/employee\/(?:activityDetails|timeDetails)/i.test(pathname)) {
      return pathname.replace(/\/employee\/(?:activityDetails|timeDetails)/i, '/employee/activityDetails');
    }
    return '/employee/activityDetails';
  }

  function applyActivityWindow(u, start, end) {
    u.pathname = activityDetailsPath(u.pathname);
    u.searchParams.set('reportFormat', 'HTML');
    u.searchParams.set('spanType', 'Intraday');
    u.searchParams.set('startDateDay', lmsDateParam(end));
    u.searchParams.set('maxIntradayDays', '1');
    u.searchParams.set('startDateIntraday', lmsDateParam(start));
    u.searchParams.set('startHourIntraday', String(start.getHours()));
    u.searchParams.set('startMinuteIntraday', String(start.getMinutes()));
    u.searchParams.set('endDateIntraday', lmsDateParam(end));
    u.searchParams.set('endHourIntraday', String(end.getHours()));
    u.searchParams.set('endMinuteIntraday', String(end.getMinutes()));
    ['startTime', 'endTime', 'startDateWeek'].forEach(function (key) { u.searchParams.delete(key); });
    return u;
  }

  function activityEmployeeUrl(empId, win) {
    var u = new URL(location.href);
    var targetWindow = win || pageShiftWindow();
    if (empId) u.searchParams.set('employeeId', String(empId));
    if (!u.searchParams.get('warehouseId')) {
      var info = employeeInfoFromDocument(document, location.href);
      var site = String(info.location || '').match(/[A-Z]{3}\d/);
      u.searchParams.set('warehouseId', site ? site[0] : 'SITE1');
    }
    return applyActivityWindow(u, targetWindow.start, targetWindow.end).toString();
  }

  // Every associate page is pinned to a whole Nights or Days window. Anything
  // else (Day span, odd hours, Time Details) is rewritten once on landing.
  function normalizeActivityLanding() {
    var u = new URL(location.href);
    var empId = u.searchParams.get('employeeId');
    if (!empId) return false;
    var target = pageShiftWindow();
    var shown = u.searchParams.get('spanType') === 'Intraday' ? urlWindow() : null;
    var matches = shown && shown.start.getTime() === target.start.getTime()
      && shown.end.getTime() === target.end.getTime();
    if (!isTimeDetailsPage() && matches) return false;
    if (!redirectAllowed()) return false;
    location.replace(activityEmployeeUrl(empId, target));
    return true;
  }

  // Stop after three rewrites in 15 seconds in case LMS reformats the params
  // we set and the page would otherwise bounce forever.
  function redirectAllowed() {
    try {
      var now = Date.now();
      var log = (JSON.parse(sessionStorage.getItem(REDIRECT_GUARD_KEY) || '[]') || [])
        .filter(function (t) { return now - t < 15000; });
      if (log.length >= 3) return false;
      log.push(now);
      sessionStorage.setItem(REDIRECT_GUARD_KEY, JSON.stringify(log));
    } catch (ignore) { /* storage blocked: allow */ }
    return true;
  }

  // Rewrite the LMS intraday params and reload. Saves hand-editing the URL
  // every time you need to look at a different night.
  function gotoIntraday(start, end) {
    var u = new URL(location.href);
    location.href = applyActivityWindow(u, start, end).toString();
  }

  function gotoShift(win) { gotoIntraday(win.start, win.end); }

  function shiftNav(days) {
    var w = shiftWindow();
    gotoShift(buildShiftWindow(w.type, addDays(w.start, days)));
  }

  // Same start date, other shift: Nights 10/10 <-> Days 10/10.
  function switchShiftType(type) {
    var w = shiftWindow();
    if (w.type === type) return;
    gotoShift(buildShiftWindow(type, w.start));
  }

  // Window used by every calculation this render pass.
  var activeWindow = null;
  var activeTab = 'overview';
  // IB PS / OB PS for the associate on this page; set each render.
  var activePath = 'ib';

  function shiftWindow() { return activeWindow || pageShiftWindow(); }

  // Elapsed edge of the shift: now on a live shift, the scheduled end after.
  function countedEnd(win) {
    var now = Date.now();
    return new Date(Math.max(win.start.getTime(), Math.min(win.end.getTime(), now)));
  }

  // Anchor a break inside the shift window instead of dropping it when it
  // crosses midnight. 02:30 on a 19:00 start belongs to the following day.
  function breakWindows() {
    var win = shiftWindow();
    var b = (settings.breaks && settings.breaks[win.type]) || shiftDefs()[win.type].breaks;
    var day = win.start;
    var pairs = [
      { name: 'Break 1', s: b.b1s, e: b.b1e },
      { name: 'Break 2', s: b.b2s, e: b.b2e }
    ];
    var out = [];

    pairs.forEach(function (p) {
      var s = timeOnDay(day, p.s);
      var e = timeOnDay(day, p.e);
      if (!s || !e) return;
      if (e.getTime() <= s.getTime()) e = addDays(e, 1);
      if (win && s.getTime() < win.start.getTime()) { s = addDays(s, 1); e = addDays(e, 1); }
      if (win && s.getTime() > win.end.getTime()) { s = addDays(s, -1); e = addDays(e, -1); }
      out.push({ name: p.name, start: s, end: e });
    });

    return out;
  }

  function overlapMinutes(aStart, aEnd, bStart, bEnd) {
    if (!aStart || !aEnd || !bStart || !bEnd) return 0;
    var start = Math.max(aStart.getTime(), bStart.getTime());
    var end = Math.min(aEnd.getTime(), bEnd.getTime());
    return Math.max(0, (end - start) / 60000);
  }

  function breakOverlap(start, end) {
    return breakWindows().reduce(function (sum, b) { return sum + overlapMinutes(start, end, b.start, b.end); }, 0);
  }

  // ---------------------------------------------------------------- tables

  // Tampermonkey runs this script in a sandbox. LMS's own jQuery/DataTables
  // live on the page window, which only unsafeWindow reaches.
  function pageWindow() { return typeof unsafeWindow !== 'undefined' ? unsafeWindow : window; }

  // root defaults to the live page; a fetched report document works too.
  function candidateTables(root) {
    return Array.from((root || document).querySelectorAll('table')).filter(function (t) { return !t.closest('#psDash'); });
  }

  function headerCells(table) {
    var heads = Array.from(table.querySelectorAll('thead th'));
    if (!heads.length) heads = Array.from(table.querySelectorAll('thead td'));
    if (!heads.length) heads = Array.from(table.querySelectorAll('tr:first-child th, tr:first-child td'));
    return heads.map(function (h) { return normLower(h.innerText || h.textContent); });
  }

  function headsInclude(heads, needle) {
    return heads.some(function (h) { return h.indexOf(needle) >= 0; });
  }

  function findActivityTable(root) {
    var tables = candidateTables(root);
    var strong = tables.find(function (t) {
      var h = headerCells(t);
      return headsInclude(h, 'event date') && headsInclude(h, 'job action') && headsInclude(h, 'qty') && headsInclude(h, 'tool');
    });
    if (strong) return strong;
    return tables.find(function (t) {
      var h = headerCells(t);
      return headsInclude(h, 'event date') && headsInclude(h, 'qty');
    });
  }

  function findTimeTable() {
    var tables = candidateTables();
    return tables.find(function (t) {
      var h = headerCells(t);
      return headsInclude(h, 'title') && headsInclude(h, 'start') && headsInclude(h, 'end') && headsInclude(h, 'duration');
    });
  }

  function findTable() { return isTimeDetailsPage() ? findTimeTable() : findActivityTable(); }

  // LMS's rollup above the detail list: Tool | Job Action | Unit Type | Size | Qty.
  function findSummaryTable() {
    return candidateTables().find(function (t) {
      var h = headerCells(t);
      return headsInclude(h, 'tool') && headsInclude(h, 'job action') && headsInclude(h, 'qty') && !headsInclude(h, 'event date');
    }) || null;
  }

  function columnMap(table) {
    var heads = headerCells(table);
    var map = {};
    heads.forEach(function (h, i) {
      if (h.indexOf('event date') >= 0 || h === 'date/time') map.time = i;
      if (h.indexOf('job action') >= 0) map.action = i;
      if (h.indexOf('fcsku') >= 0 || h.indexOf('asin') >= 0) map.sku = i;
      if (h.indexOf('unit type') >= 0) map.unit = i;
      if (h.indexOf('size') >= 0) map.size = i;
      if (h.indexOf('qty') >= 0 || h.indexOf('quantity') >= 0) map.qty = i;
      if (h.indexOf('tool') >= 0) map.tool = i;
      if (h.indexOf('reference') >= 0) map.ref = i;
      if (h.indexOf('title') >= 0) map.title = i;
      if (h.indexOf('start') >= 0) map.start = i;
      if (h.indexOf('end') >= 0) map.end = i;
      if (h.indexOf('duration') >= 0) map.duration = i;
    });
    return map;
  }

  // LMS/DataTables renders a single placeholder row when a report comes back
  // with no records. That is an empty result, not a parse failure.
  function emptyTableReason(table) {
    if (!table) return null;
    var bodyRows = Array.from(table.querySelectorAll('tbody tr'));
    if (!bodyRows.length) return 'LMS returned an empty table body.';
    if (table.querySelector('td.dataTables_empty')) return 'LMS reported no records for this window.';
    var only = bodyRows.length === 1 ? normLower(bodyRows[0].innerText || '') : '';
    if (only.indexOf('no data available') >= 0 || only.indexOf('no records') >= 0 || only.indexOf('no matching records') >= 0) {
      return 'LMS reported no records for this window.';
    }
    return null;
  }

  function missingColumns(map, required) {
    return required.filter(function (k) { return typeof map[k] !== 'number'; });
  }

  function at(cells, idx) { return typeof idx === 'number' ? (cells[idx] || '') : ''; }

  // ------------------------------------------------- activity details parse

  function activityRowFromCells(cells, map) {
    if (!cells || !cells.length) return null;
    var t = at(cells, map.time);
    var d = parseDate(t);
    if (!d) return null;
    return {
      date: d,
      timeText: t,
      action: at(cells, map.action),
      sku: at(cells, map.sku),
      unit: at(cells, map.unit),
      size: at(cells, map.size),
      qty: qty(at(cells, map.qty)),
      tool: at(cells, map.tool),
      ref: at(cells, map.ref)
    };
  }

  function activityRowKey(row) {
    return [row.timeText, row.action, row.unit, row.qty, row.tool, row.ref].join('|');
  }

  // Merge overlapping sources without destroying legitimate duplicate scans.
  // If two identical rows occur on one source, both remain counted.
  function mergeActivityRows(base, additions) {
    var out = (base || []).slice();
    var existing = {};
    var seenAdditions = {};
    out.forEach(function (r) {
      var key = activityRowKey(r);
      existing[key] = (existing[key] || 0) + 1;
    });
    (additions || []).forEach(function (r) {
      var key = activityRowKey(r);
      seenAdditions[key] = (seenAdditions[key] || 0) + 1;
      if (seenAdditions[key] > (existing[key] || 0)) out.push(r);
    });
    return out.sort(function (a, b) { return a.date - b.date; });
  }

  function dataCellText(value) {
    if (value == null) return '';
    if (value && value.nodeType) return cellText(value);
    var raw = String(value);
    if (raw.indexOf('<') < 0) return norm(raw);
    var box = document.createElement('div');
    box.innerHTML = raw;
    return norm(box.textContent || box.innerText || '');
  }

  function readActivityRows(table) {
    if (!table) return [];
    var map = columnMap(table);
    var out = [];

    Array.from(table.querySelectorAll('tbody tr')).forEach(function (tr) {
      var cells = Array.from(tr.querySelectorAll('td')).map(cellText);
      var row = activityRowFromCells(cells, map);
      if (row) out.push(row);
    });

    return out.sort(function (a, b) { return a.date - b.date; });
  }

  function activityTableTotal(table) {
    if (!table) return 0;
    var wrap = table.closest('.dataTables_wrapper') || document;
    var info = wrap.querySelector('.dataTables_info,[id$="_info"]');
    var text = norm(info ? info.textContent : '');
    var match = text.match(/(?:of|from)\s+([\d,]+)\s+(?:entries|records|results)/i);
    return match ? qty(match[1]) : 0;
  }

  // DataTables often keeps every filtered row in memory even though only one
  // page exists in the DOM. Read its backing dataset directly without changing
  // the user's current page or the "Show entries" selection.
  function dataTableActivityRows(table) {
    try {
      var jq = pageWindow().jQuery || pageWindow().$;
      var ready = jq && jq.fn && jq.fn.dataTable && jq.fn.dataTable.isDataTable && jq.fn.dataTable.isDataTable(table);
      if (!ready) return null;
      var dt = jq(table).DataTable();
      var info = dt.page.info();
      // Read the complete backing dataset, independent of the table's current
      // search box and pagination state.
      var indexes = dt.rows({ search: 'none' }).indexes().toArray();
      var cols = headerCells(table).length;
      var map = columnMap(table);
      var out = [];

      indexes.forEach(function (rowIndex) {
        var cells = [];
        for (var col = 0; col < cols; col++) {
          var value = '';
          try { value = dt.cell(rowIndex, col).render('display'); }
          catch (ignore) {
            var raw = dt.row(rowIndex).data();
            value = Array.isArray(raw) ? raw[col] : '';
          }
          cells.push(dataCellText(value));
        }
        var row = activityRowFromCells(cells, map);
        if (row) out.push(row);
      });

      var available = Number(info.recordsTotal) || out.length;
      return {
        rows: out.sort(function (a, b) { return a.date - b.date; }),
        available: available,
        complete: out.length >= available,
        source: info.serverSide ? 'LMS server pages' : 'complete DataTable dataset'
      };
    } catch (e) {
      return null;
    }
  }

  function activityRows() {
    var table = findActivityTable();
    var visible = readActivityRows(table);
    var dataSet = dataTableActivityRows(table);
    var rows = dataSet && dataSet.rows.length ? mergeActivityRows(dataSet.rows, visible) : visible;
    // The re-read report is the whole shift so far. Anything the page holds
    // that the report does not is merged back in, never dropped.
    if (report.complete) rows = mergeActivityRows(report.rows, rows);
    var cacheFresh = fullScanRows.length && (Date.now() - fullScanAt) < FULL_SCAN_TTL_MS;
    if (cacheFresh) {
      // A collected-page cache must never hide newer scans that LMS has just
      // added to the visible table. Merge live rows into the cache immediately.
      fullScanRows = mergeActivityRows(fullScanRows, rows);
      rows = fullScanRows;
    }
    if (fullScanRows.length && !cacheFresh) {
      fullScanRows = [];
      autoCollectAttempted = false;
      fullScanStatus = 'Full-page scan expired. Refreshing every LMS page.';
    }

    var pages = pageNumberLinks().map(function (a) { return Number(norm(a.innerText)); }).filter(Number.isFinite);
    var statedTotal = activityTableTotal(table);
    var available = dataSet ? Math.max(dataSet.available, statedTotal) : Math.max(statedTotal, rows.length);
    var hasMorePages = available > rows.length || (pages.length && Math.max.apply(null, pages) > 1);
    var complete = report.complete || cacheFresh || (dataSet ? dataSet.complete : !hasMorePages);
    activityCoverage = {
      analyzed: rows.length,
      available: Math.max(available, rows.length),
      complete: complete,
      source: report.complete ? 'full LMS report' : cacheFresh ? 'all-page collection plus live rows' : (dataSet ? dataSet.source : 'visible table')
    };
    return rows;
  }

  // LMS sends the whole report in the page HTML and the browser only shows
  // 100 entries at a time ("Showing 1 to 100 of 245"). Fetching the same URL
  // again and parsing it gets every entry from start of shift to now without
  // touching the visible table. Returns true when the row count changed.
  async function fetchWholeShift() {
    if (report.inFlight || typeof fetch !== 'function' || typeof DOMParser === 'undefined') return false;
    report.inFlight = true;
    try {
      var res = await fetch(location.href, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('LMS answered ' + res.status);
      var doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      var table = findActivityTable(doc);
      if (!table) throw new Error('report came back without the activity table (signed out?)');
      var rows = readActivityRows(table);

      // Only trust it if it holds at least what the page already shows. If LMS
      // builds the rows with script, the raw HTML is short and we fall back.
      var pageTable = findActivityTable();
      var floor = Math.max(activityTableTotal(pageTable), readActivityRows(pageTable).length, 1);
      if (rows.length < floor) throw new Error('report HTML held ' + rows.length + ' of ' + floor + ' entries');

      var changed = rows.length !== report.rows.length;
      report.rows = rows;
      report.complete = true;
      report.okAt = Date.now();
      report.error = '';
      return changed;
    } catch (e) {
      report.error = e && e.message ? e.message : String(e);
      return false;
    } finally {
      report.at = Date.now();
      report.inFlight = false;
    }
  }

  // Live shift only: re-read the report about once a minute so new scans land
  // without reloading LMS. Skipped while the tab is hidden.
  function refreshLiveReport() {
    if (isTimeDetailsPage() || !settings.live || report.inFlight) return;
    if (document.visibilityState === 'hidden') return;
    var win = shiftWindow();
    var now = Date.now();
    if (now < win.start.getTime() || now > win.end.getTime() + 15 * 60000) return;
    if (now - report.at < REPORT_REFRESH_MS) return;
    fetchWholeShift().then(function (changed) { if (changed) render(true); });
  }

  // A row feeds the rate when it is IB PS or OB PS work (see rowMatch).
  function isPS(row) { return !!rowPath(row); }

  // ----------------------------------------------------- time details parse

  function readTimeRows(table) {
    if (!table) return [];
    var map = columnMap(table);
    var out = [];

    Array.from(table.querySelectorAll('tbody tr')).forEach(function (tr) {
      var cells = Array.from(tr.querySelectorAll('td')).map(cellText);
      if (!cells.length) return;
      var title = at(cells, map.title) || cells[0];
      var start = parseDate(at(cells, map.start) || cells[1]);
      var end = parseDate(at(cells, map.end) || cells[2]);
      if (!title || !start) return;

      var dur = parseDurationMinutes(at(cells, map.duration) || cells[3]);
      if (!dur && end) dur = Math.max(0, minutes(start, end));

      var lt = lower(title);
      var kind = 'job';
      if (lt.indexOf('onclock') >= 0 || lt.indexOf('offclock') >= 0) kind = 'clock';
      else if (lt.indexOf('transfer') >= 0 || lt.indexOf('overflow') >= 0) kind = 'transfer';

      out.push({ title: title, start: start, end: end, minutes: dur, kind: kind });
    });

    return out.sort(function (a, b) { return a.start - b.start; });
  }

  function timeSummary(rows) {
    if (!rows.length) return null;

    var jobs = rows.filter(function (r) { return r.kind === 'job'; });
    var clocks = rows.filter(function (r) { return r.kind === 'clock'; });
    var transfers = rows.filter(function (r) { return r.kind === 'transfer'; });

    var paidMins = clocks
      .filter(function (r) { return lower(r.title).indexOf('onclock/paid') >= 0; })
      .reduce(function (s, r) { return s + r.minutes; }, 0);

    var unpaidMins = clocks
      .filter(function (r) { return lower(r.title).indexOf('unpaid') >= 0; })
      .reduce(function (s, r) { return s + r.minutes; }, 0);

    var taskMins = jobs.reduce(function (s, r) { return s + r.minutes; }, 0);
    var transferMins = transfers.reduce(function (s, r) { return s + r.minutes; }, 0);

    var byFunction = {};
    jobs.forEach(function (r) {
      var k = r.title;
      if (!byFunction[k]) byFunction[k] = { minutes: 0, segments: 0, first: r.start, last: r.end || r.start };
      byFunction[k].minutes += r.minutes;
      byFunction[k].segments += 1;
      if (r.start < byFunction[k].first) byFunction[k].first = r.start;
      if ((r.end || r.start) > byFunction[k].last) byFunction[k].last = r.end || r.start;
    });

    // Unaccounted stretches between consecutive job segments.
    var gaps = [];
    for (var i = 1; i < jobs.length; i++) {
      var prevEnd = jobs[i - 1].end || jobs[i - 1].start;
      var currStart = jobs[i].start;
      var raw = minutes(prevEnd, currStart);
      if (raw <= 0) continue;
      var ovl = breakOverlap(prevEnd, currStart);
      var adj = Math.max(0, raw - ovl);
      if (adj >= settings.minGap) {
        gaps.push({ start: prevEnd, end: currStart, minutes: adj, rawMinutes: raw, breakOverlap: ovl, before: jobs[i - 1].title, after: jobs[i].title });
      }
    }

    var totMins = Math.max(0, paidMins - taskMins);
    var hotHeader = (document.body.innerText.match(/Hours on Task:\s*([\d.]+)\s*\/\s*([\d.]+)\s*\(([\d.]+)%\)/) || []);

    return {
      paidMins: paidMins,
      unpaidMins: unpaidMins,
      taskMins: taskMins,
      transferMins: transferMins,
      totMins: totMins,
      totPct: paidMins > 0 ? (totMins / paidMins) * 100 : 0,
      taskPct: paidMins > 0 ? (taskMins / paidMins) * 100 : 0,
      byFunction: byFunction,
      gaps: gaps,
      segments: jobs.length,
      first: jobs.length ? jobs[0].start : rows[0].start,
      last: jobs.length ? (jobs[jobs.length - 1].end || jobs[jobs.length - 1].start) : rows[rows.length - 1].start,
      portalHoursOnTask: hotHeader[1] || null,
      portalPaidHours: hotHeader[2] || null,
      portalPct: hotHeader[3] || null
    };
  }

  // ---------------------------------------------------------- activity math

  function groupBy(rows, field) {
    var out = {};
    rows.forEach(function (r) {
      var key = r[field] || '(Blank)';
      if (!out[key]) out[key] = { qty: 0, scans: 0, first: r.date, last: r.date, rate: 0 };
      out[key].qty += r.qty;
      out[key].scans += 1;
      if (r.date < out[key].first) out[key].first = r.date;
      if (r.date > out[key].last) out[key].last = r.date;
    });
    Object.values(out).forEach(function (v) {
      var m = Math.max(0, minutes(v.first, v.last));
      v.rate = m > 0 ? v.qty / (m / 60) : v.qty;
    });
    return out;
  }

  // Stretches inside the elapsed shift with no LMS activity: before the first
  // record, gaps of minGap or more between records, and after the last record.
  // The Idle tile and the Hour by hour Idle column both come from this.
  function idleIntervals(rows) {
    var win = shiftWindow();
    var edge = countedEnd(win);
    var out = [];
    if (!rows.length) {
      if (edge.getTime() > win.start.getTime()) out.push({ start: win.start, end: edge });
      return out;
    }
    var first = rows[0].date;
    var last = rows[rows.length - 1].date;
    if (first.getTime() > win.start.getTime()) {
      out.push({ start: win.start, end: new Date(Math.min(first.getTime(), edge.getTime())) });
    }
    for (var i = 1; i < rows.length; i++) {
      var a = rows[i - 1].date;
      var b = rows[i].date;
      var adj = Math.max(0, minutes(a, b) - breakOverlap(a, b));
      if (adj >= settings.minGap) out.push({ start: a, end: b });
    }
    if (edge.getTime() > last.getTime()) out.push({ start: last, end: edge });
    return out;
  }

  function idleMinutes(interval) {
    return Math.max(0, minutes(interval.start, interval.end) - breakOverlap(interval.start, interval.end));
  }

  // Hour buckets on the shift timeline: base hours, then the MET hour when MET
  // is on. Units/hr in every bucket uses the same denominator as the Unit rate
  // tile: minutes elapsed in that bucket with breaks removed.
  function hourly(rows, allRows) {
    var out = {};
    var win = shiftWindow();
    var edge = countedEnd(win);

    var bucketStarts = [];
    for (var cursor = new Date(win.start); cursor.getTime() < win.baseEnd.getTime();) {
      bucketStarts.push(new Date(cursor));
      var next = new Date(cursor.getTime() + 60 * 60000);
      cursor = next.getTime() > win.baseEnd.getTime() ? new Date(win.baseEnd) : next;
    }
    if (win.met) bucketStarts.push(new Date(win.baseEnd));

    bucketStarts.forEach(function (start, index) {
      var end = index + 1 < bucketStarts.length ? bucketStarts[index + 1] : win.end;
      var label = pad(start.getHours()) + ':' + pad(start.getMinutes());
      var stop = new Date(Math.min(end.getTime(), edge.getTime()));
      var counted = stop.getTime() > start.getTime()
        ? Math.max(0, minutes(start, stop) - breakOverlap(start, stop))
        : 0;
      out[label] = {
        qty: 0, scans: 0, tools: {}, toolPairs: {}, idle: 0, earned: 0,
        duration: minutes(start, end), counted: counted, rate: null,
        start: start, end: end, order: index,
        isMET: win.met && start.getTime() === win.baseEnd.getTime(),
        isFuture: start.getTime() >= edge.getTime()
      };
    });

    var buckets = Object.keys(out).map(function (key) { return out[key]; });

    function bucketFor(date) {
      for (var i = 0; i < buckets.length; i++) {
        if (date.getTime() >= buckets[i].start.getTime() && date.getTime() < buckets[i].end.getTime()) return buckets[i];
      }
      return null;
    }

    rows.forEach(function (r) {
      var bucket = bucketFor(r.date);
      if (!bucket) return;
      bucket.qty += r.qty;
      bucket.scans += 1;
      var p = rowPath(r);
      if (p && goalFor(p) > 0) bucket.earned += r.qty / goalFor(p);
      bucket.tools[r.tool] = (bucket.tools[r.tool] || 0) + r.qty;
      var pairKey = (r.action || '') + '␟' + (r.tool || '');
      if (!bucket.toolPairs[pairKey]) bucket.toolPairs[pairKey] = { action: r.action || '', tool: r.tool || '', qty: 0 };
      bucket.toolPairs[pairKey].qty += r.qty;
    });

    // Idle uses every LMS record, same as the Idle tile, and is split across
    // the hours it actually covers instead of landing on the hour it started.
    idleIntervals(allRows || rows).forEach(function (gap) {
      buckets.forEach(function (b) {
        var s = Math.max(gap.start.getTime(), b.start.getTime());
        var e = Math.min(gap.end.getTime(), b.end.getTime());
        if (e > s) b.idle += idleMinutes({ start: new Date(s), end: new Date(e) });
      });
    });

    buckets.forEach(function (b) {
      b.rate = b.counted > 0 ? b.qty / (b.counted / 60) : null;
    });

    return out;
  }

  function summary(rows, allRows) {
    if (!rows.length) return null;

    var first = rows[0].date;
    var last = rows[rows.length - 1].date;
    var now = new Date();
    var win = shiftWindow();
    var start = win.start;
    var end = win.end;
    var edge = countedEnd(win);

    var historical = end.getTime() < now.getTime();
    var live = !historical && now.getTime() >= start.getTime();

    var totalQty = rows.reduce(function (s, r) { return s + r.qty; }, 0);
    var activeMins = Math.max(0, minutes(first, last));

    // Rate denominator: shift minutes that have actually happened, breaks out.
    // On a live shift that is start -> now; once the shift ends it is the
    // whole shift (plus the MET hour when MET is on).
    var breakScheduled = breakOverlap(start, end);
    var breakMins = breakOverlap(start, edge);
    var scheduledMins = Math.max(0, minutes(start, end) - breakScheduled);
    var shiftMins = Math.max(0, minutes(start, edge) - breakMins);

    var gaps = [];
    for (var i = 1; i < rows.length; i++) {
      var raw = minutes(rows[i - 1].date, rows[i].date);
      var ovl = breakOverlap(rows[i - 1].date, rows[i].date);
      var adj = Math.max(0, raw - ovl);
      if (adj >= settings.minGap) gaps.push({ start: rows[i - 1], end: rows[i], minutes: adj, rawMinutes: raw, breakOverlap: ovl });
    }

    var idle = Math.min(shiftMins, idleIntervals(rows).reduce(function (s, g) { return s + idleMinutes(g); }, 0));
    var lastAge = Math.max(0, minutes(last, now));

    var status;
    if (historical) status = 'SHIFT ENDED';
    else if (lastAge >= settings.dangerGap) status = 'IDLE / RISK';
    else if (lastAge >= settings.warnGap) status = 'SLOW / WATCH';
    else if (lastAge >= settings.minGap) status = 'IDLE';
    else status = 'ACTIVE';

    function unitQty(name) {
      return rows.filter(function (r) { return lower(r.unit) === name; }).reduce(function (s, r) { return s + r.qty; }, 0);
    }

    var metRows = win.met ? rows.filter(function (r) {
      return r.date.getTime() >= win.baseEnd.getTime() && r.date.getTime() < win.metEnd.getTime();
    }) : [];

    var sidelineRows = rows.filter(function (r) {
      return lower(r.tool).indexOf('audittoolwebsite') >= 0 || lower(r.action).indexOf('sideline') >= 0;
    });
    var sidelineQty = sidelineRows.reduce(function (s, r) { return s + r.qty; }, 0);
    var mix = rateMix(rows);

    return {
      first: first, last: last, start: start, end: end,
      totalQty: totalQty,
      scans: rows.length,
      uniqueRefs: new Set(rows.map(function (r) { return r.ref; }).filter(Boolean)).size,
      eachQty: unitQty('each'), toteQty: unitQty('tote'), caseQty: unitQty('case'),
      activeMins: activeMins, shiftMins: shiftMins, scheduledMins: scheduledMins,
      breakMins: breakMins, breakScheduled: breakScheduled,
      idle: idle, lastAge: lastAge, status: status,
      historical: historical, live: live, windowSource: win.source,
      hasRefs: rows.some(function (r) { return !!r.ref; }),
      shiftRate: shiftMins > 0 ? totalQty / (shiftMins / 60) : 0,
      scanRate: shiftMins > 0 ? rows.length / (shiftMins / 60) : 0,
      // IB/OB split and the rate in the main type's units (OB units converted
      // at 70:110 for an IB-main associate, and the other way round).
      mix: mix,
      equivRate: shiftMins > 0 ? mix.equivUnits / (shiftMins / 60) : 0,
      metQty: metRows.reduce(function (s, r) { return s + r.qty; }, 0),
      metScans: metRows.length,
      gaps: gaps,
      byAction: groupBy(rows, 'action'),
      byTool: groupBy(rows, 'tool'),
      byUnit: groupBy(rows, 'unit'),
      hours: hourly(rows, allRows || rows),
      sidelineQty: sidelineQty,
      sidelineScans: sidelineRows.length,
      sidelinePct: totalQty > 0 ? (sidelineQty / totalQty) * 100 : 0
    };
  }

  // ------------------------------------------------------ full page collect

  function paginationLinks() {
    var table = findActivityTable();
    if (!table) return [];
    var wrap = table.closest('.dataTables_wrapper') || document;
    return Array.from(wrap.querySelectorAll('.dataTables_paginate a, .paginate_button, .pagination a'))
      .filter(function (a) { return a && !a.closest('#psDash'); });
  }

  function pageNumberLinks() {
    return paginationLinks().filter(function (a) {
      var t = norm(a.innerText);
      return t !== '' && Number.isFinite(Number(t));
    });
  }

  function clickPage(num) {
    var link = pageNumberLinks().find(function (a) { return norm(a.innerText) === String(num); });
    if (link) { link.click(); return true; }
    return false;
  }

  function currentPageNumber() {
    var active = pageNumberLinks().find(function (a) {
      var cls = a.className || '';
      var parent = a.parentElement ? (a.parentElement.className || '') : '';
      return cls.indexOf('current') >= 0 || parent.indexOf('active') >= 0 || a.getAttribute('aria-current') === 'page';
    });
    var n = Number(active && norm(active.innerText));
    return Number.isFinite(n) && n > 0 ? n : 1;
  }

  function drawDataTablePage(dt, page) {
    return new Promise(function (resolve) {
      var finished = false;
      var timer = null;
      function done() {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        resolve();
      }
      try {
        if (dt && typeof dt.one === 'function') dt.one('draw', done);
        dt.page(page).draw(false);
        // Network-backed tables can be slow; this is a safety fallback only.
        if (!finished) timer = setTimeout(done, 2000);
        if ((!dt || typeof dt.one !== 'function') && !finished) setTimeout(done, 150);
      } catch (e) {
        done();
      }
    });
  }

  async function collectAllPages() {
    if (collecting) return;
    var table = findActivityTable();
    if (!table) { fullScanStatus = 'Cannot collect: activity table not found.'; render(); return; }

    collecting = true;
    var all = [];
    var expectedTotal = activityTableTotal(table);
    var completedAllPages = true;

    function add(rows) {
      // Each page is visited exactly once; append every row so two legitimate
      // identical scans are never collapsed into one transaction.
      all = all.concat(rows || []);
    }

    try {
      // Prefer the DataTables API when it is available. Falls back to clicking.
      var jq = pageWindow().jQuery || pageWindow().$;
      var dtReady = jq && jq.fn && jq.fn.dataTable && jq.fn.dataTable.isDataTable && jq.fn.dataTable.isDataTable(table);

      if (dtReady) {
        var dt = jq(table).DataTable();
        var info = dt.page.info();
        expectedTotal = Math.max(expectedTotal, Number(info.recordsTotal) || 0);
        var back = info.page || 0;
        var total = info.pages || 1;
        for (var p = 0; p < total; p++) {
          fullScanStatus = 'Collecting page ' + (p + 1) + ' of ' + total + '...';
          await drawDataTablePage(dt, p);
          add(readActivityRows(findActivityTable()));
        }
        await drawDataTablePage(dt, back);
      } else {
        var nums = pageNumberLinks().map(function (a) { return Number(norm(a.innerText)); }).filter(Number.isFinite);
        var visibleCount = Math.max(1, readActivityRows(table).length);
        var statedPages = expectedTotal ? Math.ceil(expectedTotal / visibleCount) : 1;
        var maxPage = Math.max(statedPages, nums.length ? Math.max.apply(null, nums) : 1);
        var origin = currentPageNumber();

        if (maxPage === 1) {
          add(readActivityRows(findActivityTable()));
          fullScanStatus = 'No pagination detected. Collected the single visible page only.';
        } else {
          for (var n = 1; n <= maxPage; n++) {
            fullScanStatus = 'Collecting page ' + n + ' of ' + maxPage + '...';
            if (!clickPage(n)) { completedAllPages = false; break; }
            await sleep(650);
            add(readActivityRows(findActivityTable()));
          }
          clickPage(origin);
          await sleep(300);
        }
      }

      fullScanRows = all.sort(function (a, b) { return a.date - b.date; });
      fullScanAt = Date.now();
      var collectionComplete = completedAllPages && (!expectedTotal || fullScanRows.length >= expectedTotal);
      activityCoverage = {
        analyzed: fullScanRows.length,
        available: Math.max(expectedTotal, fullScanRows.length),
        complete: collectionComplete,
        source: collectionComplete ? 'all-page collection' : 'partial page collection'
      };
      if (!collectionComplete) {
        fullScanStatus = 'Collected ' + fullScanRows.length + ' of ' + expectedTotal + ' LMS rows. Collection is incomplete; retrying remains available.';
      } else if (fullScanStatus.indexOf('No pagination') < 0) {
        fullScanStatus = 'Collected ' + fullScanRows.length + ' scans at ' + time(new Date()) + '. Expires in 5 min.';
      }
    } catch (e) {
      fullScanStatus = 'Collect failed: ' + e.message + '. Showing visible page only.';
      fullScanRows = [];
    }

    collecting = false;
    render();
  }

  // Whole shift, quietest way first: re-read the report, and only page
  // through the visible LMS table if that did not return every entry.
  async function loadWholeShift() {
    fullScanStatus = 'Loading every LMS entry for the shift...';
    await fetchWholeShift();
    if (report.complete) {
      fullScanStatus = '';
      render();
      return;
    }
    await collectAllPages();
  }

  function ensureAllActivityRows() {
    if (activityCoverage.complete || collecting || autoCollectAttempted || report.inFlight) return;
    autoCollectAttempted = true;
    setTimeout(loadWholeShift, 0);
  }

  // ---------------------------------------------------------------- history

  function employeeUrl(empId) {
    return activityEmployeeUrl(empId, pageShiftWindow());
  }

  function rememberPendingLogin(login) {
    try { sessionStorage.setItem(PENDING_LOGIN_KEY, lower(login)); } catch (ignore) { /* ignore */ }
  }

  function pendingLogin() {
    try { return lower(sessionStorage.getItem(PENDING_LOGIN_KEY) || ''); } catch (ignore) { return ''; }
  }

  function clearPendingLogin() {
    try { sessionStorage.removeItem(PENDING_LOGIN_KEY); } catch (ignore) { /* ignore */ }
  }

  function nativeEmployeeSearchInput() {
    var directSelectors = [
      'input[placeholder*="Employee Search" i]',
      'input[aria-label*="Employee Search" i]',
      'input[title*="Employee Search" i]',
      'input[name*="employeeSearch" i]',
      'input[id*="employeeSearch" i]'
    ];
    for (var i = 0; i < directSelectors.length; i++) {
      var direct = document.querySelector(directSelectors[i]);
      if (direct && !direct.closest('#psDash') && direct.type !== 'hidden') return direct;
    }

    // Older/regional LMS builds do not always put the same attribute on the
    // search box. Score the surrounding header text as a final fallback.
    var inputs = Array.from(document.querySelectorAll('input:not([type="hidden"])')).filter(function (input) {
      return !input.closest('#psDash');
    });
    return inputs.find(function (input) {
      var own = [input.id, input.name, input.placeholder, input.title, input.getAttribute('aria-label')].join(' ');
      var nearby = input.parentElement ? norm(input.parentElement.textContent).slice(0, 160) : '';
      return /employee\s*search/i.test(own + ' ' + nearby);
    }) || null;
  }

  function setNativeInputValue(input, value) {
    var descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (descriptor && descriptor.set) descriptor.set.call(input, value);
    else input.value = value;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: value.slice(-1) || 'a', bubbles: true }));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: value.slice(-1) || 'a', bubbles: true }));
  }

  function visibleLoginSuggestion(login) {
    var needle = lower(login);
    var candidates = Array.from(document.querySelectorAll('a,button,[role="option"],li')).filter(function (node) {
      if (node.closest('#psDash')) return false;
      var text = lower(node.textContent);
      if (!text || text.indexOf(needle) < 0) return false;
      var rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    candidates.sort(function (a, b) {
      var aText = norm(a.textContent);
      var bText = norm(b.textContent);
      var aExact = lower(aText) === needle ? 0 : 1;
      var bExact = lower(bText) === needle ? 0 : 1;
      return aExact - bExact || aText.length - bText.length;
    });
    return candidates[0] || null;
  }

  function employeeSearchSubmitter(input) {
    var form = input.closest('form');
    var scope = form || input.parentElement || document;
    var buttons = Array.from(scope.querySelectorAll('button,input[type="submit"],a,[role="button"]')).filter(function (node) {
      if (node.closest('#psDash')) return false;
      var text = [node.textContent, node.value, node.title, node.getAttribute('aria-label'), node.className].join(' ');
      return /search|magnif|glass/i.test(text);
    });
    if (buttons.length) return buttons[0];
    if (input.nextElementSibling && !input.nextElementSibling.closest('#psDash')) return input.nextElementSibling;
    return null;
  }

  async function runEmployeeSearch(value, dashboardInput) {
    value = lower(value);
    var isNumeric = /^\d+$/.test(value);
    saveAssociateHistory(isNumeric
      ? { badge: value, lastSeen: Date.now() }
      : { login: value, lastSeen: Date.now() });
    if (!isNumeric) rememberPendingLogin(value);

    var input = nativeEmployeeSearchInput();
    if (!input) {
      if (dashboardInput) {
        dashboardInput.setCustomValidity('LMS Employee Search was not found on this page. Refresh LMS, then try the login again.');
        dashboardInput.reportValidity();
      }
      return false;
    }

    input.focus();
    setNativeInputValue(input, value);

    // LMS Employee Search is an autocomplete on some builds and a normal
    // search form on others. Prefer an exact visible suggestion, then submit.
    for (var attempt = 0; attempt < 20; attempt++) {
      await sleep(100);
      var suggestion = visibleLoginSuggestion(value);
      if (suggestion) {
        suggestion.click();
        return true;
      }
    }

    var submitter = employeeSearchSubmitter(input);
    if (submitter) {
      submitter.click();
      return true;
    }

    var form = input.closest('form');
    if (form && typeof form.requestSubmit === 'function') {
      form.requestSubmit();
      return true;
    }

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    return true;
  }

  function normalizeAssociateRecord(a) {
    a = a || {};
    var employeeId = String(a.employeeId || a.id || '');
    return {
      id: employeeId,
      employeeId: employeeId,
      badge: String(a.badge || ''),
      login: lower(a.login && lower(a.login) !== 'unknown' ? a.login : ''),
      shift: String(a.shift && a.shift !== '--' ? a.shift : ''),
      location: String(a.location && a.location !== '--' ? a.location : ''),
      lastArea: String(a.lastArea || ''),
      lastTool: String(a.lastTool || ''),
      lastActivity: Number(a.lastActivity) || 0,
      productivityQty: Number(a.productivityQty) || 0,
      productivityRate: Number(a.productivityRate) || 0,
      productivityScans: Number(a.productivityScans) || 0,
      productivityWindow: String(a.productivityWindow || ''),
      productivityUpdatedAt: Number(a.productivityUpdatedAt) || 0,
      isPS: !!a.isPS,
      addedAt: Number(a.addedAt) || 0,
      lastSeen: Number(a.lastSeen) || 0
    };
  }

  function sameAssociate(a, b) {
    return !!((a.employeeId && b.employeeId && a.employeeId === b.employeeId)
      || (a.badge && b.badge && a.badge === b.badge)
      || (a.login && b.login && lower(a.login) === lower(b.login)));
  }

  function mergeAssociateRecords(records) {
    var merged = [];
    (records || []).map(normalizeAssociateRecord).filter(function (a) {
      return a.employeeId || a.badge || a.login;
    }).forEach(function (record) {
      var matches = merged.filter(function (saved) { return sameAssociate(saved, record); });
      if (!matches.length) { merged.push(record); return; }
      matches.forEach(function (saved) {
        record.employeeId = record.employeeId || saved.employeeId;
        record.id = record.employeeId;
        record.badge = record.badge || saved.badge;
        record.login = record.login || saved.login;
        record.shift = record.shift || saved.shift;
        record.location = record.location || saved.location;
        if (saved.lastActivity > record.lastActivity) {
          record.lastActivity = saved.lastActivity;
          record.lastArea = saved.lastArea;
          record.lastTool = saved.lastTool;
        } else {
          record.lastArea = record.lastArea || saved.lastArea;
          record.lastTool = record.lastTool || saved.lastTool;
        }
        if (saved.productivityUpdatedAt > record.productivityUpdatedAt) {
          record.productivityQty = saved.productivityQty;
          record.productivityRate = saved.productivityRate;
          record.productivityScans = saved.productivityScans;
          record.productivityWindow = saved.productivityWindow;
          record.productivityUpdatedAt = saved.productivityUpdatedAt;
        }
        record.isPS = record.isPS || saved.isPS;
        record.addedAt = record.addedAt || saved.addedAt;
        record.lastSeen = Math.max(record.lastSeen, saved.lastSeen);
      });
      merged = merged.filter(function (saved) { return matches.indexOf(saved) < 0; });
      merged.push(record);
    });
    return merged.sort(function (a, b) { return b.lastSeen - a.lastSeen; }).slice(0, 100);
  }

  function persistAssociateHistory() {
    try { localStorage.setItem('psDashAssociateHistory', JSON.stringify(associateHistory)); } catch (e) { /* ignore */ }
  }

  function loadAssociateHistory() {
    try { associateHistory = mergeAssociateRecords(JSON.parse(localStorage.getItem('psDashAssociateHistory') || '[]') || []); }
    catch (e) { associateHistory = []; }
  }

  function findStoredAssociate(value) {
    var needle = lower(value);
    return associateHistory.find(function (a) {
      return (a.login && lower(a.login) === needle)
        || (a.badge && String(a.badge) === String(value))
        || (a.employeeId && String(a.employeeId) === String(value))
        || (a.id && String(a.id) === String(value));
    }) || null;
  }

  function saveAssociateHistory(emp) {
    if (!emp) return;
    var employeeId = String(emp.employeeId && emp.employeeId !== 'unknown' ? emp.employeeId : '');
    var badge = String(emp.badge && emp.badge !== 'unknown' ? emp.badge : '');
    var login = lower(emp.login && lower(emp.login) !== 'unknown' ? emp.login : '');
    if (!employeeId && !badge && !login) return;

    var old = findStoredAssociate(employeeId || badge || login) || {};
    var record = {
      id: employeeId || old.employeeId || old.id || '',
      employeeId: employeeId || old.employeeId || old.id || '',
      badge: badge || old.badge || '',
      login: login || old.login || '',
      shift: emp.shift && emp.shift !== '--' ? emp.shift : (old.shift || ''),
      location: emp.location && emp.location !== '--' ? emp.location : (old.location || ''),
      lastArea: emp.lastArea || old.lastArea || '',
      lastTool: emp.lastTool || old.lastTool || '',
      lastActivity: Number(emp.lastActivity) || old.lastActivity || 0,
      productivityQty: emp.productivityQty !== undefined ? Number(emp.productivityQty) || 0 : (old.productivityQty || 0),
      productivityRate: emp.productivityRate !== undefined ? Number(emp.productivityRate) || 0 : (old.productivityRate || 0),
      productivityScans: emp.productivityScans !== undefined ? Number(emp.productivityScans) || 0 : (old.productivityScans || 0),
      productivityWindow: emp.productivityWindow !== undefined ? String(emp.productivityWindow || '') : (old.productivityWindow || ''),
      productivityUpdatedAt: emp.productivityUpdatedAt !== undefined ? Number(emp.productivityUpdatedAt) || 0 : (old.productivityUpdatedAt || 0),
      isPS: !!emp.isPS || !!old.isPS,
      addedAt: Number(emp.addedAt) || old.addedAt || 0,
      lastSeen: emp.lastSeen !== undefined && Number.isFinite(Number(emp.lastSeen)) ? Number(emp.lastSeen) : Date.now()
    };
    associateHistory = mergeAssociateRecords([record].concat(associateHistory));
    persistAssociateHistory();
  }

  function touchStoredAssociate(value) {
    var found = findStoredAssociate(value);
    if (!found) return null;
    found.lastSeen = Date.now();
    associateHistory = mergeAssociateRecords([found].concat(associateHistory));
    persistAssociateHistory();
    return findStoredAssociate(value);
  }

  function productivityWindowKey(win) {
    if (!win || !win.start || !win.end) return '';
    return lmsDateParam(win.start) + ' ' + pad(win.start.getHours()) + ':' + pad(win.start.getMinutes())
      + '|' + lmsDateParam(win.end) + ' ' + pad(win.end.getHours()) + ':' + pad(win.end.getMinutes());
  }

  // The roster rate is in the associate's main type's units, so % to goal for
  // the roster is that rate against the main type's goal.
  function saveProductivitySnapshot(emp, metrics, win) {
    if (!emp || !win) return;
    emp.productivityQty = metrics ? metrics.totalQty : 0;
    emp.productivityRate = metrics ? metrics.equivRate : 0;
    emp.productivityScans = metrics ? metrics.scans : 0;
    emp.productivityWindow = productivityWindowKey(win);
    emp.productivityUpdatedAt = Date.now();
    var key = associateKey(emp);
    if (key && metrics && metrics.mix) {
      settings.associatePaths[key] = metrics.mix.main;
      settings.associateMix[key] = metrics.mix.label;
      saveSettings();
    }
    saveAssociateHistory(emp);
  }

  function importPSRoster(text) {
    var source = String(text || '');
    var records = [];
    var seen = {};
    var match;
    var pattern = /(\d+)\s*\(\s*([a-z][a-z0-9._-]*)\s*\)/gi;
    while ((match = pattern.exec(source))) {
      var badgeOrId = match[1];
      var login = lower(match[2]);
      var key = badgeOrId + '|' + login;
      if (seen[key]) continue;
      seen[key] = true;
      records.push({
        badge: badgeOrId.length >= 9 ? '' : badgeOrId,
        employeeId: badgeOrId.length >= 9 ? badgeOrId : '',
        login: login,
        isPS: true,
        addedAt: Date.now(),
        lastSeen: 0
      });
    }
    if (!records.length) return { added: 0, total: associateHistory.filter(function (a) { return a.isPS; }).length };
    associateHistory = mergeAssociateRecords(records.concat(associateHistory));
    persistAssociateHistory();
    return { added: records.length, total: associateHistory.filter(function (a) { return a.isPS; }).length };
  }

  function removeFromPSRoster(value) {
    var associate = findStoredAssociate(value);
    if (!associate) return;
    associate.isPS = false;
    persistAssociateHistory();
  }

  function employeeInfoFromDocument(root, href) {
    var url = new URL(href || location.href, location.origin);
    var rootBody = root.body || root;
    var body = rootBody.innerText || rootBody.textContent || '';

    function field(label) {
      var wanted = lower(label);
      var nodes = Array.from(root.querySelectorAll('td,th,dt,dd,span,label,strong,b'));
      for (var i = 0; i < nodes.length; i++) {
        if (lower(nodes[i].textContent) !== wanted) continue;
        var sibling = nodes[i].nextElementSibling;
        if (sibling && norm(sibling.textContent)) return norm(sibling.textContent).split(/\s+/)[0];
        var parent = nodes[i].parentElement;
        if (parent) {
          var children = Array.from(parent.children);
          var index = children.indexOf(nodes[i]);
          if (index >= 0 && children[index + 1] && norm(children[index + 1].textContent)) {
            return norm(children[index + 1].textContent).split(/\s+/)[0];
          }
        }
      }

      var escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var re = new RegExp('(?:^|\\n)\\s*' + escaped + '\\s*:?\\s*([^\\s]+)', 'im');
      var match = body.match(re);
      return match ? norm(match[1]) : '';
    }

    var login = field('Login');
    if (!login) {
      var heading = body.match(/\(([a-z][a-z0-9._-]+)\)/i);
      if (heading) login = heading[1];
    }

    return {
      login: login || 'unknown',
      employeeId: field('Empl ID') || url.searchParams.get('employeeId') || 'unknown',
      badge: field('Badge') || 'unknown',
      shift: field('Shift') || '--',
      location: field('Location') || url.searchParams.get('warehouseId') || '--'
    };
  }

  function employeeInfo() {
    var info = employeeInfoFromDocument(document, location.href);
    var searchedLogin = pendingLogin();
    var hasIdentity = (info.employeeId && info.employeeId !== 'unknown') || (info.badge && info.badge !== 'unknown');
    if (searchedLogin && hasIdentity) {
      if (!info.login || info.login === 'unknown') info.login = searchedLogin;
      if (lower(info.login) === searchedLogin) clearPendingLogin();
    }
    return info;
  }

  async function enrichStoredAssociates() {
    if (historyEnrichmentStarted || typeof fetch !== 'function' || typeof DOMParser === 'undefined') return;
    historyEnrichmentStarted = true;
    var pending = associateHistory.filter(function (a) {
      return a.employeeId && (!a.login || !a.badge);
    }).slice(0, 15);
    var changed = false;

    for (var i = 0; i < pending.length; i++) {
      var saved = pending[i];
      try {
        var target = employeeUrl(saved.employeeId);
        var response = await fetch(target, { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) continue;
        var source = await response.text();
        var doc = new DOMParser().parseFromString(source, 'text/html');
        var info = employeeInfoFromDocument(doc, target);
        if ((info.login && info.login !== 'unknown') || (info.badge && info.badge !== 'unknown')) {
          info.lastSeen = saved.lastSeen;
          saveAssociateHistory(info);
          changed = true;
        }
      } catch (ignore) { /* leave unresolved until it is visited normally */ }
      await sleep(125);
    }

    if (changed) render(true);
  }

  // ---------------------------------------------------- absorb the LMS top

  // The LMS report title box ("Employee Activity Details" + range line) and
  // the summary rollup sit above the detail list. The dashboard goes above
  // them and hides them; the LMS summary tab shows the same rows.
  function nativeTitleBlock() {
    var label = /employee\s+(activity|time)\s+details/i;
    var ref = findSummaryTable() || findTable();
    var hits = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,caption,legend,div,span,td,th,p,b,strong,font'))
      .filter(function (n) {
        if (n.closest('#psDash,nav,header,ul,ol,select,[role="navigation"],[role="menu"]')) return false;
        if (!label.test(n.textContent || '') || norm(n.textContent).length > 200) return false;
        // Must sit above the LMS tables; the nearest one wins.
        return !ref || !!(n.compareDocumentPosition(ref) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
    hits = hits.filter(function (n) { return !hits.some(function (m) { return m !== n && n.contains(m); }); });
    var el = hits[hits.length - 1];
    if (!el) return null;

    // Climb to the box that holds the title and its range line. Stop before
    // anything holding a table, a form control, or the dashboard.
    while (el.parentElement && el.parentElement !== document.body) {
      var p = el.parentElement;
      if (p.querySelector('table,input,select,textarea,form,#psDash')) break;
      if (norm(p.textContent).length > 400) break;
      el = p;
    }
    // Hiding a lone table cell would break the layout around it.
    if (/^(TD|TH|TR|TBODY|THEAD|TFOOT)$/.test(el.tagName)) return null;
    return el;
  }

  function absorbedBlocks() {
    var out = [];
    var title = nativeTitleBlock();
    if (title) out.push(title);
    var sum = findSummaryTable();
    if (sum) out.push(sum.closest('.dataTables_wrapper') || sum);
    var keep = [document.getElementById('psDash'), findTable(), nativeEmployeeSearchInput()].filter(Boolean);
    return out.filter(function (el) {
      return !keep.some(function (k) { return el === k || el.contains(k); });
    });
  }

  function absorbNative() {
    absorbedBlocks().forEach(function (el) { el.classList.toggle('psAbsorbed', !settings.showNative); });
    var btn = document.getElementById('psNativeBtn');
    if (btn) {
      btn.textContent = settings.showNative ? 'Hide LMS tables' : 'Show LMS tables';
      btn.setAttribute('aria-pressed', String(!!settings.showNative));
    }
  }

  // ---------------------------------------------------------------- styles

  function injectStyles() {
    if (document.getElementById('psDashStyles')) return;
    var s = document.createElement('style');
    s.id = 'psDashStyles';
    s.textContent = [
      '#psDash,#psDash *{box-sizing:border-box}',
      '#psDash{max-width:1280px;margin:18px auto;border:1px solid #e3e8ee;border-radius:14px;background:#fff;box-shadow:0 1px 3px rgba(16,24,40,.06),0 8px 24px rgba(16,24,40,.06);font-family:"Inter",Arial,Helvetica,sans-serif;color:#111827;overflow:hidden;line-height:1.45}',

      /* header */
      '#psHead{display:flex;justify-content:space-between;align-items:center;gap:20px;padding:16px 22px;background:linear-gradient(90deg,#232f3e,#37475a);color:#fff}',
      '#psHead h2{margin:0;font-size:19px;font-weight:800;letter-spacing:.2px}',
      '.psSub{font-size:11.5px;color:#a9b6c6;margin-top:4px;letter-spacing:.2px}',
      '#psHead .psFlex{gap:8px}',
      '#psHead button{background:rgba(255,255,255,.12);color:#fff;border:1px solid rgba(255,255,255,.38);border-radius:8px;padding:8px 15px;font-weight:700;font-size:13px;cursor:pointer;transition:background .15s}',
      '#psHead button:hover{background:rgba(255,255,255,.24)}',
      '#psHead button[aria-pressed="true"]{background:rgba(255,255,255,.3)}',
      '.psWho{font-size:13px;font-weight:700;color:#f3f5f8;margin-top:5px}',
      '.psWho span{color:#a9b6c6;font-weight:600;margin-left:12px}',
      '.psAbsorbed{display:none!important}',
      '.psGoalNote{font-size:12px;font-weight:700;color:#4b5563}',

      /* Nights / Days switch */
      '.psSeg{display:inline-flex;border:1px solid #d7dce2;border-radius:8px;overflow:hidden;background:#fff}',
      '#psDash .psBody .psSeg button{border:0;border-radius:0;padding:7px 16px;background:#fff;color:#4b5563}',
      '#psDash .psBody .psSeg button+button{border-left:1px solid #d7dce2}',
      '#psDash .psBody .psSeg button[aria-pressed="true"]{background:#232f3e;color:#fff}',

      '.psBody{padding:20px 22px 22px}',
      '.psFlex{display:flex;gap:14px;flex-wrap:wrap;align-items:center}',
      '.psFlexTop{align-items:flex-start}',

      /* controls, now three labelled rows instead of one wrapping blob */
      '.psControls{border:1px solid #e5e7eb;background:#f9fafb;border-radius:12px;padding:6px 16px 14px;margin-bottom:20px}',
      '.psControlsHead{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:42px}',
      '.psControlsHeading{display:flex;align-items:baseline;gap:10px;min-width:0;flex-wrap:wrap}',
      '.psControlsTitle{font-size:11px;font-weight:800;color:#374151;text-transform:uppercase;letter-spacing:.7px}',
      '.psControlsSummary{font-size:11.5px;color:#6b7280}',
      '#psDash .psBody button.psCollapseBtn{padding:5px 9px;border-color:transparent;background:transparent;color:#4b5563}',
      '#psDash .psBody button.psCollapseBtn:hover{background:#eef1f5}',
      '.psControls.isCollapsed{padding-bottom:6px}',
      '.psControls.isCollapsed .psControlsContent{display:none}',
      '.psRow{display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px;padding:11px 0;border-bottom:1px solid #edf0f3}',
      '.psRow:last-of-type{border-bottom:none}',
      '.psRowLabel{flex:0 0 58px;font-size:10px;font-weight:800;color:#9099a6;text-transform:uppercase;letter-spacing:.7px}',
      '.psControls label{font-size:10.5px;font-weight:800;color:#4b5563;text-transform:uppercase;letter-spacing:.4px;display:inline-flex;align-items:center;gap:8px;white-space:nowrap;margin:0}',
      '.psControls input[type=text],.psControls input[type=number],.psControls select{font-size:13px;font-weight:600;color:#111827;background:#fff;padding:7px 10px;border:1px solid #d7dce2;border-radius:7px;text-transform:none;letter-spacing:0}',
      '.psControls input[type=text],.psControls input[type=number]{width:72px}',
      '.psControls input:disabled{background:#eef1f5;color:#8b95a1;cursor:not-allowed}',
      '.psControls input[type=checkbox]{width:15px;height:15px;accent-color:#2563eb;margin:0}',
      '.psCheck{gap:7px!important}',
      '#psDash .psBody button.psMETToggle{padding:7px 11px;border-color:#c4b5fd;background:#f5f3ff;color:#6d28d9}',
      '#psDash .psBody button.psMETToggle[aria-pressed="false"]{border-color:#d7dce2;background:#fff;color:#6b7280}',
      '.psMETDot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#7c3aed;margin-right:6px}',
      '.psMETToggle[aria-pressed="false"] .psMETDot{background:#9ca3af}',
      '.psDash{color:#9099a6;font-weight:700;margin:0 -2px}',
      '.psUnit{font-size:10px;color:#9099a6;font-weight:700;margin-left:-3px}',
      '.psSpacer{flex:1 1 auto;min-width:0}',
      '.psBtnGroup{display:inline-flex;gap:6px}',
      '.psWinNote{margin-top:2px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#5b6472}',
      '.psSearchWrap{display:inline-flex;gap:7px;align-items:center;flex-wrap:wrap}',
      '.psSearchWrap input[type=text]{width:220px;padding:7px 10px;border:1px solid #d7dce2;border-radius:7px;font-size:13px}',
      '#psAssociateHistory{max-width:285px}',
      '.psTextareaLabel{display:block;flex:1 1 260px;min-width:0;text-transform:none!important;letter-spacing:0!important;font-size:12px!important}',
      '.psSettings textarea{display:block;width:100%;margin-top:7px;min-height:76px;border:1px solid #d7dce2;border-radius:8px;padding:9px;font-size:12.5px;font-family:inherit}',
      '#psRosterInput{min-height:92px}',
      '.psRosterImportActions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:9px}',

      /* body buttons */
      '#psDash .psBody button{cursor:pointer;border:1px solid #d7dce2;border-radius:7px;padding:7px 13px;background:#fff;color:#1f2937;font-weight:700;font-size:12.5px;transition:background .15s,border-color .15s}',
      '#psDash .psBody button:hover{background:#f2f4f7;border-color:#b6bec8}',
      '#psDash .psBody button.psPrimary{background:#232f3e;color:#fff;border-color:#232f3e}',
      '#psDash .psBody button.psPrimary:hover{background:#37475a;border-color:#37475a}',
      '#psDash button:focus-visible,#psDash input:focus-visible,#psDash select:focus-visible,#psDash textarea:focus-visible{outline:2px solid #2563eb;outline-offset:2px}',

      /* pinned status strip */
      '.psStatus{display:flex;align-items:center;justify-content:space-between;gap:24px 32px;flex-wrap:wrap;padding:16px 20px;border:1px solid #e5e7eb;border-left:5px solid #9ca3af;border-radius:12px;margin-bottom:4px;background:#fff}',
      '.psStatusMain{display:flex;align-items:center;gap:13px;min-width:0}',
      '.psStatusLabel{font-size:10px;font-weight:800;color:#8b95a1;text-transform:uppercase;letter-spacing:.7px}',
      '.psStatusValue{font-size:25px;font-weight:800;line-height:1.15;margin-top:3px;white-space:nowrap}',
      '.psStatusMeta{display:flex;gap:14px 34px;flex-wrap:wrap}',
      '.psMeta .k{font-size:10px;font-weight:800;color:#8b95a1;text-transform:uppercase;letter-spacing:.6px}',
      '.psMeta .v{font-size:14.5px;font-weight:700;color:#1f2937;margin-top:3px;white-space:nowrap}',
      '.psDot{flex:0 0 auto;width:13px;height:13px;border-radius:50%;background:#9ca3af}',
      '.psStatus.good{border-left-color:#16a34a}.psStatus.good .psDot{background:#16a34a;box-shadow:0 0 0 4px rgba(22,163,74,.16);animation:psPulse 2.4s ease-in-out infinite}',
      '.psStatus.warn{border-left-color:#d97706}.psStatus.warn .psDot{background:#d97706;box-shadow:0 0 0 4px rgba(217,119,6,.16)}',
      '.psStatus.danger{border-left-color:#dc2626}.psStatus.danger .psDot{background:#dc2626;box-shadow:0 0 0 4px rgba(220,38,38,.16);animation:psPulse 1.3s ease-in-out infinite}',
      '.psStatus.blue{border-left-color:#2563eb}.psStatus.blue .psDot{background:#2563eb;box-shadow:0 0 0 4px rgba(37,99,235,.16)}',
      '.psStatus.good .psStatusValue{color:#15803d}.psStatus.warn .psStatusValue{color:#b45309}',
      '.psStatus.danger .psStatusValue{color:#b91c1c}.psStatus.blue .psStatusValue{color:#1d4ed8}',
      '@keyframes psPulse{0%,100%{opacity:1}50%{opacity:.35}}',

      /* tabs */
      '.psTabs{display:flex;gap:2px;flex-wrap:wrap;border-bottom:1px solid #e5e7eb;margin:22px 0 18px}',
      '#psDash .psBody button.psTab{background:transparent;border:none;border-bottom:2px solid transparent;border-radius:8px 8px 0 0;padding:10px 15px;margin-bottom:-1px;font-size:13px;font-weight:700;color:#6b7280;display:inline-flex;align-items:center;gap:8px}',
      '#psDash .psBody button.psTab:hover{color:#111827;background:#f6f8fa;border-color:transparent}',
      '#psDash .psBody button.psTab.isActive{color:#232f3e;background:#fff;border-bottom-color:#232f3e}',
      '.psBadge{background:#e8ebef;color:#4b5563;border-radius:10px;padding:1px 8px;font-size:11px;font-weight:800;line-height:1.6}',
      '.psTab.isActive .psBadge{background:#232f3e;color:#fff}',
      '.psPanel[hidden]{display:none}',
      '.psPanel>.psTitle:first-child{margin-top:0}',

      /* cards */
      '.psGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}',
      '.psTileLegend{display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap;margin:0 2px 11px;color:#6b7280;font-size:11px;font-weight:700}',
      '.psTileLegend span{display:inline-flex;align-items:center;gap:6px}',
      '.psTileLegend i{display:inline-block;width:9px;height:9px;border-radius:50%}',
      '.psLegendProductivity{background:#60a5fa}.psLegendTiming{background:#a78bfa}.psLegendMix{background:#34d399}',
      '.psCard{border:1px solid #e5e7eb;border-radius:11px;padding:13px 15px;background:#fff;min-width:0}',
      '.psCard.psGroupProductivity{background:#eff6ff;border-color:#bfdbfe;box-shadow:inset 0 3px 0 #60a5fa}',
      '.psCard.psGroupTiming{background:#f5f3ff;border-color:#ddd6fe;box-shadow:inset 0 3px 0 #a78bfa}',
      '.psCard.psGroupMix{background:#ecfdf5;border-color:#a7f3d0;box-shadow:inset 0 3px 0 #34d399}',
      '.psCard .label{color:#8b95a1;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.6px}',
      '.psCard .value{margin-top:8px;font-size:22px;font-weight:800;color:#111827;line-height:1.15;overflow-wrap:anywhere}',
      '.psCard .hint{margin-top:6px;color:#6b7280;font-size:11.5px;line-height:1.4}',
      '.good{background:#f0fdf4!important;border-color:#bbf7d0!important}',
      '.warn{background:#fffbeb!important;border-color:#fde68a!important}',
      '.danger{background:#fef2f2!important;border-color:#fecaca!important}',
      '.blue{background:#eff6ff!important;border-color:#bfdbfe!important}',
      '.psStatus.good,.psStatus.warn,.psStatus.danger,.psStatus.blue{background:#fff!important}',
      'tr.good td,tr.warn td,tr.danger td,tr.blue td{color:#111827}',

      '.psTitle{margin:26px 0 11px;font-size:12px;font-weight:800;color:#6b7280;text-transform:uppercase;letter-spacing:.8px}',

      /* tables */
      '.psTable{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;background:#fff}',
      '.psTable th{text-align:left;background:#f6f8fa;padding:10px 14px;border-bottom:1px solid #e5e7eb;font-size:10.5px;font-weight:800;color:#6b7280;text-transform:uppercase;letter-spacing:.5px;white-space:nowrap}',
      '.psTable td{padding:10px 14px;border-bottom:1px solid #f1f3f5;font-size:12.5px;color:#1f2937}',
      '.psTable tbody tr:last-child td{border-bottom:none}',
      '.psTable tbody tr:hover td{background:rgba(37,99,235,.045)}',
      '.psSmall{font-size:12px;color:#6b7280}',
      '.psFoot{margin-top:18px;padding-top:13px;border-top:1px solid #eef1f4}',
      '.psBreakGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,540px),1fr));gap:14px;align-items:start}',
      '.psBreak{min-width:0;max-width:100%;overflow-x:auto;border-radius:10px}',
      '.psBreak .psTable{min-width:520px}',
      '.psSettings{display:none;margin-top:14px;padding:14px;border:1px solid #e5e7eb;border-radius:10px;background:#fff}',
      '.psRosterSummary{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}',
      '.psRosterChip{padding:5px 9px;border:1px solid #d1fae5;border-radius:14px;background:#ecfdf5;color:#047857;font-size:11px;font-weight:800}',
      '.psRosterGroup{margin-top:14px;border:1px solid #e5e7eb;border-radius:11px;overflow-x:auto}',
      '.psRosterGroupHead{display:flex;justify-content:space-between;gap:12px;padding:10px 13px;background:#f6f8fa;color:#374151;font-size:12px;font-weight:800}',
      '.psRosterGroup .psTable{min-width:1380px;border:0;border-radius:0}',
      '.psLinkBtn{padding:0!important;border:0!important;background:transparent!important;color:#1769aa!important;font-weight:800!important;text-decoration:underline;cursor:pointer}',
      '.psAllActivity{max-height:650px;overflow:auto;border:1px solid #e5e7eb;border-radius:10px;background:#fff}',
      '.psAllActivity .psTable{min-width:1000px;border:0;border-radius:0}',
      '.psAllActivity .psTable thead th{position:sticky;top:0;z-index:2;background:#f4f6f8}',
      '.psRosterUnknown{color:#9ca3af;font-style:italic}',

      /* charts */
      '.psChart{display:flex;gap:10px;align-items:flex-end;height:158px;border:1px solid #e5e7eb;border-radius:10px;padding:30px 16px 28px;background:#fff}',
      '.bar{flex:1 1 0;max-width:74px;min-width:22px;background:linear-gradient(180deg,#60a5fa,#3b82f6);border-radius:5px 5px 0 0;position:relative}',
      '.bar.isEmpty{background:#e5e7eb}',
      '.bar.isMET{background:linear-gradient(180deg,#a78bfa,#7c3aed)}',
      '.bar.isFuture{background:transparent;border:1px dashed #d1d5db;border-bottom:0}',
      'tr.isFuture td{color:#9ca3af}',
      'tr.psCounted td:first-child{font-weight:800;color:#047857}',
      '.psCheckLine{margin:0 0 12px;font-size:12px;font-weight:700}',
      '.psCheckLine.ok{color:#047857}.psCheckLine.off{color:#b45309}',
      '.bar span{position:absolute;bottom:-21px;left:50%;transform:translateX(-50%);font-size:11px;font-weight:700;color:#6b7280}',
      '.bar b{position:absolute;top:-20px;left:50%;transform:translateX(-50%);font-size:11px;font-weight:800;color:#111827}',
      '.psShiftLegend{display:flex;gap:8px 16px;align-items:center;flex-wrap:wrap;margin:-3px 0 10px;color:#6b7280;font-size:11.5px}',
      '.psShiftLegend b{color:#374151}',
      '.psMETTag{display:inline-block;margin-left:5px;padding:1px 5px;border-radius:8px;background:#ede9fe;color:#6d28d9;font-size:9px;font-weight:800;vertical-align:1px}',
      '.heat{display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:8px}',
      '.heatCell{border-radius:10px;padding:10px 6px;text-align:center;font-size:11px;line-height:1.55;border:1px solid #e5e7eb;color:#1f2937}',
      '.heatCell b{font-size:12px;font-weight:800}',
      '.heatTool{display:block;margin-top:4px;padding-top:4px;border-top:1px solid rgba(107,114,128,.22);font-size:10px;font-weight:700;overflow-wrap:anywhere}',
      '.heat0{background:#f6f8fa}.heat1{background:#eff6ff}.heat2{background:#dbeafe}.heat3{background:#bfdbfe}.heat4{background:#93c5fd}',
      '.heat5{background:#3b82f6;color:#fff;border-color:#3b82f6}',

      '@media(max-width:900px){',
      '.psBody{padding:16px}.psGrid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}',
      '.psRowLabel{flex:0 0 100%}.psStatusValue{font-size:21px}.psStatusMeta{gap:12px 22px}}',
      '@media(prefers-reduced-motion:reduce){#psDash *,#psDash .psDot{transition:none!important;animation:none!important}}'
    ].join('');
    document.head.appendChild(s);
  }

  // ---------------------------------------------------------------- shell

  function shell() {
    var d = document.getElementById('psDash');
    if (d) return d;

    d = document.createElement('div');
    d.id = 'psDash';
    d.innerHTML = '<div id="psHead"><div><h2>PS Rates</h2>'
      + '<div class="psWho" id="psWho"></div>'
      + '<div class="psSub" id="psMode"></div></div>'
      + '<div class="psFlex"><button type="button" id="psNativeBtn" aria-pressed="false" title="Show or hide the LMS title box and summary table the dashboard absorbed">Show LMS tables</button>'
      + '<button id="psRefresh">Refresh</button><button id="psSettingsBtn">Settings</button></div></div>'
      + '<div class="psBody"></div>';

    // Go above the LMS title box and summary table so the dashboard is the
    // top of the report. Never reach past <body> into <html>.
    var table = findTable();
    var top = absorbedBlocks()[0];
    var topIsAbove = top && top.parentElement && (!table || (top.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING));
    var anchor = table && table.parentElement && table.parentElement !== document.body ? table.parentElement : null;
    if (topIsAbove) top.parentElement.insertBefore(d, top);
    else if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(d, anchor);
    else if (table && table.parentElement) table.parentElement.insertBefore(d, table);
    else document.body.insertBefore(d, document.body.firstChild);

    d.querySelector('#psNativeBtn').onclick = function () {
      settings.showNative = !settings.showNative;
      saveSettings();
      absorbNative();
    };
    d.querySelector('#psRefresh').onclick = function () { render(); };
    d.querySelector('#psSettingsBtn').onclick = function () {
      var controlsBox = d.querySelector('.psControls');
      var p = d.querySelector('.psSettings');
      if (!p) return;
      if (controlsBox && controlsBox.classList.contains('isCollapsed')) {
        controlsBox.classList.remove('isCollapsed');
        settings.controlsCollapsed = false;
        var toggle = controlsBox.querySelector('#psControlsToggle');
        if (toggle) { toggle.setAttribute('aria-expanded', 'true'); toggle.innerHTML = 'Hide controls &#9650;'; }
        p.style.display = 'block';
        saveSettings();
      } else {
        p.style.display = p.style.display === 'block' ? 'none' : 'block';
      }
    };
    return d;
  }

  // Tab bar plus panels. activeTab lives at module scope so a live refresh
  // does not bounce you back to the first tab mid-read.
  function tabs(defs) {
    var ids = defs.map(function (d) { return d.id; });
    if (ids.indexOf(activeTab) < 0) activeTab = ids[0];

    var bar = '<div class="psTabs" role="tablist">' + defs.map(function (d) {
      var on = d.id === activeTab;
      return '<button type="button" class="psTab' + (on ? ' isActive' : '') + '" data-tab="' + html(d.id) + '"'
        + ' role="tab" aria-selected="' + on + '">' + html(d.label)
        + (d.badge !== undefined && d.badge !== null && d.badge !== '' ? '<span class="psBadge">' + html(d.badge) + '</span>' : '')
        + '</button>';
    }).join('') + '</div>';

    var panels = defs.map(function (d) {
      return '<div class="psPanel" data-panel="' + html(d.id) + '"' + (d.id === activeTab ? '' : ' hidden') + '>' + d.body + '</div>';
    }).join('');

    return bar + panels;
  }

  function metaItem(k, v) {
    return '<div class="psMeta"><div class="k">' + html(k) + '</div><div class="v">' + html(v) + '</div></div>';
  }

  function statusStrip(label, value, cls, meta) {
    return '<div class="psStatus ' + cls + '">'
      + '<div class="psStatusMain"><span class="psDot" aria-hidden="true"></span>'
      + '<div><div class="psStatusLabel">' + html(label) + '</div>'
      + '<div class="psStatusValue">' + html(value) + '</div></div></div>'
      + '<div class="psStatusMeta">' + meta.join('') + '</div></div>';
  }

  function card(label, value, hint, cls) {
    return '<div class="psCard ' + (cls || '') + '"><div class="label">' + html(label) + '</div>'
      + '<div class="value">' + html(value) + '</div><div class="hint">' + html(hint) + '</div></div>';
  }

  function statusClass(status) {
    if (status.indexOf('RISK') >= 0) return 'danger';
    if (status.indexOf('ENDED') >= 0) return 'blue';
    if (status.indexOf('WATCH') >= 0 || status === 'IDLE') return 'warn';
    return 'good';
  }

  // ---------------------------------------------------------------- controls

  // "Nights Sat 10/10 19:00 to Sun 10/11 05:30 + MET to 06:30"
  function shiftLine(win) {
    return win.label + ' ' + dayLabel(win.start) + ' ' + hm(win.start) + ' to '
      + dayLabel(win.baseEnd) + ' ' + hm(win.baseEnd) + (win.met ? ' + MET to ' + hm(win.metEnd) : '');
  }

  function breaksText() {
    return breakWindows().map(function (b) { return hm(b.start) + '-' + hm(b.end); }).join(' and ');
  }

  function controls() {
    var win = shiftWindow();
    var brk = (settings.breaks && settings.breaks[win.type]) || shiftDefs()[win.type].breaks;
    var winNote = shiftLine(win) + '. Rates count shift minutes that have happened so far, breaks removed.'
      + (win.met ? ' MET is the one hour ' + hm(win.baseEnd) + '-' + hm(win.metEnd) + '.' : ' MET is off.');

    var collapsed = !!settings.controlsCollapsed;
    var controlsSummary = win.label + ' ' + hm(win.start) + '-' + hm(win.baseEnd) + ' | MET ' + (win.met ? 'on' : 'off');
    var lookupMode = settings.associateLookupMode || 'auto';
    var lookupPlaceholder = lookupMode === 'login' ? 'Login, e.g. bejarapj'
      : lookupMode === 'id' ? 'Badge or employee ID' : 'Login, badge, or employee ID';
    var rosterCount = associateHistory.filter(function (a) { return a.isPS; }).length;

    return '<div class="psControls' + (collapsed ? ' isCollapsed' : '') + '">'
      + '<div class="psControlsHead"><div class="psControlsHeading"><span class="psControlsTitle">Dashboard controls</span>'
      + '<span class="psControlsSummary">' + html(controlsSummary) + '</span></div>'
      + '<button type="button" id="psControlsToggle" class="psCollapseBtn" aria-controls="psControlsContent" aria-expanded="' + (!collapsed) + '">'
      + (collapsed ? 'Show controls &#9660;' : 'Hide controls &#9650;') + '</button></div>'
      + '<div class="psControlsContent" id="psControlsContent">'

      // Row 1: which shift. Nights 19:00-05:30, Days 07:00-17:30, MET +1 hour.
      + '<div class="psRow">'
      + '<span class="psRowLabel">Shift</span>'
      + '<div class="psSeg" role="group" aria-label="Shift">'
      + '<button type="button" data-shift="nights" aria-pressed="' + (win.type === 'nights') + '" title="19:00-05:30">Nights</button>'
      + '<button type="button" data-shift="days" aria-pressed="' + (win.type === 'days') + '" title="07:00-17:30">Days</button>'
      + '</div>'
      + '<span class="psGoalNote" title="IB or OB is detected from the tools on each row">Goals: '
      + Object.keys(pathDefs()).map(function (p) {
        return html(pathDefs()[p].label) + ' ' + html(goalFor(p)) + '/hr = ' + shiftTarget(p, win);
      }).join(' &middot; ')
      + ' &middot; type detected from tools</span>'
      + '<button type="button" id="psMETToggle" class="psMETToggle" aria-pressed="' + !!settings.metEnabled + '" title="Add the one MET hour after the base shift end"><span class="psMETDot"></span>MET ' + (settings.metEnabled ? 'ON' : 'OFF') + '</button>'
      + '<label>Break 1 <input id="psB1Start" type="text" value="' + html(brk.b1s) + '"><span class="psDash">-</span><input id="psB1End" type="text" value="' + html(brk.b1e) + '"></label>'
      + '<label>Break 2 <input id="psB2Start" type="text" value="' + html(brk.b2s) + '"><span class="psDash">-</span><input id="psB2End" type="text" value="' + html(brk.b2e) + '"></label>'
      + '</div>'

      // Row 2: alert thresholds
      + '<div class="psRow">'
      + '<span class="psRowLabel">Alerts</span>'
      + '<label>Gap <input id="psGap" type="number" min="1" value="' + html(settings.minGap) + '"><span class="psUnit">min</span></label>'
      + '<label>Warn <input id="psWarn" type="number" min="1" value="' + html(settings.warnGap) + '"><span class="psUnit">min</span></label>'
      + '<label>Danger <input id="psDanger" type="number" min="1" value="' + html(settings.dangerGap) + '"><span class="psUnit">min</span></label>'
      + '<label>Refresh <input id="psLiveSeconds" type="number" min="5" value="' + html(settings.liveSeconds) + '"><span class="psUnit">sec</span></label>'
      + '<label class="psCheck"><input id="psLive" type="checkbox" ' + (settings.live ? 'checked' : '') + '> Live</label>'
      + '</div>'

      // Row 3: navigation and actions
      + '<div class="psRow">'
      + '<span class="psRowLabel">Go to</span>'
      + '<div class="psBtnGroup">'
      + '<button type="button" id="psPrevShift" title="Same shift, one day earlier">&#9664; Prev ' + html(win.label.toLowerCase().replace(/s$/, '')) + '</button>'
      + '<button type="button" id="psNextShift" title="Same shift, one day later">Next ' + html(win.label.toLowerCase().replace(/s$/, '')) + ' &#9654;</button>'
      + '<button type="button" id="psCurrentShift" title="Jump to the shift running right now">Current shift</button>'
      + '</div>'
      + '<div class="psSearchWrap">'
      + '<select id="psAssociateMode" aria-label="Associate lookup type">'
      + '<option value="auto"' + (lookupMode === 'auto' ? ' selected' : '') + '>Auto detect</option>'
      + '<option value="login"' + (lookupMode === 'login' ? ' selected' : '') + '>Login</option>'
      + '<option value="id"' + (lookupMode === 'id' ? ' selected' : '') + '>Badge / ID</option></select>'
      + '<input id="psAssociateSearch" type="text" list="psAssociateSuggestions" autocomplete="off" aria-label="Associate login, badge, or employee ID" placeholder="' + html(lookupPlaceholder) + '">'
      + '<datalist id="psAssociateSuggestions">'
      + associateHistory.filter(function (a) { return a.login; }).map(function (a) {
        var detail = (a.badge ? 'Badge ' + a.badge : '') + (a.badge && a.employeeId ? ' | ' : '') + (a.employeeId ? 'Empl ID ' + a.employeeId : '');
        return '<option value="' + html(a.login) + '" label="' + html(detail) + '"></option>';
      }).join('') + '</datalist>'
      + '<button type="button" id="psAssociateGo">Look up</button>'
      + '<select id="psAssociateHistory"><option value="">Recent associates</option>'
      + associateHistory.filter(function (a) { return a.employeeId; }).slice(0, 15).map(function (a) {
        var name = a.login || 'Unknown login';
        var ids = (a.badge ? 'Badge ' + a.badge + ' | ' : '') + 'Empl ID ' + a.employeeId;
        return '<option value="' + html(a.employeeId) + '">' + html(name + ' (' + ids + ')') + '</option>';
      }).join('')
      + '</select></div>'
      + '<div class="psSpacer"></div>'
      + '<button type="button" id="psSave" class="psPrimary">Save settings</button>'
      + (isTimeDetailsPage() ? '' : '<button type="button" id="psCollectAll" title="Re-read every LMS entry for this shift">Reload all entries</button>')
      + '</div>'

      + '<div class="psWinNote">' + html(winNote) + '</div>'

      + '<div class="psSettings"><div class="psTitle" style="margin-top:0">Rate tools</div>'
      + '<div class="psSmall">Which LMS tools / job actions are IB PS work and which are OB PS work. One per line; matched anywhere in Tool, Job action, Unit type or Size, ignoring case and spaces. OB is checked first. Rows matching neither do not feed the rate. The LMS summary tab shows how each row was classed.</div>'
      + '<div class="psFlex psFlexTop" style="margin-top:10px">'
      + Object.keys(pathDefs()).map(function (p) {
        var t = settings.pathTerms[p];
        return '<label class="psTextareaLabel">' + html(pathDefs()[p].label) + ' tools<textarea id="psInc_' + p + '">' + html(t.include.join(NL)) + '</textarea></label>'
          + '<label class="psTextareaLabel">Never ' + html(pathDefs()[p].label) + '<textarea id="psExc_' + p + '">' + html(t.exclude.join(NL)) + '</textarea></label>';
      }).join('')
      + '</div>'
      + '<div class="psTitle">Rate goals</div>'
      + '<div class="psSmall">Units per hour x productive hours = the shift target (110 x 9 = 990, 70 x 9 = 630). MET adds one hour. Each IB unit earns 1/110 h and each OB unit 1/70 h; % to goal is hours earned against hours expected so far, so mixed IB/OB work counts at each rate.</div>'
      + '<div class="psFlex" style="margin-top:10px">'
      + Object.keys(pathDefs()).map(function (p) {
        return '<label>' + html(pathDefs()[p].label) + ' goal <input id="psGoal_' + p + '" type="number" min="1" value="' + html(goalFor(p)) + '"><span class="psUnit">units/hr</span></label>';
      }).join('')
      + '<label>Productive hours <input id="psProdHours" type="number" min="1" step="0.5" value="' + html(Number(settings.productiveHours) || 9) + '"><span class="psUnit">per shift</span></label>'
      + '</div>'
      + '<div class="psTitle">PS roster import</div>'
      + '<div class="psSmall">Paste a Badge or Empl ID with each login, such as <b>10000001 (sampleaa)</b> or <b>100000002 (samplebb)</b>. Nine-digit Empl IDs open directly; Badges resolve through Employee Search.</div>'
      + '<textarea id="psRosterInput" placeholder="10000003 (samplecc), 10000004 (sampledd), ..."></textarea>'
      + '<div class="psRosterImportActions"><button type="button" id="psRosterImport" class="psPrimary">Add / merge PS list</button>'
      + '<span class="psSmall">' + html(rosterImportStatus || (rosterCount + ' PS in roster')) + '</span></div>'
      + '</div></div></div>';
  }

  function val(id, fallback) {
    var el = document.getElementById(id);
    return el ? norm(el.value) || fallback : fallback;
  }

  function bindControls() {
    var rosterInput = document.getElementById('psRosterInput');
    var rosterImport = document.getElementById('psRosterImport');
    if (rosterInput) rosterInput.oninput = function () { this.setCustomValidity(''); };
    if (rosterImport) {
      rosterImport.onclick = function () {
        var result = importPSRoster(rosterInput ? rosterInput.value : '');
        if (!result.added) {
          if (rosterInput) {
            rosterInput.setCustomValidity('Use Badge (login), for example: 10000001 (sampleaa)');
            rosterInput.reportValidity();
          }
          return;
        }
        rosterImportStatus = 'Merged ' + result.added + ' entries. ' + result.total + ' PS in roster.';
        activeTab = 'roster';
        render();
      };
    }

    var controlsToggle = document.getElementById('psControlsToggle');
    if (controlsToggle) {
      controlsToggle.onclick = function () {
        var box = this.closest('.psControls');
        if (!box) return;
        settings.controlsCollapsed = !box.classList.contains('isCollapsed');
        box.classList.toggle('isCollapsed', settings.controlsCollapsed);
        this.setAttribute('aria-expanded', String(!settings.controlsCollapsed));
        this.innerHTML = settings.controlsCollapsed ? 'Show controls &#9660;' : 'Hide controls &#9650;';
        saveSettings();
      };
    }

    var metToggle = document.getElementById('psMETToggle');
    if (metToggle) {
      metToggle.onclick = function () {
        settings.metEnabled = !settings.metEnabled;
        saveSettings();
        // Reload LMS with or without the MET hour on the same shift.
        var win = shiftWindow();
        gotoShift(buildShiftWindow(win.type, win.start));
      };
    }

    Array.from(document.querySelectorAll('#psDash [data-shift]')).forEach(function (btn) {
      btn.onclick = function () { switchShiftType(btn.getAttribute('data-shift')); };
    });


    var associateMode = document.getElementById('psAssociateMode');
    var associateInput = document.getElementById('psAssociateSearch');
    var go = document.getElementById('psAssociateGo');
    var associateAutoOpenTimer = null;

    function scheduleAssociateOpen(force) {
      if (!associateInput) return;
      if (associateAutoOpenTimer) clearTimeout(associateAutoOpenTimer);
      associateAutoOpenTimer = setTimeout(function () {
        associateAutoOpenTimer = null;
        var entered = norm(associateInput.value);
        if (!entered) return;
        // A paste/change is an explicit completed value. While typing, only
        // auto-open an exact associate already present in the directory.
        if (force || findStoredAssociate(entered)) openAssociate();
      }, 40);
    }

    async function openAssociate() {
      var v = val('psAssociateSearch', '');
      if (!associateInput || !v) return;
      var mode = associateMode ? associateMode.value : 'auto';
      if (mode === 'auto') mode = /^\d+$/.test(v) ? 'id' : 'login';
      var storedAssociate = findStoredAssociate(v);

      associateInput.setCustomValidity('');
      if (mode === 'id' && !/^\d+$/.test(v)) {
        associateInput.setCustomValidity('Badge / employee ID must contain numbers only.');
        associateInput.reportValidity();
        return;
      }
      if (mode === 'login' && !/^[a-z0-9._-]+$/i.test(v)) {
        associateInput.setCustomValidity('Enter a login such as bejarapj.');
        associateInput.reportValidity();
        return;
      }

      if (storedAssociate && storedAssociate.employeeId) {
        touchStoredAssociate(storedAssociate.employeeId);
        location.href = employeeUrl(storedAssociate.employeeId);
      } else if (mode === 'id') {
        if (v.length >= 9) {
          saveAssociateHistory({ employeeId: v, lastSeen: Date.now() });
          location.href = employeeUrl(v);
        } else {
          // Eight-digit values are normally Badges, not LMS employee IDs.
          // Resolve them through Employee Search before building the URL.
          await runEmployeeSearch(v, associateInput);
        }
      } else {
        // Use LMS's real Employee Search autocomplete. The resulting profile
        // visit merges the returned Badge and Empl ID with this saved login.
        await runEmployeeSearch(v, associateInput);
      }
    }

    if (associateMode) {
      associateMode.onchange = function () {
        settings.associateLookupMode = this.value;
        saveSettings();
        if (!associateInput) return;
        associateInput.setCustomValidity('');
        associateInput.placeholder = this.value === 'login' ? 'Login, e.g. bejarapj'
          : this.value === 'id' ? 'Badge or employee ID' : 'Login, badge, or employee ID';
        associateInput.focus();
      };
    }
    if (associateInput) {
      associateInput.oninput = function () {
        this.setCustomValidity('');
        scheduleAssociateOpen(false);
      };
      associateInput.onpaste = function () {
        setTimeout(function () { scheduleAssociateOpen(true); }, 0);
      };
      associateInput.onchange = function () { scheduleAssociateOpen(true); };
      associateInput.onkeydown = function (event) {
        if (event.key === 'Enter') { event.preventDefault(); openAssociate(); }
      };
    }
    if (go) go.onclick = openAssociate;

    var hist = document.getElementById('psAssociateHistory');
    if (hist) hist.onchange = function () {
      if (!this.value) return;
      touchStoredAssociate(this.value);
      location.href = employeeUrl(this.value);
    };

    var collect = document.getElementById('psCollectAll');
    if (collect) collect.onclick = function () { autoCollectAttempted = true; loadWholeShift(); };

    Array.from(document.querySelectorAll('#psDash .psTab')).forEach(function (btn) {
      btn.onclick = function () {
        activeTab = btn.getAttribute('data-tab');
        // Swap panels in place. A full re-render here would lose scroll position.
        Array.from(document.querySelectorAll('#psDash .psTab')).forEach(function (b) {
          var on = b.getAttribute('data-tab') === activeTab;
          b.classList.toggle('isActive', on);
          b.setAttribute('aria-selected', String(on));
        });
        Array.from(document.querySelectorAll('#psDash .psPanel')).forEach(function (pnl) {
          if (pnl.getAttribute('data-panel') === activeTab) pnl.removeAttribute('hidden');
          else pnl.setAttribute('hidden', '');
        });
      };
    });

    Array.from(document.querySelectorAll('#psDash [data-roster-open]')).forEach(function (btn) {
      btn.onclick = function () {
        var value = btn.getAttribute('data-roster-open');
        var associate = touchStoredAssociate(value) || findStoredAssociate(value);
        if (associate && associate.employeeId) location.href = employeeUrl(associate.employeeId);
        else if (/^\d{9,}$/.test(value)) location.href = employeeUrl(value);
        else if (/^\d+$/.test(value)) runEmployeeSearch(value, document.getElementById('psAssociateSearch'));
        else runEmployeeSearch(value, document.getElementById('psAssociateSearch'));
      };
    });
    Array.from(document.querySelectorAll('#psDash [data-roster-remove]')).forEach(function (btn) {
      btn.onclick = function () {
        removeFromPSRoster(btn.getAttribute('data-roster-remove'));
        rosterImportStatus = 'Removed from PS roster. Associate history was kept.';
        render();
      };
    });

    var prev = document.getElementById('psPrevShift');
    if (prev) prev.onclick = function () { shiftNav(-1); };
    var next = document.getElementById('psNextShift');
    if (next) next.onclick = function () { shiftNav(1); };
    var current = document.getElementById('psCurrentShift');
    if (current) current.onclick = function () {
      var windowNow = currentShiftWindow(new Date());
      operationalShiftKey = windowNow.key;
      gotoShift(windowNow);
    };

    var save = document.getElementById('psSave');
    if (!save) return;
    save.onclick = function () {
      settings.minGap = Number(val('psGap', 10)) || 10;
      settings.warnGap = Number(val('psWarn', 15)) || 15;
      settings.dangerGap = Number(val('psDanger', 30)) || 30;
      settings.liveSeconds = Math.max(5, Number(val('psLiveSeconds', 30)) || 30);
      // Breaks are saved against the shift on screen; the other shift keeps its own.
      var type = shiftWindow().type;
      var brk = settings.breaks[type] || shiftDefs()[type].breaks;
      settings.breaks[type] = {
        b1s: val('psB1Start', brk.b1s), b1e: val('psB1End', brk.b1e),
        b2s: val('psB2Start', brk.b2s), b2e: val('psB2End', brk.b2e)
      };
      var live = document.getElementById('psLive');
      settings.live = live ? live.checked : true;
      Object.keys(pathDefs()).forEach(function (p) {
        var inc = document.getElementById('psInc_' + p);
        var exc = document.getElementById('psExc_' + p);
        if (inc) settings.pathTerms[p].include = inc.value.split(NL).map(norm).filter(Boolean);
        if (exc) settings.pathTerms[p].exclude = exc.value.split(NL).map(norm).filter(Boolean);
        var g = Number(val('psGoal_' + p, goalFor(p)));
        if (g > 0) settings.goals[p] = g;
      });
      var ph = Number(val('psProdHours', settings.productiveHours));
      if (ph > 0) settings.productiveHours = ph;
      saveSettings();
      render();
    };
  }

  // ---------------------------------------------------------------- widgets

  function rosterPanel() {
    var roster = associateHistory.filter(function (a) { return a.isPS; });
    if (!roster.length) {
      return '<div class="psCard blue"><div class="label">PS roster</div><div class="value" style="font-size:16px">No PS added yet</div>'
        + '<div class="hint">Open Settings and paste a Badge (login) list under PS roster import.</div></div>';
    }

    var rosterWindow = shiftWindow();
    var windowKey = productivityWindowKey(rosterWindow);

    // IB and OB goals differ by ~7x, so rank on % to goal. Each saved rate is
    // already in that person's main type's units (see saveProductivitySnapshot).
    function keyOf(a) { return associateKey({ employeeId: a.employeeId, login: a.login }); }
    function pathOf(a) { return pathFor(keyOf(a)); }
    function pctOf(a) { var p = goalPct(a.productivityRate, pathOf(a)); return p === null ? -1 : p; }
    function byGoal(a, b) {
      return pctOf(b) - pctOf(a)
        || b.productivityRate - a.productivityRate
        || (a.login || '').localeCompare(b.login || '');
    }

    var checked = roster.filter(function (a) { return a.productivityWindow === windowKey; }).sort(byGoal);
    var ranks = {};
    checked.forEach(function (a, index) {
      ranks[a.employeeId || a.badge || a.login] = index + 1;
    });

    var areaCounts = {};
    roster.forEach(function (a) {
      var area = a.lastArea || 'Not checked yet';
      areaCounts[area] = (areaCounts[area] || 0) + 1;
    });
    var summary = '<div class="psRosterSummary">'
      + '<span class="psRosterChip">Productivity window: ' + html(time(rosterWindow.start).slice(0, 5) + '-' + time(rosterWindow.end).slice(0, 5)) + '</span>'
      + '<span class="psRosterChip">Ranked: ' + checked.length + ' of ' + roster.length + '</span>'
      + Object.keys(areaCounts).sort().map(function (area) {
        return '<span class="psRosterChip">' + html(area) + ': ' + areaCounts[area] + '</span>';
      }).join('') + '</div>';

    var byShift = {};
    roster.forEach(function (a) {
      var shift = a.shift || 'Shift not checked yet';
      if (!byShift[shift]) byShift[shift] = [];
      byShift[shift].push(a);
    });

    var groups = Object.keys(byShift).sort(function (a, b) {
      if (a.indexOf('not checked') >= 0) return 1;
      if (b.indexOf('not checked') >= 0) return -1;
      return a.localeCompare(b);
    }).map(function (shift) {
      var members = byShift[shift].sort(function (a, b) {
        var aChecked = a.productivityWindow === windowKey;
        var bChecked = b.productivityWindow === windowKey;
        if (aChecked !== bChecked) return aChecked ? -1 : 1;
        return byGoal(a, b);
      });
      return '<section class="psRosterGroup"><div class="psRosterGroupHead"><span>' + html(shift) + '</span><span>' + members.length + ' PS</span></div>'
        + '<table class="psTable"><thead><tr><th>Rank</th><th>Login</th><th>Badge</th><th>Empl ID</th><th>PS type</th><th>Units</th><th title="In the main PS type&#039;s units">Units/hr</th><th>% to goal</th><th>Scans</th><th>Last area / action</th><th>Tool</th><th>Last activity</th><th>Site</th><th>Actions</th></tr></thead><tbody>'
        + members.map(function (a) {
          var key = a.employeeId || a.badge || a.login;
          var openValue = a.employeeId || a.login || a.badge;
          var isCurrent = a.productivityWindow === windowKey;
          var path = pathOf(a);
          var p = isCurrent ? goalPct(a.productivityRate, path) : null;
          return '<tr><td>' + html(isCurrent ? '#' + ranks[key] : '--') + '</td><td><button type="button" class="psLinkBtn" data-roster-open="' + html(openValue) + '">' + html(a.login || 'Unknown') + '</button></td><td>' + html(a.badge || '--') + '</td><td>' + html(a.employeeId || '--') + '</td>'
            + '<td>' + html(isCurrent ? (settings.associateMix[keyOf(a)] || pathDefs()[path].label) : '--') + '</td>'
            + '<td>' + html(isCurrent ? a.productivityQty : 'Not checked') + '</td><td>' + html(isCurrent ? rate(a.productivityRate) : '--') + '</td>'
            + '<td class="' + goalClass(p) + '">' + html(p === null ? '--' : pct(p)) + '</td><td>' + html(isCurrent ? a.productivityScans : '--') + '</td>'
            + '<td class="' + (a.lastArea ? '' : 'psRosterUnknown') + '">' + html(a.lastArea || 'Not checked yet') + '</td>'
            + '<td>' + html(a.lastTool || '--') + '</td><td>' + html(a.lastActivity ? dateTime(new Date(a.lastActivity)) : '--') + '</td>'
            + '<td>' + html(a.location || '--') + '</td><td><div class="psBtnGroup">'
            + '<button type="button" data-roster-open="' + html(openValue) + '">Open</button>'
            + '<button type="button" data-roster-remove="' + html(key) + '">Remove</button></div></td></tr>';
        }).join('') + '</tbody></table></section>';
    }).join('');

    return summary + groups;
  }

  function friendlyJobAction(action) {
    var label = norm(action).replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    label = label.replace(/\s+(App|Website|Service)$/i, '').trim();
    return label || 'Other';
  }

  function humanToolName(pair) {
    if (!pair) return '-';
    var action = norm(pair.action);
    var tool = norm(pair.tool);
    if (/sideline/i.test(action) || /audittoolwebsite/i.test(tool)) return 'Sideline';
    if (action) return friendlyJobAction(action);
    return tool || '-';
  }

  function toolPairLabel(pair) {
    if (!pair) return '-';
    var action = humanToolName(pair);
    var tool = norm(pair.tool);
    return tool ? action + ' — ' + tool : action;
  }

  function sortedToolPairs(hour) {
    return Object.keys((hour && hour.toolPairs) || {}).map(function (key) {
      return hour.toolPairs[key];
    }).sort(function (a, b) { return b.qty - a.qty; });
  }

  function sortedTools(hour) {
    return Object.keys((hour && hour.tools) || {}).sort(function (a, b) {
      return (hour.tools[b] || 0) - (hour.tools[a] || 0);
    });
  }

  function mainTool(hour) {
    var pair = sortedToolPairs(hour)[0];
    return pair ? humanToolName(pair) : (sortedTools(hour)[0] || '-');
  }

  function toolsUsed(hour) {
    var pairs = sortedToolPairs(hour);
    if (pairs.length) return pairs.map(function (pair) {
      return toolPairLabel(pair) + ' (' + pair.qty + ')';
    }).join(', ');
    var tools = sortedTools(hour);
    return tools.length ? tools.map(function (tool) {
      return tool + ' (' + hour.tools[tool] + ')';
    }).join(', ') : '-';
  }

  function bars(hours) {
    var entries = Object.entries(hours).sort(function (a, b) { return a[1].order - b[1].order; });
    if (!entries.length) return '<div class="psCard">No hourly data yet.</div>';
    var max = Math.max.apply(null, entries.map(function (e) { return e[1].qty; }).concat([1]));
    return '<div class="psChart">' + entries.map(function (e) {
      var height = Math.max(8, (e[1].qty / max) * 100);
      var cls = 'bar' + (e[1].isFuture ? ' isFuture' : e[1].qty ? '' : ' isEmpty') + (e[1].isMET && !e[1].isFuture ? ' isMET' : '');
      var tip = e[0] + (e[1].isMET ? ' MET' : '') + (e[1].isFuture ? ' | not reached yet' : ' | ' + toolsUsed(e[1]));
      return '<div class="' + cls + '" style="height:' + height + '%" title="' + html(tip) + '"><b>' + (e[1].isFuture ? '' : e[1].qty) + '</b><span>' + html(e[0]) + '</span></div>';
    }).join('') + '</div>';
  }

  function heat(hours) {
    var entries = Object.entries(hours).sort(function (a, b) { return a[1].order - b[1].order; });
    if (!entries.length) return '<div class="psCard">No heatmap data yet.</div>';
    var max = Math.max.apply(null, entries.map(function (e) { return e[1].qty; }).concat([1]));
    return '<div class="heat">' + entries.map(function (e) {
      var level = Math.min(5, Math.ceil((e[1].qty / max) * 5));
      if (e[1].isFuture) {
        return '<div class="heatCell heat0" style="color:#9ca3af"><b>' + html(e[0]) + '</b>' + (e[1].isMET ? '<span class="psMETTag">MET</span>' : '') + '<br>not reached</div>';
      }
      return '<div class="heatCell heat' + level + '"><b>' + html(e[0]) + '</b>' + (e[1].isMET ? '<span class="psMETTag">MET</span>' : '') + '<br>' + e[1].qty + ' qty<br>' + e[1].scans + ' scans<span class="heatTool">' + html(mainTool(e[1])) + '</span></div>';
    }).join('') + '</div>';
  }

  function hourlyTable(hours) {
    var entries = Object.entries(hours).sort(function (a, b) { return a[1].order - b[1].order; });
    return '<table class="psTable"><thead><tr><th>Hour</th><th>Units</th><th>Scans</th><th>Min counted</th><th title="In the main PS type&#039;s units">Units/hr</th><th>% to goal</th><th>Idle</th><th>Tools used (qty)</th></tr></thead><tbody>'
      + entries.map(function (e) {
        var h = e[0], v = e[1];
        // Same definition as the tiles: units earned in this hour, in the main
        // PS type's units, over minutes counted (elapsed, breaks out).
        var eqRate = v.counted > 0 ? v.earned * goalFor(activePath) / (v.counted / 60) : null;
        var p = eqRate === null ? null : goalPct(eqRate, activePath);
        var cls = v.isFuture || p === null ? 'isFuture' : goalClass(p);
        return '<tr class="' + cls + '"><td>' + html(h) + (v.isMET ? '<span class="psMETTag">MET</span>' : '') + '</td><td>' + (v.isFuture ? '--' : v.qty) + '</td><td>' + (v.isFuture ? '--' : v.scans) + '</td><td>'
          + Math.round(v.counted) + '</td><td>' + (eqRate === null ? '--' : rate(eqRate)) + '</td><td>' + (p === null ? '--' : pct(p)) + '</td><td>' + (v.isFuture ? '--' : minsText(v.idle)) + '</td><td>' + html(v.isFuture ? 'Not reached yet' : toolsUsed(v)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function breakdown(title, data) {
    var entries = Object.entries(data).sort(function (a, b) { return b[1].qty - a[1].qty; }).slice(0, 10);
    return '<div class="psBreak"><table class="psTable"><thead>'
      + '<tr><th colspan="6">' + html(title) + '</th></tr>'
      + '<tr><th>Name</th><th>Qty</th><th>Scans</th><th title="Qty / time between the first and last scan of this row">Span rate/hr</th><th>First</th><th>Last</th></tr></thead><tbody>'
      + entries.map(function (e) {
        var v = e[1];
        return '<tr><td>' + html(e[0]) + '</td><td>' + v.qty + '</td><td>' + v.scans + '</td><td>' + rate(v.rate) + '</td><td>' + time(v.first) + '</td><td>' + time(v.last) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function gapTable(g) {
    if (!g.length) return '<div class="psCard good">No idle gaps over ' + settings.minGap + ' minutes.</div>';
    return '<table class="psTable"><thead><tr><th>Gap</th><th>Level</th><th>From</th><th>To</th><th>Raw</th><th>Break credit</th></tr></thead><tbody>'
      + g.slice().sort(function (a, b) { return b.minutes - a.minutes; }).map(function (x) {
        var cls = x.minutes >= settings.dangerGap ? 'danger' : x.minutes >= settings.warnGap ? 'warn' : 'blue';
        var label = x.minutes >= settings.dangerGap ? 'Danger' : x.minutes >= settings.warnGap ? 'Warning' : 'Gap';
        var from = x.start.date || x.start;
        var to = x.end.date || x.end;
        return '<tr class="' + cls + '"><td>' + minsText(x.minutes) + '</td><td>' + label + '</td><td>' + dateTime(from) + '</td><td>' + dateTime(to) + '</td><td>' + minsText(x.rawMinutes) + '</td><td>' + minsText(x.breakOverlap) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function allActivity(rows) {
    var list = rows.slice().sort(function (a, b) { return b.date - a.date; });
    var coverage = activityCoverage.complete
      ? 'All ' + list.length + ' LMS activity records collected.'
      : list.length + ' of ' + activityCoverage.available + ' records collected so far.';
    return '<div class="psSmall" style="margin-bottom:8px">' + html(coverage) + '</div><div class="psAllActivity">'
      + '<table class="psTable"><thead><tr><th>Time</th><th>Tool name</th><th>Job action</th><th>LMS tool</th><th>Unit</th><th>Size</th><th>Qty</th><th>Reference ID</th></tr></thead><tbody>'
      + list.map(function (r) {
        return '<tr><td>' + dateTime(r.date) + '</td><td>' + html(humanToolName({ action: r.action, tool: r.tool })) + '</td><td>' + html(r.action) + '</td><td>' + html(r.tool) + '</td><td>' + html(r.unit) + '</td><td>' + html(r.size) + '</td><td>' + r.qty + '</td><td>' + html(r.ref) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  // Footer line: how much of the shift the numbers cover, and from where.
  function coverageNote(allCount, psCount, live) {
    var win = shiftWindow();
    var span = 'SOS ' + hm(win.start) + ' to ' + (live ? 'now' : 'EOS ' + hm(win.end));
    var lead;
    if (report.complete) {
      lead = 'All ' + allCount + ' LMS entries, ' + span + ', from the full report read at ' + time(new Date(report.okAt)) + '.'
        + (live && settings.live ? ' Re-read every minute while the shift is live.' : '');
    } else if (fullScanStatus) {
      lead = fullScanStatus;
    } else if (activityCoverage.complete) {
      lead = 'All ' + allCount + ' LMS entries, ' + span + '.';
    } else {
      lead = allCount + ' of ' + activityCoverage.available + ' LMS entries so far.';
    }
    return lead + ' ' + psCount + ' are IB or OB PS work and feed the rate.'
      + (report.error && !report.complete ? ' Full re-read unavailable: ' + report.error + '.' : '');
  }

  // The LMS rollup the dashboard absorbed from the top of the page. Read it
  // straight off LMS when present; otherwise rebuild it from the records.
  function summaryTableRows(table) {
    var map = columnMap(table);
    return Array.from(table.querySelectorAll('tbody tr')).map(function (tr) {
      var cells = Array.from(tr.querySelectorAll('td')).map(cellText);
      if (!cells.length) return null;
      var r = { tool: at(cells, map.tool), action: at(cells, map.action), unit: at(cells, map.unit), size: at(cells, map.size), qty: qty(at(cells, map.qty)) };
      if (/^(tool|total)$/i.test(r.tool) || (!r.tool && !r.action)) return null;
      return r;
    }).filter(Boolean);
  }

  function lmsSummaryRows(all) {
    // Once the full report has been re-read, the records are newer than the
    // summary LMS printed at page load, so build from them instead.
    var table = report.complete ? null : findSummaryTable();
    var native = table ? summaryTableRows(table) : [];
    if (native.length) return { rows: native, fromLms: true };
    var map = {};
    all.forEach(function (r) {
      var key = [r.tool, r.action, r.unit, r.size].join('␟');
      if (!map[key]) map[key] = { tool: r.tool, action: r.action, unit: r.unit, size: r.size, qty: 0 };
      map[key].qty += r.qty;
    });
    return { rows: Object.keys(map).map(function (k) { return map[k]; }), fromLms: false };
  }

  function lmsSummaryPanel(all, s) {
    var src = lmsSummaryRows(all);
    var order = { ib: 0, ob: 1 };
    var list = src.rows.map(function (r) {
      var m = rowMatch(r);
      return Object.assign({ counted: !!m, path: m ? m.path : '', feed: m ? pathDefs()[m.path].label + ' · ' + m.term : '' }, r);
    }).sort(function (a, b) {
      return (b.counted - a.counted) || ((order[a.path] || 0) - (order[b.path] || 0)) || (b.qty - a.qty);
    });
    var totalQty = list.reduce(function (sum, r) { return sum + r.qty; }, 0);
    var psQty = list.filter(function (r) { return r.counted; }).reduce(function (sum, r) { return sum + r.qty; }, 0);
    var recordPsQty = s ? s.totalQty : 0;

    // Units per PS type and per tool: exactly what is feeding the rate.
    var byPath = { ib: 0, ob: 0 };
    var byFeed = {};
    list.forEach(function (r) {
      if (!r.counted) return;
      byPath[r.path] += r.qty;
      byFeed[r.feed] = (byFeed[r.feed] || 0) + r.qty;
    });

    var check = '';
    if (src.fromLms) {
      check = psQty === recordPsQty
        ? '<div class="psCheckLine ok">Matches the activity records: ' + recordPsQty + ' rate units both ways.</div>'
        : '<div class="psCheckLine off">LMS summary shows ' + psQty + ' rate units, activity records show ' + recordPsQty + '. Check Coverage; the records may still be collecting.</div>';
    }

    return '<div class="psRosterSummary">'
      + '<span class="psRosterChip">All units: ' + totalQty + '</span>'
      + '<span class="psRosterChip">IB PS: ' + byPath.ib + '</span>'
      + '<span class="psRosterChip">OB PS: ' + byPath.ob + '</span>'
      + '<span class="psRosterChip">Does not feed: ' + (totalQty - psQty) + '</span>'
      + Object.keys(byFeed).sort(function (a, b) { return byFeed[b] - byFeed[a]; }).map(function (k) {
        return '<span class="psRosterChip">' + html(k) + ': ' + byFeed[k] + '</span>';
      }).join('') + '</div>'
      + check
      + '<div class="psSmall" style="margin-bottom:8px">' + html(src.fromLms
        ? 'Read from the LMS summary table at the top of the report.'
        : 'Built from all ' + all.length + ' LMS entries for the shift.')
      + ' "Feeds rate" shows which PS type each row was classed as and the tool that decided it (Settings, Rate tools).</div>'
      + '<table class="psTable"><thead><tr><th>Feeds rate</th><th>Tool</th><th>Job action</th><th>Unit type</th><th>Size</th><th>Units</th><th>Share</th></tr></thead><tbody>'
      + list.map(function (r) {
        return '<tr class="' + (r.counted ? 'psCounted' : '') + '"><td>' + html(r.counted ? r.feed : '--') + '</td><td>' + html(r.tool) + '</td><td>' + html(r.action) + '</td><td>' + html(r.unit) + '</td><td>' + html(r.size) + '</td><td>' + r.qty + '</td><td>' + pct(totalQty ? r.qty / totalQty * 100 : 0) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function functionTable(byFunction) {
    var entries = Object.entries(byFunction).sort(function (a, b) { return b[1].minutes - a[1].minutes; });
    if (!entries.length) return '<div class="psCard">No job segments on this day.</div>';
    var total = entries.reduce(function (s, e) { return s + e[1].minutes; }, 0);
    return '<table class="psTable"><thead><tr><th>Function</th><th>Time</th><th>Share</th><th>Segments</th><th>First</th><th>Last</th></tr></thead><tbody>'
      + entries.map(function (e) {
        var v = e[1];
        return '<tr><td>' + html(e[0]) + '</td><td>' + minsText(v.minutes) + '</td><td>' + pct(total > 0 ? (v.minutes / total) * 100 : 0) + '</td><td>' + v.segments + '</td><td>' + time(v.first) + '</td><td>' + time(v.last) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function breakAdherence(rows) {
    var wins = breakWindows();
    if (!wins.length) return '<div class="psCard">Set both break windows to see adherence.</div>';
    var jobs = rows.filter(function (r) { return r.kind === 'job'; });
    return '<table class="psTable"><thead><tr><th>Break</th><th>Window</th><th>Scheduled</th><th>Worked during break</th><th>Status</th></tr></thead><tbody>'
      + wins.map(function (b) {
        var worked = jobs.reduce(function (s, r) { return s + overlapMinutes(r.start, r.end || r.start, b.start, b.end); }, 0);
        var sched = minutes(b.start, b.end);
        var cls = worked > 5 ? 'warn' : 'good';
        var label = worked > 5 ? 'Worked through break' : 'Clean';
        return '<tr class="' + cls + '"><td>' + html(b.name) + '</td><td>' + time(b.start) + ' - ' + time(b.end) + '</td><td>' + minsText(sched) + '</td><td>' + minsText(worked) + '</td><td>' + label + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // ---------------------------------------------------------------- render

  function emptyBanner(reason) {
    var p = new URL(location.href).searchParams;
    var win = shiftWindow();
    var emp = p.get('employeeId') || 'unknown';
    var now = new Date();

    // A window that only just opened is the single most common reason a PS
    // looks empty. Say so before sending anyone hunting for a bug.
    var elapsed = win ? minutes(win.start, now) : null;
    var inProgress = win && now >= win.start && now <= win.end;
    var lead = inProgress && elapsed !== null && elapsed < 180
      ? 'This window opened ' + minsText(elapsed) + ' ago and is still running.'
      : reason;

    return '<div class="psCard blue"><div class="label">No activity records</div>'
      + '<div class="value" style="font-size:16px">' + html(lead) + '</div>'
      + '<div class="hint">Employee ' + html(emp) + ' | window '
      + (win ? dateTime(win.start) + ' to ' + dateTime(win.end) : 'unknown')
      + ' | ' + html(reason) + '</div></div>'
      + (win ? '<div class="psCard warn" style="margin-top:10px"><div class="label">Try the previous shift or the other shift</div>'
          + '<div class="hint">Scans before 06:00 belong to the night that started the evening before. '
          + 'Prev moves this window to ' + dateTime(addDays(win.start, -1)) + ' to ' + dateTime(addDays(win.end, -1))
          + '. If they work ' + (win.type === 'nights' ? 'Days' : 'Nights') + ', switch the Shift toggle.</div></div>' : '')
      + '<div class="psTitle">Other reasons a Problem Solver comes back empty</div>'
      + '<table class="psTable"><thead><tr><th>Check</th><th>What it means</th></tr></thead><tbody>'
      + '<tr><td>Open Time Details for the same person and day</td><td>Job segments there but nothing here means they were on task in a function that does not emit scan transactions. Common for indirect paths.</td></tr>'
      + '<tr><td>Compare the window to their shift code</td><td>The dashboard header shows it. NA7-1900 is a 19:00 start, so the Days window returns nothing for them.</td></tr>'
      + '<tr><td>Confirm they worked a PS path that day</td><td>An AA who never picked up Problem Solve work has no rows to return, even on the right window.</td></tr>'
      + '<tr><td>Reload if the page sat open</td><td>LMS does not repopulate a stale report.</td></tr>'
      + '</tbody></table>';
  }

  function diagnosticBanner(reason, detail) {
    return '<div class="psCard danger"><div class="label">Dashboard could not read this page</div>'
      + '<div class="value" style="font-size:16px">' + html(reason) + '</div>'
      + '<div class="hint">' + html(detail) + '</div></div>';
  }

  function tableDiagnostics() {
    var tables = candidateTables();
    if (!tables.length) return 'No tables exist on this page yet. If the page is still loading, hit Refresh.';
    return 'Found ' + tables.length + ' table(s), none matched. Headers seen: '
      + tables.slice(0, 4).map(function (t) { return '[' + headerCells(t).join(', ') + ']'; }).join(' ');
  }

  function renderTimeDetails(body) {
    var table = findTimeTable();
    if (!table) { body.innerHTML = controls() + diagnosticBanner('Time Details table not found', tableDiagnostics()); bindControls(); return; }

    var emptyTime = emptyTableReason(table);
    if (emptyTime) {
      body.innerHTML = controls() + tabs([
        { id: 'overview', label: 'Overview', body: emptyBanner(emptyTime) },
        { id: 'roster', label: 'PS roster', badge: associateHistory.filter(function (a) { return a.isPS; }).length || null, body: rosterPanel() }
      ]);
      bindControls(); return;
    }

    var map = columnMap(table);
    var missing = missingColumns(map, ['title', 'start', 'end', 'duration']);
    var rows = readTimeRows(table);

    if (!rows.length) {
      body.innerHTML = controls() + diagnosticBanner(
        'Table found but no rows parsed',
        missing.length ? 'Missing columns: ' + missing.join(', ') : 'Check that start times look like 08/25-00:09:48.');
      bindControls();
      return;
    }

    var s = timeSummary(rows);
    var lastTimeRow = rows[rows.length - 1];
    var timeEmployee = employeeInfo();
    timeEmployee.lastArea = lastTimeRow && lastTimeRow.title ? lastTimeRow.title : '';
    timeEmployee.lastTool = 'Time Details';
    timeEmployee.lastActivity = lastTimeRow && lastTimeRow.start ? lastTimeRow.start.getTime() : 0;
    saveAssociateHistory(timeEmployee);

    var taskCls = s.taskPct >= 90 ? 'good' : s.taskPct >= 75 ? 'warn' : 'danger';
    var totCls = s.totPct >= 20 ? 'danger' : s.totPct >= 10 ? 'warn' : 'good';
    var verdict = s.taskPct >= 90 ? 'ON TASK' : s.taskPct >= 75 ? 'WATCH' : 'TOT RISK';

    var strip = statusStrip('Time on task', verdict, taskCls, [
      metaItem('On task', minsText(s.taskMins) + '  (' + pct(s.taskPct) + ')'),
      metaItem('Off task', minsText(s.totMins) + '  (' + pct(s.totPct) + ')'),
      metaItem('Paid', minsText(s.paidMins)),
      metaItem('Segments', s.segments),
      metaItem('Per LMS', s.portalHoursOnTask ? s.portalHoursOnTask + ' / ' + s.portalPaidHours + ' h' : '--')
    ]);

    var overview = '<div class="psTileLegend">'
      + '<span><i class="psLegendProductivity"></i>Time accounting</span>'
      + '<span><i class="psLegendTiming"></i>Coverage</span></div>'
      + '<div class="psGrid">'
      + card('Paid time', minsText(s.paidMins), 'OnClock/Paid total', 'psGroupProductivity')
      + card('Time on task', minsText(s.taskMins), pct(s.taskPct) + ' of paid', 'psGroupProductivity ' + taskCls)
      + card('Time off task', minsText(s.totMins), pct(s.totPct) + ' of paid', 'psGroupProductivity ' + totCls)
      + card('Unpaid time', minsText(s.unpaidMins), 'OnClock/Unpaid total', 'psGroupProductivity')
      + card('Transfer / overflow', minsText(s.transferMins), 'Transfer out and time out overflow', 'psGroupProductivity')
      + card('Job segments', s.segments, 'Discrete task blocks', 'psGroupTiming')
      + card('First task', time(s.first), dateTime(s.first), 'psGroupTiming')
      + card('Last task', time(s.last), dateTime(s.last), 'psGroupTiming')
      + card('Idle stretches', s.gaps.length, 'Over ' + settings.minGap + ' min, breaks credited', 'psGroupTiming ' + (s.gaps.length ? 'warn' : 'good'))
      + card('Portal hours on task', s.portalHoursOnTask ? s.portalHoursOnTask + ' / ' + s.portalPaidHours : '--', s.portalPct ? s.portalPct + '% per LMS' : 'Header not found', 'psGroupTiming')
      + '</div>';

    body.innerHTML = controls() + strip + tabs([
      { id: 'overview',  label: 'Overview',      body: overview },
      { id: 'functions', label: 'By function',   badge: Object.keys(s.byFunction).length, body: functionTable(s.byFunction) },
      { id: 'breaks',    label: 'Break adherence', body: breakAdherence(rows) },
      { id: 'idle',      label: 'Unaccounted',   badge: s.gaps.length || null, body: gapTable(s.gaps) },
      { id: 'roster',    label: 'PS roster', badge: associateHistory.filter(function (a) { return a.isPS; }).length || null, body: rosterPanel() }
    ])
      + '<div class="psSmall psFoot">Refreshed ' + time(new Date()) + '. Window '
      + html(dateTime(activeWindow ? activeWindow.start : s.first) + ' to ' + dateTime(activeWindow ? activeWindow.end : s.last)) + '.</div>';

    bindControls();
  }

  function renderActivityDetails(body) {
    var table = findActivityTable();
    if (!table) { body.innerHTML = controls() + diagnosticBanner('Activity Details table not found', tableDiagnostics()); bindControls(); return; }

    // An empty page can still have scans in a later re-read on a live shift.
    var empty = report.complete && report.rows.length ? null : emptyTableReason(table);
    if (empty) {
      saveProductivitySnapshot(employeeInfo(), null, activeWindow);
      body.innerHTML = controls() + tabs([
        { id: 'overview', label: 'Overview', body: emptyBanner(empty) },
        { id: 'roster', label: 'PS roster', badge: associateHistory.filter(function (a) { return a.isPS; }).length || null, body: rosterPanel() }
      ]);
      bindControls(); return;
    }

    var map = columnMap(table);
    var missing = missingColumns(map, ['time', 'action', 'qty', 'tool']);
    var all = activityRows();

    if (!all.length) {
      saveProductivitySnapshot(employeeInfo(), null, activeWindow);
      body.innerHTML = controls() + diagnosticBanner(
        'Table found but no rows parsed',
        missing.length ? 'Missing columns: ' + missing.join(', ') + '. Headers: ' + headerCells(table).join(', ')
                       : 'Date parsing returned nothing. Sample cell: "' + (table.querySelector('tbody tr td') ? cellText(table.querySelector('tbody tr td')) : '') + '"');
      bindControls();
      return;
    }

    var latestSourceRow = all[all.length - 1];
    var activityEmployee = employeeInfo();
    activityEmployee.lastArea = latestSourceRow.action ? friendlyJobAction(latestSourceRow.action) : (latestSourceRow.unit || '');
    activityEmployee.lastTool = humanToolName({ action: latestSourceRow.action, tool: latestSourceRow.tool });
    activityEmployee.lastActivity = latestSourceRow.date ? latestSourceRow.date.getTime() : 0;
    saveAssociateHistory(activityEmployee);

    var rows = all.filter(isPS);
    var win = shiftWindow();
    var allS = summary(all);
    var s = summary(rows, all);
    // PS type follows the work: whichever of IB / OB earned more time.
    if (s) activePath = s.mix.main;
    saveProductivitySnapshot(activityEmployee, s, activeWindow);
    var summaryTab = { id: 'lms', label: 'LMS summary', body: lmsSummaryPanel(all, s) };
    var currentRow = all[all.length - 1];
    var currentTool = currentRow && currentRow.tool ? currentRow.tool : '--';
    var currentAction = currentRow && currentRow.action ? currentRow.action : 'No job action';
    var currentToolLabel = currentRow ? humanToolName({ action: currentAction, tool: currentTool }) : '--';
    var currentToolDetail = currentRow
      ? 'LMS tool: ' + (currentTool || '--') + ' | Job action: ' + (currentAction || '--') + ' | ' + time(currentRow.date)
      : 'No current LMS tool row';
    var coverageValue = activityCoverage.complete
      ? all.length + ' complete'
      : all.length + (activityCoverage.available > all.length ? ' of ' + activityCoverage.available : '+') + ' collecting';

    var mix = s ? s.mix : null;
    var mainLabel = pathDefs()[activePath].label;
    var otherPath = activePath === 'ib' ? 'ob' : 'ib';
    var target = shiftTarget(activePath, win);
    // Everything in the main type's units: IB-main converts OB units at
    // 110:70, OB-main converts IB units at 70:110.
    var equiv = mix ? Math.round(mix.equivUnits) : 0;
    var pace = s ? goalPct(s.equivRate, activePath) : null;
    // Where today's pace lands at EOS: units so far scaled up to the full shift.
    var projected = s && s.live && s.shiftMins > 0 ? Math.round(mix.equivUnits * s.scheduledMins / s.shiftMins) : equiv;
    var convNote = mix && mix.mixed
      ? pathDefs()[otherPath].label + ' units converted at ' + goalFor(activePath) + ':' + goalFor(otherPath) : '';

    // Working/idle status must use every LMS activity row. Only IB / OB PS
    // work feeds the productivity, mix, and rate metrics below.
    var strip = statusStrip('Current activity', allS.status, statusClass(allS.status), [
      metaItem('Last activity', time(allS.last) + '  (' + minsText(allS.lastAge) + ' ago)'),
      metaItem('All records', all.length),
      metaItem('Rate rows', rows.length),
      metaItem('Current tool', currentToolLabel),
      metaItem('PS type', mix ? mix.label : '--'),
      metaItem('Toward target', s ? equiv + ' / ' + target : '--'),
      metaItem(allS.live ? 'PS rate so far' : 'PS unit rate', s ? rate(s.equivRate) + ' /hr' : '--'),
      metaItem('To goal', s ? pct(pace) : '--'),
      metaItem('Coverage', coverageValue),
      metaItem('Shift', win.label + ' ' + hm(win.start) + '-' + hm(win.baseEnd) + (win.met ? ' +MET' : ''))
    ]);

    if (!s) {
      var noPS = '<div class="psCard warn"><div class="label">No IB or OB PS work yet</div>'
        + '<div class="value" style="font-size:16px">' + all.length + ' rows read, none from IB PS or OB PS tools</div>'
        + '<div class="hint">The activity status above still uses every LMS record. The LMS summary tab lists the tools this person used; add any PS tool that is missing under Settings, Rate tools.</div></div>';
      body.innerHTML = controls() + strip + tabs([
        { id: 'overview', label: 'Overview', body: noPS },
        summaryTab,
        { id: 'idle', label: 'Idle & TOT', badge: allS.gaps.length || null, body: gapTable(allS.gaps) },
        { id: 'latest', label: 'All activity', badge: all.length, body: allActivity(all) },
        { id: 'roster', label: 'PS roster', badge: associateHistory.filter(function (a) { return a.isPS; }).length || null, body: rosterPanel() }
      ]);
      bindControls();
      ensureAllActivityRows();
      return;
    }

    var overview = '<div class="psTileLegend">'
      + '<span><i class="psLegendProductivity"></i>Productivity</span>'
      + '<span><i class="psLegendTiming"></i>Shift and time</span>'
      + '<span><i class="psLegendMix"></i>Unit mix and routing</span></div>'
      + '<div class="psGrid">'
      + card('PS type', mix.label, ['ib', 'ob'].filter(function (p) { return mix[p].qty; }).map(function (p) {
          return pathDefs()[p].label + ' ' + mix[p].qty + ' units (' + Math.round(mix.earned ? mix[p].earned / mix.earned * 100 : 0) + '% of earned time)';
        }).join(' | ') + '. Detected from tools.', 'psGroupProductivity')
      + card('Shift target', equiv + ' / ' + target,
          pct(target ? equiv / target * 100 : 0) + ' done | ' + goalFor(activePath) + '/hr x ' + productiveHours(win) + ' h' + (convNote ? ' | ' + convNote : ''), 'psGroupProductivity')
      + card('% to goal', pct(pace),
          s.live ? 'On pace for ' + projected + ' of ' + target + ' by EOS' : 'Finished at ' + equiv + ' of ' + target,
          'psGroupProductivity ' + goalClass(pace))
      + card('Unit rate', rate(s.equivRate), mainLabel + ' units / hours counted. Pace needed: ' + rate(goalPerCountedHour(activePath, win)) + '/hr', 'psGroupProductivity')
      + ['ib', 'ob'].filter(function (p) { return mix[p].qty; }).map(function (p) {
          return card(pathDefs()[p].label + ' units', mix[p].qty,
            rate(s.shiftMins > 0 ? mix[p].qty / (s.shiftMins / 60) : 0) + '/hr over hours counted | ' + mix[p].scans + ' transactions | goal ' + goalFor(p) + '/hr',
            'psGroupProductivity');
        }).join('')
      + card('Hours counted', minsText(s.shiftMins), (s.live
          ? 'Shift start to now (' + hm(new Date()) + '), breaks removed'
          : 'Whole ' + win.label + ' shift' + (win.met ? ' + MET hour' : '') + ', breaks removed'), 'psGroupProductivity')
      + card('First activity', time(allS.first), dateTime(allS.first), 'psGroupTiming')
      + card('Last activity', time(allS.last), dateTime(allS.last), 'psGroupTiming')
      + card('Idle / no activity', minsText(allS.idle), 'All LMS actions; breaks excluded', 'psGroupTiming ' + (allS.idle >= settings.dangerGap ? 'danger' : allS.idle >= settings.warnGap ? 'warn' : 'good'))
      + card('Break time removed', minsText(s.breakMins), (s.live && s.breakMins < s.breakScheduled ? 'So far, of ' + minsText(s.breakScheduled) + ' | ' : '') + breaksText(), 'psGroupTiming')
      + (win.met ? card('MET hour qty', s.metQty, hm(win.baseEnd) + '-' + hm(win.metEnd) + ' | ' + s.metScans + ' PS transactions' + (Date.now() < win.baseEnd.getTime() ? ' | not reached yet' : ''), 'psGroupTiming') : '')
      + card('Unique ref IDs', s.hasRefs ? s.uniqueRefs : '--', s.hasRefs ? 'Distinct reference IDs' : 'These rows carry no reference ID', 'psGroupMix')
      + card('EACH qty', s.eachQty, 'EACH units counted', 'psGroupMix')
      + card('Tote qty', s.toteQty, 'Tote units counted', 'psGroupMix')
      + card('Case qty', s.caseQty, 'Case units counted', 'psGroupMix')
      + card('Current tool', currentToolLabel, currentToolDetail, 'psGroupMix')
      + '</div>';

    var hourEntries = Object.values(s.hours).sort(function (a, b) { return a.order - b.order; });
    var hourStart = hourEntries.length ? time(hourEntries[0].start) : '--';
    var regularEnd = hourEntries.filter(function (h) { return h.isMET; })[0];
    var hourEnd = hourEntries.length ? time(hourEntries[hourEntries.length - 1].end) : '--';
    var hourly = '<div class="psShiftLegend"><b>Shift timeline</b><span>' + html(hourStart + ' - ' + (regularEnd ? time(regularEnd.start) : hourEnd)) + '</span>'
      + (regularEnd ? '<span><span class="psMETTag">MET</span> through ' + html(hourEnd) + '</span>' : '') + '</div>'
      + '<div class="psShiftLegend"><b>Hourly pace for 100%</b><span>' + html(rate(goalPerCountedHour(activePath, win)) + ' units per counted hour = '
        + target + ' (' + goalFor(activePath) + '/hr x ' + productiveHours(win) + ' h) spread over ' + rate(countedHoursFull(win)) + ' counted hours'
        + (convNote ? '. Units/hr is in ' + mainLabel + ' units; ' + convNote : '')) + '</span></div>'
      + '<div class="psTitle">Hourly graph</div>' + bars(s.hours)
      + '<div class="psTitle">Heatmap by hour</div>' + heat(s.hours)
      + '<div class="psTitle">Hour by hour</div>' + hourlyTable(s.hours);

    var breaks = '<div class="psBreakGrid">'
      + breakdown('By job action', s.byAction)
      + breakdown('By tool', s.byTool)
      + breakdown('By unit type', s.byUnit) + '</div>';

    body.innerHTML = controls() + strip + tabs([
      { id: 'overview',   label: 'Overview',    body: overview },
      summaryTab,
      { id: 'hourly',     label: 'Hour by hour', body: hourly },
      { id: 'breakdowns', label: 'Breakdowns',  body: breaks },
      { id: 'idle',       label: 'Idle & TOT',  badge: allS.gaps.length || null, body: gapTable(allS.gaps) },
      { id: 'latest',     label: 'All activity', badge: all.length, body: allActivity(all) },
      { id: 'roster',     label: 'PS roster', badge: associateHistory.filter(function (a) { return a.isPS; }).length || null, body: rosterPanel() }
    ])
      + '<div class="psSmall psFoot">' + html(coverageNote(all.length, rows.length, s.live)) + '</div>';

    bindControls();
    ensureAllActivityRows();
  }

  function typingInDashboard() {
    var a = document.activeElement;
    return !!(a && a.closest && a.closest('#psDash') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }

  function render(fromTimer) {
    // Don't blow away what the user is typing on a live tick.
    if (fromTimer && typingInDashboard()) { startLive(); return; }

    try {
      injectStyles();
      var d = shell();
      activeWindow = pageShiftWindow();
      var mode = d.querySelector('#psMode');
      if (mode) mode.textContent = BUILD + ' ' + VERSION + ' | ' + shiftLine(activeWindow)
        + ' | ' + (isTimeDetailsPage() ? 'Time Details' : 'Activity Details');

      var emp = employeeInfo();
      activePath = pathFor(associateKey(emp));
      var who = d.querySelector('#psWho');
      if (who) {
        var tags = [
          emp.badge !== 'unknown' ? 'Badge ' + emp.badge : '',
          emp.employeeId !== 'unknown' ? 'Empl ID ' + emp.employeeId : '',
          emp.shift !== '--' ? emp.shift : '',
          emp.location !== '--' ? emp.location : ''
        ].filter(Boolean);
        who.innerHTML = html(emp.login !== 'unknown' ? emp.login : 'Associate')
          + tags.map(function (t) { return '<span>' + html(t) + '</span>'; }).join('');
      }
      absorbNative();
      saveAssociateHistory(emp);
      enrichStoredAssociates();

      var body = d.querySelector('.psBody');
      var settingsOpen = d.querySelector('.psSettings');
      var wasOpen = settingsOpen && settingsOpen.style.display === 'block';

      if (isTimeDetailsPage()) renderTimeDetails(body);
      else renderActivityDetails(body);

      var reopened = d.querySelector('.psSettings');
      if (wasOpen && reopened) reopened.style.display = 'block';

      lastError = '';
    } catch (e) {
      lastError = e && e.message ? e.message : String(e);
      var dash = document.getElementById('psDash');
      if (dash) {
        var b = dash.querySelector('.psBody');
        if (b) b.innerHTML = diagnosticBanner('Render failed', lastError + ' - screenshot this and send it over.');
      }
      console.error('[PS Rates] render failed:', e);
    }

    observeSourceTable();
    startLive();
  }

  // LMS updates DataTables asynchronously. Watch the source table so a new
  // scan reaches the dashboard on the same DOM update instead of waiting for
  // the periodic live-refresh interval.
  function observeSourceTable() {
    var table = findTable();
    if (table === observedTable && tableObserver) return;
    if (tableObserver) tableObserver.disconnect();
    tableObserver = null;
    observedTable = table;
    if (!table || typeof MutationObserver === 'undefined') return;

    tableObserver = new MutationObserver(function () {
      if (collecting) return;
      if (mutationRenderTimer) clearTimeout(mutationRenderTimer);
      mutationRenderTimer = setTimeout(function () {
        mutationRenderTimer = null;
        render(true);
      }, 75);
    });
    tableObserver.observe(table, { childList: true, subtree: true, characterData: true });
  }

  function startLive() {
    if (liveTimer) clearInterval(liveTimer);
    if (!settings.live) return;
    liveTimer = setInterval(function () {
      refreshLiveReport();
      render(true);
    }, Math.max(5, settings.liveSeconds) * 1000);
  }

  function startShiftBoundaryWatch() {
    if (shiftBoundaryTimer) return;
    shiftBoundaryTimer = setInterval(function () {
      var windowNow = currentShiftWindow(new Date());
      if (operationalShiftKey && windowNow.key !== operationalShiftKey) {
        // Roll to the new shift only if this page was showing the one that
        // just ended. Someone reviewing last Tuesday stays on last Tuesday.
        var wasLive = pageShiftWindow().key === operationalShiftKey;
        operationalShiftKey = windowNow.key;
        if (wasLive) gotoShift(windowNow);
        return;
      }
      operationalShiftKey = windowNow.key;
    }, 30 * 1000);
  }

  // ---------------------------------------------------------------- boot

  function init() {
    settings = loadSettings();
    loadAssociateHistory();
    // Employee Search and the Time Details link often land on a 00:00 Day
    // range. Canonicalize once to Activity Details and this shift's intraday
    // window before the dashboard reads or ranks any records.
    if (normalizeActivityLanding()) return;
    operationalShiftKey = currentShiftWindow(new Date()).key;
    startShiftBoundaryWatch();

    var tries = 0;
    var wait = setInterval(function () {
      tries++;
      if (findTable()) { clearInterval(wait); render(); return; }
      if (tries > 40) {
        clearInterval(wait);
        // Render anyway so the failure is visible instead of silent.
        render();
      }
    }, 500);
  }

  try {
    init();
  } catch (e) {
    console.error('[PS Rates] init failed:', e);
  }
})();
