<div align="center">
  <img src="public/logo.png" alt="شعار مرحلة التأهيل" width="160" />

  # منصة مرحلة التأهيل

  منصة لمتابعة طلاب الدفعة 48: رصد حضور الجلسات والخميسيات، وتكاليف القرآن والدروس، والاختبارات، والإشعارات.
</div>

## التقنيات

- **الواجهة:** JavaScript (ES Modules) + [Vite](https://vite.dev) + Tailwind CSS 4
- **البيانات والدخول:** Firebase (Auth + Firestore + Cloud Messaging)
- **الاستضافة:** Cloudflare Workers (ملفات ثابتة من `dist/`)
- **الإشعارات:** Cloudflare Worker مستقل في `cloudflare-worker/`

## هيكل المشروع

```
index.html              الصفحة الرئيسية ونوافذ الحوار الثابتة
js/                     منطق التطبيق (app.js هو نقطة الدخول)
css/                    الأنماط الإضافية
src/index.css           مدخل Tailwind
public/                 الأيقونات والشعار و sw.js و manifest.json
branding/               الصور الأصلية للشعار (مصدر الأيقونات)
cloudflare-worker/      خدمة إرسال الإشعارات (Push Worker)
tools/                  سكربتات مساعدة (توليد الأيقونات ومفاتيح VAPID)
firestore.rules         قواعد حماية Firestore
firebase-config.json    إعدادات Firebase للعميل (عامة وليست سرية)
docs/                   توثيق الحماية
```

## التشغيل محلياً

المتطلبات: Node.js 20 أو أحدث.

```bash
npm install
npm run dev
```

ثم افتح http://localhost:3000

## البناء والنشر

```bash
npm run build          # يبني الموقع في dist/
npm run deploy         # يبني وينشر الموقع على Cloudflare (wrangler.jsonc)
npm run deploy:worker  # ينشر خدمة الإشعارات (cloudflare-worker/wrangler.toml)
npm run deploy:rules   # ينشر قواعد Firestore
```

أسرار خدمة الإشعارات تُضاف عبر `npx wrangler secret put <NAME>` من داخل مجلد `cloudflare-worker/`
(`FIREBASE_CLIENT_EMAIL`، `FIREBASE_PRIVATE_KEY`، واختيارياً `VAPID_PUBLIC_KEY` و `VAPID_PRIVATE_JWK`).
لا تضع أي مفتاح سري داخل المستودع.

## سكربتات مساعدة

```bash
python3 tools/generate-icons.py   # يولّد أيقونات public/ من branding/ (يتطلب Pillow)
node tools/generate-vapid.mjs     # يولّد زوج مفاتيح VAPID
```
