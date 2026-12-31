import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardPaste, Copy, Loader2, CheckCircle2, AlertCircle, FileDown, RotateCcw } from 'lucide-react';
import { directGet, directPost, directPatch } from '../supabaseClient.js';
import { calculateRequestDays, calculateBalance } from '../lib/leaveLogic.js';
import { checkExceeds, PERMISSION_TYPES } from '../lib/permissionLogic.js';
import { downloadBlob } from '../lib/vacationForm.js';
import { logAction } from '../lib/audit.js';

// =============================================================================
// PasteEntryCard — HR pastes a staff member's filled-in email and the
// portal records it. Three tabs, one per form: Leave, Permission, Rejoining.
//
// Flow: Copy email template -> send to staff -> staff replies with the lines
// filled in -> HR pastes the reply here -> portal reads it, checks it and
// shows a preview -> Save -> record written exactly like a Logbook manual
// entry -> record RE-READ from the database and compared field by field
// ("Verified in records") -> printable form downloads for signatures.
//
// Changes: the "Request" line takes New / Change / Cancel. For Change or
// Cancel (and whenever a New overlaps an existing record) the portal picks
// the matching existing record; HR confirms. Change updates the record and
// stamps "Revised <date> (was ...)" into its reason, so the new form shows
// it and the history stays on the record. Cancel sets it to cancelled,
// which returns the days to the balance. A changed form must be signed again.
//
// Shown to Bashaier (HR) and admin on the HR dashboard.
// =============================================================================

const SIGN =
  'Thanks and regards,\n\nBASHAIER ALI\nEvergreen Shipping Agency Saudi Co.,(L.L.C)\nESAU - SADMN SUP/ HR DEPT\n' +
  'Whatsapp: 966-54 320 9694\nTel: 966-013 813 8563 - Ext 8543\nEmail:bashaier.alsubaie@evergreen-shipping.com.sa';

const TEMPLATES = {
  leave: {
    label: 'Leave',
    subject: 'Leave request details',
    intro: 'Please fill in the table below and reply to this email.',
    rows: [
      ['PSN', ''], ['Name', ''], ['Request', 'New / Change / Cancel'],
      ['Leave type', 'Annual / Sick / Emergency / Unpaid / Other'],
      ['From date', 'DD/MM/YYYY'], ['To date', 'DD/MM/YYYY'], ['Half day', 'Yes / No'],
      ['Reason', ''], ['Contact number during leave', ''], ['Covering colleague PSN', ''],
    ],
  },
  permission: {
    label: 'Permission',
    subject: 'Permission request details',
    intro: 'Please fill in the table below and reply to this email. A permission can be up to 1 hour.',
    rows: [
      ['PSN', ''], ['Name', ''], ['Request', 'New / Change / Cancel'],
      ['Permission type', 'Late arrival / Early leaving'], ['Date', 'DD/MM/YYYY'],
      ['From time', 'HH:MM'], ['To time', 'HH:MM'], ['Reason', ''],
    ],
  },
  rejoining: {
    label: 'Rejoining',
    subject: 'Rejoining details',
    intro: 'Welcome back. Please fill in the table below and reply to this email.',
    rows: [
      ['PSN', ''], ['Name', ''], ['Leave start date', 'DD/MM/YYYY'],
      ['Date returned to work', 'DD/MM/YYYY'], ['Notes', ''],
    ],
  },
};

