import type { GithubRole } from "../host/host-config.ts";

/**
 * One ledger file as the caller read it, and the role a call of a workspace in it belongs to when it did not act as an app. THE FILE IS WHAT SEPARATES THEM: `plugins/github/wrapper/gh` keeps one ledger per
 * account directory, a workspace on the leads list writes to the leads account's (`managers`) and every other workspace to the workers' (`workers`), and the line itself carries the
 * account's LOGIN, which is a host's own string and names no role. A call with no workspace id is a unit's or a script's and is the `scheduler`'s in either file (`app_role` in `plugins/github/wrapper/gh`).
 * `ATOMAUT_GH_ROLE`, which a caller may set to name another role, is not in the line: such a call reads as the role its workspace says unless it ran as the app.
 */
export type LedgerSource = { role: Extract<GithubRole, "workers" | "managers">, lines: readonly string[] };

/** A failed mint as the wrapper wrote it: the line's time, the reason the minter gave and its exit status (`null` when the line is not in the wrapper's own shape). */
export type MintFailure = { at: string, reason: string, exit: number | null };

/** `calls` the role's own calls in the window; `lastApp` the time of its newest `app:<role>` line in ANY of the text read, `null` when there is none (a trim may have dropped it); `mint` the role's newest failed mint at or after `lastApp` (any one when `lastApp` is `null`), `null` when there is none. */
export type SilentRole = { role: GithubRole, calls: number, lastApp: string | null, mint: MintFailure | null };

/** The tick's readings of the ledger files: each role's calls in the window, the roles that acted as an app in it, each role's newest app line in any text read, and each role's newest failed mint. */
export type Readings = { calls: Map<GithubRole, number>; appInWindow: Set<GithubRole>; lastApp: Map<GithubRole, string>; newestMint: Map<GithubRole, MintFailure>; };

/** The state one ledger line is read into: the role its file belongs to, the window's start, and the readings it updates. */
export type LedgerLineInput = Readings & { line: string; home: GithubRole; since: number; };

/** One call counted into the readings: the role it acts as, the app it names if any, and the readings it counts into. */
export type CountCallInput = { role: GithubRole; app: GithubRole | null; calls: Map<GithubRole, number>; appInWindow: Set<GithubRole>; };

/** The fields a test's hand-made ledger line may set: the workspace, resource, command and caller. */
export type LineOverrides = { workspace?: string; resource?: string; command?: string; caller?: string };

/** Reads a template's text from a path. */
export type TemplateReader = (path: string) => string;

/** A test's ledger files by role: the workers' lines and the leads' lines, each file optional. */
export type LedgerFiles = { workers?: string[]; leads?: string[] };

/** What a test's tick filed into the failure ledger: the ledger's path, the events, and the clock. */
export type FiledTick = { logPath: string; events: unknown; now: number };
