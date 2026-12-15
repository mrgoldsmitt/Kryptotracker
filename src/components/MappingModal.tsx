import React, { useState, useEffect } from 'react';
import { X, Play, AlertCircle } from 'lucide-react';
import type { Transaction } from '../utils/db';

interface MappingModalProps {
  isOpen: boolean;
  onClose: () => void;
  headers: string[];
  sampleRows: Record<string, string>[];
  onConfirm: (mapping: {
    timestampCol: string;
    typeCol: string;
    assetCol: string;
    amountCol: string;
    priceEurCol: string;
    feeEurCol: string;
    exchangeName: string;
    typeMapping: Record<string, Transaction['type']>;
  }) => void;
}

export const MappingModal: React.FC<MappingModalProps> = ({
  isOpen,
  onClose,
  headers,
  sampleRows,
  onConfirm,
}) => {
  const [exchangeName, setExchangeName] = useState('Generic Wallet');

  const [timestampCol, setTimestampCol] = useState('');
  const [typeCol, setTypeCol] = useState('');
  const [assetCol, setAssetCol] = useState('');
  const [amountCol, setAmountCol] = useState('');
  const [priceEurCol, setPriceEurCol] = useState('');
  const [feeEurCol, setFeeEurCol] = useState('');

  const [uniqueTypes, setUniqueTypes] = useState<string[]>([]);
  const [typeMapping, setTypeMapping] = useState<Record<string, Transaction['type']>>({});

  useEffect(() => {
    if (!headers || headers.length === 0) return;

    const findMatch = (keys: string[], excludeKeys: string[] = []) => {
      return (
        headers.find((h) => {
          const lower = h.toLowerCase();
          return keys.some((k) => lower.includes(k)) && !excludeKeys.some((e) => lower.includes(e));
        }) || ''
      );
    };

    setTimestampCol(findMatch(['date', 'time', 'zeit', 'datum', 'timestamp', 'erstellt'], ['timezone']));
    setTypeCol(findMatch(['type', 'typ', 'transaktion', 'operation', 'transaction']));
    setAssetCol(findMatch(['asset', 'coin', 'currency', 'ticker', 'währung', 'token']));
    setAmountCol(findMatch(['amount', 'quantity', 'menge', 'anzahl', 'volumen', 'size']));
    setPriceEurCol(findMatch(['price', 'value', 'subtotal', 'total', 'preis', 'wert', 'eur', 'fiat']));
    setFeeEurCol(findMatch(['fee', 'gebühr', 'kosten', 'charges']));
  }, [headers]);

  useEffect(() => {
    if (!typeCol || !sampleRows) return;
    const types = Array.from(new Set(sampleRows.map((row) => row[typeCol] || '').filter(Boolean)));
    setUniqueTypes(types);

    const initialMapping: Record<string, Transaction['type']> = {};
    types.forEach((t) => {
      const upper = t.toUpperCase();
      if (upper.includes('SELL') || upper.includes('VERKAUF') || upper.includes('OUT') || upper.includes('ABGANG')) {
        initialMapping[t] = 'SELL';
      } else if (upper.includes('BUY') || upper.includes('KAUF') || upper.includes('ZUGANG')) {
        initialMapping[t] = 'BUY';
      } else if (upper.includes('STAKING') || upper.includes('REWARD') || upper.includes('INCOME') || upper.includes('ERTRAG')) {
        initialMapping[t] = 'STAKING';
      } else if (upper.includes('AIRDROP')) {
        initialMapping[t] = 'AIRDROP';
      } else if (upper.includes('WITHDRAW') || upper.includes('SEND') || upper.includes('AUSZAHLUNG')) {
        initialMapping[t] = 'TRANSFER_OUT';
      } else if (upper.includes('DEPOSIT') || upper.includes('RECEIVE') || upper.includes('EINZAHLUNG')) {
        initialMapping[t] = 'TRANSFER_IN';
      } else {
        initialMapping[t] = 'BUY';
      }
    });
    setTypeMapping(initialMapping);
  }, [typeCol, sampleRows]);

  if (!isOpen) return null;

  const handleTypeChange = (rawType: string, mappedType: Transaction['type']) => {
    setTypeMapping((prev) => ({ ...prev, [rawType]: mappedType }));
  };

  const handleConfirm = () => {
    if (!timestampCol || !assetCol || !amountCol) {
      alert('Bitte weisen Sie mindestens Spalten für Datum, Asset und Menge zu!');
      return;
    }

    onConfirm({
      timestampCol,
      typeCol,
      assetCol,
      amountCol,
      priceEurCol,
      feeEurCol,
      exchangeName,
      typeMapping,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center lt-backdrop p-4 overflow-y-auto">
      <div className="lt-modal w-full max-w-3xl rounded-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b lt-border p-5">
          <div>
            <h3 className="font-display text-xl font-semibold lt-heading">Eigenes CSV-Format konfigurieren</h3>
            <p className="text-sm lt-muted">Ordnen Sie die Spalten Ihrer CSV-Datei manuell zu</p>
          </div>
          <button type="button" onClick={onClose} className="lt-btn-secondary rounded-lg p-2" aria-label="Schließen">
            <X size={20} />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 max-h-[70vh] overflow-y-auto space-y-6">
          <div>
            <label className="block text-sm font-medium lt-text mb-2">Börsen / Wallet Name</label>
            <input
              type="text"
              value={exchangeName}
              onChange={(e) => setExchangeName(e.target.value)}
              className="lt-input w-full rounded-xl p-3 text-sm"
              placeholder="z. B. Ledger Wallet, Kraken, Bitstamp..."
            />
          </div>

          <hr className="lt-border" />

          <div>
            <h4 className="font-display text-sm font-medium lt-heading mb-4">1. Spaltenzuordnung (Mappings)</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs lt-muted mb-1">
                  Datum &amp; Uhrzeit <span className="text-rose-500">*</span>
                </label>
                <select
                  value={timestampCol}
                  onChange={(e) => setTimestampCol(e.target.value)}
                  className="lt-input w-full rounded-lg p-2.5 text-sm"
                >
                  <option value="" disabled className="lt-select-option">
                    -- Wählen --
                  </option>
                  {headers.map((h) => (
                    <option key={h} value={h} className="lt-select-option">
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs lt-muted mb-1">
                  Asset (z. B. BTC, ETH) <span className="text-rose-500">*</span>
                </label>
                <select
                  value={assetCol}
                  onChange={(e) => setAssetCol(e.target.value)}
                  className="lt-input w-full rounded-lg p-2.5 text-sm"
                >
                  <option value="" disabled className="lt-select-option">
                    -- Wählen --
                  </option>
                  {headers.map((h) => (
                    <option key={h} value={h} className="lt-select-option">
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs lt-muted mb-1">
                  Menge <span className="text-rose-500">*</span>
                </label>
                <select
                  value={amountCol}
                  onChange={(e) => setAmountCol(e.target.value)}
                  className="lt-input w-full rounded-lg p-2.5 text-sm"
                >
                  <option value="" disabled className="lt-select-option">
                    -- Wählen --
                  </option>
                  {headers.map((h) => (
                    <option key={h} value={h} className="lt-select-option">
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs lt-muted mb-1">Transaktionstyp</label>
                <select
                  value={typeCol}
                  onChange={(e) => setTypeCol(e.target.value)}
                  className="lt-input w-full rounded-lg p-2.5 text-sm"
                >
                  <option value="" className="lt-select-option">
                    -- Kein Typ (Standard Kauf) --
                  </option>
                  {headers.map((h) => (
                    <option key={h} value={h} className="lt-select-option">
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs lt-muted mb-1">Preis / Wert in EUR</label>
                <select
                  value={priceEurCol}
                  onChange={(e) => setPriceEurCol(e.target.value)}
                  className="lt-input w-full rounded-lg p-2.5 text-sm"
                >
                  <option value="" className="lt-select-option">
                    -- Fehlend (Manuell editieren / 0) --
                  </option>
                  {headers.map((h) => (
                    <option key={h} value={h} className="lt-select-option">
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs lt-muted mb-1">Gebühr in EUR</label>
                <select
                  value={feeEurCol}
                  onChange={(e) => setFeeEurCol(e.target.value)}
                  className="lt-input w-full rounded-lg p-2.5 text-sm"
                >
                  <option value="" className="lt-select-option">
                    -- Keine Gebühr (0) --
                  </option>
                  {headers.map((h) => (
                    <option key={h} value={h} className="lt-select-option">
                      {h}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {typeCol && uniqueTypes.length > 0 && (
            <>
              <hr className="lt-border" />
              <div>
                <h4 className="font-display text-sm font-medium lt-heading mb-2">2. Transaktionstypen zuweisen</h4>
                <p className="text-xs lt-muted mb-4 flex items-center gap-1.5">
                  <AlertCircle size={14} className="lt-primary-text" />
                  Weisen Sie die gefundenen Werte aus Ihrer CSV-Spalte den steuerlichen Standardtypen zu.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {uniqueTypes.map((t) => (
                    <div
                      key={t}
                      className="lt-card-subtle flex flex-col sm:flex-row sm:items-center justify-between rounded-lg p-3 gap-2"
                    >
                      <span className="text-sm font-medium lt-text truncate" title={t}>
                        {t}
                      </span>
                      <select
                        value={typeMapping[t] || 'BUY'}
                        onChange={(e) => handleTypeChange(t, e.target.value as Transaction['type'])}
                        className="lt-input rounded p-2 text-xs w-full sm:w-auto"
                      >
                        <option value="BUY" className="lt-select-option">Kauf (BUY)</option>
                        <option value="SELL" className="lt-select-option">Verkauf (SELL)</option>
                        <option value="STAKING" className="lt-select-option">Staking Reward</option>
                        <option value="AIRDROP" className="lt-select-option">Airdrop</option>
                        <option value="TRANSFER_IN" className="lt-select-option">Einzahlung (IN)</option>
                        <option value="TRANSFER_OUT" className="lt-select-option">Auszahlung (OUT)</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 border-t lt-border p-5">
          <button type="button" onClick={onClose} className="lt-btn-secondary rounded-xl px-5 py-2.5 text-sm">
            Abbrechen
          </button>
          <button type="button" onClick={handleConfirm} className="lt-btn-primary rounded-xl px-5 py-2.5 text-sm flex items-center gap-2">
            <Play size={16} /> Importieren
          </button>
        </div>
      </div>
    </div>
  );
};
