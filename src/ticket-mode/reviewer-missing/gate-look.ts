// @ts-check
/**
 * Whether the reviewer's gate loads now (HEY-66). The board keeps the first answer for the life of its process (`loadReviewerGate`), so only a new process can tell: a child of this Node, which the board waits for without holding its loop.
 */
import { realExecAsync } from "../../plugins/active.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import type { ChildAnswer, GateLook } from "./missing.types.ts";

/** The program the child runs: it loads the gate and prints `{ refusal }` as JSON on its last line. */
const GATE_PROGRAM = `import(${JSON.stringify(new URL("../reviewer-port/reviewer-port.ts", import.meta.url).href)})`
  + ".then(async (port) => { await port.loadReviewerGate(); process.stdout.write(`\\n${JSON.stringify({ refusal: port.reviewerRefusal() })}\\n`); });";

/** How long the child may run. */
export const GATE_LOOK_MS = 60_000;

/**
 * Loads the gate in a child of this Node, with this process's environment, so it reads the host file the board reads. Never throws.
 * @param execAsync runs a file with arguments and a timeout, and answers what it printed
 */
export async function lookAtGate(execAsync: typeof realExecAsync = realExecAsync): Promise<GateLook> {
  return gateLookOf(await execAsync(process.execPath, ["--input-type=module", "-e", GATE_PROGRAM], { timeoutMs: GATE_LOOK_MS }));
}

/**
 * What the child answered, or why it gave no answer. PURE.
 * @param answer what the child exited with and printed
 */
export function gateLookOf(answer: ExecResult): GateLook {
  const { status, stdout, stderr, spawnError = stderr } = answer;
  const refusal = status === 0 ? refusalOn(stdout.trimEnd().split("\n").at(-1) ?? "") : undefined;
  if (refusal !== undefined) return { refusal };
  const said = spawnError.split("\n").find((line) => line.trim() !== "");
  return { failure: said ?? `the child exited ${status} and printed no answer` };
}

/** The refusal the child's last line `line` holds, or undefined when the line is no answer. PURE. */
function refusalOn(line: string) {
  try {
    return refusalIn(JSON.parse(line) as ChildAnswer | null);
  } catch {
    return undefined;
  }
}

/** The refusal `answer` holds, or undefined when it holds none of the right type. PURE. */
function refusalIn(answer: ChildAnswer | null) {
  const refusal = answer?.refusal;
  return refusal === null || typeof refusal === "string" ? refusal : undefined;
}
