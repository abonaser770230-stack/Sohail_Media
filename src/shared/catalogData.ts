export type StoreTypeKey =
  | 'restaurant'
  | 'grocery'
  | 'pharmacy'
  | 'sweets'
  | 'produce'
  | 'gifts'
  | 'clothing'
  | 'silver'
  | 'shoes'
  | 'perfumes'
  | 'stationery'
  | (string & {});

export interface StoreTypeMeta {
  key: string;
  label: string;
  emoji: string;
  isBuiltin?: boolean;
}

export const STORE_TYPES: StoreTypeMeta[] = [
  { key: 'restaurant', label: 'مطعم', emoji: '🍽️', isBuiltin: true },
  { key: 'grocery', label: 'مول وسوبرماركت', emoji: '🛒', isBuiltin: true },
  { key: 'pharmacy', label: 'صيدلية', emoji: '💊', isBuiltin: true },
  { key: 'sweets', label: 'حلويات وكافيه', emoji: '🍰', isBuiltin: true },
  { key: 'produce', label: 'خضار وفواكه ولحوم', emoji: '🥬', isBuiltin: true },
  { key: 'gifts', label: 'تحف وهدايا', emoji: '🎁', isBuiltin: true },
  { key: 'clothing', label: 'ملابس', emoji: '👕', isBuiltin: true },
  { key: 'silver', label: 'فضيات', emoji: '💍', isBuiltin: true },
  { key: 'shoes', label: 'أحذية', emoji: '👟', isBuiltin: true },
  { key: 'perfumes', label: 'عطور', emoji: '🧴', isBuiltin: true },
  { key: 'stationery', label: 'مكتبة', emoji: '📚', isBuiltin: true },
];

export interface CategoryPalette {
  storeType: string;
  key: string;
  name: string;
  emoji: string;
  colorHex: string;
  bgHex: string;
  imageUrl: string;
}

const u = (photoId: string) =>
  `https://images.unsplash.com/${photoId}?auto=format&fit=crop&w=400&q=60`;

