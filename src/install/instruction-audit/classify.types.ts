import type { ESLint } from "eslint";

import type { RequiredCheck, Rule, Verdict } from "./audit.types.ts";
import type { Workflow } from "./ci-gate.types.ts";
import type { Block } from "./find-rules.types.ts";

/** The rules found, and the paragraphs and list items of each source by its path. */
export type Instructions = Readonly<{ rules: readonly Rule[]; blocks: ReadonlyMap<string, readonly Block[]> }>;

/** The audited repository: its root, the check its pull requests must pass, and its ESLint, loaded at the first lint entry. */
export type Repository = Readonly<{ root: string; requiredCheck: RequiredCheck | null; workflow: Workflow | null; eslint: () => Promise<ESLint | null> }>;

/** A verdict without the rule it is of. */
export type Classing = Omit<Verdict, "rule" | "id">;
