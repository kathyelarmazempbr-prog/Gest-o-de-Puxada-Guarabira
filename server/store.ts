import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  INITIAL_DRIVERS,
  INITIAL_FACTORIES,
  INITIAL_SETTINGS,
  INITIAL_VEHICLES,
} from '../src/data/seed.ts';
import type {
  AuditLog,
  Driver,
  DriverTimeOff,
  Factory,
  GoalConfig,
  ImportBatchLog,
  MealRecord,
  MileageRecord,
  Occurrence,
  PlatformSettings,
  Trip,
  UserAccount,
  Vehicle,
} from '../src/types.ts';

export interface StoredUser extends UserAccount {
  passwordHash: string;
}

export interface PersistedDatabase {
  users: StoredUser[];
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
  auditLogs: AuditLog[];
  settings: PlatformSettings;
}

function resolveDbPaths(): { dataDir: string; dbFile: string } {
  const custom = process.env.LOGISTICS_DB_PATH?.trim();
  if (custom) {
    const abs = path.resolve(custom);
    return { dataDir: path.dirname(abs), dbFile: abs };
  }
  const dataDir = path.resolve(process.cwd(), 'data');
  return { dataDir, dbFile: path.join(dataDir, 'logistics-db.json') };
}

function createInitialDatabase(): PersistedDatabase {
  return {
    users: [],
    factories: structuredClone(INITIAL_FACTORIES),
    drivers: structuredClone(INITIAL_DRIVERS),
    vehicles: structuredClone(INITIAL_VEHICLES),
    trips: [],
    timeOffs: [],
    occurrences: [],
    mileageLogs: [],
    mealExpenses: [],
    goals: [],
    importBatches: [],
    auditLogs: [],
    settings: structuredClone(INITIAL_SETTINGS),
  };
}

let cachedDb: PersistedDatabase | null = null;
let cachedPath: string | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export function resetDbCacheForTests(): void {
  cachedDb = null;
  cachedPath = null;
}

