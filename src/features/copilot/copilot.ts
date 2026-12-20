import { CAPABILITY_LABEL, CATEGORY_RULES } from '../../data/seed';
import type { Incident, World } from '../../types';
import { STATE, ageText, clockTime, duration } from '../../utils/format';
import { REPORTS, canExport, scopeFor, type ReportType, type Viewer } from '../access/access';
import { REASONS } from '../coordination/coordinator';
import { callsMade, escalationFor, isRunning } from '../escalation/engine';
import { latestHandover } from '../handover/atmist';
import { OPEN, capacityOf, confirmedNow, etaMin, isSettled, requestStatus, yesDoubt, latestRequest, readinessOf, recTitle, recommend } from '../matching/engine';
import { whatWouldChange } from '../matching/flips';
import { activeRestriction } from '../passport/passport';

/**
 * Operations Copilot. Fixed rules over the app's own records: no language model, so it cannot make up an answer.
 * It returns text and, at most, a suggested action. It never runs a command itself.
 */
export type Action =
  | { kind: 'OPEN'; page: 'ambulance' | 'incidents' | 'hospital' | 'registry' | 'reports'; id?: string; label: string }
  | { kind: 'REPORT'; type: ReportType; incidentId?: string; hospitalId?: string; label: string };
export interface Answer { text: string; head?: string[]; rows?: string[][]; basis?: string; action?: Action; refused?: boolean }

export const EXAMPLES = {
  CONTROL: ['Which requests are pending?', 'Who has not answered?', 'Which readiness reports are out of date?', 'Why this recommendation for INC-1002?', 'Show withdrawals', 'Make an incident report for INC-1002'],
  CREW: ['Summarise INC-1002', 'Why this recommendation for INC-1002?', 'What would change it for INC-1002?', 'Who has not answered?'],
  HOSPITAL: ['Which requests are waiting for us?', 'How fresh is our readiness report?', 'Make our response report'],
};

