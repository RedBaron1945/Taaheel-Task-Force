/**
 * User Service for Platform «مرحلة التأهيل»
 * Manages user queries, roles, profiles, and Firestore synchronization.
 */

import { Storage, DELETED_STUDENT_UIDS, isDeletedStudent } from './storage.js';
import { 
  db, 
  auth, 
  collection, 
  doc, 
  getDoc, 
  setDoc, 
  getDocs, 
  getDocsFromServer,
  query, 
  where, 
  onSnapshot, 
  writeBatch,
  deleteField,
  deleteDoc 
} from './firebase.js';
import { INITIAL_DATA } from './data.js';
import { Utils } from './utils.js';

const OLD_BAWAZEER_UID = '2il7BvfDzhebZOUxUG1og0pxlS53';
const NEW_BAWAZEER_UID = '8GqPbLceefR8mfVBLzKPCMGmIUj2';
const FALLATAH_UID = 'lNvo1cqasUZA4oct1q3BMgR0B4I3';
const FALLATAH_OLD_NAME = 'إبراهيم أنس فالته';
const FALLATAH_NEW_NAME = 'إبراهيم أنس فلاتة';

const PHONE_MIGRATIONS = {
  '9lV2DtkzTxguTjRsNOGZuhWXxsN2': '+966 50 325 5030', // أمجد محمد باعباد
  'BxdmnHxCmTb93SrShyiUfKIL3ji2': '+966 54 845 8523'  // عمر عبد العزيز علي (المطري)
};

let studentUnsubscribe = null;
let currentUserUnsubscribe = null;
let studentsLiveSynced = false;
let studentsLastFetchedAt = 0;
let studentsInFlight = null;
const STUDENTS_CACHE_TTL_MS = 90000;
let fallatahNameHealed = false;
const healedPhoneUids = new Set();
const manuallyUpdatedPhoneUids = new Set();

function canHealUserInFirestore(targetUid) {
  if (!auth.currentUser) return false;
  const uid = auth.currentUser.uid;
  const email = (auth.currentUser.email || '').toLowerCase();
  return (
    uid === targetUid ||
    uid === 'O83e55HQuyajVh3Ji4FJltobyg63' ||
    uid === 'tpNwAC13RsZs3RB7hfBRefwzedH2' ||
    email === 'bbrys005@gmail.com'
  );
}

function normalizeLegacyUserRecord(userObj) {
  if (!userObj || !userObj.id) return userObj;
  let updated = userObj;

  if (updated.id === FALLATAH_UID && updated.name === FALLATAH_OLD_NAME) {
    if (!fallatahNameHealed && canHealUserInFirestore(FALLATAH_UID)) {
      fallatahNameHealed = true;
      setDoc(doc(db, 'users', FALLATAH_UID), { name: FALLATAH_NEW_NAME }, { merge: true }).catch(() => {
        fallatahNameHealed = false;
      });
    }
    updated = { ...updated, name: FALLATAH_NEW_NAME };
  }

  const targetPhone = PHONE_MIGRATIONS[updated.id];
  if (targetPhone && !manuallyUpdatedPhoneUids.has(updated.id)) {
    const currentDigits = String(updated.phone || '').replace(/\D+/g, '');
    const targetDigits = targetPhone.replace(/\D+/g, '');
    if (currentDigits !== targetDigits || updated.phone !== targetPhone) {
      if (!healedPhoneUids.has(updated.id) && canHealUserInFirestore(updated.id)) {
        healedPhoneUids.add(updated.id);
        setDoc(doc(db, 'users', updated.id), { phone: targetPhone }, { merge: true }).catch(() => {
          healedPhoneUids.delete(updated.id);
        });
      }
      updated = { ...updated, phone: targetPhone };
    }
  }

  if (updated.category !== undefined) {
    const copy = { ...updated };
    delete copy.category;
    updated = copy;
  }

  if (updated.lastLoginAt !== undefined) {
    const normalizedLastLogin = Utils.normalizeTimestampToIso(updated.lastLoginAt);
    if (normalizedLastLogin !== updated.lastLoginAt) {
      const copy = { ...updated };
      if (normalizedLastLogin) {
        copy.lastLoginAt = normalizedLastLogin;
      } else {
        delete copy.lastLoginAt;
      }
      updated = copy;
    }
  }

  if (updated.updatedAt !== undefined) {
    const normalizedUpdatedAt = Utils.normalizeTimestampToIso(updated.updatedAt);
    if (normalizedUpdatedAt !== updated.updatedAt) {
      const copy = { ...updated };
      if (normalizedUpdatedAt) {
        copy.updatedAt = normalizedUpdatedAt;
      } else {
        delete copy.updatedAt;
      }
      updated = copy;
    }
  }

  return updated;
}

