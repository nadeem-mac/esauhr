import React, { useMemo, useState } from 'react';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabaseClient.js';
import { LATE_ARRIVAL_REASONS, EARLY_LEAVE_REASONS } from '../lib/permissionLogic.js';

// =============================================================================
// StaffFormsPage — public HR forms at /hr-forms (no login, no portal chrome).
//
// Staff fill in a vacation / leave request, a permission request or a
// rejoining report. They identify themselves with PSN + Iqama / National ID;
// the staff_form_verify RPC checks both against HR records and returns only
// their name, department, leave types and their own open leaves. The form
// goes to HR through staff_form_submit and lands in the "Staff form
// submissions" card on the HR dashboard, where HR logs it and sends back the
// printable form for signatures.
//
// Deliberately neutral: it reads as an HR department form. It does not
// mention or link to the portal. Data entry is in CAPITALS where it's text.
// =============================================================================

async function rpc(name, args) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: ctrl.signal,
    });
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (!r.ok) throw new Error(data?.message || 'Something went wrong. Please try again.');
    return data;
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error('The connection timed out. Please try again.');
    throw e;
  } finally { clearTimeout(t); }
}

const up = (s) => String(s || '').toUpperCase();
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmt = (iso) => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';

const FORMS = [
  { id: 'leave', label: 'Vacation / leave request' },
  { id: 'permission', label: 'Permission request' },
  { id: 'rejoining', label: 'Rejoining report' },
];

