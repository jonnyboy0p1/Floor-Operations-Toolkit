// ==UserScript==
// @name         PS Pulse (LMS Problem Solve board)
// @namespace    https://github.com/jonnyboy0p1/floor-ops-toolkit
// @version      1.7.0
// @description  Live Problem Solve board on LMS and Roster: everyone placed on a Roster Problem Solve zone, whether they're LT'd and really problem solving, PS rate vs goal (IB 110 / OB 70 UPH), time off task, last scan and biggest idle block. Rate badges on PS-zone cards in Roster.
// @author       Jonathan Roa
// @match        https://lms-portal.example.com/*
// @match        https://lms-portal-iad.iad.proxy.example.com/*
// @match        https://lms-portal-dub.dub.proxy.example.com/*
// @match        https://lms-portal-nrt.nrt.proxy.example.com/*
// @match        https://roster.example.net/roster/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @connect      roster.example.net
// @connect      lms-portal.example.com
// @run-at       document-idle
// ==/UserScript==

/*
 * PS Pulse 1.7.0 · made by Jonathan Roa
 * ---------------------------------------------------------------
 * 1.7.0  Report card header: name, then login, badge number and Empl ID (badge from Roster or LMS), then the
 *        shift (Nights · FHN · day, Roster shift pattern) and how long they were problem solving (PS LT, since when).
 *        LMS decides who is problem solving: everyone LT'd into PS is on the board even when Roster doesn't list
 *        them; Roster adds zone, area and PS perms, brings in PS-zone AAs not LT'd yet, and keeps off only AAs it
 *        staffs somewhere else. Working column: Working / Idle / Out with clock-in, a Working pill and count.
 *        TOT goes red the more is built up and flags "in TOT now" (LMS's open uncoded gap, else on the clock with
 *        no LT), with LMS's Time on Task report (one CSV for the building) as on-task %. Header is two short lines
 *        (credit and version; LIVE · day · shift). Problem Solver shows name, login and PS perms. Columns can be
 *        turned on and off under Filters ▾ › Columns.
 * 1.6.1  Hovering the shift timeline shows where you are: a Scan by scan row lights up with a marker on the
 *        timeline; the PS scans lane snaps to the nearest scan; the Labor tracking, Scheduled breaks and
 *        Inactivity lanes outline the block under the mouse, band its span with its label (LT, time off task,
 *        break, inactive block) and light up its Event breakdown row, and hovering that row works back.
 *        Find an AA no longer closes its list when you come back to the box right after leaving it.
 * 1.6.0  Find an AA: the board's search lists matches as you type (on the board, seen before, or any login /
 *        Empl ID from LMS) and opens their report card. The card has a one-row finder: another AA, Nights /
 *        Days / Both, This shift / Last shift / 7 / 14 / 30 days or dates, each pulls right away. "Zoom to"
 *        a stretch of a shift (23:00 - 02:00) narrows the timeline, events and scan by scan; long gaps
 *        between scans are highlighted. Settings show goals, flags and the shift schedule, the rest is
 *        under More settings.
 * 1.5.3  Time Details read by content when LMS's header and rows are a column apart (it read the start time
 *        as the LT, so everyone showed NO LT and idle ran from shift start). New Clock column: clock-in and
 *        clock-out (CSV too). Header title line is just the credit and version.
 *        Settings are easier to read: grouped into Goals, Flags and Report card & board cards with short
 *        names, a one-line hint each and the unit in the box; shift times and breaks in one Nights / Days
 *        table; MET hour says what it does; a Locked tag while settings are locked.
 * 1.5.2  Report card: hour by hour sits right under the shift timeline, always open, each hour lined up
 *        under its time (pace vs goal, PS units, inactive minutes). LT segments stay in their own fold.
 *        The Away picker no longer closes if the board redraws in the instant right after it opens.
 * 1.5.1  Pulling a different window (a date range above all) fills the board in as it reads again instead of
 *        holding the old board until the end. The Away reason picker stays open while the board updates.
 *        An Away reason counts: that AA leaves the problem counts and rate math, gets an Away pill, and shows on
 *        an Away line in Copy for manager; the picker only shows on AAs who are behind or already have one.
 *        Header shows site, side and area again (version next to the credit), theme switch is an icon,
 *        clearer timeline colors (breaks striped gray, PS scans teal). "Only these AAs" is no longer kept
 *        after a reload. LMS sign-in pages on sso-auth are recognised again.
 * 1.5.0  Report cards stop requesting more shifts when LMS requires sign-in and distinguish
 *        unread shifts from verified no-work shifts. This shift reads the active scheduled day or night.
 *        Open an Away reason only for an associate who needs one.
 *        Also includes the updates made since 1.4.4: editable and lockable break schedules, a 10:30 PM
 *        first night break, LMS request sharing and cache fixes, dark mode, redesigned associate cards,
 *        per-shift away reasons, LT during inactive blocks, Last 30 days, and the LMS tool activity log.
 * 1.4.4  Show the night crew and build number in the board header.
 * 1.4.1  Keep results visible during refreshes and remember board window inputs.
 * 1.4.0  Report card: click any login (or name AAs in "Only these AAs") for every shift that AA worked in a
 *        window, found from LMS paid time, not Roster: day/date, clock in-out, average rate vs goal, PS LT,
 *        each inactive block (when, how long, part of shift, scanned before -> after), each stretch of time
 *        off task (built up when, how long, cleared at -> which LT), hour by hour, a timeline, copy and CSV.
 *        Named AAs skip the Roster gate entirely. A new Pull resets the area filter; a date range shows
 *        right away and counts Roster history pages as it reads them.
 *        On a PS zone is no longer enough: they also need a PS role on Roster (IB PS / OB PS / UIS / RC Sort
 *        Problem Solve). Anyone else is "Not PS trained" (Show off PS) and isn't read. Roles seen on live
 *        reads are remembered for past windows. New streamlined top: dark header, one toolbar (window
 *        chip, search, Filters), six tiles, ⚠ banner and Associates quick filters.
 * 1.3.0  Date range: every Nights / Days / Both shift from one date to another (up to 62 shifts), one row
 *        per AA added up across the shifts they were on a PS zone: rate = all PS units ÷ all PS hours,
 *        TOT summed, worst idle block with its date, "NO LT 2/7"-style counts, shift-by-shift on hover,
 *        and a CSV line per AA per shift plus a total. One Roster staffing-history read for the whole
 *        range; the PS labor rollup is skipped once every AA's Empl ID is known; Stop button.
 * 1.2.0  Faster: rows show up as each AA is read, Roster's PS AAs are read while the slow PS labor rollup
 *        loads, 6 AAs at a time, the area you picked first, the live rollup reused for 10 min, and live
 *        refreshes re-read only the last 30 min of activity (full read every 15 min).
 *        Roster: at most 4 calls at once, retries when it answers 429 / 5xx, each area's layout kept
 *        on its own for 6 h, and an area that fails one pull keeps its last good staffing.
 *        "PS by area" (IB Dock, RPND, UIS, ...) chips filter the board to one area.
 *        Window: Live shift, Past shift (date + Nights/Days) or Custom (up to 24 h), plus "Only these
 *        AAs". Past windows use Roster staffing history for who was on a PS zone.
 * 1.1.0  Only AAs placed on a Roster Problem Solve zone count (e.g. RPND's PROBLEM-SOLVE section).
 *        Someone LT'd into PS but working elsewhere (a STATION, Stow, ...) is off the board and out of
 *        the numbers; "Show off PS" lists them as "Not on PS board". Also runs on Roster: the same
 *        board, plus rate badges on PS-zone cards only (turn off LMS PS Dashboard 4.6.0, whose
 *        Roster badges go on anyone in the PS labor rollup).
 *
 * HOW IT WORKS
 *  1. Click the "PS" button (bottom-right) on any LMS or Roster roster page. The board opens on the
 *     current shift (Nights / Days, MET aware, same shift rules as PS Rates).
 *  2. Who is on the board: everyone placed on a Roster Problem Solve zone right now (same PS-zone rule
 *     as the WYA board: section/zone named Problem Solve, or a PS permission profile), plus your watch
 *     list (Settings), e.g. "12345678 (login)". LMS's PS labor rollup (process + function IDs from
 *     LMS PS Dashboard 4.6.0) links Empl IDs and shows who is LT'd into PS somewhere else. If Roster
 *     can't be read, the board falls back to everyone LT'd into PS and says so.
 *  3. For each of them it reads LMS Time Details (current LT, time off task, clock) and Activity
 *     Details (scans) for the shift, and Roster for their zone and PS function roles (IB PS / OB PS).
 *  4. Who is problem solving and who isn't:
 *       PS ✓          LT'd into a PS function and scanning PS tools
 *       NO LT         scanning PS tools (or on a Roster PS zone) but not LT'd into PS
 *       NOT PSing     LT'd into PS but no PS scans in the last 30 min
 *       Off PS        was PS earlier, now LT'd elsewhere / off the PS board (hidden unless "Show off PS")
 *  5. Rate = PS units ÷ PS hours. PS units are the PS Rates tools (OB: Sideline; IB: Receive, Prep,
 *     Carton Predictor, Decant, apex). PS hours are the time LT'd into PS, or, with no PS LT, the time
 *     since the first PS scan. Breaks are taken out. Goal: IB 110 / OB 70 UPH (Settings).
 *  6. Idle = biggest block with no LMS activity this shift (breaks out; the first block after clock-in
 *     gets a 10 min start-up grace). Last scan = newest LMS activity of any kind.
 *  7. On LMS, Roster is read cross-site (Tampermonkey request with your Roster sign-in); if that is
 *     blocked, keep any Roster roster tab open and it feeds the board. On Roster, LMS is read
 *     cross-site the same way (like LMS PS Dashboard 4.6.0 did).
 *
 *  Clicking a login opens their LMS Activity Details for the shift, where PS Rates takes over.
 */

