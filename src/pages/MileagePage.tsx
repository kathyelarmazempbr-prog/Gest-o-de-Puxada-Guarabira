import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Gauge,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../services/api.ts';
import { mirrorMileageToFirestore } from '../services/firestoreSync.ts';
import type {
  DataOriginSource,
  Driver,
  MileageRecord,
  MileageValidationStatus,
  Trip,
  UserRole,
  Vehicle,
} from '../types.ts';
import { exportToCsv, exportToExcel } from '../utils/export.ts';
import {
  computeKmDriven,
  DATA_ORIGIN_META,
  MILEAGE_STATUS_META,
  summarizeMileage,
} from '../utils/logisticsModules.ts';

interface MileagePageProps {
  mileageLogs: MileageRecord[];
  drivers: Driver[];
  vehicles: Vehicle[];
  trips: Trip[];
  userRole: UserRole;
  onRefreshData: () => Promise<void>;
}

const ORIGIN_BADGE_CLASSES: Record<DataOriginSource, string> = {
  TEMPO_REAL: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  MANUAL: 'bg-blue-500/15 text-blue-300 border-blue-400/35',
  IMPORTACAO: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
};

const STATUS_BADGE_CLASSES: Record<MileageValidationStatus, string> = {
  VALIDADO: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
  PENDENTE_CONFERENCIA: 'bg-amber-500/15 text-amber-300 border-amber-400/35',
  DIVERGENTE: 'bg-rose-500/15 text-rose-300 border-rose-400/35',
  DUPLICADO_IGNORADO: 'bg-slate-700/60 text-slate-300 border-slate-500/40',
};

