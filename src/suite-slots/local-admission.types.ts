import type { HostLook } from "./parked-lease.types.ts";

/** What a suite that no board answers is judged by: the host, how many suites run, whether the board has a socket, whether the run has a lease, and whether it has waited longest. */
export type LocalFacts = HostLook & Readonly<{ running: number; hasSocket: boolean; hasLease: boolean; isOldest: boolean }>;