// Email body as an HTML table (pastes as a real table in eM Client /
// Outlook) plus a plain-text fallback with "Label: hint" lines.
function templateHtml(t) {
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const rows = t.rows.map(([l, h]) =>
    `<tr><td style="background:#E8F0E9;color:#0F4C2A;font-weight:bold;border:1px solid #9DB8A3;padding:6px 10px;width:230px">${esc(l)}</td>` +
    `<td style="border:1px solid #9DB8A3;padding:6px 10px;width:300px;color:#6B7280;font-style:italic">${h ? esc(h) : '&nbsp;'}</td></tr>`).join('');
  const sig = SIGN.split('\n').map(esc).join('<br>');
  return `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">Dear [name],<br><br>${esc(t.intro)}<br><br>` +
    `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt">${rows}</table><br>${sig}</div>`;
}
function templateText(t) {
  return `Dear [name],\n\n${t.intro}\n\n${t.rows.map(([l, h]) => `${l}: ${h}`).join('\n')}\n\n${SIGN}`;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmt = (iso) => iso ? new Date(String(iso).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

function parseDate(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
  else if ((m = s.match(/^(\d{1,2})\s*[-\s]?\s*([A-Za-z]{3,9})\.?,?\s*[-\s]?\s*(\d{2,4})/))) { d = +m[1]; mo = MONTHS[m[2].toLowerCase().slice(0, m[2].toLowerCase().startsWith('sept') ? 4 : 3)]; y = +m[3]; }
  else return null;
  if (y < 100) y += 2000;
  if (!mo || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}
function parseTime(v) {
  const s = String(v || '').trim().toLowerCase().replace(/\s+/g, '');
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?(am|pm)?$/);
  if (!m) return null;
  let h = +m[1]; const mi = +(m[2] || 0);
  if (m[3] === 'pm' && h < 12) h += 12;
  if (m[3] === 'am' && h === 12) h = 0;
  if (h > 23 || mi > 59) return null;
  return `${pad(h)}:${pad(mi)}`;
}
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

// Reads "Label: value" lines from a pasted email (tolerates "> " quoting,
// bullets, extra spaces, and the template's hints in brackets).
function readLines(text) {
  const out = [];
  const labels = new Set();
  Object.values(TEMPLATES).forEach(t => t.rows.forEach(([l]) => labels.add(l.toLowerCase())));
  const raw = String(text || '').split(/\r?\n/).map(r => r.replace(/^[\s>*•\-]+/, '').trim());
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    if (!line) continue;
    // Table cells pasted from an email: "Label<TAB>value" or "Label | value".
    let m = line.match(/^([^\t|:]{2,70}?)\s*(?:\t+|\s\|\s)\s*(.*)$/);
    if (m) { out.push([m[1].replace(/\(.*?\)/g, '').trim().toLowerCase(), m[2].trim()]); continue; }
    // "Label (hint): value" — the hint may itself contain a colon, e.g. (HH:MM).
    m = line.match(/^([^:(]{2,70}?)\s*(?:\([^)]*\))?\s*:\s*(.*)$/);
    if (m) { out.push([m[1].trim().toLowerCase(), m[2].trim()]); continue; }
    // A table copied as one cell per line: a known label, value on the next line.
    if (labels.has(line.toLowerCase()) && i + 1 < raw.length && !labels.has((raw[i + 1] || '').toLowerCase())) {
      out.push([line.toLowerCase(), (raw[i + 1] || '').trim()]); i++;
    }
  }
  // Drop untouched hints like "DD/MM/YYYY" or "New / Change / Cancel".
  const hints = new Set();
  Object.values(TEMPLATES).forEach(t => t.rows.forEach(([, h]) => h && hints.add(h.toLowerCase())));
  return out.map(([k, v]) => [k, hints.has(v.toLowerCase()) ? '' : v]);
}
function pick(lines, ...tests) {
  // First NON-EMPTY match, so an unfilled template quoted further down
  // the reply never wins over the filled-in lines at the top.
  for (const [k, v] of lines) if (v && tests.some(t => (t instanceof RegExp ? t.test(k) : k === t))) return v;
  return '';
}

// Builds the print-and-sign copy with the SAME approved form designs
// (vacation form, permission request, rejoining report) in paper mode:
// no QR code, no "Generated ..." stamp, stretched to fill the A4 page.
// Saved as "<PSN> <NAME>.pdf".
async function downloadFormPdf(kind, rec, empMap) {
  const emp = empMap[rec.employee_id];
  if (!emp) throw new Error('Staff record not found');
  // "Reports to" and the Dept Head signature box always show the staff
  // member's LINE MANAGER from the staff record, exactly as the normal
  // approval PDFs do. Never whoever saved the entry (that showed Bashaier).
  const manager = emp.manager_id ? (empMap[emp.manager_id] || null) : null;
  const hrApprover = empMap[rec.hr_decided_by] || null;
  const position = { designation: emp.designation, department: emp.department, location: emp.location };
  let blob;
  if (kind === 'leave') {
    const { generateVacationFormPdfBlob } = await import('../lib/vacationFormPdf.js');
    const substitutes = (rec.substitute_ids || []).map(id => empMap[id]).filter(Boolean);
    blob = await generateVacationFormPdfBlob({ request: rec, employee: emp, manager, hrApprover, substitutes, paper: true });
  } else if (kind === 'permission') {
    const { generatePermissionRequestPdfBlob } = await import('../lib/permissionRequestPdf.js');
    const tm = (t) => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + (m || 0); };
    blob = await generatePermissionRequestPdfBlob({
      request: rec, employee: emp, position,
      permission: {
        type: rec.type, date: rec.permission_date, from_time: String(rec.time_from).slice(0, 5), to_time: String(rec.time_to).slice(0, 5),
        duration_min: rec.time_from && rec.time_to ? tm(rec.time_to) - tm(rec.time_from) : null,
        urgency: 'planned', reason_details: rec.reason,
      },
      manager, hrName: hrApprover?.name, paper: true,
    });
  } else {
    const { generateRejoiningReportPdfBlob } = await import('../lib/rejoiningReportPdf.js');
    const rMgr = manager;
    const rHr = empMap[rec.return_hr_decided_by] || hrApprover;
    blob = await generateRejoiningReportPdfBlob({
      request: rec, employee: emp, position,
      approvals: {
        manager_approved_at: rec.return_manager_decided_at || rec.manager_decided_at,
        hr_approved_at: rec.return_hr_decided_at || rec.hr_decided_at,
        manager_name: rMgr?.name, hr_name: rHr?.name,
      },
      manager: rMgr, hrName: rHr?.name, paper: true,
    });
  }
  const name = `${emp.id} ${String(emp.name || '').trim()}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  downloadBlob(blob, `${name}.pdf`);
}

// After a verified save, make attendance reflect it (Nadeem 31 Dec 2026:
// "once it's approved it should also affect all reports").
//   Leave approved  -> mark each working day as leave on attendance_daily,
//                      the same helper the normal HR approval uses.
//   Leave changed   -> unlink the old days first, then mark the new ones.
//   Leave cancelled -> unlink its days and re-derive them from the punches.
//   Sick waiting for certificate -> nothing yet; marked when HR verifies.
//   Permission      -> re-evaluate that day so a late / short flag that the
//                      permission covers is cleared.
// Then tell open screens to reload (daily attendance, grid, shift report).
async function syncAttendance(kind, mode, rec) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
  const reeval = async (from, to) => {
    if (!from || from > today) return;
    const end = to && to < today ? to : today;
    const { reevaluateDateRange } = await import('../lib/attendanceBackfill.js');
    await reevaluateDateRange(from, end);
  };
  if (kind === 'leave' && rec?.id) {
    if (mode === 'change' || mode === 'cancel') {
      const linked = await directGet('attendance_daily', `select=id,attendance_date,first_punch&leave_request_id=eq.${rec.id}`, { timeoutMs: 10000 }).catch(() => []);
      for (const a of (linked || [])) {
        await directPatch('attendance_daily', 'id', a.id, { leave_request_id: null, status: a.first_punch ? 'present' : 'absent' }, { timeoutMs: 8000 });
      }
      const dates = (linked || []).map(a => a.attendance_date).sort();
      if (dates.length) await reeval(dates[0], dates[dates.length - 1]);
    }
    if (mode !== 'cancel' && rec.status === 'approved' && rec.stage !== 'pending_certificate') {
      const { markLeaveDaysAttendance } = await import('../lib/markLeaveAttendance.js');
      await markLeaveDaysAttendance(rec);
    }
  } else if (kind === 'permission' && rec?.permission_date) {
    await reeval(rec.permission_date, rec.permission_date);
  }
  try {
    window.dispatchEvent(new CustomEvent('esau:requests-changed'));
    window.dispatchEvent(new CustomEvent('esau:attendance-changed'));
  } catch {}
}

// Riyadh calendar date and HH:MM for an ISO time.
const riyadhDate = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });

// Returns a message if the request is for a date before the day it was
// received, else ''. A request for the same day is always accepted, for
// leave and permission alike (Nadeem 31 Dec 2026: "if someone applies for
// the same date on the date of request it should accept").
export function backDatedReason(kind, p, receivedIso) {
  const rDate = riyadhDate(receivedIso);
  if (kind === 'leave' && p.from && p.from < rDate)
    return `Back dated: the leave starts ${fmt(p.from)}, before the request was received on ${fmt(rDate)}. Back dated leave cannot be applied.`;
  if (kind === 'permission' && p.date && p.date < rDate)
    return `Back dated: the permission is for ${fmt(p.date)}, before the request was received on ${fmt(rDate)}. Back dated permissions cannot be applied.`;
  return '';
}

// Reason text saved on the record and printed on the PDF.
//   Online form (receivedOnline = submission time): "REASON · Received online 30 Dec 2026, 22:21"
//   Email pasted by HR:                            "Manual entry · email received 30 Dec 2026 · REASON"
function sourceTag(receivedOnline, today, reason) {
  if (receivedOnline) {
    const when = new Date(receivedOnline).toLocaleString('en-GB', {
      timeZone: 'Asia/Riyadh', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    }).replace(/,? (\d{2}:\d{2})$/, ', $1');
    return `${reason} · Received online ${when}`;
  }
  return `Manual entry · email received ${today} · ${reason}`;
}

// Early return: the normal rejoining approval credits the unused days back
// to leave_balances.adjustment and stores the count in balance_after. Do the
// same here, but only the first time a return is recorded, so revising the
// return date never credits twice.
async function earlyReturnCredit(req, returned, firstTime, today) {
  if (!firstTime) return {};
  const expected = new Date(new Date(req.end_date).getTime() + 864e5);
  const saved = Math.max(0, Math.floor((expected - new Date(returned)) / 864e5));
  if (!saved) return { balance_after: 0 };
  const yr = new Date(req.start_date).getFullYear();
  const bal = await directGet('leave_balances',
    `select=id,adjustment,adjustment_note&employee_id=eq.${encodeURIComponent(req.employee_id)}&leave_type_id=eq.${encodeURIComponent(req.leave_type_id)}&year=eq.${yr}`,
    { timeoutMs: 8000 }).catch(() => []);
  const cur = (bal || [])[0];
  const note = `+${saved}d credited (early return, recorded ${today})`;
  try {
  if (cur) {
    await directPatch('leave_balances', 'id', cur.id, {
      adjustment: Number(cur.adjustment || 0) + saved,
      adjustment_note: cur.adjustment_note ? `${cur.adjustment_note} · ${note}` : note,
    }, { timeoutMs: 8000 });
  } else {
    await directPost('leave_balances', {
      employee_id: req.employee_id, leave_type_id: req.leave_type_id, year: yr,
      carried_over: 0, adjustment: saved, adjustment_note: note,
    }, { timeoutMs: 8000 });
  }
  } catch (e) {
    // Same as the normal approval: a balance hiccup must not block the
    // rejoining record itself. The count stays in balance_after.
    console.warn('[paste rejoin] early-return credit failed (non-fatal):', e?.message || e);
  }
  return { balance_after: saved };
}

// Staff PSNs are not all "H" + 5 digits (062789, 95023, H298143), and
// Excel or email often drops the H or a leading zero. Try the exact text,
// then the usual spellings, and return the first one on the staff list.
function resolvePsn(raw, empById) {
  const t = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return '';
  if (empById[t]) return t;
  const digits = t.replace(/\D/g, '');
  if (!digits) return t;
  const tries = ['H' + digits.padStart(5, '0'), 'H' + digits, digits, digits.padStart(6, '0')];
  return tries.find(c => empById[c]) || tries[0];
}

export default function PasteEntryCard({ me, employees = [], leaveTypes = [], mode: forcedMode, onSaved, initialText = '', onSavedRecord, receivedOnline = null }) {
  // In the Logbook the parent's Leave / Permission / Rejoining switch
  // drives the tab (forcedMode) and the card's own tab buttons are hidden.
  const [ownTab, setTab] = useState('leave');
  const tab = forcedMode || ownTab;
  // initialText: pre-filled from a Google Form submission (StaffFormRequestsCard).
  const [text, setText] = useState(initialText || '');
  const [holidays, setHolidays] = useState([]);
  const [existing, setExisting] = useState([]);     // matching records for change/cancel
  const [targetId, setTargetId] = useState('');
  const [balance, setBalance] = useState(null);
  // Problems found against the live records for the preview:
  //   conflicts = hard stops (would double-book the staff member)
  //   notices   = things HR should see before saving
  const [conflicts, setConflicts] = useState([]);
  const [notices, setNotices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);       // { ok, text, checks:[], record, kind }
  const [copied, setCopied] = useState(false);
  const firstModeRun = React.useRef(true);
  useEffect(() => {
    if (firstModeRun.current) { firstModeRun.current = false; return; }
    setText(''); setResult(null);
  }, [forcedMode]);

  const empById = useMemo(() => Object.fromEntries(employees.map(e => [String(e.id).toUpperCase(), e])), [employees]);
  const empMap = useMemo(() => Object.fromEntries(employees.map(e => [e.id, e])), [employees]);

  useEffect(() => {
    directGet('public_holidays', 'select=date,name', { timeoutMs: 8000 }).then(h => setHolidays(h || [])).catch(() => {});
  }, []);

  // ── Parse ───────────────────────────────────────────────────────
  const parsed = useMemo(() => {
    const lines = readLines(text);
    if (!text.trim()) return null;
    const errors = [], warnings = [];
    const psnRaw = pick(lines, 'psn', /^(staff |your |employee )?psn/);
    const psn = resolvePsn(psnRaw, empById);
    const emp = psn ? empById[psn] : null;
    if (!psnRaw) errors.push('PSN is missing.');
    else if (!emp) errors.push(`PSN ${psnRaw} is not in the staff records.`);
    const nameLine = pick(lines, 'name');
    if (emp && nameLine) {
      const first = nameLine.trim().split(/\s+/)[0].toUpperCase();
      if (first && !String(emp.name).toUpperCase().includes(first)) warnings.push(`The name "${nameLine}" does not match ${emp.name} (${emp.id}). Check the PSN.`);
    }
    const actionRaw = pick(lines, /^request/, /^action/).toLowerCase();
    const action = /cancel/.test(actionRaw) ? 'cancel' : /change|amend|update|revis/.test(actionRaw) ? 'change' : 'new';
    const d = { psn, emp, action };

    if (tab === 'leave') {
      const typeRaw = pick(lines, /leave type/, 'type');
      const lt = leaveTypes.find(t => t.id.toLowerCase() === typeRaw.toLowerCase())
        || leaveTypes.find(t => typeRaw && (t.name.toLowerCase().includes(typeRaw.toLowerCase().replace(/\s*leave$/, '')) || typeRaw.toLowerCase().includes(t.id.toLowerCase())));
      d.lt = lt; d.typeRaw = typeRaw;
      d.from = parseDate(pick(lines, /^from/, /start/));
      d.to = parseDate(pick(lines, /^to\b/, /^until/, /end date/));
      d.half = /^y/i.test(pick(lines, /half/));
      d.reason = pick(lines, 'reason', /reason/).toUpperCase();
      d.contact = pick(lines, /contact/);
      d.cover = resolvePsn(pick(lines, /cover/, /colleague/, /substitute/), empById);
      if (action !== 'cancel') {
        if (!typeRaw) errors.push('Leave type is missing.'); else if (!lt) errors.push(`Leave type "${typeRaw}" is not recognised.`);
        if (!d.from) errors.push('From date is missing or not a real date (use DD/MM/YYYY).');
        if (!d.to) errors.push('To date is missing or not a real date (use DD/MM/YYYY).');
        if (d.from && d.to && d.to < d.from) errors.push('The To date is before the From date.');
        if (d.half && d.from !== d.to) errors.push('A half day must start and end on the same date.');
        if (!d.reason) errors.push('Reason is missing.');
        if (!d.contact) warnings.push('No contact number during leave.');
        if (d.cover && !empById[d.cover]) warnings.push(`Covering colleague ${d.cover} is not in the staff records and will be left off the form.`);
        if (lt && d.from && d.to && d.to >= d.from) d.days = calculateRequestDays(d.from, d.to, lt, holidays, d.half);
      }
    } else if (tab === 'permission') {
      const typeRaw = pick(lines, /permission type/, 'type').toLowerCase();
      d.ptype = /early/.test(typeRaw) ? 'early_leave' : /late/.test(typeRaw) ? 'late_arrival' : '';
      d.date = parseDate(pick(lines, 'date', /^date/));
      d.tFrom = parseTime(pick(lines, /^from/));
      d.tTo = parseTime(pick(lines, /^to\b/));
      d.reason = pick(lines, 'reason', /reason/).toUpperCase();
      if (action !== 'cancel') {
        if (!d.ptype) errors.push('Permission type must be Late arrival or Early leaving.');
        if (!d.date) errors.push('Date is missing or not a real date (use DD/MM/YYYY).');
        if (!d.tFrom || !d.tTo) errors.push('From and To times are needed (HH:MM).');
        if (d.tFrom && d.tTo) {
          const mins = toMin(d.tTo) - toMin(d.tFrom);
          if (mins <= 0) errors.push('The To time must be after the From time.');
          else if (mins > 60) errors.push(`That is ${mins} minutes. A permission can be up to 1 hour.`);
          else d.hours = Math.round((mins / 60) * 10) / 10;
        }
        if (!d.reason) errors.push('Reason is missing.');
      } else if (!d.date) errors.push('Date of the permission to cancel is needed.');
    } else {
      d.leaveFrom = parseDate(pick(lines, /leave start/, /leave from/, /^from/));
      d.returned = parseDate(pick(lines, /return/, /rejoin/, /back/));
      d.notes = pick(lines, /note/).toUpperCase();
      if (!d.leaveFrom) errors.push('Leave start date is missing or not a real date.');
      if (!d.returned) errors.push('Return date is missing or not a real date.');
      if (d.leaveFrom && d.returned && d.returned < d.leaveFrom) errors.push('The return date is before the leave start.');
    }
    return { ...d, errors, warnings };
  }, [text, tab, empById, leaveTypes, holidays]);

  // ── Look up existing records + balance for the preview ───────────
  const key = parsed && !parsed.errors.some(e => /PSN/.test(e))
    ? [tab, parsed.psn, parsed.action, parsed.lt?.id, parsed.from, parsed.to, parsed.days, parsed.date, parsed.ptype, parsed.hours, parsed.leaveFrom, parsed.returned].join('|') : '';
  useEffect(() => {
    setExisting([]); setTargetId(''); setBalance(null); setConflicts([]); setNotices([]);
    if (!key || !parsed?.emp) return;
    let cancelled = false;
    (async () => {
      try {
        const id = encodeURIComponent(parsed.psn);
        if (tab === 'leave') {
          const base = parsed.from || todayIso();
          const since = new Date(new Date(base) - 120 * 864e5).toISOString().slice(0, 10);
          const rows = await directGet('leave_requests',
            `select=*&employee_id=eq.${id}&status=in.(approved,pending)&end_date=gte.${since}&order=start_date.asc`, { timeoutMs: 10000 });
          if (cancelled) return;
          const sameType = (rows || []).filter(r => !parsed.lt || r.leave_type_id === parsed.lt.id);
          setExisting(sameType);
          const overlap = sameType.find(r => parsed.from && parsed.to && r.start_date <= parsed.to && r.end_date >= parsed.from);
          if (overlap) setTargetId(overlap.id);
          else if (parsed.action !== 'new' && sameType.length) setTargetId(sameType[sameType.length - 1].id);
          if (parsed.from && parsed.to && parsed.action !== 'cancel') {
            const typeName = (tid) => (leaveTypes.find(t => t.id === tid)?.name || tid || 'leave');
            const clash = (rows || []).filter(r => r.leave_type_id !== parsed.lt?.id && r.start_date <= parsed.to && r.end_date >= parsed.from);
            const c = clash.map(r => `Already on ${typeName(r.leave_type_id)} ${fmt(r.start_date)} to ${fmt(r.end_date)} (${r.status}). Change or cancel that one first.`);
            const perms = await directGet('permission_requests',
              `select=permission_date,time_from,time_to&employee_id=eq.${id}&status=eq.approved&permission_date=gte.${parsed.from}&permission_date=lte.${parsed.to}`, { timeoutMs: 8000 }).catch(() => []);
            if (cancelled) return;
            setConflicts(c);
            setNotices((perms || []).map(r => `There is an approved permission on ${fmt(r.permission_date)} inside these leave dates. Cancel it in the Permission tab if it is no longer needed.`));
          }
          if (parsed.lt) {
            const year = Number((parsed.from || todayIso()).slice(0, 4));
            const [bal, allReq] = await Promise.all([
              directGet('leave_balances', `select=*&employee_id=eq.${id}&leave_type_id=eq.${encodeURIComponent(parsed.lt.id)}&year=eq.${year}`, { timeoutMs: 8000 }).catch(() => []),
              directGet('leave_requests', `select=*&employee_id=eq.${id}&leave_type_id=eq.${encodeURIComponent(parsed.lt.id)}&start_date=gte.${year}-01-01&start_date=lte.${year}-12-31`, { timeoutMs: 10000 }).catch(() => []),
            ]);
            if (cancelled) return;
            const b = calculateBalance({ employee: parsed.emp, leaveType: parsed.lt, year, requests: allReq || [], adjustments: (bal || [])[0] || {} });
            setBalance({ year, available: b.available, total: b.total });
            const after = b.available + (parsed.action === 'change' && overlap ? Number(overlap.days || 0) : 0) - (parsed.days || 0);
            if (parsed.action !== 'cancel' && parsed.days != null && after < 0 && !/unpaid/i.test(parsed.lt.id)) {
              setNotices(n => [...n, `This goes ${Math.abs(Math.round(after * 10) / 10)} day(s) over the ${year} balance. Save only if HR has agreed it (for example a carry-forward not loaded yet).`]);
            }
          }
        } else if (tab === 'permission' && parsed.date) {
          const rows = await directGet('permission_requests',
            `select=*&employee_id=eq.${id}&permission_date=eq.${parsed.date}&status=in.(approved,pending)`, { timeoutMs: 10000 });
          if (cancelled) return;
          setExisting(rows || []);
          if ((rows || []).length) setTargetId(rows[0].id);
          if (parsed.action !== 'cancel') {
            const month = parsed.date.slice(0, 7);
            const [onLeave, monthRows] = await Promise.all([
              directGet('leave_requests', `select=leave_type_id,start_date,end_date&employee_id=eq.${id}&status=eq.approved&start_date=lte.${parsed.date}&end_date=gte.${parsed.date}`, { timeoutMs: 8000 }).catch(() => []),
              directGet('permission_requests', `select=id,hours,status&employee_id=eq.${id}&permission_date=gte.${month}-01&permission_date=lte.${month}-31`, { timeoutMs: 8000 }).catch(() => []),
            ]);
            if (cancelled) return;
            setConflicts((onLeave || []).map(r => `On approved leave ${fmt(r.start_date)} to ${fmt(r.end_date)}, so a permission on ${fmt(r.permission_date || parsed.date)} is not needed.`));
            const others = (monthRows || []).filter(r => !(rows || []).some(x => x.id === r.id));
            const ex = checkExceeds(others, parsed.hours || 0);
            if (ex.willExceed) setNotices([`This will be over the monthly limit (3 permissions, 1 hour each). It will be saved and flagged for evaluation.`]);
          }
        } else if (tab === 'rejoining' && parsed.leaveFrom) {
          const rows = await directGet('leave_requests',
            `select=*&employee_id=eq.${id}&status=eq.approved&start_date=lte.${parsed.leaveFrom}&end_date=gte.${parsed.leaveFrom}`, { timeoutMs: 10000 });
          if (cancelled) return;
          setExisting(rows || []);
          if ((rows || []).length) setTargetId(rows[0].id);
          const r0 = (rows || [])[0];
          if (r0 && parsed.returned) {
            const expected = new Date(new Date(r0.end_date).getTime() + 864e5).toISOString().slice(0, 10);
            const diff = Math.round((new Date(expected) - new Date(parsed.returned)) / 864e5);
            if (diff > 0) setNotices([`Returned ${diff} day(s) early (due back ${fmt(expected)}). ${r0.actual_return_date ? 'The early days were already handled when the return was first recorded.' : `${diff} day(s) go back to the balance.`}`]);
            else if (diff < 0) setNotices([`Returned ${-diff} day(s) late (due back ${fmt(expected)}). The extra days are not added to the leave automatically; record them as a separate leave if needed.`]);
          }
        }
      } catch (e) { console.warn('paste lookup failed', e?.message || e); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const target = existing.find(r => r.id === targetId) || null;
  const overlapNew = tab === 'leave' && parsed?.action === 'new' && target;
  const mode = tab === 'rejoining' ? (target?.actual_return_date ? 'update-return' : 'rejoin')
    : parsed?.action === 'cancel' ? 'cancel'
    : (parsed?.action === 'change' || overlapNew || (tab === 'permission' && target)) ? 'change' : 'new';

  const blockers = [...(parsed?.errors || [])];
  if (parsed && !parsed.errors.length) {
    if ((mode === 'change' || mode === 'cancel') && !target) blockers.push('No matching existing record found to ' + mode + '. Check the dates, or set Request to New.');
    if (tab === 'rejoining' && !target) blockers.push('No approved leave covering that start date was found for this staff.');
    if (mode !== 'cancel') blockers.push(...conflicts);
  }
  // Back dated requests (Nadeem 30 Dec 2026: staff cannot apply back dated
  // leave or permissions). Measured against when the request reached HR:
  //   online form → the submission time (hard stop)
  //   email pasted by HR → today (warning only; HR may be logging an
  //   older email it already agreed)
  const backDated = parsed && !parsed.errors.length && mode !== 'cancel' && tab !== 'rejoining'
    ? backDatedReason(tab, parsed, receivedOnline || new Date().toISOString()) : '';
  if (backDated && receivedOnline) blockers.push(backDated);

  // ── Save, then verify by re-reading from the database ────────────
  async function save() {
    if (!parsed || blockers.length) return;
    setBusy(true); setResult(null);
    const p = parsed; const emp = p.emp; const now = new Date().toISOString(); const today = fmt(todayIso());
    try {
      let table, id, expect = {};
      if (tab === 'leave') {
        table = 'leave_requests';
        if (mode === 'new') {
          const subIds = p.cover && empById[p.cover] ? [p.cover] : [];
          const reason = `${sourceTag(receivedOnline, today, p.reason)}${p.contact ? ' · Contact during leave: ' + p.contact : ''}`;
          // Sick leave waits for the Sehhaty certificate, exactly like a
          // sick request the manager has approved: stage
          // 'pending_certificate', status 'pending', no HR decision yet.
          // It then shows in the certificate queue and reminders, and
          // Bashaier closes it when she verifies the certificate.
          const sick = p.lt.id === 'sick';
          const row = {
            employee_id: emp.id, leave_type_id: p.lt.id, start_date: p.from, end_date: p.to, days: p.days,
            is_half_day: p.half || null, reason,
            stage: sick ? 'pending_certificate' : 'approved', status: sick ? 'pending' : 'approved',
            requested_at: now, manager_decided_at: now, hr_decided_at: sick ? null : now,
            manager_decided_by: emp.manager_id || null, hr_decided_by: sick ? null : (me?.id || null),
            ...(sick ? { sick_declared_at: now, sick_declared_via: 'hr_on_behalf' } : {}),
            substitute_ids: subIds, substitute_decisions: Object.fromEntries(subIds.map(s => [s, { decision: 'accepted', at: now }])),
            requested_by: me?.id || null,
          };
          const created = await directPost(table, row, { timeoutMs: 12000 });
          id = (Array.isArray(created) ? created[0] : created)?.id;
          expect = sick
            ? { start_date: p.from, end_date: p.to, days: p.days, stage: 'pending_certificate', leave_type_id: p.lt.id }
            : { start_date: p.from, end_date: p.to, days: p.days, status: 'approved', leave_type_id: p.lt.id };
        } else if (mode === 'change') {
          const was = `${fmt(target.start_date)} to ${fmt(target.end_date)}, ${target.days} day(s)`;
          const patch = {
            leave_type_id: p.lt.id, start_date: p.from, end_date: p.to, days: p.days, is_half_day: p.half || null,
            reason: `${target.reason || 'Manual entry'} · Revised ${today} (was ${was}) · ${p.reason}`,
          };
          await directPatch(table, 'id', target.id, patch, { timeoutMs: 12000 });
          id = target.id;
          expect = { start_date: p.from, end_date: p.to, days: p.days, leave_type_id: p.lt.id };
        } else {
          await directPatch(table, 'id', target.id, { stage: 'cancelled', status: 'cancelled', reason: `${target.reason || 'Manual entry'} · Cancelled ${today} by HR (staff email)` }, { timeoutMs: 12000 });
          id = target.id; expect = { status: 'cancelled' };
        }
      } else if (tab === 'permission') {
        table = 'permission_requests';
        if (mode === 'new') {
          const month = p.date.slice(0, 7);
          const monthRows = await directGet(table, `select=hours,status&employee_id=eq.${encodeURIComponent(emp.id)}&permission_date=gte.${month}-01&permission_date=lte.${month}-31`, { timeoutMs: 10000 }).catch(() => []);
          const exceed = checkExceeds(monthRows || [], p.hours);
          const created = await directPost(table, {
            employee_id: emp.id, type: p.ptype, permission_date: p.date, time_from: p.tFrom, time_to: p.tTo, hours: p.hours,
            reason: sourceTag(receivedOnline, today, p.reason), exceeds_quota: !!exceed.willExceed,
            requested_at: now, requested_by: me.id, stage: 'approved', status: 'approved',
            manager_decided_at: now, manager_decided_by: emp.manager_id || null, hr_decided_at: now, hr_decided_by: me.id,
          }, { timeoutMs: 12000 });
          id = (Array.isArray(created) ? created[0] : created)?.id;
          expect = { permission_date: p.date, status: 'approved', type: p.ptype };
        } else if (mode === 'change') {
          const was = `${String(target.time_from).slice(0, 5)} to ${String(target.time_to).slice(0, 5)}`;
          await directPatch(table, 'id', target.id, {
            type: p.ptype, time_from: p.tFrom, time_to: p.tTo, hours: p.hours,
            reason: `${target.reason || 'Manual entry'} · Revised ${today} (was ${was}) · ${p.reason}`,
          }, { timeoutMs: 12000 });
          id = target.id; expect = { type: p.ptype, hours: p.hours };
        } else {
          await directPatch(table, 'id', target.id, { stage: 'cancelled', status: 'cancelled', reason: `${target.reason || 'Manual entry'} · Cancelled ${today} by HR (staff email)` }, { timeoutMs: 12000 });
          id = target.id; expect = { status: 'cancelled' };
        }
      } else {
        table = 'leave_requests';
        const was = target.actual_return_date ? ` · Return date revised ${today} (was ${fmt(target.actual_return_date)})` : '';
        await directPatch(table, 'id', target.id, {
          actual_return_date: p.returned, return_notes: [p.notes, was.replace(/^ · /, '')].filter(Boolean).join(' · ') || null,
          return_submitted_at: now,
          return_manager_decided_at: now, return_manager_decided_by: emp.manager_id || null,
          return_hr_decided_at: now, return_hr_decided_by: me.id,
          return_stage: 'approved', return_rejection_reason: null,
          // Same fields the normal rejoining approval writes, so the
          // Rejoining Report, verify page and reports treat it the same.
          return_status: 'returned', returned_at: now, return_confirmed_by: me.id,
          ...(await earlyReturnCredit(target, p.returned, mode === 'rejoin', today)),
        }, { timeoutMs: 12000 });
        id = target.id; expect = { actual_return_date: p.returned, return_stage: 'approved' };
      }

      if (!id) throw new Error('The database did not return the saved record.');
      // Verify: read the row back and compare what we meant to write.
      const fresh = await directGet(table, `select=*&id=eq.${encodeURIComponent(id)}`, { timeoutMs: 10000 });
      const rec = Array.isArray(fresh) ? fresh[0] : fresh;
      if (!rec) throw new Error('Saved, but the record could not be read back. Please check the Logbook before sending anything.');
      const checks = Object.entries(expect).map(([k, v]) => {
        const got = rec[k] == null ? null : (typeof v === 'number' ? Number(rec[k]) : String(rec[k]).slice(0, String(v).length));
        return { k, want: v, got, ok: got === v };
      });
      const allOk = checks.every(c => c.ok);
      try {
        logAction(me, `${tab}_${mode}_${receivedOnline ? 'from_form' : 'from_email'}`, { targetType: table, targetId: id, targetLabel: `${emp.name} · ${tab} · ${mode}`, details: receivedOnline ? { online: true, received_at: receivedOnline } : { pasted: true } });
      } catch {}
      if (allOk && mode !== 'cancel') {
        try {
          await downloadFormPdf(tab, rec, empMap);
        } catch (e) { checks.push({ k: 'form download', ok: false, want: 'downloaded', got: e?.message || 'failed' }); }
      }
      setResult({
        ok: allOk, kind: tab, record: rec, checks,
        text: allOk
          ? `${modeLabel(mode)} saved for ${emp.name} and verified in the records.${rec?.stage === 'pending_certificate' ? ' Sick leave is waiting for the Sehhaty certificate and now shows in the certificate queue.' : ''}${mode === 'cancel' ? '' : ' The form has downloaded; send it to them to print and sign.'}${mode === 'change' ? ' This is a revised form, so it must be signed again.' : ''}`
          : 'Saved, but some values read back differently. Check this record in the Logbook before sending the form.',
      });
      if (allOk) {
        // Bring attendance in line straight away so every report (daily
        // attendance, monthly grid, shift report) shows the approval.
        try { await syncAttendance(tab, mode, rec); } catch (e) { console.warn('[paste] attendance sync failed (non-fatal):', e?.message || e); }
        setText(''); try { onSaved?.(); } catch {} try { onSavedRecord?.(rec, tab, mode); } catch {}
      }
    } catch (e) {
      setResult({ ok: false, text: 'Not saved: ' + (e?.message || e), checks: [] });
    } finally { setBusy(false); }
  }

  async function redownload() {
    if (!result?.record) return;
    const rec = result.record;
    try {
      await downloadFormPdf(result.kind, rec, empMap);
    } catch (e) { setResult(r => ({ ...r, text: 'Download failed: ' + (e?.message || e) })); }
  }

  const tpl = TEMPLATES[tab];
  async function copyTemplate() {
    const html = templateHtml(tpl), plain = templateText(tpl);
    try {
      if (window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        })]);
      } else {
        await navigator.clipboard.writeText(plain);
      }
      setCopied(true); setTimeout(() => setCopied(false), 1500);
    } catch {
      try { await navigator.clipboard.writeText(plain); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {}
    }
  }

  const Row = ({ k, v }) => (
    <div className="flex gap-3 text-sm py-1" style={{ borderTop: '1px solid #F1F0EA' }}>
      <div style={{ width: 150, flexShrink: 0, color: '#1F1B16', fontWeight: 600 }}>{k}</div>
      <div style={{ color: '#0A0A0A' }}>{v || '-'}</div>
    </div>
  );

  return (
    <div className="rounded-xl border p-5 esau-card" style={{ borderColor: 'var(--border-soft)', background: '#FFFDF7' }}>
      <div className="flex items-center gap-2">
        <ClipboardPaste className="w-4 h-4" />
        <span className="serif text-lg" style={{ color: '#0A0A0A' }}>{receivedOnline ? 'Request details' : 'Paste staff email'}</span>
      </div>
      <div className="text-xs mt-1" style={{ color: '#1F1B16' }}>
        {receivedOnline
          ? 'As submitted by the staff member. Check the preview below, then save. Nothing is recorded until you save.'
          : "Send the template, paste the staff member's reply, check the preview and save. The record is written and checked straight away."}
      </div>

      <div className="flex gap-2 mt-3 flex-wrap">
        {!forcedMode && Object.entries(TEMPLATES).map(([id, t]) => (
          <button key={id} type="button" onClick={() => { setTab(id); setText(''); setResult(null); }}
            className="px-4 py-1.5 rounded-full text-sm border"
            style={tab === id ? { background: '#0F4C2A', color: '#fff', borderColor: '#0F4C2A', fontWeight: 600 } : { borderColor: 'var(--border-soft)' }}>
            {t.label}
          </button>
        ))}
        {!receivedOnline && <button type="button" className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs border" style={{ borderColor: 'var(--border-soft)' }}
          onClick={copyTemplate}
          title={`Subject: ${tpl.subject}`}>
          <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : `Copy ${tpl.label.toLowerCase()} email template`}
        </button>}
      </div>

      {/* Online form requests are read-only: what is saved is exactly what
          the staff member submitted (Nadeem 30 Dec 2026). */}
      <textarea value={text} readOnly={!!receivedOnline} onChange={e => { if (receivedOnline) return; setText(e.target.value); setResult(null); }} rows={8}
        placeholder={`Paste the staff member's reply here (the filled-in table). For example:\n\n${tpl.rows.slice(0, 4).map(([l, h]) => `${l}: ${h}`).join('\n')}`}
        className="w-full mt-3 p-3 rounded-lg border text-sm font-mono"
        style={{ borderColor: 'var(--border-soft)', background: receivedOnline ? '#F7F5EF' : '#fff', color: '#0A0A0A' }} />

      {parsed && (
        <div className="mt-3 rounded-lg border p-3" style={{ borderColor: 'var(--border-soft)', background: '#fff' }}>
          <div className="text-[11px] mb-1" style={{ color: '#0A0A0A', fontWeight: 700, letterSpacing: '0.12em' }}>
            PREVIEW · {modeLabel(mode).toUpperCase()}
          </div>
          <Row k="Staff" v={parsed.emp ? `${parsed.emp.name} · ${parsed.emp.id} · ${parsed.emp.department || ''}` : parsed.psn} />
          {tab === 'leave' && parsed.action !== 'cancel' && (<>
            <Row k="Leave type" v={parsed.lt?.name || parsed.typeRaw} />
            <Row k="Dates" v={`${fmt(parsed.from)} to ${fmt(parsed.to)}${parsed.half ? ' (half day)' : ''}`} />
            <Row k="Days" v={parsed.days != null ? String(parsed.days) : ''} />
            {balance && <Row k={`Balance ${balance.year}`} v={`${balance.available} available now${parsed.days != null ? `, about ${Math.round((balance.available + (mode === 'change' && target ? Number(target.days || 0) : 0) - parsed.days) * 10) / 10} after this` : ''}`} />}
            <Row k="Reason" v={parsed.reason} />
            <Row k="Contact" v={parsed.contact} />
            {parsed.cover && <Row k="Covering" v={empById[parsed.cover] ? `${empById[parsed.cover].name} · ${parsed.cover}` : parsed.cover} />}
          </>)}
          {tab === 'permission' && parsed.action !== 'cancel' && (<>
            <Row k="Type" v={PERMISSION_TYPES[parsed.ptype]?.label} />
            <Row k="Date and time" v={`${fmt(parsed.date)}, ${parsed.tFrom || '?'} to ${parsed.tTo || '?'}${parsed.hours ? ` (${parsed.hours} h)` : ''}`} />
            <Row k="Reason" v={parsed.reason} />
          </>)}
          {tab === 'rejoining' && (<>
            <Row k="Leave" v={target ? `${fmt(target.start_date)} to ${fmt(target.end_date)}` : fmt(parsed.leaveFrom)} />
            <Row k="Returned" v={fmt(parsed.returned)} />
            {parsed.notes && <Row k="Notes" v={parsed.notes} />}
          </>)}

          {tab !== 'rejoining' && existing.length > 0 && (mode !== 'new') && (
            <div className="mt-2 text-sm">
              <div style={{ color: '#0A0A0A', fontWeight: 600 }}>{mode === 'cancel' ? 'Record to cancel' : 'Record to update'}{overlapNew ? ' (the new dates overlap this one)' : ''}:</div>
              <select value={targetId} onChange={e => setTargetId(e.target.value)} className="mt-1 w-full px-2 py-1.5 rounded border text-sm" style={{ borderColor: 'var(--border-soft)' }}>
                {existing.map(r => (
                  <option key={r.id} value={r.id}>
                    {tab === 'leave' ? `${fmt(r.start_date)} to ${fmt(r.end_date)} · ${r.days} day(s) · ${r.status}` : `${fmt(r.permission_date)} · ${String(r.time_from).slice(0, 5)} to ${String(r.time_to).slice(0, 5)} · ${r.status}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {parsed.warnings.map((w, i) => <div key={i} className="mt-2 text-xs rounded p-2" style={{ background: '#FFFBEB', color: '#78350F' }}>{w}</div>)}
          {backDated && !receivedOnline && (
            <div className="mt-2 text-xs rounded p-2" style={{ background: '#FFFBEB', color: '#78350F' }}>
              {backDated.replace(/cannot be applied\.$/, 'is not allowed for staff. Save only if HR has agreed it.')}
            </div>
          )}
          {tab === 'leave' && parsed.lt?.id === 'sick' && mode === 'new' && (
            <div className="mt-2 text-xs rounded p-2" style={{ background: '#EFF6FF', color: '#1E3A8A' }}>
              Sick leave is saved as waiting for the Sehhaty certificate. It joins the certificate queue and reminders, and is closed when the certificate is verified.
            </div>
          )}
          {notices.map((w, i) => <div key={'n' + i} className="mt-2 text-xs rounded p-2" style={{ background: '#FFFBEB', color: '#78350F' }}>{w}</div>)}
          {blockers.map((w, i) => <div key={i} className="mt-2 text-xs rounded p-2" style={{ background: '#FEF2F2', color: '#7F1D1D' }}>{w}</div>)}

          <button type="button" onClick={save} disabled={busy || blockers.length > 0}
            className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm"
            style={{ background: blockers.length ? '#9CA3AF' : (mode === 'cancel' ? '#991B1B' : '#0F4C2A'), color: '#fff', fontWeight: 600 }}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {busy ? 'Saving…' : `${modeLabel(mode)} and ${mode === 'cancel' ? 'confirm' : 'download form'}`}
          </button>
        </div>
      )}

      {result && (
        <div className="mt-3 rounded-lg p-3 text-sm" style={result.ok ? { background: '#ECFDF5', color: '#0F4C2A' } : { background: '#FEF2F2', color: '#7F1D1D' }}>
          <div className="flex items-start gap-2">{result.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5" /> : <AlertCircle className="w-4 h-4 mt-0.5" />}<span>{result.text}</span></div>
          {result.checks?.length > 0 && (
            <div className="mt-2 text-xs">
              {result.checks.map(c => <div key={c.k}>{c.ok ? '✓' : '✗'} {c.k}: {String(c.got)}{c.ok ? '' : ` (expected ${c.want})`}</div>)}
            </div>
          )}
          {result.record && result.ok && result.record.status !== 'cancelled' && (
            <button onClick={redownload} className="mt-2 inline-flex items-center gap-1 text-xs underline"><FileDown className="w-3.5 h-3.5" /> Download the form again</button>
          )}
          {!result.ok && <button onClick={() => setResult(null)} className="mt-2 inline-flex items-center gap-1 text-xs underline"><RotateCcw className="w-3.5 h-3.5" /> Back to the preview</button>}
        </div>
      )}
    </div>
  );
}

function modeLabel(mode) {
  return { new: 'New entry', change: 'Change', cancel: 'Cancel', rejoin: 'Rejoining', 'update-return': 'Update return date' }[mode] || mode;
}
