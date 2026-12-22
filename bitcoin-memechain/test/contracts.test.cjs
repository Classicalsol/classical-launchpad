const assert = require('node:assert/strict');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const ganache = require('ganache');
const { BrowserProvider, Contract, ContractFactory, Wallet, ZeroAddress, ZeroHash, parseEther, id } = require('ethers');
const { compileContracts } = require('../scripts/compile-contracts.cjs');

const receiverSource = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
contract RejectNative { receive() external payable { revert("No transfers"); } }
contract ReenterInvoice {
    address public invoice;
    bool public attempted;
    bool public reentrySucceeded;
    function setInvoice(address next) external { invoice = next; }
    receive() external payable {
        attempted = true;
        (reentrySucceeded,) = invoice.call{value: msg.value}("");
    }
}`;

let artifacts, engine, provider, owner, operator, payer, recipient, treasury, outsider;
let factory, invoices, faucet, snapshot;
const fee = parseEther('1');

async function deploy(name, args = []) {
  const artifact = artifacts[name];
  const instance = await new ContractFactory(artifact.abi, artifact.bytecode, owner).deploy(...args);
  await instance.waitForDeployment();
  return instance;
}

async function balance(address) {
  return BigInt(await provider.send('eth_getBalance', [address, 'latest']));
}

async function now() {
  return Number((await provider.getBlock('latest')).timestamp);
}

async function issue(suffix, opts = {}) {
  const orderId = id(`integration-order-${suffix}`);
  const deadline = opts.deadline ?? await now() + 3600;
  const tx = await invoices.connect(operator).createInvoice(
    orderId, opts.name ?? 'Very Serious Cat', opts.symbol ?? 'VSC', opts.supply ?? 1_000_000n,
    opts.recipient ?? await recipient.getAddress(), deadline
  );
  const receipt = await tx.wait();
  const address = await invoices.invoiceForOrder(orderId);
  const invoice = new Contract(address, artifacts.PaymentInvoice.abi, payer);
  return { invoice, address, receipt, orderId };
}

async function reverts(action) {
  await assert.rejects(action, error => error.code === 'CALL_EXCEPTION' || /revert/i.test(error.message));
}

async function minedRevert(action) {
  const transaction = await action();
  let receipt;
  await assert.rejects(transaction.wait(), error => {
    receipt = error.receipt;
    return error.code === 'CALL_EXCEPTION' && receipt?.status === 0;
  });
  return receipt;
}

before(async () => {
  artifacts = compileContracts({ additionalSources: { 'test/Receivers.sol': { content: receiverSource } }, writeArtifacts: true });
  engine = ganache.provider({
    chain: { chainId: 20261222, hardfork: 'shanghai' },
    wallet: { totalAccounts: 8, defaultBalance: 10000 },
    logging: { quiet: true }
  });
  provider = new BrowserProvider(engine, undefined, { cacheTimeout: -1, pollingInterval: 10 });
  [owner, operator, payer, recipient, treasury, outsider] = await Promise.all([0, 1, 2, 3, 4, 5].map(index => provider.getSigner(index)));
  factory = await deploy('MemeFactory', [await owner.getAddress(), await treasury.getAddress(), fee]);
  invoices = await deploy('InvoiceFactory', [await owner.getAddress(), await operator.getAddress(), await factory.getAddress()]);
  faucet = await deploy('StarterFaucet', [await owner.getAddress()]);
  await (await owner.sendTransaction({ to: await faucet.getAddress(), value: parseEther('5000') })).wait();
});

beforeEach(async () => { snapshot = await provider.send('evm_snapshot', []); });
afterEach(async () => { await provider.send('evm_revert', [snapshot]); });
after(async () => { if (provider) provider.destroy(); if (engine) await engine.disconnect(); });

test('native payment to a unique invoice atomically creates a fixed-supply token and pays treasury', async () => {
  const { invoice, address, orderId, receipt: creation } = await issue('success');
  assert.equal(await invoices.isInvoice(address), true);
  assert.equal(await invoice.issuer(), await invoices.getAddress());
  assert.equal(await invoice.factory(), await factory.getAddress());
  assert.equal(await invoice.orderId(), orderId);
  assert.equal(await invoice.recipient(), await recipient.getAddress());
  assert.equal(await invoice.quotedTreasury(), await treasury.getAddress());
  assert.equal(await invoice.quotedFee(), fee);
  assert.equal(await invoice.paid(), false);
  assert.equal(await invoice.paidBlock(), 0n);
  const created = creation.logs.map(log => { try { return invoices.interface.parseLog(log); } catch { return null; } }).find(log => log?.name === 'InvoiceCreated');
  assert.equal(created.args.invoice, address);
  assert.equal(created.args.orderId, orderId);
  const beforeTreasury = await balance(await treasury.getAddress());
  const paidReceipt = await (await payer.sendTransaction({ to: address, value: fee })).wait();
  assert.equal(paidReceipt.status, 1);
  assert.ok(paidReceipt.gasUsed > 21000n, 'Contract payment must have estimated gas above a plain transfer');
  assert.equal(await invoice.paid(), true);
  assert.equal(await invoice.paidBlock(), BigInt(paidReceipt.blockNumber));
  const tokenAddress = await invoice.token();
  assert.notEqual(tokenAddress, ZeroAddress);
  const token = new Contract(tokenAddress, artifacts.MemeToken.abi, provider);
  assert.equal(await token.name(), 'Very Serious Cat');
  assert.equal(await token.symbol(), 'VSC');
  assert.equal(await token.decimals(), 18n);
  assert.equal(await token.totalSupply(), 1_000_000n * 10n ** 18n);
  assert.equal(await token.balanceOf(await recipient.getAddress()), await token.totalSupply());
  assert.equal(await token.balanceOf(await payer.getAddress()), 0n);
  assert.equal(await balance(await treasury.getAddress()) - beforeTreasury, fee);
  assert.equal(await balance(address), 0n);
  assert.equal(await factory.tokenCount(), 1n);
  assert.equal(await factory.tokenAt(0), tokenAddress);
  assert.equal(await factory.tokenAt(1), ZeroAddress);
  const paymentEvent = paidReceipt.logs.map(log => { try { return invoice.interface.parseLog(log); } catch { return null; } }).find(log => log?.name === 'InvoicePaid');
  assert.equal(paymentEvent.args.orderId, orderId);
  assert.equal(paymentEvent.args.payer, await payer.getAddress());
  assert.equal(paymentEvent.args.token, tokenAddress);
  assert.equal(paymentEvent.args.amount, fee);
  assert.equal(artifacts.MemeToken.abi.some(item => item.type === 'function' && item.name === 'mint'), false);
});

test('duplicate payment fails without creating a second token or retaining new funds', async () => {
  const { invoice, address } = await issue('duplicate');
  await (await payer.sendTransaction({ to: address, value: fee })).wait();
  const token = await invoice.token(), treasuryBalance = await balance(await treasury.getAddress());
  const payerBefore = await balance(await payer.getAddress());
  const failedReceipt = await minedRevert(() => payer.sendTransaction({ to: address, value: fee, gasLimit: 2_000_000n }));
  assert.equal(payerBefore - await balance(await payer.getAddress()), failedReceipt.fee);
  assert.equal(await invoice.token(), token);
  assert.equal(await factory.tokenCount(), 1n);
  assert.equal(await balance(await treasury.getAddress()), treasuryBalance);
});

test('underpayment and overpayment are rejected and leave the invoice usable', async () => {
  const { invoice, address } = await issue('amount');
  for (const amount of [fee - 1n, fee + 1n]) {
    const payerBefore = await balance(await payer.getAddress());
    const failedReceipt = await minedRevert(() => payer.sendTransaction({ to: address, value: amount, gasLimit: 2_000_000n }));
    assert.equal(payerBefore - await balance(await payer.getAddress()), failedReceipt.fee);
  }
  assert.equal(await invoice.paid(), false);
  assert.equal(await invoice.token(), ZeroAddress);
  assert.equal(await balance(address), 0n);
  await (await payer.sendTransaction({ to: address, value: fee })).wait();
  assert.equal(await invoice.paid(), true);
});

test('factory fee changes invalidate older quotes and return the transfer on revert', async () => {
  const { invoice, address } = await issue('fee-change');
  await (await factory.setCreationFee(fee * 2n)).wait();
  await minedRevert(() => payer.sendTransaction({ to: address, value: fee, gasLimit: 2_000_000n }));
  assert.equal(await invoice.paid(), false);
  assert.equal(await balance(address), 0n);
  assert.equal(await factory.tokenCount(), 0n);
  const next = await issue('new-fee');
  assert.equal(await next.invoice.quotedFee(), fee * 2n);
  await (await payer.sendTransaction({ to: next.address, value: fee * 2n })).wait();
  assert.equal(await next.invoice.paid(), true);
});

test('treasury changes invalidate older quotes instead of silently redirecting their payment', async () => {
  const { invoice, address } = await issue('treasury-change');
  await (await factory.setTreasury(await outsider.getAddress())).wait();
  await reverts(() => payer.sendTransaction({ to: address, value: fee }));
  assert.equal(await invoice.paid(), false);
  assert.equal(await balance(address), 0n);
});

test('expired invoices reject funds and preserve unspent state', async () => {
  const { invoice, address } = await issue('expired', { deadline: await now() + 60 });
  await provider.send('evm_increaseTime', [61]);
  await provider.send('evm_mine', []);
  await reverts(() => payer.sendTransaction({ to: address, value: fee }));
  assert.equal(await invoice.paid(), false);
  assert.equal(await balance(address), 0n);
});

test('only the current operator issues invoices and an order can only be issued once', async () => {
  const expiry = await now() + 3600, recipientAddress = await recipient.getAddress();
  await reverts(() => invoices.connect(outsider).createInvoice(id('unauthorized'), 'Cat', 'CAT', 100n, recipientAddress, expiry));
  await reverts(async () => invoices.connect(operator).setOperator(await outsider.getAddress()));
  const made = await issue('unique-id');
  await reverts(() => invoices.connect(operator).createInvoice(made.orderId, 'Cat', 'CAT', 100n, recipientAddress, expiry));
  await (await invoices.setOperator(await outsider.getAddress())).wait();
  await reverts(() => invoices.connect(operator).createInvoice(id('old-operator'), 'Cat', 'CAT', 100n, recipientAddress, expiry));
  const tx = await invoices.connect(outsider).createInvoice(id('new-operator'), 'Cat', 'CAT', 100n, recipientAddress, expiry);
  await tx.wait();
  assert.notEqual(await invoices.invoiceForOrder(id('new-operator')), ZeroAddress);
});

test('invalid invoice metadata, recipient, order and deadline are rejected before issuing an address', async () => {
  const expiry = await now() + 3600, recipientAddress = await recipient.getAddress();
  for (const [order, name, symbol, supply, address, deadline] of [
    [ZeroHash, 'Cat', 'CAT', 100n, recipientAddress, expiry],
    [id('empty-name'), '', 'CAT', 100n, recipientAddress, expiry],
    [id('long-name'), 'a'.repeat(65), 'CAT', 100n, recipientAddress, expiry],
    [id('empty-symbol'), 'Cat', '', 100n, recipientAddress, expiry],
    [id('huge-symbol'), 'Cat', 'a'.repeat(17), 100n, recipientAddress, expiry],
    [id('zero-supply'), 'Cat', 'CAT', 0n, recipientAddress, expiry],
    [id('huge-supply'), 'Cat', 'CAT', 1_000_000_000_000_001n, recipientAddress, expiry],
    [id('zero-recipient'), 'Cat', 'CAT', 100n, ZeroAddress, expiry],
    [id('past-deadline'), 'Cat', 'CAT', 100n, recipientAddress, 1],
    [id('long-deadline'), 'Cat', 'CAT', 100n, recipientAddress, expiry + 86400]
  ]) {
    await reverts(() => invoices.connect(operator).createInvoice(order, name, symbol, supply, address, deadline));
    assert.equal(await invoices.invoiceForOrder(order), ZeroAddress);
  }
});

test('a rejecting treasury rolls back the invoice, token creation, counter and coin transfer', async () => {
  const reject = await deploy('RejectNative');
  await (await factory.setTreasury(await reject.getAddress())).wait();
  const { invoice, address } = await issue('failed-treasury');
  const payerBefore = await balance(await payer.getAddress());
  const failedReceipt = await minedRevert(() => payer.sendTransaction({ to: address, value: fee, gasLimit: 2_000_000n }));
  assert.equal(payerBefore - await balance(await payer.getAddress()), failedReceipt.fee);
  assert.equal(await invoice.paid(), false);
  assert.equal(await invoice.token(), ZeroAddress);
  assert.equal(await factory.tokenCount(), 0n);
  assert.equal(await factory.tokenAt(0), ZeroAddress);
  assert.equal(await invoice.paidBlock(), 0n);
  assert.equal(await balance(address), 0n);
});

test('treasury callback cannot reenter the same invoice or create a duplicate token', async () => {
  const callback = await deploy('ReenterInvoice');
  await (await factory.setTreasury(await callback.getAddress())).wait();
  const { invoice, address } = await issue('reentrancy');
  await (await callback.setInvoice(address)).wait();
  await (await payer.sendTransaction({ to: address, value: fee })).wait();
  assert.equal(await callback.attempted(), true);
  assert.equal(await callback.reentrySucceeded(), false);
  assert.equal(await invoice.paid(), true);
  assert.equal(await factory.tokenCount(), 1n);
});

test('factory administrative changes require the owner and ownership transfer is two-step', async () => {
  await reverts(() => factory.connect(outsider).setCreationFee(0));
  await reverts(async () => factory.connect(outsider).setTreasury(await outsider.getAddress()));
  await reverts(() => factory.setTreasury(ZeroAddress));
  await reverts(() => factory.setCreationFee(parseEther('10') + 1n));
  await (await factory.transferOwnership(await outsider.getAddress())).wait();
  assert.equal(await factory.owner(), await owner.getAddress());
  await reverts(() => factory.connect(operator).acceptOwnership());
  await (await factory.connect(outsider).acceptOwnership()).wait();
  assert.equal(await factory.owner(), await outsider.getAddress());
});

test('faucet grants exactly 1000 native coins once per approved address', async () => {
  const address = await recipient.getAddress();
  const beforeRecipient = await balance(address), beforeFaucet = await balance(await faucet.getAddress());
  await (await faucet.grant(address)).wait();
  assert.equal(await balance(address) - beforeRecipient, parseEther('1000'));
  assert.equal(beforeFaucet - await balance(await faucet.getAddress()), parseEther('1000'));
  assert.equal(await faucet.claimed(address), true);
  await reverts(() => faucet.grant(address));
  assert.equal(await balance(address) - beforeRecipient, parseEther('1000'));
});

test('faucet rejects unauthorized grants and failed transfers do not consume eligibility', async () => {
  const address = await recipient.getAddress();
  await reverts(() => faucet.connect(outsider).grant(address));
  await reverts(() => faucet.grant(ZeroAddress));
  const reject = await deploy('RejectNative');
  const beforeFaucet = await balance(await faucet.getAddress());
  await reverts(async () => faucet.grant(await reject.getAddress()));
  assert.equal(await faucet.claimed(await reject.getAddress()), false);
  assert.equal(await balance(await faucet.getAddress()), beforeFaucet);
});

test('an unfunded faucet cannot invent balances, and only owner can withdraw reserve', async () => {
  await reverts(async () => faucet.connect(outsider).withdraw(await outsider.getAddress(), 1n));
  await (await faucet.withdraw(await owner.getAddress(), await balance(await faucet.getAddress()))).wait();
  await reverts(async () => faucet.grant(await recipient.getAddress()));
  assert.equal(await faucet.claimed(await recipient.getAddress()), false);
  assert.equal(await balance(await faucet.getAddress()), 0n);
});

test('a fixed 21,000 gas transfer cannot pay an invoice and returns the payment amount', async () => {
  const { invoice, address } = await issue('plain-transfer-gas');
  const payerBefore = await balance(await payer.getAddress());
  const failedReceipt = await minedRevert(() => payer.sendTransaction({ to: address, value: fee, gasLimit: 21_000n }));
  assert.equal(payerBefore - await balance(await payer.getAddress()), failedReceipt.fee);
  assert.equal(await invoice.paid(), false);
  assert.equal(await invoice.token(), ZeroAddress);
  assert.equal(await balance(address), 0n);
  await (await payer.sendTransaction({ to: address, value: fee })).wait();
  assert.equal(await invoice.paid(), true);
});

test('explicit pay() supports contract-wallet tooling and zero-fee quotes remain single use', async () => {
  await (await factory.setCreationFee(0)).wait();
  const { invoice } = await issue('zero-fee');
  assert.equal(await invoice.quotedFee(), 0n);
  await (await invoice.pay()).wait();
  assert.equal(await invoice.paid(), true);
  assert.equal(await factory.tokenCount(), 1n);
  await reverts(() => invoice.pay());
});

test('deployment and operator updates reject zero addresses and missing factory code', async () => {
  await reverts(async () => deploy('MemeFactory', [ZeroAddress, await treasury.getAddress(), fee]));
  await reverts(async () => deploy('MemeFactory', [await owner.getAddress(), ZeroAddress, fee]));
  await reverts(async () => deploy('InvoiceFactory', [await owner.getAddress(), ZeroAddress, await factory.getAddress()]));
  await reverts(async () => deploy('InvoiceFactory', [await owner.getAddress(), await operator.getAddress(), await outsider.getAddress()]));
  await reverts(() => invoices.setOperator(ZeroAddress));
  await reverts(() => deploy('StarterFaucet', [ZeroAddress]));
  await reverts(() => faucet.withdraw(ZeroAddress, 1n));
});

test('a new unfunded address receives 1000 coins, pays its invoice, then uses standard ERC20 transfer and approval', async () => {
  // Ephemeral local test account. Its private key is never persisted or printed.
  const newcomer = Wallet.createRandom().connect(provider);
  const address = newcomer.address;
  assert.equal(await balance(address), 0n);
  assert.equal(await provider.getTransactionCount(address), 0);
  await (await faucet.grant(address)).wait();
  assert.equal(await balance(address), parseEther('1000'));

  const launch = await issue('newcomer', { recipient: address, name: 'Fresh Cat', symbol: 'FRESH', supply: 123_456_789n });
  const treasuryBefore = await balance(await treasury.getAddress());
  const payment = await (await newcomer.sendTransaction({ to: launch.address, value: fee })).wait();
  assert.equal(await balance(address), parseEther('1000') - fee - payment.fee);
  assert.equal(await balance(await treasury.getAddress()) - treasuryBefore, fee);
  const token = new Contract(await launch.invoice.token(), artifacts.MemeToken.abi, newcomer);
  assert.equal(await token.totalSupply(), 123_456_789n * 10n ** 18n);
  assert.equal(await token.balanceOf(address), await token.totalSupply());

  const recipientAddress = await recipient.getAddress();
  await (await token.transfer(recipientAddress, parseEther('10'))).wait();
  assert.equal(await token.balanceOf(recipientAddress), parseEther('10'));
  await (await token.approve(await outsider.getAddress(), parseEther('7'))).wait();
  await (await token.connect(outsider).transferFrom(address, recipientAddress, parseEther('7'))).wait();
  assert.equal(await token.balanceOf(recipientAddress), parseEther('17'));
  assert.equal(await token.allowance(address, await outsider.getAddress()), 0n);
  await reverts(() => token.connect(outsider).transferFrom(address, recipientAddress, 1n));
  assert.equal(await token.totalSupply(), 123_456_789n * 10n ** 18n);
  assert.equal(await faucet.claimed(address), true);
});
