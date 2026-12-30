import type { HealthRead } from "../board/board-reads.types.ts";

export type RunFigures = NonNullable<NonNullable<HealthRead["figures"]>["runs"]>;

/** A stall in starting as its item says it: how long nothing has started (`words`), and why the board has no action for it (`action`). */
export type StartingStall = Readonly<{ words: string; action: string }>;
