import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  Save,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatYER } from '../shared/catalogData.ts';

export interface MerchantQuickUnit {
  id: number;
  name: string;
}

export interface MerchantQuickAttributeValue {
  id: number;
  value: string;
}

export interface MerchantQuickAttribute {
  id: number;
  name: string;
  values: MerchantQuickAttributeValue[];
}

export interface MerchantQuickVariant {
  id?: number;
  label: string;
  attributes: Record<string, string>;
  price: number;
  isActive?: boolean;
}

export interface MerchantQuickCategory {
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

export interface MerchantQuickProduct {
  id: number;
  categoryId: number;
  name: string;
  emoji: string;
  description: string;
  price: number;
  unitId?: number | null;
  unitName?: string;
  hasVariants?: boolean;
  variants?: MerchantQuickVariant[];
  thumbUrl: string;
  imageUrl: string;
  isActive: boolean;
  ratingAvg?: number;
  ratingCount?: number;
  salesCount?: number;
}

interface MerchantCatalogQuickViewsProps {
  mode: 'categories' | 'items';
  storeId: number;
  storeName: string;
  categories: MerchantQuickCategory[];
  products: MerchantQuickProduct[];
  units?: MerchantQuickUnit[];
  attributes?: MerchantQuickAttribute[];
  onBack: () => void;
  onOpenCategoryItems: (catId: number) => void;
  initialCategoryFilter?: number | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

type SortMode = 'best_selling' | 'top_rated' | 'price_asc' | 'price_desc';

function optimizeThumbUrl(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  try {
    const u = new URL(clean);
    if (u.hostname === 'images.unsplash.com') {
      u.searchParams.set('w', '400');
      u.searchParams.set('q', '60');
      u.searchParams.set('auto', 'format');
      u.searchParams.set('fit', 'crop');
      return u.toString();
    }
  } catch {
    return clean;
  }
  return clean;
}

function notifyStorefrontSync() {
  try {
    window.localStorage.setItem('suhail_storefront_sync', String(Date.now()));
  } catch {
    // ignore storage quota errors
  }
}

export const MerchantCatalogQuickViews: React.FC<MerchantCatalogQuickViewsProps> = ({
  mode,
  storeId,
  storeName,
  categories,
  products,
  units: propUnits,
  attributes: propAttributes,
  onBack,
  onOpenCategoryItems,
  initialCategoryFilter = null,
  onRefresh,
  onToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('best_selling');
  const [visibleLimit, setVisibleLimit] = useState(20);
  const [catFilterId, setCatFilterId] = useState<number | null>(initialCategoryFilter);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Units list (from prop or fallback fetch)
  const [fetchedUnits, setFetchedUnits] = useState<MerchantQuickUnit[]>([]);
  const unitsList = propUnits && propUnits.length > 0 ? propUnits : fetchedUnits;

  // Attributes list (from prop or fallback fetch)
  const [fetchedAttributes, setFetchedAttributes] = useState<MerchantQuickAttribute[]>([]);
  const attributesList =
    propAttributes && propAttributes.length > 0 ? propAttributes : fetchedAttributes;

  useEffect(() => {
    if (propUnits && propUnits.length > 0) return;
    let active = true;
    fetch('/api/units', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { units?: MerchantQuickUnit[] } | null) => {
        if (active && Array.isArray(j?.units)) {
          setFetchedUnits(j.units);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propUnits]);

  useEffect(() => {
    if (propAttributes && propAttributes.length > 0) return;
    let active = true;
    fetch('/api/attributes', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { attributes?: MerchantQuickAttribute[] } | null) => {
        if (active && Array.isArray(j?.attributes)) {
          setFetchedAttributes(j.attributes);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [propAttributes]);

  // Local optimistic overrides so inline unit/qty edits never freeze the UI
  const [localUnitOverrides, setLocalUnitOverrides] = useState<Record<number, { unitId: number | null; unitName: string }>>({});
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [savingRowIds, setSavingRowIds] = useState<Record<number, boolean>>({});

  // Category CRUD state
  const [showCatForm, setShowCatForm] = useState(false);
  const [editingCatId, setEditingCatId] = useState<number | null>(null);
  const [catName, setCatName] = useState('');
  const [catEmoji, setCatEmoji] = useState('📦');
  const [catImageUrl, setCatImageUrl] = useState('');
  const [catAttrIds, setCatAttrIds] = useState<number[]>([]);
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<number | null>(null);

  // Item CRUD state
  const [showProdForm, setShowProdForm] = useState(false);
  const [editingProdId, setEditingProdId] = useState<number | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodCatId, setProdCatId] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodUnitId, setProdUnitId] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodImageUrl, setProdImageUrl] = useState('');
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<number | null>(null);

  // Product variants modal state (lazy loaded per opened product)
  const [variantProd, setVariantProd] = useState<MerchantQuickProduct | null>(null);
  const [variantAllowedAttrs, setVariantAllowedAttrs] = useState<MerchantQuickAttribute[]>([]);
  const [variantRows, setVariantRows] = useState<MerchantQuickVariant[]>([]);
  const [variantLoading, setVariantLoading] = useState(false);
  const [variantSaving, setVariantSaving] = useState(false);
  const [variantError, setVariantError] = useState('');
  const [newVarSelections, setNewVarSelections] = useState<Record<string, string>>({});
  const [newVarPrice, setNewVarPrice] = useState('');

  const catById = useMemo(() => {
    const m = new Map<number, MerchantQuickCategory>();
    for (const c of categories) m.set(c.id, c);
    return m;
  }, [categories]);

  const countItemsInCat = (catId: number) =>
    products.filter((p) => p.categoryId === catId).length;

  const normSearch = searchQuery.trim().toLowerCase();

  const filteredCategories = useMemo(() => {
    return normSearch
      ? categories.filter((c) => c.name.toLowerCase().includes(normSearch))
      : categories;
  }, [categories, normSearch]);

  const enrichedProducts = useMemo(() => {
    return products.map((p) => {
      const uOver = localUnitOverrides[p.id];
      return { ...p, unitId: uOver ? uOver.unitId : (p.unitId ?? null), unitName: uOver ? uOver.unitName : (p.unitName || 'حبة') };
    });
  }, [products, localUnitOverrides]);

  const filteredProducts = useMemo(() => {
    let base = catFilterId
      ? enrichedProducts.filter((p) => p.categoryId === catFilterId)
      : enrichedProducts;
    if (normSearch) {
      base = base.filter(
        (p) =>
          p.name.toLowerCase().includes(normSearch) ||
          (p.unitName || '').toLowerCase().includes(normSearch) ||
          (catById.get(p.categoryId)?.name || '').toLowerCase().includes(normSearch),
      );
    }
    const arr = [...base];
    if (sortBy === 'price_asc') return arr.sort((a, b) => a.price - b.price);
    if (sortBy === 'price_desc') return arr.sort((a, b) => b.price - a.price);
    if (sortBy === 'top_rated') {
      return arr.sort(
        (a, b) =>
          (b.ratingAvg || 0) - (a.ratingAvg || 0) || (b.ratingCount || 0) - (a.ratingCount || 0),
      );
    }
    return arr.sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0) || a.id - b.id);
  }, [enrichedProducts, catFilterId, normSearch, sortBy, catById]);

  const markRowSaving = (id: number, val: boolean) => {
    setSavingRowIds((prev) => ({ ...prev, [id]: val }));
  };

  // Category actions (THIS STORE ONLY)
  const openAddCategory = () => {
    setError('');
    setEditingCatId(null);
    setCatName('');
    setCatEmoji('📦');
    setCatImageUrl('');
    setCatAttrIds([]);
    setShowCatForm(true);
  };

  const openEditCategory = (cat: MerchantQuickCategory) => {
    setError('');
    setEditingCatId(cat.id);
    setCatName(cat.name);
    setCatEmoji(cat.emoji || '📦');
    setCatImageUrl(cat.imageUrl || '');
    setCatAttrIds(Array.isArray(cat.attributeIds) ? [...cat.attributeIds] : []);
    setShowCatForm(true);
  };

  const toggleCatAttrId = (attrId: number) => {
    setCatAttrIds((prev) =>
      prev.includes(attrId) ? prev.filter((id) => id !== attrId) : [...prev, attrId],
    );
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanName = catName.trim();
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم القسم (حرفان على الأقل)');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const endpoint = editingCatId
        ? `/api/merchant/store/${storeId}/categories/${editingCatId}`
        : `/api/merchant/store/${storeId}/categories`;
      const method = editingCatId ? 'PATCH' : 'POST';
      const res = await authFetch(endpoint, {
        method,
        body: JSON.stringify({
          name: cleanName,
          emoji: catEmoji.trim() || '📦',
          imageUrl: optimizeThumbUrl(catImageUrl),
          attributeIds: catAttrIds,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حفظ القسم`);
        return;
      }
      setShowCatForm(false);
      setEditingCatId(null);
      notifyStorefrontSync();
      onToast(json.message || 'تم الحفظ بنجاح');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ القسم');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCategoryActive = async (cat: MerchantQuickCategory) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const nextActive = cat.isActive === false;
      const res = await authFetch(`/api/merchant/store/${storeId}/categories/${cat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة القسم`);
        return;
      }
      notifyStorefrontSync();
      onToast('تم الحفظ بنجاح');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة القسم');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCategory = async (catId: number) => {
    if (busy) return;
    setBusy(true);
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
      notifyStorefrontSync();
      onToast(json.message || 'تم الحذف بنجاح');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف القسم');
    } finally {
      setBusy(false);
    }
  };

  // Item actions (THIS STORE ONLY)
  const openAddProduct = () => {
    setError('');
    setEditingProdId(null);
    setProdName('');
    setProdCatId(String(catFilterId || categories[0]?.id || ''));
    setProdPrice('');
    setProdUnitId(unitsList[0] ? String(unitsList[0].id) : '');
    setProdDesc('');
    setProdImageUrl('');
    setShowProdForm(true);
  };

  const openEditProduct = (prod: MerchantQuickProduct) => {
    setError('');
    setEditingProdId(prod.id);
    setProdName(prod.name);
    setProdCatId(String(prod.categoryId));
    setProdPrice(prod.price > 0 ? String(prod.price) : '');
    const matchedUnit =
      prod.unitId != null
        ? unitsList.find((u) => u.id === prod.unitId)
        : unitsList.find((u) => u.name === (prod.unitName || 'حبة'));
    setProdUnitId(matchedUnit ? String(matchedUnit.id) : unitsList[0] ? String(unitsList[0].id) : '');
    setProdDesc(prod.description || '');
    setProdImageUrl(prod.imageUrl || prod.thumbUrl || '');
    setShowProdForm(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanName = prodName.trim();
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم الصنف (حرفان على الأقل)');
      return;
    }
    const targetCatId = Number(prodCatId || 0);
    if (!targetCatId) {
      setError('اختر قسماً داخل متجرك أولاً');
      return;
    }
    const rawPrice = prodPrice.trim();
    const parsedPrice = rawPrice === '' ? 0 : Number(rawPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setError('السعر يجب أن يكون رقماً غير سالب بالريال اليمني');
      return;
    }
    const selectedUnit = prodUnitId ? unitsList.find((u) => String(u.id) === prodUnitId) : null;

    setBusy(true);
    setError('');
    try {
      const optimized = optimizeThumbUrl(prodImageUrl);
      const endpoint = editingProdId
        ? `/api/merchant/store/${storeId}/products/${editingProdId}`
        : `/api/merchant/store/${storeId}/products`;
      const method = editingProdId ? 'PATCH' : 'POST';
      const res = await authFetch(endpoint, {
        method,
        body: JSON.stringify({
          name: cleanName,
          categoryId: targetCatId,
          price: parsedPrice,
          unitId: selectedUnit ? selectedUnit.id : null,
          unitName: selectedUnit ? selectedUnit.name : 'حبة',
          description: prodDesc.trim(),
          imageUrl: optimized,
          thumbUrl: optimized,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setError(json.error || `خطأ HTTP ${res.status} أثناء حفظ الصنف`);
        return;
      }
      setShowProdForm(false);
      setEditingProdId(null);
      notifyStorefrontSync();
      onToast(json.message || 'تم الحفظ بنجاح');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ الصنف');
    } finally {
      setBusy(false);
    }
  };

  // Non-blocking background update for Unit inline dropdown
  const handleInlineUnitChange = (prod: MerchantQuickProduct, nextUnitIdStr: string) => {
    const selectedUnit = unitsList.find((u) => String(u.id) === nextUnitIdStr);
    const nextUnitId = selectedUnit ? selectedUnit.id : null;
    const nextUnitName = selectedUnit ? selectedUnit.name : 'حبة';
    setError('');
    setLocalUnitOverrides((prev) => ({
      ...prev,
      [prod.id]: { unitId: nextUnitId, unitName: nextUnitName },
    }));
    markRowSaving(prod.id, true);
    void authFetch(`/api/merchant/store/${storeId}/products/${prod.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        unitId: nextUnitId,
        unitName: nextUnitName,
      }),
    })
      .then(async (res) => {
        const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        if (!res.ok) {
          setError(j.error || `خطأ HTTP ${res.status} أثناء تحديث الوحدة`);
          setLocalUnitOverrides((prev) => {
            const copy = { ...prev };
            delete copy[prod.id];
            return copy;
          });
          return;
        }
        notifyStorefrontSync();
        onToast(j.message || 'تم الحفظ بنجاح');
        await onRefresh();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث الوحدة'))
      .finally(() => markRowSaving(prod.id, false));
  };

  const handleQuickPriceSave = (prod: MerchantQuickProduct) => {
    const raw = String(priceDrafts[prod.id] ?? prod.price ?? '').trim();
    const numPrice = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(numPrice) || numPrice < 0) {
      setError('يرجى إدخال سعر غير سالب بالريال اليمني');
      return;
    }
    setError('');
    markRowSaving(prod.id, true);
    void authFetch(`/api/merchant/store/${storeId}/products/${prod.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ price: numPrice }),
    })
      .then(async (res) => {
        const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        if (!res.ok) {
          setError(j.error || `خطأ HTTP ${res.status} أثناء تحديث السعر`);
          return;
        }
        notifyStorefrontSync();
        onToast(j.message || 'تم تحديث السعر بنجاح');
        await onRefresh();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث السعر'))
      .finally(() => markRowSaving(prod.id, false));
  };

  const handleToggleProductVisibility = async (prod: MerchantQuickProduct) => {
    if (busy) return;
    setBusy(true);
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
      notifyStorefrontSync();
      onToast(json.message || 'تم تحديث حالة الصنف بنجاح');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة الصنف');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProduct = async (prodId: number) => {
    if (busy) return;
    setBusy(true);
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
      notifyStorefrontSync();
      onToast(json.message || 'تم الحذف بنجاح');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حذف الصنف');
    } finally {
      setBusy(false);
    }
  };

  // Lazy load & manage product variants (attributes scoped to this product's category only)
  const openVariantsModal = async (prod: MerchantQuickProduct) => {
    setVariantProd(prod);
    setVariantError('');
    setVariantLoading(true);
    setVariantAllowedAttrs([]);
    setVariantRows([]);
    setNewVarSelections({});
    setNewVarPrice(prod.price > 0 ? String(prod.price) : '');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prod.id}/variants`);
      const json = (await res.json().catch(() => ({}))) as {
        attributes?: MerchantQuickAttribute[];
        variants?: MerchantQuickVariant[];
        error?: string;
      };
      if (!res.ok) {
        setVariantError(json.error || `خطأ HTTP ${res.status} أثناء تحميل خصائص الصنف`);
        return;
      }
      const allowed = Array.isArray(json.attributes) ? json.attributes : [];
      setVariantAllowedAttrs(allowed);
      setVariantRows(Array.isArray(json.variants) ? json.variants : []);
      const defaults: Record<string, string> = {};
      for (const a of allowed) {
        if (a.values[0]) defaults[a.name] = a.values[0].value;
      }
      setNewVarSelections(defaults);
    } catch (err) {
      setVariantError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحميل الخصائص');
    } finally {
      setVariantLoading(false);
    }
  };

  const handleAddVariantRow = () => {
    setVariantError('');
    const chosen: Record<string, string> = {};
    const labelParts: string[] = [];
    for (const attr of variantAllowedAttrs) {
      const val = (newVarSelections[attr.name] || '').trim();
      if (val) {
        chosen[attr.name] = val;
        labelParts.push(`${attr.name}: ${val}`);
      }
    }
    if (labelParts.length === 0) {
      setVariantError('اختر قيمة واحدة على الأقل من خصائص القسم');
      return;
    }
    const label = labelParts.join('، ');
    if (variantRows.some((r) => r.label === label)) {
      setVariantError(`هذه التركيبة موجودة بالفعل: ${label}`);
      return;
    }
    const pNum = Number(newVarPrice || 0);
    if (!Number.isFinite(pNum) || pNum < 0) {
      setVariantError('اكتب سعراً غير سالب بالريال اليمني لهذه التركيبة');
      return;
    }
    setVariantRows((prev) => [
      ...prev,
      { label, attributes: chosen, price: pNum, isActive: true },
    ]);
  };

  const handleSaveVariants = async () => {
    if (!variantProd || variantSaving) return;
    setVariantSaving(true);
    setVariantError('');
    try {
      const res = await authFetch(
        `/api/merchant/store/${storeId}/products/${variantProd.id}/variants`,
        {
          method: 'PUT',
          body: JSON.stringify({
            variants: variantRows.map((v) => ({
              id: v.id,
              attributes: v.attributes,
              price: Number(v.price || 0),
            })),
          }),
        },
      );
      const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setVariantError(json.error || `خطأ HTTP ${res.status} أثناء حفظ الخصائص`);
        return;
      }
      notifyStorefrontSync();
      onToast(json.message || 'تم الحفظ بنجاح');
      setVariantProd(null);
      await onRefresh();
    } catch (err) {
      setVariantError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ الخصائص');
    } finally {
      setVariantSaving(false);
    }
  };

  return (
    <section className="space-y-4">
      {/* Top bar with 1-step Back Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>رجوع</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'categories' ? (
            <button
              type="button"
              onClick={openAddCategory}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة قسم جديد</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openAddProduct}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة صنف جديد</span>
            </button>
          )}
          <span className="px-3 py-1.5 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-mono-nums font-extrabold">
            {mode === 'categories' ? `${categories.length} أقسام` : `${filteredProducts.length} صنف`}
          </span>
        </div>
      </div>

      <div>
        <h2 className="font-display font-extrabold text-xl text-[#075E54] flex items-center gap-2">
          <Layers className="w-5 h-5 text-[#25D366]" />
          <span>
            {mode === 'categories' ? `أقسام ${storeName} فقط` : `أصناف والوحدة والخصائص — ${storeName}`}
          </span>
        </h2>
        <p className="text-xs text-[#54656F] mt-1 font-bold">
          أي تعديل هنا يظهر في متجرك فقط (في البوت وصفحة البرنامج) ولا يؤثر على القالب العام أو أي متجر آخر.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold flex items-center justify-between gap-2"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError('')}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search + Sort Bar */}
      <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-3.5 space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#54656F] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setVisibleLimit(20);
            }}
            placeholder={
              mode === 'categories' ? 'ابحث في أقسام متجرك...' : 'ابحث بالاسم أو القسم أو الوحدة...'
            }
            className="w-full pr-10 pl-9 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs sm:text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#54656F]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {mode === 'items' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-[#54656F] ml-1">ترتيب:</span>
              {[
                { key: 'best_selling' as const, label: 'الأكثر مبيعاً' },
                { key: 'top_rated' as const, label: 'الأعلى تقييماً' },
                { key: 'price_asc' as const, label: 'الأرخص' },
                { key: 'price_desc' as const, label: 'الأغلى' },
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
            {catFilterId && (
              <button
                type="button"
                onClick={() => setCatFilterId(null)}
                className="px-3 py-1 rounded-lg bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-[11px] font-extrabold inline-flex items-center gap-1"
              >
                <span>القسم: {catById.get(catFilterId)?.name}</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* CATEGORIES VIEW (this store only) */}
      {mode === 'categories' && (
        <div className="space-y-4">
          {showCatForm && (
            <form
              onSubmit={handleSaveCategory}
              className="bg-[#E7F8EE] rounded-2xl border border-[#25D366] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display font-extrabold text-sm text-[#075E54]">
                  {editingCatId ? 'تعديل القسم في متجرك فقط' : 'إضافة قسم جديد لمتجرك فقط'}
                </h3>
                <button type="button" onClick={() => setShowCatForm(false)}>
                  <X className="w-4 h-4 text-[#075E54]" />
                </button>
              </div>
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold"
                >
                  {error}
                </div>
              )}
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <input
                  type="text"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="اسم القسم"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                />
                <input
                  type="text"
                  value={catEmoji}
                  onChange={(e) => setCatEmoji(e.target.value)}
                  placeholder="إيموجي (اختياري)"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-center text-[#075E54]"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={catImageUrl}
                  onChange={(e) => setCatImageUrl(e.target.value)}
                  placeholder="رابط صورة (اختياري)"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54]"
                />
              </div>
              {attributesList.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <p className="text-[11px] font-extrabold text-[#075E54]">
                    خصائص القسم (تظهر فقط عند إضافة أصناف هذا القسم):
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {attributesList.map((attr) => {
                      const checked = catAttrIds.includes(attr.id);
                      return (
                        <button
                          key={attr.id}
                          type="button"
                          onClick={() => toggleCatAttrId(attr.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-colors ${
                            checked
                              ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                              : 'bg-[#FFFFFF] text-[#075E54] border-[#DCE3E8] hover:bg-[#F0F2F5]'
                          }`}
                        >
                          {checked ? '✓ ' : '+ '}
                          {attr.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCatForm(false)}
                  className="px-4 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>{busy ? 'جاري الحفظ...' : 'حفظ'}</span>
                </button>
              </div>
            </form>
          )}

          {filteredCategories.length === 0 ? (
            <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-bold text-[#54656F]">
              لا توجد أقسام في متجرك حالياً
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCategories.map((cat) => {
                const isActive = cat.isActive !== false;
                const itemsCount = countItemsInCat(cat.id);
                return (
                  <article
                    key={cat.id}
                    className={`bg-[#FFFFFF] rounded-2xl border overflow-hidden flex flex-col justify-between ${
                      isActive ? 'border-[#DCE3E8]' : 'border-[#DCE3E8] opacity-75'
                    }`}
                  >
                    <div>
                      {cat.imageUrl ? (
                        <img
                          src={optimizeThumbUrl(cat.imageUrl)}
                          alt={cat.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-36 object-cover bg-[#F0F2F5]"
                        />
                      ) : (
                        <div className="w-full h-36 bg-[#F0F2F5] flex items-center justify-center text-4xl">
                          {cat.emoji || '📦'}
                        </div>
                      )}
                      <div className="p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display font-extrabold text-base text-[#075E54] truncate">
                            {cat.emoji} {cat.name}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0 ${
                              isActive
                                ? 'bg-[#E7F8EE] text-[#075E54]'
                                : 'bg-[#F0F2F5] text-[#54656F]'
                            }`}
                          >
                            {isActive ? 'مفعل' : 'متوقف'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenCategoryItems(cat.id)}
                          className="text-xs font-mono-nums font-extrabold text-[#075E54] underline"
                        >
                          {itemsCount} صنف (اضغط للعرض)
                        </button>
                        {Array.isArray(cat.attributeIds) && cat.attributeIds.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {cat.attributeIds.map((aid) => {
                              const attr = attributesList.find((a) => a.id === aid);
                              if (!attr) return null;
                              return (
                                <span
                                  key={`cat-attr-${cat.id}-${aid}`}
                                  className="px-2 py-0.5 rounded-lg bg-[#E7F8EE] border border-[#25D366]/50 text-[#075E54] text-[10px] font-bold"
                                >
                                  {attr.name}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="px-4 pb-4 space-y-2">
                      {confirmDeleteCatId === cat.id ? (
                        <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] space-y-2">
                          <p className="text-[11px] font-bold">
                            سيتم حذف «{cat.name}» والمنتجات والمجموعات التابعة له من متجرك. تفاصيل الطلبات السابقة ستبقى محفوظة. متابعة؟
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteCategory(cat.id)}
                              className="flex-1 py-1.5 rounded-lg bg-[#991B1B] text-[#FFFFFF] text-[11px] font-extrabold"
                            >
                              تأكيد الحذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCatId(null)}
                              className="flex-1 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-[11px] font-bold"
                            >
                              إلغاء
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-1.5 text-[11px] font-extrabold">
                          <button
                            type="button"
                            onClick={() => openEditCategory(cat)}
                            className="py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] flex items-center justify-center gap-1"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#25D366]" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleCategoryActive(cat)}
                            className="py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] flex items-center justify-center gap-1"
                          >
                            {isActive ? (
                              <>
                                <PauseCircle className="w-3.5 h-3.5" />
                                <span>إيقاف</span>
                              </>
                            ) : (
                              <>
                                <PlayCircle className="w-3.5 h-3.5 text-[#25D366]" />
                                <span>تفعيل</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCatId(cat.id)}
                            className="py-2 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/25 text-[#991B1B] flex items-center justify-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ITEMS VIEW (Catalog + Price + Variants + 20-item pagination) */}
      {mode === 'items' && (
        <div className="space-y-4">
          {showProdForm && (
            <form
              onSubmit={handleSaveProduct}
              className="bg-[#E7F8EE] rounded-2xl border border-[#25D366] p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display font-extrabold text-sm text-[#075E54]">
                  {editingProdId ? 'تعديل الصنف والوحدة' : 'إضافة صنف جديد'}
                </h3>
                <button type="button" onClick={() => setShowProdForm(false)}>
                  <X className="w-4 h-4 text-[#075E54]" />
                </button>
              </div>
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold"
                >
                  {error}
                </div>
              )}
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-[#075E54]">اسم الصنف *</label>
                  <input
                    type="text"
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                    placeholder="اسم الصنف"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-[#075E54]">القسم *</label>
                  <select
                    value={prodCatId}
                    onChange={(e) => setProdCatId(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.emoji} {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-[#075E54]">السعر (ريال يمني - اختياري)</label>
                  <input
                    type="number"
                    min={0}
                    value={prodPrice}
                    onChange={(e) => setProdPrice(e.target.value)}
                    placeholder="بدون سعر (0)"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold text-[#075E54]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-[#075E54]">الوحدة (اختيارية)</label>
                  <select
                    value={prodUnitId}
                    onChange={(e) => setProdUnitId(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-extrabold text-[#075E54]"
                  >
                    <option value="">حبة (افتراضي)</option>
                    {unitsList.map((u) => (
                      <option key={u.id} value={String(u.id)}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-[#075E54]">رابط صورة (اختياري)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={prodImageUrl}
                    onChange={(e) => setProdImageUrl(e.target.value)}
                    placeholder="رابط صورة اختياري"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-extrabold text-[#075E54]">وصف (اختياري)</label>
                  <input
                    type="text"
                    value={prodDesc}
                    onChange={(e) => setProdDesc(e.target.value)}
                    placeholder="وصف الصنف (اختياري)"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowProdForm(false)}
                  className="px-4 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>{busy ? 'جاري الحفظ...' : 'حفظ الصنف'}</span>
                </button>
              </div>
            </form>
          )}

          {filteredProducts.length === 0 ? (
            <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-bold text-[#54656F]">
              لا توجد أصناف مطابقة في متجرك حالياً
            </div>
          ) : (
            <>
              <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-[#F0F2F5] border-b border-[#DCE3E8] text-[#075E54] font-extrabold">
                      <tr>
                        <th className="py-3 px-3">الصنف</th>
                        <th className="py-3 px-3">السعر</th>
                        <th className="py-3 px-3">الوحدة</th>
                        <th className="py-3 px-3">الخصائص</th>
                        <th className="py-3 px-3">التحكم</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3E8]">
                      {filteredProducts.slice(0, visibleLimit).map((prod) => {
                        const cat = catById.get(prod.categoryId);
                        const matchedUnit =
                          prod.unitId != null
                            ? unitsList.find((u) => u.id === prod.unitId)
                            : unitsList.find((u) => u.name === (prod.unitName || 'حبة'));
                        const unitSelectVal = matchedUnit ? String(matchedUnit.id) : '';
                        const rowSaving = Boolean(savingRowIds[prod.id]);

                        return (
                          <tr
                            key={prod.id}
                            className={`align-middle ${prod.isActive ? '' : 'bg-[#F0F2F5]/60 opacity-80'}`}
                          >
                            {/* Item column */}
                            <td className="py-3 px-3 min-w-[200px]">
                              <div className="flex items-center gap-2.5">
                                {prod.thumbUrl || prod.imageUrl ? (
                                  <img
                                    src={optimizeThumbUrl(prod.thumbUrl || prod.imageUrl)}
                                    alt={prod.name}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-11 h-11 rounded-xl object-cover bg-[#F0F2F5] border border-[#DCE3E8] shrink-0"
                                  />
                                ) : (
                                  <div className="w-11 h-11 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] flex items-center justify-center text-xl shrink-0">
                                    {prod.emoji || '📦'}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="font-display font-extrabold text-sm text-[#075E54] truncate">
                                    {prod.name}
                                  </p>
                                  <p className="text-[11px] font-bold text-[#54656F] flex items-center gap-1.5">
                                    <span>{cat?.name || '—'}</span>
                                    <span>·</span>
                                    <span className="inline-flex items-center gap-0.5 font-mono-nums text-[#075E54]">
                                      <Star className="w-3 h-3 fill-[#25D366] text-[#25D366]" />
                                      {Number(prod.ratingAvg || 0).toFixed(1)}
                                    </span>
                                    {!prod.isActive && (
                                      <span className="px-1.5 py-0.5 rounded bg-[#F0F2F5] text-[#54656F] text-[10px]">
                                        مخفي
                                      </span>
                                    )}
                                  </p>
                                </div>
                              </div>
                            </td>

                            {/* Price / Unit quick edit */}
                            <td className="py-3 px-3 min-w-[175px]">
                              <div className="space-y-1">
                                <p className="font-mono-nums font-extrabold text-[#075E54]">
                                  {prod.price > 0 ? `${formatYER(prod.price)} / ${prod.unitName || 'حبة'}` : 'بدون سعر'}
                                </p>
                                <div className="flex gap-1">
                                  <input
                                    type="number"
                                    min={0}
                                    value={priceDrafts[prod.id] ?? (prod.price > 0 ? String(prod.price) : '')}
                                    onChange={(e) =>
                                      setPriceDrafts((prev) => ({ ...prev, [prod.id]: e.target.value }))
                                    }
                                    placeholder="سعر"
                                    className="w-20 px-2 py-1 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-[11px] font-mono-nums font-bold text-[#075E54]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleQuickPriceSave(prod)}
                                    className="px-2 py-1 rounded-lg bg-[#25D366] text-[#054640] text-[10px] font-extrabold shrink-0"
                                  >
                                    {rowSaving ? '...' : 'حفظ'}
                                  </button>
                                </div>
                              </div>
                            </td>

                            {/* Unit Column (inline editable) */}
                            <td className="py-3 px-3 min-w-[125px]">
                              <select
                                aria-label={`وحدة ${prod.name}`}
                                value={unitSelectVal}
                                onChange={(e) => handleInlineUnitChange(prod, e.target.value)}
                                className="w-full px-2.5 py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] focus:border-[#25D366] text-xs font-extrabold text-[#075E54]"
                              >
                                {!unitSelectVal && <option value="">{prod.unitName || 'حبة'}</option>}
                                {unitsList.map((u) => (
                                  <option key={u.id} value={String(u.id)}>
                                    {u.name}
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* Attributes / Variants Column (inline button opens lazy editor) */}
                            <td className="py-3 px-3 min-w-[160px]">
                              <div className="space-y-1.5">
                                {prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    <span className="px-2 py-0.5 rounded-lg bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-[10px] font-extrabold">
                                      {prod.variants.length} خيارات
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-[11px] font-bold text-[#54656F] block">
                                    بدون خصائص (مباشر)
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void openVariantsModal(prod)}
                                  className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-[11px] font-extrabold transition-colors"
                                >
                                  إدارة الخصائص
                                </button>
                              </div>
                            </td>

                            {/* Row Controls */}
                            <td className="py-3 px-3 min-w-[190px]">
                              {confirmDeleteProdId === prod.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDeleteProduct(prod.id)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#991B1B] text-[#FFFFFF] text-[11px] font-extrabold"
                                  >
                                    تأكيد الحذف
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteProdId(null)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] text-[#075E54] text-[11px] font-bold"
                                  >
                                    إلغاء
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 text-[11px] font-extrabold">
                                  <button
                                    type="button"
                                    onClick={() => openEditProduct(prod)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#075E54] text-[#FFFFFF] inline-flex items-center gap-1"
                                  >
                                    <Edit3 className="w-3 h-3 text-[#25D366]" />
                                    <span>تعديل</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleToggleProductVisibility(prod)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] inline-flex items-center gap-1"
                                  >
                                    {prod.isActive ? (
                                      <>
                                        <EyeOff className="w-3 h-3" />
                                        <span>إخفاء</span>
                                      </>
                                    ) : (
                                      <>
                                        <Eye className="w-3 h-3 text-[#25D366]" />
                                        <span>إظهار</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteProdId(prod.id)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/25 text-[#991B1B] inline-flex items-center gap-1"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>حذف</span>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {filteredProducts.length > visibleLimit && (
                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + 20)}
                    className="px-6 py-2.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-extrabold"
                  >
                    عرض المزيد ({filteredProducts.length - visibleLimit})
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Product Attributes / Variants Modal */}
      {variantProd && (
        <div className="fixed inset-0 z-50 bg-[#075E54]/45 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] w-full max-w-2xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="bg-[#075E54] text-[#FFFFFF] px-5 py-3.5 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display font-extrabold text-sm sm:text-base">
                  خصائص الصنف: {variantProd.name}
                </h3>
                <p className="text-[11px] text-[#FFFFFF]/80 font-bold">
                  القسم: {catById.get(variantProd.categoryId)?.name || '—'} • كل تركيبة لها سعرها الخاص
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariantProd(null)}
                className="p-2 rounded-xl bg-white/15 hover:bg-white/25"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {variantError && (
                <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
                  {variantError}
                </div>
              )}

              {variantLoading ? (
                <div className="p-8 text-center text-xs font-bold text-[#54656F]">
                  جاري تحميل خصائص القسم...
                </div>
              ) : variantAllowedAttrs.length === 0 ? (
                <div className="p-5 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-center space-y-2">
                  <p className="text-xs font-extrabold text-[#075E54]">
                    لا توجد خصائص مفعلة لهذا القسم حالياً.
                  </p>
                  <p className="text-[11px] font-bold text-[#54656F]">
                    أضف خصائص للقسم من صفحة «الأقسام» → زر «تعديل» (مثل المقاس، اللون، الحجم، الخامة).
                  </p>
                </div>
              ) : (
                <>
                  {/* Add new combination builder */}
                  <div className="bg-[#E7F8EE] rounded-2xl border border-[#25D366] p-4 space-y-3">
                    <p className="text-xs font-extrabold text-[#075E54]">إضافة تركيبة جديدة:</p>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                      {variantAllowedAttrs.map((attr) => (
                        <div key={`new-var-${attr.id}`} className="space-y-1">
                          <label className="text-[11px] font-extrabold text-[#075E54]">{attr.name}</label>
                          <select
                            value={newVarSelections[attr.name] || ''}
                            onChange={(e) =>
                              setNewVarSelections((prev) => ({
                                ...prev,
                                [attr.name]: e.target.value,
                              }))
                            }
                            className="w-full px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                          >
                            <option value="">-- بدون تحديد --</option>
                            {attr.values.map((val) => (
                              <option key={val.id} value={val.value}>
                                {val.value}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                      <div className="space-y-1">
                        <label className="text-[11px] font-extrabold text-[#075E54]">
                          السعر (ريال يمني) *
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={newVarPrice}
                          onChange={(e) => setNewVarPrice(e.target.value)}
                          placeholder="مثال: 15000"
                          className="w-full px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold text-[#075E54]"
                        />
                      </div>

                    </div>
                    <button
                      type="button"
                      onClick={handleAddVariantRow}
                      className="px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>إضافة التركيبة للقائمة</span>
                    </button>
                  </div>

                  {/* Existing combinations list */}
                  <div className="space-y-2">
                    <p className="text-xs font-extrabold text-[#075E54]">
                      التركيبات المضافة ({variantRows.length})
                    </p>
                    {variantRows.length === 0 ? (
                      <div className="p-4 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-center text-xs font-bold text-[#54656F]">
                        لا توجد تركيبات بعد — الصنف يُضاف للسلة مباشرة بدون خطوة الخصائص.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {variantRows.map((row, idx) => (
                          <div
                            key={row.id ? `var-${row.id}` : `new-${row.label}-${idx}`}
                            className="bg-[#F0F2F5] rounded-xl border border-[#DCE3E8] p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs"
                          >
                            <div className="min-w-[160px] flex-1">
                              <p className="font-extrabold text-[#075E54]">{row.label}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min={1}
                                value={row.price}
                                onChange={(e) => {
                                  const nextPrice = Number(e.target.value);
                                  setVariantRows((prev) =>
                                    prev.map((r, i) => (i === idx ? { ...r, price: nextPrice } : r)),
                                  );
                                }}
                                aria-label={`سعر ${row.label}`}
                                className="w-24 px-2 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold text-[#075E54]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setVariantRows((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-2 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/25 text-[#991B1B]"
                                aria-label="حذف التركيبة"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="bg-[#F0F2F5] border-t border-[#DCE3E8] px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVariantProd(null)}
                className="px-4 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleSaveVariants()}
                className="px-5 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5 text-[#25D366]" />
                <span>{variantSaving ? 'جاري الحفظ...' : 'حفظ الخصائص'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
