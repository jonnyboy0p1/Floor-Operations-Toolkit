// ==UserScript==
// @name         FCR Pallet Trail
// @namespace    jroa
// @version      0.3.0
// @description  Match lost inventory back to its paX + original home csX/tsX, with SITE1 receive dates. Builds a local pallet index from FC Research.
// @match        https://qi-itemsearch-na.corp.example.com/*/results*
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==
(function () {
  'use strict';
  if (window.top !== window.self) return; // don't run inside the hidden harvest iframe

  var W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  var PANEL_ID = 'fcr-trail-panel';
  var IDX_KEY = 'fcrtrail-index-v1';
  var KEEP_DAYS = 21; // pallets not seen for this many days are dropped from the index
  var lastSig = '', lastRawSig = '', lastText = '';
  var hidden = false, timer = null, view = 'main';
  var openState = {};
  var harvesting = null;
  var candIds = [];

  // ---------- helpers ----------
  function txt(el) { return ((el && (el.innerText || el.textContent)) || '').replace(/\s+/g, ' ').trim(); }
  function strip(html) { var d = document.createElement('div'); d.innerHTML = String(html == null ? '' : html); return txt(d); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function cleanHead(h) { return h.replace(/\(.*?\)/g, '').trim().toLowerCase(); }
  function arrow(a, b) { return a && b ? a + ' \u2192 ' + b : (b || a || ''); }
  function num(v) { var n = parseInt(String(v || '').replace(/[^\d-]/g, ''), 10); return isNaN(n) ? 0 : n; }
  function isPallet(s) { return /^pa[A-Z0-9]/i.test(s || ''); }
  function isCont(s) { return /^(cs|ts)[A-Z0-9]/i.test(s || ''); }
  function link(id) { return id ? '<a href="' + location.pathname + '?s=' + encodeURIComponent(id) + '">' + esc(id) + '</a>' : ''; }
  function fmtT(t) { if (!t) return ''; var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  function searchType(id) {
    if (isPallet(id)) return 'pallet';
    if (isCont(id)) return 'container';
    if (/^(B0[A-Z0-9]{8}|\d{9}[\dX])$/i.test(id)) return 'asin';
    return 'item';
  }

  function parseDate(s) {
    s = (s || '').trim();
    var m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/); // 25-11-2026, 21:54:20
    if (m) return new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime();
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
    var t = Date.parse(s);
    return isNaN(t) ? 0 : t;
  }

  // ---------- table readers (work on main page OR harvest iframe) ----------
  function getHeads(id, table, doc) {
    var wrap = doc.getElementById(id + '_wrapper');
    var cands = wrap ? wrap.querySelectorAll('table') : [table];
    for (var i = 0; i < cands.length; i++) {
      var hs = Array.prototype.map.call(cands[i].querySelectorAll('thead th'), function (th) { return cleanHead(txt(th)); });
      if (hs.some(function (h) { return h; })) return hs;
    }
    return [];
  }

  function getRows(id, doc, win) {
    var table = doc.getElementById(id);
    if (!table) return [];
    var heads = getHeads(id, table, doc);
    var raw = [];
    var jq = win && win.jQuery;
    try {
      if (jq && jq.fn && jq.fn.dataTable && jq.fn.dataTable.isDataTable(table)) {
        var api = jq(table).DataTable();
        var nodes = api.rows().nodes().toArray();
        var data = api.rows().data().toArray();
        data.forEach(function (d, i) {
          var n = nodes[i];
          if (n) raw.push(Array.prototype.map.call(n.cells, txt));
          else if (Array.isArray(d)) raw.push(d.map(strip));
        });
      }
    } catch (e) { raw = []; }
    if (!raw.length) {
      Array.prototype.forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
        raw.push(Array.prototype.map.call(tr.cells, txt));
      });
    }
    return raw.filter(function (r) { return r.length > 1; }).map(function (r) {
      var o = {};
      heads.forEach(function (h, i) { if (h) o[h] = r[i] || ''; });
      return o;
    });
  }

  function readAll(doc, win) {
    return {
      recv: getRows('table-receive-history', doc, win),
      chist: getRows('table-container-history', doc, win),
      ihist: getRows('table-inventory-history', doc, win),
      inv: getRows('table-inventory', doc, win),
      kids: getRows('table-container-hierarchy', doc, win)
    };
  }

  // ---------- local pallet index (GM storage) ----------
  function loadIdx() {
    var v = GM_getValue(IDX_KEY, null);
    try { v = typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { v = null; }
    if (!v || !v.p || !v.c) v = { p: {}, c: {} };
    return v;
  }
  function saveIdx(x) {
    var cut = Date.now() - KEEP_DAYS * 864e5;
    Object.keys(x.p).forEach(function (k) { if ((x.p[k].seen || 0) < cut) delete x.p[k]; });
    Object.keys(x.c).forEach(function (k) { if ((x.c[k].seen || 0) < cut) delete x.c[k]; });
    GM_setValue(IDX_KEY, JSON.stringify(x));
  }
  function getP(x, id, now) {
    if (!x.p[id]) x.p[id] = { id: id, recv: '', t: 0, ship: '', po: '', asins: {}, kids: {}, loc: '', seen: now };
    x.p[id].seen = now;
    return x.p[id];
  }
  function getC(x, id, now) {
    if (!x.c[id]) x.c[id] = { id: id, pallet: '', how: '', type: '', asin: '', qty: '', loc: '', seen: now };
    x.c[id].seen = now;
    return x.c[id];
  }
  function linkKid(x, pid, kid, how, type, now) {
    var c = getC(x, kid, now);
    if (!c.pallet || c.how === 'inferred' || how !== 'inferred') { c.pallet = pid; c.how = how; }
    if (type) c.type = type;
    getP(x, pid, now).kids[kid] = c.type || '';
  }

  function updateIndex(raw, id) {
    if (!id) return;
    var x = loadIdx(), now = Date.now(), type = searchType(id), touched = false;

    // Receive history -> pallet receive date, shipment, PO, ASIN qty (assigned, not added = safe to re-run)
    var agg = {};
    raw.recv.forEach(function (r) {
      var pid = r['container'];
      if (!isPallet(pid)) return;
      var p = getP(x, pid, now), t = parseDate(r['date']);
      if (t && (!p.t || t < p.t)) { p.t = t; p.recv = r['date']; }
      if (r['shipment']) p.ship = r['shipment'];
      if (r['purchase order']) p.po = r['purchase order'];
      var k = pid + '|' + (r['sku'] || '?');
      agg[k] = (agg[k] || 0) + num(r['quantity']);
      touched = true;
    });
    Object.keys(agg).forEach(function (k) { var s = k.split('|'); x.p[s[0]].asins[s[1]] = agg[k]; });
    var recvPallets = Object.keys(agg).map(function (k) { return k.split('|')[0]; }).filter(function (v, i, a) { return a.indexOf(v) === i; });

    if (type === 'pallet') {
      var p = getP(x, id, now);
      touched = true;
      raw.kids.forEach(function (r) { var kid = r['scannable id']; if (kid) linkKid(x, id, kid, 'hierarchy', r['type'], now); });
      var moves = raw.chist.slice().sort(function (a, b) { return parseDate(b['move date']) - parseDate(a['move date']); });
      if (moves[0] && moves[0]['new container']) p.loc = moves[0]['new container'];
    }

    if (type === 'container') {
      touched = true;
      // earliest pallet in this csX/tsX's container history = original home
      var hist = raw.chist.slice().sort(function (a, b) { return parseDate(a['move date']) - parseDate(b['move date']); });
      var home = '';
      hist.forEach(function (r) { [r['old container'], r['new container']].forEach(function (c) { if (!home && isPallet(c)) home = c; }); });
      if (!home && recvPallets.length === 1) home = recvPallets[0];
      if (home) linkKid(x, home, id, 'history', '', now);
      else getC(x, id, now);
    }

    // Current inventory -> csX/tsX contents + location
    raw.inv.forEach(function (r) {
      var cid = r['container'];
      if (!isCont(cid)) return;
      var c = getC(x, cid, now);
      c.asin = r['asin'] || c.asin; c.qty = r['quantity'] || c.qty; c.loc = r['outer location'] || c.loc;
      if (type === 'asin' && recvPallets.length === 1 && !c.pallet) linkKid(x, recvPallets[0], cid, 'inferred', '', now);
      touched = true;
    });

    if (touched) saveIdx(x);
  }

  // pallet options for the scanned thing, from the index
  function options(id, type, x) {
    var out = [];
    if (type === 'pallet') { if (x.p[id]) out.push(x.p[id]); }
    else if (type === 'container') {
      var c = x.c[id];
      if (c && c.pallet) out.push(x.p[c.pallet] || { id: c.pallet, recv: '', t: 0, asins: {}, kids: {} });
    } else {
      Object.keys(x.p).forEach(function (k) { if (x.p[k].asins && x.p[k].asins[id] !== undefined) out.push(x.p[k]); });
    }
    return out.sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
  }
  function homesFor(p, x, asin) {
    return Object.keys(p.kids || {}).filter(function (k) { return !asin || !x.c[k] || !x.c[k].asin || x.c[k].asin === asin; });
  }

  // ---------- consolidate the current page ----------
  function collect(raw) {
    var cand = {};
    raw.recv.forEach(function (r) {
      var c = r['container'];
      if (!c) return;
      if (!cand[c]) cand[c] = { pallet: c, qty: 0, when: r['date'], t: parseDate(r['date']), ship: r['shipment'], po: r['purchase order'], src: 'Received on' };
      cand[c].qty += num(r['quantity']);
    });
    raw.chist.forEach(function (r) {
      [r['new container'], r['old container']].forEach(function (c) {
        if (isPallet(c) && !cand[c]) cand[c] = { pallet: c, qty: '', when: r['move date'], t: parseDate(r['move date']), ship: '', po: '', src: 'Moved via' };
      });
    });
    var cands = Object.keys(cand).map(function (k) { return cand[k]; }).sort(function (a, b) { return b.t - a.t; });

    var man = {};
    raw.recv.forEach(function (r) { var a = r['sku'] || '?'; if (!man[a]) man[a] = { asin: a, recv: 0, now: 0 }; man[a].recv += num(r['quantity']); });
    raw.inv.forEach(function (r) { var a = r['asin'] || r['fcsku'] || '?'; if (!man[a]) man[a] = { asin: a, recv: 0, now: 0 }; man[a].now += num(r['quantity']); });

    var ev = [], rec = {};
    raw.recv.forEach(function (r) {
      var k = [r['date'], r['receiver'], r['container'], r['sku']].join('|');
      if (!rec[k]) { rec[k] = { src: 'Receive', when: r['date'], who: r['receiver'], what: 'RECEIVED ' + (r['process path'] || ''), where: r['container'], qty: 0 }; ev.push(rec[k]); }
      rec[k].qty += num(r['quantity']);
    });
    raw.chist.forEach(function (r) { ev.push({ src: 'Container', when: r['move date'], who: r['moved by'], what: r['action'], where: arrow(r['old container'], r['new container']), qty: '' }); });
    raw.ihist.forEach(function (r) { ev.push({ src: 'Inventory', when: r['date'], who: r['person'], what: [r['op'], r['tool']].filter(Boolean).join(' / '), where: arrow(r['old bin'], r['new bin']), qty: r['quantity'] }); });
    ev.forEach(function (e) { e.t = parseDate(e.when); });
    ev.sort(function (a, b) { return b.t - a.t; });

    var cur = raw.inv.map(function (r) { return { container: r['container'], loc: r['outer location'], type: r['outer location type'], qty: r['quantity'], asin: r['asin'] }; });
    return { cands: cands, manifest: Object.keys(man).map(function (k) { return man[k]; }), ev: ev, cur: cur, kids: raw.kids.length };
  }

  // ---------- theme ----------
  function isDark() {
    if (/dark/i.test((document.documentElement.className || '') + ' ' + (document.body.className || ''))) return true;
    var el = document.body;
    while (el) {
      var m = (getComputedStyle(el).backgroundColor || '').match(/[\d.]+/g);
      if (m && m.length >= 3 && (m.length < 4 || +m[3] > 0)) return (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]) < 128;
      el = el.parentElement;
    }
    return false;
  }

  function css() {
    if (document.getElementById(PANEL_ID + '-css')) return;
    var P = '#' + PANEL_ID;
    var s = document.createElement('style');
    s.id = PANEL_ID + '-css';
    s.textContent =
      P + '{--bg:#fff;--bg2:#f3f3f3;--fg:#0f1111;--mut:#565959;--bd:#d5d9d9;--hd:#232f3e;--hdfg:#fff;--inbg:#fff;' +
      '--last:#fff3cd;--top:#fff8e1;--acc:#ff9900;--link:#007185;--ok:#067d62;--okbg:#e6f4ef;--bad:#b12704}' +
      P + '.ft-dark{--bg:#25292e;--bg2:#2f343a;--fg:#e6e6e6;--mut:#a9b0b8;--bd:#3d434a;--hd:#1b1f23;--hdfg:#fff;--inbg:#0f1215;' +
      '--last:#3b3221;--top:#332f27;--acc:#ff9900;--link:#6cb6ff;--ok:#3fd09b;--okbg:#1f3a31;--bad:#ff7b72}' +
      P + '{position:fixed;top:70px;right:10px;width:520px;max-height:82vh;overflow:auto;z-index:99999;background:var(--bg)!important;' +
      'border:1px solid var(--bd);border-radius:8px;font:12px/1.35 "Inter",Arial,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.45);opacity:1!important}' +
      P + ' *{color:var(--fg)!important;opacity:1!important;font-family:inherit}' +
      P + ' small{color:var(--mut)!important}' +
      P + ' a{color:var(--link)!important;text-decoration:none}' + P + ' a:hover{text-decoration:underline}' +
      P + ' .ft-hd{background:var(--hd)!important;padding:7px 9px;position:sticky;top:0;z-index:1;border-bottom:1px solid var(--bd)}' +
      P + ' .ft-hd,' + P + ' .ft-hd *{color:var(--hdfg)!important}' +
      P + ' .ft-btns{float:right}' +
      P + ' button{margin-left:4px;cursor:pointer;background:var(--bg2)!important;border:1px solid var(--bd)!important;border-radius:4px;padding:1px 7px;color:var(--fg)!important}' +
      P + ' button:hover{border-color:var(--acc)!important}' +
      P + ' button.ft-pri{border-color:var(--acc)!important;font-weight:bold}' +
      P + ' .ft-go{display:flex;gap:4px;padding:7px 9px;border-bottom:1px solid var(--bd);background:var(--bg)!important}' +
      P + ' .ft-go input,' + P + ' textarea{flex:1;padding:4px 6px;background:var(--inbg)!important;border:1px solid var(--bd);border-radius:4px;color:var(--fg)!important}' +
      P + ' textarea{width:calc(100% - 18px);margin:0 9px;min-height:70px;box-sizing:border-box;font-family:Consolas,monospace}' +
      P + ' .ft-go input::placeholder,' + P + ' textarea::placeholder{color:var(--mut)!important}' +
      P + ' .ft-go input:focus,' + P + ' textarea:focus{outline:none;border-color:var(--acc)}' +
      P + ' .ft-row{margin:6px 9px;display:flex;gap:4px;align-items:center;flex-wrap:wrap}' + P + ' .ft-row button{margin-left:0}' +
      P + ' .ft-ban{margin:8px 9px;padding:9px 10px;border-radius:5px;border-left:5px solid var(--acc);background:var(--last)!important;font-size:13px}' +
      P + ' .ft-ban.ok{border-left-color:var(--ok);background:var(--okbg)!important}' +
      P + ' .ft-ban.none{border-left-color:var(--mut);background:var(--bg2)!important}' +
      P + ' .ft-big{font-size:18px;font-weight:bold;letter-spacing:.5px;margin:3px 0}' +
      P + ' .ft-big a{color:var(--ok)!important}' +
      P + ' .ft-ban:not(.ok) .ft-big,' + P + ' .ft-ban:not(.ok) .ft-big a{color:var(--acc)!important}' +
      P + ' .ft-bad{color:var(--bad)!important;font-weight:bold}' +
      P + ' .ft-okc{color:var(--ok)!important;font-weight:bold}' +
      P + ' .ft-sec{margin:9px 9px 3px;font-weight:bold}' +
      P + ' .ft-prog{margin:6px 9px;padding:5px 8px;border-radius:4px;background:var(--bg2)!important;border-left:4px solid var(--link)}' +
      P + ' details{margin:4px 9px 8px;border:1px solid var(--bd);border-radius:5px}' +
      P + ' summary{cursor:pointer;padding:5px 8px;background:var(--bg2)!important;font-weight:bold;border-radius:5px}' +
      P + ' details table{margin:6px;width:calc(100% - 12px)}' +
      P + ' table{width:calc(100% - 18px);margin:0 9px 9px;border-collapse:collapse;background:var(--bg)!important}' +
      P + ' td,' + P + ' th{border:1px solid var(--bd);padding:3px 5px;vertical-align:top;text-align:left;background:var(--bg)!important}' +
      P + ' th{background:var(--bg2)!important;color:var(--mut)!important;font-weight:bold}' +
      P + ' tr.ft-top td{background:var(--top)!important;font-weight:bold}';
    document.head.appendChild(s);
  }

  // ---------- views ----------
  function optionsTable(opts, x, asin, lines) {
    var h = '<table><tr><th>Pallet (paX)</th><th>Received at SITE1</th><th>Qty</th><th>Original home csX / tsX</th></tr>';
    opts.forEach(function (p, i) {
      var homes = homesFor(p, x, asin);
      var qty = asin ? (p.asins[asin] !== undefined ? p.asins[asin] : '') : Object.keys(p.asins || {}).reduce(function (s, k) { return s + p.asins[k]; }, 0);
      var hl = homes.slice(0, 6).map(function (k) { return link(k) + (x.c[k] && x.c[k].how === 'inferred' ? '<small>*</small>' : ''); }).join(', ') +
        (homes.length > 6 ? ' <small>+' + (homes.length - 6) + ' more</small>' : '');
      h += '<tr' + (i === 0 ? ' class="ft-top"' : '') + '><td>' + link(p.id) + (p.loc ? '<br><small>@ ' + esc(p.loc) + '</small>' : '') + '</td><td>' + esc(fmtT(p.t) || p.recv || '?') +
        (p.ship ? '<br><small>ship ' + esc(p.ship) + '</small>' : '') + '</td><td>' + esc(qty) + '</td><td>' + (hl || '<small>not indexed yet</small>') + '</td></tr>';
      lines.push('OPTION: ' + p.id + ' | rcv ' + (fmtT(p.t) || p.recv) + ' | qty ' + qty + ' | homes ' + homes.join(' '));
    });
    return h + '</table><div class="ft-sec"><small>* = inferred (ASIN was on only one pallet). Others confirmed from hierarchy / container history.</small></div>';
  }

  function mainView(d, id, type, x, lines) {
    var h = '';
    var opts = options(id, type, x);
    candIds = d.cands.map(function (c) { return c.pallet; }).filter(isPallet);

    if (type === 'pallet') {
      var tr = 0, tn = 0, p = x.p[id];
      d.manifest.forEach(function (m) { tr += m.recv; tn += m.now; });
      h += '<div class="ft-ban ' + (d.manifest.length ? '' : 'none') + '">PALLET MANIFEST<div class="ft-big">' + tr + ' received / ' + tn + ' in pallet now</div>' +
        '<small>Received at SITE1: <b>' + esc(p ? (fmtT(p.t) || p.recv || '?') : '?') + '</b> &middot; ' + d.manifest.length + ' ASIN(s) &middot; ' + d.kids + ' child container(s) live</small></div>';
      lines.push('MANIFEST: ' + tr + ' received / ' + tn + ' in pallet now | rcv ' + (p ? fmtT(p.t) : ''));
      if (d.manifest.length) {
        h += '<table><tr><th>ASIN</th><th>Received</th><th>In pallet now</th><th>Diff</th></tr>';
        d.manifest.forEach(function (m) {
          var diff = m.now - m.recv;
          h += '<tr><td>' + link(m.asin) + '</td><td>' + m.recv + '</td><td>' + m.now + '</td><td class="' + (diff < 0 ? 'ft-bad' : 'ft-okc') + '">' + (diff > 0 ? '+' : '') + diff + '</td></tr>';
        });
        h += '</table>';
      }
      var homes = p ? homesFor(p, x, '') : [];
      h += '<div class="ft-sec">Original home csX / tsX (' + homes.length + ')</div><div class="ft-sec" style="font-weight:normal">' +
        (homes.length ? homes.map(function (k) { return link(k) + (x.c[k] && x.c[k].loc ? ' <small>@ ' + esc(x.c[k].loc) + '</small>' : ''); }).join(' &middot; ') :
          '<small>None indexed yet - open this pallet while its cases are still on it, or scan its csX labels.</small>') + '</div>';
      lines.push('HOMES: ' + homes.join(' '));
    } else {
      var n = d.cands.length;
      if (n === 1) {
        var c = d.cands[0];
        h += '<div class="ft-ban ok">BELONGS TO<div class="ft-big">' + link(c.pallet) + '</div><small>' + esc(c.src) + ' ' + esc(c.when) +
          (c.qty !== '' ? ' &middot; qty ' + esc(c.qty) : '') + (c.ship ? ' &middot; shipment ' + esc(c.ship) : '') + '</small></div>';
        lines.push('BELONGS TO: ' + c.pallet + ' | ' + c.when + ' | qty ' + c.qty);
      } else if (n > 1) {
        h += '<div class="ft-ban">' + n + ' CANDIDATE PALLETS<div class="ft-big">' + link(d.cands[0].pallet) + ' <small>(newest)</small></div>' +
          '<small>Received on more than one pallet - see options below. Scan the csX label for an exact match.</small></div>';
      } else if (opts.length) {
        h += '<div class="ft-ban ok">BELONGS TO (from index)<div class="ft-big">' + link(opts[0].id) + '</div><small>Matched from your pallet index</small></div>';
      } else {
        h += '<div class="ft-ban none">NO PALLET LINK FOUND<div class="ft-big">\u2014</div><small>Nothing in Receive / Container History or your index yet.</small></div>';
        lines.push('NO PALLET LINK FOUND');
      }
      var missing = candIds.filter(function (k) { return !x.p[k] || !Object.keys(x.p[k].kids || {}).length; });
      if (candIds.length) {
        h += '<div class="ft-row"><button class="ft-pri" data-a="hc">Index ' + candIds.length + ' pallet(s) + their csX/tsX</button>' +
          '<small>' + (missing.length ? missing.length + ' not fully indexed yet' : 'all indexed') + '</small></div>';
      }
      h += '<div class="ft-sec">Pallet options (' + opts.length + ')</div>' +
        (opts.length ? optionsTable(opts, x, type === 'asin' ? id : '', lines) : '<div class="ft-sec"><small>No indexed pallets yet - hit the Index button above.</small></div>');
    }

    var curOpen = openState.cur !== undefined ? openState.cur : d.cur.length <= 5;
    h += '<details data-k="cur"' + (curOpen ? ' open' : '') + '><summary>Where it is now (' + d.cur.length + ')</summary>';
    if (d.cur.length) {
      h += '<table><tr><th>Container</th><th>Outer loc</th><th>Type</th><th>Qty</th><th>ASIN</th></tr>';
      d.cur.forEach(function (c) {
        h += '<tr><td>' + link(c.container) + '</td><td>' + esc(c.loc) + '</td><td>' + esc(c.type) + '</td><td>' + esc(c.qty) + '</td><td>' + esc(c.asin) + '</td></tr>';
      });
      h += '</table>';
    } else { h += '<div class="ft-sec"><small>No current inventory listed.</small></div>'; }
    h += '</details>';

    h += '<details data-k="ev"' + (openState.ev ? ' open' : '') + '><summary>Touch history (' + d.ev.length + ') <small>- mostly system accounts</small></summary>' +
      '<table><tr><th>When</th><th>Who</th><th>Action</th><th>Where</th><th>Qty</th><th>Src</th></tr>';
    d.ev.forEach(function (e) {
      h += '<tr><td>' + esc(e.when) + '</td><td>' + esc(e.who) + '</td><td>' + esc(e.what) + '</td><td>' + esc(e.where) + '</td><td>' + esc(e.qty) + '</td><td>' + esc(e.src) + '</td></tr>';
    });
    return h + '</table></details>';
  }

  function indexView(x, lines) {
    var ps = Object.keys(x.p).map(function (k) { return x.p[k]; }).sort(function (a, b) { return (b.t || 0) - (a.t || 0); });
    var h = '<div class="ft-ban ok">PALLET INDEX<div class="ft-big">' + ps.length + ' pallets &middot; ' + Object.keys(x.c).length + ' csX/tsX</div>' +
      '<small>Saved in this browser only. Auto-adds every page you open. Drops pallets after ' + KEEP_DAYS + ' days unseen.</small></div>' +
      '<div class="ft-sec">Bulk add - paste paX / csX / tsX / ASIN (any separator)</div>' +
      '<textarea data-k="ta" placeholder="paXO31LYH6X paXABC123...&#10;csX... B0CQ33FCVN"></textarea>' +
      '<div class="ft-row"><button class="ft-pri" data-a="h">Index list</button><button data-a="e">Export CSV</button><button data-a="z">Clear index</button></div>';
    h += '<table><tr><th>Pallet</th><th>Received at SITE1</th><th>Units</th><th>ASINs</th><th>Home csX/tsX</th></tr>';
    ps.slice(0, 100).forEach(function (p) {
      var units = Object.keys(p.asins).reduce(function (s, k) { return s + p.asins[k]; }, 0);
      h += '<tr><td>' + link(p.id) + '</td><td>' + esc(fmtT(p.t) || p.recv) + '</td><td>' + units + '</td><td>' + Object.keys(p.asins).length + '</td><td>' + Object.keys(p.kids).length + '</td></tr>';
    });
    if (ps.length > 100) h += '<tr><td colspan="5"><small>+' + (ps.length - 100) + ' more (Export CSV for all)</small></td></tr>';
    lines.push('INDEX: ' + ps.length + ' pallets');
    return h + '</table>';
  }

  // ---------- harvest (hidden iframe, one ID at a time) ----------
  function harvestList(ids) {
    ids = ids.map(function (s) { return s.trim(); }).filter(function (s, i, a) { return s && a.indexOf(s) === i; });
    if (!ids.length || harvesting) return;
    harvesting = { list: ids, i: 0, msg: '' };
    var fr = document.createElement('iframe');
    fr.style.cssText = 'position:fixed;left:-3000px;top:0;width:1400px;height:900px;visibility:hidden';
    document.body.appendChild(fr);
    var next = function () {
      if (harvesting.i >= harvesting.list.length) {
        fr.remove();
        harvesting.msg = 'Done - indexed ' + harvesting.list.length + ' ID(s).';
        var doneMsg = harvesting.msg; harvesting = null; render(true, doneMsg); return;
      }
      var hid = harvesting.list[harvesting.i];
      harvesting.msg = 'Indexing ' + (harvesting.i + 1) + ' / ' + harvesting.list.length + ': ' + hid + ' ...';
      render(true);
      fr.onload = function () {
        var tries = 0, prev = '', stable = 0;
        var poll = setInterval(function () {
          tries++;
          var raw = null;
          try { raw = readAll(fr.contentDocument, fr.contentWindow); } catch (e) { raw = null; }
          var s = raw ? JSON.stringify(raw) : '';
          var ready = raw && fr.contentDocument.getElementById('table-receive-history');
          stable = (ready && s === prev) ? stable + 1 : 0;
          prev = s;
          if ((stable >= 3 && tries >= 5) || tries >= 25) {
            clearInterval(poll);
            if (raw) { try { updateIndex(raw, hid); } catch (e) {} }
            harvesting.i++;
            setTimeout(next, 400);
          }
        }, 1000);
      };
      fr.src = location.pathname + '?s=' + encodeURIComponent(hid);
    };
    next();
  }

  function exportCsv() {
    var x = loadIdx();
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var rows = [['pallet', 'received_at_site1', 'shipment', 'po', 'pallet_loc', 'home_container', 'link_type', 'container_asin', 'container_qty', 'container_loc']];
    Object.keys(x.p).forEach(function (k) {
      var p = x.p[k], kids = Object.keys(p.kids);
      if (!kids.length) rows.push([p.id, fmtT(p.t) || p.recv, p.ship, p.po, p.loc, '', '', '', '', '']);
      kids.forEach(function (kid) { var c = x.c[kid] || {}; rows.push([p.id, fmtT(p.t) || p.recv, p.ship, p.po, p.loc, kid, c.how, c.asin, c.qty, c.loc]); });
    });
    var blob = new Blob([rows.map(function (r) { return r.map(q).join(','); }).join('\r\n')], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pallet-index-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- render ----------
  function render(force, note) {
    if (hidden) return;
    var id = (new URLSearchParams(location.search).get('s') || '').trim();
    var type = searchType(id);
    var raw = readAll(document, W);
    var rawSig = JSON.stringify(raw);
    if (rawSig !== lastRawSig) { lastRawSig = rawSig; try { updateIndex(raw, id); } catch (e) {} }
    var dark = isDark();
    var sig = rawSig + '|' + dark + '|' + view + '|' + (harvesting ? harvesting.msg : '') + '|' + (note || '');
    if (!force && sig === lastSig) return;
    lastSig = sig;
    css();

    var p = document.getElementById(PANEL_ID), keep = '', keepTa = '';
    if (!p) { p = document.createElement('div'); p.id = PANEL_ID; document.body.appendChild(p); bind(p); }
    else {
      var oi = p.querySelector('.ft-go input'); keep = oi ? oi.value : '';
      var ot = p.querySelector('textarea'); keepTa = ot ? ot.value : '';
      Array.prototype.forEach.call(p.querySelectorAll('details[data-k]'), function (el) { openState[el.getAttribute('data-k')] = el.open; });
    }
    p.classList.toggle('ft-dark', dark);

    var x = loadIdx();
    var lines = ['FCR LOOKUP: ' + id + ' (' + type + ')'];
    var h = '<div class="ft-hd"><b>Pallet Trail</b> &nbsp;' + (view === 'index' ? 'Index' : esc(id) + ' <small>(' + esc(type) + ')</small>') +
      '<span class="ft-btns"><button data-a="r" title="Re-scan">\u21bb</button><button data-a="i">' + (view === 'index' ? 'Back' : 'Index') +
      '</button><button data-a="c">Copy</button><button data-a="x">\u2715</button></span></div>' +
      '<form class="ft-go"><input placeholder="Scan / paste csX, tsX, ASIN, LPN or paX..." /><button type="submit">Go</button></form>';
    if (harvesting) h += '<div class="ft-prog">' + esc(harvesting.msg) + '</div>';
    else if (note) h += '<div class="ft-prog">' + esc(note) + '</div>';

    h += view === 'index' ? indexView(x, lines) : mainView(collect(raw), id, type, x, lines);

    p.innerHTML = h;
    var inp = p.querySelector('.ft-go input'); if (inp && keep) inp.value = keep;
    var ta = p.querySelector('textarea'); if (ta && keepTa) ta.value = keepTa;
    lastText = lines.join('\n');
  }

  function bind(p) {
    p.addEventListener('click', function (e) {
      var a = e.target && e.target.getAttribute && e.target.getAttribute('data-a');
      if (!a) return;
      if (a === 'r') { start(); render(true); }
      else if (a === 'i') { view = view === 'index' ? 'main' : 'index'; render(true); }
      else if (a === 'c') { GM_setClipboard(lastText); e.target.textContent = 'Copied'; }
      else if (a === 'x') { hidden = true; p.style.display = 'none'; }
      else if (a === 'hc') { harvestList(candIds.slice()); }
      else if (a === 'h') { var ta = p.querySelector('textarea'); harvestList((ta ? ta.value : '').split(/[\s,;]+/)); }
      else if (a === 'e') { exportCsv(); }
      else if (a === 'z') { if (confirm('Clear the whole pallet index?')) { GM_setValue(IDX_KEY, JSON.stringify({ p: {}, c: {} })); render(true, 'Index cleared.'); } }
    });
    p.addEventListener('toggle', function (e) {
      var k = e.target && e.target.getAttribute && e.target.getAttribute('data-k');
      if (k) openState[k] = e.target.open;
    }, true);
    p.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = (p.querySelector('.ft-go input').value || '').trim();
      if (v) location.href = location.pathname + '?s=' + encodeURIComponent(v);
    });
  }

  function start() {
    if (timer) clearInterval(timer);
    var n = 0;
    timer = setInterval(function () { render(false); if (++n > 60) clearInterval(timer); }, 1500);
  }

  GM_registerMenuCommand('Pallet Trail: show / re-scan', function () {
    hidden = false;
    var p = document.getElementById(PANEL_ID);
    if (p) p.style.display = '';
    start(); render(true);
  });
  GM_registerMenuCommand('Pallet Trail: open index', function () { hidden = false; view = 'index'; var p = document.getElementById(PANEL_ID); if (p) p.style.display = ''; render(true); });

  var themeObs = new MutationObserver(function () { render(false); });
  [document.documentElement, document.body].forEach(function (el) {
    themeObs.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
  });

  start();
})();
