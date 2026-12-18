importScripts('vendor/recipe-core.js', 'github.js');

const API_BASE = 'http://localhost:5757';

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message,
  });
}

chrome.action.onClicked.addListener((tab) => {
  console.log('[recipe-book] icon clicked, tab:', tab.id, tab.url);
  if (!tab.id) return;
  chrome.scripting
    .executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
    .then(() => console.log('[recipe-book] content.js injected ok'))
    .catch((err) => {
      console.error('[recipe-book] executeScript failed:', err);
      notify('Could not save recipe', err.message || 'Could not access this page.');
    });
});

chrome.runtime.onMessage.addListener((message) => {
  console.log('[recipe-book] message received:', message);
  if (message?.type !== 'RECIPE_CAPTURED') return;
  handleCapturedRecipe(message.payload);
});

async function handleCapturedRecipe(payload) {
  console.log('[recipe-book] captured payload:', payload);
  const capture = RecipeCore.normalizeCapture(payload);
  if (!RecipeCore.isUsable(capture)) {
    console.warn('[recipe-book] no ingredients/instructions found, stopping');
    notify('No recipe found', "This page doesn't look like a supported recipe page yet.");
    return;
  }

  const cfg = await RecipeGitHub.getConfig();
  if (!cfg.token) {
    // No GitHub token set up: the original behavior, via the local server.
    await saveToLocalServer(payload);
    return;
  }

  try {
    await saveToGitHub(capture, cfg);
  } catch (err) {
    console.error('[recipe-book] GitHub save failed:', err);
    // Don't lose the capture: the local server can hold it until the next
    // "Refresh Live Site".
    const savedLocally = await saveToLocalServer(payload, { quiet: true });
    notify(
      savedLocally ? 'Saved locally, not published' : 'Could not save recipe',
      savedLocally
        ? `GitHub failed: ${err.message} It's in your local book and will publish with the next Refresh Live Site.`
        : `${err.message} The local server isn't running either, so nothing was saved.`
    );
  }
}

// Builds the recipe in the browser, with the same code the server uses, and
// commits it to the published data file on GitHub.
async function saveToGitHub(capture, cfg) {
  let instructionsRewritten;
  let rewriteError = null;
  try {
    instructionsRewritten = RecipeCore.rewriteLocal({
      ingredients: capture.ingredients,
      instructions: capture.instructionsOriginal,
    }).instructions;
  } catch (err) {
    rewriteError = err.message;
  }

  const recipe = {
    ...RecipeCore.assembleRecipe(capture, { instructionsRewritten, rewriteError }),
    id: RecipeCore.makeId(capture.title, crypto.randomUUID()),
  };

  const { status, recipe: stored } = await RecipeGitHub.addRecipe(cfg, recipe);
  if (status === 'duplicate' || status === 'exists') {
    notify('Already in your recipe book', `"${stored.title}" is already saved, so nothing was added.`);
    return;
  }
  console.log('[recipe-book] saved to GitHub:', recipe.id);
  notify('Saved and publishing', `"${recipe.title}" is on its way to your live site -- it appears in about a minute.`);

  // Best effort: if the local app is running, have it pick the recipe up now
  // rather than at its next background sync.
  fetch(`${API_BASE}/api/sync`, { method: 'POST' }).catch(() => {});
}

// Returns true if the recipe was saved. `quiet` skips the success/failure
// notifications (the caller reports its own).
async function saveToLocalServer(payload, { quiet = false } = {}) {
  try {
    console.log('[recipe-book] posting to', `${API_BASE}/api/recipes/ingest`);
    const response = await fetch(`${API_BASE}/api/recipes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `Server responded with ${response.status}`);
    }

    const recipe = await response.json();
    console.log('[recipe-book] saved:', recipe.id);
    // The server pushes a "recipes changed" event over SSE to any open book
    // tab (see public/app.js), which refreshes itself -- no need to reach
    // into browser tabs from here at all.
    if (!quiet) notify('Saved to Recipe Book', `"${recipe.title}" was added to your recipe book.`);
    return true;
  } catch (err) {
    console.error('[recipe-book] save failed:', err);
    if (!quiet) {
      const isNetworkError = /fetch|NetworkError|Failed to fetch/i.test(err.message || '');
      notify(
        'Could not save recipe',
        isNetworkError ? 'Is the local server running? Try: npm start' : err.message
      );
    }
    return false;
  }
}