export function MileagePage({
  mileageLogs,
  drivers,
  vehicles,
  trips,
  userRole,
  onRefreshData,
}: MileagePageProps) {
  const canWrite = userRole === 'ADMINISTRADOR' || userRole === 'SUPERVISOR' || userRole === 'OPERADOR';
  const canDelete = userRole === 'ADMINISTRADOR' || userRole === 'SUPERVISOR';

  const [originFilter, setOriginFilter] = useState<'ALL' | DataOriginSource>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MileageValidationStatus>('ALL');
  const [vehicleFilter, setVehicleFilter] = useState('ALL');
  const [driverFilter, setDriverFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [showModal, setShowModal] = useState(false);
  const [formVehicleId, setFormVehicleId] = useState('');
  const [formDriverId, setFormDriverId] = useState('');
  const [formTripId, setFormTripId] = useState('');
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formStartKm, setFormStartKm] = useState('');
  const [formEndKm, setFormEndKm] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return mileageLogs.filter((log) => {
      if (originFilter !== 'ALL' && log.originSource !== originFilter) return false;
      if (statusFilter !== 'ALL' && log.validationStatus !== statusFilter) return false;
      if (vehicleFilter !== 'ALL' && log.vehicleId !== vehicleFilter) return false;
      if (driverFilter !== 'ALL' && log.driverId !== driverFilter) return false;
      if (q) {
        const hay = `${log.vehiclePlate} ${log.driverName || ''} ${log.tripNumber || ''} ${log.divergenceReason || ''} ${log.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mileageLogs, originFilter, statusFilter, vehicleFilter, driverFilter, searchTerm]);

  const summary = useMemo(() => summarizeMileage(filteredLogs), [filteredLogs]);
  const previewKm = useMemo(() => {
    if (!formStartKm || !formEndKm) return null;
    return computeKmDriven(Number(formStartKm), Number(formEndKm));
  }, [formStartKm, formEndKm]);

  async function handleCreateMileage(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!formVehicleId) {
      setFeedback({ type: 'error', text: 'Selecione o veículo.' });
      return;
    }
    const km = computeKmDriven(Number(formStartKm), Number(formEndKm));
    if (km === null) {
      setFeedback({ type: 'error', text: 'Informe KM inicial e KM final válidos (KM final ≥ KM inicial).' });
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createMileage({
        vehicleId: formVehicleId,
        driverId: formDriverId || undefined,
        tripId: formTripId || undefined,
        date: formDate,
        startKm: Number(formStartKm),
        endKm: Number(formEndKm),
        originSource: 'MANUAL',
        notes: formNotes.trim() || undefined,
      });
      await mirrorMileageToFirestore(created);
      await onRefreshData();
      setShowModal(false);
      setFormVehicleId('');
      setFormDriverId('');
      setFormTripId('');
      setFormStartKm('');
      setFormEndKm('');
      setFormNotes('');
      setFeedback({
        type: 'success',
        text: `Quilometragem registrada (${created.kmDriven.toLocaleString('pt-BR')} km • ${MILEAGE_STATUS_META[created.validationStatus].label}).`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao salvar quilometragem.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleValidate(log: MileageRecord, nextStatus: MileageValidationStatus) {
    try {
      const updated = await api.validateMileage(log.id, { validationStatus: nextStatus });
      await mirrorMileageToFirestore(updated);
      await onRefreshData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao validar KM.' });
    }
  }

  async function handleDelete(id: string) {
    try {
      await api.deleteMileage(id);
      await onRefreshData();
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao excluir KM.' });
    }
  }

  function handleExport(kind: 'xlsx' | 'csv') {
    const columns = [
      { header: 'Data', accessor: (r: MileageRecord) => r.date },
      { header: 'Placa', accessor: (r: MileageRecord) => r.vehiclePlate },
      { header: 'Motorista', accessor: (r: MileageRecord) => r.driverName || '—' },
      { header: 'Viagem/Pedido', accessor: (r: MileageRecord) => r.tripNumber || '—' },
      { header: 'KM Inicial', accessor: (r: MileageRecord) => r.startKm },
      { header: 'KM Final', accessor: (r: MileageRecord) => r.endKm },
      { header: 'KM Rodado', accessor: (r: MileageRecord) => r.kmDriven },
      { header: 'Origem', accessor: (r: MileageRecord) => DATA_ORIGIN_META[r.originSource].label },
      { header: 'Status Conferência', accessor: (r: MileageRecord) => MILEAGE_STATUS_META[r.validationStatus].label },
      { header: 'Divergência / Motivo', accessor: (r: MileageRecord) => r.divergenceReason || '' },
    ];
    if (kind === 'xlsx') {
      exportToExcel('relatorio_quilometragem', 'Quilometragem', columns, filteredLogs);
    } else {
      exportToCsv('relatorio_quilometragem', columns, filteredLogs);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <Gauge className="h-6 w-6 text-cyan-400" />
            Controle e Conferência de Quilometragem
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Cruzamento automático entre KM registrado em tempo real pelo motorista, lançamentos manuais e relatórios importados da frota.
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
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setShowModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] text-xs font-bold text-white shadow-lg shadow-blue-600/25 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Registrar KM Manual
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
            KM Consolidado (Sem Duplicidade)
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-white">
            {summary.effectiveTotalKm.toLocaleString('pt-BR')} <span className="text-sm text-cyan-300">km</span>
          </p>
          <span className="text-[11px] text-slate-400">{summary.totalActiveCount} registros ativos</span>
        </div>

        <div className="surface-card rounded-2xl p-4 border border-emerald-500/25">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            KM Validado
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-emerald-300">
            {summary.validatedKm.toLocaleString('pt-BR')} <span className="text-sm">km</span>
          </p>
          <span className="text-[11px] text-slate-400">
            Tempo real: {summary.byOrigin.TEMPO_REAL.km.toLocaleString('pt-BR')} km
          </span>
        </div>

        <div className="surface-card rounded-2xl p-4 border border-rose-500/25">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Divergências Detectadas
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-rose-300">
            {summary.divergentCount}
          </p>
          <span className="text-[11px] text-slate-400">Aguardando conferência administrativa</span>
        </div>

        <div className="surface-card rounded-2xl p-4 border border-blue-500/20">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Duplicidades Neutralizadas
          </span>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-slate-200">
            {summary.ignoredDuplicateCount}
          </p>
          <span className="text-[11px] text-slate-400">Excluídas do cálculo de KM total</span>
        </div>
      </div>

      {/* Filters */}
      <div className="surface-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar placa, motorista ou pedido..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#060E23] border border-blue-500/25 text-xs text-white placeholder-slate-500"
          />
        </div>

        <select
          aria-label="Filtrar por origem"
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value as 'ALL' | DataOriginSource)}
          className="rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100"
        >
          <option value="ALL">Todas as Origens</option>
          <option value="TEMPO_REAL">Tempo Real (Motorista)</option>
          <option value="MANUAL">Lançamento Manual</option>
          <option value="IMPORTACAO">Importação Planilha</option>
        </select>

        <select
          aria-label="Filtrar por status de conferência"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | MileageValidationStatus)}
          className="rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100"
        >
          <option value="ALL">Todos os Status</option>
          <option value="VALIDADO">Validado</option>
          <option value="PENDENTE_CONFERENCIA">Pendente conferência</option>
          <option value="DIVERGENTE">Divergente</option>
          <option value="DUPLICADO_IGNORADO">Duplicidade ignorada</option>
        </select>

        <select
          aria-label="Filtrar por veículo"
          value={vehicleFilter}
          onChange={(e) => setVehicleFilter(e.target.value)}
          className="rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100"
        >
          <option value="ALL">Todos os Veículos</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.plate} {v.model ? `• ${v.model}` : ''}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por motorista"
          value={driverFilter}
          onChange={(e) => setDriverFilter(e.target.value)}
          className="rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100"
        >
          <option value="ALL">Todos os Motoristas</option>
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code} — {d.name}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="surface-card rounded-2xl overflow-hidden border border-blue-500/20">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-blue-500/20 bg-[#07112B] text-[11px] uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3">Data</th>
                <th className="px-4 py-3">Placa</th>
                <th className="px-4 py-3">Motorista / Viagem</th>
                <th className="px-4 py-3 text-right">KM Inicial</th>
                <th className="px-4 py-3 text-right">KM Final</th>
                <th className="px-4 py-3 text-right">Percorrido</th>
                <th className="px-4 py-3">Origem</th>
                <th className="px-4 py-3">Conferência</th>
                {canWrite && <th className="px-4 py-3 text-right">Ações</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-blue-500/10 text-xs">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={canWrite ? 9 : 8} className="px-4 py-10 text-center text-slate-400">
                    Nenhum registro de quilometragem encontrado para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-4 py-3 font-mono text-slate-200 whitespace-nowrap">
                      {log.date.split('-').reverse().join('/')}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-cyan-300 whitespace-nowrap">
                      {log.vehiclePlate}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">
                        {log.driverName || <span className="text-slate-500">Não vinculado</span>}
                      </div>
                      {log.tripNumber && (
                        <div className="text-[11px] font-mono text-cyan-300/90">Pedido: {log.tripNumber}</div>
                      )}
                      {log.divergenceReason && (
                        <div className="mt-1 text-[11px] text-amber-300 flex items-start gap-1">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{log.divergenceReason}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">
                      {log.startKm.toLocaleString('pt-BR')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-300">
                      {log.endKm.toLocaleString('pt-BR')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-extrabold text-white">
                      {log.kmDriven.toLocaleString('pt-BR')} km
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                          ORIGIN_BADGE_CLASSES[log.originSource]
                        }`}
                      >
                        {DATA_ORIGIN_META[log.originSource].shortLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                          STATUS_BADGE_CLASSES[log.validationStatus]
                        }`}
                      >
                        {MILEAGE_STATUS_META[log.validationStatus].label}
                      </span>
                    </td>
                    {canWrite && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {log.validationStatus !== 'VALIDADO' && (
                            <button
                              type="button"
                              onClick={() => handleValidate(log, 'VALIDADO')}
                              title="Validar quilometragem"
                              aria-label={`Validar KM de ${log.vehiclePlate}`}
                              className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 cursor-pointer"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                            </button>
                          )}
                          {log.validationStatus !== 'DUPLICADO_IGNORADO' && (
                            <button
                              type="button"
                              onClick={() => handleValidate(log, 'DUPLICADO_IGNORADO')}
                              title="Ignorar por duplicidade"
                              aria-label={`Ignorar duplicidade de ${log.vehiclePlate}`}
                              className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 cursor-pointer"
                            >
                              <Ban className="h-4 w-4" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDelete(log.id)}
                              title="Excluir lançamento"
                              aria-label={`Excluir KM de ${log.vehiclePlate}`}
                              className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Manual Mileage Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#020612]/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mileage-modal-title"
        >
          <div className="w-full max-w-lg rounded-2xl surface-card border border-blue-500/30 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="mileage-modal-title" className="text-base font-bold text-white flex items-center gap-2">
                <Gauge className="h-5 w-5 text-cyan-400" />
                Registrar Quilometragem Manual
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Fechar modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateMileage} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="km-vehicle" className="block text-slate-300 mb-1">
                    Veículo *
                  </label>
                  <select
                    id="km-vehicle"
                    required
                    value={formVehicleId}
                    onChange={(e) => setFormVehicleId(e.target.value)}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                  >
                    <option value="">Selecione...</option>
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.plate} {v.model ? `— ${v.model}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="km-date" className="block text-slate-300 mb-1">
                    Data *
                  </label>
                  <input
                    id="km-date"
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="km-driver" className="block text-slate-300 mb-1">
                    Motorista (opcional)
                  </label>
                  <select
                    id="km-driver"
                    value={formDriverId}
                    onChange={(e) => setFormDriverId(e.target.value)}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                  >
                    <option value="">Nenhum</option>
                    {drivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="km-trip" className="block text-slate-300 mb-1">
                    Viagem vinculada (opcional)
                  </label>
                  <select
                    id="km-trip"
                    value={formTripId}
                    onChange={(e) => setFormTripId(e.target.value)}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white"
                  >
                    <option value="">Sem vínculo direto</option>
                    {trips.slice(0, 80).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.tripNumber} • {t.driverName} ({t.vehiclePlate})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="km-start" className="block text-slate-300 mb-1">
                    KM Inicial *
                  </label>
                  <input
                    id="km-start"
                    type="number"
                    required
                    min={0}
                    value={formStartKm}
                    onChange={(e) => setFormStartKm(e.target.value)}
                    placeholder="Ex: 120400"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="km-end" className="block text-slate-300 mb-1">
                    KM Final *
                  </label>
                  <input
                    id="km-end"
                    type="number"
                    required
                    min={0}
                    value={formEndKm}
                    onChange={(e) => setFormEndKm(e.target.value)}
                    placeholder="Ex: 120780"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-[#060E23] border border-cyan-500/25 px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-slate-300">KM Percorrido Calculado Automaticamente:</span>
                <strong className="font-mono text-sm text-cyan-300">
                  {previewKm !== null ? `${previewKm.toLocaleString('pt-BR')} km` : '—'}
                </strong>
              </div>

              <div>
                <label htmlFor="km-notes" className="block text-slate-300 mb-1">
                  Observações
                </label>
                <input
                  id="km-notes"
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Ex: Abastecimento posto BR ou conferência de hodômetro"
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
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] font-bold text-white cursor-pointer"
                >
                  {submitting ? 'Salvando...' : 'Salvar KM'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
