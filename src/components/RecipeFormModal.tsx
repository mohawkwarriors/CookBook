import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, Suspense } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Loader2,
  Plus,
  Minus,
  Trash2,
  ArrowRight,
  Search,
  PenTool,
  Link2,
  Wand2,
  Check,
  Upload,
  Sparkles,
  X,
  RefreshCw,
  Image as ImageIcon,
  ChevronDown,
  ChevronUp,
  FolderInput,
} from "lucide-react";
import { Recipe, Ingredient, TopRatedRecipe } from "../types";
import TopRatedSearch from "./TopRatedSearch";
import RecipeIcon from "./RecipeIcon";
import { formatTime, getMealTypeButtonColor } from "../lib/utils";
import { compressImageFile, searchStandInPhotosDetailed, StandInPhoto } from "../lib/imageSearch";
import { stripWebsiteSourceNotes } from "../lib/recipeNotes";
import { lazyWithRetry, ViewErrorBoundary } from "../lib/lazyWithRetry";
import {
  EditableIngredientSection,
  EditableInstructionSection,
  createRecipeSectionId,
  flattenIngredientSections,
  flattenInstructionSections,
  formatComponentLabel,
  ingredientsToSections,
  instructionsToSections,
  parseInstructionChapters,
} from "../lib/recipeComponents";

const RecipeBuilderGame = lazyWithRetry(() => import("./RecipeBuilderGame"), "recipe-builder");

export type AddRecipeTab = "search" | "scraper" | "manual" | "builder";

interface RecipeFormModalProps {
  onClose: () => void;
  onSave: (recipe: Omit<Recipe, "id" | "createdAt">) => Promise<void>;
  onBackgroundSave?: (recipe: Omit<Recipe, "id" | "createdAt">) => Promise<void>;
  editingRecipe?: Recipe | null;
  formId?: string;
  onSavingChange?: (isSaving: boolean) => void;
  initialTab?: AddRecipeTab;
  initialSearchQuery?: string;
  onConsumeInitialSearchQuery?: () => void;
}

const CUISINES = [
  "All", "Desi", "Persian", "Middle Eastern", "American", "Italian", "Mexican",
  "Asian", "Thai", "Mediterranean", "French", "Japanese", "Caribbean", "Other"
];

const VALID_RECIPE_CUISINES = CUISINES.filter((c) => c !== "All");

const MEAL_TYPES = ["All", "Starter", "Main", "Side", "Drink", "Dessert", "Snack"] as const;
type ValidMealType = Exclude<(typeof MEAL_TYPES)[number], "All">;
const VALID_RECIPE_MEAL_TYPES: readonly ValidMealType[] = [
  "Starter",
  "Main",
  "Side",
  "Drink",
  "Dessert",
  "Snack",
];

function normalizeMealType(raw?: string): ValidMealType {
  if (!raw) return "Main";
  if (raw.toLowerCase() === "appetizer") return "Starter";
  const match = VALID_RECIPE_MEAL_TYPES.find((t) => t.toLowerCase() === raw.toLowerCase());
  return match || "Main";
}

function sanitizeHttpUrl(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return "";
}

function sanitizeImageOrDataUrl(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-zA-Z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  return sanitizeHttpUrl(trimmed);
}

const COOK_TIME_PRESETS = [
  { label: "15m", mins: 15 },
  { label: "30m", mins: 30 },
  { label: "45m", mins: 45 },
  { label: "1 hr", mins: 60 },
  { label: "2 hr", mins: 120 },
  { label: "4 hr", mins: 240 },
];

interface FormIngredient extends Ingredient {
  amountText: string;
}

function formatAmountInput(amount: number | undefined): string {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount === 0) return "";
  return String(amount);
}

function createBlankIngredient(): FormIngredient {
  return { name: "", amount: 1, unit: "", amountText: "1" };
}

function toFormIngredients(list?: Ingredient[] | null): FormIngredient[] {
  if (!list || list.length === 0) {
    return [createBlankIngredient()];
  }
  return list.map((item) => ({
    ...item,
    amountText: formatAmountInput(item.amount),
  }));
}

function SectionMoveButton({
  currentSectionId,
  sections,
  ariaLabel,
  onMove,
}: {
  currentSectionId: string;
  sections: Array<{ id: string; title: string }>;
  ariaLabel: string;
  onMove: (targetSectionId: string) => void;
}) {
  return (
    <div
      className="relative w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors shrink-0"
      title="Move to another section"
    >
      <FolderInput className="w-3.5 h-3.5 pointer-events-none" />
      <select
        aria-label={ariaLabel}
        value={currentSectionId}
        onChange={(e) => {
          const targetId = e.target.value;
          if (targetId && targetId !== currentSectionId) {
            onMove(targetId);
          }
        }}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
      >
        {sections.map((sec, idx) => (
          <option key={sec.id} value={sec.id}>
            {idx + 1}. {sec.title.trim() || (idx === 0 ? "Main" : `Part ${idx + 1}`)}
          </option>
        ))}
      </select>
    </div>
  );
}

function parseIngredientAmount(amountText: string, fallbackAmount: number): number {
  const trimmed = amountText.trim();
  if (!trimmed) return 0;
  // Support simple ASCII fractions like "1/2" or mixed "1 1/2" as well as decimals like "0.5"
  const mixedMatch = trimmed.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixedMatch) {
    const denom = parseInt(mixedMatch[3], 10);
    if (denom > 0) return parseInt(mixedMatch[1], 10) + parseInt(mixedMatch[2], 10) / denom;
  }
  const fracMatch = trimmed.match(/^(\d+)\/(\d+)$/);
  if (fracMatch) {
    const denom = parseInt(fracMatch[2], 10);
    if (denom > 0) return parseInt(fracMatch[1], 10) / denom;
  }
  const parsed = parseFloat(trimmed);
  if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  return Number.isFinite(fallbackAmount) && fallbackAmount >= 0 ? fallbackAmount : 0;
}

function StepTextarea({
  value,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const adjustHeight = useCallback(() => {
    const el = ref.current;
    if (!el) return;

    const scrollPositions: Array<{ node: HTMLElement; top: number }> = [];
    let parent = el.parentElement;
    while (parent) {
      if (parent.scrollHeight > parent.clientHeight) {
        scrollPositions.push({ node: parent, top: parent.scrollTop });
      }
      parent = parent.parentElement;
    }
    const windowScrollX = window.scrollX;
    const windowScrollY = window.scrollY;

    el.style.height = "auto";
    const computed = window.getComputedStyle(el);
    const borderHeight =
      parseFloat(computed.borderTopWidth || "0") +
      parseFloat(computed.borderBottomWidth || "0");
    el.style.height = `${Math.ceil(el.scrollHeight + borderHeight)}px`;

    for (const { node, top } of scrollPositions) {
      if (node.scrollTop !== top) {
        node.scrollTop = top;
      }
    }
    if (window.scrollY !== windowScrollY) {
      window.scrollTo(windowScrollX, windowScrollY);
    }
  }, []);

  useLayoutEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let cancelled = false;
    let prevWidth = el.clientWidth;
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const nextWidth = entries[0]?.contentRect.width ?? el.clientWidth;
            if (Math.abs(nextWidth - prevWidth) > 0.5) {
              prevWidth = nextWidth;
              adjustHeight();
            }
          })
        : null;
    observer?.observe(el);

    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) adjustHeight();
      });
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [adjustHeight]);

  return <textarea ref={ref} value={value} {...props} />;
}

