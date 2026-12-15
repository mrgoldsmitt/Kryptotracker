import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Terminal,
  RefreshCw,
  Copy,
  Check,
  Download,
  Trash2,
  Search,
  AlertCircle,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { appLogger, type AppLogEntry } from '../utils/appLogger';
import { BackendAPI, isBackendAvailable } from '../utils/api';
import { APP_VERSION } from '../utils/changelog';

export interface LogViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const normalizeLevel = (lvl: string): 'INFO' | 'WARN' | 'ERROR' => {
  const upper = lvl.toUpperCase();
  if (upper === 'ERROR' || upper === 'CRITICAL') return 'ERROR';
  if (upper === 'WARN' || upper === 'WARNING') return 'WARN';
  return 'INFO';
};

export const LogViewerModal: React.FC<LogViewerModalProps> = ({ isOpen, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const [frontendLogs, setFrontendLogs] = useState<AppLogEntry[]>(() => appLogger.getEntries());
  const [backendLogs, setBackendLogs] = useState<AppLogEntry[]>([]);
  const [backendOnline, setBackendOnline] = useState(false);
  const [logFilePath, setLogFilePath] = useState<string | null>(null);
  const [loadingBackend, setLoadingBackend] = useState(false);

  const [originFilter, setOriginFilter] = useState<'all' | 'frontend' | 'backend'>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | 'warn_error' | 'error'>('all');
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    return appLogger.subscribe((entries) => {
      setFrontendLogs(entries);
    });
  }, []);

  const loadBackendLogs = useCallback(async () => {
    setLoadingBackend(true);
    try {
      const online = await isBackendAvailable();
      setBackendOnline(online);
      if (!online) {
        setBackendLogs([]);
        setLogFilePath(null);
        return;
      }
      const res = await BackendAPI.getLogs('ALL', 250);
      setBackendLogs(res.entries || []);
      setLogFilePath(res.logFile || null);
    } catch {
      setBackendLogs([]);
    } finally {
      setLoadingBackend(false);
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
      void Promise.resolve().then(() => loadBackendLogs());
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen, loadBackendLogs]);

  const combinedLogs = useMemo(() => {
    const merged = [...frontendLogs, ...backendLogs];
    merged.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return merged;
  }, [frontendLogs, backendLogs]);

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return combinedLogs.filter((entry) => {
      if (originFilter !== 'all' && entry.origin !== originFilter) return false;
      const norm = normalizeLevel(entry.level);
      if (levelFilter === 'error' && norm !== 'ERROR') return false;
      if (levelFilter === 'warn_error' && norm === 'INFO') return false;
      if (q) {
        const hay = `${entry.source} ${entry.message} ${entry.details || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [combinedLogs, originFilter, levelFilter, query]);

  const errorCount = useMemo(
    () => combinedLogs.filter((e) => normalizeLevel(e.level) === 'ERROR').length,
    [combinedLogs]
  );

  const formatReportText = () => {
    const header = [
      `Kryptotracker Diagnose-Log (v${APP_VERSION})`,
      `Exportiert: ${new Date().toISOString()}`,
      `Backend: ${backendOnline ? 'Aktiv' : 'Offline'}${logFilePath ? ` (${logFilePath})` : ''}`,
      `Einträge (gefiltert): ${filteredLogs.length}`,
      '------------------------------------------------------------',
    ];
    const lines = filteredLogs.map((e) => {
      const base = `[${e.timestamp}] [${e.origin.toUpperCase()}] [${e.level}] ${e.source}: ${e.message}`;
      return e.details ? `${base}\n  Details: ${e.details}` : base;
    });
    return [...header, ...lines].join('\n');
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatReportText());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExportTxt = () => {
    const blob = new Blob([formatReportText()], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kryptotracker_log_v${APP_VERSION}_${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleClearLogs = async () => {
    appLogger.clear();
    if (backendOnline) {
      try {
        await BackendAPI.clearLogs();
        await loadBackendLogs();
      } catch {
        // ignore
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="diagnostic-log-dialog"
      className="lt-modal kt-center-dialog no-print"
      aria-labelledby="diagnostic-log-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (contentRef.current && !contentRef.current.contains(e.target as Node)) {
          onClose();
        }
      }}
    >
      <div ref={contentRef} className="flex flex-col max-h-[88dvh]">
        {/* Header */}
        <div className="px-5 py-4 border-b lt-border flex items-start justify-between gap-3 shrink-0">
          <div>
            <div className="text-xs lt-muted font-medium flex items-center gap-2 flex-wrap">
              <span>Frontend &amp; Backend Diagnose</span>
              {errorCount > 0 && (
                <span className="lt-badge-danger px-2 py-0.5 rounded-full text-[10px] font-bold">
                  {errorCount} Fehler
                </span>
              )}
            </div>
            <h2 id="diagnostic-log-title" className="font-display text-lg font-bold lt-heading flex items-center gap-2 mt-0.5">
              <Terminal size={18} className="lt-primary-text shrink-0" />
              Diagnose- &amp; Fehler-Log
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            autoFocus
            aria-label="Diagnose-Log schließen"
            className="lt-btn-secondary rounded-xl p-2 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Filter & Actions Toolbar */}
        <div className="px-5 py-3 border-b lt-border space-y-2.5 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="kt-segmented" role="group" aria-label="Log-Quelle filtern">
              {(
                [
                  { id: 'all', label: `Alle (${combinedLogs.length})` },
                  { id: 'frontend', label: `Frontend (${frontendLogs.length})` },
                  { id: 'backend', label: `Backend (${backendLogs.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={originFilter === tab.id ? 'active' : ''}
                  onClick={() => setOriginFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="kt-segmented" role="group" aria-label="Log-Level filtern">
              {(
                [
                  { id: 'all', label: 'Alle Level' },
                  { id: 'warn_error', label: 'Warnungen & Fehler' },
                  { id: 'error', label: 'Nur Fehler' },
                ] as const
              ).map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  className={levelFilter === lvl.id ? 'active' : ''}
                  onClick={() => setLevelFilter(lvl.id)}
                >
                  {lvl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search size={13} className="lt-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Meldung, Quelle oder Stacktrace durchsuchen…"
                aria-label="Log durchsuchen"
                className="lt-input w-full rounded-lg pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <button
              type="button"
              onClick={loadBackendLogs}
              disabled={loadingBackend}
              className="lt-btn-secondary px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Backend-Log aktualisieren"
            >
              <RefreshCw size={12} className={loadingBackend ? 'animate-spin' : ''} />
              Aktualisieren
            </button>

            <button
              type="button"
              onClick={handleCopy}
              disabled={filteredLogs.length === 0}
              className="lt-btn-secondary px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Log in Zwischenablage kopieren"
            >
              {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
              {copied ? 'Kopiert' : 'Kopieren'}
            </button>

            <button
              type="button"
              onClick={handleExportTxt}
              disabled={filteredLogs.length === 0}
              className="lt-btn-secondary px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Log als Textdatei speichern"
            >
              <Download size={12} /> Export
            </button>

            <button
              type="button"
              onClick={handleClearLogs}
              className="lt-btn-secondary px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer"
              title="Protokoll leeren"
            >
              <Trash2 size={12} /> Leeren
            </button>
          </div>
        </div>

        {/* Log Entries */}
        <div className="p-4 overflow-y-auto space-y-2 flex-1 min-h-[240px]">
          {filteredLogs.length === 0 ? (
            <div className="lt-card-subtle rounded-xl p-8 text-center text-xs lt-muted">
              Keine Log-Einträge für die aktuelle Auswahl vorhanden.
            </div>
          ) : (
            filteredLogs.map((entry) => {
              const norm = normalizeLevel(entry.level);
              const badgeClass =
                norm === 'ERROR'
                  ? 'lt-badge-danger'
                  : norm === 'WARN'
                    ? 'lt-badge-warning'
                    : 'lt-badge-info';
              const Icon = norm === 'ERROR' ? AlertCircle : norm === 'WARN' ? AlertTriangle : Info;
              return (
                <div key={entry.id} className="lt-card-subtle rounded-xl p-3 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`${badgeClass} px-1.5 py-0.5 rounded font-mono font-bold text-[10px] inline-flex items-center gap-1`}>
                        <Icon size={10} />
                        {entry.level}
                      </span>
                      <span className="lt-card px-1.5 py-0.5 rounded font-mono text-[10px] lt-muted">
                        {entry.origin === 'backend' ? 'Backend' : 'Frontend'}
                      </span>
                      <span className="font-mono font-bold lt-heading text-[11px]">{entry.source}</span>
                    </div>
                    <span className="font-mono text-[10px] lt-muted">
                      {new Date(entry.timestamp).toLocaleString('de-DE')}
                    </span>
                  </div>

                  <p className="font-mono text-[11px] lt-text break-words leading-relaxed">{entry.message}</p>

                  {entry.details && (
                    <pre className="lt-card rounded-lg p-2 text-[10px] font-mono lt-muted overflow-x-auto whitespace-pre-wrap break-words">
                      {entry.details}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t lt-border flex flex-wrap items-center justify-between gap-2 text-[11px] lt-muted shrink-0">
          <span className="truncate max-w-[460px]" title={logFilePath || undefined}>
            {logFilePath ? `Logdatei: ${logFilePath}` : backendOnline ? 'Backend aktiv (Ring-Buffer)' : 'Browser-Diagnose aktiv'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="lt-btn-secondary px-4 py-1.5 rounded-xl text-xs cursor-pointer"
          >
            Schließen
          </button>
        </div>
      </div>
    </dialog>
  );
};
