import { useState } from 'react';
import { PageHeader, Panel } from '../components/ui';
import { REPORTS, canExport, scopeFor, type ReportType } from '../features/access/access';
import { latestHandover } from '../features/handover/atmist';
import { BASIS } from '../features/reports/build';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import { ROLE, clockTime } from '../utils/format';

export function Reports() {
  const { world, viewer } = useStore();
  const { download, busy } = useDownload();
  const w = scopeFor(world, viewer), hospital = viewer.role === 'HOSPITAL';
  const [inc, setInc] = useState(''), [hosp, setHosp] = useState('SIM-01');
  const incidentId = w.incidents.some((i) => i.id === inc) ? inc : w.incidents.at(-1)?.id ?? '';
  const hospitalId = hospital ? viewer.hospitalId : hosp;
  const types = (Object.keys(REPORTS) as ReportType[]).filter((t) => canExport(viewer, t)), hidden = Object.keys(REPORTS).length - types.length;
  const recent = world.events.filter((e) => e.type === 'REPORT_GENERATED' && (viewer.role === 'CONTROL' || (e.actor === viewer.role && (!hospital || e.hospitalId === viewer.hospitalId)))).slice(-8).reverse();
  const blocked = (t: ReportType) => (REPORTS[t].needs !== 'INCIDENT' ? '' : !incidentId ? 'No incident available' : t === 'ATMIST' && !latestHandover(w, incidentId, hospital ? hospitalId : undefined) ? `No handover sent for ${incidentId}` : '');
  return (
    <>
      <PageHeader title="Reports & Exports">Files hold only what the {ROLE[viewer.role]} role may see. The demo role is not a sign-in, so this limit is not access control. Every file is marked as synthetic data.</PageHeader>
      <div className="filters">
        <div className="field"><label htmlFor="ri">Incident</label><select id="ri" value={incidentId} onChange={(e) => setInc(e.target.value)}>{!w.incidents.length && <option value="">None</option>}{w.incidents.map((i) => <option key={i.id}>{i.id}</option>)}</select></div>
        {hospital ? <div className="field"><span className="label">Hospital</span><span className="fixed">{hospitalId}</span></div>
          : viewer.role === 'CONTROL' && <div className="field"><label htmlFor="rh">Hospital</label><select id="rh" value={hosp} onChange={(e) => setHosp(e.target.value)}>{w.hospitals.map((h) => <option key={h.id} value={h.id}>{h.id} {h.name}</option>)}</select></div>}
      </div>
      <div className="console">
        <div className="col">
          <Panel title="Available reports" flush aside={hidden > 0 ? `${hidden} more for other roles` : undefined}>
            <table className="stack"><thead><tr><th>Report</th><th>Covers</th><th>Format</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>{types.map((t) => {
                const r = REPORTS[t], why = blocked(t);
                return <tr key={t}><td data-label="Report"><b>{r.title}</b><div className="sub">{r.about}</div></td><td data-label="Covers" className="nowrap">{r.needs === 'INCIDENT' ? incidentId || 'None' : r.needs === 'HOSPITAL' ? hospitalId : t === 'READINESS' ? 'All hospitals' : t === 'SCENARIO' ? 'Scenarios A to D' : 'This session'}</td><td data-label="Format">{r.format}</td>
                  <td className="row-actions">{why ? <span className="sub">{why}</span> : <button className="btn btn-small" disabled={!!busy} onClick={() => void download(t, { incidentId: r.needs === 'INCIDENT' ? incidentId : undefined, hospitalId: r.needs === 'HOSPITAL' ? hospitalId : undefined })}>{busy === t ? 'Preparing' : 'Download'}<span className="sr"> {r.title}</span></button>}</td></tr>;
              })}</tbody></table>
          </Panel>
        </div>
        <div className="col">
          <Panel title="How values are marked"><ul className="prose">
            <li><b>{BASIS.REC}</b>: entered or logged in this session.</li><li><b>{BASIS.EST}</b>: worked out by a demo formula, such as travel time.</li><li><b>{BASIS.SIM}</b>: produced by the simulation, such as a phone call. Nothing real happened.</li>
          </ul></Panel>
          <Panel title="Recent downloads" flush>{recent.length ? <ul className="todo">{recent.map((e) => <li key={e.seq}><div className="break">{e.text}<div className="sub">{clockTime(e.at)}, {ROLE[e.actor as keyof typeof ROLE]}</div></div></li>)}</ul> : <div className="empty"><strong>None yet</strong></div>}</Panel>
        </div>
      </div>
    </>
  );
}
