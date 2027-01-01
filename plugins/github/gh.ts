import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { ExecOptions, ExecResult } from "../../src/plugins/manifest/dependencies.types.ts";
import type { ProgramExit } from "../../src/ticket-mode/outside-calls/outside-client.types.ts";
import { counterOf, poolOf } from "./call-refusals/call-names.ts";
import { described, PROBE_TIMEOUT_MS } from "./call-refusals/call-refusals.ts";
import type { DescribedResult } from "./call-refusals/call-refusals.types.ts";
import type { RunnerOptions } from "./gh.types.ts";
import type { AsyncGh, Gh } from "./index.types.ts";
import type { Account, AsyncProgramRunner, Program, ProgramRunner } from "./stack/stack-extension.types.ts";

/** How long one `gh` call may run before it is cut: the same cut the instance has always given one. */
export const GH_TIMEOUT_MS = 30_000;

/**
 * A `gh` call that did not succeed: its arguments, the status it exited with (null when it could not start) and what it printed on stderr and on stdout. `stdout` is kept because a refused call can still
 * answer: `gh api graphql -i` exits non-zero on a rate-limit refusal and prints the headers that say when the pool returns, which `rawResponse` (api-pool.ts) reads off a thrown error's `stdout`, as it did off `execFileSync`'s.
 */
export class GhFailureError extends Error {
  override name = "GhFailureError";
  readonly status: number | null;
  readonly stderr: string;
  readonly stdout: string;
  /** The exit core's one rule classes the failure by (`failureKindOf`): a reset or a 502 is transient, a 404 is GitHub's answer. */
  readonly exit: ProgramExit;
  /**
   * A `gh` that could not start has no command to have failed, so its message is the spawn error itself.
   * @param arguments_ the arguments the call was made with
   * @param result what the call answered: its status, stdout and stderr
   * @param options the error behind this one, when there is one
   */
  constructor(arguments_: readonly string[], result: DescribedResult, options?: ErrorOptions) {
    super(result.status === null ? result.stderr : `Command failed: gh ${arguments_.join(" ")}\n${result.stderr}`, options);
    this.status = result.status;
    this.stderr = result.stderr;
    this.stdout = result.stdout;
    this.exit = { status: result.status, stderr: result.stderr, ...(result.refusal !== undefined && { refusal: result.refusal }) };
  }
}

/**
 * Runs `gh` with `args` as the process's own account, or as the one `env` names (with the variables `withoutEnv` names taken off), and answers its text. THROWS a {@link GhFailureError} when it exits non-zero or cannot start.
 * It goes through `deps.exec` so a test can inject the answer. Readers of this plugin expect it to throw, and the message keeps stderr so a check for `HTTP 404` still finds it.
 * The synchronous runners make each call once, since a retry's wait would hold the process, and nothing on the loop calls them.
 * @param dependencies the plugin's dependencies, of which only `exec` is used
 * @param options the variables the call sets on top of the process's own (none for the process's own account), the timeout, the variables to take off, and where stderr is echoed
 */
export function ghRunner(dependencies: Pick<PluginDependencies, "exec">, options: RunnerOptions = {}): Gh {
  const environment = options.environment ?? {};
  return (arguments_) => {
    const withoutEnvironment = options.withoutEnv?.() ?? [];
    const result = dependencies.exec("gh", arguments_, { timeoutMs: options.timeoutMs ?? GH_TIMEOUT_MS, env: environment, ...(withoutEnvironment.length > 0 && { withoutEnv: withoutEnvironment }) });
    if (options.echo !== undefined && result.stderr !== "") options.echo(result.stderr.replace(/\n$/, ""));
    if (result.status !== 0) throw new GhFailureError(arguments_, result);
    return result.stdout;
  };
}

/**
 * How much later than `gh`'s own cut the client cuts an attempt, in ms: a `gh` that runs past its time is stopped by `exec` and answers no status, a {@link GhFailureError} as it always was, and the client's cut
 * only ends an attempt whose `exec` never answers.
 */
const CLIENT_CUT_GRACE_MS = 1000;

/** The `gh` commands that only read: trying one again cannot repeat anything. */
const READ_COMMANDS = new Set(["pr view", "pr list", "pr checks", "pr diff", "pr status", "run view", "run list", "repo view", "extension list", "auth status", "issue view", "issue list", "workflow list", "workflow view",
  "release view", "release list"]);
const METHOD_FLAGS = new Set(["-X", "--method"]);
const FIELD_FLAGS = new Set(["-f", "-F", "--field", "--raw-field", "--input"]);
const MUTATION = /^query=\s*mutation\b/;

/**
 * {@link ghRunner} over `deps.execAsync`: the same `gh`, the same cut, the same {@link GhFailureError} (as a rejection), and the process is not held still while GitHub answers. The instance's loop reads GitHub only through this runner,
 * and each call goes through the board's outside client ({@link runGh}): a call its breaker refuses rejects with the client's own error, which says GitHub is unavailable.
 * @param dependencies the plugin's dependencies: `execAsync` runs the program, and `outside`, when given, is the board's client
 * @param options the variables the call sets on top of the process's own (none for the process's own account), the timeout, the variables to take off, and where stderr is echoed
 */
