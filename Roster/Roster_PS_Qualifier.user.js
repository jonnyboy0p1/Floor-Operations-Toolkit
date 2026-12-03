// ==UserScript==
// @name         Roster PS Qualifier (QuickSight bridge)
// @namespace    https://roster.example.net/
// @version      1.1.0
// @description  Merges Vision Terra "Direct Paths Trained" + "Critical Roles" (QuickSight) with Roster rosters to flag who qualifies for IB / OB Problem Solve.
// @author       jroa
// @match        https://roster.example.net/roster/*
// @match        https://us-east-1.quicksight.aws.example.com/sn/account/examplebi/dashboards/d82d5ba8-8e63-425d-a889-40c6b494d08a*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @run-at       document-idle
// ==/UserScript==

/*
 * HOW IT WORKS
 *  1. On any Roster roster page click the "PS" button (bottom-right).
 *  2. Pick a scope (this roster / all six SITE1 rosters) and click "Pull from QuickSight".
 *  3. A QuickSight tab opens on the Vision Terra Associate Stats Card. The script types the roster
 *     logins into the "Logins" filter box after the logins already in it (those stay), presses
 *     Enter, closes the box, then reads "Direct Paths Trained" and "Critical Roles". At the end
 *     the box is put back to exactly what it had before.
 *     KEEP THAT TAB IN FRONT while it runs - QuickSight stops redrawing in background tabs. If the
 *     tab goes to the background the script pauses ("⏸ Click me" in the tab title) and carries on
 *     when you click it. If the filter box gets stuck it reloads the tab and resumes (up to 2 times).
 *  4. The tab closes itself. Roster cards get IB PS / OB PS chips and the panel lists every AA
 *     with the reason they do or don't qualify. Results are cached (Tampermonkey storage) for 24h.
 *
 * ELIGIBILITY (SITE1 Ambassador Resources). A red "Trained @ Site" X on a required path disqualifies.
 *   IB Dock PS          IB Dock trained @ site + >=120h IB Dock
 *   Receive Prep PS     Prep trained @ site + >=120h Prep
 *   Pallet Receive PS   "IB Dock Problem Solve" critical role ACTIVE + IB Dock trained @ site + >=120h IB Dock
 *   OB Sort/UIS PS      UIS trained @ site (5lb & 20lb or w/ SCP) + Manual Sort trained @ site + >=120h (see sortUisHoursMode)
 *   Outbound PS         Outbound Dock trained @ site + >=120h Outbound Dock
 * Hours are QuickSight's "Total Hours (Last 90/180 Days)" column: the path's retrain window,
 * which the dashboard says is 180 days for some paths (it does not say which).
 */

