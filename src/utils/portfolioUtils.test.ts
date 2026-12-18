import { describe, it, expect } from 'vitest';
import type { Transaction } from './db';
import type { PriceHistoryPoint } from './api';
import {
  applyPortfolioFilters,
  buildPortfolioChartGeometry,
  buildPortfolioHistorySeries,
  buildPortfolioSnapshot,
  calculateCurrentHoldings,
  DEFAULT_PORTFOLIO_FILTERS,
  DUST_THRESHOLD_EUR,
  filterPortfolioCoins,
  findNearestChartPointIndex,
  formatPortfolioAxisTick,
  getSvgXFromPointerEvent,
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

  it('baut für ALLE-Ansicht eine echte Wochenskala trotz dichter aktueller Live-Punkte und positioniert X zeitproportional', () => {
    const start2024 = Math.floor(Date.UTC(2024, 2, 25, 0, 0, 0) / 1000); // 25.03.2024 (KW 13)
    const now2026 = Math.floor(Date.UTC(2026, 11, 17, 17, 45, 0) / 1000); // 17.12.2026 (KW 51)
    const day = 86400;

    const btcHistory: PriceHistoryPoint[] = [];
    // 100 tägliche Punkte über 2024–2026
    for (let ts = start2024; ts <= now2026 - 3 * day; ts += 10 * day) {
      btcHistory.push({ symbol: 'BTC', timestamp: ts, priceEur: 50000, priceUsd: 55000 });
    }
    // 500 dichte 60-Sekunden-Live-Punkte in den letzten Stunden von 12/2026
    for (let i = 0; i < 500; i++) {
      btcHistory.push({
        symbol: 'BTC',
        timestamp: now2026 - (500 - i) * 60,
        priceEur: 90000,
        priceUsd: 99000,
      });
    }

    const txs: Transaction[] = [
      {
        id: 'tx-2024',
        timestamp: new Date(start2024 * 1000).toISOString(),
        type: 'BUY',
        asset: 'BTC',
        amount: 0.1,
        priceEur: 5000,
        feeEur: 0,
        exchange: 'Bitvavo',
      },
    ];

    const series = buildPortfolioHistorySeries(
      txs,
      { BTC: btcHistory },
      { BTC: { eur: 90000, usd: 99000 } },
      'all',
      now2026
    );

    // ~143 Wochen zwischen 03/2024 und 12/2026
    expect(series.length).toBeGreaterThanOrEqual(140);
    expect(series.length).toBeLessThanOrEqual(150);

    // Gleichmäßige Wochenabstände statt Zusammendrücken in 2024
    const firstHalfCount = series.filter((p) => p.timestamp < Math.floor(Date.UTC(2025, 7, 1) / 1000)).length;
    expect(firstHalfCount).toBeGreaterThan(60);

    const geom = buildPortfolioChartGeometry(series, 820, 220, 64, 14, 14, 26);
    expect(geom).not.toBeNull();
    // Ticks gleichmäßig über gesamten Zeitraum (KW 13/24 .. KW 51/26)
    expect(formatPortfolioAxisTick(geom!.xTicks[0].ts, 'all', geom!.timeSpan)).toBe('KW 13/24');
    expect(formatPortfolioAxisTick(geom!.xTicks[4].ts, 'all', geom!.timeSpan)).toBe('KW 51/26');
    expect(formatPortfolioAxisTick(geom!.xTicks[2].ts, 'all', geom!.timeSpan)).not.toBe('KW 51/26');
  });

  it('rechnet Hover-Koordinaten auch bei Letterboxing (preserveAspectRatio meet) exakt um', () => {
    const geom = buildPortfolioChartGeometry(
      [
        { timestamp: 1000, valueEur: 100 },
        { timestamp: 2000, valueEur: 200 },
        { timestamp: 3000, valueEur: 300 },
      ],
      820,
      220,
      64,
      14,
      14,
      26
    )!;

    // Simuliere breiten Container (1200x220) mit viewBox 820x220 -> 190px freier Rand links/rechts
    const fakeSvg = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 220 }),
    } as unknown as SVGSVGElement;

    // Mitte bei clientX = 600 muss exakt auf SVG x = 410 abbilden
    const midSvgX = getSvgXFromPointerEvent(fakeSvg, 600, 100, 820, 220);
    expect(midSvgX).toBeCloseTo(410, 4);

    // Linker Rand des sichtbaren ViewBox-Inhalts bei clientX = 190 + 64 = 254 -> SVG x = 64 (erster Punkt)
    const startSvgX = getSvgXFromPointerEvent(fakeSvg, 190 + 64, 100, 820, 220);
    expect(startSvgX).toBeCloseTo(64, 4);
    expect(findNearestChartPointIndex(geom.coords, startSvgX)).toBe(0);

    // Rechter Punkt bei x = 820 - 14 = 806 -> clientX = 190 + 806 = 996
    const endSvgX = getSvgXFromPointerEvent(fakeSvg, 190 + 806, 100, 820, 220);
    expect(endSvgX).toBeCloseTo(806, 4);
    expect(findNearestChartPointIndex(geom.coords, endSvgX)).toBe(2);
  });

  it('berechnet historischen Einstandswert, GuV (EUR & %) inkl. Teilverkauf und steuerneutralem Transfer', () => {
    const t0 = 1700000000;
    const t1 = t0 + 86400;
    const t2 = t0 + 2 * 86400;
    const t3 = t0 + 3 * 86400;
    const now = t0 + 4 * 86400;

    const txs: Transaction[] = [
      {
        id: 'buy-1',
        timestamp: new Date((t0 + 60) * 1000).toISOString(),
        type: 'BUY',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 30000,
        feeEur: 100, // Einstand = 30100 €
        exchange: 'Bitvavo',
      },
      {
        id: 'tx-out',
        timestamp: new Date((t1 + 60) * 1000).toISOString(),
        type: 'TRANSFER_OUT',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 0,
        feeEur: 0,
        exchange: 'Bitvavo',
      },
      {
        id: 'tx-in',
        timestamp: new Date((t1 + 120) * 1000).toISOString(),
        type: 'TRANSFER_IN',
        asset: 'BTC',
        amount: 1.0,
        priceEur: 0,
        feeEur: 0,
        exchange: 'Ledger Live',
      },
      {
        id: 'sell-half',
        timestamp: new Date((t2 + 60) * 1000).toISOString(),
        type: 'SELL',
        asset: 'BTC',
        amount: 0.5,
        priceEur: 20000,
        feeEur: 0,
        exchange: 'Ledger Live',
      },
    ];

    const btcHist: PriceHistoryPoint[] = [
      { symbol: 'BTC', timestamp: t0, priceEur: 30000, priceUsd: 33000 },
      { symbol: 'BTC', timestamp: t1 + 3600, priceEur: 25000, priceUsd: 27500 }, // Verlust: 25000 - 30100 = -5100
      { symbol: 'BTC', timestamp: t3, priceEur: 40000, priceUsd: 44000 }, // Nach Teilverkauf: 0.5 BTC @ 40000 = 20000, Einstand = 15050 -> +4950
    ];

    const series = buildPortfolioHistorySeries(
      txs,
      { BTC: btcHist },
      { BTC: { eur: 40000, usd: 44000 } },
      '7d',
      now
    );

    const pTransfer = series.find((p) => p.timestamp === t1 + 3600)!;
    expect(pTransfer.costBasisEur).toBeCloseTo(30100, 2);
    expect(pTransfer.valueEur).toBeCloseTo(25000, 2);
    expect(pTransfer.pnlEur).toBeCloseTo(-5100, 2);
    expect(pTransfer.pnlPct).toBeCloseTo((-5100 / 30100) * 100, 2);

    const pAfterSell = series.find((p) => p.timestamp === t3)!;
    expect(pAfterSell.costBasisEur).toBeCloseTo(15050, 2);
    expect(pAfterSell.valueEur).toBeCloseTo(20000, 2);
    expect(pAfterSell.pnlEur).toBeCloseTo(4950, 2);
    expect(pAfterSell.pnlPct).toBeCloseTo((4950 / 15050) * 100, 2);
  });

  it('unterstützt negative GuV-Werte und berechnet die 0-EUR-Nulllinie in buildPortfolioChartGeometry', () => {
    const geom = buildPortfolioChartGeometry(
      [
        { timestamp: 1000, valueEur: 1000, pnlEur: -200 },
        { timestamp: 2000, valueEur: 1200, pnlEur: 0 },
        { timestamp: 3000, valueEur: 1400, pnlEur: 200 },
      ],
      820,
      220,
      64,
      14,
      14,
      26,
      (p) => p.pnlEur
    )!;

    expect(geom.min).toBe(-200);
    expect(geom.max).toBe(200);
    // plotH = 220 - 14 - 26 = 180; 0 liegt exakt in der Mitte -> y = 14 + 90 = 104
    expect(geom.zeroY).toBeCloseTo(104, 4);
    expect(geom.coords[1].y).toBeCloseTo(104, 4);
    expect(geom.areaPath).toContain('104.0');
  });
});
