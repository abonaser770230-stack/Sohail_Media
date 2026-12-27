import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Lock,
  LogOut,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import suhailSystemsHeroImg from './assets/images/suhail_systems_hero_lite.webp';
import { StorefrontPage } from './pages/StorefrontPage.tsx';
import { TrackOrderPage } from './pages/TrackOrderPage.tsx';
import { StoreAdminPage } from './pages/StoreAdminPage.tsx';
import { AdminStoresPage } from './pages/AdminStoresPage.tsx';
import { AdminHealthPage } from './pages/AdminHealthPage.tsx';
import { AdminTablesPage } from './pages/AdminTablesPage.tsx';
import { AdminErdPage } from './pages/AdminErdPage.tsx';
import { AdminExportsPage } from './pages/AdminExportsPage.tsx';
import { SetPasswordPage } from './pages/SetPasswordPage.tsx';
import { LegalPage } from './pages/LegalPages.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { SuperAdminGlobalBar } from './components/SuperAdminGlobalBar.tsx';
import {
  auth,
  authFetch,
  getCustomSession,
  logOut,
  setCustomSession,
} from './lib/firebase.ts';
import { STORE_TYPES, getCategoriesForStoreType } from './shared/catalogData.ts';
import { PAYMENT_METHODS, normalizeYemenPhone } from './shared/whatsappConfig.ts';

interface EntryProps {
  onNavigate: (path: string) => void;
}

interface MeResponse {
  account?: {
    id: number;
    role: string;
    approvalStatus: string;
    storeId: number | null;
    name: string;
    phone: string;
    email: string;
    username: string;
  } | null;
  assignedStores?: Array<{
    id: number;
    storeCode: string;
    name: string;
    storeType: string;
    status: string;
  }>;
}