/** Fixed unique Unsplash Photo ID per category (70 unique verified HTTP 200 photos) */
export const CATEGORY_PALETTES: CategoryPalette[] = [
  // 1. مطعم (restaurant) — 10 أقسام
  { storeType: 'restaurant', key: 'mandi', name: 'مندي', emoji: '🍛', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1563379091339-03b21ab4a4f8') },
  { storeType: 'restaurant', key: 'fahsa', name: 'فحسة وسلتة', emoji: '🍲', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1547592166-23ac45744acd') },
  { storeType: 'restaurant', key: 'shawarma', name: 'شاورما', emoji: '🌯', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1529006557810-274b9b2fc783') },
  { storeType: 'restaurant', key: 'broast', name: 'بروست', emoji: '🍗', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1626645738196-c2a7c87a8f58') },
  { storeType: 'restaurant', key: 'pizza', name: 'بيتزا', emoji: '🍕', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1513104890138-7c749659a591') },
  { storeType: 'restaurant', key: 'burger', name: 'برجر', emoji: '🍔', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1568901346375-23c9450c58cd') },
  { storeType: 'restaurant', key: 'breakfast', name: 'فطور شعبي', emoji: '🍳', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1533089860892-a7c6f0a88666') },
  { storeType: 'restaurant', key: 'grills', name: 'مشاوي وكباب', emoji: '🥩', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1555939594-58d7cb561ad1') },
  { storeType: 'restaurant', key: 'fish', name: 'أسماك', emoji: '🐟', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1519708227418-c8fd9a32b7a2') },
  { storeType: 'restaurant', key: 'juices', name: 'عصائر', emoji: '🧃', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1600271886742-f049cd451bba') },

  // 2. مول وسوبرماركت (grocery) — 10 أقسام
  { storeType: 'grocery', key: 'rice', name: 'رز', emoji: '🍚', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1586201375761-83865001e31c') },
  { storeType: 'grocery', key: 'sugar', name: 'سكر', emoji: '🧂', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1587049352846-4a222e784d38') },
  { storeType: 'grocery', key: 'oil', name: 'زيت', emoji: '🫙', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1474979266404-7eaacbcd87c5') },
  { storeType: 'grocery', key: 'milk', name: 'حليب وأجبان', emoji: '🥛', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1550583724-b2692b85b150') },
  { storeType: 'grocery', key: 'canned', name: 'معلبات', emoji: '🥫', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1584263347416-85a696b4eda7') },
  { storeType: 'grocery', key: 'spices', name: 'بهارات', emoji: '🌶️', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1596040033229-a9821ebd058d') },
  { storeType: 'grocery', key: 'detergents', name: 'منظفات', emoji: '🧼', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1585421514738-01798e348b17') },
  { storeType: 'grocery', key: 'drinks', name: 'مشروبات', emoji: '🥤', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1543253687-c931c8e01820') },
  { storeType: 'grocery', key: 'bread', name: 'خبز', emoji: '🥖', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1509440159596-0249088772ff') },
  { storeType: 'grocery', key: 'eggs', name: 'بيض', emoji: '🥚', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1582722872445-44dc5f7e3c8f') },

  // 3. صيدلية (pharmacy) — 5 أقسام
  { storeType: 'pharmacy', key: 'medicines', name: 'أدوية', emoji: '💊', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1584308666744-24d5c474f2ae') },
  { storeType: 'pharmacy', key: 'care', name: 'عناية', emoji: '🧴', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1571781926291-c477ebfd024b') },
  { storeType: 'pharmacy', key: 'baby_care', name: 'أطفال', emoji: '👶', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1515488042361-ee00e0ddd4e4') },
  { storeType: 'pharmacy', key: 'vitamins', name: 'فيتامينات', emoji: '🍊', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1584017911766-d451b3d0e843') },
  { storeType: 'pharmacy', key: 'medical_supplies', name: 'مستلزمات طبية', emoji: '🩺', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1603398938378-e54eab446dde') },

  // 4. حلويات وكافيه (sweets) — 7 أقسام
  { storeType: 'sweets', key: 'cake', name: 'كيك', emoji: '🎂', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1578985545062-69928b1d9587') },
  { storeType: 'sweets', key: 'basbousa', name: 'بسبوسة', emoji: '🍰', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1551024601-bec78aea704b') },
  { storeType: 'sweets', key: 'kunafa', name: 'كنافة', emoji: '🍮', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1519676867240-f03562e64548') },
  { storeType: 'sweets', key: 'bint_al_sahn', name: 'بنت الصحن', emoji: '🍯', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1558961363-fa8fdf82db35') },
  { storeType: 'sweets', key: 'coffee', name: 'قهوة', emoji: '☕', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1509042239860-f550ce710b93') },
  { storeType: 'sweets', key: 'tea', name: 'شاي', emoji: '🍵', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1544787219-7f47ccb76574') },
  { storeType: 'sweets', key: 'fresh_juices', name: 'عصائر طازجة', emoji: '🥤', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1546173159-315724a31696') },

  // 5. خضار وفواكه ولحوم (produce) — 5 أقسام
  { storeType: 'produce', key: 'vegetables', name: 'خضار', emoji: '🥬', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1540420773420-3366772f4999') },
  { storeType: 'produce', key: 'fruits', name: 'فواكه', emoji: '🍎', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1619566636858-adf3ef46400b') },
  { storeType: 'produce', key: 'meat', name: 'لحوم', emoji: '🥩', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1607623814075-e51df1bdc82f') },
  { storeType: 'produce', key: 'chicken', name: 'دجاج', emoji: '🍗', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1587593810167-a84920ea0781') },
  { storeType: 'produce', key: 'seafood', name: 'أسماك', emoji: '🐟', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1534422298391-e4f8c172dddb') },

  // 6. تحف وهدايا (gifts) — 6 أقسام
  { storeType: 'gifts', key: 'antiques', name: 'تحف', emoji: '🏺', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1513519245088-0e12902e5a38') },
  { storeType: 'gifts', key: 'gifts_box', name: 'هدايا', emoji: '🎁', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1549465220-1a8b9238cd48') },
  { storeType: 'gifts', key: 'honey', name: 'عسل', emoji: '🍯', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1587049633312-d628ae50a8ae') },
  { storeType: 'gifts', key: 'dates', name: 'تمور', emoji: '🌴', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1595475207225-428b62bda831') },
  { storeType: 'gifts', key: 'incense', name: 'بخور', emoji: '🪔', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1608571423902-eed4a5ad8108') },
  { storeType: 'gifts', key: 'flowers', name: 'ورد', emoji: '💐', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1487530811176-3780de880c2d') },

  // 7. ملابس (clothing) — 7 أقسام
  { storeType: 'clothing', key: 'men', name: 'رجالي', emoji: '👔', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1617137968427-85924c800a22') },
  { storeType: 'clothing', key: 'women', name: 'نسائي', emoji: '👗', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1483985988355-763728e1935b') },
  { storeType: 'clothing', key: 'kids', name: 'أطفال', emoji: '🧒', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1519238263530-99bdd11df2ea') },
  { storeType: 'clothing', key: 'shoes', name: 'أحذية', emoji: '👞', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1542291026-7eec264c27ff') },
  { storeType: 'clothing', key: 'bags', name: 'شنط', emoji: '👜', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1548036328-c9fa89d128fa') },
  { storeType: 'clothing', key: 'perfumes', name: 'عطور', emoji: '🧴', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1541643600914-78b084683601') },
  { storeType: 'clothing', key: 'accessories', name: 'إكسسوارات', emoji: '⌚', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1523170335258-f5ed11844a49') },

  // 8. فضيات (silver) — 5 أقسام
  { storeType: 'silver', key: 'silver_men', name: 'فضة رجالي', emoji: '💍', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1611591437281-460bfbe1220a') },
  { storeType: 'silver', key: 'silver_women', name: 'فضة نسائي', emoji: '✨', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1515562141207-7a88fb7ce338') },
  { storeType: 'silver', key: 'silver_rings', name: 'خواتم', emoji: '💎', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1605100804763-247f67b3557e') },
  { storeType: 'silver', key: 'silver_chains', name: 'سلاسل', emoji: '📿', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1599643478518-a784e5dc4c8f') },
  { storeType: 'silver', key: 'silver_acc', name: 'إكسسوارات فضة', emoji: '🎁', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1535632066927-ab7c9ab60908') },

  // 9. أحذية (shoes) — 5 أقسام
  { storeType: 'shoes', key: 'shoes_men', name: 'رجالي', emoji: '👞', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1614252235316-8c857d38b5f4') },
  { storeType: 'shoes', key: 'shoes_women', name: 'نسائي', emoji: '👠', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1543163521-1bf539c55dd2') },
  { storeType: 'shoes', key: 'shoes_kids', name: 'أطفال', emoji: '👟', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1514989940723-e8e51635b782') },
  { storeType: 'shoes', key: 'shoes_sport', name: 'رياضي', emoji: '🏃', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1606107557195-0e29a4b5b4aa') },
  { storeType: 'shoes', key: 'shoes_sandals', name: 'صنادل وشباشب', emoji: '🩴', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1603487742131-4160ec999306') },

  // 10. عطور (perfumes) — 5 أقسام
  { storeType: 'perfumes', key: 'perf_men', name: 'عطور رجالي', emoji: '🧴', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1594035910387-fea47794261f') },
  { storeType: 'perfumes', key: 'perf_women', name: 'عطور نسائي', emoji: '🌸', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1588405748880-12d1d2a59f75') },
  { storeType: 'perfumes', key: 'perf_oud', name: 'عود وبخور', emoji: '🪔', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1592945403244-b3fbafd7f539') },
  { storeType: 'perfumes', key: 'perf_musk', name: 'مسك', emoji: '✨', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1615634260167-c8cdede054de') },
  { storeType: 'perfumes', key: 'perf_arabic', name: 'عطور عربية', emoji: '🏺', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1595425970377-c9703cf48b6d') },

  // 11. مكتبة (stationery) — 5 أقسام
  { storeType: 'stationery', key: 'school_supplies', name: 'أدوات مدرسية', emoji: '🎒', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1588072432836-e10032774350') },
  { storeType: 'stationery', key: 'notebooks_books', name: 'دفاتر وكتب', emoji: '📚', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1544716278-ca5e3f4abd8c') },
  { storeType: 'stationery', key: 'pens', name: 'أقلام', emoji: '✒️', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1585336261022-680e295ce3fe') },
  { storeType: 'stationery', key: 'edu_games', name: 'ألعاب تعليمية', emoji: '🧩', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1587654780291-39c9404d746b') },
  { storeType: 'stationery', key: 'office_supplies', name: 'مستلزمات مكتبية', emoji: '📎', colorHex: '#075E54', bgHex: '#F0F2F5', imageUrl: u('photo-1497032628192-86f99bcd76bc') },
];

export const ORDER_STATUS_META: Record<
  string,
  { label: string; emoji: string; colorHex: string; bgHex: string; customerMsg: string }
> = {
  received: {
    label: 'جديد',
    emoji: '🟢',
    colorHex: '#075E54',
    bgHex: '#E7F8EE',
    customerMsg: 'تم استلام طلبك بنجاح، وبانتظار التجهيز من المتجر',
  },
  accepted: {
    label: 'تم القبول',
    emoji: '✅',
    colorHex: '#075E54',
    bgHex: '#E7F8EE',
    customerMsg: 'تم قبول طلبك، قيد التجهيز (التوصيل عن طريق المتجر مباشرة)',
  },
  preparing: {
    label: 'قيد التجهيز',
    emoji: '👨‍🍳',
    colorHex: '#075E54',
    bgHex: '#F0F2F5',
    customerMsg: 'طلبك الآن قيد التجهيز في المتجر',
  },
  on_the_way: {
    label: 'في الطريق',
    emoji: '🛵',
    colorHex: '#075E54',
    bgHex: '#E7F8EE',
    customerMsg: 'طلبك الآن في الطريق إليك عبر توصيل المتجر مباشرة',
  },
  delivered: {
    label: 'تم التوصيل',
    emoji: '🎉',
    colorHex: '#075E54',
    bgHex: '#E7F8EE',
    customerMsg: 'تم توصيل طلبك بنجاح، شكراً لتعاملك معنا',
  },
  rejected: {
    label: 'ملغي',
    emoji: '⛔',
    colorHex: '#991B1B',
    bgHex: '#FEF2F2',
    customerMsg: 'تم إلغاء الطلب من المتجر',
  },
};

export interface TemplateSeedItem {
  storeType: string;
  categoryKey: string;
  categoryName: string;
  categoryEmoji: string;
  colorHex: string;
  bgHex: string;
  name: string;
  emoji: string;
  unit: string;
  defaultPrice: number; // Always 0 — store owner sets their own price
  defaultCost: number;
  description: string;
  imageUrl: string;
}

const catMeta = (storeType: string, key: string) =>
  CATEGORY_PALETTES.find((c) => c.storeType === storeType && c.key === key) || CATEGORY_PALETTES[0];

function tpl(
  storeType: string,
  categoryKey: string,
  name: string,
  emoji: string,
  unit = 'حبة',
  description = '',
  customImageUrl?: string,
): TemplateSeedItem {
  const c = catMeta(storeType, categoryKey);
  return {
    storeType,
    categoryKey: c.key,
    categoryName: c.name,
    categoryEmoji: c.emoji,
    colorHex: c.colorHex,
    bgHex: c.bgHex,
    name,
    emoji,
    unit,
    defaultPrice: 0,
    defaultCost: 0,
    description: description || `${name} — يحدد التاجر السعر لاحقاً`,
    imageUrl: customImageUrl || c.imageUrl,
  };
}

/** 11 Store Types × 70 Categories × 5 Yemeni Items Each = 350 Items (ALL Price Empty) */
export const YEMEN_PRODUCT_TEMPLATES: TemplateSeedItem[] = [
  // ================= 1. مطعم (restaurant) — 50 صنف =================
  tpl('restaurant', 'mandi', 'حبة مندي', '🍛', 'حبة'),
  tpl('restaurant', 'mandi', 'نصف مندي', '🍛', 'نصف'),
  tpl('restaurant', 'mandi', 'ربع مندي', '🍛', 'ربع'),
  tpl('restaurant', 'mandi', 'مندي لحم', '🍛', 'نفر'),
  tpl('restaurant', 'mandi', 'مندي دجاج', '🍛', 'نفر'),

  tpl('restaurant', 'fahsa', 'فحسة', '🍲', 'حرضة'),
  tpl('restaurant', 'fahsa', 'سلتة', '🍲', 'حرضة'),
  tpl('restaurant', 'fahsa', 'عقدة', '🍲', 'صحن'),
  tpl('restaurant', 'fahsa', 'شكشوكة', '🍳', 'صحن'),
  tpl('restaurant', 'fahsa', 'بيض', '🥚', 'صحن'),

  tpl('restaurant', 'shawarma', 'شاورما صاروخ', '🌯', 'حبة'),
  tpl('restaurant', 'shawarma', 'شاورما عربي', '🌯', 'وجبة'),
  tpl('restaurant', 'shawarma', 'شاورما صحن', '🌯', 'صحن'),
  tpl('restaurant', 'shawarma', 'كرسبي رول', '🌯', 'حبة'),
  tpl('restaurant', 'shawarma', 'شاورما دجاج', '🌯', 'حبة'),

  tpl('restaurant', 'broast', 'بروست حراق', '🍗', 'وجبة'),
  tpl('restaurant', 'broast', 'بروست عادي', '🍗', 'وجبة'),
  tpl('restaurant', 'broast', 'بروست لمة العائلة', '🍗', 'وجبة'),
  tpl('restaurant', 'broast', 'بروست أطفال', '🍗', 'وجبة'),
  tpl('restaurant', 'broast', 'بروست مشكل', '🍗', 'وجبة'),

  tpl('restaurant', 'pizza', 'بيتزا خضار', '🍕', 'وسط'),
  tpl('restaurant', 'pizza', 'بيتزا دجاج', '🍕', 'وسط'),
  tpl('restaurant', 'pizza', 'بيتزا لحم', '🍕', 'وسط'),
  tpl('restaurant', 'pizza', 'بيتزا جبن', '🍕', 'وسط'),
  tpl('restaurant', 'pizza', 'بيتزا مشكل', '🍕', 'وسط'),

  tpl('restaurant', 'burger', 'تراك برجر', '🍔', 'وجبة'),
  tpl('restaurant', 'burger', 'دبل برجر', '🍔', 'وجبة'),
  tpl('restaurant', 'burger', 'برجر دجاج', '🍔', 'وجبة'),
  tpl('restaurant', 'burger', 'برجر لحم', '🍔', 'وجبة'),
  tpl('restaurant', 'burger', 'برجر أطفال', '🍔', 'وجبة'),

  tpl('restaurant', 'breakfast', 'فول', '🥣', 'صحن'),
  tpl('restaurant', 'breakfast', 'فاصوليا', '🥣', 'صحن'),
  tpl('restaurant', 'breakfast', 'بيض', '🍳', 'صحن'),
  tpl('restaurant', 'breakfast', 'جبن', '🧀', 'صحن'),
  tpl('restaurant', 'breakfast', 'خبز', '🥖', 'حبة'),

  tpl('restaurant', 'grills', 'كباب', '🥩', 'نفر'),
  tpl('restaurant', 'grills', 'مشاوي مشكل', '🥩', 'صحن'),
  tpl('restaurant', 'grills', 'ريش', '🥩', 'نفر'),
  tpl('restaurant', 'grills', 'أوصال', '🍢', 'نفر'),
  tpl('restaurant', 'grills', 'كفتة', '🥩', 'نفر'),

  tpl('restaurant', 'fish', 'سمك مشوي', '🐟', 'كيلو'),
  tpl('restaurant', 'fish', 'سمك مقلي', '🐟', 'نفر'),
  tpl('restaurant', 'fish', 'رز صيادية', '🍚', 'صحن'),
  tpl('restaurant', 'fish', 'جمبري', '🦐', 'صحن'),
  tpl('restaurant', 'fish', 'شوربة بحرية', '🍲', 'صحن'),

  tpl('restaurant', 'juices', 'عصير مانجو', '🥭', 'كوب'),
  tpl('restaurant', 'juices', 'عصير برتقال', '🍊', 'كوب'),
  tpl('restaurant', 'juices', 'عصير أفوكادو', '🥑', 'كوب'),
  tpl('restaurant', 'juices', 'عصير موز', '🍌', 'كوب'),
  tpl('restaurant', 'juices', 'عصير مشكل', '🧃', 'كوب'),

  // ================= 2. مول وسوبرماركت (grocery) — 50 صنف =================
  tpl('grocery', 'rice', 'رز بسمتي هندي 5 كيلو', '🍚', 'كيس'),
  tpl('grocery', 'rice', 'رز بسمتي 10 كيلو', '🍚', 'كيس'),
  tpl('grocery', 'rice', 'رز مزة طويل الحبة', '🍚', 'كيس'),
  tpl('grocery', 'rice', 'رز مصري 5 كيلو', '🍚', 'كيس'),
  tpl('grocery', 'rice', 'رز ياسمين 2 كيلو', '🍚', 'كيس'),

  tpl('grocery', 'sugar', 'سكر أبيض ناعم 5 كيلو', '🧂', 'كيس'),
  tpl('grocery', 'sugar', 'سكر أبيض 2 كيلو', '🧂', 'كيس'),
  tpl('grocery', 'sugar', 'سكر خشن 10 كيلو', '🧂', 'كيس'),
  tpl('grocery', 'sugar', 'سكر بني طبيعي', '🧂', 'عبوة'),
  tpl('grocery', 'sugar', 'سكر بودرة 500 جم', '🧂', 'عبوة'),

  tpl('grocery', 'oil', 'زيت طبخ نباتي 1.8 لتر', '🫙', 'عبوة'),
  tpl('grocery', 'oil', 'زيت دوار الشمس 1.5 لتر', '🫙', 'عبوة'),
  tpl('grocery', 'oil', 'زيت ذرة صافي 1.8 لتر', '🫙', 'عبوة'),
  tpl('grocery', 'oil', 'زيت زيتون بكر 500 مل', '🫒', 'عبوة'),
  tpl('grocery', 'oil', 'سمن بلدي يمني 1 كيلو', '🫙', 'عبوة'),

  tpl('grocery', 'milk', 'حليب مجفف ممتاز 900 جم', '🥛', 'علبة'),
  tpl('grocery', 'milk', 'حليب طويل الأجل 1 لتر', '🥛', 'عبوة'),
  tpl('grocery', 'milk', 'حليب مبخر شاي عدني', '🥛', 'علبة'),
  tpl('grocery', 'milk', 'جبن مثلثات عائلي', '🧀', 'علبة'),
  tpl('grocery', 'milk', 'جبن شيدر كاسات', '🧀', 'عبوة'),

  tpl('grocery', 'canned', 'تونة قطع بالزيت', '🥫', 'علبة'),
  tpl('grocery', 'canned', 'فول مدمس يمني', '🥫', 'علبة'),
  tpl('grocery', 'canned', 'فاصوليا حمراء معلبة', '🥫', 'علبة'),
  tpl('grocery', 'canned', 'معجون طماطم 400 جم', '🍅', 'علبة'),
  tpl('grocery', 'canned', 'بازلاء خضراء معلبة', '🥫', 'علبة'),

  tpl('grocery', 'spices', 'بهارات كبسة ومندي', '🌶️', 'عبوة'),
  tpl('grocery', 'spices', 'حوائج فحسة وسلتة', '🌶️', 'عبوة'),
  tpl('grocery', 'spices', 'كمون مطحون بلدي', '🌶️', 'عبوة'),
  tpl('grocery', 'spices', 'فلفل أسود حب ومطحون', '🌶️', 'عبوة'),
  tpl('grocery', 'spices', 'هيل أخضر فاخر', '🌶️', 'عبوة'),

  tpl('grocery', 'detergents', 'صابون غسيل بودرة 2.5 كيلو', '🧼', 'كيس'),
  tpl('grocery', 'detergents', 'سائل جلي ليمون 1 لتر', '🧴', 'عبوة'),
  tpl('grocery', 'detergents', 'كلور مبيض ومعقم', '🧼', 'عبوة'),
  tpl('grocery', 'detergents', 'معطر ومطهر أرضيات', '🧴', 'عبوة'),
  tpl('grocery', 'detergents', 'مناديل ورقية عائلية', '🧻', 'باكت'),

  tpl('grocery', 'drinks', 'ماء معدني كرتون', '💧', 'كرتون'),
  tpl('grocery', 'drinks', 'مشروب غازي كولا', '🥤', 'علبة'),
  tpl('grocery', 'drinks', 'عصير مانجو معلب', '🧃', 'عبوة'),
  tpl('grocery', 'drinks', 'مشروب طاقة بارد', '🥤', 'علبة'),
  tpl('grocery', 'drinks', 'شاي مثلج بالخوخ', '🧃', 'عبوة'),

  tpl('grocery', 'bread', 'خبز تنور رطب', '🥖', 'حبة'),
  tpl('grocery', 'bread', 'خبز توست أبيض', '🍞', 'كيس'),
  tpl('grocery', 'bread', 'خبز صامولي طازج', '🥖', 'باكت'),
  tpl('grocery', 'bread', 'خبز بر أسمر', '🍞', 'باكت'),
  tpl('grocery', 'bread', 'كدم يمني طازج', '🥖', 'حبة'),

  tpl('grocery', 'eggs', 'طبق بيض بلدي 30 حبة', '🥚', 'طبق'),
  tpl('grocery', 'eggs', 'نصف طبق بيض 15 حبة', '🥚', 'طبق'),
  tpl('grocery', 'eggs', 'بيض أبيض طازج 30 حبة', '🥚', 'طبق'),
  tpl('grocery', 'eggs', 'بيض أحمر مزارع 15 حبة', '🥚', 'طبق'),
  tpl('grocery', 'eggs', 'بيض عضوي 10 حبات', '🥚', 'علبة'),

  // ================= 3. صيدلية (pharmacy) — 25 صنف =================
  tpl('pharmacy', 'medicines', 'مسكن ألم خافض حرارة', '💊', 'علبة'),
  tpl('pharmacy', 'medicines', 'شراب سعال بالأعشاب', '💊', 'زجاجة'),
  tpl('pharmacy', 'medicines', 'أقراص مضاد حساسية', '💊', 'علبة'),
  tpl('pharmacy', 'medicines', 'قطرة أنف ملحي', '💊', 'عبوة'),
  tpl('pharmacy', 'medicines', 'فوار حموضة ومعدة', '💊', 'علبة'),

  tpl('pharmacy', 'care', 'غسول وجه لطيف', '🧴', 'عبوة'),
  tpl('pharmacy', 'care', 'كريم مرطب يومي', '🧴', 'عبوة'),
  tpl('pharmacy', 'care', 'واقي شمس SPF 50', '🧴', 'عبوة'),
  tpl('pharmacy', 'care', 'شامبو طبي للقشرة', '🧴', 'عبوة'),
  tpl('pharmacy', 'care', 'معجون أسنان طبي', '🪥', 'عبوة'),

  tpl('pharmacy', 'baby_care', 'حفاضات أطفال اقتصادية', '👶', 'باكت'),
  tpl('pharmacy', 'baby_care', 'حليب أطفال مدعم', '🍼', 'علبة'),
  tpl('pharmacy', 'baby_care', 'مناديل مبللة للأطفال', '👶', 'عبوة'),
  tpl('pharmacy', 'baby_care', 'كريم التهاب حفاض', '🧴', 'عبوة'),
  tpl('pharmacy', 'baby_care', 'زيت أطفال مرطب', '🧴', 'عبوة'),

  tpl('pharmacy', 'vitamins', 'فيتامين سي 1000 ملجم', '🍊', 'علبة'),
  tpl('pharmacy', 'vitamins', 'فيتامين د3 يومي', '💊', 'علبة'),
  tpl('pharmacy', 'vitamins', 'ملتي فيتامين متكامل', '💊', 'علبة'),
  tpl('pharmacy', 'vitamins', 'أوميجا 3 كبسولات', '💊', 'علبة'),
  tpl('pharmacy', 'vitamins', 'حديد وحمض الفوليك', '💊', 'علبة'),

  tpl('pharmacy', 'medical_supplies', 'جهاز قياس حرارة رقمي', '🩺', 'جهاز'),
  tpl('pharmacy', 'medical_supplies', 'جهاز قياس ضغط', '🩺', 'جهاز'),
  tpl('pharmacy', 'medical_supplies', 'لاصق جروح طبي', '🩹', 'علبة'),
  tpl('pharmacy', 'medical_supplies', 'شاش وقطن معقم', '🩹', 'عبوة'),
  tpl('pharmacy', 'medical_supplies', 'كمامات طبية 50 حبة', '😷', 'علبة'),

  // ================= 4. حلويات وكافيه (sweets) — 35 صنف =================
  tpl('sweets', 'cake', 'كيك شوكولاتة بلجيكية', '🎂', 'قالب'),
  tpl('sweets', 'cake', 'كيك فانيلا بالفواكه', '🎂', 'قالب'),
  tpl('sweets', 'cake', 'كيك رد فيلفت', '🎂', 'قطعة'),
  tpl('sweets', 'cake', 'تشيز كيك فراولة', '🍰', 'قطعة'),
  tpl('sweets', 'cake', 'كيك تمر بالكراميل', '🎂', 'قطعة'),

  tpl('sweets', 'basbousa', 'بسبوسة بالقشطة', '🍰', 'صحن'),
  tpl('sweets', 'basbousa', 'بسبوسة سادة بالسمن البلدي', '🍰', 'صحن'),
  tpl('sweets', 'basbousa', 'بسبوسة بالفستق', '🍰', 'صحن'),
  tpl('sweets', 'basbousa', 'بسبوسة بالشوكولاتة', '🍰', 'صحن'),
  tpl('sweets', 'basbousa', 'بسبوسة جوز الهند', '🍰', 'صحن'),

  tpl('sweets', 'kunafa', 'كنافة بالجبن', '🍮', 'صحن'),
  tpl('sweets', 'kunafa', 'كنافة بالقشطة', '🍮', 'صحن'),
  tpl('sweets', 'kunafa', 'كنافة نوتيلا', '🍮', 'صحن'),
  tpl('sweets', 'kunafa', 'كنافة بالمكسرات', '🍮', 'صحن'),
  tpl('sweets', 'kunafa', 'كنافة أصابع', '🍮', 'صحن'),

  tpl('sweets', 'bint_al_sahn', 'بنت الصحن بالعسل البلدي', '🍯', 'صحن'),
  tpl('sweets', 'bint_al_sahn', 'بنت الصحن وسط', '🍯', 'صحن'),
  tpl('sweets', 'bint_al_sahn', 'بنت الصحن صغيرة', '🍯', 'صحن'),
  tpl('sweets', 'bint_al_sahn', 'بنت الصحن بحبة البركة', '🍯', 'صحن'),
  tpl('sweets', 'bint_al_sahn', 'ملوج يمني بالسمن والعسل', '🍯', 'حبة'),

  tpl('sweets', 'coffee', 'قهوة عربية بالهيل', '☕', 'دلة'),
  tpl('sweets', 'coffee', 'قهوة يمنية قشر', '☕', 'كوب'),
  tpl('sweets', 'coffee', 'إسبريسو ساخن', '☕', 'كوب'),
  tpl('sweets', 'coffee', 'كابتشينو كريمي', '☕', 'كوب'),
  tpl('sweets', 'coffee', 'لاتيه بارد', '🥤', 'كوب'),

  tpl('sweets', 'tea', 'شاي عدني بالهيل', '🍵', 'كوب'),
  tpl('sweets', 'tea', 'شاي أحمر بالنعناع', '🍵', 'كوب'),
  tpl('sweets', 'tea', 'شاي أخضر طبيعي', '🍵', 'كوب'),
  tpl('sweets', 'tea', 'شاي كرك فاخر', '🍵', 'كوب'),
  tpl('sweets', 'tea', 'شاي زنجبيل وليمون', '🍵', 'كوب'),

  tpl('sweets', 'fresh_juices', 'عصير مانجو طازج', '🥭', 'كوب'),
  tpl('sweets', 'fresh_juices', 'عصير فراولة طازج', '🍓', 'كوب'),
  tpl('sweets', 'fresh_juices', 'عصير أفوكادو بالمكسرات', '🥑', 'كوب'),
  tpl('sweets', 'fresh_juices', 'عصير رمان طبيعي', '🧃', 'كوب'),
  tpl('sweets', 'fresh_juices', 'كوكتيل فواكه طبقات', '🥤', 'كوب'),

  // ================= 5. خضار وفواكه ولحوم (produce) — 25 صنف =================
  tpl('produce', 'vegetables', 'طماطم بلدي طازج', '🍅', 'كيلو'),
  tpl('produce', 'vegetables', 'بطاطس صعدة طازج', '🥔', 'كيلو'),
  tpl('produce', 'vegetables', 'بصل أحمر بلدي', '🧅', 'كيلو'),
  tpl('produce', 'vegetables', 'خيار مزارع طازج', '🥒', 'كيلو'),
  tpl('produce', 'vegetables', 'فلفل رومي وأخضر', '🫑', 'كيلو'),

  tpl('produce', 'fruits', 'موز تهامي طازج', '🍌', 'كيلو'),
  tpl('produce', 'fruits', 'مانجو يمني فاخر', '🥭', 'كيلو'),
  tpl('produce', 'fruits', 'تفاح أحمر مقرمش', '🍎', 'كيلو'),
  tpl('produce', 'fruits', 'برتقال عصير طازج', '🍊', 'كيلو'),
  tpl('produce', 'fruits', 'عنب صعدة أسود', '🍇', 'كيلو'),

  tpl('produce', 'meat', 'لحم غنم بلدي بالعظم', '🥩', 'كيلو'),
  tpl('produce', 'meat', 'لحم غنم صافي هبرة', '🥩', 'كيلو'),
  tpl('produce', 'meat', 'لحم عجل بلدي طازج', '🥩', 'كيلو'),
  tpl('produce', 'meat', 'لحم مفروم طازج', '🥩', 'كيلو'),
  tpl('produce', 'meat', 'كبدة غنم بلدي', '🥩', 'كيلو'),

  tpl('produce', 'chicken', 'دجاج طازج كامل', '🍗', 'حبة'),
  tpl('produce', 'chicken', 'صدور دجاج فيليه', '🍗', 'كيلو'),
  tpl('produce', 'chicken', 'أفخاذ دجاج طازجة', '🍗', 'كيلو'),
  tpl('produce', 'chicken', 'أجنحة دجاج متبلة', '🍗', 'كيلو'),
  tpl('produce', 'chicken', 'دجاج مفروم طازج', '🍗', 'كيلو'),

  tpl('produce', 'seafood', 'سمك ديرك طازج', '🐟', 'كيلو'),
  tpl('produce', 'seafood', 'سمك بياض بحري', '🐟', 'كيلو'),
  tpl('produce', 'seafood', 'جمبري بحر أحمر', '🦐', 'كيلو'),
  tpl('produce', 'seafood', 'سمك كنعد شرائح', '🐟', 'كيلو'),
  tpl('produce', 'seafood', 'سمك جحش طازج', '🐟', 'كيلو'),

  // ================= 6. تحف وهدايا (gifts) — 30 صنف =================
  tpl('gifts', 'antiques', 'مبخرة نحاسية تراثية', '🏺', 'تحفة'),
  tpl('gifts', 'antiques', 'لوحة خط عربي خشبية', '🖼️', 'تحفة'),
  tpl('gifts', 'antiques', 'دلة قهوة يمنية نحاس', '🫖', 'تحفة'),
  tpl('gifts', 'antiques', 'فازة خزف مزخرفة', '🏺', 'تحفة'),
  tpl('gifts', 'antiques', 'مجسم تراثي صنعاني', '🏛️', 'تحفة'),

  tpl('gifts', 'gifts_box', 'بوكس هدايا فاخر متكامل', '🎁', 'صندوق'),
  tpl('gifts', 'gifts_box', 'طقم هدية عطر ومبخرة', '🎁', 'طقم'),
  tpl('gifts', 'gifts_box', 'علبة شوكولاتة وهدايا', '🎁', 'صندوق'),
  tpl('gifts', 'gifts_box', 'سلة هدايا مناسبات', '🎁', 'سلة'),
  tpl('gifts', 'gifts_box', 'بوكس هدية رجالي فاخر', '🎁', 'صندوق'),

  tpl('gifts', 'honey', 'عسل سدر يمني دوعني 1 كيلو', '🍯', 'عبوة'),
  tpl('gifts', 'honey', 'عسل سدر وصابي أصلي', '🍯', 'عبوة'),
  tpl('gifts', 'honey', 'عسل سمر طبيعي 500 جم', '🍯', 'عبوة'),
  tpl('gifts', 'honey', 'عسل مراعي جبلي', '🍯', 'عبوة'),
  tpl('gifts', 'honey', 'عسل بالشمع الطبيعي', '🍯', 'علبة'),

  tpl('gifts', 'dates', 'تمر مجدول فاخر 1 كيلو', '🌴', 'صندوق'),
  tpl('gifts', 'dates', 'تمر خلاص ملكي', '🌴', 'صندوق'),
  tpl('gifts', 'dates', 'تمر سكري مكنوز', '🌴', 'صندوق'),
  tpl('gifts', 'dates', 'تمر عجوة المدينة', '🌴', 'عبوة'),
  tpl('gifts', 'dates', 'تمر محشي باللوز والمكسرات', '🌴', 'صندوق'),

  tpl('gifts', 'incense', 'بخور عدني أصلي', '🪔', 'علبة'),
  tpl('gifts', 'incense', 'بخور دوسري فاخر', '🪔', 'علبة'),
  tpl('gifts', 'incense', 'بخور عرائس ملكي', '🪔', 'علبة'),
  tpl('gifts', 'incense', 'فحم بخور سريع الاشتعال', '🔥', 'باكت'),
  tpl('gifts', 'incense', 'مبخرة إلكترونية محمولة', '🪔', 'حبة'),

  tpl('gifts', 'flowers', 'باقة ورد جوري أحمر', '💐', 'باقة'),
  tpl('gifts', 'flowers', 'باقة ورد أبيض أنيقة', '💐', 'باقة'),
  tpl('gifts', 'flowers', 'باقة ورد مشكلة فاخرة', '💐', 'باقة'),
  tpl('gifts', 'flowers', 'ورد طبيعي في فازة زجاج', '🌹', 'فازة'),
  tpl('gifts', 'flowers', 'باقة ورد مع شوكولاتة', '💐', 'باقة'),

  // ================= 7. ملابس (clothing) — 35 صنف =================
  tpl('clothing', 'men', 'ثوب يمني فاخر', '👔', 'قطعة'),
  tpl('clothing', 'men', 'قميص قطن رجالي', '👕', 'قطعة'),
  tpl('clothing', 'men', 'تي شيرت كاجوال', '👕', 'قطعة'),
  tpl('clothing', 'men', 'بنطلون جينز رجالي', '👖', 'قطعة'),
  tpl('clothing', 'men', 'جاكيت رجالي أنيق', '🧥', 'قطعة'),

  tpl('clothing', 'women', 'عباية عملية أنيقة', '👗', 'قطعة'),
  tpl('clothing', 'women', 'عباية مناسبات مطرزة', '👗', 'قطعة'),
  tpl('clothing', 'women', 'فستان كاجوال نسائي', '👗', 'قطعة'),
  tpl('clothing', 'women', 'طقم نسائي قطن', '👚', 'طقم'),
  tpl('clothing', 'women', 'شال وحجاب حرير', '🧣', 'قطعة'),

  tpl('clothing', 'kids', 'طقم ولادي قطن ناعم', '🧒', 'طقم'),
  tpl('clothing', 'kids', 'فستان بناتي للمناسبات', '👧', 'قطعة'),
  tpl('clothing', 'kids', 'تي شيرت أطفال مطبوع', '👕', 'قطعة'),
  tpl('clothing', 'kids', 'بيجامة أطفال مريحة', '🧒', 'طقم'),
  tpl('clothing', 'kids', 'جاكيت أطفال دافئ', '🧥', 'قطعة'),

  tpl('clothing', 'shoes', 'حذاء رياضي مريح', '👟', 'زوج'),
  tpl('clothing', 'shoes', 'حذاء رسمي جلد', '👞', 'زوج'),
  tpl('clothing', 'shoes', 'صندل جلدي رجالي', '🩴', 'زوج'),
  tpl('clothing', 'shoes', 'حذاء كعب نسائي', '👠', 'زوج'),
  tpl('clothing', 'shoes', 'حذاء أطفال عملي', '👟', 'زوج'),

  tpl('clothing', 'bags', 'شنطة يد جلد فاخرة', '👜', 'حبة'),
  tpl('clothing', 'bags', 'شنطة ظهر عملية', '🎒', 'حبة'),
  tpl('clothing', 'bags', 'شنطة كتف نسائية', '👜', 'حبة'),
  tpl('clothing', 'bags', 'شنطة سفر بعجلات', '🧳', 'حبة'),
  tpl('clothing', 'bags', 'محفظة جلد رجالية', '👛', 'حبة'),

  tpl('clothing', 'perfumes', 'عطر عود فاخر 100 مل', '🧴', 'زجاجة'),
  tpl('clothing', 'perfumes', 'عطر مسك أبيض مركز', '🧴', 'زجاجة'),
  tpl('clothing', 'perfumes', 'عطر فرنسي يومي', '🧴', 'زجاجة'),
  tpl('clothing', 'perfumes', 'عطر نسائي برائحة الورد', '🌸', 'زجاجة'),
  tpl('clothing', 'perfumes', 'مجموعة عطور ميني هدية', '🎁', 'طقم'),

  tpl('clothing', 'accessories', 'ساعة يد كلاسيكية', '⌚', 'حبة'),
  tpl('clothing', 'accessories', 'نظارة شمسية عصرية', '🕶️', 'حبة'),
  tpl('clothing', 'accessories', 'حزام جلد طبيعي', '👔', 'حبة'),
  tpl('clothing', 'accessories', 'قبعة كاب رياضية', '🧢', 'حبة'),
  tpl('clothing', 'accessories', 'ربطة عنق رسمية', '👔', 'حبة'),

  // ================= 8. فضيات (silver) — 25 صنف =================
  tpl('silver', 'silver_men', 'خاتم فضة رجالي 925', '💍', 'حبة'),
  tpl('silver', 'silver_men', 'كبك فضة رجالي فاخر', '✨', 'زوج'),
  tpl('silver', 'silver_men', 'سوار فضة رجالي منقوش', '⌚', 'حبة'),
  tpl('silver', 'silver_men', 'مسبحة فضة وعقيق', '📿', 'حبة'),
  tpl('silver', 'silver_men', 'قلم رجالي مطلي بالفضة', '✒️', 'حبة'),

  tpl('silver', 'silver_women', 'طقم فضة نسائي كامل', '✨', 'طقم'),
  tpl('silver', 'silver_women', 'سوار فضة نسائي ناعم', '💍', 'حبة'),
  tpl('silver', 'silver_women', 'أقراط فضة بالفيروز', '💎', 'زوج'),
  tpl('silver', 'silver_women', 'خلخال فضة 925', '✨', 'حبة'),
  tpl('silver', 'silver_women', 'بروش فضة مزخرف', '✨', 'حبة'),

  tpl('silver', 'silver_rings', 'خاتم عقيق يماني كبدي', '💍', 'حبة'),
  tpl('silver', 'silver_rings', 'خاتم فضة زركون', '💎', 'حبة'),
  tpl('silver', 'silver_rings', 'دبلة فضة عيار 925', '💍', 'حبة'),
  tpl('silver', 'silver_rings', 'خاتم فيروز أصلي', '💍', 'حبة'),
  tpl('silver', 'silver_rings', 'خاتم فضة منقوش تراثي', '💍', 'حبة'),

  tpl('silver', 'silver_chains', 'سلسلة فضة خالصة 925', '📿', 'حبة'),
  tpl('silver', 'silver_chains', 'سلسلة فضة مع قلادة', '📿', 'حبة'),
  tpl('silver', 'silver_chains', 'عقد فضة نسائي فاخر', '💎', 'حبة'),
  tpl('silver', 'silver_chains', 'سلسلة فضة إيطالية', '📿', 'حبة'),
  tpl('silver', 'silver_chains', 'تعليقة فضة بالاسم', '✨', 'حبة'),

  tpl('silver', 'silver_acc', 'ميدالية فضة فاخرة', '🎁', 'حبة'),
  tpl('silver', 'silver_acc', 'صينية تقديم فضة صغيرة', '✨', 'حبة'),
  tpl('silver', 'silver_acc', 'علبة بخور فضة منقوشة', '🪔', 'حبة'),
  tpl('silver', 'silver_acc', 'طقم إكسسوار فضة هدية', '🎁', 'طقم'),
  tpl('silver', 'silver_acc', 'مشبك شعر فضة ناعم', '✨', 'حبة'),

  // ================= 9. أحذية (shoes) — 25 صنف =================
  tpl('shoes', 'shoes_men', 'حذاء رسمي', '👞', 'زوج'),
  tpl('shoes', 'shoes_men', 'حذاء كاجوال', '👟', 'زوج'),
  tpl('shoes', 'shoes_men', 'حذاء جلد', '👞', 'زوج'),
  tpl('shoes', 'shoes_men', 'جزمة', '🥾', 'زوج'),
  tpl('shoes', 'shoes_men', 'صندل رجالي', '🩴', 'زوج'),

  tpl('shoes', 'shoes_women', 'حذاء نسائي', '🥿', 'زوج'),
  tpl('shoes', 'shoes_women', 'حذاء كعب', '👠', 'زوج'),
  tpl('shoes', 'shoes_women', 'حذاء رياضي نسائي', '👟', 'زوج'),
  tpl('shoes', 'shoes_women', 'صندل نسائي', '👡', 'زوج'),
  tpl('shoes', 'shoes_women', 'شبشب نسائي', '🩴', 'زوج'),

  tpl('shoes', 'shoes_kids', 'حذاء أطفال', '👟', 'زوج'),
  tpl('shoes', 'shoes_kids', 'حذاء مدرسي', '👞', 'زوج'),
  tpl('shoes', 'shoes_kids', 'حذاء رياضي أطفال', '👟', 'زوج'),
  tpl('shoes', 'shoes_kids', 'صندل أطفال', '🩴', 'زوج'),
  tpl('shoes', 'shoes_kids', 'شبشب أطفال', '🩴', 'زوج'),

  tpl('shoes', 'shoes_sport', 'حذاء جري', '🏃', 'زوج'),
  tpl('shoes', 'shoes_sport', 'حذاء كرة', '⚽', 'زوج'),
  tpl('shoes', 'shoes_sport', 'حذاء مشي', '👟', 'زوج'),
  tpl('shoes', 'shoes_sport', 'حذاء تدريب', '👟', 'زوج'),
  tpl('shoes', 'shoes_sport', 'حذاء أبيض', '👟', 'زوج'),

  tpl('shoes', 'shoes_sandals', 'صندل جلد', '🩴', 'زوج'),
  tpl('shoes', 'shoes_sandals', 'صندل عادي', '🩴', 'زوج'),
  tpl('shoes', 'shoes_sandals', 'شبشب بيت', '🩴', 'زوج'),
  tpl('shoes', 'shoes_sandals', 'شبشب حمام', '🩴', 'زوج'),
  tpl('shoes', 'shoes_sandals', 'شبشب جلد', '🩴', 'زوج'),

  // ================= 10. عطور (perfumes) — 25 صنف =================
  tpl('perfumes', 'perf_men', 'عطر عود', '🧴', 'زجاجة'),
  tpl('perfumes', 'perf_men', 'عطر مسك', '🧴', 'زجاجة'),
  tpl('perfumes', 'perf_men', 'عطر فرنسي', '🧴', 'زجاجة'),
  tpl('perfumes', 'perf_men', 'عطر شرقي', '🧴', 'زجاجة'),
  tpl('perfumes', 'perf_men', 'عطر يومي', '🧴', 'زجاجة'),

  tpl('perfumes', 'perf_women', 'عطر ورد', '🌸', 'زجاجة'),
  tpl('perfumes', 'perf_women', 'عطر مسك نسائي', '🌸', 'زجاجة'),
  tpl('perfumes', 'perf_women', 'عطر فرنسي نسائي', '🌸', 'زجاجة'),
  tpl('perfumes', 'perf_women', 'عطر شرقي نسائي', '🌸', 'زجاجة'),
  tpl('perfumes', 'perf_women', 'عطر يومي نسائي', '🌸', 'زجاجة'),

  tpl('perfumes', 'perf_oud', 'عود كمبودي', '🪔', 'تولة'),
  tpl('perfumes', 'perf_oud', 'عود هندي', '🪔', 'تولة'),
  tpl('perfumes', 'perf_oud', 'بخور عدني', '🪔', 'علبة'),
  tpl('perfumes', 'perf_oud', 'بخور دوسري', '🪔', 'علبة'),
  tpl('perfumes', 'perf_oud', 'مبخرة', '🪔', 'حبة'),

  tpl('perfumes', 'perf_musk', 'مسك أبيض', '✨', 'تولة'),
  tpl('perfumes', 'perf_musk', 'مسك أسود', '✨', 'تولة'),
  tpl('perfumes', 'perf_musk', 'مسك طهارة', '✨', 'تولة'),
  tpl('perfumes', 'perf_musk', 'مسك عود', '✨', 'تولة'),
  tpl('perfumes', 'perf_musk', 'مسك ورد', '✨', 'تولة'),

  tpl('perfumes', 'perf_arabic', 'عطر عربي', '🏺', 'زجاجة'),
  tpl('perfumes', 'perf_arabic', 'عطر مخلط', '🏺', 'زجاجة'),
  tpl('perfumes', 'perf_arabic', 'عطر دهن عود', '🏺', 'تولة'),
  tpl('perfumes', 'perf_arabic', 'عطر عنبر', '🏺', 'زجاجة'),
  tpl('perfumes', 'perf_arabic', 'عطر صندل', '🏺', 'زجاجة'),

  // ================= 11. مكتبة (stationery) — 25 صنف =================
  tpl('stationery', 'school_supplies', 'شنطة مدرسية', '🎒', 'حبة'),
  tpl('stationery', 'school_supplies', 'مقلمة', '✏️', 'حبة'),
  tpl('stationery', 'school_supplies', 'ألوان', '🖍️', 'علبة'),
  tpl('stationery', 'school_supplies', 'مسطرة', '📏', 'حبة'),
  tpl('stationery', 'school_supplies', 'دفتر', '📓', 'حبة'),

  tpl('stationery', 'notebooks_books', 'دفتر 100 ورقة', '📓', 'حبة'),
  tpl('stationery', 'notebooks_books', 'دفتر 200 ورقة', '📓', 'حبة'),
  tpl('stationery', 'notebooks_books', 'كراسة', '📒', 'حبة'),
  tpl('stationery', 'notebooks_books', 'كتاب', '📚', 'نسخة'),
  tpl('stationery', 'notebooks_books', 'مجلة', '📖', 'نسخة'),

  tpl('stationery', 'pens', 'قلم حبر', '✒️', 'حبة'),
  tpl('stationery', 'pens', 'قلم رصاص', '✏️', 'حبة'),
  tpl('stationery', 'pens', 'قلم تلوين', '🖍️', 'حبة'),
  tpl('stationery', 'pens', 'قلم خطاط', '🖊️', 'حبة'),
  tpl('stationery', 'pens', 'قلم سبورة', '🖊️', 'حبة'),

  tpl('stationery', 'edu_games', 'لعبة حروف', '🔤', 'علبة'),
  tpl('stationery', 'edu_games', 'لعبة أرقام', '🔢', 'علبة'),
  tpl('stationery', 'edu_games', 'بازل', '🧩', 'علبة'),
  tpl('stationery', 'edu_games', 'مكعبات', '🧱', 'علبة'),
  tpl('stationery', 'edu_games', 'لعبة ذكاء', '🎲', 'علبة'),

  tpl('stationery', 'office_supplies', 'ورق طباعة', '📄', 'رزمة'),
  tpl('stationery', 'office_supplies', 'ملف', '📁', 'حبة'),
  tpl('stationery', 'office_supplies', 'دباسة', '📎', 'حبة'),
  tpl('stationery', 'office_supplies', 'لاصق', '🩹', 'حبة'),
  tpl('stationery', 'office_supplies', 'مقص', '✂️', 'حبة'),
];

export function getCategoriesForStoreType(storeType: string): CategoryPalette[] {
  return CATEGORY_PALETTES.filter((c) => c.storeType === storeType);
}

export function getTemplatesForStoreType(storeType: string): TemplateSeedItem[] {
  return YEMEN_PRODUCT_TEMPLATES.filter((t) => t.storeType === storeType);
}

export const YEMEN_TIMEZONE = 'Asia/Aden';

export function formatYER(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || Number(amount) <= 0) {
    return 'بدون سعر';
  }
  const num = Number(amount);
  return `${Math.round(num).toLocaleString('en-US')} ريال يمني`;
}

export function formatYemenDateTime(value: Date | string | null | undefined): string {
  if (!value) return '';
  const dt = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('ar-YE', {
    timeZone: YEMEN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatYemenDate(value: Date | string | null | undefined): string {
  if (!value) return '';
  const dt = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: YEMEN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

function toAsciiDigits(raw: string): string {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  let out = raw;
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(arabic[i], String(i)).replaceAll(persian[i], String(i));
  }
  return out;
}

/** Parses Arabic/24h time strings like "08:00 صباحاً", "11:30 مساءً", "08:00", "23:30" into minutes since midnight */
export function parseArabicTimeToMinutes(raw?: string | null, fallbackMinutes = 480): number {
  const s = toAsciiDigits(String(raw || '')).trim().toLowerCase();
  if (!s) return fallbackMinutes;
  const match = /(\d{1,2})(?::(\d{1,2}))?/.exec(s);
  if (!match) return fallbackMinutes;
  let hours = Number(match[1]);
  const mins = Math.min(59, Math.max(0, Number(match[2] || 0)));
  if (hours < 0 || hours > 23) return fallbackMinutes;
  const isPM = s.includes('مساء') || s.includes('م') || s.includes('pm');
  const isAM = s.includes('صباح') || s.includes('ص') || s.includes('am');
  if (isPM && hours < 12) hours += 12;
  if (isAM && hours === 12) hours = 0;
  return hours * 60 + mins;
}

/** Returns current minutes since midnight in Asia/Aden timezone */
export function getCurrentMinutesInAden(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: YEMEN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return h * 60 + m;
}

/** Computes automatic Open/Closed state in Asia/Aden timezone respecting manual toggle */
export function computeAdenOpenStatus(
  openingTime?: string | null,
  closingTime?: string | null,
  manualIsOpen = true,
  now: Date = new Date(),
): {
  isOpenNow: boolean;
  closedByHours: boolean;
  openingLabel: string;
  closingLabel: string;
  closedBannerText: string;
} {
  const openingLabel = String(openingTime || '').trim() || '8 صباحاً';
  const closingLabel = String(closingTime || '').trim() || '11:30 مساءً';

  if (!manualIsOpen) {
    return {
      isOpenNow: false,
      closedByHours: false,
      openingLabel,
      closingLabel,
      closedBannerText: `المتجر مغلق الآن، يفتح الساعة ${openingLabel}`,
    };
  }

  const openMin = parseArabicTimeToMinutes(openingLabel, 8 * 60);
  const closeMin = parseArabicTimeToMinutes(closingLabel, 23 * 60 + 30);
  const nowMin = getCurrentMinutesInAden(now);

  let withinHours = true;
  if (openMin === closeMin) {
    withinHours = true;
  } else if (openMin < closeMin) {
    withinHours = nowMin >= openMin && nowMin < closeMin;
  } else {
    // Overnight schedule (e.g., 18:00 to 02:00)
    withinHours = nowMin >= openMin || nowMin < closeMin;
  }

  return {
    isOpenNow: withinHours,
    closedByHours: !withinHours,
    openingLabel,
    closingLabel,
    closedBannerText: `المتجر مغلق الآن، يفتح الساعة ${openingLabel}`,
  };
}
