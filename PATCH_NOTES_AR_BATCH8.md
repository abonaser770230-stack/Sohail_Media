# سجل الدفعة الثامنة — توحيد ملف SQL مع مخطط التطبيق

## ما تم اكتشافه

- كان `schema.sql` يحتوي على 26 جدولاً فقط من أصل 35 جدولاً معرفاً في `src/db/schema.ts`، إضافة إلى جدول OTP قديم مستقل.
- كان جدول `merchant_accounts` في ملف SQL يفتقد عمود `permissions_json`.
- كان جدول المنتجات في ملف SQL يعرّف `template_id` دون علاقة المفتاح الأجنبي إلى `product_templates`، كما أن جدول القوالب كان غائباً.

## التغييرات

1. إضافة الجداول العشرة الناقصة إلى `schema.sql`: `product_templates`, `inventory_movements`, `expenses`, `revenues`, `coupons`, `reviews`, `notifications`, `favorites`, `product_ratings`, `backup_logs`.
2. إضافة `permissions_json` إلى تعريف `merchant_accounts`، وإضافة `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` لدعم قواعد البيانات الموجودة دون حذف أو استبدال بيانات.
3. نقل تعريف `product_templates` إلى ما قبل `products` وربط `products.template_id` به مع `ON DELETE SET NULL`.
4. مطابقة الفهارس الفريدة المسماة في Drizzle للجداول التي تحتاجها، ومنها المخزون، خصائص الأقسام، قيم السمات، القنوات، تدفقات البوت، الكوبونات، المفضلة، تقييمات المنتجات، ومشرفو المتجر.
5. الإبقاء على `otp_challenges` كجدول قديم إضافي موثق، وعدم حذفه أو إسقاطه.
6. تحديث اختبار `npm run test:schema` ليتحقق من وجود جميع جداول Drizzle في كل من `schema.sql` و`dbBootstrap`، بدلاً من التحقق من bootstrap وحده.

## التحقق

- نجح `npm run test:schema`: جميع جداول Drizzle الـ35 موجودة في `schema.sql` و`dbBootstrap`، وملف SQL يحتوي جدولاً إضافياً قديماً هو `otp_challenges`.
- اجتازت ملفات TypeScript/TSX الـ54 فحص التحويل والصياغة دون diagnostics.
- لم يتم تشغيل `schema.sql` على قاعدة بيانات؛ لم يتم تنفيذ أي DDL على قاعدة حية.

## حدود هذه الدفعة

- فحص تغطية أسماء الجداول لا يثبت وحده تطابق كل عمود ونوع وفهرس وقيد مع قاعدة البيانات الفعلية.
- يلزم الحصول على schema-only dump من قاعدة اختبار أو نسخة إنتاج منزوعة البيانات الحساسة لإجراء مقارنة فعلية قبل أي ترحيل.
- `supabase/schema.sql` ملف منفصل لطبقة Supabase المحدودة، وليس بديلاً عن مخطط PostgreSQL الكامل المستخدم بواسطة Drizzle.
