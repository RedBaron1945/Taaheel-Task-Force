/**
 * Exam-to-Achievement Auto-Sync Modal («ترحيل نتائج الاختبارات إلى سجل الإنجاز»)
 * General Supervisor tool that maps recorded platform exams to curriculum items
 * (highlighting نواقض الإسلام، القواعد الأربع، لامية إبن تيمية + all other items),
 * lets the supervisor choose either a passing percentage (%) or a specific passing
 * score per exam, previews exact pass/fail results, and batch-syncs to Firestore.
 */

import { AchievementService, PREVIOUS_ACHIEVEMENT_ITEMS } from './achievementService.js';
import { ExamService } from './examService.js';
import { UserService } from './userService.js';
import { Utils } from './utils.js';

const PRIMARY_ITEM_IDS = ['item_5', 'item_6', 'item_7']; // نواقض الإسلام، القواعد الأربع، لامية إبن تيمية

const ITEM_MATCH_KEYWORDS = {
  item_1: ['الاصول الثلاثه', 'اصول ثلاثه', 'الاصول ال3', 'ثلاثه الاصول'],
  item_2: ['الاربعون النوويه', 'الاربعين النوويه', 'النوويه'],
  item_3: ['تحفه الاطفال', 'التحفه'],
  item_4: ['الروح والريحان', 'الروح و الريحان', 'ريحان'],
  item_5: ['نواقض الاسلام', 'النواقض', 'نواقض'],
  item_6: ['القواعد الاربع', 'قواعد اربع', 'القواعد'],
  item_7: ['لاميه ابن تيميه', 'لاميه تيميه', 'اللاميه', 'لاميه']
};

