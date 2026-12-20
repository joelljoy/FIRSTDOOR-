import { describe, expect, it } from 'vitest';
import { AMBULANCES, CATEGORY_RULES, SIM_START, ZONES, emptyWorld } from '../data/seed';
import type { Category, Command, Reason, World } from '../types';
import { committedLoad, confirmedRequest, coordinate } from './coordination/coordinator';
import { checkInvariants } from './coordination/invariants';
import { MODEL, assess, latestRequest, readinessOf, recommend } from './matching/engine';
import { SCENARIOS, outcomeOf, runAll, runStep, startRun } from './simulator/scenarios';

const run = (w: World, ...cs: Command[]): World => cs.reduce((x, c) => {
  const r = coordinate(x, c);
  if (r.error) throw new Error(r.error);
  return r.world;
}, w);
const create = (n = 0, extra: Partial<Extract<Command, { type: 'CREATE_INCIDENT' }>> = {}): Command => ({
  type: 'CREATE_INCIDENT', ambulanceId: AMBULANCES[n], category: 'CARDIAC', required: CATEGORY_RULES.CARDIAC.required, stability: 'STABLE', ageBand: '50 to 69', zone: 'Central zone', by: 'CREW', ...extra,
});
const I = 'INC-1001';
const ask = (h: string, incidentId = I): Command => ({ type: 'SEND_REQUEST', incidentId, hospitalId: h, by: 'CREW' });
const yes = (h: string, inc = I, expectedLoad = 0): Command => ({ type: 'ACCEPT', requestId: `${inc}/${h}/1`, expectedLoad });
const no = (h: string, reason: Reason = 'NO_ICU_BED'): Command => ({ type: 'REJECT', requestId: `${I}/${h}/1`, reason });
const withdraw = (h: string, confirmed = true): Command => ({ type: 'WITHDRAW', requestId: `${I}/${h}/1`, reason: 'NO_ICU_BED', confirmed });
const go = (h: string, incidentId = I): Command => ({ type: 'CHOOSE_DESTINATION', incidentId, hospitalId: h, by: 'CREW' });
const at = (sec: number): Command => ({ type: 'ADVANCE_TO', time: SIM_START + sec * 1000 });
const state = (w: World, h: string, inc = I) => latestRequest(w, inc, h)?.state;
const dest = (w: World, n = 0) => w.incidents[n].destinationId;
const allPass = (w: World) => expect(checkInvariants(w).filter((i) => !i.pass)).toEqual([]);

describe('matching', () => {
  it('never recommends a hospital missing a capability, however near', () => {
    const w = run(emptyWorld(), create());
    const nearest = [...assess(w, w.incidents[0])].sort((a, b) => a.eta - b.eta)[0];
    expect(nearest.hospital.id).toBe('SIM-07');
    expect(nearest.eligibility.eligible).toBe(false);
    expect(dest(w)).toBe('SIM-01');
  });
  it('treats unconfirmed capability as not eligible', () => {
    const w = run(emptyWorld(), create(0, { zone: 'East zone' }));
    const q = assess(w, w.incidents[0]).find((a) => a.hospital.id === 'SIM-08')!;
    expect(q.eligibility).toMatchObject({ eligible: false, unconfirmed: ['CATH_LAB', 'CARDIOLOGY'] });
  });
  it('caps unknown and stale readiness at 50%', () => {
    const w = emptyWorld();
    for (const id of ['SIM-05', 'SIM-08']) expect(readinessOf(w.hospitals.find((h) => h.id === id)!, w.now).score).toBeLessThanOrEqual(MODEL.unknownCap);
  });
  it('does not let a not-ready report drift upward', () => {
    const w = run(emptyWorld(), { type: 'UPDATE_READINESS', hospitalId: 'SIM-01', level: 'NOT_READY' });
    const h = w.hospitals[0];
    expect(readinessOf(h, w.now + 10 * 3_600_000).score).toBe(0.1);
  });
  it('sends an unstable patient to the nearest stabilising department', () => {
    const w = run(emptyWorld(), create(0, { stability: 'UNSTABLE' }));
    expect(dest(w)).toBe('SIM-07');
    expect(recommend(w, w.incidents[0]).kind).toBe('STABILISE');
  });
  it('falls back to stabilisation when every suitable hospital says no', () => {
    const w = run(emptyWorld(), create(), ask('SIM-01'), ask('SIM-03'), ask('SIM-05'), no('SIM-01'), no('SIM-03'), no('SIM-05'));
    expect(recommend(w, w.incidents[0])).toMatchObject({ kind: 'STABILISE', hospitalId: 'SIM-07' });
    expect(dest(w)).toBe('SIM-01');
    allPass(w);
  });
});

