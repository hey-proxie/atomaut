// @ts-check
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { UnitSeams } from "./machine.types.ts";
import type { ProcessState } from "./record.types.ts";
/** What a board remembers between passes: the tickets that read as ended on the last one, and what it has said once. */
export type Memory = Readonly<{ ended: Set<string>; said: Set<string> }>;

/** One pass: the board, the machine, the units that live, and what the board remembers. */
export type Pass = Readonly<{ ctx: PoolContext; seams: UnitSeams; live: ReadonlySet<string>; memory: Memory }>;

/** What a test sets a board up with: whether herdr answers nothing. */
export type BoardOptions = Readonly<{ herdrFails?: boolean }>;

/** A case of a test that replaces a ticket's entry with `over`, or removes the entry when `over` is null. */
export type EntryChangeOrRemoval = { name: string; over: Partial<Entry> | null };

/** A case of a test that changes a ticket's entry with `over`. */
export type EntryChange = { name: string; over: Partial<Entry> };

/** A case of a test of a process's state: the state it is in, the step it is logged with, and what the board says. */
export type ProcessStateCase = { name: string; state: Partial<ProcessState>; step: string[]; says: RegExp };
