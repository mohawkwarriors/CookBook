import React, { useState, useEffect, useRef } from "react";
import { m, AnimatePresence } from "motion/react";
import { Sparkles, ArrowLeft, ArrowRight, Loader2, RefreshCw, Check, RotateCcw } from "lucide-react";
import { Recipe } from "../types";

interface RecipeBuilderGameProps {
  onRecipeGenerated: (recipe: Recipe) => void;
}

interface BuilderQuestion {
  id: string;
  title: string;
  type: "text" | "choice";
  placeholder?: string;
  options?: string[];
  exclusiveGroup?: string;
}

const QUESTION_BANK: BuilderQuestion[] = [
  { id: "star", title: "What's the star ingredient today?", type: "text", placeholder: "e.g. Chicken, Tofu, Pasta..." },
  { id: "secondary", title: "Any secondary ingredient to throw in?", type: "text", placeholder: "e.g. Garlic, Spinach, Beans..." },
  { id: "time", title: "How much time do you have?", type: "choice", options: ["Under 15 mins", "About 30 mins", "Take my time", "Weekend project"] },
  { id: "method", title: "How do you want to cook?", type: "choice", options: ["Stovetop", "Oven", "Microwave", "No-cook", "Surprise me"] },
  { id: "vibe", title: "What's the vibe?", type: "choice", options: ["Comforting", "Fresh & Light", "Spicy", "Indulgent"], exclusiveGroup: "mood" },
  { id: "mealType", title: "What meal is this for?", type: "choice", options: ["Breakfast", "Lunch", "Dinner", "Snack"] },
  { id: "meatPref", title: "Protein preference?", type: "choice", options: ["Meat or Poultry", "Vegetarian", "Either works"], exclusiveGroup: "protein" },
  { id: "texture", title: "Texture you're craving?", type: "choice", options: ["Crunchy", "Creamy", "Chewy", "Crispy"] },
  { id: "weather", title: "What's the weather like?", type: "choice", options: ["Hot & Sunny", "Cold & Rainy", "Chilly Fall", "Breezy Spring"] },
  { id: "audience", title: "Who are you cooking for?", type: "choice", options: ["Just me", "Date night", "Family dinner", "Hosting a crowd"] },
  { id: "flavor", title: "Pick a flavor profile", type: "choice", options: ["Sweet & Savory", "Bright & Tangy", "Rich & Umami", "Spicy & Bold"] },
  { id: "hate", title: "Any ingredient you want to avoid?", type: "text", placeholder: "e.g. Cilantro, Olives, Mushrooms..." },
  { id: "fridge", title: "Anything in the fridge to use up?", type: "text", placeholder: "e.g. Half an onion, wilting spinach..." },
  { id: "effort", title: "How much effort tonight?", type: "choice", options: ["Minimal prep", "Some chopping", "Full chef mode"] },
  { id: "tool", title: "Preferred kitchen tool?", type: "choice", options: ["Blender", "Cast iron skillet", "Sheet pan", "One pot"] },
  { id: "cheese", title: "How much cheese?", type: "choice", options: ["Extra cheesy", "A light sprinkle", "No cheese"] },
  { id: "protein", title: "Pick a protein source", type: "choice", options: ["Beans & Lentils", "Eggs", "Nuts & Seeds", "Meat or Poultry"], exclusiveGroup: "protein" },
  { id: "spice", title: "Spice level?", type: "choice", options: ["Mild", "Medium kick", "Very spicy"] },
  { id: "base", title: "Pick a base", type: "choice", options: ["Rice & Grains", "Pasta & Noodles", "Bread or Wrap", "Leafy Greens"] },
  { id: "dominant", title: "Pick a dominant note", type: "choice", options: ["Garlicky", "Citrusy", "Smoky", "Herby"] },
  { id: "health", title: "Nutrition goal?", type: "choice", options: ["High protein & light", "Balanced", "Comfort food", "Indulgent treat"], exclusiveGroup: "mood" },
  { id: "secret", title: "Any secret ingredient to sneak in?", type: "text", placeholder: "e.g. Miso, Cinnamon, Anchovies..." },
  { id: "region", title: "Pick a regional inspiration", type: "choice", options: ["Mediterranean", "South Asian", "Middle Eastern", "Tex-Mex"] },
  { id: "plating", title: "Serving style?", type: "choice", options: ["Rustic family-style", "Composed plate", "Grain or noodle bowl", "Straight from the skillet"] },
];

