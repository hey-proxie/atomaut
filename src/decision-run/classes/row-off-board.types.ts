import type { ItemRef } from "../../ticket-port/port.ts";
import type { StateChange, TicketItem } from "../../ticket-port/port.types.ts";
import type { RowOffBoardAnswer } from "./row-off-board.ts";
import type { DecisionRunDependencies } from "../run.types.ts";
import type { DecisionOrder } from "../registry.types.ts";

/** The facts `buildQuestion` read for an order: the row's reference, and the row as the port read it. */
export type OffBoardFacts = Readonly<{ ref: ItemRef; item: TicketItem }>;

/** Maps a tracker key to its repository, or `null` when it has none. */
export type ScopeOfKey = (key: string) => string | null;

/** The clock a start is judged at, in epoch milliseconds. */
export type Clock = () => number;

/** The inputs of the actions a decision makes: the row, the answer picked, the state change it asks for, and what the answer said. */
export type DecisionActionCall = { ref: ItemRef; picked: RowOffBoardAnswer; change: StateChange; said: unknown };

/** The inputs of the state change an answer asks for: the answer picked, the row, and the clock. */
export type ChangeCall = { picked: RowOffBoardAnswer; item: TicketItem; now: Clock };

/** The overrides a test row is built with: any item field, and the relations to replace the defaults of. */
export type ItemOverrides = Omit<Partial<TicketItem>, "relations"> & { relations?: Partial<TicketItem["relations"]> };

/** The `exec` a test hands the run: the executable argv and its options, answering with a result. */
export type RunExec = NonNullable<DecisionRunDependencies["exec"]>;

/** The scope of each tracker key a declared project maps to a repository, for the rows an order names. */
export type DeclaredScope = { scopeOf?: ScopeOfKey };

/** A decision order a test builds, with the session that addresses it and the prompt it carries. */
export type FixtureOrder = DecisionOrder & { session: string; prompt: string };