(function () {
    'use strict';
    const VERSION = '1.7.0';

    // ==========================================================
    //  CONFIG (code-level; day-to-day knobs are in the Settings panel)
    // ==========================================================
    const CONFIG = {
        site: 'SITE1',
        // LMS Labor rollups holding the PS functions (from LMS PS Dashboard 4.6.0, Module 2).
        rollups: {
            IB: { processId: '01002980', functionIds: ['4300006787', '4300006828', '4300035067', '4300006747', '4300006681', '1654194227876', '4300035046'] },
            OB: { processId: '01003018', functionIds: ['4300006776', '4300006849', '1666626517384', '1666626487849'] },
        },
        // Tools whose units count toward the PS rate (same lists as PS Rates 0.05.0). OB is checked first.
        rateTools: { OB: ['Sideline', 'AuditToolWebsite'], IB: ['Receive', 'Prep', 'CartonPred', 'Decant', 'apex'] },
        // An LT title is Problem Solve when it matches this or contains one of the rollup's PS function names.
        psTitle: /problem[\s_-]*solv|\bps\b|sideline/i,
        // Roster (same rules as the WYA PS board)
        rosterOrigin: 'https://roster.example.net',
        lmsOrigin: 'https://lms-portal.example.com',
        rosterSkipAreas: ['learn'],
        rosterAlwaysAreas: [['ib', 'ibd'], ['ib', 'rpnd'], ['ob', 'flow'], ['ob', 'fluid'], ['ob', 'obd'], ['ob', 'uis']],
        psZoneName: /problem[\s_-]*solve/i,
        psZonePermission: /(^|\s)PS$|problem[\s_-]*solve/i,
        ibRole: /^IB PS$/i,
        obRole: /^(?:OB PS|RC Sort Problem Solve|UIS Problem Solve)$/i,
        concurrency: 6,            // AAs read from LMS at once (2 pages each)
        rosterConcurrency: 4,      // Roster calls at once (it answers 429 when hit too fast)
        rollupTtlMs: 10 * 60e3,    // live PS labor rollup reused this long
        fullReadMs: 15 * 60e3,     // live refreshes re-read only recent activity, with a full read this often
        layoutTtlMs: 6 * 3600e3,   // Roster area list / PS zones per area
        historyMaxPages: 200,      // Roster staffing history pages (200 records each)
        maxRangeShifts: 62,        // Date range: at most this many shifts (a month of Nights + Days)
        bridgeMaxAgeMs: 20 * 60e3,
    };

    const DEFAULTS = {
        site: CONFIG.site,
        goalIB: 110, goalOB: 70,
        idleFlag: 15,        // biggest idle block (min) that flags a PS
        recentPs: 30,        // PS scans inside this many minutes = "is problem solving now"
        totFlag: 30,         // time off task (min) that flags a PS
        startGrace: 10,      // minutes after clock-in that don't count as idle
        idleBlockMin: 10,    // report card lists inactive blocks at least this long
        idleGapMin: 5,       // a gap between scans shorter than this is normal pace, not inactivity
        refreshMins: 3,
        activeMins: 10,            // "Working" = on the clock with an LMS scan within this many minutes
        hideCols: 'goal,last',     // board columns turned off (Filters ▾ › Columns)
        met: true,
        nightsStart: '19:00', nightsEnd: '05:30', daysStart: '07:00', daysEnd: '17:30',
        nightsBreak1: '22:30', nightsBreak2: '02:30', daysBreak1: '11:00', daysBreak2: '14:30',
        settingsLocked: false,
        watch: '',
        side: 'IB', sort: 'fine', sortDir: 1,
        onlyRate: false, onlyIdle: false, onlyLt: false, showOff: false,
    };

    const K = { settings: 'psp_settings', ids: 'psp_ids', zr: 'psp_zr', zrLayout: 'psp_zr_layout', want: 'psp_want_zr', last: 'psp_last', perms: 'psp_perms' };
    const MIN = 60e3;

    // ==========================================================
    //  HELPERS
    // ==========================================================
    const pad = n => String(n).padStart(2, '0');
    const norm = x => String(x == null ? '' : x)
        .replace(/ /g, ' ').replace(/[​-‍﻿]/g, '')
        .replace(/[▲▼▴▾↑↓]/g, '').replace(/\s+/g, ' ').trim();
    const lower = x => norm(x).toLowerCase();
    const num = x => { const n = parseFloat(String(x == null ? '' : x).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const mins = (a, b) => (b - a) / MIN;
    const addDays = (d, n) => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
    const hm = t => { if (t == null) return '--'; const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
    const ymd = t => { const d = new Date(t); return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()); };
    const md = t => { const d = new Date(t); return pad(d.getMonth() + 1) + '/' + pad(d.getDate()); };
    const isoDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const hasAny = (text, terms) => { const t = lower(text).replace(/\s+/g, ''); return terms.some(k => { const w = lower(k).replace(/\s+/g, ''); return w && t.includes(w); }); };
    function dur(m) {
        if (m == null || !Number.isFinite(m)) return '—';
        m = Math.max(0, Math.round(m));
        const h = Math.floor(m / 60);
        return h ? `${h} hr ${m % 60} m` : `${m} m`;
    }
    const gmGet = (k, d) => { try { const v = GM_getValue(k, null); return v == null ? d : (typeof v === 'string' ? JSON.parse(v) : v); } catch (e) { return d; } };
    const gmSet = (k, v) => { try { GM_setValue(k, JSON.stringify(v)); } catch (e) { /* storage denied */ } };
    async function pool(items, n, fn) {
        let i = 0;
        await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
            while (i < items.length) { const k = i++; await fn(items[k], k); }
        }));
    }

    // ==========================================================
    //  SHIFT WINDOW (Nights / Days, MET aware; same rules as PS Rates)
    // ==========================================================
    function hhmm(s) { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '').trim()); return m ? (+m[1]) * 60 + (+m[2]) : null; }
    const atMinute = (day, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(m / 60), m % 60, 0).getTime();

    // One Nights or Days shift, anchored on the calendar day it starts. MET adds the hour after the base end.
    function buildShift(type, anchorDay, s) {
        const isDay = type === 'days';
        const anchor = new Date(anchorDay.getFullYear(), anchorDay.getMonth(), anchorDay.getDate());
        const nEnd = hhmm(s.nightsEnd) ?? 330, dEnd = hhmm(s.daysEnd) ?? 1050;
        const start = atMinute(anchor, hhmm(isDay ? s.daysStart : s.nightsStart) ?? (isDay ? 420 : 1140));
        let baseEnd = atMinute(anchor, isDay ? dEnd : nEnd);
        if (baseEnd <= start) baseEnd = atMinute(addDays(anchor, 1), isDay ? dEnd : nEnd);
        const met = !!s.met;
        const end = met ? baseEnd + 60 * MIN : baseEnd;
        const shift = isDay ? 'days' : 'nights';
        const breaks = [shift + 'Break1', shift + 'Break2'].map(key => {
            const minute = hhmm(s[key]) ?? hhmm(DEFAULTS[key]);
            const sameDay = atMinute(anchor, minute);
            const bs = sameDay < start ? atMinute(addDays(anchor, 1), minute) : sameDay;
            return [bs, bs + 30 * MIN];
        }).sort((a, b) => a[0] - b[0]);
        return { type: isDay ? 'days' : 'nights', label: isDay ? 'Days' : 'Nights', start, baseEnd, end, met, breaks, key: (isDay ? 'days' : 'nights') + '-' + ymd(start) };
    }

    // The shift running now. Handoff is 30 min after the base end (06:00 / 18:00), or the MET end (06:30 / 18:30).
    function shiftWindow(nowMs, s) {
        const now = new Date(nowMs);
        const met = !!s.met;
        const nEnd = hhmm(s.nightsEnd) ?? 330, dEnd = hhmm(s.daysEnd) ?? 1050;
        const clock = now.getHours() * 60 + now.getMinutes();
        const morning = nEnd + (met ? 60 : 30), evening = dEnd + (met ? 60 : 30);
        const isDay = clock >= morning && clock < evening;
        let anchor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (!isDay && clock < morning) anchor = addDays(anchor, -1);
        return buildShift(isDay ? 'days' : 'nights', anchor, s);
    }

    function activeShiftWindow(now, s) {
        const today = new Date(now);
        return [addDays(today, -1), today].flatMap(day =>
            ['days', 'nights'].map(type => buildShift(type, day, s)))
            .filter(win => win.start <= now && now < win.end)
            .sort((a, b) => b.start - a.start)[0];
    }

    // Any start/end in quarter hours, up to 24 h. Breaks are those of every shift the window touches.
    function customWindow(fromMs, toMs, s) {
        const q = 15 * MIN;
        const start = Math.floor(fromMs / q) * q;
        let end = Math.ceil(toMs / q) * q;
        if (end <= start) end = start + q;
        if (end > start + 24 * 60 * MIN) end = start + 24 * 60 * MIN;
        const breaks = [];
        for (let d = addDays(new Date(start), -1); d.getTime() <= end; d = addDays(d, 1)) {
            ['nights', 'days'].forEach(type => buildShift(type, d, s).breaks.forEach(b => {
                if (b[1] > start && b[0] < end && !breaks.some(x => x[0] === b[0])) breaks.push(b);
            }));
        }
        return { type: 'custom', label: 'Custom', start, baseEnd: end, end, met: false, breaks: breaks.sort((a, b) => a[0] - b[0]), key: `custom-${start}-${end}` };
    }

    const dayFromInput = v => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
    const timeFromInput = v => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : null; };
    const inputDay = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const inputTime = t => { const d = new Date(t); return `${inputDay(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

    // The window the board is set to: the live shift, a past shift, or a custom window.
    function boardWindow(view, s, nowMs) {
        let win = null;
        if (view.mode === 'shift' && dayFromInput(view.date)) win = buildShift(view.shift === 'days' ? 'days' : 'nights', dayFromInput(view.date), s);
        else if (view.mode === 'custom' && timeFromInput(view.from) != null && timeFromInput(view.to) != null) win = customWindow(timeFromInput(view.from), timeFromInput(view.to), s);
        if (!win) win = shiftWindow(nowMs, s);
        win.live = nowMs < win.end;   // still running: auto refresh, "x m ago", current LT
        return win;
    }

    function breakOverlap(a, b, win) {
        return win.breaks.reduce((sum, [bs, be]) => sum + Math.max(0, (Math.min(b, be) - Math.max(a, bs)) / MIN), 0);
    }
    const countedMins = (a, b, win) => Math.max(0, mins(a, b) - breakOverlap(a, b, win));

    // ==========================================================
    //  LMS PARSERS (work on the live page or a fetched report)
    // ==========================================================
    function parseLmsDate(text, year) {
        let raw = norm(text);
        if (!raw) return null;
        let ampm = null;
        const ap = raw.match(/\b(am|pm)\b/i);
        if (ap) { ampm = ap[1].toLowerCase(); raw = raw.replace(/\b(am|pm)\b/i, '').trim(); }
        const t = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
        if (!t) return null;
        let y, mo, da, m;
        if ((m = raw.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/))) { y = +m[1]; mo = +m[2]; da = +m[3]; }
        else if ((m = raw.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/))) { mo = +m[1]; da = +m[2]; y = +m[3]; }
        else if ((m = raw.match(/(\d{1,2})\/(\d{1,2})/))) { mo = +m[1]; da = +m[2]; y = year || new Date().getFullYear(); }
        else return null;
        let h = +t[1];
        if (ampm === 'pm' && h < 12) h += 12;
        if (ampm === 'am' && h === 12) h = 0;
        if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23) return null;
        return new Date(y, mo - 1, da, h, +t[2], +(t[3] || 0)).getTime();
    }

    const tablesIn = doc => [...doc.querySelectorAll('table')].filter(t => !t.closest('#psp-root'));
    function headCells(t) {
        let heads = [...t.querySelectorAll('thead th')];
        if (!heads.length) heads = [...t.querySelectorAll('thead td')];
        if (!heads.length) heads = [...t.querySelectorAll('tr:first-child th, tr:first-child td')];
        return heads.map(h => lower(h.textContent));
    }
    const headHas = (h, re) => h.some(x => re.test(x));

    function findActivityTable(doc) {
        const ts = tablesIn(doc);
        return ts.find(t => { const h = headCells(t); return headHas(h, /event date/) && headHas(h, /job action/) && headHas(h, /qty|quantity/) && headHas(h, /tool/); })
            || ts.find(t => { const h = headCells(t); return headHas(h, /event date/) && headHas(h, /qty|quantity/); }) || null;
    }
    function findTimeTable(doc) {
        return tablesIn(doc).find(t => { const h = headCells(t); return headHas(h, /\btitle\b/) && headHas(h, /\bstart\b/) && headHas(h, /\bend\b/) && headHas(h, /duration/); }) || null;
    }
    const bodyRows = t => [...t.querySelectorAll('tbody tr')].filter(tr => !tr.closest('thead') && tr.querySelector('td'));

    function readActivityRows(doc, year) {
        const t = findActivityTable(doc);
        if (!t) return null;
        const h = headCells(t);
        const col = re => h.findIndex(x => re.test(x));
        const c = { at: col(/event date|^date\/time$/), action: col(/job action/), unit: col(/unit type/), size: col(/size/), qty: col(/^qty$|quantity|qty/), tool: col(/tool/), ref: col(/reference/) };
        const out = [];
        bodyRows(t).forEach(tr => {
            const cells = [...tr.children].map(td => norm(td.textContent));
            const at = parseLmsDate(cells[c.at], year);
            if (at == null) return;
            const get = i => (i >= 0 ? cells[i] || '' : '');
            out.push({ at, action: get(c.action), unit: get(c.unit), size: get(c.size), qty: num(get(c.qty)), tool: get(c.tool), ref: get(c.ref) });
        });
        return out.sort((a, b) => a.at - b.at);
    }

    function parseDurationMinutes(text) {
        const t = norm(text);
        if (!t) return 0;
        const p = t.split(':').map(Number);
        if (p.length === 2 && Number.isFinite(p[0])) return p[0] + (p[1] || 0) / 60;
        if (p.length === 3) return p[0] * 60 + p[1] + (p[2] || 0) / 60;
        const n = Number(t);
        return Number.isFinite(n) ? n : 0;
    }

    function timeKind(title) {
        const t = lower(title);
        if (/on\s*clock|off\s*clock/.test(t)) return { kind: 'clock', paid: /on\s*clock/.test(t) && !/unpaid/.test(t) };
        return { kind: 'job', paid: false };
    }

    // What the Time Details parser had to work around, for ⚙ › Diagnostics.
    const parseNotes = new Set();

    function readTimeRows(doc, year) {
        const t = findTimeTable(doc);
        if (!t) return null;
        const h = headCells(t);
        const col = re => h.findIndex(x => re.test(x));
        const c = { title: col(/\btitle\b/), start: col(/\bstart\b/), end: col(/\bend\b/), dur: col(/duration/) };
        const ti = c.title >= 0 ? c.title : 0, si = c.start >= 0 ? c.start : 1, ei = c.end >= 0 ? c.end : 2, di = c.dur >= 0 ? c.dur : 3;
        const isDate = x => parseLmsDate(x, year) != null;
        // A cell that is only a date/time (an LT title that mentions a date still counts as a title)
        const onlyDate = x => isDate(x) && /^[\d\s/:.,-]+(?:[ap]\.?m\.?)?$/i.test(x);
        const out = [];
        bodyRows(t).forEach(tr => {
            const cells = [...tr.children].map(td => norm(td.textContent));
            // The header and the rows can be a column apart (an extra icon / blank cell on one side), which would
            // read the start time as the LT title. Take the shift that puts text under Title and a date under
            // Start; with the columns lined up it's 0.
            const off = [0, -1, 1, -2, 2].find(o => { const tt = cells[ti + o]; return tt && !onlyDate(tt) && isDate(cells[si + o]); });
            if (off == null) {
                if (cells.some(Boolean) && [...parseNotes].filter(n => n.startsWith('Time Details row not read')).length < 3) parseNotes.add(`Time Details row not read (columns: ${h.join(' | ')}): ${cells.join(' | ')}`);
                return;
            }
            if (off) parseNotes.add(`Time Details: rows are ${Math.abs(off)} column${Math.abs(off) === 1 ? '' : 's'} ${off > 0 ? 'right' : 'left'} of the header (${h.join(' | ')}); read by content`);
            const title = cells[ti + off];
            const start = parseLmsDate(cells[si + off], year);
            const end = parseLmsDate(cells[ei + off], year);
            out.push(Object.assign({ title, start, end: end != null && end >= start ? end : null, minutes: parseDurationMinutes(cells[di + off]) }, timeKind(title)));
        });
        return out.sort((a, b) => a.start - b.start);
    }

    // "Hours on Task: 6.20 / 7.00 (88.57%)" in the Time Details header
    function readHoursOnTask(doc) {
        const m = (doc.body ? doc.body.textContent : '').match(/Hours on Task:\s*([\d.]+)\s*\/\s*([\d.]+)/i);
        return m ? { task: +m[1], paid: +m[2] } : null;
    }

    function readIdentity(doc) {
        const body = doc.body ? (doc.body.textContent || '') : '';
        function field(label) {
            const wanted = label.toLowerCase();
            const nodes = [...doc.querySelectorAll('td,th,dt,dd,span,label,strong,b,div')];
            for (const n of nodes) {
                if (n.children.length > 1 || lower(n.textContent).replace(/:$/, '') !== wanted) continue;
                const sib = n.nextElementSibling;
                if (sib && norm(sib.textContent)) return norm(sib.textContent).split(/\s+/)[0];
            }
            const m = body.match(new RegExp(label.replace(/\s+/g, '\\s*') + '\\s*:?\\s*([A-Za-z0-9._-]+)', 'i'));
            return m ? m[1] : '';
        }
        const login = lower(field('Login'));
        const empId = field('Empl ID') || field('Employee ID');
        const badge = field('Badge') || field('Badge ID') || field('Badge Number');
        // the full text next to a "Name" label (field() keeps only the first word)
        const nameEl = [...doc.querySelectorAll('td,th,dt,dd,span,label,strong,b,div')].find(n => n.children.length <= 1 && /^(employee )?name:?$/.test(lower(n.textContent)));
        const name = nameEl && nameEl.nextElementSibling ? norm(nameEl.nextElementSibling.textContent) : '';
        return { login: /^[a-z][a-z0-9._-]{1,19}$/.test(login) ? login : '', empId: /^\d{4,}$/.test(empId) ? empId : '',
            badge: /^\d{3,}$/.test(badge) ? badge : '', name: /[a-z]/i.test(name) && name.length < 60 ? name : '' };
    }

    // functionRollup: one <table id="function-<id>"> per function. Header cells are read with their
    // colspans/rowspans so "Total > Units" is found whatever LMS's column order is.
    function rollupColumns(t) {
        const headRows = [...t.querySelectorAll('thead tr')];
        const rows = headRows.length ? headRows : [t.querySelector('tr')].filter(Boolean);
        const full = [], leaf = [], taken = [];
        rows.forEach((tr, r) => {
            taken[r] = taken[r] || new Set();
            let col = 0;
            [...tr.children].forEach(cell => {
                while (taken[r].has(col)) col++;
                const cs = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10) || 1);
                const rs = Math.max(1, parseInt(cell.getAttribute('rowspan') || '1', 10) || 1);
                const txt = lower(cell.textContent);
                for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) (taken[r + dr] = taken[r + dr] || new Set()).add(col + dc);
                for (let dc = 0; dc < cs; dc++) { full[col + dc] = ((full[col + dc] || '') + ' ' + txt).trim(); leaf[col + dc] = txt; }
                col += cs;
            });
        });
        const find = (test, from) => { for (let i = from || 0; i < full.length; i++) if (test(full[i] || '', leaf[i] || '')) return i; return -1; };
        const id = find((f, l) => /^(empl(oyee)?\s*)?id$/.test(l));
        const name = find((f, l) => /name/.test(l) && !/manager/.test(l));
        const hours = find(f => /hour/.test(f) && !/per hour|uph/.test(f));
        const unitCols = full.map((f, i) => (/\bunits?\b|\bqty\b|quantity/.test(f) && !/uph|per hour|hour/.test(f) ? i : -1)).filter(i => i >= 0);
        const totalUnits = unitCols.filter(i => /total/.test(full[i]));
        const uphCols = full.map((f, i) => (/\buph\b|per hour|rate/.test(f) ? i : -1)).filter(i => i >= 0);
        const totalUph = uphCols.filter(i => /total/.test(full[i]));
        return {
            id: id >= 0 ? id : 1, name: name >= 0 ? name : 2, hours: hours >= 0 ? hours : 4,
            units: totalUnits.length ? [totalUnits[totalUnits.length - 1]] : unitCols,
            uph: totalUph.length ? totalUph[totalUph.length - 1] : (uphCols.length === 1 ? uphCols[0] : -1),
            headerRows: headRows.length,
        };
    }

    function rollupFunctionName(t) {
        const cap = t.querySelector('caption');
        if (cap && norm(cap.textContent)) return norm(cap.textContent);
        let node = t;
        for (let depth = 0; depth < 3 && node; depth++, node = node.parentElement) {
            let sib = node.previousElementSibling;
            for (let k = 0; k < 3 && sib; k++, sib = sib.previousElementSibling) {
                if (sib.tagName === 'TABLE' || sib.querySelector('table')) break;
                const txt = norm(sib.textContent);
                if (txt && txt.length <= 80) return txt;
            }
        }
        const th = t.querySelector('thead tr th');
        if (th && (parseInt(th.getAttribute('colspan') || '1', 10) || 1) >= 4 && norm(th.textContent)) return norm(th.textContent);
        return 'Function ' + t.id.replace(/^function-/, '');
    }

    function parseRollup(doc, side, functionIds) {
        const tables = [...doc.querySelectorAll('table[id^="function-"]')];
        if (!tables.length) return null;
        const idOf = t => t.id.replace(/^function-/, '');
        let chosen = tables.filter(t => functionIds.includes(idOf(t)));
        if (!chosen.length) chosen = tables.filter(t => CONFIG.psTitle.test(rollupFunctionName(t)));
        if (!chosen.length) chosen = tables;
        const people = {}, functions = [];
        chosen.forEach(t => {
            const fn = rollupFunctionName(t);
            functions.push({ id: idOf(t), name: fn, side });
            const c = rollupColumns(t);
            const rows = [...t.querySelectorAll('tr')].filter(tr => !tr.closest('thead') && tr.querySelector('td'));
            rows.forEach(tr => {
                const cells = [...tr.children].map(td => norm(td.textContent));
                const empId = cells[c.id] || '';
                if (!empId || /^totals?$/i.test(empId) || !/\d/.test(empId)) return;
                const hours = num(cells[c.hours]);
                if (!(hours > 0)) return;
                const units = c.units.length ? c.units.reduce((s, i) => s + num(cells[i]), 0) : null;
                const p = people[empId] || (people[empId] = { empId, name: cells[c.name] || '', hours: 0, units: 0, unitsKnown: false, fns: [] });
                p.hours += hours;
                if (units != null) { p.units += units; p.unitsKnown = true; }
                if (!p.fns.includes(fn)) p.fns.push(fn);
            });
        });
        Object.values(people).forEach(p => { p.uph = p.unitsKnown && p.hours > 0 ? p.units / p.hours : null; });
        return { side, people, functions, tables: tables.length, used: chosen.length };
    }

    function mergeRollups(parts) {
        const ok = parts.filter(Boolean);
        if (!ok.length) return null;
        const out = { side: ok[0].side, people: {}, functions: [], tables: 0, used: 0 };
        ok.forEach(r => {
            out.tables += r.tables; out.used += r.used;
            r.functions.forEach(f => { if (!out.functions.some(x => x.id === f.id)) out.functions.push(f); });
            Object.values(r.people).forEach(p => {
                const q = out.people[p.empId] || (out.people[p.empId] = { empId: p.empId, name: p.name, hours: 0, units: 0, unitsKnown: false, fns: [] });
                q.hours += p.hours; q.units += p.units; q.unitsKnown = q.unitsKnown || p.unitsKnown;
                p.fns.forEach(f => { if (!q.fns.includes(f)) q.fns.push(f); });
            });
        });
        Object.values(out.people).forEach(p => { p.uph = p.unitsKnown && p.hours > 0 ? p.units / p.hours : null; });
        return out;
    }

    // ==========================================================
    //  CLASSIFIERS
    // ==========================================================
    function isPsTitle(title, ctx) {
        const t = lower(title);
        if (!t) return false;
        if (CONFIG.psTitle.test(t)) return true;
        return (ctx.psFns || []).some(f => f.lname.length > 3 && t.includes(f.lname));
    }
    function titleSide(title, ctx) {
        const t = lower(title);
        const fn = (ctx.psFns || []).find(f => f.lname.length > 3 && t.includes(f.lname));
        if (fn) return fn.side;
        if (/\bib\b|inbound/.test(t)) return 'IB';
        if (/\bob\b|outbound/.test(t)) return 'OB';
        if (/sort|uis|transfer\s*out|sideline|pack|ship/.test(t)) return 'OB';
        if (/receiv|prep|pallet|decant|apex|\bibd\b|dock|stow/.test(t)) return 'IB';
        return '';
    }
    // Which PS rate a scan feeds (fields checked one at a time so words never join across columns).
    function rowSide(r) {
        const fields = [r.tool, r.action, r.unit, r.size];
        for (const side of ['OB', 'IB']) if (fields.some(f => hasAny(f, CONFIG.rateTools[side]))) return side;
        return '';
    }
    const permNames = a => (Array.isArray(a.permission_profiles) ? a.permission_profiles : [a.permission_profile_name])
        .map(p => (typeof p === 'string' ? p : (p && p.name) || '').trim()).filter(Boolean);
    const roleSides = perms => {
        const out = [];
        if ((perms || []).some(p => CONFIG.ibRole.test(p))) out.push('IB');
        if ((perms || []).some(p => CONFIG.obRole.test(p))) out.push('OB');
        return out;
    };
    const psRoleNames = perms => (perms || []).filter(p => CONFIG.ibRole.test(p) || CONFIG.obRole.test(p) || /problem\s*solve/i.test(p));
    function zrClock(a) {
        const c = lower(a.latest_clocked);
        if (c === 'in' || c === 'on clock' || c === 'clocked in') return 'in';
        if (c === 'break' || c === 'on break') return 'break';
        return c ? 'out' : '';
    }
    const zrEmpId = a => [a.employee_id, a.employeeId, a.empl_id, a.emp_id, a.person_id].map(v => String(v == null ? '' : v).trim()).find(v => /^\d{6,}$/.test(v)) || '';
    const nameTokens = n => lower(n).split(/[^a-z]+/).filter(w => w.length > 1);
    // Roster "First Last" vs LMS "Last,First M": every Roster name word (2+) appears in the LMS name
    function nameMatch(zrName, lmsName) {
        const a = nameTokens(zrName), b = new Set(nameTokens(lmsName));
        return a.length >= 2 && a.every(w => b.has(w));
    }
    function parseWatch(text) {
        const out = [];
        String(text || '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean).forEach(s => {
            let m;
            if ((m = s.match(/^(\d{4,})\s*\(\s*([a-z][a-z0-9._-]*)\s*\)$/i))) out.push({ empId: m[1], login: m[2].toLowerCase() });
            else if ((m = s.match(/^([a-z][a-z0-9._-]*)\s*\(\s*(\d{4,})\s*\)$/i))) out.push({ empId: m[2], login: m[1].toLowerCase() });
            else if (/^\d{4,}$/.test(s)) out.push({ empId: s, login: '' });
            else if (/^[a-z][a-z0-9._-]*$/i.test(s)) out.push({ empId: '', login: s.toLowerCase() });
        });
        return out;
    }
    const prettyZone = key => {
        const k = String(key || '');
        const i = k.indexOf('_');
        return i > 0 ? { section: k.slice(0, i), zone: k.slice(i + 1) } : { section: '', zone: k };
    };

    // ==========================================================
    //  ANALYSIS (pure: takes the parsed rows, the shift window and "now")
    // ==========================================================
    function analyzeTime(rows, hot, ctx, gaps) {
        if (!rows) return { known: false };
        const { win, now } = ctx;
        const edge = Math.min(now, win.end);
        const ongoing = r => r.end == null || r.end >= now - 5 * MIN;
        const clip = r => { const a = Math.max(r.start, win.start), b = Math.min(r.end == null ? edge : r.end, edge); return b > a ? [a, b] : null; };
        const inWin = rows.filter(r => clip(r) || (r.start <= now && ongoing(r) && r.start < win.end));
        const clocks = inWin.filter(r => r.kind === 'clock' && r.paid);
        const jobs = inWin.filter(r => r.kind === 'job');
        let paid = 0, task = 0;
        clocks.forEach(r => { const c = clip(r); if (c) paid += mins(c[0], c[1]); });
        const fnMins = {};
        jobs.forEach(r => { const c = clip(r); if (c) { const m = mins(c[0], c[1]); task += m; fnMins[r.title] = (fnMins[r.title] || 0) + m; } });
        const lastJob = jobs[jobs.length - 1];
        const current = lastJob && lastJob.start <= now && ongoing(lastJob) ? lastJob : null;
        const lastClock = clocks[clocks.length - 1];
        const onClock = lastClock ? ongoing(lastClock) : (current ? true : null);
        const clockIn = clocks.length ? Math.max(win.start, clocks[0].start) : null;
        const clockOut = onClock === false && lastClock ? Math.min(lastClock.end, edge) : null;
        const psSegs = jobs.filter(r => isPsTitle(r.title, ctx)).map(clip).filter(Boolean);
        const psMins = psSegs.reduce((s, [a, b]) => s + countedMins(a, b, win), 0);
        let tot = Math.max(0, paid - task), totSource = 'Time Details';
        if (hot && hot.paid > 0) { tot = Math.max(0, (hot.paid - hot.task) * 60); totSource = 'LMS Hours on Task'; }
        return {
            known: true, onClock, clockIn, clockOut,
            clockInAt: clocks.length ? clocks[0].start : null,
            clockOutAt: onClock === false && lastClock ? lastClock.end : null,
            current: current ? current.title : '', currentSince: current ? current.start : null,
            currentIsPs: !!(current && isPsTitle(current.title, ctx)),
            lastLt: lastJob ? lastJob.title : '', lastLtEnd: lastJob && !current ? lastJob.end : null,
            psSegs, psMins, fnMins, paidMins: paid, taskMins: task, tot, totSource,
            ...totNowOf(gaps, { onClock, current, lastJob, clockIn, now, win }),
        };
    }

    // In TOT right now (live): LMS's own open uncoded gap when the page has them, else on the clock with no LT.
    function totNowOf(gaps, t) {
        if (t.now >= t.win.end) return { totNow: false, totNowSince: null };
        if (gaps) {
            const open = gaps.find(g => g.open && g.start <= t.now);
            return { totNow: !!open, totNowSince: open ? open.start : null };
        }
        const on = t.onClock === true && !t.current;
        return { totNow: on, totNowSince: on ? Math.max(t.win.start, (t.lastJob && t.lastJob.end) || t.clockIn || t.win.start) : null };
    }

    function analyzeActivity(rows, time, ctx) {
        if (!rows) return { known: false };
        const { win, now, s } = ctx;
        const goals = { IB: +s.goalIB || 110, OB: +s.goalOB || 70 };
        const inWin = rows.filter(r => r.at >= win.start && r.at <= Math.min(win.end, now + MIN));
        const clockedOut = time.known && time.onClock === false;
        const edge = Math.min(clockedOut && time.clockOut ? time.clockOut : now, win.end);
        const startAt = (time.known && time.clockIn) || win.start;

        // Idle blocks: clock-in -> first scan (minus start-up grace), scan -> scan, last scan -> now / clock-out
        const blocks = [];
        const block = (a, b, kind, grace) => {
            if (b <= a) return;
            const m = countedMins(a, b, win) - (grace || 0);
            if (m > 0) blocks.push({ start: a, end: b, mins: m, kind });
        };
        if (!inWin.length) block(startAt, edge, 'none', +s.startGrace || 0);
        else {
            if (inWin[0].at > startAt) block(startAt, inWin[0].at, 'start', +s.startGrace || 0);
            for (let i = 1; i < inWin.length; i++) block(inWin[i - 1].at, inWin[i].at, 'gap');
            block(inWin[inWin.length - 1].at, edge, clockedOut ? 'end' : 'now');
        }
        const idleMax = blocks.reduce((best, b) => (!best || b.mins > best.mins ? b : best), null);
        const last = inWin[inWin.length - 1] || null;

        // PS rate
        const ps = inWin.map(r => ({ r, side: rowSide(r) })).filter(x => x.side);
        const lastPs = ps.length ? ps[ps.length - 1].r : null;
        const ltWindows = time.known && time.psSegs.length ? time.psSegs : null;
        const windows = ltWindows || (ps.length ? [[ps[0].r.at, Math.max(edge, ps[0].r.at)]] : []);
        const inside = (at, ws) => ws.some(([a, b]) => at >= a && at <= b + MIN);
        function pace(ws) {
            const counted = ws.reduce((sum, [a, b]) => sum + countedMins(a, b, win), 0);
            const units = { IB: 0, OB: 0 };
            ps.forEach(x => { if (inside(x.r.at, ws)) units[x.side] += x.r.qty; });
            const earned = units.IB / goals.IB + units.OB / goals.OB;
            return { counted, units, earned, pct: counted >= 10 ? earned / (counted / 60) * 100 : null };
        }
        const all = pace(windows);
        const hourAgo = now - 60 * MIN;
        const recentWs = windows.map(([a, b]) => [Math.max(a, hourAgo), b]).filter(([a, b]) => b > a);
        const recent = pace(recentWs);
        let trend = null;
        if (all.pct != null && recent.counted >= 15 && recent.pct != null) {
            trend = recent.pct >= all.pct * 1.1 + 5 ? 'up' : recent.pct <= all.pct * 0.9 - 5 ? 'down' : 'flat';
        }
        const ibE = all.units.IB / goals.IB, obE = all.units.OB / goals.OB;
        return {
            known: true, scans: inWin.length,
            lastAt: last ? last.at : null, lastTool: last ? last.tool || last.action : '',
            lastPsAt: lastPs ? lastPs.at : null,
            idleMax, idleBlocks: blocks.filter(b => b.mins >= (+s.idleGapMin || 5)), idleNow: last && !clockedOut ? countedMins(last.at, now, win) : null,
            psScans: ps.length, recentPsScans: ps.filter(x => x.r.at >= now - (+s.recentPs || 30) * MIN).length,
            units: all.units, earned: all.earned, countedMins: all.counted, pct: all.pct,
            recentPct: recent.pct, trend,
            rateSource: ltWindows ? 'LT' : (ps.length ? 'scans' : ''),
            actSide: ibE || obE ? (obE > ibE ? 'OB' : 'IB') : '',
        };
    }

    function resolveSide(p, ctx) {
        const t = p.time, a = p.act;
        if (p.zr && p.zr.inPs && (p.zr.dept === 'ib' || p.zr.dept === 'ob')) return p.zr.dept.toUpperCase();
        if (t.known && t.currentIsPs) { const sd = titleSide(t.current, ctx); if (sd) return sd; }
        const ib = p.rollup.IB ? p.rollup.IB.hours : 0, ob = p.rollup.OB ? p.rollup.OB.hours : 0;
        if (ib || ob) return ob > ib ? 'OB' : 'IB';
        if (a.known && a.actSide) return a.actSide;
        const roles = roleSides(p.zr && p.zr.perms);
        if (roles.length === 1) return roles[0];
        if (p.zr && p.zr.dept === 'ob') return 'OB';
        return 'IB';
    }

    // Who is problem solving, and what's wrong. Status: fine / watch / behind (plus hidden: off-ps, off-clock).
    function evaluate(p, ctx) {
        const { now, s } = ctx;
        const live = ctx.live !== false;   // false for a finished window: judge the whole window, not "now"
        const goals = { IB: +s.goalIB || 110, OB: +s.goalOB || 70 };
        const t = p.time, a = p.act;
        p.side = resolveSide(p, ctx);
        p.goal = goals[p.side];
        p.pct = a.known ? a.pct : null;
        p.rate = p.pct != null ? p.pct / 100 * p.goal : null;
        p.tot = t.known ? t.tot : null;
        p.idleMins = a.known && a.idleMax ? a.idleMax.mins : (a.known ? 0 : null);
        const recent = a.known ? (live ? a.recentPsScans : a.psScans) : 0;
        const inPsZone = !!(p.zr && p.zr.inPs && (p.zr.clock !== 'out' || !live));
        const ltPs = t.known && (live ? t.currentIsPs : t.psMins > 0);
        const ltGrace = live && ltPs && t.currentSince != null && now - t.currentSince < (+s.recentPs || 30) * MIN;
        p.ltOk = ltPs;
        p.working = live && t.known && t.onClock !== false && a.known && a.lastAt != null && now - a.lastAt <= (+s.activeMins || 10) * MIN;
        p.totNow = live && t.known && !!t.totNow;

        let state;
        if (!p.placed) state = p.untrained ? 'untrained' : 'not-placed';   // not PS trained / LT'd into PS but placed elsewhere
        else if (p.pending) state = 'pending';    // LMS still being read
        else if (live && t.known && t.onClock === false) state = 'off-clock';
        else if (!t.known) state = 'unknown';   // Time Details couldn't be read: keep them on the board as "LT ?"
        else if (ltPs) state = recent > 0 || ltGrace ? 'ps' : 'lt-no-work';
        else if (recent > 0) state = 'no-lt';
        else if (inPsZone) state = 'board';
        else state = 'off-ps';
        p.state = state;
        p.active = !['off-clock', 'off-ps', 'not-placed', 'untrained'].includes(state);

        const issues = [];
        if (state === 'no-lt' || state === 'board') issues.push('lt');
        if (state === 'lt-no-work' || state === 'board') issues.push('work');
        if (p.pct != null && p.pct < 100) issues.push('rate');
        if (p.idleMins != null && p.idleMins >= (+s.idleFlag || 15)) issues.push('idle');
        if (p.tot != null && p.tot >= (+s.totFlag || 30)) issues.push('tot');
        const perms = p.zr && p.zr.perms;
        if (p.zr && perms && perms.length && !roleSides(perms).includes(p.side)) issues.push('role');
        p.issues = issues;
        const hard = issues.some(i => i === 'lt' || i === 'work' || i === 'idle') || (p.pct != null && p.pct < 90);
        p.status = !p.active ? 'off' : state === 'pending' ? 'pending' : !issues.length ? 'fine' : hard ? 'behind' : 'watch';
        return p;
    }

    const STATUS_RANK = { fine: 0, watch: 1, behind: 2, pending: 3, off: 4 };
    // x is a's value, y is b's; dir 1 = ascending, -1 = descending; blanks always sink to the bottom.
    const byValue = (x, y, dir) => { if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x - y) * dir; };
    function sortPeople(list, sort, dir) {
        const d = dir === -1 ? -1 : 1;
        const by = {
            // Fine first, then watch, then behind; best % to goal first inside each group
            fine: (a, b) => (STATUS_RANK[a.status] - STATUS_RANK[b.status]) || byValue(a.pct, b.pct, -1),
            // Behind first, worst % to goal first; off-PS rows stay at the bottom
            issues: (a, b) => ((a.status === 'off') - (b.status === 'off')) || (STATUS_RANK[b.status] - STATUS_RANK[a.status]) || byValue(a.pct, b.pct, 1),
            rate: (a, b) => byValue(a.pct, b.pct, -d),
            tot: (a, b) => byValue(a.tot, b.tot, -d),
            idle: (a, b) => byValue(a.idleMins, b.idleMins, -d),
            last: (a, b) => byValue(a.act.lastAt, b.act.lastAt, d),
            name: (a, b) => (a.login || a.name || '').localeCompare(b.login || b.name || '') * d,
        };
        const cmp = by[sort] || by.fine;
        return list.slice().sort((a, b) => cmp(a, b) || (a.login || a.name || '').localeCompare(b.login || b.name || ''));
    }

    function summarize(list, s, side, zrOnBoard) {
        const active = list.filter(p => p.active);
        // An Away reason (in path, learning, other assignment) takes the AA out of the rate math and the problem
        // counts; they still count in headcount and time off task.
        const counted = active.filter(p => !p.away);
        const rated = counted.filter(p => p.pct != null);
        const atRate = rated.filter(p => p.pct >= 100).length;
        const totList = active.filter(p => p.tot != null);
        const totSum = totList.reduce((x, p) => x + p.tot, 0);
        const ltCheck = counted.filter(p => p.time.known);
        return {
            headcount: active.length,
            working: active.filter(p => p.working).length,
            rated: rated.length, atRate,
            avgRate: side !== 'ALL' && rated.length ? rated.reduce((x, p) => x + p.rate, 0) / rated.length : null,
            avgPct: rated.length ? rated.reduce((x, p) => x + p.pct, 0) / rated.length : null,
            totSum, totAvg: totList.length ? totSum / totList.length : null,
            idleCount: counted.filter(p => p.issues.includes('idle')).length,
            belowRate: counted.filter(p => p.issues.includes('rate')).length,
            notLt: counted.filter(p => p.issues.includes('lt')).length,
            noWork: counted.filter(p => p.issues.includes('work')).length,
            away: active.length - counted.length,
            ltOk: ltCheck.filter(p => (p.ltOk != null ? p.ltOk : p.time.currentIsPs)).length, ltChecked: ltCheck.length,
            behind: counted.filter(p => p.status === 'behind').length,
            watch: counted.filter(p => p.status === 'watch').length,
            onBoard: zrOnBoard,
        };
    }

    // ==========================================================
    //  CANDIDATES: rollup (LT) + Roster PS zones + watch list, merged by Empl ID / login
    // ==========================================================
    // With Roster read, only PS-zone placements (and the watch list) are "placed" and get read from LMS;
    // rollup-only AAs are kept so the board can say who is LT'd into PS somewhere else.
    // trainedOf(z): true / false / null (unknown) for a Roster person; false keeps them off the board.
    function buildCandidates(rollups, zr, watch, ids, trainedOf) {
        const map = new Map();
        const gate = !!(zr && zr.people);
        const keyOf = (empId, login) => (empId ? 'e' + empId : (login && ids[login] ? 'e' + ids[login] : 'l' + login));
        const get = (empId, login) => {
            const k = keyOf(empId, login);
            let p = map.get(k);
            if (!p) { p = { key: k, empId: empId || (login && ids[login]) || '', login: login || '', name: '', sources: new Set(), rollup: { IB: null, OB: null }, zr: null, placed: false }; map.set(k, p); }
            if (login && !p.login) p.login = login;
            return p;
        };
        const rollupPeople = [];
        ['IB', 'OB'].forEach(side => {
            const r = rollups[side];
            if (!r) return;
            Object.values(r.people).forEach(e => {
                const p = get(e.empId, '');
                if (!p.name) p.name = e.name;
                p.rollup[side] = e;
                p.sources.add('LT');
                if (!gate) p.placed = true;
                if (!rollupPeople.includes(p)) rollupPeople.push(p);
            });
        });
        Object.entries(ids).forEach(([login, empId]) => { const p = map.get('e' + empId); if (p && !p.login) p.login = login; });
        if (zr && zr.people) {
            Object.values(zr.people).filter(z => z.inPs && z.clock !== 'out').forEach(z => {
                let empId = z.empId || ids[z.login] || '';
                if (!empId) {
                    const hits = rollupPeople.filter(p => !p.login && nameMatch(z.name, p.name));
                    if (hits.length === 1) empId = hits[0].empId;
                }
                const p = get(empId, z.login);
                if (!p.name) p.name = z.name;
                p.sources.add('Roster');
                if (trainedOf && trainedOf(z) === false) p.untrained = true;   // on a PS zone, no PS role
                else p.placed = true;
            });
        }
        // Rollup AAs Roster has somewhere else (a STATION, Stow, ...): link by name so the board can say where.
        if (zr && zr.people) {
            const staffed = Object.values(zr.people);
            rollupPeople.filter(p => !p.login).forEach(p => {
                const hits = staffed.filter(z => nameMatch(z.name, p.name));
                if (hits.length === 1 && !map.has('l' + hits[0].login)) p.login = hits[0].login;
            });
        }
        // LMS decides who is problem solving: anyone LT'd into PS counts, even when Roster doesn't list them; Roster
        // only keeps them off when it has them staffed somewhere else (a STATION, Stow, ...).
        if (gate) rollupPeople.forEach(p => {
            const z = p.login && zr.people[p.login];
            if (!z || z.clock === 'out') { p.placed = true; p.sources.add('LMS'); }
        });
        watch.forEach(w => { const p = get(w.empId, w.login); p.sources.add('Watch'); p.placed = true; });
        return [...map.values()];
    }

    // ==========================================================
    //  DATA SOURCES
    // ==========================================================
    function siteCode(s) { return String(s.site || CONFIG.site).trim().toUpperCase(); }
    const secs = t0 => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
    const floorQ = t => Math.floor(t / (15 * MIN)) * 15 * MIN;

    // Runs at most n jobs at once, first in first out.
    function limiter(n) {
        let active = 0;
        const queue = [];
        const next = () => {
            while (active < n && queue.length) {
                const job = queue.shift();
                active++;
                Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => { active--; next(); });
            }
        };
        return fn => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
    }

    function setWindowParams(u, win, endMs, site) {
        const st = new Date(win.start), en = new Date(endMs);
        u.searchParams.set('warehouseId', site);
        u.searchParams.set('reportFormat', 'HTML');
        u.searchParams.set('spanType', 'Intraday');
        u.searchParams.set('maxIntradayDays', '1');
        u.searchParams.set('startDateDay', ymd(en));
        u.searchParams.set('startDateIntraday', ymd(st));
        u.searchParams.set('startHourIntraday', String(st.getHours()));
        u.searchParams.set('startMinuteIntraday', String(st.getMinutes()));
        u.searchParams.set('endDateIntraday', ymd(en));
        u.searchParams.set('endHourIntraday', String(en.getHours()));
        u.searchParams.set('endMinuteIntraday', String(en.getMinutes()));
        return u;
    }
    // LMS's intraday pickers work in quarter hours, so a live end is rounded up to the next one.
    function queryEnd(win, now) {
        if (win.live === false) return win.end;
        const q = 15 * MIN;
        return Math.min(win.end, Math.ceil((now + MIN) / q) * q);
    }
    const onRoster = () => /roster\.example\.net$/.test(location.hostname);
    const lmsOrigin = () => (/^lms-portal/.test(location.hostname) ? location.origin : CONFIG.lmsOrigin);
    function employeeUrl(id, win, endMs, s, page) {
        const u = new URL('/employee/' + (page || 'activityDetails'), lmsOrigin());
        u.searchParams.set('employeeId', id);
        return setWindowParams(u, win, endMs, siteCode(s)).toString();
    }

    // Same-origin fetch on LMS; Tampermonkey cross-site request from Roster (needs @connect lms-portal.example.com).
    const lmsRequests = new Map();
    const limitLms = limiter(CONFIG.concurrency * 2);

    function lmsDoc(url) {
        if (!lmsRequests.has(url)) {
            const request = limitLms(() => fetchLmsDoc(url)).finally(() => lmsRequests.delete(url));
            lmsRequests.set(url, request);
        }
        return lmsRequests.get(url);
    }

    class LmsAuthError extends Error {
        constructor() { super('LMS sign-in needed'); }
    }

    function needsLmsSignIn(url, status) {
        if (status === 401 || status === 403) return true;
        if (!url) return false;
        const { hostname, pathname } = new URL(url);
        return /^(?:sso[\w-]*|sentry)\./i.test(hostname) || /\/(?:login|sign[-_]?in)(?:\/|$)/i.test(pathname);
    }

    async function fetchLmsDoc(url) {
        const doc = new DOMParser().parseFromString(await fetchLmsText(url), 'text/html');
        if (/^(?:sign[ -]?in|log[ -]?in|sso authentication)\b/i.test(doc.title.trim())) throw new LmsAuthError();
        return doc;
    }

    async function fetchLmsText(url) {
        let text;
        if (new URL(url).origin === location.origin) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 30000);
            try {
                const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
                if (needsLmsSignIn(res.url, res.status)) throw new LmsAuthError();
                if (!res.ok) throw new Error(`LMS answered ${res.status}`);
                text = await res.text();
            } catch (e) {
                if (controller.signal.aborted) throw new Error('LMS request timed out');
                // A sign-in redirect to another site, or no network, ends the same-origin fetch with a TypeError.
                if (e instanceof TypeError) throw new Error("LMS didn't answer (signed out or offline?). Reload LMS, then Pull again");
                throw e;
            } finally {
                clearTimeout(timer);
            }
        } else {
            const r = await gmRequest(url, 'text/html');
            if (needsLmsSignIn(r.finalUrl, r.status)) throw new LmsAuthError();
            if (r.status !== 200) throw new Error(`LMS answered ${r.status}`);
            text = r.responseText;
        }
        return text;
    }

    // LMS's Time on Task report as CSV: Empl ID, Name, Manager, on-task hours, total hours, on-task %.
    function parseCsvLine(line) {
        const out = [];
        let cur = '', q = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
            else if (ch === '"') q = true;
            else if (ch === ',') { out.push(cur); cur = ''; }
            else cur += ch;
        }
        out.push(cur);
        return out;
    }
    function parseTotReport(text) {
        const map = new Map();
        String(text || '').split(/\r?\n/).filter(l => l.trim()).slice(1).forEach(line => {
            const c = parseCsvLine(line);
            if (c.length < 6 || !/^\d+$/.test(c[0].trim())) return;
            const onTask = parseFloat(c[3]) || 0, total = parseFloat(c[4]) || 0;
            map.set(c[0].trim(), { name: c[1].trim(), manager: c[2].trim(), onTaskMins: onTask * 60, totalMins: total * 60,
                pct: parseFloat(c[5]) || 0, untrackedMins: Math.max(0, total - onTask) * 60 });
        });
        return map;
    }
    async function loadTotReport(win, endMs, s, log) {
        const u = setWindowParams(new URL('/reports/timeOnTask', lmsOrigin()), win, endMs, siteCode(s));
        u.searchParams.set('reportFormat', 'CSV');
        u.searchParams.set('maxIntradayDays', '2');
        try {
            const text = await limitLms(() => fetchLmsText(u.toString()));
            if (/^\s*</.test(text)) throw new Error('LMS sent a page, not the CSV');
            const map = parseTotReport(text);
            log(`LMS Time on Task report: ${map.size} AAs`);
            return map;
        } catch (e) { log(`LMS Time on Task report failed: ${e.message}`); return null; }
    }

    // Time Details marks each stretch with no labor code (time off task) with a firePopup(...) link; the 8th argument
    // is 'true' for an uncoded gap, and one with no end is still open: the AA is falling into TOT right now.
    function readTotGaps(html, year) {
        const gaps = [];
        let seen = false, m;
        const re = /firePopup\(([^)]*)\)/g;
        while ((m = re.exec(String(html || '')))) {
            seen = true;
            const a = m[1].split(',').map(x => x.trim().replace(/^['"]|['"]$/g, ''));
            if (a[7] !== 'true' || !a[0]) continue;
            const start = parseLmsDate(a[0], year);
            if (start == null) continue;
            const end = a[3] ? parseLmsDate(a[2], year) : null;
            gaps.push({ start, end, open: end == null });
        }
        return seen ? gaps : null;
    }

    // Caches: a finished window never changes; a live one is re-read in pieces.
    const cache = { rollup: new Map(), person: new Map(), zrHistory: new Map() };

    async function loadRollup(side, win, endMs, s, log) {
        const cfg = CONFIG.rollups[side];
        const site = siteCode(s);
        const u = setWindowParams(new URL('/reports/functionRollup', lmsOrigin()), win, endMs, site);
        u.searchParams.set('processId', cfg.processId);
        try {
            const r = parseRollup(await lmsDoc(u.toString()), side, cfg.functionIds);
            if (r) { log(`${side} rollup (intraday): ${r.used}/${r.tables} function tables, ${Object.keys(r.people).length} AAs · ${r.functions.map(f => f.name).join(', ')}`); return r; }
            log(`${side} rollup (intraday) came back without function tables; trying day span`);
        } catch (e) { log(`${side} rollup (intraday) failed: ${e.message}`); }
        // Fallback: the Day-span format LMS PS Dashboard 4.6.0 uses, for each calendar day the window touches.
        const days = [];
        for (let d = new Date(new Date(win.start).setHours(0, 0, 0, 0)); d.getTime() < endMs; d = addDays(d, 1)) days.push(d);
        const parts = await Promise.all(days.map(async d => {
            const n = addDays(d, 1);
            const url = `${lmsOrigin()}/reports/functionRollup?warehouseId=${site}&spanType=Day&startDate=${isoDay(d)}T00%3A00%3A00.000&endDate=${isoDay(n)}T00%3A00%3A00.000&reportFormat=HTML&processId=${cfg.processId}`;
            try { return parseRollup(await lmsDoc(url), side, cfg.functionIds); } catch (e) { log(`${side} rollup (day ${isoDay(d)}) failed: ${e.message}`); return null; }
        }));
        const merged = mergeRollups(parts);
        if (merged) {
            const received = parts.filter(Boolean).length;
            merged.partial = received < days.length;
            log(`${side} rollup (day span): ${received}/${days.length} days, ${merged.used}/${merged.tables} function tables, ${Object.keys(merged.people).length} AAs`);
        }
        return merged;
    }

    // The PS labor rollup is the slowest LMS report, and with Roster read it only links IDs and lists who is LT'd
    // into PS elsewhere, so a live one is reused for 10 minutes.
    const reportWindowKey = win => `${win.key}|${win.start}|${win.end}`;
    const rollupKey = (side, win, s) => `${siteCode(s)}|${side}|${reportWindowKey(win)}`;
    async function rollupFor(side, win, endMs, s, log) {
        const c = cache.rollup.get(rollupKey(side, win, s));
        if (c && (win.live === false ? c.complete : Date.now() - c.at < CONFIG.rollupTtlMs)) {
            log(`${side} rollup: reused (${Math.round((Date.now() - c.at) / MIN)} m old)`);
            return c.data;
        }
        const t0 = Date.now();
        const data = await loadRollup(side, win, endMs, s, log);
        log(`${side} rollup read in ${secs(t0)}`);
        if (data && !data.partial) cache.rollup.set(rollupKey(side, win, s), { at: Date.now(), data, complete: win.live === false });
        return data;
    }

    // Time Details + Activity Details for one AA. On a live refresh only the last 30 min of activity is re-read
    // (with a full read every 15 min to catch late scans); a finished window is read once.
    async function readPerson(p, win, endMs, s) {
        const id = p.empId || p.login;
        // Kept under the login and the Empl ID: the first pull may only know the login from Roster.
        const keys = [p.empId, p.login].filter(Boolean).map(k => `${siteCode(s)}|${reportWindowKey(win)}|${k}`);
        const c = keys.map(k => cache.person.get(k)).find(Boolean);
        if (c?.complete && win.live === false) return c.data;
        const now = Date.now();
        const year = new Date(win.start).getFullYear();
        const inc = !!(win.live && c && c.data.actRows && now - c.fullAt < CONFIG.fullReadMs);
        const actFrom = inc ? Math.max(win.start, floorQ(c.at - 30 * MIN)) : win.start;
        const [td, ad] = await Promise.all([
            lmsDoc(employeeUrl(id, win, endMs, s, 'timeDetails')).catch(e => e),
            lmsDoc(employeeUrl(id, Object.assign({}, win, { start: actFrom }), endMs, s, 'activityDetails')).catch(e => e),
        ]);
        const out = { timeRows: null, hot: null, actRows: null, identity: { login: '', empId: '' }, errors: [], incremental: inc };
        [td, ad].forEach((d, i) => {
            if (d instanceof Error) { out.errors.push(`${i ? 'Activity' : 'Time'} Details: ${d.message}`); return; }
            const idn = readIdentity(d);
            out.identity.login = out.identity.login || idn.login;
            out.identity.empId = out.identity.empId || idn.empId;
            out.identity.badge = out.identity.badge || idn.badge;
            out.identity.name = out.identity.name || idn.name;
            if (i === 0) { out.timeRows = readTimeRows(d, year); out.hot = readHoursOnTask(d); out.totGaps = readTotGaps(d.documentElement ? d.documentElement.innerHTML : '', year); if (!out.timeRows) out.errors.push('Time Details: no time table on the page'); }
            else { out.actRows = readActivityRows(d, year); if (!out.actRows) out.errors.push('Activity Details: no activity table on the page'); }
        });
        // Looked up by login: only trust the pages if LMS says it's the same person.
        if (!p.empId && out.identity.login && out.identity.login !== p.login) {
            out.errors.push(`LMS returned ${out.identity.login} for ${p.login}`);
            out.timeRows = null; out.actRows = null;
            out.identity = { login: '', empId: '' };
            out.unresolved = true;
            return out;
        }
        if (inc && out.actRows) {
            out.actRows = c.data.actRows.filter(r => r.at < actFrom).concat(out.actRows.filter(r => r.at >= actFrom));
        }
        if (win.live && c) {
            if (!out.actRows) out.actRows = c.data.actRows;
            if (!out.timeRows) { out.timeRows = c.data.timeRows; out.hot = c.data.hot; out.totGaps = c.data.totGaps; }
            if (!out.identity.login) out.identity = c.data.identity;
        }
        if (!p.empId && !out.identity.empId && !out.timeRows && !out.actRows) out.unresolved = true;
        if (!out.errors.length && out.timeRows && out.actRows) {
            const entry = { at: now, fullAt: inc ? c.fullAt : now, data: out, complete: win.live === false };
            new Set([...keys, ...[out.identity.empId, out.identity.login].filter(Boolean).map(k => `${siteCode(s)}|${reportWindowKey(win)}|${k}`)]).forEach(k => cache.person.set(k, entry));
        }
        return out;
    }

    // ---------- Roster ----------
    function isPsZone(section, zone) {
        return CONFIG.psZoneName.test(section.section_name || '') || CONFIG.psZoneName.test(zone.zone_name || '') || CONFIG.psZonePermission.test(zone.permission_profile_name || '');
    }

    // Roster answers 429 when hit too fast: back off and try again (sign-in problems aren't retried).
    async function zrGet(get, path, tries = 3) {
        for (let i = 0; ; i++) {
            try { return await get(path); } catch (e) {
                const again = !e.noRetry && (!e.status || e.status === 429 || e.status >= 500);
                if (!again || i >= tries - 1) throw e;
                await sleep((e.status === 429 ? 1500 : 600) * (i + 1));
            }
        }
    }

    // Area list and PS zones per area. Each area's layout is kept on its own for 6 h, so one busy answer from
    // Roster only costs that area until the next try, not the whole layout.
    async function zrLayout(get, building, log) {
        const now = Date.now();
        const saved = gmGet(K.zrLayout, null);
        const lay = saved && saved.v === 2 && saved.building === building ? saved : { v: 2, building, listAt: 0, areas: [] };
        if (!lay.areas.length || now - lay.listAt > CONFIG.layoutTtlMs) {
            try {
                const list = await zrGet(get, `/shared/api/${building}/get_available_areas_list/`);
                const old = new Map(lay.areas.map(a => [`${a.dept}/${a.area}`, a]));
                lay.areas = (Array.isArray(list) ? list : [])
                    .filter(a => a && a.area_name && !CONFIG.rosterSkipAreas.includes(a.area_name))
                    .map(a => {
                        const dept = String(a.department_short_name || '').toLowerCase();
                        const prev = old.get(`${dept}/${a.area_name}`);
                        return { dept, area: a.area_name, label: a.area_long_name || String(a.area_name).toUpperCase(), psKeys: prev ? prev.psKeys : [], at: prev ? prev.at : 0 };
                    });
                lay.listAt = now;
            } catch (e) {
                if (!lay.areas.length) throw e;
                if (log) log(`Roster area list failed (${e.message}); using the saved one`);
            }
        }
        const stale = lay.areas.filter(a => !a.at || now - a.at > CONFIG.layoutTtlMs);
        if (stale.length) {
            const lim = limiter(CONFIG.rosterConcurrency);
            const res = await Promise.allSettled(stale.map(a => lim(() => zrGet(get, `/layout/api/${building}/${a.dept}/${a.area}/sections_zones/`))));
            let failed = 0;
            res.forEach((r, i) => {
                if (r.status !== 'fulfilled' || !Array.isArray(r.value)) { failed++; return; }
                const a = stale[i];
                a.psKeys = [];
                r.value.forEach(section => (section.zones || []).forEach(zone => {
                    if (isPsZone(section, zone)) a.psKeys.push(`${section.section_name}_${zone.zone_name}`);
                }));
                a.at = now;
            });
            if (failed && log) log(`Roster layouts: ${failed}/${stale.length} areas didn't answer, retried next pull`);
        }
        gmSet(K.zrLayout, lay);
        return lay.areas;
    }

    const lastStaffing = {};   // last good current_staffing per area, for an area that fails on one pull
    async function loadRoster(get, building, log) {
        const layout = await zrLayout(get, building, log);
        const staffAreas = layout.filter(a => a.psKeys.length || !a.at);
        CONFIG.rosterAlwaysAreas.forEach(([dept, area]) => {
            if (staffAreas.some(a => a.dept === dept && a.area === area)) return;
            staffAreas.push(layout.find(a => a.dept === dept && a.area === area) || { dept, area, label: area.toUpperCase(), psKeys: [] });
        });
        const lim = limiter(CONFIG.rosterConcurrency);
        const res = await Promise.allSettled(staffAreas.map(a => lim(() => zrGet(get, `/roster/api/${building}/${a.dept}/${a.area}/live/current_staffing/`))));
        const people = {}, errors = [];
        let ok = 0, reused = 0;
        res.forEach((r, i) => {
            const a = staffAreas[i], id = `${building}/${a.dept}/${a.area}`;
            let data = r.status === 'fulfilled' ? r.value : null;
            if (data && (typeof data !== 'object' || Array.isArray(data))) { errors.push(`${a.label}: unexpected staffing`); data = null; }
            if (data) { lastStaffing[id] = { at: Date.now(), data }; ok++; } else {
                if (r.status !== 'fulfilled') errors.push(`${a.label}: ${(r.reason && (r.reason.status || r.reason.message)) || 'failed'}`);
                const last = lastStaffing[id];
                if (last && Date.now() - last.at < 10 * MIN) { data = last.data; reused++; }
            }
            if (!data) return;
            Object.entries(data).forEach(([key, list]) => {
                if (!Array.isArray(list)) return;
                const inPs = a.psKeys.includes(key) || CONFIG.psZoneName.test(key);
                list.forEach(x => {
                    const login = lower(x.user_id || x.login);
                    if (!login) return;
                    const z = prettyZone(key);
                    const rec = { login, name: x.employee_name || x.employee_fname || '', empId: zrEmpId(x), clock: zrClock(x), perms: permNames(x), key, section: z.section, zone: z.zone, dept: a.dept, area: a.area, areaLabel: a.label, inPs,
                        badge: String(x.badge_id || x.badgeId || x.badge || '').trim(), shiftPattern: String(x.shift_pattern || '').trim(), manager: String(x.manager_login || '').trim() };
                    const prior = people[login];
                    if (prior) rec.perms = [...new Set([...prior.perms, ...rec.perms])];
                    if (!prior || (inPs && !prior.inPs)) people[login] = rec;
                    else prior.perms = rec.perms;
                });
            });
        });
        return { at: Date.now(), building, people, errors, areas: staffAreas.length, areasOk: ok, areasReused: reused, psZones: layout.reduce((n, a) => n + a.psKeys.length, 0) };
    }

    // Roster staffing history -> who was on a PS zone during [win.start, win.end]. A record with no end ran until
    // that AA's next record (or the window end).
    function historyPeople(records, layout, win, now) {
        const psKeyArea = new Map();
        layout.forEach(a => a.psKeys.forEach(k => psKeyArea.set(k, a)));
        const areaFor = r => {
            const key = `${norm(r.section)}_${norm(r.zone)}`;
            if (psKeyArea.has(key)) return psKeyArea.get(key);
            const hay = lower([r.area, r.area_name, r.location].filter(Boolean).join(' '));
            return layout.find(a => [a.area, a.label].some(x => x && new RegExp(`(^|[^a-z0-9])${lower(x).replace(/[^a-z0-9]+/g, '.')}([^a-z0-9]|$)`).test(hay))) || null;
        };
        const byLogin = {};
        records.forEach(r => {
            const login = lower(r.associate || r.user_id || r.login);
            const start = Date.parse(r.start_time);
            if (!login || !Number.isFinite(start)) return;
            const endRaw = r.end_time || r.unstaffed_time || r.end;
            (byLogin[login] = byLogin[login] || []).push({ r, start, end: endRaw ? Date.parse(endRaw) : null });
        });
        const people = {};
        Object.entries(byLogin).forEach(([login, list]) => {
            list.sort((a, b) => a.start - b.start);
            let best = null, bestPs = null, psMins = 0;
            list.forEach((x, i) => {
                const end = Number.isFinite(x.end) ? x.end : (list[i + 1] ? list[i + 1].start : (x.r.is_active ? now : win.end));
                const overlap = Math.max(0, (Math.min(end, win.end) - Math.max(x.start, win.start)) / MIN);
                if (overlap <= 0) return;
                const section = norm(x.r.section), zone = norm(x.r.zone), key = `${section}_${zone}`;
                const inPs = psKeyArea.has(key) || [section, zone, x.r.location].some(v => CONFIG.psZoneName.test(v || ''));
                const cand = { x, overlap, inPs, section, zone, key };
                if (inPs) { psMins += overlap; if (!bestPs || overlap > bestPs.overlap) bestPs = cand; }
                if (!best || overlap > best.overlap) best = cand;
            });
            const pick = bestPs || best;
            if (!pick) return;
            const area = areaFor(pick.x.r);
            people[login] = {
                login, name: pick.x.r.associate_name || '', empId: '', clock: 'in', perms: [],
                key: pick.key, section: pick.section, zone: pick.zone || norm(pick.x.r.location),
                dept: area ? area.dept : '', area: area ? area.area : '', areaLabel: area ? area.label : (pick.x.r.area_name || ''),
                inPs: psMins > 0, psMins, history: true,
            };
        });
        return people;
    }

    // Roster staffing history for [from, to]: every placement record, all pages (one read covers a whole date range).
    async function historyFor(get, building, from, to, log, onProgress) {
        const hk = `${building}|${from}|${to}`;
        if (cache.zrHistory.has(hk)) return cache.zrHistory.get(hk);
        const t0 = Date.now();
        const layout = await zrLayout(get, building, log);
        const base = `/staffing-history/${building}/api/data/?start_time=${encodeURIComponent(inputTime(from))}&end_time=${encodeURIComponent(inputTime(to))}&status=all&page_size=200`;
        const first = await zrGet(get, base + '&page=1');
        const records = Array.isArray(first && first.results) ? first.results.slice() : [];
        const pages = Math.min(Number(first && first.total_pages) || 1, CONFIG.historyMaxPages);
        const errors = [];
        if (pages > 1) {
            const lim = limiter(CONFIG.rosterConcurrency);
            let got = 1;
            if (onProgress) onProgress(`Reading Roster staffing history: page 1/${pages}…`);
            const res = await Promise.allSettled(Array.from({ length: pages - 1 }, (_, i) => lim(() => zrGet(get, `${base}&page=${i + 2}`)
                .finally(() => { got++; if (onProgress) onProgress(`Reading Roster staffing history: page ${got}/${pages}…`); }))));
            res.forEach((r, i) => {
                if (r.status === 'fulfilled' && Array.isArray(r.value && r.value.results)) records.push(...r.value.results);
                else errors.push(`history page ${i + 2}: ${(r.reason && (r.reason.status || r.reason.message)) || 'failed'}`);
            });
        }
        const hist = { building, layout, records, pages, errors, at: Date.now() };
        if (log) log(`Roster staffing history ${ymd(from)} ${hm(from)} – ${ymd(to)} ${hm(to)}: ${records.length} records on ${pages} page(s) (${secs(t0)})${errors.length ? ' · ' + errors.join('; ') : ''}`);
        if (!errors.length && to < Date.now()) cache.zrHistory.set(hk, hist);
        return hist;
    }
    // Who was on a PS zone during one window, from history records.
    function historySnap(hist, win) {
        const people = historyPeople(hist.records, hist.layout, win, Date.now());
        return { at: hist.at, building: hist.building, people, errors: hist.errors, records: hist.records.length, pages: hist.pages, history: true, areas: hist.layout.length, areasOk: hist.layout.length, areasReused: 0 };
    }
    async function loadRosterHistory(get, building, win, log) {
        return historySnap(await historyFor(get, building, win.start, win.end, log), win);
    }

    function gmRequest(url, accept) {
        return new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest !== 'function') { reject(new Error('GM_xmlhttpRequest not granted')); return; }
            GM_xmlhttpRequest({
                method: 'GET', url, headers: { Accept: accept, 'X-Requested-With': 'XMLHttpRequest' },
                withCredentials: true, anonymous: false, timeout: 30000,
                onload: r => (r.status === 0 ? reject(new Error('blocked by Tampermonkey (allow the domain)')) : resolve(r)),
                onerror: () => reject(new Error('network error')),
                ontimeout: () => reject(new Error('timed out')),
            });
        });
    }
    async function gmJson(url) {
        const r = await gmRequest(url, 'application/json');
        if (/sso|signin|\/login/i.test(r.finalUrl || '')) throw Object.assign(new Error('Roster sign-in needed (open Roster once in this browser)'), { noRetry: true });
        if (r.status !== 200) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
        try { return JSON.parse(r.responseText); } catch (e) { throw Object.assign(new Error('Roster sent a non-JSON page (signed out?)'), { noRetry: true }); }
    }
    // Same-origin on Roster, cross-site from LMS.
    function rosterGetter() {
        if (onRoster()) {
            return path => fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(r => {
                if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
                return r.json();
            });
        }
        return path => gmJson(CONFIG.rosterOrigin + path);
    }

    async function rosterForBoard(win, s, log) {
        const building = siteCode(s).toLowerCase();
        const t0 = Date.now();
        if (win.live === false) {
            try {
                const snap = await loadRosterHistory(rosterGetter(), building, win, log);
                const onPs = Object.values(snap.people).filter(z => z.inPs).length;
                log(`Roster history: ${onPs} AAs on PS zones in this window (${secs(t0)})`);
                return { snap, status: `history · ${onPs} on PS zones` };
            } catch (e) {
                log(`Roster staffing history failed: ${e.message}`);
                return { snap: null, status: 'history unavailable', error: e.message };
            }
        }
        try {
            const snap = await loadRoster(rosterGetter(), building, log);
            if (!snap.areasOk && !snap.areasReused) throw new Error(snap.errors[0] || 'no staffing came back');
            gmSet(K.zr, snap);
            const perms = gmGet(K.perms, {}) || {};
            Object.values(snap.people).forEach(z => { if (z.perms && z.perms.length) perms[z.login] = z.perms; });
            gmSet(K.perms, perms);
            const missing = snap.areas - snap.areasOk - snap.areasReused;
            log(`Roster live: ${Object.keys(snap.people).length} staffed AAs, ${snap.areasOk}/${snap.areas} areas${snap.areasReused ? ` (+${snap.areasReused} from the last pull)` : ''}, ${snap.psZones} PS zones (${secs(t0)})${snap.errors.length ? ' · ' + snap.errors.join('; ') : ''}`);
            return { snap, status: `live · ${snap.areasOk + snap.areasReused}/${snap.areas} areas`, partial: missing > 0 };
        } catch (e) {
            const snap = gmGet(K.zr, null);
            if (snap && snap.building === building && Date.now() - snap.at < CONFIG.bridgeMaxAgeMs) {
                log(`Roster direct read failed (${e.message}); using the copy from an open Roster tab (${Math.round((Date.now() - snap.at) / MIN)} min old)`);
                return { snap, status: `from Roster tab, ${Math.round((Date.now() - snap.at) / MIN)} m old` };
            }
            log(`Roster unavailable: ${e.message}. Open any Roster roster page in another tab and it will feed this board.`);
            return { snap: null, status: 'off', error: e.message };
        }
    }

    // ==========================================================
    //  REFRESH: Roster first, then LMS per AA (area picked on the board first); rows show up as they arrive
    // ==========================================================
    let settings = Object.assign({}, DEFAULTS);
    // What the board shows: the live shift, a past shift, a custom window or a date range, and which area / AAs.
    const view = { mode: 'live', date: '', shift: 'nights', from: '', to: '', rangeFrom: '', rangeTo: '', rangeShift: 'nights', only: '', area: 'ALL', quick: 'all' };
    const state = { busy: false, queued: null, cancel: false, result: null, liveResult: null, progress: '', log: [], lastAt: 0, liveAt: 0, open: false };

    const windowFields = ['mode', 'date', 'shift', 'from', 'to', 'rangeFrom', 'rangeTo', 'rangeShift', 'only'];
    const windowSelection = () => Object.fromEntries(windowFields.map(key => [key, view[key]]));
    // "Only these AAs" is a one-off lookup: kept for the visit, not after a reload (the board would reopen on one AA).
    const keptFields = windowFields.filter(key => key !== 'only');
    const keptWindow = () => Object.fromEntries(keptFields.map(key => [key, view[key]]));
    const windowStorageKey = () => 'psp_window_' + location.hostname;
    const followsLive = () => view.mode === 'live' && !parseWatch(view.only).length;

    function loadSettings() {
        settings = Object.assign({}, DEFAULTS, gmGet(K.settings, {}) || {});
        const kept = gmGet(windowStorageKey(), {}) || {};
        keptFields.forEach(key => { if (typeof kept[key] === 'string') view[key] = kept[key]; });
    }
    function saveSettings() { gmSet(K.settings, settings); }

    const psFnsOf = rollups => [...(rollups.IB ? rollups.IB.functions : []), ...(rollups.OB ? rollups.OB.functions : [])]
        .filter(f => /[a-z]{3}/i.test(f.name) && f.name.length <= 60 && !/^function \d+$|^(total|units?|hours?|uph)$/i.test(f.name))
        .map(f => ({ lname: f.name.toLowerCase(), side: f.side }));
    const areaOf = p => (p.zr && p.zr.areaLabel) || 'Not on Roster';

    // One window: Roster (live staffing or history) -> LMS per AA -> rows. Fills o.result as it goes.
    //   o.zrRes       Roster already read (a date range reads its history once)
    //   o.lazyRollup  skip the PS labor rollup when every AA on a PS zone already has an Empl ID
    async function pullWindow(win, o) {
        const { s, log, ids, result } = o;
        const progress = o.progress || setProgress;
        const repaint = o.repaint || (() => {});
        const cancelled = o.cancelled || (() => false);
        const now = Date.now();
        const endMs = queryEnd(win, now);
        const ctxBase = { win, now: win.live ? now : Math.min(now, win.end), s, live: win.live };
        const timing = {};
        if (now < win.start) { result.notStarted = true; return result; }
        log(`Window: ${win.label} ${ymd(win.start)} ${hm(win.start)} – ${ymd(win.end)} ${hm(win.end)}${win.live ? ' (live)' : ' (history)'}`);
        progress('Reading Roster…');
        const peek = side => { const c = cache.rollup.get(rollupKey(side, win, s)); return c ? c.data : null; };
        let rollups = { IB: peek('IB'), OB: peek('OB') };
        let ctx = Object.assign({ psFns: psFnsOf(rollups) }, ctxBase);
        const tR = Date.now();
        let rollupsP = null;
        const startRollups = () => rollupsP || (rollupsP = Promise.all([rollupFor('IB', win, endMs, s, log), rollupFor('OB', win, endMs, s, log)]).then(r => { timing.rollups = secs(tR); return r; }));
        if (!o.lazyRollup) startRollups();
        const tZ = Date.now();
        const zrRes = o.zrRes || await rosterForBoard(win, s, log);
        timing.roster = o.zrRes ? 'read once for the range' : secs(tZ);
        const zr = zrRes.snap;
        Object.assign(result, { zr, gate: !!zr, zrStatus: zrRes.status, zrPartial: !!zrRes.partial });

        // PS trained = a PS role on Roster (IB PS / OB PS / UIS / RC Sort Problem Solve). History has no roles,
        // so the roles remembered from live reads are used; nobody is dropped when their roles aren't known.
        const permsCache = gmGet(K.perms, {}) || {};
        const permsKnown = !!zr && !zr.history && Object.values(zr.people).some(z => z.perms && z.perms.length);
        const trainedOf = z => {
            if (z.perms && z.perms.length) return psRoleNames(z.perms).length > 0;
            if (permsCache[z.login]) return psRoleNames(permsCache[z.login]).length > 0;
            return permsKnown ? false : null;
        };
        if (zr) Object.values(zr.people).forEach(z => {
            if ((!z.perms || !z.perms.length) && permsCache[z.login]) z.perms = permsCache[z.login];
            z.untrained = !!z.inPs && trainedOf(z) === false;
        });
        const named = [...o.watch, ...o.only];
        const keep = o.only.length ? p => o.only.some(w => (w.login && w.login === p.login) || (w.empId && w.empId === p.empId)) : () => true;
        // LMS reads, shared between the first list (Roster only) and the full one (with the rollup).
        const readLimit = limiter(CONFIG.concurrency);
        const totRepJob = loadTotReport(win, endMs, s, log);
        const byEmp = new Map(), byLogin = new Map();
        let reading = 0, done = 0;
        const tF = Date.now();
        const skipped = { timeRows: null, hot: null, actRows: null, identity: { login: '', empId: '' }, errors: ['not read: pull stopped'] };
        const analyze = p => {
            p.zr = (zr && p.login && zr.people[p.login]) || null;
            if (p.raw) { p.time = analyzeTime(p.raw.timeRows, p.raw.hot, ctx, p.raw.totGaps); p.act = analyzeActivity(p.raw.actRows, p.time, ctx); }
            else { p.time = { known: false }; p.act = { known: false }; }
            evaluate(p, ctx);
        };
        const apply = (p, data) => {
            if (data.identity.login && !p.login) p.login = data.identity.login;
            if (data.identity.empId && !p.empId) p.empId = data.identity.empId;
            if (p.login && p.empId) ids[p.login] = p.empId;
            p.raw = data; p.errors = data.errors.slice(); p.unresolved = !!data.unresolved; p.pending = false;
            analyze(p);
        };
        const readFor = p => (p.empId && byEmp.get(p.empId)) || (p.login && byLogin.get(p.login)) || null;
        const startReads = list => {
            list.forEach(p => { if (!p.placed) { p.pending = false; p.errors = []; analyze(p); } });
            const todo = list.filter(p => p.placed && !readFor(p));
            // The area picked on the board is read first.
            todo.sort((a, b) => (view.area !== 'ALL' && areaOf(b) === view.area) - (view.area !== 'ALL' && areaOf(a) === view.area));
            todo.forEach(p => {
                const job = readLimit(() => (cancelled() ? skipped : readPerson(p, win, endMs, s)));
                reading++;
                job.then(() => { done++; progress(`Reading LMS ${done}/${reading}…`); }, () => { done++; });
                if (p.empId) byEmp.set(p.empId, job);
                if (p.login) byLogin.set(p.login, job);
            });
            list.filter(p => p.placed).forEach(p => {
                const job = readFor(p);
                if (!p.raw) { p.pending = true; analyze(p); }
                job.then(data => { apply(p, data); repaint(); }, e => { p.pending = false; p.errors = [String((e && e.message) || e)]; analyze(p); repaint(); });
            });
        };

        // 1) Roster's PS zones (and the watch list) straight away, so rows show while the rollup loads.
        let people = buildCandidates({ IB: null, OB: null }, zr, named, ids, trainedOf).filter(keep);
        if (zr || named.length) {
            result.people = people;
            startReads(people);
            progress(`Reading LMS for ${people.filter(p => p.placed).length} AAs…`);
            repaint();
        }
        // 2) The PS labor rollup: links Empl IDs and lists who is LT'd into PS elsewhere (it is the roster if Roster is off).
        const needRollup = true;   // LMS is the source of who is problem solving: always read the PS labor rollup
        if (needRollup) {
            const [rIB, rOB] = await startRollups();
            rollups = { IB: rIB, OB: rOB };
            result.rollups = rollups;
            ctx = Object.assign({ psFns: psFnsOf(rollups) }, ctxBase);
            people = buildCandidates(rollups, zr, named, ids, trainedOf).filter(keep);
            result.people = people;
            startReads(people);
        }
        log(`Candidates: ${people.length} · on a PS zone ${people.filter(p => p.sources.has('Roster')).length} · watch/only ${people.filter(p => p.sources.has('Watch')).length} · LT'd into PS ${people.filter(p => p.sources.has('LT')).length}` +
            (zr ? ` · LT'd into PS, not on Roster (read) ${people.filter(p => p.sources.has('LMS')).length} · on a PS zone but not PS trained (not read) ${people.filter(p => p.untrained && !p.placed).length} · LT'd into PS but staffed elsewhere on Roster (not read) ${people.filter(p => !p.placed && !p.untrained).length}` : ' · Roster off: everyone LT\'d into PS is read'));
        repaint();
        await Promise.allSettled([...new Set([...byEmp.values(), ...byLogin.values()])]);
        await sleep(0);   // let the per-row handlers finish
        timing.lms = secs(tF);

        // 3) Merge anyone found twice (Roster login + rollup Empl ID) once LMS told us both.
        const seen = new Map();
        const merged = [];
        people.forEach(p => {
            const prior = p.empId && seen.get(p.empId);
            if (!prior) { if (p.empId) seen.set(p.empId, p); merged.push(p); return; }
            p.sources.forEach(x => prior.sources.add(x));
            prior.login = prior.login || p.login;
            prior.name = prior.name || p.name;
            prior.placed = prior.placed || p.placed;
            ['IB', 'OB'].forEach(sd => { prior.rollup[sd] = prior.rollup[sd] || p.rollup[sd]; });
            if (!prior.raw && p.raw) { prior.raw = p.raw; prior.errors = p.errors; prior.unresolved = p.unresolved; }
        });
        merged.forEach(p => {
            p.pending = false;
            analyze(p);
            if (p.unresolved) p.errors.push('Not found in LMS by login: add "EmplID (login)" to the watch list');
        });
        result.people = merged;
        result.onBoard = zr ? Object.values(zr.people).filter(z => z.inPs && !z.untrained && (z.clock !== 'out' || !win.live)).length : null;
        const totRep = await totRepJob;
        if (totRep) { result.totRep = totRep.size; merged.forEach(p => { p.totRep = (p.empId && totRep.get(p.empId)) || null; }); }
        const errs = merged.filter(p => p.errors && p.errors.length);
        if (errs.length) log(`${errs.length} AA(s) with LMS read problems: ` + errs.slice(0, 6).map(p => `${p.login || p.empId}: ${p.errors[0]}`).join(' · '));
        const inc = merged.filter(p => p.raw && p.raw.incremental).length;
        result.took = secs(now);
        log(`Pull took ${result.took}: Roster ${timing.roster}, rollups ${timing.rollups || (needRollup ? 'reused' : 'skipped')}, LMS ${timing.lms} for ${reading} AAs${inc ? ` (${inc} only re-read the last 30 min)` : ''}`);
        return result;
    }

    // Date range: every Nights / Days shift from one date to another (capped), oldest first.
    function rangeWindows(v, s, nowMs) {
        const a = dayFromInput(v.rangeFrom), b = dayFromInput(v.rangeTo);
        if (!a || !b) return { wins: [], capped: false };
        const [from, to] = a <= b ? [a, b] : [b, a];
        const types = v.rangeShift === 'both' ? ['days', 'nights'] : [v.rangeShift === 'days' ? 'days' : 'nights'];
        const wins = [];
        for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
            types.forEach(t => { const w = buildShift(t, d, s); w.live = nowMs < w.end; if (nowMs >= w.start) wins.push(w); });
        }
        return { wins: wins.slice(0, CONFIG.maxRangeShifts), capped: wins.length > CONFIG.maxRangeShifts };
    }

    async function pullRange(o) {
        const { s, log } = o;
        const now = Date.now();
        const { wins, capped } = rangeWindows(view, s, now);
        const shiftName = { nights: 'Nights', days: 'Days', both: 'Nights + Days' }[view.rangeShift] || 'Nights';
        const range = {
            type: 'range', label: 'Date range', live: false, breaks: [], shiftName,
            start: wins.length ? wins[0].start : now, end: wins.length ? wins[wins.length - 1].end : now,
            key: `range-${view.rangeFrom}-${view.rangeTo}-${view.rangeShift}`, from: view.rangeFrom, to: view.rangeTo,
        };
        const result = { win: range, range: true, at: now, people: [], shifts: [], total: wins.length, zrStatus: '', zr: null, gate: true, errors: [], loading: true };
        o.preview(result);
        if (!wins.length) { result.errors = ['No shift in that range has started yet']; return result; }
        log(`Date range ${view.rangeFrom} → ${view.rangeTo}, ${shiftName}: ${wins.length} shift(s)${capped ? ` (capped at ${CONFIG.maxRangeShifts})` : ''}`);
        // One Roster staffing-history read covers every shift in the range.
        setProgress('Reading Roster staffing history for the range…');
        let hist = null;
        try { hist = await historyFor(rosterGetter(), siteCode(s).toLowerCase(), range.start, Math.min(range.end, now), log, setProgress); } catch (e) {
            log(`Roster staffing history failed: ${e.message}. Each shift falls back to everyone LT'd into PS.`);
        }
        for (let i = 0; i < wins.length && !state.cancel; i++) {
            const w = wins[i];
            const tag = `Shift ${i + 1}/${wins.length} · ${w.label} ${md(w.start)}`;
            const zrRes = hist ? { snap: historySnap(hist, w), status: 'history' } : { snap: null, status: 'history unavailable' };
            const r = { win: w, at: Date.now(), people: [], errors: [], rollups: {}, loading: true };
            try {
                await pullWindow(w, { s, log, ids: o.ids, watch: o.watch, only: o.only, result: r, zrRes, lazyRollup: true, progress: m => setProgress(`${tag} · ${m}`), cancelled: () => state.cancel });
            } catch (e) { log(`${tag} failed: ${e.message}`); r.errors.push(e.message); }
            r.loading = false;
            result.shifts.push(r);
            result.people = aggregateShifts(result.shifts, s);
            result.zrStatus = hist ? `history · ${result.shifts.length}/${wins.length} shifts read` : 'history unavailable';
            result.gate = !!hist;
            o.preview(result);
        }
        result.stopped = result.shifts.length < wins.length;
        result.took = secs(now);
        log(`Range took ${result.took} for ${result.shifts.length}/${wins.length} shift(s)${result.stopped ? ' (stopped)' : ''}`);
        return result;
    }

    // target 'view' = what the board is set to; 'live' = the running shift (Roster badges and the PS button).
    async function refresh(target, openReport = false) {
        target = target === 'live' ? 'live' : 'view';
        if (state.busy) {
            if (target === 'view' || state.queued?.target !== 'view') state.queued = { target, openReport };
            return;
        }
        state.busy = true;
        state.cancel = false;
        const logLines = [];
        const log = msg => logLines.push(`${hm(Date.now())} ${msg}`);
        const s = { ...settings };
        const ids = gmGet(K.ids, {}) || {};
        const watch = parseWatch(s.watch);
        const only = target === 'view' ? parseWatch(view.only) : [];
        [...watch, ...only].forEach(w => { if (w.empId && w.login) ids[w.login] = w.empId; });
        const isRange = target === 'view' && view.mode === 'range';
        const isNamed = target === 'view' && only.length > 0;
        const onBoard = target === 'view' || followsLive();
        const selection = JSON.stringify(windowSelection());
        // Refreshing the window on screen keeps its rows until the new read is done; a different window (a date
        // range above all) replaces the board right away and fills in as it reads.
        const keepBoard = !!state.result && !state.result.loading && state.selection === selection;
        const reportBoard = openReport ? document.getElementById('psp-overlay') : null;
        state.readingBoard = onBoard;
        state.rangePull = onBoard && isRange;
        setProgress('Reading…');
        let result = null, paintTimer = null, failure = '';
        const preview = draft => {
            if (!onBoard || keepBoard) return;
            state.result = draft;
            render();
        };
        const repaint = () => {
            if (!onBoard || keepBoard) return;
            clearTimeout(paintTimer);
            paintTimer = setTimeout(() => preview(result), 200);
        };
        try {
            if (isNamed) {
                result = await pullNamed({ s, log, ids, only, preview });
            } else if (isRange) {
                result = await pullRange({ s, log, ids, watch, only: [], preview });
            } else {
                const now = Date.now();
                const win = target === 'live' ? shiftWindow(now, s) : boardWindow(view, s, now);
                win.live = now < win.end;
                if (!onRoster() && win.live) gmSet(K.want, now);   // asks an open Roster tab to keep a copy fresh
                result = { win, at: now, people: [], zrStatus: '', zr: null, gate: false, errors: [], rollups: {}, loading: true };
                preview(result);
                await pullWindow(win, { s, log, ids, watch, only: [], result, repaint });
                if (win.live && !result.notStarted) {
                    state.liveResult = result;
                    const active = result.people.filter(p => p.active);
                    gmSet(K.last, { at: now, behind: active.filter(p => p.status === 'behind').length, active: active.length });
                }
            }
        } catch (e) {
            failure = 'Pull failed: ' + (e && e.message ? e.message : String(e));
            log(failure);
            console.error('[PS Pulse] pull failed', e);
        } finally {
            gmSet(K.ids, ids);
            if (result) result.loading = false;
            clearTimeout(paintTimer);
            if (onBoard) {
                state.lastAt = Date.now();
                state.log = logLines;
                state.pullError = failure;
                if (result && (!failure || !keepBoard)) state.result = result;
                if (result && !failure) state.selection = selection;
                if (state.result?.loading) state.result.loading = false;
            }
            if (result && result.win && result.win.live) state.liveAt = Date.now();
            const showReport = reportBoard?.isConnected && !failure && !state.cancel && !state.queued &&
                selection === JSON.stringify(windowSelection()) && result?.cards?.length === 1 && !card.open;
            state.busy = false;
            state.cancel = false;
            state.readingBoard = false;
            state.rangePull = false;
            setProgress('');
            render();
            if (showReport) {
                const c = result.cards[0];
                openCard(c.who, { ...c, ...cardRangeOf(result) });
            }
            updateFab();
            paintBadges();
            if (state.queued) { const q = state.queued; state.queued = null; refresh(q.target, q.openReport); }
        }
    }

    // ---------- Date range: one row per AA, adding up every shift they were on a PS zone ----------
    function aggregateShifts(shifts, s) {
        const groups = [], byEmp = new Map(), byLogin = new Map();
        shifts.forEach(r => (r.people || []).forEach(p => {
            if (!p.placed) return;
            let g = (p.empId && byEmp.get(p.empId)) || (p.login && byLogin.get(p.login));
            if (!g) { g = []; groups.push(g); }
            g.push({ win: r.win, p });
            if (p.empId) byEmp.set(p.empId, g);
            if (p.login) byLogin.set(p.login, g);
        }));
        return groups.map(items => aggregatePerson(items, s));
    }

    function aggregatePerson(items, s) {
        const goals = { IB: +s.goalIB || 110, OB: +s.goalOB || 70 };
        const all = items.map(x => x.p);
        const done = items.filter(x => !x.p.pending);
        const sum = f => done.reduce((n, x) => n + (Number(f(x.p)) || 0), 0);
        const actKnown = done.filter(x => x.p.act && x.p.act.known);
        const timeKnown = done.filter(x => x.p.time && x.p.time.known);
        const units = { IB: sum(p => p.act && p.act.units && p.act.units.IB), OB: sum(p => p.act && p.act.units && p.act.units.OB) };
        const counted = sum(p => p.act && p.act.countedMins);
        const ibE = units.IB / goals.IB, obE = units.OB / goals.OB;
        const counts = { ps: 0, noLt: 0, noWork: 0, unknown: 0, off: 0, pending: items.length - done.length };
        done.forEach(x => {
            const st = x.p.state;
            if (st === 'ps') counts.ps++;
            else if (st === 'no-lt' || st === 'board') counts.noLt++;
            else if (st === 'lt-no-work') counts.noWork++;
            else if (st === 'unknown') counts.unknown++;
            else counts.off++;
        });
        const mostCommon = (list, keyFn) => {
            const n = new Map();
            list.forEach(v => { const k = keyFn(v); n.set(k, (n.get(k) || 0) + 1); });
            let best = null, bestN = 0;
            list.forEach(v => { const c = n.get(keyFn(v)); if (c > bestN) { best = v; bestN = c; } });
            return best;
        };
        const sides = all.map(p => p.side).filter(Boolean);
        const side = ibE || obE ? (obE > ibE ? 'OB' : 'IB') : (mostCommon(sides, x => x) || 'IB');
        const psZr = all.map(p => p.zr).filter(z => z && z.inPs);
        const zr = mostCommon(psZr, z => `${z.areaLabel}|${z.zone}`) || all.map(p => p.zr).find(Boolean) || null;
        const idleMax = done.map(x => (x.p.act && x.p.act.idleMax ? x.p.act.idleMax : null)).filter(Boolean).sort((a, b) => b.mins - a.mins)[0] || null;
        const last = actKnown.map(x => x.p.act).filter(a => a.lastAt != null).sort((a, b) => b.lastAt - a.lastAt)[0] || null;
        const lastPs = Math.max(...actKnown.map(x => x.p.act.lastPsAt || 0), 0) || null;
        const fnMins = {};
        timeKnown.forEach(x => Object.entries(x.p.time.fnMins || {}).forEach(([f, m]) => { fnMins[f] = (fnMins[f] || 0) + m; }));
        const pct = counted >= 10 ? (ibE + obE) / (counted / 60) * 100 : null;
        const goal = goals[side];
        const tot = sum(p => p.time && p.time.known ? p.time.tot : 0);
        const base = all.find(p => p.login) || all[0];
        const p = {
            key: 'r' + (base.empId || base.login), range: true, placed: true,
            empId: (all.find(x => x.empId) || {}).empId || '', login: base.login || '', name: (all.find(x => x.name) || {}).name || '',
            sources: new Set(all.flatMap(x => [...(x.sources || [])])), rollup: { IB: null, OB: null },
            zr, side, goal, pct, rate: pct != null ? pct / 100 * goal : null,
            tot: timeKnown.length ? tot : null, idleMins: idleMax ? idleMax.mins : (actKnown.length ? 0 : null),
            time: { known: timeKnown.length > 0, psMins: sum(x => x.time && x.time.psMins), paidMins: sum(x => x.time && x.time.paidMins), tot, current: '', fnMins, totSource: 'all shifts added up' },
            act: {
                known: actKnown.length > 0, units, earned: ibE + obE, countedMins: counted,
                psScans: sum(x => x.act && x.act.psScans), recentPsScans: sum(x => x.act && x.act.psScans),
                lastAt: last ? last.lastAt : null, lastTool: last ? last.lastTool : '', lastPsAt: lastPs, idleMax, rateSource: 'range', trend: null,
            },
            counts, shiftCount: items.length, shiftsDone: done.length,
            perShift: items.map(x => ({ win: x.win, p: x.p })),
            lastWin: items[items.length - 1].win,
            errors: [...new Set(all.flatMap(x => x.errors || []))],
            pending: done.length === 0,
        };
        const issues = [];
        if (counts.noLt) issues.push('lt');
        if (counts.noWork) issues.push('work');
        if (p.pct != null && p.pct < 100) issues.push('rate');
        if (p.idleMins != null && p.idleMins >= (+s.idleFlag || 15)) issues.push('idle');
        if (timeKnown.length && tot / timeKnown.length >= (+s.totFlag || 30)) issues.push('tot');
        if (done.some(x => x.p.issues && x.p.issues.includes('role'))) issues.push('role');
        p.issues = issues;
        p.state = p.pending ? 'pending' : counts.noLt ? 'no-lt' : counts.noWork ? 'lt-no-work' : counts.ps ? 'ps' : counts.unknown ? 'unknown' : 'off-ps';
        p.active = counts.pending > 0 || done.some(x => x.p.active);
        p.ltOk = counts.noLt === 0 && counts.ps + counts.noWork > 0;
        const hard = issues.some(i => i === 'lt' || i === 'work' || i === 'idle') || (p.pct != null && p.pct < 90);
        p.status = !p.active ? 'off' : p.pending ? 'pending' : !issues.length ? 'fine' : hard ? 'behind' : 'watch';
        return p;
    }

    // ==========================================================
    //  UI
    // ==========================================================
    const CSS = `
#psp-root{--ink:#1f2937;--mute:#6b7280;--line:#e5e7eb;--soft:#f6f8fa;--bg:#fff;--good:#15803d;--good-bg:#dcfce7;--good-bar:#86efac;--close:#1d4ed8;--close-bar:#93c5fd;--warn:#b45309;--warn-bg:#fef3c7;--warn-bar:#fcd34d;--bad:#b91c1c;--bad-bg:#fee2e2;--bad-bar:#fca5a5;--gold:#f5c400;--gold-ink:#1f2937;--accent:#2563eb;
  font:13px/1.4 "Inter",Arial,sans-serif;color:var(--ink)}
#psp-root *{box-sizing:border-box}
#psp-fab{position:fixed;right:18px;bottom:18px;z-index:2147482000;width:52px;height:52px;border-radius:50%;border:none;cursor:pointer;background:#232f3e;color:#fff;font:800 15px/1 "Inter",Arial,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3)}
#psp-fab:hover{background:#37475a}
#psp-fab.psp-fab-zr{bottom:84px}
.psp-card-badge{position:absolute;top:3px;left:50%;transform:translateX(-50%);z-index:6;font:800 11px/1.25 "Inter",Arial,sans-serif;padding:2px 6px;border-radius:5px;color:#fff;background:#6b7280;box-shadow:0 1px 4px rgba(0,0,0,.35);white-space:nowrap;cursor:default;text-align:center}
.psp-card-badge.good{background:#15803d}.psp-card-badge.close{background:#1d4ed8}.psp-card-badge.warn{background:#d97706}.psp-card-badge.bad{background:#b91c1c}
.psp-card-badge small{display:block;font-size:9.5px;font-weight:800;letter-spacing:.02em}
.psp-card-badge.psp-card-flag{outline:2px solid #fff;box-shadow:0 0 0 4px #dc2626,0 1px 4px rgba(0,0,0,.35)}
#psp-fab .psp-fab-badge{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#dc2626;color:#fff;font:800 11px/20px Arial,sans-serif}
#psp-fab.psp-ok .psp-fab-badge{background:#16a34a}
#psp-fab.psp-busy::after{content:'';position:absolute;inset:-4px;border-radius:50%;border:3px solid #ff9900;border-right-color:transparent;animation:psp-spin 1s linear infinite}
@keyframes psp-spin{to{transform:rotate(360deg)}}
.psp-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.45);display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;overflow:auto}
.psp-modal{background:var(--bg);width:min(1180px,100%);border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.35);padding:18px 20px 12px;position:relative}
.psp-head{display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap}
.psp-title{font-size:22px;font-weight:800;color:#1d4ed8;letter-spacing:-.3px;display:flex;align-items:baseline;gap:8px}
.psp-title em{font-style:normal;color:#f59e0b}
.psp-window{font-size:12px;color:var(--mute);margin-top:2px}
.psp-tabs{display:flex;gap:4px;margin-left:12px;margin-top:4px}
.psp-tab{border:1px solid var(--line);background:#fff;border-radius:16px;padding:4px 12px;font-weight:600;font-size:12px;font-family:inherit;cursor:pointer;color:var(--ink)}
.psp-tab b{margin-left:5px;color:var(--mute)}
.psp-tab.on{background:#232f3e;border-color:#232f3e;color:#fff}.psp-tab.on b{color:#fde68a}
.psp-actions{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.psp-btn{border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:7px;padding:7px 12px;font:700 13px "Inter",Arial,sans-serif;cursor:pointer;white-space:nowrap}
.psp-btn:hover{filter:brightness(.97)}
.psp-btn:disabled{opacity:.55;cursor:default}
.psp-gold{background:var(--gold);border-color:#e2b300;color:var(--gold-ink)}
.psp-icon{background:#eef0f3;padding:7px 10px}
.psp-filters{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:14px 0 10px}
.psp-check{display:flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:6px;padding:5px 10px;cursor:pointer;font-size:13px;background:#fff}
.psp-filters select,.psp-filters input[type=search]{border:1px solid var(--line);border-radius:6px;padding:6px 10px;font-size:13px;font-family:inherit;background:#fff;color:var(--ink)}
.psp-filters input[type=search]{width:220px}
.psp-tiles{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media (max-width:760px){.psp-tiles{grid-template-columns:1fr}}
.psp-tile{border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.psp-tile-top{display:flex;justify-content:space-between;align-items:baseline}
.psp-tile-label{color:#374151;font-size:13px}
.psp-tile-big{font-size:22px;font-weight:800}
.psp-meter{height:16px;background:#eef1f5;border-radius:4px;margin:8px 0 6px;position:relative;overflow:hidden}
.psp-meter i{position:absolute;left:0;top:0;bottom:0;border-radius:4px}
.psp-meter span{position:relative;font-size:10px;font-weight:700;padding-left:6px;line-height:16px;white-space:nowrap}
.psp-chips{display:flex;gap:6px;flex-wrap:wrap}
.psp-chip{font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px;background:var(--good-bg);color:var(--good)}
.psp-chip.bad{background:var(--bad-bg);color:var(--bad)}.psp-chip.warn{background:var(--warn-bg);color:var(--warn)}.psp-chip.mute{background:#eef0f3;color:#4b5563}
.psp-banner{margin:12px 0;border-radius:8px;padding:12px 16px;font-size:14px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.psp-banner b.big{font-size:20px;font-weight:800;margin:0 2px}
.psp-banner.bad{background:#fdecec;border:1px solid #f5c2c2;color:#991b1b}
.psp-banner.warn{background:#fff7e6;border:1px solid #f6d79a;color:#92400e}
.psp-banner.good{background:#ecfdf3;border:1px solid #abefc6;color:#05603a}
.psp-zones{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:4px 4px 10px;border-bottom:1px solid var(--line);color:var(--mute);font-size:12px}
.psp-zones b{color:var(--good);margin-left:3px}
.psp-zones .psp-zchip{background:#f3f4f6;border-radius:10px;padding:2px 9px;color:#374151;font-weight:600}
.psp-tablewrap{margin-top:12px;border:1px solid var(--line);border-radius:10px;overflow:auto;max-height:58vh}
.psp-table{border-collapse:collapse;width:100%;font-size:13px;min-width:1040px}
.psp-table th{position:sticky;top:0;background:#f1f4f8;text-align:left;padding:9px 10px;font-weight:700;color:#374151;border-bottom:1px solid var(--line);white-space:nowrap;z-index:1}
.psp-away-reason summary{cursor:pointer;color:var(--accent);white-space:nowrap;font-weight:600}
.psp-away-reason .psp-away{margin-top:4px}
.psp-away{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:5px;padding:4px;max-width:148px}
.psp-table th[data-sort]{cursor:pointer}.psp-table th[data-sort]:hover{color:var(--accent)}
.psp-table td{padding:8px 10px;border-bottom:1px solid #eef0f3;vertical-align:middle}
.psp-table tr.st-behind td{background:#fff6f6}
.psp-table tr.st-watch td{background:#fffcf2}
.psp-table tr.st-off td{background:#fafafa;color:#9ca3af}
.psp-table tr td:first-child{border-left:4px solid transparent}
.psp-table tr.st-fine td:first-child{border-left-color:#22c55e}
.psp-table tr.st-watch td:first-child{border-left-color:#f59e0b}
.psp-table tr.st-behind td:first-child{border-left-color:#ef4444}
.psp-table tr.st-away td{background:#f5f7fb}
.psp-who .psp-name{font-weight:800;font-size:13.5px;color:var(--ink);line-height:1.25}
.psp-who .psp-login{display:flex;align-items:center;gap:5px;margin-top:1px}
.psp-who .psp-login a[data-card]{font-weight:600;font-size:12.5px}
.psp-who .psp-roles{margin-top:3px;display:flex;flex-wrap:wrap;gap:3px}
.psp-who .psp-roles .psp-role{margin:0}
.psp-wk{display:inline-block;font-weight:800;font-size:12.5px;white-space:nowrap}
.psp-wk.on{color:#15803d}.psp-wk.idle{color:#b45309}.psp-wk.idle.bad{color:#b91c1c}.psp-wk.out{color:var(--mute)}
.psp-table td.psp-totc b{font-size:13.5px}
.psp-table td.psp-totc.t1{background:#fdeeee}.psp-table td.psp-totc.t2{background:#fbd5d5}.psp-table td.psp-totc.t3{background:#f6a8a8}
.psp-table td.psp-totc.t4{background:#dc2626;color:#fff}.psp-table td.psp-totc.t4 .psp-sub{color:#fee2e2}
.psp-table td.psp-totc.now{box-shadow:inset 4px 0 0 #dc2626}
.psp-totnow{color:#b91c1c;font-weight:800;animation:pspPulse 1.4s ease-in-out infinite}
.psp-table td.psp-totc.t4 .psp-totnow{color:#fff}
.psp-totpct.ok{color:#15803d}.psp-totpct.warn{color:#b45309}.psp-totpct.bad{color:#b91c1c;font-weight:700}
@keyframes pspPulse{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.psp-totnow{animation:none}}
.psp-popsec{margin:10px 0 4px;padding-top:8px;border-top:1px solid var(--line);font-size:11.5px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:var(--mute)}
.psp-colpick{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
.psp-table tr.st-away td:first-child{border-left-color:#94a3b8}
.psp-who a{font-weight:700;color:var(--ink);text-decoration:none}.psp-who a:hover{text-decoration:underline;color:var(--accent)}
.psp-sub{color:var(--mute);font-size:11.5px;margin-top:1px}
.psp-side{font-size:10px;font-weight:800;color:#fff;background:#64748b;border-radius:4px;padding:1px 4px;margin-left:5px;vertical-align:1px}
.psp-side.IB{background:#0f766e}.psp-side.OB{background:#1d4ed8}
.psp-role{display:inline-block;font-size:10px;font-weight:700;color:#3538cd;background:#eef4ff;border-radius:4px;padding:0 4px;margin:2px 3px 0 0}
.psp-role.bad{color:var(--bad);background:var(--bad-bg)}
.psp-pill{display:inline-block;font-size:11px;font-weight:800;border-radius:5px;padding:3px 7px;border:1px solid transparent;white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
.psp-pill.good{background:var(--good-bg);color:var(--good);border-color:#bbf7d0}
.psp-pill.bad{background:#fff;color:var(--bad);border-color:#fca5a5}
.psp-pill.warn{background:var(--warn-bg);color:var(--warn);border-color:#fde68a}
.psp-pill.mute{background:#f3f4f6;color:#6b7280}
.psp-rate{display:inline-block;font-weight:800;border-radius:5px;padding:3px 8px}
.psp-rate.good{background:var(--good-bg);color:var(--good)}.psp-rate.close{background:#dbeafe;color:var(--close)}
.psp-rate.warn{background:var(--warn-bg);color:var(--warn)}.psp-rate.bad{background:var(--bad-bg);color:var(--bad)}
.psp-bar{position:relative;height:16px;background:#eef1f5;border-radius:4px;min-width:110px;overflow:hidden}
.psp-bar i{position:absolute;left:0;top:0;bottom:0;border-radius:4px}
.psp-bar b{position:relative;font-size:10px;padding-left:6px;line-height:16px}
.good-bar{background:var(--good-bar)}.close-bar{background:var(--close-bar)}.warn-bar{background:var(--warn-bar)}.bad-bar{background:var(--bad-bar)}.mute-bar{background:#d1d5db}
.psp-na{color:#9ca3af}
.psp-flag{color:var(--bad);font-weight:700}
.psp-warnflag{color:var(--warn);font-weight:700}
.psp-empty{padding:36px;text-align:center;color:var(--mute)}
.psp-foot{display:flex;gap:10px;flex-wrap:wrap;justify-content:space-between;color:var(--mute);font-size:11.5px;padding:8px 2px 0}
.psp-progress{color:#b45309;font-weight:700}
.psp-settings{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:0 0 12px;background:var(--soft)}
.psp-set-head{display:flex;align-items:center;gap:10px;margin:0 0 10px}
.psp-set-head h4{margin:0;font-size:15px}
.psp-set-locked{font-size:11px;font-weight:700;color:#92400e;background:#fef3c7;border-radius:10px;padding:2px 9px}
.psp-set-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:12px}
.psp-set-card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 14px 10px}
.psp-set-wide{margin-top:12px}
.psp-set-card h5{margin:2px 0 4px;font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--mute)}
.psp-set-card h5 span{text-transform:none;letter-spacing:0;font-weight:500}
.psp-field{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 0;border-top:1px solid var(--line)}
.psp-set-card h5+.psp-field{border-top:0}
.psp-field-name{display:flex;flex-direction:column;font-size:13.5px;font-weight:700;color:var(--ink)}
.psp-field-name small{font-weight:400;font-size:11.5px;color:var(--mute);margin-top:1px}
.psp-unit{display:inline-flex;align-items:center;flex:none;border:1px solid #d1d5db;border-radius:6px;background:#fff}
.psp-unit:focus-within{outline:2px solid var(--accent);outline-offset:1px}
.psp-unit input{border:0;outline:0;width:58px;padding:5px 4px 5px 8px;font-size:14px;font-weight:700;font-family:inherit;text-align:right;background:transparent;color:var(--ink)}
.psp-unit-text input{width:96px;text-align:left}
.psp-unit em{font-style:normal;font-size:11.5px;font-weight:600;color:var(--mute);padding-right:8px;min-width:24px}
.psp-sched-wrap{overflow-x:auto}
.psp-sched{border-collapse:collapse;font-size:13px}
.psp-sched th{text-align:left;font-size:11.5px;font-weight:700;color:var(--mute);padding:4px 8px;background:none!important;border:0}
.psp-sched td{padding:4px 8px}
.psp-sched td:first-child{font-weight:700;padding-left:0;min-width:56px}
.psp-sched input,.psp-settings textarea{border:1px solid #d1d5db;border-radius:6px;padding:5px 8px;font-size:13px;font-family:inherit;background:#fff;color:var(--ink)}
.psp-check-row{display:flex;align-items:flex-start;gap:8px;margin-top:10px;font-size:13px;cursor:pointer}
.psp-check-row input{margin-top:3px}
.psp-check-row small{color:var(--mute);font-size:11.5px}
.psp-settings details.psp-more{margin-top:12px}
.psp-more>summary{cursor:pointer;font-weight:700;font-size:13px;color:var(--ink)}
.psp-more>summary span{font-weight:400;color:var(--mute);font-size:12px;margin-left:6px}
.psp-more>.psp-set-cards{margin-top:10px}
.psp-find{position:relative;flex:1;min-width:240px;display:flex}
.psp-find .psp-search{flex:1}
.psp-findlist{position:absolute;top:calc(100% + 4px);left:0;right:0;z-index:30;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 28px rgba(0,0,0,.18);padding:4px;max-height:340px;overflow:auto}
.psp-findlist button{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;text-align:left;border:0;background:none;padding:7px 10px;border-radius:7px;cursor:pointer;font:inherit;color:var(--ink)}
.psp-findlist button b{font-size:13.5px}.psp-findlist button span{font-size:11.5px;color:var(--mute)}
.psp-findlist button.on,.psp-findlist button:hover{background:#eef4ff}
.psp-finder{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 0 10px;border-bottom:1px solid var(--line);margin-bottom:6px}
.psp-finder .psp-find-who{flex:0 1 250px;min-width:210px}
.psp-finder .psp-find-who input{padding:7px 0}
.psp-seg{display:inline-flex;border:1px solid #d1d5db;border-radius:8px;overflow:hidden;background:#fff}
.psp-seg button{border:0;border-left:1px solid #e5e7eb;background:none;padding:7px 12px;font:inherit;font-size:13px;font-weight:600;color:var(--ink);cursor:pointer;white-space:nowrap}
.psp-seg button:first-child{border-left:0}
.psp-seg button:hover:not(.on){background:#f3f4f6}
.psp-seg button.on{background:#3b4a5c;color:#fff}
.psp-dates{display:inline-flex;align-items:center;gap:6px;color:var(--mute)}
.psp-dates input,.psp-zoom input{border:1px solid #d1d5db;border-radius:6px;padding:6px 8px;font:inherit;font-size:13px;background:#fff;color:var(--ink)}
.psp-zoom{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0 2px;font-size:13px}
.psp-tl-body{position:relative}
.tl-sel{position:absolute;top:-3px;bottom:-3px;background:rgba(59,130,246,.10);border:1.5px dashed #3b82f6;border-radius:6px;pointer-events:none;z-index:3}
.psp-tool-log td.psp-gap{color:#c2410c;font-weight:700}
.psp-tool-log td.psp-gap-big{color:#fff;background:#f97316;font-weight:800}
.psp-settings textarea{width:100%;min-height:56px;margin-top:2px;box-sizing:border-box}
.psp-settings details{margin-top:10px}
.psp-settings pre{white-space:pre-wrap;font:11px/1.45 Consolas,monospace;background:#fff;border:1px solid var(--line);border-radius:6px;padding:8px;max-height:200px;overflow:auto;margin:6px 0 0}
.psp-settings-actions{display:flex;gap:8px;margin-top:10px}
.psp-by{font-size:11px;font-weight:600;font-style:italic;color:#9ca3af;letter-spacing:0;margin-left:2px}
.psp-mode{font-size:10px;font-weight:800;border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:1px}
.psp-mode.live{background:#dcfce7;color:#15803d}.psp-mode.hist{background:#e0e7ff;color:#3730a3}
.psp-winbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px;padding:8px 10px;background:var(--soft);border:1px solid var(--line);border-radius:8px;font-size:12.5px}
.psp-winbar select,.psp-winbar input{border:1px solid #d1d5db;border-radius:6px;padding:5px 8px;font-size:13px;font-family:inherit;background:#fff;color:var(--ink)}
.psp-winbar input[data-v="only"]{flex:1;min-width:200px}
.psp-winbar [hidden]{display:none!important}
.psp-winbar .psp-btn{padding:5px 12px}
.psp-zones .psp-zchip{cursor:pointer;border:1px solid transparent;font-family:inherit;font-size:12px}
.psp-zones .psp-zchip:hover{border-color:#cbd5e1}
.psp-zones .psp-zchip.on{background:#232f3e;color:#fff}.psp-zones .psp-zchip.on b{color:#fde68a}
.psp-table tr.st-pending td{color:#9ca3af}
.psp-ext{margin-left:4px;font-size:11px;color:#9ca3af!important;text-decoration:none!important}
.psp-ext:hover{color:var(--accent)!important}
.psp-mute{color:var(--mute)}
.psp-txt-good{color:var(--good)}.psp-txt-close{color:var(--close)}.psp-txt-warn{color:var(--warn)}.psp-txt-bad{color:var(--bad)}
.psp-rc-overlay{position:fixed;inset:0;z-index:2147483100;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;overflow:auto}
.psp-rc{background:var(--bg);width:min(1240px,100%);border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.4);padding:18px 20px 12px;position:relative}
.psp-rc-who{font-size:18px;color:var(--ink);display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.psp-rc-who .psp-role{margin:0}
.psp-head .psp-rc-who{display:block}
.psp-rc-name{font-size:19px;font-weight:800;color:#fff;line-height:1.2}
.psp-rc-ids{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:4px}
.psp-rc-id{display:inline-flex;align-items:baseline;gap:5px;background:rgba(255,255,255,.1);border-radius:6px;padding:2px 8px;font-size:13px;font-weight:700;color:#fff;font-variant-numeric:tabular-nums}
.psp-rc-id small{font-size:10.5px;font-weight:600;color:#b8c2cf;text-transform:uppercase;letter-spacing:.04em}
.psp-rc-shiftline{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:6px;font-size:13px;color:#e5e7eb}
.psp-rc-shiftline .psp-rc-ps{color:#86efac;font-weight:700}
.psp-rc-shiftline .psp-rc-ps.none{color:#fca5a5}
.psp-rc-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0}
@media (max-width:900px){.psp-rc-tiles{grid-template-columns:repeat(2,1fr)}}
.psp-rc-tile{padding:10px 12px}
.psp-rc-tile .psp-tile-big{font-size:21px;margin:2px 0}
.psp-rc-tile .psp-tile-big small{font-size:12px;font-weight:700;color:var(--mute)}
.psp-rc-table tr.psp-rc-row{cursor:pointer}
.psp-rc-table tr.psp-rc-row:hover td{background:#f8fafc}
.psp-rc-table tr.psp-rc-row.open td{background:#eef4ff}
.psp-rc-detail>td{background:#fbfcfe!important;padding:12px 14px 16px!important;border-left:4px solid #93c5fd!important}
.psp-rc-heading{margin:16px 0 6px;font-size:15px}
.psp-rc-heading+.psp-tablewrap{margin-top:0}
.psp-rc-tile{border-inline-start:3px solid var(--metric)}
.psp-rc-shift{display:flex;gap:8px;align-items:center;text-align:left;font:inherit;font-weight:700;color:var(--ink);background:none;border:0;padding:0;cursor:pointer}
.psp-rc-shift:hover{text-decoration:underline;color:var(--accent)}
.psp-rc-shift:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.psp-rc-detail h4{margin:0 0 4px;font-size:14px}
.psp-rc-detail details{margin-top:12px}
.psp-rc-detail summary{cursor:pointer;font-weight:700}
.psp-rc-event{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px}
.psp-rc-events td{white-space:normal}
.psp-tool-log{max-height:360px;overflow:auto;margin-top:6px;border:1px solid var(--line);border-radius:8px}
.psp-tool-log th,.psp-tool-log td{white-space:nowrap;font-variant-numeric:tabular-nums}
.psp-tool-log tbody tr{cursor:default}
.psp-tool-log tbody tr:is(:hover,.hl) td{background:#e3edff}
.psp-tool-log tbody tr:is(:hover,.hl) td:first-child{box-shadow:inset 4px 0 0 var(--accent);font-weight:800;color:var(--accent)}
.psp-tl-track[data-lane]{cursor:crosshair}
.psp-tl-track i.hl:not(.tl-scan){outline:2px solid var(--ink);outline-offset:-2px;z-index:4}
.tl-hover.band{background:rgba(59,130,246,.14);border-left:2px solid var(--accent);border-right:2px solid var(--accent);margin-left:0;box-sizing:border-box;min-width:4px}
.psp-rc-events tbody tr[data-s]{cursor:default}
.psp-rc-events tbody tr:is(:hover,.hl) td{background:#e3edff}
.psp-rc-events tbody tr:is(:hover,.hl) td:first-child{box-shadow:inset 4px 0 0 var(--accent);font-weight:800;color:var(--accent)}
.psp-tl-track .tl-scan:is(:hover,.hl){background:var(--accent);width:4px!important;margin-left:-1px;z-index:4;box-shadow:0 0 0 2px rgba(29,78,216,.25)}
.tl-hover{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:var(--accent);pointer-events:none;z-index:6}
.tl-hover span{position:absolute;top:0;left:50%;transform:translateX(-50%);background:var(--ink);color:var(--bg);font-size:11px;font-weight:700;padding:1px 7px;border-radius:4px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,.25)}
.psp-tool-pages{display:flex;align-items:center;gap:8px;margin-top:6px}
.psp-tl{--lane-label:112px;margin:14px 0 12px}
.psp-tl-lane{display:flex;align-items:center;gap:8px;margin:4px 0}
.psp-tl-lane>b{width:var(--lane-label);font-size:11px;color:var(--mute)}
.psp-tl-track{position:relative;flex:1;height:18px;background:#eef1f5;border-radius:4px;overflow:hidden}
.psp-tl-track i,.psp-tl-key i{position:absolute;top:0;bottom:0}
.psp-tl-key i{position:static;display:inline-block;width:12px;height:10px;border-radius:2px;margin:0 4px 0 10px;vertical-align:-1px}
.tl-ps{background:#22c55e}.tl-other{background:#60a5fa}.tl-tot{background:#ef4444}.tl-scan{background:#0d9488}.psp-tl-track .tl-scan{width:2px}.tl-idle{background:#f97316}.tl-idle.tl-short{background:#fdba74}
.tl-brk{background:repeating-linear-gradient(135deg,#94a3b8 0 3px,#dbe1e8 3px 6px)}
.psp-tl-axis{position:relative;height:16px;margin-left:calc(var(--lane-label) + 8px);font-size:10px;color:var(--mute)}
.psp-tl-axis span{position:absolute;transform:translateX(-50%)}
.psp-tl-axis span:first-child{transform:none}.psp-tl-axis span:last-child{transform:translateX(-100%)}
.psp-tl-key{font-size:11px;color:var(--mute);margin:4px 0 0 var(--lane-label)}
.psp-hr{border-radius:6px;padding:4px 6px;font-size:11px;display:flex;flex-direction:column;background:#f3f4f6;border:1px solid var(--line)}
.psp-hr b{font-size:10px;color:var(--mute)}.psp-hr span{font-size:14px;font-weight:800}.psp-hr small{color:var(--mute)}.psp-hr em{font-style:normal;color:#c2410c;font-weight:700}
.psp-hr.good{background:var(--good-bg)}.psp-hr.close{background:#dbeafe}.psp-hr.warn{background:var(--warn-bg)}.psp-hr.bad{background:var(--bad-bg)}
.psp-hours-lane{align-items:stretch;margin-top:8px}
.psp-hours-lane>b{align-self:center}
.psp-hours-track{position:relative;flex:1;min-height:64px}
.psp-hours-track .psp-hr{position:absolute;top:0;bottom:0;box-sizing:border-box;overflow:hidden;padding:3px 5px;min-width:0}
.psp-hours-track .psp-hr span{font-size:13px}
.psp-hours-track .psp-hr :is(b,small,em){white-space:nowrap}
.psp-tl-key i.hr-good{background:var(--good-bg)}.psp-tl-key i.hr-close{background:#dbeafe}.psp-tl-key i.hr-warn{background:var(--warn-bg)}.psp-tl-key i.hr-bad{background:var(--bad-bg)}
.psp-tl-key i[class^="hr-"]{border:1px solid var(--line)}
@media (max-width:760px){.psp-hours-track{display:grid;grid-template-columns:repeat(auto-fill,minmax(62px,1fr));gap:4px}.psp-hours-track .psp-hr{position:static;width:auto!important}}
.psp-rc h5{margin:4px 0 6px;font-size:12.5px}
.psp-mini{border-collapse:collapse;width:100%;font-size:12px;background:#fff;border:1px solid var(--line);border-radius:8px}
.psp-mini th{background:#f6f8fa;text-align:left;padding:5px 8px;font-weight:700;color:#374151}
.psp-mini td{padding:5px 8px;border-top:1px solid #eef0f3;vertical-align:top}
.psp-segs{margin-top:10px;display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.psp-segs h5{width:100%}
.psp-seg{font-size:11px;background:#e0ecff;color:#1e3a8a;border-radius:4px;padding:2px 6px}
.psp-seg.ps{background:var(--good-bg);color:var(--good)}
.psp-toast{position:absolute;top:12px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;border-radius:8px;padding:7px 14px;font-weight:700;font-size:12px;z-index:5}
/* ---- streamlined top: dark header, one toolbar, six tiles, Associates pills ---- */
#psp-root .psp-modal>.psp-head,#psp-root .psp-rc>.psp-head{margin:-18px -20px 14px;padding:14px 20px;background:#1b2b3d;border-radius:14px 14px 0 0;color:#fff;align-items:center;gap:16px}
.psp-head .psp-title{color:#fff;font-size:24px;align-items:center;gap:10px}
.psp-head .psp-title em{color:#f5c400}
.psp-head .psp-by{color:#b8c2cf;border-left:1px solid #4b5b6e;padding-left:10px;margin-left:2px;font-size:12px}
.psp-head .psp-window{color:#e5e7eb;font-size:14px;margin-top:6px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.psp-head .psp-mode{margin:0;font-size:11px;padding:2px 8px}
.psp-head .psp-tabs{margin:0;padding-left:16px;border-left:1px solid #4b5b6e;align-self:stretch;align-items:center;gap:8px}
.psp-head .psp-tab{background:#fff;border:2px solid #fff;color:#1f2937;font-size:13px;padding:4px 14px;font-weight:800;border-radius:16px}
.psp-head .psp-tab b{color:#1f2937}
.psp-head .psp-tab.on{background:transparent;border-color:#f5c400;color:#f5c400}.psp-head .psp-tab.on b{color:#f5c400}
.psp-btn{display:inline-flex;align-items:center;gap:6px}
#psp-root .psp-btn[hidden]{display:none}
.psp-head .psp-icon{background:#eef0f3;border-color:#eef0f3;color:#1f2937;padding:8px 10px}
.psp-head .psp-gold{padding:8px 14px}
.psp-head .psp-rc-who{color:#fff}
.psp-head .psp-rc-who .psp-by{border:0;padding-left:0}
.psp-ico{flex:none;display:block}
.psp-toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 14px;padding:10px 12px;background:#f8fafc;border:1px solid var(--line);border-radius:10px}
.psp-select select{appearance:none;-webkit-appearance:none;border:1px solid #d1d5db;border-radius:8px;padding:9px 36px 9px 14px;font-size:14px;font-weight:700;font-family:inherit;color:var(--ink);cursor:pointer;
  background:#fff url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%23374151' stroke-width='2.2' stroke-linecap='round'><path d='m6 9 6 6 6-6'/></svg>") no-repeat right 12px center}
.psp-chipbtn{display:inline-flex;align-items:center;gap:8px;border:1px solid #d1d5db;border-radius:8px;padding:8px 12px;background:#fff;font-size:14px;font-weight:600;font-family:inherit;color:var(--ink);cursor:pointer;white-space:nowrap}
.psp-chipbtn:hover{border-color:#94a3b8}
.psp-chipbtn b{background:#232f3e;color:#fff;border-radius:9px;padding:0 6px;font-size:11px}
.psp-chipbtn b:empty{display:none}
.psp-vsep{width:1px;align-self:stretch;background:#d1d5db;margin:2px 2px}
.psp-search{flex:1;min-width:220px;display:flex;align-items:center;gap:8px;border:1px solid #d1d5db;border-radius:8px;padding:0 12px;background:#fff;color:#6b7280}
.psp-search input{border:0;outline:0;flex:1;padding:9px 0;font-size:14px;font-family:inherit;background:transparent;color:var(--ink)}
.psp-pop{position:relative}
.psp-popbox{position:absolute;top:calc(100% + 6px);left:0;z-index:20;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:14px;min-width:320px;display:flex;flex-direction:column;gap:10px}
.psp-popbox.right{left:auto;right:0;min-width:230px}
.psp-popbox[hidden],.psp-popbox [hidden]{display:none!important}
.psp-popbox label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:#374151}
.psp-popbox label span{font-weight:400;color:var(--mute)}
.psp-popbox input,.psp-popbox select{border:1px solid #d1d5db;border-radius:6px;padding:6px 8px;font-size:13px;font-family:inherit;color:var(--ink);background:#fff}
.psp-popbox .psp-row{display:flex;gap:10px;flex-wrap:wrap}
.psp-popbox .psp-row>label{flex:1;min-width:130px}
.psp-popbox .psp-check{border:0;padding:3px 0;flex-direction:row;align-items:center;font-weight:600;font-size:13px;background:none}
.psp-popnote{font-size:12px;color:var(--mute)}
#psp-root .psp-tiles{grid-template-columns:repeat(6,1fr);gap:12px}
@media (max-width:1100px){#psp-root .psp-tiles{grid-template-columns:repeat(3,1fr)}}
@media (max-width:640px){#psp-root .psp-tiles{grid-template-columns:repeat(2,1fr)}}
.psp-tiles .psp-tile{border-radius:12px;padding:12px 14px;box-shadow:0 1px 3px rgba(15,23,42,.06);background:#fff;min-width:0}
.psp-tile-head{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:#374151}
.psp-tile-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;flex-wrap:wrap}
.psp-big{font-size:28px;font-weight:800;line-height:1.15;margin-top:6px}
.psp-tile-row .psp-big{margin-top:0;font-size:22px}
.psp-bigchip{display:inline-block;font-size:22px;font-weight:800;border-radius:8px;padding:2px 12px;white-space:nowrap}
.psp-bigchip.good{background:var(--good-bg);color:var(--good)}.psp-bigchip.gold{background:#fde68a;color:#78350f}
.psp-bigchip.bad{background:var(--bad-bg);color:var(--bad)}.psp-bigchip.mute{background:#eef0f3;color:#6b7280}
.psp-mini-bar{height:10px;background:#eef1f5;border-radius:5px;overflow:hidden;margin-top:10px}
.psp-mini-bar i{display:block;height:100%;border-radius:5px;background:#f5c400}
.psp-tiles .psp-chips{margin-top:8px}
.psp-chip.gold{background:#fef3c7;color:#92400e}.psp-chip.gray{background:#eef0f3;color:#374151;padding:3px 12px}
#psp-banner .psp-banner{border-radius:10px;padding:12px 18px;font-size:15px;align-items:center;gap:0;margin:14px 0 10px}
.psp-bword{display:inline-flex;align-items:center;gap:8px;font-weight:800;font-size:17px;padding-right:18px}
.psp-bseg{display:inline-flex;align-items:baseline;gap:8px;padding:0 18px;border-left:1px solid rgba(127,29,29,.25)}
.psp-banner.good .psp-bseg{border-left-color:rgba(5,96,58,.25)}.psp-banner.warn .psp-bseg{border-left-color:rgba(146,64,14,.25)}
.psp-btail{margin-left:auto;font-size:12px;opacity:.75}
.psp-assoc{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:16px 0 8px}
.psp-assoc h3{margin:0;display:flex;align-items:center;gap:8px;font-size:18px;color:var(--ink)}
.psp-qpills{display:flex;gap:8px;flex-wrap:wrap}
.psp-qpill{border:1px solid #d1d5db;background:#fff;border-radius:8px;padding:6px 12px;font-size:13px;font-weight:600;font-family:inherit;color:var(--ink);cursor:pointer}
.psp-qpill b{margin-left:8px}
.psp-qpill.on{background:#3b4a5c;border-color:#3b4a5c;color:#fff}
#psp-root[data-theme="dark"]{
  color-scheme:dark;
  --ink:#e6edf7;--mute:#a6b5c9;--line:#34445a;--soft:#1b283a;--bg:#131e2e;
  --good:#a0efbe;--good-bg:#153b32;--good-bar:#27784e;
  --close:#aacdff;--close-bar:#335e91;
  --warn:#ffda89;--warn-bg:#49371c;--warn-bar:#825e25;
  --bad:#ffb4b4;--bad-bg:#4b2832;--bad-bar:#884051;--accent:#9ac5ff;
  --field:#222f42;--selected:#2b4566;--blue-bg:#203957;
}
#psp-root[data-theme="dark"] :is(.psp-overlay,.psp-rc-overlay){background:#060c16b8}
#psp-root[data-theme="dark"] :is(.psp-modal,.psp-rc){outline:1px solid var(--line)}
#psp-root[data-theme="dark"] :is(.psp-toolbar,.psp-settings,.psp-tile,.psp-popbox,.psp-mini,.psp-mini th){background:var(--soft)}
#psp-root[data-theme="dark"] :is(.psp-btn:not(.psp-gold),.psp-head .psp-tab:not(.on),.psp-chipbtn,.psp-search,.psp-qpill:not(.on),.psp-zchip:not(.on),.psp-check,.psp-unit,.psp-sched input,.psp-settings textarea,.psp-settings pre,.psp-winbar input,.psp-winbar select,.psp-popbox input,.psp-popbox select,.psp-select select){
  background-color:var(--field);border-color:var(--line);color:var(--ink)
}
#psp-root[data-theme="dark"] .psp-select select{appearance:auto;background-image:none;padding-right:14px}
#psp-root[data-theme="dark"] .psp-head .psp-tab:not(.on) b{color:var(--mute)}
#psp-root[data-theme="dark"] :is(.psp-tile-label,.psp-tile-head,.psp-popbox label,.psp-mini th,.psp-table th){color:var(--ink)}
#psp-root[data-theme="dark"] :is(.psp-table th,.psp-meter,.psp-bar,.psp-mini-bar,.psp-tl-track,.psp-hr:not(.good,.close,.warn,.bad)){background:var(--field)}
#psp-root[data-theme="dark"] :is(.psp-table td,.psp-mini td){border-bottom-color:var(--line);border-top-color:var(--line)}
#psp-root[data-theme="dark"] .psp-table tr.st-behind td{background:#342531}
#psp-root[data-theme="dark"] .psp-table tr.st-watch td{background:#342d23}
#psp-root[data-theme="dark"] .psp-table tr.st-away td{background:var(--soft)}
#psp-root[data-theme="dark"] .psp-wk.on{color:var(--good)}
#psp-root[data-theme="dark"] .psp-wk.idle{color:var(--warn)}
#psp-root[data-theme="dark"] .psp-wk.idle.bad,#psp-root[data-theme="dark"] .psp-totnow{color:var(--bad)}
#psp-root[data-theme="dark"] .psp-table td.psp-totc.t1{background:#3a2229}
#psp-root[data-theme="dark"] .psp-table td.psp-totc.t2{background:#55262f}
#psp-root[data-theme="dark"] .psp-table td.psp-totc.t3{background:#7a2c36}
#psp-root[data-theme="dark"] .psp-table td.psp-totc.t4{background:#b91c1c;color:#fff}
#psp-root[data-theme="dark"] :is(.psp-totpct.ok){color:var(--good)}
#psp-root[data-theme="dark"] :is(.psp-totpct.warn){color:var(--warn)}
#psp-root[data-theme="dark"] :is(.psp-totpct.bad){color:var(--bad)}
#psp-root[data-theme="dark"] .tl-scan{background:#2dd4bf}
#psp-root[data-theme="dark"] .tl-brk{background:repeating-linear-gradient(135deg,#64748b 0 3px,#334155 3px 6px)}
#psp-root[data-theme="dark"] .psp-table :is(tr.st-off,tr.st-pending) td{background:var(--soft);color:var(--mute)}
#psp-root[data-theme="dark"] .psp-rc-row:hover td{background:var(--soft)}
#psp-root[data-theme="dark"] .psp-rc-row.open td{background:var(--selected)}
#psp-root[data-theme="dark"] .psp-rc-detail>td{background:var(--soft)!important;border-left-color:var(--accent)!important}
#psp-root[data-theme="dark"] :is(.psp-pill.mute,.psp-chip.mute,.psp-chip.gray,.psp-bigchip.mute){background:var(--field);color:var(--mute)}
#psp-root[data-theme="dark"] .psp-tl-key i.hr-close{background:var(--blue-bg)}
#psp-root[data-theme="dark"] .psp-set-card{background:var(--bg)}
#psp-root[data-theme="dark"] :is(.psp-seg,.psp-dates input,.psp-zoom input){background-color:var(--field);border-color:var(--line);color:var(--ink)}
#psp-root[data-theme="dark"] .psp-seg button{border-left-color:var(--line)}
#psp-root[data-theme="dark"] .psp-seg button:hover:not(.on){background:var(--soft)}
#psp-root[data-theme="dark"] .psp-seg button.on{background:var(--selected);color:#fff}
#psp-root[data-theme="dark"] .psp-findlist{background:var(--soft);border-color:var(--line)}
#psp-root[data-theme="dark"] :is(.psp-findlist button.on,.psp-findlist button:hover){background:var(--selected)}
#psp-root[data-theme="dark"] .psp-tool-log td.psp-gap{color:var(--warn)}
#psp-root[data-theme="dark"] :is(.psp-tool-log,.psp-rc-events) tbody tr:is(:hover,.hl) td{background:var(--selected)}
#psp-root[data-theme="dark"] .psp-set-locked{background:var(--warn-bg);color:var(--warn)}
#psp-root[data-theme="dark"] :is(.psp-hr.close,.psp-rate.close,.psp-role:not(.bad),.psp-seg:not(.ps),.psp-mode.hist){background:var(--blue-bg);color:var(--close)}
#psp-root[data-theme="dark"] :is(.psp-chip.gold,.psp-bigchip.gold){background:var(--warn-bg);color:var(--warn)}
#psp-root[data-theme="dark"] :is(.psp-progress,.psp-hr em){color:var(--warn)}
#psp-root[data-theme="dark"] :is(.psp-mode.live,.psp-banner.good){background:var(--good-bg);color:var(--good);border-color:var(--good-bar)}
#psp-root[data-theme="dark"] .psp-banner.warn{background:var(--warn-bg);color:var(--warn);border-color:var(--warn-bar)}
#psp-root[data-theme="dark"] :is(.psp-banner.bad,.psp-pill.bad){background:var(--bad-bg);color:var(--bad);border-color:var(--bad-bar)}
#psp-root[data-theme="dark"] .psp-pill.good{border-color:var(--good-bar)}
#psp-root[data-theme="dark"] .psp-pill.warn{border-color:var(--warn-bar)}
#psp-root[data-theme="dark"] .psp-bseg{border-left-color:var(--line)}
#psp-root[data-theme="dark"] .mute-bar{background:#47566d}
#psp-root[data-theme="dark"] :focus-visible{outline:2px solid var(--accent);outline-offset:2px}

`;

    // Line icons (24px grid, drawn with currentColor)
    const ICON = (() => {
        const svg = d => `<svg class="psp-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
        return {
            file: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>'),
            download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'),
            refresh: svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'),
            gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.1 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
            x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
            cal: svg('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
            chev: svg('<path d="m6 9 6 6 6-6"/>'),
            search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
            filter: svg('<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>'),
            target: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'),
            bars: svg('<path d="M5 20v-5M11 20V10M17 20V4"/>'),
            clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
            users: svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>'),
            pause: svg('<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>'),
            shield: svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>'),
            alert: svg('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
            check: svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>'),
            moon: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
            sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
        };
    })();
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const t12 = t => { const d = new Date(t); const h = d.getHours(); return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`; };
    const mday = t => { const d = new Date(t); return `${MONTHS[d.getMonth()]} ${d.getDate()}`; };
    const mdy = t => `${mday(t)}, ${new Date(t).getFullYear()}`;
    const spanText = (a, b) => (ymd(a) === ymd(b) ? `${mdy(a)} · ${t12(a)} – ${t12(b)}` : `${mdy(a)} · ${t12(a)} – ${mday(b)} ${t12(b)}`);
    const SHIFT_NAMES = { both: 'Nights + Days', nights: 'Nights', days: 'Days' };
    // Quick filters on the Associates row
    const issue = k => p => !p.away && p.issues.includes(k);
    const QUICK = { all: () => true, working: p => !!p.working, rate: issue('rate'), idle: issue('idle'), lt: issue('lt'), work: issue('work'), tot: p => !!p.totNow, away: p => !!p.away };

    // Board columns, in order; Filters ▾ › Columns turns them on and off (the Problem Solver column always shows).
    const COLS = [['zone', 'Zone'], ['who', 'Problem Solver'], ['working', 'Working'], ['lt', 'LT'], ['work', 'PS work'], ['rate', 'Rate'],
        ['goal', 'vs Goal'], ['tot', 'TOT'], ['last', 'Last scan'], ['idle', 'Idle (max)'], ['away', 'Away reason']];
    const hiddenCols = s => new Set(String(s.hideCols || '').split(',').map(x => x.trim()).filter(x => x && x !== 'who'));
    // LMS names are "Last,First M"; Roster's are "First Last"
    const displayName = n => {
        const t = norm(n);
        if (!t.includes(',')) return t;
        const [last, rest] = t.split(',');
        return `${(rest || '').trim().split(/\s+/)[0]} ${last.trim()}`.trim();
    };

    const STATE_LABEL = {
        ps: ['PS ✓', 'good'], 'lt-no-work': ['NOT PSing', 'bad'], 'no-lt': ['NO LT', 'bad'], board: ['NO LT', 'bad'],
        unknown: ['LT ?', 'mute'], 'off-ps': ['Off PS', 'mute'], 'off-clock': ['Off clock', 'mute'],
        'not-placed': ['Not on PS board', 'mute'], untrained: ['Not PS trained', 'mute'], pending: ['reading…', 'mute'], noshift: ['No shift found', 'mute'], unread: ['LMS unread', 'warn'],
    };
    const pctClass = p => (p == null ? 'mute' : p >= 100 ? 'good' : p >= 90 ? 'close' : p >= 75 ? 'warn' : 'bad');
    const shortTitle = t => { const parts = norm(t).split(/[♦◆|>]+/).map(x => x.trim()).filter(Boolean); return parts[parts.length - 1] || norm(t); };

    function ensureRoot() {
        let root = document.getElementById('psp-root');
        if (!root) {
            root = document.createElement('div');
            root.id = 'psp-root';
            root.dataset.theme = gmGet('psp_theme', 'light') === 'dark' ? 'dark' : 'light';
            document.body.appendChild(root);
            const st = document.createElement('style');
            st.textContent = CSS;
            document.head.appendChild(st);
        }
        return root;
    }

    function syncThemeButtons() {
        const root = ensureRoot();
        const dark = root.dataset.theme === 'dark';
        const label = dark ? 'Light mode' : 'Dark mode';
        root.querySelectorAll('[data-act="theme"], [data-cact="theme"]').forEach(button => {
            button.innerHTML = dark ? ICON.sun : ICON.moon;
            button.title = label;
            button.setAttribute('aria-label', label);
        });
    }

    function toggleTheme() {
        const root = ensureRoot();
        root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
        gmSet('psp_theme', root.dataset.theme);
        syncThemeButtons();
    }

    function setProgress(msg) {
        state.progress = msg;
        const el = document.getElementById('psp-progress');
        if (el) el.textContent = msg;
        const stop = document.querySelector('#psp-overlay [data-act="stop"]');
        if (stop) stop.hidden = !state.rangePull;
        const fab = document.getElementById('psp-fab');
        if (fab) fab.classList.toggle('psp-busy', !!state.busy);
    }

    function updateFab() {
        const fab = document.getElementById('psp-fab');
        if (!fab) return;
        fab.classList.toggle('psp-busy', !!state.busy);
        const last = gmGet(K.last, null);
        const badge = fab.querySelector('.psp-fab-badge');
        const fresh = last && Date.now() - last.at < 15 * MIN;
        badge.hidden = !fresh;
        if (fresh) {
            badge.textContent = last.behind ? String(last.behind) : '✓';
            fab.classList.toggle('psp-ok', !last.behind);
            fab.title = `PS Pulse: ${last.active} PS on the floor, ${last.behind} behind (as of ${hm(last.at)})`;
        }
    }

    function mountFab() {
        const root = ensureRoot();
        if (document.getElementById('psp-fab')) return;
        const b = document.createElement('button');
        b.id = 'psp-fab';
        b.type = 'button';
        b.innerHTML = 'PS<span class="psp-fab-badge" hidden></span>';
        b.title = 'PS Pulse: Problem Solve rates, TOT, idle and LT';
        b.addEventListener('click', openBoard);
        root.appendChild(b);
        updateFab();
    }

    function openBoard() {
        if (state.open) return;
        state.open = true;
        const root = ensureRoot();
        const o = document.createElement('div');
        o.className = 'psp-overlay';
        o.id = 'psp-overlay';
        o.innerHTML = `
<div class="psp-modal" role="dialog" aria-label="PS Pulse">
  <div class="psp-head">
    <div>
      <div class="psp-title"><span>PS <em>Pulse</em></span><span class="psp-by">made by Jonathan Roa · v${VERSION}</span></div>
      <div class="psp-window" id="psp-window"></div>
    </div>
    <div class="psp-tabs" id="psp-tabs"></div>
    <div class="psp-actions">
      <button class="psp-btn psp-gold" data-act="copy">${ICON.file}Copy for manager</button>
      <button class="psp-btn psp-gold" data-act="csv">${ICON.download}CSV</button>
      <button class="psp-btn psp-gold" data-act="refresh">${ICON.refresh}Refresh</button>
      <button class="psp-btn psp-icon" data-act="theme" title="Dark mode" aria-label="Dark mode"></button>
      <button class="psp-btn psp-icon" data-act="settings" title="Settings">${ICON.gear}</button>
      <button class="psp-btn psp-icon" data-act="close" title="Close (Esc)">${ICON.x}</button>
    </div>
  </div>
  <div class="psp-toolbar">
    <div class="psp-select"><select data-v="mode" title="Which time window to pull">
      <option value="live">Current Shift</option><option value="shift">Past Shift</option><option value="custom">Custom</option><option value="range">Date Range</option>
    </select></div>
    <div class="psp-pop">
      <button class="psp-chipbtn" id="psp-winchip" data-pop="psp-winpop" title="Dates, shift and AAs to pull">${ICON.cal}<span id="psp-wintext"></span>${ICON.chev}</button>
      <div class="psp-popbox" id="psp-winpop" hidden>
        <div data-for="live" class="psp-popnote">The shift running now. Refreshes itself every few minutes while the board is open.</div>
        <div data-for="shift" class="psp-row"><label>Date<input type="date" data-v="date"></label><label>Shift<select data-v="shift"><option value="nights">Nights</option><option value="days">Days</option></select></label></div>
        <div data-for="custom" class="psp-row"><label>From<input type="datetime-local" data-v="from"></label><label>To <span>(up to 24 h)</span><input type="datetime-local" data-v="to"></label></div>
        <div data-for="range" class="psp-row"><label>From<input type="date" data-v="rangeFrom"></label><label>To<input type="date" data-v="rangeTo"></label><label>Shifts<select data-v="rangeShift"><option value="nights">Nights</option><option value="days">Days</option><option value="both">Both</option></select></label></div>
        <label>Only these AAs <span>(report card; read straight from LMS, no Roster)</span><input type="text" data-v="only" placeholder="logins or Empl IDs, comma separated"></label>
      </div>
    </div>
    <button class="psp-btn psp-gold" data-act="pull">Pull</button>
    <button class="psp-btn" data-act="stop" hidden title="Stop after the shift being read">■ Stop</button>
    <span class="psp-vsep"></span>
    <div class="psp-find"><label class="psp-search">${ICON.search}<input type="search" id="psp-q" placeholder="Find an AA: login, name, Empl ID or zone" autocomplete="off" aria-label="Find an AA" aria-controls="psp-findlist"></label>
      <div class="psp-findlist" id="psp-findlist" role="listbox" aria-label="Associates found" hidden></div></div>
    <div class="psp-pop">
      <button class="psp-chipbtn" id="psp-filtbtn" data-pop="psp-filtpop">${ICON.filter}Filters<b id="psp-filtn"></b>${ICON.chev}</button>
      <div class="psp-popbox right" id="psp-filtpop" hidden>
        <label class="psp-check"><input type="checkbox" data-f="onlyRate"> Only below rate</label>
        <label class="psp-check"><input type="checkbox" data-f="onlyIdle"> <span id="psp-idle-label">Only idle 15m+</span></label>
        <label class="psp-check"><input type="checkbox" data-f="onlyLt"> Only LT / PS issues</label>
        <label class="psp-check"><input type="checkbox" data-f="showOff"> Show off PS</label>
        <div class="psp-popsec">Columns</div>
        <div class="psp-colpick">${COLS.map(([k, l]) => `<label class="psp-check"><input type="checkbox" data-colpick="${k}"${k === 'who' ? ' disabled' : ''}> ${l}</label>`).join('')}</div>
      </div>
    </div>
    <div class="psp-select"><select data-f="sort" title="Order">
      <option value="fine">Fine first</option><option value="issues">Issues first</option>
      <option value="rate">Rate</option><option value="idle">Idle</option><option value="tot">TOT</option>
      <option value="last">Last scan</option><option value="name">Name</option>
    </select></div>
  </div>
  <div id="psp-settings" class="psp-settings" hidden></div>
  <div class="psp-tiles" id="psp-tiles"></div>
  <div id="psp-banner"></div>
  <div class="psp-assoc" id="psp-assoc"></div>
  <div id="psp-zones" class="psp-zones"></div>
  <div class="psp-tablewrap" id="psp-table"></div>
  <div class="psp-foot"><span id="psp-foot"></span><span id="psp-progress" class="psp-progress"></span></div>
</div>`;
        root.appendChild(o);
        syncThemeButtons();
        o.addEventListener('click', e => {
            if (e.target === o) { closeBoard(); return; }
            // a click outside a popover closes it
            if (!e.target.closest('.psp-pop')) closePops();
            if (!e.target.closest('.psp-away-reason')) o.querySelectorAll('.psp-away-reason[open]').forEach(d => { d.open = false; });
        });
        o.querySelectorAll('[data-pop]').forEach(btn => btn.addEventListener('click', () => {
            const box = document.getElementById(btn.dataset.pop);
            const show = box.hidden;
            closePops();
            box.hidden = !show;
        }));
        o.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => onAction(b.dataset.act)));
        o.querySelectorAll('[data-colpick]').forEach(inp => {
            inp.checked = !hiddenCols(settings).has(inp.dataset.colpick);
            inp.addEventListener('change', () => {
                const hide = hiddenCols(settings);
                if (inp.checked) hide.delete(inp.dataset.colpick); else hide.add(inp.dataset.colpick);
                settings.hideCols = [...hide].join(',');
                saveSettings();
                render();
            });
        });
        o.querySelectorAll('[data-f]').forEach(inp => {
            if (inp.type === 'checkbox') inp.checked = !!settings[inp.dataset.f];
            else inp.value = settings[inp.dataset.f];
            inp.addEventListener('change', () => {
                const f = inp.dataset.f;
                settings[f] = inp.type === 'checkbox' ? inp.checked : inp.value;
                if (f === 'sort') settings.sortDir = 1;
                saveSettings(); render();
            });
        });
        o.querySelector('#psp-table').addEventListener('click', e => {
            const link = e.target.closest('[data-card]');
            if (link) {
                e.preventDefault();
                cardFromRow(state.result?.people.find(p => p.key === link.dataset.card));
                return;
            }
            const th = e.target.closest('th[data-sort]');
            if (!th) return;
            const k = th.dataset.sort;
            if (settings.sort === k) settings.sortDir = -settings.sortDir;
            else { settings.sort = k; settings.sortDir = 1; }
            saveSettings();
            render();
        });
        o.querySelector('#psp-table').addEventListener('change', e => {
            const select = e.target.closest('[data-away]');
            const r = state.result;
            if (!select || !r || r.range) return;
            const p = r.people.find(person => person.key === select.dataset.away);
            if (!p) return;
            const key = awayReasonKey(r.win, settings);
            const reasons = gmGet(key, {});
            for (const id of awayReasonIds(p)) {
                if (Object.hasOwn(awayReasons, select.value)) reasons[id] = select.value;
                else delete reasons[id];
            }
            gmSet(key, reasons);
            select.blur();
            select.closest('details').open = false;
            render();
        });
        // The board redraws every 30 s and on each refresh; an open Away picker holds the table until it closes
        // (or for 2 minutes), then the table catches up.
        const tableBox = o.querySelector('#psp-table');
        tableBox.addEventListener('toggle', e => {
            if (!e.target.matches || !e.target.matches('.psp-away-reason')) return;
            if (e.target.open) { if (!state.editAt) state.editAt = Date.now(); }
            else { state.editAt = 0; setTimeout(render, 0); }
        }, true);
        tableBox.addEventListener('focusout', e => { if (e.target.matches && e.target.matches('select.psp-away')) setTimeout(render, 0); });
        // Find an AA: typing filters the board and lists matches (on the board, seen before, or any login / Empl ID
        // straight from LMS); Enter or a click opens that AA's report card.
        const q = o.querySelector('#psp-q');
        const findList = o.querySelector('#psp-findlist');
        let picks = [], active = 0;
        const closeFind = () => { findList.hidden = true; picks = []; };
        const markActive = () => findList.querySelectorAll('[data-find]').forEach((b, i) => { b.classList.toggle('on', i === active); b.setAttribute('aria-selected', String(i === active)); });
        const showFind = () => {
            picks = findSuggestions(q.value);
            active = 0;
            findList.innerHTML = picks.map((x, i) => `<button type="button" role="option" data-find="${i}"><b>${esc(x.label)}</b><span>${esc(x.sub)}</span></button>`).join('');
            findList.hidden = !picks.length;
            markActive();
        };
        const choose = i => { const x = picks[i]; if (!x) return; closeFind(); q.blur(); x.open(); };
        q.addEventListener('input', () => { render(); showFind(); });
        q.addEventListener('focus', () => { if (q.value.trim()) showFind(); });
        // Close a moment after leaving the box (so a click on a pick lands first), unless focus came back meanwhile
        q.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== q) closeFind(); }, 150));
        q.addEventListener('keydown', e => {
            if (findList.hidden) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length; markActive(); }
            else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
        });
        findList.addEventListener('mousedown', e => e.preventDefault());
        findList.addEventListener('click', e => { const b = e.target.closest('[data-find]'); if (b) choose(+b.dataset.find); });
        // Window: defaults to the shift before the live one.
        const live = shiftWindow(Date.now(), settings);
        const prev = live.type === 'nights' ? buildShift('days', new Date(live.start), settings) : buildShift('nights', addDays(new Date(live.start), -1), settings);
        if (!view.date) { view.date = inputDay(prev.start); view.shift = prev.type; }
        if (!view.from) { view.from = inputTime(prev.start); view.to = inputTime(prev.end); }
        if (!view.rangeTo) { view.rangeTo = inputDay(prev.start); view.rangeFrom = inputDay(addDays(new Date(prev.start), -6)); view.rangeShift = prev.type; }
        const showFor = () => o.querySelectorAll('[data-for]').forEach(el => { el.hidden = el.dataset.for !== view.mode; });
        o.querySelectorAll('[data-v]').forEach(inp => {
            inp.value = view[inp.dataset.v];
            inp.addEventListener('change', () => {
                view[inp.dataset.v] = inp.value.trim();
                gmSet(windowStorageKey(), keptWindow());
                showFor();
                // The chip's label changes when the popover closes, not now: a change event can land in the
                // middle of a click on Pull, and a longer label would slide the button out from under it.
                if (inp.dataset.v === 'mode') {
                    if (view.mode === 'live') { closePops(); refresh(); }
                    else { closePops(); document.getElementById('psp-winpop').hidden = false; }   // pick the dates next
                }
            });
            if (inp.dataset.v === 'only') inp.addEventListener('keydown', e => { if (e.key === 'Enter') { view.only = inp.value.trim(); onAction('pull'); } });
        });
        showFor();
        document.addEventListener('keydown', escClose);
        render();
        if ((!state.busy || !state.readingBoard) && (!state.result || state.selection !== JSON.stringify(windowSelection()) ||
            (followsLive() && Date.now() - state.lastAt > 60e3))) refresh();
    }

    function closePops() {
        document.querySelectorAll('#psp-overlay .psp-popbox').forEach(b => { b.hidden = true; });
        const t = document.getElementById('psp-wintext');
        if (t) t.textContent = windowChipText(settings);
    }

    // What the window chip in the toolbar says.
    function windowChipText(s) {
        let t;
        if (view.mode === 'shift') { const d = dayFromInput(view.date); t = d ? `${mday(d)} · ${view.shift === 'days' ? 'Days' : 'Nights'}` : 'Pick a date'; }
        else if (view.mode === 'custom') { const a = timeFromInput(view.from), b = timeFromInput(view.to); t = a != null && b != null ? `${mday(a)} ${t12(a)} → ${mday(b)} ${t12(b)}` : 'Pick start and end'; }
        else if (view.mode === 'range') { const a = dayFromInput(view.rangeFrom), b = dayFromInput(view.rangeTo); t = a && b ? `${mday(a)} → ${mday(b)} · ${SHIFT_NAMES[view.rangeShift] || 'Nights'}` : 'Pick dates'; }
        else { const w = shiftWindow(Date.now(), s); t = `${mday(w.start)} · ${t12(w.start)} – ${t12(w.end)}`; }
        const n = parseWatch(view.only).length;
        return n ? `${t} · ${n} AA${n === 1 ? '' : 's'}` : t;
    }

    function shiftHeaderLabel(win) {
        if (win.type !== 'nights') return win.label;
        const start = new Date(win.start);
        const weekday = start.getDay();
        if (weekday < 3) return 'FHN';
        if (weekday > 3) return 'BHN';

        // FHN worked Wednesday, Nov 25, 2026. Count calendar weeks so DST doesn't shift the rotation.
        const shiftDay = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
        const weeks = (shiftDay - Date.UTC(2026, 10, 25)) / (7 * 864e5);
        return weeks % 2 === 0 ? 'FHN' : 'BHN';
    }

    // The window line in the dark header: badge first, then what was pulled.
    // One short line: badge, then date and shift. The exact window and the breaks are in its tooltip.
    function headerWindow(r, win, live) {
        const badge = (cls, t) => `<span class="psp-mode ${cls}">${t}</span>`;
        const rangeText = w => { const a = dayFromInput(w.from), b = dayFromInput(w.to); return a && b ? `${mday(a)} – ${mday(b)} · ${esc(w.shiftName)}` : esc(w.shiftName || ''); };
        const day = w => `${DAY_NAMES[new Date(w.start).getDay()]} ${mday(w.start)} · ${esc(w.type === 'custom' ? `${t12(w.start)} – ${t12(w.end)}` : shiftHeaderLabel(w))}`;
        if (r && r.named) return `${badge('hist', 'AAs · LMS')}<span>${r.range ? rangeText(win) : day(win)} · ${esc(r.named.join(', '))}</span>`;
        if (r && r.range) return `${badge('hist', 'RANGE')}<span>${rangeText(win)} · ${r.shifts.length}/${r.total} shifts</span>`;
        return `${badge(live ? 'live' : 'hist', live ? 'LIVE' : 'HISTORY')}<span>${day(win)}</span>`;
    }
    function headerTip(win) {
        if (win.type === 'range') return '';
        const breaks = win.breaks.length ? `\nScheduled breaks: ${win.breaks.map(([a, b]) => `${t12(a)} – ${t12(b)}`).join(', ')}` : '';
        return `${spanText(win.start, win.end)}${breaks}`;
    }

    function escClose(e) {
        if (e.key !== 'Escape') return;
        const open = document.querySelector('#psp-overlay .psp-popbox:not([hidden])');
        if (open) closePops(); else closeBoard();
    }
    function closeBoard() {
        state.open = false;
        const o = document.getElementById('psp-overlay');
        if (o) o.remove();
        document.removeEventListener('keydown', escClose);
    }

    function toast(msg) {
        const m = document.querySelector('#psp-overlay .psp-modal');
        if (!m) return;
        const t = document.createElement('div');
        t.className = 'psp-toast';
        t.textContent = msg;
        m.appendChild(t);
        setTimeout(() => t.remove(), 1800);
    }

    function onAction(act) {
        if (act === 'theme') toggleTheme();
        else if (act === 'close') closeBoard();
        else if (act === 'refresh' || act === 'pull') {
            // Read the window fields as they are now: a field still being typed in hasn't sent its change yet.
            document.querySelectorAll('#psp-overlay [data-v]').forEach(inp => { view[inp.dataset.v] = inp.value.trim(); });
            if (act === 'pull') { view.area = 'ALL'; view.quick = 'all'; closePops(); }
            gmSet(windowStorageKey(), keptWindow());
            refresh('view', act === 'pull');
        }
        else if (act === 'stop') { state.cancel = true; toast('Stopping after the shift being read…'); }
        else if (act === 'settings') toggleSettings();
        else if (act === 'copy') copyForManager();
        else if (act === 'csv') downloadCsv();
    }

    // side + area = the people the tiles and the table are about; shown = after the filters and search.
    function viewPeople() {
        const r = state.result;
        if (!r) return { sideAll: [], all: [], shown: [] };
        const side = settings.side;
        const reasons = r.range ? {} : gmGet(awayReasonKey(r.win, settings), {}) || {};
        r.people.forEach(p => { p.away = r.range ? '' : awayReasonOf(p, reasons) || ''; });
        const q = lower((document.getElementById('psp-q') || {}).value || '');
        const sideAll = r.people.filter(p => side === 'ALL' || p.side === side);
        const all = view.area === 'ALL' ? sideAll : sideAll.filter(p => areaOf(p) === view.area);
        let shown = all.filter(p => settings.showOff || p.active || (p.sources && p.sources.has('Only')));
        if (settings.onlyRate) shown = shown.filter(QUICK.rate);
        if (settings.onlyIdle) shown = shown.filter(QUICK.idle);
        if (settings.onlyLt) shown = shown.filter(p => !p.away && (p.issues.includes('lt') || p.issues.includes('work') || p.issues.includes('role')));
        if (view.quick !== 'all' && QUICK[view.quick]) shown = shown.filter(QUICK[view.quick]);
        if (q) shown = shown.filter(p => [p.login, p.name, p.empId, p.zr && p.zr.zone, areaOf(p), p.time.current].some(x => lower(x).includes(q)));
        return { sideAll, all, shown: sortPeople(shown, settings.sort, settings.sortDir) };
    }

    const tableMarkup = new WeakMap();
    const pickingReason = table => {
        const el = document.activeElement;
        const open = !!table.querySelector('.psp-away-reason[open]') || !!(el && el.matches && el.matches('select.psp-away') && table.contains(el));
        if (!open) { state.editAt = 0; return false; }
        // The 2 minutes start when a picker is first seen open (its toggle event can come after the next redraw).
        if (!state.editAt) state.editAt = Date.now();
        return Date.now() - state.editAt < 2 * MIN;
    };

    function render() {
        if (!state.open) return;
        const r = state.result, s = settings;
        const $ = id => document.getElementById(id);
        const table = $('psp-table');
        if (!table) return;
        const showTable = html => {
            if (tableMarkup.get(table) === html || pickingReason(table)) return;
            table.innerHTML = html;
            tableMarkup.set(table, html);
        };
        const win = (r && r.win) || boardWindow(view, s, Date.now());
        const live = win.live !== false;
        $('psp-wintext').textContent = windowChipText(s);
        const nf = ['onlyRate', 'onlyIdle', 'onlyLt', 'showOff'].filter(k => s[k]).length;
        $('psp-filtn').textContent = nf ? String(nf) : '';
        $('psp-window').innerHTML = headerWindow(r, win, live);
        $('psp-window').title = headerTip(win);
        const stop = document.querySelector('#psp-overlay [data-act="stop"]');
        if (stop) stop.hidden = !state.rangePull;
        $('psp-idle-label').textContent = `Only idle ${s.idleFlag}m+`;
        $('psp-progress').textContent = state.progress;
        const sortSel = document.querySelector('#psp-overlay [data-f="sort"]');
        if (sortSel) sortSel.value = s.sort;

        const people = r ? r.people : [];
        const inArea = p => view.area === 'ALL' || areaOf(p) === view.area;
        const count = side => people.filter(p => p.active && inArea(p) && (side === 'ALL' || p.side === side)).length;
        $('psp-tabs').innerHTML = ['IB', 'OB', 'ALL'].map(sd => `<button class="psp-tab ${s.side === sd ? 'on' : ''}" data-side="${sd}">${sd === 'ALL' ? 'All' : sd}<b>${count(sd)}</b></button>`).join('');
        $('psp-tabs').querySelectorAll('[data-side]').forEach(b => b.addEventListener('click', () => { settings.side = b.dataset.side; saveSettings(); render(); }));

        if (!r || (r.loading && !people.length && !(r.range && r.shifts.length))) {
            $('psp-assoc').innerHTML = '';
            $('psp-tiles').innerHTML = '';
            $('psp-banner').innerHTML = '';
            $('psp-zones').innerHTML = '';
            showTable(`<div class="psp-empty">${esc(state.progress || state.pullError || 'Reading Roster and LMS…')}</div>`);
            $('psp-foot').textContent = '';
            return;
        }
        if (r.notStarted) {
            $('psp-tiles').innerHTML = ''; $('psp-banner').innerHTML = ''; $('psp-zones').innerHTML = ''; $('psp-assoc').innerHTML = '';
            showTable(`<div class="psp-empty">${esc(win.label)} starts at ${hm(win.start)}. Nothing to track yet.</div>`);
            $('psp-foot').textContent = '';
            return;
        }
        const { sideAll, all, shown } = viewPeople();
        const zrOnBoard = r.zr ? Object.values(r.zr.people).filter(z => z.inPs && !z.untrained && (z.clock !== 'out' || !live) && (view.area === 'ALL' || z.areaLabel === view.area) && (s.side === 'ALL' || (z.dept === 'ob' ? 'OB' : 'IB') === s.side)).length : null;
        const sum = summarize(all, s, s.side, zrOnBoard);
        // Six tiles
        const ibN = all.filter(p => p.active && p.side === 'IB').length, obN = all.filter(p => p.active && p.side === 'OB').length;
        const atPct = sum.rated ? Math.round(sum.atRate / sum.rated * 100) : null;
        const avgPct = sum.avgPct != null ? Math.round(sum.avgPct) : null;
        const goalChip = s.side === 'ALL' ? `IB ${s.goalIB} · OB ${s.goalOB} UPH` : `Goal ${s.side === 'OB' ? s.goalOB : s.goalIB} UPH${sum.avgRate != null ? ` · avg ${Math.round(sum.avgRate)}` : ''}`;
        const tile = (icon, label, body) => `<div class="psp-tile"><div class="psp-tile-head">${ICON[icon]}<span>${label}</span></div>${body}</div>`;
        $('psp-tiles').innerHTML = [
            tile('target', 'At rate', `<div class="psp-tile-row"><span class="psp-bigchip ${atPct == null ? 'mute' : atPct >= 100 ? 'good' : atPct >= 60 ? 'gold' : 'bad'}">${atPct != null ? atPct + '%' : '—'}</span><span class="psp-big">${sum.atRate}/${sum.rated}</span></div><div class="psp-mini-bar"><i style="width:${atPct || 0}%"></i></div>`),
            tile('bars', 'Avg to goal', `<div class="psp-big psp-txt-${pctClass(avgPct)}">${avgPct != null ? avgPct + '%' : '—'}</div><div class="psp-chips"><span class="psp-chip">${esc(goalChip)}</span></div>`),
            tile('clock', 'Time Off Task', `<div class="psp-big">${dur(sum.totSum)}</div><div class="psp-chips"><span class="psp-chip ${sum.totAvg != null && sum.totAvg >= s.totFlag ? 'bad' : 'gold'}">${sum.totAvg != null ? `avg ${dur(sum.totAvg)} / PS` : 'no TOT yet'}</span></div>`),
            tile('users', 'Headcount', `<div class="psp-big">${sum.headcount}</div><div class="psp-chips">${live && !r.range ? `<span class="psp-chip ${sum.working ? 'good' : 'gray'}">● ${sum.working} working</span>` : ''}<span class="psp-chip gray">IB ${ibN}</span><span class="psp-chip gray">OB ${obN}</span></div>`),
            tile('pause', `Idle ${s.idleFlag}m+`, `<div class="psp-tile-row"><span class="psp-bigchip ${sum.idleCount ? 'bad' : 'good'}">${sum.idleCount}</span></div>`),
            tile('shield', 'LT compliance', `<div class="psp-tile-row"><span class="psp-bigchip ${sum.ltOk < sum.ltChecked ? 'bad' : 'good'}">LT ok ${sum.ltOk}/${sum.ltChecked}</span></div>`),
        ].join('');

        const seg = (n, t) => `<span class="psp-bseg"><b class="big">${n}</b>${t}</span>`;
        const bits = [seg(sum.belowRate, 'below rate'), seg(sum.idleCount, `idle ${s.idleFlag}m+`), seg(sum.notLt, "not LT'd"), seg(sum.noWork, 'not PSing')];
        if (sum.away) bits.push(seg(sum.away, 'away'));
        const tail = r.named ? ` · ${r.named.length} AA${r.named.length === 1 ? '' : 's'} named: click a login for the report card`
            : r.range ? ` · ${sum.headcount} PS across ${r.shifts.length} shift${r.shifts.length === 1 ? '' : 's'}`
            : sum.onBoard != null ? ` · ${sum.onBoard} PS on Roster ${live ? 'board' : 'zones in this window'}` : '';
        const kind = sum.behind ? 'bad' : sum.watch ? 'warn' : 'good';
        const word = sum.behind ? 'BEHIND' : sum.watch ? 'WATCH' : 'ON TRACK';
        const gateNote = r.loading || r.gate ? '' : `<div class="psp-banner warn"><b>● ROSTER ${live ? 'OFF' : 'HISTORY OFF'}</b> Roster ${live ? 'staffing' : 'staffing history'} couldn't be read (${esc(r.zrStatus || 'off')}), so this shows everyone LT'd into PS instead of only AAs on a PS zone. ⚙ › Diagnostics has the reason.</div>`;
        const partialNote = r.zrPartial ? `<div class="psp-banner warn"><b>● ROSTER PARTIAL</b> Some areas didn't answer (${esc(r.zrStatus)}); their PS AAs may be missing until the next pull.</div>` : '';
        $('psp-banner').innerHTML = gateNote + partialNote + (sum.headcount
            ? `<div class="psp-banner ${kind}"><span class="psp-bword">${kind === 'good' ? ICON.check : ICON.alert}${r.loading ? 'LOADING' : word}</span>${bits.join('')}${tail ? `<span class="psp-btail">${esc(tail.replace(/^ · /, ''))}</span>` : ''}</div>`
            : r.named ? `<div class="psp-banner warn"><b>● NO SHIFTS</b> No worked shift found for ${esc(r.named.join(', '))} in this window${esc(tail)}.</div>`
            : `<div class="psp-banner warn"><b>● NO PS FOUND</b> Nobody ${live ? 'is' : 'was'} on a Roster Problem Solve zone${view.area !== 'ALL' ? ' in ' + esc(view.area) : ''} or on your watch list${live ? ' right now' : ' in this window'}${esc(tail)}.</div>`);

        // Associates: quick filters
        const listed = all.filter(p => p.active || (p.sources && p.sources.has('Only')));
        const qn = k => listed.filter(QUICK[k]).length;
        $('psp-assoc').innerHTML = `<h3>${ICON.users}Associates (${listed.length})</h3><div class="psp-qpills">` +
            [['all', 'All'], ['working', 'Working'], ['rate', 'Below Rate'], ['idle', `Idle ${s.idleFlag}m+`], ['lt', "Not LT'd"], ['work', 'Not PSing'], ['tot', 'In TOT now'], ['away', 'Away']]
                .filter(([k]) => !['away', 'working', 'tot'].includes(k) || qn(k) || view.quick === k)
                .map(([k, l]) => `<button class="psp-qpill ${view.quick === k ? 'on' : ''}" data-q="${k}">${l}<b>${qn(k)}</b></button>`).join('') + '</div>';
        $('psp-assoc').querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => { view.quick = b.dataset.q; render(); }));

        // PS by area: click one to see only that area's Problem Solvers (tiles and banner follow).
        const areas = {};
        sideAll.filter(p => p.active).forEach(p => { const a = areaOf(p); areas[a] = (areas[a] || 0) + 1; });
        const totalActive = sideAll.filter(p => p.active).length;
        if (view.area !== 'ALL' && !(view.area in areas)) areas[view.area] = 0;
        $('psp-zones').innerHTML = `<span>PS by area</span><button class="psp-zchip ${view.area === 'ALL' ? 'on' : ''}" data-area="ALL">All areas<b>${totalActive}</b></button>` +
            Object.entries(areas).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([a, n]) => `<button class="psp-zchip ${view.area === a ? 'on' : ''}" data-area="${esc(a)}">${esc(a)}<b>${n}</b></button>`).join('');
        $('psp-zones').querySelectorAll('[data-area]').forEach(b => b.addEventListener('click', () => { view.area = view.area === b.dataset.area ? 'ALL' : b.dataset.area; render(); }));

        showTable(shown.length ? tableHtml(shown, s) : `<div class="psp-empty">${all.length ? 'Nobody matches these filters.' : `No Problem Solvers ${view.area !== 'ALL' ? 'in ' + esc(view.area) + ' ' : ''}for this window.`}</div>`);
        const offCount = all.filter(p => !p.active).length;
        const notPlaced = all.filter(p => p.state === 'not-placed').length;
        const untrained = all.filter(p => p.state === 'untrained').length;
        const errCount = all.filter(p => p.errors && p.errors.length).length;
        $('psp-foot').textContent = `Problem Solvers ${shown.filter(p => p.active).length} of ${sum.headcount}` +
            (offCount && !s.showOff ? ` · ${offCount} off PS hidden` : '') +
            (notPlaced ? ` · ${notPlaced} LT'd into PS but not on a PS zone` : '') +
            (untrained ? ` · ${untrained} on a PS zone but not PS trained` : '') +
            ` · updated ${hm(r.at)}${r.took ? ` in ${r.took}` : ''} · ${r.named ? `${r.total} shift${r.total === 1 ? '' : 's'} requested per AA, ` : r.range ? `${r.shifts.length}/${r.total} shifts${r.stopped ? ' (stopped)' : ''}, ` : ''}${r.named ? 'manual refresh' : live ? `auto every ${s.refreshMins} m` : 'history, no auto refresh'} · Roster: ${r.zrStatus || 'off'}` +
            (errCount ? ` · ${errCount} LMS read problem${errCount === 1 ? '' : 's'} (⚙ › Diagnostics)` : '') +
            (state.pullError || r.errors?.length ? ` · ${state.pullError || r.errors[0]}` : '');
        if (!document.getElementById('psp-settings').hidden) renderDiagnostics();
    }

    const awayReasons = { path: 'Working in path', learning: 'Learning', other: 'Other assignment' };
    const awayReasonKey = (win, s) => `psp_away|${siteCode(s)}|${win.key}`;
    const awayReasonIds = p => [p.login && `login:${p.login}`, p.empId && `id:${p.empId}`].filter(Boolean);
    const awayReasonOf = (p, reasons) => awayReasonIds(p).map(id => reasons[id]).find(reason => Object.hasOwn(awayReasons, reason));

    function tableHtml(list, s) {
        const now = Date.now();
        const arrow = s.sortDir === -1 ? ' ▲' : ' ▼';
        const th = (label, key) => `<th${key ? ` data-sort="${key}"` : ''}>${label}${key && s.sort === key ? arrow : ''}</th>`;
        const maxTot = Math.max(60, ...list.map(p => p.tot || 0));
        const win = (state.result && state.result.win) || shiftWindow(now, s);
        const live = win.live !== false;
        const canAnnotate = win.type !== 'range';
        const reasons = canAnnotate ? gmGet(awayReasonKey(win, s), {}) : {};
        const hide = hiddenCols(s);
        const cols = COLS.map(([k]) => k).filter(k => !hide.has(k) && (k !== 'away' || canAnnotate));
        const cell = (k, html) => html.replace(/^<td/, `<td data-col="${k}"`);
        const rows = list.map(p => {
            if (p.state === 'pending') {
                const z = p.zr;
                return `<tr class="st-pending"><td>${esc(z ? z.zone : '—')}<div class="psp-sub">${esc(z ? z.areaLabel : '')}</div></td><td class="psp-who"><b>${esc(p.login || p.empId || '?')}</b><div class="psp-sub">${esc((p.name || '').split(/[ ,]+/)[0] || '')}</div></td><td colspan="${Math.max(1, cols.length - 2)}">reading LMS…</td></tr>`;
            }
            const z = p.zr;
            // Clocked in -> on clock / clocked out (LMS paid time); a date range shows the paid hours instead.
            const tk = p.time || {};
            const ak = p.act || {};
            const sinceScan = ak.known && ak.lastAt != null ? mins(ak.lastAt, now) : null;
            const inAt = tk.clockInAt != null ? `in ${hm(tk.clockInAt)}` : 'no clock-in';
            const working = !tk.known || p.range || !live ? null
                : tk.onClock === false ? `<td title="Clocked out"><span class="psp-wk out">○ Out${tk.clockOutAt != null ? ' ' + hm(tk.clockOutAt) : ''}</span><div class="psp-sub">${inAt}</div></td>`
                : p.working ? `<td title="On the clock with an LMS scan in the last ${s.activeMins} m"><span class="psp-wk on">● Working</span><div class="psp-sub">scan ${dur(sinceScan)} ago · ${inAt}</div></td>`
                : `<td title="On the clock, no LMS scan in the last ${s.activeMins} m"><span class="psp-wk idle${sinceScan == null || sinceScan >= s.idleFlag ? ' bad' : ''}">◐ ${sinceScan == null ? 'No scans' : 'Idle ' + dur(sinceScan)}</span><div class="psp-sub">${inAt}</div></td>`;
            const clock = !tk.known ? '<td class="psp-na">—</td>'
                : p.range ? `<td>${dur(tk.paidMins || 0)}<div class="psp-sub">paid</div></td>`
                : tk.clockInAt == null ? '<td class="psp-na">no clock-in<div class="psp-sub">in this window</div></td>'
                : `<td title="${esc(`Clocked in ${ymd(tk.clockInAt)} ${hm(tk.clockInAt)}${tk.clockOutAt != null ? `\nClocked out ${ymd(tk.clockOutAt)} ${hm(tk.clockOutAt)}` : ''}\nPaid ${dur(tk.paidMins || 0)} in this window`)}">${hm(tk.clockInAt)}<div class="psp-sub">${tk.clockOutAt != null
                    ? `${live ? '<span class="psp-flag">' : ''}out ${hm(tk.clockOutAt)}${live ? '</span>' : ''}` : live ? (tk.onClock ? 'on clock' : '') : 'no clock-out'}</div></td>`;
            const zone = z ? `<td title="${esc(`${z.areaLabel} › ${z.section} › ${z.zone}`)}"${z.inPs ? '' : ' class="psp-na"'}>${esc(z.zone || '—')}<div class="psp-sub">${esc(z.areaLabel || '')}${z.inPs ? '' : ' · not PS'}</div></td>` : '<td>—</td>';
            const fullName = displayName(p.name || (z && z.name) || '');
            const linkWin = p.lastWin || win;   // a date range links to the AA's last shift in it
            const href = employeeUrl(p.empId || p.login, linkWin, linkWin.end, s);
            const perms = z ? psRoleNames(z.perms) : [];
            const roles = (perms.map(x => `<span class="psp-role">${esc(x)}</span>`).join('')) + (p.issues.includes('role') ? `<span class="psp-role bad" title="Roster function roles: ${esc((z.perms || []).join(', ') || 'none')}">no ${p.side} PS role</span>` : '')
                + (!z && p.sources && p.sources.has('LMS') ? '<span class="psp-role mute" title="LT\u2019d into PS in LMS; Roster doesn\u2019t list them">LMS only</span>' : '');
            const who = `<td class="psp-who">${fullName ? `<div class="psp-name">${esc(fullName)}</div>` : ''}<div class="psp-login"><a href="#" data-card="${esc(p.key)}" title="Report card: every shift, rate, inactive time, TOT">${esc(p.login || p.empId || '?')}</a><a class="psp-ext" href="${esc(href)}" target="_blank" rel="noopener" title="Open LMS Activity Details for the shift">↗</a><span class="psp-side ${p.side}">${p.side}</span></div>` +
                `${roles ? `<div class="psp-roles">${roles}</div>` : ''}</td>`;

            const [stLabel, stCls] = STATE_LABEL[p.state] || ['—', 'mute'];
            // Date range: how many of their shifts were like this, e.g. "NO LT 2/7"
            const stText = p.range && p.counts && !p.pending
                ? `${stLabel} ${p.state === 'no-lt' ? p.counts.noLt : p.state === 'lt-no-work' ? p.counts.noWork : p.counts.ps}/${p.shiftsDone}`
                : stLabel;
            const t = p.time;
            const notPlacedTip = p.state === 'untrained' ? [
                `On ${z ? `${z.areaLabel} › ${z.section} › ${z.zone}` : 'a PS zone'} but not PS trained: no IB PS / OB PS / Problem Solve role on Roster.`,
                `Roster roles: ${(z && z.perms && z.perms.length) ? z.perms.join(', ') : 'none'}`,
                'Not counted as a Problem Solver and not read from LMS.',
            ].join('\n') : p.state === 'not-placed' ? [
                `LT'd into PS (LMS rollup) but Roster has them ${z ? `at ${z.areaLabel} › ${z.section} › ${z.zone}` : 'off the PS zones'}.`,
                'Not counted as a Problem Solver. Move them to a PS zone, or fix the LT.',
                ...['IB', 'OB'].filter(sd => p.rollup[sd]).map(sd => `LMS ${sd} PS rollup: ${p.rollup[sd].hours.toFixed(2)} h (${p.rollup[sd].fns.join(', ')})`),
            ].join('\n') : '';
            const topFns = t.known ? Object.entries(t.fnMins || {}).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([f, m]) => `  ${f}: ${dur(m)}`) : [];
            const ltTip = notPlacedTip || (t.known ? [
                live ? (t.current ? `Current LT: ${t.current}${t.currentSince ? ' since ' + hm(t.currentSince) : ''}` : `No current LT${t.lastLt ? ` (last: ${t.lastLt}${t.lastLtEnd ? ' until ' + hm(t.lastLtEnd) : ''})` : ''}`) : 'LT in this window:',
                ...(live ? [] : topFns),
                `PS LT this ${live ? 'shift' : 'window'}: ${dur(t.psMins)}`,
                ...['IB', 'OB'].filter(sd => p.rollup[sd]).map(sd => { const ru = p.rollup[sd]; return `LMS ${sd} PS rollup: ${ru.hours.toFixed(2)} h${ru.unitsKnown ? ` · ${Math.round(ru.units)} units · ${ru.uph != null ? Math.round(ru.uph) : '—'} UPH` : ''} (${ru.fns.join(', ')})`; }),
            ].join('\n') : (p.errors || []).join('\n') || 'No Time Details');
            const ltSub = p.state === 'untrained' ? 'no PS role on Roster' : p.state === 'not-placed' ? "LT'd PS, works elsewhere"
                : !t.known ? '' : p.range ? `PS LT ${dur(t.psMins)} · ${p.shiftsDone} shift${p.shiftsDone === 1 ? '' : 's'}` : !live ? `PS LT ${dur(t.psMins)}`
                    : (t.current ? shortTitle(t.current) : (t.lastLt ? `ended ${hm(t.lastLtEnd)}` : 'no LT this shift'));
            const lt = `<td title="${esc(ltTip)}"><span class="psp-pill ${stCls}">${esc(stText)}</span>${ltSub ? `<div class="psp-sub">${esc(ltSub)}</div>` : ''}</td>`;

            const a = p.act;
            const psN = live ? a.recentPsScans : a.psScans;
            const work = !a.known ? '<td class="psp-na">—</td>'
                : psN ? `<td><span class="psp-pill good">✓ ${psN.toLocaleString()} scan${psN === 1 ? '' : 's'}</span><div class="psp-sub">${p.range ? `${p.shiftsDone} shift${p.shiftsDone === 1 ? '' : 's'}` : live ? `last ${s.recentPs} m` : 'in window'}</div></td>`
                    : `<td><span class="psp-pill ${p.active ? 'bad' : 'mute'}">none</span><div class="psp-sub">${a.lastPsAt ? 'last PS ' + hm(a.lastPsAt) : 'no PS scans'}</div></td>`;

            const pc = pctClass(p.pct);
            const trend = { up: '↗', down: '↘', flat: '→' }[a.trend] || '';
            const rateTip = a.known ? `${p.side} goal ${p.goal} UPH\nUnits: IB ${Math.round(a.units ? a.units.IB : 0)} · OB ${Math.round(a.units ? a.units.OB : 0)}\nOver ${dur(a.countedMins)} of ${a.rateSource === 'LT' ? 'PS LT time' : 'time since the first PS scan'} (breaks out)${a.recentPct != null ? `\nLast hour: ${Math.round(a.recentPct)}% to goal` : ''}` : (p.errors || []).join('\n');
            const rate = p.rate != null
                ? `<td title="${esc(rateTip)}"><span class="psp-rate ${pc}">■ ${Math.round(p.rate)} ${trend}</span><div class="psp-sub">${a.rateSource === 'range' ? `over ${dur(a.countedMins)} PS time` : a.rateSource === 'LT' ? 'PS LT time' : 'since 1st PS scan'}</div></td>`
                : `<td class="psp-na" title="${esc(rateTip)}">${p.state === 'not-placed' || p.state === 'untrained' ? 'not counted' : a.known && a.psScans ? 'starting…' : 'no data'}</td>`;
            const vs = p.pct != null ? `<td><div class="psp-bar"><i class="${pc}-bar" style="width:${Math.min(100, p.pct)}%"></i><b>${Math.round(p.pct)}%</b></div></td>` : '<td></td>';

            const flag = +s.totFlag || 30;
            const heat = p.tot == null ? 0 : p.tot <= 0 ? 0 : p.tot < flag / 2 ? 1 : p.tot < flag ? 2 : p.tot < flag * 2 ? 3 : 4;
            const tr = p.totRep;
            const totTip = [`Time off task: paid time not LT'd to any function (${t.totSource || 'LMS'})`,
                p.totNow ? `In TOT now${t.totNowSince ? ` since ${hm(t.totNowSince)}` : ''}` : '',
                tr ? `LMS Time on Task: ${tr.pct.toFixed(1)}% · on task ${dur(tr.onTaskMins)} of ${dur(tr.totalMins)} · untracked ${dur(tr.untrackedMins)}` : ''].filter(Boolean).join('\n');
            const tot = p.tot != null ? `<td class="psp-totc t${heat}${p.totNow ? ' now' : ''}" title="${esc(totTip)}"><b>${dur(p.tot)}</b><div class="psp-sub">${[
                p.totNow ? `<span class="psp-totnow">● in TOT${t.totNowSince ? ' since ' + hm(t.totNowSince) : ''}</span>` : '',
                tr ? `<span class="psp-totpct ${tr.pct >= 100 ? 'ok' : tr.pct >= 85 ? 'warn' : 'bad'}">${Math.round(tr.pct)}% on task</span>` : ''].filter(Boolean).join(' · ')}</div></td>` : '<td class="psp-na">—</td>';

            const age = a.known && a.lastAt != null ? mins(a.lastAt, now) : null;
            const last = a.known && a.lastAt != null
                ? `<td title="${esc(`Last LMS activity: ${a.lastTool || '?'} at ${hm(a.lastAt)}${a.lastPsAt ? `\nLast PS scan: ${hm(a.lastPsAt)}` : ''}`)}"><span class="${live && age >= s.idleFlag && p.active ? 'psp-flag' : ''}">${hm(a.lastAt)}</span><div class="psp-sub">${live ? `${dur(age)} ago` : md(a.lastAt)}</div></td>`
                : '<td class="psp-na">no scans</td>';

            const im = a.known ? a.idleMax : null;
            const idle = im ? `<td title="${esc(`Biggest block with no LMS activity: ${hm(im.start)}–${hm(im.end)}${im.kind === 'now' && live ? ' (still idle)' : im.kind === 'start' ? ` (after clock-in, ${s.startGrace} m grace)` : ''}, breaks out`)}"><span class="${im.mins >= s.idleFlag ? 'psp-flag' : im.mins >= s.idleFlag * 0.66 ? 'psp-warnflag' : ''}">${dur(im.mins)}</span><div class="psp-sub">${p.range ? md(im.start) + ' ' : ''}${hm(im.start)}–${im.kind === 'now' && live ? 'now' : hm(im.end)}</div></td>`
                : `<td class="psp-na">${a.known ? '0 m' : '—'}</td>`;

            const tip = p.issues.length ? 'Issues: ' + p.issues.map(i => ({ lt: "not LT'd into PS", work: `no PS scans in ${s.recentPs} m`, rate: 'below rate', idle: `idle block ${s.idleFlag}m+`, tot: `TOT ${s.totFlag}m+`, role: 'no PS function role on Roster' }[i])).join(', ') : 'Fine';
            const shiftLines = p.range ? '\n\nShift by shift:\n' + p.perShift.map(x => {
                const q = x.p;
                return `${md(x.win.start)} ${x.win.label}: ${(STATE_LABEL[q.state] || ['—'])[0]} · ${q.rate != null ? `${Math.round(q.rate)} UPH (${Math.round(q.pct)}%)` : 'no rate'} · TOT ${dur(q.tot)} · idle ${dur(q.idleMins)}`;
            }).join('\n') : '';
            const reason = awayReasonOf(p, reasons);
            const reasonOptions = Object.entries(awayReasons).map(([value, label]) =>
                `<option value="${value}"${reason === value ? ' selected' : ''}>${label}</option>`).join('');
            const askReason = awayReasonIds(p).length && (reason || p.status === 'behind' || p.status === 'watch');
            const away = canAnnotate ? `<td>${askReason
                ? `<details class="psp-away-reason"><summary>${awayReasons[reason] || 'Add reason'}</summary>
<select class="psp-away" data-away="${esc(p.key)}" aria-label="Away reason for ${esc(p.login || p.empId)}"><option value="">No reason</option>${reasonOptions}</select></details>`
                : ''}</td>` : '';
            const byCol = { zone, who, working: working || clock, lt, work, rate, goal: vs, tot, last, idle, away };
            return `<tr class="st-${reason ? 'away' : p.status}" title="${esc(tip + shiftLines + (p.errors && p.errors.length ? '\n' + p.errors.join('\n') : ''))}">${cols.map(k => cell(k, byCol[k])).join('')}</tr>`;
        }).join('');
        const sortOf = { who: 'name', rate: 'rate', goal: 'rate', tot: 'tot', last: 'last', idle: 'idle' };
        const label = k => (k === 'working' && !live ? 'Clock' : COLS.find(c => c[0] === k)[1]);
        return `<table class="psp-table"><thead><tr>${cols.map(k => th(label(k), sortOf[k]).replace(/^<th/, `<th data-col="${k}"`)).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
    }

    // ==========================================================
    //  REPORT CARD: one AA, every shift they worked in a window. Shifts come from LMS (paid time), not Roster.
    // ==========================================================
    const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const shiftLabel = w => (w.type === 'custom' ? `${DAY_NAMES[new Date(w.start).getDay()]} ${md(w.start)} ${hm(w.start)}–${hm(w.end)}` : `${DAY_NAMES[new Date(w.start).getDay()]} ${md(w.start)} · ${w.label}`);

    // Where in the shift a moment falls, e.g. "hour 3 of 12 · first half", "right after break".
    function shiftPart(t, win) {
        const total = Math.max(1, Math.ceil((win.end - win.start) / (60 * MIN)));
        const h = Math.min(total, Math.max(1, Math.floor((t - win.start) / (60 * MIN)) + 1));
        let where;
        if (h === 1) where = 'start of shift';
        else if (h === total) where = 'end of shift';
        else if (win.breaks.some(([, be]) => t >= be && t - be <= 20 * MIN)) where = 'right after break';
        else if (win.breaks.some(([bs]) => t < bs && bs - t <= 20 * MIN)) where = 'right before break';
        else where = t < win.start + (win.end - win.start) / 2 ? 'first half' : 'second half';
        return { hour: h, of: total, where, text: `hour ${h} of ${total} · ${where}` };
    }

    // Paid time with no LT: each stretch, how long (breaks out), and the LT that cleared it.
    function totBlocks(rows, ctx) {
        if (!rows) return [];
        const { win, now } = ctx;
        const edge = Math.min(now, win.end);
        const clip = (a, b) => [Math.max(a, win.start), Math.min(b == null ? edge : b, edge)];
        const paid = [];
        rows.filter(r => r.kind === 'clock' && r.paid).map(r => clip(r.start, r.end)).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
            .forEach(([a, b]) => { const l = paid[paid.length - 1]; if (l && a <= l[1]) l[1] = Math.max(l[1], b); else paid.push([a, b]); });
        const jobs = rows.filter(r => r.kind === 'job').map(r => { const [a, b] = clip(r.start, r.end); return { a, b, title: r.title }; })
            .filter(j => j.b > j.a).sort((x, y) => x.a - y.a);
        const out = [];
        const add = (a, b, next) => {
            const brk = breakOverlap(a, b, win);
            const m = mins(a, b) - brk;
            if (m >= 1) out.push({ start: a, end: b, mins: m, breakMins: brk, clearedBy: next ? next.title : '', cleared: !!next });
        };
        paid.forEach(([pa, pb]) => {
            let cur = pa;
            jobs.forEach(j => {
                if (j.b <= cur || j.a >= pb) return;
                if (j.a > cur) add(cur, Math.min(j.a, pb), j);
                cur = Math.max(cur, j.b);
            });
            if (cur < pb) add(cur, pb, null);
        });
        return out;
    }

    // Minutes of paid time (or LT, if LMS shows no clock rows) inside a shift: did they work it?
    function workedMins(rows, win, now) {
        if (!rows) return 0;
        const edge = Math.min(now, win.end);
        const ov = r => Math.max(0, (Math.min(r.end == null ? edge : r.end, edge) - Math.max(r.start, win.start)) / MIN);
        const paid = rows.filter(r => r.kind === 'clock' && r.paid).reduce((m, r) => m + ov(r), 0);
        return paid || rows.filter(r => r.kind === 'job').reduce((m, r) => m + ov(r), 0);
    }

    // Hour by hour: PS units, pace against goal, inactive / TOT / PS LT minutes.
    function hourBuckets(rows, time, act, ctx, tot) {
        const { win, now, s } = ctx;
        const goals = { IB: +s.goalIB || 110, OB: +s.goalOB || 70 };
        const edge = Math.min(win.end, now);
        const overlap = (a, b, list, key) => (list || []).reduce((m, x) => {
            const x0 = key ? x[key[0]] : x[0], x1 = key ? x[key[1]] : x[1];
            const lo = Math.max(a, x0), hi = Math.min(b, x1);
            return hi > lo ? m + countedMins(lo, hi, win) : m;
        }, 0);
        const out = [];
        for (let a = win.start; a < edge; a += 60 * MIN) {
            const b = Math.min(a + 60 * MIN, edge);
            const counted = countedMins(a, b, win);
            const units = { IB: 0, OB: 0 };
            let scans = 0;
            (rows || []).forEach(r => { if (r.at >= a && r.at < b) { scans++; const sd = rowSide(r); if (sd) units[sd] += r.qty; } });
            const earned = units.IB / goals.IB + units.OB / goals.OB;
            out.push({
                start: a, end: b, counted, scans, units,
                pct: counted >= 10 ? earned / (counted / 60) * 100 : null,
                idle: overlap(a, b, act && act.idleBlocks, ['start', 'end']),
                tot: overlap(a, b, tot, ['start', 'end']),
                ps: overlap(a, b, time && time.psSegs),
                brk: breakOverlap(a, b, win),
            });
        }
        return out;
    }

    // What they scanned just before (dir -1) or just after (dir 1) a moment.
    function toolNear(rows, t, dir) {
        if (!rows || !rows.length) return '';
        const r = dir < 0 ? [...rows].reverse().find(x => x.at <= t) : rows.find(x => x.at >= t);
        return r ? (r.tool || r.action || '') : '';
    }

    // One worked shift, everything the card shows.
    function cardShift(raw, win, s, psFns, now, extra) {
        const live = now < win.end;
        const w = Object.assign({}, win, { live });
        const ctx = { win: w, now: live ? now : win.end, s, live, psFns: psFns || [] };
        const p = Object.assign({ key: 'card', login: '', empId: '', name: '', placed: true, sources: new Set(['Only']), rollup: { IB: null, OB: null }, zr: null }, extra || {});
        p.sources = new Set(['Only']);
        p.raw = raw;
        p.time = analyzeTime(raw.timeRows, raw.hot, ctx);
        p.act = analyzeActivity(raw.actRows, p.time, ctx);
        p.errors = (raw.errors || []).slice();
        evaluate(p, ctx);
        const rows = (raw.actRows || []).filter(r => r.at >= w.start && r.at <= w.end);
        const minIdle = +s.idleBlockMin || 10;
        const idle = (p.act.idleBlocks || []).filter(b => b.mins >= minIdle)
            .map(b => Object.assign({}, b, { part: shiftPart(b.start, w), before: toolNear(rows, b.start, -1), after: b.kind === 'now' || b.kind === 'end' ? '' : toolNear(rows, b.end, 1) }));
        const tot = totBlocks(raw.timeRows, ctx).map(b => Object.assign({}, b, { part: shiftPart(b.start, w) }));
        const edge = Math.min(ctx.now, w.end);
        const segs = (raw.timeRows || []).filter(r => r.kind === 'job').map(r => {
            const a = Math.max(r.start, w.start), b = Math.min(r.end == null ? edge : r.end, edge);
            return { title: r.title, start: a, end: b, mins: countedMins(a, b, w), ps: isPsTitle(r.title, ctx) };
        }).filter(x => x.end > x.start);
        const clocks = (raw.timeRows || []).filter(r => r.kind === 'clock' && r.paid);
        return {
            win: w, label: shiftLabel(w), live, p, idle, tot, segs, hours: hourBuckets(rows, p.time, p.act, ctx, tot),
            clockIn: clocks.length ? clocks[0].start : null,
            clockOut: clocks.length ? clocks[clocks.length - 1].end : null,
            firstScan: rows.length ? rows[0].at : null, lastScan: rows.length ? rows[rows.length - 1].at : null,
            activityRows: raw.actRows ? rows.filter(r => r.at <= edge) : null,
            psScanTimes: rows.filter(r => r.at <= Math.min(w.end, ctx.now + MIN) && rowSide(r)).map(r => r.at),
            idleMins: idle.reduce((m, b) => m + b.mins, 0), totMins: tot.reduce((m, b) => m + b.mins, 0),
        };
    }

    // The whole window for one AA.
    function cardSummary(shifts, s) {
        const goals = { IB: +s.goalIB || 110, OB: +s.goalOB || 70 };
        const sum = f => shifts.reduce((m, x) => m + (Number(f(x)) || 0), 0);
        const units = { IB: sum(x => x.p.act.units && x.p.act.units.IB), OB: sum(x => x.p.act.units && x.p.act.units.OB) };
        const counted = sum(x => x.p.act.countedMins);
        const ibE = units.IB / goals.IB, obE = units.OB / goals.OB;
        const side = ibE || obE ? (obE > ibE ? 'OB' : 'IB') : ((shifts[0] && shifts[0].p.side) || 'IB');
        const pct = counted >= 10 ? (ibE + obE) / (counted / 60) * 100 : null;
        const rated = shifts.filter(x => x.p.pct != null).sort((a, b) => b.p.pct - a.p.pct);
        const idleAll = shifts.flatMap(x => x.idle.map(b => ({ b, x }))).sort((a, b) => b.b.mins - a.b.mins);
        const totAll = shifts.flatMap(x => x.tot);
        return {
            shifts: shifts.length, side, goal: goals[side], pct, rate: pct != null ? pct / 100 * goals[side] : null, units, psHours: counted / 60,
            paidMins: sum(x => x.p.time.paidMins), psMins: sum(x => x.p.time.psMins),
            totMins: sum(x => x.totMins), totCount: totAll.length, totOpen: totAll.filter(b => !b.cleared).length,
            idleMins: sum(x => x.idleMins), idleCount: idleAll.length, longest: idleAll[0] || null,
            ltOk: shifts.filter(x => x.p.ltOk).length, noLt: shifts.filter(x => x.p.issues.includes('lt')).map(x => x.label),
            best: rated[0] || null, worst: rated.length > 1 ? rated[rated.length - 1] : null,
            scans: sum(x => x.p.act.psScans),
        };
    }

    // Time Details for one shift; Activity Details only if they worked it. A finished shift is read once.
    async function readCardShift(who, w, s, now) {
        const id = who.empId || who.login;
        const live = now < w.end;
        const key = `${siteCode(s)}|card|${reportWindowKey(w)}|${id}`;
        if (!live && cache.person.has(key)) return { ...cache.person.get(key), win: w };
        const lw = Object.assign({}, w, { live });
        const endMs = queryEnd(lw, now);
        const year = new Date(w.start).getFullYear();
        const out = { win: w, worked: false, timeRows: null, hot: null, actRows: null, identity: { login: '', empId: '' }, errors: [] };
        const learn = d => { const i = readIdentity(d); ['login', 'empId', 'badge', 'name'].forEach(k => { if (i[k] && !out.identity[k]) out.identity[k] = i[k]; }); };
        const read = async (page, label) => {
            try {
                const doc = await lmsDoc(employeeUrl(id, lw, endMs, s, page));
                learn(doc);
                return doc;
            } catch (e) {
                out.errors.push(`${label}: ${e.message}`);
                if (e instanceof LmsAuthError) out.authRequired = true;
                return null;
            }
        };
        const td = await read('timeDetails', 'Time Details');
        if (out.authRequired) return out;
        if (td) {
            out.timeRows = readTimeRows(td, year);
            out.hot = readHoursOnTask(td);
            if (!out.timeRows) out.errors.push('Time Details: no time table on the page');
        }
        if (!who.empId && out.identity.login && out.identity.login !== who.login) {
            out.errors.push(`LMS returned ${out.identity.login} for ${who.login}`);
            return out;
        }
        const worked = workedMins(out.timeRows, lw, now);
        const hasWork = live ? worked > 0 : worked >= 30;
        if (hasWork || live || !out.timeRows) {
            const ad = await read('activityDetails', 'Activity Details');
            if (ad) {
                out.actRows = readActivityRows(ad, year);
                if (!out.actRows) out.errors.push('Activity Details: no activity table on the page');
            }
        }
        out.worked = hasWork || !!out.actRows?.some(r => r.at >= w.start && r.at <= Math.min(now, w.end));
        if (!live && !out.errors.length) cache.person.set(key, out);
        return out;
    }

    // Every shift in `wins` for one AA: which they worked, and the card data for each.
    async function pullCardShifts(who, wins, s, o) {
        const lim = limiter(CONFIG.concurrency);
        const now = o.now ?? Date.now();
        let done = 0, authRequired = false;
        const reads = await Promise.all(wins.map(w => lim(async () => {
            if (authRequired || o.cancelled?.()) return null;
            const r = await readCardShift(who, w, s, now);
            if (r.authRequired) authRequired = true;
            done++;
            if (o.progress) o.progress(`${who.login || who.empId}: ${done}/${wins.length} shift${wins.length === 1 ? '' : 's'} read…`);
            return r;
        })));
        reads.filter(Boolean).forEach(r => {
            if (!who.login && r.identity.login) who.login = r.identity.login;
            if (!who.empId && r.identity.empId) who.empId = r.identity.empId;
            if (!who.badge && r.identity.badge) who.badge = r.identity.badge;
            if (!who.name && r.identity.name) who.name = r.identity.name;
        });
        const psFns = psFnsOf({ IB: null, OB: null });
        const extra = { login: who.login, empId: who.empId, name: who.name || '', zr: who.zr || null };
        const shifts = reads.filter(r => r && r.worked).map(r => cardShift(r, r.win, s, psFns, now, extra));
        const errors = [...new Set(reads.filter(Boolean).flatMap(r => r.errors))];
        const checked = reads.filter(r => r && (r.worked || !r.errors.length)).length;
        const failed = reads.filter(r => r?.errors.length).length;
        return { shifts, checked, failed, authRequired, errors };
    }

    // "Only these AAs": straight to LMS for each of them, every shift in the window; one row each on the board.
    async function pullNamed(o) {
        const { s, log, only, ids } = o;
        const now = Date.now();
        const isRange = view.mode === 'range';
        let wins, win;
        if (isRange) {
            wins = rangeWindows(view, s, now).wins;
            win = { type: 'range', label: 'Date range', live: false, breaks: [], shiftName: { nights: 'Nights', days: 'Days', both: 'Nights + Days' }[view.rangeShift] || 'Nights',
                start: wins.length ? wins[0].start : now, end: wins.length ? wins[wins.length - 1].end : now, key: `named-${view.rangeFrom}-${view.rangeTo}-${view.rangeShift}`, from: view.rangeFrom, to: view.rangeTo };
        } else {
            win = boardWindow(view, s, now);
            win.live = now < win.end;
            wins = now >= win.start ? [win] : [];
        }
        const result = { win, range: isRange, named: only.map(w => w.login || w.empId), at: now, people: [], shifts: wins.map(w => ({ win: w, people: [] })), total: wins.length, cards: [],
            zrStatus: 'not used: AAs named, read straight from LMS', gate: true, errors: [], loading: true };
        o.preview(result);
        log(`Report card pull for ${result.named.join(', ')}: ${wins.length} shift(s) requested from LMS, Roster not used`);
        const zrLive = (state.liveResult && state.liveResult.zr) || gmGet(K.zr, null);
        for (const w of only) {
            if (state.cancel) break;
            const login = w.login || '';
            const who = { login, empId: w.empId || (login && ids[login]) || '', name: '', zr: (zrLive && login && zrLive.people && zrLive.people[login]) || null };
            const got = await pullCardShifts(who, wins, s, { progress: setProgress, cancelled: () => state.cancel });
            if (who.login && who.empId) ids[who.login] = who.empId;
            if (!who.zr && zrLive && who.login && zrLive.people) who.zr = zrLive.people[who.login] || null;
            got.shifts.forEach(cs => {
                cs.p.zr = who.zr;
                const slot = result.shifts.find(x => x.win.key === cs.win.key);
                if (slot) slot.people.push(cs.p);
            });
            log(`${who.login || who.empId}: worked ${got.shifts.length} of ${got.checked} shift(s)${got.errors.length ? ' · ' + got.errors.slice(0, 3).join('; ') : ''}`);
            result.cards.push({ who, ...got });
            result.people = namedRows(result, s);
            o.preview(result);
        }
        result.took = secs(now);
        return result;
    }

    // Board rows for named AAs: their shifts added up (or the one shift), or "No shift found".
    function namedRows(result, s) {
        return result.cards.map(c => {
            const items = result.shifts.filter(x => x.people.some(p => c.shifts.some(cs => cs.p === p)));
            if (!c.shifts.length) {
                const goals = { IB: +s.goalIB || 110, OB: +s.goalOB || 70 };
                const side = c.who.zr && c.who.zr.dept === 'ob' ? 'OB' : 'IB';
                return { key: 'n' + (c.who.empId || c.who.login), login: c.who.login, empId: c.who.empId, name: '', placed: true, sources: new Set(['Only']), rollup: { IB: null, OB: null },
                    zr: c.who.zr, side, goal: goals[side], pct: null, rate: null, tot: null, idleMins: null, time: { known: false }, act: { known: false }, issues: [],
                    state: c.failed ? 'unread' : 'noshift', status: 'off', active: false, errors: c.errors.length ? c.errors : [`No paid time in ${c.checked} shift(s) checked`] };
            }
            if (result.range) {
                const agg = aggregateShifts(items.map(x => ({ win: x.win, people: x.people.filter(p => c.shifts.some(cs => cs.p === p)) })), s)[0];
                agg.key = 'r' + (c.who.empId || c.who.login);
                agg.sources = new Set(['Only']);
                return agg;
            }
            const p = c.shifts[0].p;
            p.key = 'c' + (c.who.empId || c.who.login);
            return p;
        });
    }

    // ---------- the card ----------
    const card = { open: false, who: null, from: '', to: '', shift: 'both', shifts: [], checked: 0, errors: [], loading: false, note: '', selectedShift: null, timeFrom: '', timeTo: '' };

    function cardRangeOf(r) {
        const s = settings;
        if (r.range) return { from: r.win.from, to: r.win.to, shift: r.named ? view.rangeShift : view.rangeShift };
        const w = r.win;
        const type = w.type === 'days' || w.type === 'nights' ? w.type : 'both';
        const live = shiftWindow(Date.now(), s);
        return { from: inputDay(type === 'both' ? w.start : w.start), to: inputDay(type === 'both' ? w.end : w.start), shift: type, liveKey: live.key };
    }

    // Board row -> card, from the shifts already read (no new pull).
    function cardFromRow(p) {
        const r = state.result;
        if (!r || !p) return;
        const s = settings, now = Date.now();
        // LMS identity: the row's own read, or (a date range row) any of its shifts' reads
        const idn = Object.assign({}, ...[p, ...(p.perShift || []).map(x => x.p)].map(q => (q && q.raw && q.raw.identity) || {}).reverse());
        const who = { login: p.login, empId: p.empId, name: p.name || idn.name || '', zr: p.zr, badge: (p.zr && p.zr.badge) || idn.badge || '' };
        const named = r.cards && r.cards.find(c => (c.who.login && c.who.login === p.login) || (c.who.empId && c.who.empId === p.empId));
        if (named) { openCard(named.who, { ...named, ...cardRangeOf(r) }); return; }
        const psFns = psFnsOf(r.rollups || {});
        const extra = { login: p.login, empId: p.empId, name: p.name, zr: p.zr };
        let shifts = [];
        if (p.range) shifts = p.perShift.filter(x => x.p.raw).map(x => cardShift(x.p.raw, x.win, s, psFns, now, extra));
        else if (p.raw) shifts = [cardShift(p.raw, r.win, s, psFns, now, extra)];
        const note = r.range ? 'Showing the shifts they were on a PS zone. Pull to see every shift they worked in these dates.' : '';
        openCard(who, { shifts, checked: shifts.length, errors: p.errors || [], note, ...cardRangeOf(r) });
    }

    const cardRangeDays = { d7: 7, d14: 14, d30: 30 };

    function openCard(who, o) {
        Object.assign(card, { open: true, who, shifts: o.shifts || [], checked: o.checked || 0, failed: o.failed || 0, authRequired: !!o.authRequired, errors: o.errors || [], note: o.note || '', from: o.from || '', to: o.to || '', shift: o.shift || 'both', loading: false });
        card.selectedShift = card.shifts.at(-1)?.win.key || null;
        const root = ensureRoot();
        let el = document.getElementById('psp-card');
        if (el) el.remove();
        el = document.createElement('div');
        el.id = 'psp-card';
        el.className = 'psp-rc-overlay';
        el.innerHTML = `
