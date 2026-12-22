# Blockchain architecture and launch requirements

Bitcoin MemeChain should be an **EVM-compatible network**. A new chain is not created by a MetaMask network-add button. For an independent public chain, choose and operate an audited stack such as OP Stack, using execution nodes, a sequencer or validator infrastructure, RPC services, state storage, chain genesis/configuration, monitoring, disaster recovery, and a block explorer.

## Key design decisions
- A rollup using Ethereum settlement is an Ethereum L2, not a Bitcoin L2.
- Determine and disclose the network's native gas asset. Using "BTC" as a display symbol does not create real Bitcoin or BTC backing.
- Pick a unique, publicly registered chain ID before production. No chain ID is reserved in this scaffold.
- Publish a verified public HTTPS RPC and explorer only after network launch.
- Use a multisig for treasury and sensitive admin roles, with separate operational signers.
- Secure treasury withdrawals, upgrade keys, validator/sequencer credentials, and infrastructure.
- Provide public documentation on fees, risks, supply, and any centrally controlled components.

## Development gates
1. Local devnet: compile and test contracts, inspect transactions.
2. Private/testnet: independently run nodes; verify RPC chain ID, confirmations, reorg handling, explorer, MetaMask flows.
3. Security: independent review, stress tests, monitoring, rate-limits and backups.
4. Public network: fund required infrastructure, publish RPC/explorer, deploy factory, verify the contract, then enable launch UI.

No public RPC, treasury multisig, factory address, or operating consensus network is presently configured.
