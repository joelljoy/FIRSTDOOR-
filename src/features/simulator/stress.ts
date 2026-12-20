import { AMBULANCES, CATEGORY_RULES, ZONES, emptyWorld } from '../../data/seed';
import type { Capability, Category, Command, World } from '../../types';
import { checkInvariants } from '../coordination/invariants';
import { coordinate } from '../coordination/coordinator';
import { blankAtmist } from '../handover/atmist';
import { RESTRICTION_REASONS } from '../passport/passport';

/** "Try to break it": random actions against the real coordinator. The same seed always gives the same run. */
export interface StressTotals { runs: number; actions: number; refused: number; yes: number; timeouts: number; calls: number; withdrawals: number; arrivals: number; checks: number; movedBySystem: number; broken: string[] }
export const noTotals = (): StressTotals => ({ runs: 0, actions: 0, refused: 0, yes: 0, timeouts: 0, calls: 0, withdrawals: 0, arrivals: 0, checks: 0, movedBySystem: 0, broken: [] });

const random = (seed: number) => {
  let s = (Math.imul(seed, 2654435761) >>> 0) || 1;
  return (n: number) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; };
};

export function stressRun(seed: number, t: StressTotals, steps = 40): StressTotals {
  const rnd = random(seed), pick = <T,>(a: readonly T[]) => a[rnd(a.length)];
  const create = (): Command => {
    const category = pick(Object.keys(CATEGORY_RULES) as Category[]);
    return { type: 'CREATE_INCIDENT', ambulanceId: AMBULANCES[rnd(3)], category, required: CATEGORY_RULES[category].required, stability: rnd(4) ? 'STABLE' : 'UNSTABLE', ageBand: 'Not known', zone: pick(Object.keys(ZONES)), by: 'CREW' };
  };
  let w: World = coordinate(emptyWorld(), create()).world;
  const out = { ...t, runs: t.runs + 1, broken: [...t.broken] };
  for (let n = 0; n < steps; n++) {
    const i = pick(w.incidents), h = pick(w.hospitals), by = pick(['CREW', 'CONTROL'] as const);
    const r = w.requests.length ? pick(w.requests) : null;
    const ask: Command = { type: 'SEND_REQUEST', incidentId: i.id, hospitalId: h.id, by };
    const options: Command[] = [
      create(), ask, ask, ask, { type: 'ADVANCE_TO', time: w.now + rnd(150) * 1000 }, { type: 'ADVANCE_TO', time: w.now + rnd(60) * 1000 },
      { type: 'CHOOSE_DESTINATION', incidentId: i.id, hospitalId: h.id, by, override: rnd(2) === 0 }, { type: 'KEEP_DESTINATION', incidentId: i.id, by, override: rnd(2) === 0 },
      { type: 'REPORT_CAPACITY', hospitalId: h.id, level: pick(['SPACE', 'TIGHT', 'FULL', 'UNKNOWN'] as const) },
      { type: 'SET_CHANNEL', hospitalId: h.id, online: rnd(2) === 0 }, { type: 'SET_PHONE', hospitalId: h.id, answered: rnd(2) === 0 },
      { type: 'SEND_HANDOVER', incidentId: i.id, data: blankAtmist(i), by },
      { type: 'ADD_RESTRICTION', hospitalId: h.id, capability: pick(Object.keys(h.capabilities) as Capability[]), reason: pick(RESTRICTION_REASONS), minutes: 30 },
    ];
    if (r) options.push(
      { type: 'ACKNOWLEDGE', requestId: r.id }, { type: 'ACCEPT', requestId: r.id, expectedLoad: rnd(2), aboveCapacity: rnd(2) === 0 }, { type: 'CONFIRM_ABOVE_CAPACITY', requestId: r.id }, { type: 'ACCEPT', requestId: r.id, expectedLoad: 0 },
      { type: 'REJECT', requestId: r.id, reason: 'OTHER' }, { type: 'WITHDRAW', requestId: r.id, reason: 'OTHER', confirmed: true }, { type: 'TAKE_OVER_ESCALATION', requestId: r.id });
    if (!rnd(6)) options.push({ type: 'ARRIVE', incidentId: i.id, hospitalId: h.id, by }, { type: 'DETERIORATE', incidentId: i.id, by });
    const c = pick(options), before = w, res = coordinate(w, c);
    w = res.world;
    out.actions++;
    if (res.error) out.refused++;
    else if (c.type === 'ACCEPT') out.yes++;
    else if (c.type === 'WITHDRAW') out.withdrawals++;
    else if (c.type === 'ARRIVE') out.arrivals++;
    const results = checkInvariants(w);
    out.checks += results.length;
    for (const x of results) if (!x.pass) out.broken.push(`Seed ${seed}, action ${n + 1} (${c.type}): ${x.label}`);
    if (c.type !== 'CHOOSE_DESTINATION' && c.type !== 'ARRIVE' && before.incidents.some((x) => w.incidents.find((y) => y.id === x.id)!.destinationId !== x.destinationId)) {
      out.movedBySystem++;
      out.broken.push(`Seed ${seed}, action ${n + 1} (${c.type}): destination changed without a person`);
    }
  }
  out.timeouts += w.events.filter((e) => e.type === 'TIMEOUT').length;
  out.calls += w.events.filter((e) => e.type === 'CALL_SIMULATED').length;
  return out;
}
