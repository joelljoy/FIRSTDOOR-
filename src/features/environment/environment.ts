/**
 * Environment and data provenance.
 * The environment is worked out from evidence in DEPLOYMENT. No screen can switch it.
 */
export type EnvironmentId = 'DEMONSTRATION' | 'PARTNER_PILOT' | 'PRODUCTION';

export interface DeploymentConfig {
  requested: EnvironmentId;
  serverAuthentication: boolean;
  serverAccessControl: boolean;
  tamperEvidentAudit: boolean;
  encryptedTransportAndStorage: boolean;
  partnerAgreement: string | null;
  clinicalApproval: string | null;
  securityTest: string | null;
  hospitalFeed: string | null;
  vehicleLocationFeed: string | null;
  telephony: { provider: string; authorisedBy: string } | null;
  sms: { provider: string; authorisedBy: string } | null;
}

/** This build. Every value is empty because none of these exist yet. Change one only when it is really in place. */
export const DEPLOYMENT: DeploymentConfig = {
  requested: 'DEMONSTRATION',
  serverAuthentication: false,
  serverAccessControl: false,
  tamperEvidentAudit: false,
  encryptedTransportAndStorage: false,
  partnerAgreement: null,
  clinicalApproval: null,
  securityTest: null,
  hospitalFeed: null,
  vehicleLocationFeed: null,
  telephony: null,
  sms: null,
};

export interface Requirement { label: string; met: boolean }

const pilot = (c: DeploymentConfig): Requirement[] => [
  { label: 'Signed partner agreement', met: !!c.partnerAgreement },
  { label: 'Clinical rules approved by a named clinician', met: !!c.clinicalApproval },
  { label: 'Server-side sign-in', met: c.serverAuthentication },
  { label: 'Server-side access control', met: c.serverAccessControl },
  { label: 'Encrypted transport and storage', met: c.encryptedTransportAndStorage },
];

export const ENVIRONMENTS: Record<EnvironmentId, { label: string; use: string; requirements: (c: DeploymentConfig) => Requirement[] }> = {
  DEMONSTRATION: { label: 'Demonstration', use: 'Synthetic data only. For demos and evaluation.', requirements: () => [] },
  PARTNER_PILOT: { label: 'Partner pilot', use: 'Agreed partners, supervised, alongside existing phone procedures.', requirements: pilot },
  PRODUCTION: {
    label: 'Production', use: 'Live operational use.',
    requirements: (c) => [
      ...pilot(c),
      { label: 'Hospital readiness feed connected', met: !!c.hospitalFeed },
      { label: 'Ambulance location feed connected', met: !!c.vehicleLocationFeed },
      { label: 'Authorised telephony provider', met: !!c.telephony },
      { label: 'Tamper-evident audit log', met: c.tamperEvidentAudit },
      { label: 'Independent security test passed', met: !!c.securityTest },
    ],
  },
};

export const unmet = (id: EnvironmentId, c: DeploymentConfig) => ENVIRONMENTS[id].requirements(c).filter((r) => !r.met).map((r) => r.label);

/** Falls back to Demonstration when the requested environment is missing any requirement. */
export function resolveEnvironment(c: DeploymentConfig = DEPLOYMENT): { id: EnvironmentId; label: string; blocked: string[] } {
  const blocked = unmet(c.requested, c);
  const id = blocked.length ? 'DEMONSTRATION' : c.requested;
  return { id, label: ENVIRONMENTS[id].label, blocked };
}

/** Where each kind of information comes from in this build. Shown on screen and printed in every report. */
export const PROVENANCE: { item: string; source: string; basis: string }[] = [
  { item: 'Hospitals and capabilities', source: 'Fictional records in the app', basis: 'Synthetic' },
  { item: 'Patients and incidents', source: 'Entered during the demo, or sample data', basis: 'Synthetic' },
  { item: 'Hospital answers', source: 'Buttons pressed by a demo user or a script', basis: 'Synthetic' },
  { item: 'Readiness', source: 'Demo formula from the last synthetic report', basis: 'Estimated' },
  { item: 'Travel times', source: 'Straight-line distance on an invented grid', basis: 'Estimated' },
  { item: 'Calls', source: 'Simulated in the app. No phone rings', basis: 'Simulated' },
  { item: 'Event times', source: 'Simulated clock', basis: 'Recorded in the demo' },
];
