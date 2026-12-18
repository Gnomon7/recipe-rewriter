// Pulls recipes the Chrome extension saved straight to GitHub back into the
// local book, so the admin app has everything the live site has. Only ever
// *adds* recipes it doesn't already have: edits and made-dates stay local,
// and anything deleted here stays deleted (see store.deletedIds).

const store = require('./store');
const { fetchRemote, readRemoteRecipes } = require('./git-sync');

// The id becomes a filename, so anything that isn't a plain slug is refused
// rather than trusted just because it came from our own repo.
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,120}$/;

function isImportable(r) {
  return r && typeof r === 'object'
    && typeof r.id === 'string' && SAFE_ID.test(r.id)
    && typeof r.title === 'string' && r.title.trim()
    && Array.isArray(r.ingredients) && r.ingredients.length
    && Array.isArray(r.instructionsOriginal || r.instructionsRewritten);
}

function importMissing(remoteRecipes) {
  const have = new Set(store.listRecipes().map((r) => r.id));
  const deleted = store.deletedIds();
  const imported = [];
  for (const recipe of remoteRecipes) {
    if (!isImportable(recipe) || have.has(recipe.id) || deleted.has(recipe.id)) continue;
    // The remote copy is public, so never trust it to carry cooking history
    // into the private local record.
    store.saveRecipe({ ...recipe, madeDates: [] });
    imported.push(recipe.id);
  }
  return imported;
}

// Concurrent callers (the startup sync, the timer, an extension ping) share
// one in-flight run rather than fetching in parallel.
let inflight = null;

function syncFromRemote(cwd) {
  if (!inflight) {
    inflight = (async () => {
      await fetchRemote(cwd);
      return importMissing(await readRemoteRecipes(cwd));
    })().finally(() => { inflight = null; });
  }
  return inflight;
}

module.exports = { importMissing, syncFromRemote };