<div class="psp-rc" role="dialog" aria-label="Associate report card">
  <div class="psp-head">
    <div>
      <div class="psp-title">Associate report card</div>
      <div class="psp-rc-who" id="psp-rc-who"></div>
      <div class="psp-window" id="psp-rc-sub"></div>
    </div>
    <div class="psp-actions">
      <button class="psp-btn psp-gold" data-cact="copy">📋 Copy</button>
      <button class="psp-btn psp-gold" data-cact="csv">Export CSV</button>
      <button class="psp-btn psp-icon" data-cact="theme" title="Dark mode" aria-label="Dark mode"></button>
      <button class="psp-btn psp-icon" data-cact="close" title="Back to the board (Esc)">✕</button>
    </div>
  </div>
  <div class="psp-finder" role="search" aria-label="Find shifts">
    <label class="psp-search psp-find-who">${ICON.search}<input id="psp-rc-whoq" list="psp-rc-known" placeholder="Another AA: login or Empl ID" aria-label="Associate login or Empl ID" autocomplete="off"></label>
    <datalist id="psp-rc-known">${knownLogins().map(l => `<option value="${esc(l)}">`).join('')}</datalist>
    <div class="psp-seg" role="group" aria-label="Shifts">${Object.entries(SHIFT_PICK).map(([v, l]) => `<button type="button" data-cshift="${v}" aria-pressed="false">${l}</button>`).join('')}</div>
    <div class="psp-seg psp-presets" role="group" aria-label="When"><button type="button" data-cact="this">This shift</button><button type="button" data-cact="last">Last shift</button>${Object.entries(cardRangeDays).map(([action, days]) => `<button type="button" data-cact="${action}" aria-label="Last ${days} days">${days} days</button>`).join('')}</div>
    <span class="psp-dates"><input type="date" aria-label="Start date" data-c="from"><span>→</span><input type="date" aria-label="End date" data-c="to"></span>
    <button class="psp-btn psp-gold" data-cact="pull">Pull</button>
    <span class="psp-progress" id="psp-rc-progress"></span>
  </div>
  <div id="psp-rc-body"></div>
