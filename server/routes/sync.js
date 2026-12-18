const express = require('express');
const { ROOT } = require('../../scripts/publish');
const { syncFromRemote } = require('../lib/sync');
const { broadcast } = require('../lib/events');

const router = express.Router();

// Pulls recipes the extension saved straight to GitHub into the local book.
// The extension pings this right after a successful save so the admin app
// shows the new recipe immediately instead of at the next background sync.
router.post('/', async (req, res) => {
  try {
    const imported = await syncFromRemote(ROOT);
    if (imported.length) broadcast('recipes-changed');
    res.json({ imported: imported.length });
  } catch (err) {
    const detail = err.stderr ? err.stderr.toString().trim() : err.message;
    res.status(502).json({ error: `Could not sync with GitHub: ${detail}` });
  }
});

module.exports = router;
