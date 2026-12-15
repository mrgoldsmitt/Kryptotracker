import React, { useMemo, useState, useEffect } from 'react';
import { RotateCw, AlertTriangle, Coins, DollarSign, Wallet, PieChart, Database, ChevronDown, ChevronUp, Eye, SlidersHorizontal } from 'lucide-react';
import type { CoinPrices } from '../utils/priceService';
import type { Transaction } from '../utils/db';
import {
  applyPortfolioFilters,
  buildPortfolioSnapshot,
  calculateHoldingsByExchange,
  countActiveCustomFilters,
  DEFAULT_PORTFOLIO_FILTERS,
  type PortfolioFilters,
} from '../utils/portfolioUtils';

interface PortfolioOverviewProps {
  holdings: Record<string, number>;
  prices: CoinPrices;
  loading: boolean;
  error: string | null;
  lastUpdated: Date | null;
  onRefresh: () => void;
  transactions: Transaction[];
  filters?: PortfolioFilters;
  onChangeFilters?: (next: PortfolioFilters) => void;
  onOpenFilters?: () => void;
}

const DONUT_COLORS = [
  '#0086cb', // WebUntis Cyan
  '#00255e', // FLB Navy
  '#10b981', // Emerald
  '#6366f1', // Indigo
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#f43f5e', // Rose
  '#84cc16', // Lime
  '#06b6d4', // Cyan
];

interface DonutChartItem {
  label: string;
  value: number;
  percentage: number;
  color: string;
}

interface DonutChartProps {
  data: DonutChartItem[];
  totalValueFormatted: string;
  centerLabel: string;
}

const DonutChart: React.FC<DonutChartProps> = ({ data, totalValueFormatted, centerLabel }) => {
  const radius = 38;
  const strokeWidth = 7;
  const circumference = 2 * Math.PI * radius;

  const activeData = data.filter((item) => item.percentage > 0);
  let accumulatedPercentage = 0;

  return (
    <div className="relative w-40 h-40 mx-auto shrink-0 flex items-center justify-center">
      <svg viewBox="0 0 100 100" className="w-full h-full">
        <g transform="rotate(-90 50 50)">
          <circle
            cx={50}
            cy={50}
            r={radius}
            fill="transparent"
            stroke="var(--donut-track)"
            strokeWidth={strokeWidth}
          />

          {activeData.map((item, index) => {
            const strokeLength = (item.percentage / 100) * circumference;
            const strokeOffset = -((accumulatedPercentage / 100) * circumference);
            accumulatedPercentage += item.percentage;

            return (
              <circle
                key={index}
                cx={50}
                cy={50}
                r={radius}
                fill="transparent"
                stroke={item.color}
                strokeWidth={strokeWidth}
                strokeDasharray={`${strokeLength} ${circumference}`}
                strokeDashoffset={strokeOffset}
                className="transition-all duration-300 hover:stroke-[8.5px] cursor-pointer"
                style={{ transformOrigin: 'center' }}
              />
            );
          })}
        </g>
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-3 select-none pointer-events-none">
        <span className="text-[9px] uppercase tracking-wider lt-muted font-semibold">{centerLabel}</span>
        <span className="text-xs font-bold lt-heading mt-0.5 truncate max-w-[95px]">{totalValueFormatted}</span>
      </div>
    </div>
  );
};

