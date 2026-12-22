const {address}=require('./chain.cjs');

class ApiError extends Error {
  constructor(status,message,code='invalid_request'){super(message);this.status=status;this.code=code;}
}

function validateLaunch(body){
  if(typeof body.name!=='string'||!body.name.trim()||Buffer.byteLength(body.name.trim(),'utf8')>64||/[\u0000-\u001f\u007f]/u.test(body.name))throw new ApiError(400,'Use a token name between 1 and 64 UTF-8 bytes without control characters.');
  if(typeof body.symbol!=='string'||!/^[A-Za-z0-9]{1,16}$/.test(body.symbol.trim()))throw new ApiError(400,'Use a ticker with 1 to 16 letters or numbers.');
  if(typeof body.supply!=='string'||!/^[1-9][0-9]{0,15}$/.test(body.supply)||BigInt(body.supply)>1000000000000000n)throw new ApiError(400,'Supply must be a whole-number string from 1 to 1,000,000,000,000,000.');
  const recipient=address(body.recipient);
  if(!recipient)throw new ApiError(400,'Enter a valid, nonzero receiving address for Bitcoin MemeChain.');
  if(typeof body.idempotencyKey!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.idempotencyKey))throw new ApiError(400,'A fresh request identifier is required.');
  if(typeof body.captchaToken!=='string'||!body.captchaToken||body.captchaToken.length>2048)throw new ApiError(400,'Complete the human verification before creating an invoice.');
  return {name:body.name.trim(),symbol:body.symbol.trim().toUpperCase(),supply:body.supply,recipient,idempotencyKey:body.idempotencyKey.toLowerCase(),captchaToken:body.captchaToken};
}

module.exports={ApiError,validateLaunch};
