// What the public export contains -- and, importantly, what it leaves out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.RECIPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-pub-data-'));
const docs = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-pub-docs-'));
const store = require('../server/lib/store');
const { publish } = require('../scripts/publish');

test.after(() => {
  fs.rmSync(process.env.RECIPE_DATA_DIR, { recursive: true, force: true });
  fs.rmSync(docs, { recursive: true, force: true });
});

test('the public export includes every recipe but never the owner\'s cooking history', () => {
  store.saveRecipe({ id: 'older', title: 'Older', ingredients: ['1 egg'], instructionsOriginal: ['Cook.'], madeDates: ['2026-01-05', '2026-02-06'], createdAt: '2026-01-01T00:00:00Z' });
  store.saveRecipe({ id: 'newer', title: 'Newer', ingredients: ['1 egg'], instructionsOriginal: ['Cook.'], madeDates: [], createdAt: '2026-03-01T00:00:00Z' });

  const { count } = publish({ docsDir: docs });
  const exported = JSON.parse(fs.readFileSync(path.join(docs, 'data', 'recipes.json'), 'utf8'));

  assert.equal(count, 2);
  assert.deepEqual(exported.map((r) => r.id), ['newer', 'older'], 'newest first');
  assert.ok(exported.every((r) => !('madeDates' in r)));
  assert.doesNotMatch(fs.readFileSync(path.join(docs, 'data', 'recipes.json'), 'utf8'), /2026-01-05/);
  // ...while the private local copy keeps them.
  assert.deepEqual(store.getRecipe('older').madeDates, ['2026-01-05', '2026-02-06']);
});

test('the export writes the static pages with static mode switched on', () => {
  const index = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
  assert.match(index, /RECIPE_BOOK_STATIC = true/);
  assert.doesNotMatch(index, /class="env-local"/);
});
