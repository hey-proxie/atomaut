import type { existsSync, readdirSync, readFileSync } from "node:fs";
import type { ShippedDeps } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `supersededHostScripts`: the shipped and host folders, and the readers, for tests. */
export type SupersededScriptsDependencies = ShippedDeps & {
    shippedDir?: string; scriptDir?: string; readDir?: typeof readdirSync;
    read?: typeof readFileSync; exists?: typeof existsSync;
};

/** How a leftover script compares with the shipped copy, and which tool directory holds the shipped one. */
export type SupersededWhere = { same: boolean; shipped: string; };

/** The folders and reader that one leftover script is compared through. */
export type SupersededComparisonInput = { shippedDirectory: string; scriptDirectory: string; read: typeof readFileSync };
