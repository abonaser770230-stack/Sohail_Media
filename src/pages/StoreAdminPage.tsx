import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Camera,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileClock,
  Link2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Package,
  Percent,
  Plus,
  PlusCircle,
  Save,
  Settings,
  ShoppingBag,
  Star,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, authFetch, getCustomSession, logOut } from '../lib/firebase.ts';
import {
  ORDER_STATUS_META,
  STORE_TYPES,
  formatYER,
  formatYemenDateTime,
} from '../shared/catalogData.ts';
import { PAYMENT_METHODS, buildWhatsAppUrl } from '../shared/whatsappConfig.ts';
import {
  isSoundMuted,
  playMerchantAlertSound,
  setSoundMuted,
  stopMerchantAlertSound,
} from '../utils/sound.ts';
import { compressImageToWebp } from '../utils/imageCompress.ts';
import { BotSimulatorDrawer } from '../components/BotSimulatorDrawer.tsx';
import { CatalogHierarchyManager } from '../components/CatalogHierarchyManager.tsx';
import { MerchantCatalogQuickViews } from '../components/MerchantCatalogQuickViews.tsx';

interface StoreSummary {
  id: number;
  storeCode: string;
  slug: string;
  storeType: string;
  name: string;
  emergencyLocked: boolean;
}

interface OrderRow {
  id: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  items: Array<{
    name: string;
    quantity: number;
    price: number;
    unitName?: string;
    variantLabel?: string;
  }>;
  total: number;
  status: string;
  paymentMethod: string;
  walletType: string;
  paymentReference: string;
  paymentReceiptUrl: string;
  createdAt: string;
}

interface UnitRow {
  id: number;
  name: string;
}

interface AttributeRow {
  id: number;
  name: string;
  values: Array<{ id: number; value: string }>;
}

interface ProductVariantRow {
  id?: number;
  label: string;
  attributes: Record<string, string>;
  price: number;
  isActive?: boolean;
}

interface ProductRow {
  id: number;
  categoryId: number;
  name: string;
  emoji: string;
  description: string;
  price: number;
  unitId?: number | null;
  unitName?: string;
  hasVariants?: boolean;
  variants?: ProductVariantRow[];
  thumbUrl: string;
  imageUrl: string;
  isActive: boolean;
  ratingAvg?: number;
  ratingCount?: number;
  salesCount?: number;
}

interface CategoryRow {
  id: number;
  parentId?: number | null;
  level?: number;
  name: string;
  emoji: string;
  imageUrl?: string;
  isActive?: boolean;
  sortOrder?: number;
  attributeIds?: number[];
}

interface NotificationRow {
  id: number;
  channel: string;
  title: string;
  body: string;
  status: string;
  isRead: boolean;
  createdAt: string;
}

interface StoreAuditLogRow {
  id: number;
  actorIdentifier: string;
  actorRole: string;
  action: string;
  details: string;
  createdAt: string;
}

interface CouponRow {
  id: number;
  code: string;
  discountType: 'fixed' | 'percent';
  discountValue: string;
  minOrder: string;
  usageCount: number;
  maxUsage: number;
  isActive: boolean;
  expiresAt: string;
}


interface AccountingSummary {
  totalRevenue: number;
  todaySales: number;
}

interface StoreAdminPageProps {
  onNavigate: (path: string) => void;
}

