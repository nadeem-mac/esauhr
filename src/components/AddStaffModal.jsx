// =============================================================================
// AddStaffModal.jsx — HR form to add a new staff member to `employees`.
//
// Opened from the "+ Add staff" button on the Employees tab, which is shown
// to Bashaier (H94830) only. Every field marked * must be filled before the
// Save button enables; nothing important can be skipped.
//
// Data entry is in CAPITALS: text fields are upper-cased as she types and
// again before saving. Exceptions, kept on purpose so existing logic keeps
// working:
//   • email / personal email — stored lowercase (portal convention; email
//     matching and mailto links expect lowercase)
//   • gender / nationality group / working-hours group — stored as the
//     lowercase codes the rest of the portal reads ('male', 'saudi',
//     'standard'), but shown in CAPITALS in the dropdowns.
//
// The insert is a plain POST (no upsert), so an existing PSN can never be
// overwritten; duplicates are also caught client-side first. The roster
// refreshes on its own via the realtime subscription on `employees` in
// AppShell. After saving, the new staff requests a PIN from the sign-in
// page and an admin approves it in the Admin tab as usual.
// =============================================================================

import React, { useMemo, useState } from 'react';
import { X, UserPlus, Loader2, AlertCircle } from 'lucide-react';
import { directPost } from '../supabaseClient.js';

const LOCATIONS = [
  { v: 'DMM', l: 'DAMMAM' },
  { v: 'JED', l: 'JEDDAH' },
  { v: 'RYD', l: 'RIYADH' },
];
const DEPARTMENTS = [
  { v: 'BIZ', l: 'BIZ — BUSINESS', ar: 'المبيعات' },
  { v: 'CSD', l: 'CSD — CUSTOMER SERVICE', ar: 'خدمه عملاء' },
  { v: 'FIN', l: 'FIN — FINANCE', ar: 'المالية' },
  { v: 'LOG', l: 'LOG — LOGISTICS', ar: 'العمليات اللوجستية' },
  { v: 'SUP', l: 'SUP — SUPERVISORY / HR', ar: 'الموارد البشرية' },
  { v: 'RYD OFFICE', l: 'RYD OFFICE', ar: 'مكتب الرياض' },
];
const DESIGNATIONS = ['STAFF', 'SENIOR STAFF', 'ASSISTANT MANAGER', 'DEPUTY MANAGER', 'MANAGER'];
const WORK_HOURS = [
  { v: 'standard', l: 'STANDARD — 08:00 TO 17:00' },
  { v: 'sup_team', l: 'SUP TEAM — 08:00 TO 16:00' },
];

const EMPTY = {
  id: '', name: '', location: '', department: '', designation: '',
  gender: '', nationality_full: '', iqama_id: '', date_of_birth: '',
  join_date: '', email: '', personal_email: '', phone: '',
  manager_id: '', working_hours_group: 'standard', is_shift_staff: false,
};

