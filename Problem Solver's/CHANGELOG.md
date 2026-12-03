# PS Rates changelog

Tampermonkey userscript for LMS Activity Details and Time Details pages.
Live script: `PS_Rates.user.js`. Old builds: `archive/`. Tile definitions: `TILE_GUIDE.md`.

## alpha 0.05.1 (2026-11-25)

**OB PS goal is 70 units/hr (was 750)**

| PS type | Goal | Productive hours | Shift target | MET target | Pace for 100% |
|---|---|---|---|---|---|
| IB PS | 110/hr | 9 | **990** | 1100 | 104.2 per counted hour |
| OB PS | 70/hr | 9 | **630** | 700 | 66.3 per counted hour |

- Real OB shifts land around 30–70 Sideline units/hr (274 and 637 in the 0.05.0 checks), so 750 made every OB PS look like 4–10% to goal.
- Each OB unit now earns 1/70 h. Mixed work converts at 110:70.
- A saved OB goal of 750 (the old default) moves to 70 once. Any other saved goal is kept.
- Same goals as PS Pulse (`PS_Pulse.user.js`).

The 0.05.0 checks again:

| Summary | PS type | Toward target |
|---|---|---|
| OB 274 | OB PS | 274 / 630 |
| OB 623 + IB 2 | Mixed, mostly OB PS (100%) | 624 / 630 |

## alpha 0.05.0 (2026-10-14)

**PS type is detected from the tools (no toggle)**

| Type | Tools (checked in this order) |
|---|---|
| OB PS | Sideline, AuditToolWebsite |
| IB PS | Receive, Prep, CartonPred, Decant, apex (catch-all for other apex job actions) |

- Every LMS row is classed IB PS, OB PS, or neither. Sideline is checked first.
- FIXED: 0.04.0 counted Sideline as IB. Sideline is OB PS. Saved tool lists are replaced once with the corrected defaults.
- Removed: the IB/OB toggle and the "PS only" checkbox. Rows that are neither IB nor OB never feed the rate.

**Mixed IB/OB work is scored in earned hours**
- Each IB unit earns 1/110 h and each OB unit 1/750 h. % to goal = hours earned ÷ hours expected so far (9 productive hours spread over the 9.5 counted).
  - A pure IB shift is exactly units ÷ 990 and a pure OB shift exactly units ÷ 6750.
- The main type is whichever earned more time. Shift target, Unit rate and Hour by hour are shown in the main type's units, with the other type's units converted (110:750 or 750:110).
- New tiles: **PS type** (e.g. "Mixed, mostly IB PS (98%)"), and **IB PS units** / **OB PS units**, each with its own units/hr.
- Removed tiles: Total qty, Scan rate, Sideline qty and Sideline share. Sideline *is* OB PS now, so the OB PS units tile covers it.
- The LMS summary tab tags every row with "IB PS · Receive", "OB PS · Sideline" and so on, and totals units per type and per tool.
- PS roster shows each person's detected type and ranks by % to goal.

Checked against the three LMS summaries from 2026-10-14:

| Summary | PS type | Toward target |
|---|---|---|
| IB 301 + OB 43 | Mixed, mostly IB PS (98%) | 307 / 990 |
| OB 274 | OB PS | 274 / 6750 |
| OB 623 + IB 2 | Mixed, mostly OB PS (98%) | 637 / 6750 |

## alpha 0.04.0 (2026-10-14)

**The standard is a shift total, in units**

| Path | Goal | Productive hours | Shift target |
|---|---|---|---|
| IB PS | 110/hr | 9 | **990** |
| OB PS | 750/hr | 9 | **6750** |

- MET adds one hour of goal (1100 / 7500).
- New **Shift target** tile shows units so far out of the target.
- **% to goal** is now pace against the shift target, with "On pace for X of 990 by EOS". At end of shift it equals units ÷ target exactly.
- Nights or Days counts 9.5 hours after breaks, so the pace needed is 990 ÷ 9.5 = **104.2 units per counted hour** for IB and 6750 ÷ 9.5 = 710.5 for OB. Hour by hour shows that pace and colours against it.
- Productive hours can be changed in Settings, under Rate goals.

**Rate tools per path** (these replace the single PS keyword list)

| Path | Tools that feed the rate |
|---|---|
| OB PS | Sideline (SidelineApp / AuditToolWebsite) |
| IB PS | Sideline, Receive, Carton Predictor |

