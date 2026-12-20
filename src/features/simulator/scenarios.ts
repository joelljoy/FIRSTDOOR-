import { emptyWorld, report } from '../../data/seed';
import type { Command, Reason, World } from '../../types';
import { checkInvariants, type InvariantResult } from '../coordination/invariants';
import { committedLoad, coordinate } from '../coordination/coordinator';
import { assess, latestRequest, type Assessment } from '../matching/engine';

/** Deterministic scenarios. Each runs in its own world and never touches the live demo workspace. */
export interface Step {
  /** Simulated seconds after the scenario starts. */
  at: number;
  title: string;
  commands: (w: World) => Command[];
}

export interface Outcome { destination: string; incident: string; requests: Record<string, string> }

export interface Scenario {
  id: 'A' | 'B' | 'C' | 'D';
  title: string;
  summary: string;
  shows: string;
  setup: () => World;
  steps: Step[];
  expected: Outcome;
}

const INC = 'INC-1001';
const req = (w: World, hospitalId: string) => latestRequest(w, INC, hospitalId)?.id ?? '';
const ask = (...ids: string[]): Command[] => ids.map((hospitalId) => ({ type: 'SEND_REQUEST', incidentId: INC, hospitalId, by: 'CREW' }));
const accept = (id: string) => (w: World): Command[] => [{ type: 'ACCEPT', requestId: req(w, id), expectedLoad: committedLoad(w, id, INC) }];
const acknowledge = (id: string) => (w: World): Command[] => [{ type: 'ACKNOWLEDGE', requestId: req(w, id) }];
const withdraw = (id: string, reason: Reason) => (w: World): Command[] => [{ type: 'WITHDRAW', requestId: req(w, id), reason, confirmed: true }];
const go = (hospitalId: string) => (): Command[] => [{ type: 'CHOOSE_DESTINATION', incidentId: INC, hospitalId, by: 'CREW' }];
const arrive = (hospitalId: string) => (): Command[] => [{ type: 'ARRIVE', incidentId: INC, hospitalId, by: 'CREW' }];
const create = (): Command[] => [{
  type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-11', category: 'CARDIAC', required: ['CATH_LAB', 'CARDIOLOGY', 'ICU'],
  stability: 'STABLE', ageBand: '50 to 69', zone: 'Central zone', by: 'CREW',
}];

export const SCENARIOS: Scenario[] = [
  {
    id: 'A', title: 'Normal acceptance', summary: 'The first hospital asked says yes and receives the patient.',
    shows: 'The ambulance has a destination before anyone is asked. A yes turns it into a confirmed destination.',
    setup: emptyWorld,
    steps: [
      { at: 0, title: 'Crew creates a heart attack incident', commands: create },
      { at: 10, title: 'Crew asks SIM-01', commands: () => ask('SIM-01') },
      { at: 25, title: 'SIM-01 acknowledges', commands: acknowledge('SIM-01') },
      { at: 45, title: 'SIM-01 says yes', commands: accept('SIM-01') },
      { at: 55, title: 'Crew confirms SIM-01', commands: go('SIM-01') },
      { at: 490, title: 'Patient arrives at SIM-01', commands: arrive('SIM-01') },
    ],
    expected: { destination: 'SIM-01', incident: 'ARRIVED', requests: { 'SIM-01': 'PATIENT_ARRIVED' } },
  },
  {
    id: 'B', title: 'First yes is not the best yes', summary: 'SIM-05 says yes first. SIM-03 says yes later and is the better destination.',
    shows: 'SIM-05 is nearer, but nothing supports its readiness. SIM-03 is farther with a fresh ready report. The system compares expected time instead of taking the first yes.',
    setup: () => {
      const w = emptyWorld();
      w.hospitals.find((h) => h.id === 'SIM-01')!.readiness = report('NOT_READY', 10, 'Shift declaration (simulated)');
      return w;
    },
    steps: [
      { at: 0, title: 'Crew creates a heart attack incident', commands: create },
      { at: 10, title: 'Crew asks SIM-03 and SIM-05', commands: () => ask('SIM-03', 'SIM-05') },
      { at: 30, title: 'SIM-05 says yes first', commands: accept('SIM-05') },
      { at: 45, title: 'SIM-03 acknowledges', commands: acknowledge('SIM-03') },
      { at: 65, title: 'SIM-03 says yes second', commands: accept('SIM-03') },
      { at: 75, title: 'Crew confirms SIM-03; SIM-05 is released', commands: go('SIM-03') },
      { at: 800, title: 'Patient arrives at SIM-03', commands: arrive('SIM-03') },
    ],
    expected: { destination: 'SIM-03', incident: 'ARRIVED', requests: { 'SIM-03': 'PATIENT_ARRIVED', 'SIM-05': 'RESERVATION_RELEASED' } },
  },
  {
    id: 'C', title: 'Nobody answers', summary: 'Every hospital asked stays silent. The ambulance keeps moving.',
    shows: 'Silence becomes a timeout, never a yes. The fallback destination stays in place and arrival still works.',
    setup: () => {
      const w = emptyWorld();
      w.hospitals.forEach((h) => { h.channelOnline = false; });
      return w;
    },
    steps: [
      { at: 0, title: 'Crew creates a heart attack incident', commands: create },
      { at: 10, title: 'Crew asks SIM-01, SIM-03 and SIM-05', commands: () => ask('SIM-01', 'SIM-03', 'SIM-05') },
      { at: 60, title: 'One minute in: no receipt, ambulance still moving', commands: () => [] },
      { at: 110, title: 'All three requests time out', commands: () => [] },
      { at: 490, title: 'Patient arrives at the fallback, SIM-01', commands: arrive('SIM-01') },
    ],
    expected: { destination: 'SIM-01', incident: 'ARRIVED', requests: { 'SIM-01': 'PATIENT_ARRIVED', 'SIM-03': 'TIMEOUT', 'SIM-05': 'TIMEOUT' } },
  },
  {
    id: 'D', title: 'Hospital withdraws', summary: 'SIM-01 says yes, then loses its ICU bed. A backup is found.',
    shows: 'The destination is not changed silently. The crew sees the backup and the extra minutes, then decides.',
    setup: emptyWorld,
    steps: [
      { at: 0, title: 'Crew creates a heart attack incident', commands: create },
      { at: 10, title: 'Crew asks SIM-01', commands: () => ask('SIM-01') },
      { at: 35, title: 'SIM-01 says yes', commands: accept('SIM-01') },
      { at: 45, title: 'Crew confirms SIM-01', commands: go('SIM-01') },
      { at: 180, title: 'SIM-01 withdraws: no ICU bed. Backup is asked automatically', commands: withdraw('SIM-01', 'NO_ICU_BED') },
      { at: 195, title: 'Crew changes to the backup, SIM-03, while it is still being asked', commands: go('SIM-03') },
      { at: 225, title: 'SIM-03 says yes and is confirmed', commands: accept('SIM-03') },
      { at: 1200, title: 'Patient arrives at SIM-03', commands: arrive('SIM-03') },
    ],
    expected: { destination: 'SIM-03', incident: 'ARRIVED', requests: { 'SIM-01': 'CAPACITY_CHANGED', 'SIM-03': 'PATIENT_ARRIVED' } },
  },
];

