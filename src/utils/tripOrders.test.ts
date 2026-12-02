import test from 'node:test';
import assert from 'node:assert/strict';
import type { Trip } from '../types.ts';

function sanitizeOrderNumber(input: string): string {
  return input.trim().toUpperCase();
}

function addOrderNumber(existing: string[], candidate: string): { orders: string[]; error?: string } {
  const clean = sanitizeOrderNumber(candidate);
  if (!clean) {
    return { orders: existing, error: 'Número do pedido não pode ser vazio.' };
  }
  if (existing.includes(clean)) {
    return { orders: existing, error: `Pedido ${clean} já adicionado.` };
  }
  return { orders: [...existing, clean] };
}

function formatTripDisplay(trip: Pick<Trip, 'id' | 'tripNumber' | 'orderNumbers'>): string {
  if (trip.orderNumbers && trip.orderNumbers.length > 0) {
    return trip.orderNumbers.join(', ');
  }
  return trip.tripNumber;
}

test('Trip Order Numbers - dynamic additions and deduplication', () => {
  let orders: string[] = [];

  // 1. Add valid orders
  const r1 = addOrderNumber(orders, 'PED-8901');
  assert.equal(r1.error, undefined);
  orders = r1.orders;
  assert.deepEqual(orders, ['PED-8901']);

  const r2 = addOrderNumber(orders, 'ped-8902 ');
  assert.equal(r2.error, undefined);
  orders = r2.orders;
  assert.deepEqual(orders, ['PED-8901', 'PED-8902']);

  // 2. Prevent empty
  const rEmpty = addOrderNumber(orders, '   ');
  assert.ok(rEmpty.error);
  assert.equal(orders.length, 2);

  // 3. Prevent duplicate
  const rDup = addOrderNumber(orders, 'PED-8901');
  assert.ok(rDup.error);
  assert.equal(orders.length, 2);

  // 4. Remove order
  orders = orders.filter((o) => o !== 'PED-8901');
  assert.deepEqual(orders, ['PED-8902']);
});

test('Trip Display - internal ID is hidden and order numbers are shown', () => {
  const trip: Trip = {
    id: 'db-internal-uuid-999',
    tripNumber: 'PED-1001, PED-1002',
    orderNumbers: ['PED-1001', 'PED-1002'],
    puxadaDate: '2026-11-28',
    agendamentoDateTime: '2026-11-28T14:30',
    agendamentoImageUrl: 'https://storage.googleapis.com/.../sched.png',
    produtosImageUrl: 'https://storage.googleapis.com/.../prod.png',
    departureDate: '2026-11-28T08:00',
    driverId: 'drv-1',
    driverCode: 'MOT-01',
    driverName: 'Carlos Silva',
    factoryId: 'fac-1',
    factoryCode: 'FAB-01',
    factoryName: 'Ambev Jundiaí',
    factoryUf: 'SP',
    vehicleId: 'veh-1',
    vehiclePlate: 'BRA2E19',
    status: 'PROGRAMADA',
    createdBy: 'admin-uid',
    createdByName: 'Administrador',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const display = formatTripDisplay(trip);
  assert.equal(display, 'PED-1001, PED-1002');
  assert.doesNotMatch(display, /db-internal-uuid-999/);
});
