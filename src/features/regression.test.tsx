import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATEGORY_RULES, emptyWorld } from '../data/seed';
import { App } from '../App';
import { StoreProvider } from '../hooks/store';
import { ActiveIncidents } from '../pages/ActiveIncidents';
import { AmbulanceConsole } from '../pages/AmbulanceConsole';
import { HospitalDesk } from '../pages/HospitalDesk';
import { Overview } from '../pages/Overview';
import { Registry } from '../pages/Registry';
import type { CapacityLevel, Category, Command, ReadinessLevel, Role, World } from '../types';
import { committedLoad, coordinate } from './coordination/coordinator';
import { checkInvariants } from './coordination/invariants';
import { ask as copilot } from './copilot/copilot';
import { blankAtmist } from './handover/atmist';
import { confirmedNow, latestRequest, readinessOf, recommend } from './matching/engine';
import { buildReport } from './reports/build';

/** Pre-submission audit. Each test fails on the code as it was before the fix with the same number. */
const I = 'INC-1001', CONTROL = { role: 'CONTROL' as const, hospitalId: '' };
const run = (w: World, ...cs: Command[]) => cs.reduce((x, c) => { const r = coordinate(x, c); if (r.error) throw new Error(`${c.type}: ${r.error}`); return r.world; }, w);
const make = (stability: 'STABLE' | 'UNSTABLE' = 'STABLE', category: Category = 'CARDIAC', zone = 'Central zone', ambulanceId = 'SIM-AMB-11'): Command => ({ type: 'CREATE_INCIDENT', ambulanceId, category, required: CATEGORY_RULES[category].required, stability, ageBand: 'Not known', zone, by: 'CREW' });
const cap = (hospitalId: string, level: CapacityLevel): Command => ({ type: 'REPORT_CAPACITY', hospitalId, level });
const ready = (hospitalId: string, level: ReadinessLevel): Command => ({ type: 'UPDATE_READINESS', hospitalId, level });
const ask = (hospitalId: string, incidentId = I): Command => ({ type: 'SEND_REQUEST', incidentId, hospitalId, by: 'CREW' });
const yes = (h: string, extra: { aboveCapacity?: boolean } = {}): Command => ({ type: 'ACCEPT', requestId: `${I}/${h}/1`, expectedLoad: 0, ...extra });
const no = (h: string): Command => ({ type: 'REJECT', requestId: `${I}/${h}/1`, reason: 'NO_ICU_BED' });
const withdraw = (h: string): Command => ({ type: 'WITHDRAW', requestId: `${I}/${h}/1`, reason: 'OVERWHELMED', confirmed: true });
const go = (hospitalId: string, override?: boolean): Command => ({ type: 'CHOOSE_DESTINATION', incidentId: I, hospitalId, by: 'CREW', override });
const keep = (override?: boolean): Command => ({ type: 'KEEP_DESTINATION', incidentId: I, by: 'CREW', override });
const arrive = (hospitalId: string): Command => ({ type: 'ARRIVE', incidentId: I, hospitalId, by: 'CREW' });
const handover = (w: World): Command => ({ type: 'SEND_HANDOVER', incidentId: I, data: blankAtmist(w.incidents[0]), by: 'CREW' });
const restrict = (hospitalId: string): Command => ({ type: 'ADD_RESTRICTION', hospitalId, capability: 'CATH_LAB', reason: 'Equipment failure', minutes: 60 });
const worse: Command = { type: 'DETERIORATE', incidentId: I, by: 'CREW' };
const wait = (w: World, sec: number) => run(w, { type: 'ADVANCE_TO', time: w.now + sec * 1000 });
const inc = (w: World) => w.incidents[0];
const rec = (w: World) => recommend(w, inc(w));
const state = (w: World, h: string) => latestRequest(w, I, h)?.state;
const safe = (w: World) => expect(checkInvariants(w).filter((x) => !x.pass)).toEqual([]);

