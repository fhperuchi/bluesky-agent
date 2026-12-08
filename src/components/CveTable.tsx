import { useMemo } from 'react';

import type { Severity, SortColumn, SortDirection, StoredCveRecord } from '../types.js';

interface CveTableProps {
  cves: StoredCveRecord[];
  loading: boolean;
  error: string | null;
  onRowClick: (cve: StoredCveRecord) => void;
  total: number;
  offset: number;
  limit: number;
  onPageChange: (offset: number) => void;
  sortBy: SortColumn;
  sortDir: SortDirection;
  onSortChange: (column: SortColumn) => void;
  recentlyUpdatedCves?: Set<string>;
}

const COLUMNS: Array<{
  key: SortColumn;
  label: string;
  alignRight?: boolean;
  width?: string;
}> = [
  { key: 'cve', label: 'CVE', width: '135px' },
  { key: 'severity', label: 'Severity', width: '105px' },
  { key: 'product', label: 'Product', width: '340px' },
  { key: 'summary', label: 'Summary', width: '320px' },
  { key: 'lastSeenAt', label: 'Last Seen', width: '155px' },
  { key: 'mentions', label: 'Mentions', alignRight: true, width: '85px' },
];

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
  unknown: 'UNKNOWN',
};

function formatDate(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 1) + '…';
}

export function CveTable({
  cves,
  loading,
  error,
  onRowClick,
  total,
  offset,
  limit,
  onPageChange,
  sortBy,
  sortDir,
  onSortChange,
  recentlyUpdatedCves,
}: CveTableProps) {
  const totalPages = useMemo(() => Math.ceil(total / limit), [total, limit]);
  const currentPage = useMemo(() => Math.floor(offset / limit) + 1, [offset, limit]);

  const renderTableHeader = () => (
    <thead>
      <tr>
        {COLUMNS.map((col) => {
          const isActive = sortBy === col.key;
          const ariaSort = isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
          const indicator = isActive ? (sortDir === 'asc' ? '▲' : '▼') : '⇅';
          return (
            <th
              key={col.key}
              scope="col"
              className="sortable"
              aria-sort={ariaSort}
              style={col.width ? { width: col.width } : undefined}
            >
              <button
                type="button"
                className={`sort-btn${isActive ? ' active' : ''}${col.alignRight ? ' align-right' : ''}`}
                onClick={() => onSortChange(col.key)}
                aria-label={`Sort by ${col.label}`}
              >
                <span>{col.label}</span>
                <span className="sort-indicator" aria-hidden="true">
                  {indicator}
                </span>
              </button>
            </th>
          );
        })}
      </tr>
    </thead>
  );

  if (loading && cves.length === 0) {
    return (
      <div className="cve-table-container loading">
        <table className="cve-table" role="grid">
          {renderTableHeader()}
          <tbody>
            {[...Array(5)].map((_, i) => (
              <tr key={i} className="skeleton-row">
                <td>
                  <div className="skeleton-cell" />
                </td>
                <td>
                  <div className="skeleton-cell" />
                </td>
                <td>
                  <div className="skeleton-cell" />
                </td>
                <td>
                  <div className="skeleton-cell wide" />
                </td>
                <td>
                  <div className="skeleton-cell" />
                </td>
                <td>
                  <div className="skeleton-cell" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (error) {
    return (
      <div className="cve-table-container error">
        <div className="error-message" role="alert">
          <span className="error-icon" aria-hidden="true">
            ⚠
          </span>
          <span>{error}</span>
          <button type="button" className="retry-btn" onClick={() => onPageChange(offset)}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (cves.length === 0) {
    return (
      <div className="cve-table-container empty">
        <div className="empty-state">
          <span className="empty-icon" aria-hidden="true">
            🔍
          </span>
          <p>No CVEs match your filters.</p>
          <p className="empty-hint">Try adjusting your search or filter criteria.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="cve-table-container">
      <div className="table-wrapper" role="region" aria-label="CVE listings" tabIndex={0}>
        <table className="cve-table" role="grid">
          {renderTableHeader()}
          <tbody>
            {cves.map((cve) => {
              const isUpdated = Boolean(recentlyUpdatedCves?.has(cve.cve));
              return (
                <tr
                  key={cve.cve}
                  className={`cve-row${isUpdated ? ' live-updated' : ''}`}
                  onClick={() => onRowClick(cve)}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onRowClick(cve);
                    }
                  }}
                >
                  <td className="cve-id-cell">
                    <code className="cve-id">{cve.cve}</code>
                  </td>
                  <td className="severity-cell">
                    <span
                      className={`severity-badge ${cve.severity}`}
                      style={{
                        backgroundColor: `var(--severity-${cve.severity}-bg)`,
                        color: `var(--severity-${cve.severity}-fg)`,
                        borderColor: `var(--severity-${cve.severity}-border)`,
                      }}
                    >
                      {SEVERITY_LABELS[cve.severity]}
                    </span>
                  </td>
                  <td className="product-cell">
                    {cve.affectedProduct ? (
                      <span className="product-name" title={cve.affectedProduct}>
                        {cve.affectedProduct}
                      </span>
                    ) : (
                      <span className="product-unknown">—</span>
                    )}
                  </td>
                  <td className="summary-cell">
                    <span className="summary-text" title={cve.summary}>
                      {truncate(cve.summary, 120)}
                    </span>
                  </td>
                  <td className="date-cell">
                    <time dateTime={cve.lastSeenAt}>{formatDate(cve.lastSeenAt)}</time>
                  </td>
                  <td className="mentions-cell">
                    <span className="mentions-count">{cve.mentions.length}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <nav className="pagination" aria-label="CVE pages">
          <button
            type="button"
            className="page-btn"
            onClick={() => onPageChange(Math.max(0, offset - limit))}
            disabled={currentPage === 1}
            aria-label="Previous page"
          >
            ‹ Prev
          </button>
          <span className="page-info" aria-live="polite">
            Page {currentPage} of {totalPages}
          </span>
          <button
            type="button"
            className="page-btn"
            onClick={() => onPageChange(offset + limit)}
            disabled={currentPage === totalPages}
            aria-label="Next page"
          >
            Next ›
          </button>
        </nav>
      )}
    </div>
  );
}