export const UserService = {
  /**
   * Get all defined Mahaden (centers)
   */
  async getMahaden() {
    return Storage.getMahaden();
  },

  /**
   * Get all students (role === 'student')
   * Synchronized directly with Firestore, always preserving all registered students
   */
  // remoteTimeoutMs / forceRefresh: UI callers use a short race for speed; notification senders wait for the full Firestore list
  async getStudents(mahadId = null, { remoteTimeoutMs = 600, forceRefresh = false } = {}) {
    const localUsers = Storage.getUsers();
    const studentsMap = new Map();

    // 1. Seed base student accounts
    INITIAL_DATA.users.filter(u => u.role === 'student').forEach(u => {
      if (!isDeletedStudent(u)) {
        studentsMap.set(u.id, u);
      }
    });

    // 2. Merge local storage students
    localUsers.filter(u => u.role === 'student').forEach(u => {
      if (u.id === OLD_BAWAZEER_UID || isDeletedStudent(u)) return;
      const cleanLocal = normalizeLegacyUserRecord(u);
      const existing = studentsMap.get(cleanLocal.id) || {};
      studentsMap.set(cleanLocal.id, {
        ...existing,
        ...cleanLocal,
        phone: cleanLocal.phone || existing.phone || ''
      });
    });

    const skipRemoteFetch = !forceRefresh && (
      studentsLiveSynced ||
      (studentsLastFetchedAt > 0 && Date.now() - studentsLastFetchedAt < STUDENTS_CACHE_TTL_MS)
    );

    // 3. Merge remote Firestore students (only when cache is stale and no live listener is synced)
    if (!skipRemoteFetch && !auth.currentUser && typeof auth.authStateReady === 'function') {
      try { await Promise.race([auth.authStateReady(), new Promise(r => setTimeout(r, 250))]); } catch (_) {}
    }
    const remoteStudentIds = new Set();
    let remoteSnapshotCompleted = false;
    if (!skipRemoteFetch && auth.currentUser) {
      try {
        const fetchRemote = async () => {
          if (!forceRefresh && studentsInFlight) {
            return studentsInFlight;
          }
          const q = query(collection(db, 'users'), where('role', '==', 'student'));
          const queryPromise = forceRefresh
            ? getDocsFromServer(q).catch(() => getDocs(q))
            : getDocs(q);
          const run = queryPromise.finally(() => {
            if (studentsInFlight === run) studentsInFlight = null;
          });
          studentsInFlight = run;
          const snapshot = await run;
          studentsLastFetchedAt = Date.now();
          remoteSnapshotCompleted = true;
          if (!snapshot.empty) {
            snapshot.forEach(docSnap => {
              if (docSnap.id === OLD_BAWAZEER_UID || isDeletedStudent(docSnap.id)) return;
              remoteStudentIds.add(docSnap.id);
              const remoteStudent = normalizeLegacyUserRecord({ id: docSnap.id, ...docSnap.data() });
              if (isDeletedStudent(remoteStudent)) return;
              const existing = studentsMap.get(remoteStudent.id) || {};
              studentsMap.set(remoteStudent.id, {
                ...existing,
                ...remoteStudent,
                phone: remoteStudent.phone || existing.phone || ''
              });
            });
          }
        };
        const timeout = new Promise((resolve) => setTimeout(resolve, remoteTimeoutMs));
        await Promise.race([fetchRemote(), timeout]);
      } catch (err) {
        console.warn('Firestore students fetch warning:', err);
      }
    }

    // Guarantee old and deleted UIDs are purged from students map
    studentsMap.delete(OLD_BAWAZEER_UID);
    for (const [id, st] of studentsMap.entries()) {
      if (isDeletedStudent(st) || DELETED_STUDENT_UIDS.includes(id)) {
        studentsMap.delete(id);
      }
    }

    const mahaden = Storage.getMahaden();
    const mahadenMap = new Map(mahaden.map(m => [m.id, m.name]));

    let students = Array.from(studentsMap.values()).map(st => {
      // Ensure mahadName is always populated
      if (!st.mahadName && st.mahadId && mahadenMap.has(st.mahadId)) {
        st.mahadName = mahadenMap.get(st.mahadId);
      }
      return st;
    });

    // Deduplicate students by name, preferring authoritative Firestore records (`remoteStudentIds`)
    // and ensuring Abdulrahman Bawazir has strictly ONE record (NEW_BAWAZEER_UID)
    students.sort((a, b) => {
      const aRemote = remoteStudentIds.has(a?.id) ? 0 : 1;
      const bRemote = remoteStudentIds.has(b?.id) ? 0 : 1;
      return aRemote - bRemote;
    });

    const seenNames = new Set();
    const cleanStudents = [];
    for (const st of students) {
      if (!st || !st.id) continue;
      if (isDeletedStudent(st) || DELETED_STUDENT_UIDS.includes(st.id) || st.id === OLD_BAWAZEER_UID) continue;
      const norm = (st.name || '').replace(/\s+/g, '');
      if (norm === 'عبدالرحمنباوزير' || (st.name && st.name.includes('باوزير'))) {
        if (st.id === NEW_BAWAZEER_UID && !seenNames.has('bawazir')) {
          seenNames.add('bawazir');
          cleanStudents.push(st);
        }
        continue;
      }
      if (seenNames.has(norm)) {
        continue;
      }
      seenNames.add(norm);
      cleanStudents.push(st);
    }
    students = cleanStudents;

    // Save back to local storage
    const nonStudents = localUsers.filter(u => u.role !== 'student');
    Storage.saveUsers([...nonStudents, ...students]);

    if (
      auth.currentUser &&
      (auth.currentUser.uid === 'O83e55HQuyajVh3Ji4FJltobyg63' ||
       auth.currentUser.uid === 'tpNwAC13RsZs3RB7hfBRefwzedH2' ||
       (auth.currentUser.email && auth.currentUser.email.toLowerCase() === 'bbrys005@gmail.com'))
    ) {
      this.purgeDeletedStudentsFromFirestore().catch(() => {});

      // Ensure all active students exist in Firestore `users/{uid}` so Cloudflare Worker `verifyTargetUsers` never drops anyone
      if (remoteSnapshotCompleted) {
        const missingStudents = students.filter(st => st && st.id && !remoteStudentIds.has(st.id));
        if (missingStudents.length > 0) {
          (async () => {
            for (const st of missingStudents) {
              try {
                const cleanDoc = {
                  id: String(st.id),
                  name: String(st.name || '').slice(0, 120),
                  email: String(st.email || `${st.id}@taaheeltaskforce.com`).slice(0, 120),
                  role: 'student',
                  mahadId: String(st.mahadId || '').slice(0, 80),
                  mahadName: String(st.mahadName || '').slice(0, 120),
                  phone: String(st.phone || '').slice(0, 40),
                  createdAt: String(st.createdAt || '2026-09-01T08:00:00Z').slice(0, 64)
                };
                await setDoc(doc(db, 'users', st.id), cleanDoc, { merge: true });
              } catch (_) {}
            }
          })().catch(() => {});
        }
      }
    }

    if (mahadId && mahadId !== 'all') {
      students = students.filter(s => s.mahadId === mahadId);
    }
    return students;
  },

  /**
   * Add a new student into the system
   * Saves to Firestore & Storage and notifies active views
   */
  async addStudent(studentData) {
    const student = {
      id: studentData.id || ('st_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6)),
      name: studentData.name.trim(),
      role: 'student',
      mahadId: studentData.mahadId,
      mahadName: studentData.mahadName || '',
      email: studentData.email ? studentData.email.trim() : `${studentData.id || 'student'}@taaheeltaskforce.com`,
      createdAt: new Date().toISOString()
    };

    // Save locally
    Storage.addStudent(student);

    // Save to Cloud Firestore if connected
    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'users', student.id), student);
      } catch (err) {
        console.warn('Firestore student save warning:', err);
      }
    }

    // Trigger update event
    window.dispatchEvent(new CustomEvent('students-updated', { detail: student }));
    return student;
  },

  /**
   * Listen to student changes in real-time via Firestore snapshot
   */
  subscribeToStudents(callback) {
    if (studentUnsubscribe) {
      studentUnsubscribe();
      studentUnsubscribe = null;
    }

    let lastStudentsHash = '';

    const attachSnapshot = () => {
      if (!auth.currentUser) return;
      try {
        const q = query(collection(db, 'users'), where('role', '==', 'student'));
        studentUnsubscribe = onSnapshot(q, (snapshot) => {
          studentsLiveSynced = true;
          studentsLastFetchedAt = Date.now();
          const students = [];
          snapshot.forEach(docSnap => {
            if (docSnap.id === OLD_BAWAZEER_UID || isDeletedStudent(docSnap.id)) return;
            const data = docSnap.data();
            if (isDeletedStudent(data)) return;
            students.push(normalizeLegacyUserRecord({ id: docSnap.id, ...data }));
          });
          if (students.length > 0) {
            const allUsers = Storage.getUsers();
            const userMap = new Map();
            // Seed all official initial users
            INITIAL_DATA.users.forEach(u => {
              if (!isDeletedStudent(u)) userMap.set(u.id, u);
            });
            // Keep local users
            allUsers.forEach(u => {
              if (!isDeletedStudent(u)) userMap.set(u.id, { ...userMap.get(u.id), ...u });
            });
            // Merge remote snapshot students
            students.forEach(st => {
              if (!isDeletedStudent(st)) userMap.set(st.id, { ...userMap.get(st.id), ...st });
            });
            userMap.delete(OLD_BAWAZEER_UID);
            for (const [id, u] of userMap.entries()) {
              if (isDeletedStudent(u) || DELETED_STUDENT_UIDS.includes(id)) userMap.delete(id);
            }

            // Guarantee Abdulrahman Bawazir has strictly ONE record: NEW_BAWAZEER_UID
            let bawazirKept = false;
            for (const [id, u] of userMap.entries()) {
              const norm = (u.name || '').replace(/\s+/g, '');
              if (norm === 'عبدالرحمنباوزير' || (u.name && u.name.includes('باوزير'))) {
                if (id === NEW_BAWAZEER_UID && !bawazirKept) {
                  bawazirKept = true;
                } else {
                  userMap.delete(id);
                }
              }
            }

            const merged = Array.from(userMap.values());
            const studentList = merged.filter(u => u.role === 'student');
            const newHash = JSON.stringify(studentList.map(s => `${s.id}:${s.name}:${s.mahadId}:${s.phone || ''}:${s.lastLoginAt || ''}:${(s.enrolledAssignmentIds || []).join(',')}`));

            if (newHash !== lastStudentsHash) {
              lastStudentsHash = newHash;
              Storage.saveUsers(merged);
              if (callback) callback(studentList);
            }
          }
        }, () => {
          // Handled silently
        });
      } catch (_) {
        // Handled silently
      }
    };

    if (auth.currentUser) {
      attachSnapshot();
    } else if (typeof auth.authStateReady === 'function') {
      auth.authStateReady().then(() => {
        if (auth.currentUser && !studentUnsubscribe) attachSnapshot();
      }).catch(() => {});
    }

    // Also listen to internal window events
    const handleLocalUpdate = () => {
      const allUsers = Storage.getUsers();
      const studentList = allUsers.filter(u => u.role === 'student');
      const newHash = JSON.stringify(studentList.map(s => `${s.id}:${s.name}:${s.mahadId}:${s.phone || ''}:${s.lastLoginAt || ''}:${(s.enrolledAssignmentIds || []).join(',')}`));
      if (newHash !== lastStudentsHash) {
        lastStudentsHash = newHash;
        if (callback) callback(studentList);
      }
    };
    window.addEventListener('students-updated', handleLocalUpdate);

    return () => {
      studentsLiveSynced = false;
      if (studentUnsubscribe) {
        studentUnsubscribe();
        studentUnsubscribe = null;
      }
      window.removeEventListener('students-updated', handleLocalUpdate);
    };
  },

  /**
   * Real-time subscription to the currently signed-in user's Firestore doc
   * (keeps student enrollment & profile synced if updated by supervisor)
   */
  subscribeToCurrentUser(userId, callback) {
    if (currentUserUnsubscribe) {
      currentUserUnsubscribe();
      currentUserUnsubscribe = null;
    }
    if (!userId) return () => {};

    let lastHash = '';
    const attach = () => {
      if (!auth.currentUser) return;
      try {
        currentUserUnsubscribe = onSnapshot(doc(db, 'users', userId), (docSnap) => {
          if (!docSnap.exists()) return;
          const remoteUser = normalizeLegacyUserRecord({ id: docSnap.id, ...docSnap.data() });
          const nextHash = JSON.stringify({
            name: remoteUser.name || '',
            phone: remoteUser.phone || '',
            mahadId: remoteUser.mahadId || '',
            enrolled: Array.isArray(remoteUser.enrolledAssignmentIds) ? remoteUser.enrolledAssignmentIds : [],
            enrolledAt: remoteUser.enrolledAt || ''
          });
          if (nextHash !== lastHash) {
            lastHash = nextHash;
            Storage.addStudent(remoteUser);
            try {
              if (Array.isArray(remoteUser.enrolledAssignmentIds)) {
                localStorage.setItem('taheel_student_enroll_' + userId, JSON.stringify(remoteUser.enrolledAssignmentIds));
              }
            } catch (_) {}
            if (window.App && window.App.currentUser && window.App.currentUser.id === userId) {
              window.App.currentUser = { ...window.App.currentUser, ...remoteUser };
            }
            if (callback) callback(remoteUser);
          }
        }, () => {});
      } catch (_) {}
    };

    if (auth.currentUser) {
      attach();
    } else if (typeof auth.authStateReady === 'function') {
      auth.authStateReady().then(() => {
        if (auth.currentUser && !currentUserUnsubscribe) attach();
      }).catch(() => {});
    }

    return () => {
      if (currentUserUnsubscribe) {
        currentUserUnsubscribe();
        currentUserUnsubscribe = null;
      }
    };
  },

  /**
   * Save student's confirmed assignment registration (enrolledAssignmentIds) to Firestore & local cache
   */
  async enrollStudentAssignments(studentId, assignmentIds) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    const cleanIds = Array.from(new Set(
      (Array.isArray(assignmentIds) ? assignmentIds : [])
        .map(id => String(id || '').trim())
        .filter(Boolean)
    )).slice(0, 50);

    if (cleanIds.length === 0) {
      throw new Error('يرجى اختيار تكليف واحد من كل نوع قبل التأكيد.');
    }

    const nowIso = new Date().toISOString();
    const patch = {
      enrolledAssignmentIds: cleanIds,
      enrolledAt: nowIso,
      updatedAt: nowIso
    };

    // Persist locally first for instant UI
    Storage.updateUser(studentId, patch);
    try {
      localStorage.setItem('taheel_student_enroll_' + studentId, JSON.stringify(cleanIds));
    } catch (_) {}

    if (window.App && window.App.currentUser && window.App.currentUser.id === studentId) {
      window.App.currentUser = { ...window.App.currentUser, ...patch };
    }

    // Persist to Cloud Firestore (also clean any legacy category field if present)
    if (auth.currentUser) {
      await setDoc(doc(db, 'users', studentId), { ...patch, category: deleteField() }, { merge: true });
    }

    window.dispatchEvent(new CustomEvent('students-updated', { detail: { id: studentId, ...patch } }));
    return patch;
  },

  /**
   * Alias for enrollStudentAssignments used by registration sync flows
   */
  async saveStudentEnrollment(studentId, assignmentIds) {
    return this.enrollStudentAssignments(studentId, assignmentIds);
  },

  /**
   * Reset a student's assignment registration (Supervisor action to allow re-selection)
   */
  async resetStudentEnrollment(studentId) {
    if (!studentId) throw new Error('معرّف الطالب غير صالح.');
    const nowIso = new Date().toISOString();
    const patch = {
      enrolledAssignmentIds: [],
      enrolledAt: '',
      updatedAt: nowIso
    };

    Storage.updateUser(studentId, patch);
    try {
      localStorage.removeItem('taheel_student_enroll_' + studentId);
    } catch (_) {}

    if (window.App && window.App.currentUser && window.App.currentUser.id === studentId) {
      window.App.currentUser = { ...window.App.currentUser, ...patch };
    }

    if (auth.currentUser) {
      await setDoc(doc(db, 'users', studentId), { ...patch, category: deleteField() }, { merge: true });
    }

    window.dispatchEvent(new CustomEvent('students-updated', { detail: { id: studentId, ...patch } }));
    return patch;
  },

  /**
   * Helper to get all local users guaranteed to contain all initial seeds
   */
  getAllLocalUsers() {
    const userMap = new Map();
    // 1. Initial Data Users
    INITIAL_DATA.users.forEach(u => {
      if (u && u.id && u.id !== OLD_BAWAZEER_UID && !isDeletedStudent(u)) userMap.set(u.id, u);
    });
    // 2. Storage Users
    try {
      const stored = Storage.getUsers();
      if (Array.isArray(stored)) {
        stored.forEach(u => {
          if (u && u.id && u.id !== OLD_BAWAZEER_UID && !isDeletedStudent(u)) userMap.set(u.id, { ...userMap.get(u.id), ...u });
        });
      }
    } catch (_) {}
    userMap.delete(OLD_BAWAZEER_UID);
    for (const [id, u] of userMap.entries()) {
      if (isDeletedStudent(u) || DELETED_STUDENT_UIDS.includes(id)) userMap.delete(id);
    }

    // Guarantee Abdulrahman Bawazir has strictly ONE record: NEW_BAWAZEER_UID
    let bawazirKeptLocal = false;
    for (const [id, u] of userMap.entries()) {
      const norm = (u.name || '').replace(/\s+/g, '');
      if (norm === 'عبدالرحمنباوزير' || (u.name && u.name.includes('باوزير'))) {
        if (id === NEW_BAWAZEER_UID && !bawazirKeptLocal) {
          bawazirKeptLocal = true;
        } else {
          userMap.delete(id);
        }
      }
    }

    // 3. Guarantee welcome notice acknowledgment is attached if flag exists in localStorage
    userMap.forEach((u, key) => {
      if (!u.hasAcknowledgedWelcomeNotice) {
        const byId = localStorage.getItem('taheel_welcome_ack_' + u.id) === 'true';
        const byEmail = u.email ? localStorage.getItem('taheel_welcome_ack_' + u.email.toLowerCase()) === 'true' : false;
        if (byId || byEmail) {
          u.hasAcknowledgedWelcomeNotice = true;
        }
      }
    });

    return Array.from(userMap.values());
  },

  /**
   * Get a single user by ID
   */
  async getUserById(id) {
    if (!id) return null;
    let cleanId = String(id).trim();
    if (DELETED_STUDENT_UIDS.includes(cleanId) || cleanId === OLD_BAWAZEER_UID) {
      if (cleanId === OLD_BAWAZEER_UID) {
        cleanId = NEW_BAWAZEER_UID;
      } else {
        return null;
      }
    }

    // 1. Check local users
    const allUsers = this.getAllLocalUsers();
    let user = allUsers.find(u => u.id === cleanId || u.id.toLowerCase() === cleanId.toLowerCase());
    if (user) return user;

    // 2. Check Firestore
    try {
      const docSnap = await getDoc(doc(db, 'users', cleanId));
      if (docSnap.exists()) {
        const remoteUser = normalizeLegacyUserRecord({ id: docSnap.id, ...docSnap.data() });
        Storage.addStudent(remoteUser);
        return remoteUser;
      }
    } catch (_) {}

    return null;
  },

  /**
   * Find user by email or UID: checks INITIAL_DATA.users, Storage, and Cloud Firestore
   */
  async getUserByEmail(input) {
    if (!input) return null;
    const raw = String(input).trim();
    const clean = raw.toLowerCase();
    const prefix = clean.split('@')[0].trim();

    // Block deleted students immediately
    if (DELETED_STUDENT_UIDS.some(delId => {
      const lower = delId.toLowerCase();
      return clean === lower || prefix === lower || clean.startsWith(lower + '@');
    })) {
      return null;
    }

    // 1. Supervisor check (by UID, prefix, or official email)
    if (prefix === 'o83e55hquyajvh3ji4fjltobyg63' || prefix === 'supervisor' || clean === 'admin@taaheel.sa' || clean === 'supervisor@taaheeltaskforce.com') {
      return INITIAL_DATA.users.find(u => u.id === 'O83e55HQuyajVh3Ji4FJltobyg63') || null;
    }
    // 2. Attendance check (by UID, prefix, or official email)
    if (prefix === 'tncor9ztsibhtvit15vpeqhfgfy1' || prefix === 'attendance' || clean === 'attendance@taaheeltaskforce.com') {
      return INITIAL_DATA.users.find(u => u.id === 'TnCoR9ZTSibHTvIt15VPeQHfGFy1') || null;
    }

    // 2a. Mahad Supervisors check (by UID, prefix, or official email)
    if (prefix === 'ommq3zkyvfmvknxf86pdjs7shnl2' || prefix === 'mahad_supervisor' || clean === 'mahad.supervisors@taaheeltaskforce.com') {
      return INITIAL_DATA.users.find(u => u.id === 'OMMQ3zkyVFMVkNxf86pdJS7SHnL2') || null;
    }

    // 2b. Migrated student UID check (Abdulrahman Bawazeer)
    if (prefix === OLD_BAWAZEER_UID.toLowerCase() || prefix === NEW_BAWAZEER_UID.toLowerCase() || clean === `${OLD_BAWAZEER_UID.toLowerCase()}@taaheeltaskforce.com` || clean === `${NEW_BAWAZEER_UID.toLowerCase()}@taaheeltaskforce.com`) {
      return INITIAL_DATA.users.find(u => u.id === NEW_BAWAZEER_UID) || null;
    }

    // 3. Search in INITIAL_DATA.users
    let user = INITIAL_DATA.users.find(u => {
      const uId = (u.id || '').toLowerCase();
      const uEmail = (u.email || '').toLowerCase();
      const uPrefix = uEmail.split('@')[0].toLowerCase();
      const aliases = Array.isArray(u.aliases) ? u.aliases.map(a => a.toLowerCase()) : [];
      return (
        uId === clean ||
        uId === prefix ||
        uEmail === clean ||
        uPrefix === clean ||
        uPrefix === prefix ||
        aliases.includes(clean) ||
        aliases.includes(prefix)
      );
    });
    if (user) return user;

    // 4. Search in Storage
    const allUsers = this.getAllLocalUsers();
    user = allUsers.find(u => {
      const uId = (u.id || '').toLowerCase();
      const uEmail = (u.email || '').toLowerCase();
      const uPrefix = uEmail.split('@')[0].toLowerCase();
      const aliases = Array.isArray(u.aliases) ? u.aliases.map(a => a.toLowerCase()) : [];
      return (
        uId === clean ||
        uId === prefix ||
        uEmail === clean ||
        uPrefix === clean ||
        uPrefix === prefix ||
        aliases.includes(clean) ||
        aliases.includes(prefix)
      );
    });
    if (user) return user;

    // 5. Search Cloud Firestore if authenticated
    if (auth.currentUser) {
      try {
        const docSnap = await getDoc(doc(db, 'users', raw));
        if (docSnap.exists()) {
          const remoteUser = normalizeLegacyUserRecord({ id: docSnap.id, ...docSnap.data() });
          Storage.addStudent(remoteUser);
          return remoteUser;
        }
        const q1 = query(collection(db, 'users'), where('email', '==', clean));
        const snap1 = await getDocs(q1);
        if (!snap1.empty) {
          const remoteUser = normalizeLegacyUserRecord({ id: snap1.docs[0].id, ...snap1.docs[0].data() });
          Storage.addStudent(remoteUser);
          return remoteUser;
        }
        const q2 = query(collection(db, 'users'), where('aliases', 'array-contains', clean));
        const snap2 = await getDocs(q2);
        if (!snap2.empty) {
          const remoteUser = normalizeLegacyUserRecord({ id: snap2.docs[0].id, ...snap2.docs[0].data() });
          Storage.addStudent(remoteUser);
          return remoteUser;
        }
        // Scan all docs in Firestore users collection
        const allDocsSnap = await getDocs(collection(db, 'users'));
        for (const d of allDocsSnap.docs) {
          const data = d.data();
          const dId = d.id.toLowerCase();
          const dEmail = (data.email || '').toLowerCase();
          const dAliases = Array.isArray(data.aliases) ? data.aliases.map(a => a.toLowerCase()) : [];
          if (dId === clean || dId === prefix || dEmail === clean || dAliases.includes(clean) || dAliases.includes(prefix)) {
            const remoteUser = normalizeLegacyUserRecord({ id: d.id, ...data });
            Storage.addStudent(remoteUser);
            return remoteUser;
          }
        }
      } catch (_) {}
    }

    return null;
  },

  /**
   * Purge obsolete avatar field from all user documents in Firestore
   */
  async purgeAvatarFromFirestore() {
    try {
      const snap = await getDocs(collection(db, 'users'));
      if (!snap.empty) {
        const batch = writeBatch(db);
        let count = 0;
        snap.forEach(d => {
          const data = d.data();
          const updates = {};
          if (data.avatar !== undefined) updates.avatar = deleteField();
          if (data.category !== undefined) updates.category = deleteField();
          if (Object.keys(updates).length > 0) {
            batch.update(doc(db, 'users', d.id), updates);
            count++;
          }
        });
        if (count > 0) {
          await batch.commit();
        }
      }
      const asgSnap = await getDocs(collection(db, 'assignments'));
      if (!asgSnap.empty) {
        const asgBatch = writeBatch(db);
        let asgCount = 0;
        asgSnap.forEach(d => {
          if (d.data().targetCategories !== undefined) {
            asgBatch.update(doc(db, 'assignments', d.id), { targetCategories: deleteField() });
            asgCount++;
          }
        });
        if (asgCount > 0) {
          await asgBatch.commit();
        }
      }
    } catch (_) {
      // Handled silently
    }
  },

  /**
   * Mark student first-time welcome pledge as acknowledged
   */
  async markWelcomeAcknowledged(studentId) {
    if (!studentId) return;
    try {
      // 1. Save to local storage user record
      Storage.updateUser(studentId, { hasAcknowledgedWelcomeNotice: true });

      // 2. Save directly to dedicated persistent key by ID
      localStorage.setItem('taheel_welcome_ack_' + studentId, 'true');

      // 3. Find user and save by email too
      const all = this.getAllLocalUsers();
      const u = all.find(x => x.id === studentId || (x.email && x.email.toLowerCase() === String(studentId).toLowerCase()));
      if (u && u.email) {
        localStorage.setItem('taheel_welcome_ack_' + u.email.toLowerCase(), 'true');
      }

      // 4. Save to Cloud Firestore
      const userRef = doc(db, 'users', studentId);
      await setDoc(userRef, { hasAcknowledgedWelcomeNotice: true, category: deleteField() }, { merge: true });
    } catch (e) {
      console.warn('Welcome notice ack sync notice:', e);
    }
  },

  /**
   * Permanently purge deleted student documents, attendance, and progress records from Firestore
   */
  async purgeDeletedStudentsFromFirestore() {
    if (!auth.currentUser) return;
    try {
      if (localStorage.getItem('taheel_legacy_purge_v1_done') === '1') return;
    } catch (_) {}
    const isSup =
      auth.currentUser.uid === 'O83e55HQuyajVh3Ji4FJltobyg63' ||
      auth.currentUser.uid === 'tpNwAC13RsZs3RB7hfBRefwzedH2' ||
      (auth.currentUser.email && auth.currentUser.email.toLowerCase() === 'bbrys005@gmail.com');
    if (!isSup) return;

    try {
      for (const delId of DELETED_STUDENT_UIDS) {
        try {
          await deleteDoc(doc(db, 'users', delId));
        } catch (_) {}

        try {
          const attSnap = await getDocs(query(collection(db, 'attendance'), where('studentId', '==', delId)));
          for (const d of attSnap.docs) {
            try { await deleteDoc(doc(db, 'attendance', d.id)); } catch (_) {}
          }
        } catch (_) {}

        try {
          const progSnap = await getDocs(query(collection(db, 'progress'), where('studentId', '==', delId)));
          for (const d of progSnap.docs) {
            try { await deleteDoc(doc(db, 'progress', d.id)); } catch (_) {}
          }
        } catch (_) {}

        try {
          const pushSnap = await getDocs(query(collection(db, 'push_subscriptions'), where('userId', '==', delId)));
          for (const d of pushSnap.docs) {
            try { await deleteDoc(doc(db, 'push_subscriptions', d.id)); } catch (_) {}
          }
        } catch (_) {}

        try {
          await deleteDoc(doc(db, 'assignment_registrations', delId));
        } catch (_) {}

        try {
          await deleteDoc(doc(db, 'student_achievements', delId));
        } catch (_) {}

        try {
          const examSubSnap = await getDocs(query(collection(db, 'exam_submissions'), where('studentId', '==', delId)));
          for (const d of examSubSnap.docs) {
            try { await deleteDoc(doc(db, 'exam_submissions', d.id)); } catch (_) {}
          }
        } catch (_) {}
      }

      const knownAttendanceKeys = [
        '91yuoylr8nX2bOkwGkgRkjctfFl2_2026-10-04',
        '91yuoylr8nX2bOkwGkgRkjctfFl2_2026-10-08',
        '91yuoylr8nX2bOkwGkgRkjctfFl2_2026-10-11',
        '91yuoylr8nX2bOkwGkgRkjctfFl2_2026-10-15',
        'odhZaV2Uq9VxqHQbbxAq2ZS94Ls1_2026-10-04',
        'odhZaV2Uq9VxqHQbbxAq2ZS94Ls1_2026-10-11',
        'odhZaV2Uq9VxqHQbbxAq2ZS94Ls1_2026-10-15',
        'sFtURW5zOSPu68halRL3u6IoZB03_2026-10-04',
        'sFtURW5zOSPu68halRL3u6IoZB03_2026-10-11',
        'sFtURW5zOSPu68halRL3u6IoZB03_2026-10-15'
      ];
      for (const attId of knownAttendanceKeys) {
        try {
          await deleteDoc(doc(db, 'attendance', attId));
        } catch (_) {}
      }
      try { localStorage.setItem('taheel_legacy_purge_v1_done', '1'); } catch (_) {}
    } catch (e) {
      console.warn('Purge deleted students notice:', e);
    }
  },

  /**
   * Seed Initial System Users into Firestore
   */
  async seedInitialFirestoreData() {
    try {
      const promises = INITIAL_DATA.users.map(u => {
        const ref = doc(db, 'users', u.id);
        return setDoc(ref, u, { merge: true });
      });
      await Promise.all(promises);
      await this.purgeAvatarFromFirestore();
    } catch (_) {
      // Handled silently
    }
  }
};
