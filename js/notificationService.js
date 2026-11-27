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
  onSnapshot,
  getMessagingInstance,
  getFcmToken,
  onFcmMessage,
  isMessagingSupported
} from './firebase.js';
import { Storage, isDeletedStudent } from './storage.js';
import { UserService } from './userService.js';

const LOCAL_KEYS = {
  AUTO_RULES: 'taheel_notif_auto_rules_v1',
  SEEN_IDS: 'taheel_notif_seen_ids_v1',
  OS_SHOWN_IDS: 'taheel_notif_os_shown_ids_v1',
  DEVICE_ID: 'taheel_notif_device_id_v1',
  DISMISSED_BANNER: 'taheel_notif_banner_dismissed_v1',
  DEADLINE_NOTIFIED_DATE: 'taheel_notif_deadline_24h_date_v1',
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
  before_deadline_24h: {
    enabled: true,
    title: 'تنبيه عاجل: أقل من 24 ساعة على إغلاق التسليم',
    body: 'حيّاك الله يا {studentName}، بقي أقل من 24 ساعة على انتهاء مهلة تسليم التكاليف. سارع بإكمال المتبقي!'
  },
  on_absence_recorded: {
    enabled: true,
    title: 'تنبيه تسجيل غياب',
    body: 'أخي {studentName}، تم تسجيل غيابك في جلسة {date}. نأمل الحرص على الحضور أو رفع العذر مسبقاً.'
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
    try {
      const shown = this.getOsShownIds();
      ids.forEach(id => shown.add(id));
      localStorage.setItem(LOCAL_KEYS.OS_SHOWN_IDS, JSON.stringify(Array.from(shown).slice(-150)));
    } catch (_) {}
  },

  markSeenIds(ids) {
    try {
      const seen = this.getSeenIds();
      ids.forEach(id => seen.add(id));
      const trimmed = Array.from(seen).slice(-150);
      localStorage.setItem(LOCAL_KEYS.SEEN_IDS, JSON.stringify(trimmed));
      window.dispatchEvent(new CustomEvent('notifications-inbox-updated', { detail: this._cachedInbox }));
    } catch (_) {}
  },

  getUnreadCount() {
    const seen = this.getSeenIds();
    return this._cachedInbox.filter(n => !seen.has(n.id)).length;
  },

  getInboxItems() {
    return [...this._cachedInbox];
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
    const env = this.getEnvironmentInfo();
    if (!env.hasNotificationApi || Notification.permission !== 'granted') return false;

    const cleanTag = tag || ('taheel-' + Date.now());
    try {
      if (env.hasServiceWorker) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title || 'مرحلة التأهيل', {
            body: body || '',
            icon: '/pwa-192x192.png',
            badge: '/favicon-32x32.png',
            dir: 'rtl',
            lang: 'ar',
            tag: cleanTag,
            renotify: true,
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
      const staleSync = (Date.now() - lastSyncTs) > 12 * 60 * 60 * 1000;

      localStorage.setItem(LOCAL_KEYS.FCM_TOKEN, fcmToken);
      localStorage.setItem(LOCAL_KEYS.FCM_TOKEN_UID, fbUser.uid);

      if (forceSync || tokenRotated || staleSync) {
        const deviceId = getOrCreateDeviceId();
        const subDocId = `${fbUser.uid}_${deviceId}`;
        const nowIso = new Date().toISOString();

        // 1) Update compatible metadata with merge:true (never overwrites existing legacy subscription)
        try {
          await setDoc(doc(db, 'push_subscriptions', subDocId), {
            id: subDocId,
            userId: fbUser.uid,
            userName: user?.name || '',
            role: user?.role || 'student',
            mahadId: user?.mahadId || '',
            platform: env.platform,
            isStandalone: env.isStandalone,
            permission: 'granted',
            hasPushSubscription: true,
            updatedAt: nowIso
          }, { merge: true });
        } catch (metaErr) {
          console.warn('FCM subscription metadata sync notice:', metaErr);
        }

        // 2) Persist FCM token fields on the same deterministic device doc
        // (Wrapped safely until Phase 2 Firestore rules allow fcmToken/fcmUpdatedAt/deviceId/provider)
        try {
          await setDoc(doc(db, 'push_subscriptions', subDocId), {
            fcmToken,
            fcmUpdatedAt: nowIso,
            deviceId,
            provider: 'fcm',
            updatedAt: nowIso
          }, { merge: true });
          localStorage.setItem(LOCAL_KEYS.FCM_LAST_SYNC, String(Date.now()));
        } catch (fcmWriteErr) {
          console.info('FCM token cached locally; Firestore rules update needed to store fcmToken field:', fcmWriteErr?.code || fcmWriteErr?.message || fcmWriteErr);
        }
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

  async handleIncomingForegroundPayload(item, onNewNotification = null) {
    if (!item) return;
    const id = item.id || `fcm_${Date.now()}`;
    const title = item.title || 'مرحلة التأهيل';
    const body = item.body || '';
    const url = item.url || '/';
    const tag = item.tag || `taheel-${id}`;

    // Ensure arriving foreground push immediately appears in inbox & updates header ⋮ badge
    if (!this._cachedInbox.some(n => n.id === id)) {
      this._cachedInbox = [
        {
          id,
          title,
          body,
          url,
          type: item.type || 'manual',
          createdAt: item.createdAt || new Date().toISOString()
        },
        ...this._cachedInbox
      ];
      window.dispatchEvent(new CustomEvent('notifications-inbox-updated', { detail: this._cachedInbox }));
    }

    if (item.id) {
      const shown = this.getOsShownIds();
      if (shown.has(item.id)) return;
      this.markOsShownIds([item.id]);
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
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

    if (fbUser && subscriptionJson && subscriptionJson.endpoint) {
      const deviceId = getOrCreateDeviceId();
      const subDocId = `${fbUser.uid}_${deviceId}`;
      const record = {
        id: subDocId,
        userId: fbUser.uid,
        userName: user?.name || '',
        role: user?.role || 'student',
        mahadId: user?.mahadId || '',
        platform: env.platform,
        isStandalone: env.isStandalone,
        permission: 'granted',
        hasPushSubscription: true,
        subscription: subscriptionJson,
        updatedAt: new Date().toISOString()
      };
      try {
        await setDoc(doc(db, 'push_subscriptions', subDocId), record, { merge: true });
      } catch (err) {
        console.warn('Save push subscription notice:', err);
      }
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
        await setDoc(doc(db, 'push_subscriptions', subDocId), {
          id: subDocId,
          userId: fbUser.uid,
          userName: user.name || '',
          role: user.role || 'student',
          mahadId: user.mahadId || '',
          platform: env.platform,
          isStandalone: env.isStandalone,
          permission: 'granted',
          hasPushSubscription: true,
          subscription: subscriptionJson,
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
      before_deadline_24h: { ...DEFAULT_AUTO_RULES.before_deadline_24h, ...(rawRules.before_deadline_24h || {}) },
      on_absence_recorded: { ...DEFAULT_AUTO_RULES.on_absence_recorded, ...(rawRules.on_absence_recorded || {}) }
    };
  },

  /**
   * Load automatic notification rules & push config from Firestore/local cache
   */
  async getNotificationConfig() {
    let localRules = null;
    try {
      const raw = localStorage.getItem(LOCAL_KEYS.AUTO_RULES);
      if (raw) localRules = JSON.parse(raw);
    } catch (_) {}

    if (auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, 'settings', 'notifications'));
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

  async getAutoRules() {
    if (this._cachedRules) return this._cachedRules;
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
   * Check whether a push_subscriptions document represents a real, active, deliverable FCM device
   */
  isActivePushSubscription(sub) {
    if (!sub || typeof sub.userId !== 'string' || !sub.userId.trim()) return false;
    if (isDeletedStudent(sub.userId)) return false;
    if (sub.permission !== 'granted') return false;

    const token = typeof sub.fcmToken === 'string' ? sub.fcmToken.trim() : '';
    if (token.length < 20) return false;

    const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // 60 days
    const tsRaw = sub.fcmUpdatedAt || sub.updatedAt;
    if (tsRaw) {
      const ts = Date.parse(tsRaw);
      if (Number.isFinite(ts) && (Date.now() - ts) > MAX_AGE_MS) {
        return false;
      }
    }
    return true;
  },

  /**
   * Fetch strictly active, deduplicated FCM devices and optionally delete stale/legacy/duplicate records (Supervisor only)
   */
  async cleanupAndGetActiveSubscriptions({ cleanupStale = true } = {}) {
    if (!auth.currentUser) return { subscriptions: [], deletedCount: 0 };
    try {
      const snap = await getDocs(collection(db, 'push_subscriptions'));
      const activeByToken = new Map();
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

        const tokenKey = record.fcmToken.trim();
        const existing = activeByToken.get(tokenKey);
        if (!existing) {
          activeByToken.set(tokenKey, record);
        } else if (getTimestamp(record) >= getTimestamp(existing)) {
          staleDocIds.push(existing.id);
          activeByToken.set(tokenKey, record);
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
        subscriptions: Array.from(activeByToken.values()),
        deletedCount
      };
    } catch (_) {
      return { subscriptions: [], deletedCount: 0 };
    }
  },

  /**
   * Fetch all active registered device push subscriptions (Supervisor only)
   */
  async getAllSubscriptions() {
    const { subscriptions } = await this.cleanupAndGetActiveSubscriptions({ cleanupStale: false });
    return subscriptions;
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
    const senderName = sender?.name || 'المشرف العام';
    const senderId = sender?.id || auth.currentUser?.uid || 'O83e55HQuyajVh3Ji4FJltobyg63';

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
      const workerUrl = this._pushConfig.workerUrl;
      if (workerUrl && auth.currentUser) {
        const token = await auth.currentUser.getIdToken();
        const USER_BATCH_SIZE = 25;
        const isAbsence = type === 'auto_absence';
        const maxClientAttempts = isAbsence ? 2 : 1;
        let stopAllBatches = false;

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
                resp = await fetch(workerUrl, {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                  },
                  body: JSON.stringify(payloadBody)
                });
                json = await resp.json().catch(() => ({}));

                if (resp.ok) {
                  pushDispatchedCount += Number(json?.sent) || 0;
                  // On partial delivery (some devices failed transiently), retry remaining devices once for auto_absence
                  if (isAbsence && attempt < maxClientAttempts && json?.status === 'partial' && json?.retryable) {
                    await new Promise(resolve => setTimeout(resolve, 650));
                    continue;
                  }
                  break;
                }

                const isRetryableStatus = resp.status === 409 || resp.status === 503;
                if (isAbsence && attempt < maxClientAttempts && (isRetryableStatus || json?.retryable)) {
                  const retryAfterSec = Number(resp.headers.get('Retry-After') || 0);
                  const waitMs = retryAfterSec > 0 ? Math.min(2000, retryAfterSec * 1000) : 650;
                  await new Promise(resolve => setTimeout(resolve, waitMs));
                  continue;
                }
                break;
              } catch (netErr) {
                if (isAbsence && attempt < maxClientAttempts) {
                  await new Promise(resolve => setTimeout(resolve, 650));
                  continue;
                }
                throw netErr;
              }
            }

            if (!resp || !resp.ok) {
              if (resp && resp.status === 429) {
                stopAllBatches = true;
              }
              break;
            }

            hasMore = Boolean(json?.hasMore);
            deviceCursor = typeof json?.nextCursor === 'string' && json.nextCursor ? json.nextCursor : null;
            if (!hasMore || !deviceCursor) break;
          }
        }
      }
    } catch (pushErr) {
      console.warn('Worker web push dispatch notice:', pushErr);
    }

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
      const snap = await getDocs(collection(db, 'notifications'));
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
          where('targetStudentIds', 'array-contains', user.id)
        );
        let isFirstLoad = true;
        this._inboxUnsub = onSnapshot(q, (snapshot) => {
          const items = [];
          snapshot.forEach(d => items.push({ id: d.id, ...d.data() }));
          items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

          const osShown = this.getOsShownIds();
          const newForOS = items.filter(n => !osShown.has(n.id));

          this._cachedInbox = items;
          window.dispatchEvent(new CustomEvent('notifications-inbox-updated', { detail: items }));

          // Show OS notifications for newly arriving messages (skipping anything already displayed by SW)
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
              const now = Date.now();
              const triggeredIds = [];
              newForOS.forEach(n => {
                const tag = `taheel-${n.id}`;
                if (latestShown.has(n.id) || existingTags.has(tag)) {
                  triggeredIds.push(n.id);
                  return;
                }
                const ageMs = now - new Date(n.createdAt || 0).getTime();
                if (!isFirstLoad || ageMs < 6 * 60 * 60 * 1000) {
                  this.showLocalOSNotification(n.title, n.body, tag, n.url || '/');
                  triggeredIds.push(n.id);
                  if (typeof onNewNotification === 'function') {
                    onNewNotification(n);
                  }
                }
              });
              if (triggeredIds.length > 0) {
                this.markOsShownIds(triggeredIds);
              }
            })().catch(() => {});
          }
          isFirstLoad = false;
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
   * Automatic Trigger #1: New assignment created
   */
  async triggerNewAssignmentNotification(assignment, sender = null) {
    if (!assignment || assignment.active === false) return;
    try {
      const rules = await this.getAutoRules();
      const rule = rules.on_new_assignment;
      if (!rule || !rule.enabled) return;

      const students = await UserService.getStudents();
      const ids = students.map(s => s.id).filter(Boolean);
      if (ids.length === 0) return;

      const title = this.formatTemplate(rule.title, { assignmentTitle: assignment.title });
      const body = this.formatTemplate(rule.body, { assignmentTitle: assignment.title });

      await this.sendNotification({
        title,
        body,
        type: 'auto_new_assignment',
        targetMode: 'all',
        targetStudentIds: ids,
        targetSummary: `تلقائي: إضافة تكليف (${ids.length} طالب)`,
        sender
      });
    } catch (err) {
      console.warn('Auto new-assignment notification notice:', err);
    }
  },

  /**
   * Automatic Trigger #2: Absence recorded for student(s)
   */
  async triggerAbsenceNotifications(studentIds, dateStr, sender = null) {
    if (!studentIds || studentIds.length === 0) return;
    try {
      const rules = await this.getAutoRules();
      const rule = rules.on_absence_recorded;
      if (!rule || !rule.enabled) return;

      const allStudents = await UserService.getStudents();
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
   * Automatic Trigger #3: Client check for <24h deadline warning
   */
  async checkDeadlineAutoNotification(student, latestEndDate, overallPercentage) {
    if (!student || student.role !== 'student' || !latestEndDate) return;
    if (Number(overallPercentage) >= 100) return;

    const end = new Date(`${latestEndDate}T23:59:59`).getTime();
    const diff = end - Date.now();
    const oneDayMs = 24 * 60 * 60 * 1000;
    if (diff <= 0 || diff >= oneDayMs) return;

    try {
      const notifiedKey = `${student.id}_${latestEndDate}`;
      if (localStorage.getItem(LOCAL_KEYS.DEADLINE_NOTIFIED_DATE) === notifiedKey) return;

      const rules = await this.getAutoRules();
      const rule = rules.before_deadline_24h;
      if (!rule || !rule.enabled) return;

      const hoursLeft = Math.max(1, Math.floor(diff / (1000 * 60 * 60)));
      const vars = {
        studentName: student.name || 'الطالب',
        mahadName: student.mahadName || '',
        hoursLeft,
        date: latestEndDate
      };

      const title = this.formatTemplate(rule.title, vars);
      const body = this.formatTemplate(rule.body, vars);

      localStorage.setItem(LOCAL_KEYS.DEADLINE_NOTIFIED_DATE, notifiedKey);
      await this.showLocalOSNotification(title, body, `deadline_24h_${notifiedKey}`);
    } catch (_) {}
  }
};