/** Renders a real screen for one role, from a saved world. */
function screen(w: World, role: Role, page: React.ReactNode, desk = 'SIM-01'): string {
  const store = (v: Record<string, string>) => ({ getItem: (k: string) => v[k] ?? null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('localStorage', store({ 'firstdoor.demo.v1': JSON.stringify({ world: w, clock: { simAt: w.now, realAt: Date.now(), speed: 1, running: false } }) }));
  vi.stubGlobal('sessionStorage', store({ 'firstdoor.role.v1': role, 'firstdoor.desk.v1': desk }));
  return renderToStaticMarkup(<StoreProvider>{page}</StoreProvider>);
}
afterEach(() => vi.unstubAllGlobals());
const overview = (w: World) => screen(w, 'CONTROL', <Overview go={() => {}} />);
const attention = (w: World) => overview(w).split('Needs attention')[1].split('<h2>')[0];
const crew = (w: World, id = I) => screen(w, 'CREW', <AmbulanceConsole id={id} go={() => {}} />);
const desk = (w: World, id: string) => screen(w, 'HOSPITAL', <HospitalDesk />, id);

describe('H1: deterioration and lost-service alerts stay until a person deals with them', () => {
  const heading = () => run(emptyWorld(), make(), go('SIM-03'), ask('SIM-03'));
  it('a yes from the destination does not clear a deterioration alert or confirm by itself', () => {
    let w = run(heading(), worse, yes('SIM-03'));
    expect(inc(w).review?.cause).toBe('DETERIORATED');
    expect(state(w, 'SIM-03')).toBe('ACCEPTED');
    expect(crew(w)).toContain('Patient deteriorated');
    expect(attention(w)).toContain('patient deteriorated');
    w = run(w, keep());
    expect(inc(w).review).toBeNull();
    expect(state(w, 'SIM-03')).toBe('RESERVATION_CONFIRMED');
    safe(w);
  });
  it('a yes after losing a needed service does not confirm by itself', () => {
    const w = run(heading(), restrict('SIM-03'), yes('SIM-03'));
    expect(inc(w).review?.cause).toBe('RESTRICTED');
    expect(state(w, 'SIM-03')).toBe('ACCEPTED');
    expect(coordinate(w, keep()).error).toContain('Cath lab');
  });
  it('later events do not replace or clear a deterioration alert', () => {
    const base = run(heading(), ask('SIM-01'), worse);
    for (const later of [[cap('SIM-03', 'FULL'), cap('SIM-03', 'SPACE')], [no('SIM-03')], [yes('SIM-01'), withdraw('SIM-01')], [ready('SIM-03', 'NOT_READY'), ready('SIM-03', 'READY')]])
      expect(inc(run(base, ...later)).review?.cause, JSON.stringify(later.map((c) => c.type))).toBe('DETERIORATED');
  });
  it('a capacity report does not clear a lost-service alert', () => {
    expect(inc(run(heading(), restrict('SIM-03'), cap('SIM-03', 'FULL'), cap('SIM-03', 'SPACE'))).review?.cause).toBe('RESTRICTED');
  });
  it('an ordinary late yes still confirms a destination the crew chose', () => {
    expect(state(run(heading(), yes('SIM-03')), 'SIM-03')).toBe('RESERVATION_CONFIRMED');
  });
});

describe('H2: unknown never undoes a "no space" report', () => {
  const full = () => run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), cap('SIM-01', 'FULL'));
  it('keeps the alert and does not restore a confirmed hospital', () => {
    const w = run(full(), cap('SIM-01', 'UNKNOWN'), cap('SIM-01', 'UNKNOWN'));
    expect(inc(w).review?.cause).toBe('NO_SPACE');
    expect(confirmedNow(w, inc(w))).toBe(false);
    expect(rec(w).hospitalId).not.toBe('SIM-01');
    expect(inc(w).destinationId).toBe('SIM-01');
    expect(coordinate(w, keep()).error).toContain('no space');
    expect(crew(w)).toContain('Needs checking');
    safe(w);
  });
  it('is cleared by a real space report, or by the hospital confirming this patient', () => {
    const space = run(full(), cap('SIM-01', 'UNKNOWN'), cap('SIM-01', 'SPACE'));
    expect(inc(space).review).toBeNull();
    expect(confirmedNow(space, inc(space))).toBe(true);
    const sure = run(full(), cap('SIM-01', 'UNKNOWN'), { type: 'CONFIRM_ABOVE_CAPACITY', requestId: `${I}/SIM-01/1` });
    expect(confirmedNow(sure, inc(sure))).toBe(true);
  });
  it('a hospital nobody asked is not recommended again either, and a new yes needs the capacity confirmation', () => {
    const w = run(emptyWorld(), make(), cap('SIM-01', 'FULL'), cap('SIM-01', 'UNKNOWN'), ask('SIM-01'));
    expect(rec(w).hospitalId).not.toBe('SIM-01');
    expect(coordinate(w, yes('SIM-01')).error).toBeTruthy();
    expect(coordinate(w, yes('SIM-01', { aboveCapacity: true })).error).toBeUndefined();
  });
});

