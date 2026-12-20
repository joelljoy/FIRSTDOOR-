import { CAPABILITY_LABEL } from '../../data/seed';
import { STATE, clockTime, ageText, type Tone } from '../../utils/format';
import { CAPACITY, effectiveCapability, shiftAt } from '../passport/passport';
import type { Capability, Hospital, HospitalRequest, Incident, Point, RequestState, World } from '../../types';

/**
 * Deterministic matching. Pure functions only: same world in, same answer out.
 * All constants are demonstration values, not clinical or operational facts.
 */
export const MODEL = {
  reported: { READY: 0.9, LIMITED: 0.6, NOT_READY: 0.1, UNKNOWN: 0.4 },
  /** Old reports fade toward this value. */
  resting: 0.4,
  halfLifeMin: 120,
  staleAfterMin: 240,
  unknownCap: 0.5,
  /** Minutes assumed lost if the hospital turns out unable to treat. */
  redirectMin: 30,
  /** An explicit YES halves the remaining doubt. */
  acceptDoubtFactor: 0.5,
  /** Draft limit on driving past the nearest stabilising department. */
  bypassLimitMin: 25,
  /** A confirmed destination is questioned only if a change saves at least this much. */
  changeThresholdMin: 3,
} as const;

export const OPEN: RequestState[] = ['REQUEST_SENT', 'REQUEST_RECEIVED', 'ACKNOWLEDGED'];
export const HELD: RequestState[] = ['ACCEPTED', 'RESERVATION_CONFIRMED'];
export const LIVE: RequestState[] = [...OPEN, ...HELD];

export const etaMin = (from: Point, to: Point) => Math.hypot(from.x - to.x, from.y - to.y);
export const etaRange = (eta: number): [number, number] => [Math.max(1, Math.round(eta)), Math.max(2, Math.ceil(eta * 1.3))];

/** When the hospital last told us something. An "unknown" shows the time of the problem report it did not replace, if there is one. */
export const readinessTime = ({ readiness: x }: Hospital) => x.reportedAt ?? x.notReadyAt ?? x.unknownAt ?? null;
export const capacityTime = ({ capacity: x }: Hospital) => x.reportedAt ?? x.fullAt ?? x.unknownAt ?? null;

export interface ReadinessView { score: number; ageMin: number | null; stale: boolean; unknown: boolean; label: string }

export function readinessOf(h: Hospital, now: number): ReadinessView {
  const { level, reportedAt } = h.readiness, last = readinessTime(h);
  if (level === 'UNKNOWN' || reportedAt === null)
    return { score: Math.min(MODEL.reported.UNKNOWN, MODEL.unknownCap), ageMin: last === null ? null : Math.max(0, (now - last) / 60_000), stale: false, unknown: true, label: reportsNotReady(h) ? 'Unknown, last report was not ready' : 'Unknown' };
  const ageMin = Math.max(0, (now - reportedAt) / 60_000);
  const stale = ageMin >= MODEL.staleAfterMin;
  const start = MODEL.reported[level];
  // A "not ready" report never drifts upward by itself.
  let score = start <= MODEL.resting ? start : MODEL.resting + (start - MODEL.resting) * 0.5 ** (ageMin / MODEL.halfLifeMin);
  if (stale) score = Math.min(score, MODEL.unknownCap);
  const label = stale ? 'Out of date' : { READY: 'Reported ready', LIMITED: 'Reported limited', NOT_READY: 'Reported not ready' }[level];
  return { score, ageMin, stale, unknown: false, label };
}

export interface Eligibility { eligible: boolean; missing: Capability[]; unconfirmed: Capability[]; restricted: Capability[]; overLimit: boolean }

export const canStabilise = (h: Hospital) => h.capabilities.ED_STABILISE === 'CONFIRMED';

/** Hard clinical filter. ETA is never traded against a missing capability. */
export function eligibility(h: Hospital, inc: Incident, hospitals: Hospital[], now: number): Eligibility {
  const missing: Capability[] = [], unconfirmed: Capability[] = [], restricted: Capability[] = [];
  for (const c of inc.required) {
    const s = effectiveCapability(h, c, now);
    if (s === 'ABSENT') missing.push(c);
    if (s === 'UNCONFIRMED') unconfirmed.push(c);
    if (s === 'RESTRICTED') restricted.push(c);
  }
  const nearest = Math.min(...hospitals.filter(canStabilise).map((x) => etaMin(inc.position, x.at)));
  const overLimit = etaMin(inc.position, h.at) - nearest > MODEL.bypassLimitMin;
  return { eligible: !missing.length && !unconfirmed.length && !restricted.length && !overLimit, missing, unconfirmed, restricted, overLimit };
}

