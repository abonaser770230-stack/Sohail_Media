# سجل إصلاحات الدفعة 14

## عزل خصائص الأقسام بين المتاجر
- عولج مسار `GET /api/store/:identifier/category/:categoryId/attributes`.
- كان الاستعلام يقرأ `category_attributes` باستخدام `category_id` فقط، دون التحقق من أن القسم تابع للمتجر المحدد في الرابط.
- أصبح الاستعلام يربط `category_attributes` بجدول `categories` ويشترط تطابق `categories.store_id` مع المتجر المحلول من `identifier`، إضافة إلى مطابقة القسم المطلوب.
- أضيف تحقق من أن `categoryId` عدد صحيح آمن وموجب؛ المدخل غير الصالح يعيد 400.
- لم تُعدّل البيانات أو الجداول أو قواعد الإنتاج.

## اختبار مضاف
- `scripts/verify-category-tenant-boundary.mjs`
- `npm run test:tenant-category`: 4/4.

## مجموعة الفحوص المعادة
- `test:schema`: ناجح، 35 جدول Drizzle موجودة في bootstrap وschema.sql (اختبار أسماء الجداول).
- `test:orders`: 6/6.
- `test:security`: 2/2.
- `test:auth-escalation`: 4/4.
- `test:staff-prices`: 7/7.
- `test:variant-restock`: 6/6.
- `test:syntax`: 55 ملف TS/TSX دون أخطاء صياغة.

## حدود التحقق
هذه فحوص ساكنة/مصدرية وليست اختبار HTTP متكاملاً ولا اختبار PostgreSQL فعلياً. لا يوجد اتصال بقاعدة الإنتاج. لم تُنفذ استعادة نسخة احتياطية؛ النسخة الحالية لا توفر restore تلقائياً، كما أن النسخ الاحتياطي JSON ليس بديلاً كاملاً عن pg_dump (لا يشمل الأدوار والامتدادات والكائنات الكبيرة والمخططات الخارجية).
