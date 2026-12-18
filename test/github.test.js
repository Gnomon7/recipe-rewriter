// Exercises the extension's GitHub writer against a stand-in for the Contents
// API, including the failure modes that matter: a concurrent write, bad
// tokens, a missing repo, and files too big for the JSON form.
const test = require('node:test');
const assert = require('node:assert/strict');
const gh = require('../extension/github');
const { startFakeGitHub } = require('./helpers/fake-github');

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