- Matching ignores case and spaces. "CartonPred" catches Carton Predictor, CartonPredictor and the Preditor spelling.
- Each field is checked on its own, so words can't join across columns.
- The LMS summary tab shows a **Feeds rate** column with the tool each row matched, plus a units-per-tool total. Once the full report is re-read, that tab is built from the fresh entries.
- Wording changes: "PS matched / PS qty" are now **Rate rows / Rate units**.
- The old keyword list (ProblemSolve, ISS, UIS, ItemSearch...) is dropped from saved settings.

## alpha 0.03.0 (2026-10-14)

**Whole shift, SOS to EOS**
- LMS shows 100 entries per page ("Showing 1 to 100 of 245 entries"). The dashboard now re-reads the full report in the background and counts every entry, without flipping the visible table's pages.
- On a live shift it re-reads about once a minute (only while the tab is visible), so new scans show up without reloading LMS. A person with no scans at page load gets their first scans too.
- If the re-read doesn't return every entry, it falls back to LMS's DataTables data, then to paging through the table.
- FIXED: LMS's DataTables was looked up on the Tampermonkey sandbox `window`, where it doesn't exist. It now goes through `unsafeWindow`, which needs the new `@grant unsafeWindow`.
- The "Collect all pages" button is now **Reload all entries**. The footer says how many entries were read, the span (SOS to now, or SOS to EOS) and when.

**Rate goals**
- IB PS **110 units/hr** (108 rounded up) and OB PS **750 units/hr**, editable under Settings, then Rate goals.
- An IB PS / OB PS toggle sits next to Nights/Days. It's remembered per associate by Empl ID. Anyone not set yet gets the path picked last.
- New **% to goal** tile and "To goal" item in the status strip.
- Hour by hour has a % to goal column. Rows are coloured against the goal: 100%+ green, 90–99% blue, 75–89% amber, under 75% red.
- PS roster has Path and % to goal columns and ranks by % to goal, so IB and OB associates sit on one list.

## alpha 0.02.0 (2026-10-14)

**Shift model**
- Only Nights (19:00–05:30) and Days (07:00–17:30), picked with a Nights/Days toggle. Removed: Auto (from URL), Custom, Start/End inputs and Whole day.
- MET is the single hour after the base end (05:30–06:30 / 17:30–18:30). It gets its own row in Hour by hour and a "MET hour qty" tile.
- Breaks are stored per shift: Nights 23:00 / 02:30, Days 11:00 / 14:30. Break times saved under 0.01.0 go back to these defaults.
- Prev / Next step one day on the same shift. Shift rollover only follows you when you were viewing the live shift.
- Landing redirects are capped at 3 in 15 seconds, as a loop guard.

**Absorbed LMS top**
- The dashboard sits above the LMS "Employee Activity Details" box and summary table, and hides both.
- A "Show LMS tables" button in the header brings them back.
- New **LMS summary** tab shows that table, marks which rows count as PS, and checks its PS qty against the activity records.
- The header now shows login, badge, Empl ID, shift code and site.

**Rates**
- FIXED: live-shift rates divided by the whole scheduled shift, including hours not yet worked. Now they divide by elapsed time minus breaks, shown on the new **Hours counted** tile.
- FIXED: Hour by hour Units/hr used a different formula from the Unit rate tile. Both now use qty ÷ minutes counted.
  - Idle is now split across the hours a gap actually covers.
  - Hours not reached yet show `--` instead of red zeros.
- Breakdowns column renamed **Span rate/hr** to make clear it's not the shift rate.
- "Break time removed" shows breaks taken so far on a live shift.

## alpha 0.01.0 (2026-10-13)

Baseline. This is a rebrand of LMS Problem Solver Dashboard v2.7.0 and it behaves exactly the same.

- Renamed to **PS Rates**. Header reads `alpha 0.01.0`.
- Storage keys are unchanged (`lms_ps_dash_v21` settings, `psDashAssociateHistory` roster), so the PS roster carries over.

What the baseline already does:

- Auto window from LMS URL intraday params, with Nights/Days/Custom presets
- MET toggle (06:30 / 18:30 handoff) and operational-shift rollover
- Hour-by-hour graph, heatmap and table on the shift timeline
- PS keyword filter, unit/scan rates with breaks removed, idle gaps
- Reads the full DataTables dataset, and auto-collects every page as a fallback
- Associate lookup by login, badge or Empl ID, using LMS Employee Search
- PS roster import and ranking by units/hr for the current window
- Time Details: time on task, TOT, break adherence, unaccounted stretches

## Earlier history

PS Rates replaced an earlier team problem-solve dashboard (v2.1–2.4, built by two teammates). I took that dashboard over at v2.7 and rebuilt it as PS Rates (alpha 0.01.0). Older builds are not part of this copy.
