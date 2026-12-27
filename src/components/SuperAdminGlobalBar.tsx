import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  BellRing,
  CheckCircle2,
  KeyRound,
  MessageCircle,
  Power,
  ShieldAlert,
  ShieldCheck,
  Store,
  Unlock,
  Users,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, authFetch, getCustomSession } from '../lib/firebase.ts';
import { playMerchantAlertSound, stopMerchantAlertSound, unlockAudioContext } from '../utils/sound.ts';

interface PendingAlertItem {
  alertId: number;
  accountId: number;
  merchantName: string;
  merchantContact: string;
  message: string;
  whatsappRecipient?: string;
  whatsappStatus?: string;
  whatsappDirectUrl?: string;
  smsSender: string;
  smsRecipient: string;
  smsStatus: string;
  createdAt: string;
}

interface QuickMerchant {
  id: number;
  name: string;
  phone: string;
  email: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'suspended';
}

interface QuickStore {
  id: number;
  storeCode: string;
  name: string;
  status: 'active' | 'pending' | 'suspended';
  emergencyLocked: boolean;
}

interface SuperAdminGlobalBarProps {
  onNavigate: (path: string) => void;
}

export const SuperAdminGlobalBar: React.FC<SuperAdminGlobalBarProps> = ({ onNavigate }) => {
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [alerts, setAlerts] = useState<PendingAlertItem[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [quickMerchants, setQuickMerchants] = useState<QuickMerchant[]>([]);
  const [quickStores, setQuickStores] = useState<QuickStore[]>([]);
  const [drawerTab, setDrawerTab] = useState<'merchants' | 'stores'>('merchants');
  const [actionToast, setActionToast] = useState('');

  const seenAlertKeysRef = useRef<Set<string>>(new Set());
  const alertsCountRef = useRef<number>(0);
  alertsCountRef.current = alerts.length;

  const showQuickToast = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(''), 3500);
  };

  const checkAdminRole = useCallback(async () => {
    const custom = getCustomSession();
    if (custom) {
      setIsSuperAdmin(custom.account.role === 'super_admin');
      return;
    }
    if (!auth.currentUser) {
      setIsSuperAdmin(false);
      setAlerts([]);
      return;
    }
    try {
      const res = await authFetch('/api/me');
      if (!res.ok) {
        setIsSuperAdmin(false);
        return;
      }
      const json = await res.json();
      setIsSuperAdmin(json.account?.role === 'super_admin' || json.user?.role === 'admin');
    } catch {
      setIsSuperAdmin(false);
    }
  }, []);

  const fetchPendingAlerts = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const res = await authFetch('/api/admin/pending-alerts');
      if (!res.ok) return;
      const json = (await res.json()) as { alerts?: PendingAlertItem[] };
      const list = json.alerts || [];
      setAlerts(list);

      let hasNew = false;
      for (const a of list) {
        const key = `${a.accountId}:${a.alertId}`;
        if (!seenAlertKeysRef.current.has(key)) {
          seenAlertKeysRef.current.add(key);
          hasNew = true;
        }
      }

      if (hasNew && list.length > 0) {
        playMerchantAlertSound();
      }
    } catch {
      // ignore transient poll errors
    }
  }, [isSuperAdmin]);

  const loadQuickLists = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const [mRes, sRes] = await Promise.all([
        authFetch('/api/admin/merchants'),
        authFetch('/api/admin/stores'),
      ]);
      if (mRes.ok) {
        const mj = await mRes.json();
        setQuickMerchants(mj.merchants || []);
      }
      if (sRes.ok) {
        const sj = await sRes.json();
        setQuickStores(sj.stores || []);
      }
    } catch {
      // ignore
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    const unlock = () => unlockAudioContext();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    void checkAdminRole();
    const unsub = onAuthStateChanged(auth, () => {
      void checkAdminRole();
    });
    const onAuthChanged = () => {
      void checkAdminRole();
    };
    window.addEventListener('suhail-auth-changed', onAuthChanged);
    return () => {
      unsub();
      window.removeEventListener('suhail-auth-changed', onAuthChanged);
    };
  }, [checkAdminRole]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    const shouldPoll = () => {
      if (document.visibilityState === 'hidden') return false;
      const p = window.location.pathname || '/';
      return !(
        p === '/' ||
        p === '/admin' ||
        p === '/admin/stores' ||
        p === '/admin/health' ||
        p === '/admin/tables' ||
        p === '/admin/erd' ||
        p === '/admin/exports' ||
        p === '/super-admin' ||
        p.startsWith('/store/') ||
        p.startsWith('/wa/') ||
        p.startsWith('/track/')
      );
    };
    if (shouldPoll()) void fetchPendingAlerts();
    const pollTimer = setInterval(() => {
      if (shouldPoll()) void fetchPendingAlerts();
    }, 10000);
    return () => {
      clearInterval(pollTimer);
    };
  }, [isSuperAdmin, fetchPendingAlerts]);

  useEffect(() => {
    if (drawerOpen && isSuperAdmin) {
      void loadQuickLists();
    }
  }, [drawerOpen, isSuperAdmin, loadQuickLists]);

  const handleAlertDecision = async (accountId: number, action: 'approve' | 'reject') => {
    stopMerchantAlertSound();
    setBusyId(accountId);
    try {
      const res = await authFetch(`/api/admin/merchants/${accountId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        setAlerts((prev) => prev.filter((a) => a.accountId !== accountId));
        showQuickToast(action === 'approve' ? 'تم قبول التاجر وتفعيله ✅' : 'تم رفض طلب التاجر ⛔');
        window.dispatchEvent(new Event('suhail-admin-refresh'));
        void fetchPendingAlerts();
        if (drawerOpen) void loadQuickLists();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickMerchantAction = async (
    accountId: number,
    action: 'approve' | 'reject' | 'suspend' | 'activate',
  ) => {
    const res = await authFetch(`/api/admin/merchants/${accountId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      showQuickToast('تم تحديث حالة التاجر ✅');
      window.dispatchEvent(new Event('suhail-admin-refresh'));
      void fetchPendingAlerts();
      void loadQuickLists();
    }
  };

  const handleQuickStoreUpdate = async (
    storeId: number,
    patch: { status?: 'active' | 'suspended'; emergencyLocked?: boolean },
    msg: string,
  ) => {
    const res = await authFetch(`/api/admin/stores/${storeId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      showQuickToast(msg);
      window.dispatchEvent(new Event('suhail-admin-refresh'));
      void loadQuickLists();
    }
  };

  const handleGlobalEmergencyLock = async (locked: boolean) => {
    const res = await authFetch('/api/admin/emergency-lock-all', {
      method: 'POST',
      body: JSON.stringify({ locked }),
    });
    if (res.ok) {
      showQuickToast(locked ? 'تم تفعيل قفل الطوارئ لجميع المتاجر 🔒' : 'تم فك القفل عن جميع المتاجر 🔓');
      window.dispatchEvent(new Event('suhail-admin-refresh'));
      void loadQuickLists();
    }
  };

  const curPath = window.location.pathname || '/';
  if (
    !isSuperAdmin ||
    curPath === '/' ||
    curPath === '/admin' ||
    curPath === '/admin/stores' ||
    curPath === '/admin/health' ||
    curPath === '/admin/tables' ||
    curPath === '/admin/erd' ||
    curPath === '/admin/exports' ||
    curPath === '/super-admin' ||
    curPath.startsWith('/store/') ||
    curPath.startsWith('/wa/') ||
    curPath.startsWith('/track/')
  ) {
    return null;
  }

  return (
    <>
      {actionToast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] bg-[#111111] border border-[#25D366] text-white px-5 py-2.5 rounded-2xl text-xs font-bold shadow-2xl">
          {actionToast}
        </div>
      )}

      {/* Priority #0: Persistent Super Admin Registration Notification at Top of Screen (stays until Accept or Reject) */}
      {alerts.length > 0 && (
        <div className="sticky top-0 z-50 bg-[#111111] text-white border-b-2 border-[#25D366] shadow-2xl">
          <div className="max-w-6xl mx-auto px-4 py-3 space-y-2.5">
            {alerts.map((al) => (
              <div
                key={`${al.accountId}-${al.alertId}`}
                className="flex flex-wrap items-center justify-between gap-3 bg-white/5 border border-[#25D366]/50 rounded-2xl p-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#25D366] text-[#111111] flex items-center justify-center shrink-0 animate-pulse">
                    <BellRing className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-display font-extrabold text-sm sm:text-base text-white">
                      طلب تسجيل جديد من {al.merchantContact} - بانتظار موافقتك
                    </p>
                    <p className="text-[11px] text-[#25D366] font-bold">
                      💬 1) واتساب الأدمن الرئيسي 771303316 عبر UltraMsg (قبول / رفض) • 2) إشعار التطبيق • 3) SMS احتياطي ({al.smsStatus === 'not_needed_whatsapp_sent' ? 'غير مطلوب' : al.smsStatus === 'sent' ? 'تم الإرسال' : 'جاهز كاحتياط'})
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {al.whatsappDirectUrl && (
                    <a
                      href={al.whatsappDirectUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-[#25D366]/50 text-white text-xs font-bold flex items-center gap-1 transition"
                      title="فتح إشعار واتساب الأدمن الرئيسي 771303316"
                    >
                      <MessageCircle className="w-4 h-4 text-[#25D366]" />
                      <span>واتساب</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => playMerchantAlertSound()}
                    className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                    title="إعادة تشغيل صوت التنبيه"
                  >
                    <Volume2 className="w-4 h-4 text-[#25D366]" />
                  </button>
                  <button
                    type="button"
                    disabled={busyId === al.accountId}
                    onClick={() => handleAlertDecision(al.accountId, 'approve')}
                    className="px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#128C7E] hover:text-white text-[#111111] text-xs font-extrabold flex items-center gap-1 transition"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>قبول</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === al.accountId}
                    onClick={() => handleAlertDecision(al.accountId, 'reject')}
                    className="px-4 py-2 rounded-xl bg-black hover:bg-white/15 border border-white/35 text-white text-xs font-extrabold flex items-center gap-1 transition"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>رفض</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Persistent Super Admin Quick Control Strip (Accessible from ANY page) */}
      <div className="bg-[#075E54] text-white border-b border-black/20">
        <div className="max-w-6xl mx-auto px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold">
            <ShieldCheck className="w-4 h-4 text-[#25D366]" />
            <span>الأدمن الرئيسي 👑</span>
            {alerts.length > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-[#25D366] text-[#111111] font-mono-nums font-extrabold">
                {alerts.length} طلب بانتظارك
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-[#25D366] hover:bg-white text-[#111111] font-extrabold transition"
            >
              إدارة سريعة (تجار / متاجر)
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/set-password')}
              className="px-3 py-1.5 rounded-lg bg-[#111111] hover:bg-black text-white font-bold inline-flex items-center gap-1"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#25D366]" />
              <span>تعيين كلمة السر (النمط)</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white font-bold"
            >
              لوحة الأدمن الكاملة
            </button>
          </div>
        </div>
      </div>

      {/* Super Admin Anywhere Quick Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex justify-end">
          <div className="w-full max-w-lg bg-white text-[#111111] h-full flex flex-col shadow-2xl">
            <div className="bg-[#111111] text-white px-5 py-4 flex items-center justify-between border-b border-[#25D366]/40">
              <div>
                <h2 className="font-display font-extrabold text-base">
                  التحكم السريع للأدمن الرئيسي
                </h2>
                <p className="text-[11px] text-white/75">
                  قبول، رفض، توقيف تاجر، أو توقيف متجر من أي مكان
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-[#F0FDF4] border-b border-[#128C7E]/25 flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDrawerTab('merchants')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
                    drawerTab === 'merchants' ? 'bg-[#128C7E] text-white' : 'bg-white text-[#111111]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>التجار ({quickMerchants.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('stores')}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 ${
                    drawerTab === 'stores' ? 'bg-[#128C7E] text-white' : 'bg-white text-[#111111]'
                  }`}
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>المتاجر ({quickStores.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleGlobalEmergencyLock(true)}
                className="px-3 py-2 rounded-xl bg-[#111111] text-white text-xs font-bold flex items-center gap-1"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-[#25D366]" />
                <span>قفل طوارئ عام</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {drawerTab === 'merchants' ? (
                quickMerchants.length === 0 ? (
                  <p className="text-center text-sm text-[#111111]/60 py-10">لا يوجد تجار مسجلين حالياً</p>
                ) : (
                  quickMerchants.map((m) => (
                    <div
                      key={m.id}
                      className="p-4 rounded-2xl border border-black/15 bg-white space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm">{m.name}</p>
                          <p className="text-xs font-mono-nums text-[#111111]/65">
                            {m.phone || m.email}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            m.approvalStatus === 'approved'
                              ? 'bg-[#25D366] text-[#111111]'
                              : m.approvalStatus === 'pending'
                                ? 'bg-[#F0FDF4] text-[#075E54] border border-[#128C7E]/30'
                                : 'bg-[#111111] text-white'
                          }`}
                        >
                          {m.approvalStatus === 'approved'
                            ? 'مفعل'
                            : m.approvalStatus === 'pending'
                              ? 'بانتظار الموافقة'
                              : m.approvalStatus === 'rejected'
                                ? 'مرفوض'
                                : 'موقوف'}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {m.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            onClick={() =>
                              handleQuickMerchantAction(
                                m.id,
                                m.approvalStatus === 'suspended' ? 'activate' : 'approve',
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-[#128C7E] text-white text-xs font-bold"
                          >
                            {m.approvalStatus === 'suspended' ? 'تفعيل' : 'قبول'}
                          </button>
                        )}
                        {m.approvalStatus === 'pending' && (
                          <button
                            type="button"
                            onClick={() => handleQuickMerchantAction(m.id, 'reject')}
                            className="px-3 py-1.5 rounded-lg bg-[#111111] text-white text-xs font-bold"
                          >
                            رفض
                          </button>
                        )}
                        {m.approvalStatus === 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleQuickMerchantAction(m.id, 'suspend')}
                            className="px-3 py-1.5 rounded-lg bg-white border border-black/25 text-[#111111] text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Ban className="w-3 h-3" />
                            <span>توقيف تاجر</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )
              ) : quickStores.length === 0 ? (
                <p className="text-center text-sm text-[#111111]/60 py-10">لا توجد متاجر منشأة حالياً</p>
              ) : (
                quickStores.map((st) => (
                  <div
                    key={st.id}
                    className="p-4 rounded-2xl border border-black/15 bg-white space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="px-2 py-0.5 rounded bg-[#111111] text-[#25D366] text-[11px] font-mono-nums font-bold">
                          {st.storeCode}
                        </span>
                        <p className="font-bold text-sm mt-1">{st.name}</p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          st.status === 'active' && !st.emergencyLocked
                            ? 'bg-[#25D366] text-[#111111]'
                            : 'bg-[#111111] text-white'
                        }`}
                      >
                        {st.emergencyLocked
                          ? 'مقفل طوارئ'
                          : st.status === 'active'
                            ? 'مفعل'
                            : 'متوقف'}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {st.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickStoreUpdate(
                              st.id,
                              { status: 'suspended' },
                              `تم إيقاف متجر ${st.name}`,
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-white border border-black/25 text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Power className="w-3 h-3" />
                          <span>توقيف متجر</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickStoreUpdate(
                              st.id,
                              { status: 'active' },
                              `تم تفعيل متجر ${st.name}`,
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-[#25D366] text-[#111111] text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Power className="w-3 h-3" />
                          <span>تفعيل متجر</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          handleQuickStoreUpdate(
                            st.id,
                            { emergencyLocked: !st.emergencyLocked },
                            st.emergencyLocked ? 'تم فك قفل الطوارئ' : 'تم قفل المتجر بزر الطوارئ',
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#111111] text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        {st.emergencyLocked ? (
                          <>
                            <Unlock className="w-3 h-3 text-[#25D366]" />
                            <span>فك الطوارئ</span>
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="w-3 h-3 text-[#25D366]" />
                            <span>قفل طوارئ</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
