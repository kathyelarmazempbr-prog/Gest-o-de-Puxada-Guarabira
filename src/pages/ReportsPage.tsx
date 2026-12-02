import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import type {
  Driver,
  Factory,
  MealRecord,
  MileageRecord,
  Occurrence,
  PeriodFilter,
  Trip,
  Vehicle,
} from '../types.ts';
import {
  computeDriverPerformance,
  computeFactoryAnalysis,
  computeMonthlyEvolution,
  computeTripMetrics,
  computeVehicleAnalysis,
  filterTripsByPeriod,
  formatDurationHours,
  isTripInProgressStatus,
  isTripRealized,
  NOT_INFORMED_LABEL,
  OCCURRENCE_TYPE_LABELS,
  PERIOD_PRESET_LABELS,
  TRIP_STATUS_META,
} from '../utils/analytics.ts';
import { exportToCsv, exportToExcel, exportToPdf } from '../utils/export.ts';
import {
  computeMealAnalytics,
  DATA_ORIGIN_META,
  MEAL_TYPE_LABELS,
  summarizeMileage,
} from '../utils/logisticsModules.ts';
import { formatTripScheduleDisplay } from '../utils/scheduling.ts';
import { formatDateTime } from './TripsHistoryPage.tsx';

type ReportTypeId =
  | 'by_driver'
  | 'by_factory'
  | 'by_vehicle'
  | 'monthly'
  | 'annual'
  | 'driver_history'
  | 'comparison'
  | 'monthly_evolution'
  | 'occurrences'
  | 'mileage_consolidated'
  | 'meals_by_driver'
  | 'meals_detailed';

const REPORT_TYPES: Array<{ id: ReportTypeId; label: string; description: string }> = [
  { id: 'by_driver', label: 'Viagens por Motorista', description: 'Produtividade (concluídas), participação % e tempo médio' },
  { id: 'by_factory', label: 'Viagens por Fábrica', description: 'Volume concluído por unidade e participação %' },
  { id: 'by_vehicle', label: 'Viagens por Veículo', description: 'Utilização da frota (concluídas) e quilometragem' },
  { id: 'monthly', label: 'Viagens Mensais', description: 'Detalhamento mensal separando programadas, em rota e concluídas' },
  { id: 'annual', label: 'Viagens Anuais', description: 'Consolidado anual separando programadas, em rota e concluídas' },
  { id: 'driver_history', label: 'Histórico Individual do Motorista', description: 'Todas as viagens do motorista selecionado' },
  { id: 'comparison', label: 'Comparativo de Desempenho', description: 'Comparação de viagens concluídas entre motoristas' },
  { id: 'monthly_evolution', label: 'Evolução Mensal', description: 'Série histórica mês a mês (viagens concluídas)' },
  { id: 'occurrences', label: 'Relatório de Ocorrências', description: 'Ocorrências registradas no período' },
  { id: 'mileage_consolidated', label: 'Quilometragem Consolidada', description: 'KM por veículo sem duplicidades ignoradas' },
  { id: 'meals_by_driver', label: 'Refeições por Motorista', description: 'Consolidado de custos de alimentação por condutor' },
  { id: 'meals_detailed', label: 'Lançamentos de Refeições', description: 'Extrato detalhado de despesas com refeições' },
];