export const PortfolioOverview: React.FC<PortfolioOverviewProps> = ({
  holdings,
  prices,
  loading,
  error,
  lastUpdated,
  onRefresh,
  transactions,
  filters: filtersProp,
  onChangeFilters,
  onOpenFilters,
}) => {
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [selectedDiagAsset, setSelectedDiagAsset] = useState('LINK');
  const [localFilters, setLocalFilters] = useState<PortfolioFilters>(() => ({ ...DEFAULT_PORTFOLIO_FILTERS }));

  const filters = filtersProp ?? localFilters;
  const setFilters = onChangeFilters ?? setLocalFilters;

  const allTxAssets = useMemo(() => {
    const assets = new Set<string>();
    transactions.forEach((tx) => {
      if (tx.asset) {
        assets.add(tx.asset.toUpperCase().trim());
      }
    });
    return Array.from(assets).sort();
  }, [transactions]);

  useEffect(() => {
    if (allTxAssets.length > 0 && !allTxAssets.includes(selectedDiagAsset)) {
      if (allTxAssets.includes('LINK')) {
        setSelectedDiagAsset('LINK');
      } else {
        setSelectedDiagAsset(allTxAssets[0]);
      }
    }
  }, [allTxAssets, selectedDiagAsset]);

  const diagTransactions = useMemo(() => {
    if (!selectedDiagAsset) return [];
    return transactions
      .filter((tx) => tx.asset.toUpperCase() === selectedDiagAsset.toUpperCase())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [transactions, selectedDiagAsset]);

  const activeSymbols = useMemo(() => Object.keys(holdings), [holdings]);

  const portfolioPositions = useMemo(() => {
    let totalEur = 0;
    let totalUsd = 0;

    const positions = activeSymbols.map((symbol) => {
      const amount = holdings[symbol] || 0;
      const coinPrice = prices[symbol] || { eur: 0, usd: 0 };
      const valueEur = amount * coinPrice.eur;
      const valueUsd = amount * coinPrice.usd;

      totalEur += valueEur;
      totalUsd += valueUsd;

      return {
        symbol,
        amount,
        priceEur: coinPrice.eur,
        priceUsd: coinPrice.usd,
        valueEur,
        valueUsd,
      };
    });

    const positionsWithShares = positions
      .map((pos) => ({
        ...pos,
        share: totalEur > 0 ? (pos.valueEur / totalEur) * 100 : 0,
      }))
      .sort((a, b) => b.valueEur - a.valueEur);

    return {
      positions: positionsWithShares,
      totalEur,
      totalUsd,
    };
  }, [activeSymbols, holdings, prices]);

  const exchangeBreakdown = useMemo(() => {
    const exchangeRawHoldings = calculateHoldingsByExchange(transactions);

    const exchanges = Object.entries(exchangeRawHoldings)
      .map(([exchangeName, assets]) => {
        let totalEur = 0;
        let totalUsd = 0;

        const positions = Object.entries(assets).map(([symbol, amount]) => {
          const coinPrice = prices[symbol] || { eur: 0, usd: 0 };
          const valueEur = amount * coinPrice.eur;
          const valueUsd = amount * coinPrice.usd;

          totalEur += valueEur;
          totalUsd += valueUsd;

          return {
            symbol,
            amount,
            priceEur: coinPrice.eur,
            priceUsd: coinPrice.usd,
            valueEur,
            valueUsd,
          };
        });

        const positionsWithShares = positions
          .map((pos) => ({
            ...pos,
            share: totalEur > 0 ? (pos.valueEur / totalEur) * 100 : 0,
          }))
          .sort((a, b) => b.valueEur - a.valueEur);

        return {
          name: exchangeName,
          positions: positionsWithShares,
          totalEur,
          totalUsd,
        };
      })
      .sort((a, b) => b.totalEur - a.totalEur);

    return exchanges;
  }, [transactions, prices]);

  const hasAnyPriceLoaded = useMemo(
    () => Object.values(prices).some((p) => p && p.eur > 0),
    [prices]
  );

  const skipPriceFilters = loading && !hasAnyPriceLoaded;

  const {
    visibleCoins: visiblePositions,
    hiddenCoins: hiddenPositions,
    hiddenByDustCount,
  } = useMemo(() => {
    const snap = buildPortfolioSnapshot(transactions, holdings, prices);
    return applyPortfolioFilters(snap.coins, filters, skipPriceFilters);
  }, [transactions, holdings, prices, filters, skipPriceFilters]);

  const activeFilterCount = useMemo(() => countActiveCustomFilters(filters), [filters]);

  const visibleExchangeBreakdown = useMemo(() => {
    const selectedExSet = new Set(filters.selectedExchanges);
    const threshold = Math.max(0, filters.minValueEur);
    return exchangeBreakdown
      .filter((ex) => selectedExSet.size === 0 || selectedExSet.has(ex.name))
      .map((ex) => ({
        ...ex,
        positions:
          !skipPriceFilters && filters.hideSmallBalances
            ? ex.positions.filter((pos) => pos.valueEur >= threshold)
            : ex.positions,
      }))
      .filter((ex) => ex.positions.length > 0 && (skipPriceFilters || !filters.hideSmallBalances || ex.totalEur >= threshold));
  }, [exchangeBreakdown, filters, skipPriceFilters]);

  const globalExchangeChartData = useMemo(() => {
    return visibleExchangeBreakdown.map((exchange, idx) => {
      const share = portfolioPositions.totalEur > 0 ? (exchange.totalEur / portfolioPositions.totalEur) * 100 : 0;
      return {
        label: exchange.name,
        value: exchange.totalEur,
        percentage: share,
        color: DONUT_COLORS[idx % DONUT_COLORS.length],
      };
    });
  }, [visibleExchangeBreakdown, portfolioPositions.totalEur]);

  const formatCurrency = (val: number, currency: 'EUR' | 'USD') => {
    const locale = currency === 'EUR' ? 'de-DE' : 'en-US';
    return val.toLocaleString(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  const formatCryptoAmount = (amount: number) => {
    return amount.toLocaleString('de-DE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 8,
    });
  };

  const formatTimestamp = (date: Date) => {
    return date.toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  if (activeSymbols.length === 0) {
    return (
      <div className="lt-card rounded-2xl p-10 text-center max-w-2xl mx-auto">
        <Coins className="mx-auto lt-primary-text mb-4" size={32} />
        <h4 className="font-display text-lg font-semibold lt-heading mb-2">Kein Portfolio-Bestand vorhanden</h4>
        <p className="text-sm lt-muted max-w-md mx-auto leading-relaxed">
          Bitte importieren Sie Transaktionslisten über das Import-Modul, um Bestände in Ihr Portfolio aufzunehmen.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold lt-heading flex items-center gap-2">
            <Coins className="lt-primary-text shrink-0" size={20} />
            Echtzeit-Portfolio-Übersicht
          </h2>
          <p className="text-xs lt-muted">Aktuelle Bestände bewertet mit Echtzeitkursen.</p>
        </div>

        <div className="flex items-center gap-2.5">
          {lastUpdated && (
            <span className="lt-card-subtle text-[11px] lt-muted font-medium rounded-xl px-2.5 py-1.5">
              Stand: {formatTimestamp(lastUpdated)}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="lt-btn-secondary flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs disabled:opacity-50"
          >
            <RotateCw size={13} className={`shrink-0 ${loading ? 'animate-spin lt-primary-text' : ''}`} />
            <span>Aktualisieren</span>
          </button>
        </div>
      </div>

      {/* Error Message Box */}
      {error && (
        <div className="lt-badge-danger flex items-start gap-3 rounded-2xl p-4 text-sm leading-relaxed">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-semibold">Verbindungsfehler:</span> {error}
            <button type="button" onClick={onRefresh} className="block mt-2 text-xs font-bold lt-primary-text hover:underline cursor-pointer">
              Erneut versuchen
            </button>
          </div>
        </div>
      )}

      {/* Gesamtwert-Banner */}
      <div className="lt-card rounded-2xl p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="space-y-1">
          <span className="text-xs font-semibold lt-muted tracking-wider uppercase flex items-center gap-1.5">
            <Wallet className="lt-primary-text" size={13} />
            Gesamtwert des Portfolios
          </span>

          {loading && Object.keys(prices).length === 0 ? (
            <div className="py-2 space-y-2">
              <div className="h-10 lt-card-subtle rounded-xl animate-pulse w-48" />
              <div className="h-4 lt-card-subtle rounded-xl animate-pulse w-32" />
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-4">
              <h3 className="font-display text-3xl sm:text-4xl font-extrabold lt-heading tracking-tight">
                {formatCurrency(portfolioPositions.totalEur, 'EUR')}
              </h3>
              <p className="text-sm sm:text-base font-semibold lt-muted font-mono flex items-center gap-0.5">
                <DollarSign size={14} className="shrink-0" />
                {portfolioPositions.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
              </p>
            </div>
          )}
        </div>

        <div className="flex gap-3 w-full md:w-auto pt-4 md:pt-0 border-t lt-border md:border-t-0 text-xs font-medium flex-wrap">
          <div className="lt-card-subtle rounded-xl px-4 py-2 shrink-0">
            <span className="block text-[10px] lt-muted uppercase tracking-wider">Aktive Assets</span>
            <strong className="lt-heading font-mono text-sm">{visiblePositions.length}</strong>
          </div>
          {visiblePositions.length > 0 && (
            <div className="lt-card-subtle rounded-xl px-4 py-2 shrink-0">
              <span className="block text-[10px] lt-muted uppercase tracking-wider">Größte Position</span>
              <strong className="lt-primary-text font-mono text-sm">{visiblePositions[0].symbol}</strong>
            </div>
          )}
          {visibleExchangeBreakdown.length > 0 && (
            <div className="lt-card-subtle rounded-xl px-4 py-2 shrink-0">
              <span className="block text-[10px] lt-muted uppercase tracking-wider">Börsen/Wallets</span>
              <strong className="lt-heading font-mono text-sm">{visibleExchangeBreakdown.length}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Bestandsübersicht */}
      <div className="lt-card rounded-2xl p-5">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-display text-sm font-bold lt-heading">Bestandsübersicht</h3>
            {filters.hideSmallBalances && hiddenByDustCount > 0 && (
              <span className="lt-card-subtle px-2 py-0.5 rounded-lg text-[11px] lt-muted">
                {hiddenByDustCount} unter {filters.minValueEur} € ausgeblendet
              </span>
            )}
            {filters.selectedExchanges.length > 0 && (
              <span className="lt-badge-purple px-2 py-0.5 rounded-lg text-[11px] font-semibold">
                Börsen: {filters.selectedExchanges.join(', ')}
              </span>
            )}
          </div>

          {onOpenFilters ? (
            <button
              type="button"
              onClick={onOpenFilters}
              className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal size={13} className="lt-primary-text" />
              <span>Filter anpassen</span>
              {activeFilterCount > 0 && (
                <span className="lt-badge-info px-1.5 py-0.2 rounded-full text-[10px] font-bold">
                  {activeFilterCount}
                </span>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setFilters({ ...filters, hideSmallBalances: !filters.hideSmallBalances })}
              className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs cursor-pointer"
            >
              {filters.hideSmallBalances ? 'Alle anzeigen' : 'Kleinstbestände ausblenden'}
            </button>
          )}
        </div>

        {visiblePositions.length === 0 ? (
          <div className="lt-card-subtle rounded-xl p-6 text-center space-y-2.5 text-xs">
            <p className="font-semibold lt-heading">
              {hiddenPositions.length > 0
                ? `Keine Coins entsprechen den aktuellen Filtern (${hiddenPositions.length} ausgeblendet).`
                : 'Keine passenden Coins gefunden.'}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {onOpenFilters && (
                <button
                  type="button"
                  onClick={onOpenFilters}
                  className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs cursor-pointer inline-flex items-center gap-1.5"
                >
                  <SlidersHorizontal size={13} /> Filter in Seitenleiste öffnen
                </button>
              )}
              {filters.hideSmallBalances && hiddenByDustCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilters({ ...filters, hideSmallBalances: false })}
                  className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Eye size={13} /> Kleinstbestände anzeigen
                </button>
              )}
            </div>
          </div>
        ) : (
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="lt-table-header border-b lt-border font-medium">
                <th className="py-2.5 px-2 font-semibold">Coin</th>
                <th className="py-2.5 px-2 font-semibold text-right">Eigener Bestand</th>
                <th className="py-2.5 px-2 font-semibold text-right">Aktueller Kurs</th>
                <th className="py-2.5 px-2 font-semibold text-right">Gesamtwert</th>
                <th className="py-2.5 px-2 font-semibold text-right">Anteil</th>
              </tr>
            </thead>
            <tbody className="lt-table-divider font-medium lt-text">
              {visiblePositions.map((pos) => {
                const isPriceMissing = pos.priceEur === 0;

                return (
                  <tr key={pos.symbol} className="lt-table-row transition-colors">
                    <td className="py-3 px-2 flex items-center gap-2">
                      <div className="lt-badge-info w-8 h-8 rounded-xl flex items-center justify-center font-display text-xs font-extrabold shrink-0">
                        {pos.symbol.substring(0, 3)}
                      </div>
                      <div>
                        <div className="font-mono font-bold lt-heading text-sm">{pos.symbol}</div>
                        <span className="text-[10px] lt-muted">Krypto-Asset</span>
                      </div>
                    </td>

                    <td className="py-3 px-2 text-right font-mono text-xs">
                      <div className="lt-heading font-bold">{formatCryptoAmount(pos.amount)}</div>
                      <span className="text-[10px] lt-muted">{pos.symbol}</span>
                    </td>

                    <td className="py-3 px-2 text-right font-mono">
                      {isPriceMissing ? (
                        <span className="lt-muted italic">Unbekannt</span>
                      ) : (
                        <>
                          <div className="lt-text">{formatCurrency(pos.priceEur, 'EUR')}</div>
                          <div className="text-[10px] lt-muted">
                            ${pos.priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                          </div>
                        </>
                      )}
                    </td>

                    <td className="py-3 px-2 text-right font-mono">
                      {isPriceMissing ? (
                        <span className="lt-muted italic">—</span>
                      ) : (
                        <>
                          <div className="text-emerald-500 font-bold">{formatCurrency(pos.valueEur, 'EUR')}</div>
                          <div className="text-[10px] lt-muted">
                            ${pos.valueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </>
                      )}
                    </td>

                    <td className="py-3 px-2 text-right font-mono w-24">
                      <div className="lt-heading font-bold">{pos.share.toFixed(1)}%</div>
                      <div
                        className="w-full h-1.5 rounded-full overflow-hidden mt-1 ml-auto"
                        style={{ maxWidth: '80px', backgroundColor: 'var(--donut-track)' }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pos.share}%`, backgroundColor: 'var(--primary)' }}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* Aufteilung nach Börsen & Ledgern */}
      {visibleExchangeBreakdown.length > 0 && (
        <div className="space-y-6 pt-4 border-t lt-border">
          <div>
            <h3 className="font-display text-base font-bold lt-heading flex items-center gap-2">
              <PieChart className="lt-primary-text shrink-0" size={18} />
              Aufteilung nach Börsen &amp; Wallets
            </h3>
            <p className="text-xs lt-muted">Übersicht über Bestände und Werte pro Handelsplatz oder Hardware-Wallet.</p>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
            <div className="lt-card rounded-2xl p-5 flex flex-col">
              <h4 className="font-display text-xs font-bold lt-muted uppercase tracking-wider mb-5">
                Börsenverteilung (Gesamt)
              </h4>

              <DonutChart
                data={globalExchangeChartData}
                totalValueFormatted={formatCurrency(portfolioPositions.totalEur, 'EUR')}
                centerLabel="Gesamtwert"
              />

              <div className="mt-6 space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
                {globalExchangeChartData.map((item) => (
                  <div key={item.label} className="flex justify-between items-center text-xs py-1.5 border-b lt-border last:border-0">
                    <div className="flex items-center gap-2 truncate">
                      <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                      <span className="font-mono font-bold lt-heading truncate">{item.label}</span>
                    </div>
                    <div className="text-right shrink-0 font-mono">
                      <span className="lt-text font-bold mr-2">{formatCurrency(item.value, 'EUR')}</span>
                      <span className="lt-muted text-[10px]">({item.percentage.toFixed(1)}%)</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="xl:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-6">
              {visibleExchangeBreakdown.map((exchange) => {
                const exchangeChartData = exchange.positions.map((pos, posIdx) => ({
                  label: pos.symbol,
                  value: pos.valueEur,
                  percentage: pos.share,
                  color: DONUT_COLORS[posIdx % DONUT_COLORS.length],
                }));

                return (
                  <div key={exchange.name} className="lt-card rounded-2xl p-5 flex flex-col justify-between">
                    <div>
                      <div className="flex justify-between items-center mb-5 border-b lt-border pb-2.5">
                        <div className="truncate pr-2">
                          <h4 className="font-display text-sm font-bold lt-heading truncate">{exchange.name}</h4>
                          <span className="text-[10px] lt-muted font-medium">
                            {exchange.positions.length} aktive Position{exchange.positions.length > 1 ? 'en' : ''}
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-emerald-500 font-mono font-bold text-sm">
                            {formatCurrency(exchange.totalEur, 'EUR')}
                          </div>
                          <div className="text-[9px] lt-muted font-mono">
                            ${exchange.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>

                      <DonutChart
                        data={exchangeChartData}
                        totalValueFormatted={formatCurrency(exchange.totalEur, 'EUR')}
                        centerLabel="Bestand"
                      />
                    </div>

                    <div className="mt-6 space-y-2.5 max-h-[160px] overflow-y-auto pr-1 border-t lt-border pt-3">
                      {exchange.positions.map((pos, posIdx) => {
                        const color = DONUT_COLORS[posIdx % DONUT_COLORS.length];
                        return (
                          <div key={pos.symbol} className="flex justify-between items-center text-xs py-1 border-b lt-border last:border-0">
                            <div className="flex items-center gap-2 truncate">
                              <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                              <span className="font-mono font-bold lt-heading shrink-0">{pos.symbol}</span>
                              <span className="text-[10px] lt-muted truncate">({formatCryptoAmount(pos.amount)})</span>
                            </div>
                            <div className="text-right shrink-0 font-mono">
                              <span className="lt-text font-bold mr-2">{formatCurrency(pos.valueEur, 'EUR')}</span>
                              <span className="lt-muted text-[10px]">({pos.share.toFixed(1)}%)</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Transaktions-Diagnose / Daten-Debugger */}
      <div className="lt-card rounded-2xl overflow-hidden mt-6">
        <button
          type="button"
          onClick={() => setShowDiagnostics(!showDiagnostics)}
          className="w-full flex items-center justify-between p-5 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <div className="lt-badge-purple p-2 rounded-lg">
              <Database size={16} />
            </div>
            <div className="text-left">
              <h3 className="font-display text-sm font-bold lt-heading flex items-center gap-2">
                Daten-Debugger &amp; Transaktions-Analyse
              </h3>
              <p className="text-[11px] lt-muted">
                Analysieren Sie alle importierten Transaktionen eines bestimmten Coins, um Bestandsabweichungen zu debuggen.
              </p>
            </div>
          </div>
          <div className="lt-muted">{showDiagnostics ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</div>
        </button>

        {showDiagnostics && (
          <div className="p-5 border-t lt-border space-y-4">
            <div className="lt-card-subtle flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 rounded-xl">
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold lt-muted tracking-wider">Coin auswählen</label>
                <div className="flex items-center gap-2">
                  <select
                    value={selectedDiagAsset}
                    onChange={(e) => setSelectedDiagAsset(e.target.value)}
                    className="lt-input rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    {allTxAssets.length === 0 ? (
                      <option value="" className="lt-select-option">Keine Transaktionen</option>
                    ) : (
                      allTxAssets.map((asset) => (
                        <option key={asset} value={asset} className="lt-select-option">
                          {asset}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div className="text-xs lt-muted sm:text-right max-w-md">
                <span className="font-semibold lt-heading">Debugger-Tipp:</span> Prüfen Sie bei unerwarteten Beständen die Spalte{' '}
                <span className="font-mono lt-primary-text font-bold">Notiz / Memo</span>.
              </div>
            </div>

            {diagTransactions.length === 0 ? (
              <div className="text-center py-8 lt-muted border border-dashed lt-border rounded-xl text-xs">
                Keine Transaktionen für {selectedDiagAsset} gefunden.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex justify-between items-center text-xs px-1 lt-muted font-medium">
                  <div>
                    Transaktionen für <span className="font-bold lt-primary-text font-mono">{selectedDiagAsset}</span> ({diagTransactions.length})
                  </div>
                  <div>
                    Bestand im Tracker:{' '}
                    <span className="font-bold lt-heading font-mono">
                      {formatCryptoAmount(holdings[selectedDiagAsset] || 0)} {selectedDiagAsset}
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto border lt-border rounded-xl max-h-[400px] overflow-y-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="lt-table-header border-b lt-border font-medium sticky top-0 z-10">
                        <th className="py-2.5 px-3 font-semibold">Datum / Uhrzeit</th>
                        <th className="py-2.5 px-3 font-semibold">Typ</th>
                        <th className="py-2.5 px-3 font-semibold">Börse</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Menge</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Wert (EUR)</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Gebühr (EUR)</th>
                        <th className="py-2.5 px-3 font-semibold">Notiz / Memo</th>
                      </tr>
                    </thead>
                    <tbody className="lt-table-divider font-medium lt-text">
                      {diagTransactions.map((tx) => {
                        let typeBadgeColor = 'lt-card-subtle lt-muted';
                        if (tx.type === 'BUY') typeBadgeColor = 'lt-badge-success';
                        else if (tx.type === 'SELL') typeBadgeColor = 'lt-badge-danger';
                        else if (tx.type === 'TRANSFER_IN') typeBadgeColor = 'lt-badge-info';
                        else if (tx.type === 'TRANSFER_OUT') typeBadgeColor = 'lt-badge-warning';
                        else if (tx.type === 'STAKING') typeBadgeColor = 'lt-badge-purple';
                        else if (tx.type === 'AIRDROP') typeBadgeColor = 'lt-badge-info';

                        return (
                          <tr key={tx.id} className="lt-table-row transition-colors">
                            <td className="py-2.5 px-3 text-[11px] lt-muted font-mono">
                              {new Date(tx.timestamp).toLocaleString('de-DE')}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className={`inline-flex px-1.5 py-0.5 rounded text-[9px] font-bold ${typeBadgeColor}`}>
                                {tx.type}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 lt-text">{tx.exchange}</td>
                            <td className="py-2.5 px-3 text-right font-mono lt-heading font-bold">
                              {formatCryptoAmount(tx.amount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono lt-text">
                              {tx.priceEur > 0 ? formatCurrency(tx.priceEur, 'EUR') : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono lt-muted">
                              {tx.feeEur > 0 ? formatCurrency(tx.feeEur, 'EUR') : '—'}
                            </td>
                            <td className="py-2.5 px-3 lt-muted text-[11px] max-w-[250px] truncate" title={tx.notes}>
                              {tx.notes || <span className="italic opacity-60">Keine</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
