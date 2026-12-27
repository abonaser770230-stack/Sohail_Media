# سجل الدفعة 40 — تشديد استثناء الأسرار من تصدير المشروع

## المشكلة
كان تصدير ZIP يستثني `.env` وملفات `.pem` و`.key` ومجلدات محددة، لكنه لا يستثني بعض صيغ الشهادات والمفاتيح وقواعد البيانات المحلية وملفات بيانات الاعتماد الشائعة.

## التعديلات
- استثناء مجلدات `.ssh` و`.secrets` و`secrets` و`credentials` و`certificates` و`certs`.
- استثناء `.npmrc` و`.pypirc` و`.netrc` ومفاتيح SSH وأسماء ملفات `credentials.json` و`secrets.json` و`token.json` و`service-account.json`.
- استثناء ملفات Firebase Admin SDK وclient secret وOAuth token JSON.
- استثناء صيغ المفاتيح والشهادات: PEM/KEY/P12/PFX/JKS/keystore/CRT/CER/DER وغيرها.
- استثناء قواعد البيانات المحلية وملفات dump/backup من ZIP.
- الإبقاء على `.env.example` ضمن التصدير.
- الإبقاء على فحوص symbolic links ومسارات الملفات خارج جذر المشروع.
- إضافة `scripts/verify-project-export-secret-exclusions.mjs` وأمر `test:project-export-exclusions`.

## الاختبارات
- استثناء الأسرار من تصدير المشروع: 6/6.
- فحص صياغة TypeScript/TSX: 55 ملفاً، صفر أخطاء صياغية.

## حدود
هذه قائمة استثناءات دفاعية وليست ضماناً آلياً لاكتشاف كل سر داخل أي ملف نصي أو اسم مخصص. يجب مراجعة قائمة ملفات التصدير قبل مشاركة الأرشيف مع طرف خارجي.
