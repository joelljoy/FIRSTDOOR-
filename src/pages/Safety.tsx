import { useState, type FormEvent } from 'react';
import { EnvironmentPanel, EscalationSettings } from '../components/Environment';
import { Notice, PageHeader, Panel, Tag } from '../components/ui';
import { DEFAULT_SETTINGS } from '../data/seed';
import { MODEL } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import type { Settings } from '../types';

const IMPLEMENTED: [string, string][] = [
  ['Clinical eligibility is a hard gate', 'A hospital missing a required capability is never recommended for definitive care, however near it is.'],
  ['Unstable patients are not driven past help', 'The recommendation becomes the nearest hospital with a confirmed stabilising emergency department that does not report no space.'],
  ['No answer never stops the ambulance', 'Every incident has a destination before any hospital is asked.'],
  ['Silence never means yes', 'An unanswered request becomes a timeout. Only an explicit hospital action records a yes.'],
  ['People decide', 'The system suggests. Only the crew or Control Room changes a destination. Overrides are allowed and recorded.'],
  ['Arrival is always possible', 'Arrival can be recorded at any hospital, whatever it replied.'],
  ['A commitment is not a bed', 'Accepting means preparing. It expires and can be withdrawn.'],
  ['A phone call is not a yes', 'Escalation can raise alerts and record simulated calls. It cannot accept a patient or change a destination.'],
  ['No space means not recommended', 'A hospital reporting no space is left out unless it explicitly confirms it will take that patient. Anyone else choosing it must confirm the exact reasons.'],
  ['Full and unstable: a person decides', 'If the nearest stabilising department reports no space, FirstDoor gives no recommendation. No clinician-approved rule exists yet.'],
  ['A service is not a bed', 'Capability, capacity and readiness are reported separately. A missing shift declaration counts as not confirmed.'],
  ['Two ambulances, one hospital', 'The hospital must see how many patients it has already accepted before saying yes again.'],
];
const BROWSER_ONLY: [string, string][] = [
  ['Role views', 'The role menu hides screens. Anyone can pick any role, because there is no sign-in.'],
  ['Hospital Desk scope', 'The desk shows one hospital at a time, but anyone can switch to another hospital.'],
  ['Report and copilot limits', 'Built from a copy of the data cut down to the chosen role. The full data is still in this browser.'],
  ['Confirmation of exceptions', 'A person must tick that they are authorised. The app records it but cannot check it.'],
  ['Event log', 'Kept for the demo. It can be edited or deleted, so it is not evidence.'],
];
const PRODUCTION: [string, string][] = [
  ['Server-side authentication', 'The demo role menu is not sign-in. Anyone using this browser can act as any role.'],
  ['Role-based access control', 'Rules must be enforced on a server. Here they only shape the screens.'],
  ['Secure transport', 'TLS for every connection. This prototype makes no network requests for data.'],
  ['Server-side validation', 'All rules currently run in the browser, where a user could alter them.'],
  ['Rate limiting', 'To stop request flooding and password guessing.'],
  ['Audit integrity', 'The event log is ordinary browser storage. It can be edited or deleted.'],
  ['Data retention', 'Periods, deletion and access need legal advice and hospital agreement.'],
  ['Encryption and compliance', 'Not implemented and not claimed.'],
];
const LIMITS = ['No real hospital integrations', 'No live ambulance tracking', 'No real hospital availability feed', 'No real phone or SMS integration', 'No clinical validation', 'No production deployment approval'];
const FIELDS: [Exclude<keyof Settings, 'escalation'>, string, string][] = [
  ['responseTimeoutSec', 'Time to answer', 'Then the request is marked as no answer'],
  ['offerExpirySec', 'Unused yes expires after', 'When the crew has not confirmed it'],
  ['confirmedGraceSec', 'Confirmed hold after ETA', 'Then the hospital is released'],
  ['noHoldSec', 'A no holds for', 'Unless the hospital changes its answer'],
];

