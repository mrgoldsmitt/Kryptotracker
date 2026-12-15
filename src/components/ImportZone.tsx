import React, { useState, useRef } from 'react';
import {
  UploadCloud,
  Database,
  Link,
  Search,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  FileText,
  Globe,
  PlugZap,
} from 'lucide-react';
import type { Transaction } from '../utils/db';
import { CSVParser } from '../utils/parsers';
import type { ParsedCSVData } from '../utils/parsers';
import { BlockchainScanner } from '../utils/blockchainScanner';
import { MappingModal } from './MappingModal';
import { ExchangeApiSync } from './ExchangeApiSync';

interface ImportZoneProps {
  onImportComplete: (imported: Transaction[], sourceName: string) => void;
  onTransactionsUpdated?: () => void | Promise<void>;
}

export const ImportZone: React.FC<ImportZoneProps> = ({ onImportComplete, onTransactionsUpdated }) => {
  const [activeTab, setActiveTab] = useState<'csv' | 'api' | 'chain'>('csv');
  const [isDragActive, setIsDragActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsedData, setParsedData] = useState<ParsedCSVData | null>(null);
  const [isMappingOpen, setIsMappingOpen] = useState(false);

  const [chain, setChain] = useState<'BTC' | 'ETH' | 'SOL' | 'SUI'>('ETH');
  const [address, setAddress] = useState('');
  const [isScanning, setIsScanning] = useState(false);

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setIsDragActive(true);
    } else if (e.type === 'dragleave') {
      setIsDragActive(false);
    }
  };

  const processFileContent = async (text: string, _fileName: string) => {
    try {
      setErrorMsg(null);
      setSuccessMsg(null);

      const parsed = await CSVParser.parseRawCSV(text);
      if (parsed.rows.length === 0) {
        throw new Error('Die CSV-Datei enthält keine nutzbaren Zeilen.');
      }

      const format = CSVParser.detectExchangeFormat(parsed.headers);

      if (format === 'COINBASE') {
        const txs = CSVParser.parseCoinbase(parsed.rows, parsed.metadata);
        const sourceName = parsed.metadata?.userName ? `Coinbase (${parsed.metadata.userName})` : 'Coinbase CSV';
        onImportComplete(txs, sourceName);

        let successMessage = `${txs.length} Coinbase Transaktionen erfolgreich importiert!`;
        if (parsed.metadata?.userName) {
          const displayId = parsed.metadata.userId ? ` (ID: ${parsed.metadata.userId.substring(0, 8)}...)` : '';
          successMessage = `${txs.length} Coinbase Transaktionen für ${parsed.metadata.userName}${displayId} erfolgreich importiert!`;
        }
        setSuccessMsg(successMessage);
      } else if (format === 'BITVAVO') {
        const txs = CSVParser.parseBitvavo(parsed.rows);
        onImportComplete(txs, 'Bitvavo CSV');
        setSuccessMsg(`${txs.length} Bitvavo Transaktionen erfolgreich importiert!`);
      } else if (format === 'BITPANDA') {
        const txs = CSVParser.parseBitpanda(parsed.rows, parsed.metadata);
        const sourceName = parsed.metadata?.userName ? `Bitpanda (${parsed.metadata.userName})` : 'Bitpanda CSV';
        onImportComplete(txs, sourceName);

        let successMessage = `${txs.length} Bitpanda Transaktionen erfolgreich importiert!`;
        if (parsed.metadata?.userName) {
          const displayId = parsed.metadata.userId ? ` (${parsed.metadata.userId})` : '';
          successMessage = `${txs.length} Bitpanda Transaktionen für ${parsed.metadata.userName}${displayId} erfolgreich importiert!`;
        }
        setSuccessMsg(successMessage);
      } else if (format === 'LEDGER') {
        const txs = CSVParser.parseLedger(parsed.rows);
        onImportComplete(txs, 'Ledger Live CSV');
        setSuccessMsg(`${txs.length} Ledger Live Transaktionen erfolgreich importiert!`);
      } else if (format === 'ANYCOIN') {
        const txs = CSVParser.parseAnycoin(parsed.rows);
        onImportComplete(txs, 'Anycoin Direct CSV');
        setSuccessMsg(`${txs.length} Anycoin Direct Transaktionen erfolgreich importiert!`);
      } else if (format === 'BISON') {
        const txs = CSVParser.parseBison(parsed.rows);
        onImportComplete(txs, 'Bison CSV');
        setSuccessMsg(`${txs.length} Bison Transaktionen erfolgreich importiert!`);
      } else if (format === 'BINANCE') {
        const txs = CSVParser.parseBinance(parsed.rows);
        onImportComplete(txs, 'Binance CSV');
        setSuccessMsg(`${txs.length} Binance Transaktionen erfolgreich importiert!`);
      } else {
        setParsedData(parsed);
        setIsMappingOpen(true);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Fehler beim Lesen der CSV-Datei.');
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      try {
        const text = await file.text();
        await processFileContent(text, file.name);
      } catch (err: any) {
        setErrorMsg(err.message || 'Fehler beim Lesen der Datei.');
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      try {
        const text = await file.text();
        await processFileContent(text, file.name);
      } catch (err: any) {
        setErrorMsg(err.message || 'Fehler beim Lesen der Datei.');
      }
    }
  };

  const handleMappingConfirm = (mapping: any) => {
    if (!parsedData) return;
    try {
      const txs = CSVParser.parseGenericWithMapping(parsedData.rows, mapping);
      onImportComplete(txs, mapping.exchangeName);
      setSuccessMsg(`${txs.length} Transaktionen aus "${mapping.exchangeName}" erfolgreich importiert!`);
      setIsMappingOpen(false);
      setParsedData(null);
    } catch (err: any) {
      alert('Fehler beim Mappen der Spalten: ' + err.message);
    }
  };

  const handleBlockchainScan = async () => {
    if (!address.trim()) {
      setErrorMsg('Bitte geben Sie eine gültige Wallet-Adresse ein.');
      return;
    }

    try {
      setIsScanning(true);
      setErrorMsg(null);
      setSuccessMsg(null);

      const txs = await BlockchainScanner.scanAddress(chain, address);
      if (txs.length === 0) {
        setErrorMsg('Keine Transaktionen für diese Adresse auf der Blockchain gefunden (oder Rate-Limiting blockiert).');
      } else {
        onImportComplete(txs, `${chain} Wallet: ${address.substring(0, 6)}...`);
        setSuccessMsg(`${txs.length} ${chain} Transaktionen direkt aus der Blockchain importiert!`);
        setAddress('');
      }
    } catch (err: any) {
      setErrorMsg(
        `Fehler beim Scannen der Blockchain: ${err.message || 'Verbindung zum RPC fehlgeschlagen'}. Bitte vergewissern Sie sich, dass die Adresse korrekt ist.`
      );
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <div className="w-full">
      {/* Tabs */}
      <div className="flex overflow-x-auto no-scrollbar border-b lt-border mb-6 whitespace-nowrap -mx-4 px-4 sm:mx-0 sm:px-0 flex-nowrap shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveTab('csv');
            setErrorMsg(null);
            setSuccessMsg(null);
          }}
          className={`flex items-center gap-2 pb-3 px-4 font-display text-sm font-semibold border-b-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'csv'
              ? 'lt-heading border-current'
              : 'border-transparent lt-muted hover:opacity-85'
          }`}
          style={activeTab === 'csv' ? { borderColor: 'var(--primary)' } : undefined}
        >
          <Database size={16} className="shrink-0" />
          <span className="hidden min-[480px]:inline">CSV-Datei importieren</span>
          <span className="inline min-[480px]:hidden">CSV Import</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('api');
            setErrorMsg(null);
            setSuccessMsg(null);
          }}
          className={`flex items-center gap-2 pb-3 px-4 font-display text-sm font-semibold border-b-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'api'
              ? 'lt-heading border-current'
              : 'border-transparent lt-muted hover:opacity-85'
          }`}
          style={activeTab === 'api' ? { borderColor: 'var(--primary)' } : undefined}
        >
          <PlugZap size={16} className="shrink-0" />
          <span className="hidden min-[480px]:inline">Börsen-API Sync</span>
          <span className="inline min-[480px]:hidden">API Sync</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('chain');
            setErrorMsg(null);
            setSuccessMsg(null);
          }}
          className={`flex items-center gap-2 pb-3 px-4 font-display text-sm font-semibold border-b-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
            activeTab === 'chain'
              ? 'lt-heading border-current'
              : 'border-transparent lt-muted hover:opacity-85'
          }`}
          style={activeTab === 'chain' ? { borderColor: 'var(--primary)' } : undefined}
        >
          <Link size={16} className="shrink-0" />
          <span className="hidden min-[480px]:inline">Blockchain Adresse scannen</span>
          <span className="inline min-[480px]:hidden">Blockchain-Scan</span>
        </button>
      </div>

      {activeTab === 'csv' ? (
        <div>
          {/* Drag & Drop Zone */}
          <div
            onDragEnter={handleDrag}
            onDragOver={handleDrag}
            onDragLeave={handleDrag}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`lt-card border-2 border-dashed rounded-2xl p-6 sm:p-10 text-center cursor-pointer transition duration-200 flex flex-col items-center justify-center ${
              isDragActive ? 'opacity-90' : ''
            }`}
            style={{
              borderColor: isDragActive ? 'var(--primary)' : 'var(--card-border)',
            }}
          >
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept=".csv"
              className="hidden"
            />
            <div className="lt-badge-info rounded-2xl p-4 mb-4">
              <UploadCloud size={32} />
            </div>
            <h4 className="font-display text-lg font-semibold lt-heading mb-1">CSV-Datei hierher ziehen</h4>
            <p className="text-sm lt-muted max-w-sm mb-4">
              oder klicken Sie, um Ihren Computer zu durchsuchen.
            </p>
            <div className="flex flex-wrap gap-2 justify-center items-center">
              <span className="lt-card-subtle text-xs px-2.5 py-1 rounded lt-text">Coinbase</span>
              <span className="lt-card-subtle text-xs px-2.5 py-1 rounded lt-text">Bitvavo</span>
              <span className="lt-card-subtle text-xs px-2.5 py-1 rounded lt-text">Bitpanda</span>
              <span className="lt-badge-purple text-xs px-2.5 py-1 rounded font-medium">Ledger Live</span>
              <span className="lt-badge-info text-xs px-2.5 py-1 rounded font-medium">Anycoin Direct</span>
              <span className="lt-badge-warning text-xs px-2.5 py-1 rounded font-medium">Bison</span>
              <span className="lt-badge-warning text-xs px-2.5 py-1 rounded font-medium">Binance</span>
              <span className="lt-card-subtle text-xs px-2.5 py-1 rounded lt-muted">Andere (Spalten-Mapping)</span>
            </div>
          </div>

          {/* CSV Download Links */}
          <div className="lt-card mt-4 flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-xl text-xs lt-muted">
            <span className="font-medium lt-text flex items-center gap-1.5 shrink-0">
              <Globe size={14} className="lt-primary-text" />
              Direktlinks zum CSV-Download auf Ihren Börsen:
            </span>
            <div className="flex flex-wrap gap-x-4 gap-y-2 justify-center sm:justify-end">
              {[
                { label: 'Coinbase Berichte ↗', href: 'https://accounts.coinbase.com/statements' },
                { label: 'Bitvavo Transaktionen ↗', href: 'https://account.bitvavo.com/user/transactions' },
                { label: 'Bitpanda Verlauf ↗', href: 'https://web.bitpanda.com/my-account/history' },
                { label: 'Anycoin Direct Transaktionen ↗', href: 'https://anycoindirect.eu/de/bestellungen' },
                { label: 'Bison App ↗', href: 'https://bisonapp.com' },
                {
                  label: 'Binance Transaktionen ↗',
                  href: 'https://www.binance.com/en/my/download-center?type=trade-spot-trade-history',
                },
              ].map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lt-primary-text hover:underline transition flex items-center gap-1 font-medium"
                >
                  {link.label}
                </a>
              ))}
            </div>
          </div>
        </div>
      ) : activeTab === 'api' ? (
        <ExchangeApiSync onTransactionsUpdated={onTransactionsUpdated} />
      ) : (
        <>
          <div className="lt-card rounded-2xl p-6">
            <h4 className="font-display text-base font-semibold lt-heading mb-2">
              Blockchain Live-Abfrage (100% Client-Side)
            </h4>
            <p className="text-xs lt-muted mb-5 flex items-center gap-1.5 leading-relaxed">
              <AlertCircle size={14} className="lt-primary-text shrink-0" />
              Ihre Anfragen werden direkt von Ihrem Browser an öffentliche APIs/RPCs übertragen. Es werden keine privaten Daten an eigene Server gesendet.
            </p>

            <div className="flex flex-col md:flex-row gap-4 mb-4">
              <div className="md:w-1/4">
                <label className="block text-xs lt-muted mb-1.5">Blockchain Netzwerk</label>
                <select
                  value={chain}
                  onChange={(e) => setChain(e.target.value as any)}
                  className="lt-input w-full rounded-xl p-3 text-sm"
                >
                  <option value="ETH" className="lt-select-option">Ethereum (ETH)</option>
                  <option value="SOL" className="lt-select-option">Solana (SOL)</option>
                  <option value="BTC" className="lt-select-option">Bitcoin (BTC)</option>
                  <option value="SUI" className="lt-select-option">Sui (SUI)</option>
                </select>
              </div>

              <div className="flex-1">
                <label className="block text-xs lt-muted mb-1.5">Wallet / Smart Contract Adresse</label>
                <div className="relative">
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    disabled={isScanning}
                    placeholder={`Geben Sie eine gültige ${chain}-Adresse ein...`}
                    className="lt-input w-full rounded-xl p-3 pr-10 text-sm disabled:opacity-50"
                  />
                  <Search size={18} className="absolute right-3.5 top-3.5 lt-muted" />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleBlockchainScan}
              disabled={isScanning || !address.trim()}
              className={`w-full py-3.5 rounded-xl font-medium flex items-center justify-center gap-2 transition ${
                isScanning
                  ? 'lt-badge-info animate-scanning'
                  : 'lt-btn-primary disabled:opacity-50'
              }`}
            >
              {isScanning ? (
                <>
                  <RefreshCw size={16} className="animate-spin" /> Blockchain wird gescannt...
                </>
              ) : (
                <>
                  <Search size={16} /> Wallet scannen &amp; importieren
                </>
              )}
            </button>
          </div>

          {/* Ledger Live Onboarding Guide */}
          <div className="mt-6 lt-card rounded-2xl p-6">
            <div className="flex items-start sm:items-center gap-3 mb-4">
              <div className="lt-badge-purple p-2 rounded-xl shrink-0">
                <ShieldCheck size={20} />
              </div>
              <div>
                <h4 className="font-display text-base font-semibold lt-heading">Ledger Live Cold Wallet verbinden</h4>
                <p className="text-xs lt-muted">Verbinden Sie Ihren Ledger sicher auf zwei Arten</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mt-2">
              <div className="lt-card-subtle rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2.5">
                  <FileText size={16} className="lt-primary-text shrink-0" />
                  <span className="lt-badge-purple text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded">
                    Methode A (Empfohlen)
                  </span>
                </div>
                <h5 className="font-display text-sm font-semibold lt-heading mb-1.5">Vollständiger Ledger-Export (CSV)</h5>
                <p className="text-xs lt-muted leading-relaxed mb-3">
                  Importieren Sie Ihre gesamte Historie inklusive Labels und Transaktionsgebühren auf einmal.
                </p>
                <ol className="text-xs lt-text space-y-2 list-decimal list-inside pl-0.5">
                  <li>Öffnen Sie <strong>Ledger Live</strong> auf dem PC/Mac.</li>
                  <li>Gehen Sie zu <strong>Einstellungen &gt; Konten &gt; Verlauf exportieren</strong>.</li>
                  <li>Wählen Sie Konten aus und speichern Sie die <strong>CSV-Datei</strong>.</li>
                  <li>Ziehen Sie die CSV-Datei einfach in unseren <strong>CSV-Import</strong>-Tab.</li>
                </ol>
              </div>

              <div className="lt-card-subtle rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2.5">
                  <Globe size={16} className="lt-primary-text shrink-0" />
                  <span className="lt-badge-info text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded">
                    Methode B
                  </span>
                </div>
                <h5 className="font-display text-sm font-semibold lt-heading mb-1.5">Echtzeit-Blockchain-Scan</h5>
                <p className="text-xs lt-muted leading-relaxed mb-3">
                  Scannen Sie Ihre öffentlichen Adressen live auf der Blockchain. Keine Datei-Exporte notwendig.
                </p>
                <ol className="text-xs lt-text space-y-2 list-decimal list-inside pl-0.5">
                  <li>Wählen Sie oben Ihr Blockchain-Netzwerk aus.</li>
                  <li>Kopieren Sie die öffentliche Empfangsadresse aus Ledger Live.</li>
                  <li>Fügen Sie sie oben ein und klicken Sie auf <strong>Wallet scannen &amp; importieren</strong>.</li>
                  <li><strong>Für Bitcoin:</strong> Verwenden Sie bei Bedarf Ihren <strong>xpub-Key</strong>, um Adressen zu erfassen.</li>
                </ol>
              </div>
            </div>
          </div>
        </>
      )}

      {errorMsg && (
        <div className="lt-badge-danger mt-4 flex items-start gap-2.5 rounded-xl p-4 text-sm leading-relaxed">
          <AlertCircle size={16} className="shrink-0 mt-0.5" />
          <div>{errorMsg}</div>
        </div>
      )}

      {successMsg && (
        <div className="lt-badge-success mt-4 flex items-start gap-2.5 rounded-xl p-4 text-sm leading-relaxed">
          <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
          <div>{successMsg}</div>
        </div>
      )}

      {parsedData && (
        <MappingModal
          isOpen={isMappingOpen}
          onClose={() => {
            setIsMappingOpen(false);
            setParsedData(null);
          }}
          headers={parsedData.headers}
          sampleRows={parsedData.rows.slice(0, 5)}
          onConfirm={handleMappingConfirm}
        />
      )}
    </div>
  );
};
