import { useState } from 'react';
import type { ChangeEvent } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../services/api.ts';
import { mirrorImportBatchToFirestore } from '../services/firestoreSync.ts';
import type { ImportBatchLog, ImportDataType, UserRole } from '../types.ts';
import {
  autoMapColumns,
  IMPORT_FIELD_SPECS,
  IMPORT_TYPE_LABELS,
} from '../utils/logisticsModules.ts';
import type { ImportPreviewReport, ImportRowActionStatus } from '../utils/logisticsModules.ts';

interface ImportCenterPageProps {
  importBatches: ImportBatchLog[];
  userRole: UserRole;
  onRefreshData: () => Promise<void>;
}

const PREVIEW_STATUS_META: Record<ImportRowActionStatus, { label: string; cls: string }> = {
  READY_INSERT: {
    label: 'Inserir',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  },
  READY_UPDATE: {
    label: 'Atualizar',
    cls: 'bg-cyan-500/15 text-cyan-200 border-cyan-400/35',
  },
  SKIP_DUPLICATE: {
    label: 'Duplicidade ignorada',
    cls: 'bg-slate-700/60 text-slate-300 border-slate-500/40',
  },
  PROTECTED_REALTIME: {
    label: 'Protegido (Tempo Real)',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  },
  ERROR: {
    label: 'Erro',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
  },
};

const TEMPLATE_EXAMPLES: Record<ImportDataType, Array<Record<string, string | number>>> = {
  TRIPS: [
    {
      'Nº Pedido / Viagem': 'PED-9001',
      Motorista: 'MOT01',
      'Fábrica': '950',
      Placa: 'QFR1A23',
      'Data Saída': '2026-03-10 06:30',
      Status: 'CONCLUIDA',
      'Chegada Fábrica': '2026-03-10 10:15',
      'Saída Fábrica': '2026-03-10 13:00',
      'Retorno Revenda': '2026-03-10 16:45',
      'KM Inicial': 120100,
      'KM Final': 120540,
      Observações: 'Importação histórica',
    },
  ],
  MOVEMENTS: [
    {
      'Nº Pedido / Viagem': 'PED-9001',
      'Saída Revenda': '2026-03-10 06:30',
      'Chegada Fábrica': '2026-03-10 10:15',
      'Entrada Carregamento': '2026-03-10 11:00',
      'Saída Fábrica': '2026-03-10 13:00',
      'Chegada Revenda': '2026-03-10 16:45',
      Status: 'CONCLUIDA',
    },
  ],
  MILEAGE: [
    {
      Placa: 'QFR1A23',
      Data: '2026-03-10',
      'KM Inicial': 120100,
      'KM Final': 120540,
      Motorista: 'MOT01',
      'Nº Pedido': 'PED-9001',
      Observações: 'Relatório de tacógrafo',
    },
  ],
  MEALS: [
    {
      Motorista: 'MOT01',
      Data: '2026-03-10',
      'Tipo Refeição': 'Almoço',
      'Valor (R$)': 38.5,
      'Nº Pedido': 'PED-9001',
      Local: 'Posto São Cristóvão',
      Observações: 'Comprovante físico',
    },
  ],
  PRODUCTIVITY: [
    {
      Motorista: 'MOT01',
      'Competência (AAAA-MM)': '2026-03',
      'Meta Viagens': 18,
      'Meta KM': 6500,
      'Limite Refeições (R$)': 850,
      Observações: 'Meta mensal definida',
    },
  ],
};

