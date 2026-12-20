import type { Hospital } from '../../types';
import { DEPLOYMENT, resolveEnvironment, type DeploymentConfig } from '../environment/environment';

/** A call has two results only. Neither is an acceptance. */
export type CallResult = 'ANSWERED' | 'NO_ANSWER';
export interface VoiceProvider { id: string; simulated: boolean; place: (h: Hospital) => CallResult }
export interface SmsProvider { id: string; simulated: boolean; authorisedBy: string }

/** The only voice provider in this build. It reads a simulation switch and contacts nobody. */
export const simulatedVoice: VoiceProvider = { id: 'SIMULATED', simulated: true, place: (h) => (h.phoneAnswered ? 'ANSWERED' : 'NO_ANSWER') };

/**
 * Integration point for real telephony. It must never be usable from a demonstration,
 * or without a named provider and a named person who authorised it.
 */
export function liveCallsAllowed(c: DeploymentConfig = DEPLOYMENT): boolean {
  return resolveEnvironment(c).id !== 'DEMONSTRATION' && !!c.telephony?.provider && !!c.telephony.authorisedBy;
}

/** Integration point for SMS. Null means nothing can be sent. */
export function smsProvider(c: DeploymentConfig = DEPLOYMENT): SmsProvider | null {
  if (resolveEnvironment(c).id === 'DEMONSTRATION' || !c.sms?.provider || !c.sms.authorisedBy) return null;
  return { id: c.sms.provider, simulated: false, authorisedBy: c.sms.authorisedBy };
}
