import type {
  Driver,
  Factory,
  KpiCode,
  KpiDefinition,
  KpiPolarity,
  PeriodFilter,
  Trip,
  TripEventKey,
  TripRequiredFieldKey,
  Vehicle,
} from '../types.ts';
import {
  computeTripMetrics,
  endOfDay,
  filterRealizedTripsByPeriod,
  formatMonthLabel,
  getMonthKey,
  getPeriodRange,
  INSUFFICIENT_DATA_LABEL,
  isTripRealized,
  parseDateSafe,
  startOfDay,
} from './analytics.ts';

export const TRIP_EVENT_LABELS: Record<TripEventKey, string> = {
  departureDate: 'Saída da base',
  arrivalDate: 'Chegada à fábrica',
  waitStartDate: 'Início da espera',
  unloadingStartDate: 'Início da descarga',
  unloadingEndDate: 'Fim da descarga',
  factoryDepartureDate: 'Saída da fábrica',
  returnDate: 'Retorno à base',
  endDate: 'Encerramento da viagem',
};

export const REQUIRED_FIELD_LABELS: Record<TripRequiredFieldKey, string> = {
  waitStartDate: 'Data/hora de início da espera',
  unloadingStartDate: 'Data/hora de início da descarga',
  unloadingEndDate: 'Data/hora de fim da descarga',
  factoryDepartureDate: 'Data/hora de saída da fábrica',
  returnDate: 'Data/hora de retorno',
  kmDriven: 'Quilometragem (KM inicial/final ou KM percorridos)',
};

export interface KpiGlobalFilter {
  period: PeriodFilter;
  monthKey: string; // 'ALL' or 'YYYY-MM'
  year: string;     // 'ALL' or 'YYYY'
  factoryId: string; // 'ALL' or factory.id
  driverId: string;  // 'ALL' or driver.id
  vehicleId: string; // 'ALL' or vehicle.id
}

export const DEFAULT_KPI_GLOBAL_FILTER: KpiGlobalFilter = {
  period: { preset: 'thisMonth' },
  monthKey: 'ALL',
  year: 'ALL',
  factoryId: 'ALL',
  driverId: 'ALL',
  vehicleId: 'ALL',
};

export interface KpiAggregateResult {
  code: KpiCode;
  value: number | null;
  avgPerTrip: number | null;
  totalTrips: number;
  consideredCount: number;
  incompleteCount: number;
}

export type KpiEvaluation = 'MELHORA' | 'PIORA' | 'ESTABILIDADE' | 'NEUTRO';
export type TrendDirection = 'UP' | 'DOWN' | 'FLAT';

export interface KpiDeltaSummary {
  currentValue: number | null;
  previousValue: number | null;
  deltaValue: number | null;
  deltaPct: number | null;
  trendDirection: TrendDirection | null;
  evaluation: KpiEvaluation | null;
}

export interface KpiCardSnapshot {
  definition: KpiDefinition;
  current: KpiAggregateResult;
  previous: KpiAggregateResult | null;
  delta: KpiDeltaSummary;
  previousPeriodLabel: string;
  sparkline: Array<{ monthKey: string; label: string; value: number | null; consideredCount: number }>;
}

export interface KpiMonthlyPoint {
  monthKey: string;
  label: string;
  tripsCount: number;
  TMA: KpiAggregateResult;
  TMV: KpiAggregateResult;
  TMC: KpiAggregateResult;
  TME: KpiAggregateResult;
  KM: KpiAggregateResult;
}

export interface FactoryKpiRow {
  factory: Factory;
  tripsCount: number;
  avgKmPerTrip: number | null;
  TMA: KpiAggregateResult;
  TMV: KpiAggregateResult;
  TMC: KpiAggregateResult;
  TME: KpiAggregateResult;
  KM: KpiAggregateResult;
  monthlySeries: KpiMonthlyPoint[];
}

