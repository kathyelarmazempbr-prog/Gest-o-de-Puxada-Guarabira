import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  AlertTriangle,
  Award,
  Building2,
  Calendar,
  CalendarDays,
  CalendarOff,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Eye,
  FileText,
  Gauge,
  Home,
  LogOut,
  MessageSquarePlus,
  Navigation,
  Receipt,
  RefreshCw,
  Route,
  Target,
  Truck,
  Utensils,
  Wifi,
  X,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { DriverOccurrenceModal } from '../components/DriverOccurrenceModal.tsx';
import { TripStatusBadge } from '../components/StatusBadge.tsx';
import { TripTimelineModal } from '../components/TripTimelineModal.tsx';
import { api } from '../services/api.ts';
import type { OperationalDataResponse } from '../services/api.ts';
import {
  mirrorMealToFirestore,
  mirrorMileageToFirestore,
  mirrorOccurrenceToFirestore,
  mirrorTripAssumeToFirestore,
  mirrorTripStepToFirestore,
} from '../services/firestoreSync.ts';
import { uploadTripImage } from '../services/storage.ts';
import type {
  Driver,
  GpsCoordinates,
  MealType,
  OccurrenceType,
  Trip,
  TripStepKey,
  UserAccount,
} from '../types.ts';
import {
  computeTripTimeline,
  formatChronometer,
  formatCompactElapsed,
  getDriverOperationalBadge,
  getNextAllowedStep,
  isTripActive,
  STEP_METADATA,
} from '../utils/liveOperations.ts';
import { formatKpiValue } from '../utils/kpiEngine.ts';
import {
  computeDriverGoalProgressRows,
  computeKmDriven,
  MEAL_TYPE_LABELS,
  MILEAGE_STATUS_META,
} from '../utils/logisticsModules.ts';
import {
  createClientEventId,
  enqueueOfflineAction,
  readOfflineQueue,
  replaceOfflineQueue,
} from '../utils/offlineQueue.ts';
import type { OfflineQueuedAction } from '../utils/offlineQueue.ts';
import {
  buildWeeklyAgenda,
  canDriverAssumeTrip,
  canDriverStartTripStep1,
  categorizeDriverTrips,
  formatScheduleWindowLabel,
  formatTripScheduleDisplay,
  getWeekStartMonday,
  resolveTripSchedule,
  TIME_OFF_STATUS_META,
  toDateKey,
  validateEndOdometer,
  validateStartOdometer,
} from '../utils/scheduling.ts';

interface DriverMobileAppProps {
  user: UserAccount;
  data: OperationalDataResponse | null;
  loadingData: boolean;
  wsConnected: boolean;
  onRefresh: () => Promise<void> | void;
  onLogout: () => void;
}

type DriverTab = 'painel' | 'viagens' | 'agenda' | 'lancamentos' | 'desempenho';
type TripListFilter = 'hoje' | 'proximas' | 'em_andamento' | 'concluidas' | 'canceladas';

function formatDateBr(dateKey?: string): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '—';
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

async function compressAvatarToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao processar imagem.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Erro ao ler imagem.'));
    reader.readAsDataURL(file);
  });
}

async function captureBrowserGps(): Promise<GpsCoordinates | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return null;
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy),
          capturedAt: new Date().toISOString(),
        });
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 3500, maximumAge: 60_000 }
    );
  });
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('network request');
}

function applyOfflineQueueOverlay(
  serverTrips: Trip[],
  actions: OfflineQueuedAction[],
  user: UserAccount
): Trip[] {
  if (actions.length === 0) return serverTrips;

  const trips = serverTrips.map((t) => ({
    ...t,
    events: t.events ? [...t.events] : [],
  }));

  for (const act of actions) {
    if (act.kind === 'ASSUME_TRIP') {
      const target = trips.find((t) => t.id === act.tripId);
      if (!target) continue;
      if (target.status === 'PROGRAMADA' || target.status === 'AGUARDANDO_INICIO') {
        target.status = 'ASSUMIDA';
        target.assumedAt = act.queuedAt;
        target.assumedBy = user.id;
        target.assumedByName = user.name;
        if (act.startKm !== undefined) {
          target.startKm = act.startKm;
          target.startKmRecordedAt = act.queuedAt;
          target.startKmRecordedBy = user.id;
          target.startKmRecordedByName = user.name;
        }
        target.pendingSync = true;
        target.lastEventAt = act.queuedAt;
        target.updatedAt = act.queuedAt;
      }
    } else if (act.kind === 'ADVANCE_STEP') {
      const target = trips.find((t) => t.id === act.tripId);
      if (!target) continue;
      if (target.events?.some((ev) => ev.clientEventId === act.clientEventId)) continue;
      const stepDef = STEP_METADATA[act.step];
      if (!stepDef) continue;

      if (act.step === 'SAIDA_REVENDA') {
        target.departureDate = act.queuedAt;
        if (act.startKm !== undefined && target.startKm === undefined) {
          target.startKm = act.startKm;
          target.startKmRecordedAt = act.queuedAt;
          target.startKmRecordedBy = user.id;
          target.startKmRecordedByName = user.name;
        }
      } else if (act.step === 'CHEGADA_FABRICA') {
        target.arrivalDate = act.queuedAt;
        target.waitStartDate = act.queuedAt;
      } else if (act.step === 'ENTRADA_CARREGAMENTO') {
        target.unloadingStartDate = act.queuedAt;
        target.unloadingDate = act.queuedAt;
      } else if (act.step === 'SAIDA_CARREGAMENTO') {
        target.unloadingEndDate = act.queuedAt;
        target.factoryDepartureDate = act.queuedAt;
      } else if (act.step === 'CHEGADA_REVENDA') {
        target.returnDate = act.queuedAt;
        target.endDate = act.queuedAt;
        if (act.endKm !== undefined) {
          target.endKm = act.endKm;
          target.endKmRecordedAt = act.queuedAt;
          target.endKmRecordedBy = user.id;
          target.endKmRecordedByName = user.name;
        }
        if (act.kmDriven !== undefined) {
          target.kmDriven = act.kmDriven;
        } else if (target.startKm !== undefined && act.endKm !== undefined && act.endKm >= target.startKm) {
          target.kmDriven = Math.round(act.endKm - target.startKm);
        }
      }

      target.status = stepDef.resultingStatus;
      target.pendingSync = true;
      target.lastEventAt = act.queuedAt;
      target.updatedAt = act.queuedAt;
      target.events = [
        ...(target.events ?? []),
        {
          id: `ev-${act.clientEventId}`,
          clientEventId: act.clientEventId,
          step: act.step,
          label: stepDef.label,
          resultingStatus: stepDef.resultingStatus,
          recordedAt: act.queuedAt,
          syncStatus: 'PENDENTE',
          recordedBy: user.id,
          recordedByName: user.name,
          gps: act.gps ?? null,
        },
      ];
    } else if (act.kind === 'CREATE_OCCURRENCE') {
      const target = trips.find((t) => t.id === act.tripId);
      if (target) {
        target.hasOccurrence = true;
        target.occurrenceSummary = act.description;
        target.pendingSync = true;
      }
    }
  }

  return trips;
}

