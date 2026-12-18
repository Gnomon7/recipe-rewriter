// Turns a raw capture (what extension/content.js sends) into a stored recipe.
// Shared by the server's /ingest route and the extension's direct-to-GitHub
// path (bundled into extension/vendor/recipe-core.js by
// scripts/build-extension.js), so a recipe looks the same whichever way it
// was saved. Pure functions only -- no Node or browser APIs.

const { cleanText, cleanList } = require('./normalize');
const { deriveIngredientTags, mergeTags } = require('./tags');

const MISSING_RECIPE_ERROR =
  'Could not find ingredients and instructions on this page. This site may not use standard recipe markup.';

function slugify(title) {
  const slug = String(title || 'recipe')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 60);
  return slug || 'recipe';
}

// `uuid` is passed in (crypto.randomUUID() in both Node and the extension) so
// this module stays free of platform APIs.
function makeId(title, uuid) {
  return `${slugify(title)}-${String(uuid).slice(0, 8)}`;
}

function normalizeCapture(body) {
  body = body || {};
  return {
    title: cleanText(body.title) || 'Untitled recipe',
    ingredients: cleanList(body.ingredients),
    instructionsOriginal: cleanList(body.instructions),
    sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : '',
    image: typeof body.image === 'string' ? body.image : '',
    sourceTags: cleanList(body.tags),
    calories: Number.isFinite(body.calories) ? Math.round(body.calories) : null,
  };
}

function isUsable(capture) {
  return capture.ingredients.length > 0 && capture.instructionsOriginal.length > 0;
}

function assembleRecipe(capture, { instructionsRewritten, rewriteError = null } = {}) {
  return {
    title: capture.title,
    sourceUrl: capture.sourceUrl,
    image: capture.image,
    ingredients: capture.ingredients,
    instructionsOriginal: capture.instructionsOriginal,
    instructionsRewritten: instructionsRewritten || capture.instructionsOriginal,
    rewriteError,
    tags: mergeTags([capture.sourceTags, deriveIngredientTags(capture.ingredients)]),
    calories: capture.calories,
    madeDates: [],
    createdAt: new Date().toISOString(),
  };
}

module.exports = { MISSING_RECIPE_ERROR, slugify, makeId, normalizeCapture, isUsable, assembleRecipe };
