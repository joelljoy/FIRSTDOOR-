import { CATEGORY_RULES, ZONES } from '../../data/seed';
import type { Capability, Actor, Command, EventType, Hospital, HospitalRequest, Incident, Reason, RequestState, Result, ReviewCause, World } from '../../types';
import { CAPABILITY_LABEL } from '../../data/seed';
import { cancelEscalation, escalate, escalationFor, isRunning, onRequestState, openEscalation, takeOver } from '../escalation/engine';
import { atmistProblem } from '../handover/atmist';
import { CAPACITY, RESTRICTION_REASONS, SHIFTS, effectiveCapability, shiftAt } from '../passport/passport';
import { HELD, LIVE, OPEN, assess, etaMin, initialDestination, latestRequest, mustConfirm, noInForce, outOfSpace, readinessOf, recommend, reportsNotReady, yesDoubt, MODEL } from '../matching/engine';

/**
 * Ask coordinator: the only code that changes requests or destinations.
 * `coordinate` is pure. It returns a new world, or the original world and an error.
 */
export const REASONS: Record<Reason, string> = {
  NO_SPECIALIST: 'No specialist available',
  NO_ICU_BED: 'No ICU bed',
  EQUIPMENT_DOWN: 'Equipment unavailable',
  OVERWHELMED: 'Department overwhelmed',
  OTHER: 'Other reason',
};

/** For use mid-sentence. Keeps ICU in capitals. */
export const reasonInline = (r: Reason) => REASONS[r][0].toLowerCase() + REASONS[r].slice(1);

class Refused extends Error {}
function refuse(msg: string): never { throw new Refused(msg); }

/** Other patients this hospital has committed to. Shown before every YES. */
export const committedLoad = (w: World, hospitalId: string, exceptIncidentId?: string) =>
  w.requests.filter((r) => r.hospitalId === hospitalId && HELD.includes(r.state) && r.incidentId !== exceptIncidentId).length;

export const confirmedRequest = (w: World, incidentId: string) =>
  w.requests.find((r) => r.incidentId === incidentId && r.state === 'RESERVATION_CONFIRMED');

function log(w: World, type: EventType, actor: Actor, text: string, incidentId: string | null = null, hospitalId: string | null = null) {
  w.events.push({ seq: ++w.seq, at: w.now, type, incidentId, hospitalId, actor, text });
}

function move(w: World, r: HospitalRequest, state: RequestState, by: Actor, explicitYes = false) {
  r.state = state;
  r.history.push({ state, at: w.now, by, explicitYes });
  if (!HELD.includes(state)) r.holdUntil = null;
  onRequestState(w, r, logger(w));
}

const logger = (w: World) => (type: EventType, actor: Actor, text: string, incidentId: string, hospitalId: string) => log(w, type, actor, text, incidentId, hospitalId);

/** The hospital no longer matters to this incident, even if its request already timed out. */
function stopChasing(w: World, incidentId: string, keepId: string, why: string) {
  for (const e of w.escalations) if (e.incidentId === incidentId && e.requestId !== keepId) cancelEscalation(w, e.requestId, why, logger(w));
}

const findIncident = (w: World, id: string): Incident => w.incidents.find((i) => i.id === id) ?? refuse('Incident not found.');
const findRequest = (w: World, id: string): HospitalRequest => w.requests.find((r) => r.id === id) ?? refuse('Request not found.');
const findHospital = (w: World, id: string): Hospital => w.hospitals.find((h) => h.id === id) ?? refuse('Hospital not found.');
function activeIncident(w: World, id: string): Incident {
  const i = findIncident(w, id);
  return i.status === 'ACTIVE' ? i : refuse('This incident is no longer active.');
}

function release(w: World, r: HospitalRequest, why: string, by: Actor = 'SYSTEM') {
  const what = HELD.includes(r.state) ? 'commitment' : 'request';
  move(w, r, 'RESERVATION_RELEASED', by);
  log(w, 'DESTINATION_RELEASED', by, `${r.hospitalId} ${what} released: ${why}.`, r.incidentId, r.hospitalId);
}

function releaseOthers(w: World, incidentId: string, keepId: string, why: string) {
  for (const r of w.requests) if (r.incidentId === incidentId && r.id !== keepId && LIVE.includes(r.state)) release(w, r, why);
  stopChasing(w, incidentId, keepId, why);
}

