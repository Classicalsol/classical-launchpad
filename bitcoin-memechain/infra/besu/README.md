# Bitcoin MemeChain QBFT testnet

This directory creates a **new EVM chain** named Bitcoin MemeChain Testnet. It uses four Besu QBFT validators, a fifth node for RPC, and a filtered HTTP gateway. All five nodes run on one host. This is a **centralized single-host testnet**, with test coins and a shared failure domain. It is not an independently validated production mainnet, a Bitcoin fork, or an already provisioned public service.

The application contracts have been exercised on a local Ganache EVM. The Besu configuration and gateway tests can be checked without Docker. **This bundle has not been booted in Besu here because this workspace has no Docker Engine.** Run the startup and live verification steps on the actual host before advertising a working RPC or enabling public launches.

## What is included

| Component | Configuration |
| --- | --- |
| Consensus | Four fresh QBFT validator keys; 2-second target block period; zero block reward |
| EVM | Shanghai from genesis, matching the Solidity compiler target; London fee market |
| Native coin | BMC, 18 decimals, explicit initial allocation to an address you control |
| Chain ID | Default `20261222` for development only; unregistered and not guaranteed unique |
| RPC | Separate node; only ETH, NET and WEB3 namespaces; narrower method allowlist at gateway |
| P2P | Private Docker network, static peer addresses and local node allowlisting; no published peer ports |
| Storage | Per-node persistent bind mounts under ignored `.local/`; Caddy certificates in named volumes |
| Public edge | Optional Caddy HTTPS profile; no hostname or hosting account is assumed |

The native allocation is a testnet choice, not a statement of token value. New EVM addresses start with zero coins. The application's funded `StarterFaucet` transfers 1,000 BMC to each approved address once; native balances do not appear merely because someone creates a wallet.

## 1. Prepare a host and owner address

Use a Linux host you control with Docker Engine, Docker Compose v2, Node.js 24, and the repository's pinned dependencies (`npm ci` at the repository root). For this small five-node configuration, reserve roughly 10 GB RAM, at least 4 CPU cores and sufficient SSD space; measure actual usage before adding public traffic. These are planning estimates, not tested capacity guarantees.

Create or select the wallet that will receive the genesis allocation using your normal secure wallet process. Keep its private key out of this directory's environment file and out of GitHub. You need its **address only** for genesis. Deployment later requires a funded signer through the application deployment script's documented secret input.

```sh
cd infra/besu
cp .env.example .env
```

Edit `.env`:

- Set `GENESIS_FUNDED_ADDRESS` to the wallet address you control.
- Review `GENESIS_BALANCE_BMC`. The example allocates 1,000,000 test BMC to that address.
- Choose `CHAIN_ID` before initialization. Check for collisions before a public release; this bundle does not reserve an ID.
- If needed, change the private IPv4 prefixes so they do not overlap existing Docker or host networks.
- Leave `RPC_HOSTNAME` and `ACME_EMAIL` blank for local-only startup.

The source contains **no pre-funded private keys**. `.env`, `.local/`, validator keys, the RPC backend credential, initialization logs and node databases are ignored. Do not force-add them to source control or upload them in support messages.

## 2. Generate fresh keys and genesis

```sh
node --env-file=.env init.cjs --check
node --env-file=.env init.cjs
```

The check validates public settings without creating a chain. Initialization invokes the official Besu `operator generate-blockchain-config` command in a container to generate four validator key pairs and the matching QBFT genesis. A separate official `public-key export` invocation creates the RPC node identity. No validator private key is printed. The script creates restrictive file permissions and a non-root container UID/GID; when run as root, it defaults to UID/GID 1000 and assigns the generated files accordingly.

Initialization refuses to overwrite an existing `.local/`. If it fails midway, it preserves the partial directory and a private log. Inspect and preserve that state before deciding whether to start a fresh disposable network. Never replace a running chain's genesis or validator keys as an ordinary restart.

Besu is pinned to release `26.11.3`, and Caddy to `2.11.9`. The gateway uses the Node 24 maintenance image. Before public operation, review upstream security releases, pull the chosen images and pin the resolved image digests in `.env`. Do not downgrade a database to an unsupported older binary.

## 3. Start and verify the chain

```sh
node --env-file=.env manage.cjs up
node --env-file=.env manage.cjs status
node --env-file=.env manage.cjs logs
node --env-file=.env verify.cjs
```

The default endpoint is `http://127.0.0.1:8545` on the deployment host. No raw Besu port is published. All local RPC calls also pass through the gateway.

`verify.cjs` checks the chain ID, unchanged generated genesis file, RPC genesis validator metadata, the four validator addresses, RPC synchronization, peer count and advancing blocks. It records the actual genesis block hash in `.local/network-record.json`; subsequent runs reject a changed genesis hash. A running gateway alone is not proof that consensus or the application works.

Stop containers without deleting their data:

```sh
node --env-file=.env manage.cjs down
```

Starting them again uses the same keys, genesis and databases. Back up `.local/` securely and back up Caddy's certificate volumes. Use Besu's documented consistent backup procedure; copying actively changing database files is not a verified restore plan. Do not delete `.local/` or Docker volumes as part of a routine restart.

## 4. Deploy and connect the application

Use the repository's application deployment script against the verified local RPC. Deploy `MemeFactory`, `InvoiceFactory` and `StarterFaucet` with the intended owner, invoice operator and treasury addresses. Fund the invoice operator's gas balance and transfer native BMC from the genesis allocation to the faucet reserve.

