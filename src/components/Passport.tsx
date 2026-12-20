import { useState } from 'react';
import { CAPABILITY_LABEL } from '../data/seed';
import { capacityOf, capacityTime } from '../features/matching/engine';
import { CAPACITY, RESTRICTION_REASONS, SHIFTS, shiftAt } from '../features/passport/passport';
import { useStore } from '../hooks/store';
import type { Capability, CapacityLevel, Hospital, Restriction, Shift } from '../types';
import { ageText, dayTime, shortTime } from '../utils/format';
import { Panel, Tag } from './ui';

const ago = (w: number, t: number | null) => ageText(t === null ? null : (w - t) / 60_000);
export const restrictionsNow = (h: Hospital, now: number): Restriction[] => h.restrictions.filter((r) => !r.endedAt && r.from <= now && now < r.until);

export function CapacityPanel({ h }: { h: Hospital }) {
  const { world, run, notify } = useStore();
  return (
    <Panel title="Report capacity" aside={ago(world.now, capacityTime(h))}>
      <p>Is there room right now? Current report: <b>{h.capacity.level === 'UNKNOWN' ? capacityOf(h, world.now).short : CAPACITY[h.capacity.level]}</b></p>
      <div className="segmented" role="group" aria-label="Report capacity">
        {(['SPACE', 'TIGHT', 'FULL', 'UNKNOWN'] as CapacityLevel[]).map((l) => <button key={l} aria-pressed={h.capacity.level === l} onClick={() => { if (!run({ type: 'REPORT_CAPACITY', hospitalId: h.id, level: l })) notify(`Capacity reported: ${CAPACITY[l].toLowerCase()}.`); }}>{{ SPACE: 'Space', TIGHT: 'Tight', FULL: 'No space', UNKNOWN: 'Unknown' }[l]}</button>)}
      </div>
      <p className="hint">Reporting no space stops new recommendations. Patients you already accepted are not withdrawn: confirm or withdraw each one.</p>
    </Panel>
  );
}

export function ServicesPanel({ h }: { h: Hospital }) {
  const { world, run, notify } = useStore();
  const current = shiftAt(world.now), services = (Object.keys(h.capabilities) as Capability[]).filter((c) => h.capabilities[c] === 'CONFIRMED' && c !== 'ED_STABILISE');
  const [shift, setShift] = useState<Shift>(current);
  const [off, setOff] = useState<Capability[]>(h.shifts[current].notCovered);
  const [cap, setCap] = useState<Capability | ''>('');
  const [reason, setReason] = useState(RESTRICTION_REASONS[0]);
  const [minutes, setMinutes] = useState(60);
  const declared = h.shifts[shift].declaredAt, now = restrictionsNow(h, world.now), free = services.filter((c) => !now.some((r) => r.capability === c)), chosen = free.includes(cap as Capability) ? cap : free[0] ?? '';
  const pick = (s: Shift) => { setShift(s); setOff(h.shifts[s].notCovered); };
  return (
    <Panel title="Services by shift" aside={declared ? `Declared ${dayTime(declared)}` : <Tag tone="warn">Not declared</Tag>}>
      <div className="field"><label htmlFor="shift">Shift</label><select id="shift" value={shift} onChange={(e) => pick(e.target.value as Shift)}>{(Object.keys(SHIFTS) as Shift[]).map((s) => <option key={s} value={s}>{SHIFTS[s]}{s === current ? ' (now)' : ''}</option>)}</select></div>
      <fieldset><legend>Covered on this shift</legend><div className="checks">{services.map((c) => <label key={c}><input type="checkbox" checked={!off.includes(c)} onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== c) : [...off, c])} />{CAPABILITY_LABEL[c]}</label>)}</div></fieldset>
      <div className="actions"><button className="btn" onClick={() => { if (!run({ type: 'DECLARE_SHIFT', hospitalId: h.id, shift, notCovered: off })) notify(`${SHIFTS[shift].split(',')[0]} shift declared.`); }}>Declare shift</button></div>
      <h3 className="section">Temporary restrictions</h3>
      {now.length ? <ul className="todo flat">{now.map((r) => <li key={r.id}><div><b>{CAPABILITY_LABEL[r.capability]}</b><div className="sub">{r.reason}, until {shortTime(r.until)}</div></div><button className="btn btn-small" onClick={() => run({ type: 'END_RESTRICTION', hospitalId: h.id, restrictionId: r.id })}>End<span className="sr"> restriction on {CAPABILITY_LABEL[r.capability]}</span></button></li>)}</ul> : <p className="muted">None active.</p>}
      {chosen && <>
        <div className="form-row tight">
          <div className="field"><label htmlFor="rcap">Service</label><select id="rcap" value={chosen} onChange={(e) => setCap(e.target.value as Capability)}>{free.map((c) => <option key={c} value={c}>{CAPABILITY_LABEL[c]}</option>)}</select></div>
          <div className="field"><label htmlFor="rmin">For</label><select id="rmin" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[30, 60, 120, 240].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="rwhy">Reason</label><select id="rwhy" value={reason} onChange={(e) => setReason(e.target.value)}>{RESTRICTION_REASONS.map((r) => <option key={r}>{r}</option>)}</select></div>
        <div className="actions"><button className="btn" onClick={() => { if (!run({ type: 'ADD_RESTRICTION', hospitalId: h.id, capability: chosen as Capability, reason, minutes })) notify(`${CAPABILITY_LABEL[chosen as Capability]} restricted. Crews heading here for it are told.`); }}>Add restriction</button></div>
      </>}
    </Panel>
  );
}
