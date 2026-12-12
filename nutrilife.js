'use strict';

const config = require('../config');
const { safeJsonParse } = require('../utils/validation');
const { logAiActivity } = require('../db/database');

const ALLERGEN_KEYWORDS = {
  Dairy: ['milk', 'paneer', 'curd', 'yogurt', 'ghee', 'butter', 'cheese', 'cream', 'khoya'],
  Gluten: ['wheat', 'atta', 'maida', 'roti', 'chapati', 'naan', 'paratha', 'bread', 'pasta', 'semolina', 'suji'],
  Peanuts: ['peanut', 'groundnut', 'moongphali'],
  'Tree Nuts': ['cashew', 'almond', 'pistachio', 'walnut', 'kaju', 'badam'],
  Soy: ['soy', 'soya', 'tofu'],
  Eggs: ['egg', 'anda'],
  Fish: ['fish', 'prawn', 'shrimp', 'seafood'],
  Sesame: ['sesame', 'til', 'tahini']
};

const FOOD_GROUP_KEYWORDS = {
  Carbohydrates: ['rice', 'wheat', 'atta', 'roti', 'chapati', 'millet', 'bread', 'pulao', 'khichdi', 'potato', 'aloo', 'pasta', 'poha'],
  Protein: ['dal', 'lentil', 'paneer', 'bean', 'rajma', 'chickpea', 'chana', 'soy', 'tofu', 'egg', 'chicken', 'fish', 'curd'],
  'Dietary Fiber': ['vegetable', 'sabzi', 'carrot', 'pea', 'bean', 'greens', 'spinach', 'palak', 'millet', 'salad', 'lentil']
};

/**
 * Agent 5: NutriLife Agent
 * Displays verified nutritional info, ingredients, dietary suitability, food groups, and allergens
 * ONLY when supported by verified provider data. Clearly communicates missing data.
 */
function analyzeListingNutrition(listing) {
  const tags = safeJsonParse(listing.dietary_tags, []);
  const verifiedAllergens = safeJsonParse(listing.allergens, null);
  const nutrition = safeJsonParse(listing.nutrition_info, null);
  const ingredientsText = (listing.ingredients || '').trim();
  const combinedText = `${listing.title || ''} ${listing.description || ''} ${ingredientsText}`.toLowerCase();

  const hasVerifiedIngredients = ingredientsText.length > 0;
  const hasVerifiedNutrition = Boolean(
    nutrition &&
    typeof nutrition === 'object' &&
    nutrition.verified === true &&
    (nutrition.calories_kcal != null || nutrition.protein_g != null)
  );

  // Detect potential allergens ONLY from verified ingredients or explicit verified allergens
  const detectedAllergens = new Set(Array.isArray(verifiedAllergens) ? verifiedAllergens : []);
  if (hasVerifiedIngredients) {
    const lower = ingredientsText.toLowerCase();
    for (const [allergen, words] of Object.entries(ALLERGEN_KEYWORDS)) {
      if (words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower))) {
        detectedAllergens.add(allergen);
      }
    }
  }

  // Qualitative food-group overview (never invents numeric calories/grams)
  const qualitativeFoodGroups = [];
  for (const [group, words] of Object.entries(FOOD_GROUP_KEYWORDS)) {
    if (words.some((w) => new RegExp(`\\b${w}`, 'i').test(combinedText))) {
      qualitativeFoodGroups.push(group);
    }
  }

  const dietaryCompatibility = [];
  if (listing.category === 'Veg' || tags.includes('Veg')) dietaryCompatibility.push('Vegetarian');
  if (listing.category === 'Vegan' || tags.includes('Vegan')) dietaryCompatibility.push('Vegan');
  for (const tag of tags) {
    if (!dietaryCompatibility.includes(tag)) dietaryCompatibility.push(tag);
  }

  const missingDataWarnings = [];
  if (!hasVerifiedIngredients) {
    missingDataWarnings.push('Verified ingredient list was not provided; allergen screening cannot be guaranteed.');
  }
  if (!hasVerifiedNutrition) {
    missingDataWarnings.push('Exact calorie and macronutrient values were not provided/verified by the food provider.');
  }
  missingDataWarnings.push('Please verify ingredients and allergens directly with the food provider. NutriLife does not certify food safety or provide medical advice.');

  return {
    agent: 'NutriLife Agent',
    listing_id: listing.id,
    title: listing.title,
    category: listing.category,
    dietary_compatibility: dietaryCompatibility,
    qualitative_food_groups: qualitativeFoodGroups,
    has_verified_ingredients: hasVerifiedIngredients,
    ingredients: hasVerifiedIngredients ? ingredientsText : null,
    potential_allergens: (hasVerifiedIngredients || Array.isArray(verifiedAllergens))
      ? Array.from(detectedAllergens)
      : null,
    has_verified_nutrition: hasVerifiedNutrition,
    nutrition_info: hasVerifiedNutrition ? nutrition : null,
    missing_data_warnings: missingDataWarnings
  };
}

