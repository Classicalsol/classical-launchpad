const {createHash,createHmac}=require('node:crypto');
const {getHeader}=require('./http.cjs');
const {ApiError}=require('./validation.cjs');
const {orderIdFor,payloadHash,RETENTION_SECONDS}=require('./intent.cjs');

const sha256=value=>createHash('sha256').update(value).digest('hex');

// Every mutating guard uses durable Redis state; in-memory fallbacks are forbidden.
class RedisStore {
  constructor(config,fetcher=fetch){this.url=config.redisUrl;this.token=config.redisToken;this.fetcher=fetcher;}
  async command(parts){
    let response;
    try{response=await this.fetcher(this.url,{method:'POST',headers:{Authorization:`Bearer ${this.token}`,'Content-Type':'application/json'},body:JSON.stringify(parts),signal:AbortSignal.timeout(6000)});}
    catch{throw new ApiError(503,'The invoice safety service is unavailable. Please try again shortly.','guard_unavailable');}
    if(!response.ok)throw new ApiError(503,'The invoice safety service is unavailable. Please try again shortly.','guard_unavailable');
    let body;try{body=await response.json();}catch{throw new ApiError(503,'The invoice safety service returned an invalid response.','guard_unavailable');}
    if(body.error||!Object.prototype.hasOwnProperty.call(body,'result'))throw new ApiError(503,'The invoice safety service is unavailable.','guard_unavailable');
    return body.result;
  }
  get(key){return this.command(['GET',key]);}
  setNx(key,value,seconds){return this.command(['SET',key,value,'NX','EX',seconds]).then(v=>v==='OK');}
  deleteIf(key,value){return this.command(['EVAL',"if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,key,value]);}
  budget(keys,limits,seconds){
    const script="for i=1,#KEYS do if tonumber(redis.call('GET',KEYS[i]) or '0') >= tonumber(ARGV[i]) then return 0 end end; for i=1,#KEYS do local n=redis.call('INCR',KEYS[i]); if n==1 then redis.call('EXPIRE',KEYS[i],ARGV[#KEYS+i]) end end; return 1";
    return this.command(['EVAL',script,keys.length,...keys,...limits,...seconds]).then(v=>Number(v)===1);
  }
  reserveIntent(intentKey,fingerprint,keys,limits,seconds){
    // The intent binding and every launch counter change in one Redis operation.
    // A retry with identical metadata returns 2 without consuming launch budget;
    // changing metadata under the same request identifier returns -1.
    const script="local prior=redis.call('GET',KEYS[1]); if prior then if prior==ARGV[1] then return 2 else return -1 end end; for i=2,#KEYS do if tonumber(redis.call('GET',KEYS[i]) or '0') >= tonumber(ARGV[i+1]) then return 0 end end; redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[2]); for i=2,#KEYS do local n=redis.call('INCR',KEYS[i]); if n==1 then redis.call('EXPIRE',KEYS[i],ARGV[#KEYS+i]) end end; return 1";
    return this.command(['EVAL',script,keys.length+1,intentKey,...keys,fingerprint,RETENTION_SECONDS,...limits,...seconds]).then(Number);
  }
  saveOrder(orderKey,activeKey,lockKey,lease,record,seconds){
    const script="if redis.call('GET',KEYS[3]) ~= ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2],'EX',ARGV[4]); redis.call('SET',KEYS[2],ARGV[3],'EX',ARGV[4]); return 1";
    return this.command(['EVAL',script,3,orderKey,activeKey,lockKey,lease,JSON.stringify(record),record.orderId,seconds]).then(v=>Number(v)===1);
  }
}

function prefix(config){return `bmc:{${config.chainId}:${config.invoiceFactory.toLowerCase()}}:`;}

async function verifyChallenge(config,token,requestId,fetcher=fetch){
  let result;
  try{
    const response=await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:config.turnstileSecret,response:token,idempotency_key:requestId}),signal:AbortSignal.timeout(6000)});
    if(!response.ok)throw new Error('Unavailable');
    result=await response.json();
  }catch{throw new ApiError(503,'Human verification is temporarily unavailable.','challenge_unavailable');}
  if(!result.success||result.hostname!==new URL(config.appOrigin).hostname||result.action!=='launch')throw new ApiError(403,'Human verification failed or expired. Please complete it again.','challenge_failed');
}

async function authorizeLaunch(req,data,ctx,store,options={}){
  if(getHeader(req,'origin')!==new URL(ctx.config.appOrigin).origin)throw new ApiError(403,'Create invoices from the configured Bitcoin MemeChain website.','origin_denied');
  const base=prefix(ctx.config);
  // Vercel supplies x-forwarded-for. IP throttling supplements CAPTCHA and a
  // global funded-relayer budget; it is never used as proof of a unique person.
  const ip=getHeader(req,'x-forwarded-for').split(',')[0].trim()||'unknown';
  const ipKey=createHmac('sha256',ctx.config.rateSecret).update(ip).digest('hex');
  if(!await store.budget([`${base}attempt:${ipKey}`],[20],[3600]))throw new ApiError(429,'Too many invoice attempts. Please try again later.','rate_limit');
  await(options.verifyChallenge||verifyChallenge)(ctx.config,data.captchaToken,data.idempotencyKey);
  if(!await store.setNx(`${base}challenge:${sha256(data.captchaToken)}`,'used',600))throw new ApiError(403,'This human verification was already used. Complete a new verification.','challenge_reused');
  const intentKey=`${base}intent:${orderIdFor(ctx.config,data.idempotencyKey)}`;
  const reservation=await store.reserveIntent(intentKey,payloadHash(data),[`${base}launch-ip:${ipKey}`,`${base}launch-recipient:${data.recipient.toLowerCase()}`,`${base}launch-global`],[3,2,25],[3600,86400,86400]);
  if(reservation===-1)throw new ApiError(409,'This request identifier belongs to different token details.','idempotency_conflict');
  if(reservation!==1&&reservation!==2)throw new ApiError(429,'The invoice limit has been reached. Please try again later.','rate_limit');
}

module.exports={RedisStore,prefix,sha256,verifyChallenge,authorizeLaunch};
