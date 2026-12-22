const http = require('node:http');
const { isIP } = require('node:net');
const fs = require('node:fs');
const { timingSafeEqual } = require('node:crypto');

// Explicit methods needed for wallet sends, contract deployment, and read-only
// website APIs. Never forward signing, account-management, consensus or admin APIs.
const ALLOWED_METHODS = new Set([
  'eth_chainId', 'eth_blockNumber', 'eth_syncing', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory',
  'eth_getBalance', 'eth_getCode', 'eth_getTransactionCount', 'eth_getBlockByHash', 'eth_getBlockByNumber',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getStorageAt', 'eth_call', 'eth_estimateGas',
  'eth_getLogs', 'eth_sendRawTransaction', 'net_version', 'net_listening', 'net_peerCount', 'web3_clientVersion'
]);

class RequestError extends Error {
  constructor(message, status = 400, rpcCode = -32602) { super(message); this.status = status; this.rpcCode = rpcCode; }
}

function normalizeIp(value) { return String(value || '').replace(/^::ffff:/, ''); }
function numeric(value, fallback, min, max) {
  const result = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isFinite(result) || result < min || result > max) throw new Error('Invalid RPC gateway numeric setting');
  return result;
}

function validatePayload(payload) {
  const items = Array.isArray(payload) ? payload : [payload];
  if (items.length < 1 || items.length > 10) throw new RequestError('Batches must contain 1 to 10 requests', 400, -32600);
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || item.jsonrpc !== '2.0' || typeof item.method !== 'string' || !Object.hasOwn(item, 'id')) throw new RequestError('A JSON-RPC 2.0 request with an id is required', 400, -32600);
    if (!(item.id === null || (typeof item.id === 'number' && Number.isSafeInteger(item.id)) || (typeof item.id === 'string' && item.id.length <= 128))) throw new RequestError('Invalid request id', 400, -32600);
    if (!ALLOWED_METHODS.has(item.method)) throw new RequestError('RPC method is not publicly available', 403, -32601);
    if (item.params !== undefined && !Array.isArray(item.params)) throw new RequestError('Positional params must be an array');
    const params = item.params || [];
    if (item.method === 'eth_sendRawTransaction' && (params.length !== 1 || !/^0x(?:[a-fA-F0-9]{2}){1,65536}$/.test(params[0]))) throw new RequestError('A single signed transaction of at most 64 KiB is required');
    if (item.method === 'eth_feeHistory') {
      if (!/^0x[0-9a-fA-F]+$/.test(params[0]) || BigInt(params[0]) > 100n || BigInt(params[0]) < 1n) throw new RequestError('Fee history is limited to 100 blocks');
      if (params[2] !== undefined && (!Array.isArray(params[2]) || params[2].length > 10)) throw new RequestError('Too many fee history reward percentiles');
    }
    if (['eth_call', 'eth_estimateGas'].includes(item.method)) {
      if (!params[0] || typeof params[0] !== 'object' || Array.isArray(params[0]) || params.length > 2) throw new RequestError('A transaction object and optional block are required; state overrides are unavailable');
      if (params[0].gas !== undefined && (!/^0x[0-9a-fA-F]+$/.test(params[0].gas) || BigInt(params[0].gas) > 30_000_000n)) throw new RequestError('RPC gas is capped at 30 million');
    }
    if (item.method === 'eth_getLogs') {
      const filter = params[0];
      if (params.length !== 1 || !filter || typeof filter !== 'object' || Array.isArray(filter)) throw new RequestError('One log filter is required');
      if (Array.isArray(filter.address) && filter.address.length > 20) throw new RequestError('Too many log addresses');
      if (filter.topics !== undefined && (!Array.isArray(filter.topics) || filter.topics.length > 4 || filter.topics.some(topic => Array.isArray(topic) && topic.length > 20))) throw new RequestError('Too many log topics');
      if (filter.blockHash !== undefined) {
        if (!/^0x[a-fA-F0-9]{64}$/.test(filter.blockHash) || filter.fromBlock !== undefined || filter.toBlock !== undefined) throw new RequestError('Use one block hash or an explicit bounded block range');
      } else {
        if (filter.fromBlock === 'latest' && filter.toBlock === 'latest') continue;
        if (!/^0x[0-9a-fA-F]+$/.test(filter.fromBlock) || !/^0x[0-9a-fA-F]+$/.test(filter.toBlock)) throw new RequestError('Use explicit hexadecimal log range bounds, one block hash, or latest/latest');
        const from = BigInt(filter.fromBlock), to = BigInt(filter.toBlock);
        if (to < from || to - from >= 1000n) throw new RequestError('Log range is limited to 1000 blocks');
      }
    }
  }
  return items;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let bytes = 0, done = false;
    req.on('data', chunk => {
      if (done) return;
      bytes += chunk.length;
      if (bytes > limit) { done = true; reject(new RequestError('Request is too large', 413)); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', error => { if (!done) { done = true; reject(error); } });
    req.on('aborted', () => { if (!done) { done = true; reject(new RequestError('Request aborted')); } });
  });
}

