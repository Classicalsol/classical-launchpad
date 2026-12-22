/* Browser behavior tests. Payment fixtures below test UI safeguards only;
   they do not stand in for the independent real-EVM integration suite. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const output = path.join(root, '.local');
fs.mkdirSync(output, { recursive: true });
const port = 4500 + process.pid % 1000;
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', ENV_FILE: path.join(output, 'ui-no-config.env') };
for (const key of ['RPC_URL', 'CHAIN_ID', 'CHAIN_GENESIS_HASH', 'TOKEN_FACTORY_ADDRESS', 'INVOICE_FACTORY_ADDRESS', 'TREASURY_ADDRESS', 'CHAIN_ADMIN_ADDRESS', 'INVOICE_OPERATOR_ADDRESS', 'TOKEN_FACTORY_CODE_HASH', 'INVOICE_FACTORY_CODE_HASH', 'LAUNCHES_ENABLED', 'OPERATOR_PRIVATE_KEY']) delete env[key];
const server = spawn(process.execPath, ['scripts/dev-server.cjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let browser;
let checks = 0;
let errors = [];
const passed = label => { checks += 1; console.log(`ok ${checks} - ${label}`); };
const recipient = '0x' + '1'.repeat(40);

async function start() {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('UI server did not start.')), 10000);
    server.once('error', reject);
    server.stdout.on('data', data => { if (String(data).includes('development site:')) { clearTimeout(timer); resolve(); } });
    server.stderr.on('data', data => { if (String(data).includes('EADDRINUSE')) { clearTimeout(timer); reject(new Error(String(data))); } });
    server.once('exit', code => { if (code) reject(new Error(`UI server exited ${code}`)); });
  });
  const options = { headless: true };
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) options.executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  else {
    try { const module = require('@sparticuz/chromium'); const lambda = module.default || module; options.executablePath = await lambda.executablePath(); options.args = lambda.args; }
    catch { /* Use Playwright's installed browser in normal development. */ }
  }
  browser = await chromium.launch(options);
}
async function context(options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true, ...options });
  await ctx.addInitScript(() => {
    window.__walletAccess = 0;
    for (const name of ['ethereum', 'web3', 'solana', 'walletConnect', 'bitcoin']) Object.defineProperty(window, name, { configurable: true, get() { window.__walletAccess += 1; throw new Error(`Unexpected wallet provider access: ${name}`); } });
  });
  const page = await ctx.newPage(); page.on('pageerror', error => errors.push(error.message));
  return { ctx, page };
}
async function route(page, name) { await page.goto(`${base}/#${name}`); await page.locator(`#view-${name}`).waitFor({ state: 'visible' }); }
async function fillToken(page, name = 'Fixture Meme', symbol = 'FIX') {
  await page.locator('#token-name').fill(name); await page.locator('#token-symbol').fill(symbol);
  await page.locator('#token-supply').fill('1000'); await page.locator('#token-recipient').fill(recipient);
}
async function assertNoWallet(page) { assert.equal(await page.evaluate(() => window.__walletAccess), 0); }

