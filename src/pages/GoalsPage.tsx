import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Award,
  Building2,
  CalendarRange,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Target,
  Trash2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { api } from '../services/api.ts';
import { mirrorGoalToFirestore } from '../services/firestoreSync.ts';
import type {
  Driver,
  Factory,
  GoalConfig,
  GoalScope,
  KpiDefinition,
  MealRecord,
  MileageRecord,
  Trip,
  UserRole,
} from '../types.ts';
import { formatMonthLabel } from '../utils/analytics.ts';
import { exportToCsv, exportToExcel } from '../utils/export.ts';
import { formatKpiValue } from '../utils/kpiEngine.ts';
import {
  computeDriverGoalProgressRows,
  computeFactoryGoalProgressRows,
  computeGoalMonthlyEvolution,
} from '../utils/logisticsModules.ts';
import type { GoalMetricEvaluation, GoalMetricStatus } from '../utils/logisticsModules.ts';

interface GoalsPageProps {
  goals: GoalConfig[];
  drivers: Driver[];
  factories: Factory[];
  trips: Trip[];
  mileageLogs: MileageRecord[];
  mealExpenses: MealRecord[];
  kpiDefinitions: KpiDefinition[];
  userRole: UserRole;
  onRefreshData: () => Promise<void>;
}

type GoalsTab = 'MOTORISTAS' | 'FABRICAS' | 'EVOLUCAO';

const STATUS_BADGE: Record<GoalMetricStatus, { label: string; cls: string }> = {
  ATINGIDA: {
    label: 'Meta atingida',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  },
  EM_ANDAMENTO: {
    label: 'Em andamento',
    cls: 'bg-cyan-500/15 text-cyan-200 border-cyan-400/35',
  },
  ABAIXO_META: {
    label: 'Abaixo da meta',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
  },
  SEM_META: {
    label: 'Sem meta configurada',
    cls: 'bg-slate-700/50 text-slate-400 border-slate-500/30',
  },
};

function buildPeriodOptions(): Array<{ value: string; label: string }> {
  const now = new Date();
  const options: Array<{ value: string; label: string }> = [];
  // Next month
  const nextDt = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextKey = `${nextDt.getFullYear()}-${String(nextDt.getMonth() + 1).padStart(2, '0')}`;
  options.push({ value: nextKey, label: `${formatMonthLabel(nextKey)} (Próximo mês)` });

  for (let i = 0; i < 8; i++) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    options.push({ value: key, label: formatMonthLabel(key) });
  }
  options.push({ value: 'DEFAULT', label: 'Meta Padrão (Todos os meses)' });
  return options;
}

