import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Database,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  XCircle,
} from 'lucide-react';
import { authFetch, getCustomSession } from '../lib/firebase.ts';

export interface HealthCheckItem {
  index: number;
  key: string;
  group: string;
  title: string;
  status: 'pass' | 'fail' | 'not_run';
  statusLabel: 'صح ✅' | 'تحذير ⚠️' | 'غلط ❌' | 'الفحص ما اشتغل ❌';
  warning?: boolean;
  count: number | null;
  detail: string;
  rawError: string | null;
  durationMs: number;
}

export interface HealthReport {
  checkedAt: string;
  total: number;
  passCount: number;
  warningCount?: number;
  failCount: number;
  notRunCount: number;
  allHealthy: boolean;
  summaryText: string;
  checks: HealthCheckItem[];
}

interface AdminHealthPageProps {
  onNavigate: (path: string) => void;
}

export const AdminHealthPage: React.FC<AdminHealthPageProps> = ({ onNavigate }) => {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fatalError, setFatalError] = useState<string>('');
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [filterMode, setFilterMode] = useState<'all' | 'issues' | 'pass'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedReport, setCopiedReport] = useState<boolean>(false);
  const [unblocking, setUnblocking] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<string>('');

  const runDiagnostics = useCallback(async () => {
    setLoading(true);
    setFatalError('');
    setAuthRequired(false);
    try {
      const res = await authFetch('/api/admin/health', { cache: 'no-store' });
      const rawText = await res.text();
      if (res.status === 401 || res.status === 403) {
        setAuthRequired(true);
        setReport(null);
        setFatalError(`HTTP ${res.status}: ${rawText}`);
        return;
      }
      if (!res.ok) {
        setReport(null);
        setFatalError(`الفحص فشل — HTTP ${res.status}: ${rawText}`);
        return;
      }
      const parsed = JSON.parse(rawText) as HealthReport;
      setReport(parsed);
    } catch (err) {
      setReport(null);
      setFatalError(
        `الفحص فشل: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runDiagnostics();
  }, [runDiagnostics]);

  const handleUnblockAll = async () => {
    const confirmed = window.confirm('سيتم إلغاء قفل الحسابات النشطة واستهلاك رموز التحقق غير المستهلكة. هل تريد المتابعة؟');
    if (!confirmed) return;
    setUnblocking(true);
    setActionMessage('');
    try {
      const res = await authFetch('/api/admin/health/unblock-all', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const rawText = await res.text();
      let parsed: {
        ok?: boolean;
        unblockedAccountsCount?: number;
        clearedSqlOtpCount?: number;
        supabaseNotice?: string;
        error?: string;
      } = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { error: rawText };
      }
      if (!res.ok) {
        setActionMessage(`فشل فك الحظر (HTTP ${res.status}): ${parsed.error || rawText}`);
        return;
      }
      setActionMessage(
        `تم فك حظر ${parsed.unblockedAccountsCount ?? 0} حساب وتصفير ${parsed.clearedSqlOtpCount ?? 0} كود تحقق — ${parsed.supabaseNotice || ''}`,
      );
      await runDiagnostics();
    } catch (err) {
      setActionMessage(
        `فشل فك الحظر: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setUnblocking(false);
    }
  };

  const buildPlainTextReport = useCallback((): string => {
    if (!report) {
      return `تقرير الفحص الشامل (/admin/health)\nالحالة: الفحص ما اشتغل ❌\nالسبب: ${fatalError || 'الفحص فشل'}`;
    }
    const lines: string[] = [
      '====================================================',
      'تقرير الفحص الشامل — Snookita Media (/admin/health)',
      `وقت الفحص: ${report.checkedAt}`,
      `إجمالي الفحوصات: ${report.total}`,
      `نجح (صح ✅): ${report.passCount}`,
      `فشل (غلط ❌): ${report.failCount}`,
      `ما اشتغل (الفحص ما اشتغل ❌): ${report.notRunCount}`,
      `النتيجة النهائية: ${report.summaryText}`,
      '====================================================',
      '',
    ];
    for (const c of report.checks) {
      lines.push(
        `[${c.index}/30] (${c.group}) ${c.title}`,
      );
      lines.push(
        `  الحالة: ${c.statusLabel}${c.count !== null ? ` | العدد: ${c.count}` : ''} | المدة: ${c.durationMs}ms`,
      );
      lines.push(`  التفاصيل: ${c.detail}`);
      if (c.rawError) {
        lines.push(`  الخطأ الحقيقي: ${c.rawError}`);
      }
      lines.push('');
    }
    return lines.join('\n');
  }, [report, fatalError]);

  const handleCopyFullReport = async () => {
    const text = buildPlainTextReport();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'absolute';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedReport(true);
    window.setTimeout(() => setCopiedReport(false), 2500);
  };

  const filteredChecks = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.checks.filter((c) => {
      if (filterMode === 'issues' && c.status === 'pass') return false;
      if (filterMode === 'pass' && c.status !== 'pass') return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        c.detail.toLowerCase().includes(q) ||
        (c.rawError || '').toLowerCase().includes(q) ||
        String(c.index).includes(q)
      );
    });
  }, [report, filterMode, searchQuery]);

  const issuesTotal = report ? report.failCount + report.notRunCount : 0;
  const session = getCustomSession();

  return (
    <div dir="rtl" className="min-h-screen bg-[#F0F2F5] text-[#075E54] flex flex-col">
      {/* Top Executive Bar — WhatsApp Green & White, ZERO Black */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#DCE3E8]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin/stores')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowRight className="w-4 h-4 shrink-0" />
              <span>رجوع</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#25D366] shrink-0" />
                <h1 className="font-display font-extrabold text-base sm:text-lg text-[#075E54] truncate">
                  الفحص الشامل للنظام (/admin/health)
                </h1>
              </div>
              <p className="text-[11px] text-[#54656F] truncate">
                30 فحصاً معزولاً بدون إخفاء أي خطأ من Supabase أو قاعدة البيانات
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void runDiagnostics()}
              disabled={loading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'جاري الفحص...' : 'إعادة الفحص'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyFullReport()}
              disabled={loading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {copiedReport ? (
                <>
                  <Check className="w-4 h-4 text-[#25D366] shrink-0" />
                  <span>تم نسخ التقرير</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[#25D366] shrink-0" />
                  <span>نسخ تقرير كامل</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleUnblockAll()}
              disabled={unblocking || authRequired}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#075E54]/30 text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Unlock className="w-4 h-4 text-[#075E54] shrink-0" />
              <span>{unblocking ? 'جاري فك الحظر...' : 'فك حظر الكل'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/tables')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E7F8EE] hover:bg-[#D2F2DF] border border-[#25D366] text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Database className="w-4 h-4 text-[#075E54] shrink-0" />
              <span>عرض الجداول</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/exports')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#075E54]/30 text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Copy className="w-4 h-4 text-[#25D366] shrink-0" />
              <span>تصدير TXT</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {actionMessage && (
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-xl bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-xs sm:text-sm font-bold leading-relaxed"
          >
            {actionMessage}
          </div>
        )}

        {/* Loading skeleton */}
        {loading && !report && (
          <section className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 rounded-full border-3 border-[#25D366] border-t-transparent animate-spin" />
              <p className="font-display font-extrabold text-sm text-[#075E54]">
                جاري تنفيذ 30 فحصاً منفصلاً على Supabase وقاعدة البيانات والبوت...
              </p>
            </div>
            <div className="grid sm:grid-cols-4 gap-3">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-20 rounded-xl bg-[#F0F2F5] animate-pulse" />
              ))}
            </div>
          </section>
        )}

        {/* Fatal / Auth error banner (never masks errors) */}
        {!loading && fatalError && (
          <section
            role="alert"
            className="bg-[#FEF2F2] rounded-2xl border-2 border-[#DC2626] p-6 space-y-4 text-[#991B1B]"
          >
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <XCircle className="w-6 h-6 text-[#DC2626] shrink-0" />
                <div>
                  <h2 className="font-display font-extrabold text-lg">
                    الفحص ما اشتغل ❌
                  </h2>
                  <p className="text-xs font-bold">
                    {authRequired
                      ? 'هذه الصفحة مخصصة لحساب الأدمن الرئيسي (Super Admin) فقط.'
                      : 'السبب: الفحص فشل'}
                  </p>
                </div>
              </div>
              {authRequired && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('/admin/stores')}
                    className="px-4 py-2.5 rounded-xl bg-[#075E54] text-[#FFFFFF] text-xs font-extrabold whitespace-nowrap"
                  >
                    تسجيل دخول الأدمن الرئيسي
                  </button>
                  {!session && (
                    <button
                      type="button"
                      onClick={() => onNavigate('/merchant-login')}
                      className="px-4 py-2.5 rounded-xl bg-[#FFFFFF] border border-[#075E54]/30 text-[#075E54] text-xs font-extrabold whitespace-nowrap"
                    >
                      صفحة الدخول
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-[#FFFFFF] border border-[#DC2626]/30">
              <p className="text-[11px] font-bold mb-1">رسالة الخطأ الحقيقية:</p>
              <pre
                dir="ltr"
                className="text-xs font-mono-nums whitespace-pre-wrap break-all leading-relaxed text-[#991B1B]"
              >
                {fatalError}
              </pre>
            </div>
          </section>
        )}

        {/* Summary Dashboard & Verdict */}
        {report && (
          <>
            <section
              aria-label="ملخص نتائج الفحص الشامل"
              className={`rounded-2xl border-2 p-5 sm:p-6 space-y-5 ${
                report.allHealthy
                  ? 'bg-[#FFFFFF] border-[#25D366]'
                  : 'bg-[#FFFFFF] border-[#DC2626]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {report.allHealthy ? (
                    <div className="w-12 h-12 rounded-2xl bg-[#E7F8EE] border border-[#25D366] flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-7 h-7 text-[#075E54]" />
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-[#FEF2F2] border border-[#DC2626] flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-7 h-7 text-[#DC2626]" />
                    </div>
                  )}
                  <div>
                    <h2
                      className={`font-display font-extrabold text-xl sm:text-2xl ${
                        report.allHealthy ? 'text-[#075E54]' : 'text-[#991B1B]'
                      }`}
                    >
                      {report.summaryText}
                    </h2>
                    <p className="text-xs text-[#54656F] font-mono-nums mt-0.5">
                      وقت الفحص: {new Date(report.checkedAt).toLocaleString('ar-YE')}
                    </p>
                  </div>
                </div>

                {!report.allHealthy && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('issues')}
                    className="px-4 py-2 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/40 text-[#991B1B] text-xs font-extrabold whitespace-nowrap"
                  >
                    عرض الأخطاء فقط ({issuesTotal})
                  </button>
                )}
              </div>

              {/* 4 Tabular Metric Tiles */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8]">
                  <p className="text-xs font-bold text-[#54656F]">إجمالي الفحوصات</p>
                  <p className="font-mono-nums font-extrabold text-2xl text-[#075E54] mt-1">
                    {report.total}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#E7F8EE] border border-[#25D366]/60">
                  <p className="text-xs font-bold text-[#075E54]">صح ✅</p>
                  <p className="font-mono-nums font-extrabold text-2xl text-[#075E54] mt-1">
                    {report.passCount}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/40">
                  <p className="text-xs font-bold text-[#991B1B]">غلط ❌</p>
                  <p className="font-mono-nums font-extrabold text-2xl text-[#991B1B] mt-1">
                    {report.failCount}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#D97706]/40">
                  <p className="text-xs font-bold text-[#92400E]">الفحص ما اشتغل ❌</p>
                  <p className="font-mono-nums font-extrabold text-2xl text-[#92400E] mt-1">
                    {report.notRunCount}
                  </p>
                </div>
              </div>

              {/* Filter Tabs + Search */}
              <div className="pt-2 border-t border-[#DCE3E8] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors whitespace-nowrap ${
                      filterMode === 'all'
                        ? 'bg-[#075E54] border-[#075E54] text-[#FFFFFF]'
                        : 'bg-[#F0F2F5] border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE]'
                    }`}
                  >
                    الكل ({report.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('issues')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors whitespace-nowrap ${
                      filterMode === 'issues'
                        ? 'bg-[#991B1B] border-[#991B1B] text-[#FFFFFF]'
                        : 'bg-[#FEF2F2] border-[#DC2626]/30 text-[#991B1B] hover:bg-[#FEE2E2]'
                    }`}
                  >
                    الأخطاء ({issuesTotal})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('pass')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition-colors whitespace-nowrap ${
                      filterMode === 'pass'
                        ? 'bg-[#25D366] border-[#25D366] text-[#054640]'
                        : 'bg-[#E7F8EE] border-[#25D366]/40 text-[#075E54] hover:bg-[#D1F4DF]'
                    }`}
                  >
                    الناجحة ({report.passCount})
                  </button>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-[#54656F] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="بحث في الفحوصات أو الأخطاء..."
                    className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-xs font-bold text-[#075E54] placeholder:text-[#54656F]/60 focus:outline-none focus:border-[#25D366] focus:bg-[#FFFFFF]"
                  />
                </div>
              </div>
            </section>

            {/* All 30 Checks List */}
            <section aria-label="قائمة الـ 30 فحص" className="space-y-3">
              {filteredChecks.length === 0 ? (
                <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-8 text-center text-sm font-bold text-[#54656F]">
                  لا توجد فحوصات مطابقة للفلتر الحالي.
                </div>
              ) : (
                filteredChecks.map((item) => {
                  const isPass = item.status === 'pass';
                  const isWarning = Boolean(item.warning || item.statusLabel === 'تحذير ⚠️');
                  const isNotRun = item.status === 'not_run';
                  return (
                    <article
                      key={item.key}
                      className={`rounded-2xl border p-4 sm:p-5 space-y-2.5 bg-[#FFFFFF] ${
                        isWarning
                          ? 'border-[#D97706]/60'
                          : isPass
                            ? 'border-[#DCE3E8]'
                            : isNotRun
                              ? 'border-[#D97706]'
                              : 'border-[#DC2626]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-xl font-mono-nums font-extrabold text-xs flex items-center justify-center shrink-0 ${
                              isWarning
                                ? 'bg-[#FFFBEB] text-[#92400E] border border-[#D97706]/50'
                                : isPass
                                  ? 'bg-[#E7F8EE] text-[#075E54] border border-[#25D366]/50'
                                  : isNotRun
                                    ? 'bg-[#FFFBEB] text-[#92400E] border border-[#D97706]/50'
                                    : 'bg-[#FEF2F2] text-[#991B1B] border border-[#DC2626]/50'
                            }`}
                          >
                            {item.index}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-[#F0F2F5] text-[#54656F] border border-[#DCE3E8]">
                                {item.group}
                              </span>
                              <h3 className="font-display font-extrabold text-sm sm:text-base text-[#075E54]">
                                {item.title}
                              </h3>
                            </div>
                            <p className="text-xs sm:text-sm text-[#54656F] mt-1 leading-relaxed">
                              {item.detail}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.count !== null && (
                            <span className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] font-mono-nums text-xs font-extrabold text-[#075E54]">
                              العدد: {item.count}
                            </span>
                          )}
                          <span className="px-2 py-1 rounded-lg bg-[#F0F2F5] font-mono-nums text-[11px] text-[#54656F]">
                            {item.durationMs}ms
                          </span>
                          <span
                            className={`px-3 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1 whitespace-nowrap ${
                              isWarning
                                ? 'bg-[#FFFBEB] text-[#92400E] border border-[#D97706]'
                                : isPass
                                  ? 'bg-[#E7F8EE] text-[#075E54] border border-[#25D366]'
                                  : isNotRun
                                    ? 'bg-[#FFFBEB] text-[#92400E] border border-[#D97706]'
                                    : 'bg-[#FEF2F2] text-[#991B1B] border border-[#DC2626]'
                            }`}
                          >
                            {isWarning ? (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            ) : isPass ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : isNotRun ? (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{item.statusLabel}</span>
                          </span>
                        </div>
                      </div>

                      {/* Real raw error box — NEVER truncated or hidden */}
                      {item.rawError && (
                        <div
                          className={`p-3.5 rounded-xl border ${
                            isNotRun
                              ? 'bg-[#FFFBEB] border-[#D97706]/40 text-[#92400E]'
                              : 'bg-[#FEF2F2] border-[#DC2626]/40 text-[#991B1B]'
                          }`}
                        >
                          <p className="text-[11px] font-extrabold mb-1">
                            {isNotRun ? 'سبب تعطل الفحص (بدون اختصار):' : 'رسالة الخطأ الحقيقية (بدون اختصار):'}
                          </p>
                          <pre
                            dir="auto"
                            className="text-xs font-mono-nums whitespace-pre-wrap break-all leading-relaxed"
                          >
                            {item.rawError}
                          </pre>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
};
