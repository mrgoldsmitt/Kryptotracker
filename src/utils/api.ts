import type { Transaction } from './db';
import { appLogger, type AppLogEntry } from './appLogger';

export interface LivePriceEntry {
  symbol: string;
  eur: number;
  usd: number;
  change24h?: number;
  marketCap?: number;
  volume24h?: number;
  source?: string;
  timestamp?: number;
}

export interface PriceHistoryPoint {
  symbol: string;
  timestamp: number;
  priceEur: number;
  priceUsd: number;
  change24h?: number;
  marketCap?: number;
  volume24h?: number;
  source?: string;
}

export interface NetworkInfo {
  local_ip: string;
  port: number;
  lan_url: string;
  local_url: string;
  localhost_url: string;
  mdns_url: string;
  version: string;
}

export interface SavingsPlanStats {
  executionCount: number;
  totalInvestedEur: number;
  totalFeesEur: number;
  totalAssetAmount: number;
  avgBuyPriceEur: number;
  currentPriceEur: number;
  currentValueEur: number;
  pnlEur: number;
  pnlPercent: number;
  monthlyEquivalentEur: number;
  nextExecutionDate: string | null;
  upcomingDates: string[];
}

export interface SavingsPlan {
  id: string;
  name: string;
  asset: string;
  amount: number;
  currency: 'EUR' | 'USD' | 'CHF' | 'GBP';
  frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly';
  executionDay: number;
  startDate: string;
  endDate?: string | null;
  exchange: string;
  feePercent: number;
  feeFixed: number;
  active: boolean;
  autoRecordToLedger: boolean;
  lastExecutedAt?: string | null;
  createdAt?: string;
  stats?: SavingsPlanStats;
}

export interface SavingsExecution {
  id: string;
  planId: string;
  executedAt: string;
  fiatAmount: number;
  currency: string;
  fxRateToEur: number;
  eurAmount: number;
  feeEur: number;
  asset: string;
  assetPriceEur: number;
  assetAmount: number;
  txId?: string | null;
}

export interface ExchangeFieldMeta {
  key: string;
  label: string;
  placeholder: string;
  secret: boolean;
  multiline?: boolean;
}

export interface ExchangeApiInfo {
  id: string;
  name: string;
  exchangeLabel: string;
  apiAvailable: boolean;
  isFree: boolean;
  authType: 'hmac_key_secret' | 'api_key_only' | 'cdp_jwt';
  fields: ExchangeFieldMeta[];
  docsUrl: string;
  readonlyHint: string;
  configured: boolean;
  apiKeyMasked: string;
  hasSecret: boolean;
  extraSymbols?: string;
  lastSyncAt?: string | null;
  lastSyncAdded?: number | null;
  lastSyncTotal?: number | null;
  lastError?: string | null;
}

export interface CsvOnlyExchangeInfo {
  id: string;
  name: string;
  reason: string;
}

export interface ExchangeSyncResult {
  exchange: string;
  fetched: number;
  added: number;
  skippedDuplicates: number;
  lastSyncAt: string;
}

let _backendAvailableCache: boolean | null = null;

export async function isBackendAvailable(forceRecheck = false): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (_backendAvailableCache !== null && !forceRecheck) return _backendAvailableCache;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch('/api/health', { signal: controller.signal });
    clearTimeout(timer);
    _backendAvailableCache = res.ok;
  } catch {
    _backendAvailableCache = false;
  }
  return _backendAvailableCache;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  try {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
      ...init,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        if (err?.detail) msg = String(err.detail);
      } catch {
        // ignore
      }
      appLogger.error('BackendAPI', `${init?.method || 'GET'} ${url} fehlgeschlagen: ${msg}`);
      throw new Error(msg);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && !err.message.startsWith('HTTP ')) {
      appLogger.error('BackendAPI', `Netzwerkfehler bei ${init?.method || 'GET'} ${url}`, err.message);
    }
    throw err;
  }
}

