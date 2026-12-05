import type {
  StoredCveRecord,
  Severity,
  SeverityCounts,
  SortColumn,
  SortDirection,
  CvesResponse,
  Filters,
  DashboardStats,
} from './types.js';

export type {
  StoredCveRecord,
  Severity,
  SeverityCounts,
  SortColumn,
  SortDirection,
  CvesResponse,
  Filters,
  DashboardStats,
};

const API_BASE = '/api';

export async function fetchCves(params: {
  severity?: string[];
  product?: string[];
  search?: string;
  sortBy?: SortColumn;
  sortDir?: SortDirection;
  limit?: number;
  offset?: number;
}): Promise<CvesResponse> {
  const searchParams = new URLSearchParams();
  if (params.severity && params.severity.length > 0) {
    searchParams.set('severity', params.severity.join(','));
  }
  if (params.product && params.product.length > 0) {
    searchParams.set('product', params.product.join(','));
  }
  if (params.search) {
    searchParams.set('search', params.search);
  }
  if (params.sortBy) {
    searchParams.set('sortBy', params.sortBy);
  }
  if (params.sortDir) {
    searchParams.set('sortDir', params.sortDir);
  }
  if (params.limit) {
    searchParams.set('limit', params.limit.toString());
  }
  if (params.offset) {
    searchParams.set('offset', params.offset.toString());
  }

  const res = await fetch(`${API_BASE}/cves?${searchParams.toString()}`);
  if (!res.ok) {
    throw new Error('Failed to fetch CVEs');
  }
  return res.json();
}

export async function fetchSeverities(): Promise<Severity[]> {
  const res = await fetch(`${API_BASE}/filters/severities`);
  if (!res.ok) {
    throw new Error('Failed to fetch severities');
  }
  return res.json();
}

export async function fetchProducts(): Promise<string[]> {
  const res = await fetch(`${API_BASE}/filters/products`);
  if (!res.ok) {
    throw new Error('Failed to fetch products');
  }
  return res.json();
}

export async function fetchCveDetail(cveId: string): Promise<StoredCveRecord> {
  const res = await fetch(`${API_BASE}/cves/${encodeURIComponent(cveId)}`);
  if (!res.ok) {
    throw new Error('Failed to fetch CVE detail');
  }
  return res.json();
}

export async function fetchStats(): Promise<DashboardStats> {
  const res = await fetch(`${API_BASE}/stats`);
  if (!res.ok) {
    throw new Error('Failed to fetch stats');
  }
  return res.json();
}
