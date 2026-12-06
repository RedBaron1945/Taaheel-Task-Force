/**
 * Cloudflare Worker — FCM HTTP v1 (Data-only) & Legacy Web Push Dispatcher
 * Platform «مرحلة التأهيل» (Cloudflare Workers Free Plan & Firebase Spark Plan Compatible)
 *
 * Separate dedicated API Worker (`taaheel-push-worker`), independent of static site Worker (`taaheel-task-force`).
 * Zero npm dependencies; uses native Web Crypto API.
 *
 * Cloudflare Workers Free Plan Budget (Max 50 Subrequests / Max 6 Concurrent Connections):
 * - MAX_TARGET_USERS_PER_REQUEST = 25 (1 users:batchGet + 1 push_subscriptions:runQuery with cursor)
 * - MAX_DEVICES_PER_REQUEST      = 18 (cursor limit=19; max 18 sends + max 18 UNREGISTERED cleanup PATCHes)
 * - MAX_CONCURRENCY              = 5  (within 6 concurrent outbound connection cap)
 * - Atomic rate-limit + daily quota + idempotency lease (`processing` -> `completed`/`partial`/`failed`):
 *   - General max 2 attempts (4 subrequests) + 1 final state PATCH -> worst-case 47 <= 50 subrequests
 *   - Absence max 3 attempts (6 subrequests) + 1 final state PATCH -> worst-case 49 <= 50 subrequests
 *
 * Required Cloudflare Worker Secrets (`npx wrangler secret put <NAME>`):
 * - FIREBASE_CLIENT_EMAIL : Service Account email (dedicated Service Account with Custom IAM Role, no delete)
 * - FIREBASE_PRIVATE_KEY  : Service Account PKCS#8 PEM private key
 *
 * Optional Legacy Web Push Secrets:
 * - VAPID_PUBLIC_KEY      : Base64url uncompressed 65-byte P-256 public key
 * - VAPID_PRIVATE_JWK     : JSON string of private P-256 JWK
 */

const TE = new TextEncoder();
const TD = new TextDecoder();

const MAX_BODY_BYTES = 131072; // 128 KB
const MAX_TARGET_USERS_PER_REQUEST = 25;
const MAX_ATTENDANCE_TARGETS = 1;
const MAX_DEVICES_PER_REQUEST = 18;
const MAX_CONCURRENCY = 5;
const FETCH_TIMEOUT_MS = 8000;
// Keep undelivered pushes queued for 7 days (phone off / no network), then drop
const PUSH_TTL_SECONDS = 7 * 24 * 3600;

// Persistent Firestore-backed Rate Limits (per-minute per-sender + separated global daily quotas)
const RATE_LIMIT_WINDOW_MS = 60_000;
// One request per student for absence/excuse notices: allow a whole cohort (~45) within one minute
const SUPERVISOR_MAX_REQ_PER_MIN = 60;
const ATTENDANCE_MAX_REQ_PER_MIN = 60;
const DEFAULT_MAX_DAILY_GENERAL_INVOCATIONS = 150;
const DEFAULT_MAX_DAILY_ABSENCE_INVOCATIONS = 200;
const GENERAL_RATE_MAX_ATTEMPTS = 2;
const ABSENCE_RATE_MAX_ATTEMPTS = 3;
const PROCESSING_LEASE_MS = 25_000;
const MAX_IDEM_RECOVERY_ATTEMPTS = 3;

const SUPERVISOR_ROLES = new Set(['supervisor', 'admin']);
const ATTENDANCE_ROLES = new Set(['attendance', 'attendanceAdmin']);
const ALLOWED_TYPES = new Set([
  'custom',
  'auto_new_assignment',
  'auto_absence',
  'auto_excused',
  'auto_deadline',
  'auto_attendance'
]);
const VALID_ID_RE = /^[a-zA-Z0-9_\-]+$/;

let cachedJwks = null;
let cachedJwksAt = 0;

let cachedGoogleToken = null;
let cachedGoogleTokenExp = 0;
let cachedGoogleClientEmail = null;

// ============================================================
// Encoding & Crypto Helpers
// ============================================================

function b64uEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function normalizePrivateKeyPem(raw) {
  let pem = String(raw || '').trim();
  if ((pem.startsWith('"') && pem.endsWith('"')) || (pem.startsWith("'") && pem.endsWith("'"))) {
    pem = pem.slice(1, -1);
  }
  return pem.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim();
}

function pemToArrayBuffer(pem) {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Invalid Service Account private key format (expected PKCS#8 PEM)');
  }
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

// ============================================================
// CORS & Input Validation Helpers
// ============================================================

function resolveCorsOrigin(origin, allowedOriginEnv) {
  if (!origin) return '';
  if (
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:') ||
    /^https:\/\/[a-zA-Z0-9._-]+\.workers\.dev$/.test(origin)
  ) {
    return origin;
  }
  const list = String(allowedOriginEnv || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (list.length === 0) return origin;
  return list.includes(origin) ? origin : list[0];
}

function corsHeaders(origin, allowedOriginEnv) {
  const allow = resolveCorsOrigin(origin, allowedOriginEnv);
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
    'Content-Type': 'application/json; charset=utf-8'
  };
  if (allow) {
    headers['Access-Control-Allow-Origin'] = allow;
  }
  return headers;
}

function jsonResponse(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers });
}

function sanitizeRelativeUrl(rawUrl) {
  const val = String(rawUrl || '/').trim();
  if (!val || val.length > 300) return '/';
  if (!val.startsWith('/') || val.startsWith('//')) return '/';
  return val;
}

function sanitizeTag(rawTag) {
  const cleaned = String(rawTag || 'taheel-push')
    .trim()
    .replace(/[^a-zA-Z0-9_\-:.]/g, '')
    .slice(0, 100);
  return cleaned || 'taheel-push';
}

function validateAndNormalizeInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Invalid JSON request payload.' };
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const messageBody = typeof body.body === 'string' ? body.body.trim() : '';
  const type = typeof body.type === 'string' && body.type.trim() ? body.type.trim() : 'custom';

  if (!title || title.length > 200) {
    return { error: 'Notification title is required and must be <= 200 characters.' };
  }
  if (!messageBody || messageBody.length > 1000) {
    return { error: 'Notification body is required and must be <= 1000 characters.' };
  }
  if (!ALLOWED_TYPES.has(type)) {
    return { error: 'Unsupported notification type.' };
  }

  if (!Array.isArray(body.targetStudentIds) || body.targetStudentIds.length === 0) {
    return { error: 'targetStudentIds must be a non-empty array of user IDs.' };
  }

  const dedupedIds = [];
  const seenIds = new Set();
  for (const rawId of body.targetStudentIds) {
    if (typeof rawId !== 'string') {
      return { error: 'Every targetStudentIds entry must be a string.' };
    }
    const id = rawId.trim();
    if (!id || id.length > 128 || !VALID_ID_RE.test(id)) {
      return { error: 'targetStudentIds contains an invalid user ID format.' };
    }
    if (!seenIds.has(id)) {
      seenIds.add(id);
      dedupedIds.push(id);
    }
    if (dedupedIds.length > MAX_TARGET_USERS_PER_REQUEST) {
      return { error: `Too many recipients per batch (max ${MAX_TARGET_USERS_PER_REQUEST} on Workers Free plan).` };
    }
  }

  const notificationId = typeof body.notificationId === 'string' && VALID_ID_RE.test(body.notificationId.trim())
    ? body.notificationId.trim().slice(0, 128)
    : '';

  let deviceCursor = null;
  if (body.deviceCursor !== undefined && body.deviceCursor !== null && body.deviceCursor !== '') {
    if (typeof body.deviceCursor !== 'string') {
      return { error: 'deviceCursor must be a valid string ID.' };
    }
    const trimmedCursor = body.deviceCursor.trim();
    if (trimmedCursor.length > 160 || !VALID_ID_RE.test(trimmedCursor)) {
      return { error: 'Invalid deviceCursor format.' };
    }
    deviceCursor = trimmedCursor;
  }

  let idempotencyKey = '';
  if (body.idempotencyKey !== undefined && body.idempotencyKey !== null && body.idempotencyKey !== '') {
    if (typeof body.idempotencyKey !== 'string') {
      return { error: 'idempotencyKey must be a valid string.' };
    }
    const trimmedKey = body.idempotencyKey.trim();
    if (trimmedKey.length > 128 || !VALID_ID_RE.test(trimmedKey)) {
      return { error: 'Invalid idempotencyKey format.' };
    }
    idempotencyKey = trimmedKey;
  } else if (notificationId) {
    const cursorSuffix = deviceCursor ? `c_${deviceCursor.slice(-24)}` : 'p0';
    idempotencyKey = `${notificationId}_${cursorSuffix}`.slice(0, 128);
  }

  const defaultTag = notificationId ? `taheel-${notificationId}` : 'taheel-push';

  return {
    data: {
      notificationId,
      idempotencyKey,
      title,
      body: messageBody,
      type,
      url: sanitizeRelativeUrl(body.url),
      tag: sanitizeTag(body.tag || defaultTag),
      targetStudentIds: dedupedIds,
      deviceCursor
    }
  };
}

// ============================================================
// Firebase ID Token Cryptographic Verification
// ============================================================

async function fetchFirebaseJwks(forceRefresh = false) {
  const nowMs = Date.now();
  if (!forceRefresh && cachedJwks && nowMs - cachedJwksAt < 3600_000) {
    return cachedJwks;
  }
  const res = await fetch(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
  );
  if (!res.ok) return cachedJwks || null;
  const json = await res.json();
  cachedJwks = Array.isArray(json.keys) ? json.keys : [];
  cachedJwksAt = nowMs;
  return cachedJwks;
}

async function verifyFirebaseIdToken(token, projectId) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header;
  let payload;
  try {
    header = JSON.parse(TD.decode(b64uDecode(parts[0])));
    payload = JSON.parse(TD.decode(b64uDecode(parts[1])));
  } catch (_) {
    return null;
  }

  if (!header || header.alg !== 'RS256' || !header.kid) return null;

  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
  if (payload.user_id && payload.user_id !== payload.sub) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (typeof payload.iat !== 'number' || payload.iat > now + 300) return null;
  if (typeof payload.auth_time !== 'number' || payload.auth_time > now + 300) return null;

  let keys = await fetchFirebaseJwks(false);
  if (!keys) return null;

  let jwk = keys.find(k => k.kid === header.kid);
  if (!jwk && Date.now() - cachedJwksAt > 60_000) {
    keys = await fetchFirebaseJwks(true);
    jwk = keys?.find(k => k.kid === header.kid);
  }
  if (!jwk) return null;

  try {
    const rsaKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      rsaKey,
      b64uDecode(parts[2]),
      TE.encode(`${parts[0]}.${parts[1]}`)
    );

    return valid ? payload : null;
  } catch (_) {
    return null;
  }
}

// ============================================================
// Google Service Account OAuth2 Access Token (RS256)
// ============================================================

async function getGoogleAccessToken(env) {
  const clientEmail = String(env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyPem = normalizePrivateKeyPem(env.FIREBASE_PRIVATE_KEY);
  if (!clientEmail || !privateKeyPem) {
    throw new Error('Missing FIREBASE_CLIENT_EMAIL or FIREBASE_PRIVATE_KEY secret');
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    cachedGoogleToken &&
    cachedGoogleClientEmail === clientEmail &&
    now < cachedGoogleTokenExp - 120
  ) {
    return cachedGoogleToken;
  }

  const keyBuf = pemToArrayBuffer(privateKeyPem);
  const signingKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBuf,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const headerB64 = b64uEncode(TE.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claimB64 = b64uEncode(TE.encode(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })));

  const unsigned = `${headerB64}.${claimB64}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    signingKey,
    TE.encode(unsigned)
  );
  const assertion = `${unsigned}.${b64uEncode(new Uint8Array(sig))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    }).toString(),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`OAuth2 token exchange failed (${tokenRes.status}): ${errText.slice(0, 200)}`);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    throw new Error('OAuth2 token response missing access_token');
  }

  cachedGoogleToken = tokenData.access_token;
  cachedGoogleTokenExp = now + (Number(tokenData.expires_in) || 3600);
  cachedGoogleClientEmail = clientEmail;
  return cachedGoogleToken;
}

// ============================================================
// Firestore REST API Helpers
// ============================================================

function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  if ('arrayValue' in val) {
    const vals = val.arrayValue?.values || [];
    return vals.map(fromFirestoreValue);
  }
  return undefined;
}