export const BackendAPI = {
  getNetworkInfo: () => apiJson<NetworkInfo>('/api/network-info'),

  getTransactions: () => apiJson<{ transactions: Transaction[] }>('/api/transactions'),
  bulkUpsertTransactions: (transactions: Transaction[]) =>
    apiJson<{ saved: number }>('/api/transactions/bulk', {
      method: 'POST',
      body: JSON.stringify({ transactions }),
    }),
  deleteTransaction: (id: string) =>
    apiJson<{ deleted: boolean }>(`/api/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  clearTransactions: () => apiJson<{ cleared: boolean }>('/api/transactions', { method: 'DELETE' }),

  getSettings: () => apiJson<{ settings: Record<string, unknown> }>('/api/settings'),
  setSetting: (key: string, value: unknown) =>
    apiJson<{ status: string }>(`/api/settings/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),

  getLivePrices: () =>
    apiJson<{
      prices: Record<string, LivePriceEntry>;
      watchlist: string[];
      fxRates: Record<string, number>;
      lastUpdated: number | null;
      sources: string[];
    }>('/api/prices/live'),

  refreshPrices: (symbols?: string[]) =>
    apiJson<{
      prices: Record<string, LivePriceEntry>;
      fxRates: Record<string, number>;
      lastUpdated: number | null;
      sources: string[];
    }>('/api/prices/refresh', {
      method: 'POST',
      body: JSON.stringify(symbols ? { symbols } : {}),
    }),

  getPriceHistory: (symbol: string, range: string = '7d') =>
    apiJson<{ symbol: string; range: string; points: PriceHistoryPoint[] }>(
      `/api/prices/history/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}`
    ),

  backfillPriceHistory: (symbol: string, days: number = 365) =>
    apiJson<{ symbol: string; added: number; points: PriceHistoryPoint[] }>(
      `/api/prices/history/${encodeURIComponent(symbol)}/backfill?days=${days}`,
      { method: 'POST' }
    ),

  getPriceHistoryBatch: (symbols: string[], range: string = '7d') =>
    apiJson<{ range: string; histories: Record<string, PriceHistoryPoint[]> }>(
      '/api/prices/history/batch',
      {
        method: 'POST',
        body: JSON.stringify({ symbols, range }),
      }
    ),

  backfillPriceHistoryBatch: (symbols: string[], days: number = 365, range: string = '7d') =>
    apiJson<{ added: number; range: string; histories: Record<string, PriceHistoryPoint[]> }>(
      '/api/prices/history/backfill-batch',
      {
        method: 'POST',
        body: JSON.stringify({ symbols, days, range }),
      }
    ),

  setWatchlist: (watchlist: string[]) =>
    apiJson<{ watchlist: string[]; prices: Record<string, LivePriceEntry> }>('/api/watchlist', {
      method: 'PUT',
      body: JSON.stringify({ watchlist }),
    }),

  getSavingsPlans: () =>
    apiJson<{ plans: SavingsPlan[]; fxRates: Record<string, number> }>('/api/savings-plans'),

  createSavingsPlan: (plan: Omit<SavingsPlan, 'id' | 'stats' | 'createdAt' | 'lastExecutedAt'>) =>
    apiJson<{ plan: SavingsPlan }>('/api/savings-plans', {
      method: 'POST',
      body: JSON.stringify(plan),
    }),

  updateSavingsPlan: (id: string, plan: Omit<SavingsPlan, 'id' | 'stats' | 'createdAt' | 'lastExecutedAt'>) =>
    apiJson<{ plan: SavingsPlan }>(`/api/savings-plans/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(plan),
    }),

  deleteSavingsPlan: (id: string) =>
    apiJson<{ deleted: boolean }>(`/api/savings-plans/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  executeSavingsPlan: (id: string, priceEur?: number) =>
    apiJson<{ execution: SavingsExecution; plan: SavingsPlan | null }>(
      `/api/savings-plans/${encodeURIComponent(id)}/execute`,
      {
        method: 'POST',
        body: JSON.stringify(priceEur ? { priceEur } : {}),
      }
    ),

  getSavingsExecutions: (id: string) =>
    apiJson<{ executions: SavingsExecution[] }>(`/api/savings-plans/${encodeURIComponent(id)}/executions`),

  getLogs: (level: string = 'ALL', limit: number = 200) =>
    apiJson<{ entries: AppLogEntry[]; logFile: string | null; version: string }>(
      `/api/logs?level=${encodeURIComponent(level)}&limit=${limit}`
    ),

  clearLogs: () => apiJson<{ cleared: boolean }>('/api/logs', { method: 'DELETE' }),

  listExchanges: () =>
    apiJson<{ exchanges: ExchangeApiInfo[]; csvOnlyExchanges: CsvOnlyExchangeInfo[] }>('/api/exchanges'),

  saveExchangeConfig: (exchangeId: string, payload: Record<string, string>) =>
    apiJson<{ status: string; exchange: string }>(`/api/exchanges/${encodeURIComponent(exchangeId)}/config`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteExchangeConfig: (exchangeId: string) =>
    apiJson<{ status: string; exchange: string }>(`/api/exchanges/${encodeURIComponent(exchangeId)}/config`, {
      method: 'DELETE',
    }),

  testExchangeConnection: (exchangeId: string) =>
    apiJson<{ ok: boolean; message: string }>(`/api/exchanges/${encodeURIComponent(exchangeId)}/test`, {
      method: 'POST',
    }),

  syncExchange: (exchangeId: string) =>
    apiJson<ExchangeSyncResult>(`/api/exchanges/${encodeURIComponent(exchangeId)}/sync`, {
      method: 'POST',
    }),

  syncAllExchanges: () =>
    apiJson<{
      syncedExchanges: number;
      totalAdded: number;
      results: ExchangeSyncResult[];
      errors: { exchange: string; error: string }[];
    }>('/api/exchanges/sync-all', {
      method: 'POST',
    }),
};
