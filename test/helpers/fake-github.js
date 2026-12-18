// A stand-in for GitHub's Contents API (one file, with sha-based conflict checks).
const http = require('http');

function startFakeGitHub(initial, { bigMode = false } = {}) {
  const state = { recipes: initial, version: 1, puts: [], beforePut: null, stale: false, token: 'good', repo: 'o/r' };
  const sha = () => `sha${state.version}`;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.headers.authorization !== `Bearer ${state.token}`) return send(401, { message: 'Bad credentials' });
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/user') return send(200, { login: 'tester' });
      if (url.pathname !== `/repos/${state.repo}/contents/docs/data/recipes.json`) return send(404, { message: 'Not Found' });
      if (req.method === 'GET') {
        const text = JSON.stringify(state.recipes, null, 2);
        if (req.headers.accept.includes('raw')) { res.writeHead(200); return res.end(text); }
        if (bigMode) return send(200, { sha: sha(), encoding: 'none', content: '' });
        return send(200, { sha: sha(), encoding: 'base64', content: Buffer.from(text).toString('base64') });
      }
      if (req.method === 'PUT') {
        if (state.beforePut) { const f = state.beforePut; state.beforePut = null; f(); }
        if (state.stale) state.version += 1; // someone else always writes first
        const put = JSON.parse(body);
        if (put.sha !== sha()) return send(409, { message: `docs/data/recipes.json does not match ${put.sha}` });
        state.puts.push(put);
        state.recipes = JSON.parse(Buffer.from(put.content, 'base64').toString('utf8'));
        state.version += 1;
        return send(200, { commit: { sha: 'c' } });
      }
      return send(405, {});
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({
    state,
    cfg: { token: 'good', repo: 'o/r', branch: 'main', apiBase: `http://127.0.0.1:${server.address().port}` },
    close: () => new Promise((r) => server.close(r)),
  })));
}

module.exports = { startFakeGitHub };
