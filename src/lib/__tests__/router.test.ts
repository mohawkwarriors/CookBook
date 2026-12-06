import { describe, it, expect } from "vitest";
import {
  parsePathname,
  buildRecipePath,
  buildCollectionPath,
  buildEditRecipePath,
  buildDiscoverSearchPath,
} from "../router";

describe("parsePathname", () => {
  it("parses home route and trailing slashes", () => {
    expect(parsePathname("/")).toEqual({ kind: "home" });
    expect(parsePathname("///")).toEqual({ kind: "home" });
  });

  it("parses recipe and cooking mode routes", () => {
    expect(parsePathname("/recipe/focaccia")).toEqual({
      kind: "recipe",
      param: "focaccia",
      cook: false,
      backgroundTab: "recipes",
    });
    expect(parsePathname("/recipe/Focaccia/cook/")).toEqual({
      kind: "recipe",
      param: "Focaccia",
      cook: true,
      backgroundTab: "recipes",
    });
  });

  it("preserves mealPlan backgroundTab from history state", () => {
    expect(parsePathname("/recipe/focaccia", { backgroundTab: "mealPlan" })).toEqual({
      kind: "recipe",
      param: "focaccia",
      cook: false,
      backgroundTab: "mealPlan",
    });
  });

  it("parses collection, planner, builder, add, and edit routes", () => {
    expect(parsePathname("/collections/weeknight-dinners")).toEqual({
      kind: "collection",
      param: "weeknight-dinners",
    });
    expect(parsePathname("/planner")).toEqual({ kind: "planner" });
    expect(parsePathname("/builder/")).toEqual({ kind: "builder" });
    expect(parsePathname("/add")).toEqual({ kind: "add" });
    expect(parsePathname("/add?q=")).toEqual({ kind: "add" });
    expect(parsePathname("/add?q=irani%20chai")).toEqual({
      kind: "add",
      initialQuery: "irani chai",
    });
    expect(parsePathname("/edit/focaccia")).toEqual({ kind: "edit", param: "focaccia" });
  });

  it("routes unknown single root segments to rootFallback for shorthand matching", () => {
    expect(parsePathname("/Focaccia")).toEqual({
      kind: "rootFallback",
      param: "Focaccia",
    });
  });

  it("handles malformed URI encoding safely without throwing", () => {
    expect(parsePathname("/recipe/%E0%A4%A")).toEqual({
      kind: "recipe",
      param: "%E0%A4%A",
      cook: false,
      backgroundTab: "recipes",
    });
  });
});

describe("path builders", () => {
  it("builds canonical paths cleanly", () => {
    expect(buildRecipePath("focaccia")).toBe("/recipe/focaccia");
    expect(buildRecipePath("focaccia", true)).toBe("/recipe/focaccia/cook");
    expect(buildCollectionPath("weeknight-dinners")).toBe("/collections/weeknight-dinners");
    expect(buildEditRecipePath("focaccia")).toBe("/edit/focaccia");
    expect(buildDiscoverSearchPath("irani chai")).toBe("/add?q=irani%20chai");
    expect(buildDiscoverSearchPath("   ")).toBe("/add");
  });
});
