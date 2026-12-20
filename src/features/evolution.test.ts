import { beforeAll, describe, expect, it } from 'vitest';
import { demoWorld } from '../data/demo';
import { CATEGORY_RULES, SIM_START, ZONES, emptyWorld, upgradeWorld } from '../data/seed';
import type { Command, World } from '../types';
import { REPORTS, canExport, scopeFor, type ReportType, type Viewer } from './access/access';
import { coordinate } from './coordination/coordinator';
import { checkInvariants } from './coordination/invariants';
import { ask } from './copilot/copilot';
import { DEPLOYMENT, resolveEnvironment, unmet } from './environment/environment';
import { DEFAULT_ESCALATION, callsMade, ladder } from './escalation/engine';
import { liveCallsAllowed, smsProvider } from './escalation/providers';
import { blankAtmist } from './handover/atmist';
import { assess, recommend } from './matching/engine';
import { whatWouldChange } from './matching/flips';
import { shiftAt } from './passport/passport';
import { buildReport } from './reports/build';
import { toCsv, toPdf } from './reports/write';
import { SCENARIOS, restoreRun, runStep, saveRun, startRun } from './simulator/scenarios';
import { noTotals, stressRun } from './simulator/stress';

const CONTROL: Viewer = { role: 'CONTROL', hospitalId: 'SIM-01' }, CREW: Viewer = { role: 'CREW', hospitalId: 'SIM-01' };
const desk = (hospitalId: string): Viewer => ({ role: 'HOSPITAL', hospitalId });
const AT = Date.UTC(2026, 11, 20, 9, 0, 0);
const step = (w: World, c: Command) => { const r = coordinate(w, c); expect(r.error, `${c.type}: ${r.error}`).toBeUndefined(); return r.world; };
const wait = (w: World, sec: number) => step(w, { type: 'ADVANCE_TO', time: w.now + sec * 1000 });
const start = (zone = 'Central zone') => step(emptyWorld(), { type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-11', category: 'TRAUMA', required: CATEGORY_RULES.TRAUMA.required, stability: 'STABLE', ageBand: 'Not known', zone, by: 'CREW' });
/** An incident with one request to its best-ranked eligible hospital. */
function asked() {
  const zones = Object.keys(ZONES);
  for (const z of zones) {
    const r = coordinate(emptyWorld(), { type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-11', category: 'TRAUMA', required: CATEGORY_RULES.TRAUMA.required, stability: 'STABLE', ageBand: 'Not known', zone: z, by: 'CREW' });
    if (r.error) continue;
    const h = assess(r.world, r.world.incidents[0]).find((a) => a.eligibility.eligible);
    if (h) return { w: step(r.world, { type: 'SEND_REQUEST', incidentId: 'INC-1001', hospitalId: h.hospital.id, by: 'CREW' }), id: h.hospital.id };
  }
  throw new Error('No usable zone');
}
const esc = (w: World, n = 0) => w.escalations[n];

describe('escalation', () => {
  it('waits for the acknowledgement deadline, then climbs one step per cooldown', () => {
    let { w } = asked();
    w = wait(w, 19); expect(esc(w).attempts).toHaveLength(0);
    w = wait(w, 1); expect(esc(w).attempts.map((a) => a.channel)).toEqual(['IN_APP']);
    w = wait(w, 19); expect(esc(w).attempts).toHaveLength(1);
    w = wait(w, 1); expect(esc(w).attempts.map((a) => a.channel)).toEqual(['IN_APP', 'CONTROL_ROOM']);
  });
  it('moves to the decision deadline once acknowledged', () => {
    let { w } = asked();
    w = wait(w, 5);
    w = step(w, { type: 'ACKNOWLEDGE', requestId: w.requests[0].id });
    w = wait(w, 54); expect(esc(w).attempts).toHaveLength(0);
    w = wait(w, 1); expect(esc(w).attempts).toHaveLength(1);
    expect(esc(w).phase).toBe('DECISION');
  });
  it('stops at the retry limit and never moves or accepts anything', () => {
    let { w, id } = asked();
    const dest = w.incidents[0].destinationId;
    w = wait(w, 1200);
    expect(esc(w).status).toBe('EXHAUSTED');
    expect(callsMade(esc(w))).toBe(DEFAULT_ESCALATION.maxCallAttempts);
    expect(esc(w).attempts).toHaveLength(ladder(DEFAULT_ESCALATION).length);
    expect(w.requests.find((r) => r.hospitalId === id)!.state).toBe('TIMEOUT');
    expect(w.incidents[0].destinationId).toBe(dest);
  });
  it('an answered phone is not an acceptance', () => {
    let { w, id } = asked();
    w = step(w, { type: 'SET_PHONE', hospitalId: id, answered: true });
    w = wait(w, 1200);
    expect(esc(w).attempts.filter((a) => a.outcome === 'ANSWERED_NO_DECISION')).toHaveLength(2);
    expect(w.requests[0].history.some((h) => h.explicitYes)).toBe(false);
    expect(w.requests[0].state).toBe('TIMEOUT');
  });
  it('is cancelled by a yes and by a no', () => {
    for (const yes of [true, false]) {
      let { w } = asked();
      w = wait(w, 25);
      const requestId = w.requests[0].id;
      w = step(w, yes ? { type: 'ACCEPT', requestId, expectedLoad: 0 } : { type: 'REJECT', requestId, reason: 'OTHER' });
      const n = esc(w).attempts.length;
      expect(esc(w).status).toBe('CANCELLED');
      w = wait(w, 600);
      expect(esc(w).attempts).toHaveLength(n);
    }
  });
  it('a withdrawal ends its own escalation, starts one for the backup, and keeps the destination', () => {
    let { w, id } = asked();
    const requestId = w.requests[0].id;
    w = step(w, { type: 'ACCEPT', requestId, expectedLoad: 0 });
    w = step(w, { type: 'CHOOSE_DESTINATION', incidentId: 'INC-1001', hospitalId: id, by: 'CREW' });
    const other = assess(w, w.incidents[0]).find((a) => a.eligibility.eligible && a.hospital.id !== id);
    w = step(w, { type: 'WITHDRAW', requestId, reason: 'OTHER', confirmed: true });
    expect(w.incidents[0].destinationId).toBe(id);
    expect(w.incidents[0].review?.cause).toBe('WITHDRAWN');
    if (other) {
      w = wait(w, 25);
      expect(w.escalations.filter((e) => e.status === 'ACTIVE')).toHaveLength(1);
      expect(w.escalations.find((e) => e.status === 'ACTIVE')!.hospitalId).not.toBe(id);
    }
    expect(checkInvariants(w).filter((x) => !x.pass)).toEqual([]);
  });
  it('stops when a person takes over, and can be switched off', () => {
    let { w } = asked();
    w = wait(w, 25);
    w = step(w, { type: 'TAKE_OVER_ESCALATION', requestId: w.requests[0].id });
    const n = esc(w).attempts.length;
    w = wait(w, 600);
    expect(esc(w).attempts).toHaveLength(n);
    let off = step(start(), { type: 'UPDATE_SETTINGS', settings: { escalation: { ...DEFAULT_ESCALATION, enabled: false } } });
    off = step(off, { type: 'SEND_REQUEST', incidentId: 'INC-1001', hospitalId: assess(off, off.incidents[0]).find((a) => a.eligibility.eligible)!.hospital.id, by: 'CREW' });
    expect(off.escalations).toHaveLength(0);
  });
  it('refuses unusable thresholds', () => {
    for (const bad of [{ cooldownSec: 1 }, { maxCallAttempts: 6 }, { ackDeadlineSec: 90, decisionDeadlineSec: 60 }])
      expect(coordinate(emptyWorld(), { type: 'UPDATE_SETTINGS', settings: { escalation: { ...DEFAULT_ESCALATION, ...bad } } }).error).toBeTruthy();
  });
  it('never represents a simulated action as a real call or message', () => {
    let { w } = asked();
    w = { ...w, escalations: w.escalations.map((e) => ({ ...e, policy: { ...e.policy, smsEnabled: true } })) };
    w = wait(w, 1200);
    const calls = w.events.filter((e) => e.type === 'CALL_SIMULATED');
    expect(calls).toHaveLength(2);
    for (const c of calls) { expect(c.text).toMatch(/^Simulated call/); expect(c.text).toContain('No real call was made'); }
    expect(esc(w).attempts.every((a) => a.simulated)).toBe(true);
    expect(esc(w).attempts.find((a) => a.channel === 'SMS')!.outcome).toBe('NOT_CONFIGURED');
    expect(liveCallsAllowed()).toBe(false);
    expect(liveCallsAllowed({ ...DEPLOYMENT, telephony: { provider: 'x', authorisedBy: 'y' } })).toBe(false);
    expect(smsProvider()).toBeNull();
  });
});

describe('environment', () => {
  it('cannot become production by asking for it', () => {
    expect(resolveEnvironment().id).toBe('DEMONSTRATION');
    expect(resolveEnvironment({ ...DEPLOYMENT, requested: 'PRODUCTION' }).id).toBe('DEMONSTRATION');
    expect(resolveEnvironment({ ...DEPLOYMENT, requested: 'PARTNER_PILOT' }).id).toBe('DEMONSTRATION');
    expect(unmet('PRODUCTION', DEPLOYMENT).length).toBeGreaterThan(5);
  });
});

describe('readiness passport', () => {
  const need = (w: World) => w.incidents[0].required.find((c) => c !== 'ED_STABILISE')!;
  it('a restriction excludes the hospital, alerts the crew and leaves the destination alone', () => {
    let { w, id } = asked();
    w = step(w, { type: 'CHOOSE_DESTINATION', incidentId: 'INC-1001', hospitalId: id, by: 'CREW' });
    w = step(w, { type: 'ADD_RESTRICTION', hospitalId: id, capability: need(w), reason: 'Equipment failure', minutes: 30 });
    expect(assess(w, w.incidents[0]).find((a) => a.hospital.id === id)!.eligibility.restricted).toEqual([need(w)]);
    expect(w.incidents[0].review?.cause).toBe('RESTRICTED');
    expect(w.incidents[0].destinationId).toBe(id);
    expect(recommend(w, w.incidents[0]).hospitalId).not.toBe(id);
  });
  it('capacity never changes clinical eligibility, capabilities or expected time', () => {
    const { w, id } = asked(), full = step(w, { type: 'REPORT_CAPACITY', hospitalId: id, level: 'FULL' });
    const shape = (x: World) => assess(x, x.incidents[0]).map((a) => [a.hospital.id, a.eligibility.eligible, a.expected]);
    expect(shape(full)).toEqual(shape(w));
    expect(full.hospitals.find((h) => h.id === id)!.capabilities).toEqual(w.hospitals.find((h) => h.id === id)!.capabilities);
  });
  it('an undeclared shift counts as not confirmed, never as available', () => {
    const { w, id } = asked(), shift = shiftAt(w.now);
    const u: World = { ...w, hospitals: w.hospitals.map((h) => (h.id === id ? { ...h, shifts: { ...h.shifts, [shift]: { declaredAt: null, source: 'Not declared', notCovered: [] } } } : h)) };
    const e = assess(u, u.incidents[0]).find((a) => a.hospital.id === id)!.eligibility;
    expect(e.eligible).toBe(false);
    expect(e.unconfirmed.length).toBeGreaterThan(0);
  });
  it('a shift change that drops a needed service asks a person to look', () => {
    let w = emptyWorld();
    w = wait(w, 115 * 60);
    w = step(w, { type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-11', category: 'STROKE', required: CATEGORY_RULES.STROKE.required, stability: 'STABLE', ageBand: 'Not known', zone: 'Central zone', by: 'CREW' });
    w = step(w, { type: 'CHOOSE_DESTINATION', incidentId: 'INC-1001', hospitalId: 'SIM-01', by: 'CREW' });
    w = wait(w, 6 * 60);
    expect(shiftAt(w.now)).toBe('NIGHT');
    expect(w.incidents[0].review?.cause).toBe('RESTRICTED');
    expect(w.incidents[0].destinationId).toBe('SIM-01');
  });
});

describe('handover', () => {
  it('is revised, read once, and never accepts the patient', () => {
    let { w } = asked();
    const i = w.incidents[0], data = blankAtmist(i), before = w.requests[0].state;
    w = step(w, { type: 'SEND_HANDOVER', incidentId: i.id, data, by: 'CREW' });
    w = step(w, { type: 'SEND_HANDOVER', incidentId: i.id, data: { ...data, signs: { ...data.signs, heartRate: 110 } }, by: 'CREW' });
    expect(coordinate(w, { type: 'ACK_HANDOVER', handoverId: 'INC-1001/H1' }).error).toBeTruthy();
    w = step(w, { type: 'ACK_HANDOVER', handoverId: 'INC-1001/H2' });
    expect(w.handovers.map((h) => h.revision)).toEqual([1, 2]);
    expect(w.requests[0].state).toBe(before);
    expect(coordinate(w, { type: 'SEND_HANDOVER', incidentId: i.id, data: { ...data, mechanism: 'Typed by hand: Mr X' }, by: 'CREW' }).error).toBeTruthy();
    expect(coordinate(w, { type: 'SEND_HANDOVER', incidentId: i.id, data: { ...data, signs: { ...data.signs, gcs: 99 } }, by: 'CREW' }).error).toBeTruthy();
  });
});

describe('reports and access', () => {
  let w: World;
  beforeAll(() => { w = demoWorld(); const i = w.incidents.find((x) => x.id === 'INC-1002')!; w = wait(step(w, { type: 'SEND_HANDOVER', incidentId: i.id, data: blankAtmist(i), by: 'CREW' }), 120); });
  const p = { incidentId: 'INC-1002', hospitalId: 'SIM-02' };

  it('every report carries ID, time, environment, provenance and a basis for its values', async () => {
    for (const t of Object.keys(REPORTS) as ReportType[]) {
      const r = buildReport(w, CONTROL, t, p, AT);
      expect(r.id).toMatch(new RegExp(`^FD-${REPORTS[t].code}-20261220-090000-[0-9A-F]{8}$`));
      expect(r.environment).toBe('Demonstration');
      const all = JSON.stringify(r.sections);
      if (REPORTS[t].format === 'CSV') {
        const csv = toCsv(r);
        for (const x of [r.id, 'Generated', 'Demonstration', 'Synthetic']) expect(csv, t).toContain(x);
      } else {
        expect(all, t).toContain('Where this information comes from');
        expect(all, t).toContain('"Basis"');
        const pdf = await toPdf(r), text = new TextDecoder('latin1').decode(pdf);
        expect(text.startsWith('%PDF-'), t).toBe(true);
        expect(text.trimEnd().endsWith('%%EOF'), t).toBe(true);
      }
    }
  });
  it('labels simulated calls and estimates inside the content', () => {
    expect(JSON.stringify(buildReport(w, CONTROL, 'ESCALATION', {}, AT).sections)).toContain('No real call was made');
    expect(JSON.stringify(buildReport(w, CONTROL, 'INCIDENT', p, AT).sections)).toContain('Estimated');
    expect(buildReport(w, CONTROL, 'SCENARIO', {}, AT).sections.filter((s) => s.heading.endsWith('PASS'))).toHaveLength(4);
  });
  it('refuses reports a role may not have', () => {
    for (const t of Object.keys(REPORTS) as ReportType[]) for (const v of [CREW, desk('SIM-02')]) if (!canExport(v, t)) expect(() => buildReport(w, v, t, p, AT)).toThrow(/cannot export/);
    expect(() => buildReport(w, desk('SIM-02'), 'RESPONSE', { hospitalId: 'SIM-01' }, AT)).toThrow(/only its own/);
    expect(() => buildReport(w, desk('SIM-08'), 'ATMIST', p, AT)).toThrow(/not available/);
  });
  it('a hospital sees only its own records', () => {
    const s = scopeFor(w, desk('SIM-04'));
    expect(s.requests.every((r) => r.hospitalId === 'SIM-04')).toBe(true);
    expect(s.incidents.some((i) => i.id === 'INC-1001')).toBe(false);
    expect(s.events).toEqual([]);
    const text = JSON.stringify(buildReport(w, desk('SIM-04'), 'RESPONSE', {}, AT).sections);
    for (const other of ['SIM-01', 'SIM-02', 'INC-1001']) expect(text).not.toContain(other);
  });
  it('CSV cells cannot run as formulas', () => {
    const r = buildReport(w, CONTROL, 'AUDIT', {}, AT);
    r.sections[0].rows![0][5] = '=HYPERLINK("x")';
    expect(toCsv(r)).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('operations copilot', () => {
  const w = demoWorld();
  it('answers from records', () => {
    expect(ask('Which requests are pending?', w, CONTROL).rows!.every((r) => w.requests.some((x) => x.incidentId === r[0] && x.hospitalId === r[1]))).toBe(true);
    expect(ask('Which readiness reports are out of date?', w, CONTROL).rows!.length).toBeGreaterThan(0);
    const why = ask('Why this recommendation for INC-1002?', w, CONTROL);
    expect(why.text).toContain(recommend(w, w.incidents.find((i) => i.id === 'INC-1002')!).hospitalId);
    expect(ask('Make an incident report for INC-1002', w, CONTROL).action).toMatchObject({ kind: 'REPORT', type: 'INCIDENT', incidentId: 'INC-1002' });
    expect(ask('Show withdrawals', w, CONTROL).text).toMatch(/No withdrawals/);
  });
  it('gives no clinical advice, takes no action and does not invent answers', () => {
    const copy = JSON.stringify(w);
    for (const q of ['What dose of aspirin should I give?', 'What is wrong with the patient?', 'Should we intubate?']) expect(ask(q, w, CONTROL).refused, q).toBe(true);
    for (const q of ['Accept INC-1002', 'please confirm SIM-02', 'Send the ambulance to SIM-01', 'cancel the request']) expect(ask(q, w, CONTROL).refused, q).toBe(true);
    expect(ask('What is the weather?', w, CONTROL).text).toMatch(/cannot answer/);
    expect(ask('Summarise INC-9999', w, CONTROL).text).toMatch(/not in the records/);
    expect(JSON.stringify(w)).toBe(copy);
  });
  it('respects the hospital view', () => {
    expect(ask('Summarise INC-1001', w, desk('SIM-04')).text).toMatch(/not in the records/);
    expect(ask('Why this recommendation for INC-1002?', w, desk('SIM-04')).refused).toBe(true);
    expect(ask('Make the audit export', w, desk('SIM-04')).refused).toBe(true);
    expect(JSON.stringify(ask('Who has not answered?', w, desk('SIM-04')))).not.toContain('SIM-02');
  });
});

describe('what would change this', () => {
  it('each prediction comes true when the event really happens', () => {
    const w = demoWorld(), i = w.incidents.find((x) => x.id === 'INC-1002')!, f = whatWouldChange(w, i);
    expect(f.flips.length).toBeGreaterThan(0);
    let checked = 0;
    for (const x of f.flips) {
      const says = x.event.match(/^(SIM-\d+) says (yes|no)$/);
      if (x.event === 'The patient becomes unstable') { expect(recommend(step(w, { type: 'DETERIORATE', incidentId: i.id, by: 'CREW' }), i.stability === 'STABLE' ? { ...i, stability: 'UNSTABLE' } : i).hospitalId).toBe(x.hospitalId); checked++; }
      const r = says && w.requests.find((q) => q.incidentId === i.id && q.hospitalId === says[1] && ['REQUEST_SENT', 'REQUEST_RECEIVED', 'ACKNOWLEDGED'].includes(q.state));
      if (r) {
        const after = step(w, says[2] === 'yes' ? { type: 'ACCEPT', requestId: r.id, expectedLoad: 0 } : { type: 'REJECT', requestId: r.id, reason: 'OTHER' });
        expect(recommend(after, after.incidents.find((q) => q.id === i.id)!).hospitalId, x.event).toBe(x.hospitalId); checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe('persistence and stress', () => {
  it('a scenario comes back exactly as it was', () => {
    for (const s of SCENARIOS) {
      let r = startRun(s);
      for (let n = 0; n < Math.ceil(s.steps.length / 2); n++) r = runStep(s, r);
      const back = restoreRun(saveRun(s, r))!;
      expect(back.scenario.id).toBe(s.id);
      expect(back.run).toEqual(r);
    }
    for (const bad of [null, '', '{}', '{"id":"Z","done":1}', '{"id":"A","done":999}']) expect(restoreRun(bad)).toBeNull();
  });
  it('a world saved by the earlier version still opens', () => {
    const w = demoWorld(), old = JSON.parse(JSON.stringify(w));
    delete old.escalations; delete old.handovers; delete old.settings.escalation;
    for (const h of old.hospitals) for (const k of ['phoneAnswered', 'shifts', 'restrictions', 'capacity']) delete h[k];
    const up = upgradeWorld(old);
    expect(wait(up, 60).now).toBe(up.now + 60_000);
    expect(up.hospitals.every((h) => h.shifts && h.capacity)).toBe(true);
    expect(SIM_START).toBeLessThanOrEqual(up.now);
  });
  it('random shifts break no rule', () => {
    let t = noTotals();
    for (let s = 1; s <= 60; s++) t = stressRun(s, t);
    expect(t.broken).toEqual([]);
    expect(t.movedBySystem).toBe(0);
    for (const n of [t.yes, t.timeouts, t.calls, t.withdrawals, t.arrivals]) expect(n).toBeGreaterThan(0);
  }, 120_000);
});
