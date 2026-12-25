/**
 * Attendance Service for Platform «مرحلة التأهيل»
 * Attendance takes place exclusively on Sundays and Tuesdays.
 * Synchronized with Cloud Firestore collection «attendance».
 */

import { Storage, DELETED_STUDENT_UIDS, isDeletedStudent } from './storage.js';
import { Utils } from './utils.js';
import { NotificationService } from './notificationService.js';
import { 
  db, 
  collection, 
  doc, 
  setDoc, 
  deleteDoc,
  getDocs, 
  query,
  where,
  onSnapshot,
  writeBatch,
  auth
} from './firebase.js';

async function ensureAuthReady() {
  if (auth && typeof auth.authStateReady === 'function') {
    try {
      await auth.authStateReady();
    } catch (_) {}
  }
}

let attendanceUnsubscribe = null;
let studentAttendanceUnsubscribe = null;
let allAttendanceLiveSynced = false;
let allAttendanceLastFetchedAt = 0;
let allAttendanceInFlight = null;
let studentAttendanceLiveId = null;
const studentAttendanceLastFetchedAt = {};
const studentAttendanceInFlight = {};
const ATTENDANCE_CACHE_TTL_MS = 90000;
let autoSyncInterval = null;
let isSyncing = false;
let syncState = {
  status: 'synced',
  lastSyncTime: new Date().toISOString(),
  count: 0,
  error: null
};

