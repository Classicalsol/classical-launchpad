const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { settingsFromEnv, genesisConfig, publicKey } = require('./config.cjs');
const { createGateway, validatePayload } = require('./gateway.cjs');

const request = (method, params = [], id = 1) => ({ jsonrpc: '2.0', id, method, params });

async function setup(t, options = {}, upstreamHandler) {
  const received = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    received.push({ payload, headers: req.headers });
    if (upstreamHandler) return upstreamHandler(req, res, payload);
    res.setHeader('Content-Type', 'application/json');
    const answer = item => ({ jsonrpc: '2.0', id: item.id, result: item.method === 'eth_chainId' ? '0x1352a66' : '0x42' });
    res.end(JSON.stringify(Array.isArray(payload) ? payload.map(answer) : answer(payload)));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const gateway = createGateway({ upstream: `http://127.0.0.1:${upstream.address().port}`, ...options });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const server of [gateway, upstream]) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
  const url = `http://127.0.0.1:${gateway.address().port}`;
  const send = (body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { send, received, url };
}

test('genesis has four freshly generated validators, Shanghai opcodes, and an explicit native allocation', () => {
  const settings = settingsFromEnv({ GENESIS_FUNDED_ADDRESS: '0x1111111111111111111111111111111111111111', GENESIS_BALANCE_BMC: '1000000' });
  const config = genesisConfig(settings);
  assert.equal(config.blockchain.nodes.generate, true);
  assert.equal(config.blockchain.nodes.count, 4);
  assert.equal(config.genesis.config.shanghaiTime, 0);
  assert.equal(config.genesis.config.qbft.blockreward, '0');
  assert.equal(BigInt(config.genesis.alloc[settings.fundedAddress.slice(2)].balance), 1_000_000n * 10n ** 18n);
  assert.equal(JSON.stringify(config).includes('privateKey'), false);
  assert.equal(config.genesis.extraData, undefined, 'Besu generates the actual validator metadata');
});

test('initialization rejects missing owners, established mainnet IDs, public subnets, and invalid key output', () => {
  const valid = { GENESIS_FUNDED_ADDRESS: '0x1111111111111111111111111111111111111111', GENESIS_BALANCE_BMC: '1' };
  assert.throws(() => settingsFromEnv({}), /GENESIS_FUNDED_ADDRESS/);
  assert.throws(() => settingsFromEnv({ ...valid, CHAIN_ID: '1' }), /established mainnet/);
  assert.throws(() => settingsFromEnv({ ...valid, CHAIN_IPV4_PREFIX: '8.8.8' }), /private IPv4/);
  assert.throws(() => settingsFromEnv({ ...valid, GENESIS_BALANCE_BMC: '-1' }), /explicit whole/);
  assert.throws(() => publicKey('bad'), /public key/);
  assert.equal(publicKey('0x' + 'ab'.repeat(64)), 'ab'.repeat(64));
});

test('gateway forwards bounded wallet read requests and signed-transaction submissions', async t => {
  const { send, received } = await setup(t);
  assert.equal((await send(request('eth_chainId'))).status, 200);
  assert.equal((await send(request('eth_sendRawTransaction', ['0x0102']))).status, 200);
  assert.equal(received.length, 2);
  assert.equal(received[1].payload.method, 'eth_sendRawTransaction');
});

test('signing, account control, administration, consensus and mixed unsafe batches never reach upstream', async t => {
  const { send, received } = await setup(t);
  for (const method of ['eth_sendTransaction', 'eth_sign', 'personal_unlockAccount', 'admin_addPeer', 'qbft_proposeValidatorVote', 'debug_traceTransaction']) {
    assert.equal((await send(request(method))).status, 403);
  }
  assert.equal((await send([request('eth_chainId'), request('admin_peers', [], 2)])).status, 403);
  assert.equal(received.length, 0);
});

test('gateway enforces explicit browser origins while supporting wallet clients without Origin', async t => {
  const { send, received } = await setup(t, { origins: ['https://site.example'] });
  assert.equal((await send(request('eth_chainId'), { Origin: 'https://other.example' })).status, 403);
  const approved = await send(request('eth_chainId'), { Origin: 'https://site.example' });
  assert.equal(approved.headers.get('access-control-allow-origin'), 'https://site.example');
  assert.equal((await send(request('eth_chainId'))).status, 200);
  assert.equal(received.length, 2);
  assert.equal(received[0].headers.origin, undefined, 'Origin is checked at the gateway, not forwarded');
});

test('forged proxy headers cannot bypass per-client rate limiting', async t => {
  const { send, received } = await setup(t, { perSecond: 0.01, burst: 1, trustedProxy: '192.0.2.10' });
  assert.equal((await send(request('eth_chainId'), { 'X-BMC-Client-IP': '192.0.2.1' })).status, 200);
  assert.equal((await send(request('eth_chainId'), { 'X-BMC-Client-IP': '192.0.2.2' })).status, 429);
  assert.equal(received.length, 1);
});

test('backend credentials get a separate bounded budget and never change method permissions or reach the node', async t => {
  const token = 'test-only-' + 'x'.repeat(40);
  const { send, received } = await setup(t, { perSecond: 0.01, burst: 1, backendToken: token });
  assert.equal((await send(request('eth_chainId'))).status, 200);
  assert.equal((await send(request('eth_chainId'))).status, 429);
  assert.equal((await send(request('eth_chainId'), { Authorization: `Bearer ${token}` })).status, 200);
  assert.equal((await send(request('admin_peers'), { Authorization: `Bearer ${token}` })).status, 403);
  assert.equal((await send(request('eth_chainId'), { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal(received.length, 2);
  assert.equal(received[1].headers.authorization, undefined);
});

test('request bodies and batch sizes are bounded before forwarding', async t => {
  const { send, received } = await setup(t, { maxBody: 512 });
  assert.equal((await send(request('eth_chainId', ['x'.repeat(1000)]))).status, 413);
  assert.equal((await send(Array.from({ length: 11 }, (_, i) => request('eth_chainId', [], i)))).status, 413);
  assert.equal((await send([])).status, 400);
  assert.equal(received.length, 0);
  assert.throws(() => validatePayload(Array.from({ length: 11 }, (_, i) => request('eth_chainId', [], i))), /1 to 10/);
});

test('log lookups cannot request unbounded history and call gas/state overrides are restricted', () => {
  assert.throws(() => validatePayload(request('eth_getLogs', [{}])), /explicit hexadecimal/);
  assert.throws(() => validatePayload(request('eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x1000' }])), /1000 blocks/);
  assert.doesNotThrow(() => validatePayload(request('eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x3e7' }])));
  assert.doesNotThrow(() => validatePayload(request('eth_getLogs', [{ blockHash: '0x' + '11'.repeat(32) }])));
  assert.throws(() => validatePayload(request('eth_estimateGas', [{ gas: '0x1c9c381' }])), /30 million/);
  assert.throws(() => validatePayload(request('eth_call', [{}, 'latest', {}])), /state overrides/);
});

test('slow upstream requests time out instead of holding connections indefinitely', async t => {
  const { send } = await setup(t, { timeout: 30 }, () => {});
  const response = await send(request('eth_blockNumber'));
  assert.equal(response.status, 504);
  assert.equal((await response.json()).error.message, 'RPC request timed out');
});

test('oversized upstream results are blocked', async t => {
  const { send } = await setup(t, { maxResponse: 100 }, (_req, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'x'.repeat(500) })));
  assert.equal((await send(request('eth_getBlockByNumber', ['latest', true]))).status, 502);
});