async function actualUnconfiguredTests() {
  const { ctx, page } = await context();
  const state = await (await ctx.request.get(`${base}/api/network`)).json();
  assert.equal(state.status, 'not_configured'); assert.equal(state.launchEnabled, false); assert.equal(state.faucetEnabled, false);
  passed('actual unconfigured API reports no launch or claim availability');
  for (const width of [1440, 390, 320, 768]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1050 });
    for (const name of ['explore', 'create', 'faucet', 'network']) {
      await route(page, name); await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: innerWidth, main: document.querySelector('main').scrollWidth, mainWidth: document.querySelector('main').clientWidth }));
      if (overflow.document > overflow.viewport + 1) console.log(await page.evaluate(() => [...document.querySelectorAll('main *')].filter(el => { const r=el.getBoundingClientRect(); return r.width>0 && r.right>innerWidth+1; }).map(el=>({tag:el.tagName,class:el.className,id:el.id,right:Math.round(el.getBoundingClientRect().right),width:Math.round(el.getBoundingClientRect().width)})).slice(0,20)));
      assert.ok(overflow.document <= overflow.viewport + 1, `${name} at ${width}px overflows: ${JSON.stringify(overflow)}`);
      assert.ok(overflow.main <= overflow.mainWidth + 1, `${name} main at ${width}px overflows: ${JSON.stringify(overflow)}`);
      if ([1440, 390].includes(width) && ['explore', 'create'].includes(name)) await page.screenshot({ path: path.join(output, `ui-${name}-${width}.png`), fullPage: true });
    }
    passed(`all four routes fit ${width}px without horizontal overflow`);
  }
  await page.setViewportSize({ width: 1440, height: 1050 }); await route(page, 'explore');
  await page.getByRole('button', { name: 'Start a Moon Cat token draft' }).click();
  await page.locator('#view-create').waitFor({ state: 'visible' }); assert.equal(await page.locator('#token-name').inputValue(), 'Moon Cat');
  await page.locator('#token-name').fill('Pixel Pizza'); await page.locator('#token-symbol').fill('pizza');
  await page.locator('[data-supply="1000000"]').click();
  assert.equal(await page.locator('#preview-name').textContent(), 'Pixel Pizza'); assert.equal(await page.locator('#preview-ticker').textContent(), '$PIZZA'); assert.equal(await page.locator('#preview-supply').textContent(), '1,000,000');
  passed('starter idea populates the editor and live name, ticker, and supply react');
  await page.locator('#token-recipient').fill('not-an-address'); await page.getByRole('button', { name: 'Review token', exact: true }).click();
  assert.match(await page.locator('#form-error').textContent(), /valid, nonzero/); assert.equal(await page.locator('#token-recipient').getAttribute('aria-invalid'), 'true'); assert.equal(await page.locator('#review-dialog').isVisible(), false);
  passed('invalid recipient blocks review and exposes an accessible field error');
  await page.locator('#token-recipient').fill(recipient); await page.getByRole('button', { name: 'Review token', exact: true }).click();
  await page.locator('#review-dialog').waitFor({ state: 'visible' }); assert.equal(await page.locator('#request-payment').isDisabled(), true); assert.match(await page.locator('#review-notice').textContent(), /No payment is due/);
  passed('actual unconfigured service permits review and blocks payment');
  await page.locator('#review-save').click(); await route(page, 'explore'); await page.reload();
  await page.getByRole('button', { name: 'Edit Pixel Pizza', exact: true }).click();
  assert.equal(await page.locator('#token-name').inputValue(), 'Pixel Pizza'); assert.equal(await page.locator('#token-recipient').inputValue(), recipient);
  passed('saved drafts survive reload and restore editable metadata');
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; const x = c.getContext('2d'); x.fillStyle = '#ef7448'; x.fillRect(0, 0, 8, 8); return c.toDataURL('image/png').split(',')[1]; });
  await page.locator('#token-image').setInputFiles({ name: 'test-art.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('#live-token-art img').waitFor(); assert.match(await page.locator('#live-token-art img').getAttribute('src'), /^data:image\/jpeg;base64,/);
  await page.locator('#save-draft').click();
  passed('PNG artwork is decoded, locally previewed, resized, and saved');
  await route(page, 'explore'); const downloadReady = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export Pixel Pizza', exact: true }).click(); const download = await downloadReady;
  assert.equal(download.suggestedFilename(), 'pizza-draft.json'); await download.saveAs(path.join(output, 'ui-export-draft.json'));
  const exported = JSON.parse(fs.readFileSync(path.join(output, 'ui-export-draft.json'), 'utf8')); assert.equal(exported.type, 'local-token-draft'); assert.equal(exported.recipient, recipient); assert.match(exported.artwork, /^data:image\/jpeg/);
  passed('draft export contains the actual metadata and local artwork');
  await page.getByRole('button', { name: 'Delete Pixel Pizza', exact: true }).click(); await page.locator('#confirm-delete').click(); assert.equal(await page.locator('#draft-count').textContent(), '0');
  await page.reload(); assert.equal(await page.locator('#draft-count').textContent(), '0');
  passed('confirmed draft deletion persists across reload');
  await route(page, 'faucet'); await page.locator('#faucet-recipient').fill(recipient);
  const requestReady = page.waitForRequest(request => request.url().includes('/api/faucet?address=') && request.method() === 'GET'); await page.locator('#claim-button').click(); await requestReady;
  await page.waitForFunction(() => document.querySelector('#faucet-status').dataset.checked === 'true'); assert.match(await page.locator('#faucet-status').textContent(), /not available yet/); assert.match(await page.locator('#faucet-status').textContent(), /No coins were sent/);
  passed('starter status uses the actual read-only API and honestly reports unavailable claims');
  await assertNoWallet(page); passed('actual routes and creator actions never access an injected wallet provider');
  await ctx.close();
}

const invoiceAddress = '0x' + '4'.repeat(40), tokenAddress = '0x' + '5'.repeat(40), orderId = '0x' + 'a'.repeat(64);
const networkFixture = { status: 'online', chain: { name: 'Bitcoin MemeChain', symbol: 'BMC', chainId: 17777, rpcUrl: 'https://rpc.example.test', explorerUrl: null }, blockNumber: 99, launchEnabled: true, faucetEnabled: false, starterGrant: '1000', launchFee: '0.0', treasury: '0x' + '2'.repeat(40), factory: '0x' + '3'.repeat(40), challenge: { provider: 'turnstile', siteKey: 'fixture-site-key' }, reason: 'Explicit UI fixture; not a live network.' };
const invoiceFixture = { status: 'awaiting_payment', invoiceAddress, amount: '0.0', chainId: 17777, recipient, orderId, expiresAt: Math.floor(Date.now() / 1000) + 3600, tokenAddress: null, confirmations: 0, requiredConfirmations: 3, name: 'Fixture Meme', symbol: 'FIX', supply: '1000' };

async function fixtureCase(label, invoice, assertion, options = {}) {
  const { ctx, page } = await context(); let payload;
  const reply = data => ({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  await page.route('**/api/network', route => route.fulfill(reply(networkFixture)));
  await page.route('**/api/tokens', route => route.fulfill(reply({ status: 'online', tokens: [], total: '0' })));
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: "window.turnstile={render:function(target,options){window.fixtureVerification=options;setTimeout(function(){options.callback('fixture-captcha-token')},0);return 'fixture-widget';},reset:function(){},remove:function(){}};" }));
  await page.route('**/api/launch', async route => { payload = route.request().postDataJSON(); await route.fulfill({ status: options.pending ? 202 : 201, contentType: 'application/json', body: JSON.stringify(options.pending ? { status: 'pending', orderId } : invoiceFixture) }); });
  await page.route('**/api/invoice?*', route => route.fulfill(options.unavailable ? { status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Fixture verification failure.' }) } : reply(invoice)));
  await route(page, 'create'); await fillToken(page); await page.getByRole('button', { name: 'Review token', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#request-payment').disabled); await page.locator('#request-payment').click();
  await page.locator('#payment-dialog').waitFor({ state: 'visible' }); await assertion(page);
  assert.equal(payload.captchaToken, 'fixture-captcha-token'); assert.match(payload.idempotencyKey, /^[0-9a-f-]{36}$/); assert.equal(payload.recipient, recipient); await assertNoWallet(page);
  passed(`explicit UI fixture: ${label}`); await ctx.close();
}
async function fixtureTests() {
  await fixtureCase('pending order resolves to a verified zero-fee contract transfer', invoiceFixture, async page => {
    await page.getByText('Your unique payment address', { exact: true }).waitFor(); assert.equal(await page.locator('#payment-content code').textContent(), invoiceAddress);
    assert.match(await page.locator('.payment-caption').textContent(), /zero-BMC contract transfer/); assert.match(await page.locator('.payment-warning').textContent(), /estimate gas.*21,000/);
  }, { pending: true });
  for (const [name, change] of [['chain ID', { chainId: 1 }], ['token name', { name: 'Different Token' }], ['token ticker', { symbol: 'BAD' }], ['token supply', { supply: '9999' }], ['saved invoice address', { invoiceAddress: '0x' + '6'.repeat(40) }]]) {
    await fixtureCase(`mismatched ${name} hides every payment destination`, { ...invoiceFixture, ...change }, async page => {
      await page.getByText('Payment verification is unavailable', { exact: true }).waitFor(); assert.equal(await page.locator('#payment-content code').count(), 0); assert.equal(await page.getByRole('button', { name: 'Copy payment address', exact: true }).count(), 0);
    });
  }
  await fixtureCase('failed latest verification hides an unpaid destination', invoiceFixture, async page => {
    await page.getByText('Payment verification is unavailable', { exact: true }).waitFor(); assert.equal(await page.locator('#payment-content code').count(), 0);
  }, { unavailable: true });
  await fixtureCase('underconfirmed complete response remains confirming', { ...invoiceFixture, status: 'complete', tokenAddress, confirmations: 1 }, async page => {
    await page.getByText('Payment detected. Confirming your token…', { exact: true }).waitFor(); assert.equal(await page.getByText('Your token is confirmed onchain.', { exact: true }).count(), 0); assert.equal(await page.locator('#payment-content code').count(), 0);
  });
  await fixtureCase('final token appears only after all required confirmations', { ...invoiceFixture, status: 'complete', tokenAddress, confirmations: 3 }, async page => {
    await page.getByText('Your token is confirmed onchain.', { exact: true }).waitFor(); assert.equal(await page.locator('#payment-content code').textContent(), tokenAddress); assert.match(await page.locator('.payment-confirmations').textContent(), /3 of 3/);
  });
}

(async () => {
  try {
    await start(); await actualUnconfiguredTests(); await fixtureTests(); assert.deepEqual(errors, []); passed('no uncaught browser errors across actual and fixture cases');
    console.log(`PASS: ${checks} UI checks. Payment fixtures are separate from actual-EVM verification.`);
  } catch (error) { console.error(error.stack || error); process.exitCode = 1; }
  finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
})();
