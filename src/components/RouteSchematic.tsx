import { ZONES } from '../data/seed';
import { etaMin } from '../features/matching/engine';
import type { Hospital, Incident } from '../types';

const K = 10;

/** Abstract diagram. It is not a map and shows no real place. */
export function RouteSchematic({ incident, hospitals, suggestedId }: { incident: Incident; hospitals: Hospital[]; suggestedId?: string }) {
  const from = ZONES[incident.zone], p = incident.position;
  const dest = hospitals.find((h) => h.id === incident.destinationId);
  if (!dest || !from) return null;
  const other = suggestedId && suggestedId !== dest.id ? hospitals.find((h) => h.id === suggestedId) : undefined;
  const eta = Math.round(etaMin(p, dest.at));
  return (
    <figure className="schematic">
      <svg viewBox="0 0 400 285" role="img" aria-label={`Schematic route from ${incident.zone} to ${dest.id} ${dest.name}, about ${eta} minutes left, demo estimate.`}>
        {[50, 100, 150, 200, 250, 300, 350].map((x) => <line key={x} x1={x} x2={x} y1="0" y2="285" className="sch-grid" />)}
        {[50, 100, 150, 200, 250].map((y) => <line key={y} y1={y} y2={y} x1="0" x2="400" className="sch-grid" />)}
        <line x1={from.x * K} y1={from.y * K} x2={p.x * K} y2={p.y * K} className="sch-done" />
        <line x1={p.x * K} y1={p.y * K} x2={dest.at.x * K} y2={dest.at.y * K} className="sch-route" />
        {other && <line x1={p.x * K} y1={p.y * K} x2={other.at.x * K} y2={other.at.y * K} className="sch-alt" />}
        {hospitals.map((h) => {
          const kind = h === dest ? 'sch-dest' : h === other ? 'sch-other' : 'sch-hosp';
          return (
            <g key={h.id} className={kind}>
              <rect x={h.at.x * K - 7} y={h.at.y * K - 7} width="14" height="14" />
              <path d={`M${h.at.x * K} ${h.at.y * K - 4}v8M${h.at.x * K - 4} ${h.at.y * K}h8`} />
              <text x={h.at.x * K} y={h.at.y * K + 20} textAnchor="middle">{h.id}</text>
            </g>
          );
        })}
        <rect x={from.x * K - 3} y={from.y * K - 3} width="6" height="6" className="sch-start" />
        <path d={`M${p.x * K} ${p.y * K - 9}l8 9-8 9-8-9z`} className="sch-amb" />
      </svg>
      <figcaption>
        <strong>SIMULATED ROUTE — NOT LIVE NAVIGATION.</strong>
        <span className="legend"><i className="k-amb" />Ambulance</span>
        <span className="legend"><i className="k-dest" />Destination</span>
        {other && <span className="legend"><i className="k-other" />Suggested</span>}
      </figcaption>
    </figure>
  );
}
