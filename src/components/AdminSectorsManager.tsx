import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatYER } from '../shared/catalogData.ts';

interface GlobalTemplateItem {
  key: string;
  name: string;
  emoji: string;
  imageUrl?: string;
  price?: number;
  description?: string;
  isActive?: boolean;
}

interface GlobalTemplateCategory {
  key: string;
  name: string;
  emoji: string;
  imageUrl?: string;
  isActive?: boolean;
  itemsCount: number;
  items?: GlobalTemplateItem[];
}

interface GlobalSectorSummary {
  key: string;
  label: string;
  emoji: string;
  imageUrl?: string;
  isBuiltin: boolean;
  categoriesCount: number;
  itemsCount: number;
  categories: GlobalTemplateCategory[];
}

interface AdminSectorsManagerProps {
  onBack: () => void;
  onShowToast: (msg: string, variant?: 'approve' | 'reject') => void;
}

type ManagerView = 'list' | 'categories' | 'items';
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

export const AdminSectorsManager: React.FC<AdminSectorsManagerProps> = ({
  onBack,
  onShowToast,
}) => {
  const [sectors, setSectors] = useState<GlobalSectorSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Navigation stack: list -> categories | items
  const [viewMode, setViewMode] = useState<ManagerView>('list');
  const [activeSectorKey, setActiveSectorKey] = useState<string | null>(null);
  const [filterCategoryKey, setFilterCategoryKey] = useState<string>('');
  const [cameFromCategories, setCameFromCategories] = useState(false);

  // Search, sort & pagination (20 items initial + عرض المزيد)
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortMode>('best_selling');
  const [visibleLimit, setVisibleLimit] = useState(20);

  // Sector create / delete state
  const [newLabel, setNewLabel] = useState('');
  const [newEmoji, setNewEmoji] = useState('🏪');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newItemsCsv, setNewItemsCsv] = useState('');
  const [creatingSector, setCreatingSector] = useState(false);
  const [confirmDeleteSectorKey, setConfirmDeleteSectorKey] = useState<string | null>(null);

  // Category add / edit / delete state
  const [showCatForm, setShowCatForm] = useState(false);
  const [editingCatKey, setEditingCatKey] = useState<string | null>(null);
  const [catName, setCatName] = useState('');
  const [catEmoji, setCatEmoji] = useState('📦');
  const [catImageUrl, setCatImageUrl] = useState('');
  const [confirmDeleteCatKey, setConfirmDeleteCatKey] = useState<string | null>(null);

  // Item add / edit / delete state
  const [showItemForm, setShowItemForm] = useState(false);
  const [editingItemRef, setEditingItemRef] = useState<{ catKey: string; itemKey: string } | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemCatKey, setItemCatKey] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemEmoji, setItemEmoji] = useState('📦');
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [confirmDeleteItemRef, setConfirmDeleteItemRef] = useState<string | null>(null);

  const loadSectors = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/sectors', { cache: 'no-store' });
      const json = (await res.json().catch(() => ({}))) as { sectors?: GlobalSectorSummary[] };
      if (Array.isArray(json.sectors)) {
        setSectors(json.sectors);
      }
    } catch {
      setError('تعذر تحميل الأقسام العامة حالياً');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSectors();
  }, [loadSectors]);

  const activeSector = useMemo(
    () => sectors.find((s) => s.key === activeSectorKey) || null,
    [sectors, activeSectorKey],
  );

  const persistSectorCategories = async (
    sector: GlobalSectorSummary,
    nextCategories: GlobalTemplateCategory[],
    toastMsg: string,
  ) => {
    setSaving(true);
    setError('');
    try {
      const res = await authFetch(`/api/admin/sectors/${encodeURIComponent(sector.key)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          label: sector.label,
          emoji: sector.emoji,
          imageUrl: sector.imageUrl || '',
          categories: nextCategories.map((c) => ({
            key: c.key,
            name: c.name,
            emoji: c.emoji,
            imageUrl: optimizeThumbUrl(c.imageUrl),
            isActive: c.isActive !== false,
            items: (c.items || []).map((it) => ({
              key: it.key,
              name: it.name,
              emoji: it.emoji || c.emoji || '📦',
              imageUrl: optimizeThumbUrl(it.imageUrl || c.imageUrl),
              price: Math.max(0, Number(it.price || 0) || 0),
              description: it.description || '',
              isActive: it.isActive !== false,
            })),
          })),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        sector?: GlobalSectorSummary;
        error?: string;
      };
      if (!res.ok) {
        setError(json.error || 'تعذر حفظ التعديل في القالب العام');
        return false;
      }
      if (json.sector) {
        setSectors((prev) => prev.map((s) => (s.key === sector.key ? json.sector! : s)));
      } else {
        await loadSectors();
      }
      onShowToast(toastMsg, 'approve');
      return true;
    } catch {
      setError('تعذر الاتصال بالخادم حالياً');
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Single-step Back navigation
  const handleStepBack = () => {
    setError('');
    setShowCatForm(false);
    setShowItemForm(false);
    setConfirmDeleteCatKey(null);
    setConfirmDeleteItemRef(null);
    setSearchQuery('');
    setVisibleLimit(20);
    if (viewMode === 'items' && cameFromCategories) {
      setFilterCategoryKey('');
      setCameFromCategories(false);
      setViewMode('categories');
      return;
    }
    if (viewMode === 'categories' || viewMode === 'items') {
      setActiveSectorKey(null);
      setFilterCategoryKey('');
      setCameFromCategories(false);
      setViewMode('list');
      return;
    }
    onBack();
  };

  const openSectorCategories = (sectorKey: string) => {
    setActiveSectorKey(sectorKey);
    setFilterCategoryKey('');
    setSearchQuery('');
    setShowCatForm(false);
    setShowItemForm(false);
    setCameFromCategories(false);
    setViewMode('categories');
  };

  const openSectorItems = (sectorKey: string, catKey = '', fromCats = false) => {
    setActiveSectorKey(sectorKey);
    setFilterCategoryKey(catKey);
    setSearchQuery('');
    setSortBy('best_selling');
    setVisibleLimit(20);
    setShowCatForm(false);
    setShowItemForm(false);
    setCameFromCategories(fromCats);
    setViewMode('items');
  };

  // Create brand-new global sector
  const handleAddSector = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    if (label.length < 2) {
      setError('يرجى كتابة اسم نوع المتجر الجديد');
      return;
    }
    setCreatingSector(true);
    setError('');
    try {
      const catNameVal = newCategoryName.trim();
      const items = newItemsCsv
        .split(/[،,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await authFetch('/api/admin/sectors', {
        method: 'POST',
        body: JSON.stringify({
          label,
          emoji: newEmoji.trim() || '🏪',
          categories: catNameVal
            ? [{ name: catNameVal, emoji: newEmoji.trim() || '📦', items }]
            : [],
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'تعذر إضافة القسم العام');
        return;
      }
      setNewLabel('');
      setNewEmoji('🏪');
      setNewCategoryName('');
      setNewItemsCsv('');
      onShowToast('تم إضافة القسم العام بنجاح', 'approve');
      await loadSectors();
    } catch {
      setError('تعذر الاتصال بالخادم');
    } finally {
      setCreatingSector(false);
    }
  };

  const handleDeleteSector = async (key: string) => {
    setSaving(true);
    setError('');
    try {
      const res = await authFetch(`/api/admin/sectors/${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || 'تعذر حذف القسم العام');
        return;
      }
      setConfirmDeleteSectorKey(null);
      onShowToast('تم حذف القسم العام من القالب فقط', 'approve');
      await loadSectors();
    } finally {
      setSaving(false);
    }
  };

  // Category CRUD inside active sector
  const openAddCategory = () => {
    setEditingCatKey(null);
    setCatName('');
    setCatEmoji(activeSector?.emoji || '📦');
    setCatImageUrl('');
    setShowCatForm(true);
  };

  const openEditCategory = (cat: GlobalTemplateCategory) => {
    setEditingCatKey(cat.key);
    setCatName(cat.name);
    setCatEmoji(cat.emoji || '📦');
    setCatImageUrl(cat.imageUrl || '');
    setShowCatForm(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSector) return;
    const cleanName = catName.trim();
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم قسم واضح (حرفان على الأقل)');
      return;
    }
    let nextCategories: GlobalTemplateCategory[];
    if (editingCatKey) {
      nextCategories = activeSector.categories.map((c) =>
        c.key === editingCatKey
          ? {
              ...c,
              name: cleanName,
              emoji: catEmoji.trim() || '📦',
              imageUrl: optimizeThumbUrl(catImageUrl),
            }
          : c,
      );
    } else {
      const newCat: GlobalTemplateCategory = {
        key: `${activeSector.key}_c_${Date.now().toString(36)}`,
        name: cleanName,
        emoji: catEmoji.trim() || '📦',
        imageUrl: optimizeThumbUrl(catImageUrl || activeSector.imageUrl),
        isActive: true,
        itemsCount: 0,
        items: [],
      };
      nextCategories = [...activeSector.categories, newCat];
    }
    const ok = await persistSectorCategories(
      activeSector,
      nextCategories,
      editingCatKey ? 'تم تعديل القسم العام' : 'تم إضافة قسم عام جديد',
    );
    if (ok) {
      setShowCatForm(false);
      setEditingCatKey(null);
    }
  };

  const handleToggleCategoryActive = async (cat: GlobalTemplateCategory) => {
    if (!activeSector) return;
    const nextActive = cat.isActive === false;
    const nextCategories = activeSector.categories.map((c) =>
      c.key === cat.key ? { ...c, isActive: nextActive } : c,
    );
    await persistSectorCategories(
      activeSector,
      nextCategories,
      nextActive ? 'تم تفعيل القسم في القالب العام' : 'تم إيقاف القسم في القالب العام',
    );
  };

  const handleDeleteCategory = async (catKey: string) => {
    if (!activeSector) return;
    const nextCategories = activeSector.categories.filter((c) => c.key !== catKey);
    const ok = await persistSectorCategories(
      activeSector,
      nextCategories,
      'تم حذف القسم من القالب العام فقط (لم يُحذف من المتاجر المستخدمة له)',
    );
    if (ok) setConfirmDeleteCatKey(null);
  };

  // Item CRUD inside active sector
  const openAddItem = () => {
    if (!activeSector) return;
    setEditingItemRef(null);
    setItemName('');
    setItemCatKey(filterCategoryKey || activeSector.categories[0]?.key || '');
    setItemPrice('');
    setItemEmoji(activeSector.emoji || '📦');
    setItemImageUrl('');
    setItemDesc('');
    setShowItemForm(true);
  };

  const openEditItem = (catKey: string, item: GlobalTemplateItem) => {
    setEditingItemRef({ catKey, itemKey: item.key });
    setItemName(item.name);
    setItemCatKey(catKey);
    setItemPrice(item.price && item.price > 0 ? String(item.price) : '');
    setItemEmoji(item.emoji || '📦');
    setItemImageUrl(item.imageUrl || '');
    setItemDesc(item.description || '');
    setShowItemForm(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSector) return;
    const cleanName = itemName.trim();
    if (cleanName.length < 2) {
      setError('يرجى كتابة اسم الصنف');
      return;
    }
    const targetCatKey = itemCatKey || activeSector.categories[0]?.key;
    if (!targetCatKey) {
      setError('أضف قسماً داخل هذا النوع أولاً');
      return;
    }
    const priceNum = itemPrice.trim() ? Math.max(0, Number(itemPrice) || 0) : 0;

    let nextCategories = activeSector.categories.map((c) => ({
      ...c,
      items: [...(c.items || [])],
    }));

    if (editingItemRef) {
      // Remove from old category if moved
      let preservedActive = true;
      for (const c of nextCategories) {
        if (c.key === editingItemRef.catKey) {
          const found = c.items.find((it) => it.key === editingItemRef.itemKey);
          if (found) preservedActive = found.isActive !== false;
          c.items = c.items.filter((it) => it.key !== editingItemRef.itemKey);
        }
      }
      const targetCat = nextCategories.find((c) => c.key === targetCatKey);
      if (targetCat) {
        targetCat.items.push({
          key: editingItemRef.itemKey,
          name: cleanName,
          emoji: itemEmoji.trim() || targetCat.emoji || '📦',
          imageUrl: optimizeThumbUrl(itemImageUrl || targetCat.imageUrl),
          price: priceNum,
          description: itemDesc.trim(),
          isActive: preservedActive,
        });
      }
    } else {
      const targetCat = nextCategories.find((c) => c.key === targetCatKey);
      if (targetCat) {
        targetCat.items.unshift({
          key: `${targetCatKey}_i_${Date.now().toString(36)}`,
          name: cleanName,
          emoji: itemEmoji.trim() || targetCat.emoji || '📦',
          imageUrl: optimizeThumbUrl(itemImageUrl || targetCat.imageUrl),
          price: priceNum,
          description: itemDesc.trim(),
          isActive: true,
        });
      }
    }

    nextCategories = nextCategories.map((c) => ({ ...c, itemsCount: c.items.length }));
    const ok = await persistSectorCategories(
      activeSector,
      nextCategories,
      editingItemRef ? 'تم تعديل الصنف في القالب العام' : 'تم إضافة الصنف إلى القالب العام',
    );
    if (ok) {
      setShowItemForm(false);
      setEditingItemRef(null);
    }
  };

  const handleToggleItemActive = async (catKey: string, item: GlobalTemplateItem) => {
    if (!activeSector) return;
    const nextActive = item.isActive === false;
    const nextCategories = activeSector.categories.map((c) =>
      c.key === catKey
        ? {
            ...c,
            items: (c.items || []).map((it) =>
              it.key === item.key ? { ...it, isActive: nextActive } : it,
            ),
          }
        : c,
    );
    await persistSectorCategories(
      activeSector,
      nextCategories,
      nextActive ? 'تم إظهار الصنف في القالب العام' : 'تم إخفاء الصنف في القالب العام',
    );
  };

  const handleDeleteItem = async (catKey: string, itemKey: string) => {
    if (!activeSector) return;
    const nextCategories = activeSector.categories.map((c) => {
      if (c.key !== catKey) return c;
      const items = (c.items || []).filter((it) => it.key !== itemKey);
      return { ...c, items, itemsCount: items.length };
    });
    const ok = await persistSectorCategories(
      activeSector,
      nextCategories,
      'تم حذف الصنف من القالب العام فقط',
    );
    if (ok) setConfirmDeleteItemRef(null);
  };

  // Filtered views
  const normSearch = searchQuery.trim().toLowerCase();

  const filteredSectors = useMemo(() => {
    if (!normSearch) return sectors;
    return sectors.filter(
      (s) =>
        s.label.toLowerCase().includes(normSearch) ||
        s.categories.some((c) => c.name.toLowerCase().includes(normSearch)),
    );
  }, [sectors, normSearch]);

  const filteredCategories = useMemo(() => {
    if (!activeSector) return [];
    if (!normSearch) return activeSector.categories;
    return activeSector.categories.filter((c) => c.name.toLowerCase().includes(normSearch));
  }, [activeSector, normSearch]);

  const flatItems = useMemo(() => {
    if (!activeSector) return [];
    const list: Array<GlobalTemplateItem & { catKey: string; catName: string }> = [];
    for (const cat of activeSector.categories) {
      if (filterCategoryKey && cat.key !== filterCategoryKey) continue;
      for (const it of cat.items || []) {
        list.push({ ...it, catKey: cat.key, catName: cat.name });
      }
    }
    const searched = normSearch
      ? list.filter(
          (it) =>
            it.name.toLowerCase().includes(normSearch) ||
            it.catName.toLowerCase().includes(normSearch),
        )
      : list;
    if (sortBy === 'price_asc') {
      return [...searched].sort((a, b) => (a.price || 0) - (b.price || 0));
    }
    if (sortBy === 'price_desc') {
      return [...searched].sort((a, b) => (b.price || 0) - (a.price || 0));
    }
    if (sortBy === 'top_rated') {
      return [...searched].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    }
    return searched;
  }, [activeSector, filterCategoryKey, normSearch, sortBy]);

  return (
    <section className="space-y-5">
      {/* Shared Top Bar with 1-Step Back Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleStepBack}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          <span>
            {viewMode === 'list'
              ? 'رجوع إلى لوحة التحكم'
              : cameFromCategories && viewMode === 'items'
                ? 'رجوع إلى الأقسام'
                : 'رجوع إلى صفحة القوالب'}
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'categories' && activeSector && (
            <button
              type="button"
              onClick={openAddCategory}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة قسم جديد</span>
            </button>
          )}
          {viewMode === 'items' && activeSector && (
            <button
              type="button"
              onClick={openAddItem}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة صنف جديد</span>
            </button>
          )}
          <span className="px-3 py-1.5 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-mono-nums font-extrabold">
            {viewMode === 'list'
              ? `${sectors.length} نوع متجر`
              : viewMode === 'categories'
                ? `${activeSector?.categories.length || 0} أقسام`
                : `${flatItems.length} صنف`}
          </span>
        </div>
      </div>

      {/* Heading */}
      <div>
        <h2 className="font-display font-extrabold text-2xl text-[#075E54] flex items-center gap-2">
          <Layers className="w-6 h-6 text-[#25D366]" />
          <span>
            {viewMode === 'list'
              ? 'القوالب والأقسام العامة للمتاجر'
              : viewMode === 'categories'
                ? `أقسام ${activeSector?.emoji || ''} ${activeSector?.label || ''}`
                : `أصناف ${activeSector?.emoji || ''} ${activeSector?.label || ''}`}
          </span>
        </h2>
        <p className="text-xs text-[#54656F] mt-1 font-bold">
          {viewMode === 'list'
            ? 'اضغط على كلمة الأقسام أو كلمة الأصناف داخل أي نوع متجر لفتحها وتعديلها بالكامل.'
            : viewMode === 'categories'
              ? 'أي تعديل يظهر فوراً في القالب العام ولكل التجار الجدد عند التسجيل. الحذف من القالب العام فقط ولا يحذف من المتاجر المستخدمة له.'
              : 'الأسعار بالريال اليمني (تُترك فارغة ليدخلها كل تاجر في متجره). تظهر التعديلات في القالب العام ولكل التجار الجدد.'}
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold flex items-center justify-between gap-2"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search + Sort Bar (available in every view) */}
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
              viewMode === 'list'
                ? 'ابحث في أنواع المتاجر أو الأقسام...'
                : viewMode === 'categories'
                  ? 'ابحث داخل الأقسام...'
                  : 'ابحث داخل الأصناف...'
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

        {viewMode === 'items' && (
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
            {filterCategoryKey && activeSector && (
              <button
                type="button"
                onClick={() => setFilterCategoryKey('')}
                className="px-3 py-1 rounded-lg bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-[11px] font-extrabold inline-flex items-center gap-1"
              >
                <span>
                  القسم: {activeSector.categories.find((c) => c.key === filterCategoryKey)?.name}
                </span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* VIEW 1: TEMPLATES LIST (all 11 builtin + custom) */}
      {viewMode === 'list' && (
        <>
          <form
            onSubmit={handleAddSector}
            className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 space-y-3"
          >
            <h3 className="font-display font-extrabold text-base text-[#075E54] flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-[#25D366]" />
              <span>إضافة قسم عام جديد</span>
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="اسم نوع المتجر (مثال: أجهزة كهربائية)"
                className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
                required
              />
              <input
                type="text"
                value={newEmoji}
                onChange={(e) => setNewEmoji(e.target.value)}
                placeholder="إيموجي (مثال: ⚡)"
                className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-sm text-center text-[#075E54] focus:outline-none focus:border-[#25D366]"
              />
              <input
                type="text"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="قسم فرعي أول (اختياري)"
                className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54] focus:outline-none focus:border-[#25D366]"
              />
              <input
                type="text"
                value={newItemsCsv}
                onChange={(e) => setNewItemsCsv(e.target.value)}
                placeholder="أصناف يمنية مفصولة بفاصلة (بدون سعر)"
                className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs text-[#075E54] focus:outline-none focus:border-[#25D366]"
              />
            </div>
            <button
              type="submit"
              disabled={creatingSector}
              className="min-h-[42px] px-6 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              <span>{creatingSector ? 'جاري الإضافة...' : 'إضافة القسم العام'}</span>
            </button>
          </form>

          {loading ? (
            <div className="py-12 flex justify-center">
              <div className="w-8 h-8 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredSectors.map((sec) => (
                <article
                  key={sec.key}
                  className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-2xl shrink-0">{sec.emoji}</span>
                        <h3 className="font-display font-extrabold text-base text-[#075E54] truncate">
                          {sec.label}
                        </h3>
                      </div>
                      <span className="px-2 py-0.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[10px] font-bold text-[#54656F] shrink-0">
                        {sec.isBuiltin ? 'أساسي' : 'مضاف'}
                      </span>
                    </div>

                    {/* Clickable Categories & Items Buttons */}
                    <div className="grid grid-cols-2 gap-2 text-xs font-mono-nums font-extrabold">
                      <button
                        type="button"
                        onClick={() => openSectorCategories(sec.key)}
                        className="px-3 py-2.5 rounded-xl bg-[#E7F8EE] hover:bg-[#25D366] border border-[#25D366] text-[#075E54] hover:text-[#054640] transition-colors text-center"
                      >
                        {sec.categoriesCount} أقسام
                      </button>
                      <button
                        type="button"
                        onClick={() => openSectorItems(sec.key, '', false)}
                        className="px-3 py-2.5 rounded-xl bg-[#FFFFFF] hover:bg-[#075E54] border border-[#075E54]/30 text-[#075E54] hover:text-[#FFFFFF] transition-colors text-center"
                      >
                        {sec.itemsCount} صنف
                      </button>
                    </div>

                    <p className="text-[11px] text-[#54656F] leading-relaxed line-clamp-2">
                      {sec.categories.map((c) => c.name).join(' · ') || 'بدون أقسام فرعية بعد'}
                    </p>
                  </div>

                  {!sec.isBuiltin && (
                    <div className="pt-2 border-t border-[#DCE3E8] flex justify-end">
                      {confirmDeleteSectorKey === sec.key ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDeleteSector(sec.key)}
                            className="px-3 py-1 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-[11px] font-extrabold"
                          >
                            تأكيد الحذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSectorKey(null)}
                            className="px-3 py-1 rounded-lg bg-[#FFFFFF] text-[#075E54] text-[11px] font-bold"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSectorKey(sec.key)}
                          className="px-3 py-1.5 rounded-lg bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DCE3E8] text-[#991B1B] text-[11px] font-bold flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {/* VIEW 2: FULL CATEGORIES LIST FOR SELECTED SECTOR */}
      {viewMode === 'categories' && activeSector && (
        <div className="space-y-4">
          {showCatForm && (
            <form
              onSubmit={handleSaveCategory}
              className="bg-[#E7F8EE] rounded-2xl border border-[#25D366] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-extrabold text-sm text-[#075E54]">
                  {editingCatKey ? 'تعديل القسم العام' : 'إضافة قسم جديد داخل ' + activeSector.label}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCatForm(false)}
                  className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <input
                  type="text"
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="اسم القسم (مثال: مندي)"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                  required
                />
                <input
                  type="text"
                  value={catEmoji}
                  onChange={(e) => setCatEmoji(e.target.value)}
                  placeholder="إيموجي"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-center text-[#075E54]"
                />
                <input
                  type="url"
                  dir="ltr"
                  value={catImageUrl}
                  onChange={(e) => setCatImageUrl(e.target.value)}
                  placeholder="رابط صورة https://images.unsplash.com/..."
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54]"
                />
              </div>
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
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>{saving ? 'جاري الحفظ...' : 'حفظ'}</span>
                </button>
              </div>
            </form>
          )}

          {filteredCategories.length === 0 ? (
            <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-bold text-[#54656F]">
              لا توجد أقسام مطابقة حالياً
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredCategories.map((cat) => {
                const isCatActive = cat.isActive !== false;
                const count = (cat.items || []).length || cat.itemsCount || 0;
                return (
                  <article
                    key={cat.key}
                    className={`bg-[#FFFFFF] rounded-2xl border overflow-hidden flex flex-col justify-between ${
                      isCatActive ? 'border-[#DCE3E8]' : 'border-[#DCE3E8] opacity-75'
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
                          {cat.emoji}
                        </div>
                      )}
                      <div className="p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display font-extrabold text-base text-[#075E54] truncate">
                            {cat.emoji} {cat.name}
                          </h3>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0 ${
                              isCatActive
                                ? 'bg-[#E7F8EE] text-[#075E54]'
                                : 'bg-[#F0F2F5] text-[#54656F]'
                            }`}
                          >
                            {isCatActive ? 'مفعل' : 'متوقف'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => openSectorItems(activeSector.key, cat.key, true)}
                          className="text-xs font-mono-nums font-extrabold text-[#075E54] underline"
                        >
                          {count} صنف (اضغط للعرض)
                        </button>
                      </div>
                    </div>

                    <div className="px-4 pb-4 space-y-2">
                      {confirmDeleteCatKey === cat.key ? (
                        <div className="p-2.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] space-y-2">
                          <p className="text-[11px] font-bold">
                            حذف «{cat.name}» من القالب العام فقط (لن يُحذف من المتاجر المستخدمة له)؟
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeleteCategory(cat.key)}
                              className="flex-1 py-1.5 rounded-lg bg-[#991B1B] text-[#FFFFFF] text-[11px] font-extrabold"
                            >
                              تأكيد الحذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCatKey(null)}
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
                            disabled={saving}
                            onClick={() => void handleToggleCategoryActive(cat)}
                            className="py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] flex items-center justify-center gap-1"
                          >
                            {isCatActive ? (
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
                            onClick={() => setConfirmDeleteCatKey(cat.key)}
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

      {/* VIEW 3: FULL ITEMS LIST FOR SELECTED SECTOR (20-item pagination) */}
      {viewMode === 'items' && activeSector && (
        <div className="space-y-4">
          {showItemForm && (
            <form
              onSubmit={handleSaveItem}
              className="bg-[#E7F8EE] rounded-2xl border border-[#25D366] p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-extrabold text-sm text-[#075E54]">
                  {editingItemRef ? 'تعديل الصنف في القالب العام' : 'إضافة صنف جديد للقالب العام'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowItemForm(false)}
                  className="p-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="اسم الصنف"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                  required
                />
                <select
                  value={itemCatKey}
                  onChange={(e) => setItemCatKey(e.target.value)}
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-bold text-[#075E54]"
                >
                  {activeSector.categories.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.emoji} {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  value={itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  placeholder="السعر (فارغ للتاجر)"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums font-bold text-[#075E54]"
                />
                <input
                  type="text"
                  value={itemEmoji}
                  onChange={(e) => setItemEmoji(e.target.value)}
                  placeholder="إيموجي"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-center text-[#075E54]"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <input
                  type="url"
                  dir="ltr"
                  value={itemImageUrl}
                  onChange={(e) => setItemImageUrl(e.target.value)}
                  placeholder="رابط صورة https://images.unsplash.com/..."
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[#075E54]"
                />
                <input
                  type="text"
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                  placeholder="وصف مختصر (اختياري)"
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54]"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowItemForm(false)}
                  className="px-4 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5 text-[#25D366]" />
                  <span>{saving ? 'جاري الحفظ...' : 'حفظ الصنف'}</span>
                </button>
              </div>
            </form>
          )}

          {flatItems.length === 0 ? (
            <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-bold text-[#54656F]">
              لا توجد أصناف مطابقة حالياً
            </div>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {flatItems.slice(0, visibleLimit).map((item) => {
                  const isVisible = item.isActive !== false;
                  const rowKey = `${item.catKey}:${item.key}`;
                  return (
                    <article
                      key={rowKey}
                      className={`bg-[#FFFFFF] rounded-2xl border overflow-hidden flex flex-col justify-between ${
                        isVisible ? 'border-[#DCE3E8]' : 'border-[#DCE3E8] opacity-75'
                      }`}
                    >
                      <div>
                        {item.imageUrl ? (
                          <img
                            src={optimizeThumbUrl(item.imageUrl)}
                            alt={item.name}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-36 object-cover bg-[#F0F2F5]"
                          />
                        ) : (
                          <div className="w-full h-36 bg-[#F0F2F5] flex items-center justify-center text-4xl">
                            {item.emoji || '📦'}
                          </div>
                        )}
                        <div className="p-4 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="font-display font-extrabold text-sm text-[#075E54] truncate">
                              {item.name}
                            </h3>
                            {!isVisible && (
                              <span className="px-2 py-0.5 rounded bg-[#F0F2F5] text-[#54656F] text-[10px] font-bold shrink-0">
                                مخفي
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-bold text-[#54656F]">
                            القسم: {item.catName}
                          </p>
                          <p className="text-xs font-mono-nums font-extrabold text-[#075E54]">
                            {item.price && item.price > 0 ? formatYER(item.price) : 'بدون سعر (يحدده التاجر)'}
                          </p>
                        </div>
                      </div>

                      <div className="px-4 pb-4 space-y-2">
                        {confirmDeleteItemRef === rowKey ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleDeleteItem(item.catKey, item.key)}
                              className="flex-1 py-1.5 rounded-lg bg-[#991B1B] text-[#FFFFFF] text-[11px] font-extrabold"
                            >
                              تأكيد الحذف
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteItemRef(null)}
                              className="flex-1 py-1.5 rounded-lg bg-[#F0F2F5] text-[#075E54] text-[11px] font-bold"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <div className="grid grid-cols-3 gap-1.5 text-[11px] font-extrabold">
                            <button
                              type="button"
                              onClick={() => openEditItem(item.catKey, item)}
                              className="py-2 rounded-xl bg-[#075E54] text-[#FFFFFF] flex items-center justify-center gap-1"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#25D366]" />
                              <span>تعديل</span>
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleToggleItemActive(item.catKey, item)}
                              className="py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] flex items-center justify-center gap-1"
                            >
                              {isVisible ? (
                                <>
                                  <EyeOff className="w-3.5 h-3.5" />
                                  <span>إخفاء</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3.5 h-3.5 text-[#25D366]" />
                                  <span>إظهار</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteItemRef(rowKey)}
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

              {flatItems.length > visibleLimit && (
                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + 20)}
                    className="px-6 py-2.5 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-extrabold"
                  >
                    عرض المزيد ({flatItems.length - visibleLimit})
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
