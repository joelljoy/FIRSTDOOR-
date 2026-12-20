import type { Role, World } from '../../types';

/**
 * What each demo role may see and export.
 * These rules run in the browser, so they show the intended behaviour. They are not real protection.
 */
export interface Viewer { role: Role; hospitalId: string }
export type ReportType = 'INCIDENT' | 'RESPONSE' | 'ATMIST' | 'ESCALATION' | 'READINESS' | 'AUDIT' | 'SCENARIO' | 'PERFORMANCE';

export const REPORTS: Record<ReportType, { title: string; code: string; format: 'PDF' | 'CSV'; needs: 'INCIDENT' | 'HOSPITAL' | 'NONE'; roles: Role[]; about: string }> = {
  INCIDENT: { title: 'Incident report', code: 'INC', format: 'PDF', needs: 'INCIDENT', roles: ['CONTROL', 'CREW'], about: 'One incident: destination, answers, recommendation and log.' },
  RESPONSE: { title: 'Hospital response report', code: 'RSP', format: 'PDF', needs: 'HOSPITAL', roles: ['CONTROL', 'HOSPITAL'], about: 'Every request to one hospital and how it answered.' },
  ATMIST: { title: 'ATMIST pre-alert', code: 'ATM', format: 'PDF', needs: 'INCIDENT', roles: ['CONTROL', 'CREW', 'HOSPITAL'], about: 'The latest handover revision for one patient.' },
  ESCALATION: { title: 'Escalation report', code: 'ESC', format: 'PDF', needs: 'NONE', roles: ['CONTROL'], about: 'Unanswered requests and each simulated step taken.' },
  PERFORMANCE: { title: 'Aggregate performance report', code: 'PRF', format: 'PDF', needs: 'NONE', roles: ['CONTROL'], about: 'Totals and response times for this demo session.' },
  SCENARIO: { title: 'Scenario evaluation', code: 'SCN', format: 'PDF', needs: 'NONE', roles: ['CONTROL', 'CREW', 'HOSPITAL'], about: 'Runs scenarios A to D now and reports every safety check.' },
  READINESS: { title: 'Hospital readiness', code: 'RDY', format: 'CSV', needs: 'NONE', roles: ['CONTROL', 'CREW', 'HOSPITAL'], about: 'Readiness, capacity, shift and restrictions for every hospital.' },
  AUDIT: { title: 'Coordination audit', code: 'AUD', format: 'CSV', needs: 'NONE', roles: ['CONTROL'], about: 'The full event log, one row per event.' },
};

export const canExport = (v: Viewer, t: ReportType) => REPORTS[t].roles.includes(v.role);

/** A copy of the world holding only what this viewer may see. Reports and the copilot read nothing else. */
export function scopeFor(w: World, v: Viewer): World {
  if (v.role !== 'HOSPITAL') return w;
  const own = v.hospitalId, requests = w.requests.filter((r) => r.hospitalId === own), ids = new Set(requests.map((r) => r.incidentId));
  return {
    ...w, requests,
    // Another hospital's involvement is hidden: the destination is blank unless it is this hospital.
    incidents: w.incidents.filter((i) => ids.has(i.id) || i.destinationId === own).map((i) => (i.destinationId === own ? i : { ...i, destinationId: '', review: null })),
    handovers: w.handovers.filter((h) => h.hospitalId === own),
    escalations: w.escalations.filter((e) => e.hospitalId === own),
    // Event text can name other hospitals, so the desk works from its own requests instead.
    events: [],
  };
}
