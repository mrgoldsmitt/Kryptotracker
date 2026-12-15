import React, { useEffect, useRef } from 'react';
import { X, History } from 'lucide-react';
import { APP_CHANGELOG, APP_VERSION } from '../utils/changelog';

export interface ChangelogModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const formatChangelogDate = (isoDate: string): string => {
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }
  return isoDate;
};

export const ChangelogModal: React.FC<ChangelogModalProps> = ({ isOpen, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  return (
    <dialog
      ref={dialogRef}
      id="changelog-dialog"
      className="lt-modal kt-center-dialog no-print"
      aria-labelledby="changelog-dialog-title"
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
            <div className="text-xs lt-muted font-medium">
              Aktuelle Version v{APP_VERSION} &bull; {APP_CHANGELOG.length} Versionen
            </div>
            <h2 id="changelog-dialog-title" className="font-display text-lg font-bold lt-heading flex items-center gap-2 mt-0.5">
              <History size={18} className="lt-primary-text shrink-0" />
              Kryptotracker &ndash; Changelog
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            autoFocus
            aria-label="Changelog schließen"
            className="lt-btn-secondary rounded-xl p-2 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Release List */}
        <div className="p-5 overflow-y-auto space-y-3.5 flex-1">
          {APP_CHANGELOG.map((rel, idx) => {
            const isCurrent = idx === 0;
            return (
              <article
                key={rel.version}
                className={`rounded-xl p-4 border-l-4 space-y-2 ${
                  isCurrent ? 'lt-card' : 'lt-card-subtle'
                }`}
                style={{
                  borderLeftColor: isCurrent ? 'var(--secondary)' : 'var(--card-border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="lt-btn-primary px-2.5 py-0.5 rounded-full text-xs font-extrabold font-mono">
                      v{rel.version}
                    </span>
                    {isCurrent && (
                      <span className="lt-badge-success px-2 py-0.5 rounded-full text-[11px] font-bold">
                        Aktuell
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-mono lt-muted">{formatChangelogDate(rel.date)}</span>
                </div>

                <h3 className="font-display text-sm font-bold lt-heading">{rel.title}</h3>

                <ul className="text-xs lt-text space-y-1.5 list-disc pl-4 leading-relaxed">
                  {rel.highlights.map((item, hIdx) => (
                    <li key={hIdx}>{item}</li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t lt-border flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="lt-btn-secondary px-4 py-2 rounded-xl text-xs cursor-pointer flex items-center gap-1.5"
          >
            <X size={14} /> Dialog schließen
          </button>
        </div>
      </div>
    </dialog>
  );
};
