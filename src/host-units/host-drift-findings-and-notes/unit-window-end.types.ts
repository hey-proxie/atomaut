import type { readFileSync } from "node:fs";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `windowEnd`: the shipped units, and the reader and marker path the window is read through, for tests. */
export type WindowEndDependencies = ShippedDependencies & { read?: typeof readFileSync; markerPath?: string; };
