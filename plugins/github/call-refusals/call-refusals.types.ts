import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { CallPool, CallRefusal } from "../../../src/ticket-mode/outside-calls/outside-client.types.ts";

/** What a call is named from: its arguments, and whether it writes. */
export type NamedCall = Readonly<{ arguments_: readonly string[]; isWrite: boolean }>;

/** A `gh` call that was made: its arguments, whether it writes, and the options it ran with. */
export type MadeCall = Readonly<{ arguments_: readonly string[]; isWrite: boolean; options: ExecOptions }>;

/** What describes a failed call is given: the runner the call was made with, and the clock. */
export type Describing = Readonly<{ run: ProbeRunner; now?: () => number }>;

/** A response head as `gh api -i` prints it: its status and its headers, named in lower case. */
export type Response = Readonly<{ status: number; headers: ReadonlyMap<string, string> }>;

/** What runs the call that asks when an allowance returns. */
export type ProbeRunner = (file: string, commandArguments: readonly string[], options?: ExecOptions) => Promise<ExecResult>;

/** A failed call's result, with what GitHub answered. */
export type DescribedResult = ExecResult & Readonly<{ refusal?: CallRefusal }>;

/** What a limit's response head says: when the allowance returns, or null, and whether the allowance has nothing left. */
export type LimitRead = Readonly<{ reset: number | null; isSpent: boolean }>;

/** One question of when an allowance returns: when it was asked, what it answers, and until when that answer stands, in ms since the epoch. */
export type Probe = { at: number; limit: Promise<LimitRead>; until: number };

/** What asks when an allowance returns: the runner, the call that met the limit, its pool, and the clock. */
export type ProbeRequest = Readonly<{ run: ProbeRunner; call: MadeCall; pool: CallPool; now: () => number }>;
