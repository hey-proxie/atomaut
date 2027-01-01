import type { HostSample, ScopeSample } from "../host-pressure/sample.types.ts";
import type { Ledger } from "../jobserver/index.types.ts";

/** What the limits are worked out from: the leases, how many asks that cores could help wait for one and rounds have cores called back for them, the host as last looked at, the time, and how many runs are live, which the loans are counted by (HEY-616). */
export type LimitsLook = Readonly<{ leases: Ledger; waiting: number; sample: HostSample; now: number; runs?: number }>;

/** The cores the scope `scope` is to be held to, null for no limit. */
export type ScopeLimit = Readonly<{ scope: string; cores: number | null }>;

/** A scope that gets a limit, with the cores that are its own whatever else runs. `isTaken` marks one whose lease has lent cores that others are now booked (HEY-616). `agent` is the run's own scope beside a bare scope (HEY-676). */
export type SharedScope = Readonly<{ scope: ScopeSample; share: number; isTaken?: true; agent?: ScopeSample }>;

/** The scopes that get a limit, on a host of `cores`. */
export type SharedHost = Readonly<{ shared: readonly SharedScope[]; cores: number }>;

/** What a limit is written through: a `busctl` call, which rejects with what it said, whether the user manager still has a scope loaded, and the board's log. */
export type LimitSeams = Readonly<{ busctl: (commandArguments: readonly string[]) => Promise<void>; isLoaded: (scope: string) => Promise<boolean>; log: (line: string) => void }>;

/** What became of one write: it was made, its scope was gone, or it was refused, with why. */
export type Written = "written" | "gone" | Readonly<{ refused: string }>;
