import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_DRIVERS, INITIAL_VEHICLES } from '../data/seed.ts';
import type { Occurrence, Trip } from '../types.ts';
import {
  computeLiveOperationsSummary,
  computeTripTimeline,
  formatChronometer,
  getDriverOperationalBadge,
  getNextAllowedStep,
  isDriverInActiveTrip,
  isVehicleInActiveTrip,
  validateStepTransition,
} from './liveOperations.ts';

function makeLiveTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-live-1',
    tripNumber: 'VG-9001',
    driverId: 'drv-9013',
    driverCode: '9013',
    driverName: 'ALUISIO ALVES DE ALMEIDA JUNIOR',
    factoryId: '950',
    factoryCode: '950',
    factoryName: 'ITAPISSUMA',
    factoryUf: 'PE',
    vehicleId: 'veh-RLT5J54',
    vehiclePlate: 'RLT5J54',
    departureDate: '2026-11-26T08:00:00.000Z',
    status: 'EM_DESLOCAMENTO_FABRICA',
    createdBy: 'usr-drv-1',
    createdByName: 'ALUISIO',
    createdAt: '2026-11-26T08:00:00.000Z',
    updatedAt: '2026-11-26T08:00:00.000Z',
    ...overrides,
  };
}

test('getNextAllowedStep and validateStepTransition strictly enforce sequential 5-step flow', () => {
  // Before trip exists -> SAIDA_REVENDA
  assert.equal(getNextAllowedStep(null)?.step, 'SAIDA_REVENDA');
  assert.equal(validateStepTransition(null, 'SAIDA_REVENDA').valid, true);
  assert.equal(validateStepTransition(null, 'CHEGADA_FABRICA').valid, false);

  // Step 1 active -> only CHEGADA_FABRICA allowed
  const step1Trip = makeLiveTrip({ status: 'EM_DESLOCAMENTO_FABRICA' });
  assert.equal(getNextAllowedStep(step1Trip)?.step, 'CHEGADA_FABRICA');
  assert.equal(validateStepTransition(step1Trip, 'CHEGADA_FABRICA').valid, true);
  assert.equal(validateStepTransition(step1Trip, 'ENTRADA_CARREGAMENTO').valid, false);

  // Step 2 active -> trying SAIDA_CARREGAMENTO returns clear Portuguese guidance
  const step2Trip = makeLiveTrip({
    status: 'AGUARDANDO_CARREGAMENTO',
    arrivalDate: '2026-11-26T11:30:00.000Z',
  });
  assert.equal(getNextAllowedStep(step2Trip)?.step, 'ENTRADA_CARREGAMENTO');
  const invalidSkip = validateStepTransition(step2Trip, 'SAIDA_CARREGAMENTO');
  assert.equal(invalidSkip.valid, false);
  assert.equal(
    invalidSkip.errorMessage,
    'Não é possível registrar a saída da fábrica. Primeiro, registre a entrada no carregamento.'
  );

  // Step 3 -> SAIDA_CARREGAMENTO
  const step3Trip = makeLiveTrip({
    status: 'EM_CARREGAMENTO',
    arrivalDate: '2026-11-26T11:30:00.000Z',
    unloadingStartDate: '2026-11-26T12:15:00.000Z',
  });
  assert.equal(getNextAllowedStep(step3Trip)?.step, 'SAIDA_CARREGAMENTO');
  assert.equal(validateStepTransition(step3Trip, 'SAIDA_CARREGAMENTO').valid, true);

  // Step 4 -> CHEGADA_REVENDA
  const step4Trip = makeLiveTrip({
    status: 'EM_RETORNO_REVENDA',
    arrivalDate: '2026-11-26T11:30:00.000Z',
    unloadingStartDate: '2026-11-26T12:15:00.000Z',
    factoryDepartureDate: '2026-11-26T14:00:00.000Z',
  });
  assert.equal(getNextAllowedStep(step4Trip)?.step, 'CHEGADA_REVENDA');
  assert.equal(validateStepTransition(step4Trip, 'CHEGADA_REVENDA').valid, true);

  // Terminal state locked
  const doneTrip = makeLiveTrip({ status: 'CONCLUIDA' });
  assert.equal(getNextAllowedStep(doneTrip), null);
  assert.equal(validateStepTransition(doneTrip, 'CHEGADA_REVENDA').valid, false);
});

