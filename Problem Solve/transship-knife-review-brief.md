# Transship Knife: review brief

**Script:** `fuse-transship-knife.user.js`, alpha v0.1.1
**Date:** 2026-10-19
**Status:** Shadow mode only. The script does not change the PreSort queue.

## What I'm asking you to review

1. **The binding question.** When the script reorders PreSort's queue, what proves that the next scanned label binds to the intended destination?
2. **The shadow-mode log.** Does it capture enough to answer question 1 from real scans? Is anything missing or misleading?
3. **Stability.** Would a client-side reorder hold up across page refreshes, route changes, app state rebuilds, multiple PreSort tabs, failed or duplicate scans, and another operator changing the same pallet? The checks below are written so you can run them without changing anything.

Nothing goes live until this review and the exit criteria at the end are done.

---

## Background: how the reorder works

PreSort keeps its breakdown queue in two parallel client-side arrays:

- `aft.registry.session.childContainers`
- `aft.registry.session.containerDetails`

At the label steps (`ScanCaseLabel`, `ScanLabelForVirtualCase`), the page takes the head off both arrays and sends `/scanCaseLabel` or `/updateVirtualContainer` with `containerId` and `containerDetail` in the body. The script's design rests on one claim: the server never sees queue position. If that's true, reordering both arrays the same way decides which child binds next.

That claim comes from reading the page code. It hasn't been confirmed by anything the server returns, and the script has never checked it.

---

## 1. The binding question

There are four possible readings of where a label binds. Only the last two come from the server.

| # | Reading | What it actually shows |
|---|---|---|
| 1 | `childContainers[0]` / `containerDetails[0]` before the scan | **A prediction.** After a reorder, this is the memory the script just wrote, so it only proves what the script wrote. |
| 2 | Request body of `/scanCaseLabel` / `/updateVirtualContainer` | **What the client asked for:** the `containerId` and `containerDetail` the page sent. |
| 3 | Response body of that call | **The first evidence from the server**, but only if the response names the bound child or destination. Nobody has looked at this response before. |
| 4 | TransshipQA `/one-step` rescan of the applied label | **Ground truth:** `confirmedDestinationSet` and the unit count on the container. |

**Before the box physically moves,** only reading 3 can prove the binding, and only if the response carries it. **After it moves,** reading 4 is the proof. Readings 1 and 2 are a guess and an intent.

### Risks to weigh

- **The pairing check is too weak.** v0.00.12 guarded the arrays with a length check only. If one array gets reordered without the other, the lengths still match and a container gets bound to another container's detail without any error.
- **The destination field is a guess.** `detailDest()` tries eight possible keys (`destination`, `warehouseId`, `arc`, …) and takes the first short value it finds. If the real field is missing or nested, it can return the current site instead of `null`.
- **PreSort's own screen may not follow a reorder.** If the page draws the next box's FCSKU, quantity and destination once per step, the operator could pick the box the screen shows while the label binds to the reordered head. This is not verified, and I think it's the most likely real misroute.
- **Trusting the client.** If the server binds using the `containerDetail` the client sends, any pairing error is accepted silently. If the server ever starts enforcing queue order, every reordered scan will fail.

---

## 2. What shadow mode logs (alpha v0.1.1)

`SHADOW = true` is a constant, so nobody on the floor can switch it off from the panel. In shadow mode:

- **Previews only.** Bump, Smallest first and Bump marked compute the order and display it as a preview ("PREVIEW · NOT APPLIED") on the Pull and Order tabs. The session arrays are never written to. In tests, the arrays came out identical and still the same objects.
- **Every scan call is tapped.** Each `scanCaseLabel` / `updateVirtualContainer` call is read at the network layer (XHR and fetch). The tap only reads; the original call always goes out unchanged. The existing aft hooks also record which handler the page ran (success or failure), and they create an entry for any call the network tap missed.

### The four readings, per scan

