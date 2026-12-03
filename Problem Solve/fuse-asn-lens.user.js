// ==UserScript==
// @name         FUSE // ASN LENS (Unified Portal)
// @namespace    ff.fuse.asnlens
// @version      1.0.0
// @description  Collapses ASN Search results into one clean card per ASN. Merges version rows, surfaces the fields that matter, kills the horizontal scroll.
// @author       Joña Roa
// @match        https://unified-portal-na.inbound-shipment-signals.planning.example.org/*
// @match        https://unified-portal-*.inbound-shipment-signals.planning.example.org/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  /* ============================================================
     FUSE // ASN LENS
     ------------------------------------------------------------
     Reads the rendered ASN Lookup Results table, merges rows that
     share an ASN ID (v1 + v2 + vN), and renders a Shadow DOM panel
     with the priority fields up top and everything else tucked away.

     No network calls. Pure DOM read. If the table isn't on screen,
     the panel says so instead of guessing.
     ============================================================ */

  const NS = 'ff.asnLens';
  const VERSION = '1.0.0';

  // ---------- field config ----------
  // Matched against header text, case-insensitive, loose contains.
  const PRIORITY = [
    { label: 'PRO',        match: /^pro$/i },
    { label: 'BOL',        match: /^bol$/i },
    { label: 'ARN',        match: /arn in asn/i },
    { label: 'SCAC',       match: /^scac$/i },
    { label: 'Shipper',    match: /shipper code/i },
    { label: 'ISDs',       match: /associated isd/i },
    { label: 'Shipper ASN',match: /shipper asn id/i },
    { label: 'Encrypted',  match: /encrypted asn id/i },
  ];

  const ADDRESS_MATCH = /shipper add|shipper city|shipper state|shipper zip|shipper postal|shipper country/i;
  const ID_MATCH      = /^asn id$/i;
  const VERSION_MATCH = /asn version/i;
  const NUMERIC_MATCH = /qty|quantity|units|cases|cartons|pallets|weight|count/i;
  const DATE_MATCH    = /date|eta|appt|appointment|arrival|ship\b/i;

  // ---------- state ----------
  let lastSignature = '';
  let host = null, shadow = null, root = null;
  let collapsed = false;
  let showAll = false;
  let filterText = '';

  const store = {
    get(k, d) { try { const v = localStorage.getItem(`${NS}.${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(`${NS}.${k}`, JSON.stringify(v)); } catch {} }
  };

  // ============================================================
  // SCRAPE
  // ============================================================

  function normText(el) {
    if (!el) return '';
    return (el.innerText || el.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function findResultsTable() {
    const tables = Array.from(document.querySelectorAll('table'));
    // Prefer a table that has an "ASN ID" header and at least one body row.
    for (const t of tables) {
      const heads = Array.from(t.querySelectorAll('thead th, thead td')).map(normText);
      const bodyRows = t.querySelectorAll('tbody tr');
      if (bodyRows.length && heads.some(h => ID_MATCH.test(h) || /encrypted asn id/i.test(h))) {
        return t;
      }
    }
    // Fallback: biggest table with body rows.
    let best = null, bestCount = 0;
    for (const t of tables) {
      const n = t.querySelectorAll('tbody tr').length;
      if (n > bestCount) { best = t; bestCount = n; }
    }
    return bestCount ? best : null;
  }

  function scrapeTable(table) {
    const headEls = Array.from(table.querySelectorAll('thead th, thead td'));
    const headers = headEls.map((th, i) => {
      const txt = normText(th);
      return txt || `col_${i}`;
    });

    const rows = [];
    table.querySelectorAll('tbody tr').forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('td, th'));
      if (!cells.length) return;
      const obj = {};
      cells.forEach((td, i) => {
        const key = headers[i] || `col_${i}`;
        obj[key] = normText(td);
      });
      // Skip "no data" placeholder rows
      const values = Object.values(obj).filter(Boolean);
      if (!values.length) return;
      if (values.length === 1 && /no data|no results/i.test(values[0])) return;
      rows.push(obj);
    });

    return { headers: headers.filter(h => !/^col_\d+$/.test(h)), rows };
  }

  function keyFor(row) {
    for (const k of Object.keys(row)) {
      if (ID_MATCH.test(k) && row[k]) return row[k];
    }
    for (const k of Object.keys(row)) {
      if (/encrypted asn id/i.test(k) && row[k]) return row[k];
    }
    return JSON.stringify(row).slice(0, 60);
  }

  function versionOf(row) {
    for (const k of Object.keys(row)) {
      if (VERSION_MATCH.test(k)) {
        const n = parseInt(row[k], 10);
        if (!Number.isNaN(n)) return n;
      }
    }
    return 0;
  }

  /**
   * Merge all version rows for one ASN into a single record.
   * Highest version wins for any field it actually populated;
   * blanks get backfilled from lower versions so nothing is lost.
   */
  function mergeRows(rows) {
    const groups = new Map();

    rows.forEach(row => {
      const k = keyFor(row);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(row);
    });

    const records = [];
    groups.forEach((group, k) => {
      group.sort((a, b) => versionOf(a) - versionOf(b));
      const merged = {};
      const conflicts = {};

      group.forEach(row => {
        Object.entries(row).forEach(([field, val]) => {
          if (!val) return;
          if (merged[field] && merged[field] !== val) {
            conflicts[field] = conflicts[field] || [merged[field]];
            if (!conflicts[field].includes(val)) conflicts[field].push(val);
          }
          merged[field] = val; // later (higher) version wins
        });
      });

      records.push({
        key: k,
        versions: group.map(versionOf).filter(v => v > 0),
        rowCount: group.length,
        fields: merged,
        conflicts
      });
    });

    return records;
  }

  function signatureOf(rows) {
    return rows.map(r => Object.values(r).join('|')).join('||');
  }

  // ============================================================
  // FIELD SORTING
  // ============================================================

  function bucketFields(fields) {
    const used = new Set();
    const primary = [];
    const address = [];
    const dates = [];
    const numbers = [];
    const other = [];

    // Priority order first
    PRIORITY.forEach(p => {
      const hit = Object.keys(fields).find(k => p.match.test(k) && !used.has(k));
      if (hit) {
        used.add(hit);
        if (fields[hit]) primary.push({ label: p.label, key: hit, value: fields[hit] });
      }
    });

    Object.entries(fields).forEach(([k, v]) => {
      if (used.has(k)) return;
      if (ID_MATCH.test(k) || VERSION_MATCH.test(k)) { used.add(k); return; } // shown in header
      if (!v) return;
      if (ADDRESS_MATCH.test(k))      { address.push({ label: k, key: k, value: v }); }
      else if (DATE_MATCH.test(k))    { dates.push({ label: k, key: k, value: v }); }
      else if (NUMERIC_MATCH.test(k)) { numbers.push({ label: k, key: k, value: v }); }
      else                            { other.push({ label: k, key: k, value: v }); }
      used.add(k);
    });

    return { primary, address, dates, numbers, other };
  }

  function condensedAddress(addressFields) {
    if (!addressFields.length) return '';
    const order = [/add.*line 1/i, /add.*line 2/i, /city/i, /state/i, /zip|postal/i, /country/i];
    const sorted = [];
    order.forEach(rx => {
      addressFields.forEach(f => { if (rx.test(f.key) && !sorted.includes(f)) sorted.push(f); });
    });
    addressFields.forEach(f => { if (!sorted.includes(f)) sorted.push(f); });
    return sorted.map(f => f.value).join(', ');
  }

  // ============================================================
  // URL CONTEXT
  // ============================================================

  function urlContext() {
    const hash = location.hash || '';
    const q = hash.includes('?') ? hash.split('?')[1] : '';
    const params = new URLSearchParams(q);
    const out = [];
    ['asins', 'asin', 'fcs', 'fc', 'asnIds', 'pro', 'bol', 'pageType'].forEach(p => {
      const v = params.get(p);
      if (v && p !== 'pageType') out.push({ k: p.toUpperCase(), v });
    });
    return out;
  }

  // ============================================================
  // RENDER
  // ============================================================

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }

    .wrap {
      position: fixed;
      z-index: 2147483000;
      width: 420px;
      max-height: 82vh;
      display: flex;
      flex-direction: column;
      font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
      color: #e6edf7;
      background: #07101d;
      border: 1px solid rgba(47,111,234,.35);
      border-radius: 14px;
      box-shadow: 0 18px 48px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.03) inset;
      overflow: hidden;
    }
    .wrap.collapsed { max-height: none; }

    /* --- header --- */
    .bar {
      display: flex; align-items: center; gap: 10px;
      padding: 10px 12px;
      background: linear-gradient(180deg, #0d1b2c, #0a1524);
      border-bottom: 1px solid rgba(255,255,255,.06);
      cursor: grab;
      user-select: none;
    }
    .bar:active { cursor: grabbing; }
    .brand {
      font-size: 11px; font-weight: 700; letter-spacing: .14em;
      text-transform: uppercase; color: #72f0a4;
      white-space: nowrap;
    }
    .brand span { color: #6b829f; }
    .count {
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px; color: #fde68a;
      background: rgba(253,230,138,.08);
      border: 1px solid rgba(253,230,138,.22);
      border-radius: 999px; padding: 2px 8px;
      white-space: nowrap;
    }
    .spacer { flex: 1; }
    .iconbtn {
      background: transparent; border: 1px solid rgba(255,255,255,.1);
      color: #9fb3cc; border-radius: 7px;
      width: 26px; height: 24px; line-height: 1;
      font-size: 12px; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center;
      transition: all .12s ease;
    }
    .iconbtn:hover { color: #e6edf7; border-color: rgba(47,111,234,.5); background: rgba(47,111,234,.12); }
    .iconbtn:focus-visible { outline: 2px solid #2f6fea; outline-offset: 1px; }

    /* --- context chips --- */
    .ctx {
      display: flex; flex-wrap: wrap; gap: 5px;
      padding: 8px 12px 0;
    }
    .chip {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 10px; color: #9fb3cc;
      background: rgba(255,255,255,.04);
      border: 1px solid rgba(255,255,255,.08);
      border-radius: 6px; padding: 2px 7px;
    }
    .chip b { color: #2f6fea; font-weight: 600; }

    /* --- search --- */
    .searchrow { padding: 8px 12px; }
    .search {
      width: 100%;
      background: rgba(255,255,255,.04);
      border: 1px solid rgba(255,255,255,.1);
      border-radius: 8px;
      padding: 7px 10px;
      color: #e6edf7;
      font-size: 12px;
      font-family: inherit;
    }
    .search::placeholder { color: #56698a; }
    .search:focus { outline: none; border-color: rgba(47,111,234,.6); background: rgba(47,111,234,.06); }

    /* --- body --- */
    .body { overflow-y: auto; padding: 4px 12px 12px; }
    .body::-webkit-scrollbar { width: 8px; }
    .body::-webkit-scrollbar-thumb { background: rgba(255,255,255,.12); border-radius: 4px; }

    .card {
      background: #0b1727;
      border: 1px solid rgba(255,255,255,.07);
      border-radius: 11px;
      padding: 11px 12px;
      margin-bottom: 9px;
    }
    .card:hover { border-color: rgba(47,111,234,.28); }

    .cardhead { display: flex; align-items: center; gap: 8px; margin-bottom: 9px; }
    .asnid {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 15px; font-weight: 600; color: #e6edf7;
      cursor: pointer; letter-spacing: .01em;
    }
    .asnid:hover { color: #72f0a4; }
    .vers {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 10px; color: #72f0a4;
      background: rgba(114,240,164,.09);
      border: 1px solid rgba(114,240,164,.22);
      border-radius: 5px; padding: 1px 6px;
    }

    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px 12px; }
    .f { min-width: 0; }
    .f.full { grid-column: 1 / -1; }
    .k {
      font-size: 9px; letter-spacing: .1em; text-transform: uppercase;
      color: #6b829f; margin-bottom: 2px;
    }
    .v {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 12px; color: #e6edf7;
      word-break: break-word; cursor: pointer;
      border-bottom: 1px dashed transparent;
    }
    .v:hover { color: #72f0a4; border-bottom-color: rgba(114,240,164,.3); }
    .v.muted { font-family: Inter, sans-serif; color: #9fb3cc; font-size: 11.5px; }
    .v.warn { color: #fde68a; }

    .more {
      margin-top: 9px; padding-top: 8px;
      border-top: 1px dashed rgba(255,255,255,.08);
    }
    .moretoggle {
      background: none; border: none; padding: 0;
      color: #6b829f; font-size: 10px; letter-spacing: .08em;
      text-transform: uppercase; cursor: pointer; font-family: inherit;
    }
    .moretoggle:hover { color: #2f6fea; }

    .conflict {
      margin-top: 8px; padding: 6px 8px;
      background: rgba(255,143,154,.07);
      border: 1px solid rgba(255,143,154,.2);
      border-radius: 7px;
      font-size: 10.5px; color: #ff8f9a;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
    }

    /* --- states --- */
    .empty {
      padding: 26px 14px; text-align: center;
      color: #6b829f; font-size: 12px; line-height: 1.6;
    }
    .empty b { display: block; color: #9fb3cc; font-size: 13px; margin-bottom: 5px; }

    /* --- footer --- */
    .foot {
      display: flex; gap: 6px; align-items: center;
      padding: 8px 12px;
      border-top: 1px solid rgba(255,255,255,.06);
      background: #0a1524;
    }
    .btn {
      flex: 1;
      background: rgba(47,111,234,.12);
      border: 1px solid rgba(47,111,234,.3);
      color: #cddcf5; border-radius: 8px;
      padding: 6px 8px; font-size: 11px; font-family: inherit;
      cursor: pointer; transition: all .12s ease;
    }
    .btn:hover { background: rgba(47,111,234,.24); color: #fff; }
    .btn:focus-visible { outline: 2px solid #2f6fea; outline-offset: 1px; }

    .toast {
      position: absolute; bottom: 48px; left: 50%; transform: translateX(-50%);
      background: #72f0a4; color: #07101d;
      font-size: 11px; font-weight: 600;
      padding: 5px 12px; border-radius: 999px;
      opacity: 0; pointer-events: none; transition: opacity .18s ease;
      white-space: nowrap;
    }
    .toast.on { opacity: 1; }

    @media (prefers-reduced-motion: reduce) {
      * { transition: none !important; }
    }
  `;

  function mountPanel() {
    if (host && document.body.contains(host)) return;
    host = document.createElement('div');
    host.id = 'fuse-asn-lens-host';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    root = document.createElement('div');
    root.className = 'wrap';
    shadow.appendChild(root);

    const pos = store.get('pos', { top: 90, right: 24 });
    root.style.top = `${pos.top}px`;
    if (pos.left != null) { root.style.left = `${pos.left}px`; }
    else { root.style.right = `${pos.right ?? 24}px`; }

    collapsed = store.get('collapsed', false);
    showAll = store.get('showAll', false);

    enableDrag();
  }

  function enableDrag() {
    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    root.addEventListener('mousedown', e => {
      const bar = e.target.closest('.bar');
      if (!bar || e.target.closest('.iconbtn')) return;
      dragging = true;
      const r = root.getBoundingClientRect();
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
      root.style.left = `${r.left}px`;
      root.style.top = `${r.top}px`;
      root.style.right = 'auto';
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      if (!dragging) return;
      const nx = Math.max(0, Math.min(window.innerWidth - 120, ox + e.clientX - sx));
      const ny = Math.max(0, Math.min(window.innerHeight - 40, oy + e.clientY - sy));
      root.style.left = `${nx}px`;
      root.style.top = `${ny}px`;
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      const r = root.getBoundingClientRect();
      store.set('pos', { top: Math.round(r.top), left: Math.round(r.left) });
    });
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function fieldHTML(f, cls = '') {
    return `<div class="f ${cls}">
      <div class="k">${esc(f.label)}</div>
      <div class="v ${cls.includes('full') ? 'muted' : ''}" data-copy="${esc(f.value)}" title="Click to copy">${esc(f.value)}</div>
    </div>`;
  }

  function cardHTML(rec) {
    const b = bucketFields(rec.fields);
    const addr = condensedAddress(b.address);
    const vers = rec.versions.length ? `v${rec.versions.join(' / v')}` : `${rec.rowCount} row(s)`;

    const primaryHTML = b.primary.length
      ? `<div class="grid">${b.primary.map(f => fieldHTML(f)).join('')}</div>`
      : `<div class="k">No priority fields populated</div>`;

    const extras = [...b.dates, ...b.numbers, ...b.other];
    const extrasHTML = (showAll && extras.length)
      ? `<div class="more"><div class="grid">${extras.map(f => fieldHTML(f)).join('')}</div></div>`
      : (extras.length ? `<div class="more"><button class="moretoggle" data-showall="1">+ ${extras.length} more fields</button></div>` : '');

    const addrHTML = addr
      ? `<div class="more"><div class="grid">${fieldHTML({ label: 'Ship From', value: addr }, 'full')}</div></div>`
      : '';

    const conflictKeys = Object.keys(rec.conflicts);
    const conflictHTML = conflictKeys.length
      ? `<div class="conflict">⚠ changed across versions: ${conflictKeys.map(k => esc(k)).join(', ')}</div>`
      : '';

    return `<div class="card" data-key="${esc(rec.key)}">
      <div class="cardhead">
        <div class="asnid" data-copy="${esc(rec.key)}" title="Click to copy ASN ID">${esc(rec.key)}</div>
        <div class="vers">${esc(vers)}</div>
      </div>
      ${primaryHTML}
      ${addrHTML}
      ${extrasHTML}
      ${conflictHTML}
    </div>`;
  }

  function render(records, meta) {
    mountPanel();
    root.classList.toggle('collapsed', collapsed);

    const ctx = urlContext();
    const ctxHTML = ctx.length
      ? `<div class="ctx">${ctx.map(c => `<div class="chip"><b>${esc(c.k)}</b> ${esc(c.v)}</div>`).join('')}</div>`
      : '';

    const q = filterText.trim().toLowerCase();
    const visible = q
      ? records.filter(r => JSON.stringify(r.fields).toLowerCase().includes(q))
      : records;

    let bodyHTML;
    if (!meta.tableFound) {
      bodyHTML = `<div class="empty"><b>No results table on this page</b>Run an ASN search and the lens fills in automatically.</div>`;
    } else if (!records.length) {
      bodyHTML = `<div class="empty"><b>Search returned 0 rows</b>Check the ASIN, FC, or date range and try again.</div>`;
    } else if (!visible.length) {
      bodyHTML = `<div class="empty"><b>Nothing matches "${esc(filterText)}"</b>Clear the filter to see all ${records.length} ASNs.</div>`;
    } else {
      bodyHTML = visible.map(cardHTML).join('');
    }

    root.innerHTML = `
      <div class="bar">
        <div class="brand">FUSE <span>//</span> ASN LENS</div>
        <div class="count">${records.length} ASN${records.length === 1 ? '' : 's'} · ${meta.rawRows} rows</div>
        <div class="spacer"></div>
        <button class="iconbtn" data-act="refresh" title="Re-read the table">⟳</button>
        <button class="iconbtn" data-act="collapse" title="Collapse / expand">${collapsed ? '▸' : '▾'}</button>
      </div>
      ${collapsed ? '' : `
        ${ctxHTML}
        ${meta.tableFound && records.length ? `<div class="searchrow"><input class="search" type="text" placeholder="Filter by PRO, BOL, ARN, anything…" value="${esc(filterText)}"></div>` : ''}
        <div class="body">${bodyHTML}</div>
        <div class="foot">
          <button class="btn" data-act="toggleall">${showAll ? 'Hide extra fields' : 'Show all fields'}</button>
          <button class="btn" data-act="copytsv">Copy as TSV</button>
          <button class="btn" data-act="copyjson">Copy as JSON</button>
        </div>
        <div class="toast"></div>
      `}
    `;

    wireEvents(records);
  }

  function toast(msg) {
    const t = root.querySelector('.toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('on'), 1300);
  }

  function copy(text, label) {
    navigator.clipboard.writeText(text).then(
      () => toast(label || 'Copied'),
      () => toast('Copy blocked by browser')
    );
  }

  function wireEvents(records) {
    root.querySelectorAll('[data-act]').forEach(el => {
      el.addEventListener('click', () => {
        const act = el.dataset.act;
        if (act === 'refresh')  { lastSignature = ''; scan(true); }
        if (act === 'collapse') { collapsed = !collapsed; store.set('collapsed', collapsed); scan(true); }
        if (act === 'toggleall'){ showAll = !showAll; store.set('showAll', showAll); scan(true); }
        if (act === 'copytsv')  { copy(toTSV(records), 'TSV copied'); }
        if (act === 'copyjson') { copy(JSON.stringify(records.map(r => r.fields), null, 2), 'JSON copied'); }
      });
    });

    root.querySelectorAll('[data-showall]').forEach(el => {
      el.addEventListener('click', () => { showAll = true; store.set('showAll', true); scan(true); });
    });

    root.querySelectorAll('[data-copy]').forEach(el => {
      el.addEventListener('click', () => copy(el.dataset.copy, 'Copied'));
    });

    const search = root.querySelector('.search');
    if (search) {
      search.addEventListener('input', e => {
        filterText = e.target.value;
        clearTimeout(search._timer);
        search._timer = setTimeout(() => {
          scan(true);
          const s = root.querySelector('.search');
          if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
        }, 180);
      });
    }
  }

  function toTSV(records) {
    if (!records.length) return '';
    const keys = [];
    records.forEach(r => Object.keys(r.fields).forEach(k => { if (!keys.includes(k)) keys.push(k); }));
    const lines = [keys.join('\t')];
    records.forEach(r => lines.push(keys.map(k => (r.fields[k] || '').replace(/\t/g, ' ')).join('\t')));
    return lines.join('\n');
  }

  // ============================================================
  // SCAN LOOP
  // ============================================================

  function scan(force) {
    const table = findResultsTable();
    if (!table) {
      if (force || lastSignature !== 'NOTABLE') {
        lastSignature = 'NOTABLE';
        render([], { tableFound: false, rawRows: 0 });
      }
      return;
    }

    const { rows } = scrapeTable(table);
    const sig = signatureOf(rows);
    if (!force && sig === lastSignature) return;
    lastSignature = sig;

    const records = mergeRows(rows);
    records.sort((a, b) => String(a.key).localeCompare(String(b.key)));
    render(records, { tableFound: true, rawRows: rows.length });
  }

  // debounce so Angular re-renders don't melt the CPU
  let scanTimer = null;
  function queueScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => scan(false), 400);
  }

  const observer = new MutationObserver(queueScan);
  observer.observe(document.body, { childList: true, subtree: true });

  window.addEventListener('hashchange', () => { lastSignature = ''; queueScan(); });

  // Alt+Shift+A toggles the panel
  window.addEventListener('keydown', e => {
    if (e.altKey && e.shiftKey && e.code === 'KeyA') {
      e.preventDefault();
      collapsed = !collapsed;
      store.set('collapsed', collapsed);
      scan(true);
    }
  });

  console.log(`[FUSE // ASN LENS] v${VERSION} armed. Alt+Shift+A to toggle.`);
  setTimeout(() => scan(true), 900);
})();