export function asyncGhRunner(dependencies: Pick<PluginDependencies, "execAsync" | "outside">, options: RunnerOptions = {}): AsyncGh {
  const environment = options.environment ?? {};
  return async (arguments_) => {
    const withoutEnvironment = options.withoutEnv?.() ?? [];
    const result = await runGh(dependencies, arguments_, { timeoutMs: options.timeoutMs ?? GH_TIMEOUT_MS, env: environment, ...(withoutEnvironment.length > 0 && { withoutEnv: withoutEnvironment }) });
    if (options.echo !== undefined && result.stderr !== "") options.echo(result.stderr.replace(/\n$/, ""));
    if (result.status !== 0) throw new GhFailureError(arguments_, result);
    return result.stdout;
  };
}

/**
 * One `gh` through the board's outside client when core handed one (`deps.outside`): tried again by core's one rule, refused at once while GitHub's breaker is open (the client's `ServiceUnavailableError`, which says
 * GitHub is unavailable), and counted once by the client, so `exec` is told not to count it again. Without a client, `gh` runs once and `exec` counts it. It answers the last attempt's result.
 * Which failures are tried again is core's one rule, read off the program's exit: this only hands it the exit, and a write is made once. Before the call it names the allowance the call spends, so the client
 * can refuse one that is spent, and it adds to a failed result what GitHub answered (`call-refusals/`, HEY-692).
 * @param dependencies the plugin's dependencies: `execAsync` runs the program, and `outside`, when given, is the board's client
 * @param arguments_ the arguments of the `gh` call
 * @param options the call's timeout, environment and variables to take off
 */
function runGh(dependencies: Pick<PluginDependencies, "execAsync" | "outside">, arguments_: readonly string[], options: ExecOptions): Promise<DescribedResult> {
  const { outside, execAsync } = dependencies;
  if (outside === undefined) return execAsync("gh", arguments_, options);
  const isWrite = !isRead(arguments_);
  return outside(async () => described(await execAsync("gh", arguments_, { ...options, countedByCaller: true }), { arguments_, isWrite, options }, { run: execAsync }),
    { exitOf: (result) => result, attemptMs: (options.timeoutMs ?? GH_TIMEOUT_MS) + PROBE_TIMEOUT_MS + CLIENT_CUT_GRACE_MS, once: isWrite, pool: counterOf(poolOf(arguments_), options.env) });
}

/**
 * Whether a `gh` call only reads, so the client may try it again. `gh api` reads with GET, which it sends unless a method is named or a field is given; a GraphQL call reads unless its query is a
 * mutation. Any other command reads only when {@link READ_COMMANDS} names it: a command not named is taken to write, and is made once. PURE.
 * @param arguments_ the arguments of the `gh` call
 */
export function isRead(arguments_: readonly string[]): boolean {
  if (arguments_[0] === "search") return true;
  if (arguments_[0] !== "api") return READ_COMMANDS.has(arguments_.slice(0, 2).join(" "));
  if (arguments_.includes("graphql")) return arguments_.every((argument) => !MUTATION.test(argument));
  const method = arguments_.find((_, at) => at > 0 && METHOD_FLAGS.has(arguments_[at - 1]));
  if (method !== undefined) return method.toUpperCase() === "GET";
  return arguments_.every((argument) => !FIELD_FLAGS.has(argument));
}

/**
 * Runs `gh` as `account`: its status and its output, never a throw. The extension's ensure and check read the status and output this way. A call that did not succeed has no output and says why: what `gh`
 * printed on stderr, else the command that failed (`Command failed: gh extension list`), so the reason a caller quotes is never empty.
 * @param dependencies the plugin's dependencies, of which only `exec` is used
 * @param account the account the calls act as, by its config directory when it names one
 */
export function accountRunner(dependencies: Pick<PluginDependencies, "exec">, account: Account): ProgramRunner {
  return (arguments_): Program => programOf(arguments_, dependencies.exec("gh", arguments_, accountOptions(account)));
}

/**
 * {@link accountRunner} without holding the process still: the instance's doctor rows ask GitHub through it. It runs `gh` directly, not through the board's outside client: a doctor row says what `gh`
 * answers now, which a breaker the loop opened would hide behind "unavailable" (and doctor's own failures would open it for the loop), and `exec` counts the call.
 * @param dependencies the plugin's dependencies: `execAsync` runs the program
 * @param account the account the calls act as, by its config directory when it names one
 */
export function asyncAccountRunner(dependencies: Pick<PluginDependencies, "execAsync">, account: Account): AsyncProgramRunner {
  return async (arguments_): Promise<Program> => programOf(arguments_, await dependencies.execAsync("gh", arguments_, accountOptions(account)));
}

const accountOptions = (account: Account): ExecOptions => ({ timeoutMs: GH_TIMEOUT_MS, env: account.GH_CONFIG_DIR === undefined ? {} : { GH_CONFIG_DIR: account.GH_CONFIG_DIR } });

/**
 * What an account's runner answers of a program's result: a good call's output, or a failed one's status and the reason.
 * @param arguments_ the arguments of the `gh` call
 * @param result what the call answered: its status, stdout and stderr
 */
function programOf(arguments_: readonly string[], result: ExecResult): Program {
  if (result.status === 0) return { status: 0, stdout: result.stdout, stderr: "" };
  return { status: result.status, stdout: "", stderr: result.stderr || `Command failed: gh ${arguments_.join(" ")}` };
}
