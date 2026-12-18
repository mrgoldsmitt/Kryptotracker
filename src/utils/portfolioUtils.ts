import type { PriceHistoryPoint } from './api';
import type { Transaction } from './db';
import { FIAT_CURRENCIES, FIFOEngine, type FifoMode } from './fifoEngine';
import type { CoinPrices } from './priceService';

export const DUST_THRESHOLD_EUR = 10;

export type PortfolioHistoryRange = '24h' | '7d' | '30d' | '90d' | '1y' | 'all';
export type PortfolioChartMode = 'value' | 'pnl';

const RANGE_SECONDS_MAP: Record<Exclude<PortfolioHistoryRange, 'all'>, number> = {
  '24h': 24 * 3600,
  '7d': 7 * 24 * 3600,
  '30d': 30 * 24 * 3600,
  '90d': 90 * 24 * 3600,
  '1y': 365 * 24 * 3600,
};

export interface PortfolioCoinExchangePosition {
  exchange: string;
  amount: number;
  valueEur: number;
}

export interface PortfolioCoinRow {
  symbol: string;
  amount: number;
  priceEur: number;
  priceUsd: number;
  change24h: number;
  change24hEur: number;
  valueEur: number;
  valueUsd: number;
  share: number;
  costBasisEur: number;
  avgBuyPriceEur: number;
  hasCostBasis: boolean;
  unrealizedPnlEur: number;
  unrealizedPnlPct: number;
  exchanges: string[];
  exchangePositions: PortfolioCoinExchangePosition[];
}

export interface PortfolioSnapshot {
  coins: PortfolioCoinRow[];
  totalEur: number;
  totalUsd: number;
  totalChange24hEur: number;
  totalChange24hPct: number;
  totalCostBasisEur: number;
  totalValueWithCostBasisEur: number;
  totalUnrealizedPnlEur: number;
  totalUnrealizedPnlPct: number;
}

export interface FilteredPortfolioCoins {
  visibleCoins: PortfolioCoinRow[];
  hiddenCoins: PortfolioCoinRow[];
  hiddenTotalEur: number;
}

export interface PortfolioHistoryPoint {
  timestamp: number;
  valueEur: number;
  valueUsd: number;
  costBasisEur: number;
  pnlEur: number;
  pnlPct: number;
}

export type PortfolioSortOption =
  | 'valueEur_desc'
  | 'valueEur_asc'
  | 'priceEur_desc'
  | 'priceEur_asc'
  | 'change24h_desc'
  | 'change24h_asc'
  | 'amount_desc'
  | 'amount_asc'
  | 'avgBuyPriceEur_desc'
  | 'avgBuyPriceEur_asc'
  | 'unrealizedPnlEur_desc'
  | 'unrealizedPnlEur_asc'
  | 'symbol_asc'
  | 'symbol_desc';

export interface PortfolioFilters {
  hideSmallBalances: boolean;
  minValueEur: number;
  hideUnknownPrices: boolean;
  searchQuery: string;
  selectedExchanges: string[];
  performance24h: 'all' | 'gainers' | 'losers';
  pnlFilter: 'all' | 'profit' | 'loss';
  sortBy: PortfolioSortOption;
}

export const PORTFOLIO_FILTERS_STORAGE_KEY = 'kryptotracker_portfolio_filters';

export const DEFAULT_PORTFOLIO_FILTERS: PortfolioFilters = {
  hideSmallBalances: true,
  minValueEur: DUST_THRESHOLD_EUR,
  hideUnknownPrices: false,
  searchQuery: '',
  selectedExchanges: [],
  performance24h: 'all',
  pnlFilter: 'all',
  sortBy: 'valueEur_desc',
};

export interface AppliedPortfolioFiltersResult {
  visibleCoins: PortfolioCoinRow[];
  hiddenCoins: PortfolioCoinRow[];
  hiddenTotalEur: number;
  hiddenByDustCount: number;
  hiddenByDustEur: number;
}

/**
 * Berechnet die aktuellen Bestände aller Coins aus der Transaktionsliste.
 * 
 * Regeln für Zu-/Abflüsse:
 * - Zufluss (+): BUY, TRANSFER_IN, STAKING, AIRDROP
 * - Abfluss (-): SELL, TRANSFER_OUT, FEE
 * 
 * Rundungsfehler und Kleinstmengen (Staub) unterhalb von 1e-8 werden ignoriert.
 */