function Timers() {
  const { world, role, run, notify } = useStore();
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(([k]) => [k, String(world.settings[k])])));
  const ok = (v: string) => /^\d+$/.test(v) && +v >= 5 && +v <= 86400;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!run({ type: 'UPDATE_SETTINGS', settings: Object.fromEntries(FIELDS.map(([k]) => [k, +draft[k]])) })) notify('Demo timers saved. They apply to new requests and answers.');
  };
  return (
    <Panel title="Demo timers">
      <form onSubmit={save} className="form">
        <p className="hint">In simulated seconds, from 5 to 86400. These are demonstration values, not operational targets.</p>
        {FIELDS.map(([k, label, hint]) => (
          <div className="field" key={k}><label htmlFor={k}>{label}</label><span className="hint" id={`${k}-h`}>{hint}</span>
            <input id={k} aria-describedby={`${k}-h`} aria-invalid={!ok(draft[k])} inputMode="numeric" value={draft[k]} disabled={role !== 'CONTROL'} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></div>
        ))}
        <div className="actions">
          <button className="btn btn-primary" disabled={role !== 'CONTROL' || !FIELDS.every(([k]) => ok(draft[k]))}>Save timers</button>
          <button type="button" className="btn" disabled={role !== 'CONTROL'} onClick={() => setDraft(Object.fromEntries(FIELDS.map(([k]) => [k, String(DEFAULT_SETTINGS[k])])))}>Use defaults</button>
        </div>
        {role !== 'CONTROL' && <p className="hint">Only the Control Room role can change timers.</p>}
      </form>
    </Panel>
  );
}

const Rows = ({ rows, tone, tag }: { rows: [string, string][]; tone: 'good' | 'warn' | 'bad'; tag: string }) => (
  <table className="stack"><thead><tr><th>Topic</th><th>What this means</th><th>Status</th></tr></thead>
    <tbody>{rows.map(([a, b]) => <tr key={a}><td data-label="Topic"><b>{a}</b></td><td data-label="Meaning">{b}</td><td data-label="Status" className="nowrap"><Tag tone={tone}>{tag}</Tag></td></tr>)}</tbody></table>
);

export function Safety() {
  return (
    <>
      <PageHeader title="Safety & Security">What this prototype does, what it does not do, and what real use would need.</PageHeader>
      <Notice tone="bad" title="Do not use this prototype for patient care"><p>It has had no clinical validation, security test or approval, and it meets no regulatory standard. All data is fictional.</p></Notice>
      <div className="console">
        <div className="col">
          <EnvironmentPanel />
          <Panel title="Safeguards working in this demonstration" flush aside="Tested in software. Not clinically validated"><Rows rows={IMPLEMENTED} tone="good" tag="In this demo" /></Panel>
          <Panel title="Limits enforced only in the browser" flush aside="Not security controls"><Rows rows={BROWSER_ONLY} tone="warn" tag="Can be bypassed" /></Panel>
          <Panel title="Security controls required for production" flush><Rows rows={PRODUCTION} tone="bad" tag="Not built" /></Panel>
        </div>
        <div className="col">
          <Panel title="Needs clinician approval">
            <ul className="prose">
              <li>Required capabilities for each emergency category.</li>
              <li>What counts as unstable.</li>
              <li>Whether an unstable patient may go to the nearest department when it reports no space.</li>
              <li>The {MODEL.bypassLimitMin}-minute limit on driving past the nearest stabilising department.</li>
              <li>The readiness model, including the {MODEL.redirectMin}-minute cost of a wrong hospital.</li>
            </ul>
            <p>All of these are draft demonstration values.</p>
          </Panel>
          <Panel title="Privacy">
            <ul className="prose">
              <li>Synthetic incidents only. There is no field for a name, phone number, address or record number. The handover uses fixed choices and numbers only.</li>
              <li>Pickup is a fictional zone, not a location.</li>
              <li>A hospital desk sees only the requests sent to it, and ambulances heading to it.</li>
              <li>Downloaded reports leave the app's control. They hold only what the chosen role may see.</li>
              <li>Data stays in this browser. Reset demo replaces it with the sample data.</li>
            </ul>
          </Panel>
          <Panel title="Limitations"><ul className="prose">{LIMITS.map((l) => <li key={l}>{l}</li>)}</ul></Panel>
          <EscalationSettings />
          <Timers />
        </div>
      </div>
    </>
  );
}
