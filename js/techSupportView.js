/**
 * Technical Support Console View («بوابة الدعم الفني»)
 * Exclusive to role === 'tech_support'.
 * Provides:
 * 1. Students & Last Login Monitor + Direct Assignment Editing, Progress Toggle, and Single/Selected Cycle Controls
 * 2. Student Registrations & Cycle History Audit Log
 * 3. Cohort-Wide Cycle & Archive Operations (Reopen All, Start New Cycle All, Wipe Archive & Start From Scratch)
 * 4. Technical Error Logs & Support Audit Trail
 */

import { Storage } from './storage.js';
import { INITIAL_DATA } from './data.js';
import { UserService } from './userService.js';
import { AssignmentService } from './assignmentService.js';
import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { ProgressService } from './progressService.js';
import { TechSupportService } from './techSupportService.js';
import { ActivityLogView } from './activityLogView.js';
import { Utils, arPlural } from './utils.js';

const CATEGORY_META = {
  progress: { label: 'حفظ الإنجاز', cls: 'text-rose-800 bg-rose-50 border-rose-200' },
  registration: { label: 'تسجيل المواد', cls: 'text-amber-900 bg-amber-50 border-amber-200' },
  auth: { label: 'المصادقة', cls: 'text-purple-900 bg-purple-50 border-purple-200' },
  network: { label: 'الشبكة', cls: 'text-sky-900 bg-sky-50 border-sky-200' },
  runtime: { label: 'خطأ تقني', cls: 'text-rose-900 bg-rose-50 border-rose-200' },
  support_action: { label: 'إجراء دعم فني', cls: 'text-blue-900 bg-blue-50 border-blue-200' }
};

const LAST_SEEN_ERRORS_KEY = 'taheel_ts_last_seen_errors_v1';

const PLURAL_STUDENTS = { zero: '0 طلاب', one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const PLURAL_STUDENTS_GEN = { zero: '0 طلاب', one: 'طالب واحد', two: 'طالبين', few: 'طلاب', many: 'طالباً' };
const PLURAL_ASSIGNMENTS = { zero: '0 تكاليف', one: 'تكليف واحد', two: 'تكليفان', few: 'تكاليف', many: 'تكليفاً' };
const PLURAL_HOURS = { zero: '0 ساعات', one: 'ساعة واحدة', two: 'ساعتان', few: 'ساعات', many: 'ساعة' };
const PLURAL_MEM = { zero: '0 متون', one: 'متن واحد', two: 'متنان', few: 'متون', many: 'متناً' };
const PLURAL_CHANGES = { zero: '0 تغييرات', one: 'تغيير واحد', two: 'تغييران', few: 'تغييرات', many: 'تغييراً' };
const PLURAL_RECORDS = { zero: '0 سجلات', one: 'سجل واحد', two: 'سجلان', few: 'سجلات', many: 'سجلاً' };
const PLURAL_SELECTED = { zero: '0 محددون', one: 'طالب واحد محدد', two: 'طالبان محددان', few: 'محددون', many: 'محدداً' };

function formatDateTimeArabic(iso) {
  return Utils.formatDateTimeArabic(iso);
}

function formatElapsedDurationArabic(diffMs) {
  if (!Number.isFinite(diffMs) || diffMs < 60000) return 'الآن';
  return Utils.formatDurationArabic(diffMs);
}

function formatRelativeTimeArabic(val) {
  const iso = Utils.normalizeTimestampToIso(val);
  if (!iso) return 'لم يُسجَّل دخول بعد';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60000) return 'الآن';
  return `منذ ${formatElapsedDurationArabic(diffMs)}`;
}

function formatLastRefreshArabic(ts) {
  if (!ts) return '';
  const diffMs = Date.now() - ts;
  if (diffMs < 60000) return 'آخر تحديث الآن';
  return `آخر تحديث قبل ${formatElapsedDurationArabic(diffMs)}`;
}

function isWithinLastDays(val, days = 7) {
  const iso = Utils.normalizeTimestampToIso(val);
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  return (Date.now() - t) <= days * 24 * 60 * 60 * 1000;
}

function isSameMinuteTimestamp(valA, valB) {
  const isoA = Utils.normalizeTimestampToIso(valA);
  const isoB = Utils.normalizeTimestampToIso(valB);
  if (!isoA || !isoB) return true;
  if (isoA === isoB) return true;
  const ta = new Date(isoA).getTime();
  const tb = new Date(isoB).getTime();
  if (Number.isNaN(ta) || Number.isNaN(tb)) return isoA === isoB;
  return Math.abs(ta - tb) < 60000;
}

