import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import process from 'node:process';

import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText } from 'ai';
import * as dotenv from 'dotenv';
import WebSocket from 'ws';

import {
  createValkeyClient,
  DEFAULT_VALKEY_URL,
  extractCveIds,
  getJetstreamCursor,
  getScrapedPostsCount,
  incrementScrapedPosts,
  redactValkeyUrl,
  saveCvesToValkey,
  setJetstreamCursor,
  type VulnerabilityReport,
} from './cve-store.js';

dotenv.config();

const google = createGoogleGenerativeAI({
  apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY,
});

// Redundant public Jetstream endpoints for seamless failover
export const DEFAULT_JETSTREAM_ENDPOINTS: readonly string[] = [
  'wss://jetstream1.us-east.bsky.network/subscribe',
  'wss://jetstream2.us-east.bsky.network/subscribe',
  'wss://jetstream1.us-west.bsky.network/subscribe',
  'wss://jetstream2.us-west.bsky.network/subscribe',
];

/**
 * Resolves the configured Jetstream endpoints, supporting comma-separated lists,
 * single URL overrides, or falling back to the 4 geographically redundant instances.
 */
export function resolveEndpoints(): string[] {
  if (process.env.JETSTREAM_ENDPOINTS) {
    const list = process.env.JETSTREAM_ENDPOINTS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length > 0) return list;
  }
  if (process.env.JETSTREAM_URL) {
    return [process.env.JETSTREAM_URL.trim()];
  }
  return [...DEFAULT_JETSTREAM_ENDPOINTS];
}

/**
 * Builds a Jetstream subscription URL with collection filters and optional cursor timestamp.
 */
export function buildJetstreamUrl(baseUrl: string, cursor?: number | null): string {
  const url = new URL(baseUrl);
  url.searchParams.set('wantedCollections', 'app.bsky.feed.post');
  if (cursor && Number.isFinite(cursor) && cursor > 0) {
    url.searchParams.set('cursor', cursor.toString());
  }
  return url.toString();
}

// Fast regex pattern for common security vulnerability keywords & CVEs
const CVE_REGEX = /\bCVE-\d{4}-\d{4,7}\b/i;
const SECURITY_KEYWORDS_REGEX =
  /\b(cve-\d{4}-\d{4,7}|zero-day|0-day|0day|remote code execution|rce|privilege escalation|buffer overflow|arbitrary code execution|sql injection|sqli|cross-site scripting|xss|auth bypass|authentication bypass|security advisory|security flaw|vulnerability|vulnerabilities|exploit|patched in version|malware campaign|zero click|0-click)\b/i;

// Log file for persisted detections
const DETECTIONS_FILE = path.resolve(process.cwd(), 'vulnerabilities.jsonl');

export interface JetstreamCommitEvent {
  did: string;
  time_us: number;
  kind: 'commit';
  commit: {
    rev: string;
    operation: 'create' | 'update' | 'delete';
    collection: string;
    rkey: string;
    record?: {
      $type?: string;
      text?: string;
      createdAt?: string;
      langs?: string[];
    };
    cid: string;
  };
}

