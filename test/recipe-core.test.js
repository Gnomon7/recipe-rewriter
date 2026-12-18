// The extension builds recipes with a bundle generated from the server's
// modules. These tests check the bundle is current and produces exactly what
// the server path would.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const { build, OUTPUT } = require('../scripts/build-extension');
const server = require('../server/lib/recipe-build');
const { rewriteLocal } = require('../server/lib/rewriter/local');

function loadBundle() {
  const sandbox = {};
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(OUTPUT, 'utf8'), sandbox);
  return sandbox.RecipeCore;
}

const clone = (v) => JSON.parse(JSON.stringify(v));

const CAPTURES = [
  {
    title: '  Smoky &amp; Sweet <b>Chili</b> ',
    sourceUrl: 'https://example.com/chili',
    image: 'https://example.com/c.jpg',
    ingredients: ['2 cups dried black beans', '1 lb ground beef', '1 tbsp chili powder', '1/2 cup chopped onion'],
    instructions: ['Soak the beans overnight.', 'Brown the beef with the onion, then add chili powder and beans.'],
    tags: ['Dinner', 'Mains', 'Vegan', 'shortTitle: Chili', 'Drink', 'American'],
    calories: 412.6,
  },
  {
    title: 'Crème brûlée',
    ingredients: ['2 cups heavy cream', '½ cup sugar', '5 egg yolks'],
    instructions: ['Warm the cream.', 'Whisk the egg yolks with the sugar.'],
  },
  { title: '', ingredients: [], instructions: [] },
];

test('the committed bundle matches what the build script generates', () => {
  assert.equal(fs.readFileSync(OUTPUT, 'utf8'), build(), 'run: npm run build:extension');
});

test('bundle and server build identical recipes', () => {
  const core = loadBundle();
  for (const body of CAPTURES) {
    const viaServer = server.assembleRecipe(server.normalizeCapture(body), {
      instructionsRewritten: server.isUsable(server.normalizeCapture(body))
        ? rewriteLocal({
          ingredients: server.normalizeCapture(body).ingredients,
          instructions: server.normalizeCapture(body).instructionsOriginal,
        }).instructions
        : undefined,
    });
    const capture = core.normalizeCapture(body);
    const viaBundle = core.assembleRecipe(capture, {
      instructionsRewritten: core.isUsable(capture)
        ? core.rewriteLocal({ ingredients: capture.ingredients, instructions: capture.instructionsOriginal }).instructions
        : undefined,
    });
    delete viaServer.createdAt;
    delete viaBundle.createdAt;
    assert.deepEqual(clone(viaBundle), clone(viaServer));
  }
});

test('bundle rejects a capture with no recipe in it, like the server', () => {
  const core = loadBundle();
  assert.equal(core.isUsable(core.normalizeCapture(CAPTURES[2])), false);
  assert.equal(core.isUsable(core.normalizeCapture(CAPTURES[1])), true);
});

test('bundle ids follow the same slug-plus-8-chars shape', () => {
  const core = loadBundle();
  assert.equal(core.makeId('One-Pot Mujadara & Leeks!', 'bc098d29-1111-2222'), 'one-pot-mujadara-leeks-bc098d29');
  assert.equal(core.makeId('One-Pot Mujadara & Leeks!', 'bc098d29-1111-2222'), server.makeId('One-Pot Mujadara & Leeks!', 'bc098d29-1111-2222'));
});
