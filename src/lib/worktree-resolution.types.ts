import type { existsSync, readdirSync, realpathSync } from "node:fs";

/** The filesystem calls and the scope a resolution reads, each of which a test may replace. */
export type ResolutionDependencies = { scope?: string; exists?: typeof existsSync; list?: typeof readdirSync; realpath?: typeof realpathSync; };

/** The options of `suiteStartVerdict`: the environment the override is read from, and the resolution's dependencies. */
export type SuiteStartOptions = ResolutionDependencies & { env?: Record<string, string | undefined>; };

/** What a suite start does in a tree, and the line that says why, when there is one. */
export type SuiteStartVerdict = { action: "refuse" | "warn" | "proceed"; line: string | null; };

/** One link under the scope's `node_modules` folder, with what it resolves to. */
export type ScopeEntry = { name: string; kind: string; resolved: string | null; checkout: string | null; };

/** The answer for one tree: its worst kind of link, its scope, the links counted and the checkouts they read. */
export type WorktreeResolution = { kind: string; scope: string; entries: ScopeEntry[]; checkouts: string[]; };

/** Where one resolved path belongs: its kind, and the checkout it reads when that is another tree. */
export type ClassifiedPath = { kind: string; checkout: string | null; };

/** The realpath call a link is resolved with, which a test may replace. */
export type RealpathOptions = { realpath?: typeof realpathSync; };

/** The `name` field of a package.json, as read before it is checked. */
export type PackageNameField = { name?: unknown };