function fromFirestoreDoc(doc) {
  if (!doc || !doc.fields) return null;
  const docName = doc.name || '';
  const out = {
    _docName: docName,
    _docId: docName ? docName.split('/').pop() : '',
    _updateTime: doc.updateTime || ''
  };
  for (const [k, v] of Object.entries(doc.fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function firestoreBaseUrl(projectId, databaseId = '(default)') {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
}

async function fetchUserProfile(projectId, databaseId, uid, accessToken) {
  const url = `${firestoreBaseUrl(projectId, databaseId)}/users/${encodeURIComponent(uid)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Firestore user lookup failed (${res.status})`);
  }
  const doc = await res.json();
  return fromFirestoreDoc(doc);
}

function getSparkQuotaDateKey(nowMs = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(nowMs));
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (_) {}
  return new Date(nowMs).toISOString().slice(0, 10);
}

function sleepMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function jitterDelay(minMs, maxMs) {
  const span = Math.max(1, maxMs - minMs);
  const rand = crypto.getRandomValues(new Uint32Array(1))[0] / 0xffffffff;
  return Math.floor(minMs + rand * span);
}

function parsePositiveIntEnv(rawValue, fallback) {
  const n = Number(rawValue);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function toFirestoreStringArrayValue(items) {
  const clean = Array.isArray(items)
    ? items.filter(v => typeof v === 'string' && v.length > 0).slice(0, MAX_DEVICES_PER_REQUEST)
    : [];
  return {
    arrayValue: {
      values: clean.map(v => ({ stringValue: v }))
    }
  };
}

/**
 * Atomic Firestore-backed Per-Minute Rate Limit + Separated Global Daily Quota + Lease-based Idempotency State Machine.
 * States of `push_rate_limits/idem_{uidPrefix}_{key}`:
 * - `processing` (with 25s lease): actively dispatching; concurrent duplicates receive 409 `idempotency_in_progress`.
 *   If Worker crashes hard and lease expires, a retry atomically reclaims it (up to MAX_IDEM_RECOVERY_ATTEMPTS=3).
 * - `partial`: some devices succeeded (recorded in `sentKeys`), others failed transiently; retry skips `sentKeys`.
 * - `failed`: pre-send error or all devices failed transiently; retry immediately reclaims without waiting for lease.
 * - `completed`: finished (all succeeded or only permanent errors); retries immediately return `deduplicated: true`.
 */
async function enforceRateLimitsAndIdempotency({
  projectId,
  databaseId,
  uid,
  isAbsence,
  maxPerMinute,
  maxDaily,
  idempotencyKey,
  accessToken
}) {
  const base = firestoreBaseUrl(projectId, databaseId);
  const docPrefix = `projects/${projectId}/databases/${databaseId}/documents/push_rate_limits/`;

  const minuteDocName = `${docPrefix}push_${uid}`;
  const dateKey = getSparkQuotaDateKey();
  const dailyDocId = isAbsence ? `daily_absence_${dateKey}` : `daily_general_${dateKey}`;
  const dailyDocName = `${docPrefix}${dailyDocId}`;
  const scopedIdemDocName = idempotencyKey
    ? `${docPrefix}idem_${uid.slice(0, 20)}_${idempotencyKey}`
    : null;

  const docsToRead = [minuteDocName, dailyDocName];
  if (scopedIdemDocName) docsToRead.push(scopedIdemDocName);

  const maxAttempts = isAbsence ? ABSENCE_RATE_MAX_ATTEMPTS : GENERAL_RATE_MAX_ATTEMPTS;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const getRes = await fetch(`${base}:batchGet`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ documents: docsToRead }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });

    if (!getRes.ok) {
      return {
        allowed: false,
        status: 503,
        code: 'rate_limit_store_unavailable',
        error: 'Push quota store temporarily unavailable. Please retry shortly.',
        retryable: isAbsence,
        retryAfter: 5
      };
    }

    const rows = await getRes.json();
    const foundByName = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row && row.found && row.found.name) {
        foundByName.set(row.found.name, row.found);
      }
    }

    // 1) Inspect Idempotency state machine before touching counters
    const rawIdemDoc = scopedIdemDocName ? (foundByName.get(scopedIdemDocName) || null) : null;
    const parsedIdem = rawIdemDoc ? fromFirestoreDoc(rawIdemDoc) : null;
    let previousSentKeys = [];
    let nextIdemAttemptCount = 1;

    if (parsedIdem) {
      const idemStatus = String(parsedIdem.status || 'completed');
      const leaseExpiresAtMs = Number(parsedIdem.leaseExpiresAtMs || 0);
      const prevAttemptCount = Number(parsedIdem.attemptCount || 1);
      previousSentKeys = Array.isArray(parsedIdem.sentKeys)
        ? parsedIdem.sentKeys.filter(k => typeof k === 'string' && k.length > 0).slice(0, MAX_DEVICES_PER_REQUEST)
        : [];

      if (idemStatus === 'completed') {
        return {
          allowed: true,
          deduplicated: true,
          savedNextCursor: typeof parsedIdem.nextCursor === 'string' && parsedIdem.nextCursor ? parsedIdem.nextCursor : null,
          savedHasMore: Boolean(parsedIdem.hasMore)
        };
      }

      if (idemStatus === 'processing' && nowMs < leaseExpiresAtMs) {
        return {
          allowed: false,
          status: 409,
          code: 'idempotency_in_progress',
          error: 'This notification batch is currently being processed.',
          retryable: true,
          retryAfter: 2
        };
      }

      if (prevAttemptCount >= MAX_IDEM_RECOVERY_ATTEMPTS) {
        return {
          allowed: false,
          status: 409,
          code: 'idempotency_recovery_exhausted',
          error: 'Maximum recovery attempts reached for this notification batch.',
          retryable: false
        };
      }

      nextIdemAttemptCount = prevAttemptCount + 1;
    }

    // 2) Evaluate per-sender per-minute counter
    const rawMinuteDoc = foundByName.get(minuteDocName) || null;
    const parsedMinute = rawMinuteDoc ? fromFirestoreDoc(rawMinuteDoc) : null;
    let nextWindowStart = nowMs;
    let nextMinuteCount = 1;

    if (parsedMinute) {
      const prevStart = Number(parsedMinute.windowStartMs || 0);
      const prevCount = Number(parsedMinute.count || 0);
      if (prevStart > 0 && nowMs - prevStart < RATE_LIMIT_WINDOW_MS) {
        if (prevCount >= maxPerMinute) {
          const retryAfter = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (nowMs - prevStart)) / 1000));
          return {
            allowed: false,
            status: 429,
            code: 'per_minute_rate_limited',
            error: 'Too many notification requests. Please wait before retrying.',
            retryable: false,
            retryAfter
          };
        }
        nextWindowStart = prevStart;
        nextMinuteCount = prevCount + 1;
      }
    }

    // 3) Evaluate separated global daily counter (general OR absence)
    const rawDailyDoc = foundByName.get(dailyDocName) || null;
    const parsedDaily = rawDailyDoc ? fromFirestoreDoc(rawDailyDoc) : null;
    const prevDailyCount = Number(parsedDaily?.count || 0);
    if (prevDailyCount >= maxDaily) {
      return {
        allowed: false,
        status: 429,
        code: isAbsence ? 'daily_absence_quota_exceeded' : 'daily_general_quota_exceeded',
        error: isAbsence
          ? 'Daily automatic absence push quota has been reached.'
          : 'Daily general notification push quota has been reached.',
        retryable: false,
        retryAfter: 3600,
        dailyRemaining: 0
      };
    }
    const nextDailyCount = prevDailyCount + 1;

    // 4) Atomic commit: acquire `processing` lease + increment minute & daily quotas
    const writes = [
      {
        update: {
          name: minuteDocName,
          fields: {
            uid: { stringValue: uid },
            windowStartMs: { integerValue: String(nextWindowStart) },
            count: { integerValue: String(nextMinuteCount) },
            updatedAt: { stringValue: nowIso }
          }
        },
        currentDocument: rawMinuteDoc?.updateTime
          ? { updateTime: rawMinuteDoc.updateTime }
          : { exists: false }
      },
      {
        update: {
          name: dailyDocName,
          fields: {
            scope: { stringValue: isAbsence ? 'absence' : 'general' },
            dateKey: { stringValue: dateKey },
            count: { integerValue: String(nextDailyCount) },
            limit: { integerValue: String(maxDaily) },
            updatedAt: { stringValue: nowIso }
          }
        },
        currentDocument: rawDailyDoc?.updateTime
          ? { updateTime: rawDailyDoc.updateTime }
          : { exists: false }
      }
    ];

    if (scopedIdemDocName) {
      writes.push({
        update: {
          name: scopedIdemDocName,
          fields: {
            key: { stringValue: idempotencyKey },
            uid: { stringValue: uid },
            scope: { stringValue: isAbsence ? 'absence' : 'general' },
            dateKey: { stringValue: dateKey },
            status: { stringValue: 'processing' },
            attemptCount: { integerValue: String(nextIdemAttemptCount) },
            leaseExpiresAtMs: { integerValue: String(nowMs + PROCESSING_LEASE_MS) },
            sentKeys: toFirestoreStringArrayValue(previousSentKeys),
            createdAt: { stringValue: String(parsedIdem?.createdAt || nowIso) },
            updatedAt: { stringValue: nowIso }
          }
        },
        currentDocument: rawIdemDoc?.updateTime
          ? { updateTime: rawIdemDoc.updateTime }
          : { exists: false }
      });
    }

    const commitRes = await fetch(`${base}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ writes }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });

    if (commitRes.ok) {
      return {
        allowed: true,
        deduplicated: false,
        idemDocName: scopedIdemDocName,
        previousSentKeys,
        attemptCount: nextIdemAttemptCount,
        dailyCount: nextDailyCount,
        dailyLimit: maxDaily,
        dailyRemaining: Math.max(0, maxDaily - nextDailyCount)
      };
    }

    let errStatus = '';
    try {
      const errJson = await commitRes.json();
      errStatus = String(errJson?.error?.status || '');
    } catch (_) {}

    const isContention =
      commitRes.status === 409 ||
      errStatus === 'FAILED_PRECONDITION' ||
      errStatus === 'ABORTED' ||
      errStatus === 'ALREADY_EXISTS';

    if (isContention && attempt < maxAttempts) {
      const delay = attempt === 1 ? jitterDelay(80, 160) : jitterDelay(180, 320);
      await sleepMs(delay);
      continue;
    }

    if (isContention) {
      return {
        allowed: false,
        status: isAbsence ? 503 : 409,
        code: isAbsence ? 'absence_rate_contention' : 'rate_limit_contention',
        error: 'Concurrent notification quota update conflict. Please retry.',
        retryable: true,
        retryAfter: isAbsence ? 1 : 2
      };
    }

    return {
      allowed: false,
      status: 503,
      code: 'rate_limit_commit_failed',
      error: 'Push quota commit temporarily unavailable.',
      retryable: isAbsence,
      retryAfter: 5
    };
  }

  return {
    allowed: false,
    status: isAbsence ? 503 : 409,
    code: isAbsence ? 'absence_rate_contention' : 'rate_limit_contention',
    error: 'Concurrent notification quota update conflict. Please retry.',
    retryable: true,
    retryAfter: isAbsence ? 1 : 2
  };
}

/**
 * Finalize Idempotency record (`completed`, `partial`, or `failed`) in a single PATCH (1 subrequest, never retried).
 */
async function finalizeIdempotencyRecord({
  idemDocName,
  status,
  sentKeys = [],
  nextCursor = null,
  hasMore = false,
  transientFailed = 0,
  lastError = '',
  accessToken
}) {
  if (!idemDocName) return false;
  const nowIso = new Date().toISOString();
  const fieldPaths = [
    'status',
    'leaseExpiresAtMs',
    'sentKeys',
    'nextCursor',
    'hasMore',
    'transientFailed',
    'lastError',
    'updatedAt'
  ];
  if (status === 'completed') fieldPaths.push('completedAt');

  const maskQuery = fieldPaths.map(f => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&');
  const url = `https://firestore.googleapis.com/v1/${idemDocName}?${maskQuery}`;

  const fields = {
    status: { stringValue: status },
    leaseExpiresAtMs: { integerValue: '0' },
    sentKeys: toFirestoreStringArrayValue(sentKeys),
    nextCursor: nextCursor ? { stringValue: String(nextCursor) } : { nullValue: null },
    hasMore: { booleanValue: Boolean(hasMore) },
    transientFailed: { integerValue: String(Number(transientFailed) || 0) },
    lastError: { stringValue: String(lastError || '').slice(0, 200) },
    updatedAt: { stringValue: nowIso }
  };
  if (status === 'completed') {
    fields.completedAt = { stringValue: nowIso };
  }

  try {
    const res = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    return res.ok;
  } catch (_) {
    return false;
  }
}

