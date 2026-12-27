import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  Copy,
  Database,
  ExternalLink,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Store,
  Users,
  ShoppingBag,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { authFetch, getCustomSession, logOut, setCustomSession } from '../lib/firebase.ts';
import { normalizeYemenPhone } from '../shared/whatsappConfig.ts';
import {
  isSoundMuted,
  playMerchantAlertSound,
  setSoundMuted,
  stopMerchantAlertSound,
} from '../utils/sound.ts';
import {
  AdminStoreDetailView,
  type AdminDetailOrder,
} from '../components/AdminStoreDetailView.tsx';
import { AdminOrderDetailView } from '../components/AdminOrderDetailView.tsx';
import { AdminSectorsManager } from '../components/AdminSectorsManager.tsx';

type AdminStoreOrder = AdminDetailOrder;

interface AdminStoreRow {
  id: number;
  storeCode: string;
  storeType?: string;
  name?: string;
  ownerPhone?: string;
  whatsapp?: string;
  ownerName?: string;
  ownerApprovalStatus?: string | null;
  isOpen?: boolean;
  status: 'active' | 'pending' | 'suspended';
  emergencyLocked?: boolean;
  orders?: AdminStoreOrder[];
  stats?: {
    ordersCount: number;
    productsCount?: number;
  };
}

interface StoreApplicationRow {
  id: number;
  ownerAccountId: number;
  ownerName: string;
  storeName: string;
  storeType: string;
  phone: string;
  address: string;
  description: string;
  createdAt: string;
}

interface AdminMerchantRow {
  id: number;
  name: string;
  phone: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'suspended';
  storeId: number | null;
  storeName?: string;
  storeCode?: string;
  storeStatus?: string | null;
  isActive: boolean;
}

function orderStatusLabelAr(status: string): string {
  const map: Record<string, string> = {
    received: 'جديد',
    accepted: 'تم القبول',
    preparing: 'قيد التجهيز',
    on_the_way: 'في الطريق',
    delivered: 'تم التوصيل',
    rejected: 'مرفوض',
  };
  return map[status] || status;
}

function broadcastSync() {
  try {
    localStorage.setItem('suhail_storefront_sync', String(Date.now()));
  } catch {
    // ignore storage quota
  }
}

interface AdminStoresPageProps {
  onNavigate: (path: string) => void;
}

/** Shows strictly the last 3 digits prefixed with *** (never exposes full phone numbers) */
function maskPhoneLast3(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '***';
  return `***${digits.slice(-3)}`;
}

/** Partially masks merchant name while keeping it recognizable to the owner */
function maskMerchantName(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return 'تاجر';
  if (cleaned.includes('***')) return cleaned;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  return parts
    .map((part) => {
      if (part.length <= 1) return '*';
      if (part.length === 2) return `${part[0]}*`;
      return `${part.slice(0, 2)}***`;
    })
    .join(' ');
}

function merchantStatusText(status: AdminMerchantRow['approvalStatus']): string {
  if (status === 'approved') return 'مقبول';
  if (status === 'rejected' || status === 'suspended') return 'مرفوض';
  return 'معلق';
}

function storeIsActive(st: AdminStoreRow): boolean {
  return st.status === 'active' && !st.emergencyLocked;
}

/** Displays server error cleanly while only preventing raw phone leakage */
function softSafeError(raw?: string | null, fallback = 'فشل إتمام الطلب حالياً، يرجى المحاولة مرة أخرى'): string {
  const text = String(raw || '').trim();
  if (!text) return fallback;
  return text.slice(0, 260);
}

const SuhailEmblem: React.FC = () => (
  <svg
    width="36"
    height="36"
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
);

