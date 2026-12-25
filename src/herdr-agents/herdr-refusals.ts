import type { CommandFailureOutput } from "./herdr-refusals.types.ts";
/**
 * The words a failed herdr call is reported in: the first line of a thrown failure, herdr's own reason for a refusal, and the sentence a refused agent start is reported in.
 * Pure: nothing here calls herdr.
 */

/** How much of a thrown thing's first line a refusal quotes -- enough to name the failure, not a stack. */
export const REFUSAL_EXCERPT = 120;

/** What every refusal to start an agent begins with: {@link herdrStartRefusal} writes it and {@link herdrStartRefusalReason} recognises it, so the two cannot drift apart. */
const START_REFUSAL_PREFIX = 'herdr refused to start "';

/**
 * The words a start that herdr refused is reported in: the agent's name and herdr's own reason.
 *
 * @param name the agent's name
 * @param error the thrown failure
 */
export function herdrStartRefusal(name: string, error: unknown): string {
  return `${START_REFUSAL_PREFIX}${name}" (${herdrRefusal(error)})`;
}

/**
 * Why herdr refused: it answers a refusal as JSON on stdout (`{"error":{"message":...}}`), which {@link herdrReason} (stderr) does not read.
 *
 * @param error the thrown failure
 */
export function herdrRefusal(error: unknown): string {
  return herdrRefusalMessage(error) ?? herdrReason(error);
}

/**
 * The message herdr wrote in its JSON refusal on stdout, or `undefined` when stdout is not that JSON.
 *
 * @param error the thrown failure
 */
function herdrRefusalMessage(error: unknown): string | undefined {
  try {
    const message = JSON.parse(String((error as CommandFailureOutput)?.stdout ?? "")).error?.message;
    return typeof message === "string" ? message : undefined;
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // not herdr's JSON
    return undefined;
  }
}

/**
 * The part of a refusal that is herdr's: `herdr refused to start "<name>" (<reason>)` plus any note about codex, without the clause {@link closedNote} appends, which names the workspace it closed and so differs
 * each time. Null for a refusal that is not herdr refusing to start an agent (a claim another instance holds, checks not green, a head that moved): those are not what herdr said. Two starts that herdr
 * refused for the same reason read the same here.
 *
 * @param refusal the refusal text
 */
export function herdrStartRefusalReason(refusal: string): string | null {
  if (!refusal.startsWith(START_REFUSAL_PREFIX)) return null;
  const closed = refusal.search(/ -- (?:AND )?the workspace it opened \(/);
  return closed === -1 ? refusal : refusal.slice(0, closed);
}

/**
 * WHY a failed `herdr` command failed: its own stderr's first non-empty line, bounded, else {@link firstLine}.
 *
 * `execFileSync` puts `Command failed: <argv>` on the first line of `err.message` and the child's stderr on
 * `err.stderr`, so {@link firstLine} alone would quote the command just sent, and the stderr is the part that says what went wrong.
 * An error with no stderr (a timeout, a spawn failure, a test's plain `Error`) falls back to its first message line, which for those is the reason.
 *
 * @param error the thrown failure
 * @param max the most characters to quote
 */
export function herdrReason(error: unknown, max: number = REFUSAL_EXCERPT) {
  const stderr = (error as any)?.stderr;
  const line = (typeof stderr === "string" || Buffer.isBuffer(stderr) ? String(stderr) : "")
    .split("\n").map((stderrLine) => stderrLine.trim()).find((stderrLine) => stderrLine !== "");
  return line === undefined ? firstLine(error, max) : line.slice(0, max);
}

/**
 * The first line of whatever was thrown, bounded.
 *
 * herdr's failures arrive as a multi-line `execFileSync` error whose first line is the only part that says
 * what went wrong; the rest is a stack and the command's own stderr. It is the one place a refusal reads that first line.
 *
 * @param error the thrown failure
 * @param max the most characters to quote
 */
export function firstLine(error: unknown, max: number = REFUSAL_EXCERPT) {
  return String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, max);
}