export interface DriverKpiRow {
  driver: Driver;
  tripsCount: number;
  avgKmPerTrip: number | null;
  TMA: KpiAggregateResult;
  TMV: KpiAggregateResult;
  TMC: KpiAggregateResult;
  TME: KpiAggregateResult;
  KM: KpiAggregateResult;
  tripsByFactory: Array<{ factoryId: string; code: string; name: string; uf: string; count: number }>;
  monthlySeries: KpiMonthlyPoint[];
}

export interface VehicleKpiRow {
  vehicle: Vehicle;
  tripsCount: number;
  avgKmPerTrip: number | null;
  TMA: KpiAggregateResult;
  TMV: KpiAggregateResult;
  TMC: KpiAggregateResult;
  TME: KpiAggregateResult;
  KM: KpiAggregateResult;
  factoriesServed: Array<{ factoryId: string; code: string; name: string; uf: string; count: number }>;
  driversUsed: Array<{ driverId: string; code: string; name: string; count: number }>;
  monthlySeries: KpiMonthlyPoint[];
}

export interface WaitHotspot {
  factoryId: string;
  code: string;
  name: string;
  uf: string;
  avgWaitHours: number;
  consideredCount: number;
  totalTrips: number;
}

export type RankingMetricKey = 'VIAGENS' | KpiCode;

export interface DynamicRankingRow {
  rank: number;
  driver: Driver;
  tripsCount: number;
  consideredCount: number;
  incompleteCount: number;
  value: number | null;
  meetsThreshold: boolean;
}

export interface KpiPeriodComparisonMetric {
  code: KpiCode | 'VIAGENS';
  label: string;
  unit: 'hours' | 'km' | 'count';
  polarity: KpiPolarity;
  current: KpiAggregateResult;
  previous: KpiAggregateResult;
  delta: KpiDeltaSummary;
}

export interface KpiPeriodComparisonReport {
  periodALabel: string;
  periodBLabel: string;
  tripsA: number;
  tripsB: number;
  metrics: KpiPeriodComparisonMetric[];
}

export function getTripEventTimestamp(trip: Trip, key: TripEventKey): string | undefined {
  if (key === 'waitStartDate') {
    return trip.waitStartDate || trip.arrivalDate;
  }
  if (key === 'unloadingStartDate') {
    return trip.unloadingStartDate || trip.unloadingDate;
  }
  if (key === 'factoryDepartureDate') {
    return trip.factoryDepartureDate || trip.unloadingEndDate;
  }
  return trip[key];
}

