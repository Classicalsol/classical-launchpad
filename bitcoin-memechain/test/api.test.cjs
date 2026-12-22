const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Wallet,keccak256,parseEther,ZeroAddress}=require('ethers');
const {readConfig,verifyNetwork,createRpcRequest}=require('../lib/chain.cjs');
const {validateLaunch,ApiError}=require('../lib/validation.cjs');
const {verifyChallenge,authorizeLaunch,RedisStore}=require('../lib/guard.cjs');
const {readInvoice}=require('../lib/invoice.cjs');
const networkHandler=require('../api/network.js').createHandler;
const launchHandler=require('../api/launch.js').createHandler;
const invoiceHandler=require('../api/invoice.js').createHandler;
const tokensHandler=require('../api/tokens.js').createHandler;
const faucetHandler=require('../api/faucet.js');

const A='0x1111111111111111111111111111111111111111';
const B='0x2222222222222222222222222222222222222222';
const C='0x3333333333333333333333333333333333333333';
const D='0x4444444444444444444444444444444444444444';
const code='0x60006000',genesis='0x'+'aa'.repeat(32),testKey='0x'+'17'.repeat(32);
const operator=new Wallet(testKey).address;
const valid={name:'Moon Dog',symbol:'DOG',supply:'1000000',recipient:A,idempotencyKey:'20d15f26-2294-4875-8d3c-2a34d93bcd08',captchaToken:'test-challenge'};
const env={RPC_URL:'https://private-rpc.example/secret',PUBLIC_RPC_URL:'https://rpc.example/',CHAIN_ID:'987654',CHAIN_GENESIS_HASH:genesis,TOKEN_FACTORY_ADDRESS:A,INVOICE_FACTORY_ADDRESS:B,TREASURY_ADDRESS:C,CHAIN_ADMIN_ADDRESS:D,INVOICE_OPERATOR_ADDRESS:operator,TOKEN_FACTORY_CODE_HASH:keccak256(code),INVOICE_FACTORY_CODE_HASH:keccak256(code)};
const readyEnv={...env,LAUNCHES_ENABLED:'true',APP_ORIGIN:'https://memes.example',TURNSTILE_SITE_KEY:'public-site-key',TURNSTILE_SECRET_KEY:'secret-captcha-value',UPSTASH_REDIS_REST_URL:'https://redis.example',UPSTASH_REDIS_REST_TOKEN:'secret-redis-value',RATE_LIMIT_SECRET:'test-only-key-that-is-over-32-characters',OPERATOR_PRIVATE_KEY:testKey};
function fixtures(overrides={}){
  let destroyed=false;
  const provider={getNetwork:async()=>({chainId:987654n}),getBlock:async()=>({hash:genesis,number:10,timestamp:100}),getBlockNumber:async()=>10,getCode:async()=>code,destroy:()=>{destroyed=true;},...overrides};
  const factory={owner:async()=>D,treasury:async()=>C,creationFee:async()=>parseEther('0.01'),tokenCount:async()=>0n};
  const invoiceFactory={owner:async()=>D,operator:async()=>operator,memeFactory:async()=>A};
  return {provider,factory,invoiceFactory,providerFactory:()=>provider,contractFactory:a=>a===A?factory:invoiceFactory,destroyed:()=>destroyed};
}
async function response(handler,req={method:'GET',headers:{}}){
  const headers={};let body;
  const res={setHeader:(k,v)=>{headers[k]=v;},end:v=>{body=JSON.parse(v);},statusCode:200};
  await handler(req,res);return {status:res.statusCode,headers,body};
}

