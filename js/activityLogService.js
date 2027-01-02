/**
 * Activity Log Service («سجل النشاط»)
 * Records and queries immutable student activity events in Firestore `activity_logs`
 * using official server timestamps (`serverTimestamp()`), bounded queries, 5-minute TTL
 * caching, and cursor-based pagination (`startAfter`) for minimal read consumption.
 */

import {
  auth,
  db,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  getDocsFromServer,
  collection,
  query,
  orderBy,
  limit,
  startAfter,
  serverTimestamp
} from './firebase.js';
import { Storage } from './storage.js';
import { Utils } from './utils.js';

export const ACTIVITY_TYPES = {
  REGISTRATION_CONFIRMED: 'registration_confirmed',
  REGISTRATION_UPDATED: 'registration_updated',
  TASK_COMPLETED: 'task_completed',
  TASK_UNCOMPLETED: 'task_uncompleted',
  ASSIGNMENT_COMPLETED: 'assignment_completed',
  ALL_ASSIGNMENTS_COMPLETED: 'all_assignments_completed',
  EXAM_SUBMITTED: 'exam_submitted'
};

export const ACTIVITY_META = {
  all_assignments_completed: {
    label: 'إكمال كافة التكاليف',
    badgeCls: 'bg-amber-50 text-amber-900 border-amber-300',
    iconBgCls: 'bg-amber-100 text-amber-800 border-amber-200',
    cardAccentCls: 'border-amber-200/90 bg-amber-50/25'
  },
  assignment_completed: {
    label: 'إنجاز تكليف',
    badgeCls: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    iconBgCls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    cardAccentCls: 'border-stone-200/90 bg-white'
  },
  task_completed: {
    label: 'إنجاز مهمة',
    badgeCls: 'bg-sky-50 text-sky-900 border-sky-200',
    iconBgCls: 'bg-sky-100 text-sky-800 border-sky-200',
    cardAccentCls: 'border-stone-200/90 bg-white'
  },
  task_uncompleted: {
    label: 'تراجع عن إنجاز',
    badgeCls: 'bg-stone-100 text-stone-700 border-stone-200',
    iconBgCls: 'bg-stone-100 text-stone-600 border-stone-200',
    cardAccentCls: 'border-stone-200/90 bg-white'
  },
  registration_confirmed: {
    label: 'تسجيل التكاليف',
    badgeCls: 'bg-blue-50 text-blue-950 border-blue-200',
    iconBgCls: 'bg-blue-100 text-blue-900 border-blue-200',
    cardAccentCls: 'border-stone-200/90 bg-white'
  },
  registration_updated: {
    label: 'تحديث التكاليف',
    badgeCls: 'bg-indigo-50 text-indigo-900 border-indigo-200',
    iconBgCls: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    cardAccentCls: 'border-stone-200/90 bg-white'
  },
  exam_submitted: {
    label: 'تسليم اختبار',
    badgeCls: 'bg-violet-50 text-violet-900 border-violet-200',
    iconBgCls: 'bg-violet-100 text-violet-800 border-violet-200',
    cardAccentCls: 'border-stone-200/90 bg-white'
  }
};

const VALID_TYPES = new Set(Object.values(ACTIVITY_TYPES));
const VALID_ACTOR_ROLES = new Set(['student', 'tech_support', 'supervisor']);
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEDUP_WINDOW_MS = 10 * 1000; // 10 seconds against rapid duplicate clicks

let cachedActivities = null;
let activitiesFetchedAt = 0;
let lastCursorDoc = null;
let hasMoreActivities = false;
let inFlightFetch = null;
const recentWriteSignatures = new Map();

