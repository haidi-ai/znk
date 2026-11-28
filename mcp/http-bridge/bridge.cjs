#!/usr/bin/env node
/*
 * znk-mcp HTTP bridge: MCP stdio -> MCP Streamable HTTP.
 *
 * Zero dependencies. Only Node built-ins: http, crypto, child_process,
 * readline, fs, path, url.
 *
 * One MCP stdio server child per MCP session (Mcp-Session-Id). The bridge
 * forwards newline-delimited JSON-RPC to that child and correlates responses
 * by JSON-RPC id. Sessions are killed on idle timeout, on DELETE, on an
 * in-flight client disconnect, on request timeout and on shutdown. Child
 * processes are killed as a tree on Windows (taskkill /T /F).
 *
 * Transport: POST /mcp (JSON or SSE response), GET /mcp (SSE stream),
 * DELETE /mcp (terminate session), GET /healthz.
 *
 * This bridge is loopback-only by design. It does NOT provide TLS, auth or
 * public ingress. Do not expose it to the internet as-is.
 */
'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const BRIDGE_NAME = 'znk-mcp-http-bridge';
const BRIDGE_VERSION = '0.1.0';
const DEFAULT_PORT = 9701;
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_MAX_CONCURRENCY = 4;
const DEFAULT_MAX_BODY = 2 * 1024 * 1024; // 2 MiB
const DEFAULT_SESSION_IDLE_MS = 5 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 3 * 60 * 1000;
const DEFAULT_MAX_SESSIONS = 16;

// Kept in sync with server.cjs SUPPORTED_PROTOCOL_VERSIONS.
const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
  '2024-10-07',
];

const SSE_HEARTBEAT_MS = 15000;
const SSE_RETRY_MS = 3000;

// ---------------------------------------------------------------------------
// configuration
// ---------------------------------------------------------------------------
function envString(name) {
  const value = process.env[name];
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function envInt(name) {
  const raw = envString(name);
  if (!raw) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) ? value : null;
}

