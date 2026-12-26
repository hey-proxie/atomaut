// @ts-check
/**
 * What a reviewer's pane shows of its progress (HEY-260): a digest of the output, without what changes by itself, the provider error it is retrying, and whether it stopped on a usage limit (HEY-397). PURE.
 *
 * herdr reports a Codex that is retrying a provider error as `working`, so its status says nothing. The pane does, but its status row carries an elapsed timer and a retry count, which would read as output for ever: both are left out.
 */
import { createHash } from "node:crypto";
import type { Engine } from "./engine/index.types.ts";
import type { EngineReads, PaneProgress } from "./progress.types.ts";

/** How many non-blank lines from the end of a pane the composer is looked for in: it sits above its footer and nothing else. */
const COMPOSER_WINDOW = 8;

/** How many non-blank lines above the composer an error counts in: a reviewer quoting one higher up is not stalled. */
const ERROR_WINDOW = 6;

/** The most of an error line that is kept. */
const MAX_ERROR_CHARS = 300;

const COMPOSER = /^\s*[›❯](?:\s|$)/u;

/** A line that starts a new item of the transcript. */
const ITEM = /^\s*[•◦●]\s/u;

/** The bullets, spinner glyphs and tree marks Codex and Claude Code draw before a line, some of which blink. */
const GLYPHS = /^[\s■⚠•◦●○└⎿✢✳✶✻✽·⠀-⣿]+/u;

/** The lines that change by themselves: the status row and its timer, the retry count, and the footer. */
const SELF_CHANGING: readonly RegExp[] = [/esc to interrupt/i, /^Working\b.*\(/, /^Reconnecting\.\.\.\s*\d+\/\d+/, /\d+% context left/i];

/** What Claude Code draws that changes by itself: its spinner's word, a tip and its footer. Not asked of a Codex pane, where such a line is output. */
const CLAUDE_SELF_CHANGING: readonly RegExp[] = [/^[\p{L}-]+(?:…|\.\.\.)\s*(?:\(.*\))?$/u, /^Tip: /, /bypass permissions on/i, /until auto-compact/i];

/** Codex's own words for a provider that will not answer. Each is matched at the start of a line, so a diff, a search result or a sentence that quotes one is not it. */
const PROVIDER_ERRORS: readonly RegExp[] = [
  /^Reconnecting\.\.\.\s*\d+\/\d+/,
  /^Selected model is at capacity/i,
  /^(?:Our |The )?(?:servers?|provider|model|API|engine)(?: is| are)?(?: currently)? overloaded\b/i,
  /^We(?:'|’)re currently experiencing high demand/i,
  /^(?:Rate limit (?:reached|exceeded)|429 Too Many Requests|exceeded retry limit)/i,
  /^You(?:'|’)ve (?:hit|reached) your (?:usage|rate) limit/i,
  /^stream (?:disconnected|error)/i,
];

/** The words of Claude Code's line for a spent usage limit. */
const CLAUDE_LIMIT_WORDS = String.raw`You(?:'|’)ve (?:hit|reached) your (?:[\w-]+ )?limit · resets `;

/** Claude Code's own, asked only of its pane: a Codex reviewer's command output may hold the same words. */
const CLAUDE_ERRORS: readonly RegExp[] = [new RegExp(`^${CLAUDE_LIMIT_WORDS}`, "i"), /^API Error: (?:429|5\d\d|Overloaded)/i];

/** What is an error and what changes by itself in each engine's pane. */
const READS: Readonly<Record<Engine, EngineReads>> = {
  codex: { errors: PROVIDER_ERRORS, selfChanging: SELF_CHANGING },
  claude: { errors: [...PROVIDER_ERRORS, ...CLAUDE_ERRORS], selfChanging: [...SELF_CHANGING, ...CLAUDE_SELF_CHANGING] },
};

/**
 * Each engine's line for a spent usage limit, as its pane draws it, mark and all: the words alone are also what a command's output shows when the code under review quotes them.
 * Capacity, overload and `Rate limit reached` are not it.
 */
const LIMIT_LINES: Readonly<Record<Engine, RegExp>> = {
  codex: /^\s*■\s*You(?:'|’)ve (?:hit|reached) your usage limit/i,
  claude: new RegExp(String.raw`^\s*(?:⎿\s*)?${CLAUDE_LIMIT_WORDS}`, "i"),
};

const bare = (line: string): string => line.replace(GLYPHS, "").trimEnd();

const isError = (line: string, engine: Engine): boolean => READS[engine].errors.some((pattern) => pattern.test(line));

/**
 * The progress `pane` shows.
 *
 * @param pane the visible text of a reviewer's pane
 * @param engine the engine the pane runs
 */
export function paneProgress(pane: string, engine: Engine = "codex"): PaneProgress {
  const lines = linesAboveComposer(pane);
  const error = standingError(lines.slice(-ERROR_WINDOW), engine);
  const said = lines.map(bare).filter((line) => line !== "" && !isError(line, engine) && !isSelfChanging(line, engine));
  const output = createHash("sha256").update(said.join("\n")).digest("hex");
  if (error === null) return { output, error: null };
  return { output, error: bare(error).slice(0, MAX_ERROR_CHARS), ...(LIMIT_LINES[engine].test(error) ? { limited: true as const } : {}) };
}

/** The last provider error line of `lines`, as `engine` draws one, or null when there is none or the reviewer has moved on: a later item of its transcript. */
function standingError(lines: readonly string[], engine: Engine): string | null {
  const at = lines.findLastIndex((line) => isError(bare(line), engine));
  const movedOn = lines.slice(at + 1).some((line) => ITEM.test(line) && !isSelfChanging(bare(line), engine));
  return at === -1 || movedOn ? null : lines[at]!;
}

const isSelfChanging = (line: string, engine: Engine): boolean => READS[engine].selfChanging.some((pattern) => pattern.test(line));

/** The row an engine draws while its turn runs: Codex's status row, above the composer, or Claude Code's footer, below it. A sentence that only names the keys is not one. */
const WORKING_ROW = /(?:\([^()]*\besc to interrupt\b[^()]*\)|·\s*esc to interrupt)\s*(?:·.*)?$/i;

/**
 * Whether `pane` shows a turn still running (HEY-443): herdr says `idle` between the steps of one too.
 *
 * @param pane the visible text of a reviewer's pane
 */
export function showsWorkingRow(pane: string): boolean {
  return pane.split("\n").filter((line) => line.trim() !== "").slice(-COMPOSER_WINDOW).some((line) => WORKING_ROW.test(line));
}

/** The non-blank lines of `pane` above its composer, or all of them when it shows none. */
function linesAboveComposer(pane: string): string[] {
  const lines = pane.split("\n").filter((line) => line.trim() !== "");
  const from = Math.max(0, lines.length - COMPOSER_WINDOW);
  const composer = lines.findLastIndex((line, at) => at >= from && COMPOSER.test(line));
  return composer === -1 ? lines : lines.slice(0, composer);
}
