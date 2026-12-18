import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Activity,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Download,
  History,
  Settings2,
  Wifi,
  WifiOff,
  Check,
  ExternalLink,
  Wallet,
  Coins,
  Eye,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react';
import { BackendAPI, isBackendAvailable, type LivePriceEntry, type PriceHistoryPoint } from '../utils/api';
import type { Transaction } from '../utils/db';
import type { FifoMode } from '../utils/fifoEngine';
import { fetchHistoricalPricesFallback, type CoinPrices } from '../utils/priceService';
import {
  applyPortfolioFilters,
  buildPortfolioChartGeometry,
  buildPortfolioHistorySeries,
  buildPortfolioSnapshot,
  countActiveCustomFilters,
  findNearestChartPointIndex,
  formatCompactEurTick,
  formatPortfolioAxisTick,
  formatPortfolioPointTimestamp,
  getHistoryBackfillConfig,
  getSvgXFromPointerEvent,
  type PortfolioChartMode,
  type PortfolioCoinRow,
  type PortfolioFilters,
  type PortfolioHistoryRange,
  type PortfolioSortOption,
} from '../utils/portfolioUtils';

export interface LiveMarketTrackerProps {
  transactions: Transaction[];
  holdings: Record<string, number>;
  prices: CoinPrices;
  pricesLoading: boolean;
  fifoMode: FifoMode;
  filters: PortfolioFilters;
  onChangeFilters: (next: PortfolioFilters) => void;
  onOpenFilters: () => void;
  onRefreshPrices: () => Promise<void> | void;
  onPricesSync?: (nextPrices: CoinPrices, updatedAt: Date) => void;
}

type SortKey = 'symbol' | 'priceEur' | 'change24h' | 'amount' | 'avgBuyPriceEur' | 'valueEur' | 'unrealizedPnlEur';
type SortDirection = 'ascending' | 'descending';

const RANGE_OPTIONS: { id: PortfolioHistoryRange; label: string }[] = [
  { id: '24h', label: '24H' },
  { id: '7d', label: '7T' },
  { id: '30d', label: '30T' },
  { id: '90d', label: '90T' },
  { id: '1y', label: '1J' },
  { id: 'all', label: 'ALLE' },
];

function buildSparklinePath(values: number[], width = 92, height = 28): { path: string; isPositive: boolean } | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || Math.max(min * 0.01, 1e-6);
  const padY = 3;
  const coords = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const y = padY + (height - 2 * padY) * (1 - (v - min) / span);
    return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return {
    path: coords.join(' '),
    isPositive: values[values.length - 1] >= values[0],
  };
}

const formatCurrency = (val: number, currency: 'EUR' | 'USD', maxDigits = 2) => {
  const locale = currency === 'EUR' ? 'de-DE' : 'en-US';
  return val.toLocaleString(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDigits,
  });
};

