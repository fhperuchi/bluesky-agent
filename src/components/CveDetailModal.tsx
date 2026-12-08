import { useEffect, useRef } from 'react';

import type { Severity, StoredCveRecord } from '../types.js';
import { SEVERITY_ORDER } from '../types.js';

interface CveDetailModalProps {
  cve: StoredCveRecord;
  onClose: () => void;
}

function formatDate(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    });
  } catch {
    return dateStr;
  }
}

function getSeverityRank(severity: Severity): number {
  return SEVERITY_ORDER.indexOf(severity);
}

export function CveDetailModal({ cve, onClose }: CveDetailModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const previousActiveElement = useRef<HTMLElement | null>(null);

  useEffect(() => {
    previousActiveElement.current = document.activeElement as HTMLElement;
    modalRef.current?.focus();
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
      if (e.key === 'Tab') {
        const focusableElements = modalRef.current?.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        if (focusableElements && focusableElements.length > 0) {
          const first = focusableElements[0] as HTMLElement;
          const last = focusableElements[focusableElements.length - 1] as HTMLElement;
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
      previousActiveElement.current?.focus();
    };
  }, [onClose]);

  const sortedMentions = [...cve.mentions].sort(
    (a, b) => getSeverityRank(b.severity) - getSeverityRank(a.severity),
  );

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div className="modal" ref={modalRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <h2 id="modal-title" className="modal-title">
            <code className="modal-cve-id">{cve.cve}</code>
          </h2>
          <span
            className={`modal-severity ${cve.severity}`}
            style={{
              backgroundColor: `var(--severity-${cve.severity}-bg)`,
              color: `var(--severity-${cve.severity}-fg)`,
              borderColor: `var(--severity-${cve.severity}-border)`,
            }}
          >
            {cve.severity.toUpperCase()}
          </span>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close modal">
            ×
          </button>
        </header>

        <div className="modal-content">
          <section className="modal-section">
            <h3 className="section-title">Overview</h3>
            <dl className="detail-grid">
              <div className="detail-item">
                <dt>Product</dt>
                <dd>{cve.affectedProduct || 'Not specified'}</dd>
              </div>
              <div className="detail-item">
                <dt>First Seen</dt>
                <dd>
                  <time dateTime={cve.firstSeenAt}>{formatDate(cve.firstSeenAt)}</time>
                </dd>
              </div>
              <div className="detail-item">
                <dt>Last Seen</dt>
                <dd>
                  <time dateTime={cve.lastSeenAt}>{formatDate(cve.lastSeenAt)}</time>
                </dd>
              </div>
              <div className="detail-item">
                <dt>Total Mentions</dt>
                <dd>{cve.mentions.length}</dd>
              </div>
            </dl>
          </section>

          <section className="modal-section">
            <h3 className="section-title">Summary</h3>
            <p className="modal-summary">{cve.summary}</p>
          </section>

          <section className="modal-section">
            <h3 className="section-title">Mentions ({cve.mentions.length})</h3>
            <div className="mentions-list">
              {sortedMentions.map((mention, index) => (
                <article key={index} className="mention-card">
                  <header className="mention-header">
                    <span
                      className={`severity-badge ${mention.severity}`}
                      style={{
                        backgroundColor: `var(--severity-${mention.severity}-bg)`,
                        color: `var(--severity-${mention.severity}-fg)`,
                        borderColor: `var(--severity-${mention.severity}-border)`,
                      }}
                    >
                      {mention.severity.toUpperCase()}
                    </span>
                    <time className="mention-time" dateTime={mention.timestamp}>
                      {formatDate(mention.timestamp)}
                    </time>
                  </header>
                  {mention.affectedProduct && (
                    <p className="mention-product">
                      <strong>Product:</strong> {mention.affectedProduct}
                    </p>
                  )}
                  <p className="mention-summary">
                    <strong>Summary:</strong> {mention.summary}
                  </p>
                  <p className="mention-text">
                    <strong>Post:</strong> {mention.postText}
                  </p>
                  <footer className="mention-footer">
                    <a
                      href={mention.postUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mention-link"
                    >
                      View on Bluesky →
                    </a>
                    <span className="mention-author">{mention.authorDid}</span>
                  </footer>
                </article>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
