import type { Transaction } from './db';

export const FIAT_CURRENCIES = ['EUR', 'USD', 'CHF', 'GBP', 'EURC', 'EURCV'] as const;

export type FifoMode = 'global' | 'wallet';

export interface AcquisitionPoolItem {
  id: string;
  timestamp: Date;
  amount: number;
  remainingAmount: number;
  priceEurPerUnit: number;
  feeEurPerUnit: number;
  exchange: string;
  isStakingOrAirdrop: boolean;
}

export interface TaxMatch {
  sellTxId: string;
  buyTxId: string | 'MISSING';
  asset: string;
  amount: number;
  buyDate: Date | null;
  sellDate: Date;
  holdingDays: number;
  acquisitionCost: number;
  sellingProceeds: number;
  gainLoss: number;
  isTaxable: boolean;
  isError: boolean;
}

export interface StakingAirdropIncome {
  txId: string;
  timestamp: Date;
  asset: string;
  amount: number;
  valueEur: number;
  type: 'STAKING' | 'AIRDROP';
}

export interface YearEndAssetBalance {
  asset: string;
  amount: number;
  lots: {
    buyDate: Date;
    amount: number;
    acquisitionCostEur: number;
    daysToTaxFree: number; // 0 if already tax-free
    isTaxFree: boolean;
  }[];
}

export interface TaxCalculationResult {
  year: number;
  fifoMode: FifoMode;
  totalTaxableGains: number; // Net short-term veräußerungsgewinne (§ 23 EStG)
  totalGrossTaxableGains: number; // Gross short-term taxable gains
  totalGrossTaxableLosses: number; // Gross short-term taxable losses (absolute value)
  totalTaxFreeGains: number; // Long-term gains
  totalStakingIncome: number; // Staking income (§ 22 Nr. 3 EStG)
  totalAirdropIncome: number; // Airdrop income (§ 22 Nr. 3 EStG)
  taxMatches: TaxMatch[];
  stakingAirdropIncomeList: StakingAirdropIncome[];
  yearEndBalances: YearEndAssetBalance[];
  errors: {
    txId: string;
    asset: string;
    message: string;
    amount?: number;
    totalTxAmount?: number;
    exchange?: string;
    timestamp?: string;
  }[];
}

/**
 * Berechnet das erste steuerfreie Veräußerungsdatum (UTC-Tagesbeginn) nach § 23 Abs. 1 Satz 1 Nr. 2 EStG
 * i.V.m. § 108 AO, §§ 187 Abs. 1, 188 Abs. 2/3 BGB.
 *
 * - Regulär: Bei Anschaffung am (Y, M, D) endet die Jahresfrist mit Ablauf des (Y+1, M, D).
 *   Steuerfrei ist die Veräußerung ab dem Folgetag (Y+1, M, D+1).
 * - Schaltjahr (§ 188 Abs. 3 BGB): Bei Anschaffung am 29.02. eines Schaltjahres endet die Frist
 *   im Nicht-Schaltjahr am 28.02., sodass ab dem 01.03. steuerfrei veräußert werden kann.
 */
export function getFirstTaxFreeDate(buyDate: Date): Date {
  const y = buyDate.getUTCFullYear();
  const m = buyDate.getUTCMonth();
  const d = buyDate.getUTCDate();
  const nextYear = y + 1;
  const isNextLeap = nextYear % 4 === 0 && (nextYear % 100 !== 0 || nextYear % 400 === 0);

  if (m === 1 && d === 29 && !isNextLeap) {
    return new Date(Date.UTC(nextYear, 2, 1, 0, 0, 0, 0));
  }
  return new Date(Date.UTC(nextYear, m, d + 1, 0, 0, 0, 0));
}

/**
 * Prüft exakt nach Kalendertagen (inkl. Schaltjahre), ob zwischen Anschaffung und Veräußerung
 * die einjährige Spekulationsfrist (§ 23 EStG) noch NICHT abgelaufen ist.
 */
export function isWithinOneYearHoldingPeriod(buyDate: Date, sellDate: Date): boolean {
  const sellDayStart = Date.UTC(sellDate.getUTCFullYear(), sellDate.getUTCMonth(), sellDate.getUTCDate());
  const firstTaxFreeStart = getFirstTaxFreeDate(buyDate).getTime();
  return sellDayStart < firstTaxFreeStart;
}

function normalizeAsset(asset: string): string {
  return asset.trim().toUpperCase();
}

