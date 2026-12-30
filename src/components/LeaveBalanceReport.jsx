import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Search } from 'lucide-react';
import { calculateBalance, displayBalance, isActiveEmployee } from '../lib/leaveLogic.js';

// =============================================================================
// LeaveBalanceReport: one row per staff member for a chosen year
// =============================================================================
// Columns: entitlement, carried forward from last year, leave taken by type,
// pending, balance for the year, and the carry forward into next year.
//
// Correctness rules (Nadeem 30 Dec 2026: "ensuring correctness of data"):
// - Annual numbers come from calculateBalance + displayBalance, the same
//   functions behind the staff dashboard, HR card, paste box and requests.
//   So "Balance" here is exactly the balance the portal enforces, and it
//   matches HR's sheet once the HR record is loaded.
// - "Annual taken" includes leave taken before the portal (HR records it
//   as a negative adjustment). Other types count approved requests whose
//   start date falls in the year (same rule as calculateBalance).
// - "Carry to next year" shows the figure HR has RECORDED for next year
//   (leave_balances next-year carried_over). When nothing is recorded yet
//   it shows an estimate (the remaining balance, never below zero) in
//   italics with "est.", so a recorded number is never confused with a guess.
// - "HR record" ticks rows whose balance was set from HR's confirmed sheet.
// =============================================================================

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const fmtN = (n) => (Number.isInteger(r2(n)) ? String(r2(n)) : r2(n).toFixed(1).replace(/\.0$/, ''));