export function ImportCenterPage({
  importBatches,
  userRole,
  onRefreshData,
}: ImportCenterPageProps) {
  const canImport = userRole === 'ADMINISTRADOR' || userRole === 'SUPERVISOR' || userRole === 'OPERADOR';
  const isAdmin = userRole === 'ADMINISTRADOR';

  const [importType, setImportType] = useState<ImportDataType>('TRIPS');
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [allowOverwriteRealtime, setAllowOverwriteRealtime] = useState(false);

  const [previewReport, setPreviewReport] = useState<ImportPreviewReport | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [lastBatchResult, setLastBatchResult] = useState<ImportBatchLog | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fieldSpecs = IMPORT_FIELD_SPECS[importType];

  function handleChangeImportType(nextType: ImportDataType) {
    setImportType(nextType);
    setPreviewReport(null);
    setLastBatchResult(null);
    setError(null);
    if (headers.length > 0) {
      setMapping(autoMapColumns(headers, nextType));
    }
  }

  function handleDownloadTemplate() {
    const sample = TEMPLATE_EXAMPLES[importType];
    const ws = XLSX.utils.json_to_sheet(sample);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Modelo');
    XLSX.writeFile(wb, `modelo_importacao_${importType.toLowerCase()}.xlsx`);
  }

  async function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPreviewReport(null);
    setLastBatchResult(null);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setError('O arquivo selecionado não contém planilhas válidas.');
        return;
      }
      const sheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      if (rows.length === 0) {
        setError('A planilha está vazia (nenhuma linha encontrada).');
        return;
      }

      const detectedHeaders = Object.keys(rows[0] ?? {}).filter((h) => h.trim().length > 0);
      setFileName(file.name);
      setHeaders(detectedHeaders);
      setRawRows(rows);
      setMapping(autoMapColumns(detectedHeaders, importType));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível ler a planilha Excel/CSV.'
      );
    }
  }

  async function handleRunPreview(overwriteOverride?: boolean) {
    if (rawRows.length === 0) return;
    setLoadingPreview(true);
    setError(null);
    try {
      const report = await api.previewImport({
        importType,
        rows: rawRows,
        mapping,
        allowOverwriteRealtime: overwriteOverride ?? allowOverwriteRealtime,
      });
      setPreviewReport(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao validar prévia da importação.');
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleCommitImport() {
    if (!previewReport || rawRows.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      const batch = await api.commitImport({
        importType,
        fileName: fileName || 'planilha.xlsx',
        rows: rawRows,
        mapping,
        allowOverwriteRealtime: isAdmin && allowOverwriteRealtime,
      });
      await mirrorImportBatchToFirestore(batch);
      setLastBatchResult(batch);
      setPreviewReport(null);
      setRawRows([]);
      setHeaders([]);
      setFileName('');
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao efetivar importação.');
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <Upload className="h-6 w-6 text-cyan-400" />
            Central de Importação Inteligente (Excel / CSV)
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Importe viagens históricas, movimentações, relatórios de KM, refeições e metas com detecção automática de duplicidades e proteção aos registros em tempo real.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadTemplate}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-cyan-400/30 text-xs font-semibold text-cyan-200 cursor-pointer shrink-0"
        >
          <Download className="h-4 w-4" />
          Baixar Planilha Modelo ({IMPORT_TYPE_LABELS[importType]})
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {lastBatchResult && (
        <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/40 p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-emerald-200 flex items-center gap-2 text-sm">
              <CheckCircle2 className="h-4 w-4" />
              Importação Concluída: {lastBatchResult.fileName}
            </span>
            <button
              type="button"
              onClick={() => setLastBatchResult(null)}
              className="text-emerald-200 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-slate-100">{lastBatchResult.summary}</p>
          <div className="flex flex-wrap gap-3 font-mono text-[11px] text-emerald-200">
            <span>Inseridos: {lastBatchResult.insertedCount}</span>
            <span>Atualizados: {lastBatchResult.updatedCount}</span>
            <span>Duplicidades ignoradas: {lastBatchResult.skippedDuplicateCount}</span>
            <span>Erros: {lastBatchResult.errorCount}</span>
          </div>
        </div>
      )}

      {/* Step 1: Select Type + Upload File */}
      <div className="surface-card rounded-2xl p-5 space-y-4 border border-blue-500/20">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-white">1. Tipo de Dados & Arquivo (.xlsx, .xls, .csv)</h2>
          <span className="text-[11px] font-mono text-cyan-300">
            <ShieldCheck className="h-3.5 w-3.5 inline mr-1" />
            Registros em tempo real protegidos por padrão
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {(Object.keys(IMPORT_TYPE_LABELS) as ImportDataType[]).map((typeKey) => {
            const active = importType === typeKey;
            return (
              <button
                key={typeKey}
                type="button"
                onClick={() => handleChangeImportType(typeKey)}
                className={`text-left rounded-xl px-3.5 py-2.5 border text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-[#1D4ED8]/90 to-[#0EA5E9]/85 border-cyan-300/45 text-white'
                    : 'bg-[#060E23] border-blue-500/20 text-slate-300 hover:border-cyan-400/35'
                }`}
              >
                {IMPORT_TYPE_LABELS[typeKey]}
              </button>
            );
          })}
        </div>

        {canImport ? (
          <label className="block rounded-2xl border-2 border-dashed border-cyan-400/35 hover:border-cyan-300/70 bg-[#060E23]/80 p-6 text-center cursor-pointer transition-colors">
            <FileSpreadsheet className="h-8 w-8 text-cyan-400 mx-auto mb-2" />
            <p className="text-xs sm:text-sm font-semibold text-white">
              {fileName ? `Arquivo carregado: ${fileName} (${rawRows.length} linhas)` : 'Clique aqui para selecionar sua planilha Excel ou CSV'}
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              Formatos aceitos: .xlsx, .xls, .csv · Até 2.000 linhas por lote
            </p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileSelected}
              className="hidden"
            />
          </label>
        ) : (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-4 text-xs text-amber-200">
            Seu perfil atual permite apenas consultar o histórico de importações.
          </div>
        )}
      </div>

      {/* Step 2: Column Mapping */}
      {headers.length > 0 && rawRows.length > 0 && (
        <div className="surface-card rounded-2xl p-5 space-y-4 border border-blue-500/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">2. Mapeamento de Colunas</h2>
              <p className="text-xs text-slate-400">
                Conferência automática das colunas da sua planilha com os campos da plataforma.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleRunPreview()}
              disabled={loadingPreview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] text-xs font-bold text-white cursor-pointer shrink-0"
            >
              {loadingPreview ? 'Analisando...' : 'Validar Prévia da Importação'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {fieldSpecs.map((spec) => (
              <div key={spec.key} className="rounded-xl bg-[#060E23] border border-blue-500/20 p-3">
                <label htmlFor={`map-${spec.key}`} className="block font-semibold text-slate-200 mb-1.5">
                  {spec.label} {spec.required && <span className="text-rose-400">*</span>}
                </label>
                <select
                  id={`map-${spec.key}`}
                  value={mapping[spec.key] || ''}
                  onChange={(e) => {
                    setMapping((prev) => ({ ...prev, [spec.key]: e.target.value }));
                    setPreviewReport(null);
                  }}
                  className="w-full rounded-lg bg-[#08132B] border border-blue-500/25 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="">— Não mapear —</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {isAdmin && (importType === 'TRIPS' || importType === 'MOVEMENTS') && (
            <label className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-400/30 p-3 text-xs text-amber-100 cursor-pointer">
              <input
                type="checkbox"
                checked={allowOverwriteRealtime}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setAllowOverwriteRealtime(checked);
                  if (previewReport) {
                    void handleRunPreview(checked);
                  }
                }}
                className="mt-0.5"
              />
              <span>
                <strong className="text-amber-300">Autorização Administrativa (Opcional):</strong> permitir atualizar dados faltantes sobre viagens já iniciadas em tempo real pelo motorista. Por segurança, permanece desativado por padrão.
              </span>
            </label>
          )}
        </div>
      )}

      {/* Step 3: Validation Preview */}
      {previewReport && (
        <div className="surface-card rounded-2xl overflow-hidden border border-cyan-500/30">
          <div className="px-5 py-4 border-b border-blue-500/20 bg-[#07112B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">3. Prévia Validada ({previewReport.totalRows} linhas)</h2>
              <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] font-mono">
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                  Inserir: {previewReport.readyInsertCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-200">
                  Atualizar: {previewReport.readyUpdateCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-slate-700/60 text-slate-300">
                  Duplicados ignorados: {previewReport.duplicateCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300">
                  Protegidos Tempo Real: {previewReport.protectedRealtimeCount}
                </span>
                <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">
                  Erros: {previewReport.errorCount}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={
                committing ||
                (previewReport.readyInsertCount === 0 && previewReport.readyUpdateCount === 0)
              }
              onClick={handleCommitImport}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 disabled:opacity-45 text-xs font-extrabold text-slate-950 cursor-pointer shrink-0"
            >
              <CheckCircle2 className="h-4 w-4" />
              {committing
                ? 'Importando dados...'
                : `Confirmar Importação (${previewReport.readyInsertCount + previewReport.readyUpdateCount} registros)`}
            </button>
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#07112B] border-b border-blue-500/20 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Linha</th>
                  <th className="px-4 py-2.5">Situação</th>
                  <th className="px-4 py-2.5">Resumo da Validação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-500/10">
                {previewReport.rows.map((row) => {
                  const meta = PREVIEW_STATUS_META[row.status];
                  return (
                    <tr key={row.rowIndex} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 font-mono text-slate-400 whitespace-nowrap">
                        #{row.rowIndex}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${meta.cls}`}>
                          {row.status === 'PROTECTED_REALTIME' && <Lock className="h-3 w-3" />}
                          {row.status === 'ERROR' && <AlertTriangle className="h-3 w-3" />}
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-200">{row.message}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Batch History */}
      <div className="surface-card rounded-2xl overflow-hidden border border-blue-500/20">
        <div className="px-5 py-4 border-b border-blue-500/15 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <History className="h-4 w-4 text-cyan-400" />
            Histórico de Lotes Importados ({importBatches.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-blue-500/20 bg-[#07112B] text-[11px] uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3">Data / Hora</th>
                <th className="px-4 py-3">Tipo</th>
                <th className="px-4 py-3">Arquivo</th>
                <th className="px-4 py-3">Responsável</th>
                <th className="px-4 py-3 text-right">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-500/10">
              {importBatches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    Nenhuma planilha importada até o momento.
                  </td>
                </tr>
              ) : (
                importBatches.map((batch) => (
                  <tr key={batch.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-slate-300 whitespace-nowrap">
                      {new Date(batch.createdAt).toLocaleString('pt-BR')}
                    </td>
                    <td className="px-4 py-3 font-semibold text-cyan-300">
                      {IMPORT_TYPE_LABELS[batch.importType]}
                    </td>
                    <td className="px-4 py-3 text-white">
                      <div>{batch.fileName}</div>
                      <div className="text-[11px] text-slate-400">{batch.summary}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{batch.importedByName}</td>
                    <td className="px-4 py-3 text-right font-mono text-[11px] whitespace-nowrap">
                      <span className="text-emerald-300">+{batch.insertedCount} ins.</span>
                      {batch.updatedCount > 0 && (
                        <span className="text-cyan-300 ml-2">{batch.updatedCount} atual.</span>
                      )}
                      {batch.skippedDuplicateCount > 0 && (
                        <span className="text-slate-400 ml-2">{batch.skippedDuplicateCount} dup.</span>
                      )}
                      {batch.errorCount > 0 && (
                        <span className="text-rose-300 ml-2">{batch.errorCount} err.</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
