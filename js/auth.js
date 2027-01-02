/**
 * Auth Service for Platform «مرحلة التأهيل»
 * Supports real Firebase Authentication SDK and quick-role switching:
 * - General Supervisor: الشيخ محمد الشواحي (UID: O83e55HQuyajVh3Ji4FJltobyg63)
 * - Attendance Officer: مسؤول التحضير (UID: TnCoR9ZTSibHTvIt15VPeQHfGFy1)
 * - Student: أحمد خالد باكيلي (UID: StOwdFf48idvoduZET5ZUbkbMul2)
 */

import { Storage, DELETED_STUDENT_UIDS } from './storage.js';
import { UserService } from './userService.js';
import { INITIAL_DATA } from './data.js';
import { TechSupportService } from './techSupportService.js';
import { Utils } from './utils.js';
import { 
  auth, 
  signInWithEmailAndPassword, 
  fbSignOut, 
  onAuthStateChanged,
  db,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteField,
  serverTimestamp
} from './firebase.js';

const TECH_SUPPORT_EMAIL = 'support@taaheeltaskforce.com';
const TECH_SUPPORT_UIDS = ['zUokcwFxwgTZHTZqH7il15ViarI2'];
const LAST_LOGIN_THROTTLE_MS = 15 * 60 * 1000;
const inFlightLastLoginUids = new Set();

function shouldPingLastLogin(uid) {
  if (!uid || inFlightLastLoginUids.has(uid)) return false;
  if (typeof localStorage === 'undefined') return true;
  try {
    const key = `taheel_last_login_ping_${uid}`;
    const last = Number(localStorage.getItem(key) || 0);
    return Date.now() - last >= LAST_LOGIN_THROTTLE_MS;
  } catch (_) {
    return true;
  }
}

function markLastLoginPinged(uid) {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`taheel_last_login_ping_${uid}`, String(Date.now()));
  } catch (_) {}
}

function normalizeUserTimestamps(userObj) {
  if (!userObj || typeof userObj !== 'object') return userObj;
  if (userObj.lastLoginAt !== undefined) {
    const iso = Utils.normalizeTimestampToIso(userObj.lastLoginAt);
    if (iso) {
      userObj.lastLoginAt = iso;
    } else {
      delete userObj.lastLoginAt;
    }
  }
  if (userObj.updatedAt !== undefined) {
    const iso = Utils.normalizeTimestampToIso(userObj.updatedAt);
    if (iso) {
      userObj.updatedAt = iso;
    } else {
      delete userObj.updatedAt;
    }
  }
  return userObj;
}

let authStateListeners = [];
let firebaseAuthInitialized = false;
let visibilityListenerAttached = false;
let authStateResolved = false;
let lastResolvedAuthUser = null;

/**
 * Syncs official Firestore server timestamp for `lastLoginAt` (and any profile fix patches).
 * Never writes client-device clock to Firestore and never persists a FieldValue sentinel to localStorage.
 */