function intOption(raw, fallback, min, max, label) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer in [${min}, ${max}], got ${raw}`);
  }
  return value;
}

function usage() {
  return [
    'Usage: node bridge.cjs [options]',
    '',
    'Options:',
    `  --port <n>                  listen port (default ${DEFAULT_PORT}, loopback only)`,
    `  --server <path>             path to server.cjs (default ../server.cjs)`,
    `  --max-concurrency <n>       max concurrent POST /mcp (default ${DEFAULT_MAX_CONCURRENCY})`,
    `  --max-body <bytes>          max request body (default ${DEFAULT_MAX_BODY})`,
    `  --session-idle-ms <n>       idle session kill (default ${DEFAULT_SESSION_IDLE_MS})`,
    `  --request-timeout-ms <n>    per-request timeout (default ${DEFAULT_REQUEST_TIMEOUT_MS})`,
    `  --max-sessions <n>          max live sessions (default ${DEFAULT_MAX_SESSIONS})`,
    '  --cors <origins>            comma-separated allowed origins; default off',
    '  --quiet                     no informational logs',
    '  --verbose                   per-request / child stderr logs',
    '  --help                      show this help',
    '  --version                   show bridge version',
    '',
    'Environment: MCP_BRIDGE_PORT, MCP_BRIDGE_SERVER, MCP_BRIDGE_MAX_CONCURRENCY,',
    '  MCP_BRIDGE_MAX_BODY, MCP_BRIDGE_SESSION_IDLE_MS, MCP_BRIDGE_REQUEST_TIMEOUT_MS,',
    '  MCP_BRIDGE_MAX_SESSIONS, MCP_BRIDGE_CORS, MCP_BRIDGE_VERBOSE, MCP_BRIDGE_QUIET.',
    '',
    'The bridge always binds 127.0.0.1. There is no --host option on purpose.',
  ].join('\n');
}

function parseConfig(argv) {
  const config = {
    port: envInt('MCP_BRIDGE_PORT') ?? DEFAULT_PORT,
    host: DEFAULT_HOST,
    server: envString('MCP_BRIDGE_SERVER') || path.join(__dirname, '..', 'server.cjs'),
    maxConcurrency: envInt('MCP_BRIDGE_MAX_CONCURRENCY') ?? DEFAULT_MAX_CONCURRENCY,
    maxBody: envInt('MCP_BRIDGE_MAX_BODY') ?? DEFAULT_MAX_BODY,
    sessionIdleMs: envInt('MCP_BRIDGE_SESSION_IDLE_MS') ?? DEFAULT_SESSION_IDLE_MS,
    requestTimeoutMs: envInt('MCP_BRIDGE_REQUEST_TIMEOUT_MS') ?? DEFAULT_REQUEST_TIMEOUT_MS,
    maxSessions: envInt('MCP_BRIDGE_MAX_SESSIONS') ?? DEFAULT_MAX_SESSIONS,
    cors: (envString('MCP_BRIDGE_CORS') || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    quiet: envString('MCP_BRIDGE_QUIET') === '1',
    verbose: envString('MCP_BRIDGE_VERBOSE') === '1',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const take = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${arg} requires a value`);
      }
      index += 1;
      return value;
    };
    switch (arg) {
      case '--port':
        config.port = intOption(take(), DEFAULT_PORT, 1, 65535, '--port');
        break;
      case '--server':
        config.server = take();
        break;
      case '--max-concurrency':
        config.maxConcurrency = intOption(take(), DEFAULT_MAX_CONCURRENCY, 1, 64, '--max-concurrency');
        break;
      case '--max-body':
        config.maxBody = intOption(take(), DEFAULT_MAX_BODY, 1024, 256 * 1024 * 1024, '--max-body');
        break;
      case '--session-idle-ms':
        config.sessionIdleMs = intOption(take(), DEFAULT_SESSION_IDLE_MS, 100, 24 * 60 * 60 * 1000, '--session-idle-ms');
        break;
      case '--request-timeout-ms':
        config.requestTimeoutMs = intOption(take(), DEFAULT_REQUEST_TIMEOUT_MS, 1000, 60 * 60 * 1000, '--request-timeout-ms');
        break;
      case '--max-sessions':
        config.maxSessions = intOption(take(), DEFAULT_MAX_SESSIONS, 1, 256, '--max-sessions');
        break;
      case '--cors':
        config.cors = take()
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean);
        break;
      case '--quiet':
        config.quiet = true;
        break;
      case '--verbose':
        config.verbose = true;
        break;
      case '--help':
      case '-h':
        process.stdout.write(`${usage()}\n`);
        process.exit(0);
        break;
      case '--version':
        process.stdout.write(`${BRIDGE_VERSION}\n`);
        process.exit(0);
        break;
      default:
        throw new Error(`unknown option: ${arg}`);
    }
  }

  config.port = intOption(config.port, DEFAULT_PORT, 1, 65535, 'port');
  config.maxConcurrency = intOption(config.maxConcurrency, DEFAULT_MAX_CONCURRENCY, 1, 64, 'maxConcurrency');
  config.maxBody = intOption(config.maxBody, DEFAULT_MAX_BODY, 1024, 256 * 1024 * 1024, 'maxBody');
  config.sessionIdleMs = intOption(config.sessionIdleMs, DEFAULT_SESSION_IDLE_MS, 100, 24 * 60 * 60 * 1000, 'sessionIdleMs');
  config.requestTimeoutMs = intOption(config.requestTimeoutMs, DEFAULT_REQUEST_TIMEOUT_MS, 1000, 60 * 60 * 1000, 'requestTimeoutMs');
  config.maxSessions = intOption(config.maxSessions, DEFAULT_MAX_SESSIONS, 1, 256, 'maxSessions');
  config.server = path.resolve(config.server);

  if (config.quiet) config.verbose = false;
  if (config.cors.includes('*') && config.cors.length > 1) {
    throw new Error('--cors * cannot be combined with explicit origins');
  }
  return config;
}

let config;
try {
  config = parseConfig(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`[bridge] ${error.message}\n\n${usage()}\n`);
  process.exit(2);
}

if (!fs.existsSync(config.server)) {
  process.stderr.write(`[bridge] server.cjs not found: ${config.server}\n`);
  process.exit(2);
}

function log(...parts) {
  if (config.quiet) return;
  process.stderr.write(`[bridge] ${new Date().toISOString()} ${parts.join(' ')}\n`);
}

function vlog(...parts) {
  if (!config.verbose) return;
  log(...parts);
}

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------
const sessions = new Map();
let activeRequests = 0;
let shuttingDown = false;
const startedAt = Date.now();

class RequestError extends Error {
  constructor(message, httpStatus) {
    super(message);
    this.name = 'RequestError';
    this.httpStatus = httpStatus;
  }
}