/**
 * Verify target recipients strictly against `users` collection and enforce sender scope:
 * - Supervisors (`supervisor`, `admin`): any existing user in `users`.
 * - Attendance officers (`attendance`, `attendanceAdmin`): ONLY `student` users,
 *   and if the officer has an assigned `mahadId` in `users/{uid}`, restricted strictly to that `mahadId`.
 */
async function verifyTargetUsers(projectId, databaseId, candidateIds, senderProfile, accessToken) {
  const base = firestoreBaseUrl(projectId, databaseId);
  const docPrefix = `projects/${projectId}/databases/${databaseId}/documents/users/`;
  const verifiedIds = [];

  const senderRole = String(senderProfile?.role || '');
  const isSupervisorSender = SUPERVISOR_ROLES.has(senderRole);
  const officerMahadScope = !isSupervisorSender && typeof senderProfile?.mahadId === 'string'
    ? senderProfile.mahadId.trim()
    : '';

  const res = await fetch(`${base}:batchGet`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      documents: candidateIds.map(uid => `${docPrefix}${uid}`),
      mask: {
        fieldPaths: ['role', 'mahadId', 'deleted']
      }
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });

  if (!res.ok) {
    throw new Error(`Firestore target users batchGet failed (${res.status})`);
  }

  const rows = await res.json();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row.found) {
      const userObj = fromFirestoreDoc(row.found);
      if (!userObj || userObj.deleted === true) continue;
      const docUid = row.found.name.split('/').pop();

      if (!isSupervisorSender) {
        if (userObj.role !== 'student') continue;
        if (officerMahadScope && String(userObj.mahadId || '').trim() !== officerMahadScope) {
          continue;
        }
      }
      verifiedIds.push(docUid);
    } else if (isSupervisorSender && typeof row.missing === 'string') {
      // Allow supervisor to reach registered push_subscriptions even if users/{uid} profile doc wasn't synced yet
      const missingUid = row.missing.split('/').pop();
      if (missingUid && VALID_ID_RE.test(missingUid)) {
        verifiedIds.push(missingUid);
      }
    }
  }
  return verifiedIds;
}

