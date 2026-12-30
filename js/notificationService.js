/**
 * Notification Service for Platform «مرحلة التأهيل»
 * Supports Android & iOS (Apple Safari PWA 16.4+) Push Notifications,
 * Automatic Trigger Rules, Custom Supervisor Broadcasts, and In-App Inbox.
 */

import {
  db,
  auth,
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  getDocs,
  query,
  where,
  limit,
  onSnapshot,
  writeBatch,
  getMessagingInstance,
  getFcmToken,
  onFcmMessage,
  isMessagingSupported
} from './firebase.js';
import { isDeletedStudent } from './storage.js';
import { UserService } from './userService.js';

const LOCAL_KEYS = {
  AUTO_RULES: 'taheel_notif_auto_rules_v1',
  SEEN_IDS: 'taheel_notif_seen_ids_v1',
  DISMISSED_IDS: 'taheel_notif_dismissed_ids_v1',
  OS_SHOWN_IDS: 'taheel_notif_os_shown_ids_v1',
  DEVICE_ID: 'taheel_notif_device_id_v1',
  DISMISSED_BANNER: 'taheel_notif_banner_dismissed_v1',
  SENT_LOG: 'taheel_notif_sent_log_v1',
  FCM_TOKEN: 'taheel_notif_fcm_token_v1',
  FCM_TOKEN_UID: 'taheel_notif_fcm_uid_v1',
  FCM_LAST_SYNC: 'taheel_notif_fcm_sync_v1',
  DELIVERY_STATS: 'taheel_notif_delivery_stats_v1'
};

export const DEFAULT_AUTO_RULES = {
  on_new_assignment: {
    enabled: true,
    title: 'تكليف جديد في مرحلة التأهيل',
    body: 'تم إضافة تكليف جديد بعنوان «{assignmentTitle}». بادر بالدخول والإنجاز قبل انتهاء المهلة!'
  },
  on_absence_recorded: {
    enabled: true,
    title: 'تنبيه تسجيل غياب',
    body: 'أخي {studentName}، تم تسجيل غيابك في جلسة {date}. نأمل الحرص على الحضور أو رفع العذر مسبقاً.'
  },
  on_excused_recorded: {
    enabled: true,
    title: 'تسجيل اعتذار عن الجلسة',
    body: 'أخي {studentName}، تم تسجيل اعتذارك في جلسة {date} بنجاح. نسأل الله لك التوفيق والسداد.'
  }
};