export interface RunState { world: World; done: number; errors: string[]; broken: InvariantResult[]; startedAt: number;
  /** Kept from the last moment two or more hospitals had said yes, so it stays visible after one is confirmed. */
  rivals: Assessment[] }

export const startRun = (s: Scenario): RunState => {
  const world = s.setup();
  return { world, done: 0, errors: [], broken: [], startedAt: world.now, rivals: [] };
};

/** Executes the next step, checking every safety property after each command. */
export function runStep(s: Scenario, run: RunState): RunState {
  const step = s.steps[run.done];
  if (!step) return run;
  let { world } = run;
  const errors = [...run.errors], broken = [...run.broken];
  const exec = (c: Command) => {
    const res = coordinate(world, c);
    world = res.world;
    if (res.error) errors.push(`${step.title}: ${res.error}`);
    broken.push(...checkInvariants(world).filter((i) => !i.pass));
  };
  exec({ type: 'ADVANCE_TO', time: run.startedAt + step.at * 1000 });
  step.commands(world).forEach(exec);
  const yes = world.incidents[0]?.status === 'ACTIVE' ? assess(world, world.incidents[0]).filter((a) => a.saidYes) : [];
  return { ...run, world, done: run.done + 1, errors, broken, rivals: yes.length > 1 ? yes : run.rivals };
}

export const runAll = (s: Scenario, run = startRun(s)): RunState => {
  let r = run;
  while (r.done < s.steps.length) r = runStep(s, r);
  return r;
};

/** Progress is saved as a scenario letter and step count. Replaying them gives back the identical state. */
export const saveRun = (s: Scenario, r: RunState) => JSON.stringify({ id: s.id, done: r.done });
export function restoreRun(raw: string | null): { scenario: Scenario; run: RunState } | null {
  try {
    const x = JSON.parse(raw ?? '') as { id?: string; done?: number }, scenario = SCENARIOS.find((s) => s.id === x.id);
    if (!scenario || !Number.isInteger(x.done) || x.done! < 0 || x.done! > scenario.steps.length) return null;
    let run = startRun(scenario);
    while (run.done < x.done!) run = runStep(scenario, run);
    return { scenario, run };
  } catch { return null; }
}

export function outcomeOf(w: World): Outcome | null {
  const i = w.incidents[0];
  if (!i) return null;
  const requests: Record<string, string> = {};
  w.requests.forEach((r) => { requests[r.hospitalId] = r.state; });
  return { destination: i.destinationId, incident: i.status, requests: Object.fromEntries(Object.entries(requests).sort()) };
}

export const outcomeMatches = (a: Outcome | null, b: Outcome) => JSON.stringify(a) === JSON.stringify(b);
