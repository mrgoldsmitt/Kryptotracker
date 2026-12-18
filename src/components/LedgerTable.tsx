import React, { useMemo, useState } from 'react';
import {
  Search,
  Edit2,
  Check,
  X,
  Trash2,
  AlertCircle,
  Calendar,
  Tag,
  Layers,
  PenLine,
  SlidersHorizontal,
  ArrowUpDown,
} from 'lucide-react';
import { CryptoIcon } from './CryptoIcon';
import type { Transaction } from '../utils/db';
import type { PortfolioFilters } from '../utils/portfolioUtils';

export type LedgerSortColumn = 'timestamp' | 'exchange' | 'type' | 'asset' | 'amount' | 'priceEur' | 'feeEur';
export type LedgerSortDirection = 'ascending' | 'descending';

const ledgerCollator = new Intl.Collator('de-DE', { numeric: true, sensitivity: 'base' });

const LEDGER_COLUMNS: { key: LedgerSortColumn; label: string; align?: 'right' }[] = [
  { key: 'timestamp', label: 'Datum & Uhrzeit' },
  { key: 'exchange', label: 'Börse / Wallet' },
  { key: 'type', label: 'Typ' },
  { key: 'asset', label: 'Asset' },
  { key: 'amount', label: 'Menge', align: 'right' },
  { key: 'priceEur', label: 'Wert in EUR', align: 'right' },
  { key: 'feeEur', label: 'Gebühr EUR', align: 'right' },
];

const formatTxTypeLabel = (type: Transaction['type']) => {
  switch (type) {
    case 'BUY':
      return 'Kauf';
    case 'SELL':
      return 'Verkauf';
    case 'STAKING':
      return 'Staking';
    case 'AIRDROP':
      return 'Airdrop';
    case 'TRANSFER_IN':
      return 'Transfer Ein';
    case 'TRANSFER_OUT':
      return 'Transfer Aus';
    case 'FEE':
      return 'Gebühr';
    default:
      return type;
  }
};

const SortIndicatorIcon: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 12 16"
    fill="none"
    className="kt-sort-indicator"
  >
    <path
      d="M6 2L9.5 6H2.5L6 2Z"
      fill="currentColor"
      className="kt-sort-indicator--asc"
    />
    <path
      d="M6 14L2.5 10H9.5L6 14Z"
      fill="currentColor"
      className="kt-sort-indicator--desc"
    />
  </svg>
);

interface LedgerTableProps {
  transactions: Transaction[];
  onUpdateTransaction: (updated: Transaction) => void;
  onDeleteTransaction: (id: string) => void;
  highlightedTxId?: string;
  onClearHighlight?: () => void;
  onEditManualTransaction?: (tx: Transaction) => void;
  filters?: PortfolioFilters;
  visibleAssets?: Set<string>;
  onOpenFilters?: () => void;
}

