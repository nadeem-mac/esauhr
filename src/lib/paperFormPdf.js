// =============================================================================
// paperFormPdf.js — print-and-sign forms for the "Paste staff email" flow.
//
// One clean A4 layout for the three forms HR sends back to staff after
// pasting their email: Leave application, Permission request, Rejoining
// report. Built for paper: no QR code, no "Generated on" stamp, no
// "approved at" timestamps under the signature boxes (they are signed by
// hand). The layout fills the whole page: rows grow and the signature
// boxes get taller until the content reaches the bottom margin, so it
// prints edge to edge on A4.
//
// Content is only what matters for each form. The reason shown is the
// staff member's own reason (the portal's "Manual entry · ..." prefix is
// stripped).
// =============================================================================

import {
  newPdf, loadLogoDataUrl, drawText, drawRect, drawLine,
  C, PAGE_W, PAGE_H, MARGIN_X, CONTENT_W,
  DEPT_NAMES, LOC_NAMES, CEO_NAME, CEO_TITLE_EN, HR_DEFAULT,
  fmtDateLong, fmtDateShort, shortRef,
} from './formCore.js';

const TOP = 10;
const BOTTOM = 10;

const LEAVE_POLICY = [
  'Annual leave: 21 calendar days per year after 1 year of service; 30 days after 5 years.',
  'Annual leave should be requested at least 14 days in advance.',
  'Sick leave needs a valid medical certificate (Sehhaty).',
];
const PERMISSION_POLICY = [
  'Each staff can take up to 3 permissions a month (late arrival or early leaving combined).',
  'Each permission can be up to 60 minutes.',
  'Ask at least 24 hours ahead where possible; urgent ones need your manager\'s approval first.',
];
const REJOIN_POLICY = [
  'Please submit this report on your first working day back.',
  'Days not covered by approved leave are recorded as absence.',
];

// Strip the portal's "Manual entry · email received DD MMM YYYY · " prefix
// and any trailing revision notes so the paper shows the staff's reason.
function cleanReason(r) {
  let s = String(r || '');
  s = s.replace(/^Manual entry\s*·\s*/i, '').replace(/^email received [^·]*·\s*/i, '');
  s = s.replace(/\s*·\s*Contact during leave:.*$/i, '');
  return s.trim() || '-';
}
function contactOf(r) {
  const m = String(r || '').match(/Contact during leave:\s*([^·]+)/i);
  return m ? m[1].trim() : '';
}
function revisedNote(r) {
  const m = String(r || '').match(/Revised ([^(]+)\(was ([^)]+)\)/i);
  return m ? `Revised ${m[1].trim()} (was ${m[2].trim()})` : '';
}
const dept = (d) => d ? `${d}${DEPT_NAMES[d] ? ' - ' + DEPT_NAMES[d] : ''}` : '-';
const loc = (l) => l ? (LOC_NAMES[l] || l) : '-';

