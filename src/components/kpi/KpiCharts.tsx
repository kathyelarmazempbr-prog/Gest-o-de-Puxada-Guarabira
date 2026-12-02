import { useId, useState } from 'react';
import { motion } from 'motion/react';
import type { KpiCode, KpiDefinition } from '../../types.ts';
import type { KpiMonthlyPoint } from '../../utils/kpiEngine.ts';
import { formatKpiHours, formatKpiValue } from '../../utils/kpiEngine.ts';

export function KpiSparkline({
  points,
  stroke = '#22D3EE',
}: {
  points: Array<{ label: string; value: number | null }>;
  stroke?: string;
}) {
  const gradId = useId();
  const valid = points
    .map((p, idx) => ({ ...p, idx }))
    .filter((p): p is { label: string; value: number; idx: number } => p.value !== null && Number.isFinite(p.value));

  if (valid.length < 2) {
    return (
      <div className="h-8 flex items-center">
        <div className="w-full h-[1px] bg-blue-500/20" />
      </div>
    );
  }

  const W = 120;
  const H = 32;
  const minVal = Math.min(...valid.map((v) => v.value));
  const maxVal = Math.max(...valid.map((v) => v.value));
  const span = maxVal - minVal || 1;
  const totalSlots = Math.max(1, valid.length - 1);

  const coords = valid.map((p, i) => ({
    x: 4 + (i / totalSlots) * (W - 8),
    y: H - 5 - ((p.value - minVal) / span) * (H - 10),
  }));

  const d = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaD = `${d} L ${coords[coords.length - 1].x.toFixed(1)} ${H} L ${coords[0].x.toFixed(1)} ${H} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-8 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${gradId})`} />
      <path d={d} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle
        cx={coords[coords.length - 1].x}
        cy={coords[coords.length - 1].y}
        r="2.6"
        fill={stroke}
      />
    </svg>
  );
}

