import {BrowserProvider,Contract,isAddress,formatEther} from 'ethers';
import './style.css';
const env=import.meta.env;
const id=Number(env.VITE_CHAIN_ID||0);
const rpc=env.VITE_RPC_URL||'';
const address=env.VITE_FACTORY_ADDRESS||'';
const symbol=env.VITE_NATIVE_SYMBOL||'';
const chainName=env.VITE_CHAIN_NAME||'Bitcoin MemeChain';
const explorer=env.VITE_BLOCK_EXPLORER_URL||'';
const valid=Number.isSafeInteger(id)&&id>0&&/^https:\/\//.test(rpc)&&isAddress(address)&&symbol.length>0;
const abi=['function creationFee() view returns (uint256)','function tokenCount() view returns (uint256)','function createToken(string,string,uint256) payable returns(address)','event TokenCreated(address indexed token,address indexed creator,string name,string symbol,uint256 supply)'];
document.querySelector('#app').innerHTML=`<header><span class="brand">₿ BITCOIN <b>MEMECHAIN</b></span><a href="#launch">Launchpad ↗</a></header><main><div class="tag">● ${valid?'CONFIGURED · UNVERIFIED':'DEVELOPMENT PREVIEW · NOT LIVE'}</div><section class="hero"><div><h1>Bitcoin energy.<br><em>Meme economy.</em></h1><p>A new EVM-compatible ecosystem being designed for meme creators. Build tokens, connect wallets, and explore the launchpad when the network is ready.</p><div class="buttons"><a class="btn primary" href="#launch">Explore launchpad</a><button id="connect" ${valid?'':'disabled'}>Add to MetaMask</button></div><small id="network">Network status: ${valid?'Awaiting independent verification':'Blockchain not deployed'}</small></div><div class="coin">₿</div></section><section class="stats"><div><small>NETWORK</small><strong>${chainName}</strong></div><div><small>CREATED TOKENS</small><strong id="count">Not available</strong></div><div><small>TREASURY</small><strong>Pending configuration</strong></div></section><section class="launch" id="launch"><div><div class="tag">TOKEN LAUNCHPAD</div><h2>Launch something legendary.</h2><p>Create a fixed-supply ERC-20 meme token on the Bitcoin MemeChain network once it launches. The creator receives the initial supply and cannot mint more through the token contract.</p><div class="notice">This is development software. Bitcoin MemeChain is not Bitcoin, and its tokens are not backed by BTC. No on-chain transactions are currently advertised as live.</div></div><form class="panel" id="form"><label>Token name<input name="name" maxlength="64" placeholder="Orange Cat" required></label><label>Ticker<input name="ticker" maxlength="16" pattern="[a-zA-Z0-9]{1,16}" placeholder="ORANGE" required></label><label>Whole token supply<input name="supply" type="number" step="1" min="1" max="1000000000000000" value="1000000000" required></label><div class="fee">Token creation fee <b id="fee">Not available</b></div><button class="primary" id="create" type="submit" disabled>Deploy meme coin</button><p id="feedback" class="feedback" role="status"></p></form></section></main><footer>Bitcoin MemeChain · Development preview · No connection to Bitcoin Core or the Bitcoin network.</footer>`;
const feedback=t=>document.querySelector('#feedback').textContent=t;
async function connect(){
 if(!valid)throw new Error('Network and factory not yet configured');
 if(!window.ethereum)throw new Error('MetaMask or an injected EVM wallet is required');
 const cid='0x'+id.toString(16);
 try{await window.ethereum.request({method:'wallet_switchEthereumChain',params:[{chainId:cid}]})}
 catch(e){if(e.code!==4902)throw e;await window.ethereum.request({method:'wallet_addEthereumChain',params:[{chainId:cid,chainName,rpcUrls:[rpc],nativeCurrency:{name:symbol,symbol,decimals:18},...(explorer?{blockExplorerUrls:[explorer]}:{})}]})}
 const provider=new BrowserProvider(window.ethereum);
 if(Number((await provider.getNetwork()).chainId)!==id)throw new Error('Wrong network');
 if(await provider.getCode(address)==='0x')throw new Error('Factory contract missing');
 return new Contract(address,abi,await provider.getSigner());
}
document.querySelector('#connect').onclick=async()=>{try{await connect();feedback('MetaMask is connected.')}catch(e){feedback(e.shortMessage||e.message)}};
async function check(){if(!valid)return;try{const p=new BrowserProvider(window.ethereum);if(Number((await p.getNetwork()).chainId)!==id)return;const c=new Contract(address,abi,p);if(await p.getCode(address)==='0x')return;document.querySelector('#fee').textContent=formatEther(await c.creationFee())+' '+symbol;document.querySelector('#count').textContent=String(await c.tokenCount());document.querySelector('#create').disabled=false;document.querySelector('#network').textContent='Connected to configured network (not independently audited)';}catch(e){feedback('Network check pending: '+(e.shortMessage||e.message))}}
check();
document.querySelector('#form').onsubmit=async e=>{e.preventDefault();try{const d=new FormData(e.target);const name=String(d.get('name')).trim(),ticker=String(d.get('ticker')).trim().toUpperCase(),supply=String(d.get('supply'));if(!name||!/^[A-Z0-9]{1,16}$/.test(ticker)||!/^[0-9]+$/.test(supply))throw new Error('Check token inputs');const c=await connect(),fee=await c.creationFee();feedback('Confirm transaction in wallet');const tx=await c.createToken(name,ticker,BigInt(supply),{value:fee});feedback('Transaction pending: '+tx.hash);const rc=await tx.wait();const event=rc.logs.map(log=>{try{return c.interface.parseLog(log)}catch{return null}}).find(x=>x?.name==='TokenCreated');feedback(event?'Token created: '+event.args.token:'Confirmed: '+tx.hash);await check();}catch(e){feedback(e.shortMessage||e.message)}};
