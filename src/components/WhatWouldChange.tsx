import { whatWouldChange } from '../features/matching/flips';
import type { Incident, World } from '../types';
import { signed } from '../utils/format';
import { Panel } from './ui';

/** Shows which single events would change the advice, so the crew is not surprised when one happens. */
export function WhatWouldChange({ world, inc }: { world: World; inc: Incident }) {
  const f = whatWouldChange(world, inc), name = (id: string) => world.hospitals.find((h) => h.id === id)!.name;
  return (
    <Panel title="What would change this recommendation?" flush>
      {f.margin && <p className="table-note top">{f.margin}</p>}
      {f.flips.length > 0 && (
        <table className="stack">
          <thead><tr><th>If this happens</th><th>Recommendation becomes</th><th className="num">Travel time</th></tr></thead>
          <tbody>{f.flips.map((x) => <tr key={x.event}><td data-label="If this happens">{x.event}</td><td data-label="Becomes">{x.needsDecision ? <b>A person must decide</b> : <><b>{x.hospitalId}</b> {name(x.hospitalId)}</>}</td><td data-label="Travel time" className="num nowrap">{x.needsDecision ? '' : signed(x.extraEta)}</td></tr>)}</tbody>
        </table>
      )}
      {f.noEffect.length > 0 && <div className="no-effect"><h3>Would not change it</h3><ul className="prose">{f.noEffect.map((x) => <li key={x}>{x}.</li>)}</ul></div>}
      <p className="table-note">Each line re-runs the recommendation with one thing changed. Estimates only; the crew decides.</p>
    </Panel>
  );
}
