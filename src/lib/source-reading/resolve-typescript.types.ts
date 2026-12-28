import type * as typescriptModule from "typescript";

/** The `typescript` module as the JS compiler API exposes it: the type of `import("typescript")`. */
export type TypeScript = typeof typescriptModule;

/**
 * A caller that falls back to a full-text scan charges a `runsRoot()` sentence in a string as a corpus read, so a refusal must say it came from that fallback. A `null` with its reason beside it cannot be mistaken for "no parser needed".
 */
export type TypescriptResolution = { typescript: TypeScript; rejected: null; } | { typescript: null; rejected: string; };

/** Where the parser is looked for: the project's directory, which is the directory the command runs in by default. */
export type TypescriptLookup = { from?: string; };

/** One place a `typescript` is looked for: its name for a refusal, and the `require` that loads from it. */
export type LookupPlace = { name: string; load: NodeJS.Require; };

/** The resolver the test copies into a scratch tool tree: it returns the `typescript` module's reported version. */
export type ProjectTypescriptResolver = (where?: TypescriptLookup) => { version: string; };
