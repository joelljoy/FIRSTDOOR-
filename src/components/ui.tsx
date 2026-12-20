import { useEffect, useRef, type ReactNode } from 'react';
import { requestStatus } from '../features/matching/engine';
import type { HospitalRequest, LogEvent, World } from '../types';
import { EVENT, clockTime, type Tone } from '../utils/format';

const PATHS = {
  overview: 'M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z',
  incidents: 'M10 2.5 18 17H2zM10 8v4M10 14.2v.6',
  ambulance: 'M2 5h10v9H2zM12 8h3.5L18 11v3h-6M7 7v4M5 9h4M5.5 16a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3M14.5 16a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3',
  hospital: 'M3 17V5h14v12M1.5 17h17M10 7.5v5M7.5 10h5M8 17v-2h4v2',
  registry: 'M4 2.5h12v15H4zM7 6.5h6M7 10h6M7 13.5h4',
  history: 'M10 17.5a7.5 7.5 0 1 0-7.5-7.5M2.5 5v5h5M10 6v4.5l3 2',
  reports: 'M4 2.5h8l4 4v11H4zM12 2.5v4h4M10 9v5M7.5 12l2.5 2.5 2.500-2.500',
  simulator: 'M5 3v14l11-7z',
  safety: 'M10 2.5 16.5 5v5c0 4-2.8 6.5-6.5 7.5C6.3 16.500 3.500 14 3.500 10V5zM7 10l2 2 4-4',
  lock: 'M5 9h10v8H5zM7 9V6.500a3 3 0 0 1 6 0V9',
  good: 'M4 10.500 8 14.500 16 6',
  bad: 'M5 5l10 10M15 5 5 15',
  warn: 'M10 4v7.500M10 14.500v1',
  info: 'M10 9v6M10 5v1',
  neutral: 'M5 10h10',
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="square" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

export const Tag = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`tag tag-${tone}`}><Icon name={tone} size={12} />{children}</span>
);
export const StateTag = ({ world, request }: { world: World; request: HospitalRequest }) => {
  const s = requestStatus(world, request);
  return <Tag tone={s.tone}>{s.label}</Tag>;
};

export function PageHeader({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div><h1>{title}</h1>{children && <p>{children}</p>}</div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function Panel({ title, aside, children, flush, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head"><h2>{title}</h2>{aside && <div className="panel-aside">{aside}</div>}</div>
      <div className={flush ? 'panel-flush' : 'panel-body'}>{children}</div>
    </section>
  );
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>
);

export const Notice = ({ tone, title, children, role }: { tone: Tone; title: string; children?: ReactNode; role?: 'alert' | 'status' }) => (
  <div className={`notice notice-${tone}`} role={role}><strong>{title}</strong>{children}</div>
);

export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="facts">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
);

export function Timeline({ events, empty = 'Nothing recorded yet.' }: { events: LogEvent[]; empty?: string }) {
  if (!events.length) return <Empty title={empty} />;
  return (
    <ol className="timeline">
      {events.map((e) => (
        <li key={e.seq} className={`tl-${EVENT[e.type].tone}`}>
          <time>{clockTime(e.at)}</time>
          <div><strong>{EVENT[e.type].label}</strong>{e.incidentId && <span className="muted"> {e.incidentId}</span>}<p>{e.text}</p></div>
        </li>
      ))}
    </ol>
  );
}

/** Native dialog: focus is trapped and Escape closes it. */
export function Dialog({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return (
    <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-labelledby="dialog-title">
      <h2 id="dialog-title">{title}</h2>
      {children}
      <div className="actions">{actions}</div>
    </dialog>
  );
}
