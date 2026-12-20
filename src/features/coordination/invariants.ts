import type { World } from '../../types';
import { isRunning, ladder } from '../escalation/engine';
import { effectiveCapability } from '../passport/passport';
import { HELD, LIVE, assess, recommend } from '../matching/engine';
import { coordinate } from './coordinator';

export interface InvariantResult { id: string; label: string; pass: boolean }

/** Safety properties that must hold after every command. */
export function checkInvariants(w: World): InvariantResult[] {
  const active = w.incidents.filter((i) => i.status === 'ACTIVE');
  const finished = w.incidents.filter((i) => i.status !== 'ACTIVE');
  const requestsOf = (id: string) => w.requests.filter((r) => r.incidentId === id);
  const bare = { ...w, events: [], handovers: [] }; // These do not affect arrival, so skip copying them.
  const known = new Set(w.hospitals.map((h) => h.id));
  return [
    { id: 'DEST', label: 'Every active ambulance has a destination', pass: active.every((i) => known.has(i.destinationId)) },
    { id: 'ONE', label: 'At most one confirmed destination per incident',
      pass: w.incidents.every((i) => requestsOf(i.id).filter((r) => r.state === 'RESERVATION_CONFIRMED').length <= 1) },
    { id: 'MATCH', label: 'A confirmed hospital is where the ambulance is heading',
      pass: w.incidents.every((i) => requestsOf(i.id).every((r) => r.state !== 'RESERVATION_CONFIRMED' || r.hospitalId === i.destinationId)) },
    { id: 'YES', label: 'No acceptance without an explicit YES',
      pass: w.requests.every((r) => r.history.every((h, n) => !HELD.includes(h.state) || r.history.slice(0, n + 1).some((x) => x.explicitYes && x.by === 'HOSPITAL'))) },
    { id: 'GATE', label: 'No hospital lacking a capability is recommended for definitive care',
      pass: active.every((i) => {
        const rec = recommend(w, i);
        const h = w.hospitals.find((x) => x.id === rec.hospitalId);
        if (rec.kind === 'DECIDE') return rec.hospitalId === i.destinationId && rec.options.length > 0;
        return rec.kind === 'STABILISE' ? h?.capabilities.ED_STABILISE === 'CONFIRMED' : !!h && i.required.every((c) => effectiveCapability(h, c, w.now) === 'CONFIRMED');
      }) },
    { id: 'SPACE', label: 'No hospital reporting no space is recommended, unless it confirmed this patient',
      pass: active.every((i) => { const rec = recommend(w, i); return rec.kind === 'DECIDE' || !assess(w, i).find((a) => a.hospital.id === rec.hospitalId)!.noSpace; }) },
    { id: 'EXPIRY', label: 'Every commitment has an expiry', pass: w.requests.every((r) => !HELD.includes(r.state) || (r.holdUntil !== null && r.holdUntil >= w.now)) },
    { id: 'CLEAN', label: 'Nothing is left open after arrival', pass: finished.every((i) => requestsOf(i.id).every((r) => !LIVE.includes(r.state)) && w.escalations.every((e) => e.incidentId !== i.id || !isRunning(e))) },
    { id: 'ARRIVE', label: 'Arrival is possible at any hospital, in any state',
      pass: active.every((i) => w.hospitals.every((h) => !coordinate(bare, { type: 'ARRIVE', incidentId: i.id, hospitalId: h.id, by: 'CREW' }).error)) },
    { id: 'LIMIT', label: 'Escalation stays within its retry limit, and stops once a hospital decides',
      pass: w.escalations.every((e) => e.attempts.length <= ladder(e.policy).length && (!isRunning(e) || ['REQUEST_SENT', 'REQUEST_RECEIVED', 'ACKNOWLEDGED', 'TIMEOUT'].includes(w.requests.find((r) => r.id === e.requestId)!.state))) },
    { id: 'NOCALL', label: 'No simulated call is recorded as a real one',
      pass: w.escalations.every((e) => e.attempts.every((a) => a.simulated === true && (a.channel !== 'VOICE' || a.text.includes('No real call was made')))) },
  ];
}
