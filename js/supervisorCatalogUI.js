/**
 * Supervisor Assignments Catalog UI (Mobile-First Compact Hierarchy)
 * - Registration Rules card (quota, Latin-digit date range, status line, bottom Save button)
 * - Top publication banner («N تكليف في المسودة · نشر الكل») + secondary tools
 * - Search + Status filter chips (الكل / مسودة / منشور) + single «+ إضافة» + multi-select «تحديد»
 * - Flattened hierarchy: 1 card per section, flat divider rows for folders, borderless ~64px rows for items
 * - Unified soft-navy hours badge, mixed-state-only «مسودة» tag, ⋮ kebab menu, and bulk actions bar
 */

import { AssignmentService } from './assignmentService.js';
import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { StudentRegistrationWizard } from './studentRegistrationWizard.js';
import { Storage } from './storage.js';
import { Utils } from './utils.js';

const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

export const SupervisorCatalogUI = {
  openTypes: new Set(),
  openFolders: new Set(),
  searchQuery: '',
  publishFilter: 'all', // 'all' | 'draft' | 'published'
  selectionMode: false,
  selectedIds: new Set(),
  bulkHoursOpen: false,
  openMenuId: null,
  rulesExpanded: null, // null = auto (collapsed when configured), true/false = user override
  _activeDatePickerField: null, // 'start' | 'end' | null
  _datePickerYear: null,
  _datePickerMonth: null,
  _justSavedRulesUntil: 0,
  _justSavedResetTimer: null,
  _docClickBound: null,
  _docKeyBound: null,

  /**
   * Convert any Arabic-Indic / Persian digits to standard Latin 0-9 digits
   */
  _toLatinDigits(value) {
    return String(value ?? '')
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  },

  /**
   * Format day count in Arabic with Latin digits
   */
  _formatDaysAr(n) {
    const num = Math.max(0, Math.round(Number(n) || 0));
    if (num === 1) return 'يوم واحد';
    if (num === 2) return 'يومين';
    if (num >= 3 && num <= 10) return `${num} أيام`;
    return `${num} يوماً`;
  },

  /**
   * Format student count cleanly with Latin digits
   */
  _formatStudentCount(n) {
    const num = Math.max(0, Math.round(Number(n) || 0));
    return `<bdi dir="ltr">${num}</bdi> طالب`;
  },

  /**
   * Format assignment count cleanly in Arabic with Latin digits (e.g. «71 تكليفاً»)
   */
  _formatAssignmentsCountAr(n) {
    const num = Math.max(0, Math.round(Number(n) || 0));
    if (num === 1) return 'تكليف واحد';
    if (num === 2) return 'تكليفان';
    if (num >= 3 && num <= 10) return `<bdi dir="ltr">${num}</bdi> تكاليف`;
    return `<bdi dir="ltr">${num}</bdi> تكليفاً`;
  },

  /**
   * Format YYYY-MM-DD concisely as Latin day + Arabic month (e.g. «28 يناير»)
   */
  _formatDayMonthLatin(dateStr) {
    const d = this._parseLocalDate(dateStr);
    if (!d) return '';
    return `${d.getDate()} ${ARABIC_MONTHS[d.getMonth()]}`;
  },

  /**
   * Build 1-line collapsed summary for Registration Rules card (e.g. «12 ساعة · 3 متون · حتى 28 يناير»)
   */
  _buildRulesCollapsedSummary(rlHours, endDateStr, hasMemAssignments) {
    const parts = [];
    const parsedRL = AssignmentService.parsePositiveHours(rlHours);
    if (parsedRL !== null) {
      parts.push(`<bdi dir="ltr">${this._toLatinDigits(AssignmentService.formatHoursNumber(parsedRL))}</bdi> ساعة`);
    }
    if (hasMemAssignments) {
      parts.push('<bdi dir="ltr">3</bdi> متون');
    }
    const endDayMonth = this._formatDayMonthLatin(endDateStr);
    if (endDayMonth) {
      parts.push(`حتى ${Utils.escapeHtml(endDayMonth)}`);
    }
    return parts.join(' <span class="text-stone-300" aria-hidden="true">·</span> ');
  },

  /**
   * Parse YYYY-MM-DD cleanly into local midnight Date
   */
  _parseLocalDate(dateStr) {
    const clean = this._toLatinDigits(dateStr).trim();
    if (!clean || !/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
    const [y, m, d] = clean.split('-').map(Number);
    return new Date(y, m - 1, d);
  },

  /**
   * Format YYYY-MM-DD as Latin DD/MM/YYYY for consistent Latin display inside date inputs on all mobile OSes
   */
  _formatDateInputLatin(dateStr) {
    const d = this._parseLocalDate(dateStr);
    if (!d) return 'غير محدد';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  },

  /**
   * Format unified date range with Arabic month names and Latin digits:
   * e.g. "25 أكتوبر – 25 نوفمبر 2026"
   */
  formatDateRangeLatin(startStr, endStr) {
    const s = this._parseLocalDate(startStr);
    const e = this._parseLocalDate(endStr);
    if (!s || !e) return '';
    const sDay = s.getDate();
    const sMonth = ARABIC_MONTHS[s.getMonth()];
    const sYear = s.getFullYear();
    const eDay = e.getDate();
    const eMonth = ARABIC_MONTHS[e.getMonth()];
    const eYear = e.getFullYear();
    if (sYear === eYear) {
      return `${sDay} ${sMonth} – ${eDay} ${eMonth} ${eYear}`;
    }
    return `${sDay} ${sMonth} ${sYear} – ${eDay} ${eMonth} ${eYear}`;
  },

  /**
   * Compute unified schedule status badge + clear detail line beside it
   */
  getScheduleStatusInfo(startStr, endStr) {
    const s = this._parseLocalDate(startStr);
    const e = this._parseLocalDate(endStr);
    if (!s || !e) {
      return {
        state: 'unknown',
        label: 'غير مضبوط',
        badgeClass: 'bg-stone-100 text-stone-600 border-stone-200',
        daysLeft: null
      };
    }
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayMs = 24 * 60 * 60 * 1000;

    if (today < s) {
      const daysUntilStart = Math.max(1, Math.round((s - today) / dayMs));
      return {
        state: 'upcoming',
        label: `لم يبدأ · بعد ${this._formatDaysAr(daysUntilStart)}`,
        badgeClass: 'bg-stone-100 text-slate-700 border-stone-200',
        daysLeft: Math.ceil((e - today) / dayMs)
      };
    }
    if (today > e) {
      const daysAgo = Math.max(1, Math.round((today - e) / dayMs));
      return {
        state: 'ended',
        label: `مغلق · انتهى منذ ${this._formatDaysAr(daysAgo)}`,
        badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
        daysLeft: 0
      };
    }
    const daysLeft = Math.max(0, Math.round((e - today) / dayMs));
    const isNearEnd = daysLeft <= 3;
    const label = daysLeft === 0
      ? 'مفتوح · اليوم الأخير'
      : `مفتوح · متبقٍ ${this._formatDaysAr(daysLeft)}`;
    return {
      state: 'active',
      label,
      badgeClass: isNearEnd
        ? 'bg-amber-50 text-amber-900 border-amber-300'
        : 'bg-emerald-50 text-emerald-800 border-emerald-200',
      daysLeft,
      isNearEnd
    };
  },

  /**
   * Unified category icon SVG per assignment section
   */
  _getSectionIconSvg(type) {
    return AssignmentService.getTypeIconSvg(type, 'w-4 h-4');
  },

  /**
   * Short 1-line note shown inside the expanded section body
   */
  _getShortSectionNote(type, requiredRLHours = 12) {
    const rlNum = this._toLatinDigits(AssignmentService.formatHoursNumber(AssignmentService.parsePositiveHours(requiredRLHours) ?? 12));
    if (type === 'إجباري') return 'تكاليف المسار الإلزامي لجميع الطلاب';
    if (type === 'مقروء') return `ضمن نصاب ${rlNum} ساعة (مع المسموع)`;
    if (type === 'مسموع') return `ضمن نصاب ${rlNum} ساعة (مع المقروء)`;
    if (type === 'محفوظ') return '3 متون مطلوبة قبل نهاية المرحلة';
    return '';
  },

  /**
   * Close any currently open kebab (⋮) dropdown menu cleanly (item menus + toolbar menu)
   */
  _closeOpenKebabMenu() {
    this.openMenuId = null;
    document.querySelectorAll('.sup-asg-kebab-menu, #sup-catalog-toolbar-more-menu').forEach(m => m.classList.add('hidden'));
    document.querySelectorAll('.sup-asg-kebab-btn, #sup-catalog-toolbar-more-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
  },

  /**
   * Attach one-time document listeners to dismiss kebab menus on outside click / Escape
   */
  _ensureGlobalMenuDismiss() {
    if (!this._docClickBound) {
      this._docClickBound = (e) => {
        if (!this.openMenuId) return;
        if (e.target.closest('.sup-asg-kebab-wrap') || e.target.closest('#sup-catalog-toolbar-more-wrap')) return;
        this._closeOpenKebabMenu();
      };
      document.addEventListener('click', this._docClickBound);
    }
    if (!this._docKeyBound) {
      this._docKeyBound = (e) => {
        if (e.key === 'Escape' && this.openMenuId) {
          this._closeOpenKebabMenu();
        }
      };
      document.addEventListener('keydown', this._docKeyBound);
    }
  },

  render(supervisorView, container) {
    if (!container) return;

    this._ensureGlobalMenuDismiss();
    this.openMenuId = null;

    if (this._justSavedResetTimer) {
      clearTimeout(this._justSavedResetTimer);
      this._justSavedResetTimer = null;
    }

    const rawAssignments = supervisorView.cachedAssignments || [];
    const assignments = AssignmentService.sortAssignments(rawAssignments);
    const validIds = new Set(assignments.map(a => a.id));
    // Prune stale selected IDs after reload/delete
    for (const sid of Array.from(this.selectedIds)) {
      if (!validIds.has(sid)) this.selectedIds.delete(sid);
    }
    if (assignments.length === 0) {
      this.selectionMode = false;
      this.selectedIds.clear();
      this.bulkHoursOpen = false;
    }

    const config = supervisorView.cachedAssignmentsConfig || AssignmentRegistrationService.getCachedConfig();
    const requiredRLHours = AssignmentRegistrationService.getRequiredReadingListeningHours(config);

    const savedSchedule = Storage.getUnifiedSchedule();
    const unifiedStartDate = this._toLatinDigits(savedSchedule?.startDate || assignments[0]?.startDate || '2026-09-01');
    const unifiedEndDate = this._toLatinDigits(savedSchedule?.endDate || assignments[0]?.endDate || '2026-10-30');

    const scheduleStatus = this.getScheduleStatusInfo(unifiedStartDate, unifiedEndDate);
    const missingHoursCount = assignments.filter(a => AssignmentService.getAssignmentHours(a) === null).length;
    const hasAssignments = assignments.length > 0;
    const publishedCount = assignments.filter(a => AssignmentService.isPublished(a)).length;
    const draftCount = assignments.length - publishedCount;
    const allPublished = hasAssignments && draftCount === 0;
    if (publishedCount === 0 && this.publishFilter !== 'all') {
      this.publishFilter = 'all';
    }

    const rulesConfigured = scheduleStatus.state !== 'unknown' && requiredRLHours > 0;
    const isRulesExpanded = this.rulesExpanded !== null ? this.rulesExpanded : !rulesConfigured;

    const regsMap = supervisorView.cachedRegistrationsMap || AssignmentRegistrationService.getCachedAllRegistrations() || {};
    const confirmedRegsCount = Object.values(regsMap).filter(
      (r) => r && r.status === 'confirmed' && r.reopened !== true
    ).length;

    // Optional Memorization summary inside the Registration Rules card when memorization texts exist
    const memAssignments = assignments.filter(a => AssignmentService.getAssignmentType(a) === 'محفوظ');
    let memWeightSummary = '';
    if (memAssignments.length > 0) {
      const memHourSet = new Set(
        memAssignments
          .map(a => AssignmentService.getAssignmentHours(a))
          .filter(v => v !== null)
      );
      if (memHourSet.size === 1) {
        const singleWeight = Array.from(memHourSet)[0];
        memWeightSummary = `لكل متن ${AssignmentService.formatHoursLabel(singleWeight)}`;
      } else {
        memWeightSummary = `${memAssignments.length} متون متاحة`;
      }
    }

    const isJustSaved = Date.now() < (this._justSavedRulesUntil || 0);
    const rulesCollapsedSummaryHtml = this._buildRulesCollapsedSummary(requiredRLHours, unifiedEndDate, memAssignments.length > 0);

    container.innerHTML = `
      <div class="space-y-4">
        <!-- Registration Rules Card (قواعد التسجيل — Whole Card Clickable, 1-Line Collapsed Summary) -->
        <section id="sup-rules-card" class="rounded-2xl bg-stone-50/85 border border-stone-200 overflow-hidden transition-colors ${isRulesExpanded ? '' : 'hover:border-blue-900/25 cursor-pointer'}">
          <button
            type="button"
            id="sup-rules-toggle-btn"
            aria-expanded="${isRulesExpanded ? 'true' : 'false'}"
            aria-controls="sup-rules-body"
            class="w-full px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between gap-2.5 text-right hover:bg-stone-100/70 transition-colors cursor-pointer"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-2 flex-wrap min-w-0">
                <h4 class="text-sm sm:text-base font-black text-slate-900 whitespace-nowrap">قواعد التسجيل</h4>
                <span id="sup-rules-status-badge" class="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold border tabular-nums shrink-0 ${scheduleStatus.badgeClass}">
                  ${Utils.escapeHtml(scheduleStatus.label)}
                </span>
              </div>
              <div id="sup-rules-collapsed-summary" class="${isRulesExpanded || !rulesCollapsedSummaryHtml ? 'hidden' : 'block'} text-[11px] sm:text-xs font-semibold text-stone-500 tabular-nums leading-snug truncate">
                ${rulesCollapsedSummaryHtml}
              </div>
            </div>
            <div class="flex items-center gap-1.5 text-stone-500 shrink-0">
              <span id="sup-rules-toggle-label" class="text-[11px] font-bold text-blue-900">${isRulesExpanded ? 'طي' : 'تعديل'}</span>
              <svg id="sup-rules-toggle-chevron" class="w-4 h-4 text-stone-400 transition-transform duration-200 ${isRulesExpanded ? 'rotate-180 text-blue-900' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
              </svg>
            </div>
          </button>

          <div id="sup-rules-body" class="${isRulesExpanded ? '' : 'hidden'} px-4 pb-4 pt-3.5 sm:px-5 sm:pb-5 border-t border-stone-200/80 space-y-3.5">
          <!-- Fields: Quota + Single-Row Start/End Dates (من | إلى) with guaranteed Latin numerals -->
          <div class="space-y-3">
            <div class="space-y-1">
              <label for="sup-rule-rl-hours" class="block text-xs font-bold text-slate-800">نصاب المقروء + المسموع (ساعات)</label>
              <input
                type="text"
                inputmode="decimal"
                id="sup-rule-rl-hours"
                value="${this._toLatinDigits(AssignmentService.formatHoursNumber(requiredRLHours))}"
                placeholder="12"
                class="w-full min-h-[44px] px-3.5 py-2 text-sm font-black tabular-nums rounded-xl bg-white border border-stone-300 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15 focus:outline-hidden text-slate-950"
              />
            </div>

            <!-- Date Range Row: Always 2 columns (من | إلى) with reliable in-DOM calendar picker -->
            <div class="space-y-2">
              <div class="grid grid-cols-2 gap-2.5 sm:gap-3">
                <div class="space-y-1 min-w-0">
                  <label for="sup-rule-start-trigger" class="block text-xs font-bold text-slate-800 truncate">بداية التسجيل</label>
                  <button
                    type="button"
                    id="sup-rule-start-trigger"
                    data-date-field="start"
                    aria-expanded="false"
                    aria-controls="sup-rule-date-popover"
                    class="sup-date-trigger w-full min-h-[44px] px-3 py-2 rounded-xl bg-white border border-stone-300 hover:border-blue-900/60 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15 focus:outline-hidden flex items-center justify-between gap-1.5 cursor-pointer transition-colors"
                  >
                    <bdi dir="ltr" id="sup-rule-start-display" class="text-xs sm:text-sm font-extrabold text-slate-900 tabular-nums truncate">
                      ${Utils.escapeHtml(this._formatDateInputLatin(unifiedStartDate))}
                    </bdi>
                    <svg class="w-4 h-4 text-stone-400 shrink-0 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                    </svg>
                  </button>
                  <input type="hidden" id="sup-rule-start-date" value="${Utils.escapeHtml(unifiedStartDate)}" />
                </div>

                <div class="space-y-1 min-w-0">
                  <label for="sup-rule-end-trigger" class="block text-xs font-bold text-slate-800 truncate">نهاية التسجيل</label>
                  <button
                    type="button"
                    id="sup-rule-end-trigger"
                    data-date-field="end"
                    aria-expanded="false"
                    aria-controls="sup-rule-date-popover"
                    class="sup-date-trigger w-full min-h-[44px] px-3 py-2 rounded-xl bg-white border border-stone-300 hover:border-blue-900/60 focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15 focus:outline-hidden flex items-center justify-between gap-1.5 cursor-pointer transition-colors"
                  >
                    <bdi dir="ltr" id="sup-rule-end-display" class="text-xs sm:text-sm font-extrabold text-slate-900 tabular-nums truncate">
                      ${Utils.escapeHtml(this._formatDateInputLatin(unifiedEndDate))}
                    </bdi>
                    <svg class="w-4 h-4 text-stone-400 shrink-0 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                    </svg>
                  </button>
                  <input type="hidden" id="sup-rule-end-date" value="${Utils.escapeHtml(unifiedEndDate)}" />
                </div>
              </div>

              <!-- Inline Calendar Popover (works everywhere including iframes & mobile, always Latin numerals) -->
              <div id="sup-rule-date-popover" class="hidden rounded-2xl bg-white border border-blue-900/20 shadow-md p-3 sm:p-3.5 space-y-2.5"></div>
            </div>

            ${memAssignments.length > 0 ? `
              <!-- Memorization Rule Summary inside Registration Rules Card -->
              <div class="flex items-center justify-between gap-2 flex-wrap px-3.5 py-2.5 rounded-xl bg-white border border-stone-200/90 text-xs">
                <span class="font-bold text-slate-700">
                  المحفوظ: <strong class="font-extrabold text-slate-900 tabular-nums">3 متون</strong>
                  <span class="text-stone-500 font-medium">(خلال مرحلة التأهيل)</span>
                </span>
                <span class="font-extrabold text-blue-950 tabular-nums">${Utils.escapeHtml(memWeightSummary)}</span>
              </div>
            ` : ''}
          </div>

          <!-- Full-Width Bottom Save Button -->
          <button
            type="button"
            id="sup-rules-save-btn"
            disabled
            class="w-full min-h-[46px] px-5 py-2.5 text-sm font-black rounded-xl transition-all ${
              isJustSaved
                ? 'bg-emerald-700 text-white cursor-default'
                : 'bg-stone-200 text-stone-500 cursor-not-allowed'
            }"
          >${isJustSaved ? 'تم الحفظ ✓' : 'حفظ'}</button>
          </div>
        </section>

        ${!hasAssignments ? `
          <!-- Clean Empty State -->
          <div class="py-12 px-5 text-center rounded-2xl border border-dashed border-stone-300 bg-white space-y-2.5">
            <div class="text-sm sm:text-base font-black text-slate-800">لا توجد تكاليف بعد</div>
            <p class="text-xs text-stone-500 max-w-sm mx-auto">أضف التكاليف من زر «+ إضافة تكليف جديد» بالأعلى، ثم انقر «نشر الكل» لإظهارها للطلاب.</p>
          </div>
        ` : `
          <!-- Publication Status Banner -->
          <section class="px-3.5 py-3 sm:px-4 rounded-2xl border space-y-2.5 ${
            allPublished
              ? 'bg-emerald-50/70 border-emerald-200/90'
              : 'bg-amber-50/80 border-amber-200/90'
          }">
            <div class="flex items-center justify-between gap-2.5 flex-wrap">
              <div class="flex items-center gap-2 min-w-0 text-xs sm:text-sm font-black tabular-nums ${allPublished ? 'text-emerald-950' : 'text-amber-950'}">
                <span class="w-2 h-2 rounded-full shrink-0 ${allPublished ? 'bg-emerald-600' : 'bg-amber-500'}"></span>
                ${draftCount > 0
                  ? `<span><bdi dir="ltr">${draftCount}</bdi> تكليف في المسودة</span>`
                  : `<span>جميع التكاليف منشورة (<bdi dir="ltr">${publishedCount}</bdi>)</span>`
                }
              </div>

              ${draftCount > 0 ? `
                <button
                  type="button"
                  id="sup-catalog-publish-btn"
                  class="px-3.5 py-1.5 min-h-[36px] text-xs font-extrabold text-white bg-blue-900 hover:bg-blue-950 rounded-xl shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >نشر الكل</button>
              ` : ''}
            </div>

            <!-- Compact Secondary Actions Row -->
            <div class="flex items-center gap-2 flex-wrap pt-2 border-t ${allPublished ? 'border-emerald-200/70' : 'border-amber-200/70'}">
              <button
                type="button"
                id="sup-catalog-preview-student-btn"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-[11px] sm:text-xs font-bold text-blue-950 bg-white hover:bg-blue-50 border border-blue-200 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                </svg>
                <span>معاينة كطالب</span>
              </button>
              ${publishedCount > 0 ? `
                <button
                  type="button"
                  id="sup-catalog-unpublish-btn"
                  class="px-3 py-1.5 min-h-[36px] text-[11px] sm:text-xs font-bold text-slate-700 bg-white hover:bg-stone-100 border border-stone-200 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >إخفاء الكل</button>
              ` : ''}
              ${confirmedRegsCount > 0 ? `
                <button
                  type="button"
                  id="sup-catalog-new-cycle-btn"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-[11px] sm:text-xs font-bold text-blue-950 bg-white hover:bg-blue-50 border border-blue-200 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                  title="أرشفة اختيارات الدورة الحالية للطلاب المسجلين وفتح دورة تسجيل جديدة دون تكرار ما سبق إنجازه"
                >
                  <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
                  </svg>
                  <span>دورة جديدة (<bdi dir="ltr">${confirmedRegsCount}</bdi>)</span>
                </button>
              ` : ''}
            </div>
          </section>

          <!-- Inline Student Preview Slot -->
          <div id="sup-catalog-student-preview-slot" class="hidden"></div>

          <!-- Top Toolbar: Search + Status Filter (الكل/مسودة/منشور) + Toolbar ⋮ Menu + Multi-Select «تحديد» -->
          <div class="space-y-2.5">
            <!-- Row 1: Search Input + Toolbar ⋮ Menu (with «نشر الكل (N)») -->
            <div class="flex items-center gap-2">
              <div class="relative flex-1 min-w-0">
                <input
                  type="search"
                  id="sup-catalog-search"
                  value="${Utils.escapeHtml(this.searchQuery)}"
                  placeholder="ابحث باسم التكليف أو المجلد..."
                  class="w-full min-h-[44px] pr-9 pl-8 py-2 text-xs sm:text-sm rounded-xl bg-stone-50 border border-stone-200 focus:bg-white focus:border-blue-900 focus:ring-2 focus:ring-blue-900/15 focus:outline-hidden text-slate-900 font-medium"
                />
                <span class="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" aria-hidden="true">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/></svg>
                </span>
                <button
                  type="button"
                  id="sup-catalog-search-clear"
                  class="${this.searchQuery ? '' : 'hidden'} absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-xs font-bold text-stone-500 hover:text-slate-900 rounded-md cursor-pointer"
                  aria-label="مسح البحث"
                >✕</button>
              </div>

              <div class="relative shrink-0" id="sup-catalog-toolbar-more-wrap">
                <button
                  type="button"
                  id="sup-catalog-toolbar-more-btn"
                  aria-haspopup="menu"
                  aria-expanded="false"
                  aria-controls="sup-catalog-toolbar-more-menu"
                  aria-label="خيارات التكاليف"
                  title="خيارات التكاليف"
                  class="w-10 min-h-[44px] flex items-center justify-center rounded-xl bg-white hover:bg-stone-100 text-slate-700 border border-stone-200 shadow-2xs transition-colors cursor-pointer"
                >
                  <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="5.5" r="1.75"/>
                    <circle cx="12" cy="12" r="1.75"/>
                    <circle cx="12" cy="18.5" r="1.75"/>
                  </svg>
                </button>
                <div
                  id="sup-catalog-toolbar-more-menu"
                  role="menu"
                  class="hidden absolute left-0 top-full mt-1.5 w-52 rounded-2xl bg-white border border-stone-200 shadow-lg py-1 z-40 text-right"
                >
                  <button
                    type="button"
                    role="menuitem"
                    id="sup-toolbar-select-toggle-item"
                    data-toolbar-action="toggle_selection"
                    class="sup-toolbar-menu-action w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-extrabold ${this.selectionMode ? 'text-blue-900 bg-blue-50/70' : 'text-slate-800 hover:bg-stone-50'} transition-colors cursor-pointer text-right"
                  >
                    <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/>
                    </svg>
                    <span>${this.selectionMode ? 'إنهاء التحديد المتعدد' : 'تحديد متعدد'}</span>
                  </button>
                  <div class="my-1 border-t border-stone-100"></div>
                  ${draftCount > 0 ? `
                    <button
                      type="button"
                      role="menuitem"
                      data-toolbar-action="publish_all"
                      class="sup-toolbar-menu-action w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-extrabold text-blue-950 hover:bg-blue-50/70 transition-colors cursor-pointer text-right tabular-nums"
                    >
                      <svg class="w-4 h-4 text-emerald-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/>
                      </svg>
                      <span>نشر الكل (<bdi dir="ltr">${draftCount}</bdi>)</span>
                    </button>
                  ` : ''}
                  ${publishedCount > 0 ? `
                    <button
                      type="button"
                      role="menuitem"
                      data-toolbar-action="unpublish_all"
                      class="sup-toolbar-menu-action w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer text-right"
                    >
                      <svg class="w-4 h-4 text-stone-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M3 3l18 18"/>
                      </svg>
                      <span>إخفاء الكل عن الطلاب</span>
                    </button>
                  ` : ''}
                  <button
                    type="button"
                    role="menuitem"
                    data-toolbar-action="preview"
                    class="sup-toolbar-menu-action w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer text-right"
                  >
                    <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                    </svg>
                    <span>معاينة كطالب</span>
                  </button>
                  ${confirmedRegsCount > 0 ? `
                    <div class="my-1 border-t border-stone-100"></div>
                    <button
                      type="button"
                      role="menuitem"
                      data-toolbar-action="new_cycle"
                      class="sup-toolbar-menu-action w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-blue-950 hover:bg-blue-50/70 transition-colors cursor-pointer text-right tabular-nums"
                    >
                      <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/>
                      </svg>
                      <span>بدء دورة جديدة (<bdi dir="ltr">${confirmedRegsCount}</bdi>)</span>
                    </button>
                  ` : ''}
                </div>
              </div>
            </div>

            ${publishedCount > 0 ? `
              <!-- Row 2: Publish Status Filter Pills (shown only once >= 1 item is published) -->
              <div class="flex items-center gap-2 flex-wrap">
                <div class="inline-flex items-center p-1 rounded-xl bg-stone-100 border border-stone-200/80 gap-0.5" role="tablist" aria-label="تصفية حسب حالة النشر">
                  <button
                    type="button"
                    data-pub-filter="all"
                    class="sup-pub-filter-btn min-h-[34px] px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums whitespace-nowrap ${
                      this.publishFilter === 'all'
                        ? 'bg-white text-blue-950 shadow-2xs'
                        : 'text-stone-600 hover:text-slate-900'
                    }"
                  >الكل (<bdi dir="ltr">${assignments.length}</bdi>)</button>
                  <button
                    type="button"
                    data-pub-filter="draft"
                    class="sup-pub-filter-btn min-h-[34px] px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums whitespace-nowrap ${
                      this.publishFilter === 'draft'
                        ? 'bg-white text-blue-950 shadow-2xs'
                        : 'text-stone-600 hover:text-slate-900'
                    }"
                  >مسودة (<bdi dir="ltr">${draftCount}</bdi>)</button>
                  <button
                    type="button"
                    data-pub-filter="published"
                    class="sup-pub-filter-btn min-h-[34px] px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums whitespace-nowrap ${
                      this.publishFilter === 'published'
                        ? 'bg-white text-blue-950 shadow-2xs'
                        : 'text-stone-600 hover:text-slate-900'
                    }"
                  >منشور (<bdi dir="ltr">${publishedCount}</bdi>)</button>
                </div>
              </div>
            ` : ''}
          </div>

          <!-- Bulk Actions Bar (shown in multi-select mode) -->
          <div id="sup-catalog-bulk-bar" class="${this.selectionMode ? '' : 'hidden'}"></div>

          ${missingHoursCount > 0 ? `
            <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-semibold">
              تنبيه: يوجد <bdi dir="ltr">${missingHoursCount}</bdi> تكليف بدون وزن بالساعات. لن يظهر للطالب في التسجيل حتى تُحدّد وزنه.
            </div>
          ` : ''}

          <!-- Flattened Section Cards -->
          <div id="sup-catalog-accordions" class="space-y-3"></div>
        `}
      </div>
    `;

    // ---- Registration Rules Card bindings ----
    const rlInp = container.querySelector('#sup-rule-rl-hours');
    const startInp = container.querySelector('#sup-rule-start-date');
    const endInp = container.querySelector('#sup-rule-end-date');
    const startDisplay = container.querySelector('#sup-rule-start-display');
    const endDisplay = container.querySelector('#sup-rule-end-display');
    const saveBtn = container.querySelector('#sup-rules-save-btn');
    let isSavingRules = false;

    const isFormDirty = () => {
      const rlRaw = this._toLatinDigits(rlInp?.value || '').trim();
      const parsedRL = AssignmentService.parsePositiveHours(rlRaw);
      const rlChanged = parsedRL !== null
        ? AssignmentService.toHourUnits(parsedRL) !== AssignmentService.toHourUnits(requiredRLHours)
        : rlRaw !== this._toLatinDigits(AssignmentService.formatHoursNumber(requiredRLHours));
      const startChanged = (startInp?.value || '') !== unifiedStartDate;
      const endChanged = (endInp?.value || '') !== unifiedEndDate;
      return rlChanged || startChanged || endChanged;
    };

    const syncSaveButtonState = () => {
      if (!saveBtn || isSavingRules) return;
      const dirty = isFormDirty();
      if (dirty) {
        this._justSavedRulesUntil = 0;
        saveBtn.disabled = false;
        saveBtn.textContent = 'حفظ';
        saveBtn.className = 'w-full min-h-[46px] px-5 py-2.5 text-sm font-black rounded-xl transition-all bg-blue-900 hover:bg-blue-950 text-white shadow-xs cursor-pointer';
      } else if (Date.now() < (this._justSavedRulesUntil || 0)) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'تم الحفظ ✓';
        saveBtn.className = 'w-full min-h-[46px] px-5 py-2.5 text-sm font-black rounded-xl transition-all bg-emerald-700 text-white cursor-default';
      } else {
        saveBtn.disabled = true;
        saveBtn.textContent = 'حفظ';
        saveBtn.className = 'w-full min-h-[46px] px-5 py-2.5 text-sm font-black rounded-xl transition-all bg-stone-200 text-stone-500 cursor-not-allowed';
      }
    };

    if (isJustSaved) {
      const remainingMs = Math.max(250, this._justSavedRulesUntil - Date.now());
      this._justSavedResetTimer = setTimeout(() => {
        this._justSavedRulesUntil = 0;
        syncSaveButtonState();
      }, remainingMs);
    }

    const syncCollapsedSummary = () => {
      const summaryEl = container.querySelector('#sup-rules-collapsed-summary');
      if (!summaryEl) return;
      const rlVal = this._toLatinDigits(rlInp?.value || '');
      const eVal = endInp?.value || '';
      const html = this._buildRulesCollapsedSummary(rlVal, eVal, memAssignments.length > 0);
      summaryEl.innerHTML = html;
      const isOpen = rulesBody ? !rulesBody.classList.contains('hidden') : Boolean(this.rulesExpanded);
      summaryEl.classList.toggle('hidden', isOpen || !html);
      summaryEl.classList.toggle('block', !isOpen && Boolean(html));
    };

    const syncDatePreview = () => {
      const sVal = startInp?.value || '';
      const eVal = endInp?.value || '';
      if (startDisplay) startDisplay.textContent = this._formatDateInputLatin(sVal);
      if (endDisplay) endDisplay.textContent = this._formatDateInputLatin(eVal);

      const badgeEl = container.querySelector('#sup-rules-status-badge');
      const info = this.getScheduleStatusInfo(sVal, eVal);
      if (badgeEl) {
        badgeEl.className = `inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold border tabular-nums shrink-0 ${info.badgeClass}`;
        badgeEl.textContent = info.label;
      }
      syncCollapsedSummary();
      syncSaveButtonState();
    };

    const datePopover = container.querySelector('#sup-rule-date-popover');
    const startTrigger = container.querySelector('#sup-rule-start-trigger');
    const endTrigger = container.querySelector('#sup-rule-end-trigger');
    this._activeDatePickerField = null;

    const toIsoDate = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    const closeDatePicker = () => {
      this._activeDatePickerField = null;
      if (datePopover) {
        datePopover.classList.add('hidden');
        datePopover.innerHTML = '';
      }
      startTrigger?.setAttribute('aria-expanded', 'false');
      endTrigger?.setAttribute('aria-expanded', 'false');
      startTrigger?.classList.remove('border-blue-900', 'ring-2', 'ring-blue-900/15');
      endTrigger?.classList.remove('border-blue-900', 'ring-2', 'ring-blue-900/15');
    };

    const rulesCard = container.querySelector('#sup-rules-card');
    const rulesToggleBtn = container.querySelector('#sup-rules-toggle-btn');
    const rulesBody = container.querySelector('#sup-rules-body');
    const rulesToggleLabel = container.querySelector('#sup-rules-toggle-label');
    const rulesToggleChevron = container.querySelector('#sup-rules-toggle-chevron');
    const setRulesExpanded = (nextOpen) => {
      this.rulesExpanded = Boolean(nextOpen);
      rulesBody?.classList.toggle('hidden', !this.rulesExpanded);
      rulesToggleBtn?.setAttribute('aria-expanded', this.rulesExpanded ? 'true' : 'false');
      if (rulesToggleLabel) rulesToggleLabel.textContent = this.rulesExpanded ? 'طي' : 'تعديل';
      if (rulesToggleChevron) {
        rulesToggleChevron.classList.toggle('rotate-180', this.rulesExpanded);
        rulesToggleChevron.classList.toggle('text-blue-900', this.rulesExpanded);
      }
      if (rulesCard) {
        rulesCard.classList.toggle('cursor-pointer', !this.rulesExpanded);
        rulesCard.classList.toggle('hover:border-blue-900/25', !this.rulesExpanded);
      }
      syncCollapsedSummary();
      if (!this.rulesExpanded) closeDatePicker();
    };
    rulesToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const currentlyOpen = rulesBody ? !rulesBody.classList.contains('hidden') : Boolean(this.rulesExpanded);
      setRulesExpanded(!currentlyOpen);
    });
    rulesCard?.addEventListener('click', (e) => {
      const currentlyOpen = rulesBody ? !rulesBody.classList.contains('hidden') : Boolean(this.rulesExpanded);
      if (!currentlyOpen) {
        setRulesExpanded(true);
      } else if (e.target === rulesCard || e.target === rulesBody) {
        setRulesExpanded(false);
      }
    });

    const renderDatePicker = () => {
      if (!datePopover || !this._activeDatePickerField) return;
      const isStart = this._activeDatePickerField === 'start';
      const currentStart = startInp?.value || '';
      const currentEnd = endInp?.value || '';
      const activeVal = isStart ? currentStart : currentEnd;

      const year = this._datePickerYear;
      const month = this._datePickerMonth;
      const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0=Sun..6=Sat
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      const now = new Date();
      const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());

      const dayNames = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
      const cells = [];
      for (let i = 0; i < firstDayOfWeek; i++) {
        cells.push('<div></div>');
      }
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = toIsoDate(year, month, d);
        const isSelected = iso === activeVal;
        const isOtherBound = isStart ? (iso === currentEnd) : (iso === currentStart);
        const isInRange = currentStart && currentEnd && currentStart <= currentEnd && iso > currentStart && iso < currentEnd;
        const isToday = iso === todayIso;

        let cls = 'text-slate-800 hover:bg-stone-100';
        if (isSelected) {
          cls = 'bg-blue-900 text-white font-black shadow-2xs';
        } else if (isOtherBound) {
          cls = 'bg-blue-50 text-blue-950 font-extrabold ring-1 ring-blue-900/40';
        } else if (isInRange) {
          cls = 'bg-blue-50/75 text-blue-950 font-bold hover:bg-blue-100/70';
        } else if (isToday) {
          cls = 'text-blue-950 font-black ring-1 ring-amber-400 bg-amber-50/50 hover:bg-amber-50';
        }

        cells.push(`
          <button
            type="button"
            data-pick-iso="${iso}"
            class="sup-cal-day h-9 w-full rounded-xl text-xs font-semibold tabular-nums font-mono transition-colors cursor-pointer flex items-center justify-center ${cls}"
          >${d}</button>
        `);
      }

      datePopover.innerHTML = `
        <div class="flex items-center justify-between gap-2 pb-2 border-b border-stone-100">
          <span class="text-xs font-black text-blue-950">${isStart ? 'اختر بداية التسجيل' : 'اختر نهاية التسجيل'}</span>
          <div class="flex items-center gap-1">
            <button type="button" id="sup-cal-prev" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 flex items-center justify-center cursor-pointer" aria-label="الشهر السابق">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7"/></svg>
            </button>
            <span class="min-w-[106px] text-center text-xs font-extrabold text-slate-900 tabular-nums">
              ${ARABIC_MONTHS[month]} <bdi dir="ltr" class="font-mono">${year}</bdi>
            </span>
            <button type="button" id="sup-cal-next" class="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 flex items-center justify-center cursor-pointer" aria-label="الشهر التالي">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M15 19l-7-7 7-7"/></svg>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-7 gap-1 text-center">
          ${dayNames.map(dn => `<div class="text-[10px] font-bold text-stone-400 py-1">${dn}</div>`).join('')}
          ${cells.join('')}
        </div>

        <div class="flex items-center justify-between gap-2 pt-2 border-t border-stone-100">
          <button type="button" id="sup-cal-today" class="px-3 py-1.5 min-h-[34px] text-xs font-bold text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer transition-colors">
            اليوم
          </button>
          <button type="button" id="sup-cal-close" class="px-3 py-1.5 min-h-[34px] text-xs font-bold text-stone-600 hover:bg-stone-100 rounded-lg cursor-pointer transition-colors">
            إغلاق
          </button>
        </div>
      `;

      datePopover.classList.remove('hidden');

      datePopover.querySelector('#sup-cal-prev')?.addEventListener('click', () => {
        if (this._datePickerMonth === 0) {
          this._datePickerMonth = 11;
          this._datePickerYear -= 1;
        } else {
          this._datePickerMonth -= 1;
        }
        renderDatePicker();
      });

      datePopover.querySelector('#sup-cal-next')?.addEventListener('click', () => {
        if (this._datePickerMonth === 11) {
          this._datePickerMonth = 0;
          this._datePickerYear += 1;
        } else {
          this._datePickerMonth += 1;
        }
        renderDatePicker();
      });

      const applyPickedIso = (iso) => {
        if (isStart && startInp) {
          startInp.value = iso;
        } else if (!isStart && endInp) {
          endInp.value = iso;
        }
        syncDatePreview();
        closeDatePicker();
      };

      datePopover.querySelectorAll('.sup-cal-day').forEach(btn => {
        btn.addEventListener('click', () => {
          const iso = btn.dataset.pickIso;
          if (iso) applyPickedIso(iso);
        });
      });

      datePopover.querySelector('#sup-cal-today')?.addEventListener('click', () => {
        applyPickedIso(todayIso);
      });

      datePopover.querySelector('#sup-cal-close')?.addEventListener('click', closeDatePicker);
    };

    const openDatePicker = (field) => {
      if (this._activeDatePickerField === field) {
        closeDatePicker();
        return;
      }
      this._activeDatePickerField = field;
      const val = field === 'start' ? (startInp?.value || '') : (endInp?.value || '');
      const baseDate = this._parseLocalDate(val) || new Date();
      this._datePickerYear = baseDate.getFullYear();
      this._datePickerMonth = baseDate.getMonth();

      startTrigger?.setAttribute('aria-expanded', field === 'start' ? 'true' : 'false');
      endTrigger?.setAttribute('aria-expanded', field === 'end' ? 'true' : 'false');
      startTrigger?.classList.toggle('border-blue-900', field === 'start');
      startTrigger?.classList.toggle('ring-2', field === 'start');
      startTrigger?.classList.toggle('ring-blue-900/15', field === 'start');
      endTrigger?.classList.toggle('border-blue-900', field === 'end');
      endTrigger?.classList.toggle('ring-2', field === 'end');
      endTrigger?.classList.toggle('ring-blue-900/15', field === 'end');

      renderDatePicker();
    };

    startTrigger?.addEventListener('click', () => openDatePicker('start'));
    endTrigger?.addEventListener('click', () => openDatePicker('end'));

    rlInp?.addEventListener('input', () => {
      const normalized = this._toLatinDigits(rlInp.value);
      if (normalized !== rlInp.value) {
        const pos = rlInp.selectionStart;
        rlInp.value = normalized;
        if (typeof pos === 'number') {
          try { rlInp.setSelectionRange(pos, pos); } catch (_) {}
        }
      }
      syncCollapsedSummary();
      syncSaveButtonState();
    });

    saveBtn?.addEventListener('click', async () => {
      if (isSavingRules || !isFormDirty()) return;

      const rlRaw = this._toLatinDigits(rlInp?.value || '');
      const sVal = startInp?.value || '';
      const eVal = endInp?.value || '';

      const parsedRL = AssignmentService.parsePositiveHours(rlRaw);
      if (parsedRL === null) {
        Utils.showToast('يرجى إدخال نصاب صحيح للمقروء والمسموع (رقم موجب أكبر من صفر)', 'warning');
        rlInp?.focus();
        return;
      }

      if (!sVal || !eVal) {
        Utils.showToast('يرجى تحديد بداية ونهاية التسجيل', 'warning');
        return;
      }
      if (eVal < sVal) {
        Utils.showToast('نهاية التسجيل يجب أن تكون بعد بداية التسجيل', 'warning');
        return;
      }

      const datesChanged = (sVal !== unifiedStartDate || eVal !== unifiedEndDate) ||
        assignments.some(a => a.startDate !== sVal || a.endDate !== eVal);

      if (datesChanged && assignments.length > 0) {
        const prettyRange = this.formatDateRangeLatin(sVal, eVal);
        const ok = await Utils.confirm(
          `سيتم تطبيق فترة التسجيل (${prettyRange}) على ${assignments.length} تكليفاً، بالإضافة إلى حفظ قواعد الساعات. هل تريد المتابعة؟`,
          'حفظ قواعد التسجيل'
        );
        if (!ok) return;
      }

      isSavingRules = true;
      saveBtn.disabled = true;
      saveBtn.textContent = 'جارٍ الحفظ...';
      saveBtn.className = 'w-full min-h-[46px] px-5 py-2.5 text-sm font-black rounded-xl transition-all bg-blue-900/75 text-white cursor-wait';

      try {
        const savedCfg = await AssignmentRegistrationService.saveRegistrationConfig({
          requiredReadingListeningHours: parsedRL,
          requiredMemorizationHours: null
        });
        supervisorView.cachedAssignmentsConfig = savedCfg;

        if (datesChanged || !savedSchedule) {
          await AssignmentService.applyUnifiedDates(sVal, eVal);
        }

        this._justSavedRulesUntil = Date.now() + 3500;
        this.rulesExpanded = false;
        saveBtn.textContent = 'تم الحفظ ✓';
        saveBtn.className = 'w-full min-h-[46px] px-5 py-2.5 text-sm font-black rounded-xl transition-all bg-emerald-700 text-white cursor-default';
        Utils.showToast('تم حفظ قواعد التسجيل بنجاح ✓', 'success');
        await supervisorView.loadAll();
      } catch (err) {
        isSavingRules = false;
        Utils.showToast(err?.message || 'تعذّر حفظ قواعد التسجيل', 'error');
        syncSaveButtonState();
      }
    });

    if (!hasAssignments) {
      return;
    }

    // ---- Toolbar ⋮ menu ----
    const toolbarMoreBtn = container.querySelector('#sup-catalog-toolbar-more-btn');
    const toolbarMoreMenu = container.querySelector('#sup-catalog-toolbar-more-menu');
    toolbarMoreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!toolbarMoreMenu) return;
      const wasOpen = !toolbarMoreMenu.classList.contains('hidden');
      this._closeOpenKebabMenu();
      if (!wasOpen) {
        this.openMenuId = '__toolbar_more__';
        toolbarMoreMenu.classList.remove('hidden');
        toolbarMoreBtn.setAttribute('aria-expanded', 'true');
      }
    });

    container.querySelectorAll('.sup-toolbar-menu-action').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.dataset.toolbarAction;
        this._closeOpenKebabMenu();
        if (act === 'toggle_selection') toggleSelectionMode();
        else if (act === 'publish_all') container.querySelector('#sup-catalog-publish-btn')?.click();
        else if (act === 'unpublish_all') container.querySelector('#sup-catalog-unpublish-btn')?.click();
        else if (act === 'preview') container.querySelector('#sup-catalog-preview-student-btn')?.click();
        else if (act === 'new_cycle') container.querySelector('#sup-catalog-new-cycle-btn')?.click();
      });
    });

    // ---- Preview catalog as student (100% local sandbox) ----
    container.querySelector('#sup-catalog-preview-student-btn')?.addEventListener('click', () => {
      const previewSlot = container.querySelector('#sup-catalog-student-preview-slot');
      if (!previewSlot) return;

      if (!previewSlot.classList.contains('hidden')) {
        StudentRegistrationWizard.closeAll();
        previewSlot.innerHTML = '';
        previewSlot.classList.add('hidden');
        return;
      }

      const rlRaw = container.querySelector('#sup-rule-rl-hours')?.value || '';
      const previewRLHours = AssignmentService.parsePositiveHours(rlRaw) ?? requiredRLHours;

      const sandboxAssignments = assignments.map(asg => ({
        ...asg,
        published: true,
        active: true
      }));

      const sandboxEvalState = AssignmentRegistrationService.evaluateStudentState(
        sandboxAssignments,
        {
          requiredReadingListeningHours: previewRLHours,
          requiredMemorizationHours: null
        },
        null
      );

      if (sandboxEvalState.catalog.totalConfigured === 0) {
        Utils.showToast('لا توجد تكاليف جاهزة للمعاينة — تأكد من تحديد الوزن بالساعات للتكاليف أولاً', 'warning');
        return;
      }

      previewSlot.classList.remove('hidden');
      StudentRegistrationWizard.renderInlineRegistrationTable({
        container: previewSlot,
        allAssignments: sandboxAssignments,
        evalState: sandboxEvalState,
        previewMode: true,
        onClosePreview: () => {
          previewSlot.innerHTML = '';
          previewSlot.classList.add('hidden');
        }
      });
      previewSlot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // ---- Publish all drafts («نشر الكل») ----
    container.querySelector('#sup-catalog-publish-btn')?.addEventListener('click', async () => {
      const pubBtn = container.querySelector('#sup-catalog-publish-btn');
      const rlRaw = container.querySelector('#sup-rule-rl-hours')?.value || '';
      const sVal = startInp?.value || unifiedStartDate;
      const eVal = endInp?.value || unifiedEndDate;

      const parsedRL = AssignmentService.parsePositiveHours(rlRaw);
      if (parsedRL === null) {
        setRulesExpanded(true);
        Utils.showToast('يرجى إدخال نصاب صحيح للمقروء والمسموع قبل النشر', 'warning');
        container.querySelector('#sup-rule-rl-hours')?.focus();
        return;
      }
      if (!sVal || !eVal || eVal < sVal) {
        setRulesExpanded(true);
        Utils.showToast('يرجى التحقق من تاريخي البداية والنهاية للموعد الموحد قبل النشر', 'warning');
        return;
      }

      const prettyRange = this.formatDateRangeLatin(sVal, eVal);
      const totalStudents = (supervisorView.cachedAggregates || []).length;
      const studentsImpact = totalStudents > 0 ? `لـ ${totalStudents} طالباً` : 'للطلاب';
      const confirmMsg = draftCount === assignments.length
        ? `سيظهر ${draftCount} تكليفاً ${studentsImpact} خلال فترة التسجيل (${prettyRange}) مع إرسال إشعار لهم. هل تريد المتابعة؟`
        : `سيظهر ${draftCount} تكليفاً جديداً ${studentsImpact} (ليصبح الإجمالي ${assignments.length} تكليفاً منشوراً) مع إرسال إشعار لهم. هل تريد المتابعة؟`;

      const ok = await Utils.confirm(confirmMsg, 'تأكيد نشر التكاليف', {
        confirmText: `نشر ${draftCount} تكليفاً`,
        variant: 'primary'
      });
      if (!ok) return;

      const origText = pubBtn?.textContent || 'نشر الكل';
      if (pubBtn) {
        pubBtn.disabled = true;
        pubBtn.textContent = 'جارٍ النشر...';
      }

      try {
        const savedCfg = await AssignmentRegistrationService.saveRegistrationConfig({
          requiredReadingListeningHours: parsedRL,
          requiredMemorizationHours: null
        });
        supervisorView.cachedAssignmentsConfig = savedCfg;

        const res = await AssignmentService.publishCatalogToStudents(sVal, eVal, window.App?.currentUser || null);
        Utils.showToast(`تم نشر ${res.publishedCount} تكليفاً للطلاب بنجاح ✓`, 'success');
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر نشر التكاليف للطلاب', 'error');
        if (pubBtn) {
          pubBtn.disabled = false;
          pubBtn.textContent = origText;
        }
      }
    });

    // ---- Unpublish all («إخفاء الكل») ----
    container.querySelector('#sup-catalog-unpublish-btn')?.addEventListener('click', async () => {
      const unpubBtn = container.querySelector('#sup-catalog-unpublish-btn');
      const ok = await Utils.confirm(
        'سيتم إخفاء جميع التكاليف عن الطلاب (تحويلها لمسودة). لن تتأثر سجلات الطلاب المسجلين مسبقاً.',
        'إخفاء التكاليف عن الطلاب'
      );
      if (!ok) return;

      if (unpubBtn) {
        unpubBtn.disabled = true;
        unpubBtn.textContent = 'جارٍ الإخفاء...';
      }

      try {
        await AssignmentService.unpublishCatalogFromStudents();
        Utils.showToast('تم تحويل جميع التكاليف إلى مسودة ✓', 'success');
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر إخفاء التكاليف', 'error');
        if (unpubBtn) {
          unpubBtn.disabled = false;
          unpubBtn.textContent = 'إخفاء الكل';
        }
      }
    });

    // ---- Start new registration cycle ----
    container.querySelector('#sup-catalog-new-cycle-btn')?.addEventListener('click', async () => {
      const cycleBtn = container.querySelector('#sup-catalog-new-cycle-btn');
      const ok = await Utils.confirm(
        `سيتم أرشفة اختيارات الدورة الحالية لـ ${confirmedRegsCount} طالب/ة بشكل دائم في سجلهم، ثم فتح دورة تسجيل جديدة لهم. عند تسجيلهم مجدداً ستظهر لهم نفس القائمة مع إقفال التكاليف التي سبق لهم إنجازها تلقائياً فلا يمكنهم تكرارها.\n\nهل تريد بدء دورة تسجيل جديدة الآن؟`,
        'بدء دورة تسجيل جديدة'
      );
      if (!ok) return;

      const origHtml = cycleBtn?.innerHTML || '';
      if (cycleBtn) {
        cycleBtn.disabled = true;
        cycleBtn.textContent = 'جارٍ أرشفة الدورة...';
      }

      try {
        const res = await AssignmentRegistrationService.startNewCycleForAllStudents(regsMap);
        Utils.showToast(`تمت أرشفة اختيارات ${res.archivedCount} طالب/ة وفتح الدورة الجديدة بنجاح ✓`, 'success');
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر بدء دورة تسجيل جديدة', 'error');
        if (cycleBtn) {
          cycleBtn.disabled = false;
          cycleBtn.innerHTML = origHtml;
        }
      }
    });

    // ---- Search, Publish Filter, Multi-Select, and Accordion List ----
    const accordionsRoot = container.querySelector('#sup-catalog-accordions');
    const bulkBarRoot = container.querySelector('#sup-catalog-bulk-bar');
    const searchInput = container.querySelector('#sup-catalog-search');
    const clearBtn = container.querySelector('#sup-catalog-search-clear');
    const toolbarSelectItem = container.querySelector('#sup-toolbar-select-toggle-item');

    const students = (supervisorView.cachedAggregates || []).map(a => a.student).filter(Boolean);
    const enrollmentMap = AssignmentService.getEnrollmentMap(students, assignments, regsMap);
    const hasMixedPublishState = publishedCount > 0 && draftCount > 0;

    const syncSelectionMenuLabel = () => {
      if (!toolbarSelectItem) return;
      const span = toolbarSelectItem.querySelector('span');
      if (span) span.textContent = this.selectionMode ? 'إنهاء التحديد المتعدد' : 'تحديد متعدد';
      toolbarSelectItem.classList.toggle('text-blue-900', this.selectionMode);
      toolbarSelectItem.classList.toggle('bg-blue-50/70', this.selectionMode);
      toolbarSelectItem.classList.toggle('text-slate-800', !this.selectionMode);
    };

    const toggleSelectionMode = () => {
      this.selectionMode = !this.selectionMode;
      if (!this.selectionMode) {
        this.selectedIds.clear();
        this.bulkHoursOpen = false;
      }
      syncSelectionMenuLabel();
      if (bulkBarRoot) bulkBarRoot.classList.toggle('hidden', !this.selectionMode);
      refreshListAndBulkBar();
    };

    const refreshListAndBulkBar = () => {
      let currentVisibleIds = [];
      currentVisibleIds = this._renderAccordionList(
        supervisorView,
        accordionsRoot,
        assignments,
        requiredRLHours,
        enrollmentMap,
        hasMixedPublishState,
        (nextVisibleIds) => {
          currentVisibleIds = Array.isArray(nextVisibleIds) ? nextVisibleIds : currentVisibleIds;
          this._renderBulkActionBar(supervisorView, bulkBarRoot, assignments, enrollmentMap, currentVisibleIds, refreshListAndBulkBar, toggleSelectionMode);
        }
      );
      this._renderBulkActionBar(supervisorView, bulkBarRoot, assignments, enrollmentMap, currentVisibleIds, refreshListAndBulkBar, toggleSelectionMode);
    };

    refreshListAndBulkBar();

    searchInput?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value || '';
      if (clearBtn) clearBtn.classList.toggle('hidden', !this.searchQuery);
      refreshListAndBulkBar();
    });

    clearBtn?.addEventListener('click', () => {
      this.searchQuery = '';
      if (searchInput) searchInput.value = '';
      clearBtn.classList.add('hidden');
      refreshListAndBulkBar();
      searchInput?.focus();
    });

    container.querySelectorAll('.sup-pub-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextFilter = btn.dataset.pubFilter || 'all';
        if (this.publishFilter === nextFilter) return;
        this.publishFilter = nextFilter;
        container.querySelectorAll('.sup-pub-filter-btn').forEach(b => {
          const active = b.dataset.pubFilter === this.publishFilter;
          b.className = `sup-pub-filter-btn min-h-[34px] px-2.5 sm:px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer tabular-nums whitespace-nowrap ${
            active
              ? 'bg-white text-blue-950 shadow-2xs'
              : 'text-stone-600 hover:text-slate-900'
          }`;
        });
        refreshListAndBulkBar();
      });
    });
  },

  /**
   * Render Multi-Select Bulk Action Bar (نشر / مسودة / تغيير الوزن / حذف)
   */
  _renderBulkActionBar(supervisorView, bulkBarRoot, assignments, enrollmentMap, visibleIds = [], onRefresh = null, onExitSelection = null) {
    if (!bulkBarRoot) return;
    if (!this.selectionMode) {
      bulkBarRoot.classList.add('hidden');
      bulkBarRoot.innerHTML = '';
      return;
    }

    bulkBarRoot.classList.remove('hidden');

    const selectedList = assignments.filter(a => this.selectedIds.has(a.id));
    const selCount = selectedList.length;
    const hasSelectedDrafts = selectedList.some(a => !AssignmentService.isPublished(a));
    const hasSelectedPublished = selectedList.some(a => AssignmentService.isPublished(a));
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => this.selectedIds.has(id));

    bulkBarRoot.innerHTML = `
      <div class="p-3 rounded-2xl bg-blue-950 text-white space-y-2.5 shadow-sm">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 text-xs font-extrabold tabular-nums">
            <span>المحدد: <bdi dir="ltr">${selCount}</bdi></span>
            <span class="text-blue-300/60">·</span>
            <button type="button" id="sup-bulk-select-all" class="text-amber-300 hover:underline font-bold cursor-pointer">
              ${allVisibleSelected ? 'إلغاء تحديد الظاهر' : `تحديد الظاهر (${visibleIds.length})`}
            </button>
          </div>
          <div class="flex items-center gap-2.5">
            ${selCount > 0 ? `
              <button type="button" id="sup-bulk-clear" class="text-[11px] font-bold text-blue-200 hover:text-white cursor-pointer">مسح</button>
            ` : ''}
            <button type="button" id="sup-bulk-exit" class="px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white cursor-pointer">إنهاء</button>
          </div>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          ${(!hasSelectedPublished || hasSelectedDrafts) ? `
            <button
              type="button"
              id="sup-bulk-publish-btn"
              ${selCount === 0 ? 'disabled' : ''}
              class="min-h-[38px] px-3 py-1.5 text-xs font-extrabold rounded-xl transition-colors ${
                selCount === 0
                  ? 'bg-white/10 text-white/40 cursor-not-allowed'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
              }"
            >نشر المحدد</button>
          ` : ''}
          ${hasSelectedPublished ? `
            <button
              type="button"
              id="sup-bulk-draft-btn"
              class="min-h-[38px] px-3 py-1.5 text-xs font-extrabold rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            >مسودة</button>
          ` : ''}
          <button
            type="button"
            id="sup-bulk-hours-toggle-btn"
            ${selCount === 0 ? 'disabled' : ''}
            class="min-h-[38px] px-3 py-1.5 text-xs font-extrabold rounded-xl transition-colors ${
              selCount === 0
                ? 'bg-white/10 text-white/40 cursor-not-allowed'
                : 'bg-white/15 hover:bg-white/25 text-white cursor-pointer'
            }"
          >تغيير الوزن</button>
          <button
            type="button"
            id="sup-bulk-delete-btn"
            ${selCount === 0 ? 'disabled' : ''}
            class="min-h-[38px] px-3 py-1.5 text-xs font-extrabold rounded-xl transition-colors ${
              selCount === 0
                ? 'bg-white/10 text-white/40 cursor-not-allowed'
                : 'bg-rose-600 hover:bg-rose-500 text-white cursor-pointer'
            }"
          >حذف</button>
        </div>

        ${this.bulkHoursOpen && selCount > 0 ? `
          <div class="flex items-center gap-2 pt-2 border-t border-white/15">
            <input
              type="text"
              inputmode="decimal"
              id="sup-bulk-hours-input"
              placeholder="الوزن الجديد بالساعات (مثال: 2)"
              class="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-xs font-bold tabular-nums rounded-xl bg-white text-slate-950 placeholder:text-stone-400 focus:outline-hidden"
            />
            <button
              type="button"
              id="sup-bulk-hours-apply-btn"
              class="min-h-[40px] px-3.5 py-1.5 text-xs font-extrabold rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >تطبيق</button>
          </div>
        ` : ''}
      </div>
    `;

    bulkBarRoot.querySelector('#sup-bulk-select-all')?.addEventListener('click', () => {
      if (allVisibleSelected) {
        visibleIds.forEach(id => this.selectedIds.delete(id));
      } else {
        visibleIds.forEach(id => this.selectedIds.add(id));
      }
      if (typeof onRefresh === 'function') onRefresh();
    });

    bulkBarRoot.querySelector('#sup-bulk-clear')?.addEventListener('click', () => {
      this.selectedIds.clear();
      this.bulkHoursOpen = false;
      if (typeof onRefresh === 'function') onRefresh();
    });

    bulkBarRoot.querySelector('#sup-bulk-exit')?.addEventListener('click', () => {
      if (typeof onExitSelection === 'function') {
        onExitSelection();
      } else {
        this.selectionMode = false;
        this.selectedIds.clear();
        this.bulkHoursOpen = false;
        if (typeof onRefresh === 'function') onRefresh();
      }
    });

    bulkBarRoot.querySelector('#sup-bulk-publish-btn')?.addEventListener('click', async () => {
      const ids = Array.from(this.selectedIds);
      if (ids.length === 0) return;
      try {
        const res = await AssignmentService.bulkSetPublishedState(ids, true);
        Utils.showToast(`تم نشر ${res.updatedCount} تكليفاً بنجاح ✓`, 'success');
        this.selectedIds.clear();
        this.bulkHoursOpen = false;
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر نشر التكاليف المحددة', 'error');
      }
    });

    bulkBarRoot.querySelector('#sup-bulk-draft-btn')?.addEventListener('click', async () => {
      const ids = Array.from(this.selectedIds);
      if (ids.length === 0) return;
      try {
        const res = await AssignmentService.bulkSetPublishedState(ids, false);
        Utils.showToast(`تم تحويل ${res.updatedCount} تكليفاً إلى مسودة ✓`, 'success');
        this.selectedIds.clear();
        this.bulkHoursOpen = false;
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر تحويل التكاليف إلى مسودة', 'error');
      }
    });

    bulkBarRoot.querySelector('#sup-bulk-hours-toggle-btn')?.addEventListener('click', () => {
      this.bulkHoursOpen = !this.bulkHoursOpen;
      this._renderBulkActionBar(supervisorView, bulkBarRoot, assignments, enrollmentMap, visibleIds, onRefresh);
      if (this.bulkHoursOpen) {
        bulkBarRoot.querySelector('#sup-bulk-hours-input')?.focus();
      }
    });

    const bulkHoursInput = bulkBarRoot.querySelector('#sup-bulk-hours-input');
    bulkHoursInput?.addEventListener('input', () => {
      const norm = this._toLatinDigits(bulkHoursInput.value);
      if (norm !== bulkHoursInput.value) bulkHoursInput.value = norm;
    });

    bulkBarRoot.querySelector('#sup-bulk-hours-apply-btn')?.addEventListener('click', async () => {
      const ids = Array.from(this.selectedIds);
      const raw = this._toLatinDigits(bulkHoursInput?.value || '');
      if (ids.length === 0) return;
      try {
        const res = await AssignmentService.bulkUpdateHours(ids, raw);
        Utils.showToast(`تم تحديث الوزن (${AssignmentService.formatHoursLabel(res.hours)}) لـ ${res.updatedCount} تكليفاً ✓`, 'success');
        this.selectedIds.clear();
        this.bulkHoursOpen = false;
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر تحديث الوزن بالساعات', 'warning');
      }
    });

    bulkBarRoot.querySelector('#sup-bulk-delete-btn')?.addEventListener('click', async () => {
      const ids = Array.from(this.selectedIds);
      if (ids.length === 0) return;
      const enrolledTotal = ids.reduce((sum, id) => sum + ((enrollmentMap.get(id) || []).length), 0);
      const msg = enrolledTotal > 0
        ? `سيتم حذف ${ids.length} تكليفاً محدداً (مرتبط بها إجمالاً ${enrolledTotal} تسجيل طالب). لن تتأثر سجلات الطلاب الذين سجّلوا مسبقاً. هل تريد المتابعة؟`
        : `هل أنت متأكد من حذف ${ids.length} تكليفاً محدداً؟`;
      const ok = await Utils.confirm(msg, 'تأكيد الحذف الجماعي');
      if (!ok) return;

      try {
        const res = await AssignmentService.bulkDeleteAssignments(ids);
        Utils.showToast(`تم حذف ${res.deletedCount} تكليفاً بنجاح`, 'success');
        this.selectedIds.clear();
        this.bulkHoursOpen = false;
        await supervisorView.loadAll();
      } catch (err) {
        Utils.showToast(err?.message || 'تعذّر حذف التكاليف المحددة', 'error');
      }
    });
  },

  /**
   * Render flattened sections -> flat folder divider rows -> borderless compact item rows (~64px)
   * Returns array of currently visible assignment IDs (used for bulk "Select Visible").
   */
  _renderAccordionList(
    supervisorView,
    root,
    assignments,
    requiredRLHours,
    enrollmentMap,
    hasMixedPublishState,
    onSelectionChange = null
  ) {
    if (!root) return [];

    const query = String(this.searchQuery || '').trim().toLowerCase();
    const isSearching = query.length > 0;
    const isFilteringPub = this.publishFilter !== 'all';
    const autoExpandMatches = isSearching || isFilteringPub;

    const grouped = new Map();
    AssignmentService.ASSIGNMENT_TYPES.forEach(type => grouped.set(type, []));

    for (const asg of assignments) {
      const type = AssignmentService.getAssignmentType(asg);
      const bucket = grouped.has(type) ? type : 'مقروء';
      grouped.get(bucket).push(asg);
    }

    let totalMatches = 0;
    const visibleIds = [];

    const sectionsHtml = AssignmentService.ASSIGNMENT_TYPES.map((type) => {
      const allInType = grouped.get(type) || [];

      const filtered = allInType.filter(a => {
        if (this.publishFilter === 'draft' && AssignmentService.isPublished(a)) return false;
        if (this.publishFilter === 'published' && !AssignmentService.isPublished(a)) return false;
        if (isSearching) {
          const titleMatch = String(a.title || '').toLowerCase().includes(query);
          const catMatch = AssignmentService.getAssignmentCategory(a).toLowerCase().includes(query);
          return titleMatch || catMatch;
        }
        return true;
      });

      totalMatches += filtered.length;
      filtered.forEach(a => visibleIds.push(a.id));

      // When filtering/searching, skip empty sections so only matching sections stay visible
      if (autoExpandMatches && filtered.length === 0) {
        return '';
      }

      const isOpen = autoExpandMatches ? filtered.length > 0 : this.openTypes.has(type);

      const sectionThemeClass = AssignmentService.getTypeThemeClass(type);

      const renderItemRow = (asg, nestedInFolder = false) => {
        const hours = AssignmentService.getAssignmentHours(asg);
        const enrolledCount = (enrollmentMap.get(asg.id) || []).length;
        const isLive = AssignmentService.isPublished(asg);
        const isSelected = this.selectedIds.has(asg.id);
        const isMenuOpen = this.openMenuId === asg.id;

        const hoursBadge = hours !== null
          ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold tabular-nums cat-hours-badge"><bdi dir="ltr">${AssignmentService.formatHoursNumber(hours)}</bdi> س</span>`
          : `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800">بدون وزن</span>`;

        const draftMetaPart = (hasMixedPublishState && !isLive)
          ? `<span class="text-stone-300" aria-hidden="true">·</span><span class="font-bold text-amber-800">مسودة</span>`
          : '';

        const enrolledPart = enrolledCount > 0
          ? `<span class="text-stone-300" aria-hidden="true">·</span><button type="button" class="sup-asg-enrolled-btn text-blue-900 hover:underline font-semibold cursor-pointer p-0 bg-transparent border-0 leading-none" data-id="${asg.id}" title="عرض الطلاب المسجّلين">${this._formatStudentCount(enrolledCount)}</button>`
          : `<span class="text-stone-300" aria-hidden="true">·</span><span class="text-stone-400">${this._formatStudentCount(0)}</span>`;

        return `
          <div
            class="sup-asg-row relative min-h-[60px] py-2.5 ${nestedInFolder ? 'pr-4 pl-2 sm:pr-6 sm:pl-3' : 'pr-3.5 pl-2 sm:pr-4 sm:pl-3'} flex items-center justify-between gap-2 transition-colors cursor-pointer ${
              this.selectionMode && isSelected
                ? 'bg-blue-50/70'
                : 'bg-white hover:bg-stone-50/80 active:bg-stone-100/70'
            }"
            data-asg-id="${asg.id}"
            data-enrolled-count="${enrolledCount}"
          >
            ${this.selectionMode ? `
              <span
                class="w-[22px] h-[22px] rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  isSelected
                    ? 'bg-blue-900 border-blue-900 text-white'
                    : 'bg-white border-stone-300 text-transparent'
                }"
                aria-hidden="true"
              >
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/>
                </svg>
              </span>
            ` : ''}

            <div class="min-w-0 flex-1 py-0.5">
              <div class="text-[13px] sm:text-sm font-bold text-slate-900 leading-snug break-words">
                ${Utils.escapeHtml(asg.title)}
              </div>
              <div class="mt-1 flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] font-medium text-stone-500 tabular-nums">
                ${hoursBadge}
                ${draftMetaPart}
                ${enrolledPart}
              </div>
            </div>

            ${!this.selectionMode ? `
              <div class="sup-asg-kebab-wrap relative shrink-0">
                <button
                  type="button"
                  class="sup-asg-kebab-btn w-10 h-10 flex items-center justify-center rounded-xl text-stone-500 hover:text-slate-900 hover:bg-stone-100 active:bg-stone-200/80 transition-colors cursor-pointer"
                  data-id="${asg.id}"
                  aria-haspopup="menu"
                  aria-expanded="${isMenuOpen ? 'true' : 'false'}"
                  aria-label="خيارات ${Utils.escapeHtml(asg.title)}"
                >
                  <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="5.5" r="1.75"/>
                    <circle cx="12" cy="12" r="1.75"/>
                    <circle cx="12" cy="18.5" r="1.75"/>
                  </svg>
                </button>

                <div
                  class="sup-asg-kebab-menu ${isMenuOpen ? '' : 'hidden'} absolute left-0 top-full mt-1 w-48 rounded-2xl bg-white border border-stone-200 shadow-lg py-1 z-30 text-right"
                  role="menu"
                >
                  <button
                    type="button"
                    role="menuitem"
                    class="sup-asg-edit-btn w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer text-right"
                    data-id="${asg.id}"
                  >
                    <svg class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                    </svg>
                    <span>تعديل</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    class="sup-asg-toggle-pub-btn w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer text-right"
                    data-id="${asg.id}"
                    data-next-pub="${isLive ? '0' : '1'}"
                  >
                    <svg class="w-4 h-4 ${isLive ? 'text-amber-700' : 'text-emerald-700'} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      ${isLive
                        ? '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/>'
                        : '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>'
                      }
                    </svg>
                    <span>${isLive ? 'تحويل لمسودة' : 'نشر للطلاب'}</span>
                  </button>

                  ${enrolledCount > 0 ? `
                    <button
                      type="button"
                      role="menuitem"
                      class="sup-asg-enrolled-btn w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer text-right"
                      data-id="${asg.id}"
                    >
                      <svg class="w-4 h-4 text-stone-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"/>
                      </svg>
                      <span>المسجّلون (<bdi dir="ltr">${enrolledCount}</bdi>)</span>
                    </button>
                  ` : ''}

                  <div class="my-1 border-t border-stone-100"></div>

                  <button
                    type="button"
                    role="menuitem"
                    class="sup-asg-delete-btn w-full min-h-[42px] px-3.5 py-2 flex items-center gap-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer text-right"
                    data-id="${asg.id}"
                    data-title="${Utils.escapeHtml(asg.title)}"
                    data-enrolled="${enrolledCount}"
                  >
                    <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                    </svg>
                    <span>حذف</span>
                  </button>
                </div>
              </div>
            ` : ''}
          </div>
        `;
      };

      let itemsHtml = '';
      if (filtered.length === 0) {
        itemsHtml = `
          <div class="py-5 px-4 text-center text-xs text-stone-400">
            لا توجد تكاليف في قسم «${Utils.escapeHtml(AssignmentService.getTypeLabel(type))}» حالياً.
          </div>
        `;
      } else if (AssignmentService.supportsCategory(type) && filtered.some(a => AssignmentService.getAssignmentCategory(a))) {
        const isListeningSection = type === 'مسموع';
        const folderMap = new Map();
        const uncategorized = [];
        for (const asg of filtered) {
          const cat = AssignmentService.getAssignmentCategory(asg);
          if (cat) {
            if (!folderMap.has(cat)) folderMap.set(cat, []);
            folderMap.get(cat).push(asg);
          } else {
            uncategorized.push(asg);
          }
        }

        const sortedFolders = AssignmentService.sortFolderEntries(type, Array.from(folderMap.entries()));
        const folderBlocks = sortedFolders.map(([catName, catItems]) => {
          const folderStateKey = `${type}::${catName}`;
          const isFolderOpen = autoExpandMatches ? true : this.openFolders.has(folderStateKey);
          const draftItems = catItems.filter(it => !AssignmentService.isPublished(it));
          const noHoursCount = catItems.filter(it => AssignmentService.getAssignmentHours(it) === null).length;
          const allDraftInFolder = catItems.length > 0 && draftItems.length === catItems.length;
          return `
            <div>
              <!-- Flat Folder Row -->
              <div
                class="sup-folder-header min-h-[48px] px-3.5 sm:px-4 py-2.5 ${isFolderOpen ? 'cat-header-open' : 'bg-stone-50/75 hover:bg-stone-100/70'} transition-colors flex items-center justify-between gap-2.5 cursor-pointer select-none"
                role="button"
                tabindex="0"
                data-folder-key="${Utils.escapeHtml(folderStateKey)}"
                aria-expanded="${isFolderOpen ? 'true' : 'false'}"
              >
                <div class="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                  <svg class="w-4 h-4 cat-icon-color shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                  </svg>
                  <span class="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug break-words">${Utils.escapeHtml(catName)}</span>
                  <span class="text-[11px] font-bold text-stone-500 tabular-nums shrink-0">(<bdi dir="ltr">${catItems.length}</bdi>)</span>
                  ${allDraftInFolder ? `
                    <span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300/80 whitespace-nowrap">مسودة · غير ظاهر للطلاب</span>
                  ` : (draftItems.length > 0 ? `
                    <span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap tabular-nums"><bdi dir="ltr">${draftItems.length}</bdi> مسودة</span>
                  ` : '')}
                  ${noHoursCount > 0 ? `
                    <span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-800 border border-rose-200 whitespace-nowrap tabular-nums"><bdi dir="ltr">${noHoursCount}</bdi> بلا ساعات</span>
                  ` : ''}
                </div>
                <svg class="w-4 h-4 text-stone-400 transition-transform duration-200 shrink-0 ${isFolderOpen ? 'rotate-180 cat-icon-color' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
                </svg>
              </div>

              <!-- Borderless Item Rows + Inline Add-to-Folder Row at Bottom -->
              <div class="${isFolderOpen ? '' : 'hidden'} divide-y divide-stone-100 bg-white">
                ${draftItems.length > 0 ? `
                  <div class="px-4 py-2 bg-amber-50/80 flex items-center justify-between gap-2 flex-wrap">
                    <span class="text-[11px] font-bold text-amber-950">
                      ${allDraftInFolder ? 'محتويات هذا المجلد مسودة ولن تظهر للطلاب حتى تُنشر.' : `يوجد ${draftItems.length} عناصر غير منشورة للطلاب في هذا المجلد.`}
                    </span>
                    <button
                      type="button"
                      class="sup-folder-publish-btn min-h-[34px] px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-extrabold transition-colors cursor-pointer whitespace-nowrap"
                      data-publish-ids="${Utils.escapeHtml(draftItems.map(it => it.id).join(','))}"
                      data-folder-label="${Utils.escapeHtml(catName)}"
                    >نشر المجلد للطلاب</button>
                  </div>
                ` : ''}
                ${noHoursCount > 0 ? `
                  <div class="px-4 py-2 bg-rose-50/80 text-[11px] font-bold text-rose-900">
                    ${noHoursCount === catItems.length
                      ? 'تنبيه: عناصر هذا المجلد بدون ساعات محددة، ولن تظهر للطلاب حتى تُحدد ساعاتها.'
                      : `تنبيه: يوجد ${noHoursCount} عناصر بدون ساعات محددة في هذا المجلد ولن تظهر للطلاب حتى تُحدد ساعاتها.`}
                  </div>
                ` : ''}
                ${catItems.map(item => renderItemRow(item, true)).join('')}
                <button
                  type="button"
                  class="sup-acc-folder-add-btn w-full min-h-[44px] pr-4 pl-3 sm:pr-6 sm:pl-4 py-2.5 flex items-center gap-1.5 text-xs font-bold cat-text hover:bg-stone-50 transition-colors cursor-pointer text-right"
                  data-add-type="${Utils.escapeHtml(type)}"
                  data-add-category="${Utils.escapeHtml(catName)}"
                >
                  <span>${isListeningSection ? '+ إضافة مادة مسموعة إلى هذا المجلد' : '+ إضافة كتاب إلى هذا المجلد'}</span>
                </button>
              </div>
            </div>
          `;
        });

        if (uncategorized.length > 0) {
          const uncatStateKey = `${type}::__uncategorized__`;
          const isUncatOpen = autoExpandMatches ? true : this.openFolders.has(uncatStateKey);
          folderBlocks.push(`
            <div>
              <div
                class="sup-folder-header min-h-[48px] px-3.5 sm:px-4 py-2.5 ${isUncatOpen ? 'cat-header-open' : 'bg-stone-50/75 hover:bg-stone-100/70'} transition-colors flex items-center justify-between gap-2.5 cursor-pointer select-none"
                role="button"
                tabindex="0"
                data-folder-key="${Utils.escapeHtml(uncatStateKey)}"
                aria-expanded="${isUncatOpen ? 'true' : 'false'}"
              >
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  <svg class="w-4 h-4 cat-icon-color shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                  </svg>
                  <span class="text-xs sm:text-sm font-bold text-slate-800 leading-snug break-words">${isListeningSection ? 'مسموع عام (بدون تصنيف)' : 'مقروء عام (بدون تصنيف)'}</span>
                  <span class="text-[11px] font-bold text-stone-500 tabular-nums shrink-0">(<bdi dir="ltr">${uncategorized.length}</bdi>)</span>
                </div>
                <svg class="w-4 h-4 text-stone-400 transition-transform duration-200 shrink-0 ${isUncatOpen ? 'rotate-180 cat-icon-color' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
                </svg>
              </div>
              <div class="${isUncatOpen ? '' : 'hidden'} divide-y divide-stone-100 bg-white">
                ${uncategorized.map(item => renderItemRow(item, true)).join('')}
              </div>
            </div>
          `);
        }

        itemsHtml = `<div class="divide-y divide-stone-200/80">${folderBlocks.join('')}</div>`;
      } else {
        itemsHtml = `
          <div class="divide-y divide-stone-100 bg-white">
            ${filtered.map(item => renderItemRow(item, false)).join('')}
          </div>
        `;
      }

      const secPublished = filtered.filter(a => AssignmentService.isPublished(a)).length;
      const secDraft = filtered.length - secPublished;
      const secRegisteredIds = new Set();
      filtered.forEach(a => {
        const enrolled = enrollmentMap.get(a.id) || [];
        enrolled.forEach(st => {
          const key = st?.id || st?.uid || st?.email || st?.name;
          if (key) secRegisteredIds.add(key);
        });
      });
      const secRegisteredCount = secRegisteredIds.size;

      const summaryParts = [];
      if (filtered.length === 0) {
        summaryParts.push('لا توجد تكاليف بعد');
      } else {
        summaryParts.push(this._formatAssignmentsCountAr(filtered.length));
        if (secPublished === 0) {
          summaryParts.push('كلها مسودة');
        } else if (secDraft === 0) {
          summaryParts.push('كلها منشورة');
        } else {
          summaryParts.push(`<bdi dir="ltr">${secPublished}</bdi> منشور`);
        }
        if (secRegisteredCount > 0) {
          summaryParts.push(`المسجّلون ${this._formatStudentCount(secRegisteredCount)}`);
        }
      }
      const sectionSummaryHtml = summaryParts.join(' <span class="text-stone-300" aria-hidden="true">·</span> ');
      const shortOpenNote = this._getShortSectionNote(type, requiredRLHours);

      return `
        <!-- Single Flat Card per Section (4px category accent rail, tinted icon circle, 5% open header tint, dark title) -->
        <section
          class="sup-acc-card ${sectionThemeClass} cat-accent-rail border border-stone-200/90 rounded-2xl bg-white shadow-2xs overflow-visible transition-colors ${isOpen ? '' : 'hover:border-stone-300 cursor-pointer'}"
          data-section-type="${Utils.escapeHtml(type)}"
          data-section-open="${isOpen ? '1' : '0'}"
        >
          <div
            class="sup-acc-header w-full min-h-[62px] px-3.5 sm:px-4 py-3 flex items-center justify-between gap-3 text-right transition-colors cursor-pointer select-none ${isOpen ? 'cat-header-open rounded-t-2xl' : 'hover:bg-stone-50/80 rounded-2xl'}"
            role="button"
            tabindex="0"
            data-acc-type="${Utils.escapeHtml(type)}"
            aria-expanded="${isOpen ? 'true' : 'false'}"
          >
            <div class="flex items-center gap-3 min-w-0 flex-1">
              <span class="w-9 h-9 rounded-full cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
                ${this._getSectionIconSvg(type)}
              </span>
              <div class="min-w-0 flex-1">
                <div class="text-sm sm:text-base font-black text-slate-900 leading-tight">
                  ${Utils.escapeHtml(AssignmentService.getTypeLabel(type))}
                </div>
                <div class="text-[11px] text-stone-500 font-medium tabular-nums leading-snug mt-0.5 flex items-center flex-wrap gap-x-1.5">
                  ${sectionSummaryHtml}
                </div>
              </div>
            </div>
            <svg class="w-4 h-4 text-stone-400 transition-transform duration-200 shrink-0 ${isOpen ? 'rotate-180 cat-icon-color' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
            </svg>
          </div>

          <div class="${isOpen ? '' : 'hidden'} border-t border-stone-200/80 rounded-b-2xl">
            ${shortOpenNote ? `
              <div class="px-3.5 sm:px-4 py-2 bg-stone-50/70 border-b border-stone-100 text-[11px] font-medium text-stone-500 leading-snug">
                ${Utils.escapeHtml(shortOpenNote)}
              </div>
            ` : ''}
            ${itemsHtml}
          </div>
        </section>
      `;
    }).join('');

    const emptyFilterMsg = isSearching
      ? `لا توجد تكاليف مطابقة لـ «${Utils.escapeHtml(this.searchQuery)}»`
      : (this.publishFilter === 'draft'
        ? 'لا توجد تكاليف في المسودة حالياً.'
        : 'لا توجد تكاليف منشورة حالياً.');

    root.innerHTML = (autoExpandMatches && totalMatches === 0)
      ? `
        <div class="py-10 px-4 text-center rounded-2xl border border-stone-200 bg-stone-50/60 space-y-1">
          <div class="text-sm font-bold text-slate-800">${emptyFilterMsg}</div>
          <div class="text-xs text-stone-500">جرّب تغيير الفلتر أو البحث بكلمة أخرى.</div>
        </div>
      `
      : sectionsHtml;

    const rerenderSelf = () => {
      const nextVisible = this._renderAccordionList(
        supervisorView,
        root,
        assignments,
        requiredRLHours,
        enrollmentMap,
        hasMixedPublishState,
        onSelectionChange
      );
      if (typeof onSelectionChange === 'function') onSelectionChange(nextVisible);
    };

    // Section accordion toggles (entire collapsed card + header clickable)
    const toggleType = (t) => {
      if (!t) return;
      this.openMenuId = null;
      if (this.openTypes.has(t)) this.openTypes.delete(t);
      else this.openTypes.add(t);
      rerenderSelf();
    };

    root.querySelectorAll('.sup-acc-card').forEach(card => {
      card.addEventListener('click', (e) => {
        if (card.dataset.sectionOpen === '0' && !e.target.closest('.sup-acc-header')) {
          toggleType(card.dataset.sectionType);
        }
      });
    });

    root.querySelectorAll('.sup-acc-header').forEach(header => {
      header.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleType(header.dataset.accType);
      });
      header.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleType(header.dataset.accType);
        }
      });
    });

    // Folder toggles inside «مقروء»
    const toggleFolder = (folderKey) => {
      if (!folderKey) return;
      this.openMenuId = null;
      if (this.openFolders.has(folderKey)) this.openFolders.delete(folderKey);
      else this.openFolders.add(folderKey);
      rerenderSelf();
    };

    root.querySelectorAll('.sup-folder-header').forEach(header => {
      header.addEventListener('click', () => toggleFolder(header.dataset.folderKey));
      header.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleFolder(header.dataset.folderKey);
        }
      });
    });

    // Inline «+ إضافة ... إلى هذا المجلد» row at bottom of open folder
    root.querySelectorAll('.sup-acc-folder-add-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const targetType = btn.dataset.addType || 'مقروء';
        const targetCat = btn.dataset.addCategory || '';
        this.openTypes.add(targetType);
        if (targetCat) this.openFolders.add(`${targetType}::${targetCat}`);
        supervisorView.openAssignmentModal(null, targetType, targetCat);
      });
    });

    // One-tap «نشر المجلد للطلاب» button inside folders containing unpublished drafts
    root.querySelectorAll('.sup-folder-publish-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ids = String(btn.dataset.publishIds || '').split(',').map(s => s.trim()).filter(Boolean);
        const folderLabel = btn.dataset.folderLabel || 'المجلد';
        if (ids.length === 0) return;
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'جاري النشر...';
        try {
          const res = await AssignmentService.bulkSetPublishedState(ids, true);
          Utils.showToast(`تم نشر «${folderLabel}» (${res.updatedCount}) للطلاب بنجاح ✓`, 'success');
          await supervisorView.loadAll({ forceRefresh: true });
        } catch (err) {
          btn.disabled = false;
          btn.textContent = originalText;
          Utils.showToast(err?.message || 'تعذّر نشر المجلد للطلاب', 'error');
        }
      });
    });

    // Row click -> opens Edit modal in normal mode, or toggles selection in multi-select mode
    root.querySelectorAll('.sup-asg-row').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.sup-asg-kebab-wrap') || e.target.closest('.sup-asg-enrolled-btn')) return;
        const asgId = row.dataset.asgId;
        if (!asgId) return;

        if (this.selectionMode) {
          if (this.selectedIds.has(asgId)) this.selectedIds.delete(asgId);
          else this.selectedIds.add(asgId);
          rerenderSelf();
        } else {
          this._closeOpenKebabMenu();
          supervisorView.openAssignmentModal(asgId);
        }
      });
    });

    // Kebab (⋮) toggle button
    root.querySelectorAll('.sup-asg-kebab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const wrap = btn.closest('.sup-asg-kebab-wrap');
        const menu = wrap?.querySelector('.sup-asg-kebab-menu');
        if (!menu) return;

        const wasOpen = this.openMenuId === id && !menu.classList.contains('hidden');
        this._closeOpenKebabMenu();
        if (!wasOpen) {
          this.openMenuId = id;
          menu.classList.remove('hidden');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });

    // Edit action inside ⋮
    root.querySelectorAll('.sup-asg-edit-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._closeOpenKebabMenu();
        supervisorView.openAssignmentModal(btn.dataset.id);
      });
    });

    // Publish / Draft toggle inside ⋮
    root.querySelectorAll('.sup-asg-toggle-pub-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        this._closeOpenKebabMenu();
        const id = btn.dataset.id;
        const shouldPublish = btn.dataset.nextPub === '1';
        try {
          await AssignmentService.setPublishedState(id, shouldPublish);
          Utils.showToast(shouldPublish ? 'تم نشر التكليف للطلاب ✓' : 'تم تحويل التكليف إلى مسودة ✓', 'success');
          await supervisorView.loadAll();
        } catch (err) {
          Utils.showToast(err?.message || 'تعذّر تحديث حالة النشر', 'error');
        }
      });
    });

    // Enrolled students button (both inline >0 link & inside ⋮)
    root.querySelectorAll('.sup-asg-enrolled-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._closeOpenKebabMenu();
        supervisorView.openEnrolledStudentsModal(btn.dataset.id);
      });
    });

    // Delete action inside ⋮ (mentions enrolled students count if > 0)
    root.querySelectorAll('.sup-asg-delete-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        this._closeOpenKebabMenu();
        const title = btn.dataset.title || 'هذا التكليف';
        const enrolledCount = Number(btn.dataset.enrolled) || 0;
        const confirmMsg = enrolledCount > 0
          ? `يوجد ${enrolledCount} طالب/ة مسجّلون حالياً في التكليف «${title}». هل أنت متأكد من حذفه؟ لن تتأثر سجلات الطلاب الذين سجّلوا مسبقاً.`
          : `هل أنت متأكد من حذف التكليف «${title}»؟`;
        const ok = await Utils.confirm(confirmMsg, 'تأكيد حذف التكليف');
        if (!ok) return;
        try {
          await AssignmentService.deleteAssignment(btn.dataset.id);
          Utils.showToast('تم حذف التكليف بنجاح', 'success');
          await supervisorView.loadAll();
        } catch (err) {
          Utils.showToast(err?.message || 'تعذّر حذف التكليف', 'error');
        }
      });
    });

    return visibleIds;
  }
};
