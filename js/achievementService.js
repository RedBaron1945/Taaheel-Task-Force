/**
 * Student Achievement Record Service («سجل الإنجاز»)
 * Stores pass/fail status for each student's previous curriculum items in Firestore
 * collection: student_achievements/{studentId}
 * - Students can read only their own record
 * - General Supervisor can read & update any student's pass/fail statuses
 */

import {
  db,
  doc,
  getDoc,
  setDoc,
  getDocs,
  collection,
  writeBatch,
  onSnapshot,
  auth,
  OperationType,
  handleFirestoreError
} from './firebase.js';

export const PREVIOUS_ACHIEVEMENT_ITEMS = [
  { id: 'item_1', title: 'الأصول الثلاثة' },
  { id: 'item_2', title: 'الأربعون النووية' },
  { id: 'item_3', title: 'تحفة الأطفال' },
  { id: 'item_4', title: 'الروح و الريحان' },
  { id: 'item_5', title: 'نواقض الإسلام' },
  { id: 'item_6', title: 'القواعد الأربع' },
  { id: 'item_7', title: 'لامية إبن تيمية' }
];

const VALID_ITEM_IDS = new Set(PREVIOUS_ACHIEVEMENT_ITEMS.map(item => item.id));
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const WRITE_TIMEOUT_MS = 12000;
const BATCH_WRITE_TIMEOUT_MS = 25000;
const MAX_BATCH_OPS = 400;

let studentAchievementUnsub = null;
let studentAchievementLiveId = null;
const studentAchievementLastFetchedAt = {};
const studentAchievementInFlight = {};
const ACHIEVEMENT_CACHE_TTL_MS = 120000;

function withTimeout(promise, ms = WRITE_TIMEOUT_MS, msg = 'انتهت مهلة الاتصال بقاعدة البيانات.') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(msg)), ms))
  ]);
}

function sanitizeStatuses(raw = {}) {
  const clean = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [k, v] of Object.entries(raw)) {
    if (VALID_ITEM_IDS.has(k) && (v === 'passed' || v === 'failed')) {
      clean[k] = v;
    }
  }
  return clean;
}

