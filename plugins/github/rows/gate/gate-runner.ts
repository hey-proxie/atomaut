import type { BatchAnswer, GateRunOptions } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ExecResult, PluginDependencies } from "../../../../src/plugins/manifest/dependencies.types.ts";
import { GhFailureError } from "../../gh.ts";
import type { BatchWorkerResult, GateRunner, GhTogetherOptions } from "./gate-runner.types.ts";

/** The most one `gh` call may print before it is refused: 32 MiB, as the gate has always allowed. */
const GATE_MAX_BUFFER = 32 * 1024 * 1024;

/** `ETIMEDOUT`, `ENOENT`, `ENOBUFS`: the code `execFileSync` put on the error of a program that was cut or could not start. */
const SPAWN_CODE = /\b(E[A-Z]+)\b/;

/**
 * Whether `stderr` is gh's own: not the spawn error `realExec` puts there when a program was cut or could not start.
 * @param result the answer of one `gh` call
 */
export const isPrintedByGh = (result: ExecResult): boolean => result.spawnError === undefined && result.stderr !== "";

/**
 * `gh`, run to completion or cut at `timeoutMs` and killed with SIGKILL (a `gh` that has hung is not one that answers a polite request). A call that does not succeed throws {@link failureOf}. What gh prints on stderr
 * goes through to this process's own unless the call is `capture`d (a read whose refusal is an answer the caller handles), as `execFileSync` let it through.
 * It runs through `dependencies.exec`, so a test injects the answer; core's `realExec` is the one that spawns.
 * @param dependencies the plugin's `exec` and `log`
 * @param options the bounds of each call, and whether its refusal is captured
 * @param options.timeoutMs the most a call may run, in milliseconds
 * @param options.capture true when a refusal is an answer the caller handles, so gh's stderr is not logged
 */
export function gateRunner(dependencies: Pick<PluginDependencies, "exec" | "log">, { timeoutMs, capture }: GateRunOptions): GateRunner {
  return (commandArguments, repository) => {
    if (repository === "") throw blankRepositoryInGate(commandArguments);
    const result = dependencies.exec("gh", commandArguments, { timeoutMs, killSignal: "SIGKILL", maxBuffer: GATE_MAX_BUFFER, ...(repository !== undefined && { env: { GH_REPO: repository } }) });
    if (!capture && isPrintedByGh(result)) dependencies.log(result.stderr.replace(/\n$/, ""));
    if (result.status === 0) return result.stdout;
    throw failureOf(commandArguments, result);
  };
}

/**
 * What `execFileSync` threw for a `gh` that did not succeed. One that EXITED is a {@link GhFailureError} (the status, stderr and stdout, and a message that holds the command and what gh printed). One that was CUT or could
 * not start has the spawn error for its message and no stderr of its own (`refusalOf` then names the signal that stopped it), and carries `code` (`ETIMEDOUT` for a call that hit the bound, which is a refusal every
 * reader already turns into `null` for ITS lane) and `signal`. One stopped by a signal with no spawn error (an out-of-memory kill) says which command failed.
 * @param commandArguments the arguments of the `gh` call
 * @param result how the call ended: its status, its output and any spawn error
 */
export function failureOf(commandArguments: readonly string[], result: ExecResult): GhFailureError {
  if (result.status !== null) return new GhFailureError(commandArguments, result);
  if (result.spawnError === undefined) return Object.assign(new GhFailureError(commandArguments, { ...result, status: 1 }), { status: null, signal: result.signal });
  const code = SPAWN_CODE.exec(result.spawnError)?.[1];
  return Object.assign(new GhFailureError(commandArguments, { ...result, stderr: result.spawnError }), { stderr: "", signal: result.signal, ...(code !== undefined && { code }) });
}

/**
 * The `node` one batch runs: each call through ASYNC `execFile` so they wait together, answers printed as one JSON list in the order asked. `GH_REPO` aims a call exactly as the single runner does, so the
 * census (preloaded through `NODE_OPTIONS`) still counts each `gh` by repository.
 *
 * THE FIRST LINE NAMES THE SCRIPT. The wrapper records the calling process's command line cut at 160 characters, and a `node -e <code>` has nothing in it that is a file, so 12% of the ledger's calls read
 * `/usr/bin/node` and belonged to no one. The comment is what the ledger's script-name pattern finds.
 * @param maxBuffer the most one call may print, in bytes
 */