function idKey(id) {
  return JSON.stringify(id);
}

function rpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error };
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

// ---------------------------------------------------------------------------
// child process helpers
// ---------------------------------------------------------------------------
function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          /* already gone */
        }
      });
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    /* already gone */
  }
}

function disposeSession(session, reason, options = {}) {
  if (!session.alive) return;
  session.alive = false;
  sessions.delete(session.id);
  vlog(`session ${session.id} closed: ${reason}`);

  for (const subscriber of session.subscribers) {
    try {
      subscriber.end(`event: error\ndata: ${JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: `Session closed: ${reason}` } })}\n\n`);
    } catch {
      /* client already gone */
    }
  }
  session.subscribers.clear();

  for (const pending of session.pending.values()) {
    clearTimeout(pending.timer);
    pending.reject(new RequestError(`Session closed: ${reason}`, 502));
  }
  session.pending.clear();

  if (options.kill !== false && session.child && session.child.exitCode === null) {
    const pid = session.child.pid;
    try {
      session.child.kill();
    } catch {
      /* already gone */
    }
    killProcessTree(pid);
  }
}

function createSession() {
  const id = crypto.randomUUID();
  const session = {
    id,
    child: null,
    pending: new Map(),
    subscribers: new Set(),
    alive: true,
    createdAt: Date.now(),
    lastUsed: Date.now(),
    inflight: 0,
    stderrTail: '',
  };

  const child = spawn(process.execPath, [config.server], {
    cwd: path.dirname(config.server),
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  session.child = child;

  const rl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
    terminal: false,
  });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (trimmed === '') return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      log(`session ${id}: non-JSON line from child (ignored)`);
      return;
    }
    if (message && message.id !== undefined && message.id !== null) {
      const key = idKey(message.id);
      const pending = session.pending.get(key);
      if (pending) {
        clearTimeout(pending.timer);
        session.pending.delete(key);
        pending.resolve(message);
        return;
      }
    }
    // Server-initiated notification (znk-mcp currently emits none): fan out
    // to any GET /mcp SSE subscribers.
    for (const subscriber of session.subscribers) {
      try {
        subscriber.write(`event: message\ndata: ${JSON.stringify(message)}\n\n`);
      } catch {
        /* client already gone; cleaned up by its own close handler */
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    session.stderrTail = (session.stderrTail + text).slice(-8192);
    if (config.verbose) process.stderr.write(`[child ${id.slice(0, 8)}] ${text}`);
  });
  child.stdin.on('error', () => {
    /* child exited; handled by exit */
  });
  child.on('error', (error) => {
    disposeSession(session, `child error: ${error.message}`, { kill: false });
  });
  child.on('exit', (code, signal) => {
    if (!session.alive) return;
    const detail = session.stderrTail.split('\n').filter(Boolean).slice(-3).join(' | ');
    disposeSession(session, `child exited code=${code} signal=${signal}${detail ? ` (${detail})` : ''}`, { kill: false });
  });

  sessions.set(id, session);
  vlog(`session ${id} created (pid ${child.pid}); live=${sessions.size}`);
  return session;
}

function requestOnSession(session, message) {
  const key = idKey(message.id);
  if (session.pending.has(key)) {
    return Promise.reject(new RequestError(`duplicate JSON-RPC id in flight: ${key}`, 400));
  }
  session.lastUsed = Date.now();
  session.inflight += 1;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!session.pending.has(key)) return;
      session.pending.delete(key);
      const error = new RequestError(`request timed out after ${config.requestTimeoutMs} ms`, 504);
      reject(error);
      disposeSession(session, 'request timeout');
    }, config.requestTimeoutMs);

    session.pending.set(key, { resolve, reject, timer });
    try {
      session.child.stdin.write(`${JSON.stringify(message)}\n`);
    } catch (error) {
      session.pending.delete(key);
      clearTimeout(timer);
      reject(new RequestError(`failed to write to MCP child: ${error.message}`, 502));
      disposeSession(session, 'child stdin write failed');
    }
  }).finally(() => {
    session.inflight = Math.max(0, session.inflight - 1);
    session.lastUsed = Date.now();
  });
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function normalizeOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
}

