import { Valkey } from 'iovalkey';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createValkeyClient, type StoredCveRecord, type Severity } from './cve-store.js';
import type { SortColumn, SortDirection } from './types.js';

const SORT_COLUMNS = new Set<SortColumn>([
  'cve',
  'severity',
  'product',
  'summary',
  'lastSeenAt',
  'mentions',
]);

const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  unknown: 0,
};

function compareCveIds(a: string, b: string): number {
  const matchA = /^CVE-(\d+)-(\d+)$/i.exec(a);
  const matchB = /^CVE-(\d+)-(\d+)$/i.exec(b);
  if (matchA && matchB) {
    const yearDiff = Number(matchA[1]) - Number(matchB[1]);
    if (yearDiff !== 0) return yearDiff;
    return Number(matchA[2]) - Number(matchB[2]);
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function compareRecords(
  a: StoredCveRecord,
  b: StoredCveRecord,
  sortBy: SortColumn,
  sortDir: SortDirection,
): number {
  const factor = sortDir === 'asc' ? 1 : -1;
  let cmp = 0;

  switch (sortBy) {
    case 'cve':
      cmp = compareCveIds(a.cve, b.cve) * factor;
      break;
    case 'severity':
      cmp = ((SEVERITY_WEIGHT[a.severity] ?? 0) - (SEVERITY_WEIGHT[b.severity] ?? 0)) * factor;
      break;
    case 'product': {
      const prodA = a.affectedProduct?.trim() ?? '';
      const prodB = b.affectedProduct?.trim() ?? '';
      if (!prodA && !prodB) {
        cmp = 0;
      } else if (!prodA) {
        cmp = 1;
      } else if (!prodB) {
        cmp = -1;
      } else {
        cmp = prodA.localeCompare(prodB, undefined, { sensitivity: 'base' }) * factor;
      }
      break;
    }
    case 'summary':
      cmp = a.summary.localeCompare(b.summary, undefined, { sensitivity: 'base' }) * factor;
      break;
    case 'lastSeenAt':
      cmp = (new Date(a.lastSeenAt).getTime() - new Date(b.lastSeenAt).getTime()) * factor;
      break;
    case 'mentions':
      cmp = (a.mentions.length - b.mentions.length) * factor;
      break;
  }

  if (cmp !== 0) return cmp;
  const dateFallback = new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime();
  if (dateFallback !== 0) return dateFallback;
  return a.cve.localeCompare(b.cve);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.DASHBOARD_PORT || 3001;
const VALKEY_URL = process.env.VALKEY_URL || 'valkey://127.0.0.1:6379';

const valkey = createValkeyClient(VALKEY_URL);

valkey.on('error', (err) => {
  console.error('[Dashboard] Valkey error:', err.message);
});

valkey.on('ready', () => {
  console.log('[Dashboard] Connected to Valkey');
});

app.use(express.json());

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', valkey: valkey.status });
});

// Get all CVEs with optional filters
app.get('/api/cves', async (req, res) => {
  try {
    const {
      severity,
      product,
      search,
      sortBy: rawSortBy = 'lastSeenAt',
      sortDir: rawSortDir = 'desc',
      limit = '100',
      offset = '0',
    } = req.query;

    const sortBy: SortColumn =
      typeof rawSortBy === 'string' && SORT_COLUMNS.has(rawSortBy as SortColumn)
        ? (rawSortBy as SortColumn)
        : 'lastSeenAt';
    const sortDir: SortDirection = rawSortDir === 'asc' ? 'asc' : 'desc';

    // Scan all keys matching CVE pattern
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [nextCursor, foundKeys] = await valkey.scan(cursor, 'MATCH', 'CVE-*', 'COUNT', 1000);
      cursor = nextCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    const records: StoredCveRecord[] = [];
    for (const key of keys) {
      const raw = await valkey.get(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as StoredCveRecord;
          if (parsed.cve && parsed.mentions) {
            records.push(parsed);
          }
        } catch {
          // Skip malformed entries
        }
      }
    }

    // Sort by lastSeenAt descending (newest first)
    records.sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());

    const totalAll = records.length;

    // Apply filters
    let filtered = records;

    if (severity && severity !== 'all') {
      const severities = (severity as string).split(',');
      filtered = filtered.filter((r) => severities.includes(r.severity));
    }

    if (product && product !== 'all') {
      const products = (product as string).split(',');
      filtered = filtered.filter(
        (r) =>
          r.affectedProduct &&
          products.some((p) => r.affectedProduct!.toLowerCase().includes(p.toLowerCase())),
      );
    }

    if (search) {
      const searchLower = (search as string).toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.cve.toLowerCase().includes(searchLower) ||
          r.summary.toLowerCase().includes(searchLower) ||
          r.affectedProduct?.toLowerCase().includes(searchLower) ||
          r.mentions.some((m) => m.postText.toLowerCase().includes(searchLower)),
      );
    }

    const total = filtered.length;
    const severityCounts: Record<Severity, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      unknown: 0,
    };
    for (const record of filtered) {
      severityCounts[record.severity] = (severityCounts[record.severity] ?? 0) + 1;
    }

    filtered.sort((a, b) => compareRecords(a, b, sortBy, sortDir));

    const limitNum = Math.min(parseInt(limit as string, 10), 500);
    const offsetNum = parseInt(offset as string, 10);
    const paginated = filtered.slice(offsetNum, offsetNum + limitNum);

    res.json({
      cves: paginated,
      total,
      totalAll,
      severityCounts,
      limit: limitNum,
      offset: offsetNum,
    });
  } catch (error) {
    console.error('[Dashboard] Error fetching CVEs:', error);
    res.status(500).json({ error: 'Failed to fetch CVEs' });
  }
});

