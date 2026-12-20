import { DEFAULT_ESCALATION } from '../features/escalation/engine';
import type { Capability, CapabilityStatus, CapacityLevel, Category, Hospital, Point, Readiness, ReadinessLevel, Settings, World } from '../types';

// EVERYTHING IN THIS FILE IS FICTIONAL. No record describes a real hospital, ambulance or patient.

const MIN = 60_000;
/** 16 January 2027, 18:00 IST. A fixed start keeps the demo deterministic. */
export const SIM_START = Date.UTC(2027, 0, 16, 12, 30, 0);

export const DEFAULT_SETTINGS: Settings = {
  receiptSec: 2,
  responseTimeoutSec: 90,
  offerExpirySec: 300,
  confirmedGraceSec: 900,
  noHoldSec: 3600,
  escalation: { ...DEFAULT_ESCALATION },
};

/** Draft capability sets. They need clinician approval before any real use. */
export const CATEGORY_RULES: Record<Category, { label: string; required: Capability[] }> = {
  CARDIAC: { label: 'Suspected heart attack', required: ['CATH_LAB', 'CARDIOLOGY', 'ICU'] },
  STROKE: { label: 'Suspected stroke', required: ['CT', 'STROKE_TEAM', 'ICU'] },
  TRAUMA: { label: 'Major trauma', required: ['TRAUMA_SURGERY', 'CT', 'BLOOD_BANK', 'ICU'] },
  OBSTETRIC: { label: 'Obstetric emergency', required: ['OBSTETRICS', 'OBSTETRIC_THEATRE', 'BLOOD_BANK'] },
  UNSURE: { label: 'Serious, cause unclear', required: ['CT', 'ICU'] },
};

export const CAPABILITY_LABEL: Record<Capability, string> = {
  ED_STABILISE: 'Emergency stabilisation',
  CATH_LAB: 'Cath lab',
  CARDIOLOGY: 'Cardiology',
  ICU: 'Intensive care',
  CT: 'CT scanner',
  STROKE_TEAM: 'Stroke team',
  TRAUMA_SURGERY: 'Trauma surgery',
  BLOOD_BANK: 'Blood bank',
  OBSTETRICS: 'Obstetrics',
  OBSTETRIC_THEATRE: 'Obstetric theatre',
};

export const ZONES: Record<string, Point> = {
  'Central zone': { x: 17, y: 16 },
  'North zone': { x: 13, y: 4 },
  'East zone': { x: 33, y: 13 },
  'Harbour zone': { x: 5, y: 23 },
};

export const AMBULANCES = ['SIM-AMB-11', 'SIM-AMB-12', 'SIM-AMB-13', 'SIM-AMB-14', 'SIM-AMB-15', 'SIM-AMB-16'];
export const AGE_BANDS = ['Not known', 'Under 18', '18 to 49', '50 to 69', '70 or over'];

const caps = (yes: Capability[], unconfirmed: Capability[] = []) => {
  const out: Partial<Record<Capability, CapabilityStatus>> = {};
  yes.forEach((c) => { out[c] = 'CONFIRMED'; });
  unconfirmed.forEach((c) => { out[c] = 'UNCONFIRMED'; });
  return out;
};

const SHIFT = 'Shift declaration (simulated)';
export const report = (level: ReadinessLevel, minutesAgo: number | null, source: string): Readiness => ({
  level, source, reportedAt: minutesAgo === null ? null : SIM_START - minutesAgo * MIN,
});

type Base = Omit<Hospital, 'phoneAnswered' | 'shifts' | 'restrictions' | 'capacity'>;
/** Passport details per hospital: capacity, minutes since it was reported, night declaration, phone pick-up. */
const PASSPORT: Record<string, { capacity: CapacityLevel; ago: number | null; night: Capability[] | null; phone: boolean }> = {
  'SIM-01': { capacity: 'TIGHT', ago: 12, night: ['STROKE_TEAM'], phone: true },
  'SIM-02': { capacity: 'SPACE', ago: 25, night: [], phone: false },
  'SIM-03': { capacity: 'SPACE', ago: 5, night: [], phone: true },
  'SIM-04': { capacity: 'TIGHT', ago: 70, night: ['TRAUMA_SURGERY'], phone: true },
  'SIM-05': { capacity: 'UNKNOWN', ago: null, night: null, phone: false },
  'SIM-06': { capacity: 'FULL', ago: 40, night: [], phone: true },
  'SIM-07': { capacity: 'TIGHT', ago: 55, night: ['CT'], phone: true },
  'SIM-08': { capacity: 'SPACE', ago: 540, night: null, phone: false },
};
export function withPassport(h: Base): Hospital {
  const p = PASSPORT[h.id], shiftStart = SIM_START - 600 * MIN;
  return {
    ...h, phoneAnswered: p.phone, restrictions: [],
    shifts: {
      DAY: { declaredAt: shiftStart, source: SHIFT, notCovered: [] },
      NIGHT: { declaredAt: p.night ? shiftStart + 30 * MIN : null, source: p.night ? SHIFT : 'Not declared', notCovered: p.night ?? [] },
    },
    capacity: { level: p.capacity, reportedAt: p.ago === null ? null : SIM_START - p.ago * MIN, source: p.ago === null ? 'No report received' : SHIFT },
  };
}