function normalizeArabic(str) {
  return String(str || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // strip tashkeel & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function findAutoMatchedExamId(itemId, exams = [], usedExamIds = new Set()) {
  const keywords = ITEM_MATCH_KEYWORDS[itemId];
  if (!keywords || !exams.length) return '';
  for (const exam of exams) {
    if (usedExamIds.has(exam.id)) continue;
    const normTitle = normalizeArabic(exam.title);
    if (!normTitle) continue;
    if (keywords.some(kw => normTitle.includes(kw))) {
      return exam.id;
    }
  }
  return '';
}

function defaultScoreThresholdForExam(exam) {
  const maxPts = round2(exam?.totalPoints || 0);
  if (maxPts <= 0) return 0;
  return round2(Math.ceil((maxPts * 0.6) * 2) / 2); // clean 0.5 step at ~60%
}

export const AchievementSyncUI = {
  /**
   * Open the interactive modal for General Supervisor
   */
  async open({ exams = null, submissions = null, students = null, onSynced = null } = {}) {
    let modal = document.getElementById('exam-achievement-sync-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'exam-achievement-sync-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'ach-sync-modal-title');
      document.body.appendChild(modal);
    }

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.style.display = 'none';
      document.body.style.overflow = '';
    };

    // Show immediate loading dialog
    modal.innerHTML = `
      <div class="modal-dialog p-6 max-w-2xl w-[calc(100%-1.5rem)] bg-white rounded-3xl border border-stone-200 shadow-2xl text-center space-y-3">
        <div class="w-10 h-10 mx-auto rounded-full border-4 border-stone-200 border-t-blue-900 animate-spin"></div>
        <div class="text-sm font-bold text-slate-800">جاري تحميل نتائج الاختبارات وسجلات الإنجاز...</div>
      </div>
    `;
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    let loadedExams = Array.isArray(exams) ? exams : [];
    let loadedSubs = Array.isArray(submissions) ? submissions : [];
    let loadedStudents = Array.isArray(students) ? students : [];
    let existingRecordsMap = new Map();

    try {
      const [fetchedExams, fetchedSubs, fetchedStudents, fetchedRecords] = await Promise.all([
        exams ? Promise.resolve(exams) : ExamService.getExams({ publishedOnly: false }),
        submissions ? Promise.resolve(submissions) : ExamService.getSubmissions(),
        students ? Promise.resolve(students) : UserService.getStudents(),
        AchievementService.getAllStudentRecords()
      ]);
      loadedExams = Array.isArray(fetchedExams) ? fetchedExams : [];
      loadedSubs = Array.isArray(fetchedSubs) ? fetchedSubs : [];
      loadedStudents = Array.isArray(fetchedStudents) ? fetchedStudents : [];
      existingRecordsMap = fetchedRecords instanceof Map ? fetchedRecords : new Map();
    } catch (err) {
      Utils.showToast(err?.message || 'تعذر تحميل بيانات الاختبارات وسجلات الطلاب.', 'error');
      closeModal();
      return;
    }

    // Build quick lookups
    const examById = new Map(loadedExams.map(e => [e.id, e]));
    const subsByExamId = new Map();
    loadedSubs.forEach(sub => {
      if (!sub?.examId || !sub?.studentId) return;
      if (!subsByExamId.has(sub.examId)) subsByExamId.set(sub.examId, new Map());
      // Keep highest/latest submission per student per exam if any duplicates exist
      const examSubMap = subsByExamId.get(sub.examId);
      const prev = examSubMap.get(sub.studentId);
      if (!prev || Number(sub.totalScore || 0) >= Number(prev.totalScore || 0)) {
        examSubMap.set(sub.studentId, sub);
      }
    });

    // Helper: max points of an exam (falls back to submission maxScore if needed)
    const getExamMaxPoints = (examId) => {
      const ex = examById.get(examId);
      const pts = round2(ex?.totalPoints || 0);
      if (pts > 0) return pts;
      const subMap = subsByExamId.get(examId);
      if (subMap && subMap.size > 0) {
        const firstSub = subMap.values().next().value;
        return round2(firstSub?.maxScore || 0);
      }
      return 0;
    };

    // Initial state with auto-matching for primary 3 items
    const usedAutoExamIds = new Set();
    const mapping = {}; // { itemId: examId }
    const autoMatchedFlags = {};
    const scoreThresholds = {}; // { itemId: number }

    PRIMARY_ITEM_IDS.forEach(itemId => {
      const matched = findAutoMatchedExamId(itemId, loadedExams, usedAutoExamIds);
      mapping[itemId] = matched;
      if (matched) {
        usedAutoExamIds.add(matched);
        autoMatchedFlags[itemId] = true;
        scoreThresholds[itemId] = defaultScoreThresholdForExam(examById.get(matched));
      } else {
        scoreThresholds[itemId] = 0;
      }
    });

    PREVIOUS_ACHIEVEMENT_ITEMS.forEach(item => {
      if (!(item.id in mapping)) {
        mapping[item.id] = '';
        scoreThresholds[item.id] = 0;
      }
    });

    const state = {
      mode: 'percentage', // 'percentage' | 'score'
      percentThreshold: 60,
      nonTakersPolicy: 'leave', // 'leave' | 'failed'
      overwriteExisting: true,
      showAllItems: false,
      showPreviewDetails: false,
      previewFilterItemId: 'ALL',
      mapping,
      autoMatchedFlags,
      scoreThresholds
    };

    // Ordered items: primary 3 first (نواقض، القواعد، لامية), then the remaining items
    const primaryItems = PRIMARY_ITEM_IDS
      .map(id => PREVIOUS_ACHIEVEMENT_ITEMS.find(i => i.id === id))
      .filter(Boolean);
    const otherItems = PREVIOUS_ACHIEVEMENT_ITEMS.filter(i => !PRIMARY_ITEM_IDS.includes(i.id));

    // Compute live preview plan from current state
    const computePlan = () => {
      const activeMappings = Object.entries(state.mapping)
        .filter(([, examId]) => Boolean(examId && examById.has(examId)))
        .map(([itemId, examId]) => ({
          itemId,
          itemTitle: PREVIOUS_ACHIEVEMENT_ITEMS.find(i => i.id === itemId)?.title || itemId,
          examId,
          exam: examById.get(examId),
          maxPoints: getExamMaxPoints(examId)
        }));

      // Active student directory + any student who submitted one of the mapped exams
      const studentMap = new Map();
      loadedStudents.forEach(st => {
        if (st?.id) {
          studentMap.set(st.id, {
            id: st.id,
            name: st.name || 'طالب',
            mahadName: st.mahadName || '—'
          });
        }
      });
      activeMappings.forEach(({ examId }) => {
        const subMap = subsByExamId.get(examId);
        if (!subMap) return;
        subMap.forEach((sub, sid) => {
          if (!studentMap.has(sid)) {
            studentMap.set(sid, {
              id: sid,
              name: sub.studentName || 'طالب',
              mahadName: sub.mahadName || '—'
            });
          }
        });
      });

      const allStudentsList = Array.from(studentMap.values())
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));

      const perItemStats = [];
      const studentUpdatesMap = new Map(); // studentId -> { student, existingStatuses, itemUpdates: {}, details: [] }
      const previewRows = [];

      const pctTarget = Math.max(0, Math.min(100, Number(state.percentThreshold) || 0));

      activeMappings.forEach(({ itemId, itemTitle, examId, exam, maxPoints }) => {
        const subMap = subsByExamId.get(examId) || new Map();
        const scoreTarget = Math.max(0, Number(state.scoreThresholds[itemId]) || 0);

        let passedCount = 0;
        let failedCount = 0;
        let notTakenCount = 0;
        let pendingReviewCount = 0;

        allStudentsList.forEach(st => {
          const sub = subMap.get(st.id);
          const existingRec = existingRecordsMap.get(st.id);
          const existingStatuses = existingRec?.statuses || {};
          const prevStatus = existingStatuses[itemId] || null;

          let nextStatus = null;
          let score = null;
          let maxScore = maxPoints;
          let pct = null;
          let tookExam = false;

          if (sub) {
            tookExam = true;
            score = round2(sub.totalScore || 0);
            maxScore = round2(sub.maxScore || maxPoints || 0);
            pct = maxScore > 0 ? round2((score / maxScore) * 100) : 0;
            if (sub.gradingStatus === 'pending_review') pendingReviewCount++;

            const isPassed = state.mode === 'percentage'
              ? (maxScore > 0 && (pct + 1e-6) >= pctTarget)
              : ((score + 1e-6) >= scoreTarget);

            nextStatus = isPassed ? 'passed' : 'failed';
            if (isPassed) passedCount++;
            else failedCount++;
          } else {
            notTakenCount++;
            if (state.nonTakersPolicy === 'failed') {
              nextStatus = 'failed';
              failedCount++;
            }
          }

          if (nextStatus) {
            const effectiveStatus = (!state.overwriteExisting && prevStatus) ? prevStatus : nextStatus;
            const willChange = effectiveStatus !== prevStatus;

            if (!studentUpdatesMap.has(st.id)) {
              studentUpdatesMap.set(st.id, {
                studentId: st.id,
                student: st,
                existingStatuses,
                itemUpdates: {}
              });
            }
            if (state.overwriteExisting || !prevStatus) {
              studentUpdatesMap.get(st.id).itemUpdates[itemId] = nextStatus;
            }

            previewRows.push({
              studentId: st.id,
              studentName: st.name,
              mahadName: st.mahadName,
              itemId,
              itemTitle,
              tookExam,
              score,
              maxScore,
              pct,
              prevStatus,
              nextStatus: effectiveStatus,
              willChange,
              pendingReview: Boolean(sub && sub.gradingStatus === 'pending_review')
            });
          }
        });

        perItemStats.push({
          itemId,
          itemTitle,
          examId,
          examTitle: exam.title || '',
          maxPoints,
          scoreTarget,
          passedCount,
          failedCount,
          notTakenCount,
          pendingReviewCount,
          testedCount: subMap.size
        });
      });

      // Count how many student docs will actually change in Firestore
      let studentsToUpdateCount = 0;
      const entries = [];
      studentUpdatesMap.forEach(entry => {
        entries.push(entry);
        const prev = entry.existingStatuses || {};
        const hasRealChange = Object.entries(entry.itemUpdates).some(([itemId, val]) => {
          if (!state.overwriteExisting && prev[itemId]) return false;
          return prev[itemId] !== val;
        });
        if (hasRealChange) studentsToUpdateCount++;
      });

      return {
        activeMappings,
        perItemStats,
        entries,
        previewRows,
        studentsToUpdateCount
      };
    };

    const renderExamOptions = (selectedExamId) => {
      const opts = [`<option value="">-- عدم الترحيل --</option>`];
      loadedExams.forEach(ex => {
        const tested = subsByExamId.get(ex.id)?.size || 0;
        const pts = getExamMaxPoints(ex.id);
        const label = `${ex.title || 'اختبار'} (${pts} درجة · ${tested} مختبر)`;
        opts.push(
          `<option value="${Utils.escapeHtml(ex.id)}" ${ex.id === selectedExamId ? 'selected' : ''}>${Utils.escapeHtml(label)}</option>`
        );
      });
      return opts.join('');
    };

    const renderItemRow = (item, isPrimary = false) => {
      const selectedExamId = state.mapping[item.id] || '';
      const hasExam = Boolean(selectedExamId && examById.has(selectedExamId));
      const maxPts = hasExam ? getExamMaxPoints(selectedExamId) : 0;
      const equivScore = maxPts > 0
        ? round2((maxPts * (Number(state.percentThreshold) || 0)) / 100)
        : 0;
      const scoreVal = state.scoreThresholds[item.id] ?? 0;

      return `
        <div class="p-3 sm:p-3.5 rounded-2xl border ${hasExam ? 'bg-blue-50/40 border-blue-200/80' : 'bg-stone-50/70 border-stone-200/90'} space-y-2.5 transition-colors">
          <div class="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
            <div class="sm:w-40 shrink-0 flex items-center gap-1.5 flex-wrap">
              <span class="text-xs sm:text-sm font-black text-slate-900">${Utils.escapeHtml(item.title)}</span>
              ${isPrimary && state.autoMatchedFlags[item.id] && hasExam ? `
                <span class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100/90 text-emerald-800 border border-emerald-200">مطابقة تلقائية</span>
              ` : ''}
            </div>
            <div class="flex-1 min-w-0">
              <select data-item-id="${Utils.escapeHtml(item.id)}" class="ach-sync-exam-select w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-stone-300 text-xs sm:text-sm font-semibold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-800 cursor-pointer">
                ${renderExamOptions(selectedExamId)}
              </select>
            </div>
          </div>

          ${hasExam ? `
            <div class="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-stone-200/70 text-[11px] sm:text-xs">
              ${state.mode === 'score' ? `
                <label class="inline-flex items-center gap-2 font-bold text-slate-800">
                  <span>درجة الاجتياز المطلوبة:</span>
                  <input type="number" min="0" max="${maxPts || 1000}" step="0.5" value="${scoreVal}" data-score-item-id="${Utils.escapeHtml(item.id)}" class="ach-sync-score-input w-20 px-2.5 py-1 rounded-lg bg-white border border-blue-300 text-center font-black text-blue-950 tabular-nums focus:outline-hidden focus:ring-2 focus:ring-blue-800" />
                  <span class="text-stone-500 font-semibold">من أصل ${maxPts} درجة</span>
                </label>
              ` : `
                <span class="ach-row-equiv-score text-slate-700 font-semibold tabular-nums" data-equiv-item-id="${Utils.escapeHtml(item.id)}">
                  يعادل <strong class="text-blue-950 font-black">${equivScore}</strong> من أصل <strong>${maxPts}</strong> درجة
                </span>
              `}
              <span class="ach-row-live-badge font-bold tabular-nums text-stone-600" data-live-item-id="${Utils.escapeHtml(item.id)}"></span>
            </div>
          ` : ''}
        </div>
      `;
    };

    const renderModal = () => {
      const plan = computePlan();
      const visibleItems = state.showAllItems
        ? [...primaryItems, ...otherItems]
        : primaryItems;

      const noExams = loadedExams.length === 0;
      const totalPendingReview = plan.perItemStats.reduce((s, r) => s + r.pendingReviewCount, 0);

      modal.innerHTML = `
        <div class="modal-dialog w-[calc(100%-1rem)] sm:w-full max-w-3xl max-h-[92vh] bg-white rounded-3xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden">
          <!-- Header -->
          <div class="px-5 py-4 sm:px-6 bg-gradient-to-l from-slate-950 via-blue-950 to-blue-900 text-white flex items-start justify-between gap-3 shrink-0">
            <div class="space-y-1 min-w-0">
              <div class="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                <span>ترحيل تلقائي من بوابة الاختبارات</span>
              </div>
              <h3 id="ach-sync-modal-title" class="text-base sm:text-lg font-black text-white leading-snug">
                ترحيل نتائج الاختبارات إلى «سجل إنجازي»
              </h3>
              <p class="text-[11px] sm:text-xs text-blue-100/85">
                اربط الاختبارات بالتكاليف وحدد نسبة أو درجة النجاح ليتم تسجيل «مجتاز / غير مجتاز» تلقائياً لكل طالب.
              </p>
            </div>
            <button type="button" id="ach-sync-close-x" class="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-xl font-bold cursor-pointer shrink-0 transition-colors" aria-label="إغلاق">&times;</button>
          </div>

          <!-- Body -->
          <div class="p-4 sm:p-6 overflow-y-auto space-y-5 text-right flex-1">
            ${noExams ? `
              <div class="p-6 rounded-2xl bg-stone-50 border border-stone-200 text-center space-y-2">
                <div class="text-sm font-black text-slate-800">لا توجد اختبارات مسجّلة في الموقع حالياً</div>
                <p class="text-xs text-stone-500">أضف اختبارات في بوابة الاختبارات أولاً ليتم ربط نتائجها بسجل إنجاز الطلاب.</p>
              </div>
            ` : `
              <!-- Step 1: Passing Rule (Percentage vs Exact Score) -->
              <div class="p-4 rounded-2xl bg-stone-50/90 border border-stone-200/90 space-y-3">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div>
                    <div class="text-xs sm:text-sm font-black text-slate-900">1. معيار الاجتياز (النجاح)</div>
                    <div class="text-[11px] text-stone-500 mt-0.5">اختر الاحتساب بنسبة مئوية موحّدة أو بدرجة محددة لكل اختبار</div>
                  </div>
                  <div class="inline-flex p-1 rounded-xl bg-stone-200/75 border border-stone-300/60 shrink-0 self-start sm:self-auto" role="radiogroup" aria-label="طريقة احتساب النجاح">
                    <button type="button" data-sync-mode="percentage" class="ach-sync-mode-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${state.mode === 'percentage' ? 'bg-blue-950 text-white shadow-xs' : 'text-stone-700 hover:text-slate-950'}">
                      نسبة مئوية (%)
                    </button>
                    <button type="button" data-sync-mode="score" class="ach-sync-mode-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${state.mode === 'score' ? 'bg-blue-950 text-white shadow-xs' : 'text-stone-700 hover:text-slate-950'}">
                      درجة محددة
                    </button>
                  </div>
                </div>

                ${state.mode === 'percentage' ? `
                  <div class="flex items-center gap-3 flex-wrap pt-1">
                    <label for="ach-sync-pct-input" class="text-xs font-bold text-slate-800">النسبة المئوية المطلوبة للاجتياز:</label>
                    <div class="inline-flex items-center gap-1.5">
                      <input type="number" id="ach-sync-pct-input" min="1" max="100" step="1" value="${state.percentThreshold}" class="w-20 min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white border border-blue-300 text-center text-sm font-black text-blue-950 tabular-nums focus:outline-hidden focus:ring-2 focus:ring-blue-800" />
                      <span class="text-sm font-black text-slate-700">%</span>
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                      ${[50, 60, 70, 75, 80].map(preset => `
                        <button type="button" data-pct-preset="${preset}" class="ach-pct-preset-btn px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${Number(state.percentThreshold) === preset ? 'bg-blue-900 text-white border-blue-900' : 'bg-white text-slate-700 border-stone-300 hover:bg-stone-100'}">${preset}%</button>
                      `).join('')}
                    </div>
                  </div>
                ` : `
                  <p class="text-[11px] sm:text-xs text-blue-900 bg-blue-50/80 border border-blue-200/80 rounded-xl px-3 py-2 font-semibold">
                    حدّد درجة النجاح المطلوبة أسفل كل اختبار مختار في القائمة التالية (حسب الدرجة الكاملة لكل اختبار).
                  </p>
                `}
              </div>

              <!-- Step 2: Map Exams to Achievement Items -->
              <div class="space-y-2.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div class="text-xs sm:text-sm font-black text-slate-900">2. ربط الاختبارات بالتكاليف</div>
                    <div class="text-[11px] text-stone-500">اختر الاختبار المقابل لكل متن من المتون التالية</div>
                  </div>
                  <button type="button" id="ach-sync-toggle-all-items" class="text-xs font-bold text-blue-900 hover:underline cursor-pointer px-2 py-1 rounded-lg hover:bg-blue-50 transition-colors">
                    ${state.showAllItems ? 'عرض المتون الأساسية فقط (3)' : `إظهار باقي التكاليف (${otherItems.length})`}
                  </button>
                </div>

                <div class="space-y-2">
                  ${visibleItems.map((item, idx) => renderItemRow(item, idx < primaryItems.length)).join('')}
                </div>
              </div>

              <!-- Step 3: Non-takers & Overwrite Options -->
              <div class="p-4 rounded-2xl bg-stone-50/90 border border-stone-200/90 space-y-3">
                <div class="text-xs sm:text-sm font-black text-slate-900">3. خيارات الترحيل</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label class="flex items-start gap-2.5 p-3 rounded-xl border ${state.nonTakersPolicy === 'leave' ? 'bg-white border-blue-800 ring-1 ring-blue-800/20' : 'bg-white/60 border-stone-200'} cursor-pointer">
                    <input type="radio" name="ach-non-takers" value="leave" class="mt-0.5 accent-blue-900 cursor-pointer" ${state.nonTakersPolicy === 'leave' ? 'checked' : ''} />
                    <div>
                      <div class="text-xs font-bold text-slate-900">من لم يختبر: يُترك بدون تغيير</div>
                      <div class="text-[11px] text-stone-500 mt-0.5">يُحدَّث فقط من لديهم تسليم في الاختبار</div>
                    </div>
                  </label>
                  <label class="flex items-start gap-2.5 p-3 rounded-xl border ${state.nonTakersPolicy === 'failed' ? 'bg-white border-blue-800 ring-1 ring-blue-800/20' : 'bg-white/60 border-stone-200'} cursor-pointer">
                    <input type="radio" name="ach-non-takers" value="failed" class="mt-0.5 accent-blue-900 cursor-pointer" ${state.nonTakersPolicy === 'failed' ? 'checked' : ''} />
                    <div>
                      <div class="text-xs font-bold text-slate-900">من لم يختبر: يُسجّل «غير مجتاز»</div>
                      <div class="text-[11px] text-stone-500 mt-0.5">يشمل جميع الطلاب النشطين بالدفعة</div>
                    </div>
                  </label>
                </div>

                <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer pt-0.5">
                  <input type="checkbox" id="ach-sync-overwrite" class="w-4 h-4 accent-blue-900 cursor-pointer rounded" ${state.overwriteExisting ? 'checked' : ''} />
                  <span>تحديث الحالة حتى لو كانت محددة مسبقاً للطالب</span>
                </label>
              </div>

              ${totalPendingReview > 0 ? `
                <div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-start gap-2">
                  <svg class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
                  <span>تنبيه: يوجد <strong>${totalPendingReview}</strong> تسليم بانتظار تصحيح الأسئلة المقالية؛ يتم الاحتساب حالياً بناءً على الدرجة المسجّلة الآن.</span>
                </div>
              ` : ''}

              <!-- Live Summary & Optional Preview -->
              <div id="ach-sync-preview-host" class="space-y-3"></div>
            `}
          </div>

          <!-- Footer -->
          <div class="px-5 py-3.5 sm:px-6 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 flex-wrap shrink-0">
            <div id="ach-sync-footer-note" class="text-xs font-bold text-stone-600 tabular-nums"></div>
            <div class="flex items-center gap-2 mr-auto">
              <button type="button" id="ach-sync-cancel" class="min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-stone-600 hover:bg-stone-200/70 transition-colors cursor-pointer">
                إلغاء
              </button>
              <button type="button" id="ach-sync-apply" class="min-h-[40px] px-5 py-2 rounded-xl text-xs sm:text-sm font-black text-white bg-blue-900 hover:bg-blue-950 disabled:bg-stone-300 disabled:text-stone-500 disabled:cursor-not-allowed shadow-sm transition-all cursor-pointer flex items-center gap-2">
                <span>ترحيل النتائج الآن</span>
              </button>
            </div>
          </div>
        </div>
      `;

      // Paint live preview & attach events
      paintLivePreview();
      bindEvents();
    };

    const paintLivePreview = () => {
      const plan = computePlan();
      const previewHost = modal.querySelector('#ach-sync-preview-host');
      const footerNote = modal.querySelector('#ach-sync-footer-note');
      const applyBtn = modal.querySelector('#ach-sync-apply');

      // Update equivalent score text in percentage mode live
      modal.querySelectorAll('.ach-row-equiv-score').forEach(el => {
        const itemId = el.dataset.equivItemId;
        const examId = state.mapping[itemId];
        const maxPts = examId ? getExamMaxPoints(examId) : 0;
        const equiv = maxPts > 0 ? round2((maxPts * (Number(state.percentThreshold) || 0)) / 100) : 0;
        el.innerHTML = `يعادل <strong class="text-blue-950 font-black">${equiv}</strong> من أصل <strong>${maxPts}</strong> درجة`;
      });

      // Update small live badge inside each mapped exam row
      modal.querySelectorAll('.ach-row-live-badge').forEach(el => {
        const stat = plan.perItemStats.find(s => s.itemId === el.dataset.liveItemId);
        if (!stat) {
          el.textContent = '';
          return;
        }
        el.innerHTML = `
          <span class="text-emerald-700">${stat.passedCount} مجتاز</span>
          <span class="text-stone-300 mx-1">·</span>
          <span class="text-rose-700">${stat.failedCount} غير مجتاز</span>
          ${stat.notTakenCount > 0 && state.nonTakersPolicy === 'leave' ? `<span class="text-stone-300 mx-1">·</span><span class="text-stone-400">${stat.notTakenCount} لم يختبر</span>` : ''}
        `;
      });

      if (footerNote) {
        if (plan.activeMappings.length === 0) {
          footerNote.textContent = 'اختر اختباراً واحداً على الأقل للترحيل';
        } else if (plan.studentsToUpdateCount === 0) {
          footerNote.textContent = 'جميع سجلات الطلاب مطابقة بالفعل للنتائج المختارة';
        } else {
          footerNote.textContent = `سيتم تحديث سجل ${plan.studentsToUpdateCount} ${plan.studentsToUpdateCount === 1 ? 'طالب' : (plan.studentsToUpdateCount === 2 ? 'طالبين' : (plan.studentsToUpdateCount <= 10 ? 'طلاب' : 'طالباً'))}`;
        }
      }

      if (applyBtn) {
        applyBtn.disabled = plan.activeMappings.length === 0 || plan.studentsToUpdateCount === 0;
      }

      if (!previewHost) return;

      if (plan.activeMappings.length === 0) {
        previewHost.innerHTML = `
          <div class="p-4 rounded-2xl bg-stone-50 border border-dashed border-stone-300 text-center text-xs font-semibold text-stone-500">
            اختر اختباراً واحداً على الأقل من القائمة أعلاه لمعاينة إحصائيات المجتازين وغير المجتازين.
          </div>
        `;
        return;
      }

      const filteredRows = state.previewFilterItemId === 'ALL'
        ? plan.previewRows
        : plan.previewRows.filter(r => r.itemId === state.previewFilterItemId);

      previewHost.innerHTML = `
        <div class="p-4 rounded-2xl bg-white border border-stone-200 shadow-2xs space-y-3">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="text-xs sm:text-sm font-black text-slate-900">معاينة نتائج الترحيل</div>
            <button type="button" id="ach-sync-toggle-preview-table" class="text-xs font-bold text-blue-900 hover:underline cursor-pointer">
              ${state.showPreviewDetails ? 'إخفاء جدول الأسماء' : `معاينة أسماء الطلاب (${plan.previewRows.length})`}
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            ${plan.perItemStats.map(st => `
              <div class="p-3 rounded-xl bg-stone-50 border border-stone-200/80 space-y-1.5">
                <div class="text-xs font-black text-slate-900 truncate" title="${Utils.escapeHtml(st.itemTitle)}">${Utils.escapeHtml(st.itemTitle)}</div>
                <div class="flex items-center justify-between text-[11px] font-bold tabular-nums">
                  <span class="text-emerald-700">مجتاز: ${st.passedCount}</span>
                  <span class="text-rose-700">غير مجتاز: ${st.failedCount}</span>
                </div>
                <div class="text-[10px] text-stone-500 truncate">
                  ${st.testedCount} مختبر${st.notTakenCount > 0 && state.nonTakersPolicy === 'leave' ? ` · ${st.notTakenCount} بدون اختبار` : ''}
                </div>
              </div>
            `).join('')}
          </div>

          ${state.showPreviewDetails ? `
            <div class="space-y-2 pt-2 border-t border-stone-200">
              ${plan.perItemStats.length > 1 ? `
                <div class="flex items-center gap-1.5 flex-wrap">
                  <button type="button" data-prev-item="ALL" class="ach-prev-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${state.previewFilterItemId === 'ALL' ? 'bg-blue-950 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'}">الكل (${plan.previewRows.length})</button>
                  ${plan.perItemStats.map(st => {
                    const cnt = plan.previewRows.filter(r => r.itemId === st.itemId).length;
                    return `<button type="button" data-prev-item="${Utils.escapeHtml(st.itemId)}" class="ach-prev-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${state.previewFilterItemId === st.itemId ? 'bg-blue-950 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'}">${Utils.escapeHtml(st.itemTitle)} (${cnt})</button>`;
                  }).join('')}
                </div>
              ` : ''}

              <div class="max-h-60 overflow-y-auto rounded-xl border border-stone-200">
                <table class="w-full text-right text-xs">
                  <thead class="bg-stone-50 text-stone-600 sticky top-0 border-b border-stone-200">
                    <tr>
                      <th class="py-2 px-3 font-bold">الطالب</th>
                      <th class="py-2 px-2 font-bold">التكليف</th>
                      <th class="py-2 px-2 font-bold text-center">الدرجة</th>
                      <th class="py-2 px-3 font-bold text-center">الحالة</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-stone-100">
                    ${filteredRows.length === 0 ? `
                      <tr><td colspan="4" class="py-4 text-center text-stone-400 font-semibold">لا توجد بيانات للمعاينة</td></tr>
                    ` : filteredRows.map(row => `
                      <tr class="${row.willChange ? 'bg-white' : 'bg-stone-50/50 text-stone-500'}">
                        <td class="py-2 px-3 font-bold text-slate-900">
                          <div>${Utils.escapeHtml(row.studentName)}</div>
                          <div class="text-[10px] text-stone-400 font-medium">${Utils.escapeHtml(row.mahadName)}</div>
                        </td>
                        <td class="py-2 px-2 font-semibold text-slate-700">${Utils.escapeHtml(row.itemTitle)}</td>
                        <td class="py-2 px-2 text-center tabular-nums font-bold">
                          ${row.tookExam
                            ? `${row.score} / ${row.maxScore} <span class="text-[10px] text-stone-500">(${row.pct}%)</span>`
                            : '<span class="text-stone-400 font-medium">لم يختبر</span>'}
                        </td>
                        <td class="py-2 px-3 text-center whitespace-nowrap">
                          <span class="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${row.nextStatus === 'passed' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}">
                            ${row.nextStatus === 'passed' ? 'مجتاز' : 'غير مجتاز'}
                          </span>
                          ${!row.willChange ? '<span class="block text-[9px] text-stone-400 mt-0.5">بدون تغيير</span>' : ''}
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          ` : ''}
        </div>
      `;

      previewHost.querySelector('#ach-sync-toggle-preview-table')?.addEventListener('click', () => {
        state.showPreviewDetails = !state.showPreviewDetails;
        paintLivePreview();
      });

      previewHost.querySelectorAll('.ach-prev-filter-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.previewFilterItemId = btn.dataset.prevItem || 'ALL';
          paintLivePreview();
        });
      });
    };

    const bindEvents = () => {
      modal.querySelector('#ach-sync-close-x')?.addEventListener('click', closeModal);
      modal.querySelector('#ach-sync-cancel')?.addEventListener('click', closeModal);

      // Mode switch (percentage vs exact score)
      modal.querySelectorAll('.ach-sync-mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.syncMode;
          if (nextMode === state.mode) return;
          state.mode = nextMode;
          // Ensure sensible score defaults for already-selected exams
          if (state.mode === 'score') {
            Object.entries(state.mapping).forEach(([itemId, examId]) => {
              if (examId && (!state.scoreThresholds[itemId] || state.scoreThresholds[itemId] <= 0)) {
                state.scoreThresholds[itemId] = defaultScoreThresholdForExam(examById.get(examId));
              }
            });
          }
          renderModal();
        });
      });

      // Percentage input & presets
      const pctInput = modal.querySelector('#ach-sync-pct-input');
      pctInput?.addEventListener('input', () => {
        const val = Number(pctInput.value);
        state.percentThreshold = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
        // Update preset pill highlights and row equivalent texts without losing input focus
        modal.querySelectorAll('.ach-pct-preset-btn').forEach(b => {
          const isMatch = Number(b.dataset.pctPreset) === state.percentThreshold;
          b.classList.toggle('bg-blue-900', isMatch);
          b.classList.toggle('text-white', isMatch);
          b.classList.toggle('border-blue-900', isMatch);
          b.classList.toggle('bg-white', !isMatch);
          b.classList.toggle('text-slate-700', !isMatch);
          b.classList.toggle('border-stone-300', !isMatch);
        });
        paintLivePreview();
      });

      modal.querySelectorAll('.ach-pct-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.percentThreshold = Number(btn.dataset.pctPreset) || 60;
          renderModal();
        });
      });

      // Exam dropdowns
      modal.querySelectorAll('.ach-sync-exam-select').forEach(sel => {
        sel.addEventListener('change', () => {
          const itemId = sel.dataset.itemId;
          const examId = sel.value || '';
          state.mapping[itemId] = examId;
          state.autoMatchedFlags[itemId] = false;
          if (examId) {
            state.scoreThresholds[itemId] = defaultScoreThresholdForExam(examById.get(examId));
          } else {
            state.scoreThresholds[itemId] = 0;
          }
          renderModal();
        });
      });

      // Per-exam score threshold inputs
      modal.querySelectorAll('.ach-sync-score-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const itemId = inp.dataset.scoreItemId;
          const val = Number(inp.value);
          state.scoreThresholds[itemId] = Number.isFinite(val) && val >= 0 ? val : 0;
          paintLivePreview();
        });
      });

      // Toggle all 10 items
      modal.querySelector('#ach-sync-toggle-all-items')?.addEventListener('click', () => {
        state.showAllItems = !state.showAllItems;
        renderModal();
      });

      // Non-takers radio
      modal.querySelectorAll('input[name="ach-non-takers"]').forEach(radio => {
        radio.addEventListener('change', () => {
          if (radio.checked) {
            state.nonTakersPolicy = radio.value;
            renderModal();
          }
        });
      });

      // Overwrite existing checkbox
      const overwriteCb = modal.querySelector('#ach-sync-overwrite');
      overwriteCb?.addEventListener('change', () => {
        state.overwriteExisting = Boolean(overwriteCb.checked);
        paintLivePreview();
      });

      // Apply / Sync to Firestore
      modal.querySelector('#ach-sync-apply')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const plan = computePlan();
        if (plan.activeMappings.length === 0 || plan.studentsToUpdateCount === 0) return;

        btn.disabled = true;
        const originalHtml = btn.innerHTML;
        btn.innerHTML = `<span class="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin inline-block"></span><span>جاري الترحيل...</span>`;

        try {
          const result = await AchievementService.batchSyncStatuses(plan.entries, {
            overwriteExisting: state.overwriteExisting
          });

          closeModal();
          Utils.showToast(
            `تم ترحيل النتائج بنجاح — تم تحديث سجل ${result.updatedStudents} ${result.updatedStudents === 1 ? 'طالب' : (result.updatedStudents <= 10 ? 'طلاب' : 'طالباً')} ✓`,
            'success'
          );
          if (typeof onSynced === 'function') {
            try { await onSynced(result); } catch (_) {}
          }
        } catch (err) {
          console.error('Achievement batch sync failed:', err);
          Utils.showToast(err?.message || 'تعذر إتمام ترحيل النتائج، يرجى المحاولة مجدداً.', 'error');
          btn.disabled = false;
          btn.innerHTML = originalHtml;
        }
      });
    };

    // Close on backdrop click
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };

    renderModal();
  }
};
