import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_DRIVERS, INITIAL_FACTORIES, INITIAL_VEHICLES } from '../data/seed.ts';
import type { Trip } from '../types.ts';
import {
  compareMonths,
  computeDashboardKpis,
  computeDriverPerformance,
  computeFactoryAnalysis,
  computeMonthlyEvolution,
  computeTripMetrics,
  computeVehicleAnalysis,
  filterTripsByPeriod,
  formatDurationHours,
  NOT_INFORMED_LABEL,
} from './analytics.ts';

function makeTrip(overrides: Partial<Trip>): Trip {
  return {
    id: 'trip-1',
    tripNumber: 'VG-001',
    driverId: 'drv-9013',
    driverCode: '9013',
    driverName: 'ALUISIO ALVES DE ALMEIDA JUNIOR',
    factoryId: '950',
    factoryCode: '950',
    factoryName: 'ITAPISSUMA',
    factoryUf: 'PE',
    vehicleId: 'veh-RLT5J54',
    vehiclePlate: 'RLT5J54',
    departureDate: '2026-11-10T06:00',
    arrivalDate: '2026-11-10T10:30',
    status: 'CONCLUIDA',
    createdBy: 'usr-admin',
    createdByName: 'Admin',
    createdAt: '2026-11-10T06:00:00.000Z',
    updatedAt: '2026-11-10T10:30:00.000Z',
    ...overrides,
  };
}

const REF_DATE = new Date(2026, 10, 26, 12, 0, 0); // 2026-11-26

test('computeDashboardKpis returns zero counts and null averages/leaders when no trips exist', () => {
  const kpis = computeDashboardKpis([], INITIAL_DRIVERS, INITIAL_FACTORIES, INITIAL_VEHICLES, { preset: 'thisMonth' }, REF_DATE);
  assert.equal(kpis.totalTripsAllTime, 0);
  assert.equal(kpis.totalTripsPeriod, 0);
  assert.equal(kpis.tripsThisMonth, 0);
  assert.equal(kpis.tripsThisYear, 0);
  assert.equal(kpis.registeredDriversCount, 6);
  assert.equal(kpis.registeredVehiclesCount, 3);
  assert.equal(kpis.participatingDriversPeriod, 0);
  assert.equal(kpis.topFactory, null);
  assert.equal(kpis.topDriver, null);
  assert.equal(kpis.avgTripsPerDriver, null);
  assert.equal(kpis.avgTripsPerFactory, null);
  assert.equal(kpis.avgCycleHours, null);
  assert.equal(kpis.totalKmPeriod, null);
});

test('computeTripMetrics calculates arrival, return, cycle hours and km accurately without inventing missing values', () => {
  const partialTrip = makeTrip({
    departureDate: '2026-11-20T08:00',
    arrivalDate: '2026-11-20T12:30',
  });
  const m1 = computeTripMetrics(partialTrip);
  assert.equal(m1.arrivalHours, 4.5);
  assert.equal(m1.returnHours, null);
  assert.equal(m1.totalCycleHours, null);
  assert.equal(m1.kmDriven, null);
  assert.equal(formatDurationHours(m1.totalCycleHours), NOT_INFORMED_LABEL);

  const completeTrip = makeTrip({
    departureDate: '2026-11-20T08:00',
    arrivalDate: '2026-11-20T12:00',
    unloadingDate: '2026-11-20T14:00',
    returnDate: '2026-11-20T18:00',
    endDate: '2026-11-20T19:00',
    startKm: 10000,
    endKm: 10420,
  });
  const m2 = computeTripMetrics(completeTrip);
  assert.equal(m2.arrivalHours, 4);
  assert.equal(m2.returnHours, 4);
  assert.equal(m2.totalCycleHours, 11);
  assert.equal(m2.kmDriven, 420);
  assert.equal(formatDurationHours(m2.arrivalHours), '4h');
});

