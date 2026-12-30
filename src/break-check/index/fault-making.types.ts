/** The shapes of making the faults: from the lines a diff changes, or from a faults file. */
import type ts from "typescript";

import type { Fault } from "../index.types.ts";

/** One run of changed lines: the new file's lines `from` to `to`, both counted, and the text the old file had in their place. */
export type Hunk = Readonly<{ from: number; to: number; removed: string }>;

/** A file the diff adds or changes, by its path in the checkout, with the lines that changed. `oldPath` is where it was, null for a new one. */
export type ChangedFile = Readonly<{ path: string; oldPath: string | null; hunks: readonly Hunk[] }>;

/** A replacement of `from..to`, told as `words`; `anchor` is the node that must be new for the fault to be tried, and `context` the node whose text says whether it is. */
export type Edit = Readonly<{ anchor: ts.Node; from: number; to: number; text: string; words: string; context?: ts.Node; isData?: boolean }>;

/** The edits one operator makes of a node, and which nodes of a file are left unbroken. */
export type Breaking = Readonly<{ operators: ReadonlyArray<(node: ts.Node) => Edit[]>; isLeft: (node: ts.Node) => boolean }>;

/** The faults of a change, and how many lines of each of its files changed: null for the worker's own faults. */
export type Listing = Readonly<{ faults: readonly Fault[]; changedLines: ReadonlyMap<string, number> | null }>;

/** One entry of a faults file. */
export type OwnFault = Readonly<{ name: string; path: string; old: string; new: string }>;

/** What checking a faults file has to know of the checkout. */
export type CheckoutFacts = Readonly<{
  /** The text of the file at `path` from the root, or why it cannot be a fault's. */
  read: (path: string) => Promise<Readonly<{ text: string }> | Readonly<{ why: string }>>;
  /** Whether `text` is a whole program in the language of `path`; true for a language that is not checked. */
  parses: (path: string, text: string) => Promise<boolean>;
}>;

/** A destructured name with a default. */
export type NamedDefault = Readonly<{ name: ts.Identifier; initializer: ts.Expression }>;

/** Where the fault `entry` was found: at `start` of `source`. */
export type Placing = Readonly<{ source: string; start: number; facts: CheckoutFacts }>;

/** The faults of a checkout, and the paths `--link` named in it. */
export type Listed = Readonly<{ faults: readonly Fault[]; links: readonly string[] }>;
