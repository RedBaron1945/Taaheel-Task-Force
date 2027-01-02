/**
 * Student View Controller for Platform «مرحلة التأهيل»
 * Renders student dashboard, assignment cards, interactive to-do list,
 * instant in-place optimistic recalculations, countdown timers, and celebration states.
 */

import { ProgressService } from './progressService.js';
import { AssignmentService } from './assignmentService.js';
import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { StudentRegistrationWizard } from './studentRegistrationWizard.js';
import { Utils } from './utils.js';
import { Storage } from './storage.js';
import { UserService } from './userService.js';
import { AttendanceService } from './attendanceService.js';
import { AchievementService } from './achievementService.js';
import { NotificationService } from './notificationService.js';
import confetti from 'canvas-confetti';

/**
 * Curated motivational sayings, slogans, and poetic verses for students
 * - 'slogan': lines with lighter navy normal weight and a single bold dark-gold (#92400e) highlight line
 * - 'verse': 2-line poetic couplet (صدر وعجز) with ornamental divider and key phrases highlighted in #92400e
 */
const MOTIVATIONAL_QUOTES = [
  {
    type: 'slogan',
    lines: [
      { text: 'إذا لم تكن أسداً بالعزم' },
      { text: 'غزالاً في السبق' },
      { text: 'فلا تتثعلب', highlight: true }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'أنا لها' },
      { text: 'حتى أنالها', highlight: true }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'قوي التوكّل لا يُهزم،' },
      { text: 'ومُلحّ الدعاء' },
      { text: 'لا يُخذل', highlight: true }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'أما تفاهة السير' },
      { text: 'فليست لك', highlight: true }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'فليس يجني ثمار الفوز يانعة' },
      { text: 'من جنة العلم' },
      { text: 'إلا صادق الهمم', highlight: true }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'لن تنال الراحة' },
      { text: 'بالراحة', highlight: true }
    ]
  },
  {
    type: 'slogan',
    lines: [
      { text: 'إنما النصر' },
      { text: 'صبر ساعة', highlight: true }
    ]
  },
  {
    type: 'verse',
    sadr: [
      { text: 'سَنَظلُّ في ' },
      { text: 'جبل الرماة', highlight: true },
      { text: ' وخلفَنا' }
    ],
    ajuz: [
      { text: 'صَوتُ النبيّ يهُزنا ' },
      { text: 'لا تبرحوا', highlight: true }
    ]
  },
  {
    type: 'verse',
    sadr: [
      { text: 'وذا الدِّينُ أَجدِر أنْ يَقُومَ بِهِ فَتًى' }
    ],
    ajuz: [
      { text: 'أَمِينٌ', highlight: true },
      { text: ' لِأَعبَاءِ ' },
      { text: 'الأَمَانَةِ', highlight: true },
      { text: ' حَامِلُ' }
    ]
  },
  {
    type: 'verse',
    sadr: [
      { text: 'ليست جُهودُ المرءِ تصنعُ مجدهُ' }
    ],
    ajuz: [
      { text: 'إن لَم يكُن ' },
      { text: 'توفيقُهُ مِن خالِقه', highlight: true }
    ]
  },
  {
    type: 'verse',
    sadr: [
      { text: 'أنتَ ' },
      { text: 'الرّجاءُ', highlight: true },
      { text: ' وأنتَ ' },
      { text: 'ذُخرُ الأمّةِ', highlight: true }
    ],
    ajuz: [
      { text: 'وَبِكَ ' },
      { text: 'الثغورُ', highlight: true },
      { text: ' سَتَمتَلي في رِفعَةِ' }
    ]
  }
];

