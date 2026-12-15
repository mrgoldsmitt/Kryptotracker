import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Repeat,
  Plus,
  Play,
  Pause,
  Trash2,
  Edit2,
  Calendar,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  X,
  CheckCircle2,
  Coins,
} from 'lucide-react';
import { BackendAPI, type SavingsExecution, type SavingsPlan } from '../utils/api';

interface SavingsPlansProps {
  onTransactionsUpdated?: () => void;
}

const CURRENCIES: ('EUR' | 'USD' | 'CHF' | 'GBP')[] = ['EUR', 'USD', 'CHF', 'GBP'];
const FREQUENCIES: { value: SavingsPlan['frequency']; label: string }[] = [
  { value: 'daily', label: 'Täglich' },
  { value: 'weekly', label: 'Wöchentlich' },
  { value: 'biweekly', label: 'Alle 14 Tage' },
  { value: 'monthly', label: 'Monatlich' },
  { value: 'quarterly', label: 'Vierteljährlich' },
];

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

export const SavingsPlans: React.FC<SavingsPlansProps> = ({ onTransactionsUpdated }) => {
  const [plans, setPlans] = useState<SavingsPlan[]>([]);
  const [fxRates, setFxRates] = useState<Record<string, number>>({ EUR: 1, USD: 1.08, CHF: 0.94, GBP: 0.85 });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [expandedPlanId, setExpandedPlanId] = useState<string | null>(null);
  const [executionsByPlan, setExecutionsByPlan] = useState<Record<string, SavingsExecution[]>>({});
  const [executingId, setExecutingId] = useState<string | null>(null);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SavingsPlan | null>(null);
  const [name, setName] = useState('');
  const [asset, setAsset] = useState('BTC');
  const [amount, setAmount] = useState('100');
  const [currency, setCurrency] = useState<'EUR' | 'USD' | 'CHF' | 'GBP'>('EUR');
  const [frequency, setFrequency] = useState<SavingsPlan['frequency']>('monthly');
  const [executionDay, setExecutionDay] = useState('1');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [exchange, setExchange] = useState('Bitvavo Sparplan');
  const [feePercent, setFeePercent] = useState('0.25');
  const [feeFixed, setFeeFixed] = useState('0');
  const [autoRecordToLedger, setAutoRecordToLedger] = useState(true);

  const loadPlans = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await BackendAPI.getSavingsPlans();
      setPlans(res.plans || []);
      if (res.fxRates) setFxRates(res.fxRates);
    } catch (err: any) {
      setErrorMsg(err.message || 'Sparpläne konnten nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlans();
  }, [loadPlans]);

  const openCreateModal = () => {
    setEditingPlan(null);
    setName('Bitcoin Sparplan');
    setAsset('BTC');
    setAmount('100');
    setCurrency('EUR');
    setFrequency('monthly');
    setExecutionDay('1');
    setStartDate(new Date().toISOString().slice(0, 10));
    setEndDate('');
    setExchange('Bitvavo Sparplan');
    setFeePercent('0.25');
    setFeeFixed('0');
    setAutoRecordToLedger(true);
    setIsModalOpen(true);
  };

  const openEditModal = (p: SavingsPlan) => {
    setEditingPlan(p);
    setName(p.name);
    setAsset(p.asset);
    setAmount(String(p.amount));
    setCurrency(p.currency);
    setFrequency(p.frequency);
    setExecutionDay(String(p.executionDay));
    setStartDate(p.startDate.slice(0, 10));
    setEndDate(p.endDate ? p.endDate.slice(0, 10) : '');
    setExchange(p.exchange);
    setFeePercent(String(p.feePercent));
    setFeeFixed(String(p.feeFixed));
    setAutoRecordToLedger(p.autoRecordToLedger);
    setIsModalOpen(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!name.trim() || !asset.trim() || isNaN(amt) || amt <= 0) {
      alert('Bitte Name, Asset und einen gültigen Betrag > 0 angeben.');
      return;
    }

    const payload = {
      name: name.trim(),
      asset: asset.trim().toUpperCase(),
      amount: amt,
      currency,
      frequency,
      executionDay: Math.max(1, parseInt(executionDay, 10) || 1),
      startDate,
      endDate: endDate || null,
      exchange: exchange.trim() || 'Sparplan',
      feePercent: Math.max(0, parseFloat(feePercent) || 0),
      feeFixed: Math.max(0, parseFloat(feeFixed) || 0),
      active: editingPlan ? editingPlan.active : true,
      autoRecordToLedger,
    };

    try {
      if (editingPlan) {
        await BackendAPI.updateSavingsPlan(editingPlan.id, payload);
      } else {
        await BackendAPI.createSavingsPlan(payload);
      }
      setIsModalOpen(false);
      await loadPlans();
    } catch (err: any) {
      alert('Fehler beim Speichern: ' + err.message);
    }
  };

  const handleToggleActive = async (p: SavingsPlan) => {
    try {
      await BackendAPI.updateSavingsPlan(p.id, {
        name: p.name,
        asset: p.asset,
        amount: p.amount,
        currency: p.currency,
        frequency: p.frequency,
        executionDay: p.executionDay,
        startDate: p.startDate,
        endDate: p.endDate ?? null,
        exchange: p.exchange,
        feePercent: p.feePercent,
        feeFixed: p.feeFixed,
        active: !p.active,
        autoRecordToLedger: p.autoRecordToLedger,
      });
      await loadPlans();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleDelete = async (p: SavingsPlan) => {
    if (!confirm(`Sparplan "${p.name}" wirklich löschen? (Bereits verbuchte Ledger-Transaktionen bleiben erhalten.)`)) {
      return;
    }
    try {
      await BackendAPI.deleteSavingsPlan(p.id);
      await loadPlans();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleExecuteNow = async (p: SavingsPlan) => {
    setExecutingId(p.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await BackendAPI.executeSavingsPlan(p.id);
      setStatusMsg(
        `Sparplan "${p.name}" ausgeführt: +${res.execution.assetAmount.toFixed(6)} ${res.execution.asset} für €${res.execution.eurAmount.toFixed(2)} (Kurs €${res.execution.assetPriceEur.toFixed(2)}).`
      );
      await loadPlans();
      if (expandedPlanId === p.id) {
        const execRes = await BackendAPI.getSavingsExecutions(p.id);
        setExecutionsByPlan((prev) => ({ ...prev, [p.id]: execRes.executions }));
      }
      onTransactionsUpdated?.();
    } catch (err: any) {
      setErrorMsg('Ausführung fehlgeschlagen: ' + err.message);
    } finally {
      setExecutingId(null);
    }
  };

  const handleToggleExecutions = async (planId: string) => {
    if (expandedPlanId === planId) {
      setExpandedPlanId(null);
      return;
    }
    setExpandedPlanId(planId);
    try {
      const res = await BackendAPI.getSavingsExecutions(planId);
      setExecutionsByPlan((prev) => ({ ...prev, [planId]: res.executions || [] }));
    } catch {
      // ignore
    }
  };

  const summary = useMemo(() => {
    let activeCount = 0;
    let monthlyEur = 0;
    let totalInvested = 0;
    let totalValue = 0;
    for (const p of plans) {
      if (p.active) {
        activeCount++;
        monthlyEur += p.stats?.monthlyEquivalentEur || 0;
      }
      totalInvested += p.stats?.totalInvestedEur || 0;
      totalValue += p.stats?.currentValueEur || 0;
    }
    const pnl = totalValue - totalInvested;
    const pnlPct = totalInvested > 0 ? (pnl / totalInvested) * 100 : 0;
    return { activeCount, monthlyEur, totalInvested, totalValue, pnl, pnlPct };
  }, [plans]);

  const previewEur = useMemo(() => {
    const amt = parseFloat(amount) || 0;
    const rate = currency === 'EUR' ? 1 : 1 / (fxRates[currency] || 1);
    const grossEur = amt * rate;
    const fee = grossEur * ((parseFloat(feePercent) || 0) / 100) + (parseFloat(feeFixed) || 0) * rate;
    return { grossEur, netEur: Math.max(0, grossEur - fee), fee };
  }, [amount, currency, feePercent, feeFixed, fxRates]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="lt-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold lt-heading flex items-center gap-2">
            <Repeat className="lt-primary-text shrink-0" size={20} />
            Krypto-Sparpläne (DCA)
          </h2>
          <p className="text-xs lt-muted mt-0.5">
            Richte wiederkehrende Sparpläne in EUR, USD, CHF oder GBP ein – mit automatischer Buchung ins Steuer-Ledger zum Live-Kurs.
          </p>
        </div>

        <button type="button" onClick={openCreateModal} className="lt-btn-primary px-4 py-2.5 rounded-xl text-xs flex items-center gap-1.5">
          <Plus size={15} /> Neuer Sparplan
        </button>
      </div>

      {statusMsg && (
        <div className="lt-badge-success rounded-xl p-3.5 text-xs flex items-center gap-2">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && <div className="lt-badge-danger rounded-xl p-3.5 text-xs">{errorMsg}</div>}

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="lt-card rounded-2xl p-5">
          <span className="text-xs font-semibold lt-muted uppercase tracking-wider">Aktive Sparpläne</span>
          <h3 className="font-display text-2xl font-bold lt-heading mt-2">{summary.activeCount}</h3>
          <p className="text-xs lt-muted mt-1">{plans.length} insgesamt angelegt</p>
        </div>
        <div className="lt-card rounded-2xl p-5">
          <span className="text-xs font-semibold lt-muted uppercase tracking-wider">Monatliche Sparrate</span>
          <h3 className="font-display text-2xl font-bold lt-heading mt-2">
            €{summary.monthlyEur.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </h3>
          <p className="text-xs lt-muted mt-1">Umgerechnet via EZB-Referenzkurs</p>
        </div>
        <div className="lt-card rounded-2xl p-5">
          <span className="text-xs font-semibold lt-muted uppercase tracking-wider">Bisher investiert</span>
          <h3 className="font-display text-2xl font-bold lt-heading mt-2">
            €{summary.totalInvested.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </h3>
          <p className="text-xs lt-muted mt-1">Summe aller Sparplan-Käufe</p>
        </div>
        <div className="lt-card rounded-2xl p-5">
          <span className="text-xs font-semibold lt-muted uppercase tracking-wider">Aktueller Sparplan-Wert</span>
          <h3 className="font-display text-2xl font-bold lt-heading mt-2">
            €{summary.totalValue.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </h3>
          <p className={`text-xs font-mono font-semibold mt-1 ${summary.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
            {summary.pnl >= 0 ? '+' : ''}€{summary.pnl.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({summary.pnlPct >= 0 ? '+' : ''}{summary.pnlPct.toFixed(1)}%)
          </p>
        </div>
      </div>

      {/* Plans list */}
      {loading ? (
        <div className="lt-card rounded-2xl p-10 text-center text-xs lt-muted">Lade Sparpläne...</div>
      ) : plans.length === 0 ? (
        <div className="lt-card rounded-2xl p-10 text-center space-y-3">
          <Coins className="mx-auto lt-primary-text" size={32} />
          <h4 className="font-display text-base font-bold lt-heading">Noch keine Sparpläne eingerichtet</h4>
          <p className="text-xs lt-muted max-w-md mx-auto">
            Erstelle deinen ersten Sparplan (z. B. 100 € monatlich in BTC oder 50 USD wöchentlich in ETH) und verfolge deinen Durchschnittskurs (DCA).
          </p>
          <button type="button" onClick={openCreateModal} className="lt-btn-primary px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5">
            <Plus size={14} /> Ersten Sparplan anlegen
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {plans.map((p) => {
            const st = p.stats;
            const freqLabel = FREQUENCIES.find((f) => f.value === p.frequency)?.label || p.frequency;
            const isExpanded = expandedPlanId === p.id;
            const execs = executionsByPlan[p.id] || [];

            return (
              <div key={p.id} className="lt-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="lt-badge-info font-mono font-bold text-xs px-2.5 py-0.5 rounded-lg">{p.asset}</span>
                      <h3 className="font-display text-base font-bold lt-heading">{p.name}</h3>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${p.active ? 'lt-badge-success' : 'lt-badge-warning'}`}>
                        {p.active ? 'Aktiv' : 'Pausiert'}
                      </span>
                      {p.autoRecordToLedger && (
                        <span className="lt-badge-purple px-2 py-0.5 rounded text-[10px] font-semibold">Auto-Ledger</span>
                      )}
                    </div>
                    <p className="text-xs lt-muted flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        <strong className="lt-text">
                          {p.amount.toLocaleString('de-DE', { minimumFractionDigits: 2 })} {p.currency}
                        </strong>{' '}
                        &bull; {freqLabel}
                      </span>
                      <span>Börse: {p.exchange}</span>
                      <span>
                        Gebühr: {p.feePercent}%{p.feeFixed > 0 ? ` + ${p.feeFixed} ${p.currency}` : ''}
                      </span>
                      {st?.nextExecutionDate && (
                        <span className="flex items-center gap-1">
                          <Calendar size={12} /> Nächste Ausführung: <strong>{new Date(st.nextExecutionDate).toLocaleDateString('de-DE')}</strong>
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleExecuteNow(p)}
                      disabled={executingId === p.id}
                      className="lt-btn-primary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5"
                    >
                      <TrendingUp size={13} />
                      {executingId === p.id ? 'Buche...' : 'Jetzt ausführen'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleActive(p)}
                      className="lt-btn-secondary p-2 rounded-xl text-xs"
                      title={p.active ? 'Pausieren' : 'Aktivieren'}
                    >
                      {p.active ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(p)}
                      className="lt-btn-secondary p-2 rounded-xl text-xs"
                      title="Bearbeiten"
                    >
                      <Edit2 size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(p)}
                      className="lt-badge-danger p-2 rounded-xl text-xs cursor-pointer"
                      title="Löschen"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Stats Row */}
                {st && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t lt-border text-xs">
                    <div className="lt-card-subtle rounded-xl p-2.5">
                      <span className="text-[10px] lt-muted uppercase block">Ausführungen</span>
                      <strong className="lt-heading font-mono">{st.executionCount}x</strong>
                    </div>
                    <div className="lt-card-subtle rounded-xl p-2.5">
                      <span className="text-[10px] lt-muted uppercase block">Bestand ({p.asset})</span>
                      <strong className="lt-heading font-mono">{st.totalAssetAmount.toLocaleString('de-DE', { maximumFractionDigits: 6 })}</strong>
                    </div>
                    <div className="lt-card-subtle rounded-xl p-2.5">
                      <span className="text-[10px] lt-muted uppercase block">Ø-Kaufpreis (DCA)</span>
                      <strong className="lt-heading font-mono">
                        {st.avgBuyPriceEur > 0 ? `€${st.avgBuyPriceEur.toLocaleString('de-DE', { minimumFractionDigits: 2 })}` : '—'}
                      </strong>
                    </div>
                    <div className="lt-card-subtle rounded-xl p-2.5">
                      <span className="text-[10px] lt-muted uppercase block">Investiert</span>
                      <strong className="lt-heading font-mono">€{st.totalInvestedEur.toLocaleString('de-DE', { minimumFractionDigits: 2 })}</strong>
                    </div>
                    <div className="lt-card-subtle rounded-xl p-2.5">
                      <span className="text-[10px] lt-muted uppercase block">Aktueller Wert</span>
                      <strong className={`font-mono ${st.pnlEur >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                        €{st.currentValueEur.toLocaleString('de-DE', { minimumFractionDigits: 2 })}
                      </strong>
                    </div>
                  </div>
                )}

                {/* Executions accordion */}
                <div>
                  <button
                    type="button"
                    onClick={() => handleToggleExecutions(p.id)}
                    className="text-xs lt-primary-text font-semibold flex items-center gap-1 cursor-pointer hover:underline"
                  >
                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    Ausführungs-Historie anzeigen ({st?.executionCount || 0})
                  </button>

                  {isExpanded && (
                    <div className="mt-3 overflow-x-auto border lt-border rounded-xl">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="lt-table-header border-b lt-border">
                            <th className="p-2.5">Datum</th>
                            <th className="p-2.5 text-right">Betrag</th>
                            <th className="p-2.5 text-right">EUR-Wert</th>
                            <th className="p-2.5 text-right">Gebühr</th>
                            <th className="p-2.5 text-right">Kurs</th>
                            <th className="p-2.5 text-right">Erhalten ({p.asset})</th>
                          </tr>
                        </thead>
                        <tbody className="lt-table-divider">
                          {execs.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="p-4 text-center lt-muted">
                                Noch keine Ausführungen vorhanden.
                              </td>
                            </tr>
                          ) : (
                            execs.map((ex) => (
                              <tr key={ex.id} className="lt-table-row">
                                <td className="p-2.5 font-mono lt-muted">{new Date(ex.executedAt).toLocaleString('de-DE')}</td>
                                <td className="p-2.5 text-right font-mono lt-text">
                                  {ex.fiatAmount.toFixed(2)} {ex.currency}
                                </td>
                                <td className="p-2.5 text-right font-mono lt-text">€{ex.eurAmount.toFixed(2)}</td>
                                <td className="p-2.5 text-right font-mono lt-muted">€{ex.feeEur.toFixed(2)}</td>
                                <td className="p-2.5 text-right font-mono lt-text">€{ex.assetPriceEur.toFixed(2)}</td>
                                <td className="p-2.5 text-right font-mono font-bold text-emerald-500">
                                  +{ex.assetAmount.toFixed(6)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create/Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center lt-backdrop p-4" onClick={() => setIsModalOpen(false)}>
          <form
            onSubmit={handleSavePlan}
            onClick={(e) => e.stopPropagation()}
            className="lt-modal w-full max-w-lg rounded-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between p-5 pb-3 border-b lt-border">
              <h3 className="font-display text-lg font-bold lt-heading">
                {editingPlan ? 'Sparplan bearbeiten' : 'Neuen Sparplan anlegen'}
              </h3>
              <button type="button" onClick={() => setIsModalOpen(false)} className="lt-btn-secondary p-1.5 rounded-lg">
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs lt-muted mb-1">Sparplan-Name *</label>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm" required />
                </div>
                <div>
                  <label className="block text-xs lt-muted mb-1">Krypto-Asset *</label>
                  <input type="text" value={asset} onChange={(e) => setAsset(e.target.value.toUpperCase())} className="lt-input w-full rounded-xl p-2.5 text-sm uppercase font-mono" required />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs lt-muted mb-1">Sparbetrag *</label>
                  <input type="number" step="any" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm font-mono" required />
                </div>
                <div>
                  <label className="block text-xs lt-muted mb-1">Währung</label>
                  <select value={currency} onChange={(e) => setCurrency(e.target.value as any)} className="lt-input w-full rounded-xl p-2.5 text-sm">
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c} className="lt-select-option">
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs lt-muted mb-1">Häufigkeit</label>
                  <select value={frequency} onChange={(e) => setFrequency(e.target.value as any)} className="lt-input w-full rounded-xl p-2.5 text-sm">
                    {FREQUENCIES.map((f) => (
                      <option key={f.value} value={f.value} className="lt-select-option">
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs lt-muted mb-1">
                    {frequency === 'weekly' || frequency === 'biweekly' ? 'Wochentag' : 'Ausführungstag (1–28)'}
                  </label>
                  {frequency === 'weekly' || frequency === 'biweekly' ? (
                    <select value={executionDay} onChange={(e) => setExecutionDay(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm">
                      {WEEKDAYS.map((wd, idx) => (
                        <option key={wd} value={idx + 1} className="lt-select-option">
                          {wd}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input type="number" min="1" max="28" value={executionDay} onChange={(e) => setExecutionDay(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm font-mono" />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs lt-muted mb-1">Startdatum</label>
                  <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm" required />
                </div>
                <div>
                  <label className="block text-xs lt-muted mb-1">Enddatum (optional)</label>
                  <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs lt-muted mb-1">Börse / Wallet</label>
                  <input type="text" value={exchange} onChange={(e) => setExchange(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs lt-muted mb-1">Gebühr (%)</label>
                  <input type="number" step="any" min="0" value={feePercent} onChange={(e) => setFeePercent(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm font-mono" />
                </div>
                <div>
                  <label className="block text-xs lt-muted mb-1">Fixgebühr ({currency})</label>
                  <input type="number" step="any" min="0" value={feeFixed} onChange={(e) => setFeeFixed(e.target.value)} className="lt-input w-full rounded-xl p-2.5 text-sm font-mono" />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs lt-text cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={autoRecordToLedger}
                  onChange={(e) => setAutoRecordToLedger(e.target.checked)}
                  className="rounded"
                />
                Automatisch als Kauf (BUY) ins Steuer-Ledger verbuchen
              </label>

              <div className="lt-card-subtle rounded-xl p-3 text-xs lt-muted">
                <strong className="lt-heading">Vorschau pro Ausführung:</strong> €{previewEur.grossEur.toFixed(2)} brutto &rarr;{' '}
                Gebühren €{previewEur.fee.toFixed(2)} &rarr;{' '}
                <strong className="lt-primary-text">€{previewEur.netEur.toFixed(2)} netto</strong> in {asset}
              </div>
            </div>

            <div className="flex justify-end gap-3 p-5 pt-3 border-t lt-border">
              <button type="button" onClick={() => setIsModalOpen(false)} className="lt-btn-secondary px-4 py-2 rounded-xl text-xs">
                Abbrechen
              </button>
              <button type="submit" className="lt-btn-primary px-5 py-2 rounded-xl text-xs">
                {editingPlan ? 'Speichern' : 'Sparplan erstellen'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
