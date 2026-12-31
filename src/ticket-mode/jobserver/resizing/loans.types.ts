import type { HostSample, Sample } from "../../host-pressure/sample.types.ts";
import type { Ledger } from "../index.types.ts";

/**
 * What the lending rule has seen of a lease (HEY-616): the window under way began at `since` and has seen at most `most`; `used` is the most of the window that last said what is lent.
 */
export type LoanSeen = Readonly<{ since: number; most: number; used?: number }>;

/** The host as read, the leases on it, the cores the live runs hold, the time, and where the board's log goes. */
export type LoansSeen = Readonly<{ sample: Sample; ledger: Ledger; runCores: number; now: number; log: (line: string) => void }>;

/** What one lease is looked at with, on a host that can be read: `free` are the cores of the loans that nobody has. */
export type LoanLook = Readonly<{ sample: HostSample; now: number; free: number }>;

/** A lease that has `lent` cores of the `of` it holds, and the most it `used`, once a window has said what that is. */
export type LentLine = Readonly<{ name: string; unit: string | null; service?: string; lent: number; of: number; used?: number }>;