/**
 * Cursor-paginated Firestore REST query on `push_subscriptions` strictly by `userId`.
 * Uses `orderBy(__name__)` + `startAt(before: false)` (`startAfter`) + `limit(pageLimit + 1)`
 * so each invocation reads at most `pageLimit + 1` (19) subscription documents from Firestore.
 */
async function queryPushSubscriptionsPageByUserIds(
  projectId,
  databaseId,
  userIds,
  deviceCursor,
  pageLimit,
  accessToken
) {
  const base = firestoreBaseUrl(projectId, databaseId);
  const structuredQuery = {
    select: {
      fields: [
        { fieldPath: 'userId' },
        { fieldPath: 'permission' },
        { fieldPath: 'fcmToken' },
        { fieldPath: 'subscription' }
      ]
    },
    from: [{ collectionId: 'push_subscriptions' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'userId' },
        op: 'IN',
        value: {
          arrayValue: {
            values: userIds.map(id => ({ stringValue: id }))
          }
        }
      }
    },
    orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
    limit: pageLimit + 1
  };

  if (deviceCursor) {
    structuredQuery.startAt = {
      values: [{
        referenceValue: `projects/${projectId}/databases/${databaseId}/documents/push_subscriptions/${deviceCursor}`
      }],
      before: false
    };
  }

  const res = await fetch(`${base}:runQuery`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ structuredQuery }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });

  if (!res.ok) {
    throw new Error(`Firestore push_subscriptions query failed (${res.status})`);
  }

  const docs = [];
  const rows = await res.json();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row.document) {
      const parsed = fromFirestoreDoc(row.document);
      if (parsed) docs.push(parsed);
    }
  }

  const hasMore = docs.length > pageLimit;
  const pageDocs = hasMore ? docs.slice(0, pageLimit) : docs;
  const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1]._docId : null;

  return { pageDocs, nextCursor, hasMore };
}

async function disableUnregisteredFcmToken(docName, hasLegacySub, accessToken) {
  if (!docName) return false;
  const nowIso = new Date().toISOString();
  const url =
    `https://firestore.googleapis.com/v1/${docName}` +
    '?updateMask.fieldPaths=fcmToken' +
    '&updateMask.fieldPaths=fcmUpdatedAt' +
    '&updateMask.fieldPaths=hasPushSubscription' +
    '&updateMask.fieldPaths=updatedAt';

  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      fields: {
        fcmToken: { nullValue: null },
        fcmUpdatedAt: { stringValue: nowIso },
        hasPushSubscription: { booleanValue: Boolean(hasLegacySub) },
        updatedAt: { stringValue: nowIso }
      }
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  return res.ok;
}

// Web Push endpoint answered 404/410: the browser subscription no longer exists
async function disableGoneWebPushSubscription(docName, accessToken) {
  if (!docName) return false;
  const nowIso = new Date().toISOString();
  const url =
    `https://firestore.googleapis.com/v1/${docName}` +
    '?updateMask.fieldPaths=subscription' +
    '&updateMask.fieldPaths=updatedAt';
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        subscription: { nullValue: null },
        updatedAt: { stringValue: nowIso }
      }
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  });
  return res.ok;
}

// ============================================================
// FCM HTTP v1 (Strict Data-only Payload) & Concurrency Pool
// ============================================================

function classifyFcmError(status, errJson) {
  const err = errJson?.error || {};
  const details = Array.isArray(err.details) ? err.details : [];
  const fcmDetail = details.find(d => d && typeof d.errorCode === 'string');
  const fcmCode = fcmDetail?.errorCode || '';
  const statusStr = String(err.status || '');
  const message = String(err.message || '');

  const isUnregistered =
    status === 404 ||
    fcmCode === 'UNREGISTERED' ||
    (status === 400 && fcmCode === 'INVALID_ARGUMENT' && /registration token/i.test(message)) ||
    (statusStr === 'NOT_FOUND' && /Requested entity was not found/i.test(message));

  const isTransient =
    !isUnregistered && (
      status === 429 ||
      status >= 500 ||
      fcmCode === 'UNAVAILABLE' ||
      fcmCode === 'INTERNAL' ||
      fcmCode === 'QUOTA_EXCEEDED' ||
      statusStr === 'UNAVAILABLE' ||
      statusStr === 'INTERNAL' ||
      statusStr === 'RESOURCE_EXHAUSTED'
    );

  return {
    isUnregistered,
    isTransient,
    code: fcmCode || statusStr || `HTTP_${status}`,
    message
  };
}

