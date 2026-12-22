const {verifyNetwork}=require('../lib/chain.cjs');
const {json,method,parseBody}=require('../lib/http.cjs');
const {ApiError,validateLaunch}=require('../lib/validation.cjs');
const {RedisStore,authorizeLaunch}=require('../lib/guard.cjs');
const {createInvoice}=require('../lib/launch.cjs');

function createHandler(deps={}){
  return async function handler(req,res){
    if(!method(req,res,['POST']))return;
    let ctx;
    try{
      let body;try{body=parseBody(req);}catch{throw new ApiError(400,'Send a valid JSON token request under 8 KB.');}
      const data=validateLaunch(body);
      ctx=await(deps.verifyNetwork||verifyNetwork)();
      if(ctx.state.status!=='online'||!ctx.state.launchEnabled)throw new ApiError(503,ctx.state.reason||'Public invoices are not enabled.','launch_unavailable');
      const store=(deps.createStore||(config=>new RedisStore(config)))(ctx.config);
      await authorizeLaunch(req,data,ctx,store,deps);
      const result=await createInvoice(ctx,data,store,deps);
      json(res,result.httpStatus,result.body);
    }catch(error){
      json(res,error instanceof ApiError?error.status:503,{error:error instanceof ApiError?error.message:'The invoice could not be verified. Please retry with the same request identifier.',code:error instanceof ApiError?error.code:'invoice_unavailable'});
    }finally{ctx?.close();}
  };
}
module.exports=createHandler();module.exports.createHandler=createHandler;
