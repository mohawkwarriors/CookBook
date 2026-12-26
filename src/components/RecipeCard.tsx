import React, { useState, useEffect, memo } from "react";
import { Clock, ChevronRight, Bookmark } from "lucide-react";
import { Recipe } from "../types";
import RecipeIcon from "./RecipeIcon";
import { formatTime, getMealTypeColor } from "../lib/utils";

export type CardImagePriority = "lcp" | "eager" | "lazy";

interface RecipeCardProps {
  recipe: Recipe;
  href: string;
  onView: (recipe: Recipe) => void;
  onPrefetch?: () => void;
  viewMode?: "grid" | "list";
  isBookmarked?: boolean;
  isBookmarkMenuOpen?: boolean;
  onBookmark?: (recipe: Recipe, anchorEl?: HTMLElement | null) => void;
  imagePriority?: CardImagePriority;
}

function isModifiedLinkClick(e: React.MouseEvent<HTMLAnchorElement>): boolean {
  return e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
}

const RecipeCard = memo(function RecipeCard({
  recipe,
  href,
  onView,
  onPrefetch,
  viewMode = "grid",
  isBookmarked = false,
  isBookmarkMenuOpen = false,
  onBookmark,
  imagePriority = "lazy",
}: RecipeCardProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [recipe.imageUrl]);

  const hasImage = Boolean(recipe.imageUrl) && !imgFailed;

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isModifiedLinkClick(e)) return;
    e.preventDefault();
    onView(recipe);
  };

  // Follow modern image priority rules:
  // - LCP (first 1-2 cards): fetchPriority="high", no loading="lazy"
  // - Above-fold eager: omit both attributes so browser uses default eager priority
  // - Below-fold lazy: loading="lazy" only, omit fetchPriority
  const imgLoadingAttr = imagePriority === "lazy" ? ("lazy" as const) : undefined;
  const imgFetchPriorityAttr = imagePriority === "lcp" ? ("high" as const) : undefined;

  if (viewMode === "list") {
    return (
      <article
        onPointerEnter={onPrefetch}
        onTouchStart={onPrefetch}
        className="relative group flex items-center gap-3.5 p-2.5 rounded-xl border border-border/80 bg-card hover:bg-secondary/60 hover:border-foreground/15 active:scale-[0.99] transition-[background-color,border-color,transform] duration-200 select-none has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-ring has-[a:focus-visible]:outline-offset-2"
      >
        <div className="w-14 h-14 shrink-0 overflow-hidden rounded-lg bg-muted relative">
          {hasImage ? (
            <img
              src={recipe.imageUrl}
              alt={recipe.title}
              referrerPolicy="no-referrer"
              loading={imgLoadingAttr}
              fetchPriority={imgFetchPriorityAttr}
              decoding="async"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-400 ease-out"
            />
          ) : (
            <RecipeIcon recipe={recipe} variant="compact" className="w-full h-full" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <h3 className="font-serif text-[17px] font-semibold text-foreground truncate group-hover:text-primary-dark transition-colors">
            <a
              href={href}
              onClick={handleLinkClick}
              onFocus={onPrefetch}
              className="after:absolute after:inset-0 after:rounded-xl focus:outline-none"
            >
              {recipe.title}
            </a>
          </h3>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
            {recipe.mealType && (
              <span
                className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full shrink-0 ${getMealTypeColor(
                  recipe.mealType
                )}`}
              >
                {recipe.mealType}
              </span>
            )}
            <span className="truncate">{recipe.cuisine}</span>
            <span className="opacity-40">·</span>
            <span className="inline-flex items-center gap-1 tabular-nums shrink-0">
              <Clock className="w-3 h-3" />
              {formatTime(recipe.cookingTime)}
            </span>
          </div>
        </div>

        {onBookmark && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onBookmark(recipe, e.currentTarget);
            }}
            aria-haspopup="dialog"
            aria-expanded={isBookmarkMenuOpen}
            className={`relative z-10 w-11 h-11 md:w-9 md:h-9 rounded-full flex items-center justify-center transition-[colors,transform] active:scale-90 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
              isBookmarked || isBookmarkMenuOpen
                ? "text-foreground bg-secondary"
                : "text-muted-foreground/80 hover:text-foreground hover:bg-secondary"
            }`}
            title={isBookmarked ? "Saved in collection" : "Save to collection"}
            aria-label={isBookmarked ? "Manage collections for this recipe" : "Save to collection"}
          >
            <Bookmark
              className={`w-4 h-4 transition-transform duration-200 ${
                isBookmarked ? "fill-foreground text-foreground scale-105" : ""
              }`}
            />
          </button>
        )}

        <ChevronRight className="w-4 h-4 text-muted-foreground/50 group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0 mr-1" />
      </article>
    );
  }

  return (
    <article
      onPointerEnter={onPrefetch}
      onTouchStart={onPrefetch}
      className="relative group flex flex-col select-none h-full rounded-xl active:scale-[0.98] transition-transform duration-150 ease-out has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-ring has-[a:focus-visible]:outline-offset-2"
    >
      {/* Cook Well 4:5 Portrait Cover Frame */}
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-muted border border-border/50">
        {hasImage ? (
          <>
            <img
              src={recipe.imageUrl}
              alt={recipe.title}
              referrerPolicy="no-referrer"
              loading={imgLoadingAttr}
              fetchPriority={imgFetchPriorityAttr}
              decoding="async"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.035]"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/35 via-black/10 to-transparent opacity-80" />
          </>
        ) : (
          <RecipeIcon
            recipe={recipe}
            variant="cover"
            className="w-full h-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.035]"
          />
        )}

        {/* Top-Right Bookmark Action (always visible on touch devices; hover-reveal only on true hover pointers) */}
        {onBookmark && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onBookmark(recipe, e.currentTarget);
            }}
            aria-haspopup="dialog"
            aria-expanded={isBookmarkMenuOpen}
            className={`absolute top-2 right-2 z-10 w-11 h-11 [@media(hover:hover)_and_(pointer:fine)]:w-9 [@media(hover:hover)_and_(pointer:fine)]:h-9 rounded-full flex items-center justify-center transition-[colors,opacity,transform] duration-200 active:scale-90 cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${
              isBookmarked || isBookmarkMenuOpen
                ? "bg-foreground text-background shadow-sm opacity-100"
                : hasImage
                ? "bg-black/70 text-white hover:bg-black/85 opacity-95 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 focus:opacity-100"
                : "bg-background/95 dark:bg-black/70 text-foreground/85 dark:text-[#F7F1E8]/90 hover:text-foreground dark:hover:text-[#F7F1E8] dark:hover:bg-black/85 border border-border/70 dark:border-white/15 shadow-[0_1px_2px_rgba(0,0,0,0.06)] opacity-95 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 focus:opacity-100"
            }`}
            title={isBookmarked ? "Saved in collection" : "Save to collection"}
            aria-label={isBookmarked ? "Manage collections for this recipe" : "Save to collection"}
          >
            <Bookmark
              className={`w-4 h-4 [@media(hover:hover)_and_(pointer:fine)]:w-3.5 [@media(hover:hover)_and_(pointer:fine)]:h-3.5 transition-transform duration-200 ${
                isBookmarked ? "fill-primary text-primary scale-105" : ""
              }`}
            />
          </button>
        )}

        {/* High-Contrast Time Pill (no backdrop-blur overdraw) */}
        {recipe.cookingTime > 0 && (
          <div
            className={`pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium tabular-nums ${
              hasImage
                ? "bg-black/75 text-white"
                : "bg-background/95 dark:bg-black/75 text-foreground dark:text-[#F7F1E8] border border-border/70 dark:border-white/15 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
            }`}
          >
            <Clock className="w-3 h-3 opacity-85" />
            <span>{formatTime(recipe.cookingTime)}</span>
          </div>
        )}
      </div>

      {/* Borderless Editorial Text + Food Category Color Tag */}
      <div className="flex flex-col gap-1.5 pt-2.5 px-0.5 min-w-0">
        <h3
          title={recipe.title}
          className="font-serif text-[18px] sm:text-[19px] font-semibold text-foreground leading-[1.25] tracking-[-0.01em] line-clamp-2 group-hover:text-primary-dark transition-colors"
        >
          <a
            href={href}
            onClick={handleLinkClick}
            onFocus={onPrefetch}
            className="after:absolute after:inset-0 after:rounded-xl focus:outline-none"
          >
            {recipe.title}
          </a>
        </h3>
        <div className="flex items-center flex-nowrap gap-1.5 text-xs text-muted-foreground min-w-0">
          {recipe.mealType && (
            <span
              className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full shrink-0 ${getMealTypeColor(
                recipe.mealType
              )}`}
            >
              {recipe.mealType}
            </span>
          )}
          {recipe.cuisine && (
            <span className="truncate text-xs text-muted-foreground">
              {recipe.cuisine}
            </span>
          )}
        </div>
      </div>
    </article>
  );
});

export default RecipeCard;
