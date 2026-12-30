import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Inbox, Loader2, Download, X, CheckCircle2, AlertCircle, Copy } from 'lucide-react';
import { supabase, directGet, directPost, directPatch } from '../supabaseClient.js';
import { calculateRequestDays } from '../lib/leaveLogic.js';
import { checkExceeds, PERMISSION_TYPES } from '../lib/permissionLogic.js';
import { downloadVacationFormForRequest } from '../lib/vacationForm.js';
import { downloadPermissionLetter } from '../lib/permissionLetter.js';
import { downloadRejoiningReportForRequest } from '../lib/rejoiningReport.js';

// =============================================================================
// StaffSubmissionsCard — HR inbox for forms staff send from /hr-forms.
//
// Each 'new' submission shows a one-line summary and two actions:
//   • Log & download form — writes the real record exactly like a Logbook
//     manual entry (approved leave_requests / permission_requests row, or
//     the rejoining fields on the leave), marks the submission 'logged',
//     then downloads the printable form (vacation PDF, permission letter,
//     rejoining report) for HR to send to the staff for signatures.
//   • Dismiss — marks it 'dismissed' (e.g. duplicate or wrong dates).
// Recently logged items stay listed so the form can be downloaded again.
// Mounted on the HR dashboard for Bashaier (and admin). Self-hides when
// there is nothing new and nothing recent.
// =============================================================================

