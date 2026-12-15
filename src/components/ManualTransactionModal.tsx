import React, { useState, useEffect, useMemo } from 'react';
import { X, Save, PenLine, Plus, AlertCircle } from 'lucide-react';
import type { Transaction } from '../utils/db';

interface ManualTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (tx: Transaction) => void;
  editTransaction?: Transaction | null;
  prefillData?: { asset: string; amount: number; exchange: string; timestamp: string } | null;
  existingExchanges: string[];
  existingAssets: string[];
}

const TX_TYPES: { value: Transaction['type']; label: string }[] = [
  { value: 'BUY', label: 'Kauf' },
  { value: 'SELL', label: 'Verkauf' },
  { value: 'TRANSFER_IN', label: 'Eingang' },
  { value: 'TRANSFER_OUT', label: 'Ausgang' },
  { value: 'STAKING', label: 'Staking' },
  { value: 'AIRDROP', label: 'Airdrop' },
  { value: 'FEE', label: 'Gebühr (Abgang)' },
];

const generateManualId = (): string => {
  const ts = Date.now();
  const rand = Math.random().toString(36).substring(2, 8);
  return `manual_${ts}_${rand}`;
};

const toLocalDatetimeString = (isoStr?: string): string => {
  if (!isoStr) {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  }
  const d = new Date(isoStr);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export const ManualTransactionModal: React.FC<ManualTransactionModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editTransaction,
  prefillData,
  existingExchanges,
  existingAssets,
}) => {
  const isEditing = !!editTransaction;

  const [exchange, setExchange] = useState('');
  const [datetime, setDatetime] = useState('');
  const [txType, setTxType] = useState<Transaction['type']>('BUY');
  const [asset, setAsset] = useState('');
  const [amount, setAmount] = useState('');
  const [pricePerUnit, setPricePerUnit] = useState('');
  const [totalValue, setTotalValue] = useState('');
  const [fee, setFee] = useState('0');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [lastEdited, setLastEdited] = useState<'price' | 'total' | null>(null);

  const exchangeSuggestions = useMemo(() => {
    return [...new Set(existingExchanges)].filter(Boolean).sort();
  }, [existingExchanges]);

  const assetSuggestions = useMemo(() => {
    return [...new Set(existingAssets)].filter(Boolean).sort();
  }, [existingAssets]);

  useEffect(() => {
    if (!isOpen) return;

    if (editTransaction) {
      setExchange(editTransaction.exchange);
      setDatetime(toLocalDatetimeString(editTransaction.timestamp));
      setTxType(editTransaction.type);
      setAsset(editTransaction.asset);
      setAmount(String(editTransaction.amount));
      setPricePerUnit(
        editTransaction.priceEur > 0 && editTransaction.amount > 0
          ? String(editTransaction.priceEur / editTransaction.amount)
          : ''
      );
      setTotalValue(editTransaction.priceEur > 0 ? String(editTransaction.priceEur) : '');
      setFee(String(editTransaction.feeEur));
      setNotes(editTransaction.notes || '');
    } else if (prefillData) {
      setExchange(prefillData.exchange);
      setDatetime(toLocalDatetimeString(prefillData.timestamp));
      setTxType('BUY');
      setAsset(prefillData.asset);
      setAmount(prefillData.amount > 0 ? String(prefillData.amount) : '');
      setPricePerUnit('');
      setTotalValue('');
      setFee('0');
      setNotes(`Korrektur: Fehlende Anschaffung für ${prefillData.asset}`);
    } else {
      setExchange('');
      setDatetime(toLocalDatetimeString());
      setTxType('BUY');
      setAsset('');
      setAmount('');
      setPricePerUnit('');
      setTotalValue('');
      setFee('0');
      setNotes('');
    }
    setErrors({});
    setLastEdited(null);
  }, [isOpen, editTransaction, prefillData]);

  useEffect(() => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) return;

    if (lastEdited === 'price') {
      const price = parseFloat(pricePerUnit);
      if (price > 0) {
        setTotalValue((amt * price).toFixed(2));
      }
    } else if (lastEdited === 'total') {
      const total = parseFloat(totalValue);
      if (total > 0) {
        setPricePerUnit((total / amt).toFixed(6));
      }
    }
  }, [amount, pricePerUnit, totalValue, lastEdited]);

  const validate = (): boolean => {
    const errs: Record<string, string> = {};

    if (!exchange.trim()) errs.exchange = 'Börse/Wallet ist erforderlich';
    if (!datetime) errs.datetime = 'Datum ist erforderlich';
    if (!asset.trim()) errs.asset = 'Asset ist erforderlich';

    const amt = parseFloat(amount);
    if (!amount || isNaN(amt) || amt <= 0) errs.amount = 'Gültige Menge erforderlich';

    const feeVal = parseFloat(fee);
    if (fee && (isNaN(feeVal) || feeVal < 0)) errs.fee = 'Gebühr muss ≥ 0 sein';

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = () => {
    if (!validate()) return;

    const parsedAmount = parseFloat(amount);
    const parsedTotal = parseFloat(totalValue) || 0;
    const parsedFee = parseFloat(fee) || 0;

    const tx: Transaction = {
      id: editTransaction?.id || generateManualId(),
      timestamp: new Date(datetime).toISOString(),
      type: txType,
      asset: asset.trim().toUpperCase(),
      amount: parsedAmount,
      priceEur: parsedTotal,
      feeEur: parsedFee,
      exchange: exchange.trim(),
      notes: notes.trim() || (isEditing ? editTransaction?.notes : 'Manuell erstellt'),
    };

    onSave(tx);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center lt-backdrop p-4" onClick={onClose}>
      <div
        className="lt-modal w-full max-w-lg rounded-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 pb-3 border-b lt-border">
          <h3 className="font-display text-lg font-bold lt-heading flex items-center gap-2">
            {isEditing ? (
              <>
                <PenLine size={18} className="lt-primary-text" /> Transaktion bearbeiten
              </>
            ) : (
              <>
                <Plus size={18} className="lt-primary-text" /> Transaktion hinzufügen
              </>
            )}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="lt-btn-secondary rounded-lg p-1.5"
            aria-label="Schließen"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form */}
        <div className="p-5 space-y-4">
          {/* Row 1: Exchange + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs lt-muted mb-1.5 font-medium">Börse / Wallet *</label>
              <input
                type="text"
                list="exchange-suggestions"
                value={exchange}
                onChange={(e) => setExchange(e.target.value)}
                placeholder="z.B. Coinbase"
                className={`lt-input w-full rounded-xl p-2.5 text-sm ${errors.exchange ? 'border-rose-500' : ''}`}
              />
              <datalist id="exchange-suggestions">
                {exchangeSuggestions.map((ex) => (
                  <option key={ex} value={ex} />
                ))}
              </datalist>
              {errors.exchange && (
                <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                  <AlertCircle size={11} /> {errors.exchange}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs lt-muted mb-1.5 font-medium">Datum &amp; Uhrzeit *</label>
              <input
                type="datetime-local"
                value={datetime}
                onChange={(e) => setDatetime(e.target.value)}
                className={`lt-input w-full rounded-xl p-2.5 text-sm ${errors.datetime ? 'border-rose-500' : ''}`}
              />
              {errors.datetime && (
                <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                  <AlertCircle size={11} /> {errors.datetime}
                </p>
              )}
            </div>
          </div>

          {/* Row 2: Type + Asset */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs lt-muted mb-1.5 font-medium">Transaktionstyp *</label>
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value as Transaction['type'])}
                className="lt-input w-full rounded-xl p-2.5 text-sm cursor-pointer"
              >
                {TX_TYPES.map((t) => (
                  <option key={t.value} value={t.value} className="lt-select-option">
                    {t.label} ({t.value})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs lt-muted mb-1.5 font-medium">Asset / Coin *</label>
              <input
                type="text"
                list="asset-suggestions"
                value={asset}
                onChange={(e) => setAsset(e.target.value.toUpperCase())}
                placeholder="z.B. ETH, LINK, BTC"
                className={`lt-input w-full rounded-xl p-2.5 text-sm uppercase ${errors.asset ? 'border-rose-500' : ''}`}
              />
              <datalist id="asset-suggestions">
                {assetSuggestions.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
              {errors.asset && (
                <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                  <AlertCircle size={11} /> {errors.asset}
                </p>
              )}
            </div>
          </div>

          {/* Row 3: Amount */}
          <div>
            <label className="block text-xs lt-muted mb-1.5 font-medium">Menge *</label>
            <input
              type="number"
              step="any"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="z.B. 0.082"
              className={`lt-input w-full rounded-xl p-2.5 text-sm font-mono ${errors.amount ? 'border-rose-500' : ''}`}
            />
            {errors.amount && (
              <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                <AlertCircle size={11} /> {errors.amount}
              </p>
            )}
          </div>

          {/* Row 4: Price per Unit + Total Value */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs lt-muted mb-1.5 font-medium">Preis pro Einheit (EUR)</label>
              <input
                type="number"
                step="any"
                min="0"
                value={pricePerUnit}
                onChange={(e) => {
                  setPricePerUnit(e.target.value);
                  setLastEdited('price');
                }}
                placeholder="z.B. 2500.00"
                className="lt-input w-full rounded-xl p-2.5 text-sm font-mono"
              />
              <p className="text-[10px] lt-muted mt-1">Automatisch berechnet wenn Gesamtwert eingegeben</p>
            </div>
            <div>
              <label className="block text-xs lt-muted mb-1.5 font-medium">Gesamtwert (EUR)</label>
              <input
                type="number"
                step="any"
                min="0"
                value={totalValue}
                onChange={(e) => {
                  setTotalValue(e.target.value);
                  setLastEdited('total');
                }}
                placeholder="z.B. 205.00"
                className="lt-input w-full rounded-xl p-2.5 text-sm font-mono"
              />
              <p className="text-[10px] lt-muted mt-1">Automatisch berechnet wenn Stückpreis eingegeben</p>
            </div>
          </div>

          {/* Row 5: Fee */}
          <div>
            <label className="block text-xs lt-muted mb-1.5 font-medium">Gebühr (EUR)</label>
            <input
              type="number"
              step="any"
              min="0"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              placeholder="0.00"
              className={`lt-input w-full rounded-xl p-2.5 text-sm font-mono ${errors.fee ? 'border-rose-500' : ''}`}
            />
            {errors.fee && (
              <p className="text-xs text-rose-500 mt-1 flex items-center gap-1">
                <AlertCircle size={11} /> {errors.fee}
              </p>
            )}
          </div>

          {/* Row 6: Notes */}
          <div>
            <label className="block text-xs lt-muted mb-1.5 font-medium">Notiz</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="z.B. Coinbase Earn Rewards, Transfer von Bitpanda"
              className="lt-input w-full rounded-xl p-2.5 text-sm"
            />
          </div>

          {/* Preview */}
          {asset && amount && parseFloat(amount) > 0 && (
            <div className="lt-card-subtle rounded-xl p-3">
              <p className="text-xs lt-muted">
                <span className="font-semibold lt-heading">Vorschau: </span>
                {TX_TYPES.find((t) => t.value === txType)?.label || txType}{' '}
                <span className="font-mono font-bold lt-heading">
                  {parseFloat(amount).toFixed(8)} {asset.toUpperCase()}
                </span>
                {totalValue && parseFloat(totalValue) > 0 && (
                  <>
                    {' '}
                    zum Wert von <span className="font-mono font-bold text-emerald-500">{parseFloat(totalValue).toFixed(2)} €</span>
                  </>
                )}
                {exchange && (
                  <>
                    {' '}
                    bei <span className="font-semibold lt-primary-text">{exchange}</span>
                  </>
                )}
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 p-5 pt-3 border-t lt-border">
          <button type="button" onClick={onClose} className="lt-btn-secondary rounded-xl px-4 py-2.5 text-xs">
            Abbrechen
          </button>
          <button type="button" onClick={handleSubmit} className="lt-btn-primary rounded-xl px-5 py-2.5 text-xs flex items-center gap-2">
            <Save size={14} />
            {isEditing ? 'Änderungen speichern' : 'Transaktion speichern'}
          </button>
        </div>
      </div>
    </div>
  );
};
