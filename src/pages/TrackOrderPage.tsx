import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  MessageCircle,
  RefreshCw,
  Star,
  XCircle,
} from 'lucide-react';
import { ORDER_STATUS_META, formatYER } from '../shared/catalogData.ts';
import { buildWhatsAppUrl } from '../shared/whatsappConfig.ts';
import { playStatusSound } from '../utils/sound.ts';

interface TrackOrderPageProps {
  orderNumber: string;
  onNavigate: (path: string) => void;
}

interface OrderResponse {
  order: {
    id: number;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    subtotal: number;
    deliveryFee: number;
    discount: number;
    total: number;
    status: string;
    paymentMethod: string;
    walletType: string;
    paymentReference: string;
    paymentStatus: string;
    createdAt: string;
  };
  store: {
    storeCode: string;
    slug: string;
    name: string;
    phone: string;
    whatsapp: string;
    deliveryTimeText: string;
  } | null;
  history: Array<{ id: number; status: string; note: string; createdAt: string }>;
  items: Array<{
    id: number;
    productId: number | null;
    productName: string;
    priceAtPurchase: string;
    quantity: number;
  }>;
  ratedProductIds?: number[];
}

const TIMELINE_STEPS = ['received', 'preparing', 'on_the_way', 'delivered'] as const;
const normalizePhoneDigits = (value: string) => value
  .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) >= 1776 ? digit.charCodeAt(0) - 1776 : digit.charCodeAt(0) - 1632))
  .replace(/[^0-9]/g, '');

