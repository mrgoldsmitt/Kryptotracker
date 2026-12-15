import React from 'react';
import {
  TrendingUp,
  Percent,
  Wallet,
  Info,
  AlertTriangle,
  ShieldCheck,
  Clock,
  HelpCircle,
  ExternalLink,
  Copy,
  Check,
  EyeOff,
  Eye,
  ChevronDown,
  FilePlus2,
  SlidersHorizontal,
} from 'lucide-react';
import type { Transaction } from '../utils/db';
import type { TaxCalculationResult } from '../utils/fifoEngine';
import type { CoinPrices } from '../utils/priceService';
import type { PortfolioFilters } from '../utils/portfolioUtils';
import { PortfolioHistoryCard } from './PortfolioHistoryCard';

interface DashboardProps {
  calcResult: TaxCalculationResult | null;
  isLoading: boolean;
  totalPortfolioEur: number;
  totalPortfolioUsd: number;
  pricesLoading: boolean;
  transactions: Transaction[];
  prices: CoinPrices;
  filters: PortfolioFilters;
  visibleAssets: Set<string>;
  onOpenFilters?: () => void;
  onOpenLivePortfolio?: () => void;
  onNavigateToTransaction?: (txId: string) => void;
  onCorrectGap?: (prefill: { asset: string; amount: number; exchange: string; timestamp: string }) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  calcResult,
  isLoading,
  totalPortfolioEur,
  totalPortfolioUsd,
  pricesLoading,
  transactions,
  prices,
  filters,
  visibleAssets,
  onOpenFilters,
  onOpenLivePortfolio,
  onNavigateToTransaction,
  onCorrectGap,
}) => {
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [ignoredGaps, setIgnoredGaps] = React.useState<Set<string>>(new Set());
  const [showIgnored, setShowIgnored] = React.useState(false);

  React.useEffect(() => {
    try {
      const stored = localStorage.getItem('kryptotracker_ignored_gaps');
      if (stored) setIgnoredGaps(new Set(JSON.parse(stored)));
    } catch {
      /* ignore parse errors */
    }
  }, []);

  const getGapId = (err: { txId: string; asset: string; amount?: number }) =>
    `${err.txId}_${err.asset}_${err.amount}`;

  const ignoreGap = (gapId: string) => {
    const next = new Set(ignoredGaps);
    next.add(gapId);
    setIgnoredGaps(next);
    localStorage.setItem('kryptotracker_ignored_gaps', JSON.stringify([...next]));
  };

  const restoreGap = (gapId: string) => {
    const next = new Set(ignoredGaps);
    next.delete(gapId);
    setIgnoredGaps(next);
    localStorage.setItem('kryptotracker_ignored_gaps', JSON.stringify([...next]));
  };

  const ignoreAllGaps = () => {
    if (!calcResult?.errors) return;
    const next = new Set(ignoredGaps);
    calcResult.errors.forEach((err) => next.add(getGapId(err)));
    setIgnoredGaps(next);
    localStorage.setItem('kryptotracker_ignored_gaps', JSON.stringify([...next]));
  };

  const handleCopySingle = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleCopyAll = () => {
    if (!calcResult || !calcResult.errors) return;
    const activeOnly = calcResult.errors.filter((err) => !ignoredGaps.has(getGapId(err)));
    const text = activeOnly
      .map((err, idx) => {
        const formattedDate = err.timestamp
          ? new Date(err.timestamp).toLocaleString('de-DE', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })
          : 'Unbekanntes Datum';
        return `Lücke #${idx + 1}:\nAsset: ${err.asset}\nBörse/Wallet: ${err.exchange || 'Unbekannt'}\nDatum (Verkauf): ${formattedDate}\nMenge: ${err.amount || 'Unbekannt'} ${err.asset}\nFehler: ${err.message}`;
      })
      .join('\n\n---\n\n');

    navigator.clipboard.writeText(text);
    setCopiedId('all');
    setTimeout(() => setCopiedId(null), 2000);
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center p-20 space-y-4">
        <div
          className="w-12 h-12 rounded-full border-4 animate-spin"
          style={{ borderColor: 'var(--card-border)', borderTopColor: 'var(--primary)' }}
        />
        <p className="lt-muted font-display text-sm animate-pulse">Kalkuliere FIFO-Pools und Steuerlast...</p>
      </div>
    );
  }

  if (!calcResult) {
    return (
      <div className="lt-card rounded-2xl p-8 sm:p-10 text-center max-w-2xl mx-auto">
        <Info className="mx-auto lt-primary-text mb-4" size={32} />
        <h4 className="font-display text-lg font-semibold lt-heading mb-2">Keine Transaktionsdaten geladen</h4>
        <p className="text-sm lt-muted max-w-md mx-auto leading-relaxed mb-6">
          Bitte importieren Sie Transaktionslisten über das Import-Modul (CSV oder Blockchain-Scanner), um die FIFO-Steuerberechnung zu starten.
        </p>

        <div className="border-t lt-border pt-6 mt-6">
          <p className="text-xs lt-muted mb-4 font-medium">Holen Sie sich Ihre Transaktionshistorie direkt von Ihren Börsen:</p>
          <div className="flex flex-col sm:flex-row flex-wrap gap-3 justify-center items-center">
            {[
              { label: 'Coinbase Berichte', href: 'https://accounts.coinbase.com/statements' },
              { label: 'Bitvavo Transaktionen', href: 'https://account.bitvavo.com/user/transactions' },
              { label: 'Bitpanda Verlauf', href: 'https://web.bitpanda.com/my-account/history' },
              { label: 'Anycoin Direct', href: 'https://anycoindirect.eu/de/bestellungen' },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="lt-btn-secondary w-full sm:w-auto px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs"
              >
                {item.label} <ExternalLink size={12} className="lt-primary-text" />
              </a>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const {
    year,
    fifoMode,
    totalTaxableGains,
    totalGrossTaxableGains,
    totalGrossTaxableLosses,
    totalTaxFreeGains,
    totalStakingIncome,
    totalAirdropIncome,
    yearEndBalances,
    errors,
  } = calcResult;

  // § 23 Abs. 3 Satz 5 EStG: Freigrenze €1.000 ab 2024 (€600 bis 2023)
  const limitLimit = year >= 2024 ? 1000 : 600;
  const isAboveLimit = totalTaxableGains >= limitLimit;
  const totalOtherIncome = totalStakingIncome + totalAirdropIncome;
  const filteredYearEndBalances = React.useMemo(
    () => yearEndBalances.filter((b) => visibleAssets.has(b.asset.trim().toUpperCase())),
    [yearEndBalances, visibleAssets]
  );
  const activeHoldingCount = filteredYearEndBalances.length;
  const hiddenHoldingCount = Math.max(0, yearEndBalances.length - filteredYearEndBalances.length);

  return (
    <div className="space-y-6">
      {/* Realized Loss Info Alert */}
      {totalTaxableGains < 0 && (
        <div className="lt-badge-info flex items-start gap-3 rounded-2xl p-4 text-sm leading-relaxed">
          <Info size={18} className="shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Realisierte Verluste steuerlich sichern:</span> Sie haben im Kalenderjahr {year} einen Netto-Verlust von{' '}
            <strong>€{Math.abs(totalTaxableGains).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> aus privaten Veräußerungsgeschäften (§ 23 EStG) erlitten.{' '}
            Dieser Verlust kann mit zukünftigen Gewinnen aus privaten Veräußerungsgeschäften (<strong>Verlustvortrag</strong>) oder 1 Jahr rückwirkend (<strong>Verlustrücktrag</strong>) verrechnet werden (nicht jedoch mit Einkünften nach § 22 Nr. 3 EStG oder Arbeitslohn). Tragen Sie ihn in der <strong>Anlage SO</strong> ein!
          </div>
        </div>
      )}

      {/* Freigrenze Info Alert */}
      {!isAboveLimit && totalTaxableGains > 0 && (
        <div className="lt-badge-success flex items-start gap-3 rounded-2xl p-4 text-sm leading-relaxed">
          <ShieldCheck size={18} className="shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Steuerfreie Freigrenze unterschritten:</span> Ihre kurzfristigen Gewinne belaufen sich auf{' '}
            <strong>€{totalTaxableGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> und liegen damit unter der Freigrenze von{' '}
            <strong>€{limitLimit.toLocaleString('de-DE', { minimumFractionDigits: 2 })}</strong> (§ 23 Abs. 3 Satz 5 EStG). Sofern keine weiteren privaten Veräußerungsgewinne hinzukommen, bleibt der Gewinn steuerfrei.
          </div>
        </div>
      )}

      {isAboveLimit && (
        <div className="lt-badge-danger flex items-start gap-3 rounded-2xl p-4 text-sm leading-relaxed">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Freigrenze erreicht bzw. überschritten:</span> Ihre kurzfristigen Gewinne liegen mit{' '}
            <strong>€{totalTaxableGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> bei mindestens{' '}
            <strong>€{limitLimit.toLocaleString('de-DE', { minimumFractionDigits: 2 })}</strong>. Da es sich um eine Freigrenze (keinen Freibetrag) handelt, ist der gesamte Veräußerungsgewinn zum persönlichen Einkommensteuersatz steuerpflichtig.
          </div>
        </div>
      )}

      {/* Grid widgets */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Portfolio-Gesamtwert Card */}
        <div className="lt-card rounded-2xl p-5">
          <div className="flex justify-between items-start mb-4">
            <span className="text-xs font-semibold lt-muted tracking-wider uppercase">Portfolio-Gesamtwert</span>
            <span className="lt-badge-info rounded-lg p-2">
              <Wallet size={16} />
            </span>
          </div>
          {pricesLoading ? (
            <div className="space-y-2 py-1">
              <div className="h-8 lt-card-subtle rounded-lg animate-pulse w-3/4" />
              <div className="h-4 lt-card-subtle rounded-lg animate-pulse w-1/2" />
            </div>
          ) : (
            <>
              <h3 className="font-display text-2xl font-bold lt-heading mb-1 tracking-tight">
                €{totalPortfolioEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </h3>
              <p className="text-xs lt-muted leading-tight font-mono">
                ${totalPortfolioUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
              </p>
            </>
          )}
        </div>

        {/* Taxable Gains/Losses Widget */}
        <div className="lt-card rounded-2xl p-5">
          <div className="flex justify-between items-start mb-3">
            <span className="text-xs font-semibold lt-muted tracking-wider uppercase">
              {totalTaxableGains < 0 ? 'Kurzfristiges Ergebnis' : 'Kurzfristige Gewinne'} (§ 23)
            </span>
            <span className={`rounded-lg p-2 ${totalTaxableGains < 0 ? 'lt-badge-info' : 'lt-badge-danger'}`}>
              <TrendingUp size={16} />
            </span>
          </div>
          <h3 className={`font-display text-2xl font-bold mb-1 ${totalTaxableGains < 0 ? 'lt-primary-text' : 'lt-heading'}`}>
            €{totalTaxableGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </h3>
          <p className="text-xs lt-muted leading-tight">
            {totalTaxableGains < 0 ? 'Netto-Verlust im Kalenderjahr' : `Haltefrist ≤ 1 Jahr (Freigrenze €${limitLimit})`}
          </p>

          {totalGrossTaxableLosses > 0 && (
            <div className="mt-3 pt-2.5 border-t lt-border space-y-1 text-[11px]">
              <div className="flex justify-between lt-muted">
                <span>Brutto-Gewinne:</span>
                <span className="font-mono text-emerald-500 font-semibold">
                  +€{totalGrossTaxableGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between lt-muted">
                <span>Brutto-Verluste:</span>
                <span className="font-mono text-rose-500 font-semibold">
                  -€{totalGrossTaxableLosses.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Tax-Free Gains Widget */}
        <div className="lt-card rounded-2xl p-5">
          <div className="flex justify-between items-start mb-4">
            <span className="text-xs font-semibold lt-muted tracking-wider uppercase">Steuerfreie Gewinne</span>
            <span className="lt-badge-success rounded-lg p-2">
              <ShieldCheck size={16} />
            </span>
          </div>
          <h3 className="font-display text-2xl font-bold lt-heading mb-1">
            €{totalTaxFreeGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </h3>
          <p className="text-xs lt-muted leading-tight">Haltefrist &gt; 1 Jahr (§ 23 EStG steuerfrei)</p>
        </div>

        {/* Staking & Airdrop Widget */}
        <div className="lt-card rounded-2xl p-5">
          <div className="flex justify-between items-start mb-4">
            <span className="text-xs font-semibold lt-muted tracking-wider uppercase">Sonstige Einkünfte (§ 22)</span>
            <span className="lt-badge-purple rounded-lg p-2">
              <Percent size={16} />
            </span>
          </div>
          <h3 className="font-display text-2xl font-bold lt-heading mb-1">
            €{totalOtherIncome.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </h3>
          <p className="text-xs lt-muted leading-tight">
            Staking (€{totalStakingIncome.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) &amp; Airdrops (€{totalAirdropIncome.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
          </p>
        </div>
      </div>

      {/* Main content grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Live-Portfolio Verlauf + Portfoliostand und Haltefristen */}
        <div className="lg:col-span-2 space-y-6">
          <PortfolioHistoryCard
            transactions={transactions}
            prices={prices}
            filters={filters}
            visibleAssets={visibleAssets}
            onOpenFilters={onOpenFilters}
            onOpenLivePortfolio={onOpenLivePortfolio}
          />

          <div className="lt-card rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h3 className="font-display text-base sm:text-lg font-bold lt-heading flex items-center gap-2">
                <ShieldCheck size={18} className="lt-primary-text shrink-0" /> Jahresendbestände &amp; Haltefristen (zum 31.12.{year})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {hiddenHoldingCount > 0 && (
                  <button
                    type="button"
                    onClick={onOpenFilters}
                    className="lt-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                    title="Filter in der Seitenleiste anpassen"
                  >
                    <SlidersHorizontal size={11} />
                    {hiddenHoldingCount} ausgeblendet
                  </button>
                )}
                <span className="lt-badge-info px-2.5 py-1 rounded-lg text-[11px] font-semibold">
                  {fifoMode === 'wallet' ? 'Wallet-bezogenes FIFO (BMF 2025)' : 'Gesamtbestand-FIFO'}
                </span>
              </div>
            </div>

            {activeHoldingCount === 0 ? (
              <p className="text-sm lt-muted font-display py-6 text-center">
                {yearEndBalances.length > 0
                  ? 'Alle Bestände sind durch die aktiven Filter ausgeblendet.'
                  : 'Keine Bestände zum Jahresende vorhanden.'}
              </p>
            ) : (
              <div className="space-y-4">
                {filteredYearEndBalances.map((balance) => {
                  const totalLotAmount = balance.amount;
                  const taxFreeLotAmount = balance.lots
                    .filter((l) => l.isTaxFree)
                    .reduce((sum, l) => sum + l.amount, 0);
                  const taxableLotAmount = Math.max(0, totalLotAmount - taxFreeLotAmount);
                  const taxFreePercent = totalLotAmount > 0 ? (taxFreeLotAmount / totalLotAmount) * 100 : 0;

                  return (
                    <div key={balance.asset} className="lt-card-subtle rounded-xl p-3 sm:p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-mono text-lg font-bold lt-heading leading-none">{balance.asset}</span>
                          <span className="text-xs lt-muted">
                            Gesamtbestand: {totalLotAmount.toLocaleString('de-DE', { maximumFractionDigits: 6 })}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-emerald-500 self-start sm:self-auto">
                          {taxFreePercent.toFixed(0)}% steuerfrei
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div
                        className="w-full h-2 rounded-full overflow-hidden flex"
                        style={{ backgroundColor: 'var(--donut-track)' }}
                      >
                        <div
                          className="bg-emerald-500 h-full"
                          style={{ width: `${taxFreePercent}%` }}
                          title={`${taxFreeLotAmount.toFixed(4)} ${balance.asset} steuerfrei`}
                        />
                        <div
                          className="bg-amber-500 h-full"
                          style={{ width: `${100 - taxFreePercent}%` }}
                          title={`${taxableLotAmount.toFixed(4)} ${balance.asset} steuerpflichtig`}
                        />
                      </div>

                      {/* Lot Breakdown Details */}
                      <div className="text-xs space-y-2 pt-2 border-t lt-border">
                        <div className="lt-muted font-medium mb-1">Einzelne Anschaffungs-Tranchen:</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {balance.lots.slice(0, 4).map((lot, idx) => (
                            <div
                              key={idx}
                              className="lt-card flex items-center justify-between p-2 rounded-lg gap-2"
                            >
                              <span className="font-mono text-[11px] lt-text truncate">
                                {lot.amount.toLocaleString('de-DE', { maximumFractionDigits: 4 })} {balance.asset} (
                                {new Date(lot.buyDate).toLocaleDateString('de-DE')})
                              </span>
                              {lot.isTaxFree ? (
                                <span className="lt-badge-success flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0">
                                  <ShieldCheck size={10} /> Frei
                                </span>
                              ) : (
                                <span className="lt-badge-warning flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0">
                                  <Clock size={10} /> noch {lot.daysToTaxFree} Tage
                                </span>
                              )}
                            </div>
                          ))}
                          {balance.lots.length > 4 && (
                            <div className="col-span-1 sm:col-span-2 text-center text-[10px] lt-muted pt-1">
                              + {balance.lots.length - 4} weitere Tranchen ausgeblendet
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Fehlermeldungen & Steuerhinweise */}
        <div className="space-y-6">
          {errors.length > 0 &&
            (() => {
              const activeErrors = errors.filter((err) => !ignoredGaps.has(getGapId(err)));
              const ignoredErrors = errors.filter((err) => ignoredGaps.has(getGapId(err)));
              return (
                <>
                  {activeErrors.length > 0 && (
                    <div className="lt-card rounded-2xl p-4 sm:p-6 border-rose-500/40">
                      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                        <h3 className="font-display text-sm font-bold text-rose-500 flex items-center gap-2">
                          <AlertTriangle size={16} className="shrink-0" /> Anschaffungslücken ({activeErrors.length}
                          {ignoredErrors.length > 0 ? ` aktiv, ${ignoredErrors.length} ignoriert` : ''})
                        </h3>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={ignoreAllGaps}
                            className="lt-badge-warning p-2 rounded-lg transition cursor-pointer shrink-0"
                            title="Alle Lücken als historisch ignorieren"
                          >
                            <EyeOff size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={handleCopyAll}
                            className="lt-badge-danger p-2 rounded-lg transition cursor-pointer shrink-0"
                            title="Alle aktiven Lücken in die Zwischenablage kopieren"
                          >
                            {copiedId === 'all' ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                          </button>
                        </div>
                      </div>
                      <p className="text-xs lt-muted mb-4 leading-relaxed">
                        Es wurden Verkäufe gefunden, für die keine chronologischen Käufe existieren. Der Gewinn wird vorsichtshalber mit €0,00 Anschaffungskosten berechnet.
                      </p>
                      <div className="space-y-3 max-h-[350px] overflow-y-auto pr-1">
                        {activeErrors.map((err, idx) => {
                          const formattedDate = err.timestamp
                            ? new Date(err.timestamp).toLocaleString('de-DE', {
                                day: '2-digit',
                                month: '2-digit',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })
                            : 'Unbekanntes Datum';

                          const singleCopyText = `Asset: ${err.asset}\nBörse/Wallet: ${err.exchange || 'Unbekannt'}\nDatum (Verkauf): ${formattedDate}\nMenge: ${err.amount || 'Unbekannt'} ${err.asset}\nFehler: ${err.message}`;

                          return (
                            <div key={`active-${idx}`} className="lt-card-subtle rounded-xl p-4 space-y-3">
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                                <div className="space-y-2 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="lt-badge-danger font-display font-bold text-[11px] px-2 py-0.5 rounded">
                                      {err.asset}
                                    </span>
                                    <span className="lt-badge-info text-[10px] px-2 py-0.5 rounded font-semibold">
                                      {err.exchange || 'Unbekanntes Wallet'}
                                    </span>
                                  </div>

                                  <p className="text-xs lt-text leading-relaxed font-medium">{err.message}</p>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px] lt-muted font-mono pt-2 border-t lt-border">
                                    <div>
                                      <span>Menge:</span>{' '}
                                      <span className="lt-text font-semibold">
                                        {err.amount?.toFixed(6) || 'Unbekannt'} {err.asset}
                                      </span>
                                    </div>
                                    <div>
                                      <span>Wallet/Börse:</span>{' '}
                                      <span className="lt-text font-semibold">{err.exchange || 'Unbekannt'}</span>
                                    </div>
                                    <div className="sm:col-span-2">
                                      <span>Datum (Verkauf):</span>{' '}
                                      <span className="lt-text font-semibold">{formattedDate}</span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex flex-row sm:flex-col gap-2 shrink-0 self-stretch sm:self-auto justify-end sm:justify-start">
                                  {onCorrectGap && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onCorrectGap({
                                          asset: err.asset,
                                          amount: err.amount || 0,
                                          exchange: err.exchange || '',
                                          timestamp: err.timestamp || new Date().toISOString(),
                                        })
                                      }
                                      title="Lücke mit manueller Transaktion korrigieren"
                                      className="lt-badge-success p-2 rounded-lg transition cursor-pointer"
                                    >
                                      <FilePlus2 size={13} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => ignoreGap(getGapId(err))}
                                    title="Lücke als historisch ignorieren"
                                    className="lt-badge-warning p-2 rounded-lg transition cursor-pointer"
                                  >
                                    <EyeOff size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopySingle(singleCopyText, `single-${idx}`)}
                                    title="Lücke kopieren"
                                    className="lt-badge-danger p-2 rounded-lg transition cursor-pointer"
                                  >
                                    {copiedId === `single-${idx}` ? (
                                      <Check size={13} className="text-emerald-500" />
                                    ) : (
                                      <Copy size={13} />
                                    )}
                                  </button>

                                  {onNavigateToTransaction && (
                                    <button
                                      type="button"
                                      onClick={() => onNavigateToTransaction(err.txId)}
                                      title="Zur Transaktion springen"
                                      className="lt-badge-info p-2 rounded-lg transition cursor-pointer"
                                    >
                                      <ExternalLink size={13} />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {ignoredErrors.length > 0 && (
                    <div className="lt-card rounded-2xl p-4 sm:p-6">
                      <button
                        type="button"
                        onClick={() => setShowIgnored(!showIgnored)}
                        className="w-full flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <h3 className="font-display text-sm font-bold lt-heading flex items-center gap-2">
                          <EyeOff size={14} className="shrink-0" /> Ignorierte Lücken ({ignoredErrors.length})
                        </h3>
                        <ChevronDown
                          size={16}
                          className={`lt-muted transition-transform duration-200 ${showIgnored ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {showIgnored && (
                        <div className="mt-3 space-y-2 max-h-[250px] overflow-y-auto pr-1">
                          {ignoredErrors.map((err, idx) => {
                            const formattedDate = err.timestamp
                              ? new Date(err.timestamp).toLocaleString('de-DE', {
                                  day: '2-digit',
                                  month: '2-digit',
                                  year: 'numeric',
                                })
                              : '?';
                            return (
                              <div
                                key={`ignored-${idx}`}
                                className="lt-card-subtle flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs"
                              >
                                <div className="flex items-center gap-2 flex-1 min-w-0">
                                  <span className="lt-badge-warning font-display font-bold px-1.5 py-0.5 rounded text-[10px] shrink-0">
                                    {err.asset}
                                  </span>
                                  <span className="lt-muted truncate">
                                    {err.amount?.toFixed(4)} {err.asset} · {formattedDate} · {err.exchange || '?'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => restoreGap(getGapId(err))}
                                  title="Lücke wiederherstellen"
                                  className="lt-btn-secondary flex items-center gap-1 px-2 py-1 rounded text-[10px] shrink-0"
                                >
                                  <Eye size={10} />
                                  <span>Wiederherstellen</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {activeErrors.length === 0 && ignoredErrors.length > 0 && (
                    <div className="lt-card rounded-2xl p-4 sm:p-6">
                      <div className="flex items-center gap-3">
                        <ShieldCheck size={20} className="text-emerald-500 shrink-0" />
                        <div>
                          <h3 className="font-display text-sm font-bold lt-heading">Keine aktiven Lücken</h3>
                          <p className="text-xs lt-muted mt-1">
                            {ignoredErrors.length} historische Lücke(n) wurden als ignoriert markiert.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}

          {/* Steuererklärung Tips */}
          <div className="lt-card rounded-2xl p-4 sm:p-6">
            <h3 className="font-display text-sm font-bold lt-heading mb-3 flex items-center gap-2">
              <HelpCircle size={16} className="lt-primary-text shrink-0" /> Steuererklärung Tipps (Stand 2025/2026)
            </h3>
            <ul className="text-xs lt-muted space-y-3 leading-relaxed list-disc pl-4">
              <li>
                <strong className="lt-text">Anlage SO &amp; Freigrenzen:</strong> Private Veräußerungsgeschäfte (§ 23 EStG) bleiben unter €1.000,00 (bis 2023: unter €600,00) steuerfrei. Ab €1.000,00 ist der gesamte Gewinn steuerpflichtig. Staking/Airdrops (§ 22 Nr. 3 EStG) haben eine eigene Freigrenze von unter €256,00.
              </li>
              <li>
                <strong className="lt-text">BMF-Schreiben vom 06.03.2025:</strong> FIFO gilt grundsätzlich walletbezogen (im Header umschaltbar). Bei Staking-Rewards zählt der Zeitpunkt des Zuflusses/Claimings (spätestens 31.12.).
              </li>
              <li>
                <strong className="lt-text">Haltefrist (&gt; 1 Jahr):</strong> Veräußerungen oder Krypto-zu-Krypto-Tausche nach Ablauf eines vollen Kalenderjahres (inkl. Schaltjahre) sind steuerfrei; eine 10-Jahres-Frist bei Staking gibt es nicht.
              </li>
              <li>
                <strong className="lt-text">Verlustverrechnung:</strong> Verluste aus § 23 EStG mindern ausschließlich Gewinne aus privaten Veräußerungsgeschäften (1 Jahr Verlustrücktrag, unbegrenzter Verlustvortrag).
              </li>
              <li>
                <strong className="lt-text">Nachweispflicht &amp; DAC8 (ab 2026):</strong> Durch das Kryptowerte-Steuertransparenzgesetz (DAC8) melden regulierte Börsen Transaktionen an die Finanzbehörden. Exportieren Sie Ihre vollständige Historie inkl. gewählter FIFO-Methode für Ihre Unterlagen.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
