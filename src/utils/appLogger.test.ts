import { describe, it, expect, beforeEach } from 'vitest';
import { appLogger } from './appLogger';
import { APP_CHANGELOG, APP_VERSION } from './changelog';

describe('appLogger & Changelog', () => {
  beforeEach(() => {
    appLogger.clear();
  });

  it('speichert Frontend-Logs nach Level und benachrichtigt Subscriber', () => {
    const observedCounts: number[] = [];
    const unsubscribe = appLogger.subscribe((entries) => {
      observedCounts.push(entries.length);
    });

    appLogger.info('Import', 'CSV geladen');
    appLogger.warn('PriceService', 'Fallback auf CoinGecko');
    appLogger.error('BackendAPI', 'HTTP 500 Fehler', 'Stacktrace...');

    const entries = appLogger.getEntries();
    expect(entries.length).toBe(3);
    expect(entries[0].level).toBe('ERROR');
    expect(entries[0].source).toBe('BackendAPI');
    expect(entries[0].details).toBe('Stacktrace...');
    expect(entries[2].level).toBe('INFO');
    expect(observedCounts).toEqual([1, 2, 3]);

    unsubscribe();
    appLogger.clear();
    expect(appLogger.getEntries().length).toBe(0);
  });

  it('enthält aktuelle Version im APP_CHANGELOG an erster Stelle', () => {
    expect(APP_CHANGELOG.length).toBeGreaterThanOrEqual(2);
    expect(APP_CHANGELOG[0].version).toBe(APP_VERSION);
    expect(APP_CHANGELOG[0].highlights.length).toBeGreaterThan(0);
  });
});
