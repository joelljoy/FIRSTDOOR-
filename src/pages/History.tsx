import { useState } from 'react';
import { Empty, PageHeader, Panel, Tag } from '../components/ui';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import type { EventType } from '../types';
import { ACTOR, EVENT, clockTime } from '../utils/format';

export function History() {
  const { world } = useStore();
  const { download, busy } = useDownload();
  const [incident, setIncident] = useState('');
  const [type, setType] = useState<EventType | ''>('');
  const list = world.events.filter((e) => (!incident || e.incidentId === incident) && (!type || e.type === type)).reverse();
  return (
    <>
      <PageHeader title="Coordination History" actions={<button className="btn" disabled={!!busy} onClick={() => void download('AUDIT')}>Download audit CSV</button>}>Every request, answer, change and arrival, newest first. Kept in this browser only.</PageHeader>
      <div className="filters">
        <div className="field"><label htmlFor="fi">Incident</label><select id="fi" value={incident} onChange={(e) => setIncident(e.target.value)}><option value="">All incidents</option>{world.incidents.map((i) => <option key={i.id}>{i.id}</option>)}</select></div>
        <div className="field"><label htmlFor="ft">Event type</label><select id="ft" value={type} onChange={(e) => setType(e.target.value as EventType | '')}><option value="">All events</option>{(Object.keys(EVENT) as EventType[]).map((t) => <option key={t} value={t}>{EVENT[t].label}</option>)}</select></div>
        <button className="btn" disabled={!incident && !type} onClick={() => { setIncident(''); setType(''); }}>Clear filters</button>
      </div>
      <Panel title="Events" aside={`${list.length} of ${world.events.length}`} flush>
        {!list.length ? <Empty title="No events match">Change or clear the filters.</Empty> : (
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>Time</th><th>Incident</th><th>Hospital</th><th>Event</th><th>Description</th><th>By</th></tr></thead>
            <tbody>{list.map((e) => (
              <tr key={e.seq}><td data-label="Time" className="mono nowrap">{clockTime(e.at)}</td><td data-label="Incident" className="nowrap">{e.incidentId ?? <span className="muted">None</span>}</td><td data-label="Hospital" className="nowrap">{e.hospitalId ?? <span className="muted">None</span>}</td>
                <td data-label="Event"><Tag tone={EVENT[e.type].tone}>{EVENT[e.type].label}</Tag></td><td data-label="Description">{e.text}</td><td data-label="By" className="nowrap">{ACTOR[e.actor]}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Panel>
    </>
  );
}