export function formatKpiHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return INSUFFICIENT_DATA_LABEL;
  const totalMinutes = Math.round(hours * 60);
  const wholeHours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${String(wholeHours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}min`;
}

export function formatKpiValue(value: number | null, unit: 'hours' | 'km' | 'count'): string {
  if (value === null || !Number.isFinite(value)) return INSUFFICIENT_DATA_LABEL;
  if (unit === 'hours') return formatKpiHours(value);
  if (unit === 'km') return `${Math.round(value).toLocaleString('pt-BR')} km`;
  return `${Math.round(value).toLocaleString('pt-BR')}`;
}

export function evaluateTripKpiValue(trip: Trip, def: KpiDefinition): number | null {
  if (def.calculationMode === 'EVENT_DIFF_AVG') {
    if (!def.startEvent || !def.endEvent) return null;
    const startRaw = getTripEventTimestamp(trip, def.startEvent);
    const endRaw = getTripEventTimestamp(trip, def.endEvent);
    const startDt = parseDateSafe(startRaw);
    const endDt = parseDateSafe(endRaw);
    if (!startDt || !endDt) return null;
    const diffMs = endDt.getTime() - startDt.getTime();
    if (diffMs < 0) return null;
    return Number((diffMs / 3_600_000).toFixed(4));
  }

  const metrics = computeTripMetrics(trip);
  return metrics.kmDriven;
}

export function aggregateKpi(trips: Trip[], def: KpiDefinition): KpiAggregateResult {
  const validTrips = trips.filter(isTripRealized);
  const values: number[] = [];

  for (const trip of validTrips) {
    const val = evaluateTripKpiValue(trip, def);
    if (val !== null && Number.isFinite(val)) {
      values.push(val);
    }
  }

  const consideredCount = values.length;
  const incompleteCount = validTrips.length - consideredCount;

  if (consideredCount === 0) {
    return {
      code: def.code,
      value: null,
      avgPerTrip: null,
      totalTrips: validTrips.length,
      consideredCount: 0,
      incompleteCount,
    };
  }

  const sum = values.reduce((acc, v) => acc + v, 0);
  const avg = Number((sum / consideredCount).toFixed(2));

  if (def.calculationMode === 'KM_SUM') {
    return {
      code: def.code,
      value: Math.round(sum),
      avgPerTrip: Math.round(avg),
      totalTrips: validTrips.length,
      consideredCount,
      incompleteCount,
    };
  }

  return {
    code: def.code,
    value: avg,
    avgPerTrip: avg,
    totalTrips: validTrips.length,
    consideredCount,
    incompleteCount,
  };
}

export function filterTripsByEntity(
  trips: Trip[],
  filter: Pick<KpiGlobalFilter, 'factoryId' | 'driverId' | 'vehicleId'>
): Trip[] {
  return trips.filter((t) => {
    if (!isTripRealized(t)) return false;
    if (filter.factoryId !== 'ALL' && t.factoryId !== filter.factoryId) return false;
    if (filter.driverId !== 'ALL' && t.driverId !== filter.driverId) return false;
    if (filter.vehicleId !== 'ALL' && t.vehicleId !== filter.vehicleId) return false;
    return true;
  });
}

export function filterTripsForKpis(
  trips: Trip[],
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): Trip[] {
  const entityFiltered = filterTripsByEntity(trips, filter);
  const periodFiltered = filterRealizedTripsByPeriod(entityFiltered, filter.period, referenceDate);

  return periodFiltered.filter((trip) => {
    if (filter.year !== 'ALL') {
      const dt = parseDateSafe(trip.departureDate);
      if (!dt || String(dt.getFullYear()) !== filter.year) return false;
    }
    if (filter.monthKey !== 'ALL') {
      const mKey = getMonthKey(trip.departureDate);
      if (mKey !== filter.monthKey) return false;
    }
    return true;
  });
}

function toIsoDate(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function derivePreviousGlobalFilter(
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): { filter: KpiGlobalFilter; label: string } | null {
  if (filter.monthKey !== 'ALL') {
    const [y, m] = filter.monthKey.split('-').map(Number);
    if (y && m) {
      const prevDt = new Date(y, m - 2, 1);
      const prevKey = `${prevDt.getFullYear()}-${String(prevDt.getMonth() + 1).padStart(2, '0')}`;
      return {
        filter: {
          ...filter,
          period: { preset: 'all' },
          year: 'ALL',
          monthKey: prevKey,
        },
        label: formatMonthLabel(prevKey),
      };
    }
  }

  if (filter.year !== 'ALL') {
    const prevYear = String(Number(filter.year) - 1);
    return {
      filter: {
        ...filter,
        period: { preset: 'all' },
        year: prevYear,
        monthKey: 'ALL',
      },
      label: prevYear,
    };
  }

  const ref = new Date(referenceDate);
  const preset = filter.period.preset;

  if (preset === 'all') return null;

  if (preset === 'thisMonth') {
    return {
      filter: { ...filter, period: { preset: 'lastMonth' } },
      label: 'mês anterior',
    };
  }
  if (preset === 'lastMonth') {
    const dt = new Date(ref.getFullYear(), ref.getMonth() - 2, 1);
    const start = new Date(dt.getFullYear(), dt.getMonth(), 1);
    const end = new Date(dt.getFullYear(), dt.getMonth() + 1, 0);
    return {
      filter: {
        ...filter,
        period: { preset: 'custom', startDate: toIsoDate(start), endDate: toIsoDate(end) },
      },
      label: formatMonthLabel(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`),
    };
  }
  if (preset === 'thisYear') {
    return {
      filter: { ...filter, period: { preset: 'lastYear' } },
      label: String(ref.getFullYear() - 1),
    };
  }
  if (preset === 'lastYear') {
    const y = ref.getFullYear() - 2;
    return {
      filter: {
        ...filter,
        period: { preset: 'custom', startDate: `${y}-01-01`, endDate: `${y}-12-31` },
      },
      label: String(y),
    };
  }

  const range = getPeriodRange(filter.period, ref);
  if (range.start && range.end) {
    const spanMs = Math.max(86_400_000, endOfDay(range.end).getTime() - startOfDay(range.start).getTime() + 1);
    const prevEnd = new Date(startOfDay(range.start).getTime() - 1);
    const prevStart = new Date(prevEnd.getTime() - spanMs + 1);
    return {
      filter: {
        ...filter,
        period: { preset: 'custom', startDate: toIsoDate(prevStart), endDate: toIsoDate(prevEnd) },
      },
      label: 'período anterior',
    };
  }

  return null;
}