test('unconfigured network does not contact RPC or claim a chain exists',async()=>{
  const ctx=await verifyNetwork({env:{},providerFactory:()=>{assert.fail('Unexpected network request');}});
  assert.equal(ctx.state.status,'not_configured');assert.equal(ctx.state.chain.chainId,null);assert.equal(ctx.state.launchEnabled,false);assert.equal(ctx.state.treasury,null);
});
test('private RPC credentials and missing public URLs are never returned',async()=>{
  const f=fixtures();const ctx=await verifyNetwork({env:{...env,PUBLIC_RPC_URL:'https://user:password@rpc.example/?key=secret'},...f});
  assert.equal(ctx.state.status,'online');assert.equal(ctx.state.chain.rpcUrl,null);assert.equal(ctx.state.launchEnabled,false);
  assert.ok(!JSON.stringify(ctx.state).includes('private-rpc'));assert.ok(!JSON.stringify(ctx.state).includes('secret'));ctx.close();assert.ok(f.destroyed());
});
test('wrong chain, genesis, absent code and altered code all disable payments',async()=>{
  for(const overrides of [{getNetwork:async()=>({chainId:1n})},{getBlock:async()=>({hash:'0x'+'bb'.repeat(32)})},{getCode:async()=>'0x'},{getCode:async()=>'0x60016000'}]){
    const ctx=await verifyNetwork({env:readyEnv,...fixtures(overrides)});assert.equal(ctx.state.status,'mismatch');assert.equal(ctx.state.launchEnabled,false);
  }
});
test('changed treasury or contract administration disables payments',async()=>{
  const f=fixtures();f.factory.treasury=async()=>A;
  const ctx=await verifyNetwork({env:readyEnv,...f});assert.equal(ctx.state.status,'mismatch');assert.equal(ctx.state.treasury,null);
});
test('advertised public RPC must match both approved chain ID and genesis before checkout',async()=>{
  for(const overrides of [{getNetwork:async()=>({chainId:1n})},{getBlock:async()=>({hash:'0x'+'bb'.repeat(32)})},{getCode:async()=>'0x'}]){
    const publicProvider=fixtures(overrides).provider;
    const ctx=await verifyNetwork({env:readyEnv,...fixtures(),publicProviderFactory:()=>publicProvider});
    assert.equal(ctx.state.status,'mismatch');assert.equal(ctx.state.launchEnabled,false);assert.equal(ctx.state.chain.rpcUrl,null);
  }
});
test('backend RPC bearer is sent only to private provider, even when public URL is identical',async()=>{
  const f=fixtures(),headers=[];
  const ctx=await verifyNetwork({env:{...readyEnv,PUBLIC_RPC_URL:readyEnv.RPC_URL,RPC_AUTH_TOKEN:'private-gateway-test-secret'},...f,providerFactory:config=>{
    headers.push(createRpcRequest(config).getHeader('authorization'));return f.provider;
  }});
  assert.equal(ctx.state.launchEnabled,true);assert.deepEqual(headers,['Bearer private-gateway-test-secret',undefined]);
  assert.ok(!JSON.stringify(ctx.state).includes('private-gateway-test-secret'));ctx.close();
});
test('RPC exceptions return only a sanitized unavailable response',async()=>{
  const ctx=await verifyNetwork({env:readyEnv,...fixtures({getNetwork:async()=>{throw new Error('https://private-rpc.example/secret');}})});
  assert.equal(ctx.state.status,'unreachable');assert.ok(!JSON.stringify(ctx.state).includes('private-rpc'));
});
test('launch requires every public abuse-control setting plus matching operator',async()=>{
  const ready=await verifyNetwork({env:readyEnv,...fixtures()});assert.equal(ready.state.launchEnabled,true);ready.close();
  for(const missing of ['TURNSTILE_SECRET_KEY','UPSTASH_REDIS_REST_TOKEN','RATE_LIMIT_SECRET','OPERATOR_PRIVATE_KEY','APP_ORIGIN']){
    const ctx=await verifyNetwork({env:{...readyEnv,[missing]:''},...fixtures()});assert.equal(ctx.state.launchEnabled,false,missing);ctx.close();
  }
  const wrong=await verifyNetwork({env:{...readyEnv,OPERATOR_PRIVATE_KEY:'0x'+'19'.repeat(32)},...fixtures()});assert.equal(wrong.state.launchEnabled,false);wrong.close();
});
test('localhost RPC is accepted only by explicit nonproduction opt in',()=>{
  assert.equal(readConfig({...env,RPC_URL:'http://127.0.0.1:8545'}).rpcUrl,null);
  assert.equal(readConfig({...env,RPC_URL:'http://127.0.0.1:8545',ALLOW_LOCAL_RPC:'true',NODE_ENV:'production'}).rpcUrl,null);
  assert.equal(readConfig({...env,RPC_URL:'http://127.0.0.1:8545',ALLOW_LOCAL_RPC:'true',NODE_ENV:'test'}).rpcUrl,'http://127.0.0.1:8545/');
});
test('token validation normalizes strings and rejects adversarial addresses and supply',()=>{
  assert.equal(validateLaunch({...valid,name:' Moon Dog ',symbol:' dog '}).symbol,'DOG');
  for(const patch of [{recipient:ZeroAddress},{recipient:'not-an-address'},{supply:1000000},{supply:'1e9'},{supply:'1.5'},{supply:'-2'},{supply:'1000000000000001'},{supply:'0'},{name:'\u0000Coin'},{name:'😀'.repeat(17)},{symbol:'DOG<script>'},{idempotencyKey:'anything'},{captchaToken:'x'.repeat(2049)}])assert.throws(()=>validateLaunch({...valid,...patch}),ApiError);
});
test('network and launch handlers enforce method and never write when disabled',async()=>{
  assert.equal((await response(networkHandler(),{method:'POST',headers:{}})).status,405);
  const handler=launchHandler({verifyNetwork:()=>verifyNetwork({env:{}}),createStore:()=>{assert.fail('Storage must not be accessed');}});
  const result=await response(handler,{method:'POST',headers:{origin:'https://memes.example'},body:valid});
  assert.equal(result.status,503);assert.equal(result.body.code,'launch_unavailable');
  assert.equal((await response(handler,{method:'POST',headers:{},body:'not-json'})).status,400);
});
test('CAPTCHA verification binds success to exact hostname and launch action',async()=>{
  const config=readConfig(readyEnv);
  for(const result of [{success:false},{success:true,hostname:'evil.example',action:'launch'},{success:true,hostname:'memes.example',action:'faucet'}])await assert.rejects(()=>verifyChallenge(config,'token',valid.idempotencyKey,async()=>({ok:true,json:async()=>result})),e=>e.status===403);
  await verifyChallenge(config,'token',valid.idempotencyKey,async()=>({ok:true,json:async()=>({success:true,hostname:'memes.example',action:'launch'})}));
});
test('launch guards reject another origin, CAPTCHA reuse and exhausted durable budgets',async()=>{
  const ctx={config:readConfig(readyEnv)};
  const request={headers:{origin:'https://memes.example','x-forwarded-for':'198.51.100.20'}};
  const store={budget:async()=>true,setNx:async()=>true,reserveIntent:async()=>1};
  const deps={verifyChallenge:async()=>{}};
  await assert.rejects(()=>authorizeLaunch({headers:{origin:'https://evil.example'}},valid,ctx,store,deps),e=>e.code==='origin_denied');
  await assert.rejects(()=>authorizeLaunch(request,valid,ctx,{...store,setNx:async()=>false},deps),e=>e.code==='challenge_reused');
  await assert.rejects(()=>authorizeLaunch(request,valid,ctx,{...store,budget:async()=>false},deps),e=>e.code==='rate_limit');
  await authorizeLaunch(request,valid,ctx,store,deps);
});
test('Redis failures never fall back to a process-local allowance',async()=>{
  const store=new RedisStore(readConfig(readyEnv),async()=>{throw new Error('secret-redis-value');});
  await assert.rejects(()=>store.budget(['key'],[3],[60]),e=>e.code==='guard_unavailable'&&!e.message.includes('secret'));
});
test('invoice lookup validates addresses and requires registered onchain invoices',async()=>{
  assert.equal((await response(invoiceHandler(),{method:'GET',url:'/api/invoice?address=bad'})).status,400);
  const ctx={provider:{getBlock:async()=>({number:10,timestamp:100})},invoiceFactory:{isInvoice:async()=>false}};
  await assert.rejects(()=>readInvoice(ctx,A),e=>e.status===404);
});
test('invoice completion requires canonical payment block and configured confirmations',async()=>{
  let paid=true,currentBlock=20;
  const values={issuer:B,factory:A,orderId:genesis,recipient:D,quotedFee:parseEther('0.01'),quotedTreasury:C,expiresAt:500n,token:A,tokenName:'Moon Dog',tokenSymbol:'DOG',wholeSupply:1000000n,paidBlock:20n};
  const invoice=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,async()=>v]));invoice.paid=async()=>paid;
  const ctx={config:readConfig(readyEnv),provider:{getBlock:async()=>({number:currentBlock,timestamp:100})},invoiceFactory:{isInvoice:async()=>true},factory:{creationFee:async()=>parseEther('0.01'),treasury:async()=>C},makeContract:()=>invoice};
  let result=await readInvoice(ctx,B);assert.equal(result.status,'confirming');assert.equal(result.confirmations,1);
  currentBlock=22;result=await readInvoice(ctx,B);assert.equal(result.status,'complete');assert.equal(result.confirmations,3);
  paid=false;result=await readInvoice(ctx,B);assert.equal(result.status,'awaiting_payment');assert.equal(result.tokenAddress,null);
  ctx.factory.creationFee=async()=>parseEther('0.02');result=await readInvoice(ctx,B);assert.equal(result.status,'requote_required');
});
test('empty token discovery and faucet state do not fabricate money or activity',async()=>{
  const result=await response(tokensHandler({verifyNetwork:()=>verifyNetwork({env:{}})}));assert.deepEqual(result.body.tokens,[]);assert.equal(result.body.total,null);
  const faucet=await response(faucetHandler,{method:'POST',headers:{},body:{address:A}});assert.equal(faucet.status,503);assert.equal(faucet.body.faucetEnabled,false);assert.equal(faucet.body.starterGrant,'1000');
});
test('faucet GET verifies code, owner, grant and claimed state without enabling transfers',async()=>{
  const config=readConfig({...env,STARTER_FAUCET_ADDRESS:B,STARTER_FAUCET_CODE_HASH:keccak256(code)});
  let owner=D;
  const faucet={owner:async()=>owner,STARTER_GRANT:async()=>parseEther('1000'),claimed:async()=>true};
  const ctx={state:{status:'online'},config,provider:{getBlock:async()=>({number:10}),getCode:async()=>code,getBalance:async()=>parseEther('2000')},makeContract:()=>faucet,close(){}};
  const handler=faucetHandler.createHandler({verifyNetwork:async()=>ctx});
  let result=await response(handler,{method:'GET',url:'/api/faucet?address='+A});
  assert.equal(result.status,200);assert.equal(result.body.claimed,true);assert.equal(result.body.funded,true);assert.equal(result.body.enabled,false);assert.equal(result.body.faucetAddress,B);
  owner=A;result=await response(handler,{method:'GET',url:'/api/faucet?address='+A});assert.equal(result.status,503);assert.equal(result.body.claimed,null);assert.equal(result.body.faucetAddress,null);
});
test('token discovery bounds RPC concurrency while preserving newest-first order',async()=>{
  let active=0,peak=0;
  const read=async value=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;return value;};
  const token={name:()=>read('Moon Dog'),symbol:()=>read('DOG'),totalSupply:()=>read(parseEther('1000')),decimals:()=>read(18)};
  const ctx={state:{status:'online'},config:{chainId:987654},provider:{getBlock:async()=>({number:10})},factory:{tokenCount:async()=>24n,tokenAt:()=>read(A)},makeContract:()=>token,close(){}};
  const result=await response(tokensHandler({verifyNetwork:async()=>ctx}),{method:'GET',url:'/api/tokens?limit=24'});
  assert.equal(result.status,200);assert.equal(result.body.tokens.length,24);assert.ok(peak<=12,`Expected <=12 concurrent reads, saw ${peak}`);assert.ok(peak>1);
  assert.equal(result.body.tokens[0].sequence,'24');assert.equal(result.body.tokens.at(-1).sequence,'1');
});

module.exports={response};
