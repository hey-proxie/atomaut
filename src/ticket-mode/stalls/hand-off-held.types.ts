import type { PoolContext } from "../pool/pool-context.ts";

/** A board for a hand-off test: its pool context, and the state folder its hand-off ticket is in. */
export type HandOffBoard = { ctx: PoolContext; stateDir: string };
