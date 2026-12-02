import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Save, SlidersHorizontal } from 'lucide-react';
import { api } from '../../services/api.ts';
import type {
  KpiCalculationMode,
  KpiDefinition,
  KpiPeriodicity,
  KpiPolarity,
  PlatformSettings,
  TripEventKey,
  TripRequiredFieldKey,
} from '../../types.ts';
import { REQUIRED_FIELD_LABELS, TRIP_EVENT_LABELS } from '../../utils/kpiEngine.ts';

interface KpiFormulaSettingsTabProps {
  settings: PlatformSettings;
  isAdmin: boolean;
  onSaved: () => void;
}

const EVENT_KEYS = Object.keys(TRIP_EVENT_LABELS) as TripEventKey[];
const REQUIRED_FIELD_KEYS = Object.keys(REQUIRED_FIELD_LABELS) as TripRequiredFieldKey[];

const POLARITY_LABELS: Record<KpiPolarity, string> = {
  LOWER_IS_BETTER: 'Menor é melhor (ex.: tempos operacionais)',
  HIGHER_IS_BETTER: 'Maior é melhor',
  NEUTRAL: 'Volume / Informativo (sem juízo positivo/negativo)',
};

const PERIODICITY_LABELS: Record<KpiPeriodicity, string> = {
  DIARIO: 'Diário',
  SEMANAL: 'Semanal',
  MENSAL: 'Mensal',
  ANUAL: 'Anual',
};

const MODE_LABELS: Record<KpiCalculationMode, string> = {
  EVENT_DIFF_AVG: 'Média da diferença entre eventos (horas)',
  KM_SUM: 'Soma total de KM percorridos',
  KM_AVG: 'Média de KM por viagem',
};

