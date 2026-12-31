import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Inbox, ShieldCheck, ShieldAlert, X, Mail } from 'lucide-react';
import { directGet, directPatch, supabase } from '../supabaseClient.js';
import PasteEntryCard, { backDatedReason } from './PasteEntryCard.jsx';
import { logAction } from '../lib/audit.js';

// =============================================================================
// StaffFormRequestsCard: requests staff sent through the Google Form
// =============================================================================
// Rows come from staff_form_submissions (inserted by the Netlify function
// form-intake after it checks PSN + Iqama/ID). Bashaier only.
//
// Review and save opens the same checked save as the Logbook paste box,
// pre-filled with the staff's answers, so every rule (balance, overlaps,
// limits, sick certificate, read-back check) applies the same way. Once it
// saves and verifies, the PDF downloads, the submission is marked saved,
// and her mail app opens a ready email: To the staff, CC their manager,
// John Ho, James Liu and Fahad Al-Hussein, asking for signatures.
// She attaches the downloaded PDF and presses Send.
// =============================================================================

// Always copied on the signature email (Nadeem 30 Dec 2026)
const CC_ALWAYS = ['062789', 'H298143', 'H94712']; // John Ho, James Liu, Fahad Al-Hussein

const KIND_LABEL = { leave: 'Leave', permission: 'Permission', rejoining: 'Rejoining' };

const SIGNATURE =
  'Thanks and regards,\n\n' +
  'BASHAIER ALI\n' +
  'Evergreen Shipping Agency Saudi Co.,(L.L.C)\n' +
  'ESAU - SADMN SUP/ HR DEPT\n' +
  'Whatsapp: 966-54 320 9694\n' +
  'Tel: 966-013 813 8563 - Ext 8543\n' +
  'Email:bashaier.alsubaie@evergreen-shipping.com.sa';

const fmt = (iso) => iso ? new Date(String(iso).slice(0, 10) + 'T00:00:00')
  .toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const fmtDay = (iso) => iso ? new Date(String(iso).slice(0, 10) + 'T00:00:00')
  .toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '';
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : fmt(iso);
};

// Answers → the paste box's "Label: value" lines
function answersToText(a = {}) {
  return Object.entries(a).filter(([, v]) => v != null && String(v).trim() !== '')
    .map(([k, v]) => `${k}: ${String(v).replace(/\s*\n\s*/g, ' ')}`).join('\n');
}

// Back dated check on the raw answers (same rule the save uses).
function backDatedOf(sub) {
  const a = sub.answers || {};
  if (sub.kind === 'rejoining' || /cancel/i.test(a['Request'] || '')) return '';
  return backDatedReason(sub.kind, { from: a['From date'], date: a['Date'], tFrom: (a['From time'] || '').slice(0, 5) }, sub.created_at);
}

function summary(sub) {
  const a = sub.answers || {};
  if (sub.kind === 'leave') return `${a['Request'] || 'New'} · ${a['Leave type'] || ''} leave · ${fmt(a['From date'])} to ${fmt(a['To date'])}`;
  if (sub.kind === 'permission') return `${a['Request'] || 'New'} · ${a['Permission type'] || ''} · ${fmt(a['Date'])}, ${a['From time'] || ''} to ${a['To time'] || ''}`;
  return `Back at work ${fmt(a['Date returned to work'])} · leave from ${fmt(a['Leave start date'])}`;
}

function firstName(name = '') {
  const w = String(name).trim().split(/\s+/)[0] || '';
  return w.charAt(0) + w.slice(1).toLowerCase();
}

