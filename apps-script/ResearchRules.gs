/**
 * RESEARCH RULES - one place to update how the app researches a wine.
 * Source of truth for the rules: the saved wine-csv-upload skill (wine research thread).
 * When the rules change, edit THIS file only, paste it into Apps Script, and redeploy.
 *
 * What the app does NOT do (on purpose): critic scores (personalScore). Search cannot
 * open and read critic pages, so those stay blank. Use the skill in chat for scored wines.
 */
const RESEARCH_RULES_VERSION = '2026-12-04';

/** Quick reference for food pairings when none are stated. */
const FOOD_REFERENCE =
  'Bold red: Grilled steak; Braised lamb; Game meats; Aged cheese; Dark chocolate. ' +
  'Medium red: Roasted chicken; Pork; Duck; Mushroom dishes; Semi-hard cheese. ' +
  'Light red: Salmon; Tuna; Charcuterie; Soft cheese; Tomato-based dishes. ' +
  'Full-bodied white: Lobster; Scallops; Creamy pasta; Roasted chicken; Brie. ' +
  'Light white: Oysters; Sushi; Salads; Goat cheese; Asian cuisine. ' +
  'Sparkling: Caviar; Fried foods; Shellfish; Salty snacks; Fruit desserts. ' +
  'Fortified: Cured meats; Blue cheese; Nuts; Foie gras; Chocolate desserts.';

/** Rules text added to the research prompt. */
function researchRulesPrompt_() {
  return 'RULES (strict, version ' + RESEARCH_RULES_VERSION + '):\n' +
    '- Use only pages about this exact producer, wine AND vintage. Ignore other vintages, other cuvees (for example Riserva vs base) and sibling wines.\n' +
    '- Placeholders such as "XX", "1900-1900" or "No reviews" are not data. If a value is not stated by a source you found, return null. A blank is correct. A wrong value is worse than a blank. Never fill from memory.\n' +
    '- drinkWindowStart and drinkWindowEnd: calendar years only. Prefer the producer\'s own cellaring advice (windowBasis "producer"; convert "drink within X years" only if the producer states the number). Otherwise use the regional specialist critic or outlet (windowBasis "critic", windowBy = the outlet). Put any other critics\' windows in otherWindows as short text with their names. Tim Atkin windows go in otherWindows marked "Atkin (flagged)" and are never the main window. Platter\'s never gives a window. For NV wines return null unless a dated tasting gives a window.\n' +
    '- tastingNotes: 40 to 60 words in your own words (paraphrase, do not copy), only from a note by a named critic, producer or retailer for this vintage. tastingBy = who. Otherwise null. No commas; use "and" or full stops.\n' +
    '- foodPairings: plain food words separated by semicolons. Prefer pairings stated by the producer or a critic (pairingBasis "stated"). If none are stated, choose from this list by style and set pairingBasis "estimated": ' + FOOD_REFERENCE + '\n' +
    '- type (Red, White, Rosé, Sparkling, Fortified, Dessert), country, region, subRegion, appellation, varietal: only to fill gaps, only if a source states them. Otherwise null.\n' +
    '- Do NOT return any critic score or rating.\n';
}

/**
 * Regional table (fallback for the drinking window only; ranges are Tracy's).
 * `test(has, type)` gets a function that checks words in the wine's details.
 * Rules never apply to NV wines. Order matters: first match wins.
 */
const REGIONAL_TABLE = [
  { rule: 'SA old-vine Chenin Blanc', lo: 5, hi: 10, test: function (has) { return has('south africa') && has('chenin') && has('old vine'); } },
  { rule: 'SA Chardonnay (Walker Bay / HEA)', lo: 5, hi: 10, test: function (has) { return has('south africa') && has('chardonnay') && (has('walker bay') || has('hemel')); } },
  { rule: 'SA Chardonnay (other)', lo: 3, hi: 6, test: function (has) { return has('south africa') && has('chardonnay'); } },
  { rule: 'SA Sauvignon Blanc', lo: 1, hi: 3, test: function (has) { return has('south africa') && has('sauvignon blanc'); } },
  { rule: 'Viognier / Albarino / Colombard', lo: 1, hi: 3, test: function (has) { return has('viognier') || has('albari') || has('colombard'); } },
  { rule: 'Bordeaux GC', lo: 10, hi: 30, test: function (has) { return has('bordeaux') && (has('grand cru class') || has('1er cru class') || has('premier cru class')); } },
  { rule: 'Bordeaux Cru Bourgeois', lo: 5, hi: 15, test: function (has) { return has('bordeaux') && has('cru bourgeois'); } },
  { rule: 'Burgundy GC Chardonnay', lo: 5, hi: 15, test: function (has) { return has('burgundy') && has('chardonnay') && has('grand cru'); } },
  { rule: 'Burgundy PC Chardonnay', lo: 5, hi: 12, test: function (has) { return has('burgundy') && has('chardonnay') && (has('premier cru') || has('1er cru')); } },
  { rule: 'Barolo / Barbaresco', lo: 8, hi: 25, test: function (has) { return has('barolo') || has('barbaresco'); } },
  { rule: 'Vintage Port', lo: 20, hi: 50, test: function (has, type) { return type === 'Fortified' && has('vintage port'); } },
  { rule: 'Generic whites', lo: 2, hi: 5, test: function (has, type) { return type === 'White'; } }
  // Not included: "Napa Cab premium" needs a quality judgement the app cannot make safely.
];

/** Returns {start, end, rule} or null. Needs a real vintage year. */
function estimateWindow_(w, vint) {
  const t = [w.wineName, w.producer, w.designation, w.appellation, w.region, w.country, w.varietal].join(' ').toLowerCase();
  const has = function (x) { return t.indexOf(x) !== -1; };
  for (let i = 0; i < REGIONAL_TABLE.length; i++) {
    const row = REGIONAL_TABLE[i];
    if (row.test(has, w.type)) {
      return { start: vint + row.lo, end: vint + row.hi, rule: row.rule + ' +' + row.lo + '-' + row.hi + 'yr from vintage' };
    }
  }
  return null;
}