function confirm(w: World, inc: Incident, r: HospitalRequest, by: Actor) {
  releaseOthers(w, inc.id, r.id, `${r.hospitalId} confirmed as destination`);
  move(w, r, 'RESERVATION_CONFIRMED', by);
  r.holdUntil = w.now + etaMin(inc.position, findHospital(w, r.hospitalId).at) * 60_000 + w.settings.confirmedGraceSec * 1000;
  inc.review = null;
  log(w, 'DESTINATION_CONFIRMED', by, `${r.hospitalId} confirmed as destination. ${yesDoubt(w, r) ? 'Its yes still needs checking.' : 'The hospital is preparing.'} This is not a guaranteed bed.`, inc.id, r.hospitalId);
}

function sendRequest(w: World, inc: Incident, hospitalId: string, by: Actor) {
  findHospital(w, hospitalId);
  const last = latestRequest(w, inc.id, hospitalId);
  if (last && LIVE.includes(last.state)) refuse(`${hospitalId} already has a live request for this incident.`);
  if (noInForce(last, w.now)) refuse(`${hospitalId} has said no. Ask again when that answer expires, or wait for the hospital to change it.`);
  const attempt = (last?.attempt ?? 0) + 1;
  if (last) cancelEscalation(w, last.id, 'hospital was asked again', logger(w));
  const request: HospitalRequest = {
    id: `${inc.id}/${hospitalId}/${attempt}`, incidentId: inc.id, hospitalId, attempt, state: 'REQUEST_SENT', sentAt: w.now,
    respondBy: w.now + w.settings.responseTimeoutSec * 1000, holdUntil: null, noUntil: null, reason: null, late: false,
    history: [{ state: 'REQUEST_SENT', at: w.now, by, explicitYes: false }],
  };
  w.requests.push(request);
  openEscalation(w, request);
  log(w, 'REQUEST_SENT', by, `Request sent to ${hospitalId}${attempt > 1 ? ` (attempt ${attempt})` : ''}.`, inc.id, hospitalId);
}

/** A later event never replaces a more serious alert that nobody has dealt with. It is still logged. */
const WEIGHT: Record<ReviewCause, number> = { DETERIORATED: 3, RESTRICTED: 2, WITHDRAWN: 1, REJECTED: 1, EXPIRED: 1, NOT_READY: 1, NO_SPACE: 0 };

/** Flags the incident for a person to review. Never changes the destination. */
function flagReview(w: World, inc: Incident, cause: ReviewCause, hospitalId: string) {
  if (!inc.review || WEIGHT[cause] >= WEIGHT[inc.review.cause]) inc.review = { cause, at: w.now, hospitalId };
  const rec = recommend(w, inc);
  const diff = `${rec.extraEta >= 0 ? '+' : ''}${Math.round(rec.extraEta)} min`;
  log(w, 'REASSESSMENT', 'SYSTEM', rec.kind === 'DECIDE'
    ? `Reassessed. No recommendation: ${rec.options.join(' or ')} needs a person to decide. Destination stays ${inc.destinationId}.`
    : rec.differsFromDestination
    ? `Reassessed. Suggested: ${rec.hospitalId} (${diff}). Destination stays ${inc.destinationId} until a person changes it.`
    : `Reassessed. ${inc.destinationId} is still the recommended destination.`, inc.id, rec.hospitalId);
}

/** No recommendation can be made, so a person must look. */
function flagUndecided(w: World, inc: Incident) {
  const id = recommend(w, inc).options[0], h = findHospital(w, id);
  flagReview(w, inc, reportsNotReady(h) && !outOfSpace(h) ? 'NOT_READY' : 'NO_SPACE', id);
}

/** A hospital lost a service that a patient on the way to it needs. A person must look. */
function flagUnsuitable(w: World, h: Hospital, was: Hospital = h, wasAt = w.now) {
  const lost = (x: Capability) => effectiveCapability(was, x, wasAt) === 'CONFIRMED' && effectiveCapability(h, x, w.now) !== 'CONFIRMED';
  for (const i of w.incidents) {
    if (i.status === 'ACTIVE' && i.stability === 'STABLE' && i.destinationId === h.id && i.required.some(lost)) flagReview(w, i, 'RESTRICTED', h.id);
  }
}

