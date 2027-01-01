/**
 * Types of `grouping.ts`.
 */
import type { Checked, Group, Note } from "./triage.types.ts";

export type GroupRules = Readonly<{ notes: ReadonlyMap<string, Note>; verdicts: ReadonlyMap<string, Checked>; taken: Set<string> }>;

/** A proposed group, and why it is refused when it is. */
export type TakenGroup = Readonly<{ group: Group; why?: string }>;