export function evaluateKpiDelta(
  currentValue: number | null,
  previousValue: number | null,
  polarity: KpiPolarity
): KpiDeltaSummary {
  if (currentValue === null || previousValue === null) {
    return {
      currentValue,
      previousValue,
      deltaValue: null,
      deltaPct: null,
      trendDirection: null,
      evaluation: null,
    };
  }

  const deltaValue = Number((currentValue - previousValue).toFixed(2));
  const deltaPct =
    previousValue > 0
      ? Number((((currentValue - previousValue) / previousValue) * 100).toFixed(1))
      : currentValue > 0
      ? 100
      : 0;

  const trendDirection: TrendDirection =
    Math.abs(deltaPct) < 0.05 ? 'FLAT' : deltaValue > 0 ? 'UP' : 'DOWN';

  let evaluation: KpiEvaluation;
  if (polarity === 'NEUTRAL') {
    evaluation = Math.abs(deltaPct) <= 2 ? 'ESTABILIDADE' : 'NEUTRO';
  } else if (Math.abs(deltaPct) <= 2) {
    evaluation = 'ESTABILIDADE';
  } else if (polarity === 'LOWER_IS_BETTER') {
    evaluation = deltaValue < 0 ? 'MELHORA' : 'PIORA';
  } else {
    evaluation = deltaValue > 0 ? 'MELHORA' : 'PIORA';
  }

  return {
    currentValue,
    previousValue,
    deltaValue,
    deltaPct,
    trendDirection,
    evaluation,
  };
}

export function getDefinitionByCode(definitions: KpiDefinition[], code: KpiCode): KpiDefinition {
  const found = definitions.find((d) => d.code === code);
  if (found) {
    if (found.code === 'TMC' && (found.name === 'Tempo Médio de Ciclo' || found.formulaLabel?.includes('Chegada à Revenda'))) {
      return {
        ...found,
        name: 'Tempo Médio de Carregamento',
        description: 'Tempo médio utilizado no carregamento (entre a entrada no carregamento e a saída da fábrica).',
        formulaLabel: 'Média de (Saída da Fábrica − Entrada no Carregamento)',
        startEvent: 'unloadingStartDate',
        endEvent: 'factoryDepartureDate',
      };
    }
    return found;
  }
  return {
    code,
    name: code === 'TMC' ? 'Tempo Médio de Carregamento' : code,
    acronym: code,
    description: '',
    formulaLabel: '',
    calculationMode: code === 'KM' ? 'KM_SUM' : 'EVENT_DIFF_AVG',
    unit: code === 'KM' ? 'km' : 'hours',
    polarity: code === 'KM' ? 'NEUTRAL' : 'LOWER_IS_BETTER',
    startEvent: code === 'TMC' ? 'unloadingStartDate' : undefined,
    endEvent: code === 'TMC' ? 'factoryDepartureDate' : undefined,
    active: true,
    periodicity: 'MENSAL',
    confirmed: false,
    updatedAt: '',
  };
}

