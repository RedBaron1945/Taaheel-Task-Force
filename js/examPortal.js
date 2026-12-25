/**
 * Exam Portal UI Controller («بوابة الإختبارات») for Platform «مرحلة التأهيل»
 * Supports:
 * - Supervisor: Create/Edit Exams (MCQ, True/False, Essay), Timer, Password Protection,
 *   Publish Toggle, Student Rankings, and Per-Question Manual Grading & Score Override.
 * - Mahad Supervisor: Read-only access to Student Exam Rankings & Grades.
 * - Student: View published exams, Password Unlock Gate, Timed Exam Runner with auto-save draft,
 *   Instant Auto-Grading (MCQ & True/False), and Result/Feedback Review.
 */

import { ExamService } from './examService.js';
import { UserService } from './userService.js';
import { AchievementSyncUI } from './achievementSyncUI.js';
import { Storage } from './storage.js';
import { Utils } from './utils.js';

const formatDurationLabel = (seconds = 0) => {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  if (mins === 0) return `${rem} ثانية`;
  if (rem === 0) return `${mins} دقيقة`;
  return `${mins} د و ${rem} ث`;
};

const formatCountdown = (ms) => {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const QUESTION_TYPE_LABELS = {
  mcq: 'اختيارات',
  true_false: 'صح أو خطأ',
  essay: 'مقالي'
};

export const ExamPortalView = {
  supTab: 'exams', // 'exams' | 'rankings'
  editingExam: null, // draft object when supervisor is creating/editing an exam
  rankingExamId: 'ALL', // 'ALL' = overall ranking, or one exam id
  rankingMahadFilter: 'all',
  rankingStatusFilter: 'all', // 'all' | 'submitted' | 'pending_review' | 'not_submitted'
  rankingSearchQuery: '',

  // Student active exam state
  activeStudentExamId: null,
  activeStudentViewResultId: null,
  _studentTimerInterval: null,
  _isSubmittingStudentExam: false,
  _recentSubmissionByExam: {},
  _recentExamSnapshotById: {},
  _lastSubmittedHiddenExamTitle: '',

  _cachedExams: [],
  _cachedSubmissions: [],
  _cachedStudents: [],
  _cachedMahaden: [],

  // Focused exam builder state
  _activeQuestionIdx: 0,
  _editorSettingsExpanded: false,
  _editorDescExpanded: false,
  _previewingExam: false,
  _previewAnswers: {},
  _previewSubmittedResult: null,
  _autosaveTimer: null,
  _lastSavedLabel: 'تم الحفظ ✓',
  _editorDocClickHandler: null,
  _listDocClickHandler: null,

  _getEditorDraftKey(examId = null) {
    return `taheel_exam_editor_draft_v1_${examId || 'new'}`;
  },

  _loadLocalEditorDraft(examId = null) {
    try {
      const raw = localStorage.getItem(this._getEditorDraftKey(examId));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  },

  _saveLocalEditorDraft(draft) {
    if (!draft) return;
    try {
      localStorage.setItem(this._getEditorDraftKey(draft.id), JSON.stringify(draft));
    } catch (_) {}
  },

  _clearLocalEditorDraft(examId = null) {
    try {
      localStorage.removeItem(this._getEditorDraftKey(examId));
    } catch (_) {}
  },

  _setFocusedShellMode(active, { muteNotifications = false } = {}) {
    const ids = [
      'app-top-header',
      'desktop-nav-links',
      'notif-activation-banner-host',
      'app-global-footer',
      'mobile-bottom-nav'
    ];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = active ? 'none' : '';
    });
    const shellWrap = document.getElementById('app-shell-wrapper');
    if (shellWrap) {
      shellWrap.style.paddingBottom = active ? '2rem' : '';
    }
    const isMuted = Boolean(active && muteNotifications);
    if (typeof window !== 'undefined') {
      window.__taheelExamFocusActive = isMuted;
    }
    if (isMuted) {
      const inboxModal = document.getElementById('notifications-inbox-modal');
      if (inboxModal) {
        inboxModal.classList.add('hidden');
        inboxModal.style.display = 'none';
      }
    }
  },

  _openEditorWithDraft(examObj = null) {
    if (examObj) {
      const savedDraft = this._loadLocalEditorDraft(examObj.id);
      this.editingExam = savedDraft && savedDraft._savedAtMs > Date.parse(examObj.updatedAt || examObj.createdAt || 0)
        ? savedDraft
        : JSON.parse(JSON.stringify(examObj));
    } else {
      const localNew = this._loadLocalEditorDraft(null);
      const hasContent = localNew && (
        String(localNew.title || '').trim() ||
        String(localNew.description || '').trim() ||
        (Array.isArray(localNew.questions) && localNew.questions.some(q => String(q.text || '').trim()))
      );
      this.editingExam = hasContent ? localNew : this._createEmptyExamDraft();
    }
    this._activeQuestionIdx = 0;
    this._editorSettingsExpanded = false;
    this._editorDescExpanded = Boolean(String(this.editingExam.description || '').trim());
    this._previewingExam = false;
    this._previewAnswers = {};
    this._previewSubmittedResult = null;
    this._lastSavedLabel = 'تم الحفظ ✓';
  },

  clearTimers() {
    if (this._studentTimerInterval) {
      clearInterval(this._studentTimerInterval);
      this._studentTimerInterval = null;
    }
    if (this._autosaveTimer) {
      clearTimeout(this._autosaveTimer);
      this._autosaveTimer = null;
    }
    if (this._editorDocClickHandler) {
      document.removeEventListener('click', this._editorDocClickHandler);
      this._editorDocClickHandler = null;
    }
    if (this._listDocClickHandler) {
      document.removeEventListener('click', this._listDocClickHandler);
      this._listDocClickHandler = null;
    }
  },

  /**
   * Main entry point for Supervisor (or read-only Mahad Supervisor)
   */
  async renderSupervisorPortal(container, currentUser) {
    if (!container) return;
    this.clearTimers();

    const isReadOnly = currentUser?.role === 'mahad_supervisor';
    if (isReadOnly) {
      this.supTab = 'rankings';
      this.editingExam = null;
      this._previewingExam = false;
    }

    const isFocusedEditor = Boolean(!isReadOnly && this.supTab === 'exams' && this.editingExam);
    this._setFocusedShellMode(isFocusedEditor);

    const [exams, submissions, students, mahaden] = await Promise.all([
      ExamService.getExams({ publishedOnly: false }),
      ExamService.getSubmissions(),
      UserService.getStudents(),
      UserService.getMahaden()
    ]);

    this._cachedExams = exams;
    this._cachedSubmissions = submissions;
    this._cachedStudents = students;
    this._cachedMahaden = mahaden;

    if (isFocusedEditor) {
      container.innerHTML = `<div id="exam-portal-root" class="max-w-5xl mx-auto"><div id="exam-portal-body"></div></div>`;
      const bodyEl = container.querySelector('#exam-portal-body');
      if (this._previewingExam) {
        this.renderExamStudentPreview(bodyEl, container, currentUser);
      } else {
        this.renderExamEditor(bodyEl, container, currentUser);
      }
      return;
    }

    const pendingReviewTotal = submissions.filter(s => s.gradingStatus === 'pending_review').length;

    container.innerHTML = `
      <div id="exam-portal-root" class="max-w-5xl mx-auto space-y-5">
        <!-- Portal Header -->
        <section class="bg-gradient-to-l from-slate-950 via-slate-900 to-blue-950 text-white p-5 sm:p-6 rounded-3xl shadow-md border border-amber-500/30">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="space-y-1.5">
              <div class="text-xs font-bold text-amber-300">بوابة الإختبارات والتقييم</div>
              <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">بوابة الإختبارات</h1>
              <p class="text-xs sm:text-sm text-blue-100/85 max-w-2xl leading-relaxed">
                ${isReadOnly
                  ? 'متابعة ترتيب الطلاب ودرجاتهم في الاختبارات المنشورة.'
                  : 'إعداد اختبارات التكاليف مع إحصائيات المجتازين'}
              </p>
            </div>

            ${!isReadOnly ? `
              <div class="flex items-center gap-2 shrink-0 self-start md:self-center">
                <button type="button" id="btn-open-achievement-sync" class="min-h-[42px] px-4 py-2 rounded-2xl bg-amber-400 hover:bg-amber-300 active:scale-95 text-slate-950 font-black text-xs sm:text-sm shadow-md transition-all cursor-pointer inline-flex items-center gap-2 whitespace-nowrap">
                  <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                  <span>ترحيل النتائج لسجل الإنجاز</span>
                </button>
              </div>
            ` : ''}
          </div>
        </section>

        <!-- Sub-Navigation Tabs -->
        ${!isReadOnly ? `
          <div class="grid grid-cols-2 sm:flex sm:items-center gap-1.5 p-1.5 bg-stone-100/90 rounded-2xl border border-stone-200/90 w-full sm:w-fit shadow-2xs" role="tablist">
            <button type="button" data-exam-tab="exams" class="exam-sup-tab min-w-0 min-h-[42px] px-2.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold leading-tight text-center transition-all cursor-pointer flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 ${this.supTab === 'exams' ? 'bg-white text-blue-950 shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'}">
              <svg class="w-4 h-4 shrink-0 ${this.supTab === 'exams' ? 'text-blue-800' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              <span>الاختبارات والأسئلة (${exams.length})</span>
            </button>
            <button type="button" data-exam-tab="rankings" class="exam-sup-tab min-w-0 min-h-[42px] px-2.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold leading-tight text-center transition-all cursor-pointer flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 ${this.supTab === 'rankings' ? 'bg-white text-blue-950 shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'}">
              <svg class="w-4 h-4 shrink-0 ${this.supTab === 'rankings' ? 'text-amber-600' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
              <span>ترتيب الطلاب والتصحيح</span>
              ${pendingReviewTotal > 0 ? `<span class="text-[11px] font-black text-amber-800 tabular-nums whitespace-nowrap">· ${pendingReviewTotal} للمراجعة</span>` : ''}
            </button>
          </div>
        ` : ''}

        <!-- Content Mount -->
        <div id="exam-portal-body"></div>
      </div>
    `;

    container.querySelector('#btn-open-achievement-sync')?.addEventListener('click', () => {
      AchievementSyncUI.open({
        exams: this._cachedExams,
        submissions: this._cachedSubmissions,
        students: this._cachedStudents
      });
    });

    container.querySelectorAll('.exam-sup-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        this.supTab = btn.dataset.examTab;
        if (this.supTab === 'rankings') {
          this.editingExam = null;
          this._previewingExam = false;
        }
        this.renderSupervisorPortal(container, currentUser);
      });
    });

    const bodyEl = container.querySelector('#exam-portal-body');
    if (this.supTab === 'exams' && !isReadOnly) {
      this.renderSupervisorExamsList(bodyEl, container, currentUser);
    } else {
      this.renderRankingsAndGrading(bodyEl, container, currentUser, { isReadOnly });
    }
  },

  _createEmptyExamDraft() {
    return {
      id: null,
      title: '',
      description: '',
      isPublished: false,
      passwordEnabled: false,
      accessPassword: '',
      timerMinutes: 0,
      showResultToStudent: false,
      questions: [
        {
          id: `q_${Date.now()}_0`,
          type: 'mcq',
          text: '',
          points: 2,
          options: ['', '', '', ''],
          correctOptionIndex: 0
        }
      ]
    };
  },

  _positionFloatingMenu(menuEl, triggerBtn) {
    if (!menuEl || !triggerBtn) return;

    // Reset previous dynamic positioning
    menuEl.style.maxHeight = '';
    menuEl.classList.remove('overflow-y-auto', 'bottom-full', 'mb-1.5', 'mb-1', 'right-0');
    menuEl.classList.add('top-full', 'mt-1.5', 'left-0');
    menuEl.classList.remove('hidden');

    const btnRect = triggerBtn.getBoundingClientRect();
    let menuRect = menuEl.getBoundingClientRect();

    // Horizontal viewport clamping (handles RTL/LTR and narrow viewports)
    if (menuRect.right > window.innerWidth - 8 && (btnRect.right - menuRect.width) >= 8) {
      menuEl.classList.remove('left-0');
      menuEl.classList.add('right-0');
      menuRect = menuEl.getBoundingClientRect();
    } else if (menuRect.left < 8 && (btnRect.left + menuRect.width) <= window.innerWidth - 8) {
      menuEl.classList.remove('right-0');
      menuEl.classList.add('left-0');
      menuRect = menuEl.getBoundingClientRect();
    }

    // Determine safe vertical bounds excluding fixed/sticky headers and mobile bottom nav
    let topLimit = 8;
    const appHeader = document.getElementById('app-top-header');
    if (appHeader && getComputedStyle(appHeader).display !== 'none') {
      const r = appHeader.getBoundingClientRect();
      if (r.height > 0 && r.top <= 4) topLimit = Math.max(topLimit, r.bottom + 8);
    }
    const editorHeader = document.querySelector('#exam-portal-body > div > header.sticky');
    if (editorHeader) {
      const r = editorHeader.getBoundingClientRect();
      if (r.height > 0 && r.top <= 4) topLimit = Math.max(topLimit, r.bottom + 8);
    }

    let bottomLimit = window.innerHeight - 8;
    const bottomNav = document.getElementById('mobile-bottom-nav');
    if (bottomNav && !bottomNav.classList.contains('hidden') && getComputedStyle(bottomNav).display !== 'none') {
      const r = bottomNav.getBoundingClientRect();
      if (r.height > 0 && r.top < bottomLimit) bottomLimit = Math.min(bottomLimit, r.top - 8);
    }
    const editorBottomBar = document.querySelector('#exam-portal-body .fixed.bottom-0');
    if (editorBottomBar) {
      const r = editorBottomBar.getBoundingClientRect();
      if (r.height > 0 && r.top < bottomLimit) bottomLimit = Math.min(bottomLimit, r.top - 8);
    }

    const spaceBelow = bottomLimit - btnRect.bottom - 6;
    const spaceAbove = btnRect.top - topLimit - 6;
    const menuHeight = menuEl.scrollHeight || menuRect.height;

    if (spaceBelow < menuHeight && spaceAbove > spaceBelow) {
      menuEl.classList.remove('top-full', 'mt-1.5');
      menuEl.classList.add('bottom-full', 'mb-1.5');
      if (spaceAbove < menuHeight) {
        menuEl.style.maxHeight = `${Math.max(120, Math.floor(spaceAbove))}px`;
        menuEl.classList.add('overflow-y-auto');
      }
    } else if (spaceBelow < menuHeight) {
      menuEl.style.maxHeight = `${Math.max(120, Math.floor(spaceBelow))}px`;
      menuEl.classList.add('overflow-y-auto');
    }
  },

  /**
   * Supervisor Tab 1A: List of Exams (Simplified Card UI)
   */
  renderSupervisorExamsList(bodyEl, rootContainer, currentUser) {
    const exams = this._cachedExams || [];
    const submissions = this._cachedSubmissions || [];

    if (exams.length === 0) {
      bodyEl.innerHTML = `
        <div class="bg-white rounded-3xl border border-stone-200/90 p-8 sm:p-12 text-center space-y-4 shadow-2xs">
          <div class="w-16 h-16 mx-auto rounded-2xl bg-blue-50 text-blue-900 border border-blue-200 flex items-center justify-center">
            <svg class="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
          </div>
          <div class="space-y-1.5 max-w-md mx-auto">
            <h2 class="text-lg sm:text-xl font-black text-slate-900">لا توجد اختبارات مضافة بعد</h2>
            <p class="text-xs sm:text-sm text-stone-600 leading-relaxed">
              أنشئ أول اختبار وأدرج فيه أسئلة اختيارات أو صح وخطأ أو مقالية، وحدد له مؤقتاً وكلمة سر للطلاب.
            </p>
          </div>
          <button type="button" id="btn-empty-create-exam" class="min-h-[44px] px-5 py-2.5 rounded-2xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-sm shadow-sm transition-all cursor-pointer">
            + إنشاء اختبار جديد
          </button>
        </div>
      `;
      bodyEl.querySelector('#btn-empty-create-exam')?.addEventListener('click', () => {
        this._openEditorWithDraft(null);
        this.renderSupervisorPortal(rootContainer, currentUser);
      });
      return;
    }

    const formatQuestionsCount = (n) => {
      if (n === 0) return '0 أسئلة';
      if (n === 1) return 'سؤال واحد';
      if (n === 2) return 'سؤالان';
      if (n >= 3 && n <= 10) return `${n} أسئلة`;
      return `${n} سؤالاً`;
    };
    const formatMinutesCount = (m) => {
      if (m === 0) return '0 دقائق';
      if (m === 1) return 'دقيقة واحدة';
      if (m === 2) return 'دقيقتان';
      if (m >= 3 && m <= 10) return `${m} دقائق`;
      return `${m} دقيقة`;
    };
    const formatPointsCount = (p) => {
      if (p === 0) return '0 درجات';
      if (p === 1) return 'درجة واحدة';
      if (p === 2) return 'درجتان';
      if (Number.isInteger(p) && p >= 3 && p <= 10) return `${p} درجات`;
      return `${p} درجة`;
    };
    const formatTestedCount = (c) => {
      if (c === 0) return '0 اختبروا';
      if (c === 1) return 'طالب اختبر';
      if (c === 2) return 'طالبان اختبرا';
      return `${c} اختبروا`;
    };

    const cardsHtml = exams.map(exam => {
      const examSubs = submissions.filter(s => s.examId === exam.id);
      const qCount = Array.isArray(exam.questions) ? exam.questions.length : Number(exam.questionCount || 0);
      const timerMins = Math.max(0, Number(exam.timerMinutes || 0));
      const totalPts = Math.round((Number(exam.totalPoints || 0)) * 100) / 100;
      const testedCount = examSubs.length;
      const hasPwd = Boolean(exam.passwordEnabled && exam.accessPassword);

      const summaryParts = [
        { text: formatQuestionsCount(qCount), isZero: qCount === 0 },
        { text: formatMinutesCount(timerMins), isZero: timerMins === 0 },
        { text: formatPointsCount(totalPts), isZero: totalPts === 0 },
        { text: formatTestedCount(testedCount), isZero: testedCount === 0 }
      ];

      const summaryHtml = summaryParts.map((part, idx) => `
        ${idx > 0 ? '<span class="text-stone-300" aria-hidden="true">·</span>' : ''}
        <span class="${part.isZero ? 'text-stone-400 font-medium' : 'text-slate-700 font-semibold'}">${part.text}</span>
      `).join('');

      return `
        <article class="bg-white rounded-2xl border border-stone-200/90 p-4 sm:p-5 shadow-2xs hover:shadow-sm transition-shadow space-y-3.5">
          <div class="space-y-2 min-w-0">
            <!-- Two Small Badges + Optional Inline Password Reveal -->
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${exam.isPublished ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/80' : 'bg-stone-100 text-stone-600 border border-stone-200'}">
                ${exam.isPublished ? 'منشور' : 'مسودة'}
              </span>
              ${exam.passwordEnabled ? `
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-stone-100 text-slate-700 border border-stone-200">
                  <span aria-hidden="true">🔒</span>
                  <span>بكلمة سر</span>
                </span>
                ${hasPwd ? `
                  <button type="button" class="btn-toggle-reveal-pwd text-[11px] font-bold text-blue-900 hover:underline cursor-pointer px-1 py-0.5 rounded focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-exam-id="${Utils.escapeHtml(exam.id)}" aria-expanded="false">
                    إظهار
                  </button>
                  <code dir="ltr" class="exam-pwd-reveal hidden font-mono text-[11px] bg-stone-100 px-2 py-0.5 rounded border border-stone-200 text-slate-900 select-all" data-exam-id="${Utils.escapeHtml(exam.id)}">${Utils.escapeHtml(exam.accessPassword)}</code>
                ` : ''}
              ` : ''}
            </div>

            <h2 class="text-base sm:text-lg font-black text-slate-900 leading-snug">${Utils.escapeHtml(exam.title)}</h2>
            ${exam.description ? `<p class="text-xs sm:text-sm text-stone-600 leading-relaxed whitespace-pre-line exam-text">${Utils.escapeHtml(exam.description)}</p>` : ''}

            <!-- Single-Line Summary (Zero Values Gray) -->
            <div class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums pt-0.5">
              ${summaryHtml}
            </div>
          </div>

          <!-- Action Controls: 2 Visible Buttons + ⋮ Menu -->
          <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100">
            <button type="button" class="btn-edit-exam order-1 flex-1 sm:flex-initial min-h-[42px] px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-exam-id="${Utils.escapeHtml(exam.id)}">
              تعديل
            </button>

            <div class="relative exam-card-menu-wrap order-2 sm:order-3 sm:mr-auto shrink-0">
              <button type="button" class="btn-exam-card-more w-[42px] h-[42px] rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-slate-700 hover:text-blue-900 flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-exam-id="${Utils.escapeHtml(exam.id)}" aria-label="المزيد من الخيارات" aria-haspopup="menu" aria-expanded="false">
                <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="12" cy="18.5" r="1.75"/></svg>
              </button>

              <div class="exam-card-more-menu hidden absolute left-0 top-full mt-1.5 w-56 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white border border-stone-200 shadow-xl py-1.5 z-50" role="menu">
                <button type="button" role="menuitem" class="btn-exam-pwd-settings w-full min-h-[42px] px-3.5 py-2 text-right text-xs font-bold text-slate-700 hover:bg-stone-50 cursor-pointer flex items-center gap-2" data-exam-id="${Utils.escapeHtml(exam.id)}">
                  <span>${exam.passwordEnabled ? 'تعديل/إلغاء كلمة السر' : 'إغلاق بكلمة سر'}</span>
                </button>

                <button type="button" role="menuitem" class="btn-toggle-exam-publish w-full min-h-[42px] px-3.5 py-2 text-right text-xs font-bold text-slate-700 hover:bg-stone-50 cursor-pointer flex items-center gap-2" data-exam-id="${Utils.escapeHtml(exam.id)}">
                  <span>${exam.isPublished ? 'إيقاف النشر' : 'نشر للطلاب'}</span>
                </button>

                <button type="button" role="menuitem" class="btn-duplicate-exam w-full min-h-[42px] px-3.5 py-2 text-right text-xs font-bold text-slate-700 hover:bg-stone-50 cursor-pointer flex items-center gap-2" data-exam-id="${Utils.escapeHtml(exam.id)}">
                  <span>تكرار الاختبار</span>
                </button>

                <div class="my-1 border-t border-stone-100"></div>

                <button type="button" role="menuitem" class="btn-delete-exam w-full min-h-[42px] px-3.5 py-2 text-right text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer flex items-center gap-2" data-exam-id="${Utils.escapeHtml(exam.id)}" data-affected="${testedCount}">
                  <span>حذف الاختبار</span>
                </button>
              </div>
            </div>
          </div>
        </article>
      `;
    }).join('');

    bodyEl.innerHTML = `
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-sm sm:text-base font-black text-slate-900">الاختبارات (${exams.length})</h2>
          <button type="button" id="btn-create-exam" class="min-h-[42px] px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs sm:text-sm shadow-2xs transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900">
            + إنشاء اختبار جديد
          </button>
        </div>
        ${cardsHtml}
      </div>
    `;

    bodyEl.querySelector('#btn-create-exam')?.addEventListener('click', () => {
      this._openEditorWithDraft(null);
      this.renderSupervisorPortal(rootContainer, currentUser);
    });

    const closeAllCardMenus = () => {
      bodyEl.querySelectorAll('.exam-card-more-menu').forEach(m => m.classList.add('hidden'));
      bodyEl.querySelectorAll('.exam-card-menu-wrap').forEach(w => w.classList.remove('z-50'));
      bodyEl.querySelectorAll('.btn-exam-card-more').forEach(b => b.setAttribute('aria-expanded', 'false'));
    };

    if (this._listDocClickHandler) {
      document.removeEventListener('click', this._listDocClickHandler);
    }
    this._listDocClickHandler = (e) => {
      if (!e.target.closest('.exam-card-menu-wrap')) {
        closeAllCardMenus();
      }
    };
    document.addEventListener('click', this._listDocClickHandler);

    bodyEl.querySelectorAll('.btn-exam-card-more').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wrap = btn.closest('.exam-card-menu-wrap');
        const menu = wrap?.querySelector('.exam-card-more-menu');
        if (!menu) return;
        const willOpen = menu.classList.contains('hidden');
        closeAllCardMenus();
        if (willOpen) {
          wrap.classList.add('z-50');
          this._positionFloatingMenu(menu, btn);
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });

    bodyEl.querySelectorAll('.btn-toggle-reveal-pwd').forEach(btn => {
      btn.addEventListener('click', () => {
        const examId = btn.dataset.examId;
        const codeEl = bodyEl.querySelector(`.exam-pwd-reveal[data-exam-id="${examId}"]`);
        if (!codeEl) return;
        const willShow = codeEl.classList.contains('hidden');
        codeEl.classList.toggle('hidden', !willShow);
        btn.textContent = willShow ? 'إخفاء' : 'إظهار';
        btn.setAttribute('aria-expanded', willShow ? 'true' : 'false');
      });
    });

    bodyEl.querySelectorAll('.btn-edit-exam').forEach(btn => {
      btn.addEventListener('click', () => {
        const found = exams.find(e => e.id === btn.dataset.examId);
        if (!found) return;
        this._openEditorWithDraft(found);
        this.renderSupervisorPortal(rootContainer, currentUser);
      });
    });

    bodyEl.querySelectorAll('.btn-toggle-exam-publish').forEach(btn => {
      btn.addEventListener('click', async () => {
        closeAllCardMenus();
        const found = exams.find(e => e.id === btn.dataset.examId);
        if (!found) return;
        if (found.isPublished) {
          const ok = await Utils.confirm(
            `هل تريد إيقاف نشر اختبار «${found.title}»؟ لن يتمكن الطلاب من دخوله حتى يُعاد نشره.`,
            'تأكيد إيقاف النشر',
            { confirmText: 'إيقاف النشر', variant: 'danger' }
          );
          if (!ok) return;
        }
        try {
          await ExamService.updateExamQuick(found, { isPublished: !found.isPublished });
          Utils.showToast(found.isPublished ? 'تم إيقاف نشر الاختبار' : 'تم نشر الاختبار للطلاب بنجاح ✓', 'success');
          await this.renderSupervisorPortal(rootContainer, currentUser);
        } catch (err) {
          Utils.showToast(err.message || 'تعذر تحديث حالة النشر', 'error');
        }
      });
    });

    bodyEl.querySelectorAll('.btn-exam-pwd-settings').forEach(btn => {
      btn.addEventListener('click', () => {
        closeAllCardMenus();
        const found = exams.find(e => e.id === btn.dataset.examId);
        if (found) this.openQuickPasswordModal(found, rootContainer, currentUser);
      });
    });

    bodyEl.querySelectorAll('.btn-duplicate-exam').forEach(btn => {
      btn.addEventListener('click', async () => {
        closeAllCardMenus();
        const found = exams.find(e => e.id === btn.dataset.examId);
        if (!found) return;
        try {
          const clonedQuestions = (Array.isArray(found.questions) ? found.questions : []).map((q, idx) => ({
            ...JSON.parse(JSON.stringify(q)),
            id: `q_${Date.now()}_${idx}`
          }));
          await ExamService.saveExam({
            title: `${String(found.title || 'اختبار').trim()} (نسخة)`.slice(0, 200),
            description: found.description || '',
            isPublished: false,
            passwordEnabled: Boolean(found.passwordEnabled),
            accessPassword: found.passwordEnabled ? (found.accessPassword || '') : '',
            timerMinutes: Number(found.timerMinutes || 0),
            questions: clonedQuestions,
            createdBy: currentUser?.id
          });
          Utils.showToast('تم تكرار الاختبار كمسودة ✓', 'success');
          await this.renderSupervisorPortal(rootContainer, currentUser);
        } catch (err) {
          Utils.showToast(err.message || 'تعذر تكرار الاختبار', 'error');
        }
      });
    });

    bodyEl.querySelectorAll('.btn-delete-exam').forEach(btn => {
      btn.addEventListener('click', () => {
        closeAllCardMenus();
        const found = exams.find(e => e.id === btn.dataset.examId);
        if (!found) return;
        const affectedCount = Number(btn.dataset.affected || 0);
        this.openDeleteExamModal(found, affectedCount, rootContainer, currentUser);
      });
    });
  },

  /**
   * Quick Password Lock Dialog for an existing exam
   */
  openQuickPasswordModal(exam, rootContainer, currentUser) {
    let modal = document.getElementById('exam-quick-pwd-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'exam-quick-pwd-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="modal-dialog p-5 sm:p-6 max-w-md w-[calc(100%-2rem)] bg-white rounded-3xl border border-stone-200 shadow-2xl space-y-4">
        <div class="flex items-center justify-between pb-3 border-b border-stone-200">
          <h3 class="text-base sm:text-lg font-black text-slate-900">حماية الاختبار بكلمة سر</h3>
          <button type="button" id="quick-pwd-close" class="w-8 h-8 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 flex items-center justify-center font-bold cursor-pointer">&times;</button>
        </div>
        <div class="space-y-3 text-right">
          <div class="text-xs font-bold text-slate-700">${Utils.escapeHtml(exam.title)}</div>
          <label class="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-stone-50 border border-stone-200 cursor-pointer">
            <div>
              <div class="text-xs sm:text-sm font-bold text-slate-900">إغلاق الاختبار بكلمة سر</div>
              <div class="text-[11px] text-stone-500 mt-0.5">لن يفتح الاختبار للطلاب إلا عند إدخال الكلمة الصحيحة</div>
            </div>
            <input type="checkbox" id="quick-pwd-enabled" class="w-5 h-5 accent-blue-900 cursor-pointer" ${exam.passwordEnabled ? 'checked' : ''} />
          </label>

          <div id="quick-pwd-input-wrap" class="${exam.passwordEnabled ? '' : 'hidden'} space-y-1.5">
            <label for="quick-pwd-value" class="block text-xs font-bold text-slate-800">كلمة سر الدخول</label>
            <input type="text" id="quick-pwd-value" value="${Utils.escapeHtml(exam.accessPassword || '')}" placeholder="مثال: 4820 أو اختبار1" class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-900" />
          </div>
        </div>
        <div class="flex items-center justify-end gap-2 pt-2">
          <button type="button" id="quick-pwd-cancel" class="px-4 py-2 rounded-xl text-xs font-bold text-stone-600 hover:bg-stone-100 cursor-pointer">إلغاء</button>
          <button type="button" id="quick-pwd-save" class="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-900 hover:bg-blue-950 cursor-pointer">حفظ الإعداد</button>
        </div>
      </div>
    `;

    const close = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    };

    const enabledCb = modal.querySelector('#quick-pwd-enabled');
    const wrap = modal.querySelector('#quick-pwd-input-wrap');
    enabledCb?.addEventListener('change', () => {
      wrap?.classList.toggle('hidden', !enabledCb.checked);
    });
    modal.querySelector('#quick-pwd-close')?.addEventListener('click', close);
    modal.querySelector('#quick-pwd-cancel')?.addEventListener('click', close);

    modal.querySelector('#quick-pwd-save')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const enabled = Boolean(enabledCb?.checked);
      const pwdVal = (modal.querySelector('#quick-pwd-value')?.value || '').trim();
      if (enabled && !pwdVal) {
        Utils.showToast('يرجى كتابة كلمة السر أولاً', 'warning');
        return;
      }
      btn.disabled = true;
      try {
        await ExamService.updateExamQuick(exam, {
          passwordEnabled: enabled,
          accessPassword: enabled ? pwdVal : ''
        });
        close();
        Utils.showToast(enabled ? 'تم إغلاق الاختبار بكلمة سر ✓' : 'تم إلغاء قفل كلمة السر', 'success');
        await this.renderSupervisorPortal(rootContainer, currentUser);
      } catch (err) {
        Utils.showToast(err.message || 'تعذر حفظ كلمة السر', 'error');
        btn.disabled = false;
      }
    });

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  },

  /**
   * Typed-Confirmation Delete Exam Modal (shows affected student count)
   */
  openDeleteExamModal(exam, affectedCount, rootContainer, currentUser) {
    let modal = document.getElementById('exam-delete-confirm-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'exam-delete-confirm-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);
    }

    const expectedTitle = String(exam.title || '').trim();
    const affectedLabel = affectedCount === 0
      ? '0 طلاب'
      : (affectedCount === 1 ? 'طالب واحد' : (affectedCount === 2 ? 'طالبان' : (affectedCount <= 10 ? `${affectedCount} طلاب` : `${affectedCount} طالباً`)));

    modal.innerHTML = `
      <div class="modal-dialog p-5 sm:p-6 max-w-md w-[calc(100%-2rem)] bg-white rounded-3xl border border-stone-200 shadow-2xl space-y-4">
        <div class="flex items-center justify-between pb-3 border-b border-stone-200">
          <h3 class="text-base sm:text-lg font-black text-rose-700">حذف الاختبار</h3>
          <button type="button" id="del-exam-close" class="w-8 h-8 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 flex items-center justify-center font-bold cursor-pointer">&times;</button>
        </div>

        <div class="space-y-3 text-right">
          <div class="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-900 space-y-1.5 leading-relaxed">
            <div class="font-bold">سيتم حذف هذا الاختبار وجميع إجابات ودرجات الطلاب المرتبطة به نهائياً دون إمكانية التراجع.</div>
            <div class="font-black tabular-nums">عدد الطلاب المتأثرين: ${affectedLabel}</div>
          </div>

          <div class="space-y-1.5">
            <label for="del-exam-confirm-input" class="block text-xs font-bold text-slate-800">
              لتأكيد الحذف، اكتب اسم الاختبار:
              <span class="font-black text-slate-950 select-all">«${Utils.escapeHtml(expectedTitle)}»</span>
            </label>
            <input type="text" id="del-exam-confirm-input" autocomplete="off" placeholder="اكتب اسم الاختبار هنا" class="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-stone-300 text-xs sm:text-sm font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-rose-600 focus:border-rose-600" />
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2">
          <button type="button" id="del-exam-cancel" class="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-stone-600 hover:bg-stone-100 cursor-pointer">إلغاء</button>
          <button type="button" id="del-exam-submit" disabled class="min-h-[40px] px-5 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:bg-stone-300 disabled:text-stone-500 disabled:cursor-not-allowed cursor-pointer transition-colors">
            حذف الاختبار
          </button>
        </div>
      </div>
    `;

    const close = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    };

    const inputEl = modal.querySelector('#del-exam-confirm-input');
    const submitBtn = modal.querySelector('#del-exam-submit');

    inputEl?.addEventListener('input', () => {
      const matched = inputEl.value.trim() === expectedTitle;
      if (submitBtn) submitBtn.disabled = !matched;
    });

    modal.querySelector('#del-exam-close')?.addEventListener('click', close);
    modal.querySelector('#del-exam-cancel')?.addEventListener('click', close);

    submitBtn?.addEventListener('click', async () => {
      if (inputEl?.value.trim() !== expectedTitle) return;
      submitBtn.disabled = true;
      submitBtn.textContent = 'جارٍ الحذف...';
      try {
        await ExamService.deleteExam(exam.id);
        this._clearLocalEditorDraft(exam.id);
        close();
        Utils.showToast('تم حذف الاختبار بنجاح', 'success');
        await this.renderSupervisorPortal(rootContainer, currentUser);
      } catch (err) {
        Utils.showToast(err.message || 'تعذر حذف الاختبار', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'حذف الاختبار';
      }
    });

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
    setTimeout(() => inputEl?.focus(), 40);
  },

  /**
   * Supervisor Tab 1B: Streamlined Mobile-First Exam Builder & Question Editor
   */
  renderExamEditor(bodyEl, rootContainer, currentUser) {
    const draft = this.editingExam;
    if (!draft) return;

    if (this._activeQuestionIdx >= draft.questions.length) {
      this._activeQuestionIdx = Math.max(0, draft.questions.length - 1);
    }

    const totalPoints = Math.round(draft.questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0) * 100) / 100;
    const mcqCount = draft.questions.filter(q => q.type === 'mcq').length;
    const tfCount = draft.questions.filter(q => q.type === 'true_false').length;
    const essayCount = draft.questions.filter(q => q.type === 'essay').length;
    const timerOn = Number(draft.timerMinutes) > 0;

    const scheduleAutosave = () => {
      const statusEl = bodyEl.querySelector('#editor-autosave-status');
      if (statusEl) statusEl.textContent = 'جارٍ الحفظ...';
      if (this._autosaveTimer) clearTimeout(this._autosaveTimer);
      this._autosaveTimer = setTimeout(() => {
        draft._savedAtMs = Date.now();
        this._saveLocalEditorDraft(draft);
        this._lastSavedLabel = 'تم الحفظ ✓';
        const el = bodyEl.querySelector('#editor-autosave-status');
        if (el) el.textContent = 'تم الحفظ ✓';
      }, 350);
    };

    const renderQuestionsHtml = () => {
      if (draft.questions.length === 0) {
        return `
          <div class="p-6 text-center bg-white rounded-2xl border border-dashed border-stone-300 text-xs sm:text-sm text-stone-600">
            لا توجد أسئلة بعد. اضغط «+ إضافة سؤال» بالأسفل لبدء إعداد الاختبار.
          </div>
        `;
      }

      return draft.questions.map((q, idx) => {
        const typeLabel = QUESTION_TYPE_LABELS[q.type] || 'اختيارات';
        const qPoints = Math.round((Number(q.points) || 1) * 100) / 100;
        const isActive = idx === this._activeQuestionIdx;

        // Collapsed single-line card for non-active questions
        if (!isActive) {
          const cleanText = String(q.text || '').trim().replace(/\s+/g, ' ');
          const shortText = cleanText ? (cleanText.length > 42 ? cleanText.slice(0, 42) + '...' : cleanText) : 'سؤال بدون نص...';
          return `
            <button type="button" class="btn-expand-question w-full min-h-[52px] px-4 py-3 bg-white hover:bg-stone-50 rounded-2xl border border-stone-200 flex items-center justify-between gap-3 text-right transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-q-idx="${idx}">
              <span class="text-xs sm:text-sm font-bold text-slate-800 truncate min-w-0">
                <span class="tabular-nums text-blue-900">${idx + 1}.</span>
                <span>${Utils.escapeHtml(shortText)}</span>
                <span class="text-stone-400 font-normal mx-1" aria-hidden="true">·</span>
                <span class="text-stone-500 font-semibold">${typeLabel}</span>
                <span class="text-stone-400 font-normal mx-1" aria-hidden="true">·</span>
                <span class="text-stone-500 font-semibold tabular-nums">${qPoints} درجة</span>
              </span>
              <svg class="w-4 h-4 text-stone-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/></svg>
            </button>
          `;
        }

        // Expanded active question card
        let bodyHtml = '';
        if (q.type === 'mcq') {
          const opts = Array.isArray(q.options) ? q.options : ['', ''];
          bodyHtml = `
            <div class="space-y-2.5 pt-1">
              <div class="text-xs font-medium text-stone-600">اضغط الدائرة لتحديد الإجابة الصحيحة</div>
              <div class="space-y-2">
                ${opts.map((opt, optIdx) => {
                  const isCorrect = Number(q.correctOptionIndex) === optIdx;
                  return `
                    <div class="flex items-center gap-2">
                      <button type="button" class="btn-q-mark-correct w-9 h-9 flex items-center justify-center rounded-xl shrink-0 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-q-idx="${idx}" data-opt-idx="${optIdx}" aria-label="تحديد الخيار ${optIdx + 1} كإجابة صحيحة" aria-pressed="${isCorrect ? 'true' : 'false'}">
                        <span class="w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors ${isCorrect ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-stone-300 hover:border-blue-900 text-transparent'}">
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>
                        </span>
                      </button>
                      <input type="text" class="q-opt-input flex-1 min-h-[42px] px-3 py-2 rounded-xl border ${isCorrect ? 'border-emerald-600/60 bg-white' : 'border-stone-300 bg-white'} text-xs sm:text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" data-q-idx="${idx}" data-opt-idx="${optIdx}" value="${Utils.escapeHtml(opt)}" placeholder="الخيار ${optIdx + 1}" />
                      ${opts.length > 2 ? `
                        <button type="button" class="btn-q-del-opt w-9 h-9 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 flex items-center justify-center text-lg font-medium cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-q-idx="${idx}" data-opt-idx="${optIdx}" aria-label="حذف الخيار">&times;</button>
                      ` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
              ${opts.length < 6 ? `
                <button type="button" class="btn-q-add-opt pt-1 text-xs sm:text-sm font-bold text-blue-900 hover:underline cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900 rounded-lg px-1" data-q-idx="${idx}">
                  + إضافة خيار
                </button>
              ` : ''}
            </div>
          `;
        } else if (q.type === 'true_false') {
          const isTrue = q.correctBoolean !== false;
          bodyHtml = `
            <div class="space-y-2.5 pt-1">
              <div class="text-xs font-medium text-stone-600">اضغط الدائرة لتحديد الإجابة الصحيحة</div>
              <div class="grid grid-cols-2 gap-2.5 max-w-sm">
                <button type="button" class="btn-q-tf-opt min-h-[44px] px-3 py-2 rounded-xl border ${isTrue ? 'border-emerald-600/70 bg-white text-slate-900 font-bold' : 'border-stone-300 bg-white text-slate-700 font-medium hover:border-blue-900'} flex items-center gap-2.5 cursor-pointer transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-q-idx="${idx}" data-tf-val="true" aria-pressed="${isTrue ? 'true' : 'false'}">
                  <span class="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${isTrue ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-300 bg-white text-transparent'}">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>
                  </span>
                  <span class="text-xs sm:text-sm">صح</span>
                </button>
                <button type="button" class="btn-q-tf-opt min-h-[44px] px-3 py-2 rounded-xl border ${!isTrue ? 'border-emerald-600/70 bg-white text-slate-900 font-bold' : 'border-stone-300 bg-white text-slate-700 font-medium hover:border-blue-900'} flex items-center gap-2.5 cursor-pointer transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-q-idx="${idx}" data-tf-val="false" aria-pressed="${!isTrue ? 'true' : 'false'}">
                  <span class="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${!isTrue ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-stone-300 bg-white text-transparent'}">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg>
                  </span>
                  <span class="text-xs sm:text-sm">خطأ</span>
                </button>
              </div>
            </div>
          `;
        } else {
          bodyHtml = `
            <div class="space-y-2 pt-1">
              <div class="text-xs text-stone-500">يُصحّح السؤال المقالي يدوياً بعد التسليم.</div>
              <textarea class="q-model-input w-full px-3.5 py-2.5 rounded-xl border border-stone-300 bg-stone-50/50 text-xs sm:text-sm text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" rows="2" data-q-idx="${idx}" placeholder="الإجابة النموذجية أو معيار التصحيح (اختياري)">${Utils.escapeHtml(q.modelAnswer || '')}</textarea>
            </div>
          `;
        }

        return `
          <div class="exam-q-card bg-white rounded-2xl border border-blue-900/25 p-4 sm:p-5 space-y-3 shadow-2xs" data-q-idx="${idx}">
            <!-- Question Card Header: سؤال N · النوع | الدرجة + ⋮ -->
            <div class="flex items-center justify-between gap-2 pb-2.5 border-b border-stone-100">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="text-xs sm:text-sm font-black text-blue-900 tabular-nums whitespace-nowrap">سؤال ${idx + 1}</span>
                <span class="text-stone-300" aria-hidden="true">·</span>
                <select class="q-type-select min-h-[36px] px-2 py-1 rounded-lg bg-stone-100/80 border border-stone-200 text-xs font-bold text-slate-800 cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-blue-900" data-q-idx="${idx}" aria-label="نوع السؤال">
                  <option value="mcq" ${q.type === 'mcq' ? 'selected' : ''}>اختيارات</option>
                  <option value="true_false" ${q.type === 'true_false' ? 'selected' : ''}>صح أو خطأ</option>
                  <option value="essay" ${q.type === 'essay' ? 'selected' : ''}>مقالي</option>
                </select>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                <label class="flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-stone-50 border border-stone-200 px-2.5 py-1 rounded-xl">
                  <span>الدرجة</span>
                  <input type="number" min="0.5" max="500" step="0.5" class="q-points-input w-12 text-center font-mono tabular-nums font-black text-blue-900 bg-transparent rounded focus:outline-hidden focus:ring-2 focus:ring-blue-900" data-q-idx="${idx}" value="${qPoints}" />
                </label>

                <div class="relative q-menu-wrap">
                  <button type="button" class="btn-q-more w-9 h-9 rounded-xl text-stone-600 hover:text-blue-900 hover:bg-stone-100 flex items-center justify-center cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" data-q-idx="${idx}" aria-label="خيارات السؤال" aria-haspopup="menu">
                    <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="12" cy="18.5" r="1.75"/></svg>
                  </button>
                  <div class="q-more-menu hidden absolute left-0 top-full mt-1.5 w-44 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white border border-stone-200 shadow-xl py-1 z-50" role="menu">
                    <button type="button" class="btn-q-up w-full min-h-[40px] px-3.5 py-2 text-right text-xs font-bold text-slate-700 hover:bg-stone-50 disabled:opacity-35 cursor-pointer flex items-center gap-2" data-q-idx="${idx}" ${idx === 0 ? 'disabled' : ''}>
                      <span>↑</span><span>نقل لأعلى</span>
                    </button>
                    <button type="button" class="btn-q-down w-full min-h-[40px] px-3.5 py-2 text-right text-xs font-bold text-slate-700 hover:bg-stone-50 disabled:opacity-35 cursor-pointer flex items-center gap-2" data-q-idx="${idx}" ${idx === draft.questions.length - 1 ? 'disabled' : ''}>
                      <span>↓</span><span>نقل لأسفل</span>
                    </button>
                    <button type="button" class="btn-q-dup w-full min-h-[40px] px-3.5 py-2 text-right text-xs font-bold text-slate-700 hover:bg-stone-50 cursor-pointer flex items-center gap-2" data-q-idx="${idx}">
                      <span>⧉</span><span>تكرار</span>
                    </button>
                    <div class="my-1 border-t border-stone-100"></div>
                    <button type="button" class="btn-q-delete w-full min-h-[40px] px-3.5 py-2 text-right text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer flex items-center gap-2" data-q-idx="${idx}">
                      <span>✕</span><span>حذف</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div>
              <textarea class="q-text-input w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-medium text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" rows="2" data-q-idx="${idx}" placeholder="اكتب نص السؤال هنا...">${Utils.escapeHtml(q.text || '')}</textarea>
            </div>

            ${bodyHtml}
          </div>
        `;
      }).join('');
    };

    bodyEl.innerHTML = `
      <div class="pb-24">
        <!-- Focused 1-Line Sticky Editor Top Bar -->
        <header class="sticky top-0 z-30 -mx-3 sm:-mx-6 md:-mx-8 -mt-4 sm:-mt-6 px-3 sm:px-6 md:px-8 h-14 bg-white/95 backdrop-blur-md border-b border-stone-200 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1 min-w-0">
            <button type="button" id="btn-editor-back" class="h-10 w-10 flex items-center justify-center rounded-xl text-slate-700 hover:text-blue-900 hover:bg-stone-100 active:scale-95 transition-colors cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" aria-label="العودة لقائمة الاختبارات">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7"/></svg>
            </button>
            <h1 class="text-sm sm:text-base font-black text-slate-900 truncate whitespace-nowrap">
              ${draft.id ? 'تعديل اختبار' : 'اختبار جديد'}
            </h1>
            <span id="editor-autosave-status" class="text-[11px] font-bold text-stone-500 whitespace-nowrap shrink-0 mr-1.5">${this._lastSavedLabel}</span>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" id="btn-editor-preview" class="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-blue-900 font-bold text-xs whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900">
              معاينة كطالب
            </button>

            <div class="relative" id="editor-header-more-wrap">
              <button type="button" id="btn-editor-header-more" class="w-10 h-10 flex items-center justify-center rounded-xl text-slate-700 hover:text-blue-900 hover:bg-stone-100 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" aria-label="المزيد" aria-haspopup="menu" aria-expanded="false">
                <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="1.75"/><circle cx="12" cy="12" r="1.75"/><circle cx="12" cy="18.5" r="1.75"/></svg>
              </button>
              <div id="editor-header-more-menu" role="menu" class="hidden absolute left-0 mt-1.5 w-56 rounded-2xl bg-white border border-stone-200 shadow-xl py-1.5 z-50">
                <button type="button" id="btn-editor-menu-sync" role="menuitem" class="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 text-right text-xs font-bold text-slate-800 hover:bg-stone-50 cursor-pointer">
                  <span class="flex items-center gap-2">
                    <svg id="editor-sync-icon" class="w-4 h-4 text-blue-900 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                    <span>مزامنة البيانات</span>
                  </span>
                  <span class="text-[11px] text-stone-500">متصل</span>
                </button>
                <div class="my-1 border-t border-stone-100"></div>
                <button type="button" id="btn-editor-menu-clear-draft" role="menuitem" class="w-full min-h-[44px] px-3.5 py-2 flex items-center gap-2 text-right text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer">
                  <span>✕</span>
                  <span>مسح المسودة وإعادة البدء</span>
                </button>
              </div>
            </div>
          </div>
        </header>

        <!-- Main Editor Vertical Flow (No internal scroll container) -->
        <div class="max-w-3xl mx-auto pt-4 space-y-5">
          <!-- 1 & 2. Exam Title & Collapsible Instructions -->
          <section class="bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 space-y-3">
            <div>
              <label for="exam-title-input" class="block text-xs font-bold text-slate-700 mb-1.5">عنوان الاختبار</label>
              <input type="text" id="exam-title-input" value="${Utils.escapeHtml(draft.title || '')}" placeholder="مثال: اختبار التكاليف الأول" class="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm sm:text-base font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" />
            </div>

            <div id="exam-desc-collapsed" class="${this._editorDescExpanded ? 'hidden' : ''}">
              <button type="button" id="btn-expand-desc" class="min-h-[38px] text-xs font-bold text-blue-900 hover:underline flex items-center gap-1 cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900 rounded-lg px-1">
                <span>+ إضافة تعليمات</span>
              </button>
            </div>

            <div id="exam-desc-expanded" class="${this._editorDescExpanded ? '' : 'hidden'} space-y-1.5">
              <div class="flex items-center justify-between">
                <label for="exam-desc-input" class="block text-xs font-bold text-slate-700">تعليمات للطلاب (اختياري)</label>
                <button type="button" id="btn-collapse-desc" class="text-[11px] font-bold text-stone-500 hover:text-slate-900 cursor-pointer">طي</button>
              </div>
              <textarea id="exam-desc-input" rows="2" placeholder="أدخل تعليمات الاختبار أو المنهج المقرر..." class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-xs sm:text-sm text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900">${Utils.escapeHtml(draft.description || '')}</textarea>
            </div>
          </section>

          <!-- 3. Questions Builder List -->
          <section class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 px-1">
              <div>
                <h2 class="text-sm sm:text-base font-black text-slate-900">الأسئلة</h2>
                <div id="questions-type-breakdown" class="text-[11px] font-medium text-stone-500 tabular-nums mt-0.5">
                  اختيارات: ${mcqCount} · صح أو خطأ: ${tfCount} · مقالي: ${essayCount}
                </div>
              </div>
              <span class="text-xs font-bold text-stone-500 tabular-nums" id="questions-count-label">${draft.questions.length} سؤال · ${totalPoints} درجة</span>
            </div>

            <div id="exam-questions-list" class="space-y-2.5">
              ${renderQuestionsHtml()}
            </div>

            <!-- Single "+ إضافة سؤال" Button with Type Picker Popover -->
            <div class="relative flex justify-center pt-1" id="add-question-wrap">
              <button type="button" id="btn-add-question-trigger" class="w-full min-h-[46px] px-4 py-2.5 rounded-2xl border border-dashed border-blue-900/40 bg-white hover:bg-stone-50 text-blue-900 text-xs sm:text-sm font-black cursor-pointer transition-colors flex items-center justify-center gap-1.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" aria-haspopup="menu" aria-expanded="false">
                <span>+ إضافة سؤال</span>
              </button>

              <div id="add-question-menu" role="menu" class="hidden absolute bottom-full mb-2 w-64 rounded-2xl bg-white border border-stone-200 shadow-xl py-1.5 z-30">
                <button type="button" data-add-q="mcq" role="menuitem" class="btn-add-question w-full min-h-[44px] px-4 py-2.5 text-right flex items-center justify-between hover:bg-stone-50 cursor-pointer">
                  <span class="text-xs sm:text-sm font-bold text-slate-900">اختيارات</span>
                  <span class="text-[11px] text-stone-500">تصحيح تلقائي</span>
                </button>
                <button type="button" data-add-q="true_false" role="menuitem" class="btn-add-question w-full min-h-[44px] px-4 py-2.5 text-right flex items-center justify-between hover:bg-stone-50 cursor-pointer border-t border-stone-100">
                  <span class="text-xs sm:text-sm font-bold text-slate-900">صح أو خطأ</span>
                  <span class="text-[11px] text-stone-500">تصحيح تلقائي</span>
                </button>
                <button type="button" data-add-q="essay" role="menuitem" class="btn-add-question w-full min-h-[44px] px-4 py-2.5 text-right flex items-center justify-between hover:bg-stone-50 cursor-pointer border-t border-stone-100">
                  <span class="text-xs sm:text-sm font-bold text-slate-900">مقالي</span>
                  <span class="text-[11px] text-stone-500">تصحيح يدوي</span>
                </button>
              </div>
            </div>
          </section>

          <!-- 4. Collapsible Exam Settings Section (Collapsed by default, frameless rows with hairline dividers) -->
          <section class="bg-white rounded-2xl border border-stone-200 overflow-hidden">
            <button type="button" id="btn-toggle-exam-settings" class="w-full min-h-[52px] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-stone-50 transition-colors cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" aria-expanded="${this._editorSettingsExpanded ? 'true' : 'false'}">
              <span class="text-sm sm:text-base font-black text-slate-900">إعدادات الاختبار</span>
              <svg id="exam-settings-chevron" class="w-5 h-5 text-stone-500 transition-transform ${this._editorSettingsExpanded ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"/></svg>
            </button>

            <div id="exam-settings-body" class="${this._editorSettingsExpanded ? '' : 'hidden'} border-t border-stone-200 divide-y divide-stone-200 px-4 sm:px-5">
              <!-- Row 1: المؤقت -->
              <div class="py-3.5 space-y-3">
                <div class="flex items-center justify-between gap-3">
                  <div>
                    <div class="text-xs sm:text-sm font-bold text-slate-900">المؤقت</div>
                    <div class="text-[11px] text-stone-500">تسليم تلقائي عند انتهاء الوقت</div>
                  </div>
                  <label class="relative inline-flex items-center cursor-pointer shrink-0">
                    <input type="checkbox" id="exam-timer-toggle" class="sr-only peer" ${timerOn ? 'checked' : ''} />
                    <span class="w-11 h-6 bg-stone-300 rounded-full peer peer-checked:bg-blue-900 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-900 transition-colors after:content-[''] after:absolute after:top-0.5 after:right-0.5 after:w-5 after:h-5 after:bg-white after:rounded-full after:transition-transform peer-checked:after:-translate-x-5"></span>
                  </label>
                </div>
                <div id="exam-timer-input-wrap" class="${timerOn ? '' : 'hidden'} flex items-center gap-2 flex-wrap pt-1">
                  <input type="number" id="exam-timer-minutes" min="1" max="300" value="${timerOn ? Number(draft.timerMinutes) : 20}" class="w-20 min-h-[40px] px-2.5 py-1.5 rounded-xl border border-stone-300 bg-white text-sm font-black text-center tabular-nums focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" />
                  <span class="text-xs font-bold text-slate-700">دقيقة</span>
                  <div class="flex items-center gap-1.5 mr-auto">
                    ${[10, 15, 30, 45].map(m => `<button type="button" class="btn-timer-preset min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-300 bg-white hover:border-blue-900 hover:text-blue-900 text-xs font-bold text-slate-700 cursor-pointer tabular-nums" data-mins="${m}">${m}د</button>`).join('')}
                  </div>
                </div>
              </div>

              <!-- Row 2: إغلاق بكلمة سر -->
              <div class="py-3.5 space-y-3">
                <div class="flex items-center justify-between gap-3">
                  <div>
                    <div class="text-xs sm:text-sm font-bold text-slate-900">إغلاق بكلمة سر</div>
                    <div class="text-[11px] text-stone-500">لا يفتح للطلاب إلا بعد إدخال كلمة السر</div>
                  </div>
                  <label class="relative inline-flex items-center cursor-pointer shrink-0">
                    <input type="checkbox" id="exam-pwd-toggle" class="sr-only peer" ${draft.passwordEnabled ? 'checked' : ''} />
                    <span class="w-11 h-6 bg-stone-300 rounded-full peer peer-checked:bg-blue-900 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-900 transition-colors after:content-[''] after:absolute after:top-0.5 after:right-0.5 after:w-5 after:h-5 after:bg-white after:rounded-full after:transition-transform peer-checked:after:-translate-x-5"></span>
                  </label>
                </div>
                <div id="exam-pwd-input-wrap" class="${draft.passwordEnabled ? '' : 'hidden'} pt-1">
                  <input type="text" id="exam-pwd-input" value="${Utils.escapeHtml(draft.accessPassword || '')}" placeholder="أدخل كلمة السر المحددة للاختبار" class="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-xs sm:text-sm font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" />
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- Fixed Bottom Action Bar -->
        <div class="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-stone-200 px-3 sm:px-6 py-2.5 bottom-nav-safe shadow-lg">
          <div class="max-w-3xl mx-auto flex items-center justify-between gap-2.5">
            <div id="editor-bottom-summary" class="text-xs sm:text-sm font-bold text-slate-700 tabular-nums whitespace-nowrap">
              ${draft.questions.length} سؤال · ${totalPoints} درجة
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <button type="button" id="btn-editor-save-draft" class="min-h-[42px] px-3.5 sm:px-4 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 active:scale-[0.98] text-slate-800 text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap transition-all focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900">
                حفظ مسودة
              </button>
              <button type="button" id="btn-editor-publish" class="min-h-[42px] px-5 sm:px-6 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 active:scale-[0.98] text-white text-xs sm:text-sm font-black shadow-xs cursor-pointer whitespace-nowrap transition-all focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900">
                نشر
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const closeAllMenus = () => {
      bodyEl.querySelector('#editor-header-more-menu')?.classList.add('hidden');
      bodyEl.querySelector('#btn-editor-header-more')?.setAttribute('aria-expanded', 'false');
      bodyEl.querySelector('#add-question-menu')?.classList.add('hidden');
      bodyEl.querySelector('#btn-add-question-trigger')?.setAttribute('aria-expanded', 'false');
      bodyEl.querySelectorAll('.q-more-menu').forEach(m => m.classList.add('hidden'));
      bodyEl.querySelectorAll('.q-menu-wrap').forEach(w => w.classList.remove('z-50'));
    };

    if (this._editorDocClickHandler) {
      document.removeEventListener('click', this._editorDocClickHandler);
    }
    this._editorDocClickHandler = (e) => {
      if (!e.target.closest('#editor-header-more-wrap') && !e.target.closest('#add-question-wrap') && !e.target.closest('.q-menu-wrap')) {
        closeAllMenus();
      }
    };
    document.addEventListener('click', this._editorDocClickHandler);

    const refreshSummaryOnly = () => {
      const pts = Math.round(draft.questions.reduce((s, q) => s + (Number(q.points) || 0), 0) * 100) / 100;
      const summary = `${draft.questions.length} سؤال · ${pts} درجة`;
      const el1 = bodyEl.querySelector('#questions-count-label');
      const el2 = bodyEl.querySelector('#editor-bottom-summary');
      const breakdownEl = bodyEl.querySelector('#questions-type-breakdown');
      if (el1) el1.textContent = summary;
      if (el2) el2.textContent = summary;
      if (breakdownEl) {
        const mcqs = draft.questions.filter(q => q.type === 'mcq').length;
        const tfs = draft.questions.filter(q => q.type === 'true_false').length;
        const essays = draft.questions.filter(q => q.type === 'essay').length;
        breakdownEl.textContent = `اختيارات: ${mcqs} · صح أو خطأ: ${tfs} · مقالي: ${essays}`;
      }
    };

    const syncTopFields = () => {
      draft.title = bodyEl.querySelector('#exam-title-input')?.value || '';
      draft.description = bodyEl.querySelector('#exam-desc-input')?.value || '';
      const timerOnNow = Boolean(bodyEl.querySelector('#exam-timer-toggle')?.checked);
      draft.timerMinutes = timerOnNow ? Math.max(1, Number(bodyEl.querySelector('#exam-timer-minutes')?.value || 20)) : 0;
      draft.passwordEnabled = Boolean(bodyEl.querySelector('#exam-pwd-toggle')?.checked);
      draft.accessPassword = draft.passwordEnabled ? (bodyEl.querySelector('#exam-pwd-input')?.value || '') : '';
      draft.showResultToStudent = false;
    };

    const rerenderQuestions = () => {
      const listEl = bodyEl.querySelector('#exam-questions-list');
      if (listEl) {
        listEl.innerHTML = renderQuestionsHtml();
        wireQuestionListeners();
      }
      refreshSummaryOnly();
      scheduleAutosave();
    };

    const wireQuestionListeners = () => {
      bodyEl.querySelectorAll('.btn-expand-question').forEach(btn => {
        btn.addEventListener('click', () => {
          this._activeQuestionIdx = Number(btn.dataset.qIdx);
          rerenderQuestions();
        });
      });

      bodyEl.querySelectorAll('.q-text-input').forEach(el => {
        el.addEventListener('input', () => {
          const idx = Number(el.dataset.qIdx);
          if (draft.questions[idx]) {
            draft.questions[idx].text = el.value;
            scheduleAutosave();
          }
        });
      });

      bodyEl.querySelectorAll('.q-points-input').forEach(el => {
        el.addEventListener('input', () => {
          const idx = Number(el.dataset.qIdx);
          if (draft.questions[idx]) {
            draft.questions[idx].points = Math.max(0.5, Number(el.value) || 0.5);
            refreshSummaryOnly();
            scheduleAutosave();
          }
        });
      });

      bodyEl.querySelectorAll('.q-type-select').forEach(el => {
        el.addEventListener('change', () => {
          const idx = Number(el.dataset.qIdx);
          const q = draft.questions[idx];
          if (!q) return;
          const nextType = el.value;
          q.type = nextType;
          if (nextType === 'mcq' && (!Array.isArray(q.options) || q.options.length < 2)) {
            q.options = ['', '', '', ''];
            q.correctOptionIndex = 0;
          } else if (nextType === 'true_false') {
            q.correctBoolean = q.correctBoolean !== false;
          } else if (nextType === 'essay') {
            q.modelAnswer = q.modelAnswer || '';
          }
          rerenderQuestions();
        });
      });

      bodyEl.querySelectorAll('.q-opt-input').forEach(el => {
        el.addEventListener('input', () => {
          const qIdx = Number(el.dataset.qIdx);
          const oIdx = Number(el.dataset.optIdx);
          if (draft.questions[qIdx]?.options) {
            draft.questions[qIdx].options[oIdx] = el.value;
            scheduleAutosave();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-mark-correct').forEach(btn => {
        btn.addEventListener('click', () => {
          const qIdx = Number(btn.dataset.qIdx);
          const oIdx = Number(btn.dataset.optIdx);
          if (draft.questions[qIdx]) {
            draft.questions[qIdx].correctOptionIndex = oIdx;
            rerenderQuestions();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-add-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          const qIdx = Number(btn.dataset.qIdx);
          const q = draft.questions[qIdx];
          if (q && Array.isArray(q.options) && q.options.length < 6) {
            q.options.push('');
            rerenderQuestions();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-del-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          const qIdx = Number(btn.dataset.qIdx);
          const oIdx = Number(btn.dataset.optIdx);
          const q = draft.questions[qIdx];
          if (q && Array.isArray(q.options) && q.options.length > 2) {
            q.options.splice(oIdx, 1);
            if (q.correctOptionIndex >= q.options.length) q.correctOptionIndex = 0;
            rerenderQuestions();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-tf-opt').forEach(btn => {
        btn.addEventListener('click', () => {
          const qIdx = Number(btn.dataset.qIdx);
          if (draft.questions[qIdx]) {
            draft.questions[qIdx].correctBoolean = btn.dataset.tfVal === 'true';
            rerenderQuestions();
          }
        });
      });

      bodyEl.querySelectorAll('.q-model-input').forEach(el => {
        el.addEventListener('input', () => {
          const qIdx = Number(el.dataset.qIdx);
          if (draft.questions[qIdx]) {
            draft.questions[qIdx].modelAnswer = el.value;
            scheduleAutosave();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-more').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const wrap = btn.closest('.q-menu-wrap');
          const menu = wrap?.querySelector('.q-more-menu');
          if (!menu) return;
          const willOpen = menu.classList.contains('hidden');
          closeAllMenus();
          if (willOpen) {
            wrap.classList.add('z-50');
            this._positionFloatingMenu(menu, btn);
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-up').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.qIdx);
          closeAllMenus();
          if (idx > 0) {
            [draft.questions[idx - 1], draft.questions[idx]] = [draft.questions[idx], draft.questions[idx - 1]];
            this._activeQuestionIdx = idx - 1;
            rerenderQuestions();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-down').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.qIdx);
          closeAllMenus();
          if (idx < draft.questions.length - 1) {
            [draft.questions[idx + 1], draft.questions[idx]] = [draft.questions[idx], draft.questions[idx + 1]];
            this._activeQuestionIdx = idx + 1;
            rerenderQuestions();
          }
        });
      });

      bodyEl.querySelectorAll('.btn-q-dup').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.qIdx);
          closeAllMenus();
          const orig = draft.questions[idx];
          if (!orig) return;
          const clone = JSON.parse(JSON.stringify(orig));
          clone.id = `q_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`;
          draft.questions.splice(idx + 1, 0, clone);
          this._activeQuestionIdx = idx + 1;
          rerenderQuestions();
        });
      });

      bodyEl.querySelectorAll('.btn-q-delete').forEach(btn => {
        btn.addEventListener('click', async () => {
          const idx = Number(btn.dataset.qIdx);
          closeAllMenus();
          const ok = await Utils.confirm(
            `هل تريد حذف السؤال رقم ${idx + 1}؟`,
            'تأكيد الحذف',
            { confirmText: 'حذف', variant: 'danger' }
          );
          if (!ok) return;
          draft.questions.splice(idx, 1);
          this._activeQuestionIdx = Math.max(0, Math.min(idx, draft.questions.length - 1));
          rerenderQuestions();
        });
      });
    };

    wireQuestionListeners();

    // Header actions
    bodyEl.querySelector('#btn-editor-back')?.addEventListener('click', () => {
      syncTopFields();
      this._saveLocalEditorDraft(draft);
      this.editingExam = null;
      this._previewingExam = false;
      this.renderSupervisorPortal(rootContainer, currentUser);
    });

    bodyEl.querySelector('#btn-editor-preview')?.addEventListener('click', () => {
      syncTopFields();
      this._saveLocalEditorDraft(draft);
      this._previewingExam = true;
      this._previewAnswers = {};
      this._previewSubmittedResult = null;
      this.renderSupervisorPortal(rootContainer, currentUser);
    });

    bodyEl.querySelector('#btn-editor-header-more')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = bodyEl.querySelector('#editor-header-more-menu');
      const btn = e.currentTarget;
      if (!menu) return;
      const willOpen = menu.classList.contains('hidden');
      closeAllMenus();
      menu.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    bodyEl.querySelector('#btn-editor-menu-sync')?.addEventListener('click', async () => {
      const icon = bodyEl.querySelector('#editor-sync-icon');
      icon?.classList.add('animate-spin');
      window.dispatchEvent(new CustomEvent('app-sync-status', { detail: { status: 'syncing' } }));
      try {
        await Promise.all([
          ExamService.getExams({ publishedOnly: false }),
          UserService.getStudents()
        ]);
        window.dispatchEvent(new CustomEvent('app-sync-status', { detail: { status: 'synced', lastSyncTime: new Date().toISOString() } }));
        Utils.showToast('✓ تمت مزامنة البيانات بنجاح', 'success', 2000);
      } catch (err) {
        window.dispatchEvent(new CustomEvent('app-sync-status', { detail: { status: 'error' } }));
        Utils.showToast(err.message || 'تعذر المزامنة', 'error');
      } finally {
        icon?.classList.remove('animate-spin');
        closeAllMenus();
      }
    });

    bodyEl.querySelector('#btn-editor-menu-clear-draft')?.addEventListener('click', async () => {
      closeAllMenus();
      const ok = await Utils.confirm(
        'سيتم مسح المسودة الحالية والبدء بصفحة اختبار فارغة.',
        'مسح المسودة',
        { confirmText: 'مسح والبدء من جديد', variant: 'danger' }
      );
      if (!ok) return;
      this._clearLocalEditorDraft(draft.id);
      this.editingExam = this._createEmptyExamDraft();
      this._activeQuestionIdx = 0;
      this._editorDescExpanded = false;
      this._editorSettingsExpanded = false;
      this.renderSupervisorPortal(rootContainer, currentUser);
    });

    // Title & Collapsible Instructions listeners
    bodyEl.querySelector('#exam-title-input')?.addEventListener('input', () => {
      syncTopFields();
      scheduleAutosave();
    });

    bodyEl.querySelector('#exam-desc-input')?.addEventListener('input', () => {
      syncTopFields();
      scheduleAutosave();
    });

    bodyEl.querySelector('#btn-expand-desc')?.addEventListener('click', () => {
      this._editorDescExpanded = true;
      bodyEl.querySelector('#exam-desc-collapsed')?.classList.add('hidden');
      bodyEl.querySelector('#exam-desc-expanded')?.classList.remove('hidden');
      bodyEl.querySelector('#exam-desc-input')?.focus();
    });

    bodyEl.querySelector('#btn-collapse-desc')?.addEventListener('click', () => {
      this._editorDescExpanded = false;
      bodyEl.querySelector('#exam-desc-expanded')?.classList.add('hidden');
      bodyEl.querySelector('#exam-desc-collapsed')?.classList.remove('hidden');
    });

    // Collapsible Exam Settings
    bodyEl.querySelector('#btn-toggle-exam-settings')?.addEventListener('click', () => {
      this._editorSettingsExpanded = !this._editorSettingsExpanded;
      const body = bodyEl.querySelector('#exam-settings-body');
      const chev = bodyEl.querySelector('#exam-settings-chevron');
      const btn = bodyEl.querySelector('#btn-toggle-exam-settings');
      body?.classList.toggle('hidden', !this._editorSettingsExpanded);
      chev?.classList.toggle('rotate-180', this._editorSettingsExpanded);
      btn?.setAttribute('aria-expanded', this._editorSettingsExpanded ? 'true' : 'false');
    });

    bodyEl.querySelector('#exam-timer-toggle')?.addEventListener('change', (e) => {
      bodyEl.querySelector('#exam-timer-input-wrap')?.classList.toggle('hidden', !e.target.checked);
      syncTopFields();
      scheduleAutosave();
    });
    bodyEl.querySelector('#exam-timer-minutes')?.addEventListener('input', () => {
      syncTopFields();
      scheduleAutosave();
    });
    bodyEl.querySelectorAll('.btn-timer-preset').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = bodyEl.querySelector('#exam-timer-minutes');
        if (input) input.value = btn.dataset.mins;
        syncTopFields();
        scheduleAutosave();
      });
    });

    bodyEl.querySelector('#exam-pwd-toggle')?.addEventListener('change', (e) => {
      bodyEl.querySelector('#exam-pwd-input-wrap')?.classList.toggle('hidden', !e.target.checked);
      syncTopFields();
      scheduleAutosave();
    });
    bodyEl.querySelector('#exam-pwd-input')?.addEventListener('input', () => {
      syncTopFields();
      scheduleAutosave();
    });

    // Single "+ إضافة سؤال" button + menu
    bodyEl.querySelector('#btn-add-question-trigger')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = bodyEl.querySelector('#add-question-menu');
      const btn = e.currentTarget;
      if (!menu) return;
      const willOpen = menu.classList.contains('hidden');
      closeAllMenus();
      menu.classList.toggle('hidden', !willOpen);
      btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    bodyEl.querySelectorAll('.btn-add-question').forEach(btn => {
      btn.addEventListener('click', () => {
        closeAllMenus();
        syncTopFields();
        const type = btn.dataset.addQ;
        const qObj = {
          id: `q_${Date.now()}_${draft.questions.length}`,
          type,
          text: '',
          points: type === 'essay' ? 5 : 2
        };
        if (type === 'mcq') {
          qObj.options = ['', '', '', ''];
          qObj.correctOptionIndex = 0;
        } else if (type === 'true_false') {
          qObj.correctBoolean = true;
        } else {
          qObj.modelAnswer = '';
        }
        draft.questions.push(qObj);
        this._activeQuestionIdx = draft.questions.length - 1;
        rerenderQuestions();
      });
    });

    // Cloud Save: Draft vs Publish
    const handleSaveExam = async (publishNow) => {
      syncTopFields();
      if (!draft.title.trim()) {
        Utils.showToast('يرجى كتابة عنوان الاختبار أولاً', 'warning');
        bodyEl.querySelector('#exam-title-input')?.focus();
        return;
      }

      if (publishNow) {
        if (draft.questions.length === 0) {
          Utils.showToast('يرجى إضافة سؤال واحد على الأقل قبل النشر', 'warning');
          return;
        }
        for (let i = 0; i < draft.questions.length; i++) {
          const q = draft.questions[i];
          if (!String(q.text || '').trim()) {
            this._activeQuestionIdx = i;
            rerenderQuestions();
            Utils.showToast(`يرجى كتابة نص السؤال رقم ${i + 1}`, 'warning');
            return;
          }
          if (q.type === 'mcq') {
            const validOpts = (q.options || []).filter(o => String(o || '').trim());
            if (validOpts.length < 2) {
              this._activeQuestionIdx = i;
              rerenderQuestions();
              Utils.showToast(`يرجى كتابة خيارين على الأقل للسؤال رقم ${i + 1}`, 'warning');
              return;
            }
          }
        }
      }

      if (draft.passwordEnabled && !String(draft.accessPassword || '').trim()) {
        this._editorSettingsExpanded = true;
        bodyEl.querySelector('#exam-settings-body')?.classList.remove('hidden');
        bodyEl.querySelector('#exam-settings-chevron')?.classList.add('rotate-180');
        bodyEl.querySelector('#exam-pwd-input')?.focus();
        Utils.showToast('يرجى إدخال كلمة سر الاختبار عند تفعيل القفل', 'warning');
        return;
      }

      const bDraft = bodyEl.querySelector('#btn-editor-save-draft');
      const bPub = bodyEl.querySelector('#btn-editor-publish');
      if (bDraft) bDraft.disabled = true;
      if (bPub) bPub.disabled = true;

      try {
        const previousId = draft.id;
        const saved = await ExamService.saveExam({
          ...draft,
          isPublished: Boolean(publishNow),
          createdBy: draft.createdBy || currentUser?.id
        });
        this._clearLocalEditorDraft(previousId);

        if (publishNow) {
          this.editingExam = null;
          this._previewingExam = false;
          Utils.showToast('تم نشر الاختبار للطلاب بنجاح ✓', 'success');
          await this.renderSupervisorPortal(rootContainer, currentUser);
        } else {
          Object.assign(draft, JSON.parse(JSON.stringify(saved)));
          this.editingExam = draft;
          this._lastSavedLabel = 'تم حفظ المسودة ✓';
          const statusEl = bodyEl.querySelector('#editor-autosave-status');
          if (statusEl) statusEl.textContent = 'تم حفظ المسودة ✓';
          const h1El = bodyEl.querySelector('header h1');
          if (h1El && draft.id) h1El.textContent = 'تعديل اختبار';
          Utils.showToast('تم حفظ المسودة بنجاح ✓', 'success');
          if (bDraft) bDraft.disabled = false;
          if (bPub) bPub.disabled = false;
        }
      } catch (err) {
        Utils.showToast(err.message || 'حدث خطأ أثناء حفظ الاختبار', 'error');
        if (bDraft) bDraft.disabled = false;
        if (bPub) bPub.disabled = false;
      }
    };

    bodyEl.querySelector('#btn-editor-save-draft')?.addEventListener('click', () => handleSaveExam(false));
    bodyEl.querySelector('#btn-editor-publish')?.addEventListener('click', () => handleSaveExam(true));
  },

  /**
   * Full-page Student Preview inside Exam Editor (zero internal scroll containers)
   */
  renderExamStudentPreview(bodyEl, rootContainer, currentUser) {
    const draft = this.editingExam;
    if (!draft) return;

    const questions = Array.isArray(draft.questions) ? draft.questions : [];
    const totalPoints = Math.round(questions.reduce((s, q) => s + (Number(q.points) || 0), 0) * 100) / 100;
    const answers = this._previewAnswers || {};
    const previewResult = this._previewSubmittedResult;

    const backToEdit = () => {
      this._previewingExam = false;
      this._previewSubmittedResult = null;
      this.renderSupervisorPortal(rootContainer, currentUser);
    };

    if (previewResult) {
      bodyEl.innerHTML = `
        <div class="pb-12">
          <header class="sticky top-0 z-30 -mx-3 sm:-mx-6 md:-mx-8 -mt-4 sm:-mt-6 px-3 sm:px-6 md:px-8 h-14 bg-white/95 backdrop-blur-md border-b border-stone-200 flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <button type="button" id="btn-preview-back-edit" class="h-10 w-10 flex items-center justify-center rounded-xl text-slate-700 hover:text-blue-900 hover:bg-stone-100 cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" aria-label="العودة للتعديل">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7"/></svg>
              </button>
              <h1 class="text-sm sm:text-base font-black text-slate-900 truncate whitespace-nowrap">معاينة ما بعد التسليم</h1>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <button type="button" id="btn-preview-retry" class="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-slate-800 font-bold text-xs whitespace-nowrap cursor-pointer">
                إعادة التجربة
              </button>
              <button type="button" id="btn-preview-return" class="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs whitespace-nowrap cursor-pointer">
                العودة للتعديل
              </button>
            </div>
          </header>

          <div class="max-w-2xl mx-auto pt-6 space-y-4">
            <section class="bg-white rounded-3xl border border-stone-200 p-6 sm:p-8 text-center space-y-3 shadow-2xs">
              <div class="w-12 h-12 mx-auto rounded-full bg-emerald-600 text-white flex items-center justify-center">
                <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6" d="M5 13l4 4L19 7"/></svg>
              </div>
              <h2 class="text-lg sm:text-xl font-black text-slate-900">تم تسليم الاختبار بنجاح</h2>
              <p class="text-xs sm:text-sm text-stone-600 leading-relaxed">
                هذا هو ما يظهر للطالب بعد التسليم: تأكيد التسليم فقط، دون عرض الدرجة أو الإجابات الصحيحة.
              </p>
              <div class="text-xs text-stone-500 pt-2 border-t border-stone-100">
                تظهر نتائج التصحيح التلقائي والدرجات للمشرف فقط في تبويب «ترتيب الطلاب والتصحيح».
              </div>
            </section>
          </div>
        </div>
      `;

      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
      bodyEl.querySelector('#btn-preview-back-edit')?.addEventListener('click', backToEdit);
      bodyEl.querySelector('#btn-preview-return')?.addEventListener('click', backToEdit);
      bodyEl.querySelector('#btn-preview-retry')?.addEventListener('click', () => {
        this._previewSubmittedResult = null;
        this._previewAnswers = {};
        this.renderExamStudentPreview(bodyEl, rootContainer, currentUser);
      });
      return;
    }

    bodyEl.innerHTML = `
      <div class="pb-12">
        <!-- Sticky 1-Row Preview Header -->
        <header class="sticky top-0 z-30 -mx-3 sm:-mx-6 md:-mx-8 -mt-4 sm:-mt-6 px-3 sm:px-6 md:px-8 h-14 bg-white/95 backdrop-blur-md border-b border-stone-200 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <button type="button" id="btn-preview-back-edit" class="h-10 w-10 flex items-center justify-center rounded-xl text-slate-700 hover:text-blue-900 hover:bg-stone-100 cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900" aria-label="العودة للتعديل">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7"/></svg>
            </button>
            <h1 class="text-sm sm:text-base font-black text-slate-900 truncate whitespace-nowrap">معاينة كطالب</h1>
          </div>
          <button type="button" id="btn-preview-return" class="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs whitespace-nowrap cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-900">
            العودة للتعديل
          </button>
        </header>

        <div class="max-w-3xl mx-auto pt-4 space-y-4">
          <section class="bg-white rounded-2xl border border-stone-200 p-5 space-y-2">
            <div class="text-xs font-medium text-stone-500 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
              <span>${questions.length} سؤال</span>
              <span aria-hidden="true">·</span>
              <span>${totalPoints} درجة</span>
              <span aria-hidden="true">·</span>
              <span>${Number(draft.timerMinutes) > 0 ? `المؤقت: ${draft.timerMinutes} دقيقة` : 'بدون مؤقت'}</span>
              ${draft.passwordEnabled ? `<span aria-hidden="true">·</span><span>محمي بكلمة سر</span>` : ''}
            </div>
            <h2 class="text-lg sm:text-xl font-black text-slate-900">${Utils.escapeHtml(draft.title || 'اختبار بدون عنوان')}</h2>
            ${draft.description ? `<p class="text-xs sm:text-sm text-stone-600 leading-relaxed">${Utils.escapeHtml(draft.description)}</p>` : ''}
          </section>

          ${questions.length === 0 ? `
            <div class="p-8 bg-white rounded-2xl border border-stone-200 text-center text-xs sm:text-sm text-stone-500">
              لم تتم إضافة أي أسئلة للمعاينة بعد.
            </div>
          ` : questions.map((q, idx) => {
            const ans = answers[q.id];
            let inputHtml = '';
            if (q.type === 'mcq') {
              const opts = Array.isArray(q.options) ? q.options : [];
              inputHtml = `
                <div class="space-y-2 pt-2">
                  ${opts.map((opt, oIdx) => `
                    <label class="prev-mcq-label flex items-center gap-3 min-h-[46px] px-4 py-2.5 rounded-xl border cursor-pointer transition-colors ${ans === oIdx ? 'border-blue-900 bg-blue-50/50 text-blue-950 font-bold' : 'border-stone-200 bg-white hover:border-blue-900/50 text-slate-800'}" data-q-id="${Utils.escapeHtml(q.id)}">
                      <input type="radio" name="prev_ans_${Utils.escapeHtml(q.id)}" value="${oIdx}" class="prev-mcq-radio w-4 h-4 accent-blue-900 cursor-pointer shrink-0" data-q-id="${Utils.escapeHtml(q.id)}" ${ans === oIdx ? 'checked' : ''} />
                      <span class="text-sm leading-relaxed min-w-0 exam-text">${Utils.escapeHtml(opt || `الخيار ${oIdx + 1}`)}</span>
                    </label>
                  `).join('')}
                </div>
              `;
            } else if (q.type === 'true_false') {
              inputHtml = `
                <div class="grid grid-cols-2 gap-3 pt-2 max-w-sm">
                  <label class="prev-tf-label flex items-center justify-center gap-2 min-h-[46px] rounded-xl border cursor-pointer font-bold text-sm transition-colors ${ans === true ? 'border-blue-900 bg-blue-50/50 text-blue-950' : 'border-stone-200 bg-white text-slate-800'}" data-q-id="${Utils.escapeHtml(q.id)}">
                    <input type="radio" name="prev_ans_${Utils.escapeHtml(q.id)}" value="true" class="prev-tf-radio w-4 h-4 accent-blue-900 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" ${ans === true ? 'checked' : ''} />
                    <span>صح</span>
                  </label>
                  <label class="prev-tf-label flex items-center justify-center gap-2 min-h-[46px] rounded-xl border cursor-pointer font-bold text-sm transition-colors ${ans === false ? 'border-blue-900 bg-blue-50/50 text-blue-950' : 'border-stone-200 bg-white text-slate-800'}" data-q-id="${Utils.escapeHtml(q.id)}">
                    <input type="radio" name="prev_ans_${Utils.escapeHtml(q.id)}" value="false" class="prev-tf-radio w-4 h-4 accent-blue-900 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" ${ans === false ? 'checked' : ''} />
                    <span>خطأ</span>
                  </label>
                </div>
              `;
            } else {
              inputHtml = `
                <div class="pt-2">
                  <textarea rows="3" class="prev-essay-input w-full px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-900 focus:border-blue-900" data-q-id="${Utils.escapeHtml(q.id)}" placeholder="يكتب الطالب إجابته المقالية هنا...">${Utils.escapeHtml(String(ans || ''))}</textarea>
                </div>
              `;
            }
            return `
              <section class="bg-white rounded-2xl border border-stone-200 p-4 sm:p-5 space-y-2.5">
                <div class="flex items-center justify-between text-xs font-bold text-stone-500">
                  <span class="tabular-nums text-blue-900">السؤال ${idx + 1} · ${QUESTION_TYPE_LABELS[q.type] || ''}</span>
                  <span class="tabular-nums">${q.points} درجة</span>
                </div>
                <div class="text-sm sm:text-base font-bold text-slate-900 leading-relaxed exam-text">${Utils.escapeHtml(q.text || 'نص السؤال')}</div>
                ${inputHtml}
              </section>
            `;
          }).join('')}

          ${questions.length > 0 ? `
            <div class="bg-white rounded-2xl border border-stone-200 p-4 flex flex-wrap items-center justify-between gap-3">
              <div id="preview-grade-result" class="text-xs font-bold text-stone-600">يمكنك تجربة الإجابات ثم معاينة شاشة التسليم للطالب دون حفظ فعلي.</div>
              <button type="button" id="btn-preview-test-grade" class="min-h-[42px] px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold cursor-pointer">
                تجربة تسليم الاختبار
              </button>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    bodyEl.querySelector('#btn-preview-back-edit')?.addEventListener('click', backToEdit);
    bodyEl.querySelector('#btn-preview-return')?.addEventListener('click', backToEdit);

    bodyEl.querySelectorAll('.prev-mcq-radio').forEach(r => {
      r.addEventListener('change', () => {
        const qId = r.dataset.qId;
        this._previewAnswers[qId] = Number(r.value);
        bodyEl.querySelectorAll(`.prev-mcq-label[data-q-id="${qId}"]`).forEach(lbl => {
          const checked = lbl.querySelector('input')?.checked;
          lbl.className = `prev-mcq-label flex items-center gap-3 min-h-[46px] px-4 py-2.5 rounded-xl border cursor-pointer transition-colors ${checked ? 'border-blue-900 bg-blue-50/50 text-blue-950 font-bold' : 'border-stone-200 bg-white hover:border-blue-900/50 text-slate-800'}`;
        });
      });
    });

    bodyEl.querySelectorAll('.prev-tf-radio').forEach(r => {
      r.addEventListener('change', () => {
        const qId = r.dataset.qId;
        this._previewAnswers[qId] = r.value === 'true';
        bodyEl.querySelectorAll(`.prev-tf-label[data-q-id="${qId}"]`).forEach(lbl => {
          const checked = lbl.querySelector('input')?.checked;
          lbl.className = `prev-tf-label flex items-center justify-center gap-2 min-h-[46px] rounded-xl border cursor-pointer font-bold text-sm transition-colors ${checked ? 'border-blue-900 bg-blue-50/50 text-blue-950' : 'border-stone-200 bg-white text-slate-800'}`;
        });
      });
    });

    bodyEl.querySelectorAll('.prev-essay-input').forEach(ta => {
      ta.addEventListener('input', () => {
        this._previewAnswers[ta.dataset.qId] = ta.value;
      });
    });

    bodyEl.querySelector('#btn-preview-test-grade')?.addEventListener('click', () => {
      this._previewSubmittedResult = ExamService.gradeExamAnswers(draft, this._previewAnswers);
      this.renderExamStudentPreview(bodyEl, rootContainer, currentUser);
    });
  },

  /**
   * Supervisor Tab 2: Student Rankings, Scores & Per-Question Grading/Override
   */
  renderRankingsAndGrading(bodyEl, rootContainer, currentUser, { isReadOnly = false } = {}) {
    const exams = this._cachedExams || [];
    const submissions = this._cachedSubmissions || [];
    const students = this._cachedStudents || [];
    const mahaden = this._cachedMahaden || [];

    // Exams in the overall ranking: published exams + any exam that already has submissions
    const allRankedExams = this._getRankedExams(exams, submissions);
    if (this.rankingExamId !== 'ALL' && !allRankedExams.some(e => e.id === this.rankingExamId)) {
      this.rankingExamId = 'ALL';
    }
    const selectedExam = this.rankingExamId === 'ALL' ? null : allRankedExams.find(e => e.id === this.rankingExamId);
    // When one exam is selected, scores, details and the PDF cover that exam only
    const rankedExams = selectedExam ? [selectedExam] : allRankedExams;

    const { submittedRows, notSubmittedRows } = ExamService.buildRankings({
      examId: selectedExam ? selectedExam.id : 'ALL',
      exams,
      submissions,
      students
    });

    const filterFn = (row) => {
      if (this.rankingMahadFilter !== 'all' && row.mahadId !== this.rankingMahadFilter) return false;
      if (this.rankingSearchQuery.trim()) {
        const q = this.rankingSearchQuery.trim().toLowerCase();
        if (!String(row.studentName || '').toLowerCase().includes(q)) return false;
      }
      return true;
    };

    const filteredSubmitted = submittedRows.filter(row => {
      if (!filterFn(row)) return false;
      if (this.rankingStatusFilter === 'pending_review') return row.gradingStatus === 'pending_review';
      if (this.rankingStatusFilter === 'not_submitted') return false;
      return true;
    });

    const filteredNotSubmitted = (this.rankingStatusFilter === 'submitted' || this.rankingStatusFilter === 'pending_review')
      ? []
      : notSubmittedRows.filter(filterFn);

    const displayRows = this.rankingStatusFilter === 'not_submitted'
      ? filteredNotSubmitted
      : [...filteredSubmitted, ...filteredNotSubmitted];

    const totalSubmittedCount = submittedRows.length;
    const totalStudentsCount = submittedRows.length + notSubmittedRows.length;
    const pendingCount = submittedRows.filter(r => r.gradingStatus === 'pending_review').length;
    const avgPct = totalSubmittedCount > 0
      ? Math.round((submittedRows.reduce((s, r) => s + r.percentage, 0) / totalSubmittedCount) * 10) / 10
      : 0;
    const overallMax = rankedExams.reduce((sum, e) => sum + (Number(e.totalPoints) || 0), 0);
    const topScore = totalSubmittedCount > 0 ? submittedRows[0].totalScore : 0;
    const topMax = totalSubmittedCount > 0 ? submittedRows[0].maxScore : overallMax;

    const statusLabelMap = {
      graded: { text: 'تم التصحيح', cls: 'text-blue-800' },
      auto_graded: { text: 'تم التصحيح', cls: 'text-blue-800' },
      pending_review: { text: 'يحتاج تصحيح مقالي', cls: 'text-amber-700 font-bold' },
      not_submitted: { text: 'لم يختبر بعد', cls: 'text-stone-400' }
    };

    // Per-exam score chips: "1: 19/20" in exam order
    const examChipsHtml = (row) => {
      const subByExam = new Map((row.submissions || []).map(s => [s.examId, s]));
      return rankedExams.map((ex, i) => {
        const sub = subByExam.get(ex.id);
        const cls = !sub
          ? 'bg-stone-50 text-stone-400 border-stone-200'
          : sub.gradingStatus === 'pending_review'
            ? 'bg-amber-50 text-amber-800 border-amber-200'
            : 'bg-blue-50 text-blue-950 border-blue-200';
        return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-bold tabular-nums ${cls}" title="${Utils.escapeHtml(ex.title)}">
          <span class="text-stone-500 font-semibold">${i + 1}:</span>${sub ? `${sub.totalScore}/${sub.maxScore}` : '—'}
        </span>`;
      }).join('');
    };

    bodyEl.innerHTML = `
      <div class="space-y-4">
        <!-- Filters & Summary -->
        <section class="bg-white rounded-2xl border border-stone-200/90 p-4 sm:p-5 space-y-4 shadow-2xs">
          <div>
            <label for="ranking-exam-select" class="block text-[11px] font-bold text-stone-600 mb-1">الاختبار</label>
            <select id="ranking-exam-select" class="w-full min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs sm:text-sm font-bold text-slate-900 cursor-pointer">
              <option value="ALL" ${!selectedExam ? 'selected' : ''}>الترتيب العام لجميع الاختبارات</option>
              ${allRankedExams.map(ex => `<option value="${Utils.escapeHtml(ex.id)}" ${selectedExam?.id === ex.id ? 'selected' : ''}>${Utils.escapeHtml(ex.title)} (${ex.totalPoints} درجة)</option>`).join('')}
            </select>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label for="ranking-mahad-select" class="block text-[11px] font-bold text-stone-600 mb-1">تصفية حسب المحضن</label>
              <select id="ranking-mahad-select" class="w-full min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs sm:text-sm font-bold text-slate-900 cursor-pointer">
                <option value="all" ${this.rankingMahadFilter === 'all' ? 'selected' : ''}>جميع المحاضن</option>
                ${mahaden.map(m => `<option value="${Utils.escapeHtml(m.id)}" ${this.rankingMahadFilter === m.id ? 'selected' : ''}>${Utils.escapeHtml(m.name)}</option>`).join('')}
              </select>
            </div>

            <div>
              <label for="ranking-status-select" class="block text-[11px] font-bold text-stone-600 mb-1">حالة الإجابة والتصحيح</label>
              <select id="ranking-status-select" class="w-full min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-xs sm:text-sm font-bold text-slate-900 cursor-pointer">
                <option value="all" ${this.rankingStatusFilter === 'all' ? 'selected' : ''}>الكل</option>
                <option value="submitted" ${this.rankingStatusFilter === 'submitted' ? 'selected' : ''}>المختبرون فقط</option>
                <option value="pending_review" ${this.rankingStatusFilter === 'pending_review' ? 'selected' : ''}>يحتاج تصحيح مقالي</option>
                <option value="not_submitted" ${this.rankingStatusFilter === 'not_submitted' ? 'selected' : ''}>لم يختبر بعد</option>
              </select>
            </div>

            <div>
              <label for="ranking-search-input" class="block text-[11px] font-bold text-stone-600 mb-1">بحث باسم الطالب</label>
              <input type="text" id="ranking-search-input" value="${Utils.escapeHtml(this.rankingSearchQuery)}" placeholder="اكتب اسم الطالب..." class="w-full min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 bg-white text-xs sm:text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-600" />
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-stone-100">
            <div class="p-3 rounded-xl bg-stone-50 border border-stone-200/70 min-w-0">
              <div class="text-[11px] font-semibold text-stone-500">المختبرون</div>
              <div class="text-lg font-black text-slate-900 tabular-nums mt-0.5">${totalSubmittedCount} <span class="text-xs font-semibold text-stone-500">/ ${totalStudentsCount}</span></div>
            </div>
            <div class="p-3 rounded-xl bg-stone-50 border border-stone-200/70 min-w-0">
              <div class="text-[11px] font-semibold text-stone-500">متوسط الدرجات</div>
              <div class="text-lg font-black text-blue-950 tabular-nums mt-0.5">${avgPct}%</div>
            </div>
            <div class="p-3 rounded-xl bg-stone-50 border border-stone-200/70 min-w-0">
              <div class="text-[11px] font-semibold text-stone-500">أعلى درجة</div>
              <div class="text-lg font-black text-emerald-700 tabular-nums mt-0.5">${topScore} <span class="text-xs font-semibold text-stone-500">/ ${topMax}</span></div>
            </div>
            <div class="p-3 rounded-xl bg-stone-50 border border-stone-200/70 min-w-0">
              <div class="text-[11px] font-semibold text-stone-500">بانتظار تصحيح مقالي</div>
              <div class="text-lg font-black ${pendingCount > 0 ? 'text-amber-700' : 'text-slate-900'} tabular-nums mt-0.5">${pendingCount}</div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 pt-1 flex-wrap">
            <div class="text-xs text-stone-600 leading-relaxed">
              ${selectedExam
                ? `نتائج «<strong class="text-slate-900 exam-text">${Utils.escapeHtml(selectedExam.title)}</strong>» فقط · من <strong class="text-slate-900 tabular-nums">${overallMax}</strong> درجة`
                : `الترتيب العام لـ <strong class="text-slate-900 tabular-nums">${rankedExams.length}</strong> اختبارات · المجموع من <strong class="text-slate-900 tabular-nums">${overallMax}</strong> درجة`}
              · اضغط على الطالب لعرض التفاصيل
            </div>
            <button type="button" id="btn-export-exam-pdf" class="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors">
              <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              <span>تصدير كشف الدرجات PDF</span>
            </button>
          </div>
        </section>

        ${displayRows.length === 0 ? `
          <div class="bg-white rounded-2xl border border-stone-200 p-8 text-center text-xs sm:text-sm text-stone-500">
            لا توجد نتائج مطابقة للتصفية المحددة.
          </div>
        ` : `
          <!-- Rankings Desktop Table -->
          <div class="hidden md:block bg-white rounded-2xl border border-stone-200/90 overflow-hidden shadow-2xs">
            <div class="overflow-x-auto">
              <table class="w-full text-right border-collapse">
                <thead class="bg-stone-50 border-b border-stone-200 text-xs font-bold text-stone-600">
                  <tr>
                    <th class="py-3 px-4 w-16">الترتيب</th>
                    <th class="py-3 px-4">الطالب والمحضن</th>
                    ${selectedExam ? '' : '<th class="py-3 px-3">درجات الاختبارات</th>'}
                    <th class="py-3 px-3">${selectedExam ? 'الدرجة' : 'المجموع'}</th>
                    <th class="py-3 px-3">الحالة</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-stone-100 text-sm">
                  ${displayRows.map(row => {
                    const st = statusLabelMap[row.gradingStatus] || statusLabelMap.graded;
                    return `
                      <tr class="exam-rank-row hover:bg-blue-50/40 transition-colors cursor-pointer" data-student-id="${Utils.escapeHtml(row.studentId)}" tabindex="0">
                        <td class="py-3 px-4 tabular-nums ${row.rank && row.rank <= 3 ? 'font-black text-amber-700' : 'font-bold text-slate-700'}">${row.rank ? `#${row.rank}` : '<span class="text-stone-400">—</span>'}</td>
                        <td class="py-3 px-4">
                          <div class="font-bold text-slate-900">${Utils.escapeHtml(row.studentName)}</div>
                          <div class="text-xs text-stone-500">${Utils.escapeHtml(row.mahadName || '—')}</div>
                        </td>
                        ${selectedExam ? '' : `<td class="py-3 px-3"><div class="flex flex-wrap gap-1">${examChipsHtml(row)}</div></td>`}
                        <td class="py-3 px-3 tabular-nums">
                          ${row.submitted ? `
                            <div class="font-black text-blue-950">${row.totalScore} <span class="text-xs font-medium text-stone-500">/ ${row.maxScore}</span></div>
                            <div class="text-[11px] text-stone-500">${row.percentage}%</div>
                          ` : '<span class="text-stone-400">—</span>'}
                        </td>
                        <td class="py-3 px-3 text-xs ${st.cls}">${st.text}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <!-- Rankings Mobile Cards (tap to open details) -->
          <div class="md:hidden space-y-3">
            ${displayRows.map(row => {
              const st = statusLabelMap[row.gradingStatus] || statusLabelMap.graded;
              return `
                <button type="button" class="exam-rank-row w-full text-right bg-white rounded-2xl border border-stone-200/90 p-4 space-y-2.5 shadow-2xs active:bg-stone-50 cursor-pointer" data-student-id="${Utils.escapeHtml(row.studentId)}">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0 flex-1">
                      <div class="flex items-start gap-2">
                        <span class="font-black text-sm ${row.rank && row.rank <= 3 ? 'text-amber-700' : 'text-blue-950'} tabular-nums shrink-0">${row.rank ? `#${row.rank}` : '—'}</span>
                        <span class="font-black text-sm text-slate-900 leading-snug exam-text">${Utils.escapeHtml(row.studentName)}</span>
                      </div>
                      <div class="text-xs text-stone-500 mt-1">${Utils.escapeHtml(row.mahadName || '—')} · <span class="${st.cls}">${st.text}</span></div>
                    </div>
                    <div class="text-left shrink-0 tabular-nums">
                      ${row.submitted ? `
                        <div class="text-base font-black text-blue-950">${row.totalScore}/${row.maxScore}</div>
                        <div class="text-[11px] text-stone-500">${row.percentage}%</div>
                      ` : '<span class="text-xs text-stone-400">لم يختبر</span>'}
                    </div>
                  </div>
                  ${!selectedExam && rankedExams.length > 0 ? `<div class="flex flex-wrap gap-1">${examChipsHtml(row)}</div>` : ''}
                </button>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    bodyEl.querySelector('#ranking-exam-select')?.addEventListener('change', (e) => {
      this.rankingExamId = e.target.value;
      this.renderRankingsAndGrading(bodyEl, rootContainer, currentUser, { isReadOnly });
    });
    bodyEl.querySelector('#ranking-mahad-select')?.addEventListener('change', (e) => {
      this.rankingMahadFilter = e.target.value;
      this.renderRankingsAndGrading(bodyEl, rootContainer, currentUser, { isReadOnly });
    });
    bodyEl.querySelector('#ranking-status-select')?.addEventListener('change', (e) => {
      this.rankingStatusFilter = e.target.value;
      this.renderRankingsAndGrading(bodyEl, rootContainer, currentUser, { isReadOnly });
    });
    bodyEl.querySelector('#ranking-search-input')?.addEventListener('input', (e) => {
      this.rankingSearchQuery = e.target.value;
      const pos = e.target.selectionStart;
      this.renderRankingsAndGrading(bodyEl, rootContainer, currentUser, { isReadOnly });
      const nextInput = bodyEl.querySelector('#ranking-search-input');
      if (nextInput) {
        nextInput.focus();
        try { nextInput.setSelectionRange(pos, pos); } catch (_) {}
      }
    });

    bodyEl.querySelector('#btn-export-exam-pdf')?.addEventListener('click', () => {
      if (displayRows.length === 0) {
        Utils.showToast('لا توجد بيانات مطابقة للتصدير حالياً', 'warning');
        return;
      }
      this.openExamGradesPdfModal({
        displayRows,
        selectedExam,
        mahaden,
        mahadFilter: this.rankingMahadFilter,
        statusFilter: this.rankingStatusFilter,
        totalSubmittedCount,
        totalStudentsCount,
        pendingCount,
        avgPct,
        topScore,
        topMax
      });
    });

    const allRows = [...submittedRows, ...notSubmittedRows];
    const openDetails = (el) => {
      const row = allRows.find(r => r.studentId === el.dataset.studentId);
      if (row) this.openStudentExamsModal(row, rankedExams, rootContainer, currentUser, { isReadOnly });
    };
    bodyEl.querySelectorAll('.exam-rank-row').forEach(el => {
      el.addEventListener('click', () => openDetails(el));
      if (el.tagName === 'TR') {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetails(el); }
        });
      }
    });
  },

  /**
   * Exams counted in the overall ranking, oldest first
   */
  _getRankedExams(exams = [], submissions = []) {
    const withSubs = new Set(submissions.map(s => s.examId));
    return exams
      .filter(e => e.isPublished || withSubs.has(e.id))
      .slice()
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  },

  /**
   * Generate Official Printable HTML Report for Exam Grades (PDF)
   */
  generateExamGradesReportHtml({
    displayRows = [],
    selectedExam = null,
    mahaden = [],
    mahadFilter = 'all',
    statusFilter = 'all',
    totalSubmittedCount = 0,
    totalStudentsCount = 0,
    pendingCount = 0,
    avgPct = 0,
    topScore = 0,
    topMax = 0
  }) {
    const customLogo = Storage.getLogoUrl();
    const dateFormatted = new Date().toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    let filterLabel = 'كافة المحاضن (الكل)';
    if (mahadFilter && mahadFilter !== 'all') {
      const m = mahaden.find(x => x.id === mahadFilter);
      if (m) filterLabel = `محضن: ${m.name}`;
    }

    const statusScopeMap = {
      all: 'الكل',
      submitted: 'المختبرون فقط',
      pending_review: 'بانتظار التصحيح المقالي',
      not_submitted: 'لم يختبروا بعد'
    };
    const statusScopeLabel = statusScopeMap[statusFilter] || 'الكل';

    const statusPdfMap = {
      auto_graded: { text: 'مصحّح تلقائياً', bg: '#ecfdf5', color: '#065f46', border: '#a7f3d0' },
      graded: { text: 'تمت المراجعة', bg: '#eff6ff', color: '#1e3a8a', border: '#bfdbfe' },
      pending_review: { text: 'يحتاج تصحيحاً', bg: '#fffbeb', color: '#92400e', border: '#fde68a' },
      not_submitted: { text: 'لم يختبر بعد', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' }
    };

    const logoHtml = customLogo
      ? `<img src="${customLogo}" alt="شعار مرحلة التأهيل" style="max-height: 62px; max-width: 145px; object-fit: contain;" />`
      : `<div style="width: 52px; height: 52px; border-radius: 14px; background: #1e3a8a; color: #ffffff; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 13px;">التأهيل</div>`;

    const examHeading = selectedExam
      ? `كشف درجات اختبار: ${Utils.escapeHtml(selectedExam.title)}`
      : 'كشف الترتيب والدرجات العام لجميع الاختبارات';

    return `
      <div style="direction: rtl; font-family: 'Cairo', system-ui, -apple-system, sans-serif; color: #0f172a; line-height: 1.5; padding: 8px;">
        <!-- Header -->
        <div style="border-bottom: 2px solid #1e3a8a; padding-bottom: 14px; margin-bottom: 16px;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px;">
            <div style="text-align: right; line-height: 1.35;">
              <div style="font-size: 15px; font-weight: 900; color: #1e3a8a;">مشروع مرحلة التأهيل</div>
              <div style="font-size: 11px; font-weight: 700; color: #475569; margin-top: 2px;">بوابة الإختبارات والتقييم</div>
            </div>

            <div style="display: flex; align-items: center; justify-content: center;">
              ${logoHtml}
            </div>

            <div style="text-align: left; line-height: 1.45; font-size: 11px;">
              <div><span style="color: #64748b;">التاريخ:</span> <strong style="color: #0f172a;">${dateFormatted}</strong></div>
              <div><span style="color: #64748b;">النطاق:</span> <strong style="color: #1e3a8a;">${Utils.escapeHtml(filterLabel)}</strong></div>
            </div>
          </div>

          <div style="text-align: center; margin-top: 12px;">
            <h1 style="font-size: 18px; font-weight: 900; color: #0f172a; margin: 0;">${examHeading}</h1>
            <div style="font-size: 11px; font-weight: 600; color: #475569; margin-top: 4px;">
              التصفية: ${Utils.escapeHtml(filterLabel)} · الحالة: ${statusScopeLabel} · عدد السجلات: ${displayRows.length}
            </div>
          </div>
        </div>

        <!-- Summary Metrics -->
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; text-align: center;">
          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 9px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: 700;">المختبرون</div>
            <div style="font-size: 16px; font-weight: 900; color: #0f172a; margin-top: 2px;">${totalSubmittedCount} / ${totalStudentsCount}</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 9px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: 700;">متوسط الدرجات</div>
            <div style="font-size: 16px; font-weight: 900; color: #1e3a8a; margin-top: 2px;">${avgPct}%</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 9px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: 700;">أعلى درجة</div>
            <div style="font-size: 16px; font-weight: 900; color: #059669; margin-top: 2px;">${topScore} / ${topMax}</div>
          </div>
          <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 9px 6px;">
            <div style="font-size: 10px; color: #64748b; font-weight: 700;">بانتظار التصحيح</div>
            <div style="font-size: 16px; font-weight: 900; color: ${pendingCount > 0 ? '#b45309' : '#0f172a'}; margin-top: 2px;">${pendingCount}</div>
          </div>
        </div>

        <!-- Grades Table -->
        <table style="width: 100%; border-collapse: collapse; font-size: 10.5px; text-align: right; margin-bottom: 18px;">
          <thead>
            <tr style="background-color: #1e3a8a; color: #ffffff; font-weight: 800;">
              <th style="padding: 7px 8px; border: 1px solid #1e3a8a; text-align: center; width: 38px;">#</th>
              <th style="padding: 7px 10px; border: 1px solid #1e3a8a;">اسم الطالب</th>
              <th style="padding: 7px 8px; border: 1px solid #1e3a8a;">المحضن</th>
              ${!selectedExam ? '<th style="padding: 7px 8px; border: 1px solid #1e3a8a; text-align: center;">الاختبارات</th>' : ''}
              <th style="padding: 7px 8px; border: 1px solid #1e3a8a; text-align: center;">الدرجة</th>
              <th style="padding: 7px 8px; border: 1px solid #1e3a8a; text-align: center;">الحالة</th>
            </tr>
          </thead>
          <tbody>
            ${displayRows.map((row, idx) => {
              const isEven = idx % 2 === 0;
              const st = statusPdfMap[row.gradingStatus] || statusPdfMap.auto_graded;
              return `
                <tr style="background-color: ${isEven ? '#ffffff' : '#f8fafc'};">
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: 800; color: ${row.rank && row.rank <= 3 ? '#b45309' : '#475569'};">
                    ${row.rank ? `#${row.rank}` : '—'}
                  </td>
                  <td style="padding: 6px 10px; border: 1px solid #e2e8f0; font-weight: 700; color: #0f172a;">
                    ${Utils.escapeHtml(row.studentName)}
                  </td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; color: #475569; font-size: 10px;">
                    ${Utils.escapeHtml(row.mahadName || '—')}
                  </td>
                  ${!selectedExam ? `
                    <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; color: #334155;">
                      ${row.submitted ? row.examsTaken : 0}
                    </td>
                  ` : ''}
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: 800; color: #1e3a8a;">
                    ${row.submitted ? `${row.totalScore} / ${row.maxScore}` : '—'}
                  </td>
                  <td style="padding: 6px 8px; border: 1px solid #e2e8f0; text-align: center;">
                    <span style="display: inline-block; padding: 2px 7px; border-radius: 5px; font-size: 9px; font-weight: 700; background: ${st.bg}; color: ${st.color}; border: 1px solid ${st.border};">
                      ${st.text}
                    </span>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>

        <div style="border-top: 1px solid #cbd5e1; padding-top: 10px; display: flex; justify-content: space-between; align-items: center; font-size: 10px; color: #64748b;">
          <span>بوابة الإختبارات — منصة مرحلة التأهيل</span>
          <span>تاريخ الطباعة: ${dateFormatted}</span>
        </div>
      </div>
    `;
  },

  /**
   * Open Official Print-to-PDF Preview Modal for Exam Grades
   */
  openExamGradesPdfModal(reportData) {
    const modal = document.getElementById('leaderboard-pdf-modal');
    const paper = document.getElementById('leaderboard-pdf-paper');
    const closeBtn = document.getElementById('leaderboard-pdf-close');
    const printBtn = document.getElementById('btn-print-pdf-document');
    const tabAtt = document.getElementById('pdf-tab-attendance');
    const titleEl = document.getElementById('pdf-preview-title');
    const subtitleEl = document.getElementById('pdf-preview-subtitle');
    if (!modal || !paper) return;

    const tabSwitcher = tabAtt?.parentElement;
    if (tabSwitcher) tabSwitcher.classList.add('hidden');

    if (titleEl) {
      titleEl.textContent = reportData.selectedExam
        ? `معاينة كشف درجات: ${reportData.selectedExam.title}`
        : 'معاينة كشف الدرجات العام';
    }
    if (subtitleEl) {
      subtitleEl.textContent = 'كشف رسمي مرتب لنتائج ودرجات الطلاب جاهز للحفظ بصيغة PDF';
    }

    paper.innerHTML = this.generateExamGradesReportHtml(reportData);

    modal.classList.remove('hidden');
    modal.classList.add('active');
    modal.style.removeProperty('display');
    modal.style.display = 'flex';

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('active');
      modal.style.display = 'none';
      if (tabSwitcher) tabSwitcher.classList.remove('hidden');
    };

    if (printBtn) {
      printBtn.onclick = () => {
        const origTitle = document.title;
        const safeName = String(reportData.selectedExam?.title || 'الترتيب_العام')
          .trim()
          .replace(/[^\u0600-\u06FFa-zA-Z0-9_\-]+/g, '_');
        document.title = `كشف_درجات_${safeName}_مرحلة_التأهيل`;
        Utils.showToast('جاري فتح نافذة الطباعة والحفظ كـ PDF...', 'info');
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
      };
    }

    if (closeBtn) {
      closeBtn.onclick = closeModal;
    }

    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };
  },

  /**
   * Student details: score in every exam, total, and access to each submission's answers
   */
  openStudentExamsModal(studentRow, rankedExams, rootContainer, currentUser, { isReadOnly = false } = {}) {
    let modal = document.getElementById('exam-student-details-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'exam-student-details-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);
    }

    const subs = studentRow.submissions || (studentRow.submission ? [studentRow.submission] : []);
    const subByExam = new Map(subs.map(s => [s.examId, s]));
    const overallMax = rankedExams.reduce((sum, e) => sum + (Number(e.totalPoints) || 0), 0);
    const totalScore = Math.round(subs.reduce((sum, s) => sum + (Number(s.totalScore) || 0), 0) * 100) / 100;

    modal.innerHTML = `
      <div class="modal-dialog p-4 sm:p-6 max-w-lg w-[calc(100%-1.5rem)] max-h-[90vh] flex flex-col bg-white rounded-3xl border border-stone-200 shadow-2xl">
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-stone-200">
          <div class="min-w-0">
            <h3 class="text-base font-black text-slate-900 leading-snug exam-text">${Utils.escapeHtml(studentRow.studentName)}</h3>
            <p class="text-xs text-stone-500 mt-0.5">${Utils.escapeHtml(studentRow.mahadName || '—')}${studentRow.rank ? ` · الترتيب <strong class="text-slate-800 tabular-nums">#${studentRow.rank}</strong>` : ''}</p>
          </div>
          <button type="button" id="stu-details-close" class="w-10 h-10 shrink-0 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 text-xl font-bold cursor-pointer" aria-label="إغلاق">&times;</button>
        </div>

        <div class="flex items-center justify-between gap-3 py-3">
          <div class="text-xs font-bold text-stone-600">${rankedExams.length === 1 ? 'درجة الاختبار' : `المجموع الكلي <span class="font-semibold text-stone-500">(${subs.length} من ${rankedExams.length} اختبارات)</span>`}</div>
          <div class="text-xl font-black text-blue-950 tabular-nums">${totalScore} <span class="text-sm font-semibold text-stone-500">/ ${overallMax}</span></div>
        </div>

        <div class="space-y-2.5 overflow-y-auto -mx-1 px-1 pb-1">
          ${rankedExams.length === 0 ? '<div class="text-xs text-stone-500 text-center py-6">لا توجد اختبارات منشورة.</div>' : ''}
          ${rankedExams.map((ex, i) => {
            const sub = subByExam.get(ex.id);
            const status = !sub ? '<span class="text-stone-400">لم يختبر بعد</span>'
              : sub.gradingStatus === 'pending_review' ? '<span class="text-amber-700 font-bold">يحتاج تصحيح مقالي</span>'
              : '<span class="text-emerald-700">تم التصحيح</span>';
            return `
              <div class="p-3.5 rounded-2xl border ${sub ? 'border-stone-200 bg-white' : 'border-dashed border-stone-200 bg-stone-50/60'} space-y-2.5">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    ${rankedExams.length > 1 ? `<div class="text-[11px] font-bold text-stone-500">الاختبار ${i + 1}</div>` : ''}
                    <div class="text-sm font-bold text-slate-900 leading-snug exam-text">${Utils.escapeHtml(ex.title || 'اختبار')}</div>
                    <div class="text-xs mt-0.5">${status}</div>
                  </div>
                  <div class="shrink-0 text-left tabular-nums font-black ${sub ? 'text-blue-950' : 'text-stone-400'}">
                    ${sub ? sub.totalScore : '—'} <span class="text-xs font-semibold text-stone-500">/ ${sub ? sub.maxScore : ex.totalPoints}</span>
                  </div>
                </div>
                ${sub && !isReadOnly ? `
                  <div class="flex items-center gap-2">
                    <button type="button" class="btn-details-open-sub flex-1 min-h-[40px] px-3 py-2 rounded-xl ${sub.gradingStatus === 'pending_review' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-blue-900 hover:bg-blue-950'} text-white text-xs font-bold cursor-pointer" data-sub-id="${Utils.escapeHtml(sub.id)}">
                      ${sub.gradingStatus === 'pending_review' ? 'تصحيح الإجابات' : 'عرض الإجابات وتعديل الدرجات'}
                    </button>
                    <button type="button" class="btn-details-reset min-h-[40px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer" data-sub-id="${Utils.escapeHtml(sub.id)}">
                      إعادة الإتاحة
                    </button>
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

    const close = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    };
    modal.querySelector('#stu-details-close')?.addEventListener('click', close);
    modal.onclick = (e) => { if (e.target === modal) close(); };

    modal.querySelectorAll('.btn-details-open-sub').forEach(btn => {
      btn.addEventListener('click', () => {
        const sub = subs.find(s => s.id === btn.dataset.subId);
        const ex = rankedExams.find(e => e.id === sub?.examId);
        close();
        if (sub && ex) this.openGradingModal(sub, ex, rootContainer, currentUser);
      });
    });

    modal.querySelectorAll('.btn-details-reset').forEach(btn => {
      btn.addEventListener('click', async () => {
        const sub = subs.find(s => s.id === btn.dataset.subId);
        const ex = rankedExams.find(e => e.id === sub?.examId);
        const ok = await Utils.confirm(
          `سيتم حذف إجابة «${studentRow.studentName}» في اختبار «${ex?.title || ''}» ليتمكن من أدائه مجدداً. هل تريد المتابعة؟`,
          'إعادة إتاحة الاختبار',
          { confirmText: 'نعم، إعادة الإتاحة', variant: 'danger' }
        );
        if (!ok) return;
        try {
          await ExamService.deleteSubmission(btn.dataset.subId);
          close();
          Utils.showToast('تمت إعادة إتاحة الاختبار للطالب ✓', 'success');
          await this.renderSupervisorPortal(rootContainer, currentUser);
        } catch (err) {
          Utils.showToast(err.message || 'تعذر حذف المحاولة', 'error');
        }
      });
    });

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  },

  /**
   * Supervisor Grading, Review & Per-Question Score Override Modal
   */
  openGradingModal(submission, exam, rootContainer, currentUser) {
    let modal = document.getElementById('exam-grading-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'exam-grading-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);
    }

    const questions = Array.isArray(exam?.questions) ? exam.questions : [];
    const maxScore = questions.reduce((s, q) => s + (Number(q.points) || 0), 0);

    const calcLiveTotal = () => {
      let sum = 0;
      modal.querySelectorAll('.grade-item-score').forEach(inp => {
        sum += Math.max(0, Number(inp.value) || 0);
      });
      return Math.round(sum * 100) / 100;
    };

    const itemsHtml = questions.map((q, idx) => {
      const ans = submission.answers?.[q.id];
      const grade = submission.itemGrades?.[q.id] || {};
      const qMax = Number(q.points || 0);
      const currentScore = grade.score !== undefined && grade.score !== null ? Number(grade.score) : 0;

      let answerCompareHtml = '';
      if (q.type === 'mcq') {
        const opts = Array.isArray(q.options) ? q.options : [];
        answerCompareHtml = `
          <div class="space-y-1.5">
            ${opts.map((opt, oIdx) => {
              const isSelected = ans === oIdx;
              const isCorrect = Number(q.correctOptionIndex) === oIdx;
              let rowCls = 'bg-stone-50 border-stone-200 text-slate-700';
              let tag = '';
              if (isSelected && isCorrect) {
                rowCls = 'bg-emerald-50 border-emerald-400 text-emerald-950 font-bold';
                tag = '✓ إجابة الطالب (صحيحة)';
              } else if (isSelected && !isCorrect) {
                rowCls = 'bg-rose-50 border-rose-300 text-rose-900 font-bold';
                tag = '✕ اختيار الطالب (خاطئة)';
              } else if (!isSelected && isCorrect) {
                rowCls = 'bg-emerald-50/50 border-emerald-300 text-emerald-800';
                tag = '✓ الإجابة الصحيحة';
              }
              return `
                <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${rowCls}">
                  <span class="min-w-0 exam-text">${Utils.escapeHtml(opt)}</span>
                  ${tag ? `<span class="shrink-0 font-bold">${tag}</span>` : ''}
                </div>
              `;
            }).join('')}
            ${ans === null || ans === undefined ? '<div class="text-xs font-bold text-rose-700">لم يختر الطالب أي إجابة</div>' : ''}
          </div>
        `;
      } else if (q.type === 'true_false') {
        const expected = q.correctBoolean !== false;
        const studentChoiceText = ans === true ? 'صح' : (ans === false ? 'خطأ' : 'لم يجب');
        const expectedText = expected ? 'صح' : 'خطأ';
        const isCorrect = typeof ans === 'boolean' && ans === expected;
        answerCompareHtml = `
          <div class="flex flex-wrap items-center gap-3 text-xs">
            <span class="px-3 py-1.5 rounded-xl border font-bold ${isCorrect ? 'bg-emerald-50 border-emerald-400 text-emerald-900' : 'bg-rose-50 border-rose-300 text-rose-900'}">
              إجابة الطالب: ${studentChoiceText}
            </span>
            <span class="px-3 py-1.5 rounded-xl border bg-stone-50 border-stone-200 font-bold text-slate-800">
              الإجابة الصحيحة: ${expectedText}
            </span>
          </div>
        `;
      } else {
        // Essay
        answerCompareHtml = `
          <div class="space-y-2">
            <div class="p-3.5 rounded-xl bg-blue-50/40 border border-blue-200/80 space-y-1">
              <div class="text-[11px] font-bold text-blue-900">إجابة الطالب المقالية:</div>
              <div class="text-xs sm:text-sm text-slate-900 whitespace-pre-line leading-relaxed exam-text">
                ${ans ? Utils.escapeHtml(String(ans)) : '<span class="text-stone-400 italic">لم يكتب الطالب إجابة</span>'}
              </div>
            </div>
            ${q.modelAnswer ? `
              <div class="p-3 rounded-xl bg-stone-50 border border-stone-200/80 text-xs text-stone-700 exam-text">
                <strong class="text-slate-900">الإجابة النموذجية:</strong> ${Utils.escapeHtml(q.modelAnswer)}
              </div>
            ` : ''}
          </div>
        `;
      }

      return `
        <div class="p-4 rounded-2xl border ${grade.pendingManual ? 'border-amber-300 bg-amber-50/20' : 'border-stone-200 bg-white'} space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="text-xs font-black text-blue-950 tabular-nums">سؤال ${idx + 1}</span>
              <span class="text-stone-300">·</span>
              <span class="text-xs font-bold text-stone-600">${QUESTION_TYPE_LABELS[q.type] || ''}</span>
              ${grade.pendingManual ? '<span class="text-xs font-bold text-amber-700">· بانتظار التقييم</span>' : ''}
            </div>
            <span class="text-xs font-bold text-stone-600 tabular-nums">الدرجة القصوى: ${qMax}</span>
          </div>

          <div class="text-sm font-bold text-slate-900 leading-relaxed exam-text">${Utils.escapeHtml(q.text)}</div>

          ${answerCompareHtml}

          <!-- Per-Question Grade Adjustment & Note -->
          <div class="pt-3 border-t border-stone-100 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
            <div class="sm:col-span-5 flex items-center gap-2 flex-wrap">
              <label class="text-xs font-bold text-slate-800 shrink-0">الدرجة الممنوحة:</label>
              <input type="number" min="0" max="1000" step="0.5" data-q-id="${Utils.escapeHtml(q.id)}" value="${currentScore}" class="grade-item-score w-20 min-h-[38px] px-2.5 py-1 rounded-xl border border-stone-300 text-sm font-black text-center text-blue-950 tabular-nums focus:outline-hidden focus:ring-2 focus:ring-blue-600" />
              <div class="flex items-center gap-1">
                <button type="button" class="btn-quick-score px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-[11px] font-bold text-slate-700 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" data-val="0">0</button>
                <button type="button" class="btn-quick-score px-2 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 text-[11px] font-bold text-slate-700 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" data-val="${Math.round((qMax / 2) * 100) / 100}">نصف</button>
                <button type="button" class="btn-quick-score px-2 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-[11px] font-bold text-emerald-900 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" data-val="${qMax}">كاملة</button>
              </div>
            </div>
            <div class="sm:col-span-7">
              <input type="text" data-q-id="${Utils.escapeHtml(q.id)}" value="${Utils.escapeHtml(grade.note || '')}" placeholder="ملاحظة على الفقرة (اختياري)..." class="grade-item-note w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 text-xs text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-600" />
            </div>
          </div>
        </div>
      `;
    }).join('');

    modal.innerHTML = `
      <div class="modal-dialog p-4 sm:p-6 max-w-3xl w-[calc(100%-1.5rem)] max-h-[92vh] flex flex-col bg-stone-50 rounded-3xl border border-stone-200 shadow-2xl overflow-hidden">
        <!-- Header -->
        <div class="flex items-start justify-between gap-3 pb-3 border-b border-stone-200 shrink-0 bg-stone-50">
          <div>
            <h3 class="text-base sm:text-lg font-black text-slate-900">مراجعة وتصحيح: ${Utils.escapeHtml(submission.studentName)}</h3>
            <div class="text-xs text-stone-600 mt-0.5">
              ${Utils.escapeHtml(exam.title)} · ${Utils.escapeHtml(submission.mahadName || '—')} · الزمن: ${formatDurationLabel(submission.durationSeconds)}
            </div>
          </div>
          <button type="button" id="grading-modal-close" class="w-9 h-9 rounded-xl bg-white border border-stone-200 text-stone-600 hover:text-slate-900 font-bold cursor-pointer">&times;</button>
        </div>

        <!-- Live Score Bar -->
        <div class="my-3 p-3.5 rounded-2xl bg-blue-950 text-white flex items-center justify-between gap-3 shrink-0">
          <div class="text-xs sm:text-sm font-bold">الدرجة الإجمالية بعد التعديل والتصحيح</div>
          <div id="grading-live-total" class="text-lg sm:text-xl font-black text-amber-300 tabular-nums">${submission.totalScore} / ${maxScore}</div>
        </div>

        <!-- Scrollable Questions -->
        <div class="overflow-y-auto flex-1 space-y-3 pr-0.5">
          ${itemsHtml}

          <div class="p-4 rounded-2xl bg-white border border-stone-200 space-y-1.5">
            <label for="grading-general-note" class="block text-xs font-bold text-slate-800">ملاحظة عامة للطالب على الاختبار (اختياري)</label>
            <textarea id="grading-general-note" rows="2" placeholder="أحسنت / يرجى مراجعة المسألة الثالثة..." class="w-full px-3 py-2 rounded-xl border border-stone-200 text-xs sm:text-sm text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-600">${Utils.escapeHtml(submission.generalNote || '')}</textarea>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex items-center justify-end gap-2 pt-3 mt-2 border-t border-stone-200 shrink-0">
          <button type="button" id="grading-modal-cancel" class="min-h-[42px] px-4 py-2 rounded-xl bg-white border border-stone-200 text-xs font-bold text-slate-700 cursor-pointer">إغلاق</button>
          <button type="button" id="grading-modal-save" class="min-h-[42px] px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white text-xs sm:text-sm font-black shadow-xs cursor-pointer">اعتماد وحفظ الدرجات</button>
        </div>
      </div>
    `;

    const close = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    };

    const updateLiveBar = () => {
      const total = calcLiveTotal();
      const el = modal.querySelector('#grading-live-total');
      if (el) el.textContent = `${total} / ${maxScore}`;
    };

    modal.querySelectorAll('.grade-item-score').forEach(inp => {
      inp.addEventListener('input', updateLiveBar);
    });
    modal.querySelectorAll('.btn-quick-score').forEach(btn => {
      btn.addEventListener('click', () => {
        const qId = btn.dataset.qId;
        const targetInp = Array.from(modal.querySelectorAll('.grade-item-score')).find(i => i.dataset.qId === qId);
        if (targetInp) {
          targetInp.value = btn.dataset.val;
          updateLiveBar();
        }
      });
    });

    modal.querySelector('#grading-modal-close')?.addEventListener('click', close);
    modal.querySelector('#grading-modal-cancel')?.addEventListener('click', close);

    modal.querySelector('#grading-modal-save')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const itemUpdates = {};
      modal.querySelectorAll('.grade-item-score').forEach(inp => {
        const qId = inp.dataset.qId;
        itemUpdates[qId] = { ...(itemUpdates[qId] || {}), score: Math.max(0, Number(inp.value) || 0) };
      });
      modal.querySelectorAll('.grade-item-note').forEach(inp => {
        const qId = inp.dataset.qId;
        itemUpdates[qId] = { ...(itemUpdates[qId] || {}), note: inp.value };
      });
      const generalNote = modal.querySelector('#grading-general-note')?.value || '';

      btn.disabled = true;
      btn.textContent = 'جارٍ الحفظ...';
      try {
        await ExamService.saveSubmissionReview({
          submission,
          exam,
          itemUpdates,
          generalNote
        });
        close();
        Utils.showToast('تم حفظ التصحيح واعتماد الدرجات ✓', 'success');
        await this.renderSupervisorPortal(rootContainer, currentUser);
      } catch (err) {
        Utils.showToast(err.message || 'تعذر حفظ الدرجات', 'error');
        btn.disabled = false;
        btn.textContent = 'اعتماد وحفظ الدرجات';
      }
    });

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  },

  // =====================================================================
  // STUDENT EXAM PORTAL
  // =====================================================================

  async renderStudentPortal(container, student) {
    if (!container || !student) return;
    this.clearTimers();

    const effectiveStudentId = ExamService.getEffectiveStudentId(student);

    const [exams, fetchedSubmissions] = await Promise.all([
      ExamService.getExams({ publishedOnly: true }),
      ExamService.getSubmissions({ studentId: effectiveStudentId })
    ]);

    const mergedSubMap = new Map();
    fetchedSubmissions.forEach(s => {
      if (s && s.examId) {
        mergedSubMap.set(s.examId, s);
        this._recentSubmissionByExam[s.examId] = s;
      }
    });
    const nowMs = Date.now();
    Object.values(this._recentSubmissionByExam || {}).forEach(s => {
      if (!s || !s.examId) return;
      if (!mergedSubMap.has(s.examId)) {
        const subAgeMs = nowMs - (Date.parse(s.submittedAt || '') || 0);
        if (subAgeMs >= 0 && subAgeMs < 15000) {
          mergedSubMap.set(s.examId, s);
        } else {
          delete this._recentSubmissionByExam[s.examId];
        }
      }
    });
    const mySubmissions = Array.from(mergedSubMap.values());

    this._cachedExams = exams;
    this._cachedSubmissions = mySubmissions;

    // Active exam runner takes priority if student unlocked & started an exam
    if (this.activeStudentExamId) {
      const activeExam = exams.find(e => e.id === this.activeStudentExamId) || this._recentExamSnapshotById?.[this.activeStudentExamId];
      const alreadyDone = mySubmissions.find(s => s.examId === this.activeStudentExamId);
      if (activeExam && !alreadyDone) {
        this.renderStudentExamRunner(container, activeExam, student);
        return;
      }
      this.activeStudentExamId = null;
    }

    this._setFocusedShellMode(false);

    // Results and answer keys are visible to supervisors only
    this.activeStudentViewResultId = null;

    const subByExam = mergedSubMap;
    const submittedNoticeTitle = this._lastSubmittedHiddenExamTitle || '';
    this._lastSubmittedHiddenExamTitle = '';

    const hasExams = exams.length > 0;
    const availCountCls = exams.length > 0 ? 'text-white' : 'text-slate-400';
    const subCountCls = mySubmissions.length > 0 ? 'text-amber-300' : 'text-slate-400';

    const formatCloseTime = (exam, inProgress, draft) => {
      if (exam.closesAt) {
        const dt = new Date(exam.closesAt);
        if (!Number.isNaN(dt.getTime())) {
          const months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
          const hh = String(dt.getHours()).padStart(2, '0');
          const mm = String(dt.getMinutes()).padStart(2, '0');
          return `يُغلق: ${dt.getDate()} ${months[dt.getMonth()]} · ${hh}:${mm}`;
        }
      }
      if (inProgress && exam.timerMinutes > 0 && draft?.startedAtMs) {
        const endDt = new Date(draft.startedAtMs + Number(exam.timerMinutes) * 60000);
        const hh = String(endDt.getHours()).padStart(2, '0');
        const mm = String(endDt.getMinutes()).padStart(2, '0');
        return `يُغلق: ${hh}:${mm}`;
      }
      return 'الإغلاق: حسب إشعار المشرف';
    };

    container.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-4">
        ${hasExams ? `
          <section class="bg-gradient-to-l from-slate-950 via-blue-950 to-blue-900 text-white p-5 sm:p-6 rounded-3xl shadow-md border border-amber-400/35">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div class="space-y-1">
                <h1 class="text-xl sm:text-2xl font-black tracking-tight text-white">بوابة الاختبارات</h1>
                <p class="text-xs sm:text-sm text-blue-100/85">أدّ اختباراتك المقررة وقم بتسليمها للمشرف.</p>
              </div>
              <div class="flex items-center gap-3 bg-white/10 border border-white/15 rounded-2xl px-4 py-2 shrink-0 self-start sm:self-auto">
                <div class="text-center">
                  <div class="text-[11px] text-blue-100/75">المتاحة</div>
                  <div class="text-base sm:text-lg font-black tabular-nums ${availCountCls}">${exams.length}</div>
                </div>
                <div class="w-px h-6 bg-white/20"></div>
                <div class="text-center">
                  <div class="text-[11px] text-blue-100/75">المسلّمة</div>
                  <div class="text-base sm:text-lg font-black tabular-nums ${subCountCls}">${mySubmissions.length}</div>
                </div>
              </div>
            </div>
          </section>
        ` : `
          <section class="bg-gradient-to-l from-slate-950 via-blue-950 to-blue-900 text-white px-5 py-4 rounded-2xl shadow-md border border-amber-400/35 flex items-center justify-between gap-3">
            <h1 class="text-base sm:text-xl font-black tracking-tight text-white whitespace-nowrap">بوابة الاختبارات</h1>
            <div class="flex items-center gap-2.5 text-xs font-bold tabular-nums whitespace-nowrap shrink-0">
              <span class="text-blue-100/70">المتاحة <span class="${availCountCls} font-black">${exams.length}</span></span>
              <span class="text-white/20" aria-hidden="true">·</span>
              <span class="text-blue-100/70">المسلّمة <span class="${subCountCls} font-black">${mySubmissions.length}</span></span>
            </div>
          </section>
        `}

        ${submittedNoticeTitle ? `
          <div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-xs sm:text-sm font-bold text-emerald-900">
            ✓ تم تسليم إجاباتك في «${Utils.escapeHtml(submittedNoticeTitle)}» بنجاح.
          </div>
        ` : ''}

        ${exams.length === 0 ? `
          <div class="bg-white rounded-2xl border border-stone-200/90 p-8 sm:p-10 text-center space-y-2 shadow-2xs">
            <div class="w-11 h-11 mx-auto rounded-full bg-stone-100 text-stone-500 flex items-center justify-center">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
              </svg>
            </div>
            <h2 class="text-sm sm:text-base font-black text-slate-900 pt-1">لا توجد اختبارات منشورة حالياً</h2>
            <p class="text-xs sm:text-sm text-stone-500">سيظهر هنا أي اختبار يقوم المشرف بنشره فور إتاحته.</p>
          </div>
        ` : `
          <div class="space-y-3.5">
            ${exams.map(exam => {
              const sub = subByExam.get(exam.id);
              const draft = !sub ? ExamService.getDraft(exam.id, effectiveStudentId) : null;
              const inProgress = Boolean(draft && draft.unlocked && draft.startedAtMs);
              const qCount = Array.isArray(exam.questions) ? exam.questions.length : Number(exam.questionCount || 0);
              const timerLabel = exam.timerMinutes > 0 ? `المدة: ${exam.timerMinutes} دقيقة` : 'المدة: مفتوحة';
              const closeLabel = formatCloseTime(exam, inProgress, draft);
              const lockLabel = exam.passwordEnabled ? 'محمي بكلمة سر' : 'متاح مباشرة';

              let statusLine = '';
              let actionBtn = '';

              if (sub) {
                statusLine = `<span class="text-emerald-700 font-bold">✓ تم تسليم الاختبار بنجاح</span>`;
                actionBtn = `<span class="text-xs font-bold text-stone-500">تم التسليم</span>`;
              } else {
                statusLine = inProgress
                  ? `<span class="text-amber-700 font-bold">محاولة جارية غير مسلّمة</span>`
                  : `<span class="text-blue-900 font-bold">متاح للأداء</span>`;
                actionBtn = `
                  <button type="button" class="btn-stu-start-exam min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white text-xs sm:text-sm font-black shadow-xs cursor-pointer" data-exam-id="${Utils.escapeHtml(exam.id)}">
                    ${inProgress ? 'متابعة الاختبار' : (exam.passwordEnabled ? 'فتح بكلمة السر وبدء الاختبار' : 'بدء الاختبار')}
                  </button>
                `;
              }

              return `
                <article class="bg-white rounded-2xl border border-stone-200/90 p-4 sm:p-5 shadow-2xs space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div class="space-y-1.5">
                      <h2 class="text-base sm:text-lg font-black text-slate-900">${Utils.escapeHtml(exam.title)}</h2>
                      <div class="text-xs text-stone-600 font-medium flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                        <span class="font-bold text-slate-800">${timerLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>${closeLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>${qCount} سؤال</span>
                        <span aria-hidden="true">·</span>
                        <span>${exam.totalPoints} درجة</span>
                        ${exam.passwordEnabled ? `<span aria-hidden="true">·</span><span class="text-[#92691f] font-bold">${lockLabel}</span>` : ''}
                      </div>
                      ${exam.description ? `<p class="text-xs sm:text-sm text-stone-600 leading-relaxed">${Utils.escapeHtml(exam.description)}</p>` : ''}
                    </div>
                  </div>

                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-stone-100">
                    <div class="text-xs">${statusLine}</div>
                    <div>${actionBtn}</div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        `}
      </div>
    `;

    container.querySelectorAll('.btn-stu-start-exam').forEach(btn => {
      btn.addEventListener('click', () => {
        const exam = exams.find(e => e.id === btn.dataset.examId);
        if (!exam) return;
        const existingDraft = ExamService.getDraft(exam.id, effectiveStudentId);
        if (exam.passwordEnabled && !(existingDraft && existingDraft.unlocked)) {
          this.openStudentPasswordModal(exam, container, student);
        } else {
          if (!existingDraft || !existingDraft.startedAtMs) {
            ExamService.saveDraft(exam.id, effectiveStudentId, {
              unlocked: true,
              startedAtMs: Date.now(),
              answers: existingDraft?.answers || {}
            });
          }
          this.activeStudentExamId = exam.id;
          this.renderStudentPortal(container, student);
        }
      });
    });
  },

  /**
   * Student Password Verification Modal
   */
  openStudentPasswordModal(exam, container, student) {
    let modal = document.getElementById('student-exam-pwd-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'student-exam-pwd-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="modal-dialog p-5 sm:p-6 max-w-sm w-[calc(100%-2rem)] bg-white rounded-3xl border border-stone-200 shadow-2xl space-y-4">
        <div class="flex items-center justify-between pb-3 border-b border-stone-200">
          <h3 class="text-base font-black text-slate-900">الاختبار محمي بكلمة سر</h3>
          <button type="button" id="stu-pwd-close" class="w-8 h-8 rounded-xl bg-stone-100 text-stone-600 font-bold cursor-pointer">&times;</button>
        </div>

        <form id="stu-pwd-form" class="space-y-3">
          <div class="text-xs font-bold text-slate-700">${Utils.escapeHtml(exam.title)}</div>
          <p class="text-xs text-stone-500 leading-relaxed">أدخل كلمة السر التي حددها المشرف لفتح الاختبار${exam.timerMinutes > 0 ? ` (سيبدأ مؤقت ${exam.timerMinutes} دقيقة فور الدخول)` : ''}.</p>

          <input type="text" id="stu-pwd-input" autocomplete="off" placeholder="أدخل كلمة سر الاختبار" class="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-stone-300 text-sm font-bold text-center focus:outline-hidden focus:ring-2 focus:ring-blue-600" required />

          <div id="stu-pwd-error" class="hidden text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-center">
            كلمة السر غير صحيحة، يرجى التحقق والمحاولة مجدداً.
          </div>

          <div class="flex items-center justify-end gap-2 pt-1">
            <button type="button" id="stu-pwd-cancel" class="px-4 py-2 rounded-xl text-xs font-bold text-stone-600 hover:bg-stone-100 cursor-pointer">إلغاء</button>
            <button type="submit" class="px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white text-xs sm:text-sm font-black cursor-pointer">فتح الاختبار</button>
          </div>
        </form>
      </div>
    `;

    const close = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    };

    modal.querySelector('#stu-pwd-close')?.addEventListener('click', close);
    modal.querySelector('#stu-pwd-cancel')?.addEventListener('click', close);
    modal.querySelector('#stu-pwd-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const entered = (modal.querySelector('#stu-pwd-input')?.value || '').trim();
      const expected = String(exam.accessPassword || '').trim();
      const errEl = modal.querySelector('#stu-pwd-error');

      if (!entered || entered !== expected) {
        errEl?.classList.remove('hidden');
        return;
      }

      errEl?.classList.add('hidden');
      const effectiveStudentId = ExamService.getEffectiveStudentId(student);
      ExamService.saveDraft(exam.id, effectiveStudentId, {
        unlocked: true,
        startedAtMs: Date.now(),
        answers: {}
      });
      close();
      this.activeStudentExamId = exam.id;
      this.renderStudentPortal(container, student);
    });

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
    setTimeout(() => modal.querySelector('#stu-pwd-input')?.focus(), 50);
  },

  /**
   * Student Active Timed/Untimed Exam Runner
   */
  renderStudentExamRunner(container, exam, student) {
    this.clearTimers();
    this._setFocusedShellMode(true, { muteNotifications: true });
    const effectiveStudentId = ExamService.getEffectiveStudentId(student);
    const draft = ExamService.getDraft(exam.id, effectiveStudentId) || {
      unlocked: true,
      startedAtMs: Date.now(),
      answers: {}
    };
    const startedAtMs = Number(draft.startedAtMs) || Date.now();
    const startedAtIso = new Date(startedAtMs).toISOString();
    const answers = { ...(draft.answers || {}) };
    const questions = Array.isArray(exam.questions) ? exam.questions : [];
    const timerMs = (Number(exam.timerMinutes) || 0) * 60 * 1000;
    const deadlineMs = timerMs > 0 ? startedAtMs + timerMs : 0;

    const persistDraft = () => {
      ExamService.saveDraft(exam.id, effectiveStudentId, {
        unlocked: true,
        startedAtMs,
        answers
      });
    };

    const countAnswered = () => {
      return questions.filter(q => {
        const a = answers[q.id];
        if (q.type === 'mcq') return typeof a === 'number';
        if (q.type === 'true_false') return typeof a === 'boolean';
        return String(a || '').trim().length > 0;
      }).length;
    };

    container.innerHTML = `
      <div class="max-w-3xl mx-auto space-y-5">
        <!-- Sticky Exam Progress & Timer Header -->
        <div class="sticky top-2.5 sm:top-3 z-20 bg-white/95 backdrop-blur-md rounded-2xl border border-stone-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 flex-1">
            <h1 class="text-base sm:text-lg font-black text-slate-900 leading-snug exam-text">${Utils.escapeHtml(exam.title)}</h1>
            <div id="stu-runner-progress" class="text-xs text-stone-600 font-semibold tabular-nums">
              أجبت عن ${countAnswered()} من ${questions.length} سؤال
            </div>
          </div>

          <div class="flex items-center gap-3 shrink-0">
            ${deadlineMs > 0 ? `
              <div id="stu-timer-box" class="px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 font-mono font-black text-sm tabular-nums">
                ${formatCountdown(Math.max(0, deadlineMs - Date.now()))}
              </div>
            ` : `
              <span class="text-xs font-bold text-stone-500">بدون مؤقت</span>
            `}
          </div>
        </div>

        <!-- Questions Sheet -->
        <div class="space-y-4">
          ${questions.map((q, idx) => {
            const ans = answers[q.id];
            let inputHtml = '';

            if (q.type === 'mcq') {
              const opts = Array.isArray(q.options) ? q.options : [];
              inputHtml = `
                <div class="space-y-2 pt-2">
                  ${opts.map((opt, oIdx) => `
                    <label class="stu-mcq-label flex items-center gap-3 min-h-[48px] px-4 py-3 rounded-xl border-2 cursor-pointer transition-all ${ans === oIdx ? 'bg-blue-50 border-blue-700 text-blue-950 font-bold' : 'bg-stone-50/70 border-stone-200 hover:border-blue-300 text-slate-800'}" data-q-id="${Utils.escapeHtml(q.id)}">
                      <input type="radio" name="stu_ans_${Utils.escapeHtml(q.id)}" value="${oIdx}" class="stu-mcq-radio w-4 h-4 accent-blue-900 cursor-pointer shrink-0" data-q-id="${Utils.escapeHtml(q.id)}" ${ans === oIdx ? 'checked' : ''} />
                      <span class="text-sm leading-relaxed min-w-0 exam-text">${Utils.escapeHtml(opt)}</span>
                    </label>
                  `).join('')}
                </div>
              `;
            } else if (q.type === 'true_false') {
              inputHtml = `
                <div class="grid grid-cols-2 gap-3 pt-2 max-w-md">
                  <label class="stu-tf-label flex items-center justify-center gap-2 min-h-[48px] rounded-xl border-2 cursor-pointer font-bold text-sm transition-all ${ans === true ? 'bg-emerald-50 border-emerald-600 text-emerald-950' : 'bg-stone-50/70 border-stone-200 hover:border-emerald-400 text-slate-800'}" data-q-id="${Utils.escapeHtml(q.id)}">
                    <input type="radio" name="stu_ans_${Utils.escapeHtml(q.id)}" value="true" class="stu-tf-radio w-4 h-4 accent-emerald-600 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" ${ans === true ? 'checked' : ''} />
                    <span>صح</span>
                  </label>
                  <label class="stu-tf-label flex items-center justify-center gap-2 min-h-[48px] rounded-xl border-2 cursor-pointer font-bold text-sm transition-all ${ans === false ? 'bg-rose-50 border-rose-500 text-rose-950' : 'bg-stone-50/70 border-stone-200 hover:border-rose-400 text-slate-800'}" data-q-id="${Utils.escapeHtml(q.id)}">
                    <input type="radio" name="stu_ans_${Utils.escapeHtml(q.id)}" value="false" class="stu-tf-radio w-4 h-4 accent-rose-600 cursor-pointer" data-q-id="${Utils.escapeHtml(q.id)}" ${ans === false ? 'checked' : ''} />
                    <span>خطأ</span>
                  </label>
                </div>
              `;
            } else {
              inputHtml = `
                <div class="pt-2">
                  <textarea rows="4" class="stu-essay-input w-full px-3.5 py-3 rounded-xl border border-stone-300 bg-white text-sm text-slate-900 leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-blue-600" data-q-id="${Utils.escapeHtml(q.id)}" placeholder="اكتب إجابتك المقالية هنا بوضوح...">${Utils.escapeHtml(String(ans || ''))}</textarea>
                </div>
              `;
            }

            return `
              <section class="bg-white rounded-2xl border border-stone-200/90 p-5 space-y-2.5 shadow-2xs">
                <div class="flex items-center justify-between text-xs text-stone-500 font-bold">
                  <span class="tabular-nums text-blue-950">السؤال ${idx + 1} · ${QUESTION_TYPE_LABELS[q.type] || ''}</span>
                  <span class="tabular-nums">${q.points} درجة</span>
                </div>
                <h2 class="text-sm sm:text-base font-bold text-slate-900 leading-relaxed exam-text">${Utils.escapeHtml(q.text)}</h2>
                ${inputHtml}
              </section>
            `;
          }).join('')}
        </div>

        <!-- Submit Footer -->
        <div class="bg-white rounded-2xl border border-stone-200/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="text-xs text-stone-600">تأكد من مراجعة جميع إجاباتك قبل تسليم الاختبار النهائي.</div>
          <button type="button" id="btn-stu-submit-exam" class="min-h-[46px] px-6 py-3 rounded-2xl bg-blue-900 hover:bg-blue-950 text-white font-black text-sm shadow-sm cursor-pointer">
            تسليم الاختبار الآن
          </button>
        </div>
      </div>
    `;

    const updateProgress = () => {
      const el = container.querySelector('#stu-runner-progress');
      if (el) el.textContent = `أجبت عن ${countAnswered()} من ${questions.length} سؤال`;
    };

    container.querySelectorAll('.stu-mcq-radio').forEach(radio => {
      radio.addEventListener('change', () => {
        const qId = radio.dataset.qId;
        answers[qId] = Number(radio.value);
        persistDraft();
        updateProgress();
        container.querySelectorAll(`.stu-mcq-label[data-q-id="${qId}"]`).forEach(lbl => {
          const checked = lbl.querySelector('input')?.checked;
          lbl.className = `stu-mcq-label flex items-center gap-3 min-h-[48px] px-4 py-3 rounded-xl border-2 cursor-pointer transition-all ${checked ? 'bg-blue-50 border-blue-700 text-blue-950 font-bold' : 'bg-stone-50/70 border-stone-200 hover:border-blue-300 text-slate-800'}`;
        });
      });
    });

    container.querySelectorAll('.stu-tf-radio').forEach(radio => {
      radio.addEventListener('change', () => {
        const qId = radio.dataset.qId;
        answers[qId] = radio.value === 'true';
        persistDraft();
        updateProgress();
        container.querySelectorAll(`.stu-tf-label[data-q-id="${qId}"]`).forEach(lbl => {
          const inp = lbl.querySelector('input');
          const checked = inp?.checked;
          const isTrueOpt = inp?.value === 'true';
          lbl.className = `stu-tf-label flex items-center justify-center gap-2 min-h-[48px] rounded-xl border-2 cursor-pointer font-bold text-sm transition-all ${checked ? (isTrueOpt ? 'bg-emerald-50 border-emerald-600 text-emerald-950' : 'bg-rose-50 border-rose-500 text-rose-950') : 'bg-stone-50/70 border-stone-200 text-slate-800'}`;
        });
      });
    });

    container.querySelectorAll('.stu-essay-input').forEach(ta => {
      ta.addEventListener('input', () => {
        answers[ta.dataset.qId] = ta.value;
        persistDraft();
        updateProgress();
      });
    });

    const finalizeSubmit = async ({ timedOut = false } = {}) => {
      if (this._isSubmittingStudentExam) return;
      this._isSubmittingStudentExam = true;
      this.clearTimers();

      const submitBtn = container.querySelector('#btn-stu-submit-exam');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = timedOut ? 'انتهى الوقت — جارٍ التسليم...' : 'جارٍ تسليم الاختبار...';
      }

      try {
        const submittedRecord = await ExamService.submitStudentExam({
          exam,
          student,
          answers,
          startedAt: startedAtIso,
          timedOut
        });
        this._recentSubmissionByExam[exam.id] = submittedRecord;
        this._recentExamSnapshotById[exam.id] = exam;
        this.activeStudentExamId = null;
        this.activeStudentViewResultId = null;
        this._setFocusedShellMode(false);
        this._lastSubmittedHiddenExamTitle = exam.title || 'الاختبار';
        Utils.showToast(timedOut ? 'انتهى وقت الاختبار وتم تسليم إجاباتك تلقائياً ✓' : 'تم تسليم الاختبار بنجاح ✓', 'success', 4000);
        try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
        await this.renderStudentPortal(container, student);
      } catch (err) {
        Utils.showToast(err.message || 'حدث خطأ أثناء تسليم الاختبار', 'error', 8000);
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'تسليم الاختبار الآن';
        }
      } finally {
        this._isSubmittingStudentExam = false;
      }
    };

    container.querySelector('#btn-stu-submit-exam')?.addEventListener('click', async () => {
      const answered = countAnswered();
      const missing = questions.length - answered;
      const msg = missing > 0
        ? `أجبت عن ${answered} من أصل ${questions.length} سؤال (تبقّى ${missing} بدون إجابة). هل تريد التسليم النهائي؟`
        : 'هل تريد تسليم الاختبار الآن؟';
      const ok = await Utils.confirm(msg, 'تأكيد تسليم الاختبار', { confirmText: 'تسليم الآن', variant: 'primary' });
      if (ok) {
        await finalizeSubmit({ timedOut: false });
      }
    });

    // Live countdown interval when timer is active
    if (deadlineMs > 0) {
      const sirenThresholdMs = Math.min(2 * 60 * 1000, Math.max(30 * 1000, Math.round(timerMs * 0.25)));
      const tick = () => {
        const rem = deadlineMs - Date.now();
        const box = container.querySelector('#stu-timer-box');
        if (rem <= 0) {
          if (box) {
            const sirenVal = box.querySelector('#stu-timer-siren-val');
            if (sirenVal) {
              sirenVal.textContent = '00:00';
            } else {
              box.textContent = '00:00';
            }
          }
          finalizeSubmit({ timedOut: true });
          return;
        }
        if (box) {
          const timeStr = formatCountdown(rem);
          if (rem <= sirenThresholdMs) {
            const existingSirenVal = box.querySelector('#stu-timer-siren-val');
            if (existingSirenVal) {
              existingSirenVal.textContent = timeStr;
            } else {
              box.className = 'police-siren-box inline-flex items-center justify-center gap-2.5 px-3.5 py-2 rounded-2xl border-2 text-slate-900 font-bold';
              box.innerHTML = `
                <span class="siren-beacon-red w-2.5 h-2.5 rounded-full bg-red-600 shrink-0" aria-hidden="true"></span>
                <span id="stu-timer-siren-val" dir="ltr" class="font-black text-slate-950 font-mono tabular-nums text-sm sm:text-base tracking-wider bg-white/90 px-2.5 py-0.5 rounded-lg border border-slate-200/80 shadow-2xs">${timeStr}</span>
                <span class="siren-beacon-blue w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0" aria-hidden="true"></span>
              `;
            }
          } else {
            box.textContent = timeStr;
            if (rem < 5 * 60 * 1000 && timerMs > 5 * 60 * 1000) {
              box.className = 'px-3.5 py-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 font-mono font-black text-sm tabular-nums';
            } else {
              box.className = 'px-3.5 py-2 rounded-xl bg-blue-50 border border-blue-200 text-blue-950 font-mono font-black text-sm tabular-nums';
            }
          }
        }
      };
      tick();
      this._studentTimerInterval = setInterval(tick, 1000);
    }
  },

};
