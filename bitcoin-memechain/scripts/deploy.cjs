const fs = require('node:fs');
const path = require('node:path');
const { JsonRpcProvider, Wallet, NonceManager, ContractFactory, getAddress, ZeroAddress, parseEther, keccak256 } = require('ethers');
const { compileContracts } = require('./compile-contracts.cjs');

function checkedAddress(value, label) {
  let result;
  try { result = getAddress(value); } catch { throw new Error(`Set a valid ${label}.`); }
  if (result === ZeroAddress) throw new Error(`${label} cannot be the zero address.`);
  return result;
}

async function deployContracts(provider, signer, options) {
  const admin = checkedAddress(options.admin,'CHAIN_ADMIN_ADDRESS');
  const operator = checkedAddress(options.operator,'INVOICE_OPERATOR_ADDRESS');
  const treasury = checkedAddress(options.treasury,'TREASURY_ADDRESS');
  const fee = parseEther(String(options.fee));
  if (fee < 0n || fee > parseEther('10')) throw new Error('CREATION_FEE must be between 0 and 10 BMC.');
  const confirmations = Number(options.confirmations || 1);
  if (!Number.isInteger(confirmations) || confirmations < 1 || confirmations > 64) throw new Error('Set DEPLOYMENT_CONFIRMATIONS from 1 to 64.');
  const funding = parseEther(String(options.faucetFunding || '0'));
  if (funding < 0n) throw new Error('FAUCET_FUNDING cannot be negative.');
  const artifacts = compileContracts();
  async function deploy(name, args) {
    const contract = await new ContractFactory(artifacts[name].abi,artifacts[name].bytecode,signer).deploy(...args);
    await contract.deploymentTransaction().wait(confirmations);
    return contract;
  }
  const factory = await deploy('MemeFactory',[admin,treasury,fee]);
  const invoiceFactory = await deploy('InvoiceFactory',[admin,operator,await factory.getAddress()]);
  const faucet = await deploy('StarterFaucet',[admin]);
  const factoryAddress = await factory.getAddress();
  const invoiceAddress = await invoiceFactory.getAddress();
  const faucetAddress = await faucet.getAddress();
  if (funding > 0n) await (await signer.sendTransaction({to:faucetAddress,value:funding})).wait(confirmations);
  const [network,genesis,factoryCode,invoiceCode,faucetCode] = await Promise.all([
    provider.getNetwork(),provider.getBlock(0),provider.getCode(factoryAddress),provider.getCode(invoiceAddress),provider.getCode(faucetAddress)
  ]);
  const config = {
    CHAIN_ID:String(network.chainId), CHAIN_GENESIS_HASH:genesis.hash,
    CHAIN_ADMIN_ADDRESS:admin, INVOICE_OPERATOR_ADDRESS:operator, TREASURY_ADDRESS:treasury,
    TOKEN_FACTORY_ADDRESS:factoryAddress, TOKEN_FACTORY_CODE_HASH:keccak256(factoryCode),
    INVOICE_FACTORY_ADDRESS:invoiceAddress, INVOICE_FACTORY_CODE_HASH:keccak256(invoiceCode),
    STARTER_FAUCET_ADDRESS:faucetAddress, STARTER_FAUCET_CODE_HASH:keccak256(faucetCode)
  };
  return {config,factory,invoiceFactory,faucet};
}

async function main() {
  const root=path.resolve(__dirname,'..');
  const envFile=process.env.ENV_FILE || path.join(root,'.env');
  if(fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const e=process.env;
  let url;
  try { url=new URL(e.RPC_URL); } catch { throw new Error('Set RPC_URL.'); }
  const local=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
  if(url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('Use HTTPS for a remote RPC.');
  if(!/^0x[0-9a-fA-F]{64}$/.test(e.DEPLOYER_PRIVATE_KEY || '')) throw new Error('Set DEPLOYER_PRIVATE_KEY in a private environment.');
  if(!/^0x[0-9a-fA-F]{64}$/.test(e.CHAIN_GENESIS_HASH || '') || !/^[1-9]\d*$/.test(e.CHAIN_ID || '')) throw new Error('Pin CHAIN_ID and CHAIN_GENESIS_HASH before deployment.');
  if(e.CREATION_FEE === undefined || e.CREATION_FEE === '') throw new Error('Set an explicit CREATION_FEE in BMC.');
  const provider=new JsonRpcProvider(url.href,undefined,{cacheTimeout:0});
  try {
    const [network,genesis]=await Promise.all([provider.getNetwork(),provider.getBlock(0)]);
    if(network.chainId !== BigInt(e.CHAIN_ID) || genesis.hash.toLowerCase() !== e.CHAIN_GENESIS_HASH.toLowerCase()) throw new Error('RPC identity mismatch. No deployment was sent.');
    const signer=new NonceManager(new Wallet(e.DEPLOYER_PRIVATE_KEY,provider));
    const {config}=await deployContracts(provider,signer,{
      admin:e.CHAIN_ADMIN_ADDRESS,operator:e.INVOICE_OPERATOR_ADDRESS,treasury:e.TREASURY_ADDRESS,
      fee:e.CREATION_FEE,faucetFunding:e.FAUCET_FUNDING || '0',confirmations:e.DEPLOYMENT_CONFIRMATIONS || '1'
    });
    const directory=path.join(root,'.local');fs.mkdirSync(directory,{recursive:true,mode:0o700});
    fs.writeFileSync(path.join(directory,'deployment.json'),JSON.stringify(config,null,2)+'\n',{mode:0o600});
    console.log('Contracts deployed to the verified chain. Public identity saved in .local/deployment.json.');
    console.log(JSON.stringify(config,null,2));
  } finally { provider.destroy(); }
}
if(require.main === module) main().catch(error=>{
  console.error(error.message?.startsWith('Set ') || /^(RPC identity|Use HTTPS|CREATION_FEE|FAUCET_FUNDING)/.test(error.message || '') ? error.message : 'Deployment failed. Inspect the configured node and signer privately before retrying.');
  process.exitCode=1;
});
module.exports={deployContracts,checkedAddress};

