// ==UserScript==
// @name         FUSE // TRANSSHIP KNIFE
// @namespace    fuse.site1
// @version      0.00.12
// @description  Pull small ARCs off a pallet by bumping every box of that destination to the front of PreSort. The rest stays FIFO. Ships in shadow mode: it previews the order and logs every scan, and never touches the queue.
// @match        https://qa-tool-iad.iad.proxy.example.com/*
// @match        https://tx-b-hierarchy-iad.iad.proxy.example.com/*
// @run-at       document-idle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// ==/UserScript==

/*
 * FUSE // TRANSSHIP KNIFE alpha v0.00.12
 * Every change to this file bumps the patch. Parts roll at the caps: patch 5,
 * minor 10, major 1, so 1.10.5 is the ceiling. Past a cap, that part resets
 * to 0 and carries one up (0.1.5 -> 0.2.0, 0.10.5 -> 1.0.0); past 1.10.5 the
 * whole version resets to 0.0.0. Keep @version and VERSION in step.
 * ----------------------------
 * WHY GM_* AND NOT localStorage
 *   localStorage is origin-scoped, so qa-tool and tx-b-hierarchy each got their
 *   own private copy and the two panels never agreed. Tampermonkey storage is
 *   per-SCRIPT, so both origins share one bucket, and GM_addValueChangeListener
 *   pushes updates between tabs live.
 *
 * WHY unsafeWindow
 *   Declaring @grant puts this script in TM's sandbox, where `window.aft` no
 *   longer resolves to the page's aft. Every page-object access goes through W.
 *
 * THE HOOK (read path — unchanged, still read-only)
 *   aft.jsAjax.prototype.ajaxSuccess / ajaxError is the single funnel for every
 *   response on both tools. Capture first (their callbacks delete session state
 *   on the way out), then hand off untouched. We never call .done() on a
 *   builder — aft.jsAjax.done() throws if a callback is already registered.
 *
 * THE JOB
 *   A pallet is mixed ARCs in FIFO order. The small ones — about 8 boxes or
 *   fewer — are stragglers still going out, just not worth walking the whole
 *   line to reach. Bump moves every box of that ARC to the front as one block.
 *   Scan those off, and the rest of the pallet continues in its old order.
 *   ARCs come from the PreSort queue when each box has a destination, or from
 *   a TransshipQA scan. Marking on Transship is a handoff. The reorder only
 *   happens on the PreSort page, where the queue actually lives.
 *
 * THE OVERRIDE (write path — a bump is the opt-in)
 *   session.childContainers and session.containerDetails are plain client-side
 *   arrays. ScanCaseLabel/ScanLabelForVirtualCase shift() from the front, then
 *   POST containerId and containerDetail EXPLICITLY — the server never sees
 *   queue position. So permuting the arrays chooses which child binds next.
 *   A bump moves a whole ARC, not one box, and both arrays move together.
 *
 *   The failure mode that matters is the two arrays drifting apart, which would
 *   bind a container to another container's detail, silently. Guards:
 *     1. length parity checked before any mutation; mismatch refuses outright
 *     2. no reorder while eventDelegator.isInputDisabled (a scan is in flight)
 *     3. both arrays permuted with the same splice, or neither
 *     4. SHADOW (below) is on by default, and while it is nothing writes to
 *        the session at all; the panel turns gold only after a live reorder
 *   Parity does not catch a one-sided permutation, and none of this proves the
 *   claim above that the head is what binds. That is what shadow mode is for.
 *
 * SHADOW MODE (SHADOW = true)
 *   Bump and Smallest first compute the order and show it as a preview; the
 *   queue is never touched. Every scanCaseLabel / updateVirtualContainer is
 *   tapped at the transport (XHR and fetch, read-only pass-through) and logged
 *   with four readings, side by side:
 *     PREDICTED  head of the queue when Enter was pressed, before the page acts
 *     SENT       the containerId and containerDetail actually in the request
 *     SERVER     status and whole response body, and whether it echoes the id
 *     QA RESCAN  what TransshipQA reports when the applied label is scanned
 *   Bodies are kept whole except credential-shaped keys; headers are never
 *   captured. The log is shared across tabs and both tools, and exports as
 *   JSON. Leave SHADOW on until every label binds to the predicted head with
 *   its own detail and QA confirms the ARC, across several pallets.
 */