/**
 * May an unstable patient, or one with no suitable hospital, be sent to a nearest stabilising department that reports no space?
 * That is a clinical decision. Until a named clinician approves a rule, the software gives no recommendation and asks a person.
 */
export interface StabilisationRule { approvedBy: string; reference: string; useNearestWhenFull: boolean }
export const STABILISATION_RULE: StabilisationRule | null = null;

export interface CapacityView { level: Hospital['capacity']['level']; ageMin: number | null; stale: boolean; noSpace: boolean; label: string; short: string }

/** "Unknown" does not replace an earlier "no space" or "not ready". Only a real report does. */
export const outOfSpace = (h: Hospital) => h.capacity.level === 'FULL' || (h.capacity.level === 'UNKNOWN' && h.capacity.fullAt !== undefined);
export const reportsNotReady = (h: Hospital) => h.readiness.level === 'NOT_READY' || (h.readiness.level === 'UNKNOWN' && h.readiness.notReadyAt !== undefined);

/** A "no space" report counts until the hospital replaces it, however old. An old "space" report counts as unknown. */
export function capacityOf(h: Hospital, now: number): CapacityView {
  const { level, fullAt } = h.capacity, noSpace = outOfSpace(h), reportedAt = level === 'UNKNOWN' && noSpace ? fullAt! : h.capacity.reportedAt;
  const ageMin = reportedAt === null ? null : Math.max(0, (now - reportedAt) / 60_000), stale = !noSpace && ageMin !== null && ageMin >= MODEL.staleAfterMin;
  const age = ageText(ageMin).toLowerCase();
  const short = level === 'UNKNOWN' ? (noSpace ? 'Unknown, last report was no space' : 'Unknown') : stale ? 'Unknown, report out of date' : CAPACITY[level];
  return { level, ageMin, stale, noSpace, short, label: level === 'UNKNOWN' && noSpace ? `Capacity unknown, last report was no space, ${age}` : level === 'UNKNOWN' ? 'Capacity unknown' : stale ? `Capacity unknown, last report ${age}` : `${CAPACITY[level]}, ${age}` };
}

const noSpaceText = (c: CapacityView) => (c.level === 'FULL' ? `reports no space (${ageText(c.ageMin).toLowerCase()})` : `last reported no space (${ageText(c.ageMin).toLowerCase()}) and now says unknown`);
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);
const NOT_READY = 'Reports it is not ready';

export const latestRequest = (w: World, incidentId: string, hospitalId: string): HospitalRequest | undefined =>
  w.requests.filter((r) => r.incidentId === incidentId && r.hospitalId === hospitalId).at(-1);

/** An explicit NO (rejection or withdrawal) blocks the hospital until it expires or the hospital answers again. */
export const noInForce = (r: HospitalRequest | undefined, now: number) =>
  !!r && (r.state === 'REJECTED' || r.state === 'CAPACITY_CHANGED') && (r.noUntil ?? 0) > now;

export interface Assessment {
  hospital: Hospital;
  /** Clinical capability and distance only. */
  eligibility: Eligibility;
  capacity: CapacityView;
  /** Reports no space and has not explicitly confirmed it will take this patient. */
  noSpace: boolean;
  /** Reports it is not ready and has not said yes to this patient since. */
  notReady: boolean;
  eta: number;
  readiness: ReadinessView;
  request: HospitalRequest | undefined;
  saidYes: boolean;
  saidNo: boolean;
  confidence: number;
  /** ETA + (1 - confidence) x redirect cost. Lower is better. */
  expected: number;
}

export function assess(w: World, inc: Incident): Assessment[] {
  return w.hospitals.map((hospital) => {
    const request = latestRequest(w, inc.id, hospital.id);
    const readiness = readinessOf(hospital, w.now);
    const eta = etaMin(inc.position, hospital.at);
    const saidYes = !!request && HELD.includes(request.state);
    const capacity = capacityOf(hospital, w.now);
    const confidence = saidYes ? 1 - (1 - readiness.score) * MODEL.acceptDoubtFactor : readiness.score;
    return {
      hospital, request, readiness, eta, saidYes, confidence, capacity,
      noSpace: capacity.noSpace && !(saidYes && request?.aboveCapacityAt !== undefined),
      notReady: reportsNotReady(hospital) && !(saidYes && request?.notReadySince === undefined),
      eligibility: eligibility(hospital, inc, w.hospitals, w.now),
      saidNo: noInForce(request, w.now),
      expected: eta + (1 - confidence) * MODEL.redirectMin,
    };
  }).sort((a, b) => a.expected - b.expected || a.eta - b.eta || a.hospital.id.localeCompare(b.hospital.id));
}

