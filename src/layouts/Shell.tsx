import { useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Copilot } from '../components/Copilot';
import { EnvironmentBar } from '../components/Environment';
import { Dialog, Icon, type IconName } from '../components/ui';
import { useStore } from '../hooks/store';
import type { Role } from '../types';
import { ROLE, clockTime } from '../utils/format';

export type PageId = 'overview' | 'incidents' | 'ambulance' | 'hospital' | 'registry' | 'history' | 'reports' | 'simulator' | 'safety';
const ALL: Role[] = ['CONTROL', 'CREW', 'HOSPITAL'];
export const PAGES: { id: PageId; label: string; icon: IconName; roles: Role[] }[] = [
  { id: 'overview', label: 'Overview', icon: 'overview', roles: ['CONTROL'] },
  { id: 'incidents', label: 'Active Incidents', icon: 'incidents', roles: ['CONTROL'] },
  { id: 'ambulance', label: 'Ambulance Console', icon: 'ambulance', roles: ['CONTROL', 'CREW'] },
  { id: 'hospital', label: 'Hospital Desk', icon: 'hospital', roles: ['HOSPITAL'] },
  { id: 'registry', label: 'Hospital Registry', icon: 'registry', roles: ALL },
  { id: 'history', label: 'Coordination History', icon: 'history', roles: ['CONTROL'] },
  { id: 'reports', label: 'Reports & Exports', icon: 'reports', roles: ALL },
  { id: 'simulator', label: 'Scenario Simulator', icon: 'simulator', roles: ALL },
  { id: 'safety', label: 'Safety & Security', icon: 'safety', roles: ALL },
];
export const HOME: Record<Role, PageId> = { CONTROL: 'overview', CREW: 'ambulance', HOSPITAL: 'hospital' };
export const allowed = (page: PageId, role: Role) => PAGES.find((p) => p.id === page)!.roles.includes(role);

export function Shell({ page, go, children }: { page: PageId; go: (p: PageId, id?: string) => void; children: ReactNode }) {
  const { world, clock, role, viewer, setRole, setSpeed, setRunning, skip, replaceWorld, notice, dismiss, notify, unsaved } = useStore();
  const [resetting, setResetting] = useState(false);
  const [asking, setAsking] = useState(false);
  const askButton = useRef<HTMLButtonElement>(null);
  const closeCopilot = () => { flushSync(() => setAsking(false)); askButton.current?.focus(); };
  return (
    <div className={asking ? 'shell with-copilot' : 'shell'}>
      <a className="skip-link" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to main content</a>
      <aside className="sidebar">
        <div className="brand"><span>FirstDoor</span><small>Hospital coordination</small></div>
        <nav aria-label="Main">
          {PAGES.map((p) => {
            const open = p.roles.includes(role);
            return (
              <a key={p.id} href={`#/${p.id}`} title={p.label} aria-current={page === p.id ? 'page' : undefined} className={open ? '' : 'locked'}>
                <Icon name={p.icon} /><span>{p.label}</span>
                {!open && <span className="lock"><Icon name="lock" size={13} /><span className="sr">Not available in this role</span></span>}
              </a>
            );
          })}
        </nav>
        <p className="sidebar-foot">Prototype. Fictional hospitals, ambulances and patients.</p>
      </aside>
      <div className="workspace">
        <EnvironmentBar />
        <div className="toolbar">
          <div className="field-inline">
            <label htmlFor="role">Demo role</label>
            <select id="role" aria-describedby="role-note" value={role} onChange={(e) => { const r = e.target.value as Role; setRole(r); if (!allowed(page, r)) go(HOME[r]); }}>
              {ALL.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
            </select>
            <span className="hint" id="role-note">Demonstration only, not a sign-in. Anyone can pick any role.</span>
          </div>
          <div className="clock" role="group" aria-label="Simulated clock">
            <span className="clock-time"><small>Simulated time</small>{clockTime(world.now)}</span>
            <button className="btn btn-small" onClick={() => setRunning(!clock.running)}>{clock.running ? 'Pause clock' : 'Resume clock'}</button>
            <label className="sr" htmlFor="speed">Clock speed</label>
            <select id="speed" value={clock.speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              {[1, 5, 10, 30].map((n) => <option key={n} value={n}>{n}× speed</option>)}
            </select>
            <button className="btn btn-small" onClick={() => skip(60)}>Skip 1 min</button>
            <button className="btn btn-small" onClick={() => setResetting(true)}>Reset demo</button>
            <button className="btn btn-small" ref={askButton} aria-expanded={asking} onClick={() => setAsking(!asking)}>Ask Copilot</button>
          </div>
        </div>
        <div aria-live="polite" className="notice-slot">
          {unsaved && <div className="toast toast-error"><span>This browser could not save the last change. This tab keeps working, but other tabs do not see its changes, and reloading it loses them.</span></div>}
          {notice && <div className={`toast toast-${notice.tone}`}><span>{notice.text}</span><button className="btn btn-small" onClick={dismiss}>Dismiss</button></div>}
        </div>
        <main id="main" tabIndex={-1}>{children}</main>
      </div>
      {asking && <Copilot key={`${role}${viewer.hospitalId}`} go={go} onClose={closeCopilot} />}
      {resetting && (
        <Dialog title="Reset the demo?" onClose={() => setResetting(false)} actions={<>
          <button className="btn btn-danger" onClick={() => { replaceWorld(); setResetting(false); notify('Demo reset to the starting data.'); }}>Reset demo</button>
          <button className="btn" onClick={() => setResetting(false)}>Cancel</button>
        </>}>
          <p>This removes every incident, request and event you created and restores the starting sample data.</p>
        </Dialog>
      )}
    </div>
  );
}