export function calculateCurrentHoldings(transactions: Transaction[]): Record<string, number> {
  const holdings: Record<string, number> = {};

  // Sortierung chronologisch sicherstellen (Zuflüsse vor Abflüssen bei exakt gleicher Zeit)
  const sortedTxs = [...transactions].sort((a, b) => {
    const timeDiff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    if (timeDiff !== 0) return timeDiff;

    const isAInflow = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(a.type) ? 0 : 1;
    const isBInflow = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(b.type) ? 0 : 1;
    return isAInflow - isBInflow;
  });

  for (const tx of sortedTxs) {
    const asset = tx.asset.trim().toUpperCase();
    if (!asset) continue;

    if (!holdings[asset]) {
      holdings[asset] = 0;
    }

    if (tx.type === 'BUY' || tx.type === 'TRANSFER_IN' || tx.type === 'STAKING' || tx.type === 'AIRDROP') {
      holdings[asset] += tx.amount;
    } else if (tx.type === 'SELL' || tx.type === 'TRANSFER_OUT' || tx.type === 'FEE') {
      holdings[asset] -= tx.amount;
    }
  }

  // Bereinigung von Kleinstmengen (Staub), Fiat-Währungen und Rundungsfehlern nahe 0
  const activeHoldings: Record<string, number> = {};
  const fiatSet = new Set<string>(FIAT_CURRENCIES);
  for (const [asset, amount] of Object.entries(holdings)) {
    if (amount > 1e-8 && !fiatSet.has(asset)) {
      activeHoldings[asset] = amount;
    }
  }

  return activeHoldings;
}

/**
 * Berechnet die aktuellen Bestände aufgeteilt nach Börse/Wallet/Ledger.
 * Berücksichtigt alle Zu- und Abflüsse pro Börse/Wallet.
 */
export function calculateHoldingsByExchange(transactions: Transaction[]): Record<string, Record<string, number>> {
  const exchangeHoldings: Record<string, Record<string, number>> = {};

  // Sortierung chronologisch sicherstellen (Zuflüsse vor Abflüssen bei exakt gleicher Zeit)
  const sortedTxs = [...transactions].sort((a, b) => {
    const timeDiff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    if (timeDiff !== 0) return timeDiff;

    const isAInflow = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(a.type) ? 0 : 1;
    const isBInflow = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(b.type) ? 0 : 1;
    return isAInflow - isBInflow;
  });

  for (const tx of sortedTxs) {
    const asset = tx.asset.trim().toUpperCase();
    if (!asset) continue;

    const rawExchange = tx.exchange || 'Unbekannt';
    let exchange = rawExchange.trim();
    if (exchange.startsWith('Ledger Live')) {
      exchange = 'Ledger Live';
    }

    if (!exchangeHoldings[exchange]) {
      exchangeHoldings[exchange] = {};
    }

    if (!exchangeHoldings[exchange][asset]) {
      exchangeHoldings[exchange][asset] = 0;
    }

    if (tx.type === 'BUY' || tx.type === 'TRANSFER_IN' || tx.type === 'STAKING' || tx.type === 'AIRDROP') {
      exchangeHoldings[exchange][asset] += tx.amount;
    } else if (tx.type === 'SELL' || tx.type === 'TRANSFER_OUT' || tx.type === 'FEE') {
      exchangeHoldings[exchange][asset] -= tx.amount;
    }
  }

  // Staubbereinigung und Filterung von Fiat-Währungen pro Börse
  const activeExchangeHoldings: Record<string, Record<string, number>> = {};
  const fiatSet = new Set<string>(FIAT_CURRENCIES);
  for (const [exchange, assets] of Object.entries(exchangeHoldings)) {
    const activeAssets: Record<string, number> = {};
    for (const [asset, amount] of Object.entries(assets)) {
      if (amount > 1e-8 && !fiatSet.has(asset)) {
        activeAssets[asset] = amount;
      }
    }
    if (Object.keys(activeAssets).length > 0) {
      activeExchangeHoldings[exchange] = activeAssets;
    }
  }

  return activeExchangeHoldings;
}

/**
 * Erstellt einen vollständigen Portfolio-Snapshot (inkl. 24h-Performance, FIFO-Einstandswert & Börsen-Aufteilung).
 */
