import { Fragment, useState } from 'react';
import { rangeText } from './AmbulanceConsole';
import { AtmistTable } from '../components/Handover';
import { CapacityPanel, ServicesPanel } from '../components/Passport';
import { Dialog, Empty, Facts, Notice, PageHeader, Panel, StateTag, Tag } from '../components/ui';
import { CAPABILITY_LABEL, CATEGORY_RULES } from '../data/seed';
import { REASONS, committedLoad, reasonInline } from '../features/coordination/coordinator';
import { escalationFor } from '../features/escalation/engine';
import { latestHandover } from '../features/handover/atmist';
import { HELD, OPEN, etaMin, latestRequest, outOfSpace, readinessOf, readinessTime, yesDoubt } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import type { HospitalRequest, Incident, ReadinessLevel, Reason } from '../types';
import { READINESS, ageText, dayTime, duration, shortTime } from '../utils/format';

export function HospitalDesk() {
  const { world, viewer, setDesk, run, notify } = useStore(), deskId = viewer.hospitalId;
  const [asking, setAsking] = useState<{ kind: 'REJECT' | 'WITHDRAW' | 'ACCEPT' | 'ABOVE'; id: string; load: number } | null>(null);
  const [sure, setSure] = useState(false);
  const [reason, setReason] = useState<Reason>('NO_ICU_BED');
  const h = world.hospitals.find((x) => x.id === deskId)!, ready = readinessOf(h, world.now), full = outOfSpace(h);
  const incident = (r: HospitalRequest) => world.incidents.find((i) => i.id === r.incidentId)!;
  const mine = world.requests.filter((r) => r.hospitalId === deskId && latestRequest(world, r.incidentId, deskId) === r);
  const isActive = (r: HospitalRequest) => incident(r).status === 'ACTIVE';
  const waiting = mine.filter((r) => isActive(r) && OPEN.includes(r.state));
  const expected = mine.filter((r) => HELD.includes(r.state));
  const missed = mine.filter((r) => isActive(r) && ['TIMEOUT', 'REJECTED'].includes(r.state));
  const past = mine.filter((r) => !waiting.includes(r) && !expected.includes(r) && !missed.includes(r)).reverse();
  // An ambulance may head here without a yes. The desk must not be surprised by it.
  const heading = world.incidents.filter((i) => i.status === 'ACTIVE' && i.destinationId === deskId && !expected.some((r) => r.incidentId === i.id));

  const chased = waiting.filter((r) => escalationFor(world, r.id)?.attempts.length);
  const handover = (i: Incident) => {
    const d = latestHandover(world, i.id, deskId);
    return d && (
      <details className="handover" open={d.acknowledgedAt === null}>
        <summary>Handover, revision {d.revision} <span className="muted">{d.acknowledgedAt ? `read at ${shortTime(d.acknowledgedAt)}` : 'not read yet'}</span></summary>
        <AtmistTable inc={i} h={d} />
        {d.acknowledgedAt === null && <div className="actions"><button className="btn btn-small" onClick={() => run({ type: 'ACK_HANDOVER', handoverId: d.id })}>Mark as read</button><span className="hint">Reading it does not accept the patient.</span></div>}
      </details>
    );
  };

  const accept = (r: HospitalRequest, load: number) => {
    if (!run({ type: 'ACCEPT', requestId: r.id, expectedLoad: load, aboveCapacity: full })) notify(`Yes recorded for ${r.incidentId}. This is a commitment to prepare.`);
  };
  const clickAccept = (r: HospitalRequest) => {
    const load = committedLoad(world, deskId, r.incidentId);
    setSure(false);
    if (load || full) setAsking({ kind: 'ACCEPT', id: r.id, load }); else accept(r, 0);
  };
  const target = asking && world.requests.find((r) => r.id === asking.id);
  const finish = () => {
    if (!asking || !target) return;
    if (asking.kind === 'ACCEPT') accept(target, asking.load);
    else if (asking.kind === 'ABOVE') { if (!run({ type: 'CONFIRM_ABOVE_CAPACITY', requestId: target.id })) notify(`Confirmed. The crew of ${target.incidentId} can see it.`); }
    else if (!run(asking.kind === 'REJECT' ? { type: 'REJECT', requestId: target.id, reason } : { type: 'WITHDRAW', requestId: target.id, reason, confirmed: true }))
      notify(asking.kind === 'REJECT' ? `No recorded for ${target.incidentId}.` : `Acceptance withdrawn for ${target.incidentId}. The crew has been told.`);
    setAsking(null);
  };

  const card = (r: HospitalRequest) => {
    const i = incident(r), held = HELD.includes(r.state), eta = etaMin(i.position, h.at), doubt = yesDoubt(world, r);
    return (
      <article key={r.id} className={`request ${held && !doubt ? 'request-held' : ''}`} aria-label={`Request ${r.incidentId}`}>
        <div className="request-head">
          <div><h3>{CATEGORY_RULES[i.category].label}</h3><span className="muted">{r.incidentId}{r.attempt > 1 ? `, attempt ${r.attempt}` : ''}</span></div>
          <StateTag world={world} request={r} />
        </div>
        <Facts items={[
          ['Arriving in', <b>{rangeText(eta)}</b>],
          ['Patient', <>{i.stability === 'STABLE' ? 'Stable' : <b className="text-bad">Unstable</b>}, age {i.ageBand.toLowerCase()}</>],
          ['Needs', i.required.map((c) => CAPABILITY_LABEL[c]).join(', ')],
          ['Request age', duration(world.now - r.sentAt)],
          held ? ['Hold ends', shortTime(r.holdUntil!)] : OPEN.includes(r.state) ? ['Answer within', <b>{duration(r.respondBy - world.now)}</b>] : ['Last update', shortTime(r.history.at(-1)!.at)],
          ['Other patients accepted, on the way', committedLoad(world, deskId, r.incidentId)],
        ]} />
        {handover(i)}
        {held && full && (r.aboveCapacityAt === undefined
          ? <Notice tone="bad" title="You reported no space after accepting this patient"><p>You are no longer recommended for {r.incidentId}. Confirm that you can still take this patient, or withdraw.</p><div className="actions"><button className="btn" onClick={() => { setSure(false); setAsking({ kind: 'ABOVE', id: r.id, load: 0 }); }}>Confirm we can take this patient</button></div></Notice>
          : <p className="hint">Accepted above reported capacity at {shortTime(r.aboveCapacityAt)}.</p>)}
        {doubt && (doubt.notReady || doubt.lost.length > 0) && <Notice tone="warn" title="Your yes needs checking"><p>You accepted {r.incidentId}, but {[doubt.notReady ? 'you now report that you are not ready' : '', doubt.lost.length ? `your report does not confirm ${doubt.lost.map((c) => CAPABILITY_LABEL[c]).join(', ')}` : ''].filter(Boolean).join(', and ')}. The crew sees this. Update your report if it has changed, or withdraw.</p></Notice>}
        <div className="actions">
          {held ? <>
            <span className="grow">{r.state === 'RESERVATION_CONFIRMED' ? 'The crew is coming to you. Please prepare.' : 'The crew has not chosen a hospital yet. You will be told either way.'}</span>
            <button className="btn btn-danger-outline" onClick={() => setAsking({ kind: 'WITHDRAW', id: r.id, load: 0 })}>Withdraw acceptance</button>
          </> : <>
            <button className="btn btn-good" onClick={() => clickAccept(r)}>{r.state === 'REJECTED' ? 'Change to accept' : 'Accept'}</button>
            {r.state !== 'REJECTED' && <button className="btn btn-danger-outline" onClick={() => setAsking({ kind: 'REJECT', id: r.id, load: 0 })}>Reject</button>}
            {(r.state === 'REQUEST_SENT' || r.state === 'REQUEST_RECEIVED') && <button className="btn" onClick={() => run({ type: 'ACKNOWLEDGE', requestId: r.id })}>Acknowledge</button>}
            {r.state === 'REJECTED' && <span className="hint">Your no ({reasonInline(r.reason!)}) holds until {shortTime(r.noUntil!)}.</span>}
          </>}
        </div>
      </article>
    );
  };

  return (
    <>
      <PageHeader title="Hospital Desk" actions={
        <div className="field-inline"><label htmlFor="desk">Simulated hospital</label>
          <select id="desk" value={deskId} onChange={(e) => setDesk(e.target.value)}>
            {world.hospitals.map((x) => { const n = world.requests.filter((r) => r.hospitalId === x.id && OPEN.includes(r.state)).length; return <option key={x.id} value={x.id}>{x.id} {x.name}{n ? ` (${n} waiting)` : ''}</option>; })}
          </select></div>}>
        {h.name}. Accepting means you will prepare for this patient. It does not guarantee a bed.
      </PageHeader>
      {!h.channelOnline && <Notice tone="warn" title="Request channel is offline in this simulation"><p>New requests will not be marked as delivered, and will time out if nobody answers.</p></Notice>}
      <div className="console">
        <div className="col">
          {chased.length > 0 && <Notice tone="warn" role="alert" title={`Reminder: ${chased.map((r) => r.incidentId).join(', ')} still need${chased.length > 1 ? '' : 's'} a decision`}><p>Please accept or reject. Answering a phone call is not an acceptance.</p></Notice>}
          {heading.length > 0 && (
            <Notice tone="warn" title={`${heading.length} ambulance${heading.length > 1 ? 's are' : ' is'} heading here without a commitment`}>
              <ul>{heading.map((i) => <li key={i.id}>{i.id}: {CATEGORY_RULES[i.category].label.toLowerCase()}, {i.stability.toLowerCase()}, {rangeText(etaMin(i.position, h.at))}. A patient who arrives must still be seen.</li>)}</ul>
              {heading.filter((i) => ![...waiting, ...missed].some((r) => r.incidentId === i.id)).map((i) => <div key={i.id}>{handover(i)}</div>)}
            </Notice>
          )}
          <Panel title="Waiting for your answer" aside={`${waiting.length}`}>
            {waiting.length ? waiting.map(card) : <Empty title="No requests are waiting">New requests appear here. Patients you already accepted stay below.</Empty>}
          </Panel>
          <Panel title="Patients you have accepted" aside={`${expected.length}`}>
            {expected.length ? expected.map(card) : <Empty title="No patients accepted" />}
          </Panel>
          {missed.length > 0 && <Panel title="You can still answer" aside={`${missed.length}`}><p className="hint">These requests timed out or were rejected. A late yes is recorded, but never replaces a destination that is already confirmed.</p>{missed.map(card)}</Panel>}
        </div>
        <div className="col">
          <Panel title="Report readiness" aside={ageText(ready.ageMin)}>
            <p>Current report: <b>{ready.unknown ? ready.label : READINESS[h.readiness.level]}</b>{readinessTime(h) !== null && <span className="muted">, {dayTime(readinessTime(h)!)}</span>}</p>
            <div className="segmented" role="group" aria-label="Report readiness">
              {(['READY', 'LIMITED', 'NOT_READY', 'UNKNOWN'] as ReadinessLevel[]).map((l) => <button key={l} aria-pressed={h.readiness.level === l} onClick={() => { if (!run({ type: 'UPDATE_READINESS', hospitalId: deskId, level: l })) notify(`Readiness reported: ${READINESS[l].toLowerCase()}.`); }}>{READINESS[l]}</button>)}
            </div>
            <p className="hint">Reports lose weight as they age. Unknown or out-of-date readiness counts for at most 50%.</p>
          </Panel>
          <CapacityPanel h={h} />
          <ServicesPanel key={h.id} h={h} />
          <Panel title="Earlier requests" flush>
            {!past.length ? <Empty title="None yet" /> : <table><tbody>{past.slice(0, 12).map((r) => <Fragment key={r.id}><tr><td><b>{r.incidentId}</b><div className="sub">{shortTime(r.history.at(-1)!.at)}</div></td><td><StateTag world={world} request={r} /></td></tr>{r.state === 'PATIENT_ARRIVED' && latestHandover(world, r.incidentId, deskId) && <tr><td colSpan={2}>{handover(incident(r))}</td></tr>}</Fragment>)}</tbody></table>}
          </Panel>
          <Panel title="Simulation control">
            <label className="check"><input type="checkbox" checked={h.channelOnline} onChange={(e) => run({ type: 'SET_CHANNEL', hospitalId: deskId, online: e.target.checked })} />Request channel is online</label>
            <p className="hint">Turn off to see what happens when nobody receives a request.</p>
            <label className="check"><input type="checkbox" checked={h.phoneAnswered} onChange={(e) => run({ type: 'SET_PHONE', hospitalId: deskId, answered: e.target.checked })} />Simulated calls are picked up</label>
            <p className="hint">A picked-up call still counts as no decision.</p>
          </Panel>
        </div>
      </div>
      {asking && target && (
        <Dialog title={asking.kind === 'WITHDRAW' ? `Withdraw acceptance for ${target.incidentId}?` : asking.kind === 'REJECT' ? `Reject ${target.incidentId}` : full ? `Take ${target.incidentId} with no space reported?` : 'Accept another patient?'} onClose={() => setAsking(null)} actions={<>
          <button className={`btn ${asking.kind === 'ACCEPT' || asking.kind === 'ABOVE' ? 'btn-good' : 'btn-danger'}`} disabled={(asking.kind === 'ACCEPT' || asking.kind === 'ABOVE') && full && !sure} onClick={finish}>{asking.kind === 'WITHDRAW' ? 'Yes, withdraw' : asking.kind === 'REJECT' ? 'Confirm rejection' : full ? 'Yes, we will take this patient' : 'Yes, accept both'}</button>
          <button className="btn" onClick={() => setAsking(null)}>{asking.kind === 'WITHDRAW' ? 'Keep acceptance' : 'Cancel'}</button>
        </>}>
          {asking.kind === 'ACCEPT' || asking.kind === 'ABOVE'
            ? <>{full && <><p>{h.id} currently reports no space. If that is out of date, cancel and update the capacity report instead.</p>
              <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />I am authorised to accept this patient above reported capacity</label><p className="hint">This demo cannot check who you are.</p></>}
            {asking.load > 0 && <p>You have already committed to <b>{asking.load} other patient{asking.load > 1 ? 's' : ''}</b>. <Tag tone="warn">Check capacity</Tag> Can you also prepare for {target.incidentId}?</p>}</>
            : <>
              {asking.kind === 'WITHDRAW' && <p>The ambulance may already be on its way. The crew will be told at once and offered a backup. If the patient still arrives, they must be seen.</p>}
              <div className="field"><label htmlFor="reason">Reason</label><select id="reason" value={reason} onChange={(e) => setReason(e.target.value as Reason)}>{(Object.keys(REASONS) as Reason[]).map((k) => <option key={k} value={k}>{REASONS[k]}</option>)}</select></div>
            </>}
        </Dialog>
      )}
    </>
  );
}