function normalizeWalletKey(exchange: string | undefined): string {
  const raw = (exchange || 'Unbekannt').trim();
  return raw || 'Unbekannt';
}

function deductFifoFromPool(pool: AcquisitionPoolItem[], amountToDeduct: number): AcquisitionPoolItem[] {
  let remaining = amountToDeduct;
  const extracted: AcquisitionPoolItem[] = [];

  while (remaining > 1e-9 && pool.length > 0) {
    const lot = pool[0];
    if (lot.remainingAmount <= 1e-9) {
      pool.shift();
      continue;
    }

    const take = Math.min(remaining, lot.remainingAmount);
    extracted.push({
      ...lot,
      amount: take,
      remainingAmount: take,
    });

    lot.remainingAmount -= take;
    remaining -= take;

    if (lot.remainingAmount <= 1e-9) {
      pool.shift();
    }
  }

  return extracted;
}

export class FIFOEngine {
  /**
   * Dedupliziert und verknüpft interne Transfers (TRANSFER_OUT -> TRANSFER_IN)
   * innerhalb eines 2-Stunden-Fensters ohne Mutation der Eingabeobjekte.
   */
  public static pairTransfers(transactions: Transaction[]): Transaction[] {
    const txs = transactions
      .map((tx) => ({ ...tx, linkedTransferId: undefined as string | undefined }))
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const matched = new Set<string>();
    const MAX_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 Stunden

    for (let i = 0; i < txs.length; i++) {
      const txOut = txs[i];
      if (txOut.type !== 'TRANSFER_OUT' || matched.has(txOut.id)) continue;

      const outAsset = normalizeAsset(txOut.asset);
      const timeOut = new Date(txOut.timestamp).getTime();

      // Kandidaten sammeln und nach Priorität (andere Börse zuerst, dann kleinste Zeitdifferenz) sortieren
      const candidates: { txIn: Transaction; diffMs: number; sameExchange: boolean }[] = [];

      for (let j = 0; j < txs.length; j++) {
        const txIn = txs[j];
        if (txIn.type !== 'TRANSFER_IN' || matched.has(txIn.id)) continue;
        if (normalizeAsset(txIn.asset) !== outAsset) continue;

        const timeIn = new Date(txIn.timestamp).getTime();
        const diffMs = Math.abs(timeIn - timeOut);
        if (diffMs > MAX_WINDOW_MS) continue;

        // Plausibilitätsprüfung der Menge: Eingang darf maximal ~0,01 % über Ausgang liegen (Rundung)
        // und mindestens 90 % des Ausgangs betragen (Schutz vor Fehl-Pairing mit völlig anderen Beträgen)
        if (txOut.amount <= 0 || txIn.amount <= 0) continue;
        if (txIn.amount > txOut.amount * 1.0001 || txIn.amount < txOut.amount * 0.9) continue;

        candidates.push({
          txIn,
          diffMs,
          sameExchange: normalizeWalletKey(txOut.exchange) === normalizeWalletKey(txIn.exchange),
        });
      }

      if (candidates.length === 0) continue;

      candidates.sort((a, b) => {
        if (a.sameExchange !== b.sameExchange) return a.sameExchange ? 1 : -1;
        return a.diffMs - b.diffMs;
      });

      const best = candidates[0].txIn;
      txOut.linkedTransferId = best.id;
      best.linkedTransferId = txOut.id;

      const diffAmount = txOut.amount - best.amount;
      if (diffAmount > 1e-9) {
        txOut.notes = `Interner Transfer zu ${best.exchange}. Transfergebühr: ${diffAmount.toFixed(6)} ${txOut.asset}`;
        best.notes = `Interner Transfer von ${txOut.exchange}.`;
      } else {
        txOut.notes = `Interner Transfer zu ${best.exchange}.`;
        best.notes = `Interner Transfer von ${txOut.exchange}.`;
      }

      matched.add(txOut.id);
      matched.add(best.id);
    }

    return txs;
  }

