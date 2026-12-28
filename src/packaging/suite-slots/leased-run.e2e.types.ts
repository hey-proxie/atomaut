import type { ChildProcess } from "node:child_process";

import type { Desk } from "../../ticket-mode/jobserver/desk.ts";

/** A started run whose part under the lease is running: its `inner` process, and what `said` it printed. */
export type Leased = Readonly<{ desk: Desk; run: ChildProcess; exit: Promise<number | null>; seen: string; said: () => string; inner: number }>;
