import { useState, type FormEvent } from 'react';
import { HandoverPanel } from '../components/Handover';
import { RouteSchematic } from '../components/RouteSchematic';
import { Dialog, Empty, Facts, Notice, PageHeader, Panel, StateTag, Tag, Timeline } from '../components/ui';
import { WhatWouldChange } from '../components/WhatWouldChange';
import { AGE_BANDS, AMBULANCES, CAPABILITY_LABEL, CATEGORY_RULES, ZONES } from '../data/seed';
import { REASONS, committedLoad } from '../features/coordination/coordinator';
import { escalationFor, escalationLine } from '../features/escalation/engine';
import { LIVE, MODEL, assess, confirmedNow, isSettled, mustConfirm, yesDoubt, recTitle, standingOf, etaMin, etaRange, latestRequest, recommend, type Assessment } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import type { PageId } from '../layouts/Shell';
import type { Capability, Category, Incident, Stability } from '../types';
import { REVIEW, ageText, duration, shortTime, signed } from '../utils/format';

const CHOICES = (Object.keys(CAPABILITY_LABEL) as Capability[]).filter((c) => c !== 'ED_STABILISE');
export const rangeText = (eta: number) => { const [a, b] = etaRange(eta); return eta < 0.5 ? 'At hospital' : `${a} to ${b} min`; };

