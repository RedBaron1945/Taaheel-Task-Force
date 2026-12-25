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
import { 
  auth, 
  signInWithEmailAndPassword, 
  fbSignOut, 
  onAuthStateChanged,
  db,
  doc,
  getDoc,
  setDoc,
  deleteField
} from './firebase.js';

let authStateListeners = [];
let firebaseAuthInitialized = false;
let authStateResolved = false;
let lastResolvedAuthUser = null;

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
                user = { id: docSnap.id, ...docSnap.data() };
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
              user.email = fbUser.email || user.email;
              Storage.addStudent(user);
              if (user.role !== 'mahad_supervisor' && (!existedInFirestore || needsRemoteNameFix)) {
                try {
                  if (existedInFirestore && needsRemoteNameFix) {
                    await setDoc(doc(db, 'users', fbUser.uid), remoteFixPatch, { merge: true });
                  } else {
                    await setDoc(doc(db, 'users', fbUser.uid), user, { merge: true });
                  }
                } catch (_) {}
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
      try {
        const docSnap = await getDoc(doc(db, 'users', cred.user.uid));
        if (docSnap.exists()) {
          user = { id: docSnap.id, ...docSnap.data() };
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
      if (!user) {
        try { await fbSignOut(auth); } catch (_) {}
        throw new Error(`تمت المصادقة في Firebase بنجاح لكن لم يتم العثور على سجل بيانات للطالب في Firestore للـ UID: ${cred.user.uid}`);
      }

      if (user.id === 'lNvo1cqasUZA4oct1q3BMgR0B4I3' && user.name === 'إبراهيم أنس فالته') {
        user.name = 'إبراهيم أنس فلاتة';
      }
      if (user.id === '9lV2DtkzTxguTjRsNOGZuhWXxsN2' && user.phone !== '+966 50 325 5030') {
        user.phone = '+966 50 325 5030';
      }
      if (user.id === 'BxdmnHxCmTb93SrShyiUfKIL3ji2' && user.phone !== '+966 54 845 8523') {
        user.phone = '+966 54 845 8523';
      }
      const hadLegacyCategory = user.category !== undefined;
      if (hadLegacyCategory) {
        delete user.category;
      }
      user.email = cred.user.email || user.email;
      Storage.addStudent(user);
      Storage.setCurrentUserId(user.id);

      // Self-heal document directly in Cloud Firestore (skip for read-only mahad_supervisor role)
      if (user.role !== 'mahad_supervisor') {
        try {
          const syncPayload = hadLegacyCategory ? { ...user, category: deleteField() } : user;
          await setDoc(doc(db, 'users', cred.user.uid), syncPayload, { merge: true });
        } catch (fsErr) {
          console.warn('Auto-sync user doc to Firestore notice:', fsErr);
        }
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
