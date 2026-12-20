import { describe, expect, it } from 'vitest';
import { CATEGORY_RULES, emptyWorld, upgradeWorld } from '../data/seed';
import type { CapacityLevel, Command, HospitalRequest, ReadinessLevel, World } from '../types';
import { coordinate } from './coordination/coordinator';
import { checkInvariants } from './coordination/invariants';
import { ask as copilot } from './copilot/copilot';
import { assess, capacityOf, objections, recTitle, recommend, standingOf, type StabilisationRule } from './matching/engine';
import { whatWouldChange } from './matching/flips';
import { buildReport } from './reports/build';

const I = 'INC-1001';
const run = (w: World, ...cs: Command[]) => cs.reduce((x, c) => { const r = coordinate(x, c); if (r.error) throw new Error(r.error); return r.world; }, w);
const refused = (w: World, c: Command) => { const r = coordinate(w, c); expect(r.error, c.type).toBeTruthy(); expect(r.world).toEqual(w); return r.error!; };
const make = (stability: 'STABLE' | 'UNSTABLE' = 'STABLE'): Command => ({ type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-11', category: 'CARDIAC', required: CATEGORY_RULES.CARDIAC.required, stability, ageBand: 'Not known', zone: 'Central zone', by: 'CREW' });
const cap = (hospitalId: string, level: CapacityLevel): Command => ({ type: 'REPORT_CAPACITY', hospitalId, level });
const ask = (hospitalId: string): Command => ({ type: 'SEND_REQUEST', incidentId: I, hospitalId, by: 'CREW' });
const yes = (h: string, aboveCapacity?: boolean): Command => ({ type: 'ACCEPT', requestId: `${I}/${h}/1`, expectedLoad: 0, aboveCapacity });
const go = (hospitalId: string, override?: boolean, by: 'CREW' | 'CONTROL' = 'CREW'): Command => ({ type: 'CHOOSE_DESTINATION', incidentId: I, hospitalId, by, override });
const keep = (override?: boolean): Command => ({ type: 'KEEP_DESTINATION', incidentId: I, by: 'CREW', override });
const inc = (w: World) => w.incidents[0];
const rec = (w: World) => recommend(w, inc(w));
const of = (w: World, id: string) => assess(w, inc(w)).find((a) => a.hospital.id === id)!;
const last = (w: World) => w.events.at(-1)!.text;
const safe = (w: World) => expect(checkInvariants(w).filter((x) => !x.pass)).toEqual([]);

describe('capability, readiness, capacity and acceptance are separate', () => {
  /** Every combination of the four, for one hospital, against the rule written out independently of the engine. */
  it('holds for all 84 combinations', () => {
    let n = 0;
    for (const capability of ['CONFIRMED', 'UNCONFIRMED', undefined] as const)
      for (const readiness of ['READY', 'NOT_READY'] as ReadinessLevel[])
        for (const level of ['SPACE', 'TIGHT', 'FULL', 'UNKNOWN'] as CapacityLevel[])
          for (const answer of ['NONE', 'YES', 'YES_ABOVE', 'NO'] as const) {
            if (capability !== 'CONFIRMED' && answer === 'YES_ABOVE' && level !== 'FULL') continue;
            let w = run(emptyWorld(), make());
            w = structuredClone(w);
            const h = w.hospitals.find((x) => x.id === 'SIM-03')!;
            if (capability) h.capabilities.CATH_LAB = capability; else delete h.capabilities.CATH_LAB;
            h.readiness = { level: readiness, reportedAt: w.now, source: 'test' };
            h.capacity = { level, reportedAt: level === 'UNKNOWN' ? null : w.now, source: 'test' };
            if (answer !== 'NONE') w.requests.push({
              id: 't', incidentId: I, hospitalId: 'SIM-03', attempt: 1, state: answer === 'NO' ? 'REJECTED' : 'ACCEPTED', sentAt: w.now, respondBy: w.now, holdUntil: answer === 'NO' ? null : w.now + 1e6,
              noUntil: answer === 'NO' ? w.now + 1e6 : null, reason: null, late: false, history: [], ...(answer === 'YES_ABOVE' ? { aboveCapacityAt: w.now } : {}),
            } as HospitalRequest);
            const label = `${capability} ${readiness} ${level} ${answer}`, r = rec(w), a = of(w, 'SIM-03'), status = standingOf(a).status;
            const expected = capability !== 'CONFIRMED' ? 'EXCLUDED' : level === 'FULL' && answer !== 'YES_ABOVE' ? 'NO_SPACE' : answer === 'NO' ? 'SAID_NO' : 'RETAINED';
            expect(status, label).toBe(expected);
            expect(standingOf(a).reasons.length, label).toBeGreaterThan(0);
            expect(a.eligibility.eligible, label).toBe(capability === 'CONFIRMED');
            if (expected !== 'RETAINED') expect(r.hospitalId, label).not.toBe('SIM-03');
            if (expected === 'RETAINED' && answer.startsWith('YES')) expect(r, label).toMatchObject({ kind: 'ACCEPTED', hospitalId: 'SIM-03' });
            expect(objections(w, inc(w), 'SIM-03').length === 0, label).toBe(expected === 'RETAINED');
            n++;
          }
    expect(n).toBe(84);
  });
  it('unknown and out-of-date capacity is shown as unknown, and an old "no space" still counts', () => {
    const w = emptyWorld(), h = (id: string) => w.hospitals.find((x) => x.id === id)!;
    expect(capacityOf(h('SIM-05'), w.now)).toMatchObject({ label: 'Capacity unknown', noSpace: false });
    expect(capacityOf(h('SIM-08'), w.now)).toMatchObject({ stale: true, noSpace: false });
    expect(capacityOf(h('SIM-08'), w.now).label).toMatch(/^Capacity unknown/);
    expect(capacityOf(h('SIM-06'), w.now + 24 * 3_600_000).noSpace).toBe(true);
  });
});

describe('a hospital reporting no space', () => {
  it('is not the first destination, the fallback or a backup', () => {
    const w = run(emptyWorld(), cap('SIM-01', 'FULL'), make());
    expect(inc(w).destinationId).not.toBe('SIM-01');
    expect(rec(w)).toMatchObject({ kind: 'FALLBACK', hospitalId: 'SIM-03' });
    expect(standingOf(of(w, 'SIM-01'))).toMatchObject({ status: 'NO_SPACE', reasons: ['Reports no space (just now)'] });
    safe(w);
  });
  it('cannot accept without an explicit confirmation, which is recorded', () => {
    const w = run(emptyWorld(), cap('SIM-01', 'FULL'), make(), ask('SIM-01'));
    expect(refused(w, yes('SIM-01'))).toMatch(/reports no space/);
    const x = run(w, yes('SIM-01', true));
    expect(x.events.some((e) => e.type === 'CAPACITY_EXCEPTION')).toBe(true);
    expect(rec(x)).toMatchObject({ kind: 'ACCEPTED', hospitalId: 'SIM-01' });
    expect(rec(x).explanation).toContain('explicitly confirmed it will take this patient');
    safe(x);
  });
  it('loses its recommendation if it fills up after saying yes, until it confirms or withdraws', () => {
    let w = run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'));
    w = run(w, cap('SIM-01', 'FULL'));
    expect(inc(w)).toMatchObject({ destinationId: 'SIM-01', review: { cause: 'NO_SPACE' } });
    expect(w.requests[0].state).toBe('RESERVATION_CONFIRMED');
    expect(rec(w).hospitalId).toBe('SIM-03');
    safe(w);
    const held = run(w, { type: 'CONFIRM_ABOVE_CAPACITY', requestId: `${I}/SIM-01/1` });
    expect(inc(held).review).toBeNull();
    expect(rec(held).hospitalId).toBe('SIM-01');
    // A second "no space" report needs a second confirmation.
    const again = run(held, cap('SIM-01', 'FULL'));
    expect(rec(again).hospitalId).toBe('SIM-03');
    expect(inc(again).review?.cause).toBe('NO_SPACE');
    expect(rec(run(w, cap('SIM-01', 'SPACE')))).toMatchObject({ hospitalId: 'SIM-01' });
    expect(inc(run(w, cap('SIM-01', 'SPACE'))).review).toBeNull();
  });
  it('keeps a later yes when the confirmed hospital has filled up, and drops it when that hospital is still suitable', () => {
    const base = run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), ask('SIM-03'));
    expect(run(base, yes('SIM-03')).requests.at(-1)!.state).toBe('RESERVATION_RELEASED');
    const w = run(base, cap('SIM-01', 'FULL'), yes('SIM-03'));
    expect(w.requests.at(-1)!.state).toBe('ACCEPTED');
    expect(inc(w).destinationId).toBe('SIM-01');
    expect(rec(w)).toMatchObject({ kind: 'ACCEPTED', hospitalId: 'SIM-03' });
    const x = run(w, go('SIM-03'));
    expect(x.requests.map((r) => r.state)).toEqual(['RESERVATION_RELEASED', 'RESERVATION_CONFIRMED']);
    safe(w); safe(x);
  });
  it('predictions do not call an unsuitable hospital confirmed', () => {
    const w = run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), cap('SIM-01', 'FULL')), f = whatWouldChange(w, inc(w));
    expect(JSON.stringify(f)).not.toContain('already confirmed');
    expect(f.flips).toContainEqual(expect.objectContaining({ event: 'SIM-01 reports space', hospitalId: 'SIM-01' }));
    expect(rec(w).explanation).toContain('No suitable hospital has said yes');
  });
  it('a later space report does not invent an acceptance', () => {
    const w = run(emptyWorld(), make(), ask('SIM-01'), cap('SIM-01', 'FULL'), cap('SIM-01', 'SPACE'));
    expect(of(w, 'SIM-01').saidYes).toBe(false);
    expect(w.requests[0].state).toBe('REQUEST_SENT');
  });
  it('refuses to confirm above capacity when there is no yes, or no shortage', () => {
    const w = run(emptyWorld(), make(), ask('SIM-01'));
    refused(w, { type: 'CONFIRM_ABOVE_CAPACITY', requestId: `${I}/SIM-01/1` });
    refused(run(w, yes('SIM-01')), { type: 'CONFIRM_ABOVE_CAPACITY', requestId: `${I}/SIM-01/1` });
  });
  it('arrival is still always possible', () => {
    const w = run(emptyWorld(), make(), cap('SIM-01', 'FULL'), { type: 'ARRIVE', incidentId: I, hospitalId: 'SIM-01', by: 'CREW' });
    expect(inc(w).status).toBe('ARRIVED');
  });
});

