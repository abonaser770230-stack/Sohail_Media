import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  MessageCircle,
  Minus,
  PackageCheck,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { ProductVisual } from '../components/ProductVisual.tsx';
import { STORE_TYPES, computeAdenOpenStatus, formatYER } from '../shared/catalogData.ts';
import { PAYMENT_METHODS, buildWhatsAppUrl } from '../shared/whatsappConfig.ts';
import { compressImageToWebp } from '../utils/imageCompress.ts';

interface StorefrontStore {
  id: number;
  storeCode: string;
  slug: string;
  storeType: string;
  name: string;
  description: string;
  logoUrl?: string;
  coverUrl?: string;
  phone: string;
  whatsapp: string;
  address: string;
  locationUrl: string;
  deliveryFee: number;
  minOrder: number;
  deliveryTimeText: string;
  isOpen: boolean;
  isOpenNow?: boolean;
  closedByHours?: boolean;
  closedBannerText?: string;
  openingTime: string;
  closingTime: string;
  ratingAvg?: number;
  ratingCount?: number;
  walletEnabled: boolean;
  walletNumbersJson: Record<string, string>;
  botEnabled?: boolean;
  appEnabled?: boolean;
}

interface StorefrontCategory {
  id: number;
  name: string;
  emoji: string;
  colorHex: string;
  bgHex: string;
  imageUrl: string;
}

interface StorefrontProduct {
  id: number;
  categoryId: number;
  name: string;
  emoji: string;
  description: string;
  price: number;
  oldPrice: number | null;
  unitName?: string;
  imageUrl: string;
  thumbUrl: string;
  ratingAvg?: number;
  ratingCount?: number;
  salesCount?: number;
  hasVariants?: boolean;
  variantsCount?: number;
}

interface ProductVariantOption {
  id: number;
  label: string;
  attributes: Record<string, string>;
  price: number;
  isActive?: boolean;
}

interface ProductAttributeGroup {
  name: string;
  values: string[];
}

interface StorefrontSocialLink {
  id: number;
  platform: string;
  url: string;
}

interface ActiveStoreSummary {
  id: number;
  storeCode: string;
  name: string;
}

interface StorefrontResponse {
  store: StorefrontStore;
  categories: StorefrontCategory[];
  products: StorefrontProduct[];
  socialLinks: StorefrontSocialLink[];
  activeStores?: ActiveStoreSummary[];
}

interface CartItem {
  lineKey: string;
  product: StorefrontProduct;
  variantId?: number | null;
  variantLabel?: string;
  unitPrice: number;
  quantity: number;
}

interface StorefrontPageProps {
  identifier?: string;
  onNavigate: (path: string) => void;
}

type ViewStep = 'home' | 'category' | 'cart';

function safeExternalUrl(raw?: string): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    return '';
  }
  return '';
}

