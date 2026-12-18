import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, SlidersHorizontal, TrendingDown, TrendingUp } from 'lucide-react';
import { BackendAPI, isBackendAvailable, type PriceHistoryPoint } from '../utils/api';
import type { Transaction } from '../utils/db';
import { fetchHistoricalPricesFallback, type CoinPrices } from '../utils/priceService';
import {
  buildPortfolioChartGeometry,
  buildPortfolioHistorySeries,
  countActiveCustomFilters,
  findNearestChartPointIndex,
  formatCompactEurTick,
  formatPortfolioAxisTick,
  formatPortfolioPointTimestamp,
  getHistoryBackfillConfig,
  getSvgXFromPointerEvent,
  type PortfolioChartMode,
  type PortfolioFilters,
  type PortfolioHistoryRange,
} from '../utils/portfolioUtils';

interface PortfolioHistoryCardProps {
  transactions: Transaction[];
  prices: CoinPrices;
  filters: PortfolioFilters;
  visibleAssets: Set<string>;
  onOpenFilters?: () => void;
  onOpenLivePortfolio?: () => void;
}

const RANGE_OPTIONS: { id: PortfolioHistoryRange; label: string }[] = [
  { id: '24h', label: '24H' },
  { id: '7d', label: '7T' },
  { id: '30d', label: '30T' },
  { id: '90d', label: '90T' },
  { id: '1y', label: '1J' },
  { id: 'all', label: 'ALLE' },
];

const normalizeExchangeLabel = (ex: string): string => {
  const clean = (ex || 'Unbekannt').trim();
  return clean.startsWith('Ledger Live') ? 'Ledger Live' : clean;
};

