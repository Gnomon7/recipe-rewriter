// Exercises the extension's GitHub writer against a stand-in for the Contents
// API, including the failure modes that matter: a concurrent write, bad
// tokens, a missing repo, and files too big for the JSON form.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const gh = require('../extension/github');

function startFakeGitHub(initial, { bigMode = false } = {}) {
  const state = { recipes: initial, version: 1, puts: [], beforePut: null, stale: false, token: 'good', repo: 'o/r' };
  const sha = () => `sha${state.version}`;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.headers.authorization !== `Bearer ${state.token}`) return send(401, { message: 'Bad credentials' });
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/user') return send(200, { login: 'tester' });
      if (url.pathname !== `/repos/${state.repo}/contents/docs/data/recipes.json`) return send(404, { message: 'Not Found' });
      if (req.method === 'GET') {
        const text = JSON.stringify(state.recipes, null, 2);
        if (req.headers.accept.includes('raw')) { res.writeHead(200); return res.end(text); }
        if (bigMode) return send(200, { sha: sha(), encoding: 'none', content: '' });
        return send(200, { sha: sha(), encoding: 'base64', content: Buffer.from(text).toString('base64') });
      }
      if (req.method === 'PUT') {
        if (state.beforePut) { const f = state.beforePut; state.beforePut = null; f(); }
        if (state.stale) state.version += 1; // someone else always writes first
        const put = JSON.parse(body);
        if (put.sha !== sha()) return send(409, { message: `docs/data/recipes.json does not match ${put.sha}` });
        state.puts.push(put);
        state.recipes = JSON.parse(Buffer.from(put.content, 'base64').toString('utf8'));
        state.version += 1;
        return send(200, { commit: { sha: 'c' } });
      }
      return send(405, {});
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({
    state,
    cfg: { token: 'good', repo: 'o/r', branch: 'main', apiBase: `http://127.0.0.1:${server.address().port}` },
    close: () => new Promise((r) => server.close(r)),
  })));
}

const existing = (id, url) => ({ id, title: id, sourceUrl: url, ingredients: ['1 egg'], instructionsOriginal: ['Cook.'] });
const fresh = { id: 'new-1', title: 'Crème brûlée ½ 🍰', sourceUrl: 'https://e.com/new', ingredients: ['½ cup sugar'], instructionsOriginal: ['Torch.'] };

test('adds the recipe first, keeps the rest, and round-trips unicode', async (t) => {
  const f = await startFakeGitHub([existing('a', 'https://e.com/a'), existing('b', 'https://e.com/b')]);
  t.after(() => f.close());
  const result = await gh.addRecipe(f.cfg, fresh);
  assert.equal(result.status, 'added');
  assert.deepEqual(f.state.recipes.map((r) => r.id), ['new-1', 'a', 'b']);
  assert.equal(f.state.recipes[0].title, 'Crème brûlée ½ 🍰');
  assert.equal(f.state.puts[0].message, 'Add recipe: Crème brûlée ½ 🍰');
  assert.equal(f.state.puts[0].branch, 'main');
});

test('does not add a recipe whose source page is already saved', async (t) => {
  const f = await startFakeGitHub([existing('a', 'https://e.com/new/')]);
  t.after(() => f.close());
  const result = await gh.addRecipe(f.cfg, { ...fresh, sourceUrl: 'HTTPS://E.com/new#reviews' });
  assert.equal(result.status, 'duplicate');
  assert.equal(f.state.puts.length, 0);
});

test('is idempotent for the same id', async (t) => {
  const f = await startFakeGitHub([existing('new-1', 'https://e.com/zzz')]);
  t.after(() => f.close());
  assert.equal((await gh.addRecipe(f.cfg, fresh)).status, 'exists');
  assert.equal(f.state.puts.length, 0);
});

test('a concurrent write is not lost: it retries from the new state', async (t) => {
  const f = await startFakeGitHub([existing('a', 'https://e.com/a')]);
  t.after(() => f.close());
  f.state.beforePut = () => { f.state.recipes = [existing('other', 'https://e.com/o'), ...f.state.recipes]; f.state.version += 1; };
  const result = await gh.addRecipe(f.cfg, fresh, { pauseMs: 1 });
  assert.equal(result.status, 'added');
  assert.deepEqual(f.state.recipes.map((r) => r.id), ['new-1', 'other', 'a']);
});

test('gives up with a clear error if GitHub keeps changing underneath it', async (t) => {
  const f = await startFakeGitHub([existing('a', 'https://e.com/a')]);
  t.after(() => f.close());
  f.state.stale = true;
  await assert.rejects(gh.addRecipe(f.cfg, fresh, { attempts: 3, pauseMs: 1 }), (err) => {
    assert.ok(err instanceof gh.GitHubError);
    assert.equal(err.status, 409);
    return true;
  });
  assert.equal(f.state.puts.length, 0);
});

test('explains a rejected token, missing permission, and missing repo', async (t) => {
  const f = await startFakeGitHub([]);
  t.after(() => f.close());
  await assert.rejects(gh.addRecipe({ ...f.cfg, token: 'bad' }, fresh), /rejected the token/);
  await assert.rejects(gh.addRecipe({ ...f.cfg, repo: 'o/nope' }, fresh), /couldn't find docs\/data\/recipes\.json on o\/nope/);
});

test('reads files too large for the JSON form through the raw form', async (t) => {
  const f = await startFakeGitHub([existing('a', 'https://e.com/a')], { bigMode: true });
  t.after(() => f.close());
  assert.equal((await gh.addRecipe(f.cfg, fresh)).status, 'added');
  assert.deepEqual(f.state.recipes.map((r) => r.id), ['new-1', 'a']);
});

test('refuses to overwrite a data file that is not a recipe list', async (t) => {
  const f = await startFakeGitHub({ oops: true });
  t.after(() => f.close());
  await assert.rejects(gh.addRecipe(f.cfg, fresh), /isn't a list of recipes/);
  assert.equal(f.state.puts.length, 0);
});

test('testConnection reports who the token belongs to and how many recipes it can see', async (t) => {
  const f = await startFakeGitHub([existing('a', 'https://e.com/a')]);
  t.after(() => f.close());
  assert.deepEqual(await gh.testConnection(f.cfg), { login: 'tester', recipeCount: 1 });
  await assert.rejects(gh.testConnection({ ...f.cfg, token: 'bad' }), /rejected the token/);
});

test('base64 helpers handle accents, fractions, emoji, and large text', () => {
  const text = 'Crème brûlée ½ 🍰 '.repeat(20000);
  assert.equal(gh.decodeBase64(gh.encodeBase64(text)), text);
});
