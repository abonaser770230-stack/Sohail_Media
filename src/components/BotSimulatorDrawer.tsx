import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ExternalLink,
  MapPin,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import { compressImageToWebp } from '../utils/imageCompress.ts';

interface BotActionButton {
  id: string;
  title: string;
}

interface BotProductCard {
  id: number;
  name: string;
  emoji: string;
  price: number;
  priceFormatted: string;
  unitName?: string;
  imageUrl: string;
  hasVariants?: boolean;
}

interface BotCartLine {
  lineKey?: string;
  productId: number;
  variantId?: number | null;
  variantLabel?: string;
  name: string;
  emoji: string;
  price: number;
  quantity: number;
  unitName?: string;
  lineTotal: number;
  lineTotalFormatted: string;
}

interface BotReply {
  text: string;
  storeImageUrl?: string;
  buttons: BotActionButton[];
  navButtons?: BotActionButton[];
  products?: BotProductCard[];
  cartItems?: BotCartLine[];
  whatsappDirectUrl?: string;
  allowReceiptUpload?: boolean;
  allowLocationShare?: boolean;
  cartCount: number;
  cartTotal: number;
  step: string;
  orderNumber?: string;
}

interface ChatEntry {
  id: string;
  sender: 'customer' | 'bot';
  text: string;
  storeImageUrl?: string;
  buttons?: BotActionButton[];
  navButtons?: BotActionButton[];
  products?: BotProductCard[];
  cartItems?: BotCartLine[];
  whatsappDirectUrl?: string;
  allowReceiptUpload?: boolean;
  allowLocationShare?: boolean;
  orderNumber?: string;
}

interface BotSimulatorDrawerProps {
  open: boolean;
  storeIdentifier: string;
  storeName: string;
  onClose: () => void;
  onTrackOrder: (orderNumber: string) => void;
}