</div>`;
        root.appendChild(el);
        syncThemeButtons();
        el.addEventListener('mousemove', cardScanHover);
        el.addEventListener('mouseleave', () => clearScanHover());
        el.addEventListener('click', e => {
            if (e.target === el) { closeCard(); return; }
            const pageButton = e.target.closest('button[data-activity-page]');
            if (!pageButton) return;
            const shift = card.shifts.find(x => x.win.key === card.selectedShift);
            const rows = shift && cardScanRows(shift);
            if (!rows?.length) return;
            const pane = pageButton.closest('.psp-tool-pane');
            pane.innerHTML = toolActivityPage(rows, Number(pageButton.dataset.activityPage));
            const buttons = [...pane.querySelectorAll('button[data-activity-page]:enabled')];
            (pageButton.textContent === 'Older' ? buttons.at(-1) : buttons[0])?.focus({ preventScroll: true });
        });
        el.querySelectorAll('[data-c]').forEach(inp => {
            inp.value = card[inp.dataset.c];
            inp.addEventListener('change', () => { card[inp.dataset.c] = inp.value; });
        });
        el.querySelectorAll('[data-cact]').forEach(b => b.addEventListener('click', () => onCardAction(b.dataset.cact)));
        // Nights / Days / Both: pick and it pulls the dates already set
        el.querySelectorAll('[data-cshift]').forEach(b => b.addEventListener('click', () => {
            card.shift = b.dataset.cshift;
            syncCardFinder();
            if (card.from && card.to) cardPull(Date.now());
        }));
        // Another AA: Enter (or picking a suggestion) switches the card and pulls the same dates and shifts
        const whoq = el.querySelector('#psp-rc-whoq');
        const switchWho = () => {
            const next = whoFor(whoq.value);
            if (!next || card.loading) return;
            whoq.value = '';
            card.who = next;
            card.shifts = [];
            card.checked = 0;
            card.errors = [];
            if (!card.from || !card.to) presetDates(7);
            renderCard();
            cardPull(Date.now());
        };
        whoq.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); switchWho(); } });
        whoq.addEventListener('change', () => { if (knownLogins().includes(lower(whoq.value.trim()))) switchWho(); });
        document.addEventListener('keydown', cardEsc, true);
        syncCardFinder();
        renderCard();
    }

    // Hovering the shift timeline or its tables shows where you are:
    // - a Scan by scan row: the row lights up, a marker with its time drops on the timeline, its minute's tick lights up;
    // - the PS scans lane: snaps to the nearest scan (a minute is under 2 px wide) and lights up that minute's rows;
    // - the Labor tracking / Scheduled breaks / Inactivity lanes: the block under the mouse is outlined, a band covers
    //   its span with its label, and its Event breakdown row lights up; between blocks a marker says what's there;
    // - an Event breakdown row: lights up with its block and band on the timeline.
    let scanHoverIn = null, scanHoverKey = '';
    function clearScanHover() {
        if (!scanHoverIn) return;
        scanHoverIn.querySelectorAll('.hl').forEach(x => x.classList.remove('hl'));
        const m = scanHoverIn.querySelector('.tl-hover');
        if (m) m.hidden = true;
        scanHoverIn = null;
        scanHoverKey = '';
    }
    function cardScanHover(e) {
        const detail = e.target.closest && e.target.closest('.psp-rc-detail');
        const body = detail && detail.querySelector('.psp-tl-body');
        const row = body && e.target.closest('.psp-tool-log tbody tr[data-at]');
        const evRow = body && !row && e.target.closest('.psp-rc-events tbody tr[data-s]');
        const track = body && !row && !evRow && e.target.closest('.psp-tl-track[data-lane]');
        if (!row && !evRow && !track) { clearScanHover(); return; }
        const start = +body.dataset.start, end = +body.dataset.end;
        let at, until = null, label, tick = null, hit = null;
        if (row) { at = +row.dataset.at; label = row.dataset.label; }
        else if (evRow) { at = +evRow.dataset.s; until = +evRow.dataset.e; label = evRow.dataset.label; hit = evRow; }
        else {
            const box = track.getBoundingClientRect();
            const t = start + (e.clientX - box.left) / box.width * (end - start);
            if (track.dataset.lane === 'scans') {
                let best = null, gap = Infinity;
                track.querySelectorAll('.tl-scan[data-at]').forEach(k => { const d = Math.abs(+k.dataset.at - t); if (d < gap) { gap = d; best = k; } });
                if (best && gap * box.width / (end - start) <= 6) { tick = best; at = +best.dataset.at; label = best.dataset.label; }
            } else {
                // the block under the mouse; a time-off-task block sits on top of LT, so it wins
                const under = [...track.querySelectorAll('i[data-s]')].filter(k => +k.dataset.s <= t && t < +k.dataset.e);
                hit = under.find(k => k.classList.contains('tl-tot')) || under[0] || null;
                if (hit) { at = +hit.dataset.s; until = +hit.dataset.e; label = hit.dataset.label; }
            }
            if (at == null) { at = Math.round(t / MIN) * MIN; label = `${hm(at)} · ${track.dataset.none || ''}`; }
        }
        const key = `${row ? 'row' : evRow ? 'event' : track.dataset.lane}|${at}|${until}|${hit ? 'hit' : ''}`;
        if (scanHoverIn === detail && scanHoverKey === key) return;
        clearScanHover();
        scanHoverIn = detail;
        scanHoverKey = key;
        const minute = Math.floor(at / MIN) * MIN;
        if (row) {
            row.classList.add('hl');
            detail.querySelector(`.tl-scan[data-at="${minute}"]`)?.classList.add('hl');
        } else if (tick) {
            tick.classList.add('hl');
            detail.querySelectorAll('.psp-tool-log tbody tr[data-at]').forEach(tr => { if (Math.floor(+tr.dataset.at / MIN) * MIN === minute) tr.classList.add('hl'); });
        } else if (until != null) {
            // every piece of that block (split by a break) and its Event breakdown row
            detail.querySelectorAll(`[data-s="${at}"][data-e="${until}"]`).forEach(x => x.classList.add('hl'));
        }
        const marker = body.querySelector('.tl-hover');
        if (!marker || !(end > start) || at > end || (until ?? at) < start) return;
        const frac = v => ((Math.min(end, Math.max(start, v)) - start) / (end - start)).toFixed(4);
        const track0 = 'var(--lane-label) + 8px', trackW = '(100% - var(--lane-label) - 8px)';
        marker.style.left = `calc(${track0} + ${trackW} * ${frac(at)})`;
        marker.style.width = until != null ? `calc(${trackW} * ${(frac(until) - frac(at)).toFixed(4)})` : '';
        marker.classList.toggle('band', until != null);
        marker.querySelector('span').textContent = label;
        marker.hidden = false;
    }

    const SHIFT_PICK = { nights: 'Nights', days: 'Days', both: 'Both' };
    function syncCardFinder() {
        const el = document.getElementById('psp-card');
        if (!el) return;
        el.querySelectorAll('[data-cshift]').forEach(b => {
            const on = b.dataset.cshift === card.shift;
            b.classList.toggle('on', on);
            b.setAttribute('aria-pressed', String(on));
        });
        el.querySelectorAll('[data-c]').forEach(inp => { inp.value = card[inp.dataset.c]; });
    }

    // Find an AA: who on the board matches, then logins seen before, then "look up" whatever was typed.
    function findSuggestions(text) {
        const q = lower(text).trim();
        if (!q) return [];
        const r = state.result;
        const board = (r ? r.people : []).filter(p => (p.login || p.empId) && p.state !== 'pending' &&
            [p.login, p.name, p.empId, p.zr && p.zr.zone, p.zr && p.zr.areaLabel].some(x => lower(x).includes(q)));
        // Someone the board read opens on its window; someone it only listed (off PS, not trained) is looked up in LMS
        const picks = board.slice(0, 6).map(p => {
            const read = !!((p.time && p.time.known) || (p.act && p.act.known));
            return {
                label: p.login || p.empId,
                sub: [p.name, p.zr ? `${p.zr.areaLabel} ${p.zr.zone}` : '', (STATE_LABEL[p.state] || [''])[0], read ? 'report card for this board\u2019s window' : 'last 7 days from LMS'].filter(Boolean).join(' · '),
                open: read ? () => cardFromRow(p) : () => lookUp(p.empId ? `${p.empId}${p.login ? ` (${p.login})` : ''}` : p.login),
            };
        });
        const seen = new Set(board.map(p => p.login).filter(Boolean));
        const ids = gmGet(K.ids, {}) || {};
        Object.entries(ids).filter(([l, id]) => !seen.has(l) && (l.includes(q) || String(id).includes(q))).slice(0, 4).forEach(([l, id]) => {
            seen.add(l);
            picks.push({ label: l, sub: `Empl ID ${id} · last 7 days from LMS`, open: () => lookUp(`${id} (${l})`) });
        });
        const typed = parseWatch(text)[0];
        if (typed && !picks.some(x => x.label === (typed.login || typed.empId))) picks.push({ label: `Look up ${typed.login || typed.empId}`, sub: 'Straight from LMS · last 7 days, Nights + Days', open: () => lookUp(text.trim()) });
        return picks;
    }

    function lookUp(text) {
        const who = whoFor(text);
        if (!who) return;
        const live = shiftWindow(Date.now(), settings);
        openCard(who, { from: inputDay(addDays(new Date(live.start), -6)), to: inputDay(live.start), shift: 'both' });
        cardPull(Date.now());
    }

    // Logins PS Pulse has seen (board, rollups, earlier lookups), for suggestions.
    function knownLogins() {
        const ids = gmGet(K.ids, {}) || {};
        const board = ((state.liveResult || state.result || {}).people || []).map(p => p.login);
        return [...new Set([...Object.keys(ids), ...board].filter(Boolean).map(lower))].sort();
    }

    // "login", "12345678" or "12345678 (login)" -> who to read, with the Empl ID and Roster spot when known
    function whoFor(text) {
        const w = parseWatch(text)[0];
        if (!w) return null;
        const ids = gmGet(K.ids, {}) || {};
        const login = w.login || Object.keys(ids).find(l => ids[l] === w.empId) || '';
        const zrLive = (state.liveResult && state.liveResult.zr) || gmGet(K.zr, null);
        return { login, empId: w.empId || (login && ids[login]) || '', name: '', zr: (zrLive && login && zrLive.people && zrLive.people[login]) || null };
    }

    // Last n days up to the running (or latest) shift, keeping the Nights / Days / Both pick
    function presetDates(days) {
        const live = shiftWindow(Date.now(), settings);
        Object.assign(card, { from: inputDay(addDays(new Date(live.start), 1 - days)), to: inputDay(live.start) });
        syncCardFinder();
    }

    // The most recent shift that has finished
    function lastShiftWindow(now, s) {
        const today = new Date(now);
        return [-2, -1, 0].flatMap(d => ['days', 'nights'].map(type => buildShift(type, addDays(today, d), s)))
            .filter(win => win.end <= now)
            .sort((a, b) => b.start - a.start)[0];
    }

    function cardEsc(e) { if (e.key === 'Escape' && card.open) { e.stopPropagation(); closeCard(); } }
    function closeCard() {
        card.open = false;
        const el = document.getElementById('psp-card');
        if (el) el.remove();
        document.removeEventListener('keydown', cardEsc, true);
    }

    function setCardDates(from, to, shift) {
        Object.assign(card, { from, to, shift });
        syncCardFinder();
    }

    async function onCardAction(act) {
        const s = settings;
        if (act === 'theme') return toggleTheme();
        if (act === 'close') return closeCard();
        if (act === 'copy') { copyText(cardText()).then(() => cardToast('Copied ✓'), () => cardToast('Copy blocked')); return; }
        if (act === 'csv') return cardCsv();
        if (card.loading) return;
        const now = Date.now();
        const live = shiftWindow(now, s);
        const liveDay = inputDay(live.start);
        if (act === 'this' || act === 'last') {
            const one = act === 'this' ? activeShiftWindow(now, s) : lastShiftWindow(now, s);
            if (!one) { cardToast('No scheduled shift is in progress. Pick a date to pull a past shift.'); return; }
            const date = inputDay(one.start);
            setCardDates(date, date, one.type);
            await cardPull(now, one);
            return;
        }
        const days = cardRangeDays[act];
        if (days) setCardDates(inputDay(addDays(new Date(live.start), 1 - days)), liveDay, card.shift);
        await cardPull(now);
    }

    async function cardPull(now, running) {
        if (card.loading || !card.who) return;
        const s = settings;
        const { wins, capped } = running ? { wins: [running], capped: false }
            : rangeWindows({ rangeFrom: card.from, rangeTo: card.to, rangeShift: card.shift }, s, now);
        card.loading = true;
        const panel = document.getElementById('psp-card');
        const current = () => panel.isConnected;
        const who = card.who;
        const prog = msg => { if (current()) panel.querySelector('#psp-rc-progress').textContent = msg; };
        prog('Reading LMS…');
        try {
            const got = await pullCardShifts(who, wins, s, { now, progress: prog, cancelled: () => !current() });
            if (!current()) return;
            const note = capped ? `Only the first ${CONFIG.maxRangeShifts} shifts were checked.` : '';
            Object.assign(card, { ...got, note });
            if (!got.shifts.some(x => x.win.key === card.selectedShift)) card.selectedShift = got.shifts.at(-1)?.win.key || null;
            const ids = gmGet(K.ids, {}) || {};
            if (card.who.login && card.who.empId) { ids[card.who.login] = card.who.empId; gmSet(K.ids, ids); }
        } catch (e) { if (current()) card.errors = [e.message]; }
        if (!current()) return;
        card.loading = false;
        prog('');
        renderCard();
    }

    function cardToast(msg) {
        const m = document.querySelector('#psp-card .psp-rc');
        if (!m) return;
        const t = document.createElement('div');
        t.className = 'psp-toast';
        t.textContent = msg;
        m.appendChild(t);
        setTimeout(() => t.remove(), 1800);
    }

    // "Zoom to" 23:00 - 02:00 on a shift: the matching stretch of that shift, or null
    function cardTimeSpan(w) {
        const a = hhmm(card.timeFrom), b = hhmm(card.timeTo);
        if (a == null || b == null) return null;
        const at = (m, d) => atMinute(addDays(new Date(w.start), d), m);
        let from = at(a, 0);
        if (from < w.start) from = at(a, 1);
        let to = at(b, 0);
        if (to <= from) to = at(b, 1);
        if (to <= from) to = at(b, 2);
        from = Math.max(from, w.start);
        to = Math.min(to, w.end);
        return to > from ? { from, to } : null;
    }
    const cardScanRows = x => {
        const span = cardTimeSpan(x.win);
        return span && x.activityRows ? x.activityRows.filter(r => r.at >= span.from && r.at < span.to) : x.activityRows;
    };

    function timelineHtml(x, span) {
        const w = x.win;
        const pct = t => ((t - w.start) / (w.end - w.start) * 100).toFixed(2);
        const block = (cls, a, b, label, from = a, to = b) => {
            const start = Math.max(w.start, a);
            const end = Math.min(w.end, b);
            if (end <= start) return '';
            return `<i class="${cls}" style="left:${pct(start)}%;width:${(pct(end) - pct(start)).toFixed(2)}%" data-s="${from}" data-e="${to}" data-label="${esc(label)}"></i>`;
        };
        // Highlight only the parts of inactivity or no LT that fall outside scheduled breaks.
        const outsideBreaks = (a, b) => {
            const spans = [];
            let start = a;
            for (const [from, to] of w.breaks) {
                if (from >= b) break;
                if (to <= start) continue;
                if (from > start) spans.push([start, from]);
                start = to;
            }
            if (start < b) spans.push([start, b]);
            return spans;
        };
        const segments = (events, cls, label) => events.flatMap(b => outsideBreaks(b.start, b.end)
            .map(([a, z]) => block(cls(b), a, z, label(b), b.start, b.end))).join('');
        const fromTo = (a, b) => `${hm(a)}–${hm(b)}`;
        const lt = x.segs.map(g => block(g.ps ? 'tl-ps' : 'tl-other', g.start, g.end, `${shortTitle(g.title)} · ${fromTo(g.start, g.end)} · ${dur(mins(g.start, g.end))}`)).join('')
            + segments(x.tot, () => 'tl-tot', b => `Time off task · ${fromTo(b.start, b.end)} · ${dur(b.mins)}`);
        const perMinute = new Map();
        x.psScanTimes.forEach(t => { const m = Math.floor(t / MIN) * MIN; perMinute.set(m, (perMinute.get(m) || 0) + 1); });
        const scans = [...perMinute].map(([t, n]) => `<i class="tl-scan" style="left:${pct(t)}%" data-at="${t}" data-label="${hm(t)} · ${n} PS scan${n === 1 ? '' : 's'}"></i>`).join('');
        const breaks = w.breaks.map(([a, b]) => block('tl-brk', a, b, `Scheduled break · ${fromTo(a, b)}`)).join('');
        const idle = segments(x.p.act.idleBlocks || [], b => b.mins >= (+settings.idleBlockMin || 10) ? 'tl-idle' : 'tl-idle tl-short', b => `Inactive · ${fromTo(b.start, b.end)} · ${dur(b.mins)}`);
        const ticks = [];
        for (let t = w.start; t < w.end - 45 * MIN; t += 2 * 60 * MIN) ticks.push(t);
        if (!ticks.length) ticks.push(w.start);
        ticks.push(w.end);
        // data-lane: every lane can be scrubbed with the mouse (see cardScanHover); data-none is what it says between blocks
        const lane = (name, marks, cls, key, none) => `<div class="psp-tl-lane"><b>${name}</b><div class="psp-tl-track${cls ? ' ' + cls : ''}" data-lane="${key}" data-none="${none}">${marks}</div></div>`;
        const hourCells = (x.hours || []).map(h => {
            const left = +pct(Math.max(w.start, h.start)), width = +pct(Math.min(w.end, h.end)) - left;
            // A sliver (the running hour a few minutes in) keeps its colour; the numbers are in its tooltip
            return hourCell(h, `left:calc(${left}% + 1px);width:calc(${width.toFixed(2)}% - 2px)`, width < 3.5);
        }).join('');
        const track = 'var(--lane-label) + 8px', trackW = '(100% - var(--lane-label) - 8px)';
        const sel = span ? `<div class="tl-sel" style="left:calc(${track} + ${trackW} * ${(+pct(span.from) / 100).toFixed(4)});width:calc(${trackW} * ${((+pct(span.to) - +pct(span.from)) / 100).toFixed(4)})" title="Zoomed to ${hm(span.from)}–${hm(span.to)}"></div>` : '';
        return `<div class="psp-tl" aria-label="Shift timeline"><div class="psp-tl-body" data-start="${w.start}" data-end="${w.end}">${sel}<div class="tl-hover" hidden><span></span></div>
  <div class="psp-tl-axis">${ticks.map(t => `<span style="left:${pct(t)}%">${hm(t)}</span>`).join('')}</div>
  ${lane('Labor tracking', lt, '', 'lt', 'no LT')}
  ${lane('PS scans', scans, 'tl-scans', 'scans', 'no PS scans')}
  ${lane('Scheduled breaks', breaks, '', 'brk', 'not a break')}
  ${lane('Inactivity', idle, '', 'idle', 'no inactive block')}
  <div class="psp-tl-lane psp-hours-lane"><b>Hour by hour</b><div class="psp-hours-track" aria-label="Hour by hour pace">${hourCells || '<span class="psp-mute">No hours to show yet</span>'}</div></div>
  </div><div class="psp-tl-key"><i class="tl-ps"></i>PS LT <i class="tl-other"></i>Other LT <i class="tl-tot"></i>Time off task <i class="tl-scan"></i>PS scan <i class="tl-idle"></i>Inactivity <i class="tl-brk"></i>Break</div>
  <div class="psp-tl-key">Hour by hour = % of goal that hour, breaks out: <i class="hr-good"></i>100%+ <i class="hr-close"></i>90%+ <i class="hr-warn"></i>75%+ <i class="hr-bad"></i>under 75%</div>