export function buildPortfolioSnapshot(
  transactions: Transaction[],
  holdings: Record<string, number>,
  prices: CoinPrices,
  fifoMode: FifoMode = 'global'
): PortfolioSnapshot {
  const symbols = Object.keys(holdings);
  if (symbols.length === 0) {
    return {
      coins: [],
      totalEur: 0,
      totalUsd: 0,
      totalChange24hEur: 0,
      totalChange24hPct: 0,
      totalCostBasisEur: 0,
      totalValueWithCostBasisEur: 0,
      totalUnrealizedPnlEur: 0,
      totalUnrealizedPnlPct: 0,
    };
  }

  // FIFO-Restbestände für aktuelle Einstandskosten berechnen
  const costBasisMap = new Map<string, number>();
  if (transactions.length > 0) {
    const fifoResult = FIFOEngine.calculateTax(transactions, new Date().getUTCFullYear() + 10, { fifoMode });
    for (const bal of fifoResult.yearEndBalances) {
      const totalCost = bal.lots.reduce((sum, lot) => sum + lot.acquisitionCostEur, 0);
      costBasisMap.set(bal.asset, totalCost);
    }
  }

  // Aufteilung nach Börsen / Wallets
  const byExchange = calculateHoldingsByExchange(transactions);
  const exchangesBySymbol = new Map<string, PortfolioCoinExchangePosition[]>();
  for (const [exchangeName, assets] of Object.entries(byExchange)) {
    for (const [sym, amt] of Object.entries(assets)) {
      const pEur = prices[sym]?.eur ?? 0;
      const list = exchangesBySymbol.get(sym) || [];
      list.push({ exchange: exchangeName, amount: amt, valueEur: amt * pEur });
      exchangesBySymbol.set(sym, list);
    }
  }

  let totalEur = 0;
  let totalUsd = 0;
  let totalPrev24hEur = 0;
  let totalCostBasisEur = 0;
  let totalValueWithCostBasisEur = 0;

  const rawRows: Omit<PortfolioCoinRow, 'share'>[] = symbols.map((symbol) => {
    const amount = holdings[symbol] || 0;
    const priceEntry = prices[symbol];
    const priceEur = priceEntry?.eur ?? 0;
    const priceUsd = priceEntry?.usd ?? 0;
    const change24h = priceEntry?.change24h ?? 0;

    const valueEur = amount * priceEur;
    const valueUsd = amount * priceUsd;
    const prev24hEur = change24h > -99.9 && valueEur > 0 ? valueEur / (1 + change24h / 100) : valueEur;
    const change24hEur = valueEur - prev24hEur;

    const costBasisEur = costBasisMap.get(symbol) ?? 0;
    const hasCostBasis = costBasisEur > 0;
    const avgBuyPriceEur = hasCostBasis && amount > 0 ? costBasisEur / amount : 0;
    const unrealizedPnlEur = hasCostBasis ? valueEur - costBasisEur : 0;
    const unrealizedPnlPct = hasCostBasis ? (unrealizedPnlEur / costBasisEur) * 100 : 0;

    totalEur += valueEur;
    totalUsd += valueUsd;
    totalPrev24hEur += prev24hEur;
    if (hasCostBasis && priceEur > 0) {
      totalCostBasisEur += costBasisEur;
      totalValueWithCostBasisEur += valueEur;
    }

    const exchangePositions = (exchangesBySymbol.get(symbol) || []).sort((a, b) => b.valueEur - a.valueEur);

    return {
      symbol,
      amount,
      priceEur,
      priceUsd,
      change24h,
      change24hEur,
      valueEur,
      valueUsd,
      costBasisEur,
      avgBuyPriceEur,
      hasCostBasis,
      unrealizedPnlEur,
      unrealizedPnlPct,
      exchanges: exchangePositions.map((ep) => ep.exchange),
      exchangePositions,
    };
  });

  const coins: PortfolioCoinRow[] = rawRows
    .map((row) => ({
      ...row,
      share: totalEur > 0 ? (row.valueEur / totalEur) * 100 : 0,
    }))
    .sort((a, b) => b.valueEur - a.valueEur);

  const totalChange24hEur = totalEur - totalPrev24hEur;
  const totalChange24hPct = totalPrev24hEur > 0 ? (totalChange24hEur / totalPrev24hEur) * 100 : 0;
  const totalUnrealizedPnlEur = totalValueWithCostBasisEur - totalCostBasisEur;
  const totalUnrealizedPnlPct = totalCostBasisEur > 0 ? (totalUnrealizedPnlEur / totalCostBasisEur) * 100 : 0;

  return {
    coins,
    totalEur,
    totalUsd,
    totalChange24hEur,
    totalChange24hPct,
    totalCostBasisEur,
    totalValueWithCostBasisEur,
    totalUnrealizedPnlEur,
    totalUnrealizedPnlPct,
  };
}

/**
 * Filtert Portfolio-Coins nach einem Mindestwert in EUR (Standard: 10 €), um Kleinstbestände auszublenden.
 */
