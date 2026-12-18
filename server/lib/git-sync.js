// Keeps the local repo and GitHub agreeing before a publish. The Chrome
// extension can commit new recipes straight to docs/data/recipes.json on
// GitHub, so by the time you click "Refresh Live Site" the remote may have
// commits this checkout doesn't.
//
// Every function takes `cwd` so tests can run against scratch repos. git
// runs asynchronously: a fetch over a slow network shouldn't freeze the
// server for everyone else.

const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);

const REMOTE = 'origin';
const BRANCH = 'main';
const REMOTE_REF = `${REMOTE}/${BRANCH}`;
const DATA_FILE = 'docs/data/recipes.json';

// Arguments are always fixed literals or parsed refs -- never request input.
async function git(cwd, args) {
  const { stdout } = await run('git', args, { cwd, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
  return stdout;
}

async function fetchRemote(cwd) {
  await git(cwd, ['fetch', '--quiet', REMOTE, BRANCH]);
}

// The recipes currently published on the remote, read straight from the
// fetched ref -- the working tree is never touched.
async function readRemoteRecipes(cwd) {
  const json = await git(cwd, ['show', `${REMOTE_REF}:${DATA_FILE}`]);
  const parsed = JSON.parse(json);
  if (!Array.isArray(parsed)) throw new Error(`${DATA_FILE} on ${REMOTE_REF} is not a list of recipes.`);
  return parsed;
}

// Brings local main level with the remote before we generate and push a new
// publish commit.
//   - behind only            -> fast-forward
//   - diverged, and every unpushed local commit is an auto "Publish ..."
//     commit -> drop those (soft reset keeps the working tree) since the
//     publish is about to be regenerated anyway
//   - diverged with real local work -> stop, don't guess
async function reconcile(cwd) {
  await fetchRemote(cwd);
  const behind = parseInt(await git(cwd, ['rev-list', '--count', `HEAD..${REMOTE_REF}`]), 10);
  if (!behind) return { action: 'none', behind: 0 };

  const ahead = (await git(cwd, ['log', '--format=%s', `${REMOTE_REF}..HEAD`])).split('\n').filter(Boolean);
  if (!ahead.length) {
    await git(cwd, ['merge', '--ff-only', REMOTE_REF]);
    return { action: 'fast-forwarded', behind };
  }
  if (ahead.every((subject) => /^Publish /.test(subject))) {
    await git(cwd, ['reset', '--soft', REMOTE_REF]);
    return { action: 'dropped-stale-publish', behind, dropped: ahead.length };
  }
  throw new Error(
    `Your local main has ${ahead.length} unpushed commit(s) that aren't publishes, and GitHub has ${behind} you don't have yet. ` +
    'Push or merge your work first, then publish again.'
  );
}

module.exports = { git, fetchRemote, readRemoteRecipes, reconcile, REMOTE_REF, DATA_FILE };