export const StudentView = {
  expandedAssignmentIds: new Set(), // Track which assignment dropdowns are currently open
  draftSelectionsByType: new Map(), // Track in-progress course-registration choices (type -> assignmentId)
  _countdownInterval: null,
  _lastAssignmentHandler: null,
  _quoteInterval: null,
  _quoteScrollTimeout: null,
  _quoteScrollHandler: null,
  _reorderTimeout: null,
  _currentQuoteIndex: 0,
  _isQuotePaused: false,
  _isQuoteScrollPaused: false,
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
   * Extract student's first name cleanly (preserving compound Arabic first names like «عبد الله»)
   */
  getFirstName(fullName) {
    const cleaned = String(fullName || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return '';
    const parts = cleaned.split(' ');
    if (parts.length >= 2 && /^(عبد|أبو|ابو|أبي|ابي|أم|ام)$/.test(parts[0])) {
      return `${parts[0]} ${parts[1]}`;
    }
    return parts[0];
  },

  /**
   * Update the hero conditional message, progress track visibility, and percentage
   * Modes:
   * - 'unavailable': No assignments available -> «سنُعلمك عند فتح التسجيل» & hide progress bar
   * - 'ready': Registration open / enrolled but 0% -> «استعن بالله وابدأ بأول تكليف» & show bar at 0%
   * - 'started': Progress > 0 -> «N من M تكاليف · X%» & show bar at X%
   */
  updateHeroProgress({ mode = 'ready', completedCount = 0, totalCount = 0, percentage = 0 } = {}) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(percentage) || 0)));
    const safeCompleted = Math.max(0, Number(completedCount) || 0);
    const safeTotal = Math.max(0, Number(totalCount) || 0);

    const trackEl = document.getElementById('student-hero-bar-track');
    const barEl = document.getElementById('student-hero-bar');
    const textEl = document.getElementById('student-hero-progress-text');

    if (mode === 'unavailable') {
      if (textEl) textEl.textContent = 'سنُعلمك عند فتح التسجيل';
      if (trackEl) trackEl.classList.add('hidden');
      if (barEl) barEl.style.width = '0%';
      return;
    }

    if (trackEl) trackEl.classList.remove('hidden');
    if (barEl) barEl.style.width = `${pct}%`;

    if (textEl) {
      if (mode === 'started' && (pct > 0 || safeCompleted > 0)) {
        textEl.textContent = `${safeCompleted} من ${safeTotal} تكاليف · ${pct}%`;
      } else {
        textEl.textContent = 'استعن بالله وابدأ بأول تكليف';
      }
    }
  },

  /**
   * Render the Student Portal into container
   */
  async render(container, student, { forceRefresh = false } = {}) {
    if (!container || !student) return;

    if (this._countdownInterval) {
      clearInterval(this._countdownInterval);
      this._countdownInterval = null;
    }
    if (this._quoteInterval) {
      clearInterval(this._quoteInterval);
      this._quoteInterval = null;
    }
    if (this._quoteScrollTimeout) {
      clearTimeout(this._quoteScrollTimeout);
      this._quoteScrollTimeout = null;
    }
    if (this._quoteScrollHandler) {
      window.removeEventListener('scroll', this._quoteScrollHandler);
      this._quoteScrollHandler = null;
    }
    if (this._reorderTimeout) {
      clearTimeout(this._reorderTimeout);
      this._reorderTimeout = null;
    }

    const firstName = this.getFirstName(student.name);

    container.innerHTML = `
      <div class="space-y-3">
        <!-- Student Hero Banner with Islamic Geometric Trim & Royal Blue + Gold -->
        <section class="card bg-gradient-to-l from-slate-950 via-blue-950 to-blue-900 text-white p-5 sm:p-6 rounded-3xl shadow-xl shadow-blue-950/20 border border-amber-400/35 relative overflow-hidden transition-all">
          <!-- Subtle Islamic Geometric Pattern Backdrop -->
          <div class="absolute inset-0 bg-[radial-gradient(#f59e0b_1px,transparent_1px)] opacity-[0.07] [background-size:20px_20px] pointer-events-none"></div>
          <div class="absolute top-0 right-0 -mr-16 -mt-16 w-56 h-56 bg-amber-500/10 rounded-full blur-3xl pointer-events-none"></div>
          <div class="absolute bottom-0 left-0 -ml-16 -mb-16 w-56 h-56 bg-blue-500/10 rounded-full blur-3xl pointer-events-none"></div>

          <div class="relative z-10 space-y-3.5">
            <div class="space-y-2 min-w-0">
              <div id="student-hero-badges" class="flex items-center gap-2 flex-wrap">
                ${student.mahadName ? `
                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-bold text-amber-300 bg-amber-500/15 border border-amber-400/40 backdrop-blur-md">
                    <span class="text-amber-200/90 font-semibold">المحضن:</span>
                    <span class="text-white font-extrabold">${Utils.escapeHtml(student.mahadName)}</span>
                  </span>
                ` : ''}
              </div>

              <h2 class="text-xl sm:text-2xl lg:text-3xl font-black tracking-tight text-white whitespace-nowrap truncate leading-snug">حيّاك الله، ${Utils.escapeHtml(firstName)} <span class="inline-block align-middle" aria-hidden="true">👋</span></h2>
            </div>

            <!-- Conditional Hero Status & Horizontal Progress Bar -->
            <div id="student-hero-score" class="pt-0.5 space-y-2">
              <div class="flex items-center justify-between gap-3">
                <span id="student-hero-progress-text" class="text-xs sm:text-sm font-bold text-amber-100/95 truncate tabular-nums">سنُعلمك عند فتح التسجيل</span>
              </div>
              <div id="student-hero-bar-track" class="hidden w-full h-2 rounded-full bg-white/15 overflow-hidden">
                <div id="student-hero-bar" class="h-full rounded-full bg-gradient-to-l from-amber-300 to-amber-500 transition-all duration-700 ease-out" style="width: 0%"></div>
              </div>
            </div>
          </div>
        </section>

        <!-- Cumulative Attendance Strip («محصلة حضورك») -->
        <section id="student-attendance-counter" aria-label="محصلة حضورك" class="rounded-2xl bg-white border border-stone-200 shadow-2xs overflow-hidden">
          <div class="px-4 py-2.5 border-b border-stone-100 flex items-center justify-between gap-2">
            <h3 class="text-xs sm:text-sm font-extrabold text-slate-900">محصلة حضورك</h3>
            <span id="student-att-month-total" class="text-[11px] font-bold text-stone-400 tabular-nums whitespace-nowrap">من 0 لقاء</span>
          </div>
          <div class="grid grid-cols-3 divide-x divide-x-reverse divide-stone-100">
            <button type="button" data-att-detail="present" class="student-att-counter-btn group flex flex-col items-center justify-center gap-0.5 py-3 px-2 hover:bg-stone-50/80 transition-colors cursor-pointer active:bg-stone-100/70" title="انقر لعرض تفاصيل أيام الحضور">
              <div id="student-att-present-count" class="text-lg sm:text-xl font-black text-stone-400 tabular-nums leading-tight">0</div>
              <div class="text-[11px] sm:text-xs font-semibold text-stone-500">الحضور</div>
            </button>
            <button type="button" data-att-detail="absent" class="student-att-counter-btn group flex flex-col items-center justify-center gap-0.5 py-3 px-2 hover:bg-stone-50/80 transition-colors cursor-pointer active:bg-stone-100/70" title="انقر لعرض تفاصيل أيام الغياب">
              <div id="student-att-absent-count" class="text-lg sm:text-xl font-black text-stone-400 tabular-nums leading-tight">0</div>
              <div class="text-[11px] sm:text-xs font-semibold text-stone-500">غياب</div>
            </button>
            <button type="button" data-att-detail="excused" class="student-att-counter-btn group flex flex-col items-center justify-center gap-0.5 py-3 px-2 hover:bg-stone-50/80 transition-colors cursor-pointer active:bg-stone-100/70" title="انقر لعرض تفاصيل أيام الاعتذار">
              <div id="student-att-excused-count" class="text-lg sm:text-xl font-black text-stone-400 tabular-nums leading-tight">0</div>
              <div class="text-[11px] sm:text-xs font-semibold text-stone-500">اعتذار</div>
            </button>
          </div>
        </section>

        <!-- Lighter Secondary Single-Line Row («سجل إنجازي») — Unified RTL-Start Icon -->
        <button
          type="button"
          id="student-achievement-record-btn"
          class="w-full flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl bg-white/80 hover:bg-stone-50/90 border border-stone-200/75 transition-colors cursor-pointer active:scale-[0.99] text-right group"
        >
          <div class="flex items-center gap-3 min-w-0 whitespace-nowrap overflow-hidden">
            <div class="w-8 h-8 rounded-full bg-stone-100/90 text-blue-950/75 flex items-center justify-center shrink-0">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
            </div>
            <div class="flex items-center gap-1.5 min-w-0 overflow-hidden">
              <span class="text-xs sm:text-sm font-bold text-slate-800 shrink-0">سجل إنجازي</span>
              <span class="text-stone-300 shrink-0" aria-hidden="true">·</span>
              <span class="text-xs font-medium text-stone-500 truncate">تكاليفك السابقة</span>
            </div>
          </div>
          <svg class="w-4 h-4 text-stone-400 group-hover:text-blue-950 transition-colors shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/>
          </svg>
        </button>

        <!-- Primary Registration Status Card («حالة التسجيل») -->
        <section id="student-registration-status-card" aria-label="حالة التسجيل"></section>

        <!-- Prominent Centered Remaining Days Countdown Widget -->
        <div id="student-deadline-pill" class="w-full flex justify-center items-center empty:hidden"></div>

        <!-- Section Header -->
        <div id="student-section-header-row" class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-b border-stone-200 pb-3">
          <div class="flex items-center gap-2.5 flex-wrap">
            <h3 id="student-section-heading" class="text-base sm:text-lg font-bold text-slate-900">خطة التكاليف المقررة</h3>
            <span class="text-xs font-semibold text-stone-500 tabular-nums" id="student-assignments-count">—</span>
          </div>
        </div>

        <!-- Course-Registration Table Slot (shown before enrollment or when new types are published) -->
        <div id="student-registration-slot" class="space-y-3 hidden"></div>

        <!-- Assignments Container -->
        <div id="student-assignments-list" class="space-y-3">
          <div class="text-center py-12 text-slate-400">جارٍ تحميل التكاليف...</div>
        </div>

        <!-- Poetic Wisdom & Motivational Quotes Card (Fixed 24px Top Spacing) -->
        <section
          id="student-quote-card"
          class="relative !mt-6 mb-10 sm:mb-12 overflow-hidden rounded-[21px] bg-gradient-to-br from-[#fdfaf1] via-[#faf5e7] to-[#f4e8ce] border border-[#c4973b]/55 py-4 px-4 sm:py-5 sm:px-5 min-h-[11.5rem] sm:min-h-[12rem] flex flex-col justify-between shadow-[0_8px_24px_rgba(180,130,20,0.12)] text-center select-none group"
          role="region"
          aria-roledescription="carousel"
          aria-label="وقفة تحفيزية"
        >
          <!-- Crisp Quarter 8-Point Islamic Star — Top Right (7.5% opacity) -->
          <svg class="absolute top-0 right-0 w-24 h-24 sm:w-28 sm:h-28 text-[#92691f] opacity-[0.075] pointer-events-none" viewBox="0 0 100 100" fill="none" aria-hidden="true">
            <path d="M100 76 L82.4 42.5 L46.3 53.7 L57.5 17.6 L24 0 L100 0 Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
            <path d="M100 48 L88.9 26.8 L66.1 33.9 L73.2 11.1 L52 0" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" />
            <line x1="100" y1="0" x2="46.3" y2="53.7" stroke="currentColor" stroke-width="0.9" />
            <circle cx="100" cy="0" r="14" stroke="currentColor" stroke-width="1.1" />
          </svg>

          <!-- Crisp Quarter 8-Point Islamic Star — Bottom Left (7.5% opacity) -->
          <svg class="absolute bottom-0 left-0 w-24 h-24 sm:w-28 sm:h-28 text-[#92691f] opacity-[0.075] rotate-180 pointer-events-none" viewBox="0 0 100 100" fill="none" aria-hidden="true">
            <path d="M100 76 L82.4 42.5 L46.3 53.7 L57.5 17.6 L24 0 L100 0 Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
            <path d="M100 48 L88.9 26.8 L66.1 33.9 L73.2 11.1 L52 0" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round" />
            <line x1="100" y1="0" x2="46.3" y2="53.7" stroke="currentColor" stroke-width="0.9" />
            <circle cx="100" cy="0" r="14" stroke="currentColor" stroke-width="1.1" />
          </svg>

          <!-- Top Small Gold Label & Single ۞ Ornamental Divider -->
          <div class="relative z-10 flex flex-col items-center gap-1 mb-2">
            <span class="text-[11px] font-extrabold tracking-wide text-[#92691f]">وقفة</span>
            <div class="flex items-center justify-center gap-2.5">
              <span class="w-10 h-px bg-gradient-to-l from-[#b48214]/40 to-transparent"></span>
              <span class="text-[#92691f]/80 text-sm leading-none" style="font-family: var(--font-calligraphy), serif;" aria-hidden="true">۞</span>
              <span class="w-10 h-px bg-gradient-to-r from-[#b48214]/40 to-transparent"></span>
            </div>
          </div>

          <div class="relative z-10 max-w-xl w-full mx-auto flex items-center justify-between gap-2 sm:gap-4 flex-1">
            <!-- Right Arrow: Previous Quote (32px gold-bordered circle, brown chevron) -->
            <button
              type="button"
              id="quote-prev-btn"
              class="inline-flex w-8 h-8 rounded-full items-center justify-center border border-[#c4973b]/45 bg-[#fffdf7]/80 text-[#78350f] hover:bg-amber-50 hover:border-[#b48214]/70 active:scale-90 transition-all focus:outline-hidden focus:ring-2 focus:ring-amber-500/40 cursor-pointer shrink-0 shadow-2xs"
              aria-label="العبارة السابقة"
              title="العبارة السابقة"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7" />
              </svg>
            </button>

            <!-- Dynamic Quote Container with 400ms Fade + TranslateY(8px) Transition & Stable Min-Height -->
            <div id="quote-content-wrapper" class="flex-1 min-w-0 transition-[opacity,transform] duration-[400ms] ease-out flex flex-col items-center justify-center">
              <blockquote id="quote-text-container" class="font-serif min-h-[5.75rem] sm:min-h-[6rem] flex flex-col items-center justify-center" style="font-family: var(--font-calligraphy), serif;">
                <!-- Populated dynamically -->
              </blockquote>
              <p id="quote-author-container" class="text-[11px] font-semibold text-[#92691f]/80 mt-1 hidden"></p>
            </div>

            <!-- Left Arrow: Next Quote (32px gold-bordered circle, brown chevron) -->
            <button
              type="button"
              id="quote-next-btn"
              class="inline-flex w-8 h-8 rounded-full items-center justify-center border border-[#c4973b]/45 bg-[#fffdf7]/80 text-[#78350f] hover:bg-amber-50 hover:border-[#b48214]/70 active:scale-90 transition-all focus:outline-hidden focus:ring-2 focus:ring-amber-500/40 cursor-pointer shrink-0 shadow-2xs"
              aria-label="العبارة التالية"
              title="العبارة التالية"
            >
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          </div>

          <!-- Compact Counter (N / 11) -->
          <div class="relative z-10 flex items-center justify-center mt-2">
            <span id="quote-counter" dir="ltr" class="text-[11px] font-bold text-[#92691f]/75 tabular-nums">1 / ${MOTIVATIONAL_QUOTES.length}</span>
          </div>
        </section>
      </div>
    `;

    container.querySelectorAll('.student-att-counter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const statusKey = btn.dataset.attDetail || 'present';
        this.openAttendanceDetailsModal(statusKey);
      });
    });

    container.querySelector('#student-achievement-record-btn')?.addEventListener('click', () => {
      this.openAchievementRecordModal();
    });

    await this.refresh(student, { forceRefresh });
    this.initQuoteCarousel();
  },

  /**
   * Inline registration no longer uses blocking overlay modals on tab switch
   */
  async checkBlockingRegistrationGate() {
    return false;
  },

  /**
   * Format YYYY-MM-DD into natural Arabic day + date with Latin digits:
   * e.g. "الأحد، 15 نوفمبر 2026"
   */
  _formatAttendanceDayAndDate(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) {
      return { weekday: '', formattedDate: String(dateStr || '—') };
    }
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const weekdays = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const months = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];
    return {
      weekday: weekdays[dt.getDay()] || '',
      formattedDate: `${d} ${months[m - 1] || ''} ${y}`
    };
  },

  /**
   * Update the cumulative attendance strip values in-place (from first record to latest; gray when 0)
   */
  renderAttendanceCounter(summary) {
    if (!summary) return;
    this._latestAttendanceSummary = summary;
    const presentEl = document.getElementById('student-att-present-count');
    const absentEl = document.getElementById('student-att-absent-count');
    const excusedEl = document.getElementById('student-att-excused-count');
    const monthTotalEl = document.getElementById('student-att-month-total');

    const presentVal = Number(summary.presentCount ?? 0);
    const absentVal = Number(summary.absentCount ?? 0);
    const excusedVal = Number(summary.excusedCount ?? 0);
    const totalVal = Number(summary.totalRecorded ?? (presentVal + absentVal + excusedVal));

    const applyCountStyle = (el, val, positiveColorCls) => {
      if (!el) return;
      el.textContent = String(val);
      el.className = `text-lg sm:text-xl font-black tabular-nums leading-tight ${val > 0 ? positiveColorCls : 'text-stone-400'}`;
    };

    applyCountStyle(presentEl, presentVal, 'text-emerald-700');
    applyCountStyle(absentEl, absentVal, 'text-rose-600');
    applyCountStyle(excusedEl, excusedVal, 'text-amber-700');

    if (monthTotalEl) {
      if (totalVal > 0) {
        const attendanceRate = Math.round((presentVal / totalVal) * 100);
        monthTotalEl.textContent = `من ${totalVal} لقاء · ${attendanceRate}%`;
      } else {
        monthTotalEl.textContent = 'من 0 لقاء';
      }
    }

    // If the attendance details modal is open, keep its content synced live
    const openModal = document.getElementById('student-attendance-detail-modal');
    if (openModal && openModal.dataset.activeStatus) {
      this._renderAttendanceModalContent(openModal, openModal.dataset.activeStatus);
    }
  },

  /**
   * Open attendance details modal showing exact Arabic day & date for each status
   */
  openAttendanceDetailsModal(initialStatus = 'present') {
    let modal = document.getElementById('student-attendance-detail-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'student-attendance-detail-modal';
    modal.className = 'fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'تفاصيل سجل الحضور');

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
    modal._closeHandler = closeModal;

    document.body.appendChild(modal);
    this._renderAttendanceModalContent(modal, initialStatus);
  },

  _renderAttendanceModalContent(modal, activeStatus = 'present') {
    const summary = this._latestAttendanceSummary || {
      presentCount: 0,
      absentCount: 0,
      excusedCount: 0,
      presentDates: [],
      absenceDates: [],
      excusedDates: [],
      presentRecords: [],
      absentRecords: [],
      excusedRecords: []
    };

    const statusMeta = {
      present: {
        title: 'تفاصيل الحضور',
        tabLabel: 'الحضور',
        verb: 'حضرت',
        count: summary.presentCount ?? 0,
        records: Array.isArray(summary.presentRecords) && summary.presentRecords.length > 0
          ? summary.presentRecords
          : (summary.presentDates || []).map(d => ({ date: d, notes: '' })),
        dotCls: 'bg-emerald-600',
        activeTabCls: 'bg-emerald-700 text-white border-emerald-700',
        idleTabCls: 'bg-emerald-50/70 text-emerald-900 border-emerald-200 hover:bg-emerald-100/70',
        rowAccentCls: 'bg-emerald-50/50 border-emerald-200/80',
        badgeCls: 'bg-emerald-100 text-emerald-900',
        emptyMsg: 'لا توجد سجلات حضور مسجّلة بعد.'
      },
      absent: {
        title: 'تفاصيل الغياب',
        tabLabel: 'غياب',
        verb: 'غبت',
        count: summary.absentCount ?? 0,
        records: Array.isArray(summary.absentRecords) && summary.absentRecords.length > 0
          ? summary.absentRecords
          : (summary.absenceDates || []).map(d => ({ date: d, notes: '' })),
        dotCls: 'bg-rose-500',
        activeTabCls: 'bg-rose-700 text-white border-rose-700',
        idleTabCls: 'bg-rose-50/70 text-rose-900 border-rose-200 hover:bg-rose-100/70',
        rowAccentCls: 'bg-rose-50/50 border-rose-200/80',
        badgeCls: 'bg-rose-100 text-rose-900',
        emptyMsg: 'لا يوجد أي غياب مسجّل بحمد الله.'
      },
      excused: {
        title: 'تفاصيل الاعتذار',
        tabLabel: 'اعتذار',
        verb: 'اعتذرت',
        count: summary.excusedCount ?? 0,
        records: Array.isArray(summary.excusedRecords) && summary.excusedRecords.length > 0
          ? summary.excusedRecords
          : (summary.excusedDates || []).map(d => ({ date: d, notes: '' })),
        dotCls: 'bg-amber-500',
        activeTabCls: 'bg-amber-600 text-white border-amber-600',
        idleTabCls: 'bg-amber-50/80 text-amber-950 border-amber-300 hover:bg-amber-100/80',
        rowAccentCls: 'bg-amber-50/50 border-amber-200/80',
        badgeCls: 'bg-amber-100 text-amber-950',
        emptyMsg: 'لا توجد اعتذارات مسجّلة.'
      }
    };

    const currentKey = statusMeta[activeStatus] ? activeStatus : 'present';
    const meta = statusMeta[currentKey];
    modal.dataset.activeStatus = currentKey;

    const tabsHtml = ['present', 'absent', 'excused'].map(key => {
      const m = statusMeta[key];
      const isActive = key === currentKey;
      return `
        <button
          type="button"
          data-att-modal-tab="${key}"
          class="student-att-modal-tab flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer whitespace-nowrap ${isActive ? m.activeTabCls : m.idleTabCls}"
        >
          <span class="w-1.5 h-1.5 rounded-full ${isActive ? 'bg-white' : m.dotCls}" aria-hidden="true"></span>
          <span>${m.tabLabel}</span>
          <span class="px-1.5 py-0.5 rounded-md text-[11px] font-black tabular-nums ${isActive ? 'bg-white/20 text-white' : 'bg-white/80 text-slate-800'}">${m.count}</span>
        </button>
      `;
    }).join('');

    const rowsHtml = meta.records.length === 0
      ? `
        <div class="py-10 px-4 text-center rounded-2xl border border-stone-200 bg-white">
          <p class="text-xs sm:text-sm font-bold text-stone-600">${meta.emptyMsg}</p>
        </div>
      `
      : `
        <div class="space-y-2">
          ${meta.records.map((rec, idx) => {
            const { weekday, formattedDate } = this._formatAttendanceDayAndDate(rec.date);
            const sentence = weekday
              ? `${meta.verb} يوم ${weekday} تاريخ ${formattedDate}`
              : `${meta.verb} بتاريخ ${formattedDate}`;
            return `
              <div class="p-3.5 rounded-xl border ${meta.rowAccentCls} bg-white flex items-start justify-between gap-3">
                <div class="space-y-1 min-w-0 flex-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="w-2 h-2 rounded-full ${meta.dotCls} shrink-0" aria-hidden="true"></span>
                    <span class="text-xs sm:text-sm font-bold text-slate-900 leading-relaxed tabular-nums">${Utils.escapeHtml(sentence)}</span>
                  </div>
                  ${rec.notes ? `<p class="text-[11px] text-stone-600 pr-4 leading-relaxed">ملاحظة: ${Utils.escapeHtml(rec.notes)}</p>` : ''}
                </div>
                <span class="text-[11px] font-black px-2 py-0.5 rounded-md tabular-nums shrink-0 ${meta.badgeCls}">${idx + 1}</span>
              </div>
            `;
          }).join('')}
        </div>
      `;

    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl border border-stone-200 overflow-hidden text-slate-900">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3 shrink-0">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full ${meta.dotCls}" aria-hidden="true"></span>
            <h3 class="text-base sm:text-lg font-black text-slate-900">${meta.title}</h3>
            <span class="text-xs font-black px-2 py-0.5 rounded-lg tabular-nums ${meta.badgeCls}">${meta.count}</span>
          </div>
          <button type="button" id="student-att-modal-close" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-lg flex items-center justify-center cursor-pointer shrink-0" aria-label="إغلاق">&times;</button>
        </div>

        <!-- Status Switcher Tabs -->
        <div class="px-5 pt-3.5 pb-2 bg-stone-50/70 border-b border-stone-200/80 flex items-center gap-2 shrink-0">
          ${tabsHtml}
        </div>

        <!-- Records List -->
        <div class="p-4 sm:p-5 overflow-y-auto flex-1 bg-stone-50/40">
          ${rowsHtml}
        </div>

        <!-- Footer -->
        <div class="px-5 py-3 border-t border-stone-200 bg-white flex justify-end shrink-0">
          <button type="button" id="student-att-modal-done" class="px-4 py-2 min-h-[38px] text-xs font-bold text-slate-700 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors cursor-pointer">إغلاق</button>
        </div>
      </div>
    `;

    modal.querySelector('#student-att-modal-close')?.addEventListener('click', () => modal._closeHandler?.());
    modal.querySelector('#student-att-modal-done')?.addEventListener('click', () => modal._closeHandler?.());
    modal.querySelectorAll('.student-att-modal-tab').forEach(tabBtn => {
      tabBtn.addEventListener('click', () => {
        const nextKey = tabBtn.dataset.attModalTab || 'present';
        this._renderAttendanceModalContent(modal, nextKey);
      });
    });
  },

  /**
   * Sync «سجل إنجازي» state and live-update modal if open
   */
  renderAchievementSummary(record) {
    this._latestAchievementRecord = record || { statuses: {} };

    const openModal = document.getElementById('student-achievement-modal');
    if (openModal) {
      this._renderAchievementModalContent(openModal);
    }
  },

  /**
   * Render the prominent «حالة التسجيل» card with unified RTL-start icon
   */
  renderRegistrationStatusCard(student, allAssignments, evalState, latestPublishedEndDate) {
    const slot = document.getElementById('student-registration-status-card');
    if (!slot) return;

    const uid = AssignmentRegistrationService.getEffectiveStudentUid(student);
    const catalog = evalState?.catalog || { mandatory: [], readingListening: [], memorization: [], totalConfigured: 0 };

    // State 4: No assignments available at all
    if (catalog.totalConfigured === 0) {
      slot.innerHTML = `
        <div class="rounded-2xl bg-[#fbf9f4] border border-[#c4973b]/30 px-4 py-3.5 shadow-xs flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-full bg-stone-100 text-stone-500 flex items-center justify-center shrink-0">
              <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
              </svg>
            </div>
            <div class="min-w-0">
              <div class="text-[11px] font-bold text-[#92691f]">حالة التسجيل</div>
              <div class="text-xs sm:text-sm font-extrabold text-slate-900 truncate">لا توجد تكاليف متاحة حالياً</div>
            </div>
          </div>
        </div>
      `;
      return;
    }

    // State 3: Registration Complete
    if (evalState.status === 'registered') {
      const reg = evalState.registration || {};
      const totalItems = Array.isArray(reg.allAssignmentIds) ? reg.allAssignmentIds.length : 0;
      slot.innerHTML = `
        <div class="rounded-2xl bg-emerald-50/75 border border-emerald-200/90 px-4 py-3.5 shadow-xs flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 font-black text-sm shadow-xs" aria-hidden="true">✓</div>
            <div class="min-w-0">
              <div class="text-[11px] font-bold text-emerald-700/85">حالة التسجيل</div>
              <div class="text-xs sm:text-sm font-black text-emerald-950 truncate">✓ اكتمل تسجيلك</div>
            </div>
          </div>
          ${totalItems > 0 ? `<span class="text-[11px] font-bold text-emerald-800 bg-white/85 border border-emerald-200 px-2.5 py-1 rounded-lg tabular-nums shrink-0">${totalItems} تكاليف</span>` : ''}
        </div>
      `;
      return;
    }

    // State 2a: Registered before, but new mandatory assignment(s) added
    if (evalState.status === 'missing_new_mandatory') {
      const missingHours = AssignmentService.roundHours(
        (evalState.missingMandatory || []).reduce((sum, item) => sum + AssignmentService.toHourUnits(item.hours), 0) / 100
      );
      const missingLabel = `جديد المسار الإلزامي (${AssignmentService.formatHoursLabel(missingHours)})`;

      slot.innerHTML = `
        <div class="rounded-2xl bg-amber-50/85 border border-amber-300/80 px-4 py-3.5 shadow-xs flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
            </div>
            <div class="min-w-0 space-y-0.5">
              <div class="text-[11px] font-bold text-amber-800/85">حالة التسجيل</div>
              <div class="text-xs sm:text-sm font-extrabold text-amber-950 leading-snug">ينقصك: ${Utils.escapeHtml(missingLabel)}</div>
            </div>
          </div>
          <button type="button" id="student-reg-card-action-btn" class="px-4 py-2 min-h-[38px] rounded-xl text-xs font-extrabold text-white bg-blue-950 hover:bg-blue-900 transition-colors cursor-pointer active:scale-95 shrink-0 whitespace-nowrap">إكمال</button>
        </div>
      `;

      slot.querySelector('#student-reg-card-action-btn')?.addEventListener('click', () => {
        document.getElementById('student-registration-slot')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }

    // State 2b: Tech Support reopened editing on the current cycle
    if (evalState.isReopened && !evalState.isNewCycle) {
      const expiresMs = evalState.reopenExpiresAtMs || null;
      const remainingMs = expiresMs ? Math.max(0, expiresMs - Date.now()) : 0;
      const deadlineText = expiresMs
        ? `تنتهي مهلة التعديل خلال ${Utils.formatDurationArabic(remainingMs)} (${Utils.formatDateTimeArabic(evalState.reopenExpiresAt)}) — إن لم تعدّل تبقى اختياراتك السابقة كما هي`
        : 'مفتوح للتعديل · يمكنك حذف أو إضافة تكاليفك ثم حفظ التعديلات';

      if (this._reopenExpiryTimer) {
        clearTimeout(this._reopenExpiryTimer);
        this._reopenExpiryTimer = null;
      }
      if (expiresMs && remainingMs > 0) {
        // Schedule automatic refresh as soon as the edit window expires (capped to 24h safe setTimeout)
        const waitMs = Math.min(remainingMs + 1000, 24 * 60 * 60 * 1000);
        this._reopenExpiryTimer = setTimeout(() => {
          this._reopenExpiryTimer = null;
          if (Date.now() > expiresMs && this.currentUser) {
            Utils.showToast('انتهت مهلة التعديل وأُغلق التسجيل تلقائياً مع الإبقاء على اختياراتك السابقة.', 'info', 4500);
            window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: { autoClosed: true } }));
            if (window.App && typeof window.App.mountCurrentSection === 'function') {
              window.App.mountCurrentSection();
            }
          }
        }, waitMs);
      }

      slot.innerHTML = `
        <div class="rounded-2xl bg-sky-50/90 border border-sky-300/90 px-4 py-3.5 shadow-xs flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-full bg-sky-600 text-white flex items-center justify-center shrink-0">
              <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
              </svg>
            </div>
            <div class="min-w-0 space-y-0.5">
              <div class="text-[11px] font-bold text-sky-800">حالة التسجيل · الدورة ${evalState.cycleNumber || 1}</div>
              <div class="text-xs sm:text-sm font-extrabold text-sky-950 leading-snug">${Utils.escapeHtml(deadlineText)}</div>
            </div>
          </div>
          <button type="button" id="student-reg-card-action-btn" class="px-4 py-2 min-h-[38px] rounded-xl text-xs font-extrabold text-white bg-blue-950 hover:bg-blue-900 transition-colors cursor-pointer active:scale-95 shrink-0 whitespace-nowrap">تعديل التسجيل</button>
        </div>
      `;
      slot.querySelector('#student-reg-card-action-btn')?.addEventListener('click', () => {
        document.getElementById('student-registration-slot')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return;
    }

    // State 2c vs State 1: Not yet confirmed — check if student started a local draft
    const draft = AssignmentRegistrationService.getDraft(uid);
    const hasDraftSelections = Boolean(
      draft && (
        (Array.isArray(draft.mandatoryIds) && draft.mandatoryIds.length > 0) ||
        (Array.isArray(draft.readingListeningIds) && draft.readingListeningIds.length > 0) ||
        (Array.isArray(draft.memorizationIds) && draft.memorizationIds.length > 0)
      )
    );

    const scrollToInlineTable = () => {
      document.getElementById('student-registration-slot')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    if (hasDraftSelections) {
      const catalogMap = new Map([
        ...catalog.mandatory,
        ...catalog.readingListening,
        ...catalog.memorization
      ].map(item => [item.id, item]));

      const missingParts = [];

      const selMandSet = new Set(Array.isArray(draft.mandatoryIds) ? draft.mandatoryIds : []);
      const remainingMandUnits = catalog.mandatory
        .filter(m => !selMandSet.has(m.id))
        .reduce((sum, m) => sum + AssignmentService.toHourUnits(m.hours), 0);
      if (remainingMandUnits > 0) {
        missingParts.push(`المسار الإلزامي ${AssignmentService.formatHoursLabel(AssignmentService.roundHours(remainingMandUnits / 100))}`);
      }

      const selRLUnits = (Array.isArray(draft.readingListeningIds) ? draft.readingListeningIds : [])
        .reduce((sum, id) => {
          const it = catalogMap.get(id);
          return sum + (it ? AssignmentService.toHourUnits(it.hours) : 0);
        }, 0);
      const reqRLUnits = AssignmentService.toHourUnits(evalState.requiredReadingListeningHours || 12);
      const diffRLUnits = Math.max(0, reqRLUnits - selRLUnits);
      if (diffRLUnits > 0) {
        missingParts.push(`مقروء ومسموع ${AssignmentService.formatHoursLabel(AssignmentService.roundHours(diffRLUnits / 100))}`);
      }

      const missingSummary = missingParts.length > 0 ? missingParts.join(' · ') : 'مراجعة وتأكيد التسجيل';

      slot.innerHTML = `
        <div class="rounded-2xl bg-amber-50/85 border border-amber-300/80 px-4 py-3.5 shadow-xs flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-9 h-9 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/>
              </svg>
            </div>
            <div class="min-w-0 space-y-0.5">
              <div class="text-[11px] font-bold text-amber-800/85">حالة التسجيل</div>
              <div class="text-xs sm:text-sm font-extrabold text-amber-950 leading-snug">ينقصك: ${Utils.escapeHtml(missingSummary)}</div>
            </div>
          </div>
          <button type="button" id="student-reg-card-action-btn" class="px-4 py-2 min-h-[38px] rounded-xl text-xs font-extrabold text-white bg-blue-950 hover:bg-blue-900 transition-colors cursor-pointer active:scale-95 shrink-0 whitespace-nowrap">إكمال</button>
        </div>
      `;
      slot.querySelector('#student-reg-card-action-btn')?.addEventListener('click', scrollToInlineTable);
      return;
    }

    // State 1: Not registered yet
    const unifiedSchedule = Storage.getUnifiedSchedule?.() || null;
    const deadlineDateStr = unifiedSchedule?.endDate || latestPublishedEndDate || null;
    const deadlineInfo = deadlineDateStr ? this.getRemainingDeadlineInfo(deadlineDateStr) : null;

    let statusText = 'سجّل تكاليفك';
    if (deadlineInfo) {
      if (deadlineInfo.isExpired) {
        statusText = 'سجّل تكاليفك · انتهت المهلة المحددة';
      } else if (deadlineInfo.isUrgent) {
        statusText = 'سجّل تكاليفك · ينتهي التسجيل اليوم';
      } else if (Number.isFinite(deadlineInfo.days)) {
        const d = deadlineInfo.days;
        const daysLabel = d === 1 ? 'يوم واحد' : d === 2 ? 'يومين' : (d >= 3 && d <= 10 ? `${d} أيام` : `${d} يوماً`);
        statusText = `سجّل تكاليفك · ينتهي التسجيل خلال ${daysLabel}`;
      }
    }

    slot.innerHTML = `
      <div class="rounded-2xl bg-[#fbf9f4] border border-blue-950/20 px-4 py-3.5 shadow-sm flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-9 h-9 rounded-full bg-blue-950/8 text-blue-950 flex items-center justify-center shrink-0">
            <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
            </svg>
          </div>
          <div class="min-w-0 space-y-0.5">
            <div class="text-[11px] font-bold text-[#92691f]">حالة التسجيل</div>
            <div class="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">${Utils.escapeHtml(statusText)}</div>
          </div>
        </div>
        <button type="button" id="student-reg-card-action-btn" class="px-4 py-2 min-h-[38px] rounded-xl text-xs font-extrabold text-white bg-blue-950 hover:bg-blue-900 transition-colors cursor-pointer active:scale-95 shrink-0 whitespace-nowrap">تسجيل التكاليف</button>
      </div>
    `;
    slot.querySelector('#student-reg-card-action-btn')?.addEventListener('click', scrollToInlineTable);
  },

  /**
   * Open «سجل إنجازي» modal displaying previous curriculum items and pass/fail status
   */
  openAchievementRecordModal() {
    let modal = document.getElementById('student-achievement-modal');
    if (modal) modal.remove();

    modal = document.createElement('div');
    modal.id = 'student-achievement-modal';
    modal.className = 'fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'سجل إنجازي');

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
    modal._closeHandler = closeModal;

    document.body.appendChild(modal);
    this._renderAchievementModalContent(modal);
  },

  _renderAchievementModalContent(modal) {
    const summary = AchievementService.summarize(this._latestAchievementRecord);
    const statuses = summary.statuses;

    const statusBadge = (st) => {
      if (st === 'passed') {
        return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>مجتاز</span>';
      }
      if (st === 'failed') {
        return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-800 border border-rose-200 whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>غير مجتاز</span>';
      }
      return '<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-stone-100 text-stone-600 border border-stone-200 whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-stone-400"></span>لم يُحدَّد</span>';
    };

    const itemsHtml = AchievementService.ITEMS.map((item, idx) => {
      const st = statuses[item.id] || null;
      return `
        <div class="px-4 py-3 flex items-center justify-between gap-3 bg-white">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-6 h-6 rounded-lg bg-stone-100 text-stone-600 text-[11px] font-black flex items-center justify-center tabular-nums shrink-0">${idx + 1}</span>
            <span class="text-xs sm:text-sm font-bold text-slate-900 truncate">${Utils.escapeHtml(item.title)}</span>
          </div>
          ${statusBadge(st)}
        </div>
      `;
    }).join('');

    modal.innerHTML = `
      <div class="bg-white rounded-3xl max-w-lg w-full max-h-[88vh] flex flex-col shadow-2xl border border-stone-200 overflow-hidden text-slate-900">
        <!-- Header -->
        <div class="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3 shrink-0">
          <div class="space-y-0.5">
            <h3 class="text-base sm:text-lg font-black text-slate-900">سجل إنجازي</h3>
            <p class="text-[11px] text-stone-500 font-medium">التكاليف السابقة وحالة الاجتياز المعتمدة من المشرف العام</p>
          </div>
          <button type="button" id="student-ach-modal-close" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 font-bold text-lg flex items-center justify-center cursor-pointer shrink-0" aria-label="إغلاق">&times;</button>
        </div>

        <!-- Summary Strip -->
        <div class="px-5 py-3 bg-stone-50/80 border-b border-stone-200/80 flex items-center gap-2 flex-wrap text-xs font-bold shrink-0">
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">مجتاز: ${summary.passedCount}</span>
          <span class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 border border-rose-200 tabular-nums">غير مجتاز: ${summary.failedCount}</span>
          ${summary.pendingCount > 0 ? `<span class="px-2.5 py-1 rounded-lg bg-stone-100 text-stone-600 border border-stone-200 tabular-nums">لم يُحدَّد: ${summary.pendingCount}</span>` : ''}
        </div>

        <!-- Previous Assignments List -->
        <div class="p-4 sm:p-5 overflow-y-auto flex-1 bg-stone-50/40">
          <div class="rounded-2xl border border-stone-200 overflow-hidden divide-y divide-stone-100 bg-white">
            ${itemsHtml}
          </div>
        </div>

        <!-- Footer -->
        <div class="px-5 py-3 border-t border-stone-200 bg-white flex justify-end shrink-0">
          <button type="button" id="student-ach-modal-done" class="px-4 py-2 min-h-[38px] text-xs font-bold text-slate-700 bg-stone-100 hover:bg-stone-200 rounded-xl transition-colors cursor-pointer">إغلاق</button>
        </div>
      </div>
    `;

    modal.querySelector('#student-ach-modal-close')?.addEventListener('click', () => modal._closeHandler?.());
    modal.querySelector('#student-ach-modal-done')?.addEventListener('click', () => modal._closeHandler?.());
  },

  /**
   * Refresh stats, blocking registration gate (if needed), and enrolled assignment cards
   */
  async refresh(student, { forceRefresh = false } = {}) {
    const uid = AssignmentRegistrationService.getEffectiveStudentUid(student);
    const didOneTimeReset = await AssignmentRegistrationService.runOneTimeBasilResetIfNeeded();
    if (didOneTimeReset) {
      forceRefresh = true;
    }
    // Flush any queued offline/interrupted progress writes before reading fresh data
    if (ProgressService.hasPendingWrites(uid)) {
      await ProgressService.flushPendingProgressWrites(uid).catch(() => {});
    }
    // Paint cached attendance counts & achievement summary immediately so UI feels instant
    this.renderAttendanceCounter(AttendanceService.getCachedStudentAttendanceSummary(uid));
    this.renderAchievementSummary(AchievementService.getCachedRecord(uid));

    const [allAssignments, config, studentReg, attendanceSummary, achievementRecord] = await Promise.all([
      AssignmentService.getAllAssignments({ forceRefresh }),
      AssignmentRegistrationService.getConfig({ forceRefresh }),
      AssignmentRegistrationService.getStudentRegistration(uid, { forceRefresh }),
      AttendanceService.getStudentAttendanceSummary(uid, { forceRefresh }),
      AchievementService.getStudentRecord(uid, { forceRefresh })
    ]);

    this.renderAttendanceCounter(attendanceSummary);
    this.renderAchievementSummary(achievementRecord);

    const evalState = AssignmentRegistrationService.evaluateStudentState(allAssignments, config, studentReg);
    const published = AssignmentService.getPublishedAssignments(allAssignments);

    const sectionHeaderRow = document.getElementById('student-section-header-row');
    const headingEl = document.getElementById('student-section-heading');
    const regSlot = document.getElementById('student-registration-slot');
    const listEl = document.getElementById('student-assignments-list');

    // Update unified deadline countdown widget whenever published assignments exist
    const publishedEndDates = published.map(a => a.endDate).filter(Boolean).sort();
    const latestPublishedEndDate = publishedEndDates.length > 0 ? publishedEndDates[publishedEndDates.length - 1] : null;
    this.mountDeadlineCountdown(latestPublishedEndDate);

    // Render primary «حالة التسجيل» card directly under Hero
    this.renderRegistrationStatusCard(student, allAssignments, evalState, latestPublishedEndDate);

    // 1. No configured assignments with hours available yet
    if (evalState.catalog.totalConfigured === 0) {
      this._hasEnrolledAssignments = false;
      StudentRegistrationWizard.closeAll();
      if (sectionHeaderRow) sectionHeaderRow.classList.add('hidden');

      this.updateHeroProgress({ mode: 'unavailable' });

      if (regSlot) {
        regSlot.innerHTML = '';
        regSlot.classList.add('hidden');
      }
      if (listEl) {
        const notifEnv = NotificationService.getEnvironmentInfo();
        const isNotifGranted = notifEnv.permission === 'granted';

        if (isNotifGranted) {
          listEl.innerHTML = '';
          listEl.classList.add('hidden');
        } else {
          listEl.classList.remove('hidden');
          listEl.innerHTML = `
            <div class="rounded-2xl bg-white border border-stone-200 px-4 py-3.5 shadow-2xs flex items-center justify-between gap-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <svg class="w-5 h-5 text-[#92691f] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/>
                </svg>
                <p class="text-xs font-bold text-slate-700 leading-relaxed">فعّل الإشعارات ليصلك الجديد فور نشر التكاليف</p>
              </div>
              <button
                type="button"
                id="btn-empty-enable-notif"
                class="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl text-xs font-extrabold transition-all cursor-pointer active:scale-95 bg-blue-950 hover:bg-blue-900 text-white shrink-0 whitespace-nowrap">
                <span id="btn-empty-enable-notif-label">تفعيل</span>
              </button>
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
              listEl.innerHTML = '';
              listEl.classList.add('hidden');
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
              listEl.innerHTML = '';
              listEl.classList.add('hidden');
            } catch (err) {
              if (err.message === 'IOS_INSTALL_REQUIRED') {
                window.App?.openIOSInstallModal?.();
              } else {
                Utils.showToast(err.message || 'تعذر تفعيل الإشعارات', 'error');
              }
              enableBtn.disabled = false;
              if (labelEl) labelEl.textContent = 'تفعيل';
            }
          });
        }
      }
      this.checkFirstTimeWelcomeModal(student);
      return;
    }

    if (sectionHeaderRow) sectionHeaderRow.classList.remove('hidden');

    // 2. Student has NOT registered (or supervisor reopened registration) -> Inline Registration Table inside dashboard
    if (evalState.status === 'not_registered') {
      this._hasEnrolledAssignments = false;
      if (sectionHeaderRow) sectionHeaderRow.classList.add('hidden');

      this.updateHeroProgress({ mode: 'ready', completedCount: 0, totalCount: 0, percentage: 0 });

      if (listEl) {
        listEl.innerHTML = '';
        listEl.classList.add('hidden');
      }
      if (regSlot) {
        regSlot.classList.remove('hidden');
        StudentRegistrationWizard.renderInlineRegistrationTable({
          container: regSlot,
          student,
          allAssignments,
          evalState,
          onConfirmed: async () => {
            await this.refresh(student);
          }
        });
      }
      return;
    }

    // 3. Student registered previously, but supervisor added new mandatory assignment(s) -> Inline Mandatory Top-Up Table
    if (evalState.status === 'missing_new_mandatory') {
      if (regSlot) {
        regSlot.classList.remove('hidden');
        StudentRegistrationWizard.renderInlineMandatoryUpdate({
          container: regSlot,
          student,
          existingRegistration: evalState.registration,
          missingMandatory: evalState.missingMandatory,
          onConfirmed: async () => {
            await this.refresh(student);
          }
        });
      }
    } else {
      StudentRegistrationWizard.closeAll();
      if (regSlot) {
        regSlot.innerHTML = '';
        regSlot.classList.add('hidden');
      }
    }

    // Keep student.enrolledAssignmentIds synced in-memory from confirmed registration
    if (evalState.registration && Array.isArray(evalState.registration.allAssignmentIds)) {
      student.enrolledAssignmentIds = [...evalState.registration.allAssignmentIds];
    }

    // 4. Student is confirmed -> compute stats using student's saved snapshot & render dashboard
    this._hasEnrolledAssignments = true;
    const stats = await ProgressService.getStudentOverallStats(uid, allAssignments, student, evalState.registration);

    const completedAssignments = stats.completedAssignmentsCount || 0;
    const totalAssignments = (stats.assignmentDetails || []).length;
    const overallPct = stats.overallPercentage || 0;

    this.updateHeroProgress({
      mode: (overallPct > 0 || completedAssignments > 0) ? 'started' : 'ready',
      completedCount: completedAssignments,
      totalCount: totalAssignments,
      percentage: overallPct
    });

    if (headingEl) headingEl.textContent = 'خطة التكاليف المقررة';

    if (listEl) listEl.classList.remove('hidden');
    this.renderAssignments(student, stats);

    // Check first-time student welcome pledge modal only after registration is complete
    if (evalState.status === 'registered') {
      this.checkFirstTimeWelcomeModal(student);
    }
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
                  <div class="${AssignmentService.getTypeThemeClass(typeName)} cat-accent-rail flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs transition-colors ${
                    chosenAsg
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                      : 'bg-white border-stone-200 text-slate-700'
                  }">
                    <div class="flex items-center gap-2 min-w-0 flex-1">
                      <span class="w-7 h-7 rounded-full cat-icon-circle flex items-center justify-center shrink-0" aria-hidden="true">
                        ${AssignmentService.getTypeIconSvg(typeName, 'w-3.5 h-3.5')}
                      </span>
                      <div class="min-w-0 flex-1">
                        <div class="font-black text-slate-900">${Utils.escapeHtml(AssignmentService.getTypeLabel(typeName))}</div>
                        <div class="text-[11px] truncate ${chosenAsg ? 'text-emerald-800 font-semibold' : 'text-stone-500'}">
                          ${chosenAsg ? Utils.escapeHtml(chosenAsg.title) : 'مطلوب اختيار تكليف واحد'}
                        </div>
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
                      ${AssignmentService.renderTypeBadge(typeName)}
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
                  <th class="py-3 px-3 sm:px-4 font-bold text-center whitespace-nowrap w-20">إضافة</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-stone-200/80 text-xs sm:text-sm">
                ${catalogAssignments.map(asg => {
                  const typeName = AssignmentService.getAssignmentType(asg);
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
                      <td class="py-3.5 px-3 sm:px-4 whitespace-nowrap">
                        ${AssignmentService.renderTypeBadge(typeName)}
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
              return a ? `• ${a.title} (${AssignmentService.getTypeLabel(a)})` : '';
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

    const effectiveUid = AssignmentRegistrationService.getEffectiveStudentUid(student);
    const cachedReg = preloadedStats ? null : AssignmentRegistrationService.getCachedStudentRegistration(effectiveUid);
    const stats = preloadedStats
      ? preloadedStats
      : await ProgressService.getStudentOverallStats(effectiveUid, null, student, cachedReg);
    const loadedAttachedIds = await ProgressService.getStudentAttachedSubtaskIds(effectiveUid);
    const attachedIdsByAsg = {};
    for (const [aId, ids] of Object.entries(loadedAttachedIds || {})) {
      attachedIdsByAsg[aId] = new Set(Array.isArray(ids) ? ids : []);
    }
    const hasSubtaskAttachment = (aId, sId) => Boolean(attachedIdsByAsg[aId]?.has(sId));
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

    const buildSubtaskAttachmentBoxHtml = (asg, sub, hasAttachment, isExpired) => {
      if (hasAttachment) {
        return `
          <div class="flex items-center justify-between gap-2.5 flex-wrap p-2.5 rounded-xl bg-white border border-emerald-200/80 shadow-2xs">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0" aria-hidden="true">
                <svg class="w-4.5 h-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/>
                </svg>
              </span>
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 text-xs font-extrabold text-emerald-800">
                  <svg class="w-3.5 h-3.5 text-emerald-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/>
                  </svg>
                  <span>تم إرفاق الصورة</span>
                </div>
                <div class="text-[11px] text-stone-500 font-medium">اضغط «عرض الصورة» لفتحها ومعاينتها</div>
              </div>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                class="btn-view-subtask-img inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-[11px] font-bold transition-colors cursor-pointer"
              >
                <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                </svg>
                <span>عرض الصورة</span>
              </button>
              ${!isExpired ? `
                <button
                  type="button"
                  class="btn-pick-subtask-img inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-bold border border-stone-200 transition-colors cursor-pointer"
                >
                  <span>تغيير</span>
                </button>
                <button
                  type="button"
                  class="btn-delete-subtask-img inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold border border-rose-200/80 transition-colors cursor-pointer"
                >
                  <span>حذف</span>
                </button>
              ` : ''}
            </div>
            ${!isExpired ? `<input type="file" accept="image/*" class="subtask-image-input hidden" />` : ''}
          </div>
        `;
      }

      if (isExpired) {
        return `
          <div class="px-3 py-2 rounded-xl bg-stone-100/80 border border-stone-200/80 text-[11px] font-semibold text-stone-500">
            لم يتم إرفاق صورة لهذه المهمة (انتهى وقت التسليم).
          </div>
        `;
      }

      return `
        <div class="flex items-center justify-between gap-2.5 flex-wrap p-2.5 rounded-xl bg-amber-50/60 border border-dashed border-amber-300/90">
          <div class="flex items-center gap-2 min-w-0">
            <span class="w-8 h-8 rounded-lg bg-white border border-amber-200 text-amber-700 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/>
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"/>
              </svg>
            </span>
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-900">إرفاق صورة مطلوبة لإتمام الخطوة</div>
              <div class="text-[11px] text-amber-900/80 font-medium">أرفق الصورة أولاً ليتم تسجيل إنجازك في هذه الخطوة</div>
            </div>
          </div>
          <button
            type="button"
            class="btn-pick-subtask-img inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-blue-950 hover:bg-blue-900 text-white text-xs font-extrabold transition-colors cursor-pointer active:scale-95 shrink-0 whitespace-nowrap"
          >
            <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
            </svg>
            <span>إرفاق صورة</span>
          </button>
          <input type="file" accept="image/*" class="subtask-image-input hidden" />
        </div>
      `;
    };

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
        <article class="assignment-card ${AssignmentService.getTypeThemeClass(asg)} cat-accent-rail card rounded-2xl border transition-all duration-300 overflow-hidden ${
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
                <div class="space-y-1.5 min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    ${statusBadge}
                    <h4 class="card-asg-title text-base sm:text-lg font-black tracking-tight ${isDone ? 'text-slate-800 line-through decoration-emerald-500/50' : 'text-slate-950'}">
                      ${Utils.escapeHtml(asg.title)}
                    </h4>
                  </div>
                  <div class="flex items-center gap-2 text-xs text-stone-500 font-semibold flex-wrap">
                    ${AssignmentService.renderTypeBadge(asg)}
                    ${AssignmentService.getAssignmentHours(asg) !== null ? `<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-extrabold tabular-nums cat-hours-badge">${AssignmentService.formatHoursLabel(asg.hours)}</span>` : ''}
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
                const allowImg = Boolean(sub.allowImageUpload);
                const subHasAttachment = hasSubtaskAttachment(asg.id, sub.id);

                // Step status styling: Green for done, Blue for current active next step, Stone for upcoming
                let rowBgClass = 'hover:bg-stone-50/80';
                if (isChecked) {
                  rowBgClass = 'bg-stone-50/60';
                } else if (isNextStep) {
                  rowBgClass = 'bg-blue-50/40 ring-1 ring-inset ring-blue-400/50';
                }

                return `
                  <div class="subtask-row flex flex-col gap-2.5 p-4 sm:p-4.5 transition-all duration-200 ${rowBgClass}" data-asg-id="${asg.id}" data-sub-id="${sub.id}">
                    <label class="flex items-center gap-3.5 w-full min-w-0 ${s.isExpired ? 'cursor-not-allowed' : 'cursor-pointer'}">
                      
                      <!-- Large 28-32px Checkbox with 48px Touch Target & Smooth SVG Feedback -->
                      <div class="relative flex items-center justify-center shrink-0 w-8 h-8">
                        <input type="checkbox" 
                                class="subtask-checkbox peer sr-only" 
                                data-asg-id="${asg.id}" 
                                data-sub-id="${sub.id}"
                                data-requires-image="${allowImg ? '1' : '0'}"
                                data-points="${Number.isFinite(Number(sub.points)) ? Number(sub.points) : 0}"
                                ${isChecked ? 'checked' : ''} 
                                ${disabledAttr}>
                        
                        <!-- Custom Tactile Checkbox Box: 28px min size -->
                        <div class="custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs 
                                    ${isChecked 
                                      ? 'bg-emerald-600 border-emerald-600 text-white scale-105 shadow-sm shadow-emerald-600/20' 
                                      : ((allowImg && !subHasAttachment)
                                          ? 'border-amber-400 border-dashed bg-amber-50/60 text-amber-600 hover:border-amber-500'
                                          : (isNextStep 
                                              ? 'border-blue-600 bg-white hover:border-blue-700 hover:bg-blue-50/50' 
                                              : 'border-stone-300 bg-white hover:border-stone-400'))}">
                          ${(!isChecked && allowImg && !subHasAttachment) ? `
                            <svg class="custom-lock-svg w-3.5 h-3.5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
                            </svg>
                          ` : ''}
                          <svg class="custom-check-svg w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-200 ${isChecked ? 'scale-100 opacity-100' : ((!isChecked && allowImg && !subHasAttachment) ? 'hidden' : 'scale-50 opacity-0')}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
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

                      ${allowImg ? `
                        <span class="subtask-img-chip inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 whitespace-nowrap ${
                          subHasAttachment
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }">
                          <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/>
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"/>
                          </svg>
                          <span>${subHasAttachment ? 'تم الإرفاق ✓' : 'صورة مطلوبة'}</span>
                        </span>
                      ` : ''}
                    </label>

                    ${(allowImg || subHasAttachment) ? `
                      <div
                        class="subtask-attachment-box pr-11 sm:pr-12"
                        data-asg-id="${Utils.escapeHtml(asg.id)}"
                        data-asg-title="${Utils.escapeHtml(asg.title)}"
                        data-sub-id="${Utils.escapeHtml(sub.id)}"
                        data-sub-title="${Utils.escapeHtml(sub.title)}"
                        data-is-expired="${s.isExpired ? '1' : '0'}"
                      >
                        ${buildSubtaskAttachmentBoxHtml(asg, sub, subHasAttachment, s.isExpired)}
                      </div>
                    ` : ''}
                  </div>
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
          row.className = 'subtask-row flex flex-col gap-2.5 p-4 sm:p-4.5 transition-all duration-200 bg-stone-50/60';
        } else if (isNextStep) {
          row.className = 'subtask-row flex flex-col gap-2.5 p-4 sm:p-4.5 transition-all duration-200 bg-blue-50/50 ring-1 ring-inset ring-blue-500/60 shadow-2xs';
        } else {
          row.className = 'subtask-row flex flex-col gap-2.5 p-4 sm:p-4.5 transition-all duration-200 hover:bg-stone-50/70 opacity-85 hover:opacity-100';
        }

        // 2. Custom Checkbox Box
        const needsMissingImg = Boolean(
          checkbox &&
          checkbox.dataset.requiresImage === '1' &&
          !hasSubtaskAttachment(checkbox.dataset.asgId, checkbox.dataset.subId)
        );
        if (customBox) {
          if (isChecked) {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs bg-emerald-600 border-emerald-600 text-white scale-105 shadow-sm shadow-emerald-600/20';
          } else if (needsMissingImg) {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 border-dashed transition-all duration-200 flex items-center justify-center shadow-2xs border-amber-400 bg-amber-50/60 text-amber-600 hover:border-amber-500';
          } else if (isNextStep) {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs border-blue-600 bg-white hover:border-blue-700 hover:bg-blue-50/60 ring-2 ring-blue-400/30';
          } else {
            customBox.className = 'custom-check-box w-7 h-7 sm:w-8 sm:h-8 rounded-lg border-2 transition-all duration-200 flex items-center justify-center shadow-2xs border-stone-300 bg-white hover:border-stone-400';
          }

          let lockSvg = customBox.querySelector('.custom-lock-svg');
          const actualCheckSvg = customBox.querySelector('.custom-check-svg') || checkSvg;
          if (!isChecked && needsMissingImg) {
            if (!lockSvg) {
              customBox.insertAdjacentHTML(
                'afterbegin',
                '<svg class="custom-lock-svg w-3.5 h-3.5 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>'
              );
            }
            if (actualCheckSvg) actualCheckSvg.setAttribute('class', 'custom-check-svg w-4 h-4 sm:w-5 sm:h-5 hidden');
          } else {
            if (lockSvg) lockSvg.remove();
            if (actualCheckSvg) {
              if (isChecked) {
                actualCheckSvg.setAttribute('class', 'custom-check-svg w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-200 scale-100 opacity-100 text-white');
              } else {
                actualCheckSvg.setAttribute('class', 'custom-check-svg w-4 h-4 sm:w-5 sm:h-5 transition-transform duration-200 scale-50 opacity-0');
              }
            }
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

    let lastDeferredSyncToastAt = 0;
    const syncCardAndHeroFromCheckboxes = (card, { allowCelebration = true } = {}) => {
      const allCardCheckboxes = Array.from(card.querySelectorAll('.subtask-checkbox'));
      const checkedCardCheckboxes = allCardCheckboxes.filter(c => c.checked);
      const totalSub = allCardCheckboxes.length;
      const doneSub = checkedCardCheckboxes.length;
      const percentage = totalSub > 0 ? Math.round((doneSub / totalSub) * 100) : 0;
      const isAllDone = totalSub > 0 && doneSub === totalSub;

      const previousDoneState = card.dataset.isDone === '1';
      card.dataset.isDone = isAllDone ? '1' : '0';

      updateCardStepsVisualState(card);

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

      if (allowCelebration && isAllDone && !previousDoneState) {
        StudentView.triggerCompletionFireworks();
        StudentView.showCompletionCelebrationMessage(card);
      }

      if (previousDoneState !== isAllDone) {
        if (this._reorderTimeout) clearTimeout(this._reorderTimeout);
        this._reorderTimeout = setTimeout(() => {
          updateListOrder();
        }, isAllDone ? 600 : 250);
      }

      // Accurate in-place Overall Hero Progress Bar & Passed Count Update (0ms)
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
      const renderedCards = Array.from(listEl.querySelectorAll('.assignment-card'));
      const completedAssignmentsCount = renderedCards.filter(cardEl => {
        const cbs = Array.from(cardEl.querySelectorAll('.subtask-checkbox'));
        return cbs.length > 0 && cbs.every(cb => cb.checked);
      }).length;

      this.updateHeroProgress({
        mode: (overallPct > 0 || completedAssignmentsCount > 0) ? 'started' : 'ready',
        completedCount: completedAssignmentsCount,
        totalCount: renderedCards.length,
        percentage: overallPct
      });

      return checkedCardCheckboxes.map(c => c.dataset.subId);
    };

    // Attach checkbox event listeners with INSTANT OPTIMISTIC IN-PLACE UI UPDATES & CONFIRMED FIRESTORE PERSISTENCE
    listEl.querySelectorAll('.subtask-checkbox').forEach(chk => {
      chk.addEventListener('change', async () => {
        const asgId = chk.dataset.asgId;
        const isChecked = chk.checked;
        const card = chk.closest('.assignment-card');
        if (!card) return;

        const allCardCheckboxes = Array.from(card.querySelectorAll('.subtask-checkbox'));
        const currentIndex = allCardCheckboxes.indexOf(chk);

        // Snapshot previous confirmed checked IDs before applying optimistic change (used if server rejects write)
        const storedBefore = (Storage.getProgress() || {})[effectiveUid]?.[asgId];
        const prevCheckedIds = Array.isArray(storedBefore) ? [...storedBefore] : [];

        // Sequential Step Completion & Required Image Validation:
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

          // Block completion if this step (or any prior step) requires an image attachment and none has been uploaded yet
          for (let i = 0; i <= currentIndex; i++) {
            const stepChk = allCardCheckboxes[i];
            if (stepChk && stepChk.dataset.requiresImage === '1' && !hasSubtaskAttachment(asgId, stepChk.dataset.subId)) {
              chk.checked = false; // Revert change
              Utils.showToast('يلزم إرفاق الصورة المطلوبة أولاً قبل تسجيل إنجاز هذه الخطوة.', 'warning');
              const targetRow = stepChk.closest('.subtask-row');
              const attBox = targetRow?.querySelector('.subtask-attachment-box');
              if (attBox) {
                attBox.classList.add('animate-pulse', 'ring-2', 'ring-amber-400', 'rounded-xl');
                attBox.querySelector('.btn-pick-subtask-img')?.focus();
                setTimeout(() => {
                  attBox.classList.remove('animate-pulse', 'ring-2', 'ring-amber-400', 'rounded-xl');
                }, 1400);
              }
              return;
            }
          }
        } else {
          // Unchecking / Reverting: smoothly uncheck all subsequent steps in this assignment
          for (let i = currentIndex + 1; i < allCardCheckboxes.length; i++) {
            allCardCheckboxes[i].checked = false;
          }
        }

        // 1-3. Instant in-place Visual, Card & Hero Progress Update (0ms)
        const currentlyCheckedIds = syncCardAndHeroFromCheckboxes(card, { allowCelebration: true });

        // 4. Confirmed Firestore Persistence with Automatic Self-Heal & Error Rollback
        try {
          const saveRes = await ProgressService.saveAssignmentSubtasks(effectiveUid, asgId, currentlyCheckedIds, { student });
          if (saveRes && saveRes.pending && !saveRes.synced) {
            const nowTs = Date.now();
            if (nowTs - lastDeferredSyncToastAt > 4000) {
              lastDeferredSyncToastAt = nowTs;
              Utils.showToast('تم حفظ الإنجاز محلياً وسيتم مزامنته مع الخادم فور تحسّن الاتصال.', 'warning', 4000);
            }
          }
        } catch (err) {
          console.error('Progress save rejected by server:', err);
          // Revert UI checkboxes back to previous confirmed state so student is never misled
          const prevSet = new Set(prevCheckedIds);
          allCardCheckboxes.forEach(c => {
            c.checked = prevSet.has(c.dataset.subId);
          });
          syncCardAndHeroFromCheckboxes(card, { allowCelebration: false });
          Utils.showToast(
            err?.message || 'تعذّر حفظ الإنجاز في الخادم، يرجى التحقق من الاتصال والمحاولة مرة أخرى.',
            'error',
            5500
          );
        }
      });
    });

    // Attach image upload / preview / delete listeners for image-enabled subtasks
    const bindAttachmentBox = (boxEl) => {
      if (!boxEl) return;
      const asgId = boxEl.dataset.asgId;
      const asgTitle = boxEl.dataset.asgTitle || '';
      const subId = boxEl.dataset.subId;
      const subTitle = boxEl.dataset.subTitle || '';
      const isExpired = boxEl.dataset.isExpired === '1';

      const syncChip = (hasAttachment) => {
        const rowEl = boxEl.closest('.subtask-row');
        const chipEl = rowEl?.querySelector('.subtask-img-chip');
        if (!chipEl) return;
        chipEl.className = `subtask-img-chip inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 whitespace-nowrap ${
          hasAttachment
            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
            : 'bg-amber-50 text-amber-800 border-amber-200'
        }`;
        const labelSpan = chipEl.querySelector('span');
        if (labelSpan) labelSpan.textContent = hasAttachment ? 'تم الإرفاق ✓' : 'صورة مطلوبة';
      };

      const rerenderBox = (hasAttachment) => {
        boxEl.innerHTML = buildSubtaskAttachmentBoxHtml(
          { id: asgId, title: asgTitle },
          { id: subId, title: subTitle },
          Boolean(hasAttachment),
          isExpired
        );
        syncChip(Boolean(hasAttachment));
        const cardEl = boxEl.closest('.assignment-card');
        if (cardEl) updateCardStepsVisualState(cardEl);
        bindAttachmentBox(boxEl);
      };

      const fileInput = boxEl.querySelector('.subtask-image-input');
      boxEl.querySelectorAll('.btn-pick-subtask-img').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          fileInput?.click();
        });
      });

      boxEl.querySelectorAll('.btn-view-subtask-img').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (btn.disabled) return;
          const originalHtml = btn.innerHTML;
          btn.disabled = true;
          btn.textContent = 'جارٍ تحميل الصورة...';
          try {
            const currentAtt = await ProgressService.getSubtaskAttachment(effectiveUid, asgId, subId);
            if (!currentAtt?.imageData) {
              if (attachedIdsByAsg[asgId]) attachedIdsByAsg[asgId].delete(subId);
              Utils.showToast('لم يتم العثور على الصورة المرفقة.', 'warning');
              rerenderBox(false);
              return;
            }
            ProgressService.openImageLightbox({
              imageData: currentAtt.imageData,
              title: subTitle || 'الصورة المرفقة',
              subtitle: asgTitle,
              fileName: currentAtt.fileName || 'subtask-image.jpg'
            });
          } catch (_) {
            Utils.showToast('تعذّر تحميل الصورة حالياً، يرجى المحاولة مرة أخرى.', 'error');
          } finally {
            if (btn.isConnected) {
              btn.disabled = false;
              btn.innerHTML = originalHtml;
            }
          }
        });
      });

      boxEl.querySelector('.btn-delete-subtask-img')?.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const rowEl = boxEl.closest('.subtask-row');
        const chkEl = rowEl?.querySelector('.subtask-checkbox');
        const requiresImgAndChecked = Boolean(chkEl && chkEl.dataset.requiresImage === '1' && chkEl.checked);
        const confirmMsg = requiresImgAndChecked
          ? 'هل تريد حذف الصورة المرفقة؟ سيؤدي حذفها إلى إلغاء تسجيل إنجاز هذه الخطوة حتى تُرفق صورة جديدة.'
          : 'هل تريد حذف الصورة المرفقة لهذه المهمة؟';
        const ok = await Utils.confirm(confirmMsg, 'حذف الصورة');
        if (!ok) return;
        const btn = e.currentTarget;
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'جارٍ الحذف...';
        }
        try {
          await ProgressService.deleteSubtaskAttachment({
            studentId: effectiveUid,
            assignmentId: asgId,
            subtaskId: subId
          });
          if (attachedIdsByAsg[asgId]) attachedIdsByAsg[asgId].delete(subId);
          rerenderBox(false);

          if (requiresImgAndChecked && chkEl && chkEl.checked) {
            chkEl.checked = false;
            chkEl.dispatchEvent(new Event('change', { bubbles: true }));
            Utils.showToast('تم حذف الصورة وإلغاء تسجيل إنجاز الخطوة حتى تُرفق صورة جديدة', 'warning');
          } else {
            Utils.showToast('تم حذف الصورة المرفقة بنجاح', 'success');
          }
        } catch (err) {
          Utils.showToast(err?.message || 'تعذّر حذف الصورة، يرجى إعادة المحاولة.', 'error');
          rerenderBox(hasSubtaskAttachment(asgId, subId));
        }
      });

      fileInput?.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;

        const pickBtns = Array.from(boxEl.querySelectorAll('.btn-pick-subtask-img'));
        pickBtns.forEach(b => {
          b.disabled = true;
          b.textContent = 'جارٍ الحفظ...';
        });

        try {
          await ProgressService.saveSubtaskAttachment({
            studentId: effectiveUid,
            assignmentId: asgId,
            subtaskId: subId,
            file,
            student
          });
          if (!attachedIdsByAsg[asgId]) attachedIdsByAsg[asgId] = new Set();
          attachedIdsByAsg[asgId].add(subId);
          rerenderBox(true);

          // If this subtask is unchecked and all prior subtasks are already done, mark it completed smoothly
          const rowEl = boxEl.closest('.subtask-row');
          const cardEl = boxEl.closest('.assignment-card');
          const chkEl = rowEl?.querySelector('.subtask-checkbox');
          let autoCompleted = false;
          if (chkEl && !chkEl.checked && !chkEl.disabled && cardEl) {
            const cardChecks = Array.from(cardEl.querySelectorAll('.subtask-checkbox'));
            const myIdx = cardChecks.indexOf(chkEl);
            const priorsDone = myIdx >= 0 && cardChecks.slice(0, myIdx).every(c => c.checked);
            if (priorsDone) {
              chkEl.checked = true;
              chkEl.dispatchEvent(new Event('change', { bubbles: true }));
              autoCompleted = true;
            }
          }

          Utils.showToast(
            autoCompleted ? 'تم إرفاق الصورة وتسجيل إنجاز المهمة ✓' : 'تم إرفاق الصورة وحفظها بنجاح ✓',
            'success'
          );
        } catch (err) {
          Utils.showToast(err?.message || 'تعذّر رفع الصورة، يرجى إعادة المحاولة.', 'error');
          rerenderBox(hasSubtaskAttachment(asgId, subId));
        }
      });
    };

    listEl.querySelectorAll('.subtask-attachment-box').forEach(boxEl => bindAttachmentBox(boxEl));
  },

  /**
   * Compute a stable daily index so each day starts on a fresh wisdom quote
   */
  getDailyQuoteIndex(total) {
    if (!total) return 0;
    const now = new Date();
    const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    return ((dayNumber % total) + total) % total;
  },

  /**
   * Initialize motivational quotes carousel with daily start, swipe, desktop 32px arrows, N/11 counter, and 9s auto-rotation
   */
  initQuoteCarousel() {
    const card = document.getElementById('student-quote-card');
    const prevBtn = document.getElementById('quote-prev-btn');
    const nextBtn = document.getElementById('quote-next-btn');
    const textContainer = document.getElementById('quote-text-container');
    if (!card || !textContainer) return;

    // Clean up any previous timers/scroll listeners
    if (this._quoteInterval) {
      clearInterval(this._quoteInterval);
      this._quoteInterval = null;
    }
    if (this._quoteScrollTimeout) {
      clearTimeout(this._quoteScrollTimeout);
      this._quoteScrollTimeout = null;
    }
    if (this._quoteScrollHandler) {
      window.removeEventListener('scroll', this._quoteScrollHandler);
      this._quoteScrollHandler = null;
    }

    this._isQuotePaused = false;
    this._isQuoteScrollPaused = false;

    const total = MOTIVATIONAL_QUOTES.length;
    const chosenIndex = this.getDailyQuoteIndex(total);
    this._currentQuoteIndex = chosenIndex;

    // Render initial content and N / 11 counter
    this.renderQuoteContent(chosenIndex);
    this.updateQuoteCounter(chosenIndex);

    const prefersReducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

    const restartAutoRotation = () => {
      if (this._quoteInterval) {
        clearInterval(this._quoteInterval);
        this._quoteInterval = null;
      }
      if (prefersReducedMotion) return;
      this._quoteInterval = setInterval(() => {
        if (!this._isQuotePaused && !this._isQuoteScrollPaused) {
          this.nextQuote();
        }
      }, 9000);
    };

    // Desktop right & left manual navigation buttons
    if (prevBtn) {
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.prevQuote();
        restartAutoRotation();
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.nextQuote();
        restartAutoRotation();
      });
    }

    // Pause on hover or focus
    card.addEventListener('mouseenter', () => { this._isQuotePaused = true; });
    card.addEventListener('mouseleave', () => { this._isQuotePaused = false; });
    card.addEventListener('focusin', () => { this._isQuotePaused = true; });
    card.addEventListener('focusout', () => { this._isQuotePaused = false; });

    // Pause during page scroll so the card never shifts while reading/scrolling
    this._quoteScrollHandler = () => {
      this._isQuoteScrollPaused = true;
      if (this._quoteScrollTimeout) clearTimeout(this._quoteScrollTimeout);
      this._quoteScrollTimeout = setTimeout(() => {
        this._isQuoteScrollPaused = false;
      }, 1500);
    };
    window.addEventListener('scroll', this._quoteScrollHandler, { passive: true });

    // Touch swipe support on mobile devices (pauses while touching & resets timer on release)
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
          if (deltaX < 0) {
            this.nextQuote();
          } else {
            this.prevQuote();
          }
          restartAutoRotation();
        }
      }
    }, { passive: true });

    card.addEventListener('touchcancel', () => {
      this._isQuotePaused = false;
    }, { passive: true });

    // Start 9-second auto-rotation unless user prefers reduced motion
    restartAutoRotation();
  },

  /**
   * Render quote content in Amiri font with lighter navy normal weight and #92400e bold key phrases
   */
  renderQuoteContent(index) {
    const textContainer = document.getElementById('quote-text-container');
    const authorContainer = document.getElementById('quote-author-container');
    if (!textContainer) return;
    const q = MOTIVATIONAL_QUOTES[index];
    if (!q) return;

    const renderSegments = (segments = []) => segments.map(seg => (
      seg.highlight
        ? `<span class="font-bold text-[#92400e]">${Utils.escapeHtml(seg.text)}</span>`
        : Utils.escapeHtml(seg.text)
    )).join('');

    if (q.type === 'verse') {
      textContainer.className = 'font-serif text-sm sm:text-base md:text-lg font-normal text-[#2b3f66] leading-[1.95] min-h-[5.75rem] sm:min-h-[6rem] flex flex-col items-center justify-center gap-0.5';
      textContainer.innerHTML = `
        <span class="block">${renderSegments(q.sadr)}</span>
        <span class="block">${renderSegments(q.ajuz)}</span>
      `;
    } else {
      textContainer.className = 'font-serif text-base sm:text-lg md:text-xl font-normal text-[#2b3f66] leading-[1.95] min-h-[5.75rem] sm:min-h-[6rem] flex flex-col items-center justify-center';
      textContainer.innerHTML = q.lines.map(line => (
        line.highlight
          ? `<span class="block font-bold text-[#92400e]">${Utils.escapeHtml(line.text)}</span>`
          : `<span class="block font-normal text-[#2b3f66]">${Utils.escapeHtml(line.text)}</span>`
      )).join('');
    }

    if (authorContainer) {
      const sourceText = String(q.author || q.source || '').trim();
      if (sourceText) {
        authorContainer.textContent = `— ${sourceText}`;
        authorContainer.classList.remove('hidden');
      } else {
        authorContainer.textContent = '';
        authorContainer.classList.add('hidden');
      }
    }
  },

  /**
   * Update the compact N / 11 counter
   */
  updateQuoteCounter(activeIndex) {
    const counterEl = document.getElementById('quote-counter');
    if (!counterEl) return;
    counterEl.textContent = `${activeIndex + 1} / ${MOTIVATIONAL_QUOTES.length}`;
  },

  /**
   * Transition to a specific quote with 400ms fade + translateY(8px) effect (respecting prefers-reduced-motion)
   */
  goToQuote(newIndex) {
    if (this._isQuoteAnimating) return;
    const wrapper = document.getElementById('quote-content-wrapper');
    const prefersReducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

    if (!wrapper || prefersReducedMotion) {
      this._currentQuoteIndex = newIndex;
      this.renderQuoteContent(newIndex);
      this.updateQuoteCounter(newIndex);
      return;
    }

    this._isQuoteAnimating = true;
    wrapper.style.opacity = '0';
    wrapper.style.transform = 'translateY(8px)';

    setTimeout(() => {
      this._currentQuoteIndex = newIndex;
      this.renderQuoteContent(newIndex);
      this.updateQuoteCounter(newIndex);
      void wrapper.offsetWidth;
      wrapper.style.opacity = '1';
      wrapper.style.transform = 'translateY(0)';
      setTimeout(() => {
        this._isQuoteAnimating = false;
      }, 400);
    }, 200);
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
