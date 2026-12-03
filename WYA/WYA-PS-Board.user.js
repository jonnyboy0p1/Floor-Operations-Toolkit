// ==UserScript==
// @name         WYA – Problem Solve board (Roster Quality tab)
// @namespace    wya.site1
// @version      9.10.0
// @description  Live PS board on the Roster IB Quality (IQ) roster page: where every PS associate is, PS count per area and location, add / move / remove AAs like the roster, piles focus, and the Count Portal piles counts with the change from one audit to the next. Also gives every Roster page a dark theme (Auto / Dark / Light, switch in the top-right corner) that sticks across pages and tabs.
// @match        https://roster.example.net/*
// @match        https://roster.example.net/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      count-portal.corp.example.com
// ==/UserScript==

(function () {
  'use strict';

  // Roster's own objects (SweetAlert, rosterManager) live on the page window, not the Tampermonkey sandbox
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // Shown under the board title; bump the last number with each release while in alpha
  const DISPLAY_VERSION = 'alpha v0.00.21';
  const BUILT_BY = 'Built by Jonathan Roa';

  const BOARD_TYPE = 'live';
  const REFRESH_MS = 30 * 1000;
  const LAYOUT_TTL_MS = 5 * 60 * 1000;
  // Areas to leave off the board (Learning only has PS training, not PS locations)
  const SKIP_AREAS = ['learn'];

  const building = location.pathname.split('/')[2];
  const COLLAPSE_KEY = 'wya-ps-collapsed';
  const THEME_KEY = 'wya-theme';
  const FOCUS_KEY = `wya-ps-focus-${building}`;
  const DRAG_TYPE = 'application/x-wya-ps';

  // A zone is a PS location if its section or zone is named Problem Solve, or it uses a PS permission profile
  const PS_NAME = /problem[\s_-]*solve/i;
  const PS_PERMISSION = /(^|\s)PS$|problem[\s_-]*solve/i;
  const isPsZone = (section, zone) =>
    PS_NAME.test(section.section_name) || PS_NAME.test(zone.zone_name) || PS_PERMISSION.test(zone.permission_profile_name || '');

  // ---------- styles ----------
  const css = `
    #wya-ps-card { margin-bottom: 20px; }
    #wya-ps-card > .card-header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    #wya-ps-card .wya-tag { background: #2563eb; color: #fff; font-size: 11px; font-weight: 800; letter-spacing: .04em; padding: 2px 8px; border-radius: 999px; }
    #wya-ps-card .wya-title { display: flex; flex-direction: column; line-height: 1.2; }
    #wya-ps-card .wya-version { font-size: 11px; font-weight: 700; color: #b45309; letter-spacing: .02em; margin-top: 2px; }
    #wya-ps-card .wya-credit { font-size: 11px; color: #6b7280; }
    #wya-ps-card .wya-updated { color: #6b7280; font-size: 12px; font-weight: 400; }
    #wya-ps-card .wya-refresh { border: 1px solid #d1d5db; background: #fff; border-radius: 6px; padding: 2px 10px; font: inherit; font-size: 12px; cursor: pointer; }
    #wya-ps-card > .card-content { padding: 16px; display: flex; flex-direction: column; gap: 18px; }

    .wya-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .wya-chip { border: 1px solid #e5e7eb; background: #fff; border-radius: 999px; padding: 4px 12px; cursor: pointer; font: inherit; font-size: 13px; }
    .wya-chip b { margin-left: 6px; }
    .wya-chip.zero b { color: #b45309; }

    .wya-focus-strip { border: 1px solid #fdba74; background: #fff7ed; border-radius: 10px; padding: 10px 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .wya-focus-strip > strong { color: #9a3412; margin-right: 4px; }
    .wya-focus-item { border: 1px solid #fdba74; background: #fff; border-radius: 999px; padding: 3px 10px; font: inherit; font-size: 13px; cursor: pointer; }
    .wya-focus-item.nobody { border-color: #dc2626; color: #b91c1c; }

    .wya-area-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; cursor: pointer; user-select: none; padding-bottom: 6px; border-bottom: 1px solid #e5e7eb; margin-bottom: 10px; }
    .wya-area-head h3 { margin: 0; font-size: 15px; }
    .wya-area-head .wya-dept { font-size: 11px; font-weight: 800; padding: 1px 7px; border-radius: 4px; color: #fff; }
    .wya-area-head .wya-dept.ib { background: #2563eb; }
    .wya-area-head .wya-dept.ob { background: #0d9488; }
    .wya-area-head .wya-dept.sp { background: #7c3aed; }
    .wya-area-head .wya-area-stats { margin-left: auto; font-size: 13px; color: #374151; }
    .wya-area-head a { font-size: 12px; color: #6b7280; }
    .wya-area.collapsed .wya-grid { display: none; }

    .wya-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
    .wya-loc { border: 1px solid #e5e7eb; border-left: 4px solid #2563eb; border-radius: 10px; padding: 10px 12px; background: #fff; display: flex; flex-direction: column; gap: 8px; transition: box-shadow .15s, background .15s; }
    .wya-loc.closed { border-left-color: #cbd5e1; background: #f8fafc; }
    .wya-loc.empty:not(.closed) { border-left-color: #f59e0b; }
    .wya-loc.focus { border-color: #fb923c; border-left: 6px solid #ea580c; background: #fff7ed; }
    .wya-loc.drop-ok { box-shadow: 0 0 0 3px #60a5fa; background: #eff6ff; }
    .wya-loc-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .wya-loc-name { font-weight: 800; font-size: 15px; margin-right: auto; }
    .wya-count { font-weight: 800; font-size: 13px; padding: 2px 10px; border-radius: 999px; background: #e0e7ff; color: #1e3a8a; white-space: nowrap; }
    .wya-loc.closed .wya-count { background: #e5e7eb; color: #6b7280; }
    .wya-loc.short .wya-count { background: #fef3c7; color: #92400e; }
    .wya-flame { border: 0; background: none; cursor: pointer; font-size: 15px; padding: 0 2px; filter: grayscale(1); opacity: .45; }
    .wya-flame:hover { opacity: .8; }
    .wya-loc.focus .wya-flame { filter: none; opacity: 1; }
    .wya-focus-note { font-size: 12px; font-weight: 700; color: #9a3412; margin-top: -4px; }
    .wya-section { font-size: 11px; color: #6b7280; margin-top: -6px; }

    .wya-people { display: flex; flex-direction: column; gap: 6px; min-height: 22px; }
    .wya-person { display: flex; align-items: center; gap: 8px; font-size: 13px; border-radius: 8px; padding: 2px; cursor: grab; }
    .wya-person:hover { background: #f3f4f6; }
    .wya-person .who b, .wya-info b { cursor: pointer; }
    .wya-person:hover .who b, .wya-info:hover b { text-decoration: underline dotted; }
    .wya-info { cursor: pointer; }
    .wya-person.busy { opacity: .4; pointer-events: none; }
    .wya-person img { width: 28px; height: 28px; border-radius: 6px; object-fit: cover; background: #e5e7eb; flex: none; }
    .wya-person .who { display: flex; flex-direction: column; line-height: 1.15; min-width: 0; flex: 1; }
    .wya-person .who b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wya-person .who span { color: #6b7280; font-size: 11px; }
    .wya-remove { border: 0; background: none; color: #9ca3af; cursor: pointer; font-size: 16px; line-height: 1; padding: 0 4px; visibility: hidden; }
    .wya-person:hover .wya-remove { visibility: visible; }
    .wya-remove:hover { color: #dc2626; }

    .wya-add { display: flex; gap: 6px; }
    .wya-add input { flex: 1; min-width: 0; border: 1px solid #d1d5db; border-radius: 6px; padding: 4px 8px; font: inherit; font-size: 12px; }
    .wya-add button, .wya-add-open { border: 1px solid #d1d5db; background: #fff; border-radius: 6px; padding: 3px 8px; font: inherit; font-size: 12px; cursor: pointer; }
    .wya-add-open { align-self: flex-start; color: #374151; }

    /* Needs more PS (piles growing) / can spare PS (piles going down) */
    .wya-area.need > .wya-area-head { border-bottom: 2px solid #dc2626; }
    .wya-area.need > .wya-area-head h3 { color: #b91c1c; }
    .wya-area.spare > .wya-area-head { border-bottom: 2px solid #16a34a; }
    .wya-area-flag { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 6px; }
    .wya-flag { font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 6px; }
    .wya-flag.need { background: #fee2e2; color: #991b1b; }
    .wya-flag.spare { background: #dcfce7; color: #166534; }
    .wya-loc.need { border-color: #fca5a5; border-left: 4px solid #dc2626; background: #fef2f2; }
    .wya-loc.need.focus { border-left-width: 6px; }
    .wya-chip.need { border-color: #dc2626; background: #fee2e2; color: #991b1b; }
    .wya-chip.spare { border-color: #86efac; background: #f0fdf4; }

    .wya-rb { border: 1px solid #fca5a5; background: #fff; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
    .wya-rb-title { font-size: 14px; }
    .wya-rb-title span { color: #6b7280; font-size: 12px; }
    .wya-rb-item { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid #f3f4f6; }
    .wya-rb-need { font-size: 13px; color: #374151; }
    .wya-rb-need b { color: #b91c1c; }
    .wya-rb-pick { display: flex; align-items: center; gap: 8px; font-size: 13px; padding-left: 8px; }
    .wya-rb-pick img { width: 28px; height: 28px; border-radius: 6px; object-fit: cover; background: #e5e7eb; flex: none; }
    .wya-rb-pick .who { display: flex; flex-direction: column; line-height: 1.15; min-width: 0; flex: 1; }
    .wya-rb-pick .who span { color: #6b7280; font-size: 11px; }
    .wya-rb-to { font-weight: 700; color: #b91c1c; white-space: nowrap; font-size: 12px; }
    .wya-rb-move { border: 1px solid #2563eb; background: #2563eb; color: #fff; border-radius: 6px; padding: 3px 12px; font: inherit; font-size: 12px; cursor: pointer; }
    .wya-rb-move:disabled { opacity: .5; cursor: default; }
    .wya-rb-need { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; }
    .wya-rb-ctrls { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; }
    .wya-rb-range { color: #6b7280; font-size: 12px; }
    .wya-rb-ctl { border: 1px solid #d1d5db; background: #fff; border-radius: 6px; padding: 1px 8px; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
    .wya-rb-ctl:hover { background: #f3f4f6; }
    .wya-rb-skip { border: 1px solid #e5e7eb; background: #fff; color: #9ca3af; border-radius: 6px; width: 26px; height: 26px; font: inherit; font-size: 13px; line-height: 1; cursor: pointer; flex: none; }
    .wya-rb-skip:hover { color: #dc2626; border-color: #fca5a5; background: #fef2f2; }

    .wya-none { color: #9ca3af; font-size: 12px; font-style: italic; }
    .wya-available-ps { display: flex; flex-direction: column; gap: 8px; width: 100%; margin-top: 10px; border-top: 1px solid #e5e7eb; padding-top: 10px; }
    .wya-available-ps-list { display: flex; flex-direction: column; gap: 6px; max-height: 520px; overflow-y: auto; }
    .wya-available-ps-title { color: #374151; font-size: 12px; font-weight: 700; margin-bottom: 2px; }
    .wya-available-ps-person { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 6px; cursor: grab; }
    .wya-available-ps-person:hover { background: #f3f4f6; }
    .wya-available-ps-person img { width: 28px; height: 28px; border-radius: 6px; object-fit: cover; background: #e5e7eb; }
    .wya-available-ps-person .who { display: flex; flex-direction: column; line-height: 1.25; min-width: 0; }
    .wya-available-ps-person .who b { overflow-wrap: anywhere; }
    .wya-available-ps-count { margin-left: 6px; color: #2563eb; font-size: 12px; }
    .wya-available-ps-person a { font-size: 11px; color: #2563eb; }
    .wya-available-ps-person .who span { color: #6b7280; font-size: 11px; }
    /* PS-trained AAs from other departments, as cards in Roster's Available Associates list */
    .wya-ps-divider { flex: 0 0 100%; width: 100%; margin: 10px 0 4px; padding-top: 8px; border-top: 1px dashed #93c5fd; color: #1d4ed8; font-size: 12px; font-weight: 800; }
    .wya-ps-pool-card { outline: 2px solid #bfdbfe; outline-offset: -2px; }
    .wya-ps-pool-card .wya-ps-train { font-size: 9px; font-weight: 800; color: #1d4ed8; text-align: center; line-height: 1.2; }
    .wya-ps-pool-card .wya-ps-src { font-size: 9px; color: #6b7280; text-align: center; line-height: 1.2; }
    .wya-ps-simple-card { display: flex; flex-direction: column; align-items: center; gap: 2px; width: 100px; padding: 5px; margin: 4px; border-radius: 8px; background: #fff; box-shadow: 0 4px 8px rgba(0,0,0,.1); cursor: grab; text-align: center; box-sizing: border-box; }
    .wya-ps-simple-card img { width: 70px; height: 70px; border-radius: 12px; object-fit: cover; background: #e5e7eb; }
    .wya-ps-simple-card b { font-size: 11px; line-height: 1.2; overflow-wrap: anywhere; }
    .wya-ps-simple-card span { font-size: 10px; color: #6b7280; }
    .wya-error { color: #b91c1c; font-size: 13px; }
    .wya-toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: #111827; color: #fff; padding: 10px 16px; border-radius: 8px; font-size: 14px; z-index: 99999; box-shadow: 0 6px 20px rgba(0,0,0,.25); }
    .wya-toast.err { background: #b91c1c; }
  `;

  // ---------- helpers ----------
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v);
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
  }

  async function getJson(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) {
      const err = new Error(`${res.status} on ${url}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function getCsrfToken() {
    const match = document.cookie.split(';').map(c => c.trim()).find(c => c.startsWith('csrftoken='));
    return match ? match.slice('csrftoken='.length) : '';
  }

  function clockDot(a) {
    const s = clockState(a);
    if (s === 'in') return '🟢';
    if (s === 'break') return '🟡';
    return '🔴';
  }

  const personId = a => a.user_id || a.login || '';
  const personName = a => a.employee_name || a.employee_fname || a.first_name || personId(a);

  function toast(message, isError) {
    const t = el('div', { class: 'wya-toast' + (isError ? ' err' : ''), text: message });
    document.body.append(t);
    setTimeout(() => t.remove(), isError ? 6000 : 3000);
  }

  // Use Roster's SweetAlert when it's on the page, plain dialogs otherwise
  async function confirmDialog(title, html, confirmText) {
    if (W.Swal) {
      const r = await W.Swal.fire({ title, html, icon: 'warning', showCancelButton: true, confirmButtonText: confirmText, cancelButtonText: 'Cancel', reverseButtons: true });
      return r.isConfirmed;
    }
    return window.confirm(`${title}\n\n${html.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '')}`);
  }
  async function alertDialog(title, html) {
    if (W.Swal) return W.Swal.fire({ title, html, icon: 'error', confirmButtonText: 'OK' });
    window.alert(`${title}\n\n${html.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '')}`);
  }
  const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function loadJson(key) {
    try {
      const state = JSON.parse(localStorage.getItem(key));
      return state && typeof state === 'object' ? state : {};
    } catch { return {}; }
  }
  function saveJson(key, state) {
    try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* ignore */ }
  }
  const collapsed = loadJson(COLLAPSE_KEY);
  const focus = loadJson(FOCUS_KEY);

  // ---------- staffing actions (same endpoints and payloads as the Roster roster) ----------
  const staffEndpoint = (dept, area) => `/roster/api/${building}/${dept}/${area}/${BOARD_TYPE}/new_staff_event_v2/`;

  async function postStaffEvent(dept, area, body) {
    const res = await fetch(staffEndpoint(dept, area), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': getCsrfToken() },
      body: JSON.stringify(body),
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    return { status: res.status, ok: res.ok, data };
  }

  // Staff (or move) one associate into a PS location, with Roster's block / conflict handling
  async function staffInto(userId, displayName, loc) {
    const body = {
      employee_id: userId,
      dropZoneId: loc.name,
      section_name: loc.section,
      data_type: 'newStaffEvent',
      is_active: true,
      pre_staff: false,
      force_overwrite: false,
      board_type: BOARD_TYPE,
    };
    let r = await postStaffEvent(loc.dept, loc.area, body);

    if (r.status === 403) {
      await alertDialog('⛔ Blocked', (r.data.message || `${escapeHtml(displayName)} cannot be staffed.`).replace(/\n/g, '<br>'));
      return false;
    }
    if (r.status === 409) {
      const msg = r.data.message || `${escapeHtml(displayName)} is already staffed elsewhere.`;
      const isDoNotMove = msg.includes('Do Not Move');
      const ok = await confirmDialog(isDoNotMove ? '🔒 Staffing Conflict' : '⚠️ Conflict Detected', msg.replace(/\n/g, '<br>'), 'Override');
      if (!ok) return false;
      body.force_overwrite = true;
      r = await postStaffEvent(loc.dept, loc.area, body);
    }
    if (!r.ok) {
      toast(`Couldn't staff ${displayName} (${r.status}${r.data.message ? ': ' + r.data.message : ''})`, true);
      return false;
    }
    toast(`${displayName} → ${loc.areaLabel} › ${loc.name}`);
    return true;
  }

  async function removeFrom(userId, displayName, loc) {
    const ok = await confirmDialog('Remove from location?', `Remove <b>${escapeHtml(displayName)}</b> from <b>${escapeHtml(loc.areaLabel)} › ${escapeHtml(loc.name)}</b>?`, 'Remove');
    if (!ok) return false;
    const r = await postStaffEvent(loc.dept, loc.area, {
      employee_id: userId,
      dropZoneId: null,
      data_type: 'newStaffEvent',
      is_active: false,
      pre_staff: false,
    });
    if (!r.ok) {
      toast(`Couldn't remove ${displayName} (${r.status})`, true);
      return false;
    }
    toast(`${displayName} removed from ${loc.name}`);
    return true;
  }

  // Badge or login box: same lookup the roster's inline staff uses (several separated by space/comma)
  async function addByBadgeOrLogin(query, loc) {
    const res = await fetch(`/roster/api/search_associate/${encodeURIComponent(query)}/`, { credentials: 'same-origin' });
    const result = res.ok ? await res.json() : null;
    const found = result && Array.isArray(result.associate) ? result.associate : [];
    if (!found.length) {
      toast(`Associate not found: ${query}`, true);
      return;
    }
    for (const a of found) await staffInto(personId(a), personName(a), loc);
  }

  // After any change, refresh this board and the IQ roster underneath it
  async function afterChange() {
    await refresh(true);
    try {
      W.rosterManager?.loadCurrentStaffing?.();
      W.rosterManager?.loadAvailableAssociates?.();
    } catch { /* roster page not ready */ }
  }

  // ---------- data ----------
  // Layouts rarely change, so they are cached; staffing is fetched on every refresh
  let layoutCache = null;
  let layoutFetchedAt = 0;
  let layoutRateLimited = false;

  async function loadPsLayout() {
    if (layoutCache && Date.now() - layoutFetchedAt < LAYOUT_TTL_MS) return layoutCache;

    const areas = (await getJson(`/shared/api/${building}/get_available_areas_list/`))
      .filter(a => !SKIP_AREAS.includes(a.area_name));

    const results = await Promise.allSettled(areas.map(async a => {
      const dept = a.department_short_name;
      const layout = await getJson(`/layout/api/${building}/${dept}/${a.area_name}/sections_zones/`);
      const zones = [];
      for (const section of [...layout].sort((x, y) => x.order - y.order)) {
        for (const zone of [...section.zones].sort((x, y) => x.order - y.order)) {
          if (!isPsZone(section, zone)) continue;
          zones.push({
            key: `${section.section_name}_${zone.zone_name}`,
            dept,
            area: a.area_name,
            areaLabel: a.area_long_name,
            section: section.section_name,
            name: zone.zone_name,
            open: zone.is_available,
            // Roster shows a zone as staffed / minimum_capacity
            planned: zone.minimum_capacity || 0,
            // Permission profile an AA needs to work this zone (e.g. "IB PS", "UIS Problem Solve")
            permission: zone.permission_profile_name || '',
          });
        }
      }
      return { dept, area: a.area_name, label: a.area_long_name, zones };
    }));

    const failed = results.filter(r => r.status === 'rejected');
    if (failed.some(r => r.reason?.status === 429)) layoutRateLimited = true;
    const fresh = results.filter(r => r.status === 'fulfilled' && r.value.zones.length).map(r => r.value);

    if (failed.length) {
      // Don't cache a partial layout: keep the last good one, or show what loaded and retry next refresh
      if (layoutCache) return layoutCache;
      if (!fresh.length) throw failed[0].reason;
      return fresh;
    }
    layoutCache = fresh;
    layoutFetchedAt = Date.now();
    return layoutCache;
  }

  // Last good staffing per area, so a failed or rate-limited fetch doesn't blank the board
  const lastStaffing = {};
  let rateLimited = false;

  // Board and training scan share each department's request within a refresh.
  function loadDepartmentStaffing(dept, area, requests) {
    const key = `${dept}/${area}`;
    if (!requests.has(key)) requests.set(key,
      getJson(`/roster/api/${building}/${dept}/${area}/${BOARD_TYPE}/current_staffing/`).then(data => {
        if (!data || Array.isArray(data) || typeof data !== 'object' || Object.values(data).some(v => !Array.isArray(v))) {
          throw new Error(`Unexpected staffing response for ${key}`);
        }
        return data;
      }));
    return requests.get(key);
  }

  async function loadBoard(requests = new Map()) {
    layoutRateLimited = false;
    let areas;
    try {
      areas = await loadPsLayout();
    } catch (err) {
      if (err.status === 429) rateLimited = true;
      throw err;
    }
    rateLimited = layoutRateLimited;
    return Promise.all(areas.map(async a => {
      const id = `${a.dept}-${a.area}`;
      let staffing, error;
      try {
        staffing = await loadDepartmentStaffing(a.dept, a.area, requests);
        lastStaffing[id] = { staffing, at: new Date() };
      } catch (err) {
        console.error('[WYA PS]', err);
        if (err.status === 429) rateLimited = true;
        const last = lastStaffing[id];
        if (last) {
          staffing = last.staffing;
          error = `⚠ Roster busy (${err.status || 'error'}) – showing ${last.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} data`;
        } else {
          staffing = {};
          error = `⚠ Couldn't load staffing (${err.status || err.message})`;
        }
      }
      return {
        ...a,
        error,
        locations: a.zones.map(z => ({ ...z, people: Array.isArray(staffing[z.key]) ? staffing[z.key] : [] })),
      };
    }));
  }

  const focusKey = loc => `${loc.dept}/${loc.area}/${loc.key}`;

  // ---------- UI ----------
  function buildCard() {
    const content = el('div', { class: 'card-content', id: 'wya-ps-content' },
      el('span', { class: 'wya-none', text: 'Loading PS locations…' }));
    const toggle = el('span', { class: 'collapse-icon', style: 'cursor:pointer;font-size:16px;' });
    const setToggle = () => {
      content.style.display = collapsed.__card ? 'none' : '';
      toggle.textContent = collapsed.__card ? '▶' : '▼';
    };
    setToggle();
    toggle.addEventListener('click', () => {
      collapsed.__card = !collapsed.__card;
      saveJson(COLLAPSE_KEY, collapsed);
      setToggle();
    });

    const refreshBtn = el('button', { class: 'wya-refresh', type: 'button', text: '↻ Refresh' });
    refreshBtn.addEventListener('click', () => { layoutCache = null; refresh(true); refreshPiles(); });

    const header = el('div', { class: 'card-header' },
      toggle,
      el('span', { class: 'wya-tag', text: 'PS' }),
      el('div', { class: 'wya-title' },
        el('h2', { class: 'card-title', text: `Problem Solve – Where are they? (${building.toUpperCase()})` }),
        el('span', { class: 'wya-version', text: DISPLAY_VERSION }),
        el('span', { class: 'wya-credit', text: BUILT_BY }),
      ),
      el('div', { class: 'header-stats' },
        el('span', { class: 'stat-item' }, 'PS Staffed: ', el('span', { id: 'wya-ps-staffed', text: '–' })),
        el('span', { class: 'stat-item' }, 'Planned: ', el('span', { id: 'wya-ps-planned', text: '–' })),
        el('span', { class: 'stat-item' }, 'Locations open: ', el('span', { id: 'wya-ps-open', text: '–' })),
      ),
      el('span', { class: 'wya-updated', id: 'wya-ps-updated' }),
      refreshBtn,
    );

    return el('div', { class: 'setup-card', id: 'wya-ps-card' }, header, content);
  }

  let dragging = false;

  function renderPerson(a, loc) {
    const id = personId(a);
    const name = personName(a);
    const removeBtn = el('button', { class: 'wya-remove', type: 'button', title: `Remove ${name}`, text: '×' });
    const row = el('div', { class: 'wya-person', draggable: 'true', title: `${name} (${id}) – click for details, drag to move` },
      el('img', { alt: '', loading: 'lazy', draggable: 'false', src: a.photo_url || `https://cdn.prod.photos.side.example.net/?uid=${encodeURIComponent(id)}` }),
      el('div', { class: 'who' },
        el('b', { text: `${clockDot(a)} ${name}` }),
        el('span', { text: id }),
      ),
      removeBtn,
    );

    row.addEventListener('dragstart', e => {
      dragging = true;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ id, name, from: focusKey(loc) }));
      e.dataTransfer.setData('text', id);
    });
    row.addEventListener('dragend', () => { dragging = false; });
    // A plain click (not a drag) opens Roster's associate details popup
    row.addEventListener('click', () => showAssociateInfo(a));

    removeBtn.addEventListener('click', async e => {
      e.stopPropagation();
      row.classList.add('busy');
      if (await removeFrom(id, name, loc)) await afterChange();
      else row.classList.remove('busy');
    });
    return row;
  }

  function renderAddBox(loc) {
    const wrap = el('div', {});
    const open = el('button', { class: 'wya-add-open', type: 'button', text: '+ Add AA' });
    open.addEventListener('click', () => {
      const input = el('input', { type: 'text', placeholder: 'Badge or login', autocomplete: 'off' });
      const go = el('button', { type: 'submit', text: 'Add' });
      const form = el('form', { class: 'wya-add' }, input, go);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        go.disabled = true;
        try { await addByBadgeOrLogin(q, loc); } finally { input.value = ''; }
        await afterChange();
      });
      input.addEventListener('keydown', e => { if (e.key === 'Escape') wrap.replaceChildren(open); });
      wrap.replaceChildren(form);
      input.focus();
    });
    wrap.append(open);
    return wrap;
  }

  function renderLocation(loc) {
    const n = loc.people.length;
    const f = focus[focusKey(loc)];
    const classes = ['wya-loc'];
    if (!loc.open) classes.push('closed');
    if (n === 0) classes.push('empty');
    else if (loc.open && n < loc.planned) classes.push('short');
    if (f) classes.push('focus');

    const people = el('div', { class: 'wya-people' });
    if (n === 0) people.append(el('span', { class: 'wya-none', text: loc.open ? 'No PS here – drop an AA here' : 'Closed' }));
    else for (const a of loc.people) people.append(renderPerson(a, loc));

    const flame = el('button', { class: 'wya-flame', type: 'button', title: f ? 'Remove piles focus' : 'Mark as piles focus', text: '🔥' });
    flame.addEventListener('click', () => {
      const k = focusKey(loc);
      if (focus[k]) {
        delete focus[k];
      } else {
        const note = window.prompt(`Piles focus: ${loc.areaLabel} › ${loc.name}\nOptional note for PS (e.g. "Bank 4 overflow"):`, '');
        if (note === null) return;
        focus[k] = { note: note.trim(), at: Date.now() };
      }
      saveJson(FOCUS_KEY, focus);
      if (lastBoard) render(lastBoard);
    });

    const card = el('div', { class: classes.join(' '), 'data-wya-loc': focusKey(loc) },
      el('div', { class: 'wya-loc-head' },
        el('span', { class: 'wya-loc-name', text: loc.name }),
        flame,
        el('span', { class: 'wya-count', text: `${n} / ${loc.planned}` }),
      ),
      PS_NAME.test(loc.section) ? null : el('span', { class: 'wya-section', text: loc.section }),
      f ? el('span', { class: 'wya-focus-note', text: `🔥 PILES FOCUS${f.note ? ' – ' + f.note : ''}` }) : null,
      people,
      renderAddBox(loc),
    );

    // Drop target: PS chips from this board, or associate cards from the IQ roster below
    card.addEventListener('dragover', e => {
      const types = [...e.dataTransfer.types];
      if (!types.includes(DRAG_TYPE) && !types.includes('text') && !types.includes('text/plain')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      card.classList.add('drop-ok');
    });
    card.addEventListener('dragleave', e => { if (!card.contains(e.relatedTarget)) card.classList.remove('drop-ok'); });
    card.addEventListener('drop', async e => {
      e.preventDefault();
      card.classList.remove('drop-ok');
      dragging = false;
      let id, name;
      const ours = e.dataTransfer.getData(DRAG_TYPE);
      if (ours) {
        const d = JSON.parse(ours);
        if (d.from === focusKey(loc)) return; // dropped back where it was
        id = d.id; name = d.name;
      } else {
        id = e.dataTransfer.getData('text') || e.dataTransfer.getData('text/plain');
        const rosterCard = id && document.getElementById(id);
        name = rosterCard?.dataset?.employeeFName || id;
      }
      if (!id) return;
      if (await staffInto(id, name, loc)) await afterChange();
    });

    return card;
  }

  let lastBoard = null;
  // Area id ("ob-uis") → function that expands that area on the board and scrolls to it
  const areaJump = {};

  function render(board) {
    lastBoard = board;
    const content = document.getElementById('wya-ps-content');
    content.replaceChildren();

    let staffed = 0, planned = 0, open = 0, total = 0;
    const chips = el('div', { class: 'wya-chips' });
    const groups = [];
    const focusItems = [];

    for (const a of board) {
      const id = `${a.dept}-${a.area}`;
      const aStaffed = a.locations.reduce((s, l) => s + l.people.length, 0);
      const aOpen = a.locations.filter(l => l.open);
      const aPlanned = aOpen.reduce((s, l) => s + l.planned, 0);
      const aFocus = a.locations.filter(l => focus[focusKey(l)]);
      staffed += aStaffed; planned += aPlanned; open += aOpen.length; total += a.locations.length;

      const head = el('div', { class: 'wya-area-head' },
        el('span', { class: 'wya-caret', text: collapsed[id] ? '▶' : '▼' }),
        el('span', { class: `wya-dept ${a.dept}`, text: a.dept.toUpperCase() }),
        el('h3', { text: a.label + (aFocus.length ? ' 🔥' : '') }),
        el('a', { href: `/roster/${building}/${a.dept}/${a.area}/`, text: 'Open roster' }),
        el('span', { class: 'wya-area-stats', text: `PS: ${aStaffed} / ${aPlanned} · ${aOpen.length}/${a.locations.length} open${a.error ? '  ' + a.error : ''}` }),
      );
      const grid = el('div', { class: 'wya-grid' }, ...a.locations.map(renderLocation));
      const group = el('section', { class: 'wya-area' + (collapsed[id] ? ' collapsed' : ''), 'data-wya-area': id }, head, grid);
      head.addEventListener('click', e => {
        if (e.target.tagName === 'A') return;
        collapsed[id] = !collapsed[id];
        saveJson(COLLAPSE_KEY, collapsed);
        group.classList.toggle('collapsed', collapsed[id]);
        head.querySelector('.wya-caret').textContent = collapsed[id] ? '▶' : '▼';
      });
      groups.push(group);

      const showArea = () => {
        collapsed[id] = false;
        saveJson(COLLAPSE_KEY, collapsed);
        group.classList.remove('collapsed');
        head.querySelector('.wya-caret').textContent = '▼';
      };

      const chip = el('button', { type: 'button', class: 'wya-chip' + (aStaffed ? '' : ' zero'), 'data-wya-chip': id },
        `${a.dept.toUpperCase()} ${a.label}${aFocus.length ? ' 🔥' : ''}`, el('b', { text: String(aStaffed) }));
      areaJump[id] = () => { showArea(); group.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      chip.addEventListener('click', areaJump[id]);
      chips.append(chip);

      for (const l of aFocus) {
        const item = el('button', { type: 'button', class: 'wya-focus-item' + (l.people.length ? '' : ' nobody'),
          title: focus[focusKey(l)].note || '' },
          `${a.label} › ${l.name} · ${l.people.length} PS`);
        item.addEventListener('click', () => {
          showArea();
          content.querySelector(`[data-wya-loc="${CSS.escape(focusKey(l))}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        focusItems.push(item);
      }
    }

    if (!board.length) {
      content.append(el('span', { class: 'wya-none', text: 'No PS locations found.' }));
    } else {
      content.append(chips, el('div', { id: 'wya-rebalance' }));
      if (focusItems.length) content.append(el('div', { class: 'wya-focus-strip' }, el('strong', { text: '🔥 Piles focus:' }), ...focusItems));
      content.append(...groups);
    }

    document.getElementById('wya-ps-staffed').textContent = staffed;
    document.getElementById('wya-ps-planned').textContent = planned;
    document.getElementById('wya-ps-open').textContent = `${open} / ${total}`;
    document.getElementById('wya-ps-updated').textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    // PS counts changed, so the needs-PS marks, the piles panel's PS column and the map's PS badges need redrawing too
    renderRebalance();
    renderPiles();
    renderHeatMap();
  }

  // Don't redraw under someone who is typing in an Add box or dragging an AA
  function userIsBusy() {
    const card = document.getElementById('wya-ps-card');
    return dragging || (card && card.contains(document.activeElement) && document.activeElement.tagName === 'INPUT');
  }

  let loading = false;
  async function refresh(force) {
    if (loading || (!force && userIsBusy())) return;
    loading = true;
    const requests = new Map();
    psPool = { status: 'loading', people: [], errors: [], departmentsLoaded: 0 };
    renderAvailablePsAssociates();
    try {
      render(await loadBoard(requests));
    } catch (err) {
      console.error('[WYA PS]', err);
      const busy = err.status === 429;
      if (lastBoard) {
        // Keep the last good board on screen and just flag it
        document.getElementById('wya-ps-updated').textContent =
          `⚠ ${busy ? 'Roster busy' : "Couldn't update"} – retrying`;
      } else {
        document.getElementById('wya-ps-content').replaceChildren(
          el('span', { class: 'wya-error', text: busy
            ? 'Roster is busy right now (429). The board will retry automatically.'
            : `Couldn't load PS staffing (${err.message}). If your Roster session expired, reload the page.` }));
      }
    } finally {
      try {
        // Scan even if the PS layout failed, and await it so polls cannot overlap.
        psPool = await loadAvailablePsAssociates(requests, lastBoard || []);
        renderAvailablePsAssociates();
        renderRebalance();
      } finally {
        loading = false;
      }
    }
  }

  // ---------- piles (Count Portal) ----------
  const PILES_HOST = 'https://count-portal.corp.example.com';
  const PILES_SITE = building.toUpperCase();
  const PILES_BASE = `${PILES_HOST}/en/${PILES_SITE}/icqa/piles`;
  const PILES_REFRESH_MS = 2 * 60 * 1000;
  const PILES_SHIFT_KEY = `wya-piles-shift-${building}`;
  // Which count (audit #) each shift is viewed "as of"; missing = latest
  const PILES_COUNT_KEY = `wya-piles-count-${building}`;
  const pickedCounts = loadJson(PILES_COUNT_KEY);

  // Which PS area on the board covers each piles area (matched on the Count Portal area name)
  const PILES_TO_PS = [
    { match: /fluid/i, area: 'ob-fluid' },
    { match: /inbound dock|ib dock/i, area: 'ib-ibd' },
    { match: /jackpot/i, area: 'ib-rpnd', zone: /JP/i },
    { match: /^rpnd/i, area: 'ib-rpnd', zoneNot: /JP/i },
    { match: /sort/i, area: 'ob-uis' },
    { match: /transfer out/i, area: 'ob-obd' },
  ];

  const CONTAINERS = [['pallets', 'Pallet'], ['carts', 'Cart'], ['cages', 'Cage'], ['totes', 'Tote'], ['cases', 'Case'], ['packages', 'Package'], ['units', 'Unit']];

  const pilesCss = `
    #wya-piles-card { margin-top: 20px; }
    #wya-piles-card > .card-header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    #wya-piles-card .wya-piles-sub { color: #6b7280; font-size: 12px; font-weight: 400; }
    #wya-piles-card select { border: 1px solid #d1d5db; border-radius: 6px; padding: 2px 6px; font: inherit; font-size: 12px; background: #fff; }
    /* Roster's right column is sticky, so the piles table scrolls inside its own box instead of running off-screen */
    #wya-piles-card .card-content { padding: 12px; overflow: auto; max-height: calc(100vh - 180px); }
    .wya-pt thead th { position: sticky; top: 0; background: #fff; z-index: 1; }
    /* Each department is its own roomy block, with a gap between departments */
    .wya-pt { width: 100%; border-collapse: separate; border-spacing: 0 8px; font-size: 13px; margin-top: -8px; }
    .wya-pt th { font-size: 12px; color: #6b7280; font-weight: 700; text-align: right; padding: 8px 10px 6px; white-space: nowrap; border-bottom: 1px solid #e5e7eb; }
    .wya-pt th:first-child { text-align: left; }
    .wya-pt td { padding: 12px 10px; text-align: right; vertical-align: top; background: #fff; border-top: 1px solid #eef0f3; border-bottom: 1px solid #eef0f3; }
    .wya-pt td:first-child { border-left: 1px solid #eef0f3; border-radius: 8px 0 0 8px; }
    .wya-pt td:last-child { border-right: 1px solid #eef0f3; border-radius: 0 8px 8px 0; }
    .wya-pt td.area { text-align: left; cursor: pointer; border-left: 4px solid #e5e7eb; min-width: 104px; }
    .wya-pt tr.needs-ps td.area { border-left-color: #dc2626; }
    .wya-pt td.area b { display: block; font-size: 15px; line-height: 1.25; margin-bottom: 4px; }
    .wya-pt .ps-now { font-size: 12px; color: #2563eb; cursor: pointer; text-decoration: underline dotted; }
    .wya-pt .ps-now.zero { color: #dc2626; font-weight: 700; }
    .wya-pt .val { font-weight: 800; font-size: 16px; white-space: nowrap; }
    .wya-pt .delta { display: block; font-size: 12px; font-weight: 700; white-space: nowrap; margin-top: 3px; }
    .wya-pt .cont { display: block; font-size: 11px; opacity: .85; max-width: 104px; margin-left: auto; margin-top: 4px; line-height: 1.3; }
    .wya-pt .ps-now { white-space: nowrap; }
    .wya-pt td.up { background: #fdecef; color: #9f1239; }
    .wya-pt td.same { background: #fef6e0; color: #92400e; }
    .wya-pt td.down { background: #e7f6ef; color: #047857; }
    .wya-pt td.pending { color: #9ca3af; }
    .wya-pt tr.loc td { background: #fafafa; font-size: 12px; padding: 8px 10px; color: #374151; }
    .wya-pt tr.loc td.area { padding-left: 18px; cursor: default; border-left-color: #f3f4f6; }
    .wya-pt tr.loc .val { font-size: 13px; }
    .wya-pt tr.loc td.up { background: #fdecef; color: #9f1239; }
    .wya-pt tr.loc td.down { background: #e7f6ef; color: #047857; }
    .wya-pt tr.total td { font-weight: 800; border-top: 2px solid #d1d5db; background: #f9fafb; }
    .wya-pt tr.total td.area { font-size: 15px; }
    .wya-piles-msg { font-size: 13px; color: #6b7280; }
    .wya-piles-msg.err { color: #b91c1c; }
    .wya-piles-legend { font-size: 11px; color: #6b7280; margin-top: 8px; }
  `;

  // Cross-site GET with the user's Count Portal sign-in (needs GM_xmlhttpRequest + @connect)
  function gmGet(url, headers) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('Tampermonkey cross-site access is off (GM_xmlhttpRequest missing)'));
        return;
      }
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: headers || {},
        timeout: 30000,
        onload: r => {
          const host = (r.finalUrl || url).split('/')[2];
          if (host !== PILES_HOST.split('/')[2]) {
            const err = new Error('Not signed in to Count Portal');
            err.login = true;
            reject(err);
          } else if (r.status >= 400) {
            reject(new Error(`Count Portal ${r.status}`));
          } else {
            resolve(r.responseText);
          }
        },
        onerror: () => reject(new Error('Count Portal unreachable')),
        ontimeout: () => reject(new Error('Count Portal timed out')),
      });
    });
  }

  const num = s => parseInt(String(s || '').replace(/[^\d-]/g, ''), 10) || 0;
  const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  function containerText(c) {
    return CONTAINERS
      .filter(([k]) => c[k] > 0)
      .map(([k, label]) => `${c[k]} ${label}${c[k] === 1 ? '' : 's'}`)
      .join(' · ');
  }

  // Audits that exist for a date: [{ date, shift, number, complete }]
  async function loadAvailableAudits(date) {
    const js = await gmGet(`${PILES_BASE}/available_reports?audit_date=${date}`,
      { 'X-Requested-With': 'XMLHttpRequest', Accept: 'text/javascript' });
    const audits = [];
    const re = /btn-(success|danger)[\s\S]*?href=\\"([^"\\]+)\\"/g;
    let m;
    while ((m = re.exec(js))) {
      const q = new URLSearchParams(m[2].replace(/&amp;/g, '&').split('?')[1] || '');
      audits.push({ date: q.get('audit_date'), shift: q.get('audit_shift'), number: num(q.get('audit_number')), complete: m[1] === 'success' });
    }
    return audits;
  }

  // One audit report → { complete, total, areas: [{ name, total, ps, c: containers, locations: [...] }] }
  async function loadAuditReport(a) {
    const html = await gmGet(`${PILES_BASE}/report?audit_date=${a.date}&audit_number=${a.number}&audit_shift=${a.shift}`);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.getElementById('area-breakdown');
    if (!table) {
      if (!/Audit #/.test(html)) {
        const err = new Error('Not signed in to Count Portal');
        err.login = true;
        throw err;
      }
      return { ...a, total: 0, areas: [] };
    }
    const complete = [...doc.querySelectorAll('h3')].some(h => /Audit Is Complete/i.test(h.textContent));

    const areas = [];
    for (const row of table.tBodies[0].rows) {
      const sub = row.querySelector('table');
      if (!sub) {
        // Area row: Area | Totes | Cases | Packages | Carts | Cages | Pallets | Units | Total | PS HC | Adjusted
        const c = [...row.cells].map(td => td.textContent.trim());
        if (c.length < 10) continue;
        areas.push({
          name: c[0].replace(/\s+/g, ' '),
          total: num(c[8]),
          ps: num(c[9]),
          c: { totes: num(c[1]), cases: num(c[2]), packages: num(c[3]), carts: num(c[4]), cages: num(c[5]), pallets: num(c[6]), units: num(c[7]) },
          locations: [],
        });
      } else if (areas.length) {
        // Location rows, read from the right: ... Location | Totes | Cases | Packages | Carts | Cages | Pallets | Units | Total | PS HC | PS Rate | Adjusted
        for (const r of [...sub.rows].slice(1)) {
          const c = [...r.cells].map(td => td.textContent.trim());
          if (c.length < 12) continue;
          const at = i => c[c.length + i];
          const loc = {
            name: at(-12).replace(/\s+/g, ' '),
            total: num(at(-4)),
            ps: num(at(-3)),
            c: { totes: num(at(-11)), cases: num(at(-10)), packages: num(at(-9)), carts: num(at(-8)), cages: num(at(-7)), pallets: num(at(-6)), units: num(at(-5)) },
          };
          // The same location can be logged twice in one audit; add them together
          const locations = areas[areas.length - 1].locations;
          const same = locations.find(l => l.name === loc.name);
          if (same) {
            same.total += loc.total;
            same.ps += loc.ps;
            for (const k of Object.keys(loc.c)) same.c[k] += loc.c[k];
          } else {
            locations.push(loc);
          }
        }
      }
    }
    return { ...a, complete, total: areas.reduce((s, x) => s + x.total, 0), areas };
  }

  let piles = { status: 'loading' };

  // The shift's audits up to the picked count (all of them for "Latest count"). The Piles table,
  // the heat map and the needs-PS / Who to pull logic all read this, so they always agree.
  function activeReports() {
    if (piles.status !== 'ok') return [];
    const all = piles.group.reports;
    const n = pickedCounts[piles.group.key];
    if (!n || !all.some(r => r.number === n)) return all;
    return all.filter(r => r.number <= n);
  }
  const pickedCount = () => (piles.status === 'ok' && activeReports().length < piles.group.reports.length
    ? pickedCounts[piles.group.key] : null);
  function pickCount(n) {
    if (piles.status !== 'ok') return;
    if (n) pickedCounts[piles.group.key] = n;
    else delete pickedCounts[piles.group.key];
    saveJson(PILES_COUNT_KEY, pickedCounts);
  }
  const pilesOpenAreas = new Set();

  async function loadPiles() {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
    const lists = await Promise.all([isoDate(now), isoDate(yesterday)].map(loadAvailableAudits));

    // Group by date + shift, latest first (Nights is after Days on the same date)
    const groups = {};
    for (const a of lists.flat()) {
      const key = `${a.date}|${a.shift}`;
      (groups[key] = groups[key] || { key, date: a.date, shift: a.shift, audits: [] }).audits.push(a);
    }
    const ordered = Object.values(groups).sort((x, y) =>
      y.date.localeCompare(x.date) || (y.shift === 'Nights') - (x.shift === 'Nights'));
    ordered.forEach(g => g.audits.sort((x, y) => x.number - y.number));
    if (!ordered.length) return { status: 'empty', groups: [] };

    // Use the shift the user picked; otherwise the latest shift that has counts in it
    const picked = localStorage.getItem(PILES_SHIFT_KEY);
    const candidates = ordered.some(g => g.key === picked) ? ordered.filter(g => g.key === picked) : ordered.slice(0, 3);
    for (const g of candidates) {
      const reports = await Promise.all(g.audits.map(loadAuditReport));
      if (reports.some(r => r.total > 0) || g === candidates[candidates.length - 1]) {
        return { status: 'ok', groups: ordered, group: { ...g, reports }, at: new Date() };
      }
    }
  }

  async function refreshPiles() {
    try {
      piles = await loadPiles();
    } catch (err) {
      console.error('[WYA piles]', err);
      // Keep showing the last good counts if there are any
      piles = piles.status === 'ok'
        ? { ...piles, warning: err.login ? 'Sign in to Count Portal to update' : err.message }
        : { status: err.login ? 'login' : 'error', message: err.message };
    }
    renderRebalance();
    renderPiles();
    renderHeatMap();
  }

  // PS locations on the board that cover a piles area
  function psLocationsFor(pilesAreaName) {
    const map = PILES_TO_PS.find(m => m.match.test(pilesAreaName));
    if (!map || !lastBoard) return null;
    const area = lastBoard.find(a => `${a.dept}-${a.area}` === map.area);
    if (!area) return null;
    const locations = area.locations
      .filter(l => (!map.zone || map.zone.test(l.name)) && (!map.zoneNot || !map.zoneNot.test(l.name)));
    return { area: map.area, dept: area.dept, label: area.label, error: area.error, locations };
  }

  // PS on the board right now for a piles area
  function psNowFor(pilesAreaName) {
    const g = psLocationsFor(pilesAreaName);
    return g && { count: g.locations.reduce((s, l) => s + l.people.length, 0), area: g.area };
  }

  // Latest counted piles for an area vs the count before it (skips audits where it isn't counted yet)
  function pilesTrend(reports, name) {
    const totals = reports.map(r => r.areas.find(a => a.name === name)?.total || 0);
    const counted = reports.map((r, i) => r.complete || totals[i] > 0);
    const last = counted.lastIndexOf(true);
    if (last < 0) return null;
    let prev = -1;
    for (let j = last - 1; j >= 0; j--) if (counted[j]) { prev = j; break; }
    return {
      latest: totals[last],
      latestNumber: reports[last].number,
      prev: prev >= 0 ? totals[prev] : null,
      prevNumber: prev >= 0 ? reports[prev].number : null,
      delta: prev >= 0 ? totals[last] - totals[prev] : 0,
    };
  }

  // ---------- rebalance: which PS areas need more PS, and who to pull ----------
  const IB_PS_PERMS = /^IB PS$/i;
  const OB_PS_PERMS = /^(?:OB PS|RC Sort Problem Solve|UIS Problem Solve)$/i;
  const MAX_SUGGESTIONS = 3;

  // Scan ALL staffing roles and the unassigned pool in the six requested rosters.
  const PS_AVAILABILITY_SOURCES = [
    ['ib', 'ibd'], ['ib', 'rpnd'],
    ['ob', 'flow'], ['ob', 'fluid'], ['ob', 'obd'], ['ob', 'uis'],
  ];

  const permNames = a => {
    const profiles = Array.isArray(a.permission_profiles) ? a.permission_profiles : [a.permission_profile_name];
    return profiles.map(p => (typeof p === 'string' ? p : p?.name || '').trim()).filter(Boolean);
  };

  const associateKey = a => String(personId(a)).trim().toLowerCase();
  function clockState(a) {
    const clock = String(a.latest_clocked || '').trim().toLowerCase();
    if (clock === 'in' || clock === 'on clock' || clock === 'clocked in') return 'in';
    if (clock === 'break' || clock === 'on break') return 'break';
    return 'out';
  }
  const onClock = a => clockState(a) !== 'out';
  const trainingLabel = a => permNames(a).filter(p => IB_PS_PERMS.test(p) || OB_PS_PERMS.test(p)).join(', ');
  let psPool = { status: 'loading', people: [], errors: [], departmentsLoaded: 0 };

  function isPsTrained(a) {
    const names = permNames(a);
    return names.some(p => IB_PS_PERMS.test(p) || OB_PS_PERMS.test(p));
  }

  function availableAssociatesFrom(payload) {
    const people = Array.isArray(payload) ? payload
      : payload?.associates ?? payload?.available_associates ?? payload?.associate ?? payload?.available;
    if (!Array.isArray(people) || people.some(a => !a || typeof a !== 'object' || !personId(a))) {
      throw new Error('Unexpected available-associates response');
    }
    return people;
  }

  function collectPsAssociates(scans, board) {
    const psKeys = new Set(board.flatMap(g => g.locations.map(l => `${g.dept}/${g.area}/${l.key}`)));
    const byId = new Map();
    const add = (a, scan, key) => {
      const id = associateKey(a);
      if (!id) return;
      const assigned = key != null;
      const from = { dept: scan.dept, area: scan.area, areaLabel: scan.label || scan.area.toUpperCase(),
        key, name: assigned ? key : 'Unassigned' };
      const prior = byId.get(id);
      const inPs = assigned && (psKeys.has(`${scan.dept}/${scan.area}/${key}`) || PS_NAME.test(key));
      if (!prior) byId.set(id, { id, a, from, assigned, inPs });
      else {
        const profiles = [...new Set([...permNames(prior.a), ...permNames(a)])];
        if (assigned && !prior.assigned) Object.assign(prior, { a, from, assigned });
        prior.a = { ...prior.a, permission_profiles: profiles };
        prior.inPs ||= inPs;
      }
    };
    // Staffed origins take precedence over duplicate entries in an available list.
    for (const scan of scans) for (const [key, people] of Object.entries(scan.staffing || {})) {
      for (const a of people) add(a, scan, key);
    }
    for (const scan of scans) for (const a of scan.available || []) add(a, scan, null);
    const staffingIncomplete = scans.some(s => s.staffingLoaded === false);
    return [...byId.values()].filter(p => onClock(p.a) && isPsTrained(p.a))
      .map(p => ({ ...p, assignmentUnverified: !p.assigned && staffingIncomplete }))
      .sort((a, b) => Number(a.assigned) - Number(b.assigned) || personName(a.a).localeCompare(personName(b.a)));
  }

  async function loadAvailablePsAssociates(requests = new Map(), board = []) {
    const scans = await Promise.all(PS_AVAILABILITY_SOURCES.map(async ([dept, area]) => {
      const results = await Promise.allSettled([
        loadDepartmentStaffing(dept, area, requests),
        getJson(`/roster/api/${building}/${dept}/${area}/${BOARD_TYPE}/available_associates/`).then(availableAssociatesFrom),
      ]);
      const errors = results.flatMap((r, i) => r.status === 'rejected'
        ? [`${dept.toUpperCase()} ${area.toUpperCase()} ${i ? 'available' : 'staffing'} (${r.reason.status || r.reason.message})`] : []);
      if (results.some(r => r.status === 'rejected' && r.reason.status === 429)) rateLimited = true;
      return { dept, area, label: board.find(g => g.dept === dept && g.area === area)?.label || area.toUpperCase(),
        staffingLoaded: results[0].status === 'fulfilled',
        staffing: results[0].status === 'fulfilled' ? results[0].value : {},
        available: results[1].status === 'fulfilled' ? results[1].value : [], errors };
    }));
    const errors = scans.flatMap(s => s.errors);
    const departmentsLoaded = scans.filter(s => !s.errors.length).length;
    return { status: errors.length === 12 ? 'error' : errors.length ? 'partial' : 'ok',
      people: collectPsAssociates(scans, board), errors, departmentsLoaded };
  }

  function availablePsCandidates(people, board) {
    const placed = new Set(board.flatMap(g => g.locations.flatMap(l => (l.people || []).map(associateKey))));
    return people.filter(p => !p.assigned && !p.inPs && !p.assignmentUnverified && !placed.has(p.id));
  }

  // Roster's own associate-card builder (loaded from the roster page's code), so PS-trained AAs from other
  // departments look, search and drag exactly like the native Available Associates cards
  let rosterCards = null;
  function loadRosterCards() {
    const main = document.querySelector('script[src*="/static/app/js/roster/main.js"]');
    const ver = main ? new URL(main.src, location.href).searchParams.get('v') : null;
    const url = new URL(`/static/app/js/roster/services/associate_card_service.js${ver ? `?v=${encodeURIComponent(ver)}` : ''}`, location.origin).href;
    return import(url)
      .then(m => { rosterCards = m.AssociateCardService || null; renderAvailablePsAssociates(); })
      .catch(err => console.warn('[WYA PS] Roster card builder unavailable – using simple cards', err));
  }

  // Roster's associate details popup (Employee ID, shift, manager, clock, permission profiles, LMS links…).
  // Falls back to a short summary if Roster's card code couldn't be loaded.
  function showAssociateInfo(a) {
    if (!a) return;
    try {
      if (rosterCards?.showAssociateInfo) { rosterCards.showAssociateInfo(a); return; }
    } catch (err) { console.warn('[WYA PS] Roster details popup failed', err); }
    const id = personId(a), name = personName(a);
    const perms = permNames(a);
    const html = `<p>${escapeHtml(id)}${a.badge_id ? ` | ${escapeHtml(a.badge_id)}` : ''}</p>` +
      `<p><b>Clock:</b> ${escapeHtml(a.latest_clocked || 'N/A')}${a.shift_pattern ? ` · <b>Shift:</b> ${escapeHtml(a.shift_pattern)}` : ''}${a.manager_login ? ` · <b>Manager:</b> ${escapeHtml(a.manager_login)}` : ''}</p>` +
      (perms.length ? `<p style="text-align:left"><b>Permission profiles</b><br>${perms.map(escapeHtml).join('<br>')}</p>` : '');
    if (W.Swal) W.Swal.fire({ title: escapeHtml(name), html, confirmButtonText: 'Close' });
    else window.alert(`${name} (${id})\n${perms.join(', ')}`);
  }

  const trainingSide = a => {
    const ib = permNames(a).some(p => IB_PS_PERMS.test(p)), ob = permNames(a).some(p => OB_PS_PERMS.test(p));
    return ib && ob ? 'IB + OB PS' : ib ? 'IB PS' : 'OB PS';
  };

  // One Available Associates card for a PS-trained AA from another department
  function psPoolCard(p) {
    const { a, id, from } = p;
    const name = personName(a);
    let card = null;
    try { card = rosterCards?.createMinimalAssociateCard?.(a, 'available') || null; }
    catch (err) { console.warn('[WYA PS] native card failed', err); }
    if (!card) {
      // Stand-in shaped like Roster's card if its builder can't be loaded
      card = el('div', { class: 'new-associate-card associate-card wya-ps-simple-card', id, draggable: 'true' },
        el('img', { alt: '', loading: 'lazy', draggable: 'false', src: a.photo_url || `https://cdn.prod.photos.side.example.net/?uid=${encodeURIComponent(id)}` }),
        el('b', { text: `${clockDot(a)} ${name}` }),
        el('span', { text: id }));
    }
    card.setAttribute('data-wya-ps-card', '1');
    card.classList.add('wya-ps-pool-card');
    card.title = `${name} (${id}) · ${trainingLabel(a)} · from ${from.dept.toUpperCase()} ${from.areaLabel} – drag onto a zone or a PS spot`;
    card.append(
      el('div', { class: 'wya-ps-train', text: trainingSide(a) }),
      el('div', { class: 'wya-ps-src', text: `${from.dept.toUpperCase()} ${from.areaLabel}` }));
    // Roster's own drag (drops on IQ zones), plus the PS board's drag data
    try { W.rosterManager?.makeAssociateDraggable?.(card); } catch { /* roster not ready */ }
    card.addEventListener('dragstart', e => {
      dragging = true;
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ id, name, from: '' }));
      if (!e.dataTransfer.getData('text')) e.dataTransfer.setData('text', id);
    });
    card.addEventListener('dragend', () => { dragging = false; });
    return card;
  }

  function renderAvailablePsAssociates() {
    const native = document.getElementById('available-associates');
    if (!native) return;
    const content = document.getElementById('available-associates-content') || native.parentElement;
    let box = document.getElementById('wya-available-ps');
    if (!box) {
      box = el('section', { id: 'wya-available-ps', class: 'wya-available-ps', 'aria-label': 'PS-trained associates across departments' });
      content.append(box);
    }
    const { status, errors, departmentsLoaded } = psPool;
    const people = availablePsCandidates(psPool.people, lastBoard || []);
    const count = document.getElementById('available-count');
    let badge = document.getElementById('wya-available-ps-count');
    if (!badge && count) {
      badge = el('span', { id: 'wya-available-ps-count', class: 'wya-available-ps-count' });
      count.parentElement.append(badge);
    }
    if (badge) badge.textContent = status === 'loading' ? ' · scanning PS training…' : ` · +${people.length} PS-trained from other departments${errors.length ? ' (partial)' : ''}`;

    // The AAs themselves go into Roster's own list as normal associate cards, after the IQ ones
    native.querySelectorAll('[data-wya-ps-card], .wya-ps-divider').forEach(n => n.remove());
    if (status !== 'loading' && people.length) {
      native.append(el('div', { class: 'wya-ps-divider', text: `PS-trained from other departments · ${people.length}` }), ...people.map(psPoolCard));
    }

    // Below the list: how complete the scan is
    box.replaceChildren(el('div', { class: 'wya-available-ps-title', text: `IB / OB PS-trained, unassigned · ${people.length}` }));
    if (status === 'loading') {
      box.append(el('span', { class: 'wya-none', text: 'Scanning six department rosters…' }));
      return;
    }
    box.append(el('div', { class: 'wya-none', text: `On clock or on break · not placed on any roster · ${departmentsLoaded}/6 departments fully scanned. Shown as cards in the list above.` }));
    if (errors.length) box.append(el('div', { class: 'wya-error', text: `Scan incomplete: ${errors.join('; ')}. Retrying automatically.` }));
    if (!people.length) box.append(el('span', { class: 'wya-none', text: errors.length
      ? 'No confirmed unassigned PS-trained AAs. Waiting for the remaining roster checks.'
      : 'No unassigned, on-clock IB PS or OB PS-trained AAs found.' }));
  }

  // Home department alone is never evidence of PS training.
  function canWork(a, fromDept, target) {
    return permNames(a).some(p => (target.dept === 'ib' ? IB_PS_PERMS : OB_PS_PERMS).test(p));
  }

  // [{ name, trend, group, status: 'need' | 'spare' | null }] for every piles area that maps to the board
  function pilesAreaStatus() {
    if (piles.status !== 'ok' || !lastBoard) return [];
    const reports = activeReports();
    const names = [];
    for (const r of reports) for (const a of r.areas) if (!names.includes(a.name)) names.push(a.name);
    return names.map(name => {
      const trend = pilesTrend(reports, name);
      const group = psLocationsFor(name);
      if (!trend || !group) return null;
      const ps = group.locations.reduce((s, l) => s + l.people.length, 0);
      let status = null;
      if (trend.prev != null && trend.delta > 0) status = 'need';
      else if (ps > 0 && (trend.delta < 0 || trend.latest === 0)) status = 'spare';
      return { name, trend, group, ps, status };
    }).filter(Boolean);
  }

  // Best PS spot to send someone to in a needy area: open, and least staffed against plan
  function targetLocation(group) {
    const open = group.locations.filter(l => l.open);
    return [...open].sort((x, y) =>
      (x.people.length / Math.max(x.planned, 1)) - (y.people.length / Math.max(y.planned, 1)) ||
      x.people.length - y.people.length)[0];
  }

  // Who to pull: per area, AAs you've skipped (kept 12 h) and which page of the ranked list is showing
  const PULL_SKIPS_KEY = `wya-pull-skips-${building}`;
  const PULL_SKIP_MS = 12 * 3600 * 1000;
  const pullSkips = loadJson(PULL_SKIPS_KEY);
  const pullPage = new Map();
  const pullKey = need => `${need.group.dept}/${need.group.area}/${need.name}`;
  function skippedFor(key) {
    const now = Date.now();
    const s = pullSkips[key] || {};
    return new Set(Object.keys(s).filter(id => now - s[id] < PULL_SKIP_MS));
  }
  function skipPull(key, id) {
    (pullSkips[key] = pullSkips[key] || {})[id] = Date.now();
    saveJson(PULL_SKIPS_KEY, pullSkips);
  }
  function clearPullSkips(key) {
    delete pullSkips[key];
    pullPage.delete(key);
    saveJson(PULL_SKIPS_KEY, pullSkips);
  }
  const cyclePull = key => pullPage.set(key, (pullPage.get(key) || 0) + 1);

  function suggestMoves(statuses) {
    const needs = statuses.filter(s => s.status === 'need').sort((x, y) => y.trend.delta - x.trend.delta);
    const spares = statuses.filter(s => s.status === 'spare');
    const used = new Set();
    const reserved = new Map();
    const staffedPs = new Set(statuses.flatMap(s => s.group.locations.flatMap(l => l.people.map(associateKey))));
    return needs.map(need => {
      const target = need.group.error ? null : targetLocation(need.group);
      const candidates = [];
      for (const donor of spares) {
        if (donor.group.error) continue;
        // Leave at least 1 PS in a donor area unless its piles are cleared
        const keep = donor.trend.latest === 0 ? 0 : 1;
        if (donor.ps - keep <= 0) continue;
        for (const loc of donor.group.locations) {
          for (const a of loc.people) {
            const id = associateKey(a);
            // Only AAs who are on the clock (clocked in, or on break)
            const clock = clockState(a);
            if (!onClock(a)) continue;
            if (used.has(id) || !target || !canWork(a, donor.group.dept, target)) continue;
            candidates.push({
              a, id, from: loc, donor, target,
              score: (loc.people.length > loc.planned ? 100 : 0) +       // from an over-staffed spot first
                     (clock === 'in' ? 20 : 0) +                         // clocked in before on break
                     Math.min(-donor.trend.delta / 50, 50) +             // donors whose piles dropped most
                     (donor.group.dept === need.group.dept ? 10 : 0),    // same side before cross-trained
            });
          }
        }
      }
      for (const p of psPool.people) {
        if (!target || p.assignmentUnverified || p.inPs || staffedPs.has(p.id) || used.has(p.id) || !canWork(p.a, p.from.dept, target)) continue;
        candidates.push({ ...p, target, donor: null,
          score: (p.assigned ? 0 : 200) + (clockState(p.a) === 'in' ? 20 : 0) + (p.from.dept === target.dept ? 10 : 0) });
      }
      candidates.sort((x, y) => y.score - x.score);

      // Everyone still in the running for this area: not shown for an earlier area, not skipped,
      // and from a donor that can still spare someone
      const key = pullKey(need);
      const skipped = skippedFor(key);
      const capacity = donor => donor.ps - (donor.trend.latest === 0 ? 0 : 1);
      const room = p => !p.donor || (reserved.get(p.donor) || 0) < capacity(p.donor);
      const seen = new Set();
      const eligible = candidates.filter(p => {
        if (used.has(p.id) || skipped.has(p.id) || seen.has(p.id) || !room(p)) return false;
        seen.add(p.id);
        return true;
      });

      // ↻ cycles through the ranked list a page at a time, wrapping back to the best matches
      const pages = Math.max(1, Math.ceil(eligible.length / MAX_SUGGESTIONS));
      const page = (pullPage.get(key) || 0) % pages;
      const picks = [];
      for (const p of eligible.slice(page * MAX_SUGGESTIONS)) {
        if (!room(p)) continue;
        if (p.donor) reserved.set(p.donor, (reserved.get(p.donor) || 0) + 1);
        picks.push(p);
        used.add(p.id);
        if (picks.length === MAX_SUGGESTIONS) break;
      }
      const skippedCount = new Set(candidates.filter(p => skipped.has(p.id)).map(p => p.id)).size;
      return { need, target, picks, key, total: eligible.length, first: page * MAX_SUGGESTIONS, pages, skippedCount };
    });
  }

  function renderRebalance() {
    const box = document.getElementById('wya-rebalance');
    if (!box) return;
    const statuses = pilesAreaStatus();

    // Colour the board areas, their chips and the location boxes that cover each piles area
    const areaState = {};
    document.querySelectorAll('.wya-loc.need, .wya-loc.spare').forEach(n => n.classList.remove('need', 'spare'));
    for (const s of statuses) {
      if (!s.status) continue;
      const cur = areaState[s.group.area];
      if (s.status === 'need' || !cur) areaState[s.group.area] = s.status;
      for (const l of s.group.locations) {
        document.querySelector(`[data-wya-loc="${CSS.escape(focusKey(l))}"]`)?.classList.add(s.status);
      }
    }
    document.querySelectorAll('[data-wya-area]').forEach(g => {
      const st = areaState[g.dataset.wyaArea];
      g.classList.toggle('need', st === 'need');
      g.classList.toggle('spare', st === 'spare');
      const head = g.querySelector('.wya-area-head');
      head.querySelector('.wya-area-flag')?.remove();
      const lines = statuses.filter(s => s.group.area === g.dataset.wyaArea && s.status);
      if (lines.length) {
        head.append(el('div', { class: 'wya-area-flag' }, ...lines.map(s => el('span', { class: `wya-flag ${s.status}` },
          `${s.status === 'need' ? '🔴 Needs more PS' : '🟢 Can spare PS'} · ${s.name.replace(/\.$/, '')} piles ${s.trend.delta > 0 ? '+' : ''}${s.trend.delta.toLocaleString()} (#${s.trend.prevNumber ?? '–'} → #${s.trend.latestNumber}: ${s.trend.latest.toLocaleString()})`))));
      }
    });
    document.querySelectorAll('[data-wya-chip]').forEach(c => {
      c.classList.toggle('need', areaState[c.dataset.wyaChip] === 'need');
      c.classList.toggle('spare', areaState[c.dataset.wyaChip] === 'spare');
    });

    // Suggested moves
    const moves = suggestMoves(statuses);
    if (!moves.length) { box.replaceChildren(); return; }

    const rows = moves.map(({ need, target, picks, key, total, first, pages, skippedCount }) => {
      const areaName = need.name.replace(/\.$/, '');
      // ↻ next page of matches · Show skipped
      const ctrls = el('span', { class: 'wya-rb-ctrls' });
      if (total > picks.length || pages > 1) {
        const last = first + picks.length;
        ctrls.append(el('span', { class: 'wya-rb-range', text: `showing ${last > first + 1 ? `${first + 1}–${last}` : first + 1} of ${total}` }));
        const next = el('button', { type: 'button', class: 'wya-rb-ctl', text: '↻ Others', title: `Show the next ${MAX_SUGGESTIONS} matching AAs for ${areaName}` });
        next.addEventListener('click', () => { cyclePull(key); renderRebalance(); });
        ctrls.append(next);
      }
      if (skippedCount) {
        const restore = el('button', { type: 'button', class: 'wya-rb-ctl', text: `Show skipped (${skippedCount})`, title: `Bring back the AAs you skipped for ${areaName}` });
        restore.addEventListener('click', () => { clearPullSkips(key); renderRebalance(); });
        ctrls.append(restore);
      }
      const headLine = el('div', { class: 'wya-rb-need' },
        el('b', { text: `🔴 ${need.group.label} – ${areaName}` }),
        ` piles +${need.trend.delta.toLocaleString()} since audit #${need.trend.prevNumber} · ${need.ps} PS there now`,
        ctrls);
      if (!picks.length) {
        return el('div', { class: 'wya-rb-item' }, headLine,
          el('div', { class: 'wya-none', text: !target ? 'No confirmed open PS location in this area.'
            : psPool.status === 'loading' ? 'Scanning PS-trained associates across departments…'
            : skippedCount ? `Every matching AA for ${areaName} is skipped – use Show skipped to bring them back.`
            : `No matching ${need.group.dept.toUpperCase()} PS candidate found${psPool.errors.length ? ' in the departments loaded so far; scan incomplete' : ' right now'}.` }));
      }
      return el('div', { class: 'wya-rb-item' }, headLine, ...picks.map(p => {
        const name = personName(p.a);
        // ✕ takes this AA out of this area's suggestions; the next-best match takes their place
        const skip = el('button', { type: 'button', class: 'wya-rb-skip', text: '✕', title: `Skip ${name} for ${areaName} (12 h) – the next match takes their place` });
        skip.addEventListener('click', () => { skipPull(key, p.id); renderRebalance(); });
        const btn = el('button', { type: 'button', class: 'wya-rb-move', text: 'Move' });
        btn.addEventListener('click', async () => {
          const ok = await confirmDialog('Move PS?',
            `Move <b>${escapeHtml(name)}</b><br>from <b>${escapeHtml(p.from.areaLabel)} › ${escapeHtml(p.from.name)}</b><br>to <b>${escapeHtml(p.target.areaLabel)} › ${escapeHtml(p.target.name)}</b>?`, 'Move');
          if (!ok) return;
          btn.disabled = true;
          if (await staffInto(p.id, name, p.target)) await afterChange();
          else btn.disabled = false;
        });
        // Photo and name open Roster's associate details popup
        const photo = el('img', { alt: '', loading: 'lazy', class: 'wya-info', title: `Details for ${name}`, src: p.a.photo_url || `https://cdn.prod.photos.side.example.net/?uid=${encodeURIComponent(p.id)}` });
        const who = el('div', { class: 'who wya-info', title: `Details for ${name}` },
          el('b', { text: `${clockDot(p.a)} ${name}` }),
          el('span', { text: `${p.id} · ${trainingLabel(p.a)} · from ${p.from.areaLabel} › ${p.from.name}${p.donor ? ` (piles ${p.donor.trend.delta.toLocaleString()})` : p.assigned ? ' · staffed elsewhere; confirm release' : ' · unassigned'}` }));
        [photo, who].forEach(n => n.addEventListener('click', () => showAssociateInfo(p.a)));
        return el('div', { class: 'wya-rb-pick' },
          photo, who,
          el('span', { class: 'wya-rb-to', text: `→ ${p.target.name}` }),
          btn, skip);
      }));
    });

    box.replaceChildren(el('div', { class: 'wya-rb' },
      el('div', { class: 'wya-rb-title' }, el('b', { text: '🔁 Who to pull' }),
        el('span', { text: ` · IB / OB PS-trained across six departments + spare PS · matched to destination training · audit ${piles.group.shift} ${piles.group.date}${pickedCount() ? ` · as of count #${pickedCount()}` : ''}${psPool.errors.length ? ' · department scan incomplete' : ''}` })),
      ...rows));
  }

  function buildPilesCard() {
    const toggle = el('span', { class: 'collapse-icon', style: 'cursor:pointer;font-size:16px;' });
    const content = el('div', { class: 'card-content', id: 'wya-piles-content' }, el('span', { class: 'wya-piles-msg', text: 'Loading piles from Count Portal…' }));
    const setToggle = () => {
      content.style.display = collapsed.__piles ? 'none' : '';
      toggle.textContent = collapsed.__piles ? '▶' : '▼';
    };
    setToggle();
    toggle.addEventListener('click', () => {
      collapsed.__piles = !collapsed.__piles;
      saveJson(COLLAPSE_KEY, collapsed);
      setToggle();
    });

    const select = el('select', { id: 'wya-piles-shift', title: 'Shift' });
    select.addEventListener('change', () => {
      if (select.value) localStorage.setItem(PILES_SHIFT_KEY, select.value);
      else localStorage.removeItem(PILES_SHIFT_KEY);
      piles = { status: 'loading' };
      renderPiles();
      refreshPiles();
    });

    // Count picker: view everything as of a chosen audit (#1–#5…) instead of the latest one
    const countSelect = el('select', { id: 'wya-piles-count', title: 'Which count to use – the map, needs-PS and Who to pull follow this too' });
    countSelect.addEventListener('change', () => {
      pickCount(Number(countSelect.value) || null);
      renderPiles();
      renderRebalance();
      renderHeatMap();
    });

    const header = el('div', { class: 'card-header' },
      toggle,
      el('h2', { class: 'card-title', text: '📦 Piles' }),
      select,
      countSelect,
      el('a', { href: PILES_BASE, target: '_blank', rel: 'noopener', class: 'wya-piles-sub', text: 'Count Portal ↗' }),
      el('span', { class: 'wya-piles-sub', id: 'wya-piles-updated' }),
    );
    return el('div', { class: 'setup-card', id: 'wya-piles-card' }, header, content);
  }

  // An audit still in progress shows 0 for areas nobody has counted yet; don't read that as a drop
  const notCountedCell = () => el('td', { class: 'pending', title: 'Not counted yet in this audit' }, el('span', { class: 'val', text: '…' }));

  function deltaCell(cur, prev, extra) {
    const td = el('td', {}, el('span', { class: 'val', text: cur.toLocaleString() }));
    if (prev != null) {
      const d = cur - prev;
      td.className = d > 0 ? 'up' : d < 0 ? 'down' : 'same';
      td.append(el('span', { class: 'delta', text: d > 0 ? `+${d.toLocaleString()}` : d.toLocaleString() }));
    }
    if (extra) td.append(el('span', { class: 'cont', text: extra }));
    return td;
  }

  function renderPiles() {
    const content = document.getElementById('wya-piles-content');
    const select = document.getElementById('wya-piles-shift');
    if (!content) return;

    if (piles.status === 'loading') return;
    if (piles.status === 'login') {
      content.replaceChildren(el('span', { class: 'wya-piles-msg err' },
        'Not signed in to Count Portal. ', el('a', { href: PILES_BASE, target: '_blank', rel: 'noopener', text: 'Open Count Portal' }), ' to sign in, then press ↻ Refresh.'));
      return;
    }
    if (piles.status === 'error') {
      content.replaceChildren(el('span', { class: 'wya-piles-msg err', text: `Couldn't load piles: ${piles.message}` }));
      return;
    }
    if (piles.status === 'empty') {
      content.replaceChildren(el('span', { class: 'wya-piles-msg', text: 'No piles audits yet today or yesterday.' }));
      return;
    }

    // Shift picker
    const picked = localStorage.getItem(PILES_SHIFT_KEY) || '';
    select.replaceChildren(
      el('option', { value: '', text: 'Latest shift' }),
      ...piles.groups.map(g => el('option', { value: g.key, text: `${g.shift} ${g.date.slice(5)}` })));
    select.value = piles.groups.some(g => g.key === picked) ? picked : '';

    // Count picker: every audit this shift has (usually 4–5)
    const all = piles.group.reports;
    const latest = all[all.length - 1];
    const countSelect = document.getElementById('wya-piles-count');
    countSelect.replaceChildren(
      el('option', { value: '', text: `Latest count${latest ? ` (#${latest.number})` : ''}` }),
      ...all.map(r => el('option', { value: String(r.number), text: `Count #${r.number}${r.complete ? ' ✓' : ' ⏳'}` })));
    countSelect.value = pickedCount() ? String(pickedCount()) : '';

    const reports = activeReports();
    document.getElementById('wya-piles-updated').textContent =
      `${piles.group.shift} ${piles.group.date}${pickedCount() ? ` · as of count #${pickedCount()}` : ''} · ${piles.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${piles.warning ? ' · ⚠ ' + piles.warning : ''}`;

    // Areas in Count Portal order, across every audit of the shift
    const names = [];
    for (const r of reports) for (const a of r.areas) if (!names.includes(a.name)) names.push(a.name);

    const head = el('tr', {}, el('th', { text: 'Area' }),
      ...reports.map(r => el('th', { title: r.complete ? 'Audit complete' : 'Audit in progress', text: `#${r.number} ${r.complete ? '✓' : '⏳'}` })));
    const body = el('tbody');

    for (const name of names) {
      const per = reports.map(r => r.areas.find(a => a.name === name));
      const totals = per.map(a => (a ? a.total : 0));
      const counted = reports.map((r, i) => r.complete || totals[i] > 0);
      // Compare against the last audit where this area was actually counted
      const prevIn = (values, i) => { for (let j = i - 1; j >= 0; j--) if (counted[j]) return values[j]; return null; };
      const prevOf = i => prevIn(totals, i);
      const ps = psNowFor(name);
      const lastCounted = counted.lastIndexOf(true);
      const growing = lastCounted > 0 && prevOf(lastCounted) != null && totals[lastCounted] > prevOf(lastCounted);

      const label = el('td', { class: 'area', title: 'Click to see each pile location' }, el('b', { text: name.replace(/\.$/, '') }));
      if (ps) {
        const link = el('span', { class: 'ps-now' + (ps.count ? '' : ' zero'), title: 'PS staffed in this area right now – click to show it on the PS board', text: `👷 ${ps.count} PS` });
        link.addEventListener('click', e => { e.stopPropagation(); areaJump[ps.area]?.(); });
        label.append(link);
      }

      const row = el('tr', { class: growing && ps ? 'needs-ps' : '' }, label,
        ...per.map((a, i) => counted[i]
          ? deltaCell(totals[i], prevOf(i), a && i === lastCounted ? containerText(a.c) : '')
          : notCountedCell()));
      label.addEventListener('click', () => {
        if (pilesOpenAreas.has(name)) pilesOpenAreas.delete(name); else pilesOpenAreas.add(name);
        renderPiles();
      });
      body.append(row);

      // Pile-by-pile drill-down for this area
      if (pilesOpenAreas.has(name)) {
        const locNames = [];
        for (const a of per) if (a) for (const l of a.locations) if (!locNames.includes(l.name)) locNames.push(l.name);
        for (const ln of locNames) {
          const lt = per.map(a => a?.locations.find(l => l.name === ln));
          const lTotals = lt.map(l => (l ? l.total : 0));
          body.append(el('tr', { class: 'loc' },
            el('td', { class: 'area', text: ln }),
            ...lt.map((l, i) => counted[i]
              ? deltaCell(lTotals[i], prevIn(lTotals, i), l && i === lastCounted ? containerText(l.c) : '')
              : notCountedCell())));
        }
      }
    }

    // An audit in progress only has a running total, so it gets no change number
    const grand = reports.map(r => r.total);
    body.append(el('tr', { class: 'total' }, el('td', { class: 'area', text: 'Total' }),
      ...reports.map((r, i) => r.complete
        ? deltaCell(grand[i], i && reports[i - 1].complete ? grand[i - 1] : null)
        : deltaCell(grand[i], null, 'so far'))));

    content.replaceChildren(
      el('table', { class: 'wya-pt' }, el('thead', {}, head), body),
      el('div', { class: 'wya-piles-legend', text: 'Red = piles grew since the last count, green = went down. A red edge means that area needs more PS – see "Who to pull" on the PS board. Click an area for each pile location.' }),
    );
  }

  // First load always runs (even in a background tab); after that only while the tab is visible
  async function pilesLoop(first) {
    if (first || !document.hidden) await refreshPiles();
    setTimeout(pilesLoop, PILES_REFRESH_MS);
  }
  const pilesStale = () => piles.status !== 'ok' || Date.now() - piles.at.getTime() > PILES_REFRESH_MS;

  // ---------- floor heat map (SITE1 site map) ----------
  // Default drawing follows the SITE1 site map: South is the left edge, North (PID 1–6 / inbound) the right
  // edge, West the top edge and East the bottom edge. Everything lives in a 1000 × 620 box and can be
  // re-laid out on the page with ✎ Edit map (blocks, pile spots, labels, a traced site map image).
  const MAP_W = 1000, MAP_H = 620;
  const MAP_MODE_KEY = 'wya-map-mode';
  const MAP_LAYOUT_KEY = `wya-map-layout-${building}`;
  const MAP_IMAGE_KEY = `wya-map-image-${building}`;
  const MAP_MIN = 35;
  const MAP_ORIENT_KEY = 'wya-map-orient';

  // Positions are always stored in the site map's own frame (South left, North right). The default view
  // turns it a quarter turn so North is up, West left, South down, East right; editing works in the view.
  let northUp = (localStorage.getItem(MAP_ORIENT_KEY) || 'north') === 'north';
  const viewW = () => (northUp ? MAP_H : MAP_W);
  const viewH = () => (northUp ? MAP_W : MAP_H);
  const toView = ([x, y]) => (northUp ? [y, MAP_W - x] : [x, y]);
  const fromView = ([x, y]) => (northUp ? [MAP_W - y, x] : [x, y]);
  const deltaToStore = (dx, dy) => (northUp ? [-dy, dx] : [dx, dy]);
  const rectToView = b => (northUp ? { x: b.y, y: MAP_W - b.x - b.w, w: b.h, h: b.w } : { x: b.x, y: b.y, w: b.w, h: b.h });
  const rectFromView = v => (northUp ? { x: MAP_W - v.y - v.h, y: v.x, w: v.h, h: v.w } : { x: v.x, y: v.y, w: v.w, h: v.h });
  const labelsKey = () => (northUp ? 'labelsN' : 'labels');
  // PID tags keep their shape in either view (only their position turns); other blocks turn with the map
  function blockView(b) {
    if (b.kind !== 'pid') return rectToView(b);
    const [cx, cy] = toView([b.x + b.w / 2, b.y + b.h / 2]);
    return { x: cx - b.w / 2, y: cy - b.h / 2, w: b.w, h: b.h };
  }
  function blockFromView(b, v) {
    if (b.kind !== 'pid') return rectFromView(v);
    const [cx, cy] = fromView([v.x + v.w / 2, v.y + v.h / 2]);
    return { x: cx - v.w / 2, y: cy - v.h / 2, w: v.w, h: v.h };
  }

  const DEFAULT_BLOCKS = [
    { id: 'fluid-w', label: 'Fluid Load', x: 184, y: 50, w: 191, h: 130 },
    { id: 'rwc4-w', label: 'RWC4', x: 471, y: 44, w: 96, h: 96 },
    { id: 'mp-w', label: 'Manual Palletize', x: 586, y: 44, w: 115, h: 96 },
    { id: 'cross-belt', label: 'Cross-Belt', x: 845, y: 70, w: 105, h: 50 },
    { id: 'shoe-sorter', label: 'Shoe Sorter', x: 69, y: 280, w: 105, h: 100 },
    { id: 'rpnd', label: 'RPND', x: 193, y: 200, w: 192, h: 280 },
    { id: 'sts', label: 'STS', x: 395, y: 200, w: 76, h: 280 },
    { id: 'uis-20', label: 'UIS 20 lb', x: 481, y: 180, w: 86, h: 280 },
    { id: 'uis-5', label: 'UIS 5 lb', x: 577, y: 180, w: 115, h: 280 },
    { id: 'receive', label: 'Receive Sorters', x: 706, y: 220, w: 152, h: 220 },
    { id: 'fluid-e', label: 'Fluid Load', x: 184, y: 450, w: 191, h: 120 },
    { id: 'rwc4-e', label: 'RWC4', x: 510, y: 500, w: 86, h: 70 },
    { id: 'mp-e', label: 'Manual Palletize', x: 615, y: 500, w: 86, h: 70 },
    ...[1, 2, 3, 4, 5, 6].map((n, i) => ({ id: `pid-${n}`, label: `PID ${n}`, x: 910, y: 209 + i * 33, w: 30, h: 22, kind: 'pid' })),
  ];

  // Where each Count Portal pile location sits (first guess from the names; fix on the map with ✎ Edit map)
  const DEFAULT_SPOTS = {
    'West Fluid Load': [280, 115], 'East Fluid Load': [280, 515],
    'West IB Dock': [880, 235], 'Middle IB Dock': [880, 300], 'East IB Dock': [880, 370],
    'West Mancheck': [782, 205], 'East Mancheck': [782, 455],
    'Prep Pallet Receive': [820, 490], 'NPC Garage': [890, 470], 'NPC Line 1': [745, 480], 'NPC Line 2': [705, 495],
    'West Jackpot': [425, 105], 'East Jackpot': [425, 525], 'Between WJP and WFluid': [385, 75], 'ATAC Line': [433, 340],
    'Main Avenue': [640, 165],
    'RPND Lane 2/3': [207, 340], 'RPND Lane 4/5': [232, 340], 'RPND Lane 6/7': [257, 340], 'RPND Lane 8/9': [282, 340],
    'RPND Lane 10/11': [307, 340], 'RPND Lane 12/13': [332, 340], 'RPND 14/15': [357, 340], 'Lane 16': [378, 400],
    'West Overflow Staging': [300, 245], 'East Overflow Stating': [300, 455],
    'MS Lane A': [120, 240], 'MS Lane B/C': [120, 280], 'MS Lane D/E': [120, 320], 'MS Lane F/G': [120, 360],
    'MS Lane H/I': [120, 400], 'MS Lane J and RPND line 1': [175, 440],
    'UIS Station 1-13': [524, 255], 'UIS Station 14-26': [524, 385], 'UIS Station 27-35': [634, 255], 'UIS Station 36-43': [634, 385],
    'Robotic Work Cells': [519, 92], 'Pole K9': [870, 160],
    'West Manual Palletize': [643, 92], 'East Manual Palletize': [658, 535],
  };

  const clone = o => JSON.parse(JSON.stringify(o));
  const clampX = x => Math.round(Math.min(MAP_W - MAP_MIN, Math.max(MAP_MIN, x)));
  const clampY = y => Math.round(Math.min(MAP_H - MAP_MIN, Math.max(MAP_MIN, y)));

  // Saved layout: { blocks, spots, labels, showBlocks, imageOpacity }. Older versions saved spots only.
  function loadLayout() {
    const saved = loadJson(MAP_LAYOUT_KEY);
    const v2 = Array.isArray(saved.blocks) || (saved.spots && typeof saved.spots === 'object');
    return {
      blocks: v2 && Array.isArray(saved.blocks) ? saved.blocks : clone(DEFAULT_BLOCKS),
      spots: { ...DEFAULT_SPOTS, ...(v2 ? saved.spots || {} : saved) },
      labels: v2 && saved.labels ? saved.labels : {},
      // Label pins for the North-up view (text stays upright, so each view has its own pins)
      labelsN: v2 && saved.labelsN ? saved.labelsN : {},
      showBlocks: !(v2 && saved.showBlocks === false),
      imageOpacity: v2 && typeof saved.imageOpacity === 'number' ? saved.imageOpacity : 0.6,
      // 'side' = location labels in the margins beside the building (North-up), 'map' = next to their dots
      labelMode: v2 && saved.labelMode === 'map' ? 'map' : 'side',
      // Where each off-map location last sat, so putting it back returns it to the same spot
      parked: v2 && saved.parked ? saved.parked : {},
    };
  }
  const layout = loadLayout();
  let mapImage = null;
  try { mapImage = localStorage.getItem(MAP_IMAGE_KEY); } catch { /* ignore */ }

  let mapMode = localStorage.getItem(MAP_MODE_KEY) || 'size';
  let mapEdit = false;
  let mapDrag = null;      // drag in progress – don't redraw underneath it
  let mapSel = null;       // { type: 'spot' | 'block', id }
  let mapZoom = 1;
  // Margins left and right of the building (North-up) where labels can sit "off to the side"
  const sideGutter = () => (northUp ? 265 : 0);
  // A spot set to null is parked off the map (in the Locations tray); a missing spot has never been placed
  const onMap = name => Array.isArray(layout.spots[name]);
  const mapHistory = [];

  function saveLayout() { saveJson(MAP_LAYOUT_KEY, layout); }
  function remember() {
    mapHistory.push(JSON.stringify({ blocks: layout.blocks, spots: layout.spots, labels: layout.labels, labelsN: layout.labelsN, parked: layout.parked }));
    if (mapHistory.length > 60) mapHistory.shift();
  }
  function undoMap() {
    const s = mapHistory.pop();
    if (!s) { toast('Nothing to undo'); return; }
    Object.assign(layout, JSON.parse(s));
    saveLayout();
    renderHeatMap();
  }

  const mapCss = `
    #wya-map-card { margin-bottom: 20px; }
    #wya-map-card > .card-header { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    #wya-map-card .wya-map-sub { color: #6b7280; font-size: 12px; font-weight: 400; }
    #wya-map-card .card-content { padding: 12px 16px 16px; }
    .wya-seg { display: inline-flex; border: 1px solid #d1d5db; border-radius: 8px; overflow: hidden; }
    .wya-seg button { border: 0; background: #fff; padding: 4px 12px; font: inherit; font-size: 12px; cursor: pointer; color: #374151; }
    .wya-seg button[aria-pressed="true"] { background: #1f2937; color: #fff; }
    .wya-map-btn { border: 1px solid #d1d5db; background: #fff; border-radius: 6px; padding: 3px 10px; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; }
    .wya-map-btn:hover { background: #f3f4f6; }
    .wya-map-btn.on { background: #fef3c7; border-color: #f59e0b; }
    .wya-map-btn.danger { color: #b91c1c; border-color: #fca5a5; }
    .wya-map-tools { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; padding: 10px 12px; border: 1px solid #fcd34d; background: #fffbeb; border-radius: 10px; font-size: 12px; color: #374151; }
    .wya-map-tools .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .wya-map-tools .sep { width: 1px; height: 20px; background: #e5e7eb; margin: 0 2px; }
    .wya-map-tools input[type=number] { width: 64px; border: 1px solid #d1d5db; border-radius: 6px; padding: 2px 6px; font: inherit; font-size: 12px; }
    .wya-map-tools input[type=range] { width: 110px; vertical-align: middle; }
    .wya-map-tools label { display: inline-flex; align-items: center; gap: 4px; }
    .wya-map-tools .hint { color: #6b7280; }
    .wya-map-tools .sel-name { font-weight: 800; color: #111827; }
    .wya-map-scroll { overflow: auto; border-radius: 10px; }
    #wya-map-svg { width: 100%; height: auto; display: block; border-radius: 10px; background: #f8fafc; touch-action: none; user-select: none; }
    #wya-map-svg .blk { fill: #e2e8f0; stroke: #94a3b8; stroke-width: 1.5; }
    #wya-map-svg .blk.pid { fill: #1d4ed8; stroke: #1e3a8a; }
    #wya-map-svg .blk-label { font: 700 15px system-ui, sans-serif; fill: #475569; text-anchor: middle; pointer-events: none; }
    #wya-map-svg .blk-label.pid { font-size: 11px; fill: #fff; }
    #wya-map-svg .faded { opacity: .35; }
    #wya-map-svg .compass { font: 800 16px system-ui, sans-serif; fill: #1d4ed8; text-anchor: middle; letter-spacing: .05em; }
    #wya-map-svg .spot-dot { stroke: #fff; stroke-width: 2; }
    #wya-map-svg .spot-label { font: 600 12px system-ui, sans-serif; fill: #111827; paint-order: stroke; stroke: #fff; stroke-width: 3px; pointer-events: none; }
    #wya-map-svg .spot-label .v { font-weight: 800; }
    #wya-map-svg .spot { cursor: pointer; }
    #wya-map-svg.editing .spot { cursor: grab; }
    #wya-map-svg.editing .spot-label { pointer-events: auto; cursor: move; }
    #wya-map-svg.editing .blk { cursor: move; }
    #wya-map-svg.editing .blk.locked { cursor: pointer; stroke-dasharray: 2 3; }
    #wya-map-svg .blk.wall-hi { stroke: #2563eb; stroke-width: 4; stroke-dasharray: none; }
    #wya-map-svg .blk.sel { stroke: #f59e0b; stroke-width: 3; stroke-dasharray: 6 3; }
    #wya-map-svg .spot.sel .spot-dot { stroke: #111827; stroke-width: 3; }
    #wya-map-svg .handle { fill: #f59e0b; stroke: #fff; stroke-width: 1.5; cursor: nwse-resize; }
    /* North-up is taller than wide: fit it to the screen height (zoom makes it taller) and centre it */
    #wya-map-svg.north { width: auto; max-width: none; margin: 0 auto; }
    #wya-map-svg.north .spot-label { font-size: 15px; }
    #wya-map-svg.north .blk-label { font-size: 17px; }
    #wya-map-svg.north .blk-label.pid { font-size: 10px; }
    #wya-map-svg.north .compass { font-size: 18px; }
    .wya-map-ps { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; font-size: 13px; }
    .wya-map-ps > b { margin-right: 2px; }
    .wya-map-ps button { border: 1px solid #bfdbfe; background: #eff6ff; color: #1e3a8a; border-radius: 999px; padding: 3px 12px; font: inherit; font-size: 13px; cursor: pointer; }
    .wya-map-ps button.need { border-color: #dc2626; background: #fee2e2; color: #991b1b; font-weight: 700; }
    .wya-map-ps button.zero { border-color: #fca5a5; color: #b91c1c; }
    .wya-map-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-top: 10px; font-size: 12px; color: #4b5563; }
    .wya-map-legend .ramp { width: 140px; height: 10px; border-radius: 5px; display: inline-block; vertical-align: middle; margin: 0 6px; }
    .wya-map-legend .sw { display: inline-block; width: 12px; height: 12px; border-radius: 50%; vertical-align: middle; margin-right: 4px; }
    .wya-map-unplaced { margin-top: 8px; font-size: 12px; color: #92400e; }
    .wya-map-body { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
    .wya-map-body > .wya-map-scroll { flex: 1 1 420px; min-width: 0; }
    .wya-tray { flex: 0 0 250px; max-height: 88vh; overflow: auto; border: 1px solid #e5e7eb; border-radius: 10px; background: #fff; font-size: 12px; transition: background .15s, outline-color .15s; outline: 2px dashed transparent; }
    .wya-tray.drop { outline-color: #f59e0b; background: #fffbeb; }
    .wya-tray-head { position: sticky; top: 0; background: #f9fafb; border-bottom: 1px solid #e5e7eb; padding: 8px 10px; z-index: 1; }
    .wya-tray-head b { font-size: 13px; }
    .wya-tray-head div { color: #6b7280; margin-top: 2px; }
    .wya-tray-group { padding: 6px 10px 2px; font-weight: 800; color: #374151; display: flex; justify-content: space-between; }
    .wya-tray-group span { font-weight: 400; color: #9ca3af; }
    .wya-tray-bulk { display: flex; gap: 6px; margin: 6px 0 2px; }
    .wya-tray-link { border: 0; background: none; padding: 0 2px; font: inherit; font-size: 11px; color: #2563eb; cursor: pointer; text-decoration: underline dotted; }
    .wya-tray-link:hover { color: #1d4ed8; }
    .wya-tray-item { display: flex; align-items: center; gap: 6px; padding: 4px 10px; cursor: grab; border-left: 3px solid transparent; }
    .wya-tray-item:hover { background: #f9fafb; }
    .wya-tray-item.sel { background: #fef3c7; border-left-color: #f59e0b; }
    .wya-tray-item .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; border: 1px solid #fff; box-shadow: 0 0 0 1px #d1d5db; }
    .wya-tray-item .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wya-tray-item.off .nm { color: #92400e; font-style: italic; }
    .wya-tray-item .u { color: #6b7280; font-variant-numeric: tabular-nums; }
    .wya-tray-item button { border: 1px solid #d1d5db; background: #fff; border-radius: 5px; padding: 0 6px; font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap; }
    .wya-map-scroll.drop-target { outline: 2px dashed #2563eb; outline-offset: -2px; }
  `;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'text') node.textContent = v;
      else node.setAttribute(k, v);
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
  }

  // Yellow → orange → red for piles size (t from 0 to 1)
  function sizeColor(t) {
    const stops = [[250, 204, 21], [249, 115, 22], [220, 38, 38]];
    const s = t <= 0.5 ? [stops[0], stops[1], t / 0.5] : [stops[1], stops[2], (t - 0.5) / 0.5];
    const c = s[0].map((v, i) => Math.round(v + (s[1][i] - v) * s[2]));
    return `rgb(${c.join(',')})`;
  }
  const CHANGE_COLORS = { up: '#dc2626', down: '#16a34a', same: '#f59e0b', none: '#94a3b8' };

  // Every pile location in the shift: latest count, previous count, change
  function pileLocations() {
    if (piles.status !== 'ok') return [];
    const reports = activeReports();
    const out = [];
    const areaNames = [];
    for (const r of reports) for (const a of r.areas) if (!areaNames.includes(a.name)) areaNames.push(a.name);
    for (const areaName of areaNames) {
      const per = reports.map(r => r.areas.find(a => a.name === areaName));
      const counted = reports.map((r, i) => r.complete || (per[i] ? per[i].total > 0 : false));
      const last = counted.lastIndexOf(true);
      if (last < 0) continue;
      let prev = -1;
      for (let j = last - 1; j >= 0; j--) if (counted[j]) { prev = j; break; }
      const locNames = [];
      for (const a of per) if (a) for (const l of a.locations) if (!locNames.includes(l.name)) locNames.push(l.name);
      for (const name of locNames) {
        const latest = per[last]?.locations.find(l => l.name === name);
        const before = prev >= 0 ? per[prev]?.locations.find(l => l.name === name) : null;
        const units = latest ? latest.total : 0;
        const prevUnits = prev >= 0 ? (before ? before.total : 0) : null;
        out.push({
          area: areaName, name, units, prevUnits,
          delta: prevUnits == null ? null : units - prevUnits,
          containers: latest ? containerText(latest.c) : '',
          audit: reports[last].number, prevAudit: prev >= 0 ? reports[prev].number : null,
        });
      }
    }
    return out;
  }

  function buildMapCard() {
    const toggle = el('span', { class: 'collapse-icon', style: 'cursor:pointer;font-size:16px;' });
    const content = el('div', { class: 'card-content', id: 'wya-map-content' }, el('span', { class: 'wya-piles-msg', text: 'Loading piles for the map…' }));
    const setToggle = () => {
      content.style.display = collapsed.__map ? 'none' : '';
      toggle.textContent = collapsed.__map ? '▶' : '▼';
    };
    setToggle();
    toggle.addEventListener('click', () => { collapsed.__map = !collapsed.__map; saveJson(COLLAPSE_KEY, collapsed); setToggle(); });

    const modeBtn = (mode, text) => {
      const b = el('button', { type: 'button', 'data-mode': mode, 'aria-pressed': String(mapMode === mode), text });
      b.addEventListener('click', () => {
        mapMode = mode;
        try { localStorage.setItem(MAP_MODE_KEY, mode); } catch { /* ignore */ }
        document.querySelectorAll('#wya-map-card .wya-seg button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === mapMode)));
        renderHeatMap();
      });
      return b;
    };

    const editBtn = el('button', { type: 'button', class: 'wya-map-btn', id: 'wya-map-edit', text: '✎ Edit map', title: 'Move, resize and rename blocks, place pile spots and labels, trace over a site map image' });
    editBtn.addEventListener('click', () => {
      mapEdit = !mapEdit;
      mapSel = null;
      if (!mapEdit) mapZoom = 1;
      editBtn.classList.toggle('on', mapEdit);
      editBtn.textContent = mapEdit ? '✓ Done editing' : '✎ Edit map';
      renderHeatMap();
    });

    const header = el('div', { class: 'card-header' },
      toggle,
      el('h2', { class: 'card-title', text: '🗺️ Floor heat map' }),
      el('div', { class: 'wya-seg', role: 'group', 'aria-label': 'Heat color' }, modeBtn('size', 'Piles size'), modeBtn('change', 'Piles change')),
      labelModeSeg(),
      editBtn,
      el('span', { class: 'wya-map-sub', id: 'wya-map-sub' }),
    );
    return el('div', { class: 'setup-card', id: 'wya-map-card' }, header, content);
  }

  function svgPoint(svg, evt) {
    const pt = svg.createSVGPoint();
    pt.x = evt.clientX; pt.y = evt.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }

  // Labels: at the sides of the building, or next to their dots
  function labelModeSeg() {
    const seg = el('div', { class: 'wya-seg', role: 'group', 'aria-label': 'Labels', id: 'wya-label-mode', title: 'Where location names and counts go' });
    for (const [mode, text] of [['side', 'Labels at sides'], ['map', 'Labels on map']]) {
      const b = el('button', { type: 'button', 'data-mode': mode, 'aria-pressed': String(layout.labelMode === mode), text });
      b.addEventListener('click', () => {
        layout.labelMode = mode;
        saveLayout();
        seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === mode)));
        renderHeatMap();
      });
      seg.append(b);
    }
    return seg;
  }

  // Is the pointer over the Locations tray? (dropping a dot there takes it off the map)
  function overTray(ev) {
    const r = document.getElementById('wya-map-tray')?.getBoundingClientRect();
    return !!r && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
  }

  // Generic edit-mode drag: live(dx, dy, ev) while moving, apply(dx, dy, ev) on release; a click without movement selects
  function beginDrag(svg, e, sel, live, apply) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const start = svgPoint(svg, e);
    let moved = false;
    mapDrag = sel;
    const delta = ev => { const p = svgPoint(svg, ev); return [Math.round(p.x - start.x), Math.round(p.y - start.y)]; };
    const move = ev => {
      const [dx, dy] = delta(ev);
      if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      if (!moved) { moved = true; remember(); }
      live(dx, dy, ev);
    };
    const up = ev => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      mapDrag = null;
      if (moved) {
        const [dx, dy] = delta(ev);
        apply(dx, dy, ev);
        saveLayout();
      }
      mapSel = sel;
      renderHeatMap();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // dx, dy are in the view (arrow keys follow what you see)
  function nudgeSelected(vdx, vdy) {
    if (!mapSel) return;
    const [dx, dy] = deltaToStore(vdx, vdy);
    if (mapSel.type === 'block') {
      const b = layout.blocks.find(x => x.id === mapSel.id);
      if (b && !b.locked) { b.x = Math.round(b.x + dx); b.y = Math.round(b.y + dy); }
    } else if (layout.spots[mapSel.id]) {
      const [x, y] = layout.spots[mapSel.id];
      layout.spots[mapSel.id] = [clampX(x + dx), clampY(y + dy)];
    }
  }

  function deleteSelectedBlock() {
    if (mapSel?.type !== 'block') return;
    if (layout.blocks.find(b => b.id === mapSel.id)?.locked) { toast('That block is locked – unlock it first'); return; }
    remember();
    layout.blocks = layout.blocks.filter(b => b.id !== mapSel.id);
    mapSel = null;
    saveLayout();
    renderHeatMap();
    toast('Block deleted – Ctrl+Z to undo');
  }

  // Blocks along a wall of the building, worked out from where they sit now (site map frame:
  // West = top edge, East = bottom, South = left, North = right). Corner blocks count for both walls.
  const WALL_REACH = 80;
  const WALLS = {
    West: b => b.y - 30 <= WALL_REACH,
    East: b => (MAP_H - 30) - (b.y + b.h) <= WALL_REACH,
    South: b => b.x - 30 <= WALL_REACH,
    North: b => (MAP_W - 30) - (b.x + b.w) <= WALL_REACH,
  };
  const wallBlocks = wall => layout.blocks.filter(WALLS[wall]);

  // Locked blocks can't be moved, resized, nudged, renamed or deleted until unlocked
  // 🧹 Tidy blocks: edges that are nearly lined up (within TIDY_TOL) are snapped into exact alignment,
  // and the PID tags are put in a straight, evenly spaced line. Locked blocks never move – the
  // others line up to them. Works in the site map frame, so it's the same in either view.
  const TIDY_TOL = 10;
  function tidyBlocks() {
    const before = JSON.stringify(layout.blocks);
    remember();
    const areas = layout.blocks.filter(b => b.kind !== 'pid');
    const edges = [
      { get: b => b.x, set: (b, v) => { const r = b.x + b.w; b.x = v; b.w = Math.max(16, r - v); } },
      { get: b => b.y, set: (b, v) => { const bt = b.y + b.h; b.y = v; b.h = Math.max(14, bt - v); } },
      { get: b => b.x + b.w, set: (b, v) => { b.w = Math.max(16, v - b.x); } },
      { get: b => b.y + b.h, set: (b, v) => { b.h = Math.max(14, v - b.y); } },
    ];
    // Aligning one edge can bring others into line, so repeat until nothing changes (one press = final result)
    for (let pass = 0; pass < 5; pass++) {
    const passStart = JSON.stringify(areas);
    for (const edge of edges) {
      const sorted = [...areas].sort((p, q) => edge.get(p) - edge.get(q));
      let cluster = [];
      const flush = () => {
        if (cluster.length > 1) {
          const anchor = cluster.find(b => b.locked);
          const target = anchor ? edge.get(anchor) : Math.round(cluster.reduce((s, b) => s + edge.get(b), 0) / cluster.length);
          cluster.filter(b => !b.locked).forEach(b => edge.set(b, target));
        }
        cluster = [];
      };
      for (const b of sorted) {
        // Measured from the group's first edge, so a chain of small steps can't drag blocks far
        if (cluster.length && edge.get(b) - edge.get(cluster[0]) > TIDY_TOL) flush();
        cluster.push(b);
      }
      flush();
    }
    if (JSON.stringify(areas) === passStart) break;
    }

    // PID tags: same size, centred on one line, evenly spaced between the first and last
    const pids = layout.blocks.filter(b => b.kind === 'pid');
    if (pids.length >= 3 && !pids.some(b => b.locked)) {
      const cx = b => b.x + b.w / 2, cy = b => b.y + b.h / 2;
      const spread = f => Math.max(...pids.map(f)) - Math.min(...pids.map(f));
      const alongY = spread(cy) >= spread(cx);
      const along = alongY ? cy : cx, across = alongY ? cx : cy;
      const ordered = [...pids].sort((p, q) => along(p) - along(q));
      const median = arr => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
      const w = median(pids.map(b => b.w)), h = median(pids.map(b => b.h));
      const line = median(pids.map(across));
      const start = along(ordered[0]), step = (along(ordered[ordered.length - 1]) - start) / (ordered.length - 1);
      ordered.forEach((b, i) => {
        const c = Math.round(start + step * i);
        b.w = w; b.h = h;
        if (alongY) { b.x = Math.round(line - w / 2); b.y = Math.round(c - h / 2); }
        else { b.x = Math.round(c - w / 2); b.y = Math.round(line - h / 2); }
      });
    }

    if (JSON.stringify(layout.blocks) === before) {
      mapHistory.pop();
      toast('Blocks are already tidy');
      return;
    }
    saveLayout();
    renderHeatMap();
    toast('Blocks tidied – Ctrl+Z to undo');
  }

  // 🧹 Auto-arrange labels: forget hand-placed label positions in this view (hidden labels stay hidden)
  function autoArrangeLabels() {
    const pins = layout[labelsKey()];
    const pinned = Object.keys(pins).filter(k => Array.isArray(pins[k]));
    if (!pinned.length) { toast('No hand-placed labels to reset'); return; }
    remember();
    pinned.forEach(k => delete pins[k]);
    saveLayout();
    renderHeatMap();
    toast(`${pinned.length} labels re-arranged – Ctrl+Z to undo`);
  }

  function setLocked(blocks, locked) {
    remember();
    blocks.forEach(b => { if (locked) b.locked = true; else delete b.locked; });
    saveLayout();
    renderHeatMap();
  }

  // Park a location in the Locations tray (off the map), remembering where it was
  function parkSpot(name) {
    if (onMap(name)) layout.parked[name] = layout.spots[name];
    layout.spots[name] = null;
  }
  // Put a location back: where it was dropped, else where it last sat, else its default spot, else the middle
  function restoreSpot(name, viewPos) {
    let pos;
    if (viewPos) pos = fromView(viewPos);
    else pos = layout.parked[name] || DEFAULT_SPOTS[name] || fromView([viewW() / 2, viewH() / 2]);
    layout.spots[name] = [clampX(pos[0]), clampY(pos[1])];
    delete layout.parked[name];
  }

  function takeOffMap(name) {
    remember();
    parkSpot(name);
    mapSel = { type: 'spot', id: name };
    saveLayout();
    renderHeatMap();
    toast(`${name} moved off the map – ＋ Place puts it back where it was`);
  }
  function placeOnMap(name, viewPos) {
    remember();
    restoreSpot(name, viewPos);
    mapSel = { type: 'spot', id: name };
    saveLayout();
    renderHeatMap();
  }

  // Bulk: take a set of locations off the map / put them all back (one Ctrl+Z undoes either)
  async function takeAllOff(names, what) {
    const on = names.filter(onMap);
    if (!on.length) { toast('Nothing on the map to take off'); return; }
    if (!(await confirmDialog('Take locations off the map?', `Move <b>${on.length}</b> ${escapeHtml(what)} off the map into the Locations list? Their positions are remembered, and Ctrl+Z undoes this.`, 'Take off'))) return;
    remember();
    on.forEach(parkSpot);
    mapSel = null;
    saveLayout();
    renderHeatMap();
    toast(`${on.length} locations moved off the map`);
  }
  function placeAll(names) {
    const off = names.filter(n => !onMap(n));
    if (!off.length) { toast('Everything here is already on the map'); return; }
    remember();
    off.forEach(n => restoreSpot(n));
    mapSel = null;
    saveLayout();
    renderHeatMap();
    toast(`${off.length} locations put back on the map`);
  }

  // Edit-mode side panel: every location, on or off the map, draggable both ways
  function buildTray(locs) {
    const byName = Object.fromEntries(locs.map(l => [l.name, l]));
    const groups = new Map();
    for (const l of locs) {
      if (!groups.has(l.area)) groups.set(l.area, []);
      groups.get(l.area).push(l.name);
    }
    // Known spots that aren't in today's counts still get listed so they can be arranged
    const extra = [...new Set([...Object.keys(DEFAULT_SPOTS), ...Object.keys(layout.spots)])].filter(n => !byName[n]);
    if (extra.length) groups.set('Not in this shift’s counts', extra);

    const all = [...groups.values()].flat();
    const offCount = all.filter(n => !onMap(n)).length;
    const bulk = (text, title, onClick, cls) => {
      const b = el('button', { type: 'button', class: 'wya-map-btn' + (cls ? ' ' + cls : ''), text, title });
      b.addEventListener('click', e => { e.stopPropagation(); onClick(); });
      return b;
    };
    const tray = el('div', { class: 'wya-tray', id: 'wya-map-tray' },
      el('div', { class: 'wya-tray-head' },
        el('b', { text: `📍 Locations (${all.length - offCount} on map · ${offCount} off)` }),
        el('div', { class: 'wya-tray-bulk' },
          bulk('⇥ All off map', 'Take every location off the map', () => takeAllOff(all, 'locations'), 'danger'),
          bulk('＋ All back on', 'Put every location back where it last was', () => placeAll(all))),
        el('div', { text: 'Drag a name onto the map to place it. Drag a dot here (or press ⇥ Off map) to put it to the side.' })));

    for (const [area, names] of groups) {
      const on = names.filter(onMap).length;
      const areaName = area.replace(/\.$/, '');
      const offBtn = el('button', { type: 'button', class: 'wya-tray-link', text: '⇥ off', title: `Take all ${areaName} locations off the map` });
      offBtn.addEventListener('click', () => takeAllOff(names, `${areaName} locations`));
      const onBtn = el('button', { type: 'button', class: 'wya-tray-link', text: '＋ on', title: `Put all ${areaName} locations back on the map` });
      onBtn.addEventListener('click', () => placeAll(names));
      tray.append(el('div', { class: 'wya-tray-group' }, areaName,
        el('span', {}, `${on}/${names.length} on map `, on ? offBtn : null, on < names.length ? onBtn : null)));
      for (const name of [...names].sort((a, b) => Number(onMap(a)) - Number(onMap(b)) || a.localeCompare(b))) {
        const l = byName[name];
        const isOn = onMap(name);
        const selected = mapSel?.type === 'spot' && mapSel.id === name;
        const color = !l || !l.units ? '#cbd5e1' : mapMode === 'change'
          ? (l.delta == null ? CHANGE_COLORS.none : l.delta > 0 ? CHANGE_COLORS.up : l.delta < 0 ? CHANGE_COLORS.down : CHANGE_COLORS.same)
          : sizeColor(Math.sqrt(l.units / Math.max(1, ...locs.map(x => x.units))));
        const action = el('button', { type: 'button', text: isOn ? '⇥ Off map' : '＋ Place', title: isOn ? 'Take this location off the map' : 'Put this location in the middle of the map' });
        action.addEventListener('click', e => { e.stopPropagation(); if (isOn) takeOffMap(name); else placeOnMap(name); });
        const row = el('div', { class: `wya-tray-item${isOn ? '' : ' off'}${selected ? ' sel' : ''}`, draggable: 'true', title: isOn ? 'On the map – drag to move it' : 'Off the map – drag it onto the map' },
          el('span', { class: 'dot', style: `background:${color}` }),
          el('span', { class: 'nm', text: name }),
          l && l.units ? el('span', { class: 'u', text: l.units.toLocaleString() }) : null,
          action);
        row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-wya-spot', name); e.dataTransfer.effectAllowed = 'move'; });
        row.addEventListener('click', () => { mapSel = { type: 'spot', id: name }; renderHeatMap(); });
        tray.append(row);
      }
    }
    return tray;
  }

  function renameBlock(b) {
    const name = window.prompt('Block name:', b.label);
    if (name == null || !name.trim()) return;
    remember();
    b.label = name.trim();
    saveLayout();
    renderHeatMap();
  }

  // Shrink a dropped site map image so it fits comfortably in browser storage
  function loadMapImage(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.85);
        try {
          localStorage.setItem(MAP_IMAGE_KEY, data);
        } catch {
          toast('That image is too big to save in the browser – try a smaller screenshot', true);
          return;
        }
        mapImage = data;
        renderHeatMap();
        toast('Site map added – line the blocks and spots up with it');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function copyLayout() {
    const out = clone(layout);
    if (mapImage && await confirmDialog('Include the site map image?', 'Include your uploaded site map image in the copied layout? (Makes it much longer.)', 'Include image')) {
      out.image = mapImage;
    }
    const text = JSON.stringify(out);
    try { await navigator.clipboard.writeText(text); toast('Layout copied – paste it to whoever maintains the script'); }
    catch { window.prompt('Copy this layout:', text); }
  }

  async function importLayout() {
    let text;
    if (W.Swal) {
      const r = await W.Swal.fire({ title: 'Import map layout', input: 'textarea', inputPlaceholder: 'Paste a copied layout here', showCancelButton: true, confirmButtonText: 'Import' });
      text = r.isConfirmed ? r.value : null;
    } else {
      text = window.prompt('Paste a copied layout:');
    }
    if (!text) return;
    try {
      const d = JSON.parse(text);
      if (!d || (!Array.isArray(d.blocks) && !d.spots)) throw new Error('not a layout');
      remember();
      if (Array.isArray(d.blocks)) layout.blocks = d.blocks;
      if (d.spots) layout.spots = { ...DEFAULT_SPOTS, ...d.spots };
      if (d.labels) layout.labels = d.labels;
      if (d.labelsN) layout.labelsN = d.labelsN;
      if (d.parked) layout.parked = d.parked;
      if (d.labelMode) layout.labelMode = d.labelMode;
      if (typeof d.showBlocks === 'boolean') layout.showBlocks = d.showBlocks;
      if (typeof d.imageOpacity === 'number') layout.imageOpacity = d.imageOpacity;
      if (d.image) {
        try { localStorage.setItem(MAP_IMAGE_KEY, d.image); mapImage = d.image; }
        catch { toast('Layout imported, but the image was too big to save', true); }
      }
      saveLayout();
      renderHeatMap();
      toast('Layout imported');
    } catch {
      toast("That doesn't look like a copied map layout", true);
    }
  }

  async function resetLayout() {
    if (!(await confirmDialog('Reset the map?', 'Put every block, pile spot and label back to the default drawing? (Your site map image stays.) Ctrl+Z can undo this.', 'Reset'))) return;
    remember();
    const d = { blocks: clone(DEFAULT_BLOCKS), spots: { ...DEFAULT_SPOTS }, labels: {}, labelsN: {}, parked: {} };
    Object.assign(layout, d);
    mapSel = null;
    saveLayout();
    renderHeatMap();
  }

  // Edit toolbar: what's selected (with exact numbers), then map-wide tools
  function buildEditTools() {
    const numInput = (value, onSet) => {
      const i = el('input', { type: 'number', value: String(Math.round(value)) });
      i.addEventListener('change', () => { remember(); onSet(Number(i.value) || 0); saveLayout(); renderHeatMap(); });
      return i;
    };
    const btn = (text, onClick, cls) => {
      const b = el('button', { type: 'button', class: 'wya-map-btn' + (cls ? ' ' + cls : ''), text });
      b.addEventListener('click', onClick);
      return b;
    };

    const selRow = el('div', { class: 'row' });
    const block = mapSel?.type === 'block' && layout.blocks.find(b => b.id === mapSel.id);
    const spotPos = mapSel?.type === 'spot' && layout.spots[mapSel.id];
    if (block) {
      // Numbers are shown and typed in the view you're looking at
      const v = blockView(block);
      const setView = (key, val) => {
        const nv = { ...blockView(block), [key]: val };
        nv.w = Math.max(16, nv.w);
        nv.h = Math.max(14, nv.h);
        Object.assign(block, blockFromView(block, nv));
      };
      const inputs = [['X', 'x'], ['Y', 'y'], ['W', 'w'], ['H', 'h']].map(([text, key]) => {
        const input = numInput(v[key], val => setView(key, val));
        if (block.locked) input.disabled = true;
        return el('label', {}, text, input);
      });
      selRow.append(
        el('span', {}, `Block${block.locked ? ' 🔒' : ''}: `, el('span', { class: 'sel-name', text: block.label })),
        ...inputs,
        block.locked
          ? btn('🔓 Unlock', () => setLocked([block], false))
          : btn('🔒 Lock', () => setLocked([block], true)),
        block.locked ? null : btn('Rename', () => renameBlock(block)),
        block.locked ? null : btn('Delete', deleteSelectedBlock, 'danger'),
        el('span', { class: 'hint', text: block.locked
          ? 'Locked – it can’t be moved, resized or deleted until you unlock it'
          : 'Drag to move · drag the orange corner to resize · arrow keys nudge (Shift = 10)' }));
    } else if (spotPos) {
      const name = mapSel.id;
      const pins = layout[labelsKey()];
      const lab = pins[name];
      const [vx, vy] = toView(spotPos);
      const setSpotView = (ix, val) => {
        const p = toView(layout.spots[name]);
        p[ix] = val;
        const [sx, sy] = fromView(p);
        layout.spots[name] = [clampX(sx), clampY(sy)];
      };
      selRow.append(
        el('span', {}, 'Pile spot: ', el('span', { class: 'sel-name', text: name })),
        el('label', {}, 'X', numInput(vx, val => setSpotView(0, val))),
        el('label', {}, 'Y', numInput(vy, val => setSpotView(1, val))),
        btn(lab === 'hide' ? 'Show label' : 'Hide label', () => {
          remember();
          if (lab === 'hide') delete pins[name]; else pins[name] = 'hide';
          saveLayout(); renderHeatMap();
        }),
        Array.isArray(lab) ? btn('Auto-place label', () => { remember(); delete pins[name]; saveLayout(); renderHeatMap(); }) : null,
        btn('⇥ Move off map', () => takeOffMap(name)),
        el('span', { class: 'hint', text: 'Drag the dot to move · drag its label to pin it · arrow keys nudge (Shift = 10)' }));
    } else if (mapSel?.type === 'spot') {
      const name = mapSel.id;
      selRow.append(
        el('span', {}, 'Off the map: ', el('span', { class: 'sel-name', text: name })),
        btn('＋ Place on map', () => placeOnMap(name)),
        el('span', { class: 'hint', text: 'or drag it from the Locations list onto the spot where it belongs' }));
    } else {
      selRow.append(el('span', { class: 'hint', text: 'Click a block or pile spot to select it. Drag to move, drag a block’s orange corner to resize, double-click a block to rename, drag a label to pin it. Ctrl+Z undoes.' }));
    }

    const fileInput = el('input', { type: 'file', accept: 'image/*', style: 'display:none' });
    fileInput.addEventListener('change', () => { if (fileInput.files[0]) loadMapImage(fileInput.files[0]); });
    const opacity = el('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(layout.imageOpacity) });
    opacity.addEventListener('input', () => {
      layout.imageOpacity = Number(opacity.value);
      document.querySelector('#wya-map-svg .map-image')?.setAttribute('opacity', opacity.value);
    });
    opacity.addEventListener('change', saveLayout);
    const showBlocks = el('input', { type: 'checkbox' });
    showBlocks.checked = layout.showBlocks;
    showBlocks.addEventListener('change', () => { layout.showBlocks = showBlocks.checked; saveLayout(); renderHeatMap(); });

    const orientSeg = el('div', { class: 'wya-seg', role: 'group', 'aria-label': 'Map orientation' },
      ...[['north', 'North up'], ['site', 'Site map (South left)']].map(([key, text]) => {
        const b = el('button', { type: 'button', 'aria-pressed': String(northUp === (key === 'north')), text });
        b.addEventListener('click', () => {
          northUp = key === 'north';
          try { localStorage.setItem(MAP_ORIENT_KEY, key); } catch { /* ignore */ }
          renderHeatMap();
        });
        return b;
      }));

    const toolRow = el('div', { class: 'row' },
      el('span', { text: 'View:' }), orientSeg,
      el('span', { class: 'sep' }),
      btn('+ Add block', () => {
        const name = window.prompt('Name for the new block:', 'New area');
        if (name == null || !name.trim()) return;
        remember();
        // New block appears in the middle of the view
        const b = { id: `b-${Date.now()}`, label: name.trim(), ...rectFromView({ x: viewW() / 2 - 60, y: viewH() / 2 - 35, w: 120, h: 70 }) };
        layout.blocks.push(b);
        mapSel = { type: 'block', id: b.id };
        saveLayout(); renderHeatMap();
      }),
      el('span', { class: 'sep' }),
      Object.assign(btn(mapImage ? '🖼 Replace site map image' : '🖼 Add site map image', () => fileInput.click()),
        { title: 'Use the SITE1 site map as printed (South on the left) – it is turned to North-up automatically' }),
      fileInput,
      mapImage ? el('label', { title: 'Image opacity' }, 'Image', opacity) : null,
      mapImage ? btn('Remove image', async () => {
        if (!(await confirmDialog('Remove the site map image?', 'Remove the traced site map image from this browser?', 'Remove'))) return;
        try { localStorage.removeItem(MAP_IMAGE_KEY); } catch { /* ignore */ }
        mapImage = null; renderHeatMap();
      }, 'danger') : null,
      el('label', { title: 'Turn off to use only the site map image' }, showBlocks, 'Show drawn blocks'),
      el('span', { class: 'sep' }),
      btn('−', () => { mapZoom = Math.max(1, mapZoom - 0.25); renderHeatMap(); }),
      el('span', { text: `${Math.round(mapZoom * 100)}%` }),
      btn('+', () => { mapZoom = Math.min(3, mapZoom + 0.25); renderHeatMap(); }),
      el('span', { class: 'sep' }),
      layout.blocks.some(b => !b.locked)
        ? btn('🔒 Lock all blocks', () => setLocked(layout.blocks, true))
        : null,
      layout.blocks.some(b => b.locked)
        ? btn('🔓 Unlock all', () => setLocked(layout.blocks, false))
        : null,
      el('span', { class: 'sep' }),
      btn('↶ Undo', undoMap),
      Object.assign(btn('🧹 Tidy blocks', tidyBlocks), { title: 'Line up block edges that are nearly aligned and space the PIDs evenly (locked blocks stay put)' }),
      Object.assign(btn('🧹 Auto-arrange labels', autoArrangeLabels), { title: 'Forget hand-placed label positions in this view and place them neatly' }),
      el('span', { class: 'sep' }),
      btn('📋 Copy layout', copyLayout),
      btn('📥 Import layout', importLayout),
      btn('Reset map', resetLayout, 'danger'),
    );
    // Lock / unlock every block along one wall; hovering a button outlines that wall's blocks
    const highlight = (ids, on) => ids.forEach(id =>
      document.querySelector(`#wya-map-svg .blk[data-block="${CSS.escape(id)}"]`)?.classList.toggle('wall-hi', on));
    const wallRow = el('div', { class: 'row' }, el('span', { text: 'Lock a wall:' }),
      ...['West', 'East', 'North', 'South'].map(wall => {
        const blocks = wallBlocks(wall);
        const allLocked = blocks.length > 0 && blocks.every(b => b.locked);
        const b = btn(`${allLocked ? '🔓' : '🔒'} ${wall} (${blocks.length})`, () => {
          if (!blocks.length) { toast(`No blocks along the ${wall} wall`); return; }
          setLocked(blocks, !allLocked);
          toast(`${blocks.length} ${wall} wall block${blocks.length === 1 ? '' : 's'} ${allLocked ? 'unlocked' : 'locked'}`);
        }, allLocked ? 'on' : '');
        b.title = blocks.length
          ? `${allLocked ? 'Unlock' : 'Lock'} the ${wall} wall: ${blocks.map(x => x.label).join(', ')}`
          : `No blocks along the ${wall} wall`;
        b.addEventListener('mouseenter', () => highlight(blocks.map(x => x.id), true));
        b.addEventListener('mouseleave', () => highlight(blocks.map(x => x.id), false));
        return b;
      }),
      el('span', { class: 'hint', text: 'Blocks within reach of a wall count for it; corner blocks count for both walls.' }));

    return el('div', { class: 'wya-map-tools' }, selRow, toolRow, wallRow);
  }

  function installMapKeys() {
    document.addEventListener('keydown', e => {
      if (!mapEdit) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoMap(); return; }
      if (!mapSel) return;
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) {
        e.preventDefault();
        remember();
        nudgeSelected(d[0], d[1]);
        saveLayout();
        renderHeatMap();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && mapSel.type === 'block') {
        e.preventDefault();
        deleteSelectedBlock();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && mapSel.type === 'spot' && onMap(mapSel.id)) {
        e.preventDefault();
        takeOffMap(mapSel.id);
      } else if (e.key === 'Escape') {
        mapSel = null;
        renderHeatMap();
      }
    });
  }

  const shortSpotName = n => n
    .replace(/^UIS Station /i, 'UIS ')
    .replace(/^RPND (Lane )?/i, 'Lane ')
    .replace(/Manual Palletize/i, 'Man. Pal.')
    .replace(/ and RPND line 1/i, ' + RPND 1')
    .replace(/Overflow Stat\w+/i, 'Overflow')
    .replace(/Between WJP and WFluid/i, 'WJP–WFluid');

  // Put each label next to its spot without overlapping other labels, dots or block titles.
  // Pinned labels go exactly where they were dragged; the rest are auto-placed, biggest piles first,
  // and a label that fits nowhere is left to the tooltip.
  function placeLabels(labels, obstacles) {
    const placed = [...obstacles];
    // North-up draws labels a little larger (see .north CSS)
    const charW = northUp ? 8.2 : 6.6, h = northUp ? 18 : 15;
    const overlaps = b => placed.some(p => b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y);
    const inside = b => b.x >= 36 && b.x + b.w <= viewW() - 36 && b.y >= 36 && b.y + b.h <= viewH() - 36;
    const draw = (L, spot) => {
      const nx = Math.max(spot.x, Math.min(L.x, spot.x + spot.w));
      const ny = Math.max(spot.y, Math.min(L.y, spot.y + spot.h));
      if (Math.hypot(nx - L.x, ny - L.y) > 16) {
        L.g.append(sv('line', { x1: L.x, y1: L.y, x2: Math.round(nx), y2: Math.round(ny), stroke: '#475569', 'stroke-width': 1, 'stroke-dasharray': '2 2', 'pointer-events': 'none' }));
      }
      // Labels in the left margin are right-aligned to the building edge so they never run into it
      L.text = sv('text', { class: 'spot-label', y: Math.round(spot.y + h - 4),
        ...(spot.alignEnd ? { x: Math.round(spot.x + spot.w), 'text-anchor': 'end' } : { x: Math.round(spot.x + 2) }) },
        L.name, L.value ? sv('tspan', { class: 'v', text: ` · ${L.value}` }) : null);
      L.offset = [Math.round(spot.x - L.x), Math.round(spot.y - L.y)];
      L.g.append(L.text);
    };
    const sized = labels.map(L => ({ L, w: (L.value ? `${L.name} · ${L.value}` : L.name).length * charW + 4 }));
    for (const { L, w } of sized) {
      if (!Array.isArray(L.pin)) continue;
      const spot = { x: L.x + L.pin[0], y: L.y + L.pin[1], w, h };
      placed.push(spot);
      draw(L, spot);
    }

    // "Labels at sides": stack the labels in the margins left and right of the building, each as level
    // with its dot as the stack allows, with a thin line back to the dot
    const G = sideGutter();
    if (layout.labelMode === 'side' && G > 0) {
      for (const left of [true, false]) {
        const items = sized
          .filter(({ L }) => !Array.isArray(L.pin) && (L.x < viewW() / 2) === left)
          .sort((a, b) => a.L.y - b.L.y);
        let nextY = 34;
        const boxes = items.map(({ L, w }) => {
          const bw = Math.min(w, G - 6);
          const y = Math.max(nextY, L.y - h / 2);
          nextY = y + h + 3;
          return { L, spot: { x: left ? 24 - bw : viewW() - 24, y, w: bw, h, alignEnd: left } };
        });
        // If the stack runs past the bottom, push it back up
        let limit = viewH() - 8;
        for (let i = boxes.length - 1; i >= 0; i--) {
          const b = boxes[i].spot;
          b.y = Math.min(b.y, limit - h);
          limit = b.y - 3;
        }
        for (const { L, spot } of boxes) draw(L, spot);
      }
      return;
    }

    for (const { L, w } of sized) {
      if (Array.isArray(L.pin)) continue;
      // Right, left, then centred above/below, each tried at a few heights
      const options = [];
      for (const dy of [0, -14, 14, -26, 26, -38, 38]) {
        options.push({ x: L.x + 10, y: L.y - h / 2 + dy }, { x: L.x - 10 - w, y: L.y - h / 2 + dy });
      }
      for (const dx of [0, -w / 3, w / 3]) {
        options.push({ x: L.x - w / 2 + dx, y: L.y - 12 - h }, { x: L.x - w / 2 + dx, y: L.y + 12 });
      }
      options.forEach(o => { o.w = w; o.h = h; });
      const spot = options.find(b => inside(b) && !overlaps(b));
      if (!spot) continue;
      placed.push(spot);
      draw(L, spot);
    }
  }

  function renderHeatMap() {
    const content = document.getElementById('wya-map-content');
    if (!content || mapDrag) return;
    if (piles.status !== 'ok' && !mapEdit) {
      if (piles.status !== 'loading') content.replaceChildren(el('span', { class: 'wya-piles-msg', text: 'The heat map needs the Count Portal piles counts – see the Piles panel. You can still set up the map with ✎ Edit map.' }));
      return;
    }

    const locs = pileLocations();
    const maxUnits = Math.max(1, ...locs.map(l => l.units));
    document.getElementById('wya-map-sub').textContent = piles.status === 'ok'
      ? `${piles.group.shift} ${piles.group.date} · count #${activeReports().slice(-1)[0]?.number ?? '–'}${pickedCount() ? ' (picked in Piles)' : ''}`
      : 'No piles counts loaded';

    const VW = viewW(), VH = viewH(), G = sideGutter();
    // The canvas includes empty margins left and right of the building for labels "off to the side"
    const svg = sv('svg', { id: 'wya-map-svg', viewBox: `${-G} 0 ${VW + 2 * G} ${VH}`, role: 'img', 'aria-label': 'SITE1 floor heat map of piles',
      class: [mapEdit ? 'editing' : '', northUp ? 'north' : ''].filter(Boolean).join(' ') });
    // Fit both the space beside the Locations tray and the screen height (zoom makes it bigger)
    if (northUp) svg.style.width = `min(${mapZoom * 100}%, ${Math.round(88 * mapZoom * (VW + 2 * G) / VH)}vh)`;
    else svg.style.width = `${mapZoom * 100}%`;
    const defs = sv('defs');
    svg.append(defs);

    // Building, traced site map image (stored as printed, turned with the view), compass
    svg.append(sv('rect', { class: 'floor', x: 30, y: 30, width: VW - 60, height: VH - 60, rx: 10, fill: '#fff', stroke: '#64748b', 'stroke-width': 3 }));
    if (mapImage) {
      svg.append(sv('image', { class: 'map-image', href: mapImage, x: 0, y: 0, width: MAP_W, height: MAP_H, preserveAspectRatio: 'none', opacity: layout.imageOpacity, 'pointer-events': 'none',
        ...(northUp ? { transform: `matrix(0,-1,1,0,0,${MAP_W})` } : {}) }));
    }
    const [top, bottom, left, right] = northUp ? ['NORTH', 'SOUTH', 'WEST', 'EAST'] : ['WEST', 'EAST', 'SOUTH', 'NORTH'];
    svg.append(sv('text', { class: 'compass', x: VW / 2, y: 22, text: top }));
    svg.append(sv('text', { class: 'compass', x: VW / 2, y: VH - 8, text: bottom }));
    const lx = -G + 16, rx = VW + G - 12;
    svg.append(sv('text', { class: 'compass', x: lx, y: VH / 2, transform: `rotate(-90 ${lx} ${VH / 2})`, text: left }));
    svg.append(sv('text', { class: 'compass', x: rx, y: VH / 2, transform: `rotate(90 ${rx} ${VH / 2})`, text: right }));

    // Blocks (move / resize / rename in edit mode)
    const blocksVisible = layout.showBlocks || mapEdit;
    if (blocksVisible) {
      for (const b of layout.blocks) {
        const isPid = b.kind === 'pid';
        const selected = mapEdit && mapSel?.type === 'block' && mapSel.id === b.id;
        const v = blockView(b);
        const rect = sv('rect', { class: `blk${isPid ? ' pid' : ''}${selected ? ' sel' : ''}${b.locked ? ' locked' : ''}`, 'data-block': b.id, x: v.x, y: v.y, width: v.w, height: v.h, rx: isPid ? 4 : 6 });
        const label = sv('text', { class: `blk-label${isPid ? ' pid' : ''}`, x: v.x + v.w / 2, y: isPid ? v.y + v.h / 2 + 4 : v.y + 20,
          text: (mapEdit && b.locked && !isPid ? '🔒 ' : '') + b.label });
        const g = sv('g', { class: layout.showBlocks ? '' : 'faded' }, rect, label);
        if (mapEdit && b.locked) {
          // Locked: a click only selects it (so it can be unlocked)
          rect.addEventListener('pointerdown', e => {
            if (e.button !== 0) return;
            e.stopPropagation();
            mapSel = { type: 'block', id: b.id };
            renderHeatMap();
          });
        } else if (mapEdit) {
          rect.addEventListener('pointerdown', e => beginDrag(svg, e, { type: 'block', id: b.id },
            (dx, dy) => g.setAttribute('transform', `translate(${dx} ${dy})`),
            (dx, dy) => { const [sx, sy] = deltaToStore(dx, dy); b.x += sx; b.y += sy; }));
          rect.addEventListener('dblclick', () => renameBlock(b));
          if (selected) {
            // Resize from the bottom-right corner of the block as you see it
            const handle = sv('rect', { class: 'handle', x: v.x + v.w - 6, y: v.y + v.h - 6, width: 12, height: 12, rx: 2 });
            handle.addEventListener('pointerdown', e => beginDrag(svg, e, { type: 'block', id: b.id },
              (dx, dy) => {
                rect.setAttribute('width', Math.max(16, v.w + dx));
                rect.setAttribute('height', Math.max(14, v.h + dy));
                handle.setAttribute('x', v.x + Math.max(16, v.w + dx) - 6);
                handle.setAttribute('y', v.y + Math.max(14, v.h + dy) - 6);
              },
              (dx, dy) => { Object.assign(b, blockFromView(b, { ...v, w: Math.max(16, v.w + dx), h: Math.max(14, v.h + dy) })); }));
            g.append(handle);
          }
        }
        svg.append(g);
      }
    }

    // Heat blobs (biggest first so small piles stay visible on top), kept inside the building outline
    defs.append(sv('clipPath', { id: 'wya-map-clip' }, sv('rect', { x: 32, y: 32, width: VW - 64, height: VH - 64, rx: 10 })));
    const unplaced = [];
    const labels = [];
    const drawnSpots = [];
    const heatLayer = sv('g', { 'clip-path': 'url(#wya-map-clip)' });
    const spotLayer = sv('g');
    const sorted = [...locs].sort((x, y) => y.units - x.units);
    sorted.forEach((l, i) => {
      // Off the map (parked in the Locations tray, or never placed): not drawn
      const stored = layout.spots[l.name];
      if (!Array.isArray(stored)) {
        if (l.units > 0) unplaced.push(l);
        return;
      }
      // Empty locations only clutter the heat map; they're still shown while editing
      if (l.units === 0 && !mapEdit) return;
      // Drawn in the view; stored in the site map frame
      const [x, y] = toView(stored);
      drawnSpots.push([x, y]);
      let color;
      if (mapMode === 'change') {
        color = l.delta == null ? CHANGE_COLORS.none : l.delta > 0 ? CHANGE_COLORS.up : l.delta < 0 ? CHANGE_COLORS.down : CHANGE_COLORS.same;
      } else {
        color = l.units > 0 ? sizeColor(Math.sqrt(l.units / maxUnits)) : CHANGE_COLORS.none;
      }
      if (l.units > 0) {
        const gid = `wya-heat-${i}`;
        defs.append(sv('radialGradient', { id: gid },
          sv('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.75 }),
          sv('stop', { offset: '60%', 'stop-color': color, 'stop-opacity': 0.35 }),
          sv('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 })));
        heatLayer.append(sv('circle', { cx: x, cy: y, r: 22 + Math.sqrt(l.units / maxUnits) * 70, fill: `url(#${gid})`, 'pointer-events': 'none' }));
      }

      const selected = mapEdit && mapSel?.type === 'spot' && mapSel.id === l.name;
      const change = l.delta == null ? 'first count' : `${l.delta > 0 ? '+' : ''}${l.delta.toLocaleString()} since #${l.prevAudit}`;
      const dot = sv('circle', { class: 'spot-dot', cx: x, cy: y, r: selected ? 9 : l.units > 0 ? 7 : 4, fill: l.units > 0 ? color : '#cbd5e1' });
      const g = sv('g', { class: 'spot' + (selected ? ' sel' : ''), 'data-spot': l.name },
        sv('title', { text: `${l.name} (${l.area.replace(/\.$/, '')})\n${l.units.toLocaleString()} units · ${change}${l.containers ? '\n' + l.containers : ''}` }),
        dot);
      const pin = layout[labelsKey()][l.name];
      if ((l.units > 0 || mapEdit) && pin !== 'hide') {
        labels.push({ g, x, y, name: shortSpotName(l.name), spotName: l.name, pin,
          value: l.units > 0 ? `${l.units.toLocaleString()}${l.delta ? ` (${l.delta > 0 ? '+' : ''}${l.delta.toLocaleString()})` : ''}` : '' });
      }

      if (mapEdit) {
        dot.addEventListener('pointerdown', e => beginDrag(svg, e, { type: 'spot', id: l.name },
          (dx, dy, ev) => {
            g.setAttribute('transform', `translate(${dx} ${dy})`);
            document.getElementById('wya-map-tray')?.classList.toggle('drop', overTray(ev));
          },
          (dx, dy, ev) => {
            // Dropped on the Locations tray = take it off the map
            if (overTray(ev)) { parkSpot(l.name); return; }
            const [sx, sy] = deltaToStore(dx, dy);
            layout.spots[l.name] = [clampX(stored[0] + sx), clampY(stored[1] + sy)];
          }));
      } else {
        g.addEventListener('click', () => {
          const ps = psNowFor(l.area);
          if (ps) areaJump[ps.area]?.();
        });
      }
      spotLayer.append(g);
    });

    const obstacles = [
      ...drawnSpots.map(([x, y]) => ({ x: x - 9, y: y - 9, w: 18, h: 18 })),
      ...(blocksVisible ? layout.blocks.filter(b => b.kind !== 'pid').map(b => {
        const v = rectToView(b);
        const tw = b.label.length * (northUp ? 10.4 : 9.2);
        return { x: v.x + v.w / 2 - tw / 2, y: v.y + 5, w: tw, h: northUp ? 22 : 20 };
      }) : []),
      // PID tags are small and easy to cover, so labels keep off them entirely
      ...(blocksVisible ? layout.blocks.filter(b => b.kind === 'pid').map(b => {
        const v = blockView(b);
        return { x: v.x - 3, y: v.y - 3, w: v.w + 6, h: v.h + 6 };
      }) : []),
    ];
    placeLabels(labels, obstacles);

    // Labels can be dragged and pinned in edit mode
    if (mapEdit) {
      for (const L of labels) {
        if (!L.text) continue;
        L.text.addEventListener('pointerdown', e => beginDrag(svg, e, { type: 'spot', id: L.spotName },
          (dx, dy) => L.text.setAttribute('transform', `translate(${dx} ${dy})`),
          (dx, dy) => { layout[labelsKey()][L.spotName] = [L.offset[0] + dx, L.offset[1] + dy]; }));
      }
    }
    svg.append(heatLayer, spotLayer);

    // 👷 PS staffed now for each piles area (red = that area needs more PS)
    const statusByArea = Object.fromEntries(pilesAreaStatus().map(s => [s.name, s.status]));
    const psChips = [];
    for (const name of [...new Set(locs.map(l => l.area))]) {
      const ps = psNowFor(name);
      if (!ps) continue;
      const chip = el('button', { type: 'button', class: (statusByArea[name] === 'need' ? 'need' : '') + (ps.count ? '' : ' zero'),
        title: `${statusByArea[name] === 'need' ? 'Piles growing – needs more PS. ' : ''}Click to show on the PS board`,
        text: `${name.replace(/\.$/, '')}: ${ps.count} PS` });
      chip.addEventListener('click', () => areaJump[ps.area]?.());
      psChips.push(chip);
    }

    const legend = mapMode === 'change'
      ? el('div', { class: 'wya-map-legend' },
          el('span', {}, el('span', { class: 'sw', style: `background:${CHANGE_COLORS.up}` }), 'Growing'),
          el('span', {}, el('span', { class: 'sw', style: `background:${CHANGE_COLORS.same}` }), 'No change'),
          el('span', {}, el('span', { class: 'sw', style: `background:${CHANGE_COLORS.down}` }), 'Shrinking'),
          el('span', {}, el('span', { class: 'sw', style: `background:${CHANGE_COLORS.none}` }), 'First count'),
          el('span', { text: 'Blob size = piles size. Hover a spot for details, click it to jump to its PS.' }))
      : el('div', { class: 'wya-map-legend' },
          el('span', {}, 'Small', el('span', { class: 'ramp', style: `background:linear-gradient(90deg, ${sizeColor(0)}, ${sizeColor(0.5)}, ${sizeColor(1)})` }), `Largest (${maxUnits.toLocaleString()} units)`),
          el('span', { text: 'Hover a spot for details, click it to jump to its PS.' }));

    const scroll = el('div', { class: 'wya-map-scroll' }, svg);
    if (mapEdit) {
      // Names dragged from the Locations tray are placed where they're dropped
      scroll.addEventListener('dragover', e => {
        if (![...e.dataTransfer.types].includes('text/x-wya-spot')) return;
        e.preventDefault();
        scroll.classList.add('drop-target');
      });
      scroll.addEventListener('dragleave', e => { if (!scroll.contains(e.relatedTarget)) scroll.classList.remove('drop-target'); });
      scroll.addEventListener('drop', e => {
        const name = e.dataTransfer.getData('text/x-wya-spot');
        scroll.classList.remove('drop-target');
        if (!name) return;
        e.preventDefault();
        const p = svgPoint(svg, e);
        placeOnMap(name, [p.x, p.y]);
      });
    }

    // (replaceChildren would print a null as the text "null", so leave empty slots out)
    content.replaceChildren(...[
      mapEdit ? buildEditTools() : null,
      mapEdit ? el('div', { class: 'wya-map-body' }, scroll, buildTray(locs)) : scroll,
      psChips.length ? el('div', { class: 'wya-map-ps' }, el('b', { text: '👷 PS now:' }), ...psChips) : null,
      legend,
      !mapEdit && unplaced.length ? el('div', { class: 'wya-map-unplaced', text: `Off the map: ${unplaced.map(l => `${l.name} (${l.units.toLocaleString()})`).join(', ')} – place them with ✎ Edit map` }) : null,
    ].filter(Boolean));
  }

  // ---------- dark theme ----------
  // Roster has no dark mode of its own, and its page isn't ours to restyle class by class, so dark mode
  // inverts the whole page (lightness only – hue-rotate keeps reds red and greens green), then flips photos,
  // video and the heat map back so they keep their real colours. "Auto" follows the computer's light/dark setting.
  // It runs on every Roster page (not just the IQ board), and the choice is kept in Tampermonkey's storage so it's
  // the same on every page, on both Roster addresses, and updates live in other open Roster tabs.
  const THEMES = ['auto', 'dark', 'light'];
  const THEME_LABELS = { auto: '🌓 Auto', dark: '🌙 Dark', light: '☀️ Light' };
  const THEME_HINTS = { auto: 'matches your system', dark: 'always dark', light: 'always light' };
  const nextTheme = mode => THEMES[(THEMES.indexOf(mode) + 1) % THEMES.length];
  // The PS board only goes on the IB Quality (IQ) roster; the theme goes on every Roster page
  const isIqBoardPath = path => /^\/roster\/[^/]+\/ib\/iq(\/|$)/.test(path);
  const DARK_FLIP = 'invert(1) hue-rotate(180deg)';

  // True for a solid, dark CSS colour ("rgb(18, 18, 18)"); transparent or unreadable colours are not dark
  function isDarkColor(color) {
    const m = String(color || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/i);
    if (!m) return false;
    const alpha = m[4] == null ? 1 : parseFloat(m[4]) / (m[4].endsWith('%') ? 100 : 1);
    if (alpha < 0.5) return false;
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.4;
  }

  const themeCss = `
    html.wya-dark { filter: ${DARK_FLIP}; background-color: var(--wya-canvas, #fff); min-height: 100%; }
    /* Flip media back so photos look like photos */
    html.wya-dark :is(img, video, canvas, iframe, embed, object, [style*="background-image"]) { filter: ${DARK_FLIP}; }
    html.wya-dark [style*="background-image"] :is(img, video, canvas, [style*="background-image"]) { filter: none; }
    /* The heat map keeps its true heat colours, on a dark floor of its own */
    html.wya-dark #wya-map-svg,
    html.wya-dark .wya-map-legend :is(.ramp, .sw) { filter: ${DARK_FLIP}; }
    html.wya-dark #wya-map-svg { background: #0b1220; }
    html.wya-dark #wya-map-svg .floor { fill: #0f172a; stroke: #64748b; }
    html.wya-dark #wya-map-svg .blk { fill: #1e293b; stroke: #475569; }
    html.wya-dark #wya-map-svg .blk.pid { fill: #1d4ed8; stroke: #60a5fa; }
    html.wya-dark #wya-map-svg .blk-label { fill: #94a3b8; }
    html.wya-dark #wya-map-svg .blk-label.pid { fill: #fff; }
    html.wya-dark #wya-map-svg .compass { fill: #93c5fd; }
    html.wya-dark #wya-map-svg .spot-dot { stroke: #0b1220; }
    html.wya-dark #wya-map-svg .spot-label { fill: #f1f5f9; stroke: #0f172a; }
    html.wya-dark #wya-map-svg .spot.sel .spot-dot { stroke: #f1f5f9; }
    html.wya-dark #wya-map-svg .handle { stroke: #0f172a; }
    /* Paper stays white when printing */
    @media print { html.wya-dark, html.wya-dark * { filter: none !important; } }
    /* Theme switch, top-right on every Roster page (dropped below Roster's own top bar if one is there) */
    #wya-theme-fab { position: fixed; right: 12px; top: var(--wya-fab-top, 12px); z-index: 2147483000; border: 1px solid #d1d5db; background: #fff; color: #1f2937; border-radius: 999px; padding: 5px 14px; font: 600 13px system-ui, sans-serif; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.18); transition: border-color .15s, box-shadow .15s; }
    #wya-theme-fab:hover { border-color: #9ca3af; box-shadow: 0 3px 12px rgba(0,0,0,.25); }
    #wya-theme-fab:focus-visible { outline: 2px solid #ff9900; outline-offset: 2px; }
    @media print { #wya-theme-fab { display: none; } }
  `;

  // Tampermonkey storage is shared by every Roster page and both Roster addresses; localStorage is the fallback
  // (and where v0.00.20 kept it, so an earlier choice carries over)
  const hasGmStorage = typeof GM_getValue === 'function' && typeof GM_setValue === 'function';
  function readThemeSetting() {
    try { const v = hasGmStorage ? GM_getValue(THEME_KEY) : null; if (THEMES.includes(v)) return v; } catch { /* ignore */ }
    try { const v = localStorage.getItem(THEME_KEY); if (THEMES.includes(v)) return v; } catch { /* ignore */ }
    return 'auto';
  }
  let themeMode = readThemeSetting();
  const systemDark = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  const isTransparent = color => !color || color === 'transparent' || /,\s*0(\.0*)?\s*\)$|\/\s*0%?\s*\)$/.test(color);

  // The page's own background colours, read with dark mode off
  function pageColors() {
    const root = document.documentElement;
    const wasOn = root.classList.contains('wya-dark');
    if (wasOn) root.classList.remove('wya-dark');
    const colors = {
      html: getComputedStyle(root).backgroundColor,
      body: document.body ? getComputedStyle(document.body).backgroundColor : '',
    };
    if (wasOn) root.classList.add('wya-dark');
    return colors;
  }

  function applyTheme() {
    const root = document.documentElement;
    if (!root) return;
    const wantDark = themeMode === 'dark' || (themeMode === 'auto' && !!systemDark?.matches);
    const page = pageColors();
    // If Roster ever ships its own dark look, leave it alone instead of inverting it back to light
    const dark = wantDark && !isDarkColor(page.body) && !isDarkColor(page.html);
    root.classList.toggle('wya-dark', dark);
    // The inverted page needs a solid backdrop. Use the page's own colour (normally set on <body>, which the
    // browser stretches over the whole window) so it stays one even shade, or white if the page sets none.
    if (dark && isTransparent(page.html)) root.style.setProperty('--wya-canvas', isTransparent(page.body) ? '#fff' : page.body);
    else root.style.removeProperty('--wya-canvas');
    for (const btn of document.querySelectorAll('.wya-theme-btn')) {
      btn.textContent = THEME_LABELS[themeMode];
      btn.title = `Theme: ${THEME_HINTS[themeMode]} – click to switch (applies to all of Roster)`;
    }
  }

  function setTheme(mode, save = true) {
    if (!THEMES.includes(mode)) return;
    themeMode = mode;
    if (save) {
      try { if (hasGmStorage) GM_setValue(THEME_KEY, mode); } catch { /* ignore */ }
      try { localStorage.setItem(THEME_KEY, mode); } catch { /* ignore */ }
    }
    applyTheme();
  }

  // A button that shows the current theme and switches to the next one
  function themeButton(extraClass) {
    const btn = el('button', { class: `wya-theme-btn ${extraClass || ''}`.trim(), type: 'button',
      text: THEME_LABELS[themeMode], title: `Theme: ${THEME_HINTS[themeMode]} – click to switch (applies to all of Roster)` });
    btn.addEventListener('click', () => setTheme(nextTheme(themeMode)));
    return btn;
  }

  function installTheme() {
    if (!document.getElementById('wya-theme-style')) {
      (document.head || document.documentElement).append(el('style', { id: 'wya-theme-style', text: themeCss }));
    }
    applyTheme();
    systemDark?.addEventListener?.('change', () => { if (themeMode === 'auto') applyTheme(); });
    // Switching in one Roster tab switches every other open Roster tab too
    if (typeof GM_addValueChangeListener === 'function') {
      GM_addValueChangeListener(THEME_KEY, (key, old, value, remote) => { if (remote) setTheme(value, false); });
    } else {
      window.addEventListener('storage', e => { if (e.key === THEME_KEY) setTheme(e.newValue, false); });
    }
    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('Switch Roster theme (Auto → Dark → Light)', () => {
        setTheme(nextTheme(themeMode));
        if (document.body) toast(`Roster theme: ${THEME_LABELS[themeMode]} (${THEME_HINTS[themeMode]})`);
      });
    }
  }

  // The corner switch sits top-right, but never on top of Roster's own top bar (its account menu lives up there):
  // if a fixed or sticky bar covers that corner, the switch drops just below it
  function placeThemeFab() {
    const fab = document.getElementById('wya-theme-fab');
    if (!fab || typeof document.elementsFromPoint !== 'function') return;
    let top = 12;
    for (const node of document.elementsFromPoint(window.innerWidth - 40, 24)) {
      if (node === fab || node === document.body || node === document.documentElement) continue;
      for (let n = node; n && n !== document.body; n = n.parentElement) {
        const pos = getComputedStyle(n).position;
        if (pos !== 'fixed' && pos !== 'sticky') continue;
        const r = n.getBoundingClientRect();
        if (r.top <= 0 && r.bottom > 0 && r.bottom < 160) top = Math.max(top, Math.round(r.bottom) + 8);
        break;
      }
    }
    document.documentElement.style.setProperty('--wya-fab-top', `${top}px`);
  }

  // ---------- boot ----------
  // Poll every REFRESH_MS; if Roster rate-limits (429), back off up to 5 minutes
  let delay = REFRESH_MS;
  async function pollLoop() {
    if (!document.hidden) await refresh();
    delay = rateLimited ? Math.min(delay * 2, 5 * 60 * 1000) : REFRESH_MS;
    setTimeout(pollLoop, delay);
  }

  function mount() {
    const area = document.querySelector('.sections-area');
    if (!area) return false;
    if (document.getElementById('wya-ps-card')) return true;
    document.head.append(el('style', { id: 'wya-ps-style', text: css + pilesCss + mapCss }));
    area.prepend(buildCard());
    // Floor heat map sits on top, above the PS board
    area.prepend(buildMapCard());
    // Piles go in the right-hand column, under Available Associates
    (document.querySelector('.staffing-panel') || area).append(buildPilesCard());
    // The roster can rebuild its available panel after websocket updates.
    // Keep our section beside the native list, so native refreshes never erase it.
    const panel = document.querySelector('.staffing-panel');
    if (panel) new MutationObserver(() => {
      const list = document.getElementById('available-associates');
      if (!list) return;
      // Roster's refresh rebuilds its list and drops our cards: put them back
      const cardsMissing = psPool.status !== 'loading' && !list.querySelector('[data-wya-ps-card]') &&
        availablePsCandidates(psPool.people, lastBoard || []).length > 0;
      if (cardsMissing || !document.getElementById('wya-available-ps') ||
          (document.getElementById('available-count') && !document.getElementById('wya-available-ps-count'))) renderAvailablePsAssociates();
    }).observe(panel, { childList: true, subtree: true });
    loadRosterCards();
    refresh(true).then(() => setTimeout(pollLoop, REFRESH_MS));
    pilesLoop(true);
    installMapKeys();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (!rateLimited) refresh();
      if (pilesStale()) refreshPiles();
    });
    return true;
  }

  // The theme goes on first, at document-start, so Roster pages don't flash white while loading
  installTheme();

  const IS_IQ_BOARD = isIqBoardPath(location.pathname);
  function whenReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }
  whenReady(() => {
    // Look again once the page's own styles are in (the already-dark check needs them)
    applyTheme();
    window.addEventListener('load', applyTheme, { once: true });
    // The theme switch: top-right corner of every Roster page, IQ board included
    if (!document.getElementById('wya-theme-fab')) document.body.append(Object.assign(themeButton(), { id: 'wya-theme-fab' }));
    placeThemeFab();
    window.addEventListener('load', placeThemeFab, { once: true });
    window.addEventListener('resize', placeThemeFab);
    if (!IS_IQ_BOARD) return;
    if (!mount()) {
      const obs = new MutationObserver(() => { if (mount()) obs.disconnect(); });
      obs.observe(document.body, { childList: true, subtree: true });
    }
  });
})();