describe('coordinator', () => {
  it('sets a destination before anyone is asked', () => {
    const w = run(emptyWorld(), create());
    expect(w.requests).toHaveLength(0);
    expect(dest(w)).toBeTruthy();
  });
  it('keeps existing incidents when a new one is created', () => {
    const w = run(emptyWorld(), create(0), ask('SIM-01'), create(1));
    expect(w.incidents.map((i) => i.status)).toEqual(['ACTIVE', 'ACTIVE']);
    expect(state(w, 'SIM-01')).toBe('REQUEST_SENT');
    expect(coordinate(w, create(1)).error).toMatch(/already has an active incident/);
  });
  it('acknowledgement and receipt are not acceptance', () => {
    const w = run(emptyWorld(), create(), ask('SIM-01'), at(5), { type: 'ACKNOWLEDGE', requestId: `${I}/SIM-01/1` });
    expect(state(w, 'SIM-01')).toBe('ACKNOWLEDGED');
    expect(recommend(w, w.incidents[0]).kind).toBe('FALLBACK');
  });
  it('times out without accepting, and the ambulance keeps moving', () => {
    const w = run(emptyWorld(), create(), ask('SIM-01'), at(120));
    expect(state(w, 'SIM-01')).toBe('TIMEOUT');
    expect(w.incidents[0].position).not.toEqual(ZONES['Central zone']);
    expect(dest(w)).toBe('SIM-01');
    allPass(w);
  });
  it('accepts a late yes when nobody is confirmed, and marks it late', () => {
    const w = run(emptyWorld(), create(), ask('SIM-01'), at(120), yes('SIM-01'));
    expect(latestRequest(w, I, 'SIM-01')).toMatchObject({ state: 'ACCEPTED', late: true });
  });
  it('a late yes never overwrites a confirmed destination', () => {
    const w = run(emptyWorld(), create(), ask('SIM-03'), ask('SIM-01'), at(120), yes('SIM-03'), go('SIM-03'), yes('SIM-01'));
    expect(dest(w)).toBe('SIM-03');
    expect(confirmedRequest(w, I)?.hospitalId).toBe('SIM-03');
    expect(state(w, 'SIM-01')).toBe('RESERVATION_RELEASED');
    allPass(w);
  });
  it('confirming one hospital releases the others', () => {
    const w = run(emptyWorld(), create(), ask('SIM-01'), ask('SIM-03'), ask('SIM-05'), yes('SIM-01'), yes('SIM-03'), go('SIM-01'));
    expect([state(w, 'SIM-01'), state(w, 'SIM-03'), state(w, 'SIM-05')]).toEqual(['RESERVATION_CONFIRMED', 'RESERVATION_RELEASED', 'RESERVATION_RELEASED']);
    expect(coordinate(w, yes('SIM-05')).error).toMatch(/closed/);
  });
  it('a yes from the hospital the crew already chose confirms it', () => {
    const w = run(emptyWorld(), create(), ask('SIM-03'), go('SIM-03'), yes('SIM-03'));
    expect(state(w, 'SIM-03')).toBe('RESERVATION_CONFIRMED');
  });
  it('a no holds until it expires or the hospital changes it', () => {
    const w = run(emptyWorld(), create(0, { zone: 'East zone' }), ask('SIM-01'), no('SIM-01'));
    expect(coordinate(w, ask('SIM-01')).error).toMatch(/said no/);
    expect(state(run(w, at(3700), ask('SIM-01')), 'SIM-01')).toBe('REQUEST_SENT');
    expect(state(run(w, yes('SIM-01')), 'SIM-01')).toBe('ACCEPTED');
  });
  it('withdrawal needs confirmation, keeps the destination and asks a backup', () => {
    const w = run(emptyWorld(), create(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'));
    expect(coordinate(w, withdraw('SIM-01', false)).error).toMatch(/explicit confirmation/);
    const x = run(w, withdraw('SIM-01'));
    expect(dest(x)).toBe('SIM-01');
    expect(x.incidents[0].review?.cause).toBe('WITHDRAWN');
    expect(recommend(x, x.incidents[0])).toMatchObject({ hospitalId: 'SIM-03', differsFromDestination: true });
    expect(state(x, 'SIM-03')).toBe('REQUEST_SENT');
    allPass(x);
  });
  it('deterioration suggests but does not change the destination', () => {
    const w = run(emptyWorld(), create(), { type: 'DETERIORATE', incidentId: I, by: 'CREW' });
    expect(dest(w)).toBe('SIM-01');
    expect(recommend(w, w.incidents[0]).hospitalId).toBe('SIM-07');
  });
  it('two ambulances: the second yes is refused until the hospital has seen the first patient', () => {
    const w = run(emptyWorld(), create(0), create(1), ask('SIM-01'), ask('SIM-01', 'INC-1002'), yes('SIM-01'));
    expect(coordinate(w, yes('SIM-01', 'INC-1002', 0)).error).toMatch(/now expecting 1 other patient/);
    const x = run(w, yes('SIM-01', 'INC-1002', 1), go('SIM-01'), go('SIM-01', 'INC-1002'));
    expect(committedLoad(x, 'SIM-01')).toBe(2);
    allPass(x);
  });
  it('arrival works from every request state and with no request', () => {
    const base = run(emptyWorld(), create(), ask('SIM-01'));
    const worlds = [run(emptyWorld(), create()), base, run(base, at(5)), run(base, { type: 'ACKNOWLEDGE', requestId: `${I}/SIM-01/1` }), run(base, at(120)), run(base, no('SIM-01')),
      run(base, yes('SIM-01')), run(base, yes('SIM-01'), go('SIM-01')), run(base, yes('SIM-01'), withdraw('SIM-01')), run(base, ask('SIM-03'), yes('SIM-03'), go('SIM-03'))];
    for (const w of worlds) {
      const x = run(w, { type: 'ARRIVE', incidentId: I, hospitalId: 'SIM-01', by: 'CREW' });
      expect(state(x, 'SIM-01')).toBe('PATIENT_ARRIVED');
      allPass(x);
    }
  });
  it('no commitment is held for ever', () => {
    const offer = run(emptyWorld(), create(), ask('SIM-01'), yes('SIM-01'), at(400));
    expect(state(offer, 'SIM-01')).toBe('RESERVATION_RELEASED');
    const held = run(emptyWorld(), create(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), at(7200));
    expect(state(held, 'SIM-01')).toBe('RESERVATION_RELEASED');
    expect(dest(held)).toBe('SIM-01');
    allPass(held);
  });
  it('gives the same result in one clock jump or many small ones', () => {
    const start = run(emptyWorld(), create(), ask('SIM-01'), ask('SIM-03'), yes('SIM-01'));
    const big = run(start, at(400));
    let small = start;
    for (let t = 1; t <= 400; t++) small = run(small, at(t));
    expect(small.events).toEqual(big.events);
  });
});

describe('scenarios', () => {
  for (const s of SCENARIOS) it(`${s.id}: reaches the expected outcome with every safety property intact`, () => {
    const r = runAll(s);
    expect(r.errors).toEqual([]);
    expect(r.broken).toEqual([]);
    expect(outcomeOf(r.world)).toEqual(s.expected);
  });
  it('B: the first yes is nearer, and the recommendation changes when the better yes arrives', () => {
    const s = SCENARIOS[1];
    let r = startRun(s);
    for (let i = 0; i < 3; i++) r = runStep(s, r);
    const first = recommend(r.world, r.world.incidents[0]);
    expect(first).toMatchObject({ kind: 'ACCEPTED', hospitalId: 'SIM-05', couldBeBetter: ['SIM-03'] });
    for (let i = 0; i < 2; i++) r = runStep(s, r);
    const second = recommend(r.world, r.world.incidents[0]);
    expect(second.hospitalId).toBe('SIM-03');
    const a = assess(r.world, r.world.incidents[0]);
    expect(a.find((x) => x.hospital.id === 'SIM-05')!.eta).toBeLessThan(a.find((x) => x.hospital.id === 'SIM-03')!.eta);
  });
});

describe('random event orders', () => {
  it('keeps every safety property over 400 random runs of two or three ambulances', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const pick = <T,>(a: T[]) => a[rnd(a.length)];
    let accepted = 0;
    for (let k = 0; k < 400; k++) {
      let w = run(emptyWorld(), create(0, { zone: pick(Object.keys(ZONES)) }));
      for (let n = 0; n < 40; n++) {
        const inc = pick(w.incidents), h = pick(w.hospitals).id, r = w.requests.length ? pick(w.requests) : null;
        const by = pick(['CREW', 'CONTROL'] as const), cat = pick(Object.keys(CATEGORY_RULES) as Category[]);
        const options: Command[] = [
          create(rnd(3), { category: cat, required: CATEGORY_RULES[cat].required, zone: pick(Object.keys(ZONES)) }), ask(h, inc.id), ask(h, inc.id),
          { type: 'CHOOSE_DESTINATION', incidentId: inc.id, hospitalId: h, by }, { type: 'KEEP_DESTINATION', incidentId: inc.id, by },
          { type: 'ADVANCE_TO', time: w.now + rnd(240) * 1000 }, { type: 'SET_CHANNEL', hospitalId: h, online: rnd(2) === 0 },
          ...(r ? ([{ type: 'ACKNOWLEDGE', requestId: r.id }, { type: 'ACCEPT', requestId: r.id, expectedLoad: rnd(2) }, { type: 'ACCEPT', requestId: r.id, expectedLoad: 0 },
            { type: 'REJECT', requestId: r.id, reason: 'OTHER' }, { type: 'WITHDRAW', requestId: r.id, reason: 'OTHER', confirmed: true }] as Command[]) : []),
          ...(rnd(6) === 0 ? ([{ type: 'ARRIVE', incidentId: inc.id, hospitalId: h, by }, { type: 'DETERIORATE', incidentId: inc.id, by }] as Command[]) : []),
        ];
        const c = pick(options), before = w, res = coordinate(w, c);
        w = res.world;
        if (c.type === 'ACCEPT' && !res.error) accepted++;
        const bad = checkInvariants(w).filter((i) => !i.pass);
        if (bad.length) throw new Error(`run ${k} step ${n} ${JSON.stringify(c)} broke ${bad.map((b) => b.id)}`);
        // Only a person can change a destination.
        if (!['CHOOSE_DESTINATION', 'ARRIVE'].includes(c.type)) for (const i of before.incidents) expect(w.incidents.find((x) => x.id === i.id)!.destinationId).toBe(i.destinationId);
      }
    }
    expect(accepted).toBeGreaterThan(300);
  }, 120_000);
});
