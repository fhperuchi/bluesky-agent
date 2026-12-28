import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Valkey } from 'iovalkey';
import { Server } from 'typeferry/server';

import {
  BLUESKY_POSTS_SCRAPED_KEY,
  createValkeyClient,
  DEFAULT_VALKEY_URL,
  getScrapedPostsCount,
  redactValkeyUrl,
  type Severity,
  type StoredCveRecord,
} from './cve-store.js';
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

export async function getAllCveRecords(valkey: Valkey): Promise<StoredCveRecord[]> {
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

  return records;
}

export function queryCves(
  records: StoredCveRecord[],
  query: {
    severity?: string;
    product?: string;
    search?: string;
    sortBy?: SortColumn;
    sortDir?: SortDirection;
    limit?: number;
    offset?: number;
  },
) {
  const sortBy: SortColumn =
    query.sortBy && SORT_COLUMNS.has(query.sortBy) ? query.sortBy : 'lastSeenAt';
  const sortDir: SortDirection = query.sortDir === 'asc' ? 'asc' : 'desc';

  const totalAll = records.length;
  let filtered = [...records];

  if (query.severity && query.severity !== 'all') {
    const severities = query.severity.split(',');
    filtered = filtered.filter((r) => severities.includes(r.severity));
  }

  if (query.product && query.product !== 'all') {
    const products = query.product.split(',');
    filtered = filtered.filter(
      (r) =>
        r.affectedProduct &&
        products.some((p) => r.affectedProduct!.toLowerCase().includes(p.toLowerCase())),
    );
  }

  if (query.search) {
    const searchLower = query.search.toLowerCase();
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

  const limitNum = Math.min(query.limit ?? 100, 500);
  const offsetNum = query.offset ?? 0;
  const paginated = filtered.slice(offsetNum, offsetNum + limitNum);

  return {
    cves: paginated,
    total,
    totalAll,
    severityCounts,
    limit: limitNum,
    offset: offsetNum,
  };
}

export async function getUniqueSeverities(valkey: Valkey): Promise<Severity[]> {
  const records = await getAllCveRecords(valkey);
  const severities = new Set<Severity>();
  for (const record of records) {
    if (record.severity) severities.add(record.severity);
  }
  const severityOrder: Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];
  return Array.from(severities).sort((a, b) => severityOrder.indexOf(a) - severityOrder.indexOf(b));
}

