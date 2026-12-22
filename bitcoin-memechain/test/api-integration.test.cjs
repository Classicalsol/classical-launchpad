const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const ganache=require('ganache');
const {JsonRpcProvider,ContractFactory,Contract,parseEther,keccak256}=require('ethers');
const {compileContracts}=require('../scripts/compile-contracts.cjs');
const {verifyNetwork}=require('../lib/chain.cjs');
const {prefix}=require('../lib/guard.cjs');
const {createHandler:launchHandler}=require('../api/launch.js');
const {createHandler:invoiceHandler}=require('../api/invoice.js');
const {createHandler:networkHandler}=require('../api/network.js');
const {createHandler:tokensHandler}=require('../api/tokens.js');

// Tests substitute only the external CAPTCHA/Redis services. Chain identity,
// signatures, deployment, native payments, and ERC20 reads use a real local EVM.
class MemoryTestStore {
  constructor(){this.entries=new Map();this.counts=new Map();}
  async get(key){return this.entries.get(key)??null;}
  async setNx(key,value){if(this.entries.has(key))return false;this.entries.set(key,value);return true;}
  async deleteIf(key,value){if(this.entries.get(key)===value){this.entries.delete(key);return 1;}return 0;}
  async budget(keys,limits){if(keys.some((k,i)=>(this.counts.get(k)||0)>=limits[i]))return false;for(const key of keys)this.counts.set(key,(this.counts.get(key)||0)+1);return true;}
  async reserveIntent(intentKey,fingerprint,keys,limits){
    const prior=this.entries.get(intentKey);if(prior)return prior===fingerprint?2:-1;
    if(keys.some((k,i)=>(this.counts.get(k)||0)>=limits[i]))return 0;
    this.entries.set(intentKey,fingerprint);for(const key of keys)this.counts.set(key,(this.counts.get(key)||0)+1);return 1;
  }
  async saveOrder(key,active,lock,lease,record){if(this.entries.get(lock)!==lease)return false;this.entries.set(key,JSON.stringify(record));this.entries.set(active,record.orderId);return true;}
}

