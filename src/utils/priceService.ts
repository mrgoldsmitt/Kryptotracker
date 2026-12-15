import { BackendAPI, isBackendAvailable, type PriceHistoryPoint } from './api';

export interface CoinPrices {
  [symbol: string]: {
    eur: number;
    usd: number;
    change24h?: number;
    source?: string;
  };
}

const COINGECKO_ID_MAP: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  SUI: 'sui',
  ADA: 'cardano',
  DOT: 'polkadot',
  XRP: 'ripple',
  DOGE: 'dogecoin',
  AVAX: 'avalanche-2',
  LINK: 'chainlink',
  MATIC: 'polygon-ecosystem-token',
  POL: 'polygon-ecosystem-token',
  ATOM: 'cosmos',
  LTC: 'litecoin',
  UNI: 'uniswap',
  ALGO: 'algorand',
  XLM: 'stellar',
  VET: 'vechain',
  FIL: 'filecoin',
  ICP: 'internet-computer',
  NEAR: 'near',
  HBAR: 'hedera-hashgraph',
};

/**
 * Ruft die aktuellen Kurse (in EUR und USD) für eine Liste von Coin-Symbolen ab.
 * Nutzt primär den lokalen Kryptotracker-LAN-Server (FreeCryptoAPI, Binance, CryptoCompare, CoinGecko)
 * und fällt im reinen Browser-Modus direkt auf die öffentlichen APIs zurück.
 */
export async function fetchCurrentPrices(symbols: string[]): Promise<CoinPrices> {
  const cleanSymbols = symbols.map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (cleanSymbols.length === 0) return {};

  if (await isBackendAvailable()) {
    try {
      const live = await BackendAPI.getLivePrices();
      const missing = cleanSymbols.filter((s) => !live.prices[s] || live.prices[s].eur === 0);
      const sourcePrices = missing.length > 0 ? (await BackendAPI.refreshPrices(missing)).prices : live.prices;
      const out: CoinPrices = {};
      for (const sym of cleanSymbols) {
        const entry = sourcePrices[sym];
        out[sym] = entry
          ? { eur: entry.eur, usd: entry.usd, change24h: entry.change24h, source: entry.source }
          : { eur: 0, usd: 0 };
      }
      return out;
    } catch (err) {
      console.warn('Backend-Preissuche fehlgeschlagen, nutze direkten Fallback...', err);
    }
  }

  try {
    return await fetchFromCryptoCompare(cleanSymbols);
  } catch (err) {
    console.warn('CryptoCompare-Preissuche fehlgeschlagen, starte Fallback auf CoinGecko...', err);
    try {
      return await fetchFromCoinGecko(cleanSymbols);
    } catch (fallbackErr) {
      console.error('Beide Preis-APIs sind fehlgeschlagen:', fallbackErr);
      throw new Error('Kurse konnten nicht geladen werden. Bitte prüfen Sie Ihre Internetverbindung.');
    }
  }
}

async function fetchFromCryptoCompare(symbols: string[]): Promise<CoinPrices> {
  const symbolsParam = symbols.join(',');
  const url = `https://min-api.cryptocompare.com/data/pricemulti?fsyms=${symbolsParam}&tsyms=EUR,USD`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`CryptoCompare lieferte HTTP-Status ${response.status}`);
  }
  const data = await response.json();
  if (data.Response === 'Error') {
    throw new Error(data.Message || 'Fehlerhafte Antwort von CryptoCompare');
  }
  const prices: CoinPrices = {};
  for (const symbol of symbols) {
    if (data[symbol]) {
      prices[symbol] = {
        eur: data[symbol].EUR ?? 0,
        usd: data[symbol].USD ?? 0,
        source: 'CryptoCompare',
      };
    } else {
      prices[symbol] = { eur: 0, usd: 0 };
    }
  }
  return prices;
}

async function fetchFromCoinGecko(symbols: string[]): Promise<CoinPrices> {
  const mappedInfo = symbols
    .map((symbol) => ({ symbol, id: COINGECKO_ID_MAP[symbol] }))
    .filter((item) => !!item.id);

  if (mappedInfo.length === 0) {
    throw new Error('Keine bekannten CoinGecko-Mappings für diese Symbole vorhanden.');
  }

  const idsParam = mappedInfo.map((item) => item.id).join(',');
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${idsParam}&vs_currencies=eur,usd`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`CoinGecko lieferte HTTP-Status ${response.status}`);
  }
  const data = await response.json();
  const prices: CoinPrices = {};
  for (const symbol of symbols) {
    const cgId = COINGECKO_ID_MAP[symbol];
    if (cgId && data[cgId]) {
      prices[symbol] = {
        eur: data[cgId].eur ?? 0,
        usd: data[cgId].usd ?? 0,
        source: 'CoinGecko',
      };
    } else {
      prices[symbol] = { eur: 0, usd: 0 };
    }
  }
  return prices;
}

/**
 * Fallback für historische Kursdaten im reinen Browser-Modus ohne lokalen Backend-Server.
 */
export async function fetchHistoricalPricesFallback(
  symbols: string[],
  range: string
): Promise<Record<string, PriceHistoryPoint[]>> {
  const endpoint = range === '24h' || range === '7d' ? 'histohour' : 'histoday';
  const limit = range === '24h' ? 24 : range === '7d' ? 168 : range === '30d' ? 30 : range === '90d' ? 90 : range === '1y' ? 365 : 2000;
  const result: Record<string, PriceHistoryPoint[]> = {};

  await Promise.all(
    symbols.map(async (rawSym) => {
      const sym = rawSym.trim().toUpperCase();
      try {
        const res = await fetch(
          `https://min-api.cryptocompare.com/data/v2/${endpoint}?fsym=${encodeURIComponent(sym)}&tsym=EUR&limit=${limit}`
        );
        if (!res.ok) return;
        const json = await res.json();
        const arr = json?.Data?.Data;
        if (!Array.isArray(arr)) return;
        result[sym] = arr
          .filter((bar: Record<string, unknown>) => Number(bar.close) > 0)
          .map((bar: Record<string, unknown>) => ({
            symbol: sym,
            timestamp: Number(bar.time),
            priceEur: Number(bar.close),
            priceUsd: Number(bar.close) * 1.08,
            source: 'CryptoCompare',
          }));
      } catch {
        // ignore individual symbol failures
      }
    })
  );

  return result;
}
