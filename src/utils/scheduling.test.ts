import test from 'node:test';
import assert from 'node:assert/strict';
import type { DriverTimeOff, Trip } from '../types.ts';
import {
  buildWeeklyAgenda,
  canDriverAssumeTrip,
  canDriverStartTripStep1,
  categorizeDriverTrips,
  getWeekStartMonday,
  validateScheduleConflicts,
  validateTimeOffConflicts,
} from './scheduling.ts';

function makeTrip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: 'trip-1',
    tripNumber: 'VG-0100',
    driverId: 'drv-9013',
    driverCode: '9013',
    driverName: 'ALUISIO ALVES',
    factoryId: '950',
    factoryCode: '950',
    factoryName: 'ITAPISSUMA',
    factoryUf: 'PE',
    vehicleId: 'veh-RLT5J54',
    vehiclePlate: 'RLT5J54',
    departureDate: '2026-11-30T08:00:00',
    scheduledDate: '2026-11-30',
    scheduledTime: '08:00',
    status: 'PROGRAMADA',
    originSource: 'ADMIN',
    createdBy: 'usr-admin',
    createdByName: 'Admin',
    createdAt: '2026-11-27T10:00:00.000Z',
    updatedAt: '2026-11-27T10:00:00.000Z',
    ...overrides,
  };
}

function makeTimeOff(overrides: Partial<DriverTimeOff> = {}): DriverTimeOff {
  return {
    id: 'off-1',
    driverId: 'drv-9013',
    driverCode: '9013',
    driverName: 'ALUISIO ALVES',
    date: '2026-11-30',
    status: 'CONFIRMADA',
    reason: 'Folga semanal',
    createdBy: 'usr-admin',
    createdByName: 'Admin',
    createdAt: '2026-11-27T09:00:00.000Z',
    updatedAt: '2026-11-27T09:00:00.000Z',
    ...overrides,
  };
}

test('validateScheduleConflicts detects driver day-off, driver overlap, and vehicle reservation conflicts', () => {
  const existingTrip = makeTrip({
    id: 'trip-existing',
    tripNumber: 'VG-0101',
    driverId: 'drv-9013',
    vehicleId: 'veh-RLT5J54',
    scheduledDate: '2026-11-30',
    scheduledTime: '08:00',
  });
  const timeOff = makeTimeOff({ driverId: 'drv-G1060', date: '2026-11-30', status: 'PROGRAMADA' });

  // Conflict: driver on time off + vehicle reserved
  const report1 = validateScheduleConflicts({
    driverId: 'drv-G1060',
    vehicleId: 'veh-RLT5J54',
    scheduledDate: '2026-11-30',
    scheduledTime: '09:00',
    trips: [existingTrip],
    timeOffs: [timeOff],
    now: new Date('2026-11-27T12:00:00'),
  });
  assert.equal(report1.hasBlockingConflict, true);
  assert.equal(report1.hasTimeOffConflict, true);
  assert.ok(report1.conflicts.some((c) => c.code === 'DRIVER_ON_TIME_OFF'));
  assert.ok(report1.conflicts.some((c) => c.code === 'VEHICLE_SCHEDULE_CONFLICT'));

  // Admin authorizes override on time-off with a free vehicle -> no blocking conflict
  const reportOverride = validateScheduleConflicts({
    driverId: 'drv-G1060',
    vehicleId: 'veh-RLT5J44',
    scheduledDate: '2026-11-30',
    scheduledTime: '09:00',
    overrideTimeOff: true,
    trips: [existingTrip],
    timeOffs: [timeOff],
    now: new Date('2026-11-27T12:00:00'),
  });
  assert.equal(reportOverride.hasBlockingConflict, false);
  assert.equal(reportOverride.hasTimeOffConflict, true);
});

test('canDriverAssumeTrip and canDriverStartTripStep1 block execution on official day off unless admin overrides', () => {
  const now = new Date('2026-11-27T08:00:00');
  const todayTrip = makeTrip({
    id: 'trip-today',
    scheduledDate: '2026-11-27',
    departureDate: '2026-11-27T08:00:00',
    status: 'PROGRAMADA',
  });
  const todayOff = makeTimeOff({
    driverId: 'drv-9013',
    date: '2026-11-27',
    status: 'CONFIRMADA',
  });

  // Blocked by official day off
  const assumeBlocked = canDriverAssumeTrip(todayTrip, [todayTrip], [todayOff], now);
  assert.equal(assumeBlocked.allowed, false);

  // Admin explicitly sets overrideTimeOff -> allowed to assume and start
  const authorizedTrip = { ...todayTrip, overrideTimeOff: true };
  assert.equal(canDriverAssumeTrip(authorizedTrip, [authorizedTrip], [todayOff], now).allowed, true);
  assert.equal(
    canDriverStartTripStep1({ ...authorizedTrip, status: 'ASSUMIDA' }, [authorizedTrip], [todayOff], now)
      .allowed,
    true
  );

  // Cancelled time-off does not block
  const cancelledOff = { ...todayOff, status: 'CANCELADA' as const };
  assert.equal(canDriverAssumeTrip(todayTrip, [todayTrip], [cancelledOff], now).allowed, true);
});

