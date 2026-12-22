const {createHash}=require('node:crypto');
const {id}=require('ethers');

const RETENTION_SECONDS=7*86400;
function orderIdFor(config,requestId){return id(`Bitcoin MemeChain:${config.chainId}:${config.invoiceFactory.toLowerCase()}:${requestId}`);}
function payloadHash(data){return createHash('sha256').update(JSON.stringify([data.name,data.symbol,data.supply,data.recipient.toLowerCase()])).digest('hex');}
module.exports={orderIdFor,payloadHash,RETENTION_SECONDS};