export const TrackOrderPage: React.FC<TrackOrderPageProps> = ({ orderNumber, onNavigate }) => {
  const [data, setData] = useState<OrderResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [prevStatus, setPrevStatus] = useState<string | null>(null);
  const [cancelSent, setCancelSent] = useState(false);

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewSent, setReviewSent] = useState(false);
  const [itemStars, setItemStars] = useState<Record<number, number>>({});
  const [ratedIds, setRatedIds] = useState<number[]>([]);
  const [ratingBusyId, setRatingBusyId] = useState<number | null>(null);
  const [ratingMsg, setRatingMsg] = useState('');

  const loadOrder = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`/api/track/${encodeURIComponent(orderNumber)}/verify`, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: customerPhone }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || `الطلب #${orderNumber} غير موجود`);
        setPhoneVerified(false);
        setLoading(false);
        return;
      }
      const json: OrderResponse = await res.json();
      if (prevStatus && prevStatus !== json.order.status) {
        playStatusSound(json.order.status);
      }
      setPrevStatus(json.order.status);
      setData(json);
      if (Array.isArray(json.ratedProductIds)) {
        setRatedIds(json.ratedProductIds);
      }
      setError('');
    } catch {
      setError('تعذر جلب حالة الطلب حالياً');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!phoneVerified || !customerPhone) return;
    void loadOrder(false);
    const timer = setInterval(() => void loadOrder(true), 15000);
    const onStorageSync = (ev: StorageEvent) => {
      if (ev.key === 'suhail_storefront_sync') {
        void loadOrder(true);
      }
    };
    window.addEventListener('storage', onStorageSync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('storage', onStorageSync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderNumber, phoneVerified, customerPhone]);

  const handleCancelRequest = async () => {
    if (!data) return;
    try {
      const res = await fetch(`/api/track/${encodeURIComponent(data.order.orderNumber)}/cancel-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: 'طلب إلغاء من صفحة تتبع الطلب', customerPhone }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) { setError(result.error || 'تعذر إرسال طلب الإلغاء'); return; }
      setCancelSent(true);
    } catch {
      setError('تعذر الاتصال بالخادم لإرسال طلب الإلغاء');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    try {
      const res = await fetch(`/api/track/${encodeURIComponent(data.order.orderNumber)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, comment, customerPhone }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) { setError(result.error || 'تعذر حفظ التقييم'); return; }
      setReviewSent(true);
    } catch {
      setError('تعذر الاتصال بالخادم لحفظ التقييم');
    }
  };

  const handleRateProduct = async (productId: number) => {
    if (!data?.store) return;
    const stars = itemStars[productId] || 5;
    setRatingBusyId(productId);
    setRatingMsg('');
    try {
      const res = await fetch(
        `/api/store/${encodeURIComponent(data.store.storeCode)}/ratings`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderNumber: data.order.orderNumber,
            productId,
            rating: stars,
            customerPhone,
          }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setRatingMsg(json.error || 'تعذر حفظ تقييم الصنف');
        return;
      }
      setRatedIds((prev) => Array.from(new Set([...prev, productId])));
      setRatingMsg('تم حفظ تقييمك للصنف بنجاح');
      try {
        localStorage.setItem('suhail_storefront_sync', String(Date.now()));
      } catch {
        // ignore
      }
    } finally {
      setRatingBusyId(null);
    }
  };

  if (!phoneVerified && !data) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center p-6">
        <form onSubmit={(e) => {
          e.preventDefault();
          if (normalizePhoneDigits(customerPhone).length < 7) { setError('أدخل رقم الهاتف الذي استخدمته عند تقديم الطلب'); return; }
          setError(''); setLoading(true); setPhoneVerified(true);
        }} className="max-w-md w-full bg-[#F0F2F5] rounded-3xl p-8 text-center border border-[#DCE3E8] space-y-4">
          <h2 className="font-display font-bold text-xl text-[#075E54]">التحقق من ملكية الطلب</h2>
          <p className="text-sm text-[#54656F]">لخصوصيتك، أدخل رقم الهاتف نفسه الذي سجلته عند الطلب لعرض تفاصيله.</p>
          <input type="tel" inputMode="tel" autoComplete="tel" value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)} placeholder="رقم الهاتف المستخدم في الطلب"
            className="w-full px-4 py-3 rounded-xl border border-[#D1DCE2] bg-white text-[#075E54] text-left" required />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={loading} className="w-full py-3 rounded-xl bg-[#075E54] text-white font-bold disabled:opacity-50">
            {loading ? 'جارٍ التحقق...' : 'عرض حالة الطلب'}
          </button>
          <button type="button" onClick={() => onNavigate('/')} className="text-sm font-bold text-[#075E54]">العودة للرئيسية</button>
        </form>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin mx-auto" />
          <p className="text-sm font-bold text-[#075E54]">جاري تحميل حالة الطلب #{orderNumber}...</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#F0F2F5] rounded-3xl p-8 text-center border border-[#DCE3E8] space-y-4">
          <XCircle className="w-12 h-12 text-[#991B1B] mx-auto" />
          <h2 className="font-display font-bold text-xl text-[#075E54]">
            {error || 'الطلب غير موجود'}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="w-full py-3 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] font-bold"
          >
            العودة للرئيسية
          </button>
        </div>
      </div>
    );
  }

  const { order, store, items } = data;
  const currentMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.received;
  const effectiveIdx =
    order.status === 'accepted'
      ? 1
      : TIMELINE_STEPS.indexOf(order.status as (typeof TIMELINE_STEPS)[number]);
  const sellerWaUrl = store?.whatsapp
    ? buildWhatsAppUrl(store.whatsapp, `استفسار عن الطلب #${order.orderNumber} في ${store.name}`)
    : '';

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] pb-20">
      <header className="sticky top-0 z-30 bg-[#075E54] text-[#FFFFFF] border-b border-[#054A42]">
        <div className="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onNavigate(store ? `/store/${store.slug || store.storeCode}` : '/')}
            className="flex items-center gap-1.5 text-sm font-bold"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للمتجر</span>
          </button>
          <span className="font-mono-nums font-bold text-sm">#{order.orderNumber}</span>
          <button
            type="button"
            onClick={() => void loadOrder(false)}
            className="p-2 rounded-xl bg-[#FFFFFF]/15 hover:bg-[#FFFFFF]/25"
            title="تحديث"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-5">
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{error}</p>}
        <div className="bg-[#F0F2F5] rounded-3xl border border-[#DCE3E8] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-[#54656F]">حالة الطلب الحالية</p>
              <h1 className="font-display font-extrabold text-2xl mt-1 text-[#075E54]">
                {currentMeta.emoji} {currentMeta.label}
              </h1>
              <p className="text-sm text-[#54656F] mt-1">{currentMeta.customerMsg}</p>
            </div>
            {store && (
              <div className="text-left">
                <p className="text-xs font-bold text-[#075E54]">{store.name}</p>
              </div>
            )}
          </div>

          {order.status !== 'rejected' && (
            <div className="grid grid-cols-4 gap-2 pt-2">
              {TIMELINE_STEPS.map((st, idx) => {
                const meta = ORDER_STATUS_META[st];
                const done = effectiveIdx >= idx;
                return (
                  <div
                    key={st}
                    className={`p-3 rounded-2xl border text-center ${
                      done
                        ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
                        : 'bg-[#FFFFFF] border-[#DCE3E8] text-[#54656F]'
                    }`}
                  >
                    <div className="text-xl mb-1">{meta.emoji}</div>
                    <p className="text-[11px] font-bold">{meta.label}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-[#F0F2F5] rounded-3xl border border-[#DCE3E8] p-6 space-y-4">
          <h2 className="font-display font-bold text-base text-[#075E54]">تفاصيل الفاتورة والتوصيل</h2>
          <div className="text-xs text-[#54656F] space-y-1">
            <p>الزبون: <strong className="text-[#075E54]">{order.customerName}</strong> ({order.customerPhone})</p>
            <p>الموقع: <strong className="text-[#075E54]">{order.customerAddress}</strong></p>
            <p>
              طريقة الدفع:{' '}
              <strong className="text-[#075E54]">
                {order.paymentMethod === 'wallet'
                  ? `${order.walletType || 'محفظة'}${order.paymentReference ? ` - ${order.paymentReference}` : ''}`
                  : 'كاش عند الاستلام'}
              </strong>
            </p>
          </div>

          <div className="divide-y divide-[#DCE3E8] bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] px-4">
            {items.map((it) => {
              const pid = it.productId;
              const isRated = pid !== null && ratedIds.includes(pid);
              const selectedStars = pid !== null ? itemStars[pid] || 5 : 5;
              return (
                <div key={it.id} className="py-3 space-y-2">
                  <div className="flex items-center justify-between text-sm text-[#075E54]">
                    <span className="font-bold">{it.productName} × {it.quantity}</span>
                    <span className="font-mono-nums font-bold">
                      {formatYER(Number(it.priceAtPurchase) * it.quantity)}
                    </span>
                  </div>

                  {order.status === 'delivered' && pid !== null && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {isRated ? (
                        <span className="text-xs font-bold text-[#075E54] flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#25D366]" />
                          تم تقييم هذا الصنف (مرة واحدة فقط)
                        </span>
                      ) : (
                        <>
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() => setItemStars((prev) => ({ ...prev, [pid]: n }))}
                                className={`p-1 rounded-lg ${
                                  selectedStars >= n ? 'text-[#25D366]' : 'text-[#DCE3E8]'
                                }`}
                                aria-label={`تقييم ${n} نجوم`}
                              >
                                <Star className="w-4 h-4 fill-current" />
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={ratingBusyId === pid}
                            onClick={() => void handleRateProduct(pid)}
                            className="px-3 py-1 rounded-lg bg-[#25D366] text-[#054640] text-xs font-extrabold disabled:opacity-60"
                          >
                            {ratingBusyId === pid ? 'جاري الحفظ...' : 'إرسال تقييم الصنف'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {ratingMsg && (
            <p className="text-xs font-bold text-[#075E54] bg-[#E7F8EE] border border-[#25D366]/60 rounded-xl px-3 py-2">
              {ratingMsg}
            </p>
          )}

          <div className="flex items-center justify-between font-display font-extrabold text-base text-[#075E54]">
            <span>الإجمالي</span>
            <span className="font-mono-nums">{formatYER(order.total)}</span>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            {sellerWaUrl && (
              <a
                href={sellerWaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-3 px-4 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-extrabold text-sm flex items-center justify-center gap-2 transition"
              >
                <MessageCircle className="w-4 h-4" />
                <span>تواصل عبر واتساب مع {store?.name}</span>
              </a>
            )}
            {order.status !== 'delivered' && order.status !== 'rejected' && !cancelSent && (
              <button
                type="button"
                onClick={handleCancelRequest}
                className="px-4 py-3 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] font-bold text-xs flex items-center gap-1"
              >
                <Clock className="w-4 h-4" />
                <span>طلب إلغاء</span>
              </button>
            )}
            {cancelSent && (
              <span className="text-xs font-bold text-[#075E54] self-center">
                تم إرسال طلب الإلغاء للتاجر
              </span>
            )}
          </div>
        </div>

        {order.status === 'delivered' && !reviewSent && (
          <form onSubmit={handleSubmitReview} className="bg-[#F0F2F5] rounded-3xl border border-[#DCE3E8] p-6 space-y-3">
            <h3 className="font-display font-bold text-base text-[#075E54]">قيّم تجربتك مع المتجر</h3>
            <div className="flex gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  className={`p-2 rounded-xl border ${
                    rating >= n ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]' : 'bg-[#FFFFFF] border-[#DCE3E8] text-[#DCE3E8]'
                  }`}
                >
                  <Star className="w-5 h-5 fill-current" />
                </button>
              ))}
            </div>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="اكتب تعليقك (اختياري)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm text-[#075E54]"
            />
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-bold">
              إرسال التقييم
            </button>
          </form>
        )}
        {reviewSent && (
          <div className="p-4 rounded-2xl bg-[#E7F8EE] border border-[#25D366]/60 text-sm font-bold text-[#075E54] flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-[#25D366]" />
            <span>شكراً لتقييمك!</span>
          </div>
        )}
      </main>
    </div>
  );
};