</div>`;
    }

    function inactiveLaborTracking(segs, start, end, known) {
        if (!known) return [{ start, end, title: 'LT data unavailable' }];
        const result = [];
        let coveredUntil = start;
        for (const seg of [...segs].sort((a, b) => a.start - b.start)) {
            const from = Math.max(start, seg.start);
            const to = Math.min(end, seg.end);
            if (from >= to) continue;
            if (from > coveredUntil) result.push({ start: coveredUntil, end: from, title: 'No LT recorded' });
            result.push({ start: from, end: to, title: seg.title });
            coveredUntil = Math.max(coveredUntil, to);
        }
        if (coveredUntil < end) result.push({ start: coveredUntil, end, title: 'No LT recorded' });
        return result;
    }

    const toolRowsPerPage = 50;

    function toolActivityPage(rows, page = 0) {
        const lastPage = Math.ceil(rows.length / toolRowsPerPage) - 1;
        const start = rows.length - page * toolRowsPerPage;
        const end = Math.max(0, start - toolRowsPerPage);
        const visible = rows.slice(end, start).reverse().map((row, offset) => {
            const prior = rows[start - offset - 2];
            const seconds = prior ? Math.floor((row.at - prior.at) / 1000) : null;
            const gap = seconds == null ? '—' : seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
            const gapCls = seconds == null ? '' : seconds >= (+settings.idleBlockMin || 10) * 60 ? ' class="psp-gap-big"' : seconds >= (+settings.idleGapMin || 5) * 60 ? ' class="psp-gap"' : '';
            const time = `${hm(row.at)}:${pad(new Date(row.at).getSeconds())}`;
            return `<tr data-at="${row.at}" data-label="${esc(`${time} · ${row.action || '—'} · ${row.tool || '—'}`)}"><td>${mday(row.at)} · ${time}</td><td${gapCls}>${gap}</td><td>${esc(row.action || '—')}</td><td>${esc(row.tool || '—')}</td><td>${esc(row.unit || '—')}</td><td>${row.qty.toLocaleString()}</td></tr>`;
        }).join('');
        return `<div class="psp-tool-log" role="region" aria-label="LMS activity records" tabindex="0">
