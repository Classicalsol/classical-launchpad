# Network deployment status

The launchpad supports a separately operated EVM chain with native BMC. The website is not itself a blockchain node. No public chain ID, RPC or genesis is invented by the application.

## Included environments

| Environment | Purpose | Persistence | Public availability |
| --- | --- | --- | --- |
| `npm run devnet` | Repeatable local application development with fresh accounts and deployed contracts | Temporary process | Loopback only, development chain ID 31337 |
| Automated contract/API tests | Functional validation of payments, treasury accounting, grants and retries | Discarded at test completion | None |
| `infra/besu/` | Deployable independent QBFT testnet with separate validator and RPC roles | Host-owned persistent data | Requires an actual host, DNS/TLS and completed configuration |
| Vercel website | Frontend and stateless API functions | Hosted web application | Existing site; checkout stays disabled until its actual chain is verified |

## Public testnet activation

1. Connect an authorized host or cloud account and provision the persistent node deployment described in `infra/besu/README.md`.
2. Select and check the intended chain ID, native allocation and administrative roles before creating genesis. Development defaults are not a public reservation.
3. Generate validator and account keys on the host using the supplied tools. Preserve private key material and chain data outside Git and static web storage.
4. Start the validator network and RPC gateway, configure an owned DNS hostname and HTTPS, and verify that blocks advance. Do not expose unlocked accounts, personal, debug or administrative RPC methods.
5. Read and pin the actual chain ID and genesis hash. Deploy the launch contracts with `npm run deploy:contracts` and retain the resulting public deployment identity.
6. Configure the backend RPC, separately verified public RPC, administrative/treasury/operator addresses, runtime code hashes, funded operator, Turnstile and durable Redis services in Vercel. Keep the treasury/admin signer separate from the invoice operator.
7. Verify payments on the actual public testnet before enabling public invoices. Check a successful exact payment, wrong/expired payment rejection, complete token supply, exact treasury receipt, confirmation reporting and interrupted-request recovery.
8. Configure reserve funding and an explicit starter-enrollment policy before public 1,000-BMC grants. The current web endpoint verifies grant status; payouts are owner approved.

## Operational boundaries

This is an independent EVM design. It is not a Bitcoin L2, an Ethereum-settled rollup, Bitcoin itself, or BTC backed. A testnet run by one administrator remains centrally operated even when several validator processes are present. Separate validator hosts, independent review, monitored backups and operational controls are required before describing it as production infrastructure.

The available GitHub and Vercel connections do not establish access to a persistent node server. Existing historical MemeChain identifiers must be freshly verified before reusing them, and cannot be substituted for a new chain solely because the names resemble each other.