export const StorefrontPage: React.FC<StorefrontPageProps> = ({ identifier, onNavigate }) => {
  const [data, setData] = useState<StorefrontResponse | null>(null);
  const [activeStoresList, setActiveStoresList] = useState<ActiveStoreSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [lockedNotice, setLockedNotice] = useState<{ name: string; code: string } | null>(null);
  const [notFoundError, setNotFoundError] = useState('');

  // Kuraimi-style navigation stack for THIS single store
  const [viewStep, setViewStep] = useState<ViewStep>('home');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(null);
  const [historyStack, setHistoryStack] = useState<ViewStep[]>([]);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [trackCode, setTrackCode] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'best_selling' | 'top_rated' | 'price_asc' | 'price_desc'>('best_selling');
  const [visibleLimit, setVisibleLimit] = useState(20);

  // Post-delivery rating modal state (once only per delivered order item)
  const [ratingTarget, setRatingTarget] = useState<StorefrontProduct | null>(null);
  const [ratingOrderNo, setRatingOrderNo] = useState('');
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingFeedback, setRatingFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Lazy product variant picker modal state
  const [pickerProduct, setPickerProduct] = useState<StorefrontProduct | null>(null);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const [pickerAttrs, setPickerAttrs] = useState<ProductAttributeGroup[]>([]);
  const [pickerVariants, setPickerVariants] = useState<ProductVariantOption[]>([]);
  const [pickerSelections, setPickerSelections] = useState<Record<string, string>>({});

  // Checkout state
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [locating, setLocating] = useState(false);
  const [selectedPayId, setSelectedPayId] = useState<string>('cash');
  const [payReference, setPayReference] = useState('');
  const [payReceiptUrl, setPayReceiptUrl] = useState('');
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderNumber: string;
    total: number;
    waMessage: string;
  } | null>(null);
  const [orderToast, setOrderToast] = useState('');
  const orderToastTimerRef = useRef<number | null>(null);
  const submittingRef = useRef(false);
  const clientRequestIdRef = useRef<string>('');

  // Weak-network text-first mode: render text categories/items immediately, defer images on 2g/saveData
  const [isSlowNetwork] = useState<boolean>(() => {
    try {
      const nav = navigator as Navigator & {
        connection?: { effectiveType?: string; saveData?: boolean };
      };
      const eff = nav.connection?.effectiveType || '';
      return Boolean(nav.connection?.saveData) || eff === 'slow-2g' || eff === '2g' || eff === '3g';
    } catch {
      return false;
    }
  });
  const [imagesEnabled, setImagesEnabled] = useState<boolean>(() => !isSlowNetwork);

  const receiptInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (orderToastTimerRef.current !== null) {
        window.clearTimeout(orderToastTimerRef.current);
      }
    };
  }, []);

  const showOrderToast = (msg: string) => {
    if (orderToastTimerRef.current !== null) {
      window.clearTimeout(orderToastTimerRef.current);
      orderToastTimerRef.current = null;
    }
    setOrderToast(msg);
    orderToastTimerRef.current = window.setTimeout(() => {
      setOrderToast('');
      orderToastTimerRef.current = null;
    }, 3000);
  };

  const cacheKey = `suhail_store_cache_${(identifier || 'public').toLowerCase()}`;

  const loadStore = async (silent = false, attempt = 0) => {
    let hasCached = false;
    if (!silent && attempt === 0) {
      try {
        const cachedRaw = localStorage.getItem(cacheKey);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as StorefrontResponse;
          if (cached?.store && Array.isArray(cached.categories)) {
            setData(cached);
            setLoading(false);
            hasCached = true;
          } else {
            setLoading(true);
          }
        } else {
          setLoading(true);
        }
      } catch {
        setLoading(true);
      }
      setLockedNotice(null);
      setNotFoundError('');
    }
    try {
      const endpoint = identifier
        ? `/api/store/${encodeURIComponent(identifier)}`
        : '/api/public-store';
      const res = await fetch(endpoint, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (res.status === 423 || json.locked) {
        setLockedNotice({
          name: json.storeName || '',
          code: json.storeCode || identifier || '',
        });
        setData(null);
        return;
      }
      if (!res.ok) {
        if (res.status >= 500 && attempt < 1) {
          await new Promise((r) => setTimeout(r, 500));
          return loadStore(silent, attempt + 1);
        }
        if (!silent && !hasCached && !data) {
          setNotFoundError(json.error || 'المتجر غير متوفر حالياً');
          setData(null);
        }
        return;
      }
      const parsed = json as StorefrontResponse;
      setNotFoundError('');
      setData(parsed);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(parsed));
      } catch {
        // ignore storage quota errors
      }
      if (Array.isArray(parsed.activeStores)) {
        const deduped = Array.from(
          new Map(parsed.activeStores.map((s) => [s.id, s])).values(),
        );
        setActiveStoresList(deduped);
      } else if (!identifier) {
        setActiveStoresList([
          {
            id: parsed.store.id,
            storeCode: parsed.store.storeCode,
            name: parsed.store.name,
          },
        ]);
      } else {
        fetch('/api/public-store', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((pub: StorefrontResponse | null) => {
            if (pub && Array.isArray(pub.activeStores)) {
              setActiveStoresList(
                Array.from(new Map(pub.activeStores.map((s) => [s.id, s])).values()),
              );
            }
          })
          .catch(() => {});
      }
      if (!silent) {
        setViewStep('home');
        setSelectedCategoryId(null);
        setHistoryStack([]);
      }
    } catch {
      if (attempt < 1) {
        await new Promise((r) => setTimeout(r, 500));
        return loadStore(silent, attempt + 1);
      }
      if (!silent && !hasCached && !data) setNotFoundError('تعذر تحميل بيانات المتجر');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadStore(false);
    const syncTimer = setInterval(() => void loadStore(true), 5000);
    const handleFocusRefresh = () => {
      if (document.visibilityState === 'visible') {
        void loadStore(true);
      }
    };
    const handleStorageSync = (ev: StorageEvent) => {
      if (ev.key === 'suhail_storefront_sync') {
        void loadStore(true);
      }
    };
    window.addEventListener('focus', handleFocusRefresh);
    window.addEventListener('storage', handleStorageSync);
    document.addEventListener('visibilitychange', handleFocusRefresh);
    return () => {
      clearInterval(syncTimer);
      window.removeEventListener('focus', handleFocusRefresh);
      window.removeEventListener('storage', handleStorageSync);
      document.removeEventListener('visibilitychange', handleFocusRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identifier]);

  const navigateStep = (next: ViewStep, catId: number | null = selectedCategoryId) => {
    setHistoryStack((prev) => [...prev.slice(-6), viewStep]);
    setViewStep(next);
    setSelectedCategoryId(catId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goHome = () => {
    setHistoryStack([]);
    setViewStep('home');
    setSelectedCategoryId(null);
    setConfirmedOrder(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goBack = () => {
    setConfirmedOrder(null);
    if (historyStack.length === 0) {
      setViewStep('home');
      setSelectedCategoryId(null);
      return;
    }
    const prev = historyStack[historyStack.length - 1];
    setHistoryStack((h) => h.slice(0, -1));
    setViewStep(prev);
    if (prev === 'home') setSelectedCategoryId(null);
  };

  const addVariantToCart = (product: StorefrontProduct, variant?: ProductVariantOption | null) => {
    const unitPrice = variant ? Number(variant.price) : Number(product.price);
    const variantId = variant ? variant.id : null;
    const variantLabel = variant ? variant.label : '';
    const lineKey = `${product.id}_${variantId || 0}`;
    clientRequestIdRef.current = '';
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.lineKey === lineKey);
      if (idx >= 0) return prev.map((c, i) => (i === idx ? { ...c, quantity: Math.min(999, c.quantity + 1) } : c));
      return [...prev, { lineKey, product, variantId, variantLabel, unitPrice, quantity: 1 }];
    });
  };

  const openVariantPicker = async (product: StorefrontProduct) => {
    if (!data) return;
    setPickerProduct(product);
    setPickerLoading(true);
    setPickerError('');
    setPickerAttrs([]);
    setPickerVariants([]);
    setPickerSelections({});
    try {
      const res = await fetch(
        `/api/store/${encodeURIComponent(data.store.storeCode)}/product/${product.id}/variants`,
      );
      const json = (await res.json().catch(() => ({}))) as {
        attributes?: ProductAttributeGroup[];
        variants?: ProductVariantOption[];
        error?: string;
      };
      if (!res.ok) {
        setPickerError(json.error || 'تعذر تحميل خيارات الصنف');
        return;
      }
      const attrs = Array.isArray(json.attributes) ? json.attributes : [];
      const vars = Array.isArray(json.variants) ? json.variants : [];
      if (vars.length === 0) {
        setPickerProduct(null);
        addVariantToCart(product, null);
        return;
      }
      setPickerAttrs(attrs);
      setPickerVariants(vars);
      // Inventory was removed: pre-select the first active variant option.
      const firstActiveVariant = vars.find((variant) => variant.isActive !== false);
      if (firstActiveVariant?.attributes) {
        setPickerSelections({ ...firstActiveVariant.attributes });
      }
    } catch {
      setPickerError('تعذر الاتصال لتحميل الخصائص');
    } finally {
      setPickerLoading(false);
    }
  };

  const addToCart = (product: StorefrontProduct) => {
    if (product.hasVariants) {
      void openVariantPicker(product);
      return;
    }
    addVariantToCart(product, null);
  };

  const matchedPickerVariant = useMemo(() => {
    if (!pickerProduct || pickerAttrs.length === 0) return null;
    const allChosen = pickerAttrs.every((a) => Boolean(pickerSelections[a.name]));
    if (!allChosen) return null;
    return (
      pickerVariants.find((v) =>
        pickerAttrs.every((a) => v.attributes?.[a.name] === pickerSelections[a.name]),
      ) || null
    );
  }, [pickerProduct, pickerAttrs, pickerVariants, pickerSelections]);

  const updateCartQty = (lineKey: string, delta: number) => {
    clientRequestIdRef.current = '';
    setCart((prev) => prev.map((c) => c.lineKey === lineKey ? { ...c, quantity: Math.max(0, Math.min(999, c.quantity + delta)) } : c).filter((c) => c.quantity > 0));
  };

  const cartCount = useMemo(() => cart.reduce((s, c) => s + c.quantity, 0), [cart]);
  const subtotal = useMemo(
    () => cart.reduce((s, c) => s + c.unitPrice * c.quantity, 0),
    [cart],
  );
  const deliveryFee = data?.store.deliveryFee || 0;
  const grandTotal = subtotal + deliveryFee;

  const visibleProducts = useMemo(() => {
    if (!data) return [];
    return data.products.filter((p) => p.price > 0);
  }, [data]);

  const visibleCategories = useMemo(() => {
    if (!data) return [];
    const catIds = new Set(visibleProducts.map((p) => p.categoryId));
    return data.categories.filter((c) => catIds.has(c.id));
  }, [data, visibleProducts]);

  const selectedCategory = useMemo(
    () => visibleCategories.find((c) => c.id === selectedCategoryId) || null,
    [visibleCategories, selectedCategoryId],
  );

  const sortProducts = (list: StorefrontProduct[]) => {
    const arr = [...list];
    if (sortBy === 'price_asc') return arr.sort((a, b) => a.price - b.price);
    if (sortBy === 'price_desc') return arr.sort((a, b) => b.price - a.price);
    if (sortBy === 'top_rated') {
      return arr.sort(
        (a, b) =>
          (b.ratingAvg || 0) - (a.ratingAvg || 0) ||
          (b.ratingCount || 0) - (a.ratingCount || 0),
      );
    }
    return arr.sort(
      (a, b) => (b.salesCount || 0) - (a.salesCount || 0) || a.id - b.id,
    );
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const categoryProducts = useMemo(() => {
    const base = selectedCategoryId
      ? visibleProducts.filter((p) => p.categoryId === selectedCategoryId)
      : visibleProducts;
    const filtered = normalizedSearch
      ? base.filter((p) => p.name.toLowerCase().includes(normalizedSearch))
      : base;
    return sortProducts(filtered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleProducts, selectedCategoryId, normalizedSearch, sortBy]);

  const displayedSearchProducts = useMemo(() => {
    if (!normalizedSearch) return [];
    const filtered = visibleProducts.filter((p) =>
      p.name.toLowerCase().includes(normalizedSearch),
    );
    return sortProducts(filtered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleProducts, normalizedSearch, sortBy]);

  const handleSubmitItemRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !ratingTarget) return;
    if (!ratingOrderNo.trim()) {
      setRatingFeedback({ type: 'err', msg: 'اكتب رقم الطلب المسلّم (مثال: WS-1001)' });
      return;
    }
    setRatingBusy(true);
    setRatingFeedback(null);
    try {
      const res = await fetch(
        `/api/store/${encodeURIComponent(data.store.storeCode)}/ratings`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderNumber: ratingOrderNo.trim().toUpperCase(),
            productId: ratingTarget.id,
            rating: ratingStars,
            comment: ratingComment.trim(),
          }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setRatingFeedback({ type: 'err', msg: json.error || 'تعذر حفظ التقييم' });
        return;
      }
      setRatingFeedback({ type: 'ok', msg: 'شكراً لتقييمك! تم الحفظ بنجاح' });
      setRatingOrderNo('');
      setRatingComment('');
      void loadStore(true);
    } catch {
      setRatingFeedback({ type: 'err', msg: 'تعذر الاتصال بالخادم' });
    } finally {
      setRatingBusy(false);
    }
  };

  const handleGetGpsLocation = () => {
    if (!navigator.geolocation) {
      setCheckoutError('المتصفح لا يدعم تحديد الموقع التلقائي، اكتب عنوانك يدوياً.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const mapLink = `https://maps.google.com/?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
        setCustAddress((prev) =>
          prev.includes('maps.google.com')
            ? prev
            : `${prev ? `${prev} — ` : ''}موقعي: ${mapLink}`,
        );
        setLocating(false);
      },
      () => {
        setCheckoutError('تعذر تحديد الموقع، يرجى السماح بالوصول للموقع أو كتابته يدوياً.');
        setLocating(false);
      },
      { timeout: 8000 },
    );
  };

  const handleUploadReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !data) return;
    setUploadingReceipt(true);
    setCheckoutError('');
    try {
      const compressed = await compressImageToWebp(file);
      const res = await fetch(
        `/api/store/${encodeURIComponent(data.store.storeCode)}/upload-receipt`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl: compressed.dataUrl }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'فشل رفع صورة الإشعار');
      setPayReceiptUrl(json.receiptUrl);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'فشل رفع صورة الإشعار');
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || cart.length === 0 || submittingRef.current) return;
    if (data.store.appEnabled === false) {
      setCheckoutError('تم إيقاف الطلب من صفحة البرنامج مؤقتاً من قبل التاجر.');
      return;
    }
    submittingRef.current = true;
    setCheckoutError('');
    setSubmitting(true);

    if (!clientRequestIdRef.current) {
      clientRequestIdRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }

    const payOption = PAYMENT_METHODS.find((m) => m.id === selectedPayId) || PAYMENT_METHODS[0];
    try {
      const res = await fetch(`/api/store/${encodeURIComponent(data.store.storeCode)}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: custName,
          customerPhone: custPhone,
          customerAddress: custAddress,
          items: cart.map((c) => ({
            productId: c.product.id,
            variantId: c.variantId || null,
            quantity: c.quantity,
          })),
          paymentMethod: payOption.isWallet ? 'wallet' : 'cash',
          walletType: payOption.isWallet ? payOption.label : '',
          paymentReference: payReference,
          paymentReceiptUrl: payReceiptUrl,
          clientRequestId: clientRequestIdRef.current,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'تعذر إرسال الطلب');

      const orderNumber = json.order?.orderNumber || '';
      const itemsText = cart
        .map(
          (c) =>
            `- ${c.product.name}${c.variantLabel ? `، ${c.variantLabel}` : ''} × ${c.quantity} ${c.product.unitName || 'حبة'} = ${formatYER(c.unitPrice * c.quantity)}`,
        )
        .join('\n');
      const waMessage = [
        `طلب جديد #${orderNumber} — ${data.store.name}`,
        `الاسم: ${custName}`,
        `الجوال: ${custPhone}`,
        `الموقع: ${custAddress}`,
        `الطلبات:\n${itemsText}`,
        `الدفع: ${payOption.label}${payReference ? ` (${payReference})` : ''}`,
        `الإجمالي: ${formatYER(grandTotal)}`,
      ].join('\n');

      setConfirmedOrder({ orderNumber, total: grandTotal, waMessage });
      clientRequestIdRef.current = '';
      setCart([]);
      showOrderToast('تم ارسال الطلب');
      try {
        localStorage.setItem('suhail_storefront_sync', String(Date.now()));
      } catch {
        // ignore storage errors
      }

      const waTarget = (data.store.whatsapp || data.store.phone || '').trim();
      if (waTarget) {
        const waUrl = buildWhatsAppUrl(waTarget, waMessage);
        const anchor = document.createElement('a');
        anchor.href = waUrl;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      }
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'تعذر إتمام الطلب');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center p-6">
        <div className="w-10 h-10 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (lockedNotice) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#075E54] text-[#25D366] flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="font-display font-extrabold text-xl text-[#075E54]">
            هذا المتجر مقفل مؤقتاً
          </h1>
          {lockedNotice.name && (
            <p className="text-sm text-[#54656F]">{lockedNotice.name}</p>
          )}
          {identifier && (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="w-full py-3 rounded-xl bg-[#075E54] text-[#FFFFFF] font-bold text-sm"
            >
              العودة للمتجر الرئيسي
            </button>
          )}
        </div>
      </div>
    );
  }

  if (notFoundError || !data) {
    console.warn('Storefront unavailable for identifier:', identifier || '(public)', '| Detail:', notFoundError || 'Store data missing');
    return (
      <div className="min-h-screen bg-[#FFFFFF] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center space-y-4">
          <h1 className="font-display font-extrabold text-xl text-[#075E54]">
            المتجر غير موجود أو قيد التجهيز
          </h1>
          <p className="text-xs text-[#54656F] font-bold">
            المعرف المطلوب: <span dir="ltr" className="font-mono-nums">{identifier || 'public'}</span>
          </p>
          <div className="pt-2 space-y-2">
            <button
              type="button"
              onClick={() => void loadStore(false, 0)}
              className="w-full py-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-extrabold text-sm"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="w-full py-3 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] font-extrabold text-sm"
            >
              الرجوع لقائمة المتاجر
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/merchant-login')}
              className="w-full py-3 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] font-extrabold text-sm"
            >
              تسجيل دخول التاجر
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { store } = data;
  const openState = computeAdenOpenStatus(store.openingTime, store.closingTime, store.isOpen);
  const storeIsOpenNow =
    typeof store.isOpenNow === 'boolean' ? store.isOpenNow && store.isOpen : openState.isOpenNow;
  const appChannelEnabled = store.appEnabled !== false;
  const botChannelEnabled = store.botEnabled !== false;
  const closedBannerText = store.closedBannerText || openState.closedBannerText;
  const typeMeta = STORE_TYPES.find((t) => t.key === store.storeType);
  const selectedPayMeta = PAYMENT_METHODS.find((m) => m.id === selectedPayId) || PAYMENT_METHODS[0];
  const merchantWalletNumber =
    store.walletNumbersJson?.[selectedPayMeta.id]?.trim() || store.phone || 'غير مضاف بعد';
  const storeWaTarget = (store.whatsapp || store.phone || '').trim();
  const cartDirectWaText =
    cart.length > 0
      ? [
          `مرحباً ${store.name}، أرغب بطلب الأصناف التالية:`,
          ...cart.map(
            (c) =>
              `- ${c.product.name}${c.variantLabel ? `، ${c.variantLabel}` : ''} × ${c.quantity} ${c.product.unitName || 'حبة'} = ${formatYER(c.unitPrice * c.quantity)}`,
          ),
          `الإجمالي: ${formatYER(grandTotal)}`,
        ].join('\n')
      : `مرحباً ${store.name}، أرغب بالطلب عبر واتساب`;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] pb-24">
      {orderToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl bg-[#075E54] border border-[#25D366] text-[#FFFFFF] text-sm font-bold shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <CheckCircle2 className="w-4 h-4 text-[#25D366] shrink-0" />
          <span>{orderToast}</span>
        </div>
      )}

      {/* Header: Dark Green & WhatsApp Green & White ONLY */}
      <header className="bg-[#075E54] text-[#FFFFFF] border-b border-[#054A42]">
        <div className="max-w-4xl mx-auto px-4 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              {store.logoUrl && (
                <img
                  src={store.logoUrl}
                  alt={store.name}
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackApplied) {
                      img.dataset.fallbackApplied = '1';
                      img.src = '/templates/default-product.svg';
                    }
                  }}
                  className="w-12 h-12 rounded-2xl object-cover border-2 border-[#25D366] shrink-0 bg-[#FFFFFF]"
                />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[#FFFFFF]/90 font-bold">
                    {typeMeta?.emoji} {typeMeta?.label}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                      storeIsOpenNow
                        ? 'bg-[#25D366] text-[#054640]'
                        : 'bg-[#F0F2F5] text-[#54656F]'
                    }`}
                  >
                    {storeIsOpenNow ? 'مفتوح الآن' : 'مغلق الآن'}
                  </span>
                  {Number(store.ratingCount || 0) > 0 && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FFFFFF]/15 text-[#FFFFFF] text-[11px] font-mono-nums font-bold inline-flex items-center gap-1">
                      <Star className="w-3 h-3 fill-[#25D366] text-[#25D366]" />
                      {Number(store.ratingAvg || 0).toFixed(1)} ({store.ratingCount})
                    </span>
                  )}
                </div>
                <h1 className="font-display font-extrabold text-xl sm:text-2xl mt-1">
                  {store.name}
                </h1>
              </div>
            </div>

            {storeWaTarget && (
              <div className="flex items-center gap-2">
                {storeIsOpenNow ? (
                  <a
                    href={buildWhatsAppUrl(storeWaTarget, `مرحباً ${store.name}، أرغب بالطلب من متجركم`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>اطلب عبر واتساب</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="px-3.5 py-2.5 rounded-xl bg-[#F0F2F5]/30 text-[#FFFFFF]/80 text-xs font-extrabold flex items-center gap-1.5 cursor-not-allowed"
                  >
                    <Clock className="w-4 h-4" />
                    <span>مغلق الآن</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/90">
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {store.openingTime} - {store.closingTime}
            </span>
            {store.address && (
              <span className="flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {store.address}
              </span>
            )}
            {safeExternalUrl(store.locationUrl) && (
              <a
                href={safeExternalUrl(store.locationUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-bold text-white"
              >
                موقع المحل على الخريطة
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-5 space-y-5">
        {/* Auto Asia/Aden Closed Banner */}
        {!storeIsOpenNow && (
          <div
            role="alert"
            className="p-4 rounded-2xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-sm font-extrabold flex items-center justify-center gap-2 text-center"
          >
            <Clock className="w-5 h-5 shrink-0" />
            <span>{closedBannerText}</span>
          </div>
        )}

        {/* Merchant paused app storefront channel notice */}
        {!appChannelEnabled && (
          <div
            role="status"
            className="p-4 rounded-2xl bg-[#F0F2F5] border border-[#25D366] text-[#075E54] text-sm font-extrabold flex flex-wrap items-center justify-between gap-3"
          >
            <span>تم إيقاف الطلب من صفحة البرنامج مؤقتاً من قبل التاجر.</span>
            {botChannelEnabled && storeWaTarget && (
              <a
                href={buildWhatsAppUrl(storeWaTarget, `مرحباً ${store.name}، أرغب بالطلب عبر بوت واتساب`)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-xl bg-[#25D366] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4" />
                <span>الطلب عبر بوت واتساب</span>
              </a>
            )}
          </div>
        )}

        {/* Weak-network text-first mode control */}
        {(isSlowNetwork || !imagesEnabled) && (
          <div className="px-4 py-2.5 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] flex items-center justify-between gap-3 text-xs font-bold text-[#075E54]">
            <span>
              {imagesEnabled
                ? 'تم تحميل الصور بوضع توفير البيانات'
                : 'وضع النت الضعيف: عرض النصوص والأسعار أولاً لسرعة الفتح'}
            </span>
            <button
              type="button"
              onClick={() => setImagesEnabled((v) => !v)}
              className="px-3 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#25D366] text-[#075E54] text-[11px] font-extrabold shrink-0"
            >
              {imagesEnabled ? 'إخفاء الصور' : 'عرض الصور'}
            </button>
          </div>
        )}

        {activeStoresList.length > 1 && (
          <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-extrabold text-[#075E54] ml-1">المتاجر المفعلة:</span>
            {activeStoresList.map((stItem) => {
              const isCurrent = stItem.id === store.id;
              return (
                <button
                  key={`switch-store-${stItem.id}`}
                  type="button"
                  onClick={() => {
                    if (!isCurrent) {
                      setCart([]);
                      setSearchQuery('');
                      onNavigate(`/store/${stItem.storeCode}`);
                    }
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors whitespace-nowrap ${
                    isCurrent
                      ? 'bg-[#25D366] text-[#054640] border border-[#075E54]/20'
                      : 'bg-[#FFFFFF] text-[#075E54] border border-[#DCE3E8] hover:bg-[#E7F8EE]'
                  }`}
                >
                  {stItem.name} · {stItem.storeCode}
                </button>
              );
            })}
          </div>
        )}

        {/* Track Order, Search by Item Name & 3-Button Bar */}
        <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={goHome}
              className={`py-3 px-2 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center transition-colors ${
                viewStep === 'home'
                  ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                  : 'bg-[#FFFFFF] text-[#075E54] border-[#DCE3E8]'
              }`}
            >
              الرئيسية
            </button>

            <button
              type="button"
              onClick={goBack}
              className="py-3 px-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs sm:text-sm font-extrabold flex items-center justify-center transition-colors"
            >
              رجوع
            </button>

            <button
              type="button"
              onClick={() => navigateStep('cart')}
              className={`py-3 px-2 rounded-xl border text-xs sm:text-sm font-extrabold flex items-center justify-center transition-colors ${
                viewStep === 'cart'
                  ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                  : 'bg-[#25D366] text-[#054640] border-[#25D366]'
              }`}
            >
              السلة{cartCount > 0 ? ` (${cartCount})` : ''}
            </button>
          </div>

          {/* Instant Search within THIS store by item name ONLY */}
          <div className="relative">
            <Search className="w-4 h-4 text-[#54656F] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(20);
              }}
              placeholder={`ابحث عن اسم صنف داخل ${store.name}...`}
              className="w-full pr-10 pl-9 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-xs sm:text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#54656F] hover:text-[#075E54]"
                aria-label="مسح البحث"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* 4 Instant Sort Options */}
          {viewStep !== 'cart' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-[#54656F] ml-1">ترتيب:</span>
              {[
                { key: 'best_selling' as const, label: 'الأكثر مبيعاً' },
                { key: 'top_rated' as const, label: 'الأعلى تقييماً' },
                { key: 'price_asc' as const, label: 'الأرخص سعراً' },
                { key: 'price_desc' as const, label: 'الأغلى سعراً' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setSortBy(opt.key)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold border transition-colors ${
                    sortBy === opt.key
                      ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                      : 'bg-[#FFFFFF] text-[#075E54] border-[#DCE3E8] hover:bg-[#E7F8EE]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!trackCode.trim()) return;
              onNavigate(`/track/${encodeURIComponent(trackCode.trim().toUpperCase())}`);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
              placeholder="تتبع طلبك — اكتب رقم الطلب (مثال: WS-1001)"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-xs sm:text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
            />
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold flex items-center gap-1 transition-colors"
            >
              <PackageCheck className="w-4 h-4 text-[#25D366]" />
              <span>تتبع</span>
            </button>
          </form>
        </div>

        {/* Confirmed Order View */}
        {confirmedOrder && (
          <div className="bg-[#E7F8EE] rounded-2xl border-2 border-[#25D366] p-6 text-center space-y-4">
            <CheckCircle2 className="w-12 h-12 text-[#075E54] mx-auto" />
            <h2 className="font-display font-extrabold text-xl text-[#075E54]">
              تم ارسال الطلب بنجاح
            </h2>
            <p className="inline-block px-4 py-1.5 rounded-xl bg-[#FFFFFF] border border-[#25D366] font-mono-nums font-extrabold text-lg text-[#075E54]">
              #{confirmedOrder.orderNumber}
            </p>
            <p className="text-sm text-[#54656F]">
              المبلغ الإجمالي:{' '}
              <strong className="font-mono-nums text-[#075E54]">
                {formatYER(confirmedOrder.total)}
              </strong>
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              {store.whatsapp && (
                <a
                  href={buildWhatsAppUrl(store.whatsapp, confirmedOrder.waMessage)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 py-3.5 px-4 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-5 h-5" />
                  <span>إرسال الطلب عبر واتساب التاجر</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => onNavigate(`/track/${confirmedOrder.orderNumber}`)}
                className="flex-1 py-3.5 px-4 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] font-bold text-sm transition-colors"
              >
                تتبع حالة الطلب
              </button>
              <button
                type="button"
                onClick={goBack}
                className="py-3.5 px-5 rounded-xl bg-[#FFFFFF] hover:bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] font-bold text-sm transition-colors"
              >
                رجوع
              </button>
            </div>
          </div>
        )}

        {/* SEARCH RESULTS VIEW (when typing in search bar) */}
        {!confirmedOrder && viewStep !== 'cart' && normalizedSearch && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-extrabold text-lg text-[#075E54]">
                نتائج البحث عن &quot;{searchQuery}&quot;
              </h2>
              <span className="text-xs font-bold text-[#54656F]">
                {displayedSearchProducts.length} نتيجة
              </span>
            </div>

            {displayedSearchProducts.length === 0 ? (
              <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-extrabold text-[#54656F]">
                لا توجد نتائج
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {displayedSearchProducts.slice(0, visibleLimit).map((prod, idx) => {
                    const inCart = !prod.hasVariants
                      ? cart.find((c) => c.lineKey === `${prod.id}_0`)
                      : undefined;
                    const variantCartCount = prod.hasVariants
                      ? cart
                          .filter((c) => c.product.id === prod.id)
                          .reduce((s, c) => s + c.quantity, 0)
                      : 0;
                    return (
                      <div
                        key={`sr-${prod.id}`}
                        className="group bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] overflow-hidden flex flex-col justify-between"
                      >
                        <div>
                          <ProductVisual
                            imageUrl={imagesEnabled ? (prod.thumbUrl || prod.imageUrl) : ''}
                            name={prod.name}
                            emoji={prod.emoji}
                            colorHex="#075E54"
                            bgHex="#E7F8EE"
                            sizeClass="w-full h-40"
                          />
                          <div className="p-4 space-y-1.5">
                            <div className="flex items-center gap-2">
                              <span className="w-6 h-6 rounded-lg bg-[#075E54] text-[#FFFFFF] font-mono-nums font-extrabold text-xs flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <h3 className="font-display font-bold text-base text-[#075E54]">
                                {prod.name}
                              </h3>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="inline-flex items-center gap-1 font-mono-nums font-bold text-[#075E54]">
                                <Star className="w-3.5 h-3.5 fill-[#25D366] text-[#25D366]" />
                                {Number(prod.ratingCount || 0) > 0
                                  ? `${Number(prod.ratingAvg || 0).toFixed(1)} (${prod.ratingCount})`
                                  : 'جديد (0)'}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setRatingTarget(prod);
                                  setRatingStars(5);
                                  setRatingFeedback(null);
                                }}
                                className="text-[11px] font-bold text-[#075E54] underline"
                              >
                                قيّم الصنف
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="px-4 pb-4 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-mono-nums font-extrabold text-sm text-[#075E54] block">
                                {formatYER(prod.price)} / {prod.unitName || 'حبة'}
                              </span>
                            </div>
                            {inCart ? (
                              <div className="flex items-center gap-2 bg-[#FFFFFF] border border-[#25D366] rounded-xl p-1">
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(inCart.lineKey, -1)}
                                  className="w-8 h-8 rounded-lg bg-[#F0F2F5] text-[#075E54] flex items-center justify-center border border-[#DCE3E8]"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="font-mono-nums font-bold text-sm px-1 text-[#075E54]">
                                  {inCart.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(inCart.lineKey, 1)}
                                  disabled={!storeIsOpenNow || !appChannelEnabled || inCart.quantity >= 999}
                                  className="w-8 h-8 rounded-lg bg-[#25D366] disabled:opacity-40 text-[#054640] flex items-center justify-center"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => addToCart(prod)}
                                disabled={!storeIsOpenNow || !appChannelEnabled}
                                className="px-3.5 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] disabled:bg-[#F0F2F5] disabled:text-[#991B1B] disabled:border disabled:border-[#DC2626]/30 disabled:cursor-not-allowed text-[#FFFFFF] text-xs font-bold transition-colors"
                              >
                                {prod.hasVariants
                                    ? variantCartCount > 0
                                      ? `اختر الخصائص (${variantCartCount})`
                                      : 'اختر الخصائص'
                                    : '+ أضف للسلة'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {displayedSearchProducts.length > visibleLimit && (
                  <div className="text-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((n) => n + 20)}
                      className="px-6 py-2.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-extrabold"
                    >
                      عرض المزيد ({displayedSearchProducts.length - visibleLimit})
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* STEP 1: Store Categories */}
        {!confirmedOrder && viewStep === 'home' && !normalizedSearch && (
          <section className="space-y-3">
            <h2 className="font-display font-extrabold text-lg text-[#075E54]">
              أقسام {store.name}
            </h2>
            {visibleCategories.length === 0 ? (
              <div className="bg-[#F0F2F5] rounded-2xl p-8 text-center text-sm text-[#075E54] font-bold border border-[#DCE3E8]">
                لا توجد أصناف متاحة للعرض حالياً في هذا المتجر.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {visibleCategories.map((cat, idx) => {
                  const pricedCount = visibleProducts.filter((p) => p.categoryId === cat.id).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setVisibleLimit(20);
                        navigateStep('category', cat.id);
                      }}
                      className="bg-[#F0F2F5] hover:bg-[#E7F8EE] rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-4 text-right space-y-2.5 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-lg bg-[#075E54] text-[#FFFFFF] font-mono-nums font-extrabold text-xs flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="text-2xl">{cat.emoji}</span>
                        </div>
                        <span className="px-2 py-0.5 rounded-lg bg-[#FFFFFF] text-[#075E54] border border-[#DCE3E8] text-[11px] font-mono-nums font-bold">
                          {pricedCount} صنف
                        </span>
                      </div>
                      <div>
                        <p className="font-display font-extrabold text-base text-[#075E54]">
                          {idx + 1}. {cat.name}
                        </p>
                        <p className="text-[11px] text-[#54656F] font-bold flex items-center gap-1 mt-0.5">
                          <span>عرض السلع</span>
                          <ArrowRight className="w-3 h-3 rotate-180 text-[#25D366]" />
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* STEP 2: Category Products */}
        {!confirmedOrder && viewStep === 'category' && selectedCategory && !normalizedSearch && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-extrabold text-lg text-[#075E54]">
                {selectedCategory.emoji} {selectedCategory.name}
              </h2>
              <span className="text-xs font-bold text-[#54656F]">
                {categoryProducts.length} صنف متاح
              </span>
            </div>

            {categoryProducts.length === 0 ? (
              <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-[#54656F]">
                  لا توجد نتائج
                </p>
                <button
                  type="button"
                  onClick={goHome}
                  className="px-5 py-2.5 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-bold"
                >
                  العودة للأقسام
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {categoryProducts.slice(0, visibleLimit).map((prod, idx) => {
                    const inCart = !prod.hasVariants
                      ? cart.find((c) => c.lineKey === `${prod.id}_0`)
                      : undefined;
                    const variantCartCount = prod.hasVariants
                      ? cart
                          .filter((c) => c.product.id === prod.id)
                          .reduce((s, c) => s + c.quantity, 0)
                      : 0;
                    return (
                      <div
                        key={prod.id}
                        className="group bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] overflow-hidden flex flex-col justify-between"
                      >
                        <div>
                          <ProductVisual
                            imageUrl={imagesEnabled ? (prod.thumbUrl || prod.imageUrl) : ''}
                            name={prod.name}
                            emoji={prod.emoji}
                            colorHex="#075E54"
                            bgHex="#E7F8EE"
                            sizeClass="w-full h-40"
                          />
                          <div className="p-4 space-y-1.5">
                            <div className="flex items-center gap-2">
                              <span className="w-6 h-6 rounded-lg bg-[#075E54] text-[#FFFFFF] font-mono-nums font-extrabold text-xs flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <h3 className="font-display font-bold text-base text-[#075E54]">
                                {prod.name}
                              </h3>
                            </div>
                            {prod.description && (
                              <p className="text-xs text-[#54656F] line-clamp-2">
                                {prod.description}
                              </p>
                            )}
                            {/* 1-5 Star Rating + Count */}
                            <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                              <span className="inline-flex items-center gap-1 font-mono-nums font-bold text-[#075E54]">
                                <Star className="w-3.5 h-3.5 fill-[#25D366] text-[#25D366]" />
                                {Number(prod.ratingCount || 0) > 0
                                  ? `${Number(prod.ratingAvg || 0).toFixed(1)} (${prod.ratingCount})`
                                  : '0 (0 تقييم)'}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setRatingTarget(prod);
                                  setRatingStars(5);
                                  setRatingFeedback(null);
                                }}
                                className="text-[11px] font-bold text-[#075E54] underline hover:opacity-80"
                              >
                                قيّم الصنف
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="px-4 pb-4 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-mono-nums font-extrabold text-sm text-[#075E54] block">
                                {formatYER(prod.price)} / {prod.unitName || 'حبة'}
                              </span>
                            </div>

                            {inCart ? (
                              <div className="flex items-center gap-2 bg-[#FFFFFF] border border-[#25D366] rounded-xl p-1">
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(inCart.lineKey, -1)}
                                  className="w-8 h-8 rounded-lg bg-[#F0F2F5] text-[#075E54] flex items-center justify-center border border-[#DCE3E8]"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="font-mono-nums font-bold text-sm px-1 text-[#075E54]">
                                  {inCart.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateCartQty(inCart.lineKey, 1)}
                                  disabled={!storeIsOpenNow || !appChannelEnabled || inCart.quantity >= 999}
                                  className="w-8 h-8 rounded-lg bg-[#25D366] disabled:opacity-40 text-[#054640] flex items-center justify-center"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => addToCart(prod)}
                                disabled={!storeIsOpenNow || !appChannelEnabled}
                                className="px-3.5 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] disabled:bg-[#F0F2F5] disabled:text-[#991B1B] disabled:border disabled:border-[#DC2626]/30 disabled:cursor-not-allowed text-[#FFFFFF] text-xs font-bold transition-colors"
                              >
                                {prod.hasVariants
                                    ? variantCartCount > 0
                                      ? `اختر الخصائص (${variantCartCount})`
                                      : 'اختر الخصائص'
                                    : '+ أضف للسلة'}
                              </button>
                            )}
                          </div>

                          {storeWaTarget && storeIsOpenNow && (
                            <a
                              href={buildWhatsAppUrl(
                                storeWaTarget,
                                `مرحباً ${store.name}، أرغب بطلب:\n- ${prod.name} (${formatYER(prod.price)} / ${prod.unitName || 'حبة'})`,
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <MessageCircle className="w-4 h-4" />
                              <span>اطلب عبر واتساب</span>
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {categoryProducts.length > visibleLimit && (
                  <div className="text-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((n) => n + 20)}
                      className="px-6 py-2.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-extrabold"
                    >
                      عرض المزيد ({categoryProducts.length - visibleLimit})
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* STEP 3: Cart & Checkout */}
        {!confirmedOrder && viewStep === 'cart' && (
          <section className="space-y-5">
            <h2 className="font-display font-extrabold text-lg text-[#075E54]">
              السلة وإتمام الطلب
            </h2>

            {cart.length === 0 ? (
              <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-[#54656F]">سلتك فارغة حالياً</p>
                <button
                  type="button"
                  onClick={goHome}
                  className="px-5 py-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-sm font-extrabold"
                >
                  تصفح أقسام {store.name}
                </button>
              </div>
            ) : (
              <div className="grid lg:grid-cols-2 gap-5">
                {/* Cart Items Summary */}
                <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 space-y-3 h-fit">
                  <h3 className="font-display font-bold text-base text-[#075E54]">
                    السلع المختارة
                  </h3>
                  <div className="divide-y divide-[#DCE3E8] bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] px-3">
                    {cart.map((c) => (
                      <div key={c.lineKey} className="py-3 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-[#075E54]">
                            {c.product.name}
                            {c.variantLabel ? `، ${c.variantLabel}` : ''} × {c.quantity}{' '}
                            {c.product.unitName || 'حبة'} = {formatYER(c.unitPrice * c.quantity)}
                          </p>
                          <p className="text-xs font-mono-nums text-[#54656F] font-bold">
                            {formatYER(c.unitPrice)} / {c.product.unitName || 'حبة'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateCartQty(c.lineKey, -1)}
                            className="w-7 h-7 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] flex items-center justify-center"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-mono-nums text-xs font-bold w-5 text-center text-[#075E54]">
                            {c.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={c.quantity >= 999}
                            onClick={() => updateCartQty(c.lineKey, 1)}
                            className="w-7 h-7 rounded-lg bg-[#25D366] disabled:opacity-40 text-[#054640] flex items-center justify-center"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => updateCartQty(c.lineKey, -c.quantity)}
                            className="p-1.5 text-[#54656F] hover:text-[#991B1B]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 space-y-1 text-sm text-[#075E54]">
                    <div className="flex justify-between">
                      <span className="text-[#54656F]">المجموع الفرعي</span>
                      <span className="font-mono-nums font-bold">{formatYER(subtotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#54656F]">التوصيل</span>
                      <span className="font-mono-nums font-bold">
                        {deliveryFee > 0 ? formatYER(deliveryFee) : 'مجاني / حسب الاتفاق'}
                      </span>
                    </div>
                    <div className="flex justify-between font-display font-extrabold text-base text-[#075E54] pt-1 border-t border-[#DCE3E8]">
                      <span>الإجمالي النهائي</span>
                      <span className="font-mono-nums">{formatYER(grandTotal)}</span>
                    </div>
                  </div>
                  {storeWaTarget && (
                    <a
                      href={buildWhatsAppUrl(storeWaTarget, cartDirectWaText)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>اطلب السلة مباشرة عبر واتساب</span>
                    </a>
                  )}
                </div>

                {/* Checkout Form */}
                <form
                  onSubmit={handlePlaceOrder}
                  className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 space-y-4"
                >
                  <h3 className="font-display font-bold text-base text-[#075E54]">
                    بيانات الزبون والموقع والدفع
                  </h3>

                  {checkoutError && (
                    <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
                      {checkoutError}
                    </div>
                  )}

                  <input
                    type="text"
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    placeholder="الاسم الكامل *"
                    className="w-full px-3.5 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                    required
                  />
                  <input
                    type="tel"
                    value={custPhone}
                    onChange={(e) => setCustPhone(e.target.value)}
                    placeholder="رقم الجوال للتواصل *"
                    className="w-full px-3.5 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-mono-nums font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                    required
                  />

                  <div className="space-y-1.5">
                    <textarea
                      rows={2}
                      value={custAddress}
                      onChange={(e) => setCustAddress(e.target.value)}
                      placeholder="الموقع / العنوان بالتفصيل (أو اضغط زر تحديد الموقع) *"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                      required
                    />
                    <button
                      type="button"
                      disabled={locating}
                      onClick={handleGetGpsLocation}
                      className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#25D366]/60 text-[#075E54] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <MapPin className="w-4 h-4 text-[#25D366]" />
                      <span>{locating ? 'جاري التقاط موقعك...' : 'إرفاق موقعي الحالي (GPS)'}</span>
                    </button>
                  </div>

                  {/* All 8 Payment Methods */}
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-[#54656F]">اختر طريقة الدفع:</p>
                    <div className="grid grid-cols-2 gap-2">
                      {PAYMENT_METHODS.map((pm) => (
                        <button
                          key={pm.id}
                          type="button"
                          onClick={() => setSelectedPayId(pm.id)}
                          className={`p-2.5 rounded-xl border text-xs font-bold text-right transition-colors ${
                            selectedPayId === pm.id
                              ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                              : 'bg-[#FFFFFF] text-[#075E54] border-[#DCE3E8]'
                          }`}
                        >
                          {pm.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {selectedPayMeta.isWallet && (
                    <div className="p-4 rounded-xl bg-[#E7F8EE] border border-[#25D366]/60 space-y-3">
                      <div className="text-xs space-y-1">
                        <p className="font-bold text-[#075E54]">
                          حوّل إلى حساب {selectedPayMeta.label} الخاص بـ {store.name}:
                        </p>
                        <p className="font-mono-nums font-extrabold text-base text-[#075E54]">
                          {merchantWalletNumber}
                        </p>
                        <p className="font-bold text-[#075E54]">
                          المبلغ المطلوب تحويله:{' '}
                          <span className="font-mono-nums">{formatYER(grandTotal)}</span>
                        </p>
                      </div>

                      <input
                        type="text"
                        value={payReference}
                        onChange={(e) => setPayReference(e.target.value)}
                        placeholder="رقم عملية التحويل (أو ارفع صورة الإشعار أدناه)"
                        className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-xs font-mono-nums font-bold text-[#075E54] placeholder:text-[#54656F]/60"
                      />

                      <input
                        ref={receiptInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleUploadReceipt}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={uploadingReceipt}
                        onClick={() => receiptInputRef.current?.click()}
                        className="w-full py-2.5 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <Camera className="w-4 h-4 text-[#25D366]" />
                        <span>
                          {uploadingReceipt
                            ? 'جاري ضغط ورفع الإشعار...'
                            : payReceiptUrl
                              ? 'تم إرفاق صورة إشعار الدفع (اضغط للتغيير)'
                              : 'رفع صورة إشعار الدفع'}
                        </span>
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || !storeIsOpenNow}
                    className="w-full py-3.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] disabled:opacity-50 text-[#054640] font-display font-extrabold text-base flex items-center justify-center gap-2 transition-colors"
                  >
                    <MessageCircle className="w-5 h-5" />
                    <span>
                      {submitting
                        ? 'جاري تجهيز الطلب...'
                        : !storeIsOpenNow
                          ? closedBannerText
                          : `اطلب عبر واتساب (${formatYER(grandTotal)})`}
                    </span>
                  </button>
                </form>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Once-only Post-Delivery Item Rating Modal */}
      {ratingTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#075E54]/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitItemRating}
            className="w-full max-w-sm bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display font-extrabold text-base text-[#075E54]">
                تقييم: {ratingTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setRatingTarget(null)}
                className="p-1.5 rounded-lg bg-[#F0F2F5] text-[#075E54]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#54656F]">
              يُسمح بالتقييم مرة واحدة فقط بعد استلام الطلب المسلّم.
            </p>

            <div className="flex justify-center gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRatingStars(n)}
                  className={`p-2 rounded-xl border ${
                    ratingStars >= n
                      ? 'bg-[#E7F8EE] border-[#25D366] text-[#25D366]'
                      : 'bg-[#F0F2F5] border-[#DCE3E8] text-[#DCE3E8]'
                  }`}
                >
                  <Star className="w-5 h-5 fill-current" />
                </button>
              ))}
            </div>

            <input
              type="text"
              value={ratingOrderNo}
              onChange={(e) => setRatingOrderNo(e.target.value)}
              placeholder="رقم الطلب المسلّم (مثال: WS-1001)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F0F2F5] border border-[#D1DCE2] text-xs font-mono-nums font-bold text-[#075E54]"
              required
            />
            <input
              type="text"
              value={ratingComment}
              onChange={(e) => setRatingComment(e.target.value)}
              placeholder="تعليق مختصر (اختياري)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F0F2F5] border border-[#D1DCE2] text-xs text-[#075E54]"
            />

            {ratingFeedback && (
              <div
                className={`p-2.5 rounded-xl text-xs font-bold ${
                  ratingFeedback.type === 'ok'
                    ? 'bg-[#E7F8EE] text-[#075E54] border border-[#25D366]'
                    : 'bg-[#FEF2F2] text-[#991B1B] border border-[#DC2626]/30'
                }`}
              >
                {ratingFeedback.msg}
              </div>
            )}

            <button
              type="submit"
              disabled={ratingBusy}
              className="w-full py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold disabled:opacity-60"
            >
              {ratingBusy ? 'جاري إرسال التقييم...' : 'إرسال التقييم'}
            </button>
          </form>
        </div>
      )}

      {/* Lazy Product Attributes / Variant Picker Modal */}
      {pickerProduct && (
        <div className="fixed inset-0 z-50 bg-[#075E54]/45 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] w-full max-w-md shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-[#075E54] text-[#FFFFFF] px-4 py-3.5 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-extrabold text-sm">{pickerProduct.name}</h3>
                <p className="text-[11px] text-[#FFFFFF]/80 font-bold">اختر الخصائص المطلوبة قبل الإضافة للسلة</p>
              </div>
              <button
                type="button"
                onClick={() => setPickerProduct(null)}
                className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              {pickerLoading ? (
                <div className="p-6 text-center text-xs font-bold text-[#54656F]">
                  جاري تحميل الخيارات المتاحة...
                </div>
              ) : pickerError ? (
                <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
                  {pickerError}
                </div>
              ) : (
                <>
                  {pickerAttrs.map((attr) => (
                    <div key={`pick-${attr.name}`} className="space-y-2">
                      <p className="text-xs font-extrabold text-[#075E54]">اختر {attr.name}:</p>
                      <div className="flex flex-wrap gap-2">
                        {attr.values.map((val) => {
                          const isSelected = pickerSelections[attr.name] === val;
                          return (
                            <button
                              key={`pick-${attr.name}-${val}`}
                              type="button"
                              onClick={() =>
                                setPickerSelections((prev) => ({
                                  ...prev,
                                  [attr.name]: val,
                                }))
                              }
                              className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors ${
                                isSelected
                                  ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                                  : 'bg-[#F0F2F5] text-[#075E54] border-[#DCE3E8] hover:bg-[#E7F8EE]'
                              }`}
                            >
                              {val}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  <div className="bg-[#F0F2F5] rounded-xl border border-[#DCE3E8] p-3.5 space-y-1.5 text-xs">
                    {matchedPickerVariant ? (
                      <>
                        <p className="font-bold text-[#075E54]">{matchedPickerVariant.label}</p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="font-mono-nums font-extrabold text-base text-[#075E54]">
                            {formatYER(matchedPickerVariant.price)} / {pickerProduct.unitName || 'حبة'}
                          </span>

                        </div>
                      </>
                    ) : (
                      <p className="text-[#54656F] font-bold">
                        اختر جميع الخصائص لتحديد الخيار المطلوب.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="bg-[#F0F2F5] border-t border-[#DCE3E8] px-4 py-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPickerProduct(null)}
                className="px-4 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold"
              >
                رجوع
              </button>
              <button
                type="button"
                disabled={
                  pickerLoading ||
                  !matchedPickerVariant ||
                  !storeIsOpenNow ||
                  !appChannelEnabled
                }
                onClick={() => {
                  if (!matchedPickerVariant) return;
                  addVariantToCart(pickerProduct, matchedPickerVariant);
                  showOrderToast(`تمت الإضافة: ${pickerProduct.name}`);
                  setPickerProduct(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] disabled:bg-[#F0F2F5] disabled:text-[#991B1B] disabled:border disabled:border-[#DC2626]/30 disabled:cursor-not-allowed text-[#054640] text-xs font-extrabold"
              >
                إضافة للسلة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