export function DriverMobileApp({
  user,
  data,
  loadingData,
  wsConnected,
  onRefresh,
  onLogout,
}: DriverMobileAppProps) {
  const [activeTab, setActiveTab] = useState<DriverTab>('painel');
  const [tripListFilter, setTripListFilter] = useState<TripListFilter>('hoje');
  const [agendaWeekRef, setAgendaWeekRef] = useState(() => new Date());

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingQueue, setPendingQueue] = useState<OfflineQueuedAction[]>(() => readOfflineQueue());
  const [syncingQueue, setSyncingQueue] = useState(false);

  // Start trip mandatory odometer modal state (NEVER prefilled)
  const [startKmModalState, setStartKmModalState] = useState<{
    trip: Trip;
    mode: 'assume' | 'step1';
  } | null>(null);
  const [startKmInput, setStartKmInput] = useState('');
  const [startKmError, setStartKmError] = useState<string | null>(null);

  // Finish trip form (mandatory endKm >= startKm)
  const [endKm, setEndKm] = useState('');
  const [endKmError, setEndKmError] = useState<string | null>(null);
  const [kmDrivenInput, setKmDrivenInput] = useState('');
  const [finishNotes, setFinishNotes] = useState('');

  // Adjustment request modal state
  const [adjustmentTrip, setAdjustmentTrip] = useState<Trip | null>(null);
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [sendingAdjustment, setSendingAdjustment] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(
    null
  );
  const [occModalOpen, setOccModalOpen] = useState(false);
  const [latestGps, setLatestGps] = useState<GpsCoordinates | null>(null);
  const [justCompletedTrip, setJustCompletedTrip] = useState<Trip | null>(null);
  const [viewingTimelineTrip, setViewingTimelineTrip] = useState<Trip | null>(null);

  // Driver KM & Meal expense self-service state
  const [drvKmVehicleId, setDrvKmVehicleId] = useState('');
  const [drvKmTripId, setDrvKmTripId] = useState('');
  const [drvKmDate, setDrvKmDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [drvKmStart, setDrvKmStart] = useState('');
  const [drvKmEnd, setDrvKmEnd] = useState('');
  const [drvKmNotes, setDrvKmNotes] = useState('');
  const [savingMileage, setSavingMileage] = useState(false);

  const [drvMealTripId, setDrvMealTripId] = useState('');
  const [drvMealDate, setDrvMealDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [drvMealType, setDrvMealType] = useState<MealType>('ALMOCO');
  const [drvMealAmount, setDrvMealAmount] = useState('');
  const [drvMealLocation, setDrvMealLocation] = useState('');
  const [drvMealNotes, setDrvMealNotes] = useState('');
  const [drvMealReceiptUrl, setDrvMealReceiptUrl] = useState('');
  const [drvMealReceiptPath, setDrvMealReceiptPath] = useState('');
  const [uploadingMealReceipt, setUploadingMealReceipt] = useState(false);
  const [savingMeal, setSavingMeal] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const syncPendingActions = useCallback(async () => {
    const currentQueue = readOfflineQueue();
    setPendingQueue(currentQueue);
    if (currentQueue.length === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return;
    }
    setSyncingQueue(true);
    try {
      const res = await api.driverSyncBatch(currentQueue);
      if (res.syncedIds.length > 0) {
        const syncedSet = new Set(res.syncedIds);
        const remaining = readOfflineQueue().filter((item) => !syncedSet.has(item.clientEventId));
        replaceOfflineQueue(remaining);
        setPendingQueue(remaining);
        setFeedback({
          type: 'success',
          text: `${res.syncedIds.length} registro(s) pendente(s) sincronizado(s) com sucesso.`,
        });
        await onRefresh();
      }
      if (res.failed.length > 0) {
        setFeedback({
          type: 'warning',
          text: `Alguns registros pendentes precisaram de atenção: ${res.failed[0].error}`,
        });
      }
    } catch {
      // Keep queue intact for next retry
    } finally {
      setSyncingQueue(false);
    }
  }, [onRefresh]);

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
      syncPendingActions();
    }
    function handleOffline() {
      setIsOnline(false);
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncPendingActions]);

  useEffect(() => {
    if (isOnline && pendingQueue.length > 0) {
      syncPendingActions();
    }
  }, [isOnline, pendingQueue.length, syncPendingActions]);

  const timeOffs = useMemo(() => data?.timeOffs ?? [], [data?.timeOffs]);

  const effectiveTrips = useMemo(
    () => applyOfflineQueueOverlay(data?.trips ?? [], pendingQueue, user),
    [data?.trips, pendingQueue, user]
  );

  const categorized = useMemo(
    () => categorizeDriverTrips(effectiveTrips, new Date(nowMs)),
    [effectiveTrips, nowMs]
  );

  const currentExecutionTrip = categorized.currentExecutionTrip;
  const nextScheduledTrip = categorized.nextScheduledTrip;

  const driverBadge = useMemo(() => {
    if (!user.driverId) {
      return { label: 'Sem vínculo', tone: 'warning' as const };
    }
    return getDriverOperationalBadge(effectiveTrips, user.driverId, timeOffs, new Date(nowMs));
  }, [effectiveTrips, user.driverId, timeOffs, nowMs]);

  const delayAlertHours = data?.settings.tripDelayAlertHours || 12;
  const activeTimeline = useMemo(
    () => (currentExecutionTrip ? computeTripTimeline(currentExecutionTrip, nowMs, delayAlertHours) : null),
    [currentExecutionTrip, nowMs, delayAlertHours]
  );
  const nextStep = useMemo(() => getNextAllowedStep(currentExecutionTrip), [currentExecutionTrip]);

  const assumeGuard = useMemo(() => {
    if (!nextScheduledTrip) return { allowed: false, reason: '' };
    return canDriverAssumeTrip(nextScheduledTrip, effectiveTrips, timeOffs, new Date(nowMs));
  }, [nextScheduledTrip, effectiveTrips, timeOffs, nowMs]);

  const step1Guard = useMemo(() => {
    if (!currentExecutionTrip || nextStep?.step !== 'SAIDA_REVENDA') return { allowed: true };
    return canDriverStartTripStep1(currentExecutionTrip, effectiveTrips, timeOffs, new Date(nowMs));
  }, [currentExecutionTrip, nextStep?.step, effectiveTrips, timeOffs, nowMs]);

  const myDriver = data?.drivers.find((d) => d.id === user.driverId);
  const driverDisplayCode = myDriver?.code || user.driverCode || '—';
  const driverAvatar = myDriver?.avatarUrl || user.avatarUrl;

  // Weekly agenda for Tab 3
  const agendaWeekStart = useMemo(() => getWeekStartMonday(agendaWeekRef), [agendaWeekRef]);
  const weeklyAgenda = useMemo(
    () => buildWeeklyAgenda(effectiveTrips, timeOffs, agendaWeekStart, new Date(nowMs)),
    [effectiveTrips, timeOffs, agendaWeekStart, nowMs]
  );

  const upcomingTimeOffs = useMemo(() => {
    const todayKey = toDateKey(new Date(nowMs));
    return timeOffs
      .filter((tf) => tf.status !== 'CANCELADA' && (tf.endDate || tf.date) >= todayKey)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [timeOffs, nowMs]);

  // Personal KPIs for Tab 4
  const personalStats = useMemo(() => {
    const completed = categorized.completed;
    let totalKm = 0;
    const tmvList: number[] = [];
    const tmeList: number[] = [];
    const tmaList: number[] = [];
    const tmcList: number[] = [];

    for (const t of completed) {
      if (typeof t.kmDriven === 'number' && Number.isFinite(t.kmDriven)) {
        totalKm += t.kmDriven;
      }
      const tl = computeTripTimeline(t, nowMs, delayAlertHours);
      if (tl.outboundMs !== null) tmvList.push(tl.outboundMs);
      if (tl.waitMs !== null) tmeList.push(tl.waitMs);
      if (tl.loadingMs !== null) tmaList.push(tl.loadingMs);
      if (tl.cycleMs !== null) tmcList.push(tl.cycleMs);
    }

    const avg = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((sum, v) => sum + v, 0) / arr.length : null;

    return {
      completedCount: completed.length,
      totalKm,
      avgTmvMs: avg(tmvList),
      avgTmeMs: avg(tmeList),
      avgTmaMs: avg(tmaList),
      avgTmcMs: avg(tmcList),
    };
  }, [categorized.completed, nowMs, delayAlertHours]);

  const driverGoalProgress = useMemo(() => {
    if (!user.driverId || !data) return null;
    const now = new Date(nowMs);
    const periodKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const drvObj: Driver = myDriver ?? {
      id: user.driverId,
      code: driverDisplayCode,
      name: user.name,
      status: 'ATIVO',
      createdAt: '',
      updatedAt: '',
    };
    const rows = computeDriverGoalProgressRows(
      [drvObj],
      effectiveTrips,
      data.mileageLogs ?? [],
      data.mealExpenses ?? [],
      data.goals ?? [],
      data.settings.kpiDefinitions ?? [],
      periodKey
    );
    return rows[0] ?? null;
  }, [user.driverId, user.name, driverDisplayCode, myDriver, data, effectiveTrips, nowMs]);

  const myMileageLogs = useMemo(() => data?.mileageLogs ?? [], [data?.mileageLogs]);
  const myMealExpenses = useMemo(() => data?.mealExpenses ?? [], [data?.mealExpenses]);
  const drvKmPreview = useMemo(() => {
    if (!drvKmStart || !drvKmEnd) return null;
    return computeKmDriven(Number(drvKmStart), Number(drvKmEnd));
  }, [drvKmStart, drvKmEnd]);

  useEffect(() => {
    if (!drvKmVehicleId) {
      const defaultVehicle =
        currentExecutionTrip?.vehicleId || nextScheduledTrip?.vehicleId || data?.vehicles[0]?.id || '';
      if (defaultVehicle) setDrvKmVehicleId(defaultVehicle);
    }
  }, [drvKmVehicleId, currentExecutionTrip?.vehicleId, nextScheduledTrip?.vehicleId, data?.vehicles]);

  async function handleDriverCreateMileage(e: FormEvent) {
    e.preventDefault();
    if (!drvKmVehicleId) {
      setFeedback({ type: 'error', text: 'Selecione o veículo para registrar a quilometragem.' });
      return;
    }
    const km = computeKmDriven(Number(drvKmStart), Number(drvKmEnd));
    if (km === null) {
      setFeedback({ type: 'error', text: 'KM final deve ser maior ou igual ao KM inicial.' });
      return;
    }
    setSavingMileage(true);
    setFeedback(null);
    try {
      const created = await api.createMileage({
        vehicleId: drvKmVehicleId,
        tripId: drvKmTripId || currentExecutionTrip?.id || undefined,
        date: drvKmDate,
        startKm: Number(drvKmStart),
        endKm: Number(drvKmEnd),
        originSource: 'TEMPO_REAL',
        notes: drvKmNotes.trim() || undefined,
      });
      mirrorMileageToFirestore(created).catch(() => undefined);
      setDrvKmStart('');
      setDrvKmEnd('');
      setDrvKmNotes('');
      setFeedback({
        type: 'success',
        text: `Quilometragem registrada (${created.kmDriven} km • ${MILEAGE_STATUS_META[created.validationStatus].label}).`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao registrar quilometragem.',
      });
    } finally {
      setSavingMileage(false);
    }
  }

  async function handleMealReceiptFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingMealReceipt(true);
    try {
      const uploaded = await uploadTripImage(file, 'refeicoes');
      setDrvMealReceiptUrl(uploaded.url);
      setDrvMealReceiptPath(uploaded.storagePath);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Falha ao enviar foto do comprovante.',
      });
    } finally {
      setUploadingMealReceipt(false);
    }
  }

  async function handleDriverCreateMeal(e: FormEvent) {
    e.preventDefault();
    const amount = Number(drvMealAmount.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      setFeedback({ type: 'error', text: 'Informe o valor da refeição em R$.' });
      return;
    }
    setSavingMeal(true);
    setFeedback(null);
    try {
      const created = await api.createMeal({
        tripId: drvMealTripId || currentExecutionTrip?.id || undefined,
        date: drvMealDate,
        mealType: drvMealType,
        amount,
        location: drvMealLocation.trim() || undefined,
        notes: drvMealNotes.trim() || undefined,
        receiptUrl: drvMealReceiptUrl || undefined,
        receiptStoragePath: drvMealReceiptPath || undefined,
      });
      mirrorMealToFirestore(created).catch(() => undefined);
      setDrvMealAmount('');
      setDrvMealLocation('');
      setDrvMealNotes('');
      setDrvMealReceiptUrl('');
      setDrvMealReceiptPath('');
      setFeedback({
        type: 'success',
        text: `Despesa de ${MEAL_TYPE_LABELS[created.mealType]} (R$ ${created.amount.toFixed(2)}) registrada!`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erro ao registrar despesa de refeição.',
      });
    } finally {
      setSavingMeal(false);
    }
  }

  async function resolveGpsForAction(): Promise<{ ok: boolean; gps: GpsCoordinates | null }> {
    const gps = await captureBrowserGps();
    if (gps) setLatestGps(gps);
    if (data?.settings.requireGpsOnDriverEvents && !gps) {
      setFeedback({
        type: 'error',
        text: 'A localização GPS é obrigatória nas configurações da operação. Autorize o GPS e tente novamente.',
      });
      return { ok: false, gps: null };
    }
    return { ok: true, gps };
  }

  async function handleAvatarUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressAvatarToDataUrl(file);
      await api.updateOwnDriverProfile({ avatarUrl: compressed });
      setFeedback({ type: 'success', text: 'Foto do perfil atualizada!' });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível atualizar sua foto.',
      });
    }
  }

  function openStartKmModal(trip: Trip, mode: 'assume' | 'step1') {
    if (submitting) return;
    setStartKmInput(''); // Nunca preencher automaticamente a quilometragem inicial
    setStartKmError(null);
    setStartKmModalState({ trip, mode });
  }

  async function handleConfirmStartKmModal(e: FormEvent) {
    e.preventDefault();
    if (!startKmModalState || submitting) return;

    const kmCheck = validateStartOdometer(startKmInput);
    if (!kmCheck.valid || kmCheck.value === undefined) {
      setStartKmError(kmCheck.error || 'Informe a quilometragem inicial válida.');
      return;
    }

    setStartKmError(null);
    if (startKmModalState.mode === 'assume') {
      const ok = await handleAssumeTrip(startKmModalState.trip, kmCheck.value);
      if (ok) {
        setStartKmModalState(null);
        setStartKmInput('');
      }
    } else {
      const ok = await executeAdvanceStep(kmCheck.value);
      if (ok) {
        setStartKmModalState(null);
        setStartKmInput('');
      }
    }
  }

  async function handleAssumeTrip(tripToAssume: Trip, startKmVal: number): Promise<boolean> {
    if (submitting) return false;
    setSubmitting(true);
    setFeedback(null);
    const clientEventId = createClientEventId();

    try {
      const gps = await captureBrowserGps();
      if (gps) setLatestGps(gps);

      if (!isOnline) {
        const updatedQueue = enqueueOfflineAction({
          kind: 'ASSUME_TRIP',
          clientEventId,
          queuedAt: new Date().toISOString(),
          tripId: tripToAssume.id,
          startKm: startKmVal,
          gps,
        });
        setPendingQueue(updatedQueue);
        setJustCompletedTrip(null);
        setActiveTab('painel');
        setFeedback({
          type: 'warning',
          text: `Viagem #${tripToAssume.tripNumber} iniciada offline com KM inicial ${startKmVal.toLocaleString('pt-BR')} km. Será sincronizada automaticamente.`,
        });
        return true;
      }

      const updated = await api.driverAssumeTrip(tripToAssume.id, {
        startKm: startKmVal,
        gps,
        clientEventId,
      });
      mirrorTripAssumeToFirestore(updated).catch(() => undefined);
      setJustCompletedTrip(null);
      setActiveTab('painel');
      setFeedback({
        type: 'success',
        text: `Viagem #${updated.tripNumber} iniciada com KM inicial ${startKmVal.toLocaleString('pt-BR')} km! Quando estiver pronto para sair, registre a Saída da Revenda.`,
      });
      await onRefresh();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const updatedQueue = enqueueOfflineAction({
          kind: 'ASSUME_TRIP',
          clientEventId,
          queuedAt: new Date().toISOString(),
          tripId: tripToAssume.id,
          startKm: startKmVal,
          gps: latestGps,
        });
        setPendingQueue(updatedQueue);
        setActiveTab('painel');
        setFeedback({
          type: 'warning',
          text: 'Conexão instável: início da viagem e KM inicial guardados offline para sincronização.',
        });
        return true;
      }
      const message = err instanceof Error ? err.message : 'Não foi possível iniciar a viagem.';
      setStartKmError(message);
      setFeedback({ type: 'error', text: message });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function executeAdvanceStep(overrideStartKm?: number): Promise<boolean> {
    if (!currentExecutionTrip || !nextStep || submitting) return false;

    const isFinalStep = nextStep.step === 'CHEGADA_REVENDA';
    let endKmNum: number | undefined;
    let kmDrivenNum: number | undefined;

    if (isFinalStep) {
      const endCheck = validateEndOdometer(currentExecutionTrip.startKm, endKm);
      if (!endCheck.valid || endCheck.value === undefined) {
        const errMsg = endCheck.error || 'Informe a quilometragem final válida para finalizar a viagem.';
        setEndKmError(errMsg);
        setFeedback({ type: 'error', text: errMsg });
        return false;
      }
      setEndKmError(null);
      endKmNum = endCheck.value;
      kmDrivenNum =
        endCheck.kmDriven !== undefined
          ? endCheck.kmDriven
          : kmDrivenInput !== ''
          ? Number(kmDrivenInput)
          : undefined;
    }

    setSubmitting(true);
    setFeedback(null);
    const clientEventId = createClientEventId();
    const notesClean = isFinalStep && finishNotes.trim() ? finishNotes.trim() : undefined;

    try {
      const gpsResult = await resolveGpsForAction();
      if (!gpsResult.ok) {
        setSubmitting(false);
        return false;
      }

      if (!isOnline) {
        const updatedQueue = enqueueOfflineAction({
          kind: 'ADVANCE_STEP',
          clientEventId,
          queuedAt: new Date().toISOString(),
          tripId: currentExecutionTrip.id,
          step: nextStep.step,
          startKm: overrideStartKm,
          endKm: endKmNum,
          kmDriven: kmDrivenNum,
          notes: notesClean,
          gps: gpsResult.gps,
        });
        setPendingQueue(updatedQueue);
        if (isFinalStep) {
          setEndKm('');
          setEndKmError(null);
          setKmDrivenInput('');
          setFinishNotes('');
        }
        setFeedback({
          type: 'warning',
          text: `Etapa "${nextStep.label}" salva localmente. Será sincronizada ao reconectar.`,
        });
        return true;
      }

      const updated = await api.driverAdvanceStep(currentExecutionTrip.id, {
        step: nextStep.step,
        startKm: overrideStartKm,
        endKm: endKmNum,
        kmDriven: kmDrivenNum,
        notes: notesClean,
        gps: gpsResult.gps,
        clientEventId,
      });

      mirrorTripStepToFirestore(updated, nextStep.step, gpsResult.gps).catch(() => undefined);

      if (isFinalStep) {
        setJustCompletedTrip(updated);
        setEndKm('');
        setEndKmError(null);
        setKmDrivenInput('');
        setFinishNotes('');
        setFeedback({
          type: 'success',
          text: `Viagem #${updated.tripNumber} concluída! KM final registrado e indicadores atualizados.`,
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        setFeedback({
          type: 'success',
          text: `${nextStep.label} registrada em tempo real!`,
        });
      }

      await onRefresh();
      return true;
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const updatedQueue = enqueueOfflineAction({
          kind: 'ADVANCE_STEP',
          clientEventId,
          queuedAt: new Date().toISOString(),
          tripId: currentExecutionTrip.id,
          step: nextStep.step,
          startKm: overrideStartKm,
          endKm: endKmNum,
          kmDriven: kmDrivenNum,
          notes: notesClean,
          gps: latestGps,
        });
        setPendingQueue(updatedQueue);
        setFeedback({
          type: 'warning',
          text: `Sem conexão: etapa "${nextStep.label}" salva na fila offline.`,
        });
        return true;
      }
      const message = err instanceof Error ? err.message : 'Erro ao registrar etapa.';
      if (overrideStartKm !== undefined) setStartKmError(message);
      if (isFinalStep) setEndKmError(message);
      setFeedback({ type: 'error', text: message });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdvanceStep() {
    if (!currentExecutionTrip || !nextStep || submitting) return;
    if (nextStep.step === 'SAIDA_REVENDA' && currentExecutionTrip.startKm === undefined) {
      openStartKmModal(currentExecutionTrip, 'step1');
      return;
    }
    await executeAdvanceStep();
  }

  async function handleSubmitAdjustmentRequest(e: FormEvent) {
    e.preventDefault();
    if (!adjustmentTrip || !adjustmentReason.trim()) return;
    setSendingAdjustment(true);
    try {
      await api.driverRequestAdjustment(adjustmentTrip.id, adjustmentReason.trim());
      setFeedback({
        type: 'success',
        text: `Solicitação de ajuste enviada ao administrador para a viagem #${adjustmentTrip.tripNumber}.`,
      });
      setAdjustmentTrip(null);
      setAdjustmentReason('');
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível enviar a solicitação.',
      });
    } finally {
      setSendingAdjustment(false);
    }
  }

  async function handleSubmitOccurrence(payload: {
    tripId: string;
    type: OccurrenceType;
    description: string;
    photoDataUrl?: string;
    gps?: GpsCoordinates | null;
    stepAtOccurrence?: TripStepKey;
  }) {
    const clientEventId = createClientEventId();
    const gpsToSend = payload.gps ?? (await captureBrowserGps());
    if (gpsToSend) setLatestGps(gpsToSend);

    if (!isOnline) {
      const updatedQueue = enqueueOfflineAction({
        kind: 'CREATE_OCCURRENCE',
        clientEventId,
        queuedAt: new Date().toISOString(),
        tripId: payload.tripId,
        type: payload.type,
        description: payload.description,
        photoDataUrl: payload.photoDataUrl,
        gps: gpsToSend,
        stepAtOccurrence: payload.stepAtOccurrence,
      });
      setPendingQueue(updatedQueue);
      setFeedback({
        type: 'warning',
        text: 'Ocorrência salva localmente. Será enviada à central assim que houver internet.',
      });
      return;
    }

    try {
      const occ = await api.createOccurrence({
        tripId: payload.tripId,
        type: payload.type,
        description: payload.description,
        photoDataUrl: payload.photoDataUrl,
        gps: gpsToSend,
        stepAtOccurrence: payload.stepAtOccurrence,
      });
      mirrorOccurrenceToFirestore(occ).catch(() => undefined);
      setFeedback({
        type: 'success',
        text: 'Ocorrência enviada para a Central de Operações em tempo real!',
      });
      await onRefresh();
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const updatedQueue = enqueueOfflineAction({
          kind: 'CREATE_OCCURRENCE',
          clientEventId,
          queuedAt: new Date().toISOString(),
          tripId: payload.tripId,
          type: payload.type,
          description: payload.description,
          photoDataUrl: payload.photoDataUrl,
          gps: gpsToSend,
          stepAtOccurrence: payload.stepAtOccurrence,
        });
        setPendingQueue(updatedQueue);
        setFeedback({
          type: 'warning',
          text: 'Sem conexão: ocorrência guardada offline para envio automático.',
        });
        return;
      }
      throw err;
    }
  }

  const badgeToneClass =
    driverBadge.tone === 'success'
      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
      : driverBadge.tone === 'danger'
      ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
      : driverBadge.tone === 'warning'
      ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
      : 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200';

  const completedSummaryTimeline = useMemo(
    () => (justCompletedTrip ? computeTripTimeline(justCompletedTrip, nowMs, delayAlertHours) : null),
    [justCompletedTrip, nowMs, delayAlertHours]
  );

  const filteredTripList = useMemo(() => {
    switch (tripListFilter) {
      case 'hoje':
        return categorized.today;
      case 'proximas':
        return categorized.upcoming;
      case 'em_andamento':
        return categorized.inProgress;
      case 'concluidas':
        return categorized.completed;
      case 'canceladas':
        return categorized.cancelled;
    }
  }, [tripListFilter, categorized]);

  const tripFilterCounts: Record<TripListFilter, number> = {
    hoje: categorized.today.length,
    proximas: categorized.upcoming.length,
    em_andamento: categorized.inProgress.length,
    concluidas: categorized.completed.length,
    canceladas: categorized.cancelled.length,
  };

  return (
    <div className="min-h-screen app-workspace-canvas text-slate-100 pb-24">
      {/* Sticky Driver Identity Header */}
      <header className="sticky top-0 z-30 bg-[#050C1D]/95 backdrop-blur-md border-b border-blue-500/20 px-4 py-3">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              {driverAvatar ? (
                <img
                  src={driverAvatar}
                  alt={user.name}
                  className="h-11 w-11 rounded-full object-cover border-2 border-cyan-400/60"
                />
              ) : (
                <div className="h-11 w-11 rounded-full bg-gradient-to-br from-[#1D4ED8] to-[#06B6D4] flex items-center justify-center text-sm font-extrabold text-white border border-cyan-300/40">
                  {getInitials(user.name)}
                </div>
              )}
              <label
                title="Alterar foto do perfil"
                className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-[#0B1736] border border-cyan-400/50 flex items-center justify-center text-cyan-300 cursor-pointer hover:bg-blue-600 hover:text-white"
              >
                <Camera className="h-2.5 w-2.5" />
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  aria-label="Alterar foto de perfil"
                  onChange={handleAvatarUpload}
                />
              </label>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <BrandLogo size="sm" />
                <p className="text-sm font-bold text-white truncate">{user.name}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-cyan-300 mt-0.5">
                <span>Cód. {driverDisplayCode}</span>
                <span className={`px-2 py-0.5 rounded-md border font-sans font-semibold ${badgeToneClass}`}>
                  {driverBadge.label}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            aria-label="Sair do aplicativo do motorista"
            className="p-2.5 rounded-xl bg-[#0B1736] border border-blue-500/25 text-slate-300 hover:text-rose-300 cursor-pointer shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 pt-4 space-y-4">
        {/* Sync & Connectivity Indicator */}
        <div
          className={`rounded-2xl px-4 py-2.5 border flex items-center justify-between gap-2 text-xs font-semibold ${
            !isOnline || pendingQueue.length > 0
              ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
              : 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isOnline ? <Wifi className="h-4 w-4 shrink-0" /> : <CloudOff className="h-4 w-4 shrink-0" />}
            <span className="truncate">
              {!isOnline
                ? 'OFFLINE — REGISTRO PENDENTE DE SINCRONIZAÇÃO'
                : pendingQueue.length > 0
                ? `ONLINE — ${pendingQueue.length} REGISTRO(S) PENDENTE(S)`
                : wsConnected
                ? 'ONLINE — SINCRONIZADO EM TEMPO REAL'
                : 'ONLINE — SINCRONIZADO'}
            </span>
          </div>

          {isOnline && pendingQueue.length > 0 ? (
            <button
              type="button"
              disabled={syncingQueue}
              onClick={syncPendingActions}
              className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 cursor-pointer"
            >
              {syncingQueue ? 'Enviando...' : 'Sincronizar'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onRefresh()}
              aria-label="Atualizar programação"
              className="p-1 rounded-lg hover:bg-white/10 text-slate-200 shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div
            role="status"
            className={`rounded-2xl px-4 py-3 border text-xs font-medium flex items-start justify-between gap-2 ${
              feedback.type === 'success'
                ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-100'
                : feedback.type === 'warning'
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-100'
                : 'bg-rose-500/15 border-rose-400/40 text-rose-100'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-white/70 hover:text-white font-bold cursor-pointer"
              aria-label="Fechar aviso"
            >
              ×
            </button>
          </div>
        )}

        {/* Unlinked Driver Warning */}
        {!user.driverId ? (
          <section className="rounded-2xl surface-card p-6 text-center space-y-2 border border-amber-400/35">
            <AlertTriangle className="h-8 w-8 text-amber-300 mx-auto" />
            <h2 className="text-base font-bold text-white">Conta de motorista sem vínculo</h2>
            <p className="text-xs text-slate-300">
              Peça ao administrador para vincular seu usuário ao seu cadastro de motorista na aba Configurações.
            </p>
          </section>
        ) : (
          <>
            {/* === TAB 1: MEU PAINEL === */}
            {activeTab === 'painel' && (
              <div className="space-y-4">
                {justCompletedTrip && completedSummaryTimeline && (
                  <section className="rounded-3xl surface-card-cyan border border-cyan-400/40 p-5 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-cyan-200 min-w-0">
                        <CheckCircle2 className="h-5 w-5 shrink-0" />
                        <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider truncate">
                          Viagem #{justCompletedTrip.tripNumber} Concluída
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setJustCompletedTrip(null)}
                        className="text-xs text-slate-300 hover:text-white underline cursor-pointer shrink-0"
                      >
                        Ocultar
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center font-mono">
                      <div className="rounded-xl bg-[#060E23]/80 p-2.5 border border-blue-500/20">
                        <span className="text-[10px] text-slate-400 block">TMV (Ida)</span>
                        <strong className="text-xs text-white">
                          {formatCompactElapsed(completedSummaryTimeline.outboundMs)}
                        </strong>
                      </div>
                      <div className="rounded-xl bg-[#060E23]/80 p-2.5 border border-blue-500/20">
                        <span className="text-[10px] text-slate-400 block">TME (Fila)</span>
                        <strong className="text-xs text-white">
                          {formatCompactElapsed(completedSummaryTimeline.waitMs)}
                        </strong>
                      </div>
                      <div className="rounded-xl bg-[#060E23]/80 p-2.5 border border-blue-500/20">
                        <span className="text-[10px] text-slate-400 block">TMA (Carga)</span>
                        <strong className="text-xs text-white">
                          {formatCompactElapsed(completedSummaryTimeline.loadingMs)}
                        </strong>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1 text-slate-200 font-mono">
                      <span>
                        Ciclo Total:{' '}
                        <strong className="text-cyan-300">
                          {formatCompactElapsed(completedSummaryTimeline.cycleMs)}
                        </strong>
                      </span>
                      {justCompletedTrip.kmDriven !== undefined && (
                        <span>
                          KM: <strong className="text-white">{justCompletedTrip.kmDriven} km</strong>
                        </span>
                      )}
                    </div>
                  </section>
                )}

                {currentExecutionTrip && activeTimeline && nextStep ? (
                  /* === CURRENT ASSUMED / IN-PROGRESS TRIP HERO === */
                  <section className="rounded-3xl surface-card-royal border border-cyan-400/35 p-5 space-y-5 shadow-2xl">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-200 min-w-0 leading-snug">
                          {currentExecutionTrip.status === 'ASSUMIDA'
                            ? 'VIAGEM ASSUMIDA — PRONTA PARA SAÍDA'
                            : 'MINHA VIAGEM ATUAL'}
                        </p>
                        <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#060E23]/70 border border-white/15 font-mono text-xs font-bold text-cyan-200 shrink-0">
                          <Truck className="h-3.5 w-3.5" />
                          {currentExecutionTrip.vehiclePlate}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {currentExecutionTrip.orderNumbers && currentExecutionTrip.orderNumbers.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-300">Pedido(s):</span>
                            {currentExecutionTrip.orderNumbers.map((order) => (
                              <span
                                key={order}
                                className="px-2 py-0.5 rounded-lg bg-blue-500/25 border border-cyan-400/40 font-mono text-sm font-extrabold text-cyan-200"
                              >
                                {order}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <h2 className="text-2xl font-extrabold font-mono text-white whitespace-nowrap">
                            #{currentExecutionTrip.tripNumber}
                          </h2>
                        )}
                        <TripStatusBadge status={currentExecutionTrip.status} />
                      </div>
                      <p className="text-xs text-blue-100">
                        {currentExecutionTrip.factoryCode} — {currentExecutionTrip.factoryName} (
                        {currentExecutionTrip.factoryUf})
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-cyan-200/90">
                        <span className="bg-[#050C1F]/60 px-2 py-0.5 rounded border border-cyan-400/25">
                          Agendamento: {formatTripScheduleDisplay(currentExecutionTrip)}
                        </span>
                        {currentExecutionTrip.startKm !== undefined && (
                          <span className="bg-emerald-500/15 text-emerald-200 px-2 py-0.5 rounded border border-emerald-400/30">
                            KM Inicial: {currentExecutionTrip.startKm.toLocaleString('pt-BR')} km
                          </span>
                        )}
                      </div>
                      {(currentExecutionTrip.agendamentoImageUrl || currentExecutionTrip.produtosImageUrl) && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setViewingTimelineTrip(currentExecutionTrip)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/20 border border-cyan-400/30 text-[11px] font-semibold text-cyan-200 hover:bg-blue-500/30 cursor-pointer"
                          >
                            <FileText className="h-3 w-3" /> Ver Documentos / Fotos da Carga
                          </button>
                        </div>
                      )}
                      {currentExecutionTrip.notes && (
                        <p className="text-xs text-blue-100/90 bg-[#050C1F]/60 rounded-xl px-3 py-2 border border-white/10">
                          Obs.: {currentExecutionTrip.notes}
                        </p>
                      )}
                    </div>

                    {/* Dual Live Chronometers */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-2xl bg-[#050C1F]/80 border border-white/15 p-3.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-blue-200 block">
                          Tempo Total
                        </span>
                        <span className="mt-1 block text-xl font-extrabold font-mono text-white tabular-nums">
                          {formatChronometer(activeTimeline.totalElapsedMs)}
                        </span>
                      </div>
                      <div className="rounded-2xl bg-[#050C1F]/80 border border-cyan-400/30 p-3.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200 block">
                          Etapa Atual
                        </span>
                        <span className="mt-1 block text-xl font-extrabold font-mono text-cyan-200 tabular-nums">
                          {formatChronometer(activeTimeline.currentStageElapsedMs)}
                        </span>
                      </div>
                    </div>

                    {/* 5-Stage Progress Stepper */}
                    <div className="rounded-2xl bg-[#050C1F]/75 border border-white/10 p-3.5 space-y-2.5">
                      {activeTimeline.stages.map((st) => {
                        const done = st.state === 'COMPLETED';
                        const current = st.state === 'CURRENT';
                        return (
                          <div
                            key={st.step}
                            className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${
                              current
                                ? 'bg-blue-600/30 border border-cyan-300/45 text-white font-semibold'
                                : done
                                ? 'text-slate-200'
                                : 'text-slate-500'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`h-6 w-6 rounded-full flex items-center justify-center font-mono text-[11px] font-bold shrink-0 ${
                                  done
                                    ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                                    : current
                                    ? 'bg-cyan-400 text-slate-950'
                                    : 'bg-slate-800 text-slate-500'
                                }`}
                              >
                                {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : st.order}
                              </span>
                              <span className="truncate">{st.label}</span>
                            </div>
                            <span className="font-mono text-[11px] shrink-0">
                              {done && st.recordedAt
                                ? new Date(st.recordedAt).toLocaleTimeString('pt-BR', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : current
                                ? 'Próxima etapa'
                                : 'Aguardando'}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {nextStep.step === 'SAIDA_REVENDA' && !step1Guard.allowed && (
                      <div className="rounded-2xl bg-rose-500/15 border border-rose-400/40 p-3.5 text-xs text-rose-100 flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 text-rose-300 shrink-0 mt-0.5" />
                        <span>{step1Guard.reason}</span>
                      </div>
                    )}

                    {/* Mandatory End Odometer & Notes on Final Step */}
                    {nextStep.step === 'CHEGADA_REVENDA' && (() => {
                      const liveEndCheck =
                        endKm !== '' ? validateEndOdometer(currentExecutionTrip.startKm, endKm) : null;
                      return (
                        <div className="rounded-2xl bg-[#050C1F]/85 border border-cyan-400/35 p-3.5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-200 flex items-center gap-1.5">
                              <Gauge className="h-3.5 w-3.5 text-cyan-300" />
                              Encerramento Obrigatório — Quilometragem Final
                            </p>
                            {currentExecutionTrip.startKm !== undefined && (
                              <span className="text-[11px] font-mono text-emerald-200 bg-emerald-500/15 border border-emerald-400/30 px-2 py-0.5 rounded">
                                KM Inicial: {currentExecutionTrip.startKm.toLocaleString('pt-BR')} km
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label htmlFor="drv-end-km" className="block text-[11px] font-semibold text-slate-200 mb-1">
                                KM Final do Hodômetro *
                              </label>
                              <input
                                id="drv-end-km"
                                type="number"
                                min={currentExecutionTrip.startKm ?? 0}
                                step="any"
                                required
                                value={endKm}
                                onChange={(e) => {
                                  setEndKm(e.target.value);
                                  setEndKmError(null);
                                }}
                                placeholder="Informe o KM final do painel"
                                className="w-full rounded-xl bg-[#060E23] border border-cyan-400/35 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-300 focus:outline-none"
                              />
                            </div>

                            <div>
                              <span className="block text-[11px] text-slate-300 mb-1">
                                KM Rodados Calculados
                              </span>
                              <div className="w-full rounded-xl bg-[#060E23]/80 border border-blue-500/25 px-3 py-2 text-sm font-mono font-bold text-cyan-300">
                                {liveEndCheck?.valid && liveEndCheck.kmDriven !== undefined
                                  ? `${liveEndCheck.kmDriven.toLocaleString('pt-BR')} km`
                                  : currentExecutionTrip.startKm !== undefined
                                  ? 'Calculado ao informar KM final'
                                  : '—'}
                              </div>
                            </div>
                          </div>

                          {currentExecutionTrip.startKm === undefined && (
                            <div>
                              <label htmlFor="drv-km-driven" className="block text-[11px] text-slate-300 mb-1">
                                KM Rodados (caso a viagem não tenha KM inicial)
                              </label>
                              <input
                                id="drv-km-driven"
                                type="number"
                                min={0}
                                value={kmDrivenInput}
                                onChange={(e) => setKmDrivenInput(e.target.value)}
                                placeholder="Ex.: 240"
                                className="w-full rounded-xl bg-[#060E23] border border-blue-500/30 px-3 py-2 text-sm font-mono text-white"
                              />
                            </div>
                          )}

                          {(endKmError || (liveEndCheck && !liveEndCheck.valid)) && (
                            <p role="alert" className="text-xs text-rose-300 font-medium">
                              {endKmError || liveEndCheck?.error}
                            </p>
                          )}

                          <div>
                            <label htmlFor="drv-finish-notes" className="block text-[11px] text-slate-300 mb-1">
                              Observações finais (opcional)
                            </label>
                            <input
                              id="drv-finish-notes"
                              type="text"
                              value={finishNotes}
                              onChange={(e) => setFinishNotes(e.target.value)}
                              placeholder="Alguma observação sobre o retorno?"
                              className="w-full rounded-xl bg-[#060E23] border border-blue-500/30 px-3 py-2 text-xs text-white"
                            />
                          </div>
                        </div>
                      );
                    })()}

                    {/* Single Sequential Primary Action */}
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        disabled={
                          submitting || (nextStep.step === 'SAIDA_REVENDA' && !step1Guard.allowed)
                        }
                        onClick={handleAdvanceStep}
                        className="w-full min-h-14 px-5 py-4 rounded-2xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] hover:from-[#38BDF8] hover:to-[#60A5FA] text-slate-950 font-extrabold text-sm sm:text-base shadow-xl shadow-blue-950/50 transition-all cursor-pointer disabled:opacity-45 flex items-center justify-center gap-2"
                      >
                        <Navigation className="h-5 w-5 shrink-0" />
                        <span>{submitting ? 'Registrando horário...' : nextStep.buttonLabel}</span>
                      </button>
                      <p className="text-[11px] text-center text-blue-100/85 px-2">{nextStep.helperText}</p>
                    </div>

                    {currentExecutionTrip.status === 'ASSUMIDA' && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustmentTrip(currentExecutionTrip);
                          setAdjustmentReason(currentExecutionTrip.adjustmentRequestReason ?? '');
                        }}
                        className="w-full py-2.5 rounded-2xl bg-[#050C1F]/70 border border-blue-400/30 text-xs font-semibold text-cyan-200 hover:bg-blue-500/20 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MessageSquarePlus className="h-4 w-4" />
                        Solicitar Ajuste ao Administrador
                      </button>
                    )}

                    {/* Prominent Occurrence CTA */}
                    <button
                      type="button"
                      onClick={() => setOccModalOpen(true)}
                      className="w-full min-h-12 px-4 py-3 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <AlertTriangle className="h-4 w-4 text-amber-300" />
                      REGISTRAR OCORRÊNCIA
                    </button>
                  </section>
                ) : nextScheduledTrip ? (
                  /* === NEXT SCHEDULED TRIP AWAITING ASSUMIR VIAGEM === */
                  <section className="rounded-3xl surface-card-royal border border-cyan-400/35 p-5 space-y-4 shadow-2xl">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-bold uppercase tracking-widest text-cyan-200">
                        PRÓXIMA VIAGEM PROGRAMADA
                      </p>
                      <TripStatusBadge status={nextScheduledTrip.status} />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        {nextScheduledTrip.orderNumbers && nextScheduledTrip.orderNumbers.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-300">Pedido(s):</span>
                            {nextScheduledTrip.orderNumbers.map((order) => (
                              <span
                                key={order}
                                className="px-2 py-0.5 rounded-lg bg-blue-500/25 border border-cyan-400/40 font-mono text-sm font-extrabold text-cyan-200"
                              >
                                {order}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <h2 className="text-2xl font-extrabold font-mono text-white">
                            #{nextScheduledTrip.tripNumber}
                          </h2>
                        )}
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#050C1F]/80 border border-white/15 font-mono text-xs font-bold text-cyan-200">
                          <Truck className="h-3.5 w-3.5" />
                          {nextScheduledTrip.vehiclePlate}
                        </span>
                      </div>

                      <div className="rounded-2xl bg-[#050C1F]/75 border border-white/10 p-3.5 space-y-2 text-xs">
                        <div className="flex items-center gap-2 text-slate-100 font-semibold">
                          <Building2 className="h-4 w-4 text-cyan-300 shrink-0" />
                          <span>
                            {nextScheduledTrip.factoryCode} — {nextScheduledTrip.factoryName} (
                            {nextScheduledTrip.factoryUf})
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-cyan-200 font-mono text-[11px]">
                          <span className="bg-blue-600/20 px-2 py-0.5 rounded border border-blue-400/30">
                            Agendamento: {formatTripScheduleDisplay(nextScheduledTrip)}
                          </span>
                        </div>
                        {(nextScheduledTrip.agendamentoImageUrl || nextScheduledTrip.produtosImageUrl) && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() => setViewingTimelineTrip(nextScheduledTrip)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/20 border border-cyan-400/30 text-[11px] font-semibold text-cyan-200 hover:bg-blue-500/30 cursor-pointer"
                            >
                              <FileText className="h-3 w-3" /> Ver Fotos da Carga / Agendamento
                            </button>
                          </div>
                        )}
                        {nextScheduledTrip.notes && (
                          <p className="text-slate-300 pt-1 border-t border-white/10">
                            Instruções: {nextScheduledTrip.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    {!assumeGuard.allowed && assumeGuard.reason && (
                      <div className="rounded-2xl bg-amber-500/15 border border-amber-400/40 p-3.5 text-xs text-amber-100 flex items-start gap-2">
                        <CalendarOff className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                        <span>{assumeGuard.reason}</span>
                      </div>
                    )}

                    {nextScheduledTrip.adjustmentRequestedAt && (
                      <div className="rounded-2xl bg-blue-500/15 border border-blue-400/35 p-3 text-xs text-cyan-100">
                        <strong className="text-cyan-300 block">Solicitação de ajuste enviada:</strong>
                        <span>{nextScheduledTrip.adjustmentRequestReason}</span>
                      </div>
                    )}

                    <div className="space-y-2.5 pt-1">
                      <button
                        type="button"
                        disabled={submitting || !assumeGuard.allowed}
                        onClick={() => openStartKmModal(nextScheduledTrip, 'assume')}
                        className="w-full min-h-14 px-5 py-4 rounded-2xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] hover:from-[#38BDF8] hover:to-[#60A5FA] disabled:opacity-45 text-slate-950 font-extrabold text-sm sm:text-base shadow-xl shadow-blue-950/50 transition-all flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <CheckCircle2 className="h-5 w-5 shrink-0" />
                        <span className="font-extrabold">{submitting ? 'Iniciando...' : 'INICIAR VIAGEM'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAdjustmentTrip(nextScheduledTrip);
                          setAdjustmentReason(nextScheduledTrip.adjustmentRequestReason ?? '');
                        }}
                        className="w-full py-3 rounded-2xl bg-[#050C1F]/70 border border-blue-400/30 text-xs font-semibold text-cyan-200 hover:bg-blue-500/20 flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MessageSquarePlus className="h-4 w-4" />
                        Solicitar Ajuste ao Administrador
                      </button>
                    </div>
                  </section>
                ) : (
                  /* === EMPTY SCHEDULE STATE (NO TRIP CREATION ALLOWED) === */
                  <section className="rounded-3xl surface-card border border-blue-500/25 p-6 text-center space-y-3">
                    <div className="h-12 w-12 rounded-2xl bg-blue-500/15 border border-cyan-400/30 flex items-center justify-center mx-auto text-cyan-300">
                      <Calendar className="h-6 w-6" />
                    </div>
                    <h2 className="text-lg font-extrabold text-white">
                      Nenhuma viagem programada no momento
                    </h2>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                      As viagens são programadas diretamente pelo administrador. Assim que uma viagem for atribuída a você, ela aparecerá aqui para confirmação.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('agenda')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-500/20 border border-blue-400/35 text-xs font-semibold text-cyan-200 hover:bg-blue-500/30 cursor-pointer"
                    >
                      <CalendarDays className="h-4 w-4" />
                      Ver Minha Agenda & Folgas
                    </button>
                  </section>
                )}

                {/* Quick Summary Grid */}
                <section className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl surface-card p-3.5 border border-blue-500/20">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                      Próxima Folga
                    </span>
                    <strong className="mt-1 block text-xs font-bold text-amber-200">
                      {upcomingTimeOffs[0]
                        ? `${formatDateBr(upcomingTimeOffs[0].date)} (${
                            TIME_OFF_STATUS_META[upcomingTimeOffs[0].status].label
                          })`
                        : 'Sem folga agendada'}
                    </strong>
                  </div>
                  <div className="rounded-2xl surface-card p-3.5 border border-blue-500/20">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                      Programadas / Em Rota
                    </span>
                    <strong className="mt-1 block text-sm font-mono font-extrabold text-cyan-300">
                      {effectiveTrips.filter((t) => t.status === 'PROGRAMADA').length} prog. · {categorized.inProgress.length} em rota
                    </strong>
                  </div>
                  <div className="rounded-2xl surface-card p-3.5 border border-blue-500/20">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                      Veículo Atribuído
                    </span>
                    <strong className="mt-1 block text-sm font-mono font-bold text-white">
                      {currentExecutionTrip?.vehiclePlate || nextScheduledTrip?.vehiclePlate || '—'}
                    </strong>
                  </div>
                  <div className="rounded-2xl surface-card p-3.5 border border-blue-500/20">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                      Viagens Realizadas
                    </span>
                    <strong className="mt-1 block text-sm font-mono font-bold text-emerald-300">
                      {personalStats.completedCount} concl. · {personalStats.totalKm.toLocaleString('pt-BR')} km
                    </strong>
                  </div>
                </section>
              </div>
            )}

            {/* === TAB 2: MINHAS VIAGENS === */}
            {activeTab === 'viagens' && (
              <section className="space-y-4">
                <div className="rounded-2xl surface-card p-3 flex flex-wrap gap-1.5">
                  {(
                    [
                      { key: 'hoje', label: 'Hoje' },
                      { key: 'proximas', label: 'Próximas' },
                      { key: 'em_andamento', label: 'Em andamento' },
                      { key: 'concluidas', label: 'Concluídas' },
                      { key: 'canceladas', label: 'Canceladas' },
                    ] as Array<{ key: TripListFilter; label: string }>
                  ).map((chip) => {
                    const active = tripListFilter === chip.key;
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => setTripListFilter(chip.key)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                          active
                            ? 'bg-gradient-to-r from-[#1D4ED8] to-[#0EA5E9] text-white border-cyan-300/30'
                            : 'bg-[#060E23] text-slate-300 border-blue-500/20'
                        }`}
                      >
                        <span>{chip.label}</span>
                        <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-white/15">
                          {tripFilterCounts[chip.key]}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {filteredTripList.length === 0 ? (
                  <div className="rounded-2xl surface-card p-8 text-center text-xs text-slate-400">
                    Nenhuma viagem encontrada nesta categoria.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredTripList.map((t) => {
                      const canAssume = t.status === 'PROGRAMADA';
                      const assumeCheck = canAssume
                        ? canDriverAssumeTrip(t, effectiveTrips, timeOffs, new Date(nowMs))
                        : { allowed: false, reason: '' };
                      const isActive = isTripActive(t);

                      return (
                        <div
                          key={t.id}
                          className="rounded-2xl surface-card p-4 border border-blue-500/20 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-extrabold text-sm text-white">
                                  #{t.tripNumber}
                                </span>
                                <TripStatusBadge status={t.status} />
                              </div>
                              <p className="text-xs font-semibold text-cyan-200 mt-1">
                                {t.factoryCode} — {t.factoryName} ({t.factoryUf})
                              </p>
                            </div>
                            <span className="font-mono text-xs font-bold text-slate-200 px-2 py-1 rounded-lg bg-[#060E23] border border-blue-500/20">
                              {t.vehiclePlate}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
                            <span className="text-cyan-200">
                              Agendamento: {formatTripScheduleDisplay(t)}
                            </span>
                            {t.startKm !== undefined && (
                              <span>· KM Ini: {t.startKm.toLocaleString('pt-BR')}</span>
                            )}
                            {t.endKm !== undefined && (
                              <span>· KM Fim: {t.endKm.toLocaleString('pt-BR')}</span>
                            )}
                            {t.kmDriven !== undefined && (
                              <span className="text-cyan-300">· {t.kmDriven} km rodados</span>
                            )}
                          </div>

                          {t.notes && <p className="text-xs text-slate-300">{t.notes}</p>}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {canAssume && (
                              <button
                                type="button"
                                disabled={submitting || !assumeCheck.allowed}
                                onClick={() => openStartKmModal(t, 'assume')}
                                className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] disabled:opacity-45 text-slate-950 font-extrabold text-xs cursor-pointer"
                              >
                                INICIAR VIAGEM
                              </button>
                            )}
                            {isActive && (
                              <button
                                type="button"
                                onClick={() => setActiveTab('painel')}
                                className="flex-1 py-2.5 px-3 rounded-xl bg-blue-600/25 border border-cyan-400/40 text-cyan-100 font-bold text-xs cursor-pointer"
                              >
                                Ir para Execução
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setViewingTimelineTrip(t)}
                              className="inline-flex items-center justify-center gap-1 py-2.5 px-3 rounded-xl bg-[#060E23] border border-blue-500/25 text-xs font-semibold text-slate-200 hover:border-cyan-400 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Detalhes
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* === TAB 3: AGENDA & FOLGAS === */}
            {activeTab === 'agenda' && (
              <section className="space-y-4">
                <div className="rounded-2xl surface-card p-4 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                      Minha Escala Semanal
                    </p>
                    <p className="text-xs font-mono text-white mt-0.5">
                      {weeklyAgenda[0]?.shortLabel} — {weeklyAgenda[6]?.shortLabel}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setAgendaWeekRef((d) => {
                          const next = new Date(d);
                          next.setDate(next.getDate() - 7);
                          return next;
                        })
                      }
                      aria-label="Semana anterior"
                      className="p-2 rounded-xl bg-[#060E23] border border-blue-500/25 text-slate-200 cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgendaWeekRef(new Date())}
                      className="px-2.5 py-2 rounded-xl bg-[#060E23] border border-blue-500/25 text-xs font-semibold text-cyan-200 cursor-pointer"
                    >
                      Hoje
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAgendaWeekRef((d) => {
                          const next = new Date(d);
                          next.setDate(next.getDate() + 7);
                          return next;
                        })
                      }
                      aria-label="Próxima semana"
                      className="p-2 rounded-xl bg-[#060E23] border border-blue-500/25 text-slate-200 cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {weeklyAgenda.map((day) => (
                    <div
                      key={day.dateKey}
                      className={`rounded-2xl p-4 border space-y-2 ${
                        day.isToday
                          ? 'surface-card-royal border-cyan-400/45'
                          : 'surface-card border-blue-500/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold tracking-wider text-cyan-300">
                          {day.weekdayLabel} · <span className="font-mono text-white">{day.shortLabel}</span>
                        </span>
                        {day.isToday && (
                          <span className="px-2 py-0.5 rounded bg-cyan-400 text-slate-950 font-bold text-[10px]">
                            HOJE
                          </span>
                        )}
                      </div>

                      {day.timeOffs.map((tf) => (
                        <div
                          key={tf.id}
                          className="rounded-xl bg-amber-500/15 border border-amber-400/35 px-3 py-2 text-xs flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2 text-amber-200 font-bold">
                            <CalendarOff className="h-4 w-4 shrink-0" />
                            <span>Folga programada{tf.reason ? ` — ${tf.reason}` : ''}</span>
                          </div>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-500/25 text-amber-100">
                            {TIME_OFF_STATUS_META[tf.status].label}
                          </span>
                        </div>
                      ))}

                      {day.trips.map((t) => {
                        const resolved = resolveTripSchedule(t);
                        const windowLbl = formatScheduleWindowLabel(resolved.startTime, resolved.endTime);
                        return (
                          <div
                            key={t.id}
                            className="rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2.5 text-xs flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-white truncate">
                                Viagem — {t.factoryName} · Veículo {t.vehiclePlate}
                              </p>
                              <p className="text-[11px] font-mono text-slate-400">
                                #{t.tripNumber} {windowLbl ? `· ${windowLbl}` : ''}
                              </p>
                            </div>
                            <TripStatusBadge status={t.status} />
                          </div>
                        );
                      })}

                      {day.trips.length === 0 && day.timeOffs.length === 0 && (
                        <p className="text-xs text-slate-500">Sem programação definida</p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Upcoming Official Time-Offs */}
                <div className="rounded-2xl surface-card p-4 space-y-3 border border-blue-500/20">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <CalendarOff className="h-4 w-4" />
                    Minhas Folgas Programadas ({upcomingTimeOffs.length})
                  </h3>
                  {upcomingTimeOffs.length === 0 ? (
                    <p className="text-xs text-slate-400">Nenhuma folga futura registrada pelo administrador.</p>
                  ) : (
                    <div className="space-y-2">
                      {upcomingTimeOffs.map((tf) => (
                        <div
                          key={tf.id}
                          className="rounded-xl bg-[#060E23] border border-amber-400/25 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="font-mono font-bold text-white">
                              {formatDateBr(tf.date)}
                              {tf.endDate && tf.endDate !== tf.date ? ` até ${formatDateBr(tf.endDate)}` : ''}
                            </p>
                            {tf.reason && <p className="text-slate-300 mt-0.5">{tf.reason}</p>}
                          </div>
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-[11px] font-semibold text-amber-200">
                            {TIME_OFF_STATUS_META[tf.status].label}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* === TAB 4: LANÇAMENTOS (KM & REFEIÇÕES) === */}
            {activeTab === 'lancamentos' && (
              <section className="space-y-4">
                {/* Register Mileage Card */}
                <div className="rounded-3xl surface-card border border-cyan-400/25 p-5 space-y-3.5">
                  <div className="flex items-center gap-2">
                    <Gauge className="h-5 w-5 text-cyan-300" />
                    <div>
                      <h2 className="text-sm font-extrabold text-white">Registrar Quilometragem</h2>
                      <p className="text-[11px] text-slate-400">
                        Informe o hodômetro inicial e final para cálculo automático
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleDriverCreateMileage} className="space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor="drv-km-veh" className="block text-[11px] text-slate-300 mb-1">
                          Veículo *
                        </label>
                        <select
                          id="drv-km-veh"
                          required
                          value={drvKmVehicleId}
                          onChange={(e) => setDrvKmVehicleId(e.target.value)}
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                        >
                          <option value="">Selecione...</option>
                          {(data?.vehicles ?? []).map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.plate}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="drv-km-date" className="block text-[11px] text-slate-300 mb-1">
                          Data *
                        </label>
                        <input
                          id="drv-km-date"
                          type="date"
                          required
                          value={drvKmDate}
                          onChange={(e) => setDrvKmDate(e.target.value)}
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 font-mono text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="drv-km-start" className="block text-[11px] text-slate-300 mb-1">
                          KM Inicial *
                        </label>
                        <input
                          id="drv-km-start"
                          type="number"
                          min={0}
                          required
                          value={drvKmStart}
                          onChange={(e) => setDrvKmStart(e.target.value)}
                          placeholder="Ex: 142100"
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 font-mono text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="drv-km-end" className="block text-[11px] text-slate-300 mb-1">
                          KM Final *
                        </label>
                        <input
                          id="drv-km-end"
                          type="number"
                          min={0}
                          required
                          value={drvKmEnd}
                          onChange={(e) => setDrvKmEnd(e.target.value)}
                          placeholder="Ex: 142480"
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 font-mono text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <select
                        aria-label="Viagem vinculada ao KM"
                        value={drvKmTripId}
                        onChange={(e) => setDrvKmTripId(e.target.value)}
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                      >
                        <option value="">
                          {currentExecutionTrip
                            ? `Vincular à viagem atual (#${currentExecutionTrip.tripNumber})`
                            : 'Viagem vinculada (opcional)'}
                        </option>
                        {effectiveTrips.slice(0, 20).map((t) => (
                          <option key={t.id} value={t.id}>
                            #{t.tripNumber} · {t.factoryName}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={drvKmNotes}
                        onChange={(e) => setDrvKmNotes(e.target.value)}
                        placeholder="Observação (opcional)"
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                      />
                    </div>

                    <div className="flex items-center justify-between rounded-xl bg-[#050C1F]/80 border border-blue-500/20 px-3 py-2">
                      <span className="text-slate-300">KM Calculado:</span>
                      <strong className="font-mono text-cyan-300">
                        {drvKmPreview !== null ? `${drvKmPreview.toLocaleString('pt-BR')} km` : '—'}
                      </strong>
                    </div>

                    <button
                      type="submit"
                      disabled={savingMileage}
                      className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] text-slate-950 font-extrabold text-xs cursor-pointer"
                    >
                      {savingMileage ? 'Registrando KM...' : 'Salvar Quilometragem'}
                    </button>
                  </form>

                  {myMileageLogs.length > 0 && (
                    <div className="pt-2 border-t border-blue-500/15 space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Meus Últimos Registros de KM ({myMileageLogs.length})
                      </span>
                      {myMileageLogs.slice(0, 5).map((m) => (
                        <div
                          key={m.id}
                          className="rounded-xl bg-[#060E23] border border-blue-500/20 px-3 py-2 text-xs flex items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-mono font-bold text-white">{m.vehiclePlate}</span>
                            <span className="text-slate-400 ml-2 font-mono">{formatDateBr(m.date)}</span>
                            <p className="text-[11px] font-mono text-slate-400">
                              {m.startKm.toLocaleString('pt-BR')} → {m.endKm.toLocaleString('pt-BR')} km
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="font-mono font-extrabold text-cyan-300 block">
                              {m.kmDriven} km
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {MILEAGE_STATUS_META[m.validationStatus].label}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Register Meal Expense Card */}
                <div className="rounded-3xl surface-card border border-blue-500/25 p-5 space-y-3.5">
                  <div className="flex items-center gap-2">
                    <Utensils className="h-5 w-5 text-emerald-300" />
                    <div>
                      <h2 className="text-sm font-extrabold text-white">Registrar Despesa de Refeição</h2>
                      <p className="text-[11px] text-slate-400">
                        Lançamento direto com foto opcional do comprovante
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleDriverCreateMeal} className="space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor="drv-meal-type" className="block text-[11px] text-slate-300 mb-1">
                          Tipo *
                        </label>
                        <select
                          id="drv-meal-type"
                          value={drvMealType}
                          onChange={(e) => setDrvMealType(e.target.value as MealType)}
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                        >
                          {(Object.keys(MEAL_TYPE_LABELS) as MealType[]).map((mt) => (
                            <option key={mt} value={mt}>
                              {MEAL_TYPE_LABELS[mt]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="drv-meal-amount" className="block text-[11px] text-slate-300 mb-1">
                          Valor (R$) *
                        </label>
                        <input
                          id="drv-meal-amount"
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={drvMealAmount}
                          onChange={(e) => setDrvMealAmount(e.target.value)}
                          placeholder="Ex: 35.00"
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 font-mono text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="drv-meal-date" className="block text-[11px] text-slate-300 mb-1">
                          Data *
                        </label>
                        <input
                          id="drv-meal-date"
                          type="date"
                          required
                          value={drvMealDate}
                          onChange={(e) => setDrvMealDate(e.target.value)}
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 font-mono text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="drv-meal-loc" className="block text-[11px] text-slate-300 mb-1">
                          Local / Posto
                        </label>
                        <input
                          id="drv-meal-loc"
                          type="text"
                          value={drvMealLocation}
                          onChange={(e) => setDrvMealLocation(e.target.value)}
                          placeholder="Ex: Posto BR"
                          className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <select
                        aria-label="Viagem vinculada à refeição"
                        value={drvMealTripId}
                        onChange={(e) => setDrvMealTripId(e.target.value)}
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                      >
                        <option value="">
                          {currentExecutionTrip
                            ? `Vincular à viagem atual (#${currentExecutionTrip.tripNumber})`
                            : 'Viagem vinculada (opcional)'}
                        </option>
                        {effectiveTrips.slice(0, 20).map((t) => (
                          <option key={t.id} value={t.id}>
                            #{t.tripNumber} · {t.factoryName}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={drvMealNotes}
                        onChange={(e) => setDrvMealNotes(e.target.value)}
                        placeholder="Observação (opcional)"
                        className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-2.5 py-2 text-white"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#060E23] border border-dashed border-cyan-400/35 px-3 py-2.5">
                      <label className="inline-flex items-center gap-1.5 text-cyan-200 font-semibold cursor-pointer">
                        <Camera className="h-4 w-4" />
                        <span>
                          {uploadingMealReceipt
                            ? 'Enviando foto...'
                            : drvMealReceiptUrl
                            ? 'Comprovante anexado (trocar)'
                            : 'Anexar foto do comprovante'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleMealReceiptFile}
                        />
                      </label>
                      {drvMealReceiptUrl && (
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                          <Receipt className="h-3.5 w-3.5" /> Anexado
                        </span>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={savingMeal || uploadingMealReceipt}
                      className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 font-extrabold text-xs cursor-pointer"
                    >
                      {savingMeal ? 'Salvando despesa...' : 'Salvar Despesa de Refeição'}
                    </button>
                  </form>

                  {myMealExpenses.length > 0 && (
                    <div className="pt-2 border-t border-blue-500/15 space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Minhas Refeições Registradas ({myMealExpenses.length})
                      </span>
                      {myMealExpenses.slice(0, 5).map((meal) => (
                        <div
                          key={meal.id}
                          className="rounded-xl bg-[#060E23] border border-blue-500/20 px-3 py-2 text-xs flex items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-semibold text-white">
                              {MEAL_TYPE_LABELS[meal.mealType]}
                            </span>
                            <span className="text-slate-400 ml-2 font-mono">{formatDateBr(meal.date)}</span>
                            {meal.location && (
                              <p className="text-[11px] text-slate-400">{meal.location}</p>
                            )}
                          </div>
                          <span className="font-mono font-extrabold text-emerald-300">
                            {meal.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* === TAB 5: MEU DESEMPENHO === */}
            {activeTab === 'desempenho' && (
              <section className="space-y-4">
                <div className="rounded-3xl surface-card-royal border border-cyan-400/30 p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Award className="h-5 w-5 text-cyan-300" />
                    <div>
                      <h2 className="text-base font-extrabold text-white">Meu Desempenho Individual</h2>
                      <p className="text-[11px] text-blue-100/80">
                        Indicadores calculados exclusivamente com base nas suas viagens
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 font-mono">
                    <div className="rounded-2xl bg-[#050C1F]/80 border border-white/15 p-3">
                      <span className="text-[10px] text-slate-400 block font-sans">Viagens Concluídas</span>
                      <strong className="text-xl font-extrabold text-white">
                        {personalStats.completedCount}
                      </strong>
                    </div>
                    <div className="rounded-2xl bg-[#050C1F]/80 border border-white/15 p-3">
                      <span className="text-[10px] text-slate-400 block font-sans">KM Rodados Total</span>
                      <strong className="text-xl font-extrabold text-cyan-300">
                        {personalStats.totalKm.toLocaleString('pt-BR')} km
                      </strong>
                    </div>
                    <div className="rounded-2xl bg-[#050C1F]/80 border border-blue-500/20 p-3">
                      <span className="text-[10px] text-slate-400 block font-sans">TMV Médio (Ida)</span>
                      <strong className="text-sm font-bold text-white">
                        {formatCompactElapsed(personalStats.avgTmvMs)}
                      </strong>
                    </div>
                    <div className="rounded-2xl bg-[#050C1F]/80 border border-blue-500/20 p-3">
                      <span className="text-[10px] text-slate-400 block font-sans">TME Médio (Fila)</span>
                      <strong className="text-sm font-bold text-white">
                        {formatCompactElapsed(personalStats.avgTmeMs)}
                      </strong>
                    </div>
                    <div className="rounded-2xl bg-[#050C1F]/80 border border-blue-500/20 p-3">
                      <span className="text-[10px] text-slate-400 block font-sans">TMA Médio (Carga)</span>
                      <strong className="text-sm font-bold text-white">
                        {formatCompactElapsed(personalStats.avgTmaMs)}
                      </strong>
                    </div>
                    <div className="rounded-2xl bg-[#050C1F]/80 border border-blue-500/20 p-3">
                      <span className="text-[10px] text-slate-400 block font-sans">TMC Médio (Carregamento)</span>
                      <strong className="text-sm font-bold text-cyan-200">
                        {formatCompactElapsed(personalStats.avgTmcMs)}
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Minhas Metas do Mês */}
                {driverGoalProgress && (
                  <div className="rounded-2xl surface-card p-4 border border-cyan-500/25 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                        <Target className="h-4 w-4" />
                        Minhas Metas do Mês ({driverGoalProgress.periodKey})
                      </h3>
                      {driverGoalProgress.overallAttainmentPct !== null && (
                        <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/35 font-mono text-[11px] font-bold text-cyan-200 whitespace-nowrap shrink-0">
                          {driverGoalProgress.overallAttainmentPct}% atingido
                        </span>
                      )}
                    </div>

                    {driverGoalProgress.metrics.filter((m) => m.target !== null).length === 0 ? (
                      <p className="text-xs text-slate-400">
                        Nenhuma meta mensal configurada para sua operação neste período.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        {driverGoalProgress.metrics
                          .filter((m) => m.target !== null)
                          .map((m) => (
                            <div
                              key={m.key}
                              className="rounded-xl bg-[#060E23] border border-blue-500/20 p-3 space-y-1"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-slate-300 font-medium">{m.label}</span>
                                <span className="font-mono font-bold text-cyan-300">
                                  {m.attainmentPct !== null ? `${m.attainmentPct}%` : '—'}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between font-mono">
                                <strong className="text-white">
                                  {m.actual === null
                                    ? '—'
                                    : m.unit === 'currency'
                                    ? m.actual.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                                    : m.unit === 'pct'
                                    ? `${m.actual.toFixed(1)}%`
                                    : formatKpiValue(m.actual, m.unit)}
                                </strong>
                                <span className="text-[11px] text-slate-400">
                                  Meta:{' '}
                                  {m.target === null
                                    ? '—'
                                    : m.unit === 'currency'
                                    ? m.target.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
                                    : m.unit === 'pct'
                                    ? `${m.target.toFixed(1)}%`
                                    : formatKpiValue(m.target, m.unit)}
                                </span>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Personal History */}
                <div className="rounded-2xl surface-card p-4 border border-blue-500/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-cyan-400" />
                      Meu Histórico de Viagens ({categorized.completed.length})
                    </h3>
                  </div>

                  {categorized.completed.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Nenhuma viagem concluída ainda.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {categorized.completed.slice(0, 12).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setViewingTimelineTrip(t)}
                          className="w-full text-left rounded-xl bg-[#060E23] border border-blue-500/20 px-3.5 py-2.5 flex items-center justify-between gap-2 hover:border-cyan-400/40 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">
                              #{t.tripNumber} · {t.factoryName}
                            </p>
                            <p className="text-[11px] font-mono text-slate-400">
                              {new Date(t.departureDate).toLocaleDateString('pt-BR')} · {t.vehiclePlate}
                              {t.kmDriven !== undefined ? ` · ${t.kmDriven} km` : ''}
                            </p>
                          </div>
                          <TripStatusBadge status={t.status} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* Bottom Mobile Navigation Bar */}
      <nav
        aria-label="Navegação do motorista"
        className="fixed bottom-0 inset-x-0 z-30 bg-[#050C1D]/96 backdrop-blur-md border-t border-blue-500/20 px-1.5 py-2"
      >
        <div className="max-w-xl mx-auto grid grid-cols-5 gap-1">
          {(
            [
              { id: 'painel', label: 'Painel', icon: Home },
              { id: 'viagens', label: 'Viagens', icon: Route },
              { id: 'agenda', label: 'Agenda', icon: CalendarDays },
              { id: 'lancamentos', label: 'KM / Ref.', icon: Gauge },
              { id: 'desempenho', label: 'Metas', icon: Award },
            ] as Array<{ id: DriverTab; label: string; icon: React.ComponentType<{ className?: string }> }>
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-xl text-[10px] sm:text-[11px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-[#1D4ED8]/80 to-[#0EA5E9]/80 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mandatory Initial Odometer Modal (INICIAR VIAGEM / Step 1 guard) */}
      {startKmModalState && (() => {
        const modalTrip = startKmModalState.trip;
        const lastKmHint = data?.vehicleLastKmMap?.[modalTrip.vehicleId];
        return (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#020612]/85 backdrop-blur-xs p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="start-km-modal-title"
          >
            <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl surface-card shadow-2xl overflow-hidden border border-cyan-400/40">
              <div className="flex items-center justify-between px-5 py-4 border-b border-blue-500/20 bg-gradient-to-r from-[#091533] via-[#0F2352] to-[#0A193D]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Gauge className="h-5 w-5 text-cyan-300 shrink-0" />
                  <div className="min-w-0">
                    <h3 id="start-km-modal-title" className="text-sm font-extrabold text-white truncate">
                      {startKmModalState.mode === 'assume'
                        ? 'Registrar KM Inicial da Viagem'
                        : 'Informar KM Inicial Obrigatório'}
                    </h3>
                    <p className="text-[11px] text-cyan-200/80 truncate">
                      Pedido #{modalTrip.tripNumber} · {modalTrip.vehiclePlate}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setStartKmModalState(null);
                    setStartKmInput('');
                    setStartKmError(null);
                  }}
                  aria-label="Fechar janela de quilometragem inicial"
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white cursor-pointer disabled:opacity-45"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleConfirmStartKmModal} className="p-5 space-y-4">
                <div className="rounded-xl bg-[#050C1F]/80 border border-blue-500/25 p-3 text-xs space-y-1">
                  <p className="font-semibold text-white">
                    {modalTrip.factoryCode} — {modalTrip.factoryName} ({modalTrip.factoryUf})
                  </p>
                  <p className="font-mono text-cyan-200 text-[11px]">
                    Agendamento: {formatTripScheduleDisplay(modalTrip)}
                  </p>
                </div>

                {lastKmHint && (
                  <div className="rounded-xl bg-blue-500/15 border border-cyan-400/30 px-3 py-2 text-[11px] text-cyan-100">
                    Último KM registrado deste veículo (apenas referência):{' '}
                    <strong className="font-mono text-white">
                      {lastKmHint.km.toLocaleString('pt-BR')} km
                    </strong>
                    . Digite manualmente a leitura atual do hodômetro.
                  </div>
                )}

                <div>
                  <label htmlFor="driver-start-km" className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Quilometragem Inicial do Veículo (KM) *
                  </label>
                  <input
                    id="driver-start-km"
                    type="number"
                    min={0}
                    step="any"
                    required
                    autoFocus
                    value={startKmInput}
                    onChange={(e) => {
                      setStartKmInput(e.target.value);
                      setStartKmError(null);
                    }}
                    placeholder="Digite o KM atual do painel (ex.: 142500)"
                    className="w-full rounded-xl bg-[#060E23] border border-cyan-400/40 px-3.5 py-3 text-base font-mono font-bold text-white placeholder-slate-500 focus:border-cyan-300 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Campo obrigatório. Não é preenchido automaticamente para evitar erros de leitura.
                  </p>
                </div>

                {startKmError && (
                  <div role="alert" className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3 py-2.5 text-xs text-rose-200">
                    {startKmError}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setStartKmModalState(null);
                      setStartKmInput('');
                      setStartKmError(null);
                    }}
                    className="py-3 rounded-xl bg-slate-800 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-45"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="py-3 px-3 rounded-xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] disabled:opacity-50 text-xs font-extrabold text-slate-950 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    {submitting ? (
                      <>
                        <span className="h-3.5 w-3.5 border-2 border-slate-950/30 border-t-slate-950 rounded-full animate-spin" />
                        <span>Confirmando...</span>
                      </>
                    ) : startKmModalState.mode === 'assume' ? (
                      'Confirmar e Iniciar Viagem'
                    ) : (
                      'Confirmar KM e Sair'
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Adjustment Request Modal */}
      {adjustmentTrip && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#020612]/80 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adj-modal-title"
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl surface-card shadow-2xl overflow-hidden border border-cyan-400/30">
            <div className="flex items-center justify-between px-5 py-4 border-b border-blue-500/20 bg-[#08132B]">
              <div>
                <h3 id="adj-modal-title" className="text-sm font-bold text-white">
                  Solicitar Ajuste — #{adjustmentTrip.tripNumber}
                </h3>
                <p className="text-[11px] text-slate-400">
                  O administrador receberá sua mensagem na Programação Operacional
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustmentTrip(null)}
                aria-label="Fechar solicitação"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitAdjustmentRequest} className="p-5 space-y-4">
              <div>
                <label htmlFor="adj-reason" className="block text-xs font-semibold text-slate-200 mb-1.5">
                  Motivo do ajuste solicitado *
                </label>
                <textarea
                  id="adj-reason"
                  required
                  minLength={3}
                  rows={3}
                  value={adjustmentReason}
                  onChange={(e) => setAdjustmentReason(e.target.value)}
                  placeholder="Ex.: Veículo em manutenção preventiva, ou conflito com horário de retorno..."
                  className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setAdjustmentTrip(null)}
                  className="py-3 rounded-xl bg-slate-800 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={sendingAdjustment}
                  className="py-3 rounded-xl bg-gradient-to-r from-[#1D4ED8] to-[#06B6D4] text-xs font-bold text-white cursor-pointer"
                >
                  {sendingAdjustment ? 'Enviando...' : 'Enviar Solicitação'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <DriverOccurrenceModal
        open={occModalOpen}
        trip={currentExecutionTrip}
        currentStep={nextStep?.step}
        gps={latestGps}
        onClose={() => setOccModalOpen(false)}
        onSubmit={handleSubmitOccurrence}
      />

      <TripTimelineModal
        trip={viewingTimelineTrip}
        occurrences={data?.occurrences ?? []}
        isAdmin={false}
        delayAlertHours={delayAlertHours}
        onClose={() => setViewingTimelineTrip(null)}
        onUpdated={() => undefined}
      />
    </div>
  );
}