export const PortfolioHistoryCard: React.FC<PortfolioHistoryCardProps> = ({
  transactions,
  prices,
  filters,
  visibleAssets,
  onOpenFilters,
  onOpenLivePortfolio,
}) => {
  const [range, setRange] = useState<PortfolioHistoryRange>('30d');
  const [chartMode, setChartMode] = useState<PortfolioChartMode>('value');
  const [histories, setHistories] = useState<Record<string, PriceHistoryPoint[]>>({});
  const [loading, setLoading] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [svgSize, setSvgSize] = useState<{ width: number; height: number }>({ width: 820, height: 220 });
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const autoBackfilledRef = useRef<Set<string>>(new Set());

  const symbols = useMemo(() => Array.from(visibleAssets).sort(), [visibleAssets]);
  const symbolsKey = symbols.join(',');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (symbols.length === 0) {
        setHistories({});
        return;
      }
      setLoading(true);
      try {
        if (await isBackendAvailable()) {
          const res = await BackendAPI.getPriceHistoryBatch(symbols, range);
          const loaded = res.histories || {};
          if (!cancelled) {
            setHistories(loaded);
          }
          const { daysForRange, resolutionKey, minRequiredTs } = getHistoryBackfillConfig(range);
          const missingSymbols = symbols.filter((sym) => {
            const pts = loaded[sym] || [];
            const cacheKey = `${sym}:${resolutionKey}`;
            if (autoBackfilledRef.current.has(cacheKey)) return false;
            if (pts.length < 5) return true;
            return pts[0].timestamp > minRequiredTs;
          });
          if (missingSymbols.length > 0 && !cancelled) {
            missingSymbols.forEach((s) => autoBackfilledRef.current.add(`${s}:${resolutionKey}`));
            const bfRes = await BackendAPI.backfillPriceHistoryBatch(missingSymbols, daysForRange, range);
            if (!cancelled) {
              setHistories((prev) => ({
                ...prev,
                ...(bfRes.histories || {}),
              }));
            }
          }
        } else {
          const fallback = await fetchHistoricalPricesFallback(symbols.slice(0, 12), range);
          if (!cancelled) {
            setHistories(fallback);
          }
        }
      } catch {
        // Keep previous histories on transient error
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [symbolsKey, range]);

  const filteredTransactions = useMemo(() => {
    const exSet = new Set(filters.selectedExchanges);
    return transactions.filter((tx) => {
      const sym = tx.asset.trim().toUpperCase();
      if (!visibleAssets.has(sym)) return false;
      if (exSet.size > 0 && !exSet.has(normalizeExchangeLabel(tx.exchange))) return false;
      return true;
    });
  }, [transactions, visibleAssets, filters.selectedExchanges]);

  const series = useMemo(
    () => buildPortfolioHistorySeries(filteredTransactions, histories, prices, range),
    [filteredTransactions, histories, prices, range]
  );

  const hasChart = series.length >= 2;
  useEffect(() => {
    const el = chartContainerRef.current;
    if (!hasChart || !el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.max(280, Math.round(rect.width));
      const nextH = Math.max(150, Math.round(rect.height));
      if (rect.width > 0 && rect.height > 0) {
        setSvgSize((prev) =>
          Math.abs(prev.width - nextW) > 2 || Math.abs(prev.height - nextH) > 2
            ? { width: nextW, height: nextH }
            : prev
        );
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasChart]);

  const geometry = useMemo(() => {
    const padLeft = svgSize.width < 440 ? 54 : 64;
    const selector = chartMode === 'pnl' ? (p: (typeof series)[number]) => p.pnlEur : (p: (typeof series)[number]) => p.valueEur;
    const base = buildPortfolioChartGeometry(series, svgSize.width, svgSize.height, padLeft, 14, 14, 26, selector);
    if (!base) return null;
    const first = series[0];
    const last = series[series.length - 1];
    const diffEur = chartMode === 'pnl' ? last.pnlEur - first.pnlEur : last.valueEur - first.valueEur;
    const diffPct =
      chartMode === 'pnl'
        ? last.pnlPct
        : first.valueEur > 0
          ? (diffEur / first.valueEur) * 100
          : 0;
    return { ...base, diffEur, diffPct, lastPnlEur: last.pnlEur };
  }, [series, svgSize.width, svgSize.height, chartMode]);

  const activePoint =
    geometry && hoverIdx !== null && geometry.coords[hoverIdx]
      ? geometry.coords[hoverIdx]
      : geometry
        ? geometry.coords[geometry.coords.length - 1]
        : null;

  const isPositive =
    chartMode === 'pnl'
      ? (activePoint ? activePoint.pt.pnlEur : geometry?.lastPnlEur ?? 0) >= 0
      : (geometry?.diffEur ?? 0) >= 0;
  const strokeColor = isPositive ? '#10b981' : '#f43f5e';
  const activeFilterCount = countActiveCustomFilters(filters);

  return (
    <div className="lt-card rounded-2xl p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base sm:text-lg font-bold lt-heading flex items-center gap-2">
              <Activity size={18} className="lt-primary-text shrink-0" />
              Live-Portfolio Verlauf
            </h3>
            {geometry && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-mono font-semibold px-2 py-0.5 rounded-lg ${
                  (chartMode === 'pnl' ? geometry.diffEur >= 0 : isPositive)
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : 'bg-rose-500/15 text-rose-500'
                }`}
              >
                {(chartMode === 'pnl' ? geometry.diffEur >= 0 : isPositive) ? (
                  <TrendingUp size={12} />
                ) : (
                  <TrendingDown size={12} />
                )}
                {chartMode === 'pnl' ? 'Δ Zeitraum: ' : ''}
                {geometry.diffEur >= 0 ? '+' : ''}
                {geometry.diffEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €
                {chartMode === 'value' && (
                  <>
                    {' '}
                    ({geometry.diffPct >= 0 ? '+' : ''}
                    {geometry.diffPct.toFixed(2)}%)
                  </>
                )}
              </span>
            )}
          </div>
          {activePoint && geometry && (
            <div className="text-xs lt-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {chartMode === 'pnl' ? (
                <>
                  <span
                    className={`font-mono font-bold text-sm ${
                      activePoint.pt.pnlEur >= 0 ? 'text-emerald-500' : 'text-rose-500'
                    }`}
                  >
                    {activePoint.pt.pnlEur >= 0 ? '+' : ''}
                    {activePoint.pt.pnlEur.toLocaleString('de-DE', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{' '}
                    € ({activePoint.pt.pnlPct >= 0 ? '+' : ''}
                    {activePoint.pt.pnlPct.toFixed(2)}%)
                  </span>
                  <span>
                    · Wert:{' '}
                    <strong className="font-mono lt-text">
                      {activePoint.pt.valueEur.toLocaleString('de-DE', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      €
                    </strong>
                  </span>
                  <span>
                    · Einstand:{' '}
                    <strong className="font-mono lt-text">
                      {activePoint.pt.costBasisEur.toLocaleString('de-DE', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      €
                    </strong>
                  </span>
                </>
              ) : (
                <span className="font-mono font-bold lt-heading text-sm">
                  €{activePoint.pt.valueEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              )}
              <span>
                · {formatPortfolioPointTimestamp(activePoint.pt.timestamp, range, geometry.timeSpan)}
              </span>
              {filters.hideSmallBalances && (
                <span className="text-[11px]">· Filter: ≥ {filters.minValueEur} €</span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl p-0.5 lt-card-subtle border lt-border" role="group" aria-label="Chart-Modus">
            {(
              [
                { id: 'value', label: 'Vermögen' },
                { id: 'pnl', label: 'Gewinn/Verlust' },
              ] as const
            ).map((modeOpt) => (
              <button
                key={modeOpt.id}
                type="button"
                onClick={() => {
                  setHoverIdx(null);
                  setChartMode(modeOpt.id);
                }}
                aria-pressed={chartMode === modeOpt.id}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                  chartMode === modeOpt.id ? 'lt-btn-primary' : 'lt-muted hover:opacity-85'
                }`}
              >
                {modeOpt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl p-0.5 lt-card-subtle border lt-border">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setHoverIdx(null);
                  setRange(opt.id);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                  range === opt.id ? 'lt-btn-primary' : 'lt-muted hover:opacity-85'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {onOpenFilters && (
            <button
              type="button"
              onClick={onOpenFilters}
              className="lt-btn-secondary px-2.5 py-1.5 rounded-xl text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              title="Portfolio-Filter öffnen"
            >
              <SlidersHorizontal size={12} />
              {activeFilterCount > 0 ? `Filter (${activeFilterCount})` : 'Filter'}
            </button>
          )}
          {onOpenLivePortfolio && (
            <button
              type="button"
              onClick={onOpenLivePortfolio}
              className="lt-btn-secondary px-2.5 py-1.5 rounded-xl text-[11px] font-medium cursor-pointer"
            >
              Details →
            </button>
          )}
        </div>
      </div>

      {loading && !geometry ? (
        <div className="h-48 lt-card-subtle rounded-xl animate-pulse flex items-center justify-center text-xs lt-muted">
          Lade historischen Portfolio-Verlauf...
        </div>
      ) : !geometry ? (
        <div className="h-40 lt-card-subtle rounded-xl flex items-center justify-center text-xs lt-muted px-4 text-center">
          Noch keine ausreichende Kurshistorie für die aktuell gefilterten Coins vorhanden.
        </div>
      ) : (
        <div ref={chartContainerRef} className="w-full h-48 sm:h-56 overflow-hidden">
          <svg
            viewBox={`0 0 ${geometry.width} ${geometry.height}`}
            className="w-full h-full select-none"
            style={{ touchAction: 'pan-y' }}
            onPointerLeave={() => setHoverIdx(null)}
            onPointerMove={(e) => {
              const svgX = getSvgXFromPointerEvent(
                e.currentTarget,
                e.clientX,
                e.clientY,
                geometry.width,
                geometry.height
              );
              setHoverIdx(findNearestChartPointIndex(geometry.coords, svgX));
            }}
          >
            <defs>
              <linearGradient id="dashPortfolioGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
                <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {geometry.yTicks.map((t, idx) => (
              <g key={idx}>
                <line
                  x1={geometry.padLeft}
                  x2={geometry.width - geometry.padRight}
                  y1={t.y}
                  y2={t.y}
                  stroke="currentColor"
                  strokeOpacity="0.09"
                  strokeDasharray="3 3"
                />
                <text
                  x={geometry.padLeft - 8}
                  y={t.y + 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="currentColor"
                  opacity="0.55"
                  fontFamily="monospace"
                >
                  {formatCompactEurTick(t.value)}
                </text>
              </g>
            ))}

            {chartMode === 'pnl' && geometry.zeroY !== null && (
              <line
                x1={geometry.padLeft}
                x2={geometry.width - geometry.padRight}
                y1={geometry.zeroY}
                y2={geometry.zeroY}
                stroke="currentColor"
                strokeOpacity="0.35"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
            )}

            <path d={geometry.areaPath} fill="url(#dashPortfolioGrad)" />
            <path d={geometry.linePath} fill="none" stroke={strokeColor} strokeWidth="2.2" strokeLinejoin="round" />

            {hoverIdx !== null && geometry.coords[hoverIdx] && (
              <g>
                <line
                  x1={geometry.coords[hoverIdx].x}
                  x2={geometry.coords[hoverIdx].x}
                  y1={geometry.padTop}
                  y2={geometry.height - geometry.padBottom}
                  stroke={strokeColor}
                  strokeOpacity="0.4"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={geometry.coords[hoverIdx].x}
                  cy={geometry.coords[hoverIdx].y}
                  r="4.5"
                  fill={strokeColor}
                  stroke="#ffffff"
                  strokeWidth="1.5"
                />
              </g>
            )}

            {geometry.xTicks.map((t, idx) => (
              <text
                key={idx}
                x={t.x}
                y={geometry.height - 6}
                textAnchor={idx === 0 ? 'start' : idx === geometry.xTicks.length - 1 ? 'end' : 'middle'}
                fontSize="10"
                fill="currentColor"
                opacity="0.55"
                fontFamily="monospace"
              >
                {formatPortfolioAxisTick(t.ts, range, geometry.timeSpan)}
              </text>
            ))}
          </svg>
        </div>
      )}
    </div>
  );
};