describe('H3: an expired yes at the current destination alerts people', () => {
  it('alerts the crew and Control Room when nobody had confirmed it', () => {
    const w = wait(run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01')), 301);
    expect(state(w, 'SIM-01')).toBe('RESERVATION_RELEASED');
    expect(inc(w)).toMatchObject({ destinationId: 'SIM-01', review: { cause: 'EXPIRED', hospitalId: 'SIM-01' } });
    expect(crew(w)).toMatch(/role="alert"><strong>SIM-01 commitment expired/);
    expect(attention(w)).toContain('SIM-01 commitment expired');
  });
  it('an offer expiring elsewhere raises nothing', () => {
    const w = wait(run(emptyWorld(), make(), ask('SIM-03'), yes('SIM-03')), 301);
    expect(state(w, 'SIM-03')).toBe('RESERVATION_RELEASED');
    expect(inc(w).review).toBeNull();
  });
});

describe('H4: a hospital that reports not ready is never the default', () => {
  it('alerts the crew, suggests another hospital and needs explicit confirmation to keep it', () => {
    const w = run(emptyWorld(), make(), ready('SIM-01', 'NOT_READY'));
    expect(inc(w)).toMatchObject({ destinationId: 'SIM-01', review: { cause: 'NOT_READY', hospitalId: 'SIM-01' } });
    expect(rec(w)).toMatchObject({ kind: 'FALLBACK', hospitalId: 'SIM-03' });
    expect(attention(w)).toContain('SIM-01 reports it is not ready');
    expect(coordinate(w, keep()).error).toContain('not ready');
    expect(coordinate(w, keep(true)).error).toBeUndefined();
    safe(w);
  });
  it('applies to a hospital that was already confirmed, until it reports ready or limited', () => {
    const w = run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), ready('SIM-01', 'NOT_READY'));
    expect(inc(w).review?.cause).toBe('NOT_READY');
    expect(rec(w).hospitalId).toBe('SIM-03');
    expect(confirmedNow(w, inc(w))).toBe(false);
    const unknown = run(w, ready('SIM-01', 'UNKNOWN'));
    expect(inc(unknown).review?.cause).toBe('NOT_READY');
    expect(rec(unknown).hospitalId).toBe('SIM-03');
    const again = run(w, ready('SIM-01', 'LIMITED'));
    expect(inc(again).review).toBeNull();
    expect(confirmedNow(again, inc(again))).toBe(true);
  });
  it('asks a person when it is the only suitable hospital, at creation too', () => {
    let w = emptyWorld();
    for (const h of w.hospitals) w = run(w, ready(h.id, 'NOT_READY'));
    for (const s of ['STABLE', 'UNSTABLE'] as const) {
      const x = run(w, make(s));
      expect(rec(x).kind, s).toBe('DECIDE');
      expect(inc(x).destinationId, s).toBeTruthy();
      expect(inc(x).review?.cause, s).toBe('NOT_READY');
      expect(crew(x)).toContain('A person must decide');
      safe(x);
    }
  });
  it('reporting ready does not hide a "no space" report that still stands', () => {
    for (const order of [[cap('SIM-01', 'FULL'), ready('SIM-01', 'NOT_READY')], [ready('SIM-01', 'NOT_READY'), cap('SIM-01', 'FULL')]]) {
      const w = run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'), ...order);
      expect(inc(w).review?.cause).toBe('NOT_READY');
      expect(inc(run(w, ready('SIM-01', 'READY'))).review?.cause).toBe('NO_SPACE');
    }
  });
  it('an explicit yes given after the report still counts', () => {
    const w = run(emptyWorld(), make(), ready('SIM-03', 'NOT_READY'), ask('SIM-03'), yes('SIM-03'));
    expect(rec(w)).toMatchObject({ kind: 'ACCEPTED', hospitalId: 'SIM-03' });
  });
});

