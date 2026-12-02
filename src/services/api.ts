import type {
  AuditLog,
  DataOriginSource,
  Driver,
  DriverTimeOff,
  EntityStatus,
  Factory,
  GoalConfig,
  GoalScope,
  GpsCoordinates,
  ImportBatchLog,
  ImportDataType,
  MealRecord,
  MealType,
  MileageRecord,
  MileageValidationStatus,
  Occurrence,
  OccurrenceType,
  PlatformSettings,
  TimeOffStatus,
  Trip,
  TripStatus,
  TripStepKey,
  UserAccount,
  UserRole,
  Vehicle,
  VehicleLastKmSummary,
} from '../types.ts';
import type { ImportPreviewReport } from '../utils/logisticsModules.ts';
import type { OfflineQueuedAction } from '../utils/offlineQueue.ts';
import type { ScheduleConflictItem, ScheduleConflictReport } from '../utils/scheduling.ts';

export interface AuthStatusResponse {
  bootstrapped: boolean;
  envPasscodeConfigured: boolean;
}

export interface AuthSessionResponse {
  token: string;
  user: UserAccount;
}

export interface OperationalDataResponse {
  factories: Factory[];
  drivers: Driver[];
  vehicles: Vehicle[];
  trips: Trip[];
  timeOffs: DriverTimeOff[];
  occurrences: Occurrence[];
  mileageLogs: MileageRecord[];
  mealExpenses: MealRecord[];
  goals: GoalConfig[];
  importBatches: ImportBatchLog[];
  settings: PlatformSettings;
  auditLogs: AuditLog[];
  users: UserAccount[];
  activeVehicleIds?: string[];
  vehicleLastKmMap?: Record<string, VehicleLastKmSummary>;
}

