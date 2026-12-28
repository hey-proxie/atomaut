import type * as fsModule from "node:fs";

/**
 * The filesystem calls the dependency links make, so a test can hand them a fake; the default is the real one.
 */
export type LinkFs = Pick<typeof fsModule, "existsSync" | "readFileSync" | "mkdirSync" | "readdirSync" | "lstatSync" | "readlinkSync" | "symlinkSync" | "rmSync">;

/**
 * What a dependency step answers: `null` (linked), a refusal string, or `{ note }` (#4321) -- the tree STARTS, and the note is put in the reviewer's order because what is in its `node_modules` is partial (a declared package no registry holds).
 */
export type LinkResult = string | null | {note: string};

/** A review tree and the clone it takes its dependencies from. */
export type TreeAndClone = { path: string; repoRoot: string; };
