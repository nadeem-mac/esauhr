import React, { useMemo, useState } from 'react';
import { Search, Users, EyeOff, Eye, UserPlus, FileSpreadsheet } from 'lucide-react';
import LeaveBalanceReport from './LeaveBalanceReport.jsx';
import AddStaffModal from './AddStaffModal.jsx';
import { Avatar, Empty } from './Dashboard.jsx';
import StaffRosterCard from './StaffRosterCard.jsx';
import { displayBalance, LOCATION_LABELS, calculateBalance, isActiveEmployee } from '../lib/leaveLogic.js';

// Only Bashaier (HR) can add new staff from this tab.
const ADD_STAFF_PSNS = new Set(['H94830']);

export default function Employees({ employees, leaveTypes, requests, balances, onSelect, me }) {
  const [search, setSearch] = useState('');
  const canAddStaff = ADD_STAFF_PSNS.has(String(me?.id || '').toUpperCase());
  const [addOpen, setAddOpen] = useState(false);
  // Leave report: admin and HR reviewer only (Nadeem 30 Dec 2026).
  const canSeeReport = !!(me?.is_admin || me?.is_hr_reviewer);
  const [reportOpen, setReportOpen] = useState(false);
  const [addedMsg, setAddedMsg] = useState('');
  const [location, setLocation] = useState('ALL');
  const [department, setDepartment] = useState('ALL');
  // Show-inactive toggle. Default OFF — Bashaier asked for inactive
  // staff to NOT appear in the active roster, but accessible when
  // she explicitly wants to see them. Toggle on adds them back to
  // the visible list (with a muted 'INACTIVE' chip on their row so
  // they don't get confused with active staff).
  const [showInactive, setShowInactive] = useState(false);

  const locations = useMemo(() => ['ALL', ...Array.from(new Set(employees.map(e => e.location)))], [employees]);
  const departments = useMemo(() => ['ALL', ...Array.from(new Set(employees.map(e => e.department)))], [employees]);

  // Two-pass filter: first the active/inactive scope, then the user's
  // search/location/dept filters. Counts derived from the post-scope
  // list so 'N people' reflects exactly what's visible.
  const inactiveCount = useMemo(
    () => (employees || []).filter(e => !isActiveEmployee(e)).length,
    [employees]
  );
  const filtered = useMemo(() => employees.filter(e => {
    // Default view shows active only. Toggling 'Show inactive' SWITCHES to
    // showing inactive only (active hidden), across all depts/locations.
    const active = isActiveEmployee(e);
    if (showInactive ? active : !active) return false;
    if (location !== 'ALL' && e.location !== location) return false;
    if (department !== 'ALL' && e.department !== department) return false;
    if (search) {
      const s = search.toLowerCase();
      if (!e.name.toLowerCase().includes(s) && !e.id.toLowerCase().includes(s)) return false;
    }
    return true;
  }), [employees, location, department, search, showInactive]);

  const annualType = leaveTypes.find(t => t.id === 'annual');

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[10px] tracking-[0.25em] opacity-50 mb-2">ROSTER</div>
        <h1 className="serif text-4xl" style={{ fontWeight: 500, letterSpacing: '-0.02em' }}>
          {filtered.length} {showInactive ? 'inactive' : ''} {filtered.length === 1 ? 'person' : 'people'}
          {showInactive && (
            <span className="text-base ml-3 opacity-50" style={{ fontWeight: 400 }}>
              · active hidden
            </span>
          )}
        </h1>
      </div>

      {addedMsg && (
        <div className="rounded-xl border p-3 text-sm flex items-start justify-between gap-3"
          style={{ background: '#ECFDF5', borderColor: '#A7F3D0', color: '#0F4C2A' }}>
          <span>{addedMsg}</span>
          <button onClick={() => setAddedMsg('')} className="text-xs underline">Dismiss</button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        {canSeeReport && (
          <button type="button" onClick={() => setReportOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm border"
            style={{ borderColor: '#1F4530', color: '#1F4530', fontWeight: 600, background: '#FFFFFF' }}>
            <FileSpreadsheet className="w-4 h-4" /> Leave report
          </button>
        )}
        {reportOpen && (
          <LeaveBalanceReport employees={employees} leaveTypes={leaveTypes} requests={requests}
            balances={balances} onClose={() => setReportOpen(false)} />
        )}
        {canAddStaff && (
          <button type="button" onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm"
            style={{ background: '#1F4530', color: '#FFFFFF', fontWeight: 600 }}>
            <UserPlus className="w-4 h-4" /> Add staff
          </button>
        )}
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 opacity-40"/>
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search name or ID…"
            className="w-full pl-9 pr-3 py-2 rounded-full text-sm border bg-transparent focus:outline-none"
            style={{ borderColor: 'var(--border-soft)' }}/>
        </div>
        <select value={location} onChange={e => setLocation(e.target.value)}
          className="px-3 py-2 rounded-full text-sm border bg-transparent"
          style={{ borderColor: 'var(--border-soft)' }}>
          {locations.map(l => <option key={l} value={l}>{l === 'ALL' ? 'All locations' : (LOCATION_LABELS[l] || l)}</option>)}
        </select>
        <select value={department} onChange={e => setDepartment(e.target.value)}
          className="px-3 py-2 rounded-full text-sm border bg-transparent"
          style={{ borderColor: 'var(--border-soft)' }}>
          {departments.map(d => <option key={d} value={d}>{d === 'ALL' ? 'All departments' : d}</option>)}
        </select>

        {/* Show-inactive toggle. Pill-style button that switches state
            inline; surfaces the inactive count when off so admin knows
            how many archived rows are out of view. Hidden entirely
            when there are no inactive rows. */}
        {inactiveCount > 0 && (
          <button
            type="button"
            onClick={() => setShowInactive(v => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm border transition-colors"
            style={{
              borderColor: showInactive ? '#1F4530' : 'var(--border-soft)',
              background:  showInactive ? '#ECFDF5' : 'transparent',
              color:       showInactive ? '#1F4530' : '#0A0A0A',
              fontWeight:  showInactive ? 600 : 500,
              cursor:      'pointer',
            }}
            title={showInactive
              ? 'Hide inactive employees from the list'
              : `Show ${inactiveCount} inactive employee${inactiveCount === 1 ? '' : 's'}`}
          >
            {showInactive
              ? <><Eye className="w-3.5 h-3.5"/> Showing inactive ({inactiveCount})</>
              : <><EyeOff className="w-3.5 h-3.5"/> Show inactive ({inactiveCount})</>}
          </button>
        )}
      </div>

      <StaffRosterCard employees={employees} />

      <div className="rounded-xl border overflow-hidden"
           style={{ borderColor: 'var(--border-soft)', background: '#FFFFFF' }}>
        <div className="hidden md:grid grid-cols-12 gap-3 px-4 py-3 text-[10px] tracking-widest opacity-60 border-b"
             style={{ borderColor: 'var(--border-soft)' }}>
          <div className="col-span-5">NAME</div>
          <div className="col-span-2">ID</div>
          <div className="col-span-2">DEPT · LOCATION</div>
          <div className="col-span-3 text-right">ANNUAL LEAVE</div>
        </div>
        {filtered.length === 0 ? (
          <Empty icon={Users} message="No employees match your filters."/>
        ) : (
          filtered.map(emp => {
            const bal = annualType ? calculateBalance({
              employee: emp,
              leaveType: annualType,
              year: new Date().getFullYear(),
              requests,
              adjustments: balances.find(b => b.employee_id === emp.id && b.leave_type_id === 'annual' && b.year === new Date().getFullYear()) || {},
            }) : null;

            const pct = bal && bal.total > 0 ? Math.min(100, ((bal.used + bal.pending) / bal.total) * 100) : 0;
            const inactive = !isActiveEmployee(emp);

            return (
              <button key={emp.id} onClick={() => onSelect(emp)}
                className="w-full grid grid-cols-1 md:grid-cols-12 gap-3 px-4 py-3 text-left border-b hover:bg-black/[0.02] transition-colors"
                style={{
                  borderColor: 'var(--border-soft)',
                  /* Inactive rows render with reduced opacity + a muted
                     background so they read as 'archived' at a glance
                     without being too ghosted to interact with. */
                  opacity: inactive ? 0.65 : 1,
                  background: inactive ? '#FAFAF7' : 'transparent',
                }}>
                <div className="col-span-5 flex items-center gap-3">
                  <Avatar id={emp.id} name={emp.name}/>
                  <div className="min-w-0">
                    <div className="text-sm truncate flex items-center gap-2" style={{ fontWeight: 500 }}>
                      {emp.name}
                      {inactive && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded-full"
                              style={{
                                background: '#FEF3C7', color: '#92400E',
                                fontWeight: 700, letterSpacing: '0.08em',
                              }}>
                          {(emp.employment_status || 'inactive').toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="text-xs opacity-50 md:hidden mono">{emp.id}</div>
                  </div>
                </div>
                <div className="col-span-2 hidden md:flex items-center text-sm mono opacity-70">{emp.id}</div>
                <div className="col-span-2 hidden md:flex items-center text-sm opacity-80">{emp.department} · {emp.location}</div>
                <div className="col-span-3 flex md:justify-end items-center gap-3">
                  {bal && (
                    <>
                      <div className="flex-1 md:flex-none md:w-24">
                        <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--border-soft)' }}>
                          <div className="h-full transition-all" style={{
                            width: `${pct}%`,
                            background: pct > 80 ? 'var(--clay)' : 'var(--evergreen-500)',
                          }}/>
                        </div>
                      </div>
                      <div className="text-right min-w-[70px]">
                        <div className="text-sm" style={{ fontWeight: 500 }}>
                          {displayBalance(bal).remaining}<span className="opacity-40 text-xs"> / {displayBalance(bal).total}</span>
                        </div>
                        <div className="text-xs opacity-50">days left</div>
                      </div>
                    </>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
      {addOpen && (
        <AddStaffModal
          employees={employees}
          onClose={() => setAddOpen(false)}
          onSaved={(row) => {
            setAddOpen(false);
            setAddedMsg(`${row.name} (${row.id}) added. Next: they request a PIN on the sign-in page, then approve it in the Admin tab.`);
          }}
        />
      )}
    </div>
  );
}
