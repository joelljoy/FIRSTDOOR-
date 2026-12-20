import { CAPABILITY_LABEL, CATEGORY_RULES } from '../../data/seed';
import type { Capability, HospitalRequest, Incident, World } from '../../types';
import { ACTOR, EVENT, READINESS, STATE, ageText, clockTime, dayTime, duration, fileTime } from '../../utils/format';
import { REPORTS, canExport, scopeFor, type ReportType, type Viewer } from '../access/access';
import { REASONS } from '../coordination/coordinator';
import { PROVENANCE, resolveEnvironment } from '../environment/environment';
import { callsMade } from '../escalation/engine';
import { atmistRows, latestHandover } from '../handover/atmist';
import { assess, capacityOf, capacityTime, etaMin, etaRange, readinessOf, readinessTime, requestStatus, recTitle, recommend, standingOf } from '../matching/engine';
import { whatWouldChange } from '../matching/flips';
import { SHIFTS, effectiveCapability, shiftAt } from '../passport/passport';
import { SCENARIOS, outcomeMatches, outcomeOf, runAll } from '../simulator/scenarios';

/** A report is plain data first. The PDF and CSV writers only lay it out. */
export interface Section { heading: string; note?: string; head?: string[]; rows?: string[][]; lines?: string[] }
export interface Report { id: string; type: ReportType; title: string; subject: string; generatedAt: number; simulatedAt: number; environment: string; preparedFor: string; sections: Section[]; filename: string }
export interface Params { incidentId?: string; hospitalId?: string }
export class ReportError extends Error {}

/** Every value in a report carries one of these. */
export const BASIS = {
  REC: 'Recorded in demo', EST: 'Estimated', SIM: 'Simulated',
} as const;
const FACTS = ['Item', 'Value', 'Basis'];

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(16).toUpperCase().padStart(8, '0'); };
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
export const reportId = (type: ReportType, at: number, content: string) => `FD-${REPORTS[type].code}-${stamp(at)}-${hash(content)}`;

const caps = (a: Capability[]) => a.map((c) => CAPABILITY_LABEL[c]).join(', ');
const range = (n: number) => { const [a, b] = etaRange(n); return n < 0.5 ? 'At hospital' : `${a} to ${b} min`; };
/** An ambulance can arrive at a hospital nobody asked. That is an arrival, not an unanswered request. */
const neverAsked = (r: HospitalRequest) => r.history[0].state === 'PATIENT_ARRIVED';
const sentText = (r: HospitalRequest) => (neverAsked(r) ? 'Not sent' : clockTime(r.sentAt));
const noAnswer = (r: HospitalRequest) => (neverAsked(r) ? 'Not asked' : 'No answer');
const answeredAt = (r: HospitalRequest) => r.history.find((h) => h.state === 'ACCEPTED' || h.state === 'REJECTED')?.at ?? null;
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const nameOf = (w: World, id: string) => { const h = w.hospitals.find((x) => x.id === id); return h ? `${h.id} ${h.name}` : 'Not shown'; };

function need<T>(v: T | undefined | null | false, msg: string): T { if (!v) throw new ReportError(msg); return v; }