test('categorizeDriverTrips and buildWeeklyAgenda organize trips and time-offs cleanly', () => {
  const now = new Date('2026-11-27T09:00:00'); // Friday
  const tToday = makeTrip({ id: 't1', scheduledDate: '2026-11-27', status: 'PROGRAMADA' });
  const tFuture = makeTrip({ id: 't2', scheduledDate: '2026-11-30', status: 'PROGRAMADA' });
  const tAssumed = makeTrip({ id: 't3', scheduledDate: '2026-11-27', status: 'ASSUMIDA', assumedAt: '2026-11-27T08:30:00Z' });
  const tDone = makeTrip({ id: 't4', scheduledDate: '2026-11-25', status: 'CONCLUIDA', endDate: '2026-11-25T18:00:00Z' });
  const tCancelled = makeTrip({ id: 't5', scheduledDate: '2026-11-26', status: 'CANCELADA' });

  const cat = categorizeDriverTrips([tToday, tFuture, tAssumed, tDone, tCancelled], now);
  assert.equal(cat.currentExecutionTrip?.id, 't3');
  assert.equal(cat.nextScheduledTrip?.id, 't1');
  assert.equal(cat.inProgress.length, 1);
  assert.equal(cat.today.length, 2);
  assert.equal(cat.upcoming.length, 1);
  assert.equal(cat.completed.length, 1);
  assert.equal(cat.cancelled.length, 1);

  const monday = getWeekStartMonday(now); // 2026-11-23
  const offTuesday = makeTimeOff({ id: 'off-tue', date: '2026-11-24', status: 'PROGRAMADA' });
  const agenda = buildWeeklyAgenda([tToday, tDone], [offTuesday], monday, now);
  assert.equal(agenda.length, 7);
  assert.equal(agenda[0].weekdayLabel, 'SEGUNDA-FEIRA');
  assert.equal(agenda[1].weekdayLabel, 'TERÇA-FEIRA');
  assert.equal(agenda[1].timeOffs.length, 1);
  assert.equal(agenda[2].trips[0]?.id, 't4');
  assert.equal(agenda[4].isToday, true);

  const offConflicts = validateTimeOffConflicts({
    driverId: 'drv-9013',
    date: '2026-11-30',
    status: 'PROGRAMADA',
    trips: [tFuture],
  });
  assert.equal(offConflicts.length, 1);
});

import {
  formatTripScheduleDisplay,
  resolveTripSchedule,
  validateEndOdometer,
  validateScheduleTimeWindow,
  validateStartOdometer,
} from './scheduling.ts';

test('resolveTripSchedule & formatTripScheduleDisplay format unified date/interval and preserve legacy records', () => {
  const unifiedTrip = makeTrip({
    scheduledDate: '2026-12-05',
    agendamentoStartTime: '08:00',
    agendamentoEndTime: '10:00',
    agendamentoDateTime: '2026-12-05T08:00',
  });
  assert.equal(formatTripScheduleDisplay(unifiedTrip), '05/12/2026 — 08:00 às 10:00');
  assert.deepEqual(resolveTripSchedule(unifiedTrip), {
    dateKey: '2026-12-05',
    startTime: '08:00',
    endTime: '10:00',
  });

  // Legacy trip with puxadaDate + agendamentoDateTime only
  const legacyTrip = makeTrip({
    scheduledDate: undefined,
    scheduledTime: undefined,
    puxadaDate: '2026-11-18',
    agendamentoDateTime: '2026-11-18T14:30',
    departureDate: '2026-11-18T08:00',
  });
  assert.equal(formatTripScheduleDisplay(legacyTrip), '18/11/2026 — 14:30');

  // Legacy trip with puxadaDate only (no time)
  const dateOnlyLegacy = makeTrip({
    scheduledDate: undefined,
    scheduledTime: undefined,
    agendamentoDateTime: undefined,
    puxadaDate: '2026-10-09',
    departureDate: '2026-10-09T08:00',
  });
  assert.equal(formatTripScheduleDisplay(dateOnlyLegacy), '09/10/2026');
});

test('validateScheduleTimeWindow, validateStartOdometer, and validateEndOdometer enforce operational rules', () => {
  assert.equal(validateScheduleTimeWindow('08:00', '10:00').valid, true);
  assert.equal(validateScheduleTimeWindow('14:00', '10:00').valid, false);
  assert.equal(validateScheduleTimeWindow('', '10:00').valid, false);

  assert.equal(validateStartOdometer('').valid, false);
  assert.equal(validateStartOdometer('-5').valid, false);
  assert.equal(validateStartOdometer('abc').valid, false);
  const okStart = validateStartOdometer('125430');
  assert.equal(okStart.valid, true);
  assert.equal(okStart.value, 125430);

  assert.equal(validateEndOdometer(125430, '').valid, false);
  assert.equal(validateEndOdometer(125430, '125400').valid, false);
  const okEnd = validateEndOdometer(125430, '125810');
  assert.equal(okEnd.valid, true);
  assert.equal(okEnd.value, 125810);
  assert.equal(okEnd.kmDriven, 380);
});