// Plain, short email in Bashaier's voice. No dashes.
function buildEmail({ kind, mode, rec, emp, leaveTypes }) {
  const ltName = (leaveTypes.find(t => t.id === rec.leave_type_id)?.name || 'leave').toLowerCase();
  const ask = 'Please print it, sign it, get your manager\'s signature and submit it to the HR office.';
  let subject, lines;
  if (kind === 'leave') {
    const dates = `from ${fmt(rec.start_date)} to ${fmt(rec.end_date)} (${rec.days} day${Number(rec.days) === 1 ? '' : 's'})`;
    if (mode === 'cancel') {
      subject = `Leave cancelled | ${emp.id} ${emp.name}`;
      lines = [`Your ${ltName} ${dates} is cancelled as you asked. No form is needed.`];
    } else if (rec.stage === 'pending_certificate') {
      subject = `Sick leave form for signature | ${emp.id} ${emp.name}`;
      lines = [`Your sick leave ${dates} is recorded. The form is attached.`,
        'Please share your Sehhaty certificate as soon as you can.', ask];
    } else {
      subject = `${mode === 'change' ? 'Revised leave' : 'Leave'} form for signature | ${emp.id} ${emp.name}`;
      lines = [`Your ${ltName} ${dates} is ${mode === 'change' ? 'updated and approved' : 'approved'}. The form is attached.`, ask];
    }
  } else if (kind === 'permission') {
    const type = rec.type === 'early_leave' ? 'early leaving' : 'late arrival';
    const when = `${fmtDay(rec.permission_date)}, ${String(rec.time_from).slice(0, 5)} to ${String(rec.time_to).slice(0, 5)}`;
    if (mode === 'cancel') {
      subject = `Permission cancelled | ${emp.id} ${emp.name}`;
      lines = [`Your permission for ${type} on ${when} is cancelled as you asked. No form is needed.`];
    } else {
      subject = `Permission form for signature | ${emp.id} ${emp.name}`;
      lines = [`Your permission for ${type} on ${when} is approved. The form is attached.`, ask];
    }
  } else {
    subject = `Rejoining report for signature | ${emp.id} ${emp.name}`;
    lines = [`Welcome back. Your return to work on ${fmt(rec.actual_return_date)} is recorded. The rejoining report is attached.`, ask];
  }
  const body = `Dear ${firstName(emp.name)},\n\n${lines.join('\n\n')}\n\n${SIGNATURE}`;
  return { subject, body };
}

function openMail({ to, cc, subject, body }) {
  const q = [];
  if (cc.length) q.push('cc=' + encodeURIComponent(cc.join(';')));
  q.push('subject=' + encodeURIComponent(subject));
  q.push('body=' + encodeURIComponent(body));
  window.location.href = `mailto:${encodeURIComponent(to)}?${q.join('&')}`;
}

