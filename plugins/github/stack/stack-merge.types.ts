import type { StackMergeFacts } from "../../../src/plugins/contracts/code-host.types.ts";

/** The pull request as GitHub's REST answer gives it, narrowed to what is read here. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the REST answer gives a pull request in no stack as null, or without the field
export type PullAnswer = { stack?: { number?: unknown } | null; base?: { ref?: unknown; repo: { default_branch?: unknown } | null }; head?: { sha?: unknown }; merged?: unknown };

/** What the pull request's own answer settles: `facts` is the answer when nothing more is asked of it (merged, or not in a stack) and null otherwise; `open` is what a stacked, open pull request leaves to read (its queue seat and comments), and null otherwise. */
export type PullOpening = Readonly<{ facts: StackMergeFacts | null; open: Omit<StackMergeFacts, "settled" | "refusal"> | null }>;

/** The head a refusal comment names, and GitHub's reason for the refusal. */
export type StackMergeRefusal = { head: string; reason: string };

/** A read that answers a value, or null for "could not ask". */
export type Reading<T> = () => T | null;

/** {@link Reading} for a read that is awaited. */
export type AsyncReading<T> = () => Promise<T | null>;

/** The stubbed GitHub that a stack merge test answers from. */
export type StackMergeWorld = {
  /** The REST answer for the pull request, merged over a stacked, open one based on `main` at HEAD. "not found": GitHub answers 404. */
  pull?: Record<string, unknown> | "not found";
  /** The armed query's pull request node. "none": GitHub has none. */
  node?: Record<string, unknown> | "none";
  /** The bodies of the issue comments, oldest first. */
  comments?: string[];
  /** Calls that fail, matched on their text. */
  failing?: RegExp;
};
