import type { Capability, CapabilityStatus, CapacityLevel, Hospital, Restriction, Shift } from '../../types';

/** Readiness Passport: what a hospital declares, per shift, kept apart from whether it has room. */
export const SHIFTS: Record<Shift, string> = { DAY: 'Day, 08:00 to 20:00', NIGHT: 'Night, 20:00 to 08:00' };
export const CAPACITY: Record<CapacityLevel, string> = { SPACE: 'Space reported', TIGHT: 'Tight', FULL: 'No space reported', UNKNOWN: 'Unknown' };
export const RESTRICTION_REASONS = ['Equipment maintenance', 'Equipment failure', 'Staff shortage', 'Power or utilities', 'Infection control'];

const IST = 5.5 * 3_600_000;
export const shiftAt = (ms: number): Shift => {
  const hour = Math.floor(((ms + IST) % 86_400_000) / 3_600_000);
  return hour >= 8 && hour < 20 ? 'DAY' : 'NIGHT';
};

export const activeRestriction = (h: Hospital, c: Capability, now: number): Restriction | undefined =>
  h.restrictions.find((r) => r.capability === c && r.from <= now && now < r.until && !r.endedAt);

export type EffectiveStatus = CapabilityStatus | 'RESTRICTED';

/**
 * What the matching engine uses. A service counts only if the hospital has it,
 * this shift was declared, the shift covers it, and no restriction is active.
 * Emergency stabilisation is never removed by a missing declaration, so a nearest department always exists.
 */
export function effectiveCapability(h: Hospital, c: Capability, now: number): EffectiveStatus {
  const base = h.capabilities[c] ?? 'ABSENT';
  if (base !== 'CONFIRMED' || c === 'ED_STABILISE') return base;
  if (activeRestriction(h, c, now)) return 'RESTRICTED';
  const shift = h.shifts[shiftAt(now)];
  return shift.declaredAt === null || shift.notCovered.includes(c) ? 'UNCONFIRMED' : 'CONFIRMED';
}

/** The oldest thing this hospital's record relies on. Null if the current shift was never declared. */
export const lastVerified = (h: Hospital, now: number) => h.shifts[shiftAt(now)].declaredAt;
