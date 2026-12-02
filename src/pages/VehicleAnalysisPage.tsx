import { useMemo, useState } from 'react';
import { Truck } from 'lucide-react';
import { HorizontalBarChart } from '../components/Charts.tsx';
import { EntityStatusBadge, TripStatusBadge } from '../components/StatusBadge.tsx';
import type { PeriodFilter, Trip, Vehicle } from '../types.ts';
import {
  computeTripMetrics,
  computeVehicleAnalysis,
  formatDurationHours,
  NOT_INFORMED_LABEL,
  PERIOD_PRESET_LABELS,
} from '../utils/analytics.ts';
import { formatTripScheduleDisplay } from '../utils/scheduling.ts';
import { formatDateTime } from './TripsHistoryPage.tsx';

interface VehicleAnalysisPageProps {
  vehicles: Vehicle[];
  trips: Trip[];
  periodFilter: PeriodFilter;
}

export function VehicleAnalysisPage({ vehicles, trips, periodFilter }: VehicleAnalysisPageProps) {
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);

  const analyses = useMemo(
    () => computeVehicleAnalysis(vehicles, trips, periodFilter),
    [vehicles, trips, periodFilter]
  );

  const selected = analyses.find((a) => a.vehicle.id === selectedVehicleId) ?? analyses[0] ?? null;
  const selectedTrips = selected
    ? trips
        .filter((t) => t.vehicleId === selected.vehicle.id)
        .sort((a, b) => b.departureDate.localeCompare(a.departureDate))
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-white tracking-tight">Desempenho da Frota</h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Utilização de carretas, fábricas atendidas e motoristas por veículo ({PERIOD_PRESET_LABELS[periodFilter.preset]})
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="surface-card rounded-2xl p-6">
          <h3 className="text-base font-bold text-white mb-1">Comparativo Entre Veículos</h3>
          <p className="text-xs text-slate-400 mb-4">Viagens concluídas no período por placa</p>
          <HorizontalBarChart
            data={analyses.map((a) => ({
              id: a.vehicle.id,
              label: a.vehicle.plate,
              sublabel: a.vehicle.model,
              value: a.tripsInPeriod,
            }))}
            onBarClick={(id) => setSelectedVehicleId(id)}
          />
        </section>

        <section className="surface-card rounded-2xl overflow-hidden lg:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-blue-500/15 bg-[#060E23]/90 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <th className="py-3.5 px-5">Placa</th>
                  <th className="py-3.5 px-3">Status</th>
                  <th className="py-3.5 px-3 text-right">Período</th>
                  <th className="py-3.5 px-3 text-right">Mês</th>
                  <th className="py-3.5 px-3 text-right">Ano</th>
                  <th className="py-3.5 px-3 text-right">Total</th>
                  <th className="py-3.5 px-3 text-right">KM</th>
                  <th className="py-3.5 px-5">Última Viagem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-500/10 text-xs">
                {analyses.map((a) => {
                  const isSel = selected?.vehicle.id === a.vehicle.id;
                  return (
                    <tr
                      key={a.vehicle.id}
                      onClick={() => setSelectedVehicleId(a.vehicle.id)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-blue-600/20' : 'hover:bg-blue-500/10'
                      }`}
                    >
                      <td className="py-3.5 px-5 font-mono font-bold text-white">{a.vehicle.plate}</td>
                      <td className="py-3.5 px-3">
                        <EntityStatusBadge status={a.vehicle.status} />
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono font-bold text-cyan-300">
                        {a.tripsInPeriod}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-300">
                        {a.tripsThisMonth}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-300">
                        {a.tripsThisYear}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-300">
                        {a.totalTripsAllTime}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-300">
                        {a.totalKmDriven !== null
                          ? `${a.totalKmDriven.toLocaleString('pt-BR')} km`
                          : NOT_INFORMED_LABEL}
                      </td>
                      <td className="py-3.5 px-5 font-mono text-slate-400">
                        {a.lastTrip ? `#${a.lastTrip.tripNumber}` : NOT_INFORMED_LABEL}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {selected && (
        <div className="space-y-6">
          <div className="surface-card rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-cyan-300">
                  <Truck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold font-mono text-white">{selected.vehicle.plate}</h3>
                  <p className="text-xs text-slate-400">
                    {selected.vehicle.model || 'Carreta'} · Participação no período: {selected.participationPct}% ·
                    Duração média: {formatDurationHours(selected.avgDurationHours)}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h4 className="text-xs font-semibold text-slate-200 mb-3">Fábricas atendidas no período</h4>
                <HorizontalBarChart
                  data={selected.factoriesServed.map((f) => ({
                    id: f.factoryId,
                    label: f.name,
                    sublabel: f.code,
                    value: f.count,
                  }))}
                  emptyText="Nenhuma fábrica atendida no período selecionado."
                />
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-200 mb-3">Motoristas que utilizaram</h4>
                <HorizontalBarChart
                  data={selected.driversUsed.map((d) => ({
                    id: d.driverId,
                    label: d.name,
                    sublabel: d.code,
                    value: d.count,
                  }))}
                  emptyText="Nenhum motorista utilizou este veículo no período."
                />
              </div>
            </div>
          </div>

          <section className="surface-card rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-blue-500/15">
              <h3 className="text-base font-bold text-white">
                Histórico de Viagens — {selected.vehicle.plate} ({selectedTrips.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-blue-500/15 bg-[#060E23]/90 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <th className="py-3.5 px-5">Pedido / Viagem</th>
                    <th className="py-3.5 px-3">Agendamento / Saída</th>
                    <th className="py-3.5 px-3">Motorista</th>
                    <th className="py-3.5 px-3">Fábrica</th>
                    <th className="py-3.5 px-3">Duração</th>
                    <th className="py-3.5 px-3">KM</th>
                    <th className="py-3.5 px-5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-500/10">
                  {selectedTrips.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Nenhuma viagem registrada para este veículo.
                      </td>
                    </tr>
                  ) : (
                    selectedTrips.map((t) => {
                      const m = computeTripMetrics(t);
                      const schedDisplay = formatTripScheduleDisplay(t, '');
                      return (
                        <tr key={t.id} className="hover:bg-blue-500/10">
                          <td className="py-3.5 px-5 font-mono font-semibold text-white">
                            {t.orderNumbers && t.orderNumbers.length > 0 ? t.orderNumbers.join(', ') : t.tripNumber}
                          </td>
                          <td className="py-3.5 px-3 font-mono text-slate-300">
                            {schedDisplay ? (
                              <div>
                                <span className="text-cyan-200 block">{schedDisplay}</span>
                                <span className="text-[10px] text-slate-400">Saída: {formatDateTime(t.departureDate)}</span>
                              </div>
                            ) : (
                              formatDateTime(t.departureDate)
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-slate-200">
                            {t.driverCode} — {t.driverName}
                          </td>
                          <td className="py-3.5 px-3 text-slate-200">
                            {t.factoryCode} — {t.factoryName} ({t.factoryUf})
                          </td>
                          <td className="py-3.5 px-3 font-mono text-slate-200">
                            {formatDurationHours(m.totalCycleHours)}
                          </td>
                          <td className="py-3.5 px-3 font-mono text-slate-300">
                            {m.kmDriven !== null ? `${m.kmDriven.toLocaleString('pt-BR')} km` : NOT_INFORMED_LABEL}
                          </td>
                          <td className="py-3.5 px-5">
                            <TripStatusBadge status={t.status} />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