const CLINICAL = /\b(diagnos\w*|prognos\w*|dos(e|es|age)|drug|medicine|medication|prescri\w*|symptom\w*|treat|treating|treated|surviv\w*|inject\w*|thrombolys\w*|aspirin|adrenaline)\b|should (i|we) (give|administer|intubate|start)|what('s| is) wrong with|how (sick|serious)/i;
const COMMAND = /^(please |can you |could you |now )*(accept|reject|confirm|choose|select|pick|change|divert|reroute|send|ask|call|phone|withdraw|cancel|record|close|take|move|approve|acknowledge|release|override|delete|reset)\b/i;

export function ask(question: string, world: World, viewer: Viewer): Answer {
  const q = question.trim(), w = scopeFor(world, viewer), hospital = viewer.role === 'HOSPITAL';
  const incId = q.match(/\binc[- ]?(\d{4})\b/i)?.[1], simId = q.match(/\bsim[- ]?0?(\d)\b/i)?.[1];
  const active = w.incidents.filter((i) => i.status === 'ACTIVE'), ids = new Set(active.map((i) => i.id));
  const inc = incId ? w.incidents.find((i) => i.id === `INC-${incId}`) : active.length === 1 ? active[0] : undefined;
  const hosp = hospital ? viewer.hospitalId : simId ? `SIM-0${simId}` : w.hospitals.find((h) => q.toLowerCase().includes(h.name.toLowerCase()))?.id;
  const basis = `Application records at ${clockTime(w.now)} simulated time`;
  const open = (i?: Incident): Action => (hospital ? { kind: 'OPEN', page: 'hospital', label: 'Open Hospital Desk' } : { kind: 'OPEN', page: 'ambulance', id: i?.id, label: i ? `Open ${i.id}` : 'Open Ambulance Console' });

  if (!q) return { text: 'Type a question about requests, hospitals, incidents or reports.' };
  if (CLINICAL.test(q)) return { refused: true, text: 'I cannot give a diagnosis or treatment advice. Follow your clinical protocol, or ask medical direction.' };
  if (incId && !inc) return { text: `INC-${incId} is not in the records available to you.` };
  if (COMMAND.test(q)) return { refused: true, text: 'I cannot do that. A person must decide and press the button on the screen.', action: open(inc) };

  if (/\b(report|export|pdf|csv|download|spreadsheet)\b/i.test(q) && !/readiness report|last report|out of date|fresh|stale/i.test(q)) {
    const type: ReportType | null = /atmist|handover|pre-?alert/i.test(q) ? 'ATMIST' : /escalat|unanswered/i.test(q) ? 'ESCALATION' : /readiness|capacity/i.test(q) ? 'READINESS' : /audit|log|event/i.test(q) ? 'AUDIT'
      : /scenario/i.test(q) ? 'SCENARIO' : /performance|aggregate|total/i.test(q) ? 'PERFORMANCE' : /response|answer/i.test(q) ? 'RESPONSE' : /incident|inc-?\d/i.test(q) ? 'INCIDENT' : null;
    if (!type) return { text: `Which report? You can have: ${(Object.keys(REPORTS) as ReportType[]).filter((t) => canExport(viewer, t)).map((t) => REPORTS[t].title.toLowerCase()).join(', ')}.`, action: { kind: 'OPEN', page: 'reports', label: 'Open Reports & Exports' } };
    const def = REPORTS[type];
    if (!canExport(viewer, type)) return { refused: true, text: `Your role cannot export the ${def.title.toLowerCase()}.` };
    if (def.needs === 'INCIDENT' && !inc) return { text: `Which incident? Add a number, such as ${active[0]?.id ?? 'INC-1001'}.` };
    if (def.needs === 'HOSPITAL' && !hosp) return { text: 'Which hospital? Add an ID, such as SIM-01.' };
    if (type === 'ATMIST' && !latestHandover(w, inc!.id, hospital ? viewer.hospitalId : undefined)) return { text: `No handover has been sent for ${inc!.id}, so there is nothing to export.`, action: open(inc) };
    const about = def.needs === 'INCIDENT' ? ` for ${inc!.id}` : def.needs === 'HOSPITAL' ? ` for ${hosp}` : '';
    return { text: `I can prepare the ${def.title.toLowerCase()}${about} as a ${def.format}. Press the button to download it.`, action: { kind: 'REPORT', type, incidentId: inc?.id, hospitalId: hosp, label: `Download ${def.format}` }, basis };
  }

  if (/withdr/i.test(q)) {
    const list = w.requests.filter((r) => r.history.some((h) => h.state === 'CAPACITY_CHANGED') && (!incId || r.incidentId === inc!.id));
    return list.length
      ? { text: `${list.length} withdrawal${list.length > 1 ? 's' : ''} recorded.`, head: ['Incident', 'Hospital', 'Time', 'Reason'], rows: list.map((r) => [r.incidentId, r.hospitalId, clockTime(r.history.find((h) => h.state === 'CAPACITY_CHANGED')!.at), r.reason ? REASONS[r.reason] : 'Not recorded']), basis }
      : { text: 'No withdrawals are recorded.', basis };
  }

  if (/un-?answered|no answer|(not|n't|hasn.?t|haven.?t) (yet )?(answer|respon|repl)|silent|time(d)? ?out|escalat|chas/i.test(q)) {
    const list = w.requests.filter((r) => ids.has(r.incidentId) && (OPEN.includes(r.state) || r.state === 'TIMEOUT') && latestRequest(w, r.incidentId, r.hospitalId) === r && !isSettled(w, r.incidentId));
    return list.length
      ? { text: `${list.length} request${list.length > 1 ? 's have' : ' has'} no decision. No answer is never a yes.`, head: ['Incident', 'Hospital', 'Waiting', 'State', 'Escalation'], rows: list.map((r) => {
        const e = escalationFor(w, r.id), n = e ? callsMade(e) : 0;
        return [r.incidentId, r.hospitalId, duration(w.now - r.sentAt), STATE[r.state].label, !e ? 'Off' : e.status === 'HANDLED' ? 'Control Room handling' : e.status === 'EXHAUSTED' ? 'Retry limit reached' : isRunning(e) && e.attempts.length ? `Step ${e.attempts.length}${n ? `, ${n} simulated call${n > 1 ? 's' : ''}` : ''}` : 'Not started'];
      }), basis, action: open(w.incidents.find((i) => i.id === list[0].incidentId)) }
      : { text: 'Every active request has an answer, or the destination is already confirmed.', basis };
  }

  if (/pending|waiting|outstanding|open requests?/i.test(q)) {
    const list = w.requests.filter((r) => ids.has(r.incidentId) && OPEN.includes(r.state));
    return list.length
      ? { text: `${list.length} pending request${list.length > 1 ? 's' : ''}.`, head: ['Incident', 'Hospital', 'State', 'Sent', 'Left to answer'], rows: list.map((r) => [r.incidentId, r.hospitalId, STATE[r.state].label, clockTime(r.sentAt), duration(r.respondBy - w.now)]), basis }
      : { text: 'No requests are pending.', basis };
  }

  if (/\bwhy\b|recommend|explain|what (would|could|might) change|best hospital|which hospital|where should/i.test(q)) {
    if (hospital) return { refused: true, text: 'Recommendations compare several hospitals, so they are shown only to the crew and Control Room.' };
    if (!inc) return { text: active.length ? `Which incident? Active now: ${active.map((i) => i.id).join(', ')}.` : 'There are no active incidents.' };
    if (inc.status !== 'ACTIVE') return { text: `${inc.id} has arrived, so there is no current recommendation.`, basis };
    const rec = recommend(w, inc), f = whatWouldChange(w, inc);
    return { text: `${recTitle(rec)}. ${rec.explanation}${f.margin ? ` ${f.margin}` : ''} You decide the destination.`, head: ['If this happens', 'Recommendation becomes'], rows: f.flips.map((x) => [x.event, x.needsDecision ? 'A person must decide' : x.hospitalId]), basis: `${basis}. ETA and readiness are estimates`, action: open(inc) };
  }

  if (/readiness|fresh|stale|out of date|capacity|beds?|space|restrict|how old|passport/i.test(q)) {
    const only = hosp ? w.hospitals.filter((h) => h.id === hosp) : w.hospitals, staleOnly = !hosp && /stale|out of date|old|unknown/i.test(q);
    const list = staleOnly ? only.filter((h) => { const v = readinessOf(h, w.now); return v.stale || v.unknown; }) : only;
    return { text: staleOnly ? (list.length ? `${list.length} hospital${list.length > 1 ? 's have' : ' has'} no current readiness report. They count for at most 50%.` : 'Every hospital has a current readiness report.') : 'Latest reports. Capacity is separate from capability, and neither is verified.',
      head: ['Hospital', 'Readiness', 'Reported', 'Capacity', 'Restricted now'], rows: list.map((h) => { const v = readinessOf(h, w.now); return [h.id, `${v.label}, ${Math.round(v.score * 100)}%`, ageText(v.ageMin), capacityOf(h, w.now).short, h.restrictions.filter((r) => activeRestriction(h, r.capability, w.now) === r).map((r) => CAPABILITY_LABEL[r.capability]).join(', ') || 'None']; }), basis: `${basis}. Percentages are estimates` };
  }

  if (incId || /summar|status|happening|situation|active incidents?|how many incidents|handover|patients?/i.test(q)) {
    if (!inc || !incId) return active.length
      ? { text: `${active.length} active incident${active.length > 1 ? 's' : ''}.`, head: ['Incident', 'Emergency', 'Destination', 'Confirmed'], rows: active.map((i) => [i.id, CATEGORY_RULES[i.category].label, i.destinationId || 'Another hospital', !i.destinationId ? 'Not shown' : confirmedNow(w, i) ? 'Yes' : yesDoubt(w, latestRequest(w, i.id, i.destinationId)) ? 'Needs checking' : 'No']), basis }
      : { text: 'There are no active incidents.', basis };
    const d = w.hospitals.find((h) => h.id === inc.destinationId), reqs = w.requests.filter((r) => r.incidentId === inc.id), h = latestHandover(w, inc.id, hospital ? viewer.hospitalId : undefined);
    return { text: `${inc.id}: ${CATEGORY_RULES[inc.category].label.toLowerCase()}, ${inc.stability.toLowerCase()}, opened ${clockTime(inc.createdAt)}. ${inc.status !== 'ACTIVE' ? `Arrived at ${clockTime(inc.arrivedAt!)}.${inc.status === 'CLOSED' ? ' Closed.' : ''}` : d ? `Heading to ${d.id} ${d.name}, about ${Math.round(etaMin(inc.position, d.at))} min away (estimate). ${confirmedNow(w, inc) ? 'Confirmed.' : yesDoubt(w, latestRequest(w, inc.id, d.id)) ? 'It said yes, but that needs checking.' : 'Not confirmed.'}` : 'Now heading to another hospital.'} ${h ? `Handover revision ${h.revision} sent${h.acknowledgedAt ? ' and read' : ', not yet read'}.` : 'No handover sent.'}${inc.review ? ' Needs review.' : ''}`,
      head: ['Hospital', 'Sent', 'State'], rows: reqs.map((r) => [r.hospitalId, r.history[0].state === 'PATIENT_ARRIVED' ? 'Not sent' : clockTime(r.sentAt), requestStatus(w, r).label]), basis, action: open(inc) };
  }

  return { text: 'I cannot answer that from the application records. I can cover pending and unanswered requests, readiness, recommendations, withdrawals, incident summaries and reports.' };
}