function getOrCreateDeviceId() {
  try {
    let id = localStorage.getItem(LOCAL_KEYS.DEVICE_ID);
    if (!id) {
      id = 'dev_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now().toString(36);
      localStorage.setItem(LOCAL_KEYS.DEVICE_ID, id);
    }
    return id;
  } catch (_) {
    return 'dev_default';
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export const NotificationService = {
  _inboxUnsub: null,
  _fcmForegroundUnsub: null,
  _swMessageHandler: null,
  _tokenRefreshListenerAttached: false,
  _cachedInbox: [],
  _cachedRules: null,
  _pushConfig: { vapidPublicKey: '', workerUrl: '' },

  /**
   * Detect current device platform & PWA/Notification capabilities
   */
  getEnvironmentInfo() {
    const ua = (typeof navigator !== 'undefined' ? navigator.userAgent : '').toLowerCase();
    const isIOS = /iphone|ipad|ipod/.test(ua) || (ua.includes('mac') && typeof document !== 'undefined' && 'ontouchend' in document);
    const isAndroid = /android/.test(ua);
    const platform = isIOS ? 'ios' : (isAndroid ? 'android' : 'desktop');

    const isStandalone = typeof window !== 'undefined' && (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator && window.navigator.standalone === true)
    );

    const hasNotificationApi = typeof window !== 'undefined' && 'Notification' in window;
    const hasServiceWorker = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    const hasPushManager = typeof window !== 'undefined' && 'PushManager' in window;
    const permission = hasNotificationApi ? Notification.permission : 'unsupported';

    return {
      platform,
      isIOS,
      isAndroid,
      isStandalone,
      hasNotificationApi,
      hasServiceWorker,
      hasPushManager,
      permission,
      requiresIOSInstall: isIOS && !isStandalone,
      canActivateNow: hasNotificationApi && permission !== 'denied' && (!isIOS || isStandalone)
    };
  },

  getSeenIds() {
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.SEEN_IDS);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  },

  getDismissedIds() {
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.DISMISSED_IDS);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  },

  getOsShownIds() {
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.OS_SHOWN_IDS);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  },

  markOsShownIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      const shown = this.getOsShownIds();
      ids.forEach(id => { if (id) shown.add(id); });
      localStorage.setItem(LOCAL_KEYS.OS_SHOWN_IDS, JSON.stringify(Array.from(shown).slice(-250)));
    } catch (_) {}
  },

  markSeenIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      const seen = this.getSeenIds();
      ids.forEach(id => { if (id) seen.add(id); });
      const trimmed = Array.from(seen).slice(-250);
      localStorage.setItem(LOCAL_KEYS.SEEN_IDS, JSON.stringify(trimmed));
      this.markOsShownIds(ids);
      window.dispatchEvent(new CustomEvent('notifications-inbox-updated', { detail: this.getInboxItems() }));
    } catch (_) {}
  },

  dismissInboxIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      const dismissed = this.getDismissedIds();
      ids.forEach(id => { if (id) dismissed.add(id); });
      localStorage.setItem(LOCAL_KEYS.DISMISSED_IDS, JSON.stringify(Array.from(dismissed).slice(-250)));
      this.markSeenIds(ids);
    } catch (_) {}
  },

  getUnreadCount() {
    const seen = this.getSeenIds();
    const dismissed = this.getDismissedIds();
    return this._cachedInbox.filter(n => n && n.id && !dismissed.has(n.id) && !seen.has(n.id)).length;
  },

  getInboxItems() {
    const dismissed = this.getDismissedIds();
    return this._cachedInbox.filter(n => n && n.id && !dismissed.has(n.id));
  },

  isBannerDismissed() {
    try {
      return localStorage.getItem(LOCAL_KEYS.DISMISSED_BANNER) === 'true';
    } catch (_) {
      return false;
    }
  },

  dismissBanner() {
    try {
      localStorage.setItem(LOCAL_KEYS.DISMISSED_BANNER, 'true');
    } catch (_) {}
  },

  /**
   * Display an OS notification via active Service Worker (fallback to window.Notification)
   */
  async showLocalOSNotification(title, body, tag = null, url = '/') {
    if (typeof window !== 'undefined' && window.__taheelExamFocusActive) return false;
    const env = this.getEnvironmentInfo();
    if (!env.hasNotificationApi || Notification.permission !== 'granted') return false;

    const cleanTag = tag || ('taheel-' + Date.now());
    try {
      if (env.hasServiceWorker) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.getNotifications === 'function' && tag) {
          try {
            const existing = await reg.getNotifications({ tag: cleanTag });
            if (existing && existing.length > 0) return false;
          } catch (_) {}
        }
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title || 'مرحلة التأهيل', {
            body: body || '',
            icon: '/pwa-192x192.png',
            badge: '/favicon-32x32.png',
            dir: 'rtl',
            lang: 'ar',
            tag: cleanTag,
            renotify: false,
            vibrate: [140, 60, 140],
            data: { url }
          });
          return true;
        }
      }
      new Notification(title || 'مرحلة التأهيل', {
        body: body || '',
        icon: '/pwa-192x192.png',
        dir: 'rtl',
        lang: 'ar',
        tag: cleanTag
      });
      return true;
    } catch (err) {
      console.warn('OS Notification display notice:', err);
      return false;
    }
  },

  /**
   * Resolve Firebase Web Push VAPID Public Key from Firestore settings or Vite env
   */
  resolveVapidPublicKey() {
    let envKey = '';
    try {
      envKey = (import.meta.env && import.meta.env.VITE_FIREBASE_VAPID_KEY) || '';
    } catch (_) {}
    return String(this._pushConfig.vapidPublicKey || envKey || '').trim();
  },

  /**
   * Check whether FCM is supported in the current browser/PWA context
   */
  async isFcmBrowserSupported() {
    try {
      return Boolean(await isMessagingSupported());
    } catch (_) {
      return false;
    }
  },

  /**
   * Ensure a real Firebase Auth session exists before registering any device token
   */
  async ensureRealFirebaseAuth() {
    if (!auth.currentUser && typeof auth.authStateReady === 'function') {
      try {
        await Promise.race([auth.authStateReady(), new Promise(resolve => setTimeout(resolve, 500))]);
      } catch (_) {}
    }
    return auth.currentUser || null;
  },

  /**
   * Obtain/refresh FCM token via existing /sw.js registration and persist cleanly without duplicates
   */
  async obtainAndSyncFcmToken(user, { forceSync = false } = {}) {
    const env = this.getEnvironmentInfo();
    if (env.requiresIOSInstall) {
      return { token: null, reason: 'ios_install_required' };
    }
    if (!env.hasNotificationApi || Notification.permission !== 'granted') {
      return { token: null, reason: 'permission_not_granted' };
    }

    const fbUser = await this.ensureRealFirebaseAuth();
    if (!fbUser || !fbUser.uid) {
      return { token: null, reason: 'no_firebase_auth_session' };
    }

    const supported = await this.isFcmBrowserSupported();
    if (!supported) {
      return { token: null, reason: 'fcm_unsupported' };
    }

    const vapidKey = this.resolveVapidPublicKey();
    if (!vapidKey) {
      return { token: null, reason: 'missing_vapid_key' };
    }

    try {
      const registration = await navigator.serviceWorker.ready;
      const messaging = await getMessagingInstance();
      if (!messaging || !registration) {
        return { token: null, reason: 'messaging_unavailable' };
      }

      const fcmToken = await getFcmToken(messaging, {
        vapidKey,
        serviceWorkerRegistration: registration
      });
      if (!fcmToken) {
        return { token: null, reason: 'empty_token' };
      }

      const prevToken = localStorage.getItem(LOCAL_KEYS.FCM_TOKEN) || '';
      const prevUid = localStorage.getItem(LOCAL_KEYS.FCM_TOKEN_UID) || '';
      const lastSyncTs = Number(localStorage.getItem(LOCAL_KEYS.FCM_LAST_SYNC) || 0);
      const tokenRotated = prevToken !== fcmToken || prevUid !== fbUser.uid;
      const staleSync = (Date.now() - lastSyncTs) > 6 * 60 * 60 * 1000;

      const deviceId = getOrCreateDeviceId();
      const subDocId = `${fbUser.uid}_${deviceId}`;
      let needsSync = Boolean(forceSync || tokenRotated || staleSync);

      // Self-heal: verify Firestore doc still exists and has this exact fcmToken
      if (!needsSync) {
        try {
          const existingSnap = await getDoc(doc(db, 'push_subscriptions', subDocId));
          if (!existingSnap.exists()) {
            needsSync = true;
          } else {
            const existingData = existingSnap.data() || {};
            if (existingData.fcmToken !== fcmToken || existingData.permission !== 'granted') {
              needsSync = true;
            }
          }
        } catch (_) {
          needsSync = true;
        }
      }

      if (needsSync) {
        const nowIso = new Date().toISOString();
        const allowedRoles = new Set(['supervisor', 'admin', 'attendance', 'attendanceAdmin', 'mahad_supervisor', 'student']);
        const safeRole = allowedRoles.has(user?.role) ? user.role : 'student';
        await setDoc(doc(db, 'push_subscriptions', subDocId), {
          id: subDocId,
          userId: fbUser.uid,
          userName: String(user?.name || '').slice(0, 120),
          role: safeRole,
          mahadId: String(user?.mahadId || '').slice(0, 80),
          platform: env.platform,
          isStandalone: env.isStandalone,
          permission: 'granted',
          hasPushSubscription: true,
          fcmToken,
          fcmUpdatedAt: nowIso,
          deviceId,
          provider: 'fcm',
          updatedAt: nowIso
        }, { merge: true });

        localStorage.setItem(LOCAL_KEYS.FCM_TOKEN, fcmToken);
        localStorage.setItem(LOCAL_KEYS.FCM_TOKEN_UID, fbUser.uid);
        localStorage.setItem(LOCAL_KEYS.FCM_LAST_SYNC, String(Date.now()));
      }

      return { token: fcmToken, rotated: tokenRotated };
    } catch (err) {
      const code = err?.code || '';
      if (code === 'messaging/permission-blocked') {
        throw new Error('تم حظر إذن الإشعارات من المتصفح. يرجى السماح بالإشعارات من إعدادات الموقع.');
      }
      if (code === 'messaging/unsupported-browser') {
        return { token: null, reason: 'fcm_unsupported' };
      }
      console.warn('FCM getToken notice:', err);
      return { token: null, reason: code || 'token_error' };
    }
  },

  async handleIncomingForegroundPayload(item, onNewNotification = null, { skipOsNotification = false } = {}) {
    if (!item) return;
    const id = item.id || `fcm_${Date.now()}`;
    const title = item.title || 'مرحلة التأهيل';
    const body = item.body || '';
    const url = item.url || '/';
    const tag = item.tag || `taheel-${id}`;

    const dismissed = this.getDismissedIds();
    const seen = this.getSeenIds();
    if (dismissed.has(id) || seen.has(id)) {
      if (item.id) this.markOsShownIds([item.id]);
      return;
    }

    // Ensure arriving foreground push appears once in inbox (deduped by id or identical title+body within 90s)
    const nowMs = Date.now();
    const alreadyInInbox = this._cachedInbox.some(n => {
      if (n.id === id) return true;
      if (n.title === title && n.body === body) {
        const ts = Date.parse(n.createdAt || '');
        if (Number.isFinite(ts) && Math.abs(nowMs - ts) < 90000) return true;
      }
      return false;
    });
    if (!alreadyInInbox) {
      this._cachedInbox = [
        {
          id,
          title,
          body,
          url,
          type: item.type || 'custom',
          senderName: item.senderName || 'محمد الشواحي',
          createdAt: item.createdAt || new Date().toISOString()
        },
        ...this._cachedInbox
      ];
      window.dispatchEvent(new CustomEvent('notifications-inbox-updated', { detail: this.getInboxItems() }));
    }

    if (typeof window !== 'undefined' && window.__taheelExamFocusActive) {
      return;
    }

    if (item.id) {
      const shown = this.getOsShownIds();
      if (shown.has(item.id)) return;
      this.markOsShownIds([item.id]);
    }

    if (!skipOsNotification && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      await this.showLocalOSNotification(title, body, tag, url);
    }

    window.dispatchEvent(new CustomEvent('fcm-foreground-message', {
      detail: { id, title, body, url }
    }));

    if (typeof onNewNotification === 'function') {
      onNewNotification({ id, title, body, url });
    }
  },

  attachServiceWorkerBridge(onNewNotification = null) {
    if (this._swMessageHandler || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    this._swMessageHandler = (event) => {
      const msg = event?.data;
      if (!msg) return;
      if (msg.type === 'MARK_NOTIF_SHOWN' && msg.id) {
        this.markOsShownIds([msg.id]);
      } else if (msg.type === 'FCM_PUSH_DISPLAYED' && msg.payload) {
        this.handleIncomingForegroundPayload(msg.payload, onNewNotification, { skipOsNotification: true }).catch(() => {});
      } else if (msg.type === 'FCM_PUSH_PAYLOAD' && msg.payload) {
        this.handleIncomingForegroundPayload(msg.payload, onNewNotification).catch(() => {});
      }
    };
    navigator.serviceWorker.addEventListener('message', this._swMessageHandler);
  },

  /**
   * Listen to foreground FCM messages while the site is open (deduped against SW & Firestore onSnapshot)
   */
  async initForegroundFcmListener(onNewNotification = null) {
    this.attachServiceWorkerBridge(onNewNotification);
    if (this._fcmForegroundUnsub) return this._fcmForegroundUnsub;

    const supported = await this.isFcmBrowserSupported();
    if (!supported) return () => {};

    const messaging = await getMessagingInstance();
    if (!messaging) return () => {};

    try {
      this._fcmForegroundUnsub = onFcmMessage(messaging, async (payload) => {
        const notif = payload?.notification || {};
        const data = payload?.data || {};
        const id = data.id || payload?.messageId || null;
        await this.handleIncomingForegroundPayload({
          id,
          title: data.title || notif.title || 'مرحلة التأهيل',
          body: data.body || notif.body || '',
          url: data.url || '/',
          tag: data.tag || (id ? `taheel-${id}` : undefined)
        }, onNewNotification);
      });
      return this._fcmForegroundUnsub;
    } catch (err) {
      console.warn('FCM foreground listener notice:', err);
      return () => {};
    }
  },

  /**
   * Attach periodic/focus FCM token refresh checker (Modular SDK replaces onTokenRefresh with getToken checks)
   */
  attachTokenRefreshWatcher(user) {
    if (this._tokenRefreshListenerAttached || typeof document === 'undefined') return;
    this._tokenRefreshListenerAttached = true;

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      if (!auth.currentUser) return;
      const lastSyncTs = Number(localStorage.getItem(LOCAL_KEYS.FCM_LAST_SYNC) || 0);
      if (Date.now() - lastSyncTs > 6 * 60 * 60 * 1000) {
        this.obtainAndSyncFcmToken(user).catch(() => {});
      }
    });
  },

  /**
   * Request permission & register device for Android / iOS PWA notifications (FCM + Legacy Web Push fallback)
   */
  async enableNotificationsForUser(user) {
    const env = this.getEnvironmentInfo();

    if (env.requiresIOSInstall) {
      throw new Error('IOS_INSTALL_REQUIRED');
    }

    if (!env.hasNotificationApi || !env.hasServiceWorker) {
      throw new Error('المتصفح الحالي لا يدعم إشعارات النظام.');
    }

    const fbUser = await this.ensureRealFirebaseAuth();
    if (!fbUser) {
      throw new Error('يلزم تسجيل الدخول بجلسة حساب موثقة قبل تفعيل الإشعارات السحابية.');
    }

    let permission = Notification.permission;
    if (permission !== 'granted') {
      permission = await Notification.requestPermission();
    }

    if (permission === 'denied') {
      throw new Error('تم رفض إذن الإشعارات من إعدادات المتصفح. يمكنك إعادة تفعيله من إعدادات الموقع في المتصفح.');
    }
    if (permission !== 'granted') {
      throw new Error('لم يتم منح إذن الإشعارات.');
    }

    // Load notification settings & VAPID public key
    await this.getNotificationConfig();
    const vapidKey = this.resolveVapidPublicKey();

    // 1. Register with Firebase Cloud Messaging (FCM) using current /sw.js
    const fcmResult = await this.obtainAndSyncFcmToken(user, { forceSync: true });
    await this.initForegroundFcmListener();
    this.attachTokenRefreshWatcher(user);

    // 2. Preserve legacy PushManager subscription compatibility without wiping existing subscriptions
    let subscriptionJson = null;
    if (env.hasServiceWorker && env.hasPushManager) {
      try {
        const reg = await navigator.serviceWorker.ready;
        let existingSub = await reg.pushManager.getSubscription();
        if (!existingSub && vapidKey) {
          existingSub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey)
          });
        }
        if (existingSub) {
          subscriptionJson = existingSub.toJSON();
        }
      } catch (subErr) {
        console.warn('PushManager subscription notice:', subErr);
      }
    }

    let savedToCloud = Boolean(fcmResult?.token);
    if (fbUser && subscriptionJson && subscriptionJson.endpoint) {
      const deviceId = getOrCreateDeviceId();
      const subDocId = `${fbUser.uid}_${deviceId}`;
      const allowedRoles = new Set(['supervisor', 'admin', 'attendance', 'attendanceAdmin', 'mahad_supervisor', 'student']);
      const safeRole = allowedRoles.has(user?.role) ? user.role : 'student';
      const record = {
        id: subDocId,
        userId: fbUser.uid,
        userName: String(user?.name || '').slice(0, 120),
        role: safeRole,
        mahadId: String(user?.mahadId || '').slice(0, 80),
        platform: env.platform,
        isStandalone: env.isStandalone,
        permission: 'granted',
        hasPushSubscription: true,
        subscription: subscriptionJson,
        provider: fcmResult?.token ? 'both' : 'webpush',
        deviceId,
        updatedAt: new Date().toISOString()
      };
      try {
        await setDoc(doc(db, 'push_subscriptions', subDocId), record, { merge: true });
        savedToCloud = true;
      } catch (err) {
        console.warn('Save push subscription notice:', err);
      }
    }

    if (!savedToCloud) {
      throw new Error('تعذر ربط الجهاز بخدمة الإشعارات في الخلفية. يرجى فتح الموقع من متصفح Chrome أو Safari (أو تثبيته كتطبيق على الشاشة الرئيسية) ثم إعادة المحاولة.');
    }

    await this.showLocalOSNotification(
      'تم تفعيل إشعارات مرحلة التأهيل ✓',
      'ستصلك إشعارات التكاليف الجديدة والتذكير بالمهل والتنبيهات مباشرة على جهازك.',
      'taheel-welcome-notif'
    );

    return {
      permission: 'granted',
      hasPushSubscription: Boolean(subscriptionJson || fcmResult?.token),
      fcmToken: fcmResult?.token || null,
      platform: env.platform
    };
  },

  /**
   * Sync existing FCM & Web Push subscription silently if user already granted permission and has real Auth
   */
  async syncExistingPermissionIfGranted(user) {
    const fbUser = await this.ensureRealFirebaseAuth();
    if (!user || !fbUser) return;
    const env = this.getEnvironmentInfo();
    if (!env.hasNotificationApi || Notification.permission !== 'granted') return;

    try {
      await this.getNotificationConfig();
      const vapidKey = this.resolveVapidPublicKey();

      // 1. Sync / refresh FCM token
      const fcmResult = await this.obtainAndSyncFcmToken(user);
      await this.initForegroundFcmListener();
      this.attachTokenRefreshWatcher(user);

      // 2. Preserve existing PushManager registration check without overwriting legacy subscription with null
      let subscriptionJson = null;
      if (env.hasServiceWorker && env.hasPushManager) {
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub && vapidKey) {
          try {
            sub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(vapidKey)
            });
          } catch (_) {}
        }
        if (sub) subscriptionJson = sub.toJSON();
      }

      if (subscriptionJson && subscriptionJson.endpoint) {
        const deviceId = getOrCreateDeviceId();
        const subDocId = `${fbUser.uid}_${deviceId}`;
        const allowedRoles = new Set(['supervisor', 'admin', 'attendance', 'attendanceAdmin', 'mahad_supervisor', 'student']);
        const safeRole = allowedRoles.has(user?.role) ? user.role : 'student';
        await setDoc(doc(db, 'push_subscriptions', subDocId), {
          id: subDocId,
          userId: fbUser.uid,
          userName: String(user.name || '').slice(0, 120),
          role: safeRole,
          mahadId: String(user.mahadId || '').slice(0, 80),
          platform: env.platform,
          isStandalone: env.isStandalone,
          permission: 'granted',
          hasPushSubscription: true,
          subscription: subscriptionJson,
          provider: fcmResult?.token ? 'both' : 'webpush',
          deviceId,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
    } catch (_) {}
  },

  /**
   * Merge loaded auto rules with DEFAULT_AUTO_RULES
   */
  normalizeRules(rawRules = {}) {
    return {
      on_new_assignment: { ...DEFAULT_AUTO_RULES.on_new_assignment, ...(rawRules.on_new_assignment || {}) },
      on_absence_recorded: { ...DEFAULT_AUTO_RULES.on_absence_recorded, ...(rawRules.on_absence_recorded || {}) },
      on_excused_recorded: { ...DEFAULT_AUTO_RULES.on_excused_recorded, ...(rawRules.on_excused_recorded || {}) }
    };
  },

  /**
   * Load automatic notification rules & push config from Firestore/local cache
   */
  async getNotificationConfig({ forceRefresh = false } = {}) {
    if (!forceRefresh && this._cachedRules && this._configFetchedAt && Date.now() - this._configFetchedAt < 300000) {
      return { rules: this._cachedRules, pushConfig: this._pushConfig };
    }
    let localRules = null;
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.AUTO_RULES);
      if (raw) localRules = JSON.parse(raw);
    } catch (_) {}

    if (auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, 'settings', 'notifications'));
        this._configFetchedAt = Date.now();
        if (snap.exists()) {
          const data = snap.data();
          const rules = this.normalizeRules(data.rules || {});
          this._cachedRules = rules;
          this._pushConfig = {
            vapidPublicKey: data.vapidPublicKey || '',
            workerUrl: data.workerUrl || ''
          };
          try {
            localStorage.setItem(LOCAL_KEYS.AUTO_RULES, JSON.stringify(rules));
          } catch (_) {}
          return { rules, pushConfig: this._pushConfig };
        }
      } catch (_) {}
    }

    const rules = this.normalizeRules(localRules || {});
    this._cachedRules = rules;
    return { rules, pushConfig: this._pushConfig };
  },

  async getAutoRules({ forceRefresh = false } = {}) {
    if (!forceRefresh && this._cachedRules) return this._cachedRules;
    const cfg = await this.getNotificationConfig();
    return cfg.rules;
  },

  /**
   * Save automatic notification rules (Supervisor only)
   */
  async saveAutoRules(rules, pushConfig = null) {
    const cleanRules = this.normalizeRules(rules);
    this._cachedRules = cleanRules;
    try {
      localStorage.setItem(LOCAL_KEYS.AUTO_RULES, JSON.stringify(cleanRules));
    } catch (_) {}

    const payload = {
      rules: cleanRules,
      updatedAt: new Date().toISOString()
    };
    if (pushConfig) {
      this._pushConfig = {
        vapidPublicKey: (pushConfig.vapidPublicKey || '').trim(),
        workerUrl: (pushConfig.workerUrl || '').trim()
      };
      payload.vapidPublicKey = this._pushConfig.vapidPublicKey;
      payload.workerUrl = this._pushConfig.workerUrl;
    }

    if (auth.currentUser) {
      await setDoc(doc(db, 'settings', 'notifications'), payload, { merge: true });
    }
    return cleanRules;
  },

  /**
   * Check whether a push_subscriptions document represents a real, active, deliverable FCM or Web Push device
   */
  isActivePushSubscription(sub) {
    if (!sub || typeof sub.userId !== 'string' || !sub.userId.trim()) return false;
    if (isDeletedStudent(sub.userId)) return false;
    if (sub.permission !== 'granted') return false;

    const token = typeof sub.fcmToken === 'string' ? sub.fcmToken.trim() : '';
    const hasValidFcm = token.length >= 20;

    const endpoint = typeof sub.subscription?.endpoint === 'string' ? sub.subscription.endpoint.trim() : '';
    const hasValidWebPush = Boolean(
      endpoint.startsWith('https://') &&
      sub.subscription?.keys?.p256dh &&
      sub.subscription?.keys?.auth
    );

    // No age limit: a student who hasn't opened the site in months must keep receiving pushes.
    // Dead devices are detected by the push worker (FCM UNREGISTERED / Web Push 404-410) which clears them.
    return hasValidFcm || hasValidWebPush;
  },

  /**
   * Fetch strictly active, deduplicated FCM/WebPush devices and optionally delete stale/duplicate records (Supervisor only)
   */
  async cleanupAndGetActiveSubscriptions({ cleanupStale = true } = {}) {
    if (!auth.currentUser) return { subscriptions: [], deletedCount: 0 };
    try {
      const snap = await getDocs(collection(db, 'push_subscriptions'));
      const activeByKey = new Map();
      const staleDocIds = [];

      const getTimestamp = (item) => {
        const raw = item?.fcmUpdatedAt || item?.updatedAt || '';
        const parsed = Date.parse(raw);
        return Number.isFinite(parsed) ? parsed : 0;
      };

      snap.forEach(d => {
        const data = d.data();
        const record = { id: d.id, ...(data || {}) };
        if (!this.isActivePushSubscription(record)) {
          staleDocIds.push(d.id);
          return;
        }

        const fcmTok = typeof record.fcmToken === 'string' ? record.fcmToken.trim() : '';
        const wpEndpoint = typeof record.subscription?.endpoint === 'string' ? record.subscription.endpoint.trim() : '';
        const dedupeKey = fcmTok.length >= 20
          ? `${record.userId.trim()}::fcm::${fcmTok}`
          : `${record.userId.trim()}::wp::${wpEndpoint}`;

        const existing = activeByKey.get(dedupeKey);
        if (!existing) {
          activeByKey.set(dedupeKey, record);
        } else if (getTimestamp(record) >= getTimestamp(existing)) {
          staleDocIds.push(existing.id);
          activeByKey.set(dedupeKey, record);
        } else {
          staleDocIds.push(record.id);
        }
      });

      let deletedCount = 0;
      if (cleanupStale && staleDocIds.length > 0) {
        const CHUNK_SIZE = 15;
        for (let i = 0; i < staleDocIds.length; i += CHUNK_SIZE) {
          const chunk = staleDocIds.slice(i, i + CHUNK_SIZE);
          const results = await Promise.allSettled(
            chunk.map(docId => deleteDoc(doc(db, 'push_subscriptions', docId)))
          );
          results.forEach(r => {
            if (r.status === 'fulfilled') deletedCount++;
          });
        }
      }

      return {
        subscriptions: Array.from(activeByKey.values()),
        deletedCount
      };
    } catch (_) {
      return { subscriptions: [], deletedCount: 0 };
    }
  },

  /**
   * Interpolate placeholders in automatic notification text
   */
  formatTemplate(template, vars = {}) {
    let text = String(template || '');
    Object.entries(vars).forEach(([k, v]) => {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v ?? ''));
    });
    return text.trim();
  },

  /**
   * Send a custom or automatic notification to targeted student IDs
   */
  async sendNotification({
    title,
    body,
    type = 'custom',
    targetMode = 'all',
    targetStudentIds = [],
    targetSummary = '',
    sender = null,
    url = '/'
  }) {
    const cleanTitle = (title || '').trim();
    const cleanBody = (body || '').trim();
    if (!cleanTitle) throw new Error('يرجى إدخال عنوان الإشعار.');
    if (!cleanBody) throw new Error('يرجى إدخال نص الإشعار.');

    const uniqueIds = Array.from(new Set((targetStudentIds || []).filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw new Error('يرجى تحديد طالب واحد على الأقل لإرسال الإشعار.');
    }

    const notifId = 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
    const currentUid = auth.currentUser?.uid || '';
    const defaultSenderName = currentUid === 'TnCoR9ZTSibHTvIt15VPeQHfGFy1' ? 'مسؤول التحضير' : 'محمد الشواحي';
    const rawSenderName = (sender?.name || '').trim();
    const senderName = (!rawSenderName || rawSenderName === 'المشرف العام' || rawSenderName === 'الشيخ محمد الشواحي')
      ? defaultSenderName
      : rawSenderName;
    const senderId = sender?.id || currentUid || 'O83e55HQuyajVh3Ji4FJltobyg63';

    const docData = {
      id: notifId,
      title: cleanTitle.slice(0, 200),
      body: cleanBody.slice(0, 1000),
      type,
      targetMode,
      targetStudentIds: uniqueIds.slice(0, 500),
      targetSummary: (targetSummary || `${uniqueIds.length} طالب`).slice(0, 200),
      senderId,
      senderName,
      url: url || '/',
      createdAt: new Date().toISOString()
    };

    // 1. Save to Firestore notifications collection
    if (auth.currentUser) {
      await setDoc(doc(db, 'notifications', notifId), docData);
    }

    // 2. Save locally in supervisor sent log
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.SENT_LOG);
      const prev = raw ? JSON.parse(raw) : [];
      const next = [docData, ...(Array.isArray(prev) ? prev : [])].slice(0, 50);
      localStorage.setItem(LOCAL_KEYS.SENT_LOG, JSON.stringify(next));
    } catch (_) {}

    // 3. Dispatch real Push (FCM HTTP v1 + Legacy Web Push fallback) via Cloudflare Worker
    // Batched to stay within Cloudflare Workers Free limits (max 25 users / 18 devices per invocation)
    // Uses deterministic per-batch/page idempotencyKey so network-drop retries never duplicate notifications
    let pushDispatchedCount = 0;
    try {
      await this.getNotificationConfig();
      const workerUrl = String(this._pushConfig.workerUrl || '').trim();
      if (workerUrl && auth.currentUser) {
        const token = await auth.currentUser.getIdToken();
        const USER_BATCH_SIZE = 25;
        const maxClientAttempts = 3;
        let stopAllBatches = false;

        const postToWorker = (bodyObj) => fetch(workerUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(bodyObj)
        });

        // Older deployed workers don't know 'auto_excused' — retry once as 'auto_absence'
        const executeWorkerRequest = async (bodyObj) => {
          const r = await postToWorker(bodyObj);
          if (r.status === 400 && bodyObj?.type === 'auto_excused') {
            const err = await r.clone().json().catch(() => ({}));
            if (String(err?.error || '').includes('Invalid notification type')) {
              return postToWorker({ ...bodyObj, type: 'auto_absence' });
            }
          }
          return r;
        };

        for (let i = 0; i < docData.targetStudentIds.length && !stopAllBatches; i += USER_BATCH_SIZE) {
          const batchIndex = Math.floor(i / USER_BATCH_SIZE);
          const userChunk = docData.targetStudentIds.slice(i, i + USER_BATCH_SIZE);
          let deviceCursor = null;
          let hasMore = true;
          let safetyPages = 0;

          while (hasMore && safetyPages < 20 && !stopAllBatches) {
            safetyPages++;
            const idempotencyKey = `${notifId}_b${batchIndex}_p${safetyPages}`;
            const payloadBody = {
              notificationId: notifId,
              idempotencyKey,
              type,
              title: docData.title,
              body: docData.body,
              url: docData.url,
              tag: `taheel-${notifId}`,
              targetStudentIds: userChunk
            };
            if (deviceCursor) {
              payloadBody.deviceCursor = deviceCursor;
            }

            let resp = null;
            let json = null;

            for (let attempt = 1; attempt <= maxClientAttempts; attempt++) {
              try {
                resp = await executeWorkerRequest(payloadBody);
                json = await resp.json().catch(() => ({}));

                if (resp.ok) {
                  pushDispatchedCount += Number(json?.sent) || 0;
                  // On partial delivery (some devices failed transiently), retry remaining devices
                  if (attempt < maxClientAttempts && json?.status === 'partial' && json?.retryable) {
                    await new Promise(resolve => setTimeout(resolve, 650));
                    continue;
                  }
                  break;
                }

                const isDailyQuota =
                  resp.status === 429 &&
                  (json?.code === 'daily_general_quota_exceeded' || json?.code === 'daily_absence_quota_exceeded');
                if (isDailyQuota) {
                  stopAllBatches = true;
                  break;
                }

                const retryAfterSec = Number(resp.headers.get('Retry-After') || 0);
                const isPerMinuteRateLimit = resp.status === 429 && json?.code === 'per_minute_rate_limited';
                // Per-minute limit: wait for the window to reset (up to ~1 min) instead of dropping the push
                const isRetryableStatus =
                  resp.status === 409 ||
                  resp.status === 503 ||
                  (isPerMinuteRateLimit && retryAfterSec <= 65);

                if (attempt < maxClientAttempts && (isRetryableStatus || json?.retryable)) {
                  const waitMs = retryAfterSec > 0
                    ? Math.min(65000, retryAfterSec * 1000 + 250)
                    : (attempt * 650);
                  await new Promise(resolve => setTimeout(resolve, waitMs));
                  continue;
                }
                break;
              } catch (_) {
                if (attempt < maxClientAttempts) {
                  await new Promise(resolve => setTimeout(resolve, attempt * 650));
                  continue;
                }
                resp = null;
                break;
              }
            }

            if (!resp || !resp.ok) {
              break;
            }

            hasMore = Boolean(json?.hasMore);
            deviceCursor = typeof json?.nextCursor === 'string' && json.nextCursor ? json.nextCursor : null;
            if (!hasMore || !deviceCursor) break;
          }
        }
      }
    } catch (_) {}

    // Persist local push delivery count for Log display (keeps Firestore schema unchanged)
    try {
      const rawStats = localStorage.getItem(LOCAL_KEYS.DELIVERY_STATS);
      const statsMap = rawStats ? JSON.parse(rawStats) : {};
      statsMap[notifId] = pushDispatchedCount;
      const keys = Object.keys(statsMap);
      if (keys.length > 80) {
        keys.slice(0, keys.length - 80).forEach(k => delete statsMap[k]);
      }
      localStorage.setItem(LOCAL_KEYS.DELIVERY_STATS, JSON.stringify(statsMap));
    } catch (_) {}

    window.dispatchEvent(new CustomEvent('notifications-sent-updated', { detail: docData }));
    return { ...docData, pushDispatchedCount };
  },

  /**
   * Read locally recorded push delivery counts per notification ID
   */
  getDeliveryStatsMap() {
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.DELIVERY_STATS);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  },

  /**
   * Fetch sent notifications log (Supervisor)
   */
  async getSentNotifications() {
    let localLog = [];
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.SENT_LOG);
      if (raw) localLog = JSON.parse(raw);
    } catch (_) {}

    if (!auth.currentUser) return Array.isArray(localLog) ? localLog : [];

    try {
      const snap = await getDocs(query(collection(db, 'notifications'), limit(80)));
      const remote = [];
      snap.forEach(d => remote.push({ id: d.id, ...d.data() }));
      remote.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      try {
        localStorage.setItem(LOCAL_KEYS.SENT_LOG, JSON.stringify(remote.slice(0, 50)));
      } catch (_) {}
      return remote;
    } catch (_) {
      return Array.isArray(localLog) ? localLog : [];
    }
  },

  async deleteSentNotification(notifId) {
    if (!notifId) return;
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.SENT_LOG);
      const prev = raw ? JSON.parse(raw) : [];
      if (Array.isArray(prev)) {
        localStorage.setItem(LOCAL_KEYS.SENT_LOG, JSON.stringify(prev.filter(n => n.id !== notifId)));
      }
    } catch (_) {}
    if (auth.currentUser) {
      await deleteDoc(doc(db, 'notifications', notifId));
    }
  },

  async deleteAllSentNotifications(notifIds = null) {
    const targetIdsSet = Array.isArray(notifIds)
      ? new Set(notifIds.map(id => String(id || '').trim()).filter(Boolean))
      : null;

    if (targetIdsSet && targetIdsSet.size === 0) return 0;

    let deletedCount = 0;

    if (auth.currentUser) {
      let idsToDelete = [];
      if (targetIdsSet) {
        idsToDelete = Array.from(targetIdsSet);
      } else {
        const snap = await getDocs(collection(db, 'notifications'));
        snap.forEach(d => idsToDelete.push(d.id));
      }

      const CHUNK_SIZE = 400;
      for (let i = 0; i < idsToDelete.length; i += CHUNK_SIZE) {
        const chunk = idsToDelete.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach(id => batch.delete(doc(db, 'notifications', id)));
        await batch.commit();
        deletedCount += chunk.length;
      }
    }

    try {
      if (!targetIdsSet) {
        localStorage.setItem(LOCAL_KEYS.SENT_LOG, JSON.stringify([]));
        localStorage.setItem(LOCAL_KEYS.DELIVERY_STATS, JSON.stringify({}));
      } else {
        const raw = localStorage.getItem(LOCAL_KEYS.SENT_LOG);
        const prev = raw ? JSON.parse(raw) : [];
        if (Array.isArray(prev)) {
          const next = prev.filter(n => !targetIdsSet.has(n?.id));
          if (!auth.currentUser) {
            deletedCount = prev.length - next.length;
          }
          localStorage.setItem(LOCAL_KEYS.SENT_LOG, JSON.stringify(next));
        }
        const rawStats = localStorage.getItem(LOCAL_KEYS.DELIVERY_STATS);
        const statsMap = rawStats ? JSON.parse(rawStats) : null;
        if (statsMap && typeof statsMap === 'object') {
          targetIdsSet.forEach(id => delete statsMap[id]);
          localStorage.setItem(LOCAL_KEYS.DELIVERY_STATS, JSON.stringify(statsMap));
        }
      }
    } catch (_) {}

    return deletedCount;
  },

  /**
   * Subscribe to notifications targeted to the signed-in user
   */
  subscribeToUserNotifications(user, onNewNotification = null) {
    if (this._inboxUnsub) {
      this._inboxUnsub();
      this._inboxUnsub = null;
    }
    this._cachedInbox = [];
    if (!user || !user.id) return () => {};

    const attach = () => {
      if (!auth.currentUser) return;
      this.initForegroundFcmListener(onNewNotification).catch(() => {});
      try {
        const q = query(
          collection(db, 'notifications'),
          where('targetStudentIds', 'array-contains', user.id),
          limit(50)
        );
        let isFirstLoad = true;
        this._inboxUnsub = onSnapshot(q, (snapshot) => {
          const items = [];
          snapshot.forEach(d => items.push({ id: d.id, ...d.data() }));
          items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

          const seen = this.getSeenIds();
          const dismissed = this.getDismissedIds();
          const osShown = this.getOsShownIds();

          this._cachedInbox = items;
          window.dispatchEvent(new CustomEvent('notifications-inbox-updated', { detail: this.getInboxItems() }));

          // On initial page load, NEVER re-pop historical OS notifications (prevents repeats after SW push or reload)
          if (isFirstLoad) {
            if (items.length > 0) {
              this.markOsShownIds(items.map(n => n.id));
            }
            isFirstLoad = false;
            return;
          }

          // Suppress foreground/OS notification alerts while student is taking an active exam
          if (typeof window !== 'undefined' && window.__taheelExamFocusActive) {
            return;
          }

          // Only show a local OS notification for brand-new real-time arrivals not yet seen/dismissed/shown
          const now = Date.now();
          const newForOS = items.filter(n => {
            if (!n.id || osShown.has(n.id) || seen.has(n.id) || dismissed.has(n.id)) return false;
            const ageMs = now - new Date(n.createdAt || 0).getTime();
            return ageMs >= -60000 && ageMs < 2 * 60 * 1000;
          });

          if (newForOS.length > 0 && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            (async () => {
              let existingTags = new Set();
              try {
                if ('serviceWorker' in navigator) {
                  const reg = await navigator.serviceWorker.ready;
                  if (reg && typeof reg.getNotifications === 'function') {
                    const active = await reg.getNotifications();
                    existingTags = new Set((active || []).map(x => x.tag));
                  }
                }
              } catch (_) {}

              const latestShown = this.getOsShownIds();
              const latestSeen = this.getSeenIds();
              const latestDismissed = this.getDismissedIds();
              const triggeredIds = [];
              for (const n of newForOS) {
                const tag = `taheel-${n.id}`;
                if (latestShown.has(n.id) || latestSeen.has(n.id) || latestDismissed.has(n.id) || existingTags.has(tag)) {
                  triggeredIds.push(n.id);
                  continue;
                }
                await this.showLocalOSNotification(n.title, n.body, tag, n.url || '/');
                triggeredIds.push(n.id);
                if (typeof onNewNotification === 'function') {
                  onNewNotification(n);
                }
              }
              if (triggeredIds.length > 0) {
                this.markOsShownIds(triggeredIds);
              }
            })().catch(() => {});
          }
        }, () => {});
      } catch (_) {}
    };

    if (auth.currentUser) {
      attach();
    } else if (typeof auth.authStateReady === 'function') {
      auth.authStateReady().then(() => {
        if (auth.currentUser && !this._inboxUnsub) attach();
      }).catch(() => {});
    }

    return () => {
      if (this._inboxUnsub) {
        this._inboxUnsub();
        this._inboxUnsub = null;
      }
      if (this._fcmForegroundUnsub) {
        try { this._fcmForegroundUnsub(); } catch (_) {}
        this._fcmForegroundUnsub = null;
      }
      if (this._swMessageHandler && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', this._swMessageHandler);
        this._swMessageHandler = null;
      }
    };
  },

  /**
   * Automatic Trigger #1: New assignment published
   */
  async triggerNewAssignmentNotification(assignment, sender = null) {
    if (!assignment || assignment.active === false || assignment.published === false) return;
    try {
      const rules = await this.getAutoRules({ forceRefresh: true });
      const rule = rules.on_new_assignment;
      if (!rule || !rule.enabled) return;

      const students = await UserService.getStudents(null, { remoteTimeoutMs: 10000, forceRefresh: true });
      const ids = students.map(s => s?.id).filter(Boolean);
      if (ids.length === 0) return;

      const title = this.formatTemplate(rule.title, { assignmentTitle: assignment.title });
      const body = this.formatTemplate(rule.body, { assignmentTitle: assignment.title });

      await this.sendNotification({
        title,
        body,
        type: 'auto_new_assignment',
        targetMode: 'all',
        targetStudentIds: ids,
        targetSummary: `تلقائي: نشر تكليف جديد (${ids.length} طالب)`,
        sender
      });
    } catch (err) {
      console.warn('Auto new-assignment notification notice:', err);
    }
  },

  /**
   * Automatic Trigger #1b: Supervisor clicks «نشر للطلاب» in the Assignments section
   * Uses the supervisor's configured `on_new_assignment` Auto Notification rule & template.
   */
  async triggerCatalogPublishedNotification(publishedAssignments = [], sender = null, newlyPublished = []) {
    if (!Array.isArray(publishedAssignments) || publishedAssignments.length === 0) {
      return { sent: false, reason: 'empty_catalog' };
    }
    try {
      const rules = await this.getAutoRules({ forceRefresh: true });
      const rule = rules.on_new_assignment;
      if (!rule || !rule.enabled) {
        return { sent: false, reason: 'rule_disabled' };
      }

      const students = await UserService.getStudents(null, { remoteTimeoutMs: 10000, forceRefresh: true });
      const ids = students.map(s => s?.id).filter(Boolean);
      if (ids.length === 0) {
        return { sent: false, reason: 'no_students' };
      }

      const targetList = (Array.isArray(newlyPublished) && newlyPublished.length > 0)
        ? newlyPublished
        : publishedAssignments;
      const types = Array.from(new Set(publishedAssignments.map(a => {
        const raw = String(a.assignmentType || '').trim();
        if (raw === 'إجباري' || raw === 'اجباري' || raw === 'إلزامي' || raw === 'الزامي') return 'المسار الإلزامي';
        return raw || 'عام';
      })));
      const assignmentTitle = targetList.length === 1
        ? String(targetList[0].title || 'تكليف جديد').trim()
        : `جدول التكاليف الجديدة (${publishedAssignments.length} تكليفات)`;

      const vars = {
        assignmentTitle,
        assignmentsCount: publishedAssignments.length,
        typesCount: types.length,
        types: types.join('، ')
      };

      const title = this.formatTemplate(rule.title, vars) || DEFAULT_AUTO_RULES.on_new_assignment.title;
      const body = this.formatTemplate(rule.body, vars) || DEFAULT_AUTO_RULES.on_new_assignment.body;

      const sendRes = await this.sendNotification({
        title,
        body,
        type: 'auto_new_assignment',
        targetMode: 'all',
        targetStudentIds: ids,
        targetSummary: `تلقائي: نشر التكاليف للطلاب (${ids.length} طالب)`,
        sender
      });

      return {
        sent: true,
        targetCount: ids.length,
        pushDispatchedCount: sendRes?.pushDispatchedCount || 0
      };
    } catch (err) {
      console.warn('Auto catalog-published notification notice:', err);
      return { sent: false, reason: 'error', error: err?.message };
    }
  },

  /**
   * Automatic Trigger #2: Absence recorded for student(s)
   */
  async triggerAbsenceNotifications(studentIds, dateStr, sender = null) {
    if (!studentIds || studentIds.length === 0) return;
    try {
      const rules = await this.getAutoRules({ forceRefresh: true });
      const rule = rules.on_absence_recorded;
      if (!rule || !rule.enabled) return;

      const allStudents = await UserService.getStudents(null, { remoteTimeoutMs: 10000, forceRefresh: true });
      const map = new Map(allStudents.map(s => [s.id, s]));

      for (const sid of studentIds) {
        const st = map.get(sid);
        if (!st) continue;
        const vars = {
          studentName: st.name || 'الطالب',
          mahadName: st.mahadName || '',
          date: dateStr || ''
        };
        const title = this.formatTemplate(rule.title, vars);
        const body = this.formatTemplate(rule.body, vars);

        await this.sendNotification({
          title,
          body,
          type: 'auto_absence',
          targetMode: 'single',
          targetStudentIds: [sid],
          targetSummary: `تلقائي: غياب ${st.name || sid} (${dateStr})`,
          sender
        });
      }
    } catch (err) {
      console.warn('Auto absence notification notice:', err);
    }
  },

  /**
   * Automatic Trigger #3: Excused absence recorded for student(s)
   */
  async triggerExcusedNotifications(studentIds, dateStr, sender = null) {
    if (!studentIds || studentIds.length === 0) return;
    try {
      const rules = await this.getAutoRules({ forceRefresh: true });
      const rule = rules.on_excused_recorded;
      if (!rule || !rule.enabled) return;

      const allStudents = await UserService.getStudents(null, { remoteTimeoutMs: 10000, forceRefresh: true });
      const map = new Map(allStudents.map(s => [s.id, s]));

      for (const sid of studentIds) {
        const st = map.get(sid);
        if (!st) continue;
        const vars = {
          studentName: st.name || 'الطالب',
          mahadName: st.mahadName || '',
          date: dateStr || ''
        };
        const title = this.formatTemplate(rule.title, vars);
        const body = this.formatTemplate(rule.body, vars);

        await this.sendNotification({
          title,
          body,
          type: 'auto_excused',
          targetMode: 'single',
          targetStudentIds: [sid],
          targetSummary: `تلقائي: اعتذار ${st.name || sid} (${dateStr})`,
          sender
        });
      }
    } catch (err) {
      console.warn('Auto excused notification notice:', err);
    }
  }
};
