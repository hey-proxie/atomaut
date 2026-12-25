/**
 * The pre-PR review gate: a push or a pull request is held until the configured review skill has run since the last commit, and the setting's own files are protected.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { escapeRegExp } from "../../lib/escape-regexp.ts";
import { COMMIT_SUBCOMMANDS, gitSubcommands } from "../shell-reading/git-commands.ts";
import { canRun, readCommand } from "../shell-reading/unread-commands.ts";
import type { Held } from "../shell-reading/unread-commands.types.ts";
import { PR_REVIEW_FILE, PR_REVIEW_LOG_FILE } from "../worker-files/worker-files.ts";
import { ALLOW, firstLine, refuse, type HookResult, type Refusal } from "./refusal.ts";
import { FILE_TOOLS } from "./tool-verdicts.ts";

/**
 * The pre-PR review's files, the hook's log and the pool's copy of the setting. Only the gate refuses them, and only when the setting is named, so a machine
 * without it is unchanged (A11-86).
 */
const PR_REVIEW_FILE_REFUSAL: Refusal = { pattern: new RegExp(`\\b(?:${[PR_REVIEW_FILE, PR_REVIEW_LOG_FILE].map(escapeRegExp).join("|")})\\b`),
  why: `${PR_REVIEW_FILE} and ${PR_REVIEW_LOG_FILE} are the pool's and the hook's: a worker may not write them, nor name them in a command` };
/** The calls that open a pull request or push: as `commandsRun` lists them, and as a command the reader cannot follow names them (`git`'s options may stand before `push`). */
const HELD_CALLS: ReadonlySet<string> = new Set(["git push", "gh pr create", "pr:open create"]);
const PUSH_OR_OPEN: Held = { call: (call) => HELD_CALLS.has(call), text: /\bgit(?:\s+-[Cc]\s+\S+|\s+-[\w-]+(?:=\S+)?)*\s+push\b|\bgh\s+pr\s+create\b|\bpr:open\s+create\b/ };
/** What the draft rule holds: a pull request opened by `gh`. */
export const GH_OPEN: Held = { call: (call) => call === "gh pr create", text: /\bgh\s+pr\s+create\b/ };
export function reviewedVerdict(call: Readonly<{ toolName: string; input: Record<string, unknown>; ticketDir: string; verdict: HookResult }>): HookResult {
  const { toolName, input, ticketDir, verdict } = call;
  const review = prReviewSetting(ticketDir);
  return verdict.code === 0 ? prReviewVerdict({ toolName, input, ticketDir, review }) : verdict;
}

/**
 * The pre-PR review verdict for a call the other refusals allowed. Its files are protected whenever the setting's copy is there, named or not, so no
 * worker can delete a copy it cannot read and turn the gate off. A named skill runs the gate; a copy with a problem refuses the pushes and pull requests
 * it holds, since the gate cannot tell what it asked for; no copy is no gate at all.
 * @param call what is judged
 * @param call.toolName the tool that is called
 * @param call.input the tool's input
 * @param call.ticketDir the run's ticket folder
 * @param call.review the setting, as `prReviewSetting` reads it
 * @param call.review.skill the review skill the setting names, or null when it names none
 * @param call.review.problem why the setting's copy cannot be read or names no skill, when it cannot
 */
function prReviewVerdict(call: Readonly<{ toolName: string; input: Record<string, unknown>; ticketDir: string; review: { skill: string | null; problem?: string } }>): HookResult {
  const { toolName, input, ticketDir, review } = call;
  const target = toolName === "Bash" ? String(input.command ?? "") : FILE_TOOLS.has(toolName) ? String(input.file_path ?? input.notebook_path ?? "") : "";
  const present = review.skill !== null || review.problem !== undefined;
  if (present && PR_REVIEW_FILE_REFUSAL.pattern.test(target)) return refuse(PR_REVIEW_FILE_REFUSAL.why);
  if (review.skill !== null) return prReviewGate({ toolName, input, ticketDir, skill: review.skill });
  if (review.problem !== undefined && toolName === "Bash" && heldCommand(target)) {
    return refuse(`${review.problem}, so the pre-PR review cannot be checked: a push or a pull request is refused until it can be read`);
  }
  return ALLOW;
}

/**
 * Whether a Bash command runs, or may run, a call that opens a pull request or pushes, not one that only mentions it: the commands the gate holds until the review has run. PURE.
 * @param command the Bash command
 */
export function heldCommand(command: string): boolean {
  return canRun(command, readCommand(command), PUSH_OR_OPEN);
}