async function syncUserLastLoginWithServer(fbUser, user, { existedInFirestore = true, extraPatch = {}, force = false } = {}) {
  if (!fbUser || !user || user.role === 'mahad_supervisor') return null;

  const shouldPing = force ? !inFlightLastLoginUids.has(fbUser.uid) : shouldPingLastLogin(fbUser.uid);
  const hasExtra = extraPatch && Object.keys(extraPatch).length > 0;
  if (!shouldPing && existedInFirestore && !hasExtra) {
    return user.lastLoginAt || null;
  }

  const stampLogin = shouldPing || !existedInFirestore;
  if (stampLogin) {
    inFlightLastLoginUids.add(fbUser.uid);
  }

  try {
    const userRef = doc(db, 'users', fbUser.uid);
    let payload;
    if (existedInFirestore) {
      payload = { ...extraPatch };
      if (stampLogin) {
        payload.lastLoginAt = serverTimestamp();
        payload.updatedAt = serverTimestamp();
      }
    } else {
      const cleanBase = { ...user };
      delete cleanBase.category;
      delete cleanBase.lastLoginAt;
      delete cleanBase.updatedAt;
      payload = {
        ...cleanBase,
        ...extraPatch,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };
    }

    await setDoc(userRef, payload, { merge: true });

    if (stampLogin) {
      markLastLoginPinged(fbUser.uid);
      // Read back the authoritative server-stamped time for students only (staff accounts skip extra server read)
      let resolvedServerIso = null;
      if (user.role === 'student') {
        try {
          const freshSnap = await Promise.race([
            getDocFromServer(userRef),
            new Promise((resolve) => setTimeout(() => resolve(null), 2000))
          ]);
          if (freshSnap && freshSnap.exists()) {
            resolvedServerIso = Utils.normalizeTimestampToIso(freshSnap.data()?.lastLoginAt);
          }
        } catch (_) {}
      }

      if (!resolvedServerIso) {
        resolvedServerIso = Utils.normalizeTimestampToIso(fbUser.metadata?.lastSignInTime);
      }

      if (resolvedServerIso) {
        user.lastLoginAt = resolvedServerIso;
        user.updatedAt = resolvedServerIso;
        Storage.addStudent(user);
        if (lastResolvedAuthUser && lastResolvedAuthUser.id === user.id) {
          lastResolvedAuthUser.lastLoginAt = resolvedServerIso;
          lastResolvedAuthUser.updatedAt = resolvedServerIso;
        }
      }
      return resolvedServerIso || user.lastLoginAt || null;
    }
    return user.lastLoginAt || null;
  } catch (err) {
    console.warn('Official server lastLoginAt sync warning:', err);
    TechSupportService.logError({
      category: 'auth',
      code: err?.code || 'last_login_sync_failed',
      message: err?.message || 'Failed syncing official server lastLoginAt',
      context: `uid=${fbUser.uid}`
    });
    return null;
  } finally {
    if (stampLogin) {
      inFlightLastLoginUids.delete(fbUser.uid);
    }
  }
}

function attachVisibilityLoginTracker() {
  if (visibilityListenerAttached || typeof document === 'undefined') return;
  visibilityListenerAttached = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const fbUser = auth.currentUser;
    if (!fbUser || !lastResolvedAuthUser || lastResolvedAuthUser.id !== fbUser.uid) return;
    if (lastResolvedAuthUser.role === 'mahad_supervisor') return;
    syncUserLastLoginWithServer(fbUser, lastResolvedAuthUser, {
      existedInFirestore: true,
      force: false
    }).catch(() => {});
  });
}