const names = (c: Capability[]) => c.map((x) => CAPABILITY_LABEL[x]).join(', ');

/** Why the clinical gate excludes a hospital. Empty when it passes. */
export const clinicalReasons = (e: Eligibility): string[] => [
  e.missing.length ? `Does not have: ${names(e.missing)}` : '',
  e.unconfirmed.length ? `Not confirmed this shift: ${names(e.unconfirmed)}` : '',
  e.restricted.length ? `Temporarily restricted: ${names(e.restricted)}` : '',
  e.overLimit ? `More than ${MODEL.bypassLimitMin} min beyond the nearest stabilising department` : '',
].filter(Boolean);

export interface Standing { status: 'RETAINED' | 'SAID_NO' | 'NO_SPACE' | 'EXCLUDED'; reasons: string[] }

/** The exact reason a hospital is kept as a definitive-care option or not. */
export function standingOf(a: Assessment): Standing {
  const clinical = clinicalReasons(a.eligibility), space = a.noSpace ? [sentence(noSpaceText(a.capacity))] : [], no = a.saidNo ? ['Said no, and that answer is still in force'] : [];
  if (clinical.length) return { status: 'EXCLUDED', reasons: [...clinical, ...space, ...no] };
  if (space.length) return { status: 'NO_SPACE', reasons: [...space, ...no, ...(a.saidYes ? ['It said yes earlier, but has not confirmed it can still take this patient'] : [])] };
  if (no.length) return { status: 'SAID_NO', reasons: no };
  return { status: 'RETAINED', reasons: ['Every required service is confirmed this shift', a.capacity.noSpace ? `Reports no space, but explicitly confirmed it will take this patient at ${clockTime(a.request!.aboveCapacityAt!)}` : a.capacity.label, ...(a.notReady ? [NOT_READY] : [])] };
}

/** What a person must explicitly accept before heading to this hospital. Empty when there is nothing to confirm. */
export function objections(w: World, inc: Incident, hospitalId: string): string[] {
  const a = assess(w, inc).find((x) => x.hospital.id === hospitalId)!, s = standingOf(a);
  if (inc.stability === 'STABLE') return s.status === 'RETAINED' ? [] : s.reasons;
  // For an unstable patient only stabilisation matters, so specialist gaps are not an objection.
  return [...(canStabilise(a.hospital) ? [] : ['No confirmed stabilising emergency department']), ...(a.noSpace ? [sentence(noSpaceText(a.capacity))] : []), ...(a.saidNo ? ['Said no, and that answer is still in force'] : [])];
}

/** Everything a person must confirm before heading to this hospital: the objections, plus a "not ready" report. */
export function mustConfirm(w: World, inc: Incident, hospitalId: string): string[] {
  return [...objections(w, inc, hospitalId), ...(assess(w, inc).find((x) => x.hospital.id === hospitalId)!.notReady ? [NOT_READY] : [])];
}

export interface YesDoubt { noSpace: boolean; notReady: boolean; lost: Capability[] }

/**
 * The one rule for whether a recorded yes still stands. Every screen, report and copilot answer uses it.
 * It only changes what is shown. The yes stays on record, and no refusal or withdrawal is assumed.
 */
export function yesDoubt(w: World, r: HospitalRequest | undefined): YesDoubt | null {
  const inc = r && w.incidents.find((x) => x.id === r.incidentId), h = r && w.hospitals.find((x) => x.id === r.hospitalId);
  if (!r || !inc || !h || !HELD.includes(r.state)) return null;
  const lost = inc.required.filter((c) => {
    const s = effectiveCapability(h, c, w.now);
    // An unstable patient only needs stabilising, so a service the hospital never had does not count. One it has taken away does.
    return inc.stability === 'STABLE' ? s !== 'CONFIRMED' : s === 'RESTRICTED' || (s === 'UNCONFIRMED' && h.shifts[shiftAt(w.now)].notCovered.includes(c));
  });
  if (inc.stability === 'UNSTABLE' && !canStabilise(h)) lost.push('ED_STABILISE');
  const d = { noSpace: outOfSpace(h) && r.aboveCapacityAt === undefined, notReady: reportsNotReady(h) && r.notReadySince !== undefined, lost };
  return d.noSpace || d.notReady || lost.length ? d : null;
}

