import type { Transaction } from './db';
import { FIAT_CURRENCIES } from './fifoEngine';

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