describe('H5: the handover stays available after arrival', () => {
  it('the receiving hospital can still read and acknowledge it', () => {
    let w = run(emptyWorld(), make());
    w = run(w, handover(w), arrive('SIM-01'));
    expect(desk(w, 'SIM-01')).toContain('Mark as read');
    expect(desk(w, 'SIM-01')).toContain('Mechanism');
    w = run(w, { type: 'ACK_HANDOVER', handoverId: w.handovers[0].id }, { type: 'CLOSE_INCIDENT', incidentId: I, by: 'CREW' });
    expect(desk(w, 'SIM-01')).toContain('Handover, revision 1');
  });
  it('can be sent to the hospital that actually received the patient, until the incident closes', () => {
    let w = run(emptyWorld(), make());
    w = run(w, handover(w), arrive('SIM-03'));
    expect(crew(w)).toContain('SIM-03 does not have this handover');
    w = run(w, handover(w));
    expect(w.handovers.map((h) => h.hospitalId)).toEqual(['SIM-01', 'SIM-03']);
    expect(desk(w, 'SIM-03')).toContain('Mark as read');
    w = run(w, { type: 'CLOSE_INCIDENT', incidentId: I, by: 'CREW' });
    expect(coordinate(w, handover(w)).error).toBeTruthy();
  });
});

describe('M1: old or unknown capacity is never shown as space', () => {
  it('is consistent in Overview, Registry, both reports and the copilot', () => {
    const w = run(emptyWorld(), make()), row = (html: string, id = 'SIM-08') => html.split('<tr').slice(1).find((r) => r.includes(id))!;
    const csv = buildReport(w, CONTROL, 'READINESS', {}, 0).sections[0].rows!.find((r) => r[0] === 'SIM-08')!;
    const pdf = buildReport(w, CONTROL, 'INCIDENT', { incidentId: I }, 0).sections.find((s) => s.heading.startsWith('Why each'))!.rows!.find((r) => r[0] === 'SIM-08')!;
    const places = { overview: row(overview(w)), registry: row(screen(w, 'CONTROL', <Registry />)), csv: csv.join(' '), pdf: pdf.join(' '), copilot: copilot('capacity for SIM-08', w, CONTROL).rows!.flat().join(' ') };
    for (const [where, text] of Object.entries(places)) {
      expect(text, where).not.toContain('Space reported');
      expect(text, where).toContain('Unknown, report out of date');
    }
    expect(csv[2]).toBe('Ready (out of date)');
    expect(row(overview(w), 'SIM-03')).toContain('Space reported');
  });
});

describe('M2: "nearest" is only claimed when it is true', () => {
  it('names the closer hospital that said no', () => {
    const w = run(emptyWorld(), make('UNSTABLE'), ask('SIM-07'), no('SIM-07')), r = rec(w);
    expect(r.hospitalId).toBe('SIM-01');
    expect(r.explanation).not.toContain('SIM-01 is the nearest stabilising department,');
    expect(r.explanation).toContain('SIM-07 is closer but said no');
  });
  it('says so when every department has said no', () => {
    let w = run(emptyWorld(), make('UNSTABLE'));
    for (const h of w.hospitals) w = run(w, ask(h.id), no(h.id));
    expect(rec(w).explanation).toContain('Every stabilising department has said no');
  });
});

describe('M3: an override covers only the reasons the person saw', () => {
  const full = () => run(emptyWorld(), make(), cap('SIM-03', 'FULL'));
  const seen = ['Reports no space (just now)'];
  it('is refused when a new reason has appeared', () => {
    const w = run(full(), restrict('SIM-03'));
    const r = coordinate(w, { ...go('SIM-03', true), seen } as Command);
    expect(r.error).toContain('Cath lab');
    expect(r.world).toEqual(w);
    expect(coordinate(w, { ...keep(true), seen } as Command).error).toBeUndefined();
  });
  it('is accepted when only the age of a reason has changed', () => {
    expect(coordinate(wait(full(), 300), { ...go('SIM-03', true), seen } as Command).error).toBeUndefined();
  });
});

describe('M4: an incident that needs a person to decide reaches Control Room', () => {
  it('is listed as soon as no recommendation can be made', () => {
    const w = run(emptyWorld(), make('UNSTABLE'), go('SIM-01'), cap('SIM-07', 'FULL'));
    expect(rec(w).kind).toBe('DECIDE');
    expect(inc(w).destinationId).toBe('SIM-01');
    expect(attention(w)).toContain(I);
    expect(attention(w)).toContain('A person must decide');
    expect(attention(run(w, keep()))).not.toContain(I);
  });
});

