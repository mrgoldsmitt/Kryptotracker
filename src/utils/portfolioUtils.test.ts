import { describe, it, expect } from 'vitest';
import type { Transaction } from './db';
import type { PriceHistoryPoint } from './api';
import {
  applyPortfolioFilters,
  buildPortfolioHistorySeries,
  buildPortfolioSnapshot,
  calculateCurrentHoldings,
  DEFAULT_PORTFOLIO_FILTERS,
  DUST_THRESHOLD_EUR,
  filterPortfolioCoins,
} from './portfolioUtils';
import type { CoinPrices } from './priceService';

describe('portfolioUtils (CoinMarketCap-style Portfolio & <10€ Filter)', () => {
  it('berechnet Portfolio-Snapshot mit Gesamtwert, 24h-Änderung, Einstandswert und GuV', () => {
    const txs: Transaction[] = [
      {
        id: 'tx1',
        timestamp: '2025-01-01T10:00:00Z',
        type: 'BUY',
        asset: 'BTC',
        amount: 0.5,
        priceEur: 20000,
        feeEur: 0,
        exchange: 'Bitvavo',
      },
      {
        id: 'tx2',
        timestamp: '2025-02-01T10:00:00Z',
        type: 'BUY',
        asset: 'ETH',
        amount: 1.0,
        priceEur: 2000,
        feeEur: 0,
        exchange: 'Ledger Live',
      },
      {
        id: 'tx3',
        timestamp: '2025-03-01T10:00:00Z',
        type: 'BUY',
        asset: 'DOGE',
        amount: 20,
        priceEur: 2,
        feeEur: 0,
        exchange: 'Bitvavo',
      },
    ];

    const holdings = calculateCurrentHoldings(txs);
    const prices: CoinPrices = {
      BTC: { eur: 60000, usd: 66000, change24h: 10 },
      ETH: { eur: 3000, usd: 3300, change24h: -5 },
      DOGE: { eur: 0.25, usd: 0.28, change24h: 0 }, // Wert: 5 € (< 10 €)
    };

    const snap = buildPortfolioSnapshot(txs, holdings, prices, 'global');

    // Gesamtwert: 0.5*60000 + 1*3000 + 20*0.25 = 33005 €
    expect(snap.totalEur).toBeCloseTo(33005, 2);
    expect(snap.coins[0].symbol).toBe('BTC');
    expect(snap.coins[0].valueEur).toBeCloseTo(30000, 2);
    expect(snap.coins[0].avgBuyPriceEur).toBeCloseTo(40000, 2);
    expect(snap.coins[0].unrealizedPnlEur).toBeCloseTo(10000, 2);
    expect(snap.coins[0].unrealizedPnlPct).toBeCloseTo(50, 2);
    expect(snap.coins[0].exchanges).toEqual(['Bitvavo']);
    expect(snap.totalCostBasisEur).toBeCloseTo(22002, 2);
    expect(snap.totalUnrealizedPnlEur).toBeCloseTo(33005 - 22002, 2);
  });

  it('blendet Coins unter 10 € zuverlässig aus und behält Coins ab 10 €', () => {
    const txs: Transaction[] = [
      { id: '1', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 0.01, priceEur: 500, feeEur: 0, exchange: 'Bitvavo' },
      { id: '2', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'SOL', amount: 0.1, priceEur: 10, feeEur: 0, exchange: 'Bitvavo' },
      { id: '3', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'ADA', amount: 10, priceEur: 5, feeEur: 0, exchange: 'Bitvavo' },
      { id: '4', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'XLM', amount: 10, priceEur: 1, feeEur: 0, exchange: 'Bitvavo' },
    ];
    const holdings = calculateCurrentHoldings(txs);
    const prices: CoinPrices = {
      BTC: { eur: 50000, usd: 55000 }, // 500 €
      SOL: { eur: 100, usd: 110 }, // genau 10.00 € (sichtbar)
      ADA: { eur: 0.999, usd: 1.1 }, // 9.99 € (ausgeblendet)
      XLM: { eur: 0.1, usd: 0.11 }, // 1.00 € (ausgeblendet)
    };

    const snap = buildPortfolioSnapshot(txs, holdings, prices);
    const filtered = filterPortfolioCoins(snap.coins, DUST_THRESHOLD_EUR);

    expect(filtered.visibleCoins.map((c) => c.symbol)).toEqual(['BTC', 'SOL']);
    expect(filtered.hiddenCoins.map((c) => c.symbol)).toEqual(['ADA', 'XLM']);
    expect(filtered.hiddenTotalEur).toBeCloseTo(10.99, 2);
  });

  it('berechnet historischen Portfolio-Wertverlauf korrekt aus Transaktionen und Kurshistorien', () => {
    const t0 = 1700000000;
    const t1 = t0 + 86400;
    const t2 = t0 + 2 * 86400;
    const now = t0 + 3 * 86400;

    const txs: Transaction[] = [
      {
        id: 'buy-btc',
        timestamp: new Date((t0 + 100) * 1000).toISOString(),
        type: 'BUY',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 30000,
        feeEur: 0,
        exchange: 'Bitvavo',
      },
      {
        id: 'sell-btc',
        timestamp: new Date((t2 - 100) * 1000).toISOString(),
        type: 'SELL',
        asset: 'BTC',
        amount: 0.5,
        priceEur: 20000,
        feeEur: 0,
        exchange: 'Bitvavo',
      },
    ];

    const histories: Record<string, PriceHistoryPoint[]> = {
      BTC: [
        { symbol: 'BTC', timestamp: t0, priceEur: 30000, priceUsd: 33000 },
        { symbol: 'BTC', timestamp: t1, priceEur: 35000, priceUsd: 38500 },
        { symbol: 'BTC', timestamp: t2, priceEur: 40000, priceUsd: 44000 },
      ],
    };

    const livePrices: CoinPrices = {
      BTC: { eur: 42000, usd: 46200 },
    };

    const series = buildPortfolioHistorySeries(txs, histories, livePrices, '7d', now);

    expect(series.length).toBe(4);
    expect(series[0].valueEur).toBe(0); // vor Kauf bei t0
    expect(series[1].valueEur).toBeCloseTo(35000, 2); // 1.0 BTC @ 35.000
    expect(series[2].valueEur).toBeCloseTo(20000, 2); // 0.5 BTC @ 40.000
    expect(series[3].valueEur).toBeCloseTo(21000, 2); // Live 0.5 BTC @ 42.000
  });

  it('wendet benutzerdefinierte Filter (Mindestwert, Börsen, 24h-Performance, GuV & Sortierung) korrekt an', () => {
    const txs: Transaction[] = [
      { id: 'b1', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'BTC', amount: 0.1, priceEur: 3000, feeEur: 0, exchange: 'Ledger Live' },
      { id: 'b2', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'ETH', amount: 1.0, priceEur: 4000, feeEur: 0, exchange: 'Bitvavo' },
      { id: 'b3', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'SOL', amount: 0.5, priceEur: 20, feeEur: 0, exchange: 'Bitvavo' },
      { id: 'b4', timestamp: '2025-01-01T10:00:00Z', type: 'BUY', asset: 'XYZ', amount: 5, priceEur: 0, feeEur: 0, exchange: 'Coinbase' },
    ];

    const holdings = calculateCurrentHoldings(txs);
    const prices: CoinPrices = {
      BTC: { eur: 60000, usd: 66000, change24h: 4.5 },  // 6000 €, im Plus (+3000 €)
      ETH: { eur: 3000, usd: 3300, change24h: -2.0 },  // 3000 €, im Minus (-1000 €)
      SOL: { eur: 80, usd: 88, change24h: 1.0 },       // 40 €, im Plus (+20 €)
      XYZ: { eur: 0, usd: 0, change24h: 0 },           // Unbekannter Kurs
    };

    const snap = buildPortfolioSnapshot(txs, holdings, prices);

    // 1. Benutzerdefinierter Schwellenwert 50 € -> SOL (40 €) und XYZ (0 €) ausgeblendet
    const resMin50 = applyPortfolioFilters(snap.coins, {
      ...DEFAULT_PORTFOLIO_FILTERS,
      minValueEur: 50,
    });
    expect(resMin50.visibleCoins.map((c) => c.symbol)).toEqual(['BTC', 'ETH']);
    expect(resMin50.hiddenByDustCount).toBe(2);

    // 2. Börsenfilter Bitvavo + Gewinner (+)
    const resBitvavoGainers = applyPortfolioFilters(snap.coins, {
      ...DEFAULT_PORTFOLIO_FILTERS,
      minValueEur: 10,
      selectedExchanges: ['Bitvavo'],
      performance24h: 'gainers',
    });
    expect(resBitvavoGainers.visibleCoins.map((c) => c.symbol)).toEqual(['SOL']);

    // 3. GuV-Filter "Im Minus"
    const resLoss = applyPortfolioFilters(snap.coins, {
      ...DEFAULT_PORTFOLIO_FILTERS,
      pnlFilter: 'loss',
    });
    expect(resLoss.visibleCoins.map((c) => c.symbol)).toEqual(['ETH']);

    // 4. Sortierung nach Name A-Z mit allen Coins inkl. unbekannter Kurse deaktiviert
    const resAlpha = applyPortfolioFilters(snap.coins, {
      ...DEFAULT_PORTFOLIO_FILTERS,
      hideSmallBalances: false,
      hideUnknownPrices: true,
      sortBy: 'symbol_asc',
    });
    expect(resAlpha.visibleCoins.map((c) => c.symbol)).toEqual(['BTC', 'ETH', 'SOL']);
  });
});
