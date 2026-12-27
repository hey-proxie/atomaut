// @ts-check
import { execFile, spawnSync, type ExecFileOptionsWithStringEncoding } from "node:child_process";
import { statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { basename } from "node:path";
import { RUN_ROOT_ENV } from "../test-host/private-temporary.ts";
import { countProgram } from "../ticket-mode/outside-calls/outside-client.ts";
import { blankRepositoryIn, blankRepositoryRefusal } from "./blank-repository.ts";
import type { SignalField } from "./real-seams.types.ts";
import { refuseServiceManager } from "./service-manager-under-tests.ts";
import type { ProbeRequest } from "./manifest.types.ts";
import type { HostPlaceReading } from "./manifest.types.ts";
import type { ExecResult } from "./manifest.types.ts";
import type { ExecOptions } from "./manifest.types.ts";
import type { ElsewhereRun, ExecAsyncOutcome, ExecFailure } from "./real-seams.types.ts";
import { askProgramThread, hasProgramThread } from "./program-thread.ts";

/** How long a program may run when its caller names no limit: a Keychain prompt a person is reading, or a marketplace add, takes minutes. */
const DEFAULT_EXEC_MS = 600_000;

/** The most a program may print: the GitHub CLI's listings are large, and the default of one megabyte would cut a long one off as a failure. */
const EXEC_MAX_BUFFER = 64 * 1024 * 1024;

/** The variable a test sets to `1` to run a `tailscale` on purpose (a shim on `PATH`), under the test runner. */
export const TAILSCALE_OPT_IN_ENV = "A11Y_TESTS_MAY_RUN_TAILSCALE";

/** What a `tailscale` refused under the test runner answers. */
export const TAILSCALE_UNDER_TESTS = `refused: a test never runs the real tailscale (A11-279); inject a stand-in exec, or set ${TAILSCALE_OPT_IN_ENV}=1 on purpose`;

/**
 * The answer of a program that was never started, with the reason.
 * @param why the reason it was not started
 */
const notStarted = (why: string): ExecResult => ({ status: null, stdout: "", stderr: why, spawnError: why });

/** The `signal` of a result, left out when no signal stopped the program (Node answers null, or no key at all, for that). */
const signalFields = (signal: string | null): SignalField => (typeof signal === "string" ? { signal } : {});

/**
 * Runs `file` for real: the program's exit status (null when it could not start, with the reason in stderr) and what it printed. `inherit` gives it this process's terminal, and `env` is
 * laid over this process's environment for the run.
 * @param file the program
 * @param commandArguments its arguments
 * @param options the call's options
 */
export function realExec(file: string, commandArguments: readonly string[], options: ExecOptions = {}): ExecResult {
  refuseBlankRepository(file, commandArguments, options);
  const answer = execOnce(file, commandArguments, options);
  if (options.countedByCaller !== true) countProgram(file, answer);
  return answer;
}

/**
 * Throws, before anything is started, for a `gh` aimed at a blank repository (HEY-149): it would run against the repository of the working directory. Only a blank `GH_REPO` that this call sets in its own `env` counts:
 * an ambient one is `gh`'s "unset", and an explicit `--repo` overrides it.
 * @param file the program
 * @param commandArguments its arguments
 * @param options the call's options
 */
function refuseBlankRepository(file: string, commandArguments: readonly string[], options: ExecOptions): void {
  if (basename(file) !== "gh") return;
  const reason = blankRepositoryIn(commandArguments, options.env);
  if (reason !== null) throw blankRepositoryRefusal(commandArguments, reason);
}

function execOnce(file: string, commandArguments: readonly string[], options: ExecOptions): ExecResult {
  const timeout = options.timeoutMs ?? DEFAULT_EXEC_MS;
  const environment = environmentOf(options);
  const refused = refuseUnderTests(file, environment, commandArguments);
  if (refused !== null) return notStarted(refused);
  const result = spawnSync(file, [...commandArguments], options.inherit === true
    ? { stdio: "inherit", encoding: "utf8", env: environment, cwd: options.cwd }
    : { encoding: "utf8", timeout, env: environment, maxBuffer: options.maxBuffer ?? EXEC_MAX_BUFFER, stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"], ...(options.input === undefined ? {} : { input: options.input }),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }), ...(options.killSignal === undefined ? {} : { killSignal: options.killSignal }) });
  if (result.error !== undefined) return { status: null, stdout: "", stderr: result.error.message, spawnError: result.error.message, ...signalFields(result.signal) };
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", ...signalFields(result.signal) };
}

/**
 * The environment a program runs in: this process's, with `env` laid over it and `withoutEnv` taken out.
 * @param options the call's options, whose `env` and `withoutEnv` are used
 */
function environmentOf(options: ExecOptions): NodeJS.ProcessEnv {
  const environment = { ...process.env, ...options.env };
  const withoutEnvironment = options.withoutEnv ?? [];
  for (const name of withoutEnvironment) delete environment[name];
  return environment;
}

/**
 * Why `file` must not run in an environment of `env`, or null when it may: `tailscale` is refused while the test runner's run root is set (only rstest's globalSetup sets `A11Y_PRIVATE_TMP_RUN`),
 * unless the test opted in. The run root and not the base is the marker, because a base may be set in any shell, where `atomaut doctor` must still read the machine's real serves.
 * The plugin imports only core's types, so it cannot tell this call from a test's stand-in, and the refusal sits here, before anything is spawned.
 *
 * `launchctl` and `systemctl` have a rule of their own, on their arguments (`service-manager-under-tests.ts`, HEY-373).
 * @param file the program to run
 * @param environment the environment it would run in
 * @param commandArguments its arguments
 */
export function refuseUnderTests(file: string, environment: Readonly<Record<string, string | undefined>>, commandArguments: readonly string[] = []): string | null {
  if (basename(file) !== "tailscale") return refuseServiceManager(file, commandArguments, environment);
  const runRoot = environment[RUN_ROOT_ENV];
  const optIn = environment[TAILSCALE_OPT_IN_ENV];
  if (!runRoot || optIn === "1") return null;
  return TAILSCALE_UNDER_TESTS;
}

/**
 * {@link realExec} without holding this process still: the program runs under `execFile`, so the event loop goes on while it does. It answers as `realExec` does and never rejects, except for a `gh` aimed at a blank repository, which rejects with the refusal before anything starts (HEY-149): a program that cannot start answers no status and
 * the reason in `stderr` and `spawnError`; one cut at its bound answers `spawnError` naming `ETIMEDOUT`, and one that printed more than `maxBuffer` names `ENOBUFS`.
 * @param file the program
 * @param commandArguments its arguments
 * @param options the call's options
 */
export async function realExecAsync(file: string, commandArguments: readonly string[], options: ExecOptions = {}): Promise<ExecResult> {
  refuseBlankRepository(file, commandArguments, options);
  const answer = await execAsyncOnce(file, commandArguments, options);
  if (options.countedByCaller !== true) countProgram(file, answer);
  return answer;
}

/**
 * Node kills a child it ran out of patience with or out of room for; a child stopped by a signal from outside has neither a code nor a spawn error.
 * A prompt too long for one argument goes through `input`, on stdin.
 * @param file the program
 * @param commandArguments its arguments
 * @param options the call's options
 */
function execAsyncOnce(file: string, commandArguments: readonly string[], options: ExecOptions): Promise<ExecResult> {
  const environment = environmentOf(options);
  const refused = refuseUnderTests(file, environment, commandArguments);
  if (refused !== null) return Promise.resolve(notStarted(refused));
  if (hasProgramThread()) return execElsewhere({ file, commandArguments, options, environment });
  return new Promise((done) => {
    const child = execFile(file, [...commandArguments], execAsyncOptionsOf(options, environment), (error, stdout, stderr) => done(execAsyncAnswer({ file, error, stdout, stderr })));
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

/**
 * {@link execAsyncOnce} on the program thread: the signal stays here and is passed on as an abort.
 * @param run the program to start
 * @param run.file the program
 * @param run.commandArguments its arguments
 * @param run.options the call's options
 * @param run.environment the environment it runs in
 */
async function execElsewhere({ file, commandArguments, options, environment }: ElsewhereRun): Promise<ExecResult> {
  const { signal, ...passed } = execAsyncOptionsOf(options, environment);
  const request = { file, commandArguments: [...commandArguments], options: { ...passed, env: { ...environment } }, ...(options.input === undefined ? {} : { input: options.input }) };
  const { error, stdout, stderr } = await askProgramThread(request, signal);
  return execAsyncAnswer({ file, error: error === null ? null : Object.assign(new Error(error.message), error), stdout, stderr });
}

function execAsyncOptionsOf(options: ExecOptions, environment: NodeJS.ProcessEnv): ExecFileOptionsWithStringEncoding {
  return { encoding: "utf8", timeout: options.timeoutMs ?? DEFAULT_EXEC_MS, env: environment, maxBuffer: options.maxBuffer ?? EXEC_MAX_BUFFER, ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.killSignal === undefined ? {} : { killSignal: options.killSignal }), ...(options.signal === undefined ? {} : { signal: options.signal }) };
}

function execAsyncAnswer({ file, error, stdout, stderr }: ExecAsyncOutcome): ExecResult {
  if (error === null) return { status: 0, stdout, stderr };
  const failure = error as ExecFailure;
  if (typeof failure.code === "number") return { status: failure.code, stdout, stderr, ...signalFields(failure.signal ?? null) };
  const code = failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "ENOBUFS" : (failure.killed === true ? "ETIMEDOUT" : undefined);
  if (code === undefined && failure.signal !== undefined && failure.signal !== null) return { status: null, stdout, stderr, ...signalFields(failure.signal) };
  const spawnError = code === undefined ? failure.message : `spawn ${file} ${code}`;
  return { status: null, stdout, stderr: spawnError, spawnError, ...signalFields(failure.signal ?? null) };
}

/**
 * A file's permission bits, or null when it cannot be read.
 * @param path the file to read
 */
export function realMode(path: string): number | null {
  try {
    return statSync(path).mode & 0o777;
  } catch {
    return null;
  }
}

/**
 * GETs `/` of `host:port` for real: the status, or null when nothing answered within the time (a refused connection, a failed handshake, a timeout). `servername` and `hostHeader` let a
 * plugin reach a machine by its address and still name it, as a browser does by its name.
 * @param request the probe: the machine and port to GET, and how
 * @param request.host the machine's address
 * @param request.port the port
 * @param request.tls true to GET over TLS
 * @param request.servername the name the TLS handshake sends, when the machine is reached by its address
 * @param request.hostHeader the name sent in the Host header, when there is one
 * @param request.timeoutMs how long to wait for an answer
 */
export function realProbe({ host, port, tls, servername, hostHeader, timeoutMs }: ProbeRequest): Promise<number | null> {
  return new Promise((done) => {
    const options = { host, port, path: "/", method: "GET", timeout: timeoutMs, ...(servername === undefined ? {} : { servername }), ...(hostHeader === undefined ? {} : { headers: { Host: hostHeader } }) };
    const call = (tls ? httpsRequest : httpRequest)(options, (response) => {
      response.resume();
      done(response.statusCode ?? null);
    });
    call.on("timeout", () => call.destroy());
    call.on("error", () => done(null));
    call.end();
  });
}

/** Where this machine's host file says it keeps what a code host's wrapper is rendered from: read when asked, so the host file's reader is imported only by a process that asks (doctor's rows). */
// eslint-disable-next-line unicorn/prefer-await -- realPlace answers a promise now, and an async function would settle a turn later than its callers expect
export const realPlace = (): Promise<HostPlaceReading> => import("./host-place.ts").then(({ readHostPlace }) => readHostPlace())
  // eslint-disable-next-line unicorn/prefer-await -- the same promise chain, kept so the settle time does not change
  .catch((error: unknown): HostPlaceReading => ({ kind: "unreadable", reason: String((error as Error)?.message ?? error).split("\n", 1)[0] }));
