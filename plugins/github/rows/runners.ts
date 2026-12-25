import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows.ts";
import type { AnsweringRun, AsyncRowsRun, RunnerRequest } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { PluginDeps } from "../../../src/plugins/manifest.types.ts";
import type { ExecOptions } from "../../../src/plugins/manifest.types.ts";
import { failureOf, printedByGh } from "./gate/gate-runner.ts";

/** Each runner goes through `deps.exec` or `deps.execAsync`, so a test injects the answer and core's real seams are the ones that spawn. */
type Seams = Pick<PluginDeps, "exec" | "execAsync" | "log" | "env">;

/**
 * The variables a hook sets (`GIT_DIR`, `GIT_WORK_TREE`, ...), which would aim a `gh` started from a worktree at the wrong repository.
 * @param env the process's variables, which a hook may set
 */
const gitVariablesOf = (env: Readonly<Record<string, string | undefined>>): string[] => Object.keys(env).filter((name) => name.startsWith("GIT_"));

/**
 * Runs `gh` as the process's own account with what `request` asks, and answers its text. THROWS as {@link failureOf} says; what `gh` printed on stderr goes through to this process's own unless `echo` is false. A `guard` in the request refuses an argument list before it is run: core's leak guard and the chairman's read-only allowlist are such guards.
 * @param deps the seams the runner spawns through
 * @param request what `gh` is asked to do, and the policy it runs under
 */
export function runnerWith(deps: Seams, request: RunnerRequest = {}): RowsRun {
  return (args) => {
    request.guard?.(args);
    const result = deps.exec("gh", args, execOptionsOf(deps, request));
    if (request.echo !== false && printedByGh(result)) deps.log(result.stderr.replace(/\n$/, ""));
    if (result.status === 0) return result.stdout;
    throw failureOf(args, result);
  };
}

/**
 * What the request asks of `deps.exec`, and nothing it does not ask: a bound, a buffer and a directory only when they are named.
 * @param deps the seams, whose environment holds the variables a hook sets
 * @param request the caller's request
 */
function execOptionsOf(deps: Seams, request: RunnerRequest): ExecOptions {
  const withoutEnv = request.withoutGitEnv === true ? gitVariablesOf(deps.env) : [];
  return {
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(request.maxBuffer === undefined ? {} : { maxBuffer: request.maxBuffer }),
    ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
    ...(request.env === undefined ? {} : { env: request.env }),
    ...(request.inherit === true ? { inherit: true } : {}),
    ...(withoutEnv.length === 0 ? {} : { withoutEnv }),
  };
}

/**
 * {@link runnerWith}, answered as a promise: a refusal rejects with the same error. The guard throws before anything is started, as a rejection. It is for a caller that must not hold the process still, such as the chairman's listener.
 * @param deps the seams the runner spawns through
 * @param request the caller's request
 */
export function asyncRunnerWith(deps: Seams, request: RunnerRequest = {}): AsyncRowsRun {
  return async (args) => {
    request.guard?.(args);
    const result = await deps.execAsync("gh", args, execOptionsOf(deps, request));
    if (request.echo !== false && printedByGh(result)) deps.log(result.stderr.replace(/\n$/, ""));
    if (result.status === 0) return result.stdout;
    throw failureOf(args, result);
  };
}

/**
 * Runs `gh` and answers how it ended, never throwing: the status (`null` when it could not start or was cut), what it printed, and the spawn error where there was one. `options.input` is written to its standard input. It is for a caller that reads the status line of a `gh api -i` answer itself.
 * @param deps the seams the runner spawns through
 * @param request the caller's request
 */
export function answeringRunnerWith(deps: Seams, request: RunnerRequest = {}): AnsweringRun {
  return (args, options = {}) => {
    request.guard?.(args);
    const result = deps.exec("gh", args, { ...execOptionsOf(deps, request), ...(options.input === undefined ? {} : { input: options.input }) });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, ...(result.spawnError === undefined ? {} : { error: result.spawnError }) };
  };
}
