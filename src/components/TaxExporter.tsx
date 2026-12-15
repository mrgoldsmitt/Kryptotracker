import React from 'react';
import { Download, Printer, Table, Award, CheckCircle2, Coins } from 'lucide-react';
import type { TaxCalculationResult } from '../utils/fifoEngine';
import * as XLSX from 'xlsx';

interface TaxExporterProps {
  calcResult: TaxCalculationResult | null;
  username?: string;
  visibleAssets?: Set<string>;
}

export const TaxExporter: React.FC<TaxExporterProps> = ({
  calcResult,
  username = 'Kryptotracker-Nutzer',
  visibleAssets,
}) => {
  if (!calcResult) return null;

  const {
    year,
    fifoMode,
    totalTaxableGains,
    totalGrossTaxableGains,
    totalGrossTaxableLosses,
    totalTaxFreeGains,
    totalStakingIncome,
    totalAirdropIncome,
    taxMatches,
    stakingAirdropIncomeList,
    yearEndBalances,
  } = calcResult;

  const displayedYearEndBalances = visibleAssets
    ? yearEndBalances.filter((b) => visibleAssets.has(b.asset.trim().toUpperCase()))
    : yearEndBalances;

  const fifoModeLabel =
    fifoMode === 'wallet'
      ? 'Wallet-bezogen (FIFO gemäß BMF-Schreiben 06.03.2025)'
      : 'Gesamtbestand (FIFO)';

  const limitLimit = year >= 2024 ? 1000 : 600;
  const isAboveLimit = totalTaxableGains >= limitLimit;
  const taxableGainsAmount = isAboveLimit ? totalTaxableGains : 0;

  const totalOtherIncome = totalStakingIncome + totalAirdropIncome;
  const isOtherIncomeAboveLimit = totalOtherIncome >= 256;
  const taxableOtherIncomeAmount = isOtherIncomeAboveLimit ? totalOtherIncome : 0;

  const handlePrint = () => {
    window.print();
  };

  const handleExportExcel = () => {
    try {
      const wb = XLSX.utils.book_new();

      // 1. Sheet: Anlage SO Zusammenfassung
      const summaryData = [
        ['Kryptotracker Steuerbericht', 'Steuerjahr: ' + year],
        ['Erstellt für:', username],
        ['Erstellt am:', new Date().toLocaleDateString('de-DE')],
        ['Verbrauchsfolgeverfahren:', fifoModeLabel],
        [],
        ['Steuerliche Zusammenfassung (Anlage SO)'],
        ['Posten', 'Betrag (EUR)', 'Hinweis'],
        ['Kurzfristige Brutto-Gewinne (§ 23 EStG)', totalGrossTaxableGains, 'Summe aller steuerpflichtigen Krypto-Gewinne (Haltefrist ≤ 1 Jahr)'],
        ['Kurzfristige Brutto-Verluste (§ 23 EStG)', totalGrossTaxableLosses, 'Summe aller steuerpflichtigen Krypto-Verluste (Haltefrist ≤ 1 Jahr)'],
        [
          'Netto-Veräußerungsergebnis (§ 23 EStG)',
          totalTaxableGains,
          totalTaxableGains < 0
            ? 'Netto-Verlust (Verlustvortrag / 1 Jahr Verlustrücktrag im Rahmen des § 23 EStG)'
            : totalTaxableGains < limitLimit
              ? `Steuerfrei (unter Freigrenze von €${limitLimit})`
              : `Steuerpflichtig (Freigrenze €${limitLimit} erreicht/überschritten)`,
        ],
        ['Steuerfreie Veräußerungsgewinne', totalTaxFreeGains, 'Steuerfrei wegen Haltefrist > 1 Jahr'],
        ['Staking Einnahmen (§ 22 Nr. 3 EStG)', totalStakingIncome, 'Sonstige Einkünfte bei Zufluss/Claiming'],
        ['Airdrop Einnahmen (§ 22 Nr. 3 EStG)', totalAirdropIncome, 'Sonstige Einkünfte bei Zufluss'],
        ['Gesamte steuerpflichtige Basis', taxableGainsAmount + taxableOtherIncomeAmount, 'Summe aus stpfl. Gewinnen (§ 23) und stpfl. sonstigen Einkünften (§ 22 Nr. 3)'],
      ];
      const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
      XLSX.utils.book_append_sheet(wb, wsSummary, 'Zusammenfassung');

      // 2. Sheet: Detaillierte Veräußerungsliste
      const matchHeaders = [
        'Asset',
        'Menge',
        'Kaufdatum',
        'Verkaufsdatum',
        'Haltedauer (Tage)',
        'Anschaffungskosten (EUR)',
        'Veräußerungserlös (EUR)',
        'Gewinn/Verlust (EUR)',
        'Steuerpflichtig',
      ];
      const matchRows = taxMatches.map((m) => [
        m.asset,
        m.amount,
        m.buyDate ? new Date(m.buyDate).toLocaleDateString('de-DE') : 'UNBEKANNT',
        new Date(m.sellDate).toLocaleDateString('de-DE'),
        m.holdingDays,
        m.acquisitionCost,
        m.sellingProceeds,
        m.gainLoss,
        m.isTaxable ? 'Ja' : 'Nein',
      ]);
      const wsMatches = XLSX.utils.aoa_to_sheet([matchHeaders, ...matchRows]);
      XLSX.utils.book_append_sheet(wb, wsMatches, 'Veräußerungen');

      // 3. Sheet: Sonstige Einkünfte (Staking & Airdrops)
      const incomeHeaders = ['Datum', 'Typ', 'Asset', 'Menge', 'Wert bei Zufluss (EUR)'];
      const incomeRows = stakingAirdropIncomeList.map((inc) => [
        new Date(inc.timestamp).toLocaleDateString('de-DE'),
        inc.type === 'STAKING' ? 'Staking (§ 22 Nr. 3)' : 'Airdrop (§ 22 Nr. 3)',
        inc.asset,
        inc.amount,
        inc.valueEur,
      ]);
      const wsIncome = XLSX.utils.aoa_to_sheet([incomeHeaders, ...incomeRows]);
      XLSX.utils.book_append_sheet(wb, wsIncome, 'Sonstige Einkünfte');

      // 4. Sheet: Jahresendbestände
      const balanceHeaders = [
        'Asset',
        'Gesamtbestand',
        'Anschaffungstranche',
        'Anschaffungsdatum',
        'Anschaffungskosten (EUR)',
        'Verbleibende Tage bis Steuerfreiheit',
        'Bereits Steuerfrei',
      ];
      const balanceRows: any[] = [];

      yearEndBalances.forEach((b) => {
        b.lots.forEach((l) => {
          balanceRows.push([
            b.asset,
            b.amount,
            l.amount,
            new Date(l.buyDate).toLocaleDateString('de-DE'),
            l.acquisitionCostEur,
            l.daysToTaxFree,
            l.isTaxFree ? 'Ja' : 'Nein',
          ]);
        });
      });
      const wsBalances = XLSX.utils.aoa_to_sheet([balanceHeaders, ...balanceRows]);
      XLSX.utils.book_append_sheet(wb, wsBalances, 'Jahresendbestände');

      XLSX.writeFile(wb, `Kryptotracker_Steuerbericht_${year}.xlsx`);
    } catch (err: any) {
      alert('Excel-Export fehlgeschlagen: ' + err.message);
    }
  };

  return (
    <div className="space-y-8">
      {/* Action panel */}
      <div className="lt-card rounded-2xl p-4 sm:p-6 flex flex-col md:flex-row items-center justify-between gap-4 no-print">
        <div>
          <h4 className="font-display text-lg font-bold lt-heading mb-1">Bericht für die Steuerberaterin exportieren</h4>
          <p className="text-sm lt-muted">
            Laden Sie den Bericht als Excel herunter oder drucken Sie ihn direkt als formatiertes PDF.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleExportExcel}
            className="lt-btn-secondary flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm w-full sm:w-auto"
          >
            <Download size={16} /> Excel-Export (.xlsx)
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="lt-btn-primary flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm w-full sm:w-auto"
          >
            <Printer size={16} /> Bericht drucken / PDF speichern
          </button>
        </div>
      </div>

      {/* Report Preview */}
      <div className="lt-card rounded-2xl p-4 sm:p-8 lt-text max-w-4xl mx-auto space-y-8 print:border-none print:shadow-none print:p-0">
        {/* Print Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b lt-border pb-6 gap-4 w-full">
          <div>
            <h2 className="font-display text-2xl font-bold lt-heading print:text-black">KRYPTOTRACKER STEUERBERICHT</h2>
            <p className="text-xs lt-muted mt-1 print:text-slate-700">
              Gewinnermittlung nach deutschem Einkommensteuerrecht (§ 23 EStG, § 22 Nr. 3 EStG, BMF-Schreiben 06.03.2025)
            </p>
            <p className="text-[11px] lt-muted mt-1">
              Steuerpflichtige/r: <strong className="lt-text">{username}</strong> &bull; Methode:{' '}
              <strong className="lt-text">{fifoModeLabel}</strong>
            </p>
          </div>
          <div className="text-left md:text-right w-full md:w-auto">
            <span className="lt-badge-info inline-block px-3 py-1 font-display text-sm font-bold rounded-lg print:text-black print:border-slate-300">
              Steuerjahr: {year}
            </span>
            <p className="text-[10px] lt-muted mt-1">Erstellt am {new Date().toLocaleDateString('de-DE')}</p>
          </div>
        </div>

        {/* Section 1: Anlage SO Zusammenfassung */}
        <div className="space-y-4">
          <h3 className="font-display text-base font-bold lt-heading border-b lt-border pb-2 flex items-center gap-2 print:text-black">
            <Award size={18} className="lt-primary-text" /> 1. Zusammenfassung Anlage SO (Sonstige Einkünfte)
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="lt-card-subtle rounded-xl p-4 space-y-3 print:border-slate-300">
              <div className="text-xs font-semibold lt-muted uppercase tracking-wider">
                Private Veräußerungsgeschäfte (§ 23 EStG)
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between items-center text-xs">
                  <span className="lt-muted">Brutto-Gewinne (≤ 1 Jahr):</span>
                  <span className="font-mono lt-text print:text-black">
                    +€{totalGrossTaxableGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="lt-muted">Brutto-Verluste (≤ 1 Jahr):</span>
                  <span className="font-mono lt-text print:text-black">
                    -€{totalGrossTaxableLosses.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs border-b lt-border pb-1.5 print:border-slate-300">
                  <span className="lt-heading print:text-black font-semibold">Netto-Veräußerungsergebnis:</span>
                  <span className={`font-mono font-bold ${totalTaxableGains < 0 ? 'lt-primary-text print:text-black' : 'lt-heading print:text-black'}`}>
                    €{totalTaxableGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="lt-muted">Steuerfreie Gewinne (&gt; 1 Jahr):</span>
                  <span className="font-mono lt-muted print:text-slate-700">
                    €{totalTaxFreeGains.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="border-t lt-border pt-3 flex justify-between items-center text-sm print:border-slate-300">
                <span className="font-semibold lt-heading print:text-black">Steuerpflichtiger Gewinn:</span>
                <span className={`font-mono font-bold ${isAboveLimit ? 'text-rose-500 print:text-black' : 'text-emerald-500 print:text-black'}`}>
                  €{taxableGainsAmount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="text-[10px] lt-muted italic mt-1 leading-relaxed">
                {totalTaxableGains < 0
                  ? `* Netto-Verlust. Feststellung zur Verrechnung mit Gewinnen nach § 23 EStG (1 Jahr Rücktrag, unbegrenzter Vortrag).`
                  : isAboveLimit
                    ? `* Freigrenze (€${limitLimit.toLocaleString('de-DE', { minimumFractionDigits: 2 })}) erreicht bzw. überschritten. Voller Betrag steuerpflichtig.`
                    : `* Steuerfrei, da die Summe unter der Freigrenze von €${limitLimit.toLocaleString('de-DE', { minimumFractionDigits: 2 })} liegt.`}
              </div>
            </div>

            <div className="lt-card-subtle rounded-xl p-4 space-y-3 print:border-slate-300">
              <div className="text-xs font-semibold lt-muted uppercase tracking-wider">
                Sonstige Einkünfte (§ 22 Nr. 3 EStG)
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between items-center text-xs">
                  <span className="lt-muted">Staking Einnahmen (bei Zufluss):</span>
                  <span className="font-mono lt-text print:text-black font-medium">
                    €{totalStakingIncome.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="lt-muted">Airdrop Einnahmen (bei Zufluss):</span>
                  <span className="font-mono lt-text print:text-black font-medium">
                    €{totalAirdropIncome.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs border-b lt-border pb-1.5 print:border-slate-300">
                  <span className="lt-heading print:text-black font-semibold">Summe sonstige Einkünfte:</span>
                  <span className="font-mono font-bold lt-heading print:text-black">
                    €{totalOtherIncome.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="border-t lt-border pt-3 flex justify-between items-center text-sm print:border-slate-300">
                <span className="font-semibold lt-heading print:text-black">Steuerpflichtige sonstige Einkünfte:</span>
                <span className={`font-mono font-bold ${isOtherIncomeAboveLimit ? 'text-rose-500 print:text-black' : 'text-emerald-500 print:text-black'}`}>
                  €{taxableOtherIncomeAmount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="text-[10px] lt-muted italic mt-1 leading-relaxed">
                {totalOtherIncome < 256
                  ? `* Steuerfrei, da sonstige Einkünfte unter der Freigrenze von €256,00 liegen (§ 22 Nr. 3 EStG).`
                  : `* Freigrenze (€256,00) erreicht bzw. überschritten. Gesamte sonstige Einkünfte sind steuerpflichtig.`}
              </div>
            </div>
          </div>

          {/* Gesamte steuerpflichtige Basis Box */}
          <div className="lt-card-subtle rounded-xl p-4 flex flex-col sm:flex-row justify-between items-center gap-4 print:border-slate-300">
            <div>
              <span className="text-xs font-bold lt-heading print:text-black uppercase tracking-wider block">
                Gesamte steuerpflichtige Basis (Einkommensteuer)
              </span>
              <span className="text-[10px] lt-muted print:text-slate-600 block mt-0.5">
                Summe aus steuerpflichtigen Veräußerungsgewinnen (§ 23) und steuerpflichtigen sonstigen Einkünften (§ 22 Nr. 3).
              </span>
            </div>
            <div className="text-right">
              <span className="font-mono text-lg font-bold lt-primary-text print:text-black">
                €{(taxableGainsAmount + taxableOtherIncomeAmount).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        </div>

        {/* Section 2: Detaillierte Veräußerungsliste */}
        <div className="space-y-4">
          <h3 className="font-display text-base font-bold lt-heading border-b lt-border pb-2 flex items-center gap-2 print:text-black">
            <Table size={18} className="lt-primary-text" /> 2. Detaillierte Veräußerungsliste (FIFO-Zuordnungen)
          </h3>

          <div className="overflow-x-auto rounded-xl border lt-border">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="lt-table-header font-medium text-[10px] sm:text-xs">
                  <th className="px-2 py-2.5 whitespace-nowrap">Asset</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Menge</th>
                  <th className="px-2 py-2.5 whitespace-nowrap">Kauf-<br />datum</th>
                  <th className="px-2 py-2.5 whitespace-nowrap">Verkaufs-<br />datum</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Halte-<br />dauer</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Anschaffungs-<br />kosten</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Veräußerungs-<br />erlös</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Gewinn /<br />Verlust</th>
                  <th className="px-2 py-2.5 text-center whitespace-nowrap">Stpfl.</th>
                </tr>
              </thead>
              <tbody className="lt-table-divider text-[10px] sm:text-xs">
                {taxMatches.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-8 text-center lt-muted">
                      Keine Veräußerungsgeschäfte in diesem Steuerjahr verzeichnet.
                    </td>
                  </tr>
                ) : (
                  taxMatches.map((m, idx) => (
                    <tr key={idx} className={m.isError ? 'bg-rose-500/10' : 'lt-table-row'}>
                      <td className="px-2 py-2.5 font-mono font-bold lt-heading print:text-black">{m.asset}</td>
                      <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                        {m.amount.toLocaleString('de-DE', { maximumFractionDigits: 6 })}
                      </td>
                      <td className="px-2 py-2.5 lt-muted print:text-black whitespace-nowrap">
                        {m.buyDate ? new Date(m.buyDate).toLocaleDateString('de-DE') : 'UNBEKANNT'}
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap lt-text print:text-black">
                        {new Date(m.sellDate).toLocaleDateString('de-DE')}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                        {m.holdingDays} Tage
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                        €{m.acquisitionCost.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                        €{m.sellingProceeds.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                          m.gainLoss >= 0 ? 'text-emerald-500 print:text-black' : 'text-rose-500 print:text-black'
                        }`}
                      >
                        €{m.gainLoss.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-2 py-2.5 text-center whitespace-nowrap">
                        {m.isError ? (
                          <span className="lt-badge-danger inline-block px-1.5 py-0.5 text-[9px] font-bold rounded">Lücke</span>
                        ) : m.isTaxable ? (
                          <span className="lt-badge-warning inline-block px-1.5 py-0.5 text-[9px] font-bold rounded">Ja</span>
                        ) : (
                          <span className="lt-badge-success inline-block px-1.5 py-0.5 text-[9px] font-bold rounded">Nein</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 3: Sonstige Einkünfte (§ 22 Nr. 3 EStG) */}
        <div className="space-y-4">
          <h3 className="font-display text-base font-bold lt-heading border-b lt-border pb-2 flex items-center gap-2 print:text-black">
            <Coins size={18} className="lt-primary-text" /> 3. Sonstige Einkünfte (§ 22 Nr. 3 EStG) – Staking &amp; Airdrops
          </h3>

          <div className="overflow-x-auto rounded-xl border lt-border">
            <table className="w-full text-left border-collapse text-[10px] sm:text-xs">
              <thead>
                <tr className="lt-table-header font-medium text-[10px] sm:text-xs">
                  <th className="px-2 py-2.5 whitespace-nowrap">Datum</th>
                  <th className="px-2 py-2.5 whitespace-nowrap">Typ</th>
                  <th className="px-2 py-2.5 whitespace-nowrap">Asset</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Menge</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Wert bei Zufluss (EUR)</th>
                </tr>
              </thead>
              <tbody className="lt-table-divider text-[10px] sm:text-xs">
                {stakingAirdropIncomeList.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-2 py-8 text-center lt-muted">
                      Keine Staking- oder Airdrop-Einnahmen in diesem Steuerjahr verzeichnet.
                    </td>
                  </tr>
                ) : (
                  stakingAirdropIncomeList.map((inc, idx) => (
                    <tr key={`${inc.txId}-${idx}`} className="lt-table-row">
                      <td className="px-2 py-2.5 font-mono whitespace-nowrap lt-muted print:text-black">
                        {new Date(inc.timestamp).toLocaleDateString('de-DE')}
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[9px] font-bold rounded ${
                            inc.type === 'STAKING' ? 'lt-badge-purple' : 'lt-badge-info'
                          }`}
                        >
                          {inc.type === 'STAKING' ? 'Staking' : 'Airdrop'}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 font-mono font-bold lt-heading print:text-black">{inc.asset}</td>
                      <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                        {inc.amount.toLocaleString('de-DE', { maximumFractionDigits: 6 })}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                        €{inc.valueEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 4: Jahresendbestand */}
        <div className="space-y-4">
          <h3 className="font-display text-base font-bold lt-heading border-b lt-border pb-2 flex items-center gap-2 print:text-black">
            <CheckCircle2 size={18} className="text-emerald-500" /> 4. Jahresendbestand &amp; offene Haltefristen (zum 31.12.{year})
          </h3>

          <div className="overflow-x-auto rounded-xl border lt-border">
            <table className="w-full text-left border-collapse text-[10px] sm:text-xs">
              <thead>
                <tr className="lt-table-header font-medium text-[10px] sm:text-xs">
                  <th className="px-2 py-2.5 whitespace-nowrap">Asset</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Anschaffungs-<br />tranche</th>
                  <th className="px-2 py-2.5 whitespace-nowrap">Anschaffungs-<br />datum</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Anschaffungs-<br />kosten</th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">Tage bis<br />Steuerfreiheit</th>
                  <th className="px-2 py-2.5 text-center whitespace-nowrap">Steuerfrei?</th>
                </tr>
              </thead>
              <tbody className="lt-table-divider text-[10px] sm:text-xs">
                {displayedYearEndBalances.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-2 py-8 text-center lt-muted">
                      {yearEndBalances.length > 0
                        ? 'Alle Bestände sind durch die aktiven Filter ausgeblendet.'
                        : 'Keine Bestände vorhanden.'}
                    </td>
                  </tr>
                ) : (
                  displayedYearEndBalances.flatMap((b) =>
                    b.lots.map((l, idx) => (
                      <tr key={`${b.asset}-${idx}`} className="lt-table-row">
                        <td className="px-2 py-2.5 font-mono font-bold lt-heading print:text-black">{b.asset}</td>
                        <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                          {l.amount.toLocaleString('de-DE', { maximumFractionDigits: 6 })}
                        </td>
                        <td className="px-2 py-2.5 font-mono whitespace-nowrap lt-muted print:text-black">
                          {new Date(l.buyDate).toLocaleDateString('de-DE')}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                          €{l.acquisitionCostEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-2.5 text-right font-mono whitespace-nowrap lt-text print:text-black">
                          {l.isTaxFree ? '0 Tage' : `${l.daysToTaxFree} Tage`}
                        </td>
                        <td className="px-2 py-2.5 text-center whitespace-nowrap">
                          {l.isTaxFree ? (
                            <span className="lt-badge-success inline-block px-1.5 py-0.5 text-[9px] font-bold rounded">Ja</span>
                          ) : (
                            <span className="lt-badge-warning inline-block px-1.5 py-0.5 text-[9px] font-bold rounded">Nein</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer info for tax consultant */}
        <div className="border-t lt-border pt-4 flex flex-col md:flex-row justify-between items-center text-[10px] lt-muted leading-relaxed gap-2">
          <p>
            * Dieser Steuerbericht wurde clientseitig von Kryptotracker generiert (BMF-Schreiben 06.03.2025, § 23 EStG, § 22 Nr. 3 EStG). Alle Angaben ohne Gewähr.
          </p>
          <p className="font-medium shrink-0">Methode: {fifoModeLabel}</p>
        </div>
      </div>
    </div>
  );
};
