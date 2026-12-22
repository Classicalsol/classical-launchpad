const { JsonRpcProvider, FetchRequest, Contract, Wallet, getAddress, isAddress, ZeroAddress, keccak256, formatEther } = require('ethers');

const TOKEN_ABI = [
  'function owner() view returns(address)', 'function treasury() view returns(address)',
  'function creationFee() view returns(uint256)', 'function tokenCount() view returns(uint256)',
  'function tokenAt(uint256) view returns(address)'
];
const INVOICE_FACTORY_ABI = [
  'function owner() view returns(address)', 'function operator() view returns(address)',
  'function memeFactory() view returns(address)', 'function isInvoice(address) view returns(bool)',
  'function invoiceForOrder(bytes32) view returns(address)',
  'function createInvoice(bytes32,string,string,uint256,address,uint64) returns(address)',
  'event InvoiceCreated(bytes32 indexed orderId,address indexed invoice,address indexed recipient,uint256 quotedFee,uint64 expiresAt)'
];
const INVOICE_ABI = [
  'function orderId() view returns(bytes32)', 'function recipient() view returns(address)',
  'function quotedFee() view returns(uint256)', 'function quotedTreasury() view returns(address)',
  'function expiresAt() view returns(uint64)', 'function paid() view returns(bool)',
  'function token() view returns(address)', 'function tokenName() view returns(string)',
  'function tokenSymbol() view returns(string)', 'function wholeSupply() view returns(uint256)',
  'function factory() view returns(address)', 'function issuer() view returns(address)',
  'function paidBlock() view returns(uint256)'
];

const address = value => typeof value === 'string' && isAddress(value) && value.toLowerCase() !== ZeroAddress ? getAddress(value) : null;
const hash = value => typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : null;
const equal = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const publicUrl = value => {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash ? u.href : null; }
  catch { return null; }
};
const publicRpcUrl = (value,env) => {
  const https=publicUrl(value);if(https)return https;
  try {
    const u=new URL(value);
    if(env.ALLOW_LOCAL_RPC==='true'&&env.NODE_ENV!=='production'&&u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!u.username&&!u.password&&!u.search&&!u.hash)return u.href;
  }catch{}
  return null;
};

function readConfig(env = process.env) {
  let rpcUrl = null;
  try {
    const u = new URL(env.RPC_URL);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol === 'https:' || (local && u.protocol === 'http:' && env.ALLOW_LOCAL_RPC === 'true' && env.NODE_ENV !== 'production')) rpcUrl = u.href;
  } catch {}
  const id = Number(env.CHAIN_ID);
  const config = {
    chainId: Number.isSafeInteger(id) && id > 0 ? id : null,
    genesis: hash(env.CHAIN_GENESIS_HASH), rpcUrl,rpcAuthToken:env.RPC_AUTH_TOKEN||'',
    factory: address(env.TOKEN_FACTORY_ADDRESS), invoiceFactory: address(env.INVOICE_FACTORY_ADDRESS),
    treasury: address(env.TREASURY_ADDRESS), admin: address(env.CHAIN_ADMIN_ADDRESS), operator: address(env.INVOICE_OPERATOR_ADDRESS),
    factoryHash: hash(env.TOKEN_FACTORY_CODE_HASH), invoiceFactoryHash: hash(env.INVOICE_FACTORY_CODE_HASH),
    faucet: address(env.STARTER_FAUCET_ADDRESS), faucetHash: hash(env.STARTER_FAUCET_CODE_HASH),
    publicRpc: publicRpcUrl(env.PUBLIC_RPC_URL,env), explorerUrl: publicUrl(env.BLOCK_EXPLORER_URL),
    launchConfigured: env.LAUNCHES_ENABLED === 'true',
    appOrigin: publicUrl(env.APP_ORIGIN), siteKey: env.TURNSTILE_SITE_KEY || null,
    privateKey: env.OPERATOR_PRIVATE_KEY || '',
    confirmations: Math.floor(Math.max(1, Math.min(256, Number(env.PAYMENT_CONFIRMATIONS) || 3))),
    invoiceTtl: Math.floor(Math.max(60, Math.min(86400, Number(env.INVOICE_TTL_SECONDS) || 3600))),
    redisUrl: publicUrl(env.UPSTASH_REDIS_REST_URL), redisToken: env.UPSTASH_REDIS_REST_TOKEN || '',
    turnstileSecret: env.TURNSTILE_SECRET_KEY || '', rateSecret: env.RATE_LIMIT_SECRET || ''
  };
  config.identityReady = ['chainId','genesis','rpcUrl','factory','invoiceFactory','treasury','admin','operator','factoryHash','invoiceFactoryHash'].every(k => !!config[k]);
  config.publicLaunchReady = config.launchConfigured && !!config.appOrigin && !!config.publicRpc && !!config.siteKey && !!config.turnstileSecret && !!config.redisUrl && !!config.redisToken && config.rateSecret.length >= 32 && /^0x[0-9a-fA-F]{64}$/.test(config.privateKey);
  return config;
}