function incidentSections(w: World, i: Incident): Section[] {
  const d = need(w.hospitals.find((h) => h.id === i.destinationId), 'Destination not found.'), reqs = w.requests.filter((r) => r.incidentId === i.id);
  const closed = w.events.find((e) => e.type === 'INCIDENT_CLOSED' && e.incidentId === i.id), arrived = i.arrivedAt === null ? '' : `rrived ${clockTime(i.arrivedAt)}`;
  const by = { SYSTEM_FALLBACK: 'System fallback', CREW: 'Crew', CONTROL: 'Control Room', HOSPITAL: 'Hospital', SYSTEM: 'System' };
  const out: Section[] = [{ heading: 'Incident', head: FACTS, rows: [
    ['Category', CATEGORY_RULES[i.category].label, BASIS.REC], ['Condition', i.stability === 'STABLE' ? 'Stable' : 'Unstable', BASIS.REC], ['Age band', i.ageBand, BASIS.REC],
    ['Required capabilities', `${caps(i.required)} (draft rule)`, BASIS.REC], ['Ambulance and pickup', `${i.ambulanceId}, ${i.zone} (fictional)`, BASIS.REC], ['Opened', dayTime(i.createdAt), BASIS.REC],
    ['Status', i.status === 'ACTIVE' ? 'Active' : i.status === 'CLOSED' ? `Closed${closed ? ` ${clockTime(closed.at)}` : ''}, a${arrived}` : `A${arrived}`, BASIS.REC], ['Destination', `${d.id} ${d.name}`, BASIS.REC],
    ['Destination set by', i.recordedAtArrivalBy ? `${by[i.recordedAtArrivalBy]}, recorded at arrival` : by[i.destinationSource], BASIS.REC],
    ...(i.status === 'ACTIVE' ? [['Travel time left', range(etaMin(i.position, d.at)), BASIS.EST]] : []),
  ] }, { heading: 'Hospital answers', note: 'A yes is a commitment to prepare. It is not a guaranteed bed. No answer is never a yes.', head: ['Hospital', 'Sent', 'State', 'Answered', 'Reason', 'Basis'],
    rows: reqs.map((r) => [r.hospitalId, sentText(r), requestStatus(w, r).label, answeredAt(r) ? clockTime(answeredAt(r)!) : noAnswer(r), r.reason ? REASONS[r.reason] : '', BASIS.REC]) }];
  if (i.status === 'ACTIVE') {
    const rec = recommend(w, i), f = whatWouldChange(w, i);
    out.push({ heading: 'Recommendation now', note: 'Advice only. A person chooses the destination.', lines: [recTitle(rec, nameOf(w, rec.hospitalId)), rec.explanation] },
      { heading: 'Why each hospital is kept or excluded', head: ['Hospital', 'Status', 'Exact reason', 'Capacity', 'Basis'], rows: assess(w, i).map((a) => { const s = standingOf(a); return [a.hospital.id, { RETAINED: 'Kept', NOT_READY: 'Not ready', SAID_NO: 'Said no', NO_SPACE: 'No space', EXCLUDED: 'Excluded' }[s.status === 'RETAINED' && a.notReady ? 'NOT_READY' : s.status], s.reasons.join('. '), a.capacity.short, BASIS.REC]; }) },
      { heading: 'Ranking', head: ['Hospital', 'ETA', 'Readiness', 'Expected time', 'Basis'], rows: assess(w, i).filter((a) => a.eligibility.eligible && !a.noSpace).map((a) => [nameOf(w, a.hospital.id), range(a.eta), `${Math.round(a.readiness.score * 100)}%`, a.saidNo ? 'Not ranked' : `${Math.round(a.expected)} min`, BASIS.EST]) },
      { heading: 'What would change this', head: ['If this happens', 'Recommendation becomes', 'Travel time difference', 'Basis'], rows: f.flips.map((x) => [x.event, x.needsDecision ? 'A person must decide' : nameOf(w, x.hospitalId), `${x.extraEta >= 0 ? '+' : '-'}${Math.abs(Math.round(x.extraEta))} min`, BASIS.EST]), lines: f.margin ? [f.margin] : undefined });
  }
  out.push({ heading: 'Event log', head: ['Time', 'Event', 'Description', 'By'], note: `All rows: ${BASIS.REC.toLowerCase()}. Calls are simulated.`, rows: w.events.filter((e) => e.incidentId === i.id).map((e) => [clockTime(e.at), EVENT[e.type].label, e.text, ACTOR[e.actor]]) });
  return out;
}

function escalationSections(w: World): Section[] {
  const used = w.escalations.filter((e) => e.attempts.length), p = w.settings.escalation;
  return [
    { heading: 'Summary', head: FACTS, rows: [
      ['Requests tracked', String(w.escalations.length), BASIS.REC], ['Requests that needed escalation', String(used.length), BASIS.REC],
      ['Simulated calls', String(used.reduce((n, e) => n + callsMade(e), 0)), BASIS.SIM], ['Real calls', '0. This build cannot make calls', BASIS.REC],
      ['SMS sent', '0. No provider is configured', BASIS.REC], ['Stopped at retry limit', String(used.filter((e) => e.status === 'EXHAUSTED').length), BASIS.REC],
    ] },
    { heading: 'Current thresholds', note: 'Demonstration values. Not clinically validated recommendations.', head: FACTS, rows: [
      ['Acknowledgement deadline', `${p.ackDeadlineSec} s`, BASIS.SIM], ['Decision deadline', `${p.decisionDeadlineSec} s`, BASIS.SIM], ['Wait between steps', `${p.cooldownSec} s`, BASIS.SIM], ['Call attempts', String(p.maxCallAttempts), BASIS.SIM]] },
    ...used.map((e): Section => ({ heading: `${e.incidentId}, ${nameOf(w, e.hospitalId)}`, note: `Status: ${{ WAITING: 'waiting', ACTIVE: 'running', HANDLED: 'handled by Control Room', CANCELLED: 'cancelled', EXHAUSTED: 'retry limit reached' }[e.status]}${e.closeReason ? `. ${e.closeReason}` : ''}`,
      head: ['Step', 'Time', 'What happened', 'Basis'], rows: e.attempts.map((a) => [String(a.n), clockTime(a.at), a.text, BASIS.SIM]) })),
  ];
}