export default function StaffFormRequestsCard({ me, employees = [], leaveTypes = [], onCount, onSaved }) {
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);          // submission being reviewed
  const [rejecting, setRejecting] = useState(null); // submission id
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  // History: requests already approved or rejected (last 60 days), so HR
  // has a full log of what came in, who handled it and when.
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]);
  const empMap = useMemo(() => Object.fromEntries(employees.map(e => [e.id, e])), [employees]);

  const load = useCallback(async () => {
    try {
      const r = await directGet('staff_form_submissions', 'select=*&status=eq.new&order=created_at.asc', { timeoutMs: 10000 });
      setRows(Array.isArray(r) ? r : []);
    } catch { /* keep last list */ }
  }, []);

  useEffect(() => {
    load();
    const ch = supabase.channel('staff-form-submissions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_form_submissions' }, load)
      .subscribe();
    return () => { try { supabase.removeChannel(ch); } catch {} };
  }, [load]);

  useEffect(() => { onCount?.(rows.length); }, [rows.length, onCount]);

  const loadHistory = useCallback(async () => {
    const since = new Date(Date.now() - 60 * 864e5).toISOString();
    try {
      const r = await directGet('staff_form_submissions',
        `select=id,created_at,kind,psn_typed,employee_id,verified,status,reviewed_at,reviewed_by,record_table,record_id,note,answers&status=in.(saved,rejected)&created_at=gte.${since}&order=reviewed_at.desc.nullslast&limit=200`,
        { timeoutMs: 10000 });
      setHistory(Array.isArray(r) ? r : []);
    } catch { setHistory([]); }
  }, []);
  useEffect(() => { if (showHistory) loadHistory(); }, [showHistory, loadHistory, rows.length]);

  // Flash the browser tab title while requests wait, so she notices even
  // when the portal is in a background tab. Restored when the queue empties.
  useEffect(() => {
    if (!rows.length) return undefined;
    const base = document.title.replace(/^\(\d+\) New staff request[s]? · /, '');
    const alertTitle = `(${rows.length}) New staff request${rows.length === 1 ? '' : 's'} · ${base}`;
    let on = true;
    document.title = alertTitle;
    const t = setInterval(() => { on = !on; document.title = on ? alertTitle : base; }, 1500);
    return () => { clearInterval(t); document.title = base; };
  }, [rows.length]);

  const mark = async (sub, patch) => {
    await directPatch('staff_form_submissions', 'id', sub.id,
      { ...patch, reviewed_at: new Date().toISOString(), reviewed_by: me?.id || null }, { timeoutMs: 10000 });
    setRows(rs => rs.filter(r => r.id !== sub.id));
  };

  // Called by the paste box only after the save is read back and matches.
  const handleSaved = async (rec, kind, mode) => {
    const sub = open; if (!sub || !rec) return;
    const emp = empMap[rec.employee_id];
    try {
      await mark(sub, {
        status: 'saved',
        record_table: kind === 'permission' ? 'permission_requests' : 'leave_requests',
        record_id: String(rec.id),
      });
      logAction(me, 'staff_form_approved', { targetType: 'staff_form_submissions', targetId: String(sub.id), targetLabel: `${emp?.name || sub.psn_typed} · ${kind} · ${mode}`, details: { record_id: String(rec.id) } });
    } catch (e) {
      setMsg('Saved in the system, but the request could not be marked done: ' + (e?.message || e));
    }
    if (emp?.email) {
      const mgr = emp.manager_id ? empMap[emp.manager_id] : null;
      const cc = [...new Set([mgr?.id, ...CC_ALWAYS].filter(Boolean))]
        .filter(id => id !== emp.id).map(id => empMap[id]?.email).filter(Boolean);
      const { subject, body } = buildEmail({ kind, mode, rec, emp, leaveTypes });
      setMsg(mode === 'cancel'
        ? `Done. Your email to ${emp.name} is open in your mail app.`
        : `Done. The PDF has downloaded and the email to ${emp.name} is open in your mail app. Attach the PDF and press Send.`);
      setTimeout(() => openMail({ to: emp.email, cc, subject, body }), 600);
    } else {
      setMsg(`Done, but ${emp?.name || 'this staff'} has no work email on file, so no email was opened.`);
    }
    setOpen(null);
    onSaved?.();
  };

  const reject = async (sub) => {
    try {
      await mark(sub, { status: 'rejected', note: note.trim() || null });
      const emp = sub.employee_id ? empMap[sub.employee_id] : null;
      logAction(me, 'staff_form_rejected', { targetType: 'staff_form_submissions', targetId: String(sub.id),
        targetLabel: `${emp?.name || sub.psn_typed} · ${sub.kind}`, details: { note: note.trim() || null, verified: sub.verified } });
      if (emp?.email) {
        const body = `Dear ${firstName(emp.name)},\n\nI could not process your ${KIND_LABEL[sub.kind].toLowerCase()} request from the form.` +
          `${note.trim() ? `\n\n${note.trim()}` : ''}\n\nPlease check the details and send it again, or come to the HR office.\n\n${SIGNATURE}`;
        openMail({ to: emp.email, cc: [], subject: `Your ${KIND_LABEL[sub.kind].toLowerCase()} request | ${emp.id} ${emp.name}`, body });
      }
    } catch (e) { setMsg('Could not reject: ' + (e?.message || e)); }
    setRejecting(null); setNote('');
  };

  // Empty queue: a slim line with access to the history log.
  if (!rows.length && !msg && !showHistory) {
    return (
      <div id="staff-form-requests" className="rounded-xl border px-5 py-3 esau-card flex items-center gap-2"
        style={{ borderColor: 'var(--border-soft)', background: '#FFFDF7' }}>
        <Inbox size={15} />
        <span className="text-sm" style={{ color: '#1F1B16' }}>No new staff requests</span>
        <button type="button" onClick={() => setShowHistory(true)} className="ml-auto text-xs underline" style={{ color: '#1F1B16' }}>View history</button>
      </div>
    );
  }

  return (
    <div id="staff-form-requests" className={'rounded-xl border p-5 esau-card' + (rows.length ? ' sfr-alert' : '')}
      style={{ borderColor: rows.length ? '#D4537E' : 'var(--border-soft)', borderWidth: rows.length ? 2 : 1, background: rows.length ? '#FFF7FA' : '#FFFDF7' }}>
      <style>{`
        @keyframes sfr-blink{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.25;transform:scale(1.35)}}
        .sfr-dot{width:10px;height:10px;border-radius:999px;background:#D4537E;animation:sfr-blink 1.1s ease-in-out infinite}
        @keyframes sfr-glow{0%,100%{box-shadow:0 0 0 0 rgba(212,83,126,.0)}50%{box-shadow:0 0 0 6px rgba(212,83,126,.18)}}
        .sfr-live{animation:sfr-glow 1.6s ease-in-out infinite}
        /* Whole card glows strongly while anything is waiting (Nadeem 30 Dec 2026:
           it must pull Bashaier's attention so she knows there is work to do). */
        @keyframes sfr-alert{0%,100%{box-shadow:0 0 0 0 rgba(212,83,126,.55),0 0 18px 2px rgba(212,83,126,.25)}
          50%{box-shadow:0 0 0 10px rgba(212,83,126,0),0 0 34px 10px rgba(212,83,126,.45)}}
        .sfr-alert{animation:sfr-alert 1.4s ease-in-out infinite}
        @keyframes sfr-pill{0%,100%{background:#D4537E;color:#fff}50%{background:#FBE7EE;color:#993556}}
        .sfr-pill{animation:sfr-pill 1.2s ease-in-out infinite}
        @keyframes sfr-btn{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
        .sfr-btn{animation:sfr-btn 1.4s ease-in-out infinite}
        @media (prefers-reduced-motion: reduce){.sfr-alert,.sfr-pill,.sfr-btn,.sfr-dot,.sfr-live{animation:none}}
      `}</style>
      <div className="flex items-center gap-2 mb-3">
        {rows.length > 0 ? <span className="sfr-dot" /> : <Inbox size={16} />}
        <h3 className="font-serif text-lg" style={{ color: '#1F1B16' }}>New staff requests</h3>
        {rows.length > 0 && (
          <span className="ml-1 text-xs font-semibold rounded-full px-2.5 py-0.5 sfr-pill">
            {rows.length} waiting · action needed
          </span>
        )}
        <button type="button" onClick={() => setShowHistory(v => !v)} className="ml-auto text-xs underline" style={{ color: '#1F1B16' }}>
          {showHistory ? 'Hide history' : 'View history'}
        </button>
      </div>

      {msg && (
        <div className="mb-3 text-xs rounded p-2 flex items-start gap-2" style={{ background: '#ECFDF5', color: '#065F46' }}>
          <Mail size={14} className="mt-0.5 shrink-0" /><span className="flex-1">{msg}</span>
          <button type="button" onClick={() => setMsg('')} aria-label="Close"><X size={14} /></button>
        </div>
      )}

      <div className="space-y-2">
        {rows.map(sub => {
          const emp = sub.employee_id ? empMap[sub.employee_id] : null;
          const back = backDatedOf(sub);
          // Only requests whose PSN + Iqama matched can be approved
          // (Nadeem 30 Dec 2026). A mismatch can only be rejected.
          const blocked = !emp || !!back || !sub.verified;
          return (
            <div key={sub.id} className="rounded-lg border p-3 sfr-live" style={{ borderColor: '#F1CFDB', background: '#fff' }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold rounded px-2 py-0.5" style={{ background: '#E8F1EC', color: '#1F5136' }}>{KIND_LABEL[sub.kind]}</span>
                <span className="font-semibold text-sm" style={{ color: '#1F1B16' }}>{emp?.name || sub.answers?.Name || 'Unknown'}</span>
                <span className="text-xs" style={{ color: '#1F1B16' }}>{emp?.id || sub.psn_typed}</span>
                <span className="ml-auto text-xs" style={{ color: '#1F1B16' }}>{ago(sub.created_at)}</span>
              </div>
              <div className="text-sm mt-1" style={{ color: '#1F1B16' }}>{summary(sub)}</div>
              {back && <div className="text-xs mt-1" style={{ color: '#B42318' }}>{back}</div>}
              <div className="flex flex-wrap items-center gap-2 mt-2">
                {back && (
                  <span className="text-xs font-semibold rounded px-2 py-0.5" style={{ background: '#FEE4E2', color: '#B42318' }}>Back dated</span>
                )}
                {sub.verified
                  ? <span className="text-xs inline-flex items-center gap-1" style={{ color: '#065F46' }}><ShieldCheck size={13} /> PSN and Iqama checked</span>
                  : <span className="text-xs inline-flex items-center gap-1" style={{ color: '#9F1239' }}><ShieldAlert size={13} /> PSN or Iqama did not match. This request can only be rejected.</span>}
                <div className="ml-auto flex gap-2">
                  <button type="button" onClick={() => { setRejecting(sub.id); setNote(
                    !sub.verified ? 'The PSN and Iqama or ID number you entered do not match our records. Please check them and send the request again.'
                    : back ? 'Back dated requests cannot be accepted. Please send your request before the date.' : ''); }}
                    className="text-xs rounded-md px-3 py-1.5 border" style={{ borderColor: 'var(--border-soft)', color: '#1F1B16' }}>Reject</button>
                  <button type="button" onClick={() => { setOpen(sub); setMsg(''); }} disabled={blocked}
                    title={!sub.verified ? 'PSN and Iqama did not match. This request can only be rejected.' : back ? 'Back dated requests cannot be approved. Reject it instead.' : emp ? '' : 'This PSN is not in the staff records'}
                    className={'text-xs rounded-md px-3 py-1.5 text-white disabled:opacity-50' + (blocked ? '' : ' sfr-btn')} style={{ background: blocked ? '#9CA3AF' : '#D4537E' }}>Review and approve</button>
                </div>
              </div>
              {rejecting === sub.id && (
                <div className="mt-2 flex gap-2">
                  <input value={note} onChange={e => setNote(e.target.value)} placeholder="Reason to tell the staff (optional)"
                    className="flex-1 text-xs rounded-md border px-2 py-1.5" style={{ borderColor: 'var(--border-soft)' }} />
                  <button type="button" onClick={() => reject(sub)} className="text-xs rounded-md px-3 py-1.5 text-white" style={{ background: 'var(--clay)' }}>Reject and email</button>
                  <button type="button" onClick={() => setRejecting(null)} className="text-xs px-2" style={{ color: '#1F1B16' }}>Keep</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {showHistory && (
        <div className="mt-4">
          <div className="text-xs font-semibold mb-2" style={{ color: '#1F1B16' }}>History (last 60 days)</div>
          {history.length === 0 ? (
            <div className="text-xs" style={{ color: '#1F1B16' }}>Nothing processed yet.</div>
          ) : (
            <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border-soft)' }}>
              <table className="w-full text-xs" style={{ color: '#1F1B16' }}>
                <thead style={{ background: '#F3EEE3' }}>
                  <tr>
                    <th className="px-2 py-1.5 text-left">Received</th>
                    <th className="px-2 py-1.5 text-left">Staff</th>
                    <th className="px-2 py-1.5 text-left">Request</th>
                    <th className="px-2 py-1.5 text-left">Result</th>
                    <th className="px-2 py-1.5 text-left">By</th>
                    <th className="px-2 py-1.5 text-left">On</th>
                    <th className="px-2 py-1.5 text-left">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map(h => {
                    const emp = h.employee_id ? empMap[h.employee_id] : null;
                    const by = h.reviewed_by ? (empMap[h.reviewed_by]?.name || h.reviewed_by) : '';
                    return (
                      <tr key={h.id} className="border-t" style={{ borderColor: 'var(--border-soft)' }}>
                        <td className="px-2 py-1.5 whitespace-nowrap">{fmt(h.created_at)}</td>
                        <td className="px-2 py-1.5">{emp?.name || h.psn_typed}{emp ? ` (${emp.id})` : ''}</td>
                        <td className="px-2 py-1.5">{summary(h)}</td>
                        <td className="px-2 py-1.5 font-semibold" style={{ color: h.status === 'saved' ? '#065F46' : '#B42318' }}>
                          {h.status === 'saved' ? 'Approved' : 'Rejected'}
                        </td>
                        <td className="px-2 py-1.5">{by}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap">{h.reviewed_at ? fmt(h.reviewed_at) : ''}</td>
                        <td className="px-2 py-1.5">{h.note || ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {open && createPortal(
        <div onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}
          style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 16px', overflowY: 'auto' }}>
          <div className="w-full max-w-3xl rounded-xl bg-white p-4" style={{ position: 'relative' }}>
            <button type="button" onClick={() => setOpen(null)} aria-label="Close" style={{ position: 'absolute', right: 12, top: 12 }}><X size={18} /></button>
            <h3 className="font-serif text-lg mb-1" style={{ color: '#1F1B16' }}>
              {KIND_LABEL[open.kind]} request from {empMap[open.employee_id]?.name}
            </h3>
            <p className="text-xs mb-3" style={{ color: '#1F1B16' }}>
              Check the preview, then save. After it is saved and checked in the records, the PDF downloads and your email opens with the manager, John, James and Fahad in CC.
            </p>
            {(!open.verified || backDatedOf(open)) ? (
              <div className="mb-3 text-sm rounded p-3" style={{ background: '#FFF1F2', color: '#9F1239' }}>
                This request cannot be approved: {!open.verified ? 'the PSN and Iqama did not match our records.' : 'it is back dated.'} Close this window and reject it.
              </div>
            ) : (
            <PasteEntryCard key={open.id} me={me} employees={employees} leaveTypes={leaveTypes}
              mode={open.kind} initialText={answersToText(open.answers)} onSavedRecord={handleSaved}
              receivedOnline={open.created_at} />
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
