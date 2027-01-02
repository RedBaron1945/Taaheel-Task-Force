/**
 * Exam Portal Service for Platform «مرحلة التأهيل»
 * Handles:
 * - Exam CRUD (MCQ, True/False, Essay questions, timer, password protection, publish state)
 * - Student exam submission with instant auto-grading (MCQ & True/False)
 * - Supervisor manual grading, review, and per-question score overrides
 * - Student rankings computation (per-exam & overall)
 * - Draft & timer recovery in localStorage
 */

import {
  db,
  auth,
  doc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  collection,
  query,
  where,
  onSnapshot,
  writeBatch,
  OperationType,
  handleFirestoreError
} from './firebase.js';
import { isDeletedStudent } from './storage.js';
import { ActivityLogService, ACTIVITY_TYPES } from './activityLogService.js';

const EXAMS_CACHE_KEY = 'taheel_exams_cache_v1';
const SUBMISSIONS_CACHE_KEY = 'taheel_exam_submissions_cache_v1';
const DRAFT_PREFIX = 'taheel_exam_draft_v1_';
const EXAM_MEM_TTL_MS = 45000;
const _examsMemCache = {};
const _examsInFlight = {};
const _subsMemCache = {};
const _subsInFlight = {};

const roundScore = (num) => {
  const n = Number(num);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100) / 100;
};