export const BotSimulatorDrawer: React.FC<BotSimulatorDrawerProps> = ({
  open,
  storeIdentifier,
  storeName,
  onClose,
  onTrackOrder,
}) => {
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [locating, setLocating] = useState(false);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [sessionId, setSessionId] = useState(() => `web-${crypto.randomUUID()}`);
  const endRef = useRef<HTMLDivElement | null>(null);
  const receiptFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMessages([]);
    setCartCount(0);
    setSessionId(`web-${crypto.randomUUID()}`);
  }, [storeIdentifier]);

  const sendToBot = async (text: string, actionId?: string, silentUserBubble = false) => {
    if (!silentUserBubble && text) {
      setMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-u`, sender: 'customer', text },
      ]);
    }
    setSending(true);
    try {
      const res = await fetch(`/api/store/${encodeURIComponent(storeIdentifier)}/bot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          channel: 'whatsapp',
          messageText: text,
          actionId,
        }),
      });
      const json = (await res.json()) as { reply?: BotReply; error?: string };
      if (!res.ok || !json.reply) {
        setMessages((prev) => [
          ...prev,
          { id: `${Date.now()}-err`, sender: 'bot', text: json.error || 'تعذر الاتصال بالبوت' },
        ]);
        return;
      }
      const r = json.reply;
      setCartCount(r.cartCount);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-b`,
          sender: 'bot',
          text: r.text,
          storeImageUrl: r.storeImageUrl,
          buttons: r.buttons,
          navButtons: r.navButtons,
          products: r.products,
          cartItems: r.cartItems,
          whatsappDirectUrl: r.whatsappDirectUrl,
          allowReceiptUpload: r.allowReceiptUpload,
          allowLocationShare: r.allowLocationShare,
          orderNumber: r.orderNumber,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-err`, sender: 'bot', text: 'تعذر الاتصال بالخادم حالياً' },
      ]);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setMessages([]);
      return;
    }
    if (messages.length === 0 && !sending) {
      void sendToBot('مرحباً', 'go_home', true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, storeIdentifier, messages.length, sending]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  if (!open) return null;

  const latestNav =
    [...messages].reverse().find((m) => m.navButtons && m.navButtons.length > 0)?.navButtons || [
      { id: 'go_home', title: '🏠 الرئيسية' },
      { id: 'go_back', title: '🔙 رجوع' },
      { id: 'open_cart', title: `🛒 السلة${cartCount > 0 ? ` (${cartCount})` : ''}` },
    ];

  const handleReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingReceipt(true);
    try {
      const compressed = await compressImageToWebp(file);
      const res = await fetch(`/api/store/${encodeURIComponent(storeIdentifier)}/upload-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: compressed.dataUrl }),
      });
      const json = await res.json();
      if (!res.ok || !json.receiptUrl) throw new Error('فشل رفع الإشعار');
      await sendToBot('📸 تم رفع صورة إشعار الدفع', `receipt_uploaded_${json.receiptUrl}`);
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-err`, sender: 'bot', text: 'تعذر رفع صورة الإشعار، حاول مرة أخرى' },
      ]);
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSendLocation = () => {
    if (!navigator.geolocation) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-err`,
          sender: 'bot',
          text: 'المتصفح لا يدعم تحديد الموقع التلقائي، اكتب عنوانك أو رابط الخريطة يدوياً.',
        },
      ]);
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const mapUrl = `https://maps.google.com/?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
        setLocating(false);
        void sendToBot(mapUrl);
      },
      () => {
        setLocating(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-err`,
            sender: 'bot',
            text: 'تعذر التقاط موقعك الحالي. يرجى السماح بالوصول للموقع أو كتابة عنوانك يدوياً.',
          },
        ]);
      },
      { timeout: 8000 },
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#075E54]/45 flex justify-end">
      <div className="w-full max-w-md bg-[#F0F2F5] h-full flex flex-col shadow-2xl">
        {/* WhatsApp Header */}
        <div className="bg-[#075E54] text-[#FFFFFF] px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-full bg-[#25D366] text-[#054640] flex items-center justify-center">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display font-bold text-sm">{storeName}</h3>
              <p className="text-[11px] text-[#FFFFFF]/80">بوت الطلب التفاعلي • قائمة الكريمي</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.sender === 'customer' ? 'items-start' : 'items-end'}`}
            >
              {m.storeImageUrl && (
                <div className="w-[90%] mb-1.5 rounded-2xl overflow-hidden border border-[#DCE3E8] bg-[#FFFFFF]">
                  <img
                    src={m.storeImageUrl}
                    alt={storeName}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-32 object-cover"
                  />
                </div>
              )}
              <div
                className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm whitespace-pre-wrap leading-relaxed ${
                  m.sender === 'customer'
                    ? 'bg-[#25D366] text-[#054640] font-bold'
                    : 'bg-[#FFFFFF] text-[#075E54] border border-[#DCE3E8]'
                }`}
              >
                {m.text}
              </div>

              {m.cartItems && m.cartItems.length > 0 && (
                <div className="w-[92%] mt-2 space-y-2">
                  {m.cartItems.map((line) => {
                    const lineKey = line.lineKey || String(line.productId);
                    return (
                      <div
                        key={`bot-cart-${lineKey}`}
                        className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-2.5 flex items-center justify-between gap-2 shadow-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-xs text-[#075E54] truncate">
                            {line.emoji} {line.name} × {line.quantity} {line.unitName || 'حبة'}
                          </p>
                          {line.variantLabel && (
                            <p className="text-[10px] font-bold text-[#54656F] mt-0.5 leading-snug">
                              {line.variantLabel}
                            </p>
                          )}
                          <p className="text-[11px] font-mono-nums font-extrabold text-[#075E54]">
                            {line.lineTotalFormatted}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => void sendToBot('-', `qty_dec_${lineKey}`, true)}
                            className="w-7 h-7 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] font-extrabold text-sm flex items-center justify-center"
                            aria-label="نقص الكمية"
                          >
                            -
                          </button>
                          <span className="w-6 text-center text-xs font-mono-nums font-extrabold text-[#075E54]">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => void sendToBot('+', `qty_inc_${lineKey}`, true)}
                            className="w-7 h-7 rounded-lg bg-[#25D366] text-[#054640] font-extrabold text-sm flex items-center justify-center"
                            aria-label="زيادة الكمية"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => void sendToBot('حذف', `cart_remove_${lineKey}`, true)}
                            className="px-2 h-7 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] font-bold text-[11px]"
                          >
                            حذف
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {m.products && m.products.length > 0 && (
                <div className="w-[92%] mt-2 space-y-2">
                  {m.products.map((prod) => (
                    <div
                      key={prod.id}
                      className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-2.5 flex items-center gap-3 shadow-sm"
                    >
                      {prod.imageUrl ? (
                        <img
                          src={prod.imageUrl}
                          alt={prod.name}
                          loading="lazy"
                          className="w-14 h-14 rounded-xl object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-[#F0F2F5] flex items-center justify-center text-2xl shrink-0">
                          {prod.emoji}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-xs truncate text-[#075E54]">{prod.name}</p>
                        <p className="text-xs font-mono-nums font-extrabold text-[#075E54] mt-0.5">
                          {prod.priceFormatted}
                          {!prod.priceFormatted.includes('/') && prod.unitName ? ` / ${prod.unitName}` : ''}
                        </p>

                      </div>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() =>
                          sendToBot(
                            prod.hasVariants ? `اختر خصائص ${prod.name}` : `أضف ${prod.name}`,
                            `add_cart_${prod.id}`,
                          )
                        }
                        className="px-3 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] disabled:bg-[#F0F2F5] disabled:text-[#991B1B] disabled:border disabled:border-[#DC2626]/30 disabled:cursor-not-allowed text-[#054640] text-xs font-extrabold shrink-0"
                      >
                        {prod.hasVariants ? 'اختر الخصائص' : 'أضف للسلة'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {m.allowLocationShare && (
                <div className="w-[90%] mt-2">
                  <button
                    type="button"
                    disabled={locating || sending}
                    onClick={handleSendLocation}
                    className="w-full py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#075E54] hover:text-[#FFFFFF] disabled:opacity-50 text-[#054640] text-xs font-extrabold flex items-center justify-center gap-2 transition shadow-sm"
                  >
                    <MapPin className="w-4 h-4" />
                    <span>{locating ? 'جاري تحديد موقعك...' : '📍 إرسال موقعي الحالي (GPS)'}</span>
                  </button>
                </div>
              )}

              {m.allowReceiptUpload && (
                <div className="w-[90%] mt-2">
                  <input
                    ref={receiptFileRef}
                    type="file"
                    accept="image/*"
                    onChange={handleReceiptChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingReceipt}
                    onClick={() => receiptFileRef.current?.click()}
                    className="w-full py-2.5 px-3 rounded-xl bg-[#075E54] text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{uploadingReceipt ? 'جاري الرفع...' : 'رفع صورة إشعار الدفع 📸'}</span>
                  </button>
                </div>
              )}

              {m.whatsappDirectUrl && (
                <a
                  href={m.whatsappDirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 px-4 py-2.5 rounded-xl bg-[#25D366] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>فتح واتساب التاجر وإرسال الطلب والموقع</span>
                </a>
              )}

              {m.orderNumber && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTrackOrder(m.orderNumber!);
                  }}
                  className="mt-1.5 px-4 py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-bold"
                >
                  تتبع الطلب #{m.orderNumber}
                </button>
              )}

              {m.buttons && m.buttons.length > 0 && (
                <div className="w-[92%] mt-2 grid grid-cols-2 gap-1.5">
                  {m.buttons.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => sendToBot(b.title, b.id)}
                      className="px-3 py-2.5 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold text-center shadow-sm"
                    >
                      {b.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          {sending && (
            <div className="flex justify-end">
              <div className="bg-[#FFFFFF] rounded-2xl px-4 py-2 text-xs text-[#54656F] border border-[#DCE3E8]">
                يكتب الآن...
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Kuraimi Persistent 3-Button Bar */}
        <div className="bg-[#FFFFFF] border-t border-[#DCE3E8] px-2.5 py-2 grid grid-cols-3 gap-1.5">
          {latestNav.map((nb) => (
            <button
              key={nb.id}
              type="button"
              onClick={() => sendToBot(nb.title, nb.id)}
              className="py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold transition"
            >
              {nb.title}
            </button>
          ))}
        </div>

        {/* Message Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!inputText.trim() || sending) return;
            const msg = inputText.trim();
            setInputText('');
            void sendToBot(msg);
          }}
          className="bg-[#FFFFFF] p-2.5 flex items-center gap-2 border-t border-[#DCE3E8]"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="اكتب رقم القسم أو الصنف..."
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-sm text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
          />
          <button
            type="submit"
            disabled={sending}
            className="w-10 h-10 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] flex items-center justify-center shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