<table class="psp-mini"><thead><tr><th>Time</th><th>Gap</th><th>Action</th><th>Tool</th><th>Unit</th><th>Qty</th></tr></thead><tbody>${visible}</tbody></table>
</div>
<div class="psp-tool-pages"><span class="psp-sub" aria-live="polite">${rows.length - start + 1}–${rows.length - end} of ${rows.length.toLocaleString()}</span>
<button type="button" class="psp-btn" data-activity-page="${page - 1}"${page === 0 ? ' disabled' : ''}>Newer</button>
<button type="button" class="psp-btn" data-activity-page="${page + 1}"${page === lastPage ? ' disabled' : ''}>Older</button></div>`;
    }

    // One hour of the shift: pace vs goal, PS units and inactive minutes; the tooltip has the rest.
    const hourCell = (h, style = '', compact = false) => `<div class="psp-hr ${pctClass(h.pct)}"${style ? ` style="${style}"` : ''} title="${esc(`${hm(h.start)}–${hm(h.end)}\nPS units IB ${Math.round(h.units.IB)} · OB ${Math.round(h.units.OB)} · ${h.scans} scans\nPace ${h.pct != null ? Math.round(h.pct) + '%' : '—'} · inactive ${dur(h.idle)} · no LT ${dur(h.tot)} · PS LT ${dur(h.ps)}${h.brk ? ` · break ${dur(h.brk)}` : ''}`)}">
  ${compact ? '' : `<b>${hm(h.start)}</b><span>${h.pct != null ? Math.round(h.pct) + '%' : '—'}</span><small>${Math.round(h.units.IB + h.units.OB)} u</small>${h.idle >= 1 ? `<em>${Math.round(h.idle)}m idle</em>` : ''}`}</div>`;

    function shiftDetailHtml(x, s) {
        const idleContext = { start: 'after clock-in', end: 'to clock-out', now: x.live ? 'still inactive' : '' };
        const events = [
            ...x.idle.map(b => ({
                ...b, kind: 'Inactive', cls: 'tl-idle',
                context: [b.part.text, idleContext[b.kind], `${b.before || '—'} → ${b.after || '—'}`].filter(Boolean).join(' · '),
            })),
            ...x.tot.map(b => ({
                ...b, kind: 'Time off task', cls: 'tl-tot',
                context: `${b.cleared ? `cleared ${hm(b.end)} → ${shortTitle(b.clearedBy)}` : x.live && b.end >= Math.min(Date.now(), x.win.end) - MIN ? 'Still off task' : 'No clearing LT recorded'} · ${b.part.text}`,
            })),
            ...x.win.breaks.map(([start, end]) => ({
                start, end, mins: mins(start, end), kind: 'Scheduled break', cls: 'tl-brk', context: 'Excluded from counted time',
            })),
        ].sort((a, b) => a.start - b.start);
        const span = cardTimeSpan(x.win);
        const shown = span ? events.filter(e => e.end > span.from && e.start < span.to) : events;
        const scanRows = cardScanRows(x);
        const eventRows = shown.map(e => {
            const tracking = e.kind === 'Inactive' ? inactiveLaborTracking(x.segs, e.start, e.end, x.p.time.known)
                .map(g => `<div><b title="${esc(g.title)}">${esc(shortTitle(g.title))}</b><div class="psp-sub">${hm(g.start)}–${hm(g.end)}</div></div>`).join('') : '—';
            return `<tr data-s="${e.start}" data-e="${e.end}" data-label="${esc(`${e.kind} · ${hm(e.start)}–${hm(e.end)} · ${dur(e.mins)}`)}"><td>${hm(e.start)}–${hm(e.end)}</td><td><b>${dur(e.mins)}</b></td><td><i class="psp-rc-event ${e.cls}"></i>${e.kind}</td><td>${tracking}</td><td>${esc(e.context)}</td></tr>`;
        }).join('') || `<tr><td colspan="5" class="psp-mute">${span ? 'Nothing in this stretch of the shift.' : 'No events recorded.'}</td></tr>`;
        const segs = x.segs.map(g => `<span class="psp-seg ${g.ps ? 'ps' : ''}" title="${esc(g.title)}">${hm(g.start)}–${hm(g.end)} ${esc(shortTitle(g.title))} · ${dur(g.mins)}</span>`).join('') || '<span class="psp-mute">No LT this shift</span>';
        return `<h4>Shift detail · ${esc(shiftHeaderLabel(x.win))} · ${mdy(x.win.start)}</h4>
