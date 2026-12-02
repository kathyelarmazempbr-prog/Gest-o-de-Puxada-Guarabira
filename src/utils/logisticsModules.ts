import type {
  DataOriginSource,
  Driver,
  Factory,
  GoalConfig,
  GoalScope,
  ImportDataType,
  KpiDefinition,
  MealRecord,
  MealType,
  MileageRecord,
  MileageValidationStatus,
  PeriodFilter,
  Trip,
  TripStatus,
  Vehicle,
} from '../types.ts';
import {
  computeTripMetrics,
  filterTripsByPeriod,
  formatMonthLabel,
  getMonthKey,
  getPeriodRange,
  isDateInRange,
  isTripRealized,
  parseDateSafe,
} from './analytics.ts';
import { aggregateKpi, getDefinitionByCode } from './kpiEngine.ts';
import { resolveTripSchedule } from './scheduling.ts';

export const DATA_ORIGIN_META: Record<
  DataOriginSource,
  { label: string; shortLabel: string; tone: 'emerald' | 'blue' | 'amber' }
> = {
  TEMPO_REAL: { label: 'Tempo Real (Motorista)', shortLabel: 'Tempo Real', tone: 'emerald' },
  MANUAL: { label: 'Lançamento Manual', shortLabel: 'Manual', tone: 'blue' },
  IMPORTACAO: { label: 'Importação Planilha', shortLabel: 'Importação', tone: 'amber' },
};

export const MILEAGE_STATUS_META: Record<
  MileageValidationStatus,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  PENDENTE_CONFERENCIA: { label: 'Pendente conferência', tone: 'warning' },
  VALIDADO: { label: 'Validado', tone: 'success' },
  DIVERGENTE: { label: 'Divergente', tone: 'danger' },
  DUPLICADO_IGNORADO: { label: 'Duplicidade ignorada', tone: 'neutral' },
};

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
  CAFE: 'Café da Manhã',
  ALMOCO: 'Almoço',
  JANTAR: 'Jantar',
  LANCHE: 'Lanche',
  PERNOITE: 'Pernoite / Diária',
  OUTROS: 'Outros',
};

export const IMPORT_TYPE_LABELS: Record<ImportDataType, string> = {
  TRIPS: 'Viagens',
  MOVEMENTS: 'Movimentações / Etapas',
  MILEAGE: 'Quilometragem / Relatório Frota',
  MEALS: 'Despesas de Refeições',
  PRODUCTIVITY: 'Histórico de Produtividade',
};

// ============================================================================
// 1. QUILOMETRAGEM: CÁLCULO, DETECÇÃO DE DUPLICIDADE/DIVERGÊNCIA E RESUMO
// ============================================================================

export function computeKmDriven(startKm: number, endKm: number): number | null {
  if (!Number.isFinite(startKm) || !Number.isFinite(endKm)) return null;
  if (startKm < 0 || endKm < startKm) return null;
  return Math.round(endKm - startKm);
}

export interface MileageConflictCheckResult {
  validationStatus: MileageValidationStatus;
  isExactDuplicate: boolean;
  isDivergent: boolean;
  matchedRecordId?: string;
  reason?: string;
}

export function detectMileageConflictsAndDuplicates(
  candidate: {
    id?: string;
    vehicleId: string;
    tripId?: string;
    date: string;
    startKm: number;
    endKm: number;
    kmDriven: number;
    originSource: DataOriginSource;
  },
  existingLogs: MileageRecord[]
): MileageConflictCheckResult {
  const activeLogs = existingLogs.filter(
    (log) => log.id !== candidate.id && log.validationStatus !== 'DUPLICADO_IGNORADO'
  );

  // 1. Exact duplicate on same vehicle + date + odometer reading
  const exactOdometerMatch = activeLogs.find(
    (log) =>
      log.vehicleId === candidate.vehicleId &&
      log.date === candidate.date &&
      Math.round(log.startKm) === Math.round(candidate.startKm) &&
      Math.round(log.endKm) === Math.round(candidate.endKm)
  );
  if (exactOdometerMatch) {
    return {
      validationStatus: 'DUPLICADO_IGNORADO',
      isExactDuplicate: true,
      isDivergent: false,
      matchedRecordId: exactOdometerMatch.id,
      reason: `Duplicidade exata detectada com o registro ${exactOdometerMatch.id} (${exactOdometerMatch.startKm} → ${exactOdometerMatch.endKm} km em ${exactOdometerMatch.date}).`,
    };
  }

  // 2. Duplicate or divergence linked to the same tripId
  if (candidate.tripId) {
    const tripMatch = activeLogs.find((log) => log.tripId === candidate.tripId);
    if (tripMatch) {
      const diff = Math.abs(tripMatch.kmDriven - candidate.kmDriven);
      if (diff <= 2) {
        return {
          validationStatus: 'DUPLICADO_IGNORADO',
          isExactDuplicate: true,
          isDivergent: false,
          matchedRecordId: tripMatch.id,
          reason: `Viagem já possui KM equivalente (${tripMatch.kmDriven} km em ${DATA_ORIGIN_META[tripMatch.originSource].shortLabel}).`,
        };
      }
      return {
        validationStatus: 'DIVERGENTE',
        isExactDuplicate: false,
        isDivergent: true,
        matchedRecordId: tripMatch.id,
        reason: `Divergência na viagem: ${candidate.kmDriven} km vs ${tripMatch.kmDriven} km já registrado (${DATA_ORIGIN_META[tripMatch.originSource].shortLabel}).`,
      };
    }
  }

  // 3. Cross-source comparison (e.g. IMPORTACAO vs TEMPO_REAL/MANUAL on same vehicle + date)
  const sameDayVehicle = activeLogs.filter(
    (log) => log.vehicleId === candidate.vehicleId && log.date === candidate.date
  );
  for (const other of sameDayVehicle) {
    // Same source manual/driver multiple segments on same day? Only flag overlapping odometer ranges or exact equal KM across different origins
    const overlapsOdometer =
      candidate.startKm < other.endKm && candidate.endKm > other.startKm;

    if (other.originSource !== candidate.originSource) {
      const diff = Math.abs(other.kmDriven - candidate.kmDriven);
      if (diff <= 2) {
        return {
          validationStatus: 'DUPLICADO_IGNORADO',
          isExactDuplicate: true,
          isDivergent: false,
          matchedRecordId: other.id,
          reason: `KM coincidente com lançamento ${DATA_ORIGIN_META[other.originSource].shortLabel} na mesma placa/data (${other.kmDriven} km).`,
        };
      }
      return {
        validationStatus: 'DIVERGENTE',
        isExactDuplicate: false,
        isDivergent: true,
        matchedRecordId: other.id,
        reason: `Divergência entre ${DATA_ORIGIN_META[candidate.originSource].shortLabel} (${candidate.kmDriven} km) e ${DATA_ORIGIN_META[other.originSource].shortLabel} (${other.kmDriven} km) na placa/data.`,
      };
    }

    if (overlapsOdometer) {
      return {
        validationStatus: 'DIVERGENTE',
        isExactDuplicate: false,
        isDivergent: true,
        matchedRecordId: other.id,
        reason: `Faixa de hodômetro (${candidate.startKm}–${candidate.endKm}) sobrepõe lançamento existente (${other.startKm}–${other.endKm}) no mesmo veículo/data.`,
      };
    }
  }

  // Default: driver/manual validated or pending review; imports await review
  return {
    validationStatus: candidate.originSource === 'TEMPO_REAL' ? 'VALIDADO' : 'PENDENTE_CONFERENCIA',
    isExactDuplicate: false,
    isDivergent: false,
  };
}

