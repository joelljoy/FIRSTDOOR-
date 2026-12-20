import { useState } from 'react';
import { rangeText } from './AmbulanceConsole';
import { RouteSchematic } from '../components/RouteSchematic';
import { Empty, Facts, PageHeader, Panel, StateTag, Timeline } from '../components/ui';
import { CATEGORY_RULES } from '../data/seed';
import { escalationFor, escalationLine } from '../features/escalation/engine';
import { HELD, OPEN, capacityOf, etaMin, isSettled, yesDoubt, latestRequest, readinessOf, recommend } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import type { PageId } from '../layouts/Shell';
import { REVIEW, ageText, duration } from '../utils/format';

export function Overview({ go }: { go: (p: PageId, id?: string) => void }) {
  const { world, run } = useStore();
  const [pick, setPick] = useState('');
  const active = world.incidents.filter((i) => i.status === 'ACTIVE'), ids = new Set(active.map((i) => i.id));
  const live = world.requests.filter((r) => ids.has(r.incidentId));
  const inc = active.find((i) => i.id === pick) ?? active.find((i) => i.review) ?? active[0];
  const review = active.filter((i) => i.review);
  const silent = live.filter((r) => (r.state === 'TIMEOUT' || (OPEN.includes(r.state) && !!escalationFor(world, r.id)?.attempts.length)) && latestRequest(world, r.incidentId, r.hospitalId) === r && !isSettled(world, r.incidentId));
  const unsure = live.filter((r) => yesDoubt(world, r)).length;
  const counts: [string, number, string][] = [
    ['Active incidents', active.length, 'Ambulances with a patient'],
    ['Pending requests', live.filter((r) => OPEN.includes(r.state)).length, 'Waiting for a hospital'],
    ['Accepted commitments', live.filter((r) => HELD.includes(r.state)).length, unsure ? `${unsure} need${unsure > 1 ? '' : 's'} checking` : 'Explicit yes, still held'],
    ['Rejected requests', world.requests.filter((r) => r.state === 'REJECTED').length, 'Since the demo was reset'],
  ];
  return (
    <>
      <PageHeader title="Overview">Control Room view of every simulated incident.</PageHeader>
      <dl className="counts">{counts.map(([label, n, sub]) => <div key={label}><dt>{label}</dt><dd>{n}</dd><small>{sub}</small></div>)}</dl>
      <div className="console">
        <div className="col">
          <Panel title="Needs attention" aside={`${review.length + silent.length}`} flush>
            {!review.length && !silent.length ? <Empty title="Nothing needs attention">Withdrawals, rejections by a destination and unanswered requests appear here.</Empty> : (
              <ul className="todo">
                {review.map((i) => <li key={i.id}><div><b>{i.id}</b> {i.review!.cause === 'DETERIORATED' ? 'patient deteriorated' : `${i.review!.hospitalId} ${REVIEW[i.review!.cause]}`}<div className="sub">Still heading to {i.destinationId}. {((r) => (r.kind === 'DECIDE' ? `A person must decide: ${r.options.join(' or ')}` : `Suggested: ${r.hospitalId}`))(recommend(world, i))}</div></div><button className="btn btn-small" onClick={() => go('ambulance', i.id)}>Review {i.id}</button></li>)}
                {silent.map((r) => {
                  const e = escalationFor(world, r.id), line = escalationLine(e), duty = world.hospitals.find((h) => h.id === r.hospitalId)!.dutyContact;
                  return <li key={r.id}><div><b>{r.incidentId}</b> no decision from {r.hospitalId}<div className="sub">{e?.status === 'HANDLED' ? `You are handling it. ${duty}` : <>{line && `Automatic steps: ${line}. `}{e?.nextAt ? `Next step in ${duration(e.nextAt - world.now)}.` : `Phone the hospital. ${duty}`}</>}</div></div>
                    <div className="actions">{(e?.status === 'ACTIVE' || e?.status === 'EXHAUSTED') && <button className="btn btn-small" onClick={() => run({ type: 'TAKE_OVER_ESCALATION', requestId: r.id })}>Take over<span className="sr"> {r.incidentId} {r.hospitalId}</span></button>}<button className="btn btn-small" onClick={() => go('ambulance', r.incidentId)}>Open {r.incidentId}</button></div></li>;
                })}
              </ul>
            )}
          </Panel>
          <Panel title="Active ambulance" aside={active.length > 1 && inc && (
            <div className="field-inline"><label htmlFor="pick" className="sr">Incident</label><select id="pick" value={inc.id} onChange={(e) => setPick(e.target.value)}>{active.map((i) => <option key={i.id} value={i.id}>{i.id}, {i.ambulanceId}</option>)}</select></div>)}>
            {!inc ? <Empty title="No active ambulance">Create an incident in the Ambulance Console.</Empty> : (() => {
              const d = world.hospitals.find((h) => h.id === inc.destinationId)!, r = latestRequest(world, inc.id, d.id);
              return (
                <div className="split">
                  <RouteSchematic incident={inc} hospitals={world.hospitals} />
                  <div>
                    <Facts items={[['Ambulance', inc.ambulanceId], ['Emergency', CATEGORY_RULES[inc.category].label], ['Condition', inc.stability === 'STABLE' ? 'Stable' : 'Unstable'],
                      ['Destination', <><b>{d.id}</b> {d.name}</>], ['ETA, demo estimate', rangeText(etaMin(inc.position, d.at))], ['Hospital response', r ? <StateTag world={world} request={r} /> : 'Not asked']]} />
                    <div className="actions"><button className="btn" onClick={() => go('ambulance', inc.id)}>Open in console</button></div>
                  </div>
                </div>
              );
            })()}
          </Panel>
          <Panel title="Hospital readiness" flush aside="Simulated reports, not verified capacity">
            <div className="table-wrap"><table className="stack">
              <thead><tr><th>Hospital</th><th>Report</th><th>Age</th><th className="num">Estimate</th><th>Capacity</th><th className="num">Accepted, on the way</th></tr></thead>
              <tbody>{world.hospitals.map((h) => { const v = readinessOf(h, world.now); return (
                <tr key={h.id}><td data-label="Hospital"><b>{h.id}</b> {h.name}</td><td data-label="Report">{v.label}</td><td data-label="Age">{ageText(v.ageMin)}</td>
                  <td data-label="Estimate" className="num">{Math.round(v.score * 100)}%</td><td data-label="Capacity">{capacityOf(h, world.now).short}</td><td data-label="Accepted, on the way" className="num">{world.requests.filter((r) => r.hospitalId === h.id && HELD.includes(r.state)).length}</td></tr>); })}</tbody>
            </table></div>
            <p className="table-note">Accepted, on the way: patients a hospital has said yes to who have not arrived, whether or not the crew has chosen it. It is not an occupancy count. Patients who have arrived are not included.</p>
          </Panel>
        </div>
        <div className="col">
          <Panel title="Recent coordination events" flush aside={<a href="#/history">All events</a>}><Timeline events={world.events.slice(-14).reverse()} /></Panel>
        </div>
      </div>
    </>
  );
}
