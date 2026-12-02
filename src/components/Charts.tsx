import { useState } from 'react';
import { motion } from 'motion/react';
import type { MonthlySeriesPoint } from '../utils/analytics.ts';
import type { Factory } from '../types.ts';

export interface BarDatum {
  id: string;
  label: string;
  sublabel?: string;
  value: number;
  color?: string;
}

const CHART_GRADIENTS: Array<[string, string]> = [
  ['#1D4ED8', '#38BDF8'], // Royal Blue -> Sky
  ['#0891B2', '#22D3EE'], // Ocean Cyan -> Bright Cyan
  ['#2563EB', '#60A5FA'], // Cobalt -> Ice Blue
  ['#4338CA', '#818CF8'], // Deep Indigo -> Periwinkle
  ['#0369A1', '#38BDF8'], // Steel Blue -> Sky
  ['#1E40AF', '#06B6D4'], // Deep Blue -> Cyan
  ['#3B82F6', '#93C5FD'], // Electric Blue -> Light Sky
];

export const CHART_SOLIDS = [
  '#2563EB', // Royal Blue
  '#06B6D4', // Cyan
  '#38BDF8', // Sky
  '#4F46E5', // Indigo
  '#0284C7', // Deep Sky
  '#60A5FA', // Electric Sky
  '#818CF8', // Soft Indigo
];

function formatUnit(value: number, valueUnit: string): string {
  if (value === 1) {
    return valueUnit === 'viagens' ? 'viagem' : valueUnit.replace(/s$/, '');
  }
  return valueUnit;
}

