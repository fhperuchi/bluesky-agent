import { useState, useEffect, useCallback, useMemo } from 'react';
import { CveTable } from './components/CveTable.js';
import { FilterBar } from './components/FilterBar.js';
import { StatsBar } from './components/StatsBar.js';
import { Header } from './components/Header.js';
import { CveDetailModal } from './components/CveDetailModal.js';
import {
  fetchCves,
  fetchSeverities,
  fetchProducts,
  type CvesResponse,
  type Filters,
  type StoredCveRecord,
  type Severity,
  type SeverityCounts,
  type SortColumn,
  type SortDirection,
} from './api.js';

const API_BASE = '/api';

const EMPTY_SEVERITY_COUNTS: SeverityCounts = {
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  unknown: 0,
};

const DEFAULT_DESC_COLUMNS = new Set<SortColumn>(['severity', 'lastSeenAt', 'mentions']);

export function App() {
  const [cves, setCves] = useState<StoredCveRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalAll, setTotalAll] = useState(0);
  const [severityCounts, setSeverityCounts] = useState<SeverityCounts>(EMPTY_SEVERITY_COUNTS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({
    severity: [],
    product: [],
    search: '',
  });
  const [severities, setSeverities] = useState<Severity[]>([]);
  const [products, setProducts] = useState<string[]>([]);
  const [selectedCve, setSelectedCve] = useState<StoredCveRecord | null>(null);
  const [offset, setOffset] = useState(0);
  const [limit] = useState(50);
  const [sortBy, setSortBy] = useState<SortColumn>('lastSeenAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const loadFilters = useCallback(async () => {
    try {
      const [sevRes, prodRes] = await Promise.all([
        fetch(`${API_BASE}/filters/severities`).then((r) => r.json()),
        fetch(`${API_BASE}/filters/products`).then((r) => r.json()),
      ]);
      setSeverities(sevRes);
      setProducts(prodRes);
    } catch (err) {
      console.error('Failed to load filters:', err);
    }
  }, []);

  const loadCves = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (filters.severity.length > 0) params.set('severity', filters.severity.join(','));
      if (filters.product.length > 0) params.set('product', filters.product.join(','));
      if (filters.search) params.set('search', filters.search);
      params.set('sortBy', sortBy);
      params.set('sortDir', sortDir);
      params.set('limit', limit.toString());
      params.set('offset', offset.toString());

      const res = await fetch(`${API_BASE}/cves?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to fetch CVEs');
      const data: CvesResponse = await res.json();
      setCves(data.cves);
      setTotal(data.total);
      setTotalAll(data.totalAll ?? data.total);
      setSeverityCounts(data.severityCounts ?? EMPTY_SEVERITY_COUNTS);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }, [filters, limit, offset, sortBy, sortDir]);

  useEffect(() => {
    loadFilters();
  }, [loadFilters]);

  useEffect(() => {
    loadCves();
  }, [loadCves]);

  const handleFilterChange = useCallback((newFilters: Filters) => {
    setFilters(newFilters);
    setOffset(0);
  }, []);

  const handlePageChange = useCallback((newOffset: number) => {
    setOffset(newOffset);
  }, []);

  const handleSortChange = useCallback(
    (column: SortColumn) => {
      if (column === sortBy) {
        setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortBy(column);
        setSortDir(DEFAULT_DESC_COLUMNS.has(column) ? 'desc' : 'asc');
      }
      setOffset(0);
    },
    [sortBy],
  );

  const handleCveClick = useCallback((cve: StoredCveRecord) => {
    setSelectedCve(cve);
  }, []);

  const handleCloseModal = useCallback(() => {
    setSelectedCve(null);
  }, []);

  const filteredCount = useMemo(() => total, [total]);

  return (
    <div className="app">
      <Header
        title="CVE Dashboard"
        subtitle={`Monitoring ${totalAll} CVEs from Bluesky firehose`}
      />
      <main className="main">
        <StatsBar
          total={totalAll}
          filtered={filteredCount}
          criticalCount={severityCounts.critical}
          highCount={severityCounts.high}
          loading={loading}
        />
        <FilterBar
          filters={filters}
          onChange={handleFilterChange}
          severities={severities}
          products={products}
          loading={loading}
        />
        <CveTable
          cves={cves}
          loading={loading}
          error={error}
          onRowClick={handleCveClick}
          total={total}
          offset={offset}
          limit={limit}
          onPageChange={handlePageChange}
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={handleSortChange}
        />
      </main>
      {selectedCve && <CveDetailModal cve={selectedCve} onClose={handleCloseModal} />}
    </div>
  );
}
