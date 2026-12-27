# سجل الدفعة 36 — توحيد أنواع أعمدة الوقت بين SQL وDrizzle

## المشكلة
كان `schema.sql` يستخدم `TIMESTAMPTZ` لحقول الوقت في جداول Drizzle، بينما Drizzle يستعمل `timestamp()` بدون `withTimezone: true` و`dbBootstrap` يستخدم `TIMESTAMP`. هذا اختلاف نوع حقيقي رغم تطابق أسماء الأعمدة.

## التعديل
- توحيد أعمدة الوقت في جداول Drizzle داخل `schema.sql` إلى `TIMESTAMP` بما يطابق Drizzle وBootstrap.
- الإبقاء على `TIMESTAMPTZ` في جدول `otp_challenges` القديم SQL-only لأنه غير معرف في Drizzle وله دورة حياة منفصلة.
- إضافة `scripts/verify-schema-type-parity.mjs` وأمر `test:schema-types` لمقارنة أنواع أعمدة Drizzle مع SQL وBootstrap.

## الاختبارات
- أنواع الأعمدة: 335/335 متطابقة.
- أعمدة الجداول: 35 جدولاً، لا توجد أعمدة Drizzle مفقودة.
- الفهارس الفريدة: 11/11.
- علاقات FK: 45/45.

## تنبيه للبيانات القائمة
تعديل `schema.sql` يصلح المخطط عند الإنشاء الجديد، لكنه لا يغير نوع أعمدة قاعدة موجودة لأن `CREATE TABLE IF NOT EXISTS` لا يغير الأعمدة الموجودة. لا يمكن تحديد نوع أعمدة قاعدة الإنتاج دون dump أو اتصال، ولم أنفذ تحويلات `ALTER COLUMN TYPE` لأنها تحتاج فحص المنطقة الزمنية والبيانات وخطة ترحيل مستقلة.
