import type { Tool, ToolAnswer } from "../../mcp/protocol.types.ts";
import type { Entry, ItemRef, Offered } from "./index.types.ts";

/** What carrying out needs: the chairman's tools by name, and M, the most actions one run takes. */
export type Caps = Readonly<{ tools: ReadonlyMap<string, Tool>; actionsPerRun: number }>;

/** One entry to carry out, with the items it may name and the caps. */
export type Step = Readonly<{ entry: Entry; offered: readonly Offered[]; caps: Caps }>;

/** One entry refused: the item it was for, the entry, why, and whether the board's own tool was called and refused it (an attempt on the item). */
export type Refusal = Readonly<{ ref: ItemRef; entry: Entry; why: string; tried?: true }>;

/** The tool calls an entry makes, or why it makes none. */
export type Calls = readonly Readonly<Record<string, unknown>>[] | string;

/** The calls of an action over the ticket key of an offered item. */
export type KeyCalls = (key: string) => Calls;

/** The calls of an action over the pull requests of an offered item. */
export type PullCalls = (pulls: readonly string[]) => Calls;

/** The calls of an action for an entry on an offered item. */
export type EntryCalls = (entry: Entry, offered: Offered) => Calls;

/** An entry taken on an item: the item `ref`, the `entry` and the tool's `answers`. */
export type Taking = Readonly<{ ref: ItemRef; entry: Entry; answers: readonly ToolAnswer[] }>;