export interface MileageSummary {
  effectiveTotalKm: number;
  validatedKm: number;
  pendingKm: number;
  divergentCount: number;
  ignoredDuplicateCount: number;
  totalActiveCount: number;
  byOrigin: Record<DataOriginSource, { count: number; km: number }>;
  byVehicle: Array<{ vehicleId: string; vehiclePlate: string; km: number; count: number; divergentCount: number }>;
  byDriver: Array<{ driverId: string; driverCode: string; driverName: string; km: number; count: number }>;
  byMonth: Array<{ monthKey: string; label: string; km: number; count: number }>;
}

export function summarizeMileage(logs: MileageRecord[]): MileageSummary {
  const byOrigin: MileageSummary['byOrigin'] = {
    TEMPO_REAL: { count: 0, km: 0 },
    MANUAL: { count: 0, km: 0 },
    IMPORTACAO: { count: 0, km: 0 },
  };

  let effectiveTotalKm = 0;
  let validatedKm = 0;
  let pendingKm = 0;
  let divergentCount = 0;
  let ignoredDuplicateCount = 0;
  let totalActiveCount = 0;

  const vehicleMap = new Map<string, { vehicleId: string; vehiclePlate: string; km: number; count: number; divergentCount: number }>();
  const driverMap = new Map<string, { driverId: string; driverCode: string; driverName: string; km: number; count: number }>();
  const monthMap = new Map<string, { monthKey: string; km: number; count: number }>();

  for (const log of logs) {
    if (log.validationStatus === 'DUPLICADO_IGNORADO') {
      ignoredDuplicateCount += 1;
      continue;
    }
    totalActiveCount += 1;
    const km = Math.max(0, Math.round(log.kmDriven));
    effectiveTotalKm += km;
    if (log.validationStatus === 'VALIDADO') validatedKm += km;
    if (log.validationStatus === 'PENDENTE_CONFERENCIA') pendingKm += km;
    if (log.validationStatus === 'DIVERGENTE') divergentCount += 1;

    const originKey =
      log.originSource && byOrigin[log.originSource] ? log.originSource : 'MANUAL';
    byOrigin[originKey].count += 1;
    byOrigin[originKey].km += km;

    const vRow = vehicleMap.get(log.vehicleId) ?? {
      vehicleId: log.vehicleId,
      vehiclePlate: log.vehiclePlate,
      km: 0,
      count: 0,
      divergentCount: 0,
    };
    vRow.km += km;
    vRow.count += 1;
    if (log.validationStatus === 'DIVERGENTE') vRow.divergentCount += 1;
    vehicleMap.set(log.vehicleId, vRow);

    if (log.driverId) {
      const dRow = driverMap.get(log.driverId) ?? {
        driverId: log.driverId,
        driverCode: log.driverCode || log.driverId,
        driverName: log.driverName || 'Motorista',
        km: 0,
        count: 0,
      };
      dRow.km += km;
      dRow.count += 1;
      driverMap.set(log.driverId, dRow);
    }

    const mKey = getMonthKey(log.date);
    if (mKey) {
      const mRow = monthMap.get(mKey) ?? { monthKey: mKey, km: 0, count: 0 };
      mRow.km += km;
      mRow.count += 1;
      monthMap.set(mKey, mRow);
    }
  }

  return {
    effectiveTotalKm,
    validatedKm,
    pendingKm,
    divergentCount,
    ignoredDuplicateCount,
    totalActiveCount,
    byOrigin,
    byVehicle: Array.from(vehicleMap.values()).sort((a, b) => b.km - a.km),
    byDriver: Array.from(driverMap.values()).sort((a, b) => b.km - a.km),
    byMonth: Array.from(monthMap.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((m) => ({ ...m, label: formatMonthLabel(m.monthKey) })),
  };
}

// ============================================================================
// 2. DESPESAS DE REFEIÇÃO: CONSOLIDAÇÃO E ANALYTICS
// ============================================================================

export interface MealAnalytics {
  totalSpent: number;
  mealCount: number;
  linkedTripsCount: number;
  avgPerMeal: number | null;
  avgPerLinkedTrip: number | null;
  avgPerDriverTrip: number | null;
  byDriver: Array<{
    driverId: string;
    driverCode: string;
    driverName: string;
    totalSpent: number;
    mealCount: number;
    avgPerMeal: number;
    linkedTripsCount: number;
  }>;
  byTrip: Array<{
    tripId: string;
    tripNumber: string;
    driverName: string;
    date: string;
    totalSpent: number;
    mealCount: number;
  }>;
  byMonth: Array<{
    monthKey: string;
    label: string;
    totalSpent: number;
    mealCount: number;
  }>;
  byType: Array<{
    mealType: MealType;
    label: string;
    totalSpent: number;
    mealCount: number;
  }>;
}

export function computeMealAnalytics(meals: MealRecord[], trips: Trip[] = []): MealAnalytics {
  let totalSpent = 0;
  const linkedTripIds = new Set<string>();

  const driverMap = new Map<
    string,
    {
      driverId: string;
      driverCode: string;
      driverName: string;
      totalSpent: number;
      mealCount: number;
      tripIds: Set<string>;
    }
  >();
  const tripMap = new Map<
    string,
    { tripId: string; tripNumber: string; driverName: string; date: string; totalSpent: number; mealCount: number }
  >();
  const monthMap = new Map<string, { monthKey: string; totalSpent: number; mealCount: number }>();
  const typeMap = new Map<MealType, { mealType: MealType; totalSpent: number; mealCount: number }>();

  for (const meal of meals) {
    const amount = Number.isFinite(meal.amount) ? Math.max(0, meal.amount) : 0;
    totalSpent += amount;
    if (meal.tripId) linkedTripIds.add(meal.tripId);

    const dRow = driverMap.get(meal.driverId) ?? {
      driverId: meal.driverId,
      driverCode: meal.driverCode,
      driverName: meal.driverName,
      totalSpent: 0,
      mealCount: 0,
      tripIds: new Set<string>(),
    };
    dRow.totalSpent += amount;
    dRow.mealCount += 1;
    if (meal.tripId) dRow.tripIds.add(meal.tripId);
    driverMap.set(meal.driverId, dRow);

    if (meal.tripId) {
      const tInfo = trips.find((t) => t.id === meal.tripId);
      const tRow = tripMap.get(meal.tripId) ?? {
        tripId: meal.tripId,
        tripNumber: meal.tripNumber || tInfo?.tripNumber || meal.tripId,
        driverName: meal.driverName,
        date: meal.date,
        totalSpent: 0,
        mealCount: 0,
      };
      tRow.totalSpent += amount;
      tRow.mealCount += 1;
      tripMap.set(meal.tripId, tRow);
    }

    const mKey = getMonthKey(meal.date);
    if (mKey) {
      const mRow = monthMap.get(mKey) ?? { monthKey: mKey, totalSpent: 0, mealCount: 0 };
      mRow.totalSpent += amount;
      mRow.mealCount += 1;
      monthMap.set(mKey, mRow);
    }

    const tpRow = typeMap.get(meal.mealType) ?? { mealType: meal.mealType, totalSpent: 0, mealCount: 0 };
    tpRow.totalSpent += amount;
    tpRow.mealCount += 1;
    typeMap.set(meal.mealType, tpRow);
  }

  const completedTripsCount = trips.filter(isTripRealized).length;

  return {
    totalSpent: Number(totalSpent.toFixed(2)),
    mealCount: meals.length,
    linkedTripsCount: linkedTripIds.size,
    avgPerMeal: meals.length > 0 ? Number((totalSpent / meals.length).toFixed(2)) : null,
    avgPerLinkedTrip:
      linkedTripIds.size > 0 ? Number((totalSpent / linkedTripIds.size).toFixed(2)) : null,
    avgPerDriverTrip:
      completedTripsCount > 0 ? Number((totalSpent / completedTripsCount).toFixed(2)) : null,
    byDriver: Array.from(driverMap.values())
      .map((d) => ({
        driverId: d.driverId,
        driverCode: d.driverCode,
        driverName: d.driverName,
        totalSpent: Number(d.totalSpent.toFixed(2)),
        mealCount: d.mealCount,
        avgPerMeal: d.mealCount > 0 ? Number((d.totalSpent / d.mealCount).toFixed(2)) : 0,
        linkedTripsCount: d.tripIds.size,
      }))
      .sort((a, b) => b.totalSpent - a.totalSpent),
    byTrip: Array.from(tripMap.values())
      .map((t) => ({ ...t, totalSpent: Number(t.totalSpent.toFixed(2)) }))
      .sort((a, b) => b.totalSpent - a.totalSpent),
    byMonth: Array.from(monthMap.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((m) => ({
        monthKey: m.monthKey,
        label: formatMonthLabel(m.monthKey),
        totalSpent: Number(m.totalSpent.toFixed(2)),
        mealCount: m.mealCount,
      })),
    byType: Array.from(typeMap.values())
      .map((tp) => ({
        mealType: tp.mealType,
        label: MEAL_TYPE_LABELS[tp.mealType],
        totalSpent: Number(tp.totalSpent.toFixed(2)),
        mealCount: tp.mealCount,
      }))
      .sort((a, b) => b.totalSpent - a.totalSpent),
  };
}

// ============================================================================
// 3. SISTEMA DE METAS (MOTORISTA & FÁBRICA): META X REALIZADO
// ============================================================================

export type GoalMetricStatus = 'ATINGIDA' | 'EM_ANDAMENTO' | 'ABAIXO_META' | 'SEM_META';

export interface GoalMetricEvaluation {
  key: string;
  label: string;
  unit: 'count' | 'km' | 'hours' | 'currency' | 'pct';
  polarity: 'HIGHER_IS_BETTER' | 'LOWER_IS_BETTER';
  target: number | null;
  actual: number | null;
  attainmentPct: number | null;
  status: GoalMetricStatus;
}

export interface EntityGoalProgress {
  scope: GoalScope;
  entityId: string;
  entityCode: string;
  entityName: string;
  periodKey: string;
  goalConfig: GoalConfig | null;
  tripsCount: number;
  kmTotal: number;
  tmvHours: number | null;
  tmaHours: number | null;
  tmcHours: number | null;
  tmeHours: number | null;
  mealExpenseTotal: number;
  scheduleCompliancePct: number | null;
  metrics: GoalMetricEvaluation[];
  overallAttainmentPct: number | null;
  overallStatus: GoalMetricStatus;
}

export function resolveApplicableGoal(
  goals: GoalConfig[],
  scope: GoalScope,
  entityId: string,
  periodKey: string
): GoalConfig | null {
  const candidates = goals.filter((g) => g.scope === scope);
  return (
    candidates.find((g) => g.targetEntityId === entityId && g.periodKey === periodKey) ??
    candidates.find((g) => g.targetEntityId === entityId && g.periodKey === 'DEFAULT') ??
    candidates.find((g) => g.targetEntityId === 'ALL' && g.periodKey === periodKey) ??
    candidates.find((g) => g.targetEntityId === 'ALL' && g.periodKey === 'DEFAULT') ??
    null
  );
}

export function evaluateGoalMetric(
  key: string,
  label: string,
  unit: GoalMetricEvaluation['unit'],
  polarity: GoalMetricEvaluation['polarity'],
  target: number | null | undefined,
  actual: number | null | undefined
): GoalMetricEvaluation {
  const hasTarget = typeof target === 'number' && Number.isFinite(target) && target > 0;
  if (!hasTarget) {
    return {
      key,
      label,
      unit,
      polarity,
      target: null,
      actual: typeof actual === 'number' && Number.isFinite(actual) ? actual : null,
      attainmentPct: null,
      status: 'SEM_META',
    };
  }

  const safeActual = typeof actual === 'number' && Number.isFinite(actual) ? actual : null;
  if (safeActual === null) {
    return {
      key,
      label,
      unit,
      polarity,
      target,
      actual: null,
      attainmentPct: null,
      status: 'EM_ANDAMENTO',
    };
  }

  if (polarity === 'HIGHER_IS_BETTER') {
    const pct = Number(((safeActual / target) * 100).toFixed(1));
    const status: GoalMetricStatus =
      pct >= 100 ? 'ATINGIDA' : pct >= 70 ? 'EM_ANDAMENTO' : 'ABAIXO_META';
    return { key, label, unit, polarity, target, actual: safeActual, attainmentPct: pct, status };
  }

  // LOWER_IS_BETTER (e.g. hours or maxMealExpense)
  const pct =
    safeActual === 0
      ? 100
      : Number(Math.min(150, (target / safeActual) * 100).toFixed(1));
  const status: GoalMetricStatus =
    safeActual <= target ? 'ATINGIDA' : safeActual <= target * 1.15 ? 'EM_ANDAMENTO' : 'ABAIXO_META';
  return { key, label, unit, polarity, target, actual: safeActual, attainmentPct: pct, status };
}

function computeScheduleCompliancePct(trips: Trip[]): number | null {
  const scheduled = trips.filter((t) => {
    if (!isTripRealized(t) || !t.arrivalDate) return false;
    const sched = resolveTripSchedule(t);
    return Boolean(sched.dateKey && (sched.endTime || sched.startTime || t.agendamentoDateTime));
  });
  if (scheduled.length === 0) return null;
  let onTime = 0;
  for (const t of scheduled) {
    const sched = resolveTripSchedule(t);
    const targetTime = sched.endTime || sched.startTime || '23:59';
    const schedStr = sched.dateKey ? `${sched.dateKey}T${targetTime}` : t.agendamentoDateTime;
    const schedDt = parseDateSafe(schedStr);
    const arrDt = parseDateSafe(t.arrivalDate);
    if (schedDt && arrDt && arrDt.getTime() <= schedDt.getTime() + 30 * 60_000) {
      onTime += 1;
    }
  }
  return Number(((onTime / scheduled.length) * 100).toFixed(1));
}

function filterPeriodTripsByMonthKey(trips: Trip[], periodKey: string): Trip[] {
  const realized = trips.filter(isTripRealized);
  if (!periodKey || periodKey === 'ALL' || periodKey === 'DEFAULT') return realized;
  return realized.filter((t) => getMonthKey(t.departureDate) === periodKey);
}

export function computeDriverGoalProgressRows(
  drivers: Driver[],
  trips: Trip[],
  mileageLogs: MileageRecord[],
  mealExpenses: MealRecord[],
  goals: GoalConfig[],
  definitions: KpiDefinition[],
  periodKey: string
): EntityGoalProgress[] {
  const periodTrips = filterPeriodTripsByMonthKey(trips, periodKey);
  const tmvDef = getDefinitionByCode(definitions, 'TMV');
  const tmaDef = getDefinitionByCode(definitions, 'TMA');
  const tmcDef = getDefinitionByCode(definitions, 'TMC');
  const tmeDef = getDefinitionByCode(definitions, 'TME');

  return drivers.map((driver) => {
    const dTrips = periodTrips.filter((t) => t.driverId === driver.id);
    const goal = resolveApplicableGoal(goals, 'MOTORISTA', driver.id, periodKey);

    // KM: prefer validated/active mileage logs for driver in period, fallback to trip KM
    const driverMileage = mileageLogs.filter(
      (m) =>
        m.driverId === driver.id &&
        m.validationStatus !== 'DUPLICADO_IGNORADO' &&
        (periodKey === 'ALL' || periodKey === 'DEFAULT' || getMonthKey(m.date) === periodKey)
    );
    const kmFromLogs = driverMileage.reduce((acc, m) => acc + m.kmDriven, 0);
    const kmFromTrips = dTrips.reduce((acc, t) => acc + (computeTripMetrics(t).kmDriven ?? 0), 0);
    const kmTotal = driverMileage.length > 0 ? kmFromLogs : kmFromTrips;

    const mealExpenseTotal = Number(
      mealExpenses
        .filter(
          (m) =>
            m.driverId === driver.id &&
            (periodKey === 'ALL' || periodKey === 'DEFAULT' || getMonthKey(m.date) === periodKey)
        )
        .reduce((acc, m) => acc + m.amount, 0)
        .toFixed(2)
    );

    const tmvHours = aggregateKpi(dTrips, tmvDef).value;
    const tmaHours = aggregateKpi(dTrips, tmaDef).value;
    const tmcHours = aggregateKpi(dTrips, tmcDef).value;
    const tmeHours = aggregateKpi(dTrips, tmeDef).value;
    const scheduleCompliancePct = computeScheduleCompliancePct(dTrips);

    const metrics: GoalMetricEvaluation[] = [
      evaluateGoalMetric('trips', 'Viagens no Mês', 'count', 'HIGHER_IS_BETTER', goal?.targetTrips, dTrips.length),
      evaluateGoalMetric('km', 'KM Rodado', 'km', 'HIGHER_IS_BETTER', goal?.targetKm, kmTotal),
      evaluateGoalMetric('tmv', 'TMV (Viagem)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmvHours, tmvHours),
      evaluateGoalMetric('tma', 'TMA (Atendimento)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmaHours, tmaHours),
      evaluateGoalMetric('tmc', 'TMC (Carregamento)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmcHours, tmcHours),
      evaluateGoalMetric('tme', 'TME (Espera)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmeHours, tmeHours),
      evaluateGoalMetric('meals', 'Limite Refeições (R$)', 'currency', 'LOWER_IS_BETTER', goal?.maxMealExpense, mealExpenseTotal),
    ];

    const configured = metrics.filter((m) => m.status !== 'SEM_META' && m.attainmentPct !== null);
    const overallAttainmentPct =
      configured.length > 0
        ? Number(
            (
              configured.reduce((acc, m) => acc + Math.min(100, m.attainmentPct ?? 0), 0) /
              configured.length
            ).toFixed(1)
          )
        : null;

    const overallStatus: GoalMetricStatus =
      overallAttainmentPct === null
        ? goal
          ? 'EM_ANDAMENTO'
          : 'SEM_META'
        : overallAttainmentPct >= 95
        ? 'ATINGIDA'
        : overallAttainmentPct >= 70
        ? 'EM_ANDAMENTO'
        : 'ABAIXO_META';

    return {
      scope: 'MOTORISTA',
      entityId: driver.id,
      entityCode: driver.code,
      entityName: driver.name,
      periodKey,
      goalConfig: goal,
      tripsCount: dTrips.length,
      kmTotal,
      tmvHours,
      tmaHours,
      tmcHours,
      tmeHours,
      mealExpenseTotal,
      scheduleCompliancePct,
      metrics,
      overallAttainmentPct,
      overallStatus,
    };
  });
}

export function computeFactoryGoalProgressRows(
  factories: Factory[],
  trips: Trip[],
  goals: GoalConfig[],
  definitions: KpiDefinition[],
  periodKey: string
): EntityGoalProgress[] {
  const periodTrips = filterPeriodTripsByMonthKey(trips, periodKey);
  const tmaDef = getDefinitionByCode(definitions, 'TMA');
  const tmcDef = getDefinitionByCode(definitions, 'TMC');
  const tmeDef = getDefinitionByCode(definitions, 'TME');

  return factories.map((factory) => {
    const fTrips = periodTrips.filter((t) => t.factoryId === factory.id);
    const goal = resolveApplicableGoal(goals, 'FABRICA', factory.id, periodKey);

    const kmTotal = fTrips.reduce((acc, t) => acc + (computeTripMetrics(t).kmDriven ?? 0), 0);
    const tmaHours = aggregateKpi(fTrips, tmaDef).value;
    const tmcHours = aggregateKpi(fTrips, tmcDef).value;
    const tmeHours = aggregateKpi(fTrips, tmeDef).value;
    const scheduleCompliancePct = computeScheduleCompliancePct(fTrips);

    const metrics: GoalMetricEvaluation[] = [
      evaluateGoalMetric('trips', 'Volume de Viagens', 'count', 'HIGHER_IS_BETTER', goal?.targetTrips, fTrips.length),
      evaluateGoalMetric('tma', 'TMA (Atendimento)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmaHours, tmaHours),
      evaluateGoalMetric('tmc', 'TMC (Carregamento)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmcHours, tmcHours),
      evaluateGoalMetric('tme', 'TME (Espera)', 'hours', 'LOWER_IS_BETTER', goal?.targetTmeHours, tmeHours),
      evaluateGoalMetric(
        'compliance',
        'Cumprimento Agendamento (%)',
        'pct',
        'HIGHER_IS_BETTER',
        goal?.targetScheduleCompliancePct,
        scheduleCompliancePct
      ),
    ];

    const configured = metrics.filter((m) => m.status !== 'SEM_META' && m.attainmentPct !== null);
    const overallAttainmentPct =
      configured.length > 0
        ? Number(
            (
              configured.reduce((acc, m) => acc + Math.min(100, m.attainmentPct ?? 0), 0) /
              configured.length
            ).toFixed(1)
          )
        : null;

    const overallStatus: GoalMetricStatus =
      overallAttainmentPct === null
        ? goal
          ? 'EM_ANDAMENTO'
          : 'SEM_META'
        : overallAttainmentPct >= 95
        ? 'ATINGIDA'
        : overallAttainmentPct >= 70
        ? 'EM_ANDAMENTO'
        : 'ABAIXO_META';

    return {
      scope: 'FABRICA',
      entityId: factory.id,
      entityCode: factory.code,
      entityName: factory.name,
      periodKey,
      goalConfig: goal,
      tripsCount: fTrips.length,
      kmTotal,
      tmvHours: null,
      tmaHours,
      tmcHours,
      tmeHours,
      mealExpenseTotal: 0,
      scheduleCompliancePct,
      metrics,
      overallAttainmentPct,
      overallStatus,
    };
  });
}

export interface GoalMonthlyEvolutionPoint {
  monthKey: string;
  label: string;
  tripsTarget: number | null;
  tripsActual: number;
  kmTarget: number | null;
  kmActual: number;
  avgAttainmentPct: number | null;
}

export function computeGoalMonthlyEvolution(
  drivers: Driver[],
  trips: Trip[],
  mileageLogs: MileageRecord[],
  mealExpenses: MealRecord[],
  goals: GoalConfig[],
  definitions: KpiDefinition[],
  monthsBack = 6,
  referenceDate = new Date()
): GoalMonthlyEvolutionPoint[] {
  const points: GoalMonthlyEvolutionPoint[] = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    const dt = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
    const monthKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const rows = computeDriverGoalProgressRows(
      drivers,
      trips,
      mileageLogs,
      mealExpenses,
      goals,
      definitions,
      monthKey
    );

    const tripsActual = rows.reduce((acc, r) => acc + r.tripsCount, 0);
    const kmActual = rows.reduce((acc, r) => acc + r.kmTotal, 0);
    const targetsTrips = rows
      .map((r) => r.goalConfig?.targetTrips)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    const targetsKm = rows
      .map((r) => r.goalConfig?.targetKm)
      .filter((v): v is number => typeof v === 'number' && v > 0);
    const attainments = rows
      .map((r) => r.overallAttainmentPct)
      .filter((v): v is number => typeof v === 'number');

    points.push({
      monthKey,
      label: formatMonthLabel(monthKey),
      tripsTarget: targetsTrips.length > 0 ? targetsTrips.reduce((a, b) => a + b, 0) : null,
      tripsActual,
      kmTarget: targetsKm.length > 0 ? targetsKm.reduce((a, b) => a + b, 0) : null,
      kmActual,
      avgAttainmentPct:
        attainments.length > 0
          ? Number((attainments.reduce((a, b) => a + b, 0) / attainments.length).toFixed(1))
          : null,
    });
  }
  return points;
}

// ============================================================================
// 4. CENTRAL DE IMPORTAÇÃO (EXCEL / CSV): MAPEAMENTO E VALIDAÇÃO
// ============================================================================

export interface ImportFieldSpec {
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}

export const IMPORT_FIELD_SPECS: Record<ImportDataType, ImportFieldSpec[]> = {
  TRIPS: [
    { key: 'orderNumber', label: 'Nº Pedido / Viagem', required: true, aliases: ['pedido', 'numero do pedido', 'n pedido', 'viagem', 'tripnumber', 'id viagem', 'ordem'] },
    { key: 'driverRef', label: 'Motorista (Matrícula ou Nome)', required: true, aliases: ['motorista', 'matricula', 'codigo motorista', 'condutor', 'driver'] },
    { key: 'factoryRef', label: 'Fábrica (Código ou Nome)', required: true, aliases: ['fabrica', 'destino', 'unidade', 'factory', 'codigo fabrica'] },
    { key: 'vehicleRef', label: 'Veículo (Placa)', required: true, aliases: ['placa', 'veiculo', 'caminhao', 'vehicle', 'plate'] },
    { key: 'departureDate', label: 'Data do Agendamento / Saída', required: true, aliases: ['data do agendamento', 'data agendamento', 'agendamento', 'data', 'data saida', 'data puxada', 'puxada', 'saida', 'departuredate'] },
    { key: 'status', label: 'Status (opcional)', required: false, aliases: ['status', 'situacao'] },
    { key: 'arrivalDate', label: 'Chegada Fábrica', required: false, aliases: ['chegada fabrica', 'chegada', 'arrivaldate'] },
    { key: 'factoryDepartureDate', label: 'Saída Fábrica', required: false, aliases: ['saida fabrica', 'factorydeparturedate'] },
    { key: 'returnDate', label: 'Retorno Revenda', required: false, aliases: ['retorno', 'chegada revenda', 'returndate', 'fim'] },
    { key: 'startKm', label: 'KM Inicial', required: false, aliases: ['km inicial', 'hodometro inicial', 'startkm'] },
    { key: 'endKm', label: 'KM Final', required: false, aliases: ['km final', 'hodometro final', 'endkm'] },
    { key: 'kmDriven', label: 'KM Rodado', required: false, aliases: ['km', 'km rodado', 'quilometragem', 'kmdriven'] },
    { key: 'notes', label: 'Observações', required: false, aliases: ['observacao', 'observacoes', 'obs', 'notes'] },
  ],
  MOVEMENTS: [
    { key: 'orderNumber', label: 'Nº Pedido / Viagem', required: true, aliases: ['pedido', 'viagem', 'tripnumber', 'numero do pedido'] },
    { key: 'departureDate', label: 'Saída Revenda', required: false, aliases: ['saida revenda', 'saida', 'departuredate'] },
    { key: 'arrivalDate', label: 'Chegada Fábrica', required: false, aliases: ['chegada fabrica', 'arrivaldate'] },
    { key: 'unloadingStartDate', label: 'Entrada Carregamento', required: false, aliases: ['entrada carregamento', 'inicio carregamento', 'unloadingstartdate'] },
    { key: 'factoryDepartureDate', label: 'Saída da Fábrica', required: false, aliases: ['saida fabrica', 'saida da fabrica', 'saida carregamento', 'saida do carregamento', 'factorydeparturedate'] },
    { key: 'returnDate', label: 'Chegada Revenda', required: false, aliases: ['chegada revenda', 'retorno', 'returndate'] },
    { key: 'status', label: 'Status Resultante', required: false, aliases: ['status', 'etapa'] },
  ],
  MILEAGE: [
    { key: 'vehicleRef', label: 'Veículo (Placa)', required: true, aliases: ['placa', 'veiculo', 'plate'] },
    { key: 'date', label: 'Data', required: true, aliases: ['data', 'date', 'dia'] },
    { key: 'startKm', label: 'KM Inicial', required: true, aliases: ['km inicial', 'hodometro inicial', 'startkm', 'inicial'] },
    { key: 'endKm', label: 'KM Final', required: true, aliases: ['km final', 'hodometro final', 'endkm', 'final'] },
    { key: 'driverRef', label: 'Motorista (opcional)', required: false, aliases: ['motorista', 'matricula', 'driver'] },
    { key: 'tripNumber', label: 'Nº Pedido / Viagem (opcional)', required: false, aliases: ['pedido', 'viagem', 'tripnumber'] },
    { key: 'notes', label: 'Observações', required: false, aliases: ['obs', 'observacao', 'notes'] },
  ],
  MEALS: [
    { key: 'driverRef', label: 'Motorista (Matrícula ou Nome)', required: true, aliases: ['motorista', 'matricula', 'driver'] },
    { key: 'date', label: 'Data', required: true, aliases: ['data', 'date', 'dia'] },
    { key: 'mealType', label: 'Tipo Refeição', required: true, aliases: ['tipo', 'refeicao', 'tipo refeicao', 'mealtype'] },
    { key: 'amount', label: 'Valor (R$)', required: true, aliases: ['valor', 'gasto', 'custo', 'amount', 'total'] },
    { key: 'tripNumber', label: 'Nº Pedido / Viagem (opcional)', required: false, aliases: ['pedido', 'viagem', 'tripnumber'] },
    { key: 'location', label: 'Local / Estabelecimento', required: false, aliases: ['local', 'cidade', 'restaurante', 'location'] },
    { key: 'notes', label: 'Observações', required: false, aliases: ['obs', 'observacao', 'notes'] },
  ],
  PRODUCTIVITY: [
    { key: 'driverRef', label: 'Motorista (Matrícula ou Nome)', required: true, aliases: ['motorista', 'matricula', 'driver'] },
    { key: 'periodKey', label: 'Competência (AAAA-MM)', required: true, aliases: ['mes', 'competencia', 'periodo', 'periodkey'] },
    { key: 'targetTrips', label: 'Meta Viagens', required: false, aliases: ['meta viagens', 'viagens meta', 'targettrips'] },
    { key: 'targetKm', label: 'Meta KM', required: false, aliases: ['meta km', 'targetkm'] },
    { key: 'maxMealExpense', label: 'Limite Refeições (R$)', required: false, aliases: ['limite refeicao', 'meta refeicao', 'maxmealexpense'] },
    { key: 'notes', label: 'Observações', required: false, aliases: ['obs', 'observacao', 'notes'] },
  ],
};

function normalizeHeaderToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function autoMapColumns(headers: string[], importType: ImportDataType): Record<string, string> {
  const specs = IMPORT_FIELD_SPECS[importType];
  const mapping: Record<string, string> = {};
  const usedHeaders = new Set<string>();

  for (const spec of specs) {
    const match = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = normalizeHeaderToken(h);
      if (!norm) return false;
      return spec.aliases.some((alias) => norm === alias || norm.includes(alias));
    });
    if (match) {
      mapping[spec.key] = match;
      usedHeaders.add(match);
    }
  }
  return mapping;
}

export function parseBrNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim().replace(/R\$\s*/gi, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  // Support 1.234,56 or 1234,56 or 1234.56
  if (cleaned.includes(',') && cleaned.includes('.')) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    cleaned = cleaned.replace(',', '.');
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function normalizeImportDate(raw: unknown): string | null {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000 && raw < 70000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const ms = utcDays * 86_400_000 + Math.round((raw - Math.floor(raw)) * 86_400_000);
    const dt = new Date(ms);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // DD/MM/YYYY [HH:mm[:ss]]
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (brMatch) {
    const [, dd, mm, yyyy, hh, min, sec] = brMatch;
    if (hh && min) {
      return `${yyyy}-${mm}-${dd}T${hh}:${min}:${sec ?? '00'}`;
    }
    return `${yyyy}-${mm}-${dd}`;
  }

  // ISO / YYYY-MM-DD
  const parsed = parseDateSafe(trimmed);
  if (parsed) {
    return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : parsed.toISOString();
  }
  return null;
}

export function normalizeMealType(raw: unknown): MealType {
  const token = normalizeHeaderToken(String(raw ?? ''));
  if (token.includes('cafe') || token.includes('manha')) return 'CAFE';
  if (token.includes('almoc')) return 'ALMOCO';
  if (token.includes('jant')) return 'JANTAR';
  if (token.includes('lanch')) return 'LANCHE';
  if (token.includes('pernoit') || token.includes('diaria') || token.includes('hotel')) return 'PERNOITE';
  return 'OUTROS';
}

export function findDriverMatch(ref: string, drivers: Driver[]): Driver | undefined {
  const token = normalizeHeaderToken(ref);
  if (!token) return undefined;
  return (
    drivers.find((d) => normalizeHeaderToken(d.code) === token) ??
    drivers.find((d) => normalizeHeaderToken(d.name) === token) ??
    drivers.find((d) => normalizeHeaderToken(d.name).includes(token))
  );
}

export function findFactoryMatch(ref: string, factories: Factory[]): Factory | undefined {
  const token = normalizeHeaderToken(ref);
  if (!token) return undefined;
  return (
    factories.find((f) => normalizeHeaderToken(f.code) === token) ??
    factories.find((f) => normalizeHeaderToken(f.name) === token) ??
    factories.find((f) => normalizeHeaderToken(f.name).includes(token))
  );
}

export function findVehicleMatch(ref: string, vehicles: Vehicle[]): Vehicle | undefined {
  const plateClean = ref.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!plateClean) return undefined;
  return vehicles.find((v) => v.plate.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() === plateClean);
}

export type ImportRowActionStatus =
  | 'READY_INSERT'
  | 'READY_UPDATE'
  | 'SKIP_DUPLICATE'
  | 'PROTECTED_REALTIME'
  | 'ERROR';

export interface ImportRowPreview {
  rowIndex: number;
  status: ImportRowActionStatus;
  message: string;
  mappedValues: Record<string, string>;
}

export interface ImportPreviewReport {
  importType: ImportDataType;
  totalRows: number;
  readyInsertCount: number;
  readyUpdateCount: number;
  duplicateCount: number;
  protectedRealtimeCount: number;
  errorCount: number;
  rows: ImportRowPreview[];
}

export function validateAndPreviewImportRows(params: {
  importType: ImportDataType;
  rawRows: Array<Record<string, unknown>>;
  mapping: Record<string, string>;
  drivers: Driver[];
  factories: Factory[];
  vehicles: Vehicle[];
  trips: Trip[];
  mileageLogs: MileageRecord[];
  mealExpenses: MealRecord[];
  allowOverwriteRealtime?: boolean;
}): ImportPreviewReport {
  const {
    importType,
    rawRows,
    mapping,
    drivers,
    factories,
    vehicles,
    trips,
    mileageLogs,
    mealExpenses,
    allowOverwriteRealtime = false,
  } = params;

  const previewRows: ImportRowPreview[] = [];
  const seenKeysInBatch = new Set<string>();

  let readyInsertCount = 0;
  let readyUpdateCount = 0;
  let duplicateCount = 0;
  let protectedRealtimeCount = 0;
  let errorCount = 0;

  rawRows.forEach((rawRow, idx) => {
    const mappedValues: Record<string, string> = {};
    for (const spec of IMPORT_FIELD_SPECS[importType]) {
      const colName = mapping[spec.key];
      const val = colName ? rawRow[colName] : undefined;
      mappedValues[spec.key] = val !== undefined && val !== null ? String(val).trim() : '';
    }

    const pushRow = (status: ImportRowActionStatus, message: string) => {
      if (status === 'READY_INSERT') readyInsertCount += 1;
      else if (status === 'READY_UPDATE') readyUpdateCount += 1;
      else if (status === 'SKIP_DUPLICATE') duplicateCount += 1;
      else if (status === 'PROTECTED_REALTIME') protectedRealtimeCount += 1;
      else errorCount += 1;
      previewRows.push({ rowIndex: idx + 1, status, message, mappedValues });
    };

    if (importType === 'TRIPS') {
      const orderNum = mappedValues.orderNumber;
      const drv = findDriverMatch(mappedValues.driverRef, drivers);
      const fac = findFactoryMatch(mappedValues.factoryRef, factories);
      const veh = findVehicleMatch(mappedValues.vehicleRef, vehicles);
      const depDate = normalizeImportDate(mappedValues.departureDate);

      if (!orderNum) return pushRow('ERROR', 'Número do pedido/viagem obrigatório.');
      if (!drv) return pushRow('ERROR', `Motorista "${mappedValues.driverRef}" não encontrado.`);
      if (!fac) return pushRow('ERROR', `Fábrica "${mappedValues.factoryRef}" não encontrada.`);
      if (!veh) return pushRow('ERROR', `Placa "${mappedValues.vehicleRef}" não encontrada.`);
      if (!depDate) return pushRow('ERROR', `Data de saída inválida: "${mappedValues.departureDate}".`);

      const batchKey = `TRIP:${orderNum.toUpperCase()}`;
      if (seenKeysInBatch.has(batchKey)) {
        return pushRow('SKIP_DUPLICATE', `Pedido ${orderNum} duplicado dentro da própria planilha.`);
      }
      seenKeysInBatch.add(batchKey);

      const existingTrip = trips.find(
        (t) =>
          t.tripNumber.toUpperCase() === orderNum.toUpperCase() ||
          (t.orderNumbers ?? []).some((o) => o.toUpperCase() === orderNum.toUpperCase())
      );
      if (existingTrip) {
        if (existingTrip.dataOrigin === 'TEMPO_REAL' || (existingTrip.events?.length ?? 0) > 0) {
          if (!allowOverwriteRealtime) {
            return pushRow(
              'PROTECTED_REALTIME',
              `Pedido ${orderNum} possui registro em tempo real do motorista — protegido contra sobrescrita.`
            );
          }
          return pushRow('READY_UPDATE', `Atualização autorizada sobre viagem ${existingTrip.tripNumber}.`);
        }
        return pushRow('SKIP_DUPLICATE', `Pedido ${orderNum} já cadastrado na base.`);
      }

      const startKm = parseBrNumber(mappedValues.startKm);
      const endKm = parseBrNumber(mappedValues.endKm);
      if (startKm !== null && endKm !== null && endKm < startKm) {
        return pushRow('ERROR', `KM final (${endKm}) menor que KM inicial (${startKm}).`);
      }

      return pushRow('READY_INSERT', `Pronta para importar (${drv.name} → ${fac.code} • ${veh.plate}).`);
    }

    if (importType === 'MOVEMENTS') {
      const orderNum = mappedValues.orderNumber;
      if (!orderNum) return pushRow('ERROR', 'Número do pedido/viagem obrigatório.');
      const existingTrip = trips.find(
        (t) =>
          t.tripNumber.toUpperCase() === orderNum.toUpperCase() ||
          (t.orderNumbers ?? []).some((o) => o.toUpperCase() === orderNum.toUpperCase())
      );
      if (!existingTrip) {
        return pushRow('ERROR', `Viagem/Pedido "${orderNum}" não encontrado no banco.`);
      }
      if (existingTrip.dataOrigin === 'TEMPO_REAL' && !allowOverwriteRealtime) {
        return pushRow(
          'PROTECTED_REALTIME',
          `Viagem ${existingTrip.tripNumber} possui movimentações em tempo real — protegida contra sobrescrita.`
        );
      }
      return pushRow('READY_UPDATE', `Movimentações prontas para atualizar ${existingTrip.tripNumber}.`);
    }

    if (importType === 'MILEAGE') {
      const veh = findVehicleMatch(mappedValues.vehicleRef, vehicles);
      const dt = normalizeImportDate(mappedValues.date)?.slice(0, 10);
      const startKm = parseBrNumber(mappedValues.startKm);
      const endKm = parseBrNumber(mappedValues.endKm);

      if (!veh) return pushRow('ERROR', `Placa "${mappedValues.vehicleRef}" não encontrada.`);
      if (!dt) return pushRow('ERROR', `Data inválida: "${mappedValues.date}".`);
      if (startKm === null || endKm === null || startKm < 0 || endKm < startKm) {
        return pushRow('ERROR', `Hodômetro inválido (${mappedValues.startKm} → ${mappedValues.endKm}).`);
      }

      const kmDriven = Math.round(endKm - startKm);
      const batchKey = `KM:${veh.id}:${dt}:${Math.round(startKm)}:${Math.round(endKm)}`;
      if (seenKeysInBatch.has(batchKey)) {
        return pushRow('SKIP_DUPLICATE', 'Lançamento repetido nesta planilha.');
      }
      seenKeysInBatch.add(batchKey);

      const linkedTrip = mappedValues.tripNumber
        ? trips.find((t) => t.tripNumber.toUpperCase() === mappedValues.tripNumber.toUpperCase())
        : undefined;

      const conflict = detectMileageConflictsAndDuplicates(
        {
          vehicleId: veh.id,
          tripId: linkedTrip?.id,
          date: dt,
          startKm,
          endKm,
          kmDriven,
          originSource: 'IMPORTACAO',
        },
        mileageLogs
      );

      if (conflict.isExactDuplicate) {
        return pushRow('SKIP_DUPLICATE', conflict.reason || 'Duplicidade já registrada.');
      }
      if (conflict.isDivergent) {
        return pushRow('READY_INSERT', `Importará para conferência (DIVERGÊNCIA: ${conflict.reason})`);
      }
      return pushRow('READY_INSERT', `Pronto para importar (${veh.plate} • ${kmDriven} km em ${dt}).`);
    }

    if (importType === 'MEALS') {
      const drv = findDriverMatch(mappedValues.driverRef, drivers);
      const dt = normalizeImportDate(mappedValues.date)?.slice(0, 10);
      const amount = parseBrNumber(mappedValues.amount);
      const mealType = normalizeMealType(mappedValues.mealType);

      if (!drv) return pushRow('ERROR', `Motorista "${mappedValues.driverRef}" não encontrado.`);
      if (!dt) return pushRow('ERROR', `Data inválida: "${mappedValues.date}".`);
      if (amount === null || amount < 0) return pushRow('ERROR', `Valor inválido: "${mappedValues.amount}".`);

      const batchKey = `MEAL:${drv.id}:${dt}:${mealType}:${amount.toFixed(2)}`;
      if (seenKeysInBatch.has(batchKey)) {
        return pushRow('SKIP_DUPLICATE', 'Refeição repetida nesta planilha.');
      }
      seenKeysInBatch.add(batchKey);

      const existingMeal = mealExpenses.find(
        (m) =>
          m.driverId === drv.id &&
          m.date === dt &&
          m.mealType === mealType &&
          Math.abs(m.amount - amount) < 0.01
      );
      if (existingMeal) {
        return pushRow('SKIP_DUPLICATE', `Despesa idêntica já lançada para ${drv.name} em ${dt}.`);
      }

      return pushRow('READY_INSERT', `Pronta (${drv.name} • ${MEAL_TYPE_LABELS[mealType]} • R$ ${amount.toFixed(2)}).`);
    }

    // PRODUCTIVITY (Metas históricas por motorista/mês)
    const drv = findDriverMatch(mappedValues.driverRef, drivers);
    const periodKey = mappedValues.periodKey.trim();
    if (!drv) return pushRow('ERROR', `Motorista "${mappedValues.driverRef}" não encontrado.`);
    if (!/^\d{4}-\d{2}$/.test(periodKey) && periodKey !== 'DEFAULT') {
      return pushRow('ERROR', `Competência inválida (use AAAA-MM): "${periodKey}".`);
    }
    return pushRow('READY_INSERT', `Meta mensal pronta para ${drv.name} (${periodKey}).`);
  });

  return {
    importType,
    totalRows: rawRows.length,
    readyInsertCount,
    readyUpdateCount,
    duplicateCount,
    protectedRealtimeCount,
    errorCount,
    rows: previewRows,
  };
}

// ============================================================================
// 5. VISÃO EXECUTIVA & DETECÇÃO DE ATRASOS PARA DASHBOARD ADMINISTRATIVO
// ============================================================================

export function isTripDelayed(
  trip: Trip,
  nowMs = Date.now(),
  delayAlertHours = 24
): boolean {
  if (trip.status === 'CANCELADA') return false;
  if (trip.hasOccurrence && trip.occurrenceSummary?.toLowerCase().includes('atraso')) {
    return true;
  }
  if (trip.status === 'CONCLUIDA') return false;

  // Scheduled trip still awaiting start past scheduled date/time + 1h grace
  if (trip.status === 'PROGRAMADA' || trip.status === 'ASSUMIDA' || trip.status === 'AGUARDANDO_INICIO') {
    const sched = resolveTripSchedule(trip);
    const targetTime = sched.endTime || sched.startTime || '23:59';
    const schedStr =
      sched.dateKey ? `${sched.dateKey}T${targetTime}` : trip.agendamentoDateTime;
    const schedDt = parseDateSafe(schedStr);
    if (schedDt && nowMs - schedDt.getTime() > 60 * 60_000) {
      return true;
    }
  }

  // Active in-progress trip exceeding SLA hours since departure
  const depDt = parseDateSafe(trip.departureDate);
  if (depDt && nowMs - depDt.getTime() > delayAlertHours * 3_600_000) {
    return true;
  }

  return false;
}

export function filterTripsByStatusCategory(
  trips: Trip[],
  statusFilter: string
): Trip[] {
  if (!statusFilter || statusFilter === 'ALL') return trips;
  if (statusFilter === 'ACTIVE') {
    return trips.filter((t) => t.status !== 'CONCLUIDA' && t.status !== 'CANCELADA');
  }
  if (statusFilter === 'DELAYED') {
    return trips.filter((t) => isTripDelayed(t));
  }
  return trips.filter((t) => t.status === (statusFilter as TripStatus));
}

export interface ExecutiveOverviewSnapshot {
  totalTrips: number;
  inProgressTrips: number;
  completedTrips: number;
  delayedTrips: number;
  scheduledTrips: number;
  tmvHours: number | null;
  tmaHours: number | null;
  tmcHours: number | null;
  tmeHours: number | null;
  consolidatedKm: number;
  mealTotalSpent: number;
  mealCount: number;
  goalAttainmentPct: number | null;
}

export function computeExecutiveOverview(params: {
  trips: Trip[];
  drivers: Driver[];
  mileageLogs: MileageRecord[];
  mealExpenses: MealRecord[];
  goals: GoalConfig[];
  definitions: KpiDefinition[];
  period: PeriodFilter;
  delayAlertHours?: number;
  referenceDate?: Date;
}): ExecutiveOverviewSnapshot {
  const {
    trips,
    drivers,
    mileageLogs,
    mealExpenses,
    goals,
    definitions,
    period,
    delayAlertHours = 24,
    referenceDate = new Date(),
  } = params;

  const periodTrips = filterTripsByPeriod(trips, period, referenceDate, false);
  const nowMs = referenceDate.getTime();

  const inProgressTrips = periodTrips.filter(
    (t) =>
      t.status !== 'CONCLUIDA' &&
      t.status !== 'CANCELADA' &&
      t.status !== 'PROGRAMADA' &&
      t.status !== 'AGUARDANDO_INICIO'
  ).length;
  const scheduledTrips = periodTrips.filter(
    (t) => t.status === 'PROGRAMADA' || t.status === 'AGUARDANDO_INICIO'
  ).length;
  const completedTrips = periodTrips.filter((t) => t.status === 'CONCLUIDA').length;
  const delayedTrips = periodTrips.filter((t) => isTripDelayed(t, nowMs, delayAlertHours)).length;

  const tmvHours = aggregateKpi(periodTrips, getDefinitionByCode(definitions, 'TMV')).value;
  const tmaHours = aggregateKpi(periodTrips, getDefinitionByCode(definitions, 'TMA')).value;
  const tmcHours = aggregateKpi(periodTrips, getDefinitionByCode(definitions, 'TMC')).value;
  const tmeHours = aggregateKpi(periodTrips, getDefinitionByCode(definitions, 'TME')).value;

  const currentMonthKey = `${referenceDate.getFullYear()}-${String(referenceDate.getMonth() + 1).padStart(2, '0')}`;
  const tripIdsSet = new Set(periodTrips.map((t) => t.id));
  const periodRange = getPeriodRange(period, referenceDate);

  // Filter mileage logs overlapping period trips or within the selected period range
  const activeLogs = mileageLogs.filter(
    (m) =>
      m.validationStatus !== 'DUPLICADO_IGNORADO' &&
      ((m.tripId && tripIdsSet.has(m.tripId)) || isDateInRange(m.date, periodRange))
  );
  const mileageSummary = summarizeMileage(activeLogs);
  const realizedPeriodTrips = periodTrips.filter(isTripRealized);
  const tripKmSum = realizedPeriodTrips.reduce((acc, t) => acc + (computeTripMetrics(t).kmDriven ?? 0), 0);
  const consolidatedKm = Math.max(mileageSummary.effectiveTotalKm, tripKmSum);

  const relevantMeals = mealExpenses.filter(
    (m) => (m.tripId && tripIdsSet.has(m.tripId)) || isDateInRange(m.date, periodRange)
  );
  const mealTotalSpent = Number(
    relevantMeals.reduce((acc, m) => acc + m.amount, 0).toFixed(2)
  );

  const driverGoals = computeDriverGoalProgressRows(
    drivers,
    trips,
    mileageLogs,
    mealExpenses,
    goals,
    definitions,
    currentMonthKey
  );
  const configuredAttainments = driverGoals
    .map((g) => g.overallAttainmentPct)
    .filter((v): v is number => v !== null);
  const goalAttainmentPct =
    configuredAttainments.length > 0
      ? Number(
          (configuredAttainments.reduce((a, b) => a + b, 0) / configuredAttainments.length).toFixed(1)
        )
      : null;

  return {
    totalTrips: periodTrips.length,
    inProgressTrips,
    completedTrips,
    delayedTrips,
    scheduledTrips,
    tmvHours,
    tmaHours,
    tmcHours,
    tmeHours,
    consolidatedKm,
    mealTotalSpent,
    mealCount: relevantMeals.length,
    goalAttainmentPct,
  };
}
