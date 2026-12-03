# Floor Ops Toolkit

Browser tools I built for problem-solve and floor leads at a distribution center.

**Built by Jonathan Roa.**

| Tool | What it does |
|---|---|
| `Problem Solver's/PS_Pulse.user.js` | Live problem-solve board: who is on a problem-solve zone, whether they're clocked into the right function, rate vs goal, time off task, idle blocks, and a per-associate report card with a shift timeline. |
| `Problem Solver's/PS_Rates.user.js` | Problem-solve rates by associate and shift against goal. |
| `WYA/WYA-PS-Board.user.js` | "Where you at": a live floor map of problem-solve coverage by area, with backlog counts next to staffing. |
| `Problem Solve/fuse-transship-knife.user.js` | Sortation helper that pulls small destination groups off a pallet first; ships in preview (shadow) mode. |
| `Problem Solve/fuse-asn-lens.user.js` | Collapses shipment-notice search results into one clean card per shipment. |
| `fcr-pallet-trail.user.js` | Tracks which pallet a case came off and when it was received. |
| `Roster/Roster_PS_Qualifier.user.js` | Checks which rostered associates are trained for problem solve. |

## Tests

```bash
node --test "Problem Solver's/tests/"*.test.cjs WYA/tests/*.test.cjs
node "Problem Solve/fuse-transship-knife.test.js"
```

All test data is synthetic (see `Problem Solver's/tests/ps-pulse-fixtures.js`).

PS Rates grew out of an earlier team problem-solve dashboard (v2.1–2.4, built by two teammates); I took it
over at v2.7 and rebuilt it as PS Rates.

## About this copy

This is a portfolio copy of a tool I built and run on the job at a large distribution center.
Everything internal has been replaced before publishing:

- Internal hostnames are `*.example.com` / `.net` / `.org` placeholders (reserved for documentation).
- Internal system names are generic stand-ins: **LMS** (labor management system), **PLN** (labor plan),
  **Roster** (staffing roster), **Metrics Portal**, **Count Portal**, **SorterFlow**, **QMS** (quality reports).
- The site code is `SITE1`. No real counts, staffing, logins or badge IDs are included; test data is synthetic.

So it won't connect to anything as-is. It's here to show how the tool is put together.
