import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  GitBranch,
  KeyRound,
  Link2,
  RefreshCw,
  Search,
  ShieldCheck,
  Table2,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';

interface TableColumnInfo {
  name: string;
  dataType: string;
  udtName: string;
  normalizedType: string;
  nullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
  foreignKey: {
    targetTable: string;
    targetColumn: string;
    constraintName: string;
  } | null;
}

interface TableSampleRecord {
  label: string;
  data: Record<string, unknown>;
}

interface TableAuditFindings {
  missingColumns: string[];
  duplicateColumnGroups: Array<{
    groupLabel: string;
    columns: string[];
  }>;
  unlinkedForeignColumns: string[];
}

interface DatabaseTableReportItem {
  tableName: string;
  isRequested: boolean;
  rowCount: number;
  countError: string | null;
  columns: TableColumnInfo[];
  primaryKeys: string[];
  foreignKeys: Array<{
    column: string;
    targetTable: string;
    targetColumn: string;
    constraintName: string;
  }>;
  findings: TableAuditFindings;
  latestSample: TableSampleRecord | null;
  notableSamples: TableSampleRecord[];
  sampleError: string | null;
}

interface RequestedTableStatus {
  tableName: string;
  exists: boolean;
  rowCount: number | null;
  note: string;
}

interface DatabaseTablesReport {
  checkedAt: string;
  readOnly: true;
  databaseName: string;
  schemaName: string;
  totalTables: number;
  totalRows: number;
  tablesWithMissingColumns: number;
  tablesWithDuplicateColumns: number;
  tablesWithUnlinkedColumns: number;
  requestedTables: RequestedTableStatus[];
  tables: DatabaseTableReportItem[];
}

type FilterMode =
  | 'all'
  | 'requested'
  | 'missing'
  | 'duplicate'
  | 'unlinked'
  | 'nonempty'
  | 'empty';