test('period filters and cancelled trip exclusion work accurately', () => {
  const trips: Trip[] = [
    makeTrip({ id: 't1', tripNumber: '1', departureDate: '2026-11-26T05:00' }), // today
    makeTrip({ id: 't2', tripNumber: '2', departureDate: '2026-11-21T07:00' }), // last 7 days
    makeTrip({ id: 't3', tripNumber: '3', departureDate: '2026-10-15T07:00' }), // last month
    makeTrip({ id: 't4', tripNumber: '4', departureDate: '2026-11-26T08:00', status: 'CANCELADA' }), // cancelled
  ];

  assert.equal(filterTripsByPeriod(trips, { preset: 'today' }, REF_DATE).length, 1);
  assert.equal(filterTripsByPeriod(trips, { preset: 'last7' }, REF_DATE).length, 2);
  assert.equal(filterTripsByPeriod(trips, { preset: 'thisMonth' }, REF_DATE).length, 2);
  assert.equal(filterTripsByPeriod(trips, { preset: 'lastMonth' }, REF_DATE).length, 1);
  assert.equal(filterTripsByPeriod(trips, { preset: 'thisYear' }, REF_DATE).length, 3);
});

test('driver ranking, factory analysis, vehicle analysis, and month comparison stay consistent', () => {
  const trips: Trip[] = [
    makeTrip({
      id: 't1',
      tripNumber: 'V-101',
      driverId: 'drv-9013',
      driverCode: '9013',
      driverName: 'ALUISIO ALVES DE ALMEIDA JUNIOR',
      factoryId: '950',
      factoryCode: '950',
      factoryName: 'ITAPISSUMA',
      vehicleId: 'veh-RLT5J54',
      vehiclePlate: 'RLT5J54',
      departureDate: '2026-10-10T06:00',
      arrivalDate: '2026-10-10T10:00',
    }),
    makeTrip({
      id: 't2',
      tripNumber: 'V-102',
      driverId: 'drv-G1060',
      driverCode: 'G1060',
      driverName: 'HILDO STEFANI AQUINO MELO',
      factoryId: '426',
      factoryCode: '426',
      factoryName: 'FONTE DA MATA',
      vehicleId: 'veh-RLT5J44',
      vehiclePlate: 'RLT5J44',
      departureDate: '2026-11-05T06:00',
      arrivalDate: '2026-11-05T09:00',
      endDate: '2026-11-05T15:00',
      kmDriven: 280,
    }),
    makeTrip({
      id: 't3',
      tripNumber: 'V-103',
      driverId: 'drv-G1060',
      driverCode: 'G1060',
      driverName: 'HILDO STEFANI AQUINO MELO',
      factoryId: '426',
      factoryCode: '426',
      factoryName: 'FONTE DA MATA',
      vehicleId: 'veh-RLT5J44',
      vehiclePlate: 'RLT5J44',
      departureDate: '2026-11-12T06:00',
      arrivalDate: '2026-11-12T09:00',
      endDate: '2026-11-12T13:00',
      kmDriven: 280,
    }),
  ];

  // In November only, Hildo has 2 trips (100% share) while Aluisio has 0 (fair period ranking!)
  const novRanking = computeDriverPerformance(
    INITIAL_DRIVERS,
    trips,
    INITIAL_FACTORIES,
    INITIAL_VEHICLES,
    { preset: 'thisMonth' },
    REF_DATE
  );
  assert.equal(novRanking[0].driver.code, 'G1060');
  assert.equal(novRanking[0].tripsInPeriod, 2);
  assert.equal(novRanking[0].participationPct, 100);
  assert.equal(novRanking[0].totalKmDriven, 560);
  assert.equal(novRanking[0].avgDurationHours, 8);

  const factoryStats = computeFactoryAnalysis(INITIAL_FACTORIES, trips, { preset: 'thisMonth' }, REF_DATE);
  assert.equal(factoryStats[0].factory.code, '426');
  assert.equal(factoryStats[0].tripsInPeriod, 2);

  const vehicleStats = computeVehicleAnalysis(INITIAL_VEHICLES, trips, { preset: 'thisMonth' }, REF_DATE);
  assert.equal(vehicleStats[0].vehicle.plate, 'RLT5J44');
  assert.equal(vehicleStats[0].tripsInPeriod, 2);

  const cmp = compareMonths(trips, INITIAL_DRIVERS, INITIAL_FACTORIES, '2026-10', '2026-11');
  assert.equal(cmp.totalA, 1);
  assert.equal(cmp.totalB, 2);
  assert.equal(cmp.deltaTrips, 1);
  assert.equal(cmp.deltaPct, 100);
  assert.equal(cmp.topGrowingFactory?.code, '426');
  assert.equal(cmp.topDecliningFactory?.code, '950');
  assert.equal(cmp.topGrowingDriver?.code, 'G1060');
  assert.equal(cmp.topDecliningDriver?.code, '9013');

  const evo = computeMonthlyEvolution(trips, INITIAL_FACTORIES, 3, REF_DATE);
  const novPoint = evo.find((p) => p.monthKey === '2026-11');
  assert.equal(novPoint?.total, 2);
  assert.equal(novPoint?.byFactory['426'], 2);
});