export function computeKpiMonthlySeries(
  trips: Trip[],
  definitions: KpiDefinition[],
  entityFilter: Pick<KpiGlobalFilter, 'factoryId' | 'driverId' | 'vehicleId'> = {
    factoryId: 'ALL',
    driverId: 'ALL',
    vehicleId: 'ALL',
  },
  monthsBack = 6,
  referenceDate = new Date(),
  yearFilter = 'ALL'
): KpiMonthlyPoint[] {
  const entityTrips = filterTripsByEntity(trips, entityFilter).filter((t) => {
    if (yearFilter !== 'ALL') {
      const dt = parseDateSafe(t.departureDate);
      if (!dt || String(dt.getFullYear()) !== yearFilter) return false;
    }
    return true;
  });

  const keysSet = new Set<string>();
  if (yearFilter !== 'ALL') {
    for (let m = 1; m <= 12; m++) {
      keysSet.add(`${yearFilter}-${String(m).padStart(2, '0')}`);
    }
  } else {
    for (let i = monthsBack - 1; i >= 0; i--) {
      const dt = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - i, 1);
      keysSet.add(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
    }
    for (const t of entityTrips) {
      const k = getMonthKey(t.departureDate);
      if (k) keysSet.add(k);
    }
  }

  const tmaDef = getDefinitionByCode(definitions, 'TMA');
  const tmvDef = getDefinitionByCode(definitions, 'TMV');
  const tmcDef = getDefinitionByCode(definitions, 'TMC');
  const tmeDef = getDefinitionByCode(definitions, 'TME');
  const kmDef = getDefinitionByCode(definitions, 'KM');

  const sortedKeys = Array.from(keysSet).sort();
  const slicedKeys = yearFilter !== 'ALL' ? sortedKeys : sortedKeys.slice(-Math.max(monthsBack, 6));

  return slicedKeys.map((monthKey) => {
    const monthTrips = entityTrips.filter((t) => getMonthKey(t.departureDate) === monthKey);
    return {
      monthKey,
      label: formatMonthLabel(monthKey),
      tripsCount: monthTrips.length,
      TMA: aggregateKpi(monthTrips, tmaDef),
      TMV: aggregateKpi(monthTrips, tmvDef),
      TMC: aggregateKpi(monthTrips, tmcDef),
      TME: aggregateKpi(monthTrips, tmeDef),
      KM: aggregateKpi(monthTrips, kmDef),
    };
  });
}

export function computeKpiDashboardCards(
  trips: Trip[],
  definitions: KpiDefinition[],
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): KpiCardSnapshot[] {
  const currentTrips = filterTripsForKpis(trips, filter, referenceDate);
  const prevDescriptor = derivePreviousGlobalFilter(filter, referenceDate);
  const prevTrips = prevDescriptor ? filterTripsForKpis(trips, prevDescriptor.filter, referenceDate) : null;
  const monthlySeries = computeKpiMonthlySeries(trips, definitions, filter, 6, referenceDate, filter.year);

  const orderedCodes: KpiCode[] = ['TMA', 'TMV', 'TMC', 'TME', 'KM'];
  return orderedCodes.map((code) => {
    const def = getDefinitionByCode(definitions, code);
    const current = aggregateKpi(currentTrips, def);
    const previous = prevTrips ? aggregateKpi(prevTrips, def) : null;
    const delta = evaluateKpiDelta(current.value, previous?.value ?? null, def.polarity);
    const sparkline = monthlySeries.slice(-6).map((pt) => ({
      monthKey: pt.monthKey,
      label: pt.label,
      value: pt[code].value,
      consideredCount: pt[code].consideredCount,
    }));

    return {
      definition: def,
      current,
      previous,
      delta,
      previousPeriodLabel: prevDescriptor?.label ?? 'período anterior',
      sparkline,
    };
  });
}