(function () {
    'use strict';

    // ==========================================================
    //  CONFIG
    // ==========================================================
    const CONFIG = {
        minHours: 120,
        // OB Sort/UIS PS has two prerequisite paths.
        //   'each' -> UIS >= 120h AND Manual Sort >= 120h
        //   'sum'  -> UIS + Manual Sort >= 120h combined
        sortUisHoursMode: 'each',
        batchSize: 200,
        staleAfterHours: 24,
        jobMaxAgeMin: 30,
        maxReloads: 2,
        qsDashboardUrl: 'https://us-east-1.quicksight.aws.example.com/sn/account/examplebi/dashboards/d82d5ba8-8e63-425d-a889-40c6b494d08a',
        qsSheet: 'STATS',
        qsLoginsControl: 'Logins',
        qsPathsVisual: 'Direct Paths Trained',
        qsRolesVisual: 'Critical Roles',
        areas: [
            { dept: 'ib', area: 'ibd',   label: 'IB Dock' },
            { dept: 'ib', area: 'rpnd',  label: 'RPND' },
            { dept: 'ob', area: 'flow',  label: 'Flow' },
            { dept: 'ob', area: 'fluid', label: 'Fluid' },
            { dept: 'ob', area: 'obd',   label: 'OB Dock' },
            { dept: 'ob', area: 'uis',   label: 'UIS' },
        ],
    };

    // Path names are exactly as they appear in "Direct Paths Trained"; role names as in "Critical Roles".
    const PS_RULES = [
        { key: 'ibdock',   side: 'IB', label: 'IB Dock PS',        col: 'IB Dock PS',
          heldRole: 'IB Dock Problem Solve',
          prereqs: [{ label: 'IB Dock', paths: ['IB Dock'] }] },
        { key: 'prep',     side: 'IB', label: 'Receive Prep PS',   col: 'Rcv Prep PS',
          heldRole: 'Receive/Prep Problem Solve',
          prereqs: [{ label: 'Prep', paths: ['Prep'] }] },
        { key: 'pallet',   side: 'IB', label: 'Pallet Receive PS', col: 'Pallet Rcv PS',
          heldRole: 'Pallet Receive Problem Solve', requiresRole: 'IB Dock Problem Solve', roleShort: 'IBD PS',
          prereqs: [{ label: 'IB Dock', paths: ['IB Dock'] }] },
        { key: 'sortuis',  side: 'OB', label: 'OB Sort/UIS PS',    col: 'Sort/UIS PS',
          heldRole: 'Sort/UIS Problem Solve', hoursMode: () => CONFIG.sortUisHoursMode,
          prereqs: [{ label: 'UIS', paths: ['UIS (5lb & 20lb)', 'UIS (w/ SCP)'] }, { label: 'Manual Sort', paths: ['Manual Sort'] }] },
        { key: 'outbound', side: 'OB', label: 'Outbound PS',       col: 'Outbound PS',
          heldRole: 'Transfer Out Problem Solve',
          prereqs: [{ label: 'Outbound Dock', paths: ['Outbound Dock'] }] },
    ];

    // ==========================================================
    //  SHARED HELPERS (storage is shared by both sites through Tampermonkey)
    // ==========================================================
    const K = { job: 'psq_job', progress: 'psq_progress', cache: 'psq_cache' };
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const gmGet = (k, d) => { try { const v = GM_getValue(k, null); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
    const gmSet = (k, v) => GM_setValue(k, JSON.stringify(v));
    function onValue(key, cb) {
        if (typeof GM_addValueChangeListener === 'function') { GM_addValueChangeListener(key, () => cb(gmGet(key, null))); return; }
        let last = GM_getValue(key, null);
        setInterval(() => { const v = GM_getValue(key, null); if (v !== last) { last = v; cb(gmGet(key, null)); } }, 1000);
    }
    async function waitFor(fn, timeout, every = 250) {
        const end = Date.now() + timeout;
        while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(every); }
        return null;
    }
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmtH = h => (h >= 100 ? Math.round(h) : Math.round(h * 10) / 10) + 'h';
    const num = s => { const n = parseFloat(String(s == null ? '' : s).replace(/,/g, '')); return isFinite(n) ? n : 0; };
    const debounce = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; };
    const ACTIVE_PHASES = ['queued', 'running', 'paused'];

    // ==========================================================
    //  QUICKSIGHT SIDE - runs only when Roster queued a job
    // ==========================================================
    const TA_SEL = '[data-automation-id="sheet_control_multi_line_textbox_input"]';
    const MENU_SEL = '[data-automation-id="sheet_control_value-menu"]';
    const recoverable = msg => Object.assign(new Error(msg), { recoverable: true });
    const splitValues = raw => String(raw || '').split(',').map(s => s.trim()).filter(Boolean);
    const loginTokens = raw => splitValues(raw).map(s => s.toLowerCase()).filter(s => /^[a-z0-9]{2,}$/.test(s));
    let qsBannerEl = null;
    let qsCtx = null; // { job, report } while a job is running

    function qsBanner(msg, kind) {
        if (!qsBannerEl) {
            qsBannerEl = document.createElement('div');
            qsBannerEl.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;max-width:360px;padding:12px 14px;border-radius:10px;font:13px/1.45 "Inter",Arial,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.28);color:#fff;';
            document.body.appendChild(qsBannerEl);
        }
        qsBannerEl.style.background = { error: '#b42318', done: '#067647', paused: '#b54708' }[kind] || '#232f3e';
        qsBannerEl.innerHTML = `<div style="font-weight:700;margin-bottom:4px">PS Qualifier</div><div>${esc(msg)}</div>` +
            (kind ? '' : '<div style="opacity:.75;margin-top:6px;font-size:12px">Keep this tab in front until it finishes. QuickSight pauses tables in background tabs.</div>');
    }

    // In a background tab QuickSight's filter editor never closes and its tables never refresh,
    // so every UI step waits here until the tab is visible again.
    async function qsWaitVisible() {
        if (!document.hidden) return;
        const title = document.title;
        document.title = '⏸ Click me · PS Qualifier paused';
        qsBanner('Paused: this tab is in the background. Click it and keep it in front to continue.', 'paused');
        if (qsCtx) qsCtx.report('paused', 'Paused: the QuickSight tab is in the background. Click it to continue');
        for (let n = 1; document.hidden; n++) {
            await sleep(1000);
            if (qsCtx && n % 10 === 0) { qsAssertActive(qsCtx.job); qsCtx.report('paused', 'Paused: the QuickSight tab is in the background. Click it to continue'); }
        }
        document.title = title;
        qsBanner('Resuming…');
        if (qsCtx) qsCtx.report('running', 'Resumed');
        await sleep(1000);
    }
    // Every wait inside a job also keeps its heartbeat fresh and notices a Cancel from Roster within ~10s.
    let qsLastBeat = 0;
    const vsleep = async ms => {
        await sleep(ms);
        await qsWaitVisible();
        if (qsCtx && Date.now() - qsLastBeat > 10e3) { qsLastBeat = Date.now(); qsAssertActive(qsCtx.job); }
    };

    async function qsMain() {
        const job = gmGet(K.job, null);
        if (!job || Date.now() - job.createdAt > CONFIG.jobMaxAgeMin * 60e3) return;
        const claimable = j => j && j.id === job.id && (j.status === 'pending' || (j.status === 'running' && Date.now() - (j.heartbeat || 0) > 45e3));
        if (!claimable(job)) return;
        qsBanner(job.reloads ? 'Reloaded to recover. Resuming…' : 'Waiting for the dashboard to load…');
        try {
            await qsPrepare();
            const cur = gmGet(K.job, null);
            if (!claimable(cur)) { qsBannerEl.remove(); return; }
            cur.status = 'running'; cur.heartbeat = Date.now();
            gmSet(K.job, cur);
            await qsRun(cur);
        } catch (e) {
            const cur = gmGet(K.job, null);
            const mine = cur && cur.id === job.id;
            const prev = gmGet(K.progress, {}) || {};
            if (e.recoverable && mine && (cur.reloads || 0) < CONFIG.maxReloads) {
                cur.status = 'pending'; cur.reloads = (cur.reloads || 0) + 1;
                gmSet(K.job, cur);
                gmSet(K.progress, Object.assign(prev, { jobId: job.id, phase: 'running', message: `${e.message} Reloading QuickSight and resuming (${cur.reloads}/${CONFIG.maxReloads})`, at: Date.now() }));
                qsBanner(`${e.message} Reloading to recover…`);
                await sleep(1500);
                location.reload();
                return;
            }
            const cancelled = !!e.cancelled;
            if (mine) { cur.status = cancelled ? 'cancelled' : 'error'; cur.error = e.message; gmSet(K.job, cur); }
            gmSet(K.progress, Object.assign(prev, { jobId: job.id, phase: cancelled ? 'cancelled' : 'error', message: e.message, at: Date.now() }));
            qsBanner(cancelled ? 'Cancelled. Your Logins filter was put back.' : `Stopped: ${e.message}`, cancelled ? 'done' : 'error');
        } finally {
            qsCtx = null;
        }
    }

    function qsAssertActive(job) {
        const cur = gmGet(K.job, null);
        if (!cur || cur.id !== job.id || cur.status === 'cancelled') throw Object.assign(new Error('Cancelled from Roster'), { cancelled: true });
        cur.heartbeat = Date.now();
        gmSet(K.job, cur);
    }

    async function qsPrepare() {
        const tab = await waitFor(() => [...document.querySelectorAll('[role="tab"]')].find(t => t.innerText.trim().toUpperCase() === CONFIG.qsSheet), 120e3);
        if (!tab) throw new Error(`Couldn't find the ${CONFIG.qsSheet} sheet. Is QuickSight signed in?`);
        if (tab.getAttribute('aria-selected') !== 'true') { tab.click(); await sleep(2500); }
        if (!await waitFor(qsLoginsControl, 30e3)) throw new Error(`Couldn't find the "${CONFIG.qsLoginsControl}" filter control.`);
        if (!await waitFor(() => qsVisual(CONFIG.qsPathsVisual), 30e3)) throw new Error(`Couldn't find the "${CONFIG.qsPathsVisual}" visual.`);
    }

    function qsLoginsControl() {
        const sel = `[data-automation-id="sheet_control"][data-automation-context="${CONFIG.qsLoginsControl}"]`;
        let ctl = document.querySelector(sel);
        if (!ctl) {
            const toggle = document.querySelector('[data-automation-id="sheet-control-panel-toggle-expand"]');
            if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
            ctl = document.querySelector(sel);
        }
        return ctl;
    }
    const qsLoginsShown = () => qsLoginsControl()?.querySelector('[data-automation-id="sheet_control_value"]')?.innerText || '';

    function qsVisual(title) {
        const h = [...document.querySelectorAll('h2.visual-title-label')].find(e => e.textContent.trim() === title);
        return h ? h.closest('[data-automation-id="analysis_visual"]') : null;
    }

    function mouseClick(el) {
        const r = el.getBoundingClientRect();
        const o = { bubbles: true, cancelable: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
        el.dispatchEvent(new PointerEvent('pointerdown', o));
        el.dispatchEvent(new MouseEvent('mousedown', o));
        el.dispatchEvent(new PointerEvent('pointerup', o));
        el.dispatchEvent(new MouseEvent('mouseup', o));
        el.dispatchEvent(new MouseEvent('click', o));
    }

    // Closes the Logins editor (Escape, then a backdrop click). QuickSight re-runs the tables only once it closes.
    async function qsCloseEditor() {
        for (const how of ['escape', 'backdrop']) {
            if (!document.querySelector(TA_SEL)) return true;
            await qsWaitVisible();
            const menu = document.querySelector(MENU_SEL);
            if (!menu) return true;
            if (how === 'escape') {
                (document.querySelector(TA_SEL) || menu).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }));
            } else if (menu.firstElementChild) {
                menu.firstElementChild.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            }
            for (let i = 0; i < 12 && document.querySelector(TA_SEL); i++) await vsleep(250);
        }
        return !document.querySelector(TA_SEL);
    }

    // Opens the Logins editor, replaces its text, presses Enter (which is what applies it) and closes it.
    async function qsSetLogins(value) {
        await qsWaitVisible();
        if (document.querySelector(TA_SEL) && !await qsCloseEditor()) throw recoverable('The Logins filter box is stuck open.');
        const box = qsLoginsControl()?.querySelector('[data-automation-id="sheet_control_value"]');
        if (!box) throw new Error('Logins filter control not found.');
        box.scrollIntoView({ block: 'center' });
        let ta = null;
        for (let attempt = 0; attempt < 3 && !ta; attempt++) {
            mouseClick(box);
            for (let i = 0; i < 10 && !ta; i++) { await vsleep(250); ta = document.querySelector(TA_SEL); }
            if (!ta) {
                box.focus();
                box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
                for (let i = 0; i < 6 && !ta; i++) { await vsleep(250); ta = document.querySelector(TA_SEL); }
            }
        }
        if (!ta) throw recoverable("Couldn't open the Logins filter box.");
        ta.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, value);
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        await vsleep(300);
        // QuickSight's box commits its text on an Enter keypress (it splits on commas); typing alone is only a draft.
        (document.querySelector(TA_SEL) || ta).dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, charCode: 13, which: 13, bubbles: true, cancelable: true }));
        await vsleep(400);
        if (!await qsCloseEditor()) throw recoverable('The Logins filter box would not close, so QuickSight never applied the logins.');
        await vsleep(300);
        const want = splitValues(value).map(s => s.toLowerCase()).sort().join(',');
        const got = splitValues(qsLoginsShown()).map(s => s.toLowerCase()).sort().join(',');
        if (want !== got) throw recoverable('The Logins filter did not take the new logins.');
    }

    function qsVisualState(v, kind) {
        const grid = v.querySelector('.grid-container');
        let els;
        if (kind === 'pivot') {
            els = [...v.querySelectorAll('[data-automation-id^="sn-table-row-"]')].filter(e => /^sn-table-row-\d+$/.test(e.getAttribute('data-automation-id')));
        } else {
            els = [...v.querySelectorAll(`[data-row-path][data-col-path="${qsColumnIndex(v, /^login$/i, '0')}"]`)];
        }
        const logins = [...new Set(els.map(e => (e.getAttribute('title') || '').trim().toLowerCase()).filter(Boolean))].sort();
        const empty = !v.querySelector('[data-row-path]') && /no data/i.test(v.innerText);
        const height = grid?.querySelector('.sizing-element')?.style.height || '';
        return { logins, empty, sig: empty ? 'empty' : `${height}|${logins.join(',')}` };
    }

    // Waits until the visual shows only logins from the box (the batch + the ones that were already there),
    // has changed from what it showed before (or shows batch logins), and has stopped changing.
    async function qsWaitFresh(title, kind, batchSet, allowed, preSig) {
        let last = null, stable = 0;
        for (let poll = 0; poll < 120; poll++) {
            const v = qsVisual(title);
            if (v) {
                const r = v.getBoundingClientRect();
                if (r.bottom < 0 || r.top > innerHeight) v.scrollIntoView({ block: 'start' });
                const grid = v.querySelector('.grid-container');
                if (grid && grid.scrollTop > 0) grid.scrollTop = 0;
                const st = qsVisualState(v, kind);
                let cand = null;
                if (st.empty) cand = 'empty';
                else if (st.logins.length && st.logins.every(l => allowed.has(l))
                         && (st.logins.some(l => batchSet.has(l)) || st.sig !== preSig || poll > 50)) cand = 'ok';
                const key = cand && cand + st.sig;
                if (key && key === last) { if (++stable >= (cand === 'empty' ? 8 : 3)) return cand; }
                else { last = key; stable = 0; }
            }
            await vsleep(500);
        }
        throw recoverable(`"${title}" did not refresh with the new logins.`);
    }

    function qsGridMetrics(v) {
        const sc = v.querySelector('.grid-container');
        const sizing = sc && sc.querySelector('.sizing-element');
        if (!sc || !sizing) return null;
        const anyCell = v.querySelector('[data-row-path][data-col-path]');
        const rowH = (anyCell && parseFloat(anyCell.style.height)) || 25;
        // The sizing element is offset by the header height and its height includes it.
        const total = Math.round((parseFloat(sizing.style.height) - (parseFloat(sizing.style.top) || 0)) / rowH);
        return { sc, rowH, total };
    }

    function qsColumnIndex(v, re, fallback) {
        for (const e of v.querySelectorAll('[data-automation-id^="sn-table-column-"]')) {
            const m = e.getAttribute('data-automation-id').match(/^sn-table-column-(\d+)$/);
            if (m && re.test(e.innerText.trim())) return m[1];
        }
        return fallback;
    }

    // QuickSight only renders the rows in view. Scroll the grid one screen at a time, wait for every row in
    // view to be fully drawn, then retry any row still missing. Returns the indexes that never completed.
    async function qsScanGrid(m, harvest, isComplete) {
        const { sc, rowH, total } = m;
        const settle = async (first, last) => {
            for (let k = 0; k < 30; k++) {
                await vsleep(150);
                harvest();
                let ok = true;
                for (let x = first; x <= last; x++) if (!isComplete(x)) { ok = false; break; }
                if (ok) return;
            }
        };
        let pos = 0;
        for (let guard = 0; guard < 5000; guard++) {
            sc.scrollTop = pos;
            const first = Math.floor(sc.scrollTop / rowH);
            const last = Math.min(total - 1, Math.floor((sc.scrollTop + sc.clientHeight) / rowH) - 2);
            await settle(first, last);
            if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1) break;
            pos = sc.scrollTop + Math.max(rowH, sc.clientHeight - rowH * 3);
        }
        await settle(Math.max(0, total - 3), total - 1);
        for (let x = 0; x < total; x++) {
            if (isComplete(x)) continue;
            sc.scrollTop = Math.max(0, x * rowH - rowH * 2);
            await settle(x, x);
        }
        const missing = [];
        for (let x = 0; x < total; x++) if (!isComplete(x)) missing.push(x);
        sc.scrollTop = 0;
        return missing;
    }

    // Pivot: row headers Login > Path > VC Level; columns Trained @ Site (1/0) and Total Hours.
    async function qsScrapePaths(v) {
        const m = qsGridMetrics(v);
        if (!m) return { rows: [], missing: 0 };
        const cTrained = qsColumnIndex(v, /trained/i, '0');
        const cHours = qsColumnIndex(v, /hours/i, '1');
        const hdr = {}, cell = {}, byIdx = {};
        const harvest = () => {
            v.querySelectorAll('[data-automation-id^="sn-table-row-"]').forEach(e => {
                const k = e.getAttribute('data-automation-id').slice(13);
                const t = e.getAttribute('title');
                if (t != null && /^\d+(\.\d+)*$/.test(k)) hdr[k] = t;
            });
            v.querySelectorAll('[data-row-path][data-col-path]').forEach(e => {
                const t = e.getAttribute('title');
                if (t == null) return;
                const rp = e.getAttribute('data-row-path');
                (cell[rp] || (cell[rp] = {}))[e.getAttribute('data-col-path')] = t;
                byIdx[Math.round(parseFloat(e.style.top) / m.rowH)] = rp;
            });
        };
        const isComplete = x => {
            const rp = byIdx[x];
            if (!rp) return false;
            const c = cell[rp], [i, j] = rp.split('.');
            return c[cTrained] != null && c[cHours] != null && hdr[i] != null && hdr[`${i}.${j}`] != null && hdr[rp] != null;
        };
        const missing = await qsScanGrid(m, harvest, isComplete);
        const rows = [];
        for (let x = 0; x < m.total; x++) {
            if (!isComplete(x)) continue;
            const rp = byIdx[x], [i, j] = rp.split('.');
            rows.push({ login: hdr[i], path: hdr[`${i}.${j}`], vc: hdr[rp], trained: cell[rp][cTrained] === '1', hours: num(cell[rp][cHours]) });
        }
        return { rows, missing: missing.length };
    }

    // Flat table: Login | Role Dept/Area | Role | STATUS | Hours (Last 7 Days)
    async function qsScrapeRoles(v) {
        const m = qsGridMetrics(v);
        if (!m) return { rows: [], missing: 0 };
        const cLogin = qsColumnIndex(v, /^login$/i, '0');
        const cArea = qsColumnIndex(v, /dept|area/i, '1');
        const cRole = qsColumnIndex(v, /^role$/i, '2');
        const cStatus = qsColumnIndex(v, /status/i, '3');
        const cHours = qsColumnIndex(v, /hours/i, '4');
        const cell = {}, byIdx = {};
        const harvest = () => {
            v.querySelectorAll('[data-row-path][data-col-path]').forEach(e => {
                const t = e.getAttribute('title');
                if (t == null) return;
                const rp = e.getAttribute('data-row-path');
                (cell[rp] || (cell[rp] = {}))[e.getAttribute('data-col-path')] = t;
                byIdx[Math.round(parseFloat(e.style.top) / m.rowH)] = rp;
            });
        };
        const isComplete = x => { const c = cell[byIdx[x]]; return !!c && c[cLogin] != null && c[cRole] != null && c[cStatus] != null; };
        const missing = await qsScanGrid(m, harvest, isComplete);
        const rows = [];
        for (let x = 0; x < m.total; x++) {
            if (!isComplete(x)) continue;
            const c = cell[byIdx[x]];
            rows.push({ login: c[cLogin], area: c[cArea] || '', role: c[cRole], status: String(c[cStatus]).toUpperCase(), hours7: num(c[cHours]) });
        }
        return { rows, missing: missing.length };
    }

    function qsMergeCache(batch, pathRows, roleRows, incomplete) {
        const cache = gmGet(K.cache, { data: {} });
        const now = Date.now();
        const recs = {};
        batch.forEach(l => { recs[l] = { paths: [], roles: [], fetchedAt: now, incomplete }; });
        pathRows.forEach(r => { const rec = recs[String(r.login).toLowerCase()]; if (rec) rec.paths.push({ path: r.path, vc: r.vc, trained: r.trained, hours: r.hours }); });
        roleRows.forEach(r => { const rec = recs[String(r.login).toLowerCase()]; if (rec) rec.roles.push({ area: r.area, role: r.role, status: r.status, hours7: r.hours7 }); });
        Object.assign(cache.data, recs);
        cache.updatedAt = now;
        gmSet(K.cache, cache);
    }

    async function qsRun(job) {
        // What was in the Logins box before we touched it: kept in every batch and put back at the end.
        if (job.originalValue == null) {
            job.originalValue = splitValues(qsLoginsShown()).join(',');
            gmSet(K.job, job);
        }
        const keep = loginTokens(job.originalValue);
        const all = [...new Set(job.logins.map(l => String(l).toLowerCase()))];
        const cache0 = gmGet(K.cache, { data: {} });
        const alreadyRead = l => { const r = cache0.data[l]; return r && r.fetchedAt >= job.createdAt && !r.incomplete; };
        const todo = job.reloads ? all.filter(l => !alreadyRead(l)) : all;
        const batches = [];
        for (let i = 0; i < todo.length; i += CONFIG.batchSize) batches.push(todo.slice(i, i + CONFIG.batchSize));
        let done = all.length - todo.length;
        const problems = [];
        const report = (phase, message, extra) => gmSet(K.progress, Object.assign(
            { jobId: job.id, phase, message, done, total: all.length, batches: batches.length, at: Date.now() }, extra));
        qsCtx = { job, report };

        let failure = null;
        try {
            for (let b = 0; b < batches.length; b++) {
                qsAssertActive(job);
                await qsWaitVisible();
                const batch = batches[b], batchSet = new Set(batch);
                const allowed = new Set([...keep, ...batch]);
                const tag = `Batch ${b + 1}/${batches.length}`;
                qsBanner(`${tag}: adding ${batch.length} logins to the Logins filter…`);
                report('running', `${tag}: adding ${batch.length} logins to the Logins filter`, { batch: b + 1 });

                const pv = qsVisual(CONFIG.qsPathsVisual), rv = qsVisual(CONFIG.qsRolesVisual);
                const prePaths = pv ? qsVisualState(pv, 'pivot').sig : '';
                const preRoles = rv ? qsVisualState(rv, 'table').sig : '';
                await qsSetLogins([...keep, ...batch.filter(l => !keep.includes(l))].join(','));

                const pState = await qsWaitFresh(CONFIG.qsPathsVisual, 'pivot', batchSet, allowed, prePaths);
                qsBanner(`${tag}: reading ${CONFIG.qsPathsVisual}…`);
                const paths = pState === 'empty' ? { rows: [], missing: 0 } : await qsScrapePaths(qsVisual(CONFIG.qsPathsVisual));
                qsAssertActive(job);

                const rState = await qsWaitFresh(CONFIG.qsRolesVisual, 'table', batchSet, allowed, preRoles);
                qsBanner(`${tag}: reading ${CONFIG.qsRolesVisual}…`);
                const roles = rState === 'empty' ? { rows: [], missing: 0 } : await qsScrapeRoles(qsVisual(CONFIG.qsRolesVisual));

                // Rows for the logins that were already in the box are expected; anything else means stale data.
                const stray = [...paths.rows, ...roles.rows].filter(r => !allowed.has(String(r.login).toLowerCase())).length;
                const incomplete = paths.missing > 0 || roles.missing > 0 || stray > 0;
                if (incomplete) problems.push({ batch: b + 1, pathsMissing: paths.missing, rolesMissing: roles.missing, stray });
                qsMergeCache(batch, paths.rows, roles.rows, incomplete);
                done += batch.length;
                report('running', `${tag} saved (${paths.rows.length} path rows, ${roles.rows.length} role rows)`, { batch: b + 1 });
            }
        } catch (e) {
            failure = e;
        }
        qsCtx = null; // so a Cancel can't interrupt putting the box back
        // A recoverable failure reloads the tab and resumes; the box is put back when the job really ends.
        if (!failure || !failure.recoverable) {
            try { await qsSetLogins(job.originalValue); } catch (e) { /* leave the filter as is */ }
        }
        if (failure) throw failure;

        const cur = gmGet(K.job, null);
        if (cur && cur.id === job.id) { cur.status = 'done'; cur.finishedAt = Date.now(); gmSet(K.job, cur); }
        const msg = `Read ${done} logins` + (problems.length ? `; ${problems.length} batch(es) incomplete, re-pull those AAs` : '');
        report('done', msg, { problems });
        qsBanner(`${msg}. Your Logins filter was put back. Closing…`, 'done');
        setTimeout(() => window.close(), 2500);
    }

    // ==========================================================
    //  ROSTER SIDE
    // ==========================================================
    let CACHE = { data: {} };
    const evalMemo = new Map();
    const S = { site: '', here: null, scope: 'here', roster: [], filter: 'all', q: '', loading: false, tab: null, rosterError: '' };

    function zrMain() {
        const m = location.pathname.match(/^\/roster\/([^/]+)\/([^/]+)\/([^/]+)/);
        if (!m) return;
        S.site = m[1].toLowerCase();
        const dept = m[2].toLowerCase(), area = m[3].toLowerCase();
        S.here = CONFIG.areas.find(a => a.dept === dept && a.area === area) || { dept, area, label: area.toUpperCase() };
        CACHE = gmGet(K.cache, { data: {} });
        zrStyles();
        zrFab();
        zrPaintCards();
        new MutationObserver(debounce(zrPaintCards, 400)).observe(document.body, { childList: true, subtree: true });
        setInterval(zrPaintCards, 5000);
        onValue(K.cache, c => { CACHE = c || { data: {} }; evalMemo.clear(); zrPaintCards(); zrRender(); });
        onValue(K.progress, zrOnProgress);
    }

    // ---------- eligibility ----------
    function evalRule(rule, rec) {
        const min = CONFIG.minHours;
        if (rec.incomplete) return { ok: false, near: false, short: '⚠ re-pull', detail: 'QuickSight read was incomplete for this batch, pull again' };
        const groups = rule.prereqs.map(g => {
            const rows = rec.paths.filter(p => g.paths.includes(p.path));
            const good = rows.filter(p => p.trained);
            return { label: g.label, rows, good, hours: good.reduce((s, p) => s + p.hours, 0) };
        });
        const fails = [];
        groups.forEach(g => {
            if (!g.rows.length) fails.push({ short: `no ${g.label}`, detail: `${g.label}: no training on file` });
            else if (!g.good.length) fails.push({ short: `✗ ${g.label} @ site`, detail: `${g.label}: red X, not trained @ site` });
        });
        if (rule.requiresRole) {
            const r = rec.roles.find(x => x.role === rule.requiresRole);
            if (!r) fails.push({ short: `no ${rule.roleShort}`, detail: `${rule.requiresRole}: not on Critical Roles` });
            else if (r.status !== 'ACTIVE') fails.push({ short: `${rule.roleShort} ${r.status.toLowerCase()}`, detail: `${rule.requiresRole}: ${r.status}` });
        }
        const mode = rule.hoursMode ? rule.hoursMode() : 'each';
        const total = groups.reduce((s, g) => s + g.hours, 0);
        const counted = mode === 'sum' ? total : Math.min(...groups.map(g => g.hours));
        const hoursText = groups.map(g => `${g.label} ${fmtH(g.hours)}`).join(' + ') + (mode === 'sum' && groups.length > 1 ? ` = ${fmtH(total)}` : '');
        const need = `need ${min}h${groups.length > 1 ? (mode === 'sum' ? ' combined' : ' each') : ''}`;
        if (counted < min) fails.push({ short: `${fmtH(counted)}/${min}`, detail: `Hours: ${hoursText} (${need})`, hours: true });
        const held = rule.heldRole && rec.roles.find(x => x.role === rule.heldRole);
        const heldText = held ? `\nCritical Roles: ${rule.heldRole} = ${held.status}` : '';
        if (!fails.length) return { ok: true, short: '✓ ' + fmtH(counted), detail: `Qualifies: ${hoursText}${heldText}` };
        const near = fails.length === 1 && fails[0].hours && counted >= min * 0.75;
        return { ok: false, near, short: fails[0].short, detail: fails.map(f => f.detail).join('\n') + heldText };
    }

    function zrEval(login) {
        if (evalMemo.has(login)) return evalMemo.get(login);
        const rec = CACHE.data && CACHE.data[login];
        let ev = null;
        if (rec) {
            ev = { rec, rules: {}, partial: !!rec.incomplete, found: rec.paths.length + rec.roles.length > 0,
                   stale: Date.now() - rec.fetchedAt > CONFIG.staleAfterHours * 3600e3 };
            PS_RULES.forEach(r => { ev.rules[r.key] = evalRule(r, rec); });
            ev.IB = PS_RULES.some(r => r.side === 'IB' && ev.rules[r.key].ok);
            ev.OB = PS_RULES.some(r => r.side === 'OB' && ev.rules[r.key].ok);
        }
        evalMemo.set(login, ev);
        return ev;
    }

    const ruleTooltip = ev => PS_RULES.map(r => `${ev.rules[r.key].ok ? '✓' : '✗'} ${r.label}: ${ev.rules[r.key].detail.replace(/\n/g, '; ')}`).join('\n');

    // ---------- roster cards ----------
    function zrPaintCards() {
        document.querySelectorAll('.associate-card[data-user-id]').forEach(card => {
            const login = (card.getAttribute('data-user-id') || '').toLowerCase();
            const ev = zrEval(login);
            const sig = login + ':' + (ev ? `${+ev.IB}${+ev.OB}${ev.partial ? 'p' : ''}${CACHE.updatedAt || ''}` : 'none');
            let row = card.querySelector(':scope > .psq-chips');
            if (card.dataset.psqSig === sig && (!!row === !!(ev && (ev.IB || ev.OB || ev.partial)))) return;
            card.dataset.psqSig = sig;
            if (!ev || !(ev.IB || ev.OB || ev.partial)) { if (row) row.remove(); return; }
            if (!row) { row = document.createElement('div'); row.className = 'psq-chips'; card.appendChild(row); }
            row.innerHTML = (ev.IB ? '<span class="psq-chip psq-chip-ib">IB PS</span>' : '') +
                            (ev.OB ? '<span class="psq-chip psq-chip-ob">OB PS</span>' : '') +
                            (ev.partial ? '<span class="psq-chip psq-chip-warn">PS ?</span>' : '');
            row.title = ruleTooltip(ev);
        });
    }

    // ---------- roster data ----------
    async function zrFetchArea(a) {
        const base = `/roster/api/${S.site}/${a.dept}/${a.area}/live/`;
        const get = async p => {
            const r = await fetch(base + p, { credentials: 'include', headers: { Accept: 'application/json' } });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
        };
        const [avail, staffed] = await Promise.all([get('available_associates/'), get('current_staffing/')]);
        const out = [];
        const add = (p, zone) => {
            const login = String(p.user_id || '').toLowerCase();
            if (login) out.push({ login, name: p.employee_name || p.employee_fname || '', area: a, zone, perms: (p.permission_profiles || []).map(x => x && x.name).filter(Boolean) });
        };
        (Array.isArray(avail) ? avail : []).forEach(p => add(p, null));
        if (staffed && typeof staffed === 'object' && !Array.isArray(staffed)) {
            Object.entries(staffed).forEach(([zone, list]) => (Array.isArray(list) ? list : []).forEach(p => add(p, zone)));
        }
        return out;
    }

    async function zrLoadRoster() {
        const areas = S.scope === 'all' ? CONFIG.areas : [S.here];
        S.loading = true; S.rosterError = ''; zrRender();
        const results = await Promise.allSettled(areas.map(zrFetchArea));
        const map = new Map(), failed = [];
        results.forEach((r, i) => {
            if (r.status !== 'fulfilled') { failed.push(areas[i].label); return; }
            r.value.forEach(aa => { const ex = map.get(aa.login); if (!ex || (!ex.zone && aa.zone)) map.set(aa.login, aa); });
        });
        S.roster = [...map.values()].sort((a, b) => (a.name || a.login).localeCompare(b.name || b.login));
        S.rosterError = failed.length ? `Couldn't load: ${failed.join(', ')}` : '';
        S.loading = false;
        zrRender();
    }

    const isPsZone = z => /problem[-_ ]?solve/i.test(z || '');
    const hasPerm = (aa, side) => aa.perms.includes(side === 'IB' ? 'IB PS' : 'OB PS');
    const psPerms = aa => aa.perms.filter(p => /problem solve|\bPS\b/i.test(p));
    const needsPull = aa => { const rec = CACHE.data[aa.login]; return !rec || rec.incomplete || Date.now() - rec.fetchedAt > CONFIG.staleAfterHours * 3600e3; };

    const FILTERS = [
        { key: 'all',    label: 'All',                        test: () => true },
        { key: 'ib',     label: 'IB qualified',               test: (aa, ev) => ev && ev.IB },
        { key: 'ob',     label: 'OB qualified',               test: (aa, ev) => ev && ev.OB },
        { key: 'gap',    label: 'Qualified, no ZR PS perm',   test: (aa, ev) => ev && ((ev.IB && !hasPerm(aa, 'IB')) || (ev.OB && !hasPerm(aa, 'OB'))) },
        { key: 'perm',   label: 'ZR PS perm, not qualified',  test: (aa, ev) => ev && ev.found && !ev.partial && ((hasPerm(aa, 'IB') && !ev.IB) || (hasPerm(aa, 'OB') && !ev.OB)) },
        { key: 'zone',   label: 'In PS zone, not qualified',  test: (aa, ev) => ev && ev.found && !ev.partial && isPsZone(aa.zone) && !ev[aa.area.dept === 'ib' ? 'IB' : 'OB'] },
        { key: 'nodata', label: 'No QuickSight data',         test: (aa, ev) => !ev || !ev.found },
    ];

    // ---------- pull ----------
    function zrStartPull(all) {
        const logins = S.roster.filter(aa => all || needsPull(aa)).map(aa => aa.login);
        if (!logins.length) return;
        const running = gmGet(K.job, null);
        if (running && running.status === 'running' && Date.now() - (running.heartbeat || 0) < 45e3 &&
            !confirm('A QuickSight pull is already running. Replace it?')) return;
        const job = { id: 'j' + Date.now().toString(36), createdAt: Date.now(), logins, status: 'pending', from: location.pathname };
        gmSet(K.job, job);
        gmSet(K.progress, { jobId: job.id, phase: 'queued', message: 'Opening QuickSight… keep that tab in front until it finishes', done: 0, total: logins.length, at: Date.now() });
        S.tab = GM_openInTab(CONFIG.qsDashboardUrl, { active: true, insert: true, setParent: true });
    }

    function zrCancel() {
        const job = gmGet(K.job, null);
        if (job && (job.status === 'pending' || job.status === 'running')) { job.status = 'cancelled'; gmSet(K.job, job); }
        gmSet(K.progress, { jobId: job && job.id, phase: 'cancelled', message: 'Cancelling… (QuickSight puts your filter back first)', at: Date.now() });
    }

    function zrOnProgress(p) {
        const fab = document.getElementById('psq-fab');
        if (fab) fab.classList.toggle('psq-busy', !!(p && ACTIVE_PHASES.includes(p.phase)));
        if (p && (p.phase === 'done' || p.phase === 'error' || p.phase === 'cancelled') && S.tab) {
            try { S.tab.close(); } catch (e) { /* tab already closed */ }
            S.tab = null;
        }
        zrRenderProgress(p);
    }

    // ---------- UI ----------
    function zrStyles() {
        const css = `
#psq-fab{position:fixed;right:18px;bottom:18px;z-index:99990;width:52px;height:52px;border-radius:50%;border:none;cursor:pointer;
  background:#232f3e;color:#fff;font:700 15px/1 "Inter",Arial,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3);}
#psq-fab:hover{background:#37475a}
#psq-fab.psq-busy::after{content:'';position:absolute;inset:-4px;border-radius:50%;border:3px solid #ff9900;border-right-color:transparent;animation:psq-spin 1s linear infinite}
@keyframes psq-spin{to{transform:rotate(360deg)}}
.psq-chips{display:flex;gap:3px;justify-content:center;flex-wrap:wrap;margin-top:3px;width:100%}
.psq-chip{font:700 9px/1 "Inter",Arial,sans-serif;padding:3px 5px;border-radius:4px;color:#fff;letter-spacing:.2px}
.psq-chip-ib{background:#067647}.psq-chip-ob{background:#175cd3}.psq-chip-warn{background:#b54708}
#psq-overlay{position:fixed;inset:0;z-index:99995;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font:13px/1.4 "Inter",Arial,sans-serif;color:#1d2939}
#psq-modal{background:#fff;width:min(1180px,96vw);height:min(860px,92vh);border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.35);display:flex;flex-direction:column;overflow:hidden}
#psq-modal header{display:flex;align-items:center;gap:16px;padding:14px 18px;background:#232f3e;color:#fff;flex-wrap:wrap}
.psq-title{font-size:17px;font-weight:700;display:flex;align-items:center;gap:8px}
.psq-site{background:#ff9900;color:#232f3e;font-size:11px;padding:2px 7px;border-radius:10px}
.psq-scope{display:flex;gap:14px;font-size:13px}.psq-scope label{cursor:pointer;display:flex;gap:5px;align-items:center}
.psq-x{margin-left:auto;background:none;border:none;color:#fff;font-size:20px;cursor:pointer;opacity:.8}.psq-x:hover{opacity:1}
.psq-rules{padding:8px 18px;background:#f2f4f7;border-bottom:1px solid #e4e7ec;font-size:12px;color:#475467}
.psq-actions{display:flex;gap:8px;align-items:center;padding:12px 18px 6px;flex-wrap:wrap}
.psq-btn{border:1px solid #d0d5dd;background:#fff;color:#344054;border-radius:8px;padding:7px 12px;font:600 13px "Inter",Arial,sans-serif;cursor:pointer}
.psq-btn:hover{background:#f9fafb}.psq-btn:disabled{opacity:.5;cursor:default}
.psq-btn-primary{background:#ff9900;border-color:#ff9900;color:#232f3e}.psq-btn-primary:hover{background:#ffad33}
#psq-status{color:#475467;font-size:12px;margin-left:4px}
#psq-progress{padding:0 18px;display:none}
#psq-progress .psq-bar{height:6px;background:#eaecf0;border-radius:3px;overflow:hidden}
#psq-progress .psq-fill{height:100%;background:#ff9900;width:0;transition:width .3s}
#psq-progress .psq-msg{font-size:12px;color:#475467;margin-top:4px}
#psq-progress.psq-err .psq-msg{color:#b42318;font-weight:600}
#psq-progress.psq-paused .psq-msg{color:#b54708;font-weight:600}
.psq-filters{display:flex;gap:6px;align-items:center;padding:10px 18px;flex-wrap:wrap;border-bottom:1px solid #e4e7ec}
.psq-f{border:1px solid #d0d5dd;background:#fff;border-radius:16px;padding:4px 10px;font-size:12px;cursor:pointer;color:#344054}
.psq-f b{margin-left:4px}.psq-f.on{background:#232f3e;border-color:#232f3e;color:#fff}
#psq-search{margin-left:auto;border:1px solid #d0d5dd;border-radius:8px;padding:6px 10px;font-size:13px;width:220px}
#psq-table-wrap{flex:1;overflow:auto}
#psq-table{border-collapse:collapse;width:100%;font-size:12px}
#psq-table th{position:sticky;top:0;background:#f9fafb;text-align:left;padding:8px 10px;border-bottom:1px solid #e4e7ec;font-weight:600;color:#475467;white-space:nowrap;z-index:1}
#psq-table td{padding:7px 10px;border-bottom:1px solid #f2f4f7;vertical-align:top}
#psq-table tr:hover td{background:#fcfcfd}
.psq-aa b{display:block;font-size:13px}.psq-aa span{color:#667085}
.psq-zone-ps{color:#b54708;font-weight:600}
.psq-perm{display:inline-block;background:#eef4ff;color:#3538cd;border-radius:4px;padding:1px 5px;margin:0 3px 3px 0;font-size:11px}
.psq-ok{color:#067647;font-weight:700}.psq-no{color:#b42318}.psq-near{color:#b54708;font-weight:600}.psq-na{color:#98a2b3}
.psq-empty{padding:40px;text-align:center;color:#667085}
#psq-modal footer{padding:8px 18px;border-top:1px solid #e4e7ec;font-size:11px;color:#667085;background:#fcfcfd}`;
        const s = document.createElement('style');
        s.textContent = css;
        document.head.appendChild(s);
    }

    function zrFab() {
        const b = document.createElement('button');
        b.id = 'psq-fab';
        b.textContent = 'PS';
        b.title = 'PS Qualifier: who qualifies for IB / OB Problem Solve';
        b.addEventListener('click', zrOpenPanel);
        document.body.appendChild(b);
        const p = gmGet(K.progress, null);
        if (p && ACTIVE_PHASES.includes(p.phase) && Date.now() - p.at < 120e3) b.classList.add('psq-busy');
    }

    function zrOpenPanel() {
        if (document.getElementById('psq-overlay')) return;
        const o = document.createElement('div');
        o.id = 'psq-overlay';
        const ib = PS_RULES.filter(r => r.side === 'IB').map(r => r.label).join(' · ');
        const ob = PS_RULES.filter(r => r.side === 'OB').map(r => r.label).join(' · ');
        o.innerHTML = `
<div id="psq-modal">
  <header>
    <div class="psq-title">PS Qualifier <span class="psq-site">${esc(S.site.toUpperCase())}</span></div>
    <div class="psq-scope">
      <label><input type="radio" name="psq-scope" value="here" ${S.scope === 'here' ? 'checked' : ''}> This roster (${esc(S.here.label)})</label>
      <label><input type="radio" name="psq-scope" value="all" ${S.scope === 'all' ? 'checked' : ''}> All ${CONFIG.areas.length} rosters</label>
    </div>
    <button class="psq-x" title="Close">✕</button>
  </header>
  <div class="psq-rules"><b>Qualifies</b> = prerequisite path ✓ Trained @ Site + ≥${CONFIG.minHours}h · <b>IB:</b> ${esc(ib)} · <b>OB:</b> ${esc(ob)} · a red ✗ disqualifies</div>
  <div class="psq-actions">
    <button class="psq-btn psq-btn-primary" id="psq-pull">Pull from QuickSight</button>
    <button class="psq-btn" id="psq-pull-all">Re-pull everyone</button>
    <button class="psq-btn" id="psq-cancel" style="display:none">Cancel pull</button>
    <button class="psq-btn" id="psq-csv">⬇ CSV</button>
    <span id="psq-status"></span>
  </div>
  <div id="psq-progress"><div class="psq-bar"><div class="psq-fill"></div></div><div class="psq-msg"></div></div>
  <div class="psq-filters"><span id="psq-fchips"></span><input id="psq-search" placeholder="Search login, name, zone…"></div>
  <div id="psq-table-wrap"></div>
  <footer>Hours are QuickSight "Total Hours (Last 90/180 Days)": each path's retrain window, which is 180 days for some paths. Sort/UIS hours rule: ${CONFIG.sortUisHoursMode === 'each' ? `${CONFIG.minHours}h in UIS and ${CONFIG.minHours}h in Manual Sort` : `${CONFIG.minHours}h combined`}. QuickSight data is cached ${CONFIG.staleAfterHours}h. Hover a cell for details.</footer>
</div>`;
        document.body.appendChild(o);
        o.addEventListener('click', e => { if (e.target === o) zrClosePanel(); });
        o.querySelector('.psq-x').addEventListener('click', zrClosePanel);
        o.querySelectorAll('input[name="psq-scope"]').forEach(r => r.addEventListener('change', () => { S.scope = r.value; zrLoadRoster(); }));
        o.querySelector('#psq-pull').addEventListener('click', () => zrStartPull(false));
        o.querySelector('#psq-pull-all').addEventListener('click', () => zrStartPull(true));
        o.querySelector('#psq-cancel').addEventListener('click', zrCancel);
        o.querySelector('#psq-csv').addEventListener('click', zrCsv);
        o.querySelector('#psq-search').addEventListener('input', e => { S.q = e.target.value.trim().toLowerCase(); zrRender(); });
        document.addEventListener('keydown', zrEscClose);
        zrRenderProgress(gmGet(K.progress, null));
        zrLoadRoster();
    }

    function zrEscClose(e) { if (e.key === 'Escape') zrClosePanel(); }
    function zrClosePanel() { document.getElementById('psq-overlay')?.remove(); document.removeEventListener('keydown', zrEscClose); }

    function zrRenderProgress(p) {
        const box = document.getElementById('psq-progress');
        if (!box) return;
        const job = gmGet(K.job, null);
        const mine = p && job && p.jobId === job.id;
        const active = mine && ACTIVE_PHASES.includes(p.phase) && Date.now() - p.at < 120e3;
        const finished = mine && (p.phase === 'error' || p.phase === 'cancelled' || p.phase === 'done') && Date.now() - p.at < 10 * 60e3;
        box.style.display = active || finished ? 'block' : 'none';
        box.classList.toggle('psq-err', !!(mine && p.phase === 'error'));
        box.classList.toggle('psq-paused', !!(mine && p.phase === 'paused'));
        document.getElementById('psq-cancel').style.display = active ? '' : 'none';
        if (!mine) return;
        box.querySelector('.psq-fill').style.width = (p.total ? Math.round(100 * (p.done || 0) / p.total) : 0) + '%';
        let msg = p.message || '';
        if (p.phase === 'queued') msg += '. If no QuickSight tab opened, check that Tampermonkey can open tabs.';
        if (p.phase === 'error') msg = 'QuickSight pull stopped: ' + msg;
        if (p.phase === 'done' && p.problems && p.problems.length) msg += '. Rows marked ⚠ need a re-pull.';
        box.querySelector('.psq-msg').textContent = msg;
    }

    function zrCell(res) {
        if (!res) return '<span class="psq-na">-</span>';
        const cls = res.ok ? 'psq-ok' : res.near ? 'psq-near' : 'psq-no';
        return `<span class="${cls}" title="${esc(res.detail)}">${esc(res.short)}</span>`;
    }

    function zrRows() {
        const q = S.q;
        return S.roster.filter(aa => !q || aa.login.includes(q) || (aa.name || '').toLowerCase().includes(q) || (aa.zone || '').toLowerCase().includes(q));
    }

    function zrRender() {
        const wrap = document.getElementById('psq-table-wrap');
        if (!wrap) return;
        const status = document.getElementById('psq-status');
        const pullBtn = document.getElementById('psq-pull');
        const need = S.roster.filter(needsPull).length;
        pullBtn.disabled = S.loading || !need;
        pullBtn.textContent = need ? `Pull from QuickSight (${need} AA${need === 1 ? '' : 's'})` : 'QuickSight data up to date';
        document.getElementById('psq-pull-all').disabled = S.loading || !S.roster.length;
        const ages = S.roster.map(aa => CACHE.data[aa.login]).filter(Boolean).map(r => r.fetchedAt);
        const oldest = ages.length ? Math.min(...ages) : 0;
        status.textContent = S.loading ? 'Loading roster…' : (S.rosterError ? S.rosterError + ' · ' : '') +
            `${S.roster.length} AAs` + (oldest ? ` · QuickSight data from ${new Date(oldest).toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '');

        const base = zrRows();
        const fchips = document.getElementById('psq-fchips');
        fchips.innerHTML = FILTERS.map(f => {
            const n = base.filter(aa => f.test(aa, zrEval(aa.login))).length;
            return `<button class="psq-f ${S.filter === f.key ? 'on' : ''}" data-f="${f.key}">${esc(f.label)}<b>${n}</b></button>`;
        }).join(' ');
        fchips.querySelectorAll('.psq-f').forEach(b => b.addEventListener('click', () => { S.filter = b.dataset.f; zrRender(); }));

        if (S.loading && !S.roster.length) { wrap.innerHTML = '<div class="psq-empty">Loading roster from Roster…</div>'; return; }
        const filt = FILTERS.find(f => f.key === S.filter) || FILTERS[0];
        const rows = base.filter(aa => filt.test(aa, zrEval(aa.login)));
        if (!rows.length) { wrap.innerHTML = `<div class="psq-empty">${S.roster.length ? 'No associates match this filter.' : 'No associates on this roster right now.'}</div>`; return; }
        const head = `<tr><th>Associate</th><th>Where</th><th>ZR PS perms</th>${PS_RULES.map(r => `<th title="${esc(r.label)}">${esc(r.col)}</th>`).join('')}</tr>`;
        const body = rows.map(aa => {
            const ev = zrEval(aa.login);
            const where = `${esc(aa.area.label)} · <span class="${isPsZone(aa.zone) ? 'psq-zone-ps' : ''}">${esc(aa.zone || 'Available')}</span>`;
            const perms = psPerms(aa).map(p => `<span class="psq-perm">${esc(p)}</span>`).join('') || '<span class="psq-na">none</span>';
            const cells = PS_RULES.map(r => `<td>${ev ? (ev.found ? zrCell(ev.rules[r.key]) : '<span class="psq-na" title="Login not found in QuickSight">not in QS</span>') : '<span class="psq-na" title="Not pulled yet">-</span>'}</td>`).join('');
            return `<tr><td class="psq-aa"><b>${esc(aa.name || aa.login)}</b><span>${esc(aa.login)}</span></td><td>${where}</td><td>${perms}</td>${cells}</tr>`;
        }).join('');
        wrap.innerHTML = `<table id="psq-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    }

    function zrCsv() {
        const filt = FILTERS.find(f => f.key === S.filter) || FILTERS[0];
        const rows = zrRows().filter(aa => filt.test(aa, zrEval(aa.login)));
        if (!rows.length) return;
        const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
        const header = ['Login', 'Name', 'Roster', 'Zone', 'ZR PS perms', 'IB PS qualified', 'OB PS qualified',
            ...PS_RULES.flatMap(r => [r.label, `${r.label} detail`]), 'QuickSight pulled'];
        const lines = rows.map(aa => {
            const ev = zrEval(aa.login);
            return [aa.login, aa.name, aa.area.label, aa.zone || 'Available', psPerms(aa).join('; '),
                ev ? (ev.IB ? 'Y' : 'N') : '', ev ? (ev.OB ? 'Y' : 'N') : '',
                ...PS_RULES.flatMap(r => ev ? [ev.rules[r.key].ok ? 'Y' : 'N', ev.rules[r.key].detail.replace(/\n/g, '; ')] : ['', '']),
                ev ? new Date(ev.rec.fetchedAt).toLocaleString() : ''].map(q).join(',');
        });
        const blob = new Blob([[header.map(q).join(','), ...lines].join('\n')], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `ps_qualifier_${S.site}_${S.scope === 'all' ? 'all' : S.here.area}_${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    // ==========================================================
    //  START (after every declaration above is initialized)
    // ==========================================================
    if (/quicksight\.aws\.example\.com$/.test(location.hostname)) qsMain();
    else zrMain();
})();
