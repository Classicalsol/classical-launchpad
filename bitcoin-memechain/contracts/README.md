# Bitcoin MemeChain contracts

The website does not connect to a visitor's wallet. The server's operator account issues a `PaymentInvoice` address through `InvoiceFactory`. Anyone can pay that invoice, but the full initial token supply always goes to the immutable recipient selected when the invoice was issued.

## Payment semantics

- `InvoiceFactory(owner, operator, memeFactory)` separates invoice signing from administrative ownership. Only the configured operator may issue invoices. Public APIs still need rate limits and bot protection because issuance uses the operator's gas.
- `createInvoice(orderId, name, symbol, wholeSupply, recipient, expiresAt)` registers one immutable invoice per unique `bytes32` order ID. Invoices last at most 24 hours.
- Send **exactly** `quotedFee()` native coins to the invoice address. Its `receive()` handler creates the fixed-supply ERC-20 and forwards the fee to the factory treasury in the same transaction. `pay()` is an equivalent explicit entry point for contract-wallet tooling.
- The sender must use **contract gas estimation**. A hard-coded 21,000-gas transfer cannot deploy a token. Gas is extra, separate from the quoted launch fee. Some exchanges cannot send to contracts with the required gas and are unsuitable payment sources.
- Duplicate payments, expired invoices, under/overpayments, changed factory fees, and changed treasury addresses revert. Reverted payments and token creation roll back together, though the sender still pays transaction gas.
- There is no server wallet that holds the visitor's payment pending a second deployment transaction. The block explorer's successful receipt and registered invoice state are the payment and deployment proof.
- Treat a transaction as final only after the chosen chain's confirmation/finality policy. The UI must recover from reorgs and must not confuse a pending receipt with a final launch.
- Force-sent native coins (for example through an EVM `SELFDESTRUCT` transfer) cannot pay an invoice and have no rescue path. Normal transfers must invoke its payable handler. Never send unrelated coins or tokens to an invoice.

## Contract reads for the website

| Contract | Read | Meaning |
| --- | --- | --- |
| `InvoiceFactory` | `memeFactory()`, `operator()`, `owner()` | Verify the configured contract and signing authority. |
| `InvoiceFactory` | `invoiceForOrder(bytes32)`, `isInvoice(address)` | Find an order's registered invoice and reject unregistered addresses. |
| `PaymentInvoice` | `issuer()`, `factory()`, `orderId()` | Verify the invoice's factory links and order. |
| `PaymentInvoice` | `tokenName()`, `tokenSymbol()`, `wholeSupply()`, `recipient()` | Immutable token terms. Names have 1–64 UTF-8 bytes; tickers have 1–16 bytes; whole supply is 1 to 1,000,000,000,000,000. |
| `PaymentInvoice` | `quotedFee()`, `quotedTreasury()`, `expiresAt()` | Exact native amount, treasury snapshot, and Unix expiry timestamp. |
| `PaymentInvoice` | `paid()`, `token()`, `paidBlock()` | Successful launch state. Token address and payment block are zero until payment succeeds. |
| `MemeFactory` | `tokenCount()`, `tokenAt(uint256)` | Discover tokens with bounded reads using zero-based indexes below the count. |
| `StarterFaucet` | `STARTER_GRANT()`, `claimed(address)` | Grant amount in native smallest units and whether the address has received it. |

`InvoiceCreated`, `InvoicePaid`, and `TokenCreated` events provide order, payer, token, recipient, and fee metadata for receipts and indexing. `TokenCreated.supply` is the whole-token supply; ERC-20 `totalSupply()` includes 18 decimals. A successful `paidBlock()` is useful for confirmation tracking, but a backend should read against a consistent block and follow its chain's reorganization/finality policy.

The compiler exports ABI, creation bytecode, and a runtime bytecode template to `artifacts/contracts/Name.sol/Name.json`. Runtime bytecode includes constructor immutables; deployment tooling must read the deployed code from the RPC before recording its expected code hash. Configure the RPC chain ID, genesis hash, deployment addresses, and actual deployed code hashes together.

## Starter allocation

`StarterFaucet` pays exactly 1,000 native coins to each approved address once. It is reserve-funded, does not mint native supply, and must be funded on the deployed chain. Address uniqueness is not person uniqueness: one person can generate many addresses. Offchain eligibility review, rate limits and abuse controls are necessary before the owner approves a grant. No public unrestricted faucet is implemented.

## Local verification

From the project root, with the pinned dependencies installed:

```sh
node scripts/compile-contracts.cjs
node --test test/contracts.test.cjs
```

The tests use a local Ganache EVM and valueless native balances. They exercise payment-triggered token deployment, immutable delivery, exact fee forwarding, mined reverted payments that charge only gas, replay and input rejection, failed treasury rollbacks, reentrancy protection, admin ownership, and starter grant accounting. The full workflow creates an unfunded local address, approves its 1,000-coin grant, pays an invoice, and uses the new token's standard ERC-20 transfer and allowance methods. Passing these tests does not establish a public running network or substitute for independent review before real funds.
