/**
 * Student View Controller for Platform «مرحلة التأهيل»
 * Renders student dashboard, assignment cards, interactive to-do list,
 * instant in-place optimistic recalculations, countdown timers, and celebration states.
 */

import { ProgressService } from './progressService.js';
import { AssignmentService } from './assignmentService.js';
import { Utils } from './utils.js';
import { Storage } from './storage.js';
import { UserService } from './userService.js';
import { NotificationService } from './notificationService.js';
import confetti from 'canvas-confetti';

/**
 * Curated motivational sayings, slogans, and poetic verses for students
 * - 'slogan': 3-line format (Dark -> Royal Blue -> Amber/Brown)
 * - 'verse': 2-line poetic couplet (صدر وعجز)
 * Normalization: Cleaned without tatweel/kashida
 */
const MOTIVATIONAL_QUOTES = [
  {
    type: 'slogan',
    lines: [
      { text: 'إذا لم تكن أسدا بالعزم ..', cls: 'text-slate-800 font-bold' },
      { text: 'غزالًا في السبق', cls: 'text-blue-950 font-extrabold my-0.5' },
      { text: 'فلا تتثعلب', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'أنا لها ..', cls: 'text-blue-950 font-extrabold' },
      { text: 'حتى أنالها', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'قوي التوكّل لا يُهزم ،', cls: 'text-slate-800 font-bold' },
      { text: 'و مُلح الدعاء', cls: 'text-blue-950 font-extrabold my-0.5' },
      { text: 'لا يُخذل', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'أما تفاهة السير ..', cls: 'text-blue-950 font-extrabold' },
      { text: 'فليست لك', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'فليس يجني ثمار الفوز يانعة ..', cls: 'text-slate-800 font-bold' },
      { text: 'من جنة العلم', cls: 'text-blue-950 font-extrabold my-0.5' },
      { text: 'إلا صادق الهمم', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'لن تنال الراحة', cls: 'text-blue-950 font-extrabold' },
      { text: 'بالراحة', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'إنما النصر', cls: 'text-blue-950 font-extrabold' },
      { text: 'صبر ساعة', cls: 'text-amber-800 font-black' }
    ]
  },
  {
    type: 'verse',
    lines: [
      { text: 'سَنَظلُّ في جبل الرماة وخلفَنا', cls: 'text-slate-900 font-bold' },
      { text: 'صَوتُ النبيّ يهُزنا لا تبرحوا', cls: 'text-amber-800 font-black mt-1' }
    ]
  },
  {
    type: 'verse',
    lines: [
      { text: 'وذا الدِّينُ أَجدِر أنْ يَقُومَ بِهِ فَتًى', cls: 'text-slate-900 font-bold' },
      { text: 'أَمِينٌ لِأَعبَاءِ الأَمَانَةِ حَامِلُ', cls: 'text-amber-800 font-black mt-1' }
    ]
  },
  {
    type: 'verse',
    lines: [
      { text: 'ليست جُهودُ المرءِ تصنعُ مجدهُ', cls: 'text-slate-900 font-bold' },
      { text: 'إن لَم يكُن توفيقُهُ مِن خالِقه', cls: 'text-amber-800 font-black mt-1' }
    ]
  },
  {
    type: 'verse',
    lines: [
      { text: 'أنتَ الرّجاءُ وأنتَ ذُخرُ الأمّةِ', cls: 'text-slate-900 font-bold' },
      { text: 'وَبِكَ الثغورُ سَتَمتَلي في رِفعَةِ', cls: 'text-amber-800 font-black mt-1' }
    ]
  }
];