/** Any exception to the clinical gate, capacity or a standing no must be confirmed by a person. Returns the reasons they accepted. */
function needOverride(w: World, inc: Incident, hospitalId: string, override?: boolean, seen?: string[]): string[] {
  const why = mustConfirm(w, inc, hospitalId), same = (a: string) => a.replace(/ \([^()]*\)/g, ''); // The age of a report may change while the person reads.
  if (why.length && !override) refuse(`${hospitalId} needs explicit confirmation. ${why.join('. ')}.`);
  const unseen = seen ? why.filter((x) => !seen.some((s) => same(s) === same(x))) : [];
  if (unseen.length) refuse(`${hospitalId} has changed since you looked. ${unseen.join('. ')}. Check the reasons and confirm again.`);
  return why;
}

function drive(w: World, time: number) {
  const minutes = (time - w.now) / 60_000;
  for (const i of w.incidents) {
    if (i.status !== 'ACTIVE') continue;
    const to = findHospital(w, i.destinationId).at, left = etaMin(i.position, to);
    const f = left <= minutes ? 1 : minutes / left;
    i.position = { x: i.position.x + (to.x - i.position.x) * f, y: i.position.y + (to.y - i.position.y) * f };
  }
  w.now = time;
}

interface Deadline { at: number; r: HospitalRequest; kind: 'RECEIPT' | 'TIMEOUT' | 'EXPIRY' | 'ESCALATE' }

function deadlines(w: World, until: number): Deadline[] {
  const out: Deadline[] = [];
  for (const r of w.requests) {
    if (r.state === 'REQUEST_SENT' && findHospital(w, r.hospitalId).channelOnline) out.push({ at: r.sentAt + w.settings.receiptSec * 1000, r, kind: 'RECEIPT' });
    if (OPEN.includes(r.state)) out.push({ at: r.respondBy, r, kind: 'TIMEOUT' });
    if (HELD.includes(r.state) && r.holdUntil !== null) out.push({ at: r.holdUntil, r, kind: 'EXPIRY' });
    const e = escalationFor(w, r.id);
    if (e && isRunning(e) && e.nextAt !== null) out.push({ at: e.nextAt, r, kind: 'ESCALATE' });
  }
  return out.filter((d) => d.at <= until).sort((a, b) => a.at - b.at);
}

/** Runs the clock forward, firing each deadline at its own time and in order. */
function advance(w: World, target: number) {
  for (let next = deadlines(w, target)[0]; next; next = deadlines(w, target)[0]) {
    const { at, r, kind } = next;
    if (at > w.now) drive(w, at);
    if (kind === 'RECEIPT') {
      move(w, r, 'REQUEST_RECEIVED', 'SYSTEM');
      log(w, 'REQUEST_RECEIVED', 'SYSTEM', `Request delivered to ${r.hospitalId}. Nobody has answered yet.`, r.incidentId, r.hospitalId);
    } else if (kind === 'ESCALATE') {
      escalate(w, escalationFor(w, r.id)!, logger(w));
    } else if (kind === 'TIMEOUT') {
      move(w, r, 'TIMEOUT', 'SYSTEM');
      log(w, 'TIMEOUT', 'SYSTEM', `${r.hospitalId} did not answer in time. This is not an acceptance. Control Room should phone.`, r.incidentId, r.hospitalId);
    } else {
      const inc = findIncident(w, r.incidentId);
      release(w, r, 'hold expired');
      if (inc.destinationId === r.hospitalId) flagReview(w, inc, 'EXPIRED', r.hospitalId);
    }
  }
  if (target > w.now) drive(w, target);
}

