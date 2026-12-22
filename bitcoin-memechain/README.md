# Bitcoin MemeChain

A wallet-connection-free token launchpad for an independent EVM network. The site uses native **BMC**, not Bitcoin or a claim on BTC.

- Website: https://bitcoin-memechain.vercel.app
- Source: https://github.com/Classicalsol/classical-launchpad/tree/bitcoin-memechain/bitcoin-memechain
- Isolated project directory and branch: `bitcoin-memechain`. The unrelated Classical Solana application on `main` is not part of this project.

## What is implemented

The responsive Explore, Create, Starter Coins and Network views use local assets and a locally hosted Manrope font. Visitors can select a starter idea, upload local preview artwork, edit the name/ticker/supply/recipient, review, and save, edit, export or delete drafts. Drafts stay in the current browser's local storage. Token artwork is a **local preview**; this fixed-supply ERC-20 implementation does not publish image metadata.

The site never requests a wallet connection, signature, seed phrase or private key. Payment happens independently in the user's own wallet application after the website issues a verified invoice.

The backend, payment contracts and local development chain are implemented and covered by functional EVM tests. **This repository does not imply that a public blockchain is running.** With an unconfigured RPC, missing production safeguards or mismatched chain identity, the public site accepts no launch payments. The status endpoint returns the actual configuration state, without invented token counts, prices or market activity.

## Payment-to-launch flow

1. The visitor enters a token name, ticker, fixed whole-number supply and receiving EVM address. There is no website wallet connection.
2. The server checks chain ID, genesis hash, actual contract bytecode hashes, treasury, administrative owner, invoice operator, and contract linkage. The advertised public RPC is checked separately before enabling checkout.
3. Turnstile verification, trusted site origin and durable Redis limits protect the funded operator. A unique request identifier and persisted signed transaction allow retries without issuing a second invoice or spending another nonce.
4. `InvoiceFactory` creates a unique `PaymentInvoice` address. The token details, recipient, quoted launch fee, treasury and expiration are fixed in the invoice.
5. The visitor sends **exactly the quoted native BMC amount**, plus network gas, on Bitcoin MemeChain using their own wallet. The transfer must use contract gas estimation: a fixed 21,000-gas payment is insufficient because this transaction deploys a token.
6. Receiving the payment calls `MemeFactory.createTokenFor` in the **same transaction**. The factory sends the creation fee to the treasury and mints the full fixed ERC-20 supply to the recorded recipient. Duplicate, expired, wrong-amount or stale-quote payments revert; a failed transaction still costs gas.
7. The site reads the registered invoice from the chain and waits for the configured block-confirmation count (default 3) before showing completion. Real launches appear in Explore through the factory registry.

The token's creation does not create a trading pool, market price, listing, or liquidity. The current application is a token launch service.

## Starter coins and treasury

`StarterFaucet` transfers exactly **1,000 native BMC** to an owner-approved address once, provided the faucet reserve is funded. A local end-to-end test starts with an unfunded wallet, grants 1,000 BMC, pays its launch invoice and receives the token supply.

`GET /api/faucet?address=0x...` can verify the deployed faucet, claimed status and funding. **Anonymous public claims are not enabled.** A new address is not proof of a new person; automatic issuance requires an enrollment policy and abuse controls. The treasury/admin key is deliberately not a web-server grant key. The contract grants existing funded native coins; it cannot mint the chain's native currency.

The factory owner controls the treasury address and fee (maximum 10 BMC). Ownership uses a two-step transfer. The invoice operator can issue invoices but cannot change treasury or withdraw the starter reserve. Configure owner/treasury addresses under the project's control; use separate operational signing authority. Changing treasury or fee invalidates unpaid quotes and requires fresh invoices.

## Run locally

Use Node 24 and the committed lockfile:

```sh
npm ci --ignore-scripts
npm run compile
npm test
npm run test:infra
npm run dev
```

Open http://127.0.0.1:4173. Without `.env`, the creator works and checkout honestly reports that the network is not configured.

For a working temporary development EVM with deployed contracts:

```sh
npm run devnet
# In another terminal:
ENV_FILE=.local/devnet.env npm run dev
```

The devnet listens only on `127.0.0.1:8545`, uses **development chain ID 31337**, creates fresh local keys and funds its starter faucet with 3,000 development BMC. Keys and generated identity files are written with private permissions under ignored `.local/`. The process is temporary and is not a public chain, a registered chain ID, or a production validator deployment. No real value is attached to those balances. Local website checkout remains disabled until the external anti-abuse services are configured; the automated EVM tests exercise the complete payment path.

Ganache's native WebSocket module may fall back to JavaScript under Node 24; this does not change test-chain behavior.

### Browser checks

