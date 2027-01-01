import type { ESLint } from "eslint";

/** What the audited repository's `eslint` package exports. */
export type EslintModule = { ESLint: typeof ESLint };
