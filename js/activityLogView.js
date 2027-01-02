/**
 * Reusable Activity Log Feed View («سجل النشاط»)
 * Mounted inside both Tech Support Console («النشاط» tab) and General Supervisor Dashboard («سجل النشاط» sheet).
 * Lazy-loaded on demand with 5-minute cache, mobile filter sheet, day grouping, and cursor pagination.
 */

import { ActivityLogService, ACTIVITY_META } from './activityLogService.js';
import { Storage } from './storage.js';
import { INITIAL_DATA } from './data.js';
import { Utils, arPlural } from './utils.js';

const PLURAL_ACTIVITIES = { zero: '0 أنشطة', one: 'نشاط واحد', two: 'نشاطان', few: 'أنشطة', many: 'نشاطاً' };

function getActivityIconSvg(type) {
  if (type === 'all_assignments_completed') {
    return `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z"/></svg>`;
  }
  if (type === 'assignment_completed') {
    return `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>`;
  }
  if (type === 'task_completed') {
    return `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M5 13l4 4L19 7"/></svg>`;
  }
  if (type === 'task_uncompleted') {
    return `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M3 10h10a5 5 0 015 5v2M3 10l4-4m-4 4l4 4"/></svg>`;
  }
  if (type === 'registration_confirmed' || type === 'registration_updated') {
    return `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/></svg>`;
  }
  return `<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>`;
}

function getAssignmentCategoryCls(asgType) {
  if (asgType === 'إجباري') return 'text-[var(--cat-mandatory)] bg-[var(--cat-mandatory-soft)] border-[var(--cat-mandatory-border)]';
  if (asgType === 'مقروء') return 'text-[var(--cat-read)] bg-[var(--cat-read-soft)] border-[var(--cat-read-border)]';
  if (asgType === 'مسموع') return 'text-[var(--cat-listen)] bg-[var(--cat-listen-soft)] border-[var(--cat-listen-border)]';
  if (asgType === 'محفوظ') return 'text-[var(--cat-memorize)] bg-[var(--cat-memorize-soft)] border-[var(--cat-memorize-border)]';
  return 'text-slate-600 bg-stone-100 border-stone-200';
}

function formatRelativeArabic(val) {
  const iso = Utils.normalizeTimestampToIso(val);
  if (!iso) return 'الآن';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60000) return 'الآن';
  return `منذ ${Utils.formatDurationArabic(diffMs)}`;
}

function getDayGroupKeyAndLabel(val) {
  const iso = Utils.normalizeTimestampToIso(val);
  if (!iso) return { key: 'unknown', label: 'سجلات أخرى' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { key: 'unknown', label: 'سجلات أخرى' };

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItemDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItemDay) / (24 * 60 * 60 * 1000));

  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (diffDays === 0) return { key, label: 'اليوم' };
  if (diffDays === 1) return { key, label: 'أمس' };
  return {
    key,
    label: `${d.getDate()} ${Utils.getArabicMonthName(d.getMonth())} ${d.getFullYear()}`
  };
}

