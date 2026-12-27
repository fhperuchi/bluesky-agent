import { Valkey } from 'iovalkey';
import { Client } from 'typeferry/client';
import { parseRedisEnvelope } from 'typeferry/server/transports';
import { afterAll, beforeAll, describe, expect, it } from 'typeferry/test';
import { NO_CHANNEL, Presentation } from 'typeferry/utils';

import {
  BLUESKY_POSTS_SCRAPED_KEY,
  createCveEventEnvelope,
  createScrapedPostsEventEnvelope,
  DEFAULT_VALKEY_URL,
  getJetstreamCursor,
  getScrapedPostsCount,
  incrementScrapedPosts,
  JETSTREAM_CURSOR_KEY,
  redactValkeyUrl,
  saveCvesToValkey,
  setJetstreamCursor,
  setScrapedPostsCount,
  type StoredCveRecord,
  type VulnerabilityReport,
} from '../src/cve-store.js';
import { createDashboardServer, type DashboardServerInstance } from '../src/dashboard-server.js';

describe('TypeFerry & Valkey Real-Time Integration', () => {
  const TEST_PORT = 3199;
  const VALKEY_URL = process.env.VALKEY_URL || DEFAULT_VALKEY_URL;
  let valkey: Valkey;
  let dashboard: DashboardServerInstance;
  let client: Client;

  beforeAll(async () => {
    valkey = new Valkey(VALKEY_URL);

    dashboard = await createDashboardServer({
      port: TEST_PORT,
      host: '127.0.0.1',
      valkeyUrl: VALKEY_URL,
    });

    client = new Client({
      host: '127.0.0.1',
      port: TEST_PORT,
    });

    await client.connect();
  });

  afterAll(async () => {
    await client.close();
    await dashboard.close();
    await valkey.quit();
  });

  it('redactValkeyUrl hides credentials and keeps other URLs unchanged', () => {
    expect(redactValkeyUrl('valkey://:p@ss@valkey:6379')).toBe('valkey://***@valkey:6379');
    expect(redactValkeyUrl('rediss://user:secret@valkey:6379/0')).toBe(
      'rediss://***@valkey:6379/0',
    );
    expect(redactValkeyUrl(DEFAULT_VALKEY_URL)).toBe(DEFAULT_VALKEY_URL);
  });

  it('createCveEventEnvelope generates a valid TypeFerry wire envelope', () => {
    const record: StoredCveRecord = {
      cve: 'CVE-2026-0001',
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      severity: 'critical',
      affectedProduct: 'Linux Kernel',
      summary: 'Buffer overflow vulnerability in network stack',
      mentions: [],
    };

    const envelope = createCveEventEnvelope('cve:updated', record);
    expect(typeof envelope).toBe('string');

    const decoded = parseRedisEnvelope(envelope);
    expect(decoded).not.toBeNull();
    expect(decoded?.event).toBe('cve:updated');
    expect(decoded?.channel).toBe(NO_CHANNEL);

    const message = Presentation.decode(decoded!.message) as {
      params: StoredCveRecord;
      event: string;
    };
    expect(message.event).toBe('cve:updated');
    expect(message.params.cve).toBe('CVE-2026-0001');
    expect(message.params.severity).toBe('critical');
    expect(message.params.affectedProduct).toBe('Linux Kernel');
  });

  it('propagates real-time CVE updates from Valkey to TypeFerry client via saveCvesToValkey', async () => {
    const testCveId = 'CVE-2026-77777';
    await valkey.del(testCveId);

    const receivedEvents: StoredCveRecord[] = [];
    const channel = client.channel();
    expect(channel).not.toBeNull();

    channel?.on('cve:updated', (data: StoredCveRecord) => {
      if (data?.cve === testCveId) {
        receivedEvents.push(data);
      }
    });

    await channel?.subscribe('cve:updated');

    const report: VulnerabilityReport = {
      timestamp: new Date().toISOString(),
      authorDid: 'did:plc:test12345',
      postUrl: 'https://bsky.app/profile/test/post/1',
      cve: testCveId,
      severity: 'high',
      affectedProduct: 'OpenSSL',
      summary: 'Memory corruption in TLS handshake',
      postText: `Critical issue discovered in OpenSSL ${testCveId}`,
    };

    const saved = await saveCvesToValkey(valkey, report);
    expect(saved).toContain(testCveId);

    // Wait for real-time propagation over WebSocket
    const start = Date.now();
    while (receivedEvents.length === 0 && Date.now() - start < 3000) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(receivedEvents.length).toBeGreaterThanOrEqual(1);
    const firstEvent = receivedEvents[0];
    expect(firstEvent).toBeDefined();
    expect(firstEvent?.cve).toBe(testCveId);
    expect(firstEvent?.severity).toBe('high');
    expect(firstEvent?.affectedProduct).toBe('OpenSSL');
    expect(firstEvent?.mentions).toHaveLength(1);

    // Cleanup
    await valkey.del(testCveId);
  });

  it('serves REST API health and CVE endpoints through TypeFerry server', async () => {
    const healthRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`);
    expect(healthRes.ok).toBe(true);
    const health = await healthRes.json();
    expect(health.status).toBe('ok');
    expect(health.typeferry.ready).toBe(true);

    const cvesRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/cves?limit=10`);
    expect(cvesRes.ok).toBe(true);
    const cves = await cvesRes.json();
    expect(Array.isArray(cves.cves)).toBe(true);
    expect(typeof cves.total).toBe('number');
  });

  it('executes TypeFerry RPC methods cves.list and cves.get', async () => {
    const testCveId = 'CVE-2026-88888';
    const testRecord: StoredCveRecord = {
      cve: testCveId,
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      severity: 'critical',
      affectedProduct: 'Node.js',
      summary: 'Prototype pollution in query parser',
      mentions: [],
    };
    await valkey.set(testCveId, JSON.stringify(testRecord));

    const listResult = await client.call<any, any>('cves.list', { search: 'Node.js' });
    expect(listResult).toBeDefined();
    expect(listResult.cves.some((c: StoredCveRecord) => c.cve === testCveId)).toBe(true);

    const getResult = await client.call<any, StoredCveRecord>('cves.get', { cveId: testCveId });
    expect(getResult).toBeDefined();
    expect(getResult?.cve).toBe(testCveId);
    expect(getResult?.affectedProduct).toBe('Node.js');

    await valkey.del(testCveId);
  });

  it('createScrapedPostsEventEnvelope generates a valid TypeFerry wire envelope for scraped posts count', () => {
    const envelope = createScrapedPostsEventEnvelope(12345);
    expect(typeof envelope).toBe('string');

    const decoded = parseRedisEnvelope(envelope);
    expect(decoded).not.toBeNull();
    expect(decoded?.event).toBe('posts:scraped');
    expect(decoded?.channel).toBe(NO_CHANNEL);

    const message = Presentation.decode(decoded!.message) as {
      params: { count: number };
      event: string;
    };
    expect(message.event).toBe('posts:scraped');
    expect(message.params.count).toBe(12345);
  });

  it('stores and increments scraped BlueSky posts count in Valkey record under key blueskyPostsScraped', async () => {
    expect(BLUESKY_POSTS_SCRAPED_KEY).toBe('blueskyPostsScraped');

    // Test direct valkey record key
    await valkey.set(BLUESKY_POSTS_SCRAPED_KEY, '100');
    const readDirect = await valkey.get('blueskyPostsScraped');
    expect(readDirect).toBe('100');

    // Test helper get
    const count = await getScrapedPostsCount(valkey);
    expect(count).toBe(100);

    // Test increment
    const incremented = await incrementScrapedPosts(valkey, 5);
    expect(incremented).toBe(105);

    const verified = await valkey.get('blueskyPostsScraped');
    expect(verified).toBe('105');
  });

  it('stores and retrieves Jetstream cursor microsecond timestamp in Valkey', async () => {
    expect(JETSTREAM_CURSOR_KEY).toBe('blueskyJetstreamCursor');

    // Clean up key if present
    await valkey.del(JETSTREAM_CURSOR_KEY);
    const initialCursor = await getJetstreamCursor(valkey);
    expect(initialCursor).toBeNull();

    // Store cursor
    const testCursor = 1733488700000000;
    await setJetstreamCursor(valkey, testCursor);

    const retrievedCursor = await getJetstreamCursor(valkey);
    expect(retrievedCursor).toBe(testCursor);

    const raw = await valkey.get(JETSTREAM_CURSOR_KEY);
    expect(raw).toBe('1733488700000000');
  });

  it('propagates real-time posts:scraped updates from Valkey to TypeFerry client', async () => {
    const receivedEvents: Array<{ count: number }> = [];
    const channel = client.channel();
    expect(channel).not.toBeNull();

    channel?.on('posts:scraped', (data: { count: number }) => {
      receivedEvents.push(data);
    });

    await channel?.subscribe('posts:scraped');

    await setScrapedPostsCount(valkey, 250);

    const start = Date.now();
    while (receivedEvents.length === 0 && Date.now() - start < 3000) {
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(receivedEvents.length).toBeGreaterThanOrEqual(1);
    expect(receivedEvents[receivedEvents.length - 1]?.count).toBeGreaterThanOrEqual(250);
  });

  it('serves /api/stats and /api/cves with blueskyPostsScraped count', async () => {
    await setScrapedPostsCount(valkey, 350, false);

    const statsRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/stats`);
    expect(statsRes.ok).toBe(true);
    const stats = await statsRes.json();
    expect(stats.blueskyPostsScraped).toBeGreaterThanOrEqual(350);

    const cvesRes = await fetch(`http://127.0.0.1:${TEST_PORT}/api/cves?limit=5`);
    expect(cvesRes.ok).toBe(true);
    const cves = await cvesRes.json();
    expect(cves.blueskyPostsScraped).toBeGreaterThanOrEqual(350);
  });

  it('executes TypeFerry RPC method posts.scraped', async () => {
    await setScrapedPostsCount(valkey, 420, false);

    const result = await client.call<any, number>('posts.scraped');
    expect(result).toBeGreaterThanOrEqual(420);
  });
});
