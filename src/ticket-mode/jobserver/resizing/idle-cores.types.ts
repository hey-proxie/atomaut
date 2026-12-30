import type { HostSample } from "../../host-pressure/sample.types.ts";
import type { WideElastic } from "../booking/ledger.types.ts";
import type { Lease, Ledger } from "../index.types.ts";

/**
 * What the running rule knows of the cores a lease's scope uses (HEY-541). `jobs` is the lease's size when last looked at, and `resizedAt` when that last changed. The window under way began at `since` and has seen at most `most`; `last` is
 * the most of the last whole window. `gaveBack` says the lease held `of` cores when it first gave some back, and `used` at most that when it last did. `wasFixed` marks a lease that was fixed before it did, or before it came back on fewer cores than it had (`resumed-lease.ts`), and `hasParts` one whose command made scopes of its own.
 */
export type CoresUsed = Readonly<{ jobs: number; resizedAt?: number; since?: number; most?: number; last?: number; gaveBack?: Readonly<{ of: number; used: number }>; wasFixed?: true; hasParts?: true }>;

/** The host as read, the leases on it, the time, and where the board's log goes. */
export type UseSeen = Readonly<{ sample: HostSample | Readonly<{ unavailable: string }>; ledger: Ledger; now: number; log: (line: string) => void }>;

/** What one lease is looked at with: the host, the time, the log, and the cores that stand idle and no lease has given back yet at this look. */
export type LeaseSeen = Readonly<{ sample: HostSample; now: number; log: (line: string) => void; idle: number }>;

/** A lease whose use can be told: it has a scope of its own, and is a fixed one or a wide one. */
export type WatchableLease = Lease & Readonly<{ scope: string; elastic?: WideElastic }>;

/** A record whose last window has closed: `last` is the most of it. */
export type ClosedWindow = CoresUsed & Readonly<{ last: number }>;

/** A lease whose window has just closed. */
export type ClosedLease = Lease & Readonly<{ coresUsed: ClosedWindow }>;

/** The most cores a wide lease can use from now on, and all its workers. */
export type WideRoom = Readonly<{ most: number; workers: number }>;

/** A lease with its record of what it used in the window under way, and the cores its scope uses now. */
export type Watched = Readonly<{ lease: WatchableLease; record: CoresUsed & Readonly<{ since: number; most: number }>; cores: number }>;

/** A lease that uses far fewer cores than it has or had: one that gave `cores` of `of` back, or one that `named` its jobs and keeps them. `used` is the most its scope used. */
export type IdleCores = Readonly<{ name: string; unit: string | null; service?: string; used: number }> & (Readonly<{ cores: number; of: number }> | Readonly<{ named: number }>);
