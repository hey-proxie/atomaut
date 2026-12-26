// @ts-check
/**
 * The serve check of the exposure runs in a child of this Node, so its `systemctl` and `tailscale` calls, which are synchronous, never hold the board's loop (HEY-38): on a busy host they took up to seconds.
 * The child prints its answer as JSON on its last line, so anything else written to stdout is not read as the answer.
 */
import { defaultServiceDependencies, reapplyServes, runWithin } from "../../../install/service.ts";
import type { ServeCheck } from "../../../install/service.ts";
import type { Run } from "../../../install/service/index.types.ts";
import { realExecAsync } from "../../../plugins/real-seams.ts";
import type { ExecResult } from "../../../plugins/manifest.types.ts";
import type { NotedRun, PrintedAnswer, ServeCheckAnswer } from "./serve-check-child.types.ts";

/** The longest one `systemctl` or `tailscale` call of the check may take. */
export const SERVE_CALL_MS = 5_000;

/** How long the child may run: each of the two services makes at most four calls of {@link SERVE_CALL_MS}. */
export const SERVE_CHECK_CHILD_MS = 60_000;

/** The program the child runs: {@link printServeCheck}, and a failure's message alone on stderr. */
export const SERVE_CHECK_PROGRAM = `import(${JSON.stringify(import.meta.url)}).then((child) => child.printServeCheck())`
  + ".catch((error) => { process.stderr.write(`${error.message}\\n`); process.exitCode = 1; });";

/** Runs the serve check's child, and answers what it printed. */
export const askServeCheckChild = (): Promise<ExecResult> => realExecAsync(process.execPath, ["--input-type=module", "-e", SERVE_CHECK_PROGRAM], { timeoutMs: SERVE_CHECK_CHILD_MS });

/** The child's work: the machine's serve check, printed with whether a signal cut one of its calls. */
export async function printServeCheck(): Promise<void> {
  const calls = notingSignals((file, arguments_) => runWithin(file, arguments_, SERVE_CALL_MS));
  const checks = await reapplyServes({ ...defaultServiceDependencies(), run: calls.run });
  process.stdout.write(`\n${JSON.stringify({ checks, isCut: calls.wasCut() })}\n`);
}

/**
 * `run`, noting whether a signal ended any call made through it.
 * @param run the runner of the check's calls
 */
export function notingSignals(run: Run): NotedRun {
  let isCut = false;
  const noting: Run = (file, arguments_) => {
    const result = run(file, arguments_);
    isCut ||= Boolean(result.signal);
    return result;
  };
  return { run: noting, wasCut: () => isCut };
}

const SERVICES: ReadonlySet<unknown> = new Set(["ui", "terminal"]);
const STATES: ReadonlySet<unknown> = new Set(["present", "reapplied", "foreign", "refused"]);

/**
 * The checks the child made, or why there are none, and whether a signal cut the child or one of its calls. A child that did not exit 0 gives no checks, whatever it printed. A child past its bound carries a signal too, with a
 * `spawnError` that says so: only a signal from outside is a cut. PURE.
 * @param result what the child exited with and printed
 */
export function serveCheckAnswerOf(result: ExecResult): ServeCheckAnswer {
  const printed = result.status === 0 ? printedAnswer(result.stdout) : null;
  if (printed !== null) return printed;
  if (result.signal !== undefined && result.spawnError === undefined) return { failure: `the serve check's child was ended by ${result.signal}`, isCut: true };
  const said = (result.spawnError ?? result.stderr).split("\n").find((line) => line.trim() !== "");
  return { failure: said ?? `the serve check's child exited ${result.status} and gave no checks`, isCut: false };
}

/**
 * What the child printed on its last line, or null when it is not an answer. PURE.
 * @param stdout everything the child printed
 */
function printedAnswer(stdout: string): ServeCheckAnswer | null {
  try {
    const value = JSON.parse(stdout.trimEnd().split("\n").at(-1) ?? "") as PrintedAnswer | null;
    return Array.isArray(value?.checks) && value.checks.every(isServeCheck) ? { checks: value.checks, isCut: value.isCut === true } : null;
  } catch {
    return null;
  }
}

/**
 * Whether `value` is one service's check. PURE.
 * @param value an item of the list the child printed
 */
function isServeCheck(value: unknown): value is ServeCheck {
  const check = value as Partial<ServeCheck> | null;
  return typeof check === "object" && check !== null && SERVICES.has(check.service) && STATES.has(check.state)
    && (check.port === null || typeof check.port === "number") && (check.why === undefined || typeof check.why === "string");
}
