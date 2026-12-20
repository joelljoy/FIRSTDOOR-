import { useState } from 'react';
import { FINDINGS, MECHANISMS, SIGNS, TREATMENTS, atmistProblem, atmistRows, blankAtmist, latestHandover, type SignKey } from '../features/handover/atmist';
import { useStore } from '../hooks/store';
import { useDownload } from '../hooks/useDownload';
import type { AtmistData, Handover, Incident } from '../types';
import { shortTime } from '../utils/format';
import { Dialog, Panel, Tag } from './ui';

export const AtmistTable = ({ inc, h }: { inc: Incident; h: Handover }) => (
  <table className="atmist"><tbody>{atmistRows(inc, h, shortTime).map((r, n) => <tr key={n}><th scope="row"><span className="atmist-letter">{r.letter}</span>{r.label}</th><td>{r.value}</td></tr>)}</tbody></table>
);

type SignText = Record<SignKey, string>;
const toText = (d: AtmistData) => Object.fromEntries(SIGNS.map((s) => [s.key, d.signs[s.key] === null ? '' : String(d.signs[s.key])])) as SignText;

function Editor({ inc, start, onClose }: { inc: Incident; start: AtmistData; onClose: () => void }) {
  const { world, run, notify, role } = useStore();
  const [data, setData] = useState(start);
  const [signs, setSigns] = useState<SignText>(() => toText(start));
  const [preview, setPreview] = useState(false);
  const full: AtmistData = { ...data, signs: Object.fromEntries(SIGNS.map((s) => [s.key, signs[s.key].trim() === '' ? null : Number(signs[s.key])])) as AtmistData['signs'] };
  const problem = atmistProblem(full, inc.category), dest = world.hospitals.find((h) => h.id === inc.destinationId)!;
  const toggle = (k: 'findings' | 'treatments', v: string, on: boolean) => setData({ ...data, [k]: on ? [...data[k], v] : data[k].filter((x) => x !== v) });
  const draft: Handover = { id: '', incidentId: inc.id, hospitalId: dest.id, revision: 0, data: full, sentAt: 0, by: role, acknowledgedAt: null };
  const send = () => {
    if (run({ type: 'SEND_HANDOVER', incidentId: inc.id, data: full, by: role })) return;
    notify(`Handover sent to ${dest.id}.`);
    onClose();
  };
  return (
    <Dialog title={preview ? `Check the handover for ${dest.id}` : `ATMIST handover for ${inc.id}`} onClose={onClose} actions={preview ? <>
      <button className="btn btn-primary" onClick={send}>Send to {dest.id}</button>
      <button className="btn" onClick={() => setPreview(false)}>Back to edit</button>
    </> : <>
      <button className="btn btn-primary" disabled={!!problem} onClick={() => setPreview(true)}>Preview</button>
      <button className="btn" onClick={onClose}>Cancel</button>
    </>}>
      {preview ? <><AtmistTable inc={inc} h={draft} /><p className="hint">{dest.name} will see exactly this. It decides its own response.</p></> : (
        <div className="form dialog-scroll">
          <div className="field"><label htmlFor="mech">Mechanism or main problem</label>
            <select id="mech" value={data.mechanism} onChange={(e) => setData({ ...data, mechanism: e.target.value })}>{MECHANISMS[inc.category].map((m) => <option key={m}>{m}</option>)}</select></div>
          <fieldset><legend>Injuries or findings</legend><div className="checks">{FINDINGS.map((f) => <label key={f}><input type="checkbox" checked={data.findings.includes(f)} onChange={(e) => toggle('findings', f, e.target.checked)} />{f}</label>)}</div></fieldset>
          <fieldset><legend>Signs</legend><p className="hint">Leave a box empty if it was not measured.</p>
            <div className="signs">{SIGNS.map((s) => <div className="field" key={s.key}><label htmlFor={s.key}>{s.label}</label><div className="unit"><input id={s.key} inputMode="numeric" value={signs[s.key]} onChange={(e) => setSigns({ ...signs, [s.key]: e.target.value })} /><span>{s.unit}</span></div></div>)}</div></fieldset>
          <fieldset><legend>Treatment given</legend><div className="checks">{TREATMENTS.map((t) => <label key={t}><input type="checkbox" checked={data.treatments.includes(t)} onChange={(e) => toggle('treatments', t, e.target.checked)} />{t}</label>)}</div></fieldset>
          {problem && <p className="text-bad" role="alert">{problem}</p>}
        </div>
      )}
    </Dialog>
  );
}

/** Crew and Control Room view: write, preview, send, revise, export. */
export function HandoverPanel({ inc }: { inc: Incident }) {
  const { world } = useStore();
  const { download, busy } = useDownload();
  const [editing, setEditing] = useState(false);
  const h = latestHandover(world, inc.id), active = inc.status === 'ACTIVE', open = inc.status !== 'CLOSED', moved = !!h && open && h.hospitalId !== inc.destinationId;
  return (
    <Panel title="Pre-arrival handover" aside={h && <Tag tone={h.acknowledgedAt ? 'good' : 'info'}>{h.acknowledgedAt ? `Read at ${shortTime(h.acknowledgedAt)}` : 'Not read yet'}</Tag>}>
      {!h ? <p>{active ? 'Nothing sent yet. Send it when you have time. It never delays the journey.' : open ? `Nothing was sent. You can still send it to ${inc.destinationId}.` : 'No handover was sent.'}</p> : <>
        <p>Revision {h.revision} sent to <b>{h.hospitalId}</b> at {shortTime(h.sentAt)}.</p>
        {moved && <p className="text-bad"><b>{inc.destinationId} does not have this handover.</b> {active ? 'The destination changed after it was sent.' : 'The patient arrived there after it was sent elsewhere.'}</p>}
      </>}
      <div className="actions">
        {open && <button className={`btn ${moved ? 'btn-primary' : ''}`} onClick={() => setEditing(true)}>{!h ? 'Write handover' : moved ? `Update and send to ${inc.destinationId}` : 'Revise'}</button>}
        {h && <button className="btn" disabled={!!busy} onClick={() => void download('ATMIST', { incidentId: inc.id })}>Download PDF</button>}
      </div>
      {editing && <Editor inc={inc} start={h?.data ?? blankAtmist(inc)} onClose={() => setEditing(false)} />}
    </Panel>
  );
}