export function ReportsPage({
  trips,
  drivers,
  factories,
  vehicles,
  occurrences,
  mileageLogs = [],
  mealExpenses = [],
  periodFilter,
}: {
  trips: Trip[];
  drivers: Driver[];
  factories: Factory[];
  vehicles: Vehicle[];
  occurrences: Occurrence[];
  mileageLogs?: MileageRecord[];
  mealExpenses?: MealRecord[];
  periodFilter: PeriodFilter;
}) {
  const [reportType, setReportType] = useState<ReportTypeId>('by_driver');
  const [selectedDriverId, setSelectedDriverId] = useState<string>(drivers[0]?.id ?? '');

  const effectivePeriod: PeriodFilter =
    reportType === 'annual' ? { preset: 'thisYear' } : reportType === 'monthly' ? { preset: 'thisMonth' } : periodFilter;

  const driverStats = useMemo(
    () => computeDriverPerformance(drivers, trips, factories, vehicles, effectivePeriod),
    [drivers, trips, factories, vehicles, effectivePeriod]
  );

  const factoryStats = useMemo(
    () => computeFactoryAnalysis(factories, trips, effectivePeriod),
    [factories, trips, effectivePeriod]
  );

  const vehicleStats = useMemo(
    () => computeVehicleAnalysis(vehicles, trips, effectivePeriod),
    [vehicles, trips, effectivePeriod]
  );

  const monthlySeries = useMemo(() => computeMonthlyEvolution(trips, factories, 12), [trips, factories]);
  const periodTrips = useMemo(() => filterTripsByPeriod(trips, effectivePeriod, new Date(), true), [trips, effectivePeriod]);
  const mileageSummary = useMemo(() => summarizeMileage(mileageLogs), [mileageLogs]);
  const mealAnalytics = useMemo(() => computeMealAnalytics(mealExpenses, trips), [mealExpenses, trips]);

  const activeReportMeta = REPORT_TYPES.find((r) => r.id === reportType)!;
  const periodLabel = PERIOD_PRESET_LABELS[effectivePeriod.preset];

  const { headers, rows } = useMemo(() => {
    switch (reportType) {
      case 'by_driver':
      case 'comparison':
        return {
          headers: ['Pos.', 'Código', 'Motorista', 'Viagens Período', 'Mês', 'Ano', 'Part. %', 'Duração Média', 'KM'],
          rows: driverStats.map((d) => [
            `#${d.rank}`,
            d.driver.code,
            d.driver.name,
            d.tripsInPeriod,
            d.tripsThisMonth,
            d.tripsThisYear,
            `${d.participationPct.toFixed(1)}%`,
            formatDurationHours(d.avgDurationHours),
            d.totalKmDriven !== null ? d.totalKmDriven : NOT_INFORMED_LABEL,
          ]),
        };
      case 'by_factory':
        return {
          headers: ['Código', 'Fábrica', 'UF', 'Viagens Período', 'Mês', 'Ano', 'Total', 'Part. %'],
          rows: factoryStats.map((f) => [
            f.factory.code,
            f.factory.name,
            f.factory.uf,
            f.tripsInPeriod,
            f.tripsThisMonth,
            f.tripsThisYear,
            f.totalTripsAllTime,
            `${f.participationPct.toFixed(1)}%`,
          ]),
        };
      case 'by_vehicle':
        return {
          headers: ['Placa', 'Modelo', 'Viagens Período', 'Mês', 'Ano', 'Total', 'KM', 'Duração Média'],
          rows: vehicleStats.map((v) => [
            v.vehicle.plate,
            v.vehicle.model || 'Carreta',
            v.tripsInPeriod,
            v.tripsThisMonth,
            v.tripsThisYear,
            v.totalTripsAllTime,
            v.totalKmDriven !== null ? v.totalKmDriven : NOT_INFORMED_LABEL,
            formatDurationHours(v.avgDurationHours),
          ]),
        };
      case 'monthly':
      case 'annual':
        return {
          headers: ['Pedido(s)', 'Agendamento', 'Saída', 'Motorista', 'Fábrica', 'Veículo', 'KM Inicial', 'KM Final', 'KM Rodados', 'Duração', 'Status'],
          rows: periodTrips.map((t) => [
            t.orderNumbers && t.orderNumbers.length > 0 ? t.orderNumbers.join(', ') : t.tripNumber,
            formatTripScheduleDisplay(t, NOT_INFORMED_LABEL),
            formatDateTime(t.departureDate),
            `${t.driverCode} - ${t.driverName}`,
            `${t.factoryCode} - ${t.factoryName}`,
            t.vehiclePlate,
            t.startKm !== undefined ? t.startKm : NOT_INFORMED_LABEL,
            t.endKm !== undefined ? t.endKm : NOT_INFORMED_LABEL,
            computeTripMetrics(t).kmDriven ?? NOT_INFORMED_LABEL,
            formatDurationHours(computeTripMetrics(t).totalCycleHours),
            TRIP_STATUS_META[t.status].label,
          ]),
        };
      case 'driver_history': {
        const list = periodTrips.filter((t) => t.driverId === selectedDriverId);
        return {
          headers: ['Pedido(s)', 'Agendamento', 'Saída', 'Chegada', 'Fábrica', 'Veículo', 'KM Inicial', 'KM Final', 'KM Rodados', 'Status'],
          rows: list.map((t) => [
            t.orderNumbers && t.orderNumbers.length > 0 ? t.orderNumbers.join(', ') : t.tripNumber,
            formatTripScheduleDisplay(t, NOT_INFORMED_LABEL),
            formatDateTime(t.departureDate),
            formatDateTime(t.arrivalDate),
            `${t.factoryCode} - ${t.factoryName}`,
            t.vehiclePlate,
            t.startKm !== undefined ? t.startKm : NOT_INFORMED_LABEL,
            t.endKm !== undefined ? t.endKm : NOT_INFORMED_LABEL,
            computeTripMetrics(t).kmDriven ?? NOT_INFORMED_LABEL,
            TRIP_STATUS_META[t.status].label,
          ]),
        };
      }
      case 'monthly_evolution':
        return {
          headers: ['Mês', 'Total Viagens', ...factories.map((f) => `${f.code} ${f.name}`)],
          rows: monthlySeries.map((m) => [
            m.label,
            m.total,
            ...factories.map((f) => m.byFactory[f.id] ?? 0),
          ]),
        };
      case 'occurrences':
        return {
          headers: ['Data', 'Viagem', 'Tipo', 'Motorista', 'Fábrica', 'Veículo', 'Descrição'],
          rows: occurrences.map((o) => [
            formatDateTime(o.date),
            o.tripNumber,
            OCCURRENCE_TYPE_LABELS[o.type],
            o.driverName,
            o.factoryName,
            o.vehiclePlate,
            o.description,
          ]),
        };
      case 'mileage_consolidated':
        return {
          headers: ['Placa', 'Registros Ativos', 'KM Total Validado/Ativo', 'Divergências'],
          rows: mileageSummary.byVehicle.map((v) => [
            v.vehiclePlate,
            v.count,
            v.km,
            v.divergentCount,
          ]),
        };
      case 'meals_by_driver':
        return {
          headers: ['Código', 'Motorista', 'Qtd. Refeições', 'Viagens Vinculadas', 'Média / Refeição', 'Total Gasto (R$)'],
          rows: mealAnalytics.byDriver.map((d) => [
            d.driverCode,
            d.driverName,
            d.mealCount,
            d.linkedTripsCount,
            d.avgPerMeal.toFixed(2),
            d.totalSpent.toFixed(2),
          ]),
        };
      case 'meals_detailed':
        return {
          headers: ['Data', 'Motorista', 'Tipo', 'Viagem/Pedido', 'Local', 'Valor (R$)', 'Origem'],
          rows: mealExpenses.map((m) => [
            m.date,
            m.driverName,
            MEAL_TYPE_LABELS[m.mealType],
            m.tripNumber || '—',
            m.location || '—',
            m.amount.toFixed(2),
            DATA_ORIGIN_META[m.originSource].shortLabel,
          ]),
        };
    }
  }, [
    reportType,
    driverStats,
    factoryStats,
    vehicleStats,
    periodTrips,
    selectedDriverId,
    monthlySeries,
    factories,
    occurrences,
    mileageSummary,
    mealAnalytics,
    mealExpenses,
  ]);

  function buildExportColumns() {
    return headers.map((header, idx) => ({
      header,
      accessor: (row: Array<string | number>) => row[idx] ?? '',
    }));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">Central de Relatórios</h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Extração operacional respeitando os filtros ativos · Período: {periodLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() =>
              exportToExcel(`relatorio-${reportType}`, activeReportMeta.label, buildExportColumns(), rows)
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1736] hover:bg-blue-500/15 border border-blue-500/25 rounded-xl cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-cyan-400" />
            Exportar Excel
          </button>
          <button
            type="button"
            onClick={() => exportToCsv(`relatorio-${reportType}`, buildExportColumns(), rows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1736] hover:bg-blue-500/15 border border-blue-500/25 rounded-xl cursor-pointer"
          >
            <Download className="h-4 w-4 text-blue-400" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() =>
              exportToPdf(
                `relatorio-${reportType}`,
                activeReportMeta.label,
                `Período: ${periodLabel}`,
                buildExportColumns(),
                rows
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1736] hover:bg-blue-500/15 border border-blue-500/25 rounded-xl cursor-pointer"
          >
            <FileText className="h-4 w-4 text-amber-300" />
            Exportar PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B1736] hover:bg-blue-500/15 border border-blue-500/25 rounded-xl cursor-pointer"
          >
            <Printer className="h-4 w-4 text-slate-400" />
            Imprimir
          </button>
        </div>
      </div>

      {/* Report Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 no-print">
        {REPORT_TYPES.map((rt) => {
          const active = rt.id === reportType;
          return (
            <button
              key={rt.id}
              type="button"
              onClick={() => setReportType(rt.id)}
              className={`text-left rounded-2xl p-4 transition-all cursor-pointer ${
                active
                  ? 'surface-card-royal text-white'
                  : 'surface-card-interactive text-slate-200'
              }`}
            >
              <p className="text-sm font-semibold text-white">{rt.label}</p>
              <p className={`text-xs mt-1 ${active ? 'text-blue-100' : 'text-slate-400'}`}>
                {rt.description}
              </p>
            </button>
          );
        })}
      </div>

      {reportType === 'driver_history' && (
        <div className="flex items-center gap-3 no-print">
          <label htmlFor="report-driver-select" className="text-xs font-semibold text-slate-200">
            Motorista selecionado:
          </label>
          <select
            id="report-driver-select"
            value={selectedDriverId}
            onChange={(e) => setSelectedDriverId(e.target.value)}
            className="rounded-xl bg-[#0B1736] border border-blue-500/25 px-3.5 py-2 text-xs text-slate-100 focus:border-cyan-400 focus:outline-none"
          >
            {drivers.map((d) => (
              <option key={d.id} value={d.id} className="bg-[#08132B]">
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Preview Table */}
      <div className="surface-card rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-blue-500/15 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-white">{activeReportMeta.label}</h3>
            <p className="text-xs text-slate-400">
              {rows.length} linha(s) · Período: {periodLabel} · Realizadas (Concluídas):{' '}
              {periodTrips.filter(isTripRealized).length} · Em andamento:{' '}
              {periodTrips.filter(isTripInProgressStatus).length} · Programadas:{' '}
              {periodTrips.filter((t) => t.status === 'PROGRAMADA' || t.status === 'AGUARDANDO_INICIO').length}
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-blue-500/15 bg-[#060E23]/90 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {headers.map((h) => (
                  <th key={h} className="py-3.5 px-4 whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-500/10">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={headers.length} className="py-12 text-center text-slate-400">
                    Nenhum registro disponível para este relatório no período selecionado.
                  </td>
                </tr>
              ) : (
                rows.map((r, rIdx) => (
                  <tr key={rIdx} className="hover:bg-blue-500/10">
                    {r.map((cell, cIdx) => (
                      <td key={cIdx} className="py-3.5 px-4 font-mono text-slate-200 whitespace-nowrap">
                        {cell}
                      </td>
                    ))}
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
