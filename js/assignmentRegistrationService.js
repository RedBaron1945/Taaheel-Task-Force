/**
 * Assignment Registration & Config Service for Platform «مرحلة التأهيل»
 * Manages:
 * - settings/assignments_config (requiredMemorizationHours)
 * - assignment_registrations/{studentId} (student-owned confirmed registration with immutable snapshots)
 * - Local draft persistence in localStorage (survives offline/failed save attempts)
 * - Evaluation of registration status: 'registered' | 'not_registered' | 'missing_new_mandatory' | 'reopened'
 * - Confirmed Firestore writes with strict validation and timeout protection
 */

import {
  db,
  auth,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  deleteDoc,
  onSnapshot
} from './firebase.js';
import { AssignmentService } from './assignmentService.js';
import { UserService } from './userService.js';
import { ProgressService } from './progressService.js';
import { TechSupportService } from './techSupportService.js';
import { ActivityLogService, ACTIVITY_TYPES } from './activityLogService.js';

const CONFIG_CACHE_KEY = 'taheel_assignments_config_v2';
const REGS_ALL_CACHE_KEY = 'taheel_assignment_regs_all_v2';
const REG_SINGLE_PREFIX = 'taheel_assignment_reg_doc_v2_';
const DRAFT_PREFIX = 'taheel_assignment_reg_draft_v2_';
const WRITE_TIMEOUT_MS = 18000;

let configUnsub = null;
let configLiveSynced = false;
let configLastFetchedAt = 0;
let configInFlight = null;

let allRegsUnsub = null;
let allRegsLiveSynced = false;
let allRegsLastFetchedAt = 0;
let allRegsInFlight = null;

let singleRegUnsub = null;
let singleRegLiveUid = null;
const singleRegLastFetchedAt = {};
const singleRegInFlight = {};

const CONFIG_TTL_MS = 120000;
const SINGLE_REG_TTL_MS = 60000;
const ALL_REGS_TTL_MS = 45000;

const BASIL_RESET_SENTINEL_ID = 'migration_reset_basil_v1';
const BASIL_RESET_LOCAL_FLAG = 'taheel_mig_reset_basil_v1';
let basilResetInFlight = null;

