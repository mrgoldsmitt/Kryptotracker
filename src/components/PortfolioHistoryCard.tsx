import React, { useEffect, useMemo, useState } from 'react';
import { Activity, SlidersHorizontal, TrendingDown, TrendingUp } from 'lucide-react';
import { BackendAPI, isBackendAvailable, type PriceHistoryPoint } from '../utils/api';
import type { Transaction } from '../utils/db';
import { fetchHistoricalPricesFallback, type CoinPrices } from '../utils/priceService';
import {
  buildPortfolioHistorySeries,
  countActiveCustomFilters,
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

const formatAxisTick = (tsSec: number, range: PortfolioHistoryRange): string => {
  const d = new Date(tsSec * 1000);
  if (range === '24h') {
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }
  if (range === '1y' || range === 'all') {
    return d.toLocaleDateString('de-DE', { month: '2-digit', year: '2-digit' });
  }
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
};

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
  const [histories, setHistories] = useState<Record<string, PriceHistoryPoint[]>>({});
  const [loading, setLoading] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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
          if (!cancelled) {
            setHistories(res.histories || {});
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

  const geometry = useMemo(() => {
    if (series.length < 2) return null;
    const width = 820;
    const height = 220;
    const padLeft = 62;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 26;

    const vals = series.map((p) => p.valueEur);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || Math.max(min * 0.02, 1);
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const coords = series.map((pt, idx) => ({
      x: padLeft + (idx / (series.length - 1)) * plotW,
      y: padTop + plotH - ((pt.valueEur - min) / span) * plotH,
      pt,
    }));

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const baselineY = (padTop + plotH).toFixed(1);
    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY} L ${coords[0].x.toFixed(1)} ${baselineY} Z`;

    const yTicks = [0, 0.5, 1].map((ratio) => ({
      y: padTop + plotH - ratio * plotH,
      value: min + ratio * span,
    }));

    const xTickCount = Math.min(5, coords.length);
    const xTicks = Array.from({ length: xTickCount }, (_, i) => {
      const idx = xTickCount === 1 ? 0 : Math.round((i / (xTickCount - 1)) * (coords.length - 1));
      return { x: coords[idx].x, ts: coords[idx].pt.timestamp };
    });

    const first = series[0].valueEur;
    const last = series[series.length - 1].valueEur;
    const diffEur = last - first;
    const diffPct = first > 0 ? (diffEur / first) * 100 : 0;

    return { width, height, padLeft, padRight, padTop, padBottom, coords, linePath, areaPath, yTicks, xTicks, diffEur, diffPct, last };
  }, [series]);

  const activePoint =
    geometry && hoverIdx !== null && geometry.coords[hoverIdx]
      ? geometry.coords[hoverIdx]
      : geometry
        ? geometry.coords[geometry.coords.length - 1]
        : null;

  const isPositive = (geometry?.diffEur ?? 0) >= 0;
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
                  isPositive ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                }`}
              >
                {isPositive ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                {isPositive ? '+' : ''}
                {geometry.diffEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € (
                {isPositive ? '+' : ''}
                {geometry.diffPct.toFixed(2)}%)
              </span>
            )}
          </div>
          {activePoint && (
            <div className="text-xs lt-muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono font-bold lt-heading text-sm">
                €{activePoint.pt.valueEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              <span>
                · {new Date(activePoint.pt.timestamp * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </span>
              {filters.hideSmallBalances && (
                <span className="text-[11px]">· Filter: ≥ {filters.minValueEur} €</span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl p-0.5 lt-card-subtle border lt-border">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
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
        <div className="w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${geometry.width} ${geometry.height}`}
            className="w-full h-48 sm:h-56 select-none"
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * geometry.width;
              let best = 0;
              let bestDist = Infinity;
              for (let i = 0; i < geometry.coords.length; i++) {
                const d = Math.abs(geometry.coords[i].x - relX);
                if (d < bestDist) {
                  bestDist = d;
                  best = i;
                }
              }
              setHoverIdx(best);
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
                  {t.value >= 1000
                    ? `${(t.value / 1000).toFixed(1)}k €`
                    : `${t.value.toFixed(0)} €`}
                </text>
              </g>
            ))}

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
                textAnchor="middle"
                fontSize="10"
                fill="currentColor"
                opacity="0.55"
                fontFamily="monospace"
              >
                {formatAxisTick(t.ts, range)}
              </text>
            ))}
          </svg>
        </div>
      )}
    </div>
  );
};