const formatCryptoAmount = (amount: number) =>
  amount.toLocaleString('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  });

export const LiveMarketTracker: React.FC<LiveMarketTrackerProps> = ({
  transactions,
  holdings,
  prices,
  pricesLoading,
  fifoMode,
  filters,
  onChangeFilters,
  onOpenFilters,
  onRefreshPrices,
  onPricesSync,
}) => {
  const [liveEntries, setLiveEntries] = useState<Record<string, LivePriceEntry>>({});
  const [fxRates, setFxRates] = useState<Record<string, number>>({ EUR: 1, USD: 1.08, CHF: 0.94, GBP: 0.85 });
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [selectedRange, setSelectedRange] = useState<PortfolioHistoryRange>('7d');
  const [chartMode, setChartMode] = useState<PortfolioChartMode>('value');
  const [priceHistories, setPriceHistories] = useState<Record<string, PriceHistoryPoint[]>>({});
  const [historyLoading, setHistoryLoading] = useState(false);
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [fcaKey, setFcaKey] = useState('');
  const [pollInterval, setPollInterval] = useState<number>(60);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [sortAnnouncement, setSortAnnouncement] = useState('');
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [coinHoverIdx, setCoinHoverIdx] = useState<number | null>(null);
  const [portfolioSvgSize, setPortfolioSvgSize] = useState<{ width: number; height: number }>({ width: 820, height: 256 });
  const [coinSvgSize, setCoinSvgSize] = useState<{ width: number; height: number }>({ width: 760, height: 176 });

  const wsRef = useRef<WebSocket | null>(null);
  const autoBackfilledRef = useRef<Set<string>>(new Set());
  const portfolioChartRef = useRef<HTMLDivElement | null>(null);
  const coinChartRef = useRef<HTMLDivElement | null>(null);

  const activeSymbols = useMemo(() => Object.keys(holdings).sort(), [holdings]);
  const activeSymbolsKey = activeSymbols.join(',');

  // Sync live entries from WebSocket back to App state
  const syncLiveToParent = useCallback(
    (entries: Record<string, LivePriceEntry>, tsSec?: number | null) => {
      if (!onPricesSync) return;
      const converted: CoinPrices = {};
      for (const [sym, entry] of Object.entries(entries)) {
        if (entry && entry.eur > 0) {
          converted[sym] = {
            eur: entry.eur,
            usd: entry.usd,
            change24h: entry.change24h,
            source: entry.source,
          };
        }
      }
      if (Object.keys(converted).length > 0) {
        onPricesSync(converted, tsSec ? new Date(tsSec * 1000) : new Date());
      }
    },
    [onPricesSync]
  );

  const loadInitialBackendData = useCallback(async () => {
    const online = await isBackendAvailable();
    setBackendOnline(online);
    if (!online) return;

    try {
      setErrorMsg(null);
      const [live, settingsRes] = await Promise.all([
        BackendAPI.getLivePrices(),
        BackendAPI.getSettings(),
      ]);
      if (live.prices) {
        setLiveEntries(live.prices);
        syncLiveToParent(live.prices, live.lastUpdated);
      }
      if (live.fxRates) setFxRates(live.fxRates);
      setLastUpdated(live.lastUpdated);
      setSources(live.sources || []);

      const s = settingsRes.settings || {};
      if (typeof s.freecryptoapi_key === 'string') setFcaKey(s.freecryptoapi_key);
      if (typeof s.poll_interval_seconds === 'number') setPollInterval(s.poll_interval_seconds);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg || 'Lokaler Kurs-Server nicht erreichbar.');
    }
  }, [syncLiveToParent]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadInitialBackendData();
    });
    return () => {
      active = false;
    };
  }, [loadInitialBackendData]);

  // WebSocket live connection (when backend is available)
  useEffect(() => {
    if (typeof window === 'undefined' || !backendOnline) return;
    let alive = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!alive) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (alive) setWsConnected(true);
      };

      ws.onmessage = (evt) => {
        if (!alive) return;
        try {
          const data = JSON.parse(evt.data);
          if ((data.type === 'init' || data.type === 'prices') && data.prices) {
            setLiveEntries(data.prices);
            syncLiveToParent(data.prices, data.lastUpdated);
            if (data.fxRates) setFxRates(data.fxRates);
            if (data.lastUpdated) setLastUpdated(data.lastUpdated);
            if (data.sources) setSources(data.sources);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (!alive) return;
        setWsConnected(false);
        reconnectTimer = setTimeout(connect, 5000);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();
    const pingInterval = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send('ping');
      }
    }, 25000);

    return () => {
      alive = false;
      clearInterval(pingInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [backendOnline, syncLiveToParent]);

  // Load historical price curves for all portfolio symbols (auto-backfilling missing ones once per resolution)
  const loadPortfolioHistory = useCallback(
    async (symbols: string[], range: PortfolioHistoryRange, forceBackfill = false) => {
      if (symbols.length === 0) {
        setPriceHistories({});
        return;
      }

      setHistoryLoading(true);
      setHoverIdx(null);
      try {
        const online = await isBackendAvailable();
        const { daysForRange, resolutionKey, minRequiredTs } = getHistoryBackfillConfig(range);

        if (!online) {
          const fallbackHist = await fetchHistoricalPricesFallback(symbols, range);
          setPriceHistories(fallbackHist);
          return;
        }

        if (forceBackfill) {
          setIsBackfilling(true);
          const res = await BackendAPI.backfillPriceHistoryBatch(symbols, daysForRange, range);
          setPriceHistories(res.histories || {});
          symbols.forEach((s) => autoBackfilledRef.current.add(`${s}:${resolutionKey}`));
          return;
        }

        const batchRes = await BackendAPI.getPriceHistoryBatch(symbols, range);
        const histories = batchRes.histories || {};
        setPriceHistories(histories);

        const missingSymbols = symbols.filter((sym) => {
          const pts = histories[sym] || [];
          const cacheKey = `${sym}:${resolutionKey}`;
          if (autoBackfilledRef.current.has(cacheKey)) return false;
          if (pts.length < 5) return true;
          const earliest = pts[0].timestamp;
          return earliest > minRequiredTs;
        });

        if (missingSymbols.length > 0) {
          missingSymbols.forEach((s) => autoBackfilledRef.current.add(`${s}:${resolutionKey}`));
          setIsBackfilling(true);
          try {
            const bfRes = await BackendAPI.backfillPriceHistoryBatch(missingSymbols, daysForRange, range);
            setPriceHistories((prev) => ({
              ...prev,
              ...(bfRes.histories || {}),
            }));
          } finally {
            setIsBackfilling(false);
          }
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg((prev) => prev || msg || 'Historie konnte nicht geladen werden.');
      } finally {
        setHistoryLoading(false);
        setIsBackfilling(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    const symbols = activeSymbolsKey ? activeSymbolsKey.split(',') : [];
    void Promise.resolve().then(() => {
      if (active) void loadPortfolioHistory(symbols, selectedRange, false);
    });
    return () => {
      active = false;
    };
  }, [activeSymbolsKey, selectedRange, loadPortfolioHistory]);

  const effectivePrices: CoinPrices = useMemo(() => {
    const merged: CoinPrices = { ...prices };
    for (const [sym, entry] of Object.entries(liveEntries)) {
      if (entry && entry.eur > 0) {
        merged[sym] = {
          eur: entry.eur,
          usd: entry.usd,
          change24h: entry.change24h,
          source: entry.source,
        };
      }
    }
    return merged;
  }, [prices, liveEntries]);

  const snapshot = useMemo(
    () => buildPortfolioSnapshot(transactions, holdings, effectivePrices, fifoMode),
    [transactions, holdings, effectivePrices, fifoMode]
  );

  const hasAnyPriceLoaded = useMemo(
    () => Object.values(effectivePrices).some((p) => p && p.eur > 0),
    [effectivePrices]
  );

  const {
    visibleCoins: sortedCoins,
    hiddenCoins,
    hiddenTotalEur,
    hiddenByDustCount,
    hiddenByDustEur,
  } = useMemo(() => {
    const skipPriceFilters = pricesLoading && !hasAnyPriceLoaded;
    return applyPortfolioFilters(snapshot.coins, filters, skipPriceFilters);
  }, [snapshot.coins, filters, pricesLoading, hasAnyPriceLoaded]);

  const [rawSortField, rawSortOrder] = filters.sortBy.split('_') as [SortKey, 'asc' | 'desc'];
  const sortKey: SortKey = rawSortField;
  const sortDir: SortDirection = rawSortOrder === 'asc' ? 'ascending' : 'descending';
  const activeFilterCount = useMemo(() => countActiveCustomFilters(filters), [filters]);

  const filteredHistoryTxs = useMemo(() => {
    const allowedSyms = new Set(sortedCoins.map((c) => c.symbol.trim().toUpperCase()));
    const exSet = new Set(filters.selectedExchanges);
    return transactions.filter((tx) => {
      const sym = tx.asset.trim().toUpperCase();
      if (!allowedSyms.has(sym)) return false;
      if (exSet.size > 0) {
        const ex = (tx.exchange || 'Unbekannt').trim();
        const normEx = ex.startsWith('Ledger Live') ? 'Ledger Live' : ex;
        if (!exSet.has(normEx)) return false;
      }
      return true;
    });
  }, [transactions, sortedCoins, filters.selectedExchanges]);

  const portfolioSeries = useMemo(
    () => buildPortfolioHistorySeries(filteredHistoryTxs, priceHistories, effectivePrices, selectedRange),
    [filteredHistoryTxs, priceHistories, effectivePrices, selectedRange]
  );

  const chartStats = useMemo(() => {
    if (portfolioSeries.length === 0) return null;
    const vals = portfolioSeries.map((p) => (chartMode === 'pnl' ? p.pnlEur : p.valueEur));
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const last = vals[vals.length - 1];
    const firstNonZero = vals.find((v) => v !== 0) ?? vals[0];
    const baseline = chartMode === 'pnl' ? vals[0] : vals[0] > 0 ? vals[0] : firstNonZero;
    const changeEur = last - baseline;
    const changePct =
      chartMode === 'pnl'
        ? portfolioSeries[portfolioSeries.length - 1].pnlPct
        : baseline > 0
          ? (changeEur / baseline) * 100
          : 0;
    return { min, max, baseline, last, changeEur, changePct, count: portfolioSeries.length };
  }, [portfolioSeries, chartMode]);

  const hasPortfolioChart = portfolioSeries.length >= 2 && !historyLoading && !isBackfilling;
  useEffect(() => {
    const el = portfolioChartRef.current;
    if (!hasPortfolioChart || !el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.max(280, Math.round(rect.width));
      const nextH = Math.max(180, Math.round(rect.height));
      if (rect.width > 0 && rect.height > 0) {
        setPortfolioSvgSize((prev) =>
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
  }, [hasPortfolioChart]);

  const svgGeometry = useMemo(
    () =>
      buildPortfolioChartGeometry(
        portfolioSeries,
        portfolioSvgSize.width,
        portfolioSvgSize.height,
        portfolioSvgSize.width < 440 ? 58 : 72,
        16,
        16,
        26,
        chartMode === 'pnl' ? (p) => p.pnlEur : (p) => p.valueEur
      ),
    [portfolioSeries, portfolioSvgSize.width, portfolioSvgSize.height, chartMode]
  );

  const activeHoverPoint =
    hoverIdx !== null && svgGeometry && svgGeometry.coords[hoverIdx] ? svgGeometry.coords[hoverIdx] : null;

  const isPeriodPositive =
    chartMode === 'pnl' ? (chartStats?.last ?? 0) >= 0 : (chartStats?.changeEur ?? 0) >= 0;
  const chartStrokeColor = isPeriodPositive ? '#10b981' : '#f43f5e';
  const activeRangeLabel = RANGE_OPTIONS.find((r) => r.id === selectedRange)?.label ?? selectedRange;

  const expandedCoinSeries = useMemo(() => {
    if (!expandedSymbol) return [];
    const pts = priceHistories[expandedSymbol] || [];
    return pts.map((p) => ({
      timestamp: p.timestamp,
      valueEur: p.priceEur,
      valueUsd: p.priceUsd,
    }));
  }, [expandedSymbol, priceHistories]);

  const hasCoinChart = expandedCoinSeries.length >= 2;
  useEffect(() => {
    const el = coinChartRef.current;
    if (!hasCoinChart || !el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.max(260, Math.round(rect.width));
      const nextH = Math.max(140, Math.round(rect.height));
      if (rect.width > 0 && rect.height > 0) {
        setCoinSvgSize((prev) =>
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
  }, [hasCoinChart, expandedSymbol]);

  const expandedCoinGeometry = useMemo(
    () =>
      buildPortfolioChartGeometry(
        expandedCoinSeries,
        coinSvgSize.width,
        coinSvgSize.height,
        coinSvgSize.width < 440 ? 54 : 68,
        14,
        14,
        24
      ),
    [expandedCoinSeries, coinSvgSize.width, coinSvgSize.height]
  );

  const expandedCoinStats = useMemo(() => {
    if (expandedCoinSeries.length < 2) return null;
    const vals = expandedCoinSeries.map((p) => p.valueEur);
    const first = vals[0];
    const last = vals[vals.length - 1];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const changePct = first > 0 ? ((last - first) / first) * 100 : 0;
    return { first, last, min, max, changePct, count: vals.length };
  }, [expandedCoinSeries]);

  const activeCoinHoverPoint =
    coinHoverIdx !== null && expandedCoinGeometry && expandedCoinGeometry.coords[coinHoverIdx]
      ? expandedCoinGeometry.coords[coinHoverIdx]
      : null;

  const handleSort = (key: SortKey, label: string) => {
    const nextOrder: 'asc' | 'desc' =
      sortKey === key ? (sortDir === 'ascending' ? 'desc' : 'asc') : key === 'symbol' ? 'asc' : 'desc';
    const nextSortBy = `${key}_${nextOrder}` as PortfolioSortOption;
    onChangeFilters({ ...filters, sortBy: nextSortBy });
    setSortAnnouncement(
      `Sortiert nach ${label}, ${nextOrder === 'asc' ? 'aufsteigend' : 'absteigend'}, ${sortedCoins.length} Coins`
    );
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    setErrorMsg(null);
    try {
      if (await isBackendAvailable()) {
        const res = await BackendAPI.refreshPrices(activeSymbols);
        if (res.prices) {
          setLiveEntries(res.prices);
          syncLiveToParent(res.prices, res.lastUpdated);
        }
        if (res.fxRates) setFxRates(res.fxRates);
        setLastUpdated(res.lastUpdated);
        setSources(res.sources || []);
      } else {
        await onRefreshPrices();
      }
      await loadPortfolioHistory(activeSymbols, selectedRange, false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg || 'Aktualisierung fehlgeschlagen.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleBackfillAll = async () => {
    if (activeSymbols.length === 0) return;
    await loadPortfolioHistory(activeSymbols, selectedRange, true);
  };

  const handleSaveSettings = async () => {
    try {
      await Promise.all([
        BackendAPI.setSetting('freecryptoapi_key', fcaKey.trim()),
        BackendAPI.setSetting('poll_interval_seconds', pollInterval),
      ]);
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2500);
      await handleManualRefresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
    }
  };

  const handleExportCsv = () => {
    if (portfolioSeries.length === 0) return;
    const rows = [
      'Zeitstempel;ISO_Datum;Portfoliowert_EUR;Portfoliowert_USD;Einstand_EUR;GuV_EUR;GuV_Prozent',
      ...portfolioSeries.map(
        (p) =>
          `${p.timestamp};${new Date(p.timestamp * 1000).toISOString()};${p.valueEur.toFixed(2)};${p.valueUsd.toFixed(2)};${p.costBasisEur.toFixed(2)};${p.pnlEur.toFixed(2)};${p.pnlPct.toFixed(2)}`
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kryptotracker_portfolio_verlauf_${selectedRange}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={12} aria-hidden="true" className="opacity-40 shrink-0" />;
    return sortDir === 'ascending' ? (
      <ArrowUp size={12} aria-hidden="true" className="lt-primary-text shrink-0" />
    ) : (
      <ArrowDown size={12} aria-hidden="true" className="lt-primary-text shrink-0" />
    );
  };

  const renderSortableHeader = (key: SortKey, label: string, alignRight = true) => {
    const isSorted = sortKey === key;
    return (
      <th
        scope="col"
        aria-sort={isSorted ? sortDir : undefined}
        className={`py-2.5 px-2 font-semibold ${alignRight ? 'text-right' : 'text-left'}`}
      >
        <button
          type="button"
          onClick={() => handleSort(key, label)}
          aria-description="Sortable"
          className={`inline-flex items-center gap-1 min-h-[24px] cursor-pointer hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 rounded ${
            alignRight ? 'justify-end ml-auto' : 'justify-start'
          }`}
        >
          <span>{label}</span>
          {renderSortIcon(key)}
        </button>
      </th>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="lt-card rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold lt-heading flex items-center gap-2">
            <Activity className="lt-primary-text shrink-0" size={20} />
            Live-Portfolio &amp; Entwicklung
          </h2>
          <p className="text-xs lt-muted mt-0.5">
            Gesamtwert deines eigenen Portfolios in Echtzeit sowie Aufschlüsselung deiner Bestände.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              wsConnected ? 'lt-badge-success' : 'lt-badge-warning'
            }`}
          >
            {wsConnected ? <Wifi size={13} /> : <WifiOff size={13} />}
            {wsConnected ? 'Live-Stream aktiv' : 'Polling-Modus'}
          </span>

          {lastUpdated && (
            <span className="lt-card-subtle px-2.5 py-1.5 rounded-lg text-xs lt-muted">
              Stand: {new Date(lastUpdated * 1000).toLocaleTimeString('de-DE')}
              {sources.length > 0 && ` (${sources.join(', ')})`}
            </span>
          )}

          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="lt-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
            Aktualisieren
          </button>

          {backendOnline && (
            <button
              type="button"
              onClick={() => setShowSettings((prev) => !prev)}
              className="lt-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
            >
              <Settings2 size={13} /> Quellen &amp; API
            </button>
          )}
        </div>
      </div>

      {errorMsg && <div className="lt-badge-danger rounded-xl p-3 text-xs font-medium">{errorMsg}</div>}

      {/* Optional FreeCryptoAPI / Polling Settings */}
      {showSettings && backendOnline && (
        <div className="lt-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b lt-border pb-3">
            <div>
              <h3 className="font-display text-sm font-bold lt-heading">Kostenlose Kursquellen &amp; Intervall</h3>
              <p className="text-xs lt-muted">
                Binance, CryptoCompare, CoinGecko und EZB-Wechselkurse (Frankfurter.app) funktionieren komplett ohne API-Key. Optional kannst du deinen kostenlosen FreeCryptoAPI-Key hinterlegen.
              </p>
            </div>
            <a
              href="https://freecryptoapi.com"
              target="_blank"
              rel="noopener noreferrer"
              className="lt-primary-text text-xs font-semibold hover:underline flex items-center gap-1 shrink-0"
            >
              FreeCryptoAPI <ExternalLink size={12} />
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2">
              <label className="block text-xs lt-muted mb-1">FreeCryptoAPI Key (optional, Bearer Token)</label>
              <input
                type="password"
                value={fcaKey}
                onChange={(e) => setFcaKey(e.target.value)}
                placeholder="Leer lassen für kostenlose Quellen ohne Key (Binance / CryptoCompare / CoinGecko)"
                className="lt-input w-full rounded-xl p-2.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs lt-muted mb-1">Aktualisierungs-Intervall</label>
              <select
                value={pollInterval}
                onChange={(e) => setPollInterval(Number(e.target.value))}
                className="lt-input w-full rounded-xl p-2.5 text-xs"
              >
                <option value={30} className="lt-select-option">Alle 30 Sekunden</option>
                <option value={60} className="lt-select-option">Alle 60 Sekunden (Standard)</option>
                <option value={300} className="lt-select-option">Alle 5 Minuten</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs lt-muted">
              EZB-Wechselkurse: <span className="font-mono lt-text">1 EUR = {(fxRates.USD || 1.08).toFixed(4)} USD</span> &bull;{' '}
              <span className="font-mono lt-text">{(fxRates.CHF || 0.94).toFixed(4)} CHF</span> &bull;{' '}
              <span className="font-mono lt-text">{(fxRates.GBP || 0.85).toFixed(4)} GBP</span>
            </div>
            <button
              type="button"
              onClick={handleSaveSettings}
              className="lt-btn-primary px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
            >
              {settingsSaved ? <Check size={13} /> : <Settings2 size={13} />}
              {settingsSaved ? 'Gespeichert' : 'Einstellungen speichern'}
            </button>
          </div>
        </div>
      )}

      {/* Empty State when no holdings */}
      {activeSymbols.length === 0 ? (
        <div className="lt-card rounded-2xl p-10 text-center max-w-2xl mx-auto">
          <Coins className="mx-auto lt-primary-text mb-4" size={32} />
          <h3 className="font-display text-lg font-semibold lt-heading mb-2">Kein Portfolio-Bestand vorhanden</h3>
          <p className="text-sm lt-muted max-w-md mx-auto leading-relaxed">
            Importiere deine Transaktionen über „Import &amp; Scan“ oder erfasse eine manuelle Transaktion, um deinen persönlichen Live-Portfolio-Verlauf und deine Coins zu sehen.
          </p>
        </div>
      ) : (
        <>
          {/* CoinMarketCap-Style Portfolio Hero + Value History Chart */}
          <div className="lt-card rounded-2xl p-4 sm:p-6 space-y-5">
            <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-5">
              {/* Total Value & 24h / All-time KPIs */}
              <div className="space-y-2">
                <span className="text-xs font-semibold lt-muted tracking-wider uppercase flex items-center gap-1.5">
                  <Wallet className="lt-primary-text" size={13} />
                  Aktueller Portfoliowert
                </span>

                {pricesLoading && !hasAnyPriceLoaded ? (
                  <div className="py-2 space-y-2">
                    <div className="h-10 lt-card-subtle rounded-xl animate-pulse w-52" />
                    <div className="h-4 lt-card-subtle rounded-xl animate-pulse w-36" />
                  </div>
                ) : (
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <h3 className="font-display text-3xl sm:text-4xl font-extrabold lt-heading tracking-tight">
                      {formatCurrency(snapshot.totalEur, 'EUR')}
                    </h3>
                    <span className="text-sm sm:text-base font-semibold lt-muted font-mono">
                      {formatCurrency(snapshot.totalUsd, 'USD')}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono font-bold ${
                        snapshot.totalChange24hEur >= 0 ? 'lt-badge-success' : 'lt-badge-danger'
                      }`}
                    >
                      {snapshot.totalChange24hEur >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                      {snapshot.totalChange24hEur >= 0 ? '+' : ''}
                      {formatCurrency(snapshot.totalChange24hEur, 'EUR')} ({snapshot.totalChange24hPct >= 0 ? '+' : ''}
                      {snapshot.totalChange24hPct.toFixed(2)}% 24h)
                    </span>
                  </div>
                )}

                {snapshot.totalCostBasisEur > 0 && (
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs lt-muted pt-1">
                    <span>
                      Einstandswert (FIFO):{' '}
                      <strong className="font-mono lt-text">{formatCurrency(snapshot.totalCostBasisEur, 'EUR')}</strong>
                    </span>
                    <span>
                      Gesamt-GuV:{' '}
                      <strong
                        className={`font-mono ${
                          snapshot.totalUnrealizedPnlEur >= 0 ? 'text-emerald-500' : 'text-rose-500'
                        }`}
                      >
                        {snapshot.totalUnrealizedPnlEur >= 0 ? '+' : ''}
                        {formatCurrency(snapshot.totalUnrealizedPnlEur, 'EUR')} (
                        {snapshot.totalUnrealizedPnlPct >= 0 ? '+' : ''}
                        {snapshot.totalUnrealizedPnlPct.toFixed(2)}%)
                      </strong>
                    </span>
                  </div>
                )}
              </div>

              {/* Mode & Range Controls & Backfill / Export */}
              <div className="flex flex-wrap items-center gap-2 self-stretch xl:self-auto justify-start xl:justify-end">
                <div
                  className="flex gap-1 lt-card-subtle p-1 rounded-xl"
                  role="group"
                  aria-label="Chart-Modus"
                >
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
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                        chartMode === modeOpt.id ? 'lt-btn-primary' : 'lt-muted hover:opacity-80'
                      }`}
                    >
                      {modeOpt.label}
                    </button>
                  ))}
                </div>

                <div className="flex gap-1 lt-card-subtle p-1 rounded-xl">
                  {RANGE_OPTIONS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRange(r.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                        selectedRange === r.id ? 'lt-btn-primary' : 'lt-muted hover:opacity-80'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>

                {backendOnline && (
                  <button
                    type="button"
                    onClick={handleBackfillAll}
                    disabled={isBackfilling}
                    className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Historische Kursdaten für alle Portfolio-Coins laden"
                  >
                    <History size={13} className={isBackfilling ? 'animate-spin' : ''} />
                    {isBackfilling ? 'Lade Historie...' : 'Historie laden'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={portfolioSeries.length === 0}
                  className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Portfolio-Verlauf als CSV exportieren"
                >
                  <Download size={13} /> CSV
                </button>
              </div>
            </div>

            {/* Period Summary Stats */}
            {chartStats && (
              <div className="flex flex-wrap gap-4 text-xs lt-muted border-t lt-border pt-3">
                <span>
                  {chartMode === 'pnl'
                    ? `GuV-Änderung (${RANGE_OPTIONS.find((r) => r.id === selectedRange)?.label}): `
                    : `Zeitraum (${RANGE_OPTIONS.find((r) => r.id === selectedRange)?.label}): `}
                  <strong
                    className={`font-mono ${
                      chartStats.changeEur >= 0 ? 'text-emerald-500' : 'text-rose-500'
                    }`}
                  >
                    {chartStats.changeEur >= 0 ? '+' : ''}
                    {formatCurrency(chartStats.changeEur, 'EUR')}
                    {chartMode === 'pnl' ? (
                      <>
                        {' '}
                        (Aktuell: {chartStats.changePct >= 0 ? '+' : ''}
                        {chartStats.changePct.toFixed(2)}%)
                      </>
                    ) : (
                      <>
                        {' '}
                        ({chartStats.changePct >= 0 ? '+' : ''}
                        {chartStats.changePct.toFixed(2)}%)
                      </>
                    )}
                  </strong>
                </span>
                <span>
                  Tief: <strong className="lt-text font-mono">{formatCurrency(chartStats.min, 'EUR')}</strong>
                </span>
                <span>
                  Hoch: <strong className="lt-text font-mono">{formatCurrency(chartStats.max, 'EUR')}</strong>
                </span>
                <span>({chartStats.count} Datenpunkte)</span>
              </div>
            )}

            {/* SVG Portfolio Chart */}
            {historyLoading || isBackfilling ? (
              <div className="h-64 flex items-center justify-center lt-muted text-xs">
                {isBackfilling ? 'Lade historische Kurse für dein Portfolio...' : 'Berechne Portfolio-Verlauf...'}
              </div>
            ) : !svgGeometry ? (
              <div className="h-64 lt-card-subtle rounded-xl flex flex-col items-center justify-center p-6 text-center space-y-3">
                <p className="text-sm lt-heading font-semibold">Noch zu wenig historische Datenpunkte für den Portfolio-Chart</p>
                <p className="text-xs lt-muted max-w-md">
                  Klicke auf „Historie laden“, um die echten historischen Tages- und Stundenkurse für alle Coins in deinem Portfolio abzurufen.
                </p>
                {backendOnline && (
                  <button
                    type="button"
                    onClick={handleBackfillAll}
                    disabled={isBackfilling}
                    className="lt-btn-primary px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <History size={14} /> Portfolio-Historie jetzt laden
                  </button>
                )}
              </div>
            ) : (
              <div className="relative">
                <div className="flex flex-wrap justify-between items-center gap-2 min-h-[30px] mb-1">
                  {activeHoverPoint ? (
                    <div className="lt-card-subtle rounded-lg px-3 py-1.5 text-xs flex flex-wrap justify-between items-center gap-3 w-full">
                      <span className="font-mono lt-muted">
                        {formatPortfolioPointTimestamp(activeHoverPoint.pt.timestamp, selectedRange, svgGeometry.timeSpan)}
                      </span>
                      {chartMode === 'pnl' ? (
                        <span className="font-mono font-bold lt-heading">
                          <span className={activeHoverPoint.pt.pnlEur >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                            GuV {activeHoverPoint.pt.pnlEur >= 0 ? '+' : ''}
                            {formatCurrency(activeHoverPoint.pt.pnlEur, 'EUR')} (
                            {activeHoverPoint.pt.pnlPct >= 0 ? '+' : ''}
                            {activeHoverPoint.pt.pnlPct.toFixed(2)}%)
                          </span>{' '}
                          <span className="lt-muted font-normal">
                            · Wert {formatCurrency(activeHoverPoint.pt.valueEur, 'EUR')} · Einstand{' '}
                            {formatCurrency(activeHoverPoint.pt.costBasisEur, 'EUR')}
                          </span>
                        </span>
                      ) : (
                        <span className="font-mono font-bold lt-heading">
                          {formatCurrency(activeHoverPoint.pt.valueEur, 'EUR')}{' '}
                          <span className="lt-muted font-normal">
                            ({formatCurrency(activeHoverPoint.pt.valueUsd, 'USD')})
                          </span>
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex justify-between w-full text-[11px] font-mono lt-muted px-1">
                      <span>Max: {formatCurrency(svgGeometry.max, 'EUR')}</span>
                      <span>Min: {formatCurrency(svgGeometry.min, 'EUR')}</span>
                    </div>
                  )}
                </div>

                <div ref={portfolioChartRef} className="w-full h-64 overflow-hidden">
                  <svg
                    viewBox={`0 0 ${svgGeometry.width} ${svgGeometry.height}`}
                    className="w-full h-full select-none"
                    style={{ touchAction: 'pan-y' }}
                    onPointerLeave={() => setHoverIdx(null)}
                    onPointerMove={(e) => {
                      const svgX = getSvgXFromPointerEvent(
                        e.currentTarget,
                        e.clientX,
                        e.clientY,
                        svgGeometry.width,
                        svgGeometry.height
                      );
                      setHoverIdx(findNearestChartPointIndex(svgGeometry.coords, svgX));
                    }}
                  >
                    <defs>
                      <linearGradient id="ktPortfolioChartFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={chartStrokeColor} stopOpacity="0.28" />
                        <stop offset="100%" stopColor={chartStrokeColor} stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    {svgGeometry.yTicks.map((tick, i) => (
                      <g key={i}>
                        <line
                          x1={svgGeometry.padLeft}
                          y1={tick.y}
                          x2={svgGeometry.width - svgGeometry.padRight}
                          y2={tick.y}
                          stroke="var(--card-border)"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                        <text
                          x={svgGeometry.padLeft - 6}
                          y={tick.y + 3}
                          textAnchor="end"
                          fontSize="10"
                          fill="var(--text-muted)"
                          className="font-mono"
                        >
                          {formatCompactEurTick(tick.value)}
                        </text>
                      </g>
                    ))}
                    {chartMode === 'pnl' && svgGeometry.zeroY !== null && (
                      <line
                        x1={svgGeometry.padLeft}
                        y1={svgGeometry.zeroY}
                        x2={svgGeometry.width - svgGeometry.padRight}
                        y2={svgGeometry.zeroY}
                        stroke="var(--text-muted)"
                        strokeOpacity="0.6"
                        strokeDasharray="4 3"
                        strokeWidth="1.2"
                      />
                    )}
                    {svgGeometry.xTicks.map((tick, i) => (
                      <text
                        key={i}
                        x={tick.x}
                        y={svgGeometry.height - 6}
                        textAnchor={i === 0 ? 'start' : i === svgGeometry.xTicks.length - 1 ? 'end' : 'middle'}
                        fontSize="10"
                        fill="var(--text-muted)"
                        className="font-mono"
                      >
                        {formatPortfolioAxisTick(tick.ts, selectedRange, svgGeometry.timeSpan)}
                      </text>
                    ))}
                    <path d={svgGeometry.areaPath} fill="url(#ktPortfolioChartFill)" />
                    <path
                      d={svgGeometry.linePath}
                      fill="none"
                      stroke={chartStrokeColor}
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />
                    {activeHoverPoint && (
                      <>
                        <line
                          x1={activeHoverPoint.x}
                          y1={svgGeometry.padTop}
                          x2={activeHoverPoint.x}
                          y2={svgGeometry.height - svgGeometry.padBottom}
                          stroke="var(--text-muted)"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                        <circle
                          cx={activeHoverPoint.x}
                          cy={activeHoverPoint.y}
                          r="5"
                          fill={chartStrokeColor}
                          stroke="#ffffff"
                          strokeWidth="2"
                        />
                      </>
                    )}
                  </svg>
                </div>
              </div>
            )}
          </div>

          {/* CoinMarketCap-Style Breakdown of Owned Coins */}
          <div className="lt-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 id="portfolio-coins-heading" className="font-display text-base font-bold lt-heading">
                  Meine Portfolio-Coins
                </h3>
                <span className="lt-badge-info px-2 py-0.5 rounded-lg text-[11px] font-semibold">
                  {sortedCoins.length} angezeigt
                </span>
                {filters.hideSmallBalances && hiddenByDustCount > 0 && (
                  <span className="lt-card-subtle px-2 py-0.5 rounded-lg text-[11px] lt-muted">
                    {hiddenByDustCount} &lt; {filters.minValueEur} € ausgeblendet ({formatCurrency(hiddenByDustEur, 'EUR')})
                  </span>
                )}
                {filters.selectedExchanges.length > 0 && (
                  <span className="lt-badge-purple px-2 py-0.5 rounded-lg text-[11px] font-semibold">
                    Börsen: {filters.selectedExchanges.join(', ')}
                  </span>
                )}
              </div>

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
            </div>

            <div role="status" aria-live="polite" className="sr-only">
              {sortAnnouncement}
            </div>

            {sortedCoins.length === 0 ? (
              <div className="lt-card-subtle rounded-xl p-8 text-center space-y-3">
                <p className="text-sm font-semibold lt-heading">
                  {hiddenCoins.length > 0
                    ? `Keine Coins entsprechen den aktuellen Filtern (${hiddenCoins.length} ausgeblendet).`
                    : 'Keine passenden Coins gefunden.'}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenFilters}
                    className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <SlidersHorizontal size={13} /> Filter in Seitenleiste öffnen
                  </button>
                  {filters.hideSmallBalances && hiddenByDustCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeFilters({ ...filters, hideSmallBalances: false })}
                      className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Eye size={13} /> Kleinstbestände anzeigen
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="portfolio-coins-heading"
                className="overflow-x-auto -mx-4 sm:-mx-5 px-4 sm:px-5"
              >
                <table className="w-full min-w-[840px] text-left text-xs border-collapse">
                  <caption className="sr-only">Aufschlüsselung der im Portfolio vorhandenen Coins</caption>
                  <thead>
                    <tr className="lt-table-header border-b lt-border font-medium">
                      {renderSortableHeader('symbol', 'Coin', false)}
                      {renderSortableHeader('priceEur', 'Aktueller Kurs')}
                      {renderSortableHeader('change24h', '24h %')}
                      <th scope="col" className="py-2.5 px-2 font-semibold text-right">
                        Verlauf ({activeRangeLabel})
                      </th>
                      {renderSortableHeader('amount', 'Bestand')}
                      {renderSortableHeader('avgBuyPriceEur', 'Ø Kaufpreis')}
                      {renderSortableHeader('valueEur', 'Gesamtwert')}
                      {renderSortableHeader('unrealizedPnlEur', 'Gewinn / Verlust')}
                    </tr>
                  </thead>
                  <tbody className="lt-table-divider font-medium lt-text">
                    {sortedCoins.map((coin: PortfolioCoinRow) => {
                      const isExpanded = expandedSymbol === coin.symbol;
                      const isPriceMissing = coin.priceEur === 0;
                      const is24hUp = coin.change24h >= 0;
                      const isPnlUp = coin.unrealizedPnlEur >= 0;
                      const coinHistoryPts = priceHistories[coin.symbol] || [];
                      const sparkline = buildSparklinePath(coinHistoryPts.map((p) => p.priceEur));

                      return (
                        <React.Fragment key={coin.symbol}>
                          <tr
                            onClick={() => {
                              setCoinHoverIdx(null);
                              setExpandedSymbol((prev) => (prev === coin.symbol ? null : coin.symbol));
                            }}
                            className="lt-table-row transition-colors cursor-pointer"
                            title="Klicken für historischen Kursverlauf & Börsen-/Wallet-Aufteilung"
                          >
                            <td className="py-3 px-2">
                              <div className="flex items-center gap-2.5">
                                <div className="lt-badge-info w-8 h-8 rounded-xl flex items-center justify-center font-display text-xs font-extrabold shrink-0">
                                  {coin.symbol.substring(0, 3)}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-mono font-bold lt-heading text-sm flex items-center gap-1.5">
                                    <span>{coin.symbol}</span>
                                    {coin.exchangePositions.length > 0 && (
                                      <span className="lt-muted">
                                        {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                      </span>
                                    )}
                                  </div>
                                  {coin.exchanges.length > 0 && (
                                    <div className="text-[10px] lt-muted truncate max-w-[160px]">
                                      {coin.exchanges.join(', ')}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-2 text-right font-mono">
                              {isPriceMissing ? (
                                <span className="lt-muted italic">Unbekannt</span>
                              ) : (
                                <>
                                  <div className="lt-text font-semibold">
                                    {formatCurrency(coin.priceEur, 'EUR', coin.priceEur < 1 ? 4 : 2)}
                                  </div>
                                  <div className="text-[10px] lt-muted">
                                    {formatCurrency(coin.priceUsd, 'USD', coin.priceUsd < 1 ? 4 : 2)}
                                  </div>
                                </>
                              )}
                            </td>

                            <td className="py-3 px-2 text-right font-mono">
                              {isPriceMissing ? (
                                <span className="lt-muted">—</span>
                              ) : (
                                <span
                                  className={`inline-flex items-center justify-end gap-0.5 font-bold ${
                                    is24hUp ? 'text-emerald-500' : 'text-rose-500'
                                  }`}
                                >
                                  {is24hUp ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                                  {is24hUp ? '+' : ''}
                                  {coin.change24h.toFixed(2)}%
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-2 text-right">
                              {sparkline ? (
                                <svg
                                  viewBox="0 0 92 28"
                                  className="w-[92px] h-[28px] inline-block align-middle"
                                  aria-label={`Kursverlauf ${coin.symbol} (${activeRangeLabel})`}
                                >
                                  <path
                                    d={sparkline.path}
                                    fill="none"
                                    stroke={sparkline.isPositive ? '#10b981' : '#f43f5e'}
                                    strokeWidth="1.8"
                                    strokeLinejoin="round"
                                    strokeLinecap="round"
                                  />
                                </svg>
                              ) : (
                                <span className="lt-muted font-mono">—</span>
                              )}
                            </td>

                            <td className="py-3 px-2 text-right font-mono">
                              <div className="lt-heading font-bold">
                                {formatCryptoAmount(coin.amount)} {coin.symbol}
                              </div>
                              <div className="flex items-center justify-end gap-1.5 mt-1">
                                <div
                                  className="w-12 h-1.5 rounded-full overflow-hidden"
                                  style={{ backgroundColor: 'var(--donut-track)' }}
                                >
                                  <div
                                    className="h-full rounded-full"
                                    style={{ width: `${Math.min(100, coin.share)}%`, backgroundColor: 'var(--primary)' }}
                                  />
                                </div>
                                <span className="text-[10px] lt-muted">{coin.share.toFixed(1)}%</span>
                              </div>
                            </td>

                            <td className="py-3 px-2 text-right font-mono">
                              {coin.hasCostBasis ? (
                                <span className="lt-text">
                                  {formatCurrency(coin.avgBuyPriceEur, 'EUR', coin.avgBuyPriceEur < 1 ? 4 : 2)}
                                </span>
                              ) : (
                                <span className="lt-muted">—</span>
                              )}
                            </td>

                            <td className="py-3 px-2 text-right font-mono">
                              {isPriceMissing ? (
                                <span className="lt-muted">—</span>
                              ) : (
                                <>
                                  <div className="lt-heading font-bold">{formatCurrency(coin.valueEur, 'EUR')}</div>
                                  <div
                                    className={`text-[10px] ${
                                      coin.change24hEur >= 0 ? 'text-emerald-500' : 'text-rose-500'
                                    }`}
                                  >
                                    {coin.change24hEur >= 0 ? '+' : ''}
                                    {formatCurrency(coin.change24hEur, 'EUR')} (24h)
                                  </div>
                                </>
                              )}
                            </td>

                            <td className="py-3 px-2 text-right font-mono">
                              {coin.hasCostBasis && !isPriceMissing ? (
                                <>
                                  <div className={`font-bold ${isPnlUp ? 'text-emerald-500' : 'text-rose-500'}`}>
                                    {isPnlUp ? '+' : ''}
                                    {formatCurrency(coin.unrealizedPnlEur, 'EUR')}
                                  </div>
                                  <div className={`text-[10px] ${isPnlUp ? 'text-emerald-500' : 'text-rose-500'}`}>
                                    {isPnlUp ? '+' : ''}
                                    {coin.unrealizedPnlPct.toFixed(2)}%
                                  </div>
                                </>
                              ) : (
                                <span className="lt-muted">—</span>
                              )}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="lt-card-subtle">
                              <td colSpan={8} className="px-4 py-4 space-y-4">
                                {coin.exchangePositions.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    <span className="font-semibold lt-muted mr-1">Bestand je Börse / Wallet:</span>
                                    {coin.exchangePositions.map((ep) => (
                                      <span
                                        key={ep.exchange}
                                        className="lt-card px-2.5 py-1 rounded-lg font-mono flex items-center gap-1.5"
                                      >
                                        <strong className="lt-heading">{ep.exchange}:</strong>
                                        <span>
                                          {formatCryptoAmount(ep.amount)} {coin.symbol}
                                        </span>
                                        {ep.valueEur > 0 && (
                                          <span className="lt-muted">({formatCurrency(ep.valueEur, 'EUR')})</span>
                                        )}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                <div className="lt-card rounded-xl p-3.5 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-3 text-xs">
                                      <span className="font-display font-bold lt-heading">
                                        Historischer Kursverlauf: <span className="font-mono lt-primary-text">{coin.symbol}</span> ({activeRangeLabel})
                                      </span>
                                      {expandedCoinStats && (
                                        <div className="flex flex-wrap gap-3 text-[11px] lt-muted font-mono">
                                          <span className={expandedCoinStats.changePct >= 0 ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                                            {expandedCoinStats.changePct >= 0 ? '+' : ''}
                                            {expandedCoinStats.changePct.toFixed(2)}%
                                          </span>
                                          <span>Tief: {formatCurrency(expandedCoinStats.min, 'EUR', expandedCoinStats.min < 1 ? 4 : 2)}</span>
                                          <span>Hoch: {formatCurrency(expandedCoinStats.max, 'EUR', expandedCoinStats.max < 1 ? 4 : 2)}</span>
                                        </div>
                                      )}
                                    </div>

                                    {expandedCoinSeries.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const rows = [
                                            'Zeitstempel;ISO_Datum;Symbol;Preis_EUR;Preis_USD',
                                            ...expandedCoinSeries.map(
                                              (p) =>
                                                `${p.timestamp};${new Date(p.timestamp * 1000).toISOString()};${coin.symbol};${p.valueEur};${p.valueUsd}`
                                            ),
                                          ];
                                          const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
                                          const url = URL.createObjectURL(blob);
                                          const a = document.createElement('a');
                                          a.href = url;
                                          a.download = `kryptotracker_${coin.symbol}_kurshistorie_${selectedRange}.csv`;
                                          a.click();
                                          URL.revokeObjectURL(url);
                                        }}
                                        className="lt-btn-secondary px-2.5 py-1 rounded-lg text-[11px] flex items-center gap-1 cursor-pointer"
                                      >
                                        <Download size={12} /> Kurs-CSV
                                      </button>
                                    )}
                                  </div>

                                  {!expandedCoinGeometry ? (
                                    <p className="text-xs lt-muted py-4 text-center">
                                      Noch zu wenig historische Datenpunkte für {coin.symbol}. Klicke oben auf „Historie laden“.
                                    </p>
                                  ) : (
                                    <div onClick={(e) => e.stopPropagation()}>
                                      <div className="min-h-[22px] text-[11px] font-mono mb-1 flex justify-between items-center">
                                        {activeCoinHoverPoint ? (
                                          <>
                                            <span className="lt-muted">
                                              {formatPortfolioPointTimestamp(
                                                activeCoinHoverPoint.pt.timestamp,
                                                selectedRange,
                                                expandedCoinGeometry.timeSpan
                                              )}
                                            </span>
                                            <span className="font-bold lt-heading">
                                              {formatCurrency(activeCoinHoverPoint.pt.valueEur, 'EUR', activeCoinHoverPoint.pt.valueEur < 1 ? 4 : 2)}{' '}
                                              <span className="lt-muted font-normal">
                                                ({formatCurrency(activeCoinHoverPoint.pt.valueUsd, 'USD', activeCoinHoverPoint.pt.valueUsd < 1 ? 4 : 2)})
                                              </span>
                                            </span>
                                          </>
                                        ) : (
                                          <span className="lt-muted">Maus über Kurve bewegen für Einzelwerte</span>
                                        )}
                                      </div>

                                      <div ref={coinChartRef} className="w-full h-44 overflow-hidden">
                                        <svg
                                          viewBox={`0 0 ${expandedCoinGeometry.width} ${expandedCoinGeometry.height}`}
                                          className="w-full h-full select-none"
                                          style={{ touchAction: 'pan-y' }}
                                          onPointerLeave={() => setCoinHoverIdx(null)}
                                          onPointerMove={(e) => {
                                            const svgX = getSvgXFromPointerEvent(
                                              e.currentTarget,
                                              e.clientX,
                                              e.clientY,
                                              expandedCoinGeometry.width,
                                              expandedCoinGeometry.height
                                            );
                                            setCoinHoverIdx(
                                              findNearestChartPointIndex(expandedCoinGeometry.coords, svgX)
                                            );
                                          }}
                                        >
                                          {(() => {
                                            const coinColor =
                                              (expandedCoinStats?.changePct ?? 0) >= 0 ? '#10b981' : '#f43f5e';
                                            return (
                                              <>
                                                <defs>
                                                  <linearGradient id={`ktCoinFill-${coin.symbol}`} x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="0%" stopColor={coinColor} stopOpacity="0.24" />
                                                    <stop offset="100%" stopColor={coinColor} stopOpacity="0.02" />
                                                  </linearGradient>
                                                </defs>
                                                {expandedCoinGeometry.yTicks.map((tick, i) => (
                                                  <g key={i}>
                                                    <line
                                                      x1={expandedCoinGeometry.padLeft}
                                                      y1={tick.y}
                                                      x2={expandedCoinGeometry.width - expandedCoinGeometry.padRight}
                                                      y2={tick.y}
                                                      stroke="var(--card-border)"
                                                      strokeDasharray="3 3"
                                                      strokeWidth="1"
                                                    />
                                                    <text
                                                      x={expandedCoinGeometry.padLeft - 6}
                                                      y={tick.y + 3}
                                                      textAnchor="end"
                                                      fontSize="10"
                                                      fill="var(--text-muted)"
                                                      className="font-mono"
                                                    >
                                                      €{tick.value < 1 ? tick.value.toFixed(3) : tick.value >= 1000 ? `${(tick.value / 1000).toFixed(1)}k` : tick.value.toFixed(2)}
                                                    </text>
                                                  </g>
                                                ))}
                                                {expandedCoinGeometry.xTicks.map((tick, i) => (
                                                  <text
                                                    key={i}
                                                    x={tick.x}
                                                    y={expandedCoinGeometry.height - 5}
                                                    textAnchor={
                                                      i === 0 ? 'start' : i === expandedCoinGeometry.xTicks.length - 1 ? 'end' : 'middle'
                                                    }
                                                    fontSize="10"
                                                    fill="var(--text-muted)"
                                                    className="font-mono"
                                                  >
                                                    {formatPortfolioAxisTick(
                                                      tick.ts,
                                                      selectedRange,
                                                      expandedCoinGeometry.timeSpan
                                                    )}
                                                  </text>
                                                ))}
                                                <path d={expandedCoinGeometry.areaPath} fill={`url(#ktCoinFill-${coin.symbol})`} />
                                                <path
                                                  d={expandedCoinGeometry.linePath}
                                                  fill="none"
                                                  stroke={coinColor}
                                                  strokeWidth="2.2"
                                                  strokeLinejoin="round"
                                                />
                                                {activeCoinHoverPoint && (
                                                  <>
                                                    <line
                                                      x1={activeCoinHoverPoint.x}
                                                      y1={expandedCoinGeometry.padTop}
                                                      x2={activeCoinHoverPoint.x}
                                                      y2={expandedCoinGeometry.height - expandedCoinGeometry.padBottom}
                                                      stroke="var(--text-muted)"
                                                      strokeDasharray="3 3"
                                                      strokeWidth="1"
                                                    />
                                                    <circle
                                                      cx={activeCoinHoverPoint.x}
                                                      cy={activeCoinHoverPoint.y}
                                                      r="4.5"
                                                      fill={coinColor}
                                                      stroke="#ffffff"
                                                      strokeWidth="2"
                                                    />
                                                  </>
                                                )}
                                              </>
                                            );
                                          })()}
                                        </svg>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {hiddenCoins.length > 0 && sortedCoins.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t lt-border text-xs lt-muted">
                <span>
                  {hiddenCoins.length} {hiddenCoins.length === 1 ? 'Coin' : 'Coins'} durch aktive Filter ausgeblendet (zusammen {formatCurrency(hiddenTotalEur, 'EUR')}).
                </span>
                <button
                  type="button"
                  onClick={onOpenFilters}
                  className="lt-primary-text font-semibold hover:underline cursor-pointer"
                >
                  Filter in Seitenleiste ändern
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