function formatMetricVal(metric: GoalMetricEvaluation, val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  if (metric.unit === 'currency') {
    return val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  if (metric.unit === 'pct') {
    return `${val.toFixed(1)}%`;
  }
  return formatKpiValue(val, metric.unit);
}

export function GoalsPage({
  goals,
  drivers,
  factories,
  trips,
  mileageLogs,
  mealExpenses,
  kpiDefinitions,
  userRole,
  onRefreshData,
}: GoalsPageProps) {
  const canManage = userRole === 'ADMINISTRADOR' || userRole === 'SUPERVISOR';
  const periodOptions = useMemo(() => buildPeriodOptions(), []);
  const currentMonthKey = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const [selectedPeriod, setSelectedPeriod] = useState(currentMonthKey);
  const [activeTab, setActiveTab] = useState<GoalsTab>('MOTORISTAS');

  // Modal state
  const [showModal, setShowModal] = useState(false);
  const [formScope, setFormScope] = useState<GoalScope>('MOTORISTA');
  const [formTargetId, setFormTargetId] = useState('ALL');
  const [formPeriodKey, setFormPeriodKey] = useState(currentMonthKey);
  const [formTrips, setFormTrips] = useState('');
  const [formKm, setFormKm] = useState('');
  const [formTmv, setFormTmv] = useState('');
  const [formTma, setFormTma] = useState('');
  const [formTmc, setFormTmc] = useState('');
  const [formTme, setFormTme] = useState('');
  const [formMaxMeal, setFormMaxMeal] = useState('');
  const [formCompliance, setFormCompliance] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const driverProgress = useMemo(
    () =>
      computeDriverGoalProgressRows(
        drivers,
        trips,
        mileageLogs,
        mealExpenses,
        goals,
        kpiDefinitions,
        selectedPeriod
      ),
    [drivers, trips, mileageLogs, mealExpenses, goals, kpiDefinitions, selectedPeriod]
  );

  const factoryProgress = useMemo(
    () => computeFactoryGoalProgressRows(factories, trips, goals, kpiDefinitions, selectedPeriod),
    [factories, trips, goals, kpiDefinitions, selectedPeriod]
  );

  const evolution = useMemo(
    () =>
      computeGoalMonthlyEvolution(
        drivers,
        trips,
        mileageLogs,
        mealExpenses,
        goals,
        kpiDefinitions,
        6
      ),
    [drivers, trips, mileageLogs, mealExpenses, goals, kpiDefinitions]
  );

  const summaryStats = useMemo(() => {
    const rows = activeTab === 'FABRICAS' ? factoryProgress : driverProgress;
    const withGoal = rows.filter((r) => r.goalConfig !== null);
    const achieved = withGoal.filter((r) => r.overallStatus === 'ATINGIDA').length;
    const pctValues = withGoal
      .map((r) => r.overallAttainmentPct)
      .filter((v): v is number => v !== null);
    const avgPct =
      pctValues.length > 0
        ? Number((pctValues.reduce((a, b) => a + b, 0) / pctValues.length).toFixed(1))
        : null;
    return {
      configuredCount: goals.length,
      entitiesWithGoal: withGoal.length,
      achieved,
      avgPct,
    };
  }, [activeTab, driverProgress, factoryProgress, goals.length]);

  function openNewGoalModal(prefill?: { scope?: GoalScope; entityId?: string; existing?: GoalConfig | null }) {
    setFeedback(null);
    const scope = prefill?.scope ?? 'MOTORISTA';
    setFormScope(scope);
    setFormTargetId(prefill?.entityId ?? 'ALL');
    setFormPeriodKey(prefill?.existing?.periodKey ?? selectedPeriod);
    const ex = prefill?.existing;
    setFormTrips(ex?.targetTrips ? String(ex.targetTrips) : '');
    setFormKm(ex?.targetKm ? String(ex.targetKm) : '');
    setFormTmv(ex?.targetTmvHours ? String(ex.targetTmvHours) : '');
    setFormTma(ex?.targetTmaHours ? String(ex.targetTmaHours) : '');
    setFormTmc(ex?.targetTmcHours ? String(ex.targetTmcHours) : '');
    setFormTme(ex?.targetTmeHours ? String(ex.targetTmeHours) : '');
    setFormMaxMeal(ex?.maxMealExpense ? String(ex.maxMealExpense) : '');
    setFormCompliance(ex?.targetScheduleCompliancePct ? String(ex.targetScheduleCompliancePct) : '');
    setFormNotes(ex?.notes ?? '');
    setShowModal(true);
  }

  async function handleSaveGoal(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const numOrUndef = (raw: string) => {
      if (!raw.trim()) return undefined;
      const n = Number(raw.replace(',', '.'));
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };

    setSaving(true);
    try {
      const saved = await api.saveGoal({
        scope: formScope,
        targetEntityId: formTargetId,
        periodKey: formPeriodKey,
        targetTrips: numOrUndef(formTrips),
        targetKm: numOrUndef(formKm),
        targetTmvHours: numOrUndef(formTmv),
        targetTmaHours: numOrUndef(formTma),
        targetTmcHours: numOrUndef(formTmc),
        targetTmeHours: numOrUndef(formTme),
        maxMealExpense: numOrUndef(formMaxMeal),
        targetScheduleCompliancePct: numOrUndef(formCompliance),
        notes: formNotes.trim() || undefined,
      });
      await mirrorGoalToFirestore(saved);
      await onRefreshData();
      setShowModal(false);
      setFeedback({
        type: 'success',
        text: `Meta salva para ${saved.targetEntityName} (${saved.periodKey === 'DEFAULT' ? 'Padrão' : saved.periodKey}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar configuração de meta.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteGoal(id: string) {
    try {
      await api.deleteGoal(id);
      await onRefreshData();
      setFeedback({ type: 'success', text: 'Meta removida com sucesso.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao excluir meta.' });
    }
  }

  function handleExport(kind: 'xlsx' | 'csv') {
    const rows = activeTab === 'FABRICAS' ? factoryProgress : driverProgress;
    const columns = [
      { header: 'Escopo', accessor: (r: (typeof rows)[number]) => r.scope },
      { header: 'Código', accessor: (r: (typeof rows)[number]) => r.entityCode },
      { header: 'Nome', accessor: (r: (typeof rows)[number]) => r.entityName },
      { header: 'Competência', accessor: (r: (typeof rows)[number]) => r.periodKey },
      { header: 'Viagens Realizadas', accessor: (r: (typeof rows)[number]) => r.tripsCount },
      { header: 'Meta Viagens', accessor: (r: (typeof rows)[number]) => r.goalConfig?.targetTrips ?? '—' },
      { header: 'KM Realizado', accessor: (r: (typeof rows)[number]) => r.kmTotal },
      { header: 'Meta KM', accessor: (r: (typeof rows)[number]) => r.goalConfig?.targetKm ?? '—' },
      { header: 'Atingimento (%)', accessor: (r: (typeof rows)[number]) => (r.overallAttainmentPct !== null ? `${r.overallAttainmentPct}%` : '—') },
      { header: 'Status', accessor: (r: (typeof rows)[number]) => STATUS_BADGE[r.overallStatus].label },
    ];
    if (kind === 'xlsx') {
      exportToExcel(`metas_${activeTab.toLowerCase()}_${selectedPeriod}`, 'Metas', columns, rows);
    } else {
      exportToCsv(`metas_${activeTab.toLowerCase()}_${selectedPeriod}`, columns, rows);
    }
  }

  const displayedRows = activeTab === 'FABRICAS' ? factoryProgress : driverProgress;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <Target className="h-6 w-6 text-cyan-400" />
            Metas Operacionais (Meta × Realizado)
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Defina metas por competência mensal para motoristas e fábricas com acompanhamento automático de atingimento.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
          >
            <Download className="h-4 w-4 text-cyan-400" />
            CSV
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() =>
                openNewGoalModal({
                  scope: activeTab === 'FABRICAS' ? 'FABRICA' : 'MOTORISTA',
                  entityId: 'ALL',
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] text-xs font-bold text-white shadow-lg shadow-blue-600/25 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Configurar Meta
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium border flex items-center justify-between ${
            feedback.type === 'error'
              ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
              : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="p-1 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="surface-card rounded-2xl p-4 border border-cyan-500/25">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Atingimento Médio
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-white">
            {summaryStats.avgPct !== null ? `${summaryStats.avgPct}%` : '—'}
          </p>
          <span className="text-[11px] text-slate-400">
            Competência: {selectedPeriod === 'DEFAULT' ? 'Padrão' : formatMonthLabel(selectedPeriod)}
          </span>
        </div>

        <div className="surface-card rounded-2xl p-4 border border-emerald-500/25">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Metas Atingidas
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-emerald-300">
            {summaryStats.achieved}{' '}
            <span className="text-xs text-slate-400 font-normal">
              / {summaryStats.entitiesWithGoal}
            </span>
          </p>
          <span className="text-[11px] text-slate-400">≥ 95% de cumprimento global</span>
        </div>

        <div className="surface-card rounded-2xl p-4 border border-blue-500/20">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Regras Cadastradas
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-cyan-300">
            {summaryStats.configuredCount}
          </p>
          <span className="text-[11px] text-slate-400">Individuais ou globais por competência</span>
        </div>

        <div className="surface-card rounded-2xl p-4 border border-blue-500/20">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Visão Ativa
          </span>
          <p className="mt-1.5 text-lg font-extrabold text-white">
            {activeTab === 'MOTORISTAS'
              ? 'Motoristas'
              : activeTab === 'FABRICAS'
              ? 'Fábricas'
              : 'Evolução Mensal'}
          </p>
          <span className="text-[11px] text-slate-400">Atualizado em tempo real com viagens concluídas</span>
        </div>
      </div>

      {/* Period selector & Tabs */}
      <div className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('MOTORISTAS')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'MOTORISTAS'
                ? 'bg-gradient-to-r from-[#1D4ED8] to-[#0EA5E9] text-white'
                : 'bg-[#060E23] text-slate-300 hover:bg-white/[0.06]'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Metas por Motorista
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('FABRICAS')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'FABRICAS'
                ? 'bg-gradient-to-r from-[#1D4ED8] to-[#0EA5E9] text-white'
                : 'bg-[#060E23] text-slate-300 hover:bg-white/[0.06]'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Metas por Fábrica
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('EVOLUCAO')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'EVOLUCAO'
                ? 'bg-gradient-to-r from-[#1D4ED8] to-[#0EA5E9] text-white'
                : 'bg-[#060E23] text-slate-300 hover:bg-white/[0.06]'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            Evolução Mensal (6 meses)
          </button>
        </div>

        <div className="flex items-center gap-2">
          <CalendarRange className="h-4 w-4 text-cyan-400 shrink-0" />
          <select
            aria-label="Selecionar competência"
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100"
          >
            {periodOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Content */}
      {activeTab === 'EVOLUCAO' ? (
        <div className="surface-card rounded-2xl overflow-hidden border border-blue-500/20">
          <div className="px-5 py-4 border-b border-blue-500/15 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-white">Evolução Mensal Consolidada — Metas × Realizado</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Comparação dos últimos 6 meses de operação dos motoristas
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-blue-500/20 bg-[#07112B] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3">Competência</th>
                  <th className="px-4 py-3 text-right">Viagens Realizadas</th>
                  <th className="px-4 py-3 text-right">Meta Viagens</th>
                  <th className="px-4 py-3 text-right">KM Realizado</th>
                  <th className="px-4 py-3 text-right">Meta KM</th>
                  <th className="px-4 py-3 text-right">Atingimento Médio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-500/10">
                {evolution.map((pt) => (
                  <tr key={pt.monthKey} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-semibold text-white">{pt.label}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-cyan-300">
                      {pt.tripsActual}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">
                      {pt.tripsTarget ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-white">
                      {pt.kmActual.toLocaleString('pt-BR')} km
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">
                      {pt.kmTarget !== null ? `${pt.kmTarget.toLocaleString('pt-BR')} km` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {pt.avgAttainmentPct !== null ? (
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md font-mono font-bold text-[11px] ${
                            pt.avgAttainmentPct >= 95
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : pt.avgAttainmentPct >= 70
                              ? 'bg-cyan-500/15 text-cyan-200'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {pt.avgAttainmentPct}%
                        </span>
                      ) : (
                        <span className="text-slate-500">Sem meta</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {displayedRows.map((row) => {
            const badge = STATUS_BADGE[row.overallStatus];
            const configuredMetrics = row.metrics.filter((m) => m.target !== null);
            const pct = row.overallAttainmentPct ?? 0;
            return (
              <div
                key={row.entityId}
                className="surface-card rounded-2xl p-5 border border-blue-500/20 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-400/25 font-mono text-[11px] font-bold text-cyan-300">
                        {row.entityCode}
                      </span>
                      <h3 className="text-sm font-bold text-white truncate">{row.entityName}</h3>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      {row.tripsCount} {row.tripsCount === 1 ? 'viagem' : 'viagens'} · {row.kmTotal.toLocaleString('pt-BR')} km
                      {row.scope === 'MOTORISTA'
                        ? ` · Refeições: R$ ${row.mealExpenseTotal.toFixed(2)}`
                        : row.scheduleCompliancePct !== null
                        ? ` · Cumprimento Agend.: ${row.scheduleCompliancePct}%`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${badge.cls}`}
                    >
                      {row.overallAttainmentPct !== null
                        ? `${row.overallAttainmentPct}% · ${badge.label}`
                        : badge.label}
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() =>
                          openNewGoalModal({
                            scope: row.scope,
                            entityId: row.entityId,
                            existing: row.goalConfig,
                          })
                        }
                        title="Configurar / Editar meta individual"
                        className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-blue-500/20 text-cyan-300 cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress bar */}
                {row.overallAttainmentPct !== null && (
                  <div className="h-2 w-full rounded-full bg-[#060E23] overflow-hidden border border-blue-500/15">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        pct >= 95
                          ? 'bg-gradient-to-r from-emerald-500 to-cyan-400'
                          : pct >= 70
                          ? 'bg-gradient-to-r from-blue-500 to-cyan-400'
                          : 'bg-gradient-to-r from-rose-500 to-amber-400'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
                    />
                  </div>
                )}

                {configuredMetrics.length === 0 ? (
                  <div className="rounded-xl bg-[#060E23]/75 border border-blue-500/15 px-3.5 py-3 text-xs text-slate-400 flex items-center justify-between gap-2">
                    <span>Nenhuma meta específica ou padrão cadastrada para esta competência.</span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() =>
                          openNewGoalModal({
                            scope: row.scope,
                            entityId: row.entityId,
                          })
                        }
                        className="text-cyan-300 hover:underline font-semibold shrink-0 cursor-pointer"
                      >
                        + Definir
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {configuredMetrics.map((m) => {
                      const mBadge = STATUS_BADGE[m.status];
                      return (
                        <div
                          key={m.key}
                          className="rounded-xl bg-[#060E23]/90 border border-blue-500/20 px-3 py-2.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-300 font-medium truncate">{m.label}</span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${mBadge.cls}`}>
                              {m.attainmentPct !== null ? `${m.attainmentPct}%` : '—'}
                            </span>
                          </div>
                          <div className="flex items-baseline justify-between font-mono">
                            <span className="text-white font-bold">{formatMetricVal(m, m.actual)}</span>
                            <span className="text-[11px] text-slate-400">
                              Meta: {formatMetricVal(m, m.target)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Existing Configured Goals Rules List */}
      {goals.length > 0 && (
        <div className="surface-card rounded-2xl overflow-hidden border border-blue-500/20">
          <div className="px-5 py-4 border-b border-blue-500/15 flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Award className="h-4 w-4 text-cyan-400" />
              Regras de Metas Cadastradas ({goals.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-blue-500/20 bg-[#07112B] text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3">Escopo</th>
                  <th className="px-4 py-3">Alvo</th>
                  <th className="px-4 py-3">Competência</th>
                  <th className="px-4 py-3">Viagens / KM</th>
                  <th className="px-4 py-3">Limites KPI / Refeição</th>
                  {canManage && <th className="px-4 py-3 text-right">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-500/10">
                {goals.map((g) => (
                  <tr key={g.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-semibold text-cyan-300">
                      {g.scope === 'MOTORISTA' ? 'Motorista' : 'Fábrica'}
                    </td>
                    <td className="px-4 py-3 font-semibold text-white">
                      {g.targetEntityCode !== 'ALL' ? `${g.targetEntityCode} — ` : ''}
                      {g.targetEntityName}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-200">
                      {g.periodKey === 'DEFAULT' ? 'Padrão Global' : g.periodKey}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-200">
                      {g.targetTrips ? `${g.targetTrips} viag.` : '—'} ·{' '}
                      {g.targetKm ? `${g.targetKm.toLocaleString('pt-BR')} km` : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-300 text-[11px]">
                      {[
                        g.targetTmvHours ? `TMV≤${g.targetTmvHours}h` : null,
                        g.targetTmaHours ? `TMA≤${g.targetTmaHours}h` : null,
                        g.targetTmcHours ? `TMC≤${g.targetTmcHours}h` : null,
                        g.targetTmeHours ? `TME≤${g.targetTmeHours}h` : null,
                        g.maxMealExpense ? `Ref≤R$${g.maxMealExpense}` : null,
                        g.targetScheduleCompliancePct ? `Agend≥${g.targetScheduleCompliancePct}%` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                    {canManage && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              openNewGoalModal({
                                scope: g.scope,
                                entityId: g.targetEntityId,
                                existing: g,
                              })
                            }
                            aria-label={`Editar meta de ${g.targetEntityName}`}
                            className="p-1.5 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 text-cyan-300 cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGoal(g.id)}
                            aria-label={`Excluir meta de ${g.targetEntityName}`}
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Create / Edit Goal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#020612]/85 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="goal-modal-title"
        >
          <div className="w-full max-w-xl rounded-2xl surface-card border border-blue-500/30 p-5 sm:p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h2 id="goal-modal-title" className="text-base font-bold text-white flex items-center gap-2">
                <Target className="h-5 w-5 text-cyan-400" />
                Configurar Meta Operacional
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Fechar modal de meta"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGoal} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="goal-scope" className="block text-slate-300 mb-1">
                    Escopo *
                  </label>
                  <select
                    id="goal-scope"
                    value={formScope}
                    onChange={(e) => {
                      setFormScope(e.target.value as GoalScope);
                      setFormTargetId('ALL');
                    }}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                  >
                    <option value="MOTORISTA">Motorista</option>
                    <option value="FABRICA">Fábrica</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="goal-entity" className="block text-slate-300 mb-1">
                    {formScope === 'MOTORISTA' ? 'Motorista Alvo *' : 'Fábrica Alvo *'}
                  </label>
                  <select
                    id="goal-entity"
                    value={formTargetId}
                    onChange={(e) => setFormTargetId(e.target.value)}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                  >
                    <option value="ALL">
                      {formScope === 'MOTORISTA' ? 'Todos os Motoristas (Padrão)' : 'Todas as Fábricas (Padrão)'}
                    </option>
                    {formScope === 'MOTORISTA'
                      ? drivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.name}
                          </option>
                        ))
                      : factories.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.code} — {f.name}
                          </option>
                        ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="goal-period" className="block text-slate-300 mb-1">
                    Competência *
                  </label>
                  <select
                    id="goal-period"
                    value={formPeriodKey}
                    onChange={(e) => setFormPeriodKey(e.target.value)}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                  >
                    {periodOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div>
                  <label htmlFor="goal-trips" className="block text-slate-300 mb-1">
                    Meta Viagens
                  </label>
                  <input
                    id="goal-trips"
                    type="number"
                    min={0}
                    value={formTrips}
                    onChange={(e) => setFormTrips(e.target.value)}
                    placeholder="Ex: 18"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>
                {formScope === 'MOTORISTA' && (
                  <div>
                    <label htmlFor="goal-km" className="block text-slate-300 mb-1">
                      Meta KM
                    </label>
                    <input
                      id="goal-km"
                      type="number"
                      min={0}
                      value={formKm}
                      onChange={(e) => setFormKm(e.target.value)}
                      placeholder="Ex: 6500"
                      className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                    />
                  </div>
                )}
                <div>
                  <label htmlFor="goal-tma" className="block text-slate-300 mb-1">
                    TMA Máx (h)
                  </label>
                  <input
                    id="goal-tma"
                    type="number"
                    step="0.1"
                    min={0}
                    value={formTma}
                    onChange={(e) => setFormTma(e.target.value)}
                    placeholder="Ex: 2.5"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="goal-tme" className="block text-slate-300 mb-1">
                    TME Máx (h)
                  </label>
                  <input
                    id="goal-tme"
                    type="number"
                    step="0.1"
                    min={0}
                    value={formTme}
                    onChange={(e) => setFormTme(e.target.value)}
                    placeholder="Ex: 1.5"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>
                {formScope === 'MOTORISTA' && (
                  <>
                    <div>
                      <label htmlFor="goal-tmv" className="block text-slate-300 mb-1">
                        TMV Máx (h)
                      </label>
                      <input
                        id="goal-tmv"
                        type="number"
                        step="0.1"
                        min={0}
                        value={formTmv}
                        onChange={(e) => setFormTmv(e.target.value)}
                        placeholder="Ex: 4.0"
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="goal-meal" className="block text-slate-300 mb-1">
                        Limite Refeição (R$)
                      </label>
                      <input
                        id="goal-meal"
                        type="number"
                        step="1"
                        min={0}
                        value={formMaxMeal}
                        onChange={(e) => setFormMaxMeal(e.target.value)}
                        placeholder="Ex: 850"
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label htmlFor="goal-tmc" className="block text-slate-300 mb-1">
                    TMC Máx (h)
                  </label>
                  <input
                    id="goal-tmc"
                    type="number"
                    step="0.1"
                    min={0}
                    value={formTmc}
                    onChange={(e) => setFormTmc(e.target.value)}
                    placeholder="Ex: 10"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>
                {formScope === 'FABRICA' && (
                  <div>
                    <label htmlFor="goal-compliance" className="block text-slate-300 mb-1">
                      Agendamento (%)
                    </label>
                    <input
                      id="goal-compliance"
                      type="number"
                      step="1"
                      min={0}
                      max={100}
                      value={formCompliance}
                      onChange={(e) => setFormCompliance(e.target.value)}
                      placeholder="Ex: 90"
                      className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                    />
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="goal-notes" className="block text-slate-300 mb-1">
                  Observações da Competência
                </label>
                <input
                  id="goal-notes"
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Ex: Safra alta, meta ajustada para equipe"
                  className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] font-bold text-white cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saving ? 'Salvando...' : 'Salvar Meta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
