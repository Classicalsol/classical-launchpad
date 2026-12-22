const {keccak256,formatEther,parseEther}=require('ethers');
const {json,method}=require('../lib/http.cjs');
const {verifyNetwork,address,equal}=require('../lib/chain.cjs');

const ABI=['function owner() view returns(address)','function STARTER_GRANT() view returns(uint256)','function claimed(address) view returns(bool)'];
const disabled={enabled:false,faucetEnabled:false,starterGrant:'1000',status:'approval_required',reason:'Starter BMC is not available for public claims yet. A funded faucet and approved enrollment service must be configured first.',claimed:null,funded:false,faucetAddress:null};

// A 1,000-BMC allowance requires an independently approved enrollment. A bare
// address is not a new person: arbitrary address creation cannot unlock funds.
function createHandler(deps={}){
  return async function handler(req,res){
    if(!method(req,res,['GET','POST']))return;
    if(req.method==='POST'){json(res,503,disabled);return;}
    let ctx;
    try{
      const params=new URL(req.url||'/api/faucet','https://localhost').searchParams;
      const input=req.query?.address||params.get('address');
      const recipient=input?address(input):null;
      if(input&&!recipient){json(res,400,{...disabled,error:'Provide a valid, nonzero Bitcoin MemeChain address.'});return;}
      ctx=await(deps.verifyNetwork||verifyNetwork)();
      if(ctx.state.status!=='online'||!ctx.config.faucet||!ctx.config.faucetHash){json(res,200,disabled);return;}
      const block=await ctx.provider.getBlock('latest');if(!block)throw new Error('Missing block');
      const code=await ctx.provider.getCode(ctx.config.faucet,block.number);
      if(code==='0x'||!equal(keccak256(code),ctx.config.faucetHash))throw new Error('Unexpected faucet');
      const faucet=ctx.makeContract(ctx.config.faucet,ABI,ctx.provider),at={blockTag:block.number};
      const [owner,grant,balance,claimed]=await Promise.all([faucet.owner(at),faucet.STARTER_GRANT(at),ctx.provider.getBalance(ctx.config.faucet,block.number),recipient?faucet.claimed(recipient,at):null]);
      if(!equal(owner,ctx.config.admin)||BigInt(grant)!==parseEther('1000'))throw new Error('Unexpected faucet owner or grant');
      json(res,200,{...disabled,claimed,funded:BigInt(balance)>=BigInt(grant),faucetAddress:ctx.config.faucet,balance:formatEther(balance),recipient,blockNumber:block.number,status:claimed?'already_claimed':'approval_required',reason:claimed?'This address has already received its 1,000 BMC starter grant.':'The starter faucet is verified. Public claims still require an approved enrollment service.'});
    }catch{json(res,503,{...disabled,reason:'Starter grant status could not be verified right now.'});}
    finally{ctx?.close();}
  };
}
module.exports=createHandler();module.exports.createHandler=createHandler;
