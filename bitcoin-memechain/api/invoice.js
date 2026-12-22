const {verifyNetwork,address,hash}=require('../lib/chain.cjs');
const {json,method}=require('../lib/http.cjs');
const {ApiError}=require('../lib/validation.cjs');
const {readInvoice}=require('../lib/invoice.cjs');

function createHandler(deps={}){
  return async function handler(req,res){
    if(!method(req,res,['GET']))return;
    let ctx;
    try{
      const params=new URL(req.url||'/api/invoice','https://localhost').searchParams;
      let invoiceAddress=address(req.query?.address||params.get('address'));
      const orderId=hash(req.query?.orderId||params.get('orderId'));
      if(!invoiceAddress&&!orderId)throw new ApiError(400,'Provide a valid invoice address or order identifier.');
      ctx=await(deps.verifyNetwork||verifyNetwork)();
      if(ctx.state.status!=='online')throw new ApiError(503,ctx.state.reason,'network_unavailable');
      if(!invoiceAddress){
        invoiceAddress=address(await ctx.invoiceFactory.invoiceForOrder(orderId));
        if(!invoiceAddress){json(res,202,{status:'pending',orderId,reason:'No confirmed invoice exists for this order yet.'});return;}
      }
      const invoice=await(deps.readInvoice||readInvoice)(ctx,invoiceAddress);
      if(orderId&&invoice.orderId.toLowerCase()!==orderId)throw new ApiError(409,'The invoice address and order identifier do not match.','invoice_mismatch');
      json(res,200,invoice);
    }catch(error){json(res,error instanceof ApiError?error.status:503,{error:error instanceof ApiError?error.message:'Invoice verification is temporarily unavailable.',code:error instanceof ApiError?error.code:'invoice_unavailable'});}
    finally{ctx?.close();}
  };
}
module.exports=createHandler();module.exports.createHandler=createHandler;
