/**
 * Regression checks that need real clicks. Uses the installed Chrome and no extra packages.
 *   npm run build && npm run preview      (in one terminal)
 *   npm run test:browser                  (in another)
 * Optional: CHROME=path to Chrome, and a base address as the first argument.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:5181/';
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'firstdoor-'))}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const ws = await new Promise((res, rej) => {
  let b = ''; chrome.stderr.on('data', (d) => { b += d; const m = b.match(/ws:\/\/\S+/); if (m) res(new WebSocket(m[0])); });
  chrome.on('error', rej); chrome.on('exit', () => rej(new Error('Chrome closed early')));
});
await new Promise((r) => { ws.onopen = r; });
let n = 0, failed = 0, visits = 0;
const wait = new Map(), errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { const p = wait.get(m.id); wait.delete(m.id); if (m.error) p[1](new Error(m.error.message)); else p[0](m.result); }
  else if (m.method === 'Runtime.exceptionThrown' || (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')) errors.push(JSON.stringify(m.params).slice(0, 300));
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { wait.set(++n, [res, rej]); ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELP = `const sleep=ms=>new Promise(r=>setTimeout(r,ms));const world=()=>JSON.parse(localStorage.getItem('firstdoor.demo.v1')).world;
const click=async(re,root=document)=>{const b=[...root.querySelectorAll('button')].find(x=>re.test(x.textContent.trim())&&!x.disabled);if(!b)throw new Error('no button '+re);b.click();await sleep(150)};
const set=async(id,v)=>{const e=document.getElementById(id);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('change',{bubbles:true}));await sleep(150)};
const go=async h=>{location.hash=h;await sleep(250)};const dlg=()=>document.querySelector('dialog[open]');const main=()=>document.getElementById('main').innerText;
const row=(id,re)=>[...document.querySelectorAll('tr')].find(t=>t.innerText.includes(id)&&re.test(t.innerText));
const panel=t=>[...document.querySelectorAll('section')].find(s=>s.querySelector('h2')?.textContent===t);`;
async function tab() {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId); await send('Page.enable', {}, sessionId);
  const open = async (method, params) => { await send(method, params, sessionId); for (let i = 0; i < 50; i++) { await sleep(100); const r = await send('Runtime.evaluate', { expression: `!!document.getElementById('main')` }, sessionId).catch(() => null); if (r?.result.value) return; } throw new Error(`Nothing loaded at ${BASE}`); };
  const js = async (code) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${HELP}${code}})()`, awaitPromise: true, returnByValue: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] ?? 'Script error'); return r.result.value; };
  await open('Page.navigate', { url: BASE });
  return { js, reload: async () => open('Page.navigate', { url: BASE + '?' + ++visits + (await js('return location.hash')) }), leave: () => send('Page.navigate', { url: 'about:blank' }, sessionId), cmd: (m, p) => send(m, p, sessionId) };
}
const check = async (label, f) => {
  let pass = false, note = '';
  try { const r = await f(); pass = r === true; if (!pass) note = JSON.stringify(r); } catch (e) { note = e.message; }
  if (!pass) failed++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${label}${note ? `: ${note.slice(0, 260)}` : ''}`);
};

const crew = await tab(), desk = await tab();
const reset = async () => { await crew.js(`localStorage.clear()`); await crew.reload(); await desk.reload(); await crew.js(`await set('role','CREW')`); await desk.js(`await set('role','HOSPITAL')`); };
const at = (h, code) => desk.js(`await set('desk','${h}'); ${code}`);
const capacity = (h, label) => at(h, `await click(/^${label}$/, panel('Report capacity'))`);

try {
  await reset();
  await check('M6: one press on "Report deterioration" records nothing', async () => {
    await crew.js(`await go('/ambulance/INC-1001'); await click(/^Report deterioration$/)`);
    return crew.js(`return world().incidents[0].stability==='STABLE' && !!dlg()`);
  });
  await check('M6: Cancel leaves the patient stable', () => crew.js(`await click(/^Cancel$/,dlg()); return !dlg() && world().incidents[0].stability==='STABLE'`));
  await check('M6: confirming records it and keeps the destination', () => crew.js(`const d=world().incidents[0].destinationId; await click(/^Report deterioration$/); await click(/^Yes, /,dlg()); const i=world().incidents[0]; return i.stability==='UNSTABLE'&&i.review.cause==='DETERIORATED'&&i.destinationId===d`));

  await reset();
  await check('M3: an open override window shows a reason that appears later, and clears the tick', async () => {
    await capacity('SIM-03', 'No space');
    await crew.js(`await go('/ambulance/INC-1001'); await click(/^Override/,row('SIM-03',/Override/)); dlg().querySelector('input').click(); await sleep(100)`);
    await at('SIM-03', `await set('rcap','STROKE_TEAM'); await click(/^Add restriction$/)`);
    return crew.js(`await sleep(400); const t=dlg().innerText,ok=/Temporarily restricted: Stroke team/.test(t)&&!dlg().querySelector('input').checked&&[...dlg().querySelectorAll('button')].find(b=>/^Confirm/.test(b.textContent)).disabled; return ok||t`);
  });
  await check('M3: confirming again records both reasons', () => crew.js(`dlg().querySelector('input').click(); await sleep(100); await click(/^Confirm SIM-03/,dlg()); const e=world().events.at(-1).text; return (world().incidents[0].destinationId==='SIM-03'&&/Stroke team/.test(e)&&/no space/i.test(e))||e`));

  await reset();
  await check('H1: the crew still sees the deterioration alert after a late yes', async () => {
    await crew.js(`await go('/ambulance/INC-1002'); await click(/^Head to SIM-02/); await click(/^Report deterioration$/); if(dlg())await click(/^Yes, /,dlg());`);
    await at('SIM-02', `await click(/^Accept$/)`);
    return crew.js(`await sleep(400); const i=world().incidents[1]; return (i.review?.cause==='DETERIORATED'&&/Patient deteriorated/.test(document.querySelector('[role=alert]')?.innerText??''))||JSON.stringify(i.review)`);
  });
  await check('H1: the crew can confirm that hospital themselves', () => crew.js(`await click(/^Keep SIM-02$/); if(dlg()){dlg().querySelector('input').click();await sleep(100);await click(/^Confirm/,dlg())} return world().requests.some(r=>r.incidentId==='INC-1002'&&r.hospitalId==='SIM-02'&&r.state==='RESERVATION_CONFIRMED')`));

  await reset();
  await check('H2: "No space" then "Unknown" keeps the alert', async () => {
    await capacity('SIM-01', 'No space'); await capacity('SIM-01', 'Unknown');
    return crew.js(`await go('/ambulance/INC-1001'); const c=document.querySelector('.commit').innerText; return (world().incidents[0].review?.cause==='NO_SPACE'&&/Needs checking/.test(c))||c`);
  });

  await reset();
  await check('H5: handover can be read at the hospital after arrival', async () => {
    await crew.js(`await go('/ambulance/INC-1001'); await click(/^Write handover$/); await click(/^Preview$/); await click(/^Send to/); await click(/^Record arrival$/); await click(/^Record arrival$/,dlg());`);
    return at('SIM-01', `await click(/^Mark as read$/); return world().handovers[0].acknowledgedAt!==null`);
  });
  await check('H5: handover can be sent to a different receiving hospital after arrival', async () => {
    await crew.js(`await go('/ambulance/INC-1002'); await click(/^Write handover$/); await click(/^Preview$/); await click(/^Send to/); await click(/^Record arrival$/); await set('where','SIM-03'); await click(/^Record arrival$/,dlg()); await click(/send to SIM-03/i); await click(/^Preview$/); await click(/^Send to SIM-03/);`);
    return crew.js(`return world().handovers.at(-1).hospitalId==='SIM-03'`);
  });

  // The Copilot strip is only rendered in a narrow window, so this reads it there.
  const strip = (t) => t.js(`await click(/^Ask Copilot$/); const x=document.querySelector('.copilot-strip')?.innerText; await click(/^Close/); return x`);
  const narrow = (t, on) => t.cmd('Emulation.setDeviceMetricsOverride', { width: on ? 900 : 0, height: on ? 900 : 0, deviceScaleFactor: on ? 1 : 0, mobile: false });
  for (const [why, code] of [['reports not ready', `await click(/^Not ready$/)`], ['restricts a needed service', `await set('rcap','STROKE_TEAM'); await click(/^Add restriction$/)`], ['reports no space', `await click(/^No space$/, panel('Report capacity'))`]]) {
    await reset();
    await check(`Status: no screen shows a plain confirmation after the hospital ${why}`, async () => {
      const record = `const r=world().requests.find(r=>r.id==='INC-1001/SIM-01/1'); return r.state+JSON.stringify(r.history)`, was = await crew.js(record);
      await at('SIM-01', code);
      const seen = { desk: await desk.js(`return [...document.querySelectorAll('article')].find(a=>/INC-1001/.test(a.innerText)).innerText`) };
      seen.console = await crew.js(`await go('/ambulance/INC-1001'); await sleep(300); return main()`);
      await crew.js(`await click(/^Keep SIM-01$/); dlg().querySelector('input').click(); await sleep(100); await click(/^Confirm/,dlg())`);
      seen.switcher = await crew.js(`return document.querySelector('.switcher button').innerText`);
      await narrow(crew, true); seen.strip = await strip(crew); await narrow(crew, false);
      await narrow(desk, true); seen.deskStrip = await strip(desk); await narrow(desk, false);
      await crew.js(`await set('role','CONTROL')`);
      for (const p of ['overview', 'incidents']) seen[p] = await crew.js(`await go('/${p}'); return main()`);
      await crew.cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
      const spill = await crew.js(`await go('/overview'); return [...document.querySelectorAll('.tag')].filter(t=>t.closest('dd')&&t.getBoundingClientRect().right>t.closest('dd').getBoundingClientRect().right+1).map(t=>t.innerText)`);
      await crew.js(`await set('role','CREW')`);
      const wrong = Object.entries(seen).filter(([, t]) => !/needs? checking/i.test(t ?? '') || /Confirmed, preparing|Preparing for this patient/.test(t ?? '')).map(([k, t]) => `${k}: ${String(t).slice(0, 120)}`);
      const now = await crew.js(record);
      return (!wrong.length && !spill.length && now === was && now.startsWith('RESERVATION_CONFIRMED')) || [...wrong, spill, now === was];
    });
  }

  const block = `Storage.prototype._set??=Storage.prototype.setItem; Storage.prototype.setItem=function(k,v){if(k==='firstdoor.demo.v1')throw new DOMException('full','QuotaExceededError');return this._set(k,v)};`;
  const unblock = `Storage.prototype.setItem=Storage.prototype._set;`, warned = `/could not save/.test(document.querySelector('.notice-slot').innerText)`;
  const arrive = `await go('/ambulance/INC-1002'); await click(/^Record arrival$/); await click(/^Record arrival$/,dlg());`, arrived = `/Patient arrived at/.test(main())`;
  await reset();
  await check('Storage: a failed save keeps this tab\'s change and warns', () => crew.js(`${block} ${arrive} await sleep(3300); return (${arrived}&&${warned})||[${arrived},${warned}]`));
  await check('Storage: the warning stays after changing role, and the clock keeps running', () => crew.js(`const c=()=>document.querySelector('.clock-time').innerText,a=c(); await set('role','CONTROL'); await set('role','CREW'); await sleep(2200); return ${warned}&&c()!==a`));
  await check('Storage: saving again does not overwrite another tab\'s newer work', async () => {
    await at('SIM-03', `await click(/^Not ready$/)`);
    await crew.js(`${unblock} await sleep(2500)`);
    return crew.js(`const h=world().hospitals.find(x=>x.id==='SIM-03').readiness.level; return (h==='NOT_READY'&&${warned}&&${arrived})||[h,${warned},${arrived}]`);
  });
  await reset();
  await check('Storage: with no other tab, saving recovers and the warning clears', async () => {
    await desk.leave();
    const r = await crew.js(`await go('/ambulance/INC-1002'); ${block} ${arrive} await sleep(1500); const w=${warned}; ${unblock} await sleep(2500); return (w&&!${warned}&&world().incidents[1].status==='ARRIVED')||[w,${warned},world().incidents[1].status]`);
    await desk.reload(); return r;
  });
  await check('Storage: damaged saved data does not give a blank page', async () => {
    await desk.leave();
    await crew.js(`const s=JSON.parse(localStorage.getItem('firstdoor.demo.v1')); delete s.world.events; sessionStorage.setItem('bad',JSON.stringify(s))`);
    const { identifier } = await crew.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `if(sessionStorage.getItem('bad'))localStorage.setItem('firstdoor.demo.v1',sessionStorage.getItem('bad'))` });
    try { await crew.reload(); } finally { await crew.cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
    return crew.js(`sessionStorage.removeItem('bad'); await sleep(1300); return Array.isArray(world().events)&&/could not be read/.test(document.body.innerText)`);
  });
  await check('Address: a malformed link opens the page', async () => { await crew.js(`location.hash='/ambulance/%'`); await crew.reload(); return crew.js(`return document.querySelector('h1').textContent==='Ambulance Console'`); });
  await check('No page errors', async () => errors.length === 0 || errors);
} finally { await send('Browser.close').catch(() => {}); }
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
