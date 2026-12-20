export type Capability =
  | 'ED_STABILISE' | 'CATH_LAB' | 'CARDIOLOGY' | 'ICU' | 'CT' | 'STROKE_TEAM'
  | 'TRAUMA_SURGERY' | 'BLOOD_BANK' | 'OBSTETRICS' | 'OBSTETRIC_THEATRE';

/** CONFIRMED means verified inside the simulation. UNCONFIRMED never qualifies a hospital. */
export type CapabilityStatus = 'CONFIRMED' | 'UNCONFIRMED' | 'ABSENT';
export type Category = 'CARDIAC' | 'STROKE' | 'TRAUMA' | 'OBSTETRIC' | 'UNSURE';
export type Stability = 'STABLE' | 'UNSTABLE';
export type ReadinessLevel = 'READY' | 'LIMITED' | 'NOT_READY' | 'UNKNOWN';

export type RequestState =
  | 'REQUEST_SENT' | 'REQUEST_RECEIVED' | 'ACKNOWLEDGED' | 'ACCEPTED' | 'REJECTED' | 'TIMEOUT'
  | 'RESERVATION_CONFIRMED' | 'RESERVATION_RELEASED' | 'CAPACITY_CHANGED' | 'PATIENT_ARRIVED';

export type Reason = 'NO_SPECIALIST' | 'NO_ICU_BED' | 'EQUIPMENT_DOWN' | 'OVERWHELMED' | 'OTHER';
export type Role = 'CONTROL' | 'CREW' | 'HOSPITAL';
/** Who performed an action. Demonstration only: nothing here is authenticated. */
export type Actor = Role | 'SYSTEM';

/** Schematic coordinates. One unit is one minute of simulated driving. */
export interface Point { x: number; y: number }

export interface Readiness {
  level: ReadinessLevel;
  reportedAt: number | null;
  source: string;
  /** Set while a "not ready" report has been followed only by "unknown". */
  notReadyAt?: number;
  /** When the hospital reported "unknown". */
  unknownAt?: number;
}

export type Shift = 'DAY' | 'NIGHT';
/** Room for patients. Never worked out from capability, and never the other way round. */
export type CapacityLevel = 'SPACE' | 'TIGHT' | 'FULL' | 'UNKNOWN';
export interface ShiftDeclaration { declaredAt: number | null; source: string; notCovered: Capability[] }
export interface Restriction { id: string; capability: Capability; reason: string; from: number; until: number; endedAt: number | null }

export interface Hospital {
  id: string;
  name: string;
  area: string;
  at: Point;
  capabilities: Partial<Record<Capability, CapabilityStatus>>;
  readiness: Readiness;
  dutyContact: string;
  /** False simulates a request channel that nobody is receiving. */
  channelOnline: boolean;
  /** Simulation switch: whether a simulated call is picked up. */
  phoneAnswered: boolean;
  shifts: Record<Shift, ShiftDeclaration>;
  restrictions: Restriction[];
  /** fullAt is set while a "no space" report has been followed only by "unknown". */
  capacity: { level: CapacityLevel; reportedAt: number | null; source: string; fullAt?: number; unknownAt?: number };
}

export type ReviewCause = 'WITHDRAWN' | 'REJECTED' | 'DETERIORATED' | 'EXPIRED' | 'RESTRICTED' | 'NO_SPACE' | 'NOT_READY';

export interface Incident {
  id: string;
  ambulanceId: string;
  category: Category;
  required: Capability[];
  stability: Stability;
  ageBand: string;
  zone: string;
  position: Point;
  status: 'ACTIVE' | 'ARRIVED' | 'CLOSED';
  /** Stored here, independently of every hospital request. */
  destinationId: string;
  destinationSource: 'SYSTEM_FALLBACK' | 'CREW' | 'CONTROL';
  /** Set when something changed and a person should look at the destination. */
  review: { cause: ReviewCause; at: number; hospitalId: string } | null;
  createdAt: number;
  arrivedAt: number | null;
  /** Set when the patient arrived at a hospital that was not the destination. Who recorded it. */
  recordedAtArrivalBy?: Actor;
}

export interface Transition { state: RequestState; at: number; by: Actor; explicitYes: boolean }

export interface HospitalRequest {
  id: string;
  incidentId: string;
  hospitalId: string;
  attempt: number;
  state: RequestState;
  sentAt: number;
  respondBy: number;
  /** A commitment always has an expiry. */
  holdUntil: number | null;
  noUntil: number | null;
  reason: Reason | null;
  late: boolean;
  /** When the hospital explicitly confirmed it will take this patient although it reports no space. */
  aboveCapacityAt?: number;
  /** The hospital reported it is not ready after saying yes, and has not since reported otherwise. */
  notReadySince?: number;
  history: Transition[];
}

export type EventType =
  | 'INCIDENT_CREATED' | 'REQUEST_SENT' | 'REQUEST_RECEIVED' | 'ACKNOWLEDGED' | 'ACCEPTED' | 'REJECTED'
  | 'TIMEOUT' | 'WITHDRAWN' | 'DESTINATION_SET' | 'DESTINATION_CONFIRMED' | 'DESTINATION_RELEASED' | 'LATE_RESPONSE'
  | 'DETERIORATION' | 'REASSESSMENT' | 'ARRIVAL' | 'INCIDENT_CLOSED' | 'READINESS_UPDATED'
  | 'ESCALATION' | 'CALL_SIMULATED' | 'ESCALATION_ACK' | 'ESCALATION_CLOSED' | 'HANDOVER_SENT' | 'HANDOVER_ACK'
  | 'RESTRICTION' | 'CAPACITY_EXCEPTION' | 'REPORT_GENERATED' | 'SETTINGS_CHANGED';

