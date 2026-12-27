// @ts-check
import { GENERIC_LEAK_PATTERNS } from "../../lib/guards/generic-leak-patterns.ts";
import { readSafetyPrompt } from "./safety-prompt.ts";
import type { PanePrompt } from "./safety-prompt.types.ts";
import type { LeakPattern, Redaction, Redacted } from "./pane-redact.types.ts";
import type { ErrorField } from "./pane-redact.types.ts";

/** Every ANSI escape a terminal read can carry: CSI sequences (colour, cursor) and OSC sequences (titles, links). */
const ANSI = /\u{1B}\[[0-?]*[ -/]*[@-~]|\u{1B}\][^\u{7}\u{1B}]*(?:\u{7}|\u{1B}\\)|\u{1B}[@-Z\\-_]/gu;

/** `text` without its ANSI escapes. PURE. */
export const stripAnsi = (text: string): string => text.replaceAll(ANSI, "");

/**
 * The refusal `project-config.ts` throws when this process serves no project: its field is `ATOMAUT_HOST`. Any other refusal is a project declaration that is wrong, and is thrown on. PURE.
 * @param error what the project's config load threw
 */
export const doesServeNoProject = (error: unknown): boolean => Error.isError(error) && error.name === "ProjectDeclarationRefusal" && (error as Error & ErrorField).field === "ATOMAUT_HOST";

/**
 * The instance's leak patterns: the tool's generic two and the project's own (`leakPatterns()`), imported on the first call; the generic two alone on a host that serves no project. THROWS a project declaration that
 * cannot be read for any other reason. The project's patterns load on the first call, not at start, because `leak-patterns.ts` imports `project-config.ts`, which refuses on a host that serves no project, and `ticket:serve` must start on such a host.
 */
export async function instanceLeakPatterns(): Promise<readonly LeakPattern[]> {
  try {
    const leaks = await import("../../lib/leak-patterns.ts");
    return leaks.leakPatterns();
  } catch (error) {
    if (doesServeNoProject(error)) return GENERIC_LEAK_PATTERNS;
    throw error;
  }
}

/**
 * A pane's text as a person is sent it: ANSI escapes stripped, then every match of `patterns` replaced. PURE.
 * @param text the pane's text, as the terminal read it
 * @param patterns the leak patterns to replace
 */
export const redactPane = (text: string, patterns: readonly LeakPattern[]): Redacted => redactLeaks(stripAnsi(text), patterns);

/**
 * `text` with every match of every pattern replaced by `[redacted: <name>]`, and how many of each. A pattern without the `g` flag still replaces every match. PURE.
 * A pane that shows a private address or a key file's path is still the pane a person needs to read, so each match is replaced and counted. The tracker's LAN exemption (`leakRefusalReason`) does not apply here, because redacting too much of a terminal costs nothing.
 * @param text the terminal text to redact
 * @param patterns the leak patterns to replace, in order
 */
export function redactLeaks(text: string, patterns: readonly LeakPattern[]): Redacted {
  const redactions: Redaction[] = [];
  let out = text;
  for (const leak of patterns) {
    out = replaceLeak(out, leak, redactions);
  }
  return { text: out, redactions };
}

/**
 * `text` with every match of `leak` replaced. When it matched, its count is pushed onto `redactions`.
 * @param text the text so far
 * @param leak the pattern to replace
 * @param redactions the redactions made so far, which gets this pattern's count when it matched
 */
function replaceLeak(text: string, leak: LeakPattern, redactions: Redaction[]): string {
  const { name, pattern } = leak;
  let count = 0;
  const out = text.replace(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`), () => {
    count += 1;
    return `[redacted: ${name}]`;
  });
  if (count > 0) redactions.push({ name, count });
  return out;
}

/** `text` from a pane as the board's log may hold it: private addresses and key files redacted with the generic patterns, which need no project. PURE. */
export const redactForLog = (text: string): string => redactLeaks(text, GENERIC_LEAK_PATTERNS).text;

/**
 * One field of a prompt, redacted. PURE.
 * @param value the field's text
 * @param patterns the leak patterns to replace
 */
const clean = (value: string, patterns: readonly LeakPattern[]): string => redactLeaks(value, patterns).text;

/**
 * The prompt the pane shows, read from its text before redaction (`readSafetyPrompt`, the pool's own reader), with every field it carries redacted the same way, so no field says what the text no longer does; null when it
 * shows none. PURE.
 * @param text the pane's text, as the terminal read it
 * @param patterns the leak patterns to replace
 */
export function panePrompt(text: string, patterns: readonly LeakPattern[]): PanePrompt | null {
  const prompt = readSafetyPrompt(stripAnsi(text));
  if (prompt === null) return null;
  const firstLine = clean(prompt.firstLine, patterns);
  if (prompt.kind === "safety") return { ...prompt, firstLine, command: clean(prompt.command, patterns), warning: clean(prompt.warning, patterns) };
  if (prompt.kind === "trust") return { ...prompt, firstLine, dir: prompt.dir === null ? null : clean(prompt.dir, patterns) };
  if (prompt.kind === "resume-menu") return { ...prompt, firstLine };
  return { ...prompt, firstLine, text: clean(prompt.text, patterns), dialog: clean(prompt.dialog, patterns) };
}
