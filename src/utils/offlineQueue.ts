import type { GpsCoordinates, OccurrenceType, TripStepKey } from '../types.ts';

const QUEUE_KEY = 'ppb_driver_offline_queue_v1';

export type OfflineQueuedAction =
  | {
      kind: 'START_TRIP';
      clientEventId: string;
      localTripId?: string;
      queuedAt: string;
      factoryId: string;
      vehicleId: string;
      startKm?: number;
      notes?: string;
      gps?: GpsCoordinates | null;
    }
  | {
      kind: 'ASSUME_TRIP';
      clientEventId: string;
      queuedAt: string;
      tripId: string;
      startKm?: number;
      gps?: GpsCoordinates | null;
    }
  | {
      kind: 'ADVANCE_STEP';
      clientEventId: string;
      queuedAt: string;
      tripId: string;
      step: TripStepKey;
      startKm?: number;
      endKm?: number;
      kmDriven?: number;
      notes?: string;
      gps?: GpsCoordinates | null;
    }
  | {
      kind: 'CREATE_OCCURRENCE';
      clientEventId: string;
      queuedAt: string;
      tripId: string;
      type: OccurrenceType;
      description: string;
      photoDataUrl?: string;
      gps?: GpsCoordinates | null;
      stepAtOccurrence?: TripStepKey;
    };

export function readOfflineQueue(): OfflineQueuedAction[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueuedAction[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineAction(action: OfflineQueuedAction): OfflineQueuedAction[] {
  const current = readOfflineQueue();
  if (current.some((item) => item.clientEventId === action.clientEventId)) {
    return current;
  }
  const next = [...current, action];
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues gracefully
  }
  return next;
}

export function replaceOfflineQueue(actions: OfflineQueuedAction[]): void {
  try {
    if (actions.length === 0) {
      window.localStorage.removeItem(QUEUE_KEY);
    } else {
      window.localStorage.setItem(QUEUE_KEY, JSON.stringify(actions));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOfflineQueue(): void {
  try {
    window.localStorage.removeItem(QUEUE_KEY);
  } catch {
    // Ignore
  }
}

export function createClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ev-${crypto.randomUUID()}`;
  }
  return `ev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