Configure the website backend with this chain's ID, **actual genesis block hash**, deployed contract addresses and **actual deployed runtime code hashes**. Read runtime hashes from RPC after deployment: compiler bytecode templates contain constructor immutables. Keep launches disabled until those checks and a complete test launch succeed on this Besu network.

The gateway generates `.local/rpc-backend-token` for server requests. Set the backend's private `RPC_AUTH_TOKEN` to its contents through the hosting provider's secret configuration; the backend sends it as `Authorization: Bearer …`. Never put it in browser code. This token increases the read budget without allowing additional methods or any signing authority. Requests must still contain externally signed raw transactions for writes.

Keep the ethers provider's `batchMaxCount` at 10 or lower and bound concurrent metadata reads. The gateway allows at most 32 concurrent upstream requests. Its default public token bucket is 10 units/second, burst 30; `eth_call`, `eth_estimateGas` and `eth_getLogs` cost 3 units and raw transaction submission costs 5. Authenticated backend defaults are 80 units/second, burst 800, shared across that credential. These memory-local limits suit this single gateway instance. Multiple gateways need a shared limiter and a capacity plan.

## 5. Publish an HTTPS RPC when a host and hostname exist

Set `RPC_HOSTNAME` to a real DNS name you control and `ACME_EMAIL` to the certificate contact address. Point the hostname's A/AAAA records to the host. Open inbound TCP 80 and 443 in the host/cloud firewall, while keeping raw node, metrics and peer ports private. If you do not serve IPv6, remove an incorrect AAAA record.

```sh
node --env-file=.env manage.cjs public
```

Caddy obtains and renews the public TLS certificate, redirects HTTP to HTTPS and proxies only `/` to the RPC guard. Its certificate data persists across restarts. `RPC_HOSTNAME` is an input, not a domain purchase or a claim that DNS already exists.

Then check the actual public endpoint:

```sh
VERIFY_RPC_URL=https://your-actual-rpc-hostname node --env-file=.env verify.cjs
```

Replace that example hostname before running the command. Do not publish an HTTP public RPC. For initial testing on a remote server without a hostname, use an SSH tunnel to its loopback RPC instead of exposing port 8545 publicly.

The gateway trusts its own `X-BMC-Client-IP` header only from the fixed Caddy container IP. Caddy overwrites this header using the direct client's address. Do not add a CDN or another proxy without configuring the full trusted-proxy chain and retesting rate limits. CORS accepts only explicitly listed origins; requests without an Origin header remain supported for wallet and server clients. CORS is not authentication.

## Wallet use without a website wallet connection

After public verification, users can manually add these network details in their wallet:

| Field | Value |
| --- | --- |
| Network name | Bitcoin MemeChain Testnet |
| RPC URL | Your verified HTTPS RPC URL |
| Chain ID | The value in `.local/network-record.json` |
| Currency symbol | BMC |
| Explorer | Leave empty until a real explorer is deployed |

The website only needs a recipient address and token details. The visitor pays the resulting invoice from their wallet separately. Sending to an invoice requires **contract gas estimation**, because payment also deploys the token. A 21,000-gas-only transfer fails. The starter grant and quoted launch fee do not remove transaction gas.

## RPC restrictions and operational limits

The public gateway permits common wallet reads, bounded contract calls and estimates, bounded log queries, and `eth_sendRawTransaction`. It rejects signing, account unlocking, `eth_sendTransaction`, administration, QBFT voting, debug/trace and arbitrary namespace access. Besu has no visitor accounts unlocked, and the validator nodes do not expose HTTP RPC.

Requests are limited to 256 KiB and 10 calls per batch; responses are capped at 4 MiB. Log queries need one block hash, explicit hexadecimal range bounds spanning at most 1,000 blocks, or `latest`/`latest`. State override calls are unavailable. Timeout, connection and container resource limits bound work, but are not a substitute for host monitoring, patching, upstream abuse protection and independent review before accepting meaningful value.

Four processes on the same server do not supply independent operational control. Host failure, administrator compromise or a shared disk failure affects the entire chain. A production network needs independently operated validators, redundant RPC services, governance, monitoring, backups and tested recovery. Besu's QBFT documentation explains that losing more than one third of participating validators can stop block production.

## Checks available without Docker

```sh
node --test infra.test.cjs
```

These tests validate the generated genesis settings and exercise the real HTTP gateway against a controlled local upstream: allowed methods, forbidden methods, mixed batches, CORS, body/response bounds, log limits, timeouts, proxy-header handling and separate backend credentials. They do not claim to boot Besu, obtain a TLS certificate, register a chain ID or provision a server.

## Official references

- [Besu: create a QBFT network](https://www.besu-eth.org/private-networks/tutorials/qbft)
- [Besu: QBFT consensus and validator availability](https://www.besu-eth.org/private-networks/how-to/configure/consensus/qbft)
- [Besu: genesis file items](https://www.besu-eth.org/public-networks/reference/genesis-items)
- [Besu: run the official Docker image](https://www.besu-eth.org/public-networks/get-started/install/run-docker-image)
- [Besu: static peers](https://www.besu-eth.org/public-networks/how-to/connect/static-nodes)
- [Besu: local node permissioning](https://www.besu-eth.org/private-networks/how-to/use-local-permissioning)
- [Besu: RPC and CLI configuration](https://www.besu-eth.org/public-networks/reference/options)
- [Besu: node public-key export](https://www.besu-eth.org/public-networks/reference/subcommands)
- [Besu release 26.11.3](https://github.com/besu-eth/besu/releases/tag/26.11.3)
- [Caddy automatic HTTPS requirements](https://caddyserver.com/docs/automatic-https)
- [Caddy release 2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9)