export async function getUniqueProducts(valkey: Valkey): Promise<string[]> {
  const records = await getAllCveRecords(valkey);
  const products = new Set<string>();
  for (const record of records) {
    if (record.affectedProduct) products.add(record.affectedProduct);
  }
  return Array.from(products).sort();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface DashboardServerInstance {
  server: Server;
  valkey: Valkey;
  keyspaceSubscriber: Valkey | null;
  close: () => Promise<void>;
}

export async function createDashboardServer(options?: {
  port?: number;
  host?: string;
  valkeyUrl?: string;
}): Promise<DashboardServerInstance> {
  const port = options?.port ?? Number(process.env.PORT || process.env.DASHBOARD_PORT || 3001);
  const host = options?.host ?? process.env.DASHBOARD_HOST ?? '0.0.0.0';
  const valkeyUrl = options?.valkeyUrl ?? process.env.VALKEY_URL ?? DEFAULT_VALKEY_URL;

  const redisUrl = valkeyUrl.replace(/^valkey:/, 'redis:');

  const valkey = createValkeyClient(valkeyUrl);
  valkey.on('error', (err) => {
    console.error('[Dashboard] Valkey error:', err.message);
  });
  valkey.on('ready', () => {
    console.log('[Dashboard] Connected to Valkey at', redactValkeyUrl(valkeyUrl));
  });

  const server = new Server({
    host,
    port,
    redis: { url: redisUrl },
    allowOriginless: true,
    ws: { allowOriginless: true },
    globalInstance: false,
  });

  // Declare real-time events propagated to connected WebSocket clients and cluster
  server.addEvent('cve:updated', { cluster: true });
  server.addEvent('cve:deleted', { cluster: true });
  server.addEvent('cve:stats', { cluster: true });
  server.addEvent('posts:scraped', { cluster: true });

  // TypeFerry RPC Methods
  server.addMethod('cves.list', async (params: any) => {
    const records = await getAllCveRecords(valkey);
    return queryCves(records, {
      severity: params?.severity,
      product: params?.product,
      search: params?.search,
      sortBy: params?.sortBy,
      sortDir: params?.sortDir,
      limit: params?.limit ? Number(params.limit) : 100,
      offset: params?.offset ? Number(params.offset) : 0,
    });
  });

  server.addMethod('cves.get', async (params: { cveId?: string }) => {
    if (!params?.cveId) return null;
    const cveId = params.cveId.toUpperCase();
    const raw = await valkey.get(cveId);
    if (!raw) return null;
    return JSON.parse(raw) as StoredCveRecord;
  });

  server.addMethod('cves.severities', async () => {
    return getUniqueSeverities(valkey);
  });

  server.addMethod('cves.products', async () => {
    return getUniqueProducts(valkey);
  });

  server.addMethod('posts.scraped', async () => {
    return getScrapedPostsCount(valkey);
  });

  // REST endpoints via TypeFerry Hono app
  const app = server.app;

  app.get('/api/health', (c) => {
    return c.json({
      status: 'ok',
      valkey: valkey.status,
      typeferry: {
        ready: server.ready,
        clients: server.allClients.size,
      },
    });
  });

  app.get('/api/stats', async (c) => {
    try {
      const count = await getScrapedPostsCount(valkey);
      return c.json({ blueskyPostsScraped: count });
    } catch (error) {
      console.error('[Dashboard] Error fetching stats:', error);
      return c.json({ error: 'Failed to fetch stats' }, 500);
    }
  });

  app.get('/api/cves', async (c) => {
    try {
      const severity = c.req.query('severity');
      const product = c.req.query('product');
      const search = c.req.query('search');
      const sortBy = c.req.query('sortBy') as SortColumn | undefined;
      const sortDir = c.req.query('sortDir') as SortDirection | undefined;
      const rawLimit = c.req.query('limit');
      const rawOffset = c.req.query('offset');

      const records = await getAllCveRecords(valkey);
      const scrapedCount = await getScrapedPostsCount(valkey);
      const result = queryCves(records, {
        severity,
        product,
        search,
        sortBy,
        sortDir,
        limit: rawLimit ? parseInt(rawLimit, 10) : 100,
        offset: rawOffset ? parseInt(rawOffset, 10) : 0,
      });

      return c.json({
        ...result,
        blueskyPostsScraped: scrapedCount,
      });
    } catch (error) {
      console.error('[Dashboard] Error fetching CVEs:', error);
      return c.json({ error: 'Failed to fetch CVEs' }, 500);
    }
  });

  app.get('/api/filters/severities', async (c) => {
    try {
      const severities = await getUniqueSeverities(valkey);
      return c.json(severities);
    } catch (error) {
      console.error('[Dashboard] Error fetching severities:', error);
      return c.json({ error: 'Failed to fetch severities' }, 500);
    }
  });

  app.get('/api/filters/products', async (c) => {
    try {
      const products = await getUniqueProducts(valkey);
      return c.json(products);
    } catch (error) {
      console.error('[Dashboard] Error fetching products:', error);
      return c.json({ error: 'Failed to fetch products' }, 500);
    }
  });

  app.get('/api/cves/:cveId', async (c) => {
    try {
      const cveId = c.req.param('cveId').toUpperCase();
      const raw = await valkey.get(cveId);
      if (!raw) {
        return c.json({ error: 'CVE not found' }, 404);
      }
      const parsed = JSON.parse(raw) as StoredCveRecord;
      return c.json(parsed);
    } catch (error) {
      console.error('[Dashboard] Error fetching CVE:', error);
      return c.json({ error: 'Failed to fetch CVE' }, 500);
    }
  });

  // Serve static files in production
  server.static(join(__dirname, '../dist'), true);

  // Set up Valkey keyspace notifications as an automated sync fallback
  let keyspaceSubscriber: Valkey | null = null;
  let keyspacePostsDebounce: NodeJS.Timeout | null = null;
  try {
    await valkey.config('SET', 'notify-keyspace-events', 'KEA');
    keyspaceSubscriber = valkey.duplicate();
    await keyspaceSubscriber.psubscribe('__keyevent@*__:*');
    keyspaceSubscriber.on('pmessage', async (_pattern, channel, key) => {
      if (typeof key === 'string' && key.startsWith('CVE-')) {
        const action = channel.split(':').pop();
        if (action === 'set') {
          const raw = await valkey.get(key);
          if (raw) {
            try {
              const parsed = JSON.parse(raw) as StoredCveRecord;
              if (parsed.cve && parsed.mentions) {
                server.emit('cve:updated', parsed);
              }
            } catch {
              // Ignore malformed key values
            }
          }
        } else if (action === 'del') {
          server.emit('cve:deleted', { cve: key });
        }
      } else if (key === BLUESKY_POSTS_SCRAPED_KEY) {
        if (!keyspacePostsDebounce) {
          keyspacePostsDebounce = setTimeout(async () => {
            keyspacePostsDebounce = null;
            try {
              const count = await getScrapedPostsCount(valkey);
              server.emit('posts:scraped', { count });
            } catch {
              // Ignore errors during shutdown
            }
          }, 50);
        }
      }
    });
  } catch (err) {
    console.warn('[Dashboard] Notice: Valkey keyspace notifications not enabled:', err);
  }

  await server.isReady();

  const close = async () => {
    if (keyspacePostsDebounce) {
      clearTimeout(keyspacePostsDebounce);
      keyspacePostsDebounce = null;
    }
    if (keyspaceSubscriber) {
      try {
        await keyspaceSubscriber.quit();
      } catch {
        keyspaceSubscriber.disconnect();
      }
    }
    await server.close();
    try {
      await valkey.quit();
    } catch {
      valkey.disconnect();
    }
  };

  return {
    server,
    valkey,
    keyspaceSubscriber,
    close,
  };
}

// Start server if executed directly
if (process.argv[1]?.endsWith('dashboard-server.ts')) {
  const PORT = Number(process.env.PORT || process.env.DASHBOARD_PORT || 3001);
  const instance = await createDashboardServer({ port: PORT });
  console.log(`[Dashboard] TypeFerry server running at http://localhost:${PORT}`);
  console.log(`[Dashboard] Real-time WebSocket endpoint at ws://localhost:${PORT}/typeferry-ws`);
  console.log(`[Dashboard] REST API available at http://localhost:${PORT}/api`);

  const shutdown = async () => {
    console.log('[Dashboard] Shutting down TypeFerry and Valkey connections...');
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
