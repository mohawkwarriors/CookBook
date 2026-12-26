import React, { useEffect, useState } from "react";
import {
  Star,
  Clock,
  Users,
  Check,
  ChevronDown,
  Loader2,
  BookmarkPlus,
  ArrowRight,
  Lightbulb,
  Utensils,
  BookOpen,
  Flame,
  Globe,
  ExternalLink,
  ShieldCheck,
  MessageSquare,
  PlayCircle,
} from "lucide-react";
import {
  MeasurementSystem,
  RecipeDetailSource,
  RecipeOriginType,
  TopRatedRecipe,
} from "../types";
import { formatTime, getMealTypeColor } from "../lib/utils";
import {
  formatIngredientMeasurement,
  getCleanIngredientDisplayName,
  getRecipeDefaultUnitSystem,
} from "../lib/ingredientMeasurements";
import UnitSystemToggle from "./UnitSystemToggle";

interface Props {
  recipe: TopRatedRecipe;
  index: number;
  isExpanded: boolean;
  isSavingThis: boolean;
  isSavedThis: boolean;
  savedLabel?: string;
  isLoadingDetails?: boolean;
  isCustomizingThis?: boolean;
  detailsError?: string | null;
  saveError?: string | null;
  onExpand: () => void;
  onSelect: () => void;
  onQuickSave: () => void;
  onRetryDetails?: () => void;
}

function getSafeSourceHref(recipe: TopRatedRecipe): string {
  const raw = typeof recipe.sourceUrl === "string" ? recipe.sourceUrl.trim() : "";
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch {
      // fall through to search URL
    }
  }
  const query = [recipe.title, recipe.source, "recipe"].filter(Boolean).join(" ");
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

function getOriginBadge(originType?: RecipeOriginType) {
  switch (originType) {
    case "verified-web":
      return { label: "Verified Web", Icon: ShieldCheck };
    case "community-consensus":
      return { label: "Community Pick", Icon: MessageSquare };
    case "chef-video":
      return { label: "Chef Video", Icon: PlayCircle };
    default:
      return null;
  }
}

function getDetailSourceBadge(detailSource?: RecipeDetailSource) {
  switch (detailSource) {
    case "web-extracted":
      return {
        label: "Verified from Source",
        Icon: ShieldCheck,
        className:
          "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
      };
    case "page-extracted":
      return {
        label: "Extracted from Page",
        Icon: ShieldCheck,
        className: "bg-secondary text-foreground border-border",
      };
    case "gemini-curated":
      return {
        label: "AI-Adapted Recipe",
        Icon: Lightbulb,
        className:
          "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
      };
    default:
      return null;
  }
}