const batchWorker = (maxBuffer: number): string => `/* work-gate.ts runBatch */
const { execFile } = require("node:child_process");
const one = ({ args, repo }) => new Promise((done) => execFile("gh", args,
  { encoding: "utf8", maxBuffer: ${maxBuffer}, timeout: Number(process.argv[2]), killSignal: "SIGKILL",
    env: repo === undefined ? process.env : { ...process.env, GH_REPO: repo } },
  (error, stdout, stderr) => done(error === null ? { stdout }
    : { failed: true, stdout, stderr, status: typeof error.code === "number" ? error.code : null,
        code: error.killed ? "ETIMEDOUT" : typeof error.code === "string" ? error.code : undefined })));
Promise.all(JSON.parse(process.argv[1]).map(one)).then((answers) => process.stdout.write(JSON.stringify(answers)));
`;

/**
 * `gh` CALLS ASKED TOGETHER WAIT TOGETHER. ONE synchronous spawn of a `node` that starts the calls at once costs the slowest of them instead of their sum. EACH CALL IS CUT AT `callMs`: a cut call
 * answers as a refused one (`failed`, `status: null`, `code: "ETIMEDOUT"`), so every caller's fail-open verdict stands and the other calls' answers are intact. The worker's own wait is `graceMs` longer, so it
 * reports the call it cut before it is killed; if it is killed anyway, this THROWS and the caller runs its calls one by one.
 * It runs through `dependencies.exec` too, so a test injects the answer.
 * @param dependencies the plugin's `exec` and `log`
 * @param options the calls and the bounds they run under
 * @param options.calls the calls to start together, each with its repository
 * @param options.env the environment the worker runs in
 * @param options.callMs the most one call may run, in milliseconds
 * @param options.graceMs how much longer the worker may wait than one call, so it reports a cut call
 * @param options.maxBuffer the most the worker may print, in bytes
 */
export function runGhTogether(dependencies: Pick<PluginDependencies, "exec" | "log">, { calls, env, callMs, graceMs, maxBuffer }: GhTogetherOptions): BatchAnswer[] {
  const blank = calls.find((call) => call.repo === "");
  if (blank !== undefined) throw blankRepositoryInGate(blank.args);
  const result = dependencies.exec(process.execPath, ["-e", batchWorker(maxBuffer), JSON.stringify(calls), String(callMs)], { timeoutMs: callMs + graceMs, killSignal: "SIGKILL", maxBuffer, env: definedOnly(env) });
  if (result.stderr !== "" && result.spawnError === undefined) dependencies.log(result.stderr.replace(/\n$/, ""));
  if (result.status !== 0) throw batchFailure(calls.length, result);
  return JSON.parse(result.stdout);
}

/**
 * The refusal for a call aimed at `GH_REPO=""` (HEY-149): `gh` reads it as no repository and uses the working directory's. It is written here, with no import, because the plugin imports core's types only; core's `realExec`
 * refuses the same for `--repo ""` (`src/plugins/programs/blank-repository.ts`), and the gate aims with `GH_REPO`, which `realExec` would see only through `options.env`.
 * @param commandArguments the refused call's arguments
 */
const blankRepositoryInGate = (commandArguments: readonly string[]): Error => new Error(`gh ${commandArguments.join(" ")}: REFUSED: GH_REPO is set to an empty repository: a blank repository would aim gh at the repository of the working directory (a ticket-only host declares no tracker or code repository)`);

/** The error for a batch of `count` calls whose worker ended with a status other than 0, as its `result` says: why it did not finish, and its spawn `code` when it had one. */
function batchFailure(count: number, result: BatchWorkerResult): Error {
  const reason = result.spawnError ?? (result.stderr.trim().split("\n", 1)[0] || `status ${result.status}`);
  const code = SPAWN_CODE.exec(result.spawnError ?? "")?.[1];
  return Object.assign(new Error(`the batch of ${count} gh calls did not finish: ${reason}`), code === undefined ? {} : { code });
}

/**
 * The variables an environment holds, without the ones set to nothing: `ExecOptions.env` is laid over this process's and takes text only.
 * @param environment the environment to filter
 */
function definedOnly(environment: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined));
}
