# سجل الدفعة 30 — مصادقة Webhooks

## الخطر الذي عولج
كانت بعض مسارات استقبال Webhook تقبل طلبات POST دون تحقق توقيع/سر فعلي. مسار WhatsApp العام كان يسمح بالمرور عند غياب token، ومسار by-number لا يتحقق من توقيع POST. كما أن مسارات Instagram/Messenger/Telegram لم تكن تفرض تحققاً قبل معالجة الأحداث.

## التعديلات
- إضافة التحقق من `X-Hub-Signature-256` باستخدام HMAC-SHA256 على `rawBody` المحفوظ من Express، مع مقارنة ثابتة الزمن.
- فرض تحقق Meta على WhatsApp by-number وعلى WhatsApp/Instagram/Messenger في المسار العام.
- فرض `X-Telegram-Bot-Api-Secret-Token` على Webhook Telegram.
- جعل التحقق يفشل مغلقاً إذا لم تضبط الأسرار، مع رد 503 واضح، ورفض التوقيع المفقود/الخاطئ بـ403.
- إضافة `META_APP_SECRET` و`TELEGRAM_WEBHOOK_SECRET` إلى `.env.example` مع شرح موضع استخدامهما.
- رفع عشوائية رموز التحقق للقنوات الجديدة وربط واتساب إلى 32 بايت عشوائية بدلاً من رموز متوقعة/قصيرة.
- إضافة `scripts/verify-webhook-signatures.mjs` وأمر `test:webhook-signatures`.

## إجراء إعداد مطلوب قبل تشغيل Webhooks
يجب ضبط `META_APP_SECRET` المطابق لتطبيق Meta الذي يرسل أحداث WhatsApp/Instagram/Messenger. ويجب ضبط `TELEGRAM_WEBHOOK_SECRET` واستخدام القيمة نفسها في `setWebhook` كـ`secret_token`. من دون هذه القيم ستُرفض Webhook requests عمداً، بدلاً من قبولها بلا مصادقة.

## حدود مهمة
- لا تتوفر أسرار Meta أو Telegram الفعلية في ملفات المشروع، لذلك لم يمكن إجراء اختبار حي مع مزود الخدمة.
- رموز القنوات القديمة الموجودة مسبقاً في قاعدة البيانات لم تُدوّر تلقائياً حتى لا تنقطع إعدادات Webhook الحية دون موافقة وخطة نشر. الرموز العشوائية تنطبق على الإنشاءات الجديدة.
- لم تُنفذ أي تغييرات على قاعدة البيانات الحية.
