const {formatEther,ZeroAddress}=require('ethers');
const {INVOICE_ABI,address,equal}=require('./chain.cjs');
const {ApiError}=require('./validation.cjs');

async function readInvoice(ctx,invoiceAddress){
  const checked=address(invoiceAddress);
  if(!checked)throw new ApiError(400,'Invalid invoice address.');
  const block=await ctx.provider.getBlock('latest');
  if(!block)throw new ApiError(503,'The chain head is temporarily unavailable.','network_unavailable');
  const at={blockTag:block.number};
  if(!await ctx.invoiceFactory.isInvoice(checked,at))throw new ApiError(404,'This address is not a Bitcoin MemeChain launch invoice.','invoice_not_found');
  const contract=ctx.makeContract(checked,INVOICE_ABI,ctx.provider);
  const [issuer,factory,orderId,recipient,fee,treasury,expiresAt,paid,token,name,symbol,supply,paidBlock,currentFee,currentTreasury]=await Promise.all([
    contract.issuer(at),contract.factory(at),contract.orderId(at),contract.recipient(at),
    contract.quotedFee(at),contract.quotedTreasury(at),contract.expiresAt(at),contract.paid(at),
    contract.token(at),contract.tokenName(at),contract.tokenSymbol(at),contract.wholeSupply(at),contract.paidBlock(at),
    ctx.factory.creationFee(at),ctx.factory.treasury(at)
  ]);
  if(!equal(issuer,ctx.config.invoiceFactory)||!equal(factory,ctx.config.factory)||!address(recipient))throw new ApiError(409,'This invoice does not match the approved launch contracts.','invoice_mismatch');
  const confirmations=paid&&BigInt(paidBlock)>0n?Math.max(0,block.number-Number(paidBlock)+1):0;
  const quoteCurrent=BigInt(currentFee)===BigInt(fee)&&equal(currentTreasury,treasury)&&equal(treasury,ctx.config.treasury);
  if(paid&&(!address(token)||equal(token,ZeroAddress)||BigInt(paidBlock)===0n))throw new ApiError(503,'The paid invoice could not be verified.','invoice_unverified');
  const status=paid?(confirmations>=ctx.config.confirmations?'complete':'confirming'):(!quoteCurrent?'requote_required':block.timestamp>Number(expiresAt)?'expired':'awaiting_payment');
  return {
    status,invoiceAddress:checked,amount:formatEther(fee),chainId:ctx.config.chainId,
    recipient,orderId,expiresAt:Number(expiresAt),tokenAddress:paid?token:null,
    name,symbol,supply:supply.toString(),confirmations,requiredConfirmations:ctx.config.confirmations,
    treasury,reason:status==='requote_required'?'The launch fee or treasury changed. Create a new invoice before paying.':null
  };
}

function assertInvoiceMatches(invoice,data){
  if(invoice.name!==data.name||invoice.symbol!==data.symbol||invoice.supply!==data.supply||!equal(invoice.recipient,data.recipient))throw new ApiError(409,'This request identifier belongs to a different token. Use a new request identifier.','idempotency_conflict');
}

module.exports={readInvoice,assertInvoiceMatches};
