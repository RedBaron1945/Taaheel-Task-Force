/**
 * Mobile-First Inline Assignment Registration Wizard (3 Steps + Review Screen)
 * - Connected 3-circle stepper with full active step label & compact counters (2/2 ✓, 0/12)
 * - Hides app mobile bottom navigation while active & provides a header back arrow
 * - Full-width tappable item cards on mobile (no table headers on mobile; structured header on md+)
 * - Collapsible descriptions («المزيد / إخفاء») & direct «فتح المصادر» links
 * - Reading & Listening: single sticky progress + «اختياراتي (N) ▾» bar, single-open accordion folders,
 *   compact search + switcher layout, overflow gray-out
 * - Memorization: «اختياري هذا الشهر» badge in step header, blue/neutral 2-line info box, uniform weight hiding
 * - Review screen: Navy/Gold hero summary card with full unwrapped labels & corner ✓,
 *   3-column grid section headers (number | title & status | ✎ edit), grouped مقروء/مسموع 2-col layout,
 *   amber lock notice + mandatory pledge checkbox, and single-row sticky bottom action bar
 */

import { AssignmentService } from './assignmentService.js';
import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { Utils } from './utils.js';

export const StudentRegistrationWizard = {
  _state: null,

  /**
   * Hide or restore the app's mobile bottom nav while the registration wizard is active
   */
  _setWizardMobileShell(active) {
    const mobileNav = document.getElementById('mobile-bottom-nav');
    if (mobileNav) {
      mobileNav.style.display = active ? 'none' : '';
    }
    const shellWrap = document.getElementById('app-shell-wrapper');
    if (shellWrap) {
      shellWrap.style.paddingBottom = active ? '0.75rem' : '';
    }
  },

  /**
   * Clear any active state & restore mobile bottom nav
   */
  closeAll() {
    document.body.style.overflow = '';
    const warnModal = document.getElementById('reg-three-mem-warning-modal');
    if (warnModal) {
      if (typeof warnModal._closeHandler === 'function') warnModal._closeHandler();
      else warnModal.remove();
    }
    this._setWizardMobileShell(false);
    this._state = null;
  },

  /**
   * Show confirmation popup when a student chooses 3 memorization texts in a single month/cycle
   */
  _showThreeMemWarningModal({ onConfirm = null, onCancel = null } = {}) {
    const existing = document.getElementById('reg-three-mem-warning-modal');
    if (existing) {
      if (typeof existing._closeHandler === 'function') existing._closeHandler();
      else existing.remove();
    }

    const modal = document.createElement('div');
    modal.id = 'reg-three-mem-warning-modal';
    modal.className = 'fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'reg-three-mem-warning-title');

    let closed = false;
    const closeModal = (confirmed = false) => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onEsc);
      modal.remove();
      if (confirmed) {
        if (typeof onConfirm === 'function') onConfirm();
      } else if (typeof onCancel === 'function') {
        onCancel();
      }
    };

    const onEsc = (e) => {
      if (e.key === 'Escape') closeModal(false);
    };

    modal._closeHandler = () => closeModal(false);
    document.addEventListener('keydown', onEsc);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(false);
    });

    modal.innerHTML = `
      <div class="w-full max-w-sm rounded-2xl bg-white border border-stone-200 shadow-2xl overflow-hidden text-right" dir="rtl">
        <div class="p-5 sm:p-6 space-y-4">
          <div class="flex items-start gap-3">
            <span class="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M12 9v2m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.65 18.5h16.7a1 1 0 00.86-1.64l-7.5-13a1 1 0 00-1.72 0z"/>
              </svg>
            </span>
            <div class="min-w-0 flex-1 space-y-1">
              <h4 id="reg-three-mem-warning-title" class="text-sm sm:text-base font-black text-slate-900 leading-snug">
                تأكيد اختيار 3 متون معاً
              </h4>
              <p class="text-xs sm:text-sm font-medium text-slate-700 leading-relaxed">
                أوه، هذا عدد كبير من المتون لشهر واحد! هل أنت متأكد؟ يمكنك توزيعها على الأشهر القادمة، وليس بالضرورة أخذها كلها الآن.
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              id="reg-three-mem-confirm-btn"
              class="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#1e3a8a] hover:bg-blue-950 active:scale-[0.98] text-white text-xs sm:text-sm font-black transition-all cursor-pointer whitespace-nowrap"
            >نعم، متأكد</button>
            <button
              type="button"
              id="reg-three-mem-cancel-btn"
              class="min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-slate-700 text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap"
            >تراجع</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    modal.querySelector('#reg-three-mem-confirm-btn')?.addEventListener('click', () => closeModal(true));
    modal.querySelector('#reg-three-mem-cancel-btn')?.addEventListener('click', () => closeModal(false));
    modal.querySelector('#reg-three-mem-confirm-btn')?.focus();
  },

  /**
   * Always returns false for inline mode (no blocking overlay modal)
   */
  isOpen() {
    return false;
  },

  /**
   * Validate an external HTTP(S) resource URL safely (auto-prepending https:// for bare domains)
   */
  _getSafeSourceUrl(asg) {
    const raw = String(asg?.sourceUrl || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(raw)) return `https://${raw}`;
    return '';
  },

  /**
   * Reusable magnifying glass icon SVG for «معاينة» buttons
   */
  _magnifyingGlassIconSvg(cls = 'w-3.5 h-3.5 shrink-0') {
    return `
      <svg class="${cls}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/>
      </svg>
    `;
  },

  /**
   * Render compact inline «معاينة» button with magnifying glass icon linking directly to the assignment source
   */
  _renderPreviewButtonHtml(asg) {
    if (AssignmentService.getAssignmentType(asg) === 'إجباري') return '';
    const normTitle = this._normalizeSearchText(asg?.title);
    if (/^(?:التفسير|تفسير)\s*$|دوره\s*علميه/.test(normTitle)) return '';
    const safeUrl = this._getSafeSourceUrl(asg);
    if (!safeUrl) return '';
    const titleLabel = String(asg?.title || 'التكليف').trim();
    return `
      <a
        href="${Utils.escapeHtml(safeUrl)}"
        target="_blank"
        rel="noopener noreferrer"
        class="inline-source-link inline-flex items-center justify-center w-8 h-8 rounded-lg bg-transparent text-slate-500 hover:text-[#1e3a8a] active:scale-95 transition-all shrink-0"
        title="معاينة مصدر التكليف قبل التسجيل"
        aria-label="معاينة مصدر ${Utils.escapeHtml(titleLabel)}"
      >
        ${this._magnifyingGlassIconSvg('w-[17px] h-[17px] shrink-0')}
      </a>
    `;
  },

  /**
   * Render optional "معاينة المصدر" button (or subtle clarification if description mentions المصادر without URL)
   */
  _renderSourceActionHtml(asg, { skipIfInlinePreview = false } = {}) {
    const safeUrl = this._getSafeSourceUrl(asg);
    if (safeUrl) {
      if (skipIfInlinePreview) return '';
      return `
        <div class="mt-2">
          <a
            href="${Utils.escapeHtml(safeUrl)}"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-source-link inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50/80 hover:bg-blue-100 text-blue-900 text-xs font-extrabold transition-colors whitespace-nowrap"
            title="معاينة مصدر التكليف في نافذة جديدة"
          >
            ${this._magnifyingGlassIconSvg('w-3.5 h-3.5 text-blue-700 shrink-0')}
            <span>معاينة المصدر</span>
          </a>
        </div>
      `;
    }

    const desc = String(asg?.description || '');
    if (/فتح\s*المصادر|المصادر/i.test(desc)) {
      return `
        <div class="mt-1.5 text-[11px] font-medium text-blue-900/80">
          تجد رابط المصادر داخل بطاقة التكليف في صفحتك بعد تأكيد التسجيل.
        </div>
      `;
    }

    return '';
  },

  /**
   * Remove accidental repeated periods (e.g. "..") from Arabic descriptions
   */
  _cleanDescriptionText(text) {
    return String(text || '')
      .trim()
      .replace(/\.{2,}/g, '.')
      .replace(/\s+\./g, '.');
  },

  /**
   * Render mandatory assignment details collapsed by default behind «تفاصيل»
   * Moves any source-link note inside the expanded details block & formats the scientific course description cleanly
   */
  _renderMandatoryDetailsHtml(asg, st) {
    const cleanedDesc = this._cleanDescriptionText(asg?.description);
    const safeUrl = this._getSafeSourceUrl(asg);
    const combinedText = `${asg?.title || ''} ${cleanedDesc}`;
    const isScientificCourse = /دورة\s*علمية|منصتين|الشهادة/i.test(combinedText);

    if (!cleanedDesc && !safeUrl && !isScientificCourse) return '';

    const isExpanded = Boolean(st?.expandedDescIds?.has(asg.id));

    let bodyHtml = '';
    if (isExpanded) {
      if (isScientificCourse) {
        bodyHtml = `
          <div class="mt-2 pt-2 border-t border-blue-200/70 space-y-1.5 text-xs text-slate-600 leading-relaxed">
            <p>المطلوب: اختيار دورة واحدة وإتمامها والحصول على الشهادة من أي منصة.</p>
            <p class="font-medium text-blue-900/90">بعد تأكيد التسجيل تجد زر «فتح المصادر» في بطاقة التكليف لتصل إلى المنصتين.</p>
            ${safeUrl ? this._renderSourceActionHtml(asg) : ''}
          </div>
        `;
      } else {
        bodyHtml = `
          <div class="mt-2 pt-2 border-t border-blue-200/70 space-y-1.5 text-xs text-slate-600 leading-relaxed">
            ${cleanedDesc ? `<p>${Utils.escapeHtml(cleanedDesc)}</p>` : ''}
            ${this._renderSourceActionHtml(asg)}
          </div>
        `;
      }
    }

    return `
      <div class="mt-1">
        <button
          type="button"
          data-toggle-desc-id="${asg.id}"
          aria-expanded="${isExpanded ? 'true' : 'false'}"
          class="inline-desc-toggle-btn inline-flex items-center gap-1 py-1 text-xs font-bold text-blue-900 hover:text-blue-950 transition-colors cursor-pointer"
        >
          <span>${isExpanded ? 'إخفاء التفاصيل' : 'تفاصيل'}</span>
          <svg class="w-3.5 h-3.5 transition-transform duration-150 ${isExpanded ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
          </svg>
        </button>
        ${bodyHtml}
      </div>
    `;
  },

  /**
   * Render description clamped to 2 lines with an inline «المزيد / إخفاء التفاصيل» toggle when long
   */
  _renderCollapsibleDescriptionHtml(asg, st) {
    const raw = this._cleanDescriptionText(asg?.description);
    if (!raw) return '';

    const isLong = raw.length > 75;
    if (!isLong) {
      return `<p class="text-xs text-stone-500 mt-1 leading-relaxed">${Utils.escapeHtml(raw)}</p>`;
    }

    const isExpanded = Boolean(st?.expandedDescIds?.has(asg.id));
    return `
      <div class="mt-1">
        <p class="text-xs text-stone-500 leading-relaxed ${isExpanded ? '' : 'line-clamp-2'}">${Utils.escapeHtml(raw)}</p>
        <button
          type="button"
          data-toggle-desc-id="${asg.id}"
          class="inline-desc-toggle-btn mt-0.5 py-1 text-[11px] font-extrabold text-blue-900 hover:underline cursor-pointer"
        >${isExpanded ? 'إخفاء التفاصيل' : 'المزيد'}</button>
      </div>
    `;
  },

  /**
   * Normalize Arabic text lightly for smooth search matching
   */
  _normalizeSearchText(value) {
    return String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[\u064B-\u065F\u0670]/g, '');
  },

  /**
   * Split «العنوان - المؤلف» cleanly into mainTitle & author (supports -, –, — surrounded by spaces)
   */
  _splitTitleAndAuthor(rawTitle) {
    const text = String(rawTitle || '').trim();
    const match = text.match(/^(.*?)\s+[-–—]\s+(.+)$/);
    if (!match || !match[1].trim() || !match[2].trim()) {
      return { mainTitle: text, author: '' };
    }
    return { mainTitle: match[1].trim(), author: match[2].trim() };
  },

  /**
   * Render inline title HTML with weight 600 and optional muted author suffix («العنوان · المؤلف»)
   */
  _renderTitleWithAuthorHtml(rawTitle) {
    const { mainTitle, author } = this._splitTitleAndAuthor(rawTitle);
    return `<span class="font-semibold">${Utils.escapeHtml(mainTitle)}</span>${
      author ? `<span class="text-[13px] font-normal text-slate-500"> · ${Utils.escapeHtml(author)}</span>` : ''
    }`;
  },

  /**
   * Toggle a selection row's extra details block in-place with aria-expanded
   */
  _toggleRowTitleExpand(rowEl, st) {
    if (!rowEl || !st) return;
    const id = rowEl.dataset.rowId;
    if (!id) return;
    const extraEl = rowEl.querySelector('.inline-row-extra');
    if (!extraEl) return;
    const willExpand = !st.expandedTitleIds.has(id);
    if (willExpand) st.expandedTitleIds.add(id);
    else st.expandedTitleIds.delete(id);

    rowEl.setAttribute('aria-expanded', willExpand ? 'true' : 'false');
    extraEl.classList.toggle('hidden', !willExpand);
  },

  /**
   * Convert any Arabic-Indic numerals (٠-٩) to standard Latin digits (0-9)
   */
  _toLatinDigits(value) {
    if (value === null || value === undefined) return '';
    const map = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
    return String(value).replace(/[٠-٩]/g, ch => map[ch] || ch);
  },

  /**
   * Format exact hours string using full word «ساعة» (never abbreviated «س») with Latin numerals
   */
  _formatHoursRatio(selectedHours, targetHours) {
    return `<bdi dir="rtl">${this._toLatinDigits(AssignmentService.formatHoursNumber(selectedHours))} من ${this._toLatinDigits(AssignmentService.formatHoursNumber(targetHours))} ساعة</bdi>`;
  },

  /**
   * Render the full inline registration wizard directly inside `container`
   */
  renderInlineRegistrationTable({
    container,
    student = null,
    allAssignments = [],
    evalState,
    onConfirmed = null,
    previewMode = false,
    onClosePreview = null
  }) {
    if (!container || !evalState) return;

    const uid = previewMode
      ? '__supervisor_preview__'
      : AssignmentRegistrationService.getEffectiveStudentUid(student);
    const catalog = evalState.catalog;
    const requiredRLHours = AssignmentService.parsePositiveHours(evalState.requiredReadingListeningHours)
      ?? AssignmentRegistrationService.READING_LISTENING_TARGET_HOURS;
    const requiredRLUnits = AssignmentService.toHourUnits(requiredRLHours);
    const existingReg = previewMode ? null : evalState.registration;
    const prevIdsArr = previewMode
      ? []
      : (Array.isArray(evalState.previousAssignmentIds) ? evalState.previousAssignmentIds : []);
    const prevMemIdsArr = previewMode
      ? []
      : (Array.isArray(evalState.previousMemorizationIds) ? evalState.previousMemorizationIds : []);
    const previousAssignmentIds = new Set(prevIdsArr.filter(Boolean));
    const previousMemorizationIds = new Set(prevMemIdsArr.filter(Boolean));
    const cycleNumber = previewMode ? 1 : (Number(evalState.cycleNumber) >= 1 ? Number(evalState.cycleNumber) : 1);

    const validRLIds = new Set(catalog.readingListening.map(a => a.id));
    const validMemIds = new Set(catalog.memorization.map(a => a.id));

    // Mandatory items are ALWAYS auto-selected and locked
    const initialMandatory = new Set(catalog.mandatory.map(a => a.id));

    const maxMemAllowed = Math.max(
      0,
      AssignmentRegistrationService.MAX_MEMORIZATION_COUNT - previousMemorizationIds.size
    );

    const isEditCurrentCycle = Boolean(
      !previewMode &&
      evalState.isReopened &&
      !evalState.isNewCycle &&
      existingReg &&
      (
        (Array.isArray(existingReg.readingListeningIds) && existingReg.readingListeningIds.length > 0) ||
        (Array.isArray(existingReg.memorizationIds) && existingReg.memorizationIds.length > 0) ||
        (Array.isArray(existingReg.allAssignmentIds) && existingReg.allAssignmentIds.length > 0)
      )
    );
    const reopenToken = !previewMode && evalState.isReopened
      ? String(existingReg?.reopenedAt || existingReg?.updatedAt || `cycle_${cycleNumber}`)
      : '';

    const sanitizeRLIds = (idsArr) => {
      const set = new Set(
        (Array.isArray(idsArr) ? idsArr : []).filter(id => validRLIds.has(id) && !previousAssignmentIds.has(id))
      );
      if (set.size > 0) {
        const map = new Map(catalog.readingListening.map(a => [a.id, AssignmentService.toHourUnits(a.hours)]));
        let sum = 0;
        for (const id of Array.from(set)) {
          const u = map.get(id) || 0;
          if (sum + u <= requiredRLUnits) {
            sum += u;
          } else {
            set.delete(id);
          }
        }
      }
      return set;
    };

    const sanitizeMemIds = (idsArr) => new Set(
      (Array.isArray(idsArr) ? idsArr : [])
        .filter(id => validMemIds.has(id) && !previousAssignmentIds.has(id) && !previousMemorizationIds.has(id))
        .slice(0, maxMemAllowed)
    );

    const originalRLIds = isEditCurrentCycle ? Array.from(sanitizeRLIds(existingReg?.readingListeningIds)) : [];
    const originalMemIds = isEditCurrentCycle ? Array.from(sanitizeMemIds(existingReg?.memorizationIds)) : [];

    const draft = previewMode ? null : AssignmentRegistrationService.getDraft(uid);
    const draftMatchesSession = Boolean(
      draft && (
        evalState.isReopened
          ? (draft.reopenToken && draft.reopenToken === reopenToken)
          : !draft.reopenToken
      )
    );

    // Seed from session draft if student already started editing in this reopen session;
    // otherwise pre-populate directly from the student's current cycle registration!
    const initialRL = draftMatchesSession
      ? sanitizeRLIds(draft?.readingListeningIds)
      : (isEditCurrentCycle ? new Set(originalRLIds) : new Set());

    const initialMem = draftMatchesSession
      ? sanitizeMemIds(draft?.memorizationIds)
      : (isEditCurrentCycle ? new Set(originalMemIds) : new Set());

    // Build ordered list of visible steps
    const steps = [];
    if (catalog.mandatory.length > 0) {
      steps.push({ id: 'mandatory', title: 'المسار الإلزامي', shortTitle: 'المسار الإلزامي' });
    }
    steps.push({ id: 'rl', title: 'المقروء والمسموع معاً', shortTitle: 'المقروء والمسموع' });
    if (catalog.memorization.length > 0) {
      steps.push({ id: 'mem', title: 'المحفوظ (المتون)', shortTitle: 'المحفوظ' });
    }

    // Start directly on Step 2 (المقروء والمسموع) because Mandatory is auto-enrolled & locked
    const defaultStartIdx = catalog.mandatory.length > 0 ? 1 : 0;

    // Preserve active UI state if re-rendering for the same user & same reopen session
    const prevSame = this._state &&
      this._state.uid === uid &&
      this._state.previewMode === previewMode &&
      (this._state.reopenToken || '') === reopenToken
      ? this._state
      : null;

    const preservedStepIdx = typeof prevSame?.activeStepIndex === 'number'
      ? Math.min(Math.max(0, prevSame.activeStepIndex), steps.length - 1)
      : defaultStartIdx;

    // When editing a reopened current cycle, open directly on the Review screen showing
    // all current selections so the student can immediately remove or jump to add/swap.
    const initialInReviewMode = prevSame
      ? Boolean(prevSame.inReviewMode)
      : Boolean(isEditCurrentCycle);

    this._state = {
      container,
      uid,
      student,
      allAssignments,
      catalog,
      steps,
      activeStepIndex: preservedStepIdx,
      inReviewMode: initialInReviewMode,
      returnToReviewAfterEdit: Boolean(prevSame?.returnToReviewAfterEdit),
      pledgeAccepted: Boolean(prevSame?.pledgeAccepted),
      requiredRLHours,
      requiredRLUnits,
      existingReg,
      isEditCurrentCycle,
      reopenToken,
      reopenExpiresAt: evalState.reopenExpiresAt || null,
      reopenExpiresAtMs: evalState.reopenExpiresAtMs || null,
      originalRLIds,
      originalMemIds,
      onConfirmed,
      previewMode: Boolean(previewMode),
      onClosePreview,
      rlTab: prevSame?.rlTab || (catalog.reading.length > 0 ? 'مقروء' : 'مسموع'),
      rlSearchQuery: prevSame?.rlSearchQuery || '',
      picksDrawerOpen: Boolean(prevSame?.picksDrawerOpen),
      openFolderKey: prevSame?.openFolderKey || null,
      expandedDescIds: prevSame?.expandedDescIds ? new Set(prevSame.expandedDescIds) : new Set(),
      expandedTitleIds: prevSame?.expandedTitleIds ? new Set(prevSame.expandedTitleIds) : new Set(),
      reviewExpandedSections: prevSame?.reviewExpandedSections ? new Set(prevSame.reviewExpandedSections) : new Set(),
      _animateReviewEntrance: false,
      cycleNumber,
      previousAssignmentIds,
      previousMemorizationIds,
      mandatorySelected: initialMandatory,
      rlSelected: initialRL,
      memSelected: initialMem,
      threeMemConfirmed: Boolean((prevSame?.threeMemConfirmed || isEditCurrentCycle) && initialMem.size >= 3),
      hasSavedDraft: Boolean(prevSame?.hasSavedDraft || (!previewMode && draftMatchesSession)),
      submitting: false,
      errorMessage: ''
    };

    // Hide app mobile bottom nav while inside the wizard so sticky CTA sits cleanly at screen bottom
    this._setWizardMobileShell(true);
    this._renderInline(container);
  },

  /**
   * Render inline mandatory top-up list when supervisor adds new mandatory item(s)
   * after the student already confirmed registration.
   */
  renderInlineMandatoryUpdate({ container, student, existingRegistration, missingMandatory = [], onConfirmed = null }) {
    if (!container) return;

    const checkedIds = new Set(missingMandatory.map(a => a.id));
    let submitting = false;
    let errorMessage = '';

    const render = () => {
      const total = missingMandatory.length;
      const checkedCount = checkedIds.size;
      const allChecked = checkedCount === total;

      container.innerHTML = `
        <section class="rounded-2xl border border-amber-300 bg-white overflow-hidden">
          <div class="px-4 sm:px-5 py-3.5 bg-amber-50/80 border-b border-amber-200 flex items-center justify-between gap-2.5 flex-wrap">
            <div class="space-y-0.5">
              <h4 class="text-sm sm:text-base font-black text-amber-950">تكاليف جديدة في المسار الإلزامي</h4>
              <p class="text-xs font-medium text-amber-900/90">أضاف المشرف تكاليف جديدة ضمن المسار الإلزامي؛ هذه التكاليف مسجلة عليك تلقائياً — اضغط «تأكيد» لإضافتها لخطتك.</p>
            </div>
            <span class="text-xs font-bold text-amber-950 tabular-nums shrink-0"><bdi dir="ltr">${checkedCount}/${total}</bdi> ✓</span>
          </div>

          ${errorMessage ? `
            <div class="mx-4 mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold">
              ${Utils.escapeHtml(errorMessage)}
            </div>
          ` : ''}

          <div class="divide-y divide-stone-100">
            ${missingMandatory.map(asg => `
              <div class="px-4 py-3.5 bg-blue-50/55 flex items-start gap-3">
                <span
                  class="inline-flex items-center justify-center w-6 h-6 rounded-md bg-blue-100 border border-blue-300 text-blue-900 shrink-0"
                  title="مسجّل تلقائياً"
                  aria-label="مسجّل تلقائياً"
                >
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6" d="M5 13l4 4L19 7"/>
                  </svg>
                </span>
                <div class="flex-1 min-w-0">
                  <div class="flex items-start justify-between gap-2.5">
                    <div class="text-xs sm:text-sm font-bold text-slate-900 leading-6">${Utils.escapeHtml(asg.title)}</div>
                    <span class="self-start mt-[1px] inline-flex items-center text-[11px] leading-5 font-extrabold text-blue-950 bg-white border border-stone-200 px-2 py-0.5 rounded-md tabular-nums shrink-0 whitespace-nowrap">${AssignmentService.formatHoursLabel(asg.hours)}</span>
                  </div>
                  ${asg.description ? `<div class="text-xs text-stone-600 mt-1 leading-relaxed">${Utils.escapeHtml(this._cleanDescriptionText(asg.description))}</div>` : ''}
                  ${this._renderSourceActionHtml(asg)}
                </div>
              </div>
            `).join('')}
          </div>

          <div class="px-4 sm:px-5 py-3.5 border-t border-stone-200 bg-stone-50/60 flex items-center justify-end">
            <button
              type="button"
              id="inline-mand-upd-confirm"
              ${allChecked && !submitting ? '' : 'disabled'}
              class="w-full sm:w-auto px-5 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-black transition-colors whitespace-nowrap ${
                allChecked && !submitting
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer'
                  : 'bg-stone-200 text-stone-500 cursor-not-allowed'
              }"
            >${submitting ? 'جارٍ التأكيد والحفظ...' : 'تأكيد إضافة المسار الإلزامي ✓'}</button>
          </div>
        </section>
      `;

      container.querySelector('#inline-mand-upd-confirm')?.addEventListener('click', async () => {
        if (submitting || checkedIds.size !== missingMandatory.length) return;
        submitting = true;
        errorMessage = '';
        render();
        try {
          const updatedReg = await AssignmentRegistrationService.confirmMissingMandatory({
            student,
            existingRegistration,
            newMandatoryAssignments: missingMandatory
          });
          Utils.showToast('تم تسجيل تكاليف المسار الإلزامي الجديدة بنجاح ✓', 'success');
          if (typeof onConfirmed === 'function') {
            await onConfirmed(updatedReg);
          }
        } catch (err) {
          submitting = false;
          errorMessage = err?.message || 'تعذّر حفظ تكاليف المسار الإلزامي في الخادم. يرجى إعادة المحاولة.';
          render();
        }
      });
    };

    render();
  },

  _saveDraftNow() {
    const st = this._state;
    if (!st || st.previewMode) return;
    AssignmentRegistrationService.saveDraft(st.uid, {
      step: (st.activeStepIndex || 0) + 1,
      mandatoryIds: Array.from(st.mandatorySelected),
      readingListeningIds: Array.from(st.rlSelected),
      memorizationIds: Array.from(st.memSelected),
      reopenToken: st.reopenToken || ''
    });
    st.hasSavedDraft = true;
  },

  _sumUnits(idSet, list) {
    let total = 0;
    for (const item of list) {
      if (idSet.has(item.id)) {
        total += AssignmentService.toHourUnits(item.hours);
      }
    }
    return total;
  },

  _isMandatorySatisfied(st) {
    return st.mandatorySelected.size === st.catalog.mandatory.length;
  },

  _isRLSatisfied(st) {
    return this._sumUnits(st.rlSelected, st.catalog.readingListening) === st.requiredRLUnits;
  },

  _isMemWithinLimit(st) {
    const selectedCount = st?.memSelected ? st.memSelected.size : 0;
    if (selectedCount === 0) return true;
    const prevCount = st?.previousMemorizationIds ? st.previousMemorizationIds.size : 0;
    return prevCount + selectedCount <= AssignmentRegistrationService.MAX_MEMORIZATION_COUNT;
  },

  _isReadyToConfirm(st) {
    return this._isMandatorySatisfied(st) && this._isRLSatisfied(st) && this._isMemWithinLimit(st);
  },

  _getFirstIncompleteStepIndex(st) {
    if (!this._isMandatorySatisfied(st)) {
      const idx = st.steps.findIndex(s => s.id === 'mandatory');
      if (idx >= 0) return idx;
    }
    if (!this._isRLSatisfied(st)) {
      const idx = st.steps.findIndex(s => s.id === 'rl');
      if (idx >= 0) return idx;
    }
    if (!this._isMemWithinLimit(st)) {
      const idx = st.steps.findIndex(s => s.id === 'mem');
      if (idx >= 0) return idx;
    }
    return -1;
  },

  _scrollContainerTopIfNeeded(container) {
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.top < 12) {
      container.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  },

  /**
   * STEP 1: Mandatory Assignments (Informational full-width cards, locked ✓, details collapsed behind «تفاصيل»)
   */
  _buildMandatorySectionHtml(st, mandList, stepNumber) {
    const totalMandatoryUnits = mandList.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
    const totalMandatoryHours = AssignmentService.roundHours(totalMandatoryUnits / 100);

    return `
      <section class="cat-theme-mandatory cat-accent-rail bg-white">
        <div class="px-4 sm:px-5 py-3.5 space-y-2.5">
          <div class="flex items-center gap-2.5">
            <span class="w-8 h-8 rounded-full cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
              ${AssignmentService.getTypeIconSvg('إجباري', 'w-4 h-4')}
            </span>
            <h4 class="text-sm sm:text-base font-black text-slate-900">${stepNumber}. المسار الإلزامي</h4>
          </div>

          <div class="text-[11px] sm:text-xs font-semibold text-slate-800 cat-header-open border border-[var(--cat-border)] rounded-xl px-3 py-2 flex items-center gap-2">
            <svg class="w-4 h-4 cat-icon-color shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
            </svg>
            <span class="whitespace-nowrap truncate">تكاليف المسار الإلزامي مسجّلة عليك تلقائياً</span>
          </div>
        </div>

        <!-- Desktop-only column header (hidden on mobile) -->
        <div class="hidden md:grid md:grid-cols-[44px_1fr_auto] items-center gap-3 px-5 py-2 border-y border-stone-200 bg-stone-50/70 text-[11px] font-bold text-stone-500">
          <span class="text-center">مُسجّل</span>
          <span>تكليف المسار الإلزامي</span>
          <span class="text-left">الوزن</span>
        </div>

        <div class="divide-y divide-stone-100 border-t md:border-t-0 border-stone-100">
          ${mandList.map(asg => `
            <div class="px-4 sm:px-5 py-3.5 cat-header-open flex items-center gap-3">
              <span
                class="inline-flex items-center justify-center w-6 h-6 rounded-md cat-icon-circle border border-[var(--cat-border)] shrink-0"
                title="مسجّل عليك تلقائياً"
                aria-label="مسجّل تلقائياً"
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6" d="M5 13l4 4L19 7"/>
                </svg>
              </span>
              <div class="flex-1 min-w-0">
                <div class="flex items-start justify-between gap-2.5">
                  <div class="text-sm font-bold text-slate-900 leading-6 min-w-0">${Utils.escapeHtml(asg.title)}</div>
                  <span class="self-start mt-[1px] inline-flex items-center text-[11px] leading-5 font-extrabold cat-hours-badge px-2 py-0.5 rounded-md tabular-nums shrink-0 whitespace-nowrap">
                    ${AssignmentService.formatHoursLabel(asg.hours)}
                  </span>
                </div>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="px-4 sm:px-5 py-2.5 border-t border-stone-100 bg-stone-50/50 flex items-center justify-end">
          <span class="text-xs font-bold text-slate-600 tabular-nums">
            المجموع: <strong class="font-extrabold cat-text"><bdi dir="rtl">${AssignmentService.formatHoursLabel(totalMandatoryHours)}</bdi></strong>
          </span>
        </div>
      </section>
    `;
  },

  /**
   * STEP 2: Reading & Listening
   * - Single unified sticky bar: «N من 12 ساعة · اختياراتي (N) ▾» + thin progress bar + expandable drawer
   * - Compact switcher + search row (minimum rows, no expand/collapse all buttons, accordion folders)
   */
  _buildRLSectionHtml(st, {
    rlSelectedUnits,
    rlTargetUnits,
    rlSelectedHours,
    rlTargetHours,
    rlRemainingHours,
    rlDone,
    rlPct,
    readingSelectedCount,
    listeningSelectedCount
  }) {
    const selectedItems = st.catalog.readingListening.filter(a => st.rlSelected.has(a.id));
    const picksCount = selectedItems.length;
    const isPicksOpen = Boolean(st.picksDrawerOpen);
    const isSearching = Boolean(st.rlSearchQuery.trim());
    const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const initialProgressPct = (!prefersReducedMotion && typeof st._prevRLPct === 'number' && st._prevRLPct !== rlPct)
      ? st._prevRLPct
      : rlPct;

    const topHeaderEl = typeof document !== 'undefined' ? document.getElementById('app-top-header') : null;
    const stickyTopPx = topHeaderEl && topHeaderEl.offsetHeight > 0 ? topHeaderEl.offsetHeight : 60;

    return `
      <section class="bg-[#f1f5f9]">
        <!-- Single Sticky Unified Bar: Always visible while scrolling («اخترت N من 12 ساعة» + «اختياراتي ▾») -->
        <div
          id="inline-rl-sticky-counter"
          class="sticky z-20 bg-white/95 backdrop-blur-sm border-b border-stone-200 shadow-[0_2px_10px_rgba(15,23,42,0.06)]"
          style="top:${stickyTopPx}px"
        >
          <button
            type="button"
            id="inline-rl-my-picks-toggle"
            aria-expanded="${isPicksOpen ? 'true' : 'false'}"
            class="w-full px-4 sm:px-5 py-2.5 min-h-[48px] flex items-center justify-between gap-2 text-right hover:bg-stone-50/80 transition-colors cursor-pointer"
          >
            <div class="flex items-center gap-2 min-w-0 flex-wrap text-xs sm:text-sm font-extrabold">
              <span class="tabular-nums ${rlDone ? 'text-emerald-700' : 'text-blue-950'}">
                ${rlDone ? '✓ ' : ''}اخترت ${this._formatHoursRatio(rlSelectedHours, rlTargetHours)}
              </span>
              <span class="text-stone-300" aria-hidden="true">·</span>
              <span class="text-slate-700 inline-flex items-center gap-1 whitespace-nowrap">
                <span>اختياراتي${picksCount > 0 ? ` (<span class="tabular-nums">${picksCount}</span>)` : ''}</span>
                <svg class="w-4 h-4 text-stone-500 transition-transform duration-200 ${isPicksOpen ? 'rotate-180 text-blue-900' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
                </svg>
              </span>
            </div>
            ${!rlDone ? `
              <span class="text-[11px] font-bold text-stone-500 tabular-nums shrink-0 whitespace-nowrap">
                متبقي ${AssignmentService.formatHoursNumber(rlRemainingHours)} س
              </span>
            ` : `
              <span class="text-[11px] font-extrabold text-emerald-700 shrink-0 whitespace-nowrap">اكتمل النصاب ✓</span>
            `}
          </button>

          <!-- Integrated Thin Smooth Progress Bar -->
          <div class="w-full h-1.5 bg-stone-100 overflow-hidden" role="progressbar" aria-valuenow="${rlPct}" aria-valuemin="0" aria-valuemax="100">
            <div
              id="inline-rl-progress-fill"
              data-target-pct="${rlPct}"
              class="rl-progress-fill h-full ${rlDone ? 'bg-emerald-600' : 'bg-[#1e3a8a]'}"
              style="width:${initialProgressPct}%"
            ></div>
          </div>

          <!-- Expandable «اختياراتي» Drawer -->
          ${isPicksOpen ? `
            <div class="border-t border-stone-200 bg-stone-50/70 max-h-56 overflow-y-auto">
              ${picksCount === 0 ? `
                <div class="px-4 py-3.5 text-xs font-medium text-stone-500 text-center">
                  لم تختر أي كتاب أو مادة مسموعة بعد — انقر على أي بطاقة أدناه لإضافتها.
                </div>
              ` : `
                <ul class="divide-y divide-stone-200/70 bg-white">
                  ${selectedItems.map(item => `
                    <li class="${AssignmentService.getTypeThemeClass(item)} px-4 py-2.5 flex items-center justify-between gap-2.5">
                      <div class="min-w-0">
                        <div class="text-xs font-bold text-slate-900 truncate">${Utils.escapeHtml(item.title)}</div>
                        <div class="flex items-center gap-1.5 flex-wrap mt-1">
                          ${AssignmentService.renderTypeBadge(item.assignmentType)}
                          <span class="cat-hours-badge inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums">
                            ${AssignmentService.formatHoursLabel(item.hours)}
                          </span>
                        </div>
                      </div>
                      <div class="flex items-center gap-1.5 shrink-0">
                        ${this._renderPreviewButtonHtml(item)}
                        <button
                          type="button"
                          data-remove-rl-id="${item.id}"
                          class="inline-remove-pick-btn min-h-[44px] px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-800 text-xs font-bold text-stone-600 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                        >إزالة</button>
                      </div>
                    </li>
                  `).join('')}
                </ul>
              `}
            </div>
          ` : ''}
        </div>

        <!-- Compact Switcher (المقروء / المسموع) + Search Input (44px min touch targets) -->
        <div class="px-3 sm:px-5 py-2.5 bg-white border-b border-[#e6e9f2] flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div class="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 shrink-0">
            <button
              type="button"
              data-rl-tab="مقروء"
              class="inline-rl-tab-btn cat-theme-read inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 min-h-[44px] rounded-lg text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap text-center ${
                st.rlTab === 'مقروء' ? 'cat-pill-solid shadow-xs' : 'text-slate-700 hover:bg-white/80'
              }"
            >
              <span class="${st.rlTab === 'مقروء' ? 'text-white' : 'cat-icon-color'} shrink-0" aria-hidden="true">${AssignmentService.getTypeIconSvg('مقروء', 'w-3.5 h-3.5')}</span>
              <span>المقروء${st.catalog.reading.length > 0 ? ` (<span class="tabular-nums">${st.catalog.reading.length}</span>)` : ''}${readingSelectedCount > 0 ? ` · ${readingSelectedCount}` : ''}</span>
            </button>
            <button
              type="button"
              data-rl-tab="مسموع"
              class="inline-rl-tab-btn cat-theme-listen inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 min-h-[44px] rounded-lg text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap text-center ${
                st.rlTab === 'مسموع' ? 'cat-pill-solid shadow-xs' : 'text-slate-700 hover:bg-white/80'
              }"
            >
              <span class="${st.rlTab === 'مسموع' ? 'text-white' : 'cat-icon-color'} shrink-0" aria-hidden="true">${AssignmentService.getTypeIconSvg('مسموع', 'w-3.5 h-3.5')}</span>
              <span>المسموع${st.catalog.listening.length > 0 ? ` (<span class="tabular-nums">${st.catalog.listening.length}</span>)` : ''}${listeningSelectedCount > 0 ? ` · ${listeningSelectedCount}` : ''}</span>
            </button>
          </div>

          <div class="relative flex-1">
            <input
              type="search"
              id="inline-rl-search"
              value="${Utils.escapeHtml(st.rlSearchQuery)}"
              placeholder="${st.rlTab === 'مقروء' ? 'ابحث باسم الكتاب أو التصنيف...' : 'ابحث باسم المادة المسموعة أو المجلد...'}"
              class="w-full min-h-[44px] pr-10 pl-11 py-2 text-xs sm:text-sm rounded-xl bg-[#f8fafc] border border-[#e6e9f2] focus:bg-white focus:border-[#1e3a8a] focus:ring-2 focus:ring-[#1e3a8a]/15 focus:outline-hidden text-slate-900 font-medium"
              autocomplete="off"
            />
            <span class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"/>
              </svg>
            </span>
            <button
              type="button"
              id="inline-rl-search-clear"
              class="${isSearching ? '' : 'hidden'} absolute left-0.5 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-xs font-bold text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="مسح البحث"
            >✕</button>
          </div>
        </div>

        ${(() => {
          const prevRLCount = st.catalog.readingListening.filter(a => st.previousAssignmentIds?.has(a.id)).length;
          if (prevRLCount <= 0) return '';
          return `
            <div class="px-3.5 sm:px-5 py-2 bg-emerald-50/75 border-b border-emerald-200/80 text-[11px] sm:text-xs font-bold text-emerald-900 flex items-center gap-2">
              <span class="w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] font-black inline-flex items-center justify-center shrink-0" aria-hidden="true">✓</span>
              <span>تم استبعاد <bdi dir="ltr">${prevRLCount}</bdi> من التكاليف التي سبق اختيارها في الدورات السابقة — اختر تكاليف جديدة.</span>
            </div>
          `;
        })()}

        <div id="inline-rl-table-container">
          ${this._buildRLListHtml(st, rlSelectedUnits, rlTargetUnits, rlTargetHours, rlRemainingHours)}
        </div>
      </section>
    `;
  },

  /**
   * STEP 3: Memorization Texts («3. المحفوظ (المتون)»)
   * - Single badge row: «اختياري هذا الشهر» + «اخترت N من 3 للمرحلة ◯◯◯», with «10 ساعات لكل متن» lighter line below
   * - Calm blue/slate ℹ guidance card (turns emerald only when 3/3 complete; no date-based amber state)
   * - Generic stage deadline text without tying to any date field; limit note shown only at 3/3
   * - No pre-selection or mandatory styling; remaining unselected items disabled cleanly once 3 texts are reached
   */
  _buildMemSectionHtml(st, memList, memSelectedCount, memCountLabel, memSelectedHours, stepNumber) {
    const uniqueWeights = new Set(memList.map(a => AssignmentService.toHourUnits(a.hours)));
    const uniformWeight = memList.length > 0 && uniqueWeights.size === 1;
    const uniformHoursLabel = uniformWeight ? this._toLatinDigits(AssignmentService.formatHoursLabel(memList[0].hours)) : '';
    const maxMem = AssignmentRegistrationService.MAX_MEMORIZATION_COUNT;
    const prevMemCount = st.previousMemorizationIds ? st.previousMemorizationIds.size : 0;
    const cumulativeMemCount = prevMemCount + memSelectedCount;
    const reachedMemLimit = cumulativeMemCount >= maxMem;

    const cardTone = reachedMemLimit
      ? {
          wrap: 'bg-emerald-50/85 border-emerald-200/95',
          divider: 'border-emerald-200/75',
          iconWrap: 'text-emerald-700',
          title: 'text-emerald-950',
          sub: 'text-emerald-900/90',
          meta: 'text-emerald-900',
          small: 'text-emerald-800/85',
          iconSvg: `
            <svg class="w-5 h-5 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
            </svg>
          `
        }
      : {
          wrap: 'bg-sky-50/70 border-sky-200/85',
          divider: 'border-sky-200/70',
          iconWrap: 'text-sky-700',
          title: 'text-slate-900',
          sub: 'text-slate-700',
          meta: 'text-slate-800',
          small: 'text-slate-600',
          iconSvg: `
            <svg class="w-5 h-5 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
            </svg>
          `
        };

    const guidanceTitle = reachedMemLimit
      ? `اكتملت ${this._toLatinDigits(maxMem)} متون على مدى مرحلة التأهيل كلها ✓`
      : `${this._toLatinDigits(maxMem)} متون على مدى مرحلة التأهيل كلها`;

    const guidanceSubtitle = reachedMemLimit
      ? (prevMemCount >= maxMem
          ? 'أتممت المتون الثلاثة في الدورات السابقة، ولا حاجة لاختيار المزيد.'
          : 'اخترت المتون الثلاثة لمرحلة التأهيل. لتبديل متن، ألغِ اختيار أحد المتون المختارة أولاً.')
      : 'ليس مطلوباً اختيارها الآن. وزّعها على الأشهر كما تناسبك.';

    return `
      <section class="cat-theme-memorize cat-accent-rail bg-white">
        <div class="px-4 sm:px-5 py-3.5 space-y-2.5">
          <!-- Step Header Title -->
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-8 h-8 rounded-full cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
              ${AssignmentService.getTypeIconSvg('محفوظ', 'w-4 h-4')}
            </span>
            <h4 class="text-sm sm:text-base font-black text-slate-900 tabular-nums">${this._toLatinDigits(stepNumber)}. المحفوظ (المتون)</h4>
          </div>

          <!-- Header Instruction Badge + Lighter Uniform Hours Line Underneath -->
          <div class="space-y-1">
            <div>
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200/90">
                اختر ما ستحفظه خلال فترة الشهر الحالي
              </span>
            </div>
            ${uniformWeight ? `
              <div class="text-[11px] font-medium text-slate-500 tabular-nums"><bdi dir="rtl">${Utils.escapeHtml(uniformHoursLabel)} لكل متن</bdi></div>
            ` : (memSelectedCount > 0 ? `
              <div class="text-[11px] font-medium text-slate-500 tabular-nums"><bdi dir="rtl">${Utils.escapeHtml(this._toLatinDigits(memCountLabel))} · ${Utils.escapeHtml(this._toLatinDigits(AssignmentService.formatHoursLabel(memSelectedHours)))}</bdi></div>
            ` : '')}
          </div>

          <!-- Calm Informational Guidance Card (Blue/Slate default, Emerald only at 3/3) -->
          <div class="rounded-xl border px-3.5 py-3.5 flex items-start gap-2.5 transition-colors ${cardTone.wrap}">
            <span class="${cardTone.iconWrap} shrink-0">${cardTone.iconSvg}</span>
            <div class="flex-1 min-w-0 space-y-2">
              <div class="space-y-1">
                <div class="text-xs sm:text-sm font-black leading-snug tabular-nums ${cardTone.title}">
                  ${guidanceTitle}
                </div>
                <p class="text-xs font-medium leading-relaxed tabular-nums ${cardTone.sub}">
                  ${guidanceSubtitle}
                </p>
              </div>

              ${!reachedMemLimit ? `
                <div class="pt-2 border-t ${cardTone.divider} space-y-1">
                  <div class="text-[11px] font-bold ${cardTone.small}">أمثلة على التوزيع:</div>
                  <ul class="grid grid-cols-1 sm:grid-cols-3 gap-x-3 gap-y-1 text-[11px] sm:text-xs font-semibold ${cardTone.meta}">
                    <li class="flex items-center gap-1.5">
                      <span class="text-slate-400 shrink-0" aria-hidden="true">•</span>
                      <span>متن واحد في كل شهر</span>
                    </li>
                    <li class="flex items-center gap-1.5">
                      <span class="text-slate-400 shrink-0" aria-hidden="true">•</span>
                      <span>الثلاثة دفعة واحدة هذا الشهر</span>
                    </li>
                    <li class="flex items-center gap-1.5">
                      <span class="text-slate-400 shrink-0" aria-hidden="true">•</span>
                      <span>لا شيء هذا الشهر وتؤجلها لما بعد</span>
                    </li>
                  </ul>
                </div>
              ` : ''}

              <div class="pt-2 border-t ${cardTone.divider} space-y-0.5">
                <div class="text-[11px] sm:text-xs font-bold leading-relaxed ${cardTone.meta}">
                  يجب إكمال الثلاثة قبل نهاية مرحلة التأهيل
                </div>
                ${reachedMemLimit ? `
                  <div class="text-[11px] font-semibold leading-relaxed tabular-nums ${cardTone.small}">
                    بعد اختيار ${this._toLatinDigits(maxMem)} متون لا يمكن إضافة المزيد
                  </div>
                ` : ''}
              </div>
            </div>
          </div>
        </div>

        <div class="p-3 sm:p-4 bg-[#f8fafc] border-t border-[#e6e9f2] space-y-[6px]">
          ${[...memList]
            .sort((a, b) => {
              const aPrev = st.previousAssignmentIds?.has(a.id) || st.previousMemorizationIds?.has(a.id) ? 1 : 0;
              const bPrev = st.previousAssignmentIds?.has(b.id) || st.previousMemorizationIds?.has(b.id) ? 1 : 0;
              return aPrev - bPrev;
            })
            .map(asg => {
            const isPrevDone = Boolean(st.previousAssignmentIds?.has(asg.id) || st.previousMemorizationIds?.has(asg.id));
            const isSelected = !isPrevDone && st.memSelected.has(asg.id);
            const isLimitLocked = !isPrevDone && !isSelected && reachedMemLimit;
            const isLocked = isPrevDone || isLimitLocked;
            const isExpanded = st.expandedTitleIds.has(asg.id);
            const justChecked = isSelected && st._justCheckedMemId === asg.id;
            const hoursShort = `${this._toLatinDigits(AssignmentService.formatHoursNumber(asg.hours))} س`;
            const hoursFullLabel = this._toLatinDigits(AssignmentService.formatHoursLabel(asg.hours));
            const previewBtnHtml = this._renderPreviewButtonHtml(asg);
            const extraHtml = !isLocked
              ? `${this._renderCollapsibleDescriptionHtml(asg, st)}${this._renderSourceActionHtml(asg, { skipIfInlinePreview: true })}`
              : '';
            const hasExtra = Boolean(extraHtml.trim());

            return `
              <div
                class="inline-mem-row cat-theme-memorize rounded-[12px] min-h-[52px] px-[12px] py-[11px] border flex items-start gap-[10px] transition-all duration-150 ${
                  isPrevDone
                    ? 'bg-emerald-50/45 border-emerald-200/80 opacity-85 cursor-default'
                    : (isSelected
                        ? 'cat-box-selected cursor-pointer'
                        : (isLimitLocked
                            ? 'bg-slate-50/95 border-slate-200/90 opacity-80 cursor-not-allowed'
                            : 'bg-white border-[#e6e9f2] hover:border-[var(--cat-color)]/45 cursor-pointer'))
                }"
                data-row-id="${asg.id}"
                data-disabled="${isLocked ? 'true' : 'false'}"
                data-prev-done="${isPrevDone ? 'true' : 'false'}"
                aria-expanded="${isExpanded ? 'true' : 'false'}"
                ${isPrevDone ? 'title="سبق اختياره في دورة سابقة"' : (isLimitLocked ? `title="بعد اختيار ${this._toLatinDigits(maxMem)} متون لا يمكن إضافة المزيد"` : '')}
              >
                <!-- 44x44px Tap Area housing 22px Custom Checkbox -->
                <button
                  type="button"
                  role="checkbox"
                  aria-checked="${isSelected || isPrevDone ? 'true' : 'false'}"
                  aria-disabled="${isLocked ? 'true' : 'false'}"
                  aria-label="${Utils.escapeHtml(asg.title)}"
                  data-id="${asg.id}"
                  ${isLocked ? 'disabled' : ''}
                  class="inline-mem-chk-btn flex-none w-[44px] h-[44px] -mt-[10px] -mb-[10px] -mr-[10px] -ml-[4px] flex items-center justify-center ${
                    isLocked ? 'cursor-not-allowed' : 'cursor-pointer'
                  }"
                >
                  <span
                    aria-hidden="true"
                    class="w-[22px] h-[22px] rounded-[7px] border-[1.5px] flex items-center justify-center transition-colors duration-150 ${
                      isPrevDone
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : (isSelected
                            ? 'cat-check-selected'
                            : (isLimitLocked ? 'bg-slate-100 border-slate-300/80' : 'bg-white border-slate-300'))
                    }"
                  >
                    ${isSelected || isPrevDone ? `
                      <svg class="w-3.5 h-3.5 ${justChecked ? 'rl-check-pop' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/>
                      </svg>
                    ` : ''}
                  </span>
                </button>

                <!-- Cleanly Wrapped 15px/600/1.6 Title + Selected/Disabled Status & Extra Details -->
                <div class="flex-1 min-w-0">
                  <div class="inline-row-title text-[15px] leading-[1.6] font-semibold whitespace-normal break-words ${
                    isLimitLocked ? 'text-slate-400' : (isPrevDone ? 'text-slate-600' : 'text-slate-900')
                  }">${this._renderTitleWithAuthorHtml(asg.title)}</div>
                  ${isPrevDone
                    ? '<div class="text-[11px] font-bold text-emerald-700 leading-tight mt-0.5">سبق اختياره ✓</div>'
                    : (isSelected
                        ? `<div class="text-[11px] font-bold cat-text leading-tight mt-0.5 tabular-nums">سيُحتسب هذا الشهر (${Utils.escapeHtml(hoursFullLabel)})</div>`
                        : (isLimitLocked
                            ? `<div class="text-[11px] font-semibold text-slate-500 leading-tight mt-0.5 tabular-nums">اكتمل اختيار ${this._toLatinDigits(maxMem)} متون</div>`
                            : ''))}
                  ${hasExtra ? `<div class="inline-row-extra ${isExpanded ? '' : 'hidden'}">${extraHtml}</div>` : ''}
                </div>

                ${(previewBtnHtml || !uniformWeight || isSelected) ? `
                  <div class="flex items-center gap-1 flex-none self-start -mt-[4px]">
                    ${isSelected ? `
                      <button
                        type="button"
                        data-unselect-mem-id="${asg.id}"
                        aria-label="إلغاء اختيار ${Utils.escapeHtml(asg.title)}"
                        class="inline-mem-unselect-btn min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:text-rose-700 hover:bg-rose-50/80 transition-colors cursor-pointer whitespace-nowrap"
                      >إلغاء</button>
                    ` : ''}
                    ${previewBtnHtml}
                    ${!uniformWeight ? `
                      <span
                        aria-label="${Utils.escapeHtml(hoursFullLabel)}"
                        class="flex-none px-2 py-0.5 rounded-md text-[11px] leading-4 font-extrabold tabular-nums whitespace-nowrap ${
                          isLimitLocked ? 'bg-slate-100 text-slate-400' : 'cat-hours-badge'
                        }"
                      ><bdi dir="rtl">${hoursShort}</bdi></span>
                    ` : ''}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  },

  /**
   * Reusable pencil icon for Review screen «تعديل» actions
   */
  _pencilIconSvg(cls = 'w-4 h-4 shrink-0') {
    return `
      <svg class="${cls}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M15.232 5.232l3.536 3.536M4 20h4.586a1 1 0 00.707-.293l9.9-9.9a2 2 0 000-2.828l-1.757-1.757a2 2 0 00-2.828 0l-9.9 9.9A1 1 0 004 15.828V20z"/>
      </svg>
    `;
  },

  /**
   * REVIEW SCREEN before final confirmation:
   * - Navy & Gold Hero summary card: big total with 600ms count-up, status badge, segmented proportion bar,
   *   3 compact clickable boxes (big N on top, single-line label below) that scroll to sections, and ●○○ memorization tracker
   * - Standalone section cards with 3px section-colored side bar, thin row dividers, uniform light-navy hour badges,
   *   44px text «تعديل ✎» buttons, and «عرض الكل (N)» collapse when items > 5
   * - Unified amber warning + pledge card with checkbox at start of line (right in RTL)
   * - 16px gaps on light gray surface (#f1f5f9) + subtle staggered entrance motion
   */
  _buildReviewScreenHtml(st, {
    mandList,
    mandDone,
    rlDone,
    rlSelectedHours,
    rlTargetHours,
    rlRemainingHours,
    memList,
    memSelectedHours,
    readyToConfirm
  }) {
    const selectedReading = st.catalog.reading.filter(a => st.rlSelected.has(a.id));
    const selectedListening = st.catalog.listening.filter(a => st.rlSelected.has(a.id));
    const selectedMem = memList.filter(a => st.memSelected.has(a.id));

    const mandStepIdx = st.steps.findIndex(s => s.id === 'mandatory');
    const rlStepIdx = st.steps.findIndex(s => s.id === 'rl');
    const memStepIdx = st.steps.findIndex(s => s.id === 'mem');

    const totalMandatoryUnits = mandList.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
    const totalMandatoryHours = AssignmentService.roundHours(totalMandatoryUnits / 100);

    const readingUnits = selectedReading.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
    const readingHours = AssignmentService.roundHours(readingUnits / 100);

    const listeningUnits = selectedListening.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
    const listeningHours = AssignmentService.roundHours(listeningUnits / 100);

    const rlTotalUnits = readingUnits + listeningUnits;
    const memTotalUnits = selectedMem.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
    const grandTotalUnits = totalMandatoryUnits + rlTotalUnits + memTotalUnits;
    const grandTotalHours = AssignmentService.roundHours(grandTotalUnits / 100);

    // Proportions for horizontal segmented bar using the 4 cool category colors
    const mandPct = grandTotalUnits > 0 ? Math.round((totalMandatoryUnits / grandTotalUnits) * 1000) / 10 : 0;
    const readingPct = grandTotalUnits > 0 ? Math.round((readingUnits / grandTotalUnits) * 1000) / 10 : 0;
    const listeningPct = grandTotalUnits > 0 ? Math.round((listeningUnits / grandTotalUnits) * 1000) / 10 : 0;
    const memPct = grandTotalUnits > 0 ? Math.max(0, Math.round((100 - mandPct - readingPct - listeningPct) * 10) / 10) : 0;

    // Memorization dots (●○○) + neutral remaining copy (cumulative across cycles!)
    const prevMemCount = st.previousMemorizationIds ? st.previousMemorizationIds.size : 0;
    const cumulativeMemCount = prevMemCount + selectedMem.length;
    const memFilledCount = Math.min(3, cumulativeMemCount);
    const memRemainingCount = Math.max(0, 3 - cumulativeMemCount);
    const memDotsHtml = [0, 1, 2].map(i => (
      i < memFilledCount
        ? '<span class="inline-block w-2.5 h-2.5 rounded-full bg-[#a78bfa] shadow-[0_0_6px_rgba(167,139,250,0.55)]" aria-hidden="true"></span>'
        : '<span class="inline-block w-2.5 h-2.5 rounded-full border border-slate-300/70 bg-transparent" aria-hidden="true"></span>'
    )).join('');

    const memRemainingText = memRemainingCount === 0
      ? 'اكتملت 3 متون لمرحلة التأهيل ✓'
      : (memRemainingCount === 1
          ? 'بقي لك متن واحد على مرحلة التأهيل'
          : (memRemainingCount === 2
              ? 'بقي لك متنان على مرحلة التأهيل'
              : `بقي لك ${this._toLatinDigits(memRemainingCount)} متون على مرحلة التأهيل`));

    // Status badge in summary card
    let statusBadgeHtml = '';
    if (readyToConfirm) {
      statusBadgeHtml = `
        <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[11px] font-extrabold whitespace-nowrap shrink-0">
          <span>جاهز للتأكيد</span>
          <span aria-hidden="true">✓</span>
        </span>
      `;
    } else {
      const missingLabel = !mandDone ? 'يلزم إكمال المسار الإلزامي' : 'يلزم إكمال المقروء والمسموع';
      statusBadgeHtml = `
        <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-300/60 text-amber-200 text-[11px] font-extrabold whitespace-nowrap shrink-0">
          <span>${missingLabel}</span>
        </span>
      `;
    }

    // Row renderer: borderless rows separated by thin dividers, preview link + hours badge + optional direct remove button
    const renderReviewItemRow = (asg, removableType = null) => `
      <div class="${AssignmentService.getTypeThemeClass(asg)} flex items-center justify-between gap-2.5 py-2.5 min-w-0">
        <span class="text-xs sm:text-[13px] font-bold text-slate-900 leading-5 break-words min-w-0">${Utils.escapeHtml(asg.title)}</span>
        <div class="flex items-center gap-1.5 shrink-0">
          ${this._renderPreviewButtonHtml(asg)}
          <span class="inline-flex items-center justify-center min-w-[64px] text-[11px] leading-4 font-extrabold cat-hours-badge px-2 py-1 rounded-md tabular-nums shrink-0 whitespace-nowrap">
            ${AssignmentService.formatHoursLabel(asg.hours)}
          </span>
          ${removableType ? `
            <button
              type="button"
              ${removableType === 'rl' ? `data-review-remove-rl-id="${Utils.escapeHtml(asg.id)}"` : `data-review-remove-mem-id="${Utils.escapeHtml(asg.id)}"`}
              aria-label="حذف ${Utils.escapeHtml(asg.title)}"
              title="حذف من الدورة الحالية"
              class="${removableType === 'rl' ? 'inline-review-remove-rl-btn' : 'inline-review-remove-mem-btn'} min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-800 text-[11px] font-extrabold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >حذف</button>
          ` : ''}
        </div>
      </div>
    `;

    // Helper for > 5 items collapse toggle button
    const renderShowMoreToggle = (sectionKey, totalCount, isExpanded) => {
      if (totalCount <= 5) return '';
      return `
        <button
          type="button"
          data-review-expand="${sectionKey}"
          aria-expanded="${isExpanded ? 'true' : 'false'}"
          class="inline-review-expand-btn w-full min-h-[44px] mt-1 pt-2 border-t border-stone-100 inline-flex items-center justify-center gap-1.5 text-xs font-extrabold text-[#1e3a8a] hover:text-blue-800 transition-colors cursor-pointer"
        >
          <span>${isExpanded ? 'عرض أقل' : `عرض الكل (${totalCount})`}</span>
          <svg class="w-3.5 h-3.5 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M19 9l-7 7-7-7"/>
          </svg>
        </button>
      `;
    };

    const mandExpanded = st.reviewExpandedSections?.has('mandatory');
    const visibleMandList = (!mandExpanded && mandList.length > 5) ? mandList.slice(0, 5) : mandList;

    const totalRLCount = selectedReading.length + selectedListening.length;
    const rlExpanded = st.reviewExpandedSections?.has('rl');
    let visibleReading = selectedReading;
    let visibleListening = selectedListening;
    if (!rlExpanded && totalRLCount > 5) {
      visibleReading = selectedReading.slice(0, 5);
      const slotsLeft = Math.max(0, 5 - visibleReading.length);
      visibleListening = selectedListening.slice(0, slotsLeft);
    }

    const memExpanded = st.reviewExpandedSections?.has('mem');
    const visibleMemList = (!memExpanded && selectedMem.length > 5) ? selectedMem.slice(0, 5) : selectedMem;

    const mandNumber = 1;
    const rlNumber = mandList.length > 0 ? 2 : 1;
    const memNumber = mandList.length > 0 ? 3 : 2;

    const animClass = st._animateReviewEntrance ? 'review-card-enter' : '';
    const animDelay = (idx) => (st._animateReviewEntrance ? `style="animation-delay:${idx * 55}ms"` : '');

    // Reusable 44px text «تعديل ✎» / «إضافة / تعديل ✎» button in brand navy
    const renderEditBtn = (stepIdx, ariaLabel, labelText = 'تعديل') => `
      <button
        type="button"
        data-review-edit-step="${stepIdx}"
        aria-label="${Utils.escapeHtml(ariaLabel)}"
        class="inline-review-edit-btn inline-flex items-center justify-center gap-1 min-h-[44px] px-2.5 -ml-1 rounded-xl text-xs font-extrabold text-[#1e3a8a] hover:bg-[#1e3a8a]/8 active:bg-[#1e3a8a]/12 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <span>${Utils.escapeHtml(labelText)}</span>
        <span aria-hidden="true" class="text-[13px] leading-none">✎</span>
      </button>
    `;

    const hasEditedFromOriginal = st.isEditCurrentCycle && (() => {
      const origRL = new Set(st.originalRLIds || []);
      const origMem = new Set(st.originalMemIds || []);
      if (origRL.size !== st.rlSelected.size || origMem.size !== st.memSelected.size) return true;
      for (const id of st.rlSelected) if (!origRL.has(id)) return true;
      for (const id of st.memSelected) if (!origMem.has(id)) return true;
      return false;
    })();

    return `
      <section class="bg-[#f1f5f9] p-3.5 sm:p-5 space-y-4">
        ${st.isEditCurrentCycle ? `
          <div class="rounded-2xl border border-sky-300/90 bg-sky-50/90 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div class="flex items-start gap-2.5 min-w-0">
              <span class="w-8 h-8 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0 mt-0.5" aria-hidden="true">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                </svg>
              </span>
              <div class="min-w-0 space-y-0.5">
                <div class="text-xs sm:text-sm font-black text-sky-950">تعديل تسجيل الدورة الحالية (الدورة ${this._toLatinDigits(st.cycleNumber)})</div>
                <p class="text-[11px] sm:text-xs font-medium text-sky-900/90 leading-relaxed">
                  اختياراتك الحالية معروضة أدناه؛ يمكنك <strong>حذف</strong> أي تكليف مباشرة أو الضغط على <strong>«إضافة / تعديل ✎»</strong> لتبديل وإضافة تكاليف جديدة، ثم تأكيد حفظ التعديلات.
                </p>
                ${st.reopenExpiresAtMs && st.reopenExpiresAtMs > Date.now() ? `
                  <div class="mt-1 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/85 border border-sky-200/90 text-[11px] font-bold text-sky-950">
                    <span aria-hidden="true">⏱</span>
                    <span>يُغلق التعديل تلقائياً خلال ${Utils.escapeHtml(Utils.formatDurationArabic(st.reopenExpiresAtMs - Date.now()))} (${Utils.escapeHtml(Utils.formatDateTimeArabic(st.reopenExpiresAt))}) — إن لم تعدّل تبقى اختياراتك السابقة كما هي</span>
                  </div>
                ` : ''}
              </div>
            </div>
            ${hasEditedFromOriginal ? `
              <button
                type="button"
                id="inline-edit-restore-original-btn"
                class="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-sky-100 border border-sky-300 text-sky-950 text-xs font-extrabold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >استعادة اختياراتي السابقة</button>
            ` : ''}
          </div>
        ` : ''}

        <!-- 1. Navy & Gold Hero-Style Summary Card («ملخص تسجيلك») -->
        <div class="${animClass} bg-gradient-to-l from-slate-950 via-blue-950 to-blue-900 text-white p-4 sm:p-5 rounded-2xl border border-amber-400/45 shadow-lg shadow-blue-950/15 relative overflow-hidden" ${animDelay(0)}>
          <div class="absolute inset-0 bg-[radial-gradient(#f59e0b_1px,transparent_1px)] opacity-[0.07] [background-size:20px_20px] pointer-events-none"></div>
          <div class="absolute top-0 right-0 -mr-14 -mt-14 w-44 h-44 bg-amber-500/10 rounded-full blur-3xl pointer-events-none"></div>

          <div class="relative z-10 space-y-3">
            <!-- Top Row: Label + Animated Grand Total + Ready Badge -->
            <div class="flex items-start justify-between gap-2">
              <div class="space-y-0.5 min-w-0">
                <div class="text-[11px] font-extrabold text-amber-300 tracking-wide">ملخص تسجيلك</div>
                <div class="text-[28px] sm:text-3xl font-black text-white tabular-nums leading-none flex items-baseline gap-1.5">
                  <span id="review-grand-total-num" data-target-hours="${grandTotalHours}">${AssignmentService.formatHoursNumber(grandTotalHours)}</span>
                  <span class="text-sm sm:text-base font-extrabold text-blue-100/90">${Number.isInteger(grandTotalHours) && grandTotalHours >= 3 && grandTotalHours <= 10 ? 'ساعات' : 'ساعة'}</span>
                </div>
              </div>
              ${statusBadgeHtml}
            </div>

            <!-- Segmented Horizontal Hours Proportion Bar (4 Cool Category Colors) -->
            <div class="h-2 w-full rounded-full bg-white/85 p-[1.5px] flex items-center gap-[2px] overflow-hidden shadow-inner" role="img" aria-label="توزيع الساعات بين الأقسام">
              ${totalMandatoryUnits > 0 ? `<div class="cat-theme-mandatory cat-dot h-full rounded-full transition-all duration-300" style="width:${mandPct}%" title="المسار الإلزامي: ${AssignmentService.formatHoursLabel(totalMandatoryHours)}"></div>` : ''}
              ${readingUnits > 0 ? `<div class="cat-theme-read cat-dot h-full rounded-full transition-all duration-300" style="width:${readingPct}%" title="مقروء: ${AssignmentService.formatHoursLabel(readingHours)}"></div>` : ''}
              ${listeningUnits > 0 ? `<div class="cat-theme-listen cat-dot h-full rounded-full transition-all duration-300" style="width:${listeningPct}%" title="مسموع: ${AssignmentService.formatHoursLabel(listeningHours)}"></div>` : ''}
              ${memTotalUnits > 0 ? `<div class="cat-theme-memorize cat-dot h-full rounded-full transition-all duration-300" style="width:${memPct}%" title="محفوظ: ${AssignmentService.formatHoursLabel(memSelectedHours)}"></div>` : ''}
            </div>

            <!-- 3 Compact Clickable Boxes: Big Number on Top, Single-Line Name Underneath -> Scroll to Section -->
            <div class="grid grid-cols-3 gap-2">
              <!-- Box 1: Mandatory -->
              <button
                type="button"
                data-scroll-review-target="review-sec-mandatory"
                class="inline-review-scroll-box relative rounded-xl bg-white/10 hover:bg-white/15 active:scale-[0.98] border border-white/15 px-2 py-2 text-center flex flex-col items-center justify-center gap-1 transition-all cursor-pointer min-h-[60px]"
              >
                ${mandDone ? '<span class="absolute top-1.5 left-1.5 text-[11px] font-black text-emerald-400 leading-none" aria-label="مكتمل">✓</span>' : ''}
                <div class="text-lg sm:text-xl font-black text-white tabular-nums leading-none">
                  ${AssignmentService.formatHoursNumber(totalMandatoryHours)}
                </div>
                <div class="inline-flex items-center justify-center gap-1 max-w-full">
                  <span class="cat-theme-mandatory cat-dot w-2 h-2 rounded-full ring-1 ring-white/80 shrink-0" aria-hidden="true"></span>
                  <span class="text-[11px] font-bold text-blue-100/95 leading-none whitespace-nowrap truncate">المسار الإلزامي</span>
                </div>
              </button>

              <!-- Box 2: Reading & Listening -->
              <button
                type="button"
                data-scroll-review-target="review-sec-rl"
                class="inline-review-scroll-box relative rounded-xl bg-white/10 hover:bg-white/15 active:scale-[0.98] border ${rlDone ? 'border-white/15' : 'border-amber-400/65'} px-2 py-2 text-center flex flex-col items-center justify-center gap-1 transition-all cursor-pointer min-h-[60px]"
              >
                ${rlDone
                  ? '<span class="absolute top-1.5 left-1.5 text-[11px] font-black text-emerald-400 leading-none" aria-label="مكتمل">✓</span>'
                  : '<span class="absolute top-1.5 left-1.5 text-[10px] font-black text-amber-300 leading-none" aria-label="ناقص">!</span>'
                }
                <div class="text-lg sm:text-xl font-black text-white tabular-nums leading-none">
                  ${AssignmentService.formatHoursNumber(rlSelectedHours)}
                </div>
                <div class="inline-flex items-center justify-center gap-1 max-w-full">
                  <span class="inline-flex items-center -space-x-0.5 shrink-0" aria-hidden="true">
                    <span class="cat-theme-read cat-dot w-2 h-2 rounded-full ring-1 ring-white/75"></span>
                    <span class="cat-theme-listen cat-dot w-2 h-2 rounded-full ring-1 ring-white/75"></span>
                  </span>
                  <span class="text-[11px] font-bold text-blue-100/95 leading-none whitespace-nowrap truncate">مقروء ومسموع</span>
                </div>
              </button>

              <!-- Box 3: Memorization -->
              <button
                type="button"
                data-scroll-review-target="review-sec-mem"
                class="inline-review-scroll-box relative rounded-xl bg-white/10 hover:bg-white/15 active:scale-[0.98] border border-white/15 px-2 py-2 text-center flex flex-col items-center justify-center gap-1 transition-all cursor-pointer min-h-[60px]"
              >
                ${selectedMem.length > 0 ? '<span class="absolute top-1.5 left-1.5 text-[11px] font-black text-emerald-400 leading-none" aria-label="مختار">✓</span>' : ''}
                <div class="text-lg sm:text-xl font-black text-white tabular-nums leading-none">
                  ${AssignmentService.formatHoursNumber(memSelectedHours)}
                </div>
                <div class="inline-flex items-center justify-center gap-1 max-w-full">
                  <span class="cat-theme-memorize cat-dot w-2 h-2 rounded-full ring-1 ring-white/80 shrink-0" aria-hidden="true"></span>
                  <span class="text-[11px] font-bold text-blue-100/95 leading-none whitespace-nowrap truncate">محفوظ</span>
                </div>
              </button>
            </div>

            <!-- Memorization Progress Row: ●○○ Dots + Neutral Remaining Text -->
            <div class="pt-2 border-t border-white/10 flex items-center justify-between gap-2 flex-wrap">
              <div class="inline-flex items-center gap-2">
                <span class="text-[11px] font-bold text-blue-100/90 tabular-nums">المتون: <bdi dir="rtl">${this._toLatinDigits(memFilledCount)} من 3</bdi></span>
                <span class="inline-flex items-center gap-1" aria-hidden="true">${memDotsHtml}</span>
              </div>
              <span class="text-[11px] font-medium text-slate-300/90 tabular-nums">${memRemainingText}</span>
            </div>
          </div>
        </div>

        <!-- 2. Section Card 1: Mandatory (4px Navy Sidebar + Category Icon Circle) -->
        ${mandList.length > 0 ? `
          <article id="review-sec-mandatory" class="${animClass} cat-theme-mandatory cat-accent-rail scroll-mt-20 rounded-2xl border border-stone-200/90 bg-white p-4 sm:p-5 shadow-[0_2px_8px_rgba(15,23,42,0.04)] space-y-2.5" ${animDelay(1)}>
            <div class="grid grid-cols-[32px_1fr_auto] items-center gap-2.5">
              <span class="w-8 h-8 rounded-full cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
                ${AssignmentService.getTypeIconSvg('إجباري', 'w-4 h-4')}
              </span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <h5 class="text-sm font-black text-slate-900">${mandNumber}. المسار الإلزامي</h5>
                  <span class="text-xs font-black text-emerald-700" aria-label="مكتمل">✓</span>
                </div>
                <div class="text-[11px] font-semibold text-stone-500 tabular-nums">
                  تكاليف المسار الإلزامي مسجّلة تلقائياً · ${AssignmentService.formatHoursLabel(totalMandatoryHours)}
                </div>
              </div>
              ${renderEditBtn(mandStepIdx, 'تعديل المسار الإلزامي')}
            </div>

            <div class="border-t border-stone-100 divide-y divide-stone-100 md:divide-y-0 md:grid md:grid-cols-2 md:gap-x-6">
              ${visibleMandList.map(asg => `<div class="md:border-b md:border-stone-100">${renderReviewItemRow(asg)}</div>`).join('')}
            </div>
            ${renderShowMoreToggle('mandatory', mandList.length, mandExpanded)}
          </article>
        ` : ''}

        <!-- 3. Section Card 2: Reading & Listening (4px Sky Sidebar + Grouped مقروء/مسموع with distinct cool hues) -->
        <article id="review-sec-rl" class="${animClass} cat-theme-read cat-accent-rail scroll-mt-20 rounded-2xl border ${rlDone ? 'border-stone-200/90' : 'border-amber-300'} bg-white p-4 sm:p-5 shadow-[0_2px_8px_rgba(15,23,42,0.04)] space-y-3" ${animDelay(2)}>
          <div class="grid grid-cols-[32px_1fr_auto] items-center gap-2.5">
            <span class="w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
              rlDone
                ? 'cat-icon-circle'
                : 'bg-amber-100 text-amber-900 border border-amber-300'
            }" aria-hidden="true">${AssignmentService.getTypeIconSvg('مقروء', 'w-4 h-4')}</span>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <h5 class="text-sm font-black text-slate-900">${rlNumber}. المقروء والمسموع</h5>
                ${rlDone
                  ? '<span class="text-xs font-black text-emerald-700" aria-label="مكتمل">✓</span>'
                  : '<span class="text-xs font-black text-amber-800">يلزم إكمال</span>'
                }
              </div>
              <div class="text-[11px] font-semibold tabular-nums ${rlDone ? 'text-stone-500' : 'text-amber-800'}">
                ${rlDone
                  ? this._formatHoursRatio(rlSelectedHours, rlTargetHours)
                  : `${this._formatHoursRatio(rlSelectedHours, rlTargetHours)} · متبقي ${AssignmentService.formatHoursLabel(rlRemainingHours)}`
                }
              </div>
            </div>
            ${renderEditBtn(rlStepIdx, 'إضافة أو تعديل المقروء والمسموع', st.isEditCurrentCycle ? 'إضافة / تعديل' : 'تعديل')}
          </div>

          ${totalRLCount === 0 ? `
            <div class="px-3.5 py-3 rounded-xl bg-amber-50/70 border border-amber-200 text-xs font-bold text-amber-950">
              لم تختر أي تكليف في المقروء والمسموع بعد — اضغط «${st.isEditCurrentCycle ? 'إضافة / تعديل ✎' : 'تعديل ✎'}» لإكمال النصاب المطلوب (${AssignmentService.formatHoursLabel(rlTargetHours)}).
            </div>
          ` : `
            ${!rlDone && st.isEditCurrentCycle ? `
              <div class="px-3.5 py-2.5 rounded-xl bg-amber-50/85 border border-amber-200 text-xs font-bold text-amber-950 flex items-center justify-between gap-2 flex-wrap">
                <span>متبقي ${AssignmentService.formatHoursLabel(rlRemainingHours)} لإكمال النصاب المطلوب</span>
                <button
                  type="button"
                  data-review-edit-step="${rlStepIdx}"
                  class="inline-review-edit-btn min-h-[34px] px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >+ إضافة تكاليف</button>
              </div>
            ` : ''}
            <div class="border-t border-stone-100 pt-2.5 space-y-3">
              ${visibleReading.length > 0 ? `
                <div class="space-y-1">
                  <div class="flex items-center gap-2 pb-0.5">
                    ${AssignmentService.renderTypeBadge('مقروء')}
                    <span class="cat-theme-read cat-hours-badge inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold tabular-nums">
                      ${AssignmentService.formatHoursLabel(readingHours)}
                    </span>
                  </div>
                  <div class="divide-y divide-stone-100 md:divide-y-0 md:grid md:grid-cols-2 md:gap-x-6">
                    ${visibleReading.map(asg => `<div class="md:border-b md:border-stone-100">${renderReviewItemRow(asg, st.isEditCurrentCycle ? 'rl' : null)}</div>`).join('')}
                  </div>
                </div>
              ` : ''}

              ${visibleListening.length > 0 ? `
                <div class="space-y-1">
                  <div class="flex items-center gap-2 pb-0.5">
                    ${AssignmentService.renderTypeBadge('مسموع')}
                    <span class="cat-theme-listen cat-hours-badge inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-extrabold tabular-nums">
                      ${AssignmentService.formatHoursLabel(listeningHours)}
                    </span>
                  </div>
                  <div class="divide-y divide-stone-100 md:divide-y-0 md:grid md:grid-cols-2 md:gap-x-6">
                    ${visibleListening.map(asg => `<div class="md:border-b md:border-stone-100">${renderReviewItemRow(asg, st.isEditCurrentCycle ? 'rl' : null)}</div>`).join('')}
                  </div>
                </div>
              ` : ''}
            </div>
            ${renderShowMoreToggle('rl', totalRLCount, rlExpanded)}
          `}
        </article>

        <!-- 4. Section Card 3: Memorization (4px Violet Sidebar + Category Icon Circle) -->
        ${memList.length > 0 ? `
          <article id="review-sec-mem" class="${animClass} cat-theme-memorize cat-accent-rail scroll-mt-20 rounded-2xl border border-stone-200/90 bg-white p-4 sm:p-5 shadow-[0_2px_8px_rgba(15,23,42,0.04)] space-y-2.5" ${animDelay(3)}>
            <div class="grid grid-cols-[32px_1fr_auto] items-center gap-2.5">
              <span class="w-8 h-8 rounded-full cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
                ${AssignmentService.getTypeIconSvg('محفوظ', 'w-4 h-4')}
              </span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <h5 class="text-sm font-black text-slate-900 tabular-nums">${this._toLatinDigits(memNumber)}. المحفوظ (المتون)</h5>
                  ${selectedMem.length > 0 ? '<span class="text-xs font-black text-emerald-700" aria-label="مختار">✓</span>' : ''}
                </div>
                <div class="text-[11px] font-semibold text-stone-500 tabular-nums">
                  ${selectedMem.length > 0
                    ? `اخترت <bdi dir="rtl">${this._toLatinDigits(memFilledCount)} من 3</bdi> (لمرحلة التأهيل) · ${this._toLatinDigits(AssignmentService.formatHoursLabel(memSelectedHours))}`
                    : 'اختياري هذا الشهر'
                  }
                </div>
              </div>
              ${renderEditBtn(memStepIdx, 'إضافة أو تعديل المحفوظ', st.isEditCurrentCycle ? 'إضافة / تعديل' : 'تعديل')}
            </div>

            ${selectedMem.length > 0 ? `
              <div class="border-t border-stone-100 divide-y divide-stone-100 md:divide-y-0 md:grid md:grid-cols-2 md:gap-x-6">
                ${visibleMemList.map(asg => `<div class="md:border-b md:border-stone-100">${renderReviewItemRow(asg, st.isEditCurrentCycle ? 'mem' : null)}</div>`).join('')}
              </div>
              ${renderShowMoreToggle('mem', selectedMem.length, memExpanded)}
            ` : `
              <p class="border-t border-stone-100 pt-2.5 text-xs font-medium text-slate-600 tabular-nums">
                ${memRemainingCount > 0
                  ? `المحفوظ: لم تختر هذا الشهر · ${memRemainingText}`
                  : 'المحفوظ: اكتملت 3 متون لمرحلة التأهيل ✓'}
              </p>
            `}
          </article>
        ` : ''}

        <!-- 5. Unified Card: Amber Lock Warning + Pledge Checkbox (checkbox at start/right of line in RTL) -->
        <div class="${animClass} rounded-2xl border ${st.pledgeAccepted && readyToConfirm ? 'border-blue-900/35' : 'border-amber-300/90'} bg-white shadow-[0_2px_8px_rgba(15,23,42,0.04)] overflow-hidden" ${animDelay(4)}>
          <div class="bg-amber-50/90 px-4 py-3 text-xs font-bold text-amber-950 flex items-center gap-2 leading-relaxed border-b border-amber-200/80">
            <svg class="w-4 h-4 text-amber-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.1" d="M12 9v2m0 4h.01M10.29 3.86l-7.5 13A1 1 0 003.65 18.5h16.7a1 1 0 00.86-1.64l-7.5-13a1 1 0 00-1.72 0z"/>
            </svg>
            <span>بعد التأكيد يُغلق التسجيل ولا يمكن تعديله إلا عبر المشرف.</span>
          </div>

          <label
            for="inline-reg-pledge-chk"
            class="flex items-center gap-3 px-4 py-3.5 min-h-[54px] transition-colors ${
              !readyToConfirm
                ? 'bg-stone-50 text-stone-400 cursor-not-allowed'
                : (st.pledgeAccepted
                    ? 'bg-blue-50/45 text-slate-900 cursor-pointer'
                    : 'bg-white hover:bg-stone-50/70 text-slate-900 cursor-pointer')
            }"
          >
            <input
              type="checkbox"
              id="inline-reg-pledge-chk"
              class="sr-only"
              ${st.pledgeAccepted && readyToConfirm ? 'checked' : ''}
              ${!readyToConfirm ? 'disabled' : ''}
            />
            <span
              aria-hidden="true"
              class="w-[22px] h-[22px] rounded-[7px] flex items-center justify-center shrink-0 transition-all border-2 ${
                !readyToConfirm
                  ? 'border-stone-300 bg-stone-100'
                  : (st.pledgeAccepted
                      ? 'bg-[#1e3a8a] border-[#1e3a8a] text-white'
                      : 'border-stone-400 bg-white')
              }"
            >
              ${st.pledgeAccepted && readyToConfirm ? `
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/>
                </svg>
              ` : ''}
            </span>
            <span class="text-xs sm:text-sm font-bold leading-snug select-none flex-1 min-w-0">
              أقرّ بصحة اختياراتي وأعلم أنه لا يمكن تعديلها إلا عبر المشرف
            </span>
          </label>
        </div>
      </section>
    `;
  },

  /**
   * Build the connected 3-circle stepper indicator (active step full name only underneath)
   */
  _buildStepperHtml(st, { mandTotal, rlSelectedHours, rlTargetHours, rlDone, memSelectedCount }) {
    const steps = st.steps;
    const activeIdx = st.activeStepIndex;

    const getStepMeta = (step) => {
      if (step.id === 'mandatory') {
        return {
          done: true,
          counterHtml: `<bdi dir="ltr">${mandTotal}/${mandTotal}</bdi> ✓`
        };
      }
      if (step.id === 'rl') {
        const s = AssignmentService.formatHoursNumber(rlSelectedHours);
        const t = AssignmentService.formatHoursNumber(rlTargetHours);
        return {
          done: rlDone,
          counterHtml: `<bdi dir="ltr">${s}/${t}</bdi>${rlDone ? ' ✓' : ''}`
        };
      }
      const prevMemCount = st.previousMemorizationIds ? st.previousMemorizationIds.size : 0;
      const totalMem = prevMemCount + memSelectedCount;
      return {
        done: totalMem > 0,
        counterHtml: `<bdi dir="ltr">${totalMem}/3</bdi>${totalMem > 0 ? ' ✓' : ''}`
      };
    };

    const nodesHtml = steps.map((step, idx) => {
      const isActive = !st.inReviewMode && idx === activeIdx;
      const meta = getStepMeta(step);

      const circleCls = isActive
        ? 'bg-blue-950 text-amber-300 ring-4 ring-blue-950/15 shadow-xs'
        : (meta.done
            ? 'bg-emerald-600 text-white'
            : 'bg-white border-2 border-stone-300 text-stone-600 group-hover:border-blue-900');

      const counterCls = meta.done
        ? 'text-emerald-700'
        : (isActive ? 'text-blue-950' : 'text-stone-500');

      const node = `
        <button
          type="button"
          data-step-idx="${idx}"
          aria-current="${isActive ? 'step' : 'false'}"
          aria-label="${Utils.escapeHtml(step.title)}"
          class="inline-step-tab-btn group min-w-[52px] flex flex-col items-center gap-1 cursor-pointer focus-visible:outline-hidden"
        >
          <span class="w-9 h-9 rounded-full text-xs font-black flex items-center justify-center tabular-nums transition-all ${circleCls}">
            ${idx + 1}
          </span>
          <span class="text-[11px] font-extrabold tabular-nums leading-none whitespace-nowrap ${counterCls}">
            ${meta.counterHtml}
          </span>
        </button>
      `;

      const connector = idx < steps.length - 1
        ? `<div class="h-0.5 flex-1 mt-[18px] rounded-full transition-colors ${meta.done ? 'bg-emerald-500' : 'bg-stone-200'}" aria-hidden="true"></div>`
        : '';

      return node + connector;
    }).join('');

    const activeLabel = st.inReviewMode
      ? 'مراجعة اختياراتك قبل التأكيد النهائي'
      : (steps[activeIdx]?.title || '');

    return `
      <div class="space-y-2 pt-0.5">
        <div class="flex items-start justify-between gap-1.5 max-w-md mx-auto">
          ${nodesHtml}
        </div>
        <div class="text-center text-xs sm:text-sm font-black text-blue-950 leading-snug">
          ${Utils.escapeHtml(activeLabel)}
        </div>
      </div>
    `;
  },

  _renderInline(container) {
    const st = this._state;
    if (!st || !container) return;

    const mandList = st.catalog.mandatory;
    const mandTotal = mandList.length;
    const mandDone = this._isMandatorySatisfied(st);

    const rlTargetHours = st.requiredRLHours;
    const rlTargetUnits = st.requiredRLUnits;
    const rlSelectedUnits = this._sumUnits(st.rlSelected, st.catalog.readingListening);
    const rlSelectedHours = AssignmentService.roundHours(rlSelectedUnits / 100);
    const rlRemainingUnits = Math.max(0, rlTargetUnits - rlSelectedUnits);
    const rlRemainingHours = AssignmentService.roundHours(rlRemainingUnits / 100);
    const rlDone = rlSelectedUnits === rlTargetUnits;
    const rlPct = rlTargetUnits > 0 ? Math.min(100, Math.round((rlSelectedUnits / rlTargetUnits) * 100)) : 100;

    const readingSelectedCount = st.catalog.reading.filter(a => st.rlSelected.has(a.id)).length;
    const listeningSelectedCount = st.catalog.listening.filter(a => st.rlSelected.has(a.id)).length;

    const memList = st.catalog.memorization;
    const memSelectedCount = st.memSelected.size;
    const memSelectedUnits = this._sumUnits(st.memSelected, memList);
    const memSelectedHours = AssignmentService.roundHours(memSelectedUnits / 100);

    const mandTotalUnits = mandList.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
    const grandTotalHours = AssignmentService.roundHours((mandTotalUnits + rlSelectedUnits + memSelectedUnits) / 100);

    const readyToConfirm = this._isReadyToConfirm(st);
    if (!readyToConfirm && st.pledgeAccepted) {
      st.pledgeAccepted = false;
    }
    const canSubmitFinal = readyToConfirm && st.pledgeAccepted && !st.submitting;

    const memCountLabel = memSelectedCount === 0
      ? '0 متون'
      : (memSelectedCount === 1 ? 'متن واحد' : (memSelectedCount === 2 ? 'متنان' : `${memSelectedCount} متون`));

    const steps = st.steps;
    const totalSteps = steps.length;
    const activeIdx = Math.min(Math.max(0, st.activeStepIndex || 0), totalSteps - 1);
    st.activeStepIndex = activeIdx;

    const activeStep = steps[activeIdx];
    const hasPrev = activeIdx > 0;
    const hasNext = activeIdx < totalSteps - 1;
    const prevStep = hasPrev ? steps[activeIdx - 1] : null;
    const nextStep = hasNext ? steps[activeIdx + 1] : null;

    // Active body HTML
    let activeBodyHtml = '';
    if (st.inReviewMode) {
      activeBodyHtml = this._buildReviewScreenHtml(st, {
        mandList,
        mandDone,
        rlDone,
        rlSelectedHours,
        rlTargetHours,
        rlRemainingHours,
        memList,
        memSelectedHours,
        readyToConfirm
      });
    } else if (activeStep.id === 'mandatory') {
      activeBodyHtml = this._buildMandatorySectionHtml(st, mandList, activeIdx + 1);
    } else if (activeStep.id === 'rl') {
      activeBodyHtml = this._buildRLSectionHtml(st, {
        rlSelectedUnits,
        rlTargetUnits,
        rlSelectedHours,
        rlTargetHours,
        rlRemainingHours,
        rlDone,
        rlPct,
        readingSelectedCount,
        listeningSelectedCount
      });
    } else {
      activeBodyHtml = this._buildMemSectionHtml(st, memList, memSelectedCount, memCountLabel, memSelectedHours, activeIdx + 1);
    }

    // First incomplete section for single-line clickable warning strip above bottom buttons
    let firstMissing = null;
    if (!mandDone) {
      firstMissing = {
        label: 'المسار الإلزامي',
        stepIndex: steps.findIndex(s => s.id === 'mandatory')
      };
    } else if (!rlDone) {
      firstMissing = {
        label: `المقروء والمسموع (متبقي ${AssignmentService.formatHoursLabel(rlRemainingHours)})`,
        stepIndex: steps.findIndex(s => s.id === 'rl')
      };
    }

    const currentStepSatisfied = activeStep.id === 'mandatory'
      ? mandDone
      : (activeStep.id === 'rl' ? rlDone : true);

    container.innerHTML = `
      <div class="rounded-2xl border border-stone-200 bg-white text-slate-900">
        ${st.previewMode ? `
          <div class="rounded-t-2xl px-4 sm:px-5 py-2.5 bg-amber-100 border-b border-amber-300 text-amber-950 text-xs font-extrabold flex items-center justify-between gap-2.5">
            <span>وضع المعاينة: لا يُحفظ شيء</span>
            <button
              type="button"
              id="inline-reg-close-preview-btn"
              class="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-extrabold text-amber-950 bg-white hover:bg-amber-50 border border-amber-300 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >✕ إغلاق</button>
          </div>
        ` : ''}

        <!-- Top Wizard Header: Back Arrow + Title + Auto-save Status + Connected 3-Circle Stepper -->
        <div class="${st.previewMode ? '' : 'rounded-t-2xl'} px-3.5 sm:px-5 py-3 border-b border-stone-200 bg-stone-50/75 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                id="inline-reg-header-back"
                aria-label="رجوع"
                title="رجوع"
                class="w-10 h-10 -mr-1 rounded-xl flex items-center justify-center text-slate-700 hover:text-blue-950 hover:bg-stone-200/70 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7"/>
                </svg>
              </button>
              <h3 class="text-base sm:text-lg font-black text-slate-900 truncate">${st.isEditCurrentCycle ? 'تعديل تسجيل الدورة الحالية' : 'تسجيل التكاليف'}</h3>
            </div>

            ${!st.previewMode && st.hasSavedDraft ? `
              <span
                id="inline-reg-autosave-status"
                class="text-xs font-bold text-emerald-700 whitespace-nowrap shrink-0"
                aria-live="polite"
              >تم الحفظ ✓</span>
            ` : ''}
          </div>

          ${totalSteps > 1 ? this._buildStepperHtml(st, {
            mandTotal,
            rlSelectedHours,
            rlTargetHours,
            rlDone,
            memSelectedCount
          }) : ''}

          ${st.errorMessage ? `
            <div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold leading-relaxed">
              ${Utils.escapeHtml(st.errorMessage)}
            </div>
          ` : ''}
        </div>

        <!-- Active Step Body OR Pre-Confirmation Review Screen -->
        <div>
          ${activeBodyHtml}
        </div>

        <!-- Sticky Bottom Bar: Optional 1-line warning strip + Single Row (Compact Prev Right | Primary Filled CTA Left) -->
        <div class="sticky bottom-0 z-20 rounded-b-2xl px-3.5 sm:px-5 py-3 border-t border-stone-200 bg-white/95 backdrop-blur-sm shadow-[0_-4px_16px_rgba(15,23,42,0.07)] space-y-2 pb-safe">
          ${!st.inReviewMode && !st.returnToReviewAfterEdit && !hasNext && !readyToConfirm && firstMissing ? `
            <button
              type="button"
              data-jump-step="${firstMissing.stepIndex}"
              class="inline-jump-step-btn w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100/80 border border-amber-300 text-amber-950 text-xs font-extrabold flex items-center justify-between gap-2 transition-colors cursor-pointer text-right"
            >
              <span class="truncate">يلزم: ${Utils.escapeHtml(firstMissing.label)}</span>
              <span class="shrink-0 font-black" aria-hidden="true">←</span>
            </button>
          ` : ''}

          ${st.inReviewMode && st.errorMessage ? `
            <div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold leading-relaxed" role="alert">
              ${Utils.escapeHtml(st.errorMessage)}
            </div>
          ` : ''}

          ${st.inReviewMode ? `
            <div class="grid grid-cols-3 items-center gap-2.5">
              <!-- Secondary Back Button (1/3 width, Right in RTL) -->
              <button
                type="button"
                id="inline-reg-review-back-btn"
                ${st.submitting ? 'disabled' : ''}
                class="col-span-1 inline-flex items-center justify-center gap-1 min-h-[48px] px-2.5 sm:px-3 rounded-xl text-xs sm:text-sm font-bold border border-stone-300 bg-white hover:bg-stone-100 text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M5 12h14m-6-6l6 6-6 6"/>
                </svg>
                <span class="truncate">العودة للجداول</span>
              </button>

              <!-- Primary CTA (2/3 width = double width of back button, Left in RTL; 40% navy until pledged, solid navy when enabled) -->
              <button
                type="button"
                id="inline-reg-final-submit-btn"
                ${canSubmitFinal ? '' : 'disabled'}
                class="col-span-2 min-h-[48px] px-4 rounded-xl text-xs sm:text-sm font-black transition-all whitespace-nowrap tabular-nums ${
                  canSubmitFinal
                    ? 'bg-[#1e3a8a] hover:bg-blue-950 text-white shadow-sm cursor-pointer active:scale-[0.99]'
                    : 'bg-[#1e3a8a]/40 text-white/95 cursor-not-allowed'
                }"
              >${st.previewMode
                ? 'إنهاء المعاينة'
                : (st.submitting
                    ? (st.isEditCurrentCycle ? 'جارٍ حفظ التعديلات...' : 'جارٍ حفظ التسجيل...')
                    : (st.isEditCurrentCycle
                        ? `حفظ التعديلات وتأكيد التسجيل · ${AssignmentService.formatHoursLabel(grandTotalHours)}`
                        : `تأكيد التسجيل · ${AssignmentService.formatHoursLabel(grandTotalHours)}`))
              }</button>
            </div>
          ` : `
            <div class="flex items-center gap-2.5">
              <!-- Compact Previous Arrow Button (Right in RTL) -->
              <button
                type="button"
                id="inline-reg-prev-btn"
                ${hasPrev ? '' : 'disabled'}
                aria-label="${prevStep ? `السابق: ${prevStep.shortTitle}` : 'السابق'}"
                title="${prevStep ? `السابق: ${prevStep.shortTitle}` : 'السابق'}"
                class="inline-flex items-center justify-center gap-1.5 min-w-[48px] sm:min-w-[104px] min-h-[48px] px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-extrabold border transition-colors whitespace-nowrap shrink-0 ${
                  hasPrev
                    ? 'border-stone-300 bg-white hover:bg-stone-100 text-slate-800 cursor-pointer'
                    : 'border-stone-200 bg-stone-100/60 text-stone-400 cursor-not-allowed'
                }"
              >
                <svg class="w-5 h-5 sm:w-4 sm:h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M5 12h14m-6-6l6 6-6 6"/>
                </svg>
                <span class="hidden sm:inline">السابق</span>
              </button>

              <!-- Primary Full-Width CTA (Left in RTL; NO center N/3 counter) -->
              ${st.returnToReviewAfterEdit ? `
                <button
                  type="button"
                  id="inline-reg-return-review-btn"
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl text-sm font-black bg-blue-950 hover:bg-blue-900 text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>العودة إلى المراجعة</span>
                  <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 12H5m6 6l-6-6 6-6"/>
                  </svg>
                </button>
              ` : (hasNext ? `
                <button
                  type="button"
                  id="inline-reg-next-btn"
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl text-sm font-black transition-colors cursor-pointer whitespace-nowrap ${
                    currentStepSatisfied
                      ? 'bg-blue-900 hover:bg-blue-950 text-white'
                      : 'bg-slate-800 hover:bg-slate-900 text-white'
                  }"
                >
                  <span>التالي: ${Utils.escapeHtml(nextStep.shortTitle)}</span>
                  <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 12H5m6 6l-6-6 6-6"/>
                  </svg>
                </button>
              ` : `
                <button
                  type="button"
                  id="inline-reg-confirm-btn"
                  aria-disabled="${readyToConfirm ? 'false' : 'true'}"
                  class="flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl text-sm font-black transition-colors cursor-pointer whitespace-nowrap ${
                    readyToConfirm
                      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                      : 'bg-stone-200 hover:bg-stone-300/80 text-stone-700'
                  }"
                >
                  <span>مراجعة وتأكيد التسجيل</span>
                  <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 12H5m6 6l-6-6 6-6"/>
                  </svg>
                </button>
              `)}
            </div>
          `}
        </div>
      </div>
    `;

    this._bindInlineEvents(container);

    // Smoothly animate progress bar from previous width to new width (respecting prefers-reduced-motion)
    const progressFill = container.querySelector('#inline-rl-progress-fill');
    if (progressFill) {
      const targetPct = Number(progressFill.dataset.targetPct);
      const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (!Number.isNaN(targetPct)) {
        if (!prefersReducedMotion && typeof st._prevRLPct === 'number' && st._prevRLPct !== targetPct) {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              progressFill.style.width = `${targetPct}%`;
            });
          });
        } else {
          progressFill.style.width = `${targetPct}%`;
        }
        st._prevRLPct = targetPct;
      }
    }
    st._justCheckedRLId = null;
    st._justCheckedMemId = null;
  },

  /**
   * Render a clean mobile card-row for a Reading/Listening item:
   * - 44x44px checkbox tap button housing 22px custom filled category checkbox
   * - Weight 600, 15px, line-height 1.6 title wrapping cleanly
   * - Fixed-position backgroundless magnifying glass preview icon (for items with sourceUrl)
   * - Hours badge hidden when matching folder uniform/dominant hours; shown only for differing items
   * - Clearly disabled overflow items with concise remaining-hours reason
   */
  _renderRLCardRow(asg, st, rlSelectedUnits, rlTargetUnits, rlTargetHours, rlRemainingHours, { folderDefaultUnits = null } = {}) {
    const isPrevDone = Boolean(st.previousAssignmentIds?.has(asg.id));
    const isSelected = !isPrevDone && st.rlSelected.has(asg.id);
    const itemUnits = AssignmentService.toHourUnits(asg.hours);
    const wouldExceed = !isPrevDone && !isSelected && (rlSelectedUnits + itemUnits > rlTargetUnits);
    const isLocked = isPrevDone || wouldExceed;
    const isExpanded = st.expandedTitleIds.has(asg.id);
    const justChecked = isSelected && st._justCheckedRLId === asg.id;
    const hoursShort = `${AssignmentService.formatHoursNumber(asg.hours)} س`;
    const hoursFullLabel = AssignmentService.formatHoursLabel(asg.hours);
    const showHoursBadge = folderDefaultUnits === null || itemUnits !== folderDefaultUnits;
    const previewBtnHtml = this._renderPreviewButtonHtml(asg);
    const extraHtml = !isLocked
      ? `${this._renderCollapsibleDescriptionHtml(asg, st)}${this._renderSourceActionHtml(asg, { skipIfInlinePreview: true })}`
      : '';
    const hasExtra = Boolean(extraHtml.trim());

    const overflowReasonText = rlRemainingHours <= 0
      ? (st.isEditCurrentCycle
          ? 'اكتمل النصاب — احذف تكليفاً من «اختياراتي» لإضافة غيره'
          : `اكتمل النصاب (${AssignmentService.formatHoursLabel(rlTargetHours)})`)
      : `يتجاوز المتبقي (متبقي ${AssignmentService.formatHoursLabel(rlRemainingHours)})`;

    const themeClass = AssignmentService.getTypeThemeClass(asg);

    return `
      <div
        class="inline-rl-row ${themeClass} rounded-[12px] min-h-[50px] px-[12px] py-[11px] border flex items-start gap-[10px] transition-all duration-150 ${
          isPrevDone
            ? 'bg-emerald-50/45 border-emerald-200/80 opacity-85 cursor-default'
            : (isSelected
                ? 'cat-box-selected cursor-pointer'
                : (wouldExceed
                  ? 'bg-slate-50/95 border-slate-200/90 cursor-not-allowed'
                  : 'bg-white border-[#e6e9f2] hover:border-[var(--cat-color)]/45 cursor-pointer'))
        }"
        data-row-id="${asg.id}"
        data-disabled="${isLocked ? 'true' : 'false'}"
        data-prev-done="${isPrevDone ? 'true' : 'false'}"
        aria-expanded="${isExpanded ? 'true' : 'false'}"
        ${isPrevDone ? 'title="سبق إنجازه في دورة سابقة"' : (wouldExceed ? `title="${Utils.escapeHtml(overflowReasonText)}"` : '')}
      >
        <!-- 44x44px Tap Area housing 22px Custom Checkbox -->
        <button
          type="button"
          role="checkbox"
          aria-checked="${isSelected || isPrevDone ? 'true' : 'false'}"
          aria-disabled="${isLocked ? 'true' : 'false'}"
          aria-label="${Utils.escapeHtml(asg.title)}"
          data-id="${asg.id}"
          ${isLocked ? 'disabled' : ''}
          class="inline-rl-chk-btn flex-none w-[44px] h-[44px] -mt-[10px] -mb-[10px] -mr-[10px] -ml-[4px] flex items-center justify-center ${
            isLocked ? 'cursor-not-allowed' : 'cursor-pointer'
          }"
        >
          <span
            aria-hidden="true"
            class="w-[22px] h-[22px] rounded-[7px] border-[1.5px] flex items-center justify-center transition-colors duration-150 ${
              isPrevDone
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : (isSelected
                    ? 'cat-check-selected'
                    : (wouldExceed ? 'bg-slate-100 border-slate-300/80' : 'bg-white border-slate-300'))
            }"
          >
            ${isSelected || isPrevDone ? `
              <svg class="w-3.5 h-3.5 ${justChecked ? 'rl-check-pop' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/>
              </svg>
            ` : ''}
          </span>
        </button>

        <!-- Cleanly Wrapped 15px/600/1.6 Title + Completed / Overflow Reason / Extra Details -->
        <div class="flex-1 min-w-0">
          <div class="inline-row-title text-[15px] leading-[1.6] font-semibold whitespace-normal break-words ${
            wouldExceed ? 'text-slate-400' : (isPrevDone ? 'text-slate-600' : 'text-slate-900')
          }">${this._renderTitleWithAuthorHtml(asg.title)}</div>

          ${isPrevDone
            ? '<div class="text-[11px] font-bold text-emerald-700 leading-tight mt-0.5">سبق إنجازه ✓</div>'
            : (wouldExceed ? `<div class="text-[11px] font-semibold text-slate-500 leading-tight mt-0.5">${Utils.escapeHtml(overflowReasonText)}</div>` : '')}
          ${hasExtra ? `<div class="inline-row-extra ${isExpanded ? '' : 'hidden'}">${extraHtml}</div>` : ''}
        </div>

        <!-- Fixed Trailing Slot: Optional Different-Hours Badge + Backgroundless Magnifying Glass Icon -->
        ${(previewBtnHtml || showHoursBadge) ? `
          <div class="flex items-center gap-1 flex-none self-start -mt-[4px]">
            ${showHoursBadge ? `
              <span
                aria-label="${Utils.escapeHtml(hoursFullLabel)}"
                class="flex-none px-2 py-0.5 rounded-md text-[11px] leading-4 font-extrabold tabular-nums whitespace-nowrap ${
                  wouldExceed ? 'bg-slate-100 text-slate-400' : 'cat-hours-badge'
                }"
              ><bdi dir="rtl">${hoursShort}</bdi></span>
            ` : ''}
            ${previewBtnHtml}
          </div>
        ` : ''}
      </div>
    `;
  },

  /**
   * Build the Reading/Listening list:
   * - Categorized reading: modern white accordion folder cards (16px radius, 10px gap on light gray)
   *   with 40px navy-tinted icon tile, bold title + small gray count, gold selection badge (hidden at 0),
   *   28px rotating chevron circle, and 250ms smooth height slide containing #f8fafc book cards (6px gap)
   */
  _buildRLListHtml(st, rlSelectedUnits, rlTargetUnits, rlTargetHours, rlRemainingHours) {
    const rawList = st.rlTab === 'مسموع' ? st.catalog.listening : st.catalog.reading;
    const normQuery = this._normalizeSearchText(st.rlSearchQuery);
    const isSearching = Boolean(normQuery);

    if (rawList.length === 0) {
      return `
        <div class="px-4 py-8 text-center text-xs font-semibold text-slate-500">
          لا توجد تكاليف في قسم «${Utils.escapeHtml(st.rlTab)}» حالياً. جرّب التبويب الآخر.
        </div>
      `;
    }

    const matchesQuery = (asg, folderLabel = '') => {
      if (!isSearching) return true;
      const hay = this._normalizeSearchText(`${asg.title || ''} ${asg.description || ''} ${folderLabel || ''}`);
      return hay.includes(normQuery);
    };

    // Helper to keep previously completed items sorted cleanly to the bottom so new choices appear first
    const sortFreshFirst = (arr) => [...arr].sort((a, b) => {
      const aDone = st.previousAssignmentIds?.has(a.id) ? 1 : 0;
      const bDone = st.previousAssignmentIds?.has(b.id) ? 1 : 0;
      return aDone - bDone;
    });

    const isReadingTab = st.rlTab === 'مقروء';
    const tabThemeClass = AssignmentService.getTypeThemeClass(st.rlTab);

    // Check if items in the active tab (مقروء or مسموع) are categorized into folders
    const folderMap = new Map();
    const uncategorized = [];
    for (const asg of rawList) {
      const cat = AssignmentService.getAssignmentCategory(asg);
      if (cat) {
        if (!folderMap.has(cat)) folderMap.set(cat, []);
        folderMap.get(cat).push(asg);
      } else {
        uncategorized.push(asg);
      }
    }

    if (folderMap.size === 0) {
      const filteredList = sortFreshFirst(rawList.filter(asg => matchesQuery(asg)));
      if (filteredList.length === 0) {
        return `
          <div class="px-4 py-8 text-center space-y-2.5">
            <div class="text-xs font-semibold text-slate-500">${isReadingTab ? 'لا توجد كتب تطابق' : 'لا توجد مواد مسموعة تطابق'} «${Utils.escapeHtml(st.rlSearchQuery)}».</div>
            <button type="button" class="inline-rl-clear-search-btn min-h-[44px] px-4 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-slate-700 cursor-pointer">مسح البحث</button>
          </div>
        `;
      }

      return `
        <div class="p-3 sm:p-4 bg-[#f8fafc] space-y-[6px]">
          ${filteredList.map(asg => this._renderRLCardRow(asg, st, rlSelectedUnits, rlTargetUnits, rlTargetHours, rlRemainingHours)).join('')}
        </div>
      `;
    }

    // Categorized Reading/Listening: modern single-open accordion folder cards
    const uncatLabel = isReadingTab ? 'كتب عامة / أخرى' : 'مواد مسموعة عامة / أخرى';
    const sortedFolders = AssignmentService.sortFolderEntries(st.rlTab, Array.from(folderMap.entries()));
    const folders = sortedFolders.map(([name, items]) => ({
      key: `${st.rlTab}::${name}`,
      label: name,
      allItems: items,
      visibleItems: sortFreshFirst(isSearching ? items.filter(a => matchesQuery(a, name)) : items)
    }));
    if (uncategorized.length > 0) {
      folders.push({
        key: `${st.rlTab}::__uncategorized__`,
        label: uncatLabel,
        allItems: uncategorized,
        visibleItems: sortFreshFirst(isSearching ? uncategorized.filter(a => matchesQuery(a, uncatLabel)) : uncategorized)
      });
    }

    const visibleFolders = isSearching ? folders.filter(f => f.visibleItems.length > 0) : folders;
    if (visibleFolders.length === 0) {
      return `
        <div class="px-4 py-8 text-center space-y-2.5">
          <div class="text-xs font-semibold text-slate-500">${isReadingTab ? 'لا توجد كتب أو مجلدات تطابق' : 'لا توجد مواد مسموعة أو مجلدات تطابق'} «${Utils.escapeHtml(st.rlSearchQuery)}».</div>
          <button type="button" class="inline-rl-clear-search-btn min-h-[44px] px-4 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-slate-700 cursor-pointer">مسح البحث</button>
        </div>
      `;
    }

    const formatItemsCount = (n) => {
      if (isReadingTab) {
        return n === 1 ? 'كتاب واحد' : (n === 2 ? 'كتابان' : (n >= 3 && n <= 10 ? `${n} كتب` : `${n} كتاباً`));
      }
      return n === 1 ? 'مادة واحدة' : (n === 2 ? 'مادتان' : (n >= 3 && n <= 10 ? `${n} مواد` : `${n} مادة`));
    };

    const foldersHtml = visibleFolders.map(folder => {
      const isOpen = isSearching || st.openFolderKey === folder.key;
      const selItems = folder.allItems.filter(a => st.rlSelected.has(a.id));
      const selCount = selItems.length;
      const selUnits = selItems.reduce((sum, a) => sum + AssignmentService.toHourUnits(a.hours), 0);
      const selHours = AssignmentService.roundHours(selUnits / 100);
      const prevDoneCount = folder.allItems.filter(a => st.previousAssignmentIds?.has(a.id)).length;

      // Determine uniform or dominant hours per item in this folder
      const unitsFreq = new Map();
      for (const item of folder.allItems) {
        const u = AssignmentService.toHourUnits(item.hours);
        unitsFreq.set(u, (unitsFreq.get(u) || 0) + 1);
      }
      let folderDefaultUnits = null;
      let folderHoursNote = '';
      const unitSingular = isReadingTab ? 'كتاب' : 'مادة';
      if (unitsFreq.size === 1 && folder.allItems.length > 0) {
        const [onlyUnits] = unitsFreq.keys();
        const commonHours = AssignmentService.roundHours(onlyUnits / 100);
        folderDefaultUnits = onlyUnits;
        folderHoursNote = ` = ${AssignmentService.formatHoursLabel(commonHours)} لكل ${unitSingular}`;
      } else if (unitsFreq.size > 1 && folder.allItems.length >= 3) {
        let bestUnits = null;
        let bestCount = 0;
        for (const [u, cnt] of unitsFreq.entries()) {
          if (cnt > bestCount) {
            bestUnits = u;
            bestCount = cnt;
          }
        }
        if (bestUnits !== null && bestCount >= Math.ceil(folder.allItems.length * 0.65)) {
          const dominantHours = AssignmentService.roundHours(bestUnits / 100);
          folderDefaultUnits = bestUnits;
          folderHoursNote = ` · الأغلب ${AssignmentService.formatHoursLabel(dominantHours)} لكل ${unitSingular}`;
        }
      }

      return `
        <div class="rl-folder-card ${tabThemeClass} cat-accent-rail ${isOpen ? 'is-open' : ''}" data-folder-card="${Utils.escapeHtml(folder.key)}">
          <button
            type="button"
            class="inline-folder-toggle-row w-full px-3.5 py-3 min-h-[62px] flex items-center justify-between gap-2.5 text-right cursor-pointer select-none transition-colors ${isOpen ? 'cat-header-open' : ''}"
            data-folder-key="${Utils.escapeHtml(folder.key)}"
            aria-expanded="${isOpen ? 'true' : 'false'}"
          >
            <div class="flex items-center gap-3 min-w-0 flex-1">
              <!-- 40px Folder Icon Box (category-bg + category-color icon) -->
              <span class="w-10 h-10 rounded-[12px] cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.9" d="M3 7a2 2 0 012-2h4.2a2 2 0 011.4.58l1.2 1.2a2 2 0 001.4.58H19a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>
                </svg>
              </span>

              <!-- Folder Title (dark) + Item Count & Uniform Hours Note + Selection Pill -->
              <div class="min-w-0 flex-1 space-y-0.5">
                <div class="text-sm sm:text-[15px] font-black text-slate-900 leading-snug break-words">
                  ${Utils.escapeHtml(folder.label)}
                </div>
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-[11px] font-semibold text-slate-500 tabular-nums">
                    ${formatItemsCount(folder.visibleItems.length)}${folderHoursNote}${prevDoneCount > 0 ? ` · أُنجز ${prevDoneCount}` : ''}
                  </span>
                  ${selCount > 0 ? `
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full cat-pill text-[11px] font-extrabold tabular-nums whitespace-nowrap">
                      <bdi dir="rtl">اخترت ${selCount} · ${AssignmentService.formatHoursNumber(selHours)} س</bdi>
                    </span>
                  ` : ''}
                </div>
              </div>
            </div>

            <!-- 28px Chevron Circle (rotates 180° in 200ms) -->
            <span class="rl-folder-chevron-circle ${isOpen ? 'cat-icon-color' : ''}" aria-hidden="true">
              <svg class="rl-folder-chevron-svg w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/>
              </svg>
            </span>
          </button>

          <!-- Smooth 250ms Sliding Content Panel (#f8fafc background, 8px padding, 6px row gap) -->
          <div class="rl-accordion-panel">
            <div class="rl-accordion-panel-inner">
              <div class="bg-[#f8fafc] p-[8px] border-t border-[#e6e9f2] space-y-[6px]">
                ${folder.visibleItems.map(asg => this._renderRLCardRow(asg, st, rlSelectedUnits, rlTargetUnits, rlTargetHours, rlRemainingHours, { folderDefaultUnits })).join('')}
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="p-3 sm:p-4 bg-[#f1f5f9] space-y-[10px]">
        ${foldersHtml}
      </div>
    `;
  },

  /**
   * Bind RL card, smooth in-place accordion folder toggle, haptic feedback, and description toggle events
   */
  _bindRLListEvents(scopeEl, rootContainer) {
    const st = this._state;
    if (!st || !scopeEl || !rootContainer) return;

    scopeEl.querySelectorAll('.inline-source-link').forEach(link => {
      link.addEventListener('click', (e) => e.stopPropagation());
    });

    scopeEl.querySelectorAll('.inline-desc-toggle-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleDescId;
        if (!id) return;
        if (st.expandedDescIds.has(id)) st.expandedDescIds.delete(id);
        else st.expandedDescIds.add(id);
        this._renderInline(rootContainer);
      });
    });

    scopeEl.querySelectorAll('.inline-rl-clear-search-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        st.rlSearchQuery = '';
        this._renderInline(rootContainer);
      });
    });

    // Single-open accordion folder toggle IN-PLACE so 250ms height slide & 200ms chevron rotation animate smoothly
    scopeEl.querySelectorAll('.inline-folder-toggle-row').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.folderKey;
        if (!key) return;
        const nextOpenKey = st.openFolderKey === key ? null : key;
        st.openFolderKey = nextOpenKey;

        scopeEl.querySelectorAll('.rl-folder-card').forEach(card => {
          const isThisOpen = card.dataset.folderCard === nextOpenKey;
          card.classList.toggle('is-open', isThisOpen);
          const toggleBtn = card.querySelector('.inline-folder-toggle-row');
          if (toggleBtn) {
            toggleBtn.setAttribute('aria-expanded', isThisOpen ? 'true' : 'false');
            toggleBtn.classList.toggle('cat-header-open', isThisOpen);
          }
          const chevron = card.querySelector('.rl-folder-chevron-circle');
          if (chevron) {
            chevron.classList.toggle('cat-icon-color', isThisOpen);
          }
        });
      });
    });

    const triggerLightHaptic = () => {
      const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (!prefersReducedMotion && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(10); } catch (_) {}
      }
    };

    const toggleRL = (id, forceVal = null) => {
      if (!id || st.previousAssignmentIds?.has(id)) return;
      const isCurrently = st.rlSelected.has(id);
      const wantChecked = forceVal !== null ? forceVal : !isCurrently;
      const prevUnits = this._sumUnits(st.rlSelected, st.catalog.readingListening);
      st._prevRLPct = st.requiredRLUnits > 0 ? Math.min(100, Math.round((prevUnits / st.requiredRLUnits) * 100)) : 0;

      if (wantChecked) {
        const item = st.catalog.readingListening.find(a => a.id === id);
        if (!item) return;
        const nextUnits = prevUnits + AssignmentService.toHourUnits(item.hours);
        if (nextUnits > st.requiredRLUnits) return;
        st.rlSelected.add(id);
        st._justCheckedRLId = id;
      } else {
        st.rlSelected.delete(id);
        st._justCheckedRLId = null;
      }

      triggerLightHaptic();
      st.pledgeAccepted = false;
      st.errorMessage = '';
      this._saveDraftNow();
      this._renderInline(rootContainer);
    };

    // Clicking checkbox button selects/deselects item
    scopeEl.querySelectorAll('.inline-rl-chk-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        toggleRL(btn.dataset.id);
      });
    });

    // Clicking row body toggles extra details if present; otherwise toggles selection on enabled rows
    scopeEl.querySelectorAll('.inline-rl-row').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.inline-rl-chk-btn') || e.target.closest('a') || e.target.closest('button')) return;
        if (row.querySelector('.inline-row-extra')) {
          this._toggleRowTitleExpand(row, st);
          return;
        }
        if (row.dataset.disabled === 'true') return;
        toggleRL(row.dataset.rowId);
      });
    });
  },

  _bindInlineEvents(container) {
    const st = this._state;
    if (!st || !container) return;

    const goToStep = (nextIdx, { returnToReview = false } = {}) => {
      const clamped = Math.min(Math.max(0, nextIdx), st.steps.length - 1);
      st.inReviewMode = false;
      st.returnToReviewAfterEdit = Boolean(returnToReview);
      st.activeStepIndex = clamped;
      st.errorMessage = '';
      this._saveDraftNow();
      this._renderInline(container);
      this._scrollContainerTopIfNeeded(container);
    };

    const openReview = () => {
      st.inReviewMode = true;
      st.returnToReviewAfterEdit = false;
      st._animateReviewEntrance = true;
      st.errorMessage = '';
      this._renderInline(container);
      this._scrollContainerTopIfNeeded(container);
    };

    // Prevent source links & description toggles in Mandatory / Memorization from triggering card clicks
    container.querySelectorAll('.inline-source-link').forEach(link => {
      if (link.closest('#inline-rl-table-container')) return;
      link.addEventListener('click', (e) => e.stopPropagation());
    });

    container.querySelectorAll('.inline-desc-toggle-btn').forEach(btn => {
      if (btn.closest('#inline-rl-table-container')) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleDescId;
        if (!id) return;
        if (st.expandedDescIds.has(id)) st.expandedDescIds.delete(id);
        else st.expandedDescIds.add(id);
        this._renderInline(container);
      });
    });

    // Header Back Arrow
    container.querySelector('#inline-reg-header-back')?.addEventListener('click', () => {
      if (st.inReviewMode) {
        st.inReviewMode = false;
        st.returnToReviewAfterEdit = false;
        this._renderInline(container);
        this._scrollContainerTopIfNeeded(container);
        return;
      }
      if (st.returnToReviewAfterEdit) {
        openReview();
        return;
      }
      if (st.previewMode) {
        const cb = st.onClosePreview;
        this.closeAll();
        if (typeof cb === 'function') cb();
        return;
      }
      if (st.activeStepIndex > 0) {
        goToStep(st.activeStepIndex - 1);
        return;
      }
      // On Step 0 in student dashboard: restore bottom nav & scroll up to dashboard header
      this._setWizardMobileShell(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // Close preview button (supervisor sandbox only)
    container.querySelector('#inline-reg-close-preview-btn')?.addEventListener('click', () => {
      const cb = st.onClosePreview;
      this.closeAll();
      if (typeof cb === 'function') cb();
    });

    // Bottom navigation buttons & stepper circles
    container.querySelector('#inline-reg-prev-btn')?.addEventListener('click', () => {
      goToStep(st.activeStepIndex - 1, { returnToReview: st.returnToReviewAfterEdit });
    });
    container.querySelector('#inline-reg-next-btn')?.addEventListener('click', () => {
      goToStep(st.activeStepIndex + 1, { returnToReview: false });
    });

    container.querySelector('#inline-reg-return-review-btn')?.addEventListener('click', () => {
      openReview();
    });

    container.querySelectorAll('.inline-step-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.stepIdx);
        if (!Number.isNaN(idx)) {
          goToStep(idx, { returnToReview: st.inReviewMode || st.returnToReviewAfterEdit });
        }
      });
    });

    container.querySelectorAll('.inline-jump-step-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.jumpStep);
        if (!Number.isNaN(idx) && idx >= 0) goToStep(idx, { returnToReview: false });
      });
    });

    // Review screen: pencil «تعديل ✎» / «إضافة / تعديل ✎» buttons -> jump to section & return to Review
    container.querySelectorAll('.inline-review-edit-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.reviewEditStep);
        if (!Number.isNaN(idx) && idx >= 0) {
          // If editing a full RL quota, open «اختياراتي» drawer automatically so removing/swapping is immediate
          if (st.steps[idx]?.id === 'rl' && st.isEditCurrentCycle && this._isRLSatisfied(st)) {
            st.picksDrawerOpen = true;
          }
          goToStep(idx, { returnToReview: true });
        }
      });
    });

    // Review screen (edit current cycle): direct remove buttons for RL & Memorization items
    container.querySelectorAll('.inline-review-remove-rl-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.reviewRemoveRlId;
        if (!id || !st.rlSelected.has(id)) return;
        st.rlSelected.delete(id);
        st.pledgeAccepted = false;
        st.errorMessage = '';
        st._animateReviewEntrance = false;
        this._saveDraftNow();
        this._renderInline(container);
      });
    });

    container.querySelectorAll('.inline-review-remove-mem-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.reviewRemoveMemId;
        if (!id || !st.memSelected.has(id)) return;
        st.memSelected.delete(id);
        if (st.memSelected.size < 3) st.threeMemConfirmed = false;
        st.pledgeAccepted = false;
        st.errorMessage = '';
        st._animateReviewEntrance = false;
        this._saveDraftNow();
        this._renderInline(container);
      });
    });

    // Review screen (edit current cycle): restore original selections from before editing
    container.querySelector('#inline-edit-restore-original-btn')?.addEventListener('click', () => {
      if (!st.isEditCurrentCycle) return;
      st.rlSelected = new Set(st.originalRLIds || []);
      st.memSelected = new Set(st.originalMemIds || []);
      st.threeMemConfirmed = st.memSelected.size >= 3;
      st.pledgeAccepted = false;
      st.errorMessage = '';
      st._animateReviewEntrance = false;
      this._saveDraftNow();
      Utils.showToast('تمت استعادة اختياراتك الأصلية في الدورة الحالية', 'info');
      this._renderInline(container);
    });

    // Review screen: Summary boxes -> smooth scroll to corresponding section card
    container.querySelectorAll('.inline-review-scroll-box').forEach(btn => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.scrollReviewTarget;
        if (!targetId) return;
        const targetEl = container.querySelector(`#${targetId}`);
        if (!targetEl) return;
        const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        targetEl.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
      });
    });

    // Review screen: «عرض الكل (N)» / «عرض أقل» expand toggle for sections with > 5 items
    container.querySelectorAll('.inline-review-expand-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.reviewExpand;
        if (!key) return;
        if (!st.reviewExpandedSections) st.reviewExpandedSections = new Set();
        if (st.reviewExpandedSections.has(key)) st.reviewExpandedSections.delete(key);
        else st.reviewExpandedSections.add(key);
        st._animateReviewEntrance = false;
        this._renderInline(container);
      });
    });

    // Review screen: 600ms count-up animation for grand total hours (respects prefers-reduced-motion)
    if (st.inReviewMode && st._animateReviewEntrance) {
      st._animateReviewEntrance = false;
      const totalNumEl = container.querySelector('#review-grand-total-num');
      const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (totalNumEl && !prefersReducedMotion) {
        const targetVal = Number(totalNumEl.dataset.targetHours) || 0;
        if (targetVal > 0) {
          const durationMs = 600;
          const startTime = performance.now();
          const hasDecimal = !Number.isInteger(targetVal);
          const stepFrame = (now) => {
            if (!totalNumEl.isConnected) return;
            const elapsed = now - startTime;
            const progress = Math.min(1, elapsed / durationMs);
            const eased = 1 - Math.pow(1 - progress, 3);
            const current = targetVal * eased;
            if (progress >= 1) {
              totalNumEl.textContent = AssignmentService.formatHoursNumber(targetVal);
            } else {
              const displayVal = hasDecimal ? Math.round(current * 10) / 10 : Math.round(current);
              totalNumEl.textContent = AssignmentService.formatHoursNumber(displayVal);
              requestAnimationFrame(stepFrame);
            }
          };
          totalNumEl.textContent = '0';
          requestAnimationFrame(stepFrame);
        }
      }
    }

    // Review screen: Secondary «العودة للجداول» button
    container.querySelector('#inline-reg-review-back-btn')?.addEventListener('click', () => {
      st.inReviewMode = false;
      st.returnToReviewAfterEdit = false;
      st.errorMessage = '';
      this._renderInline(container);
      this._scrollContainerTopIfNeeded(container);
    });

    // Review screen: Mandatory pledge checkbox
    container.querySelector('#inline-reg-pledge-chk')?.addEventListener('change', (e) => {
      st.pledgeAccepted = Boolean(e.target.checked);
      st._animateReviewEntrance = false;
      this._renderInline(container);
    });

    // RL: Sticky unified «اختياراتي (N) ▾» toggle + inline remove buttons
    container.querySelector('#inline-rl-my-picks-toggle')?.addEventListener('click', () => {
      st.picksDrawerOpen = !st.picksDrawerOpen;
      this._renderInline(container);
    });

    container.querySelectorAll('.inline-remove-pick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.removeRlId;
        if (!id) return;
        const prevUnits = this._sumUnits(st.rlSelected, st.catalog.readingListening);
        st._prevRLPct = st.requiredRLUnits > 0 ? Math.min(100, Math.round((prevUnits / st.requiredRLUnits) * 100)) : 0;
        st.rlSelected.delete(id);
        st._justCheckedRLId = null;
        const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (!prefersReducedMotion && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try { navigator.vibrate(10); } catch (_) {}
        }
        st.pledgeAccepted = false;
        st.errorMessage = '';
        this._saveDraftNow();
        this._renderInline(container);
      });
    });

    // RL: Live search input (updates only #inline-rl-table-container to keep focus & cursor intact)
    const searchInput = container.querySelector('#inline-rl-search');
    const searchClearBtn = container.querySelector('#inline-rl-search-clear');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        st.rlSearchQuery = searchInput.value;
        if (searchClearBtn) {
          searchClearBtn.classList.toggle('hidden', !st.rlSearchQuery.trim());
        }
        const listWrap = container.querySelector('#inline-rl-table-container');
        if (listWrap) {
          const rlSelectedUnits = this._sumUnits(st.rlSelected, st.catalog.readingListening);
          const rlRemainingUnits = Math.max(0, st.requiredRLUnits - rlSelectedUnits);
          const rlRemainingHours = AssignmentService.roundHours(rlRemainingUnits / 100);
          listWrap.innerHTML = this._buildRLListHtml(
            st,
            rlSelectedUnits,
            st.requiredRLUnits,
            st.requiredRLHours,
            rlRemainingHours
          );
          this._bindRLListEvents(listWrap, container);
        }
      });
    }

    searchClearBtn?.addEventListener('click', () => {
      st.rlSearchQuery = '';
      this._renderInline(container);
      container.querySelector('#inline-rl-search')?.focus();
    });

    // RL tabs (المقروء / المسموع)
    container.querySelectorAll('.inline-rl-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        st.rlTab = btn.dataset.rlTab || 'مقروء';
        this._renderInline(container);
      });
    });

    // Bind RL cards & accordion folders inside list container
    const rlListWrap = container.querySelector('#inline-rl-table-container');
    if (rlListWrap) {
      this._bindRLListEvents(rlListWrap, container);
    }

    // Memorization checkbox toggle + row body tap-to-expand
    const applyMemToggle = (id, willSelect) => {
      if (willSelect) {
        st.memSelected.add(id);
        st._justCheckedMemId = id;
      } else {
        st.memSelected.delete(id);
        st._justCheckedMemId = null;
        if (st.memSelected.size < 3) {
          st.threeMemConfirmed = false;
        }
      }
      const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (!prefersReducedMotion && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(10); } catch (_) {}
      }
      st.pledgeAccepted = false;
      st.errorMessage = '';
      this._saveDraftNow();
      this._renderInline(container);
    };

    const toggleMem = (id) => {
      if (!id || st.previousAssignmentIds?.has(id) || st.previousMemorizationIds?.has(id)) return;
      const willSelect = !st.memSelected.has(id);
      if (willSelect) {
        const maxMem = AssignmentRegistrationService.MAX_MEMORIZATION_COUNT;
        const prevMemCount = st.previousMemorizationIds ? st.previousMemorizationIds.size : 0;
        if (prevMemCount + st.memSelected.size >= maxMem) {
          Utils.showToast(
            prevMemCount >= maxMem
              ? `اكتملت ${this._toLatinDigits(maxMem)} متون لمرحلة التأهيل في الدورات السابقة — لا يمكن إضافة المزيد.`
              : `بعد اختيار ${this._toLatinDigits(maxMem)} متون لا يمكن إضافة المزيد — ألغِ تحديد أحد المتون أولاً لتبديله.`,
            'info'
          );
          return;
        }
        // Prompt with confirmation popup when selecting 3 memorization texts at once in the same month
        if (st.memSelected.size + 1 >= 3 && !st.threeMemConfirmed) {
          this._showThreeMemWarningModal({
            onConfirm: () => {
              st.threeMemConfirmed = true;
              applyMemToggle(id, true);
            }
          });
          return;
        }
      }
      applyMemToggle(id, willSelect);
    };

    container.querySelectorAll('.inline-mem-chk-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        toggleMem(btn.dataset.id);
      });
    });

    container.querySelectorAll('.inline-mem-unselect-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.unselectMemId;
        if (id && st.memSelected.has(id)) {
          applyMemToggle(id, false);
        }
      });
    });

    container.querySelectorAll('.inline-mem-row').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.inline-mem-chk-btn') || e.target.closest('.inline-mem-unselect-btn') || e.target.closest('a') || e.target.closest('button')) return;
        if (row.querySelector('.inline-row-extra')) {
          this._toggleRowTitleExpand(row, st);
          return;
        }
        if (row.dataset.disabled === 'true') return;
        toggleMem(row.dataset.rowId);
      });
    });

    // Step 3 -> Review Screen button (if incomplete, jump directly to first incomplete step!)
    container.querySelector('#inline-reg-confirm-btn')?.addEventListener('click', () => {
      if (!this._isReadyToConfirm(st)) {
        const firstMissingIdx = this._getFirstIncompleteStepIndex(st);
        if (firstMissingIdx >= 0) {
          const stepName = st.steps[firstMissingIdx]?.shortTitle || 'الخطوة الناقصة';
          Utils.showToast(`يرجى إكمال قسم «${stepName}» أولاً قبل المراجعة والتأكيد`, 'info');
          goToStep(firstMissingIdx, { returnToReview: false });
        }
        return;
      }

      if (st.memSelected.size >= 3 && !st.threeMemConfirmed) {
        this._showThreeMemWarningModal({
          onConfirm: () => {
            st.threeMemConfirmed = true;
            openReview();
          }
        });
        return;
      }

      openReview();
    });

    // Review Screen -> Final Submit button (requires readyToConfirm + pledgeAccepted)
    container.querySelector('#inline-reg-final-submit-btn')?.addEventListener('click', async () => {
      if (st.submitting || !this._isReadyToConfirm(st) || !st.pledgeAccepted) return;

      if (st.previewMode) {
        const cb = st.onClosePreview;
        this.closeAll();
        Utils.showToast('انتهت المعاينة التجريبية بنجاح — لم يتم حفظ أي بيانات ✓', 'success');
        if (typeof cb === 'function') cb();
        return;
      }

      st.submitting = true;
      st.errorMessage = '';
      this._saveDraftNow();
      this._renderInline(container);

      try {
        const savedReg = await AssignmentRegistrationService.confirmRegistration({
          student: st.student,
          allAssignments: st.allAssignments,
          mandatoryIds: Array.from(st.mandatorySelected),
          readingListeningIds: Array.from(st.rlSelected),
          memorizationIds: Array.from(st.memSelected),
          requiredReadingListeningHours: st.requiredRLHours,
          existingRegistration: st.existingReg
        });

        const wasEditCurrentCycle = Boolean(st.isEditCurrentCycle);
        const callback = st.onConfirmed;
        this.closeAll();
        Utils.showToast(
          savedReg?._recoveredExisting
            ? 'تسجيلك معتمد ومحفوظ مسبقاً في النظام ✓ — تم استعادة خطتك الحالية'
            : (wasEditCurrentCycle
                ? 'تم حفظ تعديلات تسجيلك للدورة الحالية بنجاح ✓'
                : 'تم التسجيل وحفظ تكاليفك بنجاح ✓'),
          'success'
        );
        if (typeof callback === 'function') {
          await callback(savedReg);
        }
      } catch (err) {
        console.error('Registration confirm error:', err);
        st.submitting = false;
        st.errorMessage = err?.message || 'تعذّر حفظ التسجيل في الخادم. اختياراتك محفوظة محلياً ويمكنك إعادة المحاولة.';
        Utils.showToast(st.errorMessage, 'error', 5500);
        this._renderInline(container);
      }
    });
  }
};
