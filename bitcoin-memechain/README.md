# Bitcoin MemeChain

An independent, **experimental** EVM meme-token launchpad project, housed on the `bitcoin-memechain` branch of this repository so that the existing Classical launchpad on `main` stays unchanged.

## Status
- The separately deployed Vercel marketing preview is at https://bitcoin-memechain.vercel.app
- The source includes a token contract, permissionless factory, configurable treasury and a wallet frontend.
- **No public Bitcoin MemeChain blockchain, explorer, public RPC, or contract deployment exists yet.**
- Creating a token requires a deployed EVM network and factory. The website must never claim token creation is enabled before verification.
- This does **not** inherit Bitcoin consensus, security, BTC backing, or affiliation.

## Layout
- `contracts/`: fixed-supply ERC20 and factory with direct transfer of launch fees to a treasury.
- `web/`: static site preview and wallet/network status UI.
- `docs/NETWORK.md`: blockchain rollout requirements.

## Launch checklist
1. Choose network architecture and publish chain ID, RPC, explorer and gas-token economics.
2. Deploy and monitor durable execution/consensus/settlement infrastructure with redundancy; a Vercel app is not itself a blockchain.
3. Create a multisig treasury controlled by your chosen signers. Do not use a private-key string in Git.
4. Install dependencies, compile and test smart contracts; obtain an independent audit.
5. Deploy factory to a real network, verify source and contract address.
6. Set environment config, test MetaMask and creation in an isolated testnet before production.
7. Disclose fees and administrative authority on the website.

No keys or wallet credentials are included. This branch is a development scaffold, not production-safe financial software.
