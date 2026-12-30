/** What core gives a plugin to do its work, and the two seams its I/O goes through. */
import type { CallOptions } from "../../ticket-mode/outside-calls/outside-client.types.ts";
import type { PickScope } from "../../ticket-mode/settings/index.types.ts";
import type { RowsHelpers } from "../contracts/code-host-rows/record-shapes.types.ts";
import type { CodeHostPolicy } from "./code-host-policy.types.ts";
import type { DeclaredProject, HostPlaceReading, PluginRepairs } from "./doctor.types.ts";
import type { MessagingHelpers } from "./messaging.types.ts";
import type { PublishingHelpers } from "./publishing.types.ts";
import type { ReviewerHelpers } from "./reviewer.types.ts";

/**
 * What running a program may be asked: `inherit` gives it this process's terminal, `timeoutMs` bounds it, `env` is laid over this process's environment for that one run, and `withoutEnv` names the
 * variables taken OFF it first (the git variables a hook sets, which would aim a program started from a worktree at the wrong repository).
 * `killSignal` is what a program that runs past `timeoutMs` is stopped with (SIGTERM unless a plugin asks for SIGKILL, for a program that has hung), and `maxBuffer` the most it may print.
 * `cwd` is the directory it runs in, and `input` the text written to its standard input (A11-160: a comment body that must not travel in an argument list). `countedByCaller` says the run is an attempt of a call
 * the board's outside client ({@link PluginDependencies.outside}) makes and counts once, so core's `exec` does not count it in the call figure again (A11-436). `signal` stops the program when it aborts,
 * for a caller that waits on a program and may itself end first (HEY-69).
 */
export type ExecOptions = Readonly<{ inherit?: boolean; timeoutMs?: number; env?: Readonly<Record<string, string>>; withoutEnv?: readonly string[]; killSignal?: "SIGKILL"; maxBuffer?: number; cwd?: string; input?: string;
  countedByCaller?: boolean; signal?: AbortSignal }>;

/**
 * What running a program answered: its exit status (null when it could not start or was stopped), and what it printed. `spawnError` is the reason it could not start or was cut (`spawnSync gh ETIMEDOUT`), which is also in
 * `stderr` where nothing else was printed; `signal` is the signal that stopped it, and absent from a result no signal stopped.
 */
export type ExecResult = Readonly<{ status: number | null; stdout: string; stderr: string; signal?: string; spawnError?: string }>;

/**
 * What a plugin is given by core to do its work: every runtime helper reaches it here, because it imports core's types only. `fetch` and `exec` are the two seams a plugin's I/O goes
 * through (a test injects each); `readFile` and `mode` read a file's text and permission bits (null when it cannot be read); `pick` is the board's `tickets.pick` scope, which a tracker
 * lists by, and which is a board setting and not one of the tracker block's. Sibling tickets add helpers as they move code.
 */
export type PluginDependencies = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  stateDir: string;
  log: (line: string) => void;
  fetch: typeof fetch;
  /** A `fetch` that opens a connection for each call and closes it after, so no call reuses a socket the far end closed while it sat idle (A11-359). The board's deps give one; a plugin that makes calls the board's loop waits on uses it in place of `fetch` where it is there. */
  freshFetch?: typeof fetch;
  /**
   * The board's one client for outside calls (A11-436), bound to the plugin's service: it runs `attempt` with a signal cut at the service's time, tries it again when the one rule (`failureKindOf`) says another
   * try can get past the failure, refuses at once while the service's breaker is open, and counts the call once in the board's call figure. The loader gives it to a tracker, whose calls are the `linear` figure, and to a code host, whose
   * `gh` calls are the `github` figure. A plugin with none makes each call once.
   */
  outside?: ServiceCall;
  /** True in the board's own process only (A11-359): a tracker plugin keeps the rate of its failed calls in the state folder for doctor, which a short-lived process (`pr:open` in a worker's pane) must not overwrite with its own few calls. */
  recordCalls?: boolean;
  /**
   * Runs `file` with `args`. `inherit` gives it this process's terminal, for a program that prompts (`security add-generic-password -w`). `timeoutMs` bounds the run (ten minutes
   * when absent); a program that cannot start answers no status and the reason in its stderr.
   */
  exec: (file: string, commandArguments: readonly string[], options?: ExecOptions) => ExecResult;
  /** {@link PluginDependencies.exec} for a caller that must not hold this process still while the program runs (a listener that answers a chairman while a GitHub call is out). A program that cannot start answers as `exec` does. */
  execAsync: (file: string, commandArguments: readonly string[], options?: ExecOptions) => Promise<ExecResult>;
  readFile: (path: string) => string;
  mode: (path: string) => number | null;
  /** GETs `/` of a host and port (an exposure's doctor check asks whether a served port answers): the status, or null when nothing answered. A fake answers null. */
  probe: (request: ProbeRequest) => Promise<number | null>;
  pick: PickScope;
  /** The board's `tickets.dependencyEpic` (HEY-8), which a tracker's doctor rows check: the epic's key, or absent when it is unset. A board setting, not one of the tracker block's. */
  dependencyEpic?: string;
  /**
   * The project's declaration as it reads now (HEY-8), which a code host's doctor rows check against the code host, or null where it cannot be read (doctor's own row says why). Read on each call, so a
   * repair's write is seen. Given only by `atomaut doctor` on a host that declares a project: absent, a code host checks nothing of it.
   */
  declaredProject?: () => Promise<DeclaredProject | null>;
  /** The host's checkouts by repository name (`host.json`'s `clones`), which a code host asks the remote of. Empty on a host that names none. */
  clones: Readonly<Record<string, string>>;
  /** What core decides about what a code host reports (A11-160). */
  policy: CodeHostPolicy;
  /** What a messaging plugin needs of core (A11-162). */
  messaging: MessagingHelpers;
  /** What a publisher plugin needs of core (A11-161). */
  publishing: PublishingHelpers;
  /** What a reviewer plugin needs of core (A11-161). */
  reviewing: ReviewerHelpers;
  /** What a code host's `rows` need of core (A11-160): the project's vocabulary and board, asked when an operation needs them, so a host with no project builds a code host that has not been asked for a row. */
  rows: () => RowsHelpers;
  /** Where the machine keeps what a code host's wrapper is rendered from (A11-160), asked only by the code host's doctor rows. */
  place: () => Promise<HostPlaceReading>;
  /**
   * What a doctor row's repair runs with (A11-500), given only where repairs run: `atomaut doctor` and the update. Absent (the board's page, a test that names none), a plugin's rows carry no repair to run, only one
   * that names an escalation item.
   */
  repairs?: PluginRepairs;
}>;

/** What a plugin asks `probe` to GET: `/` of `host:port`, over TLS when `tls`, naming `servername` in the handshake and `hostHeader` in the request when they are given, within `timeoutMs`. */
export type ProbeRequest = Readonly<{ host: string; port: number; tls: boolean; servername?: string; hostHeader?: string; timeoutMs: number }>;

/** One call through the outside client to the plugin's own service: see {@link PluginDependencies.outside}. */
export type ServiceCall = <T>(attempt: (signal: AbortSignal) => Promise<T>, options?: CallOptions<T>) => Promise<T>;
