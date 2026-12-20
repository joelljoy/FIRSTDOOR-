import { useEffect, useState } from 'react';
import { noTotals, stressRun, type StressTotals } from '../features/simulator/stress';
import { Facts, Panel, Tag } from './ui';

const RUNS = 60;

/** Random shifts against the real coordinator, live on screen. Small batches keep the page responsive. */
export function StressTest() {
  const [seed, setSeed] = useState(1);
  const [t, setT] = useState<StressTotals | null>(null);
  const [going, setGoing] = useState(false);
  useEffect(() => {
    if (!going || !t) return;
    if (t.runs >= RUNS) { setGoing(false); return; }
    const id = setTimeout(() => setT(stressRun(seed + t.runs, t)), 0);
    return () => clearTimeout(id);
  }, [going, t, seed]);
  const start = () => { setSeed(1 + Math.floor(Math.random() * 1_000_000)); setT(noTotals()); setGoing(true); };
  const done = !!t && t.runs >= RUNS, n = (x: number) => x.toLocaleString('en-GB');
  return (
    <Panel title="Try to break it" aside={t && (done || t.broken.length > 0) ? <Tag tone={t.broken.length ? 'bad' : 'good'}>{t.broken.length ? `${t.broken.length} broken` : 'No rule broken'}</Tag> : undefined}>
      <p>Runs {RUNS} random shifts: hospitals go silent, withdraw and lose services while ambulances move. Every safety rule is checked after every action.</p>
      {t && <>
        <progress max={RUNS} value={t.runs} aria-label="Random shifts completed" />
        <Facts items={[
          ['Shifts', `${t.runs} of ${RUNS}`], ['Random actions', `${n(t.actions)} (${n(t.refused)} refused)`], ['Rule checks', n(t.checks)], ['Rules broken', <b className={t.broken.length ? 'text-bad' : ''}>{t.broken.length}</b>],
          ['Destination changed without a person', t.movedBySystem], ['Timeouts', n(t.timeouts)], ['Withdrawals', n(t.withdrawals)], ['Simulated calls', n(t.calls)], ['Starting seed', <span className="mono">{seed}</span>],
        ]} />
        {t.broken.length > 0 && <ul className="errors">{t.broken.slice(0, 5).map((b) => <li key={b}>{b}</li>)}</ul>}
      </>}
      <div className="actions">{going ? <button className="btn" onClick={() => setGoing(false)}>Stop</button> : <button className="btn" onClick={start}>{t ? 'Run a new set' : 'Run random shifts'}</button>}</div>
      <p className="hint">Checks the software rules only. It is not clinical evidence.</p>
    </Panel>
  );
}
