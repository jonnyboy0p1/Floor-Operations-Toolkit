# PS Pulse · made by Jonathan Roa

Live Problem Solve board for LMS and Roster: who is on a Roster Problem Solve zone **and PS trained** (IB PS / OB PS / UIS / RC Sort Problem Solve role), whether they're LT'd and actually problem solving, PS rate vs goal (IB 110 / OB 70 UPH), time off task, last scan and biggest idle block. Script: `PS_Pulse.user.js`.

**Who's on the board.** LMS decides: everyone LT'd into a PS function (the PS labor rollup) counts, even if Roster doesn't list them (they show *LMS only*). Roster is a helper: it adds zone, area and PS perms, brings in AAs on a PS zone who haven't LT'd yet (NO LT), and keeps off only AAs it has staffed somewhere else, like a station.

**Working** shows who is actively working: *● Working* (on the clock with an LMS scan in the last 10 min, Settings › More), *◐ Idle 14 m*, or *○ Out 03:12*, each with their clock-in. The Headcount tile counts who's working, and there's a Working pill.

**TOT** goes red the more time off task is built up (light under half the flag, solid red at twice it) and shows *● in TOT since 21:40* while it's building (LMS's open uncoded gap on Time Details, or on the clock with no LT). LMS's Time on Task report adds each AA's on-task %.

**Columns**: Filters ▾ › Columns turns any column on or off (vs Goal and Last scan start off).

The **Clock** column shows when each AA clocked in, then *on clock* or *out 03:12* (from LMS paid time); idle and time off task stop at the clock-out. A past shift shows in → out, a date range the paid hours. Both times are in the CSV.

## If something looks off

- **Everyone shows NO LT** or a time where the LT should be: open ⚙ › **Diagnostics**. A `Time Details:` line says how LMS's columns were read; a `Time Details row not read` line shows a row's cells as LMS sent them. Send that line over and the parser can be matched to it.
- Anything else: ⚙ › Diagnostics lists every read, how long it took and what failed.

## Find an AA

Type in **Find an AA** on the board (login, name, Empl ID or zone). As you type it lists:

- AAs on this board: opens their report card for the board's window;
- logins PS Pulse has seen before (and anyone only listed on the board): pulls their last 7 days from LMS;
- **Look up …** for any login or Empl ID: straight from LMS.

Arrow keys and Enter work; Esc closes the list.

In the report card, one row finds the rest: **Another AA** (switch without closing), **Nights / Days / Both**, **This shift / Last shift / 7 / 14 / 30 days**, or two dates and **Pull**. Each pick pulls right away.

On any shift, **Zoom to** a stretch (say 23:00 – 02:00): the timeline marks it and the event breakdown and **Scan by scan** keep only what happened then. Gaps between scans of 5 m+ are orange, 10 m+ solid orange (Settings › More settings).

## Report card

Click any login on the board, or put logins in **📅 → Only these AAs** and Pull. The card reads LMS directly (no Roster), finds every shift the AA worked in the dates you pick, and shows:

- Average rate for the whole window, best and worst shift, PS LT vs paid time, total time off task, total inactive time with the longest block, and LT compliance.
- One row per shift (day and date): clocked in–out, PS LT, units, average rate vs goal, TOT, inactive time, longest idle.
- Click a shift for a timeline (LT, time off task, PS scans, breaks, inactivity) and its clock in–out with **hour by hour** right under it, each hour's pace, units and idle minutes lined up under its time; then every inactive block (when, how long, part of the shift, what they scanned before and after) and every stretch of time off task (when it built up, how long, when it was cleared and by which LT).
- Copy and CSV (one line per shift, inactive block, TOT block and LT segment).

## Away reasons

When an AA who is behind was pulled off PS on purpose, open **Add reason** on their row and pick *Working in path*, *Learning* or *Other assignment*. The reason is saved for that shift and:

- takes them out of the problem counts (BEHIND banner, Below Rate / Idle / Not LT'd / Not PSing) and out of At rate, Avg to goal and LT compliance;
- keeps them in Headcount and Time Off Task, with their row turned gray and an **Away** pill to find them;
- adds an `Away: login (reason)` line to **Copy for manager**, and an Away reason column to the CSV.

Pick *No reason* to undo it.

## Install

1. Tampermonkey → Create a new script → paste `PS_Pulse.user.js` → Save.
2. Open LMS or a Roster roster page and click **PS** (bottom-right).
3. Allow `roster.example.net` / `lms-portal.example.com` when Tampermonkey asks.
4. Turn off **LMS Problem Solver Dashboard 4.6.0**: its Roster badges go on anyone in the PS labor rollup, wherever they work.

## Windows

| Window | What it pulls |
|---|---|
| Live shift | The running Nights / Days shift, refreshed every 3 min |
| Past shift | One date + Nights or Days |
| Custom | Any start → end, up to 24 h |
| Date range | Every Nights / Days / Both shift between two dates (up to 62), one row per AA added up |

**Only these AAs** limits any window to the logins / Empl IDs typed there; it's for this visit only and is cleared when LMS reloads. The rest of the window (mode, dates, shift) is remembered. Past windows use Roster staffing history for who was on a PS zone.

## Try it without LMS: the demo

`tests/ps-pulse-demo.html` runs PS Pulse against a fake LMS / Roster with made-up Problem Solvers. The clock starts at Nights, 11/23/2026 22:04.

- From the repo: open `Problem Solver's/tests/ps-pulse-demo.html` in Chrome.
- As one file to share: `node "Problem Solver's/tests/make-demo.cjs" PS_Pulse_demo.html`, then open `PS_Pulse_demo.html`.

## Tests

Logic (Node 18+, nothing to install):

```bash
node --test "Problem Solver's/tests/ps-pulse.test.cjs" "Problem Solver's/tests/ps-rates-goals.test.cjs"
```

Browser (LMS page, Roster page, past shift, date range):

```bash
npm i -D playwright && npx playwright install chromium
```

```bash
node "Problem Solver's/tests/ps-pulse.browser.cjs"
```

Add a folder at the end to save screenshots: `node "Problem Solver's/tests/ps-pulse.browser.cjs" shots`.