// Lays out sections; `k` stretches row heights and gaps to fill the page.
function layout(pdf, spec, k, draw) {
  let y = TOP;
  // Header
  const hh = 26;
  if (draw) {
    if (spec.logoUrl) { try { pdf.addImage(spec.logoUrl, 'JPEG', MARGIN_X, y, 22, 22); } catch {} }
    drawText(pdf, 'EVERGREEN LINE', MARGIN_X + 26, y + 8, { size: 16, color: C.brand, style: 'bold' });
    drawText(pdf, 'Evergreen Shipping Agency Saudi Co. (L.L.C)', MARGIN_X + 26, y + 13.5, { size: 9, color: C.text, style: 'italic' });
    drawText(pdf, 'ESAU · SADMN SUP / HR Department', MARGIN_X + 26, y + 18, { size: 8.5, color: C.text });
    const rx = PAGE_W - MARGIN_X;
    drawText(pdf, 'DATE', rx, y + 5, { size: 7, color: C.text, style: 'bold', align: 'right' });
    drawText(pdf, fmtDateShort(new Date().toISOString()), rx, y + 10, { size: 11, color: C.text, style: 'bold', align: 'right' });
    drawText(pdf, 'REFERENCE', rx, y + 16, { size: 7, color: C.text, style: 'bold', align: 'right' });
    drawText(pdf, spec.ref, rx, y + 21, { size: 11, color: C.text, style: 'bold', font: 'courier', align: 'right' });
    drawLine(pdf, MARGIN_X, y + hh, MARGIN_X + CONTENT_W, y + hh, { color: C.brand, width: 0.6 });
  }
  y += hh + 6 * k;
  // Title
  if (draw) {
    drawText(pdf, spec.title, PAGE_W / 2, y + 6, { size: 19, color: C.brand, style: 'bold', align: 'center' });
    if (spec.subtitle) drawText(pdf, spec.subtitle, PAGE_W / 2, y + 12, { size: 9.5, color: C.text, style: 'italic', align: 'center' });
  }
  y += (spec.subtitle ? 16 : 11) + 4 * k;

  for (const sec of spec.sections) {
    const sh = 7.5;
    if (draw) {
      drawRect(pdf, MARGIN_X, y, CONTENT_W, sh, { fill: C.accent });
      drawRect(pdf, MARGIN_X, y, 2.2, sh, { fill: C.brand });
      drawText(pdf, sec.title, MARGIN_X + 7, y + 5.2, { size: 10.5, color: C.brand, style: 'bold' });
    }
    y += sh;
    if (sec.rows) {
      const labelW = 58, valueW = CONTENT_W - labelW - 6;
      for (const [label, value, bold] of sec.rows) {
        pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(11);
        const lines = pdf.splitTextToSize(String(value ?? '-'), valueW);
        const rowH = Math.max(8.5 * k, lines.length * 5 + 3.5 * k);
        if (draw) {
          drawText(pdf, label, MARGIN_X + 3, y + rowH / 2 + 1.4 - (lines.length - 1) * 2.5, { size: 9.5, color: C.text, style: 'bold' });
          pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(11); pdf.setTextColor(...C.text);
          pdf.text(lines, MARGIN_X + labelW + 3, y + rowH / 2 + 1.6 - (lines.length - 1) * 2.5);
          drawLine(pdf, MARGIN_X, y + rowH, MARGIN_X + CONTENT_W, y + rowH, { color: C.border, width: 0.25 });
        }
        y += rowH;
      }
    }
    if (sec.bullets) {
      y += 2 * k;
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9);
      sec.bullets.forEach((b, i) => {
        const lines = pdf.splitTextToSize(b, CONTENT_W - 14);
        if (draw) {
          drawText(pdf, `${i + 1}.`, MARGIN_X + 4, y + 4, { size: 9, color: C.brand, style: 'bold' });
          pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(...C.text);
          pdf.text(lines, MARGIN_X + 11, y + 4);
        }
        y += lines.length * 4.2 + 1.6 * k;
      });
    }
    y += 5 * k;
  }

  // Signatures: fixed at the bottom, height grows with k.
  const cells = spec.signers;
  const sigH = 30 + 12 * (k - 1);
  const sigTitleH = 7.5;
  const sigTop = PAGE_H - BOTTOM - sigH - sigTitleH;
  if (draw) {
    drawRect(pdf, MARGIN_X, sigTop, CONTENT_W, sigTitleH, { fill: C.accent });
    drawRect(pdf, MARGIN_X, sigTop, 2.2, sigTitleH, { fill: C.brand });
    drawText(pdf, 'SIGNATURES', MARGIN_X + 7, sigTop + 5.2, { size: 10.5, color: C.brand, style: 'bold' });
    const top = sigTop + sigTitleH, cw = CONTENT_W / cells.length;
    drawRect(pdf, MARGIN_X, top, CONTENT_W, sigH, { stroke: C.border, strokeWidth: 0.3 });
    cells.forEach((c, i) => {
      const x = MARGIN_X + i * cw, cx = x + cw / 2;
      if (i) drawLine(pdf, x, top, x, top + sigH, { color: C.border, width: 0.3 });
      drawText(pdf, c.role, cx, top + 5, { size: 8, color: C.text, style: 'bold', align: 'center' });
      const lineY = top + sigH - 12;
      drawLine(pdf, x + 3, lineY, x + cw - 3, lineY, { color: C.text, width: 0.3 });
      pdf.setFont('helvetica', 'bold');
      let size = 8.5; pdf.setFontSize(size);
      while (size > 6.5 && pdf.getTextWidth(c.name || '') > cw - 5) { size -= 0.5; pdf.setFontSize(size); }
      const nm = pdf.splitTextToSize(c.name || '', cw - 5).slice(0, 2);
      pdf.setTextColor(...C.text); pdf.text(nm, cx, lineY + 4, { align: 'center' });
      drawText(pdf, 'Signature & date', cx, lineY + 4 + nm.length * 3.4 + 1, { size: 7, color: C.text, style: 'italic', align: 'center' });
    });
  }
  return { end: y, sigTop };
}

function render(spec) {
  const pdf = newPdf();
  // Find the stretch factor that makes the content meet the signature block.
  let k = 1;
  const probe = (kk) => layout(pdf, spec, kk, false);
  let r = probe(1);
  if (r.end < r.sigTop - 4) {
    let lo = 1, hi = 2.6;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      const m = probe(mid);
      if (m.end <= m.sigTop - 6) lo = mid; else hi = mid;
    }
    k = lo;
  }
  layout(pdf, spec, k, true);
  return pdf.output('blob');
}

const signerSet = (employee, manager, hrName, extra = []) => [
  { role: 'EMPLOYEE', name: employee?.name || '' },
  ...extra,
  { role: 'LINE MANAGER', name: manager?.name || '' },
  { role: 'HR (SUP)', name: hrName || HR_DEFAULT },
  { role: 'MANAGEMENT', name: `${CEO_NAME}` },
];

