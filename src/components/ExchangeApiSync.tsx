import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  PlugZap,
  RefreshCw,
  ShieldCheck,
  Trash2,
  AlertCircle,
  Info,
} from 'lucide-react';
import {
  BackendAPI,
  isBackendAvailable,
  type CsvOnlyExchangeInfo,
  type ExchangeApiInfo,
} from '../utils/api';

interface ExchangeApiSyncProps {
  onTransactionsUpdated?: () => void | Promise<void>;
}

export const ExchangeApiSync: React.FC<ExchangeApiSyncProps> = ({ onTransactionsUpdated }) => {
  const [exchanges, setExchanges] = useState<ExchangeApiInfo[]>([]);
  const [csvOnly, setCsvOnly] = useState<CsvOnlyExchangeInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [backendOffline, setBackendOffline] = useState(false);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [busyMap, setBusyMap] = useState<Record<string, string | null>>({});
  const [syncingAll, setSyncingAll] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadExchanges = async () => {
    try {
      setLoading(true);
      const available = await isBackendAvailable(true);
      if (!available) {
        setBackendOffline(true);
        return;
      }
      setBackendOffline(false);
      const res = await BackendAPI.listExchanges();
      setExchanges(res.exchanges);
      setCsvOnly(res.csvOnlyExchanges);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const ex of res.exchanges) {
          if (!next[ex.id]) {
            next[ex.id] = {
              apiKey: '',
              apiSecret: '',
              extraSymbols: ex.extraSymbols || '',
            };
          }
        }
        return next;
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: `API-Status konnte nicht geladen werden: ${err.message || err}` });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadExchanges();
  }, []);

  const setDraftField = (exId: string, key: string, value: string) => {
    setDrafts((prev) => ({
      ...prev,
      [exId]: { ...(prev[exId] || {}), [key]: value },
    }));
  };

  const handleSave = async (ex: ExchangeApiInfo) => {
    const draft = drafts[ex.id] || {};
    try {
      setBusyMap((prev) => ({ ...prev, [ex.id]: 'save' }));
      setFeedback(null);
      await BackendAPI.saveExchangeConfig(ex.id, draft);
      setDrafts((prev) => ({
        ...prev,
        [ex.id]: {
          apiKey: '',
          apiSecret: '',
          extraSymbols: draft.extraSymbols ?? ex.extraSymbols ?? '',
        },
      }));
      await loadExchanges();
      setFeedback({ type: 'success', text: `${ex.name}: Read-Only API-Zugangsdaten lokal gespeichert.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: `${ex.name}: ${err.message || 'Speichern fehlgeschlagen'}` });
    } finally {
      setBusyMap((prev) => ({ ...prev, [ex.id]: null }));
    }
  };

  const handleDelete = async (ex: ExchangeApiInfo) => {
    try {
      setBusyMap((prev) => ({ ...prev, [ex.id]: 'delete' }));
      setFeedback(null);
      await BackendAPI.deleteExchangeConfig(ex.id);
      await loadExchanges();
      setFeedback({ type: 'success', text: `${ex.name}: Lokale API-Zugangsdaten entfernt.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: `${ex.name}: ${err.message || 'Entfernen fehlgeschlagen'}` });
    } finally {
      setBusyMap((prev) => ({ ...prev, [ex.id]: null }));
    }
  };

  const handleTest = async (ex: ExchangeApiInfo) => {
    try {
      setBusyMap((prev) => ({ ...prev, [ex.id]: 'test' }));
      setFeedback(null);
      const res = await BackendAPI.testExchangeConnection(ex.id);
      setFeedback({ type: 'success', text: res.message || `${ex.name}: Verbindung erfolgreich.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: `${ex.name}: ${err.message || 'Verbindungstest fehlgeschlagen'}` });
    } finally {
      setBusyMap((prev) => ({ ...prev, [ex.id]: null }));
    }
  };

  const handleSync = async (ex: ExchangeApiInfo) => {
    try {
      setBusyMap((prev) => ({ ...prev, [ex.id]: 'sync' }));
      setFeedback(null);
      const res = await BackendAPI.syncExchange(ex.id);
      await loadExchanges();
      if (onTransactionsUpdated) {
        await onTransactionsUpdated();
      }
      setFeedback({
        type: 'success',
        text: `${ex.name}: ${res.added} neue Transaktionen importiert (${res.fetched} abgerufen, ${res.skippedDuplicates} bereits vorhandene übersprungen).`,
      });
    } catch (err: any) {
      await loadExchanges();
      setFeedback({ type: 'error', text: `${ex.name}: ${err.message || 'Synchronisation fehlgeschlagen'}` });
    } finally {
      setBusyMap((prev) => ({ ...prev, [ex.id]: null }));
    }
  };

  const handleSyncAll = async () => {
    try {
      setSyncingAll(true);
      setFeedback(null);
      const res = await BackendAPI.syncAllExchanges();
      await loadExchanges();
      if (onTransactionsUpdated) {
        await onTransactionsUpdated();
      }
      if (res.errors.length > 0) {
        const errSummary = res.errors.map((e) => `${e.exchange}: ${e.error}`).join(' | ');
        setFeedback({
          type: 'error',
          text: `${res.syncedExchanges} Börsen synchronisiert (+${res.totalAdded} neu), Fehler: ${errSummary}`,
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Alle ${res.syncedExchanges} verbundenen Börsen synchronisiert: ${res.totalAdded} neue Transaktionen importiert.`,
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: `Gesamt-Sync fehlgeschlagen: ${err.message || err}` });
    } finally {
      setSyncingAll(false);
    }
  };

  const configuredCount = exchanges.filter((e) => e.configured).length;

  const formatLastSync = (iso?: string | null) => {
    if (!iso) return 'Noch nie synchronisiert';
    try {
      return new Date(iso).toLocaleString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  if (backendOffline) {
    return (
      <div className="lt-card rounded-2xl p-6 text-sm lt-muted">
        <div className="flex items-center gap-2 font-semibold lt-heading mb-2">
          <AlertCircle size={18} className="text-amber-500" />
          Lokaler Kryptotracker-Server erforderlich
        </div>
        <p>
          Für den direkten Börsen-API-Abruf (ohne CORS-Blockade) wird das lokale Python-Backend auf Port 21430 benötigt.
          Bitte starten Sie Kryptotracker über die Desktop-App.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Security Notice */}
      <div className="lt-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h4 className="font-display text-base font-bold lt-heading flex items-center gap-2">
            <PlugZap size={18} className="lt-primary-text" />
            Kostenlose Read-Only Börsen-APIs
          </h4>
          <p className="text-xs lt-muted mt-1 leading-relaxed">
            Ziehen Sie neue Trades, Käufe, Staking-Rewards und Transfers per Klick direkt von der Börse.
            Alle API-Keys werden ausschließlich lokal in Ihrer SQLite-Datenbank gespeichert und gegen bereits importierte CSV-Daten dedupliziert.
          </p>
        </div>
        <button
          type="button"
          disabled={syncingAll || configuredCount === 0}
          onClick={handleSyncAll}
          className="lt-btn-primary px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <RefreshCw size={14} className={syncingAll ? 'animate-spin' : ''} />
          {syncingAll
            ? 'Synchronisiere...'
            : `Alle synchronisieren (${configuredCount})`}
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-start gap-2.5 border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
          ) : (
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
          )}
          <span className="leading-relaxed">{feedback.text}</span>
        </div>
      )}

      {/* Exchange Cards */}
      {loading ? (
        <div className="lt-card rounded-2xl p-8 text-center text-sm lt-muted">
          Lade Börsen-Schnittstellen...
        </div>
      ) : (
        <div className="space-y-3">
          {exchanges.map((ex) => {
            const isOpen = expandedId === ex.id;
            const busy = busyMap[ex.id];
            const draft = drafts[ex.id] || {};
            return (
              <div key={ex.id} className="lt-card rounded-2xl overflow-hidden border lt-border">
                <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display font-bold text-sm lt-heading">{ex.name}</span>
                      <span className="lt-badge-info text-[10px] px-2 py-0.5 rounded font-medium">
                        Kostenlos · Read-Only
                      </span>
                      {ex.configured ? (
                        <span className="text-[10px] px-2 py-0.5 rounded font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          Verbunden ({ex.apiKeyMasked})
                        </span>
                      ) : (
                        <span className="lt-card-subtle text-[10px] px-2 py-0.5 rounded lt-muted">
                          Nicht eingerichtet
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] lt-muted mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>Letzter Sync: {formatLastSync(ex.lastSyncAt)}</span>
                      {ex.lastSyncAdded != null && (
                        <span>
                          Zuletzt: +{ex.lastSyncAdded} neu ({ex.lastSyncTotal ?? 0} geprüft)
                        </span>
                      )}
                    </div>
                    {ex.lastError && (
                      <div className="text-[11px] text-rose-500 mt-1 truncate" title={ex.lastError}>
                        Letzter Fehler: {ex.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {ex.configured && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => handleSync(ex)}
                        className="lt-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={13} className={busy === 'sync' ? 'animate-spin' : ''} />
                        {busy === 'sync' ? 'Sync...' : 'Sync'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : ex.id)}
                      className="lt-card-subtle px-3 py-1.5 rounded-lg text-xs font-medium lt-text flex items-center gap-1.5 cursor-pointer hover:opacity-85 border lt-border"
                    >
                      <KeyRound size={13} />
                      <span>{ex.configured ? 'Verwalten' : 'Einrichten'}</span>
                      {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="px-4 sm:px-5 pb-5 pt-3 border-t lt-border lt-card-subtle space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs lt-muted bg-sky-500/5 border border-sky-500/20 rounded-xl p-3">
                      <div className="flex items-start gap-2">
                        <ShieldCheck size={15} className="lt-primary-text shrink-0 mt-0.5" />
                        <span className="leading-relaxed">{ex.readonlyHint}</span>
                      </div>
                      <a
                        href={ex.docsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="lt-primary-text hover:underline font-medium flex items-center gap-1 shrink-0"
                      >
                        API-Key öffnen <ExternalLink size={12} />
                      </a>
                    </div>

                    <div className="grid grid-cols-1 gap-3">
                      {ex.fields.map((field) => (
                        <div key={field.key}>
                          <label className="block text-xs font-medium lt-text mb-1">
                            {field.label}
                            {ex.configured && field.secret && (
                              <span className="lt-muted font-normal ml-1.5">
                                (leer lassen, um gespeicherten Wert zu behalten)
                              </span>
                            )}
                          </label>
                          {field.multiline ? (
                            <textarea
                              rows={3}
                              value={draft[field.key] ?? ''}
                              onChange={(e) => setDraftField(ex.id, field.key, e.target.value)}
                              placeholder={field.placeholder}
                              className="w-full rounded-xl px-3 py-2 text-xs font-mono lt-card border lt-border lt-text focus:outline-none"
                            />
                          ) : (
                            <input
                              type={field.secret ? 'password' : 'text'}
                              value={draft[field.key] ?? ''}
                              onChange={(e) => setDraftField(ex.id, field.key, e.target.value)}
                              placeholder={field.placeholder}
                              autoComplete="off"
                              className="w-full rounded-xl px-3 py-2 text-xs font-mono lt-card border lt-border lt-text focus:outline-none"
                            />
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() => handleSave(ex)}
                          className="lt-btn-primary px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {busy === 'save' ? 'Speichere...' : 'Lokal speichern'}
                        </button>
                        {ex.configured && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => handleTest(ex)}
                            className="lt-card px-3.5 py-2 rounded-xl text-xs font-medium lt-text border lt-border cursor-pointer hover:opacity-85 disabled:opacity-50"
                          >
                            {busy === 'test' ? 'Prüfe...' : 'Verbindung testen'}
                          </button>
                        )}
                      </div>

                      {ex.configured && (
                        <button
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() => handleDelete(ex)}
                          className="text-xs text-rose-500 hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={13} /> Zugangsdaten entfernen
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* CSV-only exchanges info */}
      {csvOnly.length > 0 && (
        <div className="lt-card rounded-2xl p-4 sm:p-5">
          <h5 className="text-xs font-bold lt-heading flex items-center gap-1.5 mb-2.5">
            <Info size={14} className="lt-primary-text" />
            Börsen & Wallets ohne kostenlose Retail-API (weiterhin CSV / Blockchain-Scan)
          </h5>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {csvOnly.map((item) => (
              <div key={item.id} className="lt-card-subtle rounded-xl p-3 text-xs">
                <div className="font-semibold lt-text mb-1">{item.name}</div>
                <p className="lt-muted leading-relaxed text-[11px]">{item.reason}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
