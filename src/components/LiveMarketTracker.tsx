import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Activity,
  RefreshCw,
  Plus,
  X,
  TrendingUp,
  TrendingDown,
  Download,
  History,
  Settings2,
  Wifi,
  WifiOff,
  Check,
  ExternalLink,
} from 'lucide-react';
import { BackendAPI, type LivePriceEntry, type PriceHistoryPoint } from '../utils/api';

const RANGE_OPTIONS: { id: string; label: string }[] = [
  { id: '24h', label: '24H' },
  { id: '7d', label: '7T' },
  { id: '30d', label: '30T' },
  { id: '90d', label: '90T' },
  { id: '1y', label: '1J' },
  { id: 'all', label: 'ALLE' },
];

export const LiveMarketTracker: React.FC = () => {
  const [prices, setPrices] = useState<Record<string, LivePriceEntry>>({});
  const [watchlist, setWatchlist] = useState<string[]>(['BTC', 'ETH', 'SOL', 'XRP', 'ADA', 'SUI', 'LINK']);
  const [fxRates, setFxRates] = useState<Record<string, number>>({ EUR: 1, USD: 1.08, CHF: 0.94, GBP: 0.85 });
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTC');
  const [selectedRange, setSelectedRange] = useState<string>('7d');
  const [historyPoints, setHistoryPoints] = useState<PriceHistoryPoint[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [isBackfilling, setIsBackfilling] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [newSymbol, setNewSymbol] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [fcaKey, setFcaKey] = useState('');
  const [pollInterval, setPollInterval] = useState<number>(60);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  const loadInitialData = useCallback(async () => {
    try {
      setErrorMsg(null);
      const [live, settingsRes] = await Promise.all([
        BackendAPI.getLivePrices(),
        BackendAPI.getSettings(),
      ]);
      setPrices(live.prices || {});
      if (live.watchlist?.length) {
        setWatchlist(live.watchlist);
        setSelectedSymbol((prev) => (live.watchlist.includes(prev) ? prev : live.watchlist[0]));
      }
      if (live.fxRates) setFxRates(live.fxRates);
      setLastUpdated(live.lastUpdated);
      setSources(live.sources || []);

      const s = settingsRes.settings || {};
      if (typeof s.freecryptoapi_key === 'string') setFcaKey(s.freecryptoapi_key);
      if (typeof s.poll_interval_seconds === 'number') setPollInterval(s.poll_interval_seconds);
    } catch (err: any) {
      setErrorMsg(err.message || 'Lokaler Kurs-Server nicht erreichbar.');
    }
  }, []);

  const loadHistory = useCallback(async (sym: string, range: string) => {
    if (!sym) return;
    setHistoryLoading(true);
    setHoverIdx(null);
    try {
      const res = await BackendAPI.getPriceHistory(sym, range);
      setHistoryPoints(res.points || []);
    } catch {
      setHistoryPoints([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    loadHistory(selectedSymbol, selectedRange);
  }, [selectedSymbol, selectedRange, loadHistory]);

  // WebSocket live connection
  useEffect(() => {
    if (typeof window === 'undefined') return;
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
            setPrices(data.prices);
            if (data.fxRates) setFxRates(data.fxRates);
            if (data.lastUpdated) setLastUpdated(data.lastUpdated);
            if (data.sources) setSources(data.sources);
          }
        } catch {
          // ignore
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
  }, []);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      const res = await BackendAPI.refreshPrices(watchlist);
      setPrices(res.prices || {});
      if (res.fxRates) setFxRates(res.fxRates);
      setLastUpdated(res.lastUpdated);
      setSources(res.sources || []);
      await loadHistory(selectedSymbol, selectedRange);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleAddWatchlist = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = newSymbol.trim().toUpperCase();
    if (!sym || watchlist.includes(sym)) {
      setNewSymbol('');
      return;
    }
    const next = [...watchlist, sym];
    setWatchlist(next);
    setNewSymbol('');
    setSelectedSymbol(sym);
    try {
      const res = await BackendAPI.setWatchlist(next);
      setPrices((prev) => ({ ...prev, ...(res.prices || {}) }));
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleRemoveWatchlist = async (sym: string) => {
    const next = watchlist.filter((s) => s !== sym);
    setWatchlist(next);
    if (selectedSymbol === sym && next.length > 0) {
      setSelectedSymbol(next[0]);
    }
    try {
      await BackendAPI.setWatchlist(next);
    } catch {
      // ignore
    }
  };

  const handleBackfill = async () => {
    setIsBackfilling(true);
    try {
      await BackendAPI.backfillPriceHistory(selectedSymbol, 365);
      await loadHistory(selectedSymbol, selectedRange);
    } catch (err: any) {
      setErrorMsg('Historie konnte nicht geladen werden: ' + err.message);
    } finally {
      setIsBackfilling(false);
    }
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
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleExportCsv = () => {
    if (historyPoints.length === 0) return;
    const rows = [
      'Zeitstempel;ISO_Datum;Symbol;Preis_EUR;Preis_USD;Quelle',
      ...historyPoints.map(
        (p) =>
          `${p.timestamp};${new Date(p.timestamp * 1000).toISOString()};${p.symbol};${p.priceEur};${p.priceUsd};${p.source || ''}`
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kryptotracker_kurshistorie_${selectedSymbol}_${selectedRange}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const chartStats = useMemo(() => {
    if (historyPoints.length === 0) return null;
    const vals = historyPoints.map((p) => p.priceEur);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const first = vals[0];
    const last = vals[vals.length - 1];
    const changePct = first > 0 ? ((last - first) / first) * 100 : 0;
    return { min, max, first, last, changePct, count: historyPoints.length };
  }, [historyPoints]);

  const svgGeometry = useMemo(() => {
    if (historyPoints.length < 2) return null;
    const width = 800;
    const height = 260;
    const padX = 16;
    const padY = 18;
    const vals = historyPoints.map((p) => p.priceEur);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || min * 0.02 || 1;

    const coords = historyPoints.map((pt, idx) => {
      const x = padX + (idx / (historyPoints.length - 1)) * (width - 2 * padX);
      const y = height - padY - ((pt.priceEur - min) / span) * (height - 2 * padY);
      return { x, y, pt };
    });

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

    return { width, height, coords, linePath, areaPath };
  }, [historyPoints]);

  const activeHoverPoint =
    hoverIdx !== null && svgGeometry && svgGeometry.coords[hoverIdx] ? svgGeometry.coords[hoverIdx] : null;

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="lt-card rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold lt-heading flex items-center gap-2">
            <Activity className="lt-primary-text shrink-0" size={20} />
            Live-Kurstracking &amp; Historie
          </h2>
          <p className="text-xs lt-muted mt-0.5">
            Kostenlose Echtzeit-Kurse (FreeCryptoAPI, Binance, CryptoCompare, CoinGecko) &amp; lokale SQLite-Historie.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${wsConnected ? 'lt-badge-success' : 'lt-badge-warning'}`}>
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
            className="lt-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs"
          >
            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
            Aktualisieren
          </button>

          <button
            type="button"
            onClick={() => setShowSettings((prev) => !prev)}
            className="lt-btn-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs"
          >
            <Settings2 size={13} /> Quellen &amp; API
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="lt-badge-danger rounded-xl p-3 text-xs font-medium">{errorMsg}</div>
      )}

      {/* Optional FreeCryptoAPI / Polling Settings */}
      {showSettings && (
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
              className="lt-btn-primary px-4 py-2 rounded-xl text-xs flex items-center gap-1.5"
            >
              {settingsSaved ? <Check size={13} /> : <Settings2 size={13} />}
              {settingsSaved ? 'Gespeichert' : 'Einstellungen speichern'}
            </button>
          </div>
        </div>
      )}

      {/* Watchlist Add + Ticker Grid */}
      <div className="lt-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <h3 className="font-display text-sm font-bold lt-heading">Beobachtungsliste (Watchlist)</h3>
          <form onSubmit={handleAddWatchlist} className="flex gap-2 w-full sm:w-auto">
            <input
              type="text"
              value={newSymbol}
              onChange={(e) => setNewSymbol(e.target.value.toUpperCase())}
              placeholder="Symbol z.B. AVAX, DOT..."
              className="lt-input rounded-xl px-3 py-1.5 text-xs uppercase flex-1 sm:w-44"
            />
            <button type="submit" className="lt-btn-primary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1">
              <Plus size={13} /> Hinzufügen
            </button>
          </form>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {watchlist.map((sym) => {
            const p = prices[sym];
            const isSelected = selectedSymbol === sym;
            const chg = p?.change24h ?? 0;
            return (
              <div
                key={sym}
                onClick={() => setSelectedSymbol(sym)}
                className={`rounded-xl p-3 cursor-pointer transition relative group ${
                  isSelected ? 'lt-btn-primary' : 'lt-card-subtle hover:opacity-90'
                }`}
              >
                {watchlist.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveWatchlist(sym);
                    }}
                    title="Aus Watchlist entfernen"
                    className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-black/15 transition"
                  >
                    <X size={12} />
                  </button>
                )}
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="font-mono font-bold text-sm">{sym}</span>
                  <span
                    className={`text-[10px] font-bold flex items-center gap-0.5 ${
                      isSelected ? '' : chg >= 0 ? 'text-emerald-500' : 'text-rose-500'
                    }`}
                  >
                    {chg >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                    {chg >= 0 ? '+' : ''}
                    {chg.toFixed(2)}%
                  </span>
                </div>
                <div className="font-mono font-bold text-sm">
                  {p && p.eur > 0
                    ? `€${p.eur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: p.eur < 1 ? 4 : 2 })}`
                    : '—'}
                </div>
                <div className={`text-[10px] font-mono ${isSelected ? 'opacity-80' : 'lt-muted'}`}>
                  {p && p.usd > 0
                    ? `$${p.usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: p.usd < 1 ? 4 : 2 })}`
                    : 'Lade...'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Price History Chart */}
      <div className="lt-card rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
          <div>
            <h3 className="font-display text-base sm:text-lg font-bold lt-heading flex items-center gap-2">
              Kursverlauf: <span className="font-mono lt-primary-text">{selectedSymbol}</span>
            </h3>
            {chartStats && (
              <div className="flex flex-wrap gap-3 text-xs lt-muted mt-1">
                <span>
                  Aktuell:{' '}
                  <strong className="lt-heading font-mono">
                    €{chartStats.last.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                  </strong>
                </span>
                <span>
                  Veränderung:{' '}
                  <strong className={chartStats.changePct >= 0 ? 'text-emerald-500 font-mono' : 'text-rose-500 font-mono'}>
                    {chartStats.changePct >= 0 ? '+' : ''}
                    {chartStats.changePct.toFixed(2)}%
                  </strong>
                </span>
                <span>
                  Tief: <strong className="lt-text font-mono">€{chartStats.min.toLocaleString('de-DE', { maximumFractionDigits: 4 })}</strong>
                </span>
                <span>
                  Hoch: <strong className="lt-text font-mono">€{chartStats.max.toLocaleString('de-DE', { maximumFractionDigits: 4 })}</strong>
                </span>
                <span>({chartStats.count} Punkte)</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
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

            <button
              type="button"
              onClick={handleBackfill}
              disabled={isBackfilling}
              className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5"
              title="Historische Tageskurse (bis zu 365 Tage) kostenlos von Binance/CryptoCompare laden"
            >
              <History size={13} className={isBackfilling ? 'animate-spin' : ''} />
              {isBackfilling ? 'Lade Historie...' : '365T Historie laden'}
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={historyPoints.length === 0}
              className="lt-btn-secondary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download size={13} /> CSV
            </button>
          </div>
        </div>

        {/* SVG Chart */}
        {historyLoading ? (
          <div className="h-64 flex items-center justify-center lt-muted text-xs">Lade Kurshistorie...</div>
        ) : !svgGeometry ? (
          <div className="h-64 lt-card-subtle rounded-xl flex flex-col items-center justify-center p-6 text-center space-y-3">
            <p className="text-sm lt-heading font-semibold">Noch zu wenig historische Datenpunkte für {selectedSymbol}</p>
            <p className="text-xs lt-muted max-w-md">
              Der Hintergrund-Tracker zeichnet ab sofort jeden Abruf in der lokalen SQLite-Datenbank auf. Du kannst außerdem direkt 365 Tage echte Historie kostenlos nachladen:
            </p>
            <button
              type="button"
              onClick={handleBackfill}
              disabled={isBackfilling}
              className="lt-btn-primary px-4 py-2 rounded-xl text-xs flex items-center gap-1.5"
            >
              <History size={14} /> Jetzt 365 Tage Historie laden
            </button>
          </div>
        ) : (
          <div className="relative">
            {activeHoverPoint && (
              <div className="lt-card-subtle rounded-lg px-3 py-1.5 text-xs mb-2 flex flex-wrap justify-between items-center gap-2">
                <span className="font-mono lt-muted">
                  {new Date(activeHoverPoint.pt.timestamp * 1000).toLocaleString('de-DE')}
                </span>
                <span className="font-mono font-bold lt-heading">
                  €{activeHoverPoint.pt.priceEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}{' '}
                  <span className="lt-muted font-normal">
                    (${activeHoverPoint.pt.priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })})
                  </span>
                </span>
              </div>
            )}
            <svg
              viewBox={`0 0 ${svgGeometry.width} ${svgGeometry.height}`}
              className="w-full h-64 select-none"
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = (e.clientX - rect.left) / rect.width;
                const idx = Math.min(
                  svgGeometry.coords.length - 1,
                  Math.max(0, Math.round(relX * (svgGeometry.coords.length - 1)))
                );
                setHoverIdx(idx);
              }}
            >
              <defs>
                <linearGradient id="ktChartFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <path d={svgGeometry.areaPath} fill="url(#ktChartFill)" />
              <path d={svgGeometry.linePath} fill="none" stroke="var(--primary)" strokeWidth="2.5" strokeLinejoin="round" />
              {activeHoverPoint && (
                <>
                  <line
                    x1={activeHoverPoint.x}
                    y1={10}
                    x2={activeHoverPoint.x}
                    y2={svgGeometry.height - 10}
                    stroke="var(--text-muted)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  <circle cx={activeHoverPoint.x} cy={activeHoverPoint.y} r="5" fill="var(--primary)" stroke="#ffffff" strokeWidth="2" />
                </>
              )}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
};
