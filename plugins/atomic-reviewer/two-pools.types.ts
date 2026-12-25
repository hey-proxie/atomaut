import type { Seams } from "./port/port-context.types.ts";
import type { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";

/** A clock the test moves: the time in milliseconds. */
export type ClockTime = { now: number };

/** The options of the fake GitHub: whether a second pull request is held by the rival. */
export type GithubOptions = { rival?: boolean };

/** A commit status the fake GitHub holds, with the reads it still hides after its write. */
export type GithubStatus = { id: number; sha: string; context: string; created_at: string; description: string; hiddenReads?: number };

/** The options of a lagging pool: how many reads after each write do not show the status. */
export type LaggingPoolOptions = { hideForReads: number };

/** The options of a refused pool: whether a second instance is in sight. */
export type RefusedPoolOptions = { rival: boolean };

/** Puts back the stderr a log capture replaced. */
export type RestoreLog = () => void;

/** The options of a two-pools port: the session, herdr, the code host and the board's collaborators, with the seams the port takes. */
export type TwoPoolsPortOptions = Seams & Readonly<{ session: string; run: (arguments_: string[]) => string; codeHost: ReturnType<typeof createFakeCodeHost>; clones: Record<string, string>; instance: string; seen?: Map<string, number>; heads?: Map<string, string> }>;
