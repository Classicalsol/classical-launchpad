const { getAddress } = require('ethers');

function integer(value, label, min, max) {
  if (!/^\d+$/.test(String(value))) throw new Error(`${label} must be a whole decimal number`);
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min || result > max) throw new Error(`${label} is outside its permitted range`);
  return result;
}

function privatePrefix(value, label) {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)) throw new Error(`${label} must be three IPv4 octets`);
  const octets = value.split('.').map(Number);
  if (octets.some(n => n > 255) || !(octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168))) {
    throw new Error(`${label} must be an RFC1918 private IPv4 prefix`);
  }
  return octets.join('.');
}

function settingsFromEnv(env = process.env) {
  const chainId = integer(env.CHAIN_ID || '20261222', 'CHAIN_ID', 1, 2 ** 32 - 1);
  if ([1, 10, 56, 100, 137, 250, 324, 8453, 42161, 43114].includes(chainId)) throw new Error('Choose a new chain ID; this value identifies an established mainnet');
  let fundedAddress;
  try { fundedAddress = getAddress(env.GENESIS_FUNDED_ADDRESS || ''); }
  catch { throw new Error('Set GENESIS_FUNDED_ADDRESS to a valid address of a wallet you control'); }
  if (BigInt(fundedAddress) === 0n) throw new Error('GENESIS_FUNDED_ADDRESS cannot be zero');
  if (!/^[1-9]\d{0,14}$/.test(env.GENESIS_BALANCE_BMC || '')) throw new Error('GENESIS_BALANCE_BMC must be an explicit whole amount from 1 to 999999999999999');
  const supply = BigInt(env.GENESIS_BALANCE_BMC);
  const chainPrefix = privatePrefix(env.CHAIN_IPV4_PREFIX || '172.30.81', 'CHAIN_IPV4_PREFIX');
  const edgePrefix = privatePrefix(env.EDGE_IPV4_PREFIX || '172.30.82', 'EDGE_IPV4_PREFIX');
  if (chainPrefix === edgePrefix) throw new Error('Chain and edge networks must have distinct prefixes');
  const uid = integer(env.BESU_UID || String(process.getuid?.() || 1000), 'BESU_UID', 1, 2 ** 31 - 1);
  const gid = integer(env.BESU_GID || String(process.getgid?.() || 1000), 'BESU_GID', 1, 2 ** 31 - 1);
  const besuImage = env.BESU_IMAGE || 'hyperledger/besu:26.11.3';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]+$/.test(besuImage) || besuImage.endsWith(':latest')) throw new Error('BESU_IMAGE must be a versioned image reference or digest');
  return { chainId, fundedAddress, supply, chainPrefix, edgePrefix, uid, gid, besuImage };
}

function genesisConfig(settings) {
  return {
    genesis: {
      config: {
        chainId: settings.chainId,
        berlinBlock: 0,
        londonBlock: 0,
        shanghaiTime: 0,
        qbft: { blockperiodseconds: 2, epochlength: 30000, requesttimeoutseconds: 4, blockreward: '0' }
      },
      nonce: '0x0', timestamp: '0x0', gasLimit: '0x1c9c380',
      difficulty: '0x1',
      mixHash: '0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365',
      coinbase: '0x0000000000000000000000000000000000000000',
      baseFeePerGas: '0x3b9aca00',
      alloc: { [settings.fundedAddress.slice(2).toLowerCase()]: { balance: `0x${(settings.supply * 10n ** 18n).toString(16)}` } }
    },
    blockchain: { nodes: { generate: true, count: 4 } }
  };
}

function publicKey(value) {
  const key = value.trim().replace(/^0x/, '');
  if (!/^[a-fA-F0-9]{128}$/.test(key)) throw new Error('Besu did not export the expected node public key format');
  return key.toLowerCase();
}

module.exports = { settingsFromEnv, genesisConfig, publicKey };

