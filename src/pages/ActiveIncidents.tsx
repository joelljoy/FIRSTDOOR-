import { useState } from 'react';
import { rangeText } from './AmbulanceConsole';
import { Empty, PageHeader, Panel, StateTag, Tag } from '../components/ui';
import { CATEGORY_RULES } from '../data/seed';
import { etaMin, latestRequest, recommend } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import type { PageId } from '../layouts/Shell';
import { duration, shortTime } from '../utils/format';

export function ActiveIncidents({ go }: { go: (p: PageId, id?: string) => void }) {
  const { world } = useStore();
  const [show, setShow] = useState<'ACTIVE' | 'DONE'>('ACTIVE');
  const list = world.incidents.filter((i) => (i.status === 'ACTIVE') === (show === 'ACTIVE')).reverse();
  return (
    <>
      <PageHeader title="Active Incidents" actions={<button className="btn btn-primary" onClick={() => go('ambulance')}>Open Ambulance Console</button>}>
        Each incident keeps its own destination, whatever the hospitals reply.
      </PageHeader>
      <div className="segmented narrow" role="group" aria-label="Show">
        <button aria-pressed={show === 'ACTIVE'} onClick={() => setShow('ACTIVE')}>Active ({world.incidents.filter((i) => i.status === 'ACTIVE').length})</button>
        <button aria-pressed={show === 'DONE'} onClick={() => setShow('DONE')}>Arrived or closed ({world.incidents.filter((i) => i.status !== 'ACTIVE').length})</button>
      </div>
      <Panel title={show === 'ACTIVE' ? 'Active' : 'Arrived or closed'} flush>
        {!list.length ? <Empty title={show === 'ACTIVE' ? 'No active incidents' : 'No arrivals yet'}>{show === 'ACTIVE' ? 'Create one in the Ambulance Console.' : 'Incidents move here once the patient arrives.'}</Empty> : (
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>Incident</th><th>Emergency</th><th>Destination</th><th>Hospital responses</th><th>Recommendation</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{list.map((i) => {
              const d = world.hospitals.find((h) => h.id === i.destinationId)!;
              const reqs = world.requests.filter((r) => r.incidentId === i.id && latestRequest(world, i.id, r.hospitalId) === r), rec = recommend(world, i);
              return (
                <tr key={i.id}>
                  <td data-label="Incident"><b>{i.id}</b><div className="sub">{i.ambulanceId}</div><div className="sub">{i.status === 'ACTIVE' ? `Started ${duration(world.now - i.createdAt)} ago` : `Arrived ${shortTime(i.arrivedAt!)}`}</div></td>
                  <td data-label="Emergency">{CATEGORY_RULES[i.category].label}<div className="sub">{i.stability === 'STABLE' ? 'Stable' : <Tag tone="bad">Unstable</Tag>}</div></td>
                  <td data-label="Destination"><b>{d.id}</b> {d.name}<div className="sub">{i.status === 'ACTIVE' ? `${rangeText(etaMin(i.position, d.at))}, demo estimate` : i.status === 'ARRIVED' ? 'Handover pending' : 'Closed'}</div></td>
                  <td data-label="Responses">{reqs.length ? <ul className="plain">{reqs.map((r) => <li key={r.id}><span className="mono">{r.hospitalId}</span> <StateTag world={world} request={r} /></li>)}</ul> : <span className="muted">None asked</span>}</td>
                  <td data-label="Recommendation">{i.status !== 'ACTIVE' ? <span className="muted">None</span> : i.review ? <Tag tone="warn">Review needed</Tag> : rec.kind === 'DECIDE' ? <Tag tone="warn">A person must decide</Tag> : rec.differsFromDestination ? <>Consider <b>{rec.hospitalId}</b></> : 'Keep destination'}</td>
                  <td className="row-actions">{i.status !== 'CLOSED' && <button className="btn btn-small" onClick={() => go('ambulance', i.id)}>Open<span className="sr"> {i.id}</span></button>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Panel>
    </>
  );
}
