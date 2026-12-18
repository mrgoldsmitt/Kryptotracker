import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Database,
  Download,
  ShieldCheck,
  PlusCircle,
  Trash2,
  Calendar,
  User,
  Layers,
  Coins,
  FilePlus2,
  HardDriveDownload,
  HardDriveUpload,
  Sun,
  Moon,
  Contrast,
  Palette,
  SquareSplitHorizontal,
  WalletCards,
  Activity,
  Wifi,
  Copy,
  Check,
  Menu,
  RefreshCw,
} from 'lucide-react';
import { ManualTransactionModal } from './components/ManualTransactionModal';
import { LiveMarketTracker } from './components/LiveMarketTracker';
import { FilterDrawer } from './components/FilterDrawer';
import { ChangelogModal } from './components/ChangelogModal';
import { LogViewerModal } from './components/LogViewerModal';
import { appLogger } from './utils/appLogger';
import { BackendAPI, isBackendAvailable, type NetworkInfo } from './utils/api';
import confetti from 'canvas-confetti';
import { LocalDB } from './utils/db';
import type { Transaction } from './utils/db';
import type { FifoMode, TaxCalculationResult } from './utils/fifoEngine';
import { Dashboard } from './components/Dashboard';
import { ImportZone } from './components/ImportZone';
import { LedgerTable } from './components/LedgerTable';
import { TaxExporter } from './components/TaxExporter';
import { PortfolioOverview } from './components/PortfolioOverview';
import {
  applyPortfolioFilters,
  buildPortfolioSnapshot,
  calculateCurrentHoldings,
  calculateHoldingsByExchange,
  countActiveCustomFilters,
  DEFAULT_PORTFOLIO_FILTERS,
  loadSavedPortfolioFilters,
  savePortfolioFilters,
  type PortfolioFilters,
} from './utils/portfolioUtils';
import { fetchCurrentPrices } from './utils/priceService';
import type { CoinPrices } from './utils/priceService';
import { THEMES, applyTheme, getInitialTheme, getThemeMeta, type ThemeId } from './utils/theme';