function originDecision(req) {
  const origin = req.headers.origin;
  if (!origin) return { allow: true, echo: null };
  const originNorm = normalizeOrigin(origin);
  if (!originNorm) return { allow: false, echo: null };

  if (config.cors.includes('*')) return { allow: true, echo: '*' };
  for (const allowed of config.cors) {
    if (normalizeOrigin(allowed) === originNorm) return { allow: true, echo: originNorm };
  }
  const ownOrigins = new Set([
    `http://127.0.0.1:${config.port}`,
    `http://localhost:${config.port}`,
  ]);
  if (ownOrigins.has(originNorm)) return { allow: true, echo: null };
  return { allow: false, echo: null };
}

function applyCors(req, res) {
  const decision = originDecision(req);
  if (!decision.allow) return false;
  if (config.cors.length === 0) return true;
  if (decision.echo === '*') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (decision.echo) {
    res.setHeader('Access-Control-Allow-Origin', decision.echo);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendRpcError(res, status, id, code, message, extraHeaders = {}) {
  sendJson(res, status, rpcError(id, code, message), extraHeaders);
}

function wantsSse(req) {
  const accept = String(req.headers.accept || '');
  if (!accept) return false;
  if (!/application\/json|text\/event-stream|\*\/\*|application\/\*/i.test(accept)) {
    return null; // 406
  }
  const scores = { json: 0, sse: 0 };
  for (const part of accept.split(',')) {
    const [rawType, ...params] = part.trim().split(';');
    const type = rawType.trim().toLowerCase();
    let q = 1;
    for (const param of params) {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param);
      if (match) q = Number.parseFloat(match[1]);
    }
    if (type === 'application/json' || type === 'application/*') scores.json = Math.max(scores.json, q);
    if (type === 'text/event-stream') scores.sse = Math.max(scores.sse, q);
    if (type === '*/*') {
      scores.json = Math.max(scores.json, q);
      scores.sse = Math.max(scores.sse, q);
    }
  }
  return scores.sse > 0 && scores.json === 0;
}

function sendPayload(req, res, payload, options = {}) {
  const headers = {};
  if (options.sessionId) headers['Mcp-Session-Id'] = options.sessionId;
  const sse = wantsSse(req);
  if (sse === null) {
    return sendRpcError(res, 406, payload.id, -32600, 'Accept must allow application/json or text/event-stream');
  }
  if (!sse) {
    return sendJson(res, options.status || 200, payload, headers);
  }
  if (res.writableEnded) return;
  res.writeHead(options.status || 200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...headers,
  });
  res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
  res.end();
}

function readBody(req) {
  return new Promise((resolve) => {
    const limit = config.maxBody;
    const lengthHeader = Number.parseInt(String(req.headers['content-length'] || ''), 10);
    if (Number.isFinite(lengthHeader) && lengthHeader > limit) {
      resolve({ tooLarge: true });
      req.resume();
      return;
    }
    let total = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (tooLarge) return; // drain the rest, do not buffer
      total += chunk.length;
      if (total > limit) {
        tooLarge = true;
        chunks.length = 0;
        resolve({ tooLarge: true });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve({ body: Buffer.concat(chunks, total) });
    });
    req.on('error', () => resolve({ aborted: true }));
    req.on('aborted', () => resolve({ aborted: true }));
  });
}

