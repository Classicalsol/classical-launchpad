require("@nomicfoundation/hardhat-ethers");
require("dotenv").config();
const rpc = process.env.RPC_URL || "http://127.0.0.1:8545";
module.exports = {
  solidity:{version:"0.8.24",settings:{optimizer:{enabled:true,runs:200}}},
  networks:{localhost:{url:rpc},custom:{url:rpc,accounts:process.env.DEPLOYER_PRIVATE_KEY?[process.env.DEPLOYER_PRIVATE_KEY]:[]}}
};