export function filterPortfolioCoins(
  coins: PortfolioCoinRow[],
  minValueEur: number = DUST_THRESHOLD_EUR
): FilteredPortfolioCoins {
  const visibleCoins: PortfolioCoinRow[] = [];
  const hiddenCoins: PortfolioCoinRow[] = [];
  let hiddenTotalEur = 0;

  for (const coin of coins) {
    if (coin.valueEur >= minValueEur) {
      visibleCoins.push(coin);
    } else {
      hiddenCoins.push(coin);
      hiddenTotalEur += coin.valueEur;
    }
  }

  return { visibleCoins, hiddenCoins, hiddenTotalEur };
}

export function loadSavedPortfolioFilters(): PortfolioFilters {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_PORTFOLIO_FILTERS };
  try {
    const raw = localStorage.getItem(PORTFOLIO_FILTERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PortfolioFilters>;
      return {
        ...DEFAULT_PORTFOLIO_FILTERS,
        ...parsed,
        minValueEur:
          typeof parsed.minValueEur === 'number' && Number.isFinite(parsed.minValueEur) && parsed.minValueEur >= 0
            ? parsed.minValueEur
            : DEFAULT_PORTFOLIO_FILTERS.minValueEur,
        selectedExchanges: Array.isArray(parsed.selectedExchanges) ? parsed.selectedExchanges : [],
      };
    }
    const legacyHide = localStorage.getItem('kryptotracker_hide_under_10_eur');
    if (legacyHide === 'false') {
      return { ...DEFAULT_PORTFOLIO_FILTERS, hideSmallBalances: false };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_PORTFOLIO_FILTERS };
}

export function savePortfolioFilters(filters: PortfolioFilters): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PORTFOLIO_FILTERS_STORAGE_KEY, JSON.stringify(filters));
  } catch {
    // ignore storage errors
  }
}

export function countActiveCustomFilters(filters: PortfolioFilters): number {
  let count = 0;
  if (filters.hideSmallBalances) count++;
  if (filters.hideUnknownPrices) count++;
  if (filters.searchQuery.trim() !== '') count++;
  if (filters.selectedExchanges.length > 0) count++;
  if (filters.performance24h !== 'all') count++;
  if (filters.pnlFilter !== 'all') count++;
  return count;
}

export function isDefaultPortfolioFilters(filters: PortfolioFilters): boolean {
  return (
    filters.hideSmallBalances === DEFAULT_PORTFOLIO_FILTERS.hideSmallBalances &&
    filters.minValueEur === DEFAULT_PORTFOLIO_FILTERS.minValueEur &&
    filters.hideUnknownPrices === DEFAULT_PORTFOLIO_FILTERS.hideUnknownPrices &&
    filters.searchQuery.trim() === '' &&
    filters.selectedExchanges.length === 0 &&
    filters.performance24h === DEFAULT_PORTFOLIO_FILTERS.performance24h &&
    filters.pnlFilter === DEFAULT_PORTFOLIO_FILTERS.pnlFilter &&
    filters.sortBy === DEFAULT_PORTFOLIO_FILTERS.sortBy
  );
}

/**
 * Wendet alle benutzerdefinierten Filter (Mindestwert, Börsen, Suche, Performance, GuV) und die Sortierung an.
 */
