import React, { useEffect, useRef } from 'react';
import {
  X,
  SlidersHorizontal,
  RotateCcw,
  Search,
  EyeOff,
  Wallet,
  TrendingUp,
  ArrowUpDown,
  Clock,
  Terminal,
} from 'lucide-react';
import { APP_VERSION } from '../utils/changelog';
import {
  DEFAULT_PORTFOLIO_FILTERS,
  isDefaultPortfolioFilters,
  type PortfolioFilters,
  type PortfolioSortOption,
} from '../utils/portfolioUtils';

export interface FilterDrawerProps {
  isOpen: boolean;
  onOpen?: () => void;
  onClose: () => void;
  filters: PortfolioFilters;
  onChangeFilters: (next: PortfolioFilters) => void;
  onResetFilters: () => void;
  availableExchanges: string[];
  visibleCount: number;
  totalCount: number;
  hiddenByDustCount: number;
  hiddenByDustEur: number;
  onOpenChangelog: () => void;
  onOpenLogs: () => void;
  logErrorCount: number;
}

const MIN_VALUE_PRESETS = [0, 1, 10, 50, 100];

const SORT_OPTIONS: { value: PortfolioSortOption; label: string }[] = [
  { value: 'valueEur_desc', label: 'Gesamtwert (höchster zuerst)' },
  { value: 'valueEur_asc', label: 'Gesamtwert (niedrigster zuerst)' },
  { value: 'change24h_desc', label: '24h-Veränderung (beste zuerst)' },
  { value: 'change24h_asc', label: '24h-Veränderung (schlechteste zuerst)' },
  { value: 'unrealizedPnlEur_desc', label: 'Gewinn / Verlust (höchster zuerst)' },
  { value: 'unrealizedPnlEur_asc', label: 'Gewinn / Verlust (niedrigster zuerst)' },
  { value: 'priceEur_desc', label: 'Aktueller Kurs (höchster zuerst)' },
  { value: 'amount_desc', label: 'Coin-Menge (höchste zuerst)' },
  { value: 'symbol_asc', label: 'Coin-Name (A–Z)' },
];