| Column | How it's captured | Graded |
|---|---|---|
| **Predicted** | A copy of the queue taken when the scanner sends Enter, before the page's own handlers run. If no Enter was seen, it falls back to the last copy taken between scans (refreshed every 500 ms while no scan is in flight). The raw JSON records which one was used: `enter`, `settled` or `at-send`. | Neutral. Gold if the head has no readable destination. |
| **Sent** | The `containerId` from the request body, checked under `containerId`, `childContainerId`, `virtualContainerId` and `containerScannableId`. Also recorded: the box's position in the predicted queue, the destination from the sent `containerDetail`, whether that detail is identical to the queue entry it's paired with, and whether the detail names its own container. | Green if it's the predicted head. Red if it's off-head. Gold if the id is missing or the detail differs from the queue entry. |
| **Server** | HTTP status, response time, the full response body, any error inside a 200 response (`success: false`, `error`, `errorMessage`), and whether the body repeats the container id, the label or the destination. | Green if it repeats the id. Red if the call failed. Neutral if it succeeded without repeating the id. |
| **QA rescan** | TransshipQA records its latest `/one-step` result for every label it scans (units, `confirmedDestinationSet`, status). The log matches those results by label. | Green if QA shows the expected destination. Red if it shows another destination or is empty. Gold while waiting for a rescan. "n/a" for failed attempts. |

**Flags per scan:** off head, sent id not in the queue, no containerId, no label in request, head has no readable destination, queue and details lengths differ, `numChildContainers` doesn't match the queue length, label already logged, network tap missed the call.

**Totals and verdict:** scans logged, how many named the predicted head, how many sent a detail identical to the queue entry, how many details name their own container, how many responses repeat the id, failed scans, QA results (ok / wrong / pending), and the labels still waiting for a rescan. The verdict turns red as soon as any scan is off-head or any QA rescan shows the wrong destination.

**Privacy:** request and response bodies are stored whole, except fields whose names look like credentials (`token`, `csrf`, `auth`, `secret`, `password`, `cookie`, `session id`, `bearer`, `signature`). Headers are never captured.

**Storage:** the log lives in Tampermonkey storage, shared by every tab on both tools. Tabs merge their entries instead of overwriting each other, and Clear applies everywhere. It keeps 150 scans and up to 400 QA labels, and stores up to 64k characters per response. **Export log (JSON)** saves everything with its grades.

### What has been tested

The script was tested against a mock PreSort page: a fake aft session, a step handler that takes the head box and sends it, and a fake server under XHR.

- **Passed:**
  - previews left the arrays untouched
  - a head bind graded green
  - an off-head bind was caught ("sent queue #3")
  - a server 500 graded red, and the retry was predicted correctly after the page moved the failed box to the back
  - QA match, wrong destination and empty each graded correctly
  - the token in the response was redacted on screen and in storage
  - the log survived a page reload
  - the aft-only fallback and the fetch tap both logged
- **Not tested:** the real PreSort page. The real request field names, the `containerDetail` shape and the response shape are exactly what the first real scans will show.

---

## 3. Stability checks to run

Run these on the real PreSort page with alpha v0.1.1 installed (Tampermonkey, Chrome or Edge). Keep the Shadow tab open, and the TransshipQA tab open for rescans.

**Read-only console helper.** Paste this into DevTools on the PreSort page. It holds references and compares them; it never changes anything.

```js
window.kn = {
  mark() {
    const s = aft.registry.session;
    this.c = s.childContainers; this.d = s.containerDetails;
    return 'marked, ' + s.childContainers.length + ' in queue';
  },
  check() {
    const s = aft.registry.session;
    return {
      sameChildrenArray: s.childContainers === this.c,
      sameDetailsArray: s.containerDetails === this.d,
      length: s.childContainers.length,
      detailsLength: (s.containerDetails || []).length,
      numChildContainers: s.numChildContainers,
      head: s.childContainers[0],
    };
  },
};
```

A live reorder only holds while the page keeps the **same array objects** for that pallet. If `sameChildrenArray` turns `false`, the page rebuilt the queue, and a reorder made before that point was undone without any warning.