export function applyPortfolioFilters(
  coins: PortfolioCoinRow[],
  filters: PortfolioFilters,
  skipPriceBasedFilters = false
): AppliedPortfolioFiltersResult {
  const query = filters.searchQuery.trim().toUpperCase();
  const exchangeSet = new Set(filters.selectedExchanges);
  const threshold = Math.max(0, filters.minValueEur);

  const visibleCoins: PortfolioCoinRow[] = [];
  const hiddenCoins: PortfolioCoinRow[] = [];
  let hiddenTotalEur = 0;
  let hiddenByDustCount = 0;
  let hiddenByDustEur = 0;

  for (const coin of coins) {
    let keep = true;
    let hiddenOnlyByDust = false;

    if (query) {
      const matchesSymbol = coin.symbol.includes(query);
      const matchesExchange = coin.exchanges.some((ex) => ex.toUpperCase().includes(query));
      if (!matchesSymbol && !matchesExchange) {
        keep = false;
      }
    }

    if (keep && exchangeSet.size > 0) {
      const hasExchange = coin.exchanges.some((ex) => exchangeSet.has(ex));
      if (!hasExchange) keep = false;
    }

    if (keep && !skipPriceBasedFilters) {
      if (filters.hideUnknownPrices && coin.priceEur === 0) {
        keep = false;
      } else if (filters.hideSmallBalances && coin.valueEur < threshold) {
        keep = false;
        hiddenOnlyByDust = true;
      } else if (filters.performance24h === 'gainers' && (coin.priceEur === 0 || coin.change24h <= 0)) {
        keep = false;
      } else if (filters.performance24h === 'losers' && (coin.priceEur === 0 || coin.change24h >= 0)) {
        keep = false;
      } else if (filters.pnlFilter === 'profit' && (!coin.hasCostBasis || coin.priceEur === 0 || coin.unrealizedPnlEur <= 0)) {
        keep = false;
      } else if (filters.pnlFilter === 'loss' && (!coin.hasCostBasis || coin.priceEur === 0 || coin.unrealizedPnlEur >= 0)) {
        keep = false;
      }
    }

    if (keep) {
      visibleCoins.push(coin);
    } else {
      hiddenCoins.push(coin);
      hiddenTotalEur += coin.valueEur;
      if (hiddenOnlyByDust) {
        hiddenByDustCount++;
        hiddenByDustEur += coin.valueEur;
      }
    }
  }

  const collator = new Intl.Collator('de-DE', { numeric: true, sensitivity: 'base' });
  const [sortField, sortDir] = filters.sortBy.split('_') as [
    'valueEur' | 'priceEur' | 'change24h' | 'amount' | 'avgBuyPriceEur' | 'unrealizedPnlEur' | 'symbol',
    'asc' | 'desc',
  ];
  const dir = sortDir === 'asc' ? 1 : -1;

  visibleCoins.sort((a, b) => {
    if (sortField === 'symbol') {
      return dir * collator.compare(a.symbol, b.symbol);
    }
    return dir * (a[sortField] - b[sortField]);
  });

  return {
    visibleCoins,
    hiddenCoins,
    hiddenTotalEur,
    hiddenByDustCount,
    hiddenByDustEur,
  };
}

function lookupHistoryPriceAt(
  pts: PriceHistoryPoint[] | undefined,
  ts: number,
  livePrice: { eur: number; usd: number } | undefined,
  isLivePoint: boolean
): { eur: number; usd: number } {
  if (isLivePoint && livePrice && livePrice.eur > 0) {
    return { eur: livePrice.eur, usd: livePrice.usd };
  }
  if (!pts || pts.length === 0) {
    if (livePrice && livePrice.eur > 0) {
      return { eur: livePrice.eur, usd: livePrice.usd };
    }
    return { eur: 0, usd: 0 };
  }
  if (ts < pts[0].timestamp) {
    if (pts[0].timestamp - ts <= 86400) {
      return { eur: pts[0].priceEur, usd: pts[0].priceUsd };
    }
    return { eur: 0, usd: 0 };
  }

  // Binary search for largest index with pts[mid].timestamp <= ts
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid].timestamp <= ts) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return { eur: pts[lo].priceEur, usd: pts[lo].priceUsd };
}

const WEEK_SECONDS = 7 * 86400;
const MONDAY_EPOCH_OFFSET_SEC = 4 * 86400; // 1970-01-05 00:00:00 UTC was a Monday

function downsampleTimestampsByTime(timestamps: number[], maxPoints: number): number[] {
  if (timestamps.length <= maxPoints || maxPoints < 2) {
    return timestamps;
  }
  const minTs = timestamps[0];
  const maxTs = timestamps[timestamps.length - 1];
  const span = maxTs - minTs;
  if (span <= 0) {
    return timestamps.slice(-maxPoints);
  }
  const bucketSec = span / (maxPoints - 1);
  const sampled: number[] = [timestamps[0]];
  let lastBucket = 0;

  for (let i = 1; i < timestamps.length - 1; i++) {
    const ts = timestamps[i];
    const bucket = Math.floor((ts - minTs) / bucketSec);
    if (bucket !== lastBucket) {
      sampled.push(ts);
      lastBucket = bucket;
    } else if (lastBucket > 0) {
      sampled[sampled.length - 1] = ts;
    }
  }

  const last = timestamps[timestamps.length - 1];
  if (sampled[sampled.length - 1] !== last) {
    sampled.push(last);
  }
  return sampled;
}

function buildWeeklyTimeline(startSec: number, endSec: number): number[] {
  const weekStart =
    Math.floor((startSec - MONDAY_EPOCH_OFFSET_SEC) / WEEK_SECONDS) * WEEK_SECONDS + MONDAY_EPOCH_OFFSET_SEC;
  const firstMonday = weekStart < startSec ? weekStart + WEEK_SECONDS : weekStart;

  const timeline: number[] = [];
  if (firstMonday - startSec >= 86400) {
    timeline.push(startSec);
  }
  for (let ts = firstMonday; ts < endSec - 3600; ts += WEEK_SECONDS) {
    timeline.push(ts);
  }
  if (timeline.length === 0 || endSec - timeline[timeline.length - 1] > 60) {
    timeline.push(endSec);
  } else {
    timeline[timeline.length - 1] = endSec;
  }
  return timeline;
}