async function boundedResponse(response, limit) {
  const chunks = []; let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > limit) throw new RequestError('RPC response exceeds the public endpoint limit', 502, -32000);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function createGateway(options = {}) {
  const upstream = new URL(options.upstream || process.env.RPC_UPSTREAM || 'http://rpc:8545');
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password) throw new Error('Invalid configured upstream RPC URL');
  const trustedProxy = normalizeIp(options.trustedProxy ?? process.env.RPC_TRUSTED_PROXY_IP);
  const origins = new Set(options.origins || (process.env.RPC_ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean));
  if (origins.has('*') || origins.has('null')) throw new Error('Set explicit allowed browser origins');
  const perSecond = numeric(options.perSecond ?? process.env.RPC_RATE_PER_SECOND, 10, 0.01, 1000);
  const burst = numeric(options.burst ?? process.env.RPC_BURST, 30, 1, 10000);
  const backendToken = options.backendToken ?? (process.env.RPC_BACKEND_TOKEN_FILE ? fs.readFileSync(process.env.RPC_BACKEND_TOKEN_FILE, 'utf8').trim() : '');
  if (backendToken && backendToken.length < 32) throw new Error('Backend RPC token must contain at least 32 characters');
  const backendPerSecond = numeric(options.backendPerSecond ?? process.env.RPC_BACKEND_RATE_PER_SECOND, 80, 1, 1000);
  const backendBurst = numeric(options.backendBurst ?? process.env.RPC_BACKEND_BURST, 800, 10, 10000);
  const maxBody = options.maxBody || 256 * 1024;
  const maxResponse = options.maxResponse || 4 * 1024 * 1024;
  const timeout = options.timeout || 12000;
  const maxInFlight = options.maxInFlight || 32;
  let inFlight = 0;
  const buckets = new Map();
  const cleanup = setInterval(() => {
    const stale = Date.now() - 300_000;
    for (const [key, bucket] of buckets) if (bucket.updated < stale) buckets.delete(key);
  }, 60_000);
  cleanup.unref();

  function charge(ip, cost, backend = false) {
    const now = Date.now();
    const maximum = backend ? backendBurst : burst;
    const rate = backend ? backendPerSecond : perSecond;
    if (backend) ip = 'authenticated-backend'; // One bounded budget per backend credential.
    let bucket = buckets.get(ip);
    if (!bucket) {
      if (buckets.size >= 10000) return false;
      bucket = { tokens: maximum, updated: now }; buckets.set(ip, bucket);
    }
    bucket.tokens = Math.min(maximum, bucket.tokens + (now - bucket.updated) * rate / 1000);
    bucket.updated = now;
    if (bucket.tokens < cost) return false;
    bucket.tokens -= cost;
    return true;
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    let counted = false;
    function reply(status, body) { if (!res.writableEnded) { res.writeHead(status); res.end(JSON.stringify(body)); } }
    try {
      const remote = normalizeIp(req.socket.remoteAddress);
      const forwarded = String(req.headers['x-bmc-client-ip'] || '');
      const ip = trustedProxy && remote === trustedProxy && isIP(forwarded) ? forwarded : remote;
      let backend = false;
      if (req.headers.authorization) {
        const supplied = Buffer.from(String(req.headers.authorization));
        const expected = Buffer.from(`Bearer ${backendToken}`);
        backend = Boolean(backendToken) && supplied.length === expected.length && timingSafeEqual(supplied, expected);
        if (!backend) { charge(ip, 1); throw new RequestError('Invalid backend credential', 401, -32000); }
      }
      if (!charge(ip, 1, backend)) { res.setHeader('Retry-After', '1'); throw new RequestError('RPC rate limit reached', 429, -32005); }
      const origin = req.headers.origin;
      if (origin && !origins.has(origin)) throw new RequestError('Browser origin is not allowed', 403, -32000);
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      }
      if (req.url === '/healthz' && req.method === 'GET') return reply(200, { gateway: 'ready', chainVerified: false });
      if (req.url !== '/') throw new RequestError('Not found', 404, -32601);
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      if (req.method !== 'POST') throw new RequestError('Use POST for JSON-RPC', 405, -32600);
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw new RequestError('Content-Type must be application/json', 415, -32600);
      if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity') throw new RequestError('Compressed requests are unavailable', 415, -32600);
      if (Number(req.headers['content-length'] || 0) > maxBody) throw new RequestError('Request is too large', 413);
      if (inFlight >= maxInFlight) throw new RequestError('RPC is busy; retry shortly', 503, -32005);
      inFlight++; counted = true;
      let payload;
      try { payload = JSON.parse(await readBody(req, maxBody)); }
      catch (error) { if (error instanceof RequestError) throw error; throw new RequestError('Invalid JSON', 400, -32700); }
      const requests = validatePayload(payload);
      const cost = requests.reduce((sum, item) => sum + (item.method === 'eth_sendRawTransaction' ? 5 : ['eth_call', 'eth_estimateGas', 'eth_getLogs'].includes(item.method) ? 3 : 1), 0);
      if (cost > 1 && !charge(ip, cost - 1, backend)) { res.setHeader('Retry-After', '1'); throw new RequestError('RPC rate limit reached', 429, -32005); }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      res.on('close', () => { if (!res.writableEnded) controller.abort(); });
      try {
        const response = await fetch(upstream, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload), signal: controller.signal, redirect: 'error'
        });
        if (!response.ok) throw new RequestError('RPC upstream is unavailable', 502, -32000);
        const body = await boundedResponse(response, maxResponse);
        JSON.parse(body); // Never forward non-JSON server diagnostics.
        res.writeHead(200); res.end(body);
      } catch (error) {
        if (error instanceof RequestError) throw error;
        throw new RequestError(controller.signal.aborted ? 'RPC request timed out' : 'RPC upstream is unavailable', controller.signal.aborted ? 504 : 502, -32000);
      } finally { clearTimeout(timer); }
    } catch (error) {
      reply(error instanceof RequestError ? error.status : 500, { jsonrpc: '2.0', id: null, error: { code: error instanceof RequestError ? error.rpcCode : -32603, message: error instanceof RequestError ? error.message : 'RPC gateway error' } });
      if (!req.complete) res.once('finish', () => req.destroy());
    } finally { if (counted) inFlight--; }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = 128;
  server.on('close', () => clearInterval(cleanup));
  return server;
}

if (require.main === module) {
  const server = createGateway();
  server.listen(8080, '0.0.0.0', () => console.log('Bitcoin MemeChain RPC gateway listening on port 8080'));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 15000).unref(); });
}

module.exports = { createGateway, validatePayload, ALLOWED_METHODS };