function sampleNonContradictoryQuestions(count = 8): BuilderQuestion[] {
  const pool = [...QUESTION_BANK];
  // Fisher-Yates shuffle for uniform distribution
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked: BuilderQuestion[] = [];
  const usedGroups = new Set<string>();
  for (const q of pool) {
    if (q.exclusiveGroup) {
      if (usedGroups.has(q.exclusiveGroup)) continue;
      usedGroups.add(q.exclusiveGroup);
    }
    picked.push(q);
    if (picked.length >= count) break;
  }
  return picked;
}

export default function RecipeBuilderGame({ onRecipeGenerated }: RecipeBuilderGameProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [currentInput, setCurrentInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedQuestions, setSelectedQuestions] = useState<BuilderQuestion[]>(() =>
    sampleNonContradictoryQuestions(8)
  );
  const generateAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      generateAbortRef.current?.abort();
      generateAbortRef.current = null;
    };
  }, []);

  const question = selectedQuestions[currentIndex];
  const progress = ((currentIndex + 1) / Math.max(1, selectedQuestions.length)) * 100;
  const previousChoice = question ? answers[question.id] : undefined;

  const handleReset = () => {
    generateAbortRef.current?.abort();
    generateAbortRef.current = null;
    setIsGenerating(false);
    setError(null);
    setAnswers({});
    setCurrentInput("");
    setCurrentIndex(0);
    setSelectedQuestions(sampleNonContradictoryQuestions(8));
  };

  const handleNext = async (choice?: string, skip = false) => {
    if (!question) return;
    const answer = skip ? "" : choice ?? currentInput;
    if (!skip && !answer.trim() && question.type === "text") return;

    const newAnswers = { ...answers };
    if (skip) {
      delete newAnswers[question.id];
    } else {
      newAnswers[question.id] = answer.trim();
    }
    setAnswers(newAnswers);
    setCurrentInput("");

    if (currentIndex < selectedQuestions.length - 1) {
      const nextQuestion = selectedQuestions[currentIndex + 1];
      setCurrentIndex((curr) => curr + 1);
      setCurrentInput(nextQuestion.type === "text" ? newAnswers[nextQuestion.id] || "" : "");
    } else {
      await generateRecipe(newAnswers);
    }
  };

  const handleBack = () => {
    if (error) {
      setError(null);
      const currQ = selectedQuestions[currentIndex];
      setCurrentInput(currQ?.type === "text" ? answers[currQ.id] || "" : "");
      return;
    }
    if (currentIndex <= 0) return;
    const prevIndex = currentIndex - 1;
    const prevQuestion = selectedQuestions[prevIndex];
    setCurrentIndex(prevIndex);
    setCurrentInput(prevQuestion.type === "text" ? answers[prevQuestion.id] || "" : "");
  };

  const generateRecipe = async (finalAnswers: Record<string, string>) => {
    generateAbortRef.current?.abort();
    const controller = new AbortController();
    generateAbortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort(), 25_000);

    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/generate-recipe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: finalAnswers }),
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to generate recipe.");
      }

      const recipe: Recipe = await res.json();
      if (controller.signal.aborted) return;
      onRecipeGenerated(recipe);
      setCurrentIndex(0);
      setAnswers({});
    } catch (err: any) {
      if (generateAbortRef.current !== controller) return;
      const isAbort = err?.name === "AbortError";
      setError(
        isAbort
          ? "Recipe generation timed out. Please try again."
          : err?.message || "Something went wrong while building your recipe."
      );
    } finally {
      clearTimeout(timeoutId);
      if (generateAbortRef.current === controller) {
        generateAbortRef.current = null;
        setIsGenerating(false);
      }
    }
  };

  if (isGenerating) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[55dvh] text-center space-y-5 px-4">
        <div className="w-14 h-14 rounded-full bg-secondary border border-border flex items-center justify-center relative">
          <Sparkles className="w-6 h-6 text-primary-dark animate-pulse" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            Building your custom recipe...
          </h2>
          <p className="text-sm text-muted-foreground max-w-sm">
            Combining your ingredients, technique preferences, and flavor profile.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            generateAbortRef.current?.abort();
            generateAbortRef.current = null;
            setIsGenerating(false);
          }}
          className="h-11 px-5 rounded-full border border-border text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
        >
          Cancel
        </button>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[55dvh] text-center space-y-4 px-4">
        <h2 className="text-xl font-semibold text-foreground">Couldn&apos;t generate recipe</h2>
        <p role="alert" className="text-sm text-muted-foreground max-w-sm">
          {error}
        </p>
        <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={handleBack}
            className="h-11 px-5 rounded-full border border-border bg-card hover:bg-secondary text-sm font-medium text-foreground transition-colors flex items-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <button
            type="button"
            onClick={() => generateRecipe(answers)}
            className="h-11 px-6 bg-foreground text-background rounded-full text-sm font-medium hover:opacity-85 transition-opacity flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Try Again</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="h-11 px-5 rounded-full border border-border text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Start Over</span>
          </button>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto py-4 sm:py-8 flex flex-col min-h-[52dvh]">
      {/* Clean Progress Header */}
      <div className="mb-8 sm:mb-12 space-y-3">
        <div className="flex justify-between items-center text-xs">
          <div className="flex items-center gap-2">
            {currentIndex > 0 && (
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center gap-1 min-h-11 sm:min-h-0 sm:h-8 px-2.5 -ml-2.5 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <span className="font-medium text-muted-foreground">Recipe Framework Builder</span>
          </div>
          <span className="font-mono tabular-nums text-muted-foreground">
            {currentIndex + 1} / {selectedQuestions.length}
          </span>
        </div>
        <div className="w-full bg-secondary h-1 rounded-full overflow-hidden">
          <div
            className="bg-primary h-full rounded-full transition-all duration-500 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Question Stage */}
      <AnimatePresence mode="wait">
        <m.div
          key={question.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.18 }}
          className="flex-1 flex flex-col justify-center space-y-6 sm:space-y-8"
        >
          <h2 className="font-serif text-3xl sm:text-5xl font-semibold text-foreground tracking-[-0.015em] leading-tight text-center">
            {question.title}
          </h2>

          {question.type === "text" ? (
            <div className="max-w-md mx-auto w-full space-y-4">
              <input
                type="text"
                autoFocus
                aria-label={question.title}
                value={currentInput}
                onChange={(e) => setCurrentInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleNext();
                }}
                placeholder={question.placeholder}
                className="w-full text-center text-base sm:text-lg py-4 px-5 bg-card text-foreground border border-border rounded-2xl focus:outline-none focus:ring-2 focus:ring-ring/20 placeholder:text-muted-foreground"
              />
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => handleNext(undefined, true)}
                  className="sm:w-32 h-12 rounded-full border border-border bg-card hover:bg-secondary text-sm font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                  Skip
                </button>
                <button
                  type="button"
                  onClick={() => handleNext()}
                  disabled={!currentInput.trim()}
                  className="flex-1 h-12 bg-foreground text-background rounded-full font-medium text-sm hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 max-w-xl mx-auto w-full">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                {question.options?.map((opt) => {
                  const isPrevSelected = previousChoice === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      aria-pressed={isPrevSelected}
                      onClick={() => handleNext(opt)}
                      className={`min-h-[56px] p-4 sm:p-5 border rounded-2xl text-sm sm:text-base font-medium transition-all active:scale-[0.98] text-left flex items-center justify-between gap-2 group cursor-pointer ${
                        isPrevSelected
                          ? "border-primary bg-primary/12 text-foreground ring-1 ring-primary/30"
                          : "border-border bg-card hover:border-foreground hover:bg-secondary/60 text-foreground"
                      }`}
                    >
                      <span>{opt}</span>
                      {isPrevSelected ? (
                        <Check className="w-4 h-4 text-primary-dark dark:text-primary shrink-0" strokeWidth={2.5} />
                      ) : (
                        <ArrowRight className="w-4 h-4 text-muted-foreground/40 group-hover:text-foreground group-hover:translate-x-0.5 transition-all shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  onClick={() => handleNext(undefined, true)}
                  className="h-11 px-5 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
                >
                  Skip this question
                </button>
              </div>
            </div>
          )}
        </m.div>
      </AnimatePresence>
    </div>
  );
}