const up = (s) => String(s || '').toUpperCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AddStaffModal({ employees = [], onClose, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [touched, setTouched] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (k, v) => setF(prev => ({ ...prev, [k]: v }));
  const touch = (k) => setTouched(t => ({ ...t, [k]: true }));

  // Line managers = active staff who already have at least one ACTIVE
  // direct report. A manager-level job title alone is not enough (e.g. an
  // Assistant Manager with no team must not appear). Falls back to all
  // active staff only if no one qualifies.
  const managers = useMemo(() => {
    const isActive = (e) => (e.employment_status || 'active') === 'active';
    const active = employees.filter(isActive);
    const mgrIds = new Set(active.map(e => e.manager_id).filter(Boolean));
    let list = active.filter(e => mgrIds.has(e.id));
    if (list.length === 0) list = active;
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [employees]);

  const existingIds = useMemo(
    () => new Set(employees.map(e => String(e.id).toUpperCase())), [employees]);
  const existingEmails = useMemo(
    () => new Set(employees.map(e => String(e.email || '').toLowerCase()).filter(Boolean)), [employees]);

  // ── Validation ────────────────────────────────────────────────────
  const errors = useMemo(() => {
    const e = {};
    const psn = up(f.id).trim();
    if (!psn) e.id = 'PSN is required.';
    else if (!/^H\d{5}$/.test(psn)) e.id = 'PSN must be H followed by 5 digits, e.g. H95049.';
    else if (existingIds.has(psn)) e.id = 'This PSN already exists in the portal.';

    const name = f.name.trim();
    if (!name) e.name = 'Full name is required.';
    else if (name.split(/\s+/).length < 2) e.name = 'Enter first and last name as in the Iqama.';

    if (!f.location) e.location = 'Select a location.';
    if (!f.department) e.department = 'Select a department.';
    if (!f.designation) e.designation = 'Select a position.';
    if (!f.gender) e.gender = 'Select gender.';
    if (!f.nationality_full.trim()) e.nationality_full = 'Nationality is required.';

    const iq = f.iqama_id.trim();
    if (!iq) e.iqama_id = 'Iqama / National ID is required.';
    else if (!/^[12]\d{9}$/.test(iq)) e.iqama_id = 'Must be 10 digits, starting with 1 (Saudi) or 2 (Iqama).';

    if (!f.date_of_birth) e.date_of_birth = 'Date of birth is required.';
    else {
      const age = (Date.now() - new Date(f.date_of_birth)) / (365.25 * 864e5);
      if (age < 18 || age > 70) e.date_of_birth = 'Check the date — staff must be 18 to 70 years old.';
    }
    if (!f.join_date) e.join_date = 'Joining date is required.';

    const em = f.email.trim().toLowerCase();
    if (!em) e.email = 'Work email is required.';
    else if (!EMAIL_RE.test(em)) e.email = 'Enter a valid email address.';
    else if (!em.endsWith('@evergreen-shipping.com.sa')) e.email = 'Work email must end with @evergreen-shipping.com.sa.';
    else if (existingEmails.has(em)) e.email = 'This email is already used by another staff.';

    const pe = f.personal_email.trim();
    if (pe && !EMAIL_RE.test(pe)) e.personal_email = 'Enter a valid email address, or leave blank.';

    const ph = f.phone.trim();
    if (!ph) e.phone = 'Mobile number is required.';
    else if (!/^\+?[\d\s-]{9,16}$/.test(ph)) e.phone = 'Enter a valid mobile number, e.g. 05XXXXXXXX.';

    if (!f.manager_id) e.manager_id = 'Select the line manager.';
    if (!f.working_hours_group) e.working_hours_group = 'Select working hours.';
    return e;
  }, [f, existingIds, existingEmails]);

  const missingCount = Object.keys(errors).length;
  const canSave = missingCount === 0 && !saving;

  async function save() {
    // Show every message if she clicks before finishing.
    setTouched(Object.fromEntries(Object.keys(EMPTY).map(k => [k, true])));
    if (missingCount > 0) return;
    setSaving(true);
    setError('');
    try {
      const nat = up(f.nationality_full).trim();
      const dept = DEPARTMENTS.find(d => d.v === f.department);
      const row = {
        id:                  up(f.id).trim(),
        name:                up(f.name).replace(/\s+/g, ' ').trim(),
        location:            f.location,
        department:          f.department,
        department_ar:       dept?.ar || null,
        designation:         up(f.designation),
        gender:              f.gender,
        nationality_full:    nat,
        nationality:         nat === 'SAUDI' ? 'saudi' : 'expat',
        iqama_id:            f.iqama_id.trim(),
        date_of_birth:       f.date_of_birth,
        join_date:           f.join_date,
        email:               f.email.trim().toLowerCase(),
        personal_email:      f.personal_email.trim().toLowerCase() || null,
        phone:               f.phone.trim(),
        manager_id:          f.manager_id,
        working_hours_group: f.working_hours_group,
        is_shift_staff:      !!f.is_shift_staff,
        employment_status:   'active',
      };
      await directPost('employees', row, { timeoutMs: 15000 });
      onSaved?.(row);
    } catch (e) {
      const msg = String(e?.message || e);
      setError(/23505|duplicate/i.test(msg)
        ? 'This PSN or email already exists. Check the roster before adding again.'
        : 'Could not save: ' + msg);
      setSaving(false);
    }
  }

  // ── Field helpers ─────────────────────────────────────────────────
  const showErr = (k) => touched[k] && errors[k];
  const box = (k) => ({
    borderColor: showErr(k) ? '#DC2626' : 'var(--border-soft)',
    background: '#FFFFFF',
  });
  const inputCls = 'w-full px-3 py-2 rounded-lg text-sm border focus:outline-none';
  const Label = ({ children, req = true }) => (
    <div className="text-[11px] mb-1" style={{ color: '#0A0A0A', fontWeight: 600, letterSpacing: '0.04em' }}>
      {children}{req && <span style={{ color: '#DC2626' }}> *</span>}
    </div>
  );
  const Err = ({ k }) => showErr(k)
    ? <div className="text-[11px] mt-1" style={{ color: '#B91C1C' }}>{errors[k]}</div> : null;

  const Text = ({ k, label, req = true, caps = true, type = 'text', placeholder, inputMode }) => (
    <div>
      <Label req={req}>{label}</Label>
      <input
        type={type} value={f[k]} placeholder={placeholder} inputMode={inputMode}
        onChange={e => set(k, caps ? up(e.target.value) : e.target.value)}
        onBlur={() => touch(k)}
        className={inputCls}
        style={{ ...box(k), textTransform: caps ? 'uppercase' : 'none' }}
      />
      <Err k={k} />
    </div>
  );
  const Select = ({ k, label, options }) => (
    <div>
      <Label>{label}</Label>
      <select value={f[k]} onChange={e => { set(k, e.target.value); touch(k); }}
        onBlur={() => touch(k)} className={inputCls} style={box(k)}>
        <option value="">— SELECT —</option>
        {options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
      <Err k={k} />
    </div>
  );
  const Section = ({ title }) => (
    <div className="text-[10px] tracking-[0.22em] pt-2" style={{ color: '#0A0A0A', fontWeight: 700 }}>{title}</div>
  );

  return (
    <div role="dialog" aria-modal="true" onClick={saving ? undefined : onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(15,23,42,0.45)',
               display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
               padding: 16, overflowY: 'auto' }}>
      <div onClick={e => e.stopPropagation()}
        style={{ background: '#FFFDF7', border: '1px solid var(--border-soft)', borderRadius: 14,
                 width: '100%', maxWidth: 720, padding: '22px 24px', margin: '24px 0' }}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <div className="text-[10px] tracking-[0.25em] mb-1" style={{ color: '#0A0A0A', fontWeight: 700 }}>NEW STAFF</div>
            <div className="serif text-lg" style={{ color: '#0A0A0A' }}>Add staff to the portal</div>
            <div className="text-xs mt-1" style={{ color: '#1F1B16' }}>
              All fields marked <span style={{ color: '#DC2626' }}>*</span> are required. Entries are saved in CAPITALS.
            </div>
          </div>
          <button onClick={onClose} disabled={saving} aria-label="Close"
            className="p-1.5 rounded-full border" style={{ borderColor: 'var(--border-soft)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <Section title="IDENTITY" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Text({ k: 'id', label: 'PSN NO.', placeholder: 'H95049' })}
            {Text({ k: 'name', label: 'FULL NAME (AS IN IQAMA)', placeholder: 'FIRST LAST' })}
            {Text({ k: 'iqama_id', label: 'IQAMA / NATIONAL ID', caps: false, inputMode: 'numeric', placeholder: '2XXXXXXXXX' })}
            {Text({ k: 'nationality_full', label: 'NATIONALITY', placeholder: 'SAUDI / INDIAN / …' })}
            {Select({ k: 'gender', label: 'GENDER', options: [{ v: 'male', l: 'MALE' }, { v: 'female', l: 'FEMALE' }] })}
            {Text({ k: 'date_of_birth', label: 'DATE OF BIRTH', type: 'date', caps: false })}
          </div>

          <Section title="EMPLOYMENT" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Select({ k: 'location', label: 'LOCATION', options: LOCATIONS })}
            {Select({ k: 'department', label: 'DEPARTMENT', options: DEPARTMENTS })}
            {Select({ k: 'designation', label: 'POSITION', options: DESIGNATIONS.map(d => ({ v: d, l: d })) })}
            {Text({ k: 'join_date', label: 'HIRE / JOINING DATE', type: 'date', caps: false })}
            {Select({ k: 'manager_id', label: 'LINE MANAGER', options: managers.map(m => ({ v: m.id, l: `${up(m.name)} · ${m.id}` })) })}
            {Select({ k: 'working_hours_group', label: 'WORKING HOURS', options: WORK_HOURS })}
          </div>
          <label className="flex items-center gap-2 text-sm" style={{ color: '#0A0A0A' }}>
            <input type="checkbox" checked={f.is_shift_staff} onChange={e => set('is_shift_staff', e.target.checked)} />
            SHIFT STAFF (MANAGER WILL SET A MONTHLY ROSTER)
          </label>

          <Section title="CONTACT" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Text({ k: 'email', label: 'WORK EMAIL', caps: false, type: 'email', placeholder: 'name@evergreen-shipping.com.sa' })}
            {Text({ k: 'phone', label: 'MOBILE NO.', caps: false, inputMode: 'tel', placeholder: '05XXXXXXXX' })}
            {Text({ k: 'personal_email', label: 'PERSONAL EMAIL', req: false, caps: false, type: 'email' })}
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 text-sm rounded-lg p-3"
            style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#7F1D1D' }}>
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> {error}
          </div>
        )}

        <div className="mt-5 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs" style={{ color: '#1F1B16' }}>
            {missingCount > 0
              ? `${missingCount} field${missingCount === 1 ? '' : 's'} still to complete`
              : 'All required details completed'}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} disabled={saving}
              className="px-4 py-2 rounded-full text-sm border" style={{ borderColor: 'var(--border-soft)' }}>
              Cancel
            </button>
            <button onClick={save} disabled={!canSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm"
              style={{ background: canSave ? '#1F4530' : '#9CA3AF', color: '#FFFFFF', fontWeight: 600,
                       cursor: canSave ? 'pointer' : 'not-allowed' }}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              {saving ? 'Saving…' : 'Save staff'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