```sh
npx playwright install chromium
npm run test:ui
```

The UI test starts its own local server. You can select an installed browser with `PLAYWRIGHT_EXECUTABLE_PATH`. Test screenshots are temporary files in ignored `.local/`.

## Deploy contracts to a verified chain

Copy `.env.example` to a private `.env`. Set the actual RPC, its chain ID and genesis hash, owner, treasury and invoice operator addresses, a deployment signer, and an explicit creation fee. The deployment script rejects an unexpected chain **before sending a transaction**.

```sh
npm run deploy:contracts
```

The command deploys all three service contracts and writes public contract addresses plus actual runtime-code hashes to `.local/deployment.json`. Optional `FAUCET_FUNDING` transfers the specified BMC reserve from the deployment signer; it defaults to zero. Never commit real keys or `.local/`.

The fresh-node setup is in `infra/besu/`. It prepares an independent QBFT testnet; read its README for the distinction between a single-host testnet and production operation. The deployment package is not evidence that public nodes have been provisioned.

## Vercel configuration

`vercel.json` builds only `web/` into `dist/`, with Node API functions in `api/`. Static output includes no server keys or contract deployment files. `npm run build` creates the static output. CSP and related browser headers are set in deployment configuration.

Configure environment values from `.env.example` securely in the existing Vercel project, using the values generated from the actual deployment. Never use the local development keys on a public network.

- `RPC_URL`: private server-side RPC, with HTTPS for remote production nodes.
- Optional `RPC_AUTH_TOKEN`: the server-only bearer credential created by the bundled RPC gateway; never sent to public RPC verification or to the browser.
- `PUBLIC_RPC_URL`: publicly shareable HTTPS RPC; no credentials or secret access token.
- `CHAIN_ID`, `CHAIN_GENESIS_HASH`, factory addresses and code hashes: pinned identity.
- `CHAIN_ADMIN_ADDRESS`, `TREASURY_ADDRESS`, `INVOICE_OPERATOR_ADDRESS`: expected onchain roles.
- `OPERATOR_PRIVATE_KEY`: funded invoice operator only, not the treasury/admin key.
- `APP_ORIGIN`: exact canonical site origin, such as `https://bitcoin-memechain.vercel.app`.
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`: a Cloudflare Turnstile widget configured for the actual site hostname. The server requires action `launch`.
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: durable Redis storage, never an in-memory production fallback.
- `RATE_LIMIT_SECRET`: a private random value of at least 32 characters used to avoid storing raw IP addresses as rate-limit keys.
- `LAUNCHES_ENABLED=true`: enable only after all the prerequisites are verified.
- `PAYMENT_CONFIRMATIONS` and `INVOICE_TTL_SECONDS`: default to 3 blocks and one hour. Confirmation count must reflect the operated network's consensus.
- Optional `STARTER_FAUCET_ADDRESS` and `STARTER_FAUCET_CODE_HASH`: enable read-only grant status verification, not anonymous payouts.

Current conservative operator limits are 20 attempts per IP/hour; 3 new launches per IP/hour; 2 per receiving address/day; and 25 globally/day. Invoice deployment is capped at 3 million gas and a maximum calculated gas charge of 0.05 BMC. These are code constants, not undocumented environment switches. They are operating limits, not proof of one human per address.

## API

| Endpoint | Behavior |
| --- | --- |
| `GET /api/network` | Actual verified network state; payments disabled on missing or mismatched configuration |
| `POST /api/launch` | Validated, CAPTCHA-guarded invoice issuance with durable limits and idempotency |
| `GET /api/invoice?orderId=0x...` | Verified registered invoice, expiry, payment and confirmation status |
| `GET /api/invoice?address=0x...` | Same lookup by registered invoice address |
| `GET /api/tokens?limit=12` | Latest real fixed-supply launches from the configured factory, maximum 24 |
| `GET /api/faucet?address=0x...` | Verified starter grant status; no payout |
| `POST /api/faucet` | Explicitly unavailable until enrollment and approval are implemented |

## Verification and limits

The tests exercise actual contract deployment and native transfers on local EVMs, not mocked token creation. They cover full token delivery, fee accounting, grant behavior, repeated and expired payments, wrong chain identity, stale treasury/fee quotes, authorization, insufficient gas, ownership, API idempotency, interrupted transaction recovery, and finality-gated display. External Turnstile and Redis calls are controlled substitutes in the local API integration test; their production guards stay mandatory.

Functional tests do not replace independent contract review, production consensus testing, node backups, monitoring, an eligibility policy, or a funded live deployment. Bitcoin MemeChain is independent of Bitcoin Core and the Bitcoin network.

The bundled Manrope font is distributed under the SIL Open Font License; its license is in `web/assets/manrope-LICENSE.txt`.
