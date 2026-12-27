/**
 * Fast, deterministic Yemeni Arabic dialect intent & product matcher.
 * Runs completely in-memory with zero network latency so the bot never hangs,
 * even when 100+ customers send Yemeni colloquial messages simultaneously.
 *
 * Examples understood:
 * - "اشتي شاورما صاروخ"
 * - "اشتي اثنين مندي دجاج"
 * - "ابي 3 برجر"
 * - "بكم تراك برجر" / "كم سعر الشاورما"
 * - "بدي فحسة وسلتة"
 */

export interface YemeniProductCandidate {
  id: number;
  categoryId: number;
  name: string;
  price: number;
  emoji: string;
  thumbUrl?: string;
  imageUrl?: string;
  description?: string;
}

export interface YemeniMatchResult {
  intent: 'order' | 'price' | 'search' | 'none';
  quantity: number;
  matches: YemeniProductCandidate[];
  queryText: string;
}

const NUMBER_WORDS: Record<string, number> = {
  واحد: 1,
  واحدة: 1,
  حبة: 1,
  حبه: 1,
  اثنين: 2,
  إثنين: 2,
  اثنتين: 2,
  ثنين: 2,
  ثلاث: 3,
  ثلاثة: 3,
  ثلاثه: 3,
  اربع: 4,
  أربع: 4,
  اربعة: 4,
  أربعة: 4,
  اربعـه: 4,
  خمس: 5,
  خمسة: 5,
  خمسه: 5,
  ست: 6,
  ستة: 6,
  سته: 6,
  سبع: 7,
  سبعة: 7,
  سبعه: 7,
  ثمان: 8,
  ثمانية: 8,
  تسع: 9,
  تسعة: 9,
  عشر: 10,
  عشرة: 10,
};

const STOP_PHRASES = [
  'أشتي',
  'اشتي',
  'اشتري',
  'أشتري',
  'ابي',
  'أبي',
  'ابغى',
  'أبغى',
  'بدي',
  'اريد',
  'أريد',
  'أطلب',
  'اطلب',
  'طلب',
  'هات',
  'جيب',
  'جبلي',
  'جيبلي',
  'اعطني',
  'أعطني',
  'ممكن',
  'لو سمحت',
  'بالله',
  'بكم',
  'كم سعر',
  'كم حق',
  'سعر',
  'عندكم',
  'موجود',
  'في معاكم',
  'معاكم',
  'شوف',
  'وريني',
  'ابحث عن',
  'دور لي',
  'ابحث',
  'ال',
];

function normalizeForMatch(raw: string): string {
  const eastern = '٠١٢٣٤٥٦٧٨٩';
  let s = String(raw || '').toLowerCase();
  for (let i = 0; i < eastern.length; i++) {
    s = s.replaceAll(eastern[i], String(i));
  }
  return s
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripDefiniteArticle(word: string): string {
  if (word.length > 3 && word.startsWith('ال')) return word.slice(2);
  if (word.length > 4 && word.startsWith('وال')) return word.slice(3);
  if (word.length > 2 && word.startsWith('و')) return word.slice(1);
  return word;
}

export function matchYemeniDialectIntent(
  rawMessage: string,
  storeProducts: YemeniProductCandidate[],
): YemeniMatchResult {
  const norm = normalizeForMatch(rawMessage);
  if (!norm || norm.length < 2 || storeProducts.length === 0) {
    return { intent: 'none', quantity: 1, matches: [], queryText: '' };
  }

  const isPriceIntent = /(?:^|\s)(بكم|كم سعر|كم حق|سعر|بكم سعر)(?:\s|$)/.test(norm);
  const isOrderIntent = /(?:^|\s)(اشتي|اشتري|ابي|ابغي|بدي|اريد|اطلب|هات|جيب|جبلي|جيبلي|اعطني|عندكم|ممكن)(?:\s|$)/.test(
    norm,
  );
  const isSearchIntent = /(?:^|\s)(ابحث|وريني|شوف|دور)(?:\s|$)/.test(norm);

  // Extract quantity (numeric digit or Yemeni/Arabic word)
  let quantity = 1;
  const numMatch = norm.match(/\b([1-9]\d?)\b/);
  if (numMatch) {
    const parsed = Number(numMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 50) quantity = parsed;
  } else {
    for (const token of norm.split(' ')) {
      const stripped = stripDefiniteArticle(token);
      if (NUMBER_WORDS[token]) {
        quantity = NUMBER_WORDS[token];
        break;
      }
      if (NUMBER_WORDS[stripped]) {
        quantity = NUMBER_WORDS[stripped];
        break;
      }
    }
  }

  // Clean query tokens
  let cleaned = norm;
  for (const phrase of STOP_PHRASES) {
    const pNorm = normalizeForMatch(phrase);
    if (!pNorm) continue;
    cleaned = cleaned.replace(new RegExp(`(?:^|\\s)${pNorm}(?:\\s|$)`, 'g'), ' ');
  }
  cleaned = cleaned.replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim();

  const queryTokens = cleaned
    .split(' ')
    .map((t) => stripDefiniteArticle(t))
    .filter((t) => t.length >= 2 && !NUMBER_WORDS[t]);

  if (queryTokens.length === 0) {
    return { intent: 'none', quantity, matches: [], queryText: '' };
  }

  const scored = storeProducts
    .map((prod) => {
      const prodNorm = normalizeForMatch(prod.name);
      const prodTokens = prodNorm.split(' ').map(stripDefiniteArticle);
      let score = 0;

      if (prodNorm === cleaned) score += 100;
      else if (cleaned.length >= 3 && prodNorm.includes(cleaned)) score += 60;
      else if (prodNorm.length >= 3 && norm.includes(prodNorm)) score += 55;

      let tokenHits = 0;
      for (const qt of queryTokens) {
        if (prodTokens.includes(qt)) {
          tokenHits += 1;
          score += 25;
        } else if (prodTokens.some((pt) => pt.includes(qt) || (qt.length >= 3 && qt.includes(pt)))) {
          tokenHits += 1;
          score += 12;
        }
      }

      if (tokenHits === queryTokens.length && queryTokens.length > 0) {
        score += 20;
      }

      return { prod, score };
    })
    .filter((item) => item.score >= 12)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  if (scored.length === 0) {
    return {
      intent: isOrderIntent || isSearchIntent || isPriceIntent ? 'search' : 'none',
      quantity,
      matches: [],
      queryText: cleaned,
    };
  }

  return {
    intent: isPriceIntent ? 'price' : isOrderIntent ? 'order' : 'search',
    quantity,
    matches: scored.map((s) => s.prod),
    queryText: cleaned,
  };
}
