// Runs extension/background.js for real inside a simulated service worker,
// with stand-ins for GitHub, the local server, and the chrome.* APIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { startFakeGitHub } = require('./helpers/fake-github');

const EXT = path.join(__dirname, '..', 'extension');

function startFakeLocalServer({ up = true } = {}) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/api/recipes/ingest') {
        const p = JSON.parse(body);
        res.writeHead(201, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ id: 'local-1', title: p.title }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"imported":1}');
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({
    calls,
    base: up ? `http://127.0.0.1:${server.address().port}` : 'http://127.0.0.1:1',
    close: () => new Promise((r) => server.close(r)),
  })));
}

// Boots background.js in a fresh context. `cfg` is what chrome.storage holds.
function boot({ github, local, stored }) {
  const notes = [];
  let onMessage;
  const realFetch = globalThis.fetch;
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    TextEncoder, TextDecoder, atob, btoa, setTimeout, URL, crypto: globalThis.crypto,
    fetch: (url, opts) => realFetch(String(url).replace('https://api.github.com', github.cfg.apiBase).replace('http://localhost:5757', local.base), opts),
    chrome: {
      action: { onClicked: { addListener() {} } },
      scripting: {},
      runtime: { onMessage: { addListener: (fn) => { onMessage = fn; } } },
      notifications: { create: (n) => notes.push(n) },
      storage: { local: { get: async () => stored } },
    },
  };
  ctx.self = ctx;
  ctx.importScripts = (...files) => files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx, { filename: f }));
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8'), ctx, { filename: 'background.js' });

  const capture = async (payload) => {
    const before = notes.length;
    onMessage({ type: 'RECIPE_CAPTURED', payload });
    for (let i = 0; i < 200 && notes.length === before; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(notes.length > before, 'no notification was shown');
    return notes[notes.length - 1];
  };
  return { capture, notes };
}

const PAGE = {
  title: 'Weeknight Chili',
  sourceUrl: 'https://example.com/chili',
  image: 'https://example.com/c.jpg',
  ingredients: ['2 cups dried black beans', '1 lb ground beef', '1 tbsp chili powder'],
  instructions: ['Soak the beans overnight.', 'Brown the beef, then add chili powder and beans.'],
  tags: ['Dinner', 'Mains'],
};

async function setup(t, { token = 'good', localUp = true } = {}) {
  const github = await startFakeGitHub([{ id: 'old', title: 'Old', sourceUrl: 'https://example.com/old', ingredients: ['1 egg'], instructionsOriginal: ['Cook.'] }]);
  const local = await startFakeLocalServer({ up: localUp });
  t.after(() => Promise.all([github.close(), local.close()]));
  const ext = boot({ github, local, stored: { token, repo: 'o/r', branch: 'main' } });
  return { github, local, ...ext };
}

test('with a token, a capture is built in the browser and committed to GitHub', async (t) => {
  const { github, local, capture } = await setup(t);
  const note = await capture(PAGE);
  assert.equal(note.title, 'Saved and publishing');
  const saved = github.state.recipes[0];
  assert.equal(saved.title, 'Weeknight Chili');
  assert.match(saved.id, /^weeknight-chili-[0-9a-f]{8}$/);
  assert.deepEqual(saved.tags.slice(0, 2), ['Dinner', 'Main Course']);
  assert.match(saved.instructionsRewritten[0], /\{\{2 cups\}\} beans/);
  assert.deepEqual(saved.madeDates, []);
  assert.equal(github.state.recipes.length, 2);
  assert.ok(!local.calls.some((c) => c.includes('/ingest')), 'must not also save through the local server');
  for (let i = 0; i < 50 && !local.calls.includes('POST /api/sync'); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(local.calls.includes('POST /api/sync'), 'should nudge the local app to pick it up');
});

test('capturing the same page twice does not add it twice', async (t) => {
  const { github, capture } = await setup(t);
  await capture(PAGE);
  const note = await capture(PAGE);
  assert.equal(note.title, 'Already in your recipe book');
  assert.equal(github.state.recipes.length, 2);
});

test('if GitHub rejects the token, the recipe is saved locally and the user is told why', async (t) => {
  const { local, capture } = await setup(t, { token: 'wrong' });
  const note = await capture(PAGE);
  assert.equal(note.title, 'Saved locally, not published');
  assert.match(note.message, /rejected the token/);
  assert.ok(local.calls.includes('POST /api/recipes/ingest'));
});

test('if GitHub fails and the local server is off, it says nothing was saved', async (t) => {
  const { capture } = await setup(t, { token: 'wrong', localUp: false });
  const note = await capture(PAGE);
  assert.equal(note.title, 'Could not save recipe');
  assert.match(note.message, /nothing was saved/);
});

test('without a token it behaves as before: local server only, GitHub untouched', async (t) => {
  const { github, local, capture } = await setup(t, { token: '' });
  const note = await capture(PAGE);
  assert.equal(note.title, 'Saved to Recipe Book');
  assert.ok(local.calls.includes('POST /api/recipes/ingest'));
  assert.equal(github.state.puts.length, 0);
});

test('a page with no recipe on it is reported, not saved anywhere', async (t) => {
  const { github, local, capture } = await setup(t);
  const note = await capture({ title: 'Not a recipe', ingredients: [], instructions: [] });
  assert.equal(note.title, 'No recipe found');
  assert.equal(github.state.puts.length, 0);
  assert.equal(local.calls.length, 0);
});