function getSessionId(req) {
  const value = req.headers['mcp-session-id'];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function checkProtocolVersion(req, res) {
  const value = req.headers['mcp-protocol-version'];
  if (value === undefined) return true;
  const version = String(value).trim();
  if (SUPPORTED_PROTOCOL_VERSIONS.includes(version)) return true;
  sendRpcError(res, 400, null, -32600, `Unsupported MCP-Protocol-Version: ${version}`);
  return false;
}

// ---------------------------------------------------------------------------
// transport handlers
// ---------------------------------------------------------------------------
async function handlePost(req, res) {
  if (activeRequests >= config.maxConcurrency) {
    res.setHeader('Retry-After', '1');
    res.setHeader('Connection', 'close');
    return sendRpcError(res, 429, null, -32000, `Too many concurrent requests (max ${config.maxConcurrency})`);
  }
  activeRequests += 1;

  let abortSession = null;
  const onClose = () => {
    if (res.writableEnded) return;
    if (abortSession && abortSession.alive) {
      log(`client disconnected during request; killing session ${abortSession.id}`);
      disposeSession(abortSession, 'client disconnected during request');
    }
  };
  res.on('close', onClose);

  try {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return sendRpcError(res, 415, null, -32600, 'Content-Type must be application/json');
    }

    const read = await readBody(req);
    if (read.aborted) return;
    if (read.tooLarge) {
      res.setHeader('Connection', 'close');
      return sendRpcError(res, 413, null, -32600, `Request body exceeds ${config.maxBody} bytes`);
    }

    let message;
    try {
      message = JSON.parse(read.body.toString('utf8'));
    } catch (error) {
      return sendRpcError(res, 400, null, -32700, `Parse error: ${error.message}`);
    }
    if (Array.isArray(message)) {
      return sendRpcError(res, 400, null, -32600, 'JSON-RPC batch requests are not supported by MCP');
    }
    if (
      !message ||
      typeof message !== 'object' ||
      message.jsonrpc !== '2.0' ||
      typeof message.method !== 'string' ||
      message.method === ''
    ) {
      return sendRpcError(res, 400, message && message.id, -32600, 'Invalid JSON-RPC 2.0 request');
    }

    const sessionId = getSessionId(req);

    if (message.method === 'initialize') {
      if (sessionId) {
        return sendRpcError(res, 400, message.id, -32600, 'initialize must not include Mcp-Session-Id');
      }
      if (sessions.size >= config.maxSessions) {
        res.setHeader('Retry-After', '1');
        return sendRpcError(res, 503, message.id, -32000, `Too many live sessions (max ${config.maxSessions})`);
      }
      let session;
      try {
        session = createSession();
      } catch (error) {
        return sendRpcError(res, 502, message.id, -32603, `Failed to spawn MCP server: ${error.message}`);
      }
      abortSession = session;
      let response;
      try {
        response = await requestOnSession(session, message);
      } catch (error) {
        disposeSession(session, error.message);
        if (res.writableEnded || res.destroyed) return;
        return sendRpcError(res, error.httpStatus || 502, message.id, -32603, error.message);
      }
      if (response.error) {
        disposeSession(session, 'initialize returned an error');
        return sendPayload(req, res, response);
      }
      session.lastUsed = Date.now();
      vlog(`session ${session.id} initialized`);
      return sendPayload(req, res, response, { sessionId: session.id });
    }

    if (!sessionId) {
      return sendRpcError(res, 400, message.id, -32600, 'Mcp-Session-Id header is required after initialize');
    }
    if (!checkProtocolVersion(req, res)) return;
    const session = sessions.get(sessionId);
    if (!session) {
      return sendRpcError(res, 404, message.id, -32001, 'Session not found or expired');
    }
    abortSession = session;
    session.lastUsed = Date.now();

    const isNotification = message.id === undefined || message.id === null;
    if (isNotification) {
      try {
        session.child.stdin.write(`${JSON.stringify(message)}\n`);
      } catch (error) {
        disposeSession(session, 'child stdin write failed');
        return sendRpcError(res, 502, null, -32603, `Failed to write to MCP server: ${error.message}`);
      }
      res.writeHead(202, { 'Content-Length': '0' });
      return res.end();
    }

    let response;
    try {
      response = await requestOnSession(session, message);
    } catch (error) {
      if (res.writableEnded || res.destroyed) return;
      return sendRpcError(res, error.httpStatus || 502, message.id, -32603, error.message);
    }
    return sendPayload(req, res, response);
  } finally {
    activeRequests = Math.max(0, activeRequests - 1);
    res.removeListener('close', onClose);
  }
}