describe('exceptions need explicit confirmation', () => {
  it('no override of the clinical gate, capacity or a no is silent', () => {
    const base = run(emptyWorld(), make());
    const cases: [World, string, RegExp][] = [
      [base, 'SIM-07', /Does not have/], [base, 'SIM-08', /Not confirmed this shift/],
      [run(base, { type: 'ADD_RESTRICTION', hospitalId: 'SIM-03', capability: 'CATH_LAB', reason: 'Equipment failure', minutes: 30 }), 'SIM-03', /Temporarily restricted: Cath lab/],
      [run(base, cap('SIM-03', 'FULL')), 'SIM-03', /Reports no space/],
      [run(base, ask('SIM-03'), { type: 'REJECT', requestId: `${I}/SIM-03/1`, reason: 'OTHER' }), 'SIM-03', /Said no/],
    ];
    for (const [w, h, why] of cases) for (const by of ['CREW', 'CONTROL'] as const) {
      expect(refused(w, go(h, undefined, by))).toMatch(why);
      const x = run(w, go(h, true, by));
      expect(inc(x).destinationId).toBe(h);
      expect(last(x)).toMatch(/Override by/);
      expect(last(x)).toMatch(why);
      safe(x);
    }
  });
  it('keeping a destination that reports no space also needs confirmation', () => {
    const w = run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), cap('SIM-01', 'FULL'));
    refused(w, keep());
    refused(w, go('SIM-01'));
    const x = run(w, keep(true));
    expect(last(x)).toMatch(/Kept SIM-01 after review. Override by crew. Reports no space/);
    // Keeping it does not turn it into a recommendation.
    expect(rec(x).hospitalId).toBe('SIM-03');
  });
  it('a suitable hospital needs no extra step', () => expect(coordinate(run(emptyWorld(), make()), go('SIM-03')).error).toBeUndefined());
});