export const ActivityLogView = {
  searchQuery: '',
  typeFilter: 'all',
  mahadFilter: 'all',
  items: [],
  _isLoading: false,
  _isLoadingMore: false,

  async render(host, { canDelete = false, showRefreshButton = false, forceRefresh = false } = {}) {
    if (!host) return;
    const cached = ActivityLogService.getCachedActivities();
    if (!forceRefresh && Array.isArray(cached)) {
      this.items = cached;
      this.paint(host, { canDelete, showRefreshButton });
      // Silently verify TTL (returns immediately with 0 reads if within 5 min)
      ActivityLogService.getRecentActivities({ forceRefresh: false, maxCount: 60 })
        .then(fresh => {
          if (fresh && fresh.length !== this.items.length) {
            this.items = fresh;
            this.paint(host, { canDelete, showRefreshButton });
          }
        })
        .catch(() => {});
      return;
    }

    this._isLoading = true;
    host.innerHTML = `
      <div class="bg-white rounded-2xl border border-stone-200/90 py-14 px-5 flex flex-col items-center justify-center gap-2.5 text-stone-500">
        <svg class="w-6 h-6 animate-spin text-blue-900" viewBox="0 0 24 24" fill="none">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
        </svg>
        <p class="text-xs font-bold text-slate-700">جارٍ تحميل سجل النشاط...</p>
      </div>
    `;

    try {
      this.items = await ActivityLogService.getRecentActivities({ forceRefresh, maxCount: 60 });
    } catch (err) {
      console.warn('ActivityLogView load notice:', err);
      Utils.showToast(err?.message || 'تعذّر تحميل سجل النشاط', 'error');
      this.items = ActivityLogService.getCachedActivities() || [];
    } finally {
      this._isLoading = false;
    }

    this.paint(host, { canDelete, showRefreshButton });
  },

  paint(host, { canDelete = false, showRefreshButton = false } = {}) {
    if (!host) return;
    const mahaden = Storage.getMahaden() || INITIAL_DATA.mahaden || [];
    const q = this.searchQuery.trim().toLowerCase();

    const filtered = (this.items || []).filter(item => {
      if (this.typeFilter !== 'all' && item.type !== this.typeFilter) return false;
      if (this.mahadFilter !== 'all' && item.mahadId !== this.mahadFilter) return false;
      if (q) {
        const hay = `${item.studentName || ''} ${item.mahadName || ''} ${item.title || ''} ${item.details || ''} ${item.assignmentTitle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const activeFilterCount = (this.typeFilter !== 'all' ? 1 : 0) + (this.mahadFilter !== 'all' ? 1 : 0);
    const hasAny = (this.items || []).length > 0;
    const hasMore = ActivityLogService.hasMore();

    // Group filtered entries by calendar day
    const groups = [];
    const groupMap = new Map();
    for (const item of filtered) {
      const { key, label } = getDayGroupKeyAndLabel(item.createdAt);
      if (!groupMap.has(key)) {
        const g = { key, label, items: [] };
        groupMap.set(key, g);
        groups.push(g);
      }
      groupMap.get(key).items.push(item);
    }

    host.innerHTML = `
      <div class="space-y-3.5">
        <!-- Search & Filter Bar (Unified Mobile + Desktop) -->
        <div class="bg-white rounded-2xl border border-stone-200/90 p-3 sm:p-3.5 shadow-2xs space-y-2.5">
          <div class="flex items-center gap-2 md:grid md:grid-cols-12 md:gap-2.5">
            <div class="flex-1 ${canDelete || showRefreshButton ? 'md:col-span-5' : 'md:col-span-6'} relative">
              <input
                type="search"
                id="act-log-search"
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
              id="act-log-mobile-filter-btn"
              class="md:hidden shrink-0 min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${activeFilterCount > 0 ? 'bg-blue-50 border-blue-300 text-blue-950' : 'bg-stone-50 border-stone-200 text-slate-700 hover:bg-stone-100'}"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"/></svg>
              <span>تصفية${activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </button>

            ${showRefreshButton ? `
              <button
                type="button"
                id="act-log-refresh-btn"
                class="shrink-0 md:col-span-2 min-h-[40px] px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200/80 text-slate-700 border border-stone-200 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
              >
                <span aria-hidden="true">↻</span>
                <span class="hidden sm:inline">تحديث</span>
              </button>
            ` : ''}

            <select id="act-log-type-filter" class="hidden md:block md:col-span-3 min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800 cursor-pointer">
              <option value="all" ${this.typeFilter === 'all' ? 'selected' : ''}>كل الأنشطة</option>
              <option value="all_assignments_completed" ${this.typeFilter === 'all_assignments_completed' ? 'selected' : ''}>إكمال كافة التكاليف</option>
              <option value="assignment_completed" ${this.typeFilter === 'assignment_completed' ? 'selected' : ''}>إنجاز تكليف</option>
              <option value="task_completed" ${this.typeFilter === 'task_completed' ? 'selected' : ''}>إنجاز مهمة</option>
              <option value="task_uncompleted" ${this.typeFilter === 'task_uncompleted' ? 'selected' : ''}>تراجع عن إنجاز</option>
              <option value="registration_confirmed" ${this.typeFilter === 'registration_confirmed' ? 'selected' : ''}>تسجيل التكاليف</option>
              <option value="registration_updated" ${this.typeFilter === 'registration_updated' ? 'selected' : ''}>تحديث التكاليف</option>
              <option value="exam_submitted" ${this.typeFilter === 'exam_submitted' ? 'selected' : ''}>تسليم اختبار</option>
            </select>

            <select id="act-log-mahad-filter" class="hidden md:block ${canDelete && !showRefreshButton ? 'md:col-span-2' : 'md:col-span-2'} min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800 cursor-pointer">
              <option value="all" ${this.mahadFilter === 'all' ? 'selected' : ''}>كل المحاضن</option>
              ${mahaden.map(m => `<option value="${Utils.escapeHtml(m.id)}" ${this.mahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>`).join('')}
            </select>

            ${canDelete && hasAny ? `
              <button type="button" id="act-log-clear-all" class="hidden md:inline-flex md:col-span-2 items-center justify-center min-h-[40px] px-3 py-1.5 rounded-xl bg-transparent hover:bg-rose-50 text-rose-700 border border-rose-300 text-xs font-bold cursor-pointer whitespace-nowrap transition-colors">
                مسح السجل
              </button>
            ` : ''}
          </div>

          ${(activeFilterCount > 0 || (canDelete && hasAny)) ? `
            <div class="flex items-center justify-between gap-2 pt-2 border-t border-stone-100 text-[11px]">
              <span class="text-stone-500 font-semibold">
                المعروض: <strong class="text-slate-800">${arPlural(filtered.length, PLURAL_ACTIVITIES)}</strong>
              </span>
              <div class="flex items-center gap-3">
                ${activeFilterCount > 0 ? `<button type="button" id="act-log-reset-filters" class="font-bold text-blue-900 hover:underline cursor-pointer">إعادة ضبط</button>` : ''}
                ${canDelete && hasAny ? `<button type="button" id="act-log-clear-all-mobile" class="md:hidden font-bold text-rose-700 hover:underline cursor-pointer">مسح السجل</button>` : ''}
              </div>
            </div>
          ` : ''}
        </div>

        <!-- Activity Timeline Feed -->
        ${!hasAny ? `
          <div class="bg-white rounded-2xl border border-stone-200/90 py-14 px-5 text-center space-y-2.5">
            <div class="w-11 h-11 rounded-full bg-stone-100 border border-stone-200 text-stone-500 mx-auto flex items-center justify-center" aria-hidden="true">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
            </div>
            <div class="text-base font-black text-slate-900">لا توجد أنشطة مسجلة بعد</div>
            <p class="text-xs text-stone-500 max-w-sm mx-auto leading-relaxed">
              سيظهر هنا تلقائياً كل نشاط جديد للطلبة مثل تسجيل التكاليف، أو تحديد مهمة كتم الإنجاز، أو إكمال كافة التكاليف، أو تسليم الاختبارات.
            </p>
          </div>
        ` : filtered.length === 0 ? `
          <div class="bg-white rounded-2xl border border-stone-200/90 py-12 px-5 text-center space-y-2">
            <div class="text-sm font-black text-slate-800">لا توجد أنشطة مطابقة للبحث أو التصفية</div>
            <button type="button" id="act-log-empty-reset" class="text-xs font-bold text-blue-900 hover:underline cursor-pointer">إعادة ضبط البحث والتصفية</button>
          </div>
        ` : `
          <div class="space-y-4">
            ${groups.map(group => `
              <div class="space-y-2">
                <div class="flex items-center gap-2 px-1">
                  <span class="text-xs font-black text-slate-700">${Utils.escapeHtml(group.label)}</span>
                  <span class="text-[11px] font-semibold text-stone-400">· ${arPlural(group.items.length, PLURAL_ACTIVITIES)}</span>
                  <div class="flex-1 h-px bg-stone-200/80"></div>
                </div>

                <div class="space-y-2">
                  ${group.items.map(item => {
                    const meta = ACTIVITY_META[item.type] || ACTIVITY_META.task_completed;
                    const relTime = formatRelativeArabic(item.createdAt);
                    const absTime = Utils.formatDateTimeArabic(item.createdAt);
                    const isTechAction = item.actorRole === 'tech_support';
                    return `
                      <article class="rounded-2xl border ${meta.cardAccentCls} p-3.5 sm:p-4 shadow-2xs transition-colors">
                        <div class="flex items-start gap-3">
                          <div class="w-9 h-9 rounded-xl border ${meta.iconBgCls} flex items-center justify-center shrink-0 mt-0.5" aria-hidden="true">
                            ${getActivityIconSvg(item.type)}
                          </div>

                          <div class="min-w-0 flex-1 space-y-1.5">
                            <div class="flex items-start justify-between gap-2">
                              <div class="min-w-0 text-xs sm:text-sm text-slate-900 leading-relaxed">
                                <span class="font-black text-slate-950">${Utils.escapeHtml(item.studentName || 'طالب')}</span>
                                <span class="font-semibold text-slate-800"> ${Utils.escapeHtml(item.title || '')}</span>
                              </div>
                              ${canDelete ? `
                                <button
                                  type="button"
                                  class="act-log-delete-btn w-7 h-7 rounded-lg text-stone-400 hover:text-rose-700 hover:bg-rose-50 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                                  data-act-id="${Utils.escapeHtml(item.id)}"
                                  aria-label="حذف النشاط"
                                  title="حذف النشاط"
                                >
                                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                                </button>
                              ` : ''}
                            </div>

                            ${item.details ? `
                              <div class="text-[11px] sm:text-xs text-slate-600 leading-relaxed break-words">
                                ${Utils.escapeHtml(item.details)}
                              </div>
                            ` : ''}

                            <div class="flex items-center flex-wrap gap-1.5 pt-0.5 text-[11px]">
                              <span class="px-2 py-0.5 rounded-md border font-bold ${meta.badgeCls}">${Utils.escapeHtml(meta.label)}</span>
                              ${item.assignmentType ? `<span class="px-2 py-0.5 rounded-md border font-bold ${getAssignmentCategoryCls(item.assignmentType)}">${Utils.escapeHtml(item.assignmentType)}</span>` : ''}
                              ${item.mahadName ? `<span class="text-stone-500 font-semibold">${Utils.escapeHtml(item.mahadName)}</span>` : ''}
                              ${isTechAction ? `<span class="px-1.5 py-0.5 rounded-md bg-stone-100 border border-stone-200 text-stone-600 font-bold">بواسطة الدعم الفني</span>` : ''}
                              <span class="text-stone-300" aria-hidden="true">·</span>
                              <span class="font-semibold text-slate-700" title="${Utils.escapeHtml(absTime)}">${Utils.escapeHtml(relTime)}</span>
                              <span class="text-stone-400 tabular-nums hidden sm:inline">(${Utils.escapeHtml(absTime)})</span>
                            </div>
                          </div>
                        </div>
                      </article>
                    `;
                  }).join('')}
                </div>
              </div>
            `).join('')}

            ${hasMore ? `
              <div class="pt-1 flex justify-center">
                <button
                  type="button"
                  id="act-log-load-more"
                  class="min-h-[40px] px-5 py-2 rounded-xl bg-white hover:bg-stone-50 text-slate-800 border border-stone-300 text-xs font-bold cursor-pointer transition-colors"
                >
                  ${this._isLoadingMore ? 'جارٍ تحميل المزيد...' : 'تحميل أنشطة أقدم'}
                </button>
              </div>
            ` : ''}
          </div>
        `}
      </div>
    `;

    host.querySelector('#act-log-search')?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value || '';
      this.paint(host, { canDelete, showRefreshButton });
      const inp = host.querySelector('#act-log-search');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });

    host.querySelector('#act-log-type-filter')?.addEventListener('change', (e) => {
      this.typeFilter = e.target.value || 'all';
      this.paint(host, { canDelete, showRefreshButton });
    });

    host.querySelector('#act-log-mahad-filter')?.addEventListener('change', (e) => {
      this.mahadFilter = e.target.value || 'all';
      this.paint(host, { canDelete, showRefreshButton });
    });

    host.querySelector('#act-log-mobile-filter-btn')?.addEventListener('click', () => {
      this.openFilterSheet(host, { canDelete, showRefreshButton, mahaden });
    });

    const resetFilters = () => {
      this.typeFilter = 'all';
      this.mahadFilter = 'all';
      this.paint(host, { canDelete, showRefreshButton });
    };
    host.querySelector('#act-log-reset-filters')?.addEventListener('click', resetFilters);
    host.querySelector('#act-log-empty-reset')?.addEventListener('click', () => {
      this.searchQuery = '';
      resetFilters();
    });

    host.querySelector('#act-log-refresh-btn')?.addEventListener('click', async () => {
      await this.render(host, { canDelete, showRefreshButton, forceRefresh: true });
      Utils.showToast('تم تحديث سجل النشاط ✓', 'success');
    });

    host.querySelector('#act-log-load-more')?.addEventListener('click', async (e) => {
      if (this._isLoadingMore) return;
      this._isLoadingMore = true;
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = 'جارٍ تحميل المزيد...';
      try {
        this.items = await ActivityLogService.loadMoreActivities({ pageSize: 40 });
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر تحميل المزيد', 'error');
      } finally {
        this._isLoadingMore = false;
      }
      this.paint(host, { canDelete, showRefreshButton });
    });

    if (canDelete) {
      const handleClearAll = async () => {
        const ok = await Utils.confirm(
          'هل تريد مسح سجل النشاط الحالي من قاعدة البيانات؟ لن تتأثر تسجيلات أو إنجازات الطلبة.',
          'مسح سجل النشاط'
        );
        if (!ok) return;
        try {
          const count = await ActivityLogService.clearAllActivityLogs();
          this.items = [];
          this.paint(host, { canDelete, showRefreshButton });
          Utils.showToast(`تم مسح ${arPlural(count, PLURAL_ACTIVITIES)} ✓`, 'success');
        } catch (err) {
          Utils.showToast(err?.message || 'تعذّر مسح سجل النشاط', 'error');
        }
      };
      host.querySelector('#act-log-clear-all')?.addEventListener('click', handleClearAll);
      host.querySelector('#act-log-clear-all-mobile')?.addEventListener('click', handleClearAll);

      host.querySelectorAll('.act-log-delete-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.actId;
          if (!id) return;
          try {
            await ActivityLogService.deleteActivityLog(id);
            this.items = this.items.filter(x => x.id !== id);
            this.paint(host, { canDelete, showRefreshButton });
          } catch (err) {
            Utils.showToast(err?.message || 'تعذّر حذف النشاط', 'error');
          }
        });
      });
    }
  },

  openFilterSheet(host, { canDelete, showRefreshButton, mahaden }) {
    document.getElementById('act-log-filter-modal')?.remove();
    const sheet = document.createElement('div');
    sheet.id = 'act-log-filter-modal';
    sheet.className = 'fixed inset-0 z-[750] flex items-end justify-center bg-slate-950/60 backdrop-blur-xs';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');

    sheet.innerHTML = `
      <div class="w-full max-w-lg bg-white rounded-t-3xl border-t border-stone-200 shadow-2xl p-5 pb-6 space-y-4">
        <div class="w-10 h-1 rounded-full bg-stone-300 mx-auto" aria-hidden="true"></div>
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-black text-slate-900">تصفية سجل النشاط</h3>
          <button type="button" id="act-sheet-close" aria-label="إغلاق" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 font-bold text-base cursor-pointer">&times;</button>
        </div>

        <div class="space-y-3">
          <div class="space-y-1">
            <label for="act-sheet-type" class="text-xs font-bold text-slate-700">نوع النشاط</label>
            <select id="act-sheet-type" class="w-full min-h-[42px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="all" ${this.typeFilter === 'all' ? 'selected' : ''}>كل الأنشطة</option>
              <option value="all_assignments_completed" ${this.typeFilter === 'all_assignments_completed' ? 'selected' : ''}>إكمال كافة التكاليف</option>
              <option value="assignment_completed" ${this.typeFilter === 'assignment_completed' ? 'selected' : ''}>إنجاز تكليف</option>
              <option value="task_completed" ${this.typeFilter === 'task_completed' ? 'selected' : ''}>إنجاز مهمة</option>
              <option value="task_uncompleted" ${this.typeFilter === 'task_uncompleted' ? 'selected' : ''}>تراجع عن إنجاز</option>
              <option value="registration_confirmed" ${this.typeFilter === 'registration_confirmed' ? 'selected' : ''}>تسجيل التكاليف</option>
              <option value="registration_updated" ${this.typeFilter === 'registration_updated' ? 'selected' : ''}>تحديث التكاليف</option>
              <option value="exam_submitted" ${this.typeFilter === 'exam_submitted' ? 'selected' : ''}>تسليم اختبار</option>
            </select>
          </div>

          <div class="space-y-1">
            <label for="act-sheet-mahad" class="text-xs font-bold text-slate-700">المحضن</label>
            <select id="act-sheet-mahad" class="w-full min-h-[42px] px-3 py-2 text-sm font-semibold rounded-xl bg-stone-50 border border-stone-200 text-slate-800">
              <option value="all" ${this.mahadFilter === 'all' ? 'selected' : ''}>كل المحاضن</option>
              ${mahaden.map(m => `<option value="${Utils.escapeHtml(m.id)}" ${this.mahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="flex items-center gap-2 pt-2">
          <button type="button" id="act-sheet-reset" class="min-h-[42px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs font-bold cursor-pointer">
            إعادة ضبط
          </button>
          <button type="button" id="act-sheet-apply" class="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer">
            تطبيق التصفية
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelector('#act-sheet-close')?.addEventListener('click', close);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });

    sheet.querySelector('#act-sheet-reset')?.addEventListener('click', () => {
      this.typeFilter = 'all';
      this.mahadFilter = 'all';
      close();
      this.paint(host, { canDelete, showRefreshButton });
    });

    sheet.querySelector('#act-sheet-apply')?.addEventListener('click', () => {
      this.typeFilter = sheet.querySelector('#act-sheet-type')?.value || 'all';
      this.mahadFilter = sheet.querySelector('#act-sheet-mahad')?.value || 'all';
      close();
      this.paint(host, { canDelete, showRefreshButton });
    });
  }
};