describe('M5: withdrawing never raises readiness', () => {
  it('holds for every report, fresh or old', () => {
    for (const level of ['READY', 'LIMITED', 'NOT_READY', 'UNKNOWN'] as ReadinessLevel[]) for (const hours of [0, 3, 5]) {
      let w = run(emptyWorld(), ready('SIM-03', level));
      w = run(wait(w, hours * 3600), make(), ask('SIM-03'), yes('SIM-03'));
      const score = (x: World) => readinessOf(x.hospitals[2], x.now).score;
      expect(score(run(w, withdraw('SIM-03'))), `${level} ${hours} h`).toBeLessThanOrEqual(score(w));
    }
    const w = run(emptyWorld(), make(), ask('SIM-03'), yes('SIM-03'), withdraw('SIM-03'));
    expect(w.hospitals[2].readiness.level).toBe('LIMITED');
  });
});

// M6, the confirmation before recording deterioration, needs real clicks: see tests/browser-regression.mjs.

describe('M7: crews see patients a hospital has already committed to', () => {
  it('shows the count to the second ambulance, not to the one it belongs to', () => {
    const w = run(emptyWorld(), make('STABLE', 'TRAUMA', 'North zone'), make('STABLE', 'TRAUMA', 'North zone', 'SIM-AMB-12'), ask('SIM-02'), yes('SIM-02'), go('SIM-02'));
    expect(crew(w, 'INC-1002')).toContain('Already expecting 1 other patient');
    expect(crew(w)).not.toContain('Already expecting');
  });
});

describe('random runs keep every alert and every safety rule', () => {
  it('300 runs of 40 actions', () => {
    let s = 11, checked = 0;
    const rnd = (n: number) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }, pick = <T,>(a: readonly T[]) => a[rnd(a.length)];
    const KEPT = ['DETERIORATED', 'RESTRICTED'];
    for (let n = 0; n < 300; n++) {
      let w = run(emptyWorld(), make(rnd(4) ? 'STABLE' : 'UNSTABLE', pick(['CARDIAC', 'STROKE', 'TRAUMA'] as const)), make('STABLE', 'CARDIAC', 'East zone', 'SIM-AMB-12'));
      for (let k = 0; k < 40; k++) {
        const i = pick(w.incidents), h = pick(w.hospitals).id, r = w.requests.length ? pick(w.requests) : null;
        const all: Command[] = [ask(h, i.id), ask(h, i.id), { type: 'ADVANCE_TO', time: w.now + rnd(200) * 1000 }, { type: 'CHOOSE_DESTINATION', incidentId: i.id, hospitalId: h, by: 'CREW', override: true },
          cap(h, pick(['SPACE', 'TIGHT', 'FULL', 'UNKNOWN'] as const)), ready(h, pick(['READY', 'LIMITED', 'NOT_READY', 'UNKNOWN'] as const)), restrict('SIM-01'), restrict('SIM-03'), { type: 'DETERIORATE', incidentId: i.id, by: 'CREW' }];
        if (r) { const a: Command = { type: 'ACCEPT', requestId: r.id, expectedLoad: committedLoad(w, r.hospitalId, r.incidentId), aboveCapacity: true }; all.push(a, a, a, { type: 'REJECT', requestId: r.id, reason: 'OTHER' }, { type: 'WITHDRAW', requestId: r.id, reason: 'OTHER', confirmed: true }); }
        const c = pick(all), before = w, res = coordinate(w, c);
        if (res.error) continue;
        w = res.world; checked++;
        if (k % 4 === 0) safe(w);
        for (const x of w.incidents) {
          const y = before.incidents.find((q) => q.id === x.id)!, person = c.type === 'CHOOSE_DESTINATION', at = `run ${n} step ${k} ${c.type}`;
          if (!person) expect(x.destinationId, at).toBe(y.destinationId);
          if (!person && y.review && KEPT.includes(y.review.cause)) expect(KEPT, at).toContain(x.review?.cause);
          if (!person && recommend(w, x).kind === 'DECIDE' && recommend(before, y).kind !== 'DECIDE') expect(x.review, at).not.toBeNull();
          if (confirmedNow(w, x)) expect(latestRequest(w, x.id, x.destinationId)!.history.some((q) => q.explicitYes && q.by === 'HOSPITAL'), at).toBe(true);
        }
        for (const q of w.requests) if (q.history.length > (before.requests.find((b) => b.id === q.id)?.history.length ?? 0) && q.history.at(-1)!.explicitYes) expect(c.type).toBe('ACCEPT');
      }
    }
    expect(checked).toBeGreaterThan(5000);
  }, 120_000);
});

