// @ts-check
import type { PoolContext } from "../pool/pool-context.ts";
import type { UnitSeams } from "./machine.types.ts";
/** What a board remembers between passes: the tickets that read as ended on the last one, and what it has said once. */
export type Memory = Readonly<{ ended: Set<string>; said: Set<string> }>;

/** One pass: the board, the machine, the units that live, and what the board remembers. */
export type Pass = Readonly<{ ctx: PoolContext; seams: UnitSeams; live: ReadonlySet<string>; memory: Memory }>;
