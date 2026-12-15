export type AppLogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface AppLogEntry {
  id: string;
  timestamp: string;
  level: AppLogLevel;
  origin: 'frontend' | 'backend';
  source: string;
  message: string;
  details?: string;
}

const STORAGE_KEY = 'kryptotracker_app_logs';
const MAX_ENTRIES = 300;
const MAX_PERSISTED = 120;

type Listener = (entries: AppLogEntry[]) => void;

class AppLoggerService {
  private entries: AppLogEntry[] = [];
  private listeners: Set<Listener> = new Set();
  private hooksInstalled = false;
  private seq = 0;

  constructor() {
    this.entries = this.loadPersisted();
  }

  private loadPersisted(): AppLogEntry[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.entries.slice(0, MAX_PERSISTED)));
    } catch {
      // ignore quota/storage errors
    }
  }

  private notify(): void {
    const snapshot = this.getEntries();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  public log(level: AppLogLevel, source: string, message: string, details?: string): AppLogEntry {
    this.seq += 1;
    const entry: AppLogEntry = {
      id: `fe-${this.seq}-${Date.now()}`,
      timestamp: new Date().toISOString(),
      level,
      origin: 'frontend',
      source: source || 'App',
      message: message || '(ohne Meldung)',
      details: details || undefined,
    };

    this.entries = [entry, ...this.entries].slice(0, MAX_ENTRIES);
    this.persist();
    this.notify();
    return entry;
  }

  public info(source: string, message: string, details?: string): AppLogEntry {
    return this.log('INFO', source, message, details);
  }

  public warn(source: string, message: string, details?: string): AppLogEntry {
    return this.log('WARN', source, message, details);
  }

  public error(source: string, message: string, details?: string): AppLogEntry {
    return this.log('ERROR', source, message, details);
  }

  public getEntries(): AppLogEntry[] {
    return [...this.entries];
  }

  public clear(): void {
    this.entries = [];
    this.persist();
    this.notify();
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public installGlobalHooks(): void {
    if (this.hooksInstalled || typeof window === 'undefined') return;
    this.hooksInstalled = true;

    window.addEventListener('error', (event) => {
      const details = event.error instanceof Error ? event.error.stack : `${event.filename}:${event.lineno}:${event.colno}`;
      this.error('WindowError', event.message || 'Unbehandelter Laufzeitfehler', details);
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      const msg = reason instanceof Error ? reason.message : String(reason || 'Unbehandelte Promise-Rejection');
      const details = reason instanceof Error ? reason.stack : undefined;
      this.error('UnhandledPromise', msg, details);
    });

    const origError = console.error.bind(console);
    const origWarn = console.warn.bind(console);
    let insideHook = false;

    const formatArgs = (args: unknown[]): string =>
      args
        .map((a) => {
          if (a instanceof Error) return `${a.message}${a.stack ? `\n${a.stack}` : ''}`;
          if (typeof a === 'string') return a;
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        })
        .join(' ');

    console.error = (...args: unknown[]) => {
      origError(...args);
      if (insideHook) return;
      insideHook = true;
      try {
        const text = formatArgs(args);
        this.error('Console', text.split('\n')[0], text.includes('\n') ? text : undefined);
      } finally {
        insideHook = false;
      }
    };

    console.warn = (...args: unknown[]) => {
      origWarn(...args);
      if (insideHook) return;
      insideHook = true;
      try {
        const text = formatArgs(args);
        this.warn('Console', text.split('\n')[0], text.includes('\n') ? text : undefined);
      } finally {
        insideHook = false;
      }
    };
  }
}

export const appLogger = new AppLoggerService();