  /**
   * Berechnet FIFO-Steuerergebnisse und Jahresendbestände für das Ziel-Steuerjahr.
   * Unterstützt sowohl 'global' (Gesamtbestand) als auch 'wallet' (Wallet-bezogenes FIFO gemäß BMF 06.03.2025).
   */
  public static calculateTax(
    transactions: Transaction[],
    targetYear: number,
    options?: { fifoMode?: FifoMode }
  ): TaxCalculationResult {
    const fifoMode: FifoMode = options?.fifoMode ?? 'global';
    const fiatSet = new Set<string>(FIAT_CURRENCIES);
    const nonFiatTxs = transactions.filter((tx) => !fiatSet.has(normalizeAsset(tx.asset)));

    // 1. Interne Transfers erkennen und verknüpfen
    const pairedTxs = this.pairTransfers(nonFiatTxs);
    const txById = new Map<string, Transaction>(pairedTxs.map((tx) => [tx.id, tx]));

    // 2. Chronologisch sortieren (bei verknüpften Transfers wegen möglicher Uhrzeit-Abweichungen TRANSFER_OUT vor TRANSFER_IN)
    const sortedTxs = [...pairedTxs].sort((a, b) => {
      if (a.linkedTransferId === b.id && a.type === 'TRANSFER_OUT' && b.type === 'TRANSFER_IN') return -1;
      if (b.linkedTransferId === a.id && b.type === 'TRANSFER_OUT' && a.type === 'TRANSFER_IN') return 1;

      const timeDiff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
      if (timeDiff !== 0) return timeDiff;

      const isAInflow = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(a.type) ? 0 : 1;
      const isBInflow = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(b.type) ? 0 : 1;
      return isAInflow - isBInflow;
    });

    // 3. Pools und Ergebnislisten initialisieren
    const pools: Record<string, AcquisitionPoolItem[]> = {};
    const pendingTransferLots = new Map<string, AcquisitionPoolItem[]>();
    const taxMatches: TaxMatch[] = [];
    const stakingAirdropIncomeList: StakingAirdropIncome[] = [];
    const errors: TaxCalculationResult['errors'] = [];

    const getPoolKey = (asset: string, exchange?: string): string => {
      const normAsset = normalizeAsset(asset);
      return fifoMode === 'wallet' ? `${normalizeWalletKey(exchange)}::${normAsset}` : normAsset;
    };

    const getPool = (asset: string, exchange?: string): AcquisitionPoolItem[] => {
      const key = getPoolKey(asset, exchange);
      if (!pools[key]) pools[key] = [];
      return pools[key];
    };

    const yearEndMs = Date.UTC(targetYear, 11, 31, 23, 59, 59, 999);
    const yearEndDayStart = Date.UTC(targetYear, 11, 31, 0, 0, 0, 0);

    // 4. Transaktionen bis einschließlich 31.12.<targetYear> chronologisch verarbeiten
    for (const tx of sortedTxs) {
      const txDate = new Date(tx.timestamp);
      if (isNaN(txDate.getTime())) continue;
      if (txDate.getTime() > yearEndMs) {
        // Transaktionen aus Folgejahren beeinflussen weder Steuerjahr noch Jahresendbestand
        continue;
      }

      const txYear = txDate.getUTCFullYear();
      const asset = normalizeAsset(tx.asset);

      // Staking / Airdrop (§ 22 Nr. 3 EStG)
      if (tx.type === 'STAKING' || tx.type === 'AIRDROP') {
        if (txYear === targetYear) {
          stakingAirdropIncomeList.push({
            txId: tx.id,
            timestamp: txDate,
            asset,
            amount: tx.amount,
            valueEur: tx.priceEur,
            type: tx.type,
          });
        }

        const pool = getPool(asset, tx.exchange);
        pool.push({
          id: tx.id,
          timestamp: txDate,
          amount: tx.amount,
          remainingAmount: tx.amount,
          priceEurPerUnit: tx.amount > 0 ? tx.priceEur / tx.amount : 0,
          feeEurPerUnit: tx.amount > 0 ? tx.feeEur / tx.amount : 0,
          exchange: tx.exchange,
          isStakingOrAirdrop: true,
        });
      }

      // BUY
      else if (tx.type === 'BUY') {
        const pool = getPool(asset, tx.exchange);
        pool.push({
          id: tx.id,
          timestamp: txDate,
          amount: tx.amount,
          remainingAmount: tx.amount,
          priceEurPerUnit: tx.amount > 0 ? tx.priceEur / tx.amount : 0,
          feeEurPerUnit: tx.amount > 0 ? tx.feeEur / tx.amount : 0,
          exchange: tx.exchange,
          isStakingOrAirdrop: false,
        });
      }

      // TRANSFER_IN (steuerneutral)
      else if (tx.type === 'TRANSFER_IN') {
        if (tx.linkedTransferId) {
          if (fifoMode === 'wallet') {
            const transferredLots = pendingTransferLots.get(tx.id);
            pendingTransferLots.delete(tx.id);
            if (transferredLots && transferredLots.length > 0) {
              const destPool = getPool(asset, tx.exchange);
              for (const lot of transferredLots) {
                destPool.push({
                  ...lot,
                  exchange: tx.exchange,
                });
              }
            }
          }
          // Im Global-Modus bleiben die Originallots unverändert im Gesamtpool
        } else {
          // Unverknüpfter Eingang (z.B. historischer Bestand / externes Wallet ohne Export)
          const pool = getPool(asset, tx.exchange);
          pool.push({
            id: tx.id,
            timestamp: txDate,
            amount: tx.amount,
            remainingAmount: tx.amount,
            priceEurPerUnit: tx.amount > 0 ? tx.priceEur / tx.amount : 0,
            feeEurPerUnit: tx.amount > 0 ? tx.feeEur / tx.amount : 0,
            exchange: tx.exchange,
            isStakingOrAirdrop: false,
          });
        }
      }

      // TRANSFER_OUT (steuerneutral)
      else if (tx.type === 'TRANSFER_OUT') {
        const pool = getPool(asset, tx.exchange);
        if (tx.linkedTransferId) {
          const linkedIn = txById.get(tx.linkedTransferId);
          const transferFee = linkedIn ? Math.max(0, tx.amount - linkedIn.amount) : 0;

          if (fifoMode === 'global') {
            // Originallots bleiben im globalen Pool; nur eine etwaige Netzwerk-Transfergebühr mindert den Bestand
            if (transferFee > 1e-9) {
              deductFifoFromPool(pool, transferFee);
            }
          } else {
            // Wallet-Modus: Lots aus Quell-Wallet entnehmen, Transfergebühr abziehen und Ziel-Wallet zuordnen
            const extracted = deductFifoFromPool(pool, tx.amount);
            if (transferFee > 1e-9 && extracted.length > 0) {
              let feeLeft = transferFee;
              while (feeLeft > 1e-9 && extracted.length > 0) {
                const last = extracted[extracted.length - 1];
                const reduce = Math.min(feeLeft, last.remainingAmount);
                last.remainingAmount -= reduce;
                last.amount = last.remainingAmount;
                feeLeft -= reduce;
                if (last.remainingAmount <= 1e-9) {
                  extracted.pop();
                }
              }
            }
            if (linkedIn) {
              pendingTransferLots.set(linkedIn.id, extracted);
            }
          }
        } else {
          // Unverknüpfter Ausgang: Bestand FIFO-konform steuerneutral reduzieren
          deductFifoFromPool(pool, tx.amount);
        }
      }

      // FEE (reiner Gebührenabfluss, steuerneutraler Bestandsabgang)
      else if (tx.type === 'FEE') {
        const pool = getPool(asset, tx.exchange);
        deductFifoFromPool(pool, tx.amount);
      }

      // SELL (§ 23 EStG)
      else if (tx.type === 'SELL') {
        const pool = getPool(asset, tx.exchange);
        let amountToMatch = tx.amount;
        const sellPricePerUnit = tx.amount > 0 ? tx.priceEur / tx.amount : 0;
        const sellFeePerUnit = tx.amount > 0 ? tx.feeEur / tx.amount : 0;

        while (amountToMatch > 1e-9 && pool.length > 0) {
          const buyLot = pool[0];

          if (buyLot.remainingAmount <= 1e-9) {
            pool.shift();
            continue;
          }

          const matchedAmount = Math.min(amountToMatch, buyLot.remainingAmount);

          if (txYear === targetYear) {
            const holdingMs = txDate.getTime() - buyLot.timestamp.getTime();
            const holdingDays = Math.max(0, Math.floor(holdingMs / (1000 * 60 * 60 * 24)));
            const isTaxable = isWithinOneYearHoldingPeriod(buyLot.timestamp, txDate);

            const acqCost = matchedAmount * buyLot.priceEurPerUnit + matchedAmount * buyLot.feeEurPerUnit;
            const sellProceeds = matchedAmount * sellPricePerUnit - matchedAmount * sellFeePerUnit;
            const gainLoss = sellProceeds - acqCost;

            taxMatches.push({
              sellTxId: tx.id,
              buyTxId: buyLot.id,
              asset,
              amount: matchedAmount,
              buyDate: buyLot.timestamp,
              sellDate: txDate,
              holdingDays,
              acquisitionCost: acqCost,
              sellingProceeds: sellProceeds,
              gainLoss,
              isTaxable,
              isError: false,
            });
          }

          buyLot.remainingAmount -= matchedAmount;
          amountToMatch -= matchedAmount;

          if (buyLot.remainingAmount <= 1e-9) {
            pool.shift();
          }
        }

        // Fehlende Anschaffungshistorie
        if (amountToMatch > 1e-9) {
          const isPartial = amountToMatch < tx.amount - 1e-9;
          const message = isPartial
            ? `Teilweise fehlende Anschaffungshistorie: Für ${amountToMatch.toFixed(6)} ${asset} der insgesamt ${tx.amount.toFixed(6)} ${asset} dieser Veräußerung wurden keine passenden Käufe gefunden.`
            : `Fehlende Anschaffungshistorie: ${amountToMatch.toFixed(6)} ${asset} wurden ohne passende Käufe veräußert.`;

          errors.push({
            txId: tx.id,
            asset,
            message,
            amount: amountToMatch,
            totalTxAmount: tx.amount,
            exchange: tx.exchange,
            timestamp: tx.timestamp,
          });

          if (txYear === targetYear) {
            const sellProceeds = amountToMatch * sellPricePerUnit - amountToMatch * sellFeePerUnit;

            taxMatches.push({
              sellTxId: tx.id,
              buyTxId: 'MISSING',
              asset,
              amount: amountToMatch,
              buyDate: null,
              sellDate: txDate,
              holdingDays: 0,
              acquisitionCost: 0,
              sellingProceeds: sellProceeds,
              gainLoss: sellProceeds,
              isTaxable: true,
              isError: true,
            });
          }
        }
      }
    }

    // 5. Jahresendbestände zum 31.12.<targetYear> (nach Asset aggregiert)
    const assetLotsMap = new Map<string, YearEndAssetBalance['lots']>();

    for (const [key, pool] of Object.entries(pools)) {
      const asset = fifoMode === 'wallet' ? key.split('::').slice(1).join('::') : key;
      const activePool = pool.filter((lot) => lot.remainingAmount > 1e-9 && lot.timestamp.getTime() <= yearEndMs);
      if (activePool.length === 0) continue;

      if (!assetLotsMap.has(asset)) assetLotsMap.set(asset, []);
      const targetLots = assetLotsMap.get(asset)!;

      for (const lot of activePool) {
        const lotAmount = lot.remainingAmount;
        const firstTaxFree = getFirstTaxFreeDate(lot.timestamp);
        const isTaxFree = yearEndDayStart >= firstTaxFree.getTime();
        const daysToTaxFree = isTaxFree
          ? 0
          : Math.max(1, Math.ceil((firstTaxFree.getTime() - yearEndDayStart) / (1000 * 60 * 60 * 24)));

        targetLots.push({
          buyDate: lot.timestamp,
          amount: lotAmount,
          acquisitionCostEur: lotAmount * lot.priceEurPerUnit + lotAmount * lot.feeEurPerUnit,
          daysToTaxFree,
          isTaxFree,
        });
      }
    }

    const yearEndBalances: YearEndAssetBalance[] = [];
    for (const [asset, lots] of assetLotsMap.entries()) {
      const totalAmount = lots.reduce((sum, l) => sum + l.amount, 0);
      if (totalAmount > 1e-9) {
        yearEndBalances.push({
          asset,
          amount: totalAmount,
          lots: lots.sort((a, b) => a.buyDate.getTime() - b.buyDate.getTime()),
        });
      }
    }
    yearEndBalances.sort((a, b) => a.asset.localeCompare(b.asset));

    // 6. Summen aggregieren
    let totalGrossTaxableGains = 0;
    let totalGrossTaxableLosses = 0;
    let totalTaxableGains = 0;
    let totalTaxFreeGains = 0;

    for (const match of taxMatches) {
      if (match.isTaxable) {
        totalTaxableGains += match.gainLoss;
        if (match.gainLoss > 0) {
          totalGrossTaxableGains += match.gainLoss;
        } else {
          totalGrossTaxableLosses += Math.abs(match.gainLoss);
        }
      } else {
        totalTaxFreeGains += match.gainLoss;
      }
    }

    let totalStakingIncome = 0;
    let totalAirdropIncome = 0;

    for (const inc of stakingAirdropIncomeList) {
      if (inc.type === 'STAKING') {
        totalStakingIncome += inc.valueEur;
      } else {
        totalAirdropIncome += inc.valueEur;
      }
    }

    return {
      year: targetYear,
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
      errors,
    };
  }
}