/** What to call a request wherever it is shown. */
export function requestStatus(w: World, r: HospitalRequest): { label: string; tone: Tone } {
  const s = yesDoubt(w, r) ? { label: 'Said yes, needs checking', tone: 'warn' as const } : STATE[r.state];
  return { tone: s.tone, label: s.label + (r.late && HELD.includes(r.state) ? ' (late)' : '') };
}

/** A confirmation that still stands, for any hospital. */
export const isSettled = (w: World, incidentId: string) => w.requests.some((r) => r.incidentId === incidentId && r.state === 'RESERVATION_CONFIRMED' && !yesDoubt(w, r));

/** The current destination is confirmed, and its yes still stands. */
export function confirmedNow(w: World, inc: Incident): boolean {
  const r = latestRequest(w, inc.id, inc.destinationId);
  return r?.state === 'RESERVATION_CONFIRMED' && !yesDoubt(w, r);
}

export interface Recommendation {
  /** ACCEPTED: best hospital that said yes. FALLBACK: nobody has. STABILISE: nearest stabilising department.
   *  DECIDE: no recommendation. hospitalId is only where the ambulance is already heading, so it keeps moving. */
  kind: 'ACCEPTED' | 'FALLBACK' | 'STABILISE' | 'DECIDE';
  hospitalId: string;
  /** For DECIDE: the hospitals a person must choose between. */
  options: string[];
  headline: string;
  explanation: string;
  /** Hospitals still being asked that could prove better than the recommendation. */
  couldBeBetter: string[];
  differsFromDestination: boolean;
  extraEta: number;
}

const mins = (n: number) => `${Math.round(n)} min`;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const capacityNote = (a: Assessment) => (a.capacity.noSpace ? ` ${a.hospital.id} reports no space, but explicitly confirmed it will take this patient.`
  : a.capacity.level === 'SPACE' && !a.capacity.stale ? '' : ` Capacity: ${a.capacity.label.replace(/^Capacity /, '').toLowerCase()}.`);

/** Heading for a recommendation. A decision state names no hospital, because none is recommended. */
export const recTitle = (r: Recommendation, name = r.hospitalId) => (r.kind === 'DECIDE' ? r.headline : `${r.headline}: ${name}`);