export function getIsoWeekInfo(tsSec: number): { week: number; year: number } {
  const d = new Date(tsSec * 1000);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { week, year: utc.getUTCFullYear() };
}

export function formatPortfolioAxisTick(
  tsSec: number,
  range: PortfolioHistoryRange,
  spanSec = 0
): string {
  const d = new Date(tsSec * 1000);
  if (range === '24h') {
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }
  if (range === 'all' && spanSec >= 21 * 86400) {
    const { week, year } = getIsoWeekInfo(tsSec);
    return `KW ${String(week).padStart(2, '0')}/${String(year).slice(-2)}`;
  }
  if (range === '1y' || range === 'all') {
    return d.toLocaleDateString('de-DE', { month: '2-digit', year: '2-digit' });
  }
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
}

export function formatPortfolioPointTimestamp(
  tsSec: number,
  range: PortfolioHistoryRange,
  spanSec = 0
): string {
  const d = new Date(tsSec * 1000);
  if (range === 'all' && spanSec >= 21 * 86400) {
    const { week, year } = getIsoWeekInfo(tsSec);
    const dateStr = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return `KW ${String(week).padStart(2, '0')}/${year} · ${dateStr}`;
  }
  return d.toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface ChartGeometryPoint<T extends { timestamp: number; valueEur: number }> {
  x: number;
  y: number;
  pt: T;
}

export interface ChartGeometry<T extends { timestamp: number; valueEur: number }> {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  coords: ChartGeometryPoint<T>[];
  linePath: string;
  areaPath: string;
  min: number;
  max: number;
  minTs: number;
  maxTs: number;
  timeSpan: number;
  yTicks: { y: number; value: number }[];
  xTicks: { x: number; ts: number }[];
  zeroY: number | null;
}

export function formatCompactEurTick(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1000) {
    return `${(val / 1000).toFixed(1)}k €`;
  }
  return `${val.toFixed(0)} €`;
}

