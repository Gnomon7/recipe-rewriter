const $ = (id) => document.getElementById(id);

function show(message, kind = '') {
  const el = $('status');
  el.textContent = message;
  el.className = kind;
}

async function load() {
  const cfg = await RecipeGitHub.getConfig();
  $('repo').value = cfg.repo;
  $('branch').value = cfg.branch;
  // Never echo the saved token back into the page.
  $('token').placeholder = cfg.token ? 'Token saved. Paste a new one to replace it.' : 'github_pat_…';
  show(cfg.token ? 'GitHub publishing is on.' : 'GitHub publishing is off. Recipes go to the local server.', cfg.token ? 'ok' : '');
}

async function save() {
  const update = { repo: $('repo').value.trim(), branch: $('branch').value.trim() };
  const token = $('token').value.trim();
  if (token) update.token = token;
  if (update.repo && !/^[\w.-]+\/[\w.-]+$/.test(update.repo)) {
    show('The repository should look like owner/name.', 'bad');
    return false;
  }
  await chrome.storage.local.set(update);
  $('token').value = '';
  await load();
  return true;
}

async function test() {
  if (!(await save())) return;
  const cfg = await RecipeGitHub.getConfig();
  if (!cfg.token) { show('Paste a token first.', 'bad'); return; }
  show('Checking…');
  try {
    const { login, recipeCount } = await RecipeGitHub.testConnection(cfg);
    show(`Connected as ${login}. Found ${recipeCount} published recipes. Saving is confirmed on your first capture.`, 'ok');
  } catch (err) {
    show(err.message, 'bad');
  }
}

async function removeToken() {
  await chrome.storage.local.remove('token');
  await load();
}

$('save').addEventListener('click', async () => {
  if (!(await save())) return;
  const { token } = await RecipeGitHub.getConfig();
  show(token ? 'Saved. GitHub publishing is on.' : 'Saved. No token yet, so recipes still go to the local server.', token ? 'ok' : '');
});
$('test').addEventListener('click', test);
$('remove').addEventListener('click', removeToken);
load();
