import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { scopeFor } from '../features/access/access';
import { EXAMPLES, ask, type Action, type Answer } from '../features/copilot/copilot';
import { HELD, OPEN, confirmedNow, latestRequest, yesDoubt } from '../features/matching/engine';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import type { PageId } from '../layouts/Shell';
import { ROLE } from '../utils/format';

/** Keep in step with the copilot rules in app.css. */
const WIDE = '(min-width: 1280px)';
const useWide = () => useSyncExternalStore((f) => { const m = matchMedia(WIDE); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, () => matchMedia(WIDE).matches);

/** Full-width panel for smaller screens. The native dialog traps focus, and Escape closes it. */
function FullPanel({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return <dialog ref={ref} className="copilot copilot-full" aria-labelledby="copilot-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>{children}</dialog>;
}

/** The full panel covers the page, so the incidents stay listed inside it. */
function IncidentStrip() {
  const { world, viewer } = useStore(), w = scopeFor(world, viewer), active = w.incidents.filter((i) => i.status === 'ACTIVE');
  if (viewer.role === 'HOSPITAL') {
    const mine = w.requests.filter((r) => active.some((i) => i.id === r.incidentId)), n = mine.filter((r) => OPEN.includes(r.state)).length, unsure = mine.filter((r) => yesDoubt(w, r)).length;
    return <p className="copilot-strip"><b>{viewer.hospitalId}</b> {n} waiting for an answer, {mine.filter((r) => HELD.includes(r.state)).length} accepted{unsure > 0 && `, ${unsure} need${unsure > 1 ? '' : 's'} checking`}</p>;
  }
  return (
    <ul className="copilot-strip" aria-label="Active incidents">
      {!active.length && <li>No active incidents</li>}
      {active.map((i) => <li key={i.id}><b>{i.id}</b> to {i.destinationId}, <span className={i.review ? 'flag-warn' : ''}>{i.review ? 'needs review' : confirmedNow(w, i) ? 'confirmed' : yesDoubt(w, latestRequest(w, i.id, i.destinationId)) ? 'yes needs checking' : 'not confirmed'}</span></li>)}
    </ul>
  );
}

/** Wide screens: a drawer beside the page. Smaller screens: a full-width panel. It can suggest a button; only the user can press it. */
export function Copilot({ go, onClose }: { go: (p: PageId, id?: string) => void; onClose: () => void }) {
  const { world, viewer, notice } = useStore();
  const { download, busy } = useDownload();
  const wide = useWide();
  const [text, setText] = useState('');
  const [log, setLog] = useState<{ q: string; a: Answer }[]>([]);
  const input = useRef<HTMLInputElement>(null), end = useRef<HTMLDivElement>(null);
  useEffect(() => { input.current?.focus(); }, [wide]);
  useEffect(() => { if (log.length) end.current?.scrollIntoView({ block: 'nearest' }); }, [log]);

  const send = (q: string) => { if (q.trim()) { setLog((l) => [...l, { q, a: ask(q, world, viewer) }]); setText(''); input.current?.focus(); } };
  const act = (x: Action) => {
    if (x.kind === 'REPORT') { void download(x.type, { incidentId: x.incidentId, hospitalId: x.hospitalId }); return; }
    go(x.page, x.id);
    if (!wide) onClose();
  };
  const body = (
    <>
      <div className="panel-head"><h2 id="copilot-title">Operations Copilot</h2><button className="btn btn-small" onClick={onClose}>Close<span className="sr"> Copilot</span></button></div>
      {!wide && <IncidentStrip />}
      <p className="copilot-note">Looks up what the {ROLE[viewer.role]} view may see, using fixed rules. No AI model is connected. It gives no medical advice and cannot take action for you.</p>
      <div className="copilot-log" role="log" aria-label="Questions and answers" tabIndex={0}>
        {!log.length && <div className="copilot-examples"><strong>You can ask</strong>{EXAMPLES[viewer.role].map((q) => <button key={q} onClick={() => send(q)}>{q}</button>)}</div>}
        {log.map(({ q, a }, n) => (
          <div key={n} className="copilot-turn">
            <p className="copilot-q">{q}</p>
            <div className={a.refused ? 'copilot-a refused' : 'copilot-a'}>
              <p>{a.text}</p>
              {a.head && !!a.rows?.length && <div className="table-wrap"><table><thead><tr>{a.head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{a.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>}
              {a.action && <button className="btn btn-small" disabled={!!busy} onClick={() => act(a.action!)}>{a.action.label}</button>}
              {a.basis && <p className="sub">Source: {a.basis}.</p>}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      {!wide && notice && <p className={`copilot-notice toast-${notice.tone}`} role="status">{notice.text}</p>}
      <form className="copilot-form" onSubmit={(e: FormEvent) => { e.preventDefault(); send(text); }}>
        <label className="sr" htmlFor="ask">Ask about operations</label>
        <input id="ask" ref={input} value={text} autoComplete="off" placeholder="Ask about requests or hospitals" onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary" disabled={!text.trim()}>Ask</button>
      </form>
    </>
  );
  return wide ? <aside className="copilot" aria-labelledby="copilot-title" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>{body}</aside> : <FullPanel onClose={onClose}>{body}</FullPanel>;
}
