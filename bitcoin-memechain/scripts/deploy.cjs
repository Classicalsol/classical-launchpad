require('dotenv').config();
const hre=require('hardhat');
async function main(){
  const treasury=process.env.TREASURY_ADDRESS;
  if(!treasury||!hre.ethers.isAddress(treasury))throw Error('Set valid TREASURY_ADDRESS; use a multisig for production');
  const [deployer]=await hre.ethers.getSigners();
  if(!deployer)throw Error('Configure a signer for deployment');
  const fee=hre.ethers.parseEther(process.env.CREATION_FEE||'0');
  const factory=await hre.ethers.getContractFactory('MemeFactory');
  const c=await factory.deploy(deployer.address,treasury,fee);
  await c.waitForDeployment();
  console.log('Factory:',await c.getAddress());
  console.log('Treasury:',treasury);
  console.log('Owner:',deployer.address);
  console.log('Creation fee:',fee.toString());
}
main().catch(e=>{console.error(e);process.exitCode=1});
