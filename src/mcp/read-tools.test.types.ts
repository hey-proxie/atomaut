import type { Routes } from "./board/fake-board.test.support.types.ts";

/** What a test passes to the `call` helper: the tool's arguments and the board's routes, both optional. */
export type CallOptions = Readonly<{ commandArguments?: Record<string, unknown>; routes?: Routes }>;
