# FirstDoor

A prototype for agreeing where an emergency patient should go before the ambulance reaches a hospital. Built for Singularity 2.0, PS-01.

**Everything in it is simulated.** Hospitals, ambulances, incidents, readiness and travel times are fictional. Do not use it for patient care.

## Run it

You need Node.js 22 or newer.

```
npm install
npm run dev
```

Open http://localhost:5180.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app for development |
| `npm test` | Runs all 127 tests (about a minute) |
| `npm run test:browser` | 20 checks that need real clicks, in the installed Chrome. Needs `npm run preview` running |
| `npm run build` | Type-checks and builds to `dist/` |
| `npm run preview` | Serves the production build at http://localhost:5181 |

The app makes no calls to outside services, so it runs offline once installed.

## Five-minute demo

1. **Scenario Simulator, scenario B.** Press Run scenario. SIM-05 says yes first. SIM-03 says yes later and is recommended. The table "Why not simply take the first yes?" shows the numbers.
2. **Scenario C.** Nobody answers. The ambulance keeps moving to its fallback and still arrives.
3. **Scenario D.** The hospital withdraws. The crew sees the backup and the extra minutes, then decides.
4. **By hand, in two tabs.** Open the app in two browser tabs side by side. Set one to Ambulance Crew and the other to Hospital Desk. Both show the same simulated world.
   - Crew: New incident, Create incident, Send request to top 3.
   - Hospital: pick a hospital, then Accept.
   - Crew: Confirm the hospital.
   - Hospital: Withdraw acceptance, and watch the crew tab.

5. **What would change this?** On the Ambulance Console, scroll below the hospital tables. Each line re-runs the recommendation with one thing changed, so the crew knows the next move in advance.
6. **Try to break it.** In the Scenario Simulator, press Run random shifts. It runs 2,400 random actions and checks every safety rule after each one.

The clock in the header runs in simulated time. Pause it while you talk, speed it up, or skip a minute. **Reset demo** restores the starting data. The clock starts running again after a reset, so pause it if you need to.

## Other features

- **Escalation.** An unanswered request raises an alert at the hospital, then in the Control Room, then simulated calls up to a limit. A picked-up call is never a yes. Settings are on the Safety screen.
- **Readiness Passport.** Services declared per shift, temporary restrictions and capacity, each with a time and source. A hospital that reports no space is not recommended unless it confirms it will take that patient.
- **ATMIST handover.** Write, preview, send, revise and download. Fixed choices and numbers only.
- **Reports & Exports.** Six PDFs and two CSVs, limited by role.
- **Ask Copilot.** Answers from the app's records using fixed rules. No AI model is connected.

## Roles

| Role | Screens |
|---|---|
| Control Room | Overview, Active Incidents, Ambulance Console, Registry, History, Reports, Simulator, Safety |
| Ambulance Crew | Ambulance Console, Registry, Reports, Simulator, Safety |
| Hospital Desk | Hospital Desk, Registry, Reports, Simulator, Safety |

The role menu is a demonstration feature. It is not sign-in: anyone can pick any role, and the limits run only in the browser.

## Known limits

- Data lives in one browser. Tabs share it, but two computers do not.
- If two tabs act within the same few milliseconds, one action can be lost. Check the History screen if something looks missing.
- If every tab is closed, the simulated clock stops and resumes from the same point.
- The clock can slow down or stop in a background tab. Browsers limit timers in hidden tabs, and the app does not replay a gap of more than 10 seconds, so that a commitment does not expire while nobody is looking. Pause the clock before you switch to something else, and keep the tab visible while you demonstrate.
- "Accepted, on the way" counts patients a hospital has said yes to who have not arrived, whether or not the crew has chosen it. Patients who have arrived are not counted, because the app never learns when they leave. It is not a verified occupancy count.
- If the browser cannot save, a warning stays on screen. That tab keeps working alone, and reloading it loses its changes.
- Below 1280 px wide, the copilot opens as a full-width panel. It lists the active incidents while it is open.
- When a person confirms an exception, the app records it but cannot check that they are authorised.
- The copilot matches keywords, so unusual wording may get "I cannot answer that".
- Travel time is straight-line distance on an invented grid.

More detail: [Architecture](docs/ARCHITECTURE.md), [Safety](docs/SAFETY.md), [Security](docs/SECURITY.md).