function NewIncident({ onDone }: { onDone: (id?: string) => void }) {
  const { world, role, run, notify } = useStore();
  const busy = new Set(world.incidents.filter((i) => i.status === 'ACTIVE').map((i) => i.ambulanceId));
  const [ambulanceId, setAmbulance] = useState(AMBULANCES.find((a) => !busy.has(a)) ?? '');
  const [category, setCategory] = useState<Category>('CARDIAC');
  const [required, setRequired] = useState<Capability[]>(CATEGORY_RULES.CARDIAC.required);
  const [stability, setStability] = useState<Stability>('STABLE');
  const [ageBand, setAge] = useState(AGE_BANDS[0]);
  const [zone, setZone] = useState(Object.keys(ZONES)[0]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = `INC-${1001 + world.incidents.length}`;
    if (run({ type: 'CREATE_INCIDENT', ambulanceId, category, required, stability, ageBand, zone, by: role })) return;
    notify(`${id} created. A destination is already set, so the ambulance can move.`);
    onDone(id);
  };
  return (
    <Panel title="New incident" aside={<button className="btn btn-small" onClick={() => onDone()}>Close form</button>}>
      <form onSubmit={submit} className="form">
        <div className="form-row">
          <div className="field">
            <label htmlFor="amb">Ambulance</label>
            <select id="amb" value={ambulanceId} onChange={(e) => setAmbulance(e.target.value)}>
              {!ambulanceId && <option value="">No ambulance free</option>}
              {AMBULANCES.map((a) => <option key={a} disabled={busy.has(a)} value={a}>{a}{busy.has(a) ? ' (on an incident)' : ''}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="cat">Emergency category</label>
            <select id="cat" value={category} onChange={(e) => { const c = e.target.value as Category; setCategory(c); setRequired(CATEGORY_RULES[c].required); }}>
              {(Object.keys(CATEGORY_RULES) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_RULES[c].label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="zone">Pickup zone (fictional)</label>
            <select id="zone" value={zone} onChange={(e) => setZone(e.target.value)}>{Object.keys(ZONES).map((z) => <option key={z}>{z}</option>)}</select>
          </div>
          <div className="field">
            <label htmlFor="age">Age band</label>
            <select id="age" value={ageBand} onChange={(e) => setAge(e.target.value)}>{AGE_BANDS.map((a) => <option key={a}>{a}</option>)}</select>
          </div>
        </div>
        <fieldset>
          <legend>Patient condition</legend>
          <div className="choices">
            <label className="choice"><input type="radio" name="st" checked={stability === 'STABLE'} onChange={() => setStability('STABLE')} /><span>Stable<small>Match to a hospital that can give the treatment</small></span></label>
            <label className="choice"><input type="radio" name="st" checked={stability === 'UNSTABLE'} onChange={() => setStability('UNSTABLE')} /><span>Unstable<small>Go to the nearest department that can stabilise</small></span></label>
          </div>
        </fieldset>
        <fieldset>
          <legend>Required hospital capabilities</legend>
          <p className="hint">Draft set for this category. A hospital missing any of these is excluded. Needs clinician approval before real use.</p>
          <div className="checks">
            {CHOICES.map((c) => (
              <label key={c}><input type="checkbox" checked={required.includes(c)} onChange={(e) => setRequired(e.target.checked ? [...required, c] : required.filter((x) => x !== c))} />{CAPABILITY_LABEL[c]}</label>
            ))}
          </div>
        </fieldset>
        <div className="actions">
          <button className="btn btn-primary" type="submit" disabled={!ambulanceId || !required.length}>Create incident</button>
          <span className="hint">Do not enter names, phone numbers or addresses. None are needed.</span>
        </div>
      </form>
    </Panel>
  );
}

interface Exception { hospitalId: string; confirm: (seen: string[]) => void }

/** Every exception is confirmed by a person, with the exact reasons shown. The coordinator refuses it otherwise. */
function ExceptionDialog({ x, why, onClose }: { x: Exception; why: string[]; onClose: () => void }) {
  // The tick belongs to these exact reasons. If one appears or goes while the window is open, it has to be ticked again.
  const key = why.map((w) => w.replace(/ \([^()]*\)/g, '')).join('|'), [ticked, setTicked] = useState<string | null>(null), sure = ticked === key;
  return (
    <Dialog title={`Head to ${x.hospitalId} anyway?`} onClose={onClose} actions={<>
      <button className="btn btn-danger" disabled={!sure} onClick={() => { x.confirm(why); onClose(); }}>Confirm {x.hospitalId}</button>
      <button className="btn" onClick={onClose}>Cancel</button>
    </>}>
      <p>{why.length ? 'FirstDoor does not recommend this hospital for this patient:' : 'The earlier reasons no longer apply.'}</p>
      <ul className="prose">{why.map((w) => <li key={w}>{w}</li>)}</ul>
      <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setTicked(e.target.checked ? key : null)} />I am authorised to make this decision, or medical direction has agreed it</label>
      <p className="hint">Your confirmation and these reasons are recorded. This demo cannot check who you are.</p>
    </Dialog>
  );
}

/** Runs a destination change, stopping for explicit confirmation when there is an objection. */
function useDestination(inc: Incident, by: 'CREW' | 'CONTROL') {
  const { world, run } = useStore();
  const [x, setX] = useState<Exception | null>(null);
  const ask = (hospitalId: string, go: (override: boolean, seen: string[]) => void) => {
    if (mustConfirm(world, inc, hospitalId).length) setX({ hospitalId, confirm: (seen) => go(true, seen) }); else go(false, []);
  };
  return {
    choose: (id: string) => ask(id, (override, seen) => run({ type: 'CHOOSE_DESTINATION', incidentId: inc.id, hospitalId: id, by, override, seen })),
    keep: () => ask(inc.destinationId, (override, seen) => run({ type: 'KEEP_DESTINATION', incidentId: inc.id, by, override, seen })),
    dialog: x && <ExceptionDialog x={x} why={mustConfirm(world, inc, x.hospitalId)} onClose={() => setX(null)} />,
  };
}

function Destination({ inc, by }: { inc: Incident; by: 'CREW' | 'CONTROL' }) {
  const { world, run } = useStore();
  const [arriving, setArriving] = useState(false), [worse, setWorse] = useState(false);
  const { choose, keep, dialog } = useDestination(inc, by);
  const [where, setWhere] = useState(inc.destinationId);
  const rec = recommend(world, inc);
  const dest = world.hospitals.find((h) => h.id === inc.destinationId)!, sug = world.hospitals.find((h) => h.id === rec.hospitalId)!;
  const r = latestRequest(world, inc.id, dest.id), eta = etaMin(inc.position, dest.at), confirmed = r?.state === 'RESERVATION_CONFIRMED';
  const here = assess(world, inc).find((a) => a.hospital.id === dest.id)!, doubts = inc.status === 'ACTIVE' ? mustConfirm(world, inc, dest.id) : [], others = committedLoad(world, dest.id, inc.id), doubt = yesDoubt(world, r), decide = rec.kind === 'DECIDE';
  const options = rec.options.filter((id) => id !== dest.id).map((id) => { const h = world.hospitals.find((x) => x.id === id)!; return <button key={id} className="btn" onClick={() => choose(id)}>Head to {id} ({rangeText(etaMin(inc.position, h.at))})</button>; });
  const sugYes = latestRequest(world, inc.id, sug.id)?.state === 'ACCEPTED';
  const status = doubt ? { tone: 'bad' as const, text: doubt.noSpace ? 'Said yes, but now reports no space. Waiting for it to confirm or withdraw' : doubt.notReady ? 'Said yes, but now reports it is not ready. Control Room should phone' : `Said yes, but not confirmed for this patient now: ${doubt.lost.map((c) => CAPABILITY_LABEL[c]).join(', ')}. Control Room should phone` }
    : confirmed ? { tone: 'good' as const, text: `Said yes at ${shortTime(r!.history.find((h) => h.explicitYes)!.at)}. Preparing for this patient` }
    : r?.state === 'ACCEPTED' ? { tone: 'good' as const, text: 'Said yes. Confirm to tell them you are coming' }
    : r?.state === 'REJECTED' ? { tone: 'bad' as const, text: `Said no: ${REASONS[r.reason!]}` }
    : r?.state === 'CAPACITY_CHANGED' ? { tone: 'bad' as const, text: `Withdrew: ${REASONS[r.reason!]}` }
    : r?.state === 'TIMEOUT' ? { tone: 'warn' as const, text: 'Unconfirmed. No answer. Control Room should phone' }
    : r && LIVE.includes(r.state) ? { tone: 'info' as const, text: 'Asked. No answer yet' }
    : { tone: 'warn' as const, text: inc.stability === 'UNSTABLE' && rec.kind === 'STABILISE' && !rec.differsFromDestination ? 'Nearest stabilising department. No acceptance needed' : here.noSpace ? 'Unconfirmed. Reports no space' : r ? 'Unconfirmed. No current commitment' : 'Unconfirmed. Not asked yet' };

  if (inc.status !== 'ACTIVE') return (
    <Panel title="Destination">
      <div className="dest"><div><h3>{dest.id} {dest.name}</h3><p>Patient arrived at {shortTime(inc.arrivedAt!)}.</p></div></div>
      {inc.status === 'ARRIVED' && <div className="actions"><button className="btn btn-primary" onClick={() => run({ type: 'CLOSE_INCIDENT', incidentId: inc.id, by })}>Handover complete, close incident</button></div>}
    </Panel>
  );
  return (
    <Panel title="Destination" className="panel-strong" aside={inc.destinationSource === 'SYSTEM_FALLBACK' ? 'Fallback set by system' : `Chosen by ${inc.destinationSource === 'CREW' ? 'crew' : 'Control Room'}`}>
      {inc.review && (
        <Notice tone={inc.review.cause === 'DETERIORATED' ? 'bad' : 'warn'} role="alert" title={decide ? `${inc.review.cause === 'DETERIORATED' ? 'Patient deteriorated. ' : ''}A person must decide the destination` : inc.review.cause === 'DETERIORATED' ? REVIEW.DETERIORATED : `${inc.review.hospitalId} ${REVIEW[inc.review.cause]}`}>
          <p>{decide ? rec.explanation : rec.differsFromDestination
            ? <>Suggested: <b>{sug.id} {sug.name}</b>, {signed(rec.extraEta)} compared with the current destination. Nothing changes until you decide. Keep moving.</>
            : <>The current destination is still recommended. Keep moving.</>}</p>
          <div className="actions">
            {decide && options}
            {rec.differsFromDestination && <button className="btn btn-primary" onClick={() => choose(sug.id)}>Change to {sug.id}</button>}
            <button className="btn" onClick={keep}>Keep {dest.id}</button>
          </div>
        </Notice>
      )}
      <div className="dest">
        <div><p className="overline">Go to</p><h3>{dest.name}</h3><p>{dest.id}, {dest.area}</p></div>
        <div className="dest-eta"><b>{rangeText(eta)}</b><small>Demo estimate</small></div>
      </div>
      <div className={`commit commit-${status.tone}`}><Tag tone={status.tone}>{doubt ? 'Needs checking' : confirmed ? 'Confirmed' : 'Not confirmed'}</Tag><span>{status.text}</span></div>
      {others > 0 && <p className="hint">{dest.id} is already expecting {others} other patient{others > 1 ? 's' : ''}.</p>}
      {doubts.length > 0 && <div className="doubts"><b>{dest.id} is not recommended for this patient</b><ul className="prose">{doubts.map((d) => <li key={d}>{d}</li>)}</ul></div>}
      {!(decide && inc.review) && <div className="rec">
        <h4>{decide && inc.destinationSource !== 'SYSTEM_FALLBACK' ? 'FirstDoor makes no recommendation here' : recTitle(rec, `${sug.id} ${sug.name}`)}</h4>
        <p>{rec.explanation}</p>
      </div>}
      <div className="actions">
        {!inc.review && decide && options}
        {!inc.review && rec.differsFromDestination && <button className="btn btn-primary" onClick={() => choose(sug.id)}>{sugYes ? `Confirm ${sug.id}` : `Change to ${sug.id}`} ({signed(rec.extraEta)})</button>}
        {!inc.review && !rec.differsFromDestination && r?.state === 'ACCEPTED' && <button className="btn btn-primary" onClick={() => choose(dest.id)}>Confirm {dest.id}</button>}
        {!inc.review && !decide && !rec.differsFromDestination && !confirmed && r?.state !== 'ACCEPTED' && inc.destinationSource === 'SYSTEM_FALLBACK' &&
          <button className="btn btn-primary" onClick={() => choose(dest.id)}>Head to {dest.id}</button>}
        <button className="btn" onClick={() => { setWhere(inc.destinationId); setArriving(true); }}>Record arrival</button>
        {inc.stability === 'STABLE' && <button className="btn btn-danger-outline" onClick={() => setWorse(true)}>Report deterioration</button>}
      </div>
      {confirmed && <p className="hint">A yes is a commitment to prepare. It is not a guaranteed bed.</p>}
      {dialog}
      {worse && (
        <Dialog title={`Has the patient on ${inc.id} deteriorated?`} onClose={() => setWorse(false)} actions={<>
          <button className="btn btn-danger" onClick={() => { run({ type: 'DETERIORATE', incidentId: inc.id, by }); setWorse(false); }}>Yes, mark as unstable</button>
          <button className="btn" onClick={() => setWorse(false)}>Cancel</button>
        </>}>
          <p>This cannot be undone. Specialist matching pauses and the nearest stabilising department is considered. The destination does not change until you decide.</p>
        </Dialog>
      )}
      {arriving && (
        <Dialog title="Record patient arrival" onClose={() => setArriving(false)} actions={<>
          <button className="btn btn-primary" onClick={() => { run({ type: 'ARRIVE', incidentId: inc.id, hospitalId: where, by }); setArriving(false); }}>Record arrival</button>
          <button className="btn" onClick={() => setArriving(false)}>Cancel</button>
        </>}>
          <p>Arrival is always accepted, even if the hospital has not answered or said no.</p>
          <div className="field"><label htmlFor="where">Arrived at</label>
            <select id="where" value={where} onChange={(e) => setWhere(e.target.value)}>{world.hospitals.map((h) => <option key={h.id} value={h.id}>{h.id} {h.name}</option>)}</select></div>
        </Dialog>
      )}
    </Panel>
  );
}

function Hospitals({ inc, by }: { inc: Incident; by: 'CREW' | 'CONTROL' }) {
  const { world, run, role, notify } = useStore();
  const { choose, dialog } = useDestination(inc, by);
  const others = (a: Assessment) => { const n = committedLoad(world, a.hospital.id, inc.id); return n > 0 && <div className="sub">Already expecting {n} other patient{n > 1 ? 's' : ''}</div>; };
  const all = assess(world, inc), eligible = all.filter((a) => a.eligibility.eligible && !a.noSpace), excluded = all.filter((a) => !a.eligibility.eligible || a.noSpace);
  const live = (a: Assessment) => !!a.request && LIVE.includes(a.request.state);
  const askable = eligible.filter((a) => !live(a) && !a.saidNo).slice(0, 3);
  const send = (id: string) => run({ type: 'SEND_REQUEST', incidentId: inc.id, hospitalId: id, by: role });
  const confirmed = isSettled(world, inc.id);
  return (
    <>
      <Panel title="Suitable hospitals" flush aside={!confirmed && askable.length > 1 &&
        <button className="btn btn-small" onClick={() => { const bad = askable.map((a) => send(a.hospital.id)).filter(Boolean); if (!bad.length) notify(`Requests sent to ${askable.map((a) => a.hospital.id).join(', ')}.`); }}>Send request to top {askable.length}</button>}>
        {!eligible.length ? <Empty title="No hospital meets every requirement">See the destination panel above. Each hospital's exact reason is listed below.</Empty> : (
          <div className="table-wrap"><table className="stack hospitals">
            <thead><tr><th>Hospital</th><th className="num">ETA</th><th>Readiness and capacity</th><th>Response</th><th className="num">Expected time</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{eligible.map((a) => {
              const here = a.hospital.id === inc.destinationId;
              return (
                <tr key={a.hospital.id} className={here ? 'row-current' : ''}>
                  <td data-label="Hospital"><b>{a.hospital.id}</b> {a.hospital.name}{here && <div className="sub">Current destination</div>}</td>
                  <td data-label="ETA" className="num nowrap">{rangeText(a.eta)}</td>
                  <td data-label="Readiness"><b>{Math.round(a.readiness.score * 100)}%</b> {a.readiness.label}<div className="sub">{ageText(a.readiness.ageMin)}</div><div className={`sub ${a.capacity.noSpace ? 'text-bad' : ''}`}>{a.capacity.noSpace ? 'No space, but confirmed it will take this patient' : a.capacity.label}</div>{a.notReady && <div className="sub text-bad">Not recommended while it reports not ready</div>}{others(a)}</td>
                  <td data-label="Response">{a.request ? <StateTag world={world} request={a.request} /> : <span className="muted">Not asked</span>}
                    {a.request && a.request.state !== 'RESERVATION_CONFIRMED' && LIVE.includes(a.request.state) && <div className="sub">{a.saidYes ? `Offer ends in ${duration(a.request.holdUntil! - world.now)}` : `${duration(a.request.respondBy - world.now)} left to answer`}</div>}
                    {a.request && !a.saidYes && !a.saidNo && escalationLine(escalationFor(world, a.request.id)) && <div className="sub">Chasing: {escalationLine(escalationFor(world, a.request.id))}</div>}
                    {a.saidNo && <div className="sub">{REASONS[a.request!.reason!]}, until {shortTime(a.request!.noUntil!)}</div>}</td>
                  <td data-label="Expected time" className="num">{a.saidNo ? <span className="muted">Not ranked</span> : `${Math.round(a.expected)} min`}</td>
                  <td className="row-actions stacked">
                    {!live(a) && !a.saidNo && <button className="btn btn-small" onClick={() => send(a.hospital.id)}>{a.request ? 'Ask again' : 'Send request'}<span className="sr"> to {a.hospital.id}</span></button>}
                    {a.request?.state === 'ACCEPTED' ? <button className="btn btn-small btn-primary" onClick={() => choose(a.hospital.id)}>Confirm<span className="sr"> {a.hospital.id}</span></button>
                      : !here && <button className="btn btn-small" onClick={() => choose(a.hospital.id)}>Head here<span className="sr">: {a.hospital.id}</span></button>}
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
        <p className="table-note">Listed because every required service is confirmed this shift, the hospital is within the distance limit, and it does not report no space. Expected time = ETA + (100% − confidence) × {MODEL.redirectMin} min. Confidence is the readiness estimate; a yes halves the remaining doubt. Readiness is a simulated estimate, not verified capacity.</p>
      </Panel>
      <Panel title="Not recommended" flush>
        {!excluded.length ? <Empty title="No hospital is excluded" /> : (
          <div className="table-wrap"><table className="stack">
            <thead><tr><th>Hospital</th><th className="num">ETA</th><th>Exact reason</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{excluded.map((a) => {
              const here = a.hospital.id === inc.destinationId, s = standingOf(a);
              return (
                <tr key={a.hospital.id} className={here ? 'row-current' : ''}>
                  <td data-label="Hospital"><b>{a.hospital.id}</b> {a.hospital.name}{here && <div className="sub">Current destination</div>}</td>
                  <td data-label="ETA" className="num nowrap">{rangeText(a.eta)}</td>
                  <td data-label="Why"><Tag tone={s.status === 'NO_SPACE' ? 'warn' : 'neutral'}>{s.status === 'NO_SPACE' ? 'No space' : 'Clinical gate'}</Tag><ul className="reasons">{s.reasons.map((r) => <li key={r}>{r}</li>)}</ul>{a.request && !(a.saidYes && a.noSpace) && <div className="sub"><StateTag world={world} request={a.request} /></div>}{others(a)}</td>
                  <td className="row-actions">{s.status === 'NO_SPACE' && !live(a) && !a.saidNo && <button className="btn btn-small" onClick={() => send(a.hospital.id)}>Ask anyway<span className="sr"> {a.hospital.id}</span></button>}{!here && <button className="btn btn-small" onClick={() => choose(a.hospital.id)}>Override<span className="sr"> to {a.hospital.id}</span></button>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Panel>
      {dialog}
    </>
  );
}

export function AmbulanceConsole({ id, go }: { id?: string; go: (p: PageId, id?: string) => void }) {
  const { world, role } = useStore();
  const { download, busy } = useDownload();
  const [creating, setCreating] = useState(false);
  const open = world.incidents.filter((i) => i.status !== 'CLOSED');
  const inc = open.find((i) => i.id === id) ?? open.find((i) => i.status === 'ACTIVE') ?? open[0];
  const by = role === 'CREW' ? 'CREW' : 'CONTROL';
  return (
    <>
      <PageHeader title="Ambulance Console" actions={!creating && <button className="btn btn-primary" onClick={() => setCreating(true)}>New incident</button>}>
        For the attendant, not the driver. Start moving first; this screen never asks you to wait.
      </PageHeader>
      {open.length > 0 && (
        <div className="switcher" role="group" aria-label="Open incidents">
          {open.map((i) => {
            const sure = confirmedNow(world, i), doubt = yesDoubt(world, latestRequest(world, i.id, i.destinationId));
            return (
              <button key={i.id} aria-pressed={i === inc} onClick={() => go('ambulance', i.id)}>
                <span className="switch-top"><b>{i.id}</b><span>{i.ambulanceId}</span></span>
                <span>{CATEGORY_RULES[i.category].label}</span>
                <span className="switch-dest">{i.status === 'ARRIVED' ? `Arrived at ${i.destinationId}` : `To ${i.destinationId}, ${rangeText(etaMin(i.position, world.hospitals.find((h) => h.id === i.destinationId)!.at))}`}</span>
                {i.status === 'ACTIVE' && <span className={i.review || doubt ? 'flag-warn' : sure ? 'flag-good' : 'muted'}>{i.review ? 'Needs review' : sure ? 'Confirmed' : doubt ? 'Needs checking' : 'Not confirmed'}</span>}
              </button>
            );
          })}
        </div>
      )}
      {creating && <NewIncident onDone={(n) => { setCreating(false); if (n) go('ambulance', n); }} />}
      {!inc ? (!creating && <Panel title="No open incidents"><Empty title="No ambulance is on an incident">Create an incident to see a destination and eligible hospitals.</Empty></Panel>) : (
        <div className="console" key={inc.id}>
          <div className="col">
            <Destination inc={inc} by={by} />
            {inc.status === 'ACTIVE' && <><Hospitals inc={inc} by={by} /><WhatWouldChange world={world} inc={inc} /></>}
          </div>
          <div className="col">
            <Panel title={inc.id} aside={<Tag tone={inc.stability === 'STABLE' ? 'neutral' : 'bad'}>{inc.stability === 'STABLE' ? 'Stable' : 'Unstable'}</Tag>}>
              <Facts items={[
                ['Category', CATEGORY_RULES[inc.category].label], ['Needs', inc.required.map((c) => CAPABILITY_LABEL[c]).join(', ')],
                ['Age band', inc.ageBand], ['Ambulance', inc.ambulanceId], ['Pickup', inc.zone], ['Created', `${shortTime(inc.createdAt)}, ${duration(world.now - inc.createdAt)} ago`],
              ]} />
            </Panel>
            <HandoverPanel inc={inc} />
            <Panel title="Route"><RouteSchematic incident={inc} hospitals={world.hospitals} suggestedId={inc.status === 'ACTIVE' ? recommend(world, inc).hospitalId : undefined} /></Panel>
            <Panel title="Incident log" flush aside={<button className="btn btn-small" disabled={!!busy} onClick={() => void download('INCIDENT', { incidentId: inc.id })}>Incident PDF</button>}><div className="scroll"><Timeline events={world.events.filter((e) => e.incidentId === inc.id).reverse()} /></div></Panel>
          </div>
        </div>
      )}
    </>
  );
}