const MerchantAdminPortal: React.FC<EntryProps> = ({ onNavigate }) => {
  const [fbUser, setFbUser] = useState<User | null>(auth.currentUser);
  const [customSess, setCustomSess] = useState(getCustomSession());
  const [meData, setMeData] = useState<MeResponse | null>(null);
  const [loadingMe, setLoadingMe] = useState(false);

  // 2-Step Passwordless Merchant Auth (Phone -> 6-digit WhatsApp OTP -> Dashboard)
  const [phoneInput, setPhoneInput] = useState('');
  const [showOpenRegister, setShowOpenRegister] = useState(false);
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regStoreName, setRegStoreName] = useState('');
  const [regStoreType, setRegStoreType] = useState(STORE_TYPES[0].key);
  const [availableSectors, setAvailableSectors] = useState<
    Array<{
      key: string;
      label: string;
      emoji: string;
      categories?: Array<{ name: string }>;
    }>
  >(() =>
    STORE_TYPES.map((t) => ({
      key: t.key,
      label: t.label,
      emoji: t.emoji,
      categories: getCategoriesForStoreType(t.key).map((c) => ({ name: c.name })),
    })),
  );
  const [otpStep, setOtpStep] = useState<{
    challengeId: number;
    accountId: number;
    maskedPhone: string;
    whatsappStatus: string;
    smsBackupStatus?: string;
    deliveryFailureReason?: string;
    isNewMerchant?: boolean;
    isExistingMerchant?: boolean;
    storeName?: string;
    mode?: string;
    previewCode?: string;
    expiresAt?: string;
    supabaseOtpSaved?: boolean;
    supabaseChallengeId?: number;
    supabaseNotice?: string;
    supabaseUrlPrefix?: string;
  } | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [copiedOtp, setCopiedOtp] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [heroImgError, setHeroImgError] = useState(false);

  const [authBusy, setAuthBusy] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [authError, setAuthError] = useState('');
  const [toast, setToast] = useState('');

  // Approved merchant store creation form
  const [storeName, setStoreName] = useState('');
  const [storeType, setStoreType] = useState(STORE_TYPES[0].key);
  const [storePhone, setStorePhone] = useState('');
  const [storeWhatsapp, setStoreWhatsapp] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [storeInstagram, setStoreInstagram] = useState('');
  const [storeFacebook, setStoreFacebook] = useState('');
  const [storeTiktok, setStoreTiktok] = useState('');
  const [walletNums, setWalletNums] = useState<Record<string, string>>({});
  const [creatingStore, setCreatingStore] = useState(false);

  const toastTimerRef = React.useRef<number | null>(null);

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
    const onAuthChanged = () => {
      setCustomSess(getCustomSession());
    };
    window.addEventListener('suhail-auth-changed', onAuthChanged);
    fetch('/api/sectors', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { sectors?: Array<{ key: string; label: string; emoji: string; categories?: Array<{ name: string }> }> } | null) => {
        if (Array.isArray(data?.sectors) && data.sectors.length > 0) {
          setAvailableSectors(data.sectors);
        }
      })
      .catch(() => {
        // fallback to built-in STORE_TYPES already loaded
      });
    return () => {
      unsub();
      window.removeEventListener('suhail-auth-changed', onAuthChanged);
    };
  }, []);

  const loadMe = async () => {
    if (!getCustomSession() && !auth.currentUser) {
      setMeData(null);
      return;
    }
    setLoadingMe(true);
    try {
      const res = await authFetch('/api/me');
      if (res.ok) {
        const json = (await res.json()) as MeResponse;
        setMeData(json);
        if (json.account?.phone && !storePhone) {
          setStorePhone(json.account.phone);
          setStoreWhatsapp(json.account.phone);
        }
      } else if (res.status === 401 || res.status === 403) {
        setCustomSession(null);
        setCustomSess(null);
        setMeData(null);
      } else {
        setMeData(null);
      }
    } catch {
      setMeData(null);
    } finally {
      setLoadingMe(false);
    }
  };

  useEffect(() => {
    void loadMe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customSess, fbUser]);

  // Auto-enter merchant dashboard immediately once Super Admin clicks Accept
  useEffect(() => {
    if (
      meData?.account?.approvalStatus !== 'pending' ||
      meData?.account?.role === 'super_admin' ||
      (!customSess && !fbUser)
    ) {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const res = await authFetch('/api/me');
        if (!res.ok) return;
        const json = (await res.json()) as MeResponse;
        if (json.account?.approvalStatus === 'approved') {
          setMeData(json);
          showToast('تم قبول حسابك بنجاح');
          onNavigate('/admin');
        } else if (json.account?.approvalStatus && json.account.approvalStatus !== 'pending') {
          setMeData(json);
        }
      } catch {
        // ignore transient poll error
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [meData?.account?.approvalStatus, meData?.account?.role, customSess, fbUser, onNavigate]);

  // Live 5-minute OTP countdown timer
  useEffect(() => {
    if (!otpStep?.expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const targetMs = new Date(otpStep.expiresAt).getTime();
    if (!Number.isFinite(targetMs)) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [otpStep?.expiresAt]);

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleCopyPreviewCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedOtp(true);
      window.setTimeout(() => setCopiedOtp(false), 2200);
    } catch {
      const el = document.createElement('textarea');
      el.value = code;
      el.setAttribute('readonly', '');
      el.style.position = 'absolute';
      el.style.left = '-9999px';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedOtp(true);
      window.setTimeout(() => setCopiedOtp(false), 2200);
    }
  };

  const applyOtpResponse = (json: Record<string, unknown>, fromRegister: boolean) => {
    const rawPreview = String(json.previewCode ?? json.preview_code ?? '').replace(/\D/g, '').trim();
    const validPreviewCode = /^\d{4,6}$/.test(rawPreview) ? rawPreview : undefined;
    const expiresAt = json.expiresAt
      ? String(json.expiresAt)
      : new Date(Date.now() + 5 * 60 * 1000).toISOString();

    setOtpStep({
      challengeId: Number(json.challengeId || 0),
      accountId: Number(json.accountId || 0),
      maskedPhone: String(json.maskedPhone || ''),
      whatsappStatus: String(json.whatsappStatus || 'preview_only'),
      isNewMerchant: Boolean(json.isNewMerchant),
      isExistingMerchant: Boolean(json.isExistingMerchant),
      storeName: json.storeName ? String(json.storeName) : undefined,
      mode: String(json.mode || 'preview_only'),
      previewCode: validPreviewCode,
      expiresAt,
      supabaseOtpSaved: Boolean(json.supabaseOtpSaved),
      supabaseChallengeId:
        json.supabaseChallengeId !== undefined && json.supabaseChallengeId !== null
          ? Number(json.supabaseChallengeId)
          : undefined,
    });
    setOtpInput('');
    setCopiedOtp(false);
    if (fromRegister) {
      setShowOpenRegister(false);
      if (regPhone.trim()) setPhoneInput(regPhone.trim());
    }
    setAuthError('');
    showToast('تم الحفظ بنجاح');
  };

  // Step 1: Merchant enters phone number -> receives 6-digit WhatsApp OTP (preview_only box)
  const requestMerchantOtp = async () => {
    if (!phoneInput.trim()) {
      setAuthError('اكتب رقم واتساب التاجر أولاً');
      return;
    }
    setSendingOtp(true);
    setAuthError('');
    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneInput }),
      });
      const rawText = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        json = { error: `رد غير متوقع من الخادم (HTTP ${res.status})` };
      }
      if (!res.ok) {
        throw new Error(String(json.error || `خطأ HTTP ${res.status} في طلب إرسال الكود`));
      }
      applyOtpResponse(json, false);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'فشل الاتصال بالخادم أثناء طلب الكود، يرجى المحاولة مرة أخرى',
      );
    } finally {
      setSendingOtp(false);
    }
  };

  // Open merchant registration: Name, WhatsApp, Store Name, Store Type -> 6-digit code
  const handleOpenRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const cleanPhone = normalizeYemenPhone(regPhone);
    if (!cleanPhone) {
      setAuthError('رقم الواتساب اليمني يجب أن يكون 9 أرقام ويبدأ بـ 7 (مثال: 771303316)');
      return;
    }
    if (regStoreName.trim().length < 2) {
      setAuthError('يرجى إدخال اسم المتجر (حرفان على الأقل)');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/open-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: regName.trim(),
          phone: cleanPhone,
          storeName: regStoreName.trim(),
          storeType: regStoreType,
        }),
      });
      const rawText = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        json = { error: `رد غير متوقع من الخادم (HTTP ${res.status})` };
      }
      if (!res.ok) {
        throw new Error(String(json.error || `خطأ HTTP ${res.status} في تسجيل التاجر`));
      }
      applyOtpResponse(json, true);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'فشل الاتصال بالخادم أثناء التسجيل، يرجى المحاولة مرة أخرى',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  // Step 2: Merchant clicks "دخول" -> shows 6-digit code immediately, then verifies it on submit
  const handleVerifyWhatsappOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const toAscii = (s: string) =>
      String(s || '')
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    const cleanedOtp = toAscii(otpInput).replace(/\D/g, '');
    if (!otpStep) {
      await requestMerchantOtp();
      return;
    }
    if (!phoneInput.trim() && !otpStep?.accountId) {
      setAuthError('اكتب رقم هاتفك أولاً');
      return;
    }
    if (cleanedOtp.length !== 6) {
      setAuthError('أدخل الكود المكون من 6 أرقام الظاهر في الصندوق الأخضر');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: phoneInput.trim() || undefined,
          challengeId: otpStep?.challengeId ?? null,
          accountId: otpStep?.accountId ?? null,
          code: otpInput,
        }),
      });
      const rawText = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        json = { error: `رد غير متوقع من الخادم (HTTP ${res.status}): ${rawText.slice(0, 260)}` };
      }
      if (!res.ok) throw new Error(String(json.error || `خطأ HTTP ${res.status} أثناء التحقق من الكود`));
      const accountObj = json.account as NonNullable<ReturnType<typeof getCustomSession>>['account'];
      const sess = { token: String(json.token), account: accountObj };
      setCustomSession(sess);
      setCustomSess(sess);
      setOtpStep(null);
      setOtpInput('');
      window.dispatchEvent(new Event('suhail-auth-changed'));
      showToast('تم الحفظ بنجاح');
      await loadMe();

      if (accountObj?.approvalStatus === 'pending') {
        showToast('طلبك قيد المراجعة');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'الكود غير صحيح');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateOwnStore = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingStore(true);
    setAuthError('');
    try {
      const res = await authFetch('/api/merchant/create-store', {
        method: 'POST',
        body: JSON.stringify({
          name: storeName,
          storeType,
          phone: storePhone,
          whatsapp: storeWhatsapp || storePhone,
          address: storeAddress,
          instagram: storeInstagram,
          facebook: storeFacebook,
          tiktok: storeTiktok,
          walletNumbersJson: walletNums,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.status !== 'pending') throw new Error(json.error || `خطأ HTTP ${res.status} أثناء إرسال طلب المتجر`);
      showToast('تم إرسال طلب متجرك إلى المطوّر للموافقة');
      await loadMe();
      onNavigate('/admin');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'فشل إنشاء المتجر، يرجى المحاولة مرة أخرى');
    } finally {
      setCreatingStore(false);
    }
  };

  const account = meData?.account;
  const assignedStores = meData?.assignedStores || [];
  const isLoggedIn = Boolean(customSess || fbUser);
  const isSuperAdmin =
    account?.role === 'super_admin' || customSess?.account.role === 'super_admin';

  if (isLoggedIn && !loadingMe) {
    if (isSuperAdmin && assignedStores.length === 0) {
      return <AdminStoresPage onNavigate={onNavigate} />;
    }
    return <StoreAdminPage onNavigate={onNavigate} />;
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#075E54] flex flex-col justify-between overflow-x-hidden">
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#075E54] border border-[#25D366] text-[#FFFFFF] px-5 py-3 rounded-xl text-sm font-bold shadow-lg flex items-center gap-2 whitespace-nowrap"
        >
          <CheckCircle2 className="w-4 h-4 text-[#25D366] shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Clean Single-Row Executive Header — ZERO BLACK */}
      <header className="w-full bg-[#FFFFFF] border-b border-[#E6ECEF]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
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
            <span className="font-display font-extrabold text-xl tracking-tight text-[#075E54] whitespace-nowrap">
              Snookita Media
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs font-medium text-[#54656F] whitespace-nowrap">
              Snookita · أنظمة عالمية
            </span>
            {isLoggedIn && (
              <button
                type="button"
                onClick={async () => {
                  await logOut();
                  setCustomSess(null);
                  setFbUser(null);
                  setMeData(null);
                  setOtpStep(null);
                  setOtpInput('');
                  window.dispatchEvent(new Event('suhail-auth-changed'));
                }}
                className="px-3.5 py-2 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-xs font-bold text-[#075E54] flex items-center gap-1.5 hover:bg-[#E7F8EE] transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5 text-[#075E54]" />
                <span>تسجيل خروج</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Executive Viewport — Single Interface, One Program */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-8 lg:py-14 flex items-center">
        <div className="w-full grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Primary Column: Brand Title + Merchant Login Card */}
          <section className="lg:col-span-6 w-full max-w-md lg:max-w-none mx-auto space-y-6">
            {/* Explicit hierarchy: Snookita Media above, تسجيل الدخول للتاجر directly underneath */}
            <div className="space-y-1.5 text-center lg:text-right">
              <h1 className="font-display font-extrabold text-3xl sm:text-4xl text-[#075E54] tracking-tight">
                Snookita Media
              </h1>
              <p className="font-display font-bold text-lg sm:text-xl text-[#075E54]">
                تسجيل الدخول للتاجر
              </p>
              <p className="text-xs sm:text-sm text-[#54656F] leading-relaxed">
                بوابة واحدة موحدة لإدارة الردود وتنظيم الطلبات · كود 6 أرقام · صالح 5 دقائق · بدون حظر
              </p>
            </div>

            {/* Light Gray Executive Card (#F0F2F5) — Zero Black */}
            <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] p-6 sm:p-7 space-y-5">
              {authError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-xs font-bold text-[#991B1B] space-y-2"
                >
                  <p className="whitespace-pre-wrap break-words leading-relaxed font-bold">
                    {authError}
                  </p>
                  {!showOpenRegister && phoneInput.trim() && (
                    <button
                      type="button"
                      disabled={sendingOtp || authBusy}
                      onClick={() => void requestMerchantOtp()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold transition-colors disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${sendingOtp ? 'animate-spin' : ''}`} />
                      <span>كود جديد</span>
                    </button>
                  )}
                </div>
              )}

              {/* CASE 1: NOT LOGGED IN */}
              {!isLoggedIn && (
                <div>
                  {showOpenRegister ? (
                    <form onSubmit={handleOpenRegister} className="space-y-4">
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#DCE3E8]">
                        <h2 className="font-display font-extrabold text-base text-[#075E54] flex items-center gap-2">
                          <UserPlus className="w-4 h-4 text-[#25D366]" />
                          <span>تسجيل تاجر جديد</span>
                        </h2>
                        <button
                          type="button"
                          onClick={() => {
                            setShowOpenRegister(false);
                            setAuthError('');
                          }}
                          className="text-xs font-bold text-[#075E54] hover:underline whitespace-nowrap"
                        >
                          العودة للدخول
                        </button>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3 text-sm">
                        <div>
                          <label
                            htmlFor="reg-name"
                            className="block text-xs font-bold mb-1.5 text-[#075E54]"
                          >
                            الاسم الكامل
                          </label>
                          <input
                            id="reg-name"
                            type="text"
                            value={regName}
                            onChange={(e) => setRegName(e.target.value)}
                            placeholder="اكتب اسمك الكامل"
                            autoComplete="name"
                            className="w-full px-3.5 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                            required
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="reg-phone"
                            className="block text-xs font-bold mb-1.5 text-[#075E54]"
                          >
                            رقم الواتساب اليمني
                          </label>
                          <input
                            id="reg-phone"
                            type="tel"
                            inputMode="tel"
                            dir="ltr"
                            value={regPhone}
                            onChange={(e) => setRegPhone(e.target.value)}
                            placeholder="7XXXXXXXX"
                            autoComplete="tel"
                            className="w-full px-3.5 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-mono-nums font-semibold text-[#075E54] text-right placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                            required
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="reg-store-name"
                            className="block text-xs font-bold mb-1.5 text-[#075E54]"
                          >
                            اسم نشاطك التجاري
                          </label>
                          <input
                            id="reg-store-name"
                            type="text"
                            value={regStoreName}
                            onChange={(e) => setRegStoreName(e.target.value)}
                            placeholder="اكتب اسم نشاطك"
                            className="w-full px-3.5 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                            required
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="reg-store-type"
                            className="block text-xs font-bold mb-1.5 text-[#075E54]"
                          >
                            نوع النشاط
                          </label>
                          <select
                            id="reg-store-type"
                            value={regStoreType}
                            onChange={(e) => setRegStoreType(e.target.value as typeof regStoreType)}
                            className="w-full px-3.5 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] font-medium text-[#075E54] focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                          >
                            {availableSectors.map((t) => (
                              <option key={t.key} value={t.key}>
                                {t.emoji} {t.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <p className="text-[11px] text-[#54656F] leading-relaxed">
                        الأقسام المجهزة تلقائياً:{' '}
                        {(
                          availableSectors.find((s) => s.key === regStoreType)?.categories ||
                          getCategoriesForStoreType(regStoreType)
                        )
                          .map((cat) => cat.name)
                          .join(' · ') || 'حسب اختيار التاجر'}
                      </p>

                      <button
                        type="submit"
                        disabled={authBusy}
                        className="w-full min-h-[48px] py-3 px-6 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-display font-extrabold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075E54]"
                      >
                        <UserPlus className="w-4 h-4 shrink-0" />
                        <span>{authBusy ? 'جاري التسجيل وإرسال الكود...' : 'إنشاء الحساب وإرسال الكود'}</span>
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyWhatsappOtp} className="space-y-4">
                      <div>
                        <label
                          htmlFor="merchant-phone"
                          className="block text-xs font-bold mb-1.5 text-[#075E54]"
                        >
                          رقم الهاتف
                        </label>
                        <div className="flex items-stretch gap-2">
                          <input
                            id="merchant-phone"
                            type="tel"
                            inputMode="tel"
                            dir="ltr"
                            value={phoneInput}
                            onChange={(e) => {
                              setPhoneInput(e.target.value);
                              if (otpStep) {
                                setOtpStep(null);
                                setOtpInput('');
                                setCopiedOtp(false);
                              }
                            }}
                            placeholder="7XXXXXXXX"
                            autoComplete="tel"
                            className="flex-1 min-w-0 min-h-[48px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-center font-mono-nums font-bold text-base text-[#075E54] tracking-wider placeholder:text-[#54656F]/55 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => void requestMerchantOtp()}
                            disabled={sendingOtp || authBusy}
                            className="min-h-[48px] px-4 py-3 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold whitespace-nowrap transition-colors disabled:opacity-60 flex items-center gap-1.5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${sendingOtp ? 'animate-spin' : ''}`} />
                            <span>
                              {sendingOtp ? 'جاري التجهيز...' : otpStep ? 'كود جديد' : 'إظهار الكود'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Large Green Sandbox Code Box */}
                      {otpStep?.previewCode && (
                        <div
                          className="p-5 sm:p-6 rounded-2xl bg-[#E7F8EE] border-2 border-[#25D366] space-y-3.5"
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
                                صلاحية: {formatCountdown(secondsLeft)}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void requestMerchantOtp()}
                                className="px-2.5 py-1 rounded-lg bg-[#25D366] text-[#054640] text-xs font-extrabold"
                              >
                                إعادة إرسال كود جديد
                              </button>
                            )}
                          </div>

                          <div className="bg-[#FFFFFF] rounded-xl px-4 py-4 border-2 border-[#25D366]/60 text-center space-y-3">
                            <p
                              dir="ltr"
                              className="font-mono-nums font-extrabold text-4xl sm:text-5xl tracking-[0.28em] text-[#075E54] select-all pl-[0.28em]"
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
                            انسخ الكود أعلاه والصقه في خانة التحقق أدناه لتسجيل الدخول مباشرة.
                          </p>
                        </div>
                      )}

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label
                            htmlFor="merchant-otp"
                            className="block text-xs font-bold text-[#075E54]"
                          >
                            كود التحقق (6 أرقام)
                          </label>
                          {otpStep && secondsLeft > 0 && !otpStep.previewCode && (
                            <span className="text-[11px] font-mono-nums text-[#54656F]">
                              صالح لمدة {formatCountdown(secondsLeft)}
                            </span>
                          )}
                        </div>
                        <input
                          id="merchant-otp"
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          maxLength={6}
                          value={otpInput}
                          onChange={(e) =>
                            setOtpInput(
                              e.target.value
                                .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                                .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
                                .replace(/\D/g, '')
                                .slice(0, 6),
                            )
                          }
                          placeholder="••••••"
                          autoComplete="one-time-code"
                          className="w-full min-h-[54px] px-4 py-3 rounded-xl bg-[#FFFFFF] border border-[#D1DCE2] text-center font-mono-nums font-extrabold text-2xl tracking-[0.45em] text-[#075E54] placeholder:text-[#54656F]/40 focus:outline-none focus:border-[#25D366] focus:ring-2 focus:ring-[#25D366]/20"
                        />
                      </div>

                      <div className="space-y-2.5 pt-1">
                        <button
                          type="submit"
                          disabled={authBusy || sendingOtp}
                          className="w-full min-h-[48px] py-3 px-6 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-display font-extrabold text-sm transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075E54]"
                        >
                          {authBusy
                            ? 'جاري التحقق...'
                            : sendingOtp
                              ? 'جاري إظهار الكود...'
                              : otpStep
                                ? 'تأكيد الدخول'
                                : 'دخول'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setShowOpenRegister(true);
                            setOtpStep(null);
                            setOtpInput('');
                            setCopiedOtp(false);
                            setAuthError('');
                            if (phoneInput.trim()) setRegPhone(phoneInput.trim());
                          }}
                          className="w-full min-h-[46px] py-2.5 px-5 rounded-xl bg-[#FFFFFF] border border-[#075E54]/25 hover:border-[#075E54]/50 hover:bg-[#E7F8EE] text-[#075E54] font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#25D366]"
                        >
                          <UserPlus className="w-4 h-4 text-[#25D366]" />
                          <span>تسجيل تاجر جديد</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* CASE 2: LOGGED IN */}
              {isLoggedIn && loadingMe && (
                <div className="py-8 flex justify-center">
                  <div className="w-8 h-8 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
                </div>
              )}

              {isLoggedIn && !loadingMe && !isSuperAdmin && account && account.approvalStatus === 'pending' && (
                <div className="p-6 rounded-2xl bg-[#FFFFFF] border-2 border-[#25D366]/60 text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-[#E7F8EE] border border-[#25D366] flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-7 h-7 text-[#075E54]" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display font-extrabold text-lg text-[#075E54]">
                      تم استلام طلبك بنجاح
                    </h2>
                    <p className="text-xs text-[#54656F] leading-relaxed">
                      طلبك وصل إلى لوحة المطوّر. لن يتم إنشاء متجرك أو اعتماد حساب المالك قبل موافقة المطوّر.
                    </p>
                  </div>
                  <div className="bg-[#F0F2F5] rounded-xl border border-[#DCE3E8] p-3.5 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#54656F]">رقم الطلب:</span>
                      <span dir="ltr" className="font-mono-nums font-extrabold text-sm text-[#075E54]">
                        #{account.id}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#54656F]">رقم الجوال:</span>
                      <span dir="ltr" className="font-mono-nums font-bold text-[#075E54]">
                        {account.phone || account.username}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#54656F]">الحالة:</span>
                      <span className="px-2 py-0.5 rounded-lg bg-[#E7F8EE] border border-[#25D366]/50 font-extrabold text-[#075E54]">
                        قيد المراجعة
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await authFetch('/api/me');
                        if (!res.ok) return;
                        const json = (await res.json()) as MeResponse;
                        setMeData(json);
                        if (json.account?.approvalStatus === 'approved') {
                          showToast('تم قبول حسابك بنجاح');
                          onNavigate('/admin');
                        } else if (json.account?.approvalStatus === 'rejected') {
                          showToast('تم رفض طلبك، تواصل مع الدعم');
                        } else {
                          showToast(`تم استلام طلبك رقم #${account.id}`);
                        }
                      }}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <RefreshCw className="w-4 h-4 shrink-0" />
                      <span>تحديث حالة الطلب</span>
                    </button>
                    <a
                      href={`https://wa.me/967771303316?text=${encodeURIComponent(
                        `مرحباً إدارة Snookita، أرجو مراجعة طلب تسجيل التاجر رقم #${account.id} للرقم ${account.phone || account.username}`,
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0 text-[#25D366]" />
                      <span>مراسلة الأدمن واتساب</span>
                    </a>
                  </div>
                </div>
              )}

              {isLoggedIn &&
                !loadingMe &&
                !isSuperAdmin &&
                account &&
                (account.approvalStatus === 'rejected' || account.approvalStatus === 'suspended') && (
                  <div className="p-6 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-center space-y-2">
                    <Lock className="w-8 h-8 text-[#075E54] mx-auto" />
                    <p className="font-display font-extrabold text-base text-[#075E54]">
                      {account.approvalStatus === 'rejected'
                        ? 'تم رفض طلبك، تواصل مع الدعم'
                        : 'تم إيقاف حسابك، تواصل مع الدعم'}
                    </p>
                  </div>
                )}

              {isLoggedIn &&
                !loadingMe &&
                !isSuperAdmin &&
                account?.approvalStatus === 'approved' &&
                assignedStores.length === 0 && (
                  <div className="p-6 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-center space-y-4">
                    <CheckCircle2 className="w-9 h-9 text-[#25D366] mx-auto" />
                    <div className="space-y-1">
                      <h2 className="font-display font-extrabold text-lg text-[#075E54]">
                        حسابك مقبول وجاهز
                      </h2>
                      <p className="text-xs text-[#54656F]">
                        انتقل مباشرة إلى لوحتك لإضافة متجرك.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('/admin')}
                      className="w-full min-h-[48px] py-3 px-6 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] font-display font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>+ اضافة متجر</span>
                    </button>
                  </div>
                )}

              {isLoggedIn && !loadingMe && !isSuperAdmin && assignedStores.length > 0 && (
                <div className="p-5 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] space-y-4">
                  <div>
                    <h2 className="font-display font-extrabold text-base text-[#075E54]">
                      {assignedStores[0].name}
                    </h2>
                    <p className="text-xs text-[#54656F] mt-1">
                      الحساب مفعّل وجاهز لاستقبال الطلبات عبر الرابط والواتساب
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigate('/admin')}
                      className="px-4 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold transition-colors"
                    >
                      فتح لوحة التحكم
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/store/${assignedStores[0].storeCode}`)}
                      className="px-4 py-2.5 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-bold flex items-center gap-1.5 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>معاينة الرابط</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = `${window.location.origin}/store/${assignedStores[0].storeCode}`;
                        navigator.clipboard?.writeText(url);
                        showToast('تم نسخ الرابط');
                      }}
                      className="px-3.5 py-2.5 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-xs font-bold text-[#075E54] flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ الرابط</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Secondary Column: Lightweight Compressed Snookita Global Systems Visual (11 KB) */}
          <aside className="lg:col-span-6 space-y-5">
            <div className="bg-[#F0F2F5] rounded-2xl border border-[#DCE3E8] overflow-hidden">
              {!heroImgError ? (
                <img
                  src={suhailSystemsHeroImg}
                  alt="منظومة Snookita Media للأنظمة الذكية"
                  referrerPolicy="no-referrer"
                  loading="eager"
                  decoding="async"
                  onError={() => setHeroImgError(true)}
                  className="w-full h-56 sm:h-72 lg:h-[340px] object-cover"
                />
              ) : (
                <div className="w-full h-56 sm:h-72 lg:h-[340px] bg-gradient-to-br from-[#F0F2F5] via-[#E7F8EE] to-[#FFFFFF] flex items-center justify-center p-8">
                  <div className="text-center space-y-2">
                    <ShieldCheck className="w-12 h-12 text-[#075E54] mx-auto" />
                    <p className="font-display font-extrabold text-xl text-[#075E54]">
                      Snookita Media
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 text-center lg:text-right px-1">
              <p className="font-display font-bold text-base text-[#075E54]">
                من اليمن إلى العالم · بنية أنظمة رقمية موثوقة من Snookita
              </p>
              <p className="text-xs sm:text-sm text-[#54656F] leading-relaxed">
                منظومة واحدة سريعة وخفيفة حتى مع ضعف الاتصال، تربط ردود العملاء وتنظيم الطلبات وحسابات التجار ضمن واجهة واضحة وآمنة.
              </p>
            </div>
          </aside>
        </div>
      </main>

      {/* Quiet Clean Footer — Zero Black, Zero Telemetry */}
      <footer className="w-full bg-[#FFFFFF] border-t border-[#E6ECEF]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#54656F]">
          <span>
            <strong className="font-bold text-[#075E54]">Snookita</strong> · شركة أنظمة برمجية عالمية من اليمن إلى العالم
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('/privacy')}
              className="hover:text-[#075E54] transition-colors whitespace-nowrap"
            >
              سياسة الخصوصية
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/data-deletion')}
              className="hover:text-[#075E54] transition-colors whitespace-nowrap"
            >
              حذف البيانات
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default function App() {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (nextPath: string) => {
    if (nextPath !== path) {
      window.history.pushState({}, '', nextPath);
      setPath(nextPath);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  let content: React.ReactNode = null;

  if (path === '/merchant-login' || path === '/admin' || path === '/store-admin') {
    content = <MerchantAdminPortal onNavigate={navigate} />;
  } else if (path === '/merchant-dashboard') {
    content = <StoreAdminPage onNavigate={navigate} />;
  } else if (path === '/admin/health') {
    content = <AdminHealthPage onNavigate={navigate} />;
  } else if (path === '/admin/tables') {
    content = <AdminTablesPage onNavigate={navigate} />;
  } else if (path === '/admin/erd') {
    content = <AdminErdPage onNavigate={navigate} />;
  } else if (path === '/admin/exports') {
    content = <AdminExportsPage onNavigate={navigate} />;
  } else if (path === '/admin/stores' || path === '/super-admin') {
    content = <AdminStoresPage onNavigate={navigate} />;
  } else if (path === '/set-password') {
    content = <SetPasswordPage onNavigate={navigate} />;
  } else if (path === '/privacy') {
    content = <LegalPage mode="privacy" onNavigate={navigate} />;
  } else if (path === '/data-deletion') {
    content = <LegalPage mode="data-deletion" onNavigate={navigate} />;
  } else if (path.startsWith('/track/')) {
    const orderNumber = decodeURIComponent(path.slice('/track/'.length).split('/')[0] || '');
    content = <TrackOrderPage orderNumber={orderNumber} onNavigate={navigate} />;
  } else if (path.startsWith('/store/')) {
    const identifier = decodeURIComponent(path.slice('/store/'.length).split('/')[0] || '');
    content = <StorefrontPage identifier={identifier || undefined} onNavigate={navigate} />;
  } else if (path.startsWith('/wa/')) {
    const phone = decodeURIComponent(path.slice('/wa/'.length).split('/')[0] || '');
    content = <StorefrontPage identifier={phone || undefined} onNavigate={navigate} />;
  } else {
    content = <StorefrontPage onNavigate={navigate} />;
  }

  return (
    <>
      <SuperAdminGlobalBar onNavigate={navigate} />
      <OfflineIndicator />
      {content}
    </>
  );
}
