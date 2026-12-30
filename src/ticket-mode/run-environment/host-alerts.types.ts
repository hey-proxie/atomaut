import type { ServeCheck } from "../../install/service.ts";
import type { CheckoutAlert } from "../project-checkout/reading.types.ts";
import type { TemporaryHistory } from "./temporary-entry-readings.ts";

/** One condition of the host, as the board words it: a stable id, the sentence, and when it began (ms since the epoch). */
export type HostAlert = Readonly<{ id: string; sentence: string; since: number }>;

/** One prefix of the names in `/tmp`, as `ae-pw-*`, and how many entries modified lately carry it. */
export type TemporaryWriter = Readonly<{ prefix: string; count: number }>;

/** What the reads last found of the host; null where nothing is to be said (not read yet, or nothing wrong). `softLockupAt`: when this boot's first soft lockup was logged. `hangSettings`: the sentence of what differs. `tmpWriters`: the prefixes of the entries of `/tmp` modified in the last hour, read only while `/tmp` is over its limit. */
export type HostReading = { tmpEntries: number | null; tmpWriters: readonly TemporaryWriter[] | null; softLockupAt: number | null; hangSettings: string | null; projectCheckouts: readonly CheckoutAlert[] | null };

/** The host's reads, each asked on its own so a failing one does not hide the others. Injected: the instance passes {@link liveHostAlertReads}. `tmpWriters` is asked for the entries modified since the time it is given, and only when `/tmp` is over its limit. `unitPrefix` is what the project's units are named under. */
export type HostAlertReads = Readonly<{ unitPrefix?: string; tmpEntries: () => Promise<number>; tmpWriters?: (since: number) => Promise<readonly TemporaryWriter[]>; softLockupAt: () => Promise<number | undefined>; hangSettings: () => string | undefined; projectCheckouts?: () => Promise<readonly CheckoutAlert[]> }>;

/** What the pool keeps of the host's alerts between passes. */
export type HostAlertState = { at: number | null; reading: HostReading; alerts: readonly HostAlert[]; since: Map<string, number>; misses: Map<string, number>; pending: Promise<void> | null; tmpHistory: TemporaryHistory };

/** What the host's reads answer now; a test changes it between passes. */
export type HostFixture = { tmp: number; writers: readonly TemporaryWriter[]; writersSince: number[]; lockup: number | undefined; hang: string | undefined; failing: Set<string>; hanging: Set<string>; gate: Promise<void> | null; asked: number; serves: readonly ServeCheck[]; checkouts: readonly { id: string; sentence: string }[] };

/** What the test watching a host may give: the host's answers, and whether the pool has host reads and which unit prefix. */
export type WatchedOptions = Partial<HostFixture> & { withReads?: boolean; withoutUnitPrefix?: boolean };

/** A read of the fake host that answers `answer`, or waits for it. */
export type HostAnswer<T> = () => T;

/** A pool that can list its host alerts, by its id and sentence. */
export type PoolWithAlerts = { hostAlerts: () => readonly { id: string }[] };

/** Clears a host alert state once a read of the host is over. */
export type ClearAction = () => void;
