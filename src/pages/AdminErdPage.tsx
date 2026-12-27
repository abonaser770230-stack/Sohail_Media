import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Database,
  GitBranch,
  KeyRound,
  Layers,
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
  findings: {
    missingColumns: string[];
    duplicateColumnGroups: Array<{
      groupLabel: string;
      columns: string[];
    }>;
    unlinkedForeignColumns: string[];
  };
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
  requestedTables: Array<{
    tableName: string;
    exists: boolean;
    rowCount: number | null;
    note: string;
  }>;
  tables: DatabaseTableReportItem[];
}

interface AdminErdPageProps {
  onNavigate: (path: string) => void;
}

export const AdminErdPage: React.FC<AdminErdPageProps> = ({ onNavigate }) => {
  const [report, setReport] = useState<DatabaseTablesReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fatalError, setFatalError] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedReport, setCopiedReport] = useState<boolean>(false);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setFatalError('');
    try {
      const res = await authFetch('/api/admin/tables', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as DatabaseTablesReport;
      setReport(data);
      if (data.tables.length > 0 && !selectedTable) {
        setSelectedTable(data.tables[0].tableName);
      }
    } catch (err) {
      setFatalError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedTable]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const filteredTables = report
    ? report.tables.filter((t) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.trim().toLowerCase();
        return (
          t.tableName.toLowerCase().includes(q) ||
          t.columns.some((c) => c.name.toLowerCase().includes(q))
        );
      })
    : [];

  const totalFkCount = report
    ? report.tables.reduce((acc, t) => acc + t.foreignKeys.length, 0)
    : 0;

  const buildErdPlainText = (): string => {
    if (!report) return 'مخطط ERD غير متاح';
    const lines: string[] = [
      '====================================================',
      'مخطط قاعدة بيانات سنوكيتا (ERD Schema & Relations)',
      `القاعدة المتصلة: ${report.databaseName} (${report.schemaName})`,
      `إجمالي الجداول: ${report.totalTables}`,
      `إجمالي الصفوف: ${report.totalRows}`,
      `إجمالي علاقات المفتاح الأجنبي (FK): ${totalFkCount}`,
      '====================================================',
      '',
    ];

    for (const t of report.tables) {
      lines.push(`[${t.tableName}] (${t.rowCount} صف)`);
      for (const c of t.columns) {
        const pk = c.isPrimaryKey ? ' [PK]' : '';
        const fk = c.foreignKey ? ` [FK -> ${c.foreignKey.targetTable}.${c.foreignKey.targetColumn}]` : '';
        const nn = c.nullable ? ' [NULL]' : ' [NOT NULL]';
        const def = c.defaultValue ? ` [DEFAULT: ${c.defaultValue}]` : '';
        lines.push(`  - ${c.name}: ${c.normalizedType}${pk}${fk}${nn}${def}`);
      }
      lines.push('');
    }
    return lines.join('\n');
  };

  const handleCopyErd = async () => {
    const text = buildErdPlainText();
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
      {/* Top Header Bar — WhatsApp Green & White, ZERO Black */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#DCE3E8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin/tables')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowRight className="w-4 h-4 shrink-0" />
              <span>جدول الجداول</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/health')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#E7F8EE] border border-[#DCE3E8] text-xs font-extrabold text-[#075E54] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4 text-[#25D366] shrink-0" />
              <span>فحص النظام</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <GitBranch className="w-5 h-5 text-[#25D366] shrink-0" />
                <h1 className="font-display font-extrabold text-base sm:text-lg text-[#075E54] truncate">
                  مخطط قواعد البيانات (ERD) — سنوكيتا
                </h1>
              </div>
              <p className="text-[11px] text-[#54656F] truncate">
                وضع العرض فقط (Read-Only) — جميع الجداول والحقول والعلاقات والمفاتيح الأجنبية
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/admin/exports')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E7F8EE] hover:bg-[#D2F2DF] border border-[#25D366] text-[#075E54] text-xs font-extrabold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Database className="w-4 h-4 text-[#075E54] shrink-0" />
              <span>تصدير TXT</span>
            </button>
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1FB859] text-[#054640] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'جاري التحميل...' : 'تحديث المخطط'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyErd()}
              disabled={loading || !report}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#075E54] hover:bg-[#054A42] text-[#FFFFFF] text-xs font-extrabold flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              {copiedReport ? (
                <>
                  <Check className="w-4 h-4 text-[#25D366] shrink-0" />
                  <span>تم النسخ</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-[#25D366] shrink-0" />
                  <span>نسخ مخطط ERD</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Connected DB Banner */}
        {report && (
          <div className="p-4 rounded-2xl bg-[#E7F8EE] border border-[#25D366]/60 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm font-extrabold text-[#075E54]">
              <Database className="w-5 h-5 text-[#25D366] shrink-0" />
              <span>
                القاعدة المتصلة الحالية:{' '}
                <span dir="ltr" className="font-mono-nums font-extrabold text-[#054640] underline">
                  {report.databaseName}
                </span>{' '}
                ({report.schemaName})
              </span>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono-nums font-bold text-[#075E54]">
              <span className="px-3 py-1 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8]">
                إجمالي الجداول: {report.totalTables}
              </span>
              <span className="px-3 py-1 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8]">
                إجمالي الصفوف: {report.totalRows.toLocaleString('en-US')}
              </span>
              <span className="px-3 py-1 rounded-xl bg-[#FFFFFF] border border-[#DCE3E8]">
                علاقات FK: {totalFkCount}
              </span>
            </div>
          </div>
        )}

        {fatalError && (
          <div className="p-6 rounded-2xl bg-[#FFFFFF] border border-[#DCE3E8] text-center space-y-3">
            <XCircle className="w-10 h-10 text-[#DC2626] mx-auto" />
            <p className="font-display font-extrabold text-base text-[#075E54]">{fatalError}</p>
          </div>
        )}

        {loading && !report && (
          <div className="py-20 flex flex-col items-center gap-3 text-[#075E54]">
            <div className="w-10 h-10 rounded-full border-4 border-[#25D366] border-t-transparent animate-spin" />
            <p className="text-sm font-bold">جاري تحميل مخطط الجداول والعلاقات...</p>
          </div>
        )}

        {report && (
          <>
            {/* Search & Filter Bar */}
            <section className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="relative w-full sm:max-w-md">
                <Search className="w-4 h-4 text-[#54656F] absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث في الجداول أو الحقول..."
                  className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] text-xs font-bold text-[#075E54] placeholder:text-[#54656F]/70 focus:outline-none focus:border-[#25D366]"
                />
              </div>
              <p className="text-xs text-[#54656F] font-bold">
                عرض {filteredTables.length} من أصل {report.totalTables} جدول
              </p>
            </section>

            {/* Visual ERD Grid of Tables (Boxes with PK, FK, Types, Nullability, Defaults, Rows) */}
            <section className="grid md:grid-cols-2 lg:grid-cols-3 gap-5 items-start">
              {filteredTables.map((tbl) => {
                const isSelected = selectedTable === tbl.tableName;
                return (
                  <div
                    key={tbl.tableName}
                    onClick={() => setSelectedTable(tbl.tableName)}
                    className={`bg-[#FFFFFF] rounded-2xl border-2 transition-all cursor-pointer shadow-sm overflow-hidden flex flex-col ${
                      isSelected ? 'border-[#25D366] ring-2 ring-[#25D366]/20' : 'border-[#DCE3E8] hover:border-[#075E54]/40'
                    }`}
                  >
                    {/* Box Header */}
                    <div className="bg-[#F0F2F5] px-4 py-3 border-b border-[#DCE3E8] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Table2 className="w-4 h-4 text-[#075E54] shrink-0" />
                        <span dir="ltr" className="font-mono-nums font-extrabold text-sm text-[#075E54] truncate">
                          {tbl.tableName}
                        </span>
                      </div>
                      <span
                        dir="ltr"
                        className="px-2 py-0.5 rounded-lg bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[11px] font-extrabold text-[#075E54] shrink-0"
                      >
                        {tbl.rowCount} صف
                      </span>
                    </div>

                    {/* Columns List */}
                    <div className="p-3 space-y-1.5 max-h-[360px] overflow-y-auto text-xs">
                      {tbl.columns.map((col) => {
                        return (
                          <div
                            key={col.name}
                            className={`p-2 rounded-xl border flex flex-col gap-1 transition-colors ${
                              col.isPrimaryKey
                                ? 'bg-[#E7F8EE] border-[#25D366]/50'
                                : col.foreignKey
                                  ? 'bg-[#F0F2F5] border-[#075E54]/30'
                                  : 'bg-[#FFFFFF] border-[#E6ECEF]'
                            }`}
                          >
                              <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0" title={col.isPrimaryKey ? 'Primary Key' : col.foreignKey ? 'Foreign Key' : ''}>
                                {col.isPrimaryKey ? (
                                  <KeyRound className="w-3.5 h-3.5 text-[#075E54] shrink-0" />
                                ) : col.foreignKey ? (
                                  <Link2 className="w-3.5 h-3.5 text-[#25D366] shrink-0" />
                                ) : (
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#54656F]/40 shrink-0" />
                                )}
                                <span
                                  dir="ltr"
                                  className={`font-mono-nums font-bold truncate ${
                                    col.isPrimaryKey ? 'text-[#075E54] font-extrabold' : 'text-[#075E54]'
                                  }`}
                                >
                                  {col.name}
                                </span>
                              </div>
                              <span
                                dir="ltr"
                                className="px-1.5 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE3E8] font-mono-nums text-[10px] font-extrabold text-[#075E54] shrink-0"
                              >
                                {col.normalizedType}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1 text-[10px] text-[#54656F]">
                              {col.isPrimaryKey && (
                                <span className="px-1 py-0.2 rounded bg-[#075E54] text-[#FFFFFF] font-bold">PK</span>
                              )}
                              {col.foreignKey && (
                                <span dir="ltr" className="px-1 py-0.2 rounded bg-[#25D366]/30 text-[#054640] font-bold font-mono-nums">
                                  FK → {col.foreignKey.targetTable}.{col.foreignKey.targetColumn}
                                </span>
                              )}
                              <span className={`px-1 py-0.2 rounded font-bold ${col.nullable ? 'bg-[#F0F2F5] text-[#54656F]' : 'bg-[#FEF2F2] text-[#991B1B]'}`}>
                                {col.nullable ? 'NULL' : 'NOT NULL'}
                              </span>
                              {col.defaultValue && (
                                <span dir="ltr" className="px-1 py-0.2 rounded bg-[#F0F2F5] font-mono-nums text-[#54656F] truncate max-w-[130px]" title={col.defaultValue}>
                                  def: {col.defaultValue}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Foreign Key Relations Summary Table */}
            <section className="bg-[#FFFFFF] rounded-2xl border border-[#DCE3E8] p-5 space-y-4">
              <h2 className="font-display font-extrabold text-base text-[#075E54] flex items-center gap-2">
                <Link2 className="w-5 h-5 text-[#25D366]" />
                <span>خريطة العلاقات بين الجداول (Foreign Key Relations)</span>
              </h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {report.tables.flatMap((t) =>
                  t.foreignKeys.map((fk) => (
                    <div
                      key={`${t.tableName}.${fk.column}->${fk.targetTable}.${fk.targetColumn}`}
                      className="p-3 rounded-xl bg-[#F0F2F5] border border-[#DCE3E8] flex items-center justify-between gap-2 text-xs"
                    >
                      <span dir="ltr" className="font-mono-nums font-extrabold text-[#075E54]">
                        {t.tableName}.{fk.column}
                      </span>
                      <span className="text-[#25D366] font-bold">→</span>
                      <span dir="ltr" className="font-mono-nums font-extrabold text-[#075E54]">
                        {fk.targetTable}.{fk.targetColumn}
                      </span>
                    </div>
                  )),
                )}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
