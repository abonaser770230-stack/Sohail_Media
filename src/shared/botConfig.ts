export type BotTemplateKey =
  | 'main_menu'
  | 'products_intro'
  | 'order_selected_template'
  | 'track_prompt'
  | 'payment_info'
  | 'seller_handoff'
  | 'order_confirmed_template';

export type BotSettingsMap = Record<BotTemplateKey, string>;

export const DEFAULT_BOT_SETTINGS: BotSettingsMap = {
  main_menu: `أهلاً بك في المتجر 🏪
اختر من القائمة:
1️⃣ - شوف المنتجات والأقسام
2️⃣ - تتبع طلبك
3️⃣ - طرق الدفع والمحافظ
4️⃣ - تواصل مع التاجر
0️⃣ - 🏠 الرئيسية`,
  products_intro: 'إليك الأقسام والمنتجات المتوفرة الآن 👇',
  order_selected_template:
    'تم اختيار [اسم المنتج] - [السعر]. ارسل اسمك وموقعك لتأكيد الطلب',
  track_prompt: 'اكتب رقم طلبك للتتبع (مثال: WS-1001)',
  payment_info:
    'طرق الدفع المتاحة: كاش، الكريمي جوالي، ون كاش، جيب، U، أم فلوس، فلوسك، حوالة الكريمي.',
  seller_handoff: 'تم تحويلك مباشرة إلى واتساب التاجر، تواصل معه الآن.',
  order_confirmed_template:
    'تم تأكيد طلبك بنجاح ✅\nرقم الطلب: #[رقم الطلب]\nالمنتج: [اسم المنتج]\nالمجموع: [الإجمالي]',
};

export const BOT_SETTING_FIELDS: Array<{
  key: BotTemplateKey;
  label: string;
  hint?: string;
  rows: number;
}> = [
  {
    key: 'main_menu',
    label: 'رسالة القائمة الرئيسية في البوت',
    rows: 7,
  },
  {
    key: 'products_intro',
    label: 'رسالة عرض الأقسام والمنتجات',
    rows: 2,
  },
  {
    key: 'order_selected_template',
    label: 'رسالة اختيار المنتج',
    hint: 'المتغيرات المتاحة: [اسم المنتج] ، [السعر]',
    rows: 3,
  },
  {
    key: 'track_prompt',
    label: 'رسالة طلب رقم التتبع',
    rows: 2,
  },
  {
    key: 'payment_info',
    label: 'رسالة طرق الدفع والمحافظ',
    rows: 3,
  },
  {
    key: 'seller_handoff',
    label: 'رسالة التواصل مع التاجر',
    rows: 2,
  },
  {
    key: 'order_confirmed_template',
    label: 'رسالة تأكيد الطلب',
    hint: 'المتغيرات المتاحة: [رقم الطلب] ، [اسم المنتج] ، [الإجمالي]',
    rows: 4,
  },
];