export function recommend(w: World, inc: Incident, rule: StabilisationRule | null = STABILISATION_RULE): Recommendation {
  const all = assess(w, inc);
  const current = all.find((a) => a.hospital.id === inc.destinationId);
  const build = (kind: Recommendation['kind'], a: Assessment, headline: string, explanation: string, better: string[] = []): Recommendation => ({
    kind, hospitalId: a.hospital.id, headline, explanation, couldBeBetter: better, options: [],
    differsFromDestination: a.hospital.id !== inc.destinationId, extraEta: current ? a.eta - current.eta : 0,
  });
  const stabilise = (headline: string, why: string, after: string) => {
    const list = all.filter((a) => canStabilise(a.hospital)).sort((a, b) => a.eta - b.eta);
    const near = list.find((a) => !a.saidNo) ?? list[0], allNo = near.saidNo, closerNo = allNo ? [] : list.slice(0, list.indexOf(near)).map((a) => a.hospital.id);
    const refused = allNo ? ' Every stabilising department has said no.' : closerNo.length ? ` ${closerNo.join(' and ')} ${closerNo.length > 1 ? 'are' : 'is'} closer but said no.` : '';
    const nearText = `${near.hospital.id} is the nearest stabilising department${closerNo.length ? ' that has not said no' : ''}, ${mins(near.eta)} away`;
    if (!near.noSpace && !near.notReady) return build('STABILISE', near, headline, `${why} ${nearText}.${refused} ${after}${capacityNote(near)}`);
    const problem = [near.noSpace ? noSpaceText(near.capacity) : '', near.notReady ? 'reports it is not ready' : ''].filter(Boolean).join(' and ');
    const space = list.find((a) => !a.noSpace && !a.saidNo && !a.notReady), full = `${nearText}, but it ${problem}.${refused}`;
    const by = rule && `Rule ${rule.reference}, approved by ${rule.approvedBy}`;
    if (rule?.useNearestWhenFull && !near.notReady) return build('STABILISE', near, headline, `${why} ${full} ${by}, keeps the nearest department for stabilisation.`);
    if (rule && space && !near.notReady) return build('STABILISE', space, headline, `${why} ${full} ${by}, uses the nearest one that does not report no space: ${space.hospital.id}, ${mins(space.eta)} away.`);
    const plain = !near.notReady && !list.slice(0, space ? list.indexOf(space) : 0).some((a) => a.saidNo || a.notReady);
    const alt = space ? ` ${space.hospital.id} is the nearest ${plain ? 'that does not report no space' : 'with none of these problems'}, ${mins(space.eta)} away.${capacityNote(space)}` : ' Every other stabilising department has also said no, or reports no space or that it is not ready.';
    return { ...build('DECIDE', current ?? near, 'A person must decide', `${why} ${full}${alt} No clinician-approved rule covers this, so FirstDoor makes no recommendation. Ask medical direction. Keep moving${current ? ` to ${current.hospital.id}` : ''} meanwhile.`), options: [near, space].flatMap((a) => (a ? [a.hospital.id] : [])) };
  };

  if (inc.stability === 'UNSTABLE') {
    return stabilise('Nearest stabilising department', 'The patient is unstable, so specialist matching is paused.', 'No acceptance is needed to go there.');
  }

  // Four separate questions: can it treat, does it have room, has it said no, has it said yes.
  const usable = all.filter((a) => a.eligibility.eligible && !a.noSpace && !a.saidNo);
  const accepted = usable.filter((a) => a.saidYes && !a.notReady), able = usable.filter((a) => !a.notReady);
  if (accepted.length) {
    let best = accepted[0];
    // A confirmed destination is stable: small gains do not trigger a change.
    const confirmed = accepted.find((a) => a.request?.state === 'RESERVATION_CONFIRMED');
    if (confirmed && confirmed.expected - best.expected < MODEL.changeThresholdMin) best = confirmed;
    const better = usable.filter((a) => !a.saidYes && a.request && OPEN.includes(a.request.state) && a.expected < best.expected).map((a) => a.hospital.id);
    const others = accepted.filter((a) => a !== best);
    let why = `${best.hospital.id} has every required capability and has said yes. ETA ${mins(best.eta)}, confidence ${pct(best.confidence)}, expected time ${mins(best.expected)}.`;
    for (const o of others) why += ` ${o.hospital.id} also said yes, but its expected time is ${mins(o.expected)} (ETA ${mins(o.eta)}, confidence ${pct(o.confidence)}).`;
    if (better.length) why += ` ${better.join(' and ')} has not answered yet and could be better. Keep moving while it answers.`;
    why += capacityNote(best);
    return build('ACCEPTED', best, others.length ? 'Best hospital that said yes' : better.length ? 'Only yes so far' : 'Hospital said yes', why, better);
  }

  // Nobody has said yes: keep the current destination while it is still suitable.
  const keep = able.find((a) => a.hospital.id === inc.destinationId);
  const a = keep ?? able[0];
  if (a) {
    const asked = all.some((x) => x.request);
    const noReport = a.readiness.unknown || a.readiness.stale ? ' (no current report)' : '';
    return build('FALLBACK', a, keep ? 'Continue to the fallback destination' : 'Suggested backup',
      `${all.some((x) => x.saidYes) ? 'No suitable hospital' : 'No hospital'} has said yes${asked ? '' : ', because none has been asked'}. ${a.hospital.id} has every required capability, an ETA of ${mins(a.eta)} and ${pct(a.readiness.score)} estimated readiness${noReport}. It is unconfirmed. Keep moving.${capacityNote(a)}`);
  }
  if (usable.length) {
    // Suitable hospitals exist, but every one reports it is not ready. That is never a default.
    const ids = usable.map((x) => x.hospital.id), stab = all.filter((x) => canStabilise(x.hospital) && !x.noSpace && !x.saidNo && !x.notReady).sort((x, y) => x.eta - y.eta)[0];
    return { ...build('DECIDE', current ?? usable[0], 'A person must decide', `${ids.join(' and ')} ${ids.length > 1 ? 'have every required capability, but report they are' : 'has every required capability, but reports it is'} not ready.${stab ? ` ${stab.hospital.id} is the nearest stabilising department with no such report, ${mins(stab.eta)} away.` : ''} FirstDoor makes no recommendation. Ask medical direction. Keep moving${current ? ` to ${current.hospital.id}` : ''} meanwhile.`), options: [...new Set([...ids, ...(stab ? [stab.hospital.id] : [])])].slice(0, 3) };
  }
  return stabilise('Stabilise first', 'No suitable hospital is available: each one lacks a confirmed capability, is too far, reports no space, or has said no.', 'Control Room should arrange onward care.');
}

/** Destination given to an incident at creation, before anyone is asked. */
export function initialDestination(w: World, inc: Incident): string {
  return recommend({ ...w, requests: [] }, inc).hospitalId;
}