export default function RecipeFormModal({
  onClose,
  onSave,
  onBackgroundSave,
  editingRecipe,
  formId,
  onSavingChange,
  initialTab = "search",
  initialSearchQuery,
  onConsumeInitialSearchQuery,
}: RecipeFormModalProps) {
  const [activeTab, setActiveTab] = useState<AddRecipeTab>(initialTab);
  const [url, setUrl] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [isScraping, setIsScraping] = useState(false);
  const [scrapeError, setScrapeError] = useState<string | null>(null);

  // Form states
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [cuisine, setCuisine] = useState("American");
  const [mealType, setMealType] = useState<(typeof MEAL_TYPES)[number] | "">("Main");
  const [cookHours, setCookHours] = useState<string>("");
  const [cookMinutes, setCookMinutes] = useState<string>("30");

  const parsedHours = Math.max(0, parseInt(cookHours, 10) || 0);
  const parsedMinutes = Math.max(0, parseInt(cookMinutes, 10) || 0);
  const cookingTime = parsedHours * 60 + parsedMinutes;

  const setCookingTime = (totalMins: number | undefined | null) => {
    const safeTotal = Math.min(5999, Math.max(0, Math.round(totalMins || 0)));
    const hrs = Math.floor(safeTotal / 60);
    const mins = safeTotal % 60;
    setCookHours(hrs > 0 ? String(hrs) : "");
    setCookMinutes(mins > 0 ? String(mins) : hrs > 0 ? "" : "30");
  };

  const handleCookMinutesBlur = () => {
    if (parsedMinutes >= 60) {
      const extraHours = Math.floor(parsedMinutes / 60);
      const remMins = parsedMinutes % 60;
      const nextHours = Math.min(99, parsedHours + extraHours);
      setCookHours(nextHours > 0 ? String(nextHours) : "");
      setCookMinutes(remMins > 0 ? String(remMins) : "");
    }
  };

  const stepCookHours = (delta: number) => {
    const nextHours = Math.max(0, Math.min(99, parsedHours + delta));
    setCookHours(nextHours > 0 ? String(nextHours) : "");
  };

  const stepCookMinutes = (delta: number) => {
    const nextTotal = Math.max(0, Math.min(99 * 60 + 55, cookingTime + delta));
    const hrs = Math.floor(nextTotal / 60);
    const mins = nextTotal % 60;
    setCookHours(hrs > 0 ? String(hrs) : "");
    setCookMinutes(mins > 0 ? String(mins) : "");
  };
  const [servings, setServings] = useState<number>(4);
  const [ingredientSections, setIngredientSections] = useState<
    EditableIngredientSection<FormIngredient>[]
  >(() => ingredientsToSections(toFormIngredients(), [], createBlankIngredient));
  const [instructionSections, setInstructionSections] = useState<
    EditableInstructionSection[]
  >(() => instructionsToSections([""]));
  const [collapsedIngSections, setCollapsedIngSections] = useState<Set<string>>(
    () => new Set()
  );
  const [collapsedStepSections, setCollapsedStepSections] = useState<Set<string>>(
    () => new Set()
  );
  const [imageUrl, setImageUrl] = useState("");
  const [coverPreviewError, setCoverPreviewError] = useState(false);
  const [notes, setNotes] = useState("");
  const [nutrition, setNutrition] = useState<Recipe["nutrition"]>(undefined);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadSectionsFromRecipe = useCallback(
    (rawIngredients?: Ingredient[] | null, rawInstructions?: string[] | null) => {
      const nextInstructions =
        rawInstructions && rawInstructions.length > 0 ? rawInstructions : [""];
      const chapterTitles = parseInstructionChapters(nextInstructions).chapters.map(
        (c) => c.title
      );
      const formIngs = toFormIngredients(rawIngredients);
      setIngredientSections(
        ingredientsToSections(formIngs, chapterTitles, createBlankIngredient)
      );
      setInstructionSections(instructionsToSections(nextInstructions));
      setCollapsedIngSections(new Set());
      setCollapsedStepSections(new Set());
    },
    []
  );

  const totalIngredients = ingredientSections.reduce((sum, s) => sum + s.items.length, 0);
  const totalInstructions = instructionSections.reduce((sum, s) => sum + s.steps.length, 0);
  const isMultiIng = ingredientSections.length >= 2;
  const isMultiStep = instructionSections.length >= 2;
  const canMirrorToMethod =
    isMultiIng && !isMultiStep && !instructionSections[0]?.title.trim();
  const canMirrorToIngredients =
    isMultiStep && !isMultiIng && !ingredientSections[0]?.title.trim();
  const previewIngredients = ingredientSections.flatMap((s) => s.items);
  const previewInstructions = instructionSections.flatMap((s) => s.steps);

  useEffect(() => {
    setCoverPreviewError(false);
  }, [imageUrl]);

  // Photo upload & stand-in suggestions state
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [standInPhotos, setStandInPhotos] = useState<StandInPhoto[]>([]);
  const [isLoadingStandIns, setIsLoadingStandIns] = useState(false);
  const [standInQuery, setStandInQuery] = useState("");
  const [standInDiagnostic, setStandInDiagnostic] = useState<string | null>(null);
  const [failedStandIns, setFailedStandIns] = useState<Set<string>>(new Set());
  const [fallbackStandIns, setFallbackStandIns] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrapeAbortRef = useRef<AbortController | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusTitleRef = useRef(false);
  const sectionTitleRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusSectionIdRef = useRef<string | null>(null);
  const standInRequestIdRef = useRef(0);
  const loadedRecipeKeyRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const targetId = pendingFocusSectionIdRef.current;
    if (!targetId) return;
    const el = sectionTitleRefs.current[targetId];
    if (el) {
      pendingFocusSectionIdRef.current = null;
      el.focus();
    }
  }, [ingredientSections, instructionSections]);

  const cancelInFlightScrape = () => {
    if (scrapeAbortRef.current) {
      scrapeAbortRef.current.abort();
      scrapeAbortRef.current = null;
    }
    setIsScraping(false);
  };

  useEffect(() => {
    return () => {
      scrapeAbortRef.current?.abort();
      scrapeAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (activeTab === "manual" && pendingFocusTitleRef.current) {
      pendingFocusTitleRef.current = false;
      const timer = setTimeout(() => {
        titleInputRef.current?.focus();
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [activeTab]);

  const loadStandInPhotos = async (
    queryText: string,
    cuisineText?: string,
    forceRefresh = false
  ) => {
    const q = queryText.trim();
    if (!q) return;
    const reqId = ++standInRequestIdRef.current;
    setIsLoadingStandIns(true);
    setFailedStandIns(new Set());
    setFallbackStandIns(new Set());
    setStandInDiagnostic(null);
    try {
      const result = await searchStandInPhotosDetailed(q, cuisineText, 10, { forceRefresh });
      if (standInRequestIdRef.current !== reqId) return;
      setStandInPhotos(result.photos);
      setStandInDiagnostic(result.diagnostic || null);
    } finally {
      if (standInRequestIdRef.current === reqId) {
        setIsLoadingStandIns(false);
      }
    }
  };

  useEffect(() => {
    // Key by recipe identity so live Firestore snapshot updates to the same
    // recipe never reset unsaved edits in progress.
    const nextKey = editingRecipe
      ? editingRecipe.id
        ? `edit:${editingRecipe.id}`
        : `draft:${editingRecipe.title || ""}:${editingRecipe.sourceUrl || ""}`
      : null;
    if (loadedRecipeKeyRef.current === nextKey) {
      return;
    }
    loadedRecipeKeyRef.current = nextKey;

    cancelInFlightScrape();
    if (editingRecipe) {
      setTitle(editingRecipe.title || "");
      setDescription(editingRecipe.description || "");
      setCuisine(
        VALID_RECIPE_CUISINES.includes(editingRecipe.cuisine) ? editingRecipe.cuisine : "Other"
      );
      setMealType(normalizeMealType(editingRecipe.mealType));
      setCookingTime(editingRecipe.cookingTime || 30);
      setServings(Math.max(1, Math.round(editingRecipe.servings || 4)));
      loadSectionsFromRecipe(editingRecipe.ingredients, editingRecipe.instructions);
      setImageUrl(editingRecipe.imageUrl || "");
      setNotes(editingRecipe.notes || "");
      setSourceUrl(sanitizeHttpUrl(editingRecipe.sourceUrl));
      setNutrition(editingRecipe.nutrition);
      setStandInQuery(editingRecipe.title || "");
      setStandInPhotos([]);
      setStandInDiagnostic(null);
      setImageError(null);
      setActiveTab("manual");

      // Automatically pull related stand-in photos when editing a recipe with no uploaded photo
      if (!editingRecipe.imageUrl && editingRecipe.title) {
        loadStandInPhotos(editingRecipe.title, editingRecipe.cuisine);
      }
    } else {
      setTitle("");
      setDescription("");
      setCuisine("American");
      setMealType("Main");
      setCookingTime(30);
      setServings(4);
      loadSectionsFromRecipe();
      setImageUrl("");
      setNotes("");
      setUrl("");
      setSourceUrl("");
      setNutrition(undefined);
      setStandInQuery("");
      setStandInPhotos([]);
      setStandInDiagnostic(null);
      setImageError(null);
      setActiveTab(initialTab);
    }
    setScrapeError(null);
    setFormError(null);
  }, [editingRecipe, initialTab]);

  useEffect(() => {
    if (!editingRecipe) {
      setActiveTab(initialTab);
    }
  }, [editingRecipe, initialTab]);

  const handleImageFileSelect = async (file: File | undefined | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setImageError("Please choose an image file (JPG, PNG, WebP, etc.).");
      return;
    }
    setIsUploadingImage(true);
    setImageError(null);
    try {
      const compressedDataUrl = await compressImageFile(file);
      setImageUrl(compressedDataUrl);
    } catch (err: any) {
      setImageError(err?.message || "Failed to process image. Please try another file.");
    } finally {
      setIsUploadingImage(false);
    }
  };

  const populateFormFromRecipe = (incoming: Partial<Recipe>, extraNotes?: string) => {
    cancelInFlightScrape();
    const resolvedTitle = incoming.title || "";
    const resolvedCuisine =
      incoming.cuisine && VALID_RECIPE_CUISINES.includes(incoming.cuisine)
        ? incoming.cuisine
        : "Other";
    setTitle(resolvedTitle);
    setDescription(incoming.description || "");
    setCuisine(resolvedCuisine);
    setMealType(normalizeMealType(incoming.mealType));
    setCookingTime(incoming.cookingTime || 30);
    setServings(Math.max(1, Math.round(incoming.servings || 4)));
    loadSectionsFromRecipe(incoming.ingredients, incoming.instructions);
    setNotes(extraNotes ?? stripWebsiteSourceNotes(incoming.notes, incoming.sourceUrl));
    setImageUrl(sanitizeImageOrDataUrl(incoming.imageUrl));
    setSourceUrl(sanitizeHttpUrl(incoming.sourceUrl));
    setNutrition(incoming.nutrition);
    setStandInQuery(resolvedTitle);
    setStandInPhotos([]);
    setStandInDiagnostic(null);
    setImageError(null);
    setFormError(null);
    if (!incoming.imageUrl && resolvedTitle) {
      loadStandInPhotos(resolvedTitle, resolvedCuisine);
    }
    pendingFocusTitleRef.current = true;
    setActiveTab("manual");
  };

  const handleSelectTopRecipe = (topRecipe: TopRatedRecipe) => {
    let combinedNotes = stripWebsiteSourceNotes(topRecipe.notes, topRecipe.sourceUrl);
    if (topRecipe.keyTechnique) {
      combinedNotes = combinedNotes
        ? `${combinedNotes}\n\nChef's Secret Technique: ${topRecipe.keyTechnique}`
        : `Chef's Secret Technique: ${topRecipe.keyTechnique}`;
    }
    populateFormFromRecipe(topRecipe, combinedNotes);
  };

  const handleGeneratedRecipe = (generated: Recipe) => {
    populateFormFromRecipe(generated);
  };

  const handleQuickSaveTopRecipe = async (topRecipe: TopRatedRecipe) => {
    let combinedNotes = stripWebsiteSourceNotes(topRecipe.notes, topRecipe.sourceUrl);
    if (topRecipe.keyTechnique) {
      combinedNotes = combinedNotes
        ? `${combinedNotes}\n\nChef's Secret: ${topRecipe.keyTechnique}`
        : `Chef's Secret: ${topRecipe.keyTechnique}`;
    }

    if (!topRecipe.ingredients?.length || !topRecipe.instructions?.length) {
      throw new Error(
        "Could not load complete ingredients and instructions for this recipe. Please try again."
      );
    }

    const safeIngredients = topRecipe.ingredients.map((i) => ({
      name: i.name || "Ingredient",
      amount: Number.isFinite(i.amount) && i.amount >= 0 ? i.amount : 0,
      unit: i.unit || "",
      ...(i.group ? { group: i.group } : {}),
      ...(typeof i.gramAmount === "number" && Number.isFinite(i.gramAmount) && i.gramAmount > 0
        ? {
            gramAmount: i.gramAmount,
            ...(i.gramSource === "source" ? { gramSource: "source" as const } : {}),
          }
        : {}),
      ...(typeof i.volumeAmount === "number" &&
      Number.isFinite(i.volumeAmount) &&
      i.volumeAmount > 0 &&
      i.volumeUnit
        ? {
            volumeAmount: i.volumeAmount,
            volumeUnit: i.volumeUnit,
            ...(i.volumeSource === "source" ? { volumeSource: "source" as const } : {}),
          }
        : {}),
    }));

    const safeInstructions = topRecipe.instructions
      .map((step) => (typeof step === "string" ? step.trim() : ""))
      .filter(Boolean);

    if (safeInstructions.length === 0) {
      throw new Error(
        "Could not load complete ingredients and instructions for this recipe. Please try again."
      );
    }

    const resolvedCuisine =
      topRecipe.cuisine && VALID_RECIPE_CUISINES.includes(topRecipe.cuisine)
        ? topRecipe.cuisine
        : "Other";

    let resolvedImageUrl = sanitizeImageOrDataUrl(topRecipe.imageUrl);
    if (!resolvedImageUrl && topRecipe.title) {
      const imgController = new AbortController();
      const imgTimer = setTimeout(() => imgController.abort(), 3_000);
      try {
        const imgRes = await fetch(
          `/api/search-recipe-images?q=${encodeURIComponent(topRecipe.title)}&cuisine=${encodeURIComponent(resolvedCuisine)}`,
          { signal: imgController.signal }
        );
        if (imgRes.ok) {
          const imgData = (await imgRes.json()) as {
            photos?: Array<{ url?: string; fallbackUrl?: string }>;
          };
          const bestPhotoUrl = imgData?.photos?.[0]?.url || imgData?.photos?.[0]?.fallbackUrl;
          resolvedImageUrl = sanitizeImageOrDataUrl(bestPhotoUrl);
        }
      } catch {
        // Non-blocking: Quick Save still succeeds without an image if lookup fails/times out
      } finally {
        clearTimeout(imgTimer);
      }
    }

    const recipeToSave: any = {
      title: topRecipe.title,
      description: topRecipe.description || "",
      cuisine: resolvedCuisine,
      mealType: normalizeMealType(topRecipe.mealType),
      cookingTime: topRecipe.cookingTime || 30,
      servings: Math.max(1, Math.round(topRecipe.servings || 4)),
      ingredients: safeIngredients,
      instructions: safeInstructions,
      imageUrl: resolvedImageUrl,
      sourceUrl: sanitizeHttpUrl(topRecipe.sourceUrl),
      notes: combinedNotes || "",
      ...(topRecipe.defaultUnitSystem ? { defaultUnitSystem: topRecipe.defaultUnitSystem } : {}),
    };

    if (topRecipe.nutrition) {
      recipeToSave.nutrition = topRecipe.nutrition;
    }

    if (onBackgroundSave) {
      await onBackgroundSave(recipeToSave);
    } else {
      await onSave(recipeToSave);
      onClose();
    }
  };

  const handleScrape = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setScrapeError("Please enter a recipe URL.");
      return;
    }

    const normalizedInput = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;

    cancelInFlightScrape();
    const controller = new AbortController();
    scrapeAbortRef.current = controller;
    setIsScraping(true);
    setScrapeError(null);

    try {
      const response = await fetch("/api/parse-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalizedInput }),
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to extract recipe from this URL.");
      }

      const parsed: Recipe = await response.json();
      if (controller.signal.aborted) return;

      const parsedIngredients =
        Array.isArray(parsed.ingredients) && parsed.ingredients.length > 0
          ? parsed.ingredients.map((ing) => ({
              name: String(ing?.name || ""),
              amount: Number.isFinite(ing?.amount) && ing.amount >= 0 ? ing.amount : 0,
              unit: String(ing?.unit || ""),
              ...(ing?.group ? { group: String(ing.group) } : {}),
              ...(typeof ing?.gramAmount === "number" &&
              Number.isFinite(ing.gramAmount) &&
              ing.gramAmount > 0
                ? {
                    gramAmount: ing.gramAmount,
                    ...(ing.gramSource === "source" ? { gramSource: "source" as const } : {}),
                  }
                : {}),
              ...(typeof ing?.volumeAmount === "number" &&
              Number.isFinite(ing.volumeAmount) &&
              ing.volumeAmount > 0 &&
              typeof ing?.volumeUnit === "string" &&
              ing.volumeUnit.trim()
                ? {
                    volumeAmount: ing.volumeAmount,
                    volumeUnit: ing.volumeUnit.trim(),
                    ...(ing.volumeSource === "source" ? { volumeSource: "source" as const } : {}),
                  }
                : {}),
            }))
          : [{ name: "", amount: 1, unit: "" }];

      const parsedInstructions =
        Array.isArray(parsed.instructions) && parsed.instructions.length > 0
          ? parsed.instructions.map((s) => String(s || "")).filter(Boolean)
          : [""];

      setTitle(parsed.title || "");
      setDescription(parsed.description || "");
      setCuisine(
        VALID_RECIPE_CUISINES.includes(parsed.cuisine) ? parsed.cuisine : "Other"
      );
      setMealType(normalizeMealType(parsed.mealType));
      setCookingTime(parsed.cookingTime || 30);
      setServings(Math.max(1, Math.round(parsed.servings || 4)));
      loadSectionsFromRecipe(parsedIngredients, parsedInstructions);
      const resolvedSourceUrl = sanitizeHttpUrl(parsed.sourceUrl || normalizedInput);
      setNotes(stripWebsiteSourceNotes(parsed.notes, resolvedSourceUrl));
      setImageUrl(sanitizeHttpUrl(parsed.imageUrl));
      setSourceUrl(resolvedSourceUrl);
      setNutrition(
        parsed.nutrition &&
          typeof parsed.nutrition === "object" &&
          Number.isFinite(parsed.nutrition.calories) &&
          Number.isFinite(parsed.nutrition.protein) &&
          Number.isFinite(parsed.nutrition.carbs) &&
          Number.isFinite(parsed.nutrition.fat)
          ? {
              calories: Math.max(0, Math.round(parsed.nutrition.calories)),
              protein: Math.max(0, Math.round(parsed.nutrition.protein)),
              carbs: Math.max(0, Math.round(parsed.nutrition.carbs)),
              fat: Math.max(0, Math.round(parsed.nutrition.fat)),
            }
          : undefined
      );
      setStandInQuery(parsed.title || "");
      setStandInPhotos([]);
      setStandInDiagnostic(null);
      setImageError(null);
      setFormError(null);
      pendingFocusTitleRef.current = true;
      setActiveTab("manual");
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === "AbortError") {
        return;
      }
      console.warn("Scraping error:", err);
      const rawMsg = typeof err?.message === "string" ? err.message : "";
      const isNetworkErr =
        err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(rawMsg);
      setScrapeError(
        isNetworkErr
          ? "Network error while importing recipe. Check your connection and try again."
          : rawMsg || "Could not read recipe. You can enter details manually."
      );
    } finally {
      if (scrapeAbortRef.current === controller) {
        scrapeAbortRef.current = null;
        setIsScraping(false);
      }
    }
  };

  const handleAddIngredient = (sectionId: string) => {
    setCollapsedIngSections((prev) => {
      if (!prev.has(sectionId)) return prev;
      const next = new Set(prev);
      next.delete(sectionId);
      return next;
    });
    setIngredientSections((prev) =>
      prev.map((section) =>
        section.id === sectionId
          ? { ...section, items: [...section.items, createBlankIngredient()] }
          : section
      )
    );
  };

  const handleRemoveIngredient = (sectionId: string, itemIndex: number) => {
    setIngredientSections((prev) => {
      const total = prev.reduce((sum, s) => sum + s.items.length, 0);
      if (total <= 1) return prev;
      return prev.map((section) =>
        section.id === sectionId
          ? { ...section, items: section.items.filter((_, i) => i !== itemIndex) }
          : section
      );
    });
  };

  const handleIngredientChange = (
    sectionId: string,
    itemIndex: number,
    field: keyof FormIngredient,
    value: string | number
  ) => {
    setIngredientSections((prev) =>
      prev.map((section) => {
        if (section.id !== sectionId) return section;
        const nextItems = [...section.items];
        const base = { ...nextItems[itemIndex] };
        // If the user edits an ingredient's name, amount, or unit, drop cached conversions so they recompute cleanly
        if (field === "name" || field === "amountText" || field === "amount" || field === "unit") {
          delete base.gramAmount;
          delete base.gramSource;
          delete base.volumeAmount;
          delete base.volumeUnit;
          delete base.volumeSource;
        }
        if (field === "amountText") {
          const raw = String(value);
          const parsed = parseIngredientAmount(raw, 0);
          nextItems[itemIndex] = { ...base, amountText: raw, amount: parsed };
        } else {
          nextItems[itemIndex] = { ...base, [field]: value };
        }
        return { ...section, items: nextItems };
      })
    );
  };

  const handleAddIngredientSection = () => {
    const newId = createRecipeSectionId("ing-sec");
    pendingFocusSectionIdRef.current = newId;
    setIngredientSections((prev) => [
      ...prev,
      { id: newId, title: "", items: [createBlankIngredient()] },
    ]);
  };

  const handleIngredientSectionTitleChange = (sectionId: string, value: string) => {
    setIngredientSections((prev) =>
      prev.map((section) =>
        section.id === sectionId ? { ...section, title: value } : section
      )
    );
  };

  const handleMoveIngredientSection = (sectionId: string, direction: -1 | 1) => {
    setIngredientSections((prev) => {
      const idx = prev.findIndex((s) => s.id === sectionId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleRemoveIngredientSection = (sectionId: string) => {
    setIngredientSections((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((s) => s.id === sectionId);
      if (idx < 0) return prev;
      const removing = prev[idx];
      const meaningfulItems = removing.items.filter((i) => i.name.trim() !== "");
      const remaining = prev.filter((s) => s.id !== sectionId);
      const targetIdx = idx > 0 ? idx - 1 : 0;
      const merged = remaining.map((section, rIdx) => {
        if (rIdx !== targetIdx || meaningfulItems.length === 0) return section;
        const baseItems =
          section.items.length === 1 && section.items[0].name.trim() === ""
            ? []
            : section.items;
        return { ...section, items: [...baseItems, ...meaningfulItems] };
      });
      if (merged.length === 1) {
        return [
          {
            ...merged[0],
            title: "",
            items: merged[0].items.length > 0 ? merged[0].items : [createBlankIngredient()],
          },
        ];
      }
      return merged;
    });
    setCollapsedIngSections((prev) => {
      if (!prev.has(sectionId)) return prev;
      const next = new Set(prev);
      next.delete(sectionId);
      return next;
    });
  };

  const handleMoveIngredientToSection = (
    fromSectionId: string,
    itemIndex: number,
    toSectionId: string
  ) => {
    if (fromSectionId === toSectionId) return;
    setIngredientSections((prev) => {
      const fromSection = prev.find((s) => s.id === fromSectionId);
      const movingItem = fromSection?.items[itemIndex];
      if (!movingItem) return prev;
      return prev.map((section) => {
        if (section.id === fromSectionId) {
          return { ...section, items: section.items.filter((_, i) => i !== itemIndex) };
        }
        if (section.id === toSectionId) {
          const baseItems =
            section.items.length === 1 && section.items[0].name.trim() === ""
              ? []
              : section.items;
          return { ...section, items: [...baseItems, movingItem] };
        }
        return section;
      });
    });
    setCollapsedIngSections((prev) => {
      if (!prev.has(toSectionId)) return prev;
      const next = new Set(prev);
      next.delete(toSectionId);
      return next;
    });
  };

  const toggleIngSectionCollapsed = (sectionId: string) => {
    setCollapsedIngSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const handleAddInstruction = (sectionId: string) => {
    setCollapsedStepSections((prev) => {
      if (!prev.has(sectionId)) return prev;
      const next = new Set(prev);
      next.delete(sectionId);
      return next;
    });
    setInstructionSections((prev) =>
      prev.map((section) =>
        section.id === sectionId
          ? { ...section, steps: [...section.steps, ""] }
          : section
      )
    );
  };

  const handleRemoveInstruction = (sectionId: string, stepIndex: number) => {
    setInstructionSections((prev) => {
      const total = prev.reduce((sum, s) => sum + s.steps.length, 0);
      if (total <= 1) return prev;
      return prev.map((section) =>
        section.id === sectionId
          ? { ...section, steps: section.steps.filter((_, i) => i !== stepIndex) }
          : section
      );
    });
  };

  const handleInstructionChange = (sectionId: string, stepIndex: number, value: string) => {
    setInstructionSections((prev) =>
      prev.map((section) => {
        if (section.id !== sectionId) return section;
        const nextSteps = [...section.steps];
        nextSteps[stepIndex] = value;
        return { ...section, steps: nextSteps };
      })
    );
  };

  const handleAddInstructionSection = () => {
    const newId = createRecipeSectionId("step-sec");
    pendingFocusSectionIdRef.current = newId;
    setInstructionSections((prev) => [
      ...prev,
      { id: newId, title: "", steps: [""] },
    ]);
  };

  const handleInstructionSectionTitleChange = (sectionId: string, value: string) => {
    setInstructionSections((prev) =>
      prev.map((section) =>
        section.id === sectionId ? { ...section, title: value } : section
      )
    );
  };

  const handleMoveInstructionSection = (sectionId: string, direction: -1 | 1) => {
    setInstructionSections((prev) => {
      const idx = prev.findIndex((s) => s.id === sectionId);
      const targetIdx = idx + direction;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
  };

  const handleRemoveInstructionSection = (sectionId: string) => {
    setInstructionSections((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((s) => s.id === sectionId);
      if (idx < 0) return prev;
      const removing = prev[idx];
      const meaningfulSteps = removing.steps.filter((s) => s.trim() !== "");
      const remaining = prev.filter((s) => s.id !== sectionId);
      const targetIdx = idx > 0 ? idx - 1 : 0;
      const merged = remaining.map((section, rIdx) => {
        if (rIdx !== targetIdx || meaningfulSteps.length === 0) return section;
        const baseSteps =
          section.steps.length === 1 && section.steps[0].trim() === ""
            ? []
            : section.steps;
        return { ...section, steps: [...baseSteps, ...meaningfulSteps] };
      });
      if (merged.length === 1) {
        return [
          {
            ...merged[0],
            title: "",
            steps: merged[0].steps.length > 0 ? merged[0].steps : [""],
          },
        ];
      }
      return merged;
    });
    setCollapsedStepSections((prev) => {
      if (!prev.has(sectionId)) return prev;
      const next = new Set(prev);
      next.delete(sectionId);
      return next;
    });
  };

  const handleMoveInstructionToSection = (
    fromSectionId: string,
    stepIndex: number,
    toSectionId: string
  ) => {
    if (fromSectionId === toSectionId) return;
    setInstructionSections((prev) => {
      const fromSection = prev.find((s) => s.id === fromSectionId);
      const movingStep = fromSection?.steps[stepIndex];
      if (movingStep === undefined) return prev;
      return prev.map((section) => {
        if (section.id === fromSectionId) {
          return { ...section, steps: section.steps.filter((_, i) => i !== stepIndex) };
        }
        if (section.id === toSectionId) {
          const baseSteps =
            section.steps.length === 1 && section.steps[0].trim() === ""
              ? []
              : section.steps;
          return { ...section, steps: [...baseSteps, movingStep] };
        }
        return section;
      });
    });
    setCollapsedStepSections((prev) => {
      if (!prev.has(toSectionId)) return prev;
      const next = new Set(prev);
      next.delete(toSectionId);
      return next;
    });
  };

  const toggleStepSectionCollapsed = (sectionId: string) => {
    setCollapsedStepSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const handleMirrorSectionsToMethod = () => {
    const existingSteps = instructionSections.flatMap((s) => s.steps);
    const nextSections = ingredientSections.map((sec, idx) => ({
      id: createRecipeSectionId("step-sec"),
      title: formatComponentLabel(sec.title) || (idx === 0 ? "Main" : `Part ${idx + 1}`),
      steps: idx === 0 ? (existingSteps.length > 0 ? existingSteps : [""]) : [""],
    }));
    setInstructionSections(nextSections);
    setCollapsedStepSections(new Set());
  };

  const handleMirrorSectionsToIngredients = () => {
    const existingItems = ingredientSections.flatMap((s) => s.items);
    const nextSections = instructionSections.map((sec, idx) => ({
      id: createRecipeSectionId("ing-sec"),
      title: formatComponentLabel(sec.title) || (idx === 0 ? "Main" : `Part ${idx + 1}`),
      items:
        idx === 0
          ? existingItems.length > 0
            ? existingItems
            : [createBlankIngredient()]
          : [createBlankIngredient()],
    }));
    setIngredientSections(nextSections);
    setCollapsedIngSections(new Set());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const filteredIngredients = flattenIngredientSections<FormIngredient>(ingredientSections)
      .filter((i) => i.name && i.name.trim() !== "")
      .map((i) => ({
        name: i.name.trim(),
        amount: parseIngredientAmount(i.amountText, i.amount),
        unit: i.unit ? i.unit.trim() : "",
        ...(i.group ? { group: i.group } : {}),
        ...(typeof i.gramAmount === "number" && Number.isFinite(i.gramAmount) && i.gramAmount > 0
          ? {
              gramAmount: i.gramAmount,
              ...(i.gramSource === "source" ? { gramSource: "source" as const } : {}),
            }
          : {}),
        ...(typeof i.volumeAmount === "number" &&
        Number.isFinite(i.volumeAmount) &&
        i.volumeAmount > 0 &&
        i.volumeUnit
          ? {
              volumeAmount: i.volumeAmount,
              volumeUnit: i.volumeUnit,
              ...(i.volumeSource === "source" ? { volumeSource: "source" as const } : {}),
            }
          : {}),
      }));

    const filteredInstructions = flattenInstructionSections(instructionSections);

    setFormError(null);
    if (cookingTime <= 0) {
      setFormError("Please enter a cook time (hours or minutes).");
      return;
    }
    if (filteredIngredients.length === 0) {
      setFormError("Please add at least one ingredient.");
      return;
    }
    if (filteredInstructions.length === 0) {
      setFormError("Please add at least one instruction step.");
      return;
    }

    setIsSaving(true);
    try {
      const recipeToSave: any = {
        title: title.trim(),
        description: description ? description.trim() : "",
        cuisine: VALID_RECIPE_CUISINES.includes(cuisine) ? cuisine : "Other",
        mealType: normalizeMealType(mealType),
        cookingTime: typeof cookingTime === "number" ? Math.min(5999, Math.max(1, Math.round(cookingTime))) : 30,
        servings: typeof servings === "number" ? Math.max(1, Math.round(servings)) : 4,
        ingredients: filteredIngredients,
        instructions: filteredInstructions,
        imageUrl: sanitizeImageOrDataUrl(imageUrl),
        sourceUrl: sanitizeHttpUrl(sourceUrl),
        notes: notes ? notes.trim() : "",
      };

      if (nutrition) {
        recipeToSave.nutrition = nutrition;
      }

      await onSave(recipeToSave);
    } catch (err) {
      console.error("Error saving recipe:", err);
      setFormError("Failed to save recipe. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    onSavingChange?.(isSaving);
    return () => {
      onSavingChange?.(false);
    };
  }, [isSaving, onSavingChange]);

  const renderActionButtons = (submitButtonId: string) => (
    <>
      <button
        type="button"
        onClick={onClose}
        className="h-11 px-5 rounded-full border border-border text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
      >
        Cancel
      </button>
      <button
        id={submitButtonId}
        type="submit"
        disabled={isSaving}
        className="h-11 px-6 rounded-full bg-foreground text-background text-sm font-medium hover:opacity-85 transition-opacity flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
      >
        {isSaving ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Saving...</span>
          </>
        ) : (
          <>
            <Check className="w-4 h-4 text-primary" strokeWidth={2.5} />
            <span>{editingRecipe ? "Save Changes" : "Save Recipe"}</span>
          </>
        )}
      </button>
    </>
  );

  return (
    <div className="w-full max-w-4xl mx-auto space-y-6 pb-12">
      {/* Mode Switcher */}
      {!editingRecipe && (
        <div className="flex flex-wrap items-center justify-center gap-4 border-b border-border pb-5">
          <div
            role="tablist"
            aria-label="Add recipe method"
            className="inline-flex items-center p-1 rounded-full bg-secondary border border-border/60 w-full sm:w-auto"
          >
            {[
              { id: "search", label: "Discover", mobileLabel: "Discover", Icon: Search },
              { id: "scraper", label: "Import URL", mobileLabel: "URL", Icon: Link2 },
              { id: "manual", label: "Write Manually", mobileLabel: "Manual", Icon: PenTool },
              { id: "builder", label: "Recipe Builder", mobileLabel: "Builder", Icon: Wand2 },
            ].map(({ id, label, mobileLabel, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  id={`tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`panel-${id}`}
                  onClick={() => {
                    if (id === activeTab) return;
                    cancelInFlightScrape();
                    setActiveTab(id as AddRecipeTab);
                  }}
                  className={`relative flex-1 sm:flex-initial min-h-11 sm:min-h-0 sm:h-9 px-2 sm:px-4 rounded-full text-xs font-medium whitespace-nowrap flex items-center justify-center gap-1 sm:gap-1.5 transition-colors duration-200 cursor-pointer ${
                    active
                      ? "text-background"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="add-recipe-tab-pill"
                      transition={{ type: "spring", stiffness: 300, damping: 30, mass: 0.9 }}
                      className="absolute inset-0 rounded-full bg-foreground shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                  <span className="relative z-10 sm:hidden">{mobileLabel}</span>
                  <span className="relative z-10 hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content */}
      <AnimatePresence mode="wait">
        {activeTab === "search" && !editingRecipe ? (
          <motion.div
            id="panel-search"
            role="tabpanel"
            aria-labelledby="tab-search"
            key="tab-search-content"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <TopRatedSearch
              initialQuery={initialSearchQuery}
              onConsumeInitialQuery={onConsumeInitialSearchQuery}
              onSelectRecipe={handleSelectTopRecipe}
              onQuickSave={handleQuickSaveTopRecipe}
            />
          </motion.div>
        ) : activeTab === "scraper" && !editingRecipe ? (
          <motion.div
            id="panel-scraper"
            role="tabpanel"
            aria-labelledby="tab-scraper"
            key="tab-scraper-content"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="max-w-xl mx-auto py-8 sm:py-12 space-y-5 text-center"
          >
            <div className="space-y-2">
              <h3 className="text-xl font-semibold tracking-tight text-foreground">
                Import from any website
              </h3>
              <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
                Paste a link from NYT Cooking, Serious Eats, Cook Well, or any food blog to automatically extract ingredients and steps.
              </p>
            </div>

            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                handleScrape();
              }}
              className="flex flex-col sm:flex-row gap-2.5 pt-2"
            >
              <label htmlFor="scraper-url-input" className="sr-only">
                Recipe URL
              </label>
              <input
                id="scraper-url-input"
                type="text"
                inputMode="url"
                autoComplete="url"
                placeholder="https://..."
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (scrapeError) setScrapeError(null);
                }}
                disabled={isScraping}
                aria-invalid={Boolean(scrapeError)}
                aria-describedby={scrapeError ? "scraper-url-error" : undefined}
                className="w-full sm:flex-1 h-11 px-4 bg-card text-foreground border border-border rounded-full focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring text-base sm:text-sm placeholder:text-muted-foreground"
              />
              <button
                id="draw-recipe-btn"
                type="submit"
                disabled={isScraping || !url.trim()}
                aria-busy={isScraping}
                className="w-full sm:w-auto h-11 px-6 bg-foreground text-background font-medium text-sm rounded-full hover:opacity-85 transition-opacity flex items-center justify-center gap-2 disabled:opacity-40 shrink-0 cursor-pointer"
              >
                {isScraping ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Extracting...</span>
                  </>
                ) : (
                  <>
                    <span>Import</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            {scrapeError && (
              <div
                id="scraper-url-error"
                role="alert"
                className="p-3.5 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 text-xs rounded-2xl border border-red-200 dark:border-red-900/50 text-left"
              >
                {scrapeError}
              </div>
            )}
          </motion.div>
        ) : activeTab === "builder" && !editingRecipe ? (
          <motion.div
            id="panel-builder"
            role="tabpanel"
            aria-labelledby="tab-builder"
            key="tab-builder-content"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <ViewErrorBoundary fallbackLabel="Recipe Builder">
              <Suspense
                fallback={
                  <div className="py-16 flex justify-center">
                    <div className="w-5 h-5 border-2 border-border border-t-foreground rounded-full animate-spin" />
                  </div>
                }
              >
                <RecipeBuilderGame onRecipeGenerated={handleGeneratedRecipe} />
              </Suspense>
            </ViewErrorBoundary>
          </motion.div>
        ) : (
          <motion.form
            id={formId}
            role={!editingRecipe ? "tabpanel" : undefined}
            aria-labelledby={!editingRecipe ? "tab-manual" : undefined}
            key="tab-manual-content"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            onSubmit={handleSubmit}
            className="space-y-8 w-full max-w-3xl mx-auto"
          >
            {editingRecipe && formError && (
              <div
                role="alert"
                className="p-3.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl text-red-700 dark:text-red-400 text-xs"
              >
                {formError}
              </div>
            )}

            {/* Title, Description & Cover Image URL */}
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="recipe-title-input"
                  className="text-xs font-medium text-muted-foreground mb-1.5 block"
                >
                  Recipe Title <span className="text-red-700 dark:text-red-400">*</span>
                </label>
                <input
                  ref={titleInputRef}
                  id="recipe-title-input"
                  type="text"
                  required
                  placeholder="e.g. Black Pepper Chicken Club Sandwich"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-11 px-4 bg-card text-foreground border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring text-base sm:text-sm placeholder:text-muted-foreground"
                />
              </div>

              <div>
                <label
                  htmlFor="recipe-desc-textarea"
                  className="text-xs font-medium text-muted-foreground mb-1.5 block"
                >
                  Short Description
                </label>
                <textarea
                  id="recipe-desc-textarea"
                  rows={3}
                  placeholder="What makes this dish great..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full min-h-[88px] px-4 py-2.5 bg-card text-foreground border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring text-base sm:text-sm leading-relaxed resize-y placeholder:text-muted-foreground"
                />
              </div>

              <div className="flex flex-wrap items-start gap-4 sm:gap-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor="recipe-hours-input"
                      className="text-xs font-medium text-muted-foreground"
                    >
                      Cook Time
                    </label>
                    {cookingTime > 0 && (
                      <span className="text-[11px] font-medium text-primary-dark tabular-nums">
                        {formatTime(cookingTime)}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Hours Stepper */}
                    <div className="inline-flex items-center h-10 rounded-xl border border-border bg-card overflow-hidden focus-within:ring-2 focus-within:ring-ring/20">
                      <button
                        type="button"
                        onClick={() => stepCookHours(-1)}
                        disabled={parsedHours <= 0}
                        className="w-9 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 transition-colors cursor-pointer"
                        aria-label="Decrease cook time hours"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <div className="w-16 h-full flex items-center justify-center gap-1 px-1">
                        <input
                          id="recipe-hours-input"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={99}
                          placeholder="0"
                          value={cookHours}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === "") {
                              setCookHours("");
                            } else {
                              const num = Math.max(0, Math.min(99, parseInt(raw, 10) || 0));
                              setCookHours(num === 0 ? "" : String(num));
                            }
                          }}
                          className="w-8 sm:w-7 h-full bg-transparent text-right text-base sm:text-sm font-medium text-foreground tabular-nums focus:outline-none placeholder:text-muted-foreground/50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          aria-label="Cook time hours"
                        />
                        <span className="text-xs text-muted-foreground select-none">
                          {parsedHours === 1 ? "hr" : "hrs"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => stepCookHours(1)}
                        disabled={parsedHours >= 99}
                        className="w-9 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 transition-colors cursor-pointer"
                        aria-label="Increase cook time hours"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Minutes Stepper */}
                    <div className="inline-flex items-center h-10 rounded-xl border border-border bg-card overflow-hidden focus-within:ring-2 focus-within:ring-ring/20">
                      <button
                        type="button"
                        onClick={() => stepCookMinutes(-5)}
                        disabled={cookingTime <= 0}
                        className="w-9 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 transition-colors cursor-pointer"
                        aria-label="Decrease cook time by 5 minutes"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <div className="w-16 h-full flex items-center justify-center gap-1 px-1">
                        <input
                          id="recipe-time-input"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          placeholder="0"
                          value={cookMinutes}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === "") {
                              setCookMinutes("");
                            } else {
                              const num = Math.max(0, parseInt(raw, 10) || 0);
                              setCookMinutes(num === 0 ? "" : String(num));
                            }
                          }}
                          onBlur={handleCookMinutesBlur}
                          className="w-8 sm:w-7 h-full bg-transparent text-right text-base sm:text-sm font-medium text-foreground tabular-nums focus:outline-none placeholder:text-muted-foreground/50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          aria-label="Cook time minutes"
                        />
                        <span className="text-xs text-muted-foreground select-none">
                          min
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => stepCookMinutes(5)}
                        className="w-9 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                        aria-label="Increase cook time by 5 minutes"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COOK_TIME_PRESETS.map((preset) => {
                      const active = cookingTime === preset.mins;
                      return (
                        <button
                          key={preset.mins}
                          type="button"
                          onClick={() => setCookingTime(preset.mins)}
                          className={`h-6 px-2.5 rounded-full text-[11px] font-medium tabular-nums transition-colors cursor-pointer ${
                            active
                              ? "bg-foreground text-background"
                              : "bg-secondary text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="shrink-0 space-y-2">
                  <label
                    htmlFor="recipe-servings-input"
                    className="text-xs font-medium text-muted-foreground block"
                  >
                    Servings
                  </label>
                  <div className="inline-flex items-center h-10 rounded-xl border border-border bg-card overflow-hidden focus-within:ring-2 focus-within:ring-ring/20">
                    <button
                      type="button"
                      onClick={() => setServings((s) => Math.max(1, (s || 1) - 1))}
                      disabled={servings <= 1}
                      className="w-9 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary disabled:opacity-30 transition-colors cursor-pointer"
                      aria-label="Decrease servings"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      id="recipe-servings-input"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      required
                      value={servings}
                      onChange={(e) => setServings(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-16 h-full bg-transparent text-center text-base sm:text-sm font-medium text-foreground tabular-nums focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <button
                      type="button"
                      onClick={() => setServings((s) => (s || 1) + 1)}
                      className="w-9 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                      aria-label="Increase servings"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Recipe Cover Photo Upload & Internet Stand-In Photos */}
            <div className="space-y-4 pt-4 border-t border-border">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-foreground block">
                    Recipe Photo
                  </span>
                  <p className="text-xs text-muted-foreground">
                    Upload your own photo, or pick a stand-in photo from the web.
                  </p>
                </div>
                {imageUrl && (
                  <button
                    type="button"
                    onClick={() => setImageUrl("")}
                    className="text-xs font-medium text-muted-foreground hover:text-red-600 dark:hover:text-red-400 transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove photo</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                {/* 4:5 Cover Preview */}
                <div className="sm:col-span-4">
                  <div className="relative aspect-[4/5] w-40 sm:w-full max-w-[190px] rounded-xl overflow-hidden border border-border bg-muted">
                    {sanitizeImageOrDataUrl(imageUrl) && !coverPreviewError ? (
                      <img
                        src={sanitizeImageOrDataUrl(imageUrl)}
                        alt={title || "Recipe preview"}
                        referrerPolicy="no-referrer"
                        onError={() => setCoverPreviewError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <RecipeIcon
                        recipe={{
                          title: title || "New Recipe",
                          description,
                          cuisine,
                          mealType: (mealType && mealType !== "All" ? mealType : "Main") as any,
                          cookingTime,
                          servings,
                          ingredients: previewIngredients,
                          instructions: previewInstructions,
                        }}
                        variant="cover"
                        className="w-full h-full"
                      />
                    )}
                  </div>
                </div>

                {/* Upload Dropzone + Direct URL */}
                <div className="sm:col-span-8 space-y-3">
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const file = e.dataTransfer.files?.[0];
                      if (file) handleImageFileSelect(file);
                    }}
                    className="rounded-xl border border-dashed border-border hover:border-primary/60 bg-secondary/40 p-4 transition-colors"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        handleImageFileSelect(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                      className="hidden"
                    />
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-background border border-border flex items-center justify-center shrink-0">
                          {isUploadingImage ? (
                            <Loader2 className="w-4 h-4 animate-spin text-primary-dark" />
                          ) : (
                            <Upload className="w-4 h-4 text-primary-dark" />
                          )}
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-foreground">
                            {isUploadingImage ? "Optimizing photo..." : "Upload your own photo"}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Drag &amp; drop or choose from your device (auto-resized)
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploadingImage}
                        className="h-9 px-4 rounded-full bg-foreground text-background text-xs font-medium hover:opacity-85 transition-opacity shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        Choose File
                      </button>
                    </div>
                  </div>

                  {imageError && (
                    <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                      {imageError}
                    </p>
                  )}

                  {/* Optional Direct Image URL Input */}
                  <div>
                    <label
                      htmlFor="recipe-image-url-input"
                      className="text-[11px] font-medium text-muted-foreground mb-1 block"
                    >
                      Or paste an image URL directly
                    </label>
                    <input
                      id="recipe-image-url-input"
                      type="url"
                      placeholder="https://..."
                      value={imageUrl.startsWith("data:") ? "" : imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      className="w-full h-10 sm:h-9 px-3 bg-card text-foreground border border-border rounded-xl text-base sm:text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring placeholder:text-muted-foreground"
                    />
                  </div>
                </div>
              </div>

              {/* Stand-In Photos Picker */}
              <div className="rounded-2xl border border-border bg-secondary/35 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-primary-dark" />
                    <span className="text-xs font-semibold text-foreground">
                      Stand-In Photos from the Web
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 w-full sm:w-auto">
                    <input
                      type="text"
                      aria-label="Search stand-in photos"
                      value={standInQuery}
                      onChange={(e) => setStandInQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          loadStandInPhotos(standInQuery || title, cuisine, true);
                        }
                      }}
                      placeholder={title || "Search dish name..."}
                      className="flex-1 min-w-0 sm:w-48 h-9 sm:h-8 px-3 rounded-full bg-background border border-border text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                    />
                    <button
                      type="button"
                      onClick={() => loadStandInPhotos(standInQuery || title, cuisine, true)}
                      disabled={isLoadingStandIns || !(standInQuery.trim() || title.trim())}
                      className="h-9 sm:h-8 px-3 rounded-full border border-border bg-background hover:bg-secondary text-xs font-medium text-foreground transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-40"
                    >
                      {isLoadingStandIns ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3 h-3" />
                      )}
                      <span>{standInPhotos.length > 0 ? "Refresh" : "Find Photos"}</span>
                    </button>
                  </div>
                </div>

                {standInDiagnostic && !isLoadingStandIns && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    {standInDiagnostic}
                  </p>
                )}

                {isLoadingStandIns ? (
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="aspect-[4/5] rounded-lg bg-muted animate-pulse" />
                    ))}
                  </div>
                ) : standInPhotos.filter((p) => !failedStandIns.has(p.url)).length > 0 ? (
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                    {standInPhotos
                      .filter((p) => !failedStandIns.has(p.url))
                      .slice(0, 6)
                      .map((photo) => {
                        const effectiveUrl =
                          fallbackStandIns.has(photo.url) && photo.fallbackUrl
                            ? photo.fallbackUrl
                            : photo.url;
                        const isSelected = imageUrl === effectiveUrl || imageUrl === photo.url;
                        return (
                          <button
                            key={photo.url}
                            type="button"
                            onClick={() => setImageUrl(isSelected ? "" : effectiveUrl)}
                            className={`group relative aspect-[4/5] rounded-lg overflow-hidden border-2 transition-all cursor-pointer ${
                              isSelected
                                ? "border-primary ring-2 ring-primary/30 scale-[0.98]"
                                : "border-transparent hover:border-foreground/30"
                            }`}
                            title={`${photo.label}${photo.source ? ` (${photo.source})` : ""}`}
                          >
                            <img
                              src={effectiveUrl}
                              alt={photo.label}
                              referrerPolicy="no-referrer"
                              onError={() => {
                                if (photo.fallbackUrl && !fallbackStandIns.has(photo.url)) {
                                  setFallbackStandIns((prev) => new Set(prev).add(photo.url));
                                } else {
                                  setFailedStandIns((prev) => new Set(prev).add(photo.url));
                                }
                              }}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                            />
                            {photo.source && (
                              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/40 to-transparent px-1.5 pb-1 pt-3 text-[9px] font-medium text-white/95 truncate opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none text-left">
                                {photo.source}
                              </span>
                            )}
                            {isSelected && (
                              <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
                                <Check className="w-3 h-3" strokeWidth={3} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                  </div>
                ) : (
                  <div className="py-4 text-center flex flex-col items-center gap-1 text-xs text-muted-foreground">
                    <ImageIcon className="w-4 h-4 opacity-50" />
                    <span>
                      {title.trim()
                        ? "Click \"Find Photos\" to pull stand-in photos for this dish."
                        : "Enter a recipe title above, then click \"Find Photos\"."}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Category & Cuisine Pills */}
            <div className="space-y-4 pt-2 border-t border-border">
              <div>
                <span className="text-xs font-medium text-muted-foreground block mb-2">
                  Meal Type
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Meal Type">
                  {MEAL_TYPES.filter((t) => t !== "All").map((t) => {
                    const selected = mealType === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setMealType(t as any)}
                        className={`h-8 px-3.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${getMealTypeButtonColor(
                          t,
                          selected
                        )}`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="text-xs font-medium text-muted-foreground block mb-2">
                  Cuisine
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cuisine">
                  {CUISINES.filter((c) => c !== "All").map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={cuisine === c}
                      onClick={() => setCuisine(c)}
                      className={`h-8 px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                        cuisine === c
                          ? "bg-foreground text-background"
                          : "bg-secondary text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Ingredients */}
            <div className="space-y-3 pt-4 border-t border-border">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    Ingredients ({totalIngredients})
                  </span>
                  {isMultiIng && (
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      · {ingredientSections.length} sections
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {isMultiIng && (
                    <button
                      type="button"
                      onClick={() => {
                        if (collapsedIngSections.size === ingredientSections.length) {
                          setCollapsedIngSections(new Set());
                        } else {
                          setCollapsedIngSections(
                            new Set(ingredientSections.map((s) => s.id))
                          );
                        }
                      }}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    >
                      {collapsedIngSections.size === ingredientSections.length
                        ? "Expand all"
                        : "Collapse all"}
                    </button>
                  )}
                  <button
                    id="add-ingredient-section-btn"
                    type="button"
                    onClick={handleAddIngredientSection}
                    className="text-xs font-medium text-foreground hover:opacity-75 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Section</span>
                  </button>
                </div>
              </div>

              {canMirrorToIngredients && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-dashed border-border bg-secondary/35 text-xs">
                  <span className="text-muted-foreground">
                    Break ingredients into your Method parts (
                    {instructionSections
                      .map((s, idx) => s.title.trim() || (idx === 0 ? "Main" : `Part ${idx + 1}`))
                      .join(", ")}
                    )?
                  </span>
                  <button
                    type="button"
                    onClick={handleMirrorSectionsToIngredients}
                    className="font-medium text-foreground hover:underline cursor-pointer shrink-0"
                  >
                    Match Method sections
                  </button>
                </div>
              )}

              {!isMultiIng ? (
                <>
                  <div className="space-y-2">
                    {ingredientSections[0]?.items.map((ingredient, index) => (
                      <div key={index} className="flex flex-col sm:flex-row gap-2 sm:items-center">
                        <input
                          type="text"
                          aria-label={`Ingredient ${index + 1} name`}
                          placeholder="Ingredient name (e.g. Chicken thighs)"
                          value={ingredient.name}
                          onChange={(e) =>
                            handleIngredientChange(ingredientSections[0].id, index, "name", e.target.value)
                          }
                          className="w-full sm:flex-1 h-11 sm:h-10 px-3.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                        />
                        <div className="flex gap-2 items-center">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Ingredient ${index + 1} quantity`}
                            placeholder="Qty"
                            value={ingredient.amountText}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (/^[0-9./\s]*$/.test(raw)) {
                                handleIngredientChange(ingredientSections[0].id, index, "amountText", raw);
                              }
                            }}
                            className="w-20 h-11 sm:h-10 px-2.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm text-center tabular-nums placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                          />
                          <input
                            type="text"
                            aria-label={`Ingredient ${index + 1} unit`}
                            placeholder="Unit"
                            value={ingredient.unit}
                            onChange={(e) =>
                              handleIngredientChange(ingredientSections[0].id, index, "unit", e.target.value)
                            }
                            className="flex-1 min-w-0 sm:w-28 h-11 sm:h-10 px-3 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveIngredient(ingredientSections[0].id, index)}
                            disabled={totalIngredients <= 1}
                            className="w-9 h-9 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-secondary disabled:opacity-20 cursor-pointer shrink-0"
                            aria-label={`Remove ingredient ${index + 1}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    id="add-ingredient-btn"
                    type="button"
                    onClick={() => handleAddIngredient(ingredientSections[0].id)}
                    className="w-full h-10 rounded-xl border border-dashed border-border hover:border-foreground/30 hover:bg-secondary/50 text-xs font-medium text-muted-foreground hover:text-foreground flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Ingredient</span>
                  </button>
                </>
              ) : (
                <div className="space-y-3.5">
                  {ingredientSections.map((section, sIdx) => {
                    const isCollapsed = collapsedIngSections.has(section.id);
                    const hasNamedItems = section.items.some((i) => i.name.trim() !== "");
                    return (
                      <section
                        key={section.id}
                        className="rounded-2xl border border-border bg-card/70 overflow-hidden"
                      >
                        <div className="px-3 py-2.5 bg-secondary/55 flex items-center gap-2">
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            aria-label={`${isCollapsed ? "Expand" : "Collapse"} ingredient section ${sIdx + 1}`}
                            onClick={() => toggleIngSectionCollapsed(section.id)}
                            className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/60 transition-colors cursor-pointer shrink-0"
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                isCollapsed ? "-rotate-90" : ""
                              }`}
                            />
                          </button>
                          <input
                            ref={(el) => {
                              sectionTitleRefs.current[section.id] = el;
                            }}
                            type="text"
                            maxLength={32}
                            aria-label={`Ingredient section ${sIdx + 1} name`}
                            placeholder={
                              sIdx === 0
                                ? "Section name (e.g. Crust)"
                                : "Section name (e.g. Cheesecake)"
                            }
                            value={section.title}
                            onChange={(e) =>
                              handleIngredientSectionTitleChange(section.id, e.target.value)
                            }
                            className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-transparent hover:bg-background/50 focus:bg-background text-sm font-semibold text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
                          />
                          <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-card/80 text-muted-foreground border border-border/70 shrink-0">
                            {section.items.length}
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleMoveIngredientSection(section.id, -1)}
                              disabled={sIdx === 0}
                              aria-label={`Move ingredient section ${sIdx + 1} up`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/60 disabled:opacity-25 cursor-pointer"
                            >
                              <ChevronUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveIngredientSection(section.id, 1)}
                              disabled={sIdx === ingredientSections.length - 1}
                              aria-label={`Move ingredient section ${sIdx + 1} down`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/60 disabled:opacity-25 cursor-pointer"
                            >
                              <ChevronDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveIngredientSection(section.id)}
                              title={
                                hasNamedItems
                                  ? "Remove section (moves items into another section)"
                                  : "Remove empty section"
                              }
                              aria-label={`Remove ingredient section ${sIdx + 1}`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-background/60 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="p-3 space-y-2 border-t border-border/70 bg-card/40">
                            {section.items.length === 0 ? (
                              <p className="text-xs text-muted-foreground py-2 text-center">
                                No ingredients in this section yet.
                              </p>
                            ) : (
                              section.items.map((ingredient, index) => (
                                <div
                                  key={index}
                                  className="flex flex-col sm:flex-row gap-2 sm:items-center"
                                >
                                  <input
                                    type="text"
                                    aria-label={`${section.title || `Section ${sIdx + 1}`} ingredient ${index + 1} name`}
                                    placeholder="Ingredient name"
                                    value={ingredient.name}
                                    onChange={(e) =>
                                      handleIngredientChange(section.id, index, "name", e.target.value)
                                    }
                                    className="w-full sm:flex-1 h-11 sm:h-10 px-3.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                                  />
                                  <div className="flex gap-1.5 items-center">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      aria-label={`${section.title || `Section ${sIdx + 1}`} ingredient ${index + 1} quantity`}
                                      placeholder="Qty"
                                      value={ingredient.amountText}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        if (/^[0-9./\s]*$/.test(raw)) {
                                          handleIngredientChange(section.id, index, "amountText", raw);
                                        }
                                      }}
                                      className="w-18 h-11 sm:h-10 px-2 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm text-center tabular-nums placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                                    />
                                    <input
                                      type="text"
                                      aria-label={`${section.title || `Section ${sIdx + 1}`} ingredient ${index + 1} unit`}
                                      placeholder="Unit"
                                      value={ingredient.unit}
                                      onChange={(e) =>
                                        handleIngredientChange(section.id, index, "unit", e.target.value)
                                      }
                                      className="flex-1 min-w-0 sm:w-24 h-11 sm:h-10 px-2.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring"
                                    />
                                    <SectionMoveButton
                                      currentSectionId={section.id}
                                      sections={ingredientSections}
                                      ariaLabel={`Move ${ingredient.name || `ingredient ${index + 1}`} to section`}
                                      onMove={(targetId) =>
                                        handleMoveIngredientToSection(section.id, index, targetId)
                                      }
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveIngredient(section.id, index)}
                                      disabled={totalIngredients <= 1}
                                      className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-secondary disabled:opacity-20 cursor-pointer shrink-0"
                                      aria-label={`Remove ${ingredient.name || `ingredient ${index + 1}`}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}

                            <button
                              id={sIdx === 0 ? "add-ingredient-btn" : undefined}
                              type="button"
                              onClick={() => handleAddIngredient(section.id)}
                              className="w-full h-9 rounded-xl border border-dashed border-border hover:border-foreground/30 hover:bg-secondary/50 text-xs font-medium text-muted-foreground hover:text-foreground flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Ingredient</span>
                            </button>
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Method Steps */}
            <div className="space-y-3 pt-4 border-t border-border">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    Method ({totalInstructions} {totalInstructions === 1 ? "step" : "steps"})
                  </span>
                  {isMultiStep && (
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      · {instructionSections.length} parts
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {isMultiStep && (
                    <button
                      type="button"
                      onClick={() => {
                        if (collapsedStepSections.size === instructionSections.length) {
                          setCollapsedStepSections(new Set());
                        } else {
                          setCollapsedStepSections(
                            new Set(instructionSections.map((s) => s.id))
                          );
                        }
                      }}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    >
                      {collapsedStepSections.size === instructionSections.length
                        ? "Expand all"
                        : "Collapse all"}
                    </button>
                  )}
                  <button
                    id="add-instruction-section-btn"
                    type="button"
                    onClick={handleAddInstructionSection}
                    className="text-xs font-medium text-foreground hover:opacity-75 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Section</span>
                  </button>
                </div>
              </div>

              {canMirrorToMethod && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-dashed border-border bg-secondary/35 text-xs">
                  <span className="text-muted-foreground">
                    Break method into your Ingredient sections (
                    {ingredientSections
                      .map((s, idx) => s.title.trim() || (idx === 0 ? "Main" : `Part ${idx + 1}`))
                      .join(", ")}
                    )?
                  </span>
                  <button
                    type="button"
                    onClick={handleMirrorSectionsToMethod}
                    className="font-medium text-foreground hover:underline cursor-pointer shrink-0"
                  >
                    Match Ingredient sections
                  </button>
                </div>
              )}

              {!isMultiStep ? (
                <>
                  <div className="space-y-2.5">
                    {instructionSections[0]?.steps.map((step, index) => (
                      <div key={index} className="flex gap-2.5 items-start">
                        <span className="w-7 h-7 mt-1.5 flex items-center justify-center bg-foreground text-background text-xs font-semibold rounded-full shrink-0 tabular-nums">
                          {index + 1}
                        </span>
                        <StepTextarea
                          rows={2}
                          aria-label={`Step ${index + 1} instruction`}
                          placeholder={`Step ${index + 1}...`}
                          value={step}
                          onChange={(e) =>
                            handleInstructionChange(instructionSections[0].id, index, e.target.value)
                          }
                          className="flex-1 min-w-0 px-3.5 py-2.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring resize-none overflow-hidden"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveInstruction(instructionSections[0].id, index)}
                          disabled={totalInstructions <= 1}
                          className="w-9 h-9 mt-1 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-secondary disabled:opacity-20 cursor-pointer shrink-0"
                          aria-label={`Remove step ${index + 1}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    id="add-instruction-btn"
                    type="button"
                    onClick={() => handleAddInstruction(instructionSections[0].id)}
                    className="w-full h-10 rounded-xl border border-dashed border-border hover:border-foreground/30 hover:bg-secondary/50 text-xs font-medium text-muted-foreground hover:text-foreground flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Step</span>
                  </button>
                </>
              ) : (
                <div className="space-y-3.5">
                  {instructionSections.map((section, sIdx) => {
                    const isCollapsed = collapsedStepSections.has(section.id);
                    const hasSteps = section.steps.some((s) => s.trim() !== "");
                    return (
                      <section
                        key={section.id}
                        className="rounded-2xl border border-border bg-card/60 overflow-hidden"
                      >
                        <div className="px-3 sm:px-4 py-2.5 bg-secondary/45 flex items-center gap-2">
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            aria-label={`${isCollapsed ? "Expand" : "Collapse"} method part ${sIdx + 1}`}
                            onClick={() => toggleStepSectionCollapsed(section.id)}
                            className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/60 transition-colors cursor-pointer shrink-0"
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                isCollapsed ? "-rotate-90" : ""
                              }`}
                            />
                          </button>
                          <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-primary-dark dark:text-primary shrink-0">
                            Part {sIdx + 1}
                          </span>
                          <input
                            ref={(el) => {
                              sectionTitleRefs.current[section.id] = el;
                            }}
                            type="text"
                            maxLength={32}
                            aria-label={`Method part ${sIdx + 1} name`}
                            placeholder={
                              sIdx === 0
                                ? "Part name (e.g. Crust)"
                                : "Part name (e.g. Cheesecake)"
                            }
                            value={section.title}
                            onChange={(e) =>
                              handleInstructionSectionTitleChange(section.id, e.target.value)
                            }
                            className="flex-1 min-w-0 h-9 px-2.5 rounded-lg bg-transparent hover:bg-background/50 focus:bg-background font-serif text-lg sm:text-xl font-semibold text-foreground placeholder:text-muted-foreground/65 placeholder:font-sans placeholder:text-sm placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
                          />
                          <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-card/80 text-muted-foreground border border-border/70 shrink-0">
                            {section.steps.length}
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleMoveInstructionSection(section.id, -1)}
                              disabled={sIdx === 0}
                              aria-label={`Move method part ${sIdx + 1} up`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/60 disabled:opacity-25 cursor-pointer"
                            >
                              <ChevronUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveInstructionSection(section.id, 1)}
                              disabled={sIdx === instructionSections.length - 1}
                              aria-label={`Move method part ${sIdx + 1} down`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-background/60 disabled:opacity-25 cursor-pointer"
                            >
                              <ChevronDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveInstructionSection(section.id)}
                              title={
                                hasSteps
                                  ? "Remove part (moves steps into another part)"
                                  : "Remove empty part"
                              }
                              aria-label={`Remove method part ${sIdx + 1}`}
                              className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-background/60 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="p-3 sm:p-4 space-y-2.5 border-t border-border/70 bg-card/40">
                            {section.steps.length === 0 ? (
                              <p className="text-xs text-muted-foreground py-2 text-center">
                                No steps in this part yet.
                              </p>
                            ) : (
                              section.steps.map((step, index) => (
                                <div key={index} className="flex gap-2.5 items-start">
                                  <span className="w-7 h-7 mt-1.5 flex items-center justify-center bg-foreground text-background text-xs font-semibold rounded-full shrink-0 tabular-nums">
                                    {index + 1}
                                  </span>
                                  <StepTextarea
                                    rows={2}
                                    aria-label={`${section.title || `Part ${sIdx + 1}`} step ${index + 1} instruction`}
                                    placeholder={`Step ${index + 1}...`}
                                    value={step}
                                    onChange={(e) =>
                                      handleInstructionChange(section.id, index, e.target.value)
                                    }
                                    className="flex-1 min-w-0 px-3.5 py-2.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring resize-none overflow-hidden"
                                  />
                                  <div className="flex flex-col sm:flex-row items-center gap-0.5 mt-1 shrink-0">
                                    <SectionMoveButton
                                      currentSectionId={section.id}
                                      sections={instructionSections}
                                      ariaLabel={`Move step ${index + 1} from ${section.title || `Part ${sIdx + 1}`} to part`}
                                      onMove={(targetId) =>
                                        handleMoveInstructionToSection(section.id, index, targetId)
                                      }
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveInstruction(section.id, index)}
                                      disabled={totalInstructions <= 1}
                                      className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-red-500 hover:bg-secondary disabled:opacity-20 cursor-pointer shrink-0"
                                      aria-label={`Remove ${section.title || `Part ${sIdx + 1}`} step ${index + 1}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}

                            <button
                              id={sIdx === 0 ? "add-instruction-btn" : undefined}
                              type="button"
                              onClick={() => handleAddInstruction(section.id)}
                              className="w-full h-9 rounded-xl border border-dashed border-border hover:border-foreground/30 hover:bg-secondary/50 text-xs font-medium text-muted-foreground hover:text-foreground flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Step</span>
                            </button>
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Notes */}
            <div className="pt-4 border-t border-border">
              <label
                htmlFor="recipe-notes-textarea"
                className="text-xs font-medium text-muted-foreground mb-1.5 block"
              >
                Notes &amp; Technique Tips (Optional)
              </label>
              <textarea
                id="recipe-notes-textarea"
                placeholder="Substitutions, timing tips, or the why behind the technique..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                className="w-full px-3.5 py-2.5 bg-card text-foreground border border-border rounded-xl text-base sm:text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-ring resize-y"
              />
            </div>

            {formError && !editingRecipe && (
              <div
                role="alert"
                className="p-3.5 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl text-red-700 dark:text-red-400 text-xs"
              >
                {formError}
              </div>
            )}

            {/* Footer Save Bar */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
              {renderActionButtons("submit-form-btn")}
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}