const TopRatedSearchCard: React.FC<Props> = ({
  recipe,
  index,
  isExpanded,
  isSavingThis,
  isSavedThis,
  savedLabel = "Saved",
  isLoadingDetails = false,
  isCustomizingThis = false,
  detailsError = null,
  saveError = null,
  onExpand,
  onSelect,
  onQuickSave,
  onRetryDetails,
}) => {
  const sourceHref = getSafeSourceHref(recipe);
  const originBadge = getOriginBadge(recipe.originType);
  const detailBadge = getDetailSourceBadge(recipe.detailSource);
  const hasDetails =
    (recipe.ingredients?.length || 0) > 0 && (recipe.instructions?.length || 0) > 0;
  const defaultUnitSystem = getRecipeDefaultUnitSystem(recipe);
  const [unitSystem, setUnitSystem] = useState<MeasurementSystem>(defaultUnitSystem);

  useEffect(() => {
    setUnitSystem(getRecipeDefaultUnitSystem(recipe));
  }, [recipe.id, recipe.title, recipe.defaultUnitSystem, recipe.ingredients?.length]);
  const numericRating =
    typeof recipe.rating === "number"
      ? recipe.rating
      : typeof recipe.rating === "string"
      ? parseFloat(recipe.rating)
      : NaN;
  const hasRealRating = Number.isFinite(numericRating) && numericRating > 0;

  return (
    <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 transition-colors hover:border-foreground/20">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-foreground text-background">
              #{index + 1}
            </span>

            {recipe.source && (
              <a
                href={sourceHref}
                target="_blank"
                rel="noopener noreferrer"
                title={`Open original source: ${recipe.source}`}
                className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full bg-secondary text-foreground hover:bg-foreground hover:text-background transition-colors truncate max-w-[220px] sm:max-w-none"
              >
                <span className="truncate">{recipe.source}</span>
                <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
              </a>
            )}

            {originBadge && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border border-border bg-background/70 text-muted-foreground">
                <originBadge.Icon className="w-3 h-3 text-primary-dark shrink-0" />
                <span>{originBadge.label}</span>
              </span>
            )}

            {recipe.styleVariant && (
              <span className="inline-flex items-center text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-primary/12 text-foreground border border-primary/25">
                {recipe.styleVariant}
              </span>
            )}

            {hasRealRating && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground tabular-nums">
                <Star className="w-3 h-3 fill-foreground text-foreground" />
                <span className="text-foreground font-semibold">{recipe.rating}</span>
                {recipe.reviewCount && <span>({recipe.reviewCount})</span>}
              </span>
            )}
          </div>

          <h3 className="text-base font-semibold text-foreground tracking-tight leading-snug">
            <a
              href={sourceHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-baseline gap-1.5 hover:underline decoration-foreground/40 underline-offset-2 group"
            >
              <span>{recipe.title}</span>
              <ExternalLink className="w-3.5 h-3.5 text-muted-foreground opacity-65 group-hover:opacity-100 transition-opacity shrink-0 translate-y-0.5" />
            </a>
          </h3>
          {recipe.description && (
            <p className="text-xs sm:text-sm text-muted-foreground mt-1 line-clamp-2 leading-relaxed">
              {recipe.description}
            </p>
          )}
          {recipe.whyChosen && (
            <p className="text-xs text-foreground/85 mt-2 pl-2.5 border-l-2 border-primary/60 leading-relaxed">
              <span className="font-semibold text-foreground">Why it stands out: </span>
              {recipe.whyChosen}
            </p>
          )}
        </div>

        {/* Desktop & Tablet Actions */}
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onQuickSave}
            disabled={isSavingThis || isSavedThis || isCustomizingThis}
            className={`min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-3.5 text-xs font-medium rounded-full border transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-70 ${
              isSavedThis
                ? "bg-primary/15 border-primary/40 text-foreground"
                : "border-border text-foreground hover:bg-secondary"
            }`}
          >
            {isSavingThis ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isSavedThis ? (
              <>
                <Check className="w-3.5 h-3.5 text-primary-dark" strokeWidth={2.5} />
                <span>{savedLabel}</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span>Quick Save</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onSelect}
            disabled={isCustomizingThis || isSavingThis}
            className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 [@media(hover:hover)_and_(pointer:fine)]:h-9 px-4 text-xs font-medium bg-foreground text-background rounded-full hover:opacity-85 transition-opacity flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
          >
            {isCustomizingThis ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading...</span>
              </>
            ) : (
              <>
                <span>Customize</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* Meta Strip */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-3 text-xs text-muted-foreground">
        {recipe.mealType && (
          <span
            className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full shrink-0 ${getMealTypeColor(
              recipe.mealType
            )}`}
          >
            {recipe.mealType}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <Globe className="w-3.5 h-3.5" />
          {recipe.cuisine}
        </span>
        {typeof recipe.cookingTime === "number" && recipe.cookingTime > 0 && (
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Clock className="w-3.5 h-3.5" />
            {formatTime(recipe.cookingTime)}
          </span>
        )}
        {typeof recipe.servings === "number" && recipe.servings > 0 && (
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Users className="w-3.5 h-3.5" />
            {recipe.servings} servings
          </span>
        )}
        {typeof recipe.nutrition?.calories === "number" && recipe.nutrition.calories > 0 && (
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Flame className="w-3.5 h-3.5" />
            {recipe.nutrition.calories} kcal
          </span>
        )}
      </div>

      {recipe.keyTechnique && (
        <div className="mt-3 p-3.5 bg-secondary/60 border border-border rounded-xl">
          <div className="flex items-center gap-1.5 text-foreground font-semibold text-[11px] uppercase tracking-wider">
            <Lightbulb className="w-3.5 h-3.5 text-primary-dark shrink-0" />
            <span>Key Technique</span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed mt-1">
            {recipe.keyTechnique}
          </p>
        </div>
      )}

      {/* Mobile Actions (>=44px touch height) */}
      <div className="grid grid-cols-2 gap-2 mt-3.5 pt-3.5 border-t border-border sm:hidden">
        <button
          type="button"
          onClick={onQuickSave}
          disabled={isSavingThis || isSavedThis || isCustomizingThis}
          className={`h-11 text-xs font-medium rounded-full border flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70 ${
            isSavedThis
              ? "bg-primary/15 border-primary/40 text-foreground"
              : "border-border text-foreground hover:bg-secondary"
          }`}
        >
          {isSavingThis ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : isSavedThis ? (
            <>
              <Check className="w-3.5 h-3.5 text-primary-dark" />
              <span>{savedLabel}</span>
            </>
          ) : (
            <>
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Save</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onSelect}
          disabled={isCustomizingThis || isSavingThis}
          className="h-11 text-xs font-medium bg-foreground text-background rounded-full flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-70"
        >
          {isCustomizingThis ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Loading...</span>
            </>
          ) : (
            <>
              <span>Customize</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>

      {/* Inline Save Error */}
      {saveError && (
        <div
          role="alert"
          className="mt-2.5 p-2.5 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs rounded-xl border border-red-200 dark:border-red-900/50 flex items-center justify-between gap-2"
        >
          <span>{saveError}</span>
          <button
            type="button"
            onClick={onQuickSave}
            className="min-h-9 px-2 font-semibold underline hover:no-underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Inline error when Quick Save or Customize failed to hydrate while collapsed */}
      {!isExpanded && detailsError && !saveError && (
        <div
          role="alert"
          className="mt-2.5 p-2.5 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs rounded-xl border border-red-200 dark:border-red-900/50 flex items-center justify-between gap-2"
        >
          <span className="truncate">{detailsError}</span>
          {onRetryDetails && (
            <button
              type="button"
              onClick={onRetryDetails}
              className="min-h-9 px-2 font-semibold underline hover:no-underline cursor-pointer shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Preview Accordion */}
      <div className="mt-3 pt-1 border-t border-border/70">
        <button
          type="button"
          onClick={onExpand}
          aria-expanded={isExpanded}
          className="w-full min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-0 flex items-center justify-between py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {isLoadingDetails && !hasDetails ? (
              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
            ) : (
              <Utensils className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">
              {hasDetails
                ? `Ingredients (${recipe.ingredients.length}) & Steps (${recipe.instructions.length})`
                : isLoadingDetails
                ? "Loading ingredients & steps..."
                : "Preview ingredients & steps"}
            </span>
          </span>
          <span className="flex items-center gap-1 shrink-0 ml-2">
            <span>{isExpanded ? "Hide" : isLoadingDetails ? "Loading..." : "Preview"}</span>
            <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
          </span>
        </button>

        {isExpanded && (
          isLoadingDetails && !hasDetails ? (
            <div className="mt-2 pt-3 border-t border-border/70 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Loading full recipe ingredients &amp; steps...</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 animate-pulse">
                <div className="bg-secondary/50 p-3.5 rounded-xl border border-border/60 space-y-2">
                  <div className="h-3.5 w-24 bg-muted rounded" />
                  <div className="h-3 w-full bg-muted/70 rounded" />
                  <div className="h-3 w-5/6 bg-muted/70 rounded" />
                  <div className="h-3 w-4/6 bg-muted/70 rounded" />
                </div>
                <div className="bg-secondary/50 p-3.5 rounded-xl border border-border/60 space-y-2">
                  <div className="h-3.5 w-20 bg-muted rounded" />
                  <div className="h-3 w-full bg-muted/70 rounded" />
                  <div className="h-3 w-11/12 bg-muted/70 rounded" />
                  <div className="h-3 w-4/5 bg-muted/70 rounded" />
                </div>
              </div>
            </div>
          ) : detailsError && !hasDetails ? (
            <div
              role="alert"
              className="mt-2 p-3 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs rounded-xl border border-red-200 dark:border-red-900/50 flex items-center justify-between gap-2"
            >
              <span>{detailsError}</span>
              {onRetryDetails && (
                <button
                  type="button"
                  onClick={onRetryDetails}
                  className="min-h-9 px-2 font-semibold underline hover:no-underline cursor-pointer shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          ) : (
            <div className="mt-2 pt-3 border-t border-border/70 space-y-2.5 text-xs">
              {detailBadge && (
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${detailBadge.className}`}
                  >
                    <detailBadge.Icon className="w-3 h-3 shrink-0" />
                    <span>{detailBadge.label}</span>
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-secondary/50 p-3.5 rounded-xl border border-border/60 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-foreground mb-2 pb-1.5 border-b border-border/60">
                    <span className="flex items-center gap-1.5">
                      <Utensils className="w-3.5 h-3.5 text-muted-foreground" />
                      <span>Ingredients</span>
                    </span>
                    <UnitSystemToggle
                      value={unitSystem}
                      onChange={setUnitSystem}
                      defaultSystem={defaultUnitSystem}
                      size="sm"
                    />
                  </div>
                  <ul className="divide-y divide-border/50">
                    {recipe.ingredients?.map((ing, i) => {
                      const qtyText = formatIngredientMeasurement(
                        ing,
                        unitSystem,
                        1,
                        defaultUnitSystem
                      );
                      return (
                        <li key={i} className="flex items-baseline justify-between py-1.5 gap-2">
                          <span className="text-foreground break-words min-w-0">
                            {getCleanIngredientDisplayName(ing)}
                          </span>
                          {qtyText && (
                            <span className="font-mono text-muted-foreground shrink-0 tabular-nums">
                              {qtyText}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="bg-secondary/50 p-3.5 rounded-xl border border-border/60 min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground mb-2 pb-1.5 border-b border-border/60">
                    <BookOpen className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>Method</span>
                  </div>
                  <ol className="space-y-2">
                    {recipe.instructions?.map((step, i) => (
                      <li key={i} className="flex items-start gap-2.5 leading-relaxed text-muted-foreground">
                        <span className="w-5 h-5 rounded-full bg-foreground text-background font-semibold text-[10px] flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                          {i + 1}
                        </span>
                        <span className="flex-1 text-foreground/90 break-words">{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
};

export default TopRatedSearchCard;
