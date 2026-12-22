const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { settingsFromEnv, genesisConfig, publicKey } = require('./config.cjs');

const local = path.join(__dirname, '.local');

function initialize() {
  const settings = settingsFromEnv();
  const configuration = genesisConfig(settings);
  if (process.argv.includes('--check')) {
    console.log(JSON.stringify({ chainName: 'Bitcoin MemeChain Testnet', chainId: settings.chainId, fundedAddress: settings.fundedAddress, initialBmc: settings.supply.toString(), validators: 4, evm: 'shanghai', publicRpc: 'not provisioned' }, null, 2));
    return;
  }
  if (fs.existsSync(local)) throw new Error('.local already exists. Initialization will never overwrite keys or chain data. Preserve and inspect that directory first.');
  if (process.getuid?.() !== 0 && process.getuid?.() !== settings.uid) throw new Error('BESU_UID must match your current user unless initialization runs as root');
  const version = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (version.error || version.status !== 0) throw new Error('Docker Engine and Docker Compose v2 are required on the deployment host');

  process.umask(0o077);
  function owner(file) { if (process.getuid?.() === 0) fs.chownSync(file, settings.uid, settings.gid); }
  function mkdir(directory) { fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); owner(directory); }
  function write(file, content) { fs.writeFileSync(file, content, { mode: 0o600, flag: 'wx' }); owner(file); }
  mkdir(local);
  write(path.join(local, 'qbftConfigFile.json'), JSON.stringify(configuration, null, 2) + '\n');

  function besu(args) {
    const result = spawnSync('docker', [
      'run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges:true',
      '--tmpfs', '/tmp:rw,nosuid,size=256m', '--memory=1g', '--user', `${settings.uid}:${settings.gid}`,
      '--env', 'JAVA_OPTS=-Xms128m -Xmx512m', '--mount', `type=bind,source=${local},target=/work`,
      settings.besuImage, ...args
    ], { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 });
    // Tool output is retained privately; no generated private material is printed.
    fs.appendFileSync(path.join(local, 'initialization.log'), `${result.stdout || ''}${result.stderr || ''}`, { mode: 0o600 });
    owner(path.join(local, 'initialization.log'));
    if (result.error || result.status !== 0) throw new Error('Besu CLI failed. The private .local/initialization.log and partial files were preserved; do not share them publicly.');
  }

  console.log('Generating four fresh validator key pairs with the official Besu CLI.');
  besu(['operator', 'generate-blockchain-config', '--config-file=/work/qbftConfigFile.json', '--to=/work/generated', '--private-key-file-name=key']);
  const keysRoot = path.join(local, 'generated', 'keys');
  const keys = fs.readdirSync(keysRoot).filter(name => /^0x[a-fA-F0-9]{40}$/.test(name)).sort();
  if (keys.length !== 4) throw new Error('Expected exactly four validator key directories from Besu');
  const genesis = fs.readFileSync(path.join(local, 'generated', 'genesis.json'));
  const parsedGenesis = JSON.parse(genesis.toString());
  if (!parsedGenesis.extraData || Number(parsedGenesis.config.chainId ?? parsedGenesis.config.chainid) !== settings.chainId) throw new Error('Generated genesis configuration does not match this network');
  write(path.join(local, 'genesis.json'), genesis);

  mkdir(path.join(local, 'nodes'));
  const nodes = [];
  for (let index = 0; index < keys.length; index++) {
    const name = `validator${index + 1}`, directory = path.join(local, 'nodes', name);
    mkdir(directory); mkdir(path.join(directory, 'data'));
    for (const filename of ['key', 'key.pub']) write(path.join(directory, filename), fs.readFileSync(path.join(keysRoot, keys[index], filename)));
    nodes.push({ name, address: keys[index], ip: `${settings.chainPrefix}.${11 + index}`, publicKey: publicKey(fs.readFileSync(path.join(directory, 'key.pub'), 'utf8')) });
  }
  const rpcDirectory = path.join(local, 'nodes', 'rpc');
  mkdir(rpcDirectory); mkdir(path.join(rpcDirectory, 'data'));
  besu(['--data-path=/work/nodes/rpc', 'public-key', 'export', '--to=/work/nodes/rpc/key.pub']);
  fs.chmodSync(path.join(rpcDirectory, 'key'), 0o600);
  nodes.push({ name: 'rpc', ip: `${settings.chainPrefix}.20`, publicKey: publicKey(fs.readFileSync(path.join(rpcDirectory, 'key.pub'), 'utf8')) });

  const enodes = nodes.map(node => `enode://${node.publicKey}@${node.ip}:30303`);
  write(path.join(local, 'static-nodes.json'), JSON.stringify(enodes, null, 2) + '\n');
  write(path.join(local, 'permissions_config.toml'), `nodes-allowlist=${JSON.stringify(enodes)}\n`);
  const runtime = {
    BESU_UID: settings.uid, BESU_GID: settings.gid, CHAIN_ID: settings.chainId,
    CHAIN_SUBNET: `${settings.chainPrefix}.0/24`, EDGE_SUBNET: `${settings.edgePrefix}.0/24`,
    VALIDATOR_1_IP: nodes[0].ip, VALIDATOR_2_IP: nodes[1].ip, VALIDATOR_3_IP: nodes[2].ip, VALIDATOR_4_IP: nodes[3].ip,
    RPC_NODE_IP: nodes[4].ip, GUARD_CHAIN_IP: `${settings.chainPrefix}.30`, CADDY_IP: `${settings.edgePrefix}.2`, GUARD_EDGE_IP: `${settings.edgePrefix}.3`
  };
  write(path.join(local, 'runtime.env'), Object.entries(runtime).map(([key, value]) => `${key}=${value}`).join('\n') + '\n');
  write(path.join(local, 'rpc-backend-token'), randomBytes(32).toString('base64url') + '\n');
  write(path.join(local, 'manifest.json'), JSON.stringify({
    chainName: 'Bitcoin MemeChain Testnet', chainId: settings.chainId, nativeCurrency: { name: 'Bitcoin MemeChain', symbol: 'BMC', decimals: 18 },
    initialBmc: settings.supply.toString(), fundedAddress: settings.fundedAddress, evm: 'shanghai', besuImage: settings.besuImage,
    genesisFileSha256: createHash('sha256').update(genesis).digest('hex'), nodes,
    status: 'generated; not yet started or verified', generatedAt: new Date().toISOString()
  }, null, 2) + '\n');
  console.log('Fresh genesis and private node files created in .local/. No private keys were printed.');
  console.log('Next: node --env-file=.env manage.cjs up');
}

try { initialize(); }
catch (error) { console.error(error.message); process.exitCode = 1; }