/**
 * The gate for a tool call the other refusals allowed, when the setting names a skill. A push or a pull request is refused unless the review has run since
 * the last commit. A call that is a review or a commit is logged, one line, so parallel calls cannot lose one. A log the gate cannot read or write refuses
 * the call that needs it, since the gate would otherwise pass on state it could not check (A11-86).
 * @param call what is judged
 * @param call.toolName the tool that is called
 * @param call.input the tool's input
 * @param call.ticketDir the run's ticket folder
 * @param call.skill the review skill the setting names
 */
function prReviewGate(call: Readonly<{ toolName: string; input: Record<string, unknown>; ticketDir: string; skill: string }>): HookResult {
  const { toolName, input, ticketDir, skill } = call;
  const log = join(ticketDir, PR_REVIEW_LOG_FILE);
  const command = toolName === "Bash" ? String(input.command ?? "") : "";
  const event = prReviewEvent(toolName, input, skill);
  if (event === null && !heldCommand(command)) return ALLOW;
  const read = readReviewLog(log);
  if ("problem" in read) return refuse(`${log} cannot be read (${read.problem}), so the pre-PR review cannot be checked for this call`);
  const refusal = prReviewRefusal(command, read.events, skill);
  if (refusal !== null) return refuse(refusal);
  return event === null ? ALLOW : recordReviewEvent(log, event);
}

type ReviewLogRead = { events: string[] } | { problem: string };

function readReviewLog(log: string): ReviewLogRead {
  try {
    return { events: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line !== "") : [] };
  } catch (err) {
    return { problem: firstLine(err) };
  }
}

function recordReviewEvent(log: string, event: "review" | "commit"): HookResult {
  try {
    appendFileSync(log, `${event}\n`);
    return ALLOW;
  } catch (err) {
    return refuse(`${log} cannot be written (${firstLine(err)}), so this ${event} cannot be recorded for the pre-PR review`);
  }
}

/**
 * The gate's refusal for a Bash command that would open a pull request or push, or null when it may run. It may run only when the log's last event is
 * `review` and the command makes no commit itself: `git commit ... && git push` would push what the review never saw. PURE.
 * @param command the Bash command the call runs
 * @param log the gate's events so far, one per line of the log
 * @param skill the review skill the setting names
 */
export function prReviewRefusal(command: string, log: readonly string[], skill: string): string | null {
  if (!heldCommand(command)) return null;
  const commits = gitSubcommands(command).some((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand));
  if (log[log.length - 1] === "review" && !commits) return null;
  const why = commits ? "this command commits, so the skill cannot have reviewed what it pushes: commit first, run the skill, then push"
    : `it has not run since your last commit`;
  return `run the \`${skill}\` skill on your whole diff before you push or open a pull request: ${why}. Fix what it finds, re-run the tests, commit, and run it again until it finds nothing.`;
}

/**
 * What a tool call means to the pre-PR review gate: `review` when it runs the configured skill, `commit` when it is a git command that makes a commit,
 * and null for any other call. A skill named with a leading `/` is the same skill. PURE.
 * @param toolName the tool that is called
 * @param input the tool's input
 * @param skill the review skill the setting names
 */
export function prReviewEvent(toolName: string, input: Record<string, unknown>, skill: string): "review" | "commit" | null {
  if (toolName === "Skill") return String(input.skill ?? input.name ?? "").replace(/^\//, "") === skill ? "review" : null;
  return toolName === "Bash" && gitSubcommands(String(input.command ?? "")).some((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand)) ? "commit" : null;
}

/**
 * The pre-PR review setting from the copy of `tickets.prReview` beside the outcome file. No copy is no review: `skill` null and no `problem`. A copy
 * that names a skill is `skill`. A copy that is there but cannot be read, or names no skill, is a `problem`: the gate cannot tell what the machine asked
 * for, so the pushes and pull requests it holds are refused, and its files stay protected (A11-86).
 * @param ticketDir the run's ticket folder
 * @param read reads the text of the setting's copy at a path
 */
export function prReviewSetting(ticketDir: string, read: (path: string) => string = (p) => readFileSync(p, "utf8")): { skill: string | null; problem?: string } {
  const file = join(ticketDir, PR_REVIEW_FILE);
  try {
    const skill = JSON.parse(read(file)) as unknown;
    return typeof skill === "string" && skill !== "" ? { skill } : { skill: null, problem: `${file} names no skill` };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return { skill: null };
    return { skill: null, problem: `${file} cannot be read` };
  }
}