export const AttendanceService = {

  /**
   * Run cloud sync
   * @param {boolean} silent - If true, performs background sync silently without flickering UI
   */
  async syncNow(silent = true) {
    if (isSyncing) {
      return { success: true, count: syncState.count };
    }

    isSyncing = true;
    if (!silent) {
      syncState.status = 'syncing';
      window.dispatchEvent(new CustomEvent('attendance-sync-status', { detail: { ...syncState } }));
    }

    try {
      const records = await this.getAllAttendance();
      syncState = {
        status: 'synced',
        lastSyncTime: new Date().toISOString(),
        count: records.length,
        error: null
      };
      window.dispatchEvent(new CustomEvent('attendance-sync-status', { detail: { ...syncState } }));
      return { success: true, count: records.length };
    } catch (err) {
      syncState = {
        status: 'error',
        lastSyncTime: new Date().toISOString(),
        count: (Storage.getAttendance() || []).length,
        error: err.message || 'خطأ في الاتصال'
      };
      window.dispatchEvent(new CustomEvent('attendance-sync-status', { detail: { ...syncState } }));
      return { success: false, error: err.message || 'خطأ في الاتصال بالسحابة' };
    } finally {
      isSyncing = false;
    }
  },

  /**
   * Start auto periodic background sync (10 seconds default, completely silent)
   */
  startAutoSync(intervalMs = 10000) {
    if (autoSyncInterval) {
      clearInterval(autoSyncInterval);
      autoSyncInterval = null;
    }

    autoSyncInterval = setInterval(async () => {
      if (!isSyncing) {
        try {
          await this.syncNow(true);
        } catch (err) {
          console.warn('Auto silent sync notice:', err);
        }
      }
    }, intervalMs);
  },

  /**
   * Get all attendance records with direct Firestore synchronization.
   * Employs Fast-Timeout Race for slow internet: returns local cache in <= 1200ms
   * while continuing background synchronization.
   */
  async getAllAttendance({ forceRefresh = false } = {}) {
    const local = (Storage.getAttendance() || []).filter(r => !isDeletedStudent(r.studentId));

    if (!forceRefresh && (allAttendanceLiveSynced || (allAttendanceLastFetchedAt > 0 && Date.now() - allAttendanceLastFetchedAt < ATTENDANCE_CACHE_TTL_MS))) {
      return local;
    }
    if (!auth.currentUser) return local;
    if (!forceRefresh && allAttendanceInFlight) return allAttendanceInFlight;

    const fetchRemote = async () => {
      const snapshot = await getDocs(collection(db, 'attendance'));
      allAttendanceLastFetchedAt = Date.now();
      const remoteRecords = [];
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const id = docSnap.id;
        const studentId = data.studentId || (id ? id.split('_')[0] : '');
        if (isDeletedStudent(studentId) || DELETED_STUDENT_UIDS.includes(studentId)) {
          return; // Skip deleted students
        }
        remoteRecords.push({ id, ...data });
      });

      // Live Firestore is the source of truth. Synchronize local cache with remote records.
      Storage.saveAttendance(remoteRecords);
      window.dispatchEvent(new CustomEvent('attendance-updated', { 
        detail: { action: 'cloud-synced', count: remoteRecords.length } 
      }));
      return remoteRecords;
    };

    const timeoutMs = (local && local.length > 0) ? 300 : 1200;
    const timeout = new Promise((resolve) => setTimeout(() => resolve(local), timeoutMs));

    const run = Promise.race([fetchRemote(), timeout])
      .catch((err) => {
        console.warn('Firestore attendance fetch warning, using local cache:', err);
        return local;
      })
      .finally(() => {
        if (allAttendanceInFlight === run) allAttendanceInFlight = null;
      });
    allAttendanceInFlight = run;
    return run;
  },

  /**
   * Get attendance for a specific date (YYYY-MM-DD)
   */
  async getAttendanceForDate(dateStr) {
    const all = await this.getAllAttendance();
    return all.filter(item => item.date === dateStr);
  },

  /**
   * Remove/cancel attendance record for a student on a specific date (revert to unrecorded)
   * Instant 0ms local mutation with cloud persistence
   */
  async removeAttendance(studentId, dateStr) {
    await ensureAuthReady();
    const all = Storage.getAttendance() || [];
    const filtered = all.filter(item => !(item.studentId === studentId && item.date === dateStr));
    Storage.saveAttendance(filtered);

    // Trigger local update event immediately
    window.dispatchEvent(new CustomEvent('attendance-updated', { detail: { studentId, date: dateStr, status: 'unrecorded' } }));

    const recordId = `${studentId}_${dateStr}`;
    try {
      await deleteDoc(doc(db, 'attendance', recordId));
    } catch (err) {
      console.error('Firestore attendance delete error:', err);
      throw err;
    }

    return true;
  },

  /**
   * Batch remove/cancel attendance for multiple students on a specific date
   * Single atomic Firestore writeBatch + instant local storage synchronization
   */
  async batchRemoveAttendance(studentIds, dateStr) {
    if (!studentIds || studentIds.length === 0) return true;
    await ensureAuthReady();

    const idSet = new Set(studentIds);
    const all = Storage.getAttendance() || [];
    const filtered = all.filter(item => !(idSet.has(item.studentId) && item.date === dateStr));
    Storage.saveAttendance(filtered);

    // Trigger local update event immediately
    window.dispatchEvent(new CustomEvent('attendance-updated', { 
      detail: { date: dateStr, action: 'batch-cleared', count: studentIds.length } 
    }));

    try {
      const batch = writeBatch(db);
      studentIds.forEach(sid => {
        const recordId = `${sid}_${dateStr}`;
        batch.delete(doc(db, 'attendance', recordId));
      });
      await batch.commit();
    } catch (err) {
      console.error('Firestore batch delete error:', err);
      throw err;
    }

    return true;
  },

  /**
   * Batch record or update attendance for multiple students on a date
   * Single atomic Firestore writeBatch + instant local storage synchronization
   */
  async batchRecordAttendance(studentIds, dateStr, status, recordedBy = 'TnCoR9ZTSibHTvIt15VPeQHfGFy1') {
    if (!studentIds || studentIds.length === 0) return [];
    if (!Utils.isValidAttendanceDay(dateStr)) {
      throw new Error('التحضير متاح لأيام الأحد والثلاثاء، وجلسات «الخميسية».');
    }

    if (!['present', 'excused', 'absent'].includes(status)) {
      throw new Error('حالة التحضير غير صالحة.');
    }

    await ensureAuthReady();
    const effectiveRecordedBy = auth?.currentUser?.uid || recordedBy;

    const all = Storage.getAttendance() || [];
    const recordMap = new Map();
    all.forEach(item => {
      const key = item.id || `${item.studentId}_${item.date}`;
      recordMap.set(key, item);
    });

    const now = new Date().toISOString();
    const batch = writeBatch(db);
    const updatedRecords = [];
    const newlyAbsentIds = [];
    const newlyExcusedIds = [];

    studentIds.forEach(sid => {
      if (isDeletedStudent(sid)) return;
      const recordId = `${sid}_${dateStr}`;
      const prevStatus = recordMap.get(recordId)?.status;
      if (status === 'absent' && prevStatus !== 'absent') {
        newlyAbsentIds.push(sid);
      } else if (status === 'excused' && prevStatus !== 'excused') {
        newlyExcusedIds.push(sid);
      }
      const rec = {
        id: recordId,
        studentId: sid,
        date: dateStr,
        status,
        recordedBy: effectiveRecordedBy,
        updatedAt: now
      };
      recordMap.set(recordId, rec);
      updatedRecords.push(rec);
      batch.set(doc(db, 'attendance', recordId), rec);
    });

    // 1. Instant local storage save and UI update
    Storage.saveAttendance(Array.from(recordMap.values()));
    window.dispatchEvent(new CustomEvent('attendance-updated', { 
      detail: { date: dateStr, action: 'batch-recorded', count: updatedRecords.length, status } 
    }));

    try {
      await batch.commit();
      if (status === 'absent' && newlyAbsentIds.length > 0) {
        NotificationService.triggerAbsenceNotifications(newlyAbsentIds, dateStr).catch(() => {});
      } else if (status === 'excused' && newlyExcusedIds.length > 0) {
        NotificationService.triggerExcusedNotifications(newlyExcusedIds, dateStr).catch(() => {});
      }
    } catch (err) {
      console.error('Firestore batch record error:', err);
      throw err;
    }

    return updatedRecords;
  },

  /**
   * Record or update attendance for a student on a date
   * Instant 0ms local execution with background Firestore queuing
   */
  async recordAttendance(studentId, dateStr, status, recordedBy = 'TnCoR9ZTSibHTvIt15VPeQHfGFy1') {
    if (!Utils.isValidAttendanceDay(dateStr)) {
      throw new Error('التحضير متاح لأيام الأحد والثلاثاء، وجلسات «الخميسية».');
    }

    if (!['present', 'excused', 'absent'].includes(status)) {
      throw new Error('حالة التحضير غير صالحة.');
    }

    await ensureAuthReady();
    const effectiveRecordedBy = auth?.currentUser?.uid || recordedBy;

    const all = Storage.getAttendance() || [];
    const existingIndex = all.findIndex(item => item.studentId === studentId && item.date === dateStr);
    const wasAlreadyAbsent = existingIndex > -1 && all[existingIndex]?.status === 'absent';
    const wasAlreadyExcused = existingIndex > -1 && all[existingIndex]?.status === 'excused';
    const recordId = `${studentId}_${dateStr}`;

    const record = {
      id: recordId,
      studentId,
      date: dateStr,
      status,
      recordedBy: effectiveRecordedBy,
      updatedAt: new Date().toISOString()
    };

    if (existingIndex > -1) {
      all[existingIndex] = record;
    } else {
      all.push(record);
    }

    // 1. Instant local storage save and UI update (0ms delay)
    Storage.saveAttendance(all);
    window.dispatchEvent(new CustomEvent('attendance-updated', { detail: record }));

    // 2. Persist to Cloud Firestore
    try {
      await setDoc(doc(db, 'attendance', recordId), record);
      if (status === 'absent' && !wasAlreadyAbsent) {
        NotificationService.triggerAbsenceNotifications([studentId], dateStr).catch(() => {});
      } else if (status === 'excused' && !wasAlreadyExcused) {
        NotificationService.triggerExcusedNotifications([studentId], dateStr).catch(() => {});
      }
    } catch (err) {
      console.error('Firestore attendance write error:', err);
      throw err;
    }

    return record;
  },

  /**
   * Get attendance summary statistics and absence dates for a specific student
   */
  async getStudentSummary(studentId) {
    const all = await this.getAllAttendance();
    const studentRecords = all.filter(item => item.studentId === studentId);

    let presentCount = 0;
    let excusedCount = 0;
    let absentCount = 0;
    const absenceDates = [];
    const excusedDates = [];
    const presentDates = [];

    studentRecords.forEach(r => {
      if (r.status === 'present') {
        presentCount++;
        presentDates.push(r.date);
      } else if (r.status === 'excused') {
        excusedCount++;
        excusedDates.push(r.date);
      } else if (r.status === 'absent') {
        absentCount++;
        absenceDates.push(r.date);
      }
    });

    absenceDates.sort().reverse();
    excusedDates.sort().reverse();
    presentDates.sort().reverse();

    const totalRecorded = presentCount + excusedCount + absentCount;
    const attendanceRate = totalRecorded > 0 
      ? Math.round((presentCount / totalRecorded) * 100) 
      : 100;

    return {
      studentId,
      totalRecorded,
      presentCount,
      excusedCount,
      absentCount,
      absenceDates,
      excusedDates,
      presentDates,
      attendanceRate
    };
  },

  /**
   * Realtime listener for attendance updates across all clients
   */
  subscribeToAttendance(callback) {
    if (attendanceUnsubscribe) {
      attendanceUnsubscribe();
      attendanceUnsubscribe = null;
      allAttendanceLiveSynced = false;
    }

    let lastDataHash = '';

    try {
      attendanceUnsubscribe = onSnapshot(collection(db, 'attendance'), (snapshot) => {
        allAttendanceLiveSynced = true;
        allAttendanceLastFetchedAt = Date.now();
        const remoteRecords = [];
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          const studentId = data.studentId || (docSnap.id ? docSnap.id.split('_')[0] : '');
          if (isDeletedStudent(studentId) || DELETED_STUDENT_UIDS.includes(studentId)) return;
          remoteRecords.push({ id: docSnap.id, ...data });
        });
        
        const newHash = JSON.stringify(remoteRecords.map(r => `${r.id}:${r.status}`));
        if (newHash !== lastDataHash) {
          lastDataHash = newHash;
          Storage.saveAttendance(remoteRecords);
          if (callback) callback(remoteRecords);
        }
      }, (err) => {
        console.warn('Realtime attendance listener notice:', err);
      });
    } catch (err) {
      console.warn('Failed to attach attendance onSnapshot listener:', err);
    }

    const handleLocalUpdate = () => {
      const records = Storage.getAttendance() || [];
      const newHash = JSON.stringify(records.map(r => `${r.id}:${r.status}`));
      if (newHash !== lastDataHash) {
        lastDataHash = newHash;
        if (callback) callback(records);
      }
    };
    window.addEventListener('attendance-updated', handleLocalUpdate);

    return () => {
      allAttendanceLiveSynced = false;
      if (attendanceUnsubscribe) {
        attendanceUnsubscribe();
        attendanceUnsubscribe = null;
      }
      window.removeEventListener('attendance-updated', handleLocalUpdate);
    };
  },

  /**
   * Compute summary stats from a list of a single student's attendance records
   */
  _summarizeStudentRecords(studentId, studentRecords = []) {
    let presentCount = 0;
    let excusedCount = 0;
    let absentCount = 0;
    let monthlyPresentCount = 0;
    let monthlyExcusedCount = 0;
    let monthlyAbsentCount = 0;
    const absenceDates = [];
    const excusedDates = [];
    const presentDates = [];
    const presentRecords = [];
    const absentRecords = [];
    const excusedRecords = [];

    const now = new Date();
    const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    (studentRecords || []).forEach(r => {
      const entry = {
        date: String(r.date || ''),
        notes: typeof r.notes === 'string' ? r.notes.trim() : ''
      };
      const isCurrentMonth = entry.date.startsWith(currentMonthPrefix);
      if (r.status === 'present') {
        presentCount++;
        if (isCurrentMonth) monthlyPresentCount++;
        if (entry.date) presentDates.push(entry.date);
        presentRecords.push(entry);
      } else if (r.status === 'excused') {
        excusedCount++;
        if (isCurrentMonth) monthlyExcusedCount++;
        if (entry.date) excusedDates.push(entry.date);
        excusedRecords.push(entry);
      } else if (r.status === 'absent') {
        absentCount++;
        if (isCurrentMonth) monthlyAbsentCount++;
        if (entry.date) absenceDates.push(entry.date);
        absentRecords.push(entry);
      }
    });

    const sortNewestFirst = (a, b) => String(b.date || '').localeCompare(String(a.date || ''));
    absenceDates.sort().reverse();
    excusedDates.sort().reverse();
    presentDates.sort().reverse();
    presentRecords.sort(sortNewestFirst);
    absentRecords.sort(sortNewestFirst);
    excusedRecords.sort(sortNewestFirst);

    const totalRecorded = presentCount + excusedCount + absentCount;
    const monthlyTotalRecorded = monthlyPresentCount + monthlyExcusedCount + monthlyAbsentCount;
    const attendanceRate = totalRecorded > 0
      ? Math.round((presentCount / totalRecorded) * 100)
      : 100;

    return {
      studentId,
      totalRecorded,
      presentCount,
      excusedCount,
      absentCount,
      monthlyTotalRecorded,
      monthlyPresentCount,
      monthlyExcusedCount,
      monthlyAbsentCount,
      absenceDates,
      excusedDates,
      presentDates,
      presentRecords,
      absentRecords,
      excusedRecords,
      attendanceRate
    };
  },

  _studentCacheKey(studentId) {
    return `taheel_student_attendance_v1_${studentId}`;
  },

  getCachedStudentAttendanceSummary(studentId) {
    if (!studentId) return this._summarizeStudentRecords('', []);
    try {
      const raw = localStorage.getItem(this._studentCacheKey(studentId));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return this._summarizeStudentRecords(studentId, parsed);
        }
      }
    } catch (_) {}
    const localAll = (Storage.getAttendance() || []).filter(r => r.studentId === studentId);
    return this._summarizeStudentRecords(studentId, localAll);
  },

  /**
   * Student-scoped attendance summary query (uses where('studentId', '==', uid) so Firestore rules allow students to read their own records)
   */
  async getStudentAttendanceSummary(studentId, { forceRefresh = false } = {}) {
    await ensureAuthReady();
    const targetId = String(studentId || auth.currentUser?.uid || '').trim();
    if (!targetId) return this._summarizeStudentRecords('', []);

    const fallback = this.getCachedStudentAttendanceSummary(targetId);
    if (!forceRefresh && (studentAttendanceLiveId === targetId || (studentAttendanceLastFetchedAt[targetId] && Date.now() - studentAttendanceLastFetchedAt[targetId] < ATTENDANCE_CACHE_TTL_MS))) {
      return fallback;
    }
    if (!auth.currentUser) return fallback;
    if (!forceRefresh && studentAttendanceInFlight[targetId]) {
      return studentAttendanceInFlight[targetId];
    }

    const run = (async () => {
      try {
        const q = query(collection(db, 'attendance'), where('studentId', '==', targetId));
        const snapshot = await getDocs(q);
        studentAttendanceLastFetchedAt[targetId] = Date.now();
        const records = [];
        snapshot.forEach(docSnap => {
          records.push({ id: docSnap.id, ...docSnap.data() });
        });
        try {
          localStorage.setItem(this._studentCacheKey(targetId), JSON.stringify(records));
        } catch (_) {}
        return this._summarizeStudentRecords(targetId, records);
      } catch (err) {
        console.warn('Student attendance fetch notice, using cache:', err);
        return fallback;
      } finally {
        if (studentAttendanceInFlight[targetId] === run) delete studentAttendanceInFlight[targetId];
      }
    })();
    studentAttendanceInFlight[targetId] = run;
    return run;
  },

  /**
   * Realtime listener scoped strictly to a single student's attendance records
   */
  subscribeToStudentAttendance(studentId, callback) {
    if (studentAttendanceUnsubscribe) {
      try { studentAttendanceUnsubscribe(); } catch (_) {}
      studentAttendanceUnsubscribe = null;
      studentAttendanceLiveId = null;
    }
    const targetId = String(studentId || auth.currentUser?.uid || '').trim();
    if (!targetId || !auth.currentUser) return () => {};

    try {
      const q = query(collection(db, 'attendance'), where('studentId', '==', targetId));
      studentAttendanceUnsubscribe = onSnapshot(q, (snapshot) => {
        studentAttendanceLiveId = targetId;
        studentAttendanceLastFetchedAt[targetId] = Date.now();
        const records = [];
        snapshot.forEach(docSnap => {
          records.push({ id: docSnap.id, ...docSnap.data() });
        });
        try {
          localStorage.setItem(this._studentCacheKey(targetId), JSON.stringify(records));
        } catch (_) {}
        if (callback) {
          callback(this._summarizeStudentRecords(targetId, records));
        }
      }, (err) => {
        console.warn('Student realtime attendance listener notice:', err);
      });
    } catch (err) {
      console.warn('Failed to attach student attendance onSnapshot listener:', err);
    }

    return () => {
      studentAttendanceLiveId = null;
      if (studentAttendanceUnsubscribe) {
        try { studentAttendanceUnsubscribe(); } catch (_) {}
        studentAttendanceUnsubscribe = null;
      }
    };
  }
};
