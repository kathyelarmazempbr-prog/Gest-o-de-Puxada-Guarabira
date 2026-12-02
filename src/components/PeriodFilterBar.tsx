import { Calendar } from 'lucide-react';
import type { PeriodFilter, PeriodPreset } from '../types.ts';
import { PERIOD_PRESET_LABELS } from '../utils/analytics.ts';

interface PeriodFilterBarProps {
  value: PeriodFilter;
  onChange: (next: PeriodFilter) => void;
  compact?: boolean;
}

const PRESETS: PeriodPreset[] = [
  'today',
  'last7',
  'last15',
  'thisMonth',
  'lastMonth',
  'last3Months',
  'last6Months',
  'thisYear',
  'lastYear',
  'all',
  'custom',
];

export function PeriodFilterBar({ value, onChange, compact = false }: PeriodFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2 rounded-xl bg-[#0B1736] border border-blue-500/25 hover:border-cyan-400/45 px-3 py-1.5 transition-colors">
        <Calendar className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
        <label htmlFor={compact ? 'header-period-select' : 'page-period-select'} className="sr-only">
          Filtro de período
        </label>
        <select
          id={compact ? 'header-period-select' : 'page-period-select'}
          value={value.preset}
          onChange={(e) =>
            onChange({
              preset: e.target.value as PeriodPreset,
              startDate: value.startDate,
              endDate: value.endDate,
            })
          }
          className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer"
        >
          {PRESETS.map((p) => (
            <option key={p} value={p} className="bg-[#08132B] text-slate-100">
              {PERIOD_PRESET_LABELS[p]}
            </option>
          ))}
        </select>
      </div>

      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label="Data inicial"
            value={value.startDate ?? ''}
            onChange={(e) => onChange({ ...value, startDate: e.target.value })}
            className="rounded-xl bg-[#0B1736] border border-blue-500/25 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:border-cyan-400 focus:outline-none"
          />
          <span className="text-xs text-slate-400">até</span>
          <input
            type="date"
            aria-label="Data final"
            value={value.endDate ?? ''}
            onChange={(e) => onChange({ ...value, endDate: e.target.value })}
            className="rounded-xl bg-[#0B1736] border border-blue-500/25 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:border-cyan-400 focus:outline-none"
          />
        </div>
      )}
    </div>
  );
}
