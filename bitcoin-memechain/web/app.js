'use strict';

/* Bitcoin MemeChain creator workspace. The browser never requests a wallet provider. */
(() => {
  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  const DRAFT_KEY = 'memechain:drafts:v2';
  const ORDER_KEY = 'memechain:order:v1';
  const STORAGE_LIMIT = 20;
  const addressPattern = /^0x[0-9a-fA-F]{40}$/;
  const orderPattern = /^0x[0-9a-fA-F]{64}$/;
  const routes = { explore: 'Explore', create: 'Create a token', faucet: 'Starter coins', network: 'The network' };
  const templates = [
    { id: 'cat', name: 'Moon Cat', symbol: 'MCAT', color: '#e6e2f0', art: '<path d="M27 39 25 12l23 16h25l23-16-3 28v37c0 11-16 20-33 20S27 88 27 77Z" fill="#9c8bad" stroke="#655a72" stroke-width="2.5"/><path d="m32 21 4 20 11-10M88 21l-4 20-11-10" fill="#e9b7ac"/><ellipse cx="60" cy="69" rx="26" ry="20" fill="#b7a9c5"/><path d="M39 52h9m24 0h9" stroke="#4d4657" stroke-width="5" stroke-linecap="round"/><path d="m56 65 4 4 4-4M60 69v7m-8-2q8 8 16 0" fill="none" stroke="#4d4657" stroke-width="2.5" stroke-linecap="round"/><path d="m20 64 21 3M18 74l23-2m60-8-21 3m23 7-23-2" stroke="#655a72" stroke-width="2" stroke-linecap="round"/><path d="m104 12 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fff9ea"/>' },
    { id: 'dog', name: 'Very Good Dog', symbol: 'GOOD', color: '#ede7cb', art: '<path d="M35 29C18 21 11 35 16 58l15 11M85 29c17-8 24 6 19 29L89 69" fill="#aa7951" stroke="#76583c" stroke-width="2.5"/><path d="M29 40c0-15 15-23 31-23s31 8 31 23l-2 38c-1 15-15 22-29 22S32 93 31 78Z" fill="#c4a270" stroke="#806345" stroke-width="2.5"/><path d="M54 20v39h13V20" fill="#e3d4ac"/><path d="M39 52h9m24 0h9" stroke="#503f2e" stroke-width="5" stroke-linecap="round"/><ellipse cx="60" cy="75" rx="22" ry="17" fill="#e5d6ad"/><path d="M53 66h14l-7 9Z" fill="#4b3d2d"/><path d="M60 73v7m-8-2q8 8 16 0" stroke="#69543a" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M57 83v8q4 6 7 0v-8" fill="#d6a092"/><path d="m106 20 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fffaf0"/>' },
    { id: 'frog', name: 'Frog Department', symbol: 'FROG', color: '#dbe6c5', art: '<path d="M22 55c0-12 7-19 16-23 0-14 7-22 16-22 11 0 16 9 18 16 14-8 30-3 30 14 0 9-5 16-10 18 5 6 6 11 6 17 0 16-16 24-37 24S22 91 22 76Z" fill="#8ba66b" stroke="#576c47" stroke-width="2.5"/><circle cx="51" cy="31" r="10" fill="#edf0cf"/><circle cx="84" cy="42" r="10" fill="#edf0cf"/><circle cx="54" cy="33" r="4" fill="#3d4e36"/><circle cx="83" cy="44" r="4" fill="#3d4e36"/><ellipse cx="59" cy="78" rx="27" ry="15" fill="#a9bd89"/><path d="M35 63q26 23 51 4" fill="none" stroke="#465b39" stroke-width="3" stroke-linecap="round"/><path d="M29 58h9m47 1h9" stroke="#c5a587" stroke-width="5" stroke-linecap="round"/><path d="m15 19 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fffcee"/>' },
    { id: 'rock', name: 'Rock Solid', symbol: 'ROCK', color: '#ecd9cb', art: '<path d="m29 32 34-15 28 19 13 44-25 18-50-8-15-29Z" fill="#b29e8e" stroke="#75675e" stroke-width="2.5" stroke-linejoin="round"/><path d="m29 32 24 12L63 17M53 44l30 9 8-17M83 53l-4 45M53 44 29 90M83 53l21 27" stroke="#9a8677" stroke-width="2" fill="none"/><path d="M41 61h7m24 3h7" stroke="#544c45" stroke-width="5" stroke-linecap="round"/><path d="M51 76q9 7 17 1" fill="none" stroke="#544c45" stroke-width="2.5" stroke-linecap="round"/><path d="m106 15 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="#fff9ec"/>' }
  ];
  let drafts = loadDrafts();
  let activeDraftId = null;
  let artwork = null;
  let activeTemplate = null;
  let review = null;
  let network = null;
  let networkLoading = false;
  let captchaToken = '';
  let challengeWidget = null;
  let challengeLoading = null;
  let checkoutBusy = false;
  let checkoutOrder = loadOrder();
  let paymentPoll = null;
  let lastPayment = null;
  let pendingDelete = null;
  let toastTimer = null;
  let imageGeneration = 0;

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`); svg.append(use); return svg;
  }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function validAddress(value) { return typeof value === 'string' && addressPattern.test(value) && !/^0x0{40}$/i.test(value); }
  function safeUrl(value) {
    try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; }
    catch { return null; }
  }
  function validImage(value) { return typeof value === 'string' && value.length < 420000 && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(value); }
  function number(value) { try { return BigInt(value).toLocaleString('en-US'); } catch { return '—'; } }
  function shortAddress(value) { return typeof value === 'string' && value.length > 16 ? `${value.slice(0, 7)}…${value.slice(-5)}` : value; }
  function templateById(id) { return templates.find(item => item.id === id); }
  function templateArt(id) {
    const template = templateById(id);
    if (!template) return null;
    const holder = document.createElement('div');
    holder.innerHTML = `<svg viewBox="0 0 120 110" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${template.art}</svg>`;
    return holder.firstElementChild;
  }
  function paintArt(target, data, alt = 'Your token artwork') {
    target.replaceChildren(); target.style.background = '';
    if (validImage(data.artwork)) {
      const img = new Image(); img.src = data.artwork; img.alt = alt; target.append(img);
    } else if (templateById(data.template)) {
      target.style.background = templateById(data.template).color;
      target.append(templateArt(data.template));
    } else {
      const initial = (data.name || '?').trim().slice(0, 1).toLocaleUpperCase();
      target.append(el('span', 'token-initial', initial || '?'));
    }
  }
  function toast(message) {
    const target = $('#toast'); target.textContent = message; target.classList.add('visible');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => target.classList.remove('visible'), 4200);
  }
  async function copyText(text, label) {
    try { await navigator.clipboard.writeText(text); toast(`${label} copied.`); }
    catch { toast('Copy is unavailable in this browser. Select the text to copy it.'); }
  }
  function readStorage(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
  function loadDrafts() {
    const data = readStorage(DRAFT_KEY);
    if (!Array.isArray(data)) return [];
    return data.slice(0, STORAGE_LIMIT).filter(item => item && typeof item.id === 'string').map(item => ({
      id: item.id.slice(0, 80), name: String(item.name || '').slice(0, 64), symbol: String(item.symbol || '').slice(0, 12),
      supply: String(item.supply || '1000000000').slice(0, 20), recipient: String(item.recipient || '').slice(0, 80),
      artwork: validImage(item.artwork) ? item.artwork : null, template: templateById(item.template) ? item.template : null,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now()
    }));
  }
  function loadOrder() {
    const order = readStorage(ORDER_KEY);
    if (!order || typeof order.key !== 'string' || typeof order.fingerprint !== 'string') return null;
    if (order.orderId && !orderPattern.test(order.orderId)) return null;
    if (order.invoiceAddress && !validAddress(order.invoiceAddress)) return null;
    return order;
  }
  function persistOrder() {
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(checkoutOrder)); } catch { /* An in-memory retry keeps the same idempotency key. */ }
    renderResume();
  }
  function formData() {
    return { name: $('#token-name').value.trim(), symbol: $('#token-symbol').value.trim().toUpperCase(), supply: $('#token-supply').value.trim(), recipient: $('#token-recipient').value.trim(), artwork, template: activeTemplate };
  }
  function setForm(data = {}) {
    $('#token-name').value = data.name || ''; $('#token-symbol').value = data.symbol || '';
    $('#token-supply').value = data.supply || '1000000000'; $('#token-recipient').value = data.recipient || '';
    artwork = validImage(data.artwork) ? data.artwork : null; activeTemplate = templateById(data.template) ? data.template : null;
    $('#token-image').value = ''; $('#image-error').textContent = ''; $('#form-error').textContent = '';
    $$('#token-form [aria-invalid]').forEach(item => item.removeAttribute('aria-invalid'));
    $('#save-draft').replaceChildren(icon('file'), document.createTextNode(activeDraftId ? 'Update draft' : 'Save draft'));
    imageGeneration += 1; updatePreview();
  }
  function resetForm() { activeDraftId = null; setForm(); }
  function updatePreview() {
    const data = formData();
    $('#preview-name').textContent = data.name || 'Your next big meme';
    $('#preview-ticker').textContent = `$${data.symbol || 'YOURCOIN'}`;
    $('#preview-supply').textContent = /^\d+$/.test(data.supply) && data.supply.length <= 16 ? number(data.supply) : '—';
    paintArt($('#live-token-art'), data);
    if (artwork || activeTemplate) paintArt($('#artwork-preview'), data);
    else { $('#artwork-preview').replaceChildren(icon('image')); $('#artwork-preview').style.background = ''; }
    $('#remove-image').hidden = !artwork && !activeTemplate;
    $$('[data-supply]').forEach(button => { const selected = button.dataset.supply === data.supply; button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected)); });
  }
  function validate(data) {
    if (!data.name) return { field: 'token-name', message: 'Give your token a name.' };
    if (/[\u0000-\u001f\u007f]/u.test(data.name)) return { field: 'token-name', message: 'Use a token name without control characters.' };
    if (new TextEncoder().encode(data.name).length > 64) return { field: 'token-name', message: 'Use a shorter name: the onchain limit is 64 UTF-8 bytes.' };
    if (!/^[A-Z0-9]{1,12}$/.test(data.symbol)) return { field: 'token-symbol', message: 'Use 1–12 letters or numbers for the ticker.' };
    if (!/^\d{1,16}$/.test(data.supply) || BigInt(data.supply) < 1n || BigInt(data.supply) > 1000000000000000n) return { field: 'token-supply', message: 'Supply must be a whole number from 1 to 1,000,000,000,000,000.' };
    if (!validAddress(data.recipient)) return { field: 'token-recipient', message: 'Enter a valid, nonzero EVM public address: 0x followed by 40 hexadecimal characters.' };
    return null;
  }
  function saveDraft() {
    const data = formData();
    if (activeDraftId && !drafts.some(item => item.id === activeDraftId)) activeDraftId = null;
    if (!data.name) { $('#form-error').textContent = 'Name your idea before saving a draft.'; $('#token-name').setAttribute('aria-invalid', 'true'); $('#token-name').focus(); return false; }
    if (!activeDraftId && drafts.length >= STORAGE_LIMIT) { toast('You have 20 saved drafts. Delete one to make room.'); return false; }
    const id = activeDraftId || crypto.randomUUID();
    const entry = { ...data, id, updatedAt: Date.now() };
    const updated = [entry, ...drafts.filter(item => item.id !== id)];
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(updated)); }
    catch { toast('This browser could not save the draft. Free device storage or enable local storage.'); return false; }
    drafts = updated; activeDraftId = id;
    $('#save-draft').replaceChildren(icon('file'), document.createTextNode('Update draft'));
    $('#form-error').textContent = ''; renderDrafts(); toast('Draft saved on this device.'); return true;
  }
  function exportDraft(draft) {
    const data = { project: 'Bitcoin MemeChain', type: 'local-token-draft', name: draft.name, symbol: draft.symbol, supply: draft.supply, recipient: draft.recipient, artwork: draft.artwork, template: draft.template, savedAt: new Date(draft.updatedAt).toISOString(), note: 'This is an unpublished local draft, not an onchain token.' };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `${(draft.symbol || 'memechain').replace(/[^A-Z0-9]/gi, '').toLowerCase() || 'memechain'}-draft.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Draft exported as JSON.');
  }
  function renderDrafts() {
    $('#draft-count').textContent = String(drafts.length);
    const target = $('#draft-list'), search = $('#idea-search').value.trim().toLowerCase(); target.replaceChildren();
    const visible = drafts.filter(draft => `${draft.name} ${draft.symbol}`.toLowerCase().includes(search));
    if (!visible.length) {
      const empty = el('div', 'empty-drafts'); const art = el('div', 'empty-drafts-icon'); art.append(icon('file'));
      empty.append(art, el('h3', '', drafts.length ? 'No matching drafts' : 'Your next idea belongs here.'), el('p', '', drafts.length ? 'Try another name or ticker.' : 'Create a token draft and come back to it whenever inspiration hits.'));
      if (!drafts.length) { const link = el('a', 'text-button', 'Create your first draft'); link.href = '#create'; link.append(icon('arrow')); empty.append(link); }
      target.append(empty); return;
    }
    visible.forEach(draft => {
      const row = el('div', 'draft-row'), thumb = el('div', 'draft-thumb'), info = el('div', 'draft-row-info'), actions = el('div', 'draft-actions');
      paintArt(thumb, draft, `${draft.name} artwork`);
      info.append(el('strong', '', draft.name), el('small', '', `$${draft.symbol || 'UNTITLED'} · Local draft · ${new Date(draft.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`));
      const edit = el('button', 'icon-button'); edit.type = 'button'; edit.setAttribute('aria-label', `Edit ${draft.name}`); edit.title = 'Edit draft'; edit.append(icon('arrow-up'));
      edit.addEventListener('click', () => { activeDraftId = draft.id; setForm(draft); go('create'); toast(`Editing ${draft.name}.`); });
      const download = el('button', 'icon-button'); download.type = 'button'; download.setAttribute('aria-label', `Export ${draft.name}`); download.title = 'Export draft'; download.append(icon('download')); download.addEventListener('click', () => exportDraft(draft));
      const remove = el('button', 'icon-button'); remove.type = 'button'; remove.setAttribute('aria-label', `Delete ${draft.name}`); remove.title = 'Delete draft'; remove.append(icon('trash')); remove.addEventListener('click', () => { pendingDelete = draft.id; $('#delete-dialog').showModal(); });
      actions.append(edit, download, remove); row.append(thumb, info, actions); target.append(row);
    });
  }
  function renderIdeas() {
    const search = $('#idea-search').value.trim().toLowerCase(), target = $('#ideas-grid'); target.replaceChildren();
    const visible = templates.filter(item => `${item.name} ${item.symbol}`.toLowerCase().includes(search));
    $('#empty-ideas').hidden = visible.length > 0;
    visible.forEach(template => {
      const button = el('button', `idea-card ${template.id}`); button.type = 'button'; button.setAttribute('aria-label', `Start a ${template.name} token draft`);
      const art = el('div', 'idea-art'); art.append(el('span', 'idea-tag', 'STARTER IDEA'), templateArt(template.id));
      const info = el('div', 'idea-info'), copy = el('div'); copy.append(el('strong', '', template.name), el('small', '', `$${template.symbol}`));
      const arrow = el('span', 'idea-arrow'); arrow.append(icon('arrow-up')); info.append(copy, arrow); button.append(art, info);
      button.addEventListener('click', () => { activeDraftId = null; setForm({ name: template.name, symbol: template.symbol, template: template.id }); go('create'); }); target.append(button);
    });
  }
  function go(route) { if (location.hash === `#${route}`) routeView(true); else location.hash = route; }
  function routeView(focus = false) {
    const requested = location.hash.slice(1), route = Object.hasOwn(routes, requested) ? requested : 'explore';
    if (requested === 'main') { $('#main').focus(); return; }
    $$('.page-view').forEach(view => { view.hidden = view.dataset.view !== route; });
    $$('[data-route]').forEach(link => { const active = link.dataset.route === route; link.classList.toggle('active', active); if (active) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
    $('#route-label').textContent = routes[route]; document.title = `${routes[route]} · Bitcoin MemeChain`;
    window.scrollTo({ top: 0, behavior: 'instant' }); if (focus) $('#main').focus({ preventScroll: true });
  }
  async function readJson(url, options = {}) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), options.timeout || 15000);
    try {
      const response = await fetch(url, { cache: 'no-store', ...options, signal: controller.signal, headers: { Accept: 'application/json', ...(options.headers || {}) } });
      const type = response.headers.get('content-type') || '';
      if (!type.includes('application/json')) throw new Error('The network service is unavailable. Please try again.');
      const data = await response.json();
      if (!response.ok) { const error = new Error(typeof data.error === 'string' ? data.error : typeof data.reason === 'string' ? data.reason : 'The request could not be completed.'); error.status = response.status; throw error; }
      return data;
    } catch (error) { if (error.name === 'AbortError') throw new Error('The network service took too long to respond. Please try again.'); throw error; }
    finally { clearTimeout(timeout); }
  }
  function isLaunchReady() {
    return network?.status === 'online' && network.launchEnabled === true && Number.isSafeInteger(network.chain?.chainId) && network.chain.chainId > 0 && validAddress(network.treasury) && validAddress(network.factory) && /^\d+(\.\d+)?$/.test(String(network.launchFee)) && Number.isFinite(Number(network.launchFee)) && Number(network.launchFee) >= 0 && typeof network.challenge?.siteKey === 'string' && network.challenge.siteKey.length > 0;
  }
  async function refreshNetwork() {
    if (networkLoading) return;
    networkLoading = true; $('#refresh-network').disabled = true; $('#refresh-network').classList.add('is-loading');
    try {
      const data = await readJson('/api/network', { timeout: 10000 });
      if (!data || !['not_configured', 'online', 'unreachable', 'mismatch'].includes(data.status) || !data.chain) throw new Error('The status service returned an incomplete response.');
      network = data;
    } catch (error) {
      network = { status: 'unreachable', chain: { name: 'Bitcoin MemeChain', symbol: 'BMC', chainId: null, rpcUrl: null, explorerUrl: null }, launchEnabled: false, faucetEnabled: false, reason: error.message, starterGrant: '1000' };
    } finally { networkLoading = false; $('#refresh-network').disabled = false; $('#refresh-network').classList.remove('is-loading'); renderNetwork(); }
    if (network.status === 'online') fetchTokens();
    else $('#live-tokens-section')?.remove();
  }
  function networkLabel() {
    if (!network) return 'Checking network';
    return ({ online: 'Network online', not_configured: 'In development', unreachable: 'Network unavailable', mismatch: 'Verification needed' })[network.status] || 'Unavailable';
  }
  function renderNetwork() {
    const online = network.status === 'online', ready = isLaunchReady();
    $$('[data-network-label]').forEach(node => { node.textContent = networkLabel(); });
    $$('[data-network-dot]').forEach(node => { node.classList.toggle('online', online); node.classList.toggle('error', ['unreachable', 'mismatch'].includes(network.status)); });
    $('#network-title').textContent = ({ online: 'The chain is online.', not_configured: 'The next chapter is building.', unreachable: 'Connection unavailable.', mismatch: 'Configuration needs review.' })[network.status];
    $('#network-reason').textContent = typeof network.reason === 'string' ? network.reason : online ? 'The RPC endpoint and deployed contracts have been verified.' : 'Network configuration is not available.';
    $('#network-checked').textContent = `Last checked ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
    $('#checkout-availability').textContent = ready ? 'Available' : 'Not available'; $('#checkout-availability').classList.toggle('available', ready);
    $('#faucet-availability').textContent = network.faucetEnabled === true && online ? 'Available' : 'Not available'; $('#faucet-availability').classList.toggle('available', network.faucetEnabled === true && online);
    $('#network-height').textContent = online && Number.isSafeInteger(network.blockNumber) ? number(network.blockNumber) : '—';
    $('#create-network-note').textContent = ready ? `Live checkout is available. The launch fee is ${network.launchFee} BMC, plus your transfer's network gas fee.` : 'Live checkout opens when the network is ready. You can create and save your draft now.';
    $('.hero-footnote').textContent = ready ? `Launch checkout is open · ${network.launchFee} BMC per token` : 'Create your draft now. Live launches open with the network.';
    const chain = network.chain || {}, details = $('#network-details'); details.replaceChildren();
    const rows = [['Network name', 'Bitcoin MemeChain'], ['Native currency', 'BMC'], ['Chain ID', online && Number.isSafeInteger(chain.chainId) ? String(chain.chainId) : null], ['RPC endpoint', online ? safeUrl(chain.rpcUrl) : null], ['Block explorer', online ? safeUrl(chain.explorerUrl) : null], ['Token factory', online && validAddress(network.factory) ? network.factory : null], ['Treasury', online && validAddress(network.treasury) ? network.treasury : null], ['Launch fee', ready ? `${network.launchFee} BMC` : null]];
    rows.forEach(([label, value]) => {
      const row = el('div'), term = el('dt', '', label), description = el('dd', value ? ['Token factory', 'Treasury', 'RPC endpoint', 'Chain ID'].includes(label) ? 'monospace' : '' : 'unconfigured', value || 'Not configured');
      if (label === 'Block explorer' && value) { const link = el('a', '', value); link.href = value; link.target = '_blank'; link.rel = 'noopener noreferrer'; description.replaceChildren(link); }
      row.append(term, description); details.append(row);
    });
    $('#copy-network').disabled = !online || !Number.isSafeInteger(chain.chainId) || !safeUrl(chain.rpcUrl);
    const faucetReady = online && network.faucetEnabled === true;
    $('#claim-button').disabled = false;
    $('#claim-button').replaceChildren(document.createTextNode('Check starter status'), icon('arrow'));
    if (!$('#faucet-status').dataset.checked) $('#faucet-status').textContent = 'Check whether an address has received its starter allocation. This does not send or move coins.';
    if ($('#review-dialog').open) updateReviewState();
    renderResume();
  }
  function detailsRow(target, label, value, className = '') {
    const row = el('div'); row.append(el('dt', '', label), el('dd', className, value)); target.append(row);
  }
  function openReview(event) {
    event.preventDefault(); const data = formData();
    $$('#token-form [aria-invalid]').forEach(item => item.removeAttribute('aria-invalid'));
    const invalid = validate(data);
    if (invalid) { $('#form-error').textContent = invalid.message; const field = $(`#${invalid.field}`); field.setAttribute('aria-invalid', 'true'); field.focus(); return; }
    $('#form-error').textContent = ''; review = { ...data, supply: String(BigInt(data.supply)) };
    $('#checkout-error').textContent = '';
    const content = $('#review-content'); content.replaceChildren();
    const identity = el('div', 'review-identity'), art = el('div', 'review-art'), title = el('div'); paintArt(art, review);
    title.append(el('h3', '', review.name), el('p', '', `$${review.symbol} · Fixed supply ERC-20`)); identity.append(art, title);
    const details = el('dl', 'review-details');
    detailsRow(details, 'Total supply', number(review.supply)); detailsRow(details, 'Creator allocation', '100% to your receiving address'); detailsRow(details, 'Receiving address', review.recipient, 'address'); detailsRow(details, 'Network', 'Bitcoin MemeChain');
    const fee = el('div'); fee.append(el('dt', '', 'Launch fee'), el('dd', 'review-fee', isLaunchReady() ? `${network.launchFee} BMC + transfer gas` : 'Not available yet')); details.append(fee);
    content.append(identity, details); $('#review-dialog').showModal(); updateReviewState();
  }
  function updateReviewState() {
    const ready = isLaunchReady();
    if ($('.review-fee')) $('.review-fee').textContent = ready ? `${network.launchFee} BMC + transfer gas` : 'Not available yet';
    $('#review-notice').textContent = ready ? 'Double-check the receiving address. Once your payment is confirmed, the fixed supply is delivered to this address. Local preview artwork is not published onchain.' : 'Your idea is ready to save. Payment requests open when the network and launch service are verified. No payment is due now.';
    $('#request-payment').disabled = !ready || !captchaToken || checkoutBusy;
    $('#request-payment').textContent = checkoutBusy ? 'Creating payment request…' : !ready ? 'Checkout unavailable' : captchaToken ? 'Get payment address' : 'Verify to get payment address';
    if (ready && $('#review-dialog').open) setupChallenge();
  }
  async function setupChallenge() {
    if (challengeWidget !== null || challengeLoading || !isLaunchReady()) return;
    const target = $('#launch-challenge'); target.replaceChildren(el('p', 'payment-caption', 'Loading verification…'));
    challengeLoading = new Promise((resolve, reject) => {
      if (window.turnstile) { resolve(); return; }
      const existing = document.querySelector('script[data-turnstile]');
      if (existing) { existing.remove(); }
      const script = document.createElement('script'); script.dataset.turnstile = 'true'; script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; script.async = true;
      script.onload = resolve; script.onerror = () => reject(new Error('Verification could not load. Check your connection and reopen this review.'));
      document.head.append(script);
    });
    try {
      await challengeLoading; target.replaceChildren();
      if (!$('#review-dialog').open || !isLaunchReady()) return;
      challengeWidget = window.turnstile.render(target, {
        sitekey: network.challenge.siteKey, action: 'launch', theme: 'light', size: 'flexible',
        callback: token => { captchaToken = token; updateReviewState(); },
        'expired-callback': () => { captchaToken = ''; updateReviewState(); },
        'error-callback': () => { captchaToken = ''; $('#checkout-error').textContent = 'Verification is unavailable. Please reopen the review to try again.'; updateReviewState(); }
      });
    } catch (error) { target.replaceChildren(); $('#checkout-error').textContent = error.message; }
    finally { challengeLoading = null; }
  }
  function resetChallenge() {
    captchaToken = '';
    if (challengeWidget !== null && window.turnstile) { try { window.turnstile.remove(challengeWidget); } catch { /* Already removed. */ } }
    challengeWidget = null; $('#launch-challenge').replaceChildren();
  }
  function fingerprint(data) { return JSON.stringify([data.name, data.symbol, data.supply, data.recipient.toLowerCase(), network?.chain?.chainId]); }
  async function requestPayment() {
    if (!review || !isLaunchReady() || !captchaToken || checkoutBusy) return;
    if (validate(review)) { $('#checkout-error').textContent = 'Please review the token details again.'; return; }
    const current = fingerprint(review);
    if (!checkoutOrder || checkoutOrder.fingerprint !== current || ['complete', 'expired', 'requote_required'].includes(checkoutOrder.status)) {
      checkoutOrder = { key: crypto.randomUUID(), fingerprint: current, recipient: review.recipient, name: review.name, symbol: review.symbol, supply: review.supply, chainId: network.chain.chainId, createdAt: Date.now() }; persistOrder();
    }
    if (checkoutOrder.orderId || checkoutOrder.invoiceAddress) { $('#review-dialog').close(); showPayment(); return; }
    checkoutBusy = true; updateReviewState(); $('#checkout-error').textContent = '';
    try {
      const data = await readJson('/api/launch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: review.name, symbol: review.symbol, supply: review.supply, recipient: review.recipient, captchaToken, idempotencyKey: checkoutOrder.key }), timeout: 30000 });
      if (!data || !(orderPattern.test(data.orderId || '') || validAddress(data.invoiceAddress))) throw new Error('The service did not return a valid payment request. No payment address is available.');
      checkoutOrder.orderId = data.orderId || null; checkoutOrder.invoiceAddress = data.invoiceAddress || null; checkoutOrder.status = data.status || 'pending';
      persistOrder(); $('#review-dialog').close(); showPayment(data);
    } catch (error) {
      $('#checkout-error').textContent = `${error.message} Any retry will reuse the same request ID.`;
      captchaToken = ''; if (challengeWidget !== null && window.turnstile) { try { window.turnstile.reset(challengeWidget); } catch {} }
    } finally { checkoutBusy = false; updateReviewState(); }
  }
  function renderResume() {
    let button = $('#resume-payment');
    const resumable = checkoutOrder && (checkoutOrder.orderId || checkoutOrder.invoiceAddress);
    if (!resumable) { if (button) button.remove(); return; }
    if (!button) { button = el('button', 'button button-outline button-small'); button.id = 'resume-payment'; button.type = 'button'; button.style.marginTop = '14px'; button.addEventListener('click', () => showPayment()); $('.payment-explainer').append(button); }
    button.replaceChildren(icon('file'), document.createTextNode(checkoutOrder.status === 'complete' ? 'View your launched token' : 'View last payment request'));
  }
  function validateInvoice(data) {
    if (!data || !checkoutOrder || !['pending', 'awaiting_payment', 'confirming', 'complete', 'expired', 'requote_required'].includes(data.status)) return false;
    if (data.orderId && data.orderId !== checkoutOrder.orderId) return false;
    if (data.status === 'pending') return !data.orderId || data.orderId === checkoutOrder.orderId;
    return validAddress(data.invoiceAddress)
      && (!checkoutOrder.invoiceAddress || data.invoiceAddress.toLowerCase() === checkoutOrder.invoiceAddress.toLowerCase())
      && data.chainId === checkoutOrder.chainId
      && validAddress(data.recipient) && data.recipient.toLowerCase() === checkoutOrder.recipient.toLowerCase()
      && data.name === checkoutOrder.name && data.symbol === checkoutOrder.symbol && String(data.supply) === checkoutOrder.supply
      && /^\d+(\.\d+)?$/.test(String(data.amount)) && Number.isFinite(Number(data.amount)) && Number(data.amount) >= 0
      && Number.isSafeInteger(data.expiresAt) && (!data.orderId || data.orderId === checkoutOrder.orderId);
  }
  function showPayment(data = null) {
    clearTimeout(paymentPoll); if (!checkoutOrder) return;
    lastPayment = null; if (!$('#payment-dialog').open) $('#payment-dialog').showModal();
    if (data && validateInvoice(data)) { lastPayment = data; renderPayment(data); }
    else renderPayment({ status: 'pending' });
    pollPayment();
  }
  function paymentStatus(label, state = '', busy = false) {
    const status = el('div', `payment-state ${state}`);
    status.append(busy ? el('span', 'spinner') : icon(state === 'confirmed' ? 'check' : 'info'), el('span', '', label)); return status;
  }
  function renderPayment(data) {
    const target = $('#payment-content'); target.replaceChildren();
    if (data.status === 'pending') {
      target.append(paymentStatus('Creating your payment address', '', true), el('p', 'payment-caption', 'The network is confirming this request. Keep this page open, or return to your payment request from the creator workspace. No transfer is due yet.'));
      return;
    }
    if (['expired', 'requote_required'].includes(data.status)) {
      checkoutOrder.status = data.status; persistOrder();
      target.append(paymentStatus(data.status === 'expired' ? 'This payment request has expired.' : 'This payment request needs a new quote.'), el('p', 'payment-caption', 'Do not send coins to this request. Review your token again to create a new payment request.'));
      if (typeof data.reason === 'string') target.append(el('p', 'payment-warning', data.reason));
      const back = el('button', 'button button-dark payment-copy', 'Return to your token'); back.type = 'button'; back.addEventListener('click', () => { $('#payment-dialog').close(); go('create'); }); target.append(back); return;
    }
    const tokenAddress = data.tokenAddress || data.token;
    const required = Number(data.requiredConfirmations), confirmations = Number(data.confirmations);
    const final = (data.status === 'complete' || data.paid === true) && validAddress(tokenAddress) && Number.isSafeInteger(required) && required > 0 && Number.isSafeInteger(confirmations) && confirmations >= required;
    const detected = data.status === 'confirming' || data.status === 'complete' || data.paid === true || validAddress(tokenAddress);
    if (final) {
      checkoutOrder.status = 'complete'; persistOrder();
      target.append(paymentStatus('Your token is confirmed onchain.', 'confirmed'), el('div', 'payment-amount', `$${data.symbol || checkoutOrder.symbol}`), el('p', 'payment-caption', `${data.name || checkoutOrder.name} has been created. Its fixed supply was sent to your receiving address.`));
      const addr = el('div', 'payment-address'); addr.append(el('label', '', 'Token contract address'), el('code', '', tokenAddress));
      const copy = el('button', 'button button-outline payment-copy', 'Copy token address'); copy.type = 'button'; copy.prepend(icon('copy')); copy.addEventListener('click', () => copyText(tokenAddress, 'Token address'));
      target.append(addr, copy, el('p', 'payment-confirmations', `${confirmations} of ${required} required confirmations verified.`));
      addExplorerLink(target, tokenAddress); fetchTokens(); return;
    }
    if (detected) {
      checkoutOrder.status = 'confirming'; persistOrder();
      target.append(paymentStatus('Payment detected. Confirming your token…', '', true), el('p', 'payment-caption', 'Your payment is being verified. Do not send another payment to this address.'), el('p', 'payment-confirmations', Number.isSafeInteger(confirmations) && Number.isSafeInteger(required) ? `${confirmations} of ${required} required confirmations.` : 'Waiting for the required confirmations.'));
      return;
    }
    if (data.expiresAt * 1000 <= Date.now()) { renderPayment({ status: 'expired' }); return; }
    target.append(paymentStatus('Waiting for your BMC transfer'), el('div', 'payment-amount', `${data.amount} BMC`), el('p', 'payment-caption', Number(data.amount) === 0 ? 'Submit a zero-BMC contract transfer to this invoice on Bitcoin MemeChain. Your wallet still needs BMC for the estimated transaction gas.' : 'Send this exact amount of native BMC on Bitcoin MemeChain from your own wallet. Your wallet stays separate from this website.'));
    const address = el('div', 'payment-address'); address.append(el('label', '', 'Your unique payment address'), el('code', '', data.invoiceAddress));
    const copy = el('button', 'button button-outline payment-copy', 'Copy payment address'); copy.type = 'button'; copy.prepend(icon('copy')); copy.addEventListener('click', () => copyText(data.invoiceAddress, 'Payment address'));
    const detail = el('div', 'payment-details'); detail.append(el('span', '', `Chain ID ${data.chainId}`), el('span', '', `Expires ${new Date(data.expiresAt * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`));
    target.append(address, copy, detail, el('p', 'payment-warning', `This request creates ${checkoutOrder.name} ($${checkoutOrder.symbol}) for ${shortAddress(checkoutOrder.recipient)}. Transaction gas is additional. Let your wallet estimate gas for this contract transaction; do not use a fixed 21,000 gas limit. Send native BMC on the stated chain only. Sending BTC, an ERC-20 token, or coins on another network will not launch your token.`));
  }
  function addExplorerLink(target, address) {
    const base = safeUrl(network?.chain?.explorerUrl); if (!base) return;
    const link = el('a', 'payment-link', 'View in block explorer'); link.href = `${base.replace(/\/$/, '')}/address/${address}`; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.append(icon('arrow-up')); target.append(link);
  }
  async function pollPayment() {
    if (!$('#payment-dialog').open || !checkoutOrder) return;
    const query = checkoutOrder.orderId ? `orderId=${encodeURIComponent(checkoutOrder.orderId)}` : checkoutOrder.invoiceAddress ? `address=${encodeURIComponent(checkoutOrder.invoiceAddress)}` : null;
    if (!query) return;
    let terminal = false;
    try {
      const data = await readJson(`/api/invoice?${query}`, { timeout: 12000 });
      if (!$('#payment-dialog').open) return;
      if (!validateInvoice(data)) throw new Error('Payment details could not be verified. Do not send a transfer while verification is unavailable.');
      lastPayment = data;
      if (data.invoiceAddress) checkoutOrder.invoiceAddress = data.invoiceAddress;
      if (data.status) checkoutOrder.status = data.status === 'complete' ? 'confirming' : data.status;
      persistOrder(); renderPayment(data); terminal = ['complete', 'expired', 'requote_required'].includes(checkoutOrder.status);
    } catch (error) {
      if (!$('#payment-dialog').open) return;
      if (lastPayment && ['confirming', 'complete'].includes(lastPayment.status)) {
        renderPayment(lastPayment); $('#payment-content').append(el('p', 'field-error', 'Showing the last verified result. The latest status check failed; waiting to reconnect.'));
      } else {
        $('#payment-content').replaceChildren(paymentStatus('Payment verification is unavailable'), el('p', 'payment-caption', 'The payment destination is hidden until the latest network status can be verified. Do not send a transfer while verification is unavailable.'), el('p', 'field-error', error.message));
      }
    }
    if (!terminal && $('#payment-dialog').open) paymentPoll = setTimeout(pollPayment, 5500);
  }
  async function claimCoins(event) {
    event.preventDefault(); const output = $('#faucet-error'), status = $('#faucet-status'); output.textContent = '';
    const recipient = $('#faucet-recipient').value.trim();
    if (!validAddress(recipient)) { output.textContent = 'Enter a valid, nonzero public EVM address.'; $('#faucet-recipient').setAttribute('aria-invalid', 'true'); $('#faucet-recipient').focus(); return; }
    $('#faucet-recipient').removeAttribute('aria-invalid'); $('#claim-button').disabled = true;
    $('#claim-button').replaceChildren(document.createTextNode('Checking address…'), el('span', 'spinner'));
    try {
      const data = await readJson(`/api/faucet?address=${encodeURIComponent(recipient)}`);
      if ($('#faucet-recipient').value.trim().toLowerCase() !== recipient.toLowerCase()) return;
      status.dataset.checked = 'true'; status.classList.add('status-checked'); status.classList.remove('status-positive');
      if (data.claimed === true && data.status === 'already_claimed' && validAddress(data.faucetAddress) && typeof data.recipient === 'string' && data.recipient.toLowerCase() === recipient.toLowerCase()) {
        status.textContent = 'This address has already received its 1,000 BMC starter allocation.'; status.classList.add('status-positive');
      } else if (data.claimed === false && validAddress(data.faucetAddress) && typeof data.recipient === 'string' && data.recipient.toLowerCase() === recipient.toLowerCase()) {
        status.textContent = `This address has not received a starter allocation. ${data.funded === true ? 'The faucet is funded; approved enrollment is still required before a claim.' : 'Claims require treasury funding and approved enrollment.'} No coins were sent.`;
      } else {
        status.textContent = 'Starter status is not available yet. The network and starter grant service need to be ready before we can verify this address. No coins were sent.';
      }
    } catch (error) { output.textContent = error.message; }
    finally { $('#claim-button').disabled = false; $('#claim-button').replaceChildren(document.createTextNode('Check starter status'), icon('arrow')); }
  }
  async function fetchTokens() {
    if (network?.status !== 'online') return;
    try {
      const data = await readJson('/api/tokens', { timeout: 10000 });
      if (data.status !== 'online' || !Array.isArray(data.tokens)) return;
      const tokens = data.tokens.filter(token => validAddress(token.address) && token.chainId === network.chain.chainId && typeof token.name === 'string' && typeof token.symbol === 'string' && /^\d+(\.\d+)?$/.test(String(token.supply)));
      let section = $('#live-tokens-section'); if (!tokens.length) { if (section) section.remove(); return; }
      if (!section) { section = el('section', 'live-tokens-section'); section.id = 'live-tokens-section'; section.setAttribute('aria-labelledby', 'live-tokens-title'); $('.workspace-bottom').before(section); }
      section.replaceChildren();
      const head = el('div', 'section-top'); const heading = el('div'); const title = el('h2', '', 'On the chain'); title.id = 'live-tokens-title'; heading.append(title, el('p', '', 'Actual tokens verified on Bitcoin MemeChain.')); head.append(heading); section.append(head);
      const list = el('div', 'live-tokens-grid');
      tokens.slice(0, 12).forEach(token => {
        const card = el('article', 'live-token-card'), identity = el('div', 'live-token-identity'), art = el('div', 'draft-thumb'), title = el('div'); paintArt(art, token); title.append(el('strong', '', token.name.slice(0, 64)), el('small', '', `$${token.symbol.slice(0, 12)}`)); identity.append(art, title);
        const contract = el('button', 'text-button', shortAddress(token.address)); contract.type = 'button'; contract.append(icon('copy')); contract.setAttribute('aria-label', `Copy ${token.name.slice(0, 64)} contract address`); contract.addEventListener('click', () => copyText(token.address, 'Token address'));
        card.append(identity, contract); addExplorerLink(card, token.address); list.append(card);
      }); section.append(list);
    } catch { /* Discovery remains empty unless the backend verifies actual chain data. */ }
  }

  $('#token-form').addEventListener('submit', openReview);
  $('#save-draft').addEventListener('click', saveDraft);
  $('#review-save').addEventListener('click', () => { if (saveDraft()) $('#review-dialog').close(); });
  $('#request-payment').addEventListener('click', requestPayment);
  $('#refresh-network').addEventListener('click', refreshNetwork);
  $('#faucet-form').addEventListener('submit', claimCoins);
  $('#faucet-recipient').addEventListener('input', () => { $('#faucet-recipient').removeAttribute('aria-invalid'); $('#faucet-error').textContent = ''; const status = $('#faucet-status'); delete status.dataset.checked; status.classList.remove('status-checked', 'status-positive'); status.textContent = 'Check whether an address has received its starter allocation. This does not send or move coins.'; });
  $('#idea-search').addEventListener('input', () => { renderIdeas(); renderDrafts(); });
  $('#token-form').addEventListener('input', event => { if (event.target.id === 'token-symbol') event.target.value = event.target.value.toUpperCase(); event.target.removeAttribute('aria-invalid'); $('#form-error').textContent = ''; updatePreview(); });
  $$('[data-supply]').forEach(button => button.addEventListener('click', () => { $('#token-supply').value = button.dataset.supply; $('#token-supply').removeAttribute('aria-invalid'); updatePreview(); }));
  $$('[data-action="new-draft"]').forEach(button => button.addEventListener('click', () => { resetForm(); go('create'); }));
  $$('[data-action="reset-form"]').forEach(button => button.addEventListener('click', () => { resetForm(); toast('A fresh canvas for your next idea.'); $('#token-name').focus(); }));
  $$('[data-close-dialog]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
  $('#review-dialog').addEventListener('close', resetChallenge);
  $('#payment-dialog').addEventListener('close', () => { clearTimeout(paymentPoll); paymentPoll = null; });
  $('#confirm-delete').addEventListener('click', () => {
    const updated = drafts.filter(item => item.id !== pendingDelete);
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(updated)); drafts = updated; if (activeDraftId === pendingDelete) { activeDraftId = null; $('#save-draft').replaceChildren(icon('file'), document.createTextNode('Save draft')); } renderDrafts(); $('#delete-dialog').close(); toast('Draft deleted from this device.'); }
    catch { toast('The browser could not delete this draft. Please try again.'); }
  });
  $('#copy-network').addEventListener('click', () => {
    if (network?.status !== 'online') return;
    const chain = network.chain;
    copyText(`Network: Bitcoin MemeChain\nCurrency: BMC\nChain ID: ${chain.chainId}\nRPC: ${chain.rpcUrl}${safeUrl(chain.explorerUrl) ? `\nExplorer: ${chain.explorerUrl}` : ''}`, 'Network details');
  });
  $('#remove-image').addEventListener('click', () => { artwork = null; activeTemplate = null; imageGeneration += 1; $('#token-image').value = ''; $('#image-error').textContent = ''; updatePreview(); });
  $('#token-image').addEventListener('change', async event => {
    const file = event.target.files[0], thisGeneration = ++imageGeneration; $('#image-error').textContent = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) { $('#image-error').textContent = 'Choose a PNG or JPEG image.'; event.target.value = ''; return; }
    if (file.size > 2 * 1024 * 1024) { $('#image-error').textContent = 'This image is too large. Choose a file under 2 MB.'; event.target.value = ''; return; }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image(); await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
      if (!image.width || !image.height || image.width * image.height > 50000000) throw new Error('Image dimensions are too large.');
      const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
      const context = canvas.getContext('2d'); context.fillStyle = '#fffefa'; context.fillRect(0, 0, 256, 256);
      const side = Math.min(image.width, image.height); context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
      if (thisGeneration !== imageGeneration) return;
      artwork = canvas.toDataURL('image/jpeg', .86); activeTemplate = null; updatePreview();
    } catch { $('#image-error').textContent = 'This image could not be opened. Try a smaller PNG or JPEG.'; }
    finally { URL.revokeObjectURL(url); event.target.value = ''; }
  });
  window.addEventListener('hashchange', () => routeView(true));
  window.addEventListener('storage', event => { if (event.key === DRAFT_KEY) { drafts = loadDrafts(); renderDrafts(); } });
  renderIdeas(); renderDrafts(); updatePreview(); renderResume(); routeView(); refreshNetwork();
})();
