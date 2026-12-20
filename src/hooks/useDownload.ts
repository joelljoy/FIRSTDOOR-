import { useState } from 'react';
import type { ReportType } from '../features/access/access';
import { buildReport, type Params } from '../features/reports/build';
import { toCsv, toPdf } from '../features/reports/write';
import { useStore } from './store';

/** Builds a report for the current viewer, saves it as a file, then records it in the log. */
export function useDownload() {
  const { world, viewer, run, notify } = useStore();
  const [busy, setBusy] = useState<ReportType | null>(null);
  const download = async (type: ReportType, params: Params = {}) => {
    setBusy(type);
    try {
      const r = buildReport(world, viewer, type, params, Date.now()), csv = r.filename.endsWith('.csv');
      const blob = csv ? new Blob([toCsv(r)], { type: 'text/csv;charset=utf-8' }) : new Blob([(await toPdf(r)) as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = r.filename; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      run({ type: 'LOG_REPORT', reportId: r.id, title: r.title, incidentId: params.incidentId ?? null, hospitalId: viewer.role === 'HOSPITAL' ? viewer.hospitalId : params.hospitalId ?? null, by: viewer.role });
      notify(`${r.title} downloaded as ${r.filename}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The report could not be made.', 'error');
    } finally { setBusy(null); }
  };
  return { download, busy };
}
