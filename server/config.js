require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT, 10) || 5757,
  rewriteEngine: (process.env.REWRITE_ENGINE || 'claude').toLowerCase(),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  // How often to pull in recipes the extension saved straight to GitHub. 0 turns it off.
  remoteSyncMinutes: process.env.REMOTE_SYNC_MINUTES === undefined ? 5 : Number(process.env.REMOTE_SYNC_MINUTES) || 0,
};
