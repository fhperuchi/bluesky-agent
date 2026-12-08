import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type WebSocket, WebSocketServer } from 'ws';

import { DEFAULT_VALKEY_URL } from '../src/cve-store.js';
import {
  buildJetstreamUrl,
  DEFAULT_JETSTREAM_ENDPOINTS,
  type FirehoseController,
  resolveEndpoints,
  startFirehoseListener,
} from '../src/security-firehose.js';

describe('Security Firehose Resiliency & Failover', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('provides default redundant Jetstream endpoints across US East and US West', () => {
    expect(DEFAULT_JETSTREAM_ENDPOINTS.length).toBe(4);
    expect(DEFAULT_JETSTREAM_ENDPOINTS).toContain(
      'wss://jetstream1.us-east.bsky.network/subscribe',
    );
    expect(DEFAULT_JETSTREAM_ENDPOINTS).toContain(
      'wss://jetstream2.us-east.bsky.network/subscribe',
    );
    expect(DEFAULT_JETSTREAM_ENDPOINTS).toContain(
      'wss://jetstream1.us-west.bsky.network/subscribe',
    );
    expect(DEFAULT_JETSTREAM_ENDPOINTS).toContain(
      'wss://jetstream2.us-west.bsky.network/subscribe',
    );
  });

  it('resolves endpoints correctly from JETSTREAM_ENDPOINTS env var', () => {
    process.env.JETSTREAM_ENDPOINTS =
      'wss://node1.example.com/subscribe, wss://node2.example.com/subscribe ';
    const endpoints = resolveEndpoints();
    expect(endpoints).toEqual([
      'wss://node1.example.com/subscribe',
      'wss://node2.example.com/subscribe',
    ]);
  });

  it('resolves single endpoint correctly from JETSTREAM_URL env var', () => {
    delete process.env.JETSTREAM_ENDPOINTS;
    process.env.JETSTREAM_URL = 'wss://single.example.com/subscribe';
    const endpoints = resolveEndpoints();
    expect(endpoints).toEqual(['wss://single.example.com/subscribe']);
  });

  it('buildJetstreamUrl includes wantedCollections and optional cursor', () => {
    const base = 'wss://jetstream1.us-east.bsky.network/subscribe';

    // Without cursor
    const urlWithoutCursor = buildJetstreamUrl(base);
    expect(urlWithoutCursor).toBe(
      'wss://jetstream1.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post',
    );

    // With microsecond cursor timestamp
    const cursor = 1733488700000000;
    const urlWithCursor = buildJetstreamUrl(base, cursor);
    expect(urlWithCursor).toBe(
      'wss://jetstream1.us-east.bsky.network/subscribe?wantedCollections=app.bsky.feed.post&cursor=1733488700000000',
    );
  });

  it('recovers from connection error and reconnects with failover to next endpoint', async () => {
    const TEST_PORT = 3289;
    const mockEndpoint = `ws://127.0.0.1:${TEST_PORT}/subscribe`;
    const invalidEndpoint = `ws://127.0.0.1:${TEST_PORT + 1}/subscribe`;

    let serverConnections = 0;
    const wss = new WebSocketServer({ port: TEST_PORT });

    wss.on('connection', (ws: WebSocket) => {
      serverConnections++;
      // Send a dummy test commit event
      const sampleCommit = {
        did: 'did:plc:test1234',
        time_us: 1733489000000000,
        kind: 'commit',
        commit: {
          rev: 'rev1',
          operation: 'create',
          collection: 'app.bsky.feed.post',
          rkey: 'rkey1',
          record: {
            text: 'Hello world, harmless non-security post',
          },
          cid: 'cid1',
        },
      };
      ws.send(JSON.stringify(sampleCommit));
    });

    const mockValkey = {
      on: vi.fn(),
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
      incrby: vi.fn().mockResolvedValue(1),
      incr: vi.fn().mockResolvedValue(1),
      publish: vi.fn().mockResolvedValue(1),
      quit: vi.fn().mockResolvedValue('OK'),
      disconnect: vi.fn(),
    };

    // Start listener with invalid endpoint first, followed by valid mockEndpoint
    let controller: FirehoseController | null = null;
    try {
      controller = startFirehoseListener({
        endpoints: [invalidEndpoint, mockEndpoint],
        valkeyClient: mockValkey,
        baseReconnectDelayMs: 100,
        maxReconnectDelayMs: 200,
      });

      // Wait for failover reconnection to mockEndpoint
      const start = Date.now();
      while (serverConnections === 0 && Date.now() - start < 4000) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(serverConnections).toBeGreaterThanOrEqual(1);
      const status = controller.getStatus();
      expect(status.connected).toBe(true);
      expect(status.currentEndpoint).toBe(mockEndpoint);
    } finally {
      if (controller) {
        await controller.shutdown();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  });
});