function ensureLoaded(): PersistedDatabase {
  const { dataDir, dbFile } = resolveDbPaths();
  if (cachedDb && cachedPath === dbFile) return cachedDb;
  fs.mkdirSync(dataDir, { recursive: true });
  if (fs.existsSync(dbFile)) {
    try {
      const raw = fs.readFileSync(dbFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
      const base = createInitialDatabase();
      const loadedUsers = Array.isArray(parsed.users) ? parsed.users : base.users;
      for (const u of loadedUsers) {
        if (!u.matricula) {
          u.matricula = u.email ? u.email.split('@')[0].toUpperCase() : u.id.slice(0, 8).toUpperCase();
        }
      }
      cachedDb = {
        users: loadedUsers,
        factories: Array.isArray(parsed.factories) ? parsed.factories : base.factories,
        drivers: Array.isArray(parsed.drivers) ? parsed.drivers : base.drivers,
        vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : base.vehicles,
        trips: Array.isArray(parsed.trips) ? parsed.trips : base.trips,
        timeOffs: Array.isArray(parsed.timeOffs) ? parsed.timeOffs : base.timeOffs,
        occurrences: Array.isArray(parsed.occurrences) ? parsed.occurrences : base.occurrences,
        mileageLogs: Array.isArray(parsed.mileageLogs) ? parsed.mileageLogs : base.mileageLogs,
        mealExpenses: Array.isArray(parsed.mealExpenses) ? parsed.mealExpenses : base.mealExpenses,
        goals: Array.isArray(parsed.goals) ? parsed.goals : base.goals,
        importBatches: Array.isArray(parsed.importBatches) ? parsed.importBatches : base.importBatches,
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : base.auditLogs,
        settings: parsed.settings
          ? {
              ...base.settings,
              ...parsed.settings,
              requireGpsOnDriverEvents:
                typeof parsed.settings.requireGpsOnDriverEvents === 'boolean'
                  ? parsed.settings.requireGpsOnDriverEvents
                  : base.settings.requireGpsOnDriverEvents,
              allowSimultaneousDriverTrips:
                typeof parsed.settings.allowSimultaneousDriverTrips === 'boolean'
                  ? parsed.settings.allowSimultaneousDriverTrips
                  : base.settings.allowSimultaneousDriverTrips,
              tripDelayAlertHours:
                typeof parsed.settings.tripDelayAlertHours === 'number' &&
                parsed.settings.tripDelayAlertHours > 0
                  ? parsed.settings.tripDelayAlertHours
                  : base.settings.tripDelayAlertHours,
              kpiDefinitions:
                Array.isArray(parsed.settings.kpiDefinitions) && parsed.settings.kpiDefinitions.length > 0
                  ? parsed.settings.kpiDefinitions.map((k) => {
                      if (k.code === 'TMC') {
                        return {
                          ...k,
                          name: 'Tempo Médio de Carregamento',
                          description: 'Tempo médio utilizado no carregamento (entre a entrada no carregamento e a saída da fábrica).',
                          formulaLabel: 'Média de (Saída da Fábrica − Entrada no Carregamento)',
                          startEvent: 'unloadingStartDate',
                          endEvent: 'factoryDepartureDate',
                        };
                      }
                      if (k.code === 'TMA' && k.formulaLabel?.includes('Saída do Carregamento')) {
                        return {
                          ...k,
                          description: 'Tempo médio de atendimento na fábrica (entre a chegada na fábrica e a saída da fábrica).',
                          formulaLabel: 'Média de (Saída da Fábrica − Chegada na Fábrica)',
                          startEvent: 'arrivalDate',
                          endEvent: 'factoryDepartureDate',
                        };
                      }
                      return k;
                    })
                  : base.settings.kpiDefinitions,
              requiredTripFields: Array.isArray(parsed.settings.requiredTripFields)
                ? parsed.settings.requiredTripFields
                : base.settings.requiredTripFields,
            }
          : base.settings,
      };
      cachedPath = dbFile;
      return cachedDb;
    } catch {
      cachedDb = createInitialDatabase();
      cachedPath = dbFile;
      persistSync(cachedDb);
      return cachedDb;
    }
  }
  cachedDb = createInitialDatabase();
  cachedPath = dbFile;
  persistSync(cachedDb);
  return cachedDb;
}

function persistSync(db: PersistedDatabase): void {
  const { dataDir, dbFile } = resolveDbPaths();
  fs.mkdirSync(dataDir, { recursive: true });
  const tmpFile = `${dbFile}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, dbFile);
}

async function persistAsync(db: PersistedDatabase): Promise<void> {
  const { dataDir, dbFile } = resolveDbPaths();
  await fs.promises.mkdir(dataDir, { recursive: true });
  const tmpFile = `${dbFile}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  await fs.promises.rename(tmpFile, dbFile);
}

export function readDb(): PersistedDatabase {
  return ensureLoaded();
}

export function mutateDb<T>(mutator: (db: PersistedDatabase) => T): Promise<T> {
  const next = writeQueue.then(async () => {
    const db = ensureLoaded();
    const result = mutator(db);
    await persistAsync(db);
    return result;
  });
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function appendAuditLog(
  db: PersistedDatabase,
  entry: Omit<AuditLog, 'id' | 'createdAt'>
): void {
  const log: AuditLog = {
    id: `log-${crypto.randomUUID()}`,
    ...entry,
    createdAt: new Date().toISOString(),
  };
  db.auditLogs.unshift(log);
  if (db.auditLogs.length > 1000) {
    db.auditLogs = db.auditLogs.slice(0, 1000);
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function sanitizeUser(user: StoredUser): UserAccount {
  return {
    id: user.id,
    matricula: user.matricula || (user.email ? user.email.split('@')[0].toUpperCase() : user.id.slice(0, 8).toUpperCase()),
    name: user.name,
    funcao: user.funcao,
    email: user.email,
    role: user.role,
    driverId: user.driverId,
    driverCode: user.driverCode,
    firebaseUid: user.firebaseUid,
    avatarUrl: user.avatarUrl,
    authProvider: user.authProvider,
    active: user.active,
    blocked: Boolean(user.blocked),
    passwordResetByAdmin: Boolean(user.passwordResetByAdmin),
    passwordUpdatedAt: user.passwordUpdatedAt,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}
