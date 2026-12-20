import { CAPABILITY_LABEL } from '../../data/seed';
import type { Hospital, HospitalRequest, Incident, World } from '../../types';
import { shiftAt } from '../passport/passport';
import { MODEL, assess, recommend } from './engine';

/**
 * "What would change this?" Every line is found by re-running the real recommendation
 * on a copy of the world with one thing changed. Nothing is guessed or written by hand.
 */
export interface Flip { event: string; hospitalId: string; extraEta: number; needsDecision: boolean }
export interface FlipReport { baseId: string; flips: Flip[]; noEffect: string[]; margin: string | null }

const answer = (w: World, inc: Incident, hospitalId: string, yes: boolean): World => {
  const r: HospitalRequest = {
    id: 'hypothetical', incidentId: inc.id, hospitalId, attempt: 999, state: yes ? 'ACCEPTED' : 'REJECTED', sentAt: w.now, respondBy: w.now,
    holdUntil: yes ? w.now + 1 : null, noUntil: yes ? null : w.now + 1, reason: yes ? null : 'OTHER', late: false, history: [],
  };
  return { ...w, requests: [...w.requests, r] };
};
const patch = (w: World, id: string, f: (h: Hospital) => Partial<Hospital>): World => ({ ...w, hospitals: w.hospitals.map((h) => (h.id === id ? { ...h, ...f(h) } : h)) });
const ready = (w: World, id: string) => patch(w, id, () => ({ readiness: { level: 'READY', reportedAt: w.now, source: 'hypothetical' } }));

export function whatWouldChange(w: World, inc: Incident): FlipReport {
  const base = recommend(w, inc), all = assess(w, inc), baseEta = all.find((a) => a.hospital.id === base.hospitalId)!.eta;
  const flips: Flip[] = [], noEffect: string[] = [];
  const tryIt = (event: string, world: World, i = inc) => {
    const rec = recommend(world, i), to = rec.hospitalId, needsDecision = rec.kind === 'DECIDE';
    if (to === base.hospitalId && needsDecision === (base.kind === 'DECIDE')) return false;
    flips.push({ event, hospitalId: to, extraEta: all.find((a) => a.hospital.id === to)!.eta - baseEta, needsDecision });
    return true;
  };
  const chosen = all.find((a) => a.hospital.id === base.hospitalId)!;
  const space = (id: string) => patch(w, id, () => ({ capacity: { level: 'SPACE', reportedAt: w.now, source: 'hypothetical' } }));
  if (base.kind === 'DECIDE') {
    for (const id of base.options) if (!tryIt(`${id} reports space`, space(id))) tryIt(`${id} reports it is ready`, ready(w, id));
    return { baseId: base.hospitalId, flips, noEffect, margin: null };
  }
  const full = patch(w, base.hospitalId, () => ({ capacity: { level: 'FULL', reportedAt: w.now, source: 'hypothetical' } }));
  tryIt(`${base.hospitalId} reports no space`, { ...full, requests: full.requests.map((r) => (r.hospitalId === base.hospitalId ? { ...r, aboveCapacityAt: undefined } : r)) });
  if (!chosen.saidNo) tryIt(`${base.hospitalId} ${chosen.saidYes ? 'withdraws' : 'says no'}`, answer(w, inc, base.hospitalId, false));
  if (inc.stability === 'UNSTABLE') return { baseId: base.hospitalId, flips, noEffect, margin: null };
  tryIt('The patient becomes unstable', w, { ...inc, stability: 'UNSTABLE' });

  // Once a suitable destination is confirmed, the coordinator releases any later yes. So a rival cannot flip it.
  const confirmed = all.find((a) => a.request?.state === 'RESERVATION_CONFIRMED' && a.eligibility.eligible && !a.noSpace && !a.notReady);
  for (const a of all) {
    const id = a.hospital.id, e = a.eligibility;
    if (id === base.hospitalId) continue;
    if (confirmed) { if (e.eligible) noEffect.push(`${id} says yes now. ${confirmed.hospital.id} is already confirmed`); continue; }
    if (e.eligible && a.noSpace) {
      const what = a.saidYes ? `${id} reports space` : `${id} reports space and says yes`;
      if (!tryIt(what, a.saidYes ? space(id) : answer(space(id), inc, id, true))) noEffect.push(what);
    } else if (e.eligible) {
      const isReady = a.hospital.readiness.level === 'READY' && !a.readiness.stale;
      const done = a.saidYes
        ? tryIt(`${id} reports it is ready`, ready(w, id))
        : tryIt(`${id} says yes`, answer(w, inc, id, true)) || (!isReady && tryIt(`${id} reports it is ready and says yes`, answer(ready(w, id), inc, id, true)));
      if (!done) noEffect.push(a.saidYes ? `${id} reports it is ready` : `${id} says yes${isReady ? '' : ', even if it also reports ready'}`);
    } else if (!e.missing.length && !e.overLimit && !a.noSpace) {
      const gaps = [...e.unconfirmed, ...e.restricted];
      const fixed = patch(w, id, (h) => ({
        capabilities: { ...h.capabilities, ...Object.fromEntries(gaps.map((c) => [c, 'CONFIRMED'])) }, restrictions: [],
        shifts: { ...h.shifts, [shiftAt(w.now)]: { declaredAt: w.now, source: 'hypothetical', notCovered: [] } },
      }));
      const what = `${id} confirms ${gaps.map((c) => CAPABILITY_LABEL[c]).join(' and ')}, and says yes`;
      if (!tryIt(what, answer(fixed, inc, id, true))) noEffect.push(what);
    }
  }

  const rival = all.find((a) => a.saidYes && a.eligibility.eligible && !a.saidNo && a !== chosen);
  let margin: string | null = null;
  if (chosen.saidYes && rival && rival.expected >= chosen.expected) {
    // Solve eta + (1 - readiness) x factor x redirect = rival's expected time.
    const floor = 1 - (rival.expected - chosen.eta) / (MODEL.acceptDoubtFactor * MODEL.redirectMin);
    margin = `${base.hospitalId} leads ${rival.hospital.id} by ${(rival.expected - chosen.expected).toFixed(1)} min. ` + (floor <= 0
      ? `It would still lead even with a readiness estimate of 0%.`
      : `It keeps the lead until its readiness estimate drops from ${Math.round(chosen.readiness.score * 100)}% to about ${Math.round(floor * 100)}%.`);
  }
  return { baseId: base.hospitalId, flips, noEffect, margin };
}