describe('stabilisation when the nearest department reports no space', () => {
  const full = () => run(emptyWorld(), cap('SIM-07', 'FULL'), make('UNSTABLE'));
  it('makes no recommendation without an approved rule, and still has a destination', () => {
    const w = full(), r = rec(w);
    expect(r).toMatchObject({ kind: 'DECIDE', hospitalId: inc(w).destinationId });
    expect(r.options[0]).toBe('SIM-07');
    const u = rec(run(w, cap('SIM-01', 'UNKNOWN')));
    expect(u.options).toEqual(['SIM-07', 'SIM-01']);
    expect(u.explanation).toMatch(/SIM-01 is the nearest that does not report no space, \d+ min away\. Capacity: unknown\./);
    expect(of(w, r.options[1]).noSpace).toBe(false);
    expect(r.explanation).toContain('No clinician-approved rule covers this');
    expect(inc(w).review?.cause).toBe('NO_SPACE');
    expect(recTitle(r)).toBe('A person must decide');
    safe(w);
    refused(w, go('SIM-07'));
    expect(inc(run(w, go('SIM-07', true))).destinationId).toBe('SIM-07');
    expect(coordinate(w, go(r.options[1])).error).toBeUndefined();
  });
  it('deterioration does the same and never moves the ambulance', () => {
    const w = run(emptyWorld(), cap('SIM-07', 'FULL'), make(), { type: 'DETERIORATE', incidentId: I, by: 'CREW' });
    expect(rec(w).kind).toBe('DECIDE');
    expect(inc(w)).toMatchObject({ destinationId: 'SIM-01', review: { cause: 'DETERIORATED' } });
    expect(last(w)).toMatch(/needs a person to decide/);
    safe(w);
  });
  it('follows an approved rule either way, and names it', () => {
    const rule = (useNearestWhenFull: boolean): StabilisationRule => ({ approvedBy: 'Test clinician', reference: 'T1', useNearestWhenFull }), w = full();
    const a = recommend(w, inc(w), rule(true)), b = recommend(w, inc(w), rule(false));
    expect(a).toMatchObject({ kind: 'STABILISE', hospitalId: 'SIM-07' });
    expect(b.kind).toBe('STABILISE');
    expect(b.hospitalId).not.toBe('SIM-07');
    for (const r of [a, b]) expect(r.explanation).toContain('Rule T1, approved by Test clinician');
  });
  it('every stabilising department full: a person decides, and the ambulance keeps its destination', () => {
    const w = run(emptyWorld(), ...emptyWorld().hospitals.map((h) => cap(h.id, 'FULL')), make());
    expect(rec(w).kind).toBe('DECIDE');
    expect(inc(w).destinationId).toBeTruthy();
    safe(w);
  });
});

describe('other features agree with the capacity rule', () => {
  it('predictions, copilot and report', () => {
    const w = run(emptyWorld(), make()), f = whatWouldChange(w, inc(w)).flips.find((x) => x.event === 'SIM-01 reports no space')!;
    expect(f.hospitalId).toBe(rec(run(w, cap('SIM-01', 'FULL'))).hospitalId);
    const d = run(emptyWorld(), cap('SIM-07', 'FULL'), make('UNSTABLE'));
    expect(copilot(`Why this recommendation for ${I}?`, d, { role: 'CONTROL', hospitalId: 'SIM-01' }).text).toMatch(/^A person must decide\./);
    const text = JSON.stringify(buildReport(d, { role: 'CONTROL', hospitalId: 'SIM-01' }, 'INCIDENT', { incidentId: I }, 0).sections);
    expect(text).toContain('Why each hospital is kept or excluded');
    expect(text).toContain('A person must decide');
  });
  it('a saved world from the last version opens', () => {
    const w = upgradeWorld(JSON.parse(JSON.stringify(run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01')))));
    safe(w);
  });
});
