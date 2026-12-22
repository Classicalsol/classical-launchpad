const {randomUUID}=require('node:crypto');
const {Wallet,Contract,keccak256,parseEther}=require('ethers');
const {INVOICE_FACTORY_ABI,address}=require('./chain.cjs');
const {ApiError}=require('./validation.cjs');
const {prefix}=require('./guard.cjs');
const {orderIdFor,payloadHash,RETENTION_SECONDS}=require('./intent.cjs');
const {readInvoice,assertInvoiceMatches}=require('./invoice.cjs');

const MAX_GAS=3000000n;
const MAX_GAS_COST=parseEther('0.05');

async function maybeInvoice(ctx,orderId,data,read=readInvoice){
  const found=address(await ctx.invoiceFactory.invoiceForOrder(orderId));
  if(!found)return null;
  const invoice=await read(ctx,found);
  if(data)assertInvoiceMatches(invoice,data);
  return invoice;
}

function parseRecord(value){
  if(!value)return null;
  let record;try{record=JSON.parse(value);}catch{throw new ApiError(503,'The saved invoice request could not be verified.','storage_invalid');}
  if(!record||typeof record.raw!=='string'||!/^0x[0-9a-fA-F]+$/.test(record.raw)||typeof record.transactionHash!=='string'||keccak256(record.raw)!==record.transactionHash)throw new ApiError(503,'The saved invoice request could not be verified.','storage_invalid');
  return record;
}

async function broadcastSaved(ctx,record){
  const receipt=await ctx.provider.getTransactionReceipt(record.transactionHash);
  if(receipt){
    if(Number(receipt.status)!==1)throw new ApiError(409,'The invoice transaction failed. Create a new request.','invoice_transaction_failed');
    return;
  }
  // Replaying the same signed bytes cannot spend a second nonce. A timeout
  // never authorizes constructing a replacement transaction for this order.
  try{await ctx.provider.broadcastTransaction(record.raw);}catch{
    const known=await ctx.provider.getTransaction(record.transactionHash).catch(()=>null);
    if(!known)throw new ApiError(503,'The invoice transaction is saved but its broadcast is unconfirmed. Retry this request identifier.','broadcast_unconfirmed');
  }
}

async function createInvoice(ctx,data,store,options={}){
  const base=prefix(ctx.config),orderId=orderIdFor(ctx.config,data.idempotencyKey),orderKey=`${base}order:${orderId}`;
  const read=options.readInvoice||readInvoice;
  const existing=await maybeInvoice(ctx,orderId,data,read);
  if(existing)return {httpStatus:200,body:existing};
  const lockKey=`${base}operator-lock`,activeKey=`${base}operator-active`,lease=randomUUID();
  if(!await store.setNx(lockKey,lease,45))throw new ApiError(409,'An invoice is being prepared. Please retry in a moment with the same request identifier.','operator_busy');
  try{
    // One outstanding signed transaction per relayer. If a worker stopped after
    // saving or broadcasting, the next worker recovers that exact transaction.
    const activeId=await store.get(activeKey);
    if(activeId&&activeId!==orderId){
      const activeRecord=parseRecord(await store.get(`${base}order:${activeId}`));
      if(!activeRecord)throw new ApiError(503,'An earlier invoice requires operator recovery.','operator_recovery');
      const activeInvoice=await maybeInvoice(ctx,activeId,null,read);
      const receipt=await ctx.provider.getTransactionReceipt(activeRecord.transactionHash);
      if(activeInvoice||receipt){await store.deleteIf(activeKey,activeId);}
      else{await broadcastSaved(ctx,activeRecord);throw new ApiError(409,'An earlier invoice is confirming. Please retry in a moment.','operator_busy');}
    }
    let record=parseRecord(await store.get(orderKey));
    if(record&&record.payloadHash!==payloadHash(data))throw new ApiError(409,'This request identifier belongs to different token details.','idempotency_conflict');
    const found=await maybeInvoice(ctx,orderId,data,read);
    if(found){await store.deleteIf(activeKey,orderId);return {httpStatus:200,body:{...found,transactionHash:record?.transactionHash||null}};}
    if(!record){
      const latest=await ctx.provider.getBlock('latest');
      if(!latest)throw new ApiError(503,'The chain head could not be verified.','network_unavailable');
      const expiresAt=Number(latest.timestamp)+ctx.config.invoiceTtl;
      const wallet=(options.walletFactory||((key,provider)=>new Wallet(key,provider)))(ctx.config.privateKey,ctx.provider);
      const contract=(options.contractFactory||((a,abi,runner)=>new Contract(a,abi,runner)))(ctx.config.invoiceFactory,INVOICE_FACTORY_ABI,wallet);
      const unsigned=await contract.createInvoice.populateTransaction(orderId,data.name,data.symbol,BigInt(data.supply),data.recipient,expiresAt);
      const transaction=await wallet.populateTransaction(unsigned);
      if(!transaction.gasLimit||BigInt(transaction.gasLimit)>MAX_GAS)throw new ApiError(503,'The invoice gas estimate exceeds the operator budget.','gas_budget');
      const gasPrice=transaction.maxFeePerGas??transaction.gasPrice;
      if(gasPrice==null||BigInt(gasPrice)*BigInt(transaction.gasLimit)>MAX_GAS_COST)throw new ApiError(503,'Network gas costs exceed the invoice budget. Please retry later.','gas_budget');
      if(BigInt(transaction.chainId)!==BigInt(ctx.config.chainId))throw new ApiError(503,'The invoice transaction is on an unexpected chain.','network_mismatch');
      const raw=await wallet.signTransaction(transaction),transactionHash=keccak256(raw);
      record={orderId,payloadHash:payloadHash(data),raw,transactionHash,expiresAt};
      if(!await store.saveOrder(orderKey,activeKey,lockKey,lease,record,RETENTION_SECONDS))throw new ApiError(409,'Invoice preparation timed out. Retry with the same request identifier.','operator_busy');
    }
    await broadcastSaved(ctx,record);
    const receipt=await ctx.provider.waitForTransaction(record.transactionHash,1,5000).catch(()=>null);
    if(receipt&&Number(receipt.status)!==1){await store.deleteIf(activeKey,orderId);throw new ApiError(409,'The invoice transaction failed. Create a new request.','invoice_transaction_failed');}
    const invoice=await maybeInvoice(ctx,orderId,data,read);
    if(invoice){await store.deleteIf(activeKey,orderId);return {httpStatus:201,body:{...invoice,transactionHash:record.transactionHash}};}
    return {httpStatus:202,body:{status:'pending',orderId,transactionHash:record.transactionHash,chainId:ctx.config.chainId,reason:'Your invoice is being confirmed. Do not send a payment until its address is verified.'}};
  }finally{await store.deleteIf(lockKey,lease).catch(()=>{});}
}

module.exports={createInvoice,orderIdFor,payloadHash,parseRecord,MAX_GAS,MAX_GAS_COST};