export const makeHospitals = (): Hospital[] => HOSPITALS().map(withPassport);

const HOSPITALS = (): Base[] => [
  { id: 'SIM-01', name: 'Harbourview General', area: 'South-west', at: { x: 10, y: 20 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 01',
    capabilities: caps(['ED_STABILISE', 'CATH_LAB', 'CARDIOLOGY', 'ICU', 'CT', 'STROKE_TEAM']), readiness: report('READY', 12, SHIFT) },
  { id: 'SIM-02', name: 'Cedarline Trauma Centre', area: 'North-east', at: { x: 24, y: 10 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 02',
    capabilities: caps(['ED_STABILISE', 'TRAUMA_SURGERY', 'BLOOD_BANK', 'CT', 'ICU']), readiness: report('READY', 25, SHIFT) },
  { id: 'SIM-03', name: 'Eastgate Medical', area: 'East', at: { x: 30, y: 18 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 03',
    capabilities: caps(['ED_STABILISE', 'CATH_LAB', 'CARDIOLOGY', 'ICU', 'CT', 'STROKE_TEAM', 'BLOOD_BANK']), readiness: report('READY', 5, 'Hospital desk (simulated)') },
  { id: 'SIM-04', name: 'Northfield District', area: 'North', at: { x: 18, y: 5 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 04',
    capabilities: caps(['ED_STABILISE', 'CT', 'ICU', 'BLOOD_BANK', 'OBSTETRICS', 'OBSTETRIC_THEATRE', 'TRAUMA_SURGERY'], ['STROKE_TEAM']), readiness: report('LIMITED', 70, SHIFT) },
  { id: 'SIM-05', name: 'Lakeside Heart Institute', area: 'South', at: { x: 22, y: 24 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 05',
    capabilities: caps(['ED_STABILISE', 'CATH_LAB', 'CARDIOLOGY', 'ICU']), readiness: report('UNKNOWN', null, 'No report received') },
  { id: 'SIM-06', name: 'Millbrook Women and Children', area: 'North-west', at: { x: 8, y: 8 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 06',
    capabilities: caps(['ED_STABILISE', 'OBSTETRICS', 'OBSTETRIC_THEATRE', 'BLOOD_BANK', 'ICU']), readiness: report('READY', 40, SHIFT) },
  { id: 'SIM-07', name: 'Westbrook Community', area: 'Central', at: { x: 15, y: 14 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 07',
    capabilities: caps(['ED_STABILISE', 'CT']), readiness: report('READY', 55, SHIFT) },
  { id: 'SIM-08', name: 'Quarry Hill Hospital', area: 'Far north-east', at: { x: 34, y: 6 }, channelOnline: true, dutyContact: 'Placeholder: duty desk 08',
    capabilities: caps(['ED_STABILISE', 'ICU', 'CT'], ['CATH_LAB', 'CARDIOLOGY', 'TRAUMA_SURGERY']), readiness: report('READY', 540, SHIFT) },
];

export const emptyWorld = (): World => ({
  now: SIM_START, seq: 0, hospitals: makeHospitals(), incidents: [], requests: [], events: [], escalations: [], handovers: [],
  settings: { ...DEFAULT_SETTINGS, escalation: { ...DEFAULT_ESCALATION } },
});

/** Fills in anything missing from a world saved by an earlier version of the app. */
export function upgradeWorld(w: World): World {
  return {
    ...w, escalations: w.escalations ?? [], handovers: w.handovers ?? [],
    settings: { ...DEFAULT_SETTINGS, ...w.settings, escalation: { ...DEFAULT_ESCALATION, ...w.settings?.escalation } },
    hospitals: w.hospitals.map((h) => ({ ...withPassport(h), ...h })),
  };
}