export const Auth = {
  /**
   * Initialize and subscribe to auth state changes (strictly backed by Firebase Auth)
   */
  onAuthStateChanged(listener) {
    authStateListeners.push(listener);

    if (authStateResolved) {
      setTimeout(() => {
        try {
          listener(lastResolvedAuthUser);
        } catch (e) {
          console.warn('Auth listener warning:', e);
        }
      }, 0);
    }

    // Attach native Firebase Auth listener as the sole source of session truth
    if (!firebaseAuthInitialized) {
      firebaseAuthInitialized = true;
      attachVisibilityLoginTracker();
      onAuthStateChanged(auth, async (fbUser) => {
        try {
          if (fbUser) {
            if (DELETED_STUDENT_UIDS.includes(fbUser.uid)) {
              try { await fbSignOut(auth); } catch (_) {}
              Storage.setCurrentUserId(null);
              authStateResolved = true;
              lastResolvedAuthUser = null;
              this.notifyListeners(null);
              return;
            }
            Storage.setCurrentUserId(fbUser.uid);
            let user = null;
            let existedInFirestore = false;
            let needsRemoteNameFix = false;
            try {
              const docSnap = await getDoc(doc(db, 'users', fbUser.uid));
              if (docSnap.exists()) {
                existedInFirestore = true;
                user = normalizeUserTimestamps({ id: docSnap.id, ...docSnap.data() });
              }
            } catch (_) {}
            if (!user) {
              user = await UserService.getUserById(fbUser.uid);
            }
            if (!user) {
              user = await UserService.getUserByEmail(fbUser.email);
            }
            if (!user) {
              const initialMatch = INITIAL_DATA.users.find(u => 
                u.id === fbUser.uid || 
                (u.email && u.email.toLowerCase() === (fbUser.email || '').toLowerCase())
              );
              if (initialMatch) {
                user = { ...initialMatch, id: fbUser.uid };
              }
            }
            if (!user && fbUser.uid === '8GqPbLceefR8mfVBLzKPCMGmIUj2') {
              user = {
                id: '8GqPbLceefR8mfVBLzKPCMGmIUj2',
                name: 'عبدالرحمن باوزير',
                email: fbUser.email || '8GqPbLceefR8mfVBLzKPCMGmIUj2@taaheeltaskforce.com',
                role: 'student',
                mahadId: 'mahd_takween_naseem',
                mahadName: 'تكوين النسيم',
                createdAt: '2026-09-01T08:00:00Z'
              };
            }
            if (fbUser.uid === 'OMMQ3zkyVFMVkNxf86pdJS7SHnL2') {
              user = {
                ...(user || {}),
                id: 'OMMQ3zkyVFMVkNxf86pdJS7SHnL2',
                name: user?.name || 'مشرفو المحاضن',
                email: fbUser.email || user?.email || 'mahad.supervisors@taaheeltaskforce.com',
                role: 'mahad_supervisor',
                createdAt: user?.createdAt || '2026-09-01T08:00:00Z'
              };
            }
            if (
              TECH_SUPPORT_UIDS.includes(fbUser.uid) ||
              (fbUser.email || '').toLowerCase() === TECH_SUPPORT_EMAIL ||
              user?.role === 'tech_support'
            ) {
              user = {
                ...(user || {}),
                id: fbUser.uid,
                name: user?.name || 'الدعم الفني',
                email: fbUser.email || user?.email || TECH_SUPPORT_EMAIL,
                role: 'tech_support',
                createdAt: user?.createdAt || new Date().toISOString()
              };
            }
            if (user) {
              const remoteFixPatch = {};
              if (user.id === 'lNvo1cqasUZA4oct1q3BMgR0B4I3' && user.name === 'إبراهيم أنس فالته') {
                user.name = 'إبراهيم أنس فلاتة';
                remoteFixPatch.name = user.name;
                needsRemoteNameFix = true;
              }
              if (user.id === '9lV2DtkzTxguTjRsNOGZuhWXxsN2' && user.phone !== '+966 50 325 5030') {
                user.phone = '+966 50 325 5030';
                remoteFixPatch.phone = user.phone;
                needsRemoteNameFix = true;
              }
              if (user.id === 'BxdmnHxCmTb93SrShyiUfKIL3ji2' && user.phone !== '+966 54 845 8523') {
                user.phone = '+966 54 845 8523';
                remoteFixPatch.phone = user.phone;
                needsRemoteNameFix = true;
              }
              if (user.category !== undefined) {
                delete user.category;
                if (existedInFirestore) {
                  remoteFixPatch.category = deleteField();
                  needsRemoteNameFix = true;
                }
              }
              normalizeUserTimestamps(user);
              user.email = fbUser.email || user.email;
              Storage.addStudent(user);
              if (user.role !== 'mahad_supervisor') {
                // Sync official server timestamp without blocking app shell startup
                syncUserLastLoginWithServer(fbUser, user, {
                  existedInFirestore,
                  extraPatch: needsRemoteNameFix ? remoteFixPatch : {},
                  force: false
                }).catch(() => {});
              }
            }
            authStateResolved = true;
            lastResolvedAuthUser = user || null;
            this.notifyListeners(user || null);
          } else {
            // No verified Firebase Auth session: clear any stale local session
            Storage.setCurrentUserId(null);
            authStateResolved = true;
            lastResolvedAuthUser = null;
            this.notifyListeners(null);
          }
        } catch (err) {
          console.warn('Firebase Auth state transition caught:', err);
          if (auth.currentUser && !DELETED_STUDENT_UIDS.includes(auth.currentUser.uid)) {
            const fallbackUser = UserService.getAllLocalUsers().find(u => u.id === auth.currentUser.uid) || null;
            authStateResolved = true;
            lastResolvedAuthUser = fallbackUser;
            this.notifyListeners(fallbackUser);
          } else {
            Storage.setCurrentUserId(null);
            authStateResolved = true;
            lastResolvedAuthUser = null;
            this.notifyListeners(null);
          }
        }
      });
    }

    return () => {
      authStateListeners = authStateListeners.filter(l => l !== listener);
    };
  },

  notifyListeners(user) {
    for (const listener of authStateListeners) {
      try {
        listener(user);
      } catch (err) {
        console.error('Error in auth state listener:', err);
      }
    }
  },

  /**
   * Get the currently authenticated Firebase user profile
   */
  async getCurrentUser() {
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try { await auth.authStateReady(); } catch (_) {}
    }
    if (!auth.currentUser) {
      Storage.setCurrentUserId(null);
      return null;
    }
    if (DELETED_STUDENT_UIDS.includes(auth.currentUser.uid)) {
      try { await fbSignOut(auth); } catch (_) {}
      Storage.setCurrentUserId(null);
      return null;
    }
    const user = await UserService.getUserById(auth.currentUser.uid);
    return user || null;
  },

  /**
   * Login with email and password (strictly verified via Firebase Authentication)
   */
  async loginWithEmail(email, password) {
    if (!email) throw new Error('يرجى إدخال البريد الإلكتروني.');
    if (!password) throw new Error('يرجى إدخال كلمة المرور.');
    const rawInput = email.trim();
    const cleanEmail = rawInput.toLowerCase();

    // Block deleted accounts immediately
    if (DELETED_STUDENT_UIDS.some(delId => cleanEmail.includes(delId.toLowerCase()))) {
      throw new Error('تم حذف هذا الحساب نهائياً من المنصة.');
    }

    // Firebase Auth passwords are always at least 6 characters — reject shorter passwords immediately
    if (password.length < 6) {
      throw new Error('كلمة المرور غير صحيحة، يرجى التأكد من كتابتها كاملة (6 خانات على الأقل).');
    }

    // Resolve canonical email if user entered a known alias or UID, but ALWAYS authenticate via Firebase Auth
    let targetAuthEmail = rawInput;
    if (!cleanEmail.includes('@')) {
      const localMatch =
        INITIAL_DATA.users.find(u => u.id === rawInput) ||
        UserService.getAllLocalUsers().find(u => u.id === rawInput);
      if (localMatch && localMatch.email && localMatch.email.includes('@')) {
        targetAuthEmail = localMatch.email;
      } else {
        throw new Error('صيغة البريد الإلكتروني غير صالحة.');
      }
    }

    const resolveAndSyncProfile = async (cred) => {
      if (DELETED_STUDENT_UIDS.includes(cred.user.uid)) {
        try { await fbSignOut(auth); } catch (_) {}
        throw new Error('تم حذف هذا الحساب نهائياً من المنصة.');
      }
      // Link by UID directly: fetch users/{cred.user.uid} directly from Firestore first
      let user = null;
      let existedInFirestore = false;
      try {
        const docSnap = await getDoc(doc(db, 'users', cred.user.uid));
        if (docSnap.exists()) {
          existedInFirestore = true;
          user = normalizeUserTimestamps({ id: docSnap.id, ...docSnap.data() });
        }
      } catch (e) {
        console.warn('Direct Firestore users/{uid} fetch notice:', e);
      }
      if (!user) {
        user = await UserService.getUserById(cred.user.uid);
      }
      if (!user) {
        user = await UserService.getUserByEmail(cred.user.email);
      }
      if (!user) {
        const foundInInitial = INITIAL_DATA.users.find(u => 
          u.id === cred.user.uid || 
          (u.email && u.email.toLowerCase() === cleanEmail) ||
          (cred.user.email && u.email && u.email.toLowerCase() === cred.user.email.toLowerCase())
        );
        if (foundInInitial) {
          user = { ...foundInInitial, id: cred.user.uid };
        }
      }
      // Explicit fallback for Abdulrahman Bawazeer (8GqPbLceefR8mfVBLzKPCMGmIUj2)
      if (!user && (cred.user.uid === '8GqPbLceefR8mfVBLzKPCMGmIUj2' || cleanEmail.includes('8gqpblceefr8mfvblzkpcmgmiuj2') || cleanEmail.includes('2il7bvfdzhebzouxug1og0pxls53'))) {
        user = {
          id: '8GqPbLceefR8mfVBLzKPCMGmIUj2',
          name: 'عبدالرحمن باوزير',
          email: cred.user.email || '8GqPbLceefR8mfVBLzKPCMGmIUj2@taaheeltaskforce.com',
          role: 'student',
          mahadId: 'mahd_takween_naseem',
          mahadName: 'تكوين النسيم',
          createdAt: '2026-09-01T08:00:00Z'
        };
      }
      if (cred.user.uid === 'OMMQ3zkyVFMVkNxf86pdJS7SHnL2') {
        user = {
          ...(user || {}),
          id: 'OMMQ3zkyVFMVkNxf86pdJS7SHnL2',
          name: user?.name || 'مشرفو المحاضن',
          email: cred.user.email || user?.email || 'mahad.supervisors@taaheeltaskforce.com',
          role: 'mahad_supervisor',
          createdAt: user?.createdAt || '2026-09-01T08:00:00Z'
        };
      }
      if (
        TECH_SUPPORT_UIDS.includes(cred.user.uid) ||
        (cred.user.email || '').toLowerCase() === TECH_SUPPORT_EMAIL ||
        user?.role === 'tech_support'
      ) {
        user = {
          ...(user || {}),
          id: cred.user.uid,
          name: user?.name || 'الدعم الفني',
          email: cred.user.email || user?.email || TECH_SUPPORT_EMAIL,
          role: 'tech_support',
          createdAt: user?.createdAt || new Date().toISOString()
        };
      }
      if (!user) {
        TechSupportService.logError({
          category: 'auth',
          code: 'missing_firestore_profile',
          message: `Authenticated user missing Firestore profile: ${cred.user.uid}`,
          context: cred.user.email || ''
        });
        try { await fbSignOut(auth); } catch (_) {}
        throw new Error(`تمت المصادقة في Firebase بنجاح لكن لم يتم العثور على سجل بيانات للطالب في Firestore للـ UID: ${cred.user.uid}`);
      }

      const extraPatch = {};
      if (user.id === 'lNvo1cqasUZA4oct1q3BMgR0B4I3' && user.name === 'إبراهيم أنس فالته') {
        user.name = 'إبراهيم أنس فلاتة';
        extraPatch.name = user.name;
      }
      if (user.id === '9lV2DtkzTxguTjRsNOGZuhWXxsN2' && user.phone !== '+966 50 325 5030') {
        user.phone = '+966 50 325 5030';
        extraPatch.phone = user.phone;
      }
      if (user.id === 'BxdmnHxCmTb93SrShyiUfKIL3ji2' && user.phone !== '+966 54 845 8523') {
        user.phone = '+966 54 845 8523';
        extraPatch.phone = user.phone;
      }
      const hadLegacyCategory = user.category !== undefined;
      if (hadLegacyCategory) {
        delete user.category;
        if (existedInFirestore) {
          extraPatch.category = deleteField();
        }
      }
      normalizeUserTimestamps(user);
      if (cred.user.email && user.email !== cred.user.email) {
        user.email = cred.user.email;
        extraPatch.email = cred.user.email;
      } else {
        user.email = cred.user.email || user.email;
      }
      Storage.addStudent(user);
      Storage.setCurrentUserId(user.id);

      // Record official Firestore server timestamp for lastLoginAt (skip for read-only mahad_supervisor role)
      if (user.role !== 'mahad_supervisor') {
        await syncUserLastLoginWithServer(cred.user, user, {
          existedInFirestore,
          extraPatch,
          force: true
        });
      }

      authStateResolved = true;
      lastResolvedAuthUser = user;
      this.notifyListeners(user);
      return user;
    };

    try {
      const cred = await signInWithEmailAndPassword(auth, targetAuthEmail, password);
      if (cred && cred.user) {
        return await resolveAndSyncProfile(cred);
      }
      throw new Error('تعذر إتمام تسجيل الدخول عبر السحابة.');
    } catch (fbErr) {
      // If user entered an alias email mapped to a different canonical Firebase email, try Firebase Auth once with canonical email
      if (fbErr.code === 'auth/invalid-credential' || fbErr.code === 'auth/user-not-found') {
        const aliasUser = await UserService.getUserByEmail(rawInput);
        if (aliasUser?.email && aliasUser.email.toLowerCase() !== targetAuthEmail.toLowerCase()) {
          try {
            const retryCred = await signInWithEmailAndPassword(auth, aliasUser.email, password);
            if (retryCred && retryCred.user) {
              return await resolveAndSyncProfile(retryCred);
            }
          } catch (_) {
            // Fall through to report standard authentication error
          }
        }
      }

      console.error('Firebase Auth error:', fbErr.code, fbErr.message);
      if (fbErr.code === 'auth/operation-not-allowed') {
        throw new Error('خطأ في إعدادات Firebase (auth/operation-not-allowed): موفّر تسجيل الدخول (Email/Password) غير مفعّل في مشروع Firebase الحالي. يرجى تفعيله من كونسول Firebase.');
      } else if (fbErr.code === 'auth/wrong-password') {
        throw new Error('كلمة المرور غير صحيحة، يرجى المحاولة مجددًا.');
      } else if (fbErr.code === 'auth/invalid-credential') {
        throw new Error('بيانات الدخول غير صحيحة (البريد الإلكتروني أو كلمة المرور).');
      } else if (fbErr.code === 'auth/user-not-found') {
        throw new Error('لم يتم العثور على حساب بهذا البريد الإلكتروني.');
      } else if (fbErr.code === 'auth/too-many-requests') {
        throw new Error('تم حظر المحاولات مؤقتًا لكثرة المحاولات الخاطئة. يرجى الانتظار قليلاً.');
      } else if (fbErr.code === 'auth/invalid-email') {
        throw new Error('صيغة البريد الإلكتروني غير صالحة.');
      } else if (fbErr.code === 'auth/network-request-failed') {
        throw new Error('تعذر الاتصال بالإنترنت للتحقق من بيانات الدخول. يرجى التحقق من الشبكة والمحاولة مجدداً.');
      } else if (fbErr.message && !fbErr.message.includes('auth/')) {
        throw fbErr;
      } else {
        throw new Error('فشل تسجيل الدخول، يرجى التحقق من البريد الإلكتروني وكلمة المرور.');
      }
    }
  },

  /**
   * Logout current user
   */
  async logout() {
    try {
      await fbSignOut(auth);
    } catch (_) {}
    Storage.setCurrentUserId(null);
    authStateResolved = true;
    lastResolvedAuthUser = null;
    this.notifyListeners(null);
    return true;
  }
};
