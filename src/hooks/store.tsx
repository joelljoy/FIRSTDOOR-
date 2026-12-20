import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { demoWorld } from '../data/demo';
import { upgradeWorld } from '../data/seed';
import type { Viewer } from '../features/access/access';
import { coordinate } from '../features/coordination/coordinator';
import { OPEN } from '../features/matching/engine';
import type { Command, Role, World } from '../types';

/**
 * Demo store. The world lives in localStorage, so a crew tab and a hospital tab on the same
 * computer share one state. This is persistence for a demonstration, not a secure data store.
 */
const KEY = 'firstdoor.demo.v1';
const ROLE_KEY = 'firstdoor.role.v1';
const DESK_KEY = 'firstdoor.desk.v1';
/** After this long without an open tab the clock resumes where it stopped. */
const IDLE_MS = 10_000;

interface Clock { simAt: number; realAt: number; speed: number; running: boolean }
interface Saved { world: World; clock: Clock }

const simTime = (c: Clock, real = Date.now()) => (c.running ? c.simAt + (real - c.realAt) * c.speed : c.simAt);
const fresh = (world: World = demoWorld()): Saved => ({ world, clock: { simAt: world.now, realAt: Date.now(), speed: 1, running: true } });

const stored = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };

/** Every screen relies on these lists and links. Anything else in storage is damaged. */
function isSound({ world: w, clock: c }: Saved): boolean {
  const lists = [w.hospitals, w.incidents, w.requests, w.events] as unknown[];
  if (!lists.every((l) => Array.isArray(l) && l.every((x) => x !== null && typeof x === 'object'))) return false;
  if (![w.now, c.simAt, c.realAt, c.speed].every(Number.isFinite)) return false;
  const hospitals = new Set(w.hospitals.map((h) => h.id)), incidents = new Set(w.incidents.map((i) => i.id));
  return w.incidents.every((i) => hospitals.has(i.destinationId)) && w.requests.every((r) => hospitals.has(r.hospitalId) && incidents.has(r.incidentId));
}
function read(): Saved | null {
  try {
    const s = JSON.parse(stored() ?? '') as Saved;
    return isSound(s) ? { ...s, world: upgradeWorld(s.world) } : null;
  } catch { return null; }
}
/** False when the browser refuses, because storage is full or blocked. */
function write(s: Saved): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; }
}
/** Role and desk for this tab only. If the browser blocks this storage, they last until reload. */
const session = {
  get: (k: string): string | null => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* Blocked. */ } },
};

/** Moves the world to the present. Re-anchors the clock so idle time is not replayed. */
function catchUp(s: Saved): Saved {
  const real = Date.now();
  const idle = s.clock.running && real - s.clock.realAt > IDLE_MS;
  const time = Math.floor(idle ? s.clock.simAt : simTime(s.clock, real));
  const world = time > s.world.now ? coordinate(s.world, { type: 'ADVANCE_TO', time }).world : s.world;
  return { world, clock: { ...s.clock, simAt: Math.max(time, world.now), realAt: real } };
}

interface Store {
  world: World;
  clock: Clock;
  role: Role;
  setRole: (r: Role) => void;
  /** Role plus, for a hospital desk, which hospital. Reports and the copilot are limited by it. */
  viewer: Viewer;
  setDesk: (hospitalId: string) => void;
  /** Runs a command. Returns an error message when the coordinator refuses it. */
  run: (c: Command) => string | undefined;
  notice: { text: string; tone: 'error' | 'ok' } | null;
  notify: (text: string, tone?: 'error' | 'ok') => void;
  dismiss: () => void;
  setSpeed: (n: number) => void;
  setRunning: (b: boolean) => void;
  skip: (seconds: number) => void;
  replaceWorld: (w?: World) => void;
  /** This tab's changes are not reaching browser storage, so other tabs cannot see them. */
  unsaved: boolean;
}
const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<Saved>(() => catchUp(read() ?? fresh()));
  const [role, setRoleState] = useState<Role>(() => {
    const r = session.get(ROLE_KEY);
    return r === 'CREW' || r === 'HOSPITAL' ? r : 'CONTROL';
  });
  const [deskId, setDeskState] = useState(() => {
    const s = session.get(DESK_KEY), w = saved.world;
    return w.hospitals.some((h) => h.id === s) ? s! : w.hospitals.find((h) => w.requests.some((r) => r.hospitalId === h.id && OPEN.includes(r.state)))?.id ?? 'SIM-01';
  });
  const [notice, setNotice] = useState<Store['notice']>(() => (stored() && !read() ? { text: 'The saved demo data could not be read, so the starting data was loaded.', tone: 'error' } : null));
  const memory = useRef(saved);
  const [unsaved, setUnsaved] = useState(false);
  /** While saving fails: what storage held when it first failed. Undefined while saving works. */
  const stuckAt = useRef<string | null | undefined>(undefined);

  /** Reads the newest state first, so two tabs do not overwrite each other. */
  const change = useCallback((f: (s: Saved) => Saved) => {
    const alone = stuckAt.current !== undefined, before = stored();
    // While saving fails, storage is older than this tab, so reading it back would undo the person's work.
    const next = f(catchUp((alone ? null : read()) ?? memory.current));
    memory.current = next;
    // Try again only if no other tab has saved since. Otherwise this tab would overwrite newer work.
    const ok = (!alone || before === stuckAt.current) && write(next);
    if (ok) stuckAt.current = undefined; else if (!alone) stuckAt.current = before;
    setUnsaved(!ok);
    setSaved(next);
  }, []);

  useEffect(() => {
    change((s) => s);
    const id = setInterval(() => change((s) => s), 1000);
    const onStorage = (e: StorageEvent) => {
      const s = e.key === KEY && stuckAt.current === undefined ? read() : null;
      if (s) { memory.current = s; setSaved(s); }
    };
    window.addEventListener('storage', onStorage);
    return () => { clearInterval(id); window.removeEventListener('storage', onStorage); };
  }, [change]);

  const notify = useCallback((text: string, tone: 'error' | 'ok' = 'ok') => setNotice({ text, tone }), []);
  useEffect(() => {
    if (!notice || notice.tone === 'error') return;
    const id = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(id);
  }, [notice]);

  const value = useMemo<Store>(() => ({
    unsaved, world: saved.world, clock: saved.clock, role, notice, notify, viewer: { role, hospitalId: deskId },
    setDesk: (id) => { session.set(DESK_KEY, id); setDeskState(id); },
    dismiss: () => setNotice(null),
    setRole: (r) => { session.set(ROLE_KEY, r); setRoleState(r); setNotice(null); },
    run: (c) => {
      let error: string | undefined;
      change((s) => { const r = coordinate(s.world, c); error = r.error; return { ...s, world: r.world }; });
      if (error) setNotice({ text: error, tone: 'error' });
      return error;
    },
    setSpeed: (speed) => change((s) => ({ ...s, clock: { ...s.clock, speed } })),
    setRunning: (running) => change((s) => ({ ...s, clock: { ...s.clock, running } })),
    skip: (seconds) => change((s) => {
      const time = s.world.now + seconds * 1000;
      return { world: coordinate(s.world, { type: 'ADVANCE_TO', time }).world, clock: { ...s.clock, simAt: time } };
    }),
    replaceWorld: (w) => change(() => fresh(w)),
  }), [saved, unsaved, role, deskId, notice, notify, change]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore needs StoreProvider');
  return s;
}