function buildSplinePath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function KpiTrendSplineChart({
  series,
  selectedCode,
  definition,
}: {
  series: KpiMonthlyPoint[];
  selectedCode: Exclude<KpiCode, 'KM'>;
  definition: KpiDefinition;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();

  const validPoints = series
    .map((pt, idx) => ({
      idx,
      label: pt.label,
      value: pt[selectedCode].value,
      consideredCount: pt[selectedCode].consideredCount,
      totalTrips: pt.tripsCount,
    }))
    .filter((p) => p.value !== null);

  if (validPoints.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm font-medium text-slate-300">Dados insuficientes para {definition.acronym}</p>
        <p className="text-xs text-slate-400 mt-1 max-w-md">
          Registre os eventos de {definition.formulaLabel} nas viagens para gerar a curva mensal real.
        </p>
      </div>
    );
  }

  const W = 680;
  const H = 228;
  const padL = 56;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const numericValues = validPoints.map((p) => p.value as number);
  if (definition.targetValue && definition.targetValue > 0) {
    numericValues.push(definition.targetValue);
  }
  const maxVal = Math.max(1, ...numericValues) * 1.15;

  const allSlots = series.map((pt, idx) => {
    const x = series.length === 1 ? padL + innerW / 2 : padL + (idx / (series.length - 1)) * innerW;
    const val = pt[selectedCode].value;
    const y = val !== null ? padT + innerH - (val / maxVal) * innerH : null;
    return {
      idx,
      label: pt.label,
      value: val,
      consideredCount: pt[selectedCode].consideredCount,
      totalTrips: pt.tripsCount,
      x,
      y,
    };
  });

  const drawable = allSlots.filter((s): s is typeof s & { y: number } => s.y !== null);
  const pathD = buildSplinePath(drawable.map((d) => ({ x: d.x, y: d.y })));
  const areaD =
    drawable.length > 0
      ? `${pathD} L ${drawable[drawable.length - 1].x.toFixed(1)} ${(padT + innerH).toFixed(1)} L ${drawable[0].x.toFixed(1)} ${(padT + innerH).toFixed(1)} Z`
      : '';

  const targetY =
    definition.targetValue && definition.targetValue > 0
      ? padT + innerH - (definition.targetValue / maxVal) * innerH
      : null;

  const activePoint = hoverIdx !== null ? allSlots[hoverIdx] : drawable[drawable.length - 1];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
            {definition.acronym} médio mensal
          </span>
          {targetY !== null && definition.targetValue && (
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <span className="h-0.5 w-4 border-t border-dashed border-amber-300" />
              Meta: {formatKpiHours(definition.targetValue)}
            </span>
          )}
        </div>
        {activePoint && activePoint.value !== null && (
          <div className="font-mono text-[11px] bg-[#060E23] border border-cyan-400/30 rounded-lg px-2.5 py-1 text-cyan-200">
            {activePoint.label}: <strong className="text-white">{formatKpiHours(activePoint.value)}</strong> ·{' '}
            {activePoint.consideredCount}/{activePoint.totalTrips} viagens
          </div>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-56 overflow-visible">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = padT + innerH * (1 - t);
          const v = maxVal * t;
          return (
            <g key={t}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke="rgba(59, 130, 246, 0.14)"
                strokeDasharray="3 3"
              />
              <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {v.toFixed(1)}h
              </text>
            </g>
          );
        })}

        {targetY !== null && (
          <line
            x1={padL}
            y1={targetY}
            x2={W - padR}
            y2={targetY}
            stroke="#FBBF24"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
        )}

        {areaD && <path d={areaD} fill={`url(#${gradId})`} />}
        {pathD && (
          <path d={pathD} fill="none" stroke="#22D3EE" strokeWidth="2.5" strokeLinecap="round" />
        )}

        {allSlots.map((slot) => (
          <g key={slot.label}>
            <text
              x={slot.x}
              y={H - 10}
              textAnchor="middle"
              className="fill-slate-400 text-[10px] font-medium"
            >
              {slot.label}
            </text>
            {slot.y !== null && (
              <g
                onMouseEnter={() => setHoverIdx(slot.idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={slot.x}
                  cy={slot.y}
                  r={hoverIdx === slot.idx ? 6 : 4}
                  fill="#060E23"
                  stroke="#22D3EE"
                  strokeWidth="2.5"
                />
                <circle cx={slot.x} cy={slot.y} r="14" fill="transparent" />
              </g>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

export function MonthlyKmBarChart({ series }: { series: KpiMonthlyPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const values = series.map((s) => s.KM.value ?? 0);
  const maxVal = Math.max(0, ...values);

  if (maxVal === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm font-medium text-slate-300">Dados insuficientes de quilometragem</p>
        <p className="text-xs text-slate-400 mt-1">
          Informe KM inicial/final ou KM percorridos nas viagens para acompanhar o volume mensal.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="h-52 flex items-end gap-2.5 pt-6 pb-2 px-1">
        {series.map((pt, idx) => {
          const val = pt.KM.value ?? 0;
          const pct = maxVal > 0 ? Math.max(val > 0 ? 8 : 0, Math.round((val / maxVal) * 100)) : 0;
          const isHovered = hoverIdx === idx;
          return (
            <div
              key={pt.monthKey}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="flex-1 h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer"
            >
              <span className="text-[10px] font-mono tabular-nums text-cyan-300 font-semibold h-4">
                {val > 0 ? `${Math.round(val).toLocaleString('pt-BR')}` : '—'}
              </span>
              <div className="w-full max-w-[44px] flex-1 flex items-end">
                <motion.div
                  initial={{ height: 0 }}
                  animate={{ height: `${pct}%` }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className={`w-full rounded-t-lg border transition-all ${
                    isHovered
                      ? 'bg-gradient-to-t from-[#1D4ED8] to-[#22D3EE] border-cyan-300/70 shadow-lg shadow-cyan-500/20'
                      : 'bg-gradient-to-t from-[#1E3A8A] to-[#06B6D4] border-cyan-400/25'
                  }`}
                  title={`${pt.label}: ${formatKpiValue(pt.KM.value, 'km')} (${pt.KM.consideredCount} viagens)`}
                />
              </div>
              <span className="text-[10px] font-medium text-slate-400 truncate max-w-full">
                {pt.label}
              </span>
            </div>
          );
        })}
      </div>
      {hoverIdx !== null && series[hoverIdx] && (
        <div className="text-[11px] text-cyan-200 font-mono text-right">
          {series[hoverIdx].label}: {formatKpiValue(series[hoverIdx].KM.value, 'km')} ·{' '}
          {series[hoverIdx].KM.consideredCount} viagem(ns) com KM registrado
        </div>
      )}
    </div>
  );
}

export interface EntityKpiBarDatum {
  id: string;
  label: string;
  sublabel?: string;
  value: number | null;
  consideredCount: number;
  totalTrips: number;
}

export function EntityKpiComparisonChart({
  data,
  unit,
  emptyText = 'Dados insuficientes para comparação neste recorte.',
  onItemClick,
}: {
  data: EntityKpiBarDatum[];
  unit: 'hours' | 'km' | 'count';
  emptyText?: string;
  onItemClick?: (id: string) => void;
}) {
  const valid = data.filter((d) => d.value !== null && d.value > 0);
  const maxVal = Math.max(0, ...valid.map((d) => d.value as number));

  if (valid.length === 0 || maxVal === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center">
        <p className="text-sm text-slate-400">{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {data.map((item, idx) => {
        const val = item.value;
        const pct = val !== null && maxVal > 0 ? Math.max(6, Math.round((val / maxVal) * 100)) : 0;
        const Wrapper = onItemClick ? 'button' : 'div';
        return (
          <Wrapper
            key={item.id}
            {...(onItemClick
              ? { type: 'button' as const, onClick: () => onItemClick(item.id) }
              : {})}
            className={`w-full text-left rounded-xl px-3 py-2 -mx-1 transition-colors ${
              onItemClick ? 'hover:bg-blue-500/10 cursor-pointer' : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
              <div className="min-w-0 flex items-center gap-2">
                <span className="font-semibold text-slate-100 truncate">{item.label}</span>
                {item.sublabel && (
                  <span className="text-[11px] font-mono text-cyan-300/80 shrink-0">{item.sublabel}</span>
                )}
              </div>
              <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                <span className="text-[10px] text-slate-400">
                  ({item.consideredCount}/{item.totalTrips})
                </span>
                <span className="font-bold text-white">
                  {formatKpiValue(val, unit)}
                </span>
              </div>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#060E23] border border-blue-500/15 overflow-hidden">
              {val !== null && (
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full rounded-full"
                  style={{
                    background:
                      idx % 2 === 0
                        ? 'linear-gradient(90deg, #1D4ED8 0%, #38BDF8 100%)'
                        : 'linear-gradient(90deg, #0891B2 0%, #22D3EE 100%)',
                  }}
                />
              )}
            </div>
          </Wrapper>
        );
      })}
    </div>
  );
}

export function TripsVsKmChart({ series }: { series: KpiMonthlyPoint[] }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxTrips = Math.max(1, ...series.map((s) => s.tripsCount));
  const maxKm = Math.max(1, ...series.map((s) => s.KM.value ?? 0));

  const hasAny = series.some((s) => s.tripsCount > 0 || (s.KM.value ?? 0) > 0);
  if (!hasAny) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm text-slate-400">Nenhuma viagem registrada para correlacionar com KM.</p>
      </div>
    );
  }

  const W = 640;
  const H = 220;
  const padL = 36;
  const padR = 54;
  const padT = 20;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const stepW = innerW / Math.max(1, series.length);
  const barW = Math.min(28, stepW * 0.45);

  const kmPoints = series.map((s, idx) => {
    const x = padL + stepW * idx + stepW / 2;
    const kmVal = s.KM.value ?? 0;
    const y = padT + innerH - (kmVal / maxKm) * innerH;
    return { x, y, kmVal };
  });
  const kmPath = buildSplinePath(kmPoints);

  const active = hoverIdx !== null ? series[hoverIdx] : series[series.length - 1];

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs bg-blue-600" />
            Viagens
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
            KM rodados
          </span>
        </div>
        {active && (
          <div className="font-mono text-[11px] bg-[#060E23] border border-blue-500/25 rounded-lg px-2.5 py-1 text-slate-200">
            {active.label}: <strong className="text-white">{active.tripsCount}</strong> viagens ·{' '}
            <strong className="text-cyan-300">{formatKpiValue(active.KM.value, 'km')}</strong>
          </div>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-52 overflow-visible">
        {[0, 0.5, 1].map((t) => {
          const y = padT + innerH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(59, 130, 246, 0.14)" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {Math.round(maxTrips * t)}
              </text>
              <text x={W - padR + 6} y={y + 3} textAnchor="start" className="fill-cyan-300/80 text-[10px] font-mono">
                {Math.round(maxKm * t).toLocaleString('pt-BR')}
              </text>
            </g>
          );
        })}

        {series.map((s, idx) => {
          const cx = padL + stepW * idx + stepW / 2;
          const barH = (s.tripsCount / maxTrips) * innerH;
          const barY = padT + innerH - barH;
          return (
            <g
              key={s.monthKey}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={cx - barW / 2}
                y={barY}
                width={barW}
                height={Math.max(2, barH)}
                rx="4"
                fill={hoverIdx === idx ? '#3B82F6' : '#1D4ED8'}
                opacity={0.78}
              />
              <text x={cx} y={H - 10} textAnchor="middle" className="fill-slate-400 text-[10px]">
                {s.label}
              </text>
            </g>
          );
        })}

        <path d={kmPath} fill="none" stroke="#22D3EE" strokeWidth="2.5" strokeLinecap="round" />
        {kmPoints.map((pt, idx) => (
          <circle
            key={idx}
            cx={pt.x}
            cy={pt.y}
            r={hoverIdx === idx ? 5 : 3.5}
            fill="#060E23"
            stroke="#22D3EE"
            strokeWidth="2"
          />
        ))}
      </svg>
    </div>
  );
}
