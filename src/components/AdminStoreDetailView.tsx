import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FolderPlus,
  Package,
  Plus,
  Save,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { STORE_TYPES, formatYER, formatYemenDateTime } from '../shared/catalogData.ts';

export interface AdminDetailOrder {
  id: number;
  storeId?: number;
  storeName?: string;
  storeCode?: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  items?: Array<{ name: string; quantity: number; price: number }>;
  subtotal?: number;
  deliveryFee?: number;
  discount?: number;
  total: number;
  status: string;
  paymentMethod?: string;
  paymentStatus: string;
  walletType?: string;
  paymentReference?: string;
  paymentReceiptUrl?: string;
  createdAt: string;
}

interface StoreCategory {
  id: number;
  name: string;
  emoji: string;
  parentId?: number | null;
  level?: number;
}

interface StoreProduct {
  id: number;
  categoryId: number;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  isActive: boolean;
  ratingAvg?: number;
  ratingCount?: number;
  salesCount?: number;
}

interface StoreOverviewPayload {
  store: {
    id: number;
    storeCode: string;
    name: string;
    storeType: string;
    ownerPhone: string;
    whatsapp: string;
    isOpen: boolean;
    status: 'active' | 'pending' | 'suspended';
    emergencyLocked?: boolean;
  };
  categories: StoreCategory[];
  products: StoreProduct[];
  orders: AdminDetailOrder[];
}

interface AdminStoreDetailViewProps {
  storeId: number;
  onBack: () => void;
  onOpenStorefront: (storeCode: string) => void;
  onOpenOrder: (order: AdminDetailOrder) => void;
  onShowToast: (msg: string, variant?: 'approve' | 'reject') => void;
  onDataChanged: () => void;
  onOrderDecision: (
    storeId: number,
    orderId: number,
    status: 'accepted' | 'rejected' | 'preparing' | 'on_the_way' | 'delivered',
  ) => Promise<void>;
  busyKey: string;
}

