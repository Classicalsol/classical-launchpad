const {verifyNetwork,baseline,readConfig}=require('../lib/chain.cjs');
const {json,method}=require('../lib/http.cjs');
function createHandler(deps={}){
  return async function handler(req,res){
    if(!method(req,res,['GET']))return;
    let ctx;
    try {ctx=await(deps.verifyNetwork||verifyNetwork)();json(res,200,ctx.state);}
    catch {json(res,503,{...baseline(readConfig()),status:'unreachable',reason:'Network verification is temporarily unavailable.'});}
    finally{ctx?.close();}
  };
}
module.exports=createHandler();module.exports.createHandler=createHandler;
