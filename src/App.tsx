import { useEffect, useState } from 'react';
import { Notice, PageHeader } from './components/ui';
import { useStore } from './hooks/store';
import { HOME, PAGES, Shell, allowed, type PageId } from './layouts/Shell';
import { ActiveIncidents } from './pages/ActiveIncidents';
import { AmbulanceConsole } from './pages/AmbulanceConsole';
import { History } from './pages/History';
import { HospitalDesk } from './pages/HospitalDesk';
import { Overview } from './pages/Overview';
import { Registry } from './pages/Registry';
import { Reports } from './pages/Reports';
import { Safety } from './pages/Safety';
import { Simulator } from './pages/Simulator';
import { ROLE } from './utils/format';

/** Routes look like #/ambulance/INC-1001. Hash routing works from any static host or folder. */
function parse(): { page: PageId | null; id?: string } {
  const [page, id] = location.hash.replace(/^#\/?/, '').split('/');
  let one: string | undefined;
  try { one = id ? decodeURIComponent(id) : undefined; } catch { /* Malformed address: open the page without choosing an incident. */ }
  return { page: PAGES.find((p) => p.id === page)?.id ?? null, id: one };
}

export function App() {
  const { role } = useStore();
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const page = route.page ?? HOME[role];
  const go = (p: PageId, id?: string) => { location.hash = `/${p}${id ? `/${id}` : ''}`; };
  const label = PAGES.find((p) => p.id === page)!.label;
  useEffect(() => { document.title = `${label} | FirstDoor (simulation)`; }, [label]);

  return (
    <Shell page={page} go={go}>
      {!allowed(page, role) ? (
        <>
          <PageHeader title={label} />
          <Notice tone="info" title={`Not available to ${ROLE[role]}`}>
            <p>Each demo role shows only what it needs. This limits the view in this browser and is not a security control. Use the demo role menu above to switch to {PAGES.find((p) => p.id === page)!.roles.map((r) => ROLE[r]).join(' or ')}.</p>
          </Notice>
        </>
      ) : page === 'overview' ? <Overview go={go} />
        : page === 'incidents' ? <ActiveIncidents go={go} />
        : page === 'ambulance' ? <AmbulanceConsole id={route.id} go={go} />
        : page === 'hospital' ? <HospitalDesk />
        : page === 'registry' ? <Registry />
        : page === 'history' ? <History />
        : page === 'reports' ? <Reports />
        : page === 'simulator' ? <Simulator go={go} />
        : <Safety />}
    </Shell>
  );
}