test('only CONCLUIDA trips count as realized while scheduled/in-progress stay separate and multi-order counts as 1', () => {
  const trips: Trip[] = [
    makeTrip({
      id: 'c1',
      tripNumber: 'PED-101 / PED-102',
      orderNumbers: ['PED-101', 'PED-102', 'PED-103'], // 3 orders in 1 trip -> counts as 1 realized trip
      driverId: 'drv-9013',
      driverCode: '9013',
      factoryId: '950',
      factoryCode: '950',
      vehicleId: 'veh-RLT5J54',
      departureDate: '2026-11-15T06:00',
      arrivalDate: '2026-11-15T10:00',
      endDate: '2026-11-15T16:00',
      startKm: 1000,
      endKm: 1250,
      kmDriven: 250,
      status: 'CONCLUIDA',
    }),
    makeTrip({
      id: 'p1',
      tripNumber: 'PED-200',
      driverId: 'drv-G1060',
      driverCode: 'G1060',
      driverName: 'HILDO STEFANI AQUINO MELO',
      factoryId: '426',
      factoryCode: '426',
      vehicleId: 'veh-RLT5J44',
      departureDate: '2026-11-26T08:00',
      status: 'PROGRAMADA',
      kmDriven: 500,
    }),
    makeTrip({
      id: 'a1',
      tripNumber: 'PED-201',
      driverId: 'drv-G1060',
      driverCode: 'G1060',
      driverName: 'HILDO STEFANI AQUINO MELO',
      factoryId: '426',
      factoryCode: '426',
      vehicleId: 'veh-RLT5J44',
      departureDate: '2026-11-26T09:00',
      status: 'ASSUMIDA',
      startKm: 2000,
    }),
    makeTrip({
      id: 'e1',
      tripNumber: 'PED-202',
      driverId: 'drv-G1060',
      driverCode: 'G1060',
      driverName: 'HILDO STEFANI AQUINO MELO',
      factoryId: '426',
      factoryCode: '426',
      vehicleId: 'veh-RLT5J44',
      departureDate: '2026-11-26T10:00',
      status: 'EM_DESLOCAMENTO_FABRICA',
    }),
  ];

  const kpis = computeDashboardKpis(trips, INITIAL_DRIVERS, INITIAL_FACTORIES, INITIAL_VEHICLES, { preset: 'thisMonth' }, REF_DATE);
  assert.equal(kpis.totalTripsAllTime, 1);
  assert.equal(kpis.totalTripsPeriod, 1);
  assert.equal(kpis.scheduledTripsAllTime, 1);
  assert.equal(kpis.inProgressTripsAllTime, 2);
  assert.equal(kpis.totalKmPeriod, 250);
  assert.equal(kpis.topDriver?.code, '9013');
  assert.equal(kpis.topFactory?.code, '950');

  const driverStats = computeDriverPerformance(INITIAL_DRIVERS, trips, INITIAL_FACTORIES, INITIAL_VEHICLES, { preset: 'thisMonth' }, REF_DATE);
  const hildo = driverStats.find((d) => d.driver.code === 'G1060')!;
  const aluisio = driverStats.find((d) => d.driver.code === '9013')!;
  assert.equal(aluisio.tripsInPeriod, 1); // Multi-order counts as 1 trip
  assert.equal(hildo.tripsInPeriod, 0); // Programmed + Assumed + In-Progress do NOT count as realized

  const factoryStats = computeFactoryAnalysis(INITIAL_FACTORIES, trips, { preset: 'thisMonth' }, REF_DATE);
  const fac426 = factoryStats.find((f) => f.factory.code === '426')!;
  assert.equal(fac426.tripsInPeriod, 0);

  const vehicleStats = computeVehicleAnalysis(INITIAL_VEHICLES, trips, { preset: 'thisMonth' }, REF_DATE);
  const veh44 = vehicleStats.find((v) => v.vehicle.plate === 'RLT5J44')!;
  assert.equal(veh44.tripsInPeriod, 0);
});

