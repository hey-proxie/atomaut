import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What a pane shows of the login: only `login-expired` is told apart. */
export type PaneLoginState = "login-expired";

/**
 * What the board can tell of the login from `claude auth status --json`: `ok`, with the method it is by and when it runs out (absent for a token that does not); `expired`, with why; or `unknown`, because the text cannot be
 * read. `unknown` is not `expired`: a read that fails is not proof the login is gone, and holding the board on a flaky command would be a new outage.
 */
export type LoginRead = Readonly<{ state: "ok"; authMethod?: string; expiresAt?: number }> | Readonly<{ state: "expired"; why: string }> | Readonly<{ state: "unknown"; why: string }>;

/** The fields of `claude auth status --json` the board reads, and no others. */
export type Status = Readonly<{ loggedIn: boolean; authMethod?: unknown; loginExpiresAt?: unknown }>;

/** The hold on starts the host's expired login puts on the queue. */
export type LoginHold = NonNullable<Queue["claudeLogin"]>;

/** When a held run is queued again, `at`, and the Claude session its agent had (`session`), when the pool learned it. */
export type LoginResume = Readonly<{ at: number; session?: string }>;

/**
 * The machine's reads of the login, injected into the pool (`deps.claudeLoginReads`): `host` is the name the sentence uses, `status()` the text `claude auth status --json` printed (free and local), and `probe()` whether one call
 * to the model succeeds, which the status cannot say. Neither logs what it read. Absent in every test that does not give one: the pool then reads no login.
 */
export type ClaudeLoginReads = Readonly<{ host: string; status: () => Promise<string>; probe: () => Promise<boolean> }>;

/** A host file reply that says whether the login works: the `loggedIn` field, when it has one. */
export type LoggedInShape = { loggedIn?: unknown };

/** The fields of a failed command that say why it failed: its exit code, and whether it was killed. */
export type ExecErrorFields = { code?: unknown; killed?: boolean };

/** What a `claude` command printed, and why it failed when it did. */
export type ClaudeRun = { stdout: string; failed: string | null };
