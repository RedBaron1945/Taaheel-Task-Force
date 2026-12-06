/**
 * Assignment Service for Platform «مرحلة التأهيل»
 * Manages assignments and their subtasks with full Cloud Firestore real-time synchronization.
 */

import { Storage } from './storage.js';
import { Utils } from './utils.js';
import { NotificationService } from './notificationService.js';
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

let assignmentsUnsubscribe = null;

export const AssignmentService = {
  DEFAULT_TYPES: ['مسموع', 'مقروء', 'محفوظ', 'مسموع 2', 'مقروء 2', 'محفوظ 2', 'عام'],

  /**
   * Canonical type label for an assignment (e.g. مسموع / مقروء / محفوظ)
   */
  getAssignmentType(asg) {
    const raw = String(asg?.assignmentType || '').trim();
    return raw || 'عام';
  },

  /**
   * Canonical level label for an assignment ('-' when left blank)
   */
  getAssignmentLevel(asg) {
    const raw = String(asg?.level || '').trim();
    return raw || '-';
  },

  /**
   * Check whether an assignment is published and visible to students
   */
  isPublished(asg) {
    if (!asg) return false;
    return asg.published !== false && asg.active !== false;
  },

  /**
   * Check whether an assignment is an unpublished draft
   */
  isDraft(asg) {
    return Boolean(asg && asg.published === false);
  },

  /**
   * Consistent sorting for assignments table
   */
  sortAssignments(list = []) {
    return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
      const ordA = Number.isFinite(Number(a?.order)) ? Number(a.order) : 9999;
      const ordB = Number.isFinite(Number(b?.order)) ? Number(b.order) : 9999;
      if (ordA !== ordB) return ordA - ordB;
      const dateCmp = String(a?.startDate || '').localeCompare(String(b?.startDate || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a?.id || '').localeCompare(String(b?.id || ''));
    });
  },

  /**
   * Return only published & active assignments sorted for the student registration table
   */
  getPublishedAssignments(assignments = []) {
    return this.sortAssignments((Array.isArray(assignments) ? assignments : []).filter(a => this.isPublished(a)));
  },

  /**
   * Return ordered list of distinct assignment types present in a list
   */
  getDistinctTypes(assignments = []) {
    const seen = new Set();
    const types = [];
    for (const asg of (Array.isArray(assignments) ? assignments : [])) {
      const t = this.getAssignmentType(asg);
      if (!seen.has(t)) {
        seen.add(t);
        types.push(t);
      }
    }
    return types;
  },

  /**
   * Distribute a total budget (100 points) evenly across a list of assignments
   * and evenly across each assignment's subtasks. Returns cloned objects.
   */
  distributePointsAcrossList(assignmentsList = [], totalBudget = 100) {
    const list = Array.isArray(assignmentsList) ? assignmentsList.filter(Boolean) : [];
    const count = list.length;
    if (count === 0) return [];
    const base = Math.floor(totalBudget / count);
    const remainder = totalBudget % count;

    return list.map((asg, idx) => {
      const allocatedPoints = base + (idx < remainder ? 1 : 0);
      const subtasks = Array.isArray(asg.subtasks) && asg.subtasks.length > 0
        ? this.distributeSubtaskPoints(asg.subtasks, allocatedPoints)
        : [{ id: `sub_${asg.id}_1`, title: asg.title || 'إنجاز التكليف', points: allocatedPoints }];
      return {
        ...asg,
        points: allocatedPoints,
        subtasks
      };
    });
  },

  /**
   * Compute balanced base points by distinct type so picking 1 assignment of each type sums to 100
   */
  applyTypeBalancedPoints(assignments = []) {
    const list = Array.isArray(assignments) ? assignments : [];
    if (list.length === 0) return list;
    const distinctTypes = this.getDistinctTypes(list);
    const typeCount = Math.max(distinctTypes.length, 1);
    const base = Math.floor(100 / typeCount);
    const remainder = 100 % typeCount;
    const typePointsMap = new Map();
    distinctTypes.forEach((t, idx) => {
      typePointsMap.set(t, base + (idx < remainder ? 1 : 0));
    });

    return list.map(asg => {
      const t = this.getAssignmentType(asg);
      const pts = typePointsMap.get(t) ?? base;
      const subtasks = Array.isArray(asg.subtasks) && asg.subtasks.length > 0
        ? this.distributeSubtaskPoints(asg.subtasks, pts)
        : [{ id: `sub_${asg.id}_1`, title: asg.title || 'إنجاز التكليف', points: pts }];
      return {
        ...asg,
        points: pts,
        subtasks
      };
    });
  },

  /**
   * Check whether a student is enrolled in a specific assignment ID
   */
  isStudentEnrolledIn(student, assignmentId) {
    if (!student || !assignmentId) return false;
    return Array.isArray(student.enrolledAssignmentIds) && student.enrolledAssignmentIds.includes(assignmentId);
  },

  /**
   * Evaluate a student's course-registration status against all assignments
   */
  getStudentRegistrationStatus(allAssignments = [], student = null) {
    const published = this.getPublishedAssignments(allAssignments);
    const availableTypes = this.getDistinctTypes(published);
    const publishedMap = new Map(published.map(a => [a.id, a]));

    const rawEnrolled = Array.isArray(student?.enrolledAssignmentIds) ? student.enrolledAssignmentIds : [];
    // Keep only enrolled IDs that still exist among published assignments (preserving type order)
    const validEnrolled = [];
    const seenIds = new Set();
    for (const id of rawEnrolled) {
      if (publishedMap.has(id) && !seenIds.has(id)) {
        seenIds.add(id);
        validEnrolled.push(publishedMap.get(id));
      }
    }

    // Sort enrolled assignments consistently by availableTypes order
    const typeIndexMap = new Map(availableTypes.map((t, i) => [t, i]));
    validEnrolled.sort((a, b) => {
      const idxA = typeIndexMap.get(this.getAssignmentType(a)) ?? 999;
      const idxB = typeIndexMap.get(this.getAssignmentType(b)) ?? 999;
      return idxA - idxB;
    });

    const enrolledIds = validEnrolled.map(a => a.id);
    const enrolledTypes = new Set(validEnrolled.map(a => this.getAssignmentType(a)));
    const missingTypes = availableTypes.filter(t => !enrolledTypes.has(t));
    const enrolledAssignments = this.distributePointsAcrossList(validEnrolled, 100);

    let status = 'registered';
    if (published.length === 0) {
      status = 'empty';
    } else if (enrolledIds.length === 0) {
      status = 'needs_registration';
    } else if (missingTypes.length > 0) {
      status = 'needs_completion';
    }

    return {
      status,
      published,
      availableTypes,
      enrolledIds,
      enrolledAssignments,
      enrolledTypes,
      missingTypes
    };
  },

  /**
   * Get the effective list of assignments for a student with 100 points evenly distributed
   * across their confirmed enrolled assignments and subtasks.
   */
  getStudentEffectiveAssignments(allAssignments = [], student = null) {
    if (!student || !Array.isArray(student.enrolledAssignmentIds) || student.enrolledAssignmentIds.length === 0) {
      return [];
    }
    const published = this.getPublishedAssignments(allAssignments);
    const availableTypes = this.getDistinctTypes(published);
    const typeIndexMap = new Map(availableTypes.map((t, i) => [t, i]));
    const allMap = new Map((Array.isArray(allAssignments) ? allAssignments : []).map(a => [a.id, a]));

    const matched = [];
    const seen = new Set();
    for (const id of student.enrolledAssignmentIds) {
      const asg = allMap.get(id);
      if (asg && !seen.has(id) && !this.isDraft(asg)) {
        seen.add(id);
        matched.push(asg);
      }
    }

    matched.sort((a, b) => {
      const idxA = typeIndexMap.get(this.getAssignmentType(a)) ?? 999;
      const idxB = typeIndexMap.get(this.getAssignmentType(b)) ?? 999;
      return idxA - idxB;
    });

    return this.distributePointsAcrossList(matched, 100);
  },

  /**
   * Build Map<assignmentId, Array<student>> for supervisor enrollment counts & inspection
   */
  getEnrollmentMap(students = [], assignments = []) {
    const map = new Map();
    (Array.isArray(assignments) ? assignments : []).forEach(a => {
      if (a?.id) map.set(a.id, []);
    });
    (Array.isArray(students) ? students : []).forEach(st => {
      if (!st || !Array.isArray(st.enrolledAssignmentIds)) return;
      const seen = new Set();
      st.enrolledAssignmentIds.forEach(asgId => {
        if (!asgId || seen.has(asgId)) return;
        seen.add(asgId);
        if (!map.has(asgId)) map.set(asgId, []);
        map.get(asgId).push(st);
      });
    });
    return map;
  },

  /**
   * Get all assignments with Cloud Firestore synchronization.
   * Employs Fast-Timeout Race for slow internet: returns local cache in <= 1200ms
   */
  async getAllAssignments() {
    const local = Storage.getAssignments() || [];

    const fetchRemote = async () => {
      const snapshot = await getDocs(collection(db, 'assignments'));
      if (!snapshot.empty) {
        const remoteAssignments = [];
        snapshot.forEach(docSnap => {
          remoteAssignments.push({ id: docSnap.id, ...docSnap.data() });
        });

        const sorted = this.sortAssignments(remoteAssignments);
        Storage.saveAssignments(sorted);
        return sorted;
      }
      // Firestore collection is genuinely empty: mirror empty list locally so deleted assignments never return
      Storage.saveAssignments([]);
      return [];
    };

    const timeoutMs = (local && local.length > 0) ? 800 : 2500;
    const timeout = new Promise((resolve) => setTimeout(() => resolve(this.sortAssignments(local)), timeoutMs));

    try {
      return await Promise.race([fetchRemote(), timeout]);
    } catch (_) {
      return this.sortAssignments(local);
    }
  },

  /**
   * Get assignment by ID
   */
  async getAssignmentById(id) {
    const assignments = await this.getAllAssignments();
    return assignments.find(a => a.id === id) || null;
  },

  /**
   * Check if assignment is expired based on endDate
   */
  isExpired(assignment) {
    if (!assignment || !assignment.endDate) return false;
    return Utils.isDatePast(assignment.endDate);
  },

  /**
   * Persist unified schedule dates locally & in Firestore settings/schedule
   */
  async saveUnifiedScheduleSettings(startDate, endDate) {
    if (!startDate && !endDate) return;
    Storage.saveUnifiedSchedule({ startDate, endDate });
    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'settings', 'schedule'), {
          id: 'schedule',
          startDate: String(startDate || ''),
          endDate: String(endDate || ''),
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn('Save unified schedule settings notice:', err);
      }
    }
  },

  /**
   * Get the unified schedule dates (prioritizing persisted schedule settings, then assignments, then default)
   */
  async getUnifiedDates() {
    const cached = Storage.getUnifiedSchedule();
    if (auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, 'settings', 'schedule'));
        if (snap.exists()) {
          const data = snap.data() || {};
          if (data.startDate && data.endDate) {
            Storage.saveUnifiedSchedule({ startDate: data.startDate, endDate: data.endDate });
            return { startDate: data.startDate, endDate: data.endDate };
          }
        }
      } catch (_) {
        // Non-supervisor accounts or offline fallback cleanly to cached/assignments
      }
    }

    if (cached?.startDate && cached?.endDate) {
      return cached;
    }

    const assignments = await this.getAllAssignments();
    if (assignments.length > 0) {
      const startDate = assignments[0].startDate || '2026-09-01';
      const endDate = assignments[0].endDate || '2026-10-30';
      Storage.saveUnifiedSchedule({ startDate, endDate });
      return { startDate, endDate };
    }
    return {
      startDate: '2026-09-01',
      endDate: '2026-10-30'
    };
  },

  /**
   * Update and unify the start and end dates across all system assignments and settings
   */
  async updateUnifiedDates(startDate, endDate) {
    if (!startDate || !endDate) {
      throw new Error('يرجى تحديد تاريخي البداية والنهاية.');
    }
    if (startDate > endDate) {
      throw new Error('تاريخ البداية يجب أن يكون قبل تاريخ النهاية.');
    }

    await this.saveUnifiedScheduleSettings(startDate, endDate);

    const assignments = await this.getAllAssignments();
    assignments.forEach(asg => {
      asg.startDate = startDate;
      asg.endDate = endDate;
    });

    Storage.saveAssignments(assignments);
    if (assignments.length > 0) {
      await this.syncAssignmentsToFirestore(assignments);
    }

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return { startDate, endDate, updatedCount: assignments.length };
  },

  /**
   * Publish the supervisor's assignments table to students with the unified schedule
   * and evenly balanced type points (summing to 100 across distinct types).
   */
  async publishCatalogToStudents(startDate, endDate, sender = null) {
    if (!startDate || !endDate) {
      throw new Error('يرجى تحديد تاريخي البداية والنهاية للموعد الموحّد قبل النشر.');
    }
    if (startDate > endDate) {
      throw new Error('تاريخ البداية يجب أن يكون قبل تاريخ النهاية.');
    }

    await this.saveUnifiedScheduleSettings(startDate, endDate);

    const existing = await this.getAllAssignments();
    if (existing.length === 0) {
      throw new Error('أضف تكليفاً واحداً على الأقل في الجدول قبل النشر للطلاب.');
    }

    const newlyPublished = existing.filter(a => this.isDraft(a));
    const prepared = existing.map((asg, idx) => ({
      ...asg,
      assignmentType: this.getAssignmentType(asg),
      level: String(asg.level || '').trim(),
      startDate,
      endDate,
      published: true,
      active: asg.published === false ? true : (asg.active !== false),
      order: Number.isFinite(Number(asg.order)) ? Number(asg.order) : (idx + 1)
    }));

    const balanced = this.applyTypeBalancedPoints(prepared);
    Storage.saveAssignments(balanced);
    await this.syncAssignmentsToFirestore(balanced);

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: balanced }));

    const publishedActive = balanced.filter(a => this.isPublished(a));
    const notificationResult = await NotificationService.triggerCatalogPublishedNotification(
      publishedActive,
      sender,
      newlyPublished
    ).catch(() => ({ sent: false, reason: 'error' }));

    return {
      assignments: balanced,
      publishedCount: publishedActive.length,
      typesCount: this.getDistinctTypes(publishedActive).length,
      notificationResult
    };
  },

  /**
   * Distribute a total amount of points evenly among subtasks of an assignment
   */
  distributeSubtaskPoints(subtasks, totalPoints) {
    if (!subtasks || subtasks.length === 0) return [];
    const count = subtasks.length;
    const base = Math.floor(totalPoints / count);
    const remainder = totalPoints % count;

    return subtasks.map((st, idx) => ({
      ...st,
      points: base + (idx < remainder ? 1 : 0)
    }));
  },

  /**
   * Clean payload strictly matching firestore.rules isValidAssignment keys
   */
  buildFirestorePayload(asg) {
    return {
      id: String(asg.id),
      title: String(asg.title || '').trim(),
      assignmentType: this.getAssignmentType(asg),
      level: String(asg.level || '').trim(),
      published: asg.published !== false,
      order: Number.isFinite(Number(asg.order)) ? Number(asg.order) : 0,
      description: String(asg.description || '').trim(),
      sourceType: String(asg.sourceType || (asg.sourceUrl ? 'link' : 'none')),
      sourceUrl: String(asg.sourceUrl || '').trim(),
      startDate: String(asg.startDate || ''),
      endDate: String(asg.endDate || ''),
      points: Math.max(0, Number(asg.points) || 0),
      active: asg.active !== false,
      subtasks: Array.isArray(asg.subtasks) ? asg.subtasks : [],
      updatedAt: new Date().toISOString()
    };
  },

  /**
   * Helper to write an array of assignments to Firestore in parallel
   */
  async syncAssignmentsToFirestore(assignments) {
    if (!auth.currentUser || !assignments || assignments.length === 0) return;
    try {
      const promises = assignments.map(asg => {
        return setDoc(doc(db, 'assignments', asg.id), this.buildFirestorePayload(asg));
      });
      await Promise.all(promises);
    } catch (err) {
      console.warn('Firestore assignments batch sync notice:', err);
    }
  },

  /**
   * Create a new assignment (defaults to unpublished draft in table until supervisor clicks «نشر للطلاب»)
   */
  async createAssignment(data, autoDistribute = true) {
    const assignments = await this.getAllAssignments();
    const newId = 'asg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    const unified = await this.getUnifiedDates();

    const cleanTitle = String(data.title || '').trim();
    if (!cleanTitle) throw new Error('يرجى إدخال اسم التكليف.');
    const cleanType = String(data.assignmentType || '').trim();
    if (!cleanType) throw new Error('يرجى إدخال نوع التكليف (مثال: مسموع، مقروء، محفوظ).');
    const cleanLevel = String(data.level || '').trim();

    let subtasks = (Array.isArray(data.subtasks) ? data.subtasks : [])
      .filter(st => st && String(st.title || '').trim())
      .map((st, idx) => ({
        id: st.id || `sub_${newId}_${idx + 1}`,
        title: String(st.title).trim(),
        points: Number(st.points) || 0
      }));

    if (subtasks.length === 0) {
      subtasks = [{
        id: `sub_${newId}_1`,
        title: `إنجاز ${cleanTitle}`,
        points: 100
      }];
    }

    const maxOrder = assignments.reduce((max, a) => Math.max(max, Number(a.order) || 0), 0);
    const isPublishedNow = data.published === true;

    const newAssignment = {
      id: newId,
      title: cleanTitle,
      assignmentType: cleanType,
      level: cleanLevel,
      published: isPublishedNow,
      order: Number.isFinite(Number(data.order)) ? Number(data.order) : (maxOrder + 1),
      description: String(data.description || '').trim(),
      sourceType: data.sourceType || (data.sourceUrl ? 'link' : 'none'),
      sourceUrl: String(data.sourceUrl || '').trim(),
      startDate: data.startDate || unified.startDate,
      endDate: data.endDate || unified.endDate,
      points: Number(data.points) || 100,
      active: data.active !== false,
      subtasks
    };

    const nextList = [...assignments, newAssignment];
    const finalList = autoDistribute ? this.applyTypeBalancedPoints(nextList) : nextList;
    Storage.saveAssignments(finalList);

    if (auth.currentUser) {
      if (autoDistribute) {
        await this.syncAssignmentsToFirestore(finalList);
      } else {
        try {
          await setDoc(doc(db, 'assignments', newId), this.buildFirestorePayload(newAssignment));
        } catch (err) {
          console.warn('Firestore assignment create notice:', err);
        }
      }
    }

    const saved = finalList.find(a => a.id === newId) || newAssignment;
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: finalList }));

    if (saved.published !== false && saved.active !== false) {
      NotificationService.triggerNewAssignmentNotification(saved).catch(() => {});
    }
    return saved;
  },

  /**
   * Update an existing assignment
   */
  async updateAssignment(id, data) {
    const assignments = await this.getAllAssignments();
    const index = assignments.findIndex(a => a.id === id);
    if (index === -1) throw new Error('التكليف غير موجود');

    const cleanTitle = String(data.title || '').trim();
    if (!cleanTitle) throw new Error('يرجى إدخال اسم التكليف.');
    const cleanType = String(data.assignmentType !== undefined ? data.assignmentType : assignments[index].assignmentType || '').trim() || 'عام';
    const cleanLevel = String(data.level !== undefined ? data.level : (assignments[index].level || '')).trim();

    let subtasks = (Array.isArray(data.subtasks) ? data.subtasks : (assignments[index].subtasks || []))
      .filter(st => st && String(st.title || '').trim())
      .map((st, idx) => ({
        id: st.id || `sub_${id}_${idx + 1}`,
        title: String(st.title).trim(),
        points: Number(st.points) || 0
      }));

    if (subtasks.length === 0) {
      subtasks = [{ id: `sub_${id}_1`, title: `إنجاز ${cleanTitle}`, points: 100 }];
    }

    assignments[index] = {
      ...assignments[index],
      title: cleanTitle,
      assignmentType: cleanType,
      level: cleanLevel,
      published: data.published !== undefined ? Boolean(data.published) : (assignments[index].published !== false),
      order: Number.isFinite(Number(data.order)) ? Number(data.order) : (Number(assignments[index].order) || (index + 1)),
      description: String(data.description !== undefined ? data.description : (assignments[index].description || '')).trim(),
      sourceType: data.sourceType || (data.sourceUrl ? 'link' : 'none'),
      sourceUrl: String(data.sourceUrl !== undefined ? data.sourceUrl : (assignments[index].sourceUrl || '')).trim(),
      startDate: data.startDate || assignments[index].startDate,
      endDate: data.endDate || assignments[index].endDate,
      points: Number(data.points) || assignments[index].points || 100,
      active: data.active !== undefined ? Boolean(data.active) : (assignments[index].active !== false),
      subtasks
    };

    const balanced = this.applyTypeBalancedPoints(assignments);
    Storage.saveAssignments(balanced);
    await this.syncAssignmentsToFirestore(balanced);

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: balanced }));
    return balanced[index];
  },

  /**
   * Delete assignment by ID and rebalance type points
   */
  async deleteAssignment(id, autoDistribute = true) {
    let assignments = await this.getAllAssignments();
    assignments = assignments.filter(a => a.id !== id);
    const finalList = (autoDistribute && assignments.length > 0)
      ? this.applyTypeBalancedPoints(assignments)
      : assignments;
    Storage.saveAssignments(finalList);

    if (auth.currentUser) {
      try {
        await deleteDoc(doc(db, 'assignments', id));
      } catch (err) {
        console.warn('Firestore assignment delete notice:', err);
      }
      if (autoDistribute && finalList.length > 0) {
        await this.syncAssignmentsToFirestore(finalList);
      }
    }

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: finalList }));
    return true;
  },

  /**
   * Toggle published/active visibility for a single assignment
   */
  async toggleActive(id) {
    const assignments = await this.getAllAssignments();
    const assignment = assignments.find(a => a.id === id);
    if (!assignment) throw new Error('التكليف غير موجود');

    if (assignment.published === false) {
      assignment.published = true;
      assignment.active = true;
    } else {
      assignment.active = !assignment.active;
    }

    Storage.saveAssignments(assignments);

    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'assignments', id), this.buildFirestorePayload(assignment));
      } catch (err) {
        console.warn('Firestore toggleActive notice:', err);
      }
    }

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return this.isPublished(assignment);
  },

  /**
   * Real-time subscription to assignments collection
   */
  subscribeToAssignments(callback) {
    if (assignmentsUnsubscribe) {
      assignmentsUnsubscribe();
      assignmentsUnsubscribe = null;
    }

    let lastAssignmentsHash = '';
    const buildHash = (records) => JSON.stringify(records.map(r =>
      `${r.id}:${r.title}:${r.assignmentType || ''}:${r.level || ''}:${r.published !== false}:${r.active !== false}:${r.order || 0}:${r.points}:${r.startDate}:${r.endDate}:${(r.subtasks || []).length}:${r.updatedAt || ''}`
    ));

    try {
      assignmentsUnsubscribe = onSnapshot(collection(db, 'assignments'), (snapshot) => {
        const records = [];
        snapshot.forEach(docSnap => {
          records.push({ id: docSnap.id, ...docSnap.data() });
        });
        const sorted = this.sortAssignments(records);

        const newHash = buildHash(sorted);
        if (newHash !== lastAssignmentsHash) {
          lastAssignmentsHash = newHash;
          Storage.saveAssignments(sorted);
          if (callback) callback(sorted);
        }
      }, () => {
        // Fallback silently to local cache without console noise
      });
    } catch (_) {
      // Handled silently
    }

    const handleLocalUpdate = () => {
      const records = this.sortAssignments(Storage.getAssignments() || []);
      const newHash = buildHash(records);
      if (newHash !== lastAssignmentsHash) {
        lastAssignmentsHash = newHash;
        if (callback) callback(records);
      }
    };
    window.addEventListener('assignments-updated', handleLocalUpdate);

    return () => {
      if (assignmentsUnsubscribe) assignmentsUnsubscribe();
      window.removeEventListener('assignments-updated', handleLocalUpdate);
    };
  },

  /**
   * Empty catalog is valid in production; never re-seed deleted sample assignments automatically
   */
  async seedInitialFirestoreData() {
    return;
  }
};