/* Final pre-submission fixes. */
const section = (w: World, type: 'INCIDENT' | 'RESPONSE' | 'READINESS' | 'AUDIT', heading?: string) => {
  const all = buildReport(w, CONTROL, type, { incidentId: I, hospitalId: 'SIM-01' }, 0).sections;
  return (heading ? all.find((x) => x.heading === heading)! : all[0]).rows!;
};
const fact = (w: World, item: string) => section(w, 'INCIDENT', 'Incident').find((r) => r[0] === item)![1];
const GREEN = 'Confirmed, preparing', CHECK = 'Said yes, needs checking';

describe('Confirmation status: a yes put in doubt is never shown as a plain confirmation', () => {
  const confirmed = () => run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), go('SIM-01'));
  const shift = (notCovered: ('CATH_LAB')[]): Command => ({ type: 'DECLARE_SHIFT', hospitalId: 'SIM-01', shift: 'DAY', notCovered });
  const doubts: [string, Command[]][] = [
    ['reports not ready', [ready('SIM-01', 'NOT_READY')]],
    ['reports not ready, then unknown', [ready('SIM-01', 'NOT_READY'), ready('SIM-01', 'UNKNOWN')]],
    ['restricts a needed service', [restrict('SIM-01')]],
    ['declares the shift without a needed service', [shift(['CATH_LAB'])]],
    ['reports no space', [cap('SIM-01', 'FULL')]],
    ['reports no space, then unknown', [cap('SIM-01', 'FULL'), cap('SIM-01', 'UNKNOWN')]],
  ];
  const surfaces = (w: World): Record<string, string> => ({
    'Ambulance Console': crew(w), 'Main panel': crew(w).split('class="commit')[1].split('</div>')[0],
    'Control Room overview': overview(w), 'Active Incidents': screen(w, 'CONTROL', <ActiveIncidents go={() => {}} />), 'Hospital Desk': desk(w, 'SIM-01'),
    'Incident report': JSON.stringify(section(w, 'INCIDENT', 'Hospital answers')), 'Response report': JSON.stringify(section(w, 'RESPONSE', 'Requests and answers')),
    'Copilot list': JSON.stringify(copilot('status of active incidents', w, CONTROL).rows), 'Copilot summary': JSON.stringify(copilot(`summarise ${I}`, w, CONTROL)),
    'Copilot at the hospital': JSON.stringify(copilot(`summarise ${I}`, w, { role: 'HOSPITAL', hospitalId: 'SIM-01' })),
  });
  it.each(doubts)('when the hospital %s', (_, after) => {
    const before = confirmed(), w = run(before, ...after);
    for (const [name, text] of Object.entries(surfaces(w))) {
      expect(text, name).not.toContain(GREEN);
      expect(text, name).not.toContain('Preparing for this patient');
      expect(text, name).toMatch(/needs checking/i);
    }
    // The recorded yes is untouched, and no refusal or withdrawal is invented.
    const a = latestRequest(before, I, 'SIM-01')!, b = latestRequest(w, I, 'SIM-01')!;
    expect(b.state).toBe('RESERVATION_CONFIRMED');
    expect(b.history).toEqual(a.history);
    expect(inc(w).destinationId).toBe('SIM-01');
  });
  it('is not green again after a person keeps the hospital anyway', () => {
    const w = run(confirmed(), ready('SIM-01', 'NOT_READY'), keep(true));
    expect(inc(w).review).toBeNull();
    expect(crew(w).split('aria-label="Open incidents"')[1].split('</button>')[0]).toContain('Needs checking');
    for (const [name, text] of Object.entries(surfaces(w))) expect(text, name).not.toContain(GREEN);
  });
  it('applies to a yes nobody has confirmed yet, and to an unstable patient', () => {
    expect(crew(run(emptyWorld(), make(), ask('SIM-01'), yes('SIM-01'), restrict('SIM-01')))).toContain(CHECK);
    expect(overview(run(confirmed(), worse, restrict('SIM-01')))).toContain(CHECK);
  });
  it('is green again once the hospital reports the problem is over', () => {
    for (const back of [[ready('SIM-01', 'NOT_READY'), ready('SIM-01', 'LIMITED')], [cap('SIM-01', 'FULL'), cap('SIM-01', 'TIGHT')], [shift(['CATH_LAB']), shift([])]]) {
      const all = surfaces(run(confirmed(), ...back));
      expect(all['Control Room overview']).toContain(GREEN);
      expect(all['Hospital Desk']).toContain(GREEN);
      expect(all['Incident report']).toContain(GREEN);
    }
  });
  it('a plain confirmation, and a yes for a patient who only needs stabilising, are not questioned', () => {
    expect(overview(confirmed())).toContain(GREEN);
    const w = run(emptyWorld(), make('UNSTABLE'), ask('SIM-07'), yes('SIM-07'), go('SIM-07'));
    expect(overview(w)).toContain(GREEN);
  });
  it('a doubtful confirmation does not hide a hospital that has not answered', () => {
    const w = wait(run(confirmed(), ready('SIM-01', 'NOT_READY'), ask('SIM-03')), 95);
    expect(state(w, 'SIM-03')).toBe('TIMEOUT');
    expect(attention(w)).toContain('no decision from SIM-03');
    expect(JSON.stringify(copilot('who has not answered?', w, CONTROL))).toContain('SIM-03');
  });
  it('"What would change this" does not call a doubtful hospital already confirmed', () => {
    expect(crew(run(confirmed(), ready('SIM-01', 'NOT_READY')))).not.toContain('is already confirmed');
  });
  it('the hospital is told why its yes needs checking', () => {
    expect(desk(run(confirmed(), ready('SIM-01', 'NOT_READY')), 'SIM-01')).toContain('you now report that you are not ready');
    expect(desk(run(confirmed(), restrict('SIM-01')), 'SIM-01')).toContain('Cath lab');
    // The green edge means a yes that stands.
    expect(desk(confirmed(), 'SIM-01')).toContain('request-held');
    expect(desk(run(confirmed(), restrict('SIM-01')), 'SIM-01')).not.toContain('request-held');
  });
});