export function buildPortfolioChartGeometry<T extends { timestamp: number; valueEur: number }>(
  points: T[],
  width = 820,
  height = 220,
  padLeft = 64,
  padRight = 14,
  padTop = 14,
  padBottom = 26,
  valueSelector: (pt: T) => number = (pt) => pt.valueEur
): ChartGeometry<T> | null {
  if (points.length < 2) return null;
  const vals = points.map(valueSelector);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || Math.max(Math.abs(min) * 0.02, 1);
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);

  const minTs = points[0].timestamp;
  const maxTs = points[points.length - 1].timestamp;
  const timeSpan = maxTs - minTs || 1;

  const coords = points.map((pt) => ({
    x: padLeft + ((pt.timestamp - minTs) / timeSpan) * plotW,
    y: padTop + plotH - ((valueSelector(pt) - min) / span) * plotH,
    pt,
  }));

  const zeroY = min < 0 && max > 0 ? padTop + plotH - ((0 - min) / span) * plotH : null;

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const baselineY = (zeroY !== null ? zeroY : padTop + plotH).toFixed(1);
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY} L ${coords[0].x.toFixed(1)} ${baselineY} Z`;

  const yTicks = [0, 0.5, 1].map((ratio) => ({
    y: padTop + plotH - ratio * plotH,
    value: min + ratio * span,
  }));

  const xTickCount = Math.min(width < 440 ? 4 : 5, coords.length);
  const xTicks = Array.from({ length: xTickCount }, (_, i) => {
    const ratio = xTickCount === 1 ? 0 : i / (xTickCount - 1);
    return {
      x: padLeft + ratio * plotW,
      ts: Math.round(minTs + ratio * timeSpan),
    };
  });

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    coords,
    linePath,
    areaPath,
    min,
    max,
    minTs,
    maxTs,
    timeSpan,
    yTicks,
    xTicks,
    zeroY,
  };
}

export function getSvgXFromPointerEvent(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
  viewBoxWidth: number,
  viewBoxHeight: number
): number {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm) {
    try {
      const inv = ctm.inverse();
      return clientX * inv.a + clientY * inv.c + inv.e;
    } catch {
      // Fallback below if matrix cannot be inverted
    }
  }
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const scale = Math.min(rect.width / viewBoxWidth, rect.height / viewBoxHeight);
  const renderedWidth = viewBoxWidth * scale;
  const offsetX = (rect.width - renderedWidth) / 2;
  return (clientX - rect.left - offsetX) / scale;
}

export function getHistoryBackfillConfig(range: PortfolioHistoryRange, nowSec?: number): {
  daysForRange: number;
  resolutionKey: string;
  minRequiredTs: number;
} {
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  const daysForRange = range === '24h' || range === '7d' ? 7 : range === 'all' ? 2000 : 365;
  const resolutionKey =
    range === '24h' || range === '7d' ? 'hourly' : range === 'all' ? 'daily2000' : 'daily365';
  const minOffsetMap: Record<PortfolioHistoryRange, number> = {
    '24h': 18 * 3600,
    '7d': 5 * 86400,
    '30d': 24 * 86400,
    '90d': 75 * 86400,
    '1y': 300 * 86400,
    all: 400 * 86400,
  };
  return {
    daysForRange,
    resolutionKey,
    minRequiredTs: now - minOffsetMap[range],
  };
}

export function findNearestChartPointIndex(coords: { x: number }[], svgX: number): number {
  if (coords.length === 0) return 0;
  let lo = 0;
  let hi = coords.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (coords[mid].x < svgX) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0 && Math.abs(coords[lo - 1].x - svgX) <= Math.abs(coords[lo].x - svgX)) {
    return lo - 1;
  }
  return lo;
}

/**
 * Berechnet den historischen Verlauf des Gesamtwerts des eigenen Portfolios
 * (Bestand zum Zeitpunkt t * Kurs zum Zeitpunkt t) über einen Zeitraum.
 */
export function buildPortfolioHistorySeries(
  transactions: Transaction[],
  priceHistories: Record<string, PriceHistoryPoint[]>,
  livePrices: CoinPrices,
  range: PortfolioHistoryRange,
  nowSec?: number
): PortfolioHistoryPoint[] {
  const now = nowSec ?? Math.floor(Date.now() / 1000);
  const fiatSet = new Set<string>(FIAT_CURRENCIES);

  // Historien sortiert sicherstellen
  const sortedHistories: Record<string, PriceHistoryPoint[]> = {};
  let earliestHistTs = Infinity;
  for (const [sym, pts] of Object.entries(priceHistories)) {
    if (!pts || pts.length === 0) continue;
    const sorted = [...pts].sort((a, b) => a.timestamp - b.timestamp);
    sortedHistories[sym] = sorted;
    if (sorted[0].timestamp < earliestHistTs) {
      earliestHistTs = sorted[0].timestamp;
    }
  }

  // Interne Transfers paaren (ohne Input-Mutation), damit FIFO-Einstandskosten erhalten bleiben
  const nonFiatTxs = transactions.filter((tx) => {
    const asset = tx.asset.trim().toUpperCase();
    return asset && !fiatSet.has(asset);
  });
  const pairedTxs = FIFOEngine.pairTransfers(nonFiatTxs);
  const pairedById = new Map<string, Transaction>(pairedTxs.map((tx) => [tx.id, tx]));

  // Transaktionen chronologisch aufbereiten
  const sortedTxs = pairedTxs
    .map((tx) => ({
      tx,
      asset: tx.asset.trim().toUpperCase(),
      tsSec: Math.floor(new Date(tx.timestamp).getTime() / 1000),
    }))
    .filter((item) => item.asset && !fiatSet.has(item.asset) && Number.isFinite(item.tsSec))
    .sort((a, b) => {
      if (a.tx.linkedTransferId === b.tx.id && a.tx.type === 'TRANSFER_OUT' && b.tx.type === 'TRANSFER_IN') return -1;
      if (b.tx.linkedTransferId === a.tx.id && b.tx.type === 'TRANSFER_OUT' && a.tx.type === 'TRANSFER_IN') return 1;
      if (a.tsSec !== b.tsSec) return a.tsSec - b.tsSec;
      const isAIn = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(a.tx.type) ? 0 : 1;
      const isBIn = ['BUY', 'TRANSFER_IN', 'STAKING', 'AIRDROP'].includes(b.tx.type) ? 0 : 1;
      return isAIn - isBIn;
    });

  const firstTxTs = sortedTxs.length > 0 ? Math.min(now, sortedTxs[0].tsSec) : null;
  const startSec =
    range === 'all'
      ? Number.isFinite(earliestHistTs)
        ? firstTxTs !== null
          ? Math.max(earliestHistTs, firstTxTs - WEEK_SECONDS)
          : earliestHistTs
        : now - 365 * 86400
      : now - RANGE_SECONDS_MAP[range];

  // Eindeutige Zeitstempel aus den verfügbaren Preispunkten sammeln
  const tsSet = new Set<number>();
  for (const pts of Object.values(sortedHistories)) {
    for (const pt of pts) {
      if (pt.timestamp >= startSec && pt.timestamp <= now) {
        tsSet.add(pt.timestamp);
      }
    }
  }

  const rawTimeline = Array.from(tsSet).sort((a, b) => a - b);
  if (rawTimeline.length === 0) {
    return [];
  }

  const MAX_POINTS = 160;
  let timeline: number[];
  const effectiveStart = Math.max(startSec, rawTimeline[0]);
  if (range === 'all' && now - effectiveStart >= 21 * 86400) {
    // Große Gesamtansicht als echte Wochenskala aufbauen
    timeline = buildWeeklyTimeline(effectiveStart, now);
  } else {
    timeline = downsampleTimestampsByTime(rawTimeline, MAX_POINTS);
    if (now - timeline[timeline.length - 1] > 60) {
      timeline.push(now);
    } else {
      timeline[timeline.length - 1] = now;
    }
  }

  const runningHoldings: Record<string, number> = {};
  const lotsByAsset: Record<string, { remainingAmount: number; unitCostEur: number }[]> = {};
  const consumeFifoLots = (asset: string, amountToConsume: number) => {
    let rem = amountToConsume;
    const queue = lotsByAsset[asset];
    if (!queue) return;
    while (rem > 1e-12 && queue.length > 0) {
      const head = queue[0];
      if (head.remainingAmount <= rem + 1e-12) {
        rem -= head.remainingAmount;
        queue.shift();
      } else {
        head.remainingAmount -= rem;
        rem = 0;
      }
    }
  };

  let txIdx = 0;
  const result: PortfolioHistoryPoint[] = [];

  for (let i = 0; i < timeline.length; i++) {
    const t = timeline[i];
    const isLivePoint = i === timeline.length - 1;

    while (txIdx < sortedTxs.length && sortedTxs[txIdx].tsSec <= t) {
      const { tx, asset } = sortedTxs[txIdx];
      if (!runningHoldings[asset]) runningHoldings[asset] = 0;
      if (!lotsByAsset[asset]) lotsByAsset[asset] = [];

      if (tx.type === 'BUY' || tx.type === 'STAKING' || tx.type === 'AIRDROP') {
        runningHoldings[asset] += tx.amount;
        const unitCostEur = tx.amount > 0 ? (tx.priceEur + (tx.feeEur || 0)) / tx.amount : 0;
        if (tx.amount > 1e-12) {
          lotsByAsset[asset].push({ remainingAmount: tx.amount, unitCostEur });
        }
      } else if (tx.type === 'TRANSFER_IN') {
        runningHoldings[asset] += tx.amount;
        const hasPairedOut = Boolean(tx.linkedTransferId && pairedById.has(tx.linkedTransferId));
        if (!hasPairedOut && tx.amount > 1e-12) {
          const unitCostEur = tx.amount > 0 ? (tx.priceEur + (tx.feeEur || 0)) / tx.amount : 0;
          lotsByAsset[asset].push({ remainingAmount: tx.amount, unitCostEur });
        }
      } else if (tx.type === 'SELL' || tx.type === 'FEE') {
        runningHoldings[asset] -= tx.amount;
        consumeFifoLots(asset, tx.amount);
      } else if (tx.type === 'TRANSFER_OUT') {
        runningHoldings[asset] -= tx.amount;
        const pairedIn = tx.linkedTransferId ? pairedById.get(tx.linkedTransferId) : undefined;
        if (pairedIn) {
          const feeDiff = Math.max(0, tx.amount - pairedIn.amount);
          if (feeDiff > 1e-12) {
            consumeFifoLots(asset, feeDiff);
          }
        } else {
          consumeFifoLots(asset, tx.amount);
        }
      }
      txIdx++;
    }

    let valueEur = 0;
    let valueUsd = 0;
    let costBasisEur = 0;

    for (const [asset, amt] of Object.entries(runningHoldings)) {
      if (amt <= 1e-8) continue;
      const p = lookupHistoryPriceAt(sortedHistories[asset], t, livePrices[asset], isLivePoint);
      valueEur += amt * p.eur;
      valueUsd += amt * p.usd;
      const lots = lotsByAsset[asset];
      if (lots && lots.length > 0) {
        for (const lot of lots) {
          costBasisEur += lot.remainingAmount * lot.unitCostEur;
        }
      }
    }

    const pnlEur = valueEur - costBasisEur;
    const pnlPct = costBasisEur > 0 ? (pnlEur / costBasisEur) * 100 : 0;

    result.push({ timestamp: t, valueEur, valueUsd, costBasisEur, pnlEur, pnlPct });
  }

  return result;
}