export const FilterDrawer: React.FC<FilterDrawerProps> = ({
  isOpen,
  onOpen,
  onClose,
  filters,
  onChangeFilters,
  onResetFilters,
  availableExchanges,
  visibleCount,
  totalCount,
  hiddenByDustCount,
  hiddenByDustEur,
  onOpenChangelog,
  onOpenLogs,
  logErrorCount,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const phaseRef = useRef<'closed' | 'opening' | 'open' | 'closing'>('closed');
  const pendingActionRef = useRef<(() => void) | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const requestClose = (afterClose?: () => void) => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (afterClose) {
      pendingActionRef.current = afterClose;
    }
    if (!dialog || !dialog.open || !scroller) {
      phaseRef.current = 'closed';
      onCloseRef.current();
      const act = pendingActionRef.current;
      pendingActionRef.current = null;
      act?.();
      return;
    }
    phaseRef.current = 'closing';
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  };

  // IntersectionObserver tracks whether the sheet is open or has slid off-screen
  useEffect(() => {
    const dialog = dialogRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !sheet) return;

    const visibleThreshold = 1 / Math.max(window.innerWidth, 1);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio >= 0.99) {
          if (phaseRef.current === 'opening') {
            phaseRef.current = 'open';
            closeBtnRef.current?.focus({ preventScroll: true });
          } else {
            phaseRef.current = 'open';
          }
        } else if (entry.intersectionRatio < visibleThreshold) {
          if (phaseRef.current === 'open' || phaseRef.current === 'closing') {
            phaseRef.current = 'closed';
            if (dialog.open) dialog.close();
            onCloseRef.current();
            const act = pendingActionRef.current;
            pendingActionRef.current = null;
            act?.();
          }
        }
      },
      { root: dialog, threshold: [visibleThreshold, 0.99] }
    );

    observer.observe(sheet);
    return () => observer.disconnect();
  }, []);

  // Fallback for browsers without scroll-driven animation-timeline
  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !scroller || !sheet) return;
    if (typeof CSS !== 'undefined' && CSS.supports('animation-timeline: scroll()')) return;

    const handleScroll = () => {
      const width = sheet.offsetWidth;
      const ratio = width > 0 ? scroller.scrollLeft / width : 0;
      dialog.style.setProperty('--drawer-backdrop', String(Math.min(1, Math.max(0, ratio))));
    };
    scroller.addEventListener('scroll', handleScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', handleScroll);
  }, []);

  // Sync controlled `isOpen` prop with <dialog> + scroll-snap slide
  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    let raf1 = 0;
    let raf2 = 0;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      phaseRef.current = 'opening';
      scroller.scrollTo({ left: 0, behavior: 'instant' as ScrollBehavior });
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          if (dialog.open && phaseRef.current === 'opening') {
            scroller.scrollTo({ left: scroller.scrollWidth, behavior: 'auto' });
          }
        });
      });
    } else if (dialog.open && phaseRef.current !== 'closing' && phaseRef.current !== 'closed') {
      phaseRef.current = 'closing';
      scroller.scrollTo({ left: 0, behavior: 'auto' });
    }

    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [isOpen]);

  // PWA right-edge swipe-to-open gesture (right-to-left)
  useEffect(() => {
    if (isOpen || !onOpen) return;

    let active = false;
    let startX = 0;
    let startY = 0;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const touch = e.touches[0];
      if (window.innerWidth - touch.clientX <= 32) {
        active = true;
        startX = touch.clientX;
        startY = touch.clientY;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = startX - touch.clientX;
      const dy = Math.abs(touch.clientY - startY);
      if (dx > 18 && dx > dy * 1.3) {
        active = false;
        onOpen();
      }
    };

    const reset = () => {
      active = false;
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', reset, { passive: true });
    window.addEventListener('touchcancel', reset, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', reset);
      window.removeEventListener('touchcancel', reset);
    };
  }, [isOpen, onOpen]);

  const update = (patch: Partial<PortfolioFilters>) => {
    onChangeFilters({ ...filters, ...patch });
  };

  const toggleExchange = (exchange: string) => {
    const exists = filters.selectedExchanges.includes(exchange);
    const next = exists
      ? filters.selectedExchanges.filter((e) => e !== exchange)
      : [...filters.selectedExchanges, exchange];
    update({ selectedExchanges: next });
  };

  const isDefault = isDefaultPortfolioFilters(filters);

  return (
    <dialog
      ref={dialogRef}
      id="right-filter-drawer"
      className="kt-drawer-dialog no-print"
      aria-labelledby="kt-filter-drawer-title"
      onCancel={(e) => {
        if (e.cancelable) {
          e.preventDefault();
          requestClose();
        }
      }}
      onClick={(e) => {
        if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
          requestClose();
        }
      }}
    >
      <div ref={scrollerRef} className="kt-drawer-scroller">
        <aside ref={sheetRef} className="kt-drawer-sheet lt-modal shadow-2xl">
          {/* Drawer Header */}
          <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 id="kt-filter-drawer-title" className="font-display text-base font-bold lt-heading flex items-center gap-2">
                <SlidersHorizontal size={16} className="lt-primary-text shrink-0" />
                <span>Filter &amp; Sortierung</span>
              </h2>
              <p className="text-[11px] lt-muted mt-0.5 truncate">
                {totalCount > 0 ? `${visibleCount} von ${totalCount} Coins sichtbar` : 'Noch keine Coins im Portfolio'}
              </p>
            </div>

            <button
              ref={closeBtnRef}
              type="button"
              onClick={() => requestClose()}
              aria-label="Filter-Seitenleiste schließen"
              title="Schließen"
              className="lt-btn-secondary kt-burger-btn rounded-xl p-2 cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>

        {/* Feedbackhub-style accent underline */}
        <div className="px-4 pb-3 shrink-0">
          <div className="h-0.5 w-full rounded-full overflow-hidden" style={{ backgroundColor: 'var(--card-border)' }}>
            <div className="h-full w-20 rounded-full" style={{ backgroundColor: 'var(--primary)' }} />
          </div>
        </div>

        {/* Scrollable Filter Sections */}
        <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-3.5">
          {/* 1. Mindestwert & Kleinstbestände */}
          <section className="lt-card-subtle rounded-xl p-3.5 space-y-3" aria-label="Mindestwert-Filter">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold lt-heading flex items-center gap-1.5">
                <EyeOff size={13} className="lt-primary-text" />
                Mindestwert-Filter
              </span>
              {!isDefault && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="text-[11px] font-semibold lt-primary-text hover:underline cursor-pointer flex items-center gap-1"
                >
                  <RotateCcw size={11} /> Zurücksetzen
                </button>
              )}
            </div>

            <label className="flex items-center justify-between gap-2 text-xs lt-text cursor-pointer select-none">
              <span>Kleinstbestände ausblenden</span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={filters.hideSmallBalances}
                checked={filters.hideSmallBalances}
                onChange={(e) => update({ hideSmallBalances: e.target.checked })}
                style={{ accentColor: 'var(--primary)' }}
                className="w-4 h-4 cursor-pointer"
              />
            </label>

            <div className="space-y-2">
              <span className="block text-[11px] lt-muted font-medium">
                Ausblenden unter Schwellenwert (EUR):
              </span>
              <div className="kt-segmented" role="group" aria-label="Mindestwert Schnellauswahl">
                {MIN_VALUE_PRESETS.map((preset) => {
                  const isActive =
                    preset === 0
                      ? !filters.hideSmallBalances || filters.minValueEur === 0
                      : filters.hideSmallBalances && filters.minValueEur === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={isActive ? 'active' : ''}
                      onClick={() =>
                        preset === 0
                          ? update({ hideSmallBalances: false, minValueEur: 0 })
                          : update({ hideSmallBalances: true, minValueEur: preset })
                      }
                    >
                      {preset === 0 ? 'Alle' : `< ${preset} €`}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <label htmlFor="kt-filter-min-eur" className="text-[11px] lt-muted shrink-0">
                  Eigener Betrag:
                </label>
                <div className="relative flex-1">
                  <input
                    id="kt-filter-min-eur"
                    type="number"
                    min={0}
                    step="1"
                    value={filters.minValueEur}
                    onChange={(e) => {
                      const raw = parseFloat(e.target.value);
                      const val = Number.isFinite(raw) && raw >= 0 ? raw : 0;
                      update({
                        minValueEur: val,
                        hideSmallBalances: val > 0 ? true : filters.hideSmallBalances,
                      });
                    }}
                    className="lt-input w-full rounded-lg px-2.5 py-1.5 pr-7 text-xs font-mono"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs lt-muted pointer-events-none">
                    €
                  </span>
                </div>
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 text-xs lt-text cursor-pointer select-none pt-1 border-t lt-border">
              <span>Coins ohne aktuellen Kurs ausblenden</span>
              <input
                type="checkbox"
                role="switch"
                aria-checked={filters.hideUnknownPrices}
                checked={filters.hideUnknownPrices}
                onChange={(e) => update({ hideUnknownPrices: e.target.checked })}
                style={{ accentColor: 'var(--primary)' }}
                className="w-4 h-4 cursor-pointer"
              />
            </label>
          </section>

          {/* 2. Suche & Börsen / Wallets */}
          <section className="lt-card-subtle rounded-xl p-3.5 space-y-3" aria-label="Suche und Börsenfilter">
            <span className="text-xs font-bold lt-heading flex items-center gap-1.5">
              <Wallet size={13} className="lt-primary-text" />
              Suche &amp; Börsen / Wallets
            </span>

            <div className="relative">
              <Search size={13} className="lt-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={filters.searchQuery}
                onChange={(e) => update({ searchQuery: e.target.value })}
                placeholder="Coin oder Börse suchen (z. B. BTC, Ledger)…"
                aria-label="Coin oder Börse suchen"
                className="lt-input w-full rounded-lg pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            {availableExchanges.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] lt-muted">
                  <span>Börsen / Wallets eingrenzen:</span>
                  {filters.selectedExchanges.length > 0 && (
                    <button
                      type="button"
                      onClick={() => update({ selectedExchanges: [] })}
                      className="lt-primary-text font-semibold hover:underline cursor-pointer"
                    >
                      Alle ({availableExchanges.length})
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {availableExchanges.map((ex) => {
                    const selected = filters.selectedExchanges.includes(ex);
                    return (
                      <button
                        key={ex}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleExchange(ex)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                          selected ? 'lt-btn-primary' : 'lt-btn-secondary'
                        }`}
                      >
                        {ex}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 3. Performance & Rendite */}
          <section className="lt-card-subtle rounded-xl p-3.5 space-y-3" aria-label="Performance-Filter">
            <span className="text-xs font-bold lt-heading flex items-center gap-1.5">
              <TrendingUp size={13} className="lt-primary-text" />
              Performance &amp; Rendite
            </span>

            <div className="space-y-1.5">
              <span className="block text-[11px] lt-muted font-medium">24h-Kursentwicklung:</span>
              <div className="kt-segmented" role="group" aria-label="24h-Kursentwicklung filtern">
                {(
                  [
                    { id: 'all', label: 'Alle' },
                    { id: 'gainers', label: 'Gewinner (+)' },
                    { id: 'losers', label: 'Verlierer (-)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={filters.performance24h === opt.id}
                    className={filters.performance24h === opt.id ? 'active' : ''}
                    onClick={() => update({ performance24h: opt.id })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] lt-muted font-medium">Gesamt-GuV (seit Kauf):</span>
              <div className="kt-segmented" role="group" aria-label="Gesamtgewinn oder Verlust filtern">
                {(
                  [
                    { id: 'all', label: 'Alle' },
                    { id: 'profit', label: 'Im Plus' },
                    { id: 'loss', label: 'Im Minus' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={filters.pnlFilter === opt.id}
                    className={filters.pnlFilter === opt.id ? 'active' : ''}
                    onClick={() => update({ pnlFilter: opt.id })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 4. Sortierung */}
          <section className="lt-card-subtle rounded-xl p-3.5 space-y-2" aria-label="Sortierung">
            <label htmlFor="kt-filter-sort" className="text-xs font-bold lt-heading flex items-center gap-1.5">
              <ArrowUpDown size={13} className="lt-primary-text" />
              Sortierung
            </label>
            <select
              id="kt-filter-sort"
              value={filters.sortBy}
              onChange={(e) => update({ sortBy: e.target.value as PortfolioSortOption })}
              className="lt-input w-full rounded-lg px-2.5 py-2 text-xs font-medium"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="lt-select-option">
                  {opt.label}
                </option>
              ))}
            </select>
          </section>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t lt-border space-y-2.5 shrink-0">
          {filters.hideSmallBalances && hiddenByDustCount > 0 && (
            <div className="text-[11px] lt-muted">
              {hiddenByDustCount} {hiddenByDustCount === 1 ? 'Coin' : 'Coins'} unter{' '}
              {filters.minValueEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € ausgeblendet (
              {hiddenByDustEur.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })})
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isDefault}
              onClick={onResetFilters}
              className="lt-btn-secondary flex-1 py-2 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <RotateCcw size={13} /> Standard ({DEFAULT_PORTFOLIO_FILTERS.minValueEur} €)
            </button>
            <button
              type="button"
              onClick={() => requestClose()}
              className="lt-btn-primary flex-1 py-2 px-3 rounded-xl text-xs cursor-pointer"
            >
              Fertig
            </button>
          </div>

          <div className="pt-2 border-t lt-border space-y-1.5">
            <button
              type="button"
              onClick={() => requestClose(onOpenLogs)}
              aria-haspopup="dialog"
              aria-controls="diagnostic-log-dialog"
              className="kt-version-link"
              title="Diagnose- & Fehler-Log öffnen"
            >
              <span className="inline-flex items-center gap-1.5">
                <Terminal size={13} />
                <span>Diagnose- &amp; Fehler-Log</span>
              </span>
              {logErrorCount > 0 ? (
                <span className="lt-badge-danger px-1.5 py-0.2 rounded-full text-[10px] font-bold">
                  {logErrorCount} Fehler
                </span>
              ) : (
                <span className="underline underline-offset-2 lt-primary-text">Öffnen</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => requestClose(onOpenChangelog)}
              aria-haspopup="dialog"
              aria-controls="changelog-dialog"
              className="kt-version-link"
              title="Changelog aller Versionen anzeigen"
            >
              <span className="inline-flex items-center gap-1.5">
                <Clock size={13} />
                <span>Kryptotracker v{APP_VERSION}</span>
              </span>
              <span className="underline underline-offset-2 lt-primary-text">Changelog</span>
            </button>
          </div>
        </div>
      </aside>
      </div>
    </dialog>
  );
};
