import { coordinate } from '../features/coordination/coordinator';
import type { Command, World } from '../types';
import { CATEGORY_RULES, SIM_START, emptyWorld } from './seed';

/** Starting workspace: built by running real commands, so the sample data obeys every rule. */
export function demoWorld(): World {
  const at = (sec: number): Command => ({ type: 'ADVANCE_TO', time: SIM_START + sec * 1000 });
  const commands: Command[] = [
    { type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-12', category: 'STROKE', required: CATEGORY_RULES.STROKE.required, stability: 'STABLE', ageBand: '70 or over', zone: 'Harbour zone', by: 'CREW' },
    { type: 'SEND_REQUEST', incidentId: 'INC-1001', hospitalId: 'SIM-01', by: 'CREW' },
    at(20),
    { type: 'ACKNOWLEDGE', requestId: 'INC-1001/SIM-01/1' },
    at(40),
    { type: 'ACCEPT', requestId: 'INC-1001/SIM-01/1', expectedLoad: 0 },
    at(50),
    { type: 'CHOOSE_DESTINATION', incidentId: 'INC-1001', hospitalId: 'SIM-01', by: 'CREW' },
    at(60),
    { type: 'CREATE_INCIDENT', ambulanceId: 'SIM-AMB-14', category: 'TRAUMA', required: CATEGORY_RULES.TRAUMA.required, stability: 'STABLE', ageBand: '18 to 49', zone: 'North zone', by: 'CREW' },
    { type: 'SEND_REQUEST', incidentId: 'INC-1002', hospitalId: 'SIM-04', by: 'CREW' },
    { type: 'SEND_REQUEST', incidentId: 'INC-1002', hospitalId: 'SIM-02', by: 'CREW' },
    at(75),
    { type: 'REJECT', requestId: 'INC-1002/SIM-04/1', reason: 'NO_SPECIALIST' },
    at(80),
  ];
  return commands.reduce((w, c) => {
    const r = coordinate(w, c);
    if (r.error) throw new Error(`Demo data: ${r.error}`);
    return r.world;
  }, emptyWorld());
}
