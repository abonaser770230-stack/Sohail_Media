# سجل الدفعة 34 — تدقيق أعمدة وفهارس وعلاقات قاعدة البيانات

## نتائج التدقيق البنيوي
- 35 جدولاً معرفاً في Drizzle.
- جميع أعمدة Drizzle موجودة في `schema.sql` و`dbBootstrap` بعد احتساب أوامر ALTER الآمنة: لا توجد أعمدة Drizzle مفقودة.
- جميع 11 فهرساً فريداً مسمى في Drizzle ممثلة في `schema.sql` و`dbBootstrap`.
- جميع 45 علاقة Foreign Key معرفة في Drizzle ممثلة في `schema.sql` و`dbBootstrap` بعد الإصلاح.
- `schema.sql` يحتوي جدولاً إضافياً قديماً `otp_challenges` وعشرة أعمدة SQL إضافية خارج Drizzle؛ لم تُحذف لأنها قد تكون توافقاً تاريخياً أو مكونات SQL-only.

## التعديلات
- إضافة فهرس `customers_store_channel_ext_idx` المفقود من `schema.sql`.
- إضافة فهرس `orders_store_client_req_idx` إلى `schema.sql`.
- تحديث `ensureOrdersClientRequestIdColumnSafe()` لإنشاء فهرس idempotency الفريد بشكل `CONCURRENTLY` بعد قفل ترحيل، وفقط إذا لم توجد قيم تاريخية مكررة.
- إذا وُجدت طلبات تاريخية بمفتاح طلب عميل مكرر، يتجاوز النظام إنشاء الفهرس ويصدر تحذيراً؛ لا يحذف أو يعدل أياً من تلك السجلات.
- إضافة علاقة FK المفقودة من `order_items.variant_id` إلى `product_variants.id` في bootstrap باستخدام `NOT VALID` لتجنب فحص/تغيير البيانات التاريخية أثناء التهيئة، مع فرضها على الكتابات الجديدة.
- إضافة سكربتات `verify-schema-column-parity.mjs` و`verify-schema-index-parity.mjs` و`verify-schema-foreign-keys.mjs` وأوامرها في package.json.

## الاختبارات
- أعمدة Drizzle مقابل SQL/bootstrap: جميع الأعمدة ممثلة.
- الفهارس الفريدة: 11/11.
- علاقات FK: 45/45.

## حدود
- هذا تدقيق ملفات المخطط وbootstrap فقط؛ لا توجد نسخة dump من قاعدة الإنتاج ولا اتصال بها، لذلك لم يتم فحص القيود والفهارس الفعلية على DB live.
- علاقة `order_items.variant_id` أضيفت في bootstrap كـ`NOT VALID` لحماية البيانات التاريخية. يجب لاحقاً تدقيق السجلات اليتيمة ثم تنفيذ `VALIDATE CONSTRAINT` بخطة نشر مستقلة.
- فهرس idempotency قد لا يُنشأ إذا كانت هناك مفاتيح تاريخية مكررة؛ تظهر رسالة تحذير ولا يجري حذف أي سجل.
