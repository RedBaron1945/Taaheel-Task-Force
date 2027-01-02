/**
 * Firebase Client Initialization & Firestore Access Layer
 * Project: taaheeltaskforce
 */

import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  onAuthStateChanged, 
  signInWithEmailAndPassword, 
  signOut as fbSignOut 
} from 'firebase/auth';
import { 
  initializeFirestore, 
  doc, 
  getDoc, 
  getDocFromServer,
  setDoc, 
  updateDoc,
  deleteDoc,
  getDocs, 
  getDocsFromServer,
  collection, 
  query, 
  where, 
  orderBy,
  limit,
  startAfter,
  onSnapshot,
  writeBatch,
  deleteField,
  serverTimestamp,
  persistentLocalCache,
  persistentMultipleTabManager 
} from 'firebase/firestore';
import {
  getMessaging,
  getToken as fbGetToken,
  onMessage as fbOnMessage,
  isSupported as fbIsMessagingSupported
} from 'firebase/messaging';

export {
  signInWithEmailAndPassword,
  fbSignOut,
  onAuthStateChanged,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  getDocsFromServer,
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  onSnapshot,
  writeBatch,
  deleteField,
  serverTimestamp,
  persistentLocalCache,
  persistentMultipleTabManager,
  fbGetToken as getFcmToken,
  fbOnMessage as onFcmMessage,
  fbIsMessagingSupported as isMessagingSupported
};

import firebaseConfig from '../firebase-config.json';

// Initialize Firebase App
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Initialize Firestore with persistent IndexedDB multi-tab cache and auto-detected transport
let firestoreInstance;
try {
  firestoreInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    experimentalAutoDetectLongPolling: true
  }, firebaseConfig.firestoreDatabaseId || '(default)');
} catch (_) {
  firestoreInstance = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true
  }, firebaseConfig.firestoreDatabaseId || '(default)');
}

export const db = firestoreInstance;

let messagingInstance = null;
/**
 * Safely initialize Firebase Cloud Messaging only when supported by the current browser/PWA context
 */
export async function getMessagingInstance() {
  if (messagingInstance) return messagingInstance;
  try {
    const supported = await fbIsMessagingSupported();
    if (!supported) return null;
    messagingInstance = getMessaging(app);
    return messagingInstance;
  } catch (_) {
    return null;
  }
}

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