export const AdminStoresPage: React.FC<AdminStoresPageProps> = ({ onNavigate }) => {
  const [authorized, setAuthorized] = useState<boolean>(() => {
    const sess = getCustomSession();
    return Boolean(sess && sess.account.role === 'super_admin');
  });

  // Clean OTP-only admin login state (no hardcoded numbers in UI)
  const [phoneInput, setPhoneInput] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpStep, setOtpStep] = useState<{
    challengeId: number | null;
    accountId: number | null;
    maskedPhone: string;
    previewCode?: string;
    expiresAt?: string;
  } | null>(null);
  const [copiedOtp, setCopiedOtp] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [requestingOtp, setRequestingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loginInfo, setLoginInfo] = useState('');

  // Dashboard state
  const [stores, setStores] = useState<AdminStoreRow[]>([]);
  const [merchants, setMerchants] = useState<AdminMerchantRow[]>([]);
  const [storeApplications, setStoreApplications] = useState<StoreApplicationRow[]>([]);
  const [allOrders, setAllOrders] = useState<AdminDetailOrder[]>([]);
  const [totalOrders, setTotalOrders] = useState<number>(0);
  const [totalProducts, setTotalProducts] = useState<number>(0);
  const [totalCategories, setTotalCategories] = useState<number>(0);
  const [loadingData, setLoadingData] = useState(false);
  const [busyKey, setBusyKey] = useState<string>('');
  const [rejectingOrderId, setRejectingOrderId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectingMerchantId, setRejectingMerchantId] = useState<number | null>(null);
  const [rejectMerchantReason, setRejectMerchantReason] = useState('');
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState<{ msg: string; variant: 'approve' | 'reject' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const decidingIdsRef = useRef<Set<number>>(new Set());
  const [soundMuted, setSoundMutedState] = useState<boolean>(() => isSoundMuted());
  const [storeOrderFilters, setStoreOrderFilters] = useState<
    Record<number, 'all' | 'received' | 'accepted'>
  >({});
  const [globalOrderFilter, setGlobalOrderFilter] = useState<
    'all' | 'received' | 'accepted' | 'preparing' | 'delivered' | 'rejected'
  >('all');
  const [viewMode, setViewMode] = useState<
    'home' | 'approvals' | 'store_applications' | 'stores' | 'orders' | 'store_detail' | 'order_detail' | 'sectors'
  >('home');
  const [selectedStoreId, setSelectedStoreId] = useState<number | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [orderReturnView, setOrderReturnView] = useState<'orders' | 'store_detail' | 'home'>('orders');
  const ringedAdminOrdersRef = useRef<Set<number>>(new Set());
  const handledAdminOrdersRef = useRef<Map<number, string>>(new Map());

  // Add merchant + store form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMerchantName, setNewMerchantName] = useState('');
  const [newMerchantPhone, setNewMerchantPhone] = useState('');
  const [newStoreName, setNewStoreName] = useState('');
  const [creatingMerchantStore, setCreatingMerchantStore] = useState(false);
  const [createFormError, setCreateFormError] = useState('');

  const showToast = useCallback((msg: string, variant: 'approve' | 'reject' = 'approve') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ msg, variant });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadDashboard = useCallback(async (silent = false) => {
    if (!silent) {
      setLoadingData(true);
      setLoadError('');
    }
    try {
      const storesRes = await authFetch('/api/admin/stores', { cache: 'no-store' });

      if (storesRes.status === 401 || storesRes.status === 403) {
        setAuthorized(false);
        setLoginError('يرجى تسجيل الدخول للمتابعة');
        if (!silent) setLoadingData(false);
        return;
      }

      const storesBody = (await storesRes.json().catch(() => ({}))) as {
        stores?: AdminStoreRow[];
        merchants?: AdminMerchantRow[];
        orders?: AdminDetailOrder[];
        totalOrders?: number;
        totalProducts?: number;
        totalCategories?: number;
        error?: string;
      };
      if (!storesRes.ok) {
        if (!silent) {
          setLoadError(softSafeError(storesBody.error, 'تعذر تحميل البيانات حالياً'));
        }
        return;
      }

      const applicationsRes = await authFetch('/api/admin/store-applications', { cache: 'no-store' });
      const applicationsBody = await applicationsRes.json().catch(() => ({})) as { applications?: StoreApplicationRow[] };
      setStoreApplications(applicationsRes.ok && Array.isArray(applicationsBody.applications) ? applicationsBody.applications : []);

      const rawStores = Array.isArray(storesBody.stores) ? storesBody.stores : [];
      const nextMerchants = Array.isArray(storesBody.merchants) ? storesBody.merchants : [];

      const ringedKey = 'suhail_ringed_orders_admin';
      try {
        const stored = JSON.parse(localStorage.getItem(ringedKey) || '[]') as number[];
        if (Array.isArray(stored)) {
          stored.forEach((id) => ringedAdminOrdersRef.current.add(Number(id)));
        }
      } catch {
        // ignore storage error
      }

      const nextStores = rawStores.map((st) => {
        const rawOrders = Array.isArray(st.orders) ? st.orders : [];
        const syncedOrders = rawOrders.map((ord) => {
          const override = handledAdminOrdersRef.current.get(ord.id);
          if (override && ord.status === 'received') {
            return { ...ord, status: override };
          }
          if (override && ord.status !== 'received') {
            handledAdminOrdersRef.current.delete(ord.id);
          }
          return ord;
        });
        return { ...st, orders: syncedOrders };
      });

      const unringedOrderIds: number[] = [];
      for (const st of nextStores) {
        if (st.status !== 'active') continue;
        for (const ord of st.orders || []) {
          if (ord.status === 'received' && !ringedAdminOrdersRef.current.has(ord.id)) {
            unringedOrderIds.push(ord.id);
            ringedAdminOrdersRef.current.add(ord.id);
          }
        }
      }

      if (unringedOrderIds.length > 0) {
        try {
          localStorage.setItem(
            ringedKey,
            JSON.stringify(Array.from(ringedAdminOrdersRef.current).slice(-300)),
          );
        } catch {
          // ignore storage quota
        }
        playMerchantAlertSound();
      }

      const syncedAllOrdersRaw =
        Array.isArray(storesBody.orders) && storesBody.orders.length > 0
          ? storesBody.orders
          : nextStores.flatMap((st) =>
              (st.orders || []).map((ord) => ({
                ...ord,
                storeId: ord.storeId ?? st.id,
                storeName: ord.storeName || st.name || st.storeCode,
                storeCode: ord.storeCode || st.storeCode,
              })),
            );
      const syncedAllOrders = syncedAllOrdersRaw.map((ord) => {
        const override = handledAdminOrdersRef.current.get(ord.id);
        if (override && ord.status === 'received') {
          return { ...ord, status: override };
        }
        return ord;
      });

      setStores(nextStores);
      setMerchants(nextMerchants);
      setAllOrders(syncedAllOrders);

      const computedOrders =
        typeof storesBody.totalOrders === 'number'
          ? Math.max(storesBody.totalOrders, syncedAllOrders.length)
          : syncedAllOrders.length;
      setTotalOrders(computedOrders);
      const sumStoreProducts = nextStores.reduce(
        (acc, st) => acc + Number(st.stats?.productsCount || 0),
        0,
      );
      setTotalProducts(
        typeof storesBody.totalProducts === 'number'
          ? Math.max(storesBody.totalProducts, sumStoreProducts)
          : sumStoreProducts,
      );
      setTotalCategories(
        typeof storesBody.totalCategories === 'number' ? storesBody.totalCategories : 0,
      );
    } catch {
      if (!silent) {
        setLoadError('تعذر الاتصال بالخادم حالياً، يرجى المحاولة مرة أخرى');
      }
    } finally {
      if (!silent) setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!authorized) return;
    void loadDashboard(false);
    const timer = window.setInterval(() => void loadDashboard(true), 5000);
    const onSyncStorage = (ev: StorageEvent) => {
      if (ev.key === 'suhail_storefront_sync') {
        void loadDashboard(true);
      }
    };
    const onAdminRefresh = () => void loadDashboard(true);
    window.addEventListener('storage', onSyncStorage);
    window.addEventListener('suhail-admin-refresh', onAdminRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', onSyncStorage);
      window.removeEventListener('suhail-admin-refresh', onAdminRefresh);
    };
  }, [authorized, loadDashboard]);

  useEffect(() => {
    if (!otpStep?.expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const diff = Math.max(
        0,
        Math.ceil((new Date(otpStep.expiresAt as string).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(diff);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [otpStep?.expiresAt]);

  const formatCountdown = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handleCopyPreviewCode = async (code: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        throw new Error('Clipboard unavailable');
      }
      setCopiedOtp(true);
      window.setTimeout(() => setCopiedOtp(false), 2200);
    } catch {
      const el = document.createElement('textarea');
      el.value = code;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedOtp(true);
      window.setTimeout(() => setCopiedOtp(false), 2200);
    }
  };

  const toAsciiDigits = (raw: string) =>
    String(raw || '')
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/\D/g, '');

  const resolveAdminPhoneInput = (raw: string) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    const digits = toAsciiDigits(trimmed);
    return normalizeYemenPhone(trimmed) || (digits.length >= 6 && digits.length <= 15 ? digits : '');
  };

  const handleRequestOtp = async () => {
    setLoginError('');
    setLoginInfo('');
    const norm = resolveAdminPhoneInput(phoneInput);
    if (!norm) {
      setLoginError('أدخل رقم هاتف المدير الرئيسي المسجل أولاً');
      return;
    }

    setRequestingOtp(true);
    try {
      const res = await fetch('/api/admin/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: norm }),
      });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        setLoginError(
          typeof json.error === 'string' && json.error.trim()
            ? json.error
            : `خطأ HTTP ${res.status} أثناء تجهيز كود الدخول`,
        );
        return;
      }
      const rawPreview = toAsciiDigits(String(json.previewCode ?? json.preview_code ?? ''));
      const validPreviewCode = /^\d{6}$/.test(rawPreview) ? rawPreview : undefined;
      const expiresAt = json.expiresAt
        ? String(json.expiresAt)
        : new Date(Date.now() + 5 * 60 * 1000).toISOString();
      setOtpStep({
        challengeId:
          json.challengeId !== undefined && json.challengeId !== null
            ? Number(json.challengeId)
            : null,
        accountId:
          json.accountId !== undefined && json.accountId !== null
            ? Number(json.accountId)
            : null,
        maskedPhone: maskPhoneLast3(norm),
        previewCode: validPreviewCode,
        expiresAt,
      });
      setOtpInput('');
      setCopiedOtp(false);
      setLoginInfo(validPreviewCode
        ? `كود التجربة: ${validPreviewCode} (بيئة تطوير فقط)`
        : `تم إرسال رمز التحقق إلى ${maskPhoneLast3(norm)}. أدخل الرمز المستلم.`);
    } catch (err) {
      setLoginError(
        err instanceof Error
          ? `فشل الاتصال بالخادم أثناء طلب الكود: ${err.message}`
          : 'فشل الاتصال بالخادم أثناء طلب الكود',
      );
    } finally {
      setRequestingOtp(false);
    }
  };

  const handleConfirmLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');

    const norm = resolveAdminPhoneInput(phoneInput);
    const cleanedOtp = toAsciiDigits(otpInput).slice(0, 6);
    if (!otpStep) {
      await handleRequestOtp();
      return;
    }
    if (cleanedOtp.length < 6) {
      setLoginError('أدخل الكود المكون من 6 أرقام');
      return;
    }

    setVerifyingOtp(true);
    try {
      const res = await fetch('/api/admin/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: norm,
          challengeId: otpStep?.challengeId ?? null,
          accountId: otpStep?.accountId ?? null,
          code: cleanedOtp,
        }),
      });
      const rawText = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        json = { error: `رد غير متوقع (HTTP ${res.status}): ${rawText.slice(0, 200)}` };
      }
      if (!res.ok) {
        setLoginError(
          typeof json.error === 'string' && json.error.trim()
            ? json.error
            : 'الكود غلط، حاول مرة ثانية',
        );
        return;
      }
      setCustomSession({
        token: String(json.token),
        account: json.account as NonNullable<ReturnType<typeof getCustomSession>>['account'],
      });
      window.dispatchEvent(new Event('suhail-auth-changed'));
      setOtpStep(null);
      setOtpInput('');
      setLoginInfo('');
      setAuthorized(true);
    } catch (err) {
      setLoginError(
        err instanceof Error
          ? `فشل الاتصال بالخادم أثناء التحقق: ${err.message}`
          : 'فشل الاتصال بالخادم حالياً، حاول مرة أخرى',
      );
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleMerchantDecision = async (
    accountId: number,
    action: 'approve' | 'reject',
    reason?: string,
  ) => {
    // Prevent synchronous double-clicks and block actions on already-approved/rejected merchants
    if (decidingIdsRef.current.has(accountId) || busyKey === `m-${accountId}`) return;
    const target = merchants.find((m) => m.id === accountId);
    if (!target || target.approvalStatus !== 'pending') return;

    decidingIdsRef.current.add(accountId);
    setBusyKey(`m-${accountId}`);
    setLoadError('');
    try {
      const res = await authFetch(`/api/admin/merchants/${accountId}`, {
        method: 'PATCH',
        body: JSON.stringify(reason?.trim() ? { action, reason: reason.trim() } : { action }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setLoadError(softSafeError(json.error, `خطأ HTTP ${res.status} أثناء تحديث حالة التاجر`));
        return;
      }
      const nextStatus: AdminMerchantRow['approvalStatus'] =
        action === 'approve' ? 'approved' : 'rejected';
      // Hide buttons immediately and lock merchant & linked store state locally before refreshing
      setMerchants((prev) =>
        prev.map((m) => (m.id === accountId ? { ...m, approvalStatus: nextStatus } : m)),
      );
      if (target.storeId) {
        setStores((prev) =>
          prev.map((st) =>
            st.id === target.storeId
              ? { ...st, status: action === 'approve' ? 'active' : 'suspended' }
              : st,
          ),
        );
      }
      setRejectingMerchantId(null);
      setRejectMerchantReason('');
      showToast(
        json.message ||
          (action === 'approve'
            ? 'تم قبول التاجر وتفعيل متجره بنجاح'
            : 'تم رفض طلب التاجر بنجاح'),
        action,
      );
      broadcastSync();
      await loadDashboard(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة التاجر');
    } finally {
      decidingIdsRef.current.delete(accountId);
      setBusyKey('');
    }
  };

  const handleStoreApplicationDecision = async (applicationId: number, action: 'approve' | 'reject') => {
    const key = `sa-${applicationId}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await authFetch(`/api/admin/store-applications/${applicationId}/decision`, {
        method: 'POST', body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string; message?: string };
      if (!res.ok) { setLoadError(softSafeError(json.error, 'تعذرت معالجة طلب المتجر')); return; }
      setStoreApplications((prev) => prev.filter((item) => item.id !== applicationId));
      showToast(json.message || (action === 'approve' ? 'تم اعتماد المتجر' : 'تم رفض الطلب'), action);
      broadcastSync();
      await loadDashboard(true);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'تعذر الاتصال بالخادم');
    } finally { setBusyKey(''); }
  };

  const handleToggleStoreAvailability = async (store: AdminStoreRow) => {
    const nextStatus = storeIsActive(store) ? 'suspended' : 'active';
    const key = `store-${store.id}`;
    if (busyKey === key) return;
    setBusyKey(key);
    try {
      const res = await authFetch(`/api/admin/stores/${store.id}`, {
        method: 'PATCH', body: JSON.stringify({ status: nextStatus, emergencyLocked: nextStatus !== 'active' }),
      });
      const json = await res.json().catch(() => ({})) as { error?: string };
      if (!res.ok) { setLoadError(softSafeError(json.error, 'تعذر تغيير حالة المتجر')); return; }
      setStores((prev) => prev.map((row) => row.id === store.id ? { ...row, status: nextStatus, emergencyLocked: nextStatus !== 'active' } : row));
      showToast(nextStatus === 'active' ? 'تم تشغيل المتجر' : 'تم إيقاف المتجر', nextStatus === 'active' ? 'approve' : 'reject');
      broadcastSync();
      await loadDashboard(true);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'تعذر الاتصال بالخادم');
    } finally { setBusyKey(''); }
  };

  const handleToggleSoundMute = () => {
    const nextMuted = !soundMuted;
    setSoundMuted(nextMuted);
    setSoundMutedState(nextMuted);
    showToast(nextMuted ? 'تم كتم صوت التنبيهات وحفظ الاختيار' : 'تم تفعيل صوت التنبيهات ✅', 'approve');
  };

  const handleUpdateStoreOrderStatus = async (
    storeId: number,
    orderId: number,
    status: 'accepted' | 'rejected' | 'preparing' | 'on_the_way' | 'delivered',
    note?: string,
  ) => {
    const key = `o-${orderId}`;
    if (busyKey === key) return;

    stopMerchantAlertSound();
    ringedAdminOrdersRef.current.add(orderId);
    try {
      localStorage.setItem(
        'suhail_ringed_orders_admin',
        JSON.stringify(Array.from(ringedAdminOrdersRef.current).slice(-300)),
      );
    } catch {
      // ignore storage quota
    }
    handledAdminOrdersRef.current.set(orderId, status);

    // Immediately dismiss visual alert card & move order to accepted/rejected in local store state
    setStores((prev) =>
      prev.map((st) =>
        st.id !== storeId
          ? st
          : {
              ...st,
              orders: (st.orders || []).map((ord) =>
                ord.id === orderId ? { ...ord, status } : ord,
              ),
            },
      ),
    );
    setAllOrders((prev) =>
      prev.map((ord) => (ord.id === orderId ? { ...ord, status } : ord)),
    );

    setBusyKey(key);
    setLoadError('');
    try {
      const res = await authFetch(`/api/merchant/store/${storeId}/orders/${orderId}/status`, {
        method: 'POST',
        body: JSON.stringify(note?.trim() ? { status, note: note.trim() } : { status }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        handledAdminOrdersRef.current.delete(orderId);
        setLoadError(softSafeError(json.error, `خطأ HTTP ${res.status} أثناء تحديث حالة الطلب`));
        await loadDashboard(true);
        return;
      }
      setRejectingOrderId(null);
      setRejectReason('');
      showToast(
        status === 'accepted'
          ? 'تم قبول الطلب بنجاح'
          : status === 'rejected'
            ? 'تم رفض الطلب بنجاح'
            : json.message || 'تم الحفظ بنجاح',
        status === 'rejected' ? 'reject' : 'approve',
      );
      broadcastSync();
      await loadDashboard(true);
    } catch (err) {
      handledAdminOrdersRef.current.delete(orderId);
      setLoadError(err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء تحديث حالة الطلب');
      await loadDashboard(true);
    } finally {
      setBusyKey('');
    }
  };

  const handleCreateMerchantAndStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateFormError('');
    const merchantName = newMerchantName.trim();
    const phone = newMerchantPhone.trim();
    const storeName = newStoreName.trim();

    if (!merchantName || !phone || !storeName) {
      setCreateFormError('يرجى إدخال اسم التاجر، رقم الواتساب، واسم المتجر');
      return;
    }
    const normalizedPhone = normalizeYemenPhone(phone);
    if (!normalizedPhone) {
      setCreateFormError('رقم الواتساب اليمني يجب أن يكون 9 أرقام ويبدأ بـ 7 (مثال: 771303316)');
      return;
    }

    setCreatingMerchantStore(true);
    try {
      const res = await authFetch('/api/admin/stores', {
        method: 'POST',
        body: JSON.stringify({
          merchantName,
          phone,
          storeName,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setCreateFormError(
          softSafeError(json.error, `خطأ HTTP ${res.status} أثناء حفظ التاجر والمتجر`),
        );
        return;
      }

      setNewMerchantName('');
      setNewMerchantPhone('');
      setNewStoreName('');
      setShowAddForm(false);
      showToast(json.message || 'تم الحفظ بنجاح', 'approve');
      broadcastSync();
      await loadDashboard(true);
    } catch (err) {
      setCreateFormError(
        err instanceof Error ? err.message : 'فشل الاتصال بالخادم أثناء حفظ التاجر والمتجر',
      );
    } finally {
      setCreatingMerchantStore(false);
    }
  };

  const handleLogout = async () => {
    stopMerchantAlertSound();
    await logOut();
    window.dispatchEvent(new Event('suhail-auth-changed'));
    setAuthorized(false);
    setStores([]);
    setMerchants([]);
    setAllOrders([]);
    setTotalOrders(0);
    setViewMode('home');
    setSelectedStoreId(null);
    setSelectedOrderId(null);
    setOtpStep(null);
    setOtpInput('');
    setPhoneInput('');
    setLoginInfo('');
    setLoginError('');
    onNavigate('/admin');
  };

  // Unauthorized Admin Access Gate — Pure White / #F0F2F5 / #075E54 / #25D366 (Zero Black)
  if (!authorized) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] flex items-center justify-center p-5">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center space-y-2">
            <div className="flex justify-center">
              <SuhailEmblem />
            </div>
            <h1 className="font-display font-extrabold text-3xl text-[#075E54] tracking-tight">
              Snookita Media
            </h1>
            <p className="font-display font-bold text-base text-[#075E54]">
              لوحة تحكم Snookita
            </p>
            <p className="text-xs text-[#54656F]">
              وصول مخصص لإدارة الأنظمة · كود تحقق من 6 أرقام · صالح 5 دقائق
            </p>
          </div>

          <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-6 sm:p-7 space-y-4">
            {loginError && (
              <div
                role="alert"
                aria-live="polite"
                className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-bold text-center leading-relaxed space-y-2"
              >
                <p>{loginError}</p>
                <button
                  type="button"
                  disabled={requestingOtp || verifyingOtp}
                  onClick={() => void handleRequestOtp()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${requestingOtp ? 'animate-spin' : ''}`} />
                  <span>كود جديد</span>
                </button>
              </div>
            )}

            {loginInfo && (
              <div
                role="status"
                aria-live="polite"
                className="p-3 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-bold text-center"
              >
                {loginInfo}
                {otpStep?.maskedPhone ? ` · ${otpStep.maskedPhone}` : ''}
              </div>
            )}

            <form onSubmit={handleConfirmLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-phone"
                  className="block text-xs font-bold text-[#075E54]"
                >
                  رقم الهاتف
                </label>
                <input
                  id="admin-phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value);
                    if (otpStep) {
                      setOtpStep(null);
                      setOtpInput('');
                      setLoginInfo('');
                    }
                  }}
                  placeholder="771303316"
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-center font-mono-nums font-bold text-base text-[#075E54] tracking-wider placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                />
              </div>

              <button
                type="button"
                disabled={requestingOtp || verifyingOtp}
                onClick={() => void handleRequestOtp()}
                className="w-full min-h-[46px] py-3 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] font-display font-bold text-sm transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
              >
                {requestingOtp ? 'جاري التجهيز...' : otpStep ? 'إعادة إصدار الكود' : 'إرسال كود التحقق'}
              </button>

              {otpStep?.previewCode && (
                <div
                  className="p-5 rounded-2xl bg-[#E7F8EE] border-2 border-[#25D366] space-y-3"
                  aria-live="polite"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-5 h-5 text-[#075E54] shrink-0" />
                      <span className="text-sm font-extrabold text-[#075E54]">
                        كود التجربة: <span dir="ltr" className="font-mono-nums">{otpStep.previewCode}</span> (لا ترسله لأحد)
                      </span>
                    </div>
                    {secondsLeft > 0 ? (
                      <span className="text-xs font-mono-nums font-bold text-[#075E54]">
                        {formatCountdown(secondsLeft)}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleRequestOtp()}
                        className="px-2.5 py-1 rounded-lg bg-[#25D366] text-[#054640] text-xs font-extrabold"
                      >
                        كود جديد
                      </button>
                    )}
                  </div>

                  <div className="bg-[#FFFFFF] rounded-xl px-4 py-4 border-2 border-[#25D366]/60 text-center space-y-3">
                    <p
                      dir="ltr"
                      className="font-mono-nums font-extrabold text-4xl tracking-[0.28em] text-[#075E54] select-all pl-[0.28em]"
                    >
                      {otpStep.previewCode}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyPreviewCode(otpStep.previewCode || '')}
                      className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075E54]"
                    >
                      {copiedOtp ? (
                        <>
                          <Check className="w-4 h-4 shrink-0" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4 shrink-0" />
                          <span>نسخ الكود</span>
                        </>
                      )}
                    </button>
                  </div>

                  <p className="text-xs text-[#54656F] text-center">
                    أدخل الكود المكون من 6 أرقام بالأسفل لتأكيد الدخول
                    {otpStep.maskedPhone ? ` · ${otpStep.maskedPhone}` : ''}
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-otp"
                  className="block text-xs font-bold text-[#075E54]"
                >
                  كود التحقق (6 أرقام)
                </label>
                <input
                  id="admin-otp"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(toAsciiDigits(e.target.value).slice(0, 6))}
                  placeholder="••••••"
                  autoComplete="one-time-code"
                  className="w-full min-h-[54px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-center font-mono-nums font-extrabold text-2xl tracking-[0.45em] text-[#075E54] placeholder:text-[#54656F]/40 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                />
              </div>

              <button
                type="submit"
                disabled={verifyingOtp || requestingOtp}
                className="w-full min-h-[48px] py-3 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-display font-extrabold text-sm transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075E54]"
              >
                {verifyingOtp ? 'جاري التحقق...' : 'تأكيد الدخول'}
              </button>
            </form>
          </div>

          <p className="text-center text-xs text-[#54656F]">
            Snookita · أنظمة برمجية عالمية
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] pb-16">
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-xl text-sm font-bold shadow-lg flex items-center gap-2 whitespace-nowrap border ${
            toast.variant === 'approve'
              ? 'bg-[#075E54] border-[#25D366] text-[#FFFFFF]'
              : 'bg-[#FEF2F2] border-[#DC2626]/40 text-[#991B1B]'
          }`}
        >
          {toast.variant === 'approve' ? (
            <CheckCircle2 className="w-4 h-4 text-[#25D366] shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-[#991B1B] shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Executive Header — Pure White, Dark Green Titles, Zero Black */}
      <header className="w-full bg-[#FFFFFF] border-b border-[#E6ECEF]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <SuhailEmblem />
            <div>
              <h1 className="font-display font-extrabold text-xl sm:text-2xl text-[#075E54] leading-tight">
                Snookita Media
              </h1>
              <p className="text-xs sm:text-sm font-bold text-[#54656F]">
                لوحة تحكم Snookita
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleSoundMute}
              className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                soundMuted
                  ? 'bg-[#FFFFFF] border-[#25D366] text-[#075E54]'
                  : 'bg-[#F0F2F5] hover:bg-[#E7F8EE] border-[#DCE3E8] text-[#075E54]'
              }`}
              title={soundMuted ? 'تفعيل صوت التنبيهات' : 'كتم صوت التنبيهات'}
            >
              {soundMuted ? (
                <>
                  <VolumeX className="w-4 h-4 text-[#075E54]" />
                  <span>الصوت مكتوم</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4 text-[#25D366]" />
                  <span>كتم الصوت</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/health')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4 text-[#25D366]" />
              <span>فحص النظام</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/tables')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Database className="w-4 h-4 text-[#075E54]" />
              <span>الجداول</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('sectors');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                viewMode === 'sectors'
                  ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
                  : 'bg-[#F0F2F5] hover:bg-[#E7F8EE] border-[#DCE3E8] text-[#075E54]'
              }`}
            >
              <Layers className="w-4 h-4 text-[#075E54]" />
              <span>الأقسام العامة</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCreateFormError('');
                setShowAddForm((prev) => !prev);
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#25D366]" />
              <span>إضافة تاجر</span>
            </button>
            <button
              type="button"
              disabled={loadingData}
              onClick={() => void loadDashboard()}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5 text-[#075E54]" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 sm:px-8 py-8 space-y-8">
        {loadError && (
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
          >
            {loadError}
          </div>
        )}

        {showAddForm && (
          <section
            aria-label="إضافة تاجر ومتجر جديد"
            className="bg-[#F0F2F5] rounded-2xl border-2 border-[#25D366] p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#DCE3E8]">
              <div>
                <h2 className="font-display font-extrabold text-lg text-[#075E54]">
                  إضافة تاجر ومتجر جديد
                </h2>
                <p className="text-xs text-[#54656F]">
                  عند الحفظ يتم إنشاء المتجر وتفعيله وإظهاره مباشرة في قائمة المتاجر المفعلة
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="p-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE]"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createFormError && (
              <div
                role="status"
                aria-live="polite"
                className="p-3 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-bold"
              >
                {createFormError}
              </div>
            )}

            <form onSubmit={handleCreateMerchantAndStore} className="grid sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="new-merchant-name" className="block text-xs font-bold text-[#075E54]">
                  اسم التاجر
                </label>
                <input
                  id="new-merchant-name"
                  type="text"
                  value={newMerchantName}
                  onChange={(e) => setNewMerchantName(e.target.value)}
                  placeholder="مثال: سهيل"
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="new-merchant-phone" className="block text-xs font-bold text-[#075E54]">
                  رقم واتساب
                </label>
                <input
                  id="new-merchant-phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  value={newMerchantPhone}
                  onChange={(e) => setNewMerchantPhone(e.target.value)}
                  placeholder="771303316"
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-mono-nums font-bold text-[#075E54] text-right placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="new-store-name" className="block text-xs font-bold text-[#075E54]">
                  اسم المتجر
                </label>
                <input
                  id="new-store-name"
                  type="text"
                  value={newStoreName}
                  onChange={(e) => setNewStoreName(e.target.value)}
                  placeholder="مثال: تراك برجر"
                  className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-sm font-bold text-[#075E54] placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                  required
                />
              </div>

              <div className="sm:col-span-3 flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54] hover:bg-[#E7F8EE]"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={creatingMerchantStore}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{creatingMerchantStore ? 'جاري الحفظ...' : 'حفظ وإنشاء المتجر'}</span>
                </button>
              </div>
            </form>
          </section>
        )}

        {(() => {
          const pendingRequests = merchants.filter((m) => m.approvalStatus === 'pending');
          const uniqueAllStores = Array.from(
            new Map(stores.map((st) => [st.id, st])).values(),
          );
          const uniqueActiveStores = uniqueAllStores.filter(
            (st) => st.status === 'active' || !st.status,
          );
          const pendingNewOrderAlerts = uniqueAllStores.flatMap((st) =>
            (st.orders || [])
              .filter((ord) => ord.status === 'received')
              .map((ord) => ({
                storeId: st.id,
                storeName: st.name || st.storeCode,
                order: ord,
              })),
          );
          const selectedOrder =
            selectedOrderId !== null
              ? allOrders.find((o) => o.id === selectedOrderId) || null
              : null;

          const openStoreDetail = (storeId: number) => {
            setSelectedStoreId(storeId);
            setViewMode('store_detail');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          };

          const openOrderDetail = (
            order: AdminDetailOrder,
            returnTo: 'orders' | 'store_detail' | 'home',
          ) => {
            setSelectedOrderId(order.id);
            setOrderReturnView(returnTo);
            setViewMode('order_detail');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          };

          const storeTypeLabel = (typeKey?: string) => {
            const map: Record<string, string> = {
              restaurant: 'مطعم',
              grocery: 'مول وسوبرماركت',
              pharmacy: 'صيدلية',
              sweets: 'حلويات وكافيه',
              produce: 'خضار وفواكه ولحوم',
              gifts: 'تحف وهدايا',
              clothing: 'ملابس',
              silver: 'فضيات',
              shoes: 'أحذية',
              perfumes: 'عطور',
              stationery: 'مكتبة',
            };
            return typeKey ? map[typeKey] || typeKey : 'متجر';
          };

          // --- SUBVIEW: GLOBAL SECTORS MANAGER (SUPER ADMIN ONLY) ---
          if (viewMode === 'sectors') {
            return (
              <AdminSectorsManager
                onBack={() => setViewMode('home')}
                onShowToast={showToast}
              />
            );
          }

          // --- SUBVIEW: FULL STORE EDITOR ---
          if (viewMode === 'store_detail' && selectedStoreId !== null) {
            return (
              <AdminStoreDetailView
                storeId={selectedStoreId}
                onBack={() => setViewMode('stores')}
                onOpenStorefront={(code) => onNavigate(`/store/${code}`)}
                onOpenOrder={(ord) => openOrderDetail(ord, 'store_detail')}
                onShowToast={showToast}
                onDataChanged={() => void loadDashboard(true)}
                onOrderDecision={handleUpdateStoreOrderStatus}
                busyKey={busyKey}
              />
            );
          }

          // --- SUBVIEW: FULL ORDER DETAIL ---
          if (viewMode === 'order_detail' && selectedOrder) {
            return (
              <AdminOrderDetailView
                order={selectedOrder}
                backLabel={
                  orderReturnView === 'store_detail'
                    ? 'رجوع إلى صفحة المتجر'
                    : orderReturnView === 'home'
                      ? 'رجوع إلى الرئيسية'
                      : 'رجوع إلى إجمالي الطلبات'
                }
                onBack={() => setViewMode(orderReturnView)}
                onUpdateStatus={handleUpdateStoreOrderStatus}
                busy={busyKey === `o-${selectedOrder.id}`}
              />
            );
          }

          // --- SUBVIEW: APPROVAL REQUESTS PAGE ---
          if (viewMode === 'approvals') {
            return (
              <section className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setViewMode('home')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>رجوع إلى لوحة التحكم</span>
                  </button>
                  <span className="px-3 py-1.5 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-mono-nums font-extrabold">
                    {pendingRequests.length} طلب بانتظار الموافقة
                  </span>
                </div>

                <div>
                  <h2 className="font-display font-extrabold text-2xl text-[#075E54]">
                    طلبات الموافقة (التجار قيد المراجعة)
                  </h2>
                  <p className="text-xs text-[#54656F] mt-1">
                    قبول التاجر يفعّل متجره مباشرة بدون إنشاء متجر مكرر
                  </p>
                </div>

                {pendingRequests.length === 0 ? (
                  <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-10 text-center text-sm font-bold text-[#54656F]">
                    لا توجد طلبات موافقة قيد المراجعة حالياً
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {pendingRequests.map((m) => {
                      const isBusy = busyKey === `m-${m.id}`;
                      return (
                        <article
                          key={`page-pending-${m.id}`}
                          className="bg-[#F0F2F5] rounded-2xl border border-[#25D366]/60 p-5 flex flex-col justify-between gap-4"
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-[11px] font-bold text-[#54656F]">اسم التاجر</p>
                                <h3 className="font-display font-extrabold text-base text-[#075E54]">
                                  {m.name || maskMerchantName(m.name)}
                                </h3>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[11px] font-extrabold text-[#075E54]">
                                قيد المراجعة
                              </span>
                            </div>

                            <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#54656F] font-bold">اسم المتجر:</span>
                                <span className="font-extrabold text-[#075E54] truncate">
                                  {m.storeName || 'بانتظار تحديد المتجر'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#54656F] font-bold">رقم الواتساب:</span>
                                <span dir="ltr" className="font-mono-nums font-bold text-[#075E54]">
                                  {m.phone || maskPhoneLast3(m.phone)}
                                  {m.storeCode ? ` · ${m.storeCode}` : ''}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="pt-2 border-t border-[#DCE3E8] grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMerchantDecision(m.id, 'approve')}
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>قبول</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMerchantDecision(m.id, 'reject')}
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                            >
                              <XCircle className="w-4 h-4 shrink-0" />
                              <span>رفض</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          }

          if (viewMode === 'store_applications') {
            return (
              <section className="space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <button type="button" onClick={() => setViewMode('home')} className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54]">رجوع إلى لوحة المطوّر</button>
                  <span className="text-xs font-extrabold text-[#075E54]">{storeApplications.length} طلب متجر جديد</span>
                </div>
                <h2 className="font-display font-extrabold text-2xl text-[#075E54]">طلبات إنشاء المتاجر</h2>
                <p className="text-xs text-[#54656F]">لا يتم إنشاء أي متجر قبل الموافقة الصريحة من المطوّر.</p>
                {storeApplications.length === 0 ? (
                  <div className="rounded-2xl border border-[#DCE3E8] bg-[#F0F2F5] p-8 text-center text-sm font-bold text-[#54656F]">لا توجد طلبات متاجر بانتظار الموافقة.</div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-4">
                    {storeApplications.map((app) => {
                      const busy = busyKey === `sa-${app.id}`;
                      return <article key={app.id} className="rounded-2xl border border-[#25D366]/60 bg-[#F0F2F5] p-5 space-y-3">
                        <div className="flex items-start justify-between gap-2"><div><h3 className="font-extrabold text-lg text-[#075E54]">{app.storeName}</h3><p className="text-xs text-[#54656F]">{app.ownerName} · {app.storeType}</p></div><span className="text-[11px] font-extrabold rounded-lg bg-white px-2 py-1">قيد المراجعة</span></div>
                        <div className="rounded-xl bg-white p-3 text-xs space-y-1"><p>رقم التواصل: <b dir="ltr">{app.phone}</b></p><p>العنوان: {app.address || 'غير محدد'}</p><p>{app.description || ''}</p><p className="text-[#54656F]">تاريخ الطلب: {new Date(app.createdAt).toLocaleString('ar')}</p></div>
                        <div className="grid grid-cols-2 gap-2"><button type="button" disabled={busy} onClick={() => void handleStoreApplicationDecision(app.id, 'approve')} className="min-h-[42px] rounded-xl bg-[#25D366] text-[#054640] text-xs font-extrabold disabled:opacity-50">موافقة وإنشاء المتجر</button><button type="button" disabled={busy} onClick={() => void handleStoreApplicationDecision(app.id, 'reject')} className="min-h-[42px] rounded-xl bg-white border border-red-300 text-red-800 text-xs font-extrabold disabled:opacity-50">رفض الطلب</button></div>
                      </article>;
                    })}
                  </div>
                )}
              </section>
            );
          }

          // --- SUBVIEW: ACTIVE STORES LIST PAGE ---
          if (viewMode === 'stores') {
            return (
              <section className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setViewMode('home')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>رجوع إلى لوحة التحكم</span>
                  </button>
                  <span className="px-3 py-1.5 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-mono-nums font-extrabold">
                    {uniqueActiveStores.length} متجر مفعل من أصل {uniqueAllStores.length}
                  </span>
                </div>

                <div>
                  <h2 className="font-display font-extrabold text-2xl text-[#075E54]">
                    المتاجر المفعلة
                  </h2>
                  <p className="text-xs text-[#54656F] mt-1">
                    اضغط على أي متجر لفتح صفحته الكاملة وتعديل بياناته وأقسامه وأصنافه وأسعاره وطلباته
                  </p>
                </div>

                {uniqueAllStores.length === 0 ? (
                  <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-10 text-center text-sm font-bold text-[#54656F]">
                    لا توجد متاجر مسجلة حالياً
                  </div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-4">
                    {uniqueAllStores.map((st) => {
                      const active = storeIsActive(st);
                      const isOpen = st.isOpen !== false;
                      return (
                        <div
                          key={`stores-page-${st.id}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => openStoreDetail(st.id)}
                          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') openStoreDetail(st.id); }}
                          className="text-right bg-[#F0F2F5] hover:bg-[#E7F8EE]/60 rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-5 space-y-3 transition-all group cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] flex items-center justify-center shrink-0">
                                <Store className="w-5 h-5 text-[#075E54]" />
                              </div>
                              <div className="min-w-0">
                                <h3 className="font-display font-extrabold text-lg text-[#075E54] truncate">
                                  {st.name || st.storeCode}
                                </h3>
                                <p className="text-xs font-mono-nums font-bold text-[#54656F]">
                                  {st.storeCode} · {storeTypeLabel(st.storeType)}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                                  active
                                    ? 'bg-[#E7F8EE] border-[#25D366] text-[#075E54]'
                                    : 'bg-[#FFFFFF] border-[#DCE3E8] text-[#54656F]'
                                }`}
                              >
                                {active ? 'مفعل' : st.status === 'pending' ? 'قيد المراجعة' : 'متوقف'}
                              </span>
                              <span className="text-[11px] font-bold text-[#54656F]">
                                {isOpen ? 'مفتوح للطلبات' : 'مغلق'}
                              </span>
                            </div>
                          </div>

                          <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-[#54656F] font-bold">
                              صاحب المتجر: <strong className="text-[#075E54]">{st.ownerName || 'تاجر'}</strong>
                            </span>
                            <span dir="ltr" className="font-mono-nums font-extrabold text-[#075E54]">
                              {st.ownerPhone || st.whatsapp || '—'}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-xs font-extrabold text-[#075E54] pt-1">
                            <span className="font-mono-nums text-[#54656F]">
                              الطلبات: {st.stats?.ordersCount ?? (st.orders || []).length} · الأصناف: {st.stats?.productsCount ?? 0}
                            </span>
                            <span className="flex items-center gap-1 text-[#075E54] group-hover:translate-x-[-2px] transition-transform">
                              <span>فتح وتعديل المتجر</span>
                              <ChevronLeft className="w-4 h-4 text-[#25D366]" />
                            </span>
                          </div>
                          <button type="button" disabled={busyKey === `store-${st.id}`} onClick={(event) => { event.stopPropagation(); void handleToggleStoreAvailability(st); }} onKeyDown={(event) => event.stopPropagation()} className={`w-full min-h-[40px] rounded-xl text-xs font-extrabold ${active ? 'bg-white border border-red-300 text-red-800' : 'bg-[#25D366] text-[#054640]'} disabled:opacity-50`}>
                            {busyKey === `store-${st.id}` ? 'جارٍ التحديث...' : active ? 'إيقاف المتجر فوراً' : 'تشغيل المتجر'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          }

          // --- SUBVIEW: ALL ORDERS LIST PAGE ---
          if (viewMode === 'orders') {
            const counts = {
              all: allOrders.length,
              received: allOrders.filter((o) => o.status === 'received').length,
              accepted: allOrders.filter((o) => o.status === 'accepted').length,
              preparing: allOrders.filter((o) => o.status === 'preparing').length,
              delivered: allOrders.filter((o) => o.status === 'delivered').length,
              rejected: allOrders.filter((o) => o.status === 'rejected').length,
            };
            const visibleOrders =
              globalOrderFilter === 'all'
                ? allOrders
                : allOrders.filter((o) => o.status === globalOrderFilter);

            return (
              <section className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setViewMode('home')}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold flex items-center gap-2 transition-colors"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>رجوع إلى لوحة التحكم</span>
                  </button>
                  <span className="px-3 py-1.5 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs font-mono-nums font-extrabold">
                    إجمالي {allOrders.length} طلب
                  </span>
                </div>

                <div>
                  <h2 className="font-display font-extrabold text-2xl text-[#075E54]">
                    إجمالي الطلبات (كل المتاجر)
                  </h2>
                  <p className="text-xs text-[#54656F] mt-1">
                    اضغط على أي طلب لفتح تفاصيله الكاملة وقبوله أو رفضه أو تغيير حالته
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[
                    { key: 'all' as const, label: `الكل (${counts.all})` },
                    { key: 'received' as const, label: `جديد (${counts.received})` },
                    { key: 'accepted' as const, label: `مقبول (${counts.accepted})` },
                    { key: 'preparing' as const, label: `قيد التجهيز (${counts.preparing})` },
                    { key: 'delivered' as const, label: `تم التوصيل (${counts.delivered})` },
                    { key: 'rejected' as const, label: `مرفوض (${counts.rejected})` },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setGlobalOrderFilter(tab.key)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors ${
                        globalOrderFilter === tab.key
                          ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                          : 'bg-[#F0F2F5] text-[#075E54] border-[#DCE3E8] hover:bg-[#E7F8EE]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {visibleOrders.length === 0 ? (
                  <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-10 text-center text-sm font-bold text-[#54656F]">
                    لا توجد طلبات في هذا القسم حالياً
                  </div>
                ) : (
                  <div className="space-y-3">
                    {visibleOrders.map((ord) => (
                      <button
                        key={`global-ord-${ord.id}`}
                        type="button"
                        onClick={() => openOrderDetail(ord, 'orders')}
                        className="w-full text-right bg-[#F0F2F5] hover:bg-[#E7F8EE]/60 rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 transition-all group"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2.5 py-0.5 rounded-lg bg-[#075E54] text-[#FFFFFF] text-xs font-mono-nums font-extrabold">
                              #{ord.orderNumber}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54]">
                              {ord.storeName || ord.storeCode || 'متجر'}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-lg text-xs font-extrabold border ${
                                ord.status === 'rejected'
                                  ? 'bg-[#FEF2F2] border-[#DC2626]/30 text-[#991B1B]'
                                  : 'bg-[#E7F8EE] border-[#25D366]/60 text-[#075E54]'
                              }`}
                            >
                              {orderStatusLabelAr(ord.status)}
                            </span>
                          </div>
                          <p className="text-sm font-extrabold text-[#075E54]">
                            الزبون: {ord.customerName}
                          </p>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono-nums font-extrabold text-base text-[#075E54]">
                            {Number(ord.total).toLocaleString()} ريال يمني
                          </span>
                          <ChevronLeft className="w-5 h-5 text-[#25D366] group-hover:translate-x-[-2px] transition-transform" />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            );
          }

          // --- DEFAULT VIEW: DASHBOARD HOME ---
          return (
            <>
              {/* 0. VISUAL NEW ORDER ALERT CARDS (stays on screen until Accepted/Rejected; sound rings once for 3s) */}
              {pendingNewOrderAlerts.length > 0 && (
                <section aria-label="تنبيهات الطلبات الجديدة" aria-live="polite" className="space-y-3">
                  {pendingNewOrderAlerts.map(({ storeId, storeName, order }) => (
                    <div
                      key={`admin-order-alert-${order.id}`}
                      className="p-4 sm:p-5 rounded-2xl bg-[#E7F8EE] border-2 border-[#25D366] text-[#075E54] flex flex-wrap items-center justify-between gap-4 shadow-sm"
                    >
                      <button
                        type="button"
                        onClick={() => openOrderDetail(order, 'home')}
                        className="space-y-1 min-w-0 text-right hover:opacity-80 transition-opacity"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-lg bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold font-mono-nums">
                            #{order.orderNumber}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-lg bg-[#FFFFFF] border border-[#25D366]/50 text-xs font-extrabold text-[#075E54]">
                            {storeName}
                          </span>
                          <span className="text-xs font-bold text-[#54656F]">
                            طلب جديد بانتظار الموافقة
                          </span>
                        </div>
                        <p className="text-sm font-extrabold text-[#075E54]">
                          الزبون: {order.customerName} · المبلغ:{' '}
                          <span className="font-mono-nums">
                            {Number(order.total).toLocaleString()} ريال يمني
                          </span>
                        </p>
                      </button>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyKey === `o-${order.id}`}
                          onClick={() =>
                            void handleUpdateStoreOrderStatus(storeId, order.id, 'accepted')
                          }
                          className="min-h-[42px] px-5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>قبول</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `o-${order.id}`}
                          onClick={() => {
                            if (rejectingOrderId === order.id) {
                              setRejectingOrderId(null);
                              setRejectReason('');
                            } else {
                              setRejectingOrderId(order.id);
                              setRejectReason('');
                            }
                          }}
                          className="min-h-[42px] px-5 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                        >
                          <XCircle className="w-4 h-4 shrink-0" />
                          <span>رفض</span>
                        </button>
                      </div>

                      {rejectingOrderId === order.id && (
                        <div className="w-full pt-3 border-t border-[#25D366]/40 flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="اكتب سبب رفض الطلب (مثال: الصنف غير متوفر حالياً)"
                            className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                          />
                          <button
                            type="button"
                            disabled={busyKey === `o-${order.id}`}
                            onClick={() =>
                              void handleUpdateStoreOrderStatus(
                                storeId,
                                order.id,
                                'rejected',
                                rejectReason.trim() || 'تم رفض الطلب من الإدارة',
                              )
                            }
                            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-[#FFFFFF] text-xs font-extrabold whitespace-nowrap disabled:opacity-60"
                          >
                            تأكيد الرفض
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingOrderId(null);
                              setRejectReason('');
                            }}
                            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#DCE3E8] text-[#075E54] text-xs font-extrabold whitespace-nowrap"
                          >
                            إلغاء
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              )}

              {/* 1. EXACTLY 3 CLICKABLE KPI CARDS */}
              <section aria-label="ملخص الأرقام الرئيسية" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => setViewMode('approvals')}
                  className="text-right bg-[#F0F2F5] hover:bg-[#E7F8EE]/70 rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-6 flex items-center justify-between gap-4 transition-all group cursor-pointer"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-[#54656F]">طلبات الموافقة</p>
                    <p className="font-mono-nums font-extrabold text-3xl text-[#075E54] tabular-nums">
                      {pendingRequests.length}
                    </p>
                    <p className="text-[11px] font-bold text-[#075E54] flex items-center gap-1">
                      <span>عرض الكل</span>
                      <ChevronLeft className="w-3.5 h-3.5 text-[#25D366] group-hover:translate-x-[-2px] transition-transform" />
                    </p>
                  </div>
                  <div className="w-11 h-11 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] group-hover:border-[#25D366] flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5 text-[#075E54]" />
                  </div>
                </button>

                <button type="button" onClick={() => setViewMode('store_applications')} className="text-right bg-[#F0F2F5] hover:bg-[#E7F8EE]/70 rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-6 flex items-center justify-between gap-4 transition-all group cursor-pointer">
                  <div className="space-y-1"><p className="text-xs font-bold text-[#54656F]">طلبات إنشاء المتاجر</p><p className="font-mono-nums font-extrabold text-3xl text-[#075E54]">{storeApplications.length}</p><p className="text-[11px] font-bold text-[#075E54]">موافقة المطوّر مطلوبة</p></div>
                  <div className="w-11 h-11 rounded-xl bg-white border border-[#DCE3E8] flex items-center justify-center"><Store className="w-5 h-5 text-[#075E54]" /></div>
                </button>

                <button
                  type="button"
                  onClick={() => setViewMode('stores')}
                  className="text-right bg-[#F0F2F5] hover:bg-[#E7F8EE]/70 rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-6 flex items-center justify-between gap-4 transition-all group cursor-pointer"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-[#54656F]">المتاجر المفعلة</p>
                    <p className="font-mono-nums font-extrabold text-3xl text-[#075E54] tabular-nums">
                      {uniqueActiveStores.length}
                    </p>
                    <p className="text-[11px] font-bold text-[#54656F] tabular-nums">
                      {totalProducts} صنف · {totalCategories} قسم
                    </p>
                    <p className="text-[11px] font-bold text-[#075E54] flex items-center gap-1">
                      <span>إدارة المتاجر</span>
                      <ChevronLeft className="w-3.5 h-3.5 text-[#25D366] group-hover:translate-x-[-2px] transition-transform" />
                    </p>
                  </div>
                  <div className="w-11 h-11 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] group-hover:border-[#25D366] flex items-center justify-center shrink-0">
                    <Store className="w-5 h-5 text-[#075E54]" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setGlobalOrderFilter('all');
                    setViewMode('orders');
                  }}
                  className="text-right bg-[#F0F2F5] hover:bg-[#E7F8EE]/70 rounded-2xl border border-[#DCE3E8] hover:border-[#25D366] p-6 flex items-center justify-between gap-4 transition-all group cursor-pointer"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-[#54656F]">إجمالي الطلبات</p>
                    <p className="font-mono-nums font-extrabold text-3xl text-[#075E54] tabular-nums">
                      {totalOrders}
                    </p>
                    <p className="text-[11px] font-bold text-[#075E54] flex items-center gap-1">
                      <span>عرض كل الطلبات</span>
                      <ChevronLeft className="w-3.5 h-3.5 text-[#25D366] group-hover:translate-x-[-2px] transition-transform" />
                    </p>
                  </div>
                  <div className="w-11 h-11 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] group-hover:border-[#25D366] flex items-center justify-center shrink-0">
                    <ShoppingBag className="w-5 h-5 text-[#075E54]" />
                  </div>
                </button>
              </section>

              {/* 2. PENDING APPROVAL REQUESTS — Merchant Name, Store Name, Number, Accept/Reject */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-display font-extrabold text-xl text-[#075E54]">
                    طلبات الموافقة (قيد المراجعة)
                  </h2>
                  <button
                    type="button"
                    onClick={() => setViewMode('approvals')}
                    className="text-xs font-extrabold text-[#075E54] hover:underline flex items-center gap-1"
                  >
                    <span>{pendingRequests.length} طلب</span>
                    <ChevronLeft className="w-3.5 h-3.5 text-[#25D366]" />
                  </button>
                </div>

                {loadingData && merchants.length === 0 ? (
                  <div className="py-10 flex justify-center">
                    <div className="w-8 h-8 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
                  </div>
                ) : pendingRequests.length === 0 ? (
                  <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-6 text-center text-sm font-bold text-[#54656F]">
                    لا توجد طلبات قيد المراجعة حالياً
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {pendingRequests.map((m) => {
                      const isBusy = busyKey === `m-${m.id}`;
                      return (
                        <article
                          key={`pending-merchant-${m.id}`}
                          className="bg-[#F0F2F5] rounded-2xl border border-[#25D366]/50 p-5 flex flex-col justify-between gap-4"
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-[11px] font-bold text-[#54656F]">اسم التاجر</p>
                                <h3 className="font-display font-extrabold text-base text-[#075E54]">
                                  {m.name || maskMerchantName(m.name)}
                                </h3>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[11px] font-extrabold text-[#075E54]">
                                قيد المراجعة
                              </span>
                            </div>

                            <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#54656F] font-bold">اسم المتجر:</span>
                                <span className="font-extrabold text-[#075E54] truncate">
                                  {m.storeName || 'بانتظار تحديد المتجر'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#54656F] font-bold">الرقم:</span>
                                <span dir="ltr" className="font-mono-nums font-bold text-[#075E54]">
                                  {m.phone || maskPhoneLast3(m.phone)}
                                  {m.storeCode ? ` · ${m.storeCode}` : ''}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="pt-2 border-t border-[#DCE3E8] grid grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMerchantDecision(m.id, 'approve')}
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>قبول</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                if (rejectingMerchantId === m.id) {
                                  setRejectingMerchantId(null);
                                  setRejectMerchantReason('');
                                } else {
                                  setRejectingMerchantId(m.id);
                                  setRejectMerchantReason('');
                                }
                              }}
                              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                            >
                              <XCircle className="w-4 h-4 shrink-0" />
                              <span>رفض</span>
                            </button>
                          </div>

                          {rejectingMerchantId === m.id && (
                            <div className="pt-2 border-t border-[#DCE3E8] space-y-2">
                              <input
                                type="text"
                                value={rejectMerchantReason}
                                onChange={(e) => setRejectMerchantReason(e.target.value)}
                                placeholder="اكتب سبب رفض طلب التاجر"
                                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366]"
                              />
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleMerchantDecision(
                                      m.id,
                                      'reject',
                                      rejectMerchantReason.trim() || 'تم رفض الطلب من الإدارة',
                                    )
                                  }
                                  className="min-h-[36px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-[#FFFFFF] text-xs font-extrabold disabled:opacity-60"
                                >
                                  تأكيد الرفض
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRejectingMerchantId(null);
                                    setRejectMerchantReason('');
                                  }}
                                  className="min-h-[36px] rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] text-xs font-extrabold"
                                >
                                  إلغاء
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 3. ACTIVATED STORES LIST — Single Store Record Each (STR-001, STR-002) + Its Orders */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-display font-extrabold text-xl text-[#075E54]">
                    المتاجر المفعلة وطلباتها
                  </h2>
                  <button
                    type="button"
                    onClick={() => setViewMode('stores')}
                    className="text-xs font-extrabold text-[#075E54] hover:underline flex items-center gap-1"
                  >
                    <span>{uniqueActiveStores.length} متجر مفعل</span>
                    <ChevronLeft className="w-3.5 h-3.5 text-[#25D366]" />
                  </button>
                </div>

                {loadingData && stores.length === 0 ? (
                  <div className="py-10 flex justify-center">
                    <div className="w-8 h-8 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
                  </div>
                ) : uniqueActiveStores.length === 0 ? (
                  <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-bold text-[#54656F]">
                    لا توجد متاجر مفعلة حالياً
                  </div>
                ) : (
                  <div className="grid md:grid-cols-2 gap-4">
                    {uniqueActiveStores.map((st) => {
                      const active = storeIsActive(st);
                      const storeOrders = st.orders || [];
                      return (
                        <article
                          key={`store-${st.id}`}
                          className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-5 space-y-4 flex flex-col justify-between"
                        >
                          <div className="space-y-3">
                            <button
                              type="button"
                              onClick={() => openStoreDetail(st.id)}
                              className="w-full text-right flex items-center justify-between gap-3 hover:opacity-85 transition-opacity"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] flex items-center justify-center shrink-0">
                                  <ShieldCheck className="w-5 h-5 text-[#075E54]" />
                                </div>
                                <div className="min-w-0">
                                  <h3 className="font-display font-extrabold text-base text-[#075E54] truncate">
                                    {st.name || st.storeCode}
                                  </h3>
                                  <p className="text-xs font-mono-nums font-bold text-[#54656F] tabular-nums truncate">
                                    {st.storeCode} · التاجر: {st.ownerName || 'تاجر'} ({st.ownerPhone || '***'})
                                  </p>
                                </div>
                              </div>

                              <span
                                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold whitespace-nowrap shrink-0 ${
                                  active
                                    ? 'bg-[#E7F8EE] border border-[#25D366] text-[#075E54]'
                                    : 'bg-[#FFFFFF] border border-[#DCE3E8] text-[#54656F]'
                                }`}
                              >
                                {active ? 'مفعل' : 'متوقف'}
                              </span>
                            </button>

                            {/* Store's Live Orders */}
                            {(() => {
                              const currentStoreFilter = storeOrderFilters[st.id] || 'all';
                              const newStoreOrdersCount = storeOrders.filter(
                                (ord) => ord.status === 'received',
                              ).length;
                              const acceptedStoreOrdersCount = storeOrders.filter(
                                (ord) => ord.status === 'accepted',
                              ).length;
                              const visibleStoreOrders =
                                currentStoreFilter === 'all'
                                  ? storeOrders
                                  : storeOrders.filter(
                                      (ord) => ord.status === currentStoreFilter,
                                    );
                              return (
                                <div className="bg-[#FFFFFF] rounded-xl border border-[#DCE3E8] p-3.5 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-[#075E54]">
                                    <span>طلبات المتجر</span>
                                    <span className="font-mono-nums text-[#54656F]">
                                      {st.stats?.ordersCount ?? storeOrders.length} طلب
                                    </span>
                                  </div>

                                  {storeOrders.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
                                      {[
                                        { key: 'all' as const, label: `الكل (${storeOrders.length})` },
                                        { key: 'received' as const, label: `جديد (${newStoreOrdersCount})` },
                                        { key: 'accepted' as const, label: `المقبولة (${acceptedStoreOrdersCount})` },
                                      ].map((tab) => (
                                        <button
                                          key={tab.key}
                                          type="button"
                                          onClick={() =>
                                            setStoreOrderFilters((prev) => ({
                                              ...prev,
                                              [st.id]: tab.key,
                                            }))
                                          }
                                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                            currentStoreFilter === tab.key
                                              ? 'bg-[#075E54] text-[#FFFFFF] border-[#075E54]'
                                              : 'bg-[#F0F2F5] text-[#075E54] border-[#DCE3E8] hover:bg-[#E7F8EE]'
                                          }`}
                                        >
                                          {tab.label}
                                        </button>
                                      ))}
                                    </div>
                                  )}

                                  {visibleStoreOrders.length === 0 ? (
                                    <p className="text-xs text-[#54656F] text-center py-2">
                                      {storeOrders.length === 0
                                        ? 'لا توجد طلبات لهذا المتجر حتى الآن'
                                        : 'لا توجد طلبات في هذا القسم'}
                                    </p>
                                  ) : (
                                    <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                                      {visibleStoreOrders.map((ord) => (
                                        <div
                                          key={`store-${st.id}-ord-${ord.id}`}
                                          className="p-2.5 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] flex flex-wrap items-center justify-between gap-2 text-xs"
                                        >
                                          <button
                                            type="button"
                                            onClick={() => openOrderDetail(ord, 'home')}
                                            className="min-w-0 text-right hover:opacity-80"
                                          >
                                            <p className="font-extrabold text-[#075E54] font-mono-nums">
                                              #{ord.orderNumber} · {ord.customerName}
                                            </p>
                                            <p className="text-[11px] text-[#54656F] font-mono-nums">
                                              {Number(ord.total).toLocaleString()} ريال يمني ·{' '}
                                              <span className="font-bold text-[#075E54]">
                                                {orderStatusLabelAr(ord.status)}
                                              </span>
                                            </p>
                                          </button>

                                          {ord.status === 'received' && (
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              <button
                                                type="button"
                                                disabled={busyKey === `o-${ord.id}`}
                                                onClick={() =>
                                                  void handleUpdateStoreOrderStatus(
                                                    st.id,
                                                    ord.id,
                                                    'accepted',
                                                  )
                                                }
                                                className="px-3 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-[11px] font-extrabold transition-colors disabled:opacity-60 whitespace-nowrap"
                                              >
                                                قبول
                                              </button>
                                              <button
                                                type="button"
                                                disabled={busyKey === `o-${ord.id}`}
                                                onClick={() =>
                                                  void handleUpdateStoreOrderStatus(
                                                    st.id,
                                                    ord.id,
                                                    'rejected',
                                                  )
                                                }
                                                className="px-3 py-1.5 rounded-lg bg-[#FFFFFF] hover:bg-[#FEF2F2] border border-[#DC2626]/30 text-[#991B1B] text-[11px] font-extrabold transition-colors disabled:opacity-60 whitespace-nowrap"
                                              >
                                                رفض
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>

                          <div className="pt-2 border-t border-[#DCE3E8] grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => openStoreDetail(st.id)}
                              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-xs font-extrabold text-[#FFFFFF] flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <Store className="w-3.5 h-3.5 text-[#25D366]" />
                              <span>إدارة المتجر</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onNavigate(`/store/${st.storeCode}`)}
                              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-xs font-bold text-[#075E54] flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5 text-[#25D366]" />
                              <span>واجهة الزبون</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          );
        })()}
      </main>

      <footer className="w-full max-w-6xl mx-auto px-5 sm:px-8 pt-6 border-t border-[#E6ECEF] flex flex-wrap items-center justify-between gap-2 text-xs text-[#54656F]">
        <span>
          <strong className="font-bold text-[#075E54]">Snookita</strong> · شركة أنظمة عالمية
        </span>
        <span>Snookita Media</span>
      </footer>
    </div>
  );
};
