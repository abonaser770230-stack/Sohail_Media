export const SERVER_SMS_SENDER = '771303316';

export const SUPER_ADMIN_EMAILS = [
  'alsbry779@gmail.com',
  'abonaser770230@gmail.com',
] as const;

export const SUPER_ADMIN_PHONES = ['771303316', '967771303316'] as const;

function toAsciiDigits(raw: string): string {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  let out = raw;
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(arabic[i], String(i)).replaceAll(persian[i], String(i));
  }
  return out;
}

export const INVALID_YEMEN_PHONE_MSG =
  'رقمك مو صحيح، اكتب رقم يمني يبدأ بـ 7، مثل 771303316';

export function normalizeYemenPhone(rawPhone?: string | null): string | null {
  let phone = toAsciiDigits(String(rawPhone || '')).replace(/\D/g, '');
  if (phone.startsWith('00967')) phone = phone.slice(2);
  if (phone.startsWith('967')) phone = phone.slice(3);
  if (phone.startsWith('0')) phone = phone.slice(1);
  if (phone.length !== 9 || !phone.startsWith('7')) return null;
  return '967' + phone;
}

export function isSuperAdminIdentifier(raw?: string | null): boolean {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return false;
  if ((SUPER_ADMIN_EMAILS as readonly string[]).includes(clean)) return true;
  const norm = normalizeYemenPhone(clean);
  return Boolean(norm && (SUPER_ADMIN_PHONES as readonly string[]).includes(norm));
}

export interface PaymentMethodOption {
  id:
    | 'cash'
    | 'kuraimi_jawali'
    | 'one_cash'
    | 'jeb'
    | 'u'
    | 'mfloos'
    | 'floosak'
    | 'kuraimi_transfer';
  label: string;
  isWallet: boolean;
  walletFieldHint: string;
}

export const PAYMENT_METHODS: PaymentMethodOption[] = [
  { id: 'cash', label: 'كاش', isWallet: false, walletFieldHint: '' },
  { id: 'kuraimi_jawali', label: 'الكريمي جوالي', isWallet: true, walletFieldHint: 'رقم حساب الكريمي جوالي' },
  { id: 'one_cash', label: 'ون كاش', isWallet: true, walletFieldHint: 'رقم محفظة ون كاش' },
  { id: 'jeb', label: 'جيب', isWallet: true, walletFieldHint: 'رقم محفظة جيب' },
  { id: 'u', label: 'U', isWallet: true, walletFieldHint: 'رقم محفظة U' },
  { id: 'mfloos', label: 'أم فلوس', isWallet: true, walletFieldHint: 'رقم محفظة أم فلوس' },
  { id: 'floosak', label: 'فلوسك', isWallet: true, walletFieldHint: 'رقم محفظة فلوسك' },
  { id: 'kuraimi_transfer', label: 'حوالة الكريمي', isWallet: true, walletFieldHint: 'رقم حساب / حوالة الكريمي' },
];

export function buildWhatsAppUrl(rawPhone?: string | null, message?: string): string {
  const phone = normalizeYemenPhone(rawPhone);
  if (!phone) return '';
  return message
    ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/${phone}`;
}