export const LedgerTable: React.FC<LedgerTableProps> = ({
  transactions,
  onUpdateTransaction,
  onDeleteTransaction,
  highlightedTxId,
  onClearHighlight,
  onEditManualTransaction: _onEditManualTransaction,
  filters,
  visibleAssets,
  onOpenFilters,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [assetFilter, setAssetFilter] = useState<string>('ALL');

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const [sortColumn, setSortColumn] = useState<LedgerSortColumn>('timestamp');
  const [sortDirection, setSortDirection] = useState<LedgerSortDirection>('descending');
  const [sortStatusText, setSortStatusText] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<Transaction>>({});

  React.useEffect(() => {
    if (highlightedTxId) {
      const highlightedTx = transactions.find((t) => t.id === highlightedTxId);
      if (highlightedTx) {
        setAssetFilter(highlightedTx.asset);
        setTypeFilter('ALL');
        setSearchTerm('');

        const assetTxs = transactions.filter((t) => t.asset === highlightedTx.asset);
        const txIndex = assetTxs.findIndex((t) => t.id === highlightedTxId);
        if (txIndex !== -1) {
          const page = Math.floor(txIndex / itemsPerPage) + 1;
          setCurrentPage(page);
        }
      }
    }
  }, [highlightedTxId, transactions]);

  const selectedExchangeSet = new Set(filters?.selectedExchanges || []);
  const globalSearch = (filters?.searchQuery || '').trim().toLowerCase();
  const applyGlobalAssetFilter = Boolean(
    visibleAssets &&
      filters &&
      (filters.hideSmallBalances ||
        filters.hideUnknownPrices ||
        filters.performance24h !== 'all' ||
        filters.pnlFilter !== 'all' ||
        globalSearch.length > 0)
  );

  const globallyFilteredTxs = transactions.filter((tx) => {
    if (highlightedTxId && tx.id === highlightedTxId) return true;
    if (selectedExchangeSet.size > 0) {
      const ex = (tx.exchange || 'Unbekannt').trim();
      const normEx = ex.startsWith('Ledger Live') ? 'Ledger Live' : ex;
      if (!selectedExchangeSet.has(normEx)) return false;
    }
    if (applyGlobalAssetFilter && visibleAssets) {
      const sym = tx.asset.trim().toUpperCase();
      if (!visibleAssets.has(sym)) return false;
    }
    return true;
  });

  const hiddenByGlobalFilterCount = Math.max(0, transactions.length - globallyFilteredTxs.length);
  const uniqueAssets = Array.from(new Set(globallyFilteredTxs.map((tx) => tx.asset))).sort();

  const filteredTxs = globallyFilteredTxs.filter((tx) => {
    const matchesSearch =
      tx.asset.toLowerCase().includes(searchTerm.toLowerCase()) ||
      tx.exchange.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (tx.notes || '').toLowerCase().includes(searchTerm.toLowerCase());

    const matchesType = typeFilter === 'ALL' || tx.type === typeFilter;
    const matchesAsset = assetFilter === 'ALL' || tx.asset === assetFilter;

    return matchesSearch && matchesType && matchesAsset;
  });

  const sortedTxs = useMemo(() => {
    const factor = sortDirection === 'ascending' ? 1 : -1;
    return [...filteredTxs].sort((a, b) => {
      let cmp = 0;
      switch (sortColumn) {
        case 'timestamp':
          cmp = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
          break;
        case 'exchange':
          cmp = ledgerCollator.compare(a.exchange || '', b.exchange || '');
          break;
        case 'type':
          cmp = ledgerCollator.compare(formatTxTypeLabel(a.type), formatTxTypeLabel(b.type));
          break;
        case 'asset':
          cmp = ledgerCollator.compare(a.asset || '', b.asset || '');
          break;
        case 'amount':
          cmp = (a.amount || 0) - (b.amount || 0);
          break;
        case 'priceEur':
          cmp = (a.priceEur || 0) - (b.priceEur || 0);
          break;
        case 'feeEur':
          cmp = (a.feeEur || 0) - (b.feeEur || 0);
          break;
      }
      return factor * cmp;
    });
  }, [filteredTxs, sortColumn, sortDirection]);

  const handleSort = (column: LedgerSortColumn) => {
    const nextDirection: LedgerSortDirection =
      sortColumn === column ? (sortDirection === 'ascending' ? 'descending' : 'ascending') : 'ascending';
    setSortColumn(column);
    setSortDirection(nextDirection);
    setCurrentPage(1);
    const colLabel = LEDGER_COLUMNS.find((c) => c.key === column)?.label ?? column;
    setSortStatusText(
      `Sortiert nach ${colLabel}, ${nextDirection === 'ascending' ? 'aufsteigend' : 'absteigend'}, ${sortedTxs.length} Einträge`
    );
  };

  const totalPages = Math.ceil(sortedTxs.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedTxs = sortedTxs.slice(startIndex, startIndex + itemsPerPage);

  const handleStartEdit = (tx: Transaction) => {
    setEditingId(tx.id);
    setEditForm({ ...tx });
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditForm({});
  };

  const handleSaveEdit = () => {
    if (!editForm.id) return;

    if (isNaN(editForm.amount || 0) || (editForm.amount || 0) <= 0) {
      alert('Bitte geben Sie eine gültige Menge größer als 0 ein.');
      return;
    }

    onUpdateTransaction(editForm as Transaction);
    setEditingId(null);
    setEditForm({});
  };

  const getTxTypeBadgeColor = (type: Transaction['type']) => {
    switch (type) {
      case 'BUY':
        return 'lt-badge-success';
      case 'SELL':
        return 'lt-badge-danger';
      case 'STAKING':
        return 'lt-badge-purple';
      case 'AIRDROP':
        return 'lt-badge-info';
      case 'TRANSFER_IN':
      case 'TRANSFER_OUT':
        return 'lt-badge-warning';
      default:
        return 'lt-card-subtle lt-muted';
    }
  };

  const formatTxType = formatTxTypeLabel;

  return (
    <div className="w-full">
      {highlightedTxId && onClearHighlight && (
        <div className="lt-badge-warning mb-6 p-4 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <span className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span className="font-medium text-[13px]">
              Anschaffungslücke hervorgehoben. Es werden alle Transaktionen für das Asset{' '}
              {transactions.find((t) => t.id === highlightedTxId)?.asset} angezeigt, um den Verlauf nachzuvollziehen.
            </span>
          </span>
          <button
            type="button"
            onClick={onClearHighlight}
            className="lt-btn-secondary w-full sm:w-auto px-4 py-2 rounded-xl text-xs"
          >
            Filter zurücksetzen
          </button>
        </div>
      )}

      {/* Filters bar */}
      <div className="flex flex-col lg:flex-row gap-4 mb-6">
        <div className="relative flex-1 w-full">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Nach Asset, Börse oder Notizen suchen..."
            className="lt-input w-full rounded-xl p-3 pr-10 text-sm"
          />
          <Search size={18} className="absolute right-3.5 top-3.5 lt-muted" />
        </div>

        <div className="flex flex-col sm:flex-row gap-4 w-full lg:w-auto">
          <div className="flex items-center gap-2 flex-1 sm:flex-none w-full sm:w-auto">
            <Tag size={16} className="lt-muted shrink-0" />
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="lt-input w-full sm:w-auto rounded-xl p-3 text-sm"
            >
              <option value="ALL" className="lt-select-option">Alle Typen</option>
              <option value="BUY" className="lt-select-option">Kauf (BUY)</option>
              <option value="SELL" className="lt-select-option">Verkauf (SELL)</option>
              <option value="STAKING" className="lt-select-option">Staking Rewards</option>
              <option value="AIRDROP" className="lt-select-option">Airdrops</option>
              <option value="TRANSFER_IN" className="lt-select-option">Transfer Ein</option>
              <option value="TRANSFER_OUT" className="lt-select-option">Transfer Aus</option>
              <option value="FEE" className="lt-select-option">Gebühr (FEE)</option>
            </select>
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-none w-full sm:w-auto">
            <Layers size={16} className="lt-muted shrink-0" />
            <select
              value={assetFilter}
              onChange={(e) => {
                setAssetFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="lt-input w-full sm:w-auto rounded-xl p-3 text-sm"
            >
              <option value="ALL" className="lt-select-option">Alle Assets</option>
              {uniqueAssets.map((asset) => (
                <option key={asset} value={asset} className="lt-select-option">
                  {asset}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Transactions Table Container */}
      {hiddenByGlobalFilterCount > 0 && (
        <div className="lt-card-subtle border lt-border rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="lt-muted">
            Globaler Filter aktiv:{' '}
            <strong className="lt-text">{hiddenByGlobalFilterCount}</strong> Buchungen (z. B. Coins &lt;{' '}
            {filters?.minValueEur ?? 10} € oder abgewählte Börsen) ausgeblendet.
          </span>
          {onOpenFilters && (
            <button
              type="button"
              onClick={onOpenFilters}
              className="lt-btn-secondary px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer"
            >
              <SlidersHorizontal size={12} /> Filter anpassen
            </button>
          )}
        </div>
      )}
      <div className="lt-card rounded-2xl overflow-hidden relative">
        <div role="status" className="kt-sr-status">
          {sortStatusText}
        </div>
        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="kt-sortable-table w-full text-left border-collapse text-sm">
            <caption className="sr-only">Transaktions-Ledger</caption>
            <thead>
              <tr className="lt-table-header border-b lt-border font-display font-medium">
                {LEDGER_COLUMNS.map((col) => {
                  const isSorted = sortColumn === col.key;
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={isSorted ? sortDirection : undefined}
                      className={col.align === 'right' ? 'text-right' : ''}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort(col.key)}
                        aria-description="Sortierbar"
                        className={`kt-sort-btn ${col.align === 'right' ? 'kt-sort-btn--right' : ''}`}
                      >
                        <span>{col.label}</span>
                        <SortIndicatorIcon />
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="p-4 text-center">
                  Aktionen
                </th>
              </tr>
            </thead>
            <tbody className="lt-table-divider lt-text">
              {paginatedTxs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center lt-muted font-display">
                    Keine Transaktionen gefunden. Importieren Sie Transaktionen oder passen Sie die Filter an.
                  </td>
                </tr>
              ) : (
                paginatedTxs.map((tx) => {
                  const isEditing = editingId === tx.id;
                  const hasMissingPrice =
                    (tx.type === 'BUY' || tx.type === 'SELL' || tx.type === 'STAKING' || tx.type === 'AIRDROP') &&
                    (tx.priceEur === 0 || tx.priceEur === null);
                  const isRowError = tx.isError || hasMissingPrice;
                  const isHighlighted = highlightedTxId === tx.id;

                  return (
                    <tr
                      key={tx.id}
                      className={`lt-table-row transition-colors ${
                        isHighlighted
                          ? 'bg-amber-500/15 ring-2 ring-amber-500/40'
                          : isRowError
                            ? 'bg-rose-500/10'
                            : ''
                      }`}
                    >
                      <td className="p-4 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="datetime-local"
                            value={editForm.timestamp ? editForm.timestamp.slice(0, 16) : ''}
                            onChange={(e) =>
                              setEditForm((prev) => ({ ...prev, timestamp: new Date(e.target.value).toISOString() }))
                            }
                            className="lt-input rounded p-1.5 text-xs"
                          />
                        ) : (
                          <div className="flex items-center gap-1.5 lt-muted">
                            <Calendar size={14} />
                            {new Date(tx.timestamp).toLocaleString('de-DE')}
                          </div>
                        )}
                      </td>

                      <td className="p-4 font-medium lt-heading">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editForm.exchange || ''}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, exchange: e.target.value }))}
                            className="lt-input w-24 rounded p-1.5 text-xs"
                          />
                        ) : (
                          <div className="flex items-center gap-1.5">
                            {tx.exchange}
                            {tx.id.startsWith('manual_') && (
                              <span className="lt-badge-info inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider">
                                <PenLine size={8} /> Manuell
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="p-4">
                        {isEditing ? (
                          <select
                            value={editForm.type}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, type: e.target.value as any }))}
                            className="lt-input rounded p-1.5 text-xs"
                          >
                            <option value="BUY" className="lt-select-option">Kauf (BUY)</option>
                            <option value="SELL" className="lt-select-option">Verkauf (SELL)</option>
                            <option value="STAKING" className="lt-select-option">Staking</option>
                            <option value="AIRDROP" className="lt-select-option">Airdrop</option>
                            <option value="TRANSFER_IN" className="lt-select-option">Transfer Ein</option>
                            <option value="TRANSFER_OUT" className="lt-select-option">Transfer Aus</option>
                            <option value="FEE" className="lt-select-option">Gebühr (FEE)</option>
                          </select>
                        ) : (
                          <span className={`inline-flex px-2 py-0.5 rounded text-xs font-semibold ${getTxTypeBadgeColor(tx.type)}`}>
                            {formatTxType(tx.type)}
                          </span>
                        )}
                      </td>

                      <td className="p-4 font-mono font-bold lt-heading">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editForm.asset || ''}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, asset: e.target.value.toUpperCase() }))}
                            className="lt-input w-16 rounded p-1.5 text-xs font-mono"
                          />
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <CryptoIcon symbol={tx.asset} size={18} />
                            <span>{tx.asset}</span>
                          </span>
                        )}
                      </td>

                      <td className="p-4 text-right font-mono">
                        {isEditing ? (
                          <input
                            type="number"
                            step="any"
                            value={editForm.amount || 0}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, amount: parseFloat(e.target.value) }))}
                            className="lt-input w-20 rounded p-1.5 text-xs font-mono text-right"
                          />
                        ) : (
                          tx.amount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
                        )}
                      </td>

                      <td className="p-4 text-right font-mono">
                        {isEditing ? (
                          <input
                            type="number"
                            step="any"
                            value={editForm.priceEur ?? 0}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, priceEur: parseFloat(e.target.value) }))}
                            className="lt-input w-24 rounded p-1.5 text-xs font-mono text-right"
                          />
                        ) : (
                          <div className="flex items-center justify-end gap-1.5">
                            {hasMissingPrice && (
                              <span className="text-rose-500 cursor-help flex items-center gap-0.5" title="Kurs fehlt! Bitte über Edit manuell eintragen.">
                                <AlertCircle size={14} />
                              </span>
                            )}
                            <span className={hasMissingPrice ? 'text-rose-500 font-semibold' : 'lt-text'}>
                              €{(tx.priceEur || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="p-4 text-right font-mono lt-muted">
                        {isEditing ? (
                          <input
                            type="number"
                            step="any"
                            value={editForm.feeEur ?? 0}
                            onChange={(e) => setEditForm((prev) => ({ ...prev, feeEur: parseFloat(e.target.value) }))}
                            className="lt-input w-16 rounded p-1.5 text-xs font-mono text-right"
                          />
                        ) : (
                          `€${(tx.feeEur || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        )}
                      </td>

                      <td className="p-4 whitespace-nowrap text-center">
                        {isEditing ? (
                          <div className="flex justify-center gap-2">
                            <button
                              type="button"
                              onClick={handleSaveEdit}
                              className="lt-badge-success rounded-lg p-1.5 transition cursor-pointer"
                              title="Speichern"
                            >
                              <Check size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelEdit}
                              className="lt-btn-secondary rounded-lg p-1.5 transition"
                              title="Abbrechen"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ) : (
                          <div className="flex justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleStartEdit(tx)}
                              className="lt-btn-secondary rounded-lg p-1.5 transition"
                              title="Bearbeiten"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (confirm('Diese Transaktion endgültig löschen?')) {
                                  onDeleteTransaction(tx.id);
                                }
                              }}
                              className="lt-badge-danger rounded-lg p-1.5 transition cursor-pointer"
                              title="Löschen"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card-List View */}
        <div className="block md:hidden lt-table-divider">
          <div className="p-3 border-b lt-border flex items-center gap-2">
            <ArrowUpDown size={14} className="lt-muted shrink-0" />
            <select
              aria-label="Ledger sortieren nach"
              value={sortColumn}
              onChange={(e) => {
                const col = e.target.value as LedgerSortColumn;
                setSortColumn(col);
                setCurrentPage(1);
                const colLabel = LEDGER_COLUMNS.find((c) => c.key === col)?.label ?? col;
                setSortStatusText(
                  `Sortiert nach ${colLabel}, ${sortDirection === 'ascending' ? 'aufsteigend' : 'absteigend'}, ${sortedTxs.length} Einträge`
                );
              }}
              className="lt-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
            >
              {LEDGER_COLUMNS.map((col) => (
                <option key={col.key} value={col.key} className="lt-select-option">
                  Sortierung: {col.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                const nextDir: LedgerSortDirection = sortDirection === 'ascending' ? 'descending' : 'ascending';
                setSortDirection(nextDir);
                setCurrentPage(1);
                const colLabel = LEDGER_COLUMNS.find((c) => c.key === sortColumn)?.label ?? sortColumn;
                setSortStatusText(
                  `Sortiert nach ${colLabel}, ${nextDir === 'ascending' ? 'aufsteigend' : 'absteigend'}, ${sortedTxs.length} Einträge`
                );
              }}
              className="lt-btn-secondary rounded-lg px-2.5 py-1.5 text-xs font-medium shrink-0 cursor-pointer"
              aria-label={sortDirection === 'ascending' ? 'Aufsteigend sortiert, umkehren' : 'Absteigend sortiert, umkehren'}
            >
              {sortDirection === 'ascending' ? 'Aufsteigend ↑' : 'Absteigend ↓'}
            </button>
          </div>
          {paginatedTxs.length === 0 ? (
            <div className="p-10 text-center lt-muted font-display">
              Keine Transaktionen gefunden. Importieren Sie Transaktionen oder passen Sie die Filter an.
            </div>
          ) : (
            paginatedTxs.map((tx) => {
              const isEditing = editingId === tx.id;
              const hasMissingPrice =
                (tx.type === 'BUY' || tx.type === 'SELL' || tx.type === 'STAKING' || tx.type === 'AIRDROP') &&
                (tx.priceEur === 0 || tx.priceEur === null);
              const isRowError = tx.isError || hasMissingPrice;
              const isHighlighted = highlightedTxId === tx.id;

              return (
                <div
                  key={tx.id}
                  className={`p-4 space-y-3 transition-colors ${
                    isHighlighted
                      ? 'bg-amber-500/15 ring-2 ring-amber-500/40'
                      : isRowError
                        ? 'bg-rose-500/10'
                        : ''
                  }`}
                >
                  <div className="flex justify-between items-center gap-2">
                    {isEditing ? (
                      <select
                        value={editForm.type}
                        onChange={(e) => setEditForm((prev) => ({ ...prev, type: e.target.value as any }))}
                        className="lt-input rounded p-1.5 text-xs"
                      >
                        <option value="BUY" className="lt-select-option">Kauf (BUY)</option>
                        <option value="SELL" className="lt-select-option">Verkauf (SELL)</option>
                        <option value="STAKING" className="lt-select-option">Staking</option>
                        <option value="AIRDROP" className="lt-select-option">Airdrop</option>
                        <option value="TRANSFER_IN" className="lt-select-option">Transfer Ein</option>
                        <option value="TRANSFER_OUT" className="lt-select-option">Transfer Aus</option>
                        <option value="FEE" className="lt-select-option">Gebühr (FEE)</option>
                      </select>
                    ) : (
                      <span className={`inline-flex px-2 py-0.5 rounded text-xs font-semibold ${getTxTypeBadgeColor(tx.type)}`}>
                        {formatTxType(tx.type)}
                      </span>
                    )}

                    {isEditing ? (
                      <input
                        type="datetime-local"
                        value={editForm.timestamp ? editForm.timestamp.slice(0, 16) : ''}
                        onChange={(e) =>
                          setEditForm((prev) => ({ ...prev, timestamp: new Date(e.target.value).toISOString() }))
                        }
                        className="lt-input rounded p-1 text-[10px] max-w-[135px]"
                      />
                    ) : (
                      <div className="flex items-center gap-1 text-[10px] lt-muted">
                        <Calendar size={11} />
                        {new Date(tx.timestamp).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div>
                      <span className="text-[9px] lt-muted uppercase tracking-wider block">Börse / Wallet</span>
                      {isEditing ? (
                        <input
                          type="text"
                          value={editForm.exchange || ''}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, exchange: e.target.value }))}
                          className="lt-input w-full rounded px-2 py-1 text-xs mt-0.5"
                        />
                      ) : (
                        <span className="font-semibold lt-heading mt-0.5 block">
                          {tx.exchange}
                          {tx.id.startsWith('manual_') && (
                            <span className="lt-badge-info inline-flex items-center gap-0.5 ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider">
                              <PenLine size={8} /> Manuell
                            </span>
                          )}
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="text-[9px] lt-muted uppercase tracking-wider block">Asset / Coin</span>
                      {isEditing ? (
                        <input
                          type="text"
                          value={editForm.asset || ''}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, asset: e.target.value.toUpperCase() }))}
                          className="lt-input w-full rounded px-2 py-1 text-xs font-mono mt-0.5"
                        />
                      ) : (
                        <span className="inline-flex items-center gap-1.5 font-mono lt-heading font-semibold mt-0.5">
                          <CryptoIcon symbol={tx.asset} size={16} />
                          <span>{tx.asset}</span>
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="text-[9px] lt-muted uppercase tracking-wider block">Menge</span>
                      {isEditing ? (
                        <input
                          type="number"
                          step="any"
                          value={editForm.amount || 0}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, amount: parseFloat(e.target.value) }))}
                          className="lt-input w-full rounded px-2 py-1 text-xs font-mono mt-0.5"
                        />
                      ) : (
                        <span className="font-mono lt-text mt-0.5 block">
                          {tx.amount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="text-[9px] lt-muted uppercase tracking-wider block">Wert in EUR</span>
                      {isEditing ? (
                        <input
                          type="number"
                          step="any"
                          value={editForm.priceEur ?? 0}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, priceEur: parseFloat(e.target.value) }))}
                          className="lt-input w-full rounded px-2 py-1 text-xs font-mono mt-0.5"
                        />
                      ) : (
                        <div className="flex items-center gap-1 mt-0.5">
                          {hasMissingPrice && (
                            <span className="text-rose-500 cursor-help flex items-center" title="Kurs fehlt! Bitte über Edit manuell eintragen.">
                              <AlertCircle size={12} />
                            </span>
                          )}
                          <span className={`font-mono font-semibold ${hasMissingPrice ? 'text-rose-500' : 'lt-text'}`}>
                            €{(tx.priceEur || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="col-span-2">
                      <span className="text-[9px] lt-muted uppercase tracking-wider block">Gebühr EUR</span>
                      {isEditing ? (
                        <input
                          type="number"
                          step="any"
                          value={editForm.feeEur ?? 0}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, feeEur: parseFloat(e.target.value) }))}
                          className="lt-input w-full rounded px-2 py-1 text-xs font-mono mt-0.5"
                        />
                      ) : (
                        <span className="font-mono lt-muted mt-0.5 block">
                          €{(tx.feeEur || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t lt-border">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          onClick={handleSaveEdit}
                          className="lt-badge-success rounded-xl px-3 py-1.5 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Check size={12} /> Speichern
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelEdit}
                          className="lt-btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1"
                        >
                          <X size={12} /> Abbrechen
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStartEdit(tx)}
                          className="lt-btn-secondary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1"
                        >
                          <Edit2 size={12} /> Bearbeiten
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm('Diese Transaktion endgültig löschen?')) {
                              onDeleteTransaction(tx.id);
                            }
                          }}
                          className="lt-badge-danger rounded-xl px-3 py-1.5 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={12} /> Löschen
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Control */}
        {totalPages > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t lt-border p-4">
            <span className="text-xs lt-muted text-center sm:text-left">
              Zeige {startIndex + 1} bis {Math.min(startIndex + itemsPerPage, sortedTxs.length)} von {sortedTxs.length} Einträgen
            </span>
            <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                className="lt-btn-secondary flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs disabled:opacity-50"
              >
                Zurück
              </button>
              <span className="text-xs font-mono lt-heading px-2 whitespace-nowrap">
                Seite {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                className="lt-btn-secondary flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs disabled:opacity-50"
              >
                Weiter
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
