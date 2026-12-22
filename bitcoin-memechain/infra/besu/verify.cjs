const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { decodeRlp } = require('ethers');

async function verify() {
  const local = path.join(__dirname, '.local');
  const manifest = JSON.parse(fs.readFileSync(path.join(local, 'manifest.json'), 'utf8'));
  const genesisBytes = fs.readFileSync(path.join(local, 'genesis.json'));
  if (createHash('sha256').update(genesisBytes).digest('hex') !== manifest.genesisFileSha256) throw new Error('Genesis file has changed since initialization');
  const genesisFile = JSON.parse(genesisBytes.toString());
  const rpc = new URL(process.env.VERIFY_RPC_URL || `http://127.0.0.1:${process.env.RPC_LOCAL_PORT || '8545'}`);
  if (!['http:', 'https:'].includes(rpc.protocol) || rpc.username || rpc.password) throw new Error('Set VERIFY_RPC_URL to the local gateway or public HTTPS URL without embedded credentials');
  let nextId = 0;
  async function call(method, params = []) {
    const response = await fetch(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++nextId, method, params }), signal: AbortSignal.timeout(8000), redirect: 'error' });
    const result = await response.json();
    if (!response.ok || result.error) throw new Error(`RPC ${method} failed: ${result.error?.message || response.status}`);
    return result.result;
  }
  const chainId = Number(BigInt(await call('eth_chainId')));
  if (chainId !== manifest.chainId) throw new Error('RPC chain ID does not match generated chain');
  const genesis = await call('eth_getBlockByNumber', ['0x0', false]);
  if (!genesis || genesis.extraData.toLowerCase() !== genesisFile.extraData.toLowerCase()) throw new Error('RPC genesis validator data does not match the generated genesis');
  const validatorAddresses = decodeRlp(genesis.extraData)[1];
  if (!Array.isArray(validatorAddresses) || validatorAddresses.length !== 4) throw new Error('Genesis must contain four validators');
  const expectedValidators = manifest.nodes.filter(node => node.name.startsWith('validator')).map(node => node.address.toLowerCase()).sort();
  if (JSON.stringify(validatorAddresses.map(address => address.toLowerCase()).sort()) !== JSON.stringify(expectedValidators)) throw new Error('RPC validator set does not match generated validator keys');
  if (await call('eth_syncing') !== false) throw new Error('RPC node is still syncing');
  const peers = Number(BigInt(await call('net_peerCount')));
  if (peers < 3) throw new Error('RPC node has fewer than three validator peers; check all container logs');
  const before = BigInt(await call('eth_blockNumber'));
  await new Promise(resolve => setTimeout(resolve, 6500));
  const after = BigInt(await call('eth_blockNumber'));
  if (after <= before || after < 2n) throw new Error('New blocks are not being produced');
  const priorPath = path.join(local, 'network-record.json');
  if (fs.existsSync(priorPath)) {
    const prior = JSON.parse(fs.readFileSync(priorPath, 'utf8'));
    if (prior.genesisHash.toLowerCase() !== genesis.hash.toLowerCase()) throw new Error('RPC genesis hash changed since the previous verification');
  }
  const record = { chainName: manifest.chainName, chainId, chainIdHex: `0x${chainId.toString(16)}`, genesisHash: genesis.hash, validators: expectedValidators, peers, blockNumber: after.toString(), nativeCurrency: manifest.nativeCurrency, rpcUrl: rpc.toString(), verifiedAt: new Date().toISOString() };
  fs.writeFileSync(priorPath, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(record, null, 2));
  console.log('Block production and chain identity checks passed. Next, deploy and verify the application contracts on this chain.');
}

verify().catch(error => { console.error(error.message); process.exitCode = 1; });

