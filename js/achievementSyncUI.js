/**
 * Exam-to-Achievement Sync Modal («ترحيل نتائج الاختبارات»)
 * General Supervisor tool that maps platform exams to memorization matns,
 * calculates pass/fail status with safe defaults, live counters, confirmation
 * for marking non-takers as failed, and post-sync Undo rollback bar.
 */

import { AchievementService, PREVIOUS_ACHIEVEMENT_ITEMS } from './achievementService.js';
import { ExamService } from './examService.js';
import { UserService } from './userService.js';
import { Utils } from './utils.js';

const PRIMARY_ITEM_IDS = ['item_5', 'item_6', 'item_7']; // نواقض الإسلام، القواعد الأربع، لامية إبن تيمية
const PERCENT_PRESETS = [50, 60, 70, 75, 80];
const UNDO_BAR_TTL_MS = 5 * 60 * 1000; // 5 minutes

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

function toLatinDigits(str) {
  return String(str ?? '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
}

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

function formatNum(n) {
  return `<bdi dir="ltr" lang="en" class="tabular-nums">${toLatinDigits(n)}</bdi>`;
}

function formatStudentsCount(n) {
  const count = Number(n) || 0;
  if (count === 1) return `${formatNum(1)} طالب`;
  if (count === 2) return `${formatNum(2)} طالبين`;
  if (count >= 3 && count <= 10) return `${formatNum(count)} طلاب`;
  return `${formatNum(count)} طالباً`;
}

function formatMatnsCount(n) {
  const count = Number(n) || 0;
  if (count === 1) return `${formatNum(1)} متن`;
  if (count === 2) return `${formatNum(2)} متنين`;
  if (count >= 3 && count <= 10) return `${formatNum(count)} متون`;
  return `${formatNum(count)} متناً`;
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

let activeUndoTimer = null;

function dismissUndoBar() {
  if (activeUndoTimer) {
    clearTimeout(activeUndoTimer);
    activeUndoTimer = null;
  }
  const existing = document.getElementById('ach-sync-undo-bar');
  if (existing) existing.remove();
}

function showUndoBar({ updatedStudents, changedSnapshots, onUndone }) {
  dismissUndoBar();
  if (!Array.isArray(changedSnapshots) || changedSnapshots.length === 0) return;

  const bar = document.createElement('div');
  bar.id = 'ach-sync-undo-bar';
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  bar.className = 'fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-[1200] w-[calc(100%-1.5rem)] max-w-md';
  bar.innerHTML = `
    <div class="px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-700/80 flex items-center justify-between gap-3">
      <div class="flex items-center gap-2 min-w-0 text-xs sm:text-sm font-bold">
        <span class="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-xs shrink-0" aria-hidden="true">✓</span>
        <span class="truncate">تم الترحيل (${formatStudentsCount(updatedStudents)})</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" id="ach-sync-undo-btn" class="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition-colors cursor-pointer whitespace-nowrap">
          تراجع
        </button>
        <button type="button" id="ach-sync-undo-dismiss" class="w-7 h-7 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center text-base font-bold cursor-pointer transition-colors" aria-label="إغلاق">
          &times;
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(bar);

  activeUndoTimer = setTimeout(() => {
    dismissUndoBar();
  }, UNDO_BAR_TTL_MS);

  bar.querySelector('#ach-sync-undo-dismiss')?.addEventListener('click', dismissUndoBar);
  bar.querySelector('#ach-sync-undo-btn')?.addEventListener('click', async (e) => {
    const undoBtn = e.currentTarget;
    undoBtn.disabled = true;
    undoBtn.textContent = 'جاري التراجع...';
    try {
      const res = await AchievementService.restoreStatusesSnapshot(changedSnapshots);
      dismissUndoBar();
      Utils.showToast(`تم التراجع عن الترحيل واستعادة سجل ${toLatinDigits(res.restoredStudents)} طالب ✓`, 'success');
      if (typeof onUndone === 'function') {
        try { await onUndone(res); } catch (_) {}
      }
    } catch (err) {
      console.error('Undo achievement sync failed:', err);
      Utils.showToast(err?.message || 'تعذّر التراجع عن الترحيل، يرجى المحاولة مرة أخرى.', 'error');
      undoBtn.disabled = false;
      undoBtn.textContent = 'تراجع';
    }
  });
}

function showNonTakersConfirmDialog({ nonTakersCount, onConfirm }) {
  const overlay = document.createElement('div');
  overlay.className = 'fixed inset-0 z-[1300] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4';
  overlay.setAttribute('role', 'alertdialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.innerHTML = `
    <div class="w-full max-w-sm bg-white rounded-2xl border border-stone-200 shadow-2xl p-5 space-y-4 text-right">
      <div class="flex items-start gap-2.5">
        <span class="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0" aria-hidden="true">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
        </span>
        <div class="space-y-1">
          <h4 class="text-sm font-black text-slate-900">تأكيد اعتبار من لم يختبر غير مجتاز</h4>
          <p class="text-xs text-stone-600 leading-relaxed">
            سيُصنّف كل طالب لم يؤدِّ الاختبار كـ<strong class="text-rose-700 font-bold">«غير مجتاز»</strong> بدل تركه «لم يُرصد»${nonTakersCount > 0 ? ` (${formatNum(nonTakersCount)} حالة في المتون المربوطة حالياً)` : ''}. هل تريد المتابعة؟
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2 pt-1">
        <button type="button" data-confirm-action="ok" class="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black transition-colors cursor-pointer">
          تأكيد التفعيل
        </button>
        <button type="button" data-confirm-action="cancel" class="min-h-[42px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold transition-colors cursor-pointer">
          إلغاء
        </button>
      </div>
    </div>
  `;

  const closeDialog = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeDialog();
  });
  overlay.querySelector('[data-confirm-action="cancel"]')?.addEventListener('click', closeDialog);
  overlay.querySelector('[data-confirm-action="ok"]')?.addEventListener('click', () => {
    closeDialog();
    if (typeof onConfirm === 'function') onConfirm();
  });

  document.body.appendChild(overlay);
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
      <div class="modal-dialog p-6 bg-white flex flex-col items-center justify-center text-center space-y-3">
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
      const examSubMap = subsByExamId.get(sub.examId);
      const prev = examSubMap.get(sub.studentId);
      if (!prev || Number(sub.totalScore || 0) >= Number(prev.totalScore || 0)) {
        examSubMap.set(sub.studentId, sub);
      }
    });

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
    const mapping = {};
    const autoMatchedFlags = {};
    const scoreThresholds = {};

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
      isCustomPercent: false,
      nonTakersPolicy: 'leave', // 'leave' (لم يُرصد) | 'failed' (غير مجتاز)
      overwriteExisting: false, // SAFE DEFAULT: OFF
      showAllItems: false,
      showPreviewDetails: false,
      previewFilterItemId: 'ALL',
      mapping,
      autoMatchedFlags,
      scoreThresholds
    };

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
      const studentUpdatesMap = new Map();
      const previewRows = [];
      const changedItemIds = new Set();
      let overwriteConflictCount = 0; // How many previously-set statuses will change if overwriteExisting is ON
      let totalNonTakersCount = 0;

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
            totalNonTakersCount++;
            if (state.nonTakersPolicy === 'failed') {
              nextStatus = 'failed';
              failedCount++;
            }
          }

          if (nextStatus) {
            if (prevStatus && prevStatus !== nextStatus) {
              overwriteConflictCount++;
            }
            const effectiveStatus = (!state.overwriteExisting && prevStatus) ? prevStatus : nextStatus;
            const willChange = effectiveStatus !== prevStatus;
            if (willChange) {
              changedItemIds.add(itemId);
            }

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
        studentsToUpdateCount,
        changedMatnsCount: changedItemIds.size,
        overwriteConflictCount,
        totalNonTakersCount
      };
    };

    const renderExamOptions = (selectedExamId) => {
      const opts = [`<option value="">-- عدم الترحيل --</option>`];
      loadedExams.forEach(ex => {
        const tested = subsByExamId.get(ex.id)?.size || 0;
        const pts = getExamMaxPoints(ex.id);
        const label = `${ex.title || 'اختبار'} (${toLatinDigits(pts)} درجة · ${toLatinDigits(tested)} مختبر)`;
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
      const scoreVal = toLatinDigits(state.scoreThresholds[item.id] ?? 0);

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
              <select data-item-id="${Utils.escapeHtml(item.id)}" class="ach-sync-exam-select w-full min-h-[40px] px-3 py-1.5 rounded-[14px] bg-white border border-stone-300 text-xs sm:text-sm font-semibold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-800 cursor-pointer">
                ${renderExamOptions(selectedExamId)}
              </select>
            </div>
          </div>

          ${hasExam ? `
            <div class="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-stone-200/70 text-[11px] sm:text-xs">
              ${state.mode === 'score' ? `
                <label class="inline-flex items-center gap-2 font-bold text-slate-800">
                  <span>درجة الاجتياز:</span>
                  <input type="text" inputmode="decimal" dir="ltr" lang="en" value="${Utils.escapeHtml(scoreVal)}" data-score-item-id="${Utils.escapeHtml(item.id)}" class="ach-sync-score-input w-20 px-2.5 py-1 rounded-xl bg-white border border-blue-300 text-center font-black text-blue-950 tabular-nums focus:outline-hidden focus:ring-2 focus:ring-blue-800" />
                  <span class="text-stone-500 font-semibold">من أصل ${formatNum(maxPts)} درجة</span>
                </label>
              ` : `
                <span class="ach-row-equiv-score text-slate-700 font-semibold tabular-nums" data-equiv-item-id="${Utils.escapeHtml(item.id)}">
                  يعادل <strong class="text-blue-950 font-black">${formatNum(equivScore)}</strong> من أصل <strong>${formatNum(maxPts)}</strong> درجة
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

      // Check whether remaining matns have any auto-matchable or manually mapped exam
      const otherUnmatchedCount = otherItems.filter(it => {
        if (state.mapping[it.id]) return false;
        return !findAutoMatchedExamId(it.id, loadedExams, new Set());
      }).length;
      const toggleOthersLabel = state.showAllItems
        ? `عرض المتون الأساسية فقط (${toLatinDigits(primaryItems.length)})`
        : (otherUnmatchedCount === otherItems.length
          ? `${toLatinDigits(otherItems.length)} متون بلا اختبار مطابق`
          : `إظهار باقي المتون (${toLatinDigits(otherItems.length)})`);

      const isPresetSelected = !state.isCustomPercent && PERCENT_PRESETS.includes(Number(state.percentThreshold));
      const showCustomInput = state.isCustomPercent || !PERCENT_PRESETS.includes(Number(state.percentThreshold));

      modal.innerHTML = `
        <div class="modal-dialog w-full bg-white flex flex-col overflow-hidden">
          <!-- Scrollable Content (Header scrolls with content to save mobile height) -->
          <div class="flex-1 overflow-y-auto text-right">
            <!-- Compact Single-Line Header (scrolls with body, no description paragraph) -->
            <div class="px-4 sm:px-6 pt-4 pb-3.5 bg-white border-b border-stone-200 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-[11px] font-bold text-stone-500 leading-none mb-1">من بوابة الاختبارات</div>
                <h3 id="ach-sync-modal-title" class="text-base sm:text-lg font-black text-slate-900 leading-tight truncate">
                  ترحيل نتائج الاختبارات
                </h3>
              </div>
              <button type="button" id="ach-sync-close-x" class="w-10 h-10 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 flex items-center justify-center text-xl font-bold cursor-pointer shrink-0 transition-colors" aria-label="إغلاق">&times;</button>
            </div>

            <div class="p-4 sm:p-6 space-y-4">
              ${noExams ? `
                <div class="p-6 rounded-2xl bg-stone-50 border border-stone-200 text-center space-y-2">
                  <div class="text-sm font-black text-slate-800">لا توجد اختبارات مسجّلة في الموقع حالياً</div>
                  <p class="text-xs text-stone-500">أضف اختبارات في بوابة الاختبارات أولاً ليتم ربط نتائجها بسجل الإنجاز.</p>
                </div>
              ` : `
                <!-- Step 1: Passing Rule -->
                <div class="p-4 rounded-2xl bg-stone-50/90 border border-stone-200/90 space-y-3">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div class="text-xs sm:text-sm font-black text-slate-900">1. كيف يُحسب النجاح؟</div>
                    <div class="inline-flex p-1 rounded-xl bg-stone-200/75 border border-stone-300/60 shrink-0 self-start sm:self-auto" role="radiogroup" aria-label="طريقة احتساب النجاح">
                      <button type="button" data-sync-mode="percentage" class="ach-sync-mode-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${state.mode === 'percentage' ? 'bg-blue-950 text-white shadow-xs' : 'text-stone-700 hover:text-slate-950'}">
                        نسبة مئوية (<bdi dir="ltr" lang="en">%</bdi>)
                      </button>
                      <button type="button" data-sync-mode="score" class="ach-sync-mode-btn px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${state.mode === 'score' ? 'bg-blue-950 text-white shadow-xs' : 'text-stone-700 hover:text-slate-950'}">
                        درجة محددة
                      </button>
                    </div>
                  </div>

                  ${state.mode === 'percentage' ? `
                    <div class="space-y-2.5 pt-0.5">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        ${PERCENT_PRESETS.map(preset => {
                          const active = isPresetSelected && Number(state.percentThreshold) === preset;
                          return `
                            <button type="button" data-pct-preset="${preset}" class="ach-pct-preset-btn min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${active ? 'bg-blue-950 text-white border-blue-950 shadow-2xs' : 'bg-white text-slate-700 border-stone-300 hover:bg-stone-100'}">
                              <bdi dir="ltr" lang="en">${preset}%</bdi>
                            </button>
                          `;
                        }).join('')}
                        <button type="button" id="ach-pct-custom-btn" class="min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${showCustomInput ? 'bg-blue-950 text-white border-blue-950 shadow-2xs' : 'bg-white text-slate-700 border-stone-300 hover:bg-stone-100'}">
                          مخصص
                        </button>
                      </div>

                      ${showCustomInput ? `
                        <div class="flex items-center gap-2 pt-1">
                          <label for="ach-sync-pct-input" class="text-xs font-bold text-slate-700">النسبة المطلوبة:</label>
                          <div class="inline-flex items-center gap-1.5">
                            <input
                              type="text"
                              inputmode="numeric"
                              dir="ltr"
                              lang="en"
                              id="ach-sync-pct-input"
                              value="${toLatinDigits(state.percentThreshold)}"
                              class="w-20 min-h-[38px] px-2.5 py-1.5 rounded-[14px] bg-white border border-blue-400 text-center text-sm font-black text-blue-950 tabular-nums focus:outline-hidden focus:ring-2 focus:ring-blue-800"
                              aria-label="النسبة المئوية المخصصة"
                            />
                            <span class="text-sm font-black text-slate-700" dir="ltr" lang="en">%</span>
                          </div>
                        </div>
                      ` : ''}
                    </div>
                  ` : `
                    <p class="text-[11px] sm:text-xs text-blue-900 bg-blue-50/80 border border-blue-200/80 rounded-xl px-3 py-2 font-semibold">
                      حدّد درجة النجاح المطلوبة أسفل كل اختبار مختار أدناه.
                    </p>
                  `}
                </div>

                <!-- Step 2: Map Exams to Matns -->
                <div class="space-y-2.5">
                  <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="text-xs sm:text-sm font-black text-slate-900">2. ربط الاختبارات بالمتون</div>
                    <button type="button" id="ach-sync-toggle-all-items" class="text-xs font-bold text-blue-900 hover:underline cursor-pointer px-2 py-1 rounded-lg hover:bg-blue-50 transition-colors">
                      ${toggleOthersLabel}
                    </button>
                  </div>

                  <div class="space-y-2">
                    ${visibleItems.map((item, idx) => renderItemRow(item, idx < primaryItems.length)).join('')}
                  </div>
                </div>

                <!-- Step 3: Safe Migration Options -->
                <div class="p-4 rounded-2xl bg-stone-50/90 border border-stone-200/90 space-y-3">
                  <div class="text-xs sm:text-sm font-black text-slate-900">3. خيارات الترحيل</div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label class="flex items-start gap-2.5 p-3 rounded-[14px] border ${state.nonTakersPolicy === 'leave' ? 'bg-white border-blue-800 ring-1 ring-blue-800/20' : 'bg-white/60 border-stone-200'} cursor-pointer">
                      <input type="radio" name="ach-non-takers" value="leave" class="mt-0.5 accent-blue-900 cursor-pointer" ${state.nonTakersPolicy === 'leave' ? 'checked' : ''} />
                      <div>
                        <div class="text-xs font-bold text-slate-900">من لم يختبر: يُترك لم يُرصد</div>
                        <div class="text-[11px] text-stone-500 mt-0.5">يُحدَّث فقط من لديهم تسليم في الاختبار</div>
                      </div>
                    </label>
                    <label class="flex items-start gap-2.5 p-3 rounded-[14px] border ${state.nonTakersPolicy === 'failed' ? 'bg-white border-rose-600 ring-1 ring-rose-600/20' : 'bg-white/60 border-stone-200'} cursor-pointer">
                      <input type="radio" name="ach-non-takers" value="failed" class="mt-0.5 accent-rose-600 cursor-pointer" ${state.nonTakersPolicy === 'failed' ? 'checked' : ''} />
                      <div>
                        <div class="text-xs font-bold text-slate-900">اعتبار من لم يختبر غير مجتاز</div>
                        <div class="text-[11px] text-stone-500 mt-0.5">يُسجَّل كل من لم يختبر كـ«غير مجتاز»</div>
                      </div>
                    </label>
                  </div>

                  <div class="space-y-2 pt-0.5">
                    <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input type="checkbox" id="ach-sync-overwrite" class="w-4 h-4 accent-blue-900 cursor-pointer rounded" ${state.overwriteExisting ? 'checked' : ''} />
                      <span>تحديث الحالة حتى لو كانت محددة مسبقاً</span>
                    </label>
                    <div id="ach-sync-overwrite-warning" class="${state.overwriteExisting ? '' : 'hidden'}"></div>
                  </div>
                </div>

                ${totalPendingReview > 0 ? `
                  <div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-start gap-2">
                    <svg class="w-4 h-4 text-amber-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
                    <span>تنبيه: يوجد <strong>${formatNum(totalPendingReview)}</strong> تسليم بانتظار تصحيح الأسئلة المقالية؛ يتم الاحتساب حالياً بناءً على الدرجة المسجّلة الآن.</span>
                  </div>
                ` : ''}

                <!-- Compact Live Summary & Names Preview Toggle (NO duplicate stats cards) -->
                <div id="ach-sync-preview-host" class="space-y-2.5"></div>
              `}
            </div>
          </div>

          <!-- Sticky Single-Row Footer -->
          <div class="px-4 sm:px-6 py-3 bg-white border-t border-stone-200 flex items-center gap-2.5 shrink-0">
            <button type="button" id="ach-sync-apply" class="flex-1 min-h-[44px] px-4 py-2.5 rounded-[14px] text-xs sm:text-sm font-black text-white bg-blue-950 hover:bg-blue-900 disabled:bg-stone-300 disabled:text-stone-500 disabled:cursor-not-allowed shadow-xs transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap">
              <span id="ach-sync-apply-label">ترحيل النتائج</span>
            </button>
            <button type="button" id="ach-sync-cancel" class="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-[14px] text-xs sm:text-sm font-bold text-stone-700 bg-stone-100 hover:bg-stone-200 transition-colors cursor-pointer shrink-0">
              إلغاء
            </button>
          </div>
        </div>
      `;

      paintLivePreview();
      bindEvents();
    };

    const paintLivePreview = () => {
      const plan = computePlan();
      const previewHost = modal.querySelector('#ach-sync-preview-host');
      const applyBtn = modal.querySelector('#ach-sync-apply');
      const applyLabel = modal.querySelector('#ach-sync-apply-label');
      const overwriteWarnEl = modal.querySelector('#ach-sync-overwrite-warning');

      // Live overwrite warning when overwriteExisting is enabled
      if (overwriteWarnEl) {
        if (state.overwriteExisting) {
          overwriteWarnEl.classList.remove('hidden');
          if (plan.overwriteConflictCount > 0) {
            overwriteWarnEl.innerHTML = `
              <div class="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold flex items-start gap-2">
                <span class="shrink-0" aria-hidden="true">⚠</span>
                <span>سيتم تغيير <strong>${formatNum(plan.overwriteConflictCount)}</strong> حالة محددة مسبقاً لدى الطلاب.</span>
              </div>
            `;
          } else {
            overwriteWarnEl.innerHTML = `
              <div class="p-2.5 rounded-xl bg-stone-100 border border-stone-200 text-stone-600 text-[11px] font-semibold">
                لا توجد حالات محددة مسبقاً ستتغير وفق الإعدادات الحالية.
              </div>
            `;
          }
        } else {
          overwriteWarnEl.classList.add('hidden');
          overwriteWarnEl.innerHTML = '';
        }
      }

      // Update equivalent score text in percentage mode live
      modal.querySelectorAll('.ach-row-equiv-score').forEach(el => {
        const itemId = el.dataset.equivItemId;
        const examId = state.mapping[itemId];
        const maxPts = examId ? getExamMaxPoints(examId) : 0;
        const equiv = maxPts > 0 ? round2((maxPts * (Number(state.percentThreshold) || 0)) / 100) : 0;
        el.innerHTML = `يعادل <strong class="text-blue-950 font-black">${formatNum(equiv)}</strong> من أصل <strong>${formatNum(maxPts)}</strong> درجة`;
      });

      // Update live stats badge inside each mapped matn card (only place per-matn counts live)
      modal.querySelectorAll('.ach-row-live-badge').forEach(el => {
        const stat = plan.perItemStats.find(s => s.itemId === el.dataset.liveItemId);
        if (!stat) {
          el.textContent = '';
          return;
        }
        el.innerHTML = `
          <span class="text-emerald-700">${formatNum(stat.passedCount)} مجتاز</span>
          <span class="text-stone-300 mx-1">·</span>
          <span class="text-rose-700">${formatNum(stat.failedCount)} غير مجتاز</span>
          ${stat.notTakenCount > 0 && state.nonTakersPolicy === 'leave' ? `<span class="text-stone-300 mx-1">·</span><span class="text-stone-500">${formatNum(stat.notTakenCount)} لم يُرصد</span>` : ''}
        `;
      });

      // Update sticky footer CTA button label & state
      if (applyBtn) {
        applyBtn.disabled = plan.activeMappings.length === 0 || plan.studentsToUpdateCount === 0;
      }
      if (applyLabel) {
        if (plan.activeMappings.length === 0) {
          applyLabel.textContent = 'اختر اختباراً للترحيل';
        } else if (plan.studentsToUpdateCount === 0) {
          applyLabel.textContent = 'لا توجد تحديثات للترحيل';
        } else {
          applyLabel.innerHTML = `ترحيل لـ ${formatStudentsCount(plan.studentsToUpdateCount)}`;
        }
      }

      if (!previewHost) return;

      if (plan.activeMappings.length === 0) {
        previewHost.innerHTML = `
          <div class="p-3.5 rounded-2xl bg-stone-50 border border-dashed border-stone-300 text-center text-xs font-semibold text-stone-500">
            اختر اختباراً واحداً على الأقل لمعاينة نتائج الترحيل.
          </div>
        `;
        return;
      }

      const liveSummaryText = plan.studentsToUpdateCount === 0
        ? 'كل الحالات مطابقة بالفعل · لا توجد تحديثات'
        : `سيتحدّث ${formatStudentsCount(plan.studentsToUpdateCount)} · ${formatMatnsCount(plan.changedMatnsCount)}`;

      const filteredRows = state.previewFilterItemId === 'ALL'
        ? plan.previewRows
        : plan.previewRows.filter(r => r.itemId === state.previewFilterItemId);

      previewHost.innerHTML = `
        <div class="rounded-2xl bg-white border border-stone-200 overflow-hidden">
          <div class="px-3.5 py-3 flex items-center justify-between gap-2 flex-wrap">
            <div class="text-xs font-bold text-slate-800">${liveSummaryText}</div>
            <button type="button" id="ach-sync-toggle-preview-table" class="text-xs font-extrabold text-blue-900 hover:underline cursor-pointer whitespace-nowrap">
              ${state.showPreviewDetails
                ? `إخفاء الأسماء (${formatNum(plan.previewRows.length)} نتيجة)`
                : `معاينة الأسماء (${formatNum(plan.previewRows.length)} نتيجة)`}
            </button>
          </div>

          ${state.showPreviewDetails ? `
            <div class="px-3.5 pb-3.5 pt-2 border-t border-stone-100 space-y-2">
              ${plan.perItemStats.length > 1 ? `
                <div class="flex items-center gap-1.5 flex-wrap">
                  <button type="button" data-prev-item="ALL" class="ach-prev-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${state.previewFilterItemId === 'ALL' ? 'bg-blue-950 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'}">الكل (${formatNum(plan.previewRows.length)})</button>
                  ${plan.perItemStats.map(st => {
                    const cnt = plan.previewRows.filter(r => r.itemId === st.itemId).length;
                    return `<button type="button" data-prev-item="${Utils.escapeHtml(st.itemId)}" class="ach-prev-filter-btn px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${state.previewFilterItemId === st.itemId ? 'bg-blue-950 text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'}">${Utils.escapeHtml(st.itemTitle)} (${formatNum(cnt)})</button>`;
                  }).join('')}
                </div>
              ` : ''}

              <div class="max-h-60 overflow-y-auto rounded-xl border border-stone-200">
                <table class="w-full text-right text-xs">
                  <thead class="bg-stone-50 text-stone-600 sticky top-0 border-b border-stone-200">
                    <tr>
                      <th class="py-2 px-3 font-bold">الطالب</th>
                      <th class="py-2 px-2 font-bold">المتن</th>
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
                            ? `${formatNum(row.score)} / ${formatNum(row.maxScore)} <span class="text-[10px] text-stone-500">(${formatNum(row.pct)}%)</span>`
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

      // Quick % preset buttons (50/60/70/75/80)
      modal.querySelectorAll('.ach-pct-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.percentThreshold = Number(btn.dataset.pctPreset) || 60;
          state.isCustomPercent = false;
          renderModal();
        });
      });

      // «مخصص» button opens the custom % input
      modal.querySelector('#ach-pct-custom-btn')?.addEventListener('click', () => {
        state.isCustomPercent = true;
        renderModal();
        requestAnimationFrame(() => {
          const inp = modal.querySelector('#ach-sync-pct-input');
          if (inp) {
            inp.focus();
            inp.select();
          }
        });
      });

      // Custom percentage input (normalizes Arabic digits to Latin digits)
      const pctInput = modal.querySelector('#ach-sync-pct-input');
      pctInput?.addEventListener('input', () => {
        const cleaned = toLatinDigits(pctInput.value).replace(/[^0-9.]/g, '');
        if (pctInput.value !== cleaned) pctInput.value = cleaned;
        const val = Number(cleaned);
        state.percentThreshold = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
        paintLivePreview();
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

      // Per-exam score threshold inputs (normalizes Arabic digits to Latin)
      modal.querySelectorAll('.ach-sync-score-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const cleaned = toLatinDigits(inp.value).replace(/[^0-9.]/g, '');
          if (inp.value !== cleaned) inp.value = cleaned;
          const itemId = inp.dataset.scoreItemId;
          const val = Number(cleaned);
          state.scoreThresholds[itemId] = Number.isFinite(val) && val >= 0 ? val : 0;
          paintLivePreview();
        });
      });

      // Toggle remaining matns
      modal.querySelector('#ach-sync-toggle-all-items')?.addEventListener('click', () => {
        state.showAllItems = !state.showAllItems;
        renderModal();
      });

      // Non-takers radio (requires explicit confirmation for 'failed')
      modal.querySelectorAll('input[name="ach-non-takers"]').forEach(radio => {
        radio.addEventListener('change', () => {
          if (!radio.checked) return;
          if (radio.value === 'failed' && state.nonTakersPolicy !== 'failed') {
            // Revert visually until user confirms
            const leaveRadio = modal.querySelector('input[name="ach-non-takers"][value="leave"]');
            if (leaveRadio) leaveRadio.checked = true;
            const currentPlan = computePlan();
            showNonTakersConfirmDialog({
              nonTakersCount: currentPlan.totalNonTakersCount,
              onConfirm: () => {
                state.nonTakersPolicy = 'failed';
                renderModal();
              }
            });
            return;
          }
          state.nonTakersPolicy = radio.value;
          renderModal();
        });
      });

      // Overwrite existing checkbox (OFF by default, live warning when checked)
      const overwriteCb = modal.querySelector('#ach-sync-overwrite');
      overwriteCb?.addEventListener('change', () => {
        state.overwriteExisting = Boolean(overwriteCb.checked);
        paintLivePreview();
      });

      // Apply / Sync to Firestore + show Undo bar for 5 minutes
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
          showUndoBar({
            updatedStudents: result.updatedStudents,
            changedSnapshots: result.changedSnapshots || [],
            onUndone: async (undoRes) => {
              if (typeof onSynced === 'function') {
                await onSynced(undoRes);
              }
            }
          });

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

    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };

    renderModal();
  }
};