// Token held strictly in JS memory (never localStorage/sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' &&
      data !== null &&
      'error' in data &&
      typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Erro HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  getAuthStatus: () => request<AuthStatusResponse>('/api/auth/status'),

  bootstrapAdmin: (payload: { matricula: string; name: string; email?: string; password: string; passcode?: string }) =>
    request<AuthSessionResponse>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { matricula: string; password: string }) =>
    request<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  firebaseLogin: (idToken: string) =>
    request<AuthSessionResponse>('/api/auth/firebase-login', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    }),

  getMe: () => request<{ user: UserAccount }>('/api/auth/me'),

  getData: () => request<OperationalDataResponse>('/api/data'),

  // Driver Real-Time Operations (drivers assume assigned trips and execute 5 sequential steps)
  driverAssumeTrip: (
    tripId: string,
    payload?: { startKm?: number; gps?: GpsCoordinates | null; clientEventId?: string }
  ) =>
    request<Trip>(`/api/driver/trips/${encodeURIComponent(tripId)}/assume`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  driverRequestAdjustment: (tripId: string, reason: string) =>
    request<Trip>(`/api/driver/trips/${encodeURIComponent(tripId)}/request-adjustment`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  driverAdvanceStep: (
    tripId: string,
    payload: {
      step: TripStepKey;
      startKm?: number;
      endKm?: number;
      kmDriven?: number;
      notes?: string;
      gps?: GpsCoordinates | null;
      clientEventId?: string;
    }
  ) =>
    request<Trip>(`/api/driver/trips/${encodeURIComponent(tripId)}/advance`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  driverSyncBatch: (actions: OfflineQueuedAction[]) =>
    request<{ syncedIds: string[]; failed: Array<{ clientEventId: string; error: string }> }>(
      '/api/driver/trips/sync-batch',
      {
        method: 'POST',
        body: JSON.stringify({ actions }),
      }
    ),

  updateOwnDriverProfile: (payload: { avatarUrl?: string | null }) =>
    request<{ user: UserAccount; driver?: Driver | null }>('/api/driver/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Admin Scheduling & Time-Offs (Folgas)
  checkScheduleConflicts: (payload: {
    tripIdToIgnore?: string;
    driverId: string;
    vehicleId: string;
    scheduledDate: string;
    scheduledTime?: string;
    overrideTimeOff?: boolean;
  }) =>
    request<ScheduleConflictReport>('/api/schedules/check-conflicts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createSchedule: (payload: {
    tripNumber?: string;
    driverId: string;
    factoryId: string;
    vehicleId: string;
    scheduledDate: string;
    scheduledTime?: string;
    agendamentoStartTime?: string;
    agendamentoEndTime?: string;
    startKm?: number;
    notes?: string;
    overrideTimeOff?: boolean;
  }) =>
    request<Trip>('/api/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSchedule: (
    id: string,
    payload: Partial<{
      driverId: string;
      factoryId: string;
      vehicleId: string;
      scheduledDate: string;
      scheduledTime: string;
      agendamentoStartTime: string;
      agendamentoEndTime: string;
      startKm: number;
      notes: string;
      status: TripStatus;
      overrideTimeOff: boolean;
      clearAdjustmentRequest: boolean;
    }>
  ) =>
    request<Trip>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  createTimeOff: (payload: {
    driverId: string;
    date: string;
    endDate?: string;
    status?: TimeOffStatus;
    reason?: string;
    notes?: string;
  }) =>
    request<{ timeOff: DriverTimeOff; conflicts: ScheduleConflictItem[] }>('/api/time-offs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTimeOff: (
    id: string,
    payload: Partial<{
      driverId: string;
      date: string;
      endDate: string;
      status: TimeOffStatus;
      reason: string;
      notes: string;
    }>
  ) =>
    request<{ timeOff: DriverTimeOff; conflicts: ScheduleConflictItem[] }>(
      `/api/time-offs/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteTimeOff: (id: string) =>
    request<{ ok: boolean }>(`/api/time-offs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Factories
  createFactory: (payload: { code: string; name: string; uf: string; status: EntityStatus; notes?: string }) =>
    request<Factory>('/api/factories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFactory: (id: string, payload: Partial<{ name: string; uf: string; status: EntityStatus; notes: string }>) =>
    request<Factory>(`/api/factories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Drivers
  createDriver: (payload: { code: string; name: string; status: EntityStatus; notes?: string; avatarUrl?: string }) =>
    request<Driver>('/api/drivers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateDriver: (
    id: string,
    payload: Partial<{ code: string; name: string; status: EntityStatus; notes: string; avatarUrl: string | null }>
  ) =>
    request<Driver>(`/api/drivers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Vehicles
  createVehicle: (payload: { plate: string; model?: string; status: EntityStatus; notes?: string }) =>
    request<Vehicle>('/api/vehicles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateVehicle: (
    id: string,
    payload: Partial<{ plate: string; model: string; status: EntityStatus; notes: string }>
  ) =>
    request<Vehicle>(`/api/vehicles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Trips
  createTrip: (payload: {
    tripNumber: string;
    orderNumbers?: string[];
    scheduledDate?: string;
    scheduledTime?: string;
    agendamentoStartTime?: string;
    agendamentoEndTime?: string;
    puxadaDate?: string;
    agendamentoDateTime?: string;
    agendamentoImageUrl?: string;
    agendamentoStoragePath?: string;
    produtosImageUrl?: string;
    produtosStoragePath?: string;
    driverId: string;
    factoryId: string;
    vehicleId: string;
    departureDate?: string;
    arrivalDate?: string;
    status: TripStatus;
    waitStartDate?: string;
    unloadingStartDate?: string;
    unloadingEndDate?: string;
    factoryDepartureDate?: string;
    unloadingDate?: string;
    returnDate?: string;
    endDate?: string;
    startKm?: number;
    endKm?: number;
    kmDriven?: number;
    totalDurationHours?: number;
    notes?: string;
    occurrenceSummary?: string;
  }) =>
    request<Trip>('/api/trips', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadAttachment: async (
    file: File | Blob,
    folder: 'agendamentos' | 'produtos' | 'refeicoes',
    filename?: string
  ) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (memoryToken) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }
    const res = await fetch('/api/storage/upload', {
      method: 'POST',
      headers,
      body: JSON.stringify({ fileDataUrl: dataUrl, folder, filename }),
    });
    const text = await res.text();
    let data: any = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: text };
      }
    }
    if (!res.ok) {
      throw new Error(data.error || `Erro ao enviar anexo (${res.status})`);
    }
    return data as { url: string; storagePath: string };
  },

  updateTrip: (id: string, payload: Record<string, unknown>) =>
    request<Trip>(`/api/trips/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminCorrectTrip: (id: string, payload: Record<string, unknown> & { justification: string }) =>
    request<Trip>(`/api/trips/${encodeURIComponent(id)}/admin-correct`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteTrip: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/trips/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Occurrences
  createOccurrence: (payload: {
    tripId: string;
    date?: string;
    type: OccurrenceType;
    description: string;
    photoDataUrl?: string;
    gps?: GpsCoordinates | null;
    stepAtOccurrence?: TripStepKey;
  }) =>
    request<Occurrence>('/api/occurrences', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteOccurrence: (id: string) =>
    request<{ ok: boolean }>(`/api/occurrences/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Users & Settings
  createUser: (payload: {
    matricula: string;
    name: string;
    funcao?: string;
    email?: string;
    role: UserRole;
    password: string;
    driverId?: string;
    avatarUrl?: string;
  }) =>
    request<UserAccount>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    id: string,
    payload: Partial<{
      matricula: string;
      name: string;
      funcao: string;
      email: string;
      role: UserRole;
      active: boolean;
      password: string;
      driverId: string;
      avatarUrl: string | null;
    }>
  ) =>
    request<UserAccount>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteUser: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Mileage (Quilometragem)
  createMileage: (payload: {
    vehicleId: string;
    driverId?: string;
    tripId?: string;
    date: string;
    startKm: number;
    endKm: number;
    originSource?: DataOriginSource;
    notes?: string;
  }) =>
    request<MileageRecord>('/api/mileage', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  validateMileage: (
    id: string,
    payload: {
      validationStatus: MileageValidationStatus;
      divergenceReason?: string;
      notes?: string;
    }
  ) =>
    request<MileageRecord>(`/api/mileage/${encodeURIComponent(id)}/validate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteMileage: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/mileage/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Meals (Despesas de Refeições)
  createMeal: (payload: {
    driverId?: string;
    tripId?: string;
    date: string;
    mealType: MealType;
    amount: number;
    location?: string;
    notes?: string;
    receiptUrl?: string;
    receiptStoragePath?: string;
  }) =>
    request<MealRecord>('/api/meals', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMeal: (
    id: string,
    payload: Partial<{
      tripId: string;
      date: string;
      mealType: MealType;
      amount: number;
      location: string;
      notes: string;
      receiptUrl: string;
      receiptStoragePath: string;
    }>
  ) =>
    request<MealRecord>(`/api/meals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteMeal: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/meals/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Goals (Metas por Competência)
  saveGoal: (payload: {
    scope: GoalScope;
    targetEntityId: string;
    periodKey: string;
    targetTrips?: number;
    targetKm?: number;
    targetTmvHours?: number;
    targetTmaHours?: number;
    targetTmcHours?: number;
    targetTmeHours?: number;
    maxMealExpense?: number;
    targetScheduleCompliancePct?: number;
    notes?: string;
  }) =>
    request<GoalConfig>('/api/goals', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteGoal: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/goals/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Import Center (Excel / CSV)
  previewImport: (payload: {
    importType: ImportDataType;
    rows: Array<Record<string, unknown>>;
    mapping: Record<string, string>;
    allowOverwriteRealtime?: boolean;
  }) =>
    request<ImportPreviewReport>('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  commitImport: (payload: {
    importType: ImportDataType;
    fileName: string;
    rows: Array<Record<string, unknown>>;
    mapping: Record<string, string>;
    allowOverwriteRealtime?: boolean;
  }) =>
    request<ImportBatchLog>('/api/imports/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSettings: (payload: Partial<PlatformSettings>) =>
    request<PlatformSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
};

export function subscribeRealtimeSocket(
  onEvent: (event: { type: string; payload?: Record<string, unknown> }) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  const token = memoryToken;
  if (!token || typeof window === 'undefined') {
    return () => undefined;
  }

  let closed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function connect() {
    if (closed || !memoryToken) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(memoryToken)}`;
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      onStatusChange?.(true);
    };

    socket.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { type?: string; payload?: Record<string, unknown> };
        if (parsed.type && parsed.type !== 'CONNECTED') {
          onEvent({ type: parsed.type, payload: parsed.payload });
        }
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onclose = () => {
      onStatusChange?.(false);
      if (!closed) {
        reconnectTimer = setTimeout(connect, 3000);
      }
    };

    socket.onerror = () => {
      socket?.close();
    };
  }

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    socket?.close();
    onStatusChange?.(false);
  };
}
