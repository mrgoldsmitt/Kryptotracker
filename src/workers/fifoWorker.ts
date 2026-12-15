import { FIFOEngine, type FifoMode } from '../utils/fifoEngine';
import type { Transaction } from '../utils/db';

self.onmessage = (event: MessageEvent<{ transactions: Transaction[]; year: number; fifoMode?: FifoMode }>) => {
  try {
    const { transactions, year, fifoMode = 'global' } = event.data;

    // Perform high-performance calculation
    const result = FIFOEngine.calculateTax(transactions, year, { fifoMode });

    // Post results back to main thread
    self.postMessage({ success: true, result });
  } catch (error: any) {
    self.postMessage({ success: false, error: error.message || 'Unknown FIFO computation error.' });
  }
};