<div class="psp-sub">Scheduled ${t12(x.win.start)} – ${t12(x.win.end)}</div>
<div class="psp-zoom"><b>Zoom to</b><input type="time" data-ctime="timeFrom" value="${esc(card.timeFrom)}" aria-label="Zoom from"><span>–</span><input type="time" data-ctime="timeTo" value="${esc(card.timeTo)}" aria-label="Zoom to"><span class="psp-sub">${span ? `Showing ${hm(span.from)}–${hm(span.to)} below` : 'e.g. 23:00 – 02:00: events and scans in that stretch only'}</span>${card.timeFrom || card.timeTo ? '<button type="button" class="psp-btn" data-czoom="clear">Show whole shift</button>' : ''}</div>
${timelineHtml(x, span)}
<h5>Event breakdown</h5>
<div class="psp-sub">Inactive blocks (${s.idleBlockMin} m+) · Durations exclude scheduled breaks where applicable</div>
<table class="psp-mini psp-rc-events"><thead><tr><th>Time</th><th>Duration</th><th>Event</th><th>Labor tracking (LT)</th><th>Context</th></tr></thead><tbody>${eventRows}</tbody></table>
<details${span ? ' open' : ''}><summary>Scan by scan${scanRows?.length ? ` (${scanRows.length.toLocaleString()}${span ? ` of ${x.activityRows.length.toLocaleString()}` : ''})` : ''}</summary>
<div class="psp-tool-pane">${scanRows?.length ? toolActivityPage(scanRows)
    : `<p class="psp-mute">${x.activityRows ? (span ? 'No scans in this stretch of the shift.' : 'No LMS activity recorded for this shift.') : 'LMS Activity Details unavailable for this shift.'}</p>`}</div>