function withTimeout(promise, ms = WRITE_TIMEOUT_MS, message = 'انتهت مهلة الاتصال بالخادم، تم حفظ اختياراتك محلياً ويمكنك إعادة المحاولة.') {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

export const AssignmentRegistrationService = {
  READING_LISTENING_TARGET_HOURS: 12,
  MAX_MEMORIZATION_COUNT: 3,

  /**
   * Resolve student's Firebase Auth UID (fallback to student.id)
   */
  getEffectiveStudentUid(student) {
    return auth.currentUser?.uid || student?.id || '';
  },

  // ============================================
  // 1. Settings: settings/assignments_config
  // ============================================

  getCachedConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  },

  _cacheConfig(cfg) {
    try {
      if (cfg) {
        localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(cfg));
      } else {
        localStorage.removeItem(CONFIG_CACHE_KEY);
      }
    } catch (_) {}
  },

  async getConfig({ forceRefresh = false } = {}) {
    const cached = this.getCachedConfig();
    if (!forceRefresh && (configLiveSynced || (configLastFetchedAt > 0 && Date.now() - configLastFetchedAt < CONFIG_TTL_MS))) {
      return cached;
    }
    if (!auth.currentUser) {
      return cached;
    }
    if (!forceRefresh && configInFlight) {
      return configInFlight;
    }
    const run = (async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'assignments_config'));
        configLastFetchedAt = Date.now();
        if (snap.exists()) {
          const data = { id: 'assignments_config', ...snap.data() };
          this._cacheConfig(data);
          return data;
        }
        return this.getCachedConfig();
      } catch (err) {
        console.warn('getConfig Firestore notice:', err);
        return this.getCachedConfig();
      } finally {
        if (configInFlight === run) configInFlight = null;
      }
    })();
    configInFlight = run;
    return run;
  },

  getRequiredReadingListeningHours(config = null) {
    const cfg = config || this.getCachedConfig();
    return AssignmentService.parsePositiveHours(cfg?.requiredReadingListeningHours) ?? this.READING_LISTENING_TARGET_HOURS;
  },

  async saveRegistrationConfig({ requiredReadingListeningHours, requiredMemorizationHours = null }) {
    const parsedRL = AssignmentService.parsePositiveHours(requiredReadingListeningHours);
    if (parsedRL === null) {
      throw new Error('يرجى إدخال نصاب صحيح للمقروء والمسموع (رقم موجب أكبر من صفر، الافتراضي 12).');
    }
    if (!auth.currentUser) {
      throw new Error('يجب تسجيل الدخول كمشرف لحفظ قواعد التسجيل.');
    }

    const payload = {
      id: 'assignments_config',
      requiredReadingListeningHours: parsedRL,
      requiredMemorizationHours: null,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser.uid
    };
    await withTimeout(
      setDoc(doc(db, 'settings', 'assignments_config'), payload),
      WRITE_TIMEOUT_MS,
      'تعذّر حفظ قواعد التسجيل بسبب ضعف الاتصال.'
    );
    this._cacheConfig(payload);
    configLastFetchedAt = Date.now();
    window.dispatchEvent(new CustomEvent('assignments-config-updated', { detail: payload }));
    return payload;
  },

  subscribeToConfig(callback) {
    if (configUnsub) {
      try { configUnsub(); } catch (_) {}
      configUnsub = null;
      configLiveSynced = false;
    }
    if (!auth.currentUser) return () => {};
    configUnsub = onSnapshot(
      doc(db, 'settings', 'assignments_config'),
      (snap) => {
        const cfg = snap.exists() ? { id: 'assignments_config', ...snap.data() } : null;
        configLiveSynced = true;
        configLastFetchedAt = Date.now();
        this._cacheConfig(cfg);
        if (callback) callback(cfg);
      },
      (err) => {
        console.warn('subscribeToConfig notice:', err);
      }
    );
    return () => {
      configLiveSynced = false;
      if (configUnsub) {
        try { configUnsub(); } catch (_) {}
        configUnsub = null;
      }
    };
  },

  // ============================================
  // 2. Local Draft Persistence (survives failure / offline)
  // ============================================

  getDraft(studentUid) {
    if (!studentUid) return null;
    try {
      const raw = localStorage.getItem(`${DRAFT_PREFIX}${studentUid}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (_) {
      return null;
    }
  },

  saveDraft(studentUid, draft) {
    if (!studentUid || !draft) return;
    try {
      localStorage.setItem(`${DRAFT_PREFIX}${studentUid}`, JSON.stringify({
        step: Number(draft.step) || 1,
        mandatoryIds: Array.isArray(draft.mandatoryIds) ? draft.mandatoryIds : [],
        readingListeningIds: Array.isArray(draft.readingListeningIds) ? draft.readingListeningIds : [],
        memorizationIds: Array.isArray(draft.memorizationIds) ? draft.memorizationIds : [],
        reopenToken: String(draft.reopenToken || ''),
        savedAt: new Date().toISOString()
      }));
    } catch (_) {}
  },

  clearDraft(studentUid) {
    if (!studentUid) return;
    try {
      localStorage.removeItem(`${DRAFT_PREFIX}${studentUid}`);
    } catch (_) {}
  },

  // ============================================
  // 3. Reading Student Registrations
  // ============================================

  getCachedStudentRegistration(studentId) {
    if (!studentId) return null;
    try {
      const raw = localStorage.getItem(`${REG_SINGLE_PREFIX}${studentId}`);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  },

  _cacheStudentRegistration(studentId, reg) {
    if (!studentId) return;
    try {
      if (reg) {
        localStorage.setItem(`${REG_SINGLE_PREFIX}${studentId}`, JSON.stringify(reg));
      } else {
        localStorage.removeItem(`${REG_SINGLE_PREFIX}${studentId}`);
      }
    } catch (_) {}
  },

  getCachedAllRegistrations() {
    try {
      const raw = localStorage.getItem(REGS_ALL_CACHE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  },

  _cacheAllRegistrations(mapObj) {
    try {
      localStorage.setItem(REGS_ALL_CACHE_KEY, JSON.stringify(mapObj || {}));
    } catch (_) {}
  },

  async getStudentRegistration(studentId, { forceRefresh = false } = {}) {
    if (!studentId) return null;
    const cached = this.getCachedStudentRegistration(studentId);
    if (!forceRefresh && (singleRegLiveUid === studentId || (singleRegLastFetchedAt[studentId] && Date.now() - singleRegLastFetchedAt[studentId] < SINGLE_REG_TTL_MS))) {
      return cached;
    }
    if (!auth.currentUser) {
      return cached;
    }
    if (!forceRefresh && singleRegInFlight[studentId]) {
      return singleRegInFlight[studentId];
    }
    const run = (async () => {
      const docRef = doc(db, 'assignment_registrations', studentId);
      try {
        const snap = forceRefresh
          ? await getDocFromServer(docRef)
          : await getDoc(docRef);

        if (snap.exists()) {
          singleRegLastFetchedAt[studentId] = Date.now();
          const data = { studentId: snap.id, ...snap.data() };
          this._cacheStudentRegistration(studentId, data);
          return data;
        }

        // Never trust an IndexedDB cache-only miss (snap.exists() === false && fromCache === true)
        // or wipe a locally cached registration without explicit server confirmation.
        if (snap.metadata?.fromCache || cached) {
          try {
            const serverSnap = await getDocFromServer(docRef);
            singleRegLastFetchedAt[studentId] = Date.now();
            if (serverSnap.exists()) {
              const serverData = { studentId: serverSnap.id, ...serverSnap.data() };
              this._cacheStudentRegistration(studentId, serverData);
              return serverData;
            }
            this._cacheStudentRegistration(studentId, null);
            return null;
          } catch (serverErr) {
            console.warn('getStudentRegistration server verification notice:', serverErr);
            return cached;
          }
        }

        singleRegLastFetchedAt[studentId] = Date.now();
        this._cacheStudentRegistration(studentId, null);
        return null;
      } catch (err) {
        console.warn('getStudentRegistration Firestore notice:', err);
        return this.getCachedStudentRegistration(studentId);
      } finally {
        if (singleRegInFlight[studentId] === run) delete singleRegInFlight[studentId];
      }
    })();
    singleRegInFlight[studentId] = run;
    return run;
  },

  async getAllRegistrations({ forceRefresh = false } = {}) {
    const cached = this.getCachedAllRegistrations();
    if (!forceRefresh && (allRegsLiveSynced || (allRegsLastFetchedAt > 0 && Date.now() - allRegsLastFetchedAt < ALL_REGS_TTL_MS))) {
      return cached;
    }
    if (!auth.currentUser) {
      return cached;
    }
    if (!forceRefresh && allRegsInFlight) {
      return allRegsInFlight;
    }
    const run = (async () => {
      try {
        const colRef = collection(db, 'assignment_registrations');
        let snap;
        if (forceRefresh) {
          try {
            snap = await getDocsFromServer(colRef);
          } catch (_) {
            snap = await getDocs(colRef);
          }
        } else {
          snap = await getDocs(colRef);
        }
        if (snap.empty && snap.metadata?.fromCache && Object.keys(cached).length > 0) {
          return cached;
        }
        if (!snap.metadata?.fromCache) {
          allRegsLastFetchedAt = Date.now();
        }
        const result = {};
        snap.forEach(d => {
          result[d.id] = { studentId: d.id, ...d.data() };
        });
        this._cacheAllRegistrations(result);
        return result;
      } catch (err) {
        console.warn('getAllRegistrations Firestore notice:', err);
        return this.getCachedAllRegistrations();
      } finally {
        if (allRegsInFlight === run) allRegsInFlight = null;
      }
    })();
    allRegsInFlight = run;
    return run;
  },

  subscribeToStudentRegistration(studentId, callback) {
    if (singleRegUnsub) {
      try { singleRegUnsub(); } catch (_) {}
      singleRegUnsub = null;
      singleRegLiveUid = null;
    }
    if (!auth.currentUser || !studentId) return () => {};
    let lastHash = '';
    singleRegUnsub = onSnapshot(
      doc(db, 'assignment_registrations', studentId),
      (snap) => {
        const fromCache = Boolean(snap.metadata?.fromCache);
        if (!snap.exists()) {
          // Ignore cache-only empty snapshots (e.g., new device, iOS cache eviction, or transient offline)
          // so an already-registered student is never falsely kicked back to the registration wizard.
          if (fromCache) {
            return;
          }
          singleRegLiveUid = studentId;
          singleRegLastFetchedAt[studentId] = Date.now();
          this._cacheStudentRegistration(studentId, null);
          const nextHash = 'null';
          if (nextHash !== lastHash) {
            lastHash = nextHash;
            if (callback) callback(null);
          }
          return;
        }

        const reg = { studentId: snap.id, ...snap.data() };
        if (!fromCache) {
          singleRegLiveUid = studentId;
          singleRegLastFetchedAt[studentId] = Date.now();
        }
        this._cacheStudentRegistration(studentId, reg);
        const nextHash = JSON.stringify(reg);
        if (nextHash !== lastHash) {
          lastHash = nextHash;
          if (callback) callback(reg);
        }
      },
      (err) => {
        console.warn('subscribeToStudentRegistration notice:', err);
      }
    );
    return () => {
      singleRegLiveUid = null;
      if (singleRegUnsub) {
        try { singleRegUnsub(); } catch (_) {}
        singleRegUnsub = null;
      }
    };
  },

  subscribeToAllRegistrations(callback) {
    if (allRegsUnsub) {
      try { allRegsUnsub(); } catch (_) {}
      allRegsUnsub = null;
      allRegsLiveSynced = false;
    }
    if (!auth.currentUser) return () => {};
    let lastHash = '';
    allRegsUnsub = onSnapshot(
      collection(db, 'assignment_registrations'),
      (snap) => {
        const fromCache = Boolean(snap.metadata?.fromCache);
        if (snap.empty && fromCache) {
          return;
        }
        const mapObj = {};
        snap.forEach(d => {
          mapObj[d.id] = { studentId: d.id, ...d.data() };
        });
        if (!fromCache) {
          allRegsLiveSynced = true;
          allRegsLastFetchedAt = Date.now();
        }
        this._cacheAllRegistrations(mapObj);
        const nextHash = JSON.stringify(
          Object.values(mapObj).map(r => `${r.studentId}:${r.status}:${r.reopened}:${r.cycleNumber || 1}:${r.updatedAt || ''}`)
        );
        if (nextHash !== lastHash) {
          lastHash = nextHash;
          if (callback) callback(mapObj);
        }
      },
      (err) => {
        console.warn('subscribeToAllRegistrations notice:', err);
      }
    );
    return () => {
      allRegsLiveSynced = false;
      if (allRegsUnsub) {
        try { allRegsUnsub(); } catch (_) {}
        allRegsUnsub = null;
      }
    };
  },

  // ============================================
  // 4. Evaluation of Student Registration State
  // ============================================

  /**
   * Partition available assignments by the 4 official types (only items with valid positive hours)
   */
  partitionCatalog(allAssignments = []) {
    const published = AssignmentService.getPublishedAssignments(allAssignments);
    const mandatory = [];
    const reading = [];
    const listening = [];
    const memorization = [];

    for (const asg of published) {
      const hours = AssignmentService.getAssignmentHours(asg);
      if (hours === null) continue;
      const type = AssignmentService.getAssignmentType(asg);
      const item = { ...asg, assignmentType: type, hours };
      if (type === 'إجباري') mandatory.push(item);
      else if (type === 'مقروء') reading.push(item);
      else if (type === 'مسموع') listening.push(item);
      else if (type === 'محفوظ') memorization.push(item);
    }

    return {
      mandatory,
      reading,
      listening,
      readingListening: [...reading, ...listening],
      memorization,
      totalConfigured: mandatory.length + reading.length + listening.length + memorization.length
    };
  },

  /**
   * Resolve reopen deadline epoch milliseconds (or null if no deadline set)
   */
  getReopenExpiresAtMs(registration) {
    if (!registration || typeof registration !== 'object') return null;
    if (typeof registration.reopenExpiresAtMs === 'number' && Number.isFinite(registration.reopenExpiresAtMs) && registration.reopenExpiresAtMs > 0) {
      return registration.reopenExpiresAtMs;
    }
    if (registration.reopenExpiresAt) {
      const parsed = new Date(registration.reopenExpiresAt).getTime();
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return null;
  },

  /**
   * True when a current-cycle reopen window had a deadline that has now passed
   * and the student still has their previously confirmed choices stored intact.
   */
  isReopenExpired(registration, nowMs = Date.now()) {
    if (!registration || typeof registration !== 'object') return false;
    const rawReopened = Boolean(registration.reopened === true || registration.status === 'reopened');
    if (!rawReopened) return false;
    if (registration.isNewCycle === true) return false;
    const expiresMs = this.getReopenExpiresAtMs(registration);
    if (!expiresMs) return false;
    const hasSavedChoices = Array.isArray(registration.allAssignmentIds) && registration.allAssignmentIds.length > 0;
    return hasSavedChoices && nowMs > expiresMs;
  },

  /**
   * True when the student is actively allowed to edit/register in a reopened window.
   */
  isEffectivelyReopened(registration, nowMs = Date.now()) {
    if (!registration || typeof registration !== 'object') return false;
    const rawReopened = Boolean(registration.reopened === true || registration.status === 'reopened');
    if (!rawReopened) return false;
    return !this.isReopenExpired(registration, nowMs);
  },

  /**
   * True when the registration is confirmed OR its current-cycle reopen deadline expired
   * without edits (so previous choices remain locked and unchanged).
   */
  isEffectivelyConfirmed(registration, nowMs = Date.now()) {
    if (!registration || typeof registration !== 'object') return false;
    if (registration.status === 'confirmed' && registration.reopened !== true) return true;
    return this.isReopenExpired(registration, nowMs);
  },

  /**
   * Evaluate a student's registration status:
   * - 'not_registered': no confirmed registration yet (or actively reopened by support)
   * - 'missing_new_mandatory': confirmed registration exists, but supervisor added new mandatory assignment(s)
   * - 'registered': confirmed registration (or auto-closed after reopen deadline) & has all current mandatory assignments
   */
  evaluateStudentState(allAssignments = [], config = null, registration = null) {
    const catalog = this.partitionCatalog(allAssignments);
    const requiredReadingListeningHours = this.getRequiredReadingListeningHours(config);
    const requiredMemHours = null;

    const hasDoc = Boolean(registration && typeof registration === 'object');
    const autoClosedAfterDeadline = Boolean(hasDoc && this.isReopenExpired(registration));
    const isReopened = Boolean(hasDoc && this.isEffectivelyReopened(registration));
    const isConfirmed = Boolean(hasDoc && this.isEffectivelyConfirmed(registration));
    const reopenExpiresAtMs = isReopened ? this.getReopenExpiresAtMs(registration) : null;
    const reopenExpiresAt = reopenExpiresAtMs ? new Date(reopenExpiresAtMs).toISOString() : null;
    const effectiveRegistration = autoClosedAfterDeadline
      ? {
          ...registration,
          status: 'confirmed',
          reopened: false,
          reopenExpiresAt: null,
          reopenExpiresAtMs: null,
          _autoClosedAfterDeadline: true
        }
      : (hasDoc ? registration : null);

    const previousAssignmentIds = Array.isArray(registration?.previousAssignmentIds)
      ? Array.from(new Set(registration.previousAssignmentIds.filter(Boolean)))
      : [];
    const previousMemorizationIds = Array.isArray(registration?.previousMemorizationIds)
      ? Array.from(new Set(registration.previousMemorizationIds.filter(Boolean)))
      : [];
    const cycleNumber = Number(registration?.cycleNumber) >= 1 ? Math.floor(Number(registration.cycleNumber)) : 1;
    const isNewCycle = Boolean(registration?.isNewCycle && isReopened);

    if (!isConfirmed) {
      return {
        status: 'not_registered',
        statusLabel: 'لم يسجّل',
        isReopened,
        isNewCycle,
        reopenExpiresAt,
        reopenExpiresAtMs,
        autoClosedAfterDeadline: false,
        cycleNumber,
        previousAssignmentIds,
        previousMemorizationIds,
        catalog,
        requiredReadingListeningHours,
        requiredMemHours,
        missingMandatory: catalog.mandatory,
        registration: effectiveRegistration
      };
    }

    const registeredMandatoryIds = new Set(Array.isArray(effectiveRegistration.mandatoryIds) ? effectiveRegistration.mandatoryIds : []);
    const missingMandatory = catalog.mandatory.filter(m => !registeredMandatoryIds.has(m.id));

    if (missingMandatory.length > 0) {
      return {
        status: 'missing_new_mandatory',
        statusLabel: 'سجّلوا وينقصهم تكليف من المسار الإلزامي',
        isReopened: false,
        isNewCycle: false,
        reopenExpiresAt: null,
        reopenExpiresAtMs: null,
        autoClosedAfterDeadline,
        cycleNumber,
        previousAssignmentIds,
        previousMemorizationIds,
        catalog,
        requiredReadingListeningHours,
        requiredMemHours,
        missingMandatory,
        registration: effectiveRegistration
      };
    }

    return {
      status: 'registered',
      statusLabel: 'مكتمل',
      isReopened: false,
      isNewCycle: false,
      reopenExpiresAt: null,
      reopenExpiresAtMs: null,
      autoClosedAfterDeadline,
      cycleNumber,
      previousAssignmentIds,
      previousMemorizationIds,
      catalog,
      requiredReadingListeningHours,
      requiredMemHours,
      missingMandatory: [],
      registration: effectiveRegistration
    };
  },

  /**
   * Build immutable snapshot item { id, title, type, hours }
   */
  _toSnapshotItem(asg) {
    return {
      id: String(asg.id).slice(0, 128),
      title: String(asg.title || '').trim().slice(0, 300),
      type: AssignmentService.getAssignmentType(asg),
      hours: AssignmentService.roundHours(asg.hours)
    };
  },

  // ============================================
  // 5. Confirmed Firestore Save Actions
  // ============================================

  /**
   * Confirm full 4-step student registration in Firestore.
   * Does NOT clear local draft or resolve until Firestore confirms the write.
   */
  async confirmRegistration({
    student,
    allAssignments,
    mandatoryIds = [],
    readingListeningIds = [],
    memorizationIds = [],
    requiredReadingListeningHours,
    requiredMemorizationHours,
    existingRegistration = null
  }) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('أنت غير متصل بالإنترنت حالياً. تم حفظ اختياراتك محلياً، أعد المحاولة عند عودة الاتصال.');
    }

    const uid = this.getEffectiveStudentUid(student);
    if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
      throw new Error('تعذّر التحقق من جلسة حسابك. يرجى إعادة تسجيل الدخول والمحاولة مجدداً.');
    }

    // If the timed reopen window expired before the student submitted, lock & keep previous choices untouched
    if (existingRegistration && this.isReopenExpired(existingRegistration)) {
      this.clearDraft(uid);
      window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: existingRegistration }));
      throw new Error('انتهت مهلة التعديل وأُغلق التسجيل تلقائياً، وبقيت اختياراتك السابقة كما هي دون تغيير.');
    }

    const catalog = this.partitionCatalog(allAssignments);
    const catalogMap = new Map([
      ...catalog.mandatory,
      ...catalog.reading,
      ...catalog.listening,
      ...catalog.memorization
    ].map(a => [a.id, a]));

    const reqRL = AssignmentService.parsePositiveHours(requiredReadingListeningHours) ?? this.READING_LISTENING_TARGET_HOURS;

    // 1. Validate unique IDs across all sections
    const uniqueMandatoryIds = Array.from(new Set(mandatoryIds.filter(Boolean)));
    const uniqueRLIds = Array.from(new Set(readingListeningIds.filter(Boolean)));
    const uniqueMemIds = Array.from(new Set(memorizationIds.filter(Boolean)));

    const allIds = [...uniqueMandatoryIds, ...uniqueRLIds, ...uniqueMemIds];
    if (new Set(allIds).size !== allIds.length) {
      throw new Error('لا يمكن اختيار نفس التكليف أكثر من مرة أو احتسابه في أكثر من قسم.');
    }

    // Preserve multi-cycle history fields (cannot be erased by client; enforced by Firestore Rules)
    const previousAssignmentIds = Array.isArray(existingRegistration?.previousAssignmentIds)
      ? Array.from(new Set(existingRegistration.previousAssignmentIds.filter(Boolean))).slice(0, 200)
      : [];
    const previousMemorizationIds = Array.isArray(existingRegistration?.previousMemorizationIds)
      ? Array.from(new Set(existingRegistration.previousMemorizationIds.filter(Boolean))).slice(0, 50)
      : [];
    const cycleNumber = Number(existingRegistration?.cycleNumber) >= 1
      ? Math.min(100, Math.floor(Number(existingRegistration.cycleNumber)))
      : 1;

    // Prevent re-selecting any Reading/Listening or Memorization item already completed in a previous cycle
    if (previousAssignmentIds.length > 0) {
      const prevSet = new Set(previousAssignmentIds);
      const repeatedRL = uniqueRLIds.find(id => prevSet.has(id));
      const repeatedMem = uniqueMemIds.find(id => prevSet.has(id));
      if (repeatedRL || repeatedMem) {
        throw new Error('لا يمكن اختيار تكليف سبق تسجيله أو إنجازه في دورة سابقة.');
      }
    }

    // 2. Validate ALL mandatory assignments are confirmed
    const missingMandatory = catalog.mandatory.filter(m => !uniqueMandatoryIds.includes(m.id));
    if (missingMandatory.length > 0) {
      throw new Error('يجب تسجيل جميع تكاليف المسار الإلزامي دون استثناء.');
    }

    const mandatoryItems = uniqueMandatoryIds.map(id => {
      const asg = catalogMap.get(id);
      if (!asg || asg.assignmentType !== 'إجباري') {
        throw new Error('أحد تكاليف المسار الإلزامي المختارة غير صالح أو تم تحديثه.');
      }
      return this._toSnapshotItem(asg);
    });

    // 3. Validate Reading + Listening = requiredReadingListeningHours EXACTLY
    const readingListeningItems = uniqueRLIds.map(id => {
      const asg = catalogMap.get(id);
      if (!asg || (asg.assignmentType !== 'مقروء' && asg.assignmentType !== 'مسموع')) {
        throw new Error('أحد تكاليف المقروء والمسموع المختارة غير صالح.');
      }
      return this._toSnapshotItem(asg);
    });

    const rlUnits = readingListeningItems.reduce((sum, it) => sum + AssignmentService.toHourUnits(it.hours), 0);
    if (rlUnits !== AssignmentService.toHourUnits(reqRL)) {
      throw new Error(`يجب أن يكون مجموع المقروء والمسموع ${AssignmentService.formatHoursNumber(reqRL)} ساعة بالضبط.`);
    }

    // 4. Validate Memorization items (optional, hard cap of MAX_MEMORIZATION_COUNT = 3 texts cumulatively)
    const maxMemCount = this.MAX_MEMORIZATION_COUNT;
    const prevMemCount = previousMemorizationIds.length;
    const remainingMemAllowed = Math.max(0, maxMemCount - prevMemCount);
    if (uniqueMemIds.length > remainingMemAllowed) {
      if (prevMemCount >= maxMemCount) {
        throw new Error(`لقد أتممت الحد الأقصى للمحفوظ (${maxMemCount} متون) في الدورات السابقة ولا يمكنك إضافة المزيد.`);
      }
      if (prevMemCount > 0) {
        throw new Error(`الحد الأقصى للمحفوظ هو ${maxMemCount} متون إجمالاً (سبق اختيار ${prevMemCount}؛ يمكنك اختيار ${remainingMemAllowed} فقط).`);
      }
      throw new Error(`الحد الأقصى للمحفوظ هو ${maxMemCount} متون فقط ولا يمكن تجاوز هذا الحد.`);
    }

    const memorizationItems = uniqueMemIds.map(id => {
      const asg = catalogMap.get(id);
      if (!asg || asg.assignmentType !== 'محفوظ') {
        throw new Error('أحد متون المحفوظ المختارة غير صالح.');
      }
      return this._toSnapshotItem(asg);
    });

    const memUnits = memorizationItems.reduce((sum, it) => sum + AssignmentService.toHourUnits(it.hours), 0);

    const mandatoryTotalHours = AssignmentService.roundHours(
      mandatoryItems.reduce((sum, it) => sum + AssignmentService.toHourUnits(it.hours), 0) / 100
    );
    const readingListeningTotalHours = AssignmentService.roundHours(rlUnits / 100);
    const memorizationTotalHours = AssignmentService.roundHours(memUnits / 100);

    const nowIso = new Date().toISOString();
    const payload = {
      studentId: uid,
      studentName: String(student?.name || '').trim().slice(0, 120),
      mahadId: String(student?.mahadId || '').trim().slice(0, 80),
      mahadName: String(student?.mahadName || '').trim().slice(0, 120),
      status: 'confirmed',
      reopened: false,
      isNewCycle: false,
      reopenExpiresAt: null,
      reopenExpiresAtMs: null,
      cycleNumber,
      previousAssignmentIds,
      previousMemorizationIds,
      mandatoryIds: uniqueMandatoryIds,
      readingListeningIds: uniqueRLIds,
      memorizationIds: uniqueMemIds,
      allAssignmentIds: allIds,
      mandatoryItems,
      readingListeningItems,
      memorizationItems,
      mandatoryTotalHours,
      readingListeningTotalHours,
      memorizationTotalHours,
      requiredReadingListeningHours: reqRL,
      requiredMemorizationHours: 0,
      registeredAt: existingRegistration?.registeredAt && existingRegistration?.isNewCycle !== true
        ? existingRegistration.registeredAt
        : nowIso,
      updatedAt: nowIso
    };

    // Confirmed server write to assignment_registrations/{uid}
    const writeRegistrationDoc = (docPayload = payload) => withTimeout(
      setDoc(doc(db, 'assignment_registrations', uid), docPayload),
      WRITE_TIMEOUT_MS,
      'انقطع الاتصال قبل تأكيد الحفظ في الخادم. اختياراتك محفوظة محلياً ويمكنك إعادة المحاولة الآن.'
    );

    let finalPayload = payload;
    try {
      await writeRegistrationDoc(finalPayload);
    } catch (err) {
      if (err?.code === 'permission-denied') {
        let retriedAndSucceeded = false;

        // 1. Check authoritative server registration first:
        //    - If already confirmed (e.g. stale cache falsely showed wizard), recover seamlessly!
        //    - If reopened with a newer cycleNumber/previousAssignmentIds than local state had, sync & retry!
        try {
          const serverRegSnap = await getDocFromServer(doc(db, 'assignment_registrations', uid));
          if (serverRegSnap.exists()) {
            const serverReg = { studentId: serverRegSnap.id, ...serverRegSnap.data() };
            if (this.isReopenExpired(serverReg)) {
              singleRegLastFetchedAt[uid] = Date.now();
              this._cacheStudentRegistration(uid, serverReg);
              this.clearDraft(uid);
              window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: serverReg }));
              throw new Error('انتهت مهلة التعديل وأُغلق التسجيل تلقائياً، وبقيت اختياراتك السابقة كما هي دون تغيير.');
            }

            if (serverReg.status === 'confirmed' && serverReg.reopened !== true) {
              singleRegLastFetchedAt[uid] = Date.now();
              this._cacheStudentRegistration(uid, serverReg);
              this.clearDraft(uid);
              window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: serverReg }));
              return { ...serverReg, _recoveredExisting: true };
            }

            if (this.isEffectivelyReopened(serverReg)) {
              const serverPrevIds = Array.isArray(serverReg.previousAssignmentIds)
                ? Array.from(new Set(serverReg.previousAssignmentIds.filter(Boolean))).slice(0, 200)
                : [];
              const serverPrevMemIds = Array.isArray(serverReg.previousMemorizationIds)
                ? Array.from(new Set(serverReg.previousMemorizationIds.filter(Boolean))).slice(0, 50)
                : [];
              const serverCycle = Number(serverReg.cycleNumber) >= 1
                ? Math.min(100, Math.floor(Number(serverReg.cycleNumber)))
                : 1;

              if (serverPrevIds.length > 0) {
                const prevSet = new Set(serverPrevIds);
                if (uniqueRLIds.some(id => prevSet.has(id)) || uniqueMemIds.some(id => prevSet.has(id))) {
                  this._cacheStudentRegistration(uid, serverReg);
                  throw new Error('لا يمكن اختيار تكليف سبق تسجيله أو إنجازه في دورة سابقة. يرجى تحديث الصفحة ومراجعة اختياراتك.');
                }
              }
              if (uniqueMemIds.length > 0 && serverPrevMemIds.length + uniqueMemIds.length > maxMemCount) {
                this._cacheStudentRegistration(uid, serverReg);
                throw new Error(`الحد الأقصى للمحفوظ هو ${maxMemCount} متون إجمالاً على مدى مرحلة التأهيل.`);
              }

              finalPayload = {
                ...payload,
                cycleNumber: serverCycle,
                previousAssignmentIds: serverPrevIds,
                previousMemorizationIds: serverPrevMemIds
              };
              await writeRegistrationDoc(finalPayload);
              retriedAndSucceeded = true;
            }
          }
        } catch (regCheckErr) {
          if (regCheckErr?.message && (
            regCheckErr.message.includes('دورة سابقة') ||
            regCheckErr.message.includes('الحد الأقصى للمحفوظ') ||
            regCheckErr.message.includes('انتهت مهلة التعديل')
          )) {
            throw regCheckErr;
          }
        }

        // 2. Self-heal missing users/{uid} document if student profile wasn't persisted yet
        if (!retriedAndSucceeded) {
          try {
            const userDocRef = doc(db, 'users', uid);
            const userSnap = await getDocFromServer(userDocRef);
            if (!userSnap.exists()) {
              const healPayload = {
                id: uid,
                name: String(student?.name || '').trim().slice(0, 120),
                email: String(auth.currentUser?.email || student?.email || '').trim().slice(0, 120),
                role: 'student',
                mahadId: String(student?.mahadId || '').trim().slice(0, 80),
                mahadName: String(student?.mahadName || '').trim().slice(0, 120),
                createdAt: String(student?.createdAt || nowIso).slice(0, 64),
                updatedAt: nowIso
              };
              await setDoc(userDocRef, healPayload, { merge: true });
              await writeRegistrationDoc(finalPayload);
              retriedAndSucceeded = true;
            }
          } catch (_) {}
        }

        if (!retriedAndSucceeded) {
          try {
            const freshCfg = await this.getConfig({ forceRefresh: true });
            const serverReqRL = this.getRequiredReadingListeningHours(freshCfg);
            if (Math.abs(serverReqRL - reqRL) >= 0.001) {
              throw new Error(`تم تحديث نصاب ساعات المقروء والمسموع إلى ${AssignmentService.formatHoursNumber(serverReqRL)} ساعة. يرجى تحديث الصفحة ومراجعة اختياراتك.`);
            }
          } catch (cfgErr) {
            if (cfgErr?.message && cfgErr.message.includes('نصاب ساعات')) throw cfgErr;
          }
          TechSupportService.logError({
            category: 'registration',
            code: err?.code || 'permission-denied',
            message: err?.message || 'Registration confirmation rejected by server',
            context: `studentId=${uid} cycle=${cycleNumber} rlHours=${readingListeningTotalHours}`
          });
          throw new Error('تعذّر اعتماد التسجيل في الخادم بسبب صلاحيات الحفظ أو وجود تسجيل سابق مؤكد. يرجى تحديث الصفحة والمحاولة مجدداً (اختياراتك محفوظة محلياً).');
        }
      } else {
        TechSupportService.logError({
          category: 'registration',
          code: err?.code || 'registration_error',
          message: err?.message || 'Registration confirmation failed',
          context: `studentId=${uid} cycle=${cycleNumber}`
        });
        throw err;
      }
    }

    // Save permanent per-cycle archive snapshot to assignment_registrations/{uid}/history/cycle_{cycleNumber}
    try {
      await this._writeCycleHistoryEntry(uid, finalPayload, nowIso);
    } catch (histErr) {
      console.warn('Non-blocking registration cycle history archive notice:', histErr);
    }

    // Sync users/{uid}.enrolledAssignmentIds for backward compatibility with progress/leaderboard
    try {
      await UserService.enrollStudentAssignments(uid, allIds);
    } catch (syncErr) {
      console.warn('Non-blocking users enrolledAssignmentIds sync notice:', syncErr);
    }

    // Only AFTER Firestore confirms do we cache & clear local draft
    singleRegLastFetchedAt[uid] = Date.now();
    this._cacheStudentRegistration(uid, finalPayload);
    this.clearDraft(uid);
    window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: finalPayload }));

    const isUpdateExisting = Boolean(
      existingRegistration &&
      existingRegistration.isNewCycle !== true &&
      (existingRegistration.reopened === true || existingRegistration.status === 'confirmed')
    );
    const mCount = (finalPayload.mandatoryIds || []).length;
    const rlCount = (finalPayload.readingListeningIds || []).length;
    const memCount = (finalPayload.memorizationIds || []).length;
    const rlHoursText = AssignmentService.formatHoursNumber(finalPayload.readingListeningTotalHours || 0);
    const regCycle = finalPayload.cycleNumber || 1;
    ActivityLogService.logActivity({
      studentId: uid,
      student,
      actorRole: 'student',
      type: isUpdateExisting ? ACTIVITY_TYPES.REGISTRATION_UPDATED : ACTIVITY_TYPES.REGISTRATION_CONFIRMED,
      title: isUpdateExisting
        ? `حدّث تسجيل تكاليفه (الدورة ${regCycle})`
        : `سجّل تكاليفه (الدورة ${regCycle})`,
      details: `إجباري: ${mCount} · مقروء ومسموع: ${rlCount} (${rlHoursText} س) · محفوظ: ${memCount}`
    }).catch(() => {});

    return finalPayload;
  },

  /**
   * Persist an immutable per-cycle archive snapshot inside assignment_registrations/{studentId}/history/cycle_{cycleNumber}
   */
  async _writeCycleHistoryEntry(studentId, regPayload, archivedAtIso = new Date().toISOString()) {
    if (!studentId || !regPayload || !auth.currentUser) return null;
    const cycleNumber = Number(regPayload.cycleNumber) >= 1 ? Math.min(100, Math.floor(Number(regPayload.cycleNumber))) : 1;
    const historyId = `cycle_${cycleNumber}`;
    const entry = {
      id: historyId,
      studentId,
      studentName: String(regPayload.studentName || '').trim().slice(0, 120),
      mahadId: String(regPayload.mahadId || '').trim().slice(0, 80),
      mahadName: String(regPayload.mahadName || '').trim().slice(0, 120),
      cycleNumber,
      mandatoryIds: Array.isArray(regPayload.mandatoryIds) ? regPayload.mandatoryIds : [],
      readingListeningIds: Array.isArray(regPayload.readingListeningIds) ? regPayload.readingListeningIds : [],
      memorizationIds: Array.isArray(regPayload.memorizationIds) ? regPayload.memorizationIds : [],
      allAssignmentIds: Array.isArray(regPayload.allAssignmentIds) ? regPayload.allAssignmentIds : [],
      mandatoryItems: Array.isArray(regPayload.mandatoryItems) ? regPayload.mandatoryItems : [],
      readingListeningItems: Array.isArray(regPayload.readingListeningItems) ? regPayload.readingListeningItems : [],
      memorizationItems: Array.isArray(regPayload.memorizationItems) ? regPayload.memorizationItems : [],
      mandatoryTotalHours: Number(regPayload.mandatoryTotalHours) || 0,
      readingListeningTotalHours: Number(regPayload.readingListeningTotalHours) || 0,
      memorizationTotalHours: Number(regPayload.memorizationTotalHours) || 0,
      registeredAt: String(regPayload.registeredAt || archivedAtIso).slice(0, 64),
      archivedAt: String(archivedAtIso).slice(0, 64)
    };
    await withTimeout(
      setDoc(doc(db, 'assignment_registrations', studentId, 'history', historyId), entry),
      WRITE_TIMEOUT_MS,
      'تعذّر حفظ أرشيف الدورة في الخادم.'
    );
    return entry;
  },

  /**
   * Read all archived registration cycles for a student (sorted newest cycle first)
   */
  async getStudentRegistrationHistory(studentId) {
    if (!studentId || !auth.currentUser) return [];
    try {
      const snap = await getDocs(collection(db, 'assignment_registrations', studentId, 'history'));
      const list = [];
      snap.forEach(d => {
        list.push({ id: d.id, ...d.data() });
      });
      return list.sort((a, b) => (Number(b.cycleNumber) || 0) - (Number(a.cycleNumber) || 0));
    } catch (err) {
      console.warn('getStudentRegistrationHistory notice:', err);
      return [];
    }
  },

  /**
   * Append newly added mandatory assignments to an existing confirmed registration
   * without touching reading/listening, memorization, or previous cycles history.
   */
  async confirmMissingMandatory({ student, existingRegistration, newMandatoryAssignments = [] }) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('أنت غير متصل بالإنترنت حالياً. أعد المحاولة عند عودة الاتصال.');
    }

    const uid = this.getEffectiveStudentUid(student);
    if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
      throw new Error('تعذّر التحقق من جلسة حسابك.');
    }
    if (!existingRegistration || !this.isEffectivelyConfirmed(existingRegistration)) {
      throw new Error('لم يتم العثور على تسجيل سابق مؤكد.');
    }

    const existingMandatoryIds = Array.isArray(existingRegistration.mandatoryIds) ? [...existingRegistration.mandatoryIds] : [];
    const existingMandatoryItems = Array.isArray(existingRegistration.mandatoryItems) ? [...existingRegistration.mandatoryItems] : [];
    const existingAllSet = new Set(Array.isArray(existingRegistration.allAssignmentIds) ? existingRegistration.allAssignmentIds : []);

    const addedIds = [];
    const addedItems = [];
    for (const asg of newMandatoryAssignments) {
      if (!asg || !asg.id) continue;
      if (existingAllSet.has(asg.id)) continue;
      if (AssignmentService.getAssignmentType(asg) !== 'إجباري') continue;
      const hours = AssignmentService.getAssignmentHours(asg);
      if (hours === null) continue;
      existingAllSet.add(asg.id);
      addedIds.push(asg.id);
      addedItems.push(this._toSnapshotItem({ ...asg, hours }));
    }

    if (addedIds.length === 0) {
      return existingRegistration;
    }

    const nextMandatoryIds = [...existingMandatoryIds, ...addedIds];
    const nextMandatoryItems = [...existingMandatoryItems, ...addedItems];
    const nextMandatoryTotalHours = AssignmentService.roundHours(
      nextMandatoryItems.reduce((sum, it) => sum + AssignmentService.toHourUnits(it.hours), 0) / 100
    );
    const nextAllAssignmentIds = [
      ...nextMandatoryIds,
      ...(Array.isArray(existingRegistration.readingListeningIds) ? existingRegistration.readingListeningIds : []),
      ...(Array.isArray(existingRegistration.memorizationIds) ? existingRegistration.memorizationIds : [])
    ];

    const previousAssignmentIds = Array.isArray(existingRegistration.previousAssignmentIds)
      ? Array.from(new Set(existingRegistration.previousAssignmentIds.filter(Boolean))).slice(0, 200)
      : [];
    const previousMemorizationIds = Array.isArray(existingRegistration.previousMemorizationIds)
      ? Array.from(new Set(existingRegistration.previousMemorizationIds.filter(Boolean))).slice(0, 50)
      : [];
    const cycleNumber = Number(existingRegistration.cycleNumber) >= 1
      ? Math.min(100, Math.floor(Number(existingRegistration.cycleNumber)))
      : 1;
    const nowIso = new Date().toISOString();

    const payload = {
      studentId: uid,
      studentName: String(student?.name || existingRegistration.studentName || '').trim().slice(0, 120),
      mahadId: String(student?.mahadId || existingRegistration.mahadId || '').trim().slice(0, 80),
      mahadName: String(student?.mahadName || existingRegistration.mahadName || '').trim().slice(0, 120),
      status: 'confirmed',
      reopened: false,
      isNewCycle: false,
      reopenExpiresAt: null,
      reopenExpiresAtMs: null,
      cycleNumber,
      previousAssignmentIds,
      previousMemorizationIds,
      mandatoryIds: nextMandatoryIds,
      readingListeningIds: existingRegistration.readingListeningIds || [],
      memorizationIds: existingRegistration.memorizationIds || [],
      allAssignmentIds: nextAllAssignmentIds,
      mandatoryItems: nextMandatoryItems,
      readingListeningItems: existingRegistration.readingListeningItems || [],
      memorizationItems: existingRegistration.memorizationItems || [],
      mandatoryTotalHours: nextMandatoryTotalHours,
      readingListeningTotalHours: existingRegistration.readingListeningTotalHours,
      memorizationTotalHours: existingRegistration.memorizationTotalHours,
      requiredReadingListeningHours: existingRegistration.requiredReadingListeningHours ?? this.READING_LISTENING_TARGET_HOURS,
      requiredMemorizationHours: existingRegistration.requiredMemorizationHours ?? 0,
      registeredAt: existingRegistration.registeredAt,
      updatedAt: nowIso
    };

    await withTimeout(
      setDoc(doc(db, 'assignment_registrations', uid), payload),
      WRITE_TIMEOUT_MS,
      'تعذّر حفظ تكاليف المسار الإلزامي الجديدة في الخادم، يرجى إعادة المحاولة.'
    );

    try {
      await this._writeCycleHistoryEntry(uid, payload, nowIso);
    } catch (histErr) {
      console.warn('Non-blocking cycle history sync notice:', histErr);
    }

    try {
      await UserService.enrollStudentAssignments(uid, nextAllAssignmentIds);
    } catch (syncErr) {
      console.warn('Non-blocking users enrolledAssignmentIds sync notice:', syncErr);
    }

    singleRegLastFetchedAt[uid] = Date.now();
    this._cacheStudentRegistration(uid, payload);
    window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: payload }));
    return payload;
  },

  /**
   * Supervisor action: Archive a student's completed cycle and open a brand-new registration cycle.
   * All Reading, Listening, and Memorization assignments chosen in the finished cycle are permanently
   * recorded in `previousAssignmentIds` (and in `history/cycle_N`) so they cannot be picked again.
   */
  async startNewCycleForStudent(studentId, existingSnapshot = null, { skipAuditLog = false } = {}) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول كمشرف.');

    const nowIso = new Date().toISOString();
    const docRef = doc(db, 'assignment_registrations', studentId);
    let existing = existingSnapshot;
    if (!existing) {
      const snap = await getDoc(docRef);
      if (!snap.exists()) return false;
      existing = snap.data();
    }

    // Only archive & advance when the student actually confirmed their current cycle (or expired reopen kept choices)
    if (!this.isEffectivelyConfirmed(existing)) {
      return false;
    }

    const currentCycle = Number(existing.cycleNumber) >= 1 ? Math.floor(Number(existing.cycleNumber)) : 1;
    const nextCycle = Math.min(100, currentCycle + 1);

    // 1. Ensure the finished cycle is permanently archived in history/cycle_{currentCycle}
    try {
      await this._writeCycleHistoryEntry(studentId, { ...existing, cycleNumber: currentCycle }, nowIso);
    } catch (histErr) {
      console.warn('History archive write notice before new cycle:', histErr);
    }

    // 2. Merge current cycle's Reading, Listening, and Memorization IDs into cumulative previousAssignmentIds
    const prevIds = Array.isArray(existing.previousAssignmentIds) ? existing.previousAssignmentIds : [];
    const currentRL = Array.isArray(existing.readingListeningIds) ? existing.readingListeningIds : [];
    const currentMem = Array.isArray(existing.memorizationIds) ? existing.memorizationIds : [];
    const nextPreviousAssignmentIds = Array.from(new Set([...prevIds, ...currentRL, ...currentMem].filter(Boolean))).slice(0, 200);

    const prevMemIds = Array.isArray(existing.previousMemorizationIds) ? existing.previousMemorizationIds : [];
    const nextPreviousMemorizationIds = Array.from(new Set([...prevMemIds, ...currentMem].filter(Boolean))).slice(0, 50);

    const updated = {
      ...existing,
      studentId,
      status: 'reopened',
      reopened: true,
      isNewCycle: true,
      reopenedAt: nowIso,
      reopenExpiresAt: null,
      reopenExpiresAtMs: null,
      cycleNumber: nextCycle,
      previousAssignmentIds: nextPreviousAssignmentIds,
      previousMemorizationIds: nextPreviousMemorizationIds,
      updatedAt: nowIso
    };

    await withTimeout(
      setDoc(docRef, updated),
      WRITE_TIMEOUT_MS,
      'تعذّر فتح دورة تسجيل جديدة للطالب بسبب مشكلة في الاتصال.'
    );

    this._cacheStudentRegistration(studentId, updated);
    const cachedAll = this.getCachedAllRegistrations();
    cachedAll[studentId] = updated;
    this._cacheAllRegistrations(cachedAll);

    // Clear mirrored enrolledAssignmentIds on users/{studentId} for the new cycle
    try {
      await UserService.resetStudentEnrollment(studentId);
    } catch (err) {
      console.warn('Reset user enrollment mirror notice:', err);
    }

    window.dispatchEvent(new CustomEvent('assignment-registration-reopened', { detail: { studentId, isNewCycle: true } }));
    if (!skipAuditLog) {
      TechSupportService.logSupportAction({
        action: 'أرشفة وبدء دورة جديدة',
        targetStudentId: studentId,
        targetStudentName: existing.studentName || '',
        details: `الدورة السابقة #${currentCycle} ← الدورة الجديدة #${nextCycle}`
      });
    }
    return true;
  },

  /**
   * Tech Support batch action: Archive & start a new cycle for specific selected students.
   */
  async startNewCycleForStudents(studentIds = [], registrationsMap = null) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const ids = Array.from(new Set((studentIds || []).filter(Boolean)));
    const mapObj = registrationsMap || await this.getAllRegistrations({ forceRefresh: true });
    let archivedCount = 0;
    for (const studentId of ids) {
      const reg = mapObj?.[studentId];
      if (!this.isEffectivelyConfirmed(reg)) continue;
      const ok = await this.startNewCycleForStudent(studentId, reg);
      if (ok) archivedCount++;
    }
    return { archivedCount, totalChecked: ids.length };
  },

  /**
   * Tech Support batch action: Archive every currently confirmed student registration
   * and open a brand-new registration cycle for all students.
   */
  async startNewCycleForAllStudents(registrationsMap = null) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const mapObj = registrationsMap || await this.getAllRegistrations({ forceRefresh: true });
    const confirmedEntries = Object.entries(mapObj || {}).filter(
      ([, reg]) => this.isEffectivelyConfirmed(reg)
    );

    let archivedCount = 0;
    for (const [studentId, reg] of confirmedEntries) {
      const ok = await this.startNewCycleForStudent(studentId, reg, { skipAuditLog: true });
      if (ok) archivedCount++;
    }

    TechSupportService.logSupportAction({
      action: 'أرشفة وبدء دورة جديدة للجميع',
      details: `تمت أرشفة وفتح دورة جديدة لـ ${archivedCount} طالب`
    });

    return { archivedCount, totalChecked: confirmedEntries.length };
  },

  /**
   * Normalize optional reopen deadline input (ISO string, Date, or epoch ms) into { iso, ms }
   */
  _normalizeReopenDeadline(reopenExpiresAt = null) {
    if (!reopenExpiresAt) return { iso: null, ms: null };
    const ms = typeof reopenExpiresAt === 'number'
      ? reopenExpiresAt
      : (reopenExpiresAt instanceof Date ? reopenExpiresAt.getTime() : new Date(reopenExpiresAt).getTime());
    if (!Number.isFinite(ms) || ms <= Date.now()) {
      return { iso: null, ms: null };
    }
    const roundedMs = Math.floor(ms);
    return { iso: new Date(roundedMs).toISOString(), ms: roundedMs };
  },

  /**
   * Tech Support action: reopen registration for a student
   * - archiveAsNewCycle = false (default): lets student edit their CURRENT cycle without locking current choices.
   *   Keeps previous choices intact so if a deadline (`reopenExpiresAt`) passes without edits, editing closes
   *   automatically and the student's previous choices remain completely unchanged.
   * - archiveAsNewCycle = true: archives current cycle into history & locks its choices as previously completed
   */
  async reopenRegistration(studentId, { archiveAsNewCycle = false, reopenExpiresAt = null, skipAuditLog = false, existingSnapshot = null } = {}) {
    if (archiveAsNewCycle) {
      return this.startNewCycleForStudent(studentId, existingSnapshot, { skipAuditLog });
    }
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');

    const nowIso = new Date().toISOString();
    const { iso: expiresIso, ms: expiresMs } = this._normalizeReopenDeadline(reopenExpiresAt);
    const docRef = doc(db, 'assignment_registrations', studentId);
    let existing = existingSnapshot || this.getCachedStudentRegistration(studentId) || this.getCachedAllRegistrations()?.[studentId] || null;
    if (!existing) {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        existing = snap.data();
      }
    }
    let studentName = '';

    if (existing) {
      studentName = existing.studentName || '';
      const updated = {
        ...existing,
        studentId,
        status: 'reopened',
        reopened: true,
        isNewCycle: false,
        reopenedAt: nowIso,
        reopenExpiresAt: expiresIso,
        reopenExpiresAtMs: expiresMs,
        updatedAt: nowIso
      };
      await withTimeout(
        setDoc(docRef, updated),
        WRITE_TIMEOUT_MS,
        'تعذّر إعادة فتح التسجيل بسبب مشكلة في الاتصال.'
      );
      this._cacheStudentRegistration(studentId, updated);
      const cachedAll = this.getCachedAllRegistrations();
      cachedAll[studentId] = updated;
      this._cacheAllRegistrations(cachedAll);
    }

    // NOTE: Do NOT wipe users/{studentId}.enrolledAssignmentIds when reopening current cycle editing,
    // so if the deadline passes without edits, the student's previous choices remain intact everywhere.

    window.dispatchEvent(new CustomEvent('assignment-registration-reopened', { detail: { studentId, isNewCycle: false, reopenExpiresAt: expiresIso } }));
    if (!skipAuditLog) {
      TechSupportService.logSupportAction({
        action: 'إعادة فتح تعديل الدورة الحالية',
        targetStudentId: studentId,
        targetStudentName: studentName,
        details: expiresIso
          ? `إتاحة تعديل التكاليف بمهلة تنتهي في ${expiresIso}`
          : 'إتاحة تعديل التكاليف للطالب بنفسه'
      });
    }
    return true;
  },

  /**
   * Tech Support batch action: reopen current cycle editing for specific students.
   */
  async reopenRegistrationForStudents(studentIds = [], { reopenExpiresAt = null, registrationsMap = null } = {}) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const ids = Array.from(new Set((studentIds || []).filter(Boolean)));
    const mapObj = registrationsMap || this.getCachedAllRegistrations() || {};
    let reopenedCount = 0;
    for (const studentId of ids) {
      const ok = await this.reopenRegistration(studentId, {
        archiveAsNewCycle: false,
        reopenExpiresAt,
        existingSnapshot: mapObj[studentId] || null
      });
      if (ok) reopenedCount++;
    }
    return { reopenedCount, totalChecked: ids.length };
  },

  /**
   * Tech Support batch action: reopen current cycle editing for ALL confirmed registered students,
   * with an optional auto-closing deadline (`reopenExpiresAt`) after which untouched students keep
   * their previous confirmed choices automatically.
   */
  async reopenRegistrationForAllStudents(registrationsMap = null, { reopenExpiresAt = null } = {}) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const mapObj = registrationsMap || await this.getAllRegistrations({ forceRefresh: false });
    const confirmedEntries = Object.entries(mapObj || {})
      .filter(([, reg]) => this.isEffectivelyConfirmed(reg));

    const { iso: expiresIso } = this._normalizeReopenDeadline(reopenExpiresAt);
    let reopenedCount = 0;
    for (const [studentId, existing] of confirmedEntries) {
      const ok = await this.reopenRegistration(studentId, {
        archiveAsNewCycle: false,
        reopenExpiresAt: expiresIso,
        skipAuditLog: true,
        existingSnapshot: existing
      });
      if (ok) reopenedCount++;
    }

    TechSupportService.logSupportAction({
      action: 'إعادة فتح التعديل للجميع',
      details: expiresIso
        ? `تم فتح التعديل لـ ${reopenedCount} طالب · يُغلق تلقائياً في ${expiresIso}`
        : `تم فتح التعديل لـ ${reopenedCount} طالب (بلا مهلة تلقائية)`
    });

    return { reopenedCount, totalChecked: confirmedEntries.length, reopenExpiresAt: expiresIso };
  },

  /**
   * Helper: check if a registration has an open current-cycle edit window with preserved previous choices
   */
  canCloseReopen(reg) {
    return Boolean(
      reg &&
      (reg.reopened === true || reg.status === 'reopened') &&
      reg.isNewCycle !== true &&
      Array.isArray(reg.allAssignmentIds) &&
      reg.allAssignmentIds.length > 0
    );
  },

  /**
   * Tech Support action: manually close an open current-cycle edit window for a single student,
   * preserving their previous confirmed choices intact.
   */
  async closeReopenRegistration(studentId, { skipAuditLog = false, existingSnapshot = null } = {}) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');

    const docRef = doc(db, 'assignment_registrations', studentId);
    let existing = existingSnapshot || this.getCachedStudentRegistration(studentId) || this.getCachedAllRegistrations()?.[studentId] || null;
    if (!existing) {
      const snap = await getDoc(docRef);
      if (snap.exists()) existing = snap.data();
    }
    if (!this.canCloseReopen(existing)) {
      return false;
    }

    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      studentId,
      status: 'confirmed',
      reopened: false,
      isNewCycle: false,
      reopenExpiresAt: null,
      reopenExpiresAtMs: null,
      updatedAt: nowIso
    };

    await withTimeout(
      setDoc(docRef, updated),
      WRITE_TIMEOUT_MS,
      'تعذّر إغلاق التعديل بسبب مشكلة في الاتصال.'
    );

    this._cacheStudentRegistration(studentId, updated);
    const cachedAll = this.getCachedAllRegistrations();
    cachedAll[studentId] = updated;
    this._cacheAllRegistrations(cachedAll);

    window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: updated }));
    if (!skipAuditLog) {
      TechSupportService.logSupportAction({
        action: 'إغلاق تعديل الدورة الحالية',
        targetStudentId: studentId,
        targetStudentName: existing.studentName || '',
        details: 'تم إغلاق التعديل يدوياً وتثبيت الاختيارات السابقة'
      });
    }
    return true;
  },

  /**
   * Tech Support batch action: manually close open current-cycle edit windows for specific students.
   */
  async closeReopenForStudents(studentIds = [], { registrationsMap = null } = {}) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const ids = Array.from(new Set((studentIds || []).filter(Boolean)));
    const mapObj = registrationsMap || this.getCachedAllRegistrations() || {};
    let closedCount = 0;
    for (const studentId of ids) {
      const existing = mapObj[studentId] || null;
      if (existing && !this.canCloseReopen(existing)) continue;
      const ok = await this.closeReopenRegistration(studentId, {
        skipAuditLog: true,
        existingSnapshot: existing
      });
      if (ok) closedCount++;
    }
    if (closedCount > 0) {
      TechSupportService.logSupportAction({
        action: 'إغلاق التعديل للمحددين',
        details: `تم إغلاق التعديل وتثبيت الاختيارات السابقة لـ ${closedCount} طالب`
      });
    }
    return { closedCount, totalChecked: ids.length };
  },

  /**
   * Tech Support batch action: close any currently open current-cycle edit windows immediately,
   * preserving each untouched student's previous confirmed choices intact.
   */
  async closeReopenForAllStudents(registrationsMap = null) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const mapObj = registrationsMap || await this.getAllRegistrations({ forceRefresh: false });
    const openEntries = Object.entries(mapObj || {}).filter(([, reg]) => this.canCloseReopen(reg));

    const nowIso = new Date().toISOString();
    const cachedAll = this.getCachedAllRegistrations();
    let closedCount = 0;

    for (const [studentId, existing] of openEntries) {
      const updated = {
        ...existing,
        studentId,
        status: 'confirmed',
        reopened: false,
        isNewCycle: false,
        reopenExpiresAt: null,
        reopenExpiresAtMs: null,
        updatedAt: nowIso
      };
      await withTimeout(
        setDoc(doc(db, 'assignment_registrations', studentId), updated),
        WRITE_TIMEOUT_MS,
        'تعذّر إغلاق التعديل بسبب مشكلة في الاتصال.'
      );
      this._cacheStudentRegistration(studentId, updated);
      cachedAll[studentId] = updated;
      closedCount++;
    }

    this._cacheAllRegistrations(cachedAll);

    TechSupportService.logSupportAction({
      action: 'إغلاق التعديل للجميع',
      details: `تم إغلاق التعديل وتثبيت الاختيارات السابقة لـ ${closedCount} طالب`
    });

    return { closedCount, totalChecked: openEntries.length };
  },

  /**
   * Tech Support direct administrative override: directly edit and confirm a student's
   * registered assignments (mandatory, reading/listening, memorization) in Firestore.
   */
  async techSupportUpdateStudentRegistration({
    student,
    allAssignments = [],
    mandatoryIds = [],
    readingListeningIds = [],
    memorizationIds = [],
    existingRegistration = null
  }) {
    if (!student?.id) throw new Error('بيانات الطالب غير مكتملة.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');

    const uid = String(student.id);
    const byId = new Map((allAssignments || []).map(a => [a.id, a]));
    const config = await this.getConfig().catch(() => ({ requiredReadingListeningHours: this.READING_LISTENING_TARGET_HOURS }));
    const reqRL = this.getRequiredReadingListeningHours(config);

    // Deduplicate across all three buckets (priority: mandatory -> readingListening -> memorization)
    const seen = new Set();
    const pickUnique = (ids) => {
      const res = [];
      for (const id of (ids || [])) {
        if (!id || seen.has(id)) continue;
        const asg = byId.get(id);
        if (!asg) continue;
        seen.add(id);
        res.push(asg);
      }
      return res;
    };

    const mItems = pickUnique(mandatoryIds).map(a => this._toSnapshotItem(a));
    const rlItems = pickUnique(readingListeningIds).map(a => this._toSnapshotItem(a));
    const memItems = pickUnique(memorizationIds).map(a => this._toSnapshotItem(a));

    const mIds = mItems.map(i => i.id);
    const rlIds = rlItems.map(i => i.id);
    const memIds = memItems.map(i => i.id);
    const allIds = [...mIds, ...rlIds, ...memIds];

    const sumHours = (items) => AssignmentService.roundHours(
      items.reduce((sum, it) => sum + AssignmentService.toHourUnits(it.hours), 0) / 100
    );

    const nowIso = new Date().toISOString();
    const cycleNumber = Number(existingRegistration?.cycleNumber) >= 1
      ? Math.min(100, Math.floor(Number(existingRegistration.cycleNumber)))
      : 1;
    const prevIds = Array.isArray(existingRegistration?.previousAssignmentIds)
      ? Array.from(new Set(existingRegistration.previousAssignmentIds.filter(Boolean))).slice(0, 200)
      : [];
    const prevMemIds = Array.isArray(existingRegistration?.previousMemorizationIds)
      ? Array.from(new Set(existingRegistration.previousMemorizationIds.filter(Boolean))).slice(0, 50)
      : [];

    const payload = {
      studentId: uid,
      studentName: String(student.name || existingRegistration?.studentName || '').trim().slice(0, 120),
      mahadId: String(student.mahadId || existingRegistration?.mahadId || '').trim().slice(0, 80),
      mahadName: String(student.mahadName || existingRegistration?.mahadName || '').trim().slice(0, 120),
      status: 'confirmed',
      reopened: false,
      isNewCycle: false,
      reopenExpiresAt: null,
      reopenExpiresAtMs: null,
      cycleNumber,
      previousAssignmentIds: prevIds,
      previousMemorizationIds: prevMemIds,
      mandatoryIds: mIds,
      readingListeningIds: rlIds,
      memorizationIds: memIds,
      allAssignmentIds: allIds,
      mandatoryItems: mItems,
      readingListeningItems: rlItems,
      memorizationItems: memItems,
      mandatoryTotalHours: sumHours(mItems),
      readingListeningTotalHours: sumHours(rlItems),
      memorizationTotalHours: sumHours(memItems),
      requiredReadingListeningHours: reqRL,
      requiredMemorizationHours: 0,
      registeredAt: String(existingRegistration?.registeredAt || nowIso).slice(0, 64),
      updatedAt: nowIso
    };

    await withTimeout(
      setDoc(doc(db, 'assignment_registrations', uid), payload),
      WRITE_TIMEOUT_MS,
      'تعذّر حفظ تعديل تكاليف الطالب في الخادم.'
    );

    try {
      await this._writeCycleHistoryEntry(uid, payload, nowIso);
    } catch (histErr) {
      console.warn('Non-blocking tech support history sync notice:', histErr);
    }

    try {
      await UserService.enrollStudentAssignments(uid, allIds);
    } catch (syncErr) {
      console.warn('Non-blocking tech support user enrollment sync notice:', syncErr);
    }

    singleRegLastFetchedAt[uid] = Date.now();
    this._cacheStudentRegistration(uid, payload);
    const cachedAll = this.getCachedAllRegistrations();
    cachedAll[uid] = payload;
    this._cacheAllRegistrations(cachedAll);
    window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: payload }));

    TechSupportService.logSupportAction({
      action: 'تعديل تكاليف طالب مباشرة',
      targetStudentId: uid,
      targetStudentName: student.name || '',
      details: `إجباري: ${mIds.length} | مقروء/مسموع: ${rlIds.length} (${payload.readingListeningTotalHours} س) | محفوظ: ${memIds.length}`
    });

    ActivityLogService.logActivity({
      studentId: uid,
      student,
      actorRole: 'tech_support',
      type: ACTIVITY_TYPES.REGISTRATION_UPDATED,
      title: `تم تعديل تكاليف الطالب (الدورة ${cycleNumber})`,
      details: `إجباري: ${mIds.length} · مقروء ومسموع: ${rlIds.length} (${AssignmentService.formatHoursNumber(payload.readingListeningTotalHours || 0)} س) · محفوظ: ${memIds.length}`
    }).catch(() => {});

    return payload;
  },

  /**
   * Tech Support action: Delete ONLY the previous-cycle archive (history/* + previousAssignmentIds/previousMemorizationIds)
   * while keeping the student's current active cycle intact (reset to cycleNumber: 1).
   */
  async clearStudentHistoryArchive(studentId, { studentName = '' } = {}) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');

    const historySnap = await getDocs(collection(db, 'assignment_registrations', studentId, 'history'));
    if (!historySnap.empty) {
      await Promise.all(historySnap.docs.map(d => deleteDoc(d.ref)));
    }

    const docRef = doc(db, 'assignment_registrations', studentId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const existing = snap.data();
      const nowIso = new Date().toISOString();
      const updated = {
        ...existing,
        studentId,
        cycleNumber: 1,
        previousAssignmentIds: [],
        previousMemorizationIds: [],
        updatedAt: nowIso
      };
      await setDoc(docRef, updated);
      this._cacheStudentRegistration(studentId, updated);
      const cachedAll = this.getCachedAllRegistrations();
      cachedAll[studentId] = updated;
      this._cacheAllRegistrations(cachedAll);
      window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: updated }));
    }

    TechSupportService.logSupportAction({
      action: 'حذف أرشيف الدورات السابقة لطالب',
      targetStudentId: studentId,
      targetStudentName: studentName,
      details: `تم حذف ${historySnap.size} سجل أرشيف وتصفير سجل التكاليف السابقة`
    });
    return historySnap.size;
  },

  /**
   * Tech Support action: Completely wipe a student's registration, archived cycle history,
   * task progress, subtask attachments, local draft, and enrolledAssignmentIds mirror
   * so the student starts completely fresh from scratch (Cycle 1, 0 previous choices).
   */
  async resetStudentRegistrationFromScratch(studentId, { studentName = '', skipAuditLog = false } = {}) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');

    // 1. Delete all archived cycle history documents under assignment_registrations/{studentId}/history
    try {
      const historySnap = await getDocs(collection(db, 'assignment_registrations', studentId, 'history'));
      if (!historySnap.empty) {
        await Promise.all(historySnap.docs.map(d => deleteDoc(d.ref)));
      }
    } catch (err) {
      console.warn('Reset from scratch history delete notice:', err);
      throw err;
    }

    // 2. Delete main registration document assignment_registrations/{studentId}
    await withTimeout(
      deleteDoc(doc(db, 'assignment_registrations', studentId)),
      WRITE_TIMEOUT_MS,
      'تعذّر محو سجل التسجيل بسبب مشكلة في الاتصال.'
    );

    // 3. Wipe all task completion progress & subtask attachments for this student
    await ProgressService.clearStudentProgressFromScratch(studentId);

    // 4. Reset mirrored enrolledAssignmentIds on users/{studentId}
    try {
      await UserService.resetStudentEnrollment(studentId);
    } catch (err) {
      console.warn('Reset user enrollment mirror notice:', err);
    }

    // 5. Clear local drafts and all registration caches for this student
    this.clearDraft(studentId);
    this._cacheStudentRegistration(studentId, null);
    const cachedAll = this.getCachedAllRegistrations();
    if (Object.prototype.hasOwnProperty.call(cachedAll, studentId)) {
      delete cachedAll[studentId];
      this._cacheAllRegistrations(cachedAll);
    }
    delete singleRegLastFetchedAt[studentId];
    allRegsLastFetchedAt = 0;

    window.dispatchEvent(new CustomEvent('assignment-registration-updated', {
      detail: { studentId, registration: null, resetFromScratch: true }
    }));
    window.dispatchEvent(new CustomEvent('assignment-registration-reopened', {
      detail: { studentId, isNewCycle: false, resetFromScratch: true }
    }));

    if (!skipAuditLog) {
      TechSupportService.logSupportAction({
        action: 'محو كامل والبدء من الصفر لطالب',
        targetStudentId: studentId,
        targetStudentName: studentName,
        details: 'حذف التسجيل والأرشيف والإنجاز والمرفقات'
      });
    }
    return true;
  },

  /**
   * Tech Support global danger-zone action: Completely wipe registrations, archived histories,
   * progress, attachments, and enrolledAssignmentIds for ALL students to start from scratch.
   */
  async resetAllStudentsFromScratch(students = [], registrationsMap = null, onProgress = null) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول بحساب الدعم الفني.');
    const mapObj = registrationsMap || await this.getAllRegistrations({ forceRefresh: true });
    const idSet = new Set([
      ...(students || []).map(s => s?.id).filter(Boolean),
      ...Object.keys(mapObj || {})
    ]);
    const ids = Array.from(idSet);
    let wipedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < ids.length; i++) {
      const sid = ids[i];
      try {
        await this.resetStudentRegistrationFromScratch(sid, { skipAuditLog: true });
        wipedCount++;
      } catch (err) {
        failedCount++;
        console.warn(`Global reset failed for ${sid}:`, err);
      }
      if (typeof onProgress === 'function') {
        try { onProgress({ done: i + 1, total: ids.length, wipedCount, failedCount }); } catch (_) {}
      }
    }

    TechSupportService.logSupportAction({
      action: 'حذف الأرشيف بالكامل والبدء من الصفر للجميع',
      details: `تمت إعادة ضبط ${wipedCount} طالب (فشل: ${failedCount})`
    });

    return { wipedCount, failedCount, total: ids.length };
  },

  /**
   * Legacy one-time automatic reset check (restricted to tech_support role now).
   */
  async runOneTimeBasilResetIfNeeded() {
    if (!auth.currentUser) return false;
    try {
      if (localStorage.getItem(BASIL_RESET_LOCAL_FLAG) === 'done') return false;
    } catch (_) {}

    const currentRole = String(window.App?.currentUser?.role || '').trim().toLowerCase();
    if (currentRole !== 'tech_support') return false;

    if (basilResetInFlight) return basilResetInFlight;

    const run = (async () => {
      try {
        const sentinelRef = doc(db, 'settings', BASIL_RESET_SENTINEL_ID);
        const sentinelSnap = await getDoc(sentinelRef);

        if (sentinelSnap.exists()) {
          try { localStorage.setItem(BASIL_RESET_LOCAL_FLAG, 'done'); } catch (_) {}
          return false;
        }
        return false;
      } catch (_) {
        return false;
      } finally {
        if (basilResetInFlight === run) basilResetInFlight = null;
      }
    })();

    basilResetInFlight = run;
    return run;
  }
};
