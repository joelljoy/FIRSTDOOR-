import type { AtmistData, Category, Handover, Incident, World } from '../../types';

/**
 * ATMIST pre-arrival handover: Age, Time, Mechanism, Injuries, Signs, Treatment.
 * Only fixed choices and numbers, so there is nowhere to type a name. The app records; it never interprets.
 */
export const MECHANISMS: Record<Category, string[]> = {
  CARDIAC: ['Chest pain', 'Collapse', 'Breathlessness', 'Not known'],
  STROKE: ['Face, arm or speech change', 'Collapse', 'Severe headache', 'Not known'],
  TRAUMA: ['Road traffic collision', 'Fall from height', 'Crush or machinery', 'Penetrating injury', 'Not known'],
  OBSTETRIC: ['Bleeding', 'Labour complication', 'Seizure', 'Not known'],
  UNSURE: ['Found unwell', 'Collapse', 'Breathlessness', 'Not known'],
};
export const FINDINGS = ['Head', 'Neck or spine', 'Chest', 'Abdomen or pelvis', 'Arm or leg', 'Burns', 'Heavy bleeding', 'No injury seen'];
export const TREATMENTS = ['Oxygen', 'IV access', 'Bleeding controlled', 'Splint', 'Spinal precautions', 'Airway support', 'CPR', 'ECG recorded'];
export type SignKey = keyof AtmistData['signs'];
export const SIGNS: { key: SignKey; label: string; unit: string; min: number; max: number }[] = [
  { key: 'heartRate', label: 'Heart rate', unit: '/min', min: 0, max: 300 },
  { key: 'systolic', label: 'Systolic blood pressure', unit: 'mmHg', min: 0, max: 300 },
  { key: 'respiratoryRate', label: 'Respiratory rate', unit: '/min', min: 0, max: 80 },
  { key: 'oxygen', label: 'Oxygen saturation', unit: '%', min: 0, max: 100 },
  { key: 'gcs', label: 'Glasgow Coma Scale', unit: 'of 15', min: 3, max: 15 },
];

export const blankAtmist = (i: Incident): AtmistData => ({
  mechanism: 'Not known', findings: [], treatments: [],
  signs: { heartRate: null, systolic: null, respiratoryRate: null, oxygen: null, gcs: null },
  ...(MECHANISMS[i.category].includes('Not known') ? {} : { mechanism: MECHANISMS[i.category][0] }),
});

/** Returns a problem to show, or null. Checks typing errors only, not clinical meaning. */
export function atmistProblem(d: AtmistData, category: Category): string | null {
  if (!MECHANISMS[category].includes(d.mechanism)) return 'Choose a mechanism from the list.';
  if (d.findings.some((f) => !FINDINGS.includes(f)) || d.treatments.some((t) => !TREATMENTS.includes(t))) return 'Choose findings and treatments from the lists.';
  if (d.findings.includes('No injury seen') && d.findings.length > 1) return 'Remove "No injury seen" or the other findings.';
  for (const s of SIGNS) {
    const v = d.signs[s.key];
    if (v !== null && (!Number.isInteger(v) || v < s.min || v > s.max)) return `${s.label} must be a whole number from ${s.min} to ${s.max}.`;
  }
  return null;
}

/** Newest revision, optionally only those sent to one hospital. */
export const latestHandover = (w: World, incidentId: string, hospitalId?: string): Handover | undefined =>
  w.handovers.filter((h) => h.incidentId === incidentId && (!hospitalId || h.hospitalId === hospitalId)).at(-1);

const list = (a: string[]) => (a.length ? a.join(', ') : 'None recorded');

export function atmistRows(i: Incident, h: Handover, time: (ms: number) => string): { letter: string; label: string; value: string }[] {
  const signs = SIGNS.map((s) => { const v = h.data.signs[s.key]; return `${s.label}: ${v === null ? 'not recorded' : `${v} ${s.unit}`}`; });
  return [
    { letter: 'A', label: 'Age', value: i.ageBand },
    { letter: 'T', label: 'Time', value: `Incident opened ${time(i.createdAt)}` },
    { letter: 'M', label: 'Mechanism', value: h.data.mechanism },
    { letter: 'I', label: 'Injuries or findings', value: list(h.data.findings) },
    { letter: 'S', label: 'Signs', value: signs.join('\n') },
    { letter: 'T', label: 'Treatment given', value: list(h.data.treatments) },
  ];
}
