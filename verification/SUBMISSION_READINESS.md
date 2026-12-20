# FirstDoor: submission readiness

Checked on 20 December 2026 against the production build.

**Result: ready to submit as a hackathon prototype. No blockers found.** It is not clinically validated, not ready for real use, and not connected to any real hospital, phone or live data.

## Checks

| Check | Result |
|---|---|
| Unit tests | 127 of 127 pass |
| Browser regression checks | 20 of 20 pass |
| Browser audits | 31 and 68 checks, no failures, no console errors, no requests to outside services |
| Production build | Succeeds |
| Report downloads | All 8 types download through the app's own buttons |
| PDF pages | 14 files, 28 pages, rendered from the downloaded files. No text off the page. Every page marked synthetic |
| CSV files | Consistent columns, valid dates, correct roll-over past midnight, no cells that a spreadsheet would run as a formula |
| Reset demo | Restores the starting data. Only the clock differs, by under half a second, because it starts running again |
| Scenarios A to D | All pass. Same screen and saved state when run again in another order. Same screen after a reload |
| Screenshots | 37 captures on 47 pages, retaken from this build |
| README, ARCHITECTURE, SAFETY | Commands, counts, roles, file paths, request states and safety rules match the code. One sentence added to the README about the clock after a reset |

Application code was not changed during this check.

## Issues found in the reports

None blocks submission. The first is worth fixing.

1. **Escalation report can contradict a late yes.** If a hospital accepts after the calls run out, the report still says it "has still not decided". The incident and response reports show the late yes correctly. The same line also repeats "retry limit reached".
2. **Dates are not consistent between the CSVs.** The audit file uses `2027-01-16 18:04:20`. The readiness file uses `16 Jan, 18:04`, with no year.
3. **Event times in PDFs have no date.** The header shows the full simulated date, but a session that passes midnight could be misread.
4. **Wording.** The scenario report prints `ARRIVED` instead of "Patient arrived", and a travel difference can read "-0 min". A hospital that withdrew is listed as "Said no" in the kept or excluded table.
5. **Layout.** Some reports leave the source table, or one row of it, alone on the last page.

## Limits to state openly

- No clinician has approved the rules, timers or capability lists.
- The role menu is not sign-in. All data stays in one browser.
- Calls and travel times are simulated. Tabs in one browser share data; two computers do not.
- Patients who have arrived are not counted, so nothing shown is an occupancy figure.
- The simulated clock can slow or stop in a background tab.

## Before presenting

1. Run `npm run build`, then `npm run preview`, and open http://localhost:5181.
2. Press **Reset demo**, then **Pause clock**.
3. Keep the tab visible, or leave the clock paused while showing slides.

Sample downloads from this check are in `sample-reports`.