// AI classification to verify and structure the detection
async function analyzeVulnerability(postText: string): Promise<{
  isVulnerability: boolean;
  report?: Omit<VulnerabilityReport, 'timestamp' | 'authorDid' | 'postUrl' | 'postText'>;
}> {
  try {
    const { text } = await generateText({
      model: google('gemini-2.5-flash'),
      system: `You are an automated Cyber Threat Intelligence analyzer.
Determine if the provided Bluesky post describes a genuine computer security vulnerability, exploit, advisory, or software patch.
Ignore metaphorical uses (e.g. "feeling emotionally vulnerable", "economic vulnerability") or purely unrelated chatter.

Respond ONLY with valid JSON in this exact structure:
{
  "isVulnerability": boolean,
  "cve": string or null,
  "severity": "low" | "medium" | "high" | "critical" | "unknown",
  "affectedProduct": string or null,
  "summary": "1-sentence summary of the security issue"
}`,
      prompt: `Analyze this post: "${postText}"`,
    });

    const cleaned = text
      .trim()
      .replace(/^```json/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);

    if (parsed.isVulnerability) {
      return {
        isVulnerability: true,
        report: {
          cve: parsed.cve || null,
          severity: parsed.severity || 'unknown',
          affectedProduct: parsed.affectedProduct || null,
          summary: parsed.summary || 'Security vulnerability reported',
        },
      };
    }
    return { isVulnerability: false };
  } catch (error) {
    // If AI classification fails or API key is absent, fallback to regex heuristics
    const cveMatch = postText.match(CVE_REGEX);
    return {
      isVulnerability: true,
      report: {
        cve: cveMatch ? cveMatch[0].toUpperCase() : null,
        severity: 'unknown',
        affectedProduct: null,
        summary: 'Detected via security keyword match',
      },
    };
  }
}

async function logVulnerability(report: VulnerabilityReport) {
  const line = JSON.stringify(report) + '\n';
  await fs.appendFile(DETECTIONS_FILE, line, 'utf-8');
}

export interface FirehoseOptions {
  endpoints?: string[];
  valkeyUrl?: string;
  valkeyClient?: any;
  autoConnect?: boolean;
  heartbeatIntervalMs?: number;
  baseReconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  userAgent?: string;
}

export interface FirehoseController {
  connect: () => void;
  shutdown: (signal?: string) => Promise<void>;
  getStatus: () => {
    connected: boolean;
    currentEndpoint: string;
    reconnectAttempts: number;
    processedPosts: number;
    detectedCount: number;
    lastCursor: number | null;
  };
}

export function startFirehoseListener(options: FirehoseOptions = {}): FirehoseController {
  const valkeyUrl = options.valkeyUrl || process.env.VALKEY_URL || DEFAULT_VALKEY_URL;
  const valkey = options.valkeyClient || createValkeyClient(valkeyUrl);
  const endpoints =
    options.endpoints && options.endpoints.length > 0 ? options.endpoints : resolveEndpoints();

  let currentEndpointIndex = 0;
  let ws: WebSocket | null = null;
  let isConnected = false;
  let isAlive = false;
  let isShuttingDown = false;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let reconnectAttempts = 0;
  let processedPosts = 0;
  let detectedCount = 0;
  let lastCursor: number | null = null;
  let cursorNeedsFlush = false;
  let pendingPostCount = 0;
  let flushTimeout: NodeJS.Timeout | null = null;
  let cursorFailureCount = 0;

  console.log('='.repeat(70));
  console.log('  🛡️  BLUESKY SECURITY VULNERABILITY FIREHOSE MONITOR');
  console.log(`  📡 Configured Endpoints (${endpoints.length}):`);
  for (const ep of endpoints) {
    console.log(`     - ${ep}`);
  }
  console.log(`  💾 Detections saved to: ${DETECTIONS_FILE}`);
  console.log(`  🗄️  CVEs stored in Valkey: ${redactValkeyUrl(valkeyUrl)}`);
  console.log('='.repeat(70));

  valkey.on('ready', async () => {
    console.log(
      `[${new Date().toLocaleTimeString()}] Connected to Valkey (${redactValkeyUrl(valkeyUrl)}).`,
    );
    try {
      const currentCount = await getScrapedPostsCount(valkey);
      if (currentCount > 0 && processedPosts === 0) {
        processedPosts = currentCount;
        console.log(
          `[${new Date().toLocaleTimeString()}] Resuming scraped posts count from Valkey: ${currentCount}`,
        );
      }
    } catch (e) {
      console.warn(
        `[${new Date().toLocaleTimeString()}] Could not load initial scraped posts count:`,
        e,
      );
    }

    try {
      const savedCursor = await getJetstreamCursor(valkey);
      if (savedCursor && !lastCursor) {
        lastCursor = savedCursor;
        console.log(
          `[${new Date().toLocaleTimeString()}] Resuming Jetstream from saved cursor: ${savedCursor}`,
        );
      }
    } catch (e) {
      console.warn(`[${new Date().toLocaleTimeString()}] Could not load saved cursor:`, e);
    }
  });

  async function flushScrapedPosts() {
    if (pendingPostCount === 0 && !cursorNeedsFlush) return;
    const countToFlush = pendingPostCount;
    pendingPostCount = 0;
    cursorNeedsFlush = false;
    if (flushTimeout) {
      clearTimeout(flushTimeout);
      flushTimeout = null;
    }
    try {
      if (countToFlush > 0) {
        await incrementScrapedPosts(valkey, countToFlush);
      }
      if (lastCursor) {
        await setJetstreamCursor(valkey, lastCursor);
      }
    } catch (valkeyError) {
      console.warn(
        `[${new Date().toLocaleTimeString()}] Failed to update scraped posts/cursor in Valkey:`,
        valkeyError,
      );
    }
  }

  function trackScrapedPost() {
    pendingPostCount++;
    if (pendingPostCount >= 20) {
      void flushScrapedPosts();
    } else if (!flushTimeout) {
      flushTimeout = setTimeout(() => {
        void flushScrapedPosts();
      }, 100);
    }
  }

  function cleanupCurrentSocket() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (ws) {
      ws.removeAllListeners();
      try {
        ws.terminate();
      } catch {
        // Ignore termination errors on dead socket
      }
      ws = null;
    }
  }

  function scheduleReconnect(reason: string) {
    if (isShuttingDown) return;
    if (reconnectTimer) return; // Reconnect sequence already pending

    cleanupCurrentSocket();
    isConnected = false;
    reconnectAttempts++;

    // Failover: rotate to next available endpoint in pool
    currentEndpointIndex = (currentEndpointIndex + 1) % endpoints.length;
    const nextEndpoint = endpoints[currentEndpointIndex];

    // If repeated failures occur with a cursor, Jetstream's lookback window may be expired (>36h)
    if (lastCursor && reconnectAttempts >= 4) {
      cursorFailureCount++;
      if (cursorFailureCount >= 2) {
        console.warn(
          `[${new Date().toLocaleTimeString()}] Notice: Repeated failures with cursor ${lastCursor}. Resetting cursor to resume from live head...`,
        );
        lastCursor = null;
        cursorFailureCount = 0;
      }
    }

    const baseDelay = options.baseReconnectDelayMs ?? 1000;
    const maxDelay = options.maxReconnectDelayMs ?? 30000;
    const expDelay = Math.min(baseDelay * Math.pow(1.5, reconnectAttempts), maxDelay);
    const jitter = Math.floor(Math.random() * 1000);
    const delay = Math.round(expDelay + jitter);

    console.warn(
      `[${new Date().toLocaleTimeString()}] ${reason}. Reconnecting to ${nextEndpoint} in ${(delay / 1000).toFixed(1)}s (attempt ${reconnectAttempts})...`,
    );

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect() {
    if (isShuttingDown) return;
    cleanupCurrentSocket();

    const fallbackEndpoint =
      DEFAULT_JETSTREAM_ENDPOINTS[0] ?? 'wss://jetstream1.us-east.bsky.network/subscribe';
    const baseEndpoint = endpoints[currentEndpointIndex] ?? fallbackEndpoint;
    const targetUrl = buildJetstreamUrl(baseEndpoint, lastCursor);

    console.log(
      `[${new Date().toLocaleTimeString()}] Connecting to Bluesky Jetstream (${baseEndpoint})${lastCursor ? ` [cursor: ${lastCursor}]` : ''}...`,
    );

    try {
      ws = new WebSocket(targetUrl, {
        headers: {
          'User-Agent':
            options.userAgent ||
            'Mozilla/5.0 (compatible; BlueskySecurityAgent/1.0; +https://github.com/techstertech/bluesky-agent)',
        },
        handshakeTimeout: 10000,
      });
    } catch (err) {
      scheduleReconnect(
        'Failed to initialize WebSocket: ' + (err instanceof Error ? err.message : String(err)),
      );
      return;
    }

    ws.on('open', () => {
      isConnected = true;
      reconnectAttempts = 0;
      cursorFailureCount = 0;
      isAlive = true;
      console.log(
        `[${new Date().toLocaleTimeString()}] Connected to firehose (${baseEndpoint})! Listening for security posts...`,
      );

      // Heartbeat watchdog: detect silent connection drop / stall
      const heartbeatInterval = options.heartbeatIntervalMs ?? 25000;
      heartbeatTimer = setInterval(() => {
        if (!isAlive) {
          console.warn(
            `[${new Date().toLocaleTimeString()}] Firehose connection stalled (heartbeat missed). Reconnecting...`,
          );
          scheduleReconnect('Connection stalled (heartbeat timeout)');
          return;
        }
        isAlive = false;
        try {
          ws?.ping();
        } catch {
          scheduleReconnect('WebSocket ping failed');
        }
      }, heartbeatInterval);
    });

    ws.on('pong', () => {
      isAlive = true;
    });

    ws.on('message', async (data: WebSocket.RawData) => {
      isAlive = true;
      try {
        const raw = typeof data === 'string' ? data : data.toString('utf-8');
        const commitEvent: JetstreamCommitEvent = JSON.parse(raw);

        if (typeof commitEvent.time_us === 'number') {
          lastCursor = commitEvent.time_us;
          cursorNeedsFlush = true;
        }

        if (
          commitEvent.kind !== 'commit' ||
          commitEvent.commit?.operation !== 'create' ||
          commitEvent.commit?.collection !== 'app.bsky.feed.post' ||
          !commitEvent.commit.record?.text
        ) {
          return;
        }

        processedPosts++;
        trackScrapedPost();
        const postText = commitEvent.commit.record.text;

        // Stage 1: Fast regex match
        if (SECURITY_KEYWORDS_REGEX.test(postText)) {
          const authorDid = commitEvent.did;
          const rkey = commitEvent.commit.rkey;
          const postUrl = `https://bsky.app/profile/${authorDid}/post/${rkey}`;

          // Stage 2: AI verification
          const analysis = await analyzeVulnerability(postText);
          if (analysis.isVulnerability && analysis.report) {
            detectedCount++;
            const cveIds = extractCveIds(analysis.report.cve, postText);
            const report: VulnerabilityReport = {
              timestamp: new Date().toISOString(),
              authorDid,
              postUrl,
              postText,
              ...analysis.report,
              cve: analysis.report.cve ?? cveIds[0] ?? null,
            };

            await logVulnerability(report);

            let savedCves: string[] = [];
            if (cveIds.length > 0) {
              try {
                savedCves = await saveCvesToValkey(valkey, report);
              } catch (valkeyError) {
                console.error(
                  `[${new Date().toLocaleTimeString()}] Failed to save CVE(s) (${cveIds.join(', ')}) to Valkey:`,
                  valkeyError,
                );
              }
            }

            console.log('\n' + '-'.repeat(70));
            console.log(`🚨 [VULNERABILITY DETECTED #${detectedCount}] ${report.timestamp}`);
            console.log(`🔗 Post: ${report.postUrl}`);
            if (cveIds.length > 0) console.log(`🏷️  CVE(s): ${cveIds.join(', ')}`);
            if (savedCves.length > 0) {
              console.log(`🗄️  Saved to Valkey: ${savedCves.join(', ')}`);
            }
            if (report.affectedProduct) console.log(`📦 Product: ${report.affectedProduct}`);
            console.log(`⚠️  Severity: ${report.severity.toUpperCase()}`);
            console.log(`📝 Summary: ${report.summary}`);
            console.log(`💬 Text: "${postText.replace(/\n+/g, ' ')}"`);
            console.log('-'.repeat(70) + '\n');
          }
        }

        if (processedPosts % 1000 === 0) {
          console.log(
            `[${new Date().toLocaleTimeString()}] Processed ${processedPosts} posts (Security alerts: ${detectedCount})`,
          );
        }
      } catch {
        // Silently skip malformed messages
      }
    });

    ws.on('error', (err: Error) => {
      console.error(
        `[${new Date().toLocaleTimeString()}] Firehose WebSocket error on ${baseEndpoint}:`,
        err?.message || err,
      );
      scheduleReconnect(`WebSocket error: ${err?.message || err}`);
    });

    ws.on('close', (code: number, reasonBuffer: Buffer) => {
      const reason = reasonBuffer ? reasonBuffer.toString('utf-8') : '';
      scheduleReconnect(
        `Firehose disconnected (code: ${code}${reason ? `, reason: ${reason}` : ''})`,
      );
    });
  }

  async function shutdown(signal: string = 'MANUAL') {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[${new Date().toLocaleTimeString()}] Received ${signal}, shutting down...`);

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    cleanupCurrentSocket();
    await flushScrapedPosts();
    try {
      await valkey.quit();
    } catch {
      valkey.disconnect();
    }
  }

  process.once('SIGINT', () => void shutdown('SIGINT').then(() => process.exit(0)));
  process.once('SIGTERM', () => void shutdown('SIGTERM').then(() => process.exit(0)));

  // Prevent unhandled promise rejections or exceptions from terminating the process silently
  process.on('unhandledRejection', (reason) => {
    console.warn(
      `[${new Date().toLocaleTimeString()}] [Warning] Unhandled promise rejection:`,
      reason,
    );
  });
  process.on('uncaughtException', (err) => {
    console.error(`[${new Date().toLocaleTimeString()}] [Error] Uncaught exception:`, err);
  });

  if (options.autoConnect !== false) {
    connect();
  }

  return {
    connect,
    shutdown,
    getStatus: () => ({
      connected: isConnected,
      currentEndpoint:
        endpoints[currentEndpointIndex] ??
        DEFAULT_JETSTREAM_ENDPOINTS[0] ??
        'wss://jetstream1.us-east.bsky.network/subscribe',
      reconnectAttempts,
      processedPosts,
      detectedCount,
      lastCursor,
    }),
  };
}

// If executed directly
if (process.argv[1]?.endsWith('security-firehose.ts')) {
  startFirehoseListener();
}
