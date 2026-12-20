# Safety

**This prototype has had no clinical validation. Do not use it for patient care.**

## Rules in the prototype

| Rule | How it works | How it is tested |
|---|---|---|
| Every active ambulance has a destination | A fallback is set when the incident is created, before anyone is asked | Safety property `DEST` |
| Waiting never stops the ambulance | Movement does not depend on any request | Timeout test, scenario C |
| Silence is never a yes | Unanswered requests become `TIMEOUT` | Safety property `YES` |
| Missing or unconfirmed capability excludes a hospital | Hard filter before ranking | Safety property `GATE` |
| Unstable patients go to the nearest stabilising department | Recommendation switches and specialist matching pauses. If that department reports no space, see below | Matching tests |
| Only a person changes the destination | The system suggests. Withdrawal, rejection and deterioration raise a review | Checked at every step of 400 random runs |
| One confirmed destination | Confirming releases all others | Safety property `ONE` |
| A late yes never replaces a confirmed destination | It is recorded, then released | Coordinator test |
| Arrival is always possible | No check on request state | Safety property `ARRIVE` |
| No commitment lasts forever | Every yes has an expiry | Safety property `EXPIRY` |
| Escalation cannot accept or divert | It only records alerts and simulated calls, within a retry limit | Safety properties `LIMIT` and `NOCALL`, escalation tests |
| A service is not a bed | Capability, readiness, capacity and acceptance are separate | All 84 combinations tested |
| No space means not recommended | The hospital is left out until it reports space or explicitly confirms that patient | Safety property `SPACE`, capacity tests |
| An earlier yes does not survive a "no space" report | The hospital must confirm again or withdraw. The crew is alerted and the destination stays | Capacity tests |
| Unknown capacity is never shown as space | A report of space older than 4 hours counts as unknown. "No space" counts until the hospital reports space or tight. Reporting "unknown" does not undo it | Capacity and regression tests |
| Not ready is never the default | The crew is alerted, and going there needs explicit confirmation. If it is the only suitable hospital, a person decides | Regression tests |
| A serious alert stays until a person deals with it | Other events and a late yes cannot clear a deterioration or lost-service alert, or confirm the hospital meanwhile | Regression tests, 300 random runs |
| A doubtful yes is never shown as confirmed | If the hospital later reports no space or not ready, or a needed service is not confirmed, every screen, report and copilot answer says it needs checking. The yes stays on record | Regression and browser tests |
| An expired yes is noticed | If it was for the current destination, the crew and Control Room are alerted | Regression tests |
| An undeclared shift is not confirmed | Specialist services stop counting until declared | Passport tests |
| Losing a needed service alerts the crew | A restriction or shift change raises a review. The destination stays | Passport tests |
| Crew can override | Needs explicit confirmation of the exact reasons, which are recorded. Refused without it, or if a new reason has appeared since | Capacity, regression and browser tests |

The 400 random runs use two or three ambulances and up to 40 random actions each. All eleven safety properties are checked after every action. This tests the coordination rules. It says nothing about clinical benefit.

## When the nearest stabilising department reports no space

Whether to go there anyway is a clinical decision, and **no clinician has approved a rule for it**. So FirstDoor makes no recommendation. It shows the nearest department and the nearest one that does not report no space, with minutes for each, and asks a person to decide with medical direction. The ambulance keeps its current destination and keeps moving.

An approved rule can be set in `STABILISATION_RULE` in `src/features/matching/engine.ts`. It must name who approved it. None is set.

## What words mean on screen

- **Said yes**: the hospital commits to prepare. It is not a guaranteed bed.
- **Said yes, needs checking**: the hospital said yes, and a later report puts that in doubt. It has not withdrawn. Someone should phone.
- **Accepted, on the way**: patients a hospital has said yes to who have not arrived. It is not an occupancy count, and arrived patients are not included.
- **Readiness estimate**: a simulated figure from the last report. It is not verified capacity.
- **Excluded**: the hospital lacks a confirmed capability, or is too far beyond the nearest stabilising department.

## Needs clinician approval

- Whether an unstable patient may go to the nearest department when it reports no space
- Whether an unstable patient may pass a nearer department that said no or reports it is not ready
- Required capabilities for each category
- The definition of unstable
- The 25-minute bypass limit
- Readiness values, how fast they fade, and the 30-minute cost of a wrong hospital
- Every timer and escalation threshold
- The ATMIST field lists

## Known safety gaps

- A wrong category gives a wrong hospital list. The app cannot detect this.
- A hospital can say yes without being ready.
- Calls are simulated. When nobody answers, a person must really phone.
- Emergency stabilisation counts in every shift, even an undeclared one, so that a nearest department always exists. Real use would need this confirmed.
- A hospital that has room but forgets to update a "no space" report stays off the list. Its age is shown, and the crew can still ask.
- Confirmations are recorded, but the app cannot check that the person is authorised.
- A hospital with unknown capacity can still be recommended. The screen says it is unknown.
- If the destination changes, the handover must be sent again. The console warns the crew, and it can still be sent after arrival until the incident closes.
- If an unstable patient's destination restricts a service the patient was listed as needing, the status says it needs checking, but no alert is raised, because only stabilisation is required at that point.
- After "not ready" then "unknown", the readiness estimate shows 40%, although the hospital is still not recommended.
- Travel times ignore roads, traffic and access.
- The attendant still has to use a screen during care. This has not been tested with crews.
