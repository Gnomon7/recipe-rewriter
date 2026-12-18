// Saves a recipe straight to the published site's data file on GitHub, using
// a fine-grained personal access token the user pasted into the extension's
// options. Works with the local server off. Loaded in the service worker with
// importScripts; also require()d by the tests, which point `apiBase` at a
// stand-in server.
(function () {
  const DEFAULTS = {
    token: '',
    repo: 'Gnomon7/recipe-rewriter',
    branch: 'main',
    apiBase: 'https://api.github.com',
  };
  const DATA_PATH = 'docs/data/recipes.json';

  class GitHubError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'GitHubError';
      this.status = status;
    }
  }

  // btoa/atob only speak Latin-1; recipes are full of accents and fractions.
  function encodeBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function decodeBase64(b64) {
    const binary = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  }

  async function getConfig() {
    const stored = await chrome.storage.local.get(['token', 'repo', 'branch']);
    return {
      ...DEFAULTS,
      token: (stored.token || '').trim(),
      repo: (stored.repo || '').trim() || DEFAULTS.repo,
      branch: (stored.branch || '').trim() || DEFAULTS.branch,
    };
  }

  async function request(cfg, apiPath, { method = 'GET', body, accept } = {}) {
    return fetch(`${cfg.apiBase || DEFAULTS.apiBase}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: accept || 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async function readJson(res) {
    try { return await res.json(); } catch { return {}; }
  }

  // Turns a failed response into something a person can act on.
  function explain(cfg, res, detail, doing) {
    const note = detail && detail.message ? detail.message : '';
    if (res.status === 401) {
      return new GitHubError('GitHub rejected the token (expired, revoked, or mistyped). Make a new one and paste it into the extension options.', 401);
    }
    if (res.status === 403) {
      return new GitHubError(`GitHub refused to ${doing}${note ? ` (${note})` : ''}. The token needs "Contents: Read and write" on ${cfg.repo}, or GitHub is rate limiting.`, 403);
    }
    if (res.status === 404) {
      return new GitHubError(`GitHub couldn't find ${DATA_PATH} on ${cfg.repo} (${cfg.branch}). Check the repository name and branch, that the token was given access to that repository, and that the live site has been published at least once.`, 404);
    }
    return new GitHubError(`GitHub couldn't ${doing} (${res.status}${note ? `: ${note}` : ''}).`, res.status);
  }

  async function readData(cfg) {
    const contentsPath = `/repos/${cfg.repo}/contents/${DATA_PATH}?ref=${encodeURIComponent(cfg.branch)}`;
    const res = await request(cfg, contentsPath);
    if (!res.ok) throw explain(cfg, res, await readJson(res), 'read the recipe list');
    const meta = await res.json();

    let text;
    if (meta.encoding === 'base64' && meta.content) {
      text = decodeBase64(meta.content);
    } else {
      // Past 1 MB the JSON form omits the content; the raw form has no such limit.
      const raw = await request(cfg, contentsPath, { accept: 'application/vnd.github.raw+json' });
      if (!raw.ok) throw explain(cfg, raw, await readJson(raw), 'read the recipe list');
      text = await raw.text();
    }
    const recipes = JSON.parse(text);
    if (!Array.isArray(recipes)) throw new GitHubError(`${DATA_PATH} isn't a list of recipes, so it was left alone.`, 0);
    return { sha: meta.sha, recipes };
  }

  function sameSource(a, b) {
    const clean = (u) => String(u || '').trim().replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
    return !!clean(a) && clean(a) === clean(b);
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Adds one recipe (newest first, like the local export). Reads, appends, and
  // writes the whole file with the sha it read; if something else wrote in
  // between (the local Refresh Live Site button, another capture), GitHub
  // refuses the stale sha and we start over from what's there now.
  //
  // Resolves { status: 'added' | 'duplicate' | 'exists', recipe }.
  async function addRecipe(cfg, recipe, { attempts = 4, pauseMs = 350 } = {}) {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const { sha, recipes } = await readData(cfg);

      const same = recipes.find((r) => r.id === recipe.id);
      if (same) return { status: 'exists', recipe: same };
      const duplicate = recipes.find((r) => sameSource(r.sourceUrl, recipe.sourceUrl));
      if (duplicate) return { status: 'duplicate', recipe: duplicate };

      const res = await request(cfg, `/repos/${cfg.repo}/contents/${DATA_PATH}`, {
        method: 'PUT',
        body: {
          message: `Add recipe: ${recipe.title}`.slice(0, 200),
          content: encodeBase64(JSON.stringify([recipe, ...recipes], null, 2)),
          sha,
          branch: cfg.branch,
        },
      });
      if (res.ok) return { status: 'added', recipe };

      const detail = await readJson(res);
      const staleSha = res.status === 409 || (res.status === 422 && /sha/i.test(detail.message || ''));
      if (staleSha && attempt < attempts) {
        await sleep(pauseMs * attempt);
        continue;
      }
      throw explain(cfg, res, detail, 'save the recipe');
    }
    throw new GitHubError('GitHub kept changing the recipe list while saving. Try again in a moment.', 409);
  }

  // For the options page's "Test connection". Proves the token is valid and can
  // read the data file; write access is only proven by a real save.
  async function testConnection(cfg) {
    const who = await request(cfg, '/user');
    if (!who.ok) throw explain(cfg, who, await readJson(who), 'check the token');
    const { login } = await who.json();
    const { recipes } = await readData(cfg);
    return { login, recipeCount: recipes.length };
  }

  const api = { DEFAULTS, DATA_PATH, GitHubError, getConfig, addRecipe, testConnection, encodeBase64, decodeBase64 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else self.RecipeGitHub = api;
})();
