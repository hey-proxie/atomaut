// @ts-check
import { readFileSync } from "node:fs";
import { isHaiku } from "../routes/engineer-escalation.ts";
import { hostConfigPath } from "../host/host-config.ts";
import type { HostWorkersSection } from "./haiku-brief.types.ts";
import type { HaikuBriefFileSeams, HaikuBriefSeams, DeclarationReader, LogLine, HostHaikuBriefSection } from "./haiku-brief.types.ts";

/** The flag's key in the host declaration, as `workers.haikuBrief`. */
export const HAIKU_BRIEF_FLAG = "workers.haikuBrief";

/** "Prevent early stopping in long agent prompts": the two sentences the page says to add to the system prompt. Without them a Haiku seat at low effort stops early and hands the task back. */
export const STOP_EARLY_TEXT = "Keep working until everything the user asked for is done, and only stop to ask when you can't go on without the user or before a risky step.\nWhen the work the user asked for is done and checked, stop and report. Don't add new features, docs, or refactors that weren't asked for. If you think one would help, mention it at the end instead of doing it.";
/** "Tell coding agents to verify their changes": the paragraph the page says to add to the system prompt. Without it a Haiku seat at low and medium effort reports a code change done without running a check. */
export const VERIFY_TEXT = "When you change code that can be run, built, or type-checked, run a real check that exercises the change before reporting it done: the project's tests, type-checker, or build, or the changed command itself. A syntax-only check, or a check command that failed to start, does not count; if all that is missing is the project's declared dependencies, install them with its own package manager and lockfile (e.g. npm install, pip install -r requirements.txt), never via sudo or the system package manager, unless told not to. Only if no real check can run here, say which one you did not run and why instead of reporting the change as done.";
/** Ours, not the page's: file text is quoted from what `sed` or `grep` printed. */
export const QUOTE_LINE = "When you quote text from a file, copy it from `sed` or `grep` output and never retype it from memory.";
/** `sha256` of {@link STOP_EARLY_TEXT} and {@link VERIFY_TEXT} joined with `\n`. The texts are the page's own, copied by command and never retyped, so a reader can re-derive this digest from the page and see that the file still says what the page says. */
export const PUBLISHED_TEXT_SHA256 = "aac0acc50654090556cfb8f2849082c583683e053376698be10445f0978c5a06";

/** The lines already written, so a host file that stays unreadable is said once per process and not once per delivery. */
const said = new Set<string>();

/**
 * THE TAIL, as the end of a SPAWNED seat's first order (`\n\n` first), or `""`. `model` is the id the seat was started with ({@link isHaiku}'s reading, the one the claim-orders record
 * and the escalation use); a seat with no profile (a resume into its worktree) has none and gets nothing, as does a Sonnet seat. The model is asked before the flag, so a Sonnet
 * seat never reads the host file. `enabled` is the seam a test hands.
 * The placement is the page's own caveat, new conversations only and never a mid-session system change, which is why it sits in the first-contact preamble: a follow-up never carries it, because `addressed` returns before the tail.
 * @param model the id the seat was started with, or null when it has none
 * @param options the optional flag reader a test hands in
 * @param options.enabled reads whether the brief is on, by default from the host declaration
 * @returns the tail to append to the first order, or an empty string
 */
// eslint-disable-next-line unicorn/prefer-options-parameter -- the positional model is the contract that wake-haiku-brief.test.ts (held) calls with
export function haikuBriefTail(model: string | null | undefined = null, { enabled = haikuBriefEnabled }: HaikuBriefSeams = {}): string {
  if (!isHaiku(model) || !enabled()) return "";
  return `\n\nTwo things Anthropic's guidance for Claude Haiku 5.5 says this model gets wrong, so they are said here once:\n\n${STOP_EARLY_TEXT}\n\n${VERIFY_TEXT}\n\n${QUOTE_LINE}`;
}

/**
 * Whether the host declaration turns the brief on: `workers.haikuBrief` is exactly `true`. An absent file or key is the ordinary case and says nothing; a file that cannot be read or
 * parsed, or a value that is present and not a boolean, is OFF and is SAID once, because a flag the operator meant to set that silently does nothing is the failure to see.
 * A wake is never refused for this. The flag is read here and not in `host-config.ts`, whose `HostConfig` has no such key and whose parser ignores one.
 * Off must stay byte-identical to a wake without the brief, so nothing else changes when the flag is unset.
 * @param options the host file's path, and the reader and the logger a test hands in
 * @param options.path the host declaration to read, by default the host config's path
 * @param options.read reads the file's text, by default from disk
 * @param options.log writes a line that says the flag is off, by default to stderr
 * @returns true only when the flag is exactly `true`
 */
export function haikuBriefEnabled({ path = hostConfigPath(), read = (file: string) => readFileSync(file, "utf8"), log = (line: string) => process.stderr.write(`${line}\n`) }:
  HaikuBriefFileSeams = {}): boolean {
  const declared = readHostDeclaration(path, read, log);
  const flag = haikuBriefFlagOf(declared);
  if (flag !== undefined && typeof flag !== "boolean") sayOnce(log, `haiku-brief: ${HAIKU_BRIEF_FLAG} in ${path} is ${JSON.stringify(flag)}, not true or false; it is off`);
  return flag === true;
}

function sayOnce(log: LogLine, line: string): void {
  if (said.has(line)) return;
  said.add(line);
  log(line);
}

function readHostDeclaration(path: string, read: DeclarationReader, log: LogLine): unknown {
  try {
    return JSON.parse(read(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") sayOnce(log, `haiku-brief: ${path} could not be read (${String((error as Error)?.message ?? error).split("\n", 1)[0].slice(0, 160)}); ${HAIKU_BRIEF_FLAG} is off`);
    return undefined;
  }
}

function haikuBriefFlagOf(declared: unknown): unknown {
  const workers = (declared as HostWorkersSection | null)?.workers;
  return typeof workers === "object" && workers !== null ? (workers as HostHaikuBriefSection).haikuBrief : undefined;
}
