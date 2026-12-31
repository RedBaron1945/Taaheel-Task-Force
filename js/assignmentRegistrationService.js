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
  getDocs,
  deleteDoc,
  onSnapshot
} from './firebase.js';
import { AssignmentService } from './assignmentService.js';
import { UserService } from './userService.js';
import { ProgressService } from './progressService.js';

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

const BASIL_STUDENT_UID = 'tpNwAC13RsZs3RB7hfBRefwzedH2';
const BASIL_RESET_SENTINEL_ID = 'migration_reset_basil_v1';
const BASIL_RESET_LOCAL_FLAG = 'taheel_mig_reset_basil_v1';
const BASIL_RESET_AUTHORIZED_UIDS = ['O83e55HQuyajVh3Ji4FJltobyg63', 'tpNwAC13RsZs3RB7hfBRefwzedH2'];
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
      try {
        const snap = await getDoc(doc(db, 'assignment_registrations', studentId));
        singleRegLastFetchedAt[studentId] = Date.now();
        if (snap.exists()) {
          const data = { studentId: snap.id, ...snap.data() };
          this._cacheStudentRegistration(studentId, data);
          return data;
        }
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
        const snap = await getDocs(collection(db, 'assignment_registrations'));
        allRegsLastFetchedAt = Date.now();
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
        const reg = snap.exists() ? { studentId: snap.id, ...snap.data() } : null;
        singleRegLiveUid = studentId;
        singleRegLastFetchedAt[studentId] = Date.now();
        this._cacheStudentRegistration(studentId, reg);
        const nextHash = JSON.stringify(reg || null);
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
        const mapObj = {};
        snap.forEach(d => {
          mapObj[d.id] = { studentId: d.id, ...d.data() };
        });
        allRegsLiveSynced = true;
        allRegsLastFetchedAt = Date.now();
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
   * Evaluate a student's registration status:
   * - 'not_registered': no confirmed registration yet (or reopened by supervisor)
   * - 'missing_new_mandatory': confirmed registration exists, but supervisor added new mandatory assignment(s)
   * - 'registered': confirmed registration & has all current mandatory assignments
   */
  evaluateStudentState(allAssignments = [], config = null, registration = null) {
    const catalog = this.partitionCatalog(allAssignments);
    const requiredReadingListeningHours = this.getRequiredReadingListeningHours(config);
    const requiredMemHours = null;

    const hasDoc = Boolean(registration && typeof registration === 'object');
    const isReopened = Boolean(hasDoc && (registration.reopened === true || registration.status === 'reopened'));
    const isConfirmed = Boolean(hasDoc && registration.status === 'confirmed' && !isReopened);
    const previousAssignmentIds = Array.isArray(registration?.previousAssignmentIds)
      ? Array.from(new Set(registration.previousAssignmentIds.filter(Boolean)))
      : [];
    const previousMemorizationIds = Array.isArray(registration?.previousMemorizationIds)
      ? Array.from(new Set(registration.previousMemorizationIds.filter(Boolean)))
      : [];
    const cycleNumber = Number(registration?.cycleNumber) >= 1 ? Math.floor(Number(registration.cycleNumber)) : 1;
    const isNewCycle = Boolean(registration?.isNewCycle);

    if (!isConfirmed) {
      return {
        status: 'not_registered',
        statusLabel: 'لم يسجّل',
        isReopened,
        isNewCycle,
        cycleNumber,
        previousAssignmentIds,
        previousMemorizationIds,
        catalog,
        requiredReadingListeningHours,
        requiredMemHours,
        missingMandatory: catalog.mandatory,
        registration: hasDoc ? registration : null
      };
    }

    const registeredMandatoryIds = new Set(Array.isArray(registration.mandatoryIds) ? registration.mandatoryIds : []);
    const missingMandatory = catalog.mandatory.filter(m => !registeredMandatoryIds.has(m.id));

    if (missingMandatory.length > 0) {
      return {
        status: 'missing_new_mandatory',
        statusLabel: 'سجّلوا وينقصهم تكليف من المسار الإلزامي',
        isReopened: false,
        isNewCycle: false,
        cycleNumber,
        previousAssignmentIds,
        previousMemorizationIds,
        catalog,
        requiredReadingListeningHours,
        requiredMemHours,
        missingMandatory,
        registration
      };
    }

    return {
      status: 'registered',
      statusLabel: 'مكتمل',
      isReopened: false,
      isNewCycle: false,
      cycleNumber,
      previousAssignmentIds,
      previousMemorizationIds,
      catalog,
      requiredReadingListeningHours,
      requiredMemHours,
      missingMandatory: [],
      registration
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
      registeredAt: existingRegistration?.registeredAt && existingRegistration?.reopened !== true
        ? existingRegistration.registeredAt
        : nowIso,
      updatedAt: nowIso
    };

    // Confirmed server write to assignment_registrations/{uid}
    const writeRegistrationDoc = () => withTimeout(
      setDoc(doc(db, 'assignment_registrations', uid), payload),
      WRITE_TIMEOUT_MS,
      'انقطع الاتصال قبل تأكيد الحفظ في الخادم. اختياراتك محفوظة محلياً ويمكنك إعادة المحاولة الآن.'
    );

    try {
      await writeRegistrationDoc();
    } catch (err) {
      if (err?.code === 'permission-denied') {
        let retriedAndSucceeded = false;
        try {
          const userDocRef = doc(db, 'users', uid);
          const userSnap = await getDoc(userDocRef);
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
            await writeRegistrationDoc();
            retriedAndSucceeded = true;
          }
        } catch (_) {}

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
          throw new Error('تعذّر اعتماد التسجيل في الخادم بسبب صلاحيات الحفظ أو وجود تسجيل سابق مؤكد. يرجى تحديث الصفحة والمحاولة مجدداً (اختياراتك محفوظة محلياً).');
        }
      } else {
        throw err;
      }
    }

    // Save permanent per-cycle archive snapshot to assignment_registrations/{uid}/history/cycle_{cycleNumber}
    try {
      await this._writeCycleHistoryEntry(uid, payload, nowIso);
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
    this._cacheStudentRegistration(uid, payload);
    this.clearDraft(uid);
    window.dispatchEvent(new CustomEvent('assignment-registration-updated', { detail: payload }));
    return payload;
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
    if (!existingRegistration || existingRegistration.status !== 'confirmed') {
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
  async startNewCycleForStudent(studentId, existingSnapshot = null) {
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

    // Only archive & advance when the student actually confirmed their current cycle
    if (existing.status !== 'confirmed' || existing.reopened === true) {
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
    return true;
  },

  /**
   * Supervisor batch action: Archive every currently confirmed student registration
   * and open a brand-new registration cycle for all students.
   */
  async startNewCycleForAllStudents(registrationsMap = null) {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول كمشرف.');
    const mapObj = registrationsMap || await this.getAllRegistrations();
    const confirmedEntries = Object.entries(mapObj || {}).filter(
      ([, reg]) => reg && reg.status === 'confirmed' && reg.reopened !== true
    );

    let archivedCount = 0;
    for (const [studentId, reg] of confirmedEntries) {
      const ok = await this.startNewCycleForStudent(studentId, reg);
      if (ok) archivedCount++;
    }

    return { archivedCount, totalChecked: confirmedEntries.length };
  },

  /**
   * Supervisor action: reopen registration for a student
   * - archiveAsNewCycle = false (default): lets student edit their CURRENT cycle without locking current choices
   * - archiveAsNewCycle = true: archives current cycle into history & locks its choices as previously completed
   */
  async reopenRegistration(studentId, { archiveAsNewCycle = false } = {}) {
    if (archiveAsNewCycle) {
      return this.startNewCycleForStudent(studentId);
    }
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول كمشرف.');

    const nowIso = new Date().toISOString();
    const docRef = doc(db, 'assignment_registrations', studentId);
    const snap = await getDoc(docRef);

    if (snap.exists()) {
      const existing = snap.data();
      const updated = {
        ...existing,
        studentId,
        status: 'reopened',
        reopened: true,
        isNewCycle: false,
        reopenedAt: nowIso,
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

    // Clear mirrored enrolledAssignmentIds on users/{studentId}
    try {
      await UserService.resetStudentEnrollment(studentId);
    } catch (err) {
      console.warn('Reset user enrollment mirror notice:', err);
    }

    window.dispatchEvent(new CustomEvent('assignment-registration-reopened', { detail: { studentId, isNewCycle: false } }));
    return true;
  },

  /**
   * Supervisor action: Completely wipe a student's registration, archived cycle history,
   * task progress, subtask attachments, local draft, and enrolledAssignmentIds mirror
   * so the student starts completely fresh from scratch (Cycle 1, 0 previous choices).
   */
  async resetStudentRegistrationFromScratch(studentId) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول كمشرف.');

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
    return true;
  },

  /**
   * One-time automatic reset from scratch for student «بسيل خالد» (tpNwAC13RsZs3RB7hfBRefwzedH2)
   * Guarded by Firestore sentinel settings/migration_reset_basil_v1 + localStorage flag (0 reads after completion).
   */
  async runOneTimeBasilResetIfNeeded() {
    if (!auth.currentUser) return false;
    try {
      if (localStorage.getItem(BASIL_RESET_LOCAL_FLAG) === 'done') return false;
    } catch (_) {}

    const currentUid = auth.currentUser.uid;
    const currentEmail = String(auth.currentUser.email || '').trim().toLowerCase();
    const currentRole = String(window.App?.currentUser?.role || '').trim().toLowerCase();
    const isAuthorized =
      BASIL_RESET_AUTHORIZED_UIDS.includes(currentUid) ||
      currentEmail === 'bbrys005@gmail.com' ||
      currentRole === 'supervisor' ||
      currentRole === 'admin';
    if (!isAuthorized) return false;

    if (basilResetInFlight) return basilResetInFlight;

    const run = (async () => {
      try {
        const sentinelRef = doc(db, 'settings', BASIL_RESET_SENTINEL_ID);
        const sentinelSnap = await getDoc(sentinelRef);

        if (sentinelSnap.exists()) {
          // Already executed remotely on another session/device; clear any stale pre-reset local cache on this device
          const completedAt = String(sentinelSnap.data()?.completedAt || '');
          const cachedReg = this.getCachedStudentRegistration(BASIL_STUDENT_UID);
          const cachedTs = String(cachedReg?.updatedAt || cachedReg?.confirmedAt || '');
          if (cachedReg && (!completedAt || !cachedTs || cachedTs <= completedAt)) {
            this.clearDraft(BASIL_STUDENT_UID);
            this._cacheStudentRegistration(BASIL_STUDENT_UID, null);
            const cachedAll = this.getCachedAllRegistrations();
            if (Object.prototype.hasOwnProperty.call(cachedAll, BASIL_STUDENT_UID)) {
              delete cachedAll[BASIL_STUDENT_UID];
              this._cacheAllRegistrations(cachedAll);
            }
            delete singleRegLastFetchedAt[BASIL_STUDENT_UID];
          }
          try { localStorage.setItem(BASIL_RESET_LOCAL_FLAG, 'done'); } catch (_) {}
          return false;
        }

        await this.resetStudentRegistrationFromScratch(BASIL_STUDENT_UID);
        await setDoc(sentinelRef, {
          id: BASIL_RESET_SENTINEL_ID,
          studentId: BASIL_STUDENT_UID,
          executedBy: currentUid,
          completedAt: new Date().toISOString()
        });
        try { localStorage.setItem(BASIL_RESET_LOCAL_FLAG, 'done'); } catch (_) {}
        return true;
      } catch (err) {
        console.warn('runOneTimeBasilResetIfNeeded notice:', err);
        return false;
      } finally {
        if (basilResetInFlight === run) basilResetInFlight = null;
      }
    })();

    basilResetInFlight = run;
    return run;
  }
};
