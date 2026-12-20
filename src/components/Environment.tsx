import { useState, type FormEvent } from 'react';
import { DEPLOYMENT, ENVIRONMENTS, PROVENANCE, resolveEnvironment, unmet, type EnvironmentId } from '../features/environment/environment';
import { DEFAULT_ESCALATION, ladder } from '../features/escalation/engine';
import { useStore } from '../hooks/store';
import type { EscalationPolicy } from '../types';
import { Dialog, Panel, Tag } from './ui';

export function EnvironmentBar() {
  const [open, setOpen] = useState(false);
  const env = resolveEnvironment();
  return (
    <div className="sim-bar">
      <strong>{env.label.toUpperCase()}</strong><span>Simulated. Hospitals, patients, readiness, answers and travel times are synthetic. Not for clinical use.</span>
      <button className="link" onClick={() => setOpen(true)}>Where the data comes from</button>
      {open && (
        <Dialog title="Where the data comes from" onClose={() => setOpen(false)} actions={<button className="btn" onClick={() => setOpen(false)}>Close</button>}>
          <div className="dialog-scroll"><table><thead><tr><th>Information</th><th>Source</th><th>Basis</th></tr></thead><tbody>{PROVENANCE.map((p) => <tr key={p.item}><td><b>{p.item}</b></td><td>{p.source}</td><td>{p.basis}</td></tr>)}</tbody></table></div>
        </Dialog>
      )}
    </div>
  );
}

/** Read-only on purpose: the state follows from what is really configured. */
export function EnvironmentPanel() {
  const now = resolveEnvironment().id;
  return (
    <Panel title="Environment" flush aside="Set by configuration, not by a switch">
      <table className="stack"><thead><tr><th>State</th><th>Use</th><th>Still missing</th><th>Status</th></tr></thead>
        <tbody>{(Object.keys(ENVIRONMENTS) as EnvironmentId[]).map((id) => {
          const e = ENVIRONMENTS[id], gaps = unmet(id, DEPLOYMENT);
          return <tr key={id} className={id === now ? 'row-current' : ''}><td data-label="State"><b>{e.label}</b></td><td data-label="Use">{e.use}</td><td data-label="Still missing">{gaps.length ? <ul className="prose">{gaps.map((g) => <li key={g}>{g}</li>)}</ul> : 'Nothing'}</td><td data-label="Status" className="nowrap">{id === now ? <Tag tone="info">Active</Tag> : <Tag tone="warn">Blocked</Tag>}</td></tr>;
        })}</tbody></table>
    </Panel>
  );
}

const FIELDS: [keyof EscalationPolicy & ('ackDeadlineSec' | 'decisionDeadlineSec' | 'cooldownSec' | 'maxCallAttempts'), string, string][] = [
  ['ackDeadlineSec', 'Acknowledge within (s)', 'Then the first reminder is raised'],
  ['decisionDeadlineSec', 'Decide within (s)', 'For a request that was seen but not answered'],
  ['cooldownSec', 'Wait between steps (s)', 'So a hospital is not flooded'],
  ['maxCallAttempts', 'Simulated call attempts', 'From 0 to 5. Then escalation stops'],
];
const text = (p: EscalationPolicy) => Object.fromEntries(FIELDS.map(([k]) => [k, String(p[k])]));
const STEP = { IN_APP: 'hospital alert', CONTROL_ROOM: 'Control Room', SMS: 'SMS', VOICE: 'simulated call' };

export function EscalationSettings() {
  const { world, role, run, notify } = useStore(), p = world.settings.escalation;
  const [draft, setDraft] = useState<Record<string, string>>(() => text(p));
  const [enabled, setEnabled] = useState(p.enabled);
  const [sms, setSms] = useState(p.smsEnabled);
  const locked = role !== 'CONTROL', whole = FIELDS.every(([k]) => /^\d{1,5}$/.test(draft[k]));
  const next: EscalationPolicy = { ...p, enabled, smsEnabled: sms, ...Object.fromEntries(FIELDS.map(([k]) => [k, Number(draft[k])])) };
  const save = (e: FormEvent) => { e.preventDefault(); if (!run({ type: 'UPDATE_SETTINGS', settings: { escalation: next } })) notify('Escalation settings saved. They apply to new requests.'); };
  return (
    <Panel title="Escalation settings">
      <form className="form" onSubmit={save}>
        <p className="hint"><b>Demonstration values. Not clinically validated recommendations.</b></p>
        <label className="check"><input type="checkbox" checked={enabled} disabled={locked} onChange={(e) => setEnabled(e.target.checked)} />Chase unanswered requests</label>
        {FIELDS.map(([k, label, hint]) => <div className="field" key={k}><label htmlFor={k}>{label}</label><span className="hint" id={`${k}-h`}>{hint}</span><input id={k} aria-describedby={`${k}-h`} inputMode="numeric" value={draft[k]} aria-invalid={!/^\d{1,5}$/.test(draft[k])} disabled={locked} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></div>)}
        <label className="check"><input type="checkbox" checked={sms} disabled={locked} onChange={(e) => setSms(e.target.checked)} />Include an SMS step</label>
        <p className="hint">No SMS or phone provider is configured. The SMS step is logged as skipped and calls are simulated.</p>
        {whole && enabled && <p className="hint">Order: {ladder({ ...next, maxCallAttempts: Math.min(next.maxCallAttempts, 5) }).map((s) => STEP[s]).join(', ')}.</p>}
        <div className="actions">
          <button className="btn btn-primary" disabled={locked || !whole}>Save escalation</button>
          <button type="button" className="btn" disabled={locked} onClick={() => { setDraft(text(DEFAULT_ESCALATION)); setEnabled(true); setSms(false); }}>Use defaults</button>
        </div>
        {locked && <p className="hint">Only the Control Room role can change these.</p>}
      </form>
    </Panel>
  );
}