describe('Report accuracy', () => {
  it('an arrival at a hospital nobody asked has no request and no missing answer', () => {
    const w = run(emptyWorld(), make(), arrive('SIM-01'));
    for (const rows of [section(w, 'INCIDENT', 'Hospital answers'), section(w, 'RESPONSE', 'Requests and answers')]) {
      expect(rows[0]).toContain('Not sent');
      expect(rows[0]).toContain('Not asked');
      expect(rows[0]).not.toContain('No answer');
    }
    expect(copilot(`summarise ${I}`, w, CONTROL).rows![0]).toContain('Not sent');
  });
  it('a hospital recorded at arrival is not described as the system fallback', () => {
    const w = run(emptyWorld(), make());
    const other = w.hospitals.find((h) => h.id !== inc(w).destinationId)!.id;
    expect(fact(run(w, arrive(other)), 'Destination set by')).toBe('Crew, recorded at arrival');
    expect(fact(run(w, arrive(inc(w).destinationId)), 'Destination set by')).toBe('System fallback');
  });
  it('a closed incident says closed', () => {
    const arrived = run(emptyWorld(), make(), arrive('SIM-01')), w = run(wait(arrived, 60), { type: 'CLOSE_INCIDENT', incidentId: I, by: 'CREW' });
    expect(fact(arrived, 'Status')).toBe('Arrived 18:00:00');
    expect(fact(w, 'Status')).toBe('Closed 18:01:00, arrived 18:00:00');
    expect(copilot(`summarise ${I}`, w, CONTROL).text).toContain('Closed');
  });
  it('"unknown" keeps the time and meaning of the last report instead of "never"', () => {
    const row = (w: World) => section(w, 'READINESS').find((r) => r[0] === 'SIM-01')!;
    let w = wait(run(emptyWorld(), ready('SIM-01', 'NOT_READY'), cap('SIM-01', 'FULL')), 600);
    w = wait(run(w, ready('SIM-01', 'UNKNOWN'), cap('SIM-01', 'UNKNOWN')), 300);
    expect(row(w).slice(2, 8)).toEqual(['Unknown, last report was not ready', '40', '16 Jan, 18:00', '15 min ago', 'Unknown, last report was no space', '16 Jan, 18:00']);
    expect(copilot('readiness for SIM-01', w, CONTROL).rows![0]).toContain('15 min ago');
    for (const html of [screen(w, 'CONTROL', <Registry />).split('<tr').slice(1).find((x) => x.includes('SIM-01'))!, desk(w, 'SIM-01')]) expect(html).not.toContain('Never reported');
    // Plain "unknown" was still a report, with a time.
    w = wait(run(emptyWorld(), ready('SIM-01', 'UNKNOWN'), cap('SIM-01', 'UNKNOWN')), 300);
    expect(row(w).slice(2, 8)).toEqual(['Unknown', '40', '16 Jan, 18:00', '5 min ago', 'Unknown', '16 Jan, 18:00']);
    expect(row(w)[13]).toBe('Hospital desk (simulated)');
  });
  it('a late yes is marked late in both reports, and a later release or withdrawal is not', () => {
    const late = run(wait(run(emptyWorld(), make(), ask('SIM-01')), 95), yes('SIM-01'));
    expect(section(late, 'INCIDENT', 'Hospital answers')[0]).toContain('Said yes (late)');
    expect(section(late, 'RESPONSE', 'Requests and answers')[0]).toContain('Said yes (late)');
    expect(section(late, 'RESPONSE', 'Every state change').at(-1)).toContain('Said yes (late)');
    const gone = run(late, withdraw('SIM-01'));
    expect(section(gone, 'INCIDENT', 'Hospital answers')[0]).toContain('Withdrew');
    expect(section(gone, 'RESPONSE', 'Every state change').map((r) => r[2])).toContain('Said yes (late)');
  });
  it('the audit file gives the date with each time, across midnight', () => {
    const w = run(wait(run(emptyWorld(), make()), 6.2 * 3600), ask('SIM-03'));
    const times = section(w, 'AUDIT').map((r) => r[1]);
    expect(times[0]).toBe('2027-01-16 18:00:00');
    expect(times.at(-1)).toBe('2027-01-17 00:12:00');
  });
});

