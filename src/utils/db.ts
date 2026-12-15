import { BackendAPI, isBackendAvailable } from './api';

export interface Transaction {
  id: string;
  timestamp: string; // ISO String format
  type: 'BUY' | 'SELL' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'STAKING' | 'AIRDROP' | 'FEE';
  asset: string;      // e.g. BTC, ETH
  amount: number;     // e.g. 0.05
  priceEur: number;   // Total transaction value in EUR (0 if missing)
  feeEur: number;     // Fee in EUR
  exchange: string;   // Exchange/Wallet name (e.g. Coinbase, Bitvavo, Ledger)
  linkedTransferId?: string; // Links TRANSFER_OUT with TRANSFER_IN
  notes?: string;
  isError?: boolean;
  errorMessage?: string;
}

const DB_NAME = 'KryptotrackerDB';
const DB_VERSION = 1;
const TX_STORE = 'transactions';
const SETTINGS_STORE = 'settings';

export class LocalDB {
  private static dbPromise: Promise<IDBDatabase> | null = null;
  private static migratedToBackend = false;

  private static getDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains(TX_STORE)) {
          const txStore = db.createObjectStore(TX_STORE, { keyPath: 'id' });
          txStore.createIndex('timestamp', 'timestamp', { unique: false });
          txStore.createIndex('asset', 'asset', { unique: false });
        }

        if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
          db.createObjectStore(SETTINGS_STORE);
        }
      };

      request.onsuccess = (event) => {
        resolve((event.target as IDBOpenDBRequest).result);
      };

      request.onerror = (event) => {
        reject((event.target as IDBOpenDBRequest).error);
      };
    });

    return this.dbPromise;
  }

  private static async getIndexedDBTransactions(): Promise<Transaction[]> {
    try {
      const db = await this.getDB();
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction([TX_STORE], 'readonly');
        const store = transaction.objectStore(TX_STORE);
        const index = store.index('timestamp');
        const request = index.getAll();
        request.onsuccess = () => resolve(request.result as Transaction[]);
        request.onerror = () => reject(request.error);
      });
    } catch {
      return [];
    }
  }

  // --- Transactions API ---

  public static async saveTransactions(transactions: Transaction[]): Promise<void> {
    if (await isBackendAvailable()) {
      await BackendAPI.bulkUpsertTransactions(transactions);
      return;
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([TX_STORE], 'readwrite');
      const store = transaction.objectStore(TX_STORE);
      transactions.forEach((tx) => {
        store.put(tx);
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  public static async getTransactions(): Promise<Transaction[]> {
    if (await isBackendAvailable()) {
      const res = await BackendAPI.getTransactions();
      if (res.transactions.length === 0 && !this.migratedToBackend) {
        this.migratedToBackend = true;
        const localTxs = await this.getIndexedDBTransactions();
        if (localTxs.length > 0) {
          await BackendAPI.bulkUpsertTransactions(localTxs);
          return localTxs;
        }
      }
      this.migratedToBackend = true;
      return res.transactions;
    }

    return this.getIndexedDBTransactions();
  }

  public static async deleteTransaction(id: string): Promise<void> {
    if (await isBackendAvailable()) {
      await BackendAPI.deleteTransaction(id);
      return;
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([TX_STORE], 'readwrite');
      const store = transaction.objectStore(TX_STORE);
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  public static async clearTransactions(): Promise<void> {
    if (await isBackendAvailable()) {
      await BackendAPI.clearTransactions();
      return;
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([TX_STORE], 'readwrite');
      const store = transaction.objectStore(TX_STORE);
      const request = store.clear();
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // --- Settings API ---

  public static async saveSetting(key: string, value: any): Promise<void> {
    if (await isBackendAvailable()) {
      await BackendAPI.setSetting(key, value);
      return;
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([SETTINGS_STORE], 'readwrite');
      const store = transaction.objectStore(SETTINGS_STORE);
      const request = store.put(value, key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  public static async getSetting<T>(key: string): Promise<T | null> {
    if (await isBackendAvailable()) {
      const res = await BackendAPI.getSettings();
      const val = res.settings?.[key];
      return (val as T) ?? null;
    }

    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([SETTINGS_STORE], 'readonly');
      const store = transaction.objectStore(SETTINGS_STORE);
      const request = store.get(key);
      request.onsuccess = () => resolve((request.result as T) ?? null);
      request.onerror = () => reject(request.error);
    });
  }
}
