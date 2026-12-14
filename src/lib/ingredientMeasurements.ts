import type { Ingredient, MeasurementSystem, Recipe } from "../types";

export const US_CUP_ML = 240;
export const US_TBSP_ML = 15;
export const US_TSP_ML = 5;
export const GRAMS_PER_OZ = 28.3495;
export const GRAMS_PER_LB = 453.592;
export const GRAMS_PER_BUTTER_STICK = 113.4;

export type ConversionConfidence = "exact" | "table" | "fallback" | "unconvertible";

export interface DualMeasurementExtraction {
  cleanedName: string;
  gramAmount?: number;
  volumeAmount?: number;
  volumeUnit?: string;
}

export interface ComputedIngredientMeasurement {
  cleanedName: string;
  gramAmount?: number;
  gramSource?: "source";
  volumeAmount?: number;
  volumeUnit?: string;
  volumeSource?: "source";
  confidence: ConversionConfidence;
}

export interface EnrichedIngredientsResult {
  ingredients: Ingredient[];
  defaultUnitSystem: MeasurementSystem;
  fallbackIndices: number[];
}

const UNICODE_FRACTIONS: Record<string, number> = {
  "¼": 0.25,
  "½": 0.5,
  "¾": 0.75,
  "⅐": 1 / 7,
  "⅑": 1 / 9,
  "⅒": 0.1,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "⅕": 0.2,
  "⅖": 0.4,
  "⅗": 0.6,
  "⅘": 0.8,
  "⅙": 1 / 6,
  "⅚": 5 / 6,
  "⅛": 0.125,
  "⅜": 0.375,
  "⅝": 0.625,
  "⅞": 0.875,
};

const METRIC_WEIGHT_UNITS = new Set([
  "g",
  "gram",
  "grams",
  "kg",
  "kilogram",
  "kilograms",
  "kilo",
  "kilos",
  "mg",
  "milligram",
  "milligrams",
]);

const IMPERIAL_WEIGHT_UNITS = new Set([
  "oz",
  "ounce",
  "ounces",
  "lb",
  "lbs",
  "pound",
  "pounds",
]);

const US_VOLUME_TO_ML: Record<string, number> = {
  tsp: US_TSP_ML,
  tsps: US_TSP_ML,
  teaspoon: US_TSP_ML,
  teaspoons: US_TSP_ML,
  t: US_TSP_ML,
  tbsp: US_TBSP_ML,
  tbsps: US_TBSP_ML,
  tbs: US_TBSP_ML,
  tablespoon: US_TBSP_ML,
  tablespoons: US_TBSP_ML,
  "fl oz": 30,
  "fl. oz": 30,
  "fl. oz.": 30,
  "fluid oz": 30,
  "fluid ounce": 30,
  "fluid ounces": 30,
  cup: US_CUP_ML,
  cups: US_CUP_ML,
  c: US_CUP_ML,
  pt: 480,
  pint: 480,
  pints: 480,
  qt: 960,
  quart: 960,
  quarts: 960,
  gal: 3840,
  gallon: 3840,
  gallons: 3840,
};

const METRIC_VOLUME_TO_ML: Record<string, number> = {
  ml: 1,
  milliliter: 1,
  milliliters: 1,
  millilitre: 1,
  millilitres: 1,
  dl: 100,
  deciliter: 100,
  deciliters: 100,
  decilitre: 100,
  decilitres: 100,
  l: 1000,
  liter: 1000,
  liters: 1000,
  litre: 1000,
  litres: 1000,
};

const CONTAINER_UNITS = new Set([
  "can",
  "cans",
  "jar",
  "jars",
  "bottle",
  "bottles",
  "package",
  "packages",
  "pkg",
  "pkgs",
  "packet",
  "packets",
  "bag",
  "bags",
  "box",
  "boxes",
  "pouch",
  "pouches",
  "tin",
  "tins",
  "carton",
  "cartons",
  "container",
  "containers",
  "tube",
  "tubes",
  "bunch",
  "bunches",
  "head",
  "heads",
  "block",
  "blocks",
]);

function normalizeUnitKey(unit: string | undefined | null): string {
  return (unit || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/g, "")
    .replace(/\s+/g, " ");
}

export function isMetricWeightUnit(unit: string | undefined | null): boolean {
  return METRIC_WEIGHT_UNITS.has(normalizeUnitKey(unit));
}

export function isImperialWeightUnit(unit: string | undefined | null): boolean {
  return IMPERIAL_WEIGHT_UNITS.has(normalizeUnitKey(unit));
}

export function isUsVolumeUnit(unit: string | undefined | null): boolean {
  return normalizeUnitKey(unit) in US_VOLUME_TO_ML;
}

export function isMetricVolumeUnit(unit: string | undefined | null): boolean {
  return normalizeUnitKey(unit) in METRIC_VOLUME_TO_ML;
}

export function isContainerUnit(unit: string | undefined | null): boolean {
  return CONTAINER_UNITS.has(normalizeUnitKey(unit));
}

function isButterStick(unit: string | undefined | null, name: string): boolean {
  const u = normalizeUnitKey(unit);
  if (u !== "stick" && u !== "sticks") return false;
  return /\b(?:butter|margarine)\b/i.test(name);
}

function isStandaloneHeaderRow(ing: Ingredient): boolean {
  if ((ing.amount || 0) !== 0 || (ing.unit || "").trim() !== "") return false;
  return (ing.name || "").trim().endsWith(":");
}

/**
 * Culinary density table in grams per US cup (240 ml).
 * Sourced from King Arthur Baking, USDA FoodData Central, and Serious Eats.
 * Entries are matched in order — more specific phrases MUST appear before generic ones.
 */
interface DensityRule {
  pattern: RegExp;
  gramsPerCup: number;
}