export const StoreAdminPage: React.FC<StoreAdminPageProps> = ({ onNavigate }) => {
  const [fbUser, setFbUser] = useState<User | null>(auth.currentUser);
  const [customSess, setCustomSess] = useState(getCustomSession());

  const [accountInfo, setAccountInfo] = useState<{
    role: string;
    approvalStatus: string;
    name: string;
  } | null>(null);

  const [assignedStores, setAssignedStores] = useState<StoreSummary[]>([]);
  const [storeApplicationPending, setStoreApplicationPending] = useState(false);
  const [selectedStoreId, setSelectedStoreId] = useState<number | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [allCategories, setAllCategories] = useState<CategoryRow[]>([]);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [attributes, setAttributes] = useState<AttributeRow[]>([]);
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [accounting, setAccounting] = useState<AccountingSummary>({
    totalRevenue: 0,
    todaySales: 0,
  });
  const [notifs, setNotifs] = useState<NotificationRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<StoreAuditLogRow[]>([]);
  const [botPreviewOpen, setBotPreviewOpen] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  // Per-merchant WhatsApp Bot Factory state
  const [waBotInfo, setWaBotInfo] = useState<{
    phoneNumberOrPageId: string;
    webhookVerifyToken: string;
    displayName: string;
    isBotOn: boolean;
    isActive: boolean;
  } | null>(null);
  const [showWaConnect, setShowWaConnect] = useState(false);
  const [waConnectPhone, setWaConnectPhone] = useState('');
  const [waConnectStoreName, setWaConnectStoreName] = useState('');
  const [waConnecting, setWaConnecting] = useState(false);
  const [waConnectError, setWaConnectError] = useState('');
  const [waConnectResult, setWaConnectResult] = useState<{
    storeCode: string;
    storeName: string;
    whatsappPhone: string;
    linkCode: string;
    webhookUrl: string;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<
    | 'orders'
    | 'goods'
    | 'catalog'
    | 'categories_view'
    | 'items_view'
    | 'coupons'
    | 'settings'
    | 'notifications'
    | 'audit'
  >('orders');
  const [quickItemsCatFilter, setQuickItemsCatFilter] = useState<number | null>(null);
  const [quickViewCameFromCats, setQuickViewCameFromCats] = useState(false);
  const [selectedCatFilter, setSelectedCatFilter] = useState<number | 'all'>('all');
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [orderFilter, setOrderFilter] = useState<string>('all');

  // Merchant Goods Panel (Kuraimi-style categories + items + prices)
  const [quickCatName, setQuickCatName] = useState('');
  const [savingQuickCat, setSavingQuickCat] = useState(false);
  const [quickProdCatId, setQuickProdCatId] = useState('');
  const [quickProdName, setQuickProdName] = useState('');
  const [quickProdPrice, setQuickProdPrice] = useState('');
  const [quickProdUnitId, setQuickProdUnitId] = useState('');
  const [quickProdDesc, setQuickProdDesc] = useState('');
  const [quickProdImageUrl, setQuickProdImageUrl] = useState('');
  const [savingQuickProd, setSavingQuickProd] = useState(false);
  const [savingQuickPriceId, setSavingQuickPriceId] = useState<number | null>(null);
  const [togglingActiveId, setTogglingActiveId] = useState<number | null>(null);
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<number | null>(null);
  const [deletingProdId, setDeletingProdId] = useState<number | null>(null);
  const [editingGoodsProdId, setEditingGoodsProdId] = useState<number | null>(null);
  const [editGoodsForm, setEditGoodsForm] = useState({
    name: '',
    description: '',
    price: '',
    unitId: '',
    imageUrl: '',
  });
  const [savingGoodsEdit, setSavingGoodsEdit] = useState(false);
  const addProdInputRef = useRef<HTMLInputElement | null>(null);

  // Add / Edit Product state
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [prodForm, setProdForm] = useState({
    name: '',
    categoryId: '',
    price: '',
    description: '',
    imageUrl: '',
    thumbUrl: '',
  });
  const [uploadingProdImg, setUploadingProdImg] = useState(false);
  const [savingProd, setSavingProd] = useState(false);
  const prodImgInputRef = useRef<HTMLInputElement | null>(null);

  // Discount / Referral Code state
  const [couponCode, setCouponCode] = useState('');
  const [couponType, setCouponType] = useState<'fixed' | 'percent'>('fixed');
  const [couponValue, setCouponValue] = useState('');
  const [couponMinOrder, setCouponMinOrder] = useState('0');
  const [savingCoupon, setSavingCoupon] = useState(false);

  // Expense state

  const [setForm, setSetForm] = useState({
    name: '',
    description: '',
    phone: '',
    whatsapp: '',
    address: '',
    locationUrl: '',
    openingTime: '',
    closingTime: '',
    isOpen: true,
    botEnabled: true,
    appEnabled: true,
    deliveryFee: '0',
    minOrder: '0',
    instagram: '',
    facebook: '',
    tiktok: '',
    walletNumbersJson: {} as Record<string, string>,
  });
  const [savingSettings, setSavingSettings] = useState(false);



  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const toastTimerRef = useRef<number | null>(null);
  const [soundMuted, setSoundMutedState] = useState<boolean>(() => isSoundMuted());
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const ringedOrderIdsRef = useRef<Set<number>>(new Set());
  const handledOrderStatusRef = useRef<Map<number, string>>(new Map());

  // Merchant Add Store flow (strictly 5 fields, zero hardcoded store names)
  const [showAddStoreForm, setShowAddStoreForm] = useState(false);
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreSector, setNewStoreSector] = useState<
    'restaurant' | 'grocery' | 'clothing' | 'electronics' | 'other'
  >('restaurant');
  const [newStoreWhatsapp, setNewStoreWhatsapp] = useState('');
  const [newStoreLocation, setNewStoreLocation] = useState('');
  const [newStoreDescription, setNewStoreDescription] = useState('');
  const [creatingStore, setCreatingStore] = useState(false);
  const [createStoreError, setCreateStoreError] = useState('');
  const creatingStoreRef = useRef(false);

  const maskPhoneLast3 = (raw?: string | null) => {
    const digits = String(raw || '').replace(/\D/g, '');
    return digits ? `***${digits.slice(-3)}` : '***';
  };

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToast('');
      toastTimerRef.current = null;
    }, 3000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
    });
    return () => unsub();
  }, []);

  const fetchAccountStores = async (silent = false) => {
    if (!getCustomSession() && !fbUser) {
      if (!silent) setLoading(false);
      return;
    }
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await authFetch('/api/me', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'تعذر تحميل بيانات الحساب');
      setAccountInfo(json.account || null);
      const list = (json.assignedStores || []) as StoreSummary[];
      setAssignedStores(list);
      if (list.length === 0 && getCustomSession()?.account.role === 'owner') {
        const appRes = await authFetch('/api/merchant/store-application/me', { cache: 'no-store' });
        const appJson = await appRes.json().catch(() => ({})) as { application?: { status?: string; decisionNote?: string } | null };
        setStoreApplicationPending(appJson.application?.status === 'pending');
      } else {
        setStoreApplicationPending(false);
      }
      if (list.length > 0 && !selectedStoreId) {
        setSelectedStoreId(list[0].id);
      } else if (list.length === 0 && !silent) {
        setLoading(false);
      }
    } catch (err) {
      if (!silent) {
        setError(err instanceof Error ? err.message : 'خطأ في التحقق');
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (customSess || fbUser) {
      void fetchAccountStores(false);
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customSess, fbUser]);

  useEffect(() => {
    if (!customSess && !fbUser) return;
    if (accountInfo?.approvalStatus !== 'pending') return;
    const poll = window.setInterval(() => void fetchAccountStores(true), 5000);
    const onSync = (ev: StorageEvent) => {
      if (ev.key === 'suhail_storefront_sync') {
        void fetchAccountStores(true);
      }
    };
    window.addEventListener('storage', onSync);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('storage', onSync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountInfo?.approvalStatus, customSess, fbUser]);

  const loadOverview = async (storeId: number, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/overview`, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'تعذر تحميل بيانات المتجر');
        setLoading(false);
        return;
      }

      const rawIncomingOrders = (json.orders || []) as OrderRow[];
      const ringedStorageKey = `suhail_ringed_orders_merchant_${storeId}`;
      try {
        const storedIds = JSON.parse(localStorage.getItem(ringedStorageKey) || '[]') as number[];
        if (Array.isArray(storedIds)) {
          storedIds.forEach((id) => ringedOrderIdsRef.current.add(Number(id)));
        }
      } catch {
        // ignore storage parse error
      }

      const incomingOrders = rawIncomingOrders.map((ord) => {
        const localOverride = handledOrderStatusRef.current.get(ord.id);
        if (localOverride && ord.status === 'received') {
          return { ...ord, status: localOverride };
        }
        if (ord.status !== 'received' && localOverride) {
          handledOrderStatusRef.current.delete(ord.id);
        }
        return ord;
      });

      const unringedNewOrders = incomingOrders.filter(
        (ord) => ord.status === 'received' && !ringedOrderIdsRef.current.has(ord.id),
      );
      if (unringedNewOrders.length > 0) {
        unringedNewOrders.forEach((ord) => ringedOrderIdsRef.current.add(ord.id));
        try {
          localStorage.setItem(
            ringedStorageKey,
            JSON.stringify(Array.from(ringedOrderIdsRef.current).slice(-200)),
          );
        } catch {
          // ignore storage quota
        }
        playMerchantAlertSound();
      }

      setOrders(incomingOrders);
      const rawProds = (json.products || []) as ProductRow[];
      const allCats = (json.categories || []) as CategoryRow[];
      const nonEmptyCatIds = new Set(rawProds.map((p) => p.categoryId));
      setAllCategories(allCats);
      setCategories(allCats.filter((c) => nonEmptyCatIds.has(c.id)));
      setProducts(rawProds);
      if (Array.isArray(json.units)) {
        setUnits(json.units as UnitRow[]);
      }
      if (Array.isArray(json.attributes)) {
        setAttributes(json.attributes as AttributeRow[]);
      }
      setQuickProdCatId((prev) =>
        prev && allCats.some((c) => String(c.id) === prev)
          ? prev
          : allCats[0]
            ? String(allCats[0].id)
            : '',
      );
      setCoupons((json.coupons || []) as CouponRow[]);
      if (json.accounting) setAccounting(json.accounting as AccountingSummary);

      const drafts: Record<number, string> = {};
      rawProds.forEach((p) => {
        drafts[p.id] = p.price > 0 ? String(p.price) : '';
      });
      setPriceDrafts((prev) => ({ ...drafts, ...prev }));

      setNotifs(json.notifications || []);

      const waChan = Array.isArray(json.botChannels)
        ? (
            json.botChannels as Array<{
              channel: string;
              phoneNumberOrPageId: string;
              webhookVerifyToken: string;
              displayName: string;
              isBotOn: boolean;
              isActive: boolean;
            }>
          ).find((c) => c.channel === 'whatsapp')
        : undefined;
      setWaBotInfo(
        waChan
          ? {
              phoneNumberOrPageId: waChan.phoneNumberOrPageId || '',
              webhookVerifyToken: waChan.webhookVerifyToken || '',
              displayName: waChan.displayName || '',
              isBotOn: Boolean(waChan.isBotOn),
              isActive: Boolean(waChan.isActive),
            }
          : null,
      );

      authFetch(`/api/merchant/store/${storeId}/audit-logs`)
        .then((r) => (r.ok ? r.json() : null))
        .then((aj) => {
          if (aj?.logs) setAuditLogs(aj.logs);
        })
        .catch(() => {});

      if (!silent) {
        const st = json.store;
        const socials = (json.socialLinks || []) as Array<{ platform: string; url: string }>;
        const findSoc = (plat: string) => socials.find((s) => s.platform === plat)?.url || '';
        setSetForm({
          name: st.name || '',
          description: st.description || '',
          phone: st.phone || '',
          whatsapp: st.whatsapp || '',
          address: st.address || '',
          locationUrl: st.locationUrl || '',
          openingTime: st.openingTime || '',
          closingTime: st.closingTime || '',
          isOpen: Boolean(st.isOpen),
          botEnabled: st.botEnabled !== false,
          appEnabled: st.appEnabled !== false,
          deliveryFee: String(st.deliveryFee ?? 0),
          minOrder: String(st.minOrder ?? 0),
          instagram: findSoc('instagram'),
          facebook: findSoc('facebook'),
          tiktok: findSoc('tiktok'),
          walletNumbersJson: st.walletNumbersJson || {},
        });
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطأ في الاتصال');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedStoreId) return;
    void loadOverview(selectedStoreId, false);
    const timer = setInterval(() => void loadOverview(selectedStoreId, true), 5000);
    const onStorageSync = (ev: StorageEvent) => {
      if (ev.key === 'suhail_storefront_sync') {
        void loadOverview(selectedStoreId, true);
      }
    };
    window.addEventListener('storage', onStorageSync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('storage', onStorageSync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStoreId]);

  const handleUploadProductImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedStoreId) return;
    setUploadingProdImg(true);
    setError('');
    try {
      const compressed = await compressImageToWebp(file);
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/upload-webp`, {
        method: 'POST',
        body: JSON.stringify({
          dataUrl: compressed.dataUrl,
          thumbDataUrl: compressed.thumbDataUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'تعذر رفع الصورة');
      setProdForm((p) => ({
        ...p,
        imageUrl: json.imageUrl || '',
        thumbUrl: json.thumbUrl || json.imageUrl || '',
      }));
      showToast('تم ضغط ورفع صورة المنتج ✅');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر ضغط الصورة');
    } finally {
      setUploadingProdImg(false);
    }
  };

  const resetProductForm = () => {
    setProdForm({
      name: '',
      categoryId: allCategories[0] ? String(allCategories[0].id) : '',
      price: '',
      description: '',
      imageUrl: '',
      thumbUrl: '',
    });
    setEditingProductId(null);
    setShowAddProduct(false);
  };

  const handleStartEditProduct = (prod: ProductRow) => {
    setEditingProductId(prod.id);
    setShowAddProduct(true);
    setProdForm({
      name: prod.name,
      categoryId: String(prod.categoryId),
      price: prod.price > 0 ? String(prod.price) : '',
      description: prod.description || '',
      imageUrl: prod.imageUrl || '',
      thumbUrl: prod.thumbUrl || prod.imageUrl || '',
    });
  };

  const handleSaveProductForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId) return;
    if (!prodForm.name.trim()) {
      setError('يرجى إدخال اسم المنتج');
      return;
    }
    setSavingProd(true);
    setError('');
    try {
      const payload = {
        name: prodForm.name.trim(),
        categoryId: prodForm.categoryId ? Number(prodForm.categoryId) : undefined,
        price: Number(prodForm.price || 0),
        description: prodForm.description.trim(),
        imageUrl: prodForm.imageUrl.trim(),
        thumbUrl: prodForm.thumbUrl.trim() || prodForm.imageUrl.trim(),
      };
      const url = editingProductId
        ? `/api/merchant/store/${selectedStoreId}/products/${editingProductId}`
        : `/api/merchant/store/${selectedStoreId}/products`;
      const res = await authFetch(url, {
        method: editingProductId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء حفظ الصنف`);
      showToast(json.message || 'تم الحفظ بنجاح');
      resetProductForm();
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ الصنف');
    } finally {
      setSavingProd(false);
    }
  };

  const handleSavePrice = async (productId: number) => {
    if (!selectedStoreId) return;
    const raw = String(priceDrafts[productId] ?? '').trim();
    const numPrice = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر رقمي غير سالب بالريال اليمني');
      return;
    }
    const body: Record<string, unknown> = { price: numPrice };
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/products/${productId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        showToast(json.message || 'تم الحفظ بنجاح');
        await loadOverview(selectedStoreId, true);
      } else {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حفظ السعر`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ السعر');
    }
  };

  const handleDeleteProduct = async (productId: number, _name: string) => {
    if (!selectedStoreId) return;
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/products/${productId}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        showToast(json.message || 'تم الحذف بنجاح');
        await loadOverview(selectedStoreId, true);
      } else {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حذف الصنف`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف الصنف');
    }
  };

  const handleQuickCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId || savingQuickCat) return;
    const clean = quickCatName.trim();
    if (clean.length < 2) {
      setError('يرجى كتابة اسم القسم (حرفان على الأقل)');
      return;
    }
    setSavingQuickCat(true);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: clean, emoji: '🗂️' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        category?: { id?: number };
      };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء حفظ القسم`);
      setQuickCatName('');
      if (json.category?.id) {
        setQuickProdCatId(String(json.category.id));
      }
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ القسم');
    } finally {
      setSavingQuickCat(false);
    }
  };

  const notifyStorefrontUpdated = () => {
    try {
      window.localStorage.setItem('suhail_storefront_sync', String(Date.now()));
    } catch {
      // ignore storage quota errors
    }
  };

  const isValidImageUrlOrEmpty = (rawUrl: string) => {
    const clean = rawUrl.trim();
    if (!clean) return true;
    if (
      clean.startsWith('/uploads/') ||
      clean.startsWith('/assets/') ||
      clean.startsWith('/templates/') ||
      clean.startsWith('data:image/')
    ) {
      return true;
    }
    try {
      const parsed = new URL(clean);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const handleQuickAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId || savingQuickProd) return;
    if (allCategories.length === 0 || !quickProdCatId || !allCategories.some((c) => String(c.id) === quickProdCatId)) {
      setError('يجب إضافة أو اختيار قسم موجود أولاً لإضافة الصنف بداخله');
      return;
    }
    const cleanName = quickProdName.trim();
    const rawPrice = quickProdPrice.trim();
    const numPrice = rawPrice === '' ? 0 : Number(rawPrice);
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم الصنف (حرفان على الأقل)');
      return;
    }
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر غير سالب بالريال اليمني');
      return;
    }
    const selectedUnit = quickProdUnitId
      ? units.find((u) => String(u.id) === quickProdUnitId) || null
      : units[0] || null;
    if (!isValidImageUrlOrEmpty(quickProdImageUrl)) {
      setError('رابط الصورة غير صالح — اتركه فارغاً أو أدخل رابطاً يبدأ بـ https:// أو http://');
      return;
    }
    setSavingQuickProd(true);
    setError('');
    try {
      const cleanImg = quickProdImageUrl.trim();
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/products`, {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          categoryId: Number(quickProdCatId),
          price: numPrice,
          unitId: selectedUnit ? selectedUnit.id : null,
          unitName: selectedUnit ? selectedUnit.name : 'حبة',
          description: quickProdDesc.trim(),
          imageUrl: cleanImg,
          thumbUrl: cleanImg,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء حفظ الصنف`);
      setQuickProdName('');
      setQuickProdPrice('');
      setQuickProdUnitId('');
      setQuickProdDesc('');
      setQuickProdImageUrl('');
      notifyStorefrontUpdated();
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ الصنف');
    } finally {
      setSavingQuickProd(false);
    }
  };

  const handleQuickSavePrice = async (productId: number) => {
    if (!selectedStoreId || savingQuickPriceId === productId) return;
    const raw = String(priceDrafts[productId] ?? '').trim();
    const numPrice = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى كتابة سعر غير سالب بالريال اليمني');
      return;
    }
    setSavingQuickPriceId(productId);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/products/${productId}`, {
        method: 'PATCH',
        body: JSON.stringify({ price: numPrice }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء تعديل السعر`);
      setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, price: numPrice } : p)));
      notifyStorefrontUpdated();
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تعديل السعر');
    } finally {
      setSavingQuickPriceId(null);
    }
  };

  const startEditGoodsProduct = (prod: ProductRow) => {
    setError('');
    setConfirmDeleteProdId(null);
    setEditingGoodsProdId(prod.id);
    const matchedUnit =
      prod.unitId != null
        ? units.find((u) => u.id === prod.unitId)
        : units.find((u) => u.name === (prod.unitName || 'حبة'));
    setEditGoodsForm({
      name: prod.name,
      description: prod.description || '',
      price: prod.price > 0 ? String(prod.price) : '',
      unitId: matchedUnit ? String(matchedUnit.id) : units[0] ? String(units[0].id) : '',
      imageUrl: prod.imageUrl || prod.thumbUrl || '',
    });
  };

  const handleSaveGoodsProductEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId || !editingGoodsProdId || savingGoodsEdit) return;
    const cleanName = editGoodsForm.name.trim();
    const rawPrice = editGoodsForm.price.trim();
    const numPrice = rawPrice === '' ? 0 : Number(rawPrice);
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم الصنف (حرفان على الأقل)');
      return;
    }
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر غير سالب بالريال اليمني');
      return;
    }
    const selectedUnit = editGoodsForm.unitId
      ? units.find((u) => String(u.id) === editGoodsForm.unitId) || null
      : units[0] || null;
    if (!isValidImageUrlOrEmpty(editGoodsForm.imageUrl)) {
      setError('رابط الصورة غير صالح — اتركه فارغاً أو أدخل رابطاً يبدأ بـ https:// أو http://');
      return;
    }
    setSavingGoodsEdit(true);
    setError('');
    try {
      const cleanImg = editGoodsForm.imageUrl.trim();
      const res = await authFetch(
        `/api/merchant/store/${selectedStoreId}/products/${editingGoodsProdId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: cleanName,
            description: editGoodsForm.description.trim(),
            price: numPrice,
            unitId: selectedUnit ? selectedUnit.id : null,
            unitName: selectedUnit ? selectedUnit.name : 'حبة',
            imageUrl: cleanImg,
            thumbUrl: cleanImg,
          }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء حفظ التعديلات`);
      setPriceDrafts((prev) => ({ ...prev, [editingGoodsProdId]: String(numPrice) }));
      setEditingGoodsProdId(null);
      notifyStorefrontUpdated();
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تعديل الصنف');
    } finally {
      setSavingGoodsEdit(false);
    }
  };

  const handleToggleProductActive = async (prod: ProductRow) => {
    if (!selectedStoreId || togglingActiveId === prod.id) return;
    setTogglingActiveId(prod.id);
    setError('');
    try {
      const nextActive = !prod.isActive;
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/products/${prod.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة الصنف`);
      setProducts((prev) => prev.map((p) => (p.id === prod.id ? { ...p, isActive: nextActive } : p)));
      notifyStorefrontUpdated();
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة الصنف');
    } finally {
      setTogglingActiveId(null);
    }
  };

  const handleQuickDeleteProduct = async (productId: number) => {
    if (!selectedStoreId || deletingProdId === productId) return;
    setDeletingProdId(productId);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/products/${productId}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(json.error || `خطأ HTTP ${res.status} أثناء حذف الصنف`);
      }
      setConfirmDeleteProdId(null);
      notifyStorefrontUpdated();
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف الصنف');
    } finally {
      setDeletingProdId(null);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId || savingCoupon) return;
    setSavingCoupon(true);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/coupons`, {
        method: 'POST',
        body: JSON.stringify({
          code: couponCode,
          discountType: couponType,
          discountValue: Number(couponValue || 0),
          minOrder: Number(couponMinOrder || 0),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء إنشاء الكود`);
      setCouponCode('');
      setCouponValue('');
      setCouponMinOrder('0');
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء إنشاء الكود');
    } finally {
      setSavingCoupon(false);
    }
  };

  const handleToggleCoupon = async (coupon: CouponRow) => {
    if (!selectedStoreId) return;
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/coupons/${coupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !coupon.isActive }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة الكود`);
        return;
      }
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث الكود');
    }
  };

  const handleDeleteCoupon = async (couponId: number) => {
    if (!selectedStoreId || !window.confirm('هل تريد حذف كود الخصم نهائياً؟')) return;
    const res = await authFetch(`/api/merchant/store/${selectedStoreId}/coupons/${couponId}`, { method: 'DELETE' });
    const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    if (!res.ok) { setError(json.error || 'تعذر حذف كود الخصم'); return; }
    showToast(json.message || 'تم حذف كود الخصم');
    await loadOverview(selectedStoreId, true);
  };

  const handleToggleSoundMute = () => {
    const nextMuted = !soundMuted;
    setSoundMuted(nextMuted);
    setSoundMutedState(nextMuted);
    showToast(nextMuted ? 'تم كتم صوت التنبيهات وحفظ الاختيار' : 'تم تفعيل صوت التنبيهات ✅');
  };

  const handleOrderStatus = async (orderId: number, status: string) => {
    if (!selectedStoreId) return;
    stopMerchantAlertSound();
    ringedOrderIdsRef.current.add(orderId);
    const ringedStorageKey = `suhail_ringed_orders_merchant_${selectedStoreId}`;
    try {
      localStorage.setItem(
        ringedStorageKey,
        JSON.stringify(Array.from(ringedOrderIdsRef.current).slice(-200)),
      );
    } catch {
      // ignore storage quota
    }

    handledOrderStatusRef.current.set(orderId, status);
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    setBusyOrderId(orderId);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/orders/${orderId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        showToast(json.message || 'تم الحفظ بنجاح');
        notifyStorefrontUpdated();
        await loadOverview(selectedStoreId, true);
      } else {
        handledOrderStatusRef.current.delete(orderId);
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة الطلب`);
        await loadOverview(selectedStoreId, true);
      }
    } catch (err) {
      handledOrderStatusRef.current.delete(orderId);
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة الطلب');
      await loadOverview(selectedStoreId, true);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleConfirmPayment = async (orderId: number) => {
    if (!selectedStoreId) return;
    setError('');
    try {
      const res = await authFetch(
        `/api/merchant/store/${selectedStoreId}/orders/${orderId}/payment-confirm`,
        { method: 'POST' },
      );
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        showToast(json.message || 'تم الحفظ بنجاح');
        notifyStorefrontUpdated();
        await loadOverview(selectedStoreId, true);
      } else {
        setError(json.error || `خطأ HTTP ${res.status} أثناء تأكيد الدفع`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تأكيد الدفع');
    }
  };

  const handleInstantOpenToggle = async () => {
    if (!selectedStoreId) return;
    const nextOpen = !setForm.isOpen;
    setSetForm((p) => ({ ...p, isOpen: nextOpen }));
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({ isOpen: nextOpen }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        showToast(json.message || 'تم الحفظ بنجاح');
        await loadOverview(selectedStoreId, true);
      } else {
        setSetForm((p) => ({ ...p, isOpen: !nextOpen }));
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة المتجر`);
      }
    } catch (err) {
      setSetForm((p) => ({ ...p, isOpen: !nextOpen }));
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة المتجر');
    }
  };

  const handleInstantChannelToggle = async (channel: 'bot' | 'app') => {
    if (!selectedStoreId) return;
    const field = channel === 'bot' ? 'botEnabled' : 'appEnabled';
    const nextVal = !setForm[field];
    setSetForm((p) => ({ ...p, [field]: nextVal }));
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextVal }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        notifyStorefrontUpdated();
        showToast(json.message || 'تم الحفظ بنجاح');
        await loadOverview(selectedStoreId, true);
      } else {
        setSetForm((p) => ({ ...p, [field]: !nextVal }));
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة القناة`);
      }
    } catch (err) {
      setSetForm((p) => ({ ...p, [field]: !nextVal }));
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة القناة');
    }
  };

  const handleCaptureStoreGps = () => {
    if (!navigator.geolocation) {
      setError('المتصفح لا يدعم تحديد الموقع، أضف رابط Google Maps يدوياً');
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const url = `https://maps.google.com/?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
        setSetForm((p) => ({ ...p, locationUrl: url }));
        setLocatingGps(false);
        showToast('تم التقاط موقع المحل — اضغط حفظ للمزامنة 📍');
      },
      () => {
        setLocatingGps(false);
        setError('فشل تحديد الموقع، تأكد من السماح للمتصفح بالوصول للموقع');
      },
      { timeout: 8000 },
    );
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId || savingSettings) return;
    setSavingSettings(true);
    setError('');
    try {
      const socialLinks = [
        ...(setForm.whatsapp ? [{ platform: 'whatsapp', url: buildWhatsAppUrl(setForm.whatsapp) }] : []),
        ...(setForm.instagram ? [{ platform: 'instagram', url: setForm.instagram }] : []),
        ...(setForm.facebook ? [{ platform: 'facebook', url: setForm.facebook }] : []),
        ...(setForm.tiktok ? [{ platform: 'tiktok', url: setForm.tiktok }] : []),
      ];

      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: setForm.name,
          description: setForm.description,
          phone: setForm.phone,
          whatsapp: setForm.whatsapp,
          address: setForm.address,
          locationUrl: setForm.locationUrl,
          openingTime: setForm.openingTime,
          closingTime: setForm.closingTime,
          isOpen: setForm.isOpen,
          botEnabled: setForm.botEnabled,
          appEnabled: setForm.appEnabled,
          deliveryFee: Number(setForm.deliveryFee || 0),
          minOrder: Number(setForm.minOrder || 0),
          walletNumbersJson: setForm.walletNumbersJson,
          socialLinks,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) throw new Error(json.error || `خطأ HTTP ${res.status} أثناء حفظ إعدادات المتجر`);
      notifyStorefrontUpdated();
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ الإعدادات');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleOpenWaConnect = () => {
    const activeStore = assignedStores.find((s) => s.id === selectedStoreId) || assignedStores[0];
    setWaConnectError('');
    setWaConnectPhone(waBotInfo?.phoneNumberOrPageId || setForm.whatsapp || '');
    setWaConnectStoreName(activeStore?.name || setForm.name || '');
    if (waBotInfo?.webhookVerifyToken && activeStore) {
      const url = `${window.location.origin}/api/webhooks/whatsapp/${activeStore.storeCode}?token=${encodeURIComponent(waBotInfo.webhookVerifyToken)}`;
      setWaConnectResult({
        storeCode: activeStore.storeCode,
        storeName: activeStore.name || setForm.name || '',
        whatsappPhone: waBotInfo.phoneNumberOrPageId || '',
        linkCode: waBotInfo.webhookVerifyToken,
        webhookUrl: url,
      });
    } else {
      setWaConnectResult(null);
    }
    setShowWaConnect(true);
  };

  const handleConnectWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStoreId || waConnecting) return;
    setWaConnecting(true);
    setWaConnectError('');
    try {
      const res = await authFetch(`/api/merchant/store/${selectedStoreId}/whatsapp-connect`, {
        method: 'POST',
        body: JSON.stringify({
          whatsappPhone: waConnectPhone.trim(),
          storeName: waConnectStoreName.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        storeCode?: string;
        storeName?: string;
        whatsappPhone?: string;
        linkCode?: string;
        webhookUrl?: string;
      };
      if (!res.ok) {
        setWaConnectError(json.error || `خطأ HTTP ${res.status} أثناء ربط الواتساب`);
        return;
      }
      setWaConnectResult({
        storeCode: json.storeCode || '',
        storeName: json.storeName || '',
        whatsappPhone: json.whatsappPhone || '',
        linkCode: json.linkCode || '',
        webhookUrl: json.webhookUrl || '',
      });
      setAssignedStores((prev) =>
        prev.map((s) => (s.id === selectedStoreId ? { ...s, name: json.storeName || s.name } : s)),
      );
      setSetForm((prev) => ({
        ...prev,
        name: json.storeName || prev.name,
        whatsapp: json.whatsappPhone || prev.whatsapp,
      }));
      showToast(json.message || 'تم الحفظ بنجاح');
      await loadOverview(selectedStoreId, true);
    } catch (err) {
      setWaConnectError(
        err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء ربط الواتساب',
      );
    } finally {
      setWaConnecting(false);
    }
  };

  // Unauthenticated -> Login is strictly from /admin only
  if (!customSess && !fbUser && !loading) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] flex items-center justify-center p-4 pb-20">
        <div className="max-w-md w-full bg-[#F0F2F5] rounded-3xl border border-[#DCE3E8] p-8 text-center shadow-sm space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#075E54] text-[#25D366] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-display font-extrabold text-xl">تسجيل الدخول للتاجر من /admin فقط</h1>
          <p className="text-xs text-[#54656F]">
            سجّل الدخول برقم واتساب التاجر عبر صفحة لوحة التاجر للوصول إلى متجرك.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="w-full py-3.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-extrabold text-sm"
          >
            الذهاب إلى دخول التاجر
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="w-10 h-10 rounded-full border-4 border-[#128C7E] border-t-transparent animate-spin" />
      </div>
    );
  }

  const isSuperAdminAcc = accountInfo?.role === 'super_admin' || customSess?.account.role === 'super_admin';
  const effectiveApproval = accountInfo?.approvalStatus || customSess?.account.approvalStatus || '';
  const isPendingMerchant = !isSuperAdminAcc && effectiveApproval === 'pending';
  const isBlockedMerchant =
    !isSuperAdminAcc && (effectiveApproval === 'rejected' || effectiveApproval === 'suspended');

  const handleCreateMerchantStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingStoreRef.current || creatingStore) return;
    setCreateStoreError('');

    const cleanName = newStoreName.trim();
    const cleanWa = newStoreWhatsapp.trim();
    const cleanLoc = newStoreLocation.trim();
    const cleanDesc = newStoreDescription.trim();

    if (cleanName.length < 2) {
      setCreateStoreError('يرجى كتابة اسم المتجر');
      return;
    }
    if (!cleanWa) {
      setCreateStoreError('يرجى كتابة رقم واتساب المتجر');
      return;
    }

    creatingStoreRef.current = true;
    setCreatingStore(true);
    try {
      const res = await authFetch('/api/merchant/create-store', {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          storeType: newStoreSector,
          whatsapp: cleanWa,
          phone: cleanWa,
          address: cleanLoc,
          description: cleanDesc,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        store?: StoreSummary;
        storeCode?: string;
        applicationId?: number;
        status?: string;
        error?: string;
        message?: string;
      };
      if (!res.ok || json.status !== 'pending') {
        setCreateStoreError(json.error || `خطأ HTTP ${res.status} أثناء إرسال طلب المتجر`);
        return;
      }
      setStoreApplicationPending(true);
      setShowAddStoreForm(false);
      setNewStoreName('');
      setNewStoreWhatsapp('');
      setNewStoreLocation('');
      setNewStoreDescription('');
      showToast(json.message || 'تم إرسال الطلب إلى المطوّر للموافقة');
    } catch (err) {
      setCreateStoreError(
        err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ المتجر',
      );
    } finally {
      creatingStoreRef.current = false;
      setCreatingStore(false);
    }
  };

  if (isPendingMerchant || isBlockedMerchant || assignedStores.length === 0) {
    const isPending = isPendingMerchant;
    const isBlocked = isBlockedMerchant;
    const canAddOwnStore = !isBlocked && !isSuperAdminAcc;

    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] flex flex-col justify-between">
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#075E54] border border-[#25D366] text-[#FFFFFF] px-5 py-3 rounded-xl text-sm font-bold shadow-lg flex items-center gap-2 whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4 text-[#25D366] shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        <header className="w-full bg-[#FFFFFF] border-b border-[#E6ECEF]">
          <div className="max-w-5xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 shrink-0">
              <svg
                width="34"
                height="34"
                viewBox="0 0 36 36"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                className="shrink-0"
              >
                <rect width="36" height="36" rx="10" fill="#075E54" />
                <path
                  d="M18 7.5L20.85 15.15L28.5 18L20.85 20.85L18 28.5L15.15 20.85L7.5 18L15.15 15.15L18 7.5Z"
                  fill="#25D366"
                />
                <circle cx="18" cy="18" r="3" fill="#FFFFFF" />
              </svg>
              <div>
                <p className="font-display font-extrabold text-lg text-[#075E54] leading-tight">
                  Snookita Media
                </p>
                <p className="text-[11px] font-bold text-[#54656F]">لوحة التاجر</p>
              </div>
            </div>

            <button
              type="button"
              onClick={async () => {
                await logOut();
                setCustomSess(null);
                setFbUser(null);
                window.dispatchEvent(new Event('suhail-auth-changed'));
                onNavigate('/admin');
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 text-[#075E54]" />
              <span>خروج</span>
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-5 sm:p-8">
          {canAddOwnStore ? (
            <div className="w-full max-w-xl space-y-6">
              {storeApplicationPending ? (
                <div className="bg-[#F0F2F5] rounded-2xl border border-[#25D366] p-8 text-center space-y-4">
                  <CheckCircle2 className="w-12 h-12 text-[#075E54] mx-auto" />
                  <h1 className="font-display font-extrabold text-2xl text-[#075E54]">طلب متجرك قيد مراجعة المطوّر</h1>
                  <p className="text-sm text-[#54656F] leading-relaxed">وصل طلبك إلى لوحة طلبات المطوّر. لن يتم إنشاء المتجر أو تفعيله قبل الموافقة الرسمية.</p>
                  <button type="button" onClick={() => void fetchAccountStores(false)} className="min-h-[44px] px-6 py-3 rounded-xl bg-[#25D366] text-[#054640] text-xs font-extrabold">تحديث حالة الطلب</button>
                </div>
              ) : !showAddStoreForm ? (
                <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 sm:p-10 text-center space-y-5">
                  <div className="w-14 h-14 rounded-2xl bg-[#FFFFFF] border border-[#DCE3E8] flex items-center justify-center mx-auto">
                    <PlusCircle className="w-7 h-7 text-[#075E54]" />
                  </div>
                  <div className="space-y-1.5">
                    <h1 className="font-display font-extrabold text-2xl text-[#075E54]">
                      جاهز لإضافة متجرك
                    </h1>
                    <p className="text-xs sm:text-sm text-[#54656F]">
                      أرسل بيانات متجرك للمطوّر للمراجعة؛ لن يتم إنشاء المتجر قبل الموافقة
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateStoreError('');
                      setShowAddStoreForm(true);
                    }}
                    className="w-full sm:w-auto min-h-[50px] px-8 py-3.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-display font-extrabold text-sm inline-flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075E54]"
                  >
                    <span className="text-lg leading-none font-bold">+</span>
                    <span>اضافة متجر</span>
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleCreateMerchantStore}
                  className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-6 sm:p-8 space-y-5"
                >
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#DCE3E8]">
                    <div>
                      <h1 className="font-display font-extrabold text-xl text-[#075E54]">
                        اضافة متجر
                      </h1>
                      <p className="text-xs text-[#54656F] mt-0.5">
                        أدخل بيانات متجرك في الحقول التالية
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddStoreForm(false);
                        setCreateStoreError('');
                      }}
                      className="text-xs font-bold text-[#075E54] hover:underline whitespace-nowrap"
                    >
                      إلغاء
                    </button>
                  </div>

                  {createStoreError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold"
                    >
                      {createStoreError}
                    </div>
                  )}

                  <div className="space-y-4 text-sm">
                    {/* 1. اسم المتجر */}
                    <div>
                      <label
                        htmlFor="new-store-name"
                        className="block text-xs font-bold mb-1.5 text-[#075E54]"
                      >
                        اسم المتجر
                      </label>
                      <input
                        id="new-store-name"
                        type="text"
                        value={newStoreName}
                        onChange={(e) => setNewStoreName(e.target.value)}
                        placeholder="اكتب اسم متجرك"
                        maxLength={120}
                        className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                        required
                      />
                    </div>

                    {/* 2. القطاع */}
                    <div>
                      <label
                        htmlFor="new-store-sector"
                        className="block text-xs font-bold mb-1.5 text-[#075E54]"
                      >
                        القطاع
                      </label>
                      <select
                        id="new-store-sector"
                        value={newStoreSector}
                        onChange={(e) =>
                          setNewStoreSector(
                            e.target.value as
                              | 'restaurant'
                              | 'grocery'
                              | 'clothing'
                              | 'electronics'
                              | 'other',
                          )
                        }
                        className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                      >
                        <option value="restaurant">مطعم</option>
                        <option value="grocery">بقالة</option>
                        <option value="clothing">ملابس</option>
                        <option value="electronics">الكترونيات</option>
                        <option value="other">اخرى</option>
                      </select>
                    </div>

                    {/* 3. رقم واتساب المتجر */}
                    <div>
                      <label
                        htmlFor="new-store-whatsapp"
                        className="block text-xs font-bold mb-1.5 text-[#075E54]"
                      >
                        رقم واتساب المتجر
                      </label>
                      <input
                        id="new-store-whatsapp"
                        type="tel"
                        inputMode="tel"
                        dir="ltr"
                        value={newStoreWhatsapp}
                        onChange={(e) => setNewStoreWhatsapp(e.target.value)}
                        placeholder="7XXXXXXXX"
                        className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-mono-nums font-bold text-[#075E54] text-right placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                        required
                      />
                    </div>

                    {/* 4. موقع المتجر / المدينة */}
                    <div>
                      <label
                        htmlFor="new-store-location"
                        className="block text-xs font-bold mb-1.5 text-[#075E54]"
                      >
                        موقع المتجر / المدينة
                      </label>
                      <input
                        id="new-store-location"
                        type="text"
                        value={newStoreLocation}
                        onChange={(e) => setNewStoreLocation(e.target.value)}
                        placeholder="المدينة أو المنطقة"
                        maxLength={180}
                        className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                      />
                    </div>

                    {/* 5. وصف قصير */}
                    <div>
                      <label
                        htmlFor="new-store-description"
                        className="block text-xs font-bold mb-1.5 text-[#075E54]"
                      >
                        وصف قصير
                      </label>
                      <textarea
                        id="new-store-description"
                        value={newStoreDescription}
                        onChange={(e) => setNewStoreDescription(e.target.value)}
                        placeholder="نبذة مختصرة عن نشاطك"
                        maxLength={200}
                        rows={3}
                        className="w-full px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20 resize-none"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={creatingStore}
                    className="w-full min-h-[50px] py-3.5 px-6 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-display font-extrabold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075E54]"
                  >
                    <Save className="w-4 h-4 shrink-0" />
                    <span>{creatingStore ? 'جارٍ إرسال الطلب...' : 'إرسال طلب إنشاء المتجر'}</span>
                  </button>
                </form>
              )}
            </div>
          ) : isPending ? (
            <div className="max-w-md w-full bg-[#FFFFFF] rounded-2xl border-2 border-[#25D366]/60 p-7 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#E7F8EE] border border-[#25D366] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7 text-[#075E54]" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display font-extrabold text-xl text-[#075E54]">
                  تم استلام طلبك بنجاح
                </h2>
                <p className="text-xs text-[#54656F] leading-relaxed">
                  طلبك مسجل لدى إدارة Snookita وسيتم فتح لوحتك فور القبول.
                </p>
              </div>
              <div className="bg-[#F0F2F5] rounded-xl border border-[#DCE3E8] p-4 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#54656F]">رقم الطلب:</span>
                  <span dir="ltr" className="font-mono-nums font-extrabold text-sm text-[#075E54]">
                    #{customSess?.account.id || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#54656F]">رقم الجوال:</span>
                  <span dir="ltr" className="font-mono-nums font-bold text-[#075E54]">
                    {customSess?.account.phone || customSess?.account.username || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#54656F]">الحالة:</span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#E7F8EE] border border-[#25D366]/50 font-extrabold text-[#075E54]">
                    قيد المراجعة
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="min-h-[44px] w-full py-2.5 px-4 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>تحديث حالة الطلب</span>
                </button>
                <a
                  href={`https://wa.me/967771303316?text=${encodeURIComponent(
                    `مرحباً إدارة Snookita، أرجو مراجعة طلب تسجيل التاجر رقم #${customSess?.account.id || ''} للرقم ${customSess?.account.phone || customSess?.account.username || ''}`,
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] w-full py-2.5 px-4 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 shrink-0 text-[#25D366]" />
                  <span>مراسلة الأدمن</span>
                </a>
              </div>
            </div>
          ) : (
            <div className="max-w-md w-full bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center space-y-4">
              <Lock className="w-11 h-11 text-[#075E54] mx-auto" />
              <h2 className="font-display font-extrabold text-xl text-[#075E54]">
                {isBlocked
                  ? effectiveApproval === 'rejected'
                    ? 'تم رفض طلبك، تواصل مع الدعم'
                    : 'تم إيقاف حسابك، تواصل مع الدعم'
                  : 'لا يوجد متجر مرتبط بعد'}
              </h2>
              <p className="text-xs text-[#54656F] leading-relaxed">
                {isBlocked
                  ? 'يمكنك التواصل مع فريق الدعم للاستفسار عن حالة حسابك.'
                  : 'يمكنك الدخول إلى لوحة التحكم لإدارة المتاجر.'}
              </p>
              {isSuperAdminAcc && (
                <button
                  type="button"
                  onClick={() => onNavigate('/admin/stores')}
                  className="w-full py-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold transition-colors"
                >
                  فتح لوحة الإدارة الرئيسية
                </button>
              )}
            </div>
          )}
        </main>

        <footer className="w-full max-w-5xl mx-auto px-5 sm:px-8 py-4 border-t border-[#E6ECEF] flex items-center justify-between text-xs text-[#54656F]">
          <span>
            <strong className="font-bold text-[#075E54]">Snookita</strong> · شركة أنظمة عالمية
          </span>
          <span>Snookita Media</span>
        </footer>
      </div>
    );
  }

  const currentStore = assignedStores.find((s) => s.id === selectedStoreId) || assignedStores[0];
  const sectorLabelMap: Record<string, string> = {
    restaurant: 'مطعم',
    grocery: 'بقالة',
    clothing: 'ملابس',
    electronics: 'الكترونيات',
    other: 'اخرى',
  };
  const typeMeta = STORE_TYPES.find((t) => t.key === currentStore.storeType);
  const currentSectorLabel = typeMeta?.label || sectorLabelMap[currentStore.storeType] || '';
  const newOrders = orders.filter((o) => o.status === 'received');
  const newOrdersCount = newOrders.length;
  const acceptedOrdersCount = orders.filter((o) => o.status === 'accepted').length;
  const oldOrdersCount = orders.filter((o) => o.status === 'delivered' || o.status === 'rejected').length;
  const filteredOrders =
    orderFilter === 'all'
      ? orders
      : orderFilter === 'old'
        ? orders.filter((o) => o.status === 'delivered' || o.status === 'rejected')
        : orders.filter((o) => o.status === orderFilter);
  const filteredProducts =
    selectedCatFilter === 'all'
      ? products
      : products.filter((p) => p.categoryId === selectedCatFilter);
  const isSuperAdminUser =
    accountInfo?.role === 'super_admin' || customSess?.account.role === 'super_admin';
  const referralCode = `REF-${currentStore.storeCode}`;
  const referralUrl = `${window.location.origin}/store/${currentStore.storeCode}?ref=${encodeURIComponent(referralCode)}`;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] pb-20">
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#075E54] border border-[#25D366] text-[#FFFFFF] px-5 py-3 rounded-xl text-sm font-bold shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <CheckCircle2 className="w-4 h-4 text-[#25D366] shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <header className="sticky top-0 z-30 bg-[#075E54] text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate(`/store/${currentStore.storeCode}`)}
              className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center"
              title="عرض صفحة المتجر"
            >
              <ArrowRight className="w-5 h-5" />
            </button>
            <div>
              <span className="text-xs text-white/90 font-mono-nums">
                {currentStore.storeCode}
                {currentSectorLabel ? ` · ${currentSectorLabel}` : ''}
                {setForm.whatsapp ? ` · ${maskPhoneLast3(setForm.whatsapp)}` : ''}
              </span>
              <h1 className="font-display font-extrabold text-lg">{currentStore.name}</h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdminUser && (
              <button
                type="button"
                onClick={() => onNavigate('/admin/stores')}
                className="px-3 py-2 rounded-xl bg-[#054640] text-white text-xs font-extrabold border border-white/15"
              >
                لوحة الأدمن الرئيسي
              </button>
            )}

            {isSuperAdminUser && assignedStores.length > 1 && (
              <select
                value={currentStore.id}
                onChange={(e) => setSelectedStoreId(Number(e.target.value))}
                className="px-3 py-2 rounded-xl bg-white/15 text-white text-xs font-bold"
              >
                {assignedStores.map((s) => (
                  <option key={s.id} value={s.id} className="text-[#075E54]">
                    {s.storeCode} — {s.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleToggleSoundMute}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition-colors ${
                soundMuted
                  ? 'bg-[#FFFFFF] text-[#075E54] border-[#25D366]'
                  : 'bg-[#054640] text-[#FFFFFF] border-white/15 hover:bg-[#FFFFFF]/15'
              }`}
              title={soundMuted ? 'تفعيل صوت التنبيهات' : 'كتم صوت التنبيهات'}
            >
              {soundMuted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5 text-[#075E54]" />
                  <span>الصوت مكتوم</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>كتم الصوت</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenWaConnect}
              className="px-3 py-2 rounded-xl bg-[#25D366] text-[#054640] text-xs font-extrabold flex items-center gap-1"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>ربط واتسابي</span>
            </button>

            <button
              type="button"
              onClick={() => setBotPreviewOpen(true)}
              className="px-3 py-2 rounded-xl bg-[#054640] text-white text-xs font-extrabold border border-white/15 flex items-center gap-1"
            >
              <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
              <span>معاينة بوت واتساب</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate(`/store/${currentStore.storeCode}`)}
              className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>صفحة المتجر</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                stopMerchantAlertSound();
                await logOut();
                setCustomSess(null);
                setFbUser(null);
                window.dispatchEvent(new Event('suhail-auth-changed'));
                onNavigate('/admin');
              }}
              className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold flex items-center gap-1"
            >
              <LogOut className="w-4 h-4" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-5 space-y-5">
        {error && (
          <div className="p-3.5 rounded-2xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
            {error}
          </div>
        )}

        {/* Visual New Order Alert Card (remains visible until Accepted or Rejected; sound rings once for 3s) */}
        {newOrders.length > 0 && (
          <div className="space-y-2.5" aria-live="polite">
            {newOrders.map((alertOrd) => (
              <div
                key={`order-alert-${alertOrd.id}`}
                className="p-4 sm:p-5 rounded-2xl bg-[#E7F8EE] border-2 border-[#25D366] text-[#075E54] flex flex-wrap items-center justify-between gap-4 shadow-sm"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold font-mono-nums">
                      #{alertOrd.orderNumber}
                    </span>
                    <span className="text-xs font-extrabold text-[#075E54] bg-[#FFFFFF] px-2.5 py-0.5 rounded-lg border border-[#25D366]/50">
                      {currentStore.name}
                    </span>
                    <span className="text-xs font-bold text-[#54656F]">طلب جديد بانتظار الموافقة</span>
                  </div>
                  <p className="text-sm font-extrabold text-[#075E54]">
                    الزبون: {alertOrd.customerName} · المبلغ:{' '}
                    <span className="font-mono-nums text-[#075E54]">{formatYER(alertOrd.total)}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyOrderId === alertOrd.id}
                    onClick={() => void handleOrderStatus(alertOrd.id, 'accepted')}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>قبول</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyOrderId === alertOrd.id}
                    onClick={() => void handleOrderStatus(alertOrd.id, 'rejected')}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    <X className="w-4 h-4 shrink-0" />
                    <span>رفض</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Merchant Sales & Orders KPIs (YER) */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="bg-[#E7F8EE] rounded-2xl p-4 border border-[#25D366]/40">
            <p className="text-[11px] font-bold text-[#075E54]">الطلبات الجديدة</p>
            <p className="font-display font-extrabold text-2xl font-mono-nums text-[#075E54] mt-1">
              {newOrdersCount}
            </p>
          </div>
          <div className="bg-[#FFFFFF] rounded-2xl p-4 border border-[#DCE3E8]">
            <p className="text-[11px] font-bold text-[#54656F]">مبيعات اليوم (توقيت اليمن)</p>
            <p className="font-display font-extrabold text-lg font-mono-nums text-[#075E54] mt-1">
              {formatYER(accounting.todaySales)}
            </p>
          </div>
          <div className="bg-[#FFFFFF] rounded-2xl p-4 border border-[#DCE3E8]">
            <p className="text-[11px] font-bold text-[#54656F]">إجمالي المبيعات</p>
            <p className="font-display font-extrabold text-lg font-mono-nums text-[#075E54] mt-1">
              {formatYER(accounting.totalRevenue)}
            </p>
          </div>
        </div>

        {/* Clickable Store Categories & Items Cards (Merchant's Store ONLY) */}
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setQuickItemsCatFilter(null);
              setQuickViewCameFromCats(false);
              setActiveTab('categories_view');
            }}
            className={`rounded-2xl p-4 border-2 text-right flex items-center justify-between gap-2 transition-colors ${
              activeTab === 'categories_view'
                ? 'bg-[#25D366] border-[#075E54] text-[#054640]'
                : 'bg-[#E7F8EE] hover:bg-[#25D366] border-[#25D366] text-[#075E54] hover:text-[#054640]'
            }`}
          >
            <div>
              <p className="text-xs font-extrabold">الأقسام</p>
              <p className="text-[11px] font-bold opacity-85 mt-0.5">
                إدارة أقسام متجرك فقط (تعديل / إيقاف / حذف / إضافة)
              </p>
            </div>
            <span className="font-display font-extrabold text-2xl font-mono-nums shrink-0">
              {allCategories.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setQuickItemsCatFilter(null);
              setQuickViewCameFromCats(false);
              setActiveTab('items_view');
            }}
            className={`rounded-2xl p-4 border-2 text-right flex items-center justify-between gap-2 transition-colors ${
              activeTab === 'items_view'
                ? 'bg-[#075E54] border-[#075E54] text-[#FFFFFF]'
                : 'bg-[#FFFFFF] hover:bg-[#075E54] border-[#075E54]/30 text-[#075E54] hover:text-[#FFFFFF]'
            }`}
          >
            <div>
              <p className="text-xs font-extrabold">الأصناف</p>
              <p className="text-[11px] font-bold opacity-80 mt-0.5">
                إدارة أصناف متجرك فقط (سعر / صورة / إخفاء / حذف)
              </p>
            </div>
            <span className="font-display font-extrabold text-2xl font-mono-nums shrink-0">
              {products.length}
            </span>
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 bg-[#F0F2F5] p-1.5 rounded-2xl border border-[#DCE3E8]">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'orders'
                ? 'bg-[#075E54] text-[#FFFFFF]'
                : 'text-[#075E54] hover:bg-[#FFFFFF]'
            }`}
          >
            <ShoppingBag className="w-4 h-4" />
            <span>الطلبات ({orders.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('goods')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 transition-colors ${
              activeTab === 'goods'
                ? 'bg-[#25D366] text-[#054640]'
                : 'bg-[#FFFFFF] text-[#075E54] border border-[#25D366]/50 hover:bg-[#E7F8EE]'
            }`}
          >
            <Package className="w-4 h-4" />
            <span>إضافة البضاعة ({products.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'catalog'
                ? 'bg-[#075E54] text-[#FFFFFF]'
                : 'text-[#075E54] hover:bg-[#FFFFFF]'
            }`}
          >
            <Tag className="w-4 h-4" />
            <span>المنتجات ({products.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('coupons')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'coupons'
                ? 'bg-[#075E54] text-[#FFFFFF]'
                : 'text-[#075E54] hover:bg-[#FFFFFF]'
            }`}
          >
            <Percent className="w-4 h-4" />
            <span>الخصم والإحالة ({coupons.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'settings'
                ? 'bg-[#075E54] text-[#FFFFFF]'
                : 'text-[#075E54] hover:bg-[#FFFFFF]'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>بيانات المتجر والمحافظ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('notifications')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'notifications'
                ? 'bg-[#075E54] text-[#FFFFFF]'
                : 'text-[#075E54] hover:bg-[#FFFFFF]'
            }`}
          >
            <Bell className="w-4 h-4" />
            <span>تحديثات واتساب ({notifs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
              activeTab === 'audit'
                ? 'bg-[#075E54] text-[#FFFFFF]'
                : 'text-[#075E54] hover:bg-[#FFFFFF]'
            }`}
          >
            <FileClock className="w-4 h-4" />
            <span>سجل التعديلات ({auditLogs.length})</span>
          </button>
        </div>

        {/* TAB 1: ORDERS */}
        {activeTab === 'orders' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {[
                  { key: 'all', label: `الكل (${orders.length})` },
                  { key: 'received', label: `جديد (${newOrdersCount})` },
                  { key: 'accepted', label: `المقبولة (${acceptedOrdersCount})` },
                  { key: 'preparing', label: 'قيد التجهيز' },
                  { key: 'old', label: `المكتملة (${oldOrdersCount})` },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setOrderFilter(f.key)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors ${
                      orderFilter === f.key
                        ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                        : 'bg-[#FFFFFF] text-[#075E54] border-[#DCE3E8] hover:bg-[#F0F2F5]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-bold text-[#54656F]">
                طلبات {currentStore.name} فقط
              </span>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-10 text-center space-y-1">
                <p className="text-sm font-bold text-[#075E54]">
                  لا توجد طلبات في هذا القسم حالياً
                </p>
                <p className="text-xs text-[#54656F]">
                  عند إرسال أي زبون طلباً من متجرك سيظهر هنا برقم مثل WS-1001.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((ord) => {
                  const meta = ORDER_STATUS_META[ord.status] || ORDER_STATUS_META.received;
                  const statusBadgeCls =
                    ord.status === 'delivered'
                      ? 'bg-[#E7F8EE] text-[#075E54] border-[#25D366]'
                      : ord.status === 'rejected'
                        ? 'bg-[#FEF2F2] text-[#991B1B] border-[#DC2626]/30'
                        : ord.status === 'preparing' || ord.status === 'on_the_way'
                          ? 'bg-[#FFFFFF] text-[#075E54] border-[#075E54]/30'
                          : 'bg-[#25D366]/20 text-[#075E54] border-[#25D366]/50';
                  const waCustomerUrl = buildWhatsAppUrl(
                    ord.customerPhone,
                    `مرحباً ${ord.customerName}، بخصوص طلبك #${ord.orderNumber} من ${currentStore.name}`,
                  );
                  return (
                    <div
                      key={ord.id}
                      className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-nums font-extrabold text-base text-[#075E54]">
                            #{ord.orderNumber}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-lg text-xs font-bold border ${statusBadgeCls}`}
                          >
                            {meta.label}
                          </span>
                          <span className="text-[11px] font-mono-nums text-[#54656F]">
                            {formatYemenDateTime(ord.createdAt)}
                          </span>
                        </div>
                        <span className="font-mono-nums font-extrabold text-base text-[#075E54]">
                          {formatYER(ord.total)}
                        </span>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3 text-xs bg-[#FFFFFF] rounded-xl p-3.5 border border-[#DCE3E8] text-[#075E54]">
                        <div className="space-y-1">
                          <p>
                            <span className="text-[#54656F]">الزبون: </span>
                            <strong>{ord.customerName}</strong>
                          </p>
                          <p className="font-mono-nums">
                            <span className="text-[#54656F]">الجوال: </span>
                            <strong dir="ltr">{ord.customerPhone}</strong>
                          </p>
                          <p>
                            <span className="text-[#54656F]">الموقع: </span>
                            <strong>{ord.customerAddress}</strong>
                          </p>
                        </div>
                        <div className="space-y-1">
                          <p>
                            <span className="text-[#54656F]">الدفع: </span>
                            <strong>
                              {ord.paymentMethod === 'wallet'
                                ? `${ord.walletType || 'محفظة'}${ord.paymentReference ? ` (${ord.paymentReference})` : ''}`
                                : 'كاش عند الاستلام'}
                            </strong>
                          </p>
                          {ord.paymentReceiptUrl && (
                            <a
                              href={ord.paymentReceiptUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-block text-[#075E54] font-bold underline"
                            >
                              عرض صورة إشعار الدفع
                            </a>
                          )}
                          <p className="text-[#54656F]">
                            السلع:{' '}
                            <span className="font-bold text-[#075E54]">
                              {ord.items
                                .map(
                                  (i) =>
                                    `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity}${i.unitName ? ` ${i.unitName}` : ''}`,
                                )
                                .join(' ، ')}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {ord.status !== 'delivered' && ord.status !== 'rejected' && (
                          <>
                            {ord.status === 'received' && (
                              <button
                                type="button"
                                disabled={busyOrderId === ord.id}
                                onClick={() => void handleOrderStatus(ord.id, 'accepted')}
                                className="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold transition-colors disabled:opacity-60"
                              >
                                قبول
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyOrderId === ord.id}
                              onClick={() => void handleOrderStatus(ord.id, 'preparing')}
                              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                                ord.status === 'preparing'
                                  ? 'bg-[#075E54] text-[#FFFFFF]'
                                  : 'bg-[#FFFFFF] text-[#075E54] border border-[#DCE3E8] hover:bg-[#E7F8EE]'
                              }`}
                            >
                              قيد التجهيز
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOrderStatus(ord.id, 'delivered')}
                              className="px-3.5 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold transition-colors"
                            >
                              تم التوصيل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOrderStatus(ord.id, 'rejected')}
                              className="px-3.5 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] hover:bg-[#FEF2F2] text-[#991B1B] text-xs font-bold transition-colors"
                            >
                              إلغاء
                            </button>
                          </>
                        )}

                        {ord.paymentMethod === 'wallet' && (
                          <button
                            type="button"
                            onClick={() => handleConfirmPayment(ord.id)}
                            className="px-3.5 py-2 rounded-xl bg-[#E7F8EE] border border-[#25D366]/50 text-[#075E54] text-xs font-bold flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>تأكيد استلام الحوالة</span>
                          </button>
                        )}

                        {waCustomerUrl && (
                          <a
                            href={waCustomerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1 transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>مراسلة الزبون واتساب</span>
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* NEW SECTION: MERCHANT GOODS PANEL (لوحة التاجر لإضافة البضاعة) */}
        {activeTab === 'goods' && (
          <div className="space-y-5">
            <div className="bg-[#E7F8EE] rounded-2xl border border-[#25D366]/60 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display font-extrabold text-lg text-[#075E54]">
                  لوحة التاجر لإضافة البضاعة
                </h2>
                <p className="text-xs text-[#54656F] mt-0.5 font-bold">
                  أضف الأقسام والأصناف وعدّل الأسعار من هنا — يظهر كل تعديل فوراً في التطبيق وفي بوت الواتساب بنظام الكريمي (1 - 2 - 3).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBotPreviewOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold flex items-center gap-1.5"
                >
                  <MessageCircle className="w-4 h-4 text-[#25D366]" />
                  <span>معاينة قائمة البوت</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* 1) Add New Category */}
              <form
                onSubmit={handleQuickCreateCategory}
                className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <PlusCircle className="w-5 h-5 text-[#075E54]" />
                  <h3 className="font-display font-extrabold text-base text-[#075E54]">
                    إضافة قسم جديد
                  </h3>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickCatName}
                    onChange={(e) => setQuickCatName(e.target.value)}
                    placeholder="اسم القسم (مثال: المشروبات، الألبان، السندويشات)"
                    required
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                  />
                  <button
                    type="submit"
                    disabled={savingQuickCat}
                    className="px-5 py-2.5 rounded-xl bg-[#075E54] hover:bg-[#054A42] disabled:opacity-50 text-[#FFFFFF] text-sm font-extrabold flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Plus className="w-4 h-4 text-[#25D366]" />
                    <span>{savingQuickCat ? 'جاري الحفظ...' : 'إضافة قسم'}</span>
                  </button>
                </div>
              </form>

              {/* 2) + إضافة صنف داخل قسم موجود فقط */}
              <form
                onSubmit={handleQuickAddProduct}
                className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Package className="w-5 h-5 text-[#075E54]" />
                    <h3 className="font-display font-extrabold text-base text-[#075E54]">
                      + إضافة صنف (داخل قسم موجود)
                    </h3>
                  </div>
                </div>

                {allCategories.length === 0 ? (
                  <p className="text-xs font-bold text-[#54656F] bg-[#FFFFFF] rounded-xl p-3 border border-[#DCE3E8]">
                    أضف قسماً أولاً من المربع المجاور لتتمكن من إضافة الأصناف بداخله.
                  </p>
                ) : (
                  <>
                    {error && (
                      <div role="alert" className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
                        {error}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                      <select
                        value={quickProdCatId}
                        onChange={(e) => setQuickProdCatId(e.target.value)}
                        className="px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
                      >
                        {allCategories.map((c, idx) => (
                          <option key={c.id} value={String(c.id)}>
                            {idx + 1}. {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        ref={addProdInputRef}
                        type="text"
                        value={quickProdName}
                        onChange={(e) => setQuickProdName(e.target.value)}
                        placeholder="اسم الصنف"
                        className="px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                      />
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={quickProdPrice}
                        onChange={(e) => setQuickProdPrice(e.target.value)}
                        placeholder="السعر (اختياري)"
                        className="px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm font-mono-nums font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                      />
                      <select
                        value={quickProdUnitId}
                        onChange={(e) => setQuickProdUnitId(e.target.value)}
                        aria-label="الوحدة (اختيارية)"
                        className="px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm font-extrabold text-[#075E54] focus:outline-none focus:border-[#25D366]"
                      >
                        <option value="">حبة (افتراضي)</option>
                        {units.map((u) => (
                          <option key={u.id} value={String(u.id)}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={quickProdImageUrl}
                        onChange={(e) => setQuickProdImageUrl(e.target.value)}
                        placeholder="رابط صورة (اختياري)"
                        className="px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums font-semibold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                      />
                      <input
                        type="text"
                        value={quickProdDesc}
                        onChange={(e) => setQuickProdDesc(e.target.value)}
                        placeholder="وصف الصنف (اختياري)"
                        className="px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm font-medium text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-sm font-extrabold flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{savingQuickProd ? 'جاري الحفظ...' : '+ إضافة صنف'}</span>
                    </button>
                  </>
                )}
              </form>
            </div>

            {/* 3) Kuraimi-Numbered Categories & Items List */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-extrabold text-base text-[#075E54]">
                  القائمة المرقمة (نظام الكريمي: 1 - 2 - 3 للأقسام والأصناف)
                </h3>
                <span className="text-xs font-bold text-[#54656F]">
                  {allCategories.length} قسم · {products.length} صنف
                </span>
              </div>

              {allCategories.length === 0 && products.length === 0 ? (
                <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center space-y-1">
                  <p className="text-sm font-bold text-[#075E54]">
                    لا توجد أقسام أو أصناف مضافة بعد
                  </p>
                  <p className="text-xs text-[#54656F]">
                    ابدأ بإضافة قسم جديد من الأعلى ثم أضف الأصناف وأسعارها.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {allCategories.map((cat, catIdx) => {
                    const catProds = products.filter((p) => p.categoryId === cat.id);
                    return (
                      <div
                        key={cat.id}
                        className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] overflow-hidden"
                      >
                        <div className="bg-[#075E54] text-[#FFFFFF] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-lg bg-[#25D366] text-[#054640] font-mono-nums font-extrabold text-sm flex items-center justify-center shrink-0">
                              {catIdx + 1}
                            </span>
                            <span className="font-display font-extrabold text-sm sm:text-base">
                              {cat.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setQuickProdCatId(String(cat.id));
                                addProdInputRef.current?.focus();
                                addProdInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>+ إضافة صنف</span>
                            </button>
                            <span className="text-xs font-mono-nums font-bold text-[#FFFFFF]/85">
                              {catProds.length} صنف
                            </span>
                          </div>
                        </div>

                        {catProds.length === 0 ? (
                          <div className="p-4 text-xs font-bold text-[#54656F] bg-[#FFFFFF]">
                            لا توجد أصناف داخل هذا القسم بعد — اضغط &quot;+ إضافة صنف&quot; لإضافة أول صنف هنا.
                          </div>
                        ) : (
                          <div className="divide-y divide-[#DCE3E8] bg-[#FFFFFF]">
                            {catProds.map((prod, prodIdx) => {
                              const draftVal =
                                priceDrafts[prod.id] ?? (prod.price > 0 ? String(prod.price) : '');
                              const isConfirming = confirmDeleteProdId === prod.id;
                              const isEditingThis = editingGoodsProdId === prod.id;
                              return (
                                <div key={prod.id} className="p-3.5 sm:px-4 space-y-3">
                                  <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span className="w-7 h-7 rounded-lg bg-[#E7F8EE] border border-[#25D366]/50 text-[#075E54] font-mono-nums font-extrabold text-xs flex items-center justify-center shrink-0">
                                        {prodIdx + 1}
                                      </span>
                                      {(prod.thumbUrl || prod.imageUrl) && (
                                        <img
                                          src={prod.thumbUrl || prod.imageUrl}
                                          alt={prod.name}
                                          loading="lazy"
                                          className="w-10 h-10 rounded-lg object-cover border border-[#DCE3E8] shrink-0"
                                        />
                                      )}
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <p className="font-bold text-sm text-[#075E54] truncate">
                                            {prod.name}
                                          </p>
                                          {!prod.isActive && (
                                            <span className="px-2 py-0.5 rounded-md bg-[#F0F2F5] border border-[#DCE3E8] text-[10px] font-extrabold text-[#54656F]">
                                              مخفي عن الزبون
                                            </span>
                                          )}
                                        </div>
                                        <p className="text-xs font-mono-nums font-bold text-[#54656F]">
                                          السعر:{' '}
                                          {prod.price > 0
                                            ? `${formatYER(prod.price)} / ${prod.unitName || 'حبة'}`
                                            : 'بدون سعر'}
                                        </p>
                                        {prod.description && (
                                          <p className="text-[11px] text-[#54656F] truncate max-w-xs">
                                            {prod.description}
                                          </p>
                                        )}
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#54656F] font-mono-nums mt-0.5">
                                          <span className="inline-flex items-center gap-1">
                                            <Star className="w-3.5 h-3.5 text-[#25D366] fill-[#25D366]" />
                                            <strong className="text-[#075E54]">
                                              {Number(prod.ratingAvg || 0).toFixed(1)}
                                            </strong>
                                            <span>({prod.ratingCount || 0} تقييم)</span>
                                          </span>
                                          <span>·</span>
                                          <span>المبيعات: {prod.salesCount || 0}</span>
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                      {/* Quick Price Edit */}
                                      <input
                                        type="number"
                                        min="1"
                                        step="1"
                                        value={draftVal}
                                        onChange={(e) =>
                                          setPriceDrafts((prev) => ({
                                            ...prev,
                                            [prod.id]: e.target.value,
                                          }))
                                        }
                                        aria-label={`سعر ${prod.name}`}
                                        className="w-28 px-3 py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-sm font-mono-nums font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
                                      />
                                      <button
                                        type="button"
                                        disabled={savingQuickPriceId === prod.id}
                                        onClick={() => handleQuickSavePrice(prod.id)}
                                        className="px-3 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] disabled:opacity-50 text-[#054640] text-xs font-extrabold flex items-center gap-1"
                                      >
                                        <Save className="w-3.5 h-3.5" />
                                        <span>
                                          {savingQuickPriceId === prod.id ? 'حفظ...' : 'تعديل السعر'}
                                        </span>
                                      </button>

                                      {/* Edit button */}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          isEditingThis
                                            ? setEditingGoodsProdId(null)
                                            : startEditGoodsProduct(prod)
                                        }
                                        className="px-3 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold flex items-center gap-1"
                                      >
                                        <Edit3 className="w-3.5 h-3.5 text-[#25D366]" />
                                        <span>تعديل</span>
                                      </button>

                                      {/* Hide / Show toggle button */}
                                      <button
                                        type="button"
                                        disabled={togglingActiveId === prod.id}
                                        onClick={() => handleToggleProductActive(prod)}
                                        className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1 ${
                                          prod.isActive
                                            ? 'bg-[#F0F2F5] hover:bg-[#E7F8EE] border-[#DCE3E8] text-[#075E54]'
                                            : 'bg-[#E7F8EE] hover:bg-[#25D366] border-[#25D366] text-[#075E54]'
                                        }`}
                                      >
                                        {prod.isActive ? (
                                          <>
                                            <EyeOff className="w-3.5 h-3.5" />
                                            <span>{togglingActiveId === prod.id ? '...' : 'إخفاء'}</span>
                                          </>
                                        ) : (
                                          <>
                                            <Eye className="w-3.5 h-3.5" />
                                            <span>{togglingActiveId === prod.id ? '...' : 'إظهار'}</span>
                                          </>
                                        )}
                                      </button>

                                      {/* Delete button with inline confirmation */}
                                      {isConfirming ? (
                                        <div className="flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            disabled={deletingProdId === prod.id}
                                            onClick={() => handleQuickDeleteProduct(prod.id)}
                                            className="px-3 py-2 rounded-xl bg-[#991B1B] text-[#FFFFFF] text-xs font-bold"
                                          >
                                            {deletingProdId === prod.id ? 'جاري الحذف...' : 'تأكيد الحذف'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteProdId(null)}
                                            className="px-2.5 py-2 rounded-xl bg-[#F0F2F5] text-[#075E54] text-xs font-bold border border-[#DCE3E8]"
                                          >
                                            إلغاء
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteProdId(prod.id)}
                                          className="px-3 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DCE3E8] text-[#991B1B] text-xs font-bold flex items-center gap-1"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          <span>حذف</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  {isEditingThis && (
                                    <form
                                      onSubmit={handleSaveGoodsProductEdit}
                                      className="p-4 rounded-xl bg-[#F0F2F5] border border-[#25D366] space-y-3"
                                    >
                                      <div className="flex items-center justify-between">
                                        <span className="text-xs font-extrabold text-[#075E54]">
                                          تعديل الصنف — {prod.name}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setEditingGoodsProdId(null)}
                                          className="p-1 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                      {error && (
                                        <div role="alert" className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
                                          {error}
                                        </div>
                                      )}
                                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                        <input
                                          type="text"
                                          value={editGoodsForm.name}
                                          onChange={(e) =>
                                            setEditGoodsForm((f) => ({ ...f, name: e.target.value }))
                                          }
                                          placeholder="اسم الصنف"
                                          className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54]"
                                        />
                                        <input
                                          type="number"
                                          min="0"
                                          step="1"
                                          value={editGoodsForm.price}
                                          onChange={(e) =>
                                            setEditGoodsForm((f) => ({ ...f, price: e.target.value }))
                                          }
                                          placeholder="السعر (اختياري)"
                                          className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums font-bold text-[#075E54]"
                                        />
                                        <select
                                          value={editGoodsForm.unitId}
                                          onChange={(e) =>
                                            setEditGoodsForm((f) => ({ ...f, unitId: e.target.value }))
                                          }
                                          aria-label="الوحدة (اختيارية)"
                                          className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54]"
                                        >
                                          <option value="">حبة (افتراضي)</option>
                                          {units.map((u) => (
                                            <option key={u.id} value={String(u.id)}>
                                              {u.name}
                                            </option>
                                          ))}
                                        </select>
                                        <input
                                          type="text"
                                          dir="ltr"
                                          value={editGoodsForm.imageUrl}
                                          onChange={(e) =>
                                            setEditGoodsForm((f) => ({ ...f, imageUrl: e.target.value }))
                                          }
                                          placeholder="رابط صورة (اختياري)"
                                          className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums text-[#075E54]"
                                        />
                                        <input
                                          type="text"
                                          value={editGoodsForm.description}
                                          onChange={(e) =>
                                            setEditGoodsForm((f) => ({
                                              ...f,
                                              description: e.target.value,
                                            }))
                                          }
                                          placeholder="وصف الصنف (اختياري)"
                                          className="px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs text-[#075E54]"
                                        />
                                      </div>
                                      <div className="flex justify-end gap-2">
                                        <button
                                          type="button"
                                          onClick={() => setEditingGoodsProdId(null)}
                                          className="px-4 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54]"
                                        >
                                          إلغاء
                                        </button>
                                        <button
                                          type="submit"
                                          className="px-5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold"
                                        >
                                          {savingGoodsEdit ? 'جاري الحفظ...' : 'حفظ التعديل'}
                                        </button>
                                      </div>
                                    </form>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: 3-LEVEL CATALOG (SECTION -> PRODUCT GROUP -> PRODUCT) */}
        {activeTab === 'catalog' && (
          <CatalogHierarchyManager
            storeId={currentStore.id}
            storeName={currentStore.name}
            categories={allCategories}
            products={products}
            onRefresh={() => loadOverview(currentStore.id, true)}
            onToast={showToast}
          />
        )}

        {/* CLICKABLE MERCHANT CATEGORIES VIEW (this store only) */}
        {activeTab === 'categories_view' && (
          <MerchantCatalogQuickViews
            key="merchant-cats"
            mode="categories"
            storeId={currentStore.id}
            storeName={currentStore.name}
            categories={allCategories}
            products={products}
            units={units}
            attributes={attributes}
            onBack={() => setActiveTab('orders')}
            onOpenCategoryItems={(catId) => {
              setQuickItemsCatFilter(catId);
              setQuickViewCameFromCats(true);
              setActiveTab('items_view');
            }}
            onRefresh={() => loadOverview(currentStore.id, true)}
            onToast={showToast}
          />
        )}

        {/* CLICKABLE MERCHANT ITEMS VIEW (this store only) */}
        {activeTab === 'items_view' && (
          <MerchantCatalogQuickViews
            key={`merchant-items-${quickItemsCatFilter ?? 'all'}`}
            mode="items"
            storeId={currentStore.id}
            storeName={currentStore.name}
            categories={allCategories}
            products={products}
            units={units}
            attributes={attributes}
            initialCategoryFilter={quickItemsCatFilter}
            onBack={() => {
              if (quickViewCameFromCats) {
                setQuickViewCameFromCats(false);
                setQuickItemsCatFilter(null);
                setActiveTab('categories_view');
              } else {
                setActiveTab('orders');
              }
            }}
            onOpenCategoryItems={(catId) => setQuickItemsCatFilter(catId)}
            onRefresh={() => loadOverview(currentStore.id, true)}
            onToast={showToast}
          />
        )}

        {/* TAB: DISCOUNT CODES & REFERRAL CODE */}
        {activeTab === 'coupons' && (
          <div className="space-y-4">
            <div className="bg-[#F0FDF4] rounded-3xl border-2 border-[#128C7E] p-5 space-y-3">
              <h2 className="font-display font-extrabold text-base text-[#075E54]">
                كود الإحالة الخاص بمتجرك
              </h2>
              <p className="text-xs text-[#111111]/75">
                شارك هذا الكود أو الرابط مع عملائك لنشر متجرك ومتابعة الإحالات والطلبات.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-4 py-2.5 rounded-xl bg-white border border-[#128C7E]/40 font-mono-nums font-extrabold text-sm text-[#111111]">
                  {referralCode}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(referralCode);
                    showToast('تم نسخ كود الإحالة ✅');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#128C7E] text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ الكود</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(referralUrl);
                    showToast('تم نسخ رابط الإحالة ✅');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#111111] text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>نسخ رابط الإحالة</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={handleCreateCoupon}
              className="bg-white rounded-3xl border border-black/15 p-5 space-y-3"
            >
              <h2 className="font-display font-extrabold text-base">إنشاء كود خصم جديد</h2>
              <div className="grid sm:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="text"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  placeholder="مثال: SAVE10"
                  className="px-3.5 py-2.5 rounded-xl bg-white border border-black/20 font-mono-nums font-bold"
                  required
                />
                <select
                  value={couponType}
                  onChange={(e) => setCouponType(e.target.value as 'fixed' | 'percent')}
                  className="px-3.5 py-2.5 rounded-xl bg-white border border-black/20 font-bold"
                >
                  <option value="fixed">مبلغ ثابت (ريال يمني)</option>
                  <option value="percent">نسبة مئوية (%)</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={couponValue}
                  onChange={(e) => setCouponValue(e.target.value)}
                  placeholder={couponType === 'percent' ? 'النسبة %' : 'القيمة (ريال يمني)'}
                  className="px-3.5 py-2.5 rounded-xl bg-white border border-black/20 font-mono-nums font-bold"
                  required
                />
                <input
                  type="number"
                  min={0}
                  value={couponMinOrder}
                  onChange={(e) => setCouponMinOrder(e.target.value)}
                  placeholder="الحد الأدنى للطلب"
                  className="px-3.5 py-2.5 rounded-xl bg-white border border-black/20 font-mono-nums font-bold"
                />
              </div>
              <button
                type="submit"
                disabled={savingCoupon}
                className="px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#128C7E] hover:text-white text-[#111111] text-xs font-extrabold transition"
              >
                {savingCoupon ? 'جاري الإنشاء...' : '+ إضافة كود خصم'}
              </button>
            </form>

            <div className="bg-white rounded-3xl border border-black/15 p-5 space-y-2.5">
              <h3 className="font-display font-bold text-sm">أكواد الخصم في متجرك</h3>
              {coupons.length === 0 ? (
                <p className="text-xs text-[#111111]/60 py-4 text-center">لا توجد أكواد خصم بعد</p>
              ) : (
                coupons.map((c) => (
                  <div
                    key={c.id}
                    className="p-3.5 rounded-2xl bg-[#F0FDF4] border border-[#128C7E]/20 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-mono-nums font-extrabold text-sm text-[#075E54]">{c.code}</p>
                      <p className="text-[#111111]/75">
                        الخصم:{' '}
                        {c.discountType === 'percent'
                          ? `${Number(c.discountValue)}%`
                          : formatYER(c.discountValue)}{' '}
                        • الاستخدام: {c.usageCount} / {c.maxUsage}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleCoupon(c)}
                        className={`px-3 py-1.5 rounded-lg font-bold ${
                          c.isActive
                            ? 'bg-[#25D366] text-[#111111]'
                            : 'bg-white border border-black/20 text-[#111111]'
                        }`}
                      >
                        {c.isActive ? 'مفعل' : 'موقوف'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCoupon(c.id)}
                        className="p-1.5 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B]"
                        aria-label="حذف كود الخصم"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 3: STORE INFO, CHANNELS, SOCIALS & 7 WALLETS */}
        {activeTab === 'settings' && (
          <form onSubmit={handleSaveSettings} className="space-y-5">
            {/* Method 1 & Method 2 Dual Channel Control */}
            <div className="bg-[#FFFFFF] rounded-3xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display font-extrabold text-base text-[#075E54]">
                  تشغيل قنوات استقبال الطلبات (معاً أو كل واحدة لحالها)
                </h2>
                <span className="text-xs font-bold text-[#54656F]">
                  التوصيل عن طريق المتجر مباشرة
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void handleInstantChannelToggle('bot')}
                  className={`p-4 rounded-2xl border-2 text-right flex items-center justify-between gap-3 transition-colors ${
                    setForm.botEnabled
                      ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
                      : 'bg-[#F0F2F5] border-[#DCE3E8] text-[#54656F]'
                  }`}
                >
                  <div>
                    <p className="font-display font-extrabold text-sm">
                      تفعيل بوت المواقع
                    </p>
                    <p className="text-[11px] font-bold mt-0.5">
                      واتساب + انستقرام + فيسبوك (رد تلقائي ذكي)
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-xl text-xs font-extrabold shrink-0 ${
                      setForm.botEnabled
                        ? 'bg-[#25D366] text-[#054640]'
                        : 'bg-[#FFFFFF] border border-[#DCE3E8] text-[#54656F]'
                    }`}
                  >
                    {setForm.botEnabled ? 'مفعل' : 'متوقف'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleInstantChannelToggle('app')}
                  className={`p-4 rounded-2xl border-2 text-right flex items-center justify-between gap-3 transition-colors ${
                    setForm.appEnabled
                      ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
                      : 'bg-[#F0F2F5] border-[#DCE3E8] text-[#54656F]'
                  }`}
                >
                  <div>
                    <p className="font-display font-extrabold text-sm">
                      تفعيل صفحة البرنامج
                    </p>
                    <p className="text-[11px] font-bold mt-0.5">
                      الرابط المباشر للمتجر داخل سنوكيتا
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-xl text-xs font-extrabold shrink-0 ${
                      setForm.appEnabled
                        ? 'bg-[#25D366] text-[#054640]'
                        : 'bg-[#FFFFFF] border border-[#DCE3E8] text-[#54656F]'
                    }`}
                  >
                    {setForm.appEnabled ? 'مفعل' : 'متوقف'}
                  </span>
                </button>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F0F2F5] border border-[#DCE3E8] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <p className="font-extrabold text-[#075E54]">رابط صفحة متجرك في البرنامج:</p>
                  <p className="font-mono-nums text-[#54656F] truncate" dir="ltr">
                    {`${window.location.origin}/store/${currentStore.slug || currentStore.storeCode}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/store/${currentStore.slug || currentStore.storeCode}`;
                    void navigator.clipboard?.writeText(url);
                    showToast('تم نسخ رابط صفحة المتجر');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] font-bold shrink-0"
                >
                  نسخ الرابط
                </button>
              </div>
            </div>

            <div className="bg-[#FFFFFF] rounded-3xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display font-extrabold text-base text-[#075E54]">
                  بيانات المتجر والموقع وأوقات العمل
                </h2>
                <button
                  type="button"
                  onClick={handleInstantOpenToggle}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold ${
                    setForm.isOpen
                      ? 'bg-[#25D366] text-[#054640]'
                      : 'bg-[#F0F2F5] border border-[#DCE3E8] text-[#54656F]'
                  }`}
                >
                  {setForm.isOpen ? 'المتجر مفتوح للطلبات (اضغط للإغلاق)' : 'المتجر مغلق الآن (اضغط للفتح)'}
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 text-sm text-[#075E54]">
                <div>
                  <label className="block text-xs font-bold mb-1">اسم المتجر</label>
                  <input
                    type="text"
                    value={setForm.name}
                    onChange={(e) => setSetForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold focus:outline-none focus:border-[#25D366]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">رقم الهاتف</label>
                  <input
                    type="tel"
                    value={setForm.phone}
                    onChange={(e) => setSetForm((p) => ({ ...p, phone: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold focus:outline-none focus:border-[#25D366]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">رقم واتساب استقبال الطلبات</label>
                  <input
                    type="tel"
                    value={setForm.whatsapp}
                    onChange={(e) => setSetForm((p) => ({ ...p, whatsapp: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold focus:outline-none focus:border-[#25D366]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">عنوان المتجر</label>
                  <input
                    type="text"
                    value={setForm.address}
                    onChange={(e) => setSetForm((p) => ({ ...p, address: e.target.value }))}
                    placeholder="المدينة - الشارع"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold focus:outline-none focus:border-[#25D366]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">رابط موقع المحل (Google Maps)</label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={setForm.locationUrl}
                      onChange={(e) => setSetForm((p) => ({ ...p, locationUrl: e.target.value }))}
                      placeholder="https://maps.google.com/..."
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums focus:outline-none focus:border-[#25D366]"
                    />
                    <button
                      type="button"
                      disabled={locatingGps}
                      onClick={handleCaptureStoreGps}
                      className="px-3 py-2 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{locatingGps ? 'جاري...' : 'موقعي GPS'}</span>
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold mb-1">يفتح الساعة</label>
                    <input
                      type="text"
                      value={setForm.openingTime}
                      onChange={(e) => setSetForm((p) => ({ ...p, openingTime: e.target.value }))}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold focus:outline-none focus:border-[#25D366]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1">يغلق الساعة</label>
                    <input
                      type="text"
                      value={setForm.closingTime}
                      onChange={(e) => setSetForm((p) => ({ ...p, closingTime: e.target.value }))}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold focus:outline-none focus:border-[#25D366]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">رسوم التوصيل (ريال يمني)</label>
                  <input
                    type="number"
                    min={0}
                    value={setForm.deliveryFee}
                    onChange={(e) => setSetForm((p) => ({ ...p, deliveryFee: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold focus:outline-none focus:border-[#25D366]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">الحد الأدنى للطلب (ريال يمني)</label>
                  <input
                    type="number"
                    min={0}
                    value={setForm.minOrder}
                    onChange={(e) => setSetForm((p) => ({ ...p, minOrder: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold focus:outline-none focus:border-[#25D366]"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-[#DCE3E8] space-y-3">
                <p className="text-xs font-extrabold text-[#075E54]">
                  ربط صفحات التواصل الاجتماعي (انستقرام / فيسبوك / تيك توك — خاصة بلوحة التاجر)
                </p>
                <div className="grid sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-bold mb-1 text-[#075E54]">رابط صفحة انستقرام</label>
                    <input
                      type="url"
                      value={setForm.instagram}
                      onChange={(e) => setSetForm((p) => ({ ...p, instagram: e.target.value }))}
                      placeholder="https://instagram.com/..."
                      className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54] focus:outline-none focus:border-[#25D366]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1 text-[#075E54]">رابط صفحة فيسبوك</label>
                    <input
                      type="url"
                      value={setForm.facebook}
                      onChange={(e) => setSetForm((p) => ({ ...p, facebook: e.target.value }))}
                      placeholder="https://facebook.com/..."
                      className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54] focus:outline-none focus:border-[#25D366]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1 text-[#075E54]">رابط تيك توك</label>
                    <input
                      type="url"
                      value={setForm.tiktok}
                      onChange={(e) => setSetForm((p) => ({ ...p, tiktok: e.target.value }))}
                      placeholder="https://tiktok.com/@..."
                      className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54] focus:outline-none focus:border-[#25D366]"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="bg-[#FFFFFF] rounded-3xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
              <h2 className="font-display font-extrabold text-base text-[#075E54]">
                أرقام المحافظ والحوالات المعتمدة للدفع
              </h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs text-[#075E54]">
                {PAYMENT_METHODS.filter((m) => m.isWallet).map((pm) => (
                  <div key={pm.id}>
                    <label className="block font-bold mb-1">{pm.label}</label>
                    <input
                      type="text"
                      value={setForm.walletNumbersJson[pm.id] || ''}
                      onChange={(e) =>
                        setSetForm((p) => ({
                          ...p,
                          walletNumbersJson: {
                            ...p.walletNumbersJson,
                            [pm.id]: e.target.value,
                          },
                        }))
                      }
                      placeholder={pm.walletFieldHint}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold focus:outline-none focus:border-[#25D366]"
                    />
                  </div>
                ))}
              </div>

              {error && (
                <div role="alert" className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="px-6 py-3.5 rounded-2xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] font-display font-bold text-sm flex items-center gap-2 transition-colors"
              >
                <Save className="w-4 h-4 text-[#25D366]" />
                <span>{savingSettings ? 'جاري الحفظ...' : 'حفظ ومزامنة المتجر والبوت فوراً'}</span>
              </button>
            </div>
          </form>
        )}

        {/* TAB 5: WHATSAPP AUTO-SYNC & NOTIFICATIONS */}
        {activeTab === 'notifications' && (
          <div className="bg-white rounded-3xl border border-black/15 p-5 space-y-3">
            <h2 className="font-display font-extrabold text-base">
              سجل التحديثات التلقائية لواتساب التاجر
            </h2>
            {notifs.length === 0 ? (
              <p className="text-sm text-[#111111]/60 text-center py-6">لا توجد تحديثات بعد</p>
            ) : (
              <div className="space-y-2">
                {notifs.map((n) => (
                  <div
                    key={n.id}
                    className="p-3.5 rounded-2xl bg-[#F0FDF4] border border-[#128C7E]/15 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#075E54]">{n.title}</span>
                      <span className="font-mono-nums text-[#111111]/55">
                        {n.channel === 'whatsapp' ? 'واتساب' : n.channel.toUpperCase()} •{' '}
                        {formatYemenDateTime(n.createdAt)} (اليمن)
                      </span>
                    </div>
                    <p className="text-[#111111]/80 whitespace-pre-wrap">{n.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {/* TAB 6: STORE AUDIT LOGS */}
        {activeTab === 'audit' && (
          <div className="bg-white rounded-3xl border border-black/15 p-5 space-y-3">
            <h2 className="font-display font-extrabold text-base">
              سجل التعديلات (مين عدّل، متى، ايش عدّل)
            </h2>
            {auditLogs.length === 0 ? (
              <p className="text-sm text-[#111111]/60 text-center py-6">لا توجد تعديلات مسجلة بعد</p>
            ) : (
              <div className="space-y-2 max-h-[500px] overflow-y-auto">
                {auditLogs.map((log) => {
                  const roleAr =
                    log.actorRole === 'owner'
                      ? 'صاحب المتجر'
                      : log.actorRole === 'super_admin'
                          ? 'الأدمن الرئيسي'
                          : 'التاجر';
                  return (
                    <div
                      key={log.id}
                      className="p-3.5 rounded-xl bg-[#F0FDF4] border border-[#128C7E]/15 space-y-1 text-xs"
                    >
                      <p className="font-bold text-[#111111]">
                        ايش عدّل: <span className="text-[#075E54]">{log.details}</span>
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#111111]/65">
                        <span>
                          مين عدّل: <strong>{log.actorIdentifier}</strong> ({roleAr})
                        </span>
                        <span className="font-mono-nums">
                          متى: {formatYemenDateTime(log.createdAt)} (اليمن)
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      <BotSimulatorDrawer
        open={botPreviewOpen}
        storeIdentifier={currentStore.storeCode}
        storeName={currentStore.name}
        onClose={() => setBotPreviewOpen(false)}
        onTrackOrder={(num) => onNavigate(`/track/${num}`)}
      />

      {showWaConnect && (
        <div
          className="fixed inset-0 z-50 bg-[#075E54]/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowWaConnect(false)}
        >
          <div
            className="w-full max-w-lg bg-white text-[#111111] rounded-3xl border-2 border-[#128C7E] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#075E54] text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 className="w-5 h-5 text-[#25D366]" />
                <h2 className="font-display font-extrabold text-base">ربط واتسابي</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowWaConnect(false)}
                className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <p className="text-xs text-[#111111]/75 leading-relaxed">
                اربط رقم واتساب متجرك الخاص ليصل كل زبون إلى أقسام ومنتجات متجرك فقط بتحية:{' '}
                <strong className="text-[#075E54]">
                  أهلاً بك في {waConnectStoreName.trim() || currentStore.name}
                </strong>
                ، مع وصول إشعارات الطلبات الفورية لنفس رقمك.
              </p>

              <form onSubmit={handleConnectWhatsApp} className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-xs font-extrabold text-[#111111]">
                    رقم الواتساب (يمني يبدأ بـ 7)
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    value={waConnectPhone}
                    onChange={(e) => setWaConnectPhone(e.target.value)}
                    placeholder="771303316"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-black/25 text-sm font-mono-nums font-bold text-right"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-extrabold text-[#111111]">
                    اسم المتجر
                  </label>
                  <input
                    type="text"
                    value={waConnectStoreName}
                    onChange={(e) => setWaConnectStoreName(e.target.value)}
                    placeholder="اكتب اسم متجرك"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-black/25 text-sm font-bold"
                    required
                  />
                </div>

                {waConnectError && (
                  <div className="p-3 rounded-xl bg-[#111111] text-white text-xs font-bold">
                    {waConnectError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={waConnecting}
                  className="w-full py-3 rounded-xl bg-[#25D366] hover:bg-[#128C7E] hover:text-white text-[#111111] text-sm font-extrabold transition"
                >
                  {waConnecting
                    ? 'جاري توليد كود الربط ورابط Webhook...'
                    : waConnectResult
                      ? 'تحديث ربط الواتساب'
                      : 'ربط رقم واتسابي وتوليد الكود'}
                </button>
              </form>

              {waConnectResult && (
                <div className="bg-[#F0FDF4] rounded-2xl border-2 border-[#128C7E] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[#075E54] text-xs font-extrabold">
                    <CheckCircle2 className="w-4 h-4 text-[#128C7E]" />
                    <span>
                      متجرك جاهز على الرقم{' '}
                      <span className="font-mono-nums" dir="ltr">
                        {waConnectResult.whatsappPhone}
                      </span>
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-[#075E54]">
                      كود الربط الخاص بمتجرك
                    </label>
                    <div className="flex items-center gap-2">
                      <div className="flex-1 px-3 py-2.5 rounded-xl bg-white border border-[#128C7E]/40 font-mono-nums font-extrabold text-sm text-[#111111]">
                        {waConnectResult.linkCode}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(waConnectResult.linkCode);
                          showToast('تم نسخ كود الربط ✅');
                        }}
                        className="px-3.5 py-2.5 rounded-xl bg-[#128C7E] hover:bg-[#075E54] text-white text-xs font-bold flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>نسخ الكود</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-[#075E54]">
                      رابط Webhook الخاص بمتجرك
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        dir="ltr"
                        value={waConnectResult.webhookUrl}
                        className="flex-1 px-3 py-2.5 rounded-xl bg-white border border-[#128C7E]/40 font-mono-nums text-[11px] font-bold text-[#111111]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(waConnectResult.webhookUrl);
                          showToast('تم نسخ رابط Webhook الخاص بمتجرك ✅');
                        }}
                        className="px-3.5 py-2.5 rounded-xl bg-[#111111] text-white text-xs font-bold flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#25D366]" />
                        <span>نسخ الرابط</span>
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-[#111111]/70 leading-relaxed">
                    ضع رابط Webhook هذا في مزوّد واتساب (Meta Cloud API أو UltraMsg). أي رسالة تصل
                    إلى رقمك ترد تلقائياً بأقسام متجرك فقط مع القوائم:{' '}
                    <strong>[🏠 الرئيسية] [🔙 رجوع] [🛒 السلة]</strong>.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
