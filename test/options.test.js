// Drives extension/options.js against a minimal fake page and chrome.storage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { startFakeGitHub } = require('./helpers/fake-github');

const EXT = path.join(__dirname, '..', 'extension');

function openOptions(stored, github) {
  const store = { ...stored };
  const els = {};
  for (const id of ['repo', 'branch', 'token', 'status', 'save', 'test', 'remove']) {
    els[id] = { value: '', textContent: '', className: '', placeholder: '', handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } };
  }
  const realFetch = globalThis.fetch;
  const ctx = {
    TextEncoder, TextDecoder, atob, btoa, setTimeout, URL,
    document: { getElementById: (id) => els[id] },
    fetch: (url, opts) => realFetch(String(url).replace('https://api.github.com', github ? github.cfg.apiBase : 'http://127.0.0.1:1'), opts),
    chrome: { storage: { local: {
      get: async () => ({ ...store }),
      set: async (o) => Object.assign(store, o),
      remove: async (k) => { delete store[k]; },
    } } },
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of ['github.js', 'options.js']) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f });
  const settle = () => new Promise((r) => setTimeout(r, 30));
  return { els, store, settle };
}

test('shows defaults and says publishing is off when no token is saved', async () => {
  const { els, settle } = openOptions({});
  await settle();
  assert.equal(els.repo.value, 'Gnomon7/recipe-rewriter');
  assert.equal(els.branch.value, 'main');
  assert.match(els.status.textContent, /off/);
});

test('saving stores the token, never shows it again, and turns publishing on', async () => {
  const { els, store, settle } = openOptions({});
  await settle();
  els.token.value = '  github_pat_SECRET  ';
  await els.save.handlers.click();
  await settle();
  assert.equal(store.token, 'github_pat_SECRET');
  assert.equal(els.token.value, '', 'the token must not be echoed back into the page');
  assert.doesNotMatch(els.token.placeholder, /SECRET/);
  assert.match(els.status.textContent, /on/);
});

test('rejects a malformed repository name without saving anything', async () => {
  const { els, store, settle } = openOptions({});
  await settle();
  els.repo.value = 'not a repo';
  els.token.value = 'tok';
  await els.save.handlers.click();
  await settle();
  assert.match(els.status.textContent, /owner\/name/);
  assert.equal(store.token, undefined);
});

test('removing the token turns publishing off', async () => {
  const { els, store, settle } = openOptions({ token: 'tok' });
  await settle();
  await els.remove.handlers.click();
  await settle();
  assert.equal(store.token, undefined);
  assert.match(els.status.textContent, /off/);
});

test('test connection reports who the token is and how many recipes it sees', async (t) => {
  const github = await startFakeGitHub([{ id: 'a', sourceUrl: 'x' }, { id: 'b', sourceUrl: 'y' }]);
  t.after(() => github.close());
  const { els, settle } = openOptions({ token: 'good', repo: 'o/r' }, github);
  await settle();
  await els.test.handlers.click();
  await settle();
  assert.match(els.status.textContent, /Connected as tester.*2 published recipes/);
  assert.equal(els.status.className, 'ok');
});

test('test connection explains a bad token', async (t) => {
  const github = await startFakeGitHub([]);
  t.after(() => github.close());
  const { els, settle } = openOptions({ token: 'nope', repo: 'o/r' }, github);
  await settle();
  await els.test.handlers.click();
  await settle();
  assert.match(els.status.textContent, /rejected the token/);
  assert.equal(els.status.className, 'bad');
});