function baseline(config) {
  return {
    status: 'not_configured',
    chain: {name:'Bitcoin MemeChain', symbol:'BMC', chainId:config.chainId, rpcUrl:config.publicRpc, explorerUrl:config.explorerUrl},
    blockNumber:null, launchEnabled:false, faucetEnabled:false, starterGrant:'1000',
    reason:'The chain is not configured. You can prepare and save a draft; payments are not being accepted.',
    launchFee:null, treasury:null, factory:null, invoiceFactory:null,
    tokenCount:null, requiredConfirmations:config.confirmations,
    challenge:{provider:'turnstile',siteKey:null}
  };
}

function createRpcRequest(config) {
  const request = new FetchRequest(config.rpcUrl);
  if(config.rpcAuthToken)request.setHeader('Authorization',`Bearer ${config.rpcAuthToken}`);
  request.timeout = 6000;
  request.setThrottleParams({maxAttempts:1,slotInterval:100});
  return request;
}
function defaultProvider(config) {
  return new JsonRpcProvider(createRpcRequest(config), undefined, {batchMaxCount:1, cacheTimeout:0});
}

async function verifyNetwork(options = {}) {
  const config = readConfig(options.env || process.env);
  const state = baseline(config);
  if (!config.identityReady) return {state,config,close(){}};
  const provider = (options.providerFactory || defaultProvider)(config);
  const providers=new Set([provider]);
  const makeContract = options.contractFactory || ((a, abi, p) => new Contract(a,abi,p));
  const close = () => {for(const item of providers)item.destroy?.();};
  try {
    const [network, genesis, blockNumber, factoryCode, invoiceCode] = await Promise.all([
      provider.getNetwork(), provider.getBlock(0), provider.getBlockNumber(),
      provider.getCode(config.factory), provider.getCode(config.invoiceFactory)
    ]);
    if (BigInt(network.chainId) !== BigInt(config.chainId) || !genesis || !equal(genesis.hash,config.genesis) || !factoryCode || factoryCode === '0x' || !invoiceCode || invoiceCode === '0x' || !equal(keccak256(factoryCode),config.factoryHash) || !equal(keccak256(invoiceCode),config.invoiceFactoryHash)) {
      state.status = 'mismatch'; state.reason = 'The configured network identity or contract code does not match. Payments are disabled.';
      close(); return {state,config,close(){}};
    }
    const factory = makeContract(config.factory,TOKEN_ABI,provider);
    const invoiceFactory = makeContract(config.invoiceFactory,INVOICE_FACTORY_ABI,provider);
    const [owner, treasury, fee, count, invoiceOwner, operator, linkedFactory] = await Promise.all([
      factory.owner(),factory.treasury(),factory.creationFee(),factory.tokenCount(),
      invoiceFactory.owner(),invoiceFactory.operator(),invoiceFactory.memeFactory()
    ]);
    if (!equal(owner,config.admin) || !equal(invoiceOwner,config.admin) || !equal(treasury,config.treasury) || !equal(operator,config.operator) || !equal(linkedFactory,config.factory)) {
      state.status = 'mismatch'; state.reason = 'The chain treasury or contract administration differs from its approved configuration. Payments are disabled.';
      close(); return {state,config,close(){}};
    }
    if(config.publicLaunchReady){
      // Verify the advertised endpoint as a public caller. Never send the
      // backend gateway credential, including when both URLs are identical.
      const publicProvider=config.publicRpc===config.rpcUrl&&!config.rpcAuthToken?provider:(options.publicProviderFactory||options.providerFactory||defaultProvider)({...config,rpcUrl:config.publicRpc,rpcAuthToken:''});
      providers.add(publicProvider);
      const [publicNetwork,publicGenesis,publicFactoryCode,publicInvoiceCode]=await Promise.all([publicProvider.getNetwork(),publicProvider.getBlock(0),publicProvider.getCode(config.factory),publicProvider.getCode(config.invoiceFactory)]);
      if(BigInt(publicNetwork.chainId)!==BigInt(config.chainId)||!publicGenesis||!equal(publicGenesis.hash,config.genesis)||!equal(keccak256(publicFactoryCode),config.factoryHash)||!equal(keccak256(publicInvoiceCode),config.invoiceFactoryHash)){
        state.status='mismatch';state.chain.rpcUrl=null;
        state.reason='The public RPC does not match the approved network. Payments are disabled.';
        close();return {state,config,close(){}};
      }
    }
    state.status = 'online'; state.blockNumber = blockNumber;
    state.launchFee = formatEther(fee); state.treasury=treasury;state.factory=config.factory;state.invoiceFactory=config.invoiceFactory;
    state.tokenCount = count.toString();
    state.reason = 'Network verified. Public checkout is not enabled yet.';
    if (config.publicLaunchReady) {
      const wallet = (options.walletFactory || ((key) => new Wallet(key)))(config.privateKey);
      if (equal(wallet.address,config.operator)) {
        state.launchEnabled = true;
        state.reason = 'Network identity and launch contracts verified. Send BMC only to the invoice issued for your order.';
        state.challenge.siteKey=config.siteKey;
      } else {
        state.reason='The launch operator is not configured correctly. Payments are disabled.';
      }
    }
    return {state,config,provider,factory,invoiceFactory,close,makeContract};
  } catch {
    state.status='unreachable';state.reason='The chain could not be verified right now. Payments are disabled.';
    close(); return {state,config,close(){}};
  }
}

module.exports={readConfig,verifyNetwork,baseline,publicUrl,address,hash,equal,createRpcRequest,TOKEN_ABI,INVOICE_FACTORY_ABI,INVOICE_ABI};