const CULINARY_DENSITY_RULES: DensityRule[] = [
  // === FLOURS & STARCHES ===
  { pattern: /\b(?:almond\s+flour|almond\s+meal)\b/i, gramsPerCup: 96 },
  { pattern: /\b(?:coconut\s+flour)\b/i, gramsPerCup: 112 },
  { pattern: /\b(?:cake\s+flour|pastry\s+flour)\b/i, gramsPerCup: 114 },
  { pattern: /\b(?:bread\s+flour|high[- ]gluten\s+flour|strong\s+flour|00\s+flour|tipo\s+00)\b/i, gramsPerCup: 127 },
  { pattern: /\b(?:whole\s+wheat\s+flour|wholemeal\s+flour|atta|chapati\s+flour)\b/i, gramsPerCup: 120 },
  { pattern: /\b(?:chickpea\s+flour|gram\s+flour|besan)\b/i, gramsPerCup: 92 },
  { pattern: /\b(?:rice\s+flour|glutinous\s+rice\s+flour)\b/i, gramsPerCup: 158 },
  { pattern: /\b(?:corn\s*starch|cornflour|corn\s+flour|potato\s+starch|tapioca\s+starch|arrowroot)\b/i, gramsPerCup: 128 },
  { pattern: /\b(?:cornmeal|polenta|grits|semolina|sooji|suji|rava)\b/i, gramsPerCup: 165 },
  { pattern: /\b(?:rye\s+flour|buckwheat\s+flour|spelt\s+flour)\b/i, gramsPerCup: 110 },
  { pattern: /\b(?:oat\s+flour)\b/i, gramsPerCup: 92 },
  { pattern: /\b(?:self[- ]rising\s+flour|all[- ]purpose\s+flour|plain\s+flour|unbleached\s+flour|white\s+flour|flour)\b/i, gramsPerCup: 120 },
  { pattern: /\b(?:cocoa\s+powder|dutch[- ]process(?:ed)?\s+cocoa|unsweetened\s+cocoa|cacao\s+powder)\b/i, gramsPerCup: 85 },
  { pattern: /\b(?:panko)\b/i, gramsPerCup: 60 },
  { pattern: /\b(?:bread\s*crumbs?|cracker\s+crumbs?)\b/i, gramsPerCup: 108 },
  { pattern: /\b(?:graham\s+cracker\s+crumbs?|cookie\s+crumbs?|biscuit\s+crumbs?)\b/i, gramsPerCup: 100 },
  { pattern: /\b(?:rolled\s+oats|old[- ]fashioned\s+oats|quick\s+oats|oats)\b/i, gramsPerCup: 90 },
  { pattern: /\b(?:steel[- ]cut\s+oats)\b/i, gramsPerCup: 156 },

  // === SUGARS & SWEETENERS ===
  { pattern: /\b(?:powdered\s+sugar|confectioners['’]?\s+sugar|icing\s+sugar)\b/i, gramsPerCup: 115 },
  { pattern: /\b(?:light\s+brown\s+sugar|dark\s+brown\s+sugar|brown\s+sugar|muscovado|demerara|turbinado)\b/i, gramsPerCup: 213 },
  { pattern: /\b(?:jaggery|gur|palm\s+sugar|coconut\s+sugar)\b/i, gramsPerCup: 190 },
  { pattern: /\b(?:granulated\s+sugar|white\s+sugar|caster\s+sugar|superfine\s+sugar|cane\s+sugar|sugar)\b/i, gramsPerCup: 200 },
  { pattern: /\b(?:pomegranate\s+molasses|molasses|treacle|golden\s+syrup|corn\s+syrup|glucose\s+syrup|honey)\b/i, gramsPerCup: 340 },
  { pattern: /\b(?:maple\s+syrup|agave(?:\s+nectar|\s+syrup)?|simple\s+syrup|date\s+syrup)\b/i, gramsPerCup: 315 },
  { pattern: /\b(?:jam|jelly|marmalade|preserves|fruit\s+compote)\b/i, gramsPerCup: 320 },

  // === CHOCOLATE & BAKING ADD-INS ===
  { pattern: /\b(?:chocolate\s+chips?|chocolate\s+chunks?|chopped\s+chocolate|chocolate\s+morsels?|butterscotch\s+chips?|peanut\s+butter\s+chips?)\b/i, gramsPerCup: 170 },
  { pattern: /\b(?:mini\s+marshmallows?|marshmallows?)\b/i, gramsPerCup: 50 },
  { pattern: /\b(?:shredded\s+coconut|desiccated\s+coconut|coconut\s+flakes?)\b/i, gramsPerCup: 85 },
  { pattern: /\b(?:raisins?|sultanas?|dried\s+cranberries|currants?|dried\s+cherries|chopped\s+dates|dates|barberries|zereshk)\b/i, gramsPerCup: 150 },

  // === NUT BUTTERS, TAHINI & PASTES (before butter / nuts / milk!) ===
  { pattern: /\b(?:peanut\s+butter|almond\s+butter|cashew\s+butter|sunflower\s+seed\s+butter|cookie\s+butter|biscoff|nutella|hazelnut\s+spread)\b/i, gramsPerCup: 258 },
  { pattern: /\b(?:tahini|sesame\s+paste)\b/i, gramsPerCup: 240 },
  { pattern: /\b(?:miso(?:\s+paste)?|gochujang|doenjang|doubanjiang|harissa(?:\s+paste)?|sambal(?:\s+oelek)?|chili\s+paste|chilli\s+paste)\b/i, gramsPerCup: 265 },
  { pattern: /\b(?:tomato\s+paste|tamarind\s+(?:paste|concentrate|pulp))\b/i, gramsPerCup: 260 },
  { pattern: /\b(?:ginger[- ]garlic\s+paste|garlic\s+paste|ginger\s+paste|curry\s+paste|red\s+curry\s+paste|green\s+curry\s+paste)\b/i, gramsPerCup: 240 },
  { pattern: /\b(?:pesto)\b/i, gramsPerCup: 230 },

  // === FATS & OILS ===
  { pattern: /\b(?:ghee|clarified\s+butter)\b/i, gramsPerCup: 220 },
  { pattern: /\b(?:unsalted\s+butter|salted\s+butter|browned?\s+butter|melted\s+butter|butter|margarine)\b/i, gramsPerCup: 227 },
  { pattern: /\b(?:shortening|coconut\s+oil)\b/i, gramsPerCup: 205 },
  { pattern: /\b(?:olive\s+oil|avocado\s+oil|vegetable\s+oil|canola\s+oil|neutral\s+oil|sunflower\s+oil|grapeseed\s+oil|peanut\s+oil|sesame\s+oil|mustard\s+oil|chili\s+oil|cooking\s+oil|oil)\b/i, gramsPerCup: 218 },

  // === DAIRY & CHEESES ===
  { pattern: /\b(?:sweetened\s+condensed\s+milk|condensed\s+milk)\b/i, gramsPerCup: 306 },
  { pattern: /\b(?:evaporated\s+milk)\b/i, gramsPerCup: 252 },
  { pattern: /\b(?:khoya|khoa|mawa)\b/i, gramsPerCup: 180 },
  { pattern: /\b(?:cream\s+cheese|mascarpone|ricotta|labneh|paneer\s+crumbled|cottage\s+cheese)\b/i, gramsPerCup: 227 },
  { pattern: /\b(?:greek\s+yogurt|plain\s+yogurt|yogurt|dahi|curd|sour\s+cream|cr[eè]me\s+fra[îi]che)\b/i, gramsPerCup: 245 },
  { pattern: /\b(?:heavy\s+whipping\s+cream|heavy\s+cream|whipping\s+cream|double\s+cream|half[- ]and[- ]half|light\s+cream|cream)\b/i, gramsPerCup: 238 },
  { pattern: /\b(?:coconut\s+cream)\b/i, gramsPerCup: 240 },
  { pattern: /\b(?:coconut\s+milk|buttermilk|whole\s+milk|skim\s+milk|oat\s+milk|almond\s+milk|soy\s+milk|milk)\b/i, gramsPerCup: 244 },
  { pattern: /\b(?:parmesan|parmigiano|pecorino(?:\s+romano)?|romano|grated\s+cheese)\b/i, gramsPerCup: 90 },
  { pattern: /\b(?:feta|cotija|goat\s+cheese|blue\s+cheese|queso\s+fresco)\b/i, gramsPerCup: 150 },
  { pattern: /\b(?:mozzarella|cheddar|gruy[eè]re|monterey\s+jack|pepper\s+jack|swiss\s+cheese|fontina|provolone|gouda|shredded\s+cheese|cheese)\b/i, gramsPerCup: 113 },

  // === SALTS, LEAVENERS & YEAST (exact tsp * 48) ===
  { pattern: /\b(?:diamond\s+crystal\s+kosher\s+salt)\b/i, gramsPerCup: 144 }, // 3.0 g/tsp
  { pattern: /\b(?:kosher\s+salt|coarse\s+sea\s+salt|coarse\s+salt)\b/i, gramsPerCup: 216 }, // 4.5 g/tsp
  { pattern: /\b(?:flaky\s+sea\s+salt|maldon\s+salt|flaky\s+salt)\b/i, gramsPerCup: 144 }, // 3.0 g/tsp
  { pattern: /\b(?:fine\s+sea\s+salt|sea\s+salt|table\s+salt|iodized\s+salt|pink\s+salt|himalayan\s+salt|black\s+salt|kala\s+namak|salt)\b/i, gramsPerCup: 288 }, // 6.0 g/tsp
  { pattern: /\b(?:baking\s+powder)\b/i, gramsPerCup: 192 }, // 4.0 g/tsp
  { pattern: /\b(?:baking\s+soda|bicarbonate\s+of\s+soda)\b/i, gramsPerCup: 230.4 }, // 4.8 g/tsp
  { pattern: /\b(?:instant\s+yeast|active\s+dry\s+yeast|dry\s+yeast|rapid[- ]rise\s+yeast|yeast)\b/i, gramsPerCup: 148.8 }, // 3.1 g/tsp
  { pattern: /\b(?:cream\s+of\s+tartar)\b/i, gramsPerCup: 153.6 }, // 3.2 g/tsp
  { pattern: /\b(?:msg|monosodium\s+glutamate)\b/i, gramsPerCup: 216 }, // 4.5 g/tsp

  // === EXTRACTS, SAUCES, CONDIMENTS & LIQUIDS ===
  { pattern: /\b(?:vanilla\s+extract|almond\s+extract|peppermint\s+extract|rose\s+water|orange\s+blossom\s+water|extract)\b/i, gramsPerCup: 208 }, // ~13 g/tbsp, ~4.3 g/tsp
  { pattern: /\b(?:soy\s+sauce|tamari|fish\s+sauce|worcestershire\s+sauce|oyster\s+sauce|hoisin\s+sauce|teriyaki\s+sauce|kecap\s+manis)\b/i, gramsPerCup: 255 },
  { pattern: /\b(?:buffalo\s+sauce|ketchup|catsup|bbq\s+sauce|barbecue\s+sauce|sriracha|hot\s+sauce|chili\s+sauce|salsa|enchilada\s+sauce|marinara|tomato\s+sauce|passata|crushed\s+tomatoes|tomato\s+puree)\b/i, gramsPerCup: 245 },
  { pattern: /\b(?:mayonnaise|mayo|aioli)\b/i, gramsPerCup: 225 },
  { pattern: /\b(?:dijon\s+mustard|whole\s+grain\s+mustard|yellow\s+mustard|mustard)\b/i, gramsPerCup: 250 },
  { pattern: /\b(?:mirin|rice\s+vinegar|apple\s+cider\s+vinegar|balsamic\s+vinegar|red\s+wine\s+vinegar|white\s+wine\s+vinegar|sherry\s+vinegar|vinegar)\b/i, gramsPerCup: 240 },
  { pattern: /\b(?:lemon\s+juice|lime\s+juice|orange\s+juice|apple\s+juice|pineapple\s+juice|pomegranate\s+juice|freshly\s+squeezed\s+(?:lemon|lime|orange)|juice)\b/i, gramsPerCup: 244 },
  { pattern: /\b(?:vegetable\s+broth|chicken\s+broth|beef\s+broth|bone\s+broth|broth|stock|dashi|aquafaba|coffee|espresso|tea|water)\b/i, gramsPerCup: 240 },

  // === GRAINS, RICE, LEGUMES & PASTA ===
  { pattern: /\b(?:basmati\s+rice|jasmine\s+rice|long[- ]grain\s+rice|arborio\s+rice|sushi\s+rice|white\s+rice|uncooked\s+rice|rice)\b/i, gramsPerCup: 190 },
  { pattern: /\b(?:brown\s+rice|wild\s+rice|pearled\s+wheat|wheat\s+berries|cracked\s+wheat|dalia)\b/i, gramsPerCup: 195 },
  { pattern: /\b(?:red\s+lentils?|yellow\s+lentils?|green\s+lentils?|brown\s+lentils?|masoor|moong|toor|chana\s+dal|urad|lentils?|dal|split\s+peas?)\b/i, gramsPerCup: 192 },
  { pattern: /\b(?:quinoa|couscous|bulgur|farro|barley|millet|freekeh)\b/i, gramsPerCup: 170 },
  { pattern: /\b(?:cooked\s+(?:chickpeas|beans)|canned\s+(?:chickpeas|beans)|chickpeas|garbanzo|black\s+beans?|kidney\s+beans?|pinto\s+beans?|cannellini|white\s+beans?|navy\s+beans?|edamame)\b/i, gramsPerCup: 170 },
  { pattern: /\b(?:tortilla\s+(?:or\s+nacho\s+)?chips?|nacho\s+chips?|potato\s+chips?|crushed\s+chips?)\b/i, gramsPerCup: 35 },
  { pattern: /\b(?:vermicelli(?:\s+noodles?)?|sevai|macaroni|penne|rigatoni|fusilli|orzo|farfalle|rotini|elbow\s+pasta|pasta)\b/i, gramsPerCup: 105 },

  // === NUTS & SEEDS ===
  { pattern: /\b(?:sesame\s+seeds?|chia\s+seeds?|flax\s*seeds?|poppy\s+seeds?|hemp\s+seeds?|pumpkin\s+seeds?|pepitas|sunflower\s+seeds?|pine\s+nuts?)\b/i, gramsPerCup: 140 },
  { pattern: /\b(?:almonds?|walnuts?|pecans?|cashews?|pistachios?|hazelnuts?|peanuts?|macadamia|mixed\s+nuts?|nuts?)\b/i, gramsPerCup: 120 },

  // === SPICES & DRIED HERBS (exact tsp * 48) ===
  { pattern: /\b(?:saffron(?:\s+threads?)?)\b/i, gramsPerCup: 34 }, // ~0.7 g/tsp
  { pattern: /\b(?:garlic\s+powder|onion\s+powder)\b/i, gramsPerCup: 144 }, // 3.0 g/tsp
  { pattern: /\b(?:ground\s+turmeric|turmeric(?:\s+powder)?|haldi)\b/i, gramsPerCup: 144 }, // 3.0 g/tsp
  { pattern: /\b(?:ground\s+cinnamon|cinnamon|nutmeg|allspice|ground\s+cloves?|ground\s+cardamom|cardamom\s+powder|ground\s+ginger|ginger\s+powder)\b/i, gramsPerCup: 125 }, // 2.6 g/tsp
  { pattern: /\b(?:smoked\s+paprika|sweet\s+paprika|paprika|kashmiri\s+(?:red\s+)?chili|chili\s+powder|cayenne|red\s+chili\s+powder|sumac|za['’]?atar|curry\s+powder|masala|7[- ]spice|seven[- ]spice|advieh|baharat|ras\s+el\s+hanout|five[- ]spice|spice\s+blend|amchur|dried\s+mango\s+powder)\b/i, gramsPerCup: 115 }, // 2.4 g/tsp
  { pattern: /\b(?:ground\s+black\s+pepper|black\s+pepper(?:corns?)?|white\s+pepper|cracked\s+pepper|peppercorns?)\b/i, gramsPerCup: 110 }, // 2.3 g/tsp
  { pattern: /\b(?:ground\s+cumin|cumin\s+(?:powder|seeds?)|zeera|jeera|ground\s+coriander|coriander\s+(?:powder|seeds?)|dhaniya|fennel\s+seeds?|caraway\s+seeds?|mustard\s+seeds?|fenugreek\s+seeds?|nigella|kalonji|ajwain|anise\s+seeds?)\b/i, gramsPerCup: 105 }, // 2.2 g/tsp
  { pattern: /\b(?:red\s+pepper\s+flakes?|crushed\s+red\s+pepper|chili\s+flakes?|aleppo\s+pepper|urfa\s+biber)\b/i, gramsPerCup: 86 }, // 1.8 g/tsp
  { pattern: /\b(?:dried\s+oregano|dried\s+thyme|dried\s+basil|dried\s+mint|dried\s+dill|dried\s+parsley|dried\s+rosemary|dried\s+sage|dried\s+tarragon|dried\s+fenugreek|kasuri\s+methi|italian\s+seasoning|herbes\s+de\s+provence)\b/i, gramsPerCup: 48 }, // 1.0 g/tsp

  // === FRESH HERBS, LEAFY GREENS & CHOPPED PRODUCE ===
  { pattern: /\b(?:fresh\s+spinach|baby\s+spinach|spinach|arugula|kale|lettuce|mixed\s+greens)\b/i, gramsPerCup: 30 },
  { pattern: /\b(?:fresh\s+cilantro|cilantro|fresh\s+parsley|parsley|fresh\s+dill|dill|fresh\s+mint|mint\s+leaves?|fresh\s+basil|basil\s+leaves?|fresh\s+thyme|fresh\s+oregano|fresh\s+rosemary|fresh\s+sage|sage|thyme|rosemary|chives?|fresh\s+herbs?)\b/i, gramsPerCup: 32 },
  { pattern: /\b(?:green\s+onions?|scallions?|spring\s+onions?)\b/i, gramsPerCup: 100 },
  { pattern: /\b(?:minced\s+garlic|chopped\s+garlic|garlic|minced\s+ginger|grated\s+ginger|fresh\s+ginger|ginger)\b/i, gramsPerCup: 136 },
  { pattern: /\b(?:chopped\s+onions?|diced\s+onions?|sliced\s+onions?|red\s+onion|yellow\s+onion|white\s+onion|shallots?|onions?)\b/i, gramsPerCup: 160 },
  { pattern: /\b(?:diced\s+tomatoes?|chopped\s+tomatoes?|cherry\s+tomatoes?|grape\s+tomatoes?|tomatoes?)\b/i, gramsPerCup: 180 },
  { pattern: /\b(?:bell\s+peppers?|jalape[ñn]o|serrano|green\s+chili|peppers?|zucchini|cucumber|celery|carrots?|mushrooms?|broccoli|cauliflower|cabbage|corn\s+kernels?|peas|green\s+beans?|stir[- ]fry\s+vegetables?|mixed\s+vegetables?|vegetables?)\b/i, gramsPerCup: 135 },
  { pattern: /\b(?:berries|blueberries|strawberries|raspberries|blackberries|mango|pineapple|apples?|peaches?|bananas?|pumpkin\s+puree|applesauce)\b/i, gramsPerCup: 155 },
  { pattern: /\b(?:olives?|capers?|pickles?|sun[- ]dried\s+tomatoes?)\b/i, gramsPerCup: 135 },
];

/**
 * Ingredients that make no culinary sense in volume cups when converting FROM grams
 * (e.g., whole meat cuts, fish fillets, dry long pasta) — convert to oz/lb in Cups/US mode.
 */
const NON_VOLUME_SOLID_RE =
  /\b(?:chicken|beef|lamb|mutton|goat|veal|turkey|duck|venison|steak|skirt|flank|sirloin|ribeye|tenderloin|chuck|tri[- ]tip|bavette|hanger|brisket|roast|ribs|chop|chops|cutlet|mince|ground\s+(?:beef|lamb|chicken|turkey)|salmon|cod|halibut|tilapia|tuna|trout|sea\s+bass|snapper|fish|shrimp|prawns?|scallops?|crab|lobster|calamari|squid|spaghetti|linguine|fettuccine|bucatini|tagliatelle|tonnarelli|vermicelli|ramen|udon|soba|lo\s+mein|noodles?|lasagna|tofu|paneer|halloumi|potatoes?|sweet\s+potatoes?|yams?|sausage|kofta|kebab|meatballs?)\b/i;

const LIQUID_OR_SEASONING_OVERRIDE_RE =
  /\b(?:broth|stock|sauce|paste|oil|powder|bouillon|seasoning|masala|base|fat|drippings|extract|juice|milk|cream|glaze|soup|gravy)\b/i;

function isNonVolumeSolidIngredient(name: string): boolean {
  if (LIQUID_OR_SEASONING_OVERRIDE_RE.test(name)) return false;
  return NON_VOLUME_SOLID_RE.test(name);
}

/** Strip trailing component group tags like "(Cake)" or "(Soup)" for density lookup */
function stripTrailingComponentTags(name: string): string {
  return name
    .replace(/\s*\([^()]{1,32}\)\s*$/g, "")
    .replace(/\s*\([^()]{1,32}\)\s*$/g, "")
    .trim();
}

export function lookupGramsPerCup(ingredientName: string): {
  gramsPerCup: number;
  confidence: "table" | "fallback";
} {
  const cleaned = stripTrailingComponentTags(ingredientName);
  const candidates = cleaned && cleaned !== ingredientName ? [cleaned, ingredientName] : [ingredientName];

  for (const text of candidates) {
    for (const rule of CULINARY_DENSITY_RULES) {
      if (rule.pattern.test(text)) {
        let gPerCup = rule.gramsPerCup;
        // Apply light culinary prep adjustments
        if (/\bsifted\b/i.test(text) && /\bflour\b/i.test(text)) {
          gPerCup = Math.round(gPerCup * 0.92);
        } else if (/\bpacked\b/i.test(text) && /\b(?:spinach|cilantro|parsley|mint|basil|dill|greens|herbs)\b/i.test(text)) {
          gPerCup = Math.round(gPerCup * 1.4);
        }
        return { gramsPerCup: gPerCup, confidence: "table" };
      }
    }
  }

  // Fallback heuristics for unmatched ingredients
  if (/\b(?:powder|spice|seasoning|rub|blend|ground)\b/i.test(ingredientName)) {
    return { gramsPerCup: 115, confidence: "fallback" };
  }
  if (/\b(?:dried\s+\w+|leaves|flakes)\b/i.test(ingredientName)) {
    return { gramsPerCup: 60, confidence: "fallback" };
  }
  if (/\b(?:juice|broth|stock|liquid|water|tea|milk|cream|vinegar|syrup|sauce)\b/i.test(ingredientName)) {
    return { gramsPerCup: 240, confidence: "fallback" };
  }

  // Generic default fallback (water-equivalent, flagged for optional AI refinement)
  return { gramsPerCup: 240, confidence: "fallback" };
}

function parseSimpleNumeric(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;

  for (const [glyph, val] of Object.entries(UNICODE_FRACTIONS)) {
    if (s.includes(glyph)) {
      const idx = s.indexOf(glyph);
      const before = s.slice(0, idx).trim();
      const after = s.slice(idx + glyph.length).trim();
      if (!after) {
        const whole = before ? parseFloat(before) : 0;
        if (!Number.isNaN(whole) && whole >= 0) return whole + val;
      }
    }
  }

  const mixed = s.match(/^(\d+)\s*[-\s]\s*(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const denom = parseInt(mixed[3], 10);
    if (denom > 0) return parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / denom;
  }

  const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const denom = parseInt(frac[2], 10);
    if (denom > 0) return parseInt(frac[1], 10) / denom;
  }

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = parseFloat(s);
    if (Number.isFinite(n) && n > 0) return n;
  }

  return null;
}

const NUM_PAT =
  "(?:\\d+\\s+\\d+\\s*/\\s*\\d+|\\d+\\s*/\\s*\\d+|\\d+(?:\\.\\d+)?\\s*[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|\\d+(?:\\.\\d+)?)";

const PAREN_GRAMS_RE = new RegExp(
  `^(?:about|approx\\.?|approximately|~)?\\s*(${NUM_PAT})\\s*(g|grams?|kg|kilograms?|mg)(?:\\b|$)`,
  "i"
);

const PAREN_VOLUME_RE = new RegExp(
  `^(?:about|approx\\.?|approximately|~)?\\s*(${NUM_PAT})\\s*(cups?|tbsp\\.?|tbs\\.?|tablespoons?|tsp\\.?|teaspoons?|fl\\.?\\s*oz\\.?|ml|milliliters?|millilitres?|l|liters?|litres?|oz|ounces?|lbs?|pounds?)(?:\\b|$)`,
  "i"
);

function parseParenSegment(
  segment: string
): { kind: "grams"; grams: number } | { kind: "volume"; amount: number; unit: string } | null {
  const trimmed = segment.trim();
  if (!trimmed) return null;

  const gMatch = trimmed.match(PAREN_GRAMS_RE);
  if (gMatch) {
    const num = parseSimpleNumeric(gMatch[1]);
    if (num !== null && num > 0) {
      const unitKey = normalizeUnitKey(gMatch[2]);
      const mult = unitKey.startsWith("kg") || unitKey.startsWith("kilo") ? 1000 : unitKey === "mg" ? 0.001 : 1;
      return { kind: "grams", grams: parseFloat((num * mult).toFixed(2)) };
    }
  }

  const vMatch = trimmed.match(PAREN_VOLUME_RE);
  if (vMatch) {
    const num = parseSimpleNumeric(vMatch[1]);
    if (num !== null && num > 0) {
      const rawUnit = vMatch[2].replace(/\.$/, "").trim();
      const unitKey = normalizeUnitKey(rawUnit);
      if (unitKey in METRIC_VOLUME_TO_ML) {
        const ml = num * METRIC_VOLUME_TO_ML[unitKey];
        const formatted = mlToCulinaryVolume(ml);
        return { kind: "volume", amount: formatted.amount, unit: formatted.unit };
      }
      return { kind: "volume", amount: roundVolumeNumber(num), unit: canonicalizeVolumeUnit(rawUnit, num) };
    }
  }

  return null;
}

/**
 * Extracts explicit author-provided alternate measurements from parentheticals in ingredient names:
 *  - "Unsalted Butter* (168g)" with primary unit "cup" -> cleanedName: "Unsalted Butter*", gramAmount: 168
 *  - "Semisweet Chocolate Chips (or Roughly Chopped Chocolate) (210g)" -> preserves first paren, extracts 210g
 *  - "All-purpose Flour (1 3/4 cups)" with primary unit "g" -> cleanedName: "All-purpose Flour", volumeAmount: 1.75, volumeUnit: "cups"
 *  - "phyllo sheets (227g)" with count primary unit -> cleanedName: "phyllo sheets", gramAmount: 227
 * Never strips container sizes (e.g. "Chickpeas (15 oz)" when unit is "can") or fat ratios like "(80/20)".
 */
const LEADING_SLASH_DUAL_RE = new RegExp(
  `^\\/\\s*(?:about|approx\\.?|~)?\\s*(${NUM_PAT})\\s*(g|grams?|kg|kilograms?|mg|ml|milliliters?|millilitres?|l|liters?|litres?|oz|ounces?|lbs?|pounds?|cups?|tbsp\\.?|tsp\\.?)\\b\\s*(.*)$`,
  "i"
);

export function extractDualMeasurementFromName(
  rawName: string,
  primaryUnit: string | undefined | null
): DualMeasurementExtraction {
  const name = (rawName || "").trim();
  if (!name) {
    return { cleanedName: name };
  }

  // Never strip container sizes like "1 can Chickpeas (15 oz)" or "1 can Sweetened Condensed Milk (14 oz)"
  if (isContainerUnit(primaryUnit)) {
    return { cleanedName: name };
  }

  const primaryIsMetricWeight = isMetricWeightUnit(primaryUnit);
  const primaryIsVolumeOrUs =
    isUsVolumeUnit(primaryUnit) ||
    isImperialWeightUnit(primaryUnit) ||
    isMetricVolumeUnit(primaryUnit) ||
    isButterStick(primaryUnit, name);
  const primaryCanAcceptGrams = !primaryIsMetricWeight;

  let gramAmount: number | undefined;
  let volumeAmount: number | undefined;
  let volumeUnit: string | undefined;
  let workingName = name;

  // Handle leading slash dual format like "1/2 cup / 125 ml orange juice" -> name "/ 125 ml orange juice"
  const slashMatch = workingName.match(LEADING_SLASH_DUAL_RE);
  if (slashMatch && slashMatch[3].trim()) {
    const parsedSlash = parseParenSegment(`${slashMatch[1]} ${slashMatch[2]}`);
    const slashUnitKey = normalizeUnitKey(slashMatch[2]);
    if (primaryCanAcceptGrams && parsedSlash?.kind === "grams") {
      gramAmount = parsedSlash.grams;
      workingName = slashMatch[3].trim();
    } else if (primaryIsVolumeOrUs && slashUnitKey in METRIC_VOLUME_TO_ML) {
      workingName = slashMatch[3].trim();
    } else if (primaryIsMetricWeight && parsedSlash?.kind === "volume") {
      volumeAmount = parsedSlash.amount;
      volumeUnit = parsedSlash.unit;
      workingName = slashMatch[3].trim();
    }
  }

  if (!workingName.includes("(")) {
    return {
      cleanedName: workingName || name,
      ...(gramAmount !== undefined ? { gramAmount } : {}),
      ...(volumeAmount !== undefined && volumeUnit ? { volumeAmount, volumeUnit } : {}),
    };
  }

  const cleaned = workingName
    .replace(/\s*\(([^()]{1,48})\)/g, (fullMatch, inner: string) => {
      // Handle multi-part measurement parens like "(220g / 7.75 oz)", "(168g; 1.5 sticks)",
      // "(1.5 sticks or 170g)", or mixed "(113g, softened)" without splitting ASCII fractions like "1 3/4 cups"
      const parts = inner
        .split(/\s*(?:;|\||\s\/\s|,\s*|\s+or\s+)\s*/i)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length === 0) return fullMatch;

      let foundGrams: number | undefined;
      let foundVol: { amount: number; unit: string } | undefined;
      let hasMetricMl = false;
      const keptDescriptiveParts: string[] = [];
      let extractedAnyRelevant = false;

      for (const part of parts) {
        const mlMatch = part.match(
          new RegExp(`^(?:about|approx\\.?|~)?\\s*(${NUM_PAT})\\s*(ml|milliliters?|millilitres?|l|liters?|litres?)(?:\\b|$)`, "i")
        );
        if (mlMatch) hasMetricMl = true;

        const parsed = parseParenSegment(part);
        if (!parsed) {
          // Allow secondary stick count alongside grams like "(168g; 1.5 sticks)"
          if (/^(?:about|~)?\s*\d+(?:\.\d+)?\s*sticks?$/i.test(part)) {
            continue;
          }
          // Preserve non-measurement descriptive notes (e.g. "softened", "room temperature", "or roughly chopped")
          keptDescriptiveParts.push(part);
          continue;
        }

        if (parsed.kind === "grams" && primaryCanAcceptGrams) {
          if (foundGrams === undefined) foundGrams = parsed.grams;
          extractedAnyRelevant = true;
        } else if (parsed.kind === "volume" && primaryIsMetricWeight) {
          if (foundVol === undefined) {
            foundVol = { amount: parsed.amount, unit: parsed.unit };
          }
          extractedAnyRelevant = true;
        } else if (mlMatch && isUsVolumeUnit(primaryUnit)) {
          // Redundant "(360 ml)" next to US cups
          extractedAnyRelevant = true;
        } else if (parsed.kind === "volume" && primaryIsVolumeOrUs) {
          // Secondary equivalent US volume alongside grams, e.g. "(8 Tbsp; 113g)" — drop only if grams were also present
          continue;
        } else {
          keptDescriptiveParts.push(part);
        }
      }

      if (!extractedAnyRelevant) {
        return fullMatch;
      }

      if (primaryCanAcceptGrams && foundGrams !== undefined && gramAmount === undefined) {
        gramAmount = foundGrams;
      }
      if (primaryIsMetricWeight && foundVol !== undefined && volumeAmount === undefined) {
        volumeAmount = foundVol.amount;
        volumeUnit = foundVol.unit;
      }

      if (keptDescriptiveParts.length > 0) {
        return ` (${keptDescriptiveParts.join(", ")})`;
      }

      // If only a single metric ml note was present without grams/volume, strip only when primary is US volume
      if (foundGrams === undefined && foundVol === undefined && !(isUsVolumeUnit(primaryUnit) && hasMetricMl)) {
        return fullMatch;
      }

      return "";
    })
    .replace(/\s+,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    cleanedName: cleaned || workingName || name,
    ...(gramAmount !== undefined ? { gramAmount } : {}),
    ...(volumeAmount !== undefined && volumeUnit ? { volumeAmount, volumeUnit } : {}),
  };
}

export function roundGramAmount(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  if (grams < 1) return Math.max(0.1, Math.round(grams * 10) / 10);
  if (grams < 10) return Math.round(grams * 2) / 2;
  return Math.round(grams);
}

function roundVolumeNumber(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  return parseFloat(val.toFixed(2));
}

function canonicalizeVolumeUnit(unit: string, amount: number): string {
  const key = normalizeUnitKey(unit);
  if (key === "cup" || key === "cups" || key === "c") {
    return amount > 1 ? "cups" : "cup";
  }
  if (key === "tbsp" || key === "tbsps" || key === "tbs" || key === "tablespoon" || key === "tablespoons") {
    return "tbsp";
  }
  if (key === "tsp" || key === "tsps" || key === "teaspoon" || key === "teaspoons" || key === "t") {
    return "tsp";
  }
  if (key === "lb" || key === "lbs" || key === "pound" || key === "pounds") {
    return amount > 1 ? "lbs" : "lb";
  }
  if (key === "oz" || key === "ounce" || key === "ounces") {
    return "oz";
  }
  if (key === "fl oz" || key === "fl. oz" || key === "fl. oz." || key === "fluid oz" || key === "fluid ounce" || key === "fluid ounces") {
    return "fl oz";
  }
  return unit.trim();
}

function snapToKitchenCup(rawCups: number): number {
  const nearestQuarter = Math.round(rawCups * 4) / 4;
  const nearestThird = Math.round(rawCups * 3) / 3;
  const quarterErr = Math.abs(rawCups - nearestQuarter);
  const thirdErr = Math.abs(rawCups - nearestThird);
  const chosen = thirdErr < quarterErr && Math.abs(nearestThird - Math.round(nearestThird)) > 0.01
    ? nearestThird
    : nearestQuarter;
  return Math.max(0.25, parseFloat(chosen.toFixed(2)));
}

export function mlToCulinaryVolume(ml: number): { amount: number; unit: string } {
  if (!Number.isFinite(ml) || ml <= 0) {
    return { amount: 0, unit: "" };
  }

  // Small amounts -> teaspoons
  if (ml < US_TBSP_ML - 0.75) {
    const rawTsp = ml / US_TSP_ML;
    let snapped: number;
    if (rawTsp < 0.375) {
      snapped = Math.max(0.125, Math.round(rawTsp * 8) / 8);
    } else {
      snapped = Math.max(0.25, Math.round(rawTsp * 4) / 4);
    }
    if (snapped >= 3) {
      return { amount: 1, unit: "tbsp" };
    }
    return { amount: parseFloat(snapped.toFixed(3)), unit: "tsp" };
  }

  // Medium amounts -> tablespoons (1 tbsp up to < 1/4 cup)
  if (ml < 56) {
    const rawTbsp = ml / US_TBSP_ML;
    const snapped = Math.max(1, Math.round(rawTbsp * 2) / 2);
    if (snapped >= 4) {
      return { amount: 0.25, unit: "cup" };
    }
    return { amount: parseFloat(snapped.toFixed(2)), unit: "tbsp" };
  }

  // 1/4 cup and above -> cups
  const rawCups = ml / US_CUP_ML;
  const snappedCups = snapToKitchenCup(rawCups);
  return {
    amount: snappedCups,
    unit: snappedCups > 1 ? "cups" : "cup",
  };
}

export function gramsToUsWeight(grams: number): { amount: number; unit: string } {
  if (!Number.isFinite(grams) || grams <= 0) {
    return { amount: 0, unit: "" };
  }
  if (grams >= 340) {
    const rawLbs = grams / GRAMS_PER_LB;
    const snapped = Math.max(0.75, Math.round(rawLbs * 4) / 4);
    return {
      amount: parseFloat(snapped.toFixed(2)),
      unit: snapped > 1 ? "lbs" : "lb",
    };
  }
  const rawOz = grams / GRAMS_PER_OZ;
  const snappedOz = rawOz < 2 ? Math.max(0.5, Math.round(rawOz * 2) / 2) : Math.round(rawOz);
  return { amount: snappedOz, unit: "oz" };
}

/**
 * Detects which measurement system the original recipe source used:
 * - "grams" if metric weight units (g, kg, mg) are present and >= US/volume units
 * - "volume" otherwise (US cups/tbsp/tsp/lb/oz, or count-only recipes)
 */
export function detectDefaultUnitSystem(ingredients: Ingredient[] | undefined | null): MeasurementSystem {
  if (!Array.isArray(ingredients) || ingredients.length === 0) {
    return "volume";
  }

  let metricWeightCount = 0;
  let usOrVolumeCount = 0;
  let metricVolumeCount = 0;

  for (const ing of ingredients) {
    if (!ing || !Number.isFinite(ing.amount) || ing.amount <= 0) continue;
    const u = normalizeUnitKey(ing.unit);
    if (!u) continue;

    if (METRIC_WEIGHT_UNITS.has(u)) {
      metricWeightCount += 1;
    } else if (u in US_VOLUME_TO_ML || IMPERIAL_WEIGHT_UNITS.has(u) || isButterStick(u, ing.name || "")) {
      usOrVolumeCount += 1;
    } else if (u in METRIC_VOLUME_TO_ML) {
      metricVolumeCount += 1;
    }
  }

  if (metricWeightCount > 0 && metricWeightCount >= usOrVolumeCount) {
    return "grams";
  }
  if (metricWeightCount > 0 && usOrVolumeCount === 0 && metricVolumeCount > 0) {
    return "grams";
  }
  return "volume";
}

export function getRecipeDefaultUnitSystem(recipe: Pick<Recipe, "ingredients" | "defaultUnitSystem"> | null | undefined): MeasurementSystem {
  if (!recipe) return "volume";
  if (recipe.defaultUnitSystem === "grams" || recipe.defaultUnitSystem === "volume") {
    return recipe.defaultUnitSystem;
  }
  return detectDefaultUnitSystem(recipe.ingredients);
}

/**
 * Computes clean dual-unit conversion values for a single ingredient.
 */
export function computeIngredientMeasurements(ing: Ingredient): ComputedIngredientMeasurement {
  const rawName = (ing.name || "").trim();
  const amount = typeof ing.amount === "number" && Number.isFinite(ing.amount) ? ing.amount : 0;
  const unit = (ing.unit || "").trim();

  if (!rawName || amount <= 0 || isStandaloneHeaderRow(ing)) {
    return { cleanedName: rawName, confidence: "unconvertible" };
  }

  const dual = extractDualMeasurementFromName(rawName, unit);
  const cleanName = dual.cleanedName;
  const unitKey = normalizeUnitKey(unit);

  const existingSourceGrams =
    ing.gramSource === "source" &&
    typeof ing.gramAmount === "number" &&
    Number.isFinite(ing.gramAmount) &&
    ing.gramAmount > 0
      ? parseFloat(ing.gramAmount.toFixed(2))
      : undefined;
  const sourceGrams = dual.gramAmount ?? existingSourceGrams;

  const existingSourceVol =
    ing.volumeSource === "source" &&
    typeof ing.volumeAmount === "number" &&
    Number.isFinite(ing.volumeAmount) &&
    ing.volumeAmount > 0 &&
    typeof ing.volumeUnit === "string" &&
    ing.volumeUnit.trim()
      ? { amount: roundVolumeNumber(ing.volumeAmount), unit: canonicalizeVolumeUnit(ing.volumeUnit, ing.volumeAmount) }
      : undefined;
  const sourceVol =
    dual.volumeAmount !== undefined && dual.volumeUnit
      ? { amount: dual.volumeAmount, unit: dual.volumeUnit }
      : existingSourceVol;

  // 1. Native metric weight (g, kg, mg)
  if (METRIC_WEIGHT_UNITS.has(unitKey)) {
    const mult =
      unitKey.startsWith("kg") || unitKey.startsWith("kilo")
        ? 1000
        : unitKey === "mg" || unitKey.startsWith("milli")
        ? 0.001
        : 1;
    const grams = parseFloat((amount * mult).toFixed(2));

    if (sourceVol) {
      return {
        cleanedName: cleanName,
        gramAmount: grams,
        gramSource: "source",
        volumeAmount: sourceVol.amount,
        volumeUnit: sourceVol.unit,
        volumeSource: "source",
        confidence: "exact",
      };
    }

    if (isNonVolumeSolidIngredient(cleanName)) {
      const usWeight = gramsToUsWeight(grams);
      return {
        cleanedName: cleanName,
        gramAmount: grams,
        gramSource: "source",
        volumeAmount: usWeight.amount,
        volumeUnit: usWeight.unit,
        confidence: "exact",
      };
    }

    const { gramsPerCup, confidence } = lookupGramsPerCup(cleanName);
    const ml = (grams / gramsPerCup) * US_CUP_ML;
    const vol = mlToCulinaryVolume(ml);
    return {
      cleanedName: cleanName,
      gramAmount: grams,
      gramSource: "source",
      volumeAmount: vol.amount,
      volumeUnit: vol.unit,
      confidence,
    };
  }

  // 2. Imperial weight (lb, oz) -> author source grams first, otherwise exact gram conversion
  if (IMPERIAL_WEIGHT_UNITS.has(unitKey)) {
    if (sourceGrams !== undefined) {
      return {
        cleanedName: cleanName,
        gramAmount: sourceGrams,
        gramSource: "source",
        confidence: "exact",
      };
    }
    const grams = roundGramAmount(
      unitKey.startsWith("lb") || unitKey.startsWith("pound")
        ? amount * GRAMS_PER_LB
        : amount * GRAMS_PER_OZ
    );
    return {
      cleanedName: cleanName,
      gramAmount: grams,
      confidence: "exact",
    };
  }

  // 3. Butter stick -> author source grams first, otherwise exact gram conversion (1 stick = 113.4 g)
  if (isButterStick(unitKey, cleanName)) {
    if (sourceGrams !== undefined) {
      return {
        cleanedName: cleanName,
        gramAmount: sourceGrams,
        gramSource: "source",
        confidence: "exact",
      };
    }
    return {
      cleanedName: cleanName,
      gramAmount: roundGramAmount(amount * GRAMS_PER_BUTTER_STICK),
      confidence: "exact",
    };
  }

  // 4. US Volume units (cup, tbsp, tsp, fl oz, pt, qt, gal)
  if (unitKey in US_VOLUME_TO_ML) {
    if (sourceGrams !== undefined) {
      return {
        cleanedName: cleanName,
        gramAmount: sourceGrams,
        gramSource: "source",
        confidence: "exact",
      };
    }
    const ml = amount * US_VOLUME_TO_ML[unitKey];
    const { gramsPerCup, confidence } = lookupGramsPerCup(cleanName);
    const grams = roundGramAmount((ml / US_CUP_ML) * gramsPerCup);
    return {
      cleanedName: cleanName,
      gramAmount: grams,
      confidence,
    };
  }

  // 5. Metric volume units (ml, l, dl)
  if (unitKey in METRIC_VOLUME_TO_ML) {
    const ml = amount * METRIC_VOLUME_TO_ML[unitKey];
    const { gramsPerCup, confidence } = lookupGramsPerCup(cleanName);
    const grams = sourceGrams ?? roundGramAmount((ml / US_CUP_ML) * gramsPerCup);
    const vol = sourceVol ?? mlToCulinaryVolume(ml);
    return {
      cleanedName: cleanName,
      gramAmount: grams,
      ...(sourceGrams !== undefined ? { gramSource: "source" as const } : {}),
      volumeAmount: vol.amount,
      volumeUnit: vol.unit,
      ...(sourceVol ? { volumeSource: "source" as const } : {}),
      confidence: sourceGrams !== undefined ? "exact" : confidence,
    };
  }

  // 6. Countable whole produce, eggs, cans, cloves, qualitative units ("3 medium", "to taste", etc.)
  // Still honor explicit author-provided gram weights (e.g. "20 phyllo sheets (227g)").
  if (sourceGrams !== undefined) {
    return {
      cleanedName: cleanName,
      gramAmount: sourceGrams,
      gramSource: "source",
      confidence: "exact",
    };
  }

  return {
    cleanedName: cleanName,
    confidence: "unconvertible",
  };
}

/**
 * Strips undefined keys so Firestore never rejects an ingredient object.
 */
export function sanitizeIngredientForStorage(ing: Ingredient): Ingredient {
  const out: Ingredient = {
    name: typeof ing.name === "string" ? ing.name.trim() : "",
    amount:
      typeof ing.amount === "number" && Number.isFinite(ing.amount) && ing.amount >= 0
        ? ing.amount
        : 0,
    unit: typeof ing.unit === "string" ? ing.unit.trim() : "",
  };

  if (typeof ing.group === "string" && ing.group.trim()) {
    out.group = ing.group.trim();
  }
  if (typeof ing.gramAmount === "number" && Number.isFinite(ing.gramAmount) && ing.gramAmount > 0) {
    if (ing.gramSource === "source") {
      out.gramAmount = parseFloat(ing.gramAmount.toFixed(2));
      out.gramSource = "source";
    } else {
      out.gramAmount = roundGramAmount(ing.gramAmount);
    }
  }
  if (
    typeof ing.volumeAmount === "number" &&
    Number.isFinite(ing.volumeAmount) &&
    ing.volumeAmount > 0 &&
    typeof ing.volumeUnit === "string" &&
    ing.volumeUnit.trim()
  ) {
    out.volumeAmount = roundVolumeNumber(ing.volumeAmount);
    out.volumeUnit = canonicalizeVolumeUnit(ing.volumeUnit, out.volumeAmount);
    if (ing.volumeSource === "source") {
      out.volumeSource = "source";
    }
  }

  return out;
}

function isSameBaseIngredient(a: Ingredient, b: Ingredient): boolean {
  return (
    (a.name || "").trim() === (b.name || "").trim() &&
    (a.unit || "").trim().toLowerCase() === (b.unit || "").trim().toLowerCase() &&
    Math.abs((a.amount || 0) - (b.amount || 0)) < 1e-6
  );
}

/**
 * Enriches an array of ingredients with `gramAmount`, `volumeAmount`/`volumeUnit`,
 * cleaned dual-unit names, and detects `defaultUnitSystem`.
 * Author-provided source measurements (`gramSource === "source"` / `volumeSource === "source"`)
 * are always preserved verbatim, even when `forceRecompute` is true.
 * When `previousIngredients` is provided (e.g. on edit), unchanged rows preserve prior
 * refined conversions while modified/added rows are freshly computed.
 */
export function enrichIngredientsMeasurements(
  ingredients: Ingredient[],
  options?: { previousIngredients?: Ingredient[]; forceRecompute?: boolean }
): EnrichedIngredientsResult {
  const prevList = options?.previousIngredients;
  const forceRecompute = Boolean(options?.forceRecompute);
  const defaultUnitSystem = detectDefaultUnitSystem(ingredients);
  const fallbackIndices: number[] = [];

  const enriched = ingredients.map((rawIng, idx) => {
    const prev = prevList ? prevList[idx] : undefined;
    const sameAsPrev = Boolean(prev) && isSameBaseIngredient(rawIng, prev!);
    const dualInRaw = extractDualMeasurementFromName(rawIng.name, rawIng.unit);

    const canReusePrevious =
      !forceRecompute &&
      sameAsPrev &&
      !dualInRaw.gramAmount &&
      !dualInRaw.volumeAmount &&
      (typeof prev!.gramAmount === "number" || typeof prev!.volumeAmount === "number");

    if (canReusePrevious && prev) {
      return sanitizeIngredientForStorage({
        ...rawIng,
        gramAmount: prev.gramAmount,
        ...(prev.gramSource === "source" ? { gramSource: "source" as const } : {}),
        volumeAmount: prev.volumeAmount,
        volumeUnit: prev.volumeUnit,
        ...(prev.volumeSource === "source" ? { volumeSource: "source" as const } : {}),
      });
    }

    // Carry forward source-verified provenance from prev when the base ingredient did not change
    const ingWithProvenance: Ingredient =
      sameAsPrev && prev
        ? {
            ...rawIng,
            ...(rawIng.gramSource !== "source" &&
            prev.gramSource === "source" &&
            typeof prev.gramAmount === "number" &&
            !dualInRaw.gramAmount
              ? { gramAmount: prev.gramAmount, gramSource: "source" as const }
              : {}),
            ...(rawIng.volumeSource !== "source" &&
            prev.volumeSource === "source" &&
            typeof prev.volumeAmount === "number" &&
            prev.volumeUnit &&
            !dualInRaw.volumeAmount
              ? {
                  volumeAmount: prev.volumeAmount,
                  volumeUnit: prev.volumeUnit,
                  volumeSource: "source" as const,
                }
              : {}),
          }
        : rawIng;

    const computed = computeIngredientMeasurements(ingWithProvenance);
    if (computed.confidence === "fallback") {
      fallbackIndices.push(idx);
    }

    const next: Ingredient = {
      name: computed.cleanedName,
      amount: rawIng.amount,
      unit: rawIng.unit,
      ...(rawIng.group ? { group: rawIng.group } : {}),
      ...(computed.gramAmount !== undefined
        ? {
            gramAmount: computed.gramAmount,
            ...(computed.gramSource === "source" ? { gramSource: "source" as const } : {}),
          }
        : {}),
      ...(computed.volumeAmount !== undefined && computed.volumeUnit
        ? {
            volumeAmount: computed.volumeAmount,
            volumeUnit: computed.volumeUnit,
            ...(computed.volumeSource === "source" ? { volumeSource: "source" as const } : {}),
          }
        : {}),
    };

    return sanitizeIngredientForStorage(next);
  });

  return {
    ingredients: enriched,
    defaultUnitSystem,
    fallbackIndices,
  };
}

export function enrichRecipeMeasurements<
  T extends Pick<Recipe, "ingredients" | "defaultUnitSystem">
>(
  recipe: T,
  options?: { previousIngredients?: Ingredient[]; forceRecompute?: boolean }
): { recipe: T; fallbackIndices: number[] } {
  const { ingredients, defaultUnitSystem, fallbackIndices } = enrichIngredientsMeasurements(
    recipe.ingredients || [],
    options
  );
  return {
    recipe: {
      ...recipe,
      ingredients,
      defaultUnitSystem,
    },
    fallbackIndices,
  };
}

/**
 * Defensively returns an ingredient's clean display name without redundant dual-unit
 * parentheticals (e.g., "(168g)" or "(220g)"), even on un-migrated cached recipes.
 */
export function getCleanIngredientDisplayName(
  ing: Pick<Ingredient, "name" | "unit">,
  overrideName?: string
): string {
  const sourceName = overrideName ?? ing.name;
  return extractDualMeasurementFromName(sourceName, ing.unit).cleanedName;
}

const KITCHEN_FRACTIONS: Array<{ value: number; text: string }> = [
  { value: 0, text: "" },
  { value: 1 / 8, text: "1/8" },
  { value: 1 / 4, text: "1/4" },
  { value: 1 / 3, text: "1/3" },
  { value: 3 / 8, text: "3/8" },
  { value: 1 / 2, text: "1/2" },
  { value: 5 / 8, text: "5/8" },
  { value: 2 / 3, text: "2/3" },
  { value: 3 / 4, text: "3/4" },
  { value: 7 / 8, text: "7/8" },
  { value: 1, text: "" },
];

/**
 * Formats a positive numeric amount as a whole number or readable full-height fraction
 * (e.g. 0.75 -> "3/4", 1.25 -> "1 1/4", 0.33 -> "1/3", 2.25 -> "2 1/4", 3 -> "3").
 */
export function formatFractionAmount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "";

  if (value < 0.09) {
    return "1/16";
  }

  let whole = Math.floor(value);
  const remainder = value - whole;

  let best = KITCHEN_FRACTIONS[0];
  let bestDiff = Infinity;
  for (const cand of KITCHEN_FRACTIONS) {
    const diff = Math.abs(remainder - cand.value);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = cand;
    }
  }

  if (best.value === 1) {
    whole += 1;
    return String(whole);
  }
  if (best.value === 0) {
    return whole > 0 ? String(whole) : "1/8";
  }

  return whole > 0 ? `${whole} ${best.text}` : best.text;
}

function formatScaledDecimalAmount(amount: number, scaleRatio: number): string {
  if (!amount) return "";
  const scaled = amount * scaleRatio;
  if (!Number.isFinite(scaled) || scaled <= 0) return "";
  return parseFloat(scaled.toFixed(2)).toString();
}

function pluralizeDisplayUnit(rawUnit: string, scaledAmount: number): string {
  const trimmed = rawUnit.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "cup" || lower === "cups") {
    return scaledAmount > 1 ? "cups" : "cup";
  }
  if (lower === "tablespoon" || lower === "tablespoons") {
    return scaledAmount > 1 ? "tablespoons" : "tablespoon";
  }
  if (lower === "teaspoon" || lower === "teaspoons") {
    return scaledAmount > 1 ? "teaspoons" : "teaspoon";
  }
  if (lower === "lb" || lower === "lbs") {
    return scaledAmount > 1 ? "lbs" : "lb";
  }
  if (lower === "pound" || lower === "pounds") {
    return scaledAmount > 1 ? "pounds" : "pound";
  }
  if (lower === "ounce" || lower === "ounces") {
    return scaledAmount > 1 ? "ounces" : "ounce";
  }
  return trimmed;
}

function formatScaledConvertedVolume(
  baseAmount: number,
  baseUnit: string,
  scaleRatio: number
): string {
  const scaled = baseAmount * scaleRatio;
  if (!Number.isFinite(scaled) || scaled <= 0) return "";

  const unitKey = normalizeUnitKey(baseUnit);
  if (unitKey in US_VOLUME_TO_ML) {
    const scaledMl = scaled * US_VOLUME_TO_ML[unitKey];
    const best = mlToCulinaryVolume(scaledMl);
    return best.amount ? `${formatFractionAmount(best.amount)} ${best.unit}` : "";
  }

  if (unitKey === "oz" || unitKey === "ounce" || unitKey === "ounces") {
    const grams = scaled * GRAMS_PER_OZ;
    const best = gramsToUsWeight(grams);
    return best.amount ? `${formatFractionAmount(best.amount)} ${best.unit}` : "";
  }
  if (unitKey === "lb" || unitKey === "lbs" || unitKey === "pound" || unitKey === "pounds") {
    const grams = scaled * GRAMS_PER_LB;
    const best = gramsToUsWeight(grams);
    return best.amount ? `${formatFractionAmount(best.amount)} ${best.unit}` : "";
  }

  const formatted = formatFractionAmount(scaled);
  return [formatted, canonicalizeVolumeUnit(baseUnit, scaled)].filter(Boolean).join(" ");
}

/**
 * Formats an ingredient's displayed quantity string for the selected measurement system:
 * - "grams": decimal points for non-whole numbers (e.g. "2.5 g", "3.5 g", "168 g")
 * - "volume" (Cups): kitchen fractions for non-whole numbers (e.g. "¾ cup", "1¼ cups", "1½ tbsp")
 */
export function formatIngredientMeasurement(
  ing: Ingredient,
  unitSystem: MeasurementSystem,
  scaleRatio: number,
  defaultSystem: MeasurementSystem = "volume"
): string {
  const safeScale = Number.isFinite(scaleRatio) && scaleRatio > 0 ? scaleRatio : 1;
  const amount = typeof ing.amount === "number" && Number.isFinite(ing.amount) ? ing.amount : 0;
  const unit = (ing.unit || "").trim();

  // Qualitative or header rows (e.g., amount 0, "to taste", "as needed")
  if (amount <= 0) {
    return unit;
  }

  if (unitSystem === "grams") {
    const computed =
      typeof ing.gramAmount === "number" && Number.isFinite(ing.gramAmount) && ing.gramAmount > 0
        ? null
        : computeIngredientMeasurements(ing);
    const baseGrams =
      typeof ing.gramAmount === "number" && Number.isFinite(ing.gramAmount) && ing.gramAmount > 0
        ? ing.gramAmount
        : computed?.gramAmount;
    const isSourceGrams =
      ing.gramSource === "source" ||
      computed?.gramSource === "source" ||
      METRIC_WEIGHT_UNITS.has(normalizeUnitKey(unit));

    if (baseGrams !== undefined && baseGrams > 0) {
      const scaledGrams =
        Math.abs(safeScale - 1) < 1e-6 && isSourceGrams
          ? parseFloat(baseGrams.toFixed(2))
          : roundGramAmount(baseGrams * safeScale);
      return `${scaledGrams} g`;
    }

    // Unconvertible item (e.g. "3 medium", "6 large", "1 can") stays natural with decimal scaling
    return [formatScaledDecimalAmount(amount, safeScale), unit].filter(Boolean).join(" ");
  }

  // unitSystem === "volume" (Cups / US customary) -> fractions for non-whole numbers
  const unitKey = normalizeUnitKey(unit);
  const needsVolumeConversion =
    METRIC_WEIGHT_UNITS.has(unitKey) ||
    (METRIC_VOLUME_TO_ML[unitKey] !== undefined && defaultSystem === "grams");

  if (needsVolumeConversion) {
    let volAmt = ing.volumeAmount;
    let volUnit = ing.volumeUnit;
    let isSourceVol = ing.volumeSource === "source";
    if (!(typeof volAmt === "number" && Number.isFinite(volAmt) && volAmt > 0 && volUnit)) {
      const computed = computeIngredientMeasurements(ing);
      volAmt = computed.volumeAmount;
      volUnit = computed.volumeUnit;
      isSourceVol = computed.volumeSource === "source";
    }
    if (volAmt && volUnit) {
      if (Math.abs(safeScale - 1) < 1e-6 && isSourceVol) {
        return [formatFractionAmount(volAmt), pluralizeDisplayUnit(volUnit, volAmt)]
          .filter(Boolean)
          .join(" ");
      }
      return formatScaledConvertedVolume(volAmt, volUnit, safeScale);
    }
  }

  // Native volume / US customary / count items render with fractions for non-whole numbers
  const scaled = amount * safeScale;
  const displayUnit = pluralizeDisplayUnit(unit, scaled);
  return [formatFractionAmount(scaled), displayUnit].filter(Boolean).join(" ");
}
