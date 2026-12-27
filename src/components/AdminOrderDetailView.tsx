import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  MapPin,
  PackageCheck,
  Phone,
  ShoppingBag,
  Store,
  Truck,
  XCircle,
} from 'lucide-react';
import { formatYER, formatYemenDateTime } from '../shared/catalogData.ts';
import type { AdminDetailOrder } from './AdminStoreDetailView.tsx';

interface AdminOrderDetailViewProps {
  order: AdminDetailOrder;
  backLabel: string;
  onBack: () => void;
  onUpdateStatus: (
    storeId: number,
    orderId: number,
    status: 'accepted' | 'rejected' | 'preparing' | 'on_the_way' | 'delivered',
  ) => Promise<void>;
  busy: boolean;
}

function statusLabel(status: string): string {
  const map: Record<string, string> = {
    received: 'جديد',
    accepted: 'مقبول',
    preparing: 'قيد التجهيز',
    on_the_way: 'في الطريق',
    delivered: 'تم التوصيل',
    rejected: 'مرفوض',
  };
  return map[status] || status;
}

export const AdminOrderDetailView: React.FC<AdminOrderDetailViewProps> = ({
  order,
  backLabel,
  onBack,
  onUpdateStatus,
  busy,
}) => {
  const items = Array.isArray(order.items) ? order.items : [];
  const storeId = Number(order.storeId || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>{backLabel}</span>
        </button>

        <span
          className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold border ${
            order.status === 'rejected'
              ? 'bg-[#FEF2F2] border-[#DC2626]/40 text-[#991B1B]'
              : 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
          }`}
        >
          {statusLabel(order.status)}
        </span>
      </div>

      {/* Main Order Card */}
      <section className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#DCE3E8]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-[#075E54]" />
              <h2 className="font-display font-extrabold text-2xl font-mono-nums text-[#075E54]">
                #{order.orderNumber}
              </h2>
            </div>
            <p className="text-xs font-bold text-[#54656F] font-mono-nums">
              {formatYemenDateTime(order.createdAt)}
            </p>
          </div>

          <div className="text-left">
            <p className="text-xs font-bold text-[#54656F]">الإجمالي</p>
            <p className="font-display font-extrabold text-2xl font-mono-nums text-[#075E54]">
              {formatYER(order.total)}
            </p>
          </div>
        </div>

        {/* Store & Customer Details */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 text-[#075E54] font-extrabold text-sm pb-1.5 border-b border-[#E6ECEF]">
              <Store className="w-4 h-4 text-[#25D366]" />
              <span>بيانات المتجر</span>
            </div>
            <p className="font-bold text-[#075E54]">
              المتجر: <span className="font-extrabold">{order.storeName || 'متجر'}</span>
            </p>
            {order.storeCode && (
              <p className="font-mono-nums font-bold text-[#54656F]">
                الرمز: <span className="text-[#075E54]">{order.storeCode}</span>
              </p>
            )}
            <p className="font-bold text-[#54656F]">
              الدفع:{' '}
              <span className="text-[#075E54]">
                {order.paymentMethod === 'wallet'
                  ? `محفظة إلكترونية ${order.walletType || ''}${order.paymentReference ? ` (${order.paymentReference})` : ''}`
                  : 'الدفع عند الاستلام'}
              </span>
            </p>
            {order.paymentReceiptUrl && (
              <a
                href={order.paymentReceiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-[#075E54] font-extrabold underline"
              >
                عرض صورة إشعار الدفع
              </a>
            )}
          </div>

          <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 text-[#075E54] font-extrabold text-sm pb-1.5 border-b border-[#E6ECEF]">
              <Phone className="w-4 h-4 text-[#25D366]" />
              <span>بيانات الزبون</span>
            </div>
            <p className="font-bold text-[#075E54]">
              الاسم: <span className="font-extrabold">{order.customerName}</span>
            </p>
            <p className="font-bold text-[#54656F]">
              رقم الجوال:{' '}
              <span dir="ltr" className="font-mono-nums text-[#075E54]">
                {order.customerPhone || '—'}
              </span>
            </p>
            <p className="font-bold text-[#54656F] flex items-start gap-1">
              <MapPin className="w-3.5 h-3.5 text-[#075E54] shrink-0 mt-0.5" />
              <span className="text-[#075E54]">{order.customerAddress || 'غير محدد'}</span>
            </p>
          </div>
        </div>

        {/* Items List */}
        <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-[#075E54]">الأصناف المطلوبة</h3>
          {items.length === 0 ? (
            <p className="text-xs text-[#54656F]">لا توجد تفاصيل أصناف مسجلة لهذا الطلب</p>
          ) : (
            <div className="divide-y divide-[#E6ECEF] text-xs">
              {items.map((item, idx) => (
                <div key={`${item.name}-${idx}`} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-[#075E54]">{item.name}</p>
                    <p className="text-[11px] font-mono-nums text-[#54656F]">
                      {item.quantity} × {formatYER(item.price)}
                    </p>
                  </div>
                  <p className="font-mono-nums font-extrabold text-[#075E54]">
                    {formatYER(Number(item.quantity) * Number(item.price))}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="pt-3 border-t border-[#DCE3E8] space-y-1 text-xs">
            <div className="flex justify-between text-[#54656F]">
              <span>المجموع الفرعي</span>
              <span className="font-mono-nums font-bold text-[#075E54]">
                {formatYER(order.subtotal ?? order.total)}
              </span>
            </div>
            {Number(order.deliveryFee || 0) > 0 && (
              <div className="flex justify-between text-[#54656F]">
                <span>رسوم التوصيل</span>
                <span className="font-mono-nums font-bold text-[#075E54]">
                  {formatYER(order.deliveryFee || 0)}
                </span>
              </div>
            )}
            {Number(order.discount || 0) > 0 && (
              <div className="flex justify-between text-[#54656F]">
                <span>الخصم</span>
                <span className="font-mono-nums font-bold text-[#075E54]">
                  -{formatYER(order.discount || 0)}
                </span>
              </div>
            )}
            <div className="flex justify-between pt-1.5 border-t border-[#E6ECEF] text-sm font-extrabold text-[#075E54]">
              <span>الإجمالي النهائي</span>
              <span className="font-mono-nums">{formatYER(order.total)}</span>
            </div>
          </div>
        </div>

        {/* Status Actions */}
        {storeId > 0 && (
          <div className="pt-2 border-t border-[#DCE3E8] space-y-2.5">
            <p className="text-xs font-extrabold text-[#075E54]">تحديث حالة الطلب:</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onUpdateStatus(storeId, order.id, 'accepted')}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                  order.status === 'accepted'
                    ? 'bg-[#075E54] text-[#FFFFFF]'
                    : 'bg-[#25D366] hover:bg-[#1FB859] text-[#054640]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>قبول</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void onUpdateStatus(storeId, order.id, 'preparing')}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                  order.status === 'preparing'
                    ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                    : 'bg-[#FFFFFF] hover:bg-[#E7F8EE] text-[#075E54] border-[#DCE3E8]'
                }`}
              >
                <PackageCheck className="w-4 h-4" />
                <span>قيد التجهيز</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void onUpdateStatus(storeId, order.id, 'on_the_way')}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                  order.status === 'on_the_way'
                    ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                    : 'bg-[#FFFFFF] hover:bg-[#E7F8EE] text-[#075E54] border-[#DCE3E8]'
                }`}
              >
                <Truck className="w-4 h-4" />
                <span>في الطريق</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void onUpdateStatus(storeId, order.id, 'delivered')}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border flex items-center gap-1.5 transition-colors disabled:opacity-60 ${
                  order.status === 'delivered'
                    ? 'bg-[#25D366] text-[#054640] border-[#25D366]'
                    : 'bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] border-[#075E54]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>تم التوصيل</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void onUpdateStatus(storeId, order.id, 'rejected')}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60"
              >
                <XCircle className="w-4 h-4" />
                <span>رفض</span>
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