test('walletless HTTP API launches against a verified local chain', {timeout:120000}, async t=>{
  const artifacts=compileContracts({writeArtifacts:false});
  const chain=ganache.server({logging:{quiet:true},chain:{chainId:731991},wallet:{totalAccounts:6,defaultBalance:10000}});
  await chain.listen(0,'127.0.0.1');
  const rpc=`http://127.0.0.1:${chain.address().port}`;
  const provider=new JsonRpcProvider(rpc,undefined,{cacheTimeout:0});
  let server;
  t.after(async()=>{if(server)await new Promise(resolve=>server.close(resolve));provider.destroy();await chain.close();});
  const owner=await provider.getSigner(0),operator=await provider.getSigner(1),payer=await provider.getSigner(2),recipient=await provider.getSigner(3),treasury=await provider.getSigner(4);
  const ownerAddress=await owner.getAddress(),operatorAddress=await operator.getAddress(),recipientAddress=await recipient.getAddress(),treasuryAddress=await treasury.getAddress();
  const factory=await new ContractFactory(artifacts.MemeFactory.abi,artifacts.MemeFactory.bytecode,owner).deploy(ownerAddress,treasuryAddress,parseEther('0.01'));await factory.waitForDeployment();
  const invoices=await new ContractFactory(artifacts.InvoiceFactory.abi,artifacts.InvoiceFactory.bytecode,owner).deploy(ownerAddress,operatorAddress,factory.target);await invoices.waitForDeployment();
  const initial=chain.provider.getInitialAccounts();
  const env={NODE_ENV:'test',ALLOW_LOCAL_RPC:'true',RPC_URL:rpc,PUBLIC_RPC_URL:rpc,CHAIN_ID:'731991',CHAIN_GENESIS_HASH:(await provider.getBlock(0)).hash,TOKEN_FACTORY_ADDRESS:factory.target,INVOICE_FACTORY_ADDRESS:invoices.target,TREASURY_ADDRESS:treasuryAddress,CHAIN_ADMIN_ADDRESS:ownerAddress,INVOICE_OPERATOR_ADDRESS:operatorAddress,TOKEN_FACTORY_CODE_HASH:keccak256(await provider.getCode(factory.target)),INVOICE_FACTORY_CODE_HASH:keccak256(await provider.getCode(invoices.target)),LAUNCHES_ENABLED:'true',APP_ORIGIN:'https://memes.example.test',TURNSTILE_SITE_KEY:'test-site-key',TURNSTILE_SECRET_KEY:'test-secret',UPSTASH_REDIS_REST_URL:'https://redis.example.test',UPSTASH_REDIS_REST_TOKEN:'test-redis-secret',RATE_LIMIT_SECRET:'test-only-rate-limit-key-longer-than-32-characters',OPERATOR_PRIVATE_KEY:initial[operatorAddress.toLowerCase()].secretKey,PAYMENT_CONFIRMATIONS:'3'};
  const store=new MemoryTestStore(),verify=()=>verifyNetwork({env});
  const handlers={
    '/api/network':networkHandler({verifyNetwork:verify}),
    '/api/launch':launchHandler({verifyNetwork:verify,createStore:()=>store,verifyChallenge:async()=>{}}),
    '/api/invoice':invoiceHandler({verifyNetwork:verify}),
    '/api/tokens':tokensHandler({verifyNetwork:verify})
  };
  server=http.createServer(async(req,res)=>{
    try{
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      if(chunks.length)req.body=JSON.parse(Buffer.concat(chunks).toString());
      const handler=handlers[new URL(req.url,'http://localhost').pathname];
      if(!handler){res.writeHead(404).end();return;}await handler(req,res);
    }catch{res.writeHead(500).end('{}');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const get=async path=>{const res=await fetch(base+path);return {status:res.status,body:await res.json()};};
  const post=async(body,path='/api/launch')=>{const res=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://memes.example.test','x-forwarded-for':'198.51.100.4'},body:JSON.stringify(body)});return {status:res.status,body:await res.json()};};
  const request={name:'Local Moon Dog',symbol:'LMD',supply:'1000000',recipient:recipientAddress,idempotencyKey:'85032962-9d69-4410-9401-5e28fabddafd',captchaToken:'local-test-challenge-1'};
  let invoice;
  await t.test('reports verified network and an empty real token registry',async()=>{
    const network=await get('/api/network');assert.equal(network.status,200);assert.equal(network.body.status,'online');assert.equal(network.body.launchEnabled,true);assert.equal(network.body.chain.chainId,731991);assert.equal(network.body.faucetEnabled,false);
    const tokens=await get('/api/tokens');assert.equal(tokens.body.total,'0');assert.deepEqual(tokens.body.tokens,[]);
  });
  await t.test('creates a real invoice through HTTP without connecting a user wallet',async()=>{
    const result=await post(request);assert.equal(result.status,201,JSON.stringify(result.body));invoice=result.body;
    assert.equal(invoice.status,'awaiting_payment');assert.equal(invoice.recipient,recipientAddress);assert.equal(invoice.amount,'0.01');assert.notEqual(await provider.getCode(invoice.invoiceAddress),'0x');assert.equal(await invoices.isInvoice(invoice.invoiceAddress),true);
  });
  await t.test('repeated request returns the same invoice and cannot spend another nonce',async()=>{
    const before=await provider.getTransactionCount(operatorAddress);
    for(const captchaToken of ['local-test-challenge-2','local-test-challenge-3','local-test-challenge-4']){
      const result=await post({...request,captchaToken});assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.invoiceAddress,invoice.invoiceAddress);assert.equal(await provider.getTransactionCount(operatorAddress),before);
    }
    const launchCounters=[...store.counts.entries()].filter(([key])=>key.includes(':launch-'));assert.equal(launchCounters.length,3);assert.ok(launchCounters.every(([,count])=>count===1),'Retries must not consume a second launch allowance');
    const conflict=await post({...request,name:'Different Token',recipient:treasuryAddress,captchaToken:'local-test-challenge-5'});assert.equal(conflict.status,409);assert.equal(conflict.body.code,'idempotency_conflict');
    assert.ok([...store.counts.entries()].filter(([key])=>key.includes(':launch-')).every(([,count])=>count===1),'Changed metadata must not consume another allowance or replace the intent');
  });
  await t.test('native payment atomically mints tokens and transfers exactly the fee to treasury',async()=>{
    const before=await provider.getBalance(treasuryAddress);
    await(await payer.sendTransaction({to:invoice.invoiceAddress,value:parseEther(invoice.amount)})).wait();
    assert.equal((await provider.getBalance(treasuryAddress))-before,parseEther('0.01'));
    const payment=new Contract(invoice.invoiceAddress,artifacts.PaymentInvoice.abi,provider);assert.equal(await payment.paid(),true);
    const token=new Contract(await payment.token(),artifacts.MemeToken.abi,provider);assert.equal(await token.balanceOf(recipientAddress),parseEther('1000000'));assert.equal(await factory.tokenCount(),1n);
  });
  await t.test('status waits for confirmations and discovery returns the real launched token',async()=>{
    let result=await get('/api/invoice?orderId='+invoice.orderId);assert.equal(result.status,200);assert.equal(result.body.status,'confirming');assert.equal(result.body.confirmations,1);
    await provider.send('evm_mine',[]);await provider.send('evm_mine',[]);
    result=await get('/api/invoice?address='+invoice.invoiceAddress);assert.equal(result.body.status,'complete');assert.equal(result.body.confirmations,3);
    const tokens=await get('/api/tokens');assert.equal(tokens.body.total,'1');assert.equal(tokens.body.tokens[0].address,result.body.tokenAddress);assert.equal(tokens.body.tokens[0].name,request.name);assert.equal(tokens.body.tokens[0].symbol,request.symbol);
  });
  await t.test('third HTTP retry recovers a saved transaction without consuming quota or signing another nonce',async()=>{
    const recoverStore=new MemoryTestStore();let failuresRemaining=2;
    const data={...request,name:'Recovery Dog',idempotencyKey:'fdbb54cf-25b3-44d8-8d57-e72814677362'};
    handlers['/api/launch-recovery']=launchHandler({
      verifyNetwork:async()=>{
        const ctx=await verify();
        if(failuresRemaining>0)ctx.provider.broadcastTransaction=async()=>{failuresRemaining--;throw new Error('Simulated worker interruption');};
        return ctx;
      },createStore:()=>recoverStore,verifyChallenge:async()=>{}
    });
    const nonce=await provider.getTransactionCount(operatorAddress);
    for(let i=0;i<2;i++){
      const failed=await post({...data,captchaToken:'recovery-challenge-'+i},'/api/launch-recovery');
      assert.equal(failed.status,503);assert.equal(failed.body.code,'broadcast_unconfirmed');
    }
    const records=[...recoverStore.entries.entries()].filter(([k])=>k.includes(':order:'));
    assert.equal(records.length,1);const saved=JSON.parse(records[0][1]);
    assert.equal(await recoverStore.get(prefix({chainId:731991,invoiceFactory:invoices.target})+'operator-active'),saved.orderId);
    const recovered=await post({...data,captchaToken:'recovery-challenge-2'},'/api/launch-recovery');
    assert.equal(recovered.status,201,JSON.stringify(recovered.body));assert.equal(recovered.body.transactionHash,saved.transactionHash);assert.equal(recovered.body.orderId,saved.orderId);
    assert.equal(await provider.getTransactionCount(operatorAddress),nonce+1);
    const launchCounters=[...recoverStore.counts.entries()].filter(([key])=>key.includes(':launch-'));
    assert.equal(launchCounters.length,3);assert.ok(launchCounters.every(([,count])=>count===1));
  });
  await t.test('altered expected genesis fails closed even when the RPC is running',async()=>{
    const ctx=await verifyNetwork({env:{...env,CHAIN_GENESIS_HASH:'0x'+'f1'.repeat(32)}});assert.equal(ctx.state.status,'mismatch');assert.equal(ctx.state.launchEnabled,false);ctx.close();
  });
});