describe('Data resilience', () => {
  const KEY = 'firstdoor.demo.v1', blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const open = (hash: string, local: unknown, session: unknown = { getItem: () => null, setItem: () => {} }) => {
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', session); vi.stubGlobal('location', { hash });
    return renderToStaticMarkup(<StoreProvider><App /></StoreProvider>);
  };
  const holding = (v: string | null) => ({ getItem: (k: string) => (k === KEY ? v : null), setItem: () => {} });
  const damage: [string, (s: { world: World; clock: Record<string, unknown> }) => void][] = [
    ['no event list', (s) => { delete (s.world as Partial<World>).events; }],
    ['an unknown destination', (s) => { s.world.incidents[0].destinationId = 'GONE'; }],
    ['a request without its incident', (s) => { s.world.requests[0].incidentId = 'GONE'; }],
    ['a request for an unknown hospital', (s) => { s.world.requests[0].hospitalId = 'GONE'; }],
    ['an empty entry', (s) => { (s.world.events as unknown[])[0] = null; }],
    ['no time', (s) => { (s.world as { now: unknown }).now = null; }],
  ];
  it.each(damage)('saved data with %s falls back to the starting data and says so', (_, spoil) => {
    const w = run(emptyWorld(), make('STABLE', 'OBSTETRIC'), ask('SIM-01')), s = JSON.parse(JSON.stringify({ world: w, clock: { simAt: w.now, realAt: Date.now(), speed: 1, running: false } }));
    expect(open('#/overview', holding(JSON.stringify(s)))).not.toContain('INC-1002');
    spoil(s);
    const html = open('#/overview', holding(JSON.stringify(s)));
    expect(html).toContain('INC-1002');
    expect(html).toContain('saved demo data could not be read');
  });
  it('a malformed address still opens the page', () => {
    expect(open('#/ambulance/%', holding(null))).toContain('<h1>Ambulance Console</h1>');
    expect(open('#/registry/%E0%A4%A', holding(null))).toContain('<h1>Hospital Registry</h1>');
  });
  it('blocked browser storage still opens the app and the simulator', () => {
    expect(open('#/overview', holding(null), blocked)).toContain('<h1>Overview</h1>');
    expect(open('#/simulator', blocked, blocked)).toContain('<h1>Scenario Simulator</h1>');
  });
});

describe('Accepted patients are not presented as occupancy', () => {
  it('uses the new heading and says what it counts', () => {
    const html = overview(run(emptyWorld(), make()));
    expect(html).toContain('Accepted, on the way');
    expect(html).not.toContain('Committed patients');
    expect(html).toContain('not an occupancy count');
  });
});
