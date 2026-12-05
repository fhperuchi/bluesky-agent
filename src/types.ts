export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

export type SortColumn = 'cve' | 'severity' | 'product' | 'summary' | 'lastSeenAt' | 'mentions';

export type SortDirection = 'asc' | 'desc';

export interface CveMention {
  timestamp: string;
  authorDid: string;
  postUrl: string;
  severity: Severity;
  affectedProduct: string | null;
  summary: string;
  postText: string;
}

export interface StoredCveRecord {
  cve: string;
  firstSeenAt: string;
  lastSeenAt: string;
  severity: Severity;
  affectedProduct: string | null;
  summary: string;
  mentions: CveMention[];
}

export type SeverityCounts = Record<Severity, number>;

export interface CvesResponse {
  cves: StoredCveRecord[];
  total: number;
  totalAll?: number;
  severityCounts?: SeverityCounts;
  blueskyPostsScraped?: number;
  limit: number;
  offset: number;
}

export interface DashboardStats {
  blueskyPostsScraped: number;
}

export interface Filters {
  severity: string[];
  product: string[];
  search: string;
}

export const SEVERITY_COLORS: Record<Severity, { bg: string; fg: string; border: string }> = {
  critical: {
    bg: 'var(--severity-critical-bg)',
    fg: 'var(--severity-critical-fg)',
    border: 'var(--severity-critical-border)',
  },
  high: {
    bg: 'var(--severity-high-bg)',
    fg: 'var(--severity-high-fg)',
    border: 'var(--severity-high-border)',
  },
  medium: {
    bg: 'var(--severity-medium-bg)',
    fg: 'var(--severity-medium-fg)',
    border: 'var(--severity-medium-border)',
  },
  low: {
    bg: 'var(--severity-low-bg)',
    fg: 'var(--severity-low-fg)',
    border: 'var(--severity-low-border)',
  },
  unknown: {
    bg: 'var(--severity-unknown-bg)',
    fg: 'var(--severity-unknown-fg)',
    border: 'var(--severity-unknown-border)',
  },
};

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];
