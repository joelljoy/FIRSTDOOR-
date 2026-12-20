import type { Report } from './build';

export const realTime = (ms: number) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'long', timeZone: 'Asia/Kolkata' }).format(ms);

/** Cells starting with these characters could run as formulas in a spreadsheet. */
const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** Report details are repeated on each row, so the file still opens as one clean table. */
export function toCsv(r: Report): string {
  const s = r.sections[0], estimated = r.type === 'READINESS';
  const head = [...s.head!, 'Report ID', 'Generated', 'Environment', 'Data basis'];
  const tail = [r.id, realTime(r.generatedAt), r.environment, estimated ? 'Synthetic. Readiness % is estimated; other columns are recorded in demo' : 'Synthetic. Recorded in demo; calls are simulated'];
  return '\uFEFF' + [head, ...s.rows!.map((x) => [...x, ...tail])].map((x) => x.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** The built-in PDF fonts lack a few characters. */
const plain = (s: string) => s.replace(/[−–—]/g, '-').replace(/×/g, 'x').replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF]/g, '?');

/** jsPDF is loaded only when a PDF is made. */
export async function toPdf(r: Report): Promise<Uint8Array> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }), W = 210, M = 16, navy: [number, number, number] = [18, 38, 63], grey: [number, number, number] = [82, 96, 109];
  doc.setProperties({ title: `${r.title} ${r.id}`, subject: plain(`${r.environment}. Synthetic data.`), creator: 'FirstDoor prototype' });
  let y = 18;
  const text = (s: string, size: number, opt: { bold?: boolean; color?: [number, number, number]; gap?: number } = {}) => {
    doc.setFont('helvetica', opt.bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...(opt.color ?? [27, 39, 51]));
    for (const line of doc.splitTextToSize(plain(s), W - 2 * M) as string[]) {
      if (y > 274) { doc.addPage(); y = 20; }
      doc.text(line, M, y);
      y += size * 0.45;
    }
    y += opt.gap ?? 0;
  };
  const table = (o: { head?: string[][]; body: string[][]; plainStyle?: boolean }) => {
    const last = (o.head?.[0] ?? []).length - 1, basis = o.head?.[0][last] === 'Basis';
    autoTable(doc, {
      startY: y, margin: { left: M, right: M, top: 20, bottom: 20 }, head: o.head?.map((x) => x.map(plain)), body: o.body.map((x) => x.map(plain)), theme: 'plain', rowPageBreak: 'avoid',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: { top: 1.6, bottom: 1.6, left: 1.5, right: 1.5 }, textColor: [27, 39, 51], lineColor: [207, 214, 221], lineWidth: { bottom: 0.2 }, overflow: 'linebreak' },
      headStyles: { fontStyle: 'bold', fillColor: [238, 241, 244], textColor: [61, 74, 87] },
      columnStyles: o.plainStyle ? { 0: { cellWidth: 42, textColor: grey } } : basis ? { [last]: { cellWidth: 30, textColor: grey } } : {},
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  };

  doc.setFillColor(...navy).rect(0, 0, W, 5, 'F');
  text('FirstDoor', 10, { bold: true, color: navy, gap: 3 });
  text(r.title, 20, { bold: true, color: navy });
  text(r.subject, 11, { color: grey, gap: 2 });
  doc.setFillColor(253, 241, 216).setDrawColor(185, 127, 20).rect(M, y - 2, W - 2 * M, 14, 'FD');
  doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(77, 47, 0).text(plain(`${r.environment.toUpperCase()}: SYNTHETIC DATA. NOT FOR PATIENT CARE.`), M + 3, y + 3.5);
  doc.setFont('helvetica', 'normal').setFontSize(9).text('Hospitals, patients, readiness, answers and travel times are fictional.', M + 3, y + 8.5);
  y += 17;
  table({ plainStyle: true, body: [['Report ID', r.id], ['Generated', realTime(r.generatedAt)], ['Simulated time', new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(r.simulatedAt)], ['Environment', r.environment], ['Prepared for', `${r.preparedFor} (demo role, not a signed-in user)`],
    ['How to read "Basis"', 'Recorded in demo: entered or logged in this session. Estimated: worked out by a demo formula. Simulated: produced by the simulation; nothing real happened.']] });
  for (const s of r.sections) {
    // Keep a heading with the start of its table.
    if (y > 245) { doc.addPage(); y = 20; }
    text(s.heading, 13, { bold: true, color: navy, gap: 1 });
    if (s.note) text(s.note, 9, { color: grey, gap: 1 });
    if (s.lines) text(s.lines.join('\n'), 10, { gap: 3 });
    if (s.head) { if (s.rows?.length) table({ head: [s.head], body: s.rows }); else text('Nothing recorded.', 10, { color: grey, gap: 5 }); }
    else y += 3;
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i).setFont('helvetica', 'normal').setFontSize(8).setTextColor(...grey);
    doc.text(plain(`${r.id}   ${r.environment}, synthetic data`), M, 289);
    doc.text(`Page ${i} of ${pages}`, W - M, 289, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
