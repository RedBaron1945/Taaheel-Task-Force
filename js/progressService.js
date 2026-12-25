/**
 * Progress Service for Platform «مرحلة التأهيل»
 * Computes points, percentages, and handles student task completion.
 */

import { Storage, DELETED_STUDENT_UIDS, isDeletedStudent } from './storage.js';
import { AssignmentService } from './assignmentService.js';
import { UserService } from './userService.js';
import { db, auth, collection, doc, setDoc, getDocs, query, where, onSnapshot } from './firebase.js';

let progressLiveSynced = false;
let allProgressLastFetchedAt = 0;
let allProgressInFlight = null;
const studentProgressLastFetchedAt = {};
const studentProgressInFlight = {};
const PROGRESS_CACHE_TTL_MS = 60000;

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
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          if (data.studentId && data.assignmentId && !DELETED_STUDENT_UIDS.includes(data.studentId) && !isDeletedStudent(data.studentId)) {
            if (!remoteProgress[data.studentId]) remoteProgress[data.studentId] = {};
            remoteProgress[data.studentId][data.assignmentId] = data.completedSubtaskIds || [];
          }
        });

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

    const hasLocal = local && Object.keys(local).length > 0;
    const timeoutMs = hasLocal ? 300 : 1200;
    const timeout = new Promise((resolve) => setTimeout(() => resolve(local), timeoutMs));

    const run = Promise.race([fetchRemote(), timeout])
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
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          if (data.studentId === studentId && data.assignmentId) {
            studentRemote[data.assignmentId] = data.completedSubtaskIds || [];
          }
        });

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
    const list = Array.isArray(completedIds) ? [...completedIds] : [];
    all[studentId][assignmentId] = list;

    Storage.saveProgress(all);
    window.dispatchEvent(new CustomEvent('progress-updated', { detail: { studentId, assignmentId, list } }));

    const progressDocId = `${studentId}_${assignmentId}`;
    setDoc(doc(db, 'progress', progressDocId), {
      id: progressDocId,
      studentId,
      assignmentId,
      completedSubtaskIds: list,
      updatedAt: new Date().toISOString()
    }).catch(err => {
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
        snapshot.forEach(docSnap => {
          const data = docSnap.data();
          if (data.studentId && data.assignmentId && !DELETED_STUDENT_UIDS.includes(data.studentId) && !isDeletedStudent(data.studentId)) {
            if (!remoteProgress[data.studentId]) remoteProgress[data.studentId] = {};
            remoteProgress[data.studentId][data.assignmentId] = data.completedSubtaskIds || [];
          }
        });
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
    const allAssignments = AssignmentService.getStudentEffectiveAssignments(rawAssignments, resolvedStudent, registration);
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
  }
};
