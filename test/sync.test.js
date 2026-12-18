// Importing recipes from the published copy back into the local book.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Must be set before the store is loaded.
process.env.RECIPE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-sync-'));
const store = require('../server/lib/store');
const { importMissing } = require('../server/lib/sync');

const recipe = (id, extra = {}) => ({
  id, title: `Recipe ${id}`, ingredients: ['1 egg'], instructionsOriginal: ['Cook.'], madeDates: [], createdAt: '2026-01-01T00:00:00Z', ...extra,
});

test.after(() => fs.rmSync(process.env.RECIPE_DATA_DIR, { recursive: true, force: true }));

test('imports recipes it does not have and leaves existing ones alone', () => {
  store.saveRecipe(recipe('have', { title: 'Edited locally', madeDates: ['2026-02-02'] }));
  const imported = importMissing([recipe('have', { title: 'Remote copy' }), recipe('brand-new')]);
  assert.deepEqual(imported, ['brand-new']);
  assert.equal(store.getRecipe('have').title, 'Edited locally');
  assert.deepEqual(store.getRecipe('have').madeDates, ['2026-02-02']);
  assert.equal(store.getRecipe('brand-new').title, 'Recipe brand-new');
});

test('a recipe deleted locally is not brought back', () => {
  store.saveRecipe(recipe('gone-soon'));
  assert.equal(store.deleteRecipe('gone-soon'), true);
  assert.deepEqual(importMissing([recipe('gone-soon')]), []);
  assert.equal(store.getRecipe('gone-soon'), null);
});

test('never carries cooking history in from the public copy', () => {
  importMissing([recipe('has-dates', { madeDates: ['2026-03-03'] })]);
  assert.deepEqual(store.getRecipe('has-dates').madeDates, []);
});

test('refuses ids that could escape the data folder, and malformed recipes', () => {
  const imported = importMissing([
    recipe('../evil'), recipe('a/b'), recipe('UPPER'), recipe(''),
    { id: 'no-ingredients', title: 't', ingredients: [], instructionsOriginal: ['x'] },
    { id: 'no-title', title: '  ', ingredients: ['x'], instructionsOriginal: ['x'] },
    null, 'junk',
  ]);
  assert.deepEqual(imported, []);
  assert.equal(fs.existsSync(path.join(process.env.RECIPE_DATA_DIR, '..', 'evil.json')), false);
});

test('the tombstone file is not mistaken for a recipe', () => {
  assert.ok(fs.existsSync(path.join(process.env.RECIPE_DATA_DIR, 'deleted-ids.txt')));
  assert.ok(store.listRecipes().every((r) => typeof r.id === 'string'));
});