function performanceSections(w: World): Section[] {
  const answered = w.requests.filter((r) => answeredAt(r) !== null), times = answered.map((r) => answeredAt(r)! - r.sentAt);
  const confirmTimes = w.incidents.flatMap((i) => { const e = w.events.find((x) => x.type === 'DESTINATION_CONFIRMED' && x.incidentId === i.id); return e ? [e.at - i.createdAt] : []; });
  const count = (t: string) => w.events.filter((e) => e.type === t).length, med = (a: number[]) => (a.length ? `${duration(median(a)!)} (from ${a.length})` : 'None yet');
  const sent = w.requests.filter((r) => r.history[0].state === 'REQUEST_SENT');
  return [
    { heading: 'This demo session', note: 'Small synthetic sample. These figures say nothing about real services and must not be quoted as evidence of benefit.', head: FACTS, rows: [
      ['Incidents', String(w.incidents.length), BASIS.REC], ['Arrivals', String(count('ARRIVAL')), BASIS.REC], ['Requests sent', String(sent.length), BASIS.REC], ['Requests answered yes or no', `${answered.length} of ${sent.length}`, BASIS.REC],
      ['Median time to an answer', med(times), BASIS.REC], ['Median time to a confirmed destination', med(confirmTimes), BASIS.REC], ['Timeouts', String(count('TIMEOUT')), BASIS.REC], ['Withdrawals', String(count('WITHDRAWN')), BASIS.REC],
      ['Crew or Control Room overrides', String(w.events.filter((e) => e.type === 'DESTINATION_SET' && e.text.includes('Override')).length), BASIS.REC], ['Simulated calls', String(count('CALL_SIMULATED')), BASIS.SIM],
    ] },
    { heading: 'By hospital', head: ['Hospital', 'Requests', 'Yes', 'No', 'Withdrew', 'Median answer time', 'Basis'], rows: w.hospitals.map((h) => {
      const r = sent.filter((x) => x.hospitalId === h.id), had = (s: string) => String(r.filter((x) => x.history.some((y) => y.state === s)).length);
      return [nameOf(w, h.id), String(r.length), had('ACCEPTED'), had('REJECTED'), had('CAPACITY_CHANGED'), med(r.flatMap((x) => (answeredAt(x) ? [answeredAt(x)! - x.sentAt] : []))), BASIS.REC];
    }) },
  ];
}

function scenarioSections(): Section[] {
  return SCENARIOS.flatMap((s): Section[] => {
    const r = runAll(s), o = outcomeOf(r.world), ok = outcomeMatches(o, s.expected) && !r.errors.length && !r.broken.length;
    return [{ heading: `Scenario ${s.id}: ${s.title}. ${ok ? 'PASS' : 'FAIL'}`, note: s.summary, head: ['Check', 'Expected', 'Actual', 'Basis'], rows: [
      ['Destination', s.expected.destination, o?.destination ?? 'None', BASIS.SIM], ['Incident', s.expected.incident, o?.incident ?? 'None', BASIS.SIM],
      ...Object.entries(s.expected.requests).map(([h, v]) => [h, STATE[v as HospitalRequest['state']].label, STATE[(o?.requests[h] ?? 'TIMEOUT') as HospitalRequest['state']].label, BASIS.SIM]),
      ['Safety rules broken', '0', String(r.broken.length), BASIS.SIM], ['Refused commands', '0', String(r.errors.length), BASIS.SIM],
    ] }];
  });
}

const HEAD: Partial<Record<ReportType, string[]>> = {
  READINESS: ['Hospital', 'Name', 'Readiness report', 'Readiness estimate (%)', 'Readiness reported', 'Report age', 'Capacity (separate from capability)', 'Capacity reported', 'Shift', 'Shift declared', 'Confirmed this shift', 'Not confirmed this shift', 'Restricted now', 'Reporting source', 'Duty contact'],
  AUDIT: ['Sequence', 'Simulated time', 'Incident', 'Hospital', 'Event', 'Description', 'By'],
};