(function () {
  'use strict';

  // Page objects live outside the sandbox once @grant is declared.
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // ---------------------------------------------------------------- constants
  const K_MAIN = 'ff.knife.main.v4';
  const K_PRESORT = 'ff.knife.presort.v4';
  const K_UI = 'ff.knife.ui.v4';
  const K_WIDE = 'ff.knife.wide.v1'; // full view or small panel, remembered across reloads
  const K_SHADOW = 'ff.knife.shadow.v1'; // scan log, written by PreSort tabs
  const K_QA_SEEN = 'ff.knife.qaseen.v1'; // latest QA scan per label, written by TransshipQA tabs
  const MERGE_MS = 15000;
  const HOST = location.hostname;
  // These two tools only. Anywhere else, do nothing.
  if (HOST !== 'qa-tool-iad.iad.proxy.example.com' && HOST !== 'tx-b-hierarchy-iad.iad.proxy.example.com') return;
  const IS_QA = HOST === 'qa-tool-iad.iad.proxy.example.com';
  const IS_MOVE = false;
  const IS_PRESORT = HOST === 'tx-b-hierarchy-iad.iad.proxy.example.com';
  const APP_LABEL = IS_QA ? 'QA' : IS_MOVE ? 'MOVE' : 'PRESORT';

  const T = {
    ground: '#0d1b2a',
    raised: '#152a3f',
    line: '#23405c',
    teal: '#2ec4b6',
    gold: '#ffb703',
    red: '#e5383b',
    text: '#e8f1f8',
    mute: '#8fa8bd',
  };

  // ------------------------------------------------------------------- helpers
  const now = () => Date.now();
  const uid = () => Math.random().toString(36).slice(2, 10);
  const num = (v) => Number(v) || 0;
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

  function safe(fn, label) {
    try {
      return fn();
    } catch (e) {
      console.warn('[FUSE KNIFE] ' + (label || '') + ':', e);
    }
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  const STRAGGLER_MAX = 8; // small ARC: this many boxes or fewer
  const AUTO_PLAN_MAX_AGE = 30000;

  // The queue is read-only while this is true, and every scan is logged
  // against what was predicted. Flip it only after the shadow log proves the
  // binding. It is a constant on purpose: no button on the floor can flip it.
  const SHADOW = true;
  const SHADOW_MAX = 150; // log entries kept, across all PreSort tabs
  const SHADOW_SAMPLE = 20; // QA-confirmed rescans before the log counts as evidence
  const QA_SEEN_MAX = 400;
  const BODY_CAP = 64000; // chars per stored response body; a scan response is far smaller
  const SENT_KEYS = ['containerId', 'childContainerId', 'virtualContainerId', 'containerScannableId'];
  const VERSION = '0.00.12'; // same as @version
  const STAGE = 'alpha';
  const TYPES = [['pa', 'pallet'], ['cs', 'case'], ['ts', 'tote']];
  const TYPE_NAME = { pa: 'pallet', cs: 'case', ts: 'tote' };

  function typeOf(label) {
    const m = /^(pa|cs|ts)/i.exec(String(label || ''));
    return m ? m[1].toLowerCase() : null;
  }

  const isFreeChoice = (d) => String(d || '').indexOf('VIRUTAL') > -1;

  // containerDetail's exact shape is not documented anywhere we have seen, so
  // probe the plausible keys and return null rather than guess. null means
  // "cannot verify", and every caller must fail closed on that.
  const DEST_KEYS = ['destination', 'destinationWarehouseId', 'destinationWarehouse', 'destWarehouseId', 'destWarehouse', 'warehouseId', 'arc', 'destinationId'];

  function destOn(obj) {
    if (!obj || typeof obj !== 'object') return null;
    for (let i = 0; i < DEST_KEYS.length; i++) {
      const v = obj[DEST_KEYS[i]];
      if (v != null && typeof v !== 'object') {
        const s = String(v).trim();
        if (s && s.length <= 12) return s;
      }
    }
    return null;
  }

  // Fail closed: no destination means the box cannot be bumped.
  function detailDest(d) {
    if (!d || typeof d !== 'object') return null;
    const top = destOn(d);
    if (top) return top;
    const nested = ['containerDetail', 'detail', 'container'];
    for (let i = 0; i < nested.length; i++) {
      const inner = destOn(d[nested[i]]);
      if (inner) return inner;
    }
    return null;
  }

  function labelId(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    if (typeof v !== 'object') return null;
    const keys = ['scannableId', 'containerScannableId', 'containerId', 'barcode', 'physicalScannableId'];
    for (let i = 0; i < keys.length; i++) {
      if (v[keys[i]]) return String(v[keys[i]]);
    }
    return null;
  }

  function queueFingerprint(children, details) {
    return JSON.stringify((children || []).map((id, i) => [id, details && details[i] || null]));
  }

  function rankDestinations(groups, maxBoxes) {
    return (groups || []).filter(function (g) {
      return g && g.dest && num(g.boxes) > 0 && num(g.boxes) <= (maxBoxes == null ? STRAGGLER_MAX : maxBoxes);
    }).slice().sort(function (a, b) {
      return num(a.boxes) - num(b.boxes) || String(a.dest).localeCompare(String(b.dest));
    });
  }

  // What the NEXT label will actually bind to, read live off the session.
  function nextChild() {
    const q = liveQueue();
    if (!q || !q.children.length) return null;
    const detail = q.details ? q.details[0] : null;
    return { id: q.children[0], detail: detail, dest: detailDest(detail) };
  }

  // PreSort is a state machine and aft.activeStep is live, so the pilot reads
  // where you actually are instead of assuming. This matters: at ScanContainer,
  // a csX scan is swallowed by handleScan and POSTed to /validateContainer as a
  // PARENT container. Telling you to "scan a csX" there is telling you to do
  // the wrong thing.
  function stepId() {
    return safe(function () {
      return W.aft && W.aft.activeStep ? W.aft.activeStep.id : null;
    }, 'stepId') || null;
  }

  const inBreakdown = (s) => s === 'ScanLabelForVirtualCase' || s === 'ScanCaseLabel';

  // stage 1 get a container in, 2 authorise the breakdown, 3 apply labels
  function stageOf(s) {
    if (s === 'ScanContainer' || s === 'PreSortDecision' || !s) return 1;
    if (s === 'PalletConfirmation') return 2;
    if (inBreakdown(s)) return 3;
    if (s === 'ConfirmationEnd') return 4;
    return 1;
  }

  // ------------------------------------------------------- cross-origin store
  const store = {
    get(key, fallback) {
      let v;
      safe(function () {
        const raw = typeof GM_getValue === 'function' ? GM_getValue(key, null) : localStorage.getItem(key);
        if (raw) v = typeof raw === 'string' ? JSON.parse(raw) : raw;
      }, 'store.get');
      return v == null ? fallback : v;
    },
    set(key, val) {
      safe(function () {
        const raw = JSON.stringify(val);
        if (typeof GM_setValue === 'function') GM_setValue(key, raw);
        else localStorage.setItem(key, raw);
      }, 'store.set');
    },
    watch(key, fn) {
      safe(function () {
        if (typeof GM_addValueChangeListener === 'function') {
          GM_addValueChangeListener(key, function (k, oldV, newV, remote) {
            if (remote) fn();
          });
        }
      }, 'store.watch');
    },
  };

  function loadMain() {
    const s = store.get(K_MAIN, null);
    if (!s || !Array.isArray(s.scans)) return { startedAt: now(), scans: [], plans: {}, queue: [], active: null, hist: {}, orphans: [], pulls: [] };
    if (!s.hist) s.hist = {};
    if (!s.plans) s.plans = {};
    if (!Array.isArray(s.queue)) s.queue = [];
    if (!Array.isArray(s.pulls)) s.pulls = [];
    if (s.active === undefined) s.active = null;
    return s;
  }

  let S = loadMain();
  let presort = null; // live page state on the PreSort side
  let remote = store.get(K_PRESORT, null); // what the other tab reports
  let override = false; // gold border once a bump has reordered this pallet
  let notice = null;
  let hint = null;
  let orderSnap = null; // FIFO order before the first bump, so it can be put back
  let autoPlan = null;
  let shadowPlan = null; // SHADOW: the ARCs a bump would front, re-derived from the live queue, never applied
  let shadowLog = [];
  let shadowCleared = 0;
  let shadowOpen = null;
  let shadowFilter = 'all'; // full view log filter: all, problems, pending
  let shadowPane = 'request'; // full view raw JSON tab: request, response, all
  const scrollMem = {}; // scrollTop per [data-scroll] key, so a re-render does not jump
  let qaSeen = {};
  let settled = null; // last idle view of the queue, taken between scans
  let enterSnap = null; // view of the queue at the Enter key, before the page acts on it
  let lastSendTs = 0;
  let inflight = 0;
  const TAB_ID = uid();

  const saveMain = () => store.set(K_MAIN, S);

  function publishPresort() {
    if (!IS_PRESORT || !presort) return;
    store.set(K_PRESORT, {
      ts: now(),
      container: presort.scanned,
      decision: presort.decision,
      step: stepId(),
      total: presort.total,
      remaining: presort.remaining,
      next: (presort.children || [])[0],
      types: presort.typeCounts || {},
      arcs: liveArcBrief(),
    });
  }

  // Time. Both tools render needToShipByDate with getUTC*, so an operator reads
  // a UTC clock as local and loses five hours. Local leads; UTC is the echo.
  function fmtLocal(ms) {
    if (!ms || ms <= 0) return 'unknown';
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function fmtUTC(ms) {
    if (!ms || ms <= 0) return 'unknown';
    const d = new Date(ms);
    const mo = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()];
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return mo + ' ' + d.getUTCDate() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + 'Z';
  }

  // Lateness ranked against the batch, not the wall clock. On a transship floor
  // everything reads late; what matters is which is late relative to the rest.
  function clock(ms, worst) {
    if (!ms || ms <= 0) return { label: '\u2014', state: 'none' };
    const diff = ms - now();
    const abs = Math.abs(diff);
    const h = Math.floor(abs / 3600000);
    const m = Math.floor((abs % 3600000) / 60000);
    const span = h > 0 ? h + 'h' : m + 'm';
    if (diff >= 0) return { label: 'in ' + span, state: diff < 7200000 ? 'soon' : 'ok' };
    return { label: span + ' past', state: worst && ms <= worst ? 'late' : 'soon' };
  }

  // ------------------------------------------------------------------ capture
  function recFor(container) {
    for (let i = S.scans.length - 1; i >= 0; i--) {
      const r = S.scans[i];
      if (r.container === container && now() - r.ts < MERGE_MS) return r;
    }
    return null;
  }

  function captureOneStep(req, res) {
    const container = (req && req.scannableId) || '(unknown)';
    let rec = recFor(container);
    if (!rec) {
      rec = { id: uid(), ts: now(), container: container };
      S.scans.push(rec);
    }
    rec.units = num(res.numberOfUnits);
    rec.status = res.confirmedStatus;
    rec.destinations = arr(res.confirmedDestinationSet);
    rec.bindings = arr(res.confirmedBindingSummaryList).map((b) => ({
      destination: b && b.destination,
      shipMethod: b && b.shipMethod,
      by: b && b.needToShipByDate,
      qty: num(b && b.quantity),
      fcsku: b && b.fcsku, // the tool prints this under an "ASIN:" label
    }));
    // hasProcessingBindings gates a SECOND C press, and handleEnter maps to C —
    // so a scanner that appends Enter can skip past these without showing them.
    rec.hasProcessing = !!res.hasProcessingBindings;
    if (res.processingDestinationSet) {
      rec.processing = {
        destinations: arr(res.processingDestinationSet),
        count: arr(res.processingBindingSummaryList).length,
      };
    }
    verifyContainer(container, rec.units, rec.destinations);
    recordQaSeen(container, rec.units, rec.destinations, rec.status);
    saveMain();
    render();
  }

  // A TransshipQA scan is the only thing here that reports what a container
  // ACTUALLY holds. A 200 from /updateVirtualContainer means the call was
  // accepted, not that product moved — so applied labels stay unverified until
  // the container is scanned back through QA.
  function verifyContainer(id, units, dests) {
    if (!id) return;
    S.hist = S.hist || {};
    const h = S.hist[id] || [];
    const last = h[h.length - 1];
    if (!last || last.units !== units) h.push({ ts: now(), units: units, dests: dests || [] });
    S.hist[id] = h.slice(-6);

    (S.queue || []).forEach(function (it) {
      (it.applied || []).forEach(function (a) {
        if (a.label !== id) return;
        a.verified = {
          ts: now(),
          units: units,
          dests: dests || [],
          empty: !units,
          wrongDest: !!(dests && dests.length && it.dest && dests.indexOf(it.dest) === -1),
        };
      });
    });
  }

  // Unit delta for a container across QA scans — the direct way to see whether
  // a parent pallet actually shed what you cut off it.
  function delta(id) {
    const h = (S.hist || {})[id] || [];
    if (h.length < 2) return null;
    return { from: h[0].units, to: h[h.length - 1].units, change: h[h.length - 1].units - h[0].units };
  }

  function capturePreSort(url, req, res) {
    if (!presort) presort = { log: [], typeCounts: {} };

    if (url.indexOf('/validateContainer') > -1) {
      presort = { log: [], typeCounts: {}, scanned: req && req.scannableId, startedAt: now() };
      orderSnap = null;
      shadowPlan = null;
      override = false;
    } else if (url.indexOf('/preSortDecision') > -1) {
      presort.decision = res.preSortDecision;
      presort.parent = res.parentContainer;
      presort.total = num(res.numberOfChildContainers);
      presort.remaining = presort.total;
      presort.message = res.message;
      presort.children = arr(res.childContainerIds).slice();
      presort.details = arr(res.containerDetails).slice();
      if (!presort.scanned) presort.scanned = labelId(res.parentContainer);
    } else if (url.indexOf('/scanCaseLabel') > -1 || url.indexOf('/updateVirtualContainer') > -1) {
      const label = (req && (req.caseScannableId || req.newScannableId)) || '?';
      const ty = typeOf(label);
      const detail = req && req.containerDetail;
      presort.lastDetail = detail;
      presort.log.push({ ts: now(), label: label, type: ty, dest: detailDest(detail), detail: detail });
      if (ty) presort.typeCounts[ty] = (presort.typeCounts[ty] || 0) + 1;
      claimScan(label, ty, detail);
    }
    const live = liveQueue();
    if (live) presort.remaining = live.remaining;
    publishPresort();
    render();
  }

  // Recon buffer: still records raw endpoint shapes for anything unmapped.
  const recon = { calls: [], scripts: [] };

  // Move App live state. This tool has no work queue at all — its whole session
  // is source, destination and a case count, resolved in one POST. So there is
  // nothing to reorder here, and the override does not apply.
  let move = { source: null, cases: null, dest: null, log: [] };

  function captureMove(url, req, res) {
    if (url.indexOf('/api/get-container') > -1) {
      if (res && res.success === true) {
        move.source = req && req.scannableId;
        move.cases = num(res.numberOfCases);
        move.dest = null;
      }
    } else if (url.indexOf('/api/get-or-create-empty-pallet') > -1) {
      if (res && res.success === true) move.dest = req && req.scannableId;
    } else if (url.indexOf('/api/move-containers-on-pallet') > -1 || url.indexOf('/api/move-container') > -1) {
      if (res && res.success === true) {
        const qty = num(req && req.numberToMove) || 1;
        move.log.push({
          ts: now(),
          source: (req && req.sourceScannableId) || move.source,
          dest: (req && req.destinationScannableId) || move.dest,
          qty: qty,
        });
        claimMove(qty);
        move.source = null;
        move.cases = null;
        move.dest = null;
      }
    }
    render();
  }

  function captureRecon(url, req, res, failed) {
    const path = String(url).split('?')[0];
    let e = recon.calls.filter((c) => c.path === path)[0];
    if (!e) {
      e = { path: path, n: 0, fails: 0 };
      recon.calls.push(e);
    }
    e.n++;
    if (failed) e.fails++;
    e.ts = now();
    e.req = req;
    if (!failed) e.res = res;
    e.reqKeys = req && typeof req === 'object' ? Object.keys(req) : [];
    e.resKeys = res && typeof res === 'object' ? Object.keys(res) : [];
    render();
  }

  function captureFail(url, req) {
    if (IS_MOVE) {
      captureRecon(url, req, null, true);
      return;
    }
    if (!presort) return;
    if (url.indexOf('/scanCaseLabel') > -1 || url.indexOf('/updateVirtualContainer') > -1) {
      const label = (req && (req.caseScannableId || req.newScannableId)) || '?';
      presort.log.push({ ts: now(), label: label, type: typeOf(label), failed: true });
      presort.reordered = true; // their fail handler pushes to the BACK of the queue
      render();
    }
  }

  function liveQueue() {
    const s = W.aft && W.aft.registry && W.aft.registry.session;
    if (!s || !Array.isArray(s.childContainers)) return null;
    return {
      remaining: num(s.numChildContainers),
      children: s.childContainers,
      details: Array.isArray(s.containerDetails) ? s.containerDetails : null,
      decision: s.decisionMade,
    };
  }

  // ----------------------------------------------------------- FIFO override
  // Permute both parallel arrays with one splice each, or refuse entirely.
  function moveChild(from, to) {
    if (SHADOW) return 'Shadow mode: the queue is read-only.';
    const s = W.aft && W.aft.registry && W.aft.registry.session;
    if (!s || !Array.isArray(s.childContainers)) return 'No live queue.';

    const del = W.aft.registry.eventDelegator;
    if (del && del.isInputDisabled) return 'A scan is in flight. Wait for it to land.';

    const c = s.childContainers;
    const d = Array.isArray(s.containerDetails) ? s.containerDetails : null;
    if (d && d.length !== c.length) {
      return 'Queue and details are out of sync (' + c.length + ' vs ' + d.length + '). Refusing to move.';
    }
    if (from < 0 || from >= c.length) return 'Index out of range.';

    to = Math.max(0, Math.min(to, c.length - 1));
    if (to === from) return null;

    const cc = c.splice(from, 1)[0];
    c.splice(to, 0, cc);
    if (d) {
      const dd = d.splice(from, 1)[0];
      d.splice(to, 0, dd);
    }
    presort && (presort.overridden = true);
    return null;
  }

  // The order a bump would produce, computed from c and d without touching
  // them. Every box of these ARCs to the front, in the order given; boxes of
  // one ARC keep their relative order; everything else stays FIFO behind.
  function planFront(destList, c, d) {
    const dests = [];
    (destList || []).forEach(function (x) {
      if (x && dests.indexOf(x) === -1) dests.push(x);
    });
    if (!dests.length) return { error: 'No ARC selected.' };
    if (!d) return { error: 'These boxes have no destination on them, so nothing can be bumped.' };
    if (d.length !== c.length) {
      return { error: 'Queue and details do not match (' + c.length + ' vs ' + d.length + '). Nothing was moved.' };
    }

    const rank = {};
    dests.forEach(function (dest, i) { rank[dest] = i; });
    const buckets = dests.map(function () { return { c: [], d: [] }; });
    const restC = [];
    const restD = [];
    let known = 0;
    for (let i = 0; i < c.length; i++) {
      const dest = detailDest(d[i]);
      if (dest) known++;
      if (dest && rank[dest] != null) {
        buckets[rank[dest]].c.push(c[i]);
        buckets[rank[dest]].d.push(d[i]);
      } else {
        restC.push(c[i]);
        restD.push(d[i]);
      }
    }
    if (!known) return { error: 'No box in this queue has an ARC on it. Scan the pallet in TransshipQA to see the destinations. Bumping stays locked.' };

    const frontC = [];
    const frontD = [];
    buckets.forEach(function (b) {
      b.c.forEach(function (x) { frontC.push(x); });
      b.d.forEach(function (x) { frontD.push(x); });
    });
    if (!frontC.length) return { error: 'None of the boxes in this queue are ' + dests.join(', ') + '.' };

    let already = true;
    for (let i = 0; already && i < frontC.length; i++) {
      if (c[i] !== frontC[i]) already = false;
    }
    return { dests: dests, n: frontC.length, already: already, children: frontC.concat(restC), details: frontD.concat(restD) };
  }

  // Apply planFront to the live session. In SHADOW, record it and stop.
  // Both arrays move together or not at all.
  function bringDestsToFront(destList) {
    const s = W.aft && W.aft.registry && W.aft.registry.session;
    if (!s || !Array.isArray(s.childContainers)) return { error: 'No live queue on this page. Scan the pallet in PreSort first.' };

    const del = W.aft.registry.eventDelegator;
    if (del && del.isInputDisabled) return { error: 'A scan is in flight. Wait until it finishes.' };

    const c = s.childContainers;
    const d = Array.isArray(s.containerDetails) ? s.containerDetails : null;
    const p = planFront(destList, c, d);
    if (p.error) return p;

    if (SHADOW) {
      shadowPlan = { pallet: currentPallet(), dests: p.dests, ts: now() };
      return { shadow: true, already: p.already, n: p.n, dests: p.dests };
    }
    if (p.already) return { already: true, n: p.n, dests: p.dests };

    if (!orderSnap) orderSnap = { children: c.slice(), details: d.slice() };

    c.splice(0, c.length);
    p.children.forEach(function (x) { c.push(x); });
    d.splice(0, d.length);
    p.details.forEach(function (x) { d.push(x); });

    override = true;
    if (presort) presort.overridden = true;
    return { n: p.n, dests: p.dests };
  }

  function automaticSmallPlan() {
    const q = liveQueue();
    if (!q || !q.children.length) return { error: 'Scan the pallet in PreSort first.' };
    if (!q.details || q.details.length !== q.children.length) return { error: 'Queue and details do not match. Automatic priority is locked.' };
    const groups = groupChildren(q.children, q.details).map(function (g) {
      return { dest: g.dest, boxes: g.boxes };
    });
    const ranked = rankDestinations(groups, STRAGGLER_MAX);
    if (!ranked.length) return { error: 'No destinations are at or below ' + STRAGGLER_MAX + ' boxes.' };
    autoPlan = {
      pallet: presort && presort.scanned,
      fingerprint: queueFingerprint(q.children, q.details),
      ts: now(),
      dests: ranked.map(function (g) { return g.dest; }),
      groups: ranked,
    };
    return autoPlan;
  }

  function applyAutomaticSmallPlan() {
    const q = liveQueue();
    if (!autoPlan || !q || !q.details || autoPlan.pallet !== (presort && presort.scanned) ||
        now() - autoPlan.ts > AUTO_PLAN_MAX_AGE ||
        autoPlan.fingerprint !== queueFingerprint(q.children, q.details)) {
      autoPlan = null;
      return { error: 'The PreSort queue changed or the preview expired. Generate a new preview.' };
    }
    return bringDestsToFront(autoPlan.dests);
  }

  function sameIds(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    const m = {};
    a.forEach(function (id) { m[id] = (m[id] || 0) + 1; });
    for (let i = 0; i < b.length; i++) {
      if (!m[b[i]]) return false;
      m[b[i]]--;
    }
    return true;
  }

  function restoreOrder() {
    if (SHADOW) return 'Shadow mode: the queue was never changed.';
    const s = W.aft && W.aft.registry && W.aft.registry.session;
    if (!orderSnap || !s || !Array.isArray(s.childContainers)) return 'Nothing to put back.';
    const del = W.aft.registry.eventDelegator;
    if (del && del.isInputDisabled) return 'A scan is in flight. Wait until it finishes.';
    const c = s.childContainers;
    const d = Array.isArray(s.containerDetails) ? s.containerDetails : null;
    if (!sameIds(orderSnap.children, c)) return 'Boxes have already been scanned off this pallet. The original order cannot be put back.';
    if (d && orderSnap.details && d.length !== orderSnap.details.length) return 'Details changed. Nothing was put back.';
    c.splice(0, c.length);
    orderSnap.children.forEach(function (x) { c.push(x); });
    if (d && orderSnap.details) {
      d.splice(0, d.length);
      orderSnap.details.forEach(function (x) { d.push(x); });
    }
    orderSnap = null;
    override = false;
    if (presort) presort.overridden = false;
    return null;
  }

  // Send a contiguous run to the back — the "park the mass, cut the small stuff"
  // move. Walks from the end so earlier indices stay valid mid-loop.
  function parkRange(startIdx, count) {
    const s = W.aft && W.aft.registry && W.aft.registry.session;
    if (!s || !Array.isArray(s.childContainers)) return 'No live queue.';
    const len = s.childContainers.length;
    let err = null;
    for (let i = 0; i < count; i++) {
      err = moveChild(startIdx, len - 1);
      if (err) return err;
    }
    return null;
  }

  // ------------------------------------------------------------- shadow mode
  // Read-only from here to the aggregation section. Nothing below writes to
  // the session; it watches what the page does and keeps our own log.

  const currentPallet = () => (presort && (presort.scanned || labelId(presort.parent))) || null;
  const normId = (v) => String(v == null ? '' : v).trim().toUpperCase();
  const isScanUrl = (u) => IS_PRESORT && (String(u || '').indexOf('/scanCaseLabel') > -1 || String(u || '').indexOf('/updateVirtualContainer') > -1);

  // A copy of the queue as it stands now. Copies, because the page shift()s
  // the live arrays and a reference would change under us.
  function snapQueue(src) {
    const q = liveQueue();
    if (!q) return null;
    return {
      src: src,
      ts: now(),
      children: q.children.slice(),
      details: q.details ? q.details.slice() : null,
      remaining: q.remaining,
    };
  }

  // Only between scans: while a request is out the page may already have
  // shifted the head off, and that view would predict the wrong box.
  function refreshSettled() {
    if (!IS_PRESORT || inflight > 0) return;
    const del = W.aft && W.aft.registry && W.aft.registry.eventDelegator;
    if (del && del.isInputDisabled) return;
    const s = snapQueue('settled');
    if (s) settled = s;
  }

  // Does any scalar anywhere in v equal want? Asks whether a response or a
  // detail carries an id without knowing its shape. Budgeted against cycles.
  function deepHas(v, want) {
    if (want == null || want === '') return false;
    const target = normId(want);
    const stack = [v];
    let budget = 20000;
    while (stack.length && budget-- > 0) {
      const x = stack.pop();
      if (x == null) continue;
      if (typeof x === 'object') {
        if (Array.isArray(x)) x.forEach(function (y) { stack.push(y); });
        else Object.keys(x).forEach(function (k) { stack.push(x[k]); });
      } else if (normId(x) === target) return true;
    }
    return false;
  }

  function tryJson(s) {
    if (typeof s !== 'string') return s;
    try {
      return JSON.parse(s);
    } catch (e) {
      return s;
    }
  }

  // aft sends JSON strings, but read form bodies too rather than lose them.
  function parseBody(b) {
    if (b == null) return null;
    if (typeof b === 'string') {
      const j = tryJson(b);
      if (j !== b) return j;
      if (/^[^{[]*=/.test(b)) {
        const o = {};
        safe(function () {
          new URLSearchParams(b).forEach(function (v, k) { o[k] = tryJson(v); });
        }, 'parse-form');
        return o;
      }
      return b;
    }
    if (typeof b === 'object' && typeof b.forEach === 'function' && typeof b.get === 'function') {
      const o = {};
      safe(function () {
        b.forEach(function (v, k) { o[k] = typeof v === 'string' ? tryJson(v) : '[binary]'; });
      }, 'parse-formdata');
      return o;
    }
    return '[' + Object.prototype.toString.call(b) + ']';
  }

  // Whole bodies, minus credential-shaped keys. No truncation: the point of
  // the log is to see the shapes this script has been guessing at.
  function redactAll(v, depth) {
    depth = depth || 0;
    if (v == null || typeof v !== 'object') return v;
    if (depth > 12) return '[too deep]';
    if (Array.isArray(v)) return v.map(function (x) { return redactAll(x, depth + 1); });
    const out = {};
    Object.keys(v).forEach(function (k) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redactAll(v[k], depth + 1);
    });
    return out;
  }

  function predOf(snap) {
    if (!snap) return { src: 'none', id: null, dest: null, len: 0 };
    const d0 = snap.details ? snap.details[0] : null;
    return {
      src: snap.src,
      age: now() - snap.ts,
      id: snap.children.length ? labelId(snap.children[0]) : null,
      dest: detailDest(d0),
      len: snap.children.length,
      remaining: snap.remaining,
      detail: redactAll(d0),
    };
  }

  // What the request actually named, and where that sits in the queue view.
  // detailSame asks whether the page sent the detail paired with that child;
  // detailCarriesId asks whether a per-pair check is even possible.
  function sentOf(r, snap) {
    let key = null;
    let id = null;
    for (let i = 0; i < SENT_KEYS.length; i++) {
      const v = r[SENT_KEYS[i]];
      if (v != null && v !== '') {
        key = SENT_KEYS[i];
        id = labelId(v);
        break;
      }
    }
    const det = tryJson(r.containerDetail);
    let idx = -1;
    if (id && snap) {
      for (let i = 0; i < snap.children.length; i++) {
        if (labelId(snap.children[i]) === id) {
          idx = i;
          break;
        }
      }
    }
    const qd = idx > -1 && snap.details ? snap.details[idx] : null;
    return {
      key: key,
      id: id,
      idx: idx,
      dest: detailDest(det),
      detailSame: qd != null && det != null ? JSON.stringify(qd) === JSON.stringify(det) : null,
      detailCarriesId: id && det != null ? deepHas(det, id) : null,
    };
  }

  // What the preview would have put at the head, had it been applied.
  function planHeadOf(snap) {
    if (!shadowPlan || !snap || shadowPlan.pallet !== currentPallet()) return null;
    const p = planFront(shadowPlan.dests, snap.children, snap.details);
    if (p.error) return { dests: shadowPlan.dests, error: p.error };
    return { dests: shadowPlan.dests, id: labelId(p.children[0]), dest: detailDest(p.details[0]) };
  }

  // Runs synchronously inside the page's send(). Read, record, get out: the
  // request leaves untouched whatever happens in here.
  function shadowOnSend(url, body, via) {
    const req = parseBody(body);
    const r = req && typeof req === 'object' ? req : {};
    const label = r.caseScannableId || r.newScannableId || null;
    const fresh = enterSnap && enterSnap.ts > lastSendTs && now() - enterSnap.ts < 5000;
    const snap = fresh ? enterSnap : settled || snapQueue('at-send');
    lastSendTs = now();
    const live = liveQueue();
    const e = {
      id: uid(),
      tab: TAB_ID,
      ts: now(),
      via: via,
      path: String(url).split('?')[0],
      kind: String(url).indexOf('/updateVirtualContainer') > -1 ? 'updateVirtualContainer' : 'scanCaseLabel',
      label: label ? String(label) : null,
      pallet: currentPallet(),
      step: stepId(),
      pred: predOf(snap),
      sent: sentOf(r, snap),
      plan: planHeadOf(snap),
      live: live ? { id: live.children.length ? labelId(live.children[0]) : null, len: live.children.length } : null,
      req: redactAll(req),
      res: null,
      aft: null,
      flags: [],
    };
    const f = e.flags;
    if (via === 'aft-only') f.push('transport tap missed this call, so the prediction may be late');
    if (!e.label) f.push('no label in request');
    if (!e.sent.id) f.push('no containerId under ' + SENT_KEYS.join('/'));
    else if (e.sent.idx === -1) f.push('sent id is not in the queue');
    if (e.sent.id && e.pred.id && e.sent.id !== e.pred.id) f.push('off head' + (e.sent.idx > -1 ? ': sent queue #' + (e.sent.idx + 1) : ''));
    if (e.pred.id && !e.pred.dest) f.push('head has no readable ARC');
    if (snap && snap.details && snap.details.length !== snap.children.length) f.push('queue and details differ in length');
    if (snap && snap.remaining && snap.remaining !== snap.children.length) f.push('numChildContainers ' + snap.remaining + ' vs ' + snap.children.length + ' in queue');
    if (e.label && shadowLog.some(function (x) { return x.label && normId(x.label) === normId(e.label); })) f.push('label already logged');
    shadowLog.push(e);
    scheduleShadowSave();
    return e;
  }

  // aft tools often answer 200 with the failure inside. Probe the usual spots.
  function appErrorOf(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    if (o.success === false) return String(o.message || o.errorMessage || 'success: false');
    if (o.error) return typeof o.error === 'string' ? o.error : JSON.stringify(o.error).slice(0, 160);
    if (o.errorMessage) return String(o.errorMessage);
    return null;
  }

  function shadowOnResponse(e, status, text, ms) {
    const parsed = typeof text === 'string' ? tryJson(text) : null;
    const isObj = !!parsed && typeof parsed === 'object';
    const kept = isObj ? redactAll(parsed) : text;
    const flat = typeof kept === 'string' ? kept : JSON.stringify(kept);
    const want = e.sent.dest || e.pred.dest;
    e.res = {
      status: status,
      ms: ms,
      ok: status >= 200 && status < 300,
      appError: isObj ? appErrorOf(parsed) : null,
      echoesId: isObj && e.sent.id ? deepHas(parsed, e.sent.id) : null,
      echoesLabel: isObj && e.label ? deepHas(parsed, e.label) : null,
      echoesDest: isObj && want ? deepHas(parsed, want) : null,
      body: flat && flat.length > BODY_CAP ? { truncated: true, chars: flat.length, text: flat.slice(0, BODY_CAP) } : kept,
    };
    scheduleShadowSave();
  }

  // The aft hook sees the same call parsed. It says which way the page took
  // it (success or fail handler), and catches any call the tap missed.
  function shadowAft(url, req, ok) {
    if (!isScanUrl(url)) return;
    const raw = req && (req.caseScannableId || req.newScannableId);
    const label = raw ? String(raw) : null;
    let e = null;
    for (let i = shadowLog.length - 1; i >= 0; i--) {
      const x = shadowLog[i];
      if (x.tab === TAB_ID && !x.aft && x.label === label && now() - x.ts < 120000) {
        e = x;
        break;
      }
    }
    if (!e) e = shadowOnSend(url, JSON.stringify(req || {}), 'aft-only');
    e.aft = { ok: ok, ts: now() };
    scheduleShadowSave();
  }

  // Read-merge-write: another PreSort tab may have logged since we last read.
  // Our own entries win for our own ids; everyone else's come from the store.
  function mergeShadow(stored) {
    const theirs = stored && Array.isArray(stored.entries) ? stored.entries : [];
    shadowCleared = Math.max(shadowCleared, (stored && stored.clearedAt) || 0);
    const byId = {};
    theirs.forEach(function (x) { if (x && x.id) byId[x.id] = x; });
    shadowLog.forEach(function (x) { if (x.tab === TAB_ID) byId[x.id] = x; });
    return Object.keys(byId).map(function (k) { return byId[k]; })
      .filter(function (x) { return x.ts >= shadowCleared; })
      .sort(function (a, b) { return a.ts - b.ts; })
      .slice(-SHADOW_MAX);
  }

  let shadowSaveT = null;
  function scheduleShadowSave() {
    if (shadowSaveT) return;
    shadowSaveT = setTimeout(function () {
      shadowSaveT = null;
      safe(function () {
        shadowLog = mergeShadow(store.get(K_SHADOW, null));
        store.set(K_SHADOW, { v: 1, clearedAt: shadowCleared, entries: shadowLog });
      }, 'shadow-save');
      render();
    }, 250);
  }

  function clearShadow() {
    shadowCleared = now();
    shadowLog = [];
    shadowOpen = null;
    store.set(K_SHADOW, { v: 1, clearedAt: shadowCleared, entries: [] });
  }

  // TransshipQA side. Keyed by label so the log can find the rescan of a
  // label it watched get applied. Its own key, written only from QA.
  function recordQaSeen(id, units, dests, status) {
    if (!id || id === '(unknown)') return;
    const m = store.get(K_QA_SEEN, {}) || {};
    m[normId(id)] = {
      id: String(id),
      ts: now(),
      units: units,
      dests: arr(dests).map(function (d) { return d && typeof d === 'object' ? destOn(d) || JSON.stringify(d) : String(d); }),
      status: status == null ? null : status,
    };
    const keys = Object.keys(m);
    if (keys.length > QA_SEEN_MAX) {
      keys.sort(function (a, b) { return m[a].ts - m[b].ts; })
        .slice(0, keys.length - QA_SEEN_MAX)
        .forEach(function (k) { delete m[k]; });
    }
    qaSeen = m;
    store.set(K_QA_SEEN, m);
  }

  function qaFor(e) {
    const hit = e.label ? qaSeen[normId(e.label)] : null;
    if (!hit || hit.ts < e.ts) return { s: 'wait', t: ['pending', 'rescan in QA'] };
    if (!hit.units) return { s: 'bad', t: ['EMPTY', '0 units'] };
    const want = (e.sent && e.sent.dest) || (e.pred && e.pred.dest);
    const ds = hit.dests || [];
    if (!want || !ds.length) return { s: 'none', t: [hit.units + 'u', ds.join(', ') || 'no ARC listed'] };
    const found = ds.some(function (d) { return normId(d) === normId(want); });
    return found
      ? { s: 'ok', t: [hit.units + 'u', want + ' ✓'] }
      : { s: 'bad', t: [hit.units + 'u', 'shows ' + ds.join(', ')] };
  }

  // Four readings per scan, each graded ok, bad, wait (needs a look) or none.
  function judge(e) {
    const p = e.pred || {};
    const s = e.sent || {};
    const pred = p.id
      ? { s: p.dest ? 'none' : 'wait', t: [p.id, p.dest || 'no ARC'].concat(e.plan && e.plan.dest ? ['preview: ' + e.plan.dest] : []) }
      : { s: 'wait', t: ['no queue view'] };

    let sent;
    if (!s.id) sent = { s: 'wait', t: ['no containerId', 'open for raw request'] };
    else if (p.id && s.id === p.id) sent = { s: s.detailSame === false ? 'wait' : 'ok', t: [s.id, s.detailSame === false ? 'head, detail differs' : 'head ✓'] };
    else sent = { s: 'bad', t: [s.id, s.idx > -1 ? 'queue #' + (s.idx + 1) : 'not in queue'] };
    if (s.dest && s.dest !== p.dest) sent.t.push(s.dest);

    const r = e.res;
    const failed = (r && (!r.ok || r.appError)) || (e.aft && !e.aft.ok);
    let server;
    if (!r && !e.aft) server = { s: 'wait', t: ['waiting'] };
    else if (failed) server = { s: 'bad', t: [r ? String(r.status) : 'fail handler', String((r && r.appError) || 'failed').slice(0, 60)] };
    else if (r && r.echoesId) server = { s: 'ok', t: [String(r.status), 'echoes id'] };
    else server = { s: 'none', t: [r ? String(r.status) : 'ok (aft)', r ? 'no echo of id' : 'body not seen'] };

    // A failed request bound nothing, so a later rescan of that label belongs
    // to whichever attempt succeeded, not to this one.
    const qa = failed ? { s: 'none', t: ['n/a', 'scan failed'] } : qaFor(e);
    return { pred: pred, sent: sent, server: server, qa: qa };
  }

  function shadowStats(list) {
    const st = { n: list.length, pallet: 0, withId: 0, onHead: 0, offHead: 0, compared: 0, detailSame: 0, carries: 0, answered: 0, echo: 0, failed: 0, qaOk: 0, qaBad: 0, qaWait: [] };
    const pal = currentPallet();
    list.forEach(function (e) {
      const s = e.sent || {};
      const p = e.pred || {};
      const j = judge(e);
      if (pal && e.pallet === pal) st.pallet++;
      if (s.id) {
        st.withId++;
        if (p.id && s.id === p.id) st.onHead++;
        else if (p.id) st.offHead++;
      }
      if (s.detailSame != null) {
        st.compared++;
        if (s.detailSame) st.detailSame++;
      }
      if (s.detailCarriesId) st.carries++;
      if (e.res) {
        st.answered++;
        if (e.res.echoesId) st.echo++;
      }
      if (j.server.s === 'bad') st.failed++;
      if (j.qa.s === 'ok') st.qaOk++;
      else if (j.qa.s === 'bad') st.qaBad++;
      else if (j.qa.s === 'wait' && e.label && j.server.s !== 'bad') st.qaWait.push(e.label);
    });
    return st;
  }

  // Tap the transport under aft: XHR and fetch, pass-through. The original
  // call always runs with the original arguments; we only read and record.
  function installTransportTap() {
    if (!IS_PRESORT) return;
    safe(function () {
      const XP = W.XMLHttpRequest && W.XMLHttpRequest.prototype;
      if (!XP || XP.__fuseKnifeTap) return;
      const open = XP.open;
      const send = XP.send;
      XP.open = function (method, url) {
        try {
          this.__fkUrl = String(url || '');
        } catch (e) { /* never block the page */ }
        return open.apply(this, arguments);
      };
      XP.send = function (body) {
        const xhr = this;
        safe(function () {
          if (!isScanUrl(xhr.__fkUrl)) return;
          const e = shadowOnSend(xhr.__fkUrl, body, 'xhr');
          const t0 = now();
          inflight++;
          xhr.addEventListener('loadend', function () {
            inflight = Math.max(0, inflight - 1);
            safe(function () {
              let text = null;
              const rt = xhr.responseType;
              if (rt === '' || rt === 'text') text = xhr.responseText;
              else if (rt === 'json') text = JSON.stringify(xhr.response);
              shadowOnResponse(e, xhr.status, text, now() - t0);
            }, 'xhr-loadend');
            setTimeout(function () { safe(refreshSettled, 'settled'); }, 0);
          });
        }, 'xhr-send');
        return send.apply(this, arguments);
      };
      XP.__fuseKnifeTap = true;
    }, 'tap-xhr');

    safe(function () {
      const F = W.fetch;
      if (typeof F !== 'function' || F.__fuseKnifeTap) return;
      const wrapped = function (input, init) {
        let e = null;
        safe(function () {
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (isScanUrl(url)) e = shadowOnSend(url, init && init.body, 'fetch');
        }, 'fetch-send');
        const p = F.apply(W, arguments);
        if (e) {
          const t0 = now();
          inflight++;
          Promise.resolve(p)
            .then(function (res) {
              return res.clone().text().then(function (t) { shadowOnResponse(e, res.status, t, now() - t0); });
            })
            .catch(function (err) { shadowOnResponse(e, 0, 'fetch failed: ' + ((err && err.message) || err), now() - t0); })
            .then(function () {
              inflight = Math.max(0, inflight - 1);
              setTimeout(function () { safe(refreshSettled, 'settled'); }, 0);
            });
        }
        return p;
      };
      wrapped.__fuseKnifeTap = true;
      W.fetch = wrapped;
    }, 'tap-fetch');
  }

  // --------------------------------------------------------------- aggregation
  function rollup() {
    const map = new Map();
    S.scans.forEach((rec) => {
      (rec.bindings || []).forEach((b) => {
        const d = b.destination || '(none)';
        if (!map.has(d)) {
          map.set(d, { destination: d, units: 0, lines: 0, containers: new Set(), soonest: null, methods: new Set() });
        }
        const g = map.get(d);
        g.units += b.qty;
        g.lines += 1;
        g.containers.add(rec.container);
        if (b.shipMethod) g.methods.add(b.shipMethod);
        if (b.by > 0 && (g.soonest == null || b.by < g.soonest)) g.soonest = b.by;
      });
    });
    const out = Array.from(map.values());
    out.sort((a, b) => {
      if (a.soonest == null && b.soonest == null) return b.units - a.units;
      if (a.soonest == null) return 1;
      if (b.soonest == null) return -1;
      return a.soonest - b.soonest;
    });
    return out;
  }

  const planFor = (dest) => S.plans[dest] || [];
  const planned = (dest) => planFor(dest).reduce((n, c) => n + c.boxes * c.units, 0);

  // ------------------------------------------------------------- cut queue
  // This is OUR worklist, not PreSort's. PreSort's childContainers come from
  // /preSortDecision and every id in it is a real server-side container, so we
  // can never add to it. What we can do is hold the cut you planned and let the
  // labels you scan in PreSort check items off it automatically.
  const isDone = (it) => it.applied.length >= it.boxes;
  const pending = () => S.queue.filter((it) => !isDone(it));

  function activeItem() {
    let it = S.queue.filter((q) => q.id === S.active && !isDone(q))[0];
    if (!it) it = pending()[0];
    return it || null;
  }

  function enqueue(dest, cut) {
    const it = {
      id: uid(),
      dest: dest,
      type: cut.type || 'pa',
      boxes: cut.boxes,
      units: cut.units,
      applied: [],
      ts: now(),
    };
    S.queue.push(it);
    if (!S.active) S.active = it.id;
    saveMain();
  }

  // Called from the PreSort capture path when a label is successfully applied.
  // The active item claims it; a type mismatch is recorded, never silently
  // corrected, because the label you physically applied is the ground truth.
  // The POST carries containerDetail for the child that was just bound, so we
  // attribute the scan to the destination it ACTUALLY went to. Attributing to
  // whatever happened to be active is how a mis-bind gets recorded as correct.
  function claimScan(label, ty, detail) {
    const boundDest = detailDest(detail);
    let it = null;
    if (boundDest) it = S.queue.filter((q) => q.dest === boundDest && !isDone(q))[0] || null;
    if (!it && !boundDest) it = activeItem();
    if (!it) {
      S.orphans = S.orphans || [];
      S.orphans.push({ label: label, ts: now(), type: ty, dest: boundDest || '(unknown)' });
      saveMain();
      return;
    }
    it.applied.push({
      label: label,
      ts: now(),
      type: ty,
      dest: boundDest,
      mismatch: !!(ty && ty !== it.type) || !!(boundDest && boundDest !== it.dest),
    });
    if (isDone(it)) {
      const next = pending()[0];
      S.active = next ? next.id : null;
    } else {
      S.active = it.id;
    }
    saveMain();
  }

  // Pull a readable label out of a containerDetails entry without knowing its
  // exact shape. Falls back to raw JSON so nothing is hidden.
  function detailLine(d) {
    if (d == null) return '';
    if (typeof d !== 'object') return String(d);
    const bits = [d.destination, d.quantity != null ? d.quantity + 'u' : '', d.fcsku, d.shipMethod].filter(Boolean);
    return bits.length ? bits.join(' \u00b7 ') : JSON.stringify(d);
  }

  const detailQty = (d) => (d && typeof d === 'object' && d.quantity != null ? num(d.quantity) : null);

  // One row per ARC, in the order the boxes currently sit. Unknown dests collapse together.
  function groupChildren(children, details) {
    const order = [];
    const map = {};
    for (let i = 0; i < children.length; i++) {
      const dest = details && details[i] ? detailDest(details[i]) : null;
      const key = dest || '';
      if (!map[key]) {
        map[key] = { dest: dest, boxes: 0, units: 0, first: i };
        order.push(map[key]);
      }
      map[key].boxes += 1;
      const q = details && details[i] ? detailQty(details[i]) : null;
      if (q != null) map[key].units += q;
    }
    return order;
  }

  function queueParts() {
    const live = liveQueue();
    const children = (live && live.children.length ? live.children : (presort && presort.children) || []).slice();
    const details = (live && live.details ? live.details : (presort && presort.details) || []).slice();
    return { children: children, details: details, live: !!live };
  }

  function liveGroups() {
    const q = queueParts();
    return groupChildren(q.children, q.details);
  }

  function liveArcBrief() {
    return liveGroups().filter(function (g) { return g.dest; }).map(function (g) {
      return { dest: g.dest, boxes: g.boxes, units: g.units };
    });
  }

  function manifestByDest() {
    const map = {};
    rollup().forEach(function (g) { map[g.destination] = g; });
    return map;
  }

  function markedInQueue(groups) {
    const have = {};
    groups.forEach(function (g) { if (g.dest) have[g.dest] = true; });
    return (S.pulls || []).filter(function (d) { return have[d]; });
  }

  function togglePull(dest) {
    S.pulls = S.pulls || [];
    const i = S.pulls.indexOf(dest);
    if (i === -1) S.pulls.push(dest);
    else S.pulls.splice(i, 1);
    saveMain();
  }

  function headRun(children, details) {
    if (!children.length) return null;
    const dest = details && details[0] ? detailDest(details[0]) : null;
    let n = 0;
    if (!dest) return { dest: null, n: 1 };
    while (n < children.length && details[n] && detailDest(details[n]) === dest) n++;
    return { dest: dest, n: n };
  }

  function orderWasBumped() {
    const q = liveQueue();
    if (!orderSnap || !q || orderSnap.children.length !== q.children.length) return false;
    for (let i = 0; i < q.children.length; i++) {
      if (q.children[i] !== orderSnap.children[i]) return true;
    }
    return false;
  }

  // A batched move fills several boxes of the active cut in one call, so it
  // claims min(qty, boxes remaining) rather than one at a time.
  function claimMove(qty) {
    const it = activeItem();
    if (!it) return;
    const room = it.boxes - it.applied.length;
    const take = Math.min(qty, room);
    for (let i = 0; i < take; i++) {
      it.applied.push({ label: 'moved x1', ts: now(), type: it.type, moved: true });
    }
    if (isDone(it)) {
      const next = pending()[0];
      S.active = next ? next.id : null;
    }
    saveMain();
  }

  // ------------------------------------------------------------------- export
  function tsv() {
    const rows = [
      ['capturedAt', 'container', 'destination', 'shipMethod', 'shipByLocal', 'shipByUTC', 'qty', 'fcsku', 'containerUnits', 'status'].join('\t'),
    ];
    S.scans.forEach((r) =>
      (r.bindings || []).forEach((b) =>
        rows.push([new Date(r.ts).toISOString(), r.container, b.destination, b.shipMethod, fmtLocal(b.by), fmtUTC(b.by), b.qty, b.fcsku, r.units, r.status].join('\t'))
      )
    );
    rows.push('');
    rows.push(['destination', 'containerType', 'boxes', 'unitsPerBox', 'cutUnits'].join('\t'));
    Object.keys(S.plans).forEach((d) =>
      S.plans[d].forEach((c) => rows.push([d, (c.type || 'pa') + 'X', c.boxes, c.units, c.boxes * c.units].join('\t')))
    );
    return rows.join('\n');
  }

  function download() {
    saveFile(tsv(), 'text/tab-separated-values', 'transship-knife-' + new Date().toISOString().slice(0, 10) + '.tsv');
  }

  // The whole log, graded, plus every QA rescan it was judged against.
  function downloadShadow() {
    const out = {
      script: 'FUSE // TRANSSHIP KNIFE',
      version: STAGE + ' v' + VERSION,
      host: HOST,
      exportedAt: new Date().toISOString(),
      note: 'Request and response bodies are whole except credential-shaped keys. Headers are never captured.',
      entries: shadowLog.map(function (e) {
        const j = judge(e);
        return Object.assign({ grade: { predicted: j.pred.s, sent: j.sent.s, server: j.server.s, qa: j.qa.s } }, e);
      }),
      qaSeen: qaSeen,
    };
    saveFile(JSON.stringify(out, null, 2), 'application/json', 'transship-knife-shadow-' + new Date().toISOString().slice(0, 10) + '.json');
  }

  function saveFile(text, type, name) {
    safe(function () {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: type }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 800);
    }, 'download');
  }

  // ----------------------------------------------------------------------- UI
  let host, root, ui;
  let view = IS_MOVE ? 'move' : 'arcs';
  let entry = null;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; font-family: "Segoe UI", system-ui, sans-serif; }

    .wrap {
      position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
      width: 500px; max-height: 80vh; display: flex; flex-direction: column;
      background: ${T.ground}; color: ${T.text};
      border: 1px solid ${T.line}; border-radius: 10px;
      box-shadow: 0 18px 48px rgba(0,0,0,.65);
      font-size: 13px; overflow: hidden;
    }
    .wrap[data-armed="true"] { border-color: ${T.gold}; box-shadow: 0 18px 48px rgba(0,0,0,.65), 0 0 0 1px ${T.gold}; }
    .wrap[data-collapsed="true"] { width: auto; }
    .wrap[data-collapsed="true"] .tabs,
    .wrap[data-collapsed="true"] .body,
    .wrap[data-collapsed="true"] .foot { display: none; }

    .bar { display: flex; align-items: center; gap: 10px; padding: 10px 12px;
           background: ${T.raised}; border-bottom: 1px solid ${T.line}; cursor: pointer; }
    .mark { font-weight: 700; letter-spacing: .04em; color: ${T.teal}; white-space: nowrap; }
    .wrap[data-armed="true"] .mark { color: ${T.gold}; }
    .ver { color: ${T.mute}; font-size: 11px; letter-spacing: .04em; white-space: nowrap; }
    .tally { color: ${T.mute}; font-variant-numeric: tabular-nums; }
    .grow { flex: 1; }

    .tabs { display: flex; border-bottom: 1px solid ${T.line}; }
    .tab { flex: 1; padding: 8px 4px; text-align: center; cursor: pointer; color: ${T.mute};
           border-bottom: 2px solid transparent; }
    .tab[data-on="true"] { color: ${T.teal}; border-bottom-color: ${T.teal}; }

    .body { overflow-y: auto; padding-bottom: 8px; }
    .foot { display: flex; gap: 6px; align-items: center; padding: 8px 12px; border-top: 1px solid ${T.line}; }

    button { font: inherit; color: ${T.text}; background: transparent;
             border: 1px solid ${T.line}; border-radius: 6px; padding: 5px 10px; cursor: pointer; }
    button:hover { border-color: ${T.teal}; color: ${T.teal}; }
    button:focus-visible { outline: 2px solid ${T.teal}; outline-offset: 2px; }
    button.danger:hover { border-color: ${T.red}; color: ${T.red}; }
    button.warn { border-color: ${T.gold}; color: ${T.gold}; }
    button.mini { padding: 2px 7px; font-size: 11px; }
    button.go { border-color: ${T.teal}; color: ${T.teal}; }
    .tab { white-space: nowrap; }

    .stages { display: flex; gap: 6px; padding: 10px 12px 2px; }
    .stage { flex: 1; padding: 6px 4px; text-align: center; font-size: 11px; line-height: 1.3;
             border: 1px solid ${T.line}; border-radius: 6px; color: ${T.mute}; }
    .stage[data-done="true"] { color: ${T.teal}; border-color: rgba(46,196,182,.35); }
    .stage[data-on="true"] { color: ${T.gold}; border-color: ${T.gold}; background: rgba(255,183,3,.08); }
    .next[data-stage="1"], .next[data-stage="2"], .next[data-stage="4"] {
      border-color: ${T.gold}; background: rgba(255,183,3,.08); }
    .next[data-stage="1"] .nextlabel, .next[data-stage="2"] .nextlabel,
    .next[data-stage="4"] .nextlabel { color: ${T.gold}; }
    .next[data-block="true"] { border-color: ${T.red}; background: rgba(229,56,59,.12); }
    .next[data-block="true"] .nextlabel { color: ${T.red}; }
    .next[data-block="true"] .nextid { color: ${T.red}; }
    .fixrow { display: flex; gap: 6px; padding: 0 12px 10px; }
    .q[data-v="unverified"] .qn { color: ${T.gold}; }
    .q[data-v="unverified"] .qtxt { color: ${T.gold}; }
    .q[data-v="empty"] .qn, .q[data-v="empty"] .qtxt { color: ${T.red}; }
    .q[data-v="ok"] .qn { color: ${T.teal}; }
    .dlt { font-variant-numeric: tabular-nums; font-weight: 700; }
    .dlt[data-d="down"] { color: ${T.teal}; }
    .dlt[data-d="flat"] { color: ${T.red}; }

    .sect { padding: 12px 12px 5px; color: ${T.mute}; }
    .empty { padding: 22px 14px; color: ${T.mute}; line-height: 1.6; }

    .row { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; align-items: baseline;
           padding: 9px 12px; border-bottom: 1px solid ${T.line}; cursor: pointer; }
    .row:hover { background: ${T.raised}; }
    .row[data-sel="true"] { background: ${T.raised}; box-shadow: inset 3px 0 0 ${T.teal}; }
    .dname { font-weight: 700; font-size: 15px; letter-spacing: .02em; }
    .dunits { font-variant-numeric: tabular-nums; font-size: 15px; font-weight: 700; }
    .dmeta { grid-column: 1 / -1; color: ${T.mute}; font-size: 11.5px; }

    .clock { font-variant-numeric: tabular-nums; font-weight: 600; }
    .clock[data-state="late"] { color: ${T.red}; }
    .clock[data-state="soon"] { color: ${T.gold}; }
    .clock[data-state="ok"] { color: ${T.teal}; }
    .clock[data-state="none"] { color: ${T.mute}; }

    .next { margin: 10px 12px; padding: 12px; border: 1px solid ${T.teal}; border-radius: 8px;
            background: rgba(46,196,182,.08); }
    .nextlabel { color: ${T.teal}; font-size: 11.5px; letter-spacing: .06em; }
    .nextid { font-size: 17px; font-weight: 700; margin-top: 3px; word-break: break-all; }
    .detail { margin-top: 6px; color: ${T.mute}; font-size: 11.5px; white-space: pre-wrap;
              word-break: break-all; max-height: 90px; overflow-y: auto; }

    .q { display: flex; gap: 8px; align-items: center; padding: 6px 12px;
         border-bottom: 1px solid ${T.line}; color: ${T.mute}; font-size: 12px; }
    .qn { color: ${T.text}; font-variant-numeric: tabular-nums; min-width: 22px; }
    .qtxt { flex: 1; word-break: break-all; }

    .flag { margin: 8px 12px; padding: 8px 10px; border: 1px solid ${T.gold};
            border-radius: 6px; background: rgba(255,183,3,.09); color: ${T.gold}; line-height: 1.45; }
    .flag.bad { border-color: ${T.red}; background: rgba(229,56,59,.1); color: ${T.red}; }
    .link { margin: 8px 12px; padding: 8px 10px; border: 1px dashed ${T.line};
            border-radius: 6px; color: ${T.mute}; line-height: 1.45; }

    .cut { display: flex; align-items: baseline; gap: 8px; padding: 6px 12px 6px 24px;
           border-bottom: 1px solid ${T.line}; }
    .cutmath { font-variant-numeric: tabular-nums; }
    .bal { padding: 10px 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .bal[data-state="ok"] { color: ${T.teal}; }
    .bal[data-state="over"] { color: ${T.red}; }
    .bal[data-state="short"] { color: ${T.gold}; }

    .pad { padding: 10px 12px; border-top: 1px solid ${T.line}; }
    .padhead { display: flex; gap: 10px; align-items: baseline; margin-bottom: 8px; }
    .slot { padding: 3px 10px; border: 1px solid ${T.line}; border-radius: 5px;
            font-variant-numeric: tabular-nums; min-width: 62px; text-align: center; cursor: pointer; }
    .slot[data-on="true"] { border-color: ${T.teal}; color: ${T.teal}; }
    .keys { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; }
    .keys button { padding: 9px 0; font-size: 15px; }
    .types { display: flex; gap: 5px; margin-bottom: 8px; }
    .types button { flex: 1; }
    .types button[data-on="true"] { border-color: ${T.teal}; color: ${T.teal}; }

    .chip { font-size: 10.5px; letter-spacing: .06em; padding: 1px 6px; border-radius: 4px;
            border: 1px solid ${T.line}; color: ${T.mute}; white-space: nowrap; }
    .chip[data-t="pa"] { border-color: ${T.gold}; color: ${T.gold}; }
    .chip[data-t="cs"] { border-color: ${T.teal}; color: ${T.teal}; }

    .mode { margin: 10px 12px 0; padding: 9px 10px; border-radius: 6px; line-height: 1.45;
            border: 1px solid ${T.line}; color: ${T.mute}; }
    .mode[data-free="true"] { border-color: ${T.teal}; color: ${T.teal}; background: rgba(46,196,182,.07); }
    .tally-types { display: flex; gap: 6px; padding: 6px 12px 2px; }
    .ovbar { display: flex; gap: 6px; align-items: center; padding: 8px 12px;
             border-bottom: 1px solid ${T.line}; }

    .lead { padding: 10px 12px 2px; color: ${T.mute}; line-height: 1.45; }
    .pax { padding: 14px 14px 12px; background: ${T.raised}; border-bottom: 1px solid ${T.line}; }
    .pax + .pax { border-top: 8px solid ${T.ground}; }
    .paxkicker { font-size: 10px; letter-spacing: .16em; font-weight: 700; color: ${T.teal}; }
    .paxid { margin-top: 3px; font-size: 20px; font-weight: 700; letter-spacing: .01em; word-break: break-all; }
    .paxid.is-wait { color: ${T.mute}; font-size: 16px; font-weight: 600; }
    .paxmeta { margin-top: 4px; color: ${T.mute}; font-size: 12px; }
    .cols { display: flex; justify-content: space-between; gap: 8px; padding: 8px 12px 0;
            color: ${T.mute}; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; }
    .cols span:last-child { min-width: 72px; text-align: right; }
    .arc { display: flex; gap: 8px; align-items: center; padding: 8px 12px;
           border-bottom: 1px solid ${T.line}; }
    .arcmain { flex: 1; min-width: 0; }
    .arc .dmeta { display: block; margin-top: 1px; }
    .arc[data-small="true"] .dname,
    .arc[data-small="true"] .count { color: ${T.gold}; }
    .count { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; min-width: 28px; text-align: right; }
    button.bump { border-color: ${T.teal}; color: ${T.teal}; white-space: nowrap; }
    .acts { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px; }
    .batch { padding: 8px 12px; }

    .flag.ok { border-color: ${T.teal}; background: rgba(46,196,182,.08); color: ${T.teal}; }
    .stat { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; padding: 8px 12px 4px;
            font-size: 12px; color: ${T.mute}; }
    .stat b { color: ${T.text}; font-variant-numeric: tabular-nums; text-align: right; }
    .sh { padding: 8px 12px; border-bottom: 1px solid ${T.line}; cursor: pointer; }
    .sh:hover { background: ${T.raised}; }
    .shtop { display: flex; gap: 8px; align-items: baseline; }
    .shgrid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; margin-top: 6px; }
    .shc { border: 1px solid ${T.line}; border-radius: 5px; padding: 3px 5px; font-size: 11px;
           line-height: 1.35; word-break: break-all; color: ${T.mute}; }
    .shc b { display: block; font-size: 9.5px; letter-spacing: .08em; }
    .shc[data-s="ok"] { border-color: rgba(46,196,182,.55); color: ${T.teal}; }
    .shc[data-s="bad"] { border-color: ${T.red}; color: ${T.red}; background: rgba(229,56,59,.08); }
    .shc[data-s="wait"] { border-color: rgba(255,183,3,.45); color: ${T.gold}; }
    .shflags { margin-top: 4px; color: ${T.gold}; font-size: 11px; }
    .json { margin-top: 6px; padding: 6px 8px; background: ${T.raised}; border-radius: 5px;
            font-family: Consolas, "Cascadia Mono", monospace; font-size: 11px; color: ${T.text};
            white-space: pre-wrap; word-break: break-all; max-height: 240px; overflow-y: auto; cursor: text; }

    /* ---- full view: a docked sheet with room for tables and side-by-side panes ---- */
    button.icon { padding: 4px 6px; line-height: 0; display: inline-flex; align-items: center; }
    .wrap[data-wide="true"] { top: 12px; bottom: 12px; right: 12px; max-height: none;
      width: min(1180px, max(720px, 64vw)); max-width: calc(100vw - 24px); }
    .wrap[data-wide="true"][data-collapsed="true"] { top: auto; bottom: 16px; right: 16px; width: auto; }
    .wrap[data-wide="true"] .bar { padding: 12px 16px; }
    .wrap[data-wide="true"] .mark { font-size: 15px; }
    .wrap[data-wide="true"] .tabs { padding: 0 8px; }
    .wrap[data-wide="true"] .tab { flex: 0 0 auto; padding: 10px 18px; }
    .wrap[data-wide="true"] .body { flex: 1; min-height: 0; overflow: hidden; padding: 0;
      display: flex; flex-direction: column; }
    .wrap[data-wide="true"] .foot { padding: 10px 16px; }
    .wrap[data-wide="true"][data-collapsed="true"] .body { display: none; }

    .wv { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; }
    .wscroll { flex: 1; min-height: 0; overflow-y: auto; }
    .wtop { padding: 14px 18px 0; display: flex; flex-direction: column; gap: 10px; }
    .wtop .flag, .wtop .next, .wtop .mode { margin: 0; }
    .wrow { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 10px; }
    .wrow .next { margin: 0; }
    .wsplit { flex: 1; min-height: 320px; display: grid; gap: 14px; padding: 14px 18px 16px;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
    .wsplit[data-cols="log"] { grid-template-columns: minmax(0, 1.45fr) minmax(340px, 1fr); }
    .tools { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }

    .panel { display: flex; flex-direction: column; min-height: 0; min-width: 0; border: 1px solid ${T.line};
      border-radius: 9px; background: rgba(21,42,63,.5); overflow: hidden; }
    .phead { display: flex; align-items: center; gap: 10px; padding: 9px 14px; border-bottom: 1px solid ${T.line}; }
    .ptitle { font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: ${T.mute}; white-space: nowrap; }
    .phead .dim { font-size: 11.5px; }
    .pbody { flex: 1; min-height: 0; overflow-y: auto; }

    .psec { margin: 14px 18px; border: 1px solid ${T.line}; border-radius: 10px; overflow: hidden;
      background: rgba(21,42,63,.5); }
    .psec .pax { border-bottom: 1px solid ${T.line}; }
    .pgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, .75fr); }
    .pgrid.one { grid-template-columns: minmax(0, 1fr); }
    .pgrid > div + div { border-left: 1px solid ${T.line}; }
    .pside { padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
    .pside .next, .pside .flag { margin: 0; }
    .pside .acts { padding: 0; }

    table.t { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    table.t.fixed { table-layout: fixed; }
    .t th { position: sticky; top: 0; z-index: 1; background: ${T.raised}; text-align: left; font-weight: 700;
      font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; color: ${T.mute};
      padding: 8px 12px; border-bottom: 1px solid ${T.line}; white-space: nowrap; }
    .t td { padding: 8px 12px; border-bottom: 1px solid ${T.line}; vertical-align: middle; }
    .t .num { text-align: right; font-variant-numeric: tabular-nums; }
    .t tr[data-act] { cursor: pointer; }
    .t tr[data-act]:hover td { background: rgba(35,64,92,.45); }
    .t tr[data-sel="true"] td { background: rgba(46,196,182,.09); }
    .t tr[data-sel="true"] td:first-child { box-shadow: inset 3px 0 0 ${T.teal}; }
    .t tr[data-moved="up"] td { background: rgba(255,183,3,.06); }
    .t .arcname { font-weight: 700; font-size: 14px; letter-spacing: .02em; }
    .t tr[data-small="true"] .arcname { color: ${T.gold}; }
    .t th.w-time { width: 86px; }
    .t th.w-label { width: 19%; }
    .t th.w-n { width: 46px; }
    .mono { font-family: Consolas, "Cascadia Mono", monospace; font-size: 11.5px; word-break: break-all; }
    .dim { color: ${T.mute}; }
    .up { color: ${T.gold}; font-size: 11.5px; white-space: nowrap; }
    .down { color: ${T.mute}; font-size: 11.5px; white-space: nowrap; }
    .track { height: 6px; border-radius: 3px; background: ${T.line}; overflow: hidden; min-width: 70px; }
    .fill { height: 100%; width: 0; background: rgba(46,196,182,.55); }
    .fill[data-small="true"] { background: ${T.gold}; }
    .flagline { color: ${T.gold}; font-size: 11px; margin-top: 2px; }

    .cv { display: flex; flex-direction: column; gap: 1px; padding-left: 8px; border-left: 3px solid ${T.line};
      line-height: 1.3; min-width: 0; }
    .cv b { font-weight: 600; word-break: break-all; }
    .cv span { font-size: 11px; color: ${T.mute}; }
    .cv[data-s="ok"] { border-left-color: ${T.teal}; }
    .cv[data-s="ok"] span { color: ${T.teal}; }
    .cv[data-s="bad"] { border-left-color: ${T.red}; }
    .cv[data-s="bad"] b, .cv[data-s="bad"] span { color: ${T.red}; }
    .cv[data-s="wait"] { border-left-color: ${T.gold}; }
    .cv[data-s="wait"] span { color: ${T.gold}; }

    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 8px; }
    .card { border: 1px solid ${T.line}; border-radius: 8px; padding: 8px 10px; background: ${T.raised}; }
    .card .big { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .card .big small { font-size: 12px; color: ${T.mute}; font-weight: 600; }
    .card .lbl { color: ${T.mute}; font-size: 11px; margin-top: 2px; line-height: 1.3; }
    .card[data-s="ok"] .big { color: ${T.teal}; }
    .card[data-s="bad"] { border-color: ${T.red}; }
    .card[data-s="bad"] .big { color: ${T.red}; }
    .card[data-s="wait"] .big { color: ${T.gold}; }

    .seg { display: inline-flex; border: 1px solid ${T.line}; border-radius: 6px; overflow: hidden; }
    .seg button { border: 0; border-radius: 0; padding: 4px 10px; font-size: 11.5px; white-space: nowrap; }
    .seg button + button { border-left: 1px solid ${T.line}; }
    .seg button[data-on="true"] { background: rgba(46,196,182,.12); color: ${T.teal}; }
    .g { display: inline-block; padding: 2px 7px; border-radius: 5px; border: 1px solid ${T.line};
      font-size: 11.5px; line-height: 1.35; color: ${T.mute}; }
    .g[data-s="wait"] { border-color: rgba(255,183,3,.45); color: ${T.gold}; }

    .dhead { padding: 12px 14px; border-bottom: 1px solid ${T.line}; }
    .dtitle { font-size: 18px; font-weight: 700; word-break: break-all; }
    .dsub { color: ${T.mute}; font-size: 11.5px; margin-top: 3px; }
    .dflags { display: flex; flex-wrap: wrap; gap: 5px; padding: 10px 14px 0; }
    .rd { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; padding: 12px 14px; }
    .rcard { border: 1px solid ${T.line}; border-radius: 8px; padding: 9px 11px; min-width: 0; }
    .rcard h4 { font-size: 10px; letter-spacing: .1em; color: ${T.mute}; margin-bottom: 4px; }
    .rv { font-size: 13px; font-weight: 700; word-break: break-all; }
    .rsub { font-size: 11px; color: ${T.mute}; margin-top: 1px; }
    .rcard dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 8px; margin-top: 7px; font-size: 11.5px; }
    .rcard dt { color: ${T.mute}; }
    .rcard dd { word-break: break-all; }
    .rcard[data-s="ok"] { border-color: rgba(46,196,182,.55); }
    .rcard[data-s="ok"] .rv, .rcard[data-s="ok"] .rsub { color: ${T.teal}; }
    .rcard[data-s="bad"] { border-color: ${T.red}; background: rgba(229,56,59,.06); }
    .rcard[data-s="bad"] .rv, .rcard[data-s="bad"] .rsub { color: ${T.red}; }
    .rcard[data-s="wait"] { border-color: rgba(255,183,3,.45); }
    .rcard[data-s="wait"] .rv, .rcard[data-s="wait"] .rsub { color: ${T.gold}; }
    .jsonbar { display: flex; gap: 8px; align-items: center; padding: 0 14px 8px; }
    .wjson { margin: 0 14px 14px; padding: 10px 12px; background: ${T.ground}; border: 1px solid ${T.line};
      border-radius: 8px; font-family: Consolas, "Cascadia Mono", monospace; font-size: 11.5px; color: ${T.text};
      white-space: pre-wrap; word-break: break-all; max-height: 380px; overflow: auto; }
  `;

  function build() {
    host = document.createElement('div');
    host.id = 'fuse-transship-knife';
    root = host.attachShadow({ mode: 'open' });
    const st = document.createElement('style');
    st.textContent = CSS;
    ui = document.createElement('div');
    ui.className = 'wrap';
    ui.setAttribute('data-collapsed', store.get(K_UI, 'o') === 'c' ? 'true' : 'false');
    ui.setAttribute('data-wide', store.get(K_WIDE, false) === true ? 'true' : 'false');

    // The scanner owns the keyboard. Nothing here swallows a key or takes focus,
    // which is why entry is a click keypad rather than an input.
    ['keydown', 'keypress', 'keyup'].forEach((e) => ui.addEventListener(e, (ev) => ev.stopPropagation()));
    ui.addEventListener('mousedown', (e) => e.preventDefault());

    root.appendChild(st);
    root.appendChild(ui);
    document.body.appendChild(host);
  }

  function arcMeta(g) {
    const bits = [];
    if (g.boxes != null) bits.push(g.boxes + (g.boxes === 1 ? ' box' : ' boxes'));
    if (g.units) bits.push(g.units + ' units');
    if (g.soonest) bits.push(fmtLocal(g.soonest));
    if (g.note) bits.push(g.note);
    return bits.join(' · ');
  }

  // bump: Preview/Bump on the live PreSort pallet. mark: Pull/Marked on Transship.
  function arcButton(g, mode) {
    const marked = (S.pulls || []).indexOf(g.dest) !== -1;
    if (mode === 'bump') {
      return '<button class="mini bump" data-act="bumparc" data-dest="' + esc(g.dest) + '">' + (SHADOW ? 'Preview' : 'Bump') + '</button>';
    }
    if (mode === 'mark') {
      return '<button class="mini ' + (marked ? 'warn' : 'bump') + '" data-act="markpull" data-dest="' + esc(g.dest) + '">' +
        (marked ? 'Marked' : 'Pull') + '</button>';
    }
    return '';
  }

  function arcRow(g, mode, small) {
    const marked = (S.pulls || []).indexOf(g.dest) !== -1;
    const n = g.boxes != null ? g.boxes : g.units || 0;
    const btn = arcButton(g, mode);
    let sub = '';
    if (g.boxes != null && g.units) sub = g.units + ' units';
    else if (marked && mode === 'bump') sub = 'marked';
    return '<div class="arc" data-small="' + (small ? 'true' : 'false') + '">' +
      '<div class="arcmain"><span class="dname">' + esc(g.dest) + '</span>' +
      (sub ? '<span class="dmeta">' + esc(sub) + '</span>' : '') +
      '</div><span class="count">' + n + '</span>' + btn + '</div>';
  }

  function paxHead(id, meta) {
    if (!id) {
      return '<div class="pax"><div class="paxkicker">PAX</div>' +
        '<div class="paxid is-wait">Scan a pallet</div>' +
        '<div class="paxmeta">' + esc(meta || 'Transship or PreSort') + '</div></div>';
    }
    const pax = /^pa/i.test(id);
    return '<div class="pax"><div class="paxkicker">' + (pax ? 'PAX' : 'CONTAINER') + '</div>' +
      '<div class="paxid">' + esc(id) + '</div>' +
      (meta ? '<div class="paxmeta">' + esc(meta) + '</div>' : '') + '</div>';
  }

  function presortPallet() {
    if (IS_PRESORT && presort && (presort.scanned || labelId(presort.parent))) {
      const groups = liveGroups().filter(function (g) { return g.dest; });
      return {
        id: presort.scanned || labelId(presort.parent),
        ts: presort.startedAt || now(),
        total: presort.total,
        remaining: presort.remaining,
        arcs: groups.map(function (g) { return { dest: g.dest, boxes: g.boxes, units: g.units }; }),
      };
    }
    if (!IS_PRESORT && remote && remote.container && now() - remote.ts < 900000) {
      return {
        id: remote.container,
        ts: remote.ts,
        total: remote.total,
        remaining: remote.remaining,
        arcs: remote.arcs || [],
      };
    }
    return null;
  }

  // One card per pallet. Destinations under a PreSort pallet are box counts.
  function buildPallets() {
    const byId = {};
    const list = [];
    function slot(id, ts) {
      if (!id) return null;
      if (!byId[id]) {
        byId[id] = { id: id, ts: ts || 0, fromQa: false, fromPs: false, units: null, total: null, left: null, dests: {}, order: [] };
        list.push(byId[id]);
      }
      if (ts && ts > byId[id].ts) byId[id].ts = ts;
      return byId[id];
    }
    function addDest(p, dest, patch) {
      if (!dest) return;
      if (!p.dests[dest]) {
        p.dests[dest] = { dest: dest, units: 0, boxes: null };
        p.order.push(dest);
      }
      const row = p.dests[dest];
      if (patch.units) row.units += patch.units;
      if (patch.boxes != null) row.boxes = patch.boxes;
    }

    S.scans.slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); }).forEach(function (rec) {
      const p = slot(rec.container, rec.ts);
      if (!p || p.fromQa) return;
      p.fromQa = true;
      if (rec.units != null) p.units = rec.units;
      (rec.bindings || []).forEach(function (b) {
        addDest(p, b.destination || '(none)', { units: b.qty });
      });
    });

    const ps = presortPallet();
    if (ps && ps.id) {
      const p = slot(ps.id, ps.ts);
      p.fromPs = true;
      p.total = ps.total;
      p.left = ps.remaining;
      (ps.arcs || []).forEach(function (a) {
        const have = p.dests[a.dest] && p.dests[a.dest].units;
        addDest(p, a.dest, { boxes: a.boxes, units: have ? 0 : a.units || 0 });
      });
    }

    list.sort(function (a, b) { return b.ts - a.ts; });
    const pax = list.filter(function (p) { return /^pa/i.test(p.id) || (ps && p.id === ps.id); });
    return pax.length ? pax : list.slice(0, 1);
  }

  function arcSections(groups, mode) {
    const small = [];
    const bulk = [];
    groups.forEach(function (g) {
      if (g.boxes != null && g.boxes <= STRAGGLER_MAX) small.push(g);
      else bulk.push(g);
    });
    small.sort(function (a, b) {
      const am = (S.pulls || []).indexOf(a.dest);
      const bm = (S.pulls || []).indexOf(b.dest);
      const ar = am === -1 ? 999 : am;
      const br = bm === -1 ? 999 : bm;
      if (ar !== br) return ar - br;
      return a.boxes - b.boxes;
    });
    let h = '';
    if (small.length) {
      h += '<p class="sect">Small ARCs — ' + STRAGGLER_MAX + ' boxes or fewer</p>';
      small.forEach(function (g) { h += arcRow(g, mode, true); });
    }
    if (bulk.length) {
      h += '<p class="sect">' + (small.length ? 'Rest of the pallet — stays in FIFO' : 'ARCs on this pallet') + '</p>';
      bulk.forEach(function (g) { h += arcRow(g, mode, false); });
    }
    return h;
  }

  function headBanner(children, details) {
    if (!children.length) {
      return '<div class="next"><div class="nextlabel">PALLET DONE</div><div class="nextid">' +
        esc((presort && presort.message) || 'Nothing left in the queue') + '</div></div>';
    }
    const run = headRun(children, details);
    if (!run.dest) {
      return '<div class="next" data-block="true"><div class="nextlabel">NEXT BOX HAS NO ARC</div>' +
        '<div class="nextid">' + esc(children[0]) + '</div>' +
        '<div class="detail">This box has no destination, so it stays where it is. ' +
        (SHADOW ? 'Preview' : 'Bump') + ' an ARC that has one.</div></div>';
    }
    let total = 0;
    for (let i = 0; i < children.length; i++) {
      if (details[i] && detailDest(details[i]) === run.dest) total++;
    }
    const allFront = total === run.n;
    const small = total <= STRAGGLER_MAX;
    let detail = 'First box is ' + children[0] + '. ';
    const verb = SHADOW ? 'Preview' : 'Bump';
    if (!allFront) detail += 'Only ' + run.n + ' of ' + total + ' boxes are up front. ' + verb + ' this ARC to bring the rest with them.';
    else if (small) detail += 'All ' + run.n + ' boxes of this ARC are at the front. Scan them off, then ' + verb.toLowerCase() + ' the next one or keep going.';
    else detail += 'This is the FIFO head. ' + verb + ' a small ARC to bring those boxes up in front of it.';
    return '<div class="next"><div class="nextlabel">NEXT ' + run.n + (run.n === 1 ? ' SCAN PULLS' : ' SCANS PULL') + '</div>' +
      '<div class="nextid">' + esc(run.dest) + '</div>' +
      '<div class="detail">' + esc(detail) + '</div></div>';
  }

  // SHADOW: the order a bump would give, re-derived from the live queue on
  // every render so it can never go stale behind a scan. Never applied.
  function planBanner(children, details) {
    if (!shadowPlan || shadowPlan.pallet !== currentPallet()) return '';
    const p = planFront(shadowPlan.dests, children, details && details.length ? details : null);
    if (p.error) return '<div class="flag">Preview no longer applies. ' + esc(p.error) + '</div>';
    const head = children.length ? children[0] : null;
    const headDest = details && details[0] ? detailDest(details[0]) : null;
    return '<div class="next" data-stage="1"><div class="nextlabel">PREVIEW · NOT APPLIED</div>' +
      '<div class="nextid">' + esc(p.dests.join(' → ')) + '</div>' +
      '<div class="detail">' + esc('If applied, the next ' + p.n + ' scan' + (p.n === 1 ? '' : 's') + ' would pull these. ' +
        'The queue was not changed: the next scan still binds to ' + (head || '?') + (headDest ? ' (' + headDest + ')' : '') + '.') +
      '</div></div>';
  }

  const previewHint = (res) =>
    'Preview only. The queue was not changed. If applied, the next ' + res.n + ' scan' + (res.n === 1 ? '' : 's') +
    ' would pull ' + res.dests.join(', then ') + '.' + (res.already ? ' FIFO already has them at the front.' : '');

  function palletMeta(p) {
    const rows = p.order.map(function (d) { return p.dests[d]; });
    const boxes = rows.reduce(function (n, r) { return n + (r.boxes || 0); }, 0);
    const bits = [];
    if (p.fromPs) bits.push('PreSort');
    else if (p.fromQa) bits.push('Transship');
    if (p.fromPs && boxes) bits.push(boxes + (boxes === 1 ? ' box' : ' boxes'));
    else if (p.units) bits.push(p.units + ' units');
    if (rows.length) bits.push(rows.length + (rows.length === 1 ? ' place' : ' places'));
    if (p.left != null && p.total != null) bits.push(p.left + ' left');
    return bits.join(' \u00b7 ');
  }

  function palletCard(p) {
    const live = IS_PRESORT && presort && (presort.scanned === p.id || labelId(presort.parent) === p.id);
    const rows = p.order.map(function (d) { return p.dests[d]; });
    rows.sort(function (a, b) {
      const av = a.boxes != null ? a.boxes : a.units;
      const bv = b.boxes != null ? b.boxes : b.units;
      return av - bv;
    });
    let h = paxHead(p.id, palletMeta(p));
    if (!rows.length) return h + '<p class="empty">No places on this pallet yet.</p>';
    rows.forEach(function (r) {
      const small = r.boxes != null && r.boxes > 0 && r.boxes <= STRAGGLER_MAX;
      const mode = live ? 'bump' : IS_PRESORT ? 'look' : 'mark';
      h += arcRow(r, mode, small);
    });
    return h;
  }

  function arcsHTML() {
    let h = '';
    if (notice) h += '<div class="flag bad">' + esc(notice) + '</div>';
    if (hint) h += '<div class="flag">' + esc(hint) + '</div>';

    const cards = buildPallets();
    if (!cards.length) return h + paxHead(null, IS_PRESORT ? 'Open a pallet in PreSort' : 'Scan a pallet in Transship');

    const liveId = currentLiveId();
    cards.forEach(function (p) {
      h += palletCard(p);
      if (liveId && p.id === liveId) h += liveControls();
    });
    return h;
  }

  const currentLiveId = () => (IS_PRESORT && presort ? presort.scanned || labelId(presort.parent) : null);

  // Everything under the live PreSort pallet: locks, the head, the preview,
  // and the bump buttons. Shared by the small panel and the full view.
  function liveControls() {
    let h = '';
    const q = queueParts();
    if (q.details.length && q.children.length && q.details.length !== q.children.length) {
      h += '<div class="flag bad">Queue and details do not match. Bumping is locked.</div>';
    }
    const unknown = liveGroups().filter(function (g) { return !g.dest; });
    if (unknown.length) {
      const n = unknown.reduce(function (s, g) { return s + g.boxes; }, 0);
      h += '<div class="flag">' + n + (n === 1 ? ' box has' : ' boxes have') + ' no place. Those stay put.</div>';
    }
    if (!q.children.length) return h;
    h += headBanner(q.children, q.details);
    h += planBanner(q.children, q.details);
    h += '<div class="acts"><button class="mini bump" data-act="autoplan">Smallest first</button>';
    if (autoPlan) h += '<button class="mini warn" data-act="autoapply">' + (SHADOW ? 'Preview it' : 'Apply') + '</button>';
    const marked = markedInQueue(liveGroups());
    if (marked.length) h += '<button class="mini bump" data-act="bumpmarked">' + (SHADOW ? 'Preview ' : 'Bump ') + marked.length + ' marked</button>';
    if (orderWasBumped()) h += '<button class="mini" data-act="restore">FIFO back</button>';
    if (SHADOW && shadowPlan) h += '<button class="mini" data-act="clearplan">Clear preview</button>';
    h += '</div>';
    if (autoPlan) h += '<div class="flag">Next up: ' + esc(autoPlan.dests.join(' \u2192 ')) + '</div>';
    return h;
  }

  function manifestHTML() {
    const groups = rollup();
    let h = '';

    if (!IS_PRESORT && remote && now() - remote.ts < 900000) {
      h +=
        '<div class="link">PreSort is working <b>' + esc(remote.container || '?') + '</b> \u00b7 ' +
        num(remote.remaining) + ' of ' + num(remote.total) + ' left' +
        (remote.next ? ' \u00b7 next ' + esc(remote.next) : '') + '</div>';
    }

    if (!groups.length) {
      return h + '<p class="empty">Nothing captured yet. Scan a container in TransshipQA and every binding lands here at once \u2014 no scrolling with 1 and 2.</p>';
    }

    const worst = groups.reduce((w, g) => (g.soonest && (!w || g.soonest < w) ? g.soonest : w), null);
    const pending = S.scans.filter((r) => r.hasProcessing || (r.processing && r.processing.count));
    if (pending.length) {
      h += '<div class="flag">' + pending.length + ' container' + (pending.length > 1 ? 's have' : ' has') +
        ' bindings still processing. Those only appear after a second C press \u2014 and Enter fires C too, so a scanner that appends Enter can skip straight past them.</div>';
    }
    const ids = Object.keys(S.hist || {}).filter((k) => ((S.hist[k] || []).length > 1));
    if (ids.length) {
      h += '<p class="sect">Container unit history \u2014 did it actually shed?</p>';
      ids.slice(-6).forEach(function (id) {
        const d = delta(id);
        if (!d) return;
        h += '<div class="q"><span class="qtxt">' + esc(id) + ' \u00b7 ' + d.from + ' \u2192 ' + d.to + '</span>' +
          '<span class="dlt" data-d="' + (d.change < 0 ? 'down' : 'flat') + '">' +
          (d.change === 0 ? 'no change' : (d.change > 0 ? '+' : '') + d.change) + '</span></div>';
      });
    }

    h += '<p class="sect">By destination, soonest cutoff first</p>';
    groups.forEach(function (g) {
      const c = clock(g.soonest, worst);
      h += '<div class="row" data-act="plan" data-dest="' + esc(g.destination) + '">' +
        '<span class="dname">' + esc(g.destination) + '</span>' +
        '<span class="dunits">' + g.units + '</span>' +
        '<span class="dmeta">' + g.lines + ' line' + (g.lines > 1 ? 's' : '') + ' \u00b7 ' +
        g.containers.size + ' container' + (g.containers.size > 1 ? 's' : '') +
        (g.methods.size ? ' \u00b7 ' + esc(Array.from(g.methods).join(', ')) : '') +
        ' \u00b7 ' + esc(fmtLocal(g.soonest)) +
        ' <span class="clock" data-state="' + c.state + '">' + esc(c.label) + '</span></span></div>';
    });
    return h;
  }

  function planHTML() {
    const groups = rollup();
    if (!groups.length) {
      return '<p class="empty">Capture a manifest in TransshipQA first \u2014 the plan checks your cut against real unit counts. Both tools now share one session.</p>';
    }

    let h = '<p class="sect">Tap a destination, then set type, boxes, and units per box</p>';
    groups.forEach(function (g) {
      const sel = entry && entry.dest === g.destination;
      const p = planned(g.destination);
      const left = g.units - p;
      h += '<div class="row" data-act="plan" data-dest="' + esc(g.destination) + '" data-sel="' + (sel ? 'true' : 'false') + '">' +
        '<span class="dname">' + esc(g.destination) + '</span>' +
        '<span class="dunits">' + p + ' / ' + g.units + '</span></div>';

      planFor(g.destination).forEach(function (c, i) {
        const ty = c.type || 'pa';
        h += '<div class="cut"><span class="chip" data-t="' + ty + '">' + ty.toUpperCase() + '</span>' +
          '<span class="cutmath">' + c.boxes + ' \u00d7 ' + c.units + ' = <b>' + c.boxes * c.units + '</b></span>' +
          '<span class="grow"></span>' +
          '<button class="mini go" data-act="toqueue" data-dest="' + esc(g.destination) + '" data-i="' + i + '">+ cut</button>' +
          '<button class="mini" data-act="drop" data-dest="' + esc(g.destination) + '" data-i="' + i + '">Remove</button></div>';
      });

      if (p > 0 || sel) {
        const state = left === 0 ? 'ok' : left < 0 ? 'over' : 'short';
        const msg = left === 0 ? 'balanced' : left < 0 ? Math.abs(left) + ' over manifest' : left + ' units left to cut';
        h += '<div class="bal" data-state="' + state + '">' + msg + '</div>';
      }
    });

    if (entry) {
      const b = entry.boxes || '0';
      const u = entry.units || '0';
      h += '<div class="pad"><div class="padhead"><strong>' + esc(entry.dest) + '</strong>' +
        '<span class="slot" data-on="' + (entry.field === 'boxes') + '" data-act="field" data-f="boxes">' + esc(b) + ' box</span>' +
        '<span class="slot" data-on="' + (entry.field === 'units') + '" data-act="field" data-f="units">' + esc(u) + ' ea</span>' +
        '<span class="grow"></span><span class="cutmath">= ' + Number(b) * Number(u) + '</span></div>' +
        '<div class="types">';
      TYPES.forEach(function (t) {
        h += '<button data-act="type" data-t="' + t[0] + '" data-on="' + (entry.type === t[0]) + '">' + t[0] + 'X \u00b7 ' + t[1] + '</button>';
      });
      h += '</div><div class="keys">';
      '1234567890'.split('').forEach(function (d) {
        h += '<button data-act="key" data-k="' + d + '">' + d + '</button>';
      });
      h += '<button data-act="key" data-k="back">del</button>' +
        '<button data-act="key" data-k="clear">clr</button>' +
        '<button data-act="addcut">add cut</button>' +
        '<button data-act="closepad">close</button></div></div>';
    }
    return h;
  }

  const focusContainer = () => (S.scans.length ? S.scans[S.scans.length - 1].container : null);

  // The one correct next action, given where PreSort actually is right now.
  function pilot(act) {
    const fc = focusContainer();

    if (!IS_PRESORT) {
      return {
        stage: 1,
        label: 'DO THIS IN PRESORT',
        title: fc ? 'Scan ' + fc + ' in' : 'Scan your container in',
        detail:
          'PreSort needs a parent container scanned in before any cut label will bind. Switch to the PreSort tab and scan this container at the Scan Container step.',
      };
    }

    const s = stepId();
    const st = stageOf(s);

    if (st === 1) {
      return {
        stage: 1,
        label: 'PRESORT IS WAITING FOR A CONTAINER',
        title: fc ? 'Scan ' + fc : 'Scan a container',
        detail:
          'Nothing can be cut until a parent is scanned in. Careful here \u2014 at this step a csX scan is read as a PARENT container, not as a cut label.',
      };
    }
    if (st === 2) {
      return {
        stage: 2,
        label: 'BREAKDOWN NOT AUTHORISED YET',
        title: 'Press C to break the pallet down',
        detail: 'PreSort is asking whether to break this container down. B processes a different container instead.',
      };
    }
    if (st === 4) {
      return { stage: 4, label: 'CONTAINER FINISHED', title: 'Press C to continue', detail: presort && presort.message ? presort.message : '' };
    }

    if (!act) {
      return {
        stage: 3,
        label: 'BREAKDOWN LIVE \u2014 CUT QUEUE EMPTY',
        title: 'Nothing queued to cut',
        detail: 'PreSort is ready for labels but your cut queue is clear. Add one from the Plan tab, or work the PreSort queue directly.',
      };
    }

    // The label binds to childContainers[0], NOT to whatever is active in the
    // cut queue. Never print a scan instruction unless the head is proven to
    // match — an unverified arc name next to "scan now" reads as a binding.
    const head = nextChild();
    const virt = s === 'ScanLabelForVirtualCase';

    if (!head) {
      return { stage: 3, label: 'QUEUE EMPTY', title: 'Nothing left on this container', detail: '' };
    }
    if (head.dest && head.dest !== act.dest) {
      return {
        stage: 3,
        block: true,
        wrongDest: head.dest,
        label: 'STOP \u2014 WRONG ARC AT THE HEAD',
        title: 'Next label binds to ' + head.dest + ', not ' + act.dest,
        detail:
          'PreSort hands the label to ' + head.id + '. Scanning now sends your ' + act.type +
          'X to ' + head.dest + '. Use the Queue tab to bring ' + act.dest + ' to the front first.',
      };
    }
    if (!head.dest) {
      return {
        stage: 3,
        block: true,
        label: 'CANNOT VERIFY THE HEAD',
        title: 'Check the Queue tab before scanning',
        detail:
          'The next label binds to ' + head.id + ', but its detail carries no destination I can read, so I cannot confirm it is ' +
          act.dest + '. Open the Queue tab and check before you apply anything.',
      };
    }

    return {
      stage: 3,
      label: virt ? 'SCAN AND APPLY A ' + (act.type + 'X').toUpperCase() : 'SCAN THE EXISTING CASE LABEL',
      title: act.dest + ' \u00b7 box ' + (act.applied.length + 1) + ' of ' + act.boxes,
      detail:
        'Head is ' + head.id + ' \u2014 confirmed ' + head.dest + '. ' +
        act.units + ' units per box \u00b7 ' + act.boxes * act.units + ' total for this cut' +
        (virt ? '' : ' \u2014 this container already exists, so the type is fixed.'),
    };
  }

  // Recon output gets screenshotted and shared, so credential-shaped fields
  // never make it to the screen in the first place.
  const SECRET_KEY = /token|csrf|auth|secret|password|cookie|session[-_]?id|bearer|signature/i;

  function redact(v, depth) {
    depth = depth || 0;
    if (v == null || depth > 4) return v;
    if (Array.isArray(v)) return v.slice(0, 8).map((x) => redact(x, depth + 1));
    if (typeof v !== 'object') return v;
    const out = {};
    Object.keys(v).forEach(function (k) {
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(v[k], depth + 1);
    });
    return out;
  }

  function trunc(v, n) {
    let s;
    try {
      const safeV = redact(v);
      s = typeof safeV === 'string' ? safeV : JSON.stringify(safeV);
    } catch (e) {
      s = String(v);
    }
    if (s == null) return '';
    return s.length > n ? s.slice(0, n) + '\u2026' : s;
  }

  function moveHTML() {
    const act = activeItem();
    const s = stepId();
    let label, title, detail;

    if (!move.source) {
      label = 'STEP 1 \u2014 SOURCE';
      title = 'Scan the source pallet';
      detail = act
        ? 'Queued next: ' + act.dest + ' \u00b7 ' + (act.boxes - act.applied.length) + ' box(es) of ' + act.units + ' still to cut.'
        : 'No cut queued. Build one in the Plan tab if you want this move reconciled automatically.';
    } else if (!move.dest) {
      label = 'STEP 2 \u2014 DESTINATION';
      title = 'Scan the destination pallet';
      detail = 'Source ' + move.source + ' holds ' + move.cases + ' case(s). That is your ceiling on the next screen.';
    } else {
      const want = act ? Math.min(act.boxes - act.applied.length, move.cases) : null;
      label = 'STEP 3 \u2014 QUANTITY';
      title = want != null ? 'Enter ' + want : 'Enter how many cases';
      detail =
        move.source + ' \u2192 ' + move.dest + ' \u00b7 max ' + move.cases +
        (want != null ? ' \u00b7 ' + want + ' matches what is left on ' + act.dest : '');
    }

    let h = '<div class="next" data-stage="' + (move.dest ? 3 : 1) + '">' +
      '<div class="nextlabel">' + esc(label) + '</div>' +
      '<div class="nextid">' + esc(title) + '</div>' +
      '<div class="detail">' + esc(detail) + '</div></div>';

    h += '<div class="mode"><b>No work queue on this tool.</b> The whole session is source, destination and a count, resolved in one POST. There is no order to override here \u2014 the batch already moves the mass in a single call.</div>';

    if (move.log.length) {
      h += '<p class="sect">Moved this session</p>';
      move.log.slice(-10).reverse().forEach(function (m) {
        h += '<div class="q"><span class="qn">' + m.qty + '</span><span class="qtxt">' +
          esc(m.source) + ' \u2192 ' + esc(m.dest) + '</span></div>';
      });
    }
    return h + reconHTML(true);
  }

  function reconHTML(compact) {
    const framework = !!(W.aft && W.aft.jsAjax);
    const step = stepId();
    const sess = W.aft && W.aft.registry ? W.aft.registry.session : null;

    let h = compact ? '' : '<div class="next" data-stage="' + (framework ? 3 : 1) + '">' +
      '<div class="nextlabel">' + (framework ? 'AFT FRAMEWORK DETECTED' : 'NO AFT FRAMEWORK FOUND') + '</div>' +
      '<div class="nextid">' + esc(HOST) + '</div>' +
      '<div class="detail">' +
      (framework
        ? 'aft.jsAjax present \u2014 the existing hook works here unchanged. Active step: ' + esc(step || 'none') + '.'
        : 'This tool is built on something else. The capture hook will not bind and nothing below will populate.') +
      '</div></div>';
    if (compact) h = '';

    if (sess) {
      const keys = Object.keys(sess).filter((k) => k !== 'id');
      const shown = keys.map((k) => (SECRET_KEY.test(k) ? k + ' [redacted]' : k));
      h += '<p class="sect">Session keys</p><div class="q"><span class="qtxt">' + esc(shown.join(', ') || '(empty)') + '</span></div>';
      // Any array on the session is a candidate work queue — that is exactly
      // what childContainers turned out to be in PreSort.
      const arrays = keys.filter((k) => Array.isArray(sess[k]));
      if (arrays.length) {
        h += '<p class="sect">Arrays on session \u2014 candidate work queues</p>';
        arrays.forEach(function (k) {
          h += '<div class="q"><span class="qn">' + sess[k].length + '</span><span class="qtxt"><b>' + esc(k) + '</b> \u2014 ' +
            esc(trunc(sess[k][0], 160)) + '</span></div>';
        });
      }
    }

    if (recon.scripts.length) {
      h += '<p class="sect">Scripts loaded</p>';
      recon.scripts.forEach(function (s) {
        h += '<div class="q"><span class="qtxt">' + esc(s) + '</span></div>';
      });
    }

    if (!recon.calls.length) {
      return h + '<p class="empty">No calls captured yet. Work the tool normally and every endpoint you touch lands here with its request and response shape.</p>';
    }

    h += '<p class="sect">Endpoints captured</p>';
    recon.calls.slice().sort((a, b) => b.ts - a.ts).forEach(function (c) {
      h += '<div class="row" data-act="noop"><span class="dname">' + esc(c.path) + '</span>' +
        '<span class="dunits">' + c.n + (c.fails ? ' / ' + c.fails + '\u2715' : '') + '</span>' +
        '<span class="dmeta"><b>req</b> ' + esc(c.reqKeys.join(', ') || '\u2014') + '</span>' +
        '<span class="dmeta"><b>res</b> ' + esc(c.resKeys.join(', ') || '\u2014') + '</span>' +
        '<span class="dmeta">' + esc(trunc(c.res || c.req, 320)) + '</span></div>';
    });
    return h;
  }

  function cutHTML() {
    const act = activeItem();
    const p = pilot(act);

    let h = '<div class="stages">';
    [[1, 'Scan container'], [2, 'Break down'], [3, 'Apply labels']].forEach(function (s) {
      h += '<div class="stage" data-on="' + (p.stage === s[0]) + '" data-done="' + (p.stage > s[0]) + '">' + s[0] + '. ' + s[1] + '</div>';
    });
    h += '</div>';

    h += '<div class="next" data-stage="' + p.stage + '" data-block="' + (p.block ? 'true' : 'false') + '">' +
      '<div class="nextlabel">' + esc(p.label) + '</div>' +
      '<div class="nextid">' + esc(p.title) + '</div>' +
      (p.detail ? '<div class="detail">' + esc(p.detail) + '</div>' : '') + '</div>';

    if (p.wrongDest && act) {
      h += '<div class="fixrow">' +
        (override
          ? '<button class="warn" data-act="promote" data-dest="' + esc(act.dest) + '">Bring ' + esc(act.dest) + ' to front</button>'
          : '<button data-act="goqueue">Open Queue tab to fix order</button>') +
        '</div>';
    }
    if (notice) h += '<div class="flag bad">' + esc(notice) + '</div>';

    if (!S.queue.length) {
      return h + '<p class="empty">Cut queue is empty. Build a cut in the Plan tab, then hit <b>+ cut</b> to send it here. Labels you apply in PreSort check items off on their own.</p>';
    }

    const unver = [];
    (S.queue || []).forEach((it) => (it.applied || []).forEach((a) => { if (!a.verified) unver.push(a.label); }));
    if (unver.length) {
      h += '<div class="flag">' + unver.length + ' applied label(s) not yet verified. A 200 from PreSort means the call was accepted, not that product moved. Scan ' +
        esc(unver.slice(-3).join(', ')) + ' in TransshipQA to confirm the units actually landed.</div>';
    }

    if (S.orphans && S.orphans.length) {
      h += '<div class="flag bad">' + S.orphans.length + ' label(s) bound to a destination that was not in your cut queue: ' +
        esc(S.orphans.slice(-4).map((o) => o.label + ' \u2192 ' + o.dest).join(', ')) + '</div>';
    }

    h += '<p class="sect">Cut queue \u2014 tap an item to make it active</p>';
    S.queue.forEach(function (it) {
      const done = isDone(it);
      const on = act && act.id === it.id;
      h += '<div class="row" data-act="setactive" data-id="' + it.id + '" data-sel="' + (on ? 'true' : 'false') + '">' +
        '<span class="dname">' + (done ? '\u2713 ' : '') + esc(it.dest) +
        ' <span class="chip" data-t="' + it.type + '">' + it.type.toUpperCase() + '</span></span>' +
        '<span class="dunits">' + it.applied.length + ' / ' + it.boxes + '</span>' +
        '<span class="dmeta">' + it.boxes + ' \u00d7 ' + it.units + ' = ' + it.boxes * it.units + ' units</span></div>';

      it.applied.forEach(function (a) {
        const v = a.verified;
        let state, mark;
        if (!v) {
          state = 'unverified';
          mark = '?';
        } else if (v.empty) {
          state = 'empty';
          mark = '\u2715';
        } else if (v.wrongDest) {
          state = 'empty';
          mark = '\u26a0';
        } else {
          state = 'ok';
          mark = '\u2713';
        }
        h += '<div class="q" data-v="' + state + '"><span class="qn">' + mark + '</span>' +
          (a.type ? '<span class="chip" data-t="' + a.type + '">' + a.type.toUpperCase() + '</span>' : '') +
          '<span class="qtxt">' + esc(a.label) +
          (a.dest ? ' \u2192 ' + esc(a.dest) : '') +
          (a.mismatch ? ' \u26a0 planned ' + esc(it.dest) : '') +
          (v
            ? v.empty
              ? ' \u2014 VERIFIED EMPTY, nothing moved'
              : ' \u2014 verified ' + v.units + 'u' + (v.dests.length ? ' \u2192 ' + esc(v.dests.join(',')) : '')
            : ' \u2014 unverified, scan it in TransshipQA') +
          '</span></div>';
      });

      if (on || done) {
        h += '<div class="cut"><span class="grow"></span>' +
          '<button class="mini" data-act="undoapply" data-id="' + it.id + '">Undo last</button>' +
          '<button class="mini" data-act="unqueue" data-id="' + it.id + '">Remove</button></div>';
      }
    });
    return h;
  }

  function queueHTML() {
    if (!IS_PRESORT) {
      const ps = presortPallet();
      if (!ps) return paxHead(null, 'Scan order shows up once PreSort has the pallet');
      const boxes = (ps.arcs || []).reduce(function (n, a) { return n + (a.boxes || 0); }, 0);
      const meta = 'PreSort \u00b7 ' + (ps.arcs || []).length + ' places' + (boxes ? ' \u00b7 ' + boxes + ' boxes' : '');
      return paxHead(ps.id, meta) + '<p class="empty">The scan order is on the PreSort page.</p>';
    }

    const q = queueParts();
    const pax = presort && (presort.scanned || labelId(presort.parent));
    if (!q.children.length) return paxHead(pax, 'Scan order shows up with the breakdown');

    let h = paxHead(pax, q.children.length + ' in scan order');
    if (notice) h += '<div class="flag bad">' + esc(notice) + '</div>';
    if (hint) h += '<div class="flag">' + esc(hint) + '</div>';
    if (presort && presort.reordered) {
      h += '<div class="flag">A scan failed earlier. PreSort pushed that box to the back, so this is the live order.</div>';
    }
    if (q.details.length && q.details.length !== q.children.length) {
      h += '<div class="flag bad">Queue and details do not match. Bumping is locked until that clears.</div>';
    }

    h += headBanner(q.children, q.details);
    h += planBanner(q.children, q.details);
    if (orderWasBumped()) h += '<div class="batch"><button data-act="restore">Put FIFO back</button></div>';

    const shown = Math.min(q.children.length, 40);
    h += '<p class="sect">Scan order — ' + q.children.length + ' left</p>';
    for (let i = 0; i < shown; i++) {
      const dest = q.details[i] ? detailDest(q.details[i]) : null;
      h += '<div class="q"><span class="qn">' + (i + 1) + '</span><span class="qtxt">' +
        (dest ? '<b>' + esc(dest) + '</b> · ' : '') + esc(q.children[i]) + '</span></div>';
    }
    if (q.children.length > shown) {
      h += '<p class="lead">' + (q.children.length - shown) + ' more behind these, still in FIFO.</p>';
    }

    if (SHADOW && shadowPlan && shadowPlan.pallet === pax) {
      const p = planFront(shadowPlan.dests, q.children, q.details.length ? q.details : null);
      if (!p.error) {
        h += '<p class="sect">Preview order — not applied. PreSort still scans the list above.</p>';
        const m = Math.min(p.children.length, 40);
        for (let i = 0; i < m; i++) {
          const dest = p.details[i] ? detailDest(p.details[i]) : null;
          h += '<div class="q"><span class="qn">' + (i + 1) + '</span><span class="qtxt">' +
            (dest ? '<b>' + esc(dest) + '</b> · ' : '') + esc(p.children[i]) + '</span></div>';
        }
      }
    }

    if (presort && presort.log.length) {
      h += '<p class="sect">Applied this pallet</p>';
      presort.log.slice(-8).reverse().forEach(function (l) {
        h += '<div class="q"><span class="qn">' + (l.failed ? '\u2715' : '\u2713') + '</span>' +
          (l.dest ? '<span class="qtxt"><b>' + esc(l.dest) + '</b> · ' + esc(l.label) + '</span>' : '<span class="qtxt">' + esc(l.label) + '</span>') +
          '</div>';
      });
    }
    return h;
  }

  const clockTime = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  function shCell(name, j) {
    return '<div class="shc" data-s="' + j.s + '"><b>' + name + '</b>' +
      j.t.map(function (x) { return esc(x); }).join('<br>') + '</div>';
  }

  function shadowRow(e) {
    const j = judge(e);
    let h = '<div class="sh" data-act="shopen" data-id="' + esc(e.id) + '">' +
      '<div class="shtop"><span class="dname">' + esc(e.label || '(no label)') + '</span><span class="grow"></span>' +
      '<span class="tally">' + esc(clockTime(e.ts)) + ' · ' + (e.kind === 'updateVirtualContainer' ? 'virtual' : 'case') + '</span></div>' +
      '<div class="shgrid">' + shCell('PREDICTED', j.pred) + shCell('SENT', j.sent) + shCell('SERVER', j.server) + shCell('QA RESCAN', j.qa) + '</div>';
    if (e.flags && e.flags.length) h += '<div class="shflags">' + esc(e.flags.join(' · ')) + '</div>';
    if (shadowOpen === e.id) {
      const raw = {
        pallet: e.pallet, step: e.step, via: e.via, tab: e.tab,
        predicted: e.pred, preview: e.plan, sent: e.sent, liveAtSend: e.live,
        request: e.req, response: e.res, pageHandler: e.aft,
      };
      let s = JSON.stringify(raw, null, 2);
      if (s.length > 8000) s = s.slice(0, 8000) + '\n… export the log for the rest';
      h += '<div class="json">' + esc(s) + '</div>';
    }
    return h + '</div>';
  }

  function shadowHTML() {
    let h = '<div class="mode" data-free="true"><b>' + (SHADOW ? 'Shadow mode.' : 'Live mode — the queue CAN be reordered.') + '</b> ' +
      (SHADOW ? 'The PreSort queue is read-only; Preview shows an order without applying it. ' : '') +
      'Each scan is checked four ways: what the queue said was next, what the request sent, what the server answered, and what TransshipQA found on the rescan.</div>';
    if (notice) h += '<div class="flag bad">' + esc(notice) + '</div>';

    const list = shadowLog.filter(function (e) { return e.ts >= shadowCleared; });
    if (!list.length) {
      return h + '<p class="empty">' + (IS_PRESORT
        ? 'No scans logged yet. Apply labels in PreSort as normal and each one lands here.'
        : 'No PreSort scans logged yet. They show up here from the PreSort tab. Rescan applied labels here to fill the QA column.') + '</p>';
    }

    const st = shadowStats(list);
    const v = shadowVerdict(st);
    h += '<div class="' + v.cls + '">' + esc(v.text) + '</div>';

    const rows = [
      ['Scans logged', st.n + (st.pallet ? ' · ' + st.pallet + ' this pallet' : '')],
      ['Named the predicted head', st.onHead + ' / ' + st.withId],
      ['Sent detail identical to queue entry', st.detailSame + ' / ' + st.compared],
      ['Detail names its own container', st.carries + ' / ' + st.withId],
      ['Server echoes the container id', st.echo + ' / ' + st.answered],
      ['Failed scans', String(st.failed)],
      ['QA rescans', st.qaOk + ' ok · ' + st.qaBad + ' wrong or empty · ' + st.qaWait.length + ' pending'],
    ];
    h += '<div class="stat">' + rows.map(function (r) { return '<span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b>'; }).join('') + '</div>';
    if (st.qaWait.length) {
      h += '<div class="flag">Rescan in TransshipQA to close these out: ' + esc(st.qaWait.slice(-6).join(', ')) + '</div>';
    }
    h += '<div class="acts"><button class="mini go" data-act="shexport">Export log (JSON)</button>' +
      '<button class="mini danger" data-act="shclear">Clear log</button></div>';

    h += '<p class="sect">Latest scans — tap one for the raw request and response</p>';
    list.slice(-25).reverse().forEach(function (e) { h += shadowRow(e); });
    return h;
  }

  function shadowVerdict(st) {
    if (st.offHead) {
      return { cls: 'flag bad', text: st.offHead + ' of ' + st.withId + ' requests named a container other than the predicted head. Bump assumes the head is what binds, so that model is wrong here. Leave SHADOW on.' };
    }
    if (!st.withId) {
      return { cls: 'flag', text: 'No request has carried a container id under ' + SENT_KEYS.join(', ') + '. Open a row and read the raw request to find the field that names the child.' };
    }
    if (st.qaBad) {
      return { cls: 'flag bad', text: st.qaBad + ' rescanned label' + (st.qaBad === 1 ? '' : 's') + ' did not show the expected ARC in TransshipQA. Open those rows before trusting anything else here.' };
    }
    if (st.qaOk >= SHADOW_SAMPLE && st.detailSame === st.compared) {
      return { cls: 'flag ok', text: 'All ' + st.onHead + ' requests named the predicted head with its own detail, and ' + st.qaOk + ' QA rescans confirmed the ARC. That is evidence, not proof: confirm with the PreSort owners before turning SHADOW off.' };
    }
    return {
      cls: 'flag',
      text: 'So far all ' + st.onHead + ' requests named the predicted head' +
        (st.compared > st.detailSame ? ', but ' + (st.compared - st.detailSame) + ' sent a detail that differs from the queue entry' : '') +
        '. ' + st.qaOk + ' of ' + SHADOW_SAMPLE + ' QA-confirmed rescans. Keep going across several pallets, and include at least one failed scan.',
    };
  }

  // ------------------------------------------------------------- full view
  // Same data and actions as the small panel, laid out for a docked sheet:
  // tables instead of stacked rows, panes side by side, scroll per pane.
  // Still no inputs and no focus: the scanner keeps the keyboard.

  const ICON_WIDE = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const ICON_SMALL = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M13.5 6.5h-4v-4M9.5 6.5 14 2M2.5 9.5h4v4M6.5 9.5 2 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const isWide = () => !!ui && ui.getAttribute('data-wide') === 'true';
  const yn = (v) => (v === true ? 'yes' : v === false ? 'no' : '—');

  function panel(title, sub, body, key, tools) {
    return '<div class="panel"><div class="phead"><span class="ptitle">' + esc(title) + '</span>' +
      (sub ? '<span class="dim">' + esc(sub) + '</span>' : '') + '<span class="grow"></span>' + (tools || '') + '</div>' +
      '<div class="pbody" data-scroll="' + esc(key) + '">' + body + '</div></div>';
  }

  function topFlags() {
    let h = '';
    if (notice) h += '<div class="flag bad">' + esc(notice) + '</div>';
    if (hint) h += '<div class="flag">' + esc(hint) + '</div>';
    return h;
  }

  // One table per pallet: every ARC with its box count drawn to scale, the
  // QA ship-by where TransshipQA has seen it, and the row's action.
  function arcTable(p, mode) {
    const rows = p.order.map(function (d) { return p.dests[d]; });
    rows.sort(function (a, b) {
      const av = a.boxes != null ? a.boxes : a.units;
      const bv = b.boxes != null ? b.boxes : b.units;
      return av - bv || String(a.dest).localeCompare(String(b.dest));
    });
    if (!rows.length) return '<p class="empty">No places on this pallet yet.</p>';
    const man = manifestByDest();
    const max = Math.max.apply(null, rows.map(function (r) { return r.boxes || 0; }).concat([1]));
    const worst = rows.reduce(function (w, r) {
      const s = man[r.dest] && man[r.dest].soonest;
      return s && (!w || s < w) ? s : w;
    }, null);
    let h = '<table class="t"><thead><tr><th>ARC</th><th class="num">Boxes</th><th></th><th class="num">Units</th>' +
      '<th title="Soonest need-to-ship across every TransshipQA scan for this ARC">QA ship-by</th><th></th></tr></thead><tbody>';
    rows.forEach(function (r) {
      const small = r.boxes != null && r.boxes > 0 && r.boxes <= STRAGGLER_MAX;
      const marked = (S.pulls || []).indexOf(r.dest) !== -1;
      const soon = man[r.dest] && man[r.dest].soonest;
      const c = clock(soon, worst);
      h += '<tr data-small="' + small + '">' +
        '<td><span class="arcname">' + esc(r.dest) + '</span>' +
        (small ? ' <span class="chip" data-t="pa">SMALL</span>' : '') + (marked ? ' <span class="chip">MARKED</span>' : '') + '</td>' +
        '<td class="num">' + (r.boxes != null ? r.boxes : '<span class="dim">—</span>') + '</td>' +
        '<td>' + (r.boxes != null ? '<div class="track"><div class="fill" data-small="' + small + '" data-pct="' + Math.round((r.boxes / max) * 100) + '"></div></div>' : '') + '</td>' +
        '<td class="num">' + (r.units || '<span class="dim">—</span>') + '</td>' +
        '<td>' + (soon ? esc(fmtLocal(soon)) + ' <span class="clock" data-state="' + c.state + '">' + esc(c.label) + '</span>' : '<span class="dim">—</span>') + '</td>' +
        '<td class="num">' + arcButton(r, mode) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  function arcsWideHTML() {
    const cards = buildPallets();
    let h = '<div class="wv"><div class="wscroll" data-scroll="w-pull">';
    const flags = topFlags();
    if (flags) h += '<div class="wtop">' + flags + '</div>';
    if (!cards.length) {
      return h + '<div class="psec">' + paxHead(null, IS_PRESORT ? 'Open a pallet in PreSort' : 'Scan a pallet in Transship') + '</div></div></div>';
    }
    const liveId = currentLiveId();
    cards.forEach(function (p) {
      const live = !!liveId && p.id === liveId;
      const mode = live ? 'bump' : IS_PRESORT ? 'look' : 'mark';
      h += '<div class="psec">' + paxHead(p.id, palletMeta(p)) +
        '<div class="pgrid' + (live ? '' : ' one') + '"><div>' + arcTable(p, mode) + '</div>' +
        (live ? '<div class="pside">' + liveControls() + '</div>' : '') + '</div></div>';
    });
    return h + '</div></div>';
  }

  // livePos marks where each box sits in the live queue, so the preview can
  // show what moved up and from where.
  function orderTable(children, details, livePos) {
    const n = Math.min(children.length, 300);
    let h = '<table class="t"><thead><tr><th class="num w-n">#</th><th>ARC</th><th>Box</th>' +
      (livePos ? '<th class="num">Moved</th>' : '') + '</tr></thead><tbody>';
    for (let i = 0; i < n; i++) {
      const dest = details && details[i] ? detailDest(details[i]) : null;
      const was = livePos ? livePos[labelId(children[i]) || String(children[i])] : null;
      const dir = livePos && was != null && was !== i ? (was > i ? 'up' : 'down') : '';
      h += '<tr' + (dir === 'up' ? ' data-moved="up"' : '') + '><td class="num dim">' + (i + 1) + '</td>' +
        '<td>' + (dest ? '<span class="arcname">' + esc(dest) + '</span>' : '<span class="dim">no ARC</span>') + '</td>' +
        '<td class="mono">' + esc(children[i]) + '</td>' +
        (livePos ? '<td class="num">' + (dir ? '<span class="' + dir + '">' + (dir === 'up' ? '↑' : '↓') + ' from #' + (was + 1) + '</span>' : '<span class="dim">—</span>') + '</td>' : '') +
        '</tr>';
    }
    if (children.length > n) {
      h += '<tr><td colspan="' + (livePos ? 4 : 3) + '" class="dim">' + (children.length - n) + ' more behind these</td></tr>';
    }
    return h + '</tbody></table>';
  }

  function appliedTable() {
    const log = (presort && presort.log) || [];
    if (!log.length) return '<p class="empty">Nothing applied on this pallet yet.</p>';
    let h = '<table class="t"><thead><tr><th class="w-time">Time</th><th>Label</th><th>ARC</th><th class="num">Result</th></tr></thead><tbody>';
    log.slice().reverse().forEach(function (l) {
      h += '<tr><td class="dim mono">' + esc(clockTime(l.ts)) + '</td><td class="mono">' + esc(l.label) + '</td>' +
        '<td>' + (l.dest ? '<span class="arcname">' + esc(l.dest) + '</span>' : '<span class="dim">—</span>') + '</td>' +
        '<td class="num">' + (l.failed ? '<span class="g" data-s="wait">failed</span>' : '<span class="dim">accepted</span>') + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  function queueWideHTML() {
    if (!IS_PRESORT) return '<div class="wv"><div class="wscroll" data-scroll="w-order">' + queueHTML() + '</div></div>';
    const q = queueParts();
    const pax = currentPallet();
    if (!q.children.length) return '<div class="wv">' + paxHead(pax, 'Scan order shows up with the breakdown') + '</div>';

    let h = '<div class="wv">' + paxHead(pax, q.children.length + ' in scan order') + '<div class="wtop">' + topFlags();
    if (presort && presort.reordered) h += '<div class="flag">A scan failed earlier. PreSort pushed that box to the back, so this is the live order.</div>';
    if (q.details.length && q.details.length !== q.children.length) h += '<div class="flag bad">Queue and details do not match. Bumping is locked until that clears.</div>';
    h += '<div class="wrow">' + headBanner(q.children, q.details) + planBanner(q.children, q.details) + '</div>';
    if (orderWasBumped()) h += '<div class="tools"><button data-act="restore">Put FIFO back</button></div>';
    h += '</div>';

    const plan = SHADOW && shadowPlan && shadowPlan.pallet === pax ? planFront(shadowPlan.dests, q.children, q.details.length ? q.details : null) : null;
    h += '<div class="wsplit">' + panel('Live order', q.children.length + ' left · what PreSort scans next', orderTable(q.children, q.details, null), 'w-live');
    if (plan && !plan.error) {
      const livePos = {};
      q.children.forEach(function (c, i) { livePos[labelId(c) || String(c)] = i; });
      h += panel('Preview — not applied', 'next ' + plan.n + ' would be ' + plan.dests.join(', '), orderTable(plan.children, plan.details, livePos), 'w-preview',
        '<button class="mini" data-act="clearplan">Clear</button>');
    }
    h += panel('Applied this pallet', ((presort && presort.log) || []).length + ' scans', appliedTable(), 'w-applied');
    return h + '</div></div>';
  }

  function cvCell(r) {
    return '<td><div class="cv" data-s="' + r.s + '"><b>' + esc(r.t[0]) + '</b>' +
      (r.t.length > 1 ? '<span>' + esc(r.t.slice(1).join(' · ')) + '</span>' : '') + '</div></td>';
  }

  function shadowIsProblem(e) {
    const j = judge(e);
    return [j.pred, j.sent, j.server, j.qa].some(function (r) { return r.s === 'bad'; }) || j.sent.s === 'wait' ||
      (e.flags || []).some(function (f) { return f !== 'label already logged'; });
  }

  function shadowIsPending(e) {
    const j = judge(e);
    return j.qa.s === 'wait' && j.server.s !== 'bad';
  }

  function logTable(list) {
    if (!list.length) return '<p class="empty">Nothing matches this filter.</p>';
    let h = '<table class="t fixed"><thead><tr><th class="w-time">Time</th><th class="w-label">Label</th>' +
      '<th>Predicted</th><th>Sent</th><th>Server</th><th>QA rescan</th></tr></thead><tbody>';
    list.slice().reverse().forEach(function (e) {
      const j = judge(e);
      const flags = e.flags || [];
      h += '<tr data-act="shopen" data-id="' + esc(e.id) + '" data-sel="' + (shadowOpen === e.id) + '">' +
        '<td class="dim mono">' + esc(clockTime(e.ts)) + '</td>' +
        '<td><b class="mono">' + esc(e.label || '(no label)') + '</b>' +
        (flags.length ? '<div class="flagline">' + esc(flags[0]) + (flags.length > 1 ? ' +' + (flags.length - 1) : '') + '</div>' : '') + '</td>' +
        cvCell(j.pred) + cvCell(j.sent) + cvCell(j.server) + cvCell(j.qa) + '</tr>';
    });
    return h + '</tbody></table>';
  }

  function statCards(st) {
    const cards = [
      [st.n, null, 'scans logged' + (st.pallet ? ', ' + st.pallet + ' this pallet' : ''), 'none'],
      [st.onHead, st.withId, 'named the predicted head', st.offHead ? 'bad' : st.withId ? 'ok' : 'wait'],
      [st.detailSame, st.compared, 'detail identical to the queue entry', st.compared > st.detailSame ? 'wait' : st.compared ? 'ok' : 'none'],
      [st.carries, st.withId, 'detail names its own container', 'none'],
      [st.echo, st.answered, 'server echoes the container id', 'none'],
      [st.failed, null, 'failed scans', 'none'],
      [st.qaOk, SHADOW_SAMPLE, 'QA-confirmed rescans (goal ' + SHADOW_SAMPLE + ')', st.qaOk >= SHADOW_SAMPLE ? 'ok' : 'none'],
      [st.qaBad, null, 'QA wrong or empty', st.qaBad ? 'bad' : 'none'],
    ];
    return '<div class="cards">' + cards.map(function (c) {
      return '<div class="card" data-s="' + c[3] + '"><div class="big">' + c[0] + (c[1] != null ? '<small> / ' + c[1] + '</small>' : '') + '</div>' +
        '<div class="lbl">' + esc(c[2]) + '</div></div>';
    }).join('') + '</div>';
  }

  function paneJson(e, full) {
    const raw = e === null ? null
      : shadowPane === 'request' ? e.req
      : shadowPane === 'response' ? e.res
      : {
        pallet: e.pallet, step: e.step, via: e.via, tab: e.tab,
        predicted: e.pred, preview: e.plan, sent: e.sent, liveAtSend: e.live,
        request: e.req, response: e.res, pageHandler: e.aft,
      };
    let s = raw == null ? 'Nothing captured yet.' : JSON.stringify(raw, null, 2);
    if (!full && s.length > 40000) s = s.slice(0, 40000) + '\n… copy or export for the rest';
    return s;
  }

  function rcard(title, g, value, rows) {
    return '<div class="rcard" data-s="' + g.s + '"><h4>' + title + '</h4><div class="rv">' + esc(value) + '</div>' +
      (g.t.length > 1 ? '<div class="rsub">' + esc(g.t.slice(1).join(' · ')) + '</div>' : '') +
      '<dl>' + rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl></div>';
  }

  function detailPanel(list) {
    const e = shadowOpen ? list.filter(function (x) { return x.id === shadowOpen; })[0] : null;
    if (!e) return panel('Scan detail', '', '<p class="empty">Pick a scan in the log to see all four readings and the raw request and response.</p>', 'w-detail');
    const j = judge(e);
    const p = e.pred || {};
    const s = e.sent || {};
    const r = e.res;
    const hit = e.label ? qaSeen[normId(e.label)] : null;
    const want = s.dest || p.dest;
    const src = p.src === 'enter' ? 'at the Enter key' : p.src === 'settled' ? 'between scans' : p.src === 'at-send' ? 'at send (late)' : String(p.src || '—');

    let qaValue;
    let qaRows;
    if (j.qa.t[0] === 'n/a') {
      qaValue = 'n/a';
      qaRows = [['Why', 'this attempt failed, so it bound nothing']];
    } else if (!hit || hit.ts < e.ts) {
      qaValue = 'not rescanned yet';
      qaRows = [['Expected', want || '—'], ['To close it', 'scan ' + (e.label || 'the label') + ' in TransshipQA']];
    } else {
      qaValue = hit.units + ' units';
      qaRows = [['ARCs', (hit.dests || []).join(', ') || 'none listed'], ['Expected', want || '—'], ['Rescanned', clockTime(hit.ts)]];
    }

    let b = '<div class="dhead"><div class="dtitle mono">' + esc(e.label || '(no label)') + '</div><div class="dsub">' +
      esc([clockTime(e.ts), e.kind === 'updateVirtualContainer' ? 'virtual case' : 'existing case', 'pallet ' + (e.pallet || '?'), 'step ' + (e.step || '?'), 'via ' + e.via].join(' · ')) +
      '</div></div>';
    if (e.flags && e.flags.length) {
      b += '<div class="dflags">' + e.flags.map(function (f) { return '<span class="g" data-s="wait">' + esc(f) + '</span>'; }).join('') + '</div>';
    }
    b += '<div class="rd">' +
      rcard('PREDICTED', j.pred, p.id || 'no queue view', [
        ['ARC', p.dest || 'none readable'],
        ['Copied', src + (p.age != null ? ', ' + Math.round(p.age) + ' ms before send' : '')],
        ['Queue', (p.len || 0) + ' boxes' + (p.remaining != null ? ', server count ' + p.remaining : '')],
        ['Preview head', e.plan ? e.plan.dest || e.plan.error || '—' : 'no preview'],
      ]) +
      rcard('SENT', j.sent, s.id || 'no containerId', [
        ['Field', s.key || 'none of ' + SENT_KEYS.join(', ')],
        ['Queue position', s.idx > -1 ? '#' + (s.idx + 1) + (s.idx === 0 ? ' (head)' : '') : 'not in queue'],
        ['ARC', s.dest || '—'],
        ['Detail identical', yn(s.detailSame)],
        ['Detail names it', yn(s.detailCarriesId)],
      ]) +
      rcard('SERVER', j.server, r ? 'HTTP ' + r.status : e.aft ? 'body not seen' : 'waiting', [
        ['Time', r && r.ms != null ? r.ms + ' ms' : '—'],
        ['Page handler', e.aft ? (e.aft.ok ? 'success' : 'fail') : '—'],
        ['Error in body', (r && r.appError) || 'none'],
        ['Echoes id / label / ARC', r ? [yn(r.echoesId), yn(r.echoesLabel), yn(r.echoesDest)].join(' / ') : '—'],
      ]) +
      rcard('QA RESCAN', j.qa, qaValue, qaRows) +
      '</div>';
    b += '<div class="jsonbar"><div class="seg">' +
      [['request', 'Request'], ['response', 'Response'], ['all', 'Everything']].map(function (t) {
        return '<button data-act="shpane" data-p="' + t[0] + '" data-on="' + (shadowPane === t[0]) + '">' + t[1] + '</button>';
      }).join('') + '</div><span class="grow"></span><button class="mini" data-act="shcopy">Copy</button></div>' +
      '<div class="wjson" data-scroll="w-json-' + esc(e.id) + '-' + shadowPane + '">' + esc(paneJson(e)) + '</div>';
    return panel('Scan detail', '', b, 'w-detail-' + e.id);
  }

  function shadowWideHTML() {
    const list = shadowLog.filter(function (e) { return e.ts >= shadowCleared; });
    // The column headers say what the four readings are; only live mode needs a banner.
    let h = '<div class="wv"><div class="wtop">' +
      (SHADOW ? '' : '<div class="flag bad"><b>Live mode.</b> The queue CAN be reordered.</div>') +
      topFlags();
    if (!list.length) {
      return h + '</div><p class="empty">' + (IS_PRESORT
        ? 'No scans logged yet. Apply labels in PreSort as normal and each one lands here.'
        : 'No PreSort scans logged yet. They show up here from the PreSort tab. Rescan applied labels here to fill the QA column.') + '</p></div>';
    }
    const st = shadowStats(list);
    const v = shadowVerdict(st);
    h += '<div class="' + v.cls + '">' + esc(v.text) + '</div>' + statCards(st);
    if (st.qaWait.length) {
      h += '<div class="flag">Rescan in TransshipQA to close these out: ' + esc(st.qaWait.slice(-10).join(', ')) +
        (st.qaWait.length > 10 ? ' and ' + (st.qaWait.length - 10) + ' more' : '') + '</div>';
    }
    h += '</div>';

    const counts = {
      all: list.length,
      problems: list.filter(shadowIsProblem).length,
      pending: list.filter(shadowIsPending).length,
    };
    const shown = shadowFilter === 'problems' ? list.filter(shadowIsProblem)
      : shadowFilter === 'pending' ? list.filter(shadowIsPending) : list;
    const seg = '<div class="seg">' + [['all', 'All'], ['problems', 'Problems'], ['pending', 'QA pending']].map(function (f) {
      return '<button data-act="shfilter" data-f="' + f[0] + '" data-on="' + (shadowFilter === f[0]) + '">' + f[1] + ' ' + counts[f[0]] + '</button>';
    }).join('') + '</div>';
    const tools = seg + '<button class="mini go" data-act="shexport">Export</button><button class="mini danger" data-act="shclear">Clear</button>';
    h += '<div class="wsplit" data-cols="log">' + panel('Scan log', '', logTable(shown), 'w-log', tools) + detailPanel(list) + '</div>';
    return h + '</div>';
  }

  function compactView() {
    return view === 'move' ? moveHTML()
      : view === 'recon' ? reconHTML(false)
      : view === 'manifest' ? manifestHTML()
      : view === 'plan' ? planHTML()
      : view === 'cut' ? cutHTML()
      : view === 'arcs' ? arcsHTML()
      : view === 'shadow' ? shadowHTML()
      : queueHTML();
  }

  function wideView() {
    if (view === 'arcs') return arcsWideHTML();
    if (view === 'queue') return queueWideHTML();
    if (view === 'shadow') return shadowWideHTML();
    return '<div class="wv"><div class="wscroll" data-scroll="w-' + view + '">' + compactView() + '</div></div>';
  }

  function copyText(s) {
    safe(function () {
      const nav = W.navigator || navigator;
      if (!nav.clipboard || !nav.clipboard.writeText) {
        notice = 'Copy is not available here. Use Export instead.';
        render();
        return;
      }
      nav.clipboard.writeText(s).then(function () {
        hint = 'Copied to the clipboard.';
        render();
      }, function () {
        notice = 'The browser blocked the copy. Use Export instead.';
        render();
      });
    }, 'copy');
  }

  function render() {
    if (!ui) return;
    safe(function () {
      const cards = IS_MOVE ? [] : buildPallets();
      const top = cards[0];
      const places = top ? top.order.length : 0;
      const wide = isWide();
      ui.setAttribute('data-armed', override ? 'true' : 'false');

      let h = '<div class="bar" data-act="toggle"><span class="mark">TRANSSHIP KNIFE</span>' +
        '<span class="ver">' + esc(STAGE + ' v' + VERSION) + '</span>' +
        (SHADOW ? '<span class="chip" data-t="cs">SHADOW</span>' : '') +
        (places ? '<span class="tally">' + places + (places === 1 ? ' place' : ' places') + '</span>' : '') +
        '<span class="grow"></span><span class="tally">' + APP_LABEL + '</span>' +
        '<button class="icon" data-act="wide" title="' + (wide ? 'Back to the small panel' : 'Open the full view') + '">' +
        (wide ? ICON_SMALL : ICON_WIDE) + '</button></div>';

      h += '<div class="tabs">';
      const tabs = IS_MOVE
        ? [['move', 'Move'], ['manifest', 'Manifest'], ['plan', 'Plan'], ['cut', 'Cut']]
        : [['arcs', 'Pull'], ['queue', 'Order'], ['shadow', 'Shadow']];
      tabs.forEach(function (t) {
        const badge = t[0] === 'cut' && pending().length ? ' ' + pending().length : '';
        h += '<div class="tab" data-on="' + (view === t[0]) + '" data-act="view" data-v="' + t[0] + '">' + t[1] + badge + '</div>';
      });
      // In the full view each pane scrolls itself; in the small panel the body does.
      h += '</div><div class="body"' + (wide ? '' : ' data-scroll="c-' + view + '"') + '>';
      h += wide ? wideView() : compactView();
      h += '</div><div class="foot"><button data-act="export">Export TSV</button>' +
        '<span class="grow"></span><button data-act="clear" class="danger">Clear session</button></div>';

      // Every render replaces the panel, and renders fire on every scan. Carry
      // each scroll position across so a scan landing never yanks the view.
      ui.querySelectorAll('[data-scroll]').forEach(function (el) { scrollMem[el.getAttribute('data-scroll')] = el.scrollTop; });
      ui.innerHTML = h;
      ui.querySelectorAll('[data-scroll]').forEach(function (el) {
        const y = scrollMem[el.getAttribute('data-scroll')];
        if (y) el.scrollTop = y;
      });
      // Bar widths go through the CSSOM, not style attributes, so a strict
      // style-src on the host page cannot strip them.
      ui.querySelectorAll('[data-pct]').forEach(function (el) { el.style.width = el.getAttribute('data-pct') + '%'; });
    }, 'render');
  }

  function wire() {
    ui.addEventListener('click', function (e) {
      const t = e.target.closest('[data-act]');
      if (!t) return;
      const a = t.getAttribute('data-act');
      // Clicks inside an open raw-JSON block are for reading, not toggling.
      if (a === 'shopen' && e.target.closest('.json')) return;

      if (a === 'wide') {
        const next = !isWide();
        ui.setAttribute('data-wide', next ? 'true' : 'false');
        ui.setAttribute('data-collapsed', 'false');
        store.set(K_UI, 'o');
        store.set(K_WIDE, next);
        render();
        return;
      }

      if (a === 'toggle') {
        const next = ui.getAttribute('data-collapsed') === 'true' ? 'false' : 'true';
        ui.setAttribute('data-collapsed', next);
        store.set(K_UI, next === 'true' ? 'c' : 'o');
        return;
      }

      if (a === 'view') {
        view = t.getAttribute('data-v');
        render();
        return;
      }

      notice = null;
      hint = null;

      if (a === 'toqueue') {
        const d = t.getAttribute('data-dest');
        const c = planFor(d)[Number(t.getAttribute('data-i'))];
        if (c) {
          enqueue(d, c);
          view = 'cut';
        }
      } else if (a === 'setactive') {
        S.active = t.getAttribute('data-id');
        saveMain();
      } else if (a === 'unqueue') {
        const id = t.getAttribute('data-id');
        S.queue = S.queue.filter((q) => q.id !== id);
        if (S.active === id) S.active = null;
        saveMain();
      } else if (a === 'undoapply') {
        const id = t.getAttribute('data-id');
        const it = S.queue.filter((q) => q.id === id)[0];
        if (it && it.applied.length) {
          it.applied.pop();
          S.active = id;
          saveMain();
        }
      } else if (a === 'arm') override = !override;
      else if (a === 'autoplan') {
        const plan = automaticSmallPlan();
        if (plan.error) notice = plan.error;
        else hint = 'Preview ready. Review the smallest destinations, then apply it.';
        publishPresort();
      } else if (a === 'autoapply') {
        const res = applyAutomaticSmallPlan();
        if (res.error) notice = res.error;
        else if (res.shadow) hint = previewHint(res);
        else if (res.already) hint = 'The smallest destinations are already at the front.';
        else hint = 'Smallest destinations moved to the front: ' + res.dests.join(', ') + '.';
        publishPresort();
      } else if (a === 'bumparc' || a === 'bumpmarked' || a === 'promote') {
        const dests = a === 'bumpmarked' ? markedInQueue(liveGroups()) : [t.getAttribute('data-dest')];
        const res = bringDestsToFront(dests);
        if (!res) notice = 'Nothing to bump.';
        else if (res.error) notice = res.error;
        else if (res.shadow) hint = previewHint(res);
        else if (res.already) hint = res.dests.join(', ') + ' already at the front (' + res.n + ' boxes). Scan them off.';
        else hint = 'Next ' + res.n + ' scan' + (res.n === 1 ? '' : 's') + ' pull ' + res.dests.join(', then ') + '. After that, the pallet goes back to FIFO.';
        publishPresort();
      } else if (a === 'clearplan') {
        shadowPlan = null;
        hint = 'Preview cleared.';
      } else if (a === 'shopen') {
        const id = t.getAttribute('data-id');
        // Small panel: tap again to fold. Full view: the detail pane follows the pick.
        shadowOpen = isWide() ? id : shadowOpen === id ? null : id;
      } else if (a === 'shfilter') {
        shadowFilter = t.getAttribute('data-f') || 'all';
      } else if (a === 'shpane') {
        shadowPane = t.getAttribute('data-p') || 'request';
      } else if (a === 'shcopy') {
        const it = shadowLog.filter(function (x) { return x.id === shadowOpen; })[0];
        if (it) copyText(paneJson(it, true));
      } else if (a === 'shexport') {
        downloadShadow();
        return;
      } else if (a === 'shclear') {
        clearShadow();
      } else if (a === 'markpull') {
        togglePull(t.getAttribute('data-dest'));
      } else if (a === 'restore') {
        const err = restoreOrder();
        if (err) notice = err;
        else hint = 'Original FIFO order put back.';
        publishPresort();
      } else if (a === 'tofront') notice = moveChild(Number(t.getAttribute('data-i')), 0);
      else if (a === 'toback') {
        const live = liveQueue();
        notice = moveChild(Number(t.getAttribute('data-i')), live ? live.children.length - 1 : 0);
      } else if (a === 'park') notice = parkRange(0, Number(t.getAttribute('data-n')));
      else if (a === 'plan') {
        const d = t.getAttribute('data-dest');
        entry = entry && entry.dest === d ? null : { dest: d, field: 'boxes', boxes: '', units: '', type: 'pa' };
        view = 'plan';
      } else if (a === 'field') {
        if (entry) entry.field = t.getAttribute('data-f');
      } else if (a === 'type') {
        if (entry) entry.type = t.getAttribute('data-t');
      } else if (a === 'key') {
        if (entry) {
          const k = t.getAttribute('data-k');
          const cur = entry[entry.field];
          if (k === 'back') entry[entry.field] = cur.slice(0, -1);
          else if (k === 'clear') entry[entry.field] = '';
          else if (cur.length < 5) entry[entry.field] = (cur === '0' ? '' : cur) + k;
        }
      } else if (a === 'addcut') {
        if (entry) {
          const b = Number(entry.boxes) || 0;
          const u = Number(entry.units) || 0;
          if (b > 0 && u > 0) {
            if (!S.plans[entry.dest]) S.plans[entry.dest] = [];
            S.plans[entry.dest].push({ boxes: b, units: u, type: entry.type || 'pa' });
            entry.boxes = '';
            entry.units = '';
            entry.field = 'boxes';
            saveMain();
          }
        }
      } else if (a === 'closepad') entry = null;
      else if (a === 'drop') {
        const d = t.getAttribute('data-dest');
        const i = Number(t.getAttribute('data-i'));
        if (S.plans[d]) {
          S.plans[d].splice(i, 1);
          if (!S.plans[d].length) delete S.plans[d];
          saveMain();
        }
      } else if (a === 'export') {
        download();
        return;
      } else if (a === 'clear') {
        S = { startedAt: now(), scans: [], plans: {}, queue: [], active: null, hist: {}, orphans: [], pulls: [] };
        entry = null;
        saveMain();
      }
      render();
    });
  }

  // ---------------------------------------------------------------- the patch
  function patch() {
    const a = W.aft;
    if (!a || !a.jsAjax || !a.jsAjax.prototype || typeof a.jsAjax.prototype.ajaxSuccess !== 'function') return false;
    if (a.jsAjax.prototype.__fuseKnife) return true;

    function reqOf(cfg) {
      let req = cfg && cfg.data;
      if (typeof req === 'string') {
        try {
          req = JSON.parse(req);
        } catch (e) {
          req = {};
        }
      }
      return req || {};
    }

    const okOrig = a.jsAjax.prototype.ajaxSuccess;
    a.jsAjax.prototype.ajaxSuccess = function () {
      const self = this;
      safe(function () {
        const cfg = self.dataJson || {};
        const url = String(cfg.url || '');
        if (!url || url.indexOf('post-csm') > -1 || url.indexOf('/device/poll') > -1) return;
        safe(function () { shadowAft(url, reqOf(cfg), true); }, 'shadow-aft');
        const res = self.ajaxResult;
        if (!res || typeof res !== 'object') return;
        if (url.indexOf('/one-step') > -1) captureOneStep(reqOf(cfg), res);
        else if (IS_MOVE) { captureMove(url, reqOf(cfg), res); captureRecon(url, reqOf(cfg), res, false); }
        else capturePreSort(url, reqOf(cfg), res);
      }, 'capture');
      const result = okOrig.apply(this, arguments);
      // The page writes session.childContainers inside its own callback.
      // Re-read after that so the ARC list is the queue you are about to scan.
      safe(function () {
        if (IS_PRESORT) publishPresort();
        render();
      }, 'after-capture');
      return result;
    };

    const failOrig = a.jsAjax.prototype.ajaxError;
    a.jsAjax.prototype.ajaxError = function () {
      const self = this;
      safe(function () {
        const cfg = self.dataJson || {};
        safe(function () { shadowAft(String(cfg.url || ''), reqOf(cfg), false); }, 'shadow-aft');
        captureFail(String(cfg.url || ''), reqOf(cfg));
      }, 'capture-fail');
      return failOrig.apply(this, arguments);
    };

    a.jsAjax.prototype.__fuseKnife = true;

    // The Move App routes everything through aft.ajax / aft.ajaxWithRequestResponseObj
    // (jQuery-backed), never nativeAjax — so the prototype hook above sees nothing
    // there. These return real jQuery promises, which accept multiple .done()
    // handlers, so attaching one is safe (unlike jsAjax.done(), which throws).
    ['ajax', 'ajaxWithRequestResponseObj'].forEach(function (name) {
      const orig = a[name];
      if (typeof orig !== 'function' || orig.__fuseKnife) return;
      const wrapped = function (overrides) {
        const p = orig.apply(this, arguments);
        safe(function () {
          if (!p || typeof p.done !== 'function') return;
          p.done(function (res) {
            safe(function () {
              const url = String((overrides && overrides.url) || '');
              if (!url || url.indexOf('post-csm') > -1 || url.indexOf('/messages') > -1) return;
              // aft.ajax stringifies overrides.data in place before sending.
              let req = overrides && overrides.data;
              if (typeof req === 'string') {
                try {
                  req = JSON.parse(req);
                } catch (e) {
                  req = {};
                }
              }
              let out = res;
              if (out && typeof out === 'object' && out.requestResponseObj) {
                // jqXHR is circular and carries headers — never keep it.
                out = $extend(out);
              }
              if (IS_MOVE) captureMove(url, req || {}, out);
              captureRecon(url, req || {}, out, false);
            }, 'ajax-capture');
          });
        }, 'ajax-wrap');
        return p;
      };
      wrapped.__fuseKnife = true;
      a[name] = wrapped;
    });

    console.log('%c[FUSE KNIFE] ' + STAGE + ' v' + VERSION + ' armed on ' + HOST + ' \u2014 shared session', 'color:#2ec4b6;font-weight:700');
    return true;
  }

  // Shallow copy minus the jqXHR handle.
  function $extend(o) {
    const out = {};
    Object.keys(o).forEach(function (k) {
      if (k !== 'requestResponseObj') out[k] = o[k];
    });
    return out;
  }

  function boot() {
    safe(function () {
      recon.scripts = Array.prototype.slice.call(document.scripts)
        .map((s) => s.src)
        .filter(Boolean)
        .map((u) => u.split('/').pop());
    }, 'scripts');
    shadowLog = mergeShadow(store.get(K_SHADOW, null));
    qaSeen = store.get(K_QA_SEEN, {}) || {};
    build();
    wire();
    render();

    // Live push between tabs, across both origins.
    store.watch(K_MAIN, function () {
      S = loadMain();
      render();
    });
    store.watch(K_PRESORT, function () {
      remote = store.get(K_PRESORT, null);
      render();
    });
    store.watch(K_SHADOW, function () {
      shadowLog = mergeShadow(store.get(K_SHADOW, null));
      render();
    });
    store.watch(K_QA_SEEN, function () {
      qaSeen = store.get(K_QA_SEEN, {}) || {};
      render();
    });

    if (IS_PRESORT) {
      installTransportTap();
      // Capture phase on window runs ahead of the page's own key handlers, so
      // this is the queue as it stood when the scanner sent Enter.
      window.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter' && ev.keyCode !== 13) return;
        safe(function () {
          if (inflight > 0) return;
          const s = snapQueue('enter');
          if (s) enterSnap = s;
        }, 'enter-snap');
      }, true);
      setInterval(function () { safe(refreshSettled, 'settled'); }, 500);
    }

    let n = 0;
    const t = setInterval(function () {
      if (safe(patch, 'patch') || ++n > 150) clearInterval(t);
    }, 100);

    // Steps advance on hotkeys (C, B) with no network call, so poll activeStep
    // and repaint only when it actually changes.
    let lastStep = null;
    setInterval(function () {
      const s = stepId();
      if (s !== lastStep) {
        lastStep = s;
        publishPresort();
        render();
      }
    }, 1000);

    setInterval(render, 15000);
  }

  boot();
})();