export function computeFactoryKpiRows(
  factories: Factory[],
  trips: Trip[],
  definitions: KpiDefinition[],
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): FactoryKpiRow[] {
  const filtered = filterTripsForKpis(trips, filter, referenceDate);
  const tmaDef = getDefinitionByCode(definitions, 'TMA');
  const tmvDef = getDefinitionByCode(definitions, 'TMV');
  const tmcDef = getDefinitionByCode(definitions, 'TMC');
  const tmeDef = getDefinitionByCode(definitions, 'TME');
  const kmDef = getDefinitionByCode(definitions, 'KM');

  return factories
    .filter((f) => filter.factoryId === 'ALL' || f.id === filter.factoryId)
    .map((factory) => {
      const facTrips = filtered.filter((t) => t.factoryId === factory.id);
      const kmAgg = aggregateKpi(facTrips, kmDef);
      return {
        factory,
        tripsCount: facTrips.length,
        avgKmPerTrip: kmAgg.avgPerTrip,
        TMA: aggregateKpi(facTrips, tmaDef),
        TMV: aggregateKpi(facTrips, tmvDef),
        TMC: aggregateKpi(facTrips, tmcDef),
        TME: aggregateKpi(facTrips, tmeDef),
        KM: kmAgg,
        monthlySeries: computeKpiMonthlySeries(
          trips,
          definitions,
          { ...filter, factoryId: factory.id },
          6,
          referenceDate,
          filter.year
        ),
      };
    })
    .sort((a, b) => b.tripsCount - a.tripsCount || a.factory.name.localeCompare(b.factory.name, 'pt-BR'));
}

export function computeDriverKpiRows(
  drivers: Driver[],
  factories: Factory[],
  trips: Trip[],
  definitions: KpiDefinition[],
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): DriverKpiRow[] {
  const filtered = filterTripsForKpis(trips, filter, referenceDate);
  const tmaDef = getDefinitionByCode(definitions, 'TMA');
  const tmvDef = getDefinitionByCode(definitions, 'TMV');
  const tmcDef = getDefinitionByCode(definitions, 'TMC');
  const tmeDef = getDefinitionByCode(definitions, 'TME');
  const kmDef = getDefinitionByCode(definitions, 'KM');

  return drivers
    .filter((d) => filter.driverId === 'ALL' || d.id === filter.driverId)
    .map((driver) => {
      const drvTrips = filtered.filter((t) => t.driverId === driver.id);
      const kmAgg = aggregateKpi(drvTrips, kmDef);
      const tripsByFactory = factories
        .map((f) => ({
          factoryId: f.id,
          code: f.code,
          name: f.name,
          uf: f.uf,
          count: drvTrips.filter((t) => t.factoryId === f.id).length,
        }))
        .filter((x) => x.count > 0)
        .sort((a, b) => b.count - a.count);

      return {
        driver,
        tripsCount: drvTrips.length,
        avgKmPerTrip: kmAgg.avgPerTrip,
        TMA: aggregateKpi(drvTrips, tmaDef),
        TMV: aggregateKpi(drvTrips, tmvDef),
        TMC: aggregateKpi(drvTrips, tmcDef),
        TME: aggregateKpi(drvTrips, tmeDef),
        KM: kmAgg,
        tripsByFactory,
        monthlySeries: computeKpiMonthlySeries(
          trips,
          definitions,
          { ...filter, driverId: driver.id },
          6,
          referenceDate,
          filter.year
        ),
      };
    })
    .sort((a, b) => b.tripsCount - a.tripsCount || a.driver.name.localeCompare(b.driver.name, 'pt-BR'));
}

