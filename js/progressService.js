/**
 * Progress Service for Platform «مرحلة التأهيل»
 * Computes points, percentages, and handles student task completion.
 */

import { Storage, DELETED_STUDENT_UIDS, isDeletedStudent } from './storage.js';
import { AssignmentService } from './assignmentService.js';
import { UserService } from './userService.js';
import { Utils } from './utils.js';
import { db, auth, collection, doc, getDoc, setDoc, deleteDoc, getDocs, query, where, onSnapshot } from './firebase.js';

let progressLiveSynced = false;
let allProgressLastFetchedAt = 0;
let allProgressInFlight = null;
const studentProgressLastFetchedAt = {};
const studentProgressInFlight = {};
const PROGRESS_CACHE_TTL_MS = 60000;

// Lightweight index of which subtasks have an attached image (tiny ID strings only, synced via progress docs = 0 extra reads)
const ATTACHED_SUBTASK_IDS_STORAGE_KEY = 'taaheel_attached_subtask_ids_v1';
const loadLocalAttachedSubtaskIds = () => {
  try {
    const raw = localStorage.getItem(ATTACHED_SUBTASK_IDS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (_) {
    return {};
  }
};
const saveLocalAttachedSubtaskIds = (map) => {
  try {
    localStorage.setItem(ATTACHED_SUBTASK_IDS_STORAGE_KEY, JSON.stringify(map || {}));
  } catch (_) {}
};
let attachedSubtaskIdsByStudent = loadLocalAttachedSubtaskIds();

// Per-document in-memory cache for lazy-loaded subtask image attachments (fetched ONLY on user click, never stored in localStorage)
const attachmentByDocIdCache = {};
const attachmentInFlight = {};
const MAX_ATTACHMENT_DATA_URL_CHARS = 300000;
const MAX_ATTACHMENT_BYTES = 230000;

export const ProgressService = {
  /**
   * Get all progress mappings: { [studentId]: { [assignmentId]: [subtaskId, ...] } }
   * Reuses live snapshot cache (0 reads) when subscribeToProgress is active.
   */
  async getAllProgress({ forceRefresh = false } = {}) {
    const local = Storage.getProgress() || {};

    if (!forceRefresh && (progressLiveSynced || (allProgressLastFetchedAt > 0 && Date.now() - allProgressLastFetchedAt < PROGRESS_CACHE_TTL_MS))) {
      return local;
    }

    if (!auth.currentUser) return local;

    if (!forceRefresh && allProgressInFlight) {
      return allProgressInFlight;
    }

    const fetchRemote = async () => {
      try {
        const snapshot = await getDocs(collection(db, 'progress'));
        allProgressLastFetchedAt = Date.now();
        const remoteProgress = {};
        const remoteAttached = {};
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          if (data.studentId && data.assignmentId && !DELETED_STUDENT_UIDS.includes(data.studentId) && !isDeletedStudent(data.studentId)) {
            if (!remoteProgress[data.studentId]) remoteProgress[data.studentId] = {};
            remoteProgress[data.studentId][data.assignmentId] = data.completedSubtaskIds || [];
            if (Array.isArray(data.attachedSubtaskIds) && data.attachedSubtaskIds.length > 0) {
              if (!remoteAttached[data.studentId]) remoteAttached[data.studentId] = {};
              remoteAttached[data.studentId][data.assignmentId] = data.attachedSubtaskIds.filter(id => typeof id === 'string');
            }
          }
        });
        attachedSubtaskIdsByStudent = remoteAttached;
        saveLocalAttachedSubtaskIds(attachedSubtaskIdsByStudent);

        // Smart merge: never wipe out unsynced local student progress
        const merged = { ...remoteProgress };
        const currentLocal = Storage.getProgress() || {};
        for (const [sId, asgs] of Object.entries(currentLocal)) {
          if (!merged[sId] && !DELETED_STUDENT_UIDS.includes(sId) && !isDeletedStudent(sId)) {
            merged[sId] = asgs;
          }
        }
        Storage.saveProgress(merged);
        return merged;
      } catch (_) {
        return local;
      }
    };

    if (forceRefresh) {
      const runForce = fetchRemote()
        .catch(() => local)
        .finally(() => {
          if (allProgressInFlight === runForce) allProgressInFlight = null;
        });
      allProgressInFlight = runForce;
      return runForce;
    }

    const hasLocal = local && Object.keys(local).length > 0;
    const timeoutMs = hasLocal ? 500 : 1800;
    let timedOut = false;
    const remotePromise = fetchRemote().then((fresh) => {
      if (timedOut) {
        window.dispatchEvent(new CustomEvent('progress-updated', { detail: { synced: true } }));
      }
      return fresh;
    });
    const timeout = new Promise((resolve) => setTimeout(() => {
      timedOut = true;
      resolve(local);
    }, timeoutMs));

    const run = Promise.race([remotePromise, timeout])
      .catch(() => local)
      .finally(() => {
        if (allProgressInFlight === run) allProgressInFlight = null;
      });
    allProgressInFlight = run;
    return run;
  },

  /**
   * Get progress mappings for a single student using a scoped Firestore query
   */
  async getStudentProgress(studentId, { forceRefresh = false } = {}) {
    if (!studentId) return {};
    const local = Storage.getProgress() || {};
    const localStudent = local[studentId] || {};

    if (!forceRefresh && (progressLiveSynced || (studentProgressLastFetchedAt[studentId] && Date.now() - studentProgressLastFetchedAt[studentId] < PROGRESS_CACHE_TTL_MS))) {
      return localStudent;
    }

    if (!auth.currentUser) {
      return localStudent;
    }

    if (!forceRefresh && studentProgressInFlight[studentId]) {
      return studentProgressInFlight[studentId];
    }

    const fetchRemote = async () => {
      try {
        const q = query(collection(db, 'progress'), where('studentId', '==', studentId));
        const snapshot = await getDocs(q);
        studentProgressLastFetchedAt[studentId] = Date.now();
        const studentRemote = {};
        const studentRemoteAttached = {};
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          if (data.studentId === studentId && data.assignmentId) {
            studentRemote[data.assignmentId] = data.completedSubtaskIds || [];
            if (Array.isArray(data.attachedSubtaskIds) && data.attachedSubtaskIds.length > 0) {
              studentRemoteAttached[data.assignmentId] = data.attachedSubtaskIds.filter(id => typeof id === 'string');
            }
          }
        });
        attachedSubtaskIdsByStudent[studentId] = studentRemoteAttached;
        saveLocalAttachedSubtaskIds(attachedSubtaskIdsByStudent);

        const currentLocal = Storage.getProgress() || {};
        const mergedStudent = Object.keys(studentRemote).length > 0
          ? studentRemote
          : (currentLocal[studentId] || {});
        currentLocal[studentId] = mergedStudent;
        Storage.saveProgress(currentLocal);
        return mergedStudent;
      } catch (_) {
        return localStudent;
      }
    };

    const hasLocal = localStudent && Object.keys(localStudent).length > 0;
    const timeoutMs = hasLocal ? 300 : 1200;
    const timeout = new Promise((resolve) => setTimeout(() => resolve(localStudent), timeoutMs));

    const run = Promise.race([fetchRemote(), timeout])
      .catch(() => localStudent)
      .finally(() => {
        if (studentProgressInFlight[studentId] === run) delete studentProgressInFlight[studentId];
      });
    studentProgressInFlight[studentId] = run;
    return run;
  },

  /**
   * Save explicit list of completed subtasks for an assignment
   */
  async saveAssignmentSubtasks(studentId, assignmentId, completedIds) {
    const all = Storage.getProgress() || {};
    if (!all[studentId]) all[studentId] = {};
    const assignment = await AssignmentService.getAssignmentById(assignmentId).catch(() => null);
    const list = this._filterCompletedByRequiredImages(studentId, assignmentId, completedIds, assignment);
    all[studentId][assignmentId] = list;

    Storage.saveProgress(all);
    window.dispatchEvent(new CustomEvent('progress-updated', { detail: { studentId, assignmentId, list } }));

    const progressDocId = `${studentId}_${assignmentId}`;
    const attachedSubtaskIds = this._getAttachedSubtaskIds(studentId, assignmentId);
    const progressPayload = {
      id: progressDocId,
      studentId,
      assignmentId,
      completedSubtaskIds: list,
      updatedAt: new Date().toISOString()
    };
    if (attachedSubtaskIds.length > 0) {
      progressPayload.attachedSubtaskIds = attachedSubtaskIds;
    }
    setDoc(doc(db, 'progress', progressDocId), progressPayload).catch(err => {
      console.warn('Firestore progress write background notice:', err);
    });

    return list;
  },

  /**
   * Real-time subscription to progress changes in Firestore
   */
  subscribeToProgress(callback) {
    let unsubscribe = null;
    let lastProgressHash = '';

    try {
      unsubscribe = onSnapshot(collection(db, 'progress'), (snapshot) => {
        const remoteProgress = {};
        const remoteAttached = {};
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          if (data.studentId && data.assignmentId && !DELETED_STUDENT_UIDS.includes(data.studentId) && !isDeletedStudent(data.studentId)) {
            if (!remoteProgress[data.studentId]) remoteProgress[data.studentId] = {};
            remoteProgress[data.studentId][data.assignmentId] = data.completedSubtaskIds || [];
            if (Array.isArray(data.attachedSubtaskIds) && data.attachedSubtaskIds.length > 0) {
              if (!remoteAttached[data.studentId]) remoteAttached[data.studentId] = {};
              remoteAttached[data.studentId][data.assignmentId] = data.attachedSubtaskIds.filter(id => typeof id === 'string');
            }
          }
        });
        attachedSubtaskIdsByStudent = remoteAttached;
        saveLocalAttachedSubtaskIds(attachedSubtaskIdsByStudent);
        progressLiveSynced = true;
        allProgressLastFetchedAt = Date.now();

        const newHash = JSON.stringify(remoteProgress);
        if (newHash !== lastProgressHash) {
          lastProgressHash = newHash;
          Storage.saveProgress(remoteProgress);
          if (callback) callback(remoteProgress);
        }
      }, () => {
        // Handled silently
      });
    } catch (_) {
      // Handled silently
    }

    const handleLocalUpdate = () => {
      const progress = Storage.getProgress() || {};
      const newHash = JSON.stringify(progress);
      if (newHash !== lastProgressHash) {
        lastProgressHash = newHash;
        if (callback) callback(progress);
      }
    };
    window.addEventListener('progress-updated', handleLocalUpdate);

    return () => {
      progressLiveSynced = false;
      if (unsubscribe) unsubscribe();
      window.removeEventListener('progress-updated', handleLocalUpdate);
    };
  },

  /**
   * Calculate assignment-level statistics for a given assignment and student's completed subtask IDs
   */
  getAssignmentStats(assignment, completedSubtaskIds = []) {
    if (!assignment) {
      return {
        earnedPoints: 0,
        totalPoints: 0,
        totalSubtasks: 0,
        completedCount: 0,
        percentage: 0,
        isCompleted: false,
        isNotStarted: true,
        isExpired: false
      };
    }

    const subtasks = assignment.subtasks || [];
    const completedList = Array.isArray(completedSubtaskIds) ? completedSubtaskIds : [];
    let earnedPoints = 0;
    let completedCount = 0;

    subtasks.forEach(st => {
      if (completedList.includes(st.id)) {
        earnedPoints += Number(st.points) || 0;
        completedCount++;
      }
    });

    const totalPoints = Number(assignment.points) || subtasks.reduce((sum, s) => sum + (Number(s.points) || 0), 0);
    const totalSubtasks = subtasks.length;
    const percentage = totalPoints > 0 
      ? Math.round((earnedPoints / totalPoints) * 100) 
      : (totalSubtasks > 0 ? Math.round((completedCount / totalSubtasks) * 100) : 0);
    const isCompleted = totalSubtasks > 0 && completedCount === totalSubtasks;
    const isNotStarted = completedCount === 0;
    const isExpired = AssignmentService.isExpired(assignment);

    return {
      earnedPoints,
      totalPoints,
      totalSubtasks,
      completedCount,
      percentage,
      isCompleted,
      isNotStarted,
      isExpired
    };
  },

  /**
   * Calculate summary statistics for a student based strictly on their confirmed enrolled assignments
   * with 100 points distributed evenly across their chosen assignments.
   */
  async calculateStudentStats(studentId, assignments = null, studentObj = undefined, registration = null) {
    const rawAssignments = assignments || (await AssignmentService.getAllAssignments());
    let resolvedStudent = (studentObj && typeof studentObj === 'object') ? studentObj : null;
    if (!resolvedStudent) {
      resolvedStudent = await UserService.getUserById(studentId);
    }

    let resolvedReg = (registration && typeof registration === 'object') ? registration : null;
    if (!resolvedReg && studentId) {
      try {
        const singleRaw = localStorage.getItem('taheel_assignment_reg_doc_v2_' + studentId);
        if (singleRaw) {
          const parsed = JSON.parse(singleRaw);
          if (parsed && typeof parsed === 'object') resolvedReg = parsed;
        }
        if (!resolvedReg) {
          const allRaw = localStorage.getItem('taheel_assignment_regs_all_v2');
          if (allRaw) {
            const parsedAll = JSON.parse(allRaw);
            if (parsedAll && typeof parsedAll === 'object' && parsedAll[studentId]) {
              resolvedReg = parsedAll[studentId];
            }
          }
        }
      } catch (_) {}

      const hasLocalEnrolled = Array.isArray(resolvedStudent?.enrolledAssignmentIds) && resolvedStudent.enrolledAssignmentIds.length > 0;
      if (!resolvedReg && !hasLocalEnrolled && auth.currentUser) {
        try {
          const regSnap = await getDoc(doc(db, 'assignment_registrations', studentId));
          if (regSnap.exists()) {
            resolvedReg = { studentId: regSnap.id, ...regSnap.data() };
          }
        } catch (_) {}
      }
    }

    const allAssignments = AssignmentService.getStudentEffectiveAssignments(rawAssignments, resolvedStudent, resolvedReg);
    const studentProgress = await this.getStudentProgress(studentId);

    let totalEarnedPoints = 0;
    let totalMaxPoints = 0;
    let totalSubtasksAcrossAll = 0;
    let totalCompletedSubtasksAcrossAll = 0;
    let activeAssignmentsCount = 0;
    let completedAssignmentsCount = 0;
    let notStartedAssignmentsCount = 0;
    let expiredAssignmentsCount = 0;

    const assignmentDetails = [];

    for (const asg of allAssignments) {
      const isExpired = AssignmentService.isExpired(asg);
      const completedSubtaskIds = studentProgress[asg.id] || [];

      const stats = this.getAssignmentStats(asg, completedSubtaskIds);

      totalEarnedPoints += stats.earnedPoints;
      totalMaxPoints += stats.totalPoints;
      totalSubtasksAcrossAll += stats.totalSubtasks;
      totalCompletedSubtasksAcrossAll += stats.completedCount;

      if (asg.active !== false) {
        if (!isExpired) activeAssignmentsCount++;
        if (stats.isCompleted) completedAssignmentsCount++;
        else if (stats.isNotStarted) notStartedAssignmentsCount++;
      }

      if (isExpired) {
        expiredAssignmentsCount++;
      }

      assignmentDetails.push({
        assignment: asg,
        stats,
        earnedPoints: stats.earnedPoints,
        maxPoints: stats.totalPoints,
        percentage: stats.percentage,
        isCompleted: stats.isCompleted,
        isExpired: stats.isExpired,
        completedSubtaskIds,
        completedSubtasksCount: stats.completedCount,
        totalSubtasksCount: stats.totalSubtasks
      });
    }

    const overallPercentage = totalMaxPoints > 0 
      ? Math.round((totalEarnedPoints / totalMaxPoints) * 100) 
      : (totalSubtasksAcrossAll > 0 ? Math.round((totalCompletedSubtasksAcrossAll / totalSubtasksAcrossAll) * 100) : 0);

    return {
      totalEarnedPoints,
      totalMaxPoints: totalMaxPoints > 0 ? totalMaxPoints : (allAssignments.length === 0 ? 0 : 100),
      overallPercentage,
      totalSubtasksAcrossAll,
      totalCompletedSubtasksAcrossAll,
      activeAssignmentsCount,
      completedAssignmentsCount,
      notStartedAssignmentsCount,
      expiredAssignmentsCount,
      assignmentDetails
    };
  },

  /**
   * Alias for getStudentOverallStats
   */
  async getStudentOverallStats(studentId, assignments = null, studentObj = undefined, registration = null) {
    return this.calculateStudentStats(studentId, assignments, studentObj, registration);
  },

  // ============================================
  // Subtask Image Attachments (subtask_attachments)
  // ============================================

  /**
   * Build deterministic, rules-safe document ID matching ^[a-zA-Z0-9_\-]+$ (<= 128 chars)
   */
  buildAttachmentDocId(studentId, assignmentId, subtaskId) {
    const clean = (v) => String(v || '').replace(/[^a-zA-Z0-9_\-]/g, '_');
    const raw = `${clean(studentId)}_${clean(assignmentId)}_${clean(subtaskId)}`;
    return raw.slice(0, 128);
  },

  /**
   * Validate and compress a user-selected image file into a lightweight JPEG/WebP Data URL
   */
  async compressImageFile(file) {
    if (!file || !(file instanceof Blob)) {
      throw new Error('يرجى اختيار ملف صورة صالح.');
    }
    const rawType = String(file.type || '').toLowerCase();
    if (!rawType.startsWith('image/')) {
      throw new Error('الملف المختار ليس صورة. يرجى اختيار صورة (JPG أو PNG أو WebP).');
    }
    if (file.size > 15 * 1024 * 1024) {
      throw new Error('حجم الصورة كبير جداً (الحد الأقصى قبل الضغط 15 ميجابايت).');
    }

    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذّر قراءة ملف الصورة.'));
      reader.readAsDataURL(file);
    });

    const img = await new Promise((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('تعذّر فتح الصورة. تأكد من سلامة الملف أو جرّب صورة أخرى.'));
      imageEl.src = dataUrl;
    });

    const encodeAt = (maxDim, quality) => {
      let w = img.naturalWidth || img.width || 1;
      let h = img.naturalHeight || img.height || 1;
      if (w > maxDim || h > maxDim) {
        if (w >= h) {
          h = Math.max(1, Math.round((h * maxDim) / w));
          w = maxDim;
        } else {
          w = Math.max(1, Math.round((w * maxDim) / h));
          h = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    };

    const attempts = [
      [1100, 0.78],
      [960, 0.70],
      [820, 0.62],
      [680, 0.54],
      [540, 0.46]
    ];

    let finalDataUrl = '';
    let approxBytes = 0;
    for (const [dim, q] of attempts) {
      const candidate = encodeAt(dim, q);
      const base64Part = candidate.split(',')[1] || '';
      const bytes = Math.ceil((base64Part.length * 3) / 4);
      finalDataUrl = candidate;
      approxBytes = bytes;
      if (candidate.length <= MAX_ATTACHMENT_DATA_URL_CHARS && bytes <= MAX_ATTACHMENT_BYTES) {
        break;
      }
    }

    if (!finalDataUrl || finalDataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS || approxBytes > MAX_ATTACHMENT_BYTES) {
      throw new Error('تعذّر ضغط الصورة للحد المسموح. يرجى اختيار صورة أصغر حجماً.');
    }

    const safeName = String(file.name || 'image.jpg').trim().slice(0, 160);
    return {
      imageData: finalDataUrl,
      mimeType: 'image/jpeg',
      fileName: safeName,
      sizeBytes: Math.max(1, approxBytes)
    };
  },

  /**
   * Read locally-known attached subtask IDs for a student + assignment (0 Firestore reads)
   */
  _getAttachedSubtaskIds(studentId, assignmentId) {
    const list = attachedSubtaskIdsByStudent?.[studentId]?.[assignmentId];
    return Array.isArray(list) ? [...list] : [];
  },

  /**
   * Update local attachedSubtaskIds map and persist lightweight index to localStorage
   */
  _setAttachedSubtaskIds(studentId, assignmentId, ids) {
    const cleanIds = Array.from(new Set((Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && id.trim())));
    if (!attachedSubtaskIdsByStudent[studentId]) attachedSubtaskIdsByStudent[studentId] = {};
    if (cleanIds.length > 0) {
      attachedSubtaskIdsByStudent[studentId][assignmentId] = cleanIds;
    } else {
      delete attachedSubtaskIdsByStudent[studentId][assignmentId];
    }
    saveLocalAttachedSubtaskIds(attachedSubtaskIdsByStudent);
    return cleanIds;
  },

  /**
   * Return map { [assignmentId]: string[] } of subtask IDs that have an attached image.
   * Reuses progress data already fetched — causes ZERO reads on subtask_attachments!
   */
  async getStudentAttachedSubtaskIds(studentId, { forceRefresh = false } = {}) {
    if (!studentId) return {};
    if (forceRefresh || (!progressLiveSynced && !studentProgressLastFetchedAt[studentId])) {
      await this.getStudentProgress(studentId, { forceRefresh });
    }
    const map = attachedSubtaskIdsByStudent[studentId] || {};
    const copy = {};
    for (const [asgId, list] of Object.entries(map)) {
      if (Array.isArray(list) && list.length > 0) {
        copy[asgId] = [...list];
      }
    }
    return copy;
  },

  /**
   * Lazy-load a single subtask image attachment ONLY when the user clicks "عرض الصورة" / "معاينة".
   * Cached in memory for the session so repeated clicks incur 0 Firestore reads.
   */
  async getSubtaskAttachment(studentId, assignmentId, subtaskId, { forceRefresh = false } = {}) {
    if (!studentId || !assignmentId || !subtaskId) return null;
    const docId = this.buildAttachmentDocId(studentId, assignmentId, subtaskId);

    if (!forceRefresh && Object.prototype.hasOwnProperty.call(attachmentByDocIdCache, docId)) {
      return attachmentByDocIdCache[docId];
    }

    if (!auth.currentUser) {
      return attachmentByDocIdCache[docId] || null;
    }

    if (!forceRefresh && attachmentInFlight[docId]) {
      return attachmentInFlight[docId];
    }

    const run = (async () => {
      try {
        const snap = await getDoc(doc(db, 'subtask_attachments', docId));
        if (snap.exists()) {
          const data = snap.data();
          if (data && data.imageData) {
            attachmentByDocIdCache[docId] = data;
            return data;
          }
        }
        attachmentByDocIdCache[docId] = null;
        return null;
      } catch (err) {
        console.warn('Subtask attachment lazy fetch notice:', err);
        throw err;
      } finally {
        delete attachmentInFlight[docId];
      }
    })();

    attachmentInFlight[docId] = run;
    return run;
  },

  /**
   * Persist updated attachedSubtaskIds onto progress/{studentId}_{assignmentId}
   * so both student and supervisor UIs know a subtask has an image with 0 extra reads.
   */
  async _syncAttachedSubtaskIdsToProgress(studentId, assignmentId, nextAttachedIds, nowIso) {
    const progressDocId = `${studentId}_${assignmentId}`;
    const allProg = Storage.getProgress() || {};
    const completedSubtaskIds = Array.isArray(allProg[studentId]?.[assignmentId])
      ? [...allProg[studentId][assignmentId]]
      : [];
    const payload = {
      id: progressDocId,
      studentId: String(studentId),
      assignmentId: String(assignmentId),
      completedSubtaskIds,
      attachedSubtaskIds: nextAttachedIds,
      updatedAt: nowIso || new Date().toISOString()
    };
    try {
      await setDoc(doc(db, 'progress', progressDocId), payload);
    } catch (err) {
      console.warn('Progress attachedSubtaskIds sync notice:', err);
    }
  },

  /**
   * Upload/replace a compressed image attachment for a specific student subtask
   */
  async saveSubtaskAttachment({ studentId, assignmentId, subtaskId, file, student = null }) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('أنت غير متصل بالإنترنت حالياً. يرجى المحاولة عند عودة الاتصال.');
    }
    if (!auth.currentUser) {
      throw new Error('يرجى تسجيل الدخول أولاً لإرفاق الصورة.');
    }
    const assignment = await AssignmentService.getAssignmentById(assignmentId);
    if (!assignment) throw new Error('التكليف غير موجود.');
    if (AssignmentService.isExpired(assignment)) {
      throw new Error('عذراً، انتهى وقت تسليم هذا التكليف ولا يمكن إرفاق صور جديدة.');
    }

    const compressed = await this.compressImageFile(file);
    const nowIso = new Date().toISOString();
    const docId = this.buildAttachmentDocId(studentId, assignmentId, subtaskId);
    const payload = {
      id: docId,
      studentId: String(studentId),
      assignmentId: String(assignmentId),
      subtaskId: String(subtaskId),
      imageData: compressed.imageData,
      mimeType: compressed.mimeType,
      fileName: compressed.fileName,
      sizeBytes: compressed.sizeBytes,
      uploadedAt: nowIso,
      updatedAt: nowIso
    };

    try {
      await setDoc(doc(db, 'subtask_attachments', docId), payload);
    } catch (writeErr) {
      if (writeErr?.code === 'permission-denied' && auth.currentUser?.uid === studentId) {
        try {
          await setDoc(doc(db, 'users', studentId), {
            id: studentId,
            name: String(student?.name || auth.currentUser?.displayName || 'طالب').trim().slice(0, 120),
            email: String(student?.email || auth.currentUser?.email || '').trim().slice(0, 120),
            role: 'student',
            mahadId: String(student?.mahadId || '').trim().slice(0, 80),
            mahadName: String(student?.mahadName || '').trim().slice(0, 120),
            updatedAt: nowIso
          }, { merge: true });
          await setDoc(doc(db, 'subtask_attachments', docId), payload);
        } catch (retryErr) {
          console.error('Subtask attachment retry failed:', retryErr);
          throw new Error('تعذّر حفظ الصورة في الخادم بسبب الصلاحيات. يرجى إعادة تسجيل الدخول والمحاولة.');
        }
      } else {
        console.error('Subtask attachment save error:', writeErr);
        throw new Error('تعذّر حفظ الصورة في الخادم، يرجى إعادة المحاولة.');
      }
    }

    attachmentByDocIdCache[docId] = payload;
    const currentAttached = this._getAttachedSubtaskIds(studentId, assignmentId);
    const nextAttached = this._setAttachedSubtaskIds(studentId, assignmentId, [...currentAttached, String(subtaskId)]);
    await this._syncAttachedSubtaskIdsToProgress(studentId, assignmentId, nextAttached, nowIso);

    window.dispatchEvent(new CustomEvent('subtask-attachments-updated', {
      detail: { studentId, assignmentId, subtaskId, attachment: payload }
    }));

    return payload;
  },

  /**
   * Delete a student's subtask image attachment
   */
  async deleteSubtaskAttachment({ studentId, assignmentId, subtaskId }) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('أنت غير متصل بالإنترنت حالياً.');
    }
    if (!auth.currentUser) {
      throw new Error('يرجى تسجيل الدخول أولاً.');
    }
    const assignment = await AssignmentService.getAssignmentById(assignmentId);
    if (assignment && AssignmentService.isExpired(assignment) && auth.currentUser.uid === studentId) {
      throw new Error('عذراً، انتهى وقت تسليم هذا التكليف.');
    }

    const docId = this.buildAttachmentDocId(studentId, assignmentId, subtaskId);
    await deleteDoc(doc(db, 'subtask_attachments', docId));

    delete attachmentByDocIdCache[docId];
    const currentAttached = this._getAttachedSubtaskIds(studentId, assignmentId);
    const nextAttached = this._setAttachedSubtaskIds(
      studentId,
      assignmentId,
      currentAttached.filter(id => id !== String(subtaskId))
    );

    // If this subtask requires an image, also revoke its completion (and any subsequent steps)
    const allProg = Storage.getProgress() || {};
    const existingCompleted = Array.isArray(allProg[studentId]?.[assignmentId])
      ? [...allProg[studentId][assignmentId]]
      : [];
    const filteredCompleted = this._filterCompletedByRequiredImages(studentId, assignmentId, existingCompleted, assignment);
    if (filteredCompleted.length !== existingCompleted.length) {
      if (!allProg[studentId]) allProg[studentId] = {};
      allProg[studentId][assignmentId] = filteredCompleted;
      Storage.saveProgress(allProg);
      window.dispatchEvent(new CustomEvent('progress-updated', {
        detail: { studentId, assignmentId, list: filteredCompleted }
      }));
    }

    await this._syncAttachedSubtaskIdsToProgress(studentId, assignmentId, nextAttached, new Date().toISOString());

    window.dispatchEvent(new CustomEvent('subtask-attachments-updated', {
      detail: { studentId, assignmentId, subtaskId, attachment: null }
    }));
  },

  /**
   * Completely wipe all task progress and subtask image attachments for a student
   * (both in Firestore and local caches) for a clean from-scratch reset.
   */
  async clearStudentProgressFromScratch(studentId) {
    if (!studentId) return;

    if (auth.currentUser) {
      try {
        const progSnap = await getDocs(query(collection(db, 'progress'), where('studentId', '==', studentId)));
        await Promise.all(progSnap.docs.map(d => deleteDoc(d.ref)));
      } catch (err) {
        console.warn('clearStudentProgressFromScratch progress delete notice:', err);
        throw err;
      }

      try {
        const attSnap = await getDocs(query(collection(db, 'subtask_attachments'), where('studentId', '==', studentId)));
        await Promise.all(attSnap.docs.map(d => deleteDoc(d.ref)));
      } catch (err) {
        console.warn('clearStudentProgressFromScratch attachments delete notice:', err);
      }
    }

    const local = Storage.getProgress() || {};
    if (Object.prototype.hasOwnProperty.call(local, studentId)) {
      delete local[studentId];
      Storage.saveProgress(local);
    }

    if (Object.prototype.hasOwnProperty.call(attachedSubtaskIdsByStudent, studentId)) {
      delete attachedSubtaskIdsByStudent[studentId];
      saveLocalAttachedSubtaskIds(attachedSubtaskIdsByStudent);
    }

    const prefix = `${studentId}__`;
    Object.keys(attachmentByDocIdCache).forEach(key => {
      if (key.startsWith(prefix)) delete attachmentByDocIdCache[key];
    });

    delete studentProgressLastFetchedAt[studentId];
    allProgressLastFetchedAt = 0;

    window.dispatchEvent(new CustomEvent('progress-updated', {
      detail: { studentId, cleared: true }
    }));
  },

  /**
   * Open a clean full-screen image lightbox preview modal (shared between student & supervisor)
   */
  openImageLightbox({ imageData, title = 'معاينة الصورة المرفقة', subtitle = '', fileName = 'attachment.jpg' }) {
    if (!imageData || !/^data:image\/(jpeg|png|webp);base64,/.test(imageData)) return;

    const existing = document.getElementById('subtask-image-lightbox');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'subtask-image-lightbox';
    overlay.className = 'fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6 bg-slate-950/85 backdrop-blur-xs';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    overlay.innerHTML = `
      <div class="relative w-full max-w-3xl max-h-[92vh] bg-white rounded-2xl overflow-hidden shadow-2xl border border-slate-700/40 flex flex-col">
        <div class="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div class="min-w-0">
            <div class="text-xs sm:text-sm font-black truncate">${Utils.escapeHtml(title)}</div>
            ${subtitle ? `<div class="text-[11px] text-slate-300 truncate mt-0.5">${Utils.escapeHtml(subtitle)}</div>` : ''}
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <a id="subtask-lightbox-download" download="${Utils.escapeHtml(fileName)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/>
              </svg>
              <span>حفظ</span>
            </a>
            <button type="button" id="subtask-lightbox-close" aria-label="إغلاق" class="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center font-bold text-lg cursor-pointer transition-colors">&times;</button>
          </div>
        </div>
        <div class="flex-1 overflow-auto bg-slate-950/95 p-3 sm:p-5 flex items-center justify-center">
          <img id="subtask-lightbox-img" alt="${Utils.escapeHtml(title)}" class="max-w-full max-h-[76vh] w-auto h-auto object-contain rounded-lg shadow-lg" />
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    const imgEl = overlay.querySelector('#subtask-lightbox-img');
    const dlEl = overlay.querySelector('#subtask-lightbox-download');
    if (imgEl) imgEl.src = imageData;
    if (dlEl) dlEl.href = imageData;

    const close = () => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    overlay.querySelector('#subtask-lightbox-close')?.addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
  }
};