function apply(w: World, c: Command): void {
  switch (c.type) {
    case 'ADVANCE_TO': {
      const from = w.now;
      advance(w, c.time);
      // A new shift may not cover what the last one did.
      if (shiftAt(from) !== shiftAt(w.now)) for (const h of w.hospitals) flagUnsuitable(w, h, h, from);
      return;
    }

    case 'CREATE_INCIDENT': {
      if (!c.required.length) refuse('Select at least one required capability.');
      if (w.incidents.some((i) => i.status === 'ACTIVE' && i.ambulanceId === c.ambulanceId)) refuse(`${c.ambulanceId} already has an active incident.`);
      const zone = ZONES[c.zone] ?? refuse('Unknown pickup zone.');
      const inc: Incident = {
        id: `INC-${1001 + w.incidents.length}`, ambulanceId: c.ambulanceId, category: c.category, required: [...c.required], stability: c.stability,
        ageBand: c.ageBand, zone: c.zone, position: { ...zone }, status: 'ACTIVE', destinationId: '', destinationSource: 'SYSTEM_FALLBACK',
        review: null, createdAt: w.now, arrivedAt: null,
      };
      inc.destinationId = initialDestination(w, inc);
      w.incidents.push(inc);
      log(w, 'INCIDENT_CREATED', c.by, `${CATEGORY_RULES[c.category].label}, ${c.stability.toLowerCase()}. Assigned to ${c.ambulanceId}.`, inc.id);
      log(w, 'DESTINATION_SET', 'SYSTEM', `Fallback destination ${inc.destinationId} set before any hospital was asked.`, inc.id, inc.destinationId);
      if (recommend(w, inc).kind === 'DECIDE') flagUndecided(w, inc);
      return;
    }

    case 'SEND_REQUEST':
      sendRequest(w, activeIncident(w, c.incidentId), c.hospitalId, c.by);
      return;

    case 'ACKNOWLEDGE': {
      const r = findRequest(w, c.requestId);
      if (r.state !== 'REQUEST_SENT' && r.state !== 'REQUEST_RECEIVED') refuse('Only a waiting request can be acknowledged.');
      move(w, r, 'ACKNOWLEDGED', 'HOSPITAL');
      log(w, 'ACKNOWLEDGED', 'HOSPITAL', `${r.hospitalId} has seen the request. This is not an acceptance.`, r.incidentId, r.hospitalId);
      return;
    }

    case 'ACCEPT': {
      const r = findRequest(w, c.requestId), inc = activeIncident(w, r.incidentId);
      const answerable = OPEN.includes(r.state) || r.state === 'TIMEOUT' || r.state === 'REJECTED';
      if (latestRequest(w, r.incidentId, r.hospitalId) !== r || !answerable) refuse('This request is closed. The answer was not recorded.');
      const load = committedLoad(w, r.hospitalId, inc.id);
      if (load !== c.expectedLoad) refuse(`This hospital is now expecting ${load} other patient${load === 1 ? '' : 's'}. Review and answer again.`);
      const full = outOfSpace(findHospital(w, r.hospitalId));
      if (full && !c.aboveCapacity) refuse(`${r.hospitalId} reports no space. Confirm that you are authorised to take this patient anyway, or update the capacity report.`);
      const note = r.state === 'TIMEOUT' ? ' after the deadline' : r.state === 'REJECTED' ? ', changing its earlier no' : '';
      const confirmed = confirmedRequest(w, inc.id);
      r.late = r.state === 'TIMEOUT';
      r.noUntil = null;
      r.reason = null;
      if (full) r.aboveCapacityAt = w.now; else delete r.aboveCapacityAt;
      delete r.notReadySince;
      move(w, r, 'ACCEPTED', 'HOSPITAL', true);
      r.holdUntil = w.now + w.settings.offerExpirySec * 1000;
      log(w, 'ACCEPTED', 'HOSPITAL', `${r.hospitalId} said yes${note}.`, inc.id, r.hospitalId);
      if (full) log(w, 'CAPACITY_EXCEPTION', 'HOSPITAL', `${r.hospitalId} reports no space but confirmed it will take this patient.`, inc.id, r.hospitalId);
      if (confirmed && mustConfirm(w, inc, confirmed.hospitalId).length) {
        // The confirmed hospital is no longer suitable, so this yes must stay available to the crew.
        log(w, 'LATE_RESPONSE', 'SYSTEM', `${confirmed.hospitalId} is confirmed but no longer recommended. The yes from ${r.hospitalId} is kept for the crew. Destination unchanged.`, inc.id, r.hospitalId);
      } else if (confirmed) {
        log(w, 'LATE_RESPONSE', 'SYSTEM', `${confirmed.hospitalId} is already confirmed. Destination unchanged.`, inc.id, r.hospitalId);
        release(w, r, 'patient is going elsewhere');
      } else if (inc.destinationId === r.hospitalId && inc.destinationSource !== 'SYSTEM_FALLBACK') {
        // A person already chose this hospital, so its yes confirms it without another tap.
        // Not while an alert about the patient or this hospital is open: the crew has to deal with that first.
        const cause = inc.review?.cause;
        if (cause === 'DETERIORATED' || cause === 'RESTRICTED' || cause === 'NOT_READY' || (cause === 'NO_SPACE' && !full)) log(w, 'REASSESSMENT', 'SYSTEM', `The yes from ${r.hospitalId} is kept, not confirmed. A person must first deal with the open alert. Destination unchanged.`, inc.id, r.hospitalId);
        else confirm(w, inc, r, 'SYSTEM');
      }
      return;
    }

    case 'CONFIRM_ABOVE_CAPACITY': {
      const r = findRequest(w, c.requestId), inc = activeIncident(w, r.incidentId);
      if (!HELD.includes(r.state)) refuse('There is no acceptance to confirm.');
      if (!outOfSpace(findHospital(w, r.hospitalId))) refuse('This hospital does not report that it is out of space.');
      r.aboveCapacityAt = w.now;
      log(w, 'CAPACITY_EXCEPTION', 'HOSPITAL', `${r.hospitalId} reports no space but confirmed it will still take this patient.`, inc.id, r.hospitalId);
      if (inc.review?.cause === 'NO_SPACE' && inc.review.hospitalId === r.hospitalId) inc.review = null;
      return;
    }

    case 'REJECT': {
      const r = findRequest(w, c.requestId);
      if (HELD.includes(r.state)) refuse('This hospital has accepted. Use Withdraw acceptance.');
      if (!OPEN.includes(r.state) && r.state !== 'TIMEOUT') refuse('This request is closed.');
      r.reason = c.reason;
      r.noUntil = w.now + w.settings.noHoldSec * 1000;
      move(w, r, 'REJECTED', 'HOSPITAL');
      log(w, 'REJECTED', 'HOSPITAL', `${r.hospitalId} said no: ${reasonInline(c.reason)}.`, r.incidentId, r.hospitalId);
      const inc = findIncident(w, r.incidentId);
      if (inc.status === 'ACTIVE' && inc.destinationId === r.hospitalId) flagReview(w, inc, 'REJECTED', r.hospitalId);
      return;
    }

    case 'WITHDRAW': {
      const r = findRequest(w, c.requestId);
      if (!c.confirmed) refuse('Withdrawal needs explicit confirmation.');
      if (!HELD.includes(r.state)) refuse('There is no acceptance to withdraw.');
      const inc = findIncident(w, r.incidentId);
      r.reason = c.reason;
      r.noUntil = w.now + w.settings.noHoldSec * 1000;
      move(w, r, 'CAPACITY_CHANGED', 'HOSPITAL');
      // A withdrawal can lower readiness. It never raises it or makes an old report look new.
      const h = findHospital(w, r.hospitalId);
      if (readinessOf(h, w.now).score > MODEL.reported.LIMITED) h.readiness = { level: 'LIMITED', reportedAt: w.now, source: 'Withdrawal at hospital desk (simulated)' };
      log(w, 'WITHDRAWN', 'HOSPITAL', `${r.hospitalId} withdrew its acceptance: ${reasonInline(c.reason)}.`, r.incidentId, r.hospitalId);
      flagReview(w, inc, 'WITHDRAWN', r.hospitalId);
      // Ask the backup at once, so the crew has nothing extra to do.
      const rec = recommend(w, inc), prior = latestRequest(w, inc.id, rec.hospitalId);
      if (rec.kind === 'FALLBACK' && rec.differsFromDestination && !(prior && LIVE.includes(prior.state))) sendRequest(w, inc, rec.hospitalId, 'SYSTEM');
      return;
    }

    case 'CHOOSE_DESTINATION': {
      const inc = activeIncident(w, c.incidentId), h = findHospital(w, c.hospitalId);
      const r = latestRequest(w, inc.id, h.id), old = confirmedRequest(w, inc.id), before = inc.destinationId;
      const why = needOverride(w, inc, h.id, c.override, c.seen), override = why.length ? ` Override by ${c.by === 'CREW' ? 'crew' : 'Control Room'}. ${why.join('. ')}.` : '';
      inc.review = null;
      if (old?.hospitalId === h.id) {
        if (override) log(w, 'DESTINATION_SET', c.by, `Kept ${h.id}.${override}`, inc.id, h.id);
        return;
      }
      inc.destinationId = h.id;
      inc.destinationSource = c.by;
      if (old) release(w, old, `destination changed by ${c.by === 'CREW' ? 'crew' : 'Control Room'}`, c.by);
      if (r?.state === 'ACCEPTED') {
        if (override) log(w, 'DESTINATION_SET', c.by, `Heading to ${h.id}.${override}`, inc.id, h.id);
        return confirm(w, inc, r, c.by);
      }
      log(w, 'DESTINATION_SET', c.by, `Heading to ${h.id}${before !== h.id ? ` instead of ${before}` : ''}. The hospital has not said yes.${override}`, inc.id, h.id);
      return;
    }

    case 'KEEP_DESTINATION': {
      const inc = activeIncident(w, c.incidentId), why = needOverride(w, inc, inc.destinationId, c.override, c.seen);
      inc.review = null;
      inc.destinationSource = c.by;
      log(w, 'DESTINATION_SET', c.by, `Kept ${inc.destinationId} after review.${why.length ? ` Override by ${c.by === 'CREW' ? 'crew' : 'Control Room'}. ${why.join('. ')}.` : ''}`, inc.id, inc.destinationId);
      const r = latestRequest(w, inc.id, inc.destinationId);
      if (r?.state === 'ACCEPTED') confirm(w, inc, r, c.by);
      return;
    }

    case 'DETERIORATE': {
      const inc = activeIncident(w, c.incidentId);
      inc.stability = 'UNSTABLE';
      log(w, 'DETERIORATION', c.by, 'Deterioration reported. The patient is now unstable.', inc.id);
      flagReview(w, inc, 'DETERIORATED', inc.destinationId);
      return;
    }

    case 'ARRIVE': {
      // Deliberately no check on request state: arrival is always valid.
      const inc = activeIncident(w, c.incidentId), h = findHospital(w, c.hospitalId);
      const r = latestRequest(w, inc.id, h.id), wasConfirmed = r?.state === 'RESERVATION_CONFIRMED';
      inc.status = 'ARRIVED';
      inc.arrivedAt = w.now;
      if (inc.destinationId !== h.id) inc.recordedAtArrivalBy = c.by;
      inc.destinationId = h.id;
      inc.position = { ...h.at };
      inc.review = null;
      if (r) move(w, r, 'PATIENT_ARRIVED', c.by);
      else w.requests.push({
        id: `${inc.id}/${h.id}/1`, incidentId: inc.id, hospitalId: h.id, attempt: 1, state: 'PATIENT_ARRIVED', sentAt: w.now, respondBy: w.now,
        holdUntil: null, noUntil: null, reason: null, late: false, history: [{ state: 'PATIENT_ARRIVED', at: w.now, by: c.by, explicitYes: false }],
      });
      log(w, 'ARRIVAL', c.by, `Patient arrived at ${h.id}.${wasConfirmed ? '' : ' The hospital had not confirmed. Arrival is still valid.'}`, inc.id, h.id);
      releaseOthers(w, inc.id, '', `patient arrived at ${h.id}`);
      return;
    }

    case 'CLOSE_INCIDENT': {
      const inc = findIncident(w, c.incidentId);
      if (inc.status !== 'ARRIVED') refuse('Only an arrived incident can be closed.');
      inc.status = 'CLOSED';
      log(w, 'INCIDENT_CLOSED', c.by, 'Handover complete. Incident closed.', inc.id, inc.destinationId);
      return;
    }

    case 'UPDATE_READINESS': {
      const h = findHospital(w, c.hospitalId), unknown = c.level === 'UNKNOWN', bad = c.level === 'NOT_READY';
      const affected = !bad ? [] : w.incidents.filter((i) => i.status === 'ACTIVE' && i.destinationId === h.id && !assess(w, i).find((a) => a.hospital.id === h.id)!.notReady);
      const notReadyAt = unknown && reportsNotReady(h) ? h.readiness.notReadyAt ?? h.readiness.reportedAt ?? w.now : undefined;
      h.readiness = { level: c.level, reportedAt: unknown ? null : w.now, source: 'Hospital desk (simulated)', ...(unknown ? { unknownAt: w.now } : {}), ...(notReadyAt !== undefined ? { notReadyAt } : {}) };
      log(w, 'READINESS_UPDATED', 'HOSPITAL', `${h.id} reported readiness: ${c.level.replace('_', ' ').toLowerCase()}.`, null, h.id);
      if (bad) {
        for (const r of w.requests) if (r.hospitalId === h.id && HELD.includes(r.state)) r.notReadySince = w.now;
        for (const i of affected) flagReview(w, i, 'NOT_READY', h.id);
      } else if (!unknown) {
        for (const r of w.requests) if (r.hospitalId === h.id) delete r.notReadySince;
        for (const i of w.incidents) if (i.review?.cause === 'NOT_READY' && i.review.hospitalId === h.id) {
          i.review = null;
          // A "no space" report that still stands was hidden behind this alert.
          if (i.status === 'ACTIVE' && i.destinationId === h.id && assess(w, i).find((a) => a.hospital.id === h.id)!.noSpace) flagReview(w, i, 'NO_SPACE', h.id);
        }
      }
      return;
    }

    case 'SET_CHANNEL':
      findHospital(w, c.hospitalId).channelOnline = c.online;
      return;

    case 'SET_PHONE':
      findHospital(w, c.hospitalId).phoneAnswered = c.answered;
      return;

    case 'UPDATE_SETTINGS': {
      const p = c.settings.escalation;
      if (p && (p.maxCallAttempts < 0 || p.maxCallAttempts > 5 || [p.ackDeadlineSec, p.decisionDeadlineSec, p.cooldownSec].some((n) => n < 5))) refuse('Escalation times must be at least 5 seconds, with at most 5 call attempts.');
      if (p && p.decisionDeadlineSec < p.ackDeadlineSec) refuse('The decision deadline cannot be earlier than the acknowledgement deadline.');
      w.settings = { ...w.settings, ...c.settings };
      log(w, 'SETTINGS_CHANGED', 'CONTROL', 'Demonstration timers changed. Requests already sent keep their escalation settings.');
      return;
    }

    case 'TAKE_OVER_ESCALATION': {
      const e = escalationFor(w, c.requestId) ?? refuse('No escalation found.');
      if (e.status !== 'ACTIVE' && e.status !== 'EXHAUSTED') refuse('There is nothing to take over yet.');
      takeOver(w, e, logger(w));
      return;
    }

    case 'SEND_HANDOVER': {
      const inc = findIncident(w, c.incidentId), bad = atmistProblem(c.data, inc.category);
      // Still open after arrival, so the hospital that actually received the patient can have it.
      if (inc.status === 'CLOSED') refuse('This incident is closed.');
      if (bad) refuse(bad);
      const revision = w.handovers.filter((h) => h.incidentId === inc.id).length + 1;
      w.handovers.push({ id: `${inc.id}/H${revision}`, incidentId: inc.id, hospitalId: inc.destinationId, revision, data: structuredClone(c.data), sentAt: w.now, by: c.by, acknowledgedAt: null });
      log(w, 'HANDOVER_SENT', c.by, `Handover revision ${revision} sent to ${inc.destinationId}.`, inc.id, inc.destinationId);
      return;
    }

    case 'ACK_HANDOVER': {
      const h = w.handovers.find((x) => x.id === c.handoverId) ?? refuse('Handover not found.');
      if (h.acknowledgedAt !== null) refuse('This handover is already acknowledged.');
      if (w.handovers.some((x) => x.incidentId === h.incidentId && x.hospitalId === h.hospitalId && x.revision > h.revision)) refuse('A newer revision has arrived. Read that one.');
      h.acknowledgedAt = w.now;
      log(w, 'HANDOVER_ACK', 'HOSPITAL', `${h.hospitalId} has read handover revision ${h.revision}. This is not an acceptance of the patient.`, h.incidentId, h.hospitalId);
      return;
    }

    case 'DECLARE_SHIFT': {
      const h = findHospital(w, c.hospitalId), was = structuredClone(h);
      h.shifts[c.shift] = { declaredAt: w.now, source: 'Hospital desk (simulated)', notCovered: c.notCovered.filter((x) => x !== 'ED_STABILISE' && h.capabilities[x] === 'CONFIRMED') };
      log(w, 'READINESS_UPDATED', 'HOSPITAL', `${h.id} declared its services for ${SHIFTS[c.shift].split(',')[0].toLowerCase()} shift.`, null, h.id);
      flagUnsuitable(w, h, was);
      return;
    }

    case 'REPORT_CAPACITY': {
      const h = findHospital(w, c.hospitalId), unknown = c.level === 'UNKNOWN';
      // Patients already heading here are affected only if this report takes away space they were relying on.
      const affected = c.level !== 'FULL' ? [] : w.incidents.filter((i) => i.status === 'ACTIVE' && i.destinationId === h.id && !assess(w, i).find((a) => a.hospital.id === h.id)!.noSpace);
      const fullAt = unknown && outOfSpace(h) ? h.capacity.fullAt ?? h.capacity.reportedAt ?? w.now : undefined;
      h.capacity = { level: c.level, reportedAt: unknown ? null : w.now, source: 'Hospital desk (simulated)', ...(unknown ? { unknownAt: w.now } : {}), ...(fullAt !== undefined ? { fullAt } : {}) };
      log(w, 'READINESS_UPDATED', 'HOSPITAL', `${h.id} reported capacity: ${CAPACITY[c.level].toLowerCase()}. Capabilities are unchanged.`, null, h.id);
      if (c.level === 'FULL') {
        // An earlier yes was given before this report, so the hospital must confirm it again or withdraw.
        for (const r of w.requests) if (r.hospitalId === h.id) delete r.aboveCapacityAt;
        for (const i of affected) flagReview(w, i, 'NO_SPACE', h.id);
      } else if (!unknown) for (const i of w.incidents) if (i.review?.cause === 'NO_SPACE' && i.review.hospitalId === h.id) i.review = null;
      return;
    }

    case 'ADD_RESTRICTION': {
      const h = findHospital(w, c.hospitalId), was = structuredClone(h);
      if (c.capability === 'ED_STABILISE' || h.capabilities[c.capability] !== 'CONFIRMED') refuse('Choose a confirmed specialist service.');
      if (!RESTRICTION_REASONS.includes(c.reason)) refuse('Choose a reason from the list.');
      if (!(c.minutes >= 5 && c.minutes <= 1440)) refuse('A restriction can last from 5 minutes to 24 hours.');
      if (effectiveCapability(h, c.capability, w.now) === 'RESTRICTED') refuse('This service is already restricted.');
      h.restrictions.push({ id: `${h.id}/R${h.restrictions.length + 1}`, capability: c.capability, reason: c.reason, from: w.now, until: w.now + c.minutes * 60_000, endedAt: null });
      log(w, 'RESTRICTION', 'HOSPITAL', `${h.id} restricted ${CAPABILITY_LABEL[c.capability]} for ${c.minutes} min: ${c.reason.toLowerCase()}.`, null, h.id);
      flagUnsuitable(w, h, was);
      return;
    }

    case 'END_RESTRICTION': {
      const h = findHospital(w, c.hospitalId), r = h.restrictions.find((x) => x.id === c.restrictionId) ?? refuse('Restriction not found.');
      if (r.endedAt || r.until <= w.now) refuse('This restriction has already ended.');
      r.endedAt = w.now;
      log(w, 'RESTRICTION', 'HOSPITAL', `${h.id} ended its restriction on ${CAPABILITY_LABEL[r.capability]}.`, null, h.id);
      return;
    }

    case 'LOG_REPORT':
      log(w, 'REPORT_GENERATED', c.by, `${c.title} downloaded. ${c.reportId}.`, c.incidentId, c.hospitalId);
      return;
  }
}

const PERSON_DECIDES: Command['type'][] = ['CHOOSE_DESTINATION', 'KEEP_DESTINATION', 'ARRIVE'];

export function coordinate(world: World, command: Command): Result {
  const next = structuredClone(world);
  try {
    apply(next, command);
    // When a change leaves no possible recommendation, people must be told, whatever caused it.
    if (!PERSON_DECIDES.includes(command.type)) for (const i of next.incidents) {
      const was = world.incidents.find((x) => x.id === i.id);
      if (i.status === 'ACTIVE' && !i.review && was && recommend(next, i).kind === 'DECIDE' && recommend(world, was).kind !== 'DECIDE') flagUndecided(next, i);
    }
    return { world: next };
  } catch (e) {
    if (e instanceof Refused) return { world, error: e.message };
    throw e;
  }
}