export function computeVehicleKpiRows(
  vehicles: Vehicle[],
  trips: Trip[],
  definitions: KpiDefinition[],
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): VehicleKpiRow[] {
  const filtered = filterTripsForKpis(trips, filter, referenceDate);
  const tmaDef = getDefinitionByCode(definitions, 'TMA');
  const tmvDef = getDefinitionByCode(definitions, 'TMV');
  const tmcDef = getDefinitionByCode(definitions, 'TMC');
  const tmeDef = getDefinitionByCode(definitions, 'TME');
  const kmDef = getDefinitionByCode(definitions, 'KM');

  return vehicles
    .filter((v) => filter.vehicleId === 'ALL' || v.id === filter.vehicleId)
    .map((vehicle) => {
      const vehTrips = filtered.filter((t) => t.vehicleId === vehicle.id);
      const kmAgg = aggregateKpi(vehTrips, kmDef);

      const facMap = new Map<string, { factoryId: string; code: string; name: string; uf: string; count: number }>();
      const drvMap = new Map<string, { driverId: string; code: string; name: string; count: number }>();
      for (const t of vehTrips) {
        const fItem = facMap.get(t.factoryId) ?? {
          factoryId: t.factoryId,
          code: t.factoryCode,
          name: t.factoryName,
          uf: t.factoryUf,
          count: 0,
        };
        fItem.count += 1;
        facMap.set(t.factoryId, fItem);

        const dItem = drvMap.get(t.driverId) ?? {
          driverId: t.driverId,
          code: t.driverCode,
          name: t.driverName,
          count: 0,
        };
        dItem.count += 1;
        drvMap.set(t.driverId, dItem);
      }

      return {
        vehicle,
        tripsCount: vehTrips.length,
        avgKmPerTrip: kmAgg.avgPerTrip,
        TMA: aggregateKpi(vehTrips, tmaDef),
        TMV: aggregateKpi(vehTrips, tmvDef),
        TMC: aggregateKpi(vehTrips, tmcDef),
        TME: aggregateKpi(vehTrips, tmeDef),
        KM: kmAgg,
        factoriesServed: Array.from(facMap.values()).sort((a, b) => b.count - a.count),
        driversUsed: Array.from(drvMap.values()).sort((a, b) => b.count - a.count),
        monthlySeries: computeKpiMonthlySeries(
          trips,
          definitions,
          { ...filter, vehicleId: vehicle.id },
          6,
          referenceDate,
          filter.year
        ),
      };
    })
    .sort((a, b) => b.tripsCount - a.tripsCount || a.vehicle.plate.localeCompare(b.vehicle.plate));
}

export function computeWaitHotspots(
  factories: Factory[],
  trips: Trip[],
  tmeDef: KpiDefinition,
  filter: KpiGlobalFilter,
  referenceDate = new Date()
): WaitHotspot[] {
  const filtered = filterTripsForKpis(trips, filter, referenceDate);
  const spots: WaitHotspot[] = [];

  for (const factory of factories) {
    const facTrips = filtered.filter((t) => t.factoryId === factory.id);
    if (facTrips.length === 0) continue;
    const agg = aggregateKpi(facTrips, tmeDef);
    if (agg.value !== null && agg.consideredCount > 0) {
      spots.push({
        factoryId: factory.id,
        code: factory.code,
        name: factory.name,
        uf: factory.uf,
        avgWaitHours: agg.value,
        consideredCount: agg.consideredCount,
        totalTrips: facTrips.length,
      });
    }
  }

  return spots.sort((a, b) => b.avgWaitHours - a.avgWaitHours);
}

