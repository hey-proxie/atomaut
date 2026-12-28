import type { PoolContext } from "../pool/pool-context.types.ts";
import type { TrialMemory } from "./memory.ts";

/** One run of `fleet trial <arguments>`: what it printed, or the error it threw. */
export type FleetTrial = (trialArguments: readonly string[]) => Promise<string>;

/** What a run of the client that did not exit 0 left. */
export type FailedRun = Readonly<{ error: Error; stdout: string; stderr: string; program: string; timeoutMs: number; subcommand: string | undefined }>;

/** A run that waits for fleet boxes: its ticket, and the client's arguments that name the boxes. */
export type BoxWaiter = Readonly<{ key: string; want: readonly string[] }>;

/** A run that may wait for boxes. */
export type MaybeWaiting = Readonly<{ want: readonly string[] | undefined }>;

/** A question for the holder of an idle trial box, as far as the board uses it. */
export type Ask = Readonly<{ id: string; holder: string; text: string }>;

/** What `trial wait` answered: the questions nobody was told yet, how many were left out as unusable, and why the fleet could not be read, or null. */
export type WaitAnswer = Readonly<{ asks: readonly Ask[]; skipped: number; unread: string | null }>;

/** A wait the board asked the fleet to record: the boxes it named, when the last call began, and when the fleet last had it for sure. */
export type Registered = Readonly<{ want: string; calledAt: number; liveAt: number }>;

/** A wait the fleet answered for: its ticket, what was recorded of it, and the answer. */
export type Refreshed = Readonly<{ key: string; held: Registered; answer: WaitAnswer }>;

/** One sync: the pool, its board's memory and the time it began. */
export type Sync = Readonly<{ context: PoolContext; memory: TrialMemory; at: number }>;

/** A call that did not go through: what it is said once under, the ticket the line names, and what was thrown. */
export type Failure = Readonly<{ about: string; ticket: string; error: unknown }>;
