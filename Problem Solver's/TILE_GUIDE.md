# PS Rates: what every tile means

This describes alpha 0.05.1.

## 0. The standard

| PS type | Goal | × productive hours | = Shift target (units) | Tools that make a row this type |
|---|---|---|---|---|
| IB PS | 110/hr | 9 | **990** | Receive, Prep, Carton Predictor, Decant, apex |
| OB PS | 70/hr | 9 | **630** | Sideline (AuditToolWebsite / SidelineApp) |

- **Everything is units.** A row's Qty is added up, not counted as one.
- **MET** adds one hour of goal: 1100 for IB, 700 for OB.
- **Nobody picks IB or OB.** Every LMS row is classed by its tool:
  - Sideline is OB PS.
  - Receive, Prep, Carton Predictor, Decant and other apex actions are IB PS.
  - Anything else doesn't feed the rate.
- **Changing the lists:** Settings, Rate tools. The LMS summary tab shows how each row was classed.

### Mixed work: earned hours

Some associates do both kinds of work in a shift. Each unit earns time at its own rate:

- 1 IB unit = 1/110 of an hour.
- 1 OB unit = 1/70 of an hour.

**% to goal = hours earned ÷ hours expected so far.** For a pure IB shift that's exactly units ÷ 990, and for a pure OB shift exactly units ÷ 630.

The **main type** is whichever earned more time. Targets and units/hr are shown in the main type's units, with the other type converted:

| Example (your screenshots) | Detected type | Toward target |
|---|---|---|
| IB 301 units + Sideline 43 | Mixed, mostly IB PS (82%) | 301 + 43 × 110/70 ≈ **369 / 990** |
| Sideline 274 | OB PS | **274 / 630** |
| Sideline 623 + Receive 2 | Mixed, mostly OB PS (100%) | 623 + 2 × 70/110 ≈ **624 / 630** |

### Why the hourly pace is 104.2, not 110

A shift is 10.5 hours. Take out the two 30-minute breaks and the dashboard counts **9.5 hours**.

To make 100% at end of shift mean exactly the target, the target is spread over those counted hours:

| PS type | Pace for 100% |
|---|---|
| IB PS | 990 ÷ 9.5 = **104.2 units per counted hour** |
| OB PS | 630 ÷ 9.5 = **66.3 units per counted hour** |

## 1. The shift window

| Shift | Base hours | MET hour (only when MET is ON) | Breaks (removed from time) |
|---|---|---|---|
| Nights | 19:00 – 05:30 | 05:30 – 06:30 | 23:00–23:30, 02:30–03:00 |
| Days | 07:00 – 17:30 | 17:30 – 18:30 | 11:00–11:30, 14:30–15:00 |

- **Shift toggle:** switches between Nights and Days on the same date. **Prev / Next** moves one day, and **Current shift** jumps to the live one.
- **Hours counted:** shift start to *now* on a live shift, or to the scheduled end once it's over, with breaks taken out.
- **Every entry, SOS to EOS:** LMS shows 100 entries per page, but the dashboard re-reads the whole report and counts all of them. On a live shift it re-reads about once a minute.

## 2. Two sets of records

- **All records** are every LMS entry in the window. Activity, idle and status tiles use these.
- **Rate rows** are the entries classed IB PS or OB PS. Every qty and rate tile uses only these.

## 3. Status strip (the bar under the controls)

| Item | What it is |
|---|---|
| Current activity | Minutes since the last record. Under 10 = ACTIVE, 10+ = IDLE, 15+ = SLOW / WATCH, 30+ = IDLE / RISK. SHIFT ENDED once the window is over. |
| Last activity | Time of the most recent record and how long ago it was. |
| All records / Rate rows | Entries read, and how many are IB or OB PS work. |
| Current tool | The most recent entry, given a friendly name. |
| PS type | IB PS, OB PS, or "Mixed, mostly …". |
| Toward target | Units so far (main type) / shift target, e.g. `307 / 990`. |
| PS rate so far / PS unit rate | Same as Unit rate. |
| To goal | Same as the % to goal tile. |
| Coverage | Entries read vs. entries LMS says exist. "complete" means everything for the shift is in. |
| Shift | Which window the numbers belong to. |

## 4. Overview tiles

### Productivity (blue)

| Tile | What it is |
|---|---|
| PS type | Detected type, plus each type's units and share of earned time. |
| Shift target | Units so far (main type) / target. "% done" is progress through the target, not pace. If the person did both types, the other type's units are converted. |
| **% to goal** | **The headline number.** Hours earned ÷ hours expected so far, plus where today's pace lands at EOS ("On pace for 441 of 990"). 100%+ green, 90–99% blue, 75–89% amber, under 75% red. |
| Unit rate | Main-type units ÷ Hours counted, with the pace needed (104.2 IB / 710.5 OB). |
| IB PS units / OB PS units | Raw units of each type, that type's own units/hr, transactions, and goal. Only shown for types the person did. |
| Hours counted | Shift start → now (or end), minus breaks. The denominator. |

### Shift and time (purple)

| Tile | What it is |
|---|---|
| First / Last activity | Earliest / latest entry (all records). |
| Idle / no activity | Time before the first entry + gaps of 10+ min + time since the last entry, minus breaks. The colour compares the *total* to single-gap thresholds, so it's usually red. |
| Break time removed | Break minutes inside Hours counted. |
| MET hour qty | Rate units stamped in the MET hour. Only shown when MET is ON. |

### Unit mix and routing (green)

| Tile | What it is |
|---|---|
| Unique ref IDs | Distinct Reference ID values (`--` when LMS gives none). |
| EACH / Tote / Case qty | Rate units split by Unit Type. "Job" units are in the totals but have no tile of their own. |
| Current tool | Latest entry (all records). |

## 5. The other tabs

- **LMS summary**: every Tool / Job action / Unit type / Size line for the shift.
  - *Feeds rate* shows how each line was classed and which tool decided it, e.g. "IB PS · Prep" or "OB PS · Sideline". `--` means it doesn't feed the rate.
  - The chips total units per type and per tool.
- **Hour by hour**: one row per hour, with the MET hour last.
  - *Units* = raw units that hour.
  - *Units/hr* and *% to goal* use earned hours in the main type's units, coloured like the tile.
- **Breakdowns**: rate units by job action, tool and unit type. *Span rate/hr* is **not** comparable to Unit rate.
- **Idle & TOT**: each gap of 10+ min between entries, with how much was break.
- **All activity**: every LMS entry, newest first.
- **PS roster**: everyone imported as PS, with detected type, units, units/hr (main type) and % to goal, ranked by % to goal.

## 6. Still open

1. **"Job" unit type rows** (e.g. EachReceived / Job 9) count as units today. If they're a job count rather than items, add `Job` under "Never IB PS" in Settings.
2. **9 vs 9.5 hours.** See section 0. Either keep the target spread over 9.5 counted hours (current), or say what the extra 30 minutes is and take it out of Hours counted.
3. **Idle colouring.** The tile still compares total idle to single-gap thresholds.
