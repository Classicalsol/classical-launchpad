const {formatUnits}=require('ethers');
const {verifyNetwork,address}=require('../lib/chain.cjs');
const {json,method}=require('../lib/http.cjs');

const ERC20_ABI=['function name() view returns(string)','function symbol() view returns(string)','function totalSupply() view returns(uint256)','function decimals() view returns(uint8)'];
function createHandler(deps={}){
  return async function handler(req,res){
    if(!method(req,res,['GET']))return;
    let ctx;
    try{
      ctx=await(deps.verifyNetwork||verifyNetwork)();
      if(ctx.state.status!=='online'){json(res,200,{tokens:[],total:null,status:ctx.state.status,reason:ctx.state.reason});return;}
      const params=new URL(req.url||'/api/tokens','https://localhost').searchParams;
      const limit=Math.max(1,Math.min(24,Math.floor(Number(params.get('limit'))||12)));
      const block=await ctx.provider.getBlock('latest');
      if(!block)throw new Error('No block');
      const at={blockTag:block.number},count=BigInt(await ctx.factory.tokenCount(at));
      const size=count<BigInt(limit)?Number(count):limit;
      const tokens=[];
      // Three tokens at a time cap metadata reads at twelve in flight, leaving
      // capacity for status and payment requests on the same RPC gateway.
      for(let offset=0;offset<size;offset+=3){
        const batch=await Promise.all(Array.from({length:Math.min(3,size-offset)},async(_,i)=>{
          const index=count-1n-BigInt(offset+i),tokenAddress=address(await ctx.factory.tokenAt(index,at));
          if(!tokenAddress)throw new Error('Invalid token');
          const token=ctx.makeContract(tokenAddress,ERC20_ABI,ctx.provider);
          const [name,symbol,supply,decimals]=await Promise.all([token.name(at),token.symbol(at),token.totalSupply(at),token.decimals(at)]);
          return {address:tokenAddress,name,symbol,supply:formatUnits(supply,decimals),decimals:Number(decimals),sequence:(index+1n).toString(),chainId:ctx.config.chainId};
        }));
        tokens.push(...batch);
      }
      json(res,200,{status:'online',tokens,total:count.toString(),blockNumber:block.number});
    }catch{json(res,503,{tokens:[],total:null,status:'unreachable',reason:'Token discovery is temporarily unavailable.'});}
    finally{ctx?.close();}
  };
}
module.exports=createHandler();module.exports.createHandler=createHandler;