// Get unique severities for filter dropdown
app.get('/api/filters/severities', async (_req, res) => {
  try {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [nextCursor, foundKeys] = await valkey.scan(cursor, 'MATCH', 'CVE-*', 'COUNT', 1000);
      cursor = nextCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    const severities = new Set<Severity>();
    for (const key of keys) {
      const raw = await valkey.get(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as StoredCveRecord;
          if (parsed.severity) severities.add(parsed.severity);
        } catch {
          // Skip
        }
      }
    }

    const severityOrder: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];
    const sorted = Array.from(severities).sort(
      (a, b) => severityOrder.indexOf(a) - severityOrder.indexOf(b),
    );
    res.json(sorted);
  } catch (error) {
    console.error('[Dashboard] Error fetching severities:', error);
    res.status(500).json({ error: 'Failed to fetch severities' });
  }
});

// Get unique products for filter dropdown
app.get('/api/filters/products', async (_req, res) => {
  try {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [nextCursor, foundKeys] = await valkey.scan(cursor, 'MATCH', 'CVE-*', 'COUNT', 1000);
      cursor = nextCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    const products = new Set<string>();
    for (const key of keys) {
      const raw = await valkey.get(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as StoredCveRecord;
          if (parsed.affectedProduct) products.add(parsed.affectedProduct);
        } catch {
          // Skip
        }
      }
    }

    res.json(Array.from(products).sort());
  } catch (error) {
    console.error('[Dashboard] Error fetching products:', error);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Get single CVE detail
app.get('/api/cves/:cveId', async (req, res) => {
  try {
    const cveId = req.params.cveId.toUpperCase();
    const raw = await valkey.get(cveId);
    if (!raw) {
      return res.status(404).json({ error: 'CVE not found' });
    }
    const parsed = JSON.parse(raw) as StoredCveRecord;
    res.json(parsed);
  } catch (error) {
    console.error('[Dashboard] Error fetching CVE:', error);
    res.status(500).json({ error: 'Failed to fetch CVE' });
  }
});

// Serve static files in production
app.use(express.static(join(__dirname, '../dist')));

// SPA fallback
app.get('*', (_req, res) => {
  res.sendFile(join(__dirname, '../dist/index.html'));
});

app.listen(PORT, () => {
  console.log(`[Dashboard] Server running at http://localhost:${PORT}`);
  console.log(`[Dashboard] API available at http://localhost:${PORT}/api`);
});

process.on('SIGINT', async () => {
  console.log('[Dashboard] Shutting down...');
  await valkey.quit();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('[Dashboard] Shutting down...');
  await valkey.quit();
  process.exit(0);
});