const FORM_LABEL = { leave: 'Vacation / leave', permission: 'Permission', rejoining: 'Rejoining' };
const fmt = (iso) => iso ? new Date(String(iso).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

export default function StaffSubmissionsCard({ me, employees = [] }) {
  const [rows, setRows] = useState([]);
  const [recent, setRecent] = useState([]);
  const [leaveTypes, setLeaveTypes] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [msg, setMsg] = useState(null);
  const [copied, setCopied] = useState(false);

  const empMap = useMemo(() => Object.fromEntries(employees.map(e => [e.id, e])), [employees]);
  const formLink = typeof window !== 'undefined' ? `${window.location.origin}/hr-forms` : '/hr-forms';

  const load = useCallback(async () => {
    try {
      const [n, r] = await Promise.all([
        directGet('staff_form_submissions', 'select=*&status=eq.new&order=submitted_at.asc', { timeoutMs: 10000 }),
        directGet('staff_form_submissions', 'select=*&status=eq.logged&order=processed_at.desc&limit=8', { timeoutMs: 10000 }),
      ]);
      setRows(n || []); setRecent(r || []);
    } catch (e) { console.warn('staff submissions load failed', e?.message || e); }
  }, []);

  useEffect(() => {
    load();
    directGet('leave_types', 'select=*', { timeoutMs: 8000 }).then(t => setLeaveTypes(t || [])).catch(() => {});
    directGet('public_holidays', 'select=date,name', { timeoutMs: 8000 }).then(h => setHolidays(h || [])).catch(() => {});
    const ch = supabase?.channel('hr-staff-form-submissions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_form_submissions' }, () => load())
      .subscribe();
    return () => { try { ch && supabase.removeChannel(ch); } catch {} };
  }, [load]);

  function summary(s) {
    const p = s.payload || {};
    if (s.form_type === 'leave') {
      const lt = leaveTypes.find(t => t.id === p.leave_type_id)?.name || p.leave_type_id;
      return `${lt}: ${fmt(p.start_date)} to ${fmt(p.end_date)}${p.is_half_day ? ' (half day)' : ''} · ${p.reason || ''}`;
    }
    if (s.form_type === 'permission') {
      return `${PERMISSION_TYPES[p.type]?.label || p.type}: ${fmt(p.permission_date)}, ${p.time_from} to ${p.time_to} · ${p.reason || ''}`;
    }
    return `Returned ${fmt(p.return_date)}${p.notes ? ' · ' + p.notes : ''}`;
  }

  async function download(s, record) {
    const emp = empMap[s.employee_id];
    if (s.form_type === 'leave') {
      await downloadVacationFormForRequest(record, empMap);
    } else if (s.form_type === 'permission') {
      const manager = emp?.manager_id ? empMap[emp.manager_id] : null;
      await downloadPermissionLetter({ employee: emp, manager, hrApprover: me, request: record, manual: true });
    } else {
      await downloadRejoiningReportForRequest(record, empMap, true);
    }
  }

  async function fetchRecord(s) {
    const table = s.form_type === 'permission' ? 'permission_requests' : 'leave_requests';
    const id = s.form_type === 'rejoining' ? s.payload?.leave_id : s.record_id;
    const r = await directGet(table, `select=*&id=eq.${encodeURIComponent(id)}`, { timeoutMs: 10000 });
    return Array.isArray(r) ? r[0] : r;
  }

  async function logIt(s) {
    setBusyId(s.id); setMsg(null);
    const emp = empMap[s.employee_id];
    const p = s.payload || {};
    const received = fmt(s.submitted_at);
    try {
      let recordId = null, record = null;
      if (s.form_type === 'leave') {
        const lt = leaveTypes.find(t => t.id === p.leave_type_id);
        const days = calculateRequestDays(p.start_date, p.end_date, lt, holidays, !!p.is_half_day);
        const atIso = new Date(s.submitted_at).toISOString();
        const subIds = p.substitute_psn && empMap[p.substitute_psn] ? [p.substitute_psn] : [];
        const subDecisions = Object.fromEntries(subIds.map(id => [id, { decision: 'accepted', at: atIso }]));
        const extra = [p.reason, p.contact ? `Contact during leave: ${p.contact}` : ''].filter(Boolean).join(' · ');
        const created = await directPost('leave_requests', {
          employee_id: s.employee_id, leave_type_id: p.leave_type_id,
          start_date: p.start_date, end_date: p.end_date, days,
          is_half_day: p.is_half_day || null,
          reason: `Manual entry · staff form received ${received}${extra ? ' · ' + extra : ''}`,
          stage: 'approved', status: 'approved',
          requested_at: atIso, manager_decided_at: atIso, hr_decided_at: atIso,
          manager_decided_by: emp?.manager_id || null, hr_decided_by: me?.id || null,
          substitute_ids: subIds, substitute_decisions: subDecisions,
          requested_by: me?.id || null,
        }, { timeoutMs: 12000 });
        record = Array.isArray(created) ? created[0] : created;
        recordId = record?.id;
      } else if (s.form_type === 'permission') {
        const [h1, m1] = p.time_from.split(':').map(Number), [h2, m2] = p.time_to.split(':').map(Number);
        const hours = Math.round((((h2 * 60 + m2) - (h1 * 60 + m1)) / 60) * 10) / 10;
        const month = String(p.permission_date).slice(0, 7);
        const monthRows = await directGet('permission_requests',
          `select=hours,status&employee_id=eq.${encodeURIComponent(s.employee_id)}&permission_date=gte.${month}-01&permission_date=lte.${month}-31`,
          { timeoutMs: 10000 }).catch(() => []);
        const exceed = checkExceeds(monthRows || [], hours);
        const now = new Date().toISOString();
        const created = await directPost('permission_requests', {
          employee_id: s.employee_id, type: p.type, permission_date: p.permission_date,
          time_from: p.time_from, time_to: p.time_to, hours,
          reason: `Manual entry · ${p.reason || 'Staff form'}`,
          exceeds_quota: !!exceed.willExceed,
          requested_at: now, requested_by: me.id,
          stage: 'approved', status: 'approved',
          manager_decided_at: now, manager_decided_by: me.id,
          hr_decided_at: now, hr_decided_by: me.id,
        }, { timeoutMs: 12000 });
        record = Array.isArray(created) ? created[0] : created;
        recordId = record?.id;
      } else {
        const now = new Date().toISOString();
        await directPatch('leave_requests', 'id', p.leave_id, {
          actual_return_date: p.return_date, return_notes: p.notes || null,
          return_submitted_at: now,
          return_manager_decided_at: now, return_manager_decided_by: emp?.manager_id || me.id,
          return_hr_decided_at: now, return_hr_decided_by: me.id,
          return_stage: 'approved', return_rejection_reason: null,
        }, { timeoutMs: 12000 });
        recordId = p.leave_id;
        record = await fetchRecord({ ...s, record_id: recordId });
      }
      await directPatch('staff_form_submissions', 'id', s.id, {
        status: 'logged', processed_at: new Date().toISOString(), processed_by: me?.id || null, record_id: recordId ? String(recordId) : null,
      }, { timeoutMs: 8000 });
      try { if (record) await download(s, record); } catch (e) { setMsg({ kind: 'err', text: 'Logged, but the form did not download: ' + (e?.message || e) + '. Use Download below.' }); }
      setMsg(m => m || { kind: 'ok', text: `Logged for ${emp?.name || s.employee_id}. The form has been downloaded; send it to them to print and sign.` });
      load();
    } catch (e) {
      setMsg({ kind: 'err', text: 'Could not log it: ' + (e?.message || e) });
    } finally { setBusyId(null); }
  }

  async function dismiss(s) {
    if (!window.confirm(`Dismiss this ${FORM_LABEL[s.form_type].toLowerCase()} form from ${empMap[s.employee_id]?.name || s.employee_id}? Nothing will be logged.`)) return;
    setBusyId(s.id);
    try {
      await directPatch('staff_form_submissions', 'id', s.id, { status: 'dismissed', processed_at: new Date().toISOString(), processed_by: me?.id || null }, { timeoutMs: 8000 });
      load();
    } catch (e) { setMsg({ kind: 'err', text: e?.message || String(e) }); }
    finally { setBusyId(null); }
  }

  async function redownload(s) {
    setBusyId(s.id); setMsg(null);
    try { const rec = await fetchRecord(s); if (!rec) throw new Error('Record not found'); await download(s, rec); }
    catch (e) { setMsg({ kind: 'err', text: e?.message || String(e) }); }
    finally { setBusyId(null); }
  }

  const Item = ({ s, logged }) => {
    const emp = empMap[s.employee_id];
    return (
      <div className="flex items-start justify-between gap-3 py-3" style={{ borderTop: '1px solid #F1F0EA' }}>
        <div className="min-w-0">
          <div className="text-sm" style={{ color: '#0A0A0A', fontWeight: 600 }}>
            {emp?.name || s.employee_id} <span style={{ fontWeight: 400 }}>· {s.employee_id} · {FORM_LABEL[s.form_type]}</span>
          </div>
          <div className="text-xs mt-0.5" style={{ color: '#1F1B16' }}>{summary(s)}</div>
          <div className="text-[11px] mt-0.5" style={{ color: '#1F1B16', opacity: 0.7 }}>
            {logged ? `Logged ${fmt(s.processed_at)}` : `Received ${fmt(s.submitted_at)}`}
          </div>
        </div>
        <div className="flex gap-2 flex-shrink-0">
          {logged ? (
            <button onClick={() => redownload(s)} disabled={busyId === s.id}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs border" style={{ borderColor: 'var(--border-soft)' }}>
              {busyId === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Download
            </button>
          ) : (<>
            <button onClick={() => logIt(s)} disabled={busyId === s.id}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs"
              style={{ background: '#0F4C2A', color: '#fff', fontWeight: 600 }}>
              {busyId === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />} Log & download form
            </button>
            <button onClick={() => dismiss(s)} disabled={busyId === s.id} title="Dismiss"
              className="inline-flex items-center px-2 py-1.5 rounded-full text-xs border" style={{ borderColor: 'var(--border-soft)' }}>
              <X className="w-3.5 h-3.5" />
            </button>
          </>)}
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-xl border p-5 esau-card" style={{ borderColor: 'var(--border-soft)', background: '#FFFDF7' }}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Inbox className="w-4 h-4" />
          <span className="serif text-lg" style={{ color: '#0A0A0A' }}>Staff form submissions</span>
          {rows.length > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: '#FEF3C7', color: '#854F0B', fontWeight: 700 }}>{rows.length} new</span>
          )}
        </div>
        <button onClick={async () => { try { await navigator.clipboard.writeText(formLink); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch {} }}
          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-full border" style={{ borderColor: 'var(--border-soft)' }}
          title={formLink}>
          <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy staff form link'}
        </button>
      </div>
      <div className="text-xs mt-1" style={{ color: '#1F1B16' }}>
        Staff fill these in at {formLink.replace(/^https?:\/\//, '')} with their PSN and Iqama. Log each one to add it to the records and get the form to send back for signatures.
      </div>
      {msg && (
        <div className="mt-3 text-sm rounded-lg p-2.5 flex items-start gap-2"
          style={msg.kind === 'ok' ? { background: '#ECFDF5', color: '#0F4C2A' } : { background: '#FEF2F2', color: '#7F1D1D' }}>
          {msg.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 mt-0.5" /> : <AlertCircle className="w-4 h-4 mt-0.5" />} {msg.text}
        </div>
      )}
      <div className="mt-2">
        {rows.length === 0 && <div className="text-sm py-3" style={{ color: '#1F1B16' }}>No new forms.</div>}
        {rows.map(s => <Item key={s.id} s={s} />)}
      </div>
      {recent.length > 0 && (
        <details className="mt-2">
          <summary className="text-xs cursor-pointer" style={{ color: '#1F1B16', fontWeight: 600 }}>Recently logged ({recent.length})</summary>
          {recent.map(s => <Item key={s.id} s={s} logged />)}
        </details>
      )}
    </div>
  );
}