async function sendFcmHttpV1Message(projectId, token, input, accessToken) {
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message: {
          token,
          data: {
            id: String(input.notificationId || input.tag),
            title: input.title,
            body: input.body,
            url: input.url,
            tag: input.tag,
            type: input.type
          },
          android: {
            priority: 'high',
            ttl: `${PUSH_TTL_SECONDS}s`
          },
          apns: {
            headers: {
              'apns-priority': '10'
            }
          },
          webpush: {
            headers: {
              TTL: String(PUSH_TTL_SECONDS),
              Urgency: 'high'
            }
          }
        }
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
  } catch (_) {
    return {
      ok: false,
      isUnregistered: false,
      isTransient: true,
      code: 'NETWORK_OR_TIMEOUT',
      message: 'FCM request failed or timed out'
    };
  }

  if (res.ok) {
    return { ok: true, isUnregistered: false, isTransient: false };
  }

  let errJson = null;
  try {
    errJson = await res.json();
  } catch (_) {}

  const info = classifyFcmError(res.status, errJson);
  return { ok: false, ...info };
}

async function runWithConcurrency(items, limit, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

// ============================================================
// Legacy Web Push Fallback (AES-128-GCM + VAPID ES256)
// Kept solely for existing subscriptions without FCM token
// ============================================================

async function createVapidJwt(endpointUrl, subject, privateJwk) {
  const origin = new URL(endpointUrl).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const headerB64 = b64uEncode(TE.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = b64uEncode(TE.encode(JSON.stringify({ aud: origin, exp, sub: subject })));
  const unsigned = `${headerB64}.${payloadB64}`;

  const key = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    TE.encode(unsigned)
  );

  return `${unsigned}.${b64uEncode(new Uint8Array(sig))}`;
}

async function encryptWebPushPayload(subscription, payloadObject) {
  const uaPublicBytes = b64uDecode(subscription.keys.p256dh);
  const authSecret = b64uDecode(subscription.keys.auth);

  const ephKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );

  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ephKeys.publicKey));
  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaKey },
    ephKeys.privateKey,
    256
  );

  const sharedKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveBits']);
  const keyInfo = concatBytes(TE.encode('WebPush: info\0'), uaPublicBytes, asPublicRaw);
  const ikmBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: keyInfo },
    sharedKey,
    256
  );

  const ikmKey = await crypto.subtle.importKey('raw', ikmBits, 'HKDF', false, ['deriveBits']);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const cekBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: TE.encode('Content-Encoding: aes128gcm\0') },
    ikmKey,
    128
  );
  const nonceBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: TE.encode('Content-Encoding: nonce\0') },
    ikmKey,
    96
  );

  const cekKey = await crypto.subtle.importKey('raw', cekBits, 'AES-GCM', false, ['encrypt']);
  const paddedPlaintext = concatBytes(TE.encode(JSON.stringify(payloadObject)), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(nonceBits) }, cekKey, paddedPlaintext)
  );

  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublicRaw.length;

  return concatBytes(header, asPublicRaw, ciphertext);
}

