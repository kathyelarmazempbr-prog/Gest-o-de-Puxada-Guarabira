import type { EntityStatus, TripStatus } from '../types.ts';
import { TRIP_STATUS_META } from '../utils/analytics.ts';

const TONE_CLASSES: Record<'neutral' | 'info' | 'warning' | 'success' | 'danger', string> = {
  neutral: 'text-slate-200 bg-slate-800/80 border-slate-600/60',
  info: 'text-blue-200 bg-blue-500/20 border-blue-400/35',
  warning: 'text-amber-200 bg-amber-500/15 border-amber-400/35',
  success: 'text-cyan-200 bg-cyan-500/18 border-cyan-400/35',
  danger: 'text-rose-200 bg-rose-500/18 border-rose-400/35',
};

export function TripStatusBadge({ status }: { status: TripStatus }) {
  const meta = TRIP_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-md border whitespace-nowrap ${TONE_CLASSES[meta.tone]}`}
    >
      {meta.label}
    </span>
  );
}

export function EntityStatusBadge({ status }: { status: EntityStatus }) {
  const isActive = status === 'ATIVO';
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-md border whitespace-nowrap ${
        isActive ? TONE_CLASSES.success : TONE_CLASSES.danger
      }`}
    >
      {isActive ? 'Ativo' : 'Inativo'}
    </span>
  );
}