function staffRows(employee, manager) {
  return [
    ['Name', employee?.name, true],
    ['PSN', employee?.id],
    ['Department', dept(employee?.department)],
    ['Location', loc(employee?.location)],
    ['Line manager', manager?.name || '-'],
  ];
}

export async function generatePaperLeavePdf({ request, employee, manager, hrName, leaveTypeName, substitutes = [] }) {
  const contact = contactOf(request.reason);
  const rev = revisedNote(request.reason);
  const half = request.is_half_day ? ' (half day)' : '';
  const rows = [
    ['Leave type', leaveTypeName || request.leave_type_id, true],
    ['From', fmtDateLong(request.start_date)],
    ['To', fmtDateLong(request.end_date)],
    ['Number of days', `${request.days}${half}`, true],
    ['Reason', cleanReason(request.reason.replace(/\s*·\s*Revised .*$/i, ''))],
    ['Contact during leave', contact || '-'],
  ];
  if (substitutes.length) rows.push(['Covering colleague', substitutes.map(s => `${s.name} (${s.id})`).join(', ')]);
  if (rev) rows.push(['Change', rev]);
  const extra = substitutes.length ? [{ role: 'COVERING COLLEAGUE', name: substitutes[0].name }] : [{ role: 'COVERING COLLEAGUE', name: '' }];
  return render({
    logoUrl: await loadLogoDataUrl(),
    ref: shortRef(request.id, 'LV'),
    title: 'Leave Application',
    subtitle: leaveTypeName ? `${leaveTypeName}` : '',
    sections: [
      { title: 'STAFF', rows: staffRows(employee, manager) },
      { title: 'LEAVE DETAILS', rows },
      { title: 'POLICY', bullets: LEAVE_POLICY },
    ],
    signers: signerSet(employee, manager, hrName, extra),
  });
}

export async function generatePaperPermissionPdf({ request, employee, manager, hrName }) {
  const typeLabel = request.type === 'early_leave' ? 'Early leaving' : 'Late arrival';
  const tm = (t) => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + (m || 0); };
  const mins = request.time_from && request.time_to ? tm(request.time_to) - tm(request.time_from)
    : (request.hours != null ? Math.round(Number(request.hours) * 60) : null);
  const rev = revisedNote(request.reason);
  const rows = [
    ['Type', typeLabel, true],
    ['Date', fmtDateLong(request.permission_date)],
    ['Time', `${String(request.time_from).slice(0, 5)} to ${String(request.time_to).slice(0, 5)}`],
    ['Duration', mins != null ? `${mins} minutes` : '-', true],
    ['Reason', cleanReason(String(request.reason || '').replace(/\s*·\s*Revised .*$/i, ''))],
  ];
  if (rev) rows.push(['Change', rev]);
  return render({
    logoUrl: await loadLogoDataUrl(),
    ref: shortRef(request.id, 'PR'),
    title: 'Permission Request',
    subtitle: typeLabel,
    sections: [
      { title: 'STAFF', rows: staffRows(employee, manager) },
      { title: 'PERMISSION DETAILS', rows },
      { title: 'POLICY', bullets: PERMISSION_POLICY },
    ],
    signers: signerSet(employee, manager, hrName),
  });
}

export async function generatePaperRejoiningPdf({ request, employee, manager, hrName, leaveTypeName }) {
  const planned = new Date(request.end_date + 'T00:00:00'); planned.setDate(planned.getDate() + 1);
  const actual = new Date(String(request.actual_return_date) + 'T00:00:00');
  const diff = Math.round((actual - planned) / 864e5);
  const punctual = diff === 0 ? 'Returned on time' : diff > 0 ? `${diff} day(s) late` : `${-diff} day(s) early`;
  const rows = [
    ['Leave type', leaveTypeName || request.leave_type_id],
    ['Leave period', `${fmtDateLong(request.start_date)} to ${fmtDateLong(request.end_date)}`],
    ['Days approved', String(request.days)],
    ['Returned to work', fmtDateLong(request.actual_return_date), true],
    ['Return status', punctual, true],
  ];
  const notes = String(request.return_notes || '').trim();
  if (notes) rows.push(['Notes', notes]);
  return render({
    logoUrl: await loadLogoDataUrl(),
    ref: shortRef(request.id, 'RJ'),
    title: 'Rejoining Report',
    subtitle: leaveTypeName ? `After ${leaveTypeName}` : '',
    sections: [
      { title: 'STAFF', rows: staffRows(employee, manager) },
      { title: 'RETURN DETAILS', rows },
      { title: 'NOTE', bullets: REJOIN_POLICY },
    ],
    signers: signerSet(employee, manager, hrName),
  });
}