export const StudentView = {
  expandedAssignmentIds: new Set(), // Track which assignment dropdowns are currently open
  draftSelectionsByType: new Map(), // Track in-progress course-registration choices (type -> assignmentId)
  _countdownInterval: null,
  _lastAssignmentHandler: null,
  _quoteInterval: null,
  _reorderTimeout: null,
  _currentQuoteIndex: 0,
  _isQuotePaused: false,
  _isQuoteAnimating: false,
  _quoteTouchStartX: 0,

  /**
   * Helper to compute remaining days / hours to assignment deadline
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
      const formattedTime = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
      return {
        isExpired: false,
        isUrgent: true,
        hours,
        minutes,
        seconds,
        formattedTime,
        label: `متبقي ${hours} س و ${minutes} د (${formattedTime})`
      };
    }

    const days = Math.ceil(diff / oneDayMs);
    let daysWord = 'يوم';
    if (days === 1) daysWord = 'يوم واحد';
    else if (days === 2) daysWord = 'يومان';
    else if (days >= 3 && days <= 10) daysWord = `${days} أيام`;
    else daysWord = `${days} يوم`;

    return {
      isExpired: false,
      isUrgent: false,
      days,
      label: `متبقي ${daysWord}`
    };
  },

  /**
   * Render the student view into container
   */
  async render(container, student) {
    if (!container || !student) return;

    if (this._countdownInterval) {
      clearInterval(this._countdownInterval);
      this._countdownInterval = null;
    }
    if (this._quoteInterval) {
      clearInterval(this._quoteInterval);
      this._quoteInterval = null;
    }
    if (this._reorderTimeout) {
      clearTimeout(this._reorderTimeout);
      this._reorderTimeout = null;
    }

    container.innerHTML = `
      <div class="space-y-5">
        <!-- Student Hero Banner with Islamic Geometric Trim & Royal Blue -->
        <section class="card bg-gradient-to-l from-slate-950 via-blue-950 to-blue-900 text-white p-6 sm:p-7 rounded-3xl shadow-xl shadow-blue-950/20 border border-amber-400/35 relative overflow-hidden transition-all">
          <!-- Subtle Islamic Geometric Pattern Backdrop -->
          <div class="absolute inset-0 bg-[radial-gradient(#f59e0b_1px,transparent_1px)] opacity-[0.07] [background-size:20px_20px] pointer-events-none"></div>
          <div class="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none"></div>
          <div class="absolute bottom-0 left-0 -ml-16 -mb-16 w-64 h-64 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>

          <div class="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div class="space-y-2 flex-1 min-w-0">
              <div id="student-hero-badges" class="flex items-center gap-2 flex-wrap">
                ${student.mahadName ? `
                  <span class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-black text-amber-300 bg-amber-500/20 border border-amber-400/50 backdrop-blur-md shadow-xs">
                    <span class="text-amber-200 font-bold">محضن:</span>
                    <span class="text-white font-extrabold tracking-wide">${Utils.escapeHtml(student.mahadName)}</span>
                  </span>
                ` : ''}
              </div>

              <h2 class="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-white flex items-center gap-2.5">
                <span>مرحبًا، ${Utils.escapeHtml(student.name)}</span>
                <span class="text-amber-400 text-2xl animate-bounce">👋</span>
              </h2>
            </div>

            <!-- Subtle Vertical Line Linking Narrative & Overall Status -->
            <div class="hidden md:block w-px self-stretch bg-gradient-to-b from-transparent via-amber-400/30 to-transparent mx-1"></div>
            
            <!-- Overall Progress Summary with Dynamic Circular Progress Ring -->
            <div id="student-hero-score" class="flex items-center gap-4 bg-white/10 hover:bg-white/[0.14] transition-all backdrop-blur-md p-4 sm:p-5 rounded-2xl border border-amber-400/40 self-start md:self-auto shrink-0 shadow-lg shadow-black/10">
              <div class="relative w-14 h-14 shrink-0 flex items-center justify-center">
                <svg class="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                  <circle cx="28" cy="28" r="22" class="text-blue-900/90 stroke-current" stroke-width="4.5" fill="transparent" />
                  <circle id="student-hero-ring" cx="28" cy="28" r="22" class="text-amber-400 stroke-current transition-all duration-700 ease-out" stroke-width="4.5" stroke-linecap="round" fill="transparent" stroke-dasharray="138.2" stroke-dashoffset="138.2" />
                </svg>
                <div class="absolute inset-0 flex items-center justify-center text-amber-300">
                  <svg class="w-5 h-5 text-amber-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                </div>
              </div>

              <div class="text-right">
                <div class="text-xs text-amber-200/90 font-medium">نسبة الإنجاز العامة</div>
                <div class="text-2xl sm:text-3xl font-extrabold text-amber-300 tabular-nums tracking-tight" id="student-hero-pct">—%</div>
              </div>
            </div>
          </div>
        </section>

        <!-- Prominent Centered Remaining Days Countdown Widget -->
        <div id="student-deadline-pill" class="w-full flex justify-center items-center my-2 sm:my-3"></div>

        <!-- Section Header -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-b border-stone-200 pb-3">
          <div class="flex items-center gap-2.5 flex-wrap">
            <h3 id="student-section-heading" class="text-lg font-bold text-slate-900">خطة التكاليف المقررة</h3>
            <span class="text-xs font-semibold text-stone-500 tabular-nums" id="student-assignments-count">—</span>
          </div>
        </div>

        <!-- Course-Registration Table Slot (shown before enrollment or when new types are published) -->
        <div id="student-registration-slot" class="space-y-4 hidden"></div>

        <!-- Assignments Container -->
        <div id="student-assignments-list" class="space-y-4">
          <div class="text-center py-12 text-slate-400">جارٍ تحميل التكاليف...</div>
        </div>

        <!-- Poetic Wisdom & Motivational Quotes Carousel at the Bottom of the Page -->
        <section id="student-quote-card" class="relative mt-8 mb-4 overflow-hidden rounded-2xl bg-gradient-to-r from-amber-50/70 via-stone-50 to-amber-50/70 border border-amber-300/40 p-5 sm:p-6 shadow-xs text-center select-none group" role="region" aria-label="مقولة تحفيزية">
          <div class="absolute inset-0 bg-[radial-gradient(#c4973b_1px,transparent_1px)] opacity-10 [background-size:16px_16px] pointer-events-none"></div>
          
          <div class="relative z-10 max-w-xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
            <!-- Previous Quote Button -->
            <button type="button" id="quote-prev-btn" class="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-stone-400 hover:text-amber-800 hover:bg-amber-100/70 active:scale-90 transition-all opacity-40 group-hover:opacity-100 focus:opacity-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500/40 cursor-pointer shrink-0" aria-label="العبارة السابقة" title="العبارة السابقة">
              <svg class="w-4 h-4 rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7" />
              </svg>
            </button>

            <!-- Dynamic Quote Container with Smooth Fade Transition -->
            <div id="quote-content-wrapper" class="flex-1 min-w-0 transition-opacity duration-350 ease-in-out">
              <div class="flex items-center justify-center gap-2 mb-2 opacity-75">
                <span class="w-8 h-px bg-gradient-to-l from-amber-500 to-transparent"></span>
                <span class="text-amber-700 text-xs">✦</span>
                <span class="w-8 h-px bg-gradient-to-r from-amber-500 to-transparent"></span>
              </div>

              <blockquote id="quote-text-container" class="font-serif min-h-[4.75rem] flex flex-col items-center justify-center" style="font-family: var(--font-calligraphy), serif;">
                <!-- Populated dynamically -->
              </blockquote>

              <div class="flex items-center justify-center gap-2 mt-2 opacity-75">
                <span class="w-8 h-px bg-gradient-to-l from-amber-500 to-transparent"></span>
                <span class="text-amber-700 text-xs">✦</span>
                <span class="w-8 h-px bg-gradient-to-r from-amber-500 to-transparent"></span>
              </div>
            </div>

            <!-- Next Quote Button -->
            <button type="button" id="quote-next-btn" class="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-stone-400 hover:text-amber-800 hover:bg-amber-100/70 active:scale-90 transition-all opacity-40 group-hover:opacity-100 focus:opacity-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500/40 cursor-pointer shrink-0" aria-label="العبارة التالية" title="العبارة التالية">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>

          <!-- Pagination Indicator Dots -->
          <div id="quote-dots-container" class="relative z-10 flex items-center justify-center gap-1.5 mt-3 pt-1" role="tablist" aria-label="مؤشرات العبارات">
            <!-- Populated dynamically -->
          </div>
        </section>
      </div>
    `;

    await this.refresh(student);
    this.initQuoteCarousel();
  },

  /**
   * Refresh stats, registration table (if needed), and enrolled assignment cards
   */
  async refresh(student) {

    // Hydrate enrolledAssignmentIds from local cache if undefined on student object
    if (!Array.isArray(student.enrolledAssignmentIds)) {
      try {
        const storedUser = UserService.getAllLocalUsers().find(u => u.id === student.id);
        if (storedUser && Array.isArray(storedUser.enrolledAssignmentIds)) {
          student.enrolledAssignmentIds = [...storedUser.enrolledAssignmentIds];
        } else {
          const backupRaw = localStorage.getItem('taheel_student_enroll_' + student.id);
          if (backupRaw) {
            const parsed = JSON.parse(backupRaw);
            if (Array.isArray(parsed)) student.enrolledAssignmentIds = parsed;
          }
        }
      } catch (_) {}
    }

    const allAssignments = await AssignmentService.getAllAssignments();
    const reg = AssignmentService.getStudentRegistrationStatus(allAssignments, student);

    const headingEl = document.getElementById('student-section-heading');
    const countEl = document.getElementById('student-assignments-count');
    const regSlot = document.getElementById('student-registration-slot');
    const listEl = document.getElementById('student-assignments-list');
    const heroPct = document.getElementById('student-hero-pct');
    const heroRing = document.getElementById('student-hero-ring');

    // Update unified deadline countdown widget whenever published assignments exist
    const publishedEndDates = reg.published.map(a => a.endDate).filter(Boolean).sort();
    const latestPublishedEndDate = publishedEndDates.length > 0 ? publishedEndDates[publishedEndDates.length - 1] : null;
    this.mountDeadlineCountdown(latestPublishedEndDate);

    // 1. No published assignments available yet
    if (reg.status === 'empty') {
      if (headingEl) headingEl.textContent = 'جدول التكاليف الجديدة';
      if (countEl) countEl.textContent = 'بانتظار النشر';
      if (heroPct) heroPct.textContent = '0%';
      if (heroRing) heroRing.style.strokeDashoffset = '138.2';
      if (regSlot) {
        regSlot.innerHTML = '';
        regSlot.classList.add('hidden');
      }
      if (listEl) {
        const notifEnv = NotificationService.getEnvironmentInfo();
        const isNotifGranted = notifEnv.permission === 'granted';

        listEl.classList.remove('hidden');
        listEl.innerHTML = `
          <div class="empty-state text-center py-10 sm:py-12 px-5 bg-white rounded-2xl border border-stone-200 space-y-5 shadow-2xs">
            <div class="w-12 h-12 mx-auto rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-900">
              <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
            </div>

            <h4 class="text-sm sm:text-base font-extrabold text-slate-900 max-w-md mx-auto leading-relaxed">
              نشكرك على حرصك .. لا توجد تكاليف جديدة حاليًا
            </h4>

            <div class="max-w-md mx-auto pt-4 border-t border-stone-100 flex flex-col items-center gap-3">
              <p class="text-xs sm:text-sm font-bold text-slate-700 leading-relaxed">
                تأكد من تفعيل الإشعارات حتى يصلك الجديد
              </p>
              <button
                type="button"
                id="btn-empty-enable-notif"
                class="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer active:scale-95 shadow-xs ${
                  isNotifGranted
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                    : 'bg-blue-900 hover:bg-blue-950 text-white border border-blue-900'
                }">
                <svg class="w-5 h-5 shrink-0 ${isNotifGranted ? 'text-emerald-700' : 'text-amber-300'}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/>
                </svg>
                <span id="btn-empty-enable-notif-label">${isNotifGranted ? 'الإشعارات مفعّلة ✓' : 'تفعيل الإشعارات'}</span>
              </button>
            </div>
          </div>
        `;

        const enableBtn = listEl.querySelector('#btn-empty-enable-notif');
        enableBtn?.addEventListener('click', async () => {
          const currentEnv = NotificationService.getEnvironmentInfo();
          if (currentEnv.requiresIOSInstall) {
            window.App?.openIOSInstallModal?.();
            return;
          }
          if (currentEnv.permission === 'granted') {
            try {
              await NotificationService.syncExistingPermissionIfGranted(student);
            } catch (_) {}
            Utils.showToast('الإشعارات مفعّلة على جهازك بالفعل ✓', 'success');
            return;
          }
          const labelEl = enableBtn.querySelector('#btn-empty-enable-notif-label');
          enableBtn.disabled = true;
          if (labelEl) labelEl.textContent = 'جارٍ التفعيل...';
          try {
            await NotificationService.enableNotificationsForUser(student);
            Utils.showToast('تم تفعيل الإشعارات على جهازك بنجاح ✓', 'success');
            window.App?.updateHeaderNotifBadge?.();
            window.App?.renderNotificationActivationBanner?.();
            enableBtn.disabled = false;
            enableBtn.className = 'inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer active:scale-95 shadow-xs bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100';
            const iconEl = enableBtn.querySelector('svg');
            if (iconEl) iconEl.setAttribute('class', 'w-5 h-5 shrink-0 text-emerald-700');
            if (labelEl) labelEl.textContent = 'الإشعارات مفعّلة ✓';
          } catch (err) {
            if (err.message === 'IOS_INSTALL_REQUIRED') {
              window.App?.openIOSInstallModal?.();
            } else {
              Utils.showToast(err.message || 'تعذر تفعيل الإشعارات', 'error');
            }
            enableBtn.disabled = false;
            if (labelEl) labelEl.textContent = 'تفعيل الإشعارات';
          }
        });
      }
      this.checkFirstTimeWelcomeModal(student);
      return;
    }

    // 2. Student has NOT registered their assignments yet -> Show Course-Registration Table
    if (reg.status === 'needs_registration') {
      if (headingEl) headingEl.textContent = 'تسجيل التكاليف الجديدة';
      if (countEl) countEl.textContent = `${reg.published.length} تكليفات متاحة · ${reg.availableTypes.length} أنواع`;
      if (heroPct) heroPct.textContent = '0%';
      if (heroRing) heroRing.style.strokeDashoffset = '138.2';
      if (listEl) {
        listEl.innerHTML = '';
        listEl.classList.add('hidden');
      }
      if (regSlot) {
        regSlot.classList.remove('hidden');
        this.renderRegistrationTable(regSlot, student, reg.published, reg.availableTypes, [], { isCompletion: false });
      }
      this.checkFirstTimeWelcomeModal(student);
      return;
    }

    // 3. Student is registered (or needs completion for newly added types)
    const stats = await ProgressService.getStudentOverallStats(student.id, allAssignments, student);

    if (heroPct) heroPct.textContent = `${stats.overallPercentage}%`;
    if (heroRing) {
      const circumference = 138.2;
      const offset = circumference - (stats.overallPercentage / 100) * circumference;
      heroRing.style.strokeDashoffset = `${offset}`;
    }

    if (headingEl) headingEl.textContent = 'خطة التكاليف المقررة';

    if (regSlot) {
      if (reg.status === 'needs_completion') {
        const missingAsgs = reg.published.filter(a => reg.missingTypes.includes(AssignmentService.getAssignmentType(a)));
        regSlot.classList.remove('hidden');
        this.renderRegistrationTable(regSlot, student, missingAsgs, reg.missingTypes, reg.enrolledIds, { isCompletion: true });
      } else {
        regSlot.innerHTML = '';
        regSlot.classList.add('hidden');
      }
    }

    if (listEl) listEl.classList.remove('hidden');
    this.renderAssignments(student, stats);

    // Check first-time student welcome pledge modal
    this.checkFirstTimeWelcomeModal(student);
  },

  /**
   * Helper to render and live-tick the centered deadline countdown widget
   */
  mountDeadlineCountdown(latestEndDate) {
    const deadlinePillEl = document.getElementById('student-deadline-pill');
    if (this._countdownInterval) {
      clearInterval(this._countdownInterval);
      this._countdownInterval = null;
    }

    const updateDeadlinePill = () => {
      if (!deadlinePillEl) return;
      if (!latestEndDate) {
        deadlinePillEl.innerHTML = '';
        return;
      }
      const deadlineInfo = this.getRemainingDeadlineInfo(latestEndDate);
      if (!deadlineInfo) {
        deadlinePillEl.innerHTML = '';
        return;
      }

      if (deadlineInfo.isExpired) {
        deadlinePillEl.innerHTML = `
          <div class="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-2xl bg-stone-100 border border-stone-200 text-stone-700 text-xs font-bold shadow-2xs">
            <span>انتهت المهلة المحددة لتسليم التكاليف</span>
          </div>
        `;
      } else if (deadlineInfo.isUrgent) {
        const timeString = `${String(deadlineInfo.hours).padStart(2, '0')}:${String(deadlineInfo.minutes).padStart(2, '0')}:${String(deadlineInfo.seconds).padStart(2, '0')}`;
        const existingTimerEl = deadlinePillEl.querySelector('#student-siren-timer');
        if (existingTimerEl) {
          existingTimerEl.textContent = timeString;
        } else {
          deadlinePillEl.innerHTML = `
            <div class="police-siren-box inline-flex items-center justify-center gap-3 px-4 sm:px-5 py-2.5 rounded-2xl border-2 text-slate-900 text-xs font-bold">
              <span class="siren-beacon-red w-3 h-3 rounded-full bg-red-600 shrink-0" aria-hidden="true"></span>
              <div class="flex items-center gap-2">
                <span class="font-extrabold text-red-900">المهلة المتبقية للتسليم:</span>
                <span id="student-siren-timer" dir="ltr" class="font-black text-slate-950 font-serif tabular-nums text-base sm:text-lg tracking-wider bg-white/90 px-2.5 py-0.5 rounded-lg border border-slate-200/80 shadow-2xs">${timeString}</span>
              </div>
              <span class="siren-beacon-blue w-3 h-3 rounded-full bg-blue-600 shrink-0" aria-hidden="true"></span>
            </div>
          `;
        }
      } else {
        const daysUnitLabel = (deadlineInfo.days >= 3 && deadlineInfo.days <= 10) ? 'أيام' : 'يوم';
        deadlinePillEl.innerHTML = `
          <div class="inline-flex items-center justify-center gap-3 px-5 py-2 rounded-2xl bg-gradient-to-r from-amber-50/95 via-white to-amber-50/95 border border-amber-300/80 shadow-xs transition-all">
            <div class="w-7 h-7 rounded-lg bg-amber-100/90 flex items-center justify-center text-amber-700 shrink-0 border border-amber-200/80">
              <svg class="w-3.5 h-3.5 text-amber-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-amber-900/90">المهلة المتبقية للتسليم:</span>
              <div class="flex items-baseline gap-1">
                <span class="text-xl font-black text-amber-950 font-serif tabular-nums tracking-tight">${deadlineInfo.days}</span>
                <span class="text-xs font-extrabold text-amber-800">${daysUnitLabel}</span>
              </div>
            </div>
          </div>
        `;
      }
    };

    updateDeadlinePill();
    if (latestEndDate) {
      const deadlineInfo = this.getRemainingDeadlineInfo(latestEndDate);
      if (deadlineInfo && !deadlineInfo.isExpired) {
        const intervalMs = deadlineInfo.isUrgent ? 1000 : 60000;
        this._countdownInterval = setInterval(updateDeadlinePill, intervalMs);
      }
    }
  },

  /**
   * Render the University Course-Registration style Assignments Table for students
   * Rule: Student MUST select exactly 1 assignment from each available type, then click Confirm.
   */
  renderRegistrationTable(container, student, catalogAssignments, requiredTypes, existingEnrolledIds = [], { isCompletion = false } = {}) {
    if (!container) return;

    // Prune stale draft selections that no longer exist in catalogAssignments
    const catalogMap = new Map(catalogAssignments.map(a => [a.id, a]));
    for (const [typeKey, asgId] of Array.from(this.draftSelectionsByType.entries())) {
      if (!requiredTypes.includes(typeKey) || !catalogMap.has(asgId)) {
        this.draftSelectionsByType.delete(typeKey);
      }
    }

    const renderInner = () => {
      const selectedCount = requiredTypes.filter(t => this.draftSelectionsByType.has(t)).length;
      const missingTypes = requiredTypes.filter(t => !this.draftSelectionsByType.has(t));
      const allTypesSelected = requiredTypes.length > 0 && missingTypes.length === 0;

      // Preview equal 100-point distribution across final chosen assignments
      const finalPreviewCount = existingEnrolledIds.length + selectedCount;
      const previewBase = finalPreviewCount > 0 ? Math.floor(100 / finalPreviewCount) : 0;
      const previewRem = finalPreviewCount > 0 ? (100 % finalPreviewCount) : 0;
      const previewBreakdownText = finalPreviewCount > 0
        ? Array.from({ length: finalPreviewCount }, (_, i) => `${previewBase + (i < previewRem ? 1 : 0)} نقطة`).join(' + ')
        : '';

      container.innerHTML = `
        <div class="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-xs">
          <!-- Table Header & Instructions -->
          <div class="p-4 sm:p-5 border-b border-stone-200/90 bg-stone-50/70 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 class="text-sm sm:text-base font-black text-slate-900">
                  ${isCompletion ? 'استكمال تسجيل التكاليف المضافة حديثاً' : 'جدول تسجيل التكاليف الجديدة'}
                </h4>
                <p class="text-xs text-stone-600 mt-0.5 leading-relaxed">
                  اختر <strong class="text-slate-900">تكليفاً واحداً من كل نوع</strong> بالضغط على أيقونة <strong class="text-blue-900 font-mono">(+)</strong>، وعند اكتمال اختيارك اضغط <strong class="text-emerald-800">تأكيد</strong> لاعتمادها.
                </p>
              </div>
              <div class="text-xs font-bold text-slate-700 tabular-nums shrink-0">
                ${selectedCount} / ${requiredTypes.length} أنواع مختارة
              </div>
            </div>

            <!-- Required Types Checklist Strip -->
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
              ${requiredTypes.map(typeName => {
                const chosenId = this.draftSelectionsByType.get(typeName);
                const chosenAsg = chosenId ? catalogMap.get(chosenId) : null;
                return `
                  <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs transition-colors ${
                    chosenAsg
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-white border-stone-200 text-slate-700'
                  }">
                    <div class="min-w-0 flex-1">
                      <div class="font-black text-slate-900">${Utils.escapeHtml(typeName)}</div>
                      <div class="text-[11px] truncate ${chosenAsg ? 'text-emerald-800 font-semibold' : 'text-stone-500'}">
                        ${chosenAsg ? Utils.escapeHtml(chosenAsg.title) : 'مطلوب اختيار تكليف واحد'}
                      </div>
                    </div>
                    <span class="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 font-black text-xs ${
                      chosenAsg ? 'bg-emerald-600 text-white' : 'bg-stone-100 text-stone-400'
                    }" aria-hidden="true">${chosenAsg ? '✓' : '—'}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Registration List: Mobile Cards (sm:hidden) -->
          <div class="sm:hidden divide-y divide-stone-200/80">
            ${catalogAssignments.map(asg => {
              const typeName = AssignmentService.getAssignmentType(asg);
              const levelText = AssignmentService.getAssignmentLevel(asg);
              const chosenIdForType = this.draftSelectionsByType.get(typeName);
              const isSelected = chosenIdForType === asg.id;
              const typeHasOtherSelected = Boolean(chosenIdForType && !isSelected);
              const subtasksCount = Array.isArray(asg.subtasks) ? asg.subtasks.length : 0;

              return `
                <div class="p-4 flex items-center justify-between gap-3 transition-colors ${
                  isSelected ? 'bg-emerald-50/60' : 'bg-white'
                }">
                  <div class="min-w-0 flex-1 space-y-1">
                    <div class="flex items-center gap-1.5 flex-wrap text-[11px] font-bold">
                      <span class="px-2 py-0.5 rounded-md bg-blue-50 text-blue-950 border border-blue-100">${Utils.escapeHtml(typeName)}</span>
                      ${levelText !== '-' ? `<span class="px-2 py-0.5 rounded-md bg-stone-100 text-slate-700 border border-stone-200">المستوى: ${Utils.escapeHtml(levelText)}</span>` : ''}
                      ${subtasksCount > 0 ? `<span class="text-stone-500 tabular-nums">${subtasksCount} مهام فرعية</span>` : ''}
                    </div>
                    <div class="text-sm font-black text-slate-950 leading-snug">${Utils.escapeHtml(asg.title)}</div>
                    ${asg.description ? `<p class="text-[11px] text-stone-500 line-clamp-2 leading-relaxed">${Utils.escapeHtml(asg.description)}</p>` : ''}
                  </div>

                  <button
                    type="button"
                    class="btn-reg-toggle inline-flex items-center justify-center w-11 h-11 rounded-xl border transition-all cursor-pointer shrink-0 active:scale-95 focus-visible:outline-2 focus-visible:outline-blue-800 ${
                      isSelected
                        ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white shadow-xs'
                        : (typeHasOtherSelected
                            ? 'bg-stone-50 hover:bg-blue-900 border-stone-300 hover:border-blue-900 text-stone-600 hover:text-white'
                            : 'bg-blue-50/80 hover:bg-blue-900 border-blue-200 hover:border-blue-900 text-blue-900 hover:text-white')
                    }"
                    data-asg-id="${asg.id}"
                    data-asg-type="${Utils.escapeHtml(typeName)}"
                    aria-pressed="${isSelected ? 'true' : 'false'}"
                    aria-label="${isSelected ? 'إلغاء اختيار ' + Utils.escapeHtml(asg.title) : 'إضافة ' + Utils.escapeHtml(asg.title)}"
                    title="${isSelected ? 'تمت الإضافة — انقر للإلغاء' : (typeHasOtherSelected ? 'استبدال اختيارك لهذا النوع' : 'إضافة إلى جدولك')}">
                    ${isSelected
                      ? `<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6" d="M5 13l4 4L19 7"/></svg>`
                      : `<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M12 5v14m7-7H5"/></svg>`
                    }
                  </button>
                </div>
              `;
            }).join('')}
          </div>

          <!-- Registration Table: Desktop (hidden sm:block) -->
          <div class="hidden sm:block overflow-x-auto">
            <table class="w-full text-right border-collapse">
              <thead>
                <tr class="border-b border-stone-200 bg-stone-50/50 text-[11px] sm:text-xs font-bold text-stone-600">
                  <th class="py-3 px-4 font-bold">اسم التكليف</th>
                  <th class="py-3 px-3 sm:px-4 font-bold whitespace-nowrap">النوع</th>
                  <th class="py-3 px-3 sm:px-4 font-bold whitespace-nowrap">المستوى</th>
                  <th class="py-3 px-3 sm:px-4 font-bold text-center whitespace-nowrap w-20">إضافة</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-stone-200/80 text-xs sm:text-sm">
                ${catalogAssignments.map(asg => {
                  const typeName = AssignmentService.getAssignmentType(asg);
                  const levelText = AssignmentService.getAssignmentLevel(asg);
                  const chosenIdForType = this.draftSelectionsByType.get(typeName);
                  const isSelected = chosenIdForType === asg.id;
                  const typeHasOtherSelected = Boolean(chosenIdForType && !isSelected);
                  const subtasksCount = Array.isArray(asg.subtasks) ? asg.subtasks.length : 0;

                  return `
                    <tr class="transition-colors ${
                      isSelected
                        ? 'bg-emerald-50/60'
                        : 'bg-white hover:bg-stone-50/80'
                    }">
                      <td class="py-3.5 px-4">
                        <div class="font-bold text-slate-950 leading-snug">${Utils.escapeHtml(asg.title)}</div>
                        ${(asg.description || subtasksCount > 0) ? `
                          <div class="text-[11px] text-stone-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                            ${subtasksCount > 0 ? `<span class="tabular-nums">${subtasksCount} مهام فرعية</span>` : ''}
                            ${(subtasksCount > 0 && asg.description) ? `<span aria-hidden="true">·</span>` : ''}
                            ${asg.description ? `<span class="truncate max-w-md">${Utils.escapeHtml(asg.description)}</span>` : ''}
                          </div>
                        ` : ''}
                      </td>
                      <td class="py-3.5 px-3 sm:px-4 whitespace-nowrap font-bold text-blue-950">
                        ${Utils.escapeHtml(typeName)}
                      </td>
                      <td class="py-3.5 px-3 sm:px-4 whitespace-nowrap font-semibold ${levelText === '-' ? 'text-stone-400' : 'text-slate-700'}">
                        ${Utils.escapeHtml(levelText)}
                      </td>
                      <td class="py-3 px-3 sm:px-4 text-center">
                        <button
                          type="button"
                          class="btn-reg-toggle inline-flex items-center justify-center w-10 h-10 rounded-xl border transition-all cursor-pointer active:scale-95 focus-visible:outline-2 focus-visible:outline-blue-800 ${
                            isSelected
                              ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-600 text-white shadow-xs'
                              : (typeHasOtherSelected
                                  ? 'bg-stone-50 hover:bg-blue-900 border-stone-300 hover:border-blue-900 text-stone-600 hover:text-white'
                                  : 'bg-blue-50/80 hover:bg-blue-900 border-blue-200 hover:border-blue-900 text-blue-900 hover:text-white')
                          }"
                          data-asg-id="${asg.id}"
                          data-asg-type="${Utils.escapeHtml(typeName)}"
                          aria-pressed="${isSelected ? 'true' : 'false'}"
                          aria-label="${isSelected ? 'إلغاء اختيار ' + Utils.escapeHtml(asg.title) : 'إضافة ' + Utils.escapeHtml(asg.title)}"
                          title="${isSelected ? 'تمت الإضافة — انقر للإلغاء' : (typeHasOtherSelected ? 'استبدال اختيارك لهذا النوع' : 'إضافة إلى جدولك')}">
                          ${isSelected
                            ? `<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6" d="M5 13l4 4L19 7"/></svg>`
                            : `<svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" d="M12 5v14m7-7H5"/></svg>`
                          }
                        </button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>

          <!-- Footer Status & Confirm Action -->
          <div class="p-4 sm:p-5 border-t border-stone-200 bg-stone-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="space-y-0.5 text-xs">
              ${allTypesSelected ? `
                <div class="font-black text-emerald-900">اكتمل اختيارك لجميع الأنواع المطلوبة ✓</div>
                <div class="text-stone-600 tabular-nums">توزيع النقاط التلقائي: <strong class="text-slate-900">${previewBreakdownText}</strong> (الإجمالي 100 نقطة)</div>
              ` : `
                <div class="font-bold text-slate-800">اختر تكليفاً واحداً من كل نوع للمتابعة</div>
                <div class="text-stone-500">المتبقي اختياره: <strong class="text-amber-900">${missingTypes.map(t => Utils.escapeHtml(t)).join(' · ')}</strong></div>
              `}
            </div>

            ${allTypesSelected ? `
              <button
                type="button"
                id="btn-confirm-student-registration"
                class="px-5 py-2.5 min-h-[44px] rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.98] text-white text-xs sm:text-sm font-black shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center gap-2">
                <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>
                <span>${isCompletion ? 'تأكيد إضافة التكاليف' : 'تأكيد واعتماد التكاليف'}</span>
              </button>
            ` : ''}
          </div>
        </div>
      `;

      // Bind "+" / "✓" toggle buttons
      container.querySelectorAll('.btn-reg-toggle').forEach(btn => {
        btn.addEventListener('click', () => {
          const asgId = btn.dataset.asgId;
          const asgType = btn.dataset.asgType;
          if (!asgId || !asgType) return;

          const currentForType = this.draftSelectionsByType.get(asgType);
          if (currentForType === asgId) {
            this.draftSelectionsByType.delete(asgType);
          } else {
            this.draftSelectionsByType.set(asgType, asgId);
          }
          renderInner();
        });
      });

      // Bind Confirm button (only rendered when all required types have 1 selection)
      const confirmBtn = container.querySelector('#btn-confirm-student-registration');
      if (confirmBtn) {
        confirmBtn.addEventListener('click', async () => {
          const newlyChosenIds = requiredTypes
            .map(t => this.draftSelectionsByType.get(t))
            .filter(Boolean);

          if (newlyChosenIds.length !== requiredTypes.length) {
            Utils.showToast('يرجى اختيار تكليف واحد من كل نوع قبل التأكيد.', 'warning');
            return;
          }

          const chosenNames = newlyChosenIds
            .map(id => {
              const a = catalogMap.get(id);
              return a ? `• ${a.title} (${AssignmentService.getAssignmentType(a)})` : '';
            })
            .filter(Boolean)
            .join('\n');

          const ok = await Utils.confirm(
            `هل أنت متأكد من اعتماد هذه التكاليف؟ ستُنزل رسمياً في خطتك وتُوزّع الـ 100 نقطة بالتساوي:\n\n${chosenNames}`,
            'تأكيد تسجيل التكاليف'
          );
          if (!ok) return;

          confirmBtn.disabled = true;
          confirmBtn.textContent = 'جارٍ الاعتماد والحفظ...';

          try {
            const finalIds = Array.from(new Set([...existingEnrolledIds, ...newlyChosenIds]));
            await UserService.enrollStudentAssignments(student.id, finalIds);
            student.enrolledAssignmentIds = finalIds;
            this.draftSelectionsByType.clear();
            Utils.showToast('تم اعتماد تكاليفك بنجاح وتوزيع الـ 100 نقطة بالتساوي ✓', 'success');
            await this.refresh(student);
          } catch (err) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = isCompletion ? 'تأكيد إضافة التكاليف' : 'تأكيد واعتماد التكاليف';
            Utils.showToast(err.message || 'تعذّر حفظ تسجيل التكاليف، حاول مجدداً.', 'error');
          }
        });
      }
    };

    renderInner();
  },

  /**
   * Render assignment cards in a unified streamlined layout
   */
  async renderAssignments(student, preloadedStats = null) {
    const listEl = document.getElementById('student-assignments-list');
    const countEl = document.getElementById('student-assignments-count');
    const deadlinePillEl = document.getElementById('student-deadline-pill');
    if (!listEl) return;

    const stats = preloadedStats || await ProgressService.getStudentOverallStats(student.id, null, student);
    let items = [...stats.assignmentDetails];

    // Preserve original index & sort: incomplete first, completed at bottom
    const itemsWithIndex = items.map((item, originalIndex) => ({
      ...item,
      originalIndex
    }));

    itemsWithIndex.sort((a, b) => {
      const aDone = a.stats.isCompleted || a.stats.percentage >= 100;
      const bDone = b.stats.isCompleted || b.stats.percentage >= 100;
      if (!aDone && bDone) return -1;
      if (aDone && !bDone) return 1;
      return a.originalIndex - b.originalIndex;
    });

    items = itemsWithIndex;

    if (countEl) {
      countEl.textContent = `${items.length} تكليفات معتمدة · ${stats.totalMaxPoints} نقطة`;
    }

    // Unified Period & Countdown Compact Header Badge
    const allAsgs = items.map(d => d.assignment);
    const endDates = allAsgs.map(a => a.endDate).filter(Boolean).sort();
    const latestEndDate = endDates.length > 0 ? endDates[endDates.length - 1] : null;

    const updateDeadlinePill = () => {
      if (!deadlinePillEl) return;
      if (!latestEndDate) {
        deadlinePillEl.innerHTML = '';
        return;
      }

      const deadlineInfo = this.getRemainingDeadlineInfo(latestEndDate);
      if (!deadlineInfo) {
        deadlinePillEl.innerHTML = '';
        return;
      }

      if (deadlineInfo.isExpired) {
        deadlinePillEl.innerHTML = `
          <div class="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-2xl bg-stone-100 border border-stone-200 text-stone-700 text-xs font-bold shadow-2xs">
            <span class="w-2 h-2 rounded-full bg-stone-400"></span>
            <span>انتهت المهلة المحددة لتسليم التكاليف</span>
          </div>
        `;
      } else if (deadlineInfo.isUrgent) {
        // Less than 24 hours: Visual police-siren alternating red/blue alert box
        const timeString = `${String(deadlineInfo.hours).padStart(2, '0')}:${String(deadlineInfo.minutes).padStart(2, '0')}:${String(deadlineInfo.seconds).padStart(2, '0')}`;
        const existingTimerEl = deadlinePillEl.querySelector('#student-siren-timer');
        if (existingTimerEl) {
          existingTimerEl.textContent = timeString;
        } else {
          deadlinePillEl.innerHTML = `
            <div class="police-siren-box inline-flex items-center justify-center gap-3 px-4 sm:px-5 py-2.5 rounded-2xl border-2 text-slate-900 text-xs font-bold">
              <span class="siren-beacon-red w-3 h-3 rounded-full bg-red-600 shrink-0" aria-hidden="true"></span>
              <div class="flex items-center gap-2">
                <span class="font-extrabold text-red-900">المهلة المتبقية للتسليم:</span>
                <span id="student-siren-timer" dir="ltr" class="font-black text-slate-950 font-serif tabular-nums text-base sm:text-lg tracking-wider bg-white/90 px-2.5 py-0.5 rounded-lg border border-slate-200/80 shadow-2xs">${timeString}</span>
              </div>
              <span class="siren-beacon-blue w-3 h-3 rounded-full bg-blue-600 shrink-0" aria-hidden="true"></span>
            </div>
          `;
        }
      } else {
        // Standard remaining days: Compact, sleek & elegant centered badge
        const daysUnitLabel = (deadlineInfo.days >= 3 && deadlineInfo.days <= 10) ? 'أيام' : 'يوم';

        deadlinePillEl.innerHTML = `
          <div class="inline-flex items-center justify-center gap-3 px-5 py-2 rounded-2xl bg-gradient-to-r from-amber-50/95 via-white to-amber-50/95 border border-amber-300/80 shadow-xs hover:border-amber-400 transition-all">
            <div class="w-7 h-7 rounded-lg bg-amber-100/90 flex items-center justify-center text-amber-700 shrink-0 border border-amber-200/80">
              <svg class="w-3.5 h-3.5 text-amber-700 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-amber-900/90">المهلة المتبقية للتسليم:</span>
              <div class="flex items-baseline gap-1">
                <span class="text-xl font-black text-amber-950 font-serif tabular-nums tracking-tight">${deadlineInfo.days}</span>
                <span class="text-xs font-extrabold text-amber-800">${daysUnitLabel}</span>
              </div>
            </div>
          </div>
        `;
      }
    };

    updateDeadlinePill();

    // Set up live ticking timer
    if (this._countdownInterval) clearInterval(this._countdownInterval);
    if (latestEndDate) {
      const deadlineInfo = this.getRemainingDeadlineInfo(latestEndDate);
      if (deadlineInfo && !deadlineInfo.isExpired) {
        const intervalMs = deadlineInfo.isUrgent ? 1000 : 60000;
        this._countdownInterval = setInterval(() => {
          updateDeadlinePill();
        }, intervalMs);
      }
    }

    if (items.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state text-center py-12 px-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
          <div class="w-12 h-12 mx-auto mb-3 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
          </div>
          <h4 class="text-base font-semibold text-slate-800 mb-1">لا توجد تكاليف مقررة حالياً</h4>
          <p class="text-xs text-slate-500">سيتم إدراج التكاليف الجديدة فور اعتمادها من قِبل الإدارة.</p>
        </div>
      `;
      return;
    }

    const renderCardHtml = (item) => {
      const asg = item.assignment;
      const s = item.stats;
      const completed = item.completedSubtaskIds || [];
      const isDone = s.isCompleted || s.percentage >= 100;
      const subtasks = asg.subtasks || [];

      // Find the first incomplete subtask index to highlight as the next immediate milestone
      let nextImmediateSubtaskId = null;
      if (!isDone && !s.isExpired) {
        const nextSub = subtasks.find(sub => !completed.includes(sub.id));
        if (nextSub) nextImmediateSubtaskId = nextSub.id;
      }

      // External resource button positioned as a clear secondary action
      let sourceBtn = '';
      if (asg.sourceUrl) {
        sourceBtn = `
          <div class="pt-2">
            <a href="${Utils.escapeHtml(asg.sourceUrl)}" target="_blank" rel="noopener noreferrer" 
               class="inline-flex items-center gap-2 min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-bold text-blue-900 bg-blue-50 hover:bg-blue-100 active:scale-[0.98] rounded-xl transition-all border border-blue-200 hover:border-blue-300 shadow-2xs group cursor-pointer"
               title="فتح المصادر المرفقة في علامة تبويب جديدة">
              <span>فتح مصادر ومقررات التكليف</span>
              <svg class="w-4 h-4 text-blue-700 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
              </svg>
            </a>
          </div>
        `;
      }

      const statusBadge = isDone
        ? `<span class="card-status-badge inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200 shadow-2xs shrink-0">
            <span class="w-2 h-2 rounded-full bg-emerald-600 inline-block"></span>
            <span>مكتمل</span>
           </span>`
        : (s.isExpired
          ? `<span class="card-status-badge inline-flex items-center text-xs font-semibold text-stone-500 bg-stone-100 px-3 py-1 rounded-full border border-stone-200 shrink-0">
              منتهي الصلاحية
             </span>`
          : `<span class="card-status-badge inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-200/90 shrink-0">
              <span class="w-2 h-2 rounded-full bg-amber-500 inline-block animate-pulse"></span>
              <span>قيد الإنجاز</span>
             </span>`);

      // Progress bar color: Green for done, Blue for in-progress
      const progressColor = isDone ? 'bg-emerald-600' : 'bg-blue-700';

      // Check if this assignment card's subtasks dropdown is open
      const isExpanded = this.expandedAssignmentIds.has(asg.id);

      return `
        <article class="assignment-card card rounded-2xl border transition-all duration-300 overflow-hidden ${
          isDone 
            ? 'border-emerald-200/80 bg-stone-50/50 shadow-2xs' 
            : (s.isExpired 
                ? 'border-stone-200 bg-stone-50/70' 
                : 'border-stone-200/90 bg-white shadow-xs hover:border-blue-300 hover:shadow-md')
        }" data-asg-id="${asg.id}" data-order="${item.originalIndex}" data-is-done="${isDone ? '1' : '0'}">
          
          <div class="p-5 sm:p-6 space-y-4">
            
            <!-- Streamlined Header: Title + Clean Type/Level/Points Metadata + Step Count -->
            <div class="space-y-2.5">
              <div class="flex items-start justify-between gap-3 flex-wrap">
                <div class="space-y-1 min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    ${statusBadge}
                    <h4 class="card-asg-title text-base sm:text-lg font-black tracking-tight ${isDone ? 'text-slate-800 line-through decoration-emerald-500/50' : 'text-slate-950'}">
                      ${Utils.escapeHtml(asg.title)}
                    </h4>
                  </div>
                  <div class="flex items-center gap-2 text-xs text-stone-500 font-semibold flex-wrap">
                    <span class="text-blue-950 font-bold">${Utils.escapeHtml(AssignmentService.getAssignmentType(asg))}</span>
                    ${AssignmentService.getAssignmentLevel(asg) !== '-' ? `<span aria-hidden="true">·</span><span>المستوى: ${Utils.escapeHtml(AssignmentService.getAssignmentLevel(asg))}</span>` : ''}
                    <span aria-hidden="true">·</span>
                    <span class="tabular-nums font-bold text-slate-700">${s.totalPoints} نقطة</span>
                  </div>
                </div>

                <!-- Single Clean Progress Step Counter with Native Typography -->
                <div class="text-xs font-bold text-slate-700 tabular-nums shrink-0 pt-0.5">
                  <span class="card-step-counter ${isDone ? 'text-emerald-700' : 'text-blue-900'} font-extrabold">${s.completedCount} من ${s.totalSubtasks} خطوات</span>
                </div>
              </div>

              <!-- Thin Unified Progress Bar Directly Under Header -->
              <div class="w-full bg-stone-100 rounded-full h-2 overflow-hidden">
                <div class="card-progress-bar h-full rounded-full transition-all duration-500 ease-out ${progressColor}"
                     style="width: ${s.percentage}%"></div>
              </div>

              ${asg.description ? `
                <p class="text-xs sm:text-sm text-stone-600 leading-relaxed font-normal pt-1">
                  ${Utils.escapeHtml(asg.description)}
                </p>
              ` : ''}

              ${sourceBtn}
            </div>

            <!-- Single Clean Toggle Button with Rotating Chevron -->
            <button type="button" 
                    class="toggle-subtasks-btn w-full min-h-[48px] flex items-center justify-between px-4 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100/80 active:bg-stone-200/70 border border-stone-200/80 transition-all font-bold text-xs sm:text-sm text-slate-800 focus:outline-hidden group cursor-pointer"
                    data-asg-id="${asg.id}">
              <div class="flex items-center gap-2.5">
                <svg class="chevron-icon w-4 h-4 text-stone-500 transition-transform duration-300 ease-in-out ${isExpanded ? 'rotate-180 text-blue-900' : 'group-hover:text-slate-800'}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7" />
                </svg>
                <span class="toggle-btn-label">${isExpanded ? 'إخفاء خطوات التكليف' : 'عرض خطوات التكليف'}</span>
              </div>
            </button>
          </div>

          <!-- Seamless Subtasks List with Thin Dividers and Zero Nested Border Clutter -->
          <div id="subtasks-container-${asg.id}" class="border-t border-stone-200/80 bg-stone-50/40 p-4 sm:p-6 transition-all duration-300 ${isExpanded ? '' : 'hidden'}">
            
            <!-- Friendly, Clear Tip -->
            <div class="flex items-center justify-between pb-3 text-xs text-stone-600 font-medium border-b border-stone-200/60 mb-2">
              <span>انقر على المربع لتسجيل إنجاز كل خطوة:</span>
              <span class="tip-step-counter text-[11px] text-stone-500 tabular-nums">${s.completedCount} / ${s.totalSubtasks}</span>
            </div>

            <!-- Unified List Divided by Subtle Hairlines -->
            <div class="divide-y divide-stone-200/70 bg-white rounded-2xl border border-stone-200/90 shadow-2xs overflow-hidden">
              ${subtasks.map((sub, idx) => {
                const isChecked = completed.includes(sub.id);
                const isNextStep = sub.id === nextImmediateSubtaskId;
                const disabledAttr = s.isExpired ? 'disabled' : '';

                // Step status styling: Green for done, Blue for current active next step, Stone for upcoming
                let rowBgClass = 'hover:bg-stone-50/80';
                if (isChecked) {
                  rowBgClass = 'bg-stone-50/60';
                } else if (isNextStep) {
                  rowBgClass = 'bg-blue-50/40 ring-1 ring-inset ring-blue-400/50';
                }

                return `
                  <label class="subtask-row flex items-center justify-between p-4 sm:p-4.5 transition-all duration-200 ${rowBgClass} ${s.isExpired ? 'cursor-not-allowed' : 'cursor-pointer'}">
                    
                    <div class="flex items-center gap-3.5 flex-1 min-w-0">
                      
                      <!-- Large 28-32px Checkbox with 48px Touch Target & Smooth SVG Feedback -->
                      <div class="relative flex items-center justify-center shrink-0 w-8 h-8">
                        <input type="checkbox" 
                                class="subtask-checkbox peer sr-only" 
                                data-asg-id="${asg.id}" 
                                data-sub-id="${sub.id}"
                                data-points="${Number.isFinite(Number(sub.points)) ? Number(sub.points) : 0}"
                                ${isChecked ? 'checked' : ''} 
                                ${disabledAttr}>
                        
                        <!-- Custom Tactile Checkbox Box: 28px min size -->
                        <div class="custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs 
                                    ${isChecked 
                                      ? 'bg-emerald-600 border-emerald-600 text-white scale-105 shadow-sm shadow-emerald-600/20' 
                                      : (isNextStep 
                                          ? 'border-blue-600 bg-white hover:border-blue-700 hover:bg-blue-50/50' 
                                          : 'border-stone-300 bg-white hover:border-stone-400')}">
                          <svg class="w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-200 ${isChecked ? 'scale-100 opacity-100' : 'scale-50 opacity-0'}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                      </div>

                      <!-- Step Number Circle: Clean sequence indicator with native Arabic font (always retains step number) -->
                      <div data-step-index="${idx + 1}" class="step-number-circle w-6 h-6 rounded-full flex items-center justify-center tabular-nums font-bold text-xs shrink-0 transition-colors ${
                        isChecked 
                          ? 'bg-emerald-100 text-emerald-800' 
                          : (isNextStep 
                              ? 'bg-blue-100 text-blue-900 border border-blue-400/80 shadow-xs' 
                              : 'bg-stone-100 text-stone-500')
                      }">
                        ${idx + 1}
                      </div>

                      <!-- Step Title Text -->
                      <span class="step-title-text text-xs sm:text-sm ${isChecked ? 'line-through text-stone-500 font-medium' : (isNextStep ? 'text-blue-950 font-bold' : 'text-slate-900 font-medium')} leading-relaxed flex-1 min-w-0">
                        ${Utils.escapeHtml(sub.title)}
                      </span>
                    </div>
                  </label>
                `;
              }).join('')}
            </div>

            <!-- Serene Celebration Card When 100% Completed (shown temporarily upon completion) -->
            <div class="card-celebration hidden mt-4 p-4 rounded-2xl bg-emerald-50/90 border border-emerald-200/90 flex items-center gap-3.5 text-emerald-950 shadow-2xs transition-all duration-500 overflow-hidden">
              <div class="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-lg shrink-0 shadow-xs">
                ✓
              </div>
              <div class="space-y-0.5">
                <div class="text-sm font-black text-emerald-900">هنيئاً لك إتمام هذا التكليف بالكامل! 🎉</div>
                <div class="text-xs text-emerald-800/90 font-medium leading-relaxed">
                  بارك الله في همتك وعلمك ونفع بك ورزقك الإخلاص والقبول.
                </div>
              </div>
            </div>
          </div>
        </article>
      `;
    };

    const incompleteItems = items.filter(it => !(it.stats.isCompleted || it.stats.percentage >= 100));
    const completedItems = items.filter(it => (it.stats.isCompleted || it.stats.percentage >= 100));

    let html = incompleteItems.map(item => renderCardHtml(item)).join('');

    if (completedItems.length > 0 && incompleteItems.length > 0) {
      html += `
        <div id="completed-assignments-divider" class="flex items-center gap-3 pt-4 pb-1 select-none">
          <div class="h-px bg-stone-200/80 flex-1"></div>
          <span class="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200/80 shadow-2xs">
            <svg class="w-3.5 h-3.5 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>
            <span>التكاليف المكتملة (${completedItems.length})</span>
          </span>
          <div class="h-px bg-stone-200/80 flex-1"></div>
        </div>
      `;
    }

    html += completedItems.map(item => renderCardHtml(item)).join('');
    listEl.innerHTML = html;

    // Attach Collapsible Dropdown toggle listeners with smooth DOM animation
    listEl.querySelectorAll('.toggle-subtasks-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const asgId = btn.dataset.asgId;
        const containerEl = document.getElementById(`subtasks-container-${asgId}`);
        if (!containerEl) return;

        const isCurrentlyOpen = this.expandedAssignmentIds.has(asgId);
        const chevron = btn.querySelector('.chevron-icon');
        const label = btn.querySelector('.toggle-btn-label');

        if (isCurrentlyOpen) {
          this.expandedAssignmentIds.delete(asgId);
          containerEl.classList.add('hidden');
          if (chevron) chevron.classList.remove('rotate-180', 'text-blue-900');
          if (label) label.textContent = 'عرض خطوات التكليف';
        } else {
          this.expandedAssignmentIds.add(asgId);
          containerEl.classList.remove('hidden');
          if (chevron) chevron.classList.add('rotate-180', 'text-blue-900');
          if (label) label.textContent = 'إخفاء خطوات التكليف';
        }
      });
    });

    // Helper to dynamically reorder cards: incomplete first (in original order), then divider, then completed (in original order)
    const updateListOrder = () => {
      const allCards = Array.from(listEl.querySelectorAll('.assignment-card'));
      const incCards = [];
      const compCards = [];

      allCards.forEach(c => {
        if (c.dataset.isDone === '1') {
          compCards.push(c);
        } else {
          incCards.push(c);
        }
      });

      incCards.sort((a, b) => parseInt(a.dataset.order || '0', 10) - parseInt(b.dataset.order || '0', 10));
      compCards.sort((a, b) => parseInt(a.dataset.order || '0', 10) - parseInt(b.dataset.order || '0', 10));

      let divEl = document.getElementById('completed-assignments-divider');
      if (compCards.length > 0 && incCards.length > 0) {
        if (!divEl) {
          divEl = document.createElement('div');
          divEl.id = 'completed-assignments-divider';
          divEl.className = 'flex items-center gap-3 pt-4 pb-1 select-none';
        }
        divEl.innerHTML = `
          <div class="h-px bg-stone-200/80 flex-1"></div>
          <span class="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1 rounded-full border border-emerald-200/80 shadow-2xs">
            <svg class="w-3.5 h-3.5 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>
            <span>التكاليف المكتملة (${compCards.length})</span>
          </span>
          <div class="h-px bg-stone-200/80 flex-1"></div>
        `;
      } else if (divEl) {
        divEl.remove();
        divEl = null;
      }

      incCards.forEach(c => listEl.appendChild(c));
      if (divEl) listEl.appendChild(divEl);
      compCards.forEach(c => listEl.appendChild(c));
    };

    // Helper to dynamically update row classes, single checkmark, and active blue highlight for all steps in a card
    const updateCardStepsVisualState = (card) => {
      const rows = Array.from(card.querySelectorAll('.subtask-row'));
      // Find the first unchecked index
      let nextUncheckedIdx = -1;
      for (let i = 0; i < rows.length; i++) {
        const checkbox = rows[i].querySelector('.subtask-checkbox');
        if (checkbox && !checkbox.checked) {
          nextUncheckedIdx = i;
          break;
        }
      }

      rows.forEach((row, i) => {
        const checkbox = row.querySelector('.subtask-checkbox');
        const isChecked = checkbox ? checkbox.checked : false;
        const isNextStep = (i === nextUncheckedIdx);

        const customBox = row.querySelector('.custom-check-box');
        const checkSvg = customBox ? customBox.querySelector('svg') : null;
        const circle = row.querySelector('.step-number-circle');
        const titleSpan = row.querySelector('.step-title-text');
        const stepNum = circle ? (circle.dataset.stepIndex || (i + 1)) : (i + 1);

        // 1. Row Background & Blue Border Highlight
        if (isChecked) {
          row.className = 'subtask-row flex items-center justify-between p-4 sm:p-4.5 transition-all duration-200 bg-stone-50/60 cursor-pointer';
        } else if (isNextStep) {
          row.className = 'subtask-row flex items-center justify-between p-4 sm:p-4.5 transition-all duration-200 bg-blue-50/50 ring-1 ring-inset ring-blue-500/60 shadow-2xs cursor-pointer';
        } else {
          row.className = 'subtask-row flex items-center justify-between p-4 sm:p-4.5 transition-all duration-200 hover:bg-stone-50/70 cursor-pointer opacity-85 hover:opacity-100';
        }

        // 2. Custom Checkbox Box
        if (customBox) {
          if (isChecked) {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs bg-emerald-600 border-emerald-600 text-white scale-105 shadow-sm shadow-emerald-600/20';
          } else if (isNextStep) {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs border-blue-600 bg-white hover:border-blue-700 hover:bg-blue-50/60 ring-2 ring-blue-400/30';
          } else {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs border-stone-300 bg-white hover:border-stone-400';
          }
        }

        // 3. Checkbox SVG icon (ONLY ONE checkmark appears here!)
        if (checkSvg) {
          if (isChecked) {
            checkSvg.setAttribute('class', 'w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-200 scale-100 opacity-100 text-white');
          } else {
            checkSvg.setAttribute('class', 'w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-200 scale-50 opacity-0');
          }
        }

        // 4. Step Number Circle: ALWAYS retains stepNum, NEVER '✓'
        if (circle) {
          circle.textContent = String(stepNum);
          if (isChecked) {
            circle.className = 'step-number-circle w-6 h-6 rounded-full flex items-center justify-center tabular-nums font-bold text-xs shrink-0 transition-colors bg-emerald-100 text-emerald-800';
          } else if (isNextStep) {
            circle.className = 'step-number-circle w-6 h-6 rounded-full flex items-center justify-center tabular-nums font-extrabold text-xs shrink-0 transition-colors bg-blue-100 text-blue-900 border border-blue-400/80 shadow-xs';
          } else {
            circle.className = 'step-number-circle w-6 h-6 rounded-full flex items-center justify-center tabular-nums font-bold text-xs shrink-0 transition-colors bg-stone-100 text-stone-500';
          }
        }

        // 5. Step Title Text
        if (titleSpan) {
          if (isChecked) {
            titleSpan.className = 'step-title-text text-xs sm:text-sm line-through text-stone-500 font-medium leading-relaxed flex-1 min-w-0';
          } else if (isNextStep) {
            titleSpan.className = 'step-title-text text-xs sm:text-sm text-blue-950 font-black leading-relaxed flex-1 min-w-0';
          } else {
            titleSpan.className = 'step-title-text text-xs sm:text-sm text-slate-800 font-medium leading-relaxed flex-1 min-w-0';
          }
        }
      });
    };

    // Attach checkbox event listeners with INSTANT OPTIMISTIC IN-PLACE UI UPDATES & SEQUENTIAL ENFORCEMENT
    listEl.querySelectorAll('.subtask-checkbox').forEach(chk => {
      chk.addEventListener('change', async () => {
        const asgId = chk.dataset.asgId;
        const isChecked = chk.checked;
        const card = chk.closest('.assignment-card');
        if (!card) return;

        const allCardCheckboxes = Array.from(card.querySelectorAll('.subtask-checkbox'));
        const currentIndex = allCardCheckboxes.indexOf(chk);

        // Sequential Step Completion Validation:
        if (isChecked) {
          // Verify that all prior steps are completed
          let firstUnchecked = -1;
          for (let i = 0; i < currentIndex; i++) {
            if (!allCardCheckboxes[i].checked) {
              firstUnchecked = i;
              break;
            }
          }
          if (firstUnchecked > -1) {
            chk.checked = false; // Revert change
            const priorTitle = card.querySelectorAll('.step-title-text')[firstUnchecked]?.textContent?.trim() || '';
            Utils.showToast(`يرجى إنجاز الخطوات بالترتيب، ابدأ أولاً بالخطوة (${firstUnchecked + 1})${priorTitle ? ': «' + priorTitle + '»' : ''}`, 'warning');
            
            // Subtle pulse animation on the required next step
            const targetRow = card.querySelectorAll('.subtask-row')[firstUnchecked];
            if (targetRow) {
              targetRow.classList.add('animate-pulse');
              setTimeout(() => targetRow.classList.remove('animate-pulse'), 1200);
            }
            return;
          }
        } else {
          // Unchecking / Reverting: smoothly uncheck all subsequent steps in this assignment
          for (let i = currentIndex + 1; i < allCardCheckboxes.length; i++) {
            allCardCheckboxes[i].checked = false;
          }
        }

        // 1. Instant in-place Visual Update for all rows in this card (0ms)
        // Moves the active blue highlight immediately to the next step, keeps number in circle!
        updateCardStepsVisualState(card);

        // 2. Instant in-place Card Progress Calculation (0ms)
        const checkedCardCheckboxes = Array.from(card.querySelectorAll('.subtask-checkbox:checked'));
        const totalSub = allCardCheckboxes.length;
        const doneSub = checkedCardCheckboxes.length;
        const percentage = totalSub > 0 ? Math.round((doneSub / totalSub) * 100) : 0;
        const isAllDone = totalSub > 0 && doneSub === totalSub;

        const previousDoneState = card.dataset.isDone === '1';
        card.dataset.isDone = isAllDone ? '1' : '0';

        if (isAllDone) {
          card.className = 'assignment-card card rounded-2xl border transition-all duration-300 overflow-hidden border-emerald-200/80 bg-stone-50/50 shadow-2xs';
        } else {
          card.className = 'assignment-card card rounded-2xl border transition-all duration-300 overflow-hidden border-stone-200/90 bg-white shadow-xs hover:border-blue-300 hover:shadow-md';
        }

        const counterText = card.querySelector('.card-step-counter');
        if (counterText) {
          counterText.textContent = `${doneSub} من ${totalSub} خطوات`;
          counterText.className = `card-step-counter ${isAllDone ? 'text-emerald-700' : 'text-blue-900'} font-extrabold`;
        }

        const tipCounter = card.querySelector('.tip-step-counter');
        if (tipCounter) tipCounter.textContent = `${doneSub} / ${totalSub}`;

        const bar = card.querySelector('.card-progress-bar');
        if (bar) {
          bar.style.width = `${percentage}%`;
          bar.className = `card-progress-bar h-full rounded-full transition-all duration-500 ease-out ${isAllDone ? 'bg-emerald-600' : 'bg-blue-700'}`;
        }

        const badgeWrapper = card.querySelector('.card-status-badge');
        if (badgeWrapper) {
          badgeWrapper.innerHTML = isAllDone
            ? `<span class="w-2 h-2 rounded-full bg-emerald-600 inline-block"></span><span>مكتمل</span>`
            : `<span class="w-2 h-2 rounded-full bg-amber-500 inline-block animate-pulse"></span><span>قيد الإنجاز</span>`;
          badgeWrapper.className = `card-status-badge inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border shadow-2xs shrink-0 ${isAllDone ? 'text-emerald-800 bg-emerald-50 border-emerald-200' : 'text-amber-800 bg-amber-50 border-amber-200/90'}`;
        }

        const cardTitle = card.querySelector('.card-asg-title');
        if (cardTitle) {
          if (isAllDone) {
            cardTitle.classList.add('line-through', 'decoration-emerald-500/50');
          } else {
            cardTitle.classList.remove('line-through', 'decoration-emerald-500/50');
          }
        }

        const celebCard = card.querySelector('.card-celebration');
        if (celebCard && !isAllDone) {
          celebCard.classList.add('hidden');
          celebCard.style.opacity = '';
          celebCard.style.maxHeight = '';
          if (card._celebTimer) {
            clearTimeout(card._celebTimer);
            card._celebTimer = null;
          }
        }

        // Trigger celebratory fireworks and show congratulatory phrase once then disappear
        if (isAllDone && !previousDoneState) {
          StudentView.triggerCompletionFireworks();
          StudentView.showCompletionCelebrationMessage(card);
        }

        // Live Reordering: Incomplete assignments stay at the top, completed assignments drop to the bottom in order
        if (previousDoneState !== isAllDone) {
          if (this._reorderTimeout) clearTimeout(this._reorderTimeout);
          this._reorderTimeout = setTimeout(() => {
            updateListOrder();
          }, isAllDone ? 600 : 250);
        }

        // 3. Accurate in-place Overall Hero Progress Ring Update (0ms)
        let totalAllPoints = 0;
        let earnedAllPoints = 0;
        const allCheckboxes = Array.from(listEl.querySelectorAll('.subtask-checkbox'));
        allCheckboxes.forEach(c => {
          const parsedPts = Number(c.dataset.points);
          const pts = Number.isFinite(parsedPts) ? parsedPts : 0;
          totalAllPoints += pts;
          if (c.checked) {
            earnedAllPoints += pts;
          }
        });

        const overallPct = totalAllPoints > 0 ? Math.round((earnedAllPoints / totalAllPoints) * 100) : 0;

        const heroPct = document.getElementById('student-hero-pct');
        const heroRing = document.getElementById('student-hero-ring');
        if (heroPct) heroPct.textContent = `${overallPct}%`;
        if (heroRing) {
          const circumference = 138.2;
          const offset = circumference - (overallPct / 100) * circumference;
          heroRing.style.strokeDashoffset = `${offset}`;
        }

        // 4. Background Persistence with Direct Exact Subtask List (Non-blocking async)
        const currentlyCheckedIds = checkedCardCheckboxes.map(c => c.dataset.subId);
        ProgressService.saveAssignmentSubtasks(student.id, asgId, currentlyCheckedIds).catch(err => {
          console.warn('Progress save notice:', err);
        });
      });
    });
  },

  /**
   * Initialize motivational quotes carousel with rotation, swipe, and controls
   */
  initQuoteCarousel() {
    const card = document.getElementById('student-quote-card');
    const prevBtn = document.getElementById('quote-prev-btn');
    const nextBtn = document.getElementById('quote-next-btn');
    const textContainer = document.getElementById('quote-text-container');
    const dotsContainer = document.getElementById('quote-dots-container');
    if (!card || !textContainer) return;

    // Pick an initial quote different from the previous visit/login
    const total = MOTIVATIONAL_QUOTES.length;
    const lastStored = localStorage.getItem('taheel_last_quote_index');
    let chosenIndex = 0;
    if (lastStored !== null) {
      const last = parseInt(lastStored, 10);
      let candidate = Math.floor(Math.random() * total);
      if (candidate === last) {
        candidate = (candidate + 1) % total;
      }
      chosenIndex = candidate;
    } else {
      chosenIndex = Math.floor(Math.random() * total);
    }
    localStorage.setItem('taheel_last_quote_index', String(chosenIndex));
    this._currentQuoteIndex = chosenIndex;

    // Render initial content and dots
    this.renderQuoteContent(chosenIndex);
    this.renderQuoteDots(chosenIndex);

    // Navigation buttons
    if (prevBtn) {
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.prevQuote();
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.nextQuote();
      });
    }

    // Dots delegation
    if (dotsContainer) {
      dotsContainer.addEventListener('click', (e) => {
        const dot = e.target.closest('.quote-dot');
        if (dot && dot.dataset.index !== undefined) {
          e.stopPropagation();
          const targetIdx = parseInt(dot.dataset.index, 10);
          if (targetIdx !== this._currentQuoteIndex) {
            this.goToQuote(targetIdx);
          }
        }
      });
    }

    // Pause on hover or focus
    card.addEventListener('mouseenter', () => { this._isQuotePaused = true; });
    card.addEventListener('mouseleave', () => { this._isQuotePaused = false; });
    card.addEventListener('focusin', () => { this._isQuotePaused = true; });
    card.addEventListener('focusout', () => { this._isQuotePaused = false; });

    // Touch swipe support on mobile devices
    card.addEventListener('touchstart', (e) => {
      this._isQuotePaused = true;
      if (e.touches && e.touches[0]) {
        this._quoteTouchStartX = e.touches[0].clientX;
      }
    }, { passive: true });

    card.addEventListener('touchend', (e) => {
      this._isQuotePaused = false;
      if (e.changedTouches && e.changedTouches[0]) {
        const deltaX = e.changedTouches[0].clientX - this._quoteTouchStartX;
        if (Math.abs(deltaX) > 40) {
          // RTL layout: swipe left goes to next quote, swipe right goes to previous
          if (deltaX < 0) {
            this.nextQuote();
          } else {
            this.prevQuote();
          }
        }
      }
    }, { passive: true });

    // Auto-rotation every 15 seconds if user does NOT prefer reduced motion
    const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!prefersReducedMotion) {
      if (this._quoteInterval) clearInterval(this._quoteInterval);
      this._quoteInterval = setInterval(() => {
        if (!this._isQuotePaused) {
          this.nextQuote();
        }
      }, 15000);
    }
  },

  /**
   * Render quote content formatted appropriately for slogans (3 lines) or verses (2 lines)
   */
  renderQuoteContent(index) {
    const textContainer = document.getElementById('quote-text-container');
    if (!textContainer) return;
    const q = MOTIVATIONAL_QUOTES[index];
    if (!q) return;

    if (q.type === 'verse') {
      textContainer.className = 'font-serif text-sm sm:text-base md:text-lg font-bold leading-relaxed min-h-[4.75rem] flex flex-col items-center justify-center space-y-1';
      textContainer.innerHTML = q.lines.map(line => `
        <span class="block ${line.cls}">${Utils.escapeHtml(line.text)}</span>
      `).join('');
    } else {
      textContainer.className = 'font-serif text-base sm:text-lg md:text-xl font-bold leading-relaxed min-h-[4.75rem] flex flex-col items-center justify-center';
      textContainer.innerHTML = q.lines.map(line => `
        <span class="block ${line.cls}">${Utils.escapeHtml(line.text)}</span>
      `).join('');
    }
  },

  /**
   * Render pagination dots
   */
  renderQuoteDots(activeIndex) {
    const dotsContainer = document.getElementById('quote-dots-container');
    if (!dotsContainer) return;
    dotsContainer.innerHTML = MOTIVATIONAL_QUOTES.map((_, i) => `
      <button type="button" class="quote-dot transition-all duration-300 rounded-full h-1.5 cursor-pointer ${
        i === activeIndex 
          ? 'w-5 bg-amber-700 shadow-2xs' 
          : 'w-1.5 bg-stone-300 hover:bg-amber-400'
      }" data-index="${i}" aria-label="العبارة ${i + 1}" role="tab" aria-selected="${i === activeIndex}">
      </button>
    `).join('');
  },

  /**
   * Update active status on existing dots
   */
  updateQuoteDots(activeIndex) {
    const dotsContainer = document.getElementById('quote-dots-container');
    if (!dotsContainer) return;
    const dots = dotsContainer.querySelectorAll('.quote-dot');
    dots.forEach((dot, i) => {
      const isActive = i === activeIndex;
      dot.className = `quote-dot transition-all duration-300 rounded-full h-1.5 cursor-pointer ${
        isActive ? 'w-5 bg-amber-700 shadow-2xs' : 'w-1.5 bg-stone-300 hover:bg-amber-400'
      }`;
      dot.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
  },

  /**
   * Transition to a specific quote with smooth fade effect
   */
  goToQuote(newIndex) {
    if (this._isQuoteAnimating) return;
    const wrapper = document.getElementById('quote-content-wrapper');
    if (!wrapper) {
      this._currentQuoteIndex = newIndex;
      this.renderQuoteContent(newIndex);
      this.updateQuoteDots(newIndex);
      return;
    }

    this._isQuoteAnimating = true;
    wrapper.style.opacity = '0';

    setTimeout(() => {
      this._currentQuoteIndex = newIndex;
      this.renderQuoteContent(newIndex);
      this.updateQuoteDots(newIndex);
      localStorage.setItem('taheel_last_quote_index', String(newIndex));
      wrapper.style.opacity = '1';
      setTimeout(() => {
        this._isQuoteAnimating = false;
      }, 350);
    }, 220);
  },

  /**
   * Advance to next quote
   */
  nextQuote() {
    const nextIdx = (this._currentQuoteIndex + 1) % MOTIVATIONAL_QUOTES.length;
    this.goToQuote(nextIdx);
  },

  /**
   * Go back to previous quote
   */
  prevQuote() {
    const total = MOTIVATIONAL_QUOTES.length;
    const prevIdx = (this._currentQuoteIndex - 1 + total) % total;
    this.goToQuote(prevIdx);
  },

  /**
   * Check and display first-time welcome pledge modal for students
   */
  checkFirstTimeWelcomeModal(student) {
    if (!student || student.role !== 'student') return false;

    const storageKeyId = 'taheel_welcome_ack_' + student.id;
    const storageKeyEmail = student.email ? 'taheel_welcome_ack_' + student.email.toLowerCase() : '';
    const isAcknowledged = 
      student.hasAcknowledgedWelcomeNotice === true ||
      localStorage.getItem(storageKeyId) === 'true' ||
      (storageKeyEmail && localStorage.getItem(storageKeyEmail) === 'true');

    if (isAcknowledged) return false;

    // Avoid duplicate modals
    if (document.getElementById('student-first-welcome-modal')) return true;

    const customLogo = Storage.getLogoUrl();

    const modal = document.createElement('div');
    modal.id = 'student-first-welcome-modal';
    modal.className = 'fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 overflow-y-auto';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'student-welcome-title');

    modal.innerHTML = `
      <div class="relative w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-3xl p-6 sm:p-8 shadow-2xl border border-stone-200/90 text-center my-auto transition-all">
        <!-- Logo -->
        <div class="flex justify-center mb-4 select-none pointer-events-none">
          <img src="${customLogo}" alt="شعار مرحلة التأهيل" class="w-20 h-20 sm:w-24 sm:h-24 object-contain drop-shadow-sm" />
        </div>

        <!-- Title -->
        <h2 id="student-welcome-title" class="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-snug mb-5">
          حيّاك الله، أنرتنا و شرفتنا!
        </h2>

        <!-- Main Text (Centered with prominent red notice) -->
        <div class="space-y-3.5 text-center text-xs sm:text-sm text-slate-800 leading-relaxed font-medium bg-stone-50/90 p-4 sm:p-5 rounded-2xl border border-stone-200/80 mb-5">
          <p class="text-slate-900 font-semibold leading-relaxed">
            اتّقِ الله حق تقاته في تسجيل تقدّمك، واعلم أن مدخلاتك ستعرض على الشيخ، وسيُبنى عليها تقييمك في نهاية الفترة.
          </p>
          <p class="text-slate-900 font-bold leading-relaxed">
            فالهدف الصدق والدقة، بلا تورية أو تحايل.
          </p>
          <p class="text-rose-700 font-bold text-[11px] sm:text-xs pt-2 flex items-center justify-center gap-1.5 border-t border-stone-200/70 whitespace-nowrap">
            <span class="inline-block w-1.5 h-1.5 rounded-full bg-rose-600 shrink-0"></span>
            <span>لأي مشكلة أو اقتراح، زر التواصل في ذيل الموقع.</span>
          </p>
        </div>

        <!-- Checkbox: أتفهم و موافق -->
        <div class="mb-5 flex justify-center">
          <label for="student-welcome-checkbox" class="flex items-center justify-center gap-3 w-full p-3.5 rounded-2xl border border-stone-300 bg-white hover:bg-stone-50 cursor-pointer select-none transition-all shadow-2xs">
            <input type="checkbox" id="student-welcome-checkbox" class="w-5 h-5 rounded-md text-blue-900 border-stone-300 focus:ring-blue-600 focus:ring-offset-0 cursor-pointer shrink-0" />
            <span class="text-xs sm:text-sm font-bold text-slate-900">أتفهم و موافق</span>
          </label>
        </div>

        <!-- Action Button: بسم الله نبدا -->
        <button type="button" id="btn-student-welcome-confirm" disabled class="w-full min-h-[48px] py-3.5 px-6 rounded-2xl font-black text-sm text-slate-400 bg-stone-200 cursor-not-allowed transition-all shadow-2xs flex items-center justify-center gap-2">
          <span>بسم الله نبدا</span>
        </button>
      </div>
    `;

    document.body.appendChild(modal);

    const checkbox = modal.querySelector('#student-welcome-checkbox');
    const confirmBtn = modal.querySelector('#btn-student-welcome-confirm');

    const updateBtnState = () => {
      if (checkbox.checked) {
        confirmBtn.disabled = false;
        confirmBtn.className = 'w-full min-h-[48px] py-3.5 px-6 rounded-2xl font-black text-sm text-white bg-blue-900 hover:bg-blue-950 active:scale-[0.99] cursor-pointer transition-all shadow-md shadow-blue-950/20 flex items-center justify-center gap-2';
      } else {
        confirmBtn.disabled = true;
        confirmBtn.className = 'w-full min-h-[48px] py-3.5 px-6 rounded-2xl font-black text-sm text-slate-400 bg-stone-200 cursor-not-allowed transition-all shadow-2xs flex items-center justify-center gap-2';
      }
    };

    checkbox.addEventListener('change', updateBtnState);

    // Clicking confirm button (when enabled)
    confirmBtn.addEventListener('click', () => {
      if (!checkbox.checked) return;

      localStorage.setItem(storageKeyId, 'true');
      if (storageKeyEmail) localStorage.setItem(storageKeyEmail, 'true');
      student.hasAcknowledgedWelcomeNotice = true;
      Storage.updateUser(student.id, { hasAcknowledgedWelcomeNotice: true });
      UserService.markWelcomeAcknowledged(student.id);

      modal.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      modal.style.opacity = '0';
      modal.style.transform = 'scale(0.98)';
      setTimeout(() => {
        modal.remove();
      }, 200);
    });

    // Guard: Prevent clicking backdrop from closing the modal
    modal.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    // Guard: Prevent closing via Escape key
    const handleKeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKeydown, true);

    const observer = new MutationObserver(() => {
      if (!document.body.contains(modal)) {
        window.removeEventListener('keydown', handleKeydown, true);
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true });
    return true;
  },

  /**
   * Triggers festive firecrackers and celebratory reactions upon completing an assignment (100%)
   */
  triggerCompletionFireworks() {
    try {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([80, 40, 100]);
      }
    } catch (_) {}

    const festiveColors = [
      '#10b981', // emerald
      '#059669', // dark emerald
      '#f59e0b', // amber
      '#fbbf24', // bright gold
      '#2563eb', // royal blue
      '#1d4ed8', // navy blue
      '#e11d48', // ruby
      '#38bdf8'  // sky blue
    ];

    try {
      if (typeof confetti === 'function') {
        // 1. Initial energetic center firecracker pop
        confetti({
          particleCount: 60,
          spread: 75,
          origin: { y: 0.62 },
          colors: festiveColors,
          ticks: 200,
          gravity: 1.1,
          scalar: 1,
          startVelocity: 38,
        });

        // 2. Left cannon burst (mimics firecrackers shooting inwards)
        setTimeout(() => {
          confetti({
            particleCount: 50,
            angle: 60,
            spread: 60,
            origin: { x: 0.12, y: 0.65 },
            colors: festiveColors,
            ticks: 240,
            gravity: 0.95,
            scalar: 1.1,
            startVelocity: 42,
          });
        }, 130);

        // 3. Right cannon burst
        setTimeout(() => {
          confetti({
            particleCount: 50,
            angle: 120,
            spread: 60,
            origin: { x: 0.88, y: 0.65 },
            colors: festiveColors,
            ticks: 240,
            gravity: 0.95,
            scalar: 1.1,
            startVelocity: 42,
          });
        }, 260);

        // 4. Golden fireworks starburst finale
        setTimeout(() => {
          confetti({
            particleCount: 45,
            spread: 110,
            origin: { y: 0.48 },
            colors: ['#fbbf24', '#f59e0b', '#10b981', '#ffffff'],
            shapes: ['star', 'circle'],
            scalar: 1.3,
            ticks: 200,
            gravity: 0.85,
            startVelocity: 32,
          });
        }, 420);
      }
    } catch (e) {
      console.warn('Celebration fireworks animation error:', e);
    }
  },

  /**
   * Displays the celebratory congratulatory message once then auto-dismisses after a few seconds
   */
  showCompletionCelebrationMessage(cardEl = null) {
    // 1. Show inside the completed assignment card with temporary reveal & auto-fade
    if (cardEl) {
      const celebCard = cardEl.querySelector('.card-celebration');
      if (celebCard) {
        celebCard.classList.remove('hidden');
        celebCard.style.opacity = '1';
        celebCard.style.maxHeight = '200px';

        if (cardEl._celebTimer) clearTimeout(cardEl._celebTimer);
        cardEl._celebTimer = setTimeout(() => {
          celebCard.style.opacity = '0';
          celebCard.style.maxHeight = '0';
          setTimeout(() => {
            celebCard.classList.add('hidden');
            celebCard.style.maxHeight = '';
          }, 500);
        }, 4500);
      }
    }

    // 2. High-visibility floating banner alert (shows once then smoothly disappears)
    let banner = document.getElementById('student-completion-toast');
    if (banner) {
      banner.remove();
    }

    banner = document.createElement('div');
    banner.id = 'student-completion-toast';
    banner.className = 'fixed top-5 left-1/2 -translate-x-1/2 z-[9999] w-[calc(100%-2rem)] max-w-lg transition-all duration-500 ease-out transform -translate-y-8 opacity-0 pointer-events-auto select-none';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('aria-live', 'polite');

    banner.innerHTML = `
      <div class="relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-900 text-white p-4 sm:p-5 shadow-2xl border-2 border-emerald-400/50 backdrop-blur-md">
        <!-- Ambient shimmer particles -->
        <div class="absolute -right-8 -top-8 w-28 h-28 rounded-full bg-emerald-400/20 blur-xl pointer-events-none"></div>
        <div class="absolute -left-8 -bottom-8 w-28 h-28 rounded-full bg-amber-400/20 blur-xl pointer-events-none"></div>

        <div class="relative flex items-center gap-3.5 sm:gap-4">
          <!-- Animated Celebration Badge -->
          <div class="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-emerald-500/30 border border-emerald-300/40 text-emerald-200 flex items-center justify-center text-2xl shrink-0 shadow-inner animate-pulse">
            🎉
          </div>

          <!-- Congratulatory Text Required by User -->
          <div class="flex-1 min-w-0 space-y-1">
            <div class="text-sm sm:text-base font-black text-amber-300 tracking-tight leading-snug">
              هنيئاً لك إتمام هذا التكليف بالكامل! 🎉
            </div>
            <div class="text-xs sm:text-sm text-emerald-100 font-medium leading-relaxed">
              بارك الله في همتك وعلمك ونفع بك ورزقك الإخلاص والقبول.
            </div>
          </div>

          <!-- Close (X) Button -->
          <button type="button" id="close-completion-toast" class="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-white/80 hover:text-white transition-all cursor-pointer shrink-0" aria-label="إغلاق التنبيه">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <!-- Auto-dismissal countdown timer indicator -->
        <div class="absolute bottom-0 left-0 right-0 h-1 bg-white/10 overflow-hidden">
          <div id="completion-toast-timer-bar" class="h-full bg-gradient-to-r from-amber-400 to-emerald-400 w-full transition-all duration-[4500ms] ease-linear"></div>
        </div>
      </div>
    `;

    document.body.appendChild(banner);

    // Smooth entrance animation
    requestAnimationFrame(() => {
      banner.classList.remove('-translate-y-8', 'opacity-0');
      banner.classList.add('translate-y-0', 'opacity-100');

      const timerBar = document.getElementById('completion-toast-timer-bar');
      if (timerBar) {
        requestAnimationFrame(() => {
          timerBar.style.width = '0%';
        });
      }
    });

    const dismissToast = () => {
      if (!banner || !banner.parentNode) return;
      banner.classList.remove('translate-y-0', 'opacity-100');
      banner.classList.add('-translate-y-8', 'opacity-0');
      setTimeout(() => {
        if (banner && banner.parentNode) {
          banner.remove();
        }
      }, 500);
    };

    const closeBtn = banner.querySelector('#close-completion-toast');
    if (closeBtn) {
      closeBtn.addEventListener('click', dismissToast);
    }

    // Auto-dismiss: appears once then smoothly disappears
    setTimeout(dismissToast, 4800);
  }
};