function orderStatusLabelAr(status: string): string {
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

export const AdminStoreDetailView: React.FC<AdminStoreDetailViewProps> = ({
  storeId,
  onBack,
  onOpenStorefront,
  onOpenOrder,
  onShowToast,
  onDataChanged,
  onOrderDecision,
  busyKey,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [storeCode, setStoreCode] = useState('');
  const [categories, setCategories] = useState<StoreCategory[]>([]);
  const [products, setProducts] = useState<StoreProduct[]>([]);
  const [orders, setOrders] = useState<AdminDetailOrder[]>([]);

  // Editable store fields
  const [name, setName] = useState('');
  const [storeType, setStoreType] = useState('restaurant');
  const [sectorOptions, setSectorOptions] = useState<
    Array<{ key: string; label: string; emoji: string }>
  >(() => STORE_TYPES.map((t) => ({ key: t.key, label: t.label, emoji: t.emoji })));
  const [ownerPhone, setOwnerPhone] = useState('');
  const [isOpen, setIsOpen] = useState(true);
  const [status, setStatus] = useState<'active' | 'pending' | 'suspended'>('active');
  const [savingStore, setSavingStore] = useState(false);

  // Category controls
  const [newCatName, setNewCatName] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<number | null>(null);

  // Product controls
  const [newProdCatId, setNewProdCatId] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdDesc, setNewProdDesc] = useState('');
  const [addingProd, setAddingProd] = useState(false);
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [editingProdId, setEditingProdId] = useState<number | null>(null);
  const [editProdForm, setEditProdForm] = useState({ name: '', description: '', price: '' });
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<number | null>(null);
  const [busyItemKey, setBusyItemKey] = useState('');

  const loadStore = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/overview`, { cache: 'no-store' });
      const json = (await res.json().catch(() => ({}))) as StoreOverviewPayload & { error?: string };
      if (!res.ok || !json.store) {
        setError(json.error || 'تعذر تحميل بيانات المتجر حالياً');
        return;
      }

      const st = json.store;
      setStoreCode(st.storeCode || '');
      if (!silent) {
        setName(st.name || '');
        setStoreType(st.storeType || 'restaurant');
        setOwnerPhone(st.ownerPhone || st.whatsapp || '');
        setIsOpen(Boolean(st.isOpen));
        setStatus(st.status || 'active');
      }

      const nextCats = Array.isArray(json.categories) ? json.categories : [];
      const nextProds = Array.isArray(json.products) ? json.products : [];
      const nextOrders = Array.isArray(json.orders) ? json.orders : [];

      setCategories(nextCats);
      setProducts(nextProds);
      setOrders(
        nextOrders.map((o) => ({
          ...o,
          storeId: st.id,
          storeName: st.name,
          storeCode: st.storeCode,
        })),
      );
      setNewProdCatId((prev) =>
        prev && nextCats.some((c) => String(c.id) === prev)
          ? prev
          : nextCats[0]
            ? String(nextCats[0].id)
            : '',
      );

      const drafts: Record<number, string> = {};
      nextProds.forEach((p) => {
        drafts[p.id] = p.price > 0 ? String(p.price) : '';
      });
      setPriceDrafts(drafts);
    } catch {
      if (!silent) setError('تعذر الاتصال بالخادم حالياً');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadStore(false);
    fetch('/api/sectors', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { sectors?: Array<{ key: string; label: string; emoji: string }> } | null) => {
        if (Array.isArray(data?.sectors) && data.sectors.length > 0) {
          setSectorOptions(data.sectors);
        }
      })
      .catch(() => {});
  }, [loadStore]);

  const broadcastSync = () => {
    try {
      localStorage.setItem('suhail_storefront_sync', String(Date.now()));
    } catch {
      // ignore
    }
    onDataChanged();
  };

  const handleSaveStoreInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('يرجى كتابة اسم المتجر');
      return;
    }
    setSavingStore(true);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          storeType,
          ownerPhone: ownerPhone.trim(),
          whatsapp: ownerPhone.trim(),
          isOpen,
          status,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حفظ بيانات المتجر`);
        return;
      }
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ بيانات المتجر');
    } finally {
      setSavingStore(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCatName.trim();
    if (clean.length < 2) {
      setError('يرجى كتابة اسم القسم (حرفان على الأقل)');
      return;
    }
    setAddingCat(true);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: clean, emoji: '🗂️' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        category?: StoreCategory;
      };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء إضافة القسم`);
        return;
      }
      setNewCatName('');
      if (json.category?.id) setNewProdCatId(String(json.category.id));
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء إضافة القسم');
    } finally {
      setAddingCat(false);
    }
  };

  const handleSaveCategoryName = async (catId: number) => {
    const clean = editCatName.trim();
    if (clean.length < 2) {
      setError('يرجى كتابة اسم القسم (حرفان على الأقل)');
      return;
    }
    setBusyItemKey(`cat-${catId}`);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/categories/${catId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: clean }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء تعديل القسم`);
        return;
      }
      setEditingCatId(null);
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تعديل القسم');
    } finally {
      setBusyItemKey('');
    }
  };

  const handleDeleteCategory = async (catId: number) => {
    setBusyItemKey(`cat-del-${catId}`);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/categories/${catId}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حذف القسم`);
        return;
      }
      setConfirmDeleteCatId(null);
      onShowToast(json.message || 'تم الحذف بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف القسم');
    } finally {
      setBusyItemKey('');
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProdCatId) {
      setError('اختر أو أضف قسماً أولاً لإضافة الصنف');
      return;
    }
    const cleanName = newProdName.trim();
    const rawPrice = newProdPrice.trim();
    const numPrice = rawPrice === '' ? 0 : Number(rawPrice);
    if (cleanName.length < 2) {
      setError('يرجى إدخال اسم الصنف (حرفان على الأقل)');
      return;
    }
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر غير سالب بالريال اليمني');
      return;
    }
    setAddingProd(true);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/products`, {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          categoryId: Number(newProdCatId),
          price: numPrice,
          description: newProdDesc.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء إضافة الصنف`);
        return;
      }
      setNewProdName('');
      setNewProdPrice('');
      setNewProdDesc('');
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء إضافة الصنف');
    } finally {
      setAddingProd(false);
    }
  };

  const handleQuickPriceSave = async (prodId: number) => {
    const rawDraft = String(priceDrafts[prodId] ?? '').trim();
    const numPrice = rawDraft === '' ? 0 : Number(rawDraft);
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر رقمي غير سالب بالريال اليمني');
      return;
    }
    setBusyItemKey(`price-${prodId}`);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prodId}`, {
        method: 'PATCH',
        body: JSON.stringify({ price: numPrice }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث السعر`);
        return;
      }
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث السعر');
    } finally {
      setBusyItemKey('');
    }
  };

  const handleSaveProductEdit = async (prodId: number) => {
    const cleanName = editProdForm.name.trim();
    const rawPrice = String(editProdForm.price ?? '').trim();
    const numPrice = rawPrice === '' ? 0 : Number(rawPrice);
    if (cleanName.length < 2) {
      setError('اسم الصنف قصير جداً');
      return;
    }
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر رقمي غير سالب بالريال اليمني');
      return;
    }
    setBusyItemKey(`edit-${prodId}`);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prodId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: cleanName,
          description: editProdForm.description.trim(),
          price: numPrice,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حفظ تعديل الصنف`);
        return;
      }
      setEditingProdId(null);
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تعديل الصنف');
    } finally {
      setBusyItemKey('');
    }
  };

  const handleToggleProductActive = async (prod: StoreProduct) => {
    setBusyItemKey(`vis-${prod.id}`);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prod.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !prod.isActive }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة الصنف`);
        return;
      }
      onShowToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة الصنف');
    } finally {
      setBusyItemKey('');
    }
  };

  const handleDeleteProduct = async (prodId: number) => {
    setBusyItemKey(`del-${prodId}`);
    setError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prodId}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حذف الصنف`);
        return;
      }
      setConfirmDeleteProdId(null);
      onShowToast(json.message || 'تم الحذف بنجاح', 'approve');
      broadcastSync();
      await loadStore(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف الصنف');
    } finally {
      setBusyItemKey('');
    }
  };

  const handleDeleteStore = async () => {
    if (!window.confirm('تحذير نهائي: حذف المتجر سيحذف الطلبات والمنتجات والعملاء والسجلات المالية المرتبطة به. لا يمكن التراجع عن ذلك. هل تريد المتابعة؟')) return;
    setBusyItemKey('delete-store');
    setError('');
    try {
      const res = await authFetch(`/api/admin/stores/${storeId}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string; mirrorWarnings?: string[] };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حذف المتجر`);
        return;
      }
      onShowToast(json.message || 'تم حذف المتجر نهائياً', 'reject');
      if (json.mirrorWarnings?.length) {
        onShowToast('حُذف المتجر من قاعدة التطبيق، لكن تعذرت مزامنة حذف بعض المرايا الخارجية. راجع سجل الخادم.', 'reject');
      }
      onDataChanged();
      onBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف المتجر');
    } finally {
      setBusyItemKey('');
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center gap-3">
        <div className="w-9 h-9 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
        <p className="text-xs font-bold text-[#54656F]">جاري تحميل بيانات المتجر...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Back Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>رجوع إلى المتاجر المفعلة</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyItemKey === 'delete-store'}
            onClick={() => void handleDeleteStore()}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-xs font-extrabold disabled:opacity-50"
          >
            {busyItemKey === 'delete-store' ? 'جاري الحذف...' : 'حذف المتجر نهائياً'}
          </button>
          <span className="px-3 py-1.5 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-mono-nums font-extrabold">
            {storeCode}
          </span>
          {storeCode && (
            <button
              type="button"
              onClick={() => onOpenStorefront(storeCode)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#25D366]" />
              <span>فتح واجهة الزبون</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
          {error}
        </div>
      )}

      {/* 1. Store Basic Settings */}
      <section className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-[#DCE3E8]">
          <Store className="w-5 h-5 text-[#075E54]" />
          <h2 className="font-display font-extrabold text-lg text-[#075E54]">
            بيانات المتجر وحالته
          </h2>
        </div>

        <form onSubmit={handleSaveStoreInfo} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#075E54]">اسم المتجر</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#075E54]">نوع المتجر</label>
            <select
              value={storeType}
              onChange={(e) => setStoreType(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
            >
              {sectorOptions.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.emoji} {t.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#075E54]">رقم واتساب صاحب المتجر</label>
            <input
              type="tel"
              dir="ltr"
              value={ownerPhone}
              onChange={(e) => setOwnerPhone(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-mono-nums font-bold text-[#075E54] text-right focus:outline-none focus:border-[#25D366]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#075E54]">حالة التفعيل</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'active' | 'pending' | 'suspended')}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
            >
              <option value="active">مفعل</option>
              <option value="pending">قيد المراجعة</option>
              <option value="suspended">متوقف</option>
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE3E8]">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#075E54]">حالة استقبال الطلبات:</span>
              <button
                type="button"
                onClick={() => setIsOpen(true)}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition-colors ${
                  isOpen
                    ? 'bg-[#25D366] text-[#054640] border-[#25D366]'
                    : 'bg-[#FFFFFF] text-[#54656F] border-[#DCE3E8]'
                }`}
              >
                مفتوح
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className={`px-4 py-2 rounded-xl text-xs font-extrabold border transition-colors ${
                  !isOpen
                    ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                    : 'bg-[#FFFFFF] text-[#54656F] border-[#DCE3E8]'
                }`}
              >
                مغلق
              </button>
            </div>

            <button
              type="submit"
              disabled={savingStore}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              <span>{savingStore ? 'جاري الحفظ...' : 'حفظ بيانات المتجر'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* 2. Categories Section */}
      <section className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DCE3E8]">
          <div className="flex items-center gap-2">
            <FolderPlus className="w-5 h-5 text-[#075E54]" />
            <h2 className="font-display font-extrabold text-lg text-[#075E54]">
              أقسام المتجر ({categories.length})
            </h2>
          </div>
        </div>

        <form onSubmit={handleAddCategory} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="اكتب اسم قسم جديد..."
            className="flex-1 min-w-[200px] min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-xs sm:text-sm font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
          />
          <button
            type="submit"
            disabled={addingCat}
            className="min-h-[42px] px-5 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-60"
          >
            <Plus className="w-4 h-4 text-[#25D366]" />
            <span>إضافة قسم</span>
          </button>
        </form>

        {categories.length === 0 ? (
          <p className="text-xs font-bold text-[#54656F] text-center py-4">
            لا توجد أقسام في هذا المتجر بعد
          </p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {categories.map((cat, idx) => {
              const catProdCount = products.filter((p) => p.categoryId === cat.id).length;
              return (
                <div
                  key={cat.id}
                  className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3 flex items-center justify-between gap-2"
                >
                  {editingCatId === cat.id ? (
                    <div className="flex items-center gap-1.5 w-full">
                      <input
                        type="text"
                        value={editCatName}
                        onChange={(e) => setEditCatName(e.target.value)}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] border border-[#25D366] text-xs font-bold text-[#075E54]"
                      />
                      <button
                        type="button"
                        disabled={busyItemKey === `cat-${cat.id}`}
                        onClick={() => void handleSaveCategoryName(cat.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#25D366] text-[#054640] text-xs font-extrabold"
                      >
                        حفظ
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCatId(null)}
                        className="p-1.5 rounded-lg bg-[#F0F2F5] text-[#075E54]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : confirmDeleteCatId === cat.id ? (
                    <div className="flex items-center justify-between gap-2 w-full text-xs">
                      <span className="font-bold text-[#991B1B]">تأكيد حذف القسم؟</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={busyItemKey === `cat-del-${cat.id}`}
                          onClick={() => void handleDeleteCategory(cat.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] font-extrabold"
                        >
                          حذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(null)}
                          className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] text-[#075E54] font-bold"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[#075E54] truncate">
                          {idx + 1}. {cat.emoji} {cat.name}
                        </p>
                        <p className="text-[11px] font-mono-nums text-[#54656F]">
                          {catProdCount} صنف
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCatId(cat.id);
                            setEditCatName(cat.name);
                          }}
                          className="p-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E7F8EE] text-[#075E54]"
                          title="تعديل القسم"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCatId(cat.id)}
                          className="p-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#FEF2F2] text-[#991B1B]"
                          title="حذف القسم"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Products & Prices Section */}
      <section className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DCE3E8]">
          <div className="flex items-center gap-2">
            <Package className="w-5 h-5 text-[#075E54]" />
            <h2 className="font-display font-extrabold text-lg text-[#075E54]">
              الأصناف والأسعار ({products.length})
            </h2>
          </div>
        </div>

        {/* Quick add product */}
        <form onSubmit={handleAddProduct} className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            value={newProdCatId}
            onChange={(e) => setNewProdCatId(e.target.value)}
            className="min-h-[40px] px-3 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs font-bold text-[#075E54]"
          >
            <option value="">اختر القسم</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newProdName}
            onChange={(e) => setNewProdName(e.target.value)}
            placeholder="اسم الصنف"
            className="min-h-[40px] px-3 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs font-bold text-[#075E54]"
          />
          <input
            type="number"
            min="0"
            value={newProdPrice}
            onChange={(e) => setNewProdPrice(e.target.value)}
            placeholder="السعر (اختياري)"
            className="min-h-[40px] px-3 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs font-mono-nums font-bold text-[#075E54]"
          />
          <button
            type="submit"
            className="min-h-[40px] px-4 rounded-lg bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{addingProd ? 'جاري الحفظ...' : 'إضافة صنف'}</span>
          </button>
          <input
            type="text"
            value={newProdDesc}
            onChange={(e) => setNewProdDesc(e.target.value)}
            placeholder="وصف مختصر للصنف (اختياري)"
            className="sm:col-span-2 lg:col-span-4 min-h-[38px] px-3 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs text-[#075E54]"
          />
        </form>

        {products.length === 0 ? (
          <p className="text-xs font-bold text-[#54656F] text-center py-4">
            لا توجد أصناف في هذا المتجر بعد
          </p>
        ) : (
          <div className="space-y-2.5">
            {products.map((prod) => {
              const cat = categories.find((c) => c.id === prod.categoryId);
              const isEditing = editingProdId === prod.id;
              return (
                <div
                  key={prod.id}
                  className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3.5 space-y-2.5"
                >
                  {isEditing ? (
                    <div className="grid sm:grid-cols-4 gap-2.5 items-center">
                      <input
                        type="text"
                        value={editProdForm.name}
                        onChange={(e) => setEditProdForm((p) => ({ ...p, name: e.target.value }))}
                        className="px-3 py-2 rounded-lg bg-[#F0F2F5] border border-[#25D366] text-xs font-bold text-[#075E54]"
                        placeholder="اسم الصنف"
                      />
                      <input
                        type="text"
                        value={editProdForm.description}
                        onChange={(e) =>
                          setEditProdForm((p) => ({ ...p, description: e.target.value }))
                        }
                        className="px-3 py-2 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs text-[#075E54]"
                        placeholder="الوصف"
                      />
                      <input
                        type="number"
                        min="0"
                        value={editProdForm.price}
                        onChange={(e) => setEditProdForm((p) => ({ ...p, price: e.target.value }))}
                        className="px-3 py-2 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs font-mono-nums font-bold text-[#075E54]"
                        placeholder="السعر"
                      />
                      <div className="flex gap-1.5 justify-end">
                        <button
                          type="button"
                          disabled={busyItemKey === `edit-${prod.id}`}
                          onClick={() => void handleSaveProductEdit(prod.id)}
                          className="px-3.5 py-2 rounded-lg bg-[#25D366] text-[#054640] text-xs font-extrabold"
                        >
                          حفظ
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingProdId(null)}
                          className="px-3 py-2 rounded-lg bg-[#F0F2F5] text-[#075E54] text-xs font-bold"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-[#075E54]">{prod.name}</span>
                          {cat && (
                            <span className="px-2 py-0.5 rounded-md bg-[#F0F2F5] text-[10px] font-bold text-[#54656F]">
                              {cat.name}
                            </span>
                          )}
                          {!prod.isActive && (
                            <span className="px-2 py-0.5 rounded-md bg-[#FEF2F2] text-[10px] font-bold text-[#991B1B]">
                              مخفي
                            </span>
                          )}
                        </div>
                        {prod.description && (
                          <p className="text-[11px] text-[#54656F] truncate max-w-md">
                            {prod.description}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#54656F] font-mono-nums">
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

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            value={priceDrafts[prod.id] ?? ''}
                            onChange={(e) =>
                              setPriceDrafts((prev) => ({ ...prev, [prod.id]: e.target.value }))
                            }
                            className="w-24 px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] border border-[#D1DCE2] text-xs font-mono-nums font-extrabold text-[#075E54]"
                          />
                          <button
                            type="button"
                            disabled={busyItemKey === `price-${prod.id}`}
                            onClick={() => void handleQuickPriceSave(prod.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#075E54] text-[#FFFFFF] text-[11px] font-bold"
                          >
                            حفظ السعر
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingProdId(prod.id);
                            setEditProdForm({
                              name: prod.name,
                              description: prod.description || '',
                              price: prod.price > 0 ? String(prod.price) : '',
                            });
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E7F8EE] text-[#075E54] text-[11px] font-bold flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>تعديل</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyItemKey === `vis-${prod.id}`}
                          onClick={() => void handleToggleProductActive(prod)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E7F8EE] text-[#075E54] text-[11px] font-bold flex items-center gap-1"
                        >
                          {prod.isActive ? (
                            <>
                              <EyeOff className="w-3 h-3" />
                              <span>إخفاء</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              <span>إظهار</span>
                            </>
                          )}
                        </button>

                        {confirmDeleteProdId === prod.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyItemKey === `del-${prod.id}`}
                              onClick={() => void handleDeleteProduct(prod.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-[11px] font-extrabold"
                            >
                              تأكيد
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProdId(null)}
                              className="px-2 py-1.5 rounded-lg bg-[#F0F2F5] text-[#075E54] text-[11px] font-bold"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProdId(prod.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#FEF2F2] text-[#991B1B] text-[11px] font-bold flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>حذف</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Store Orders Section */}
      <section className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#DCE3E8]">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-[#075E54]" />
            <h2 className="font-display font-extrabold text-lg text-[#075E54]">
              طلبات المتجر ({orders.length})
            </h2>
          </div>
        </div>

        {orders.length === 0 ? (
          <p className="text-xs font-bold text-[#54656F] text-center py-4">
            لا توجد طلبات لهذا المتجر حتى الآن
          </p>
        ) : (
          <div className="space-y-2.5">
            {orders.map((ord) => (
              <div
                key={ord.id}
                className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onOpenOrder(ord)}
                  className="text-right min-w-0 flex-1 space-y-0.5 hover:opacity-80 transition-opacity"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-nums font-extrabold text-sm text-[#075E54]">
                      #{ord.orderNumber}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-[#E7F8EE] border border-[#25D366]/50 text-[11px] font-extrabold text-[#075E54]">
                      {orderStatusLabelAr(ord.status)}
                    </span>
                    <span className="text-[11px] text-[#54656F] font-mono-nums">
                      {formatYemenDateTime(ord.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-[#075E54]">
                    {ord.customerName} · <span className="font-mono-nums">{formatYER(ord.total)}</span>
                  </p>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  {ord.status === 'received' && (
                    <button
                      type="button"
                      disabled={busyKey === `o-${ord.id}`}
                      onClick={async () => {
                        await onOrderDecision(storeId, ord.id, 'accepted');
                        await loadStore(true);
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1 disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>قبول</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenOrder(ord)}
                    className="px-3 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
                  >
                    التفاصيل
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