| # | Condition | What to do | What to look for | Pass |
|---|---|---|---|---|
| 1 | **Normal binding** | Work at least 3 pallets as usual. Rescan every applied label in TransshipQA. | The Sent column, the QA column, and the raw request and response on one row | 0 off-head, the detail matches on every compared scan, QA confirms every rescan. Write down the real field that holds the destination in `containerDetail`, and whether the response repeats the binding. |
| 2 | **Scanner suffix** | Open any row's raw JSON. | `predicted.src` | `enter`. If it's `settled`, the scanner doesn't send Enter, so predictions rely on the copy taken between scans. |
| 3 | **Route and step changes** | Run `kn.mark()` at the first label step. Move through the steps (C, B, ConfirmationEnd, next container) and run `kn.check()` after each. | `sameChildrenArray`, and the lengths | It stays `true` within one pallet, and the lengths match `numChildContainers`. |
| 4 | **App state rebuilds after a scan** | Run `kn.mark()`, scan one label, then run `kn.check()`. Repeat after a failed scan. | Whether the arrays are the same objects | It stays `true`. If it's `false`, the page replaces the queue on every response, so a reorder would only last one scan. |
| 5 | **Page refresh** | Note the head and the queue length. Refresh, then return to the same pallet. In the Network tab, check whether `/preSortDecision` is called again. | Queue order and length after the refresh, and the Shadow log | You know whether the queue is rebuilt from the server (safe: any reorder is cleanly lost) or restored from client storage (unsafe: a reorder survives but the saved FIFO order doesn't). The Shadow log entries persist. |
| 6 | **Failed scan** | Let one happen naturally, or use whatever the floor normally does to reject a label. Then rescan. | The Server column on the failed row, the head before the retry (`kn.check()`), and the prediction on the retry | Failed row is red with QA "n/a". The page moved the box to the back. The retry names the predicted head. There's no length or count flag. |
| 7 | **Duplicate scan** | Only if it happens on the floor: the same label scanned twice. | "label already logged", and the server's answer on the second attempt | The server rejects it, or the outcome is clearly understood. Write down which. |
| 8 | **Multiple PreSort tabs** | Open the same pallet in a second PreSort tab. Scan in tab A **only**, then run `kn.check()` in tab B. | Whether tab B still shows the box tab A just bound | Expected result: tab B is stale. **Don't scan the same box from both tabs.** Ask the PreSort owners what the server does if two clients bind the same child. |
| 9 | **Another operator on the same pallet** | Only where two stations really do work one pallet: compare the Shadow logs (the `tab` field in the export). | The same `sent.id` showing up in two entries | It never happens, or the server rejects the second one. A client queue is never re-fetched, so it goes stale without warning. |
| 10 | **PreSort's own screen after a reorder** | **Don't do this on production.** It needs a write to the queue. Ask the PreSort owners (question 4 below), or test on a pallet they approve. | Whether the page redraws the next box's FCSKU, quantity and destination when the arrays change | The screen follows the arrays. If it doesn't, live mode isn't safe whatever else passes. |

---

## Questions for the PreSort owners

1. Does the server check that `containerId` is the next expected child, or does it accept any child of the parent?
2. Does it bind using the `containerDetail` the client sends, or does it look the detail up from `containerId`?
3. Does the `scanCaseLabel` / `updateVirtualContainer` response carry the binding (child id and destination)?
4. Does the PreSort screen redraw the next box's details from the session arrays whenever they change, or once per step?
5. Does any page code replace `session.childContainers` or `containerDetails` with new arrays, rather than changing them in place?
6. On a refresh, is the session rebuilt from the server?
7. What happens if two clients bind the same child?
8. Are they OK with client-side reordering at all, or would they rather add a priority option on the server? If the server trusts the client's detail (question 2), the proper fix is on the server: the client sends only the child id, and the server looks up the detail.

---

## Exit criteria before turning SHADOW off

**Evidence**

- At least 20 QA-confirmed rescans across at least 3 pallets: 0 off-head, 0 wrong or empty, and the detail identical on every compared scan
- At least one failed scan and its retry logged and graded correctly
- Checks 3–5 show the page keeps the same arrays across steps, scans and failures
- The owners have answered questions 1, 2 and 4, and agree to client-side reordering

**Code still to add (open items from the v0.00.12 review)**

- Use one confirmed destination field in `detailDest()` instead of guessing.
- Add a check on every child/detail pair if the detail names its own container. If it doesn't, live mode stays locked.
- Add a check before sending: block any scan request whose `containerId` isn't the planned head.
- Make the hard stops actually stop the scan (unknown destination, count mismatch, duplicate label, stale data). Today they're only warning text, and the "wrong ARC at the head" stop never appears on PreSort.
- Keep a permanent audit log of every reorder, restore, mismatch, failed scan and manual override.
- Clear marked ARCs (`S.pulls`) when a new pallet is scanned. Today they carry over from earlier pallets.
- Settle the priority rule: fewest boxes, then earliest deadline, then name. Deadlines only exist in TransshipQA data, so decide what happens when that data doesn't match. Also decide whether the 8-box limit stays fixed.

**What I need back from you:** whether the four-column log is enough to answer the binding question, any check above you'd change or add, and your read on questions 1–8 if you already know the answers.