/** Access is checked here as well as on screen, and only scoped data is read. */
export function buildReport(world: World, viewer: Viewer, type: ReportType, p: Params, generatedAt: number): Report {
  if (!canExport(viewer, type)) throw new ReportError(`The ${ACTOR[viewer.role]} role cannot export this report.`);
  const w = scopeFor(world, viewer), def = REPORTS[type];
  let subject = 'All records in this demo session', sections: Section[];
  const incident = () => need(w.incidents.find((i) => i.id === p.incidentId), 'This incident is not available to you.');
  switch (type) {
    case 'INCIDENT': { const i = incident(); subject = i.id; sections = incidentSections(w, i); break; }
    case 'RESPONSE': {
      const id = viewer.role === 'HOSPITAL' ? viewer.hospitalId : p.hospitalId;
      if (viewer.role === 'HOSPITAL' && p.hospitalId && p.hospitalId !== id) throw new ReportError('A hospital can export only its own answers.');
      const h = need(w.hospitals.find((x) => x.id === id), 'Choose a hospital.'), reqs = w.requests.filter((r) => r.hospitalId === h.id);
      subject = `${h.id} ${h.name}`;
      sections = [{ heading: 'Requests and answers', note: 'A yes is a commitment to prepare, not a guaranteed bed.', head: ['Incident', 'Emergency', 'Sent', 'Current state', 'Time to answer', 'Reason', 'Basis'],
        rows: reqs.map((r) => { const i = w.incidents.find((x) => x.id === r.incidentId)!, a = answeredAt(r); return [r.incidentId, CATEGORY_RULES[i.category].label, sentText(r), requestStatus(w, r).label, a ? duration(a - r.sentAt) : noAnswer(r), r.reason ? REASONS[r.reason] : '', BASIS.REC]; }) },
      { heading: 'Every state change', head: ['Incident', 'Time', 'State', 'By', 'Basis'], rows: reqs.flatMap((r) => r.history.map((x, n) => [r.incidentId, clockTime(x.at), STATE[x.state].label + (x.state === 'ACCEPTED' && r.history[n - 1]?.state === 'TIMEOUT' ? ' (late)' : ''), ACTOR[x.by], BASIS.REC])) }];
      break;
    }
    case 'ATMIST': {
      const i = incident(), h = need(latestHandover(w, i.id, viewer.role === 'HOSPITAL' ? viewer.hospitalId : undefined), 'No handover has been sent for this incident.');
      subject = `${i.id}, revision ${h.revision}`;
      sections = [{ heading: 'Handover', note: 'Recorded by the crew. FirstDoor does not interpret it. The receiving hospital decides its own response.', head: ['', 'Field', 'Recorded', 'Basis'], rows: atmistRows(i, h, clockTime).map((r) => [r.letter, r.label, r.value, BASIS.REC]) },
        { heading: 'Delivery', head: FACTS, rows: [['Emergency category', CATEGORY_RULES[i.category].label, BASIS.REC], ['Condition', i.stability === 'STABLE' ? 'Stable' : 'Unstable', BASIS.REC], ['Sent to', nameOf(w, h.hospitalId), BASIS.REC], ['Sent at', clockTime(h.sentAt), BASIS.REC],
          ['Read by hospital', h.acknowledgedAt ? `${clockTime(h.acknowledgedAt)}. Not an acceptance` : 'Not yet', BASIS.REC],
          ...(i.status === 'ACTIVE' && i.destinationId ? [['Travel time to current destination', range(etaMin(i.position, w.hospitals.find((x) => x.id === i.destinationId)!.at)), BASIS.EST]] : [])] }];
      break;
    }
    case 'ESCALATION': sections = escalationSections(w); break;
    case 'PERFORMANCE': sections = performanceSections(w); break;
    case 'SCENARIO': subject = 'Scenarios A to D, run when this report was made'; sections = scenarioSections(); break;
    case 'READINESS': {
      const shift = shiftAt(w.now), when = (t: number | null) => (t === null ? 'Never' : dayTime(t));
      sections = [{ heading: def.title, head: HEAD.READINESS, rows: w.hospitals.map((h) => {
        const v = readinessOf(h, w.now), by = (s: string) => caps((Object.keys(h.capabilities) as Capability[]).filter((c) => effectiveCapability(h, c, w.now) === s));
        return [h.id, h.name, (v.unknown ? v.label : READINESS[h.readiness.level]) + (v.stale ? ' (out of date)' : ''), String(Math.round(v.score * 100)), when(readinessTime(h)), ageText(v.ageMin), capacityOf(h, w.now).short, when(capacityTime(h)), SHIFTS[shift], when(h.shifts[shift].declaredAt), by('CONFIRMED'), by('UNCONFIRMED'), by('RESTRICTED'), h.readiness.source, h.dutyContact];
      }) }];
      break;
    }
    case 'AUDIT':
      sections = [{ heading: def.title, head: HEAD.AUDIT, rows: w.events.map((e) => [String(e.seq), fileTime(e.at), e.incidentId ?? '', e.hospitalId ?? '', EVENT[e.type].label, e.text, ACTOR[e.actor]]) }];
      break;
  }
  const id = reportId(type, generatedAt, JSON.stringify(sections));
  if (def.format === 'PDF') sections.push({ heading: 'Where this information comes from', head: ['Information', 'Source', 'Basis'], rows: PROVENANCE.map((x) => [x.item, x.source, x.basis]) });
  return {
    id, type, title: def.title, subject, generatedAt, simulatedAt: w.now, environment: resolveEnvironment().label,
    preparedFor: ACTOR[viewer.role] + (viewer.role === 'HOSPITAL' ? `, ${viewer.hospitalId}` : ''), sections, filename: `${id}.${def.format.toLowerCase()}`,
  };
}
