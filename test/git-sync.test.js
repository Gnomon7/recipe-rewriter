// Reconciling a local checkout with the remote before publishing, run against
// scratch repos: a bare "origin", the local checkout, and another writer (the
// browser extension committing through the GitHub API).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { reconcile, readRemoteRecipes, fetchRemote } = require('../server/lib/git-sync');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();

function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-git-'));
  const origin = path.join(root, 'origin.git');
  execFileSync('git', ['init', '--bare', '-b', 'main', origin]);
  const clone = (name) => { const dir = path.join(root, name); execFileSync('git', ['clone', '-q', origin, dir]); return dir; };
  const local = clone('local');
  sh(local, 'checkout', '-q', '-b', 'main');
  fs.mkdirSync(path.join(local, 'docs/data'), { recursive: true });
  fs.writeFileSync(path.join(local, 'docs/data/recipes.json'), JSON.stringify([{ id: 'one' }]));
  sh(local, 'add', '.');
  sh(local, 'commit', '-q', '-m', 'start');
  sh(local, 'push', '-q', 'origin', 'main');
  const other = clone('other');
  const commit = (dir, recipes, message) => {
    fs.writeFileSync(path.join(dir, 'docs/data/recipes.json'), JSON.stringify(recipes));
    sh(dir, 'add', '.');
    sh(dir, 'commit', '-q', '-m', message);
  };
  return { root, local, other, commit, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('nothing to do when level with the remote', async (t) => {
  const s = scratch();
  t.after(s.cleanup);
  assert.equal((await reconcile(s.local)).action, 'none');
});

test('fast-forwards when only the remote moved', async (t) => {
  const s = scratch();
  t.after(s.cleanup);
  s.commit(s.other, [{ id: 'two' }, { id: 'one' }], 'Add recipe: Two');
  sh(s.other, 'push', '-q', 'origin', 'main');
  assert.equal((await reconcile(s.local)).action, 'fast-forwarded');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.local, 'docs/data/recipes.json'))).map((r) => r.id), ['two', 'one']);
});

test('drops a stale auto-publish commit when the remote moved, keeping the working tree', async (t) => {
  const s = scratch();
  t.after(s.cleanup);
  s.commit(s.local, [{ id: 'one' }, { id: 'local-only' }], 'Publish 2 recipe(s) via in-app refresh');
  s.commit(s.other, [{ id: 'two' }, { id: 'one' }], 'Add recipe: Two');
  sh(s.other, 'push', '-q', 'origin', 'main');
  const result = await reconcile(s.local);
  assert.equal(result.action, 'dropped-stale-publish');
  assert.equal(sh(s.local, 'rev-parse', 'HEAD'), sh(s.local, 'rev-parse', 'origin/main'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.local, 'docs/data/recipes.json'))).map((r) => r.id), ['one', 'local-only']);
});

test('refuses to touch real unpushed local work', async (t) => {
  const s = scratch();
  t.after(s.cleanup);
  fs.writeFileSync(path.join(s.local, 'notes.txt'), 'mine');
  sh(s.local, 'add', '.');
  sh(s.local, 'commit', '-q', '-m', 'Work in progress');
  s.commit(s.other, [{ id: 'two' }, { id: 'one' }], 'Add recipe: Two');
  sh(s.other, 'push', '-q', 'origin', 'main');
  const head = sh(s.local, 'rev-parse', 'HEAD');
  await assert.rejects(reconcile(s.local), /unpushed commit\(s\) that aren't publishes/);
  assert.equal(sh(s.local, 'rev-parse', 'HEAD'), head);
});

test('reads the remote recipe list without touching the working tree', async (t) => {
  const s = scratch();
  t.after(s.cleanup);
  s.commit(s.other, [{ id: 'two' }, { id: 'one' }], 'Add recipe: Two');
  sh(s.other, 'push', '-q', 'origin', 'main');
  await fetchRemote(s.local);
  assert.deepEqual((await readRemoteRecipes(s.local)).map((r) => r.id), ['two', 'one']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.local, 'docs/data/recipes.json'))).map((r) => r.id), ['one']);
});
