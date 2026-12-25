// @ts-check
import type { Check } from "../../install/doctor/rows/check-row.types.ts";
import type { DoctorLine } from "./observe.ts";
import type { ExecResult } from "../../plugins/manifest.types.ts";

/**
 * A check as the child prints it: its name, whether it is ok and what it says, with whether it is only a warning and the command that fixes it: `name`, `ok`, `detail`, `warning`, `fix` and, of a row that looks back over time, `at`. PURE.
 * @param given the check, as the doctor made it
 * @param given.name the check's name
 * @param given.ok whether the check passed
 * @param given.detail what the check says
 * @param given.warning whether the check is only a warning, when it is
 * @param given.fix the command that fixes the check, when it has one
 * @param given.at when a row that looks back over time was read, when it has one
 */
export const doctorLineOf = ({ name, ok, detail, warning, fix, at }: Check): DoctorLine => ({ name, ok, detail, ...(warning === true ? { warning } : {}), fix, ...(at === undefined ? {} : { at }) });

/**
 * The program the child runs: `diagnose` with its real deps, as `atomaut doctor` runs it, each check made a line by {@link doctorLineOf}, printed as one line of JSON. The checks spawn synchronously, which on the board's own thread would hold its loop for seconds at a time, so they run in a child.
 * The child prints its lines as JSON on its last line, so anything else a check writes to stdout is not read as the answer.
 */
export const DOCTOR_PROGRAM = `Promise.all([import(${JSON.stringify(new URL("../../install/doctor/diagnose.ts", import.meta.url).href)}), import(${JSON.stringify(new URL("../../install/doctor/machine-dependencies.ts", import.meta.url).href)}), import(${JSON.stringify(import.meta.url)})])`
  + ".then(([doctor, machine, lines]) => doctor.diagnose(machine.defaultDoctorDependencies()).then((checks) => checks.map(lines.doctorLineOf)))"
  + ".then((lines) => process.stdout.write(`\\n${JSON.stringify(lines)}\\n`));";

/** How long the child may run: the doctor gives `claude mcp list` a minute and each mint thirty seconds. */
export const DOCTOR_MS = 5 * 60_000;

/**
 * Whether `value` is a line: its name, ok and detail, and a warning and a fix only of their own types when it has them. PURE.
 * @param value the value read from the child's last line
 */
const isLine = (value: unknown): value is DoctorLine => {
  const line = value as Partial<DoctorLine> | null;
  return typeof line === "object" && line !== null && typeof line.name === "string" && typeof line.ok === "boolean" && typeof line.detail === "string"
    && (line.warning === undefined || line.warning === true) && (line.fix === undefined || line.fix === null || typeof line.fix === "string") && (line.at === undefined || typeof line.at === "number");
};

/**
 * The lines of this host's doctor, from a child run with `execAsync`, which the board waits for. Never throws: a child that fails answers its reason.
 * @param execAsync runs a file with arguments and a timeout, and answers what it printed
 */
export async function hostDoctorLines(execAsync: (file: string, args: readonly string[], options: { timeoutMs: number }) => Promise<ExecResult>): Promise<ReturnType<typeof doctorLinesOf>> {
  return doctorLinesOf(await execAsync(process.execPath, ["--input-type=module", "-e", DOCTOR_PROGRAM], { timeoutMs: DOCTOR_MS }));
}

/**
 * The lines the child printed on its last line, when it exited cleanly and they are JSON of lines. Not JSON gives undefined: the reason is said by {@link doctorLinesOf} with the child's own. PURE.
 * @param answer what the child exited with
 * @param last the last line the child printed
 */
const cleanLinesOf = (answer: ExecResult, last: string): readonly DoctorLine[] | undefined => {
  try {
    const lines: unknown = JSON.parse(last);
    return answer.status === 0 && Array.isArray(lines) && lines.every(isLine) ? lines : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The doctor's lines from what the child answered, or the reason there are none. PURE.
 * @param answer what the child exited with and printed
 */
export function doctorLinesOf(answer: ExecResult): Readonly<{ lines: readonly DoctorLine[] }> | Readonly<{ failure: string }> {
  const lines = cleanLinesOf(answer, answer.stdout.trimEnd().split("\n").at(-1) ?? "");
  if (lines !== undefined) return { lines };
  const said = (answer.spawnError ?? answer.stderr).split("\n").find((line) => line.trim() !== "");
  return { failure: said ?? `the doctor's child exited ${answer.status} and printed no lines` };
}