const renderThemeIcon = (theme: ThemeId) => {
  switch (theme) {
    case 'light':
      return <Sun size={15} />;
    case 'dark':
      return <Moon size={15} />;
    case 'gray':
      return <Contrast size={15} />;
    case 'dark-gray':
      return <SquareSplitHorizontal size={15} />;
    case 'webuntis':
    default:
      return <Palette size={15} />;
  }
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'market' | 'portfolio' | 'ledger' | 'import' | 'export'>('dashboard');
  const [isLanModalOpen, setIsLanModalOpen] = useState(false);
  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null);
  const [copiedLan, setCopiedLan] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const currentYear = new Date().getFullYear();
  const availableYears = useMemo(() => {
    const maxYear = Math.max(2026, currentYear);
    return Array.from({ length: maxYear - 2017 + 1 }, (_, i) => maxYear - i);
  }, [currentYear]);
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [fifoMode, setFifoMode] = useState<FifoMode>('global');
  const [theme, setTheme] = useState<ThemeId>(() => getInitialTheme());
  const [isThemeMenuOpen, setIsThemeMenuOpen] = useState(false);
  const [themeMenuPos, setThemeMenuPos] = useState<{ top: number; right: number } | null>(null);

  const [calcResult, setCalcResult] = useState<TaxCalculationResult | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [username, setUsername] = useState('Kryptotracker-Nutzer');
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [isImprintModalOpen, setIsImprintModalOpen] = useState(false);
  const [isManualTxModalOpen, setIsManualTxModalOpen] = useState(false);
  const [editingManualTx, setEditingManualTx] = useState<Transaction | null>(null);
  const [prefillGapData, setPrefillGapData] = useState<{ asset: string; amount: number; exchange: string; timestamp: string } | null>(null);
  const [highlightedTxId, setHighlightedTxId] = useState<string | undefined>(undefined);

  const [prices, setPrices] = useState<CoinPrices>({});
  const [pricesLoading, setPricesLoading] = useState<boolean>(false);
  const [pricesError, setPricesError] = useState<string | null>(null);
  const [pricesLastUpdated, setPricesLastUpdated] = useState<Date | null>(null);
  const [portfolioFilters, setPortfolioFilters] = useState<PortfolioFilters>(() => loadSavedPortfolioFilters());
  const [isFilterDrawerOpen, setIsFilterDrawerOpen] = useState(false);
  const [isPageRefreshing, setIsPageRefreshing] = useState(false);
  const [isChangelogModalOpen, setIsChangelogModalOpen] = useState(false);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [logErrorCount, setLogErrorCount] = useState<number>(
    () => appLogger.getEntries().filter((e) => e.level === 'ERROR').length
  );

  useEffect(() => {
    return appLogger.subscribe((entries) => {
      setLogErrorCount(entries.filter((e) => e.level === 'ERROR').length);
    });
  }, []);

  const handleChangePortfolioFilters = useCallback((next: PortfolioFilters) => {
    setPortfolioFilters(next);
    savePortfolioFilters(next);
  }, []);

  const handleResetPortfolioFilters = useCallback(() => {
    const reset = { ...DEFAULT_PORTFOLIO_FILTERS };
    setPortfolioFilters(reset);
    savePortfolioFilters(reset);
  }, []);

  const handlePricesSync = useCallback((nextPrices: CoinPrices, updatedAt: Date) => {
    setPrices((prev) => ({ ...prev, ...nextPrices }));
    setPricesLastUpdated(updatedAt);
  }, []);

  const themeButtonRef = useRef<HTMLDivElement | null>(null);
  const themeDropdownRef = useRef<HTMLDivElement | null>(null);

  // Apply Lerntoolbox-style theme whenever it changes
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const updateThemeMenuPos = useCallback(() => {
    const el = themeButtonRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = 208; // w-52
    const maxRight = Math.max(10, window.innerWidth - menuWidth - 10);
    const right = Math.max(10, Math.min(window.innerWidth - rect.right, maxRight));
    setThemeMenuPos({
      top: rect.bottom + 8,
      right,
    });
  }, []);

  // Position & close theme menu on outside pointerdown, Escape, resize, or scroll
  useEffect(() => {
    if (!isThemeMenuOpen) return;
    updateThemeMenuPos();

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        themeButtonRef.current &&
        !themeButtonRef.current.contains(target) &&
        themeDropdownRef.current &&
        !themeDropdownRef.current.contains(target)
      ) {
        setIsThemeMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsThemeMenuOpen(false);
      }
    };

    const handleReposition = () => updateThemeMenuPos();

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isThemeMenuOpen, updateThemeMenuPos]);

  // Berechne die aktuellen Bestände lokal aus Transaktionen
  const holdings = useMemo(() => {
    return calculateCurrentHoldings(transactions);
  }, [transactions]);

  const activeSymbols = useMemo(() => {
    return Object.keys(holdings);
  }, [holdings]);

  // Funktion zum Laden der Krypto-Kurse
  const loadPrices = useCallback(async () => {
    if (activeSymbols.length === 0) {
      setPrices({});
      setPricesError(null);
      return;
    }
    setPricesLoading(true);
    setPricesError(null);
    try {
      const fetched = await fetchCurrentPrices(activeSymbols);
      setPrices(fetched);
      setPricesLastUpdated(new Date());
    } catch (err: any) {
      setPricesError(err.message || 'Fehler beim Laden der Kurse');
    } finally {
      setPricesLoading(false);
    }
  }, [activeSymbols]);

  // Automatisch Kurse abrufen bei Bestandsänderung
  useEffect(() => {
    loadPrices();
  }, [loadPrices]);

  const availableExchanges = useMemo(
    () => Object.keys(calculateHoldingsByExchange(transactions)).sort((a, b) => a.localeCompare(b, 'de-DE')),
    [transactions]
  );

  const drawerFilterMetrics = useMemo(() => {
    const snap = buildPortfolioSnapshot(transactions, holdings, prices, fifoMode);
    const hasAnyPrice = Object.values(prices).some((p) => p && p.eur > 0);
    const applied = applyPortfolioFilters(snap.coins, portfolioFilters, pricesLoading && !hasAnyPrice);
    const visibleAssetSet = new Set(applied.visibleCoins.map((c) => c.symbol.trim().toUpperCase()));
    const filteredEur = applied.visibleCoins.reduce((sum, c) => sum + c.valueEur, 0);
    const filteredUsd = applied.visibleCoins.reduce((sum, c) => sum + c.valueUsd, 0);
    return {
      visibleCount: applied.visibleCoins.length,
      totalCount: snap.coins.length,
      hiddenByDustCount: applied.hiddenByDustCount,
      hiddenByDustEur: applied.hiddenByDustEur,
      visibleAssetSet,
      filteredEur,
      filteredUsd,
    };
  }, [transactions, holdings, prices, fifoMode, portfolioFilters, pricesLoading]);

  const totalPortfolioEur = drawerFilterMetrics.filteredEur;
  const totalPortfolioUsd = drawerFilterMetrics.filteredUsd;
  const visibleAssets = drawerFilterMetrics.visibleAssetSet;

  const activeFilterCount = useMemo(() => countActiveCustomFilters(portfolioFilters), [portfolioFilters]);

  const handleNavigateToTransaction = (txId: string) => {
    setHighlightedTxId(txId);
    setActiveTab('ledger');
  };

  // Web Worker reference
  const workerRef = useRef<Worker | null>(null);
  const dbImportRef = useRef<HTMLInputElement | null>(null);

  const loadTransactionsFromDB = useCallback(async () => {
    try {
      const loadedTxs = await LocalDB.getTransactions();
      setTransactions(loadedTxs);
    } catch (err) {
      console.error('Datenbank konnte nicht geladen werden:', err);
    }
  }, []);

  const handleOpenLanModal = async () => {
    setIsLanModalOpen(true);
    try {
      if (await isBackendAvailable(true)) {
        const info = await BackendAPI.getNetworkInfo();
        setNetworkInfo(info);
      }
    } catch {
      setNetworkInfo(null);
    }
  };

  const handleRefreshPageAndData = useCallback(() => {
    setIsPageRefreshing(true);
    window.location.reload();
  }, []);

  // Load transactions & settings from SQLite/IndexedDB on startup
  useEffect(() => {
    const loadData = async () => {
      try {
        const loadedTxs = await LocalDB.getTransactions();
        setTransactions(loadedTxs);

        const storedUser = await LocalDB.getSetting<string>('username');
        if (storedUser) setUsername(storedUser);

        const storedFifoMode = await LocalDB.getSetting<FifoMode>('fifoMode');
        if (storedFifoMode === 'global' || storedFifoMode === 'wallet') {
          setFifoMode(storedFifoMode);
        }
      } catch (err) {
        console.error('IndexedDB konnte nicht geladen werden:', err);
      }
    };
    loadData();
  }, []);

  // Initialize Web Worker
  useEffect(() => {
    workerRef.current = new Worker(
      new URL('./workers/fifoWorker.ts', import.meta.url),
      { type: 'module' }
    );

    workerRef.current.onmessage = (event) => {
      const { success, result, error } = event.data;
      if (success) {
        setCalcResult(result);

        if (result.taxMatches.length > 0 && result.errors.length === 0) {
          confetti({
            particleCount: 80,
            spread: 60,
            origin: { y: 0.8 },
            colors: ['#0086cb', '#00255e', '#10b981'],
          });
        }
      } else {
        appLogger.error('FIFOWorker', 'Berechnungsfehler im Web Worker', String(error || ''));
        console.error('Berechnungsfehler im Web Worker:', error);
      }
      setIsCalculating(false);
    };

    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  // Dispatch calculation to Web Worker when transactions, selected year or fifoMode changes
  useEffect(() => {
    if (transactions.length === 0) {
      setCalcResult(null);
      return;
    }

    setIsCalculating(true);
    workerRef.current?.postMessage({
      transactions,
      year: selectedYear,
      fifoMode,
    });
  }, [transactions, selectedYear, fifoMode]);

  const handleToggleFifoMode = async (nextMode: FifoMode) => {
    setFifoMode(nextMode);
    try {
      await LocalDB.saveSetting('fifoMode', nextMode);
    } catch {
      // ignore storage errors
    }
  };

  // Handle newly imported transactions (deduplicate both by ID and by shifted-row content occurrences)
  const handleImportComplete = async (newTxs: Transaction[], _sourceName: string) => {
    try {
      const txMap = new Map<string, Transaction>();
      const existingCounts = new Map<string, number>();
      const makeContentKey = (tx: Transaction) =>
        `${(tx.exchange || '').trim().toLowerCase()}|${tx.timestamp}|${tx.type}|${tx.asset.trim().toUpperCase()}|${tx.amount.toFixed(8)}`;

      transactions.forEach((tx) => {
        txMap.set(tx.id, tx);
        const k = makeContentKey(tx);
        existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
      });

      const batchCounts = new Map<string, number>();
      const txsToSave: Transaction[] = [];

      newTxs.forEach((tx) => {
        if (txMap.has(tx.id)) {
          txMap.set(tx.id, tx);
          txsToSave.push(tx);
          return;
        }
        const k = makeContentKey(tx);
        const occIdx = batchCounts.get(k) || 0;
        batchCounts.set(k, occIdx + 1);
        const existingCount = existingCounts.get(k) || 0;

        // Überspringe Zeilen, die durch eine verschobene CSV-Zeilennummer neue IDs erhalten haben
        if (occIdx < existingCount) {
          return;
        }

        txMap.set(tx.id, tx);
        txsToSave.push(tx);
      });

      if (txsToSave.length > 0) {
        await LocalDB.saveTransactions(txsToSave);
      }
      const updatedTxs = Array.from(txMap.values());
      setTransactions(updatedTxs);
    } catch (err) {
      alert('Fehler beim lokalen Speichern der importierten Daten: ' + err);
    }
  };

  // Handle single transaction update
  const handleUpdateTransaction = async (updated: Transaction) => {
    try {
      await LocalDB.saveTransactions([updated]);
      setTransactions((prev) => prev.map((tx) => (tx.id === updated.id ? updated : tx)));
    } catch (err) {
      alert('Fehler beim Aktualisieren der Transaktion: ' + err);
    }
  };

  // Handle single transaction deletion
  const handleDeleteTransaction = async (id: string) => {
    try {
      await LocalDB.deleteTransaction(id);
      setTransactions((prev) => prev.filter((tx) => tx.id !== id));
    } catch (err) {
      alert('Fehler beim Löschen der Transaktion: ' + err);
    }
  };

  // Clear all database records
  const handleClearAllData = async () => {
    if (confirm('Möchten Sie wirklich ALLE importierten Transaktionsdaten unwiderruflich löschen?')) {
      try {
        await LocalDB.clearTransactions();
        setTransactions([]);
        setCalcResult(null);
        setActiveTab('import');
      } catch (err) {
        alert('Fehler beim Löschen der Datenbank: ' + err);
      }
    }
  };

  // Helper to change username
  const handleSaveUsername = async (name: string) => {
    const clean = name.trim() || 'Kryptotracker-Nutzer';
    setUsername(clean);
    await LocalDB.saveSetting('username', clean);
    setIsUserModalOpen(false);
  };

  // Handle manual transaction save (create or edit)
  const handleSaveManualTransaction = async (tx: Transaction) => {
    try {
      await LocalDB.saveTransactions([tx]);
      setTransactions((prev) => {
        const existing = prev.findIndex((t) => t.id === tx.id);
        if (existing >= 0) {
          return prev.map((t) => (t.id === tx.id ? tx : t));
        }
        return [...prev, tx];
      });
      setEditingManualTx(null);
    } catch (err) {
      alert('Fehler beim Speichern der manuellen Transaktion: ' + err);
    }
  };

  // Open modal for editing a manual transaction
  const handleEditManualTransaction = (tx: Transaction) => {
    setEditingManualTx(tx);
    setPrefillGapData(null);
    setIsManualTxModalOpen(true);
  };

  // Open modal pre-filled from a gap correction
  const handleCorrectGap = (prefill: { asset: string; amount: number; exchange: string; timestamp: string }) => {
    setEditingManualTx(null);
    setPrefillGapData(prefill);
    setIsManualTxModalOpen(true);
  };

  const existingExchanges = useMemo(
    () => [...new Set(transactions.map((tx) => tx.exchange).filter(Boolean))],
    [transactions]
  );
  const existingAssets = useMemo(
    () => [...new Set(transactions.map((tx) => tx.asset).filter(Boolean))],
    [transactions]
  );

  // Export database as JSON
  const handleExportDB = async () => {
    try {
      const allTxs = await LocalDB.getTransactions();
      const exportData = {
        version: 1,
        exportedAt: new Date().toISOString(),
        transactionCount: allTxs.length,
        transactions: allTxs,
      };
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kryptotracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Fehler beim Exportieren: ' + err);
    }
  };

  // Import database from JSON
  const handleImportDB = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    try {
      const text = await file.text();
      const data = JSON.parse(text);

      if (!data.transactions || !Array.isArray(data.transactions)) {
        alert('Ungültiges Backup-Format: "transactions" Array fehlt.');
        return;
      }

      const importedTxs: Transaction[] = data.transactions;
      const valid = importedTxs.every((tx) => tx.id && tx.timestamp && tx.type && tx.asset && typeof tx.amount === 'number');
      if (!valid) {
        alert('Ungültiges Backup: Einige Transaktionen haben fehlende Pflichtfelder (id, timestamp, type, asset, amount).');
        return;
      }

      const existingIds = new Set(transactions.map((tx) => tx.id));
      const newOnly = importedTxs.filter((tx) => !existingIds.has(tx.id));
      const skipped = importedTxs.length - newOnly.length;

      if (newOnly.length === 0) {
        alert(`Import abgeschlossen: Alle ${importedTxs.length} Transaktionen waren bereits vorhanden. Keine Änderungen.`);
        return;
      }

      await LocalDB.saveTransactions(newOnly);
      setTransactions((prev) => [...prev, ...newOnly]);

      alert(`Import erfolgreich!\n\n✅ ${newOnly.length} neue Transaktionen hinzugefügt\n⏩ ${skipped} identische Einträge übersprungen\n📊 Gesamt: ${transactions.length + newOnly.length} Transaktionen`);
    } catch (err) {
      alert('Fehler beim Importieren: ' + err);
    }
  };

  const activeThemeMeta = getThemeMeta(theme);

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip flex flex-col">
      {/* Top Navbar (Lerntoolbox App Header) */}
      <header className="lt-header sticky top-0 z-40 w-full no-print">
        <div className="max-w-7xl w-full mx-auto px-2.5 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-2 min-w-0">
          {/* Logo & Brand */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink">
            <img
              src="/favicon.svg"
              alt="Kryptotracker"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl shadow-sm shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base md:text-lg font-bold lt-heading tracking-tight leading-none truncate">
                Kryptotracker
              </h1>
              <span className="text-[11px] font-medium lt-muted hidden sm:block mt-0.5">
                Rein lokal &bull; § 23 EStG &bull; BMF 2025
              </span>
            </div>
          </div>

          {/* Center Controls: Tax Year & FIFO Mode */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="flex items-center gap-1 sm:gap-1.5 lt-input rounded-lg px-1.5 sm:px-3 py-1 sm:py-1.5">
              <Calendar size={13} className="lt-muted shrink-0 hidden min-[390px]:block" />
              <span className="text-xs font-semibold lt-muted hidden md:inline">Steuerjahr:</span>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
                className="bg-transparent text-xs sm:text-sm font-bold lt-text focus:outline-none cursor-pointer"
                aria-label="Steuerjahr auswählen"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y} className="lt-select-option">
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => handleToggleFifoMode(fifoMode === 'global' ? 'wallet' : 'global')}
              title={
                fifoMode === 'wallet'
                  ? 'Aktuell: Wallet-bezogenes FIFO (BMF-Schreiben 06.03.2025). Klicken für Gesamtbestand-FIFO.'
                  : 'Aktuell: Gesamtbestand-FIFO. Klicken für Wallet-bezogenes FIFO (BMF-Schreiben 06.03.2025).'
              }
              className={`hidden sm:flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                fifoMode === 'wallet' ? 'lt-badge-info' : 'lt-btn-secondary'
              }`}
            >
              <WalletCards size={14} />
              <span>{fifoMode === 'wallet' ? 'Wallet-FIFO' : 'Gesamt-FIFO'}</span>
            </button>
          </div>

          {/* Right Controls: LAN Access (Desktop), Refresh, Theme Switcher, User & Filter Drawer */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenLanModal}
              title="LAN-Netzwerkzugriff & QR-Code"
              className="hidden sm:flex lt-btn-secondary items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
            >
              <Wifi size={14} className="lt-primary-text" />
              <span className="hidden lg:inline">LAN</span>
            </button>
            <button
              type="button"
              onClick={handleRefreshPageAndData}
              disabled={isPageRefreshing}
              title="Seite und Daten aktualisieren"
              aria-label="Seite und Daten aktualisieren"
              className="lt-btn-secondary flex items-center justify-center rounded-lg p-1.5 sm:px-2.5 sm:py-1.5 text-xs cursor-pointer"
            >
              <RefreshCw
                size={15}
                className={isPageRefreshing ? 'animate-spin' : ''}
                aria-hidden="true"
              />
            </button>
            {/* Theme Selector Dropdown (Lerntoolbox 5 Themes) */}
            <div className="relative" ref={themeButtonRef}>
              <button
                type="button"
                onClick={() => {
                  if (!isThemeMenuOpen) {
                    updateThemeMenuPos();
                  }
                  setIsThemeMenuOpen((prev) => !prev);
                }}
                title={`Design wechseln (Aktuell: ${activeThemeMeta.label})`}
                aria-label={`Design wechseln – aktuell ${activeThemeMeta.label}`}
                aria-expanded={isThemeMenuOpen}
                aria-haspopup="menu"
                className="lt-btn-secondary flex items-center gap-1.5 rounded-lg p-1.5 sm:px-2.5 sm:py-1.5 text-xs"
              >
                {renderThemeIcon(theme)}
                <span className="hidden md:inline">{activeThemeMeta.shortLabel}</span>
              </button>

              {isThemeMenuOpen &&
                themeMenuPos &&
                typeof document !== 'undefined' &&
                createPortal(
                  <div
                    ref={themeDropdownRef}
                    role="menu"
                    aria-label="Design-Stil auswählen"
                    className="lt-modal fixed w-52 rounded-xl p-1.5 z-[9999]"
                    style={{ top: themeMenuPos.top, right: themeMenuPos.right }}
                  >
                    <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider lt-muted border-b lt-border mb-1">
                      Design-Stil (Lerntoolbox)
                    </div>
                    {THEMES.map((t) => {
                      const isActive = t.id === theme;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          onClick={() => {
                            setTheme(t.id);
                            setIsThemeMenuOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                            isActive ? 'lt-btn-primary' : 'lt-text hover:bg-black/5'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            {renderThemeIcon(t.id)}
                            <span>{t.label}</span>
                          </span>
                          {isActive && <span className="text-[10px] font-bold">Aktiv</span>}
                        </button>
                      );
                    })}
                  </div>,
                  document.body
                )}
            </div>

            <button
              type="button"
              onClick={() => setIsUserModalOpen(true)}
              className="hidden sm:flex lt-btn-secondary items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs"
              title="Nutzerprofil anpassen"
            >
              <User size={14} />
              <span className="hidden sm:inline">{username}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsFilterDrawerOpen(true)}
              aria-controls="right-filter-drawer"
              aria-expanded={isFilterDrawerOpen}
              aria-label="Filter-Seitenleiste öffnen"
              title="Filter & Sortierung (Seitenleiste)"
              className="lt-btn-secondary kt-burger-btn rounded-lg p-1.5 sm:px-2.5 sm:py-1.5 text-xs cursor-pointer"
            >
              <Menu size={16} />
              {activeFilterCount > 0 && <span className="kt-burger-dot" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Shell */}
      <main className="flex-grow max-w-7xl w-full mx-auto px-2.5 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-24 sm:pb-6 space-y-4 sm:space-y-6 overflow-x-clip">
        {/* Navigation Bar (Desktop Tabs + Action Buttons; Mobile Tabs live in bottom dock) */}
        <div className="lt-nav-bar p-2 sm:p-3 flex flex-row gap-2 sm:gap-3 justify-between items-center no-print min-w-0">
          <div className="hidden sm:flex sm:flex-wrap gap-2 w-auto">
            {[
              { id: 'dashboard', label: 'Dashboard', mobileLabel: 'Dashboard', icon: Layers },
              { id: 'market', label: 'Live-Portfolio', mobileLabel: 'Live', icon: Activity },
              { id: 'portfolio', label: 'Portfolio', mobileLabel: 'Portfolio', icon: Coins },
              { id: 'ledger', label: 'Ledger', mobileLabel: 'Ledger', icon: Database },
              { id: 'import', label: 'Import & Scan', mobileLabel: 'Import', icon: PlusCircle },
              { id: 'export', label: 'Steuer-Export', mobileLabel: 'Export', icon: Download },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id as any);
                    if (tab.id !== 'ledger') {
                      setHighlightedTxId(undefined);
                    }
                  }}
                  className={`lt-nav-btn flex items-center justify-start gap-2 px-4 py-2 text-sm whitespace-nowrap ${
                    isActive ? 'active' : ''
                  }`}
                >
                  <Icon size={16} className="shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          <span
            className="sm:hidden text-sm font-bold pl-1.5 truncate"
            style={{ color: 'var(--nav-text)' }}
          >
            {activeTab === 'dashboard'
              ? 'Dashboard'
              : activeTab === 'market'
                ? 'Live-Portfolio'
                : activeTab === 'portfolio'
                  ? 'Portfolio'
                  : activeTab === 'ledger'
                    ? 'Ledger'
                    : activeTab === 'import'
                      ? 'Import & Scan'
                      : 'Steuer-Export'}
          </span>

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleToggleFifoMode(fifoMode === 'global' ? 'wallet' : 'global')}
              title={fifoMode === 'wallet' ? 'Wallet-FIFO aktiv' : 'Gesamt-FIFO aktiv'}
              className="sm:hidden lt-nav-btn flex items-center justify-center px-2.5 py-2 text-xs"
            >
              <WalletCards size={15} />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingManualTx(null);
                setPrefillGapData(null);
                setIsManualTxModalOpen(true);
              }}
              title="Transaktion manuell hinzufügen"
              className="lt-nav-btn flex items-center justify-center p-2"
            >
              <FilePlus2 size={16} />
            </button>
            {transactions.length > 0 && (
              <button
                type="button"
                onClick={handleExportDB}
                title="Datenbank exportieren (JSON-Backup)"
                className="lt-nav-btn flex items-center justify-center p-2"
              >
                <HardDriveDownload size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={() => dbImportRef.current?.click()}
              title="Datenbank importieren (JSON-Backup)"
              className="lt-nav-btn flex items-center justify-center p-2"
            >
              <HardDriveUpload size={16} />
            </button>
            <input
              ref={dbImportRef}
              type="file"
              accept=".json"
              onChange={handleImportDB}
              className="hidden"
            />
            {transactions.length > 0 && (
              <button
                type="button"
                onClick={handleClearAllData}
                title="Alle Daten löschen"
                className="lt-nav-btn flex items-center justify-center p-2"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Tab content renderer */}
        <div className="space-y-6">
          {activeTab === 'dashboard' && (
            <Dashboard
              calcResult={calcResult}
              isLoading={isCalculating}
              totalPortfolioEur={totalPortfolioEur}
              totalPortfolioUsd={totalPortfolioUsd}
              pricesLoading={pricesLoading}
              transactions={transactions}
              prices={prices}
              filters={portfolioFilters}
              visibleAssets={visibleAssets}
              onOpenFilters={() => setIsFilterDrawerOpen(true)}
              onOpenLivePortfolio={() => setActiveTab('market')}
              onNavigateToTransaction={handleNavigateToTransaction}
              onCorrectGap={handleCorrectGap}
            />
          )}

          {activeTab === 'market' && (
            <LiveMarketTracker
              transactions={transactions}
              holdings={holdings}
              prices={prices}
              pricesLoading={pricesLoading}
              fifoMode={fifoMode}
              filters={portfolioFilters}
              onChangeFilters={handleChangePortfolioFilters}
              onOpenFilters={() => setIsFilterDrawerOpen(true)}
              onRefreshPrices={loadPrices}
              onPricesSync={handlePricesSync}
            />
          )}

          {activeTab === 'portfolio' && (
            <PortfolioOverview
              holdings={holdings}
              prices={prices}
              loading={pricesLoading}
              error={pricesError}
              lastUpdated={pricesLastUpdated}
              onRefresh={loadPrices}
              transactions={transactions}
              filters={portfolioFilters}
              onChangeFilters={handleChangePortfolioFilters}
              onOpenFilters={() => setIsFilterDrawerOpen(true)}
            />
          )}

          {activeTab === 'ledger' && (
            <LedgerTable
              transactions={transactions}
              onUpdateTransaction={handleUpdateTransaction}
              onDeleteTransaction={handleDeleteTransaction}
              highlightedTxId={highlightedTxId}
              onClearHighlight={() => setHighlightedTxId(undefined)}
              onEditManualTransaction={handleEditManualTransaction}
              filters={portfolioFilters}
              visibleAssets={visibleAssets}
              onOpenFilters={() => setIsFilterDrawerOpen(true)}
            />
          )}

          {activeTab === 'import' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2">
                <ImportZone
                  onImportComplete={handleImportComplete}
                  onTransactionsUpdated={loadTransactionsFromDB}
                />
              </div>
              <div className="space-y-6">
                <div className="lt-card rounded-2xl p-6">
                  <h4 className="font-display text-sm font-bold lt-heading mb-3 flex items-center gap-2">
                    <ShieldCheck size={16} className="lt-primary-text" /> Wozu dient der Import?
                  </h4>
                  <ul className="text-xs lt-muted space-y-3 leading-relaxed list-disc pl-4">
                    <li>
                      <strong className="lt-text">FIFO-Kopplung:</strong> Jede importierte Buchung fließt automatisch in den chronologischen FIFO-Berechnungspool für Ihr gewähltes Steuerjahr ein (wahlweise Gesamt-FIFO oder Wallet-bezogenes FIFO nach BMF-Schreiben vom 06.03.2025).
                    </li>
                    <li>
                      <strong className="lt-text">Transfer-Pairing:</strong> Transaktionen zwischen Ihren Börsen und Wallets werden innerhalb eines 2-Stunden-Fensters automatisch verknüpft, sodass Anschaffungsdatum und -kosten steuerneutral erhalten bleiben.
                    </li>
                    <li>
                      <strong className="lt-text">Unbekannte CSVs:</strong> Nicht automatisch erkannte CSV-Dateien können über das Spalten-Mapping-System manuell zugewiesen werden.
                    </li>
                  </ul>
                </div>

                <div className="lt-card rounded-2xl p-6">
                  <h4 className="font-display text-sm font-bold lt-heading mb-3 flex items-center gap-2">
                    <Layers size={16} className="lt-primary-text" /> CSV-Verlauf abrufen
                  </h4>
                  <p className="text-xs lt-muted mb-4 leading-relaxed">
                    Laden Sie Ihre Transaktionshistorien direkt bei Ihren Börsen als CSV-Dateien herunter und ziehen Sie diese in das Importfeld:
                  </p>
                  <div className="space-y-2.5">
                    {[
                      { label: 'Coinbase Berichte', href: 'https://accounts.coinbase.com/statements' },
                      { label: 'Bitvavo Transaktionen', href: 'https://account.bitvavo.com/user/transactions' },
                      { label: 'Bitpanda Verlauf', href: 'https://web.bitpanda.com/my-account/history' },
                      { label: 'Anycoin Direct Transaktionen', href: 'https://anycoindirect.eu/de/bestellungen' },
                      { label: 'Binance Transaktionen', href: 'https://www.binance.com/en/my/download-center?type=trade-spot-trade-history' },
                    ].map((item) => (
                      <a
                        key={item.href}
                        href={item.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="lt-card-subtle flex items-center justify-between p-3 rounded-xl text-xs font-semibold lt-text hover:opacity-90 transition"
                      >
                        <span>{item.label}</span>
                        <span className="lt-primary-text font-bold">↗</span>
                      </a>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'export' && (
            <TaxExporter calcResult={calcResult} username={username} visibleAssets={visibleAssets} />
          )}
        </div>
      </main>

      {/* Mobile Floating Bottom Button Dock (BitAxeTool-Stil) */}
      <nav aria-label="Mobile Navigation" className="kt-mobile-dock sm:hidden no-print">
        {[
          { id: 'dashboard', label: 'Start', icon: Layers },
          { id: 'market', label: 'Live', icon: Activity },
          { id: 'portfolio', label: 'Portfolio', icon: Coins },
          { id: 'ledger', label: 'Ledger', icon: Database },
          { id: 'import', label: 'Import', icon: PlusCircle },
          { id: 'export', label: 'Export', icon: Download },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id as any);
                if (tab.id !== 'ledger') {
                  setHighlightedTxId(undefined);
                }
              }}
              className={`kt-mobile-dock-item ${isActive ? 'active' : ''}`}
            >
              <Icon size={18} />
              <span className="truncate max-w-full">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Footer */}
      <footer className="border-t lt-border py-6 pb-24 sm:pb-6 text-center text-xs lt-muted no-print">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p>&copy; {new Date().getFullYear()} Kryptotracker. 100% lokal und privat im Browser.</p>
          <div className="flex gap-4 items-center flex-wrap justify-center">
            <span className="flex items-center gap-1">
              <ShieldCheck size={14} className="text-emerald-500" /> DSGVO Konform
            </span>
            <span>§ 23 EStG &amp; BMF 2025</span>
            <span className="opacity-30">|</span>
            <button
              type="button"
              onClick={() => setIsImprintModalOpen(true)}
              className="hover:underline cursor-pointer lt-text font-medium"
            >
              Impressum &amp; Datenschutz
            </button>
          </div>
        </div>
      </footer>

      {/* Imprint Modal */}
      {isImprintModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center lt-backdrop p-4">
          <div className="lt-modal w-full max-w-md rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <h3 className="font-display text-lg font-bold lt-heading mb-4">Impressum &amp; Datenschutz</h3>

            <div className="text-sm lt-text space-y-4 mb-6">
              <div>
                <p className="font-semibold lt-heading mb-1">Kontakt</p>
                <p>Sebastian Schmidt</p>
                <p>
                  Telegram:{' '}
                  <a
                    href="https://t.me/MrGoldsmitt"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lt-primary-text hover:underline"
                  >
                    @MrGoldsmitt
                  </a>
                </p>
              </div>

              <div>
                <p className="font-semibold lt-heading mb-1">Datenschutzerklärung</p>
                <p className="text-xs leading-relaxed lt-muted">
                  Alle importierten Transaktions-, Portfolio- und Steuerdaten werden <strong>ausschließlich lokal</strong> auf Ihrem Windows-Rechner in einer SQLite-Datenbank (bzw. im Browser-Speicher) verarbeitet und im lokalen Netzwerk (LAN) bereitgestellt. Es werden keine persönlichen Daten an eigene Cloud-Server übertragen. Lediglich beim Abruf öffentlicher Kurse (FreeCryptoAPI, Binance, CryptoCompare, CoinGecko, Frankfurter FX) oder des optionalen Blockchain-Scanners werden öffentliche Markt- bzw. Wallet-Adressdaten abgerufen.
                </p>
              </div>

              <div>
                <p className="font-semibold lt-heading mb-1">Haftungsausschluss (Disclaimer)</p>
                <p className="text-xs leading-relaxed lt-muted">
                  Die Nutzung dieses Tools erfolgt auf eigene Gefahr und ersetzt keine individuelle Steuerberatung. Der Entwickler übernimmt <strong>keinerlei Haftung</strong> für die Richtigkeit der Steuerberechnungen, finanzielle Verluste oder etwaige Softwarefehler. Jeder Nutzer ist selbst dafür verantwortlich, die importierten Daten und ausgegebenen Steuerberichte auf Plausibilität und Vollständigkeit zu prüfen.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t lt-border">
              <button
                type="button"
                onClick={() => setIsImprintModalOpen(false)}
                className="lt-btn-secondary px-4 py-2 rounded-xl text-sm"
              >
                Schließen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Profile Name Settings Modal */}
      {isUserModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center lt-backdrop p-4">
          <div className="lt-modal w-full max-w-sm rounded-2xl p-6">
            <h3 className="font-display text-lg font-bold lt-heading mb-4">Nutzerprofil anpassen</h3>
            <label className="block text-xs lt-muted mb-1.5">Ihr Name (wird auf Steuerberater-Export gedruckt)</label>
            <input
              type="text"
              defaultValue={username}
              id="usernameInput"
              className="lt-input w-full rounded-xl p-3 mb-4 text-sm"
              placeholder="Geben Sie Ihren Namen ein..."
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsUserModalOpen(false)}
                className="lt-btn-secondary rounded-xl px-4 py-2 text-xs"
              >
                Abbrechen
              </button>
              <button
                type="button"
                onClick={() => {
                  const input = document.getElementById('usernameInput') as HTMLInputElement;
                  handleSaveUsername(input?.value || '');
                }}
                className="lt-btn-primary rounded-xl px-4 py-2 text-xs"
              >
                Speichern
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LAN Network & QR-Code Modal */}
      {isLanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center lt-backdrop p-4" onClick={() => setIsLanModalOpen(false)}>
          <div className="lt-modal w-full max-w-md rounded-2xl p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-display text-lg font-bold lt-heading flex items-center gap-2">
              <Wifi size={18} className="lt-primary-text" /> Zugriff im lokalen Netzwerk (LAN)
            </h3>

            {networkInfo ? (
              <div className="space-y-4">
                <p className="text-xs lt-muted leading-relaxed">
                  Öffne diese Adresse auf deinem Smartphone, Tablet oder einem anderen PC im selben WLAN, um auf deinen Kryptotracker-Server zuzugreifen:
                </p>

                <div className="flex justify-center p-4 bg-white rounded-xl border lt-border">
                  <img src="/api/qrcode" alt="LAN QR Code" className="w-44 h-44" />
                </div>

                <div className="space-y-2 text-xs">
                  <div className="lt-card-subtle rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="truncate">
                      <span className="lt-muted block text-[10px] uppercase font-bold">LAN-URL</span>
                      <span className="font-mono font-bold lt-heading">{networkInfo.lan_url}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(networkInfo.lan_url);
                        setCopiedLan(true);
                        setTimeout(() => setCopiedLan(false), 2000);
                      }}
                      className="lt-btn-secondary px-2.5 py-1.5 rounded-lg flex items-center gap-1 shrink-0"
                    >
                      {copiedLan ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                      {copiedLan ? 'Kopiert' : 'Kopieren'}
                    </button>
                  </div>
                  <div className="lt-card-subtle rounded-xl p-3">
                    <span className="lt-muted block text-[10px] uppercase font-bold">mDNS Hostname</span>
                    <span className="font-mono lt-text">{networkInfo.mdns_url}</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs lt-muted">
                Lokaler LAN-Server nicht aktiv (oder im reinen Vite-Dev-Modus ohne Backend gestartet). Starte den Server über <code className="font-mono">Run_Kryptotracker.bat</code> oder <code className="font-mono">Kryptotracker.exe</code>.
              </p>
            )}

            <div className="flex justify-end pt-3 border-t lt-border">
              <button type="button" onClick={() => setIsLanModalOpen(false)} className="lt-btn-secondary px-4 py-2 rounded-xl text-xs">
                Schließen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Transaction Modal */}
      <ManualTransactionModal
        isOpen={isManualTxModalOpen}
        onClose={() => {
          setIsManualTxModalOpen(false);
          setEditingManualTx(null);
          setPrefillGapData(null);
        }}
        onSave={handleSaveManualTransaction}
        editTransaction={editingManualTx}
        prefillData={prefillGapData}
        existingExchanges={existingExchanges}
        existingAssets={existingAssets}
      />

      {/* Feedbackhub-style Right Filter Sidebar Drawer */}
      <FilterDrawer
        isOpen={isFilterDrawerOpen}
        onOpen={() => setIsFilterDrawerOpen(true)}
        onClose={() => setIsFilterDrawerOpen(false)}
        filters={portfolioFilters}
        onChangeFilters={handleChangePortfolioFilters}
        onResetFilters={handleResetPortfolioFilters}
        availableExchanges={availableExchanges}
        visibleCount={drawerFilterMetrics.visibleCount}
        totalCount={drawerFilterMetrics.totalCount}
        hiddenByDustCount={drawerFilterMetrics.hiddenByDustCount}
        hiddenByDustEur={drawerFilterMetrics.hiddenByDustEur}
        onOpenChangelog={() => setIsChangelogModalOpen(true)}
        onOpenLogs={() => setIsLogModalOpen(true)}
        logErrorCount={logErrorCount}
      />

      {/* Versionierung & Changelog Modal */}
      <ChangelogModal isOpen={isChangelogModalOpen} onClose={() => setIsChangelogModalOpen(false)} />

      {/* Diagnose- & Fehler-Log Modal */}
      <LogViewerModal isOpen={isLogModalOpen} onClose={() => setIsLogModalOpen(false)} />
    </div>
  );
};

export default App;