</details>
<details><summary>Labor tracking segments</summary><div class="psp-segs">${segs}</div></details>`;
    }

    function renderCard() {
        if (!card.open) return;
        const $ = id => document.getElementById(id);
        if (!$('psp-rc-body')) return;
        const s = settings, c = card, w = c.who || {};
        const sum = cardSummary(c.shifts, s);
        const roles = w.zr ? psRoleNames(w.zr.perms).map(x => `<span class="psp-role">${esc(x)}</span>`).join('') : '';
        // History views carry no badge or shift pattern: the last live Roster read has them
        const zLive = (w.login && ((state.liveResult && state.liveResult.zr) || gmGet(K.zr, null) || {}).people || {})[w.login] || {};
        const z = Object.assign({}, zLive, w.zr || {});
        if (!z.badge) z.badge = zLive.badge;
        if (!z.shiftPattern) z.shiftPattern = zLive.shiftPattern;
        const nm = displayName(w.name || z.name || '');
        const badge = w.badge || z.badge || '';
        const idChip = (label, value) => `<span class="psp-rc-id"><small>${label}</small>${esc(value)}</span>`;
        // The latest worked shift: which shift it was and how long they were LT'd into PS (and since when)
        const last = c.shifts.at(-1);
        const firstPs = last ? (last.segs || []).find(g => g.ps) : null;
        const psNow = !!(last && last.live && last.p.time && last.p.time.currentIsPs);
        const shiftText = last ? `${last.win.label} · ${shiftHeaderLabel(last.win)} · ${DAY_NAMES[new Date(last.win.start).getDay()]} ${mday(last.win.start)}${z.shiftPattern ? ` · Roster shift ${z.shiftPattern}` : ''}` : (z.shiftPattern ? `Roster shift ${z.shiftPattern}` : '');
        const psText = !last ? '' : last.p.time && last.p.time.psMins > 0
            ? `Problem Solving ${dur(last.p.time.psMins)}${firstPs ? ` · since ${hm(firstPs.start)}` : ''}${psNow ? ' · still on PS LT' : ''}`
            : `No PS LT${last.firstScan != null ? ` · first scan ${hm(last.firstScan)}` : ''}`;
        const acrossText = c.shifts.length > 1 ? `PS LT on ${sum.ltOk} of ${sum.shifts} shifts · ${dur(sum.psMins)} in all` : '';
        $('psp-rc-who').innerHTML = `${nm ? `<div class="psp-rc-name">${esc(nm)}</div>` : ''}<div class="psp-rc-ids">` +
            [w.login ? idChip('Login', w.login) : '', badge ? idChip('Badge', badge) : '', w.empId ? idChip('ID', w.empId) : '',
                `<span class="psp-side ${sum.side}">${sum.side}</span>`, w.zr ? `<span class="psp-by">${esc(z.areaLabel || '')} ${esc(z.zone || '')}</span>` : '', roles].join('') + '</div>' +
            (shiftText || psText ? `<div class="psp-rc-shiftline">${shiftText ? `<span>${esc(shiftText)}</span>` : ''}${psText ? `<span class="psp-rc-ps${last && last.p.time && last.p.time.psMins > 0 ? '' : ' none'}">${esc(psText)}</span>` : ''}${acrossText ? `<span>${esc(acrossText)}</span>` : ''}</div>` : '');
        const checked = c.checked || c.shifts.length;
        const resultText = checked ? `${c.shifts.length} shift${c.shifts.length === 1 ? '' : 's'} worked of ${checked} checked`
            : c.authRequired ? 'LMS access required' : c.failed ? 'No shifts verified' : '0 shifts checked';
        $('psp-rc-sub').textContent = `${c.from || '?'} → ${c.to || '?'} · ${SHIFT_NAMES[c.shift] || ''} · ${resultText}`;
        const warning = c.authRequired
            ? `<div class="psp-banner warn"><div><b>LMS sign-in needed.</b> <a href="${esc(lmsOrigin())}/" style="color:inherit;text-decoration:underline" target="_blank" rel="noopener noreferrer">Open LMS</a>, finish signing in, then click Pull again.${c.checked ? ' Showing the shifts verified before the pull stopped.' : ''}</div></div>`
            : c.failed ? `<div class="psp-banner warn">${c.failed} shift report${c.failed === 1 ? ' was' : 's were'} incomplete. Click Pull to retry.</div>` : '';
        if (!c.shifts.length) {
            const empty = c.authRequired ? '' : c.failed ? 'No worked shifts could be verified from the available data.'
                : `No worked shift found${c.checked ? ` in ${c.checked} checked` : ''}. Pick dates above and Pull.`;
            $('psp-rc-body').innerHTML = warning + (empty ? `<div class="psp-empty">${empty}${c.errors.length ? `<div class="psp-mute" style="margin-top:8px">${esc(c.errors.slice(0, 3).join(' · '))}</div>` : ''}</div>` : '');
            return;
        }
        const tile = (label, big, sub, cls, metric) => `<div class="psp-tile psp-rc-tile" style="--metric:var(--${metric})"><div class="psp-tile-label">${label}</div><div class="psp-tile-big ${cls || ''}">${big}</div><div class="psp-sub">${sub}</div></div>`;
        const longest = sum.longest ? `longest ${dur(sum.longest.b.mins)} · ${sum.longest.x.label} ${hm(sum.longest.b.start)}` : 'none';
        const tiles = [
            tile('Average rate', sum.rate != null ? `${Math.round(sum.rate)} <small>UPH</small>` : '—', `${sum.pct != null ? Math.round(sum.pct) + '% of ' : 'goal '}${sum.goal}${sum.best && sum.worst ? ` · best ${esc(sum.best.label)} ${Math.round(sum.best.p.rate)} · worst ${esc(sum.worst.label)} ${Math.round(sum.worst.p.rate)}` : ''}`, `psp-txt-${pctClass(sum.pct)}`, 'good'),
            tile('PS LT time', dur(sum.psMins), `${sum.paidMins ? Math.round(sum.psMins / sum.paidMins * 100) : 0}% of paid · LT'd into PS ${sum.ltOk}/${sum.shifts} shifts`, sum.noLt.length ? 'psp-txt-bad' : '', 'close'),
            tile('Inactive', dur(sum.idleMins), `${sum.idleCount} block${sum.idleCount === 1 ? '' : 's'} of ${s.idleBlockMin} m+ · ${longest}`, sum.longest && sum.longest.b.mins >= s.idleFlag ? 'psp-txt-bad' : '', 'warn'),
            tile('Time off task', dur(sum.totMins), `${sum.totCount} event${sum.totCount === 1 ? '' : 's'} · ${sum.totCount - sum.totOpen} cleared`, sum.totMins >= s.totFlag ? 'psp-txt-bad' : '', 'bad'),
        ].join('');
        const rows = [...c.shifts].reverse().map(x => {
            const p = x.p, a = p.act, open = c.selectedShift === x.win.key;
            const [st, stCls] = STATE_LABEL[p.state] || ['—', 'mute'];
            const longestB = x.idle.slice().sort((m, n) => n.mins - m.mins)[0];
            return `<tr class="psp-rc-row st-${p.status}${open ? ' open' : ''}" data-shift="${esc(x.win.key)}">
  <td><button class="psp-rc-shift" type="button" aria-expanded="${open}"${open ? ` aria-controls="psp-detail-${esc(x.win.key)}"` : ''}><span aria-hidden="true">${open ? '▾' : '▸'}</span>${mdy(x.win.start)}</button><div class="psp-sub">${esc(shiftHeaderLabel(x.win))}${x.live ? ' <span class="psp-mode live">LIVE</span>' : ''}</div></td>
  <td>${x.clockIn != null ? hm(x.clockIn) : '?'}–${x.clockOut != null ? hm(x.clockOut) : (x.live ? 'now' : 'no clock-out')}<div class="psp-sub">${dur(p.time.paidMins)} paid</div></td>
  <td><span class="psp-pill ${stCls}">${esc(st)}</span><div class="psp-sub">PS LT ${dur(p.time.psMins)}</div></td>
  <td>${a.known ? `${Math.round((a.units.IB || 0) + (a.units.OB || 0)).toLocaleString()}` : '—'}<div class="psp-sub">${a.known ? `${a.psScans} scans` : ''}</div></td>
  <td>${p.rate != null ? `<span class="psp-rate ${pctClass(p.pct)}">${Math.round(p.rate)}</span>` : '<span class="psp-na">no rate</span>'}<div class="psp-sub">${p.pct != null ? Math.round(p.pct) + '% of ' + p.goal : ''}</div></td>
  <td>${dur(x.totMins)}<div class="psp-sub">${x.tot.length} time${x.tot.length === 1 ? '' : 's'}</div></td>
  <td>${dur(x.idleMins)}<div class="psp-sub">${x.idle.length} block${x.idle.length === 1 ? '' : 's'}</div></td>
  <td>${longestB ? `<span class="${longestB.mins >= s.idleFlag ? 'psp-flag' : ''}">${dur(longestB.mins)}</span><div class="psp-sub">${hm(longestB.start)} · ${esc(longestB.part.where)}</div>` : '<span class="psp-na">—</span>'}</td>
  <td>${x.firstScan != null ? `${hm(x.firstScan)}–${hm(x.lastScan)}` : '<span class="psp-na">no scans</span>'}</td>
  <td>${t12(x.win.start)}–${t12(x.win.end)}</td>
</tr>${open ? `<tr class="psp-rc-detail" id="psp-detail-${esc(x.win.key)}"><td colspan="10">${shiftDetailHtml(x, s)}</td></tr>` : ''}`;
        }).join('');
        $('psp-rc-body').innerHTML = `${warning}<div class="psp-rc-tiles">${tiles}</div>
${c.note ? `<div class="psp-banner warn">${esc(c.note)}</div>` : ''}
${sum.noLt.length ? `<div class="psp-banner bad"><b>● NO LT</b> on ${sum.noLt.length} shift${sum.noLt.length === 1 ? '' : 's'}: ${esc(sum.noLt.join(', '))}</div>` : ''}
<h3 class="psp-rc-heading">Shift history (${sum.shifts})</h3>
<div class="psp-tablewrap" style="max-height:none"><table class="psp-table psp-rc-table"><thead><tr><th>Shift</th><th>Clocked</th><th>LT</th><th>PS units</th><th>Avg rate</th><th>TOT</th><th>Inactive</th><th>Longest idle</th><th>Scan window</th><th>Scheduled</th></tr></thead><tbody>${rows}</tbody></table></div>
<div class="psp-foot"><span>Rate uses PS LT time or time since the first PS scan when no PS LT is recorded. Scheduled breaks are excluded.</span><span>${c.errors.length ? esc(c.errors.slice(0, 2).join(' · ')) : ''}</span></div>`;
        $('psp-rc-body').querySelectorAll('[data-shift]').forEach(tr => tr.addEventListener('click', () => {
            const k = tr.dataset.shift;
            const hadFocus = tr.contains(document.activeElement);
            card.selectedShift = card.selectedShift === k ? null : k;
            renderCard();
            if (hadFocus) $('psp-rc-body').querySelector(`[data-shift="${window.CSS.escape(k)}"] button`).focus({ preventScroll: true });
        }));
        // Zoom to part of the shift: both times set narrows the timeline, events and scans; clearing shows it all
        $('psp-rc-body').querySelectorAll('[data-ctime]').forEach(inp => inp.addEventListener('change', () => {
            card[inp.dataset.ctime] = inp.value;
            if (!card.timeFrom || !card.timeTo) return;
            renderCard();
            $('psp-rc-body').querySelector(`[data-ctime="${inp.dataset.ctime}"]`)?.focus({ preventScroll: true });
        }));
        $('psp-rc-body').querySelector('[data-czoom="clear"]')?.addEventListener('click', () => {
            card.timeFrom = '';
            card.timeTo = '';
            renderCard();
        });
    }

    function cardText() {
        const s = settings, c = card, w = c.who || {};
        const sum = cardSummary(c.shifts, s);
        const lines = [
            `PS Pulse report card · ${w.login || w.empId}${w.empId && w.login ? ` (${w.empId})` : ''} · ${c.from} → ${c.to} · ${c.shifts.length} shift(s) worked`,
            `Average ${sum.rate != null ? Math.round(sum.rate) + ' UPH' : '—'}${sum.pct != null ? ` (${Math.round(sum.pct)}% of ${sum.side} ${sum.goal})` : ''} · PS LT ${dur(sum.psMins)} of ${dur(sum.paidMins)} paid · TOT ${dur(sum.totMins)} (${sum.totCount} times, ${sum.totCount - sum.totOpen} cleared) · Inactive ${dur(sum.idleMins)} in ${sum.idleCount} blocks (${s.idleBlockMin} m+) · LT'd into PS ${sum.ltOk}/${sum.shifts} shifts`,
        ];
        c.shifts.forEach(x => {
            const p = x.p;
            lines.push('', `${x.label} ${ymd(x.win.start)}: ${p.rate != null ? `${Math.round(p.rate)} UPH (${Math.round(p.pct)}%)` : 'no rate'} · ${(STATE_LABEL[p.state] || ['—'])[0]} · clocked ${x.clockIn != null ? hm(x.clockIn) : '—'}–${x.clockOut != null ? hm(x.clockOut) : 'now'} · PS LT ${dur(p.time.psMins)} · TOT ${dur(x.totMins)} · inactive ${dur(x.idleMins)}`);
            if (x.idle.length) lines.push('  Inactive: ' + x.idle.map(b => `${hm(b.start)}–${hm(b.end)} ${dur(b.mins)} (${b.part.text})`).join('; '));
            if (x.tot.length) lines.push('  TOT: ' + x.tot.map(b => `${hm(b.start)}–${hm(b.end)} ${dur(b.mins)}, ${b.cleared ? `cleared ${hm(b.end)} → ${shortTitle(b.clearedBy)}` : 'not cleared'}`).join('; '));
        });
        return lines.join('\n');
    }

    function cardCsv() {
        const c = card, w = c.who || {};
        if (!c.shifts.length) { cardToast('Nothing to export yet'); return; }
        const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const at = t => (t != null ? `${ymd(t)} ${hm(t)}` : '');
        const head = ['Login', 'Empl ID', 'Row', 'Shift', 'Date', 'From', 'To', 'Minutes', 'Rate (UPH)', '% to goal', 'IB units', 'OB units', 'PS scans', 'PS LT (min)', 'Paid (min)', 'TOT (min)', 'Inactive (min)', 'LT state', 'Cleared by / LT', 'Part of shift', 'Before', 'After'];
        const lines = [];
        c.shifts.forEach(x => {
            const p = x.p, a = p.act;
            const base = [w.login, w.empId];
            lines.push([...base, 'shift', x.label, ymd(x.win.start), at(x.clockIn != null ? x.clockIn : x.win.start), at(x.clockOut != null ? x.clockOut : x.win.end), Math.round(p.time.paidMins || 0),
                p.rate != null ? Math.round(p.rate) : '', p.pct != null ? Math.round(p.pct) : '', a.units ? Math.round(a.units.IB) : '', a.units ? Math.round(a.units.OB) : '', a.psScans || '',
                Math.round(p.time.psMins || 0), Math.round(p.time.paidMins || 0), Math.round(x.totMins), Math.round(x.idleMins), p.state, '', '', '', '']);
            x.idle.forEach(b => lines.push([...base, 'inactive', x.label, ymd(x.win.start), at(b.start), at(b.end), Math.round(b.mins), '', '', '', '', '', '', '', '', '', '', '', b.part.text, b.before, b.after]));
            x.tot.forEach(b => lines.push([...base, 'time off task', x.label, ymd(x.win.start), at(b.start), at(b.end), Math.round(b.mins), '', '', '', '', '', '', '', '', '', '', b.cleared ? b.clearedBy : 'not cleared', b.part.text, '', '']));
            x.segs.forEach(g => lines.push([...base, 'LT', x.label, ymd(x.win.start), at(g.start), at(g.end), Math.round(g.mins), '', '', '', '', '', '', '', '', '', '', g.title, '', '', '']));
        });
        const blob = new Blob([[head.map(q).join(','), ...lines.map(l => l.map(q).join(','))].join('\n')], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `ps_pulse_card_${w.login || w.empId}_${c.from}_${c.to}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    // ---------- settings ----------
    function toggleSettings() {
        const box = document.getElementById('psp-settings');
        if (!box) return;
        box.hidden = !box.hidden;
        if (box.hidden) return;
        const s = settings;
        // One setting per row: name and a one-line hint on the left, the box (with its unit) on the right.
        const field = (k, name, hint, unit, type = 'number') => `<label class="psp-field"><span class="psp-field-name">${name}<small>${hint}</small></span>
<span class="psp-unit${type === 'text' ? ' psp-unit-text' : ''}"><input type="${type}"${type === 'number' ? ' min="0" step="1"' : ''} data-s="${k}" value="${esc(s[k])}">${unit ? `<em>${unit}</em>` : ''}</span></label>`;
        const time = (k, label) => `<input type="time" required data-s="${k}" value="${esc(s[k])}" aria-label="${label}">`;
        const plusHour = k => { const m = hhmm(s[k]); return m == null ? '' : t12(new Date(2026, 0, 1, 0, m + 60).getTime()); };
        box.innerHTML = `
<div class="psp-set-head"><h4>Settings</h4><span class="psp-set-locked" id="psp-set-locked" hidden>Locked</span></div>
<div class="psp-set-cards">
  <section class="psp-set-card"><h5>Goals</h5>
    ${field('goalIB', 'IB goal', 'Inbound Problem Solve rate', 'UPH')}
    ${field('goalOB', 'OB goal', 'Outbound Problem Solve rate', 'UPH')}
  </section>
  <section class="psp-set-card"><h5>Flag an AA when</h5>
    ${field('idleFlag', 'Idle block', 'Longest stretch with no scans reaches', 'min')}
    ${field('totFlag', 'Time off task', 'Paid time not LT’d reaches', 'min')}
  </section>
</div>
<section class="psp-set-card psp-set-wide"><h5>Shift schedule <span>· breaks are 30 min and come out of rate time</span></h5>
  <div class="psp-sched-wrap"><table class="psp-sched">
    <thead><tr><th></th><th>Start</th><th>End</th><th>1st break</th><th>2nd break</th></tr></thead>
    <tbody>
      <tr><td>Nights</td><td>${time('nightsStart', 'Nights start')}</td><td>${time('nightsEnd', 'Nights end')}</td><td>${time('nightsBreak1', 'Nights first break')}</td><td>${time('nightsBreak2', 'Nights second break')}</td></tr>
      <tr><td>Days</td><td>${time('daysStart', 'Days start')}</td><td>${time('daysEnd', 'Days end')}</td><td>${time('daysBreak1', 'Days first break')}</td><td>${time('daysBreak2', 'Days second break')}</td></tr>
    </tbody>
  </table></div>
  <label class="psp-check-row"><input type="checkbox" data-s="met" ${s.met ? 'checked' : ''}><span><b>MET hour</b> <small>Keep counting one hour past the end (Nights to ${plusHour('nightsEnd')}, Days to ${plusHour('daysEnd')})</small></span></label>
</section>
<details class="psp-more"><summary>More settings <span>site, PSing window, start-up grace, report card, refresh, watch list</span></summary>
  <div class="psp-set-cards">
    <section class="psp-set-card"><h5>Board</h5>
      ${field('site', 'Site', 'FC code used for LMS and Roster', '', 'text')}
      ${field('recentPs', 'Still PSing', 'Last PS scan was within', 'min')}
      ${field('startGrace', 'Start-up grace', 'Idle right after clock-in is ignored for', 'min')}
      ${field('refreshMins', 'Auto refresh', 'Live board re-reads LMS every', 'min')}
      ${field('activeMins', 'Working', 'On the clock with a scan within', 'min')}
    </section>
    <section class="psp-set-card"><h5>Report card</h5>
      ${field('idleBlockMin', 'Inactive blocks', 'Lists blocks from', 'min')}
      ${field('idleGapMin', 'Inactive gap', 'A gap between scans counts as inactive from', 'min')}
    </section>
  </div>
  <section class="psp-set-card psp-set-wide"><h5>Watch list <span>· always tracked, even off a PS zone</span></h5>
    <textarea data-s="watch" aria-label="Watch list" placeholder="One per line or comma separated: 12345678 (login), 12345678 or login">${esc(s.watch)}</textarea>
  </section>
</details>
<div class="psp-settings-actions"><button class="psp-btn psp-gold" data-sact="save">Save &amp; refresh</button><button class="psp-btn" data-sact="reset">Defaults</button><button class="psp-btn" data-sact="lock">Lock settings</button><button class="psp-btn" data-sact="close">Close</button></div>
<details><summary>Diagnostics (last refresh)</summary><pre id="psp-diag"></pre></details>`;
        const fields = [...box.querySelectorAll('[data-s]')];
        const updateLock = () => {
            fields.forEach(inp => { inp.disabled = settings.settingsLocked; });
            box.querySelectorAll('[data-sact="save"], [data-sact="reset"]').forEach(b => { b.disabled = settings.settingsLocked; });
            box.querySelector('[data-sact="lock"]').textContent = settings.settingsLocked ? 'Unlock settings' : 'Lock settings';
            box.querySelector('#psp-set-locked').hidden = !settings.settingsLocked;
        };
        updateLock();
        box.querySelectorAll('[data-sact]').forEach(b => b.addEventListener('click', () => {
            const action = b.dataset.sact;
            if (action === 'close') { box.hidden = true; return; }
            if (settings.settingsLocked) {
                if (action === 'lock') {
                    settings.settingsLocked = false;
                    saveSettings();
                    updateLock();
                }
                return;
            }
            const next = { ...settings };
            if (action === 'reset') {
                fields.forEach(inp => {
                    const key = inp.dataset.s;
                    if (key !== 'watch') next[key] = DEFAULTS[key];
                });
            } else {
                const invalid = fields.find(inp => inp.type === 'time' && !inp.validity.valid);
                if (invalid) { invalid.reportValidity(); return; }
                fields.forEach(inp => {
                    const k = inp.dataset.s;
                    if (inp.type === 'checkbox') next[k] = inp.checked;
                    else if (inp.type === 'number') { const v = Number(inp.value); if (Number.isFinite(v) && v > 0) next[k] = v; }
                    else next[k] = inp.value.trim();
                });
                for (const shift of ['nights', 'days']) {
                    const { end, breaks } = buildShift(shift, new Date(2026, 0, 1), next);
                    if (breaks[0][1] > breaks[1][0] || breaks[1][1] > end) {
                        toast(`${shift === 'nights' ? 'Night' : 'Day'} breaks must fit within the shift and cannot overlap.`);
                        return;
                    }
                }
            }
            const changed = fields.some(inp => next[inp.dataset.s] !== settings[inp.dataset.s]);
            next.settingsLocked = action === 'lock';
            settings = next;
            saveSettings();
            updateLock();
            if (action !== 'lock') box.hidden = true;
            if (action !== 'lock' || changed) refresh();
        }));
        renderDiagnostics();
    }

    function renderDiagnostics() {
        const el = document.getElementById('psp-diag');
        if (!el) return;
        const r = state.result;
        const lines = [...state.log, ...parseNotes];
        if (r && r.people) r.people.filter(p => p.errors && p.errors.length).forEach(p => lines.push(`${p.login || p.empId}: ${p.errors.join(' | ')}`));
        el.textContent = lines.join('\n') || 'Nothing yet.';
    }

    // ---------- copy / CSV ----------
    function copyText(text) {
        try { if (typeof GM_setClipboard === 'function') { GM_setClipboard(text, 'text'); return Promise.resolve(); } } catch (e) { /* fall through */ }
        if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); } finally { ta.remove(); }
        return Promise.resolve();
    }

    function managerText() {
        const r = state.result, s = settings;
        if (!r || !r.win) return '';
        const { all } = viewPeople();
        const everyone = sortPeople(all.filter(p => p.active), 'issues');
        const active = everyone.filter(p => !p.away);
        const awayList = everyone.filter(p => p.away);
        const sum = summarize(all, s, s.side, null);
        const who = p => p.login || p.empId;
        const list = (label, arr, fmt) => `${label}: ${arr.length ? arr.map(fmt || who).join(', ') : 'none'}`;
        const side = s.side === 'ALL' ? 'IB + OB' : s.side;
        const goal = s.side === 'ALL' ? `IB ${s.goalIB} / OB ${s.goalOB}` : (s.side === 'OB' ? s.goalOB : s.goalIB);
        const live = r.win.live !== false;
        const end = live ? Math.min(r.at, r.win.end) : r.win.end;
        const when = r.range ? `Date range ${r.win.from} → ${r.win.to} · ${r.win.shiftName} · ${r.shifts.length} shift(s)`
            : `${r.win.label} ${ymd(r.win.start)} ${hm(r.win.start)}–${ymd(end)} ${hm(end)}${live ? '' : ' (history)'}`;
        const n = (q, k) => (q.range ? ` (${q.counts[k]}/${q.shiftsDone})` : '');
        return [
            `PS Pulse · ${siteCode(s)} ${side}${view.area !== 'ALL' ? ' · ' + view.area : ''} · ${when}`,
            `At rate ${sum.atRate}/${sum.rated} (goal ${goal} UPH${sum.avgRate != null ? `, avg ${Math.round(sum.avgRate)}` : ''}) · TOT ${dur(sum.totSum)}${sum.totAvg != null ? ` (avg ${dur(sum.totAvg)}/PS)` : ''} · LT ok ${sum.ltOk}/${sum.ltChecked} · Idle ${s.idleFlag}m+: ${sum.idleCount} · Headcount ${sum.headcount}`,
            list('Below rate', active.filter(p => p.issues.includes('rate')), p => `${who(p)} ${Math.round(p.rate)} UPH (${Math.round(p.pct)}%)`),
            list("Not LT'd to PS", active.filter(p => p.issues.includes('lt')), p => who(p) + n(p, 'noLt')),
            list(`LT'd PS, no PS scans ${live ? s.recentPs + 'm' : 'in window'}`, active.filter(p => p.issues.includes('work')), p => who(p) + n(p, 'noWork')),
            list(`Idle ${s.idleFlag}m+`, active.filter(p => p.issues.includes('idle')), p => `${who(p)} ${dur(p.idleMins)} (${p.range ? md(p.act.idleMax.start) + ' ' : ''}${hm(p.act.idleMax.start)})`),
            list(`TOT ${s.totFlag}m+`, active.filter(p => p.issues.includes('tot')), p => `${who(p)} ${dur(p.tot)}`),
            list('On rate', active.filter(p => p.pct != null && p.pct >= 100), p => `${who(p)} ${Math.round(p.rate)}`),
            ...(awayList.length ? [list('Away', awayList, p => `${who(p)} (${awayReasons[p.away] || p.away})`)] : []),
        ].join('\n');
    }

    function copyForManager() {
        const text = managerText();
        if (!text) { toast('Nothing to copy yet'); return; }
        copyText(text).then(() => toast('Copied for manager ✓'), () => toast('Copy blocked by the browser'));
    }

    function downloadCsv() {
        const r = state.result;
        if (!r || !r.people.length) { toast('Nothing to export yet'); return; }
        const { shown } = viewPeople();
        const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const head = ['Row', 'Shift', 'Window start', 'Window end', 'Login', 'Empl ID', 'Name', 'Side', 'Status', 'PS state', 'Issues', 'Current LT', 'PS LT (min)',
            'Area', 'Zone', 'Roster roles', 'Rate (UPH)', '% to goal', 'Rate basis', 'PS hours', 'IB units', 'OB units', 'PS scans', 'TOT (min)', 'Last scan',
            'Idle max (min)', 'Idle max from', 'Idle max to', 'Sources', 'Away reason', 'Clock in', 'Clock out', 'Paid (min)'];
        const reasonsByShift = new Map();
        const awayLabel = (p, win) => {
            if (win.type === 'range') return '';
            const key = awayReasonKey(win, settings);
            if (!reasonsByShift.has(key)) reasonsByShift.set(key, gmGet(key, {}));
            return awayReasons[awayReasonOf(p, reasonsByShift.get(key))] || '';
        };
        const at = t => (t != null ? `${ymd(t)} ${hm(t)}` : '');
        const row = (kind, p, win) => [kind, win.type === 'range' ? `${win.from} → ${win.to} ${win.shiftName}` : win.label, at(win.start), at(win.end),
            p.login, p.empId, p.name, p.side, p.status, p.state, (p.issues || []).join(' '),
            (p.time && p.time.current) || '', p.time && p.time.known ? Math.round(p.time.psMins) : '', areaOf(p), p.zr ? p.zr.zone : '', p.zr ? (p.zr.perms || []).join('; ') : '',
            p.rate != null ? Math.round(p.rate) : '', p.pct != null ? Math.round(p.pct) : '', (p.act && p.act.rateSource) || '',
            p.act && p.act.countedMins ? (p.act.countedMins / 60).toFixed(2) : '',
            p.act && p.act.units ? Math.round(p.act.units.IB) : '', p.act && p.act.units ? Math.round(p.act.units.OB) : '', p.act && p.act.known ? p.act.psScans : '',
            p.tot != null ? Math.round(p.tot) : '', p.act && p.act.lastAt ? at(p.act.lastAt) : '',
            p.idleMins != null ? Math.round(p.idleMins) : '', p.act && p.act.idleMax ? at(p.act.idleMax.start) : '', p.act && p.act.idleMax ? at(p.act.idleMax.end) : '',
            [...(p.sources || [])].join(' '), awayLabel(p, win),
            p.time && p.time.clockInAt != null ? at(p.time.clockInAt) : '', p.time && p.time.clockOutAt != null ? at(p.time.clockOutAt) : '',
            p.time && p.time.known ? Math.round(p.time.paidMins || 0) : ''].map(q).join(',');
        // A date range: one line per AA per shift, then their total.
        const lines = shown.flatMap(p => (p.range ? [...p.perShift.map(x => row('shift', x.p, x.win)), row('total', p, r.win)] : [row('shift', p, r.win)]));
        const blob = new Blob([[head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `ps_pulse_${siteCode(settings)}_${settings.side}${view.area !== 'ALL' ? '_' + view.area.replace(/\W+/g, '') : ''}_${r.win.key.replace(/\//g, '-')}_${hm(r.at).replace(':', '')}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    // ==========================================================
    //  BOOT
    // ==========================================================
    function bootLms() {
        loadSettings();
        mountFab();
        // Auto refresh while the board is open and the tab is visible; keep "x m ago" fresh.
        setInterval(() => {
            if (!state.open || document.hidden || state.busy || !followsLive()) return;
            if (Date.now() - state.lastAt >= (+settings.refreshMins || 3) * MIN) refresh();
        }, 15e3);
        setInterval(() => { if (state.open && !state.busy) render(); updateFab(); }, 30e3);
    }

    // ---------- Roster: rate badges on PS-zone cards only ----------
    const cardLogin = card => lower(card.getAttribute('data-user-id') || card.id || '');
    function badgeTip(p, r) {
        return [
            `${p.login} · ${(STATE_LABEL[p.state] || ['?'])[0]} · ${p.side} PS`,
            p.rate != null ? `${Math.round(p.rate)} UPH = ${Math.round(p.pct)}% of the ${p.goal} goal` : 'No rate yet',
            `TOT ${dur(p.tot)} · biggest idle ${dur(p.idleMins)} · last scan ${hm(p.act.lastAt)}`,
            p.issues.length ? 'Issues: ' + p.issues.join(', ') : 'Fine',
            `PS Pulse · ${hm(r.at)}`,
        ].join('\n');
    }
    function paintBadges() {
        if (!onRoster()) return;
        const r = state.liveResult;   // badges always show the running shift, whatever window the board is on
        const ps = new Map();
        // Only AAs this board counts: on a PS zone (Roster read) and still on PS.
        if (r && r.gate) r.people.forEach(p => { if (p.login && p.active && p.zr && p.zr.inPs) ps.set(p.login, p); });
        document.querySelectorAll('.associate-card').forEach(card => {
            if (card.closest('#psp-root')) return;
            const p = ps.get(cardLogin(card));
            let b = card.querySelector(':scope > .psp-card-badge');
            if (!p) { if (b) b.remove(); return; }
            const flag = p.issues.includes('lt') ? 'NO LT' : p.issues.includes('work') ? 'NOT PSing' : '';
            const main = p.rate != null ? `⚡ ${Math.round(p.rate)} ${p.side} UPH` : `⚡ ${p.side} PS · no rate`;
            const sig = [main, flag, pctClass(p.pct)].join('|');
            if (!b) {
                b = document.createElement('div');
                card.appendChild(b);
                if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
            }
            b.title = badgeTip(p, r);
            if (b.dataset.sig === sig) return;
            b.dataset.sig = sig;
            b.className = `psp-card-badge ${pctClass(p.pct)}${flag ? ' psp-card-flag' : ''}`;
            b.innerHTML = esc(main) + (flag ? `<small>${esc(flag)}</small>` : '');
        });
    }

    // On Roster: the same board and button, badges on PS-zone cards, and a Roster copy for an LMS board
    // that can't reach Roster itself.
    function bootRoster() {
        const m = location.pathname.match(/^\/roster\/([^/]+)\//);
        if (!m) return;
        const building = m[1].toLowerCase();
        loadSettings();
        settings.site = building.toUpperCase();
        mountFab();
        document.getElementById('psp-fab').classList.add('psp-fab-zr');   // sits above the PS Qualifier button

        let paintTimer = null;
        new MutationObserver(() => { clearTimeout(paintTimer); paintTimer = setTimeout(paintBadges, 500); })
            .observe(document.body, { childList: true, subtree: true });

        // Keep badges fresh while this tab is visible and shows PS cards (or the board is open).
        const showsPsCards = () => {
            const r = state.liveResult;
            if (!r) return true;
            const logins = new Set(r.people.filter(p => p.active && p.zr && p.zr.inPs).map(p => p.login));
            return [...document.querySelectorAll('.associate-card')].some(c => logins.has(cardLogin(c)));
        };
        setTimeout(() => { if (!document.hidden && !state.busy) refresh('live'); }, 3000);
        setInterval(() => {
            if (document.hidden || state.busy) return;
            const every = (+settings.refreshMins || 3) * MIN;
            if (state.open && followsLive()) { if (Date.now() - state.lastAt >= every) refresh(); return; }
            if (Date.now() - state.liveAt >= every && showsPsCards()) refresh('live');
        }, 15e3);
        setInterval(() => { if (state.open && !state.busy) render(); updateFab(); }, 30e3);

        let copying = false;
        const tick = async () => {
            if (copying || state.busy || document.hidden) return;
            const want = gmGet(K.want, 0);
            const snap = gmGet(K.zr, null);
            if (!want || Date.now() - want > 10 * MIN) return;
            if (snap && snap.building === building && Date.now() - snap.at < 2 * MIN) return;
            copying = true;
            try { gmSet(K.zr, await loadRoster(rosterGetter(), building)); } catch (e) { console.warn('[PS Pulse] Roster copy failed', e); } finally { copying = false; }
        };
        setInterval(tick, 30e3);
    }

    const api = {
        CONFIG, DEFAULTS, needsLmsSignIn, parseTotReport, readTotGaps, displayName, shiftWindow, activeShiftWindow, lastShiftWindow, buildShift, shiftHeaderLabel, customWindow, boardWindow, limiter, historyPeople, historySnap, areaOf,
        rangeWindows, aggregateShifts, totBlocks, inactiveLaborTracking, psRoleNames, workedMins, shiftPart, hourBuckets, cardShift, cardSummary, shiftLabel, breakOverlap, countedMins, parseLmsDate, parseDurationMinutes, timeKind,
        isPsTitle, titleSide, rowSide, roleSides, nameMatch, parseWatch, prettyZone, zrEmpId,
        analyzeTime, analyzeActivity, resolveSide, evaluate, sortPeople, summarize, buildCandidates, queryEnd,
        readActivityRows, readTimeRows, readIdentity, readHoursOnTask, parseRollup, rollupColumns, mergeRollups, loadRoster,
    };
    if (typeof globalThis !== 'undefined' && globalThis.__PSP_TEST__) { globalThis.__PSP_TEST__.api = api; return; }

    if (window.top !== window.self && !window.__PSP_DEMO__) return;   // not inside LMS's frames (the demo page may run in a preview frame)
    if (/roster\.example\.net$/.test(location.hostname)) bootRoster();
    else bootLms();
})();