// ============================================================
// Main Worker Entrypoint
// ============================================================

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin, env.ALLOWED_ORIGIN);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, headers);
    }

    const contentType = request.headers.get('Content-Type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return jsonResponse({ error: 'Unsupported Content-Type (expected application/json)' }, 415, headers);
    }

    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'Request payload too large' }, 413, headers);
    }

    const projectId = String(env.FIREBASE_PROJECT_ID || 'taaheeltaskforce').trim();
    const databaseId = String(env.FIRESTORE_DATABASE_ID || '(default)').trim();

    // 1. Cryptographically verify sender's Firebase ID Token
    const authHeader = request.headers.get('Authorization') || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const claims = await verifyFirebaseIdToken(idToken, projectId);
    if (!claims) {
      return jsonResponse({ error: 'Unauthorized: invalid or expired Firebase ID Token' }, 401, headers);
    }
    const senderUid = claims.sub;

    // 2. Parse & validate request payload safely before making Firestore/OAuth calls
    let rawBodyText = '';
    try {
      rawBodyText = await request.text();
    } catch (_) {
      return jsonResponse({ error: 'Failed to read request body' }, 400, headers);
    }
    if (TE.encode(rawBodyText).length > MAX_BODY_BYTES) {
      return jsonResponse({ error: 'Request payload too large' }, 413, headers);
    }

    let parsedBody;
    try {
      parsedBody = JSON.parse(rawBodyText);
    } catch (_) {
      return jsonResponse({ error: 'Malformed JSON body' }, 400, headers);
    }

    const validated = validateAndNormalizeInput(parsedBody);
    if (validated.error) {
      return jsonResponse({ error: validated.error }, 400, headers);
    }
    const input = validated.data;

    // 3. Authenticate Worker with Google OAuth2 via Service Account secrets
    let googleAccessToken;
    try {
      googleAccessToken = await getGoogleAccessToken(env);
    } catch (authErr) {
      console.error('Worker OAuth2 configuration error:', authErr?.message || authErr);
      return jsonResponse({ error: 'Push service credentials are not configured properly.' }, 500, headers);
    }

    try {
      // 4. Fetch authoritative sender role & scope strictly from Firestore `users/{uid}`
      const senderProfile = await fetchUserProfile(projectId, databaseId, senderUid, googleAccessToken);
      const senderRole = String(senderProfile?.role || '');

      const isSupervisorSender = SUPERVISOR_ROLES.has(senderRole);
      const isAttendanceSender = ATTENDANCE_ROLES.has(senderRole);

      if (!senderProfile || (!isSupervisorSender && !isAttendanceSender)) {
        return jsonResponse({ error: 'Forbidden: sender role is not authorized to dispatch notifications.' }, 403, headers);
      }

      // 5. Enforce anti-bulk & type restrictions for non-supervisors
      if (!isSupervisorSender) {
        if (input.type !== 'auto_absence' && input.type !== 'auto_excused') {
          return jsonResponse({ error: 'Forbidden: only supervisors can send general or custom notifications.' }, 403, headers);
        }
        if (input.targetStudentIds.length > MAX_ATTENDANCE_TARGETS) {
          return jsonResponse({ error: 'Forbidden: attendance officers may only target 1 student per request.' }, 403, headers);
        }
      }

      // 6. Enforce persistent per-minute limit + separated global daily quota + idempotency guard
      const isAbsenceNotification = input.type === 'auto_absence' || input.type === 'auto_excused';
      const maxPerMinute = isSupervisorSender ? SUPERVISOR_MAX_REQ_PER_MIN : ATTENDANCE_MAX_REQ_PER_MIN;
      const maxDaily = isAbsenceNotification
        ? parsePositiveIntEnv(env.MAX_DAILY_ABSENCE_INVOCATIONS, DEFAULT_MAX_DAILY_ABSENCE_INVOCATIONS)
        : parsePositiveIntEnv(env.MAX_DAILY_GENERAL_INVOCATIONS, DEFAULT_MAX_DAILY_GENERAL_INVOCATIONS);

      const rateCheck = await enforceRateLimitsAndIdempotency({
        projectId,
        databaseId,
        uid: senderUid,
        isAbsence: isAbsenceNotification,
        maxPerMinute,
        maxDaily,
        idempotencyKey: input.idempotencyKey,
        accessToken: googleAccessToken
      });

      if (!rateCheck.allowed) {
        const respHeaders = rateCheck.retryAfter
          ? { ...headers, 'Retry-After': String(rateCheck.retryAfter) }
          : headers;
        return jsonResponse(
          {
            ok: false,
            error: rateCheck.error,
            code: rateCheck.code,
            retryable: Boolean(rateCheck.retryable),
            ...(typeof rateCheck.dailyRemaining === 'number' ? { dailyRemaining: rateCheck.dailyRemaining } : {})
          },
          rateCheck.status || 429,
          respHeaders
        );
      }

      if (rateCheck.deduplicated) {
        return jsonResponse({
          ok: true,
          status: 'completed',
          deduplicated: true,
          sent: 0,
          fcmSent: 0,
          webPushSent: 0,
          failed: 0,
          transientFailed: 0,
          unregisteredCleaned: 0,
          processedDocs: 0,
          nextCursor: rateCheck.savedNextCursor || null,
          hasMore: Boolean(rateCheck.savedHasMore)
        }, 200, headers);
      }

      const activeIdemDocName = rateCheck.idemDocName || null;
      const previousSentSet = new Set(Array.isArray(rateCheck.previousSentKeys) ? rateCheck.previousSentKeys : []);
      const deliveredKeySet = new Set(previousSentSet);
      let idemFinalized = false;

      const finalizeOnce = async (params) => {
        if (!activeIdemDocName || idemFinalized) return;
        idemFinalized = true;
        await finalizeIdempotencyRecord({
          idemDocName: activeIdemDocName,
          accessToken: googleAccessToken,
          ...params
        });
      };

      try {
        // 7. Validate recipients against trusted `users` collection & attendance mahadId scope
        const verifiedRecipientIds = await verifyTargetUsers(
          projectId,
          databaseId,
          input.targetStudentIds,
          senderProfile,
          googleAccessToken
        );

        if (verifiedRecipientIds.length === 0) {
          await finalizeOnce({
            status: 'completed',
            sentKeys: Array.from(deliveredKeySet),
            nextCursor: null,
            hasMore: false,
            transientFailed: 0
          });
          return jsonResponse({
            ok: true,
            status: 'completed',
            deduplicated: false,
            sent: 0,
            fcmSent: 0,
            webPushSent: 0,
            failed: 0,
            transientFailed: 0,
            unregisteredCleaned: 0,
            processedDocs: 0,
            nextCursor: null,
            hasMore: false,
            dailyRemaining: rateCheck.dailyRemaining
          }, 200, headers);
        }

        // 8. Cursor-paginated query strictly by `userId` (max 19 docs read per Worker invocation)
        const { pageDocs, nextCursor, hasMore } = await queryPushSubscriptionsPageByUserIds(
          projectId,
          databaseId,
          verifiedRecipientIds,
          input.deviceCursor,
          MAX_DEVICES_PER_REQUEST,
          googleAccessToken
        );

        // Build deduplicated target list strictly from this cursor page (<= 18 devices)
        const fcmByToken = new Map();
        const legacyByEndpoint = new Map();

        for (const sub of pageDocs) {
          if (sub.permission === 'denied') continue;

          const endpoint = typeof sub.subscription?.endpoint === 'string' ? sub.subscription.endpoint : '';
          const hasLegacySub = Boolean(
            endpoint.startsWith('https://') &&
            sub.subscription?.keys?.p256dh &&
            sub.subscription?.keys?.auth
          );

          const token = typeof sub.fcmToken === 'string' ? sub.fcmToken.trim() : '';
          if (token) {
            if (!fcmByToken.has(token)) {
              fcmByToken.set(token, {
                kind: 'fcm',
                deviceKey: `fcm:${sub._docId}`,
                token,
                docs: []
              });
            }
            fcmByToken.get(token).docs.push({
              docId: sub._docId,
              docName: sub._docName,
              hasLegacySub,
              endpoint: hasLegacySub ? endpoint : '',
              subscription: hasLegacySub ? sub.subscription : null
            });
          } else if (hasLegacySub && !legacyByEndpoint.has(endpoint)) {
            legacyByEndpoint.set(endpoint, {
              kind: 'webpush',
              deviceKey: `wp:${sub._docId}`,
              docName: sub._docName,
              subscription: sub.subscription
            });
          }
        }

        // Skip devices already delivered in a previous partial attempt of this same idempotencyKey
        const fcmTargets = Array.from(fcmByToken.values()).filter(t => !previousSentSet.has(t.deviceKey));
        const legacyTargets = Array.from(legacyByEndpoint.values()).filter(t => !previousSentSet.has(t.deviceKey));
        const queuedLegacyEndpoints = new Set(legacyTargets.map(t => t.subscription?.endpoint).filter(Boolean));
        let fcmSent = 0;
        let webPushSent = 0;
        let failed = 0;
        let transientFailed = 0;
        let unregisteredCleaned = 0;

        // 9. Dispatch via FCM HTTP v1 API (Data-only) and clean up UNREGISTERED tokens
        if (fcmTargets.length > 0) {
          const fcmOutcomes = await runWithConcurrency(fcmTargets, MAX_CONCURRENCY, async (target) => {
            const outcome = await sendFcmHttpV1Message(projectId, target.token, input, googleAccessToken);
            if (!outcome.ok && outcome.isUnregistered) {
              for (const docRef of target.docs) {
                try {
                  const cleaned = await disableUnregisteredFcmToken(
                    docRef.docName,
                    docRef.hasLegacySub,
                    googleAccessToken
                  );
                  if (cleaned) unregisteredCleaned++;
                } catch (_) {}
              }
            }
            return { deviceKey: target.deviceKey, docs: target.docs, ...outcome };
          });

          for (const r of fcmOutcomes) {
            if (r?.ok) {
              fcmSent++;
              deliveredKeySet.add(r.deviceKey);
            } else {
              // If FCM delivery failed and this device also has a valid Web Push subscription, queue it as fallback
              let queuedFallback = false;
              if (Array.isArray(r?.docs) && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK) {
                for (const docRef of r.docs) {
                  if (docRef.hasLegacySub && docRef.subscription && docRef.endpoint && !queuedLegacyEndpoints.has(docRef.endpoint)) {
                    const fallbackKey = `wp:${docRef.docId}`;
                    if (!previousSentSet.has(fallbackKey)) {
                      queuedLegacyEndpoints.add(docRef.endpoint);
                      legacyTargets.push({
                        kind: 'webpush',
                        deviceKey: fallbackKey,
                        docName: docRef.docName,
                        subscription: docRef.subscription
                      });
                      queuedFallback = true;
                    }
                  }
                }
              }
              if (!queuedFallback) {
                failed++;
                if (r?.isTransient) transientFailed++;
              }
            }
          }
        }

        // 10. Legacy Web Push fallback for devices without FCM token or where FCM failed (redirect: manual prevents extra hops)
        if (legacyTargets.length > 0 && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK) {
          let privateJwk = null;
          try {
            privateJwk = JSON.parse(env.VAPID_PRIVATE_JWK);
          } catch (_) {}

          if (privateJwk) {
            const legacyPayload = {
              title: input.title,
              body: input.body,
              url: input.url,
              tag: input.tag,
              id: input.notificationId || input.tag
            };

            const legacyOutcomes = await runWithConcurrency(legacyTargets, MAX_CONCURRENCY, async (item) => {
              try {
                const encryptedBody = await encryptWebPushPayload(item.subscription, legacyPayload);
                const jwt = await createVapidJwt(
                  item.subscription.endpoint,
                  env.VAPID_SUBJECT || 'mailto:bbrys005@gmail.com',
                  privateJwk
                );
                const res = await fetch(item.subscription.endpoint, {
                  method: 'POST',
                  redirect: 'manual',
                  headers: {
                    'Content-Type': 'application/octet-stream',
                    'Content-Encoding': 'aes128gcm',
                    'TTL': String(PUSH_TTL_SECONDS),
                    'Urgency': 'high',
                    'Authorization': `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`
                  },
                  body: encryptedBody,
                  signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
                });
                if (res.ok || res.status === 201) {
                  return { deviceKey: item.deviceKey, ok: true, isTransient: false };
                }
                if (res.status === 404 || res.status === 410) {
                  try {
                    if (await disableGoneWebPushSubscription(item.docName, googleAccessToken)) unregisteredCleaned++;
                  } catch (_) {}
                }
                const isPermanent = res.status === 404 || res.status === 410 || (res.status >= 400 && res.status < 500 && res.status !== 429);
                return { deviceKey: item.deviceKey, ok: false, isTransient: !isPermanent };
              } catch (_) {
                return { deviceKey: item.deviceKey, ok: false, isTransient: true };
              }
            });

            for (const r of legacyOutcomes) {
              if (r?.ok) {
                webPushSent++;
                deliveredKeySet.add(r.deviceKey);
              } else {
                failed++;
                if (r?.isTransient) transientFailed++;
              }
            }
          }
        }

        const totalSentNow = fcmSent + webPushSent;
        const allDeliveredKeys = Array.from(deliveredKeySet);
        let finalStatus = 'completed';
        if (transientFailed > 0) {
          finalStatus = allDeliveredKeys.length > 0 ? 'partial' : 'failed';
        }

        await finalizeOnce({
          status: finalStatus,
          sentKeys: allDeliveredKeys,
          nextCursor,
          hasMore,
          transientFailed
        });

        if (finalStatus === 'failed') {
          return jsonResponse({
            ok: false,
            status: 'failed',
            code: 'push_delivery_failed',
            retryable: true,
            sent: 0,
            fcmSent: 0,
            webPushSent: 0,
            failed,
            transientFailed,
            unregisteredCleaned,
            processedDocs: pageDocs.length,
            nextCursor,
            hasMore,
            dailyRemaining: rateCheck.dailyRemaining
          }, 503, { ...headers, 'Retry-After': '1' });
        }

        return jsonResponse({
          ok: true,
          status: finalStatus,
          deduplicated: false,
          retryable: finalStatus === 'partial',
          sent: totalSentNow,
          fcmSent,
          webPushSent,
          failed,
          transientFailed,
          unregisteredCleaned,
          processedDocs: pageDocs.length,
          nextCursor,
          hasMore,
          dailyRemaining: rateCheck.dailyRemaining
        }, 200, headers);
      } catch (dispatchErr) {
        const errMsg = dispatchErr?.message || 'Dispatch interrupted before completion';
        await finalizeOnce({
          status: deliveredKeySet.size > 0 ? 'partial' : 'failed',
          sentKeys: Array.from(deliveredKeySet),
          nextCursor: null,
          hasMore: false,
          transientFailed: 1,
          lastError: errMsg
        });
        console.error('Worker dispatch error:', errMsg);
        return jsonResponse(
          {
            ok: false,
            status: deliveredKeySet.size > 0 ? 'partial' : 'failed',
            code: 'push_dispatch_interrupted',
            retryable: true,
            error: 'Internal push dispatch error'
          },
          503,
          { ...headers, 'Retry-After': '1' }
        );
      }
    } catch (err) {
      console.error('Worker outer error:', err?.message || err);
      return jsonResponse({ error: 'Internal push dispatch error' }, 500, headers);
    }
  }
};
