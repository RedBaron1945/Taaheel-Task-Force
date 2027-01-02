/**
 * Technical Support & Client Error Logging Service
 * Captures runtime/auth/registration/progress errors into Firestore `tech_error_logs`
 * with session rate-limiting and deduplication, and logs Tech Support audit actions.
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
  limit
} from './firebase.js';
import { Storage } from './storage.js';

const VALID_CATEGORIES = new Set([
  'runtime',
  'auth',
  'registration',
  'progress',
  'network',
  'support_action'
]);

const MAX_CLIENT_ERROR_WRITES_PER_SESSION = 10;
const DEDUP_WINDOW_MS = 5 * 60 * 1000;

let errorWritesThisSession = 0;
const recentSignatures = new Map();
let globalCaptureInitialized = false;
let cachedLogs = null;
let logsFetchedAt = 0;

function generateSafeLogId(prefix = 'err') {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function getCurrentUserMeta() {
  const uid = auth.currentUser?.uid || '';
  if (!uid) return null;
  const localUsers = Storage.getUsers() || [];
  const found = localUsers.find(u => u && u.id === uid);
  return {
    uid,
    userName: String(found?.name || auth.currentUser?.displayName || auth.currentUser?.email || 'مستخدم').trim().slice(0, 120),
    userRole: String(found?.role || 'student').trim().slice(0, 40)
  };
}

function sanitizeText(val, maxLen) {
  if (val == null) return '';
  const str = typeof val === 'string' ? val : (() => {
    try { return JSON.stringify(val); } catch (_) { return String(val); }
  })();
  return str.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export const TechSupportService = {
  /**
   * Hook global browser error & unhandledrejection events once per page load.
   */
  initGlobalErrorCapture() {
    if (globalCaptureInitialized || typeof window === 'undefined') return;
    globalCaptureInitialized = true;

    window.addEventListener('error', (event) => {
      try {
        const msg = event?.message || event?.error?.message || '';
        if (!msg) return;
        // Ignore noisy benign browser resize/websocket HMR messages
        if (/ResizeObserver loop|WebSocket|Script error\.?$/i.test(msg)) return;
        const src = event?.filename ? `${event.filename}:${event.lineno || 0}` : '';
        this.logError({
          category: 'runtime',
          code: 'window_error',
          message: msg,
          context: src || event?.error?.stack || ''
        });
      } catch (_) {}
    });

    window.addEventListener('unhandledrejection', (event) => {
      try {
        const reason = event?.reason;
        const msg = reason?.message || (typeof reason === 'string' ? reason : '');
        if (!msg) return;
        if (/WebSocket|AbortError|cancelled/i.test(msg)) return;
        const code = reason?.code ? String(reason.code) : 'unhandled_rejection';
        const isNet = /network|offline|unavailable|fetch/i.test(`${code} ${msg}`);
        this.logError({
          category: isNet ? 'network' : 'runtime',
          code,
          message: msg,
          context: reason?.stack || ''
        });
      } catch (_) {}
    });
  },

  /**
   * Persist a technical error event to Firestore `tech_error_logs` (deduplicated & rate-limited).
   */
  async logError({ category = 'runtime', code = '', message = '', context = '' } = {}) {
    try {
      const userMeta = getCurrentUserMeta();
      if (!userMeta) return null; // Only authenticated sessions can write logs

      const safeCat = VALID_CATEGORIES.has(category) && category !== 'support_action'
        ? category
        : 'runtime';
      const safeMsg = sanitizeText(message, 1000);
      if (!safeMsg) return null;

      const safeCode = sanitizeText(code, 80);
      const signature = `${safeCat}|${safeCode}|${safeMsg.slice(0, 140)}`;
      const now = Date.now();
      const lastSeen = recentSignatures.get(signature) || 0;
      if (now - lastSeen < DEDUP_WINDOW_MS) {
        return null;
      }
      if (errorWritesThisSession >= MAX_CLIENT_ERROR_WRITES_PER_SESSION) {
        return null;
      }

      recentSignatures.set(signature, now);
      errorWritesThisSession += 1;

      const logId = generateSafeLogId('err');
      const payload = {
        id: logId,
        uid: userMeta.uid,
        userName: userMeta.userName,
        userRole: userMeta.userRole,
        category: safeCat,
        code: safeCode,
        message: safeMsg,
        context: sanitizeText(context, 1500),
        url: typeof window !== 'undefined' ? sanitizeText(window.location?.pathname + window.location?.hash, 300) : '',
        userAgent: typeof navigator !== 'undefined' ? sanitizeText(navigator.userAgent, 300) : '',
        createdAt: new Date(now).toISOString()
      };

      await setDoc(doc(db, 'tech_error_logs', logId), payload);
      if (Array.isArray(cachedLogs)) {
        cachedLogs = [payload, ...cachedLogs].slice(0, 200);
      }
      return payload;
    } catch (_) {
      // Never throw from error logger
      return null;
    }
  },

  /**
   * Record an administrative action performed by Technical Support for audit trail.
   */
  async logSupportAction({ action = '', targetStudentId = '', targetStudentName = '', details = '' } = {}) {
    try {
      const userMeta = getCurrentUserMeta();
      if (!userMeta) return null;

      const logId = generateSafeLogId('act');
      const summary = [action, targetStudentName ? `الطالب: ${targetStudentName}` : '', details]
        .filter(Boolean)
        .join(' — ');
      const payload = {
        id: logId,
        uid: userMeta.uid,
        userName: userMeta.userName || 'الدعم الفني',
        userRole: 'tech_support',
        category: 'support_action',
        code: sanitizeText(action, 80) || 'support_action',
        message: sanitizeText(summary || 'إجراء دعم فني', 1000),
        context: sanitizeText(
          targetStudentId ? `targetStudentId=${targetStudentId}${details ? ` | ${details}` : ''}` : details,
          1500
        ),
        url: typeof window !== 'undefined' ? sanitizeText(window.location?.pathname, 300) : '',
        userAgent: '',
        createdAt: new Date().toISOString()
      };

      await setDoc(doc(db, 'tech_error_logs', logId), payload);
      if (Array.isArray(cachedLogs)) {
        cachedLogs = [payload, ...cachedLogs].slice(0, 200);
      }
      return payload;
    } catch (err) {
      console.warn('Support action log notice:', err);
      return null;
    }
  },

  /**
   * Return locally cached error & support logs with 0 Firestore reads.
   */
  getCachedErrorLogs() {
    return Array.isArray(cachedLogs) ? [...cachedLogs] : [];
  },

  /**
   * Fetch technical error & support action logs (Tech Support only).
   * Uses a 5-minute TTL cache and bounded limit (default 60) to minimize Firestore reads.
   */
  async getErrorLogs({ forceRefresh = false, maxCount = 60 } = {}) {
    const now = Date.now();
    if (!forceRefresh && Array.isArray(cachedLogs) && (now - logsFetchedAt) < 300000) {
      return [...cachedLogs];
    }

    if (!auth.currentUser) {
      return cachedLogs ? [...cachedLogs] : [];
    }

    const q = query(
      collection(db, 'tech_error_logs'),
      orderBy('createdAt', 'desc'),
      limit(Math.min(150, Math.max(20, Number(maxCount) || 60)))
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

    const list = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    cachedLogs = list;
    logsFetchedAt = Date.now();
    return [...list];
  },

  /**
   * Delete a single log entry (Tech Support only).
   */
  async deleteErrorLog(logId) {
    if (!logId || !auth.currentUser) return;
    await deleteDoc(doc(db, 'tech_error_logs', logId));
    if (Array.isArray(cachedLogs)) {
      cachedLogs = cachedLogs.filter(item => item.id !== logId);
    }
  },

  /**
   * Delete all currently fetched log entries (Tech Support only).
   */
  async clearAllErrorLogs() {
    if (!auth.currentUser) return 0;
    const snap = await getDocs(query(collection(db, 'tech_error_logs'), limit(250)));
    await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
    cachedLogs = [];
    logsFetchedAt = Date.now();
    return snap.docs.length;
  }
};