export function computeDynamicRankings(
  drivers: Driver[],
  trips: Trip[],
  definitions: KpiDefinition[],
  metric: RankingMetricKey,
  filter: KpiGlobalFilter,
  minTripsThreshold = 1,
  order: 'BEST' | 'WORST' = 'BEST',
  referenceDate = new Date()
): DynamicRankingRow[] {
  const filtered = filterTripsForKpis(trips, filter, referenceDate);
  const def = metric === 'VIAGENS' ? null : getDefinitionByCode(definitions, metric);

  const rows: DynamicRankingRow[] = drivers.map((driver) => {
    const drvTrips = filtered.filter((t) => t.driverId === driver.id);
    if (metric === 'VIAGENS' || !def) {
      return {
        rank: 0,
        driver,
        tripsCount: drvTrips.length,
        consideredCount: drvTrips.length,
        incompleteCount: 0,
        value: drvTrips.length,
        meetsThreshold: drvTrips.length >= minTripsThreshold,
      };
    }

    const agg = aggregateKpi(drvTrips, def);
    return {
      rank: 0,
      driver,
      tripsCount: drvTrips.length,
      consideredCount: agg.consideredCount,
      incompleteCount: agg.incompleteCount,
      value: agg.value,
      meetsThreshold: agg.consideredCount >= minTripsThreshold,
    };
  });

  rows.sort((a, b) => {
    // Eligible drivers meeting min sample threshold first
    if (a.meetsThreshold !== b.meetsThreshold) return a.meetsThreshold ? -1 : 1;
    // Drivers with non-null values before null
    if ((a.value === null) !== (b.value === null)) return a.value !== null ? -1 : 1;
    if (a.value !== null && b.value !== null && a.value !== b.value) {
      if (metric === 'VIAGENS' || metric === 'KM') {
        return order === 'BEST' ? b.value - a.value : a.value - b.value;
      }
      // For time KPIs (LOWER_IS_BETTER), BEST = lowest time, WORST = highest time
      return order === 'BEST' ? a.value - b.value : b.value - a.value;
    }
    if (b.tripsCount !== a.tripsCount) return b.tripsCount - a.tripsCount;
    return a.driver.name.localeCompare(b.driver.name, 'pt-BR');
  });

  rows.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  return rows;
}

export function compareKpiPeriods(
  trips: Trip[],
  definitions: KpiDefinition[],
  periodA: PeriodFilter,
  periodB: PeriodFilter,
  periodALabel: string,
  periodBLabel: string,
  entityFilter: Pick<KpiGlobalFilter, 'factoryId' | 'driverId' | 'vehicleId'> = {
    factoryId: 'ALL',
    driverId: 'ALL',
    vehicleId: 'ALL',
  },
  referenceDate = new Date()
): KpiPeriodComparisonReport {
  const tripsA = filterTripsForKpis(
    trips,
    { ...entityFilter, period: periodA, monthKey: 'ALL', year: 'ALL' },
    referenceDate
  );
  const tripsB = filterTripsForKpis(
    trips,
    { ...entityFilter, period: periodB, monthKey: 'ALL', year: 'ALL' },
    referenceDate
  );

  const codes: KpiCode[] = ['TMA', 'TMV', 'TMC', 'TME', 'KM'];
  const metrics: KpiPeriodComparisonMetric[] = codes.map((code) => {
    const def = getDefinitionByCode(definitions, code);
    const prev = aggregateKpi(tripsA, def);
    const curr = aggregateKpi(tripsB, def);
    return {
      code,
      label: `${def.acronym} — ${def.name}`,
      unit: def.unit,
      polarity: def.polarity,
      current: curr,
      previous: prev,
      delta: evaluateKpiDelta(curr.value, prev.value, def.polarity),
    };
  });

  const tripsPrev: KpiAggregateResult = {
    code: 'KM',
    value: tripsA.length,
    avgPerTrip: null,
    totalTrips: tripsA.length,
    consideredCount: tripsA.length,
    incompleteCount: 0,
  };
  const tripsCurr: KpiAggregateResult = {
    code: 'KM',
    value: tripsB.length,
    avgPerTrip: null,
    totalTrips: tripsB.length,
    consideredCount: tripsB.length,
    incompleteCount: 0,
  };

  metrics.push({
    code: 'VIAGENS',
    label: 'Volume de Viagens',
    unit: 'count',
    polarity: 'NEUTRAL',
    current: tripsCurr,
    previous: tripsPrev,
    delta: evaluateKpiDelta(tripsB.length, tripsA.length, 'NEUTRAL'),
  });

  return {
    periodALabel,
    periodBLabel,
    tripsA: tripsA.length,
    tripsB: tripsB.length,
    metrics,
  };
}
