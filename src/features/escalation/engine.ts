import type { Actor, Escalation, EscalationPolicy, EventType, HospitalRequest, RequestState, World } from '../../types';
import { simulatedVoice, smsProvider } from './providers';

/**
 * Escalation engine. Chases a hospital that has not answered.
 * It can raise alerts and record simulated calls. It has no way to accept a request or move an ambulance.
 */
export const DEFAULT_ESCALATION: EscalationPolicy = {
  enabled: true, ackDeadlineSec: 20, decisionDeadlineSec: 60, cooldownSec: 20, maxCallAttempts: 2, smsEnabled: false,
};

type Log = (type: EventType, actor: Actor, text: string, incidentId: string, hospitalId: string) => void;
type Step = 'IN_APP' | 'CONTROL_ROOM' | 'SMS' | 'VOICE';

export const ladder = (p: EscalationPolicy): Step[] =>
  ['IN_APP', 'CONTROL_ROOM', ...(p.smsEnabled ? ['SMS' as const] : []), ...Array<Step>(p.maxCallAttempts).fill('VOICE')];

export const isRunning = (e: Escalation) => e.status === 'WAITING' || e.status === 'ACTIVE';
export const escalationFor = (w: World, requestId: string) => w.escalations.find((e) => e.requestId === requestId);
export const callsMade = (e: Escalation) => e.attempts.filter((a) => a.channel === 'VOICE').length;

export function openEscalation(w: World, r: HospitalRequest) {
  const p = w.settings.escalation;
  if (!p.enabled) return;
  w.escalations.push({
    requestId: r.id, incidentId: r.incidentId, hospitalId: r.hospitalId, status: 'WAITING', phase: 'ACKNOWLEDGEMENT',
    nextAt: r.sentAt + p.ackDeadlineSec * 1000, attempts: [], policy: { ...p }, closedAt: null, closeReason: null, handledAt: null,
  });
}

function close(w: World, e: Escalation, status: 'CANCELLED' | 'EXHAUSTED', reason: string, log: Log) {
  e.status = status; e.nextAt = null; e.closedAt = w.now; e.closeReason = reason;
  if (e.attempts.length) log('ESCALATION_CLOSED', 'SYSTEM', `${status === 'CANCELLED' ? 'Escalation cancelled' : 'Escalation stopped'}: ${reason}.`, e.incidentId, e.hospitalId);
}

export function cancelEscalation(w: World, requestId: string, reason: string, log: Log) {
  const e = escalationFor(w, requestId);
  if (e && (isRunning(e) || e.status === 'HANDLED')) close(w, e, 'CANCELLED', reason, log);
}

const ANSWERS: Partial<Record<RequestState, string>> = {
  ACCEPTED: 'hospital said yes', REJECTED: 'hospital said no', RESERVATION_RELEASED: 'request no longer needed',
  RESERVATION_CONFIRMED: 'destination confirmed', CAPACITY_CHANGED: 'hospital withdrew', PATIENT_ARRIVED: 'patient arrived',
};

/** Called after every request state change. */
export function onRequestState(w: World, r: HospitalRequest, log: Log) {
  const e = escalationFor(w, r.id);
  if (!e) return;
  if (r.state === 'ACKNOWLEDGED' && isRunning(e)) {
    // Seen, but not decided: wait for the decision deadline before chasing again.
    e.phase = 'DECISION';
    e.nextAt = Math.max(r.sentAt + e.policy.decisionDeadlineSec * 1000, w.now + e.policy.cooldownSec * 1000);
    return;
  }
  const why = ANSWERS[r.state];
  if (why) cancelEscalation(w, r.id, why, log);
}

/** Runs the next step when its time has come. */
export function escalate(w: World, e: Escalation, log: Log) {
  const steps = ladder(e.policy), step = steps[e.attempts.length];
  const missing = e.phase === 'DECISION' ? 'seen, but no decision' : 'not acknowledged';
  if (!step) return close(w, e, 'EXHAUSTED', `retry limit reached. ${e.hospitalId} has still not decided. The ambulance keeps its destination and a person should phone`, log);
  e.status = 'ACTIVE';
  const add = (outcome: Escalation['attempts'][number]['outcome'], text: string, type: EventType = 'ESCALATION') => {
    e.attempts.push({ n: e.attempts.length + 1, channel: step, at: w.now, outcome, simulated: true, text });
    log(type, 'SYSTEM', text, e.incidentId, e.hospitalId);
  };
  if (step === 'IN_APP') add('RAISED', `In-app alert raised at ${e.hospitalId}: ${missing}.`);
  else if (step === 'CONTROL_ROOM') add('RAISED', `Control Room notified: ${e.hospitalId} ${missing}.`);
  else if (step === 'SMS') {
    const sms = smsProvider();
    add('NOT_CONFIGURED', sms ? `SMS to ${e.hospitalId} not sent: sending is not supported in this build.` : `SMS to ${e.hospitalId} skipped: no provider is configured. Nothing was sent.`);
  } else {
    const n = callsMade(e) + 1, answered = simulatedVoice.place(w.hospitals.find((h) => h.id === e.hospitalId)!) === 'ANSWERED';
    add(answered ? 'ANSWERED_NO_DECISION' : 'NO_ANSWER', `Simulated call ${n} of ${e.policy.maxCallAttempts} to ${e.hospitalId}: ${answered ? 'answered. This is not an acceptance' : 'not answered'}. No real call was made.`, 'CALL_SIMULATED');
  }
  e.nextAt = w.now + e.policy.cooldownSec * 1000;
}

/** Control Room takes over. Automatic steps stop; the request itself stays unanswered. */
export function takeOver(w: World, e: Escalation, log: Log) {
  e.status = 'HANDLED'; e.nextAt = null; e.handledAt = w.now;
  log('ESCALATION_ACK', 'CONTROL', `Control Room is handling ${e.hospitalId}. Automatic steps stopped. The hospital still has not decided.`, e.incidentId, e.hospitalId);
}

/** One line for the screens. Null when nothing has been chased yet. */
export function escalationLine(e: Escalation | undefined): string | null {
  if (!e || !e.attempts.length) return null;
  const n = callsMade(e), calls = n ? `${n} simulated call${n > 1 ? 's' : ''}` : 'reminder raised';
  return e.status === 'HANDLED' ? 'Control Room is handling it' : e.status === 'EXHAUSTED' ? `${calls}, retry limit reached` : e.status === 'ACTIVE' ? calls : null;
}
