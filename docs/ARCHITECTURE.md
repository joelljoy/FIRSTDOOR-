# Architecture

What is built today. A single-page React and TypeScript app with no backend.

## Structure

| Path | Purpose |
|---|---|
| `src/types.ts` | The data model and every command |
| `src/data/seed.ts` | Fictional hospitals, zones, category rules and default timers |
| `src/data/demo.ts` | Starting incidents, built by running real commands |
| `src/features/coordination/coordinator.ts` | The ask coordinator. The only code that changes requests or destinations |
| `src/features/coordination/invariants.ts` | Eleven safety properties, checked by the tests and the simulator |
| `src/features/matching/engine.ts` | Eligibility, readiness, ranking and recommendation |
| `src/features/simulator/scenarios.ts` | Scenarios A to D and their runner |
| `src/features/simulator/stress.ts` | Repeatable random runs for "Try to break it" |
| `src/features/matching/flips.ts` | "What would change this recommendation?" |
| `src/features/escalation/` | Escalation engine, and the voice and SMS integration points |
| `src/features/passport/passport.ts` | Shift, restriction and capacity rules |
| `src/features/handover/atmist.ts` | ATMIST fields and input checks |
| `src/features/access/access.ts` | What each role may see and export |
| `src/features/reports/` | Report contents, then PDF and CSV writers |
| `src/features/copilot/copilot.ts` | Rules-based question answering |
| `src/features/environment/environment.ts` | Environment state and data provenance |
| `src/features/*.test.ts` | Automated tests |
| `src/features/regression.test.tsx` | One group per pre-submission audit finding |
| `tests/browser-regression.mjs` | Checks that need real clicks |
| `src/hooks/store.tsx` | Saves state to localStorage, runs the simulated clock, syncs tabs |
| `src/layouts`, `src/components`, `src/pages` | Screens |

## How a change happens

1. A screen sends a command, such as `ACCEPT`.
2. `coordinate(world, command)` returns a new world, or the unchanged world and an error message.
3. The store saves the new world and the screens redraw.

`coordinate` is pure. Time is also a command (`ADVANCE_TO`), so each deadline fires at its own time and in order, and the same commands always give the same result.

## Request states

Each request belongs to one hospital and one incident. The destination is stored on the incident, separately.

| State | Meaning | Can move to |
|---|---|---|
| `REQUEST_SENT` | Sent, not delivered | Received, acknowledged, accepted, rejected, timeout, released, arrived |
| `REQUEST_RECEIVED` | Delivered, nobody has answered | Acknowledged, accepted, rejected, timeout, released, arrived |
| `ACKNOWLEDGED` | Seen. Not a yes | Accepted, rejected, timeout, released, arrived |
| `ACCEPTED` | Explicit yes, with an expiry | Confirmed, withdrawn, released, arrived |
| `REJECTED` | Explicit no, until it expires or the hospital changes it | Accepted, arrived |
| `TIMEOUT` | No answer. Never a yes | Accepted (marked late), rejected, arrived |
| `RESERVATION_CONFIRMED` | The chosen destination. The hospital prepares | Withdrawn, released, arrived |
| `RESERVATION_RELEASED` | No longer needed, or expired | Arrived |
| `CAPACITY_CHANGED` | The hospital withdrew its yes | Arrived |
| `PATIENT_ARRIVED` | Final | None |

Asking a hospital again creates a new request with the next attempt number.

## Matching

Four separate steps:

1. **Eligibility.** Every required capability must be confirmed for the current shift and not restricted, and the hospital must be at most 25 minutes beyond the nearest stabilising department. Travel time never makes up for a missing capability.
2. **Readiness.** A ready report starts at 90%, limited at 60%, not ready at 10%, unknown at 40%. Reports above 40% drift toward 40%, halving the gap every 2 hours. Unknown readiness and reports older than 4 hours are capped at 50%.
3. **Acceptance.** Only an explicit yes counts. It halves the remaining doubt: confidence = 1 − (1 − readiness) × 0.5.
4. **Ranking.** Expected time = ETA + (1 − confidence) × 30 minutes. Lowest wins among eligible hospitals that said yes.

If nobody has said yes, the current destination is kept while it is still suitable. If no suitable hospital is left, or the patient is unstable, the nearest stabilising department is recommended.

A confirmed destination is questioned only when another hospital that has said yes saves at least 3 minutes. Confirming releases all others, so in practice a change follows a withdrawal, rejection, expiry or deterioration.

All numbers are demonstration values in `MODEL`, at the top of `engine.ts`.

## Is a yes still good?

`yesDoubt` in `engine.ts` is the only rule for this, and `requestStatus` gives the wording. It is worked out when shown and never stored, so the acceptance record does not change.

## Two ambulances, one hospital

Each acceptance carries the number of other committed patients the hospital user could see. If that number has changed, the coordinator refuses the answer and asks the user to review it.

## Escalation

Each request gets an escalation record with a copy of the current settings. It is driven by the same deadline queue as timeouts. Steps run in order: hospital alert, Control Room, optional SMS, simulated calls. A yes, no, withdrawal, release or arrival cancels it. Control Room can take over, which stops the automatic steps. The module has no code path that accepts a request or sets a destination.

## Environment

`DEPLOYMENT` in `environment.ts` lists what is really configured. The app falls back to Demonstration if any requirement is missing. These values are declarations in the code; a real deployment must prove them on a server.

## Reports

A report is built as plain data from a copy of the world already cut down to the viewer's scope, then written as PDF (jsPDF, loaded on first use) or CSV. The ID holds the report type, UTC time and a content checksum. The checksum is for reference and does not prevent tampering.

## What would change for production

The coordinator and matching engine could move to a server unchanged, because they do not depend on the browser. The store would be replaced by an authenticated API and a transactional database. See [SECURITY.md](SECURITY.md).

## Recommendation gates

Four separate questions, asked in this order. None can answer another.

| Question | Source | If the answer is no |
|---|---|---|
| Can it treat this patient? | Shift declarations, restrictions, distance | Excluded |
| Does it have room? | The hospital's capacity report | Not recommended, unless it explicitly confirms this patient |
| How ready is it? | The readiness report and its age | Ranked lower |
| Has it said yes? | The hospital's own answer | Shown as unconfirmed |

`standingOf()` gives the exact reason for each hospital, and every screen and report uses it. `objections()` lists what a person must confirm before heading somewhere that is not recommended. The coordinator refuses the command without that confirmation, so a screen cannot skip it.

A recommendation of kind `DECIDE` means FirstDoor makes none. Its `hospitalId` is only the current destination, so the ambulance keeps moving.