export function KpiFormulaSettingsTab({
  settings,
  isAdmin,
  onSaved,
}: KpiFormulaSettingsTabProps) {
  const [draftDefs, setDraftDefs] = useState<KpiDefinition[]>(() => settings.kpiDefinitions ?? []);
  const [requiredFields, setRequiredFields] = useState<TripRequiredFieldKey[]>(
    () => settings.requiredTripFields ?? []
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftDefs(settings.kpiDefinitions ?? []);
    setRequiredFields(settings.requiredTripFields ?? []);
  }, [settings]);

  function updateDef(code: string, patch: Partial<KpiDefinition>) {
    setDraftDefs((prev) =>
      prev.map((d) => {
        if (d.code !== code) return d;
        const next = { ...d, ...patch, updatedAt: new Date().toISOString() };
        if (
          (patch.startEvent || patch.endEvent) &&
          next.calculationMode === 'EVENT_DIFF_AVG' &&
          next.startEvent &&
          next.endEvent
        ) {
          next.formulaLabel = `${TRIP_EVENT_LABELS[next.endEvent]} - ${TRIP_EVENT_LABELS[next.startEvent]}`;
        }
        return next;
      })
    );
  }

  function toggleRequiredField(field: TripRequiredFieldKey) {
    setRequiredFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]
    );
  }

  async function handleSave(confirmAll = false) {
    if (!isAdmin) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const nextDefs = confirmAll
        ? draftDefs.map((d) => ({ ...d, confirmed: true, updatedAt: new Date().toISOString() }))
        : draftDefs;
      await api.updateSettings({
        kpiDefinitions: nextDefs,
        requiredTripFields: requiredFields,
      });
      setDraftDefs(nextDefs);
      setSuccessMsg(
        confirmAll
          ? 'Fórmulas confirmadas e regras de cálculo salvas com sucesso.'
          : 'Configurações de KPIs e campos obrigatórios atualizadas com sucesso.'
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configurações dos KPIs.');
    } finally {
      setSaving(false);
    }
  }

  const unconfirmedCount = draftDefs.filter((d) => !d.confirmed).length;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl surface-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
            <h3 className="text-base font-bold text-white">
              Definição Centralizada e Validação das Fórmulas de KPI
            </h3>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Todas as telas, gráficos, rankings e comparativos consomem exatamente estas definições.
            {unconfirmedCount > 0
              ? ` Há ${unconfirmedCount} indicador(es) aguardando confirmação operacional do administrador.`
              : ' Todas as definições estão validadas pelo administrador.'}
          </p>
        </div>

        {isAdmin ? (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {unconfirmedCount > 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-cyan-100 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-cyan-300" />
                Confirmar Todas e Salvar
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] hover:from-[#2563EB] hover:to-[#22D3EE] rounded-xl shadow-md shadow-blue-950/40 transition-all cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Salvando...' : 'Salvar Regras de KPI'}
            </button>
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-slate-300">
            <Lock className="h-3.5 w-3.5 text-cyan-300" />
            Somente administradores podem alterar fórmulas
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}
      {successMsg && (
        <div role="status" className="rounded-xl bg-cyan-500/15 border border-cyan-400/35 px-4 py-3 text-sm text-cyan-100">
          {successMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {draftDefs.map((def) => {
          const isDuration = def.calculationMode === 'EVENT_DIFF_AVG';
          return (
            <div key={def.code} className="rounded-2xl surface-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-blue-600/25 border border-cyan-400/35 font-mono text-xs font-bold text-cyan-200">
                      {def.acronym}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wider border ${
                        def.confirmed
                          ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                      }`}
                    >
                      {def.confirmed ? 'Validado' : 'Aguardando confirmação'}
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-white mt-2">{def.name}</h4>
                </div>

                {isAdmin && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={def.active}
                      onChange={(e) => updateDef(def.code, { active: e.target.checked })}
                      className="rounded border-blue-500/40 bg-[#060E23] text-cyan-400"
                    />
                    Ativo
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Nome do Indicador
                  </label>
                  <input
                    type="text"
                    disabled={!isAdmin}
                    value={def.name}
                    onChange={(e) => updateDef(def.code, { name: e.target.value })}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Significado Operacional
                  </label>
                  <textarea
                    rows={2}
                    disabled={!isAdmin}
                    value={def.description}
                    onChange={(e) => updateDef(def.code, { description: e.target.value })}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Modo de Cálculo
                  </label>
                  <select
                    disabled={!isAdmin || def.code === 'KM'}
                    value={def.calculationMode}
                    onChange={(e) =>
                      updateDef(def.code, {
                        calculationMode: e.target.value as KpiCalculationMode,
                        unit: e.target.value === 'EVENT_DIFF_AVG' ? 'hours' : 'km',
                      })
                    }
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                  >
                    {def.code === 'KM' ? (
                      <>
                        <option value="KM_SUM" className="bg-[#08132B]">{MODE_LABELS.KM_SUM}</option>
                        <option value="KM_AVG" className="bg-[#08132B]">{MODE_LABELS.KM_AVG}</option>
                      </>
                    ) : (
                      <option value="EVENT_DIFF_AVG" className="bg-[#08132B]">
                        {MODE_LABELS.EVENT_DIFF_AVG}
                      </option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Periodicidade Padrão
                  </label>
                  <select
                    disabled={!isAdmin}
                    value={def.periodicity}
                    onChange={(e) => updateDef(def.code, { periodicity: e.target.value as KpiPeriodicity })}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                  >
                    {(Object.keys(PERIODICITY_LABELS) as KpiPeriodicity[]).map((p) => (
                      <option key={p} value={p} className="bg-[#08132B]">
                        {PERIODICITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </div>

                {isDuration && (
                  <>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Evento Inicial
                      </label>
                      <select
                        disabled={!isAdmin}
                        value={def.startEvent ?? 'departureDate'}
                        onChange={(e) => updateDef(def.code, { startEvent: e.target.value as TripEventKey })}
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                      >
                        {EVENT_KEYS.map((k) => (
                          <option key={k} value={k} className="bg-[#08132B]">
                            {TRIP_EVENT_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                        Evento Final
                      </label>
                      <select
                        disabled={!isAdmin}
                        value={def.endEvent ?? 'arrivalDate'}
                        onChange={(e) => updateDef(def.code, { endEvent: e.target.value as TripEventKey })}
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                      >
                        {EVENT_KEYS.map((k) => (
                          <option key={k} value={k} className="bg-[#08132B]">
                            {TRIP_EVENT_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Polaridade de Avaliação
                  </label>
                  <select
                    disabled={!isAdmin}
                    value={def.polarity}
                    onChange={(e) => updateDef(def.code, { polarity: e.target.value as KpiPolarity })}
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs text-slate-100 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                  >
                    {(Object.keys(POLARITY_LABELS) as KpiPolarity[]).map((pol) => (
                      <option key={pol} value={pol} className="bg-[#08132B]">
                        {POLARITY_LABELS[pol]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                    Meta Opcional ({def.unit === 'hours' ? 'horas' : 'km'})
                  </label>
                  <input
                    type="number"
                    step={def.unit === 'hours' ? '0.1' : '1'}
                    min="0"
                    disabled={!isAdmin}
                    value={def.targetValue ?? ''}
                    onChange={(e) =>
                      updateDef(def.code, {
                        targetValue: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="Sem meta definida"
                    className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2 text-xs font-mono text-slate-100 placeholder-slate-500 disabled:opacity-65 focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-blue-500/15 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">
                  Fórmula: <strong className="text-cyan-200">{def.formulaLabel}</strong>
                </span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => updateDef(def.code, { confirmed: !def.confirmed })}
                    className={`px-3 py-1 rounded-lg font-medium border transition-colors cursor-pointer ${
                      def.confirmed
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                        : 'bg-blue-600/20 border-cyan-400/40 text-cyan-200 hover:bg-blue-600/30'
                    }`}
                  >
                    {def.confirmed ? 'Definição Confirmada' : 'Confirmar Definição'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Required Trip Fields Config */}
      <div className="rounded-2xl surface-card p-5 space-y-4">
        <div>
          <h4 className="text-sm font-bold text-white">
            Campos Complementares Obrigatórios no Registro de Viagem
          </h4>
          <p className="text-xs text-slate-400 mt-1">
            Por padrão, apenas motorista, fábrica, veículo, saída e chegada são obrigatórios para manter o cadastro ágil.
            Marque abaixo apenas os eventos que sua operação exigir obrigatoriamente ao registrar novas viagens.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {REQUIRED_FIELD_KEYS.map((field) => {
            const checked = requiredFields.includes(field);
            return (
              <label
                key={field}
                className={`flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 border text-xs transition-colors ${
                  checked
                    ? 'bg-blue-600/20 border-cyan-400/45 text-white'
                    : 'bg-[#060E23] border-blue-500/20 text-slate-300'
                } ${isAdmin ? 'cursor-pointer hover:border-cyan-400/40' : 'opacity-75'}`}
              >
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={checked}
                  onChange={() => toggleRequiredField(field)}
                  className="rounded border-blue-500/40 bg-[#060E23] text-cyan-400"
                />
                <span>{REQUIRED_FIELD_LABELS[field]}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