interface AdminTablesPageProps {
  onNavigate: (path: string) => void;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export const AdminTablesPage: React.FC<AdminTablesPageProps> = ({ onNavigate }) => {
  const [report, setReport] = useState<DatabaseTablesReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fatalError, setFatalError] = useState<string>('');
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [copiedReport, setCopiedReport] = useState<boolean>(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setFatalError('');
    setAuthRequired(false);
    try {
      const res = await authFetch('/api/admin/tables', { cache: 'no-store' });
      const rawText = await res.text();
      if (res.status === 401 || res.status === 403) {
        setAuthRequired(true);
        setReport(null);
        setFatalError(`يتطلب صلاحية المدير العام (HTTP ${res.status})`);
        return;
      }
      if (!res.ok) {
        setReport(null);
        setFatalError(`تعذر قراءة الجداول (HTTP ${res.status}): ${rawText.slice(0, 300)}`);
        return;
      }
      const parsed = JSON.parse(rawText) as DatabaseTablesReport;
      setReport(parsed);
      // Expand requested tables + any table with findings by default for fast scanning
      const initialExpanded: Record<string, boolean> = {};
      for (const tbl of parsed.tables) {
        if (
          tbl.isRequested ||
          tbl.findings.missingColumns.length > 0 ||
          tbl.rowCount > 0
        ) {
          initialExpanded[tbl.tableName] = true;
        }
      }
      setExpandedMap(initialExpanded);
    } catch (err) {
      setReport(null);
      setFatalError(
        `فشل جلب تقرير الجداول: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const filteredTables = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.tables.filter((t) => {
      if (filterMode === 'requested' && !t.isRequested) return false;
      if (filterMode === 'missing' && t.findings.missingColumns.length === 0) return false;
      if (filterMode === 'duplicate' && t.findings.duplicateColumnGroups.length === 0) return false;
      if (filterMode === 'unlinked' && t.findings.unlinkedForeignColumns.length === 0) return false;
      if (filterMode === 'nonempty' && t.rowCount <= 0) return false;
      if (filterMode === 'empty' && t.rowCount > 0) return false;
      if (!q) return true;
      if (t.tableName.toLowerCase().includes(q)) return true;
      return t.columns.some((c) => c.name.toLowerCase().includes(q));
    });
  }, [report, filterMode, searchQuery]);

  const toggleTable = (name: string) => {
    setExpandedMap((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const setAllExpanded = (value: boolean) => {
    if (!report) return;
    const next: Record<string, boolean> = {};
    for (const t of filteredTables) next[t.tableName] = value;
    setExpandedMap((prev) => ({ ...prev, ...next }));
  };

  const buildPlainTextReport = useCallback((): string => {
    if (!report) return 'لا يوجد تقرير جداول متاح حالياً';
    const lines: string[] = [
      '====================================================',
      `تقرير جداول قاعدة البيانات — وضع العرض فقط (Read-Only)`,
      `القاعدة: ${report.databaseName} (${report.schemaName})`,
      `الوقت: ${report.checkedAt}`,
      `إجمالي الجداول: ${report.totalTables}`,
      `إجمالي الصفوف: ${report.totalRows}`,
      `جداول فيها أعمدة ناقصة: ${report.tablesWithMissingColumns}`,
      `جداول فيها أعمدة مكررة/متداخلة: ${report.tablesWithDuplicateColumns}`,
      `جداول فيها أعمدة مرجعية غير مرتبطة (بدون FK): ${report.tablesWithUnlinkedColumns}`,
      '====================================================',
      '',
      '--- الجداول المطلوبة تحديداً ---',
      ...report.requestedTables.map(
        (r) => `- ${r.tableName}: ${r.exists ? `موجود (${r.rowCount ?? 0} صف)` : 'غير موجود'} | ${r.note}`,
      ),
      '',
      '--- تفاصيل كل الجداول ---',
    ];

    for (const t of report.tables) {
      lines.push('');
      lines.push(`■ ${t.tableName} — الصفوف: ${t.rowCount} — الأعمدة: ${t.columns.length}`);
      lines.push(
        `  الأعمدة: ${t.columns
          .map(
            (c) =>
              `${c.name}:${c.normalizedType}${c.isPrimaryKey ? '[PK]' : ''}${
                c.foreignKey ? `[FK→${c.foreignKey.targetTable}.${c.foreignKey.targetColumn}]` : ''
              }${c.nullable ? '' : '[NOT NULL]'}`,
          )
          .join(', ')}`,
      );
      if (t.findings.missingColumns.length > 0) {
        lines.push(`  أعمدة ناقصة: ${t.findings.missingColumns.join(', ')}`);
      }
      if (t.findings.duplicateColumnGroups.length > 0) {
        lines.push(
          `  أعمدة متداخلة/مكررة: ${t.findings.duplicateColumnGroups
            .map((g) => `${g.groupLabel} (${g.columns.join(', ')})`)
            .join(' | ')}`,
        );
      }
      if (t.findings.unlinkedForeignColumns.length > 0) {
        lines.push(`  أعمدة بدون ربط FK: ${t.findings.unlinkedForeignColumns.join(', ')}`);
      }
      if (t.latestSample) {
        lines.push(`  ${t.latestSample.label}: ${JSON.stringify(t.latestSample.data)}`);
      }
      for (const n of t.notableSamples) {
        lines.push(`  ${n.label}: ${JSON.stringify(n.data)}`);
      }
    }
    return lines.join('\n');
  }, [report]);

  const handleCopyReport = async () => {
    const text = buildPlainTextReport();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedReport(true);
    window.setTimeout(() => setCopiedReport(false), 2400);
  };

  return (
    <div dir="rtl" className="min-h-screen bg-[#F0F2F5] text-[#075E54] flex flex-col">
      {/* Sticky WhatsApp-styled Header — ZERO Black */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#DCE3E8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin/health')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowRight className="w-4 h-4 shrink-0" />
              <span>فحص النظام</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/stores')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4 text-[#25D366] shrink-0" />
              <span>لوحة الأدمن</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Database className="w-5 h-5 text-[#25D366] shrink-0" />
                <h1 className="font-display font-extrabold text-base sm:text-lg text-[#075E54] truncate">
                  جداول قاعدة البيانات (/admin/tables)
                </h1>
              </div>
              <p className="text-[11px] text-[#54656F] truncate">
                وضع العرض فقط (Read-Only) — لا حذف ولا تعديل على أي جدول أو سجل
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin/erd')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E7F8EE] hover:bg-[#D2F2DF] border border-[#25D366] text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <GitBranch className="w-4 h-4 text-[#075E54] shrink-0" />
              <span>مخطط ERD</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/exports')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#FFFFFF] hover:bg-[#E7F8EE] border border-[#075E54]/30 text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Copy className="w-4 h-4 text-[#25D366] shrink-0" />
              <span>تصدير TXT</span>
            </button>
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'جاري القراءة...' : 'تحديث العرض'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyReport()}
              disabled={loading || !report}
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
                  <span>نسخ تقرير الجداول</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Read-only Safety Notice */}
        <div className="p-4 rounded-2xl bg-[#E7F8EE] border border-[#25D366]/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm font-bold text-[#075E54]">
            <CheckCircle2 className="w-5 h-5 text-[#25D366] shrink-0" />
            <span>
              هذا التقرير للقراءة فقط (SELECT فقط) ويعرض جميع الجداول والأعمدة والصفوف مباشرة من القاعدة المتصلة بدون أي تعديل أو حذف.
            </span>
          </div>
          {report && (
            <span
              dir="ltr"
              className="px-3 py-1 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8] text-xs font-mono-nums font-extrabold text-[#075E54]"
            >
              {report.databaseName} · {report.schemaName}
            </span>
          )}
        </div>

        {/* Auth / Error state */}
        {fatalError && (
          <div className="p-6 rounded-2xl bg-[#FFFFFF] border border-[#DCE3E8] text-center space-y-3">
            <XCircle className="w-10 h-10 text-[#DC2626] mx-auto" />
            <p className="font-display font-extrabold text-base text-[#075E54]">{fatalError}</p>
            {authRequired && (
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold"
              >
                تسجيل دخول المدير العام
              </button>
            )}
          </div>
        )}

        {/* Loading */}
        {loading && !report && (
          <div className="py-16 flex flex-col items-center gap-3 text-[#075E54]">
            <div className="w-10 h-10 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
            <p className="text-sm font-bold">جاري قراءة كل الجداول والأعمدة (قراءة فقط)...</p>
          </div>
        )}

        {report && (
          <>
            {/* Summary KPI Row */}
            <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 space-y-1">
                <p className="text-[11px] font-bold text-[#54656F]">عدد الجداول</p>
                <p className="font-display font-extrabold text-2xl text-[#075E54] font-mono-nums">
                  {report.totalTables}
                </p>
              </div>
              <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 space-y-1">
                <p className="text-[11px] font-bold text-[#54656F]">إجمالي الصفوف</p>
                <p className="font-display font-extrabold text-2xl text-[#075E54] font-mono-nums">
                  {report.totalRows.toLocaleString('en-US')}
                </p>
              </div>
              <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 space-y-1">
                <p className="text-[11px] font-bold text-[#54656F]">جداول بأعمدة ناقصة</p>
                <p className="font-display font-extrabold text-2xl text-[#075E54] font-mono-nums">
                  {report.tablesWithMissingColumns}
                </p>
              </div>
              <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 space-y-1">
                <p className="text-[11px] font-bold text-[#54656F]">جداول بأعمدة متداخلة</p>
                <p className="font-display font-extrabold text-2xl text-[#075E54] font-mono-nums">
                  {report.tablesWithDuplicateColumns}
                </p>
              </div>
              <div className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 space-y-1">
                <p className="text-[11px] font-bold text-[#54656F]">جداول بأعمدة غير مرتبطة</p>
                <p className="font-display font-extrabold text-2xl text-[#075E54] font-mono-nums">
                  {report.tablesWithUnlinkedColumns}
                </p>
              </div>
            </section>

            {/* Requested 9 Tables Checklist */}
            <section className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-display font-extrabold text-sm sm:text-base text-[#075E54] flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-[#25D366]" />
                  <span>حالة الجداول المطلوبة بالاسم</span>
                </h2>
                <span className="text-[11px] text-[#54656F] font-mono-nums">
                  آخر تحديث: {new Date(report.checkedAt).toLocaleString('ar-YE')}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {report.requestedTables.map((item) => (
                  <div
                    key={item.tableName}
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      item.exists
                        ? 'bg-[#E7F8EE]/60 border-[#25D366]/50'
                        : 'bg-[#F0F2F5] border-[#DCE3E8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span dir="ltr" className="font-mono-nums font-extrabold text-[#075E54]">
                        {item.tableName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg font-extrabold text-[11px] ${
                          item.exists
                            ? 'bg-[#25D366] text-[#054640]'
                            : 'bg-[#FFFFFF] border border-[#DCE3E8] text-[#54656F]'
                        }`}
                      >
                        {item.exists ? `${item.rowCount ?? 0} صف` : 'غير موجود'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#54656F] leading-snug">{item.note}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Quick Summary Overview Table (All tables, row counts, columns count, issues) */}
            <section className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 sm:p-5 space-y-3 overflow-hidden">
              <h2 className="font-display font-extrabold text-sm sm:text-base text-[#075E54]">
                ملخص جميع الجداول ({report.totalTables} جدول)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs border-collapse min-w-[640px]">
                  <thead>
                    <tr className="bg-[#F0F2F5] text-[#075E54] border-b border-[#DCE3E8]">
                      <th className="py-2.5 px-3 font-extrabold">اسم الجدول</th>
                      <th className="py-2.5 px-3 font-extrabold">الصفوف</th>
                      <th className="py-2.5 px-3 font-extrabold">الأعمدة</th>
                      <th className="py-2.5 px-3 font-extrabold">ناقص</th>
                      <th className="py-2.5 px-3 font-extrabold">متداخل/مكرر</th>
                      <th className="py-2.5 px-3 font-extrabold">غير مرتبط (FK)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.tables.map((t) => (
                      <tr
                        key={t.tableName}
                        className="border-b border-[#E6ECEF] hover:bg-[#F0F2F5]/60 cursor-pointer"
                        onClick={() => {
                          setExpandedMap((prev) => ({ ...prev, [t.tableName]: true }));
                          const el = document.getElementById(`tbl-${t.tableName}`);
                          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                      >
                        <td className="py-2 px-3 font-mono-nums font-extrabold text-[#075E54]" dir="ltr">
                          {t.tableName}{' '}
                          {t.isRequested && (
                            <span className="mr-1 px-1.5 py-0.5 rounded bg-[#E7F8EE] border border-[#25D366]/50 text-[10px] font-sans">
                              مطلوب
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono-nums font-bold text-[#075E54]">
                          {t.countError ? 'خطأ' : t.rowCount}
                        </td>
                        <td className="py-2 px-3 font-mono-nums text-[#54656F]">{t.columns.length}</td>
                        <td className="py-2 px-3 font-mono-nums font-bold">
                          {t.findings.missingColumns.length > 0 ? (
                            <span className="text-[#991B1B]">{t.findings.missingColumns.length}</span>
                          ) : (
                            <span className="text-[#075E54]">0</span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono-nums font-bold">
                          {t.findings.duplicateColumnGroups.length > 0 ? (
                            <span className="text-[#92400E]">{t.findings.duplicateColumnGroups.length}</span>
                          ) : (
                            <span className="text-[#075E54]">0</span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono-nums font-bold">
                          {t.findings.unlinkedForeignColumns.length > 0 ? (
                            <span className="text-[#92400E]">{t.findings.unlinkedForeignColumns.length}</span>
                          ) : (
                            <span className="text-[#075E54]">0</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Filter & Search Bar */}
            <section className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-[#54656F] absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث باسم الجدول أو اسم العمود..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-xs font-bold text-[#075E54] placeholder:text-[#54656F]/70 focus:outline-none focus:border-[#25D366]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold">
                {(
                  [
                    ['all', `الكل (${report.totalTables})`],
                    ['requested', 'المطلوبة'],
                    ['missing', `ناقصة (${report.tablesWithMissingColumns})`],
                    ['duplicate', `متداخلة (${report.tablesWithDuplicateColumns})`],
                    ['unlinked', `بدون ربط (${report.tablesWithUnlinkedColumns})`],
                    ['nonempty', 'فيها صفوف'],
                    ['empty', 'فارغة'],
                  ] as Array<[FilterMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setFilterMode(mode)}
                    className={`px-3 py-1.5 rounded-lg border transition-colors whitespace-nowrap ${
                      filterMode === mode
                        ? 'bg-[#075E54] border-[#075E54] text-[#FFFFFF]'
                        : 'bg-[#F0F2F5] border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setAllExpanded(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE]"
                >
                  فتح الكل
                </button>
                <button
                  type="button"
                  onClick={() => setAllExpanded(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] text-[#075E54] hover:bg-[#E7F8EE]"
                >
                  طي الكل
                </button>
              </div>
            </section>

            {/* Detailed Table Cards */}
            <section className="space-y-4">
              {filteredTables.length === 0 && (
                <div className="p-8 rounded-2xl bg-[#FFFFFF] border border-[#DCE3E8] text-center text-sm font-bold text-[#54656F]">
                  لا توجد جداول مطابقة للبحث أو الفلتر الحالي.
                </div>
              )}

              {filteredTables.map((tbl) => {
                const isOpen = Boolean(expandedMap[tbl.tableName]);
                const hasAnyFinding =
                  tbl.findings.missingColumns.length > 0 ||
                  tbl.findings.duplicateColumnGroups.length > 0 ||
                  tbl.findings.unlinkedForeignColumns.length > 0;

                return (
                  <article
                    key={tbl.tableName}
                    id={`tbl-${tbl.tableName}`}
                    className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleTable(tbl.tableName)}
                      className="w-full px-4 sm:px-5 py-3.5 bg-[#FFFFFF] hover:bg-[#F0F2F5]/70 flex flex-wrap items-center justify-between gap-3 text-right transition-colors"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <Table2 className="w-4 h-4 text-[#25D366] shrink-0" />
                        <span
                          dir="ltr"
                          className="font-mono-nums font-extrabold text-sm sm:text-base text-[#075E54]"
                        >
                          {tbl.tableName}
                        </span>
                        {tbl.isRequested && (
                          <span className="px-2 py-0.5 rounded-lg bg-[#E7F8EE] border border-[#25D366]/60 text-[10px] font-extrabold text-[#075E54]">
                            جدول مطلوب
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-[11px] font-mono-nums font-bold text-[#075E54]">
                          {tbl.countError ? 'خطأ في العد' : `${tbl.rowCount} صف`}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-[#F0F2F5] border border-[#DCE3E8] text-[11px] font-mono-nums font-bold text-[#54656F]">
                          {tbl.columns.length} عمود
                        </span>
                        {tbl.findings.missingColumns.length > 0 && (
                          <span className="px-2 py-0.5 rounded-lg bg-[#FEF2F2] border border-[#DC2626]/30 text-[10px] font-extrabold text-[#991B1B]">
                            ناقص: {tbl.findings.missingColumns.length}
                          </span>
                        )}
                        {tbl.findings.duplicateColumnGroups.length > 0 && (
                          <span className="px-2 py-0.5 rounded-lg bg-[#FFFBEB] border border-[#D97706]/30 text-[10px] font-extrabold text-[#92400E]">
                            متداخل: {tbl.findings.duplicateColumnGroups.length}
                          </span>
                        )}
                        {tbl.findings.unlinkedForeignColumns.length > 0 && (
                          <span className="px-2 py-0.5 rounded-lg bg-[#FFFBEB] border border-[#D97706]/30 text-[10px] font-extrabold text-[#92400E]">
                            بدون FK: {tbl.findings.unlinkedForeignColumns.length}
                          </span>
                        )}
                      </div>
                      <span className="text-[#54656F] shrink-0">
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="border-t border-[#E6ECEF] p-4 sm:p-5 space-y-4">
                        {/* Findings Banner */}
                        {hasAnyFinding ? (
                          <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#D97706]/30 space-y-2 text-xs">
                            <div className="flex items-center gap-1.5 font-extrabold text-[#92400E]">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>ملاحظات البنية لهذا الجدول:</span>
                            </div>
                            {tbl.findings.missingColumns.length > 0 && (
                              <p className="text-[#991B1B] font-bold">
                                أعمدة ناقصة:{' '}
                                <span dir="ltr" className="font-mono-nums">
                                  {tbl.findings.missingColumns.join(', ')}
                                </span>
                              </p>
                            )}
                            {tbl.findings.duplicateColumnGroups.map((g, i) => (
                              <p key={i} className="text-[#92400E] font-bold">
                                أعمدة متداخلة/مكررة ({g.groupLabel}):{' '}
                                <span dir="ltr" className="font-mono-nums">
                                  {g.columns.join(' / ')}
                                </span>
                              </p>
                            ))}
                            {tbl.findings.unlinkedForeignColumns.length > 0 && (
                              <p className="text-[#92400E] font-bold">
                                أعمدة مرجعية بدون ربط Foreign Key صريح:{' '}
                                <span dir="ltr" className="font-mono-nums">
                                  {tbl.findings.unlinkedForeignColumns.join(', ')}
                                </span>
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="px-3.5 py-2 rounded-xl bg-[#E7F8EE]/60 border border-[#25D366]/40 text-xs font-bold text-[#075E54] flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-[#25D366] shrink-0" />
                            <span>لا توجد أعمدة ناقصة أو متداخلة أو مرجعية غير مرتبطة.</span>
                          </div>
                        )}

                        {/* Columns Table */}
                        <div className="overflow-x-auto rounded-xl border border-[#DCE3E8]">
                          <table className="w-full text-right text-xs border-collapse min-w-[600px]">
                            <thead>
                              <tr className="bg-[#F0F2F5] text-[#075E54] border-b border-[#DCE3E8]">
                                <th className="py-2 px-3 font-extrabold">العمود</th>
                                <th className="py-2 px-3 font-extrabold">النوع</th>
                                <th className="py-2 px-3 font-extrabold">يقبل NULL؟</th>
                                <th className="py-2 px-3 font-extrabold">المفاتيح والربط</th>
                                <th className="py-2 px-3 font-extrabold">القيمة الافتراضية</th>
                              </tr>
                            </thead>
                            <tbody>
                              {tbl.columns.map((col) => (
                                <tr
                                  key={col.name}
                                  className="border-b border-[#E6ECEF] last:border-b-0"
                                >
                                  <td
                                    dir="ltr"
                                    className="py-2 px-3 font-mono-nums font-bold text-[#075E54] text-right"
                                  >
                                    {col.name}
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      dir="ltr"
                                      className="inline-block px-2 py-0.5 rounded bg-[#E7F8EE] border border-[#25D366]/40 font-mono-nums font-bold text-[#075E54]"
                                    >
                                      {col.normalizedType}
                                    </span>
                                    {col.dataType !== col.normalizedType && (
                                      <span
                                        dir="ltr"
                                        className="mr-1.5 text-[10px] text-[#54656F] font-mono-nums"
                                      >
                                        ({col.dataType})
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 font-bold text-[#54656F]">
                                    {col.nullable ? 'نعم (NULL)' : 'لا (مطلوب)'}
                                  </td>
                                  <td className="py-2 px-3">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {col.isPrimaryKey && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#075E54] text-[#FFFFFF] text-[10px] font-bold">
                                          <KeyRound className="w-3 h-3 text-[#25D366]" />
                                          PK
                                        </span>
                                      )}
                                      {col.foreignKey && (
                                        <span
                                          dir="ltr"
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#E7F8EE] border border-[#25D366] text-[#075E54] text-[10px] font-mono-nums font-bold"
                                        >
                                          <Link2 className="w-3 h-3" />
                                          {col.foreignKey.targetTable}.{col.foreignKey.targetColumn}
                                        </span>
                                      )}
                                      {!col.isPrimaryKey && !col.foreignKey && (
                                        <span className="text-[#54656F]/60">—</span>
                                      )}
                                    </div>
                                  </td>
                                  <td
                                    dir="ltr"
                                    className="py-2 px-3 font-mono-nums text-[11px] text-[#54656F] max-w-[200px] truncate text-right"
                                    title={col.defaultValue || ''}
                                  >
                                    {col.defaultValue || '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Latest Sample + Notable Requested Samples */}
                        {tbl.sampleError && (
                          <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 text-xs font-bold text-[#991B1B]">
                            تعذر قراءة مثال السجل: {tbl.sampleError}
                          </div>
                        )}

                        {tbl.rowCount === 0 && !tbl.sampleError && (
                          <p className="text-xs text-[#54656F] font-bold bg-[#F0F2F5] rounded-xl px-3.5 py-2.5 border border-[#DCE3E8]">
                            الجدول فارغ حالياً (0 صفوف) — لا يوجد مثال لعرضه.
                          </p>
                        )}

                        {(tbl.latestSample || tbl.notableSamples.length > 0) && (
                          <div className="space-y-2.5">
                            {tbl.latestSample && (
                              <div className="rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] p-3.5 space-y-2">
                                <p className="text-xs font-extrabold text-[#075E54]">
                                  مثال: {tbl.latestSample.label}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                                  {Object.entries(tbl.latestSample.data).map(([k, v]) => (
                                    <div
                                      key={k}
                                      className="bg-[#FFFFFF] border border-[#DCE3E8] rounded-lg px-2.5 py-1.5 flex flex-col gap-0.5 min-w-0"
                                    >
                                      <span dir="ltr" className="font-mono-nums font-bold text-[#54656F] truncate">
                                        {k}
                                      </span>
                                      <span
                                        dir="auto"
                                        className="font-mono-nums font-bold text-[#075E54] break-all"
                                      >
                                        {formatCellValue(v)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {tbl.notableSamples.map((ns, idx) => (
                              <div
                                key={`${ns.label}-${idx}`}
                                className="rounded-xl bg-[#E7F8EE]/50 border border-[#25D366]/50 p-3.5 space-y-2"
                              >
                                <p className="text-xs font-extrabold text-[#075E54]">
                                  مثال مطلوب: {ns.label}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                                  {Object.entries(ns.data).map(([k, v]) => (
                                    <div
                                      key={k}
                                      className="bg-[#FFFFFF] border border-[#25D366]/30 rounded-lg px-2.5 py-1.5 flex flex-col gap-0.5 min-w-0"
                                    >
                                      <span dir="ltr" className="font-mono-nums font-bold text-[#54656F] truncate">
                                        {k}
                                      </span>
                                      <span
                                        dir="auto"
                                        className="font-mono-nums font-bold text-[#075E54] break-all"
                                      >
                                        {formatCellValue(v)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </section>
          </>
        )}
      </main>
    </div>
  );
};
