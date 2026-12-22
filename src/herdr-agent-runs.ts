/**
 * Split out of `src/herdr-agents.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: GONE_CODES, defaultRun, herdrRun. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { countProgram, type ProgramExit } from "./ticket-mode/outside-client.ts";

/** The answers an ENDED seat gives a probe: the seat or its pane is gone, which every caller reads as `unknown` / `false` / gone. */
export const GONE_CODES = ["agent_not_found", "pane_not_found"];

export const defaultRun = (args: string[]) => herdrRun(args);

/**
 * Runs one `herdr` probe. The child's stderr is captured, not inherited: a probe of an ended seat is refused with {@link GONE_CODES} once per
 * probe per tick, and that expected answer must not reach the tick's journal (agent-org#1487). The captured stderr rides on the thrown error
 * (`err.stderr`) for the callers that read it; any other refusal is still written to this process's stderr, so it stays in the journal.
 *
 * @param args the list of string
 * @param [timeout]
 */
export function herdrRun(args: string[], timeout: number = 30_000): string {
  try {
    const stdout = execFileSync("herdr", args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
    countProgram("herdr", { status: 0, stderr: "" });
    return stdout;
  } catch (err) {
    const failed = (err ?? {}) as { stderr?: unknown; status?: unknown; code?: unknown };
    const stderr = String(failed.stderr ?? "");
    // The exit the one rule classes the failure by (A11-436): a herdr cut at its bound or that could not start has no status, and its reason is its code (`ETIMEDOUT`, `ENOENT`).
    const exit: ProgramExit = { status: typeof failed.status === "number" ? failed.status : null, stderr: stderr || String(failed.code ?? "") };
    countProgram("herdr", exit);
    if (stderr && !GONE_CODES.some((code) => stderr.includes(code))) process.stderr.write(stderr);
    throw typeof err === "object" && err !== null ? Object.assign(err, { exit }) : err;
  }
}
