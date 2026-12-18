const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { makeId } = require('./recipe-build');

// RECIPE_DATA_DIR exists so tests can point the store at a scratch folder.
const DATA_DIR = process.env.RECIPE_DATA_DIR || path.join(__dirname, '..', 'data', 'recipes');

// Ids deleted here, one per line. Recipes can also arrive from the published
// copy on GitHub (see sync.js); without this, deleting one locally would just
// get it re-imported on the next sync. Not .json, so listRecipes ignores it.
const TOMBSTONE_FILE = path.join(DATA_DIR, 'deleted-ids.txt');

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function filePathFor(id) {
  return path.join(DATA_DIR, `${id}.json`);
}

function listRecipes() {
  ensureDir();
  return fs.readdirSync(DATA_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8'));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function getRecipe(id) {
  ensureDir();
  const file = filePathFor(id);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function saveRecipe(recipe) {
  ensureDir();
  const id = recipe.id || makeId(recipe.title, crypto.randomUUID());
  const toSave = { ...recipe, id };
  fs.writeFileSync(filePathFor(id), JSON.stringify(toSave, null, 2));
  return toSave;
}

function deletedIds() {
  try {
    return new Set(fs.readFileSync(TOMBSTONE_FILE, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

function deleteRecipe(id) {
  const file = filePathFor(id);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    ensureDir();
    fs.appendFileSync(TOMBSTONE_FILE, `${id}\n`);
    return true;
  }
  return false;
}

module.exports = { listRecipes, getRecipe, saveRecipe, deleteRecipe, deletedIds, DATA_DIR };