/** Demonstration values. Not clinically validated. */
export interface EscalationPolicy {
  enabled: boolean;
  ackDeadlineSec: number;
  decisionDeadlineSec: number;
  cooldownSec: number;
  maxCallAttempts: number;
  smsEnabled: boolean;
}
export interface EscalationAttempt {
  n: number;
  channel: 'IN_APP' | 'CONTROL_ROOM' | 'SMS' | 'VOICE';
  at: number;
  outcome: 'RAISED' | 'NO_ANSWER' | 'ANSWERED_NO_DECISION' | 'NOT_CONFIGURED';
  /** The type allows nothing else: this build cannot record a real call. */
  simulated: true;
  text: string;
}
export interface Escalation {
  requestId: string;
  incidentId: string;
  hospitalId: string;
  status: 'WAITING' | 'ACTIVE' | 'HANDLED' | 'CANCELLED' | 'EXHAUSTED';
  phase: 'ACKNOWLEDGEMENT' | 'DECISION';
  nextAt: number | null;
  attempts: EscalationAttempt[];
  /** Copied when the request is sent, so later setting changes do not rewrite history. */
  policy: EscalationPolicy;
  closedAt: number | null;
  closeReason: string | null;
  handledAt: number | null;
}

export interface AtmistData {
  mechanism: string;
  findings: string[];
  treatments: string[];
  signs: { heartRate: number | null; systolic: number | null; respiratoryRate: number | null; oxygen: number | null; gcs: number | null };
}
export interface Handover {
  id: string;
  incidentId: string;
  hospitalId: string;
  revision: number;
  data: AtmistData;
  sentAt: number;
  by: Actor;
  /** The hospital has read it. Says nothing about accepting the patient. */
  acknowledgedAt: number | null;
}

export interface LogEvent {
  seq: number;
  at: number;
  type: EventType;
  incidentId: string | null;
  hospitalId: string | null;
  actor: Actor;
  text: string;
}

/** All in simulated seconds. */
export interface Settings {
  receiptSec: number;
  responseTimeoutSec: number;
  offerExpirySec: number;
  confirmedGraceSec: number;
  noHoldSec: number;
  escalation: EscalationPolicy;
}

export interface World {
  now: number;
  seq: number;
  hospitals: Hospital[];
  incidents: Incident[];
  requests: HospitalRequest[];
  events: LogEvent[];
  settings: Settings;
  escalations: Escalation[];
  handovers: Handover[];
}

export type Command =
  | { type: 'CREATE_INCIDENT'; ambulanceId: string; category: Category; required: Capability[]; stability: Stability; ageBand: string; zone: string; by: Actor }
  | { type: 'SEND_REQUEST'; incidentId: string; hospitalId: string; by: Actor }
  | { type: 'ACKNOWLEDGE'; requestId: string }
  /** expectedLoad: how many other committed patients the hospital user could see when answering. */
  | { type: 'ACCEPT'; requestId: string; expectedLoad: number; aboveCapacity?: boolean }
  | { type: 'REJECT'; requestId: string; reason: Reason }
  | { type: 'WITHDRAW'; requestId: string; reason: Reason; confirmed: boolean }
  /** seen: the reasons on screen when the person confirmed. An override does not cover any other reason. */
  | { type: 'CHOOSE_DESTINATION'; incidentId: string; hospitalId: string; by: 'CREW' | 'CONTROL'; override?: boolean; seen?: string[] }
  | { type: 'KEEP_DESTINATION'; incidentId: string; by: 'CREW' | 'CONTROL'; override?: boolean; seen?: string[] }
  | { type: 'DETERIORATE'; incidentId: string; by: Actor }
  | { type: 'ARRIVE'; incidentId: string; hospitalId: string; by: Actor }
  | { type: 'CLOSE_INCIDENT'; incidentId: string; by: Actor }
  | { type: 'UPDATE_READINESS'; hospitalId: string; level: ReadinessLevel }
  | { type: 'SET_CHANNEL'; hospitalId: string; online: boolean }
  | { type: 'CONFIRM_ABOVE_CAPACITY'; requestId: string }
  | { type: 'SET_PHONE'; hospitalId: string; answered: boolean }
  | { type: 'UPDATE_SETTINGS'; settings: Partial<Settings> }
  | { type: 'TAKE_OVER_ESCALATION'; requestId: string }
  | { type: 'SEND_HANDOVER'; incidentId: string; data: AtmistData; by: Actor }
  | { type: 'ACK_HANDOVER'; handoverId: string }
  | { type: 'DECLARE_SHIFT'; hospitalId: string; shift: Shift; notCovered: Capability[] }
  | { type: 'REPORT_CAPACITY'; hospitalId: string; level: CapacityLevel }
  | { type: 'ADD_RESTRICTION'; hospitalId: string; capability: Capability; reason: string; minutes: number }
  | { type: 'END_RESTRICTION'; hospitalId: string; restrictionId: string }
  | { type: 'LOG_REPORT'; reportId: string; title: string; incidentId: string | null; hospitalId: string | null; by: Actor }
  | { type: 'ADVANCE_TO'; time: number };

export interface Result { world: World; error?: string }