const sanitizeQuestions = (rawQuestions = []) => {
  if (!Array.isArray(rawQuestions)) return [];
  return rawQuestions.slice(0, 100).map((q, idx) => {
    const type = ['mcq', 'true_false', 'essay'].includes(q?.type) ? q.type : 'mcq';
    const points = roundScore(q?.points ?? 1);
    const base = {
      id: String(q?.id || `q_${Date.now()}_${idx}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 80),
      type,
      text: String(q?.text || '').trim().slice(0, 2000),
      points: points > 0 ? points : 1
    };

    if (type === 'mcq') {
      const rawList = Array.isArray(q?.options)
        ? q.options.map(opt => String(opt || '').trim().slice(0, 400)).slice(0, 6)
        : [];
      const rawIdx = Number(q?.correctOptionIndex);
      const mappedPairs = rawList
        .map((text, i) => ({ text, wasCorrect: i === rawIdx }))
        .filter(item => item.text.length > 0);
      const options = mappedPairs.map(item => item.text);
      while (options.length < 2) {
        options.push(`الخيار ${options.length + 1}`);
      }
      const foundCorrectIdx = mappedPairs.findIndex(item => item.wasCorrect);
      const correctOptionIndex = foundCorrectIdx >= 0 ? foundCorrectIdx : 0;
      return { ...base, options, correctOptionIndex };
    }

    if (type === 'true_false') {
      return {
        ...base,
        correctBoolean: q?.correctBoolean === false ? false : true
      };
    }

    return {
      ...base,
      modelAnswer: String(q?.modelAnswer || '').trim().slice(0, 2000)
    };
  });
};

export const ExamService = {
  _readExamsCache() {
    try {
      const raw = localStorage.getItem(EXAMS_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  },

  _writeExamsCache(list) {
    try {
      localStorage.setItem(EXAMS_CACHE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    } catch (_) {}
  },

  _readSubmissionsCache() {
    try {
      const raw = localStorage.getItem(SUBMISSIONS_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  },

  _writeSubmissionsCache(list) {
    try {
      localStorage.setItem(SUBMISSIONS_CACHE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    } catch (_) {}
  },

  getEffectiveStudentId(student) {
    return auth.currentUser?.uid || student?.id || '';
  },

  /**
   * Draft persistence for in-progress student exams (preserves timer start & typed answers)
   */
  getDraft(examId, studentId) {
    if (!examId || !studentId) return null;
    try {
      const raw = localStorage.getItem(`${DRAFT_PREFIX}${examId}__${studentId}`);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  },

  saveDraft(examId, studentId, draft) {
    if (!examId || !studentId) return;
    try {
      localStorage.setItem(`${DRAFT_PREFIX}${examId}__${studentId}`, JSON.stringify(draft || {}));
    } catch (_) {}
  },

  clearDraft(examId, studentId) {
    if (!examId || !studentId) return;
    try {
      localStorage.removeItem(`${DRAFT_PREFIX}${examId}__${studentId}`);
    } catch (_) {}
  },

  /**
   * Fetch all exams (for supervisor/mahad_supervisor) or published exams (for student)
   */
  async getExams({ publishedOnly = false, forceRefresh = false } = {}) {
    if (!auth.currentUser) {
      const cached = this._readExamsCache();
      return publishedOnly ? cached.filter(e => e.isPublished) : cached;
    }

    const cacheKey = publishedOnly ? 'pub' : 'all';
    const mem = _examsMemCache[cacheKey];
    if (!forceRefresh && mem && Date.now() - mem.ts < EXAM_MEM_TTL_MS) {
      return mem.data;
    }
    if (!forceRefresh && _examsInFlight[cacheKey]) {
      return _examsInFlight[cacheKey];
    }

    const run = (async () => {
      try {
        const colRef = collection(db, 'exams');
        const qRef = publishedOnly ? query(colRef, where('isPublished', '==', true)) : colRef;
        const snap = await getDocs(qRef);
        const list = [];
        snap.forEach(d => {
          list.push({ id: d.id, ...d.data() });
        });
        list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        if (!publishedOnly) {
          this._writeExamsCache(list);
        }
        _examsMemCache[cacheKey] = { ts: Date.now(), data: list };
        return list;
      } catch (err) {
        console.warn('ExamService getExams fallback:', err);
        const cached = this._readExamsCache();
        return publishedOnly ? cached.filter(e => e.isPublished) : cached;
      } finally {
        if (_examsInFlight[cacheKey] === run) delete _examsInFlight[cacheKey];
      }
    })();
    _examsInFlight[cacheKey] = run;
    return run;
  },

  /**
   * Real-time listener on exams collection
   */
  subscribeToExams({ publishedOnly = false } = {}, onChange) {
    if (!auth.currentUser) return () => {};
    const colRef = collection(db, 'exams');
    const qRef = publishedOnly ? query(colRef, where('isPublished', '==', true)) : colRef;
    return onSnapshot(
      qRef,
      (snap) => {
        const list = [];
        snap.forEach(d => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        if (!publishedOnly) this._writeExamsCache(list);
        if (typeof onChange === 'function') onChange(list);
      },
      (err) => {
        console.warn('Exams snapshot notice:', err);
      }
    );
  },

  /**
   * Save (create or update) an exam with strict schema compliance
   */
  async saveExam(examInput) {
    const nowIso = new Date().toISOString();
    const isNew = !examInput?.id;
    const examId = isNew
      ? `exam_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
      : String(examInput.id).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);

    const questions = sanitizeQuestions(examInput?.questions || []);
    const totalPoints = roundScore(questions.reduce((sum, q) => sum + (Number(q.points) || 0), 0));
    const timerMinutesRaw = Number(examInput?.timerMinutes || 0);
    const timerMinutes = Number.isFinite(timerMinutesRaw)
      ? Math.max(0, Math.min(300, Math.round(timerMinutesRaw)))
      : 0;

    const passwordEnabled = Boolean(examInput?.passwordEnabled);
    const accessPassword = passwordEnabled
      ? String(examInput?.accessPassword || '').trim().slice(0, 80)
      : '';

    if (!String(examInput?.title || '').trim()) {
      throw new Error('يرجى إدخال عنوان الاختبار.');
    }
    if (passwordEnabled && !accessPassword) {
      throw new Error('يرجى إدخال كلمة سر للاختبار عند تفعيل خيار الإغلاق بكلمة سر.');
    }

    const payload = {
      id: examId,
      title: String(examInput.title).trim().slice(0, 200),
      description: String(examInput.description || '').trim().slice(0, 1500),
      isPublished: Boolean(examInput.isPublished),
      passwordEnabled,
      accessPassword,
      timerMinutes,
      showResultToStudent: false,
      questions,
      totalPoints,
      questionCount: questions.length,
      createdBy: String(examInput.createdBy || auth.currentUser?.uid || '').slice(0, 128),
      createdAt: String(examInput.createdAt || nowIso).slice(0, 64),
      updatedAt: nowIso
    };

    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'exams', examId), payload);
      } catch (err) {
        handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `exams/${examId}`);
      }
    }

    const cached = this._readExamsCache();
    const idx = cached.findIndex(e => e.id === examId);
    if (idx >= 0) cached[idx] = payload;
    else cached.unshift(payload);
    this._writeExamsCache(cached);
    delete _examsMemCache.all;
    delete _examsMemCache.pub;

    return payload;
  },

  /**
   * Update exam quick settings (publish toggle, password lock, etc.)
   */
  async updateExamQuick(exam, patch = {}) {
    if (!exam || !exam.id) throw new Error('الاختبار غير موجود.');
    return this.saveExam({
      ...exam,
      ...patch
    });
  },

  /**
   * Delete an exam and its submissions (Supervisor only)
   */
  async deleteExam(examId) {
    if (!examId) return;
    if (auth.currentUser) {
      try {
        // Delete linked submissions first
        const subSnap = await getDocs(query(collection(db, 'exam_submissions'), where('examId', '==', examId)));
        const subDocs = [];
        subSnap.forEach(d => subDocs.push(d.ref));
        for (let i = 0; i < subDocs.length; i += 400) {
          const batch = writeBatch(db);
          subDocs.slice(i, i + 400).forEach(ref => batch.delete(ref));
          await batch.commit();
        }
        await deleteDoc(doc(db, 'exams', examId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `exams/${examId}`);
      }
    }

    this._writeExamsCache(this._readExamsCache().filter(e => e.id !== examId));
    this._writeSubmissionsCache(this._readSubmissionsCache().filter(s => s.examId !== examId));
    delete _examsMemCache.all;
    delete _examsMemCache.pub;
    Object.keys(_subsMemCache).forEach(k => delete _subsMemCache[k]);
  },

  /**
   * Fetch submissions (all for supervisor/mahad_supervisor, or strictly studentId == uid for student)
   */
  async getSubmissions({ examId = null, studentId = null, forceRefresh = false } = {}) {
    if (!auth.currentUser) {
      const cached = this._readSubmissionsCache();
      return cached.filter(s => (!examId || s.examId === examId) && (!studentId || s.studentId === studentId));
    }

    const cacheKey = `${studentId || 'all'}__${examId || 'all'}`;
    const mem = _subsMemCache[cacheKey];
    if (!forceRefresh && mem && Date.now() - mem.ts < EXAM_MEM_TTL_MS) {
      return mem.data;
    }
    if (!forceRefresh && _subsInFlight[cacheKey]) {
      return _subsInFlight[cacheKey];
    }

    const run = (async () => {
      try {
        const colRef = collection(db, 'exam_submissions');
        let qRef = colRef;
        if (studentId) {
          qRef = query(colRef, where('studentId', '==', studentId));
        } else if (examId) {
          qRef = query(colRef, where('examId', '==', examId));
        }
        const snap = await getDocs(qRef);
        const list = [];
        snap.forEach(d => {
          const data = { id: d.id, ...d.data() };
          if (!isDeletedStudent(data.studentId) && (!examId || data.examId === examId)) {
            list.push(data);
          }
        });
        list.sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
        if (!studentId && !examId) {
          this._writeSubmissionsCache(list);
        }
        _subsMemCache[cacheKey] = { ts: Date.now(), data: list };
        return list;
      } catch (err) {
        if (studentId && auth.currentUser?.uid && studentId !== auth.currentUser.uid) {
          try {
            const retrySnap = await getDocs(query(collection(db, 'exam_submissions'), where('studentId', '==', auth.currentUser.uid)));
            const retryList = [];
            retrySnap.forEach(d => {
              const data = { id: d.id, ...d.data() };
              if (!isDeletedStudent(data.studentId) && (!examId || data.examId === examId)) {
                retryList.push(data);
              }
            });
            retryList.sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
            _subsMemCache[cacheKey] = { ts: Date.now(), data: retryList };
            return retryList;
          } catch (_) {}
        }
        console.warn('ExamService getSubmissions fallback:', err);
        const cached = this._readSubmissionsCache();
        const targetIds = new Set([studentId, auth.currentUser?.uid].filter(Boolean));
        return cached.filter(s => (!examId || s.examId === examId) && (!studentId || targetIds.has(s.studentId)));
      } finally {
        if (_subsInFlight[cacheKey] === run) delete _subsInFlight[cacheKey];
      }
    })();
    _subsInFlight[cacheKey] = run;
    return run;
  },

  /**
   * Real-time listener on exam submissions
   */
  subscribeToSubmissions({ studentId = null } = {}, onChange) {
    if (!auth.currentUser) return () => {};
    const colRef = collection(db, 'exam_submissions');
    const qRef = studentId ? query(colRef, where('studentId', '==', studentId)) : colRef;
    return onSnapshot(
      qRef,
      (snap) => {
        const list = [];
        snap.forEach(d => {
          const data = { id: d.id, ...d.data() };
          if (!isDeletedStudent(data.studentId)) list.push(data);
        });
        list.sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
        if (!studentId) this._writeSubmissionsCache(list);
        if (typeof onChange === 'function') onChange(list);
      },
      (err) => {
        console.warn('Exam submissions snapshot notice:', err);
      }
    );
  },

  /**
   * Compute automatic grading for MCQ & True/False and mark Essay questions for manual review
   */
  gradeExamAnswers(exam, rawAnswers = {}) {
    const questions = Array.isArray(exam?.questions) ? exam.questions : [];
    const answers = {};
    const itemGrades = {};

    let autoScore = 0;
    let manualScore = 0;
    let maxScore = 0;
    let hasEssay = false;

    questions.forEach(q => {
      const qPoints = roundScore(q.points || 0);
      maxScore += qPoints;
      const ans = rawAnswers[q.id];

      if (q.type === 'mcq') {
        const selected = typeof ans === 'number' && Number.isInteger(ans) ? ans : null;
        answers[q.id] = selected;
        const isCorrect = selected !== null && selected === Number(q.correctOptionIndex);
        const earned = isCorrect ? qPoints : 0;
        autoScore += earned;
        itemGrades[q.id] = {
          score: earned,
          maxPoints: qPoints,
          autoGraded: true,
          isCorrect,
          overridden: false,
          pendingManual: false,
          note: ''
        };
      } else if (q.type === 'true_false') {
        const selected = typeof ans === 'boolean' ? ans : null;
        answers[q.id] = selected;
        const expected = q.correctBoolean !== false;
        const isCorrect = selected !== null && selected === expected;
        const earned = isCorrect ? qPoints : 0;
        autoScore += earned;
        itemGrades[q.id] = {
          score: earned,
          maxPoints: qPoints,
          autoGraded: true,
          isCorrect,
          overridden: false,
          pendingManual: false,
          note: ''
        };
      } else {
        // Essay
        hasEssay = true;
        const textAns = String(ans || '').trim().slice(0, 4000);
        answers[q.id] = textAns;
        itemGrades[q.id] = {
          score: 0,
          maxPoints: qPoints,
          autoGraded: false,
          isCorrect: null,
          overridden: false,
          pendingManual: true,
          note: ''
        };
      }
    });

    autoScore = roundScore(autoScore);
    manualScore = roundScore(manualScore);
    maxScore = roundScore(maxScore);

    return {
      answers,
      itemGrades,
      autoScore,
      manualScore,
      totalScore: roundScore(autoScore + manualScore),
      maxScore,
      gradingStatus: hasEssay ? 'pending_review' : 'auto_graded'
    };
  },

  /**
   * Submit student exam attempt
   */
  async submitStudentExam({ exam, student, answers = {}, startedAt = null, timedOut = false }) {
    if (!exam || !exam.id) throw new Error('الاختبار غير متاح.');
    if (!student || !student.id) throw new Error('بيانات الطالب غير متوفرة.');

    // Cloud verification is mandatory: a submission only counts once the server has stored it.
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try { await auth.authStateReady(); } catch (_) {}
    }
    const uid = auth.currentUser?.uid;
    if (!uid) {
      throw new Error('انتهت جلسة الدخول أو لم يتم التحقق منها. سجّل الخروج ثم ادخل بكلمة المرور الصحيحة وأعد التسليم — إجاباتك محفوظة على جهازك.');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('لا يوجد اتصال بالإنترنت. اتصل بالشبكة ثم اضغط تسليم مرة أخرى — إجاباتك محفوظة على جهازك.');
    }
    const subId = `${exam.id}__${uid}`.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128);
    const nowIso = new Date().toISOString();
    const startMs = startedAt ? Date.parse(startedAt) : Date.now();
    const durationSeconds = Number.isFinite(startMs)
      ? Math.max(0, Math.min(86400, Math.round((Date.now() - startMs) / 1000)))
      : 0;

    const graded = this.gradeExamAnswers(exam, answers);

    const payload = {
      id: subId,
      examId: exam.id,
      examTitle: String(exam.title || '').slice(0, 200),
      studentId: uid,
      studentName: String(student.name || '').slice(0, 120),
      mahadId: String(student.mahadId || '').slice(0, 80),
      mahadName: String(student.mahadName || '').slice(0, 120),
      answers: graded.answers,
      itemGrades: graded.itemGrades,
      autoScore: graded.autoScore,
      manualScore: graded.manualScore,
      totalScore: graded.totalScore,
      maxScore: graded.maxScore,
      gradingStatus: graded.gradingStatus,
      generalNote: '',
      startedAt: String(startedAt || nowIso).slice(0, 64),
      submittedAt: nowIso,
      durationSeconds,
      timedOut: Boolean(timedOut),
      reviewedBy: '',
      reviewedAt: '',
      updatedAt: nowIso
    };

    const subRef = doc(db, 'exam_submissions', subId);
    let finalSubmission = payload;
    const SERVER_CONFIRM_TIMEOUT_MS = 30000;
    let timer = null;
    try {
      // setDoc resolves only after the server acknowledges the write.
      await Promise.race([
        setDoc(subRef, payload),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'confirm-timeout' })), SERVER_CONFIRM_TIMEOUT_MS);
        })
      ]);
    } catch (err) {
      // A retry after an earlier (queued) write reached the server is rejected as an update: accept the stored copy.
      let alreadyStored = null;
      try {
        const snap = await getDocFromServer(subRef);
        if (snap.exists() && snap.data().studentId === uid) alreadyStored = snap.data();
      } catch (_) {}
      if (!alreadyStored) {
        console.error('Exam submission not confirmed by server:', err);
        if (err?.code === 'confirm-timeout' || err?.code === 'unavailable') {
          throw new Error('لم يصل تأكيد الاستلام من الخادم بسبب ضعف الاتصال. أبقِ الصفحة مفتوحة واضغط تسليم مرة أخرى — إجاباتك محفوظة على جهازك.');
        }
        if (err?.code === 'permission-denied') {
          throw new Error('رفض الخادم التسليم (قد يكون الاختبار مغلقًا أو الجلسة غير صالحة). سجّل الدخول من جديد ثم أعد المحاولة — إجاباتك محفوظة على جهازك.');
        }
        throw new Error('تعذّر حفظ التسليم على الخادم. أعد المحاولة — إجاباتك محفوظة على جهازك.');
      }
      finalSubmission = { id: subId, ...alreadyStored };
    } finally {
      clearTimeout(timer);
    }

    this.clearDraft(exam.id, uid);
    const cached = this._readSubmissionsCache().filter(s => s.id !== subId);
    cached.unshift(finalSubmission);
    this._writeSubmissionsCache(cached);
    Object.keys(_subsMemCache).forEach(k => delete _subsMemCache[k]);

    const maxScoreVal = Number(finalSubmission.maxScore || 0);
    const totalScoreVal = Number(finalSubmission.totalScore || 0);
    const examDetails = finalSubmission.gradingStatus === 'pending_review'
      ? 'بانتظار تصحيح الأسئلة المقالية'
      : (maxScoreVal > 0 ? `النتيجة الأولية: ${totalScoreVal} / ${maxScoreVal}` : '');
    ActivityLogService.logActivity({
      studentId: uid,
      student,
      actorRole: 'student',
      type: ACTIVITY_TYPES.EXAM_SUBMITTED,
      title: `سلّم اختبار «${exam.title || 'اختبار'}»`,
      details: examDetails,
      assignmentId: exam.id || '',
      assignmentTitle: exam.title || ''
    }).catch(() => {});

    return finalSubmission;
  },

  /**
   * Supervisor: save manual grades, essay scores, and per-question score overrides
   */
  async saveSubmissionReview({ submission, exam, itemUpdates = {}, generalNote = '' }) {
    if (!submission || !submission.id) throw new Error('بيانات الإجابة غير موجودة.');
    const questions = Array.isArray(exam?.questions) ? exam.questions : [];
    const nowIso = new Date().toISOString();
    const nextItemGrades = {};

    let autoScore = 0;
    let manualScore = 0;
    let maxScore = 0;

    questions.forEach(q => {
      const qPoints = roundScore(q.points || 0);
      maxScore += qPoints;
      const existingGrade = submission.itemGrades?.[q.id] || {};
      const patch = itemUpdates[q.id] || {};
      const parsedScore = patch.score !== undefined ? roundScore(patch.score) : roundScore(existingGrade.score || 0);
      const note = patch.note !== undefined ? String(patch.note || '').trim().slice(0, 400) : String(existingGrade.note || '');

      const isObjQuestion = q.type === 'mcq' || q.type === 'true_false';
      const origAutoScore = roundScore(existingGrade.score || 0);
      const overridden = isObjQuestion
        ? (Boolean(existingGrade.overridden) || parsedScore !== origAutoScore)
        : false;

      if (isObjQuestion && !overridden) {
        autoScore += parsedScore;
      } else {
        manualScore += parsedScore;
      }

      nextItemGrades[q.id] = {
        score: parsedScore,
        maxPoints: qPoints,
        autoGraded: isObjQuestion,
        isCorrect: isObjQuestion ? (parsedScore >= qPoints && qPoints > 0) : null,
        overridden,
        pendingManual: false,
        note
      };
    });

    autoScore = roundScore(autoScore);
    manualScore = roundScore(manualScore);
    maxScore = roundScore(maxScore || submission.maxScore || 0);
    const totalScore = roundScore(autoScore + manualScore);

    const updatePayload = {
      itemGrades: nextItemGrades,
      autoScore,
      manualScore,
      totalScore,
      maxScore,
      gradingStatus: 'graded',
      generalNote: String(generalNote || '').trim().slice(0, 1000),
      reviewedBy: String(auth.currentUser?.uid || '').slice(0, 128),
      reviewedAt: nowIso,
      updatedAt: nowIso
    };

    if (auth.currentUser) {
      try {
        await updateDoc(doc(db, 'exam_submissions', submission.id), updatePayload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `exam_submissions/${submission.id}`);
      }
    }

    const updatedRecord = { ...submission, ...updatePayload };
    const cached = this._readSubmissionsCache().map(s => (s.id === submission.id ? updatedRecord : s));
    this._writeSubmissionsCache(cached);
    Object.keys(_subsMemCache).forEach(k => delete _subsMemCache[k]);

    return updatedRecord;
  },

  /**
   * Delete a student submission so they can retake the exam (Supervisor only)
   */
  async deleteSubmission(submissionId) {
    if (!submissionId) return;
    if (auth.currentUser) {
      try {
        await deleteDoc(doc(db, 'exam_submissions', submissionId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `exam_submissions/${submissionId}`);
      }
    }
    this._writeSubmissionsCache(this._readSubmissionsCache().filter(s => s.id !== submissionId));
    Object.keys(_subsMemCache).forEach(k => delete _subsMemCache[k]);
  },

  /**
   * Build sorted student rankings for one exam (examId) or across all exams ('ALL')
   */
  buildRankings({ examId = 'ALL', exams = [], submissions = [], students = [] }) {
    const validStudents = (students || []).filter(s => s && s.role === 'student' && !isDeletedStudent(s));
    const studentMap = new Map(validStudents.map(s => [s.id, s]));

    if (examId && examId !== 'ALL') {
      const targetExam = exams.find(e => e.id === examId);
      const maxPts = roundScore(targetExam?.totalPoints || 0);
      const examSubs = submissions.filter(s => s.examId === examId);
      const subByStudent = new Map(examSubs.map(s => [s.studentId, s]));

      const submittedRows = examSubs.map(sub => {
        const stu = studentMap.get(sub.studentId) || {};
        const max = roundScore(sub.maxScore || maxPts);
        const total = roundScore(sub.totalScore || 0);
        const pct = max > 0 ? Math.round((total / max) * 1000) / 10 : 0;
        return {
          studentId: sub.studentId,
          studentName: stu.name || sub.studentName || 'طالب',
          mahadId: stu.mahadId || sub.mahadId || '',
          mahadName: stu.mahadName || sub.mahadName || '—',
          submitted: true,
          submission: sub,
          autoScore: roundScore(sub.autoScore || 0),
          manualScore: roundScore(sub.manualScore || 0),
          totalScore: total,
          maxScore: max,
          percentage: pct,
          gradingStatus: sub.gradingStatus || 'auto_graded',
          durationSeconds: Number(sub.durationSeconds || 0),
          submittedAt: sub.submittedAt || ''
        };
      });

      submittedRows.sort((a, b) => {
        if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
        if (b.percentage !== a.percentage) return b.percentage - a.percentage;
        if (a.durationSeconds !== b.durationSeconds) return a.durationSeconds - b.durationSeconds;
        return String(a.submittedAt).localeCompare(String(b.submittedAt));
      });

      submittedRows.forEach((row, idx) => {
        row.rank = idx + 1;
      });

      const notSubmittedRows = validStudents
        .filter(s => !subByStudent.has(s.id))
        .map(s => ({
          studentId: s.id,
          studentName: s.name || 'طالب',
          mahadId: s.mahadId || '',
          mahadName: s.mahadName || '—',
          submitted: false,
          submission: null,
          autoScore: 0,
          manualScore: 0,
          totalScore: 0,
          maxScore: maxPts,
          percentage: 0,
          gradingStatus: 'not_submitted',
          durationSeconds: 0,
          submittedAt: '',
          rank: null
        }))
        .sort((a, b) => String(a.studentName).localeCompare(String(b.studentName), 'ar'));

      return { submittedRows, notSubmittedRows };
    }


    // Aggregate across ALL exams
    // Max = published exams + any exam that already has submissions (same set the rankings screen lists)
    const examIdsWithSubs = new Set(submissions.map(s => s.examId));
    const publishedTotalMax = roundScore(
      exams.filter(e => e.isPublished || examIdsWithSubs.has(e.id)).reduce((sum, e) => sum + (Number(e.totalPoints) || 0), 0)
    );
    const byStudent = new Map();

    validStudents.forEach(s => {
      byStudent.set(s.id, {
        studentId: s.id,
        studentName: s.name || 'طالب',
        mahadId: s.mahadId || '',
        mahadName: s.mahadName || '—',
        examsTaken: 0,
        totalScore: 0,
        takenMaxScore: 0,
        pendingReviewCount: 0,
        totalDurationSeconds: 0,
        submissions: []
      });
    });

    const examIds = new Set(exams.map(e => e.id));
    submissions.filter(sub => examIds.has(sub.examId)).forEach(sub => {
      if (!byStudent.has(sub.studentId)) {
        byStudent.set(sub.studentId, {
          studentId: sub.studentId,
          studentName: sub.studentName || 'طالب',
          mahadId: sub.mahadId || '',
          mahadName: sub.mahadName || '—',
          examsTaken: 0,
          totalScore: 0,
          takenMaxScore: 0,
          pendingReviewCount: 0,
          totalDurationSeconds: 0,
          submissions: []
        });
      }
      const entry = byStudent.get(sub.studentId);
      entry.examsTaken++;
      entry.totalScore = roundScore(entry.totalScore + (Number(sub.totalScore) || 0));
      entry.takenMaxScore = roundScore(entry.takenMaxScore + (Number(sub.maxScore) || 0));
      if (sub.gradingStatus === 'pending_review') entry.pendingReviewCount++;
      entry.totalDurationSeconds += Number(sub.durationSeconds || 0);
      entry.submissions.push(sub);
    });

    const allRows = Array.from(byStudent.values());
    const submittedRows = allRows
      .filter(r => r.examsTaken > 0)
      .map(r => {
        const denom = publishedTotalMax > 0 ? Math.max(publishedTotalMax, r.takenMaxScore) : r.takenMaxScore;
        return {
          ...r,
          submitted: true,
          maxScore: denom,
          percentage: denom > 0 ? Math.round((r.totalScore / denom) * 1000) / 10 : 0,
          gradingStatus: r.pendingReviewCount > 0 ? 'pending_review' : 'graded'
        };
      })
      .sort((a, b) => {
        if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
        if (b.examsTaken !== a.examsTaken) return b.examsTaken - a.examsTaken;
        return a.totalDurationSeconds - b.totalDurationSeconds;
      });

    submittedRows.forEach((row, idx) => {
      row.rank = idx + 1;
    });

    const notSubmittedRows = allRows
      .filter(r => r.examsTaken === 0)
      .map(r => ({
        ...r,
        submitted: false,
        maxScore: publishedTotalMax,
        percentage: 0,
        gradingStatus: 'not_submitted',
        rank: null
      }))
      .sort((a, b) => String(a.studentName).localeCompare(String(b.studentName), 'ar'));

    return { submittedRows, notSubmittedRows };
  }
};
