const express = require('express');
const { publish, ROOT } = require('../../scripts/publish');
const { git, reconcile, readRemoteRecipes } = require('../lib/git-sync');
const { importMissing } = require('../lib/sync');
const { broadcast } = require('../lib/events');

const router = express.Router();

// One publish pass. The Chrome extension can commit new recipes to GitHub on
// its own, so before generating anything this catches up with the remote and
// imports whatever it added -- otherwise regenerating docs/ from the local
// book alone would erase those recipes from the live site.
async function attemptPublish() {
  // docs/ is entirely generated output. A leftover from a manual
  // `npm run publish` would only get in the way of the fast-forward below,
  // and is about to be regenerated anyway.
  if ((await git(ROOT, ['status', '--porcelain', '--', 'docs'])).trim()) {
    await git(ROOT, ['checkout', '--', 'docs']);
  }

  await reconcile(ROOT);
  const imported = importMissing(await readRemoteRecipes(ROOT));
  const { count } = publish();

  if (!(await git(ROOT, ['status', '--porcelain', '--', 'docs'])).trim()) {
    return { published: false, count, imported };
  }
  await git(ROOT, ['add', 'docs']);
  await git(ROOT, ['commit', '-m', `Publish ${count} recipe(s) via in-app refresh`, '--', 'docs']);
  await git(ROOT, ['push']);
  return { published: true, count, imported };
}

// Publishes current recipes to docs/ and pushes them live. Takes no input
// from the request; every git argument is a fixed literal.
router.post('/', async (req, res) => {
  try {
    const branch = (await git(ROOT, ['branch', '--show-current'])).trim();
    if (branch !== 'main') {
      return res.status(409).json({
        error: `You're on branch "${branch}", not main. The live site only serves from main -- switch to main (or merge this branch) before publishing.`,
      });
    }

    let result;
    try {
      result = await attemptPublish();
    } catch (err) {
      // A capture landing on GitHub between our fetch and our push gets the
      // push rejected. One more pass starts from the new remote state.
      if (!/rejected|non-fast-forward|fetch first/i.test(String(err.stderr || err.message))) throw err;
      result = await attemptPublish();
    }

    const n = result.imported.length;
    if (n) broadcast('recipes-changed');
    const pulled = n ? ` Pulled in ${n} recipe(s) saved from the browser.` : '';
    res.json({
      published: result.published,
      count: result.count,
      message: result.published
        ? `Published ${result.count} recipe(s) to the live site.${pulled}`
        : `Already up to date -- nothing new to publish.${pulled}`,
    });
  } catch (err) {
    console.error(err);
    const detail = err.stderr ? err.stderr.toString().trim() : err.message;
    res.status(500).json({ error: `Publish failed: ${detail}` });
  }
});

module.exports = router;
