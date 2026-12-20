import { useEffect, useState } from 'react';
import { StressTest } from '../components/StressTest';
import { RouteSchematic } from '../components/RouteSchematic';
import { Dialog, Empty, Facts, PageHeader, Panel, StateTag, Tag, Timeline } from '../components/ui';
import { checkInvariants } from '../features/coordination/invariants';
import { etaMin, latestRequest, recTitle, recommend } from '../features/matching/engine';
import { SCENARIOS, outcomeMatches, outcomeOf, restoreRun, runStep, saveRun, startRun, type Outcome, type RunState, type Scenario } from '../features/simulator/scenarios';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import { HOME, type PageId } from '../layouts/Shell';
import type { RequestState } from '../types';
import { STATE, clockTime, signed } from '../utils/format';

const STEP_MS = 1600;
const RUN_KEY = 'firstdoor.scenario.v1';

const OutcomeView = ({ o }: { o: Outcome | null }) => !o ? <p className="muted">Not started</p> : (
  <Facts items={[['Destination', o.destination], ['Incident', o.incident === 'ARRIVED' ? 'Patient arrived' : 'Active'], ...Object.entries(o.requests).map(([h, s]) => [h, STATE[s as RequestState].label] as [string, string])]} />
);

export function Simulator({ go }: { go: (p: PageId, id?: string) => void }) {
  const { replaceWorld, notify, role } = useStore();
  const { download, busy } = useDownload();
  // Progress survives a reload. The steps are replayed, which gives back the same state.
  const [saved] = useState(() => { try { return restoreRun(localStorage.getItem(RUN_KEY)); } catch { return null; /* Storage blocked. */ } });
  const [scenario, setScenario] = useState<Scenario>(saved?.scenario ?? SCENARIOS[1]);
  const [run, setRun] = useState<RunState>(() => saved?.run ?? startRun(SCENARIOS[1]));
  useEffect(() => { try { localStorage.setItem(RUN_KEY, saveRun(scenario, run)); } catch { /* Storage blocked: progress lasts until reload. */ } }, [scenario, run]);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const finished = run.done === scenario.steps.length;

  useEffect(() => {
    if (!playing) return;
    if (finished) { setPlaying(false); return; }
    const id = setTimeout(() => setRun((r) => runStep(scenario, r)), run.done ? STEP_MS : 0);
    return () => clearTimeout(id);
  }, [playing, run, scenario, finished]);

  const reset = (s: Scenario, play = false) => { setScenario(s); setRun(startRun(s)); setPlaying(play); };
  const w = run.world, inc = w.incidents[0], rec = inc?.status === 'ACTIVE' ? recommend(w, inc) : null;
  const actual = outcomeOf(w), match = outcomeMatches(actual, scenario.expected), broken = new Set(run.broken.map((b) => b.id));
  const invariants = checkInvariants(w), pass = finished && match && !run.errors.length && !broken.size;
  const dest = inc && w.hospitals.find((h) => h.id === inc.destinationId)!;

  return (
    <>
      <PageHeader title="Scenario Simulator" actions={<button className="btn" disabled={!!busy} onClick={() => void download('SCENARIO')}>Download evaluation PDF</button>}>
        Four fixed scenarios. They run the same coordinator as the consoles, in a separate workspace.
      </PageHeader>
      <div className="switcher" role="group" aria-label="Scenarios">
        {SCENARIOS.map((s) => <button key={s.id} aria-pressed={s === scenario} onClick={() => reset(s)}><b>{s.id}. {s.title}</b><span>{s.summary}</span></button>)}
      </div>
      <div className="runbar">
        <button className="btn btn-primary" disabled={playing} onClick={() => (finished ? reset(scenario, true) : setPlaying(true))}>{finished ? 'Run again' : run.done ? 'Continue' : 'Run scenario'}</button>
        {playing ? <button className="btn" onClick={() => setPlaying(false)}>Pause scenario</button> : <button className="btn" disabled={finished} onClick={() => setRun(runStep(scenario, run))}>Next step</button>}
        <button className="btn" onClick={() => reset(scenario)}>Reset scenario</button>
        <span className="grow" aria-live="polite">Step {run.done} of {scenario.steps.length}. Scenario time {clockTime(w.now)}</span>
        {finished ? <Tag tone={pass ? 'good' : 'bad'}>{pass ? 'PASS' : 'FAIL'}</Tag> : <Tag tone="neutral">{run.done ? 'In progress' : 'Not started'}</Tag>}
      </div>
      <div className="console">
        <div className="col">
          <Panel title="Current state" className="panel-strong">
            {!inc || !dest ? <Empty title="Run the scenario to begin">{scenario.shows}</Empty> : <>
              <div className="split">
                <RouteSchematic incident={inc} hospitals={w.hospitals} suggestedId={rec?.hospitalId} />
                <Facts items={[
                  ['Ambulance', inc.status === 'ACTIVE' ? 'Moving' : 'Arrived'], ['Destination', <><b>{dest.id}</b> {dest.name}</>],
                  ['ETA, demo estimate', inc.status === 'ACTIVE' ? `${Math.round(etaMin(inc.position, dest.at))} min` : 'Arrived'],
                  ...w.requests.filter((r) => latestRequest(w, inc.id, r.hospitalId) === r).map((r) => [r.hospitalId, <StateTag world={w} request={r} />] as [string, React.ReactNode]),
                ]} />
              </div>
              {rec && <div className="rec"><h4>{recTitle(rec)}{rec.differsFromDestination && ` (${signed(rec.extraEta)})`}</h4><p>{rec.explanation}</p></div>}
              {run.rivals.length > 1 && (
                <table className="compare"><caption>Why not simply take the first yes?</caption>
                  <thead><tr><th>Said yes</th><th className="num">ETA</th><th className="num">Confidence</th><th className="num">Expected time</th></tr></thead>
                  <tbody>{run.rivals.map((a, n) => <tr key={a.hospital.id} className={n ? '' : 'row-current'}><td><b>{a.hospital.id}</b> {a.hospital.name}</td><td className="num">{a.eta.toFixed(1)} min</td><td className="num">{Math.round(a.confidence * 100)}%</td><td className="num"><b>{a.expected.toFixed(1)} min</b></td></tr>)}</tbody></table>
              )}
            </>}
          </Panel>
          <div className="pair">
            <Panel title="Expected outcome"><OutcomeView o={scenario.expected} /></Panel>
            <Panel title="Actual outcome" aside={finished && <Tag tone={match ? 'good' : 'bad'}>{match ? 'Matches' : 'Differs'}</Tag>}><OutcomeView o={actual} /></Panel>
          </div>
          <Panel title="Event timeline" flush><div className="scroll"><Timeline events={[...w.events].reverse()} empty="No events yet" /></div></Panel>
        </div>
        <div className="col">
          <Panel title="Steps" flush>
            <ol className="steps">{scenario.steps.map((s, n) => (
              <li key={n} className={n < run.done ? 'done' : n === run.done ? 'next' : ''} aria-current={n === run.done - 1 ? 'step' : undefined}>
                <span className="mono">{`${Math.floor(s.at / 60)}:${String(s.at % 60).padStart(2, '0')}`}</span><span>{s.title}</span><span className="sub">{n < run.done ? 'Done' : ''}</span>
              </li>))}</ol>
          </Panel>
          <Panel title="Safety checks" flush aside="Checked after every command">
            <ul className="checks-list">{invariants.map((i) => { const ok = i.pass && !broken.has(i.id); return <li key={i.id}><span>{i.label}</span>{run.done ? <Tag tone={ok ? 'good' : 'bad'}>{ok ? 'Pass' : 'Fail'}</Tag> : <span className="muted">Not run</span>}</li>; })}</ul>
            {run.errors.length > 0 && <ul className="errors">{run.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          </Panel>
          <StressTest />
          <Panel title="Continue by hand">
            <p>Load this exact state into the consoles and take over from here.</p>
            <div className="actions"><button className="btn" disabled={!inc} onClick={() => setLoading(true)}>Load into consoles</button></div>
          </Panel>
        </div>
      </div>
      {loading && (
        <Dialog title="Replace the current demo data?" onClose={() => setLoading(false)} actions={<>
          <button className="btn btn-primary" onClick={() => { setPlaying(false); replaceWorld(structuredClone(w)); setLoading(false); notify(`Scenario ${scenario.id} loaded into the consoles.`); go(HOME[role]); }}>Load scenario {scenario.id}</button>
          <button className="btn" onClick={() => setLoading(false)}>Cancel</button>
        </>}><p>Open incidents in the consoles will be replaced by scenario {scenario.id} at step {run.done}.</p></Dialog>
      )}
    </>
  );
}
