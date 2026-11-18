import data from "../../data/fitment.json";

/**
 * YMM fitment source (docs.md §4.2).
 *
 * Stand-in implementation over data/fitment.json. The real SCS fitment feed
 * (source from the Elevate YMM Lite test, 86bb70x8g) plugs in here: keep the
 * same three functions and the storefront runtime needs no changes.
 */

interface FitmentData {
  years: number[];
  makesByYear?: Record<string, string[]>;
  modelsByYearMake?: Record<string, string[]>;
}

const typed = data as FitmentData;

export function years(): number[] {
  return typed.years ?? [];
}

export function makes(year: number): string[] {
  return typed.makesByYear?.[String(year)] ?? [];
}

export function models(year: number, make: string): string[] {
  return typed.modelsByYearMake?.[`${year}|${make}`] ?? [];
}