function sanitizeStr(val, maxLen) {
  if (val == null) return '';
  return String(val).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function generateSafeId() {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `act_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function resolveStudentProfile(studentId, providedStudent = null) {
  if (providedStudent && typeof providedStudent === 'object' && providedStudent.name) {
    return {
      studentId: String(providedStudent.id || studentId || ''),
      studentName: sanitizeStr(providedStudent.name, 120),
      mahadId: sanitizeStr(providedStudent.mahadId || '', 80),
      mahadName: sanitizeStr(providedStudent.mahadName || '', 120)
    };
  }
  const users = Storage.getUsers() || [];
  const found = users.find(u => u && u.id === studentId);
  const current = window.App?.currentUser;
  const fallback = (current && current.id === studentId) ? current : null;
  const src = found || fallback || providedStudent || {};
  return {
    studentId: String(studentId || src.id || ''),
    studentName: sanitizeStr(src.name || auth.currentUser?.displayName || 'طالب', 120) || 'طالب',
    mahadId: sanitizeStr(src.mahadId || '', 80),
    mahadName: sanitizeStr(src.mahadName || '', 120)
  };
}

function resolveActorRole(explicitRole = null) {
  if (explicitRole && VALID_ACTOR_ROLES.has(explicitRole)) return explicitRole;
  const role = String(window.App?.currentUser?.role || '').trim().toLowerCase();
  if (role === 'tech_support') return 'tech_support';
  if (role === 'supervisor' || role === 'admin') return 'supervisor';
  return 'student';
}

function normalizeDoc(docSnap) {
  const data = docSnap.data() || {};
  const createdAtIso = Utils.normalizeTimestampToIso(data.createdAt) || null;
  return {
    id: docSnap.id,
    studentId: data.studentId || '',
    studentName: data.studentName || 'طالب',
    mahadId: data.mahadId || '',
    mahadName: data.mahadName || '',
    actorUid: data.actorUid || '',
    actorRole: data.actorRole || 'student',
    type: data.type || 'task_completed',
    title: data.title || '',
    details: data.details || '',
    assignmentId: data.assignmentId || '',
    assignmentTitle: data.assignmentTitle || '',
    assignmentType: data.assignmentType || '',
    createdAt: createdAtIso
  };
}

export const ActivityLogService = {
  /**
   * Record an immutable student activity event using official Firestore serverTimestamp().
   * Non-blocking: never throws to interrupt student flows.
   */
  async logActivity({
    studentId,
    student = null,
    type,
    title,
    details = '',
    assignmentId = '',
    assignmentTitle = '',
    assignmentType = '',
    actorRole = null
  } = {}) {
    try {
      const fbUser = auth.currentUser;
      if (!fbUser || !fbUser.uid) return null;
      if (!VALID_TYPES.has(type)) return null;

      const resolvedRole = resolveActorRole(actorRole);
      const effectiveStudentId = resolvedRole === 'student'
        ? fbUser.uid
        : String(studentId || '').trim();
      if (!effectiveStudentId || !/^[a-zA-Z0-9_\-]+$/.test(effectiveStudentId)) return null;

      const safeTitle = sanitizeStr(title, 220);
      if (!safeTitle) return null;

      const safeAsgId = sanitizeStr(assignmentId, 128);
      const sig = `${effectiveStudentId}|${type}|${safeAsgId}|${safeTitle}`;
      const now = Date.now();
      const prevAt = recentWriteSignatures.get(sig) || 0;
      if (now - prevAt < DEDUP_WINDOW_MS) {
        return null;
      }
      recentWriteSignatures.set(sig, now);
      if (recentWriteSignatures.size > 100) {
        for (const [k, t] of recentWriteSignatures.entries()) {
          if (now - t > DEDUP_WINDOW_MS * 2) recentWriteSignatures.delete(k);
        }
      }

      const profile = resolveStudentProfile(effectiveStudentId, student);
      const logId = generateSafeId();

      const payload = {
        id: logId,
        studentId: effectiveStudentId,
        studentName: profile.studentName || 'طالب',
        mahadId: profile.mahadId,
        mahadName: profile.mahadName,
        actorUid: fbUser.uid,
        actorRole: resolvedRole,
        type,
        title: safeTitle,
        details: sanitizeStr(details, 600),
        assignmentId: safeAsgId,
        assignmentTitle: sanitizeStr(assignmentTitle, 200),
        assignmentType: sanitizeStr(assignmentType, 40),
        createdAt: serverTimestamp()
      };

      await setDoc(doc(db, 'activity_logs', logId), payload);

      // Update local in-memory cache immediately with approximate timestamp if already loaded
      if (Array.isArray(cachedActivities)) {
        const localItem = {
          ...payload,
          createdAt: new Date().toISOString()
        };
        cachedActivities = [localItem, ...cachedActivities].slice(0, 250);
      }

      return payload;
    } catch (err) {
      console.warn('ActivityLogService.logActivity notice:', err?.code || err?.message || err);
      return null;
    }
  },

  /**
   * Return currently cached activity list with 0 Firestore reads.
   */
  getCachedActivities() {
    return Array.isArray(cachedActivities) ? [...cachedActivities] : null;
  },

  hasMore() {
    return hasMoreActivities;
  },

  /**
   * Fetch recent student activities (bounded query, 5-minute TTL cache, lazy-loaded on demand).
   */
  async getRecentActivities({ forceRefresh = false, maxCount = 60 } = {}) {
    const now = Date.now();
    if (!forceRefresh && Array.isArray(cachedActivities) && (now - activitiesFetchedAt) < CACHE_TTL_MS) {
      return [...cachedActivities];
    }
    if (!auth.currentUser) {
      return Array.isArray(cachedActivities) ? [...cachedActivities] : [];
    }
    if (!forceRefresh && inFlightFetch) {
      return inFlightFetch;
    }

    const pageSize = Math.min(120, Math.max(20, Number(maxCount) || 60));
    const run = (async () => {
      try {
        const q = query(
          collection(db, 'activity_logs'),
          orderBy('createdAt', 'desc'),
          limit(pageSize)
        );
        let snap;
        if (forceRefresh) {
          try {
            snap = await getDocsFromServer(q);
          } catch (_) {
            snap = await getDocs(q);
          }
        } else {
          snap = await getDocs(q);
        }

        const list = snap.docs.map(normalizeDoc);
        cachedActivities = list;
        activitiesFetchedAt = Date.now();
        lastCursorDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        hasMoreActivities = snap.docs.length >= pageSize;
        return [...list];
      } finally {
        if (inFlightFetch === run) inFlightFetch = null;
      }
    })();

    inFlightFetch = run;
    return run;
  },

  /**
   * Cursor-based pagination to load older activity items without re-reading already loaded entries.
   */
  async loadMoreActivities({ pageSize = 40 } = {}) {
    if (!auth.currentUser || !lastCursorDoc || !hasMoreActivities) {
      return Array.isArray(cachedActivities) ? [...cachedActivities] : [];
    }
    const bounded = Math.min(100, Math.max(15, Number(pageSize) || 40));
    const q = query(
      collection(db, 'activity_logs'),
      orderBy('createdAt', 'desc'),
      startAfter(lastCursorDoc),
      limit(bounded)
    );
    const snap = await getDocs(q);
    const more = snap.docs.map(normalizeDoc);
    const existing = Array.isArray(cachedActivities) ? cachedActivities : [];
    const seen = new Set(existing.map(x => x.id));
    const merged = [...existing, ...more.filter(x => !seen.has(x.id))];

    cachedActivities = merged;
    lastCursorDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : lastCursorDoc;
    hasMoreActivities = snap.docs.length >= bounded;
    return [...merged];
  },

  /**
   * Delete a single activity entry (Tech Support only).
   */
  async deleteActivityLog(logId) {
    if (!logId || !auth.currentUser) return;
    await deleteDoc(doc(db, 'activity_logs', logId));
    if (Array.isArray(cachedActivities)) {
      cachedActivities = cachedActivities.filter(x => x.id !== logId);
    }
  },

  /**
   * Clear recent activity entries in batches (Tech Support only).
   */
  async clearAllActivityLogs() {
    if (!auth.currentUser) return 0;
    const snap = await getDocs(query(collection(db, 'activity_logs'), limit(200)));
    await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
    cachedActivities = [];
    activitiesFetchedAt = Date.now();
    lastCursorDoc = null;
    hasMoreActivities = false;
    return snap.docs.length;
  }
};