export const TechSupportView = {
  container: null,
  currentUser: null,
  activeTab: 'students', // 'students' | 'registrations' | 'cycles' | 'errors'
  searchQuery: '',
  mahadFilter: 'all',
  regFilter: 'all', // 'all' | 'confirmed' | 'reopened' | 'unregistered' | 'pending'
  loginFilter: 'all', // 'all' | 'inactive_7d'
  sortBy: 'last_login_desc', // 'last_login_desc' | 'last_login_asc' | 'never_logged' | 'name_asc'
  logCategoryFilter: 'all',
  logSearchQuery: '',
  selectedStudentIds: new Set(),

  students: [],
  assignments: [],
  progressMap: {},
  registrationsMap: {},
  config: null,
  mahaden: [],
  errorLogs: [],
  historyCache: {},
  expandedHistoryIds: new Set(),
  expandedRegDetailsIds: new Set(),
  _cycleBackupDownloaded: false,
  _wipeSkipBackupAck: false,
  lastRefreshedAt: 0,
  _refreshLabelTimer: null,
  _openMenuStudentId: null,
  _docClickHandler: null,
  _isLoading: false,

  async render(container, user, { forceRefresh = false } = {}) {
    this.container = container;
    this.currentUser = user;
    this._bindDocClose();
    this._startRefreshLabelTicker();

    if (!container.querySelector('#ts-console-root')) {
      container.innerHTML = `
        <div id="ts-console-root" class="max-w-6xl mx-auto py-12 flex flex-col items-center justify-center gap-3 text-slate-600">
          <svg class="w-7 h-7 animate-spin text-blue-900" viewBox="0 0 24 24" fill="none">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
          </svg>
          <p class="text-sm font-bold text-slate-700">جارٍ تحميل لوحة الدعم الفني...</p>
        </div>
      `;
    }

    await this.loadData({ forceRefresh });
    this.renderShell();
  },

  _startRefreshLabelTicker() {
    if (this._refreshLabelTimer) {
      clearInterval(this._refreshLabelTimer);
    }
    this._refreshLabelTimer = setInterval(() => {
      const el = this.container?.querySelector('#ts-last-refresh-label');
      if (!el || !document.getElementById('ts-console-root')) {
        clearInterval(this._refreshLabelTimer);
        this._refreshLabelTimer = null;
        return;
      }
      if (this.lastRefreshedAt) {
        el.textContent = formatLastRefreshArabic(this.lastRefreshedAt);
      }
    }, 30000);
  },

  async refreshLiveDataSilently() {
    if (!this.container || !document.getElementById('ts-console-root')) return;
    if (document.querySelector('[id$="-modal"]:not(.hidden)')) return;
    const activeEl = document.activeElement;
    if (activeEl && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName)) return;
    await this.loadData({ forceRefresh: false });
    this.renderActiveTabContent();
    this.updateKpiStrip();
    this._updateErrorsTabBadge();
    const labelEl = this.container?.querySelector('#ts-last-refresh-label');
    if (labelEl && this.lastRefreshedAt) {
      labelEl.textContent = formatLastRefreshArabic(this.lastRefreshedAt);
    }
  },

  /**
   * Synchronize in-memory console state directly from local caches (0 Firestore reads).
   * Used immediately after Tech Support mutations whose services already updated local caches.
   */
  syncFromLocalCache() {
    const cachedUsers = Storage.getUsers() || [];
    const cachedStudents = cachedUsers.filter(u => u && u.role === 'student' && !UserService.isDeletedStudent?.(u));
    if (cachedStudents.length > 0) {
      this.students = cachedStudents;
    }
    const cachedAsgs = Storage.getAssignments();
    if (Array.isArray(cachedAsgs) && cachedAsgs.length > 0) {
      this.assignments = cachedAsgs.slice().sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));
    }
    const cachedProg = Storage.getProgress();
    if (cachedProg && typeof cachedProg === 'object') {
      this.progressMap = cachedProg;
    }
    const cachedRegs = AssignmentRegistrationService.getCachedAllRegistrations();
    if (cachedRegs && typeof cachedRegs === 'object') {
      this.registrationsMap = cachedRegs;
    }
    const cachedCfg = AssignmentRegistrationService.getCachedConfig();
    if (cachedCfg) {
      this.config = cachedCfg;
    }
    const cachedLogs = TechSupportService.getCachedErrorLogs();
    if (Array.isArray(cachedLogs) && cachedLogs.length > 0) {
      this.errorLogs = cachedLogs;
    }
    this.mahaden = Storage.getMahaden() || INITIAL_DATA.mahaden || [];
  },

  async loadData({ forceRefresh = false } = {}) {
    this._isLoading = true;
    try {
      const [students, assignments, progressMap, registrationsMap, config] = await Promise.all([
        UserService.getStudents(null, { forceRefresh, remoteTimeoutMs: 6000 }).catch(() => (Storage.getUsers() || []).filter(u => u?.role === 'student')),
        // Assignments catalog rarely changes; honor its 2-minute TTL cache even on manual refresh
        AssignmentService.getAllAssignments({ forceRefresh: false }).catch(() => Storage.getAssignments() || []),
        ProgressService.getAllProgress({ forceRefresh }).catch(() => Storage.getProgress() || {}),
        AssignmentRegistrationService.getAllRegistrations({ forceRefresh }).catch(() => AssignmentRegistrationService.getCachedAllRegistrations() || {}),
        AssignmentRegistrationService.getConfig({ forceRefresh }).catch(() => AssignmentRegistrationService.getCachedConfig())
      ]);

      this.students = (students || []).filter(u => u && u.role === 'student' && !UserService.isDeletedStudent?.(u));
      this.assignments = (assignments || []).slice().sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));
      this.progressMap = progressMap || {};
      this.registrationsMap = registrationsMap || {};
      this.config = config;
      this.mahaden = Storage.getMahaden() || INITIAL_DATA.mahaden || [];
      this.lastRefreshedAt = Date.now();

      // Bounded error logs fetch (max 60 docs, 5-minute cache unless user explicitly clicks Refresh)
      try {
        this.errorLogs = await TechSupportService.getErrorLogs({ forceRefresh, maxCount: 60 });
      } catch (err) {
        console.warn('Error logs fetch notice:', err);
      }
      if (this.activeTab === 'errors') {
        this._markErrorsSeen();
      }
    } finally {
      this._isLoading = false;
    }
  },

  _updateErrorsTabBadge() {
    const tabBtn = this.container?.querySelector('.ts-tab-btn[data-ts-tab="errors"]');
    if (!tabBtn) return;
    const unread = this.getUnreadErrorCount();
    const existing = tabBtn.querySelector('#ts-errors-unread-badge');
    if (unread > 0) {
      if (existing) {
        existing.innerHTML = `<bdi dir="ltr">${unread}</bdi>`;
      } else {
        const badge = document.createElement('span');
        badge.id = 'ts-errors-unread-badge';
        badge.className = 'font-mono tabular-nums text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-rose-600 text-white leading-none';
        badge.innerHTML = `<bdi dir="ltr">${unread}</bdi>`;
        tabBtn.appendChild(badge);
      }
    } else if (existing) {
      existing.remove();
    }
  },

  _getLastSeenErrorTime() {
    try {
      return localStorage.getItem(LAST_SEEN_ERRORS_KEY) || '';
    } catch (_) {
      return '';
    }
  },

  _markErrorsSeen() {
    try {
      const latestIso = (this.errorLogs || [])
        .map(item => item?.createdAt || '')
        .filter(Boolean)
        .sort()
        .pop() || new Date().toISOString();
      localStorage.setItem(LAST_SEEN_ERRORS_KEY, latestIso);
    } catch (_) {}
  },

  getUnreadErrorCount() {
    if (this.activeTab === 'errors') return 0;
    const lastSeen = this._getLastSeenErrorTime();
    let count = 0;
    for (const item of (this.errorLogs || [])) {
      if (!item || item.category === 'support_action') continue;
      if (!lastSeen || (item.createdAt && item.createdAt > lastSeen)) {
        count++;
      }
    }
    return count;
  },

  _bindDocClose() {
    if (this._docClickHandler) {
      document.removeEventListener('click', this._docClickHandler);
    }
    this._docClickHandler = (e) => {
      if (!e.target.closest?.('.ts-student-menu-wrap')) {
        this._openMenuStudentId = null;
        document.querySelectorAll('.ts-student-menu-dropdown').forEach(el => el.classList.add('hidden'));
      }
      if (!e.target.closest?.('#ts-bulk-menu-wrap')) {
        document.getElementById('ts-bulk-menu-dropdown')?.classList.add('hidden');
      }
    };
    document.addEventListener('click', this._docClickHandler);
  },

  getStudentRegStatus(student) {
    const reg = this.registrationsMap?.[student.id] || null;
    if (!reg) return 'unregistered';
    if (AssignmentRegistrationService.isEffectivelyConfirmed(reg)) return 'confirmed';
    if (AssignmentRegistrationService.isEffectivelyReopened(reg)) return 'reopened';
    return 'unregistered';
  },

  computeSummaryMetrics() {
    const total = this.students.length;
    let active7d = 0;
    let confirmed = 0;
    let reopened = 0;
    let reopenedCurrentCycle = 0;
    let unregistered = 0;
    let maxCycle = 1;
    let activeDeadlineMs = null;

    for (const st of this.students) {
      if (isWithinLastDays(st.lastLoginAt, 7)) active7d++;
      const reg = this.registrationsMap?.[st.id] || null;
      const cNo = Number(reg?.cycleNumber) >= 1 ? Math.floor(Number(reg.cycleNumber)) : 1;
      if (cNo > maxCycle) maxCycle = cNo;

      const status = this.getStudentRegStatus(st);
      if (status === 'confirmed') confirmed++;
      else if (status === 'reopened') {
        reopened++;
        if (reg && reg.isNewCycle !== true && Array.isArray(reg.allAssignmentIds) && reg.allAssignmentIds.length > 0) {
          reopenedCurrentCycle++;
          const expMs = AssignmentRegistrationService.getReopenExpiresAtMs(reg);
          if (expMs && expMs > Date.now() && (!activeDeadlineMs || expMs > activeDeadlineMs)) {
            activeDeadlineMs = expMs;
          }
        }
      } else {
        unregistered++;
      }
    }
    const inactive7d = Math.max(0, total - active7d);
    const pending = reopened + unregistered;
    return { total, active7d, inactive7d, confirmed, reopened, reopenedCurrentCycle, unregistered, pending, maxCycle, activeDeadlineMs };
  },

  getActiveMobileFilterCount() {
    let count = 0;
    if (this.mahadFilter !== 'all') count++;
    if (this.regFilter !== 'all') count++;
    if (this.loginFilter !== 'all') count++;
    if (this.sortBy !== 'last_login_desc') count++;
    return count;
  },

  renderShell() {
    if (!this.container) return;
    const m = this.computeSummaryMetrics();
    const unreadErrors = this.getUnreadErrorCount();
    const tabs = [
      { id: 'students', label: 'الطلبة', unread: 0 },
      { id: 'registrations', label: 'التسجيلات', unread: 0 },
      { id: 'cycles', label: 'الدورات', unread: 0 },
      { id: 'activity', label: 'النشاط', unread: 0 },
      { id: 'errors', label: 'الأخطاء', unread: unreadErrors }
    ];

    this.container.innerHTML = `
      <div id="ts-console-root" class="space-y-4">
        <!-- Compact Header + Inline Refresh + Clickable KPI Strip -->
        <section class="bg-white rounded-2xl border border-stone-200/90 p-3.5 sm:p-5 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="flex items-center gap-2.5 flex-wrap min-w-0">
              <h1 class="text-lg sm:text-xl font-black text-slate-900 tracking-tight whitespace-nowrap">لوحة الدعم الفني</h1>
              <button
                type="button"
                id="ts-btn-refresh-all"
                class="min-h-[34px] px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200/80 active:scale-[0.98] text-slate-700 border border-stone-200/80 text-xs font-bold inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <span aria-hidden="true" class="text-sm leading-none">↻</span>
                <span>تحديث</span>
              </button>
              <span id="ts-last-refresh-label" class="text-[11px] font-medium text-stone-400 whitespace-nowrap">
                ${Utils.escapeHtml(formatLastRefreshArabic(this.lastRefreshedAt))}
              </span>
            </div>
          </div>

          <!-- Clickable KPI Strip (compact horizontal strip on mobile with edge scroll fade, 4-col grid on desktop) -->
          <div class="relative lg:static">
            <div id="ts-kpi-strip" class="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-0.5 pl-6 lg:pl-0 lg:grid lg:grid-cols-4 lg:gap-2.5 lg:overflow-visible lg:pb-0">
              ${this.renderKpiCardsHtml(m)}
            </div>
            <div
              id="ts-kpi-fade-left"
              aria-hidden="true"
              class="pointer-events-none lg:hidden absolute inset-y-0 left-0 w-9 bg-gradient-to-r from-white via-white/85 to-transparent transition-opacity duration-200"
            ></div>
            <div
              id="ts-kpi-fade-right"
              aria-hidden="true"
              class="pointer-events-none lg:hidden absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-white via-white/80 to-transparent opacity-0 transition-opacity duration-200"
            ></div>
          </div>
        </section>

        <!-- Clean Concise Tabs (5 equal columns on mobile, zero clipping, unread badge only) -->
        <div class="grid grid-cols-5 sm:inline-flex items-center gap-1 p-1 bg-stone-100/90 border border-stone-200/80 rounded-xl" role="tablist" aria-label="أقسام الدعم الفني">
          ${tabs.map(t => {
            const active = this.activeTab === t.id;
            return `
              <button
                type="button"
                role="tab"
                aria-selected="${active ? 'true' : 'false'}"
                data-ts-tab="${t.id}"
                class="ts-tab-btn min-h-[38px] px-1.5 sm:px-4 py-1.5 rounded-lg text-[11px] sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  active
                    ? 'bg-white text-blue-950 shadow-2xs ring-1 ring-stone-200/90'
                    : 'text-slate-600 hover:text-slate-900'
                }"
              >
                <span>${t.label}</span>
                ${t.unread > 0 ? `<span ${t.id === 'errors' ? 'id="ts-errors-unread-badge"' : ''} class="font-mono tabular-nums text-[10px] font-extrabold px-1.5 py-0.5 rounded-full bg-rose-600 text-white leading-none"><bdi dir="ltr">${t.unread}</bdi></span>` : ''}
              </button>
            `;
          }).join('')}
        </div>

        <!-- Tab Body Host -->
        <div id="ts-tab-body" class="space-y-3.5"></div>
      </div>
    `;

    this.container.querySelector('#ts-btn-refresh-all')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.classList.add('opacity-60');
      try {
        this.historyCache = {};
        if (this.activeTab === 'activity') {
          this._forceRefreshActivityOnce = true;
        }
        await this.loadData({ forceRefresh: true });
        this.renderShell();
        Utils.showToast('تم تحديث البيانات من الخادم ✓', 'success');
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر التحديث من الخادم', 'error');
        btn.disabled = false;
        btn.classList.remove('opacity-60');
      }
    });

    this.container.querySelectorAll('.ts-tab-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const nextTab = btn.dataset.tsTab;
        if (!nextTab || nextTab === this.activeTab) return;
        this.activeTab = nextTab;
        if (nextTab === 'errors') {
          try {
            // Uses 5-minute TTL cache (0 reads when already loaded); user can click «تحديث» for forced server sync
            this.errorLogs = await TechSupportService.getErrorLogs({ forceRefresh: false, maxCount: 60 });
          } catch (err) {
            Utils.showToast(err?.message || 'تعذّر تحميل سجل الأخطاء', 'error');
          }
          this._markErrorsSeen();
        }
        this.renderShell();
      });
    });

    this._bindKpiEvents();
    this._bindKpiScrollFade();
    this.renderActiveTabContent();
  },

  _bindKpiScrollFade() {
    const strip = this.container?.querySelector('#ts-kpi-strip');
    const fadeLeft = this.container?.querySelector('#ts-kpi-fade-left');
    const fadeRight = this.container?.querySelector('#ts-kpi-fade-right');
    if (!strip || !fadeLeft || !fadeRight) return;

    const updateFades = () => {
      const maxScroll = strip.scrollWidth - strip.clientWidth;
      if (maxScroll <= 4) {
        fadeLeft.style.opacity = '0';
        fadeRight.style.opacity = '0';
        return;
      }
      // In RTL browsers, scrollLeft starts at 0 on the right edge and moves negative toward the left edge
      const absScroll = Math.abs(strip.scrollLeft);
      const canScrollLeft = absScroll < maxScroll - 4;
      const canScrollRight = absScroll > 4;
      fadeLeft.style.opacity = canScrollLeft ? '1' : '0';
      fadeRight.style.opacity = canScrollRight ? '1' : '0';
    };

    strip.addEventListener('scroll', updateFades, { passive: true });
    requestAnimationFrame(updateFades);
  },

  renderKpiCardsHtml(m) {
    const activeAll = this.activeTab === 'students' && this.regFilter === 'all' && this.loginFilter === 'all';
    const activeInactive7d = this.activeTab === 'students' && this.loginFilter === 'inactive_7d';
    const activeConfirmed = this.activeTab === 'students' && this.regFilter === 'confirmed' && this.loginFilter === 'all';
    const activePending = this.activeTab === 'students' && this.regFilter === 'pending' && this.loginFilter === 'all';

    const cardCls = (isActive, activeBorder = 'border-blue-900 ring-1 ring-blue-900/20 bg-blue-50/40', idleSurface = 'border-stone-200/80 bg-stone-50/60 hover:bg-stone-100/70') =>
      `ts-kpi-btn min-w-[132px] lg:min-w-0 shrink-0 text-right rounded-xl border px-3 py-2 sm:px-3.5 sm:py-2.5 transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900 ${
        isActive ? activeBorder : idleSurface
      }`;

    const totalNumCls = m.total > 0 ? 'text-slate-900' : 'text-stone-400';

    const inactiveHasValue = m.inactive7d > 0;
    const inactiveIdle = inactiveHasValue
      ? 'border-amber-200/80 bg-amber-50/45 hover:bg-amber-50/80'
      : 'border-stone-200/80 bg-stone-50/60 hover:bg-stone-100/70';
    const inactiveLabelCls = inactiveHasValue ? 'text-amber-900' : 'text-stone-500';
    const inactiveNumCls = inactiveHasValue ? 'text-amber-800' : 'text-stone-400';

    const confirmedHasValue = m.confirmed > 0;
    const confirmedIdle = confirmedHasValue
      ? 'border-emerald-200/80 bg-emerald-50/45 hover:bg-emerald-50/80'
      : 'border-stone-200/80 bg-stone-50/60 hover:bg-stone-100/70';
    const confirmedLabelCls = confirmedHasValue ? 'text-emerald-900' : 'text-stone-500';
    const confirmedNumCls = confirmedHasValue ? 'text-emerald-800' : 'text-stone-400';

    const pendingHasValue = m.pending > 0;
    const pendingIdle = pendingHasValue
      ? 'border-amber-200/80 bg-amber-50/45 hover:bg-amber-50/80'
      : 'border-stone-200/80 bg-stone-50/60 hover:bg-stone-100/70';
    const pendingLabelCls = pendingHasValue ? 'text-amber-900' : 'text-stone-500';
    const pendingNumCls = pendingHasValue ? 'text-amber-800' : 'text-stone-400';

    return `
      <button type="button" data-kpi-filter="all" class="${cardCls(activeAll)}">
        <div class="text-[11px] font-bold text-slate-500 whitespace-nowrap">إجمالي الطلبة</div>
        <div class="text-lg sm:text-xl font-black font-mono tabular-nums ${totalNumCls} mt-0.5 leading-tight"><bdi dir="ltr">${m.total}</bdi></div>
      </button>

      <button type="button" data-kpi-filter="inactive_7d" class="${cardCls(activeInactive7d, 'border-amber-500 ring-1 ring-amber-500/25 bg-amber-50/80', inactiveIdle)}">
        <div class="text-[11px] font-bold ${inactiveLabelCls} whitespace-nowrap">لم يدخلوا منذ 7 أيام</div>
        <div class="text-lg sm:text-xl font-black font-mono tabular-nums ${inactiveNumCls} mt-0.5 leading-tight"><bdi dir="ltr">${m.inactive7d}</bdi></div>
      </button>

      <button type="button" data-kpi-filter="confirmed" class="${cardCls(activeConfirmed, 'border-emerald-600 ring-1 ring-emerald-600/25 bg-emerald-50/80', confirmedIdle)}">
        <div class="text-[11px] font-bold ${confirmedLabelCls} whitespace-nowrap">تسجيل مؤكد</div>
        <div class="text-lg sm:text-xl font-black font-mono tabular-nums ${confirmedNumCls} mt-0.5 leading-tight"><bdi dir="ltr">${m.confirmed}</bdi></div>
      </button>

      <button type="button" data-kpi-filter="pending" class="${cardCls(activePending, 'border-amber-500 ring-1 ring-amber-500/25 bg-amber-50/80', pendingIdle)}">
        <div class="text-[11px] font-bold ${pendingLabelCls} whitespace-nowrap">بانتظار التسجيل / التعديل</div>
        <div class="text-lg sm:text-xl font-black font-mono tabular-nums ${pendingNumCls} mt-0.5 leading-tight"><bdi dir="ltr">${m.pending}</bdi></div>
      </button>
    `;
  },

  _bindKpiEvents() {
    this.container?.querySelectorAll('.ts-kpi-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.kpiFilter;
        const switchedTab = this.activeTab !== 'students';
        this.activeTab = 'students';

        if (key === 'all') {
          this.regFilter = 'all';
          this.loginFilter = 'all';
        } else if (key === 'inactive_7d') {
          if (this.loginFilter === 'inactive_7d') {
            this.loginFilter = 'all';
          } else {
            this.loginFilter = 'inactive_7d';
            this.regFilter = 'all';
          }
        } else if (key === 'confirmed') {
          this.loginFilter = 'all';
          this.regFilter = this.regFilter === 'confirmed' ? 'all' : 'confirmed';
        } else if (key === 'pending') {
          this.loginFilter = 'all';
          this.regFilter = this.regFilter === 'pending' ? 'all' : 'pending';
        }

        if (switchedTab) {
          this.renderShell();
        } else {
          this.updateKpiStrip();
          this.renderActiveTabContent();
        }
      });
    });
  },

  updateKpiStrip() {
    const strip = this.container?.querySelector('#ts-kpi-strip');
    if (strip) {
      strip.innerHTML = this.renderKpiCardsHtml(this.computeSummaryMetrics());
      this._bindKpiEvents();
    }
  },

  renderActiveTabContent() {
    const body = this.container?.querySelector('#ts-tab-body');
    if (!body) return;
    if (this.activeTab === 'students') {
      this.renderStudentsTab(body);
    } else if (this.activeTab === 'registrations') {
      this.renderRegistrationsTab(body);
    } else if (this.activeTab === 'cycles') {
      this.renderCyclesTab(body);
    } else if (this.activeTab === 'activity') {
      const force = Boolean(this._forceRefreshActivityOnce);
      this._forceRefreshActivityOnce = false;
      ActivityLogView.render(body, { canDelete: true, showRefreshButton: false, forceRefresh: force });
    } else if (this.activeTab === 'errors') {
      this.renderErrorsTab(body);
    }
  },

  getFilteredSortedStudents() {
    const q = this.searchQuery.trim().toLowerCase();
    let list = this.students.filter(st => {
      if (this.mahadFilter !== 'all' && st.mahadId !== this.mahadFilter) return false;
      if (this.loginFilter === 'inactive_7d' && isWithinLastDays(st.lastLoginAt, 7)) return false;
      const status = this.getStudentRegStatus(st);
      if (this.regFilter === 'pending') {
        if (status !== 'reopened' && status !== 'unregistered') return false;
      } else if (this.regFilter !== 'all' && status !== this.regFilter) {
        return false;
      }
      if (q) {
        const hay = `${st.name || ''} ${st.email || ''} ${st.id || ''} ${st.mahadName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const isoA = Utils.normalizeTimestampToIso(a.lastLoginAt);
      const isoB = Utils.normalizeTimestampToIso(b.lastLoginAt);
      const ta = isoA ? new Date(isoA).getTime() : 0;
      const tb = isoB ? new Date(isoB).getTime() : 0;
      if (this.sortBy === 'last_login_desc') {
        if (tb !== ta) return tb - ta;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
      }
      if (this.sortBy === 'last_login_asc') {
        if (ta === 0 && tb > 0) return 1;
        if (tb === 0 && ta > 0) return -1;
        if (ta !== tb) return ta - tb;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
      }
      if (this.sortBy === 'never_logged') {
        const aMissing = ta === 0 ? 0 : 1;
        const bMissing = tb === 0 ? 0 : 1;
        if (aMissing !== bMissing) return aMissing - bMissing;
        return ta - tb;
      }
      return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
    });

    return list;
  },

  computeStudentRowData(st) {
    const reg = this.registrationsMap?.[st.id] || null;
    const status = this.getStudentRegStatus(st);
    const enrolledIds = Array.isArray(reg?.allAssignmentIds) && reg.allAssignmentIds.length > 0
      ? reg.allAssignmentIds
      : (Array.isArray(st.enrolledAssignmentIds) ? st.enrolledAssignmentIds : []);
    const cycleNo = Number(reg?.cycleNumber) >= 1 ? Math.floor(Number(reg.cycleNumber)) : 1;
    const prevCount = Array.isArray(reg?.previousAssignmentIds) ? reg.previousAssignmentIds.length : 0;

    const studentProg = this.progressMap?.[st.id] || {};
    const effectiveAsgs = AssignmentService.getStudentEffectiveAssignments(this.assignments, st, reg);
    let totalEarnedPoints = 0;
    let totalMaxPoints = 0;
    for (const asg of effectiveAsgs) {
      const asgStats = ProgressService.getAssignmentStats(asg, studentProg[asg.id] || []);
      totalEarnedPoints += asgStats.earnedPoints;
      totalMaxPoints += asgStats.totalPoints;
    }
    const earnedPts = Math.round(totalEarnedPoints * 10) / 10;
    const maxPts = Math.round(totalMaxPoints * 10) / 10;

    let statusText = 'لم يسجّل';
    let statusClass = 'text-stone-500';
    let reopenDeadlineHint = '';
    if (status === 'confirmed') {
      statusText = `مؤكد · الدورة ${cycleNo}`;
      statusClass = 'text-emerald-800';
    } else if (status === 'reopened') {
      statusText = `مفتوح للتعديل · الدورة ${cycleNo}`;
      statusClass = 'text-amber-800';
      const expMs = AssignmentRegistrationService.getReopenExpiresAtMs(reg);
      if (expMs && expMs > Date.now()) {
        reopenDeadlineHint = `يُغلق خلال ${Utils.formatDurationArabic(expMs - Date.now())}`;
      }
    }

    const lastLoginIso = Utils.normalizeTimestampToIso(st.lastLoginAt);
    const hasLogin = Boolean(lastLoginIso);
    const lastLoginRel = formatRelativeTimeArabic(lastLoginIso);
    const lastLoginAbs = formatDateTimeArabic(lastLoginIso);
    // Amber warning for never-logged-in ONLY if unregistered AND account has been waiting > 14 days
    const createdMs = st.createdAt ? new Date(st.createdAt).getTime() : NaN;
    const isNeverLoginOverdue = Boolean(
      !hasLogin &&
      status === 'unregistered' &&
      Number.isFinite(createdMs) &&
      (Date.now() - createdMs) >= 14 * 24 * 60 * 60 * 1000
    );
    const isSelected = this.selectedStudentIds.has(st.id);

    return {
      enrolledCount: enrolledIds.length,
      cycleNo,
      prevCount,
      earnedPts,
      maxPts,
      status,
      statusText,
      statusClass,
      reopenDeadlineHint,
      hasLogin,
      isNeverLoginOverdue,
      lastLoginRel,
      lastLoginAbs,
      isSelected
    };
  },

  /**
   * TAB 1: Students, Last Login Dates & Direct Actions
   * - Mobile: Search + «تصفية (N)» bottom sheet + clean stacked cards
   * - Desktop: Wide filter row + structured high-density data table
   * - Contextual Bulk Actions Bar appears ONLY when 1+ students are selected
   */
  renderStudentsTab(host) {
    const list = this.getFilteredSortedStudents();
    const visibleIds = list.map(s => s.id);
    const selectedVisibleCount = visibleIds.filter(id => this.selectedStudentIds.has(id)).length;
    const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
    const totalSelected = this.selectedStudentIds.size;
    const activeFilterCount = this.getActiveMobileFilterCount();
    const hasActiveChips = this.loginFilter === 'inactive_7d' || this.regFilter !== 'all' || this.mahadFilter !== 'all';

    host.innerHTML = `
      <!-- Filter & Sort Toolbar -->
      <div class="bg-white rounded-2xl border border-stone-200/90 p-3 sm:p-3.5 space-y-2.5">
        <div class="flex items-center gap-2 md:grid md:grid-cols-12 md:gap-2.5">
          <!-- Search Input (always visible) -->
          <div class="flex-1 md:col-span-4 relative">
            <input
              type="search"
              id="ts-student-search"
              value="${Utils.escapeHtml(this.searchQuery)}"
              placeholder="ابحث باسم الطالب أو البريد..."
              class="w-full min-h-[40px] pr-9 pl-3 py-2 text-xs sm:text-sm rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:outline-hidden text-slate-900"
            />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/></svg>
            </span>
          </div>

          <!-- Mobile-only «تصفية (N)» Button opening bottom sheet -->
          <button
            type="button"
            id="ts-mobile-filter-btn"
            class="md:hidden min-h-[40px] px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              activeFilterCount > 0
                ? 'bg-blue-50 border-blue-300 text-blue-950'
                : 'bg-stone-50 border-stone-200 text-slate-700 hover:bg-stone-100'
            }"
          >
            <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"/>
            </svg>
            <span>تصفية${activeFilterCount > 0 ? ` (<bdi dir="ltr" class="font-mono">${activeFilterCount}</bdi>)` : ''}</span>
          </button>

          <!-- Desktop-only 3 Selects (wider «كل حالات التسجيل» field) -->
          <select id="ts-mahad-filter" class="hidden md:block md:col-span-2 min-h-[40px] px-2.5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:outline-hidden text-slate-800 cursor-pointer">
            <option value="all" ${this.mahadFilter === 'all' ? 'selected' : ''}>جميع المحاضن</option>
            ${this.mahaden.map(m => `
              <option value="${Utils.escapeHtml(m.id)}" ${this.mahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>
            `).join('')}
          </select>

          <select id="ts-reg-filter" class="hidden md:block md:col-span-3 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:outline-hidden text-slate-800 cursor-pointer">
            <option value="all" ${this.regFilter === 'all' ? 'selected' : ''}>كل حالات التسجيل</option>
            <option value="confirmed" ${this.regFilter === 'confirmed' ? 'selected' : ''}>تسجيل مؤكد</option>
            <option value="pending" ${this.regFilter === 'pending' ? 'selected' : ''}>بانتظار التسجيل / التعديل</option>
            <option value="reopened" ${this.regFilter === 'reopened' ? 'selected' : ''}>مفتوح للتعديل</option>
            <option value="unregistered" ${this.regFilter === 'unregistered' ? 'selected' : ''}>لم يسجّل</option>
          </select>

          <select id="ts-sort-select" class="hidden md:block md:col-span-3 min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:outline-hidden text-slate-800 cursor-pointer">
            <option value="last_login_desc" ${this.sortBy === 'last_login_desc' ? 'selected' : ''}>الترتيب: الأحدث دخولاً</option>
            <option value="last_login_asc" ${this.sortBy === 'last_login_asc' ? 'selected' : ''}>الترتيب: الأقدم دخولاً</option>
            <option value="never_logged" ${this.sortBy === 'never_logged' ? 'selected' : ''}>الترتيب: لم يدخلوا بعد</option>
            <option value="name_asc" ${this.sortBy === 'name_asc' ? 'selected' : ''}>الترتيب: الاسم أبجدياً</option>
          </select>
        </div>

        ${hasActiveChips ? `
          <div class="flex items-center gap-2 flex-wrap text-xs">
            ${this.loginFilter === 'inactive_7d' ? `
              <button type="button" id="ts-clear-login-filter" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-bold hover:bg-amber-100 cursor-pointer">
                <span>لم يدخلوا منذ 7 أيام</span>
                <span aria-hidden="true">×</span>
              </button>
            ` : ''}
            <button type="button" id="ts-clear-all-filters" class="text-[11px] font-bold text-slate-500 hover:text-slate-900 underline underline-offset-2 cursor-pointer">
              إعادة ضبط التصفية
            </button>
          </div>
        ` : ''}

        <!-- Contextual Bulk Actions Bar (shown ONLY when 1+ students are selected) -->
        ${totalSelected > 0 ? `
          <div class="flex items-center justify-between gap-2.5 flex-wrap pt-2.5 border-t border-stone-100">
            <div class="flex items-center gap-2.5 flex-wrap">
              <span class="text-xs sm:text-sm font-extrabold text-blue-950 tabular-nums">
                ${Utils.escapeHtml(arPlural(totalSelected, PLURAL_SELECTED))}
              </span>
              <span class="text-stone-300" aria-hidden="true">·</span>
              <div class="relative" id="ts-bulk-menu-wrap">
                <button
                  type="button"
                  id="ts-bulk-menu-btn"
                  class="min-h-[34px] px-3 py-1.5 rounded-lg bg-blue-950 hover:bg-blue-900 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>إجراء جماعي</span>
                  <span aria-hidden="true">▾</span>
                </button>
                <div
                  id="ts-bulk-menu-dropdown"
                  class="hidden absolute right-0 top-full mt-1.5 w-60 rounded-xl bg-white border border-stone-200 shadow-xl py-1.5 z-40 text-right"
                >
                  <button type="button" id="ts-bulk-reopen" class="w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-stone-50 text-right cursor-pointer">
                    إعادة فتح تعديل الدورة الحالية
                  </button>
                  ${(() => {
                    const openSelCount = Array.from(this.selectedStudentIds).filter(sid => {
                      const r = this.registrationsMap?.[sid];
                      return r && AssignmentRegistrationService.isEffectivelyReopened(r) && AssignmentRegistrationService.canCloseReopen(r);
                    }).length;
                    return openSelCount > 0 ? `
                      <button type="button" id="ts-bulk-close-reopen" class="w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50/70 text-right cursor-pointer">
                        إغلاق التعديل الآن (${openSelCount})
                      </button>
                    ` : '';
                  })()}
                  <button type="button" id="ts-bulk-new-cycle" class="w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-blue-950 hover:bg-blue-50/70 text-right cursor-pointer">
                    أرشفة وبدء دورة جديدة
                  </button>
                  <div class="my-1 border-t border-stone-100"></div>
                  <button type="button" id="ts-bulk-wipe" class="w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-rose-800 hover:bg-rose-50 text-right cursor-pointer">
                    محو كامل والبدء من الصفر
                  </button>
                </div>
              </div>
            </div>
            <button type="button" id="ts-bulk-clear-sel" class="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold text-stone-500 hover:text-slate-900 hover:bg-stone-100 cursor-pointer whitespace-nowrap">
              إلغاء التحديد
            </button>
          </div>
        ` : ''}
      </div>

      <!-- Students Container (Desktop Table / Mobile Cards) -->
      <div class="bg-white rounded-2xl border border-stone-200/90 overflow-visible">
        ${list.length === 0 ? `
          <div class="py-14 px-6 text-center space-y-2">
            <div class="text-sm font-bold text-slate-700">لا يوجد طلبة مطابقون لخيارات التصفية الحالية</div>
            <p class="text-xs text-stone-500">جرّب مسح نص البحث أو تغيير الفلتر.</p>
          </div>
        ` : `
          <!-- Desktop Table View -->
          <div class="hidden lg:block">
            <table class="w-full text-right border-collapse">
              <thead>
                <tr class="border-b border-stone-200 bg-stone-50/80 text-[11px] font-bold text-stone-500">
                  <th class="py-2.5 pr-4 pl-2 w-10">
                    <input type="checkbox" class="ts-select-all-visible w-4 h-4 rounded accent-blue-900 cursor-pointer align-middle" ${allVisibleSelected ? 'checked' : ''} aria-label="تحديد جميع الطلبة الظاهرين" />
                  </th>
                  <th class="py-2.5 px-3">الطالب</th>
                  <th class="py-2.5 px-3">المحضن</th>
                  <th class="py-2.5 px-3">التكاليف</th>
                  <th class="py-2.5 px-3">النقاط</th>
                  <th class="py-2.5 px-3">آخر دخول</th>
                  <th class="py-2.5 px-3">الحالة</th>
                  <th class="py-2.5 pl-4 pr-3 text-left">الإجراءات</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-stone-100 text-xs">
                ${list.map((st, idx) => this.renderStudentTableRowHtml(st, idx, list.length)).join('')}
              </tbody>
            </table>
          </div>

          <!-- Mobile Cards View -->
          <div class="lg:hidden">
            <div class="px-3.5 py-2 border-b border-stone-100 bg-stone-50/60 flex items-center justify-between gap-2 rounded-t-2xl">
              <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none min-h-[32px]">
                <input type="checkbox" class="ts-select-all-visible w-4 h-4 rounded accent-blue-900 cursor-pointer" ${allVisibleSelected ? 'checked' : ''} />
                <span>تحديد الكل</span>
              </label>
              <span class="text-[11px] font-semibold text-stone-500 tabular-nums">${Utils.escapeHtml(arPlural(list.length, PLURAL_STUDENTS))}</span>
            </div>
            <div class="divide-y divide-stone-100">
              ${list.map((st, idx) => this.renderStudentMobileCardHtml(st, idx, list.length)).join('')}
            </div>
          </div>
        `}
      </div>
    `;

    // Bind filter controls
    host.querySelector('#ts-student-search')?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value || '';
      this.renderStudentsTab(host);
      const inp = host.querySelector('#ts-student-search');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    });
    host.querySelector('#ts-mahad-filter')?.addEventListener('change', (e) => {
      this.mahadFilter = e.target.value;
      this.renderStudentsTab(host);
    });
    host.querySelector('#ts-reg-filter')?.addEventListener('change', (e) => {
      this.regFilter = e.target.value;
      this.loginFilter = 'all';
      this.updateKpiStrip();
      this.renderStudentsTab(host);
    });
    host.querySelector('#ts-sort-select')?.addEventListener('change', (e) => {
      this.sortBy = e.target.value;
      this.renderStudentsTab(host);
    });
    host.querySelector('#ts-mobile-filter-btn')?.addEventListener('click', () => {
      this.openMobileFilterSheet(host);
    });
    host.querySelector('#ts-clear-login-filter')?.addEventListener('click', () => {
      this.loginFilter = 'all';
      this.updateKpiStrip();
      this.renderStudentsTab(host);
    });
    host.querySelector('#ts-clear-all-filters')?.addEventListener('click', () => {
      this.mahadFilter = 'all';
      this.regFilter = 'all';
      this.loginFilter = 'all';
      this.sortBy = 'last_login_desc';
      this.updateKpiStrip();
      this.renderStudentsTab(host);
    });

    // Multi-select checkboxes (desktop header + mobile bar)
    host.querySelectorAll('.ts-select-all-visible').forEach(cb => {
      cb.addEventListener('change', (e) => {
        if (e.target.checked) {
          visibleIds.forEach(id => this.selectedStudentIds.add(id));
        } else {
          visibleIds.forEach(id => this.selectedStudentIds.delete(id));
        }
        this.renderStudentsTab(host);
      });
    });
    host.querySelectorAll('.ts-student-checkbox').forEach(cb => {
      cb.addEventListener('change', () => {
        const sid = cb.dataset.studentId;
        if (!sid) return;
        if (cb.checked) this.selectedStudentIds.add(sid);
        else this.selectedStudentIds.delete(sid);
        this.renderStudentsTab(host);
      });
    });

    // Bulk actions dropdown
    host.querySelector('#ts-bulk-menu-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      document.getElementById('ts-bulk-menu-dropdown')?.classList.toggle('hidden');
    });

    host.querySelector('#ts-bulk-clear-sel')?.addEventListener('click', () => {
      this.selectedStudentIds.clear();
      this.renderStudentsTab(host);
    });

    host.querySelector('#ts-bulk-reopen')?.addEventListener('click', () => {
      document.getElementById('ts-bulk-menu-dropdown')?.classList.add('hidden');
      const ids = Array.from(this.selectedStudentIds);
      this.openReopenDeadlineModal({
        title: 'إعادة فتح التعديل للمحددين',
        targetCount: ids.length,
        onConfirm: async ({ reopenExpiresAt }) => {
          const res = await AssignmentRegistrationService.reopenRegistrationForStudents(ids, {
            reopenExpiresAt,
            registrationsMap: this.registrationsMap
          });
          Utils.showToast(`تمت إعادة فتح التعديل لـ ${arPlural(res.reopenedCount, PLURAL_STUDENTS_GEN)} ✓`, 'success');
          this.selectedStudentIds.clear();
          this.syncFromLocalCache();
          this.renderShell();
        }
      });
    });

    host.querySelector('#ts-bulk-close-reopen')?.addEventListener('click', async () => {
      document.getElementById('ts-bulk-menu-dropdown')?.classList.add('hidden');
      const openIds = Array.from(this.selectedStudentIds).filter(sid => {
        const r = this.registrationsMap?.[sid];
        return r && AssignmentRegistrationService.isEffectivelyReopened(r) && AssignmentRegistrationService.canCloseReopen(r);
      });
      if (openIds.length === 0) {
        Utils.showToast('لا يوجد طلاب مفتوح لهم التعديل ضمن المحددين.', 'info');
        return;
      }
      const ok = await Utils.confirm(
        `سيتم إغلاق التعديل فوراً لـ ${arPlural(openIds.length, PLURAL_STUDENTS_GEN)} مع الإبقاء على اختياراتهم السابقة كما هي دون تغيير. هل تريد المتابعة؟`,
        'إغلاق التعديل للمحددين'
      );
      if (!ok) return;
      try {
        const res = await AssignmentRegistrationService.closeReopenForStudents(openIds, {
          registrationsMap: this.registrationsMap
        });
        Utils.showToast(`تم إغلاق التعديل وتثبيت الاختيارات لـ ${arPlural(res.closedCount, PLURAL_STUDENTS_GEN)} ✓`, 'success');
        this.selectedStudentIds.clear();
        this.syncFromLocalCache();
        this.renderShell();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر إغلاق التعديل للمحددين', 'error');
      }
    });

    host.querySelector('#ts-bulk-new-cycle')?.addEventListener('click', async () => {
      document.getElementById('ts-bulk-menu-dropdown')?.classList.add('hidden');
      const ids = Array.from(this.selectedStudentIds);
      const ok = await Utils.confirm(
        `سيتم أرشفة الدورة الحالية وفتح دورة تسجيل جديدة للطلبة المؤكدين من بين المحددين (${arPlural(ids.length, PLURAL_STUDENTS)}). هل تريد المتابعة؟`,
        'بدء دورة جديدة للمحددين'
      );
      if (!ok) return;
      try {
        const res = await AssignmentRegistrationService.startNewCycleForStudents(ids, this.registrationsMap);
        Utils.showToast(`تمت أرشفة وفتح دورة جديدة لـ ${arPlural(res.archivedCount, PLURAL_STUDENTS_GEN)} ✓`, 'success');
        ids.forEach(sid => { delete this.historyCache[sid]; });
        this.selectedStudentIds.clear();
        this.syncFromLocalCache();
        this.renderShell();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر تنفيذ الإجراء', 'error');
      }
    });

    host.querySelector('#ts-bulk-wipe')?.addEventListener('click', async () => {
      document.getElementById('ts-bulk-menu-dropdown')?.classList.add('hidden');
      const ids = Array.from(this.selectedStudentIds);
      const ok = await Utils.confirm(
        `سيتم محو التسجيل والأرشيف والإنجاز والمرفقات نهائياً لـ ${arPlural(ids.length, PLURAL_STUDENTS_GEN)} وإعادتهم من الصفر (الدورة 1). هل أنت متأكد؟`,
        'محو كامل للمحددين'
      );
      if (!ok) return;
      try {
        let count = 0;
        for (const sid of ids) {
          const st = this.students.find(s => s.id === sid);
          await AssignmentRegistrationService.resetStudentRegistrationFromScratch(sid, { studentName: st?.name || '' });
          delete this.historyCache[sid];
          count++;
        }
        Utils.showToast(`تم محو بيانات ${arPlural(count, PLURAL_STUDENTS_GEN)} وإعادتهم من الصفر ✓`, 'success');
        this.selectedStudentIds.clear();
        this.syncFromLocalCache();
        this.renderShell();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر محو بيانات المحددين', 'error');
      }
    });

    // Per-row action buttons
    host.querySelectorAll('.ts-btn-edit-reg').forEach(btn => {
      btn.addEventListener('click', () => {
        const st = this.students.find(s => s.id === btn.dataset.studentId);
        if (st) this.openEditRegistrationModal(st);
      });
    });

    host.querySelectorAll('.ts-btn-edit-progress').forEach(btn => {
      btn.addEventListener('click', () => {
        const st = this.students.find(s => s.id === btn.dataset.studentId);
        if (st) this.openEditProgressModal(st);
      });
    });

    host.querySelectorAll('.ts-student-menu-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wrap = btn.closest('.ts-student-menu-wrap');
        const menu = wrap?.querySelector('.ts-student-menu-dropdown');
        document.querySelectorAll('.ts-student-menu-dropdown').forEach(el => {
          if (el !== menu) el.classList.add('hidden');
        });
        if (menu) {
          const willOpen = menu.classList.contains('hidden');
          menu.classList.toggle('hidden', !willOpen);
          this._openMenuStudentId = willOpen ? btn.dataset.studentId : null;
        }
      });
    });

    host.querySelectorAll('.ts-student-cycle-action').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const sid = btn.dataset.studentId;
        const action = btn.dataset.action;
        const st = this.students.find(s => s.id === sid);
        if (!st) return;
        document.querySelectorAll('.ts-student-menu-dropdown').forEach(el => el.classList.add('hidden'));
        await this.handleSingleStudentCycleAction(st, action);
      });
    });
  },

  /**
   * Mobile Bottom Sheet for Filters & Sorting
   */
  openMobileFilterSheet(host) {
    document.getElementById('ts-filter-sheet-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'ts-filter-sheet-modal';
    modal.className = 'fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/50 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'خيارات التصفية والترتيب');

    modal.innerHTML = `
      <div class="w-full max-w-lg bg-white rounded-t-3xl border-t border-stone-200 shadow-2xl p-5 pb-safe space-y-4">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-black text-slate-900">تصفية وترتيب الطلبة</h3>
          <button type="button" id="ts-sheet-close" aria-label="إغلاق" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-lg cursor-pointer">&times;</button>
        </div>

        <div class="space-y-3">
          <div class="space-y-1">
            <label for="ts-sheet-mahad" class="block text-xs font-bold text-slate-600">المحضن</label>
            <select id="ts-sheet-mahad" class="w-full min-h-[44px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="all" ${this.mahadFilter === 'all' ? 'selected' : ''}>جميع المحاضن</option>
              ${this.mahaden.map(m => `
                <option value="${Utils.escapeHtml(m.id)}" ${this.mahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>
              `).join('')}
            </select>
          </div>

          <div class="space-y-1">
            <label for="ts-sheet-reg" class="block text-xs font-bold text-slate-600">حالة التسجيل</label>
            <select id="ts-sheet-reg" class="w-full min-h-[44px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="all" ${this.regFilter === 'all' ? 'selected' : ''}>كل حالات التسجيل</option>
              <option value="confirmed" ${this.regFilter === 'confirmed' ? 'selected' : ''}>تسجيل مؤكد</option>
              <option value="pending" ${this.regFilter === 'pending' ? 'selected' : ''}>بانتظار التسجيل / التعديل</option>
              <option value="reopened" ${this.regFilter === 'reopened' ? 'selected' : ''}>مفتوح للتعديل</option>
              <option value="unregistered" ${this.regFilter === 'unregistered' ? 'selected' : ''}>لم يسجّل</option>
            </select>
          </div>

          <div class="space-y-1">
            <label for="ts-sheet-sort" class="block text-xs font-bold text-slate-600">الترتيب</label>
            <select id="ts-sheet-sort" class="w-full min-h-[44px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="last_login_desc" ${this.sortBy === 'last_login_desc' ? 'selected' : ''}>الأحدث دخولاً</option>
              <option value="last_login_asc" ${this.sortBy === 'last_login_asc' ? 'selected' : ''}>الأقدم دخولاً</option>
              <option value="never_logged" ${this.sortBy === 'never_logged' ? 'selected' : ''}>لم يدخلوا بعد</option>
              <option value="name_asc" ${this.sortBy === 'name_asc' ? 'selected' : ''}>الاسم أبجدياً</option>
            </select>
          </div>

          <label class="flex items-center gap-2.5 pt-1 text-xs font-bold text-slate-700 cursor-pointer min-h-[40px]">
            <input type="checkbox" id="ts-sheet-inactive7d" class="w-4 h-4 rounded accent-blue-900 cursor-pointer" ${this.loginFilter === 'inactive_7d' ? 'checked' : ''} />
            <span>إظهار من لم يدخلوا منذ 7 أيام فقط</span>
          </label>
        </div>

        <div class="flex items-center gap-2 pt-2">
          <button type="button" id="ts-sheet-reset" class="min-h-[44px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs font-bold cursor-pointer whitespace-nowrap">
            إعادة ضبط
          </button>
          <button type="button" id="ts-sheet-apply" class="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-blue-950 hover:bg-blue-900 text-white text-sm font-bold cursor-pointer">
            تطبيق التصفية
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('#ts-sheet-close')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    modal.querySelector('#ts-sheet-reset')?.addEventListener('click', () => {
      this.mahadFilter = 'all';
      this.regFilter = 'all';
      this.loginFilter = 'all';
      this.sortBy = 'last_login_desc';
      close();
      this.updateKpiStrip();
      this.renderStudentsTab(host);
    });

    modal.querySelector('#ts-sheet-apply')?.addEventListener('click', () => {
      this.mahadFilter = modal.querySelector('#ts-sheet-mahad')?.value || 'all';
      this.regFilter = modal.querySelector('#ts-sheet-reg')?.value || 'all';
      this.sortBy = modal.querySelector('#ts-sheet-sort')?.value || 'last_login_desc';
      this.loginFilter = modal.querySelector('#ts-sheet-inactive7d')?.checked ? 'inactive_7d' : 'all';
      close();
      this.updateKpiStrip();
      this.renderStudentsTab(host);
    });
  },

  _renderStudentActionsHtml(st, { openUpward = false } = {}) {
    const posCls = openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5';
    const reg = this.registrationsMap?.[st.id] || null;
    const isOpenForEdit = Boolean(
      reg &&
      AssignmentRegistrationService.isEffectivelyReopened(reg) &&
      AssignmentRegistrationService.canCloseReopen(reg)
    );
    return `
      <div class="inline-flex items-center gap-1.5 flex-nowrap">
        <button
          type="button"
          class="ts-btn-edit-reg min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-stone-100 hover:bg-stone-200/80 text-slate-700 border border-stone-200/90 transition-colors cursor-pointer whitespace-nowrap"
          data-student-id="${Utils.escapeHtml(st.id)}"
        >
          تعديل التكاليف
        </button>
        <button
          type="button"
          class="ts-btn-edit-progress min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-stone-100 hover:bg-stone-200/80 text-slate-700 border border-stone-200/90 transition-colors cursor-pointer whitespace-nowrap"
          data-student-id="${Utils.escapeHtml(st.id)}"
        >
          تعديل الإنجاز
        </button>
        <div class="relative ts-student-menu-wrap">
          <button
            type="button"
            class="ts-student-menu-btn w-8 h-8 rounded-lg bg-white hover:bg-stone-100 text-slate-500 hover:text-slate-900 border border-stone-200/90 transition-colors cursor-pointer inline-flex items-center justify-center shrink-0"
            data-student-id="${Utils.escapeHtml(st.id)}"
            aria-label="خيارات الدورة والأرشيف"
            title="خيارات الدورة والأرشيف"
          >
            <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 6a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 5.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3zm0 5.5a1.5 1.5 0 110-3 1.5 1.5 0 010 3z"/>
            </svg>
          </button>
          <div
            class="ts-student-menu-dropdown hidden absolute left-0 ${posCls} w-60 rounded-xl bg-white border border-stone-200 shadow-xl py-1.5 z-50 text-right"
            data-student-id="${Utils.escapeHtml(st.id)}"
          >
            ${isOpenForEdit ? `
              <button
                type="button"
                class="ts-student-cycle-action w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50/70 text-right cursor-pointer"
                data-student-id="${Utils.escapeHtml(st.id)}"
                data-action="close_reopen"
              >
                إغلاق التعديل الآن (تثبيت الاختيارات)
              </button>
            ` : ''}
            <button
              type="button"
              class="ts-student-cycle-action w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-stone-50 text-right cursor-pointer"
              data-student-id="${Utils.escapeHtml(st.id)}"
              data-action="reopen"
            >
              ${isOpenForEdit ? 'تعديل مهلة إعادة الفتح' : 'إعادة فتح تعديل الدورة الحالية'}
            </button>
            <button
              type="button"
              class="ts-student-cycle-action w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-blue-950 hover:bg-blue-50/70 text-right cursor-pointer"
              data-student-id="${Utils.escapeHtml(st.id)}"
              data-action="new_cycle"
            >
              أرشفة وبدء دورة جديدة للطالب
            </button>
            <button
              type="button"
              class="ts-student-cycle-action w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-50/70 text-right cursor-pointer"
              data-student-id="${Utils.escapeHtml(st.id)}"
              data-action="clear_archive"
            >
              حذف أرشيف الدورات السابقة فقط
            </button>
            <div class="my-1 border-t border-stone-100"></div>
            <button
              type="button"
              class="ts-student-cycle-action w-full min-h-[38px] px-3.5 py-2 text-xs font-bold text-rose-800 hover:bg-rose-50 text-right cursor-pointer"
              data-student-id="${Utils.escapeHtml(st.id)}"
              data-action="wipe_scratch"
            >
              محو كامل والبدء من الصفر
            </button>
          </div>
        </div>
      </div>
    `;
  },

  /**
   * Desktop Table Row: الطالب | المحضن | التكاليف | النقاط | آخر دخول | الحالة | الإجراءات
   */
  renderStudentTableRowHtml(st, idx, total) {
    const d = this.computeStudentRowData(st);
    const openUpward = total > 3 && idx >= total - 2;
    const neverLoginCls = d.isNeverLoginOverdue
      ? 'bg-amber-50 text-amber-800 border-amber-200/90'
      : 'bg-stone-100 text-stone-600 border-stone-200/90';

    return `
      <tr class="hover:bg-stone-50/80 transition-colors ${d.isSelected ? 'bg-blue-50/35' : ''}">
        <td class="py-2.5 pr-4 pl-2 align-middle">
          <input
            type="checkbox"
            class="ts-student-checkbox w-4 h-4 rounded accent-blue-900 cursor-pointer align-middle"
            data-student-id="${Utils.escapeHtml(st.id)}"
            ${d.isSelected ? 'checked' : ''}
            aria-label="تحديد ${Utils.escapeHtml(st.name || '')}"
          />
        </td>
        <td class="py-2.5 px-3 align-middle">
          <div class="font-bold text-slate-900 whitespace-nowrap">${Utils.escapeHtml(st.name || 'طالب')}</div>
        </td>
        <td class="py-2.5 px-3 align-middle text-stone-600 whitespace-nowrap">
          ${Utils.escapeHtml(st.mahadName || 'غير محدد')}
        </td>
        <td class="py-2.5 px-3 align-middle tabular-nums text-slate-700 whitespace-nowrap">
          <span>${Utils.escapeHtml(arPlural(d.enrolledCount, PLURAL_ASSIGNMENTS))}</span>
          ${d.prevCount > 0 ? `<span class="text-[11px] text-stone-400 mr-1">(أرشيف ${d.prevCount})</span>` : ''}
        </td>
        <td class="py-2.5 px-3 align-middle font-mono tabular-nums whitespace-nowrap ${d.earnedPts > 0 ? 'text-slate-900 font-bold' : 'text-stone-500'}">
          ${d.earnedPts} / ${d.maxPts} نقطة
        </td>
        <td class="py-2.5 px-3 align-middle whitespace-nowrap" ${d.hasLogin ? `title="${Utils.escapeHtml(d.lastLoginAbs)}"` : ''}>
          ${d.hasLogin ? `
            <div class="font-bold text-slate-800 leading-snug">${Utils.escapeHtml(d.lastLoginRel)}</div>
            <div class="text-[11px] text-stone-400 tabular-nums leading-tight mt-0.5">${Utils.escapeHtml(d.lastLoginAbs)}</div>
          ` : `
            <span class="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold ${neverLoginCls}">
              لم يُسجَّل دخول بعد
            </span>
          `}
        </td>
        <td class="py-2.5 px-3 align-middle whitespace-nowrap">
          <div class="font-bold ${d.statusClass}">${Utils.escapeHtml(d.statusText)}</div>
          ${d.reopenDeadlineHint ? `<div class="text-[10px] font-semibold text-amber-700 mt-0.5">${Utils.escapeHtml(d.reopenDeadlineHint)}</div>` : ''}
        </td>
        <td class="py-2.5 pl-4 pr-3 align-middle text-left whitespace-nowrap">
          ${this._renderStudentActionsHtml(st, { openUpward })}
        </td>
      </tr>
    `;
  },

  /**
   * Mobile Card Row
   */
  renderStudentMobileCardHtml(st, idx, total) {
    const d = this.computeStudentRowData(st);
    const openUpward = total > 2 && idx >= total - 1;
    const neverLoginCls = d.isNeverLoginOverdue
      ? 'bg-amber-50 text-amber-800 border-amber-200/90'
      : 'bg-stone-100 text-stone-600 border-stone-200/90';

    return `
      <div class="p-3.5 space-y-2.5 hover:bg-stone-50/70 transition-colors ${d.isSelected ? 'bg-blue-50/35' : ''}">
        <div class="flex items-start gap-2.5 min-w-0">
          <input
            type="checkbox"
            class="ts-student-checkbox mt-0.5 w-4 h-4 rounded accent-blue-900 cursor-pointer shrink-0"
            data-student-id="${Utils.escapeHtml(st.id)}"
            ${d.isSelected ? 'checked' : ''}
            aria-label="تحديد ${Utils.escapeHtml(st.name || '')}"
          />
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-extrabold text-slate-900 truncate">${Utils.escapeHtml(st.name || 'طالب')}</span>
              <span class="text-[11px] font-bold shrink-0 whitespace-nowrap ${d.statusClass}">${Utils.escapeHtml(d.statusText)}</span>
            </div>

            <div class="text-xs text-stone-500 flex items-center gap-1.5 flex-wrap">
              <span>${Utils.escapeHtml(st.mahadName || 'غير محدد')}</span>
              <span aria-hidden="true">·</span>
              <span class="tabular-nums">${Utils.escapeHtml(arPlural(d.enrolledCount, PLURAL_ASSIGNMENTS))}</span>
              <span aria-hidden="true">·</span>
              <span class="font-mono tabular-nums ${d.earnedPts > 0 ? 'text-slate-800 font-semibold' : 'text-stone-500'}">${d.earnedPts} / ${d.maxPts} نقطة</span>
            </div>

            <div class="text-xs flex items-center gap-1.5 flex-wrap pt-0.5">
              ${d.hasLogin ? `
                <span class="text-stone-500">آخر دخول: <strong class="font-bold text-slate-700">${Utils.escapeHtml(d.lastLoginRel)}</strong></span>
                <span class="text-stone-300" aria-hidden="true">·</span>
                <span class="text-[11px] text-stone-400 tabular-nums">${Utils.escapeHtml(d.lastLoginAbs)}</span>
              ` : `
                <span class="inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold ${neverLoginCls}">
                  لم يُسجَّل دخول بعد
                </span>
              `}
              ${d.reopenDeadlineHint ? `
                <span class="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md">${Utils.escapeHtml(d.reopenDeadlineHint)}</span>
              ` : ''}
            </div>
          </div>
        </div>

        <div class="flex items-center justify-end pr-6">
          ${this._renderStudentActionsHtml(st, { openUpward })}
        </div>
      </div>
    `;
  },

  async handleSingleStudentCycleAction(student, action) {
    const reg = this.registrationsMap?.[student.id] || null;
    try {
      if (action === 'reopen') {
        this.openReopenDeadlineModal({
          title: `إعادة فتح التعديل للطالب`,
          subtitle: student.name || '',
          targetCount: 1,
          onConfirm: async ({ reopenExpiresAt }) => {
            await AssignmentRegistrationService.reopenRegistration(student.id, {
              archiveAsNewCycle: false,
              reopenExpiresAt,
              existingSnapshot: reg
            });
            Utils.showToast(`تمت إعادة فتح التسجيل للطالب «${student.name}» ✓`, 'success');
            this.syncFromLocalCache();
            this.renderShell();
          }
        });
        return;
      } else if (action === 'close_reopen') {
        if (!AssignmentRegistrationService.canCloseReopen(reg)) {
          Utils.showToast('التعديل مغلق بالفعل لهذا الطالب.', 'info');
          return;
        }
        const ok = await Utils.confirm(
          `سيتم إغلاق التعديل فوراً للطالب «${student.name}» مع الإبقاء على اختياراته السابقة كما هي دون تغيير. هل تريد المتابعة؟`,
          'تأكيد إغلاق التعديل'
        );
        if (!ok) return;
        await AssignmentRegistrationService.closeReopenRegistration(student.id, { existingSnapshot: reg });
        Utils.showToast(`تم إغلاق التعديل وتثبيت الاختيارات للطالب «${student.name}» ✓`, 'success');
      } else if (action === 'new_cycle') {
        if (!AssignmentRegistrationService.isEffectivelyConfirmed(reg)) {
          Utils.showToast('الطالب ليس لديه دورة مؤكدة حالياً لأرشفتها.', 'warning');
          return;
        }
        const ok = await Utils.confirm(
          `سيتم أرشفة اختيارات الدورة الحالية للطالب «${student.name}» وإقفالها وفتح دورة تسجيل جديدة له. هل تريد المتابعة؟`,
          'أرشفة وبدء دورة جديدة'
        );
        if (!ok) return;
        await AssignmentRegistrationService.startNewCycleForStudent(student.id, reg);
        delete this.historyCache[student.id];
        Utils.showToast(`تمت أرشفة الدورة وفتح دورة جديدة للطالب «${student.name}» ✓`, 'success');
      } else if (action === 'clear_archive') {
        const ok = await Utils.confirm(
          `سيتم حذف سجل الدورات السابقة المؤرشفة للطالب «${student.name}» وتصفير قائمة التكاليف المقفلة سابقاً مع الإبقاء على الدورة الحالية. هل تريد المتابعة؟`,
          'حذف أرشيف الدورات السابقة'
        );
        if (!ok) return;
        const deleted = await AssignmentRegistrationService.clearStudentHistoryArchive(student.id, { studentName: student.name });
        delete this.historyCache[student.id];
        Utils.showToast(`تم حذف أرشيف الدورات السابقة (${arPlural(deleted, PLURAL_RECORDS)}) ✓`, 'success');
      } else if (action === 'wipe_scratch') {
        const ok = await Utils.confirm(
          `سيتم محو التسجيل الحالي، وأرشيف الدورات، وإنجاز المهام، والمرفقات نهائياً للطالب «${student.name}» ليبدأ من الصفر (الدورة 1). هل أنت متأكد؟`,
          'محو كامل والبدء من الصفر'
        );
        if (!ok) return;
        await AssignmentRegistrationService.resetStudentRegistrationFromScratch(student.id, { studentName: student.name });
        delete this.historyCache[student.id];
        Utils.showToast(`تم محو بيانات «${student.name}» وإعادته من الصفر ✓`, 'success');
      }
      this.syncFromLocalCache();
      this.renderShell();
    } catch (err) {
      Utils.showToast(err?.message || 'تعذّر تنفيذ الإجراء', 'error');
    }
  },

  /**
   * Direct Modal: Edit a Student's Registered Assignments
   * - 2-line header: «تعديل تكاليف الطالب» + full student name
   * - 3 category-colored (--cat-*) summary tiles
   * - Live rule violation alerts (missing mandatory, RL != 12h, memorization > 3)
   * - Search field + collapsible category folders
   * - Save button displaying unsaved changes count
   */
  openEditRegistrationModal(student) {
    document.getElementById('ts-edit-reg-modal')?.remove();
    const existingReg = this.registrationsMap?.[student.id] || null;
    const reqRL = AssignmentRegistrationService.getRequiredReadingListeningHours(this.config);
    const maxMem = AssignmentRegistrationService.MAX_MEMORIZATION_COUNT;
    const prevMemCount = Array.isArray(existingReg?.previousMemorizationIds)
      ? existingReg.previousMemorizationIds.length
      : 0;

    const groups = {
      'إجباري': [],
      'مقروء': [],
      'مسموع': [],
      'محفوظ': []
    };
    for (const asg of this.assignments) {
      const t = AssignmentService.getAssignmentType(asg) || 'مقروء';
      if (groups[t]) groups[t].push(asg);
      else groups['مقروء'].push(asg);
    }

    const publishedMandatory = groups['إجباري'].filter(a => a.published !== false);

    const initialIds = Array.isArray(existingReg?.allAssignmentIds) && existingReg.allAssignmentIds.length > 0
      ? existingReg.allAssignmentIds
      : (Array.isArray(student.enrolledAssignmentIds) ? student.enrolledAssignmentIds : []);

    const initialSelectedSet = new Set(initialIds);
    const selectedSet = new Set(initialIds);

    // If student has no registration yet, pre-check mandatory assignments by default for convenience
    if (selectedSet.size === 0) {
      publishedMandatory.forEach(a => selectedSet.add(a.id));
    }

    let searchQuery = '';
    const openFolders = new Set(); // Collapsed by default for compact mobile UX

    const FOLDER_META = [
      {
        key: 'إجباري',
        title: 'المسار الإلزامي',
        dotCls: 'bg-[var(--cat-mandatory)]',
        badgeCls: 'bg-[var(--cat-mandatory-bg)] text-[var(--cat-mandatory)] border-[var(--cat-mandatory-border)]',
        checkedCls: 'border-[var(--cat-mandatory)] bg-[var(--cat-mandatory-selected)]'
      },
      {
        key: 'مقروء',
        title: 'التكاليف المقروءة',
        dotCls: 'bg-[var(--cat-read)]',
        badgeCls: 'bg-[var(--cat-read-bg)] text-[var(--cat-read)] border-[var(--cat-read-border)]',
        checkedCls: 'border-[var(--cat-read)] bg-[var(--cat-read-selected)]'
      },
      {
        key: 'مسموع',
        title: 'التكاليف المسموعة',
        dotCls: 'bg-[var(--cat-listen)]',
        badgeCls: 'bg-[var(--cat-listen-bg)] text-[var(--cat-listen)] border-[var(--cat-listen-border)]',
        checkedCls: 'border-[var(--cat-listen)] bg-[var(--cat-listen-selected)]'
      },
      {
        key: 'محفوظ',
        title: 'المحفوظ (المتون)',
        dotCls: 'bg-[var(--cat-memorize)]',
        badgeCls: 'bg-[var(--cat-memorize-bg)] text-[var(--cat-memorize)] border-[var(--cat-memorize-border)]',
        checkedCls: 'border-[var(--cat-memorize)] bg-[var(--cat-memorize-selected)]'
      }
    ];

    const modal = document.createElement('div');
    modal.id = 'ts-edit-reg-modal';
    modal.className = 'fixed inset-0 z-[80] flex items-center justify-center p-2.5 sm:p-5 bg-slate-950/60 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const computeTotals = () => {
      let mHrs = 0, rlHrs = 0, memHrs = 0;
      let mCnt = 0, rlCnt = 0, memCnt = 0;
      for (const asg of this.assignments) {
        if (!selectedSet.has(asg.id)) continue;
        const hrs = AssignmentService.getAssignmentHours(asg) || 0;
        const t = AssignmentService.getAssignmentType(asg);
        if (t === 'إجباري') { mHrs += hrs; mCnt++; }
        else if (t === 'محفوظ') { memHrs += hrs; memCnt++; }
        else { rlHrs += hrs; rlCnt++; }
      }
      return {
        mHrs: AssignmentService.roundHours(mHrs),
        rlHrs: AssignmentService.roundHours(rlHrs),
        memHrs: AssignmentService.roundHours(memHrs),
        mCnt, rlCnt, memCnt
      };
    };

    const computeChangedCount = () => {
      let diff = 0;
      for (const id of selectedSet) if (!initialSelectedSet.has(id)) diff++;
      for (const id of initialSelectedSet) if (!selectedSet.has(id)) diff++;
      return diff;
    };

    const computeViolations = (t) => {
      const alerts = [];
      const missingMand = publishedMandatory.filter(a => !selectedSet.has(a.id)).length;
      if (missingMand > 0) {
        alerts.push(`ينقص ${arPlural(missingMand, PLURAL_ASSIGNMENTS)} من المسار الإلزامي.`);
      }
      const rlDiff = AssignmentService.roundHours(t.rlHrs - reqRL);
      if (rlDiff > 0.005) {
        alerts.push(`تجاوز نصاب المقروء والمسموع: المختار ${arPlural(t.rlHrs, PLURAL_HOURS)} (الحد المطلوب ${arPlural(reqRL, PLURAL_HOURS)}).`);
      } else if (rlDiff < -0.005) {
        alerts.push(`لم يكتمل نصاب المقروء والمسموع: المختار ${arPlural(t.rlHrs, PLURAL_HOURS)} من أصل ${arPlural(reqRL, PLURAL_HOURS)}.`);
      }
      const totalMemAllCycles = prevMemCount + t.memCnt;
      if (totalMemAllCycles > maxMem) {
        alerts.push(`تجاوز الحد الأقصى للمحفوظ (${arPlural(totalMemAllCycles, PLURAL_MEM)}، الحد الأقصى ${arPlural(maxMem, PLURAL_MEM)} على مدى مرحلة التأهيل).`);
      }
      return alerts;
    };

    const updateSummaryAndFooter = () => {
      const t = computeTotals();
      const totalMand = publishedMandatory.length;
      const mandComplete = totalMand > 0 && publishedMandatory.every(a => selectedSet.has(a.id));
      const rlExact = Math.abs(t.rlHrs - reqRL) < 0.01;
      const rlOver = t.rlHrs - reqRL > 0.01;
      const memOver = (prevMemCount + t.memCnt) > maxMem;

      const summaryEl = modal.querySelector('#ts-edit-reg-summary');
      if (summaryEl) {
        summaryEl.innerHTML = `
          <div class="grid grid-cols-3 gap-1.5 sm:gap-2 w-full">
            <div class="rounded-xl border px-1.5 sm:px-2 py-1.5 text-center bg-[var(--cat-mandatory-bg)] border-[var(--cat-mandatory-border)] text-[var(--cat-mandatory)]">
              <div class="text-[10px] font-bold opacity-85">إجباري</div>
              <div class="text-[11px] sm:text-xs font-black tabular-nums mt-0.5">
                ${t.mCnt} من ${totalMand}${mandComplete ? ' ✓' : ''}
              </div>
            </div>
            <div class="rounded-xl border px-1.5 sm:px-2 py-1.5 text-center ${
              rlOver
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : 'bg-[var(--cat-read-bg)] border-[var(--cat-read-border)] text-[var(--cat-read)]'
            }">
              <div class="text-[10px] font-bold opacity-85">مقروء+مسموع</div>
              <div class="text-[11px] sm:text-xs font-black tabular-nums mt-0.5">
                <bdi dir="ltr" class="font-mono">${t.rlHrs}/${reqRL}</bdi> س${rlExact ? ' ✓' : ''}
              </div>
            </div>
            <div class="rounded-xl border px-1.5 sm:px-2 py-1.5 text-center ${
              memOver
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : 'bg-[var(--cat-memorize-bg)] border-[var(--cat-memorize-border)] text-[var(--cat-memorize)]'
            }">
              <div class="text-[10px] font-bold opacity-85">محفوظ</div>
              <div class="text-[11px] sm:text-xs font-black tabular-nums mt-0.5">
                ${prevMemCount + t.memCnt} من ${maxMem} متون${memOver ? ' !' : ''}
              </div>
            </div>
          </div>
        `;
      }

      const alertsEl = modal.querySelector('#ts-edit-reg-alerts');
      const violations = computeViolations(t);
      if (alertsEl) {
        if (violations.length > 0) {
          alertsEl.classList.remove('hidden');
          alertsEl.innerHTML = `
            <div class="rounded-xl border border-amber-300/90 bg-amber-50/90 px-3 py-2 text-[11px] sm:text-xs text-amber-950 space-y-1">
              <div class="font-extrabold flex items-center gap-1.5">
                <span aria-hidden="true">⚠</span>
                <span>تنبيه مخالفة قواعد النصاب (يمكنك الحفظ إدارياً عند الحاجة):</span>
              </div>
              <ul class="list-disc pr-4 space-y-0.5 font-medium">
                ${violations.map(msg => `<li>${Utils.escapeHtml(msg)}</li>`).join('')}
              </ul>
            </div>
          `;
        } else {
          alertsEl.classList.add('hidden');
          alertsEl.innerHTML = '';
        }
      }

      const changedCount = computeChangedCount();
      const saveBtn = modal.querySelector('#ts-edit-reg-save');
      if (saveBtn && !saveBtn.dataset.saving) {
        saveBtn.disabled = changedCount === 0;
        saveBtn.textContent = changedCount > 0
          ? `حفظ التكاليف (${changedCount})`
          : 'حفظ التكاليف';
      }
      const diffHint = modal.querySelector('#ts-edit-reg-diff-hint');
      if (diffHint) {
        diffHint.textContent = changedCount > 0
          ? `${arPlural(changedCount, PLURAL_CHANGES)} غير محفوظة`
          : 'لا توجد تغييرات بعد';
        diffHint.className = changedCount > 0
          ? 'text-[11px] font-bold text-amber-800'
          : 'text-[11px] font-medium text-stone-400';
      }
    };

    const renderFolders = () => {
      const listHost = modal.querySelector('#ts-edit-reg-folders');
      if (!listHost) return;
      const q = searchQuery.trim().toLowerCase();

      let totalMatches = 0;
      const foldersHtml = FOLDER_META.map(meta => {
        const allItems = groups[meta.key] || [];
        if (allItems.length === 0) return '';
        const filtered = q
          ? allItems.filter(a => `${a.title || ''} ${a.category || ''} ${meta.title}`.toLowerCase().includes(q))
          : allItems;
        if (q && filtered.length === 0) return '';
        totalMatches += filtered.length;

        const selectedInGroup = allItems.filter(a => selectedSet.has(a.id));
        const selectedHrs = AssignmentService.roundHours(
          selectedInGroup.reduce((sum, a) => sum + (AssignmentService.getAssignmentHours(a) || 0), 0)
        );
        const isOpen = q ? true : openFolders.has(meta.key);
        const countBadgeCls = selectedInGroup.length > 0
          ? meta.badgeCls
          : 'bg-stone-100 text-stone-500 border-stone-200';

        return `
          <div class="rounded-2xl border border-stone-200/90 bg-white overflow-hidden">
            <button
              type="button"
              class="ts-edit-folder-toggle w-full px-3.5 py-3 bg-stone-50/75 hover:bg-stone-100/70 flex items-center justify-between gap-2 text-right cursor-pointer transition-colors"
              data-folder-key="${Utils.escapeHtml(meta.key)}"
              aria-expanded="${isOpen ? 'true' : 'false'}"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2.5 h-2.5 rounded-full shrink-0 ${meta.dotCls}" aria-hidden="true"></span>
                <span class="text-xs sm:text-sm font-black text-slate-900 truncate">${meta.title}</span>
                <span class="text-[11px] font-bold px-2 py-0.5 rounded-md border tabular-nums shrink-0 ${countBadgeCls}">
                  ${selectedInGroup.length} مختار
                </span>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                ${selectedHrs > 0 ? `<span class="text-[11px] font-semibold text-stone-500 tabular-nums">${Utils.escapeHtml(arPlural(selectedHrs, PLURAL_HOURS))}</span>` : ''}
                <svg class="w-4 h-4 text-stone-500 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
                </svg>
              </div>
            </button>

            ${isOpen ? `
              <div class="p-2.5 sm:p-3 border-t border-stone-100 grid grid-cols-1 sm:grid-cols-2 gap-2">
                ${filtered.map(asg => {
                  const checked = selectedSet.has(asg.id);
                  const hrs = AssignmentService.getAssignmentHours(asg);
                  return `
                    <label class="flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors cursor-pointer ${checked ? meta.checkedCls : 'border-stone-200 bg-white hover:bg-stone-50'}">
                      <input type="checkbox" class="ts-reg-asg-cb mt-0.5 w-4 h-4 accent-blue-900 cursor-pointer shrink-0" value="${Utils.escapeHtml(asg.id)}" ${checked ? 'checked' : ''} />
                      <div class="min-w-0 flex-1">
                        <div class="text-xs font-bold text-slate-900 leading-snug">${Utils.escapeHtml(asg.title || '')}</div>
                        <div class="text-[11px] text-stone-500 mt-0.5 tabular-nums">
                          ${hrs !== null ? Utils.escapeHtml(arPlural(hrs, PLURAL_HOURS)) : 'بدون وزن'}${asg.published === false ? ' · مسودة' : ''}
                        </div>
                      </div>
                    </label>
                  `;
                }).join('')}
              </div>
            ` : ''}
          </div>
        `;
      }).join('');

      listHost.innerHTML = totalMatches === 0
        ? `<div class="py-10 text-center text-xs font-bold text-stone-500">لا توجد تكاليف مطابقة لعبارة البحث.</div>`
        : foldersHtml;

      listHost.querySelectorAll('.ts-edit-folder-toggle').forEach(btn => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.folderKey;
          if (!key) return;
          if (openFolders.has(key)) openFolders.delete(key);
          else openFolders.add(key);
          renderFolders();
        });
      });

      listHost.querySelectorAll('.ts-reg-asg-cb').forEach(cb => {
        cb.addEventListener('change', () => {
          const id = cb.value;
          if (cb.checked) selectedSet.add(id);
          else selectedSet.delete(id);
          updateSummaryAndFooter();
          renderFolders();
        });
      });
    };

    modal.innerHTML = `
      <div class="w-full max-w-2xl max-h-[92vh] bg-white rounded-3xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden">
        <!-- 2-line Header: Static title + Full student name on line 2 -->
        <div class="px-4 sm:px-5 py-3.5 border-b border-stone-200 flex items-start justify-between gap-3 shrink-0">
          <div class="min-w-0 space-y-0.5">
            <h3 class="text-sm sm:text-base font-black text-slate-900">تعديل تكاليف الطالب</h3>
            <div class="text-xs sm:text-sm font-bold text-blue-950 leading-snug break-words">${Utils.escapeHtml(student.name || 'طالب')}</div>
            <div class="text-[11px] text-stone-500">${Utils.escapeHtml(student.mahadName || '—')}</div>
          </div>
          <button type="button" id="ts-edit-reg-close" aria-label="إغلاق" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-lg cursor-pointer shrink-0">&times;</button>
        </div>

        <!-- 3-Box Category Summary Bar (--cat-*) + Search + Alerts -->
        <div class="px-4 sm:px-5 py-3 bg-stone-50/75 border-b border-stone-200 space-y-2.5 shrink-0">
          <div id="ts-edit-reg-summary"></div>
          <div id="ts-edit-reg-alerts" class="hidden"></div>
          <div class="relative">
            <input
              type="search"
              id="ts-edit-reg-search"
              placeholder="ابحث عن تكليف بالاسم أو القسم..."
              class="w-full min-h-[38px] pr-9 pl-3 py-1.5 text-xs sm:text-sm rounded-xl bg-white border border-stone-200 focus:border-blue-900 focus:outline-hidden text-slate-900"
            />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/></svg>
            </span>
          </div>
        </div>

        <!-- Collapsible Category Folders -->
        <div id="ts-edit-reg-folders" class="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2.5 bg-stone-50/30"></div>

        <!-- Footer with Unsaved Changes Count -->
        <div class="px-4 sm:px-5 py-3 border-t border-stone-200 bg-white flex items-center justify-between gap-2.5 shrink-0">
          <div class="flex items-center gap-2 min-w-0">
            <button type="button" id="ts-edit-reg-cancel" class="min-h-[40px] px-3.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs sm:text-sm font-bold text-slate-700 cursor-pointer whitespace-nowrap">
              إلغاء
            </button>
            <span id="ts-edit-reg-diff-hint" class="text-[11px] font-medium text-stone-400 truncate"></span>
          </div>
          <button type="button" id="ts-edit-reg-save" disabled class="min-h-[40px] px-4 sm:px-5 py-2 rounded-xl bg-blue-950 hover:bg-blue-900 disabled:bg-stone-200 disabled:text-stone-400 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold cursor-pointer shadow-xs whitespace-nowrap transition-colors">
            حفظ التكاليف
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    updateSummaryAndFooter();
    renderFolders();

    modal.querySelector('#ts-edit-reg-search')?.addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      renderFolders();
    });

    const close = () => modal.remove();
    modal.querySelector('#ts-edit-reg-close')?.addEventListener('click', close);
    modal.querySelector('#ts-edit-reg-cancel')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    modal.querySelector('#ts-edit-reg-save')?.addEventListener('click', async (e) => {
      if (computeChangedCount() === 0) return;
      const btn = e.currentTarget;
      const mandatoryIds = [];
      const readingListeningIds = [];
      const memorizationIds = [];

      for (const asg of this.assignments) {
        if (!selectedSet.has(asg.id)) continue;
        const t = AssignmentService.getAssignmentType(asg);
        if (t === 'إجباري') mandatoryIds.push(asg.id);
        else if (t === 'محفوظ') memorizationIds.push(asg.id);
        else readingListeningIds.push(asg.id);
      }

      btn.dataset.saving = '1';
      btn.disabled = true;
      btn.textContent = 'جارٍ الحفظ...';
      try {
        await AssignmentRegistrationService.techSupportUpdateStudentRegistration({
          student,
          allAssignments: this.assignments,
          mandatoryIds,
          readingListeningIds,
          memorizationIds,
          existingRegistration: existingReg
        });
        Utils.showToast(`تم حفظ وتحديث تكاليف «${student.name}» بنجاح ✓`, 'success');
        delete this.historyCache[student.id];
        close();
        this.syncFromLocalCache();
        this.renderShell();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر حفظ تعديلات التكاليف', 'error');
        delete btn.dataset.saving;
        btn.disabled = false;
        updateSummaryAndFooter();
      }
    });
  },

  /**
   * Direct Modal: Toggle Student Task Completion Status («تسجيل الإنجاز أو غير الإنجاز»)
   */
  openEditProgressModal(student) {
    document.getElementById('ts-edit-prog-modal')?.remove();
    const reg = this.registrationsMap?.[student.id] || null;
    const enrolledIds = new Set(
      Array.isArray(reg?.allAssignmentIds) && reg.allAssignmentIds.length > 0
        ? reg.allAssignmentIds
        : (Array.isArray(student.enrolledAssignmentIds) ? student.enrolledAssignmentIds : [])
    );

    let showAllCatalog = enrolledIds.size === 0;
    const studentProg = { ...(this.progressMap?.[student.id] || {}) };
    let undoState = null; // { asgId, prevIds, timer }

    const getTypeColorCls = (type) => {
      if (type === 'إجباري') return 'text-[var(--cat-mandatory)] font-extrabold';
      if (type === 'مقروء') return 'text-[var(--cat-read)] font-extrabold';
      if (type === 'مسموع') return 'text-[var(--cat-listen)] font-extrabold';
      if (type === 'محفوظ') return 'text-[var(--cat-memorize)] font-extrabold';
      return 'text-slate-700 font-bold';
    };

    const modal = document.createElement('div');
    modal.id = 'ts-edit-prog-modal';
    modal.className = 'fixed inset-0 z-[80] flex items-center justify-center p-2.5 sm:p-5 bg-slate-950/60 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const hideUndoBar = () => {
      if (undoState?.timer) clearTimeout(undoState.timer);
      undoState = null;
      const bar = modal.querySelector('#ts-prog-undo-bar');
      if (bar) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
      }
    };

    const showUndoBar = ({ asgId, prevIds, message = 'تم' }) => {
      if (undoState?.timer) clearTimeout(undoState.timer);
      const bar = modal.querySelector('#ts-prog-undo-bar');
      if (!bar) return;

      bar.classList.remove('hidden');
      if (asgId && Array.isArray(prevIds)) {
        bar.innerHTML = `
          <div class="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-slate-900 text-white text-xs font-bold shadow-lg">
            <span>${Utils.escapeHtml(message)}</span>
            <span class="text-slate-500" aria-hidden="true">·</span>
            <button type="button" id="ts-prog-undo-btn" class="text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer">
              تراجع
            </button>
          </div>
        `;
        const timer = setTimeout(hideUndoBar, 5500);
        undoState = { asgId, prevIds, timer };
        bar.querySelector('#ts-prog-undo-btn')?.addEventListener('click', async () => {
          const snap = undoState;
          hideUndoBar();
          if (snap) {
            await saveSubtasks(snap.asgId, snap.prevIds, { isUndo: true });
          }
        });
      } else {
        bar.innerHTML = `
          <div class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-800 text-white text-xs font-bold shadow-lg">
            <span>${Utils.escapeHtml(message)}</span>
          </div>
        `;
        const timer = setTimeout(hideUndoBar, 2400);
        undoState = { asgId: null, prevIds: null, timer };
      }
    };

    const saveSubtasks = async (asgId, nextIds, { isUndo = false } = {}) => {
      const asg = this.assignments.find(a => a.id === asgId);
      const prevIds = Array.isArray(studentProg[asgId]) ? [...studentProg[asgId]] : [];
      try {
        await ProgressService.techSupportSetAssignmentSubtasks(student.id, asgId, nextIds, {
          studentName: student.name || '',
          assignmentTitle: asg?.title || asgId
        });
        studentProg[asgId] = nextIds;
        if (!this.progressMap[student.id]) this.progressMap[student.id] = {};
        this.progressMap[student.id][asgId] = nextIds;
        renderModalBody();
        this.renderActiveTabContent();
        if (isUndo) {
          showUndoBar({ message: 'تم التراجع ✓' });
        } else {
          showUndoBar({ asgId, prevIds, message: 'تم' });
        }
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر حفظ حالة الإنجاز', 'error');
        renderModalBody();
      }
    };

    const renderModalBody = () => {
      const targetAssignments = showAllCatalog
        ? this.assignments
        : this.assignments.filter(a => enrolledIds.has(a.id));

      const bodyEl = modal.querySelector('#ts-edit-prog-body');
      if (!bodyEl) return;

      if (targetAssignments.length === 0) {
        bodyEl.innerHTML = `
          <div class="py-10 text-center text-xs text-stone-500 font-semibold">
            لا توجد تكاليف مسجلة لهذا الطالب حالياً. يمكنك تفعيل خيار «إظهار جميع تكاليف الجدول» بالأعلى.
          </div>
        `;
        return;
      }

      bodyEl.innerHTML = targetAssignments.map(asg => {
        const subtasks = Array.isArray(asg.subtasks) ? asg.subtasks : [];
        const completed = Array.isArray(studentProg[asg.id]) ? studentProg[asg.id] : [];
        const completedSet = new Set(completed);
        const isAllDone = subtasks.length > 0 && subtasks.every(s => completedSet.has(s.id));
        const earnedPts = subtasks.filter(s => completedSet.has(s.id)).reduce((acc, s) => acc + (Number(s.points) || 0), 0);
        const totalPts = subtasks.reduce((acc, s) => acc + (Number(s.points) || 0), 0);
        const asgType = AssignmentService.getAssignmentType(asg) || '';
        const typeColorCls = getTypeColorCls(asgType);

        return `
          <div class="rounded-2xl border border-stone-200 bg-white overflow-hidden">
            <div class="px-3.5 sm:px-4 py-3 bg-stone-50/80 border-b border-stone-200/80 flex items-center justify-between gap-2 flex-wrap">
              <div class="min-w-0">
                <div class="text-xs sm:text-sm font-black text-slate-900">${Utils.escapeHtml(asg.title || '')}</div>
                <div class="text-[11px] text-stone-500 mt-0.5 tabular-nums flex items-center gap-1.5 flex-wrap">
                  ${asgType ? `<span class="${typeColorCls}">${Utils.escapeHtml(asgType)}</span><span class="text-stone-300" aria-hidden="true">·</span>` : ''}
                  <span>منجز <bdi dir="ltr" class="font-mono">${completed.length}/${subtasks.length}</bdi></span>
                  <span class="text-stone-300" aria-hidden="true">·</span>
                  <span><bdi dir="ltr" class="font-mono">${earnedPts}/${totalPts}</bdi> نقطة</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="ts-prog-mark-all min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed text-emerald-900 border border-emerald-200 cursor-pointer whitespace-nowrap"
                  data-asg-id="${Utils.escapeHtml(asg.id)}"
                  ${isAllDone || subtasks.length === 0 ? 'disabled' : ''}
                >
                  إنجاز الكل
                </button>
                <button
                  type="button"
                  class="ts-prog-clear-all min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold bg-stone-100 hover:bg-stone-200/80 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 border border-stone-200/90 cursor-pointer whitespace-nowrap transition-colors"
                  data-asg-id="${Utils.escapeHtml(asg.id)}"
                  ${completed.length === 0 ? 'disabled' : ''}
                >
                  إلغاء الإنجاز
                </button>
              </div>
            </div>

            <div class="p-3 space-y-1.5">
              ${subtasks.length === 0 ? `
                <div class="text-xs text-stone-400 px-2 py-1">لا توجد مهام فرعية لهذا التكليف</div>
              ` : subtasks.map(sub => {
                const done = completedSet.has(sub.id);
                return `
                  <label class="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border transition-colors cursor-pointer ${done ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950' : 'bg-white border-stone-200/80 text-slate-700 hover:bg-stone-50'}">
                    <span class="flex items-center gap-2.5 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        class="ts-prog-subtask-cb w-4 h-4 accent-emerald-700 cursor-pointer shrink-0"
                        data-asg-id="${Utils.escapeHtml(asg.id)}"
                        data-sub-id="${Utils.escapeHtml(sub.id)}"
                        ${done ? 'checked' : ''}
                      />
                      <span class="text-xs font-bold leading-snug">${Utils.escapeHtml(sub.title || '')}</span>
                    </span>
                    <span class="text-[11px] font-mono tabular-nums shrink-0 ${done ? 'text-emerald-800 font-bold' : 'text-stone-400'}">
                      ${sub.points || 0} نقطة
                    </span>
                  </label>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('');

      bodyEl.querySelectorAll('.ts-prog-subtask-cb').forEach(cb => {
        cb.addEventListener('change', async () => {
          const asgId = cb.dataset.asgId;
          const subId = cb.dataset.subId;
          const cur = new Set(Array.isArray(studentProg[asgId]) ? studentProg[asgId] : []);
          if (cb.checked) cur.add(subId);
          else cur.delete(subId);
          cb.disabled = true;
          await saveSubtasks(asgId, Array.from(cur));
        });
      });

      bodyEl.querySelectorAll('.ts-prog-mark-all').forEach(btn => {
        btn.addEventListener('click', async () => {
          const asgId = btn.dataset.asgId;
          const asg = this.assignments.find(a => a.id === asgId);
          const allSubIds = (asg?.subtasks || []).map(s => s.id).filter(Boolean);
          btn.disabled = true;
          await saveSubtasks(asgId, allSubIds);
        });
      });

      bodyEl.querySelectorAll('.ts-prog-clear-all').forEach(btn => {
        btn.addEventListener('click', async () => {
          const asgId = btn.dataset.asgId;
          btn.disabled = true;
          await saveSubtasks(asgId, []);
        });
      });
    };

    modal.innerHTML = `
      <div class="w-full max-w-3xl max-h-[92vh] bg-white rounded-3xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden relative">
        <!-- 2-line Header matching Edit Assignments Modal -->
        <div class="px-4 sm:px-5 py-3.5 border-b border-stone-200 flex items-start justify-between gap-3 shrink-0">
          <div class="min-w-0 space-y-0.5">
            <h3 class="text-sm sm:text-base font-black text-slate-900">تعديل حالة الإنجاز</h3>
            <div class="text-xs sm:text-sm font-bold text-blue-950 leading-snug break-words">${Utils.escapeHtml(student.name || 'طالب')}</div>
            <div class="text-[11px] text-stone-500">${Utils.escapeHtml(student.mahadName || '—')}</div>
          </div>
          <button type="button" id="ts-edit-prog-close" aria-label="إغلاق" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-lg cursor-pointer shrink-0">&times;</button>
        </div>

        <div class="px-4 sm:px-5 py-2.5 bg-stone-50 border-b border-stone-200 flex items-center justify-between gap-3 shrink-0">
          <label class="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input type="checkbox" id="ts-prog-show-all" class="w-4 h-4 accent-blue-900 cursor-pointer" ${showAllCatalog ? 'checked' : ''} />
            <span>إظهار جميع تكاليف الجدول (وليس المسجلة للطالب فقط)</span>
          </label>
        </div>

        <div id="ts-edit-prog-body" class="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3"></div>

        <!-- Compact Undo Snackbar («تم · تراجع») -->
        <div id="ts-prog-undo-bar" class="hidden pointer-events-auto absolute bottom-[68px] inset-x-0 flex justify-center px-4 z-10"></div>

        <!-- Footer with Auto-save Confirmation + Close -->
        <div class="px-4 sm:px-5 py-3 border-t border-stone-200 bg-stone-50/70 flex items-center justify-between gap-3 shrink-0">
          <span class="text-[11px] sm:text-xs font-semibold text-emerald-800">✓ تُحفظ التغييرات تلقائياً</span>
          <button type="button" id="ts-edit-prog-done" class="min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold cursor-pointer">
            إغلاق
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    renderModalBody();

    modal.querySelector('#ts-prog-show-all')?.addEventListener('change', (e) => {
      showAllCatalog = e.target.checked;
      renderModalBody();
    });

    const close = () => {
      if (undoState?.timer) clearTimeout(undoState.timer);
      modal.remove();
    };
    modal.querySelector('#ts-edit-prog-close')?.addEventListener('click', close);
    modal.querySelector('#ts-edit-prog-done')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  },

  /**
   * TAB 2: Student Registrations & Archived History Log
   */
  getRegActiveFilterCount() {
    let count = 0;
    if (this.mahadFilter !== 'all') count++;
    if (this.regFilter !== 'all') count++;
    return count;
  },

  renderRegistrationsTab(host) {
    const q = this.searchQuery.trim().toLowerCase();
    const rows = this.students
      .filter(st => {
        if (this.mahadFilter !== 'all' && st.mahadId !== this.mahadFilter) return false;
        const status = this.getStudentRegStatus(st);
        if (this.regFilter === 'pending') {
          if (status !== 'reopened' && status !== 'unregistered') return false;
        } else if (this.regFilter !== 'all' && status !== this.regFilter) {
          return false;
        }
        if (q) {
          const reg = this.registrationsMap?.[st.id];
          const titles = [
            ...(reg?.mandatoryItems || []),
            ...(reg?.readingListeningItems || []),
            ...(reg?.memorizationItems || [])
          ].map(it => it?.title || '').join(' ');
          const hay = `${st.name || ''} ${st.mahadName || ''} ${titles}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ra = this.registrationsMap?.[a.id]?.updatedAt || this.registrationsMap?.[a.id]?.registeredAt || '';
        const rb = this.registrationsMap?.[b.id]?.updatedAt || this.registrationsMap?.[b.id]?.registeredAt || '';
        if (rb !== ra) return rb.localeCompare(ra);
        return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
      });

    const activeFilterCount = this.getRegActiveFilterCount();

    const renderCompactCategoryBlock = (studentId, catKey, label, hoursOrMeta, items, accentClass, emptyLabel = '—') => {
      const expandKey = `${studentId}:${catKey}`;
      const isExpanded = this.expandedRegDetailsIds.has(expandKey);
      const maxVisible = 2;
      const visibleItems = isExpanded ? items : items.slice(0, maxVisible);
      const hiddenCount = Math.max(0, items.length - maxVisible);

      return `
        <div class="rounded-xl border border-stone-200/80 bg-stone-50/60 p-2.5 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-slate-800">
              <span class="w-2 h-2 rounded-full shrink-0 ${accentClass}"></span>
              <span>${label}</span>
            </span>
            <span class="text-[11px] font-bold text-stone-500 tabular-nums">${hoursOrMeta}</span>
          </div>
          ${items.length === 0 ? `
            <div class="text-[11px] text-stone-400">${emptyLabel}</div>
          ` : `
            <div class="flex flex-wrap items-center gap-1.5">
              ${visibleItems.map(it => `
                <span class="inline-flex items-center max-w-full px-2 py-0.5 rounded-md bg-white border border-stone-200/90 text-[11px] font-semibold text-slate-700 truncate" title="${Utils.escapeHtml(it.title || it.id || '')}">
                  ${Utils.escapeHtml(it.title || it.id || '')}
                </span>
              `).join('')}
              ${hiddenCount > 0 ? `
                <button
                  type="button"
                  class="ts-reg-expand-cat px-2 py-0.5 rounded-md bg-stone-200/80 hover:bg-stone-300/80 text-slate-800 text-[11px] font-extrabold tabular-nums cursor-pointer transition-colors"
                  data-expand-key="${Utils.escapeHtml(expandKey)}"
                >
                  ${isExpanded ? 'أقل' : `+${hiddenCount} أخرى`}
                </button>
              ` : ''}
            </div>
          `}
        </div>
      `;
    };

    host.innerHTML = `
      <div class="bg-white rounded-2xl border border-stone-200/90 p-3 sm:p-3.5 shadow-2xs space-y-2.5">
        <div class="flex items-center gap-2 md:grid md:grid-cols-12 md:gap-2.5">
          <div class="flex-1 md:col-span-6 relative">
            <input
              type="search"
              id="ts-reglog-search"
              value="${Utils.escapeHtml(this.searchQuery)}"
              placeholder="ابحث باسم الطالب أو التكليف..."
              class="w-full min-h-[40px] pr-9 pl-3 py-1.5 text-xs sm:text-sm rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:outline-hidden text-slate-900"
            />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/></svg>
            </span>
          </div>

          <button
            type="button"
            id="ts-reglog-mobile-filter-btn"
            class="md:hidden shrink-0 min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${activeFilterCount > 0 ? 'bg-blue-50 border-blue-300 text-blue-950' : 'bg-stone-50 border-stone-200 text-slate-700 hover:bg-stone-100'}"
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"/></svg>
            <span>تصفية${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
          </button>

          <select id="ts-reglog-mahad" class="hidden md:block md:col-span-3 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800 cursor-pointer">
            <option value="all" ${this.mahadFilter === 'all' ? 'selected' : ''}>جميع المحاضن</option>
            ${this.mahaden.map(m => `<option value="${Utils.escapeHtml(m.id)}" ${this.mahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>`).join('')}
          </select>
          <select id="ts-reglog-status" class="hidden md:block md:col-span-3 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800 cursor-pointer">
            <option value="all" ${this.regFilter === 'all' ? 'selected' : ''}>كل الحالات (${this.students.length})</option>
            <option value="confirmed" ${this.regFilter === 'confirmed' ? 'selected' : ''}>مؤكد</option>
            <option value="pending" ${this.regFilter === 'pending' ? 'selected' : ''}>بانتظار التسجيل أو التعديل</option>
            <option value="reopened" ${this.regFilter === 'reopened' ? 'selected' : ''}>مفتوح للتعديل</option>
            <option value="unregistered" ${this.regFilter === 'unregistered' ? 'selected' : ''}>لم يسجّل</option>
          </select>
        </div>

        ${activeFilterCount > 0 ? `
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-stone-100 md:hidden text-[11px]">
            <span class="text-stone-500 font-semibold">نتائج التصفية: <strong class="text-slate-800">${arPlural(rows.length, PLURAL_STUDENTS)}</strong></span>
            <button type="button" id="ts-reglog-reset-filters" class="font-bold text-blue-900 hover:underline cursor-pointer">إعادة ضبط</button>
          </div>
        ` : ''}
      </div>

      <div class="space-y-3">
        ${rows.length === 0 ? `
          <div class="bg-white rounded-2xl border border-stone-200 py-12 text-center text-sm font-bold text-stone-500">
            لا توجد سجلات تسجيل مطابقة.
          </div>
        ` : rows.map(st => {
          const reg = this.registrationsMap?.[st.id] || null;
          const status = this.getStudentRegStatus(st);
          const mItems = reg?.mandatoryItems || [];
          const rlItems = reg?.readingListeningItems || [];
          const memItems = reg?.memorizationItems || [];
          const isExpanded = this.expandedHistoryIds.has(st.id);
          const histList = this.historyCache[st.id];
          const showUpdatedAt = reg && reg.updatedAt && !isSameMinuteTimestamp(reg.registeredAt, reg.updatedAt);
          const expMs = reg ? AssignmentRegistrationService.getReopenExpiresAtMs(reg) : null;
          const showDeadline = status === 'reopened' && expMs && expMs > Date.now();

          return `
            <div class="bg-white rounded-2xl border border-stone-200/90 shadow-2xs p-3.5 sm:p-4 space-y-3">
              <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                <div class="space-y-1 min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm font-black text-slate-900">${Utils.escapeHtml(st.name || '')}</span>
                    <span class="text-[11px] font-bold ${status === 'confirmed' ? 'text-emerald-800' : (status === 'reopened' ? 'text-amber-800' : 'text-stone-500')}">
                      ${status === 'confirmed' ? `مؤكد · الدورة ${reg.cycleNumber || 1}` : (status === 'reopened' ? `مفتوح للتعديل · الدورة ${reg.cycleNumber || 1}` : 'لم يسجّل بعد')}
                    </span>
                  </div>
                  <div class="text-[11px] text-stone-500 flex items-center gap-1.5 flex-wrap">
                    <span>${Utils.escapeHtml(st.mahadName || '—')}</span>
                    ${reg?.registeredAt ? `
                      <span aria-hidden="true">·</span>
                      <span>التسجيل: <span class="tabular-nums text-slate-700">${formatDateTimeArabic(reg.registeredAt)}</span></span>
                    ` : ''}
                    ${showUpdatedAt ? `
                      <span aria-hidden="true">·</span>
                      <span>آخر تحديث: <span class="tabular-nums text-slate-700">${formatDateTimeArabic(reg.updatedAt)}</span></span>
                    ` : ''}
                  </div>
                  ${showDeadline ? `
                    <div class="text-[11px] font-bold text-amber-800">
                      مهلة التعديل تنتهي في: <span class="tabular-nums">${formatDateTimeArabic(reg.reopenExpiresAt)}</span>
                    </div>
                  ` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0 flex-wrap">
                  <button type="button" class="ts-reglog-edit-btn min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-stone-100 hover:bg-stone-200/80 text-slate-700 border border-stone-200/90 cursor-pointer transition-colors" data-student-id="${Utils.escapeHtml(st.id)}">
                    تعديل التكاليف
                  </button>
                  ${reg ? `
                    <button type="button" class="ts-reglog-history-btn min-h-[34px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-stone-100 hover:bg-stone-200/80 text-slate-700 border border-stone-200/90 cursor-pointer transition-colors" data-student-id="${Utils.escapeHtml(st.id)}">
                      ${isExpanded ? 'إخفاء الأرشيف' : 'أرشيف الدورات'}
                    </button>
                  ` : ''}
                </div>
              </div>

              ${reg ? `
                <div class="grid grid-cols-1 md:grid-cols-3 gap-2 pt-2.5 border-t border-stone-100">
                  ${renderCompactCategoryBlock(
                    st.id,
                    'mandatory',
                    'الإجباري',
                    arPlural(Number(reg.mandatoryTotalHours || 0), PLURAL_HOURS),
                    mItems,
                    'bg-[var(--cat-mandatory)]'
                  )}
                  ${renderCompactCategoryBlock(
                    st.id,
                    'rl',
                    'المقروء والمسموع',
                    arPlural(Number(reg.readingListeningTotalHours || 0), PLURAL_HOURS),
                    rlItems,
                    'bg-[var(--cat-read)]'
                  )}
                  ${renderCompactCategoryBlock(
                    st.id,
                    'mem',
                    'المحفوظ',
                    memItems.length > 0 ? arPlural(memItems.length, PLURAL_MEM) : '0 متون',
                    memItems,
                    'bg-[var(--cat-memorize)]',
                    'لم يختر هذا الشهر'
                  )}
                </div>
              ` : ''}

              ${isExpanded ? `
                <div class="pt-2.5 border-t border-stone-100 space-y-2">
                  <div class="text-xs font-extrabold text-blue-950">أرشيف الدورات المسجّلة للطالب:</div>
                  ${!histList ? `
                    <div class="text-xs text-stone-500">جارٍ تحميل الأرشيف...</div>
                  ` : histList.length === 0 ? `
                    <div class="text-xs text-stone-500">لا توجد دورات مؤرشفة في السجل الفرعي.</div>
                  ` : histList.map(h => `
                    <div class="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3 text-xs space-y-1">
                      <div class="flex items-center justify-between gap-2 flex-wrap">
                        <span class="font-black text-slate-900">الدورة رقم <bdi dir="ltr" class="font-mono">${h.cycleNumber || 1}</bdi></span>
                        <span class="text-[11px] tabular-nums text-stone-500">تاريخ الأرشفة: ${formatDateTimeArabic(h.archivedAt)}</span>
                      </div>
                      <div class="text-slate-600 leading-relaxed">
                        ${[...(h.mandatoryItems || []), ...(h.readingListeningItems || []), ...(h.memorizationItems || [])].map(it => Utils.escapeHtml(it.title || it.id)).join(' · ') || '—'}
                      </div>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;

    host.querySelector('#ts-reglog-search')?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value || '';
      this.renderRegistrationsTab(host);
      const inp = host.querySelector('#ts-reglog-search');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    host.querySelector('#ts-reglog-mahad')?.addEventListener('change', (e) => {
      this.mahadFilter = e.target.value;
      this.renderRegistrationsTab(host);
    });
    host.querySelector('#ts-reglog-status')?.addEventListener('change', (e) => {
      this.regFilter = e.target.value;
      this.renderRegistrationsTab(host);
    });
    host.querySelector('#ts-reglog-mobile-filter-btn')?.addEventListener('click', () => {
      this.openRegistrationsFilterSheet(host);
    });
    host.querySelector('#ts-reglog-reset-filters')?.addEventListener('click', () => {
      this.mahadFilter = 'all';
      this.regFilter = 'all';
      this.renderRegistrationsTab(host);
    });

    host.querySelectorAll('.ts-reg-expand-cat').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.expandKey;
        if (!key) return;
        if (this.expandedRegDetailsIds.has(key)) {
          this.expandedRegDetailsIds.delete(key);
        } else {
          this.expandedRegDetailsIds.add(key);
        }
        this.renderRegistrationsTab(host);
      });
    });

    host.querySelectorAll('.ts-reglog-edit-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const st = this.students.find(s => s.id === btn.dataset.studentId);
        if (st) this.openEditRegistrationModal(st);
      });
    });

    host.querySelectorAll('.ts-reglog-history-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sid = btn.dataset.studentId;
        if (!sid) return;
        if (this.expandedHistoryIds.has(sid)) {
          this.expandedHistoryIds.delete(sid);
          this.renderRegistrationsTab(host);
          return;
        }
        this.expandedHistoryIds.add(sid);
        this.renderRegistrationsTab(host);
        if (!this.historyCache[sid]) {
          this.historyCache[sid] = await AssignmentRegistrationService.getStudentRegistrationHistory(sid);
          this.renderRegistrationsTab(host);
        }
      });
    });
  },

  /**
   * Mobile Bottom Sheet Filter for Registrations Tab
   */
  openRegistrationsFilterSheet(host) {
    document.getElementById('ts-reglog-filter-modal')?.remove();
    const sheet = document.createElement('div');
    sheet.id = 'ts-reglog-filter-modal';
    sheet.className = 'fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/60 backdrop-blur-xs';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');

    sheet.innerHTML = `
      <div class="w-full max-w-lg bg-white rounded-t-3xl border-t border-stone-200 shadow-2xl p-5 pb-6 space-y-4">
        <div class="w-10 h-1 rounded-full bg-stone-300 mx-auto" aria-hidden="true"></div>
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-black text-slate-900">تصفية سجل التسجيلات</h3>
          <button type="button" id="ts-reg-sheet-close" aria-label="إغلاق" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-base cursor-pointer">&times;</button>
        </div>

        <div class="space-y-3">
          <div class="space-y-1">
            <label for="ts-reg-sheet-mahad" class="text-xs font-bold text-slate-700">المحضن</label>
            <select id="ts-reg-sheet-mahad" class="w-full min-h-[42px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="all" ${this.mahadFilter === 'all' ? 'selected' : ''}>جميع المحاضن</option>
              ${this.mahaden.map(m => `<option value="${Utils.escapeHtml(m.id)}" ${this.mahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>`).join('')}
            </select>
          </div>

          <div class="space-y-1">
            <label for="ts-reg-sheet-status" class="text-xs font-bold text-slate-700">حالة التسجيل</label>
            <select id="ts-reg-sheet-status" class="w-full min-h-[42px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="all" ${this.regFilter === 'all' ? 'selected' : ''}>كل الحالات (${this.students.length})</option>
              <option value="confirmed" ${this.regFilter === 'confirmed' ? 'selected' : ''}>مؤكد</option>
              <option value="pending" ${this.regFilter === 'pending' ? 'selected' : ''}>بانتظار التسجيل أو التعديل</option>
              <option value="reopened" ${this.regFilter === 'reopened' ? 'selected' : ''}>مفتوح للتعديل</option>
              <option value="unregistered" ${this.regFilter === 'unregistered' ? 'selected' : ''}>لم يسجّل</option>
            </select>
          </div>
        </div>

        <div class="flex items-center gap-2 pt-2">
          <button type="button" id="ts-reg-sheet-reset" class="min-h-[42px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs font-bold cursor-pointer">
            إعادة ضبط
          </button>
          <button type="button" id="ts-reg-sheet-apply" class="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
            تطبيق التصفية
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelector('#ts-reg-sheet-close')?.addEventListener('click', close);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });

    sheet.querySelector('#ts-reg-sheet-reset')?.addEventListener('click', () => {
      this.mahadFilter = 'all';
      this.regFilter = 'all';
      close();
      this.renderRegistrationsTab(host);
    });

    sheet.querySelector('#ts-reg-sheet-apply')?.addEventListener('click', () => {
      this.mahadFilter = sheet.querySelector('#ts-reg-sheet-mahad')?.value || 'all';
      this.regFilter = sheet.querySelector('#ts-reg-sheet-status')?.value || 'all';
      close();
      this.renderRegistrationsTab(host);
    });
  },

  /**
   * Look up the most recent Tech Support audit entry matching any of the given action keywords.
   */
  getLastOperationAudit(actionKeywords = []) {
    const keywords = (actionKeywords || []).filter(Boolean);
    if (!keywords.length) return null;
    const logs = (this.errorLogs || []).filter(item => item && item.category === 'support_action');
    for (const item of logs) {
      const hay = `${item.code || ''} ${item.message || ''}`;
      if (keywords.some(k => hay.includes(k))) {
        return item;
      }
    }
    return null;
  },

  formatAuditFooterHtml(auditEntry) {
    if (!auditEntry || !auditEntry.createdAt) {
      return `<div class="text-[11px] text-stone-400">آخر تنفيذ: لم يُنفَّذ بعد</div>`;
    }
    const d = new Date(auditEntry.createdAt);
    const diffMs = Number.isNaN(d.getTime()) ? NaN : Date.now() - d.getTime();
    const whenText = !Number.isFinite(diffMs) || diffMs < 60000
      ? 'الآن'
      : `قبل ${formatElapsedDurationArabic(diffMs)}`;
    const actor = auditEntry.userName || 'الدعم الفني';
    return `
      <div class="text-[11px] text-stone-500 flex items-center gap-1.5 flex-wrap" title="${Utils.escapeHtml(formatDateTimeArabic(auditEntry.createdAt))}">
        <span>آخر تنفيذ: ${Utils.escapeHtml(whenText)}</span>
        <span aria-hidden="true">·</span>
        <span class="font-semibold text-slate-600">${Utils.escapeHtml(actor)}</span>
      </div>
    `;
  },

  /**
   * TAB 3: Cohort-Wide Cycle & Archive Operations
   */
  renderCyclesTab(host) {
    const m = this.computeSummaryMetrics();
    const isEditOpen = m.reopenedCurrentCycle > 0;
    const confirmedLabel = arPlural(m.confirmed, {
      zero: '0 مؤكدين',
      one: 'مؤكد واحد',
      two: 'مؤكدان',
      few: 'مؤكدون',
      many: 'مؤكداً'
    });
    const activeDeadlineText = (isEditOpen && m.activeDeadlineMs && m.activeDeadlineMs > Date.now())
      ? `يُغلق تلقائياً بعد ${Utils.formatDurationArabic(m.activeDeadlineMs - Date.now())} (${formatDateTimeArabic(new Date(m.activeDeadlineMs).toISOString())})`
      : (isEditOpen ? 'مفتوح بلا مهلة تلقائية' : '');

    const lastReopenAudit = this.getLastOperationAudit(['إعادة فتح التعديل للجميع', 'إعادة فتح تعديل الدورة الحالية']);
    const lastNewCycleAudit = this.getLastOperationAudit(['أرشفة وبدء دورة جديدة للجميع', 'أرشفة وبدء دورة جديدة']);
    const lastWipeAudit = this.getLastOperationAudit(['حذف الأرشيف بالكامل والبدء من الصفر للجميع']);

    host.innerHTML = `
      <!-- Top Cohort Status Strip -->
      <div class="bg-white rounded-2xl border border-stone-200/90 shadow-2xs px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="space-y-1">
          <div class="flex items-center gap-2 flex-wrap text-xs sm:text-sm font-bold text-slate-800">
            <span>الدورة الحالية: <strong class="font-black text-slate-950 tabular-nums">${m.maxCycle}</strong></span>
            <span class="text-stone-300" aria-hidden="true">·</span>
            <span class="tabular-nums">${confirmedLabel}</span>
            <span class="text-stone-300" aria-hidden="true">·</span>
            <span class="inline-flex items-center gap-1.5">
              <span>التعديل:</span>
              <span class="px-2 py-0.5 rounded-md text-[11px] font-extrabold ${isEditOpen ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-stone-100 text-stone-600 border border-stone-200'}">
                ${isEditOpen ? `مفتوح (${arPlural(m.reopenedCurrentCycle, PLURAL_STUDENTS)})` : 'مغلق'}
              </span>
            </span>
          </div>
          ${activeDeadlineText ? `
            <div class="text-[11px] font-semibold text-amber-800">${Utils.escapeHtml(activeDeadlineText)}</div>
          ` : ''}
        </div>

        ${isEditOpen ? `
          <button
            type="button"
            id="ts-global-close-reopen-now"
            class="min-h-[36px] px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-800 border border-stone-200 text-xs font-bold cursor-pointer shrink-0 transition-colors"
          >
            إغلاق التعديل الآن
          </button>
        ` : ''}
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <!-- Operation 1: Reopen Current Cycle for All -->
        <div class="bg-white rounded-2xl border border-stone-200/90 shadow-2xs p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div class="space-y-1.5">
            <h3 class="text-sm sm:text-base font-black text-slate-900">إعادة فتح التعديل للدورة الحالية</h3>
            <p class="text-xs text-slate-600 leading-relaxed line-clamp-2">
              يتيح للطلبة المؤكدين (${arPlural(m.confirmed, PLURAL_STUDENTS)}) تعديل تكاليف الدورة الحالية خلال مهلة محددة، وتبقى اختيارات من لم يعدّل دون تغيير.
            </p>
            ${m.confirmed === 0 ? `
              <p class="text-[11px] font-bold text-stone-400">لا يوجد طلاب مؤكد تسجيلهم لإعادة الفتح حالياً.</p>
            ` : ''}
          </div>
          <div class="space-y-2">
            <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                id="ts-global-reopen-all"
                class="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:bg-stone-200 disabled:text-stone-400 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
                ${m.confirmed === 0 ? 'disabled' : ''}
              >
                إعادة الفتح (<bdi dir="ltr" class="font-mono">${m.confirmed}</bdi>)
              </button>
              ${isEditOpen ? `
                <button
                  type="button"
                  id="ts-global-close-reopen-card"
                  class="min-h-[42px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-800 border border-stone-200 text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap"
                >
                  إغلاق التعديل الآن (<bdi dir="ltr" class="font-mono">${m.reopenedCurrentCycle}</bdi>)
                </button>
              ` : ''}
            </div>
            ${this.formatAuditFooterHtml(lastReopenAudit)}
          </div>
        </div>

        <!-- Operation 2: Archive & Start New Cycle for All -->
        <div class="bg-white rounded-2xl border border-stone-200/90 shadow-2xs p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div class="space-y-1.5">
            <h3 class="text-sm sm:text-base font-black text-slate-900">أرشفة وبدء دورة جديدة</h3>
            <p class="text-xs text-slate-600 leading-relaxed line-clamp-2">
              يؤرشف اختيارات الدورة الحالية للطلبة المؤكدين (${arPlural(m.confirmed, PLURAL_STUDENTS)}) بشكل دائم، ويفتح لهم دورة جديدة مع إقفال التكاليف السابقة.
            </p>
            ${m.confirmed === 0 ? `
              <p class="text-[11px] font-bold text-stone-400">لا توجد تسجيلات مؤكدة لأرشفتها وبدء دورة جديدة حالياً.</p>
            ` : ''}
          </div>
          <div class="space-y-2">
            <button
              type="button"
              id="ts-global-new-cycle-all"
              class="min-h-[42px] w-full px-4 py-2 rounded-xl bg-blue-950 hover:bg-blue-900 disabled:bg-stone-200 disabled:text-stone-400 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
              ${m.confirmed === 0 ? 'disabled' : ''}
            >
              أرشفة وبدء دورة جديدة (<bdi dir="ltr" class="font-mono">${m.confirmed}</bdi>)
            </button>
            ${this.formatAuditFooterHtml(lastNewCycleAudit)}
          </div>
        </div>
      </div>

      <!-- Danger Zone: Wipe Entire Archive & Start From Scratch -->
      <div class="bg-white rounded-2xl border border-rose-200/90 shadow-2xs p-4 sm:p-5 space-y-3.5">
        <div class="space-y-1">
          <div class="text-[11px] font-extrabold text-rose-700">منطقة العمليات الحساسة</div>
          <h3 class="text-sm sm:text-base font-black text-slate-950">حذف الأرشيف بالكامل والبدء من الصفر</h3>
          <p class="text-xs text-slate-600 leading-relaxed">
            يحذف جميع تسجيلات التكاليف وأرشيف الدورات وسجلات الإنجاز والمرفقات لـ ${arPlural(m.total, PLURAL_STUDENTS_GEN)} نهائياً. نزّل نسخة احتياطية أولاً لتفعيل زر الحذف.
          </p>
        </div>

        <div id="ts-global-wipe-progress" class="hidden text-xs font-bold text-rose-900 bg-rose-50/70 border border-rose-200 rounded-xl p-3"></div>

        <div class="space-y-2.5">
          <div class="flex flex-col sm:flex-row sm:items-center gap-2">
            <button
              type="button"
              id="ts-cycle-backup-btn"
              class="min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200/80 text-slate-800 border border-stone-200 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3"/></svg>
              <span>تنزيل نسخة احتياطية (JSON)</span>
              ${this._cycleBackupDownloaded ? '<span class="text-emerald-700 font-extrabold">✓</span>' : ''}
            </button>

            <button
              type="button"
              id="ts-global-wipe-all"
              class="min-h-[40px] px-4 py-2 rounded-xl bg-transparent hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed text-rose-700 border-2 border-rose-600 text-xs sm:text-sm font-bold transition-colors cursor-pointer"
              ${m.total === 0 || (!this._cycleBackupDownloaded && !this._wipeSkipBackupAck) ? 'disabled' : ''}
            >
              حذف الأرشيف بالكامل (<bdi dir="ltr" class="font-mono">${m.total}</bdi>)
            </button>
          </div>

          ${!this._cycleBackupDownloaded ? `
            <label class="inline-flex items-center gap-2 text-[11px] font-semibold text-stone-500 cursor-pointer select-none">
              <input
                type="checkbox"
                id="ts-wipe-skip-backup-ack"
                class="w-3.5 h-3.5 accent-rose-700 cursor-pointer"
                ${this._wipeSkipBackupAck ? 'checked' : ''}
              />
              <span>أقرّ بالمتابعة نحو الحذف دون تنزيل نسخة احتياطية</span>
            </label>
          ` : `
            <div class="text-[11px] font-bold text-emerald-700">✓ تم تنزيل النسخة الاحتياطية — يمكنك الآن المتابعة لخطوة تأكيد الحذف.</div>
          `}

          ${this.formatAuditFooterHtml(lastWipeAudit)}
        </div>
      </div>
    `;

    const handleCloseReopenAll = async (e) => {
      const btn = e.currentTarget;
      const ok = await Utils.confirm(
        `سيتم إغلاق التعديل فوراً لـ ${arPlural(m.reopenedCurrentCycle, PLURAL_STUDENTS_GEN)} مع الإبقاء على اختياراتهم السابقة كما هي دون تغيير. هل تريد المتابعة؟`,
        'تأكيد إغلاق التعديل'
      );
      if (!ok) return;
      btn.disabled = true;
      btn.textContent = 'جارٍ الإغلاق...';
      try {
        const res = await AssignmentRegistrationService.closeReopenForAllStudents(this.registrationsMap);
        Utils.showToast(`تم إغلاق التعديل وتثبيت الاختيارات لـ ${arPlural(res.closedCount, PLURAL_STUDENTS_GEN)} ✓`, 'success');
        this.syncFromLocalCache();
        this.renderShell();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر إغلاق التعديل', 'error');
        this.renderCyclesTab(host);
      }
    };

    host.querySelector('#ts-global-close-reopen-now')?.addEventListener('click', handleCloseReopenAll);
    host.querySelector('#ts-global-close-reopen-card')?.addEventListener('click', handleCloseReopenAll);

    host.querySelector('#ts-global-reopen-all')?.addEventListener('click', () => {
      if (m.confirmed === 0) return;
      this.openReopenDeadlineModal({
        title: 'إعادة فتح التعديل للجميع',
        subtitle: `الدورة الحالية ${m.maxCycle}`,
        targetCount: m.confirmed,
        isGlobal: true,
        onConfirm: async ({ reopenExpiresAt }) => {
          const res = await AssignmentRegistrationService.reopenRegistrationForAllStudents(this.registrationsMap, { reopenExpiresAt });
          const suffix = res.reopenExpiresAt
            ? ` · يُغلق تلقائياً في ${formatDateTimeArabic(res.reopenExpiresAt)}`
            : '';
          Utils.showToast(`تمت إعادة فتح التعديل لـ ${arPlural(res.reopenedCount, PLURAL_STUDENTS_GEN)}${suffix} ✓`, 'success');
          this.syncFromLocalCache();
          this.renderShell();
        }
      });
    });

    host.querySelector('#ts-global-new-cycle-all')?.addEventListener('click', () => {
      if (m.confirmed === 0) return;
      this.openNewCycleAllModal({
        confirmedCount: m.confirmed,
        currentCycle: m.maxCycle,
        onConfirm: async () => {
          const res = await AssignmentRegistrationService.startNewCycleForAllStudents(this.registrationsMap);
          Utils.showToast(`تمت أرشفة وبدء دورة جديدة لـ ${arPlural(res.archivedCount, PLURAL_STUDENTS_GEN)} ✓`, 'success');
          this.historyCache = {};
          this.syncFromLocalCache();
          this.renderShell();
        }
      });
    });

    host.querySelector('#ts-cycle-backup-btn')?.addEventListener('click', () => {
      try {
        this._downloadSupportBackupJson();
        this._cycleBackupDownloaded = true;
        Utils.showToast('تم تنزيل النسخة الاحتياطية (JSON) بنجاح ✓', 'success');
        this.renderCyclesTab(host);
      } catch (err) {
        Utils.showToast('تعذّر تنزيل النسخة الاحتياطية', 'error');
      }
    });

    host.querySelector('#ts-wipe-skip-backup-ack')?.addEventListener('change', (e) => {
      this._wipeSkipBackupAck = Boolean(e.target.checked);
      const wipeBtn = host.querySelector('#ts-global-wipe-all');
      if (wipeBtn) {
        wipeBtn.disabled = m.total === 0 || (!this._cycleBackupDownloaded && !this._wipeSkipBackupAck);
      }
    });

    host.querySelector('#ts-global-wipe-all')?.addEventListener('click', () => {
      if (m.total === 0 || (!this._cycleBackupDownloaded && !this._wipeSkipBackupAck)) return;
      this.openGlobalWipeConfirmationModal(host);
    });
  },

  /**
   * Reusable Confirmation + Auto-Closing Deadline Modal for Reopening Current-Cycle Editing
   * Used for Global Reopen All, Bulk Reopen Selected, and Single Student Reopen.
   */
  openReopenDeadlineModal({ title = 'إعادة فتح التعديل', subtitle = '', targetCount = 1, isGlobal = false, onConfirm } = {}) {
    document.getElementById('ts-reopen-deadline-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'ts-reopen-deadline-modal';
    modal.className = 'fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    let selectedPreset = '48h';
    const defaultCustomDate = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const toLocalDateTimeInput = (d) => {
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const presets = [
      { id: '24h', label: '24 ساعة', hours: 24 },
      { id: '48h', label: '48 ساعة', hours: 48 },
      { id: '72h', label: '72 ساعة', hours: 72 },
      { id: '7d', label: '7 أيام', hours: 168 },
      { id: 'custom', label: 'تاريخ محدد', hours: null },
      { id: 'none', label: 'بلا مهلة', hours: 0 }
    ];

    modal.innerHTML = `
      <div class="w-full max-w-md bg-white rounded-3xl border border-stone-200 shadow-2xl p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div class="flex items-start justify-between gap-3">
          <div class="space-y-0.5 min-w-0">
            <h3 class="text-base sm:text-lg font-black text-slate-900">${Utils.escapeHtml(title)}</h3>
            ${subtitle ? `<div class="text-xs font-bold text-stone-500 truncate">${Utils.escapeHtml(subtitle)}</div>` : ''}
          </div>
          <button type="button" id="ts-reopen-close" aria-label="إغلاق" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-base cursor-pointer shrink-0">&times;</button>
        </div>

        <div class="rounded-2xl bg-amber-50/70 border border-amber-200/80 p-3.5 space-y-1.5 text-xs text-amber-950 leading-relaxed">
          <div class="font-extrabold">الأثر المتوقّع (${arPlural(targetCount, PLURAL_STUDENTS)}):</div>
          <ul class="list-disc pr-4 space-y-1 text-amber-900/90">
            <li>سيُتاح ${isGlobal ? 'لجميع المسجلين المؤكدين' : (targetCount === 1 ? 'للطالب' : 'للمحددين')} تعديل تكاليف الدورة الحالية (إضافة أو حذف) دون أرشفة الدورة.</li>
            <li>عند انتهاء المهلة، <strong>يُغلق التعديل تلقائياً</strong> وتبقى اختيارات من لم يعدّل كما هي دون أي تغيير.</li>
          </ul>
        </div>

        <div class="space-y-2">
          <div class="text-xs font-extrabold text-slate-800">مهلة إغلاق التعديل التلقائي</div>
          <div class="grid grid-cols-3 gap-1.5" id="ts-reopen-presets">
            ${presets.map(p => `
              <button
                type="button"
                data-preset="${p.id}"
                class="ts-reopen-preset-btn min-h-[38px] px-2 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${p.id === selectedPreset ? 'bg-amber-600 text-white border-amber-600' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}"
              >
                ${p.label}
              </button>
            `).join('')}
          </div>

          <div id="ts-reopen-custom-wrap" class="hidden pt-1 space-y-1">
            <label for="ts-reopen-custom-dt" class="text-[11px] font-bold text-slate-600">تاريخ ووقت الإغلاق التلقائي</label>
            <input
              type="datetime-local"
              id="ts-reopen-custom-dt"
              value="${toLocalDateTimeInput(defaultCustomDate)}"
              min="${toLocalDateTimeInput(new Date(Date.now() + 5 * 60 * 1000))}"
              class="w-full min-h-[42px] px-3 py-2 text-xs sm:text-sm font-bold rounded-xl border border-stone-300 focus:border-amber-600 focus:outline-hidden text-slate-900"
              dir="ltr"
            />
          </div>

          <div id="ts-reopen-preview" class="rounded-xl bg-stone-50 border border-stone-200 px-3 py-2 text-[11px] font-bold text-slate-700"></div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
          <button type="button" id="ts-reopen-cancel" class="min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer">
            إلغاء
          </button>
          <button type="button" id="ts-reopen-confirm" class="min-h-[40px] px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold cursor-pointer">
            تأكيد إعادة الفتح (<bdi dir="ltr" class="font-mono">${targetCount}</bdi>)
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const customWrap = modal.querySelector('#ts-reopen-custom-wrap');
    const customInput = modal.querySelector('#ts-reopen-custom-dt');
    const previewEl = modal.querySelector('#ts-reopen-preview');
    const confirmBtn = modal.querySelector('#ts-reopen-confirm');

    const computeDeadlineIso = () => {
      if (selectedPreset === 'none') return { valid: true, iso: null };
      if (selectedPreset === 'custom') {
        const val = customInput?.value || '';
        const d = val ? new Date(val) : null;
        if (!d || Number.isNaN(d.getTime()) || d.getTime() <= Date.now() + 60 * 1000) {
          return { valid: false, iso: null };
        }
        return { valid: true, iso: d.toISOString() };
      }
      const preset = presets.find(p => p.id === selectedPreset);
      const hrs = preset?.hours || 48;
      return { valid: true, iso: new Date(Date.now() + hrs * 60 * 60 * 1000).toISOString() };
    };

    const refreshPreview = () => {
      const { valid, iso } = computeDeadlineIso();
      if (customWrap) customWrap.classList.toggle('hidden', selectedPreset !== 'custom');
      if (confirmBtn) confirmBtn.disabled = !valid;
      if (!previewEl) return;
      if (!valid) {
        previewEl.className = 'rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] font-bold text-rose-800';
        previewEl.textContent = 'يرجى اختيار وقت مستقبلي صالح لإغلاق التعديل.';
      } else if (!iso) {
        previewEl.className = 'rounded-xl bg-stone-50 border border-stone-200 px-3 py-2 text-[11px] font-bold text-slate-600';
        previewEl.textContent = 'سيبقى التعديل مفتوحاً حتى يُغلق يدوياً من لوحة الدعم الفني.';
      } else {
        previewEl.className = 'rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-[11px] font-bold text-emerald-900';
        previewEl.textContent = `سيُغلق التعديل تلقائياً في: ${formatDateTimeArabic(iso)}`;
      }
    };

    modal.querySelectorAll('.ts-reopen-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedPreset = btn.dataset.preset || '48h';
        modal.querySelectorAll('.ts-reopen-preset-btn').forEach(b => {
          const active = b.dataset.preset === selectedPreset;
          b.className = `ts-reopen-preset-btn min-h-[38px] px-2 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${active ? 'bg-amber-600 text-white border-amber-600' : 'bg-stone-50 text-slate-700 border-stone-200 hover:bg-stone-100'}`;
        });
        refreshPreview();
      });
    });

    customInput?.addEventListener('input', refreshPreview);
    refreshPreview();

    const close = () => modal.remove();
    modal.querySelector('#ts-reopen-close')?.addEventListener('click', close);
    modal.querySelector('#ts-reopen-cancel')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    confirmBtn?.addEventListener('click', async () => {
      const { valid, iso } = computeDeadlineIso();
      if (!valid) return;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'جارٍ إعادة الفتح...';
      try {
        if (typeof onConfirm === 'function') {
          await onConfirm({ reopenExpiresAt: iso });
        }
        close();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر تنفيذ إعادة الفتح', 'error');
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = `تأكيد إعادة الفتح (<bdi dir="ltr" class="font-mono">${targetCount}</bdi>)`;
      }
    });
  },

  /**
   * Confirmation Modal for Cohort-Wide Archive & New Cycle Operation
   */
  openNewCycleAllModal({ confirmedCount = 0, currentCycle = 1, onConfirm } = {}) {
    document.getElementById('ts-new-cycle-all-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'ts-new-cycle-all-modal';
    modal.className = 'fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 bg-slate-950/65 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    modal.innerHTML = `
      <div class="w-full max-w-md bg-white rounded-3xl border border-stone-200 shadow-2xl p-5 sm:p-6 space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div class="space-y-0.5">
            <h3 class="text-base sm:text-lg font-black text-slate-900">تأكيد أرشفة وبدء دورة جديدة</h3>
            <div class="text-xs font-bold text-stone-500">الدورة ${currentCycle} ← الدورة ${currentCycle + 1}</div>
          </div>
          <button type="button" id="ts-newcycle-close" aria-label="إغلاق" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-base cursor-pointer shrink-0">&times;</button>
        </div>

        <div class="rounded-2xl bg-blue-50/70 border border-blue-200/80 p-3.5 space-y-1.5 text-xs text-blue-950 leading-relaxed">
          <div class="font-extrabold">سيشمل الإجراء ${arPlural(confirmedCount, PLURAL_STUDENTS)}:</div>
          <ul class="list-disc pr-4 space-y-1 text-blue-900/90">
            <li>نقل اختيارات الدورة الحالية (${currentCycle}) إلى أرشيف الدورات بشكل دائم.</li>
            <li>إقفال التكاليف التي سبق اختيارها حتى لا تتكرر في الدورة الجديدة.</li>
            <li>فتح شاشة تسجيل الدورة الجديدة (${currentCycle + 1}) للطلبة المؤكدين.</li>
          </ul>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
          <button type="button" id="ts-newcycle-cancel" class="min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer">
            إلغاء
          </button>
          <button type="button" id="ts-newcycle-confirm" class="min-h-[40px] px-5 py-2 rounded-xl bg-blue-950 hover:bg-blue-900 text-white text-xs sm:text-sm font-bold cursor-pointer">
            تأكيد الأرشفة (<bdi dir="ltr" class="font-mono">${confirmedCount}</bdi>)
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    const close = () => modal.remove();
    const confirmBtn = modal.querySelector('#ts-newcycle-confirm');
    modal.querySelector('#ts-newcycle-close')?.addEventListener('click', close);
    modal.querySelector('#ts-newcycle-cancel')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    confirmBtn?.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'جارٍ الأرشفة...';
      try {
        if (typeof onConfirm === 'function') {
          await onConfirm();
        }
        close();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر بدء دورة جديدة للجميع', 'error');
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = `تأكيد الأرشفة (<bdi dir="ltr" class="font-mono">${confirmedCount}</bdi>)`;
      }
    });
  },

  /**
   * Download a local JSON snapshot backup of registrations, students, and progress before destructive wipe.
   */
  _downloadSupportBackupJson() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
    const backup = {
      exportedAt: now.toISOString(),
      exportedBy: this.currentUser?.name || this.currentUser?.email || 'tech_support',
      studentCount: this.students.length,
      config: this.config || null,
      students: this.students.map(s => ({
        id: s.id,
        name: s.name || '',
        mahadId: s.mahadId || '',
        mahadName: s.mahadName || '',
        lastLoginAt: s.lastLoginAt || null,
        enrolledAssignmentIds: s.enrolledAssignmentIds || []
      })),
      registrations: this.registrationsMap || {},
      progress: this.progressMap || {},
      assignments: this.assignments || []
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taheel-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  /**
   * Two-step Confirmation Modal for Irreversible Global Wipe:
   * Step 1: Download JSON backup
   * Step 2: Type «حذف» or the exact student count
   */
  openGlobalWipeConfirmationModal(host) {
    document.getElementById('ts-global-wipe-modal')?.remove();
    const studentCount = this.students.length;
    const countToken = String(studentCount);
    let backupDownloaded = Boolean(this._cycleBackupDownloaded);

    const modal = document.createElement('div');
    modal.id = 'ts-global-wipe-modal';
    modal.className = 'fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    modal.innerHTML = `
      <div class="w-full max-w-md bg-white rounded-3xl border border-rose-200 shadow-2xl p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div class="flex items-start justify-between gap-3">
          <div class="space-y-1">
            <h3 class="text-base sm:text-lg font-black text-rose-950">تأكيد حذف الأرشيف بالكامل</h3>
            <p class="text-xs text-slate-600 leading-relaxed">
              سيُحذف سجل التسجيلات وأرشيف الدورات وإنجاز المهام والمرفقات لـ <strong>${arPlural(studentCount, PLURAL_STUDENTS_GEN)}</strong> نهائياً ولا يمكن التراجع عنه.
            </p>
          </div>
          <button type="button" id="ts-wipe-close-x" aria-label="إغلاق" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-base cursor-pointer shrink-0">&times;</button>
        </div>

        <!-- Step 1: Backup download -->
        <div class="rounded-2xl bg-stone-50 border border-stone-200 p-3.5 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-extrabold text-slate-800">1. تنزيل نسخة احتياطية قبل الحذف</span>
            <span id="ts-wipe-backup-status" class="text-[11px] font-bold ${backupDownloaded ? 'text-emerald-700' : 'text-stone-400'}">${backupDownloaded ? 'تم التنزيل ✓' : 'موصى به'}</span>
          </div>
          <button
            type="button"
            id="ts-wipe-backup-btn"
            class="min-h-[38px] w-full px-3.5 py-2 rounded-xl bg-white hover:bg-stone-100 text-slate-800 border border-stone-300 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <svg class="w-4 h-4 text-blue-900" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3"/></svg>
            <span>${backupDownloaded ? 'تنزيل نسخة احتياطية أخرى (JSON)' : 'تنزيل نسخة احتياطية (JSON)'}</span>
          </button>
        </div>

        <!-- Step 2: Typed confirmation -->
        <div class="space-y-2">
          <div class="text-xs font-extrabold text-slate-800">2. تأكيد الحذف النهائي</div>
          <p class="text-[11px] text-slate-600">
            اكتب كلمة <span class="px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 font-black text-rose-900">حذف</span> أو عدد الطلبة (<span class="px-1.5 py-0.5 rounded-md bg-rose-50 border border-rose-200 font-mono font-black text-rose-900">${countToken}</span>) لتفعيل زر الحذف:
          </p>
          <input
            type="text"
            id="ts-wipe-confirm-input"
            placeholder="اكتب: حذف أو ${countToken}"
            class="w-full min-h-[42px] px-3.5 py-2 text-sm font-bold rounded-xl border border-stone-300 focus:border-rose-600 focus:outline-hidden text-slate-900"
          />
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
          <button type="button" id="ts-wipe-cancel-btn" class="min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer">
            إلغاء
          </button>
          <button type="button" id="ts-wipe-execute-btn" disabled class="min-h-[40px] px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold cursor-pointer">
            تأكيد الحذف النهائي
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    const inp = modal.querySelector('#ts-wipe-confirm-input');
    const execBtn = modal.querySelector('#ts-wipe-execute-btn');
    const backupBtn = modal.querySelector('#ts-wipe-backup-btn');
    const backupStatus = modal.querySelector('#ts-wipe-backup-status');
    const close = () => modal.remove();

    const isTokenValid = (val) => {
      const normalized = String(val || '').trim();
      return normalized === 'حذف' || (studentCount > 0 && normalized === countToken);
    };

    backupBtn?.addEventListener('click', () => {
      try {
        this._downloadSupportBackupJson();
        backupDownloaded = true;
        this._cycleBackupDownloaded = true;
        if (backupStatus) {
          backupStatus.textContent = 'تم التنزيل ✓';
          backupStatus.className = 'text-[11px] font-extrabold text-emerald-700';
        }
        Utils.showToast('تم تنزيل النسخة الاحتياطية بنجاح ✓', 'success');
      } catch (err) {
        Utils.showToast('تعذّر تنزيل النسخة الاحتياطية', 'error');
      }
    });

    inp?.addEventListener('input', () => {
      if (execBtn) execBtn.disabled = !isTokenValid(inp.value);
    });
    modal.querySelector('#ts-wipe-cancel-btn')?.addEventListener('click', close);
    modal.querySelector('#ts-wipe-close-x')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

    execBtn?.addEventListener('click', async () => {
      if (!isTokenValid(inp?.value)) return;
      close();
      const progBox = host.querySelector('#ts-global-wipe-progress');
      const wipeBtn = host.querySelector('#ts-global-wipe-all');
      if (wipeBtn) wipeBtn.disabled = true;
      if (progBox) {
        progBox.classList.remove('hidden');
        progBox.textContent = 'جارٍ حذف الأرشيف وإعادة الضبط لجميع الطلبة...';
      }
      try {
        const res = await AssignmentRegistrationService.resetAllStudentsFromScratch(
          this.students,
          this.registrationsMap,
          ({ done, total }) => {
            if (progBox) progBox.textContent = `جارٍ التنظيف: ${done} / ${total}...`;
          }
        );
        this._cycleBackupDownloaded = false;
        this._wipeSkipBackupAck = false;
        this.historyCache = {};
        Utils.showToast(`تمت إعادة ضبط ${arPlural(res.wipedCount, PLURAL_STUDENTS_GEN)} من الصفر بنجاح ✓`, 'success');
        this.syncFromLocalCache();
        this.renderShell();
      } catch (err) {
        Utils.showToast(err?.message || 'حدث خطأ أثناء إعادة الضبط الشاملة', 'error');
        if (wipeBtn) wipeBtn.disabled = false;
      }
    });
  },

  /**
   * TAB 4: Technical Error Logs & Support Actions Audit
   */
  renderErrorsTab(host) {
    const q = this.logSearchQuery.trim().toLowerCase();
    const filtered = (this.errorLogs || []).filter(item => {
      if (this.logCategoryFilter !== 'all' && item.category !== this.logCategoryFilter) return false;
      if (q) {
        const hay = `${item.userName || ''} ${item.code || ''} ${item.message || ''} ${item.context || ''} ${item.uid || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const activeFilterCount = this.logCategoryFilter !== 'all' ? 1 : 0;
    const hasAnyLogs = (this.errorLogs || []).length > 0;

    host.innerHTML = `
      <div class="bg-white rounded-2xl border border-stone-200/90 p-3 sm:p-3.5 shadow-2xs space-y-2.5">
        <div class="flex items-center gap-2 md:grid md:grid-cols-12 md:gap-2.5">
          <div class="flex-1 ${hasAnyLogs ? 'md:col-span-6' : 'md:col-span-8'} relative">
            <input
              type="search"
              id="ts-log-search"
              value="${Utils.escapeHtml(this.logSearchQuery)}"
              placeholder="ابحث في الأخطاء أو المستخدم أو الرمز..."
              class="w-full min-h-[40px] pr-9 pl-3 py-1.5 text-xs sm:text-sm rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:outline-hidden text-slate-900"
            />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/></svg>
            </span>
          </div>

          <button
            type="button"
            id="ts-log-mobile-filter-btn"
            class="md:hidden shrink-0 min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${activeFilterCount > 0 ? 'bg-blue-50 border-blue-300 text-blue-950' : 'bg-stone-50 border-stone-200 text-slate-700 hover:bg-stone-100'}"
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"/></svg>
            <span>تصفية${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
          </button>

          <select id="ts-log-cat-filter" class="hidden md:block ${hasAnyLogs ? 'md:col-span-4' : 'md:col-span-4'} min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800 cursor-pointer">
            <option value="all" ${this.logCategoryFilter === 'all' ? 'selected' : ''}>كل الأنواع</option>
            <option value="progress" ${this.logCategoryFilter === 'progress' ? 'selected' : ''}>حفظ الإنجاز</option>
            <option value="registration" ${this.logCategoryFilter === 'registration' ? 'selected' : ''}>تسجيل المواد</option>
            <option value="auth" ${this.logCategoryFilter === 'auth' ? 'selected' : ''}>المصادقة</option>
            <option value="runtime" ${this.logCategoryFilter === 'runtime' ? 'selected' : ''}>أخطاء تقنية</option>
            <option value="network" ${this.logCategoryFilter === 'network' ? 'selected' : ''}>الشبكة</option>
            <option value="support_action" ${this.logCategoryFilter === 'support_action' ? 'selected' : ''}>إجراءات الدعم الفني</option>
          </select>

          ${hasAnyLogs ? `
            <button type="button" id="ts-logs-clear-all" class="hidden md:inline-flex md:col-span-2 items-center justify-center min-h-[40px] px-3 py-1.5 rounded-xl bg-transparent hover:bg-rose-50 text-rose-700 border border-rose-300 text-xs font-bold cursor-pointer whitespace-nowrap transition-colors">
              مسح السجل
            </button>
          ` : ''}
        </div>

        ${(activeFilterCount > 0 || hasAnyLogs) ? `
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-stone-100 md:hidden text-[11px]">
            <span class="text-stone-500 font-semibold">
              ${activeFilterCount > 0
                ? `التصنيف: <strong class="text-slate-800">${Utils.escapeHtml(CATEGORY_META[this.logCategoryFilter]?.label || '')}</strong> · ${arPlural(filtered.length, PLURAL_RECORDS)}`
                : `إجمالي السجل: <strong class="text-slate-800">${arPlural(this.errorLogs.length, PLURAL_RECORDS)}</strong>`
              }
            </span>
            <div class="flex items-center gap-3">
              ${activeFilterCount > 0 ? `<button type="button" id="ts-log-reset-filters" class="font-bold text-blue-900 hover:underline cursor-pointer">إعادة ضبط</button>` : ''}
              ${hasAnyLogs ? `<button type="button" id="ts-logs-clear-all-mobile" class="font-bold text-rose-700 hover:underline cursor-pointer">مسح السجل</button>` : ''}
            </div>
          </div>
        ` : ''}
      </div>

      <div class="space-y-2.5">
        ${!hasAnyLogs ? `
          <div class="bg-white rounded-2xl border border-stone-200/90 py-14 px-5 text-center space-y-2.5">
            <div class="w-11 h-11 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 mx-auto flex items-center justify-center" aria-hidden="true">
              <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M5 13l4 4L19 7"/></svg>
            </div>
            <div class="text-base font-black text-slate-900">لا توجد أخطاء مسجلة</div>
            <p class="text-xs text-stone-500 max-w-sm mx-auto leading-relaxed">
              تعمل المنصة بشكل سليم، وسيُعرض هنا تلقائياً أي خطأ تقني أو تعارض صلاحيات أو إجراء دعم فني.
            </p>
          </div>
        ` : filtered.length === 0 ? `
          <div class="bg-white rounded-2xl border border-stone-200/90 py-12 px-5 text-center space-y-2">
            <div class="text-sm font-black text-slate-800">لا توجد سجلات مطابقة للبحث أو التصفية</div>
            <button type="button" id="ts-log-empty-reset" class="text-xs font-bold text-blue-900 hover:underline cursor-pointer">إعادة ضبط البحث والتصفية</button>
          </div>
        ` : filtered.map(item => {
          const meta = CATEGORY_META[item.category] || CATEGORY_META.runtime;
          return `
            <div class="bg-white rounded-2xl border border-stone-200/90 shadow-2xs p-4 space-y-2">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded-md border ${meta.cls}">${meta.label}</span>
                    ${item.code ? `<span class="text-[11px] font-mono font-bold text-slate-600"><bdi dir="ltr">${Utils.escapeHtml(item.code)}</bdi></span>` : ''}
                    <span class="text-[11px] tabular-nums text-stone-500">${formatDateTimeArabic(item.createdAt)}</span>
                  </div>
                  <div class="text-xs sm:text-sm font-bold text-slate-900 leading-relaxed break-words">
                    ${Utils.escapeHtml(item.message || '')}
                  </div>
                  <div class="text-[11px] text-stone-500 flex items-center gap-1.5 flex-wrap">
                    <span>المستخدم: <strong class="text-slate-700">${Utils.escapeHtml(item.userName || item.uid || '—')}</strong></span>
                    <span aria-hidden="true">·</span>
                    <span class="font-mono"><bdi dir="ltr">${Utils.escapeHtml(item.userRole || '')}</bdi></span>
                    <span aria-hidden="true">·</span>
                    <span class="font-mono"><bdi dir="ltr">${Utils.escapeHtml(item.uid || '')}</bdi></span>
                  </div>
                </div>
                <button
                  type="button"
                  class="ts-log-delete-btn w-8 h-8 rounded-lg text-stone-400 hover:text-rose-700 hover:bg-rose-50 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                  data-log-id="${Utils.escapeHtml(item.id)}"
                  aria-label="حذف السجل"
                  title="حذف السجل"
                >
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                </button>
              </div>
              ${item.context || item.url ? `
                <div class="text-[11px] font-mono text-slate-600 bg-stone-50 border border-stone-200/70 rounded-xl px-3 py-2 break-all" dir="ltr">
                  ${item.context ? `<div>${Utils.escapeHtml(item.context)}</div>` : ''}
                  ${item.url ? `<div class="text-stone-400 mt-0.5">URL: ${Utils.escapeHtml(item.url)}</div>` : ''}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;

    host.querySelector('#ts-log-search')?.addEventListener('input', (e) => {
      this.logSearchQuery = e.target.value || '';
      this.renderErrorsTab(host);
      const inp = host.querySelector('#ts-log-search');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    host.querySelector('#ts-log-cat-filter')?.addEventListener('change', (e) => {
      this.logCategoryFilter = e.target.value;
      this.renderErrorsTab(host);
    });
    host.querySelector('#ts-log-mobile-filter-btn')?.addEventListener('click', () => {
      this.openErrorsFilterSheet(host);
    });
    host.querySelector('#ts-log-reset-filters')?.addEventListener('click', () => {
      this.logCategoryFilter = 'all';
      this.renderErrorsTab(host);
    });
    host.querySelector('#ts-log-empty-reset')?.addEventListener('click', () => {
      this.logSearchQuery = '';
      this.logCategoryFilter = 'all';
      this.renderErrorsTab(host);
    });

    const handleClearAll = async () => {
      const ok = await Utils.confirm('هل تريد مسح جميع سجلات الأخطاء التقنية الحالية من قاعدة البيانات؟', 'مسح سجل الأخطاء');
      if (!ok) return;
      try {
        const count = await TechSupportService.clearAllErrorLogs();
        this.errorLogs = [];
        this.renderShell();
        Utils.showToast(`تم مسح ${arPlural(count, PLURAL_RECORDS)} ✓`, 'success');
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر مسح السجل', 'error');
      }
    };
    host.querySelector('#ts-logs-clear-all')?.addEventListener('click', handleClearAll);
    host.querySelector('#ts-logs-clear-all-mobile')?.addEventListener('click', handleClearAll);

    host.querySelectorAll('.ts-log-delete-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const logId = btn.dataset.logId;
        if (!logId) return;
        try {
          await TechSupportService.deleteErrorLog(logId);
          this.errorLogs = this.errorLogs.filter(x => x.id !== logId);
          this.renderShell();
        } catch (err) {
          Utils.showToast(err?.message || 'تعذّر حذف السجل', 'error');
        }
      });
    });
  },

  /**
   * Mobile Bottom Sheet Filter for Errors Tab
   */
  openErrorsFilterSheet(host) {
    document.getElementById('ts-log-filter-modal')?.remove();
    const sheet = document.createElement('div');
    sheet.id = 'ts-log-filter-modal';
    sheet.className = 'fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/60 backdrop-blur-xs';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');

    sheet.innerHTML = `
      <div class="w-full max-w-lg bg-white rounded-t-3xl border-t border-stone-200 shadow-2xl p-5 pb-6 space-y-4">
        <div class="w-10 h-1 rounded-full bg-stone-300 mx-auto" aria-hidden="true"></div>
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-black text-slate-900">تصفية سجل الأخطاء</h3>
          <button type="button" id="ts-log-sheet-close" aria-label="إغلاق" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-base cursor-pointer">&times;</button>
        </div>

        <div class="space-y-1">
          <label for="ts-log-sheet-cat" class="text-xs font-bold text-slate-700">نوع السجل</label>
          <select id="ts-log-sheet-cat" class="w-full min-h-[42px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
            <option value="all" ${this.logCategoryFilter === 'all' ? 'selected' : ''}>كل الأنواع</option>
            <option value="progress" ${this.logCategoryFilter === 'progress' ? 'selected' : ''}>حفظ الإنجاز</option>
            <option value="registration" ${this.logCategoryFilter === 'registration' ? 'selected' : ''}>تسجيل المواد</option>
            <option value="auth" ${this.logCategoryFilter === 'auth' ? 'selected' : ''}>المصادقة</option>
            <option value="runtime" ${this.logCategoryFilter === 'runtime' ? 'selected' : ''}>أخطاء تقنية</option>
            <option value="network" ${this.logCategoryFilter === 'network' ? 'selected' : ''}>الشبكة</option>
            <option value="support_action" ${this.logCategoryFilter === 'support_action' ? 'selected' : ''}>إجراءات الدعم الفني</option>
          </select>
        </div>

        <div class="flex items-center gap-2 pt-2">
          <button type="button" id="ts-log-sheet-reset" class="min-h-[42px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs font-bold cursor-pointer">
            إعادة ضبط
          </button>
          <button type="button" id="ts-log-sheet-apply" class="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
            تطبيق التصفية
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelector('#ts-log-sheet-close')?.addEventListener('click', close);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });

    sheet.querySelector('#ts-log-sheet-reset')?.addEventListener('click', () => {
      this.logCategoryFilter = 'all';
      close();
      this.renderErrorsTab(host);
    });

    sheet.querySelector('#ts-log-sheet-apply')?.addEventListener('click', () => {
      this.logCategoryFilter = sheet.querySelector('#ts-log-sheet-cat')?.value || 'all';
      close();
      this.renderErrorsTab(host);
    });
  }
};
