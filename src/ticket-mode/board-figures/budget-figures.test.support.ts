/** Made-up leases and asks that wait, for the tests of the board's figures. */
import type { Lease, WaitingAsk } from "../jobserver/index.types.ts";

/** A lease of 2 jobs and 1000 bytes, with `over` in place of what it names. */
export function lease(over: Partial<Lease>): Lease {
  return { id: "l1", unit: "u", name: "build", jobs: 2, memoryBytes: 1000, pid: 1, at: 0, baselineBytes: 0, ...over };
}

/** An ask that has waited 1 s for memory, with `over` in place of what it names. */
export function ask(over: Partial<WaitingAsk>): WaitingAsk {
  return { name: "test", unit: "u", since: 0, waitedMs: 1000, reason: "waits for memory: needs about 2.0 GB, 1.0 GB free", ...over };
}