test('computeTripTimeline computes accurate leg durations, live chronometers, and delay detection', () => {
  const trip = makeLiveTrip({
    departureDate: '2026-11-26T06:00:00.000Z',
    arrivalDate: '2026-11-26T10:00:00.000Z', // 4h outbound (TMV)
    waitStartDate: '2026-11-26T10:00:00.000Z',
    unloadingStartDate: '2026-11-26T11:30:00.000Z', // 1.5h wait (TME)
    status: 'EM_CARREGAMENTO',
  });

  const nowMs = Date.parse('2026-11-26T13:00:00.000Z'); // 1.5h in loading, 7h total
  const timeline = computeTripTimeline(trip, nowMs, 6);

  assert.equal(timeline.outboundMs, 4 * 3_600_000);
  assert.equal(timeline.waitMs, 1.5 * 3_600_000);
  assert.equal(timeline.loadingMs, null);
  assert.equal(timeline.currentStageElapsedMs, 1.5 * 3_600_000);
  assert.equal(timeline.totalElapsedMs, 7 * 3_600_000);
  assert.equal(formatChronometer(timeline.currentStageElapsedMs), '01:30:00');
  assert.equal(formatChronometer(timeline.totalElapsedMs), '07:00:00');
  assert.equal(timeline.isDelayed, true);

  assert.equal(timeline.stages[0].state, 'COMPLETED');
  assert.equal(timeline.stages[1].state, 'COMPLETED');
  assert.equal(timeline.stages[2].state, 'COMPLETED');
  assert.equal(timeline.stages[3].state, 'CURRENT');
  assert.equal(timeline.stages[4].state, 'PENDING');
});

test('computeLiveOperationsSummary aggregates active statuses, availability, and today counts', () => {
  const now = new Date('2026-11-26T15:00:00.000Z');
  const trips: Trip[] = [
    makeLiveTrip({
      id: 't-1',
      driverId: 'drv-9013',
      vehicleId: 'veh-RLT5J54',
      status: 'EM_DESLOCAMENTO_FABRICA',
      departureDate: '2026-11-26T13:00:00.000Z',
    }),
    makeLiveTrip({
      id: 't-2',
      tripNumber: 'VG-9002',
      driverId: 'drv-G1060',
      vehicleId: 'veh-RLT5J44',
      status: 'AGUARDANDO_CARREGAMENTO',
      departureDate: '2026-11-26T09:00:00.000Z',
      arrivalDate: '2026-11-26T12:00:00.000Z',
      hasOccurrence: true,
    }),
    makeLiveTrip({
      id: 't-3',
      tripNumber: 'VG-9003',
      driverId: 'drv-G1021',
      vehicleId: 'veh-RLU3F59',
      status: 'CONCLUIDA',
      departureDate: '2026-11-26T05:00:00.000Z',
      arrivalDate: '2026-11-26T08:00:00.000Z',
      returnDate: '2026-11-26T14:00:00.000Z',
      endDate: '2026-11-26T14:00:00.000Z',
    }),
  ];

  const occurrences: Occurrence[] = [
    {
      id: 'occ-1',
      tripId: 't-2',
      tripNumber: 'VG-9002',
      driverId: 'drv-G1060',
      driverCode: 'G1060',
      driverName: 'HILDO',
      vehicleId: 'veh-RLT5J44',
      vehiclePlate: 'RLT5J44',
      factoryId: '950',
      factoryCode: '950',
      factoryName: 'ITAPISSUMA',
      date: '2026-11-26T12:30:00.000Z',
      type: 'FILA_FABRICA',
      description: 'Fila extensa na portaria',
      registeredBy: 'usr-1',
      registeredByName: 'Hildo',
      createdAt: '2026-11-26T12:30:00.000Z',
    },
  ];

  const summary = computeLiveOperationsSummary(trips, INITIAL_DRIVERS, INITIAL_VEHICLES, occurrences, now, 12);
  assert.equal(summary.activeTripsCount, 2);
  assert.equal(summary.inTransitToFactoryCount, 1);
  assert.equal(summary.waitingAtFactoryCount, 1);
  assert.equal(summary.completedTodayCount, 1);
  assert.equal(summary.openOccurrencesTodayCount, 1);
  assert.equal(summary.availableDriversCount, 4); // 6 total - 2 active
  assert.equal(summary.availableVehiclesCount, 1); // 3 total - 2 active
  assert.equal(isDriverInActiveTrip(trips, 'drv-9013'), true);
  assert.equal(isDriverInActiveTrip(trips, 'drv-G1021'), false);
  assert.equal(isVehicleInActiveTrip(trips, 'veh-RLU3F59'), false);
  assert.equal(getDriverOperationalBadge(trips, 'drv-G1021').label, 'Disponível');
  assert.equal(getDriverOperationalBadge(trips, 'drv-9013').label, 'Em deslocamento para fábrica');
});
