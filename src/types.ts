export type MeasurementSystem = "volume" | "grams";

export interface Ingredient {
  name: string;
  amount: number;
  unit: string;
  group?: string;
  /** Pre-computed or author-provided weight equivalent in grams for base recipe servings */
  gramAmount?: number;
  /** "source" when gramAmount came verbatim from the original recipe source */
  gramSource?: "source";
  /** Pre-computed or author-provided volume/US customary equivalent amount for base recipe servings */
  volumeAmount?: number;
  /** Pre-computed or author-provided volume/US customary equivalent unit (e.g. "cup", "cups", "tbsp", "tsp", "oz", "lb") */
  volumeUnit?: string;
  /** "source" when volumeAmount/volumeUnit came verbatim from the original recipe source */
  volumeSource?: "source";
}

export interface Recipe {
  id?: string;
  slug?: string;
  previousSlugs?: string[];
  title: string;
  description: string;
  cuisine: string; // e.g. "Desi", "Persian", "Italian", "Mexican", "Asian", "American", "Mediterranean", "Middle Eastern", "Other"
  mealType?: "Starter" | "Main" | "Side" | "Drink" | "Dessert" | "Snack";
  cookingTime: number; // in minutes
  servings: number;
  ingredients: Ingredient[];
  instructions: string[];
  imageUrl?: string;
  sourceUrl?: string;
  notes?: string;
  /** Original/source measurement system used as the recipe's default toggle state */
  defaultUnitSystem?: MeasurementSystem;
  nutrition?: {
    calories: number;
    protein: number; // in grams
    carbs: number; // in grams
    fat: number; // in grams
  };
  createdAt?: string;
}

export type SearchFocusMode = "all" | "authentic" | "quick" | "community";

export type RecipeOriginType =
  | "verified-web"
  | "community-consensus"
  | "chef-video"
  | "editorial-curated";

export type RecipeDetailSource =
  | "web-extracted"
  | "page-extracted"
  | "gemini-curated";

export interface TopRatedRecipe extends Recipe {
  source?: string;
  rating?: number | string;
  reviewCount?: string;
  keyTechnique?: string;
  whyChosen?: string;
  styleVariant?: string;
  originType?: RecipeOriginType;
  detailSource?: RecipeDetailSource;
}

export interface RecipeSearchMeta {
  mode: SearchFocusMode;
  strategy: "hybrid-web-rag" | "gemini-grounded" | "gemini-curated" | "web-extracted";
  sourcesConsulted: number;
  communityInsightsUsed: boolean;
  broadenedQuery?: string;
  durationMs?: number;
  modelUsed?: string;
  timingsMs?: {
    web?: number;
    gemini?: number;
    urlResolve?: number;
    tier3?: number;
    total: number;
  };
}

export interface MealPlanEntry {
  id?: string;
  date: string; // "YYYY-MM-DD"
  mealType: "Breakfast" | "Lunch" | "Dinner" | "Snack";
  recipeId: string;
  recipeTitle: string;
  servings: number;
}

export interface RecipeFilters {
  searchQuery: string;
  cuisine: string;
  mealType: string;
  maxCookingTime: number;
}

export interface RecipeCollection {
  id: string;
  slug?: string;
  name: string;
  recipeIds: string[];
  createdAt: string;
}
