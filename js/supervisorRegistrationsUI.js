/**
 * Supervisor Unregistered Students Tracking UI (قسم المتابعة)
 * - Displays ONLY students who have not registered yet (status === 'not_registered').
 * - Once a student completes registration, they automatically disappear from this page.
 * - Zero filters, zero search bars, zero extra toolbars — pure clean list.
 */

import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { Utils } from './utils.js';

export const SupervisorRegistrationsUI = {
  _getUnregisteredRows(supervisorView) {
    const assignments = supervisorView.cachedAssignments || [];
    const config = supervisorView.cachedAssignmentsConfig || AssignmentRegistrationService.getCachedConfig();
    const registrationsMap = supervisorView.cachedRegistrationsMap || AssignmentRegistrationService.getCachedAllRegistrations();
    const students = (supervisorView.cachedAggregates || []).map(a => a.student).filter(Boolean);

    return students
      .map(student => {
        const regDoc = registrationsMap[student.id] || null;
        const evalState = AssignmentRegistrationService.evaluateStudentState(assignments, config, regDoc);
        return { student, regDoc, evalState };
      })
      .filter(row => row.evalState.status === 'not_registered')
      .sort((a, b) => String(a.student.name || '').localeCompare(String(b.student.name || ''), 'ar'));
  },

  render(supervisorView, container) {
    if (!container) return;

    const rows = this._getUnregisteredRows(supervisorView);

    if (rows.length === 0) {
      container.innerHTML = `
        <div class="py-12 px-4 text-center rounded-2xl border border-emerald-200 bg-emerald-50/50 space-y-1.5">
          <div class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 font-black text-base mb-1">✓</div>
          <p class="text-sm sm:text-base font-black text-emerald-950">جميع الطلاب أتمّوا التسجيل</p>
          <p class="text-xs text-emerald-800/80 font-medium">لا يوجد أي طالب لم يسجّل حالياً.</p>
        </div>
      `;
      return;
    }

    // Group unregistered students by Mahad
    const mahadGroups = new Map();
    for (const row of rows) {
      const mName = String(row.student.mahadName || 'غير محدد').trim() || 'غير محدد';
      if (!mahadGroups.has(mName)) mahadGroups.set(mName, []);
      mahadGroups.get(mName).push(row);
    }
    const sortedGroups = Array.from(mahadGroups.entries()).sort((a, b) => a[0].localeCompare(b[0], 'ar'));

    const desktopRowsHtml = rows.map((row, idx) => `
      <tr class="hover:bg-stone-50/70 transition-colors">
        <td class="px-4 py-3 text-xs font-mono text-stone-400 tabular-nums w-12">${idx + 1}</td>
        <td class="px-4 py-3 text-sm font-bold text-slate-900">${Utils.escapeHtml(row.student.name || '')}</td>
        <td class="px-4 py-3 text-xs font-semibold text-stone-600">${Utils.escapeHtml(row.student.mahadName || 'غير محدد')}</td>
        <td class="px-4 py-3 text-left">
          <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200/80 whitespace-nowrap">لم يسجّل</span>
        </td>
      </tr>
    `).join('');

    const mobileGroupsHtml = sortedGroups.map(([mahadName, groupRows]) => `
      <div class="space-y-1.5">
        <div class="px-1 flex items-center gap-1.5 text-xs font-extrabold text-slate-600">
          <span class="truncate">${Utils.escapeHtml(mahadName)}</span>
          <span class="text-stone-400 font-bold tabular-nums shrink-0">· ${groupRows.length}</span>
        </div>
        <div class="rounded-2xl border border-stone-200/90 bg-white divide-y divide-stone-100 overflow-hidden shadow-2xs">
          ${groupRows.map(row => `
            <div class="px-3.5 py-3 min-h-[56px] flex items-center justify-between gap-2.5">
              <span class="text-sm font-black text-slate-900 truncate">${Utils.escapeHtml(row.student.name || '')}</span>
              <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200/80 whitespace-nowrap shrink-0">لم يسجّل</span>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');

    container.innerHTML = `
      <div class="space-y-3">
        <div class="text-xs font-bold text-stone-500 px-1 tabular-nums">
          الطلاب الذين لم يسجّلوا بعد (<bdi dir="ltr">${rows.length}</bdi>)
        </div>

        <!-- Desktop Simple Table -->
        <div class="hidden md:block overflow-x-auto border border-stone-200 rounded-2xl bg-white">
          <table class="w-full text-right border-collapse">
            <thead class="bg-stone-50 border-b border-stone-200 text-[11px] font-black text-stone-600">
              <tr>
                <th class="px-4 py-3 w-12">#</th>
                <th class="px-4 py-3">الطالب</th>
                <th class="px-4 py-3">المحضن</th>
                <th class="px-4 py-3 text-left">الحالة</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-stone-100">
              ${desktopRowsHtml}
            </tbody>
          </table>
        </div>

        <!-- Mobile Mahad-Grouped Clean List -->
        <div class="md:hidden space-y-3.5">
          ${mobileGroupsHtml}
        </div>
      </div>
    `;
  }
};
