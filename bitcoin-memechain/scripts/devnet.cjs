const fs=require('node:fs');
const path=require('node:path');
const ganache=require('ganache');
const {Wallet,JsonRpcProvider,NonceManager,parseEther}=require('ethers');
const {deployContracts}=require('./deploy.cjs');

async function main(){
  const root=path.resolve(__dirname,'..');
  const directory=path.join(root,'.local');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const names=['admin','operator','treasury','recipient','payer'];
  const balances=['100000','100','0','0','100'];
  const accounts=Object.fromEntries(names.map(name=>[name,Wallet.createRandom()]));
  const port=Number(process.env.DEVNET_PORT || 8545);
  const server=ganache.server({
    chain:{chainId:31337,hardfork:'shanghai'},
    wallet:{accounts:names.map((name,i)=>({secretKey:accounts[name].privateKey,balance:'0x'+parseEther(balances[i]).toString(16)}))},
    logging:{quiet:true},miner:{blockTime:1}
  });
  await server.listen(port,'127.0.0.1');
  const provider=new JsonRpcProvider(`http://127.0.0.1:${port}`,undefined,{cacheTimeout:0});
  const signer=new NonceManager(new Wallet(accounts.admin.privateKey,provider));
  const {config}=await deployContracts(provider,signer,{
    admin:accounts.admin.address,operator:accounts.operator.address,treasury:accounts.treasury.address,
    fee:'1',faucetFunding:'3000'
  });
  fs.writeFileSync(path.join(directory,'devnet-deployment.json'),JSON.stringify(config,null,2)+'\n',{mode:0o600});
  fs.writeFileSync(path.join(directory,'devnet-keys.json'),JSON.stringify(Object.fromEntries(names.map(name=>[name,{address:accounts[name].address,privateKey:accounts[name].privateKey}])),null,2)+'\n',{mode:0o600});
  const env={...config,RPC_URL:`http://127.0.0.1:${port}`,ALLOW_LOCAL_RPC:'true',NODE_ENV:'development',LAUNCHES_ENABLED:'false',OPERATOR_PRIVATE_KEY:accounts.operator.privateKey};
  fs.writeFileSync(path.join(directory,'devnet.env'),Object.entries(env).map(([key,value])=>`${key}=${value}`).join('\n')+'\n',{mode:0o600});
  console.log(`Local Bitcoin MemeChain devnet: http://127.0.0.1:${port} (chain ID 31337).`);
  console.log('Contracts deployed; starter faucet funded with 3,000 development BMC.');
  console.log('Run ENV_FILE=.local/devnet.env npm run dev in another terminal to inspect network status.');
  console.log('Fresh development keys are private in .local/. They have no value outside this local chain.');
  console.log('This process is a temporary development chain, not a persistent public network.');
  const close=async()=>{provider.destroy();await server.close();process.exit(0);};
  process.on('SIGINT',close);process.on('SIGTERM',close);
}
main().catch(()=>{console.error('Local devnet failed to start. Check port availability and installed dependencies.');process.exit(1);});
