/**
 * Supervisor View Controller for Platform «مرحلة التأهيل»
 * Renders Supervisor Dashboard:
 * - Overall KPIs (students, average completion, attendance, absences, active/expired assignments)
 * - All students performance table & cards
 * - Student detail modal (breakdown of subtasks + attendance + absence dates)
 * - Most absent students list
 * - Low-progress students list (with customizable threshold)
 * - General student rankings leaderboard
 * - Full assignment CRUD manager (add, edit, delete, toggle active, subtask point distribution)
 */

import { Storage } from './storage.js';
import { UserService } from './userService.js';
import { AssignmentService } from './assignmentService.js';
import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { SupervisorCatalogUI } from './supervisorCatalogUI.js';
import { SupervisorRegistrationsUI } from './supervisorRegistrationsUI.js';
import { ProgressService } from './progressService.js';
import { AttendanceService } from './attendanceService.js';
import { AchievementService } from './achievementService.js';
import { NotificationService, DEFAULT_AUTO_RULES } from './notificationService.js';
import { Utils } from './utils.js';
import { INITIAL_DATA } from './data.js';
import * as XLSX from 'xlsx';

export const SupervisorView = {
  activeTab: null, // General Supervisor: null (all analysis sheets closed by default) | 'leaderboard' | 'assignments_breakdown' | 'mahaden_comparison' | 'statistics'; Mahad Portal defaults to 'leaderboard'
  followUpExpanded: false, // General Supervisor Follow-Up drawer: always folded by default
  cachedSectionAvailability: null, // { leaderboard, mahaden_comparison, assignments_breakdown, statistics }
  _sheetKeyHandler: null,
  manageAssignmentsSubTab: 'catalog', // 'catalog' | 'registrations'
  cachedAssignmentsConfig: null,
  cachedRegistrationsMap: {},
  cachedAchievementRecordsMap: new Map(),
  _achievementRecordsFetchedAt: 0,
  _achievementRecordsLoading: false,
  selectedMahadFilter: 'all', // 'all' or mahadId
  assignmentsBreakdownMahadFilter: 'all', // 'all' or mahadId for أرشيف التكاليف
  memorizationLogSearch: '',
  memorizationLogItemFilter: 'all', // 'all' or AchievementService item.id
  memorizationSortOrder: 'least_missing', // 'least_missing' | 'most_missing'
  memorizationExpandedStudentIds: new Set(),
  memorizationOpenCards: { passed: false, failed: false, pending: false },
  manageAssignmentsTypeFilter: 'all', // 'all' or assignmentType
  followUpSubFilter: 'all', // 'all' | 'absent' | 'low_progress'
  lowProgressThreshold: 20, // default 20%
  absenceAlertMode: '20', // dynamic threshold: 20% of held sessions or 2x cohort average
  leaderboardSearchQuery: '',
  leaderboardSortColumn: 'points', // 'rank' | 'name' | 'mahad' | 'points' | 'progress' | 'attendance'
  leaderboardSortDirection: 'desc', // 'desc' | 'asc'
  statsDayTableOpen: false,
  editingAssignmentId: null,
  isMahadPortalMode: false,
  _isRefreshingLive: false,
  _pendingLiveRefresh: false,
  _manageCountdownInterval: null,
  // Notifications center state
  notifSubTab: 'send', // 'send' | 'auto' | 'log'
  notifTargetMode: 'all', // 'all' | 'incomplete' | 'mahad' | 'leaderboard_pick'
  notifTargetMahad: '',
  notifSelectedStudentIds: new Set(),
  notifPickerSearch: '',
  notifCustomTitle: '',
  notifCustomBody: '',
  notifSelectedPreset: '',
  notifPreviewOpen: false,
  notifExpandedAutoRule: null,
  notifAutoDirty: false,
  notifLogFilter: 'all', // 'all' | 'manual' | 'auto'
  _notifRenderedStudentCount: -1,

  /**
   * Return distinct color badge classes for each Mahad
   */
  getMahadBadgeHtml(mahadId, mahadName) {
    if (!mahadName || mahadName === '—') {
      return '<span class="text-stone-300 font-normal">—</span>';
    }

    const name = String(mahadName).trim();
    let colorClass = 'bg-stone-50 text-stone-700 border-stone-200';

    if (name.includes('الأجاويد')) {
      colorClass = 'bg-emerald-50 text-emerald-900 border-emerald-300/80';
    } else if (name.includes('الرغامة') && name.includes('تأسيس')) {
      colorClass = 'bg-indigo-50 text-indigo-900 border-indigo-300/80';
    } else if (name.includes('الرغامة') && name.includes('تكوين')) {
      colorClass = 'bg-teal-50 text-teal-900 border-teal-300/80';
    } else if (name.includes('النسيم') && name.includes('تأسيس')) {
      colorClass = 'bg-blue-50 text-blue-900 border-blue-300/80';
    } else if (name.includes('النسيم') && name.includes('تكوين')) {
      colorClass = 'bg-amber-50 text-amber-950 border-amber-300/80';
    } else if (name.includes('التيسير') && name.includes('تأسيس')) {
      colorClass = 'bg-cyan-50 text-cyan-950 border-cyan-300/80';
    } else if (name.includes('التيسير') && name.includes('تكوين')) {
      colorClass = 'bg-purple-50 text-purple-950 border-purple-300/80';
    } else if (name.includes('الفرقان')) {
      colorClass = 'bg-emerald-50 text-emerald-900 border-emerald-300/80';
    } else if (name.includes('نافع')) {
      colorClass = 'bg-blue-50 text-blue-900 border-blue-300/80';
    } else if (name.includes('الشاطبي')) {
      colorClass = 'bg-amber-50 text-amber-950 border-amber-300/80';
    }

    return `<span class="inline-flex items-center text-[11px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${colorClass}">${Utils.escapeHtml(name)}</span>`;
  },

  /**
   * Official cohort attendance thresholds (shared with official PDF attendance report)
   */
  ATTENDANCE_THRESHOLDS: {
    stable: 70,
    warning: 50
  },

  /**
   * Format Arabic plural unit for enabled cohort assignments
   */
  _formatEnabledCoursesUnit(enabledCount, totalCatalogCount) {
    if (totalCatalogCount > 0 && enabledCount < totalCatalogCount) {
      return `من أصل <bdi dir="ltr" class="font-mono">${totalCatalogCount}</bdi> في القائمة`;
    }
    if (enabledCount === 1) return 'مقرّر منشور';
    if (enabledCount === 2) return 'مقرّران منشوران';
    if (enabledCount >= 3 && enabledCount <= 10) return 'مقرّرات منشورة';
    if (enabledCount >= 11) return 'مقرّراً منشوراً';
    return 'مقرّرات منشورة';
  },

  /**
   * Compute week-over-week attendance delta from recorded sessions.
   * Compares the latest 7-day window ending on the most recent recorded session date
   * against the immediately preceding 7-day window. Returns null if prior-week data is absent.
   */
  _computeWeeklyAttendanceDelta(attendanceRecords = []) {
    if (!Array.isArray(attendanceRecords) || attendanceRecords.length === 0) return null;

    const parseDateUtc = (dateStr) => {
      if (typeof dateStr !== 'string') return null;
      const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!m) return null;
      const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return Number.isFinite(ms) ? ms : null;
    };

    const DAY_MS = 24 * 60 * 60 * 1000;
    let latestMs = null;
    const datedRecords = [];

    for (const r of attendanceRecords) {
      if (!r || (r.status !== 'present' && r.status !== 'absent')) continue;
      const ms = parseDateUtc(r.date);
      if (ms === null) continue;
      datedRecords.push({ ms, status: r.status });
      if (latestMs === null || ms > latestMs) latestMs = ms;
    }

    if (latestMs === null) return null;

    const currStart = latestMs - 6 * DAY_MS;
    const prevEnd = currStart - DAY_MS;
    const prevStart = prevEnd - 6 * DAY_MS;

    let currPresent = 0;
    let currTotal = 0;
    let prevPresent = 0;
    let prevTotal = 0;

    for (const item of datedRecords) {
      if (item.ms >= currStart && item.ms <= latestMs) {
        currTotal++;
        if (item.status === 'present') currPresent++;
      } else if (item.ms >= prevStart && item.ms <= prevEnd) {
        prevTotal++;
        if (item.status === 'present') prevPresent++;
      }
    }

    if (currTotal === 0 || prevTotal === 0) return null;

    const currRate = Math.round((currPresent / currTotal) * 100);
    const prevRate = Math.round((prevPresent / prevTotal) * 100);
    return currRate - prevRate;
  },

  /**
   * Shared markup for the 3 top KPI summary cards (General Supervisor + Mahad Supervisors Portal)
   */
  _renderKpiGridHtml() {
    return `
        <!-- Top Operational KPI Statistics Grid (3 Primary Focus Areas: الحضور -> الإنجاز -> التكاليف) -->
        <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4" id="sup-kpi-grid">

          <!-- 1. Attendance & Commitment KPI -->
          <div class="card p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white flex flex-col justify-between gap-3.5 shadow-2xs hover:shadow-xs transition-shadow" id="kpi-card-attendance">
            <div class="space-y-3">
              <div class="flex items-start gap-2.5">
                <span class="w-9 h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                  </svg>
                </span>
                <div class="min-w-0 flex-1">
                  <h3 class="text-[13px] font-extrabold text-slate-900 leading-tight truncate">نسبة الحضور والالتزام</h3>
                  <p class="text-[11px] font-medium text-stone-500 leading-snug truncate mt-0.5">لقاءات الأحد والثلاثاء والخميس</p>
                </div>
              </div>

              <div class="space-y-1">
                <div class="flex items-center flex-wrap gap-2">
                  <div class="text-2xl sm:text-3xl font-black tabular-nums text-stone-400 font-mono tracking-tight leading-none" id="kpi-attendance">—</div>
                  <span id="kpi-attendance-sub" class="hidden"></span>
                </div>
                <div id="kpi-attendance-delta" class="hidden"></div>
              </div>
            </div>

            <div class="pt-3 border-t border-stone-100">
              <div id="kpi-attendance-bar-wrap" class="w-full bg-stone-100 rounded-full h-2 overflow-hidden">
                <div id="kpi-attendance-bar" class="h-full rounded-full transition-all duration-700 bg-blue-900" style="width: 0%"></div>
              </div>
              <p id="kpi-attendance-empty" class="hidden text-xs font-medium text-stone-400 leading-none">لم يبدأ الرصد بعد</p>
            </div>
          </div>

          <!-- 2. Average Assignments Progress KPI -->
          <div class="card p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white flex flex-col justify-between gap-3.5 shadow-2xs hover:shadow-xs transition-shadow" id="kpi-card-progress">
            <div class="space-y-3">
              <div class="flex items-start gap-2.5">
                <span class="w-9 h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
                  </svg>
                </span>
                <div class="min-w-0 flex-1">
                  <h3 class="text-[13px] font-extrabold text-slate-900 leading-tight truncate">متوسط إنجاز التكاليف</h3>
                  <p class="text-[11px] font-medium text-stone-500 leading-snug truncate mt-0.5">معدل الدفعة ككل</p>
                </div>
              </div>

              <div class="flex items-center flex-wrap gap-2">
                <div class="text-2xl sm:text-3xl font-black tabular-nums text-stone-400 font-mono tracking-tight leading-none" id="kpi-avg-progress">—</div>
                <span id="kpi-avg-progress-sub" class="hidden"></span>
              </div>
            </div>

            <div class="pt-3 border-t border-stone-100">
              <div id="kpi-avg-progress-bar-wrap" class="hidden w-full bg-stone-100 rounded-full h-2 overflow-hidden">
                <div id="kpi-avg-progress-bar" class="h-full rounded-full transition-all duration-700 bg-blue-900" style="width: 0%"></div>
              </div>
              <p id="kpi-avg-progress-empty" class="text-xs font-medium text-stone-400 leading-none">لم يبدأ الرصد بعد</p>
            </div>
          </div>

          <!-- 3. Enabled Cohort Assignments KPI -->
          <div class="card p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white flex flex-col justify-between gap-3.5 shadow-2xs hover:shadow-xs transition-shadow" id="kpi-card-active-asg">
            <div class="space-y-3">
              <div class="flex items-start gap-2.5">
                <span class="w-9 h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/>
                  </svg>
                </span>
                <div class="min-w-0 flex-1">
                  <h3 class="text-[13px] font-extrabold text-slate-900 leading-tight truncate">التكاليف المقررة</h3>
                  <p class="text-[11px] font-medium text-stone-500 leading-snug truncate mt-0.5">مقررات منشورة لهذه الدفعة</p>
                </div>
              </div>

              <div class="flex items-baseline flex-wrap gap-2">
                <div class="text-2xl sm:text-3xl font-black tabular-nums text-stone-400 font-mono tracking-tight leading-none" id="kpi-active-asg">—</div>
                <span id="kpi-active-asg-unit" class="text-xs font-semibold text-stone-500">مقرّرات منشورة</span>
              </div>
            </div>

            <div class="pt-3 border-t border-stone-100">
              <p id="kpi-registered-summary" class="text-xs font-medium text-stone-500 leading-none tabular-nums">المسجّلون: <span class="font-mono font-bold text-stone-400">—</span></p>
            </div>
          </div>

        </section>`;
  },

  /**
   * Compact 2-column side-by-side KPI cards (Attendance + Progress) for General Supervisor Dashboard
   */
  _renderGeneralKpiGridHtml() {
    return `
        <!-- Compact Side-by-Side KPI Cards: الحضور والإنجاز -->
        <section class="grid grid-cols-2 items-start gap-3" id="sup-kpi-grid">

          <!-- 1. Attendance KPI -->
          <div class="card p-3.5 sm:p-4 rounded-2xl border border-stone-200 bg-white flex flex-col justify-between gap-2.5 shadow-2xs" id="kpi-card-attendance">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-7 h-7 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0" aria-hidden="true">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                </svg>
              </span>
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-900 leading-tight truncate">الحضور</h3>
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center flex-wrap gap-1.5 sm:gap-2">
                <div class="text-2xl sm:text-3xl font-black tabular-nums text-stone-400 font-mono tracking-tight leading-none" id="kpi-attendance">—</div>
                <span id="kpi-attendance-sub" class="hidden"></span>
              </div>
              <div id="kpi-attendance-delta" class="hidden"></div>
            </div>
          </div>

          <!-- 2. Progress KPI (display-only percentage, auto height when empty) -->
          <div class="card p-3.5 sm:p-4 rounded-2xl border border-stone-200 bg-white flex flex-col gap-2 shadow-2xs" id="kpi-card-progress">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-7 h-7 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0" aria-hidden="true">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
                </svg>
              </span>
              <h3 class="text-xs sm:text-sm font-extrabold text-slate-900 leading-tight truncate">الإنجاز</h3>
            </div>

            <div class="space-y-0.5">
              <div class="text-xs sm:text-sm font-semibold text-stone-400 leading-snug" id="kpi-avg-progress">لا بيانات بعد</div>
              <p id="kpi-avg-progress-hint" class="text-[11px] font-medium text-stone-400/90 leading-snug">تظهر بعد أول تسجيل</p>
            </div>
          </div>

        </section>`;
  },

  /**
   * Close the independent General Supervisor analysis sheet cleanly
   */
  closeAnalysisSheet() {
    this.activeTab = null;
    document.body.style.overflow = '';
    const backdrop = document.getElementById('sup-analysis-sheet-backdrop');
    const content = document.getElementById('sup-content-body');
    if (backdrop) {
      backdrop.classList.add('hidden');
      backdrop.classList.remove('flex');
    }
    if (content) content.innerHTML = '';
    this._syncAnalysisTilesState();
  },

  /**
   * Sync the 2x2 analysis tiles & Progress KPI card interactive/empty-data states
   */
  _syncAnalysisTilesState() {
    const avail = this.cachedSectionAvailability || {
      leaderboard: false,
      mahaden_comparison: false,
      assignments_breakdown: false,
      statistics: false
    };

    const tiles = document.querySelectorAll('#sup-analysis-tiles .sup-analysis-tile');
    tiles.forEach(tile => {
      const tabKey = tile.dataset.tab;
      const hasData = Boolean(avail[tabKey]);
      const isActive = hasData && this.activeTab === tabKey;

      tile.disabled = !hasData;
      if (!hasData) {
        tile.setAttribute('aria-disabled', 'true');
        tile.setAttribute('aria-expanded', 'false');
        tile.className = 'sup-analysis-tile min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-stone-200/80 bg-stone-50/90 flex items-center justify-between gap-2 text-right transition-colors cursor-not-allowed select-none';
      } else {
        tile.removeAttribute('aria-disabled');
        tile.setAttribute('aria-expanded', isActive ? 'true' : 'false');
        tile.className = isActive
          ? 'sup-analysis-tile group min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-blue-900 bg-blue-950/[0.03] ring-1 ring-blue-900/15 shadow-2xs flex items-center justify-between gap-2 text-right transition-all cursor-pointer'
          : 'sup-analysis-tile group min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-900/35 hover:shadow-xs shadow-2xs flex items-center justify-between gap-2 text-right transition-all cursor-pointer';
      }

      const iconWrap = tile.querySelector('.tile-icon-wrap');
      if (iconWrap) {
        if (!hasData) {
          iconWrap.className = 'tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-stone-200/70 text-stone-400 flex items-center justify-center shrink-0 transition-colors';
        } else {
          iconWrap.className = isActive
            ? 'tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-900 text-white flex items-center justify-center shrink-0 transition-colors'
            : 'tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0 transition-colors';
        }
      }

      const titleEl = tile.querySelector('.tile-title');
      if (titleEl) {
        titleEl.className = !hasData
          ? 'tile-title block text-xs sm:text-sm font-bold text-stone-500 leading-snug truncate'
          : 'tile-title block text-xs sm:text-sm font-extrabold text-slate-900 leading-snug truncate';
      }

      const emptySub = tile.querySelector('.tile-empty-sub');
      if (emptySub) {
        emptySub.className = !hasData
          ? 'tile-empty-sub block text-[11px] font-medium text-stone-400 mt-0.5 leading-none'
          : 'tile-empty-sub hidden';
      }

      const arrow = tile.querySelector('.tile-arrow');
      if (arrow) {
        arrow.setAttribute(
          'class',
          !hasData
            ? 'tile-arrow hidden'
            : (isActive
                ? 'tile-arrow w-4 h-4 text-blue-900 shrink-0 transition-colors'
                : 'tile-arrow w-4 h-4 text-stone-400 group-hover:text-blue-900 shrink-0 transition-colors')
        );
      }
    });
  },

  /**
   * Render Supervisor interface into container
   * Always opens in the default clean state: all analysis tiles closed & follow-up list folded.
   */
  async render(container, { forceRefresh = false } = {}) {
    if (!container) return;
    this.isMahadPortalMode = false;
    this.activeTab = null;
    this.followUpExpanded = false;
    document.body.style.overflow = '';

    const mahaden = await UserService.getMahaden();
    const mahadenCount = (mahaden && mahaden.length) ? mahaden.length : 7;

    container.innerHTML = `
      <div class="space-y-4 sm:space-y-5">
        <!-- 1. Hero Banner (Softer navy surface & compact mobile height) -->
        <section id="sup-hero-banner" class="card bg-gradient-to-l from-slate-800 via-blue-950/90 to-blue-900 text-white px-4 py-3.5 sm:px-5 sm:py-4 rounded-2xl shadow-sm border border-amber-400/25 relative overflow-hidden">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="space-y-0.5">
              <h2 class="text-xl sm:text-2xl font-black tracking-tight text-white leading-tight">
                لوحة المتابعة
              </h2>
              <p class="text-xs sm:text-sm font-semibold text-blue-100/90 tabular-nums">
                الدفعة <bdi dir="ltr" class="font-mono font-bold text-amber-300">48</bdi> - <bdi dir="ltr" id="sup-hero-student-count" class="font-mono font-bold text-white">—</bdi> طالبًا نشطًا
              </p>
            </div>

            <div class="flex items-center shrink-0">
              <button id="sup-btn-new-asg" type="button" class="w-full sm:w-auto min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-extrabold text-blue-950 bg-white hover:bg-blue-50 rounded-xl transition-colors shadow-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap">
                <span>+ إضافة تكليف جديد</span>
              </button>
            </div>
          </div>
        </section>

        <!-- 2. Prominent Follow-Up Card + Folded List Drawer -->
        <div id="sup-followup-wrap" class="space-y-3">
          <section id="sup-followup-card" class="rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3.5 transition-colors">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="w-8 h-8 rounded-full bg-stone-200/80 text-stone-500 flex items-center justify-center shrink-0" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>
                </span>
                <span class="text-xs sm:text-sm font-bold text-stone-500">جارٍ فحص حالات المتابعة...</span>
              </div>
            </div>
          </section>
          <div id="sup-followup-drawer" class="hidden"></div>
        </div>

        <!-- 3. Attendance & Progress Side-by-Side KPI Cards -->
        ${this._renderGeneralKpiGridHtml()}

        <!-- 4. Analysis Tiles (2x2 Grid — single-line crisp titles; open independent bottom sheet) -->
        <section class="grid grid-cols-2 gap-2.5 sm:gap-3" id="sup-analysis-tiles" aria-label="التحليلات والتقارير">
          <button type="button" data-tab="leaderboard" class="sup-analysis-tile group min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-900/35 shadow-2xs flex items-center justify-between gap-2 text-right transition-all cursor-pointer">
            <div class="flex items-center gap-2 min-w-0">
              <span class="tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0 transition-colors" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z"/></svg>
              </span>
              <div class="min-w-0">
                <span class="tile-title block text-xs sm:text-sm font-extrabold text-slate-900 leading-snug truncate">الترتيب العام</span>
                <span class="tile-empty-sub hidden">لا بيانات بعد</span>
              </div>
            </div>
            <svg class="tile-arrow w-4 h-4 text-stone-400 group-hover:text-blue-900 shrink-0 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg>
          </button>

          <button type="button" data-tab="mahaden_comparison" class="sup-analysis-tile group min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-900/35 shadow-2xs flex items-center justify-between gap-2 text-right transition-all cursor-pointer">
            <div class="flex items-center gap-2 min-w-0">
              <span class="tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0 transition-colors" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"/></svg>
              </span>
              <div class="min-w-0">
                <span class="tile-title block text-xs sm:text-sm font-extrabold text-slate-900 leading-snug truncate">المحاضن (<bdi dir="ltr">${mahadenCount}</bdi>)</span>
                <span class="tile-empty-sub hidden">لا بيانات بعد</span>
              </div>
            </div>
            <svg class="tile-arrow w-4 h-4 text-stone-400 group-hover:text-blue-900 shrink-0 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg>
          </button>

          <button type="button" data-tab="assignments_breakdown" class="sup-analysis-tile group min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-900/35 shadow-2xs flex items-center justify-between gap-2 text-right transition-all cursor-pointer">
            <div class="flex items-center gap-2 min-w-0">
              <span class="tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0 transition-colors" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              </span>
              <div class="min-w-0">
                <span class="tile-title block text-xs sm:text-sm font-extrabold text-slate-900 leading-snug truncate">الأرشيف</span>
                <span class="tile-empty-sub hidden">لا بيانات بعد</span>
              </div>
            </div>
            <svg class="tile-arrow w-4 h-4 text-stone-400 group-hover:text-blue-900 shrink-0 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg>
          </button>

          <button type="button" data-tab="statistics" class="sup-analysis-tile group min-h-[60px] px-3 py-3 sm:p-3.5 rounded-2xl border border-stone-200 bg-white hover:border-blue-900/35 shadow-2xs flex items-center justify-between gap-2 text-right transition-all cursor-pointer">
            <div class="flex items-center gap-2 min-w-0">
              <span class="tile-icon-wrap w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-blue-950/[0.06] text-blue-900 flex items-center justify-center shrink-0 transition-colors" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 8v8m-4-5v5m-4-2v2m-2 4h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
              </span>
              <div class="min-w-0">
                <span class="tile-title block text-xs sm:text-sm font-extrabold text-slate-900 leading-snug truncate">الحضور</span>
                <span class="tile-empty-sub hidden">لا بيانات بعد</span>
              </div>
            </div>
            <svg class="tile-arrow w-4 h-4 text-stone-400 group-hover:text-blue-900 shrink-0 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg>
          </button>
        </section>

        <!-- 5. Assignments Management Section (Permanent at Bottom) -->
        <section id="sup-manage-assignments-mount">
          <!-- Rendered dynamically by renderManageAssignments -->
        </section>
      </div>

      <!-- Independent Bottom Sheet / Overlay for Analysis Views (Closed by default) -->
      <div
        id="sup-analysis-sheet-backdrop"
        class="hidden fixed inset-0 z-[700] bg-slate-950/55 backdrop-blur-[2px] items-end sm:items-center justify-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sup-analysis-sheet-title"
      >
        <div
          id="sup-analysis-sheet"
          class="w-full sm:max-w-5xl max-h-[92vh] sm:max-h-[88vh] bg-stone-50 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-stone-200 flex flex-col overflow-hidden"
        >
          <div class="bg-white border-b border-stone-200 px-4 sm:px-5 pt-2.5 pb-3 sm:py-3.5 shrink-0">
            <div class="w-10 h-1 rounded-full bg-stone-300 mx-auto mb-2.5 sm:hidden" aria-hidden="true"></div>
            <div class="flex items-center justify-between gap-3">
              <h3 id="sup-analysis-sheet-title" class="text-base sm:text-lg font-black text-blue-950 truncate"></h3>
              <button
                type="button"
                id="sup-analysis-sheet-close"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-extrabold text-stone-600 hover:text-slate-900 bg-stone-100 hover:bg-stone-200/80 transition-colors cursor-pointer shrink-0"
              >
                <span>إغلاق</span>
                <span aria-hidden="true">✕</span>
              </button>
            </div>
          </div>

          <div class="flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-5">
            <div id="sup-content-body">
              <!-- Active analysis section rendered dynamically inside independent sheet -->
            </div>
          </div>
        </div>
      </div>
    `;

    // Hook 2x2 analysis tiles to open independent bottom sheet
    const tiles = container.querySelectorAll('#sup-analysis-tiles .sup-analysis-tile');
    tiles.forEach(tile => {
      tile.addEventListener('click', () => {
        const targetTab = tile.dataset.tab;
        if (tile.disabled || !this.cachedSectionAvailability?.[targetTab]) return;
        this.activeTab = targetTab;
        this.renderActiveSection(true, { sheetOnly: true });
      });
    });

    // Hook sheet close button & backdrop tap
    const sheetBackdrop = container.querySelector('#sup-analysis-sheet-backdrop');
    container.querySelector('#sup-analysis-sheet-close')?.addEventListener('click', () => {
      this.closeAnalysisSheet();
    });
    sheetBackdrop?.addEventListener('click', (e) => {
      if (e.target === sheetBackdrop) {
        this.closeAnalysisSheet();
      }
    });

    // Cleanly manage Escape key handler for independent analysis sheet
    if (this._sheetKeyHandler) {
      document.removeEventListener('keydown', this._sheetKeyHandler);
    }
    this._sheetKeyHandler = (e) => {
      if (e.key === 'Escape' && !this.isMahadPortalMode && this.activeTab) {
        // Don't close underlying sheet if a higher z-index modal is currently open
        const topModal = document.querySelector('.modal-overlay:not(.hidden)');
        if (!topModal) {
          this.closeAnalysisSheet();
        }
      }
    };
    document.addEventListener('keydown', this._sheetKeyHandler);

    // Add new assignment trigger (Hero ONLY)
    const newAsgBtn = container.querySelector('#sup-btn-new-asg');
    if (newAsgBtn) {
      newAsgBtn.addEventListener('click', () => {
        this.openAssignmentModal(null);
      });
    }

    await this.loadAll({ forceRefresh });
  },

  /**
   * Render Separate Live Statistics Portal for Mahad Supervisors (UID: OMMQ3zkyVFMVkNxf86pdJS7SHnL2)
   * Linked directly to General Supervisor datasets and live-updated via Firestore snapshots.
   */
  async renderMahadSupervisorsPortal(container, { forceRefresh = false } = {}) {
    if (!container) return;
    this.isMahadPortalMode = true;
    document.body.style.overflow = '';

    const allowedTabs = ['leaderboard', 'assignments_breakdown', 'mahaden_comparison', 'statistics'];
    if (!allowedTabs.includes(this.activeTab)) {
      this.activeTab = 'leaderboard';
    }

    container.innerHTML = `
      <div id="mahad-portal-root" class="space-y-6">
        <!-- Dedicated Hero Banner for Mahad Supervisors -->
        <section class="card bg-gradient-to-l from-slate-950 via-slate-900 to-blue-950 text-white p-6 sm:p-8 rounded-2xl shadow-md border border-amber-500/30 relative overflow-hidden">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
            <div class="space-y-2.5">
              <div class="inline-flex items-center gap-2 text-xs font-bold text-amber-300 bg-white/10 border border-amber-400/30 px-3 py-1 rounded-lg">
                <span>بوابة مشرفي المحاضن</span>
              </div>
              <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white leading-snug">
                حيّاكم الله، مشرفي المحاضن
              </h1>
            </div>

            <div class="flex items-center gap-2.5 shrink-0">
              <div class="bg-white/10 border border-white/15 rounded-xl px-4 py-2.5 text-center backdrop-blur-xs">
                <span class="text-[11px] text-blue-100/80 font-semibold block">المحاضن</span>
                <span class="text-base font-black text-white tabular-nums">7 محاضن</span>
              </div>
              <div class="bg-white/10 border border-white/15 rounded-xl px-4 py-2.5 text-center backdrop-blur-xs">
                <span class="text-[11px] text-blue-100/80 font-semibold block">حالة البيانات</span>
                <span class="text-sm font-bold text-amber-300">محدّثة مباشرة</span>
              </div>
            </div>
          </div>
        </section>

        ${this._renderKpiGridHtml()}

        <!-- Linked 4-Tab Navigation Bar -->
        <div class="flex items-center gap-1.5 p-2 bg-stone-100/90 rounded-2xl border border-stone-200/80 overflow-x-auto shadow-2xs flex-wrap" id="sup-nav-tabs">
          <button data-tab="leaderboard" class="sup-nav-tab group px-3.5 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all ${this.activeTab === 'leaderboard' ? 'active-tab bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900 hover:bg-white/60'} whitespace-nowrap flex items-center gap-1.5 cursor-pointer">
            <svg class="tab-icon w-4 h-4 ${this.activeTab === 'leaderboard' ? 'text-amber-600' : 'text-stone-400 group-hover:text-stone-600'} transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z"/></svg>
            <span>الترتيب العام</span>
          </button>

          <button data-tab="assignments_breakdown" class="sup-nav-tab group px-3.5 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all ${this.activeTab === 'assignments_breakdown' ? 'active-tab bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900 hover:bg-white/60'} whitespace-nowrap flex items-center gap-1.5 cursor-pointer">
            <svg class="tab-icon w-4 h-4 ${this.activeTab === 'assignments_breakdown' ? 'text-amber-600' : 'text-stone-400 group-hover:text-stone-600'} transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
            <span>أرشيف التكاليف</span>
          </button>

          <button data-tab="mahaden_comparison" class="sup-nav-tab group px-3.5 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all ${this.activeTab === 'mahaden_comparison' ? 'active-tab bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900 hover:bg-white/60'} whitespace-nowrap flex items-center gap-1.5 cursor-pointer">
            <svg class="tab-icon w-4 h-4 ${this.activeTab === 'mahaden_comparison' ? 'text-amber-600' : 'text-stone-400 group-hover:text-stone-600'} transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
            <span>مقارنة المحاضن (7)</span>
          </button>

          <button data-tab="statistics" class="sup-nav-tab group px-3.5 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all ${this.activeTab === 'statistics' ? 'active-tab bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900 hover:bg-white/60'} whitespace-nowrap flex items-center gap-1.5 cursor-pointer">
            <svg class="tab-icon w-4 h-4 ${this.activeTab === 'statistics' ? 'text-amber-600' : 'text-stone-400 group-hover:text-stone-600'} transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 8v8m-4-5v5m-4-2v2m-2 4h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
            <span>إحصائيات الحضور</span>
          </button>
        </div>

        <!-- Linked Content Body (Exact same views as General Supervisor) -->
        <div id="sup-content-body" class="min-h-[300px]">
          <!-- Rendered dynamically -->
        </div>
      </div>
    `;

    // Hook tab switches
    const tabs = container.querySelectorAll('#sup-nav-tabs .sup-nav-tab');
    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        this.activeTab = tab.dataset.tab;
        this.renderActiveSection();
      });
    });

    // Hook KPI card navigation to Assignments Performance
    const kpiProgress = container.querySelector('#kpi-card-progress');
    if (kpiProgress) {
      kpiProgress.classList.add('cursor-pointer');
      kpiProgress.setAttribute('title', 'انقر لعرض أداء التكاليف');
      kpiProgress.addEventListener('click', () => {
        this.activeTab = 'assignments_breakdown';
        this.renderActiveSection();
      });
    }

    const kpiActiveAsg = container.querySelector('#kpi-card-active-asg');
    if (kpiActiveAsg) {
      kpiActiveAsg.classList.add('cursor-pointer');
      kpiActiveAsg.setAttribute('title', 'انقر لعرض أداء التكاليف');
      kpiActiveAsg.addEventListener('click', () => {
        this.activeTab = 'assignments_breakdown';
        this.renderActiveSection();
      });
    }

    await this.loadAll({ forceRefresh });
  },

  /**
   * Refresh live data silently without tearing down hero or losing active tab/filter state
   */
  async refreshLiveDataSilently() {
    if (this._isRefreshingLive) {
      this._pendingLiveRefresh = true;
      return;
    }
    this._isRefreshingLive = true;
    try {
      await this.loadAll({ forceRefresh: false });
    } finally {
      this._isRefreshingLive = false;
      if (this._pendingLiveRefresh) {
        this._pendingLiveRefresh = false;
        setTimeout(() => this.refreshLiveDataSilently(), 250);
      }
    }
  },

  /**
   * Load summary stats and render current active section (Read-economy SWR pipeline)
   * When live onSnapshot listeners or fresh TTL caches are active and forceRefresh is false,
   * all service calls resolve instantaneously from cache with 0 extra Firestore reads.
   */
  async loadAll({ forceRefresh = false } = {}) {
    const didOneTimeReset = await AssignmentRegistrationService.runOneTimeBasilResetIfNeeded();
    if (didOneTimeReset) {
      forceRefresh = true;
    }

    // Phase 1: Fast Cache First (0ms instant render for command room)
    const localUsers = Storage.getUsers() || [];
    const cachedStudents = localUsers.filter(u => u && u.role === 'student' && !UserService.isDeletedStudent?.(u));
    const cachedAssignments = Storage.getAssignments() || [];
    const cachedAttendance = Storage.getAttendance() || [];
    const cachedProgress = Storage.getProgress() || {};
    const cachedMahaden = Storage.getMahaden() || INITIAL_DATA.mahaden || [];
    this.cachedAssignmentsConfig = AssignmentRegistrationService.getCachedConfig();
    this.cachedRegistrationsMap = AssignmentRegistrationService.getCachedAllRegistrations();

    // Hydrate cached student achievement records synchronously for instant render
    if (!this.cachedAchievementRecordsMap || !(this.cachedAchievementRecordsMap instanceof Map)) {
      this.cachedAchievementRecordsMap = new Map();
    }
    if (this.cachedAchievementRecordsMap.size === 0 && cachedStudents.length > 0) {
      cachedStudents.forEach(s => {
        if (!s?.id) return;
        const rec = AchievementService.getCachedRecord(s.id);
        if (rec && Object.keys(rec.statuses || {}).length > 0) {
          this.cachedAchievementRecordsMap.set(s.id, rec);
        }
      });
    }

    if (cachedStudents.length > 0) {
      await this.processDatasets(cachedStudents, cachedAssignments, cachedAttendance, cachedProgress, cachedMahaden);
    }

    // Phase 2: Concurrent revalidation (0 reads if live-synced/fresh; full refresh if forceRefresh: true)
    try {
      const shouldFetchAchievements =
        forceRefresh ||
        !this._achievementRecordsFetchedAt ||
        (Date.now() - this._achievementRecordsFetchedAt > 120000);

      if (shouldFetchAchievements) {
        this._achievementRecordsLoading = true;
      }

      const [
        freshStudents,
        freshAssignments,
        freshAttendance,
        freshProgress,
        freshMahaden,
        freshConfig,
        freshRegistrations,
        freshAchievements
      ] = await Promise.all([
        UserService.getStudents(null, { forceRefresh }),
        AssignmentService.getAllAssignments({ forceRefresh }),
        AttendanceService.getAllAttendance({ forceRefresh }),
        ProgressService.getAllProgress({ forceRefresh }),
        UserService.getMahaden(),
        AssignmentRegistrationService.getConfig({ forceRefresh }).catch(() => this.cachedAssignmentsConfig),
        AssignmentRegistrationService.getAllRegistrations({ forceRefresh }).catch(() => this.cachedRegistrationsMap),
        shouldFetchAchievements
          ? AchievementService.getAllStudentRecords().then(map => {
              this._achievementRecordsFetchedAt = Date.now();
              return map;
            }).catch(() => this.cachedAchievementRecordsMap)
          : Promise.resolve(this.cachedAchievementRecordsMap)
      ]);
      this._achievementRecordsLoading = false;
      this.cachedAssignmentsConfig = freshConfig || this.cachedAssignmentsConfig;
      this.cachedRegistrationsMap = freshRegistrations || {};
      if (freshAchievements instanceof Map) {
        this.cachedAchievementRecordsMap = freshAchievements;
      }
      await this.processDatasets(freshStudents, freshAssignments, freshAttendance, freshProgress, freshMahaden);
    } catch (err) {
      this._achievementRecordsLoading = false;
      console.warn('Supervisor background sync notice:', err);
    }
  },

  /**
   * Process datasets and update dashboard & active section synchronously
   */
  async processDatasets(students, assignments, attendanceRecords, allProgress, mahaden, { skipActiveRender = false } = {}) {
    // 2. Pre-index attendance records by studentId in a hashmap for O(1) synchronous lookups
    const attendanceMap = new Map();
    for (const record of attendanceRecords) {
      if (!record.studentId) continue;
      let list = attendanceMap.get(record.studentId);
      if (!list) {
        list = [];
        attendanceMap.set(record.studentId, list);
      }
      list.push(record);
    }

    // 3. Compute overall stats for all students synchronously in-memory
    let totalProgressSum = 0;
    let registeredProgressSum = 0;
    let totalCompletedSubtasksCohort = 0;
    let registeredStudentsCount = 0;
    const config = this.cachedAssignmentsConfig || AssignmentRegistrationService.getCachedConfig();
    const studentAggregates = [];
    const mahadenMap = new Map(mahaden.map(m => [m.id, m.name]));

    for (const student of students) {
      if (!student) continue;

      // Ensure mahadName fallback
      if (!student.mahadName && student.mahadId && mahadenMap.has(student.mahadId)) {
        student.mahadName = mahadenMap.get(student.mahadId);
      }

      const studentProgress = (allProgress && allProgress[student.id]) ? allProgress[student.id] : {};

      // Calculate student assignment progress stats synchronously
      let totalEarnedPoints = 0;
      let totalMaxPoints = 0;
      let totalSubtasksAcrossAll = 0;
      let totalCompletedSubtasksAcrossAll = 0;
      let activeCount = 0;
      let completedCount = 0;
      let notStartedCount = 0;
      let expiredCount = 0;
      const assignmentDetails = [];

      const studentRegDoc = (this.cachedRegistrationsMap && this.cachedRegistrationsMap[student.id]) || null;
      if (studentRegDoc && studentRegDoc.status === 'confirmed' && studentRegDoc.reopened !== true && Array.isArray(studentRegDoc.allAssignmentIds)) {
        student.enrolledAssignmentIds = [...studentRegDoc.allAssignmentIds];
      } else if (studentRegDoc && (studentRegDoc.reopened === true || studentRegDoc.status === 'reopened')) {
        student.enrolledAssignmentIds = [];
      }
      const regEval = AssignmentRegistrationService.evaluateStudentState(assignments, config, studentRegDoc);
      if (regEval && regEval.status !== 'not_registered') {
        registeredStudentsCount++;
      }
      const studentAssignments = AssignmentService.getStudentEffectiveAssignments(assignments, student, studentRegDoc);

      for (const asg of studentAssignments) {
        if (!asg) continue;
        const isExpired = AssignmentService.isExpired(asg);
        const completedSubtaskIds = studentProgress[asg.id] || [];
        const stats = ProgressService.getAssignmentStats(asg, completedSubtaskIds);

        totalEarnedPoints += (Number(stats.earnedPoints) || 0);
        totalMaxPoints += (Number(stats.totalPoints) || 0);
        totalSubtasksAcrossAll += (Number(stats.totalSubtasks) || 0);
        totalCompletedSubtasksAcrossAll += (Number(stats.completedCount) || 0);

        if (isExpired) {
          expiredCount++;
        } else {
          activeCount++;
        }

        if (stats.isCompleted) {
          completedCount++;
        } else if (stats.isNotStarted) {
          notStartedCount++;
        }

        assignmentDetails.push({
          assignment: asg,
          stats,
          completedSubtaskIds
        });
      }

      totalCompletedSubtasksCohort += totalCompletedSubtasksAcrossAll;

      const overallPercentage = totalMaxPoints > 0
        ? Math.round((totalEarnedPoints / totalMaxPoints) * 100)
        : (totalSubtasksAcrossAll > 0 ? Math.round((totalCompletedSubtasksAcrossAll / totalSubtasksAcrossAll) * 100) : 0);

      const stats = {
        totalEarnedPoints,
        totalMaxPoints: totalMaxPoints > 0 ? totalMaxPoints : (studentAssignments.length === 0 ? 0 : 100),
        overallPercentage: isNaN(overallPercentage) ? 0 : overallPercentage,
        activeCount,
        completedCount,
        notStartedCount,
        expiredCount,
        assignmentDetails
      };

      // Calculate attendance summary synchronously
      const studentAttRecords = attendanceMap.get(student.id) || [];
      let presentCount = 0;
      let excusedCount = 0;
      let absentCount = 0;
      const absenceDates = [];
      let lastAttendanceDate = null;

      for (const record of studentAttRecords) {
        if (!record) continue;
        if (record.status === 'present') {
          presentCount++;
          if (!lastAttendanceDate || record.date > lastAttendanceDate) {
            lastAttendanceDate = record.date;
          }
        } else if (record.status === 'excused') {
          excusedCount++;
        } else if (record.status === 'absent') {
          absentCount++;
          absenceDates.push(record.date);
        }
      }

      const att = {
        presentCount,
        excusedCount,
        absentCount,
        absenceDates: absenceDates.sort((a, b) => b.localeCompare(a)),
        lastAttendanceDate,
        totalSessions: studentAttRecords.length
      };

      const isStudentRegistered = studentAssignments.length > 0 || Boolean(regEval && regEval.status !== 'not_registered');
      totalProgressSum += stats.overallPercentage;
      if (isStudentRegistered) {
        registeredProgressSum += stats.overallPercentage;
      }
      studentAggregates.push({
        student,
        stats,
        attendance: att,
        isRegistered: isStudentRegistered
      });
    }

    const avgProgress = registeredStudentsCount > 0
      ? Math.round(registeredProgressSum / registeredStudentsCount)
      : (students.length > 0 ? Math.round(totalProgressSum / students.length) : 0);
    const hasProgressData = registeredStudentsCount > 0 || totalCompletedSubtasksCohort > 0 || avgProgress > 0;
    const totalPresent = attendanceRecords.filter(r => r.status === 'present').length;
    const totalAbsent = attendanceRecords.filter(r => r.status === 'absent').length;
    const enabledAsgCount = assignments.filter(a => AssignmentService.isPublished(a)).length;
    const weeklyAttendanceDelta = this._computeWeeklyAttendanceDelta(attendanceRecords);

    // Attendance rate (Calculated only on recorded sessions)
    const totalSessions = totalPresent + totalAbsent;
    const attendanceRate = totalSessions > 0 ? Math.round((totalPresent / totalSessions) * 100) : 0;

    // Unique session dates and cohort metrics for dynamic absence benchmarking
    const uniqueSessionDates = new Set();
    attendanceRecords.forEach(r => {
      if (r && r.date) uniqueSessionDates.add(r.date);
    });
    const totalRecordedDates = uniqueSessionDates.size;
    const maxStudentSessions = studentAggregates.reduce((max, it) => Math.max(max, it.attendance.totalSessions || 0), 0);
    const cohortTotalSessions = Math.max(totalRecordedDates, maxStudentSessions, 1);
    const cohortAvgAbsences = students.length > 0 ? (totalAbsent / students.length) : 0;

    this.cachedCohortAttendanceMetrics = {
      totalRecordedDates,
      cohortTotalSessions,
      cohortTotalAbsences: totalAbsent,
      cohortAvgAbsences: Number(cohortAvgAbsences.toFixed(1))
    };

    // Mahaden statistics aggregation
    const mahadenStats = mahaden.map(mahad => {
      const mahadStudents = studentAggregates.filter(item => item.student.mahadId === mahad.id);
      const studentCount = mahadStudents.length;

      let mahadTotalPct = 0;
      let mahadRegisteredPct = 0;
      let mahadRegisteredPoints = 0;
      let mahadRegisteredCount = 0;
      let mahadTotalEarnedPoints = 0;
      let mahadTotalPresent = 0;
      let mahadTotalAbsent = 0;
      let mahadTotalExcused = 0;

      mahadStudents.forEach(item => {
        mahadTotalPct += item.stats.overallPercentage;
        mahadTotalEarnedPoints += (item.stats.totalEarnedPoints || 0);
        if (item.isRegistered || (item.stats?.assignmentDetails?.length || 0) > 0) {
          mahadRegisteredCount++;
          mahadRegisteredPct += item.stats.overallPercentage;
          mahadRegisteredPoints += (item.stats.totalEarnedPoints || 0);
        }
        mahadTotalPresent += item.attendance.presentCount;
        mahadTotalAbsent += item.attendance.absentCount;
        mahadTotalExcused += item.attendance.excusedCount;
      });

      const avgMahadProgress = mahadRegisteredCount > 0
        ? Math.round(mahadRegisteredPct / mahadRegisteredCount)
        : (studentCount > 0 ? Math.round(mahadTotalPct / studentCount) : 0);
      const avgMahadPoints = mahadRegisteredCount > 0
        ? Math.round(mahadRegisteredPoints / mahadRegisteredCount)
        : (studentCount > 0 ? Math.round(mahadTotalEarnedPoints / studentCount) : 0);
      const totalAttSessions = mahadTotalPresent + mahadTotalAbsent;
      const attRate = totalAttSessions > 0 ? Math.round((mahadTotalPresent / totalAttSessions) * 100) : 0;

      return {
        mahad,
        studentCount,
        registeredCount: mahadRegisteredCount,
        students: mahadStudents,
        avgProgress: avgMahadProgress,
        avgPoints: avgMahadPoints,
        totalPresent: mahadTotalPresent,
        totalAbsent: mahadTotalAbsent,
        totalExcused: mahadTotalExcused,
        attendanceRate: attRate
      };
    });

    // Fill Hero & KPI DOM with semantic severity coloring
    const heroStudentCountEl = document.getElementById('sup-hero-student-count');
    if (heroStudentCountEl) heroStudentCountEl.textContent = students.length;

    const kpiMahaden = document.getElementById('kpi-mahaden');
    if (kpiMahaden) kpiMahaden.textContent = mahaden.length;
    
    const kpiStudents = document.getElementById('kpi-students');
    if (kpiStudents) kpiStudents.textContent = students.length;

    // 1. Attendance rate with clean 8px progress bar, semantic status badge only, and optional weekly delta
    const attEl = document.getElementById('kpi-attendance');
    const attSub = document.getElementById('kpi-attendance-sub');
    const attDelta = document.getElementById('kpi-attendance-delta');
    const attBarWrap = document.getElementById('kpi-attendance-bar-wrap');
    const attBar = document.getElementById('kpi-attendance-bar');
    const attEmpty = document.getElementById('kpi-attendance-empty');
    if (attEl) {
      if (totalSessions === 0) {
        attEl.textContent = '—';
        attEl.className = 'text-2xl sm:text-3xl font-black tabular-nums text-stone-400 font-mono tracking-tight leading-none';
        if (attSub) {
          attSub.textContent = '';
          attSub.className = 'hidden';
        }
        if (attDelta) {
          attDelta.textContent = '';
          attDelta.className = 'hidden';
        }
        if (attBarWrap) attBarWrap.classList.add('hidden');
        if (attEmpty) attEmpty.classList.remove('hidden');
      } else {
        attEl.textContent = `${attendanceRate}%`;
        attEl.className = 'text-2xl sm:text-3xl font-black tabular-nums text-slate-900 font-mono tracking-tight leading-none';

        if (attBarWrap) attBarWrap.classList.remove('hidden');
        if (attEmpty) attEmpty.classList.add('hidden');
        if (attBar) {
          attBar.style.width = `${attendanceRate}%`;
          attBar.className = 'h-full rounded-full transition-all duration-700 bg-blue-900';
        }

        if (attSub) {
          if (attendanceRate >= this.ATTENDANCE_THRESHOLDS.stable) {
            attSub.textContent = 'حضور مستقر';
            attSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200/80';
          } else if (attendanceRate >= this.ATTENDANCE_THRESHOLDS.warning) {
            attSub.textContent = 'تراجع ملحوظ';
            attSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-amber-50 text-amber-700 border-amber-200/80';
          } else {
            attSub.textContent = 'متدهور';
            attSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-rose-50 text-rose-700 border-rose-200/80';
          }
        }

        if (attDelta) {
          if (weeklyAttendanceDelta === null) {
            attDelta.textContent = '';
            attDelta.className = 'hidden';
          } else if (weeklyAttendanceDelta > 0) {
            attDelta.innerHTML = `↑ <bdi dir="ltr" class="font-mono">${weeklyAttendanceDelta}%</bdi> عن الأسبوع الماضي`;
            attDelta.className = 'text-[11px] font-semibold tabular-nums leading-tight text-emerald-700';
          } else if (weeklyAttendanceDelta < 0) {
            const absDrop = Math.abs(weeklyAttendanceDelta);
            const isSevereIssue = attendanceRate < this.ATTENDANCE_THRESHOLDS.warning || weeklyAttendanceDelta <= -10;
            const isAmberNotice = !isSevereIssue && (attendanceRate < this.ATTENDANCE_THRESHOLDS.stable || weeklyAttendanceDelta <= -5);
            const deltaColor = isSevereIssue
              ? 'text-rose-600'
              : (isAmberNotice ? 'text-amber-700' : 'text-stone-500');
            attDelta.innerHTML = `↓ <bdi dir="ltr" class="font-mono">${absDrop}%</bdi> عن الأسبوع الماضي`;
            attDelta.className = `text-[11px] font-semibold tabular-nums leading-tight ${deltaColor}`;
          } else {
            attDelta.textContent = 'ثابت عن الأسبوع الماضي';
            attDelta.className = 'text-[11px] font-medium tabular-nums leading-tight text-stone-500';
          }
        }
      }
    }

    // 2. Absences with full contextual comparison (if present in secondary views)
    const absEl = document.getElementById('kpi-absences');
    const absSub = document.getElementById('kpi-absences-sub');
    const absBarPres = document.getElementById('kpi-absences-bar-pres');
    const absBarAbs = document.getElementById('kpi-absences-bar-abs');
    const absPresLabel = document.getElementById('kpi-absences-pres-label');
    const absAbsLabel = document.getElementById('kpi-absences-abs-label');
    if (absEl) {
      absEl.textContent = totalAbsent;
      if (totalSessions === 0) {
        absEl.className = 'text-2xl sm:text-3xl font-black text-stone-400 font-mono tabular-nums tracking-tight';
        if (absSub) absSub.innerHTML = '<span class="text-stone-400">بانتظار رصد الحضور والغياب</span>';
        if (absBarPres) absBarPres.style.width = '0%';
        if (absBarAbs) absBarAbs.style.width = '0%';
        if (absPresLabel) absPresLabel.textContent = '0 يوم حضور';
        if (absAbsLabel) absAbsLabel.textContent = '0 يوم غياب';
      } else {
        const absPct = Math.round((totalAbsent / totalSessions) * 100);
        if (totalAbsent === 0) {
          absEl.className = 'text-2xl sm:text-3xl font-black text-emerald-700 font-mono tabular-nums tracking-tight';
          if (absSub) absSub.innerHTML = `<span class="text-emerald-700 font-bold">سجل ممتاز: 0% غياب من أصل ${totalSessions} يوم مسجل</span>`;
        } else {
          absEl.className = 'text-2xl sm:text-3xl font-black text-rose-600 font-mono tabular-nums tracking-tight';
          if (absSub) absSub.innerHTML = `<span class="text-rose-700 font-bold">من أصل ${totalSessions} يوم مسجل (${absPct}% من الجلسات)</span>`;
        }
        if (absBarPres) absBarPres.style.width = `${attendanceRate}%`;
        if (absBarAbs) absBarAbs.style.width = `${absPct}%`;
        if (absPresLabel) absPresLabel.textContent = `${totalPresent} يوم حضور (${attendanceRate}%)`;
        if (absAbsLabel) absAbsLabel.textContent = `${totalAbsent} يوم غياب (${absPct}%)`;
      }
    }

    // 3. Average progress with clean 8px bar and calm empty state when tracking hasn't started
    const avgProgEl = document.getElementById('kpi-avg-progress');
    const avgProgHint = document.getElementById('kpi-avg-progress-hint');
    const kpiGridEl = document.getElementById('sup-kpi-grid');
    const avgProgSub = document.getElementById('kpi-avg-progress-sub');
    const avgProgBarWrap = document.getElementById('kpi-avg-progress-bar-wrap');
    const avgProgBar = document.getElementById('kpi-avg-progress-bar');
    const avgProgEmpty = document.getElementById('kpi-avg-progress-empty');
    if (avgProgEl) {
      if (!hasProgressData) {
        avgProgEl.textContent = 'لا بيانات بعد';
        avgProgEl.className = 'text-xs sm:text-sm font-semibold text-stone-400 leading-snug';
        if (avgProgHint) {
          avgProgHint.textContent = 'تظهر بعد أول تسجيل';
          avgProgHint.className = 'text-[11px] font-medium text-stone-400/90 leading-snug';
          avgProgHint.classList.remove('hidden');
        }
        if (kpiGridEl) {
          kpiGridEl.classList.add('items-start');
          kpiGridEl.classList.remove('items-stretch');
        }
        if (avgProgSub) {
          avgProgSub.textContent = '';
          avgProgSub.className = 'hidden';
        }
        if (avgProgBarWrap) avgProgBarWrap.classList.add('hidden');
        if (avgProgEmpty) avgProgEmpty.classList.remove('hidden');
      } else {
        avgProgEl.textContent = `${avgProgress}%`;
        avgProgEl.className = 'text-2xl sm:text-3xl font-black text-slate-900 font-mono tabular-nums tracking-tight leading-none';
        if (avgProgHint) {
          avgProgHint.innerHTML = registeredStudentsCount > 0
            ? `متوسط المسجّلين (<bdi dir="ltr">${registeredStudentsCount}</bdi> من <bdi dir="ltr">${students.length}</bdi>)`
            : `متوسط الدفعة (<bdi dir="ltr">${students.length}</bdi>)`;
          avgProgHint.className = 'text-[11px] font-semibold text-stone-500 leading-snug tabular-nums';
          avgProgHint.classList.remove('hidden');
        }
        if (kpiGridEl) {
          kpiGridEl.classList.remove('items-start');
          kpiGridEl.classList.add('items-stretch');
        }

        if (avgProgBarWrap) avgProgBarWrap.classList.remove('hidden');
        if (avgProgEmpty) avgProgEmpty.classList.add('hidden');
        if (avgProgBar) {
          avgProgBar.style.width = `${avgProgress}%`;
          avgProgBar.className = 'h-full rounded-full transition-all duration-700 bg-blue-900';
        }

        if (avgProgSub) {
          if (avgProgress >= 75) {
            avgProgSub.textContent = 'معدل متقدم';
            avgProgSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-emerald-50 text-emerald-700 border-emerald-200/80';
          } else if (avgProgress >= 50) {
            avgProgSub.textContent = 'قيد التقدم';
            avgProgSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-amber-50 text-amber-700 border-amber-200/80';
          } else if (totalCompletedSubtasksCohort === 0) {
            avgProgSub.textContent = 'بداية الرصد';
            avgProgSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-stone-100 text-stone-600 border-stone-200/80';
          } else {
            avgProgSub.textContent = 'بحاجة لمتابعة';
            avgProgSub.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-rose-50 text-rose-700 border-rose-200/80';
          }
        }
      }
    }

    // 4. Enabled cohort assignments count + registered students secondary line
    const asgEl = document.getElementById('kpi-active-asg');
    const asgUnitEl = document.getElementById('kpi-active-asg-unit');
    const regSummaryEl = document.getElementById('kpi-registered-summary');
    if (asgEl) {
      asgEl.textContent = enabledAsgCount;
      if (enabledAsgCount === 0) {
        asgEl.className = 'text-2xl sm:text-3xl font-black text-stone-400 font-mono tabular-nums tracking-tight leading-none';
      } else {
        asgEl.className = 'text-2xl sm:text-3xl font-black text-slate-900 font-mono tabular-nums tracking-tight leading-none';
      }
    }
    if (asgUnitEl) {
      asgUnitEl.innerHTML = this._formatEnabledCoursesUnit(enabledAsgCount, assignments.length);
    }
    if (regSummaryEl) {
      regSummaryEl.innerHTML = `المسجّلون: <strong class="font-mono font-bold text-slate-700 tabular-nums"><bdi dir="ltr">${registeredStudentsCount}</bdi> من <bdi dir="ltr">${students.length}</bdi></strong>`;
    }

    const hasAchievementData = Boolean(
      this.cachedAchievementRecordsMap instanceof Map &&
      Array.from(this.cachedAchievementRecordsMap.values()).some(
        rec => Object.keys(rec?.statuses || {}).length > 0
      )
    );

    this.cachedAggregates = studentAggregates;
    this.cachedAssignments = assignments;
    this.cachedMahadenStats = mahadenStats;
    this.cachedMahaden = mahaden;
    this.cachedAttendanceRecords = attendanceRecords;
    this.cachedSectionAvailability = {
      leaderboard: students.length > 0,
      mahaden_comparison: mahadenStats.length > 0 && students.length > 0,
      assignments_breakdown: hasProgressData || hasAchievementData || students.length > 0,
      statistics: totalSessions > 0
    };

    this.updateFollowUpBadge();
    if (!skipActiveRender) {
      await this.renderActiveSection();
    }
  },

  /**
   * Render the view based on current active tab (Mahad Portal tabs OR General Supervisor independent bottom sheet + bottom manage assignments)
   */
  async renderActiveSection(forceReinit = false, { sheetOnly = false } = {}) {
    const content = document.getElementById('sup-content-body');
    if (!content) return;

    if (this.isMahadPortalMode) {
      // Mahad Supervisors Portal: 4-tab bar layout
      const allowedTabs = ['leaderboard', 'assignments_breakdown', 'mahaden_comparison', 'statistics'];
      if (!allowedTabs.includes(this.activeTab)) {
        this.activeTab = 'leaderboard';
      }

      const tabs = document.querySelectorAll('#sup-nav-tabs .sup-nav-tab');
      tabs.forEach(t => {
        const isCurrent = t.dataset.tab === this.activeTab;
        t.classList.remove('active-tab', 'bg-white', 'bg-blue-900', 'text-blue-950', 'text-white', 'text-amber-950', 'shadow-2xs', 'shadow-xs');
        if (isCurrent) {
          t.classList.add('active-tab', 'bg-white', 'text-blue-950', 'shadow-2xs');
        } else {
          t.classList.add('text-stone-600', 'hover:text-slate-900', 'hover:bg-white/60');
        }
        const icon = t.querySelector('.tab-icon');
        if (icon) {
          icon.setAttribute('class', isCurrent ? 'tab-icon w-4 h-4 text-amber-600 transition-colors' : 'tab-icon w-4 h-4 text-stone-400 group-hover:text-stone-600 transition-colors');
        }
      });

      if (this.activeTab === 'leaderboard' || this.activeTab === 'students') {
        this.renderLeaderboard(content);
      } else if (this.activeTab === 'assignments_breakdown' || this.activeTab === 'assignments_stats') {
        this.renderAssignmentsBreakdown(content);
      } else if (this.activeTab === 'mahaden_comparison') {
        this.renderMahadenComparison(content);
      } else if (this.activeTab === 'statistics') {
        this.renderStatistics(content);
      }
      return;
    }

    // General Supervisor Dashboard: independent bottom sheet for analysis + folded Follow-up drawer + permanent Manage Assignments at bottom
    if (this.activeTab === 'notifications' || this.activeTab === 'manage_assignments' || this.activeTab === 'follow_up' || this.activeTab === 'absentees' || this.activeTab === 'low_progress') {
      this.activeTab = null;
    }

    // Normalize legacy aliases
    if (this.activeTab === 'students') this.activeTab = 'leaderboard';
    if (this.activeTab === 'assignments_stats') this.activeTab = 'assignments_breakdown';

    // Never open a sheet for a section with no data yet
    const avail = this.cachedSectionAvailability || {};
    if (this.activeTab && !avail[this.activeTab]) {
      this.activeTab = null;
    }

    const mahadenCount = (this.cachedMahaden && this.cachedMahaden.length) ? this.cachedMahaden.length : 7;
    const sheetTitles = {
      leaderboard: 'الترتيب العام',
      mahaden_comparison: `مقارنة المحاضن (${mahadenCount})`,
      assignments_breakdown: 'أرشيف التكاليف',
      statistics: 'إحصائيات الحضور'
    };

    // Sync disabled/enabled & active states of the 2x2 analysis tiles & Progress KPI card
    this._syncAnalysisTilesState();

    // Open or close independent bottom sheet
    const backdrop = document.getElementById('sup-analysis-sheet-backdrop');
    const sheetTitle = document.getElementById('sup-analysis-sheet-title');
    if (backdrop) {
      if (this.activeTab && sheetTitles[this.activeTab]) {
        backdrop.classList.remove('hidden');
        backdrop.classList.add('flex');
        document.body.style.overflow = 'hidden';
        if (sheetTitle) sheetTitle.textContent = sheetTitles[this.activeTab];

        if (this.activeTab === 'leaderboard') {
          this.renderLeaderboard(content);
        } else if (this.activeTab === 'assignments_breakdown') {
          this.renderAssignmentsBreakdown(content);
        } else if (this.activeTab === 'mahaden_comparison') {
          this.renderMahadenComparison(content);
        } else if (this.activeTab === 'statistics') {
          this.renderStatistics(content);
        }
      } else {
        backdrop.classList.add('hidden');
        backdrop.classList.remove('flex');
        document.body.style.overflow = '';
        content.innerHTML = '';
      }
    }

    // Render Follow-up drawer ONLY when expanded
    const followUpDrawer = document.getElementById('sup-followup-drawer');
    if (followUpDrawer) {
      if (this.followUpExpanded) {
        followUpDrawer.classList.remove('hidden');
        this.renderFollowUp(followUpDrawer);
      } else {
        followUpDrawer.classList.add('hidden');
        followUpDrawer.innerHTML = '';
      }
    }

    // Render permanent Assignments Management section at bottom (skip redundant teardown when only toggling sheet)
    const manageMount = document.getElementById('sup-manage-assignments-mount');
    if (manageMount && (!sheetOnly || !manageMount.dataset.initialized)) {
      manageMount.dataset.initialized = '1';
      this.renderManageAssignments(manageMount);
    }
  },

  /**
   * 0. Mahaden Comparison & Benchmarking Section (Individual Mahaden Only)
   */
  renderMahadenComparison(content) {
    const stats = this.cachedMahadenStats || [];
    
    // Sort by avgProgress descending to identify ranking, then by attendanceRate as tie-breaker
    const sortedStats = [...stats].sort((a, b) => (b.avgProgress - a.avgProgress) || (b.attendanceRate - a.attendanceRate));

    content.innerHTML = `
      <div class="space-y-6">
        <!-- 7 Mahaden Visual Benchmark Cards Grid -->
        <div class="space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-base font-bold text-slate-900">ترتيب ومؤشرات المحاضن</h4>
            <span class="text-xs text-stone-500 font-medium">مرتبة تنازليًا حسب متوسط إنجاز الطالب</span>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" id="mahaden-cards-container">
            ${sortedStats.map((item, idx) => {
              const m = item.mahad;
              const isFirst = idx === 0;
              const isSecond = idx === 1;
              const isThird = idx === 2;

              let rankBadge = `<span class="w-7 h-7 rounded-full bg-stone-100 text-stone-700 text-xs font-bold inline-flex items-center justify-center">${idx + 1}</span>`;
              if (isFirst) {
                rankBadge = `<span class="text-xl inline-flex items-center justify-center select-none" title="المركز الأول">🥇</span>`;
              } else if (isSecond) {
                rankBadge = `<span class="text-xl inline-flex items-center justify-center select-none" title="المركز الثاني">🥈</span>`;
              } else if (isThird) {
                rankBadge = `<span class="text-xl inline-flex items-center justify-center select-none" title="المركز الثالث">🥉</span>`;
              }

              return `
                <div class="mahad-card card p-5 rounded-2xl border ${isFirst ? 'border-amber-300 ring-2 ring-amber-400/20 bg-white' : 'border-stone-200 bg-white'} shadow-xs hover:shadow-md transition-all flex flex-col justify-between" data-mahad-id="${m.id}">
                  <div>
                    <div class="flex items-start justify-between gap-2 mb-3">
                      <div>
                        <h5 class="font-bold text-base text-slate-900 leading-tight">${Utils.escapeHtml(m.name)}</h5>
                        <span class="text-xs text-stone-500 mt-0.5 inline-block">حي ${m.neighborhood}</span>
                      </div>
                      <div class="shrink-0">
                        ${rankBadge}
                      </div>
                    </div>

                    <!-- Progress bar -->
                    <div class="space-y-1.5 mb-3.5 bg-stone-50 p-3 rounded-xl border border-stone-100">
                      <div class="flex items-center justify-between text-xs">
                        <span class="text-stone-600 font-medium">متوسط إنجاز الطالب</span>
                        <span class="font-bold text-blue-900 tabular-nums text-sm">${item.avgProgress}%</span>
                      </div>
                      <div class="w-full bg-stone-200 rounded-full h-2 overflow-hidden">
                        <div class="h-full rounded-full ${item.avgProgress >= 70 ? 'bg-emerald-600' : (item.avgProgress >= 50 ? 'bg-blue-600' : 'bg-amber-500')}" style="width: ${item.avgProgress}%"></div>
                      </div>
                    </div>

                    <!-- Stats mini grid -->
                    <div class="grid grid-cols-3 gap-1.5 text-center text-xs py-2 border-t border-stone-100 mb-2">
                      <div class="p-1.5 rounded-lg bg-stone-50">
                        <div class="text-[10px] text-stone-500">الطلاب</div>
                        <div class="font-bold text-slate-800 tabular-nums">${item.studentCount}</div>
                      </div>
                      <div class="p-1.5 rounded-lg ${item.totalAbsent > 0 ? 'bg-red-50/70' : 'bg-stone-50'}">
                        <div class="text-[10px] ${item.totalAbsent > 0 ? 'text-red-700' : 'text-stone-500'}">إجمالي الغيابات</div>
                        <div class="font-bold ${item.totalAbsent > 0 ? 'text-red-700' : 'text-slate-800'} tabular-nums">${item.totalAbsent}</div>
                      </div>
                      <div class="p-1.5 rounded-lg bg-emerald-50/70">
                        <div class="text-[10px] text-emerald-700">نسبة الحضور</div>
                        <div class="font-bold text-emerald-800 tabular-nums">${item.attendanceRate}%</div>
                      </div>
                    </div>
                  </div>

                  <!-- Quick Action to filter students by this mahad -->
                  <button class="filter-mahad-students-btn w-full mt-2 py-2 px-3 text-xs font-bold text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors border border-blue-200 flex items-center justify-center gap-1.5 cursor-pointer" data-mahad-id="${m.id}" data-mahad-name="${m.name}">
                    <span>عرض طلاب المحضن (${item.studentCount})</span>
                    <svg class="w-3.5 h-3.5 rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>
                  </button>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Comparative Breakdown Table -->
        <div class="card p-5 rounded-2xl border border-stone-200 bg-white space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-base font-bold text-slate-900">جدول المقارنة المباشر</h4>
            <span class="text-xs text-stone-400">مبني على المتوسطات الفردية لكل طالب</span>
          </div>

          <div class="overflow-x-auto">
            <table class="w-full text-right text-xs sm:text-sm">
              <thead>
                <tr class="bg-stone-50 text-stone-600 font-bold border-b border-stone-200">
                  <th class="py-3 px-3">الترتيب</th>
                  <th class="py-3 px-3">اسم المحضن</th>
                  <th class="py-3 px-3">الحي</th>
                  <th class="py-3 px-3 text-center">الطلاب</th>
                  <th class="py-3 px-3 text-center">إجمالي الغيابات</th>
                  <th class="py-3 px-3">معدل الإنجاز (متوسط الطالب)</th>
                  <th class="py-3 px-3">نسبة الحضور</th>
                  <th class="py-3 px-3 text-center">الإجراء</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-stone-100">
                ${sortedStats.map((item, idx) => {
                  const m = item.mahad;
                  return `
                    <tr class="hover:bg-stone-50/80 transition-colors">
                      <td class="py-3 px-3 font-bold text-center">
                        ${idx === 0 ? '<span class="text-lg select-none">🥇</span>' : (idx === 1 ? '<span class="text-lg select-none">🥈</span>' : (idx === 2 ? '<span class="text-lg select-none">🥉</span>' : `<span class="font-mono text-stone-600">${idx + 1}</span>`))}
                      </td>
                      <td class="py-3 px-3 font-bold text-slate-900">${Utils.escapeHtml(m.name)}</td>
                      <td class="py-3 px-3 text-stone-500">${m.neighborhood}</td>
                      <td class="py-3 px-3 text-center font-mono font-bold">${item.studentCount}</td>
                      <td class="py-3 px-3 text-center font-mono font-bold ${item.totalAbsent > 0 ? 'text-red-600' : 'text-slate-800'}">${item.totalAbsent}</td>
                      <td class="py-3 px-3">
                        <div class="flex items-center gap-2">
                          <div class="w-16 bg-stone-100 rounded-full h-1.5 overflow-hidden">
                            <div class="h-full bg-blue-700 rounded-full" style="width: ${item.avgProgress}%"></div>
                          </div>
                          <span class="font-mono font-bold text-xs text-blue-900">${item.avgProgress}%</span>
                        </div>
                      </td>
                      <td class="py-3 px-3 font-mono font-semibold text-emerald-800">${item.attendanceRate}%</td>
                      <td class="py-3 px-3 text-center">
                        <button class="filter-mahad-students-btn px-2.5 py-1 text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200 cursor-pointer" data-mahad-id="${m.id}" data-mahad-name="${m.name}">
                          عرض الطلاب
                        </button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    // Quick filter button to switch to leaderboard view with that mahad selected
    content.querySelectorAll('.filter-mahad-students-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.selectedMahadFilter = btn.dataset.mahadId;
        this.activeTab = 'leaderboard';
        this.renderActiveSection(true);
      });
    });
  },

  /**
   * 1. Students List & Details Table/Cards with Mahad Filter
   */
  renderStudentsList(content) {
    const allItems = this.cachedAggregates || [];
    const mahaden = this.cachedMahaden || [];

    // Filter items based on selectedMahadFilter
    const items = this.selectedMahadFilter === 'all' 
      ? allItems 
      : allItems.filter(item => item.student.mahadId === this.selectedMahadFilter);

    const currentMahad = mahaden.find(m => m.id === this.selectedMahadFilter);

    content.innerHTML = `
      <div class="space-y-4">
        <!-- Header & Mahad Filter Dropdown -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-stone-200 shadow-2xs">
          <div>
            <h3 class="text-base sm:text-lg font-bold text-slate-900">سجل الطلاب التفصيلي</h3>
            <p class="text-xs text-stone-500">انقر على أي طالب لعرض بطاقة الإنجاز الكاملة وسجل الحضور والغياب.</p>
          </div>
          
          <div class="flex flex-wrap items-center gap-2.5">
            <div class="flex items-center gap-1.5">
              <label for="student-mahad-filter" class="text-xs font-semibold text-stone-600 whitespace-nowrap">المحضن:</label>
              <select id="student-mahad-filter" class="text-xs sm:text-sm font-semibold text-blue-950 bg-stone-50 border border-stone-300 rounded-xl px-3 py-2 focus:ring-2 focus:ring-blue-500/20 focus:outline-hidden cursor-pointer">
                <option value="all" ${this.selectedMahadFilter === 'all' ? 'selected' : ''}>جميع المحاضن (${allItems.length} طالب)</option>
                ${mahaden.map(m => {
                  const count = allItems.filter(it => it.student.mahadId === m.id).length;
                  return `
                    <option value="${m.id}" ${this.selectedMahadFilter === m.id ? 'selected' : ''}>
                      ${m.name} (${count} طلاب)
                    </option>
                  `;
                }).join('')}
              </select>
            </div>

            <button type="button" id="btn-add-new-student" class="px-3.5 py-2 text-xs sm:text-sm font-bold text-white bg-blue-900 hover:bg-blue-950 rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer">
              <svg class="w-4 h-4 text-amber-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/></svg>
              <span>+ إضافة طالب جديد</span>
            </button>
          </div>
        </div>

        ${currentMahad ? `
          <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-blue-50/70 border border-blue-200 text-blue-900 text-xs font-medium">
            <span>تصفية نشطة: طلاب محضن <strong>${currentMahad.name}</strong> (${items.length} طلاب)</span>
            <button id="clear-mahad-filter-btn" class="text-blue-700 hover:text-blue-950 font-bold underline cursor-pointer">عرض جميع المحاضن</button>
          </div>
        ` : ''}

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          ${items.length === 0 ? `
            <div class="col-span-full py-12 text-center bg-stone-50 rounded-2xl border border-stone-200 p-6 space-y-3">
              <div class="w-12 h-12 mx-auto rounded-full bg-blue-100 text-blue-900 flex items-center justify-center font-bold">
                <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"/></svg>
              </div>
              <p class="text-slate-700 font-bold text-sm">لا يوجد طلاب مسجلون حالياً في هذا المحضن.</p>
              <button type="button" class="btn-trigger-add-student px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer">
                + إضافة طالب جديد الآن
              </button>
            </div>
          ` : items.map(item => {
            const st = item.student;
            const s = item.stats;
            const att = item.attendance;

            let statusTag = '';
            if (s.overallPercentage >= 80) {
              statusTag = '<span class="text-[11px] font-medium text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200/60">متميز</span>';
            } else if (s.overallPercentage < 50) {
              statusTag = '<span class="text-[11px] font-medium text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200/60">يحتاج متابعة</span>';
            } else {
              statusTag = '<span class="text-[11px] font-medium text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md">متقدم</span>';
            }

            return `
              <div class="card p-5 rounded-2xl border border-stone-200 bg-white hover:border-blue-400 hover:shadow-xs transition-all flex flex-col justify-between cursor-pointer student-card-trigger" data-student-id="${st.id}">
                <div>
                  <div class="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <h4 class="text-sm sm:text-base font-bold text-slate-900">${Utils.escapeHtml(st.name)}</h4>
                      <div class="flex items-center gap-1.5 mt-0.5">
                        <span class="text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200/70">
                          ${st.mahadName || 'غير محدد'}
                        </span>
                      </div>
                    </div>
                    ${statusTag}
                  </div>

                  <!-- Progress metrics -->
                  <div class="space-y-1.5 mb-3 bg-stone-50 p-3 rounded-xl border border-stone-100">
                    <div class="flex items-center justify-between text-xs">
                      <span class="text-stone-600">النقاط المحققة</span>
                      <span class="font-bold text-slate-900 tabular-nums">${s.totalEarnedPoints} / ${s.totalMaxPoints}</span>
                    </div>
                    <div class="w-full bg-stone-200 rounded-full h-2 overflow-hidden">
                      <div class="h-full rounded-full bg-blue-700 transition-all" style="width: ${s.overallPercentage}%"></div>
                    </div>
                    <div class="flex items-center justify-between text-[11px] text-stone-500 pt-0.5">
                      <span>نسبة الإنجاز:</span>
                      <span class="font-bold text-blue-900 tabular-nums">${s.overallPercentage}%</span>
                    </div>
                  </div>

                  <!-- Attendance summary counts -->
                  <div class="grid grid-cols-3 gap-1.5 text-center text-xs py-2 border-t border-stone-100">
                    <div class="p-1 rounded-lg bg-emerald-50/60">
                      <div class="text-[10px] text-emerald-700">حضور</div>
                      <div class="font-bold text-emerald-800 tabular-nums">${att.presentCount}</div>
                    </div>
                    <div class="p-1 rounded-lg bg-amber-50/60">
                      <div class="text-[10px] text-amber-700">اعتذار</div>
                      <div class="font-bold text-amber-800 tabular-nums">${att.excusedCount}</div>
                    </div>
                    <div class="p-1 rounded-lg bg-red-50/60">
                      <div class="text-[10px] text-red-700">غياب</div>
                      <div class="font-bold text-red-700 tabular-nums">${att.absentCount}</div>
                    </div>
                  </div>
                </div>

                <div class="mt-3 pt-3 border-t border-stone-100 flex items-center justify-between text-xs">
                  <span class="text-stone-400">آخر حضور: ${att.lastAttendanceDate ? Utils.formatShortDate(att.lastAttendanceDate) : '—'}</span>
                  <span class="text-blue-800 font-semibold flex items-center gap-1 hover:underline">
                    <span>التفاصيل</span>
                    <svg class="w-3.5 h-3.5 rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>
                  </span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    // Hook mahad filter dropdown
    const filterSelect = content.querySelector('#student-mahad-filter');
    if (filterSelect) {
      filterSelect.addEventListener('change', (e) => {
        this.selectedMahadFilter = e.target.value;
        this.renderStudentsList(content);
      });
    }

    // Hook Add Student Buttons
    content.querySelector('#btn-add-new-student')?.addEventListener('click', () => {
      this.openAddStudentModal();
    });
    content.querySelectorAll('.btn-trigger-add-student').forEach(btn => {
      btn.addEventListener('click', () => {
        this.openAddStudentModal();
      });
    });

    // Hook clear filter btn
    const clearBtn = content.querySelector('#clear-mahad-filter-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        this.selectedMahadFilter = 'all';
        this.renderStudentsList(content);
      });
    }

    // Attach student card click to open detail modal
    content.querySelectorAll('.student-card-trigger').forEach(card => {
      card.addEventListener('click', () => {
        const studentId = card.dataset.studentId;
        this.openStudentDetailModal(studentId);
      });
    });
  },

  /**
   * 1. General Statistics & Visual Analytics Section
   * - Cumulative past sessions attendance stats (Total present, Total absent, Total excused)
   * - Key Mahaden highlights: Most absent, Most present, Top task completion
   * - Day-of-week attendance graph (Sunday, Tuesday, Thursday) with note on most absent day
   */
  renderStatistics(content) {
    const allRecords = this.cachedAttendanceRecords || Storage.getAttendance() || [];
    const mahadenStats = this.cachedMahadenStats || [];

    // 1. Cumulative Past Sessions Stats (إحصائيات الحضور للقاءات المنصرمة)
    let totalPresent = 0;
    let totalAbsent = 0;
    let totalExcused = 0;
    const uniqueSessionDates = new Set();

    for (const r of allRecords) {
      if (!r) continue;
      if (r.date) uniqueSessionDates.add(r.date);
      if (r.status === 'present') totalPresent++;
      else if (r.status === 'absent') totalAbsent++;
      else if (r.status === 'excused') totalExcused++;
    }

    const totalRecordedSessions = totalPresent + totalAbsent + totalExcused;
    const totalAttOrAbs = totalPresent + totalAbsent;
    const overallAttRate = totalAttOrAbs > 0 ? Math.round((totalPresent / totalAttOrAbs) * 100) : 0;
    const overallAbsRate = totalAttOrAbs > 0 ? Math.round((totalAbsent / totalAttOrAbs) * 100) : 0;
    const overallExcRate = totalRecordedSessions > 0 ? Math.round((totalExcused / totalRecordedSessions) * 100) : 0;
    const totalHeldSessions = uniqueSessionDates.size;

    // 2. Day-of-Week Attendance (الأحد، الثلاثاء، الخميسية)
    const dayStats = {
      sunday: {
        name: 'الأحد',
        subName: 'جلسة الأحد',
        icon: '☀️',
        dates: new Set(),
        present: 0,
        absent: 0,
        excused: 0
      },
      tuesday: {
        name: 'الثلاثاء',
        subName: 'جلسة الثلاثاء',
        icon: '📖',
        dates: new Set(),
        present: 0,
        absent: 0,
        excused: 0
      },
      thursday: {
        name: 'الخميسية',
        subName: 'لقاء الخميس',
        icon: '🕌',
        dates: new Set(),
        present: 0,
        absent: 0,
        excused: 0
      }
    };

    for (const r of allRecords) {
      if (!r || !r.date) continue;
      const [y, m, d] = r.date.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      const day = dt.getDay();

      let target = null;
      if (day === 0) target = dayStats.sunday;
      else if (day === 2) target = dayStats.tuesday;
      else if (day === 4) target = dayStats.thursday;

      if (target) {
        target.dates.add(r.date);
        if (r.status === 'present') target.present++;
        else if (r.status === 'absent') target.absent++;
        else if (r.status === 'excused') target.excused++;
      }
    }

    const daysList = [dayStats.sunday, dayStats.tuesday, dayStats.thursday].map(d => {
      const heldCount = d.dates.size;
      const totalChecks = d.present + d.absent + d.excused;
      const totalPresAbs = d.present + d.absent;
      const attRate = totalPresAbs > 0 ? Math.round((d.present / totalPresAbs) * 100) : 0;
      const absRate = totalPresAbs > 0 ? Math.round((d.absent / totalPresAbs) * 100) : 0;
      const excRate = totalChecks > 0 ? Math.round((d.excused / totalChecks) * 100) : 0;

      return {
        ...d,
        heldCount,
        totalChecks,
        totalPresAbs,
        attRate,
        absRate,
        excRate
      };
    });

    // 3. Finding the Day with highest absence (ملاحظة بسيطة حول اليوم الأكثر غياباً)
    let mostAbsentDay = null;
    let maxAbsCount = 0;
    for (const d of daysList) {
      if (d.absent > maxAbsCount) {
        maxAbsCount = d.absent;
        mostAbsentDay = d;
      } else if (d.absent === maxAbsCount && maxAbsCount > 0 && mostAbsentDay) {
        if (d.absRate > mostAbsentDay.absRate) {
          mostAbsentDay = d;
        }
      }
    }

    let mostAbsentNoteHtml = '';
    if (mostAbsentDay && maxAbsCount > 0) {
      mostAbsentNoteHtml = `
        <div class="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-rose-50 to-amber-50/60 border border-rose-200/90 text-slate-800 flex items-center gap-3 shadow-2xs">
          <div class="w-8 h-8 rounded-xl bg-rose-100 text-rose-700 font-bold flex items-center justify-center shrink-0 shadow-2xs text-base">
            ⚠️
          </div>
          <div class="text-xs">
            <h5 class="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
              <span>اليوم الأكثر غياباً: <strong class="text-rose-700 font-black text-sm">${mostAbsentDay.name}</strong></span>
              <span class="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 font-bold font-mono">
                ${mostAbsentDay.absRate}% نسبة غياب
              </span>
            </h5>
          </div>
        </div>
      `;
    } else {
      mostAbsentNoteHtml = `
        <div class="p-3.5 sm:p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-emerald-950 flex items-center gap-3 shadow-2xs text-xs">
          <span class="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center shrink-0 shadow-2xs text-base">
            ✓
          </div>
          <div>
            <h5 class="font-bold text-slate-900">سجل مثالي لجميع الأيام</h5>
            <p class="text-stone-600 mt-0.5">لا توجد أي حالات غياب مسجلة حتى الآن في أيام الأحد أو الثلاثاء أو الخميسية 🌿</p>
          </div>
        </div>
      `;
    }

    // 4. Mahaden Highlights (المحضن الأكثر غياباً، الأكثر حضوراً، الأكثر إنجازاً)
    let mostAbsentMahad = null;
    let mostPresentMahad = null;
    let topProgressMahad = null;

    if (mahadenStats.length > 0) {
      // Sort by total absent descending
      const sortedByAbs = [...mahadenStats].sort((a, b) => {
        if (b.totalAbsent !== a.totalAbsent) return b.totalAbsent - a.totalAbsent;
        const totA = a.totalPresent + a.totalAbsent;
        const totB = b.totalPresent + b.totalAbsent;
        const rateA = totA > 0 ? (a.totalAbsent / totA) : 0;
        const rateB = totB > 0 ? (b.totalAbsent / totB) : 0;
        return rateB - rateA;
      });
      mostAbsentMahad = sortedByAbs[0];

      // Sort by attendanceRate descending, then by totalPresent
      const sortedByAtt = [...mahadenStats].sort((a, b) => {
        if (b.attendanceRate !== a.attendanceRate) return b.attendanceRate - a.attendanceRate;
        return b.totalPresent - a.totalPresent;
      });
      mostPresentMahad = sortedByAtt[0];

      // Sort by avgProgress descending, then by avgPoints
      const sortedByProg = [...mahadenStats].sort((a, b) => {
        if (b.avgProgress !== a.avgProgress) return b.avgProgress - a.avgProgress;
        return b.avgPoints - a.avgPoints;
      });
      topProgressMahad = sortedByProg[0];
    }

    const mostAbsentTot = mostAbsentMahad ? (mostAbsentMahad.totalPresent + mostAbsentMahad.totalAbsent) : 0;
    const mostAbsentRate = mostAbsentTot > 0 ? Math.round((mostAbsentMahad.totalAbsent / mostAbsentTot) * 100) : 0;

    content.innerHTML = `
      <div class="space-y-6">
        <!-- Section Header -->
        <div class="card p-5 sm:p-6 rounded-2xl border border-stone-200 bg-white space-y-1 shadow-2xs">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 class="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2">
                <span>الإحصائيات والتحليلات العامة</span>
              </h3>
            </div>
          </div>
        </div>

        <!-- 1. Cumulative Past Sessions Stats (إحصائيات الحضور للقاءات المنصرمة) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between pb-1">
            <h4 class="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-blue-900"></span>
              <span>إحصائيات الحضور للقاءات المنصرمة</span>
            </h4>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <!-- 1. عدد إجمالي الحضور -->
            <div class="card p-4 sm:p-5 rounded-2xl border border-emerald-200 bg-gradient-to-br from-white to-emerald-50/40 shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between gap-1 mb-1.5">
                <span class="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-emerald-600"></span>
                  <span>عدد إجمالي الحضور</span>
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300/80 font-mono">
                  ${overallAttRate}%
                </span>
              </div>
              <div class="text-2xl sm:text-3xl font-black tabular-nums text-emerald-900 font-mono tracking-tight mt-1">
                ${totalPresent}
              </div>
            </div>

            <!-- 2. إجمالي الغياب -->
            <div class="card p-4 sm:p-5 rounded-2xl border border-rose-200 bg-gradient-to-br from-white to-rose-50/40 shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between gap-1 mb-1.5">
                <span class="text-xs font-bold text-rose-950 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-rose-600"></span>
                  <span>إجمالي الغياب</span>
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md ${totalAbsent > 0 ? 'bg-rose-100 text-rose-900 border border-rose-300/80' : 'bg-stone-100 text-stone-600'} font-mono">
                  ${overallAbsRate}%
                </span>
              </div>
              <div class="text-2xl sm:text-3xl font-black tabular-nums ${totalAbsent > 0 ? 'text-rose-700' : 'text-slate-800'} font-mono tracking-tight mt-1">
                ${totalAbsent}
              </div>
            </div>

            <!-- 3. إجمالي المعتذرين -->
            <div class="card p-4 sm:p-5 rounded-2xl border border-amber-200 bg-gradient-to-br from-white to-amber-50/40 shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between gap-1 mb-1.5">
                <span class="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-amber-600"></span>
                  <span>إجمالي المعتذرين</span>
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300/80 font-mono">
                  ${overallExcRate}%
                </span>
              </div>
              <div class="text-2xl sm:text-3xl font-black tabular-nums text-amber-900 font-mono tracking-tight mt-1">
                ${totalExcused}
              </div>
            </div>

            <!-- 4. اللقاءات المنعقدة والالتزام العام -->
            <div class="card p-4 sm:p-5 rounded-2xl border border-stone-200 bg-white shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between gap-1 mb-1.5">
                <span class="text-xs font-bold text-stone-700 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-blue-600"></span>
                  <span>إجمالي اللقاءات المنعقدة</span>
                </span>
              </div>
              <div class="text-2xl sm:text-3xl font-black tabular-nums text-slate-900 font-mono tracking-tight mt-1">
                ${totalHeldSessions}
              </div>
            </div>
          </div>
        </div>

        <!-- 2. Visual Graph of Day-of-Week Attendance (رسم بياني لمعدل الحضور يوم الأحد، الثلاثاء، الخميسية) -->
        <div class="card p-5 sm:p-6 rounded-2xl border border-stone-200 bg-white space-y-5 shadow-2xs">
          <!-- Graph Header -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-stone-100">
            <h4 class="text-base font-bold text-slate-900">
              رسم بياني لمعدل الحضور: الأحد · الثلاثاء · الخميسية
            </h4>
            <div class="flex items-center gap-4 text-xs text-stone-600 shrink-0">
              <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-xs bg-emerald-600"></span>حضور</span>
              <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-xs bg-rose-600"></span>غياب</span>
              <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-xs bg-amber-500"></span>اعتذار</span>
            </div>
          </div>

          <!-- Unified Grouped Columns Chart -->
          <div id="stats-day-chart-canvas" class="pt-1">
            ${this.renderDayAttendanceChartCanvas(daysList)}
          </div>

          <!-- Collapsible Detailed Day Statistics Dropdown -->
          <div class="pt-3 border-t border-stone-200/70">
            <button type="button" id="btn-toggle-day-stats-table" aria-expanded="${this.statsDayTableOpen ? 'true' : 'false'}" aria-controls="day-stats-table-panel" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-stone-50 hover:bg-stone-100/90 border border-stone-200/80 flex items-center justify-between gap-3 text-xs font-bold text-slate-800 transition-colors cursor-pointer">
              <span class="flex items-center gap-2">
                <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>
                <span>الإحصائيات المفصّلة للأيام</span>
              </span>
              <svg id="day-stats-table-chevron" class="w-4 h-4 text-stone-500 transition-transform duration-200 ${this.statsDayTableOpen ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
              </svg>
            </button>

            <div id="day-stats-table-panel" class="${this.statsDayTableOpen ? '' : 'hidden'} pt-3 overflow-x-auto">
              <table class="w-full text-right text-xs border-collapse">
                <thead>
                  <tr class="text-stone-500 border-b border-stone-200/70">
                    <th class="py-2 pl-3 font-semibold">اليوم</th>
                    <th class="py-2 px-3 font-semibold text-center">اللقاءات</th>
                    <th class="py-2 px-3 font-semibold text-center text-emerald-800">حضور</th>
                    <th class="py-2 px-3 font-semibold text-center text-rose-800">غياب</th>
                    <th class="py-2 px-3 font-semibold text-center text-amber-800">معتذر</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-stone-100">
                  ${daysList.map(d => `
                    <tr class="hover:bg-stone-50/80 transition-colors">
                      <td class="py-2.5 pl-3 font-bold text-slate-900 whitespace-nowrap">
                        <span>${d.name}</span>
                      </td>
                      <td class="py-2.5 px-3 text-center font-mono tabular-nums text-stone-700">${d.heldCount}</td>
                      <td class="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-emerald-700">${d.present}</td>
                      <td class="py-2.5 px-3 text-center font-mono tabular-nums font-bold ${d.absent > 0 ? 'text-rose-700' : 'text-stone-400'}">${d.absent}</td>
                      <td class="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-amber-700">${d.excused}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <!-- Highlight Note regarding Most Absent Day (ملاحظة بسيطة حول اليوم الأكثر غيابًا) -->
          <div class="pt-1">
            ${mostAbsentNoteHtml}
          </div>
        </div>

        <!-- 3. Key Mahaden Highlights (المحضن الأكثر غيابًا، الأكثر حضورًا، الأكثر إنجازًا) -->
        <div class="space-y-3">
          <div class="flex items-center justify-between pb-1">
            <h4 class="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full bg-amber-600"></span>
              <span>المحاضن المتميزة والأكثر حاجة للمتابعة</span>
            </h4>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <!-- 1. المحضن الأكثر غياباً -->
            <div class="card p-5 rounded-2xl border border-rose-200 bg-gradient-to-br from-white to-rose-50/40 space-y-3 shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold text-rose-950 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-rose-600"></span>
                  <span>المحضن الأكثر غياباً:</span>
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-900 border border-rose-300">
                  متابعة وتنبيه
                </span>
              </div>

              ${mostAbsentMahad ? `
                <div class="space-y-2">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-slate-900">${Utils.escapeHtml(mostAbsentMahad.mahad.name || '')}</span>
                  </div>
                  <div class="flex items-baseline gap-2">
                    <div class="text-2xl sm:text-3xl font-black font-mono text-rose-700 tabular-nums">
                      ${mostAbsentMahad.totalAbsent}
                    </div>
                    <span class="text-xs font-bold text-rose-900">حالة غياب مسجلة</span>
                  </div>
                  <div class="text-xs text-stone-600 pt-2 border-t border-rose-100/80 space-y-1">
                    <div class="flex justify-between">
                      <span>نسبة الغياب بالمحضن:</span>
                      <strong class="font-mono text-rose-700">${mostAbsentRate}%</strong>
                    </div>
                    <div class="flex justify-between">
                      <span>الطلاب المقيدون:</span>
                      <strong class="font-mono text-slate-800">${mostAbsentMahad.studentCount} طلاب</strong>
                    </div>
                  </div>
                </div>
              ` : `
                <div class="text-xs text-stone-400 py-4 text-center">لا توجد بيانات متاحة</div>
              `}
            </div>

            <!-- 2. المحضن الأكثر حضوراً -->
            <div class="card p-5 rounded-2xl border border-emerald-200 bg-gradient-to-br from-white to-emerald-50/40 space-y-3 shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-emerald-600"></span>
                  <span>المحضن الأكثر حضوراً:</span>
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300">
                  الأعلى التزاماً 🏆
                </span>
              </div>

              ${mostPresentMahad ? `
                <div class="space-y-2">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-slate-900">${Utils.escapeHtml(mostPresentMahad.mahad.name || '')}</span>
                  </div>
                  <div class="flex items-baseline gap-2">
                    <div class="text-2xl sm:text-3xl font-black font-mono text-emerald-800 tabular-nums">
                      ${mostPresentMahad.attendanceRate}%
                    </div>
                    <span class="text-xs font-bold text-emerald-900">نسبة الحضور</span>
                  </div>
                  <div class="text-xs text-stone-600 pt-2 border-t border-emerald-100/80 space-y-1">
                    <div class="flex justify-between">
                      <span>إجمالي الحضور الفعلي:</span>
                      <strong class="font-mono text-emerald-800">${mostPresentMahad.totalPresent} يوم حضور</strong>
                    </div>
                    <div class="flex justify-between">
                      <span>الطلاب المقيدون:</span>
                      <strong class="font-mono text-slate-800">${mostPresentMahad.studentCount} طلاب</strong>
                    </div>
                  </div>
                </div>
              ` : `
                <div class="text-xs text-stone-400 py-4 text-center">لا توجد بيانات متاحة</div>
              `}
            </div>

            <!-- 3. المحضن الأكثر إنجازاً للتكاليف -->
            <div class="card p-5 rounded-2xl border border-blue-200 bg-gradient-to-br from-white to-blue-50/40 space-y-3 shadow-2xs hover:shadow-xs transition-shadow">
              <div class="flex items-center justify-between">
                <span class="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-blue-600"></span>
                  <span>المحضن الأكثر إنجازاً للتكاليف:</span>
                </span>
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-900 border border-blue-300">
                  المتصدر في المهام 🌟
                </span>
              </div>

              ${topProgressMahad ? `
                <div class="space-y-2">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-bold text-slate-900">${Utils.escapeHtml(topProgressMahad.mahad.name || '')}</span>
                  </div>
                  <div class="flex items-baseline gap-2">
                    <div class="text-2xl sm:text-3xl font-black font-mono text-blue-950 tabular-nums">
                      ${topProgressMahad.avgProgress}%
                    </div>
                    <span class="text-xs font-bold text-blue-900">متوسط الإنجاز</span>
                  </div>
                </div>
              ` : `
                <div class="text-xs text-stone-400 py-4 text-center">لا توجد بيانات متاحة</div>
              `}
            </div>
          </div>
        </div>
      </div>
    `;

    const toggleDayStatsBtn = content.querySelector('#btn-toggle-day-stats-table');
    const dayStatsPanel = content.querySelector('#day-stats-table-panel');
    const dayStatsChevron = content.querySelector('#day-stats-table-chevron');
    if (toggleDayStatsBtn && dayStatsPanel) {
      toggleDayStatsBtn.addEventListener('click', () => {
        this.statsDayTableOpen = !this.statsDayTableOpen;
        toggleDayStatsBtn.setAttribute('aria-expanded', this.statsDayTableOpen ? 'true' : 'false');
        dayStatsPanel.classList.toggle('hidden', !this.statsDayTableOpen);
        if (dayStatsChevron) {
          dayStatsChevron.classList.toggle('rotate-180', this.statsDayTableOpen);
        }
      });
    }
  },

  /**
   * Render unified day-of-week attendance column chart
   */
  renderDayAttendanceChartCanvas(daysList) {
    const yTicks = [100, 75, 50, 25, 0];
    return `
      <div class="w-full pt-6 pb-1">
        <div class="flex items-start gap-3">
          <!-- Y-Axis Scale aligned strictly to 0%-100% plot height -->
          <div class="relative h-48 w-9 shrink-0 text-[11px] font-mono tabular-nums text-stone-400 select-none">
            ${yTicks.map(t => `
              <span class="absolute left-0 leading-none" style="bottom: ${t}%; transform: translateY(50%);">${t}%</span>
            `).join('')}
          </div>

          <!-- Plot Canvas -->
          <div class="flex-1 flex flex-col">
            <div class="relative h-48 border-b border-stone-300 flex items-end justify-around gap-2 sm:gap-6 px-2 sm:px-6">
              <!-- Horizontal Dashed Gridlines at 25%, 50%, 75%, 100% -->
              ${[100, 75, 50, 25].map(t => `
                <div class="absolute inset-x-0 border-t border-dashed border-stone-200/80 pointer-events-none" style="bottom: ${t}%;"></div>
              `).join('')}

              <!-- 3 Day Column Groups -->
              ${daysList.map(d => {
                const hasData = d.heldCount > 0;
                const attH = hasData ? Math.max(d.attRate, 2) : 2;
                const absH = hasData ? Math.max(d.absRate, d.absent > 0 ? 2 : 1) : 1;
                const excH = hasData ? Math.max(d.excRate, d.excused > 0 ? 2 : 1) : 1;

                return `
                  <div class="relative z-10 flex-1 max-w-[190px] h-full flex items-end justify-center gap-2 sm:gap-3 group">
                    <!-- Present Column -->
                    <div class="relative h-full w-6 sm:w-8">
                      <span class="absolute inset-x-0 text-center text-[10px] sm:text-[11px] font-mono tabular-nums font-bold text-emerald-800 leading-none whitespace-nowrap" style="bottom: calc(${attH}% + 5px);">
                        ${hasData ? `${d.attRate}%` : '—'}
                      </span>
                      <div class="absolute bottom-0 inset-x-0 rounded-t-md bg-emerald-600 group-hover:bg-emerald-700 transition-all duration-500 shadow-2xs" style="height: ${attH}%" title="حضور ${d.name}: ${d.attRate}% (${d.present})"></div>
                    </div>

                    <!-- Absent Column -->
                    <div class="relative h-full w-6 sm:w-8">
                      <span class="absolute inset-x-0 text-center text-[10px] sm:text-[11px] font-mono tabular-nums font-bold ${d.absent > 0 ? 'text-rose-700' : 'text-stone-400'} leading-none whitespace-nowrap" style="bottom: calc(${absH}% + 5px);">
                        ${hasData ? `${d.absRate}%` : '—'}
                      </span>
                      <div class="absolute bottom-0 inset-x-0 rounded-t-md ${d.absent > 0 ? 'bg-rose-600 group-hover:bg-rose-700' : 'bg-stone-200'} transition-all duration-500 shadow-2xs" style="height: ${absH}%" title="غياب ${d.name}: ${d.absRate}% (${d.absent})"></div>
                    </div>

                    <!-- Excused Column -->
                    <div class="relative h-full w-6 sm:w-8">
                      <span class="absolute inset-x-0 text-center text-[10px] sm:text-[11px] font-mono tabular-nums font-bold ${d.excused > 0 ? 'text-amber-700' : 'text-stone-400'} leading-none whitespace-nowrap" style="bottom: calc(${excH}% + 5px);">
                        ${hasData ? `${d.excRate}%` : '—'}
                      </span>
                      <div class="absolute bottom-0 inset-x-0 rounded-t-md ${d.excused > 0 ? 'bg-amber-500 group-hover:bg-amber-600' : 'bg-stone-200'} transition-all duration-500 shadow-2xs" style="height: ${excH}%" title="اعتذار ${d.name}: ${d.excRate}% (${d.excused})"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <!-- X-Axis Labels -->
            <div class="flex items-start justify-around gap-2 sm:gap-6 px-2 sm:px-6 pt-3">
              ${daysList.map(d => `
                <div class="flex-1 max-w-[190px] text-center">
                  <div class="text-xs sm:text-sm font-bold text-slate-900">${d.name}</div>
                  <div class="text-[11px] text-stone-500">${d.heldCount} لقاءات</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  },

  /**
   * 2. Leaderboard Section (الترتيب العام المعتمد)
   */
  renderLeaderboard(content) {
    const allItems = [...(this.cachedAggregates || [])];
    const mahaden = this.cachedMahaden || [];

    // Verify selectedMahadFilter is valid
    if (this.selectedMahadFilter && this.selectedMahadFilter !== 'all') {
      const exists = mahaden.some(m => m.id === this.selectedMahadFilter);
      if (!exists) {
        this.selectedMahadFilter = 'all';
      }
    }

    // 1. Filter by selected Mahad if any
    let items = (this.selectedMahadFilter && this.selectedMahadFilter !== 'all')
      ? allItems.filter(item => item?.student?.mahadId === this.selectedMahadFilter)
      : allItems;

    // 2. Filter by Search Query if any
    const query = (this.leaderboardSearchQuery || '').trim().toLowerCase();
    if (query) {
      items = items.filter(item => {
        const name = String(item?.student?.name || '').toLowerCase();
        const mahadName = String(item?.student?.mahadName || '').toLowerCase();
        return name.includes(query) || mahadName.includes(query);
      });
    }

    // 3. Ranked permanently by total earned points out of 100 descending, with stable fallback
    items.sort((a, b) => {
      const ptsA = Number(a?.stats?.totalEarnedPoints) || 0;
      const ptsB = Number(b?.stats?.totalEarnedPoints) || 0;
      if (ptsB !== ptsA) {
        return ptsB - ptsA;
      }
      const pctA = Number(a?.stats?.overallPercentage) || 0;
      const pctB = Number(b?.stats?.overallPercentage) || 0;
      if (pctB !== pctA) {
        return pctB - pctA;
      }
      return String(a?.student?.name || '').localeCompare(String(b?.student?.name || ''), 'ar');
    });

    const isFiltered =
      (this.selectedMahadFilter && this.selectedMahadFilter !== 'all') ||
      Boolean(this.leaderboardSearchQuery);

    content.innerHTML = `
      <div class="card p-5 sm:p-6 rounded-2xl border border-stone-200 bg-white space-y-4 shadow-2xs">
        <!-- Unified Single-Row Header Toolbar -->
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-stone-100">
          <!-- Right Side: Title + Tooltip + Search Input + Mahad Filter -->
          <div class="flex flex-wrap items-center gap-3">
            <div class="flex items-center gap-2">
              <h3 class="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-1.5 whitespace-nowrap">
                <span>الترتيب العام</span>
                <span class="text-xs font-normal text-stone-500 tabular-nums">(${items.length} طالب)</span>
              </h3>

              <!-- Info Tooltip (i) -->
              <div class="relative group cursor-help inline-flex items-center shrink-0">
                <span class="w-4.5 h-4.5 rounded-full bg-stone-100 text-stone-500 hover:text-blue-900 text-[11px] font-bold inline-flex items-center justify-center border border-stone-200 transition-colors">ℹ</span>
                <div class="absolute top-full right-0 mt-1.5 hidden group-hover:block w-64 p-2.5 bg-slate-900 text-white text-[11px] font-normal rounded-xl shadow-xl z-30 leading-relaxed pointer-events-none">
                  يُحتسب الترتيب بناءً على مجموع نقاط التكاليف المحققة من 100 مع إحصائيات الحضور والغياب والاعتذار.
                </div>
              </div>
            </div>

            <!-- Instant Search Input by Name -->
            <div class="relative w-44 sm:w-56">
              <input id="leaderboard-search-input" type="text" placeholder="بحث بالاسم..." value="${Utils.escapeHtml(this.leaderboardSearchQuery || '')}" class="w-full pl-3 pr-8 py-1.5 text-base sm:text-xs bg-stone-50 border border-stone-200 rounded-xl focus:bg-white focus:outline-none focus:border-blue-700 transition-colors placeholder:text-stone-400">
              <svg class="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
            </div>

            <!-- Mahad Filter Selector -->
            <div class="flex items-center gap-1.5 bg-stone-50 border border-stone-200 rounded-xl px-2.5 py-1.5 shadow-2xs">
              <label for="leaderboard-mahad-filter" class="text-xs font-semibold text-stone-600 shrink-0">المحضن:</label>
              <select id="leaderboard-mahad-filter" class="bg-transparent text-xs font-bold text-slate-800 focus:outline-hidden cursor-pointer">
                <option value="all" ${this.selectedMahadFilter === 'all' ? 'selected' : ''}>كافة المحاضن (الكل)</option>
                ${mahaden.map(m => `
                  <option value="${m.id}" ${this.selectedMahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>
                `).join('')}
              </select>
            </div>

            ${isFiltered ? `
              <button id="btn-leaderboard-clear-filter" type="button" class="text-xs text-blue-700 hover:text-blue-950 font-bold underline cursor-pointer px-1">
                إلغاء التصفية
              </button>
            ` : ''}
          </div>
          
          <!-- Left Side: Action Buttons (Export Excel & Export PDF) -->
          <div class="flex items-center gap-2 self-start lg:self-auto shrink-0">
            <!-- Export Excel Button -->
            <button id="btn-leaderboard-export-excel" type="button" class="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-950 font-bold text-xs flex items-center gap-1.5 transition-all border border-emerald-300 hover:border-emerald-400 shadow-2xs cursor-pointer active:scale-95" title="تصدير بيانات الطلاب والتكاليف والحضور إلى ملف إكسل (Excel)">
              <svg class="w-3.5 h-3.5 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              <span>تصدير إكسل</span>
            </button>

            <!-- Export PDF Button -->
            <button id="btn-leaderboard-export-pdf" type="button" class="px-3 py-1.5 rounded-xl bg-white hover:bg-stone-50 text-blue-950 font-bold text-xs flex items-center gap-1.5 transition-all border border-stone-200/90 hover:border-blue-300 shadow-2xs cursor-pointer active:scale-95" title="تصدير كشف الترتيب العام المعتمد بصيغة PDF رسمية معتمدة">
              <svg class="w-3.5 h-3.5 text-red-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"/></svg>
              <span>تصدير PDF</span>
            </button>
          </div>
        </div>

        <!-- Mobile Student Cards Layout (Max-width 767px) -->
        <div class="leaderboard-mobile-view space-y-2.5">
          ${items.length === 0 ? `
            <div class="py-10 px-4 text-center bg-stone-50 rounded-2xl border border-stone-200 space-y-2.5">
              <div class="text-stone-500 text-sm font-semibold">
                ${this.leaderboardSearchQuery ? `لا توجد نتائج تطابق البحث «${Utils.escapeHtml(this.leaderboardSearchQuery)}»` : 'لا يوجد طلاب مسجلون في هذا المحضن حتى الآن.'}
              </div>
              ${isFiltered ? `
                <button type="button" class="btn-clear-filter-inline px-3.5 py-1.5 bg-blue-900 text-white text-xs font-bold rounded-xl shadow-2xs cursor-pointer">
                  عرض كافة الطلاب
                </button>
              ` : ''}
            </div>
          ` : items.map((item, index) => {
            const st = item.student || {};
            const s = item.stats || { totalEarnedPoints: 0, overallPercentage: 0 };
            const att = item.attendance || { presentCount: 0, absentCount: 0, excusedCount: 0 };

            // Only show medals when students actually have points earned
            let rankBadge = `${index + 1}`;
            if (s.totalEarnedPoints > 0) {
              if (index === 0) rankBadge = '🥇';
              else if (index === 1) rankBadge = '🥈';
              else if (index === 2) rankBadge = '🥉';
            }

            const isStudentRegistered = Boolean(item.isRegistered || (s.assignmentDetails?.length || 0) > 0);
            const maxPts = s.totalMaxPoints > 0 ? s.totalMaxPoints : 100;
            const pointsText = (s.totalEarnedPoints > 0 || isStudentRegistered) ? `${s.totalEarnedPoints} / ${maxPts}` : '—';
            const progressText = (s.overallPercentage > 0 || isStudentRegistered) ? `${s.overallPercentage}%` : '—';

            const presText = att.presentCount > 0 ? att.presentCount : '—';
            const absText = att.absentCount > 0 ? att.absentCount : '—';
            const excText = att.excusedCount > 0 ? att.excusedCount : '—';

            return `
              <div class="student-modal-btn p-3.5 rounded-2xl bg-white border border-stone-200 shadow-2xs hover:border-blue-300 active:bg-blue-50/50 transition-all cursor-pointer space-y-2 select-none min-h-[64px]" data-student-id="${st.id}">
                <!-- Line 1: Rank, Full Name & Mahad Badge -->
                <div class="flex items-start justify-between gap-2.5">
                  <div class="flex items-start gap-2.5 min-w-0 flex-1">
                    <span class="w-6 h-6 rounded-full bg-stone-100 text-stone-700 text-xs font-bold inline-flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                      ${rankBadge}
                    </span>
                    <div class="space-y-1 min-w-0 flex-1">
                      <h4 class="text-sm font-black text-slate-900 leading-snug break-normal whitespace-normal">
                        ${Utils.escapeHtml(st.name || 'طالب')}
                      </h4>
                      <div class="flex items-center gap-1.5 flex-wrap">
                        ${this.getMahadBadgeHtml(st.mahadId, st.mahadName)}
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Line 2: The Two Key Metrics (Points & Progress) -->
                <div class="flex items-center justify-between text-xs pt-1.5 border-t border-stone-100">
                  <div class="flex items-center gap-1.5">
                    <span class="text-stone-500 text-[11px]">النقاط:</span>
                    <strong class="${s.totalEarnedPoints > 0 ? 'text-blue-950 font-black' : (isStudentRegistered ? 'text-stone-600 font-bold' : 'text-stone-300 font-normal')} tabular-nums text-xs">${pointsText}</strong>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <span class="text-stone-500 text-[11px]">الإنجاز:</span>
                    ${(s.overallPercentage > 0 || isStudentRegistered) ? `
                      <div class="flex items-center gap-1.5">
                        <div class="w-10 bg-stone-100 rounded-full h-1.5 overflow-hidden">
                          <div class="h-full bg-blue-700 rounded-full" style="width: ${s.overallPercentage}%"></div>
                        </div>
                        <strong class="${s.overallPercentage > 0 ? 'text-blue-950 font-black' : 'text-stone-600 font-bold'} tabular-nums text-xs">${progressText}</strong>
                      </div>
                    ` : `<strong class="text-stone-300 font-normal text-xs">—</strong>`}
                  </div>
                </div>

                <!-- Line 3: Compact Combined Attendance in Single Line with Chevron -->
                <div class="flex items-center justify-between text-[11px] text-stone-600 pt-1.5 border-t border-stone-50">
                  <div class="flex items-center gap-1 tabular-nums">
                    <span>حضور <strong class="${att.presentCount > 0 ? 'text-emerald-700 font-bold' : 'text-stone-400 font-normal'}">${presText}</strong></span>
                    <span class="text-stone-300">·</span>
                    <span>غياب <strong class="${att.absentCount > 0 ? 'text-red-600 font-bold' : 'text-stone-400 font-normal'}">${absText}</strong></span>
                    <span class="text-stone-300">·</span>
                    <span>معتذر <strong class="${att.excusedCount > 0 ? 'text-amber-700 font-bold' : 'text-stone-400 font-normal'}">${excText}</strong></span>
                  </div>

                  <div class="flex items-center">
                    <svg class="w-3.5 h-3.5 text-stone-400 rotate-180 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/></svg>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <!-- Desktop Table Layout (Min-width 768px) -->
        <div class="leaderboard-desktop-view overflow-x-auto">
          <table class="w-full text-right text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-stone-200 text-stone-600 font-bold bg-stone-50/80">
                <th class="py-3 px-3 rounded-r-xl">#</th>
                <th class="py-3 px-3.5 min-w-[170px]">اسم الطالب</th>
                <th class="py-3 px-3">المحضن</th>
                <th class="py-3 px-3">النقاط</th>
                <th class="py-3 px-3">نسبة الإنجاز</th>
                <th class="py-3 px-3 text-center">سجل الحضور</th>
                <th class="py-3 px-3 rounded-l-xl text-center">الإجراء</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-stone-100">
              ${items.length === 0 ? `
                <tr>
                  <td colspan="7" class="py-10 text-center bg-stone-50 rounded-xl space-y-2">
                    <div class="text-stone-500 text-sm font-semibold">
                      ${this.leaderboardSearchQuery ? `لا توجد نتائج تطابق البحث «${Utils.escapeHtml(this.leaderboardSearchQuery)}»` : 'لا يوجد طلاب مسجلون في هذا المحضن حتى الآن.'}
                    </div>
                    ${isFiltered ? `
                      <button type="button" class="btn-clear-filter-inline px-3.5 py-1.5 bg-blue-900 text-white text-xs font-bold rounded-xl shadow-2xs cursor-pointer mt-2">
                        عرض كافة الطلاب
                      </button>
                    ` : ''}
                  </td>
                </tr>
              ` : items.map((item, index) => {
                const st = item.student || {};
                const s = item.stats || { totalEarnedPoints: 0, overallPercentage: 0 };
                const att = item.attendance || { presentCount: 0, absentCount: 0, excusedCount: 0 };

                let rankBadge = `<span class="font-bold text-stone-600">${index + 1}</span>`;
                if (s.totalEarnedPoints > 0) {
                  if (index === 0) rankBadge = `<span class="text-lg inline-flex items-center justify-center select-none" title="المركز الأول">🥇</span>`;
                  else if (index === 1) rankBadge = `<span class="text-lg inline-flex items-center justify-center select-none" title="المركز الثاني">🥈</span>`;
                  else if (index === 2) rankBadge = `<span class="text-lg inline-flex items-center justify-center select-none" title="المركز الثالث">🥉</span>`;
                }

                const isStudentRegisteredDesktop = Boolean(item.isRegistered || (s.assignmentDetails?.length || 0) > 0);
                // Zero suppression for unregistered students only
                const maxPtsDesktop = s.totalMaxPoints > 0 ? s.totalMaxPoints : 100;
                const pointsDisplay = (s.totalEarnedPoints > 0 || isStudentRegisteredDesktop)
                  ? `<span class="font-bold ${s.totalEarnedPoints > 0 ? 'text-blue-950' : 'text-stone-600'} tabular-nums">${s.totalEarnedPoints}</span> <span class="text-[10px] text-stone-400 font-normal">/${maxPtsDesktop}</span>`
                  : `<span class="text-stone-300 font-normal select-none">—</span>`;

                // Progress display for registered students (shows 0% cleanly instead of —)
                const progressDisplay = (s.overallPercentage > 0 || isStudentRegisteredDesktop)
                  ? `<div class="flex items-center gap-2">
                      <div class="w-14 bg-stone-100 rounded-full h-1.5 overflow-hidden">
                        <div class="h-full bg-blue-700 rounded-full" style="width: ${s.overallPercentage}%"></div>
                      </div>
                      <span class="tabular-nums text-xs ${s.overallPercentage > 0 ? 'text-blue-950 font-bold' : 'text-stone-600 font-semibold'}">${s.overallPercentage}%</span>
                    </div>`
                  : `<span class="text-stone-300 font-normal select-none">—</span>`;

                // Compact Combined Attendance (حاضر · غائب · معتذر) with zero suppression
                const hasAnyAttendance = att.presentCount > 0 || att.absentCount > 0 || att.excusedCount > 0;
                const attendanceDisplay = !hasAnyAttendance
                  ? `<span class="text-stone-300 font-normal select-none">—</span>`
                  : `<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-stone-50 border border-stone-200/80 text-xs tabular-nums" title="حاضر: ${att.presentCount} · غائب: ${att.absentCount} · معتذر: ${att.excusedCount}">
                      <span class="${att.presentCount > 0 ? 'font-bold text-emerald-800' : 'text-stone-300'}" title="حاضر">${att.presentCount > 0 ? `${att.presentCount} <span class="text-[10px] font-normal text-emerald-600">ح</span>` : '—'}</span>
                      <span class="text-stone-300">·</span>
                      <span class="${att.absentCount > 0 ? 'font-bold text-red-700' : 'text-stone-300'}" title="غائب">${att.absentCount > 0 ? `${att.absentCount} <span class="text-[10px] font-normal text-red-500">غ</span>` : '—'}</span>
                      <span class="text-stone-300">·</span>
                      <span class="${att.excusedCount > 0 ? 'font-bold text-amber-800' : 'text-stone-300'}" title="معتذر">${att.excusedCount > 0 ? `${att.excusedCount} <span class="text-[10px] font-normal text-amber-600">م</span>` : '—'}</span>
                    </div>`;

                return `
                  <tr class="hover:bg-stone-50/70 transition-colors">
                    <td class="py-3 px-3">${rankBadge}</td>
                    <td class="py-3 px-3.5 font-bold text-slate-900 whitespace-nowrap" title="${Utils.escapeHtml(st.name || 'طالب')}">
                      <span>${Utils.escapeHtml(st.name || 'طالب')}</span>
                    </td>
                    <td class="py-3 px-3 whitespace-nowrap">
                      ${this.getMahadBadgeHtml(st.mahadId, st.mahadName)}
                    </td>
                    <td class="py-3 px-3 whitespace-nowrap">
                      ${pointsDisplay}
                    </td>
                    <td class="py-3 px-3 whitespace-nowrap">
                      ${progressDisplay}
                    </td>
                    <!-- Combined Attendance Column (حاضر · غائب · معتذر) -->
                    <td class="py-3 px-3 text-center whitespace-nowrap">
                      ${attendanceDisplay}
                    </td>
                    <!-- Action -->
                    <td class="py-3 px-3 text-center whitespace-nowrap">
                      <button class="p-1.5 px-2.5 text-xs font-semibold text-blue-950 bg-blue-50/80 hover:bg-blue-100 rounded-lg transition-colors border border-blue-200 student-modal-btn cursor-pointer inline-flex items-center gap-1 shadow-2xs" data-student-id="${st.id}" title="عرض ملف وتفاصيل الطالب">
                        <svg class="w-3.5 h-3.5 text-blue-800" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                        <span class="text-[11px] font-bold">الملف</span>
                      </button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    // Hook search input with debounce / immediate filter
    const searchInput = content.querySelector('#leaderboard-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.leaderboardSearchQuery = e.target.value;
        this.renderLeaderboard(content);
        // keep focus in input and cursor at end
        const freshInput = content.querySelector('#leaderboard-search-input');
        if (freshInput) {
          freshInput.focus();
          freshInput.setSelectionRange(freshInput.value.length, freshInput.value.length);
        }
      });
    }

    // Hook mahad filter dropdown
    const filterSelect = content.querySelector('#leaderboard-mahad-filter');
    if (filterSelect) {
      filterSelect.addEventListener('change', (e) => {
        this.selectedMahadFilter = e.target.value;
        this.renderLeaderboard(content);
      });
    }

    // Hook clear filter buttons
    const clearFilterAction = () => {
      this.selectedMahadFilter = 'all';
      this.leaderboardSearchQuery = '';
      this.renderLeaderboard(content);
    };

    content.querySelector('#btn-leaderboard-clear-filter')?.addEventListener('click', clearFilterAction);
    content.querySelectorAll('.btn-clear-filter-inline').forEach(btn => {
      btn.addEventListener('click', clearFilterAction);
    });

    // Hook Export Excel button -> Export comprehensive multi-sheet Excel file (.xlsx)
    content.querySelector('#btn-leaderboard-export-excel')?.addEventListener('click', () => {
      this.exportLeaderboardToExcel(items);
    });

    // Hook Export PDF button -> Open choice modal (Attendance or Assignments)
    content.querySelector('#btn-leaderboard-export-pdf')?.addEventListener('click', () => {
      this.openExportChoiceModal(items);
    });

    // Hook student detail modal
    content.querySelectorAll('.student-modal-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.openStudentDetailModal(btn.dataset.studentId);
      });
    });
  },

  /**
   * Export comprehensive multi-sheet Excel file (.xlsx) for Leaderboard, Assignments, and Attendance
   */
  exportLeaderboardToExcel(items) {
    if (!items || items.length === 0) {
      Utils.showToast('لا توجد بيانات طلاب متاحة للتصدير حالياً', 'warning');
      return;
    }

    try {
      Utils.showToast('جاري إعداد وتصدير ملف الإكسل...', 'info');

      const wb = XLSX.utils.book_new();
      const today = new Date();
      const dateFormatted = today.toLocaleDateString('ar-SA', {
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });
      const fileDateStr = today.toISOString().slice(0, 10);

      let filterLabel = 'كافة المحاضن (الكل)';
      if (this.selectedMahadFilter && this.selectedMahadFilter !== 'all') {
        const m = (this.cachedMahaden || []).find(x => x.id === this.selectedMahadFilter);
        if (m) filterLabel = `محضن: ${m.name}`;
      }

      // ====================================================
      // Sheet 1: كشف الترتيب العام المعتمد (النتائج الشاملة)
      // ====================================================
      const sheet1Data = [
        ['مشروع مرحلة التأهيل - الدفعة 48'],
        ['كشف الترتيب العام المعتمد والنتائج الشاملة للطلاب'],
        [`تاريخ التقرير: ${dateFormatted}`, `نطاق العرض: ${filterLabel}`, `إجمالي الطلاب: ${items.length} طالب`],
        [], // Empty separator row
        [
          'الترتيب',
          'اسم الطالب',
          'المحضن',
          'مجموع النقاط (من 100)',
          'نسبة الإنجاز',
          'وضع التكاليف',
          'أيام الحضور',
          'أيام الغياب',
          'الاعتذارات',
          'نسبة الحضور والالتزام',
          'حالة الانتظام'
        ]
      ];

      items.forEach((item, idx) => {
        const st = item.student || {};
        const s = item.stats || {};
        const att = item.attendance || {};

        const totalSessions = (att.presentCount || 0) + (att.absentCount || 0);
        const attRate = totalSessions > 0 ? `${Math.round((att.presentCount / totalSessions) * 100)}%` : (att.presentCount > 0 ? '100%' : '—');

        let attStatus = 'بانتظار الرصد';
        if (att.presentCount > 0 || att.absentCount > 0) {
          if (att.absentCount === 0 && att.presentCount > 0) attStatus = 'ملتزم تام (100%)';
          else if (att.absentCount === 1) attStatus = 'منتظم';
          else if (att.absentCount === 2) attStatus = 'يحتاج متابعة';
          else attStatus = 'غياب متكرر / حرج';
        }

        const asgDetails = s.assignmentDetails || [];
        const allDone = asgDetails.length > 0 && asgDetails.every(d => d.stats.isCompleted);
        const noneDone = asgDetails.length > 0 && asgDetails.every(d => d.stats.completedCount === 0 && d.stats.earnedPoints === 0);
        let taskStatus = 'إنجاز جزئي';
        if (allDone) taskStatus = 'أتمها كاملة';
        else if (noneDone) taskStatus = 'لم ينجز شيئاً';

        sheet1Data.push([
          idx + 1,
          st.name || '',
          st.mahadName || '—',
          s.totalEarnedPoints || 0,
          `${s.overallPercentage || 0}%`,
          taskStatus,
          att.presentCount || 0,
          att.absentCount || 0,
          att.excusedCount || 0,
          attRate,
          attStatus
        ]);
      });

      const ws1 = XLSX.utils.aoa_to_sheet(sheet1Data);
      ws1['!views'] = [{ rightToLeft: true }];
      ws1['!cols'] = [
        { wch: 8 },  // الترتيب
        { wch: 28 }, // اسم الطالب
        { wch: 18 }, // المحضن
        { wch: 22 }, // مجموع النقاط
        { wch: 14 }, // نسبة الإنجاز
        { wch: 20 }, // وضع التكاليف
        { wch: 12 }, // أيام الحضور
        { wch: 12 }, // أيام الغياب
        { wch: 12 }, // الاعتذارات
        { wch: 20 }, // نسبة الحضور
        { wch: 20 }  // حالة الانتظام
      ];
      XLSX.utils.book_append_sheet(wb, ws1, 'الترتيب العام');

      // ====================================================
      // Sheet 2: كشف إنجاز التكاليف بالتفصيل (Assignments)
      // ====================================================
      const assignments = this.cachedAssignments || [];
      const asgHeaders = [
        'الترتيب',
        'اسم الطالب',
        'المحضن',
        'مجموع النقاط (من 100)',
        'نسبة الإنجاز العامة'
      ];
      assignments.forEach(asg => {
        asgHeaders.push(`${asg.title} (${asg.points} ن)`);
      });

      const sheet2Data = [
        ['مشروع مرحلة التأهيل - كشف إنجاز التكاليف المقررة'],
        [`تاريخ التقرير: ${dateFormatted}`, `نطاق العرض: ${filterLabel}`],
        [],
        asgHeaders
      ];

      items.forEach((item, idx) => {
        const st = item.student || {};
        const s = item.stats || {};
        const asgDetails = s.assignmentDetails || [];

        const row = [
          idx + 1,
          st.name || '',
          st.mahadName || '—',
          s.totalEarnedPoints || 0,
          `${s.overallPercentage || 0}%`
        ];

        assignments.forEach(asg => {
          const d = asgDetails.find(x => x.assignment && String(x.assignment.id) === String(asg.id));
          if (!d) {
            row.push('—');
          } else if (d.stats.isCompleted) {
            row.push(`مكتمل (${d.stats.earnedPoints}/${asg.points} ن)`);
          } else if (d.stats.completedCount > 0 || d.stats.earnedPoints > 0) {
            row.push(`جزئي: ${d.stats.completedCount}/${d.stats.totalSubtasks} خطوات (${d.stats.earnedPoints} ن)`);
          } else {
            row.push(`لم يُنجز (0 ن)`);
          }
        });

        sheet2Data.push(row);
      });

      const ws2 = XLSX.utils.aoa_to_sheet(sheet2Data);
      ws2['!views'] = [{ rightToLeft: true }];
      const ws2Cols = [
        { wch: 8 },
        { wch: 28 },
        { wch: 18 },
        { wch: 22 },
        { wch: 18 }
      ];
      assignments.forEach(() => ws2Cols.push({ wch: 28 }));
      ws2['!cols'] = ws2Cols;
      XLSX.utils.book_append_sheet(wb, ws2, 'إنجاز التكاليف');

      // ====================================================
      // Sheet 3: كشف الحضور والغياب المعتمد (Attendance)
      // ====================================================
      const sheet3Data = [
        ['مشروع مرحلة التأهيل - كشف الحضور والغياب المعتمد'],
        [`تاريخ التقرير: ${dateFormatted}`, `نطاق العرض: ${filterLabel}`],
        [],
        [
          'الترتيب',
          'اسم الطالب',
          'المحضن',
          'أيام الحضور',
          'أيام الغياب',
          'الاعتذارات',
          'نسبة الالتزام',
          'مستوى المتابعة',
          'تواريخ الغياب المسجلة'
        ]
      ];

      items.forEach((item, idx) => {
        const st = item.student || {};
        const att = item.attendance || {};
        const totalSessions = (att.presentCount || 0) + (att.absentCount || 0);
        const attRate = totalSessions > 0 ? `${Math.round((att.presentCount / totalSessions) * 100)}%` : (att.presentCount > 0 ? '100%' : '—');
        const datesText = (att.absenceDates || []).map(d => Utils.formatDateArabic(d)).join('، ') || 'لا يوجد غياب مسجل';

        let followLevel = 'سجل ممتاز';
        if (att.absentCount >= 3) followLevel = 'متابعة عاجلة / غياب حرج';
        else if (att.absentCount === 2) followLevel = 'تنبيه ومتابعة';
        else if (att.absentCount === 1) followLevel = 'تنبيه أولي';

        sheet3Data.push([
          idx + 1,
          st.name || '',
          st.mahadName || '—',
          att.presentCount || 0,
          att.absentCount || 0,
          att.excusedCount || 0,
          attRate,
          followLevel,
          datesText
        ]);
      });

      const ws3 = XLSX.utils.aoa_to_sheet(sheet3Data);
      ws3['!views'] = [{ rightToLeft: true }];
      ws3['!cols'] = [
        { wch: 8 },  // الترتيب
        { wch: 28 }, // اسم الطالب
        { wch: 18 }, // المحضن
        { wch: 14 }, // أيام الحضور
        { wch: 14 }, // أيام الغياب
        { wch: 14 }, // الاعتذارات
        { wch: 16 }, // نسبة الالتزام
        { wch: 24 }, // مستوى المتابعة
        { wch: 48 }  // تواريخ الغياب
      ];
      XLSX.utils.book_append_sheet(wb, ws3, 'الحضور والغياب');

      // Export file
      const filename = `كشف_مرحلة_التأهيل_الدفعة_48_${fileDateStr}.xlsx`;
      XLSX.writeFile(wb, filename);

      Utils.showToast(`✓ تم تصدير ملف الإكسل بنجاح (${filename})`, 'success', 3500);
    } catch (err) {
      console.error('Excel Export error:', err);
      Utils.showToast('حدث خطأ أثناء إنشاء وتصدير ملف الإكسل', 'error');
    }
  },

  /**
   * Open modal to choose which PDF report to export:
   * 1. تقرير الحضور والغياب
   * 2. تقرير إنجاز التكاليف
   */
  openExportChoiceModal(items) {
    const modal = document.getElementById('export-choice-modal');
    const closeBtn = document.getElementById('export-choice-close');
    const attBtn = document.getElementById('btn-choice-attendance-report');
    const asgBtn = document.getElementById('btn-choice-assignments-report');
    if (!modal) {
      this.openLeaderboardPdfModal(items, 'attendance');
      return;
    }

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('active');
      modal.style.display = 'none';
    };

    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }

    modal.onclick = (e) => {
      if (e.target === modal) {
        closeModal();
      }
    };

    if (attBtn) {
      attBtn.onclick = () => {
        closeModal();
        this.openLeaderboardPdfModal(items, 'attendance');
      };
    }

    if (asgBtn) {
      asgBtn.onclick = () => {
        closeModal();
        this.openLeaderboardPdfModal(items, 'assignments');
      };
    }

    modal.classList.remove('hidden');
    modal.classList.add('active');
    modal.style.removeProperty('display');
    modal.style.display = 'flex';
  },

  /**
   * Open Modal to preview the official PDF document (Attendance or Assignments)
   */
  openLeaderboardPdfModal(items, reportType = 'attendance') {
    const modal = document.getElementById('leaderboard-pdf-modal');
    const paper = document.getElementById('leaderboard-pdf-paper');
    const closeBtn = document.getElementById('leaderboard-pdf-close');
    const printBtn = document.getElementById('btn-print-pdf-document');
    const tabAtt = document.getElementById('pdf-tab-attendance');
    const tabAsg = document.getElementById('pdf-tab-assignments');
    const titleEl = document.getElementById('pdf-preview-title');
    const subtitleEl = document.getElementById('pdf-preview-subtitle');
    if (!modal || !paper) return;

    this.currentPdfItems = items;
    this.currentPdfReportType = reportType;

    const renderCurrentReport = () => {
      const type = this.currentPdfReportType;
      if (tabAtt && tabAsg) {
        tabAtt.parentElement?.classList.remove('hidden');
        if (type === 'attendance') {
          tabAtt.className = 'px-3 py-1.5 rounded-lg text-xs font-black bg-white text-emerald-950 shadow-2xs border border-emerald-300 transition-all cursor-pointer';
          tabAsg.className = 'px-3 py-1.5 rounded-lg text-xs font-bold text-stone-600 hover:text-stone-900 hover:bg-stone-300/60 border border-transparent transition-all cursor-pointer';
          if (titleEl) titleEl.textContent = 'معاينة كشف الحضور والغياب';
          if (subtitleEl) subtitleEl.textContent = 'كشف معتمد بترتيب الطلاب وأيام الحضور والغياب مع ملخص الأكثر غياباً';
          paper.innerHTML = this.generateAttendanceReportHtml(items, false);
        } else {
          tabAsg.className = 'px-3 py-1.5 rounded-lg text-xs font-black bg-white text-blue-950 shadow-2xs border border-blue-300 transition-all cursor-pointer';
          tabAtt.className = 'px-3 py-1.5 rounded-lg text-xs font-bold text-stone-600 hover:text-stone-900 hover:bg-stone-300/60 border border-transparent transition-all cursor-pointer';
          if (titleEl) titleEl.textContent = 'معاينة كشف إنجاز التكاليف';
          if (subtitleEl) subtitleEl.textContent = 'كشف معتمد بالنقاط وحالة بنود التكاليف والبنود الناقصة لكل طالب';
          paper.innerHTML = this.generateAssignmentsReportHtml(items, false);
        }
      }
    };

    if (tabAtt) {
      tabAtt.onclick = () => {
        this.currentPdfReportType = 'attendance';
        renderCurrentReport();
      };
    }

    if (tabAsg) {
      tabAsg.onclick = () => {
        this.currentPdfReportType = 'assignments';
        renderCurrentReport();
      };
    }

    // Initial render
    renderCurrentReport();

    // Show modal
    modal.classList.remove('hidden');
    modal.classList.add('active');
    modal.style.removeProperty('display');
    modal.style.display = 'flex';

    // Hook print / export
    if (printBtn) {
      printBtn.onclick = () => {
        this.printPdfDocument(items, this.currentPdfReportType);
      };
    }

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('active');
      modal.style.display = 'none';
    };

    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }

    modal.onclick = (e) => {
      if (e.target === modal) {
        closeModal();
      }
    };
  },

  /**
   * Print / Save to PDF using high-resolution native print architecture
   */
  printPdfDocument(items, reportType = 'attendance') {
    const modal = document.getElementById('leaderboard-pdf-modal');
    const paper = document.getElementById('leaderboard-pdf-paper');
    if (!modal || !paper) return;

    const isAtt = (reportType === 'attendance');

    // Ensure content is fresh
    paper.innerHTML = isAtt 
      ? this.generateAttendanceReportHtml(items, false)
      : this.generateAssignmentsReportHtml(items, false);

    modal.classList.remove('hidden');
    modal.style.display = 'flex';

    // Set document title so exported PDF default filename is accurate
    const origTitle = document.title;
    document.title = isAtt
      ? 'كشف_الحضور_والغياب_مرحلة_التأهيل_الدفعة_48'
      : 'كشف_إنجاز_التكاليف_مرحلة_التأهيل_الدفعة_48';

    Utils.showToast('جاري فتح نافذة الطباعة والحفظ كـ PDF...', 'info');

    // Trigger print
    setTimeout(() => {
      try {
        window.print();
      } catch (err) {
        console.error('Print error:', err);
      } finally {
        setTimeout(() => {
          document.title = origTitle;
        }, 1500);
      }
    }, 200);
  },

  /**
   * 1. Generate Official Printable HTML Report for ATTENDANCE & ABSENCE
   * (كشف الحضور والغياب مع ملخص لأكثر الطلاب غياباً)
   */
  generateAttendanceReportHtml(items, isStandaloneDocument = false) {
    const customLogo = Storage.getLogoUrl();
    const today = new Date();
    const dateFormatted = today.toLocaleDateString('ar-SA', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    let filterLabel = 'كافة المحاضن (الكل)';
    if (this.selectedMahadFilter && this.selectedMahadFilter !== 'all') {
      const m = (this.cachedMahaden || []).find(x => x.id === this.selectedMahadFilter);
      if (m) filterLabel = `محضن: ${m.name}`;
    }

    const totalStudents = items.length;
    const totalPresent = items.reduce((sum, it) => sum + (it.attendance.presentCount || 0), 0);
    const totalAbsent = items.reduce((sum, it) => sum + (it.attendance.absentCount || 0), 0);
    const totalExcused = items.reduce((sum, it) => sum + (it.attendance.excusedCount || 0), 0);
    const totalSessions = totalPresent + totalAbsent;
    const hasCohortAttendance = totalSessions > 0;
    const attRate = hasCohortAttendance ? Math.round((totalPresent / totalSessions) * 100) : null;

    // Filter most absent students (absentCount > 0)
    const absentStudents = items
      .filter(it => (it.attendance.absentCount || 0) > 0)
      .sort((a, b) => (b.attendance.absentCount || 0) - (a.attendance.absentCount || 0) || (b.attendance.excusedCount || 0) - (a.attendance.excusedCount || 0));

    // Sort items for attendance ranking: presentCount desc, absentCount asc, alphabetical
    const sortedItems = [...items].sort((a, b) => {
      const presA = a.attendance.presentCount || 0;
      const presB = b.attendance.presentCount || 0;
      if (presB !== presA) return presB - presA;
      const absA = a.attendance.absentCount || 0;
      const absB = b.attendance.absentCount || 0;
      if (absA !== absB) return absA - absB;
      return String(a?.student?.name || '').localeCompare(String(b?.student?.name || ''), 'ar');
    });

    // Logo markup
    let logoHtml = '';
    if (customLogo) {
      logoHtml = `<img src="${customLogo}" alt="شعار مرحلة التأهيل" style="max-height: 64px; max-width: 150px; object-fit: contain; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.08));" />`;
    } else {
      logoHtml = `
        <div style="width: 54px; height: 54px; border-radius: 14px; background: linear-gradient(135deg, #065f46, #022c22); color: #fbbf24; border: 2px solid #34d399; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
          <svg style="width: 24px; height: 24px; color: #a7f3d0;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
          </svg>
          <span style="font-size: 7px; font-weight: 800; color: #ecfdf5; margin-top: 1px;">حضور التأهيل</span>
        </div>
      `;
    }

    const reportContentHtml = `
      <div style="direction: rtl; font-family: 'Cairo', 'Amiri', system-ui, -apple-system, sans-serif; color: #0f172a; line-height: 1.5; padding: 10px;">
        
        <!-- Document Header -->
        <div style="border-bottom: 2px solid #059669; padding-bottom: 14px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="text-align: right; line-height: 1.3;">
              <div style="font-size: 15px; font-weight: 900; color: #065f46;">مشروع مرحلة التأهيل</div>
              <div style="font-size: 11px; font-weight: bold; color: #047857; margin-top: 1px;">دفعة التأهيل 48</div>
            </div>

            <div style="display: flex; align-items: center; justify-content: center;">
              ${logoHtml}
            </div>

            <div style="text-align: left; line-height: 1.4; font-size: 11px;">
              <div><span style="color: #64748b;">التاريخ:</span> <strong style="font-family: monospace; color: #0f172a;">${dateFormatted}</strong></div>
              <div><span style="color: #64748b;">النطاق:</span> <strong style="color: #065f46;">${filterLabel}</strong></div>
            </div>
          </div>

          <div style="text-align: center; margin-top: 12px;">
            <h1 style="font-size: 19px; font-weight: 900; color: #0f172a; margin: 0; letter-spacing: -0.3px;">
              كشف الحضور والغياب لطلاب مرحلة التأهيل
            </h1>
            <div style="font-size: 11px; font-weight: 600; color: #475569; margin-top: 4px; display: flex; align-items: center; justify-content: center; gap: 12px; flex-wrap: wrap;">
              <span>دفعة التأهيل 48</span>
              <span>•</span>
              <span>لقاءات الأحد والثلاثاء والخميس</span>
              <span>•</span>
              <span>تاريخ التقرير: ${dateFormatted}</span>
              <span>•</span>
              <span>تصفية: ${filterLabel}</span>
            </div>
          </div>
        </div>

        <!-- Executive Metrics Summary Strip -->
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; text-align: center;">
          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: bold;">إجمالي الطلاب</div>
            <div style="font-size: 17px; font-weight: 900; color: #0f172a; font-family: monospace; margin-top: 2px;">${totalStudents} طالب</div>
            <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">مسجلين في الكشف</div>
          </div>

          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: bold;">نسبة الحضور العامة</div>
            <div style="font-size: 17px; font-weight: 900; color: ${hasCohortAttendance ? (attRate >= 70 ? '#059669' : (attRate >= 50 ? '#b45309' : '#dc2626')) : '#64748b'}; font-family: monospace; margin-top: 2px;">
              ${hasCohortAttendance ? `${attRate}%` : '—'}
            </div>
            <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">${hasCohortAttendance ? `المحقق للدفعة` : 'بانتظار رصد الجلسات'}</div>
          </div>

          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: bold;">إجمالي الحضور</div>
            <div style="font-size: 17px; font-weight: 900; color: #059669; font-family: monospace; margin-top: 2px;">${totalPresent} جلسة</div>
            <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">حضور مسجل</div>
          </div>

          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: bold;">إجمالي الغياب والاعتذار</div>
            <div style="font-size: 17px; font-weight: 900; color: ${totalAbsent > 0 ? '#b91c1c' : '#059669'}; font-family: monospace; margin-top: 2px;">
              ${totalAbsent} غياب <span style="font-size: 11px; font-weight: normal; color: #b45309;">(${totalExcused} ع)</span>
            </div>
            <div style="font-size: 9px; color: #94a3b8; margin-top: 2px;">من الجلسات المقررة</div>
          </div>
        </div>

        <!-- ملخص لأكثر الطلاب غياباً (Most Absent Students Summary Block) -->
        ${absentStudents.length > 0 ? `
          <div style="margin-bottom: 20px; padding: 14px 16px; background-color: #fff1f2; border: 1.5px solid #fecdd3; border-radius: 12px; page-break-inside: avoid;">
            <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; border-bottom: 1px solid #fecdd3; padding-bottom: 8px;">
              <div style="font-size: 13px; font-weight: 900; color: #9f1239; display: flex; align-items: center; gap: 8px;">
                <span style="font-size: 16px;">⚠️</span>
                <span>ملخص الطلاب الأكثر غياباً (تنبيه المتابعة والتواصل الفوري)</span>
              </div>
              <span style="font-size: 11px; font-weight: bold; background: #ffe4e6; color: #9f1239; padding: 3px 8px; border-radius: 6px; border: 1px solid #fda4af;">
                ${absentStudents.length} طلاب مسجل عليهم غياب
              </span>
            </div>
            <table style="width: 100%; border-collapse: collapse; font-size: 10px; text-align: right; background: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #fda4af;">
              <thead>
                <tr style="background-color: #ffe4e6; color: #9f1239; font-weight: 800;">
                  <th style="padding: 6px 8px; border: 1px solid #fecdd3; text-align: center; width: 30px;">#</th>
                  <th style="padding: 6px 10px; border: 1px solid #fecdd3;">اسم الطالب</th>
                  <th style="padding: 6px 8px; border: 1px solid #fecdd3;">المحضن</th>
                  <th style="padding: 6px 8px; border: 1px solid #fecdd3; text-align: center;">أيام الغياب</th>
                  <th style="padding: 6px 8px; border: 1px solid #fecdd3; text-align: center;">الاعتذار</th>
                  <th style="padding: 6px 8px; border: 1px solid #fecdd3;">تواريخ الغياب المسجلة</th>
                  <th style="padding: 6px 8px; border: 1px solid #fecdd3; text-align: center;">مستوى الإجراء</th>
                </tr>
              </thead>
              <tbody>
                ${absentStudents.map((stItem, sIdx) => {
                  const datesText = (stItem.attendance.absenceDates || []).map(d => Utils.formatDateArabic(d)).join('، ') || 'غياب مرصود بالجلسة';
                  const isUrgent = (stItem.attendance.absentCount || 0) >= 2;
                  return `
                    <tr style="border-bottom: 1px solid #ffe4e6;">
                      <td style="padding: 5px 8px; border: 1px solid #fecdd3; text-align: center; font-weight: bold; color: #9f1239;">${sIdx + 1}</td>
                      <td style="padding: 5px 10px; border: 1px solid #fecdd3; font-weight: 800; color: #0f172a;">${Utils.escapeHtml(stItem.student.name)}</td>
                      <td style="padding: 5px 8px; border: 1px solid #fecdd3; color: #475569;">${stItem.student.mahadName || '—'}</td>
                      <td style="padding: 5px 8px; border: 1px solid #fecdd3; text-align: center; font-weight: 900; color: #b91c1c; font-family: monospace; font-size: 11px;">
                        ${stItem.attendance.absentCount} ${stItem.attendance.absentCount === 1 ? 'يوم' : 'أيام'}
                      </td>
                      <td style="padding: 5px 8px; border: 1px solid #fecdd3; text-align: center; font-weight: bold; color: #b45309; font-family: monospace;">
                        ${stItem.attendance.excusedCount || '0'}
                      </td>
                      <td style="padding: 5px 8px; border: 1px solid #fecdd3; font-size: 9px; color: #881337; line-height: 1.4;">
                        ${datesText}
                      </td>
                      <td style="padding: 5px 8px; border: 1px solid #fecdd3; text-align: center;">
                        <span style="display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 8.5px; font-weight: 800; background: ${isUrgent ? '#b91c1c' : '#d97706'}; color: #ffffff;">
                          ${isUrgent ? 'متابعة عاجلة' : 'تنبيه أولي'}
                        </span>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <div style="margin-bottom: 20px; padding: 12px 16px; background-color: #ecfdf5; border: 1.5px solid #a7f3d0; border-radius: 12px; display: flex; align-items: center; gap: 10px; page-break-inside: avoid;">
            <span style="font-size: 20px;">🌿</span>
            <div>
              <div style="font-size: 12px; font-weight: 800; color: #065f46;">سجل حضور نموذجي ومثالي (لا يوجد أي غياب مسجل)</div>
              <div style="font-size: 10px; color: #047857; margin-top: 2px;">
                جميع طلاب هذه القائمة ملتزمون بنسبة حضور تامة 100% دون تسجيل أي حالة غياب حتى تاريخ هذا الكشف المعتمد.
              </div>
            </div>
          </div>
        `}

        <!-- جدول ترتيب الطلاب في الحضور والغياب -->
        <table style="width: 100%; border-collapse: collapse; font-size: 10px; text-align: right; margin-bottom: 20px;">
          <thead>
            <tr style="background-color: #065f46; color: #ffffff; font-weight: 800; font-size: 10.5px;">
              <th style="padding: 7px 8px; border: 1px solid #065f46; text-align: center; width: 34px;">#</th>
              <th style="padding: 7px 10px; border: 1px solid #065f46;">اسم الطالب</th>
              <th style="padding: 7px 8px; border: 1px solid #065f46;">المحضن</th>
              <th style="padding: 7px 8px; border: 1px solid #065f46; text-align: center;">أيام الحضور</th>
              <th style="padding: 7px 8px; border: 1px solid #065f46; text-align: center;">أيام الغياب</th>
              <th style="padding: 7px 8px; border: 1px solid #065f46; text-align: center;">الاعتذارات</th>
              <th style="padding: 7px 8px; border: 1px solid #065f46; text-align: center;">نسبة الالتزام</th>
              <th style="padding: 7px 8px; border: 1px solid #065f46; text-align: center;">حالة الانتظام</th>
            </tr>
          </thead>
          <tbody>
            ${sortedItems.map((item, idx) => {
              const st = item.student;
              const att = item.attendance;
              const isEven = idx % 2 === 0;

              const studentSessions = (att.presentCount || 0) + (att.absentCount || 0);
              const studentRate = studentSessions > 0 ? Math.round((att.presentCount / studentSessions) * 100) : (att.presentCount > 0 ? 100 : null);

              let statusText = 'بانتظار الرصد';
              let statusBg = '#f1f5f9';
              let statusColor = '#64748b';
              let statusBorder = '#cbd5e1';

              if (att.presentCount > 0 || att.absentCount > 0) {
                if (att.absentCount === 0 && att.presentCount > 0) {
                  statusText = 'ملتزم تام (100%)';
                  statusBg = '#ecfdf5';
                  statusColor = '#065f46';
                  statusBorder = '#a7f3d0';
                } else if (att.absentCount === 1) {
                  statusText = 'منتظم (غياب 1)';
                  statusBg = '#f0fdf4';
                  statusColor = '#15803d';
                  statusBorder = '#bbf7d0';
                } else if (att.absentCount === 2) {
                  statusText = 'يحتاج متابعة';
                  statusBg = '#fffbe2';
                  statusColor = '#92400e';
                  statusBorder = '#fde68a';
                } else {
                  statusText = 'غياب متكرر / حرج';
                  statusBg = '#fef2f2';
                  statusColor = '#991b1b';
                  statusBorder = '#fecaca';
                }
              }

              return `
                <tr style="background-color: ${isEven ? '#ffffff' : '#f8fafc'}; border-bottom: 1px solid #e2e8f0;">
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: bold; color: #475569;">${idx + 1}</td>
                  <td style="padding: 6px 10px; border: 1px solid #e2e8f0; font-weight: 700; color: #0f172a;">${Utils.escapeHtml(st.name)}</td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; color: #475569; font-size: 10px;">${st.mahadName || '—'}</td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: 800; color: ${att.presentCount > 0 ? '#059669' : '#94a3b8'};">
                    ${att.presentCount > 0 ? `${att.presentCount} يوم` : '—'}
                  </td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: 800; color: ${att.absentCount > 0 ? '#b91c1c' : '#94a3b8'};">
                    ${att.absentCount > 0 ? `${att.absentCount} يوم` : '—'}
                  </td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: 700; color: ${att.excusedCount > 0 ? '#b45309' : '#94a3b8'};">
                    ${att.excusedCount > 0 ? `${att.excusedCount} م` : '—'}
                  </td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: bold; color: ${studentRate !== null ? (studentRate >= 80 ? '#059669' : '#b45309') : '#94a3b8'};">
                    ${studentRate !== null ? `${studentRate}%` : '—'}
                  </td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center;">
                    <span style="display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 8.5px; font-weight: 800; background: ${statusBg}; color: ${statusColor}; border: 1px solid ${statusBorder};">
                      ${statusText}
                    </span>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>

        <!-- Official Signatures Block -->
        <div style="margin-top: 24px; border-top: 1px solid #e2e8f0; page-break-inside: avoid; padding-top: 12px;">
          <div style="display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; font-size: 10px; color: #334155; margin-bottom: 12px;">
            <div>
              <div style="font-weight: 700; color: #0f172a;">مشرف رصد الحضور</div>
              <div style="color: #64748b; margin-top: 16px;">التوقيع: ....................</div>
            </div>
            <div>
              <div style="font-weight: 700; color: #0f172a;">اعتماد إدارة مرحلة التأهيل</div>
              <div style="color: #64748b; margin-top: 16px;">الختم الرسمي</div>
            </div>
            <div>
              <div style="font-weight: 700; color: #0f172a;">تاريخ الاعتماد الرسمي</div>
              <div style="color: #64748b; margin-top: 16px; font-family: monospace;">${dateFormatted}</div>
            </div>
          </div>

          <div style="text-align: center; font-size: 9px; color: #94a3b8; border-top: 1px dashed #e2e8f0; padding-top: 8px; font-style: italic;">
            «إياك والتلون.. فإن دين الله واحد» — تقرير رسمي معتمد لمرحلة التأهيل (الدفعة 48)
          </div>
        </div>

      </div>
    `;

    if (!isStandaloneDocument) {
      return reportContentHtml;
    }

    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>كشف_الحضور_والغياب_مرحلة_التأهيل_الدفعة_48</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Amiri:wght@700&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background-color: #ffffff; color: #0f172a; direction: rtl; font-family: 'Cairo', 'Amiri', system-ui, sans-serif; padding: 12mm 10mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    @page { size: A4 portrait; margin: 10mm; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  ${reportContentHtml}
</body>
</html>`;
  },

  /**
   * 2. Generate Official Printable HTML Report for ASSIGNMENTS & TASKS PROGRESS
   * (كشف إنجاز التكاليف والمهام مع النقاط والبنود الناقصة والمكتملة بشكل مختصر)
   */
  generateAssignmentsReportHtml(items, isStandaloneDocument = false) {
    const customLogo = Storage.getLogoUrl();
    const today = new Date();
    const dateFormatted = today.toLocaleDateString('ar-SA', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    let filterLabel = 'كافة المحاضن (الكل)';
    if (this.selectedMahadFilter && this.selectedMahadFilter !== 'all') {
      const m = (this.cachedMahaden || []).find(x => x.id === this.selectedMahadFilter);
      if (m) filterLabel = `محضن: ${m.name}`;
    }

    const totalStudents = items.length;
    const totalPoints = items.reduce((sum, it) => sum + (it.stats.totalEarnedPoints || 0), 0);
    const hasCohortProgress = totalPoints > 0;
    
    const totalPct = items.reduce((sum, it) => sum + (it.stats.overallPercentage || 0), 0);
    const avgPct = (hasCohortProgress && totalStudents > 0) ? Math.round(totalPct / totalStudents) : 0;

    const completedFullCount = items.filter(it => (it.stats.overallPercentage || 0) === 100).length;

    // Sort items by points descending (100 to 0)
    const sortedItems = [...items].sort((a, b) => {
      const ptsA = Number(a?.stats?.totalEarnedPoints) || 0;
      const ptsB = Number(b?.stats?.totalEarnedPoints) || 0;
      if (ptsB !== ptsA) return ptsB - ptsA;
      const pctA = Number(a?.stats?.overallPercentage) || 0;
      const pctB = Number(b?.stats?.overallPercentage) || 0;
      if (pctB !== pctA) return pctB - pctA;
      return String(a?.student?.name || '').localeCompare(String(b?.student?.name || ''), 'ar');
    });

    // Extract all unique assignments across students
    const assignmentMap = new Map();
    items.forEach(it => {
      (it.stats.assignmentDetails || []).forEach(d => {
        if (d.assignment && !assignmentMap.has(d.assignment.id)) {
          assignmentMap.set(d.assignment.id, d.assignment);
        }
      });
    });
    const allAssignments = Array.from(assignmentMap.values());

    // Logo markup
    let logoHtml = '';
    if (customLogo) {
      logoHtml = `<img src="${customLogo}" alt="شعار مرحلة التأهيل" style="max-height: 64px; max-width: 150px; object-fit: contain; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.08));" />`;
    } else {
      logoHtml = `
        <div style="width: 54px; height: 54px; border-radius: 14px; background: linear-gradient(135deg, #1e3a8a, #0f172a); color: #fbbf24; border: 2px solid #f59e0b; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
          <svg style="width: 24px; height: 24px; color: #fcd34d;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
          </svg>
          <span style="font-size: 7px; font-weight: 800; color: #fef3c7; margin-top: 1px;">مهام التأهيل</span>
        </div>
      `;
    }

    const reportContentHtml = `
      <div style="direction: rtl; font-family: 'Cairo', 'Amiri', system-ui, -apple-system, sans-serif; color: #0f172a; line-height: 1.5; padding: 10px;">
        
        <!-- Document Header -->
        <div style="border-bottom: 2px solid #b45309; padding-bottom: 14px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="text-align: right; line-height: 1.3;">
              <div style="font-size: 15px; font-weight: 900; color: #1e3a8a;">مشروع مرحلة التأهيل</div>
              <div style="font-size: 11px; font-weight: bold; color: #92400e; margin-top: 1px;">دفعة التأهيل 48</div>
            </div>

            <div style="display: flex; align-items: center; justify-content: center;">
              ${logoHtml}
            </div>

            <div style="text-align: left; line-height: 1.4; font-size: 11px;">
              <div><span style="color: #64748b;">التاريخ:</span> <strong style="font-family: monospace; color: #0f172a;">${dateFormatted}</strong></div>
              <div><span style="color: #64748b;">النطاق:</span> <strong style="color: #1e3a8a;">${filterLabel}</strong></div>
            </div>
          </div>

          <div style="text-align: center; margin-top: 12px;">
            <h1 style="font-size: 19px; font-weight: 900; color: #0f172a; margin: 0; letter-spacing: -0.3px;">
              كشف إنجاز التكاليف والمهام لطلاب مرحلة التأهيل
            </h1>
          </div>
        </div>

        <!-- Executive Metrics Summary Strip -->
        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 18px; text-align: center;">
          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 6px;">
            <div style="font-size: 11px; color: #64748b; font-weight: bold;">إجمالي الطلاب</div>
            <div style="font-size: 18px; font-weight: 900; color: #0f172a; font-family: monospace; margin-top: 2px;">${totalStudents} طالب</div>
          </div>

          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 6px;">
            <div style="font-size: 11px; color: #64748b; font-weight: bold;">متوسط نسبة الإنجاز</div>
            <div style="font-size: 18px; font-weight: 900; color: ${hasCohortProgress ? '#0284c7' : '#64748b'}; font-family: monospace; margin-top: 2px;">
              ${hasCohortProgress ? `${avgPct}%` : '—'}
            </div>
          </div>

          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 6px;">
            <div style="font-size: 11px; color: #64748b; font-weight: bold;">الفوارس المتممون</div>
            <div style="font-size: 18px; font-weight: 900; color: ${completedFullCount > 0 ? '#059669' : '#0f172a'}; font-family: monospace; margin-top: 2px;">
              ${completedFullCount}/${totalStudents}
            </div>
          </div>
        </div>

        <!-- جدول ترتيب إنجاز التكاليف مع النقاط وحالة البنود المدمجة محاذى تماماً لليمين -->
        <table dir="rtl" style="width: 100%; border-collapse: collapse; font-size: 10px; text-align: right; margin: 0 0 20px 0; table-layout: fixed; direction: rtl;">
          <thead>
            <tr style="background-color: #1e3a8a; color: #ffffff; font-weight: 800; font-size: 10.5px;">
              <th style="padding: 8px 6px; border: 1px solid #1e3a8a; text-align: center; width: 6%;">#</th>
              <th style="padding: 8px 10px; border: 1px solid #1e3a8a; text-align: right; width: 34%;">اسم الطالب</th>
              <th style="padding: 8px 6px; border: 1px solid #1e3a8a; text-align: center; width: 12%;">ن/100</th>
              <th style="padding: 8px 10px; border: 1px solid #1e3a8a; text-align: right; width: 48%;">وضع التكاليف</th>
            </tr>
          </thead>
          <tbody>
            ${sortedItems.map((item, idx) => {
              const st = item.student;
              const s = item.stats;
              const isEven = idx % 2 === 0;

              // Medals for top 3
              let rankBadge = `<span style="font-family: monospace; font-weight: bold; color: #475569;">${idx + 1}</span>`;
              if (hasCohortProgress && s.totalEarnedPoints > 0) {
                if (idx === 0) rankBadge = `🥇`;
                else if (idx === 1) rankBadge = `🥈`;
                else if (idx === 2) rankBadge = `🥉`;
              }

              // Single unified column for assignment progress (compact, clean, and no redundant column)
              const asgDetails = s.assignmentDetails || [];
              const allDone = asgDetails.length > 0 && asgDetails.every(d => d.stats.isCompleted);
              const noneDone = asgDetails.length > 0 && asgDetails.every(d => d.stats.completedCount === 0 && d.stats.earnedPoints === 0);

              let statusContentHtml = '';
              if (allDone) {
                statusContentHtml = `<span style="display: inline-flex; align-items: center; gap: 4px; color: #065f46; font-weight: 800; font-size: 9.5px; background: #ecfdf5; padding: 2px 8px; border-radius: 6px; border: 1px solid #a7f3d0;">🟢 أتمها كاملة (${asgDetails.length}/${asgDetails.length})</span>`;
              } else if (noneDone) {
                statusContentHtml = `<span style="display: inline-flex; align-items: center; gap: 4px; color: #991b1b; font-weight: 700; font-size: 9.5px; background: #fef2f2; padding: 2px 8px; border-radius: 6px; border: 1px solid #fecaca;">🔴 لم ينجز شيئًا</span>`;
              } else {
                statusContentHtml = `
                  <div style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap;">
                    ${asgDetails.map(d => {
                      const asgTitle = Utils.escapeHtml(d.assignment.title || 'تكليف');
                      const stStats = d.stats;
                      if (stStats.isCompleted) {
                        return `<span style="display: inline-flex; align-items: center; gap: 3px; font-size: 9px; font-weight: 700; color: #065f46; background: #ecfdf5; padding: 1.5px 6px; border-radius: 4px; border: 1px solid #a7f3d0; white-space: nowrap;">🟢 ${asgTitle}: مكتمل</span>`;
                      } else if (stStats.completedCount > 0 || stStats.earnedPoints > 0) {
                        return `<span style="display: inline-flex; align-items: center; gap: 3px; font-size: 9px; font-weight: 700; color: #92400e; background: #fffbeb; padding: 1.5px 6px; border-radius: 4px; border: 1px solid #fde68a; white-space: nowrap;">🟡 ${asgTitle}: ${stStats.completedCount}/${stStats.totalSubtasks}</span>`;
                      } else {
                        return `<span style="display: inline-flex; align-items: center; gap: 3px; font-size: 9px; font-weight: 700; color: #991b1b; background: #fef2f2; padding: 1.5px 6px; border-radius: 4px; border: 1px solid #fecaca; white-space: nowrap;">🔴 ${asgTitle}: لم يُنجز</span>`;
                      }
                    }).join('')}
                  </div>
                `;
              }

              return `
                <tr style="background-color: ${isEven ? '#ffffff' : '#f8fafc'}; border-bottom: 1px solid #e2e8f0;">
                  <td style="padding: 7px 6px; border: 1px solid #e2e8f0; text-align: center;">${rankBadge}</td>
                  <td style="padding: 7px 10px; border: 1px solid #e2e8f0; text-align: right; font-weight: 700; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${Utils.escapeHtml(st.name)}</td>
                  <td style="padding: 7px 6px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: 800; color: ${s.totalEarnedPoints > 0 ? '#1e3a8a' : '#94a3b8'};">
                    ${s.totalEarnedPoints > 0 ? `${s.totalEarnedPoints} ن` : '—'}
                  </td>
                  <td style="padding: 7px 10px; border: 1px solid #e2e8f0; text-align: right; vertical-align: middle;">
                    ${statusContentHtml || '<span style="color: #94a3b8; font-size: 9px;">—</span>'}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>

        <!-- ملخص استكمال التكاليف على مستوى الدفعة (بدون عمودي الوزن والمهام الفرعية) -->
        ${allAssignments.length > 0 ? `
          <div style="margin-top: 18px; padding: 12px 14px; background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; page-break-inside: avoid;">
            <div style="font-size: 11.5px; font-weight: 800; color: #1e3a8a; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
              <span>📊</span>
              <span>التكاليف في أرقام ..</span>
            </div>
            <table dir="rtl" style="width: 100%; border-collapse: collapse; font-size: 9.5px; text-align: right; background: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0; table-layout: fixed; direction: rtl;">
              <thead>
                <tr style="background-color: #f1f5f9; color: #334155; font-weight: 800;">
                  <th style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: right; width: 36%;">اسم التكليف المقرر</th>
                  <th style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; width: 17%;">مكتمل</th>
                  <th style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; width: 17%;">إنجاز جزئي</th>
                  <th style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; width: 15%;">لم يبدأ بعد</th>
                  <th style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; width: 15%;">نسبة الاستكمال العامة</th>
                </tr>
              </thead>
              <tbody>
                ${allAssignments.filter(a => AssignmentService.isPublished(a)).map(asg => {
                  let compCount = 0;
                  let partCount = 0;
                  let notCount = 0;
                  let totalPtsAchieved = 0;
                  let applicableCount = 0;

                  items.forEach(it => {
                    const d = (it.stats.assignmentDetails || []).find(x => x.assignment.id === asg.id);
                    if (d) {
                      applicableCount++;
                      totalPtsAchieved += (d.stats.earnedPoints || 0);
                      if (d.stats.isCompleted) compCount++;
                      else if (d.stats.completedCount > 0 || d.stats.earnedPoints > 0) partCount++;
                      else notCount++;
                    }
                  });

                  const maxPossible = applicableCount * (Number(asg.points) || 0);
                  const completionRate = maxPossible > 0 ? Math.round((totalPtsAchieved / maxPossible) * 100) : 0;

                  const catHex = AssignmentService.getTypeHex(asg);

                  return `
                    <tr style="border-bottom: 1px solid #e2e8f0;">
                      <td style="padding: 6px 8px; border: 1px solid #e2e8f0; font-weight: 700; color: #0f172a; text-align: right;">${Utils.escapeHtml(asg.title)} <span style="display:inline-block; padding: 1px 6px; border-radius: 4px; font-size: 8.5px; font-weight: 800; color: ${catHex.color}; background: ${catHex.bg}; margin-right: 4px;">${Utils.escapeHtml(AssignmentService.getTypeLabel(asg))}</span></td>
                      <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #059669; font-family: monospace;">${compCount} طلاب</td>
                      <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #b45309; font-family: monospace;">${partCount} طلاب</td>
                      <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; color: #94a3b8; font-family: monospace;">${notCount} طلاب</td>
                      <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-family: monospace; font-weight: 800; color: ${completionRate >= 50 ? '#059669' : '#b45309'};">
                        ${completionRate}%
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        ` : ''}

      </div>
    `;

    if (!isStandaloneDocument) {
      return reportContentHtml;
    }

    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>كشف_إنجاز_التكاليف_مرحلة_التأهيل_الدفعة_48</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Amiri:wght@700&display=swap');
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background-color: #ffffff; color: #0f172a; direction: rtl; font-family: 'Cairo', 'Amiri', system-ui, sans-serif; padding: 12mm 10mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    @page { size: A4 portrait; margin: 10mm; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  ${reportContentHtml}
</body>
</html>`;
  },

  /**
   * Calculate student completion breakdown for each assignment (supports Mahad filter)
   */
  getAssignmentsBreakdownData(mahadId = this.assignmentsBreakdownMahadFilter) {
    const rawAggregates = this.cachedAggregates || [];
    const mahaden = this.cachedMahaden || [];
    let effectiveMahadId = mahadId || 'all';
    if (effectiveMahadId !== 'all' && !mahaden.some(m => m.id === effectiveMahadId)) {
      effectiveMahadId = 'all';
      this.assignmentsBreakdownMahadFilter = 'all';
    }

    const allAggregates = effectiveMahadId === 'all'
      ? rawAggregates
      : rawAggregates.filter(agg => agg?.student?.mahadId === effectiveMahadId);

    const assignments = AssignmentService.getPublishedAssignments(this.cachedAssignments || []);

    return assignments.map((asg, idx) => {
      const totalSubtasks = (asg.subtasks || []).length;
      const fullStudents = [];
      const partialStudents = [];
      const zeroStudents = [];

      const regsMap = this.cachedRegistrationsMap || AssignmentRegistrationService.getCachedAllRegistrations() || {};
      const applicableAggregates = allAggregates.filter(agg =>
        AssignmentService.isStudentEnrolledIn(agg?.student, asg.id, regsMap[agg?.student?.id] || null)
      );
      const applicableCount = applicableAggregates.length;

      applicableAggregates.forEach(agg => {
        const student = agg.student;
        const detail = agg.stats?.assignmentDetails?.find(d => String(d.assignment?.id) === String(asg.id)) ||
                       agg.stats?.assignmentDetails?.find(d => d.assignment?.id == asg.id);
        const completedIds = detail?.completedSubtaskIds || [];
        const completedCount = completedIds.length;
        const pct = (detail?.stats?.percentage !== undefined && detail?.stats?.percentage !== null)
          ? Number(detail.stats.percentage)
          : (totalSubtasks > 0 ? Math.round((completedCount / totalSubtasks) * 100) : 0);
        const earnedPoints = detail?.stats?.earnedPoints || 0;

        const info = {
          student,
          completedCount,
          totalSubtasks,
          earnedPoints,
          percentage: pct,
          completedSubtaskIds: completedIds
        };

        if (totalSubtasks > 0) {
          if (completedCount >= totalSubtasks || pct >= 100) {
            fullStudents.push(info);
          } else if (completedCount > 0) {
            partialStudents.push(info);
          } else {
            zeroStudents.push(info);
          }
        } else {
          if (pct >= 100) {
            fullStudents.push(info);
          } else if (pct > 0) {
            partialStudents.push(info);
          } else {
            zeroStudents.push(info);
          }
        }
      });

      const fullPct = applicableCount > 0 ? Math.round((fullStudents.length / applicableCount) * 100) : 0;
      const partialPct = applicableCount > 0 ? Math.round((partialStudents.length / applicableCount) * 100) : 0;
      const zeroPct = applicableCount > 0 ? Math.round((zeroStudents.length / applicableCount) * 100) : 0;

      return {
        assignment: asg,
        index: idx + 1,
        totalSubtasks,
        fullStudents,
        partialStudents,
        zeroStudents,
        fullCount: fullStudents.length,
        partialCount: partialStudents.length,
        zeroCount: zeroStudents.length,
        fullPct,
        partialPct,
        zeroPct,
        totalCohortCount: applicableCount
      };
    });
  },

  /**
   * Build «سجل إنجاز المحفوظ» dataset based on 3 consistent per-matn states:
   * - passed (✓ green)
   * - failed (✕ red)
   * - pending / unrecorded (○ gray)
   *
   * Student classification:
   * - failedStudents (غير مجتاز): failedCount > 0 (at least 1 matn explicitly failed)
   * - pendingStudents (لم يُرصد): failedCount === 0 && pendingCount > 0 (no failures, remaining unrecorded)
   * - passedStudents (مجتاز كاملاً): totalItems > 0 && passedCount === totalItems
   */
  getMemorizationAchievementData(mahadId = this.assignmentsBreakdownMahadFilter) {
    const rawAggregates = this.cachedAggregates || [];
    const mahaden = this.cachedMahaden || [];
    let effectiveMahadId = mahadId || 'all';
    if (effectiveMahadId !== 'all' && !mahaden.some(m => m.id === effectiveMahadId)) {
      effectiveMahadId = 'all';
    }

    const scopedAggregates = effectiveMahadId === 'all'
      ? rawAggregates
      : rawAggregates.filter(agg => agg?.student?.mahadId === effectiveMahadId);

    const items = AchievementService.ITEMS || [];
    const totalItems = items.length;
    const recordsMap = this.cachedAchievementRecordsMap instanceof Map
      ? this.cachedAchievementRecordsMap
      : new Map();

    const failedStudents = [];
    const pendingStudents = [];
    const passedStudents = [];
    const missingCountByItemId = {};
    items.forEach(it => { missingCountByItemId[it.id] = 0; });

    for (const agg of scopedAggregates) {
      const student = agg?.student;
      if (!student || !student.id) continue;
      const record = recordsMap.get(student.id) || AchievementService.getCachedRecord(student.id);
      const summary = AchievementService.summarize(record);
      const statuses = summary.statuses || {};

      const itemStates = [];
      const missingItems = [];
      const failedItems = [];
      const pendingItems = [];

      for (const item of items) {
        const rawSt = statuses[item.id] || null;
        const status = rawSt === 'passed' ? 'passed' : (rawSt === 'failed' ? 'failed' : 'pending');
        const stateObj = { id: item.id, title: item.title, status };
        itemStates.push(stateObj);

        if (status !== 'passed') {
          missingItems.push(stateObj);
          missingCountByItemId[item.id] = (missingCountByItemId[item.id] || 0) + 1;
          if (status === 'failed') {
            failedItems.push(stateObj);
          } else {
            pendingItems.push(stateObj);
          }
        }
      }

      const isFullyPassed = totalItems > 0 && missingItems.length === 0;
      const hasFailure = failedItems.length > 0;
      const category = isFullyPassed ? 'passed' : (hasFailure ? 'failed' : 'pending');

      const entry = {
        student,
        record,
        passedCount: summary.passedCount,
        failedCount: failedItems.length,
        pendingCount: pendingItems.length,
        totalItems,
        itemStates,
        missingItems,
        failedItems,
        pendingItems,
        category,
        isFullyPassed
      };

      if (category === 'passed') {
        passedStudents.push(entry);
      } else if (category === 'failed') {
        failedStudents.push(entry);
      } else {
        pendingStudents.push(entry);
      }
    }

    const byNameAr = (a, b) => String(a.student?.name || '').localeCompare(String(b.student?.name || ''), 'ar');
    const isMostMissing = this.memorizationSortOrder === 'most_missing';
    const byMissingOrder = (a, b) => {
      if (a.missingItems.length !== b.missingItems.length) {
        return isMostMissing
          ? (b.missingItems.length - a.missingItems.length)
          : (a.missingItems.length - b.missingItems.length);
      }
      if (a.failedCount !== b.failedCount) {
        return b.failedCount - a.failedCount;
      }
      return byNameAr(a, b);
    };

    failedStudents.sort(byMissingOrder);
    pendingStudents.sort(byMissingOrder);
    passedStudents.sort(byNameAr);

    const totalStudents = failedStudents.length + pendingStudents.length + passedStudents.length;
    const completionPct = totalStudents > 0
      ? Math.round((passedStudents.length / totalStudents) * 100)
      : 0;
    const barPassedPct = totalStudents > 0 ? (passedStudents.length / totalStudents) * 100 : 0;
    const barFailedPct = totalStudents > 0 ? (failedStudents.length / totalStudents) * 100 : 0;
    const barPendingPct = totalStudents > 0 ? Math.max(0, 100 - barPassedPct - barFailedPct) : 0;

    return {
      items,
      totalItems,
      totalStudents,
      failedStudents,
      pendingStudents,
      passedStudents,
      failedCount: failedStudents.length,
      pendingCount: pendingStudents.length,
      passedCount: passedStudents.length,
      completionPct,
      barPassedPct,
      barFailedPct,
      barPendingPct,
      missingCountByItemId
    };
  },

  /**
   * Render 3 collapsible cards body for «سجل إنجاز المحفوظ»:
   * 1) مجتاز كاملاً (green ✓)
   * 2) غير مجتاز (light red ✕ — lists ONLY the failed matn(s), first 2 + "+N" when collapsed)
   * 3) لم يُرصد (gray dashed ○ — lists unrecorded matn(s), first 2 + "+N" when collapsed)
   */
  getMemorizationAchievementBodyHtml(memData) {
    const q = String(this.memorizationLogSearch || '').trim().toLowerCase();
    const itemFilter = this.memorizationLogItemFilter || 'all';
    const hasItemFilter = itemFilter !== 'all' && memData.items.some(it => it.id === itemFilter);
    const expandedSet = this.memorizationExpandedStudentIds instanceof Set
      ? this.memorizationExpandedStudentIds
      : (this.memorizationExpandedStudentIds = new Set());
    if (!this.memorizationOpenCards || typeof this.memorizationOpenCards !== 'object') {
      this.memorizationOpenCards = { passed: false, failed: false, pending: false };
    }
    const canEdit = !this.isMahadPortalMode;

    const matchesQuery = (entry) => {
      if (!q) return true;
      const name = String(entry.student?.name || '').toLowerCase();
      const mahad = String(entry.student?.mahadName || '').toLowerCase();
      const missingText = entry.missingItems.map(m => m.title.toLowerCase()).join(' ');
      return name.includes(q) || mahad.includes(q) || missingText.includes(q);
    };

    const filteredPassed = hasItemFilter
      ? []
      : memData.passedStudents.filter(matchesQuery);

    const filteredFailed = memData.failedStudents.filter(entry => {
      if (hasItemFilter && !entry.missingItems.some(m => m.id === itemFilter)) return false;
      return matchesQuery(entry);
    });

    const filteredPending = memData.pendingStudents.filter(entry => {
      if (hasItemFilter && !entry.missingItems.some(m => m.id === itemFilter)) return false;
      return matchesQuery(entry);
    });

    if (memData.totalStudents === 0) {
      return `
        <div class="py-10 px-4 text-center text-xs sm:text-sm font-semibold text-stone-500">
          لا يوجد طلاب في النطاق المحدد حالياً.
        </div>
      `;
    }

    const hasActiveFilter = Boolean(q || hasItemFilter);
    const totalMatches = filteredPassed.length + filteredFailed.length + filteredPending.length;

    if (hasActiveFilter && totalMatches === 0) {
      return `
        <div class="py-10 px-4 text-center space-y-1">
          <div class="text-sm font-bold text-slate-700">لا توجد نتائج مطابقة</div>
          <p class="text-xs text-stone-500">جرّب تعديل نص البحث أو إلغاء فلتر المتن.</p>
        </div>
      `;
    }

    const statusLabelAr = {
      passed: 'مجتاز',
      failed: 'غير مجتاز',
      pending: 'لم يُرصد'
    };

    const renderDots = (itemStates) => itemStates.map(st => {
      const dotColor = st.status === 'passed'
        ? 'bg-emerald-500'
        : (st.status === 'failed' ? 'bg-rose-500' : 'bg-stone-300');
      return `<span class="w-2 h-2 rounded-full ${dotColor} shrink-0" title="${Utils.escapeHtml(st.title)}: ${statusLabelAr[st.status]}"></span>`;
    }).join('');

    const renderMatnBadge = (st) => {
      const titleEsc = Utils.escapeHtml(st.title);
      if (st.status === 'failed') {
        return `
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold bg-white text-rose-700 border border-rose-300 leading-snug">
            <span aria-hidden="true">✕</span>
            <span>${titleEsc}</span>
          </span>
        `;
      }
      if (st.status === 'pending') {
        return `
          <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-white text-stone-600 border border-dashed border-stone-300 leading-snug">
            <span class="text-stone-400" aria-hidden="true">○</span>
            <span>${titleEsc}</span>
          </span>
        `;
      }
      return `
        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-emerald-50/80 text-emerald-700 border border-emerald-200/80 leading-snug">
          <span aria-hidden="true">✓</span>
          <span>${titleEsc}</span>
        </span>
      `;
    };

    // Unified 2-line student rows across all 3 cards (no name or mahad truncation)
    const renderGroupRows = (entries, groupType, emptyText) => {
      if (entries.length === 0) {
        return `<div class="px-4 py-5 text-center text-xs font-medium text-stone-500">${emptyText}</div>`;
      }
      return `
        <div class="divide-y divide-stone-100">
          ${entries.map(entry => {
            const sid = String(entry.student.id);
            const isExpanded = expandedSet.has(sid);

            // Preview badges for collapsed state: max 2 + "+N"
            const previewItems = groupType === 'failed'
              ? entry.failedItems
              : (groupType === 'pending' ? entry.pendingItems : []);
            const visiblePreviewItems = previewItems.slice(0, 2);
            const extraPreviewCount = Math.max(0, previewItems.length - 2);

            // Full badges shown when row is expanded
            const expandedItems = groupType === 'failed'
              ? entry.failedItems
              : (groupType === 'pending' ? entry.pendingItems : entry.itemStates);

            return `
              <div class="mem-student-row-wrap ${isExpanded ? 'bg-stone-50/60' : ''}">
                <button
                  type="button"
                  class="btn-mem-log-row w-full px-3.5 sm:px-4 py-3 text-right hover:bg-stone-50/90 active:bg-stone-100/70 transition-colors cursor-pointer block space-y-1.5"
                  data-student-id="${Utils.escapeHtml(sid)}"
                  aria-expanded="${isExpanded ? 'true' : 'false'}"
                  title="انقر لعرض تفاصيل المتون"
                >
                  <!-- Line 1: Full Student Name (wraps if needed) + "6/7" & chevron -->
                  <div class="flex items-start justify-between gap-2.5">
                    <span class="text-xs sm:text-sm font-bold text-slate-900 leading-snug break-words flex-1 min-w-0">
                      ${Utils.escapeHtml(entry.student.name || '')}
                    </span>
                    <div class="flex items-center gap-1.5 shrink-0 pt-0.5">
                      <span class="text-xs font-extrabold text-slate-700 tabular-nums">
                        <bdi dir="ltr">${entry.passedCount}/${entry.totalItems}</bdi>
                      </span>
                      <svg class="w-3.5 h-3.5 text-stone-400 shrink-0 transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
                      </svg>
                    </div>
                  </div>

                  <!-- Line 2: Full Mahad Name + 7 Colored Dots -->
                  <div class="flex items-center justify-between gap-2.5">
                    <span class="text-[11px] font-medium text-stone-500 leading-snug break-words flex-1 min-w-0">
                      ${Utils.escapeHtml(entry.student.mahadName || 'غير محدد')}
                    </span>
                    <div class="flex items-center gap-1 shrink-0" aria-label="حالة المتون السبعة">
                      ${renderDots(entry.itemStates)}
                    </div>
                  </div>

                  <!-- Collapsed Badges Preview (first 2 + "+N") -->
                  ${!isExpanded && visiblePreviewItems.length > 0 ? `
                    <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
                      ${visiblePreviewItems.map(renderMatnBadge).join('')}
                      ${extraPreviewCount > 0 ? `
                        <span class="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-bold bg-stone-100 text-stone-600 border border-stone-200 tabular-nums leading-snug">
                          +<bdi dir="ltr">${extraPreviewCount}</bdi>
                        </span>
                      ` : ''}
                    </div>
                  ` : ''}
                </button>

                ${isExpanded ? `
                  <div class="px-3.5 sm:px-4 pb-3 pt-2 bg-stone-50/80 border-t border-stone-100 space-y-2.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      ${expandedItems.map(renderMatnBadge).join('')}
                    </div>
                    <div class="flex items-center justify-end pt-1 border-t border-stone-200/60">
                      <button
                        type="button"
                        class="btn-mem-log-edit-student inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-blue-900 bg-white border border-stone-200 hover:bg-blue-50/60 hover:border-blue-300 transition-colors cursor-pointer shrink-0"
                        data-student-id="${Utils.escapeHtml(sid)}"
                      >
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                        <span>${canEdit ? 'تعديل السجل' : 'عرض السجل'}</span>
                      </button>
                    </div>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `;
    };

    const cards = [
      {
        key: 'passed',
        title: 'مجتاز كاملاً',
        symbol: '✓',
        entries: filteredPassed,
        borderCls: 'border-emerald-200/90',
        headerBgCls: 'bg-emerald-50/60 hover:bg-emerald-50/95',
        iconCls: 'bg-emerald-100 text-emerald-700',
        titleCls: 'text-emerald-950',
        countCls: 'text-emerald-800 bg-emerald-100/80',
        chevronCls: 'text-emerald-700',
        bodyHtml: () => renderGroupRows(filteredPassed, 'passed', 'لا يوجد طلاب مجتازون كاملاً حالياً.')
      },
      {
        key: 'failed',
        title: 'غير مجتاز',
        symbol: '✕',
        entries: filteredFailed,
        borderCls: 'border-rose-200/90',
        headerBgCls: 'bg-rose-50/55 hover:bg-rose-50/90',
        iconCls: 'bg-rose-100 text-rose-700',
        titleCls: 'text-rose-950',
        countCls: 'text-rose-800 bg-rose-100/80',
        chevronCls: 'text-rose-700',
        bodyHtml: () => renderGroupRows(filteredFailed, 'failed', 'لا يوجد طلاب غير مجتازين حالياً.')
      },
      {
        key: 'pending',
        title: 'لم يُرصد',
        symbol: '○',
        entries: filteredPending,
        borderCls: 'border-stone-200',
        headerBgCls: 'bg-stone-100/70 hover:bg-stone-100',
        iconCls: 'bg-white border border-dashed border-stone-300 text-stone-500',
        titleCls: 'text-slate-900',
        countCls: 'text-slate-700 bg-white border border-stone-200',
        chevronCls: 'text-stone-500',
        bodyHtml: () => renderGroupRows(filteredPending, 'pending', 'لا يوجد طلاب بانتظار الرصد حالياً.')
      }
    ];

    const visibleCards = hasActiveFilter
      ? cards.filter(c => c.entries.length > 0)
      : cards;

    return `
      <div class="p-3 sm:p-4 bg-stone-50/45 space-y-2.5">
        ${visibleCards.map(card => {
          const isOpen = hasActiveFilter ? true : Boolean(this.memorizationOpenCards[card.key]);
          return `
            <div class="rounded-2xl border ${card.borderCls} bg-white overflow-hidden shadow-2xs">
              <button
                type="button"
                class="btn-mem-card-toggle w-full px-3.5 sm:px-4 py-3 min-h-[52px] ${card.headerBgCls} transition-colors flex items-center justify-between gap-2.5 text-right cursor-pointer"
                data-mem-card="${card.key}"
                aria-expanded="${isOpen ? 'true' : 'false'}"
              >
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="w-7 h-7 rounded-full ${card.iconCls} flex items-center justify-center text-xs font-black shrink-0" aria-hidden="true">${card.symbol}</span>
                  <span class="text-xs sm:text-sm font-black ${card.titleCls} truncate">${card.title}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="px-2 py-0.5 rounded-lg text-xs font-black tabular-nums ${card.countCls}">
                    <bdi dir="ltr">${card.entries.length}</bdi>
                  </span>
                  <svg class="w-4 h-4 ${card.chevronCls} shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
                  </svg>
                </div>
              </button>

              ${isOpen ? `
                <div class="border-t border-stone-100">
                  ${card.bodyHtml()}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  },

  /**
   * Render full «سجل إنجاز المحفوظ» card inside «أرشيف التكاليف»
   */
  getMemorizationAchievementHtml() {
    const memData = this.getMemorizationAchievementData(this.assignmentsBreakdownMahadFilter);
    const itemFilter = this.memorizationLogItemFilter || 'all';
    const hasItemFilter = itemFilter !== 'all' && memData.items.some(it => it.id === itemFilter);
    const searchVal = String(this.memorizationLogSearch || '');
    const isMostMissing = this.memorizationSortOrder === 'most_missing';
    const isLoading = Boolean(this._achievementRecordsLoading && memData.passedCount === 0 && memData.failedCount === 0);

    return `
      <section id="section-memorization-achievement-log" class="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-2xs">
        <!-- Header, Pass Percentage & 3-Color Progress Bar -->
        <div class="p-4 sm:p-5 space-y-3">
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-8 h-8 rounded-full bg-slate-100 text-blue-950 flex items-center justify-center shrink-0" aria-hidden="true">
                ${AssignmentService.getTypeIconSvg('محفوظ', 'w-4 h-4')}
              </span>
              <h4 class="text-sm sm:text-base font-black text-slate-900 tracking-tight truncate">سجل إنجاز المحفوظ</h4>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              ${isLoading ? `<span class="text-[11px] font-semibold text-stone-400 whitespace-nowrap">جارٍ التحديث...</span>` : ''}
              <span class="text-xs font-semibold text-stone-500 tabular-nums whitespace-nowrap">
                نسبة الاجتياز <strong class="font-black text-slate-900"><bdi dir="ltr">${memData.completionPct}%</bdi></strong>
              </span>
            </div>
          </div>

          <!-- 3-Color Progress Bar (Green: Passed / Red: Failed / Gray: Pending) -->
          <div class="w-full h-2 bg-stone-100 rounded-full overflow-hidden flex" role="img" aria-label="توزيع الطلاب: ${memData.passedCount} مجتاز كاملاً، ${memData.failedCount} غير مجتاز، ${memData.pendingCount} لم يُرصد">
            ${memData.barPassedPct > 0 ? `<div class="h-full bg-emerald-500 transition-all duration-300" style="width: ${memData.barPassedPct}%" title="مجتاز كاملاً: ${memData.passedCount}"></div>` : ''}
            ${memData.barFailedPct > 0 ? `<div class="h-full bg-rose-500 transition-all duration-300" style="width: ${memData.barFailedPct}%" title="غير مجتاز: ${memData.failedCount}"></div>` : ''}
            ${memData.barPendingPct > 0 ? `<div class="h-full bg-stone-300 transition-all duration-300" style="width: ${memData.barPendingPct}%" title="لم يُرصد: ${memData.pendingCount}"></div>` : ''}
          </div>
        </div>

        <!-- Search + 7 Horizontal Scrollable Matn Filter Chips -->
        <div class="py-3 bg-stone-50/70 border-y border-stone-200/80 space-y-2.5">
          <div class="px-3.5 sm:px-5">
            <div class="relative">
              <input
                type="search"
                id="mem-log-search"
                value="${Utils.escapeHtml(searchVal)}"
                placeholder="ابحث باسم الطالب أو المتن..."
                class="w-full min-h-[38px] pr-9 pl-8 py-1.5 text-xs sm:text-sm rounded-xl bg-white border border-stone-200 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15 focus:outline-hidden text-slate-900 font-medium"
              />
              <span class="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/></svg>
              </span>
              <button
                type="button"
                id="mem-log-search-clear"
                class="${searchVal ? '' : 'hidden'} absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-xs font-bold text-stone-500 hover:text-slate-900 rounded-md cursor-pointer"
                aria-label="مسح البحث"
              >✕</button>
            </div>
          </div>

          <!-- 7 Horizontal Scrollable Matn Filter Chips (RTL start-aligned with padding-inline-start) -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2 px-4 sm:px-5">
              <span class="text-[11px] font-semibold text-stone-500">تصفية بالمتن الناقص</span>
              ${hasItemFilter ? `
                <button
                  type="button"
                  id="btn-mem-clear-item-filter"
                  class="text-[11px] font-extrabold text-blue-900 hover:underline cursor-pointer"
                >إلغاء الفلتر</button>
              ` : ''}
            </div>

            <div
              id="mem-item-chips-strip"
              dir="rtl"
              class="flex items-center gap-1.5 overflow-x-auto no-scrollbar ps-4 pe-4 sm:ps-5 sm:pe-5 pb-0.5 scroll-ps-4"
              role="group"
              aria-label="تصفية بالمتن الناقص"
            >
              ${memData.items.map(it => {
                const isSelected = itemFilter === it.id;
                const count = memData.missingCountByItemId[it.id] || 0;
                return `
                  <button
                    type="button"
                    data-item-id="${Utils.escapeHtml(it.id)}"
                    aria-pressed="${isSelected ? 'true' : 'false'}"
                    class="btn-mem-item-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-950 text-white border border-blue-950 shadow-2xs'
                        : 'bg-white text-slate-700 border border-stone-200 hover:border-stone-300'
                    }"
                  >
                    <span>${Utils.escapeHtml(it.title)}</span>
                    <span class="text-[11px] font-extrabold tabular-nums px-1.5 py-0.5 rounded-md leading-none ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-stone-100 text-stone-600'
                    }"><bdi dir="ltr">${count}</bdi></span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <!-- Separated Legend Row & Sort Toggle Row -->
        <div class="px-3.5 sm:px-5 py-2.5 bg-white border-b border-stone-100 space-y-2">
          <!-- Row 1: Color Legend -->
          <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold text-stone-500">
            <span class="inline-flex items-center gap-1 text-emerald-700 font-bold"><span aria-hidden="true">✓</span> مجتاز</span>
            <span class="text-stone-300" aria-hidden="true">·</span>
            <span class="inline-flex items-center gap-1 text-rose-700 font-bold"><span aria-hidden="true">✕</span> غير مجتاز</span>
            <span class="text-stone-300" aria-hidden="true">·</span>
            <span class="inline-flex items-center gap-1 text-stone-500 font-bold"><span aria-hidden="true">○</span> لم يُرصد</span>
          </div>

          <!-- Row 2: Interactive Sort Toggle Button -->
          <div class="flex items-center justify-start">
            <button
              type="button"
              id="btn-mem-sort-toggle"
              class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-stone-50 hover:bg-stone-100 border border-stone-200 text-[11px] font-bold text-slate-700 transition-colors cursor-pointer"
              title="انقر لتبديل الترتيب بين الأقل نقصاً والأكثر نقصاً"
            >
              <svg class="w-3.5 h-3.5 text-stone-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4"/>
              </svg>
              <span>الترتيب: <strong id="mem-sort-toggle-label" class="font-extrabold text-slate-900">${isMostMissing ? 'الأكثر نقصاً' : 'الأقل نقصاً'}</strong></span>
            </button>
          </div>
        </div>

        <!-- 3 Collapsible Cards Body -->
        <div id="mem-log-body-slot">
          ${this.getMemorizationAchievementBodyHtml(memData)}
        </div>
      </section>
    `;
  },

  /**
   * Render Archive view («أرشيف التكاليف») — Mahad filter + «سجل إنجاز المحفوظ»
   */
  getAssignmentsBreakdownHtml() {
    const mahaden = this.cachedMahaden || [];
    const selectedMahadId = this.assignmentsBreakdownMahadFilter || 'all';
    const isMahadFiltered = selectedMahadId !== 'all' && mahaden.some(m => m.id === selectedMahadId);
    const activeMahad = isMahadFiltered ? mahaden.find(m => m.id === selectedMahadId) : null;
    const filteredStudentCount = (this.cachedAggregates || []).filter(a => !isMahadFiltered || a?.student?.mahadId === selectedMahadId).length;

    return `
      <div id="section-assignments-in-numbers" class="space-y-3.5">
        <!-- Mahad Filter Bar -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 bg-white border border-stone-200 rounded-xl px-3 min-h-[40px] shadow-2xs flex-1 sm:flex-initial">
            <label for="asg-breakdown-mahad-filter" class="text-xs font-semibold text-stone-500 shrink-0">المحضن:</label>
            <select id="asg-breakdown-mahad-filter" class="bg-transparent text-xs font-bold text-slate-800 focus:outline-hidden cursor-pointer flex-1 sm:flex-initial">
              <option value="all" ${!isMahadFiltered ? 'selected' : ''}>كافة المحاضن (الكل)</option>
              ${mahaden.map(m => `
                <option value="${m.id}" ${selectedMahadId === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>
              `).join('')}
            </select>
          </div>

          ${isMahadFiltered ? `
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-blue-900 tabular-nums whitespace-nowrap">
                ${Utils.escapeHtml(activeMahad?.name || '')} · ${filteredStudentCount} طالب
              </span>
              <button id="btn-asg-breakdown-clear-filter" type="button" class="text-xs text-blue-700 hover:text-blue-950 font-bold underline cursor-pointer px-1 whitespace-nowrap">
                إلغاء التصفية
              </button>
            </div>
          ` : ''}
        </div>

        ${this.getMemorizationAchievementHtml()}
      </div>
    `;
  },

  /**
   * Wire interactive handlers inside «سجل إنجاز المحفوظ» body:
   * - Collapsible card headers (مجتاز كاملاً / غير مجتاز / لم يُرصد)
   * - Expandable student rows (مجتاز كاملاً / لم يُرصد)
   * - Edit/view student achievement modal buttons
   */
  _wireMemorizationLogRows(scopeEl, rootContent, onRefreshBody) {
    const canEdit = !this.isMahadPortalMode;
    const expandedSet = this.memorizationExpandedStudentIds instanceof Set
      ? this.memorizationExpandedStudentIds
      : (this.memorizationExpandedStudentIds = new Set());
    if (!this.memorizationOpenCards || typeof this.memorizationOpenCards !== 'object') {
      this.memorizationOpenCards = { passed: false, failed: false, pending: false };
    }

    scopeEl.querySelectorAll('.btn-mem-card-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const cardKey = btn.dataset.memCard;
        if (!cardKey) return;
        this.memorizationOpenCards[cardKey] = !this.memorizationOpenCards[cardKey];
        if (typeof onRefreshBody === 'function') {
          onRefreshBody();
        }
      });
    });

    scopeEl.querySelectorAll('.btn-mem-log-row').forEach(btn => {
      btn.addEventListener('click', () => {
        const studentId = btn.dataset.studentId;
        if (!studentId) return;
        if (expandedSet.has(studentId)) {
          expandedSet.delete(studentId);
        } else {
          expandedSet.add(studentId);
        }
        if (typeof onRefreshBody === 'function') {
          onRefreshBody();
        }
      });
    });

    scopeEl.querySelectorAll('.btn-mem-log-edit-student').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const studentId = btn.dataset.studentId;
        if (!studentId) return;
        const agg = (this.cachedAggregates || []).find(a => a?.student?.id === studentId);
        if (!agg?.student) return;
        const currentRec = (this.cachedAchievementRecordsMap instanceof Map && this.cachedAchievementRecordsMap.get(studentId))
          || AchievementService.getCachedRecord(studentId);

        this.openStudentAchievementModal(agg.student, currentRec, canEdit, (updatedRec) => {
          if (!(this.cachedAchievementRecordsMap instanceof Map)) {
            this.cachedAchievementRecordsMap = new Map();
          }
          this.cachedAchievementRecordsMap.set(studentId, updatedRec);
          this.renderAssignmentsBreakdown(rootContent || scopeEl);
        });
      });
    });
  },

  /**
   * Standalone view for Archive tab («أرشيف التكاليف»)
   */
  renderAssignmentsBreakdown(content) {
    content.innerHTML = `
      <div class="space-y-4">
        ${this.getAssignmentsBreakdownHtml()}
      </div>
    `;

    // Ensure fresh achievement records if they haven't been loaded from Firestore yet
    if (!this._achievementRecordsFetchedAt && !this._achievementRecordsLoading) {
      this._achievementRecordsLoading = true;
      AchievementService.getAllStudentRecords()
        .then(map => {
          this._achievementRecordsFetchedAt = Date.now();
          this._achievementRecordsLoading = false;
          if (map instanceof Map) {
            this.cachedAchievementRecordsMap = map;
          }
          if (content.isConnected && this.activeTab === 'assignments_breakdown') {
            this.renderAssignmentsBreakdown(content);
          }
        })
        .catch(() => {
          this._achievementRecordsLoading = false;
        });
    }

    // Hook Mahad Filter Dropdown & Clear Button
    content.querySelector('#asg-breakdown-mahad-filter')?.addEventListener('change', (e) => {
      this.assignmentsBreakdownMahadFilter = e.target.value || 'all';
      this.renderAssignmentsBreakdown(content);
    });

    content.querySelector('#btn-asg-breakdown-clear-filter')?.addEventListener('click', () => {
      this.assignmentsBreakdownMahadFilter = 'all';
      this.renderAssignmentsBreakdown(content);
    });

    // In-place body refresh helper (preserves search focus and scroll position)
    const searchInput = content.querySelector('#mem-log-search');
    const searchClearBtn = content.querySelector('#mem-log-search-clear');
    const bodySlot = content.querySelector('#mem-log-body-slot');
    const refreshMemBodyOnly = () => {
      if (!bodySlot) return;
      const memData = this.getMemorizationAchievementData(this.assignmentsBreakdownMahadFilter);
      bodySlot.innerHTML = this.getMemorizationAchievementBodyHtml(memData);
      this._wireMemorizationLogRows(bodySlot, content, refreshMemBodyOnly);
    };

    searchInput?.addEventListener('input', (e) => {
      this.memorizationLogSearch = e.target.value || '';
      if (searchClearBtn) {
        searchClearBtn.classList.toggle('hidden', !this.memorizationLogSearch);
      }
      refreshMemBodyOnly();
    });

    searchClearBtn?.addEventListener('click', () => {
      this.memorizationLogSearch = '';
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      searchClearBtn.classList.add('hidden');
      refreshMemBodyOnly();
    });

    // Hook 7 horizontal Matn filter chips + Clear filter button
    content.querySelectorAll('.btn-mem-item-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextItemId = btn.dataset.itemId || 'all';
        this.memorizationLogItemFilter = (this.memorizationLogItemFilter === nextItemId) ? 'all' : nextItemId;
        this.renderAssignmentsBreakdown(content);
      });
    });

    content.querySelector('#btn-mem-clear-item-filter')?.addEventListener('click', () => {
      this.memorizationLogItemFilter = 'all';
      this.renderAssignmentsBreakdown(content);
    });

    // Hook Sort Toggle Button («الأقل نقصاً» / «الأكثر نقصاً»)
    content.querySelector('#btn-mem-sort-toggle')?.addEventListener('click', () => {
      this.memorizationSortOrder = (this.memorizationSortOrder === 'most_missing')
        ? 'least_missing'
        : 'most_missing';
      const labelEl = content.querySelector('#mem-sort-toggle-label');
      if (labelEl) {
        labelEl.textContent = this.memorizationSortOrder === 'most_missing'
          ? 'الأكثر نقصاً'
          : 'الأقل نقصاً';
      }
      refreshMemBodyOnly();
    });

    // Ensure RTL horizontal matn chips strip always starts cleanly at the first chip
    const chipsStrip = content.querySelector('#mem-item-chips-strip');
    if (chipsStrip) {
      requestAnimationFrame(() => {
        if (!chipsStrip.isConnected) return;
        const selectedChip = chipsStrip.querySelector('.btn-mem-item-chip[aria-pressed="true"]');
        if (selectedChip) {
          selectedChip.scrollIntoView({ behavior: 'auto', inline: 'nearest', block: 'nearest' });
        } else {
          chipsStrip.scrollLeft = 0;
          const firstChip = chipsStrip.querySelector('.btn-mem-item-chip');
          if (firstChip) {
            const stripRect = chipsStrip.getBoundingClientRect();
            const firstRect = firstChip.getBoundingClientRect();
            if (firstRect.right > stripRect.right + 1) {
              chipsStrip.scrollLeft = chipsStrip.scrollWidth;
            }
          }
        }
      });
    }

    // Hook collapsible cards, student rows & edit buttons
    if (bodySlot) {
      this._wireMemorizationLogRows(bodySlot, content, refreshMemBodyOnly);
    }
  },

  /**
   * Helper to evaluate whether a student triggers a dynamic smart absence alert
   * Adapts automatically as the total number of sessions increases over months.
   */
  evaluateStudentAbsenceAlert(item, mode = '20') {
    const metrics = this.cachedCohortAttendanceMetrics || { cohortTotalSessions: 1, cohortAvgAbsences: 0 };
    const cohortSessions = Math.max(metrics.cohortTotalSessions, 1);
    const cohortAvgAbs = metrics.cohortAvgAbsences || 0;
    const absCount = item.attendance?.absentCount || 0;

    if (absCount === 0) {
      return { isAlert: false, severity: 'none', absCount: 0, personalPct: 0, ratioToAvg: 0, cohortSessions, cohortAvgAbs };
    }

    const personalPct = Math.round((absCount / cohortSessions) * 100);
    const ratioToAvg = cohortAvgAbs > 0 ? Number((absCount / cohortAvgAbs).toFixed(1)) : 0;

    let isAlert = false;
    let severity = 'low'; // 'critical' | 'warning' | 'low' | 'none'

    if (mode === 'double_avg') {
      isAlert = (cohortAvgAbs >= 0.8) ? (absCount >= cohortAvgAbs * 2 && absCount >= 2) : (absCount >= 3);
    } else if (mode === 'fixed_3') {
      isAlert = absCount >= 3;
    } else {
      const pctThreshold = Number(mode) || 20;
      // Triggers if student's absence percentage reaches threshold (with at least 2 absences)
      // OR if absences >= 2x cohort average (with at least 2 absences)
      const exceedsPct = personalPct >= pctThreshold && absCount >= 2;
      const exceedsDoubleAvg = cohortAvgAbs >= 1.0 && absCount >= (cohortAvgAbs * 2) && absCount >= 2;
      isAlert = exceedsPct || exceedsDoubleAvg;
    }

    if (personalPct >= 30 || ratioToAvg >= 2.5 || absCount >= 6) {
      severity = 'critical';
    } else if (personalPct >= 20 || ratioToAvg >= 1.8 || absCount >= 3) {
      severity = 'warning';
    } else {
      severity = 'low';
    }

    return {
      isAlert,
      severity,
      absCount,
      personalPct,
      ratioToAvg,
      cohortSessions,
      cohortAvgAbs
    };
  },

  /**
   * Update Follow-up prominent banner card (General Supervisor) and optional tab badge
   */
  updateFollowUpBadge() {
    const allAggregates = this.cachedAggregates || [];
    const threshold = this.lowProgressThreshold || 20;
    const mode = this.absenceAlertMode || '20';
    const hasCohortProgress = allAggregates.some(item => item.stats.totalEarnedPoints > 0);

    let count = 0;
    allAggregates.forEach(item => {
      const evalRes = this.evaluateStudentAbsenceAlert(item, mode);
      const isLowProg = hasCohortProgress && (item.stats.overallPercentage < threshold);
      if (evalRes.isAlert || isLowProg) count++;
    });

    const badgeEl = document.getElementById('sup-follow-up-badge');
    if (badgeEl) {
      if (count > 0) {
        badgeEl.textContent = `${count}`;
        badgeEl.style.display = 'inline-block';
      } else {
        badgeEl.style.display = 'none';
      }
    }

    const cardEl = document.getElementById('sup-followup-card');
    if (!cardEl) return;

    if (count > 0) {
      const isOpen = Boolean(this.followUpExpanded);
      cardEl.className = 'rounded-2xl border border-amber-200/90 bg-amber-50/95 px-4 py-3.5 shadow-2xs transition-colors';
      cardEl.innerHTML = `
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-9 h-9 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
            </span>
            <div class="min-w-0">
              <h3 class="text-sm sm:text-base font-black text-amber-950 leading-snug tabular-nums">
                يحتاج متابعة (<bdi dir="ltr" class="font-mono">${count}</bdi>)
              </h3>
            </div>
          </div>

          <button type="button" id="sup-followup-open-btn" aria-expanded="${isOpen ? 'true' : 'false'}" class="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold text-amber-950 bg-white hover:bg-amber-100/70 border border-amber-300/90 shadow-2xs transition-colors cursor-pointer shrink-0 whitespace-nowrap">
            ${isOpen ? 'إغلاق القائمة' : 'عرض القائمة'}
          </button>
        </div>
      `;

      cardEl.querySelector('#sup-followup-open-btn')?.addEventListener('click', () => {
        this.followUpExpanded = !this.followUpExpanded;
        const btn = cardEl.querySelector('#sup-followup-open-btn');
        if (btn) {
          btn.textContent = this.followUpExpanded ? 'إغلاق القائمة' : 'عرض القائمة';
          btn.setAttribute('aria-expanded', this.followUpExpanded ? 'true' : 'false');
        }
        const drawer = document.getElementById('sup-followup-drawer');
        if (drawer) {
          if (this.followUpExpanded) {
            drawer.classList.remove('hidden');
            this.renderFollowUp(drawer);
          } else {
            drawer.classList.add('hidden');
            drawer.innerHTML = '';
          }
        }
      });
    } else {
      this.followUpExpanded = false;
      const drawer = document.getElementById('sup-followup-drawer');
      if (drawer) {
        drawer.classList.add('hidden');
        drawer.innerHTML = '';
      }
      cardEl.className = 'rounded-2xl border border-stone-200/90 bg-stone-50 px-4 py-3.5 transition-colors';
      cardEl.innerHTML = `
        <div class="flex items-center gap-2.5">
          <span class="w-8 h-8 rounded-full bg-stone-200/75 text-stone-500 flex items-center justify-center shrink-0" aria-hidden="true">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>
          </span>
          <span class="text-xs sm:text-sm font-bold text-stone-600">لا أحد يحتاج متابعة ✓</span>
        </div>
      `;
    }
  },

  /**
   * 3. Combined Follow-Up Section (يحتاج متابعة)
   * Scalable dynamic follow-up: benchmarking against total cohort sessions and peer averages.
   */
  renderFollowUp(content) {
    const allAggregates = this.cachedAggregates || [];
    const threshold = this.lowProgressThreshold || 20;
    const mode = this.absenceAlertMode || '20';
    const subFilter = this.followUpSubFilter || 'all'; // 'all' | 'absent' | 'low_progress'

    // Check if the cohort has recorded activity
    const hasCohortProgress = allAggregates.some(item => item.stats.totalEarnedPoints > 0);

    // Evaluate each student dynamically
    const studentEvaluations = new Map();
    allAggregates.forEach(item => {
      studentEvaluations.set(item.student.id, this.evaluateStudentAbsenceAlert(item, mode));
    });

    // Smart Absent Filter: Only students whose dynamic evaluation is an alert
    const absentStudents = allAggregates
      .filter(item => studentEvaluations.get(item.student.id)?.isAlert)
      .sort((a, b) => (b.attendance.absentCount || 0) - (a.attendance.absentCount || 0));

    const lowProgressStudents = hasCohortProgress 
      ? allAggregates
          .filter(item => item.stats.overallPercentage < threshold)
          .sort((a, b) => a.stats.overallPercentage - b.stats.overallPercentage)
      : [];

    // Combine unique students needing genuine follow-up
    const followUpMap = new Map();
    allAggregates.forEach(item => {
      const evalRes = studentEvaluations.get(item.student.id);
      const isAbsentAlert = evalRes?.isAlert;
      const isLowProg = hasCohortProgress && (item.stats.overallPercentage < threshold);
      if (isAbsentAlert || isLowProg) {
        followUpMap.set(item.student.id, {
          ...item,
          evalRes,
          isAbsentAlert,
          isLowProg,
          riskScore: ((evalRes?.personalPct || 0) * 1.5) + ((evalRes?.ratioToAvg || 0) * 20) + (100 - item.stats.overallPercentage)
        });
      }
    });

    const allFollowUpList = Array.from(followUpMap.values());
    allFollowUpList.sort((a, b) => b.riskScore - a.riskScore);

    // Update tab badge count
    this.updateFollowUpBadge();

    // Helpers to render desktop table and mobile cards
    const renderTable = (items, type) => {
      if (!items || items.length === 0) return '';
      const isAbsentType = type === 'critical_absence';

      return `
        <div class="hidden md:block overflow-x-auto rounded-xl border border-stone-200">
          <table class="w-full text-right text-xs">
            <thead class="bg-stone-50 text-stone-500 border-b border-stone-200 select-none">
              <tr>
                <th class="py-2.5 px-3 font-semibold">الطالب</th>
                <th class="py-2.5 px-3 font-semibold">المحضن</th>
                <th class="py-2.5 px-3 font-semibold">الغياب</th>
                <th class="py-2.5 px-3 font-semibold">الحضور</th>
                <th class="py-2.5 px-3 font-semibold">الإنجاز</th>
                <th class="py-2.5 px-2 text-center w-8"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-stone-100 bg-white">
              ${items.map(item => {
                const st = item.student;
                const att = item.attendance || {};
                const s = item.stats || {};
                const absCount = att.absentCount || 0;
                const evalRes = studentEvaluations.get(st.id) || this.evaluateStudentAbsenceAlert(item, mode);
                const cohortSessions = evalRes.cohortSessions || 1;
                const progPct = s.overallPercentage || 0;
                const hasNoProgress = progPct === 0;

                // In low_progress: if student hasn't completed anything (0%), dot is RED; otherwise AMBER.
                // In critical_absence: dot is always RED.
                const rowDotColor = isAbsentType 
                  ? 'bg-red-600' 
                  : (hasNoProgress ? 'bg-red-600' : 'bg-amber-500');

                // Absence Cell
                let absCell = '<span class="text-stone-300">—</span>';
                if (absCount > 0) {
                  const tooltipText = evalRes.ratioToAvg >= 1.5 
                    ? `${evalRes.ratioToAvg}× متوسط غياب الدفعة (${evalRes.personalPct}% من اللقاءات)`
                    : `${evalRes.personalPct}% من اللقاءات المنعقدة`;
                  const colorClass = isAbsentType ? 'text-red-700 font-bold' : 'text-stone-600 font-medium';
                  absCell = `
                    <span class="${colorClass} inline-flex items-center gap-1">
                      <span>غائب ${absCount} من ${cohortSessions}</span>
                      <span class="cursor-help text-stone-400 hover:text-stone-600 text-[11px] select-none" title="${tooltipText}">ⓘ</span>
                    </span>
                  `;
                }

                // Attendance Cell (hide if 0)
                const presCount = att.presentCount || 0;
                const presCell = presCount > 0 
                  ? `<span class="text-stone-600 font-medium">${presCount} ${presCount === 1 ? 'لقاء' : 'لقاءات'}</span>`
                  : '<span class="text-stone-300">—</span>';

                // Progress Cell (only percentage, no points; red for 0% in low_progress)
                let progCell = '<span class="text-stone-300">—</span>';
                if (!isAbsentType) {
                  if (hasNoProgress) {
                    progCell = '<span class="text-red-600 font-bold">لم يُنجز شيئاً (0%)</span>';
                  } else {
                    progCell = `<span class="text-amber-800 font-bold">${progPct}%</span>`;
                  }
                } else if (progPct > 0) {
                  progCell = `<span class="text-stone-600 font-medium">${progPct}%</span>`;
                }

                return `
                  <tr class="student-follow-row hover:bg-stone-50 cursor-pointer transition-colors group select-none" data-student-id="${st.id}">
                    <td class="py-3 px-3">
                      <div class="flex items-center gap-2">
                        <span class="w-2 h-2 rounded-full ${rowDotColor} shrink-0"></span>
                        <span class="font-bold text-slate-900 text-sm group-hover:text-blue-900 transition-colors">${Utils.escapeHtml(st.name)}</span>
                      </div>
                    </td>
                    <td class="py-3 px-3 text-stone-500 text-xs font-normal">
                      ${Utils.escapeHtml(st.mahadName || 'المحضن')}
                    </td>
                    <td class="py-3 px-3">${absCell}</td>
                    <td class="py-3 px-3">${presCell}</td>
                    <td class="py-3 px-3">${progCell}</td>
                    <td class="py-3 px-2 text-center text-stone-400 group-hover:text-stone-700 font-bold text-base transition-colors">
                      ‹
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    };

    const renderMobileCards = (items, type) => {
      if (!items || items.length === 0) return '';
      const isAbsentType = type === 'critical_absence';

      return `
        <div class="md:hidden space-y-2">
          ${items.map(item => {
            const st = item.student;
            const att = item.attendance || {};
            const s = item.stats || {};
            const absCount = att.absentCount || 0;
            const evalRes = studentEvaluations.get(st.id) || this.evaluateStudentAbsenceAlert(item, mode);
            const cohortSessions = evalRes.cohortSessions || 1;
            const presCount = att.presentCount || 0;
            const progPct = s.overallPercentage || 0;
            const hasNoProgress = progPct === 0;

            const rowDotColor = isAbsentType 
              ? 'bg-red-600' 
              : (hasNoProgress ? 'bg-red-600' : 'bg-amber-500');

            const tooltipText = evalRes.ratioToAvg >= 1.5 
              ? `${evalRes.ratioToAvg}× متوسط غياب الدفعة (${evalRes.personalPct}% من اللقاءات)`
              : `${evalRes.personalPct}% من اللقاءات المنعقدة`;

            let absMobile = '';
            if (absCount > 0) {
              const colorClass = isAbsentType ? 'text-red-700 font-bold' : 'text-stone-600';
              absMobile = `
                <span class="${colorClass} inline-flex items-center gap-1">
                  <span>غائب ${absCount} من ${cohortSessions}</span>
                  <span class="cursor-help text-stone-400 hover:text-stone-600 text-[11px] select-none" title="${tooltipText}">ⓘ</span>
                </span>
              `;
            }

            const presMobile = presCount > 0 ? `<span class="text-stone-600">حضور ${presCount}</span>` : '';
            
            let progMobile = '';
            if (!isAbsentType) {
              if (hasNoProgress) {
                progMobile = '<span class="text-red-600 font-bold">لم يُنجز شيئاً (0%)</span>';
              } else {
                progMobile = `<span class="text-amber-800 font-bold">إنجاز ${progPct}%</span>`;
              }
            } else if (progPct > 0) {
              progMobile = `<span class="text-stone-600">إنجاز ${progPct}%</span>`;
            }

            return `
              <div class="student-follow-row p-3 rounded-xl border border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50 cursor-pointer transition-all shadow-2xs group" data-student-id="${st.id}">
                <!-- Line 1: Student + Mahad + Arrow ‹ -->
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="w-2 h-2 rounded-full ${rowDotColor} shrink-0"></span>
                    <span class="text-xs sm:text-sm font-bold text-slate-900 truncate group-hover:text-blue-900">${Utils.escapeHtml(st.name)}</span>
                    <span class="text-[11px] text-stone-500 font-normal shrink-0">· ${Utils.escapeHtml(st.mahadName || 'المحضن')}</span>
                  </div>
                  <span class="text-stone-400 group-hover:text-stone-700 font-bold text-sm shrink-0">‹</span>
                </div>

                <!-- Line 2: Absence + Presence (if >0) + Achievement (if >0) -->
                <div class="flex items-center gap-2.5 text-xs mt-1.5 pt-1.5 border-t border-stone-100 flex-wrap">
                  ${absMobile}
                  ${absMobile && presMobile ? '<span class="text-stone-300">·</span>' : ''}
                  ${presMobile}
                  ${(absMobile || presMobile) && progMobile ? '<span class="text-stone-300">·</span>' : ''}
                  ${progMobile}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    };

    content.innerHTML = `
      <div class="space-y-6">
        <!-- القسم الأول: سجل الطلاب المحتاجين للمتابعة -->
        <div class="card p-5 sm:p-6 rounded-2xl border border-stone-200 bg-white space-y-5">
          <!-- Section Header -->
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-stone-100">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-base sm:text-lg font-bold text-slate-900">سجل الطلاب المحتاجين للمتابعة</h3>
                ${allFollowUpList.length > 0 ? `
                  <span class="text-xs font-bold text-stone-700 bg-stone-100 border border-stone-200 px-2.5 py-0.5 rounded-full shadow-2xs">
                    ${allFollowUpList.length} ${allFollowUpList.length === 1 ? 'حالة تحتاج متابعة' : 'حالات تحتاج متابعة'}
                  </span>
                ` : `
                  <span class="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full shadow-2xs flex items-center gap-1">
                    <span>✓</span>
                    <span>لا توجد حالات تحتاج متابعة</span>
                  </span>
                `}
              </div>
              <p class="text-xs text-stone-500 mt-1">نظام ذكي وديناميكي يقيّم غياب الطلاب بمقارنته مع إجمالي الجلسات المنعقدة ومتوسط الدفعة.</p>
            </div>

            <!-- Low Progress Threshold Selector -->
            <div class="flex items-center gap-2 self-start md:self-auto bg-stone-50 px-3 py-1.5 rounded-xl border border-stone-200 shadow-2xs">
              <span class="text-xs text-stone-600 font-semibold flex items-center gap-1">
                <span>📉</span>
                <span>معيار تدني الإنجاز:</span>
              </span>
              <select id="sup-follow-up-threshold" class="text-xs font-bold text-slate-900 bg-white border border-stone-200 rounded-lg px-2 py-1 focus:ring-blue-900 focus:outline-hidden cursor-pointer">
                <option value="20" ${threshold === 20 ? 'selected' : ''}>أقل من 20%</option>
                <option value="30" ${threshold === 30 ? 'selected' : ''}>أقل من 30%</option>
                <option value="40" ${threshold === 40 ? 'selected' : ''}>أقل من 40%</option>
                <option value="50" ${threshold === 50 ? 'selected' : ''}>أقل من 50%</option>
                <option value="60" ${threshold === 60 ? 'selected' : ''}>أقل من 60%</option>
              </select>
            </div>
          </div>

          <!-- 3 Interactive Clickable Filter Cards + Note -->
          <div class="space-y-2">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <!-- Filter Card 1: All Follow-Up Cases -->
              <div data-filter="all" class="follow-filter-card p-4 rounded-2xl border transition-all cursor-pointer select-none ${subFilter === 'all' ? 'bg-blue-50/80 border-blue-900 shadow-xs ring-2 ring-blue-900/10' : 'bg-stone-50/80 hover:bg-white border-stone-200 hover:border-blue-300 shadow-2xs'}">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold ${subFilter === 'all' ? 'text-blue-950' : 'text-stone-600'}">إجمالي حالات المتابعة</span>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-md ${subFilter === 'all' ? 'bg-blue-900 text-white' : 'bg-stone-200 text-stone-700'}">الكل</span>
                </div>
                <div class="text-2xl font-black text-slate-900 tabular-nums mt-2">${allFollowUpList.length}</div>
                <div class="text-[11px] text-stone-500 mt-0.5">طالب بحاجة لتدخل أو خطة دعم</div>
              </div>

              <!-- Filter Card 2: Absentees -->
              <div data-filter="absent" class="follow-filter-card p-4 rounded-2xl border transition-all cursor-pointer select-none ${subFilter === 'absent' ? 'bg-red-50/80 border-red-600 shadow-xs ring-2 ring-red-600/10' : 'bg-stone-50/80 hover:bg-white border-stone-200 hover:border-red-300 shadow-2xs'}">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold ${subFilter === 'absent' ? 'text-red-950' : 'text-stone-600'}">تنبيهات الغياب المتكرر</span>
                  <div class="flex items-center gap-1.5">
                    ${absentStudents.length > 0 ? `
                      <button type="button" class="btn-copy-absent-report p-1 px-2 rounded-lg bg-white/90 hover:bg-white text-red-900 border border-red-200 font-bold text-[10px] flex items-center gap-1 shadow-2xs cursor-pointer active:scale-95" title="نسخ تقرير الغياب" onclick="event.stopPropagation();">
                        <svg class="w-3 h-3 text-red-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"/></svg>
                        <span>نسخ</span>
                      </button>
                    ` : ''}
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded-md ${subFilter === 'absent' ? 'bg-red-600 text-white' : 'bg-red-100 text-red-700'}">
                      غياب حرج
                    </span>
                  </div>
                </div>
                <div class="text-2xl font-black ${absentStudents.length > 0 ? 'text-red-600' : 'text-slate-900'} tabular-nums mt-2">${absentStudents.length}</div>
                <div class="text-[11px] text-stone-500 mt-0.5">${absentStudents.length > 0 ? `طالب تجاوزوا المعدل المقبول للغياب` : `لا توجد حالات غياب حرجة حالياً`}</div>
              </div>

              <!-- Filter Card 3: Low Progress -->
              <div data-filter="low_progress" class="follow-filter-card p-4 rounded-2xl border transition-all cursor-pointer select-none ${subFilter === 'low_progress' ? 'bg-amber-50/80 border-amber-600 shadow-xs ring-2 ring-amber-600/10' : 'bg-stone-50/80 hover:bg-white border-stone-200 hover:border-amber-300 shadow-2xs'}">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold ${subFilter === 'low_progress' ? 'text-amber-950' : 'text-stone-600'}">انخفاض الإنجاز (&lt;${threshold}%)</span>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-md ${subFilter === 'low_progress' ? 'bg-amber-600 text-white' : 'bg-stone-200 text-stone-700'}">إنجاز</span>
                </div>
                <div class="text-2xl font-black text-slate-900 tabular-nums mt-2">${lowProgressStudents.length}</div>
                <div class="text-[11px] text-stone-500 mt-0.5">${hasCohortProgress ? 'طالب بحاجة لخطة دعم' : 'بانتظار رصد المهام'}</div>
              </div>
            </div>

            <!-- Clarification Note for Multi-category Students -->
            <div class="flex items-center gap-1.5 text-[11px] text-stone-500 px-1 pt-0.5">
              <span class="text-stone-400">💡</span>
              <span>ملاحظة: بعض الطلاب قد يظهرون في أكثر من فئة (الغياب الحرج وتدني الإنجاز معاً). النقر على أي بطاقة يُصفّي القائمة مباشرة.</span>
            </div>
          </div>

          <!-- Students List Content -->
          ${allFollowUpList.length === 0 ? `
            <div class="text-center py-12 px-4 bg-stone-50/80 rounded-2xl border border-stone-200 text-slate-800 space-y-2">
              <div class="w-12 h-12 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-xl font-bold shadow-2xs">✓</div>
              <h4 class="text-sm sm:text-base font-bold text-slate-900">سجل ممتاز: لا توجد أي حالات تحتاج متابعة</h4>
              <p class="text-xs text-stone-500 max-w-md mx-auto">جميع الطلاب منتظمون ومستوفون لمعدلات الحضور والإنجاز المحددة.</p>
            </div>
          ` : `
            <div class="space-y-6 pt-1">
              <!-- Category 1: غياب حرج (N) -->
              ${(subFilter === 'all' || subFilter === 'absent') ? `
                <div class="space-y-3">
                  <div class="flex items-center justify-between pb-2 border-b border-stone-200 gap-2 flex-wrap">
                    <div class="flex items-center gap-2">
                      <span class="w-2.5 h-2.5 rounded-full bg-red-600"></span>
                      <h4 class="text-sm font-bold text-slate-900">غياب حرج (${absentStudents.length})</h4>
                      <span class="text-xs text-stone-400 hidden sm:inline">· تجاوزوا معدل الغياب المقبول</span>
                    </div>

                    ${absentStudents.length > 0 ? `
                      <button type="button" class="btn-copy-absent-report px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-red-900 border border-red-200 hover:border-red-300 font-bold text-xs flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer active:scale-95" title="نسخ تقرير حالات الغياب المتكرر">
                        <svg class="w-3.5 h-3.5 text-red-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"/></svg>
                        <span>نسخ تقرير الغياب</span>
                      </button>
                    ` : ''}
                  </div>
                  ${absentStudents.length === 0 ? `
                    <div class="text-center py-6 px-4 bg-stone-50 rounded-xl border border-stone-200 text-xs text-stone-500">
                      لا توجد حالات غياب حرجة حالياً ✓
                    </div>
                  ` : `
                    ${renderTable(absentStudents, 'critical_absence')}
                    ${renderMobileCards(absentStudents, 'critical_absence')}
                  `}
                </div>
              ` : ''}

              <!-- Category 2: إنجاز منخفض (N) -->
              ${(subFilter === 'all' || subFilter === 'low_progress') ? `
                <div class="space-y-3 ${(subFilter === 'all' && absentStudents.length > 0) ? 'pt-2' : ''}">
                  <div class="flex items-center justify-between pb-2 border-b border-stone-200">
                    <div class="flex items-center gap-2">
                      <span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
                      <h4 class="text-sm font-bold text-slate-900">إنجاز منخفض (${lowProgressStudents.length})</h4>
                    </div>
                    <span class="text-xs text-stone-400 hidden sm:inline">إنجاز أقل من ${threshold}%</span>
                  </div>
                  ${lowProgressStudents.length === 0 ? `
                    <div class="text-center py-6 px-4 bg-stone-50 rounded-xl border border-stone-200 text-xs text-stone-500">
                      ${hasCohortProgress ? 'لا توجد حالات تدني إنجاز حالياً ✓' : 'بانتظار رصد المهام لبدء تقييم الإنجاز'}
                    </div>
                  ` : `
                    ${renderTable(lowProgressStudents, 'low_progress')}
                    ${renderMobileCards(lowProgressStudents, 'low_progress')}
                  `}
                </div>
              ` : ''}
            </div>
          `}
        </div>
      </div>
    `;

    // Hook progress threshold select
    const select = content.querySelector('#sup-follow-up-threshold');
    if (select) {
      select.addEventListener('change', (e) => {
        this.lowProgressThreshold = Number(e.target.value);
        this.renderFollowUp(content);
      });
    }

    // Hook interactive filter cards
    content.querySelectorAll('.follow-filter-card').forEach(card => {
      card.addEventListener('click', () => {
        this.followUpSubFilter = card.dataset.filter;
        this.renderFollowUp(content);
      });
    });

    // Hook click to open student detail modal for the entire row
    content.querySelectorAll('.student-follow-row').forEach(row => {
      row.addEventListener('click', () => {
        this.openStudentDetailModal(row.dataset.studentId);
      });
    });

    // Hook copy absence report buttons
    content.querySelectorAll('.btn-copy-absent-report').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.copyAbsenceReport(absentStudents);
      });
    });
  },

  /**
   * Copy Official Absence Report to Clipboard
   */
  async copyAbsenceReport(absentStudents) {
    if (!absentStudents || absentStudents.length === 0) {
      Utils.showToast('لا توجد حالات غياب حرجة لنسخ تقريرها حالياً ✓', 'info');
      return;
    }

    const today = new Date();
    const dateFormatted = today.toLocaleDateString('ar-SA', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    const totalSessions = this.cachedCohortAttendanceMetrics?.cohortTotalSessions || 0;
    const header = `🚨 تقرير تنبيهات الغياب المتكرر (غياب حرج)\nمرحلة التأهيل — الدفعة 48\nالتاريخ: ${dateFormatted}\nإجمالي الحالات: ${absentStudents.length} ${absentStudents.length === 1 ? 'طالب' : 'طلاب'}\n----------------------------------------`;

    const studentsLines = absentStudents.map((item, idx) => {
      const st = item.student || {};
      const att = item.attendance || {};
      const s = item.stats || {};
      const evalRes = item.evalRes || {};
      const sessions = evalRes.totalRecordedSessions || totalSessions;
      
      const name = (st.name || `طالب ${idx + 1}`).trim();
      const mahad = st.mahadName ? ` (${st.mahadName})` : '';
      const absText = sessions > 0 ? `غائب ${att.absentCount || 0} من ${sessions} لقاءات` : `الغياب: ${att.absentCount || 0}`;
      
      const extraDetails = [];
      if (att.presentCount > 0) extraDetails.push(`حضور: ${att.presentCount}`);
      if (att.excusedCount > 0) extraDetails.push(`اعتذار: ${att.excusedCount}`);
      const detailsStr = extraDetails.length > 0 ? ` [${extraDetails.join(' · ')}]` : '';
      
      const progText = s.overallPercentage > 0 ? `إنجاز التكاليف: ${s.overallPercentage}%` : 'لم ينجز شيئاً من التكاليف';

      return `${idx + 1}. ${name}${mahad}\n   • ${absText}${detailsStr}\n   • ${progText}`;
    }).join('\n\n');

    const footer = `----------------------------------------\nتم الاستخراج آلياً من منصة «مرحلة التأهيل»`;
    const fullReport = `${header}\n\n${studentsLines}\n\n${footer}`;

    const ok = await Utils.copyToClipboard(fullReport);
    if (ok) {
      Utils.showToast(`✓ تم نسخ تقرير الغياب (${absentStudents.length} طالب) إلى الحافظة بنجاح`, 'success');
    } else {
      Utils.showToast('تم نسخ التقرير', 'info');
    }
  },

  /**
   * Helper to compute remaining days / hours to assignment deadline (matches StudentView)
   */
  getRemainingDeadlineInfo(endDateStr) {
    if (!endDateStr) return null;
    const end = new Date(`${endDateStr}T23:59:59`).getTime();
    const now = Date.now();
    const diff = end - now;

    if (diff <= 0) {
      return { isExpired: true, isUrgent: false, label: 'انتهت المهلة المحددة' };
    }

    const oneDayMs = 24 * 60 * 60 * 1000;
    if (diff < oneDayMs) {
      const hours = Math.floor(diff / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);
      return {
        isExpired: false,
        isUrgent: true,
        hours,
        minutes,
        seconds
      };
    }

    const days = Math.ceil(diff / oneDayMs);
    return {
      isExpired: false,
      isUrgent: false,
      days
    };
  },

  /**
   * 5. Assignment Management Section (Course-Registration Table + Unified Schedule + Live Enrollment Count)
   */
  renderManageAssignments(content) {
    if (this._manageCountdownInterval) {
      clearInterval(this._manageCountdownInterval);
      this._manageCountdownInterval = null;
    }

    const students = (this.cachedAggregates || []).map(a => a.student).filter(Boolean);
    const assignments = this.cachedAssignments || [];
    const config = this.cachedAssignmentsConfig || AssignmentRegistrationService.getCachedConfig();
    const regsMap = this.cachedRegistrationsMap || AssignmentRegistrationService.getCachedAllRegistrations();

    let unregisteredCount = 0;
    students.forEach(st => {
      const state = AssignmentRegistrationService.evaluateStudentState(assignments, config, regsMap[st.id] || null);
      if (state.status === "not_registered") unregisteredCount++;
    });
    const enabledAsgCount = assignments.filter(a => AssignmentService.isPublished(a)).length;
    const registeredStudentsCount = Math.max(0, students.length - unregisteredCount);

    const subTab = this.manageAssignmentsSubTab || "catalog";

    content.innerHTML = `
      <div class="card p-4 sm:p-6 rounded-2xl border border-stone-200 bg-white space-y-5 shadow-2xs">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-stone-200">
          <div class="space-y-1">
            <h3 class="text-base sm:text-lg font-black text-slate-900">نظام التكاليف وتسجيل الطلاب</h3>
            <p id="sup-manage-asg-summary" class="text-xs font-semibold text-stone-600 tabular-nums">
              <bdi dir="ltr" class="font-mono font-bold text-slate-800">${enabledAsgCount}</bdi> من <bdi dir="ltr" class="font-mono font-bold text-slate-800">${assignments.length}</bdi> منشورة · المسجّلون <bdi dir="ltr" class="font-mono font-bold text-slate-800">${registeredStudentsCount}</bdi> من <bdi dir="ltr" class="font-mono font-bold text-slate-800">${students.length}</bdi>
            </p>
          </div>

          <div class="grid grid-cols-2 w-full md:w-auto gap-1.5 p-1 rounded-xl bg-stone-100 border border-stone-200 shrink-0">
            <button
              type="button"
              data-subtab="catalog"
              class="sup-asg-subtab-btn min-h-[42px] px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-extrabold transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-1 tabular-nums ${
                subTab === "catalog"
                  ? "bg-blue-900 text-white shadow-2xs"
                  : "text-slate-700 hover:bg-white/70"
              }"
            >
              <span>التكاليف (<bdi dir="ltr">${assignments.length}</bdi>)</span>
            </button>
            <button
              type="button"
              data-subtab="registrations"
              class="sup-asg-subtab-btn min-h-[42px] px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-extrabold transition-all cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 tabular-nums ${
                subTab === "registrations"
                  ? "bg-blue-900 text-white shadow-2xs"
                  : "text-slate-700 hover:bg-white/70"
              }"
            >
              <span>متابعة الطلاب (<bdi dir="ltr">${unregisteredCount}</bdi>)</span>
            </button>
          </div>
        </div>

        <div id="sup-manage-assignments-subview"></div>
      </div>
    `;

    content.querySelectorAll(".sup-asg-subtab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        this.manageAssignmentsSubTab = btn.dataset.subtab || "catalog";
        this.renderManageAssignments(content);
      });
    });

    const subViewMount = content.querySelector("#sup-manage-assignments-subview");
    if (subTab === "registrations") {
      SupervisorRegistrationsUI.render(this, subViewMount);
    } else {
      SupervisorCatalogUI.render(this, subViewMount);
    }
  },

  /**
   * Open Student Detail Modal
   */
  async openStudentDetailModal(studentId) {
    const student = await UserService.getUserById(studentId);
    if (!student) return;

    let studentReg = this.cachedRegistrationsMap?.[studentId] || null;
    if (!studentReg) {
      studentReg = await AssignmentRegistrationService.getStudentRegistration(studentId).catch(() => null);
      if (studentReg) {
        this.cachedRegistrationsMap = { ...(this.cachedRegistrationsMap || {}), [studentId]: studentReg };
      }
    }

    const cachedAsgs = Array.isArray(this.cachedAssignments) && this.cachedAssignments.length > 0
      ? this.cachedAssignments
      : null;

    const [stats, att, achievementRecord, attachedSubtaskIdsMap] = await Promise.all([
      ProgressService.getStudentOverallStats(studentId, cachedAsgs, student, studentReg),
      AttendanceService.getStudentSummary(studentId),
      AchievementService.getStudentRecord(studentId),
      ProgressService.getStudentAttachedSubtaskIds(studentId)
    ]);
    const achSummary = AchievementService.summarize(achievementRecord);
    const attachedIdsByAsg = attachedSubtaskIdsMap || {};

    // 1. Process and categorize all assignments
    const allItems = (stats.assignmentDetails || []).map(item => {
      const asg = item.assignment;
      const s = item.stats;
      const completed = item.completedSubtaskIds || [];
      const totalSubtasks = (asg.subtasks || []).length;
      const completedCount = completed.length;

      let status = 'not_started';
      let priority = 1;
      let statusText = 'لم يُنجز';
      let badgeClass = 'bg-rose-50 text-rose-800 border-rose-200';
      let note = '';

      if (completedCount === totalSubtasks && totalSubtasks > 0 && s.percentage === 100) {
        status = 'completed';
        priority = 3;
        statusText = 'مكتمل';
        badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
      } else if (completedCount > 0 || s.earnedPoints > 0) {
        status = 'partial';
        priority = 2;
        statusText = 'إنجاز جزئي';
        badgeClass = 'bg-amber-50 text-amber-800 border-amber-200';
        note = `أنجز ${completedCount} من أصل ${totalSubtasks} مهام`;
      }

      return {
        assignment: asg,
        stats: s,
        completedSubtaskIds: completed,
        status,
        priority,
        statusText,
        badgeClass,
        note
      };
    });

    allItems.sort((a, b) => a.priority - b.priority);

    const incompleteCount = allItems.filter(it => it.priority < 3).length;

    const modal = document.getElementById('student-detail-modal');
    const modalContent = document.getElementById('student-detail-content');
    if (!modal || !modalContent) return;

    const canManageEnrollment = !this.isMahadPortalMode && window.App?.currentUser?.role === 'supervisor';
    const prevArchivedCount = Array.isArray(studentReg?.previousAssignmentIds) ? studentReg.previousAssignmentIds.length : 0;
    const isReopenedReg = Boolean(studentReg && (studentReg.reopened === true || studentReg.status === 'reopened'));
    const isConfirmedReg = Boolean(studentReg && studentReg.status === 'confirmed' && !isReopenedReg);
    const isEnrolled = isConfirmedReg || (!isReopenedReg && Array.isArray(student.enrolledAssignmentIds) && student.enrolledAssignmentIds.length > 0);

    modalContent.innerHTML = `
      <div class="space-y-5">
        <!-- Student Header -->
        <div class="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200">
          <div class="flex flex-col items-start gap-2 min-w-0 flex-1">
            <h3 class="text-base sm:text-lg font-black text-slate-900 leading-snug whitespace-normal break-normal">
              ${Utils.escapeHtml(student.name)}
            </h3>
            <div class="flex items-center gap-2 flex-wrap">
              ${this.getMahadBadgeHtml(student.mahadId, student.mahadName)}
              <span class="text-xs font-semibold ${isEnrolled ? 'text-emerald-800' : 'text-amber-800'}">
                ${isEnrolled ? `مسجّل (${allItems.length} تكليفات)` : 'لم يسجّل تكاليفه بعد'}
              </span>
              ${prevArchivedCount > 0 ? `
                <span class="text-[11px] font-bold text-blue-900 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md tabular-nums">
                  أُنجز سابقاً: ${prevArchivedCount}
                </span>
              ` : ''}
            </div>
            ${canManageEnrollment && (isEnrolled || isConfirmedReg || prevArchivedCount > 0 || Boolean(studentReg)) ? `
              <div class="flex items-center gap-1.5 flex-wrap">
                ${(isEnrolled || isConfirmedReg) ? `
                  <button type="button" id="sup-reset-student-enrollment-btn" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-stone-300 bg-white hover:bg-stone-100 text-slate-700 transition-colors cursor-pointer">
                    إعادة فتح لتعديل الدورة الحالية
                  </button>
                ` : ''}
                ${isConfirmedReg ? `
                  <button type="button" id="sup-new-cycle-student-btn" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-950 transition-colors cursor-pointer">
                    أرشفة وبدء دورة جديدة للطالب
                  </button>
                ` : ''}
                <button type="button" id="sup-hard-reset-student-btn" class="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-900 transition-colors cursor-pointer">
                  محو كامل والبدء من الصفر
                </button>
              </div>
            ` : ''}
          </div>
          <div class="flex items-center gap-3 shrink-0">
            <div class="text-left">
              <div class="text-[11px] font-medium text-slate-500">التقدم · النقاط</div>
              <div class="text-lg sm:text-xl font-bold font-mono text-emerald-800 tabular-nums">${stats.overallPercentage}%</div>
              <div class="text-[11px] font-mono font-semibold text-stone-500 tabular-nums">${stats.totalEarnedPoints} / ${stats.totalMaxPoints} نقطة</div>
            </div>
          </div>
        </div>

        <!-- 0. Student Achievement Record Trigger («سجل الإنجاز») -->
        <button
          type="button"
          id="sup-open-student-achievement-btn"
          class="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white hover:bg-blue-50/50 border border-stone-200 hover:border-blue-300 shadow-2xs transition-all cursor-pointer text-right group"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-lg bg-blue-50 border border-blue-200/80 text-blue-900 flex items-center justify-center shrink-0">
              <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
            </div>
            <div class="min-w-0">
              <div class="text-xs sm:text-sm font-black text-slate-900">سجل الإنجاز (التكاليف السابقة)</div>
              <div id="sup-student-ach-summary-line" class="text-[11px] text-stone-500 font-semibold tabular-nums">
                مجتاز ${achSummary.passedCount} من ${achSummary.totalCount}${achSummary.failedCount > 0 ? ` · غير مجتاز ${achSummary.failedCount}` : ''}
              </div>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <span class="text-[11px] font-bold text-blue-900">${canManageEnrollment ? 'تحديد الاجتياز' : 'عرض السجل'}</span>
            <svg class="w-4 h-4 text-stone-400 group-hover:text-blue-900 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/>
            </svg>
          </div>
        </button>

        <!-- 1. Attendance Record Section (Neutral gray on 0, red/amber only on >0) -->
        <div class="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
          <h4 class="text-xs font-bold text-slate-700 uppercase tracking-wider">سجل الحضور والغياب (لقاءات الأحد والثلاثاء والخميس)</h4>
          <div class="grid grid-cols-3 gap-2 text-center text-xs">
            <!-- Present: Green always -->
            <div class="p-2.5 rounded-xl bg-emerald-100/70 text-emerald-900 border border-emerald-200/60">
              <div class="text-[11px] font-semibold text-emerald-950">حضور</div>
              <div class="text-base font-bold font-mono mt-0.5">${att.presentCount}</div>
            </div>
            <!-- Excused: Neutral gray on 0, amber if >0 -->
            <div class="p-2.5 rounded-xl ${att.excusedCount > 0 ? 'bg-amber-100/70 text-amber-950 border border-amber-300/60' : 'bg-stone-100 text-stone-500 border border-stone-200/60'}">
              <div class="text-[11px] font-semibold">اعتذار</div>
              <div class="text-base font-bold font-mono mt-0.5">${att.excusedCount}</div>
            </div>
            <!-- Absent: Neutral gray on 0, red if >0 -->
            <div class="p-2.5 rounded-xl ${att.absentCount > 0 ? 'bg-rose-100/70 text-rose-950 border border-rose-300/60' : 'bg-stone-100 text-stone-500 border border-stone-200/60'}">
              <div class="text-[11px] font-semibold">غياب</div>
              <div class="text-base font-bold font-mono mt-0.5">${att.absentCount}</div>
            </div>
          </div>

          <!-- Absence Dates Collapsible Dropdown -->
          <div>
            ${att.absenceDates.length === 0 ? `
              <div class="text-xs font-medium text-emerald-700">لا يوجد أي تسجيل غياب لهذا الطالب (سجل ممتاز).</div>
            ` : `
              <div class="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <button
                  type="button"
                  id="sup-student-abs-dates-toggle"
                  aria-expanded="false"
                  aria-controls="sup-student-abs-dates-body"
                  class="w-full min-h-[42px] px-3 py-2 flex items-center justify-between gap-2 text-right hover:bg-stone-50 transition-colors cursor-pointer"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-xs font-bold text-slate-700">تواريخ الغياب المسجلة</span>
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold font-mono tabular-nums bg-rose-50 text-rose-700 border border-rose-200/80">
                      <bdi dir="ltr">${att.absenceDates.length}</bdi>
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0 text-stone-500">
                    <span id="sup-student-abs-dates-label" class="text-[11px] font-semibold">عرض</span>
                    <svg id="sup-student-abs-dates-chevron" class="w-4 h-4 transition-transform duration-200" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
                    </svg>
                  </div>
                </button>
                <div id="sup-student-abs-dates-body" class="hidden px-3 pb-3 pt-2.5 border-t border-slate-100 bg-stone-50/60 max-h-44 overflow-y-auto">
                  <div class="flex flex-wrap gap-1.5">
                    ${att.absenceDates.map(dateStr => `
                      <span class="inline-flex items-center text-xs font-mono font-medium text-rose-800 bg-rose-50 border border-rose-200/70 px-2 py-0.5 rounded-md">
                        ${Utils.formatDateArabic(dateStr)}
                      </span>
                    `).join('')}
                  </div>
                </div>
              </div>
            `}
          </div>
        </div>

        <!-- 2, 3, 4, 5. Unified Assignments Section with Accordion, Arabized Heading Badge, and Priority Order -->
        <div class="space-y-3 pt-1">
          <!-- Section Title with inline Badge directly adjacent in RTL flow -->
          <div class="flex items-center justify-between gap-2.5 pb-2 border-b border-stone-200">
            <div class="flex items-center gap-2.5 flex-wrap">
              <h4 class="text-xs sm:text-sm font-bold text-slate-800 tracking-tight flex items-center gap-1.5">
                <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/></svg>
                <span>متابعة تفاصيل التكاليف والمهام</span>
              </h4>
              <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-lg border shadow-2xs ${incompleteCount === 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-amber-50 text-amber-900 border-amber-300'}">
                ${incompleteCount === 0 ? 'مكتمل 100%' : `${incompleteCount} بنود تتطلب إنجاز`}
              </span>
            </div>
            <span class="text-[11px] text-stone-400 font-medium hidden sm:inline">اضغط على التكليف للطي أو التوسيع</span>
          </div>

          <!-- Accordion Items List (Sorted by priority: لم يُنجز → إنجاز جزئي → منجز) -->
          <div class="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
            ${allItems.length === 0 ? `
              <div class="py-6 text-center text-xs text-stone-500 bg-stone-50 rounded-xl border border-stone-200">
                لم يقم الطالب باختيار وتأكيد تكاليفه من الجدول بعد.
              </div>
            ` : allItems.map((item, idx) => {
              const asg = item.assignment;
              const s = item.stats;
              const completed = item.completedSubtaskIds;
              const subtasks = asg.subtasks || [];
              const attachedSubtaskSet = new Set(Array.isArray(attachedIdsByAsg[asg.id]) ? attachedIdsByAsg[asg.id] : []);
              const attachedCount = attachedSubtaskSet.size;

              return `
                <div class="student-asg-accordion ${AssignmentService.getTypeThemeClass(asg)} cat-accent-rail rounded-xl border border-stone-200 bg-white overflow-hidden transition-all shadow-2xs hover:border-blue-300">
                  <!-- Accordion Header Button (Clickable) with generous left padding for chevron -->
                  <button type="button" class="accordion-toggle-btn w-full text-right p-3 sm:p-4 pl-4 sm:pl-5 flex items-center justify-between gap-3 sm:gap-4 cursor-pointer hover:bg-stone-50/80 transition-colors select-none" data-target="asg-body-${idx}">
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-2 flex-wrap">
                        <h5 class="text-xs sm:text-sm font-bold text-slate-900 leading-normal break-normal whitespace-normal">
                          ${Utils.escapeHtml(asg.title)}
                        </h5>
                        <span class="text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${item.badgeClass}">
                          ${item.statusText}
                        </span>
                        ${attachedCount > 0 ? `
                          <span class="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md border border-blue-200 bg-blue-50 text-blue-900 shrink-0 tabular-nums">
                            <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/>
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"/>
                            </svg>
                            <span>مرفق (${attachedCount})</span>
                          </span>
                        ` : ''}
                      </div>
                      <div class="text-[11px] text-stone-500 mt-1 flex items-center gap-1.5 flex-wrap">
                        ${AssignmentService.renderTypeBadge(asg)}
                        ${AssignmentService.getAssignmentLevel(asg) !== '-' ? `<span aria-hidden="true">·</span><span>${Utils.escapeHtml(AssignmentService.getAssignmentLevel(asg))}</span>` : ''}
                        ${item.note ? `<span aria-hidden="true">·</span><span>${Utils.escapeHtml(item.note)}</span>` : ''}
                      </div>
                    </div>

                    <div class="flex items-center gap-2.5 sm:gap-3.5 shrink-0 pl-1">
                      <div class="text-left">
                        <span class="font-mono tabular-nums font-bold text-xs sm:text-sm ${item.priority === 3 ? 'text-emerald-700' : 'text-slate-800'}">
                          ${s.earnedPoints} / ${s.totalPoints} نقطة
                        </span>
                      </div>
                      <div class="w-7 h-7 rounded-lg bg-stone-100/90 hover:bg-stone-200/90 flex items-center justify-center shrink-0 text-stone-500 transition-colors">
                        <svg class="accordion-chevron w-3.5 h-3.5 transition-transform duration-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
                        </svg>
                      </div>
                    </div>
                  </button>

                  <!-- Accordion Collapsible Body (Subtasks Checklist) -->
                  <div id="asg-body-${idx}" class="accordion-body hidden px-3.5 pb-3.5 pt-1 border-t border-stone-100 bg-stone-50/50 space-y-1.5">
                    <div class="text-[11px] font-semibold text-stone-500 mb-1">تفاصيل المهام الفرعية:</div>
                    ${subtasks.map(sub => {
                      const isDone = completed.includes(sub.id);
                      const hasAttachment = attachedSubtaskSet.has(sub.id);
                      return `
                        <div class="rounded-lg text-xs py-2 px-3 space-y-2 ${isDone ? 'bg-emerald-50/80 text-emerald-950 border border-emerald-200/50' : 'bg-white text-stone-600 border border-stone-200/60'}">
                          <div class="flex items-center justify-between gap-2">
                            <span class="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                              <span class="text-sm font-bold shrink-0 ${isDone ? 'text-emerald-700' : 'text-stone-300'}">${isDone ? '✓' : '○'}</span>
                              <span class="${isDone ? 'font-medium' : ''} break-normal whitespace-normal leading-relaxed">${Utils.escapeHtml(sub.title)}</span>
                              ${sub.allowImageUpload && !hasAttachment ? `
                                <span class="text-[10px] font-semibold text-stone-500 bg-stone-100 border border-stone-200/80 px-1.5 py-0.5 rounded-md">بانتظار صورة</span>
                              ` : ''}
                            </span>
                            <span class="font-mono text-[11px] shrink-0 mr-2 ${isDone ? 'text-emerald-700 font-bold' : 'text-stone-400'}">
                              ${sub.points} نقطة
                            </span>
                          </div>
                          ${hasAttachment ? `
                            <div class="flex items-center justify-between gap-2.5 flex-wrap pt-1.5 border-t border-black/5">
                              <div class="flex items-center gap-2 min-w-0">
                                <span class="w-7 h-7 rounded-lg bg-blue-50 border border-blue-200/80 text-blue-900 flex items-center justify-center shrink-0" aria-hidden="true">
                                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                                  </svg>
                                </span>
                                <span class="text-[11px] font-bold text-blue-950">صورة مرفقة من الطالب</span>
                              </div>
                              <button
                                type="button"
                                class="sup-view-subtask-img-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                                data-asg-id="${Utils.escapeHtml(asg.id)}"
                                data-sub-id="${Utils.escapeHtml(sub.id)}"
                                data-title="${Utils.escapeHtml(sub.title)}"
                                data-subtitle="${Utils.escapeHtml(`${student.name} · ${asg.title}`)}"
                              >
                                <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                                </svg>
                                <span>عرض الصورة</span>
                              </button>
                            </div>
                          ` : ''}
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;

    // Hook Supervisor Achievement Record Button («سجل الإنجاز»)
    let currentAchievementRecord = achievementRecord;
    modalContent.querySelector('#sup-open-student-achievement-btn')?.addEventListener('click', () => {
      this.openStudentAchievementModal(student, currentAchievementRecord, canManageEnrollment, (updatedRec) => {
        currentAchievementRecord = updatedRec;
        if (!(this.cachedAchievementRecordsMap instanceof Map)) {
          this.cachedAchievementRecordsMap = new Map();
        }
        this.cachedAchievementRecordsMap.set(student.id, updatedRec);
        const nextSum = AchievementService.summarize(updatedRec);
        const summaryLineEl = modalContent.querySelector('#sup-student-ach-summary-line');
        if (summaryLineEl) {
          summaryLineEl.textContent = `مجتاز ${nextSum.passedCount} من ${nextSum.totalCount}${nextSum.failedCount > 0 ? ` · غير مجتاز ${nextSum.failedCount}` : ''}`;
        }
        if (this.activeTab === 'assignments_breakdown') {
          const breakdownContent = document.getElementById('sup-content-body');
          if (breakdownContent) this.renderAssignmentsBreakdown(breakdownContent);
        }
      });
    });

    // Hook Supervisor Reset Student Enrollment Button (edit current cycle)
    modalContent.querySelector('#sup-reset-student-enrollment-btn')?.addEventListener('click', async () => {
      const ok = await Utils.confirm(`هل ترغب في إعادة فتح تسجيل الدورة الحالية للطالب «${student.name}» ليتمكن من تعديل اختياراته؟`, 'إعادة فتح التعديل');
      if (!ok) return;
      try {
        await AssignmentRegistrationService.reopenRegistration(student.id, { archiveAsNewCycle: false });
        Utils.showToast('تمت إعادة فتح التسجيل للطالب بنجاح ✓', 'success');
        await this.loadAll();
        await this.openStudentDetailModal(student.id);
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر إعادة فتح التسجيل', 'error');
      }
    });

    // Hook Supervisor Archive & Start New Cycle Button for this Student
    modalContent.querySelector('#sup-new-cycle-student-btn')?.addEventListener('click', async () => {
      const ok = await Utils.confirm(
        `سيتم أرشفة تكاليف الدورة الحالية للطالب «${student.name}» بشكل دائم وإقفالها فلا يختارها مجدداً، ثم فتح دورة تسجيل جديدة له لاختيار تكاليف جديدة من القائمة. هل تريد المتابعة؟`,
        'بدء دورة تسجيل جديدة للطالب'
      );
      if (!ok) return;
      try {
        await AssignmentRegistrationService.startNewCycleForStudent(student.id, studentReg);
        Utils.showToast('تمت أرشفة الدورة السابقة وفتح دورة تسجيل جديدة للطالب ✓', 'success');
        await this.loadAll();
        await this.openStudentDetailModal(student.id);
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر بدء دورة جديدة للطالب', 'error');
      }
    });

    // Hook Supervisor Full From-Scratch Reset Button (wipes registration, archived history, and task progress)
    modalContent.querySelector('#sup-hard-reset-student-btn')?.addEventListener('click', async () => {
      const ok = await Utils.confirm(
        `سيتم محو جميع اختيارات الطالب «${student.name}» السابقة والحالية، وسجل الدورات المؤرشفة، وإنجاز المهام والمرفقات نهائياً لإعادته من الصفر تماماً (الدورة الأولى). هل أنت متأكد؟`,
        'محو كامل والبدء من الصفر'
      );
      if (!ok) return;
      try {
        await AssignmentRegistrationService.resetStudentRegistrationFromScratch(student.id);
        Utils.showToast(`تم محو اختيارات «${student.name}» وإعادته من الصفر بنجاح ✓`, 'success');
        await this.loadAll({ forceRefresh: true });
        await this.openStudentDetailModal(student.id);
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر محو اختيارات الطالب', 'error');
      }
    });

    // Hook Absence Dates Dropdown Toggle
    const absToggleBtn = modalContent.querySelector('#sup-student-abs-dates-toggle');
    if (absToggleBtn) {
      absToggleBtn.addEventListener('click', () => {
        const bodyEl = modalContent.querySelector('#sup-student-abs-dates-body');
        const labelEl = modalContent.querySelector('#sup-student-abs-dates-label');
        const chevEl = modalContent.querySelector('#sup-student-abs-dates-chevron');
        if (!bodyEl) return;
        const willOpen = bodyEl.classList.contains('hidden');
        bodyEl.classList.toggle('hidden', !willOpen);
        absToggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        if (labelEl) labelEl.textContent = willOpen ? 'إخفاء' : 'عرض';
        if (chevEl) {
          chevEl.setAttribute(
            'class',
            willOpen ? 'w-4 h-4 transition-transform duration-200 rotate-180' : 'w-4 h-4 transition-transform duration-200'
          );
        }
      });
    }

    // Hook Accordion Toggles
    modalContent.querySelectorAll('.accordion-toggle-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.target;
        const targetBody = modalContent.querySelector(`#${targetId}`);
        const chevron = btn.querySelector('.accordion-chevron');
        if (targetBody) {
          const isHidden = targetBody.classList.contains('hidden');
          if (isHidden) {
            targetBody.classList.remove('hidden');
            chevron?.classList.add('rotate-180', 'text-blue-900');
          } else {
            targetBody.classList.add('hidden');
            chevron?.classList.remove('rotate-180', 'text-blue-900');
          }
        }
      });
    });

    // Hook Subtask Image Attachment Lightbox Buttons (lazy-loaded on click = 0 reads until clicked)
    modalContent.querySelectorAll('.sup-view-subtask-img-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        const attAsgId = btn.dataset.asgId;
        const attSubId = btn.dataset.subId;
        const originalHtml = btn.innerHTML;
        btn.disabled = true;
        btn.textContent = 'جارٍ التحميل...';
        try {
          const attObj = await ProgressService.getSubtaskAttachment(studentId, attAsgId, attSubId);
          if (!attObj?.imageData) {
            Utils.showToast('لم يتم العثور على الصورة المرفقة لهذا البند.', 'warning');
            return;
          }
          ProgressService.openImageLightbox({
            imageData: attObj.imageData,
            title: btn.dataset.title || 'صورة المرفق',
            subtitle: btn.dataset.subtitle || student.name,
            fileName: attObj.fileName || 'subtask-image.jpg'
          });
        } catch (_) {
          Utils.showToast('تعذّر تحميل الصورة حالياً، يرجى إعادة المحاولة.', 'error');
        } finally {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
          }
        }
      });
    });

    modal.classList.remove('hidden');
    modal.classList.add('active');
    modal.style.removeProperty('display');
    modal.style.display = 'flex';

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('active');
      modal.style.display = 'none';
    };

    const closeBtn = document.getElementById('student-detail-close');
    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }

    modal.onclick = (e) => {
      if (e.target === modal) {
        closeModal();
      }
    };
  },

  /**
   * Open Student Achievement Record Modal («سجل الإنجاز») for General Supervisor to toggle مجتاز / غير مجتاز
   */
  openStudentAchievementModal(student, initialRecord, canEdit = false, onUpdated = null) {
    let existing = document.getElementById('sup-student-achievement-modal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'sup-student-achievement-modal';
    modal.className = 'fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'سجل إنجاز الطالب');

    let currentRecord = {
      studentId: student.id,
      statuses: { ...(initialRecord?.statuses || {}) },
      updatedAt: initialRecord?.updatedAt || null
    };
    let saveNoteText = '';
    let isSaving = false;

    const closeModal = () => {
      document.removeEventListener('keydown', onEsc);
      modal.remove();
    };
    const onEsc = (e) => {
      if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onEsc);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });

    const renderModal = () => {
      const summary = AchievementService.summarize(currentRecord);
      const statuses = summary.statuses;

      const rowsHtml = AchievementService.ITEMS.map((item, idx) => {
        const st = statuses[item.id] || null;
        const isPassed = st === 'passed';
        const isFailed = st === 'failed';

        const controlsHtml = canEdit
          ? `
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-ach-item="${item.id}"
                data-ach-val="passed"
                class="sup-ach-toggle-btn px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-bold border transition-all cursor-pointer whitespace-nowrap ${
                  isPassed
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-2xs'
                    : 'bg-white text-slate-700 border-stone-300 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-900'
                }"
              >مجتاز</button>
              <button
                type="button"
                data-ach-item="${item.id}"
                data-ach-val="failed"
                class="sup-ach-toggle-btn px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-bold border transition-all cursor-pointer whitespace-nowrap ${
                  isFailed
                    ? 'bg-rose-700 text-white border-rose-700 shadow-2xs'
                    : 'bg-white text-slate-700 border-stone-300 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-900'
                }"
              >غير مجتاز</button>
            </div>
          `
          : (isPassed
            ? '<span class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">مجتاز</span>'
            : (isFailed
              ? '<span class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-800 border border-rose-200 whitespace-nowrap">غير مجتاز</span>'
              : '<span class="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-stone-100 text-stone-600 border border-stone-200 whitespace-nowrap">لم يُحدَّد</span>'));

        return `
          <div class="px-4 py-3 flex items-center justify-between gap-3 bg-white">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-6 h-6 rounded-lg bg-stone-100 text-stone-600 text-[11px] font-black flex items-center justify-center tabular-nums shrink-0">${idx + 1}</span>
              <span class="text-xs sm:text-sm font-bold text-slate-900 truncate">${Utils.escapeHtml(item.title)}</span>
            </div>
            ${controlsHtml}
          </div>
        `;
      }).join('');

      modal.innerHTML = `
        <div class="bg-white rounded-3xl max-w-xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-stone-200 overflow-hidden text-slate-900">
          <!-- Header -->
          <div class="px-5 py-4 border-b border-stone-200 flex items-start justify-between gap-3 shrink-0">
            <div class="space-y-0.5 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-base sm:text-lg font-black text-slate-900">سجل الإنجاز</h3>
                ${saveNoteText ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">${Utils.escapeHtml(saveNoteText)}</span>` : ''}
              </div>
              <p class="text-xs text-stone-500 font-semibold truncate">${Utils.escapeHtml(student.name || '')}</p>
            </div>
            <button type="button" id="sup-ach-modal-close" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-lg flex items-center justify-center cursor-pointer shrink-0" aria-label="إغلاق">&times;</button>
          </div>

          <!-- Summary Strip -->
          <div class="px-5 py-3 bg-stone-50/80 border-b border-stone-200/80 flex items-center justify-between gap-2 flex-wrap text-xs font-bold shrink-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">مجتاز: ${summary.passedCount}</span>
              <span class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 tabular-nums">غير مجتاز: ${summary.failedCount}</span>
              <span class="px-2.5 py-1 rounded-lg bg-stone-100 text-stone-600 border border-stone-200 tabular-nums">لم يُحدَّد: ${summary.pendingCount}</span>
            </div>
            ${canEdit ? '<span class="text-[11px] text-stone-500 font-medium">يُحفظ الاختيار تلقائياً</span>' : ''}
          </div>

          <!-- Items List -->
          <div class="p-4 sm:p-5 overflow-y-auto flex-1 bg-stone-50/40">
            <div class="rounded-2xl border border-stone-200 overflow-hidden divide-y divide-stone-100 bg-white">
              ${rowsHtml}
            </div>
          </div>

          <!-- Footer -->
          <div class="px-5 py-3 border-t border-stone-200 bg-white flex justify-end shrink-0">
            <button type="button" id="sup-ach-modal-done" class="px-4 py-2 min-h-[38px] text-xs font-bold text-slate-700 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors cursor-pointer">إغلاق</button>
          </div>
        </div>
      `;

      modal.querySelector('#sup-ach-modal-close')?.addEventListener('click', closeModal);
      modal.querySelector('#sup-ach-modal-done')?.addEventListener('click', closeModal);

      if (canEdit) {
        modal.querySelectorAll('.sup-ach-toggle-btn').forEach(btn => {
          btn.addEventListener('click', async () => {
            if (isSaving) return;
            const itemId = btn.dataset.achItem;
            const clickedVal = btn.dataset.achVal;
            const prevStatuses = { ...currentRecord.statuses };
            const nextVal = prevStatuses[itemId] === clickedVal ? null : clickedVal;

            // Optimistic UI update
            const optimisticStatuses = { ...prevStatuses };
            if (nextVal) optimisticStatuses[itemId] = nextVal;
            else delete optimisticStatuses[itemId];

            currentRecord = { ...currentRecord, statuses: optimisticStatuses };
            saveNoteText = 'جارٍ الحفظ...';
            isSaving = true;
            renderModal();

            try {
              const saved = await AchievementService.setItemStatus(student.id, itemId, nextVal, prevStatuses);
              currentRecord = saved;
              saveNoteText = 'تم الحفظ ✓';
              if (typeof onUpdated === 'function') onUpdated(saved);
            } catch (err) {
              currentRecord = { ...currentRecord, statuses: prevStatuses };
              saveNoteText = '';
              Utils.showToast(err?.message || 'تعذّر حفظ حالة الاجتياز', 'error');
            } finally {
              isSaving = false;
              renderModal();
            }
          });
        });
      }
    };

    document.body.appendChild(modal);
    renderModal();
  },

  /**
   * Open Assignment Student Breakdown Modal (المنجزين / جزئياً / غير المنجزين)
   */
  openAssignmentBreakdownModal(asgId, status) {
    const modal = document.getElementById('asg-breakdown-modal');
    const titleEl = document.getElementById('asg-breakdown-title');
    const subtitleEl = document.getElementById('asg-breakdown-subtitle');
    const contentEl = document.getElementById('asg-breakdown-content');
    if (!modal || !contentEl) return;

    const assignments = this.cachedAssignments || [];
    const asg = assignments.find(a => String(a.id) === String(asgId)) || assignments.find(a => a.id == asgId);
    if (!asg) {
      console.warn('Assignment not found for breakdown modal:', asgId);
      return;
    }

    // Retrieve the exact student lists computed for this assignment
    const breakdownList = this.getAssignmentsBreakdownData();
    const currentBreakdown = breakdownList.find(b => String(b.assignment?.id) === String(asg.id)) ||
                             breakdownList.find(b => b.assignment?.id == asg.id);

    let targetStudents = [];
    if (currentBreakdown) {
      if (status === 'completed') {
        targetStudents = currentBreakdown.fullStudents || [];
      } else if (status === 'partial') {
        targetStudents = currentBreakdown.partialStudents || [];
      } else {
        targetStudents = currentBreakdown.zeroStudents || [];
      }
    }

    const allAggregates = this.cachedAggregates || [];
    const mahaden = this.cachedMahaden || [];
    const selectedMahadId = this.assignmentsBreakdownMahadFilter || 'all';
    const activeMahad = selectedMahadId !== 'all' ? mahaden.find(m => m.id === selectedMahadId) : null;
    const scopedTotalCount = currentBreakdown ? currentBreakdown.totalCohortCount : allAggregates.length;
    const scopeText = activeMahad ? `في محضن ${Utils.escapeHtml(activeMahad.name)}` : 'في الدفعة';

    // Configure titles & badges
    let statusLabel = '';
    let statusBadgeHtml = '';
    let statusTextForCopy = '';
    if (status === 'completed') {
      statusLabel = 'الطلاب المنجزون بالكامل';
      statusTextForCopy = 'المنجزون بالكامل';
      statusBadgeHtml = `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 shadow-2xs"><span class="w-2 h-2 rounded-full bg-emerald-600"></span><span>المنجزون بالكامل</span></span>`;
    } else if (status === 'partial') {
      statusLabel = 'الطلاب المنجزون جزئيًا';
      statusTextForCopy = 'المنجزون جزئيًا';
      statusBadgeHtml = `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold text-amber-900 bg-amber-50 border border-amber-200 shadow-2xs"><span class="w-2 h-2 rounded-full bg-amber-500"></span><span>إنجاز جزئي</span></span>`;
    } else {
      statusLabel = 'الطلاب غير المنجزين';
      statusTextForCopy = 'غير المنجزين';
      statusBadgeHtml = `<span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 shadow-2xs"><span class="w-2 h-2 rounded-full bg-rose-500"></span><span>غير منجز</span></span>`;
    }

    if (titleEl) {
      titleEl.innerHTML = `
        <span class="font-black">${statusLabel}</span>
      `;
    }
    if (subtitleEl) {
      subtitleEl.innerHTML = `
        <span class="font-bold text-slate-800">«${Utils.escapeHtml(asg.title)}»</span>
        <span class="mx-1.5">·</span>
        <span class="font-semibold text-slate-600">${targetStudents.length} طالب من أصل ${scopedTotalCount} طالب ${scopeText}</span>
      `;
    }

    // Modal HTML layout (without search or mahad filter as requested)
    contentEl.innerHTML = `
      <div class="space-y-4">
        <!-- Top Toolbar: Status Badge + Student Count + Copy Button -->
        <div class="flex items-center justify-between gap-3 bg-stone-50 p-3 sm:p-3.5 rounded-2xl border border-stone-200 flex-wrap">
          <div class="flex items-center gap-2 flex-wrap">
            ${statusBadgeHtml}
            <span class="text-xs font-extrabold text-slate-800 bg-white px-2.5 py-1 rounded-xl border border-stone-200 shadow-2xs">
              ${targetStudents.length} طالب
            </span>
          </div>

          <!-- Prominent Copy Names Button -->
          <button type="button" id="asg-modal-copy-btn" class="px-3 py-1.5 text-xs font-bold text-blue-900 bg-blue-50 hover:bg-blue-100 active:scale-[0.98] border border-blue-200 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shrink-0 shadow-2xs" title="نسخ الأسماء مع عنوان التكليف والحالة إلى الحافظة">
            <svg class="w-4 h-4 text-blue-800" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"/></svg>
            <span>نسخ أسماء الطلاب</span>
          </button>
        </div>

        <!-- Student Rows List -->
        <div id="asg-modal-students-list" class="max-h-[55vh] overflow-y-auto space-y-2">
          ${targetStudents.length === 0 ? `
            <div class="py-12 text-center text-stone-400 bg-stone-50 rounded-2xl border border-stone-200">
              <div class="text-sm font-bold text-stone-600">لا يوجد طلاب مسجّلون في هذه الحالة</div>
              <div class="text-xs text-stone-400 mt-1">الطلاب المسجّلون في هذا التكليف في حالات إنجاز أخرى.</div>
            </div>
          ` : `
            <div class="divide-y divide-stone-100 border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-2xs">
              ${targetStudents.map((item, idx) => {
                const st = item.student || {};
                const studentName = (st.name || st.fullName || st.displayName || st.studentName || (st.email ? st.email.split('@')[0] : '') || `طالب ${idx + 1}`).trim();
                
                let statusPill = '';
                if (status === 'partial') {
                  statusPill = `
                    <div class="flex items-center gap-2">
                      <div class="w-16 sm:w-20 bg-stone-100 rounded-full h-2 overflow-hidden border border-stone-200">
                        <div class="bg-amber-500 h-full rounded-full" style="width: ${item.percentage}%"></div>
                      </div>
                      <span class="text-xs font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200 font-mono">
                        ${item.completedCount} / ${item.totalSubtasks} (${item.percentage}%)
                      </span>
                    </div>
                  `;
                }

                return `
                  <div class="p-3 sm:px-4 flex items-center justify-between gap-3 hover:bg-stone-50/80 transition-colors">
                    <div class="flex items-center gap-3 min-w-0 flex-1">
                      <span class="w-7 h-7 rounded-xl bg-stone-100 text-stone-700 text-xs font-mono font-bold flex items-center justify-center shrink-0 border border-stone-200">
                        ${idx + 1}
                      </span>
                      <div class="min-w-0 flex-1 space-y-0.5">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="font-extrabold text-sm sm:text-base text-slate-900 break-words">
                            ${Utils.escapeHtml(studentName)}
                          </span>
                          ${this.getMahadBadgeHtml(st.mahadId, st.mahadName)}
                        </div>
                      </div>
                    </div>

                    <div class="flex items-center gap-2.5 shrink-0">
                      ${statusPill}
                      <button type="button" class="btn-open-student-from-breakdown p-2 text-stone-500 hover:text-blue-900 hover:bg-blue-50 rounded-xl transition-colors cursor-pointer border border-stone-200 hover:border-blue-200" data-student-id="${st.id}" title="عرض ملف الطالب الكامل">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                      </button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>
    `;

    // Hook student detail click from within this modal
    contentEl.querySelectorAll('.btn-open-student-from-breakdown').forEach(b => {
      b.addEventListener('click', () => {
        this.openStudentDetailModal(b.dataset.studentId);
      });
    });

    // Hook Copy Names button with Assignment & Status Header
    contentEl.querySelector('#asg-modal-copy-btn')?.addEventListener('click', async () => {
      if (targetStudents.length === 0) {
        Utils.showToast('لا يوجد طلاب في هذه القائمة لنسخهم', 'info');
        return;
      }

      const header = `📋 التكليف: ${asg.title}\n📌 الحالة: ${statusTextForCopy}\n👥 العدد: ${targetStudents.length} طالب\n----------------------------------------`;
      const studentsList = targetStudents.map((item, idx) => {
        const st = item.student || {};
        const sName = (st.name || st.fullName || st.displayName || st.studentName || `طالب ${idx + 1}`).trim();
        const mName = st.mahadName ? ` (${st.mahadName})` : '';
        let extra = '';
        if (status === 'partial') {
          extra = ` - [أنجز ${item.completedCount} من ${item.totalSubtasks}]`;
        }
        return `${idx + 1}. ${sName}${mName}${extra}`;
      }).join('\n');

      const fullTextToCopy = `${header}\n${studentsList}`;

      const copied = await Utils.copyToClipboard(fullTextToCopy);
      if (copied) {
        Utils.showToast(`✓ تم نسخ قائمة «${statusTextForCopy}» لتكليف «${asg.title}» (${targetStudents.length} طالب)`, 'success');
      } else {
        Utils.showToast(`✓ تم نسخ القائمة`, 'info');
      }
    });

    // Open Modal
    modal.classList.remove('hidden');
    modal.classList.add('active');
    modal.style.removeProperty('display');
    modal.style.display = 'flex';

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('active');
      modal.style.display = 'none';
    };

    const closeBtn = document.getElementById('asg-breakdown-close');
    if (closeBtn) closeBtn.onclick = closeModal;

    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };
  },

  /**
   * Open Assignment Create / Edit Modal
   */
  async openAssignmentModal(assignmentId = null, presetType = null, presetCategory = '') {
    this.editingAssignmentId = assignmentId;
    const modal = document.getElementById('asg-form-modal');
    const titleEl = document.getElementById('asg-form-title');
    if (!modal) return;

    const unified = await AssignmentService.getUnifiedDates();
    const initialType = AssignmentService.isValidAssignmentType(presetType) ? presetType : 'مقروء';
    const initialCategory = AssignmentService.sanitizeCategory(presetCategory, initialType);

    let asg = {
      title: '',
      assignmentType: initialType,
      category: initialCategory,
      hours: '', // لا توجد قيمة افتراضية — يكتبها المشرف بنفسه
      level: '',
      published: false,
      description: '',
      sourceType: 'none',
      sourceUrl: '',
      startDate: unified.startDate,
      endDate: unified.endDate,
      points: 50,
      active: true,
      subtasks: [
        { id: 'sub_1', title: 'إنجاز التكليف', points: 50 }
      ]
    };

    if (assignmentId) {
      const found = await AssignmentService.getAssignmentById(assignmentId);
      if (found) {
        asg = JSON.parse(JSON.stringify(found));
        const normalizedType = AssignmentService.getAssignmentType(found);
        asg.assignmentType = AssignmentService.isValidAssignmentType(normalizedType) ? normalizedType : 'مقروء';
        asg.category = AssignmentService.getAssignmentCategory(found);
        const existingHours = AssignmentService.getAssignmentHours(found);
        asg.hours = existingHours !== null ? AssignmentService.formatHoursNumber(existingHours) : '';
        asg.level = String(found.level || '').trim();
        asg.published = found.published !== false;
      }
      titleEl.textContent = 'تعديل التكليف';
    } else {
      titleEl.textContent = presetCategory
        ? (initialType === 'مسموع' ? `إضافة مادة مسموعة (${presetCategory})` : `إضافة كتاب جديد (${presetCategory})`)
        : (presetType ? `إضافة تكليف جديد (${AssignmentService.getTypeLabel(initialType)})` : 'إضافة تكليف جديد');
    }

    this.currentFormData = asg;
    this.renderAssignmentModalForm();
    modal.classList.remove('hidden');
    modal.classList.add('active');
    modal.style.removeProperty('display');
    modal.style.display = 'flex';
    requestAnimationFrame(() => {
      const desc = document.getElementById('asg-input-desc');
      if (desc && desc.offsetParent !== null) {
        desc.style.height = 'auto';
        desc.style.height = `${Math.max(96, desc.scrollHeight)}px`;
      }
      document.querySelectorAll('#subtasks-list-container .subtask-title-input').forEach(ta => {
        if (ta.offsetParent !== null) {
          ta.style.height = 'auto';
          ta.style.height = `${Math.max(54, ta.scrollHeight)}px`;
        }
      });
    });

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('active');
      modal.style.display = 'none';
    };

    const closeBtn = document.getElementById('asg-form-close');
    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }

    modal.onclick = (e) => {
      if (e.target === modal) {
        closeModal();
      }
    };
  },

  /**
   * Render internal form inside assignment modal
   */
  renderAssignmentModalForm() {
    const body = document.getElementById('asg-form-body');
    if (!body) return;

    const asg = this.currentFormData;
    const officialTypes = ['إجباري', 'مقروء', 'مسموع', 'محفوظ'];
    const currentType = officialTypes.includes(asg.assignmentType) ? asg.assignmentType : 'مقروء';
    const supportsCat = AssignmentService.supportsCategory(currentType);
    const currentCategory = AssignmentService.sanitizeCategory(asg.category, currentType);
    const categorySuggestions = AssignmentService.getCategorySuggestions(this.cachedAssignments || [], currentType);
    const currentHoursStr = asg.hours !== undefined && asg.hours !== null ? String(asg.hours) : '';

    const regConfig = this.cachedAssignmentsConfig || AssignmentRegistrationService.getCachedConfig();
    const rlTargetHours = AssignmentRegistrationService.getRequiredReadingListeningHours(regConfig);
    const rlTargetLabel = AssignmentService.formatHoursNumber(rlTargetHours);

    let extraDetailsOpen = false;

    const buildSafeOpenHref = (rawUrl) => {
      const trimmed = String(rawUrl || '').trim();
      if (!trimmed) return '';
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
      if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) return `https://${trimmed}`;
      return '';
    };
    const initialSourceHref = buildSafeOpenHref(asg.sourceUrl || '');

    body.innerHTML = `
      <form id="asg-editor-form" class="flex flex-col flex-1 min-h-0" novalidate>
        <div id="asg-form-scroll" class="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
          <!-- Title (Required) -->
          <div class="space-y-1.5">
            <label for="asg-input-title" class="block text-xs font-extrabold text-slate-900">
              اسم التكليف <span class="text-rose-600" aria-hidden="true">*</span>
            </label>
            <input
              type="text"
              id="asg-input-title"
              required
              value="${Utils.escapeHtml(asg.title)}"
              class="w-full min-h-[46px] text-sm px-3.5 py-2.5 rounded-[14px] bg-white border border-slate-300 focus:ring-2 focus:ring-blue-900 focus:border-blue-900 focus:outline-hidden text-slate-950 font-semibold"
              placeholder="مثال: مختصر الأسماء والصفات"
            >
          </div>

          <!-- Type Selector: 2x2 Equal Grid (Fixed Order: إلزامي، مقروء، مسموع، محفوظ) -->
          <div class="space-y-1.5">
            <span class="block text-xs font-extrabold text-slate-900">
              نوع التكليف <span class="text-rose-600" aria-hidden="true">*</span>
            </span>
            <input type="hidden" id="asg-input-type" value="${Utils.escapeHtml(currentType)}">
            <div class="grid grid-cols-2 gap-2" role="radiogroup" aria-label="نوع التكليف">
              ${officialTypes.map(t => {
                const themeCls = AssignmentService.getTypeThemeClass(t);
                const selected = currentType === t;
                return `
                  <button
                    type="button"
                    role="radio"
                    aria-checked="${selected ? 'true' : 'false'}"
                    data-quick-type="${Utils.escapeHtml(t)}"
                    class="asg-quick-type-btn ${themeCls} w-full min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-[14px] text-xs font-extrabold border transition-all cursor-pointer active:scale-[0.99] ${
                      selected
                        ? 'cat-pill-solid shadow-xs'
                        : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                    }"
                  >
                    <span class="${selected ? 'text-white' : 'cat-icon-color'} shrink-0" aria-hidden="true">${AssignmentService.getTypeIconSvg(t, 'w-4 h-4')}</span>
                    <span class="truncate">${Utils.escapeHtml(AssignmentService.getTypeLabel(t))}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Hours Weight + Unit «ساعة» + Mandatory Quota Hint -->
          <div class="space-y-1.5">
            <label for="asg-input-hours" class="block text-xs font-extrabold text-slate-900">
              الوزن بالساعات <span class="text-rose-600" aria-hidden="true">*</span>
            </label>
            <div class="flex items-center rounded-[14px] bg-white border border-slate-300 focus-within:ring-2 focus-within:ring-blue-900 focus-within:border-blue-900 overflow-hidden">
              <input
                type="text"
                inputmode="decimal"
                id="asg-input-hours"
                required
                value="${Utils.escapeHtml(currentHoursStr)}"
                class="flex-1 min-w-0 min-h-[46px] text-sm px-3.5 py-2.5 bg-transparent focus:outline-hidden font-black tabular-nums text-slate-950"
                placeholder="مثال: 1.5 أو 3"
              >
              <span class="px-3.5 py-2.5 text-xs font-extrabold text-slate-500 bg-slate-50 border-r border-slate-200 select-none shrink-0">ساعة</span>
            </div>
            <p id="asg-hours-mandatory-hint" class="${currentType === 'إجباري' ? '' : 'hidden'} text-[11px] font-semibold text-slate-500 pr-1">
              لا يدخل في نصاب <bdi dir="ltr">${rlTargetLabel}</bdi> ساعة
            </p>
          </div>

          <!-- Folder / Category (shown for مقروء and مسموع) -->
          <div id="asg-category-wrap" class="${supportsCat ? '' : 'hidden'} ${AssignmentService.getTypeThemeClass(currentType)} cat-header-open border border-[var(--cat-border)] p-3.5 rounded-[14px] space-y-2">
            <div class="flex items-center justify-between gap-2">
              <label id="asg-category-label" for="asg-input-category" class="block text-xs font-extrabold text-slate-900">
                ${currentType === 'مسموع' ? 'المجلد / التصنيف داخل المسموع' : 'المجلد / التصنيف داخل المقروء'}
              </label>
              <button type="button" id="asg-clear-category-btn" class="${currentCategory ? '' : 'hidden'} text-[11px] font-bold text-stone-500 hover:text-slate-900 cursor-pointer">مسح التصنيف</button>
            </div>
            <input
              type="text"
              id="asg-input-category"
              maxlength="80"
              value="${Utils.escapeHtml(currentCategory)}"
              class="w-full min-h-[44px] text-xs sm:text-sm px-3.5 py-2.5 rounded-[14px] bg-white border border-slate-300 focus:ring-2 focus:ring-blue-900 focus:border-blue-900 focus:outline-hidden font-semibold text-slate-900"
              placeholder="${categorySuggestions.length > 0 ? 'اكتب اسم مجلد جديد أو اختر من المجلدات الموجودة أدناه' : 'اكتب اسم المجلد الجديد'}"
            >
            <div id="asg-category-suggestions" class="${categorySuggestions.length > 0 ? 'flex' : 'hidden'} items-center gap-1.5 flex-wrap pt-0.5">
              ${categorySuggestions.map(cat => `
                <button type="button" data-quick-cat="${Utils.escapeHtml(cat)}" class="asg-quick-cat-btn px-3 py-1.5 rounded-[14px] text-[11px] font-bold border transition-colors cursor-pointer ${
                  currentCategory === cat
                    ? 'cat-pill-solid shadow-2xs'
                    : 'bg-white text-slate-700 border-stone-200 hover:bg-stone-50'
                }">${Utils.escapeHtml(cat)}</button>
              `).join('')}
            </div>
          </div>

          <!-- Publish / Draft Status Toggle (Green for Published, Amber for Draft + Status Label) -->
          <div class="flex items-center justify-between gap-3 p-3.5 rounded-[14px] bg-stone-50/90 border border-stone-200/90">
            <div class="min-w-0">
              <div class="text-xs font-extrabold text-slate-900">حالة النشر للطلاب</div>
              <div id="asg-published-hint" class="text-[11px] font-medium mt-0.5 ${asg.published ? 'text-emerald-700' : 'text-amber-700'}">
                ${asg.published ? 'ظاهر للطلاب في شاشة التسجيل' : 'مخفي عن الطلاب حتى يتم نشره'}
              </div>
            </div>
            <label class="inline-flex items-center gap-2.5 cursor-pointer shrink-0 select-none" aria-label="تبديل حالة النشر بين منشور ومسودة">
              <span id="asg-published-status-text" class="text-xs font-black whitespace-nowrap ${asg.published ? 'text-emerald-700' : 'text-amber-700'}">
                ${asg.published ? 'منشور' : 'مسودة'}
              </span>
              <span class="relative inline-flex items-center">
                <input type="checkbox" id="asg-input-published" class="sr-only peer" ${asg.published ? 'checked' : ''}>
                <span class="w-12 h-7 bg-amber-500 peer-focus:outline-hidden peer-focus:ring-2 peer-focus:ring-blue-900/25 rounded-full peer peer-checked:bg-emerald-600 transition-colors after:content-[''] after:absolute after:top-0.5 after:right-0.5 after:bg-white after:rounded-full after:h-6 after:w-6 after:shadow-xs after:transition-transform peer-checked:after:-translate-x-5"></span>
              </span>
            </label>
          </div>

          <input type="hidden" id="asg-input-start" value="${asg.startDate || ''}">
          <input type="hidden" id="asg-input-end" value="${asg.endDate || ''}">
          <input type="hidden" id="asg-input-points" value="${Number(asg.points) || 50}">

          <!-- Collapsible Extra Details: Description, Source URL & Subtasks -->
          <div class="rounded-[14px] border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              id="asg-extra-details-toggle"
              aria-expanded="${extraDetailsOpen ? 'true' : 'false'}"
              aria-controls="asg-extra-details-panel"
              class="w-full min-h-[50px] px-3.5 py-3 bg-slate-50/80 hover:bg-slate-100/80 transition-colors flex items-center justify-between gap-2.5 text-right cursor-pointer"
            >
              <div class="min-w-0">
                <div class="text-xs font-extrabold text-slate-900">تفاصيل إضافية</div>
                <div class="text-[11px] font-medium text-slate-500 truncate mt-0.5">الوصف، رابط المصدر، المهام الفرعية</div>
              </div>
              <svg id="asg-extra-details-chevron" class="w-4 h-4 text-slate-500 transition-transform duration-200 shrink-0 ${extraDetailsOpen ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
              </svg>
            </button>

            <div id="asg-extra-details-panel" class="${extraDetailsOpen ? '' : 'hidden'} p-3.5 space-y-4 border-t border-slate-200/80 bg-white">
              <!-- Auto-growing Description (min 3-4 lines, no internal scroll or resize grip) -->
              <div class="space-y-1.5">
                <label for="asg-input-desc" class="block text-xs font-bold text-slate-800">وصف التكليف</label>
                <textarea
                  id="asg-input-desc"
                  rows="3"
                  class="w-full min-h-[96px] text-xs sm:text-sm p-3 rounded-[14px] border border-slate-300 bg-white focus:ring-2 focus:ring-blue-900 focus:border-blue-900 focus:outline-hidden resize-none overflow-hidden leading-relaxed text-slate-900"
                  placeholder="أضف وصفاً موجزاً للتكليف..."
                >${Utils.escapeHtml(asg.description || '')}</textarea>
              </div>

              <!-- Source URL (dir="ltr" + Open Link Icon) -->
              <div class="space-y-1.5">
                <label for="asg-input-source-url" class="block text-xs font-bold text-slate-800">رابط المصدر</label>
                <div class="flex items-center rounded-[14px] border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-blue-900 focus-within:border-blue-900 overflow-hidden">
                  <input
                    type="url"
                    dir="ltr"
                    id="asg-input-source-url"
                    value="${Utils.escapeHtml(asg.sourceUrl || '')}"
                    class="flex-1 min-w-0 min-h-[44px] text-xs sm:text-sm px-3.5 py-2.5 bg-transparent focus:outline-hidden text-left text-slate-900 font-medium"
                    placeholder="https://..."
                  >
                  <a
                    id="asg-open-source-url-link"
                    href="${initialSourceHref ? Utils.escapeHtml(initialSourceHref) : '#'}"
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="فتح رابط المصدر"
                    aria-disabled="${initialSourceHref ? 'false' : 'true'}"
                    tabindex="${initialSourceHref ? '0' : '-1'}"
                    title="${initialSourceHref ? 'فتح الرابط في علامة تبويب جديدة' : 'أدخل رابطاً لفتحه'}"
                    class="w-11 h-11 min-w-[44px] min-h-[44px] inline-flex items-center justify-center border-r border-slate-200 text-blue-900 hover:bg-blue-50 transition-colors shrink-0 ${
                      initialSourceHref ? '' : 'pointer-events-none opacity-35'
                    }"
                  >
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/>
                    </svg>
                  </a>
                </div>
              </div>

              <!-- Subtasks Builder -->
              <div class="pt-3 border-t border-slate-200/80 space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-extrabold text-slate-900">المهام الفرعية</span>
                  <button
                    type="button"
                    id="btn-add-subtask"
                    class="min-h-[40px] px-3.5 py-1.5 text-xs font-extrabold text-blue-950 bg-blue-50/90 hover:bg-blue-100 rounded-[14px] border border-blue-200/80 transition-colors cursor-pointer"
                  >
                    + إضافة مهمة فرعية
                  </button>
                </div>

                <div id="subtasks-list-container" class="space-y-2.5"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- Sticky Bottom Action Bar -->
        <div class="shrink-0 sticky bottom-0 z-10 px-4 sm:px-6 py-3 pb-safe bg-white/95 backdrop-blur-xs border-t border-slate-200 flex items-center gap-2.5">
          <button
            type="submit"
            id="asg-form-save-btn"
            class="flex-1 min-h-[46px] px-5 py-2.5 text-sm font-extrabold text-white bg-blue-900 hover:bg-blue-950 active:scale-[0.99] rounded-[14px] shadow-xs cursor-pointer transition-all"
          >حفظ التكليف</button>
          <button
            type="button"
            id="asg-form-cancel-btn"
            class="min-h-[46px] px-5 py-2.5 text-sm font-bold text-slate-700 bg-slate-100 hover:bg-slate-200/80 active:scale-[0.99] rounded-[14px] cursor-pointer transition-all shrink-0"
          >إلغاء</button>
        </div>
      </form>
    `;

    this.renderSubtaskRows();

    const closeAssignmentModal = () => {
      const modal = document.getElementById('asg-form-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('active');
        modal.style.display = 'none';
      }
    };

    const autoGrowTextarea = (el, minPx = 96) => {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.max(minPx, el.scrollHeight)}px`;
    };

    const descEl = body.querySelector('#asg-input-desc');
    if (descEl) {
      autoGrowTextarea(descEl, 96);
      descEl.addEventListener('input', () => autoGrowTextarea(descEl, 96));
    }

    const sourceUrlEl = body.querySelector('#asg-input-source-url');
    const openSourceLinkEl = body.querySelector('#asg-open-source-url-link');
    const syncSourceLinkBtn = () => {
      if (!openSourceLinkEl || !sourceUrlEl) return;
      const href = buildSafeOpenHref(sourceUrlEl.value);
      if (href) {
        openSourceLinkEl.setAttribute('href', href);
        openSourceLinkEl.setAttribute('aria-disabled', 'false');
        openSourceLinkEl.setAttribute('tabindex', '0');
        openSourceLinkEl.setAttribute('title', 'فتح الرابط في علامة تبويب جديدة');
        openSourceLinkEl.classList.remove('pointer-events-none', 'opacity-35');
      } else {
        openSourceLinkEl.setAttribute('href', '#');
        openSourceLinkEl.setAttribute('aria-disabled', 'true');
        openSourceLinkEl.setAttribute('tabindex', '-1');
        openSourceLinkEl.setAttribute('title', 'أدخل رابطاً لفتحه');
        openSourceLinkEl.classList.add('pointer-events-none', 'opacity-35');
      }
    };
    sourceUrlEl?.addEventListener('input', syncSourceLinkBtn);

    const extraToggleBtn = body.querySelector('#asg-extra-details-toggle');
    const extraPanelEl = body.querySelector('#asg-extra-details-panel');
    const extraChevronEl = body.querySelector('#asg-extra-details-chevron');
    extraToggleBtn?.addEventListener('click', () => {
      extraDetailsOpen = !extraDetailsOpen;
      extraToggleBtn.setAttribute('aria-expanded', extraDetailsOpen ? 'true' : 'false');
      extraPanelEl?.classList.toggle('hidden', !extraDetailsOpen);
      extraChevronEl?.classList.toggle('rotate-180', extraDetailsOpen);
      if (extraDetailsOpen) {
        autoGrowTextarea(descEl, 96);
        body.querySelectorAll('#subtasks-list-container .subtask-title-input').forEach(ta => autoGrowTextarea(ta, 54));
      }
    });

    const typeInputEl = body.querySelector('#asg-input-type');
    const hoursMandatoryHintEl = body.querySelector('#asg-hours-mandatory-hint');
    const categoryWrapEl = body.querySelector('#asg-category-wrap');
    const categoryLabelEl = body.querySelector('#asg-category-label');
    const categoryInputEl = body.querySelector('#asg-input-category');
    const categorySuggestionsEl = body.querySelector('#asg-category-suggestions');
    const clearCategoryBtn = body.querySelector('#asg-clear-category-btn');

    const syncQuickCategoryButtons = () => {
      const val = (categoryInputEl?.value || '').trim();
      if (clearCategoryBtn) clearCategoryBtn.classList.toggle('hidden', !val);
      body.querySelectorAll('.asg-quick-cat-btn').forEach(btn => {
        const selected = btn.dataset.quickCat === val;
        btn.className = `asg-quick-cat-btn px-3 py-1.5 rounded-[14px] text-[11px] font-bold border transition-colors cursor-pointer ${
          selected
            ? 'cat-pill-solid shadow-2xs'
            : 'bg-white text-slate-700 border-stone-200 hover:bg-stone-50'
        }`;
      });
    };

    const renderCategorySuggestionsForType = (targetType) => {
      if (!categoryWrapEl) return;
      const isSupported = AssignmentService.supportsCategory(targetType);
      categoryWrapEl.classList.toggle('hidden', !isSupported);
      if (!isSupported) return;

      categoryWrapEl.classList.remove('cat-theme-mandatory', 'cat-theme-read', 'cat-theme-listen', 'cat-theme-memorize');
      categoryWrapEl.classList.add(AssignmentService.getTypeThemeClass(targetType));

      if (categoryLabelEl) {
        categoryLabelEl.textContent = targetType === 'مسموع'
          ? 'المجلد / التصنيف داخل المسموع'
          : 'المجلد / التصنيف داخل المقروء';
      }

      const suggestions = AssignmentService.getCategorySuggestions(this.cachedAssignments || [], targetType);
      if (categoryInputEl) {
        categoryInputEl.placeholder = suggestions.length > 0
          ? 'اكتب اسم مجلد جديد أو اختر من المجلدات الموجودة أدناه'
          : 'اكتب اسم المجلد الجديد';
      }

      if (categorySuggestionsEl) {
        if (suggestions.length === 0) {
          categorySuggestionsEl.innerHTML = '';
          categorySuggestionsEl.classList.add('hidden');
          categorySuggestionsEl.classList.remove('flex');
        } else {
          const curVal = (categoryInputEl?.value || '').trim();
          categorySuggestionsEl.classList.remove('hidden');
          categorySuggestionsEl.classList.add('flex');
          categorySuggestionsEl.innerHTML = suggestions.map(cat => `
            <button type="button" data-quick-cat="${Utils.escapeHtml(cat)}" class="asg-quick-cat-btn px-3 py-1.5 rounded-[14px] text-[11px] font-bold border transition-colors cursor-pointer ${
              curVal === cat
                ? 'cat-pill-solid shadow-2xs'
                : 'bg-white text-slate-700 border-stone-200 hover:bg-stone-50'
            }">${Utils.escapeHtml(cat)}</button>
          `).join('');
          categorySuggestionsEl.querySelectorAll('.asg-quick-cat-btn').forEach(btn => {
            btn.addEventListener('click', () => {
              if (categoryInputEl) categoryInputEl.value = btn.dataset.quickCat || '';
              syncQuickCategoryButtons();
            });
          });
        }
      }
      syncQuickCategoryButtons();
    };

    body.querySelectorAll('.asg-quick-cat-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (categoryInputEl) categoryInputEl.value = btn.dataset.quickCat || '';
        syncQuickCategoryButtons();
      });
    });
    categoryInputEl?.addEventListener('input', syncQuickCategoryButtons);
    const titleInputEl = body.querySelector('#asg-input-title');
    titleInputEl?.addEventListener('input', () => {
      const curType = (typeInputEl?.value || '').trim();
      if (curType !== 'مسموع' || !categoryInputEl) return;
      const curCat = (categoryInputEl.value || '').trim();
      if (!curCat || AssignmentService.LISTENING_DEFAULT_FOLDERS.includes(curCat)) {
        categoryInputEl.value = AssignmentService.getDefaultListeningCategory(titleInputEl.value);
        syncQuickCategoryButtons();
      }
    });
    clearCategoryBtn?.addEventListener('click', () => {
      if (categoryInputEl) categoryInputEl.value = '';
      syncQuickCategoryButtons();
      categoryInputEl?.focus();
    });

    const syncQuickTypeButtons = () => {
      const val = (typeInputEl?.value || '').trim();
      renderCategorySuggestionsForType(val);
      if (hoursMandatoryHintEl) {
        hoursMandatoryHintEl.classList.toggle('hidden', val !== 'إجباري');
      }
      body.querySelectorAll('.asg-quick-type-btn').forEach(btn => {
        const t = btn.dataset.quickType || 'مقروء';
        const themeCls = AssignmentService.getTypeThemeClass(t);
        const selected = t === val;
        btn.setAttribute('aria-checked', selected ? 'true' : 'false');
        btn.className = `asg-quick-type-btn ${themeCls} w-full min-h-[46px] inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-[14px] text-xs font-extrabold border transition-all cursor-pointer active:scale-[0.99] ${
          selected
            ? 'cat-pill-solid shadow-xs'
            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
        }`;
        const iconWrap = btn.querySelector('span');
        if (iconWrap) iconWrap.className = `${selected ? 'text-white' : 'cat-icon-color'} shrink-0`;
      });
    };

    body.querySelectorAll('.asg-quick-type-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (typeInputEl) typeInputEl.value = btn.dataset.quickType || 'مقروء';
        syncQuickTypeButtons();
      });
    });

    const publishedToggleEl = body.querySelector('#asg-input-published');
    const publishedHintEl = body.querySelector('#asg-published-hint');
    const publishedStatusTextEl = body.querySelector('#asg-published-status-text');
    publishedToggleEl?.addEventListener('change', () => {
      const isPub = Boolean(publishedToggleEl.checked);
      if (publishedHintEl) {
        publishedHintEl.textContent = isPub
          ? 'ظاهر للطلاب في شاشة التسجيل'
          : 'مخفي عن الطلاب حتى يتم نشره';
        publishedHintEl.className = `text-[11px] font-medium mt-0.5 ${isPub ? 'text-emerald-700' : 'text-amber-700'}`;
      }
      if (publishedStatusTextEl) {
        publishedStatusTextEl.textContent = isPub ? 'منشور' : 'مسودة';
        publishedStatusTextEl.className = `text-xs font-black whitespace-nowrap ${isPub ? 'text-emerald-700' : 'text-amber-700'}`;
      }
    });

    body.querySelector('#asg-form-cancel-btn')?.addEventListener('click', (e) => {
      e.preventDefault();
      closeAssignmentModal();
    });

    body.querySelector('#btn-add-subtask')?.addEventListener('click', () => {
      this.syncSubtasksFromInputs();
      const count = this.currentFormData.subtasks.length + 1;
      this.currentFormData.subtasks.push({
        id: `sub_${Date.now()}_${count}`,
        title: `المهمة ${count}`,
        points: 10,
        allowImageUpload: false
      });
      this.renderSubtaskRows();
      const inputs = body.querySelectorAll('#subtasks-list-container .subtask-title-input');
      const lastInput = inputs[inputs.length - 1];
      if (lastInput) {
        lastInput.focus();
        lastInput.select();
      }
    });

    const form = body.querySelector('#asg-editor-form');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saveBtn = document.getElementById('asg-form-save-btn');
        try {
          const titleInput = document.getElementById('asg-input-title');
          const title = (titleInput?.value || '').trim();
          if (!title) {
            Utils.showToast('يرجى إدخال اسم التكليف أولاً', 'warning');
            titleInput?.focus();
            return;
          }

          const assignmentType = (document.getElementById('asg-input-type')?.value || '').trim();
          if (!AssignmentService.isValidAssignmentType(assignmentType)) {
            Utils.showToast('يرجى اختيار نوع التكليف (المسار الإلزامي / مقروء / مسموع / محفوظ)', 'warning');
            return;
          }

          const hoursInput = document.getElementById('asg-input-hours');
          const parsedHours = AssignmentService.parsePositiveHours(hoursInput?.value || '');
          if (parsedHours === null) {
            Utils.showToast('يرجى إدخال الوزن بالساعات كرقم موجب أكبر من صفر (مثال: 1.5 أو 3)', 'warning');
            hoursInput?.focus();
            return;
          }

          const description = (document.getElementById('asg-input-desc')?.value || '').trim();
          let sourceUrl = (document.getElementById('asg-input-source-url')?.value || '').trim();
          if (sourceUrl && !sourceUrl.startsWith('http://') && !sourceUrl.startsWith('https://')) {
            sourceUrl = 'https://' + sourceUrl;
          }
          const sourceType = sourceUrl ? 'link' : 'none';
          const startDate = document.getElementById('asg-input-start')?.value || this.currentFormData.startDate || '2026-09-01';
          const endDate = document.getElementById('asg-input-end')?.value || this.currentFormData.endDate || '2026-10-30';

          this.syncSubtasksFromInputs();
          if (this.currentFormData.subtasks.length === 0) {
            this.currentFormData.subtasks = [{
              id: `sub_${Date.now()}_1`,
              title: `إنجاز ${title}`,
              points: 50
            }];
          }

          const category = AssignmentService.sanitizeCategory(
            document.getElementById('asg-input-category')?.value || '',
            assignmentType
          );

          const isPublishedChecked = Boolean(document.getElementById('asg-input-published')?.checked);

          const payload = {
            title,
            assignmentType,
            category,
            hours: parsedHours,
            level: '',
            description,
            sourceType,
            sourceUrl,
            startDate,
            endDate,
            published: isPublishedChecked,
            active: true,
            subtasks: this.currentFormData.subtasks
          };

          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = 'جاري الحفظ...';
          }

          if (this.editingAssignmentId) {
            await AssignmentService.updateAssignment(this.editingAssignmentId, payload);
            Utils.showToast('تم حفظ وتحديث التكليف بنجاح ✓', 'success');
          } else {
            await AssignmentService.createAssignment(payload);
            Utils.showToast(
              isPublishedChecked
                ? `تم حفظ ونشر التكليف في قسم «${AssignmentService.getTypeLabel(assignmentType)}» ✓`
                : `تم حفظ التكليف كمسودة في قسم «${AssignmentService.getTypeLabel(assignmentType)}»`,
              'success'
            );
          }

          SupervisorCatalogUI.openTypes.add(assignmentType);
          if (AssignmentService.supportsCategory(assignmentType) && category) {
            SupervisorCatalogUI.openFolders.add(`${assignmentType}::${category}`);
          }
          closeAssignmentModal();
          await this.loadAll();
        } catch (err) {
          console.error('Assignment save error:', err);
          Utils.showToast(err.message || 'حدث خطأ أثناء حفظ التكليف', 'error');
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'حفظ التكليف';
          }
        }
      });
    }
  },

  /**
   * Helper to sync subtasks array from live DOM inputs
   */
  syncSubtasksFromInputs() {
    const container = document.getElementById('subtasks-list-container');
    if (!container || !this.currentFormData?.subtasks) return;

    container.querySelectorAll('.subtask-title-input').forEach((inp, idx) => {
      if (this.currentFormData.subtasks[idx]) {
        this.currentFormData.subtasks[idx].title = (inp.value || '').trim() || `المهمة ${idx + 1}`;
      }
    });

    container.querySelectorAll('.subtask-points-input').forEach((inp, idx) => {
      if (this.currentFormData.subtasks[idx]) {
        this.currentFormData.subtasks[idx].points = Math.max(0, Number(inp.value) || 0);
      }
    });

    container.querySelectorAll('.subtask-image-toggle-input').forEach((chk, idx) => {
      if (this.currentFormData.subtasks[idx]) {
        this.currentFormData.subtasks[idx].allowImageUpload = Boolean(chk.checked);
      }
    });
  },

  renderSubtaskRows() {
    const container = document.getElementById('subtasks-list-container');
    if (!container) return;

    const subtasks = this.currentFormData.subtasks;
    if (subtasks.length === 0) {
      container.innerHTML = `
        <div class="p-3 rounded-[14px] bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500 font-medium">
          لا توجد مهام فرعية بعد — ستُنشأ مهمة إنجاز تلقائياً عند الحفظ.
        </div>
      `;
      return;
    }

    container.innerHTML = subtasks.map((st, idx) => {
      const hasImg = Boolean(st?.allowImageUpload);
      return `
        <div class="p-2.5 rounded-[14px] border transition-colors space-y-2 ${hasImg ? 'bg-blue-50/40 border-blue-200/80' : 'bg-slate-50/80 border-slate-200'}">
          <textarea
            rows="2"
            class="subtask-title-input w-full text-xs sm:text-sm p-2.5 rounded-[14px] border border-slate-300 bg-white focus:ring-2 focus:ring-blue-900 focus:border-blue-900 focus:outline-hidden resize-none overflow-hidden leading-snug text-slate-900 font-semibold"
            data-index="${idx}"
            placeholder="اكتب عنوان المهمة الفرعية..."
            required
          >${Utils.escapeHtml(st.title)}</textarea>
          <input type="hidden" class="subtask-points-input" value="${Number(st.points) || 10}" data-index="${idx}">

          <div class="flex items-center justify-between gap-2">
            <label class="inline-flex items-center gap-2 cursor-pointer select-none min-h-[36px] pr-1">
              <svg class="w-4 h-4 shrink-0 ${hasImg ? 'text-blue-800' : 'text-slate-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/>
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"/>
              </svg>
              <span class="text-xs font-bold ${hasImg ? 'text-slate-900' : 'text-slate-600'}">تتطلب صورة</span>
              <span class="relative inline-flex items-center">
                <input
                  type="checkbox"
                  class="subtask-image-toggle-input sr-only peer"
                  data-index="${idx}"
                  ${hasImg ? 'checked' : ''}
                >
                <span class="w-9 h-5 bg-slate-300 peer-focus:outline-hidden peer-focus:ring-2 peer-focus:ring-blue-900/25 rounded-full peer peer-checked:bg-blue-800 transition-colors after:content-[''] after:absolute after:top-0.5 after:right-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:shadow-xs after:transition-transform peer-checked:after:-translate-x-4"></span>
              </span>
            </label>

            <button
              type="button"
              class="subtask-remove-btn w-11 h-11 min-w-[44px] min-h-[44px] -my-1 -ml-1 inline-flex items-center justify-center rounded-[14px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition-all cursor-pointer shrink-0"
              data-index="${idx}"
              aria-label="حذف المهمة الفرعية"
              title="حذف المهمة"
            >
              <svg class="w-4 h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
              </svg>
            </button>
          </div>
        </div>
      `;
    }).join('');

    const autoGrowSubtask = (el) => {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.max(54, el.scrollHeight)}px`;
    };

    // Attach listeners
    container.querySelectorAll('.subtask-title-input').forEach(input => {
      autoGrowSubtask(input);
      input.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.index);
        if (subtasks[idx]) subtasks[idx].title = e.target.value;
        autoGrowSubtask(e.target);
      });
    });

    container.querySelectorAll('.subtask-image-toggle-input').forEach(chk => {
      chk.addEventListener('change', () => {
        this.syncSubtasksFromInputs();
        const idx = Number(chk.dataset.index);
        if (subtasks[idx]) {
          subtasks[idx].allowImageUpload = Boolean(chk.checked);
          this.renderSubtaskRows();
        }
      });
    });

    container.querySelectorAll('.subtask-remove-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.syncSubtasksFromInputs();
        const idx = Number(btn.dataset.index);
        subtasks.splice(idx, 1);
        this.renderSubtaskRows();
      });
    });
  },

  /**
   * Modal to add a new student directly into Firestore and Storage
   */
  async openAddStudentModal() {
    let modal = document.getElementById('add-student-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'add-student-modal';
      modal.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs transition-opacity';
      document.body.appendChild(modal);
    }

    const mahaden = await UserService.getMahaden();

    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-stone-200 space-y-5 text-slate-900 animate-in fade-in zoom-in-95 duration-200">
        <div class="flex items-center justify-between pb-3 border-b border-stone-100">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-xl bg-blue-100 text-blue-900 flex items-center justify-center font-bold">
              <svg class="w-5 h-5 text-blue-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z"/></svg>
            </div>
            <div>
              <h3 class="text-base sm:text-lg font-bold text-slate-900">إضافة طالب جديد</h3>
              <p class="text-[11px] text-stone-500">سيظهر فوراً لمسؤول التحضير وفي غرفة القيادة</p>
            </div>
          </div>
          <button type="button" id="close-add-student-modal" class="p-1.5 text-stone-400 hover:text-stone-700 rounded-lg hover:bg-stone-100 cursor-pointer">
            ✕
          </button>
        </div>

        <form id="add-student-form" class="space-y-4">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">اسم الطالب الكامل *</label>
            <input type="text" id="new-student-name" required placeholder="مثال: عبد الله بن محمد القحطاني" class="w-full text-xs sm:text-sm p-3 rounded-xl border border-stone-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-700 focus:outline-hidden">
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">المحضن التعليمي *</label>
            <select id="new-student-mahad" required class="w-full text-xs sm:text-sm p-3 rounded-xl border border-stone-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-700 focus:outline-hidden bg-white">
              ${mahaden.map(m => `
                <option value="${m.id}" data-name="${m.name}" ${m.id === this.selectedMahadFilter ? 'selected' : ''}>
                  ${m.name} (${m.track} - ${m.neighborhood})
                </option>
              `).join('')}
            </select>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">معرّف الطالب أو UID بالفايربيز (اختياري)</label>
            <input type="text" id="new-student-id-email" placeholder="اتركه فارغاً للتوليد التلقائي أو ضع UID للطالب" class="w-full text-xs sm:text-sm p-3 rounded-xl border border-stone-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-700 focus:outline-hidden font-mono text-xs">
            <span class="text-[10px] text-stone-400 mt-1 block">إذا كان للطالب حساب UID بالفايربيز ضعه هنا لربط الدخول مباشرة.</span>
          </div>

          <div class="pt-3 border-t border-stone-100 flex items-center justify-end gap-2.5">
            <button type="button" id="cancel-add-student" class="px-4 py-2.5 rounded-xl border border-stone-200 text-stone-600 hover:bg-stone-50 font-semibold text-xs cursor-pointer">
              إلغاء
            </button>
            <button type="submit" id="submit-add-student-btn" class="px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center gap-1.5 cursor-pointer">
              <span>تأكيد الإضافة والحفظ</span>
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>
            </button>
          </div>
        </form>
      </div>
    `;

    modal.classList.remove('hidden');
    modal.style.display = 'flex';

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    };

    modal.querySelector('#close-add-student-modal')?.addEventListener('click', closeModal);
    modal.querySelector('#cancel-add-student')?.addEventListener('click', closeModal);

    const form = modal.querySelector('#add-student-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = modal.querySelector('#new-student-name').value.trim();
      const mahadSelect = modal.querySelector('#new-student-mahad');
      const mahadId = mahadSelect.value;
      const mahadName = mahadSelect.options[mahadSelect.selectedIndex]?.dataset.name || mahaden.find(m => m.id === mahadId)?.name || '';
      const customInput = modal.querySelector('#new-student-id-email').value.trim();

      let studentId = undefined;
      let email = undefined;
      if (customInput) {
        if (customInput.includes('@')) {
          email = customInput;
        } else {
          studentId = customInput;
        }
      }

      const submitBtn = modal.querySelector('#submit-add-student-btn');
      submitBtn.disabled = true;
      submitBtn.textContent = 'جارٍ الحفظ...';

      try {
        await UserService.addStudent({
          id: studentId,
          name,
          mahadId,
          mahadName,
          email
        });
        Utils.showToast(`تمت إضافة الطالب «${name}» بنجاح ويظهر فوراً في التحضير وغرفة القيادة`, 'success');
        closeModal();
        await this.loadAll();
      } catch (err) {
        Utils.showToast(err.message || 'حدث خطأ أثناء إضافة الطالب', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'تأكيد الإضافة والحفظ';
      }
    });
  },

  /**
   * Standalone Top-Level Notifications Section (الإشعارات — القسم الثالث في الخيارات الرئيسية)
   * Loads student rankings & mahaden cleanly even when entered directly from the Hub.
   */
  async renderStandaloneNotifications(container) {
    if (!container) return;
    this.isMahadPortalMode = false;
    this._notifRenderedStudentCount = 0;

    // Phase 1: Instant local cache hydration if datasets not yet populated
    if (!this.cachedAggregates || this.cachedAggregates.length === 0) {
      const localUsers = Storage.getUsers() || [];
      const cachedStudents = localUsers.filter(u => u && u.role === 'student' && !UserService.isDeletedStudent?.(u));
      const cachedAssignments = Storage.getAssignments() || [];
      const cachedAttendance = Storage.getAttendance() || [];
      const cachedProgress = Storage.getProgress() || {};
      const cachedMahaden = Storage.getMahaden() || INITIAL_DATA.mahaden || [];
      if (cachedStudents.length > 0) {
        await this.processDatasets(cachedStudents, cachedAssignments, cachedAttendance, cachedProgress, cachedMahaden, { skipActiveRender: true });
      }
    }

    await this.renderNotificationsCenter(container, true);

    // Phase 2: Silent background refresh of student aggregates (re-renders only if list was initially empty)
    try {
      const [freshStudents, freshAssignments, freshAttendance, freshProgress, freshMahaden] = await Promise.all([
        UserService.getStudents(),
        AssignmentService.getAllAssignments(),
        AttendanceService.getAllAttendance(),
        ProgressService.getAllProgress(),
        UserService.getMahaden()
      ]);
      await this.processDatasets(freshStudents, freshAssignments, freshAttendance, freshProgress, freshMahaden, { skipActiveRender: true });
      if (this._notifRenderedStudentCount === 0 && container.isConnected) {
        await this.renderNotificationsCenter(container, true);
      }
    } catch (err) {
      console.warn('Standalone notifications background sync notice:', err);
    }
  },

  /**
   * 6. Notifications Command Center (الإشعارات) — General Supervisor Only
   * - Device push summary (Android / iOS PWA / Browser)
   * - Custom notification composer with mobile live preview
   * - Target selection modes including interactive Leaderboard picker (قائمة الترتيب العام)
   * - Automatic notification triggers & editable text templates
   * - Sent notifications history log
   */
  async renderNotificationsCenter(content, forceReinit = false) {
    const allAggregates = [...(this.cachedAggregates || [])];
    const mahaden = this.cachedMahaden || [];

    // Guard against background Phase-2 refresh wiping active supervisor input if already populated
    const existingRoot = document.getElementById('sup-notif-root');
    if (existingRoot && !forceReinit && this._notifRenderedStudentCount > 0) {
      return;
    }
    this._notifRenderedStudentCount = allAggregates.length;

    if (!this.notifTargetMahad && mahaden.length > 0) {
      this.notifTargetMahad = mahaden[0].id;
    }

    // Sort all students identically to renderLeaderboard (Total earned points desc -> overall % desc -> Arabic name asc)
    const rankedStudents = [...allAggregates].sort((a, b) => {
      const ptsA = Number(a?.stats?.totalEarnedPoints) || 0;
      const ptsB = Number(b?.stats?.totalEarnedPoints) || 0;
      if (ptsB !== ptsA) return ptsB - ptsA;
      const pctA = Number(a?.stats?.overallPercentage) || 0;
      const pctB = Number(b?.stats?.overallPercentage) || 0;
      if (pctB !== pctA) return pctB - pctA;
      return String(a?.student?.name || '').localeCompare(String(b?.student?.name || ''), 'ar');
    });

    // Global rank lookup (1-indexed across full cohort)
    const rankMap = new Map();
    rankedStudents.forEach((item, idx) => {
      if (item?.student?.id) rankMap.set(item.student.id, idx + 1);
    });

    const [{ rules }, subCleanupResult, initialSentLog] = await Promise.all([
      NotificationService.getNotificationConfig(),
      NotificationService.cleanupAndGetActiveSubscriptions({ cleanupStale: true }),
      NotificationService.getSentNotifications()
    ]);
    let sentLog = Array.isArray(initialSentLog) ? initialSentLog : [];
    const subscriptions = subCleanupResult?.subscriptions || [];
    if (subCleanupResult?.deletedCount > 0) {
      Utils.showToast(`تم تنظيف ${subCleanupResult.deletedCount} سجل قديم غير نشط ✓`, 'success', 4000);
    }

    // Map userId -> registered device platforms & breakdown counts
    const userDevicesMap = new Map();
    let androidCount = 0;
    let iosCount = 0;
    let desktopCount = 0;
    const uniqueUsersWithDevices = new Set();

    subscriptions.forEach(sub => {
      if (!sub || !sub.userId) return;
      uniqueUsersWithDevices.add(sub.userId);
      if (sub.platform === 'android') androidCount++;
      else if (sub.platform === 'ios') iosCount++;
      else desktopCount++;

      const list = userDevicesMap.get(sub.userId) || [];
      list.push(sub.platform || 'desktop');
      userDevicesMap.set(sub.userId, list);
    });

    // Split students into activated vs not-yet-activated for mobile push notifications (Arabic alphabetical)
    const platformNameAr = { android: 'أندرويد', ios: 'آيفون', desktop: 'متصفح' };
    const activatedStudents = rankedStudents
      .filter(it => it?.student?.id && userDevicesMap.has(it.student.id))
      .map(it => ({
        id: it.student.id,
        name: it.student.name || '',
        mahadName: it.student.mahadName || '',
        platforms: Array.from(new Set(userDevicesMap.get(it.student.id) || []))
          .map(p => platformNameAr[p] || 'متصفح')
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

    const notActivatedStudents = rankedStudents
      .filter(it => it?.student?.id && !userDevicesMap.has(it.student.id))
      .map(it => ({
        id: it.student.id,
        name: it.student.name || '',
        mahadName: it.student.mahadName || ''
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));

    const activeStudentReachCount = activatedStudents.length;
    const totalStudentsCount = rankedStudents.length;
    const currentEnv = NotificationService.getEnvironmentInfo();

    // Presets (concise to fit 50/150 limits cleanly)
    const NOTIF_PRESETS = {
      deadline_near: {
        label: 'قرب انتهاء المهلة',
        title: 'قرب انتهاء مهلة تسجيل التكاليف',
        body: 'حيّاكم الله يا شباب التأهيل، نذكّركم بسرعة استكمال تسجيل تكاليفكم في المنصة قبل إغلاق فترة التسجيل.'
      },
      reminder: {
        label: 'تذكير بإنجاز التكاليف',
        title: 'تذكير بإنجاز التكاليف',
        body: 'حيّاكم الله يا شباب التأهيل، نذكّركم بمراجعة التكاليف النشطة واستكمال البنود المتبقية قبل نهاية المهلة.'
      },
      congrats: {
        label: 'تهنئة للمتميزين في التأهيل',
        title: 'تهنئة للمتميزين في التأهيل',
        body: 'بارك الله فيكم وزادكم توفيقاً، نشيد بتقدّمكم وانضباطكم المتميز في التكاليف والحضور هذا الأسبوع.'
      },
      session: {
        label: 'تذكير بموعد الجلسة',
        title: 'تذكير بموعد جلسة اليوم',
        body: 'نذكّركم بموعد جلسة مرحلة التأهيل اليوم، نسأل الله لكم التوفيق والسداد والحرص على الحضور.'
      }
    };

    // Automatic rule definitions (plain human Arabic, zero technical jargon)
    const AUTO_RULE_META = [
      {
        key: 'on_new_assignment',
        label: 'عند إضافة تكليف جديد (نشر للطلاب)',
        desc: 'يُرسل تلقائياً لجميع الطلاب فور النقر على «نشر للطلاب» في قسم التكاليف',
        variables: [
          { token: '{assignmentTitle}', label: 'عنوان التكليف' },
          { token: '{assignmentsCount}', label: 'عدد التكاليف' }
        ],
        disabled: false
      },
      {
        key: 'on_absence_recorded',
        label: 'عند تسجيل غياب',
        desc: 'يصل للطالب فور تسجيل غيابه في صفحة التحضير',
        variables: [
          { token: '{studentName}', label: 'اسم الطالب' },
          { token: '{date}', label: 'التاريخ' }
        ],
        disabled: false
      },
      {
        key: 'on_excused_recorded',
        label: 'عند تسجيل اعتذار',
        desc: 'يصل للطالب فور تسجيل اعتذاره في صفحة التحضير',
        variables: [
          { token: '{studentName}', label: 'اسم الطالب' },
          { token: '{date}', label: 'التاريخ' }
        ],
        disabled: false
      }
    ];

    // Local mutable copy of auto rules for smooth auto-save & dirty tracking
    const localAutoRules = {};
    AUTO_RULE_META.forEach(meta => {
      const src = rules[meta.key] || DEFAULT_AUTO_RULES[meta.key] || {};
      localAutoRules[meta.key] = {
        enabled: meta.disabled ? false : Boolean(src.enabled),
        title: src.title || DEFAULT_AUTO_RULES[meta.key]?.title || '',
        body: src.body || DEFAULT_AUTO_RULES[meta.key]?.body || '',
        ...(meta.hasTime ? { reminderTime: src.reminderTime || '15:30' } : {})
      };
    });

    // Enforce draft length caps (50 title / 150 body)
    this.notifCustomTitle = String(this.notifCustomTitle || '').slice(0, 50);
    this.notifCustomBody = String(this.notifCustomBody || '').slice(0, 150);
    this.notifAutoDirty = false;

    const activeSubTab = this.notifSubTab || 'send';

    // Helper: Arabic relative timestamp
    const formatRelativeArabicTime = (isoStr) => {
      if (!isoStr) return '—';
      const ts = Date.parse(isoStr);
      if (!Number.isFinite(ts)) return '—';
      const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
      if (diffSec < 60) return 'الآن';
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin === 1) return 'منذ دقيقة';
      if (diffMin === 2) return 'منذ دقيقتين';
      if (diffMin <= 10) return `منذ ${diffMin} دقائق`;
      if (diffMin < 60) return `منذ ${diffMin} دقيقة`;
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr === 1) return 'منذ ساعة';
      if (diffHr === 2) return 'منذ ساعتين';
      if (diffHr <= 10) return `منذ ${diffHr} ساعات`;
      if (diffHr < 24) return `منذ ${diffHr} ساعة`;
      const diffDays = Math.floor(diffHr / 24);
      if (diffDays === 1) return 'أمس';
      if (diffDays === 2) return 'منذ يومين';
      if (diffDays <= 10) return `منذ ${diffDays} أيام`;
      if (diffDays <= 30) return `منذ ${diffDays} يوماً`;
      try {
        return new Date(ts).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short' });
      } catch (_) {
        return '—';
      }
    };

    content.innerHTML = `
      <div id="sup-notif-root" class="space-y-4 pb-40 md:pb-24">
        <!-- Top Segmented Tabs -->
        <div role="tablist" aria-label="أقسام الإشعارات" class="grid grid-cols-3 gap-1 p-1 bg-stone-100 rounded-xl border border-stone-200/80">
          <button type="button" role="tab" data-notif-subtab="send" aria-selected="${activeSubTab === 'send'}" class="sup-notif-subtab-btn min-h-[42px] px-2 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${activeSubTab === 'send' ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}">
            إرسال إشعار
          </button>
          <button type="button" role="tab" data-notif-subtab="auto" aria-selected="${activeSubTab === 'auto'}" class="sup-notif-subtab-btn min-h-[42px] px-2 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${activeSubTab === 'auto' ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}">
            الإشعارات التلقائية
          </button>
          <button type="button" role="tab" data-notif-subtab="log" aria-selected="${activeSubTab === 'log'}" class="sup-notif-subtab-btn min-h-[42px] px-2 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${activeSubTab === 'log' ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}">
            السجل (<span id="sup-notif-log-count" class="tabular-nums">${sentLog.length}</span>)
          </button>
        </div>

        <!-- Compact Single-Line Mobile Reach Summary + Info Trigger -->
        <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white border border-stone-200/80 text-xs sm:text-sm text-slate-700">
          <span class="font-medium truncate">
            إشعار الجوال يصل إلى <strong class="font-black text-blue-950 tabular-nums">${activeStudentReachCount}</strong> من <strong class="font-black text-slate-900 tabular-nums">${totalStudentsCount}</strong> طالباً
          </span>
          <button type="button" id="btn-notif-reach-info" class="h-8 w-8 flex items-center justify-center rounded-lg text-stone-500 hover:text-blue-900 hover:bg-stone-100 transition-colors cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600" aria-label="تفاصيل الأجهزة المفعّلة" title="تفاصيل الأجهزة المفعّلة">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          </button>
        </div>

        <!-- ======================================================= -->
        <!-- TAB 1: إرسال إشعار (Default)                            -->
        <!-- ======================================================= -->
        <div id="sup-notif-panel-send" class="${activeSubTab === 'send' ? 'space-y-4' : 'hidden'}">
          <!-- Section 1: من؟ -->
          <section class="bg-white rounded-2xl border border-stone-200/90 p-4 sm:p-5 space-y-3.5">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-sm sm:text-base font-black text-slate-900">من؟</h3>
              <span id="sup-notif-target-summary-line" class="text-xs sm:text-sm font-bold text-blue-900 tabular-nums"></span>
            </div>

            <!-- Single Clean Recipient Mode List -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="radiogroup" aria-label="تحديد المستلمين">
              <button type="button" data-target-mode="all" class="sup-notif-mode-btn min-h-[42px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${this.notifTargetMode === 'all' ? 'bg-blue-900 text-white border-blue-900' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}">
                الجميع
              </button>
              <button type="button" data-target-mode="incomplete" class="sup-notif-mode-btn min-h-[42px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${this.notifTargetMode === 'incomplete' ? 'bg-blue-900 text-white border-blue-900' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}">
                المتأخرون
              </button>
              <button type="button" data-target-mode="mahad" class="sup-notif-mode-btn min-h-[42px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${this.notifTargetMode === 'mahad' ? 'bg-blue-900 text-white border-blue-900' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}">
                حسب المحضن
              </button>
              <button type="button" data-target-mode="leaderboard_pick" class="sup-notif-mode-btn min-h-[42px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${this.notifTargetMode === 'leaderboard_pick' ? 'bg-blue-900 text-white border-blue-900' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}">
                اختيار يدوي
              </button>
            </div>

            <!-- Mahad Dropdown (Shown only when mode === 'mahad') -->
            <div id="sup-notif-mahad-panel" class="${this.notifTargetMode === 'mahad' ? 'block' : 'hidden'} pt-1">
              <label for="sup-notif-target-mahad" class="block text-xs font-bold text-slate-700 mb-1.5">اختر المحضن</label>
              <select id="sup-notif-target-mahad" class="w-full min-h-[44px] text-xs sm:text-sm font-bold text-slate-900 bg-stone-50 border border-stone-300 rounded-xl px-3 py-2 focus:bg-white focus:outline-hidden focus:border-blue-800 cursor-pointer">
                ${mahaden.map(m => {
                  const cnt = rankedStudents.filter(it => it.student.mahadId === m.id).length;
                  return `<option value="${m.id}" ${this.notifTargetMahad === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)} (${cnt})</option>`;
                }).join('')}
              </select>
            </div>

            <!-- Manual Picker (Shown ONLY when mode === 'leaderboard_pick', NO inner scroll, Name + Mahad only) -->
            <div id="sup-notif-leaderboard-panel" class="${this.notifTargetMode === 'leaderboard_pick' ? 'space-y-3 pt-1' : 'hidden'}">
              <div class="relative">
                <input id="sup-notif-picker-search" type="search" value="${Utils.escapeHtml(this.notifPickerSearch || '')}" placeholder="ابحث بالاسم أو المحضن..." class="w-full min-h-[44px] pl-3 pr-9 py-2 text-xs sm:text-sm bg-stone-50 border border-stone-300 rounded-xl focus:bg-white focus:outline-hidden focus:border-blue-800">
                <svg class="w-4 h-4 text-stone-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
              </div>

              <div id="sup-notif-picker-list" class="divide-y divide-stone-200/80 border-t border-b border-stone-200/80"></div>
            </div>
          </section>

          <!-- Section 2: ماذا؟ -->
          <section class="bg-white rounded-2xl border border-stone-200/90 p-4 sm:p-5 space-y-4">
            <h3 class="text-sm sm:text-base font-black text-slate-900">ماذا؟</h3>

            <!-- Template Dropdown -->
            <div>
              <label for="sup-notif-preset-select" class="block text-xs font-bold text-slate-700 mb-1.5">القالب</label>
              <select id="sup-notif-preset-select" class="w-full min-h-[44px] text-xs sm:text-sm font-medium text-slate-900 bg-stone-50 border border-stone-300 rounded-xl px-3 py-2 focus:bg-white focus:outline-hidden focus:border-blue-800 cursor-pointer">
                <option value="" ${!this.notifSelectedPreset ? 'selected' : ''}>بدون قالب (كتابة حرة)</option>
                ${Object.entries(NOTIF_PRESETS).map(([k, p]) => `
                  <option value="${k}" ${this.notifSelectedPreset === k ? 'selected' : ''}>${Utils.escapeHtml(p.label)}</option>
                `).join('')}
              </select>
            </div>

            <!-- Title Input (Max 50) with Live Counter -->
            <div>
              <div class="flex items-center justify-between gap-2 mb-1.5">
                <label for="sup-notif-title" class="text-xs font-bold text-slate-800">العنوان</label>
                <span id="sup-notif-title-counter" class="text-[11px] font-medium text-stone-500 tabular-nums">${this.notifCustomTitle.length} / 50</span>
              </div>
              <input id="sup-notif-title" type="text" maxlength="50" value="${Utils.escapeHtml(this.notifCustomTitle)}" placeholder="مثال: تذكير بموعد التسليم" class="w-full min-h-[44px] text-xs sm:text-sm px-3 py-2.5 rounded-xl bg-stone-50 focus:bg-white border border-stone-300 focus:border-blue-800 focus:outline-hidden transition-colors">
            </div>

            <!-- Body Textarea (Max 150) with Live Counter -->
            <div>
              <div class="flex items-center justify-between gap-2 mb-1.5">
                <label for="sup-notif-body" class="text-xs font-bold text-slate-800">النص</label>
                <span id="sup-notif-body-counter" class="text-[11px] font-medium text-stone-500 tabular-nums">${this.notifCustomBody.length} / 150</span>
              </div>
              <textarea id="sup-notif-body" rows="3" maxlength="150" placeholder="اكتب نص الإشعار بإيجاز..." class="w-full text-xs sm:text-sm p-3 rounded-xl bg-stone-50 focus:bg-white border border-stone-300 focus:border-blue-800 focus:outline-hidden transition-colors leading-relaxed">${Utils.escapeHtml(this.notifCustomBody)}</textarea>
            </div>

            <!-- Collapsible Compact Preview -->
            <div class="pt-1 border-t border-stone-100">
              <button type="button" id="btn-toggle-notif-preview" aria-expanded="${this.notifPreviewOpen ? 'true' : 'false'}" class="w-full min-h-[40px] flex items-center justify-between gap-2 text-xs font-bold text-slate-700 hover:text-blue-950 transition-colors cursor-pointer py-1">
                <span>معاينة الشكل</span>
                <svg id="notif-preview-chevron" class="w-4 h-4 text-stone-500 transition-transform ${this.notifPreviewOpen ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/></svg>
              </button>

              <div id="sup-notif-preview-box" class="${this.notifPreviewOpen ? 'block' : 'hidden'} mt-2">
                <div class="max-w-sm rounded-xl bg-stone-50 border border-stone-200 p-2.5 flex items-start gap-2.5">
                  <img src="/pwa-192x192.png" alt="مرحلة التأهيل" class="w-7 h-7 rounded-lg object-contain bg-white border border-stone-200 p-0.5 shrink-0" />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center justify-between gap-2 text-[10px] text-stone-500">
                      <span class="font-bold text-blue-900">مرحلة التأهيل</span>
                      <span>الآن</span>
                    </div>
                    <div id="sup-notif-preview-title" class="text-xs font-bold text-slate-900 truncate mt-0.5">${Utils.escapeHtml(this.notifCustomTitle || 'عنوان الإشعار')}</div>
                    <div id="sup-notif-preview-body" class="text-[11px] text-slate-600 leading-snug line-clamp-2 mt-0.5">${Utils.escapeHtml(this.notifCustomBody || 'نص الإشعار يظهر هنا على شاشة الجوال.')}</div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Shortened Delivery Note -->
            <p class="text-[11px] text-stone-500">يصل داخل المنصة، ولمن فعّل إشعارات الجوال</p>
          </section>
        </div>

        <!-- ======================================================= -->
        <!-- TAB 2: الإشعارات التلقائية                              -->
        <!-- ======================================================= -->
        <div id="sup-notif-panel-auto" class="${activeSubTab === 'auto' ? 'space-y-4' : 'hidden'}">
          <section class="bg-white rounded-2xl border border-stone-200/90 divide-y divide-stone-200/80 overflow-hidden">
            ${AUTO_RULE_META.map(meta => {
              const r = localAutoRules[meta.key];
              const isExpanded = this.notifExpandedAutoRule === meta.key && !meta.disabled;
              return `
                <div class="p-4 transition-colors" data-auto-row="${meta.key}">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0 flex-1">
                      <div class="text-sm font-bold ${meta.disabled ? 'text-stone-500' : 'text-slate-900'}">${meta.label}</div>
                      <p class="text-xs text-stone-500 mt-0.5 truncate">${meta.desc}</p>
                      ${meta.disabled ? `
                        <p class="text-[11px] text-amber-800 mt-1.5 font-medium">${meta.disabledReason}</p>
                      ` : `
                        <button type="button" class="btn-toggle-auto-edit mt-2 text-xs font-bold text-blue-900 hover:text-blue-950 hover:underline cursor-pointer inline-flex items-center gap-1 py-1" data-rule-key="${meta.key}" aria-expanded="${isExpanded ? 'true' : 'false'}">
                          <span>${isExpanded ? 'إخفاء تعديل النص' : 'تعديل النص'}</span>
                        </button>
                      `}
                    </div>

                    <!-- Accessible Toggle Switch -->
                    <button
                      type="button"
                      role="switch"
                      aria-checked="${r.enabled ? 'true' : 'false'}"
                      aria-label="${meta.label}"
                      data-rule-key="${meta.key}"
                      ${meta.disabled ? 'disabled' : ''}
                      class="auto-rule-switch relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${meta.disabled ? 'bg-stone-200 opacity-50 cursor-not-allowed' : (r.enabled ? 'bg-blue-900 cursor-pointer' : 'bg-stone-300 cursor-pointer')}"
                    >
                      <span class="auto-switch-thumb pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${r.enabled ? '-translate-x-6' : '-translate-x-1'}"></span>
                    </button>
                  </div>

                  ${!meta.disabled ? `
                    <div class="auto-rule-editor ${isExpanded ? 'block' : 'hidden'} mt-3 pt-3 border-t border-stone-100 space-y-3" data-rule-editor="${meta.key}">
                      <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">العنوان</label>
                        <input type="text" maxlength="160" class="auto-rule-title w-full min-h-[42px] text-xs sm:text-sm px-3 py-2 rounded-xl bg-stone-50 focus:bg-white border border-stone-300 focus:border-blue-800 focus:outline-hidden" data-rule-key="${meta.key}" value="${Utils.escapeHtml(r.title)}">
                      </div>

                      <div>
                        <div class="flex items-center justify-between gap-2 mb-1">
                          <label class="text-xs font-bold text-slate-700">النص</label>
                          ${meta.variables.length > 0 ? `
                            <div class="relative auto-var-dropdown">
                              <button type="button" class="btn-auto-var-menu text-xs font-bold text-blue-900 hover:bg-blue-50 px-2.5 py-1 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1" data-rule-key="${meta.key}" aria-haspopup="menu" aria-expanded="false">
                                <span>إدراج متغير</span>
                                <span aria-hidden="true">▾</span>
                              </button>
                              <div class="auto-var-menu hidden absolute left-0 mt-1 w-44 rounded-xl bg-white border border-stone-200 shadow-lg py-1 z-30" role="menu">
                                ${meta.variables.map(v => `
                                  <button type="button" role="menuitem" class="btn-insert-auto-var w-full text-right px-3 py-2 text-xs font-medium text-slate-800 hover:bg-stone-50 cursor-pointer" data-rule-key="${meta.key}" data-token="${v.token}">
                                    ${Utils.escapeHtml(v.label)}
                                  </button>
                                `).join('')}
                              </div>
                            </div>
                          ` : ''}
                        </div>
                        <textarea rows="2" maxlength="500" class="auto-rule-body w-full text-xs sm:text-sm p-3 rounded-xl bg-stone-50 focus:bg-white border border-stone-300 focus:border-blue-800 focus:outline-hidden leading-relaxed" data-rule-key="${meta.key}">${Utils.escapeHtml(r.body)}</textarea>
                      </div>

                      ${meta.hasTime ? `
                        <div class="flex items-center gap-2.5">
                          <label class="text-xs font-bold text-slate-700">وقت التذكير</label>
                          <input type="time" class="auto-rule-time text-xs font-mono px-2.5 py-1.5 rounded-xl bg-stone-50 border border-stone-300 focus:bg-white focus:border-blue-800" data-rule-key="${meta.key}" value="${Utils.escapeHtml(r.reminderTime || '15:30')}">
                        </div>
                      ` : ''}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </section>
        </div>

        <!-- ======================================================= -->
        <!-- TAB 3: السجل (N)                                        -->
        <!-- ======================================================= -->
        <div id="sup-notif-panel-log" class="${activeSubTab === 'log' ? 'space-y-3.5' : 'hidden'}">
          <!-- Filter Bar: الكل / يدوي / تلقائي + Delete All -->
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div id="sup-log-filter-bar" class="inline-flex items-center gap-1 p-1 bg-stone-100 rounded-xl border border-stone-200/80">
              <button type="button" data-log-filter="all" class="sup-log-filter-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${this.notifLogFilter === 'all' ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}">الكل</button>
              <button type="button" data-log-filter="manual" class="sup-log-filter-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${this.notifLogFilter === 'manual' ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}">يدوي</button>
              <button type="button" data-log-filter="auto" class="sup-log-filter-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${this.notifLogFilter === 'auto' ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}">تلقائي</button>
            </div>
            <button type="button" id="btn-sup-delete-all-log" class="hidden min-h-[40px] px-3.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed">
              <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
              <span>حذف الكل</span>
            </button>
          </div>

          <div id="sup-sent-log-list"></div>
        </div>

        <!-- Fixed Bottom CTA Bar for Send Tab (above mobile bottom nav) -->
        <div id="sup-notif-sticky-send-bar" class="${activeSubTab === 'send' ? 'block' : 'hidden'} fixed inset-x-0 bottom-[calc(62px+env(safe-area-inset-bottom,0px))] md:bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-stone-200/90 px-3 sm:px-6 py-2.5 shadow-lg">
          <div class="max-w-5xl mx-auto">
            <button type="button" id="btn-sup-send-notif" class="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-900 hover:bg-blue-950 active:scale-[0.99] text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
              <svg class="w-4 h-4 text-white shrink-0 -scale-x-100" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>
              <span id="btn-sup-send-notif-label">إرسال إلى 0 طالباً</span>
            </button>
          </div>
        </div>

        <!-- Fixed Bottom Save Bar for Auto Rules Tab (shown only when text/time is modified) -->
        <div id="sup-auto-sticky-save-bar" class="hidden fixed inset-x-0 bottom-[calc(62px+env(safe-area-inset-bottom,0px))] md:bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-stone-200/90 px-3 sm:px-6 py-2.5 shadow-lg">
          <div class="max-w-5xl mx-auto">
            <button type="button" id="btn-sup-save-auto-rules" class="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-900 hover:bg-blue-950 active:scale-[0.99] text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer">
              <span>حفظ التعديلات</span>
            </button>
          </div>
        </div>

        <!-- Device Reach Details Modal (Opened by ⓘ) -->
        <div id="notif-devices-modal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="notif-devices-modal-title">
          <div class="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-sm p-5 space-y-4">
            <div class="flex items-center justify-between gap-2 pb-3 border-b border-stone-100">
              <h4 id="notif-devices-modal-title" class="text-sm sm:text-base font-black text-slate-900">تفاصيل الأجهزة المفعّلة</h4>
              <button type="button" id="btn-close-devices-modal" class="h-8 w-8 flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-slate-900 cursor-pointer text-lg leading-none" aria-label="إغلاق">&times;</button>
            </div>

            <div class="divide-y divide-stone-100 text-xs sm:text-sm">
              <div class="py-2.5 flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 text-stone-600">
                  <span>الطلاب المفعّلون لإشعارات الجوال</span>
                  <button type="button" id="btn-notif-students-status-info" class="h-7 w-7 inline-flex items-center justify-center rounded-lg text-blue-800 bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600" aria-label="عرض قائمة الطلاب المفعّلين وغير المفعّلين" title="عرض تفاصيل الطلاب المفعّلين وغير المفعّلين">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                  </button>
                </span>
                <strong class="font-black text-blue-950 tabular-nums shrink-0">${activeStudentReachCount} / ${totalStudentsCount}</strong>
              </div>
              <div class="py-2.5 flex items-center justify-between">
                <span class="text-stone-600">أجهزة أندرويد</span>
                <strong class="font-bold text-slate-900 tabular-nums">${androidCount}</strong>
              </div>
              <div class="py-2.5 flex items-center justify-between">
                <span class="text-stone-600">أجهزة آبل (iOS)</span>
                <strong class="font-bold text-slate-900 tabular-nums">${iosCount}</strong>
              </div>
              <div class="py-2.5 flex items-center justify-between">
                <span class="text-stone-600">المتصفح / الحاسوب</span>
                <strong class="font-bold text-slate-900 tabular-nums">${desktopCount}</strong>
              </div>
              <div class="py-2.5 flex items-center justify-between">
                <span class="text-stone-600">إجمالي الأجهزة النشطة</span>
                <strong class="font-bold text-slate-900 tabular-nums">${subscriptions.length}</strong>
              </div>
            </div>

            ${currentEnv.permission !== 'granted' ? `
              <button type="button" id="btn-sup-enable-my-device" class="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer">
                تفعيل الإشعارات على جهازي
              </button>
            ` : ''}
          </div>
        </div>

        <!-- Students Push Activation Status Modal (Opened by ⓘ next to الطلاب المفعّلون) -->
        <div id="notif-students-activation-modal" class="hidden fixed inset-0 z-[60] bg-slate-900/55 backdrop-blur-xs items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="notif-students-activation-title">
          <div class="bg-white rounded-2xl border border-stone-200 shadow-2xl w-full max-w-md max-h-[82vh] flex flex-col overflow-hidden">
            <div class="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-stone-100 shrink-0">
              <div>
                <h4 id="notif-students-activation-title" class="text-sm sm:text-base font-black text-slate-900">حالة تفعيل إشعارات الجوال</h4>
                <p class="text-[11px] text-stone-500 mt-0.5 tabular-nums">${activeStudentReachCount} مفعّل · ${notActivatedStudents.length} لم يفعّل بعد</p>
              </div>
              <button type="button" id="btn-close-students-activation-modal" class="h-8 w-8 flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-slate-900 cursor-pointer text-lg leading-none" aria-label="إغلاق">&times;</button>
            </div>

            <div class="px-4 pt-3 pb-2.5 space-y-2.5 border-b border-stone-100 shrink-0">
              <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-stone-100" role="tablist">
                <button type="button" data-activation-tab="activated" role="tab" class="notif-activation-tab-btn min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums">
                  مفعّلون (${activatedStudents.length})
                </button>
                <button type="button" data-activation-tab="pending" role="tab" class="notif-activation-tab-btn min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums">
                  لم يفعّلوا بعد (${notActivatedStudents.length})
                </button>
              </div>
              <input type="search" id="notif-activation-search" placeholder="ابحث باسم الطالب أو المحضن..." class="w-full h-10 px-3 rounded-xl border border-stone-200 bg-stone-50/70 text-xs sm:text-sm text-slate-900 placeholder:text-stone-400 focus:outline-hidden focus:ring-2 focus:ring-blue-600 focus:bg-white transition-all" />
            </div>

            <div id="notif-activation-students-list" class="flex-1 overflow-y-auto divide-y divide-stone-100 px-4 py-1"></div>
          </div>
        </div>
      </div>
    `;

    // Helper: Resolve targeted student IDs
    const getResolvedTargets = () => {
      if (this.notifTargetMode === 'all') {
        const ids = rankedStudents.map(it => it.student.id).filter(Boolean);
        return { ids, summary: `جميع الطلاب (${ids.length} طالباً)` };
      }
      if (this.notifTargetMode === 'incomplete') {
        const ids = rankedStudents.filter(it => (Number(it?.stats?.overallPercentage) || 0) < 100).map(it => it.student.id).filter(Boolean);
        return { ids, summary: `المتأخرون (${ids.length} طالباً)` };
      }
      if (this.notifTargetMode === 'mahad') {
        const m = mahaden.find(x => x.id === this.notifTargetMahad) || mahaden[0];
        const mId = m ? m.id : '';
        const ids = rankedStudents.filter(it => it.student.mahadId === mId).map(it => it.student.id).filter(Boolean);
        return { ids, summary: `محضن ${m?.name || ''} (${ids.length} طالباً)` };
      }
      const ids = Array.from(this.notifSelectedStudentIds).filter(id => rankedStudents.some(it => it.student.id === id));
      return { ids, summary: `اختيار يدوي (${ids.length} طالباً)` };
    };

    const updateTargetSummary = () => {
      const { ids } = getResolvedTargets();
      const summaryLine = content.querySelector('#sup-notif-target-summary-line');
      const sendBtnLabel = content.querySelector('#btn-sup-send-notif-label');
      if (summaryLine) {
        summaryLine.textContent = `سيصل إلى ${ids.length} طالباً`;
      }
      if (sendBtnLabel) {
        sendBtnLabel.textContent = `إرسال إلى ${ids.length} طالباً`;
      }
    };

    const updateStickyBarsVisibility = () => {
      const tab = this.notifSubTab || 'send';
      const sendBar = content.querySelector('#sup-notif-sticky-send-bar');
      const autoBar = content.querySelector('#sup-auto-sticky-save-bar');
      if (sendBar) sendBar.classList.toggle('hidden', tab !== 'send');
      if (autoBar) autoBar.classList.toggle('hidden', tab !== 'auto' || !this.notifAutoDirty);
    };

    // Switch Top Tabs (إرسال إشعار / الإشعارات التلقائية / السجل)
    const switchSubTab = (nextTab) => {
      this.notifSubTab = nextTab;
      content.querySelectorAll('.sup-notif-subtab-btn').forEach(btn => {
        const isActive = btn.dataset.notifSubtab === nextTab;
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.className = `sup-notif-subtab-btn min-h-[42px] px-2 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${isActive ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}`;
      });
      content.querySelector('#sup-notif-panel-send')?.classList.toggle('hidden', nextTab !== 'send');
      content.querySelector('#sup-notif-panel-auto')?.classList.toggle('hidden', nextTab !== 'auto');
      content.querySelector('#sup-notif-panel-log')?.classList.toggle('hidden', nextTab !== 'log');
      updateStickyBarsVisibility();
    };

    content.querySelectorAll('.sup-notif-subtab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchSubTab(btn.dataset.notifSubtab));
    });

    // Device details modal (ⓘ)
    const devicesModal = content.querySelector('#notif-devices-modal');
    const closeDevicesModal = () => {
      if (!devicesModal) return;
      devicesModal.classList.add('hidden');
      devicesModal.classList.remove('flex');
    };
    content.querySelector('#btn-notif-reach-info')?.addEventListener('click', () => {
      if (!devicesModal) return;
      devicesModal.classList.remove('hidden');
      devicesModal.classList.add('flex');
    });
    content.querySelector('#btn-close-devices-modal')?.addEventListener('click', closeDevicesModal);
    devicesModal?.addEventListener('click', (e) => {
      if (e.target === devicesModal) closeDevicesModal();
    });

    // Students activation breakdown modal (ⓘ next to «الطلاب المفعّلون لإشعارات الجوال»)
    const studentsActivationModal = content.querySelector('#notif-students-activation-modal');
    const studentsActivationList = content.querySelector('#notif-activation-students-list');
    const studentsActivationSearch = content.querySelector('#notif-activation-search');
    let activeStudentsStatusTab = activatedStudents.length > 0 ? 'activated' : 'pending';

    const renderStudentsActivationList = () => {
      if (!studentsActivationList) return;
      const q = (studentsActivationSearch?.value || '').trim().toLowerCase();
      const source = activeStudentsStatusTab === 'activated' ? activatedStudents : notActivatedStudents;
      const filtered = source.filter(st => {
        if (!q) return true;
        return st.name.toLowerCase().includes(q) || st.mahadName.toLowerCase().includes(q);
      });

      content.querySelectorAll('.notif-activation-tab-btn').forEach(btn => {
        const isActive = btn.dataset.activationTab === activeStudentsStatusTab;
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.className = `notif-activation-tab-btn min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums ${
          isActive
            ? (activeStudentsStatusTab === 'activated'
                ? 'bg-white text-emerald-800 shadow-2xs'
                : 'bg-white text-slate-900 shadow-2xs')
            : 'text-stone-600 hover:text-slate-900'
        }`;
      });

      if (filtered.length === 0) {
        const emptyText = q
          ? 'لا توجد نتائج مطابقة للبحث.'
          : (activeStudentsStatusTab === 'activated'
              ? 'لم يقم أي طالب بتفعيل إشعارات الجوال بعد.'
              : 'جميع الطلاب قاموا بتفعيل إشعارات الجوال ✓');
        studentsActivationList.innerHTML = `<div class="py-8 text-center text-xs text-stone-500">${emptyText}</div>`;
        return;
      }

      studentsActivationList.innerHTML = filtered.map(st => {
        if (activeStudentsStatusTab === 'activated') {
          const platformsLabel = st.platforms.join(' · ');
          return `
            <div class="py-2.5 flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-xs sm:text-sm font-bold text-slate-900 truncate">${Utils.escapeHtml(st.name)}</div>
                <div class="text-[11px] text-stone-500 truncate">${Utils.escapeHtml(st.mahadName || '—')}</div>
              </div>
              <span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 shrink-0">
                <span class="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span>${Utils.escapeHtml(platformsLabel)}</span>
              </span>
            </div>
          `;
        }
        return `
          <div class="py-2.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs sm:text-sm font-bold text-slate-800 truncate">${Utils.escapeHtml(st.name)}</div>
              <div class="text-[11px] text-stone-500 truncate">${Utils.escapeHtml(st.mahadName || '—')}</div>
            </div>
            <span class="text-[11px] font-medium text-stone-400 shrink-0">لم يفعّل</span>
          </div>
        `;
      }).join('');
    };

    const closeStudentsActivationModal = () => {
      if (!studentsActivationModal) return;
      studentsActivationModal.classList.add('hidden');
      studentsActivationModal.classList.remove('flex');
    };

    content.querySelector('#btn-notif-students-status-info')?.addEventListener('click', () => {
      if (!studentsActivationModal) return;
      if (studentsActivationSearch) studentsActivationSearch.value = '';
      activeStudentsStatusTab = activatedStudents.length > 0 ? 'activated' : 'pending';
      renderStudentsActivationList();
      studentsActivationModal.classList.remove('hidden');
      studentsActivationModal.classList.add('flex');
    });
    content.querySelector('#btn-close-students-activation-modal')?.addEventListener('click', closeStudentsActivationModal);
    studentsActivationModal?.addEventListener('click', (e) => {
      if (e.target === studentsActivationModal) closeStudentsActivationModal();
    });
    content.querySelectorAll('.notif-activation-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeStudentsStatusTab = btn.dataset.activationTab;
        renderStudentsActivationList();
      });
    });
    studentsActivationSearch?.addEventListener('input', renderStudentsActivationList);

    // Manual student picker rows (Name + Mahad ONLY, no inner scroll)
    const renderManualPickerRows = () => {
      const listEl = content.querySelector('#sup-notif-picker-list');
      if (!listEl) return;
      const q = (this.notifPickerSearch || '').trim().toLowerCase();
      const filtered = rankedStudents.filter(it => {
        if (!q) return true;
        const name = String(it?.student?.name || '').toLowerCase();
        const mName = String(it?.student?.mahadName || '').toLowerCase();
        return name.includes(q) || mName.includes(q);
      });

      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="py-6 text-center text-xs text-stone-500">لا توجد نتائج مطابقة للبحث.</div>`;
        return;
      }

      listEl.innerHTML = filtered.map(it => {
        const st = it.student;
        const isChecked = this.notifSelectedStudentIds.has(st.id);
        return `
          <label class="notif-picker-row min-h-[46px] flex items-center justify-between gap-3 px-2 py-2.5 cursor-pointer transition-colors ${isChecked ? 'bg-blue-50/70' : 'hover:bg-stone-50'}">
            <span class="flex items-center gap-3 min-w-0">
              <input type="checkbox" class="notif-picker-cb w-4 h-4 accent-blue-900 rounded cursor-pointer shrink-0" value="${st.id}" ${isChecked ? 'checked' : ''}>
              <span class="text-xs sm:text-sm font-bold text-slate-900 truncate">${Utils.escapeHtml(st.name || '')}</span>
            </span>
            <span class="text-xs text-stone-500 shrink-0 truncate max-w-[40%]">${Utils.escapeHtml(st.mahadName || '—')}</span>
          </label>
        `;
      }).join('');

      listEl.querySelectorAll('.notif-picker-cb').forEach(cb => {
        cb.addEventListener('change', (e) => {
          const sid = e.target.value;
          const row = e.target.closest('.notif-picker-row');
          if (e.target.checked) {
            this.notifSelectedStudentIds.add(sid);
            row?.classList.add('bg-blue-50/70');
            row?.classList.remove('hover:bg-stone-50');
          } else {
            this.notifSelectedStudentIds.delete(sid);
            row?.classList.remove('bg-blue-50/70');
            row?.classList.add('hover:bg-stone-50');
          }
          updateTargetSummary();
        });
      });
    };

    const getFilteredSentLog = () => sentLog.filter(item => {
      if (this.notifLogFilter === 'manual') return item.type === 'custom';
      if (this.notifLogFilter === 'auto') return item.type !== 'custom';
      return true;
    });

    // Log rendering (with يدوي/تلقائي filter, relative time, recipients, reached count, clean empty state)
    const renderSentLogRows = () => {
      const logContainer = content.querySelector('#sup-sent-log-list');
      const countEl = content.querySelector('#sup-notif-log-count');
      const deleteAllBtn = content.querySelector('#btn-sup-delete-all-log');
      if (countEl) countEl.textContent = String(sentLog.length);
      if (!logContainer) return;

      const deliveryStats = NotificationService.getDeliveryStatsMap();
      const filtered = getFilteredSentLog();

      if (deleteAllBtn) {
        const hasItems = filtered.length > 0;
        deleteAllBtn.classList.toggle('hidden', !hasItems);
        deleteAllBtn.classList.toggle('inline-flex', hasItems);
      }

      if (filtered.length === 0) {
        const emptyTitle = sentLog.length === 0
          ? 'لا توجد إشعارات مرسلة بعد'
          : (this.notifLogFilter === 'manual' ? 'لا توجد إشعارات يدوية في السجل' : 'لا توجد إشعارات تلقائية في السجل');
        const emptyDesc = sentLog.length === 0
          ? 'عند إرسال أول إشعار للطلاب سيظهر هنا مع عدد المستلمين وحالة الوصول.'
          : 'جرّب التبديل إلى تصنيف آخر لعرض الإشعارات السابقة.';
        logContainer.innerHTML = `
          <div class="bg-white rounded-2xl border border-stone-200/90 py-10 px-5 text-center space-y-2">
            <div class="w-11 h-11 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mx-auto">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
            </div>
            <div class="text-sm font-bold text-slate-800">${emptyTitle}</div>
            <p class="text-xs text-stone-500 max-w-xs mx-auto leading-relaxed">${emptyDesc}</p>
          </div>
        `;
        return;
      }

      logContainer.innerHTML = `
        <div class="bg-white rounded-2xl border border-stone-200/90 divide-y divide-stone-200/80 overflow-hidden">
          ${filtered.slice(0, 40).map(item => {
            const isManual = item.type === 'custom';
            const targetIds = Array.isArray(item.targetStudentIds) ? item.targetStudentIds : [];
            const recipientsCount = targetIds.length;
            const recordedDelivered = typeof deliveryStats[item.id] === 'number'
              ? deliveryStats[item.id]
              : targetIds.filter(id => userDevicesMap.has(id)).length;
            const relTime = formatRelativeArabicTime(item.createdAt);

            return `
              <div class="p-4 flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="text-sm font-bold text-slate-900 leading-snug">${Utils.escapeHtml(item.title || '')}</div>
                  ${item.body ? `<p class="text-xs text-stone-600 line-clamp-2 leading-relaxed">${Utils.escapeHtml(item.body)}</p>` : ''}
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-stone-500 pt-1 tabular-nums">
                    <span class="font-semibold text-slate-700">${isManual ? 'يدوي' : 'تلقائي'}</span>
                    <span aria-hidden="true">·</span>
                    <span>${recipientsCount} طالباً</span>
                    <span aria-hidden="true">·</span>
                    <span>وصل الجوال: ${recordedDelivered}</span>
                    <span aria-hidden="true">·</span>
                    <span>${Utils.escapeHtml(relTime)}</span>
                  </div>
                </div>
                <button type="button" class="btn-delete-sent-notif min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer shrink-0" data-notif-id="${item.id}">حذف</button>
              </div>
            `;
          }).join('')}
        </div>
      `;

      logContainer.querySelectorAll('.btn-delete-sent-notif').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.notifId;
          const ok = await Utils.confirm('هل تريد حذف هذا الإشعار من السجل؟', 'حذف إشعار');
          if (!ok) return;
          await NotificationService.deleteSentNotification(id);
          sentLog = await NotificationService.getSentNotifications();
          renderSentLogRows();
          Utils.showToast('تم حذف الإشعار ✓', 'success');
        });
      });
    };

    // Initial render of dynamic sections
    renderManualPickerRows();
    updateTargetSummary();
    renderSentLogRows();
    updateStickyBarsVisibility();

    // Wire Target Mode Switch
    const mahadPanel = content.querySelector('#sup-notif-mahad-panel');
    const lbPanel = content.querySelector('#sup-notif-leaderboard-panel');
    content.querySelectorAll('.sup-notif-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.notifTargetMode = btn.dataset.targetMode;
        content.querySelectorAll('.sup-notif-mode-btn').forEach(b => {
          const active = b.dataset.targetMode === this.notifTargetMode;
          b.className = `sup-notif-mode-btn min-h-[42px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${active ? 'bg-blue-900 text-white border-blue-900' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}`;
        });
        if (mahadPanel) mahadPanel.classList.toggle('hidden', this.notifTargetMode !== 'mahad');
        if (lbPanel) {
          lbPanel.classList.toggle('hidden', this.notifTargetMode !== 'leaderboard_pick');
          if (this.notifTargetMode === 'leaderboard_pick') {
            lbPanel.classList.add('space-y-3', 'pt-1');
          }
        }
        updateTargetSummary();
      });
    });

    content.querySelector('#sup-notif-target-mahad')?.addEventListener('change', (e) => {
      this.notifTargetMahad = e.target.value;
      updateTargetSummary();
    });

    content.querySelector('#sup-notif-picker-search')?.addEventListener('input', (e) => {
      this.notifPickerSearch = e.target.value;
      renderManualPickerRows();
    });

    // Wire Composer (Preset dropdown + Title/Body live counters + Collapsible preview)
    const presetSelect = content.querySelector('#sup-notif-preset-select');
    const titleInput = content.querySelector('#sup-notif-title');
    const bodyInput = content.querySelector('#sup-notif-body');
    const titleCounter = content.querySelector('#sup-notif-title-counter');
    const bodyCounter = content.querySelector('#sup-notif-body-counter');
    const previewTitle = content.querySelector('#sup-notif-preview-title');
    const previewBody = content.querySelector('#sup-notif-preview-body');

    const syncComposerUi = () => {
      const tLen = (this.notifCustomTitle || '').length;
      const bLen = (this.notifCustomBody || '').length;
      if (titleCounter) {
        titleCounter.textContent = `${tLen} / 50`;
        titleCounter.className = `text-[11px] font-medium tabular-nums ${tLen >= 45 ? 'text-amber-700 font-bold' : 'text-stone-500'}`;
      }
      if (bodyCounter) {
        bodyCounter.textContent = `${bLen} / 150`;
        bodyCounter.className = `text-[11px] font-medium tabular-nums ${bLen >= 135 ? 'text-amber-700 font-bold' : 'text-stone-500'}`;
      }
      if (previewTitle) previewTitle.textContent = (this.notifCustomTitle || '').trim() || 'عنوان الإشعار';
      if (previewBody) previewBody.textContent = (this.notifCustomBody || '').trim() || 'نص الإشعار يظهر هنا على شاشة الجوال.';
    };

    presetSelect?.addEventListener('change', (e) => {
      const key = e.target.value;
      this.notifSelectedPreset = key;
      if (key && NOTIF_PRESETS[key]) {
        this.notifCustomTitle = NOTIF_PRESETS[key].title.slice(0, 50);
        this.notifCustomBody = NOTIF_PRESETS[key].body.slice(0, 150);
        if (titleInput) titleInput.value = this.notifCustomTitle;
        if (bodyInput) bodyInput.value = this.notifCustomBody;
        syncComposerUi();
      }
    });

    titleInput?.addEventListener('input', (e) => {
      this.notifCustomTitle = e.target.value.slice(0, 50);
      if (e.target.value !== this.notifCustomTitle) e.target.value = this.notifCustomTitle;
      syncComposerUi();
    });

    bodyInput?.addEventListener('input', (e) => {
      this.notifCustomBody = e.target.value.slice(0, 150);
      if (e.target.value !== this.notifCustomBody) e.target.value = this.notifCustomBody;
      syncComposerUi();
    });

    // Collapsible Preview Toggle
    const previewToggleBtn = content.querySelector('#btn-toggle-notif-preview');
    const previewBox = content.querySelector('#sup-notif-preview-box');
    const previewChevron = content.querySelector('#notif-preview-chevron');
    previewToggleBtn?.addEventListener('click', () => {
      this.notifPreviewOpen = !this.notifPreviewOpen;
      previewBox?.classList.toggle('hidden', !this.notifPreviewOpen);
      previewToggleBtn.setAttribute('aria-expanded', this.notifPreviewOpen ? 'true' : 'false');
      previewChevron?.classList.toggle('rotate-180', this.notifPreviewOpen);
    });

    // Send Custom Notification with Confirmation Dialog
    content.querySelector('#btn-sup-send-notif')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const { ids, summary } = getResolvedTargets();
      if (!(this.notifCustomTitle || '').trim() || !(this.notifCustomBody || '').trim()) {
        Utils.showToast('يرجى كتابة عنوان ونص الإشعار أولاً.', 'warning');
        return;
      }
      if (ids.length === 0) {
        Utils.showToast('يرجى تحديد طالب واحد على الأقل من المستلمين.', 'warning');
        return;
      }

      const confirmed = await Utils.confirm(
        `سيُرسل إلى ${ids.length} طالباً. هل تريد المتابعة؟`,
        'تأكيد إرسال الإشعار',
        { confirmText: 'إرسال', variant: 'primary' }
      );
      if (!confirmed) return;

      btn.disabled = true;
      const labelEl = btn.querySelector('#btn-sup-send-notif-label');
      if (labelEl) labelEl.textContent = 'جارٍ الإرسال...';

      try {
        const res = await NotificationService.sendNotification({
          title: this.notifCustomTitle,
          body: this.notifCustomBody,
          type: 'custom',
          targetMode: this.notifTargetMode,
          targetStudentIds: ids,
          targetSummary: summary,
          sender: window.App?.currentUser
        });

        this.notifCustomTitle = '';
        this.notifCustomBody = '';
        this.notifSelectedPreset = '';
        if (titleInput) titleInput.value = '';
        if (bodyInput) bodyInput.value = '';
        if (presetSelect) presetSelect.value = '';
        syncComposerUi();

        sentLog = await NotificationService.getSentNotifications();
        renderSentLogRows();

        const pushNote = res.pushDispatchedCount > 0 ? ` (وصل الجوال: ${res.pushDispatchedCount})` : '';
        Utils.showToast(`تم إرسال الإشعار إلى ${ids.length} طالباً بنجاح${pushNote} ✓`, 'success', 4000);
      } catch (err) {
        Utils.showToast(err.message || 'حدث خطأ أثناء إرسال الإشعار', 'error');
      } finally {
        btn.disabled = false;
        updateTargetSummary();
      }
    });

    // =======================================================
    // Wire Tab 2: Automatic Rules (Instant Toggle Auto-Save + Dirty Save Bar for Text)
    // =======================================================
    const collectAutoRulesPayload = () => {
      const payload = {};
      AUTO_RULE_META.forEach(meta => {
        const titleEl = content.querySelector(`.auto-rule-title[data-rule-key="${meta.key}"]`);
        const bodyEl = content.querySelector(`.auto-rule-body[data-rule-key="${meta.key}"]`);
        const timeEl = content.querySelector(`.auto-rule-time[data-rule-key="${meta.key}"]`);
        payload[meta.key] = {
          enabled: meta.disabled ? false : Boolean(localAutoRules[meta.key]?.enabled),
          title: (titleEl?.value ?? localAutoRules[meta.key]?.title ?? '').trim() || DEFAULT_AUTO_RULES[meta.key].title,
          body: (bodyEl?.value ?? localAutoRules[meta.key]?.body ?? '').trim() || DEFAULT_AUTO_RULES[meta.key].body
        };
        if (meta.hasTime) {
          payload[meta.key].reminderTime = timeEl?.value || localAutoRules[meta.key]?.reminderTime || '15:30';
        }
      });
      return payload;
    };

    // Instant toggle switch auto-save
    content.querySelectorAll('.auto-rule-switch').forEach(sw => {
      sw.addEventListener('click', async () => {
        if (sw.disabled) return;
        const key = sw.dataset.ruleKey;
        const prevVal = Boolean(localAutoRules[key]?.enabled);
        const nextVal = !prevVal;

        // Optimistic UI update
        localAutoRules[key].enabled = nextVal;
        sw.setAttribute('aria-checked', nextVal ? 'true' : 'false');
        sw.classList.toggle('bg-blue-900', nextVal);
        sw.classList.toggle('bg-stone-300', !nextVal);
        const thumb = sw.querySelector('.auto-switch-thumb');
        if (thumb) {
          thumb.classList.toggle('-translate-x-6', nextVal);
          thumb.classList.toggle('-translate-x-1', !nextVal);
        }

        try {
          await NotificationService.saveAutoRules(collectAutoRulesPayload());
          Utils.showToast('تم الحفظ ✓', 'success', 2000);
        } catch (err) {
          // Revert on failure
          localAutoRules[key].enabled = prevVal;
          sw.setAttribute('aria-checked', prevVal ? 'true' : 'false');
          sw.classList.toggle('bg-blue-900', prevVal);
          sw.classList.toggle('bg-stone-300', !prevVal);
          if (thumb) {
            thumb.classList.toggle('-translate-x-6', prevVal);
            thumb.classList.toggle('-translate-x-1', !prevVal);
          }
          Utils.showToast(err.message || 'تعذر حفظ التعديل', 'error');
        }
      });
    });

    // Expand / collapse «تعديل النص» editor
    content.querySelectorAll('.btn-toggle-auto-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.ruleKey;
        const editor = content.querySelector(`[data-rule-editor="${key}"]`);
        if (!editor) return;
        const willOpen = editor.classList.contains('hidden');
        this.notifExpandedAutoRule = willOpen ? key : null;
        editor.classList.toggle('hidden', !willOpen);
        btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        const span = btn.querySelector('span');
        if (span) span.textContent = willOpen ? 'إخفاء تعديل النص' : 'تعديل النص';
      });
    });

    // Variable dropdown («إدراج متغير ▾» with Arabic labels)
    const closeAllVarMenus = () => {
      content.querySelectorAll('.auto-var-menu').forEach(m => m.classList.add('hidden'));
      content.querySelectorAll('.btn-auto-var-menu').forEach(b => b.setAttribute('aria-expanded', 'false'));
    };
    content.querySelectorAll('.btn-auto-var-menu').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const menu = btn.parentElement?.querySelector('.auto-var-menu');
        if (!menu) return;
        const willOpen = menu.classList.contains('hidden');
        closeAllVarMenus();
        if (willOpen) {
          menu.classList.remove('hidden');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });
    content.querySelectorAll('.btn-insert-auto-var').forEach(itemBtn => {
      itemBtn.addEventListener('click', () => {
        const key = itemBtn.dataset.ruleKey;
        const token = itemBtn.dataset.token;
        const textarea = content.querySelector(`.auto-rule-body[data-rule-key="${key}"]`);
        closeAllVarMenus();
        if (!textarea || !token) return;
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? textarea.value.length;
        textarea.value = textarea.value.slice(0, start) + token + textarea.value.slice(end);
        textarea.focus();
        textarea.selectionStart = textarea.selectionEnd = start + token.length;
        this.notifAutoDirty = true;
        updateStickyBarsVisibility();
      });
    });
    content.addEventListener('click', (e) => {
      if (!e.target.closest('.auto-var-dropdown')) {
        closeAllVarMenus();
      }
    });

    // Mark dirty when text/time edited -> show sticky save bar
    content.querySelectorAll('.auto-rule-title, .auto-rule-body, .auto-rule-time').forEach(input => {
      input.addEventListener('input', () => {
        this.notifAutoDirty = true;
        updateStickyBarsVisibility();
      });
    });

    // Sticky Save Button for Auto Rules Text Edits
    content.querySelector('#btn-sup-save-auto-rules')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'جارٍ الحفظ...';
      try {
        const updated = collectAutoRulesPayload();
        await NotificationService.saveAutoRules(updated);
        Object.keys(updated).forEach(k => {
          localAutoRules[k] = { ...localAutoRules[k], ...updated[k] };
        });
        this.notifAutoDirty = false;
        updateStickyBarsVisibility();
        Utils.showToast('تم الحفظ ✓', 'success', 2500);
      } catch (err) {
        Utils.showToast(err.message || 'تعذر حفظ التعديلات', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'حفظ التعديلات';
      }
    });

    // =======================================================
    // Wire Tab 3: Log Filter (الكل / يدوي / تلقائي) + Delete All
    // =======================================================
    content.querySelectorAll('.sup-log-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.notifLogFilter = btn.dataset.logFilter;
        content.querySelectorAll('.sup-log-filter-btn').forEach(b => {
          const active = b.dataset.logFilter === this.notifLogFilter;
          b.className = `sup-log-filter-btn min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${active ? 'bg-white text-blue-950 shadow-2xs' : 'text-stone-600 hover:text-slate-900'}`;
        });
        renderSentLogRows();
      });
    });

    content.querySelector('#btn-sup-delete-all-log')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const filtered = getFilteredSentLog();
      if (filtered.length === 0) return;

      const confirmMsg = this.notifLogFilter === 'all'
        ? `هل تريد حذف جميع الإشعارات من السجل نهائياً (${filtered.length} إشعار)؟`
        : (this.notifLogFilter === 'manual'
          ? `هل تريد حذف جميع الإشعارات اليدوية من السجل (${filtered.length} إشعار)؟`
          : `هل تريد حذف جميع الإشعارات التلقائية من السجل (${filtered.length} إشعار)؟`);

      const ok = await Utils.confirm(confirmMsg, 'حذف سجل الإشعارات');
      if (!ok) return;

      const labelEl = btn?.querySelector('span');
      const prevLabel = labelEl ? labelEl.textContent : 'حذف الكل';
      if (btn) btn.disabled = true;
      if (labelEl) labelEl.textContent = 'جارٍ الحذف...';

      try {
        const idsToDelete = this.notifLogFilter === 'all'
          ? null
          : filtered.map(item => item.id).filter(Boolean);
        await NotificationService.deleteAllSentNotifications(idsToDelete);
        sentLog = await NotificationService.getSentNotifications();
        renderSentLogRows();
        Utils.showToast('تم حذف الإشعارات من السجل بنجاح ✓', 'success');
      } catch (err) {
        Utils.showToast(err.message || 'تعذر حذف سجل الإشعارات', 'error');
      } finally {
        if (btn) btn.disabled = false;
        if (labelEl) labelEl.textContent = prevLabel;
      }
    });

    // Enable supervisor's own device inside details modal (only shown if not yet granted)
    content.querySelector('#btn-sup-enable-my-device')?.addEventListener('click', async (e) => {
      const env = NotificationService.getEnvironmentInfo();
      if (env.requiresIOSInstall) {
        closeDevicesModal();
        window.App?.openIOSInstallModal?.();
        return;
      }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await NotificationService.enableNotificationsForUser(window.App?.currentUser);
        Utils.showToast('تم تفعيل الإشعارات على جهازك ✓', 'success');
        window.App?.updateHeaderNotifBadge?.();
        window.App?.renderNotificationActivationBanner?.();
        closeDevicesModal();
        await this.renderNotificationsCenter(content, true);
      } catch (err) {
        Utils.showToast(err.message || 'تعذر تفعيل الإشعارات', 'error');
        btn.disabled = false;
      }
    });
  },

  /**
   * Modal displaying students enrolled in a specific assignment with live counts & reopen option
   */
  openEnrolledStudentsModal(assignmentId) {
    const assignments = this.cachedAssignments || [];
    const asg = assignments.find(a => a.id === assignmentId);
    if (!asg) return;

    const students = (this.cachedAggregates || []).map(a => a.student).filter(Boolean);
    const regsMap = this.cachedRegistrationsMap || AssignmentRegistrationService.getCachedAllRegistrations() || {};
    const enrollmentMap = AssignmentService.getEnrollmentMap(students, [asg], regsMap);
    const enrolledStudents = (enrollmentMap.get(asg.id) || [])
      .slice()
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));

    let modal = document.getElementById('asg-enrolled-students-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'asg-enrolled-students-modal';
    modal.className = 'fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs';

    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-stone-200 space-y-4 text-slate-900">
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-stone-100">
          <div class="space-y-0.5 min-w-0">
            <h3 class="text-base sm:text-lg font-black text-slate-900 truncate">${Utils.escapeHtml(asg.title)}</h3>
            <div class="text-xs text-stone-500 font-semibold flex items-center gap-1.5 flex-wrap mt-1">
              ${AssignmentService.renderTypeBadge(asg)}
              ${AssignmentService.getAssignmentLevel(asg) !== '-' ? `<span aria-hidden="true">·</span><span>${Utils.escapeHtml(AssignmentService.getAssignmentLevel(asg))}</span>` : ''}
              <span aria-hidden="true">·</span>
              <strong class="text-blue-950 tabular-nums">${enrolledStudents.length} طالب مسجّل</strong>
            </div>
          </div>
          <button type="button" id="btn-close-enrolled-modal" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 flex items-center justify-center font-bold text-lg cursor-pointer shrink-0">&times;</button>
        </div>

        <div class="max-h-[55vh] overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-2xl bg-white">
          ${enrolledStudents.length === 0 ? `
            <div class="py-10 text-center text-xs text-stone-500 font-semibold">
              لم يسجّل أي طالب في هذا التكليف حتى الآن.
            </div>
          ` : enrolledStudents.map((st, idx) => `
            <div class="p-3 sm:px-4 flex items-center justify-between gap-3 hover:bg-stone-50/80 transition-colors">
              <div class="min-w-0 flex items-center gap-2.5">
                <span class="text-xs font-mono text-stone-400 w-5 shrink-0">${idx + 1}.</span>
                <div class="min-w-0">
                  <div class="text-xs sm:text-sm font-bold text-slate-900 truncate">${Utils.escapeHtml(st.name || '')}</div>
                  <div class="text-[11px] text-stone-500 truncate">${Utils.escapeHtml(st.mahadName || '—')}</div>
                </div>
              </div>
              <button type="button" class="btn-open-student-from-enrolled px-2.5 py-1 text-[11px] font-bold text-blue-950 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer shrink-0" data-student-id="${st.id}">
                التفاصيل
              </button>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const closeModal = () => modal.remove();
    modal.querySelector('#btn-close-enrolled-modal')?.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    modal.querySelectorAll('.btn-open-student-from-enrolled').forEach(btn => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.studentId;
        closeModal();
        if (sid) this.openStudentDetailModal(sid);
      });
    });
  },

  /**
   * Modal showing which students have registered their assignments vs pending students
   */
  openRegistrationOverviewModal() {
    const assignments = AssignmentService.getPublishedAssignments(this.cachedAssignments || []);
    let currentTab = 'pending'; // 'pending' | 'registered'

    let modal = document.getElementById('asg-reg-overview-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'asg-reg-overview-modal';
    modal.className = 'fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs';

    const renderBody = () => {
      const latestStudents = (this.cachedAggregates || []).map(a => a.student).filter(Boolean);
      const registered = [];
      const pending = [];

      latestStudents.forEach(st => {
        const reg = AssignmentService.getStudentRegistrationStatus(assignments, st);
        if (reg.status === 'registered') {
          registered.push({ student: st, reg });
        } else {
          pending.push({ student: st, reg });
        }
      });

      const list = currentTab === 'pending' ? pending : registered;

      modal.innerHTML = `
        <div class="bg-white rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl border border-stone-200 space-y-4 text-slate-900">
          <div class="flex items-start justify-between gap-3 pb-3 border-b border-stone-100">
            <div class="space-y-0.5">
              <h3 class="text-base sm:text-lg font-black text-slate-900">حالة تسجيل الطلاب في التكاليف</h3>
              <p class="text-xs text-stone-500 tabular-nums">
                مكتمل التسجيل: <strong class="text-emerald-700">${registered.length}</strong> · بانتظار التسجيل: <strong class="text-amber-800">${pending.length}</strong>
              </p>
            </div>
            <button type="button" id="btn-close-reg-overview" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 flex items-center justify-center font-bold text-lg cursor-pointer shrink-0">&times;</button>
          </div>

          <div class="flex items-center gap-2 bg-stone-100 p-1 rounded-xl">
            <button type="button" data-reg-tab="pending" class="btn-reg-overview-tab flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${currentTab === 'pending' ? 'bg-white text-slate-900 shadow-2xs' : 'text-stone-600'}">
              لم يسجّلوا بعد (${pending.length})
            </button>
            <button type="button" data-reg-tab="registered" class="btn-reg-overview-tab flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${currentTab === 'registered' ? 'bg-white text-emerald-800 shadow-2xs' : 'text-stone-600'}">
              تم اعتماد تكاليفهم (${registered.length})
            </button>
          </div>

          <div class="max-h-[52vh] overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-2xl bg-white">
            ${list.length === 0 ? `
              <div class="py-10 text-center text-xs text-stone-500 font-semibold">
                ${currentTab === 'pending' ? 'جميع الطلاب أتمّوا تسجيل تكاليفهم ✓' : 'لم يقم أي طالب بتأكيد تكاليفه حتى الآن.'}
              </div>
            ` : list.map(({ student: st, reg }, idx) => `
              <div class="p-3 sm:px-4 flex items-center justify-between gap-3 hover:bg-stone-50/80 transition-colors">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-mono text-stone-400 shrink-0">${idx + 1}.</span>
                    <span class="text-xs sm:text-sm font-bold text-slate-900 truncate">${Utils.escapeHtml(st.name || '')}</span>
                  </div>
                  <div class="text-[11px] text-stone-500 mt-0.5">
                    ${Utils.escapeHtml(st.mahadName || '—')}
                    ${currentTab === 'registered'
                      ? ` · ${reg.enrolledAssignments.map(a => Utils.escapeHtml(a.title)).join('، ')}`
                      : ''}
                  </div>
                </div>
                ${currentTab === 'registered' ? `
                  <button type="button" class="btn-reopen-student-reg px-2.5 py-1 text-[11px] font-bold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer shrink-0" data-student-id="${st.id}" data-student-name="${Utils.escapeHtml(st.name || '')}">
                    إعادة فتح
                  </button>
                ` : ''}
              </div>
            `).join('')}
          </div>
        </div>
      `;

      modal.querySelector('#btn-close-reg-overview')?.addEventListener('click', () => modal.remove());
      modal.querySelectorAll('.btn-reg-overview-tab').forEach(btn => {
        btn.addEventListener('click', () => {
          currentTab = btn.dataset.regTab;
          renderBody();
        });
      });
      modal.querySelectorAll('.btn-reopen-student-reg').forEach(btn => {
        btn.addEventListener('click', async () => {
          const sid = btn.dataset.studentId;
          const sname = btn.dataset.studentName;
          const ok = await Utils.confirm(`إعادة فتح اختيار التكاليف للطالب «${sname}»؟`, 'إعادة فتح التسجيل');
          if (!ok) return;
          try {
            await UserService.resetStudentEnrollment(sid);
            Utils.showToast('تمت إعادة فتح التسجيل للطالب ✓', 'success');
            await this.loadAll();
            renderBody();
          } catch (err) {
            Utils.showToast(err?.message || 'تعذّر إعادة فتح التسجيل', 'error');
          }
        });
      });
    };

    document.body.appendChild(modal);
    renderBody();
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.remove();
    });
  }
};