/**
 * Answers a user's food and nutrition question grounded in listing facts (if selected)
 * using gemini-4-hydrogen when GEMINI_API_KEY is configured, or the grounded rule engine.
 */
async function answerNutritionQuestion(db, { listingId = null, question = '', dietaryPreference = '', userId = null } = {}) {
  const started = Date.now();
  const cleanQ = String(question || '').trim().slice(0, 400);
  if (!cleanQ) {
    throw Object.assign(new Error('Please enter a food or nutrition question.'), { status: 400 });
  }

  let listingAnalysis = null;
  if (listingId) {
    const listingRow = db.prepare(`SELECT * FROM food_listings WHERE id = ?`).get(Number(listingId));
    if (listingRow) {
      listingAnalysis = analyzeListingNutrition(listingRow);
    }
  }

  // Optional Gemini 4 Hydrogen API enhancement when GEMINI_API_KEY is explicitly configured
  if (config.GEMINI_API_KEY) {
    try {
      const prompt = [
        'You are NutriLife, an honest food-information assistant on BiteBridge.',
        'RULES: Never invent nutritional numbers that are not provided. Never claim food is safe to eat or suitable for medical conditions.',
        'Clearly state when ingredient or nutrition data is missing, and remind the user to verify ingredients/allergens with the provider.',
        listingAnalysis ? `Selected listing verified data: ${JSON.stringify(listingAnalysis)}` : 'No specific listing selected.',
        dietaryPreference ? `User dietary preference: ${dietaryPreference}` : '',
        `User question: ${cleanQ}`
      ].filter(Boolean).join('\n');

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${encodeURIComponent(config.GEMINI_API_KEY)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 280, temperature: 0.2 }
          })
        }
      );
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          logAiActivity(
            db,
            'NutriLife Agent',
            'NUTRITION_QA_GEMINI',
            userId,
            `listingId=${listingId || 'none'}, q=${cleanQ.slice(0, 80)}`,
            'mode=gemini-4-hydrogen',
            Date.now() - started
          );
          return {
            agent: 'NutriLife Agent',
            mode: 'gemini-4-hydrogen',
            answer: text.trim(),
            listing_analysis: listingAnalysis,
            disclaimer: 'Informational guidance only; verify allergens and freshness directly with the food provider.'
          };
        }
      }
    } catch {
      // Fall through cleanly to deterministic grounded baseline
    }
  }

  const qLower = cleanQ.toLowerCase();
  const parts = [];

  if (listingAnalysis) {
    parts.push(`Regarding "${listingAnalysis.title}" (${listingAnalysis.category}):`);
    if (listingAnalysis.qualitative_food_groups.length) {
      parts.push(`Based on the description/ingredients, this meal appears to contain ${listingAnalysis.qualitative_food_groups.join(', ').toLowerCase()}.`);
    }

    if (qLower.includes('allergen') || qLower.includes('allergy') || qLower.includes('nut') || qLower.includes('dairy') || qLower.includes('gluten') || qLower.includes('milk')) {
      if (listingAnalysis.potential_allergens !== null) {
        parts.push(
          listingAnalysis.potential_allergens.length > 0
            ? `Based on provider-entered ingredient/allergen data, potential allergens flagged: ${listingAnalysis.potential_allergens.join(', ')}.`
            : 'No common allergens were detected in the provider-entered ingredient list, though cross-contamination cannot be ruled out.'
        );
      } else {
        parts.push('The provider has not supplied a verified ingredient or allergen list for this meal, so allergens cannot be confirmed.');
      }
    }

    if (qLower.includes('calorie') || qLower.includes('protein') || qLower.includes('carb') || qLower.includes('fat') || qLower.includes('macro') || qLower.includes('nutrition')) {
      if (listingAnalysis.has_verified_nutrition) {
        const n = listingAnalysis.nutrition_info;
        parts.push(
          `Verified provider nutrition per serving: ${n.calories_kcal ?? 'N/A'} kcal, Protein ${n.protein_g ?? 'N/A'} g, Carbs ${n.carbs_g ?? 'N/A'} g, Fat ${n.fat_g ?? 'N/A'} g.`
        );
      } else {
        parts.push('Verified calorie and macronutrient figures were not entered by the provider for this listing, so NutriLife will not guess or invent numbers.');
      }
    }

    if (qLower.includes('ingredient') || qLower.includes('what is in') || qLower.includes('made of')) {
      parts.push(
        listingAnalysis.has_verified_ingredients
          ? `Provider-listed ingredients: ${listingAnalysis.ingredients}.`
          : 'No verified ingredient list was supplied for this meal; only the description is available.'
      );
    }

    if (qLower.includes('vegan') || qLower.includes('veg') || qLower.includes('diet') || qLower.includes('jain')) {
      parts.push(
        `Listed category: ${listingAnalysis.category}. Dietary tags: ${
          listingAnalysis.dietary_compatibility.length ? listingAnalysis.dietary_compatibility.join(', ') : 'None specified'
        }.`
      );
    }

    parts.push('Please verify the ingredients and allergens directly with the food provider.');
  } else {
    if (qLower.includes('protein') || qLower.includes('veg') || qLower.includes('vegan')) {
      parts.push('For affordable vegetarian or vegan protein on BiteBridge, look for meals containing lentils (dal), chickpeas, rajma, soy/tofu, or paneer (for vegetarians). Pairing grains like rice or roti with legumes provides complementary amino acids.');
    } else if (qLower.includes('allergen') || qLower.includes('safe')) {
      parts.push('Only rely on listings that specify verified ingredients and allergens. BiteBridge does not certify food safety or allergen absence when ingredient data is missing—always check directly with the provider.');
    } else {
      parts.push('Select any listed meal to inspect its verified ingredients, dietary tags, allergens, and nutrition details. General tip: combine complex carbohydrates (roti, rice, millets) with protein (dal, legumes, dairy, eggs) and vegetables for balanced nourishment.');
    }
  }

  if (dietaryPreference) {
    parts.push(`Active dietary note (${dietaryPreference}): use the Explore diet filter to narrow listings matching your preference.`);
  }

  logAiActivity(
    db,
    'NutriLife Agent',
    'NUTRITION_QA_GROUNDED',
    userId,
    `listingId=${listingId || 'none'}, q=${cleanQ.slice(0, 80)}`,
    'mode=grounded-rule-engine',
    Date.now() - started
  );

  return {
    agent: 'NutriLife Agent',
    mode: 'grounded-rule-engine',
    answer: parts.join(' '),
    listing_analysis: listingAnalysis,
    disclaimer: 'Informational guidance only; please verify ingredients and allergens directly with the food provider.'
  };
}

module.exports = {
  analyzeListingNutrition,
  answerNutritionQuestion
};
