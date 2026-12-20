import type { EventType, ReadinessLevel, RequestState, ReviewCause, Role } from '../types';

const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const short = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
export const clockTime = (ms: number) => time.format(ms);
export const shortTime = (ms: number) => short.format(ms);
export const dayTime = (ms: number) => `${day.format(ms)}, ${short.format(ms)}`;

/** Sortable, for files: 2027-01-16 18:00:00 */
const full = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const fileTime = (ms: number) => full.format(ms);

export const duration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
export const ageText = (min: number | null) =>
  min === null ? 'Never reported' : min < 1 ? 'Just now' : min < 60 ? `${Math.floor(min)} min ago` : `${Math.floor(min / 60)} h ${Math.floor(min % 60)} min ago`;
export const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(Math.round(n))} min`;

export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
export const STATE: Record<RequestState, { label: string; tone: Tone }> = {
  REQUEST_SENT: { label: 'Sent', tone: 'neutral' },
  REQUEST_RECEIVED: { label: 'Delivered, no answer', tone: 'neutral' },
  ACKNOWLEDGED: { label: 'Seen, no answer', tone: 'info' },
  ACCEPTED: { label: 'Said yes', tone: 'good' },
  REJECTED: { label: 'Said no', tone: 'bad' },
  TIMEOUT: { label: 'No answer', tone: 'warn' },
  RESERVATION_CONFIRMED: { label: 'Confirmed, preparing', tone: 'good' },
  RESERVATION_RELEASED: { label: 'Released', tone: 'neutral' },
  CAPACITY_CHANGED: { label: 'Withdrew', tone: 'bad' },
  PATIENT_ARRIVED: { label: 'Patient arrived', tone: 'info' },
};
export const READINESS: Record<ReadinessLevel, string> = { READY: 'Ready', LIMITED: 'Limited', NOT_READY: 'Not ready', UNKNOWN: 'Unknown' };
export const ROLE: Record<Role, string> = { CONTROL: 'Control Room', CREW: 'Ambulance Crew', HOSPITAL: 'Hospital Desk' };
export const ACTOR = { ...ROLE, SYSTEM: 'System' };
export const REVIEW: Record<ReviewCause, string> = {
  WITHDRAWN: 'withdrew its acceptance', REJECTED: 'said no', EXPIRED: 'commitment expired', DETERIORATED: 'Patient deteriorated', RESTRICTED: 'no longer covers a service this patient needs', NO_SPACE: 'reports no space', NOT_READY: 'reports it is not ready',
};
export const EVENT: Record<EventType, { label: string; tone: Tone }> = {
  INCIDENT_CREATED: { label: 'Incident created', tone: 'info' },
  REQUEST_SENT: { label: 'Request sent', tone: 'neutral' },
  REQUEST_RECEIVED: { label: 'Request delivered', tone: 'neutral' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'info' },
  ACCEPTED: { label: 'Accepted', tone: 'good' },
  REJECTED: { label: 'Rejected', tone: 'bad' },
  TIMEOUT: { label: 'Timeout', tone: 'warn' },
  WITHDRAWN: { label: 'Withdrawal', tone: 'bad' },
  DESTINATION_SET: { label: 'Destination set', tone: 'info' },
  DESTINATION_CONFIRMED: { label: 'Destination confirmed', tone: 'good' },
  DESTINATION_RELEASED: { label: 'Released', tone: 'neutral' },
  LATE_RESPONSE: { label: 'Late response', tone: 'warn' },
  DETERIORATION: { label: 'Deterioration', tone: 'bad' },
  REASSESSMENT: { label: 'Reassessment', tone: 'warn' },
  ARRIVAL: { label: 'Arrival', tone: 'info' },
  INCIDENT_CLOSED: { label: 'Incident closed', tone: 'neutral' },
  READINESS_UPDATED: { label: 'Readiness updated', tone: 'neutral' },
  ESCALATION: { label: 'Escalation step', tone: 'warn' },
  CALL_SIMULATED: { label: 'Simulated call', tone: 'warn' },
  ESCALATION_ACK: { label: 'Escalation taken over', tone: 'info' },
  ESCALATION_CLOSED: { label: 'Escalation ended', tone: 'neutral' },
  HANDOVER_SENT: { label: 'Handover sent', tone: 'info' },
  HANDOVER_ACK: { label: 'Handover read', tone: 'info' },
  RESTRICTION: { label: 'Service restriction', tone: 'warn' },
  CAPACITY_EXCEPTION: { label: 'Above-capacity yes', tone: 'warn' },
  REPORT_GENERATED: { label: 'Report downloaded', tone: 'neutral' },
  SETTINGS_CHANGED: { label: 'Settings changed', tone: 'neutral' },
};
