import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  Edit3,
  Eye,
  EyeOff,
  FolderKanban,
  Layers,
  LayoutGrid,
  Package,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatYER } from '../shared/catalogData.ts';
import { FIVE_SECTOR_TEMPLATES } from '../shared/catalogTemplates3Level.ts';
import { compressImageToWebp } from '../utils/imageCompress.ts';

export interface CatalogCategoryItem {
  id: number;
  parentId?: number | null;
  level?: number;
  name: string;
  emoji: string;
  sortOrder?: number;
}

export interface CatalogProductItem {
  id: number;
  categoryId: number;
  name: string;
  emoji: string;
  description: string;
  price: number;
  thumbUrl: string;
  imageUrl: string;
  isActive: boolean;
}

interface CatalogHierarchyManagerProps {
  storeId: number;
  storeName: string;
  categories: CatalogCategoryItem[];
  products: CatalogProductItem[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

const isLevel1 = (c: CatalogCategoryItem) => !c.parentId && Number(c.level || 1) === 1;

export const CatalogHierarchyManager: React.FC<CatalogHierarchyManagerProps> = ({
  storeId,
  storeName,
  categories,
  products,
  onRefresh,
  onToast,
}) => {
  const level1Sections = useMemo(() => categories.filter(isLevel1), [categories]);
  const level2Groups = useMemo(
    () => categories.filter((c) => Boolean(c.parentId) || Number(c.level || 1) === 2),
    [categories],
  );

  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);

  // Template picker
  const [showTemplates, setShowTemplates] = useState(false);
  const [applyingSector, setApplyingSector] = useState<string | null>(null);

  // Inline Level 1 / Level 2 form
  const [catModalMode, setCatModalMode] = useState<null | 'add_l1' | 'add_l2' | 'edit'>(null);
  const [editingCat, setEditingCat] = useState<CatalogCategoryItem | null>(null);
  const [catName, setCatName] = useState('');
  const [catParentId, setCatParentId] = useState<string>('');
  const [savingCat, setSavingCat] = useState(false);

  // Product form (Level 3)
  const [showProdForm, setShowProdForm] = useState(false);
  const [editingProdId, setEditingProdId] = useState<number | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodGroupId, setProdGroupId] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodImg, setProdImg] = useState('');
  const [prodThumb, setProdThumb] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [savingProd, setSavingProd] = useState(false);
  const prodImgRef = useRef<HTMLInputElement | null>(null);

  // Quick price/qty drafts on cards
  const [priceDrafts, setPriceDrafts] = useState<Record<number, string>>({});
  const [savingProdId, setSavingProdId] = useState<number | null>(null);
  const [togglingProdId, setTogglingProdId] = useState<number | null>(null);

  // Inline 2-step delete confirmation (zero window.confirm)
  const [pendingDelete, setPendingDelete] = useState<{
    type: 'category' | 'product';
    id: number;
    label: string;
  } | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  // Inline feedback error
  const [formError, setFormError] = useState('');

  // Keep selected section valid
  useEffect(() => {
    if (level1Sections.length === 0) {
      setSelectedSectionId(null);
      return;
    }
    if (!selectedSectionId || !level1Sections.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(level1Sections[0].id);
    }
  }, [level1Sections, selectedSectionId]);

  const groupsInSelectedSection = useMemo(
    () =>
      selectedSectionId
        ? level2Groups.filter((g) => g.parentId === selectedSectionId)
        : [],
    [level2Groups, selectedSectionId],
  );

  // Keep selected group valid when switching sections
  useEffect(() => {
    if (groupsInSelectedSection.length === 0) {
      setSelectedGroupId(null);
      return;
    }
    if (!selectedGroupId || !groupsInSelectedSection.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(groupsInSelectedSection[0].id);
    }
  }, [groupsInSelectedSection, selectedGroupId]);

  // Sync quick price drafts from products
  useEffect(() => {
    setPriceDrafts((prev) => {
      const next: Record<number, string> = {};
      for (const p of products) {
        next[p.id] = prev[p.id] !== undefined ? prev[p.id] : p.price > 0 ? String(p.price) : '';
      }
      return next;
    });
  }, [products]);

  const selectedSection = level1Sections.find((s) => s.id === selectedSectionId) || null;
  const selectedGroup = groupsInSelectedSection.find((g) => g.id === selectedGroupId) || null;

  // Products in selected Level 2 group (or legacy products attached directly to selected Level 1 section)
  const visibleProducts = useMemo(() => {
    if (selectedGroupId) {
      return products.filter((p) => p.categoryId === selectedGroupId);
    }
    if (selectedSectionId) {
      return products.filter((p) => p.categoryId === selectedSectionId);
    }
    return [];
  }, [products, selectedGroupId, selectedSectionId]);

  const legacyCountOnSection = useMemo(
    () =>
      selectedSectionId
        ? products.filter((p) => p.categoryId === selectedSectionId).length
        : 0,
    [products, selectedSectionId],
  );

  const countProductsInSection = (sectionId: number) => {
    const childIds = new Set(
      level2Groups.filter((g) => g.parentId === sectionId).map((g) => g.id),
    );
    return products.filter((p) => p.categoryId === sectionId || childIds.has(p.categoryId)).length;
  };

  const countProductsInGroup = (groupId: number) =>
    products.filter((p) => p.categoryId === groupId).length;

  // Open Level 1 / Level 2 forms
  const openAddSection = () => {
    setFormError('');
    setEditingCat(null);
    setCatName('');
    setCatParentId('');
    setCatModalMode('add_l1');
    setShowProdForm(false);
  };

  const openAddGroup = () => {
    setFormError('');
    if (level1Sections.length === 0) {
      setFormError('أضف قسم رئيسي أولاً لتضع بداخله مجموعة سلع');
      openAddSection();
      return;
    }
    setEditingCat(null);
    setCatName('');
    setCatParentId(String(selectedSectionId || level1Sections[0].id));
    setCatModalMode('add_l2');
    setShowProdForm(false);
  };

  const openEditCategory = (cat: CatalogCategoryItem) => {
    setFormError('');
    setEditingCat(cat);
    setCatName(cat.name);
    setCatParentId(cat.parentId ? String(cat.parentId) : '');
    setCatModalMode('edit');
    setShowProdForm(false);
  };

  const closeCatModal = () => {
    setCatModalMode(null);
    setEditingCat(null);
    setCatName('');
    setCatParentId('');
    setFormError('');
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCat) return;
    setFormError('');
    const clean = catName.trim();
    if (clean.length < 2) {
      setFormError('يرجى كتابة اسم واضح (حرفين على الأقل)');
      return;
    }

    setSavingCat(true);
    try {
      if (catModalMode === 'edit' && editingCat) {
        const body: Record<string, unknown> = { name: clean };
        if (editingCat.parentId && catParentId) {
          body.parentId = Number(catParentId);
        }
        const res = await authFetch(`/api/merchant/store/${storeId}/categories/${editingCat.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setFormError(json.error || 'تعذر حفظ التعديل');
          return;
        }
        closeCatModal();
        onToast('تم الحفظ بنجاح');
        await onRefresh();
        return;
      }

      const isL2 = catModalMode === 'add_l2';
      const parentIdVal = isL2 ? Number(catParentId || selectedSectionId || 0) : null;
      if (isL2 && !parentIdVal) {
        setFormError('يرجى اختيار القسم الرئيسي');
        return;
      }

      const res = await authFetch(`/api/merchant/store/${storeId}/categories`, {
        method: 'POST',
        body: JSON.stringify({
          name: clean,
          parentId: parentIdVal,
          emoji: isL2 ? '📦' : '🗂️',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        category?: CatalogCategoryItem;
        error?: string;
      };
      if (!res.ok || !json.category) {
        setFormError(json.error || 'تعذر الإضافة حالياً');
        return;
      }

      const savedCat = json.category;
      if (isL2 && parentIdVal) {
        setSelectedSectionId(parentIdVal);
        setSelectedGroupId(savedCat.id);
      } else {
        setSelectedSectionId(savedCat.id);
        setSelectedGroupId(null);
      }
      closeCatModal();
      onToast('تم الحفظ بنجاح');
      await onRefresh();
    } catch {
      setFormError('تعذر الاتصال بالخادم حالياً');
    } finally {
      setSavingCat(false);
    }
  };

  // Product form helpers (Level 3)
  const openAddProduct = () => {
    setFormError('');
    setEditingProdId(null);
    setProdName('');
    setProdPrice('');
    setProdDesc('');
    setProdImg('');
    setProdThumb('');
    const targetId = selectedGroupId || selectedSectionId || categories[0]?.id || '';
    setProdGroupId(targetId ? String(targetId) : '');
    setShowProdForm(true);
    setCatModalMode(null);
  };

  const openEditProduct = (prod: CatalogProductItem) => {
    setFormError('');
    setEditingProdId(prod.id);
    setProdName(prod.name);
    setProdGroupId(String(prod.categoryId));
    setProdPrice(prod.price > 0 ? String(prod.price) : '');
    setProdDesc(prod.description || '');
    setProdImg(prod.imageUrl || '');
    setProdThumb(prod.thumbUrl || prod.imageUrl || '');
    setShowProdForm(true);
    setCatModalMode(null);
  };

  const closeProdForm = () => {
    setShowProdForm(false);
    setEditingProdId(null);
    setFormError('');
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImg(true);
    setFormError('');
    try {
      const compressed = await compressImageToWebp(file);
      const res = await authFetch(`/api/merchant/store/${storeId}/upload-webp`, {
        method: 'POST',
        body: JSON.stringify({
          dataUrl: compressed.dataUrl,
          thumbDataUrl: compressed.thumbDataUrl,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        imageUrl?: string;
        url?: string;
        thumbUrl?: string;
        error?: string;
      };
      const uploadedUrl = json.imageUrl || json.url || '';
      if (!res.ok || !uploadedUrl) {
        setFormError(json.error || 'تعذر رفع الصورة');
        return;
      }
      setProdImg(uploadedUrl);
      setProdThumb(json.thumbUrl || uploadedUrl);
      onToast('تم ضغط ورفع الصورة');
    } catch {
      setFormError('تعذر ضغط الصورة حالياً');
    } finally {
      setUploadingImg(false);
      if (prodImgRef.current) prodImgRef.current.value = '';
    }
  };

  const notifyStorefrontSync = () => {
    try {
      window.localStorage.setItem('suhail_storefront_sync', String(Date.now()));
    } catch {
      // ignore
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

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProd) return;
    setFormError('');
    const clean = prodName.trim();
    if (clean.length < 2) {
      setFormError('يرجى كتابة اسم الصنف');
      return;
    }
    const catIdNum = Number(prodGroupId || selectedGroupId || selectedSectionId || 0);
    if (!catIdNum || !categories.some((c) => c.id === catIdNum)) {
      setFormError('اختر قسماً موجوداً داخل متجرك أولاً');
      return;
    }
    if (!isValidImageUrlOrEmpty(prodImg)) {
      setFormError('رابط الصورة غير صالح — اتركه فارغاً أو أدخل رابطاً يبدأ بـ https:// أو http://');
      return;
    }

    setSavingProd(true);
    try {
      const numPrice = prodPrice.trim() ? Math.max(0, Number(prodPrice) || 0) : 0;

      const url = editingProdId
        ? `/api/merchant/store/${storeId}/products/${editingProdId}`
        : `/api/merchant/store/${storeId}/products`;
      const method = editingProdId ? 'PATCH' : 'POST';

      const cleanImg = prodImg.trim();
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          name: clean,
          categoryId: catIdNum,
          price: numPrice,
          description: prodDesc.trim(),
          imageUrl: cleanImg,
          thumbUrl: (prodThumb || cleanImg).trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFormError(json.error || 'تعذر حفظ الصنف');
        return;
      }

      const targetCat = categories.find((c) => c.id === catIdNum);
      if (targetCat?.parentId) {
        setSelectedSectionId(targetCat.parentId);
        setSelectedGroupId(targetCat.id);
      } else if (targetCat) {
        setSelectedSectionId(targetCat.id);
      }

      if (editingProdId) {
        setPriceDrafts((prev) => ({
          ...prev,
          [editingProdId]: numPrice > 0 ? String(numPrice) : '',
        }));
      }

      closeProdForm();
      notifyStorefrontSync();
      onToast('تم الحفظ بنجاح');
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ الصنف');
    } finally {
      setSavingProd(false);
    }
  };

  const handleQuickSaveProduct = async (prod: CatalogProductItem) => {
    if (savingProdId === prod.id) return;
    setSavingProdId(prod.id);
    setFormError('');
    try {
      const rawPrice = priceDrafts[prod.id] ?? '';
      const numPrice = rawPrice.trim() ? Math.max(0, Number(rawPrice) || 0) : 0;
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prod.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ price: numPrice }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        notifyStorefrontSync();
        onToast(json.message || 'تم الحفظ بنجاح');
        await onRefresh();
      } else {
        setFormError(json.error || `خطأ HTTP ${res.status} أثناء حفظ السعر`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ السعر');
    } finally {
      setSavingProdId(null);
    }
  };

  const handleToggleProductVisibility = async (prod: CatalogProductItem) => {
    if (togglingProdId === prod.id) return;
    setTogglingProdId(prod.id);
    setFormError('');
    try {
      const nextActive = !prod.isActive;
      const res = await authFetch(`/api/merchant/store/${storeId}/products/${prod.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        notifyStorefrontSync();
        onToast(json.message || 'تم الحفظ بنجاح');
        await onRefresh();
      } else {
        setFormError(json.error || `خطأ HTTP ${res.status} أثناء تحديث حالة الصنف`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة الصنف');
    } finally {
      setTogglingProdId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const key = `${pendingDelete.type}-${pendingDelete.id}`;
    if (deletingKey === key) return;
    setDeletingKey(key);
    setFormError('');
    try {
      const endpoint =
        pendingDelete.type === 'category'
          ? `/api/merchant/store/${storeId}/categories/${pendingDelete.id}`
          : `/api/merchant/store/${storeId}/products/${pendingDelete.id}`;
      const res = await authFetch(endpoint, { method: 'DELETE' });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (res.ok) {
        setPendingDelete(null);
        notifyStorefrontSync();
        onToast(json.message || 'تم الحذف بنجاح');
        await onRefresh();
      } else {
        setFormError(json.error || `خطأ HTTP ${res.status} أثناء الحذف`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء الحذف');
    } finally {
      setDeletingKey(null);
    }
  };

  const handleApplyTemplate = async (sectorKey: string) => {
    if (applyingSector) return;
    setApplyingSector(sectorKey);
    setFormError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/apply-template`, {
        method: 'POST',
        body: JSON.stringify({ sector: sectorKey, mode: 'append' }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setFormError(json.error || `خطأ HTTP ${res.status} أثناء تحميل القالب`);
        return;
      }
      setShowTemplates(false);
      onToast(json.message || 'تم الحفظ بنجاح');
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحميل القالب');
    } finally {
      setApplyingSector(null);
    }
  };

  const availableGroupsForSelect = level2Groups.map((g) => {
    const parent = level1Sections.find((s) => s.id === g.parentId);
    return {
      id: g.id,
      label: parent ? `${parent.name} ← ${g.name}` : g.name,
    };
  });

  return (
    <div className="space-y-5">
      {/* Top Executive Toolbar */}
      <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#075E54] shrink-0" />
            <h2 className="font-display font-extrabold text-base sm:text-lg text-[#075E54]">
              الأقسام والسلع — {storeName}
            </h2>
          </div>
          <p className="text-xs text-[#54656F] flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{level1Sections.length} أقسام رئيسية</span>
            <span>·</span>
            <span>{level2Groups.length} مجموعات سلع</span>
            <span>·</span>
            <span>{products.length} سلعة</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAddSection}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-[#075E54]" />
            <span>إضافة قسم</span>
          </button>

          <button
            type="button"
            onClick={openAddGroup}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <FolderKanban className="w-3.5 h-3.5 text-[#075E54]" />
            <span>إضافة مجموعة سلع</span>
          </button>

          <button
            type="button"
            onClick={openAddProduct}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة سلعة</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTemplates((v) => !v)}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              showTemplates
                ? 'bg-[#075E54] border-[#075E54] text-[#FFFFFF]'
                : 'bg-[#FFFFFF] border-[#075E54]/30 text-[#075E54] hover:bg-[#E7F8EE]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>قوالب 5 قطاعات</span>
          </button>
        </div>
      </div>

      {/* Inline Error Alert */}
      {formError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/25 text-[#991B1B] text-xs font-bold"
        >
          <span>{formError}</span>
          <button
            type="button"
            onClick={() => setFormError('')}
            className="p-1 rounded-lg hover:bg-[#FEE2E2]"
            aria-label="إغلاق"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Inline 2-step Delete Confirmation */}
      {pendingDelete && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 rounded-2xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B]">
          <p className="text-xs font-bold">
            تأكيد حذف «{pendingDelete.label}»
            {pendingDelete.type === 'category' ? ' وجميع العناصر التابعة له داخل متجرك؟' : '؟'}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="px-3 py-1.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={deletingKey === `${pendingDelete.type}-${pendingDelete.id}`}
              onClick={handleConfirmDelete}
              className="px-3.5 py-1.5 rounded-xl bg-[#991B1B] text-[#FFFFFF] text-xs font-extrabold disabled:opacity-60"
            >
              {deletingKey === `${pendingDelete.type}-${pendingDelete.id}`
                ? 'جاري الحذف...'
                : 'تأكيد الحذف'}
            </button>
          </div>
        </div>
      )}

      {/* 5-Sector Ready Templates Picker */}
      {showTemplates && (
        <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display font-extrabold text-sm text-[#075E54]">
                القوالب الجاهزة — 5 قطاعات (3 مستويات)
              </h3>
              <p className="text-xs text-[#54656F] mt-0.5">
                اختر قطاعك ليُضاف هيكل الأقسام ومجموعات السلع والسلع الجاهزة بدون سعر، وتحدد السعر لكل سلعة لاحقاً.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTemplates(false)}
              className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {FIVE_SECTOR_TEMPLATES.map((sector) => {
              const groupsCount = sector.sections.reduce((acc, s) => acc + s.groups.length, 0);
              const itemsCount = sector.sections.reduce(
                (acc, s) => acc + s.groups.reduce((gAcc, g) => gAcc + g.items.length, 0),
                0,
              );
              const busy = applyingSector === sector.key;
              return (
                <div
                  key={sector.key}
                  className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="text-2xl">{sector.emoji}</div>
                    <h4 className="font-display font-extrabold text-sm text-[#075E54]">
                      {sector.label}
                    </h4>
                    <p className="text-[11px] text-[#54656F] leading-relaxed">
                      {sector.sections.length} أقسام · {groupsCount} مجموعات · {itemsCount} سلعة
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(applyingSector)}
                    onClick={() => handleApplyTemplate(sector.key)}
                    className="w-full py-2 px-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold transition-colors disabled:opacity-60"
                  >
                    {busy ? 'جاري التحميل...' : 'تحميل القالب'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Add / Edit Level 1 Section or Level 2 Product Group Form */}
      {catModalMode && (
        <form
          onSubmit={handleSaveCategory}
          className="bg-[#F0F2F5] rounded-2xl border border-[#25D366] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-extrabold text-sm text-[#075E54]">
              {catModalMode === 'add_l1'
                ? 'المستوى 1 — إضافة قسم رئيسي (مجموعة أقسام)'
                : catModalMode === 'add_l2'
                  ? 'المستوى 2 — إضافة مجموعة سلع داخل قسم'
                  : editingCat?.parentId
                    ? 'تعديل مجموعة السلع'
                    : 'تعديل القسم الرئيسي'}
            </h3>
            <button
              type="button"
              onClick={closeCatModal}
              className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {formError && (
            <div role="alert" className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
              {formError}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-bold text-[#075E54] mb-1.5">
                {catModalMode === 'add_l2' || (catModalMode === 'edit' && editingCat?.parentId)
                  ? 'اسم مجموعة السلع'
                  : 'اسم القسم الرئيسي'}
              </label>
              <input
                type="text"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder={
                  catModalMode === 'add_l2' || (catModalMode === 'edit' && editingCat?.parentId)
                    ? 'مثال: عصائر'
                    : 'مثال: مشروبات'
                }
                maxLength={80}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366]"
                required
              />
            </div>

            {(catModalMode === 'add_l2' || (catModalMode === 'edit' && editingCat?.parentId)) && (
              <div>
                <label className="block font-bold text-[#075E54] mb-1.5">تابع للقسم الرئيسي</label>
                <select
                  value={catParentId}
                  onChange={(e) => setCatParentId(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
                  required
                >
                  {level1Sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeCatModal}
              className="px-4 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={savingCat}
              className="px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingCat ? 'جاري الحفظ...' : 'حفظ'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Add / Edit Level 3 Product Form */}
      {showProdForm && (
        <form
          onSubmit={handleSaveProduct}
          className="bg-[#F0F2F5] rounded-2xl border border-[#25D366] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-extrabold text-sm text-[#075E54]">
              {editingProdId ? 'المستوى 3 — تعديل السلعة' : 'المستوى 3 — إضافة سلعة جديدة'}
            </h3>
            <button
              type="button"
              onClick={closeProdForm}
              className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {formError && (
            <div role="alert" className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold">
              {formError}
            </div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-bold text-[#075E54] mb-1.5">اسم السلعة</label>
              <input
                type="text"
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="مثال: عصير مانجو"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366]"
              />
            </div>

            <div>
              <label className="block font-bold text-[#075E54] mb-1.5">المجموعة / القسم</label>
              <select
                value={prodGroupId}
                onChange={(e) => setProdGroupId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
              >
                {availableGroupsForSelect.length > 0 && (
                  <optgroup label="مجموعات السلع (المستوى 2)">
                    {availableGroupsForSelect.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {level1Sections.length > 0 && (
                  <optgroup label="الأقسام الرئيسية (المستوى 1)">
                    {level1Sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#075E54] mb-1.5">السعر (اختياري — ريال يمني)</label>
              <input
                type="number"
                min={0}
                value={prodPrice}
                onChange={(e) => setProdPrice(e.target.value)}
                placeholder="بدون سعر"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366]"
              />
            </div>

          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="text"
              dir="ltr"
              value={prodImg}
              onChange={(e) => {
                setProdImg(e.target.value);
                setProdThumb(e.target.value);
              }}
              placeholder="رابط صورة (اختياري)"
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums font-semibold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366]"
            />
            <input
              type="text"
              value={prodDesc}
              onChange={(e) => setProdDesc(e.target.value)}
              placeholder="وصف الصنف (اختياري)"
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-medium text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <input
                ref={prodImgRef}
                type="file"
                accept="image/*"
                onChange={handleUploadImage}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingImg}
                onClick={() => prodImgRef.current?.click()}
                className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Camera className="w-4 h-4 text-[#075E54]" />
                <span>{uploadingImg ? 'جاري الضغط...' : prodImg ? 'تغيير الصورة' : 'رفع صورة'}</span>
              </button>
              {(prodThumb || prodImg) && (
                <img
                  src={prodThumb || prodImg}
                  alt="معاينة"
                  className="w-10 h-10 rounded-xl object-cover border border-[#25D366]"
                />
              )}
            </div>

            <button
              type="submit"
              className="min-h-[42px] px-5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingProd ? 'جاري الحفظ...' : 'حفظ الصنف'}</span>
            </button>
          </div>
        </form>
      )}

      {/* 3-Level Explorer Grid */}
      {level1Sections.length === 0 ? (
        <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 sm:p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#FFFFFF] border border-[#DCE3E8] flex items-center justify-center mx-auto">
            <Layers className="w-7 h-7 text-[#075E54]" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display font-extrabold text-lg text-[#075E54]">
              ابدأ بترتيب أقسام متجرك على 3 مستويات
            </h3>
            <p className="text-xs text-[#54656F] max-w-md mx-auto">
              المستوى 1: مجموعة أقسام ← المستوى 2: مجموعة سلع ← المستوى 3: السلع نفسها (بدون سعر حتى تحدده بنفسك).
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowTemplates(true)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4" />
              <span>اختيار قالب جاهز (5 قطاعات)</span>
            </button>
            <button
              type="button"
              onClick={openAddSection}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة قسم يدوياً</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid lg:grid-cols-12 gap-4 items-start">
          {/* LEVEL 1: Sections (مجموعة اقسام) */}
          <section className="lg:col-span-3 bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-md bg-[#075E54] text-[#FFFFFF] text-[11px] font-bold flex items-center justify-center">
                  1
                </span>
                <h3 className="font-display font-extrabold text-xs text-[#075E54]">
                  مجموعة أقسام
                </h3>
              </div>
              <button
                type="button"
                onClick={openAddSection}
                className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE]"
                title="إضافة قسم رئيسي"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {level1Sections.map((sec) => {
                const active = sec.id === selectedSectionId;
                const childGroupsCount = level2Groups.filter((g) => g.parentId === sec.id).length;
                const prodCount = countProductsInSection(sec.id);
                return (
                  <div
                    key={sec.id}
                    className={`rounded-xl border p-2.5 transition-colors ${
                      active
                        ? 'bg-[#075E54] border-[#075E54] text-[#FFFFFF]'
                        : 'bg-[#FFFFFF] border-[#DCE3E8] text-[#075E54] hover:border-[#25D366]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSectionId(sec.id)}
                      className="w-full text-right flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-xs truncate">
                          {sec.emoji ? `${sec.emoji} ` : ''}
                          {sec.name}
                        </p>
                        <p
                          className={`text-[10px] mt-0.5 ${
                            active ? 'text-[#FFFFFF]/80' : 'text-[#54656F]'
                          }`}
                        >
                          {childGroupsCount} مجموعات · {prodCount} سلع
                        </p>
                      </div>
                      <ChevronLeft
                        className={`w-4 h-4 shrink-0 ${active ? 'text-[#25D366]' : 'text-[#54656F]/60'}`}
                      />
                    </button>

                    <div className="flex items-center justify-end gap-1 mt-2 pt-2 border-t border-current/10">
                      <button
                        type="button"
                        onClick={() => openEditCategory(sec)}
                        className={`p-1 rounded-md text-[10px] ${
                          active
                            ? 'hover:bg-[#FFFFFF]/15 text-[#FFFFFF]'
                            : 'hover:bg-[#F0F2F5] text-[#075E54]'
                        }`}
                        title="تعديل القسم"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDelete({ type: 'category', id: sec.id, label: sec.name })
                        }
                        className={`p-1 rounded-md ${
                          active
                            ? 'hover:bg-[#FFFFFF]/15 text-[#FFFFFF]'
                            : 'hover:bg-[#FEF2F2] text-[#991B1B]'
                        }`}
                        title="حذف القسم"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* LEVEL 2: Product Groups (مجموعة سلع) */}
          <section className="lg:col-span-3 bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#075E54] text-[#FFFFFF] text-[11px] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <h3 className="font-display font-extrabold text-xs text-[#075E54] truncate">
                  {selectedSection ? `مجموعات ${selectedSection.name}` : 'مجموعة سلع'}
                </h3>
              </div>
              <button
                type="button"
                onClick={openAddGroup}
                className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE] shrink-0"
                title="إضافة مجموعة سلع"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {groupsInSelectedSection.length === 0 ? (
              <div className="bg-[#FFFFFF] rounded-xl border border-dashed border-[#DCE3E8] p-5 text-center space-y-2.5">
                <LayoutGrid className="w-6 h-6 text-[#54656F]/60 mx-auto" />
                <p className="text-[11px] text-[#54656F]">
                  لا توجد مجموعات سلع داخل «{selectedSection?.name || ''}» بعد
                </p>
                <button
                  type="button"
                  onClick={openAddGroup}
                  className="px-3 py-1.5 rounded-lg bg-[#25D366] text-[#054640] text-[11px] font-extrabold"
                >
                  + إضافة مجموعة سلع
                </button>
                {legacyCountOnSection > 0 && (
                  <p className="text-[10px] text-[#075E54] font-bold">
                    تظهر {legacyCountOnSection} سلعة مباشرة بالعمود المجاور
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                {groupsInSelectedSection.map((grp) => {
                  const active = grp.id === selectedGroupId;
                  const count = countProductsInGroup(grp.id);
                  return (
                    <div
                      key={grp.id}
                      className={`rounded-xl border p-2.5 transition-colors ${
                        active
                          ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
                          : 'bg-[#FFFFFF] border-[#DCE3E8] text-[#075E54] hover:border-[#25D366]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedGroupId(grp.id)}
                        className="w-full text-right flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-xs truncate">
                            {grp.emoji ? `${grp.emoji} ` : ''}
                            {grp.name}
                          </p>
                          <p className="text-[10px] text-[#54656F] mt-0.5">{count} سلعة</p>
                        </div>
                        <ChevronLeft
                          className={`w-4 h-4 shrink-0 ${
                            active ? 'text-[#075E54]' : 'text-[#54656F]/60'
                          }`}
                        />
                      </button>

                      <div className="flex items-center justify-end gap-1 mt-2 pt-2 border-t border-[#DCE3E8]/70">
                        <button
                          type="button"
                          onClick={() => openEditCategory(grp)}
                          className="p-1 rounded-md hover:bg-[#F0F2F5] text-[#075E54]"
                          title="تعديل المجموعة"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingDelete({ type: 'category', id: grp.id, label: grp.name })
                          }
                          className="p-1 rounded-md hover:bg-[#FEF2F2] text-[#991B1B]"
                          title="حذف المجموعة"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* LEVEL 3: Products inside Selected Group (السلع نفسها) */}
          <section className="lg:col-span-6 bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-5 h-5 rounded-md bg-[#25D366] text-[#054640] text-[11px] font-extrabold flex items-center justify-center shrink-0">
                  3
                </span>
                <h3 className="font-display font-extrabold text-xs sm:text-sm text-[#075E54] truncate">
                  {selectedSection?.name}
                  {selectedGroup ? ` ← ${selectedGroup.name}` : ''}
                </h3>
              </div>
              <button
                type="button"
                onClick={openAddProduct}
                className="px-3 py-1.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة سلعة هنا</span>
              </button>
            </div>

            {visibleProducts.length === 0 ? (
              <div className="bg-[#FFFFFF] rounded-xl border border-dashed border-[#DCE3E8] p-8 text-center space-y-2.5">
                <Package className="w-8 h-8 text-[#54656F]/50 mx-auto" />
                <p className="text-xs font-bold text-[#075E54]">لا توجد سلع في هذه المجموعة بعد</p>
                <p className="text-[11px] text-[#54656F]">
                  أضف سلعة جديدة بدون سعر أو بسعر محدد بالريال اليمني.
                </p>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {visibleProducts.map((prod) => (
                  <article
                    key={prod.id}
                    className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3.5 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      {prod.thumbUrl || prod.imageUrl ? (
                        <img
                          src={prod.thumbUrl || prod.imageUrl}
                          alt={prod.name}
                          loading="lazy"
                          className="w-12 h-12 rounded-xl object-cover shrink-0 border border-[#DCE3E8]"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] flex items-center justify-center text-xl shrink-0">
                          {prod.emoji || '📦'}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h4 className="font-display font-bold text-xs sm:text-sm text-[#075E54] truncate">
                            {prod.name}
                          </h4>
                          {!prod.isActive && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#F0F2F5] text-[#54656F] shrink-0">
                              مخفي
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              prod.price > 0
                                ? 'bg-[#E7F8EE] text-[#075E54]'
                                : 'bg-[#F0F2F5] text-[#54656F]'
                            }`}
                          >
                            {prod.price > 0 ? formatYER(prod.price) : 'بدون سعر'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        min={0}
                        value={priceDrafts[prod.id] ?? ''}
                        onChange={(e) =>
                          setPriceDrafts((prev) => ({ ...prev, [prod.id]: e.target.value }))
                        }
                        placeholder="السعر (ريال يمني)"
                        aria-label={`سعر ${prod.name}`}
                        className="px-2.5 py-2 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums font-bold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingProdId === prod.id}
                        onClick={() => handleQuickSaveProduct(prod)}
                        className="flex-1 min-w-[90px] py-2 px-3 rounded-lg bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold transition-colors disabled:opacity-60"
                      >
                        {savingProdId === prod.id ? 'جاري...' : 'تعديل السعر'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditProduct(prod)}
                        className="px-2.5 py-2 rounded-lg bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1"
                        title="تعديل الصنف"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[#25D366]" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        disabled={togglingProdId === prod.id}
                        onClick={() => handleToggleProductVisibility(prod)}
                        className="px-2.5 py-2 rounded-lg bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold inline-flex items-center gap-1"
                        title={prod.isActive ? 'إخفاء الصنف عن الزبون' : 'إظهار الصنف للزبون'}
                      >
                        {prod.isActive ? (
                          <>
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>إخفاء</span>
                          </>
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            <span>إظهار</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingDelete({ type: 'product', id: prod.id, label: prod.name })
                        }
                        className="px-2.5 py-2 rounded-lg bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#DC2626]/20 text-[#991B1B] text-xs font-bold inline-flex items-center gap-1"
                        title="حذف الصنف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
