import { useCallback, useMemo, useState } from 'react';

import type { Filters, Severity } from '../types.js';

interface FilterBarProps {
  filters: Filters;
  onChange: (filters: Filters) => void;
  severities: Severity[];
  products: string[];
  loading: boolean;
}

export function FilterBar({ filters, onChange, severities, products, loading }: FilterBarProps) {
  const [searchInput, setSearchInput] = useState(filters.search);
  const [openDropdown, setOpenDropdown] = useState<'severity' | 'product' | null>(null);

  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
  }, []);

  const handleSearchSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      onChange({ ...filters, search: searchInput });
    },
    [filters, onChange, searchInput],
  );

  const handleSeverityToggle = useCallback(
    (severity: Severity) => {
      const newSeverities = filters.severity.includes(severity)
        ? filters.severity.filter((s: string) => s !== severity)
        : [...filters.severity, severity];
      onChange({ ...filters, severity: newSeverities });
    },
    [filters, onChange],
  );

  const handleProductToggle = useCallback(
    (product: string) => {
      const newProducts = filters.product.includes(product)
        ? filters.product.filter((p: string) => p !== product)
        : [...filters.product, product];
      onChange({ ...filters, product: newProducts });
    },
    [filters, onChange],
  );

  const handleClearAll = useCallback(() => {
    onChange({ severity: [], product: [], search: '' });
    setSearchInput('');
  }, [onChange]);

  const hasActiveFilters = useMemo(
    () => filters.severity.length > 0 || filters.product.length > 0 || filters.search.length > 0,
    [filters],
  );

  if (loading) {
    return (
      <div className="filter-bar loading">
        <div className="filter-skeleton" />
        <div className="filter-skeleton" />
        <div className="filter-skeleton" />
      </div>
    );
  }

  return (
    <div className="filter-bar">
      <form onSubmit={handleSearchSubmit} className="filter-search">
        <label htmlFor="cve-search" className="visually-hidden">
          Search CVEs
        </label>
        <input
          id="cve-search"
          type="search"
          placeholder="Search CVE ID, product, summary..."
          value={searchInput}
          onChange={(e) => handleSearchChange(e.target.value)}
          className="search-input"
          disabled={loading}
        />
        <button type="submit" className="search-btn" disabled={loading || !searchInput.trim()}>
          Search
        </button>
      </form>

      <div className="filter-groups">
        <div className="filter-group">
          <button
            type="button"
            className={`filter-dropdown-btn ${openDropdown === 'severity' ? 'open' : ''}`}
            onClick={() => setOpenDropdown(openDropdown === 'severity' ? null : 'severity')}
            aria-expanded={openDropdown === 'severity'}
            aria-haspopup="listbox"
          >
            Severity
            <span className="dropdown-arrow" />
          </button>
          {openDropdown === 'severity' && (
            <div className="filter-dropdown" role="listbox">
              {severities.map((sev) => (
                <label key={sev} className="filter-option" role="option">
                  <input
                    type="checkbox"
                    checked={filters.severity.includes(sev)}
                    onChange={() => handleSeverityToggle(sev)}
                    disabled={loading}
                  />
                  <span className={`severity-badge ${sev}`}>{sev}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="filter-group">
          <button
            type="button"
            className={`filter-dropdown-btn ${openDropdown === 'product' ? 'open' : ''}`}
            onClick={() => setOpenDropdown(openDropdown === 'product' ? null : 'product')}
            aria-expanded={openDropdown === 'product'}
            aria-haspopup="listbox"
          >
            Product
            <span className="dropdown-arrow" />
          </button>
          {openDropdown === 'product' && (
            <div className="filter-dropdown" role="listbox">
              {products.slice(0, 50).map((prod) => (
                <label key={prod} className="filter-option" role="option">
                  <input
                    type="checkbox"
                    checked={filters.product.includes(prod)}
                    onChange={() => handleProductToggle(prod)}
                    disabled={loading}
                  />
                  <span>{prod}</span>
                </label>
              ))}
              {products.length > 50 && (
                <div className="filter-option disabled">
                  <span>+ {products.length - 50} more...</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {hasActiveFilters && (
        <button type="button" className="clear-filters-btn" onClick={handleClearAll}>
          Clear filters
        </button>
      )}
    </div>
  );
}
