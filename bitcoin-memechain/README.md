# Bitcoin MemeChain

## Walletless meme coin launchpad (development)

Website: https://bitcoin-memechain.vercel.app

The website uses **no wallet connection**. There is no MetaMask provider integration, WalletConnect, signature request, or browser transaction submission.

The public-facing development preview lives in `web/index.html`. It accepts token name, symbol, supply, and a receiving EVM address and provides a local preview. **There is no payment address or enabled purchase flow yet. Do not send funds to any address claiming to be a launch checkout.**

## Intended launch flow

1. The visitor enters token name, ticker, supply, and recipient address without connecting a wallet.
2. The backend creates an authenticated order with a unique payment destination (or an unambiguous per-order payment identifier) and expiry, once a real network is deployed.
3. The visitor independently sends the network's native coin (BMC) from any supported external wallet. No interaction with our website wallet APIs is needed.
4. The backend monitors a trusted full node, verifies amount, destination, order linkage, and block finality, then atomically marks the order paid in a durable database. Each transaction must be consumable only once.
5. An authorized relayer calls `MemeFactory.createTokenFor(..., recipient)` and pays the onchain factory fee.
6. The backend stores deployment transaction hash, contract address, status, and retry/reconciliation information. The visitor can check status by order ID. Recipient receives the full fixed initial token supply.

**Security requirements:** Do not trust a client-supplied transaction hash alone, a screenshot, or a shared payment address without unique attribution. Keep relayer keys secret and ensure only validated paid orders can cause funded relayer deployment; enforce rate limits, idempotency, confirmation finality, and recovery from chain reorgs. The Solidity factory is permissionless and does not itself verify offchain invoices.

## 1,000 BMC per eligible wallet

`contracts/StarterFaucet.sol` is an operator-funded one-time native coin grant of exactly 1,000 units per address, subject to its balance. It does not prevent Sybil attacks. An offchain eligibility and anti-abuse system is required; the site must not promise that every newly generated wallet can collect unlimited coins. BMC is a proposed native currency, not actual BTC or BTC-backed.

## Current status

- Production **preview** site deployed on Vercel.
- Smart contract source exists but is **not compiled, tested, audited, or deployed** to the new chain.
- No actual chain, RPC, explorer, treasury keys, deployed factory, invoice backend, or payments are currently live.
- `contracts/MemeToken.sol`: fixed-supply ERC-20.
- `contracts/MemeFactory.sol`: recipient-directed creation and owner-controlled treasury/fee.
- `contracts/StarterFaucet.sol`: operator native coin grants.
- `docs/NETWORK.md`: network rollout requirements.
- `scripts/deploy.cjs`: draft factory deployment script.
- `web/index.html`: no-wallet-connection preview.

Bitcoin MemeChain is not affiliated with Bitcoin Core or the Bitcoin network.