export function HorizontalBarChart({
  data,
  emptyText = 'Nenhuma viagem registrada para exibir neste gráfico.',
  valueUnit = 'viagens',
  onBarClick,
}: {
  data: BarDatum[];
  emptyText?: string;
  valueUnit?: string;
  onBarClick?: (id: string) => void;
  darkSurface?: boolean;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const maxVal = Math.max(0, ...data.map((d) => d.value));
  const totalVal = data.reduce((sum, d) => sum + d.value, 0);

  if (data.length === 0 || maxVal === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center">
        <p className="text-sm text-slate-400">{emptyText}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {data.map((item, idx) => {
        const pctWidth = maxVal > 0 ? Math.max(6, Math.round((item.value / maxVal) * 100)) : 0;
        const sharePct = totalVal > 0 ? ((item.value / totalVal) * 100).toFixed(1) : '0.0';
        const [c1, c2] = CHART_GRADIENTS[idx % CHART_GRADIENTS.length];
        const isHovered = hoveredId === item.id;
        const Wrapper = onBarClick ? 'button' : 'div';
        return (
          <Wrapper
            key={item.id}
            {...(onBarClick
              ? {
                  type: 'button' as const,
                  onClick: () => onBarClick(item.id),
                }
              : {})}
            onMouseEnter={() => setHoveredId(item.id)}
            onMouseLeave={() => setHoveredId(null)}
            className={`relative w-full text-left rounded-xl px-3 py-2 -mx-3 transition-colors ${
              isHovered ? 'bg-blue-500/10' : ''
            } ${onBarClick ? 'cursor-pointer' : ''}`}
          >
            <div className="flex items-baseline justify-between gap-2 text-xs mb-1.5">
              <div className="min-w-0 flex items-center gap-2">
                <span
                  className={`font-semibold text-slate-100 ${
                    item.label.length <= 12 ? 'shrink-0' : 'truncate'
                  }`}
                >
                  {item.label}
                </span>
                {item.sublabel && (
                  <span className="font-mono text-[11px] text-cyan-300/80 truncate">
                    {item.sublabel}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                {isHovered && (
                  <span className="text-[11px] font-semibold text-cyan-300">
                    {sharePct}%
                  </span>
                )}
                <span className="font-bold text-white">
                  {item.value} {formatUnit(item.value, valueUnit)}
                </span>
              </div>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#060E23] border border-blue-500/15 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${item.value === 0 ? 0 : pctWidth}%` }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="h-full rounded-full"
                style={{
                  backgroundImage: item.color
                    ? `linear-gradient(90deg, ${item.color}, ${item.color})`
                    : `linear-gradient(90deg, ${c1}, ${c2})`,
                }}
              />
            </div>
          </Wrapper>
        );
      })}
    </div>
  );
}

function buildSmoothSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = (p0.x + p1.x) / 2;
    d += ` C ${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

export function MonthlyTrendChart({
  series,
  height = 300,
}: {
  series: Array<{ label: string; total: number }>;
  height?: number;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxVal = Math.max(0, ...series.map((s) => s.total));

  if (series.length === 0 || maxVal === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <p className="text-sm text-slate-400">
          Nenhuma viagem registrada nos meses exibidos para traçar evolução mensal.
        </p>
      </div>
    );
  }

  const width = 780;
  const padLeft = 44;
  const padRight = 28;
  const innerPadX = 18;
  const padTop = 34;
  const padBottom = 38;
  const chartW = width - padLeft - padRight;
  const plotW = chartW - innerPadX * 2;
  const chartH = height - padTop - padBottom;
  const stepX = series.length > 1 ? plotW / (series.length - 1) : plotW / 2;

  const yMax = Math.max(4, Math.ceil(maxVal * 1.25));
  const points = series.map((s, idx) => {
    const x = series.length > 1 ? padLeft + innerPadX + idx * stepX : padLeft + chartW / 2;
    const y = padTop + chartH - (s.total / yMax) * chartH;
    return { x, y, ...s };
  });

  const linePath = buildSmoothSvgPath(points);
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x} ${padTop + chartH} L ${points[0].x} ${
          padTop + chartH
        } Z`
      : '';

  const yTicks = [0, Math.round(yMax / 2), yMax];
  const activePoint = hoveredIdx !== null ? points[hoveredIdx] : null;
  const displayPoint = activePoint ?? points[points.length - 1];

  return (
    <div className="relative w-full">
      {displayPoint && (
        <div className="pointer-events-none absolute top-1 right-2 z-10 rounded-xl bg-[#060E23]/95 border border-cyan-400/35 text-white px-3.5 py-2 text-xs shadow-xl backdrop-blur-md">
          <span className="font-mono text-slate-300 mr-2">
            {activePoint ? displayPoint.label : `Atual · ${displayPoint.label}`}
          </span>
          <span className="font-mono font-bold text-cyan-300">
            {displayPoint.total} {formatUnit(displayPoint.total, 'viagens')}
          </span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Evolução mensal das viagens"
      >
        <defs>
          <linearGradient id="trendLineGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#3B82F6" />
            <stop offset="50%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#22D3EE" />
          </linearGradient>
          <linearGradient id="trendAreaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.34" />
            <stop offset="55%" stopColor="#06B6D4" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => {
          const y = padTop + chartH - (tick / yMax) * chartH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(59, 130, 246, 0.16)"
                strokeDasharray="4 4"
              />
              <text
                x={padLeft - 12}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-400 text-[11px] font-mono"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#trendAreaFill)" />}
        {points.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="url(#trendLineGrad)"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {activePoint && (
          <line
            x1={activePoint.x}
            y1={padTop}
            x2={activePoint.x}
            y2={padTop + chartH}
            stroke="#22D3EE"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
        )}

        {points.map((p, idx) => {
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={p.label}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={p.x - 24}
                y={padTop}
                width={48}
                height={chartH + 28}
                fill="transparent"
              />
              {isHovered && (
                <circle cx={p.x} cy={p.y} r={13} fill="rgba(34, 211, 238, 0.18)" />
              )}
              <circle
                cx={p.x}
                cy={p.y}
                r={isHovered ? 6.5 : 4.8}
                fill="#071128"
                stroke={isHovered ? '#22D3EE' : '#38BDF8'}
                strokeWidth="3"
              />
              <text
                x={p.x}
                y={padTop + chartH + 24}
                textAnchor="middle"
                className={`text-[11px] font-mono ${
                  isHovered ? 'fill-cyan-300 font-bold' : 'fill-slate-400'
                }`}
              >
                {p.label}
              </text>
              {(isHovered || points.length <= 8) && (
                <text
                  x={p.x}
                  y={p.y - 14}
                  textAnchor="middle"
                  className={`text-[11px] font-mono font-bold ${
                    isHovered ? 'fill-cyan-200' : 'fill-slate-200'
                  }`}
                >
                  {p.total}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function FactoryMonthlyMatrixChart({
  series,
  factories,
}: {
  series: MonthlySeriesPoint[];
  factories: Factory[];
}) {
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const hasAny = series.some((s) => s.total > 0);

  if (!hasAny) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <p className="text-sm text-slate-400">
          Nenhuma viagem registrada para comparar fábricas ao longo dos meses.
        </p>
      </div>
    );
  }

  const recent = series.slice(-6);
  const maxTotal = Math.max(1, ...recent.map((s) => s.total));
  const activeMonth = recent.find((m) => m.monthKey === hoveredMonth) ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
          {factories.map((f, idx) => (
            <div key={f.id} className="flex items-center gap-2">
              <span
                className="inline-block h-3 w-3 rounded-sm"
                style={{ backgroundColor: CHART_SOLIDS[idx % CHART_SOLIDS.length] }}
              />
              <span className="font-medium">
                <span className="font-mono text-cyan-300">{f.code}</span> {f.name}
              </span>
            </div>
          ))}
        </div>

        {activeMonth && (
          <div className="text-xs font-mono font-semibold text-cyan-300">
            {activeMonth.label}: {activeMonth.total} {formatUnit(activeMonth.total, 'viagens')}
          </div>
        )}
      </div>

      <div className="grid grid-cols-6 gap-4 items-end pt-5 border-t border-blue-500/15 min-h-[240px]">
        {recent.map((month) => {
          const barHeightPct = Math.round((month.total / maxTotal) * 100);
          const isActive = hoveredMonth === month.monthKey;
          return (
            <div
              key={month.monthKey}
              onMouseEnter={() => setHoveredMonth(month.monthKey)}
              onMouseLeave={() => setHoveredMonth(null)}
              className="flex flex-col items-center gap-2.5 cursor-pointer"
            >
              <span
                className={`text-xs font-mono tabular-nums transition-colors ${
                  isActive ? 'text-cyan-300 font-bold' : 'text-slate-200 font-semibold'
                }`}
              >
                {month.total}
              </span>
              <div
                className={`w-full max-w-[54px] h-44 rounded-xl bg-[#060E23] flex flex-col justify-end overflow-hidden p-1 border transition-colors ${
                  isActive ? 'border-cyan-400/50 bg-blue-950/50' : 'border-blue-500/15'
                }`}
              >
                {month.total > 0 && (
                  <div
                    className="w-full flex flex-col-reverse rounded-lg overflow-hidden"
                    style={{ height: `${Math.max(10, barHeightPct)}%` }}
                  >
                    {factories.map((f, idx) => {
                      const count = month.byFactory[f.id] ?? 0;
                      if (count === 0) return null;
                      const segPct = (count / month.total) * 100;
                      return (
                        <div
                          key={f.id}
                          title={`${f.name} (${month.label}): ${count} ${formatUnit(count, 'viagens')}`}
                          style={{
                            height: `${segPct}%`,
                            backgroundColor: CHART_SOLIDS[idx % CHART_SOLIDS.length],
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
              <span className={`text-xs font-mono ${isActive ? 'text-white font-bold' : 'text-slate-400'}`}>
                {month.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ParticipationDonutChart({
  items,
  emptyText = 'Sem viagens registradas no período para calcular participação.',
  stacked = false,
}: {
  items: Array<{ id: string; label: string; value: number; pct: number }>;
  emptyText?: string;
  stacked?: boolean;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const total = items.reduce((acc, i) => acc + i.value, 0);

  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-sm text-slate-400">{emptyText}</p>
      </div>
    );
  }

  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let accumulated = 0;
  const activeItem = items.find((i) => i.id === hoveredId) ?? null;

  return (
    <div className={`flex flex-col items-center gap-5 ${stacked ? '' : 'sm:flex-row sm:gap-6'}`}>
      <div className={`relative shrink-0 ${stacked ? 'h-40 w-40' : 'h-44 w-44'}`}>
        <svg viewBox="0 0 144 144" className="h-full w-full -rotate-90" role="img" aria-label="Participação percentual">
          <circle cx="72" cy="72" r={radius} fill="none" stroke="rgba(30, 58, 138, 0.35)" strokeWidth="18" />
          {items
            .filter((i) => i.value > 0)
            .map((item, idx) => {
              const segLen = (item.value / total) * circumference;
              const dashOffset = -accumulated;
              accumulated += segLen;
              const isActive = hoveredId === item.id;
              return (
                <circle
                  key={item.id}
                  cx="72"
                  cy="72"
                  r={radius}
                  fill="none"
                  stroke={CHART_SOLIDS[idx % CHART_SOLIDS.length]}
                  strokeWidth={isActive ? '22' : '18'}
                  strokeDasharray={`${segLen} ${circumference - segLen}`}
                  strokeDashoffset={dashOffset}
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className="cursor-pointer transition-all duration-150"
                />
              );
            })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
          <span className="text-2xl font-extrabold font-mono tabular-nums text-white">
            {activeItem ? `${activeItem.pct.toFixed(1)}%` : total}
          </span>
          <span className="text-[11px] font-medium text-cyan-300/90 truncate max-w-[96px]">
            {activeItem ? activeItem.label : formatUnit(total, 'viagens')}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full min-w-0 space-y-1.5">
        {items.map((item, idx) => {
          const isActive = hoveredId === item.id;
          return (
            <div
              key={item.id}
              onMouseEnter={() => setHoveredId(item.id)}
              onMouseLeave={() => setHoveredId(null)}
              className={`flex items-center justify-between gap-2 text-xs rounded-lg px-2.5 py-1.5 transition-colors cursor-pointer ${
                isActive ? 'bg-blue-500/15' : 'hover:bg-blue-500/8'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: CHART_SOLIDS[idx % CHART_SOLIDS.length] }}
                />
                <span className="text-slate-200 font-medium truncate">{item.label}</span>
              </div>
              <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                <span className="text-slate-400">{item.value}</span>
                <span className="text-cyan-300 font-bold w-12 text-right">{item.pct.toFixed(1)}%</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
