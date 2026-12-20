import { useState } from 'react';
import { restrictionsNow } from '../components/Passport';
import { Empty, Facts, Notice, PageHeader, Panel, Tag } from '../components/ui';
import { CAPABILITY_LABEL } from '../data/seed';
import { SHIFTS, effectiveCapability, shiftAt } from '../features/passport/passport';
import { MODEL, capacityOf, capacityTime, readinessOf, readinessTime } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import type { Capability, Shift } from '../types';
import { ageText, dayTime, shortTime } from '../utils/format';

const ALL = Object.keys(CAPABILITY_LABEL) as Capability[];

export function Registry() {
  const { world } = useStore();
  const { download, busy } = useDownload();
  const now = world.now, shift = shiftAt(now), ago = (t: number | null) => ageText(t === null ? null : (now - t) / 60_000);
  const [cap, setCap] = useState<Capability | ''>('');
  const [open, setOpen] = useState('SIM-01');
  const list = world.hospitals.filter((h) => !cap || h.capabilities[cap]);
  const h = world.hospitals.find((x) => x.id === open)!, v = readinessOf(h, world.now);
  return (
    <>
      <PageHeader title="Hospital Registry" actions={<>
        <button className="btn" disabled={!!busy} onClick={() => void download('READINESS')}>Download CSV</button>
        <div className="field-inline"><label htmlFor="cap">Capability</label><select id="cap" value={cap} onChange={(e) => setCap(e.target.value as Capability | '')}><option value="">All</option>{ALL.map((c) => <option key={c} value={c}>{CAPABILITY_LABEL[c]}</option>)}</select></div></>}>
        Fictional facilities. Every ID starts with SIM-. None of them describes a real hospital.
      </PageHeader>
      <div className="console">
        <div className="col">
          <Panel title="Facilities" aside={`${list.length} of ${world.hospitals.length}`} flush>
            {!list.length ? <Empty title="No facility has this capability" /> : (
              <div className="table-wrap"><table className="stack">
                <thead><tr><th>Facility</th><th>Readiness</th><th>Capacity</th><th>Services this shift</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{list.map((x) => {
                  const r = readinessOf(x, world.now), s = (Object.keys(x.capabilities) as Capability[]).map((c) => effectiveCapability(x, c, now)), count = (k: string) => s.filter((c) => c === k).length;
                  return (
                    <tr key={x.id} className={x.id === open ? 'row-current' : ''}>
                      <td data-label="Facility"><b>{x.id}</b> {x.name}<div className="sub">{x.area}</div></td>
                      <td data-label="Readiness">{r.label}<div className="sub">{Math.round(r.score * 100)}% estimate, {ageText(r.ageMin).toLowerCase()}</div></td>
                      <td data-label="Capacity">{capacityOf(x, now).short}<div className="sub">{ago(capacityTime(x))}</div></td>
                      <td data-label="Services">{count('CONFIRMED')} confirmed{count('UNCONFIRMED') > 0 && <div className="sub">{count('UNCONFIRMED')} not confirmed</div>}{count('RESTRICTED') > 0 && <div className="sub text-bad">{count('RESTRICTED')} restricted</div>}{x.shifts[shift].declaredAt === null && <div className="sub">Shift not declared</div>}</td>
                      <td className="row-actions"><button className="btn btn-small" aria-pressed={x.id === open} onClick={() => setOpen(x.id)}>View<span className="sr"> {x.id}</span></button></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
            )}
          </Panel>
          <Panel title="How to read readiness">
            <ul className="prose">
              <li>It is a simulated estimate from the last report. It is never verified capacity.</li>
              <li>A report loses half of its extra weight every {MODEL.halfLifeMin / 60} hours.</li>
              <li>After {MODEL.staleAfterMin / 60} hours it is out of date. Unknown or out-of-date readiness counts for at most {MODEL.unknownCap * 100}%.</li>
              <li>A capability that is not confirmed does not qualify a hospital for definitive care.</li>
            </ul>
          </Panel>
        </div>
        <div className="col">
          <Panel title={`${h.id} ${h.name}`} aside="Readiness Passport">
            {h.shifts[shift].declaredAt === null && <Notice tone="warn" title="This shift has not been declared"><p>Specialist services count as not confirmed until it is.</p></Notice>}
            <Facts items={[
              ['Readiness', `${v.label}, ${Math.round(v.score * 100)}% estimate`], ['Last reported', readinessTime(h) !== null ? `${dayTime(readinessTime(h)!)} (${ageText(v.ageMin)})` : 'Never reported'],
              ['Capacity', `${capacityOf(h, now).short} (${ago(capacityTime(h)).toLowerCase()})`], ['Capacity source', h.capacity.source],
              ['Current shift', SHIFTS[shift]], ['Services last verified', h.shifts[shift].declaredAt ? dayTime(h.shifts[shift].declaredAt!) : 'Not verified for this shift'],
              ['Readiness source', h.readiness.source], ['Duty contact', h.dutyContact], ['Request channel', h.channelOnline ? 'Online (simulated)' : 'Offline (simulated)'], ['Area', `${h.area}, fictional`],
            ]} />
            <h3 className="section">Services now</h3>
            <p className="hint">A service being available does not mean there is room.</p>
            <table className="plain-table"><tbody>{ALL.map((c) => {
              const s = effectiveCapability(h, c, now);
              return <tr key={c}><td>{CAPABILITY_LABEL[c]}</td><td><Tag tone={s === 'CONFIRMED' ? 'good' : s === 'UNCONFIRMED' ? 'warn' : s === 'RESTRICTED' ? 'bad' : 'neutral'}>{s === 'CONFIRMED' ? (c === 'ED_STABILISE' ? 'Confirmed, all shifts' : 'Confirmed this shift') : s === 'UNCONFIRMED' ? 'Not confirmed' : s === 'RESTRICTED' ? 'Restricted' : 'Not available'}</Tag></td></tr>;
            })}</tbody></table>
            <h3 className="section">Shift declarations</h3>
            <table className="plain-table"><tbody>{(Object.keys(SHIFTS) as Shift[]).map((s) => { const d = h.shifts[s]; return <tr key={s}><td><b>{SHIFTS[s]}</b><div className="sub">{d.declaredAt ? `${dayTime(d.declaredAt)}, ${d.source}` : 'Never declared'}</div></td><td>{d.declaredAt === null ? <Tag tone="warn">Unknown</Tag> : d.notCovered.length ? `Not covered: ${d.notCovered.map((c) => CAPABILITY_LABEL[c]).join(', ')}` : 'All services covered'}</td></tr>; })}</tbody></table>
            <h3 className="section">Temporary restrictions</h3>
            {restrictionsNow(h, now).length ? <ul className="prose">{restrictionsNow(h, now).map((r) => <li key={r.id}><b>{CAPABILITY_LABEL[r.capability]}</b>: {r.reason.toLowerCase()}, until {shortTime(r.until)}</li>)}</ul> : <p className="muted">None active.</p>}
          </Panel>
        </div>
      </div>
    </>
  );
}
