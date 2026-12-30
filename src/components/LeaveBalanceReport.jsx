import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Search } from 'lucide-react';
import { calculateBalance, displayBalance, isActiveEmployee, LOCATION_LABELS } from '../lib/leaveLogic.js';
import { DEPT_NAMES } from '../lib/formCore.js';

// Management (MGT) is not part of this report (Nadeem 30 Dec 2026).
const EXCLUDED = new Set(['062789', 'H298143']); // John Ho, James Q.J. Liu
const isMgt = (e) => EXCLUDED.has(e.id) || String(e.department || '').toUpperCase() === 'MGT';

// Remarks for the carry forward into next year:
//   HR has recorded it      -> "Approved"
//   not recorded, above 0   -> "Subject to approval"
//   zero                    -> blank
const remarkOf = (r) => (r.carryNext === 0 ? '' : r.carryNextRecorded ? 'Approved' : 'Subject to approval');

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
//   (leave_balances next-year carried_over), remark "Approved". When nothing
//   is recorded yet it shows the remaining balance (never below zero) with
//   the remark "Subject to approval"; zero gets no remark.
// - Management (John Ho, James Liu, department MGT) is excluded.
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

  const staff = useMemo(() => employees.filter(e => isActiveEmployee(e) && !isMgt(e)), [employees]);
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
      // Location, then department, then balance (highest first), then
      // carry forward days (highest first), then name.
      .sort((a, b) => (a.loc || '').localeCompare(b.loc || '')
        || (a.dept || '').localeCompare(b.dept || '')
        || b.balance - a.balance
        || b.carryNext - a.carryNext
        || a.name.localeCompare(b.name));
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

  // Polished Excel export: company header + logo, grouped by location
  // with subtotals, styled header, red negatives, totals, notes, and print
  // setup (landscape, fit to width, header repeats on every page).
  const [exporting, setExporting] = useState(false);
  async function exportXlsx() {
    setExporting(true);
    try {
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Evergreen HR';
      const ws = wb.addWorksheet(`Leave ${year}`, {
        views: [{ state: 'frozen', ySplit: 6 }],
        pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
          margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 }, printTitlesRow: '6:6' },
        headerFooter: { oddFooter: `&L&8Evergreen Shipping Agency Saudi Co. (L.L.C) · HR&R&8Page &P of &N` },
      });
      const GREEN = 'FF1F4530', LIGHT = 'FFE6F0EA', BAND = 'FFF3EEE3', INK = 'FF1F1B16', RED = 'FFB42318';
      const cols = [
        { h: 'PSN', k: 'id', w: 10 }, { h: 'Name', k: 'name', w: 38 }, { h: 'Department', k: 'deptName', w: 18 },
        { h: `Entitlement ${year}`, k: 'entitlement', w: 12, n: true }, { h: `Carried from ${year - 1}`, k: 'carried', w: 12, n: true },
        { h: 'Annual taken', k: 'annualTaken', w: 11, n: true },
        ...otherTypes.map(t => ({ h: `${t.name.replace(/ leave$/i, '')} taken`, k: 'type:' + t.id, w: 11, n: true })),
        { h: 'Pending', k: 'pending', w: 9, n: true }, { h: `Balance ${year}`, k: 'balance', w: 11, n: true },
        { h: `Carry to ${year + 1}`, k: 'carryNext', w: 11, n: true }, { h: 'Remarks', k: 'remark', w: 20 },
      ];
      const last = cols.length;
      ws.columns = cols.map(c => ({ width: c.w }));

      // Header block (rows 1 to 4) with logo
      try {
        const res = await fetch('/evergreen-mark.png');
        if (res.ok) {
          const buf = await res.arrayBuffer();
          const img = wb.addImage({ buffer: buf, extension: 'png' });
          ws.addImage(img, { tl: { col: 0.15, row: 0.15 }, ext: { width: 54, height: 54 } });
        }
      } catch { /* logo is optional */ }
      const filt = [dept === 'ALL' ? 'All departments' : (DEPT_NAMES[dept] || dept), loc === 'ALL' ? 'All locations' : (LOCATION_LABELS[loc] || loc)].join(' · ');
      const now = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      const title = [
        ['Evergreen Shipping Agency Saudi Co. (L.L.C)', 15, true],
        [`Annual Leave Report ${year}`, 13, true],
        [`${filt} · ${rows.length} staff · Prepared ${now}`, 9, false],
      ];
      title.forEach(([text, size, bold], i) => {
        const r = ws.getRow(i + 1);
        ws.mergeCells(i + 1, 2, i + 1, last);
        r.getCell(2).value = text;
        r.getCell(2).font = { size, bold, color: { argb: i === 0 ? GREEN : INK } };
        r.height = i === 0 ? 22 : 18;
      });
      ws.getRow(4).height = 8;
      ws.getRow(5).height = 4;

      // Column header (row 6)
      const hr = ws.getRow(6);
      cols.forEach((c, i) => {
        const cell = hr.getCell(i + 1);
        cell.value = c.h;
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } };
        cell.alignment = { vertical: 'middle', horizontal: c.n ? 'center' : 'left', wrapText: true };
        cell.border = { top: { style: 'thin', color: { argb: GREEN } }, bottom: { style: 'thin', color: { argb: GREEN } } };
      });
      hr.height = 30;

      const thin = { style: 'thin', color: { argb: 'FFE3DCCD' } };
      const valOf = (r, k) => k === 'deptName' ? (DEPT_NAMES[r.dept] || r.dept || '')
        : k === 'remark' ? remarkOf(r)
        : k.startsWith('type:') ? (r.byType[k.slice(5)] || 0) : r[k];
      const sumRow = (list) => {
        const o = { entitlement: 0, carried: 0, annualTaken: 0, pending: 0, balance: 0, carryNext: 0, byType: {} };
        list.forEach(r => { ['entitlement', 'carried', 'annualTaken', 'pending', 'balance', 'carryNext'].forEach(k => { o[k] += r[k]; });
          otherTypes.forEach(t => { o.byType[t.id] = (o.byType[t.id] || 0) + (r.byType[t.id] || 0); }); });
        return o;
      };
      const writeTotals = (label, o, fill) => {
        const row = ws.addRow(cols.map((c, i) => i === 0 ? label : c.n ? r2(c.k.startsWith('type:') ? o.byType[c.k.slice(5)] || 0 : o[c.k]) : ''));
        row.eachCell((cell, i) => {
          cell.font = { bold: true, color: { argb: INK }, size: 10 };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
          cell.border = { top: { style: 'thin', color: { argb: GREEN } } };
          if (cols[i - 1]?.n) { cell.numFmt = '0.0;[Red]-0.0;0'; cell.alignment = { horizontal: 'center' }; }
        });
        ws.mergeCells(row.number, 1, row.number, 3);
      };

      const byLoc = new Map();
      rows.forEach(r => { const k = r.loc || '-'; if (!byLoc.has(k)) byLoc.set(k, []); byLoc.get(k).push(r); });
      for (const [lk, list] of byLoc) {
        const band = ws.addRow([`${(LOCATION_LABELS[lk] || lk).toUpperCase()}  ·  ${list.length} staff`]);
        ws.mergeCells(band.number, 1, band.number, last);
        band.getCell(1).font = { bold: true, color: { argb: GREEN }, size: 10 };
        band.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
        band.height = 18;
        list.forEach(r => {
          const row = ws.addRow(cols.map(c => valOf(r, c.k)));
          row.eachCell({ includeEmpty: true }, (cell, i) => {
            const c = cols[i - 1];
            cell.font = { size: 10, color: { argb: INK } };
            cell.border = { bottom: thin };
            if (c?.n) { cell.numFmt = (c.k === 'balance' || c.k === 'carryNext') ? '0.0;[Red]-0.0;0' : '0.0;[Red]-0.0;"-"'; cell.alignment = { horizontal: 'center' }; }
            if (c?.k === 'balance') { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: LIGHT } }; cell.font = { size: 10, bold: true, color: { argb: r.balance < 0 ? RED : 'FF14532D' } }; }
            if (c?.k === 'remark' && cell.value === 'Subject to approval') cell.font = { size: 10, italic: true, color: { argb: INK } };
          });
        });
        if (byLoc.size > 1) writeTotals(`Subtotal ${LOCATION_LABELS[lk] || lk}`, sumRow(list), BAND);
      }
      writeTotals('Grand total', sumRow(rows), LIGHT);

      ws.addRow([]);
      [
        'Notes',
        `Balance ${year} = entitlement + carried from ${year - 1} - annual leave taken. Leave taken before the portal is included in Annual taken.`,
        `Carry to ${year + 1}: "Approved" = recorded by HR. "Subject to approval" = the remaining balance, not yet approved. Blank = nothing to carry.`,
        'Negative balances (in red) are leave taken beyond the entitlement.',
      ].forEach((t, i) => {
        const row = ws.addRow([t]);
        ws.mergeCells(row.number, 1, row.number, last);
        row.getCell(1).font = { size: 9, bold: i === 0, color: { argb: INK } };
        row.getCell(1).alignment = { wrapText: true, vertical: 'top' };
      });
      ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: last } };

      const out = await wb.xlsx.writeBuffer();
      const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Annual Leave Report ${year}.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } finally { setExporting(false); }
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
          <button type="button" onClick={exportXlsx} disabled={exporting || !rows.length} className="ml-auto inline-flex items-center gap-1.5 text-sm rounded-md px-3 py-1.5 text-white disabled:opacity-60" style={{ background: 'var(--evergreen-500)' }}>
            <Download size={14} /> {exporting ? 'Preparing...' : 'Download Excel'}
          </button>
          <button type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <p className="text-xs mb-3" style={ink}>
          {rows.length} staff · Annual balance uses the same rule as every other screen.
          {negatives > 0 && <> · <b style={{ color: '#B42318' }}>{negatives} below zero</b></>}
          {noRecord > 0 && <> · {noRecord} without an HR record for {year}</>}
          {' '}· Sorted by location, department, balance, then carry forward.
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
                <th className={th + ' text-left'}>Remarks</th>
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
                  <td className={td}>{fmtN(r.carryNext)}</td>
                  <td className={td + ' text-left'} style={remarkOf(r) === 'Subject to approval' ? { fontStyle: 'italic' } : {}}>{remarkOf(r)}</td>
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