export default function StaffFormsPage() {
  const [psn, setPsn] = useState('');
  const [iqama, setIqama] = useState('');
  const [me, setMe] = useState(null);         // verify result
  const [form, setForm] = useState('leave');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);     // { type }

  // form fields
  const [f, setF] = useState({});
  const set = (k, v) => setF(prev => ({ ...prev, [k]: v }));

  async function verify(e) {
    e.preventDefault();
    setError('');
    const p = up(psn).trim(), q = iqama.replace(/\D/g, '');
    if (!/^H\d{5}$/.test(p)) { setError('Enter your PSN, e.g. H94328.'); return; }
    if (q.length !== 10) { setError('Enter your 10-digit Iqama or National ID number.'); return; }
    setBusy(true);
    try {
      const res = await rpc('staff_form_verify', { p_psn: p, p_iqama: q });
      if (!res) { setError('PSN and Iqama / National ID do not match our records. Please check and try again, or contact HR.'); return; }
      setMe(res); setF({});
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  // ── validation per form ─────────────────────────────────────────
  const problems = useMemo(() => {
    const p = [];
    if (form === 'leave') {
      if (!f.leave_type_id) p.push('Choose the leave type.');
      if (!f.start_date) p.push('Enter the first day of leave.');
      if (!f.end_date) p.push('Enter the last day of leave.');
      if (f.start_date && f.end_date && f.end_date < f.start_date) p.push('The last day cannot be before the first day.');
      if (!String(f.reason || '').trim()) p.push('Enter the reason.');
      if (!String(f.contact || '').trim()) p.push('Enter a phone number we can reach you on during leave.');
    } else if (form === 'permission') {
      if (!f.type) p.push('Choose late arrival or early leaving.');
      if (!f.permission_date) p.push('Enter the date.');
      if (!f.time_from || !f.time_to) p.push('Enter the time from and to.');
      if (f.time_from && f.time_to && f.time_to <= f.time_from) p.push('The end time must be after the start time.');
      if (f.time_from && f.time_to && f.time_to > f.time_from) {
        const [h1, m1] = f.time_from.split(':').map(Number), [h2, m2] = f.time_to.split(':').map(Number);
        if ((h2 * 60 + m2) - (h1 * 60 + m1) > 60) p.push('A permission can be up to 1 hour.');
      }
      if (!f.reason_cat) p.push('Choose the reason.');
      if (f.reason_cat === 'Other' && !String(f.reason_other || '').trim()) p.push('Describe the reason.');
    } else {
      if (!f.leave_id) p.push('Choose the leave you are returning from.');
      if (!f.return_date) p.push('Enter the date you returned to work.');
    }
    return p;
  }, [form, f]);

  async function submit(e) {
    e.preventDefault();
    if (problems.length) { setError(problems[0]); return; }
    setError(''); setBusy(true);
    try {
      let payload;
      if (form === 'leave') {
        payload = {
          leave_type_id: f.leave_type_id, start_date: f.start_date, end_date: f.end_date,
          is_half_day: !!f.is_half_day && f.start_date === f.end_date,
          reason: up(f.reason).trim(), contact: String(f.contact).trim(),
          substitute_psn: up(f.substitute_psn).trim() || null,
          application_date: todayIso(),
        };
      } else if (form === 'permission') {
        payload = {
          type: f.type, permission_date: f.permission_date, time_from: f.time_from, time_to: f.time_to,
          reason: f.reason_cat === 'Other' ? up(f.reason_other).trim() : f.reason_cat,
        };
      } else {
        payload = { leave_id: f.leave_id, return_date: f.return_date, notes: up(f.notes).trim() || null };
      }
      await rpc('staff_form_submit', { p_psn: me.id, p_iqama: iqama.replace(/\D/g, ''), p_type: form, p_payload: payload });
      setDone({ type: form });
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const reasons = f.type === 'early_leave' ? EARLY_LEAVE_REASONS : LATE_ARRIVAL_REASONS;
  const typeName = (id) => me?.leave_types?.find(t => t.id === id)?.name || id;

  return (
    <div className="sf">
      <style>{`
        .sf{min-height:100vh;background:#F5F3EE;color:#1F1B16;font:16px/1.55 Inter,system-ui,sans-serif}
        .sf-top{background:#0F4C2A;color:#fff;padding:18px 20px}
        .sf-top b{font-family:Fraunces,serif;font-size:20px;font-weight:600;display:block}
        .sf-top span{font-size:13px;opacity:.9}
        .sf-main{max-width:640px;margin:24px auto;padding:0 16px 40px}
        .sf-card{background:#fff;border:1px solid #E4DED3;border-radius:14px;padding:22px}
        .sf h1{font-family:Fraunces,serif;font-weight:600;font-size:26px;margin:0 0 6px}
        .sf p.sub{margin:0 0 18px;font-size:14px}
        .sf label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}
        .sf input,.sf select,.sf textarea{width:100%;font-size:16px;padding:10px 12px;border:1px solid #D9D2C5;border-radius:10px;background:#fff;color:#1F1B16}
        .sf input:focus,.sf select:focus,.sf textarea:focus{outline:2px solid #0F4C2A;outline-offset:1px}
        .sf .caps{text-transform:uppercase}
        .sf .row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
        .sf .btn{margin-top:20px;width:100%;min-height:46px;border:0;border-radius:12px;background:#0F4C2A;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
        .sf .btn:disabled{opacity:.6;cursor:default}
        .sf .tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
        .sf .tab{min-height:40px;padding:8px 14px;border-radius:999px;border:1px solid #D9D2C5;background:#fff;font-size:14px;cursor:pointer}
        .sf .tab.on{background:#0F4C2A;border-color:#0F4C2A;color:#fff}
        .sf .who{background:#EEF6F0;border-radius:10px;padding:10px 12px;font-size:14px;margin-bottom:16px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
        .sf .err{margin-top:14px;background:#FEF2F2;border:1px solid #FCA5A5;color:#7F1D1D;border-radius:10px;padding:10px 12px;font-size:14px}
        .sf .hint{font-size:12px;margin-top:4px}
        .sf .link{background:none;border:0;color:#0F4C2A;text-decoration:underline;cursor:pointer;font-size:14px;padding:0}
        @media(max-width:520px){.sf .row{grid-template-columns:1fr}}
      `}</style>
      <div className="sf-top">
        <b>Evergreen Shipping Agency Saudi</b>
        <span>Human Resources · Staff forms</span>
      </div>

      <main className="sf-main">
        {done ? (
          <div className="sf-card">
            <h1>Thank you, {me?.name?.split(' ')[0]}</h1>
            <p className="sub">HR has received your {FORMS.find(x => x.id === done.type)?.label.toLowerCase()}. HR will send you the form by email. Please print it, get the signatures needed, and hand it to HR.</p>
            <button className="btn" onClick={() => { setDone(null); setF({}); }}>Fill in another form</button>
          </div>
        ) : !me ? (
          <form className="sf-card" onSubmit={verify}>
            <h1>HR staff forms</h1>
            <p className="sub">Enter your PSN and Iqama / National ID number to continue.</p>
            <label htmlFor="sf-psn">PSN</label>
            <input id="sf-psn" className="caps" value={psn} onChange={e => setPsn(up(e.target.value))} placeholder="H94328" autoComplete="off" />
            <label htmlFor="sf-iq">Iqama / National ID number</label>
            <input id="sf-iq" inputMode="numeric" value={iqama} onChange={e => setIqama(e.target.value.replace(/\D/g, '').slice(0, 10))} placeholder="10 digits" autoComplete="off" />
            {error && <div className="err">{error}</div>}
            <button className="btn" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
          </form>
        ) : (
          <form className="sf-card" onSubmit={submit}>
            <div className="who">
              <span><strong>{me.name}</strong> · {me.id} · {me.department}</span>
              <button type="button" className="link" onClick={() => { setMe(null); setIqama(''); setF({}); setError(''); }}>Not you?</button>
            </div>
            <div className="tabs" role="tablist">
              {FORMS.map(x => (
                <button key={x.id} type="button" className={'tab' + (form === x.id ? ' on' : '')}
                  onClick={() => { setForm(x.id); setF({}); setError(''); }}>{x.label}</button>
              ))}
            </div>

            {form === 'leave' && (<>
              <label htmlFor="lv-type">Leave type</label>
              <select id="lv-type" value={f.leave_type_id || ''} onChange={e => set('leave_type_id', e.target.value)}>
                <option value="">Select</option>
                {(me.leave_types || []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <div className="row">
                <div><label htmlFor="lv-s">First day of leave</label><input id="lv-s" type="date" value={f.start_date || ''} onChange={e => set('start_date', e.target.value)} /></div>
                <div><label htmlFor="lv-e">Last day of leave</label><input id="lv-e" type="date" value={f.end_date || ''} min={f.start_date || undefined} onChange={e => set('end_date', e.target.value)} /></div>
              </div>
              {f.start_date && f.start_date === f.end_date && (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 500 }}>
                  <input id="lv-half" type="checkbox" style={{ width: 'auto' }} checked={!!f.is_half_day} onChange={e => set('is_half_day', e.target.checked)} /> Half day
                </label>
              )}
              <label htmlFor="lv-r">Reason</label>
              <textarea id="lv-r" className="caps" rows={3} value={f.reason || ''} onChange={e => set('reason', up(e.target.value))} />
              <label htmlFor="lv-c">Phone number during leave</label>
              <input id="lv-c" inputMode="tel" value={f.contact || ''} onChange={e => set('contact', e.target.value)} placeholder="05XXXXXXXX" />
              <label htmlFor="lv-sub">Colleague covering your work (PSN, optional)</label>
              <input id="lv-sub" className="caps" value={f.substitute_psn || ''} onChange={e => set('substitute_psn', up(e.target.value))} placeholder="H9XXXX" />
            </>)}

            {form === 'permission' && (<>
              <label htmlFor="pm-t">Permission type</label>
              <select id="pm-t" value={f.type || ''} onChange={e => { set('type', e.target.value); set('reason_cat', ''); }}>
                <option value="">Select</option>
                <option value="late_arrival">Late arrival</option>
                <option value="early_leave">Early leaving</option>
              </select>
              <label htmlFor="pm-d">Date</label>
              <input id="pm-d" type="date" value={f.permission_date || ''} onChange={e => set('permission_date', e.target.value)} />
              <div className="row">
                <div><label htmlFor="pm-f">From</label><input id="pm-f" type="time" value={f.time_from || ''} onChange={e => set('time_from', e.target.value)} /></div>
                <div><label htmlFor="pm-to">To</label><input id="pm-to" type="time" value={f.time_to || ''} onChange={e => set('time_to', e.target.value)} /></div>
              </div>
              <div className="hint">Up to 1 hour. You have 3 permissions a month.</div>
              <label htmlFor="pm-r">Reason</label>
              <select id="pm-r" value={f.reason_cat || ''} onChange={e => set('reason_cat', e.target.value)} disabled={!f.type}>
                <option value="">{f.type ? 'Select' : 'Choose the type first'}</option>
                {reasons.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
              {f.reason_cat === 'Other' && (<>
                <label htmlFor="pm-o">Describe the reason</label>
                <input id="pm-o" className="caps" value={f.reason_other || ''} onChange={e => set('reason_other', up(e.target.value))} />
              </>)}
            </>)}

            {form === 'rejoining' && (<>
              {(me.open_leaves || []).length === 0 ? (
                <p className="sub" style={{ marginTop: 4 }}>We could not find a recent leave for you that is waiting for a rejoining report. Please contact HR.</p>
              ) : (<>
                <label htmlFor="rj-l">Leave you are returning from</label>
                <select id="rj-l" value={f.leave_id || ''} onChange={e => set('leave_id', e.target.value)}>
                  <option value="">Select</option>
                  {me.open_leaves.map(l => <option key={l.id} value={l.id}>{typeName(l.leave_type_id)}: {fmt(l.start_date)} to {fmt(l.end_date)}</option>)}
                </select>
                <label htmlFor="rj-d">Date you returned to work</label>
                <input id="rj-d" type="date" value={f.return_date || ''} onChange={e => set('return_date', e.target.value)} />
                <label htmlFor="rj-n">Notes (optional)</label>
                <textarea id="rj-n" className="caps" rows={2} value={f.notes || ''} onChange={e => set('notes', up(e.target.value))} />
              </>)}
            </>)}

            {error && <div className="err">{error}</div>}
            <button className="btn" disabled={busy || (form === 'rejoining' && !(me.open_leaves || []).length)}>
              {busy ? 'Sending…' : 'Send to HR'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
