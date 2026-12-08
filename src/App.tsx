import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSubscribe } from 'typeferry/react';

import {
  type CvesResponse,
  fetchCves,
  fetchProducts,
  fetchSeverities,
  type Filters,
  type Severity,
  type SeverityCounts,
  type SortColumn,
  type SortDirection,
  type StoredCveRecord,
} from './api.js';
import { CveDetailModal } from './components/CveDetailModal.js';
import { CveTable } from './components/CveTable.js';
import { FilterBar } from './components/FilterBar.js';
import { Header } from './components/Header.js';
import { StatsBar } from './components/StatsBar.js';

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
  const [liveEventCount, setLiveEventCount] = useState(0);
  const [scrapedPostsCount, setScrapedPostsCount] = useState(0);
  const [recentlyUpdatedCves, setRecentlyUpdatedCves] = useState<Set<string>>(new Set());

  const loadStats = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/stats`);
      if (res.ok) {
        const data = await res.json();
        if (typeof data.blueskyPostsScraped === 'number') {
          setScrapedPostsCount(data.blueskyPostsScraped);
        }
      }
    } catch (err) {
      console.error('Failed to load stats:', err);
    }
  }, []);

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
      if (typeof data.blueskyPostsScraped === 'number') {
        setScrapedPostsCount(data.blueskyPostsScraped);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }, [filters, limit, offset, sortBy, sortDir]);

  useEffect(() => {
    loadFilters();
    loadStats();
  }, [loadFilters, loadStats]);

  useEffect(() => {
    loadCves();
  }, [loadCves]);

  // Real-time updates from Valkey via TypeFerry
  useSubscribe<[StoredCveRecord]>({ event: 'cve:updated' }, (updatedCve) => {
    if (!updatedCve || !updatedCve.cve) return;

    setLiveEventCount((c) => c + 1);

    // Flash row indicator
    setRecentlyUpdatedCves((prev) => {
      const next = new Set(prev);
      next.add(updatedCve.cve);
      return next;
    });

    setTimeout(() => {
      setRecentlyUpdatedCves((prev) => {
        const next = new Set(prev);
        next.delete(updatedCve.cve);
        return next;
      });
    }, 4000);

    setCves((prevCves) => {
      const existingIdx = prevCves.findIndex((c) => c.cve === updatedCve.cve);
      if (existingIdx !== -1) {
        const next = [...prevCves];
        next[existingIdx] = updatedCve;
        return next;
      }

      // Check whether new CVE matches active filters
      const matchesSeverity =
        filters.severity.length === 0 || filters.severity.includes(updatedCve.severity);
      const matchesProduct =
        filters.product.length === 0 ||
        (updatedCve.affectedProduct &&
          filters.product.some((p) =>
            updatedCve.affectedProduct!.toLowerCase().includes(p.toLowerCase()),
          ));
      const searchLower = filters.search.trim().toLowerCase();
      const matchesSearch =
        !searchLower ||
        updatedCve.cve.toLowerCase().includes(searchLower) ||
        updatedCve.summary.toLowerCase().includes(searchLower) ||
        (updatedCve.affectedProduct &&
          updatedCve.affectedProduct.toLowerCase().includes(searchLower)) ||
        updatedCve.mentions.some((m) => m.postText.toLowerCase().includes(searchLower));

      if (matchesSeverity && matchesProduct && matchesSearch) {
        setTotal((prev) => prev + 1);
        if (offset === 0) {
          return [updatedCve, ...prevCves.slice(0, limit - 1)];
        }
      }
      return prevCves;
    });

    setTotalAll((prev) => prev + 1);
    setSeverityCounts((prev) => ({
      ...prev,
      [updatedCve.severity]: (prev[updatedCve.severity] ?? 0) + 1,
    }));

    // Update open modal if watching this CVE
    setSelectedCve((prev) => (prev?.cve === updatedCve.cve ? updatedCve : prev));

    // Update filter options dynamically
    if (updatedCve.severity) {
      setSeverities((prev) =>
        prev.includes(updatedCve.severity) ? prev : [...prev, updatedCve.severity],
      );
    }
    if (updatedCve.affectedProduct) {
      setProducts((prev) =>
        prev.includes(updatedCve.affectedProduct!)
          ? prev
          : [...prev, updatedCve.affectedProduct!].sort(),
      );
    }
  });

  useSubscribe<[{ cve: string }]>({ event: 'cve:deleted' }, (deleted) => {
    if (!deleted?.cve) return;
    setCves((prev) => prev.filter((c) => c.cve !== deleted.cve));
    setTotal((prev) => Math.max(0, prev - 1));
    setTotalAll((prev) => Math.max(0, prev - 1));
    setSelectedCve((prev) => (prev?.cve === deleted.cve ? null : prev));
  });

  useSubscribe<[{ count?: number } | number]>({ event: 'posts:scraped' }, (data) => {
    if (data === undefined || data === null) return;
    const count = typeof data === 'number' ? data : data?.count;
    if (typeof count === 'number') {
      setScrapedPostsCount(count);
    }
  });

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
        liveEventCount={liveEventCount}
        scrapedPostsCount={scrapedPostsCount}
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
          recentlyUpdatedCves={recentlyUpdatedCves}
        />
      </main>
      {selectedCve && <CveDetailModal cve={selectedCve} onClose={handleCloseModal} />}
    </div>
  );
}