function handleGetSse(req, res) {
  const sessionId = getSessionId(req);
  if (!sessionId) {
    return sendRpcError(res, 400, null, -32600, 'Mcp-Session-Id header is required for GET /mcp');
  }
  if (!checkProtocolVersion(req, res)) return;
  const session = sessions.get(sessionId);
  if (!session) {
    return sendRpcError(res, 404, null, -32001, 'Session not found or expired');
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: ${SSE_RETRY_MS}\n\n`);
  res.write(': connected\n\n');
  session.subscribers.add(res);
  session.lastUsed = Date.now();

  const heartbeat = setInterval(() => {
    if (res.writableEnded) return;
    try {
      res.write(': ping\n\n');
      session.lastUsed = Date.now();
    } catch {
      /* close handler below cleans up */
    }
  }, SSE_HEARTBEAT_MS);
  heartbeat.unref();

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    session.subscribers.delete(res);
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  res.on('error', cleanup);
}

function handleDelete(req, res) {
  const sessionId = getSessionId(req);
  if (!sessionId) {
    return sendRpcError(res, 400, null, -32600, 'Mcp-Session-Id header is required for DELETE /mcp');
  }
  if (!checkProtocolVersion(req, res)) return;
  const session = sessions.get(sessionId);
  if (!session) {
    return sendRpcError(res, 404, null, -32001, 'Session not found or expired');
  }
  disposeSession(session, 'client DELETE');
  res.writeHead(204, { 'Mcp-Session-Id': sessionId });
  res.end();
}

function handleHealth(req, res) {
  return sendJson(res, 200, {
    ok: true,
    name: BRIDGE_NAME,
    version: BRIDGE_VERSION,
    sessions: sessions.size,
    active_requests: activeRequests,
    uptime_s: Math.floor((Date.now() - startedAt) / 1000),
  });
}

async function handleRequest(req, res) {
  let pathname;
  try {
    pathname = new URL(req.url || '/', `http://${DEFAULT_HOST}`).pathname;
  } catch {
    return sendJson(res, 400, { ok: false, error: 'bad request target' });
  }

  if (pathname === '/healthz') {
    if (req.method === 'GET' || req.method === 'HEAD') return handleHealth(req, res);
    res.setHeader('Allow', 'GET, HEAD');
    return sendJson(res, 405, { ok: false, error: 'method not allowed' });
  }

  if (pathname !== '/mcp') {
    return sendJson(res, 404, { ok: false, error: 'not found' });
  }

  if (!applyCors(req, res)) {
    return sendRpcError(res, 403, null, -32600, 'Origin not allowed');
  }

  if (req.method === 'OPTIONS') {
    if (config.cors.length === 0) {
      res.setHeader('Allow', 'GET, POST, DELETE');
      return sendJson(res, 405, { ok: false, error: 'CORS is disabled' });
    }
    res.writeHead(204, { 'Content-Length': '0' });
    return res.end();
  }

  if (req.method === 'POST') return handlePost(req, res);
  if (req.method === 'GET') return handleGetSse(req, res);
  if (req.method === 'DELETE') return handleDelete(req, res);

  res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
  return sendRpcError(res, 405, null, -32600, `Method not allowed: ${req.method}`);
}

// ---------------------------------------------------------------------------
// server lifecycle
// ---------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  Promise.resolve(handleRequest(req, res)).catch((error) => {
    log(`unhandled request error: ${error && error.stack ? error.stack : error}`);
    if (!res.headersSent) {
      sendRpcError(res, 500, null, -32603, 'Internal bridge error');
    } else if (!res.writableEnded) {
      try {
        res.end();
      } catch {
        /* socket gone */
      }
    }
  });
});

server.on('error', (error) => {
  process.stderr.write(`[bridge] server error: ${error.message}\n`);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  log(`${BRIDGE_NAME} v${BRIDGE_VERSION} listening on http://${config.host}:${config.port}/mcp`);
  log(`server=${config.server} maxConcurrency=${config.maxConcurrency} maxBody=${config.maxBody} maxSessions=${config.maxSessions}`);
  log(`sessionIdleMs=${config.sessionIdleMs} requestTimeoutMs=${config.requestTimeoutMs} cors=${config.cors.length ? config.cors.join(',') : 'off'}`);
  if (!process.env.ZNK2_LICENSE_FILE) {
    log('warning: ZNK2_LICENSE_FILE is not set in the bridge environment; geometry tools may return kernel error 1004');
  }
});

const reaperInterval = Math.max(1000, Math.min(15000, Math.floor(config.sessionIdleMs / 2)));
const reaper = setInterval(() => {
  const now = Date.now();
  for (const session of [...sessions.values()]) {
    if (
      session.inflight === 0 &&
      session.pending.size === 0 &&
      session.subscribers.size === 0 &&
      now - session.lastUsed > config.sessionIdleMs
    ) {
      log(`session ${session.id} idle > ${config.sessionIdleMs} ms; killing it`);
      disposeSession(session, 'session idle timeout');
    }
  }
}, reaperInterval);
reaper.unref();

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`received ${signal}; closing bridge`);
  try {
    server.close();
  } catch {
    /* already closed */
  }
  for (const session of [...sessions.values()]) {
    disposeSession(session, `bridge shutdown (${signal})`);
  }
  const exitTimer = setTimeout(() => process.exit(0), 800);
  exitTimer.unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', (error) => {
  log(`uncaughtException: ${error && error.stack ? error.stack : error}`);
});
process.on('unhandledRejection', (error) => {
  log(`unhandledRejection: ${error && error.stack ? error.stack : error}`);
});
