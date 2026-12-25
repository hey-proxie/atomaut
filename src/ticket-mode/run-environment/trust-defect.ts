// @ts-check
/** A folder-trust dialog for a folder the board made is a defect of the board's pre-trust (A11-511): named on the card, logged once per run, listed by `needs_attention`, never answered. */
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { isUnder, trustRoots } from "./claude-trust.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runPlace } from "../pool/pool-state.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";
import type { PretrustDefect } from "./trust-defect.types.ts";
const DEFECT_TAIL = ", a folder the board made and pre-trusted: a defect of the board's pre-trust (A11-511); answer it in the terminal";

/** The runs whose defect is logged already, by pool: each run's name and workspace, so a run started again logs its own. */
const defectsLogged = new WeakMap<PoolContext, Set<string>>();

/**
 * The prompt line the card of the running `entry` records for `prompt`, the dialog its pane shows: {@link defectSentence} for a trust dialog the board's pre-trust (`claude-trust.ts`) should
 * have prevented, logged once per run in a line the after-merge check greps for, else the prompt's own first line (undefined for no prompt). The dialog stays a person's answer: this sends
 * the pane nothing. `ctx` gives the trust roots and the log's memory.
 * @param context the pool, whose trust roots and log memory are used
 */
export function trustDefectLine(context: PoolContext, entry: Entry, prompt: PanePrompt | null): string | undefined {
  const place = runPlace(context, entry);
  const defect = pretrustDefect(prompt, place, trustRoots(context.settings));
  if (defect === null) return prompt?.firstLine;
  logOnce(context, `${place.name}@${entry.workspace ?? ""}`, `${entry.ticket.key}: pretrust defect (A11-511): Claude Code asked to trust ${defect.dir ?? "a folder it did not name"}, a folder the board made`);
  return defectSentence(defect.dir);
}

/**
 * Is `prompt` a trust dialog for a folder the board made: the `place`'s own `folder` or `dir`, or one under one of `roots`? A dialog that names no directory counts, since the board started
 * the run in its own folders. Null for any other prompt, and for a directory elsewhere (a run that moved there itself). PURE.
 */
export function pretrustDefect(prompt: PanePrompt | null, place: RunPlace, roots: readonly string[]): PretrustDefect | null {
  if (prompt?.kind !== "trust") return null;
  const { dir } = prompt;
  if (dir === null) return { dir };
  return [place.folder, place.dir, ...roots].some((own) => isUnder(dir, own)) ? { dir } : null;
}

/**
 * Log `line` the first time the pool `ctx` sees `run`, and never again for it.
 * @param context the pool whose log memory is kept
 */
function logOnce(context: PoolContext, run: string, line: string): void {
  const logged = defectsLogged.get(context) ?? new Set<string>();
  defectsLogged.set(context, logged);
  if (!logged.has(run)) log(line);
  logged.add(run);
}

/**
 * The sentence the card shows for a trust dialog for `dir` (null: the pane did not name it) that the board's pre-trust should have prevented. PURE.
 * @param directory the folder the board made, or none when it cannot be named
 */
export const defectSentence = (directory: string | null): string => `Claude Code is asking to trust ${directory === null ? "a folder" : directory}${DEFECT_TAIL}`;

/** Is `line` a card's {@link defectSentence}? How `needs_attention` tells the defect from any other dialog, with no settings. PURE. */
export const isDefectSentence = (line: string): boolean => line.startsWith("Claude Code is asking to trust ") && line.endsWith(DEFECT_TAIL);