function statusesEqual(a = {}, b = {}) {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export const AchievementService = {
  ITEMS: PREVIOUS_ACHIEVEMENT_ITEMS,

  _cacheKey(studentId) {
    return `taheel_student_achievement_v1_${studentId}`;
  },

  _cacheRecord(studentId, record) {
    if (!studentId) return;
    try {
      localStorage.setItem(this._cacheKey(studentId), JSON.stringify(record));
    } catch (_) {}
  },

  getCachedRecord(studentId) {
    if (!studentId) {
      return { studentId: '', statuses: {}, updatedAt: null };
    }
    try {
      const raw = localStorage.getItem(this._cacheKey(studentId));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            studentId,
            statuses: sanitizeStatuses(parsed.statuses),
            updatedAt: parsed.updatedAt || null
          };
        }
      }
    } catch (_) {}
    return { studentId, statuses: {}, updatedAt: null };
  },

  summarize(record) {
    const statuses = sanitizeStatuses(record?.statuses);
    let passedCount = 0;
    let failedCount = 0;
    let pendingCount = 0;

    PREVIOUS_ACHIEVEMENT_ITEMS.forEach(item => {
      const st = statuses[item.id];
      if (st === 'passed') passedCount++;
      else if (st === 'failed') failedCount++;
      else pendingCount++;
    });

    return {
      totalCount: PREVIOUS_ACHIEVEMENT_ITEMS.length,
      passedCount,
      failedCount,
      pendingCount,
      statuses
    };
  },

  async getStudentRecord(studentId, { forceRefresh = false } = {}) {
    const targetId = String(studentId || auth.currentUser?.uid || '').trim();
    if (!targetId) return { studentId: '', statuses: {}, updatedAt: null };

    const cached = this.getCachedRecord(targetId);
    if (!forceRefresh && (studentAchievementLiveId === targetId || (studentAchievementLastFetchedAt[targetId] && Date.now() - studentAchievementLastFetchedAt[targetId] < ACHIEVEMENT_CACHE_TTL_MS))) {
      return cached;
    }
    if (!auth.currentUser) return cached;
    if (!forceRefresh && studentAchievementInFlight[targetId]) {
      return studentAchievementInFlight[targetId];
    }

    const run = (async () => {
      try {
        const snap = await getDoc(doc(db, 'student_achievements', targetId));
        studentAchievementLastFetchedAt[targetId] = Date.now();
        if (snap.exists()) {
          const data = snap.data() || {};
          const normalized = {
            studentId: targetId,
            statuses: sanitizeStatuses(data.statuses),
            updatedAt: data.updatedAt || null,
            updatedBy: data.updatedBy || null
          };
          this._cacheRecord(targetId, normalized);
          return normalized;
        }
        const empty = { studentId: targetId, statuses: {}, updatedAt: null };
        this._cacheRecord(targetId, empty);
        return empty;
      } catch (err) {
        console.warn('getStudentRecord Firestore notice, using cache:', err);
        return cached;
      } finally {
        if (studentAchievementInFlight[targetId] === run) delete studentAchievementInFlight[targetId];
      }
    })();
    studentAchievementInFlight[targetId] = run;
    return run;
  },

  /**
   * Supervisor-only: fetch all student achievement documents in one list query
   * Returns Map<studentId, { studentId, statuses, updatedAt, updatedBy }>
   */
  async getAllStudentRecords() {
    const map = new Map();
    if (!auth.currentUser) return map;

    try {
      const snap = await withTimeout(
        getDocs(collection(db, 'student_achievements')),
        WRITE_TIMEOUT_MS,
        'انتهت مهلة تحميل سجلات إنجاز الطلاب.'
      );
      snap.forEach(docSnap => {
        const data = docSnap.data() || {};
        const sid = String(data.studentId || docSnap.id || '').trim();
        if (!sid) return;
        const normalized = {
          studentId: sid,
          statuses: sanitizeStatuses(data.statuses),
          updatedAt: data.updatedAt || null,
          updatedBy: data.updatedBy || null
        };
        map.set(sid, normalized);
        this._cacheRecord(sid, normalized);
      });
      return map;
    } catch (err) {
      if (err?.code === 'permission-denied') {
        handleFirestoreError(err, OperationType.LIST, 'student_achievements');
      }
      throw err;
    }
  },

  /**
   * Supervisor-only: set status ('passed' | 'failed' | null to clear) for one item
   */
  async setItemStatus(studentId, itemId, nextStatus, currentStatuses = {}) {
    const targetId = String(studentId || '').trim();
    if (!targetId || !VALID_ITEM_IDS.has(itemId)) {
      throw new Error('بيانات السجل غير صالحة.');
    }
    if (!auth.currentUser) {
      throw new Error('يجب تسجيل الدخول كمشرف عام لتعديل سجل الإنجاز.');
    }

    const updatedStatuses = sanitizeStatuses(currentStatuses);
    if (nextStatus === 'passed' || nextStatus === 'failed') {
      updatedStatuses[itemId] = nextStatus;
    } else {
      delete updatedStatuses[itemId];
    }

    const payload = {
      studentId: targetId,
      statuses: updatedStatuses,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser.uid
    };

    await withTimeout(
      setDoc(doc(db, 'student_achievements', targetId), payload),
      WRITE_TIMEOUT_MS,
      'تعذّر حفظ حالة الإنجاز بسبب بطء الاتصال.'
    );

    this._cacheRecord(targetId, payload);
    return payload;
  },

  /**
   * Supervisor-only: batch-merge item statuses across multiple students
   * Skips no-op writes to minimize Firestore write quota usage.
   *
   * @param {Array<{ studentId: string, itemUpdates: Record<string, 'passed'|'failed'>, existingStatuses?: Record<string, string> }>} entries
   * @param {Object} options
   * @param {boolean} options.overwriteExisting - whether to overwrite already-set statuses for the target items
   * @returns {Promise<{ updatedStudents: number, unchangedStudents: number, totalItemsApplied: number }>}
   */
  async batchSyncStatuses(entries = [], { overwriteExisting = false } = {}) {
    if (!auth.currentUser) {
      throw new Error('يجب تسجيل الدخول كمشرف عام لترحيل نتائج الإنجاز.');
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      return { updatedStudents: 0, unchangedStudents: 0, totalItemsApplied: 0, changedSnapshots: [] };
    }

    const nowIso = new Date().toISOString();
    const updaterUid = String(auth.currentUser.uid || '').slice(0, 128);
    const docsToWrite = [];
    const changedSnapshots = [];
    let unchangedStudents = 0;
    let totalItemsApplied = 0;

    for (const entry of entries) {
      const sid = String(entry?.studentId || '').trim();
      if (!sid || !VALID_DOC_ID_RE.test(sid)) continue;

      const prevStatuses = sanitizeStatuses(entry.existingStatuses || {});
      const nextStatuses = { ...prevStatuses };
      let itemsTouchedForStudent = 0;

      for (const [itemId, nextVal] of Object.entries(entry.itemUpdates || {})) {
        if (!VALID_ITEM_IDS.has(itemId)) continue;
        if (nextVal !== 'passed' && nextVal !== 'failed') continue;
        if (!overwriteExisting && (prevStatuses[itemId] === 'passed' || prevStatuses[itemId] === 'failed')) {
          continue;
        }
        nextStatuses[itemId] = nextVal;
        itemsTouchedForStudent++;
      }

      if (itemsTouchedForStudent === 0 || statusesEqual(prevStatuses, nextStatuses)) {
        unchangedStudents++;
        continue;
      }

      totalItemsApplied += itemsTouchedForStudent;
      changedSnapshots.push({
        studentId: sid,
        prevStatuses: { ...prevStatuses }
      });
      docsToWrite.push({
        studentId: sid,
        statuses: nextStatuses,
        updatedAt: nowIso,
        updatedBy: updaterUid
      });
    }

    // Commit in Firestore writeBatch chunks (<= 400 per batch)
    for (let i = 0; i < docsToWrite.length; i += MAX_BATCH_OPS) {
      const chunk = docsToWrite.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(db);
      for (const payload of chunk) {
        batch.set(doc(db, 'student_achievements', payload.studentId), payload);
      }
      try {
        await withTimeout(
          batch.commit(),
          BATCH_WRITE_TIMEOUT_MS,
          'تعذّر إتمام ترحيل النتائج بسبب بطء الاتصال، يرجى المحاولة مرة أخرى.'
        );
      } catch (err) {
        if (err?.code === 'permission-denied') {
          handleFirestoreError(err, OperationType.WRITE, 'student_achievements');
        }
        throw err;
      }
      for (const payload of chunk) {
        this._cacheRecord(payload.studentId, payload);
      }
    }

    return {
      updatedStudents: docsToWrite.length,
      unchangedStudents,
      totalItemsApplied,
      changedSnapshots
    };
  },

  /**
   * Supervisor-only: restore pre-migration status snapshots to undo a batch sync
   * @param {Array<{ studentId: string, prevStatuses: Record<string, string> }>} snapshots
   * @returns {Promise<{ restoredStudents: number }>}
   */
  async restoreStatusesSnapshot(snapshots = []) {
    if (!auth.currentUser) {
      throw new Error('يجب تسجيل الدخول كمشرف عام للتراجع عن الترحيل.');
    }
    if (!Array.isArray(snapshots) || snapshots.length === 0) {
      return { restoredStudents: 0 };
    }

    const nowIso = new Date().toISOString();
    const updaterUid = String(auth.currentUser.uid || '').slice(0, 128);
    const docsToWrite = [];

    for (const snap of snapshots) {
      const sid = String(snap?.studentId || '').trim();
      if (!sid || !VALID_DOC_ID_RE.test(sid)) continue;
      docsToWrite.push({
        studentId: sid,
        statuses: sanitizeStatuses(snap.prevStatuses || {}),
        updatedAt: nowIso,
        updatedBy: updaterUid
      });
    }

    for (let i = 0; i < docsToWrite.length; i += MAX_BATCH_OPS) {
      const chunk = docsToWrite.slice(i, i + MAX_BATCH_OPS);
      const batch = writeBatch(db);
      for (const payload of chunk) {
        batch.set(doc(db, 'student_achievements', payload.studentId), payload);
      }
      try {
        await withTimeout(
          batch.commit(),
          BATCH_WRITE_TIMEOUT_MS,
          'تعذّر التراجع عن الترحيل بسبب بطء الاتصال، يرجى المحاولة مرة أخرى.'
        );
      } catch (err) {
        if (err?.code === 'permission-denied') {
          handleFirestoreError(err, OperationType.WRITE, 'student_achievements');
        }
        throw err;
      }
      for (const payload of chunk) {
        this._cacheRecord(payload.studentId, payload);
      }
    }

    return { restoredStudents: docsToWrite.length };
  },

  subscribeToStudentRecord(studentId, callback) {
    if (studentAchievementUnsub) {
      try { studentAchievementUnsub(); } catch (_) {}
      studentAchievementUnsub = null;
      studentAchievementLiveId = null;
    }
    const targetId = String(studentId || auth.currentUser?.uid || '').trim();
    if (!targetId || !auth.currentUser) return () => {};

    try {
      studentAchievementUnsub = onSnapshot(
        doc(db, 'student_achievements', targetId),
        (snap) => {
          studentAchievementLiveId = targetId;
          studentAchievementLastFetchedAt[targetId] = Date.now();
          const data = snap.exists() ? (snap.data() || {}) : {};
          const normalized = {
            studentId: targetId,
            statuses: sanitizeStatuses(data.statuses),
            updatedAt: data.updatedAt || null,
            updatedBy: data.updatedBy || null
          };
          this._cacheRecord(targetId, normalized);
          if (callback) callback(normalized);
        },
        (err) => {
          console.warn('subscribeToStudentRecord notice:', err);
        }
      );
    } catch (err) {
      console.warn('Failed to attach student achievement listener:', err);
    }

    return () => {
      studentAchievementLiveId = null;
      if (studentAchievementUnsub) {
        try { studentAchievementUnsub(); } catch (_) {}
        studentAchievementUnsub = null;
      }
    };
  }
};