export default function LeaveBalanceReport({ employees = [], leaveTypes = [], requests = [], balances = [], onClose }) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('ALL');
  const [loc, setLoc] = useState('ALL');

  const annualType = leaveTypes.find(t => t.id === 'annual');
  const years = useMemo(() => {
    const ys = new Set([thisYear - 1, thisYear, thisYear + 1]);
    balances.forEach(b => b.year && ys.add(Number(b.year)));
    return Array.from(ys).sort((a, b) => b - a);
  }, [balances, thisYear]);

  // Leave types with at least one approved request in the year, annual first.
  const otherTypes = useMemo(() => {
    const used = new Set(requests
      .filter(r => r.status === 'approved' && new Date(r.start_date).getFullYear() === year && r.leave_type_id !== 'annual')
      .map(r => r.leave_type_id));
    return leaveTypes.filter(t => t.id !== 'annual' && used.has(t.id));
  }, [requests, leaveTypes, year]);

  const staff = useMemo(() => employees.filter(isActiveEmployee), [employees]);
  const depts = useMemo(() => ['ALL', ...Array.from(new Set(staff.map(e => e.department).filter(Boolean))).sort()], [staff]);
  const locs = useMemo(() => ['ALL', ...Array.from(new Set(staff.map(e => e.location).filter(Boolean))).sort()], [staff]);

  const rows = useMemo(() => {
    if (!annualType) return [];
    return staff
      .filter(e => (dept === 'ALL' || e.department === dept) && (loc === 'ALL' || e.location === loc))
      .filter(e => !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.id.toLowerCase().includes(search.toLowerCase()))
      .map(e => {
        const adj = balances.find(b => b.employee_id === e.id && b.leave_type_id === 'annual' && Number(b.year) === year) || {};
        const next = balances.find(b => b.employee_id === e.id && b.leave_type_id === 'annual' && Number(b.year) === year + 1);
        const bal = calculateBalance({ employee: e, leaveType: annualType, year, requests, adjustments: adj });
        const shown = displayBalance(bal);
        const byType = {};
        otherTypes.forEach(t => {
          byType[t.id] = r2(requests
            .filter(r => r.employee_id === e.id && r.leave_type_id === t.id && r.status === 'approved' && new Date(r.start_date).getFullYear() === year)
            .reduce((s, r) => s + Number(r.days || 0), 0));
        });
        const recordedNext = next && next.carried_over != null ? r2(next.carried_over) : null;
        return {
          id: e.id, name: e.name, dept: e.department, loc: e.location,
          entitlement: bal.entitlement, carried: bal.carried,
          annualTaken: shown.used, pending: shown.pending, byType,
          balance: shown.remaining,
          carryNext: recordedNext != null ? recordedNext : Math.max(0, shown.remaining),
          carryNextRecorded: recordedNext != null,
          hrRecord: /HR record/i.test(adj.adjustment_note || ''),
        };
      })
      .sort((a, b) => (a.dept || '').localeCompare(b.dept || '') || a.name.localeCompare(b.name));
  }, [staff, dept, loc, search, annualType, balances, requests, year, otherTypes]);

  const totals = useMemo(() => {
    const t = { entitlement: 0, carried: 0, annualTaken: 0, pending: 0, balance: 0, carryNext: 0, byType: {} };
    rows.forEach(r => {
      ['entitlement', 'carried', 'annualTaken', 'pending', 'balance', 'carryNext'].forEach(k => { t[k] += r[k]; });
      otherTypes.forEach(ty => { t.byType[ty.id] = (t.byType[ty.id] || 0) + (r.byType[ty.id] || 0); });
    });
    return t;
  }, [rows, otherTypes]);

  const negatives = rows.filter(r => r.balance < 0).length;
  const noRecord = rows.filter(r => !r.hrRecord).length;

  function exportCsv() {
    const head = ['PSN', 'Name', 'Department', 'Location', `Entitlement ${year}`, `Carried from ${year - 1}`,
      'Annual taken', ...otherTypes.map(t => `${t.name} taken`), 'Annual pending', `Balance ${year}`,
      `Carry to ${year + 1}`, `Carry to ${year + 1} status`, 'HR record'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [head.map(q).join(',')];
    rows.forEach(r => lines.push([r.id, r.name, r.dept, r.loc, r.entitlement, r.carried, r.annualTaken,
      ...otherTypes.map(t => r.byType[t.id] || 0), r.pending, r.balance, r.carryNext,
      r.carryNextRecorded ? 'Recorded' : 'Estimate', r.hrRecord ? 'Yes' : 'No'].map(q).join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Leave report ${year}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const th = 'px-2 py-2 text-[11px] font-semibold text-right whitespace-nowrap';
  const td = 'px-2 py-1.5 text-right tabular-nums whitespace-nowrap';
  const ink = { color: '#1F1B16' };

  return createPortal(
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(15,23,42,.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '28px 12px', overflowY: 'auto' }}>
      <div className="w-full rounded-xl p-5" style={{ maxWidth: 1280, background: '#FFFDF7', border: '1px solid var(--border-soft)' }}>
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <h3 className="font-serif text-lg" style={ink}>Leave report</h3>
          <select value={year} onChange={e => setYear(Number(e.target.value))} className="text-sm rounded-md border px-2 py-1" style={{ borderColor: 'var(--border-soft)' }}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <select value={dept} onChange={e => setDept(e.target.value)} className="text-sm rounded-md border px-2 py-1" style={{ borderColor: 'var(--border-soft)' }}>
            {depts.map(d => <option key={d} value={d}>{d === 'ALL' ? 'All departments' : d}</option>)}
          </select>
          <select value={loc} onChange={e => setLoc(e.target.value)} className="text-sm rounded-md border px-2 py-1" style={{ borderColor: 'var(--border-soft)' }}>
            {locs.map(l => <option key={l} value={l}>{l === 'ALL' ? 'All locations' : l}</option>)}
          </select>
          <div className="relative">
            <Search size={14} style={{ position: 'absolute', left: 8, top: 8, color: '#1F1B16' }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name or PSN"
              className="text-sm rounded-md border pl-7 pr-2 py-1" style={{ borderColor: 'var(--border-soft)' }} />
          </div>
          <button type="button" onClick={exportCsv} className="ml-auto inline-flex items-center gap-1.5 text-sm rounded-md px-3 py-1.5 text-white" style={{ background: 'var(--evergreen-500)' }}>
            <Download size={14} /> Download (Excel)
          </button>
          <button type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <p className="text-xs mb-3" style={ink}>
          {rows.length} staff · Annual balance uses the same rule as every other screen.
          {negatives > 0 && <> · <b style={{ color: '#B42318' }}>{negatives} below zero</b></>}
          {noRecord > 0 && <> · {noRecord} without an HR record for {year}</>}
          {' '}· "est." = not yet recorded by HR, shown as the remaining balance.
        </p>

        <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border-soft)' }}>
          <table className="w-full text-sm" style={ink}>
            <thead style={{ background: '#F3EEE3' }}>
              <tr>
                <th className={th + ' text-left'}>PSN</th>
                <th className={th + ' text-left'}>Name</th>
                <th className={th + ' text-left'}>Dept</th>
                <th className={th}>Entitlement {year}</th>
                <th className={th}>Carried from {year - 1}</th>
                <th className={th}>Annual taken</th>
                {otherTypes.map(t => <th key={t.id} className={th}>{t.name.replace(/ leave$/i, '')} taken</th>)}
                <th className={th}>Pending</th>
                <th className={th} style={{ background: '#E6F0EA' }}>Balance {year}</th>
                <th className={th}>Carry to {year + 1}</th>
                <th className={th}>HR record</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-t" style={{ borderColor: 'var(--border-soft)' }}>
                  <td className={td + ' text-left'}>{r.id}</td>
                  <td className="px-2 py-1.5 text-left">{r.name}</td>
                  <td className={td + ' text-left'}>{r.dept}{r.loc ? ` · ${r.loc}` : ''}</td>
                  <td className={td}>{fmtN(r.entitlement)}</td>
                  <td className={td}>{r.carried ? fmtN(r.carried) : '-'}</td>
                  <td className={td}>{fmtN(r.annualTaken)}</td>
                  {otherTypes.map(t => <td key={t.id} className={td}>{r.byType[t.id] ? fmtN(r.byType[t.id]) : '-'}</td>)}
                  <td className={td}>{r.pending ? fmtN(r.pending) : '-'}</td>
                  <td className={td + ' font-semibold'} style={{ background: '#F4F8F5', color: r.balance < 0 ? '#B42318' : '#14532D' }}>{fmtN(r.balance)}</td>
                  <td className={td} style={r.carryNextRecorded ? {} : { fontStyle: 'italic' }}>
                    {fmtN(r.carryNext)}{r.carryNextRecorded ? '' : ' est.'}
                  </td>
                  <td className={td}>{r.hrRecord ? '✓' : ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot style={{ background: '#F3EEE3' }}>
              <tr className="font-semibold">
                <td className={td + ' text-left'} colSpan={3}>Total</td>
                <td className={td}>{fmtN(totals.entitlement)}</td>
                <td className={td}>{fmtN(totals.carried)}</td>
                <td className={td}>{fmtN(totals.annualTaken)}</td>
                {otherTypes.map(t => <td key={t.id} className={td}>{fmtN(totals.byType[t.id] || 0)}</td>)}
                <td className={td}>{fmtN(totals.pending)}</td>
                <td className={td}>{fmtN(totals.balance)}</td>
                <td className={td}>{fmtN(totals.carryNext)}</td>
                <td className={td}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>,
    document.body
  );
}
