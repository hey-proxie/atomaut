/**
 * The pre-PR review gate: a push or a pull request is held until the configured review skill has reviewed what it sends (HEY-678: by content, and by the last commit
 * when the content cannot be read), and the setting's own files are protected.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { escapeRegExp } from "../../lib/text/escape-regexp.ts";
import { COMMIT_SUBCOMMANDS, gitSubcommands } from "../shell-reading/git-commands.ts";
import { canRun, readCommand } from "../shell-reading/unread-commands.ts";
import type { Held } from "../shell-reading/unread-commands.types.ts";
import { PR_REVIEW_FILE, PR_REVIEW_LOG_FILE } from "../worker-files/worker-files.ts";
import type { PrReviewCall, PrReviewGateCall, PrReviewSetting, ReadText, RefusalGate, ReviewedVerdictCall, ReviewEvent, ReviewLogRead } from "./pre-pr-review.types.ts";
import { doesSendComparedContent, isReviewLine, lastReviewed, reviewLine, reviewScope, unreviewed, unreviewedWhy } from "./pre-pr-review/review-record.ts";
import type { Content, GateNow } from "./pre-pr-review/review-record.types.ts";
import { readContent } from "./pre-pr-review/reviewed-content.ts";
import { ALLOW, firstLine, refuse } from "./refusal.ts";
import type { HookResult, Refusal } from "./refusal.types.ts";
import { FILE_TOOLS } from "./tool-verdicts.ts";

/**
 * The pre-PR review's files, the hook's log and the pool's copy of the setting. Only the gate refuses them, and only when the setting is named, so a machine
 * without it is unchanged (A11-86).
 */
const PR_REVIEW_FILE_REFUSAL: Refusal = { pattern: new RegExp(String.raw`\b(?:${[PR_REVIEW_FILE, PR_REVIEW_LOG_FILE].map(escapeRegExp).join("|")})\b`),
  why: `${PR_REVIEW_FILE} and ${PR_REVIEW_LOG_FILE} are the pool's and the hook's: a worker may not write them, nor name them in a command` };
/** The calls that open a pull request or push: as `commandsRun` lists them, and as a command the reader cannot follow names them (`git`'s options may stand before `push`). */
const HELD_CALLS: ReadonlySet<string> = new Set(["git push", "gh pr create", "pr:open create"]);
const PUSH_OR_OPEN: Held = { call: (call) => HELD_CALLS.has(call), text: /\bgit(?:\s+-[Cc]\s+\S+|\s+-[\w-]+(?:=\S+)?)*\s+push\b|\bgh\s+pr\s+create\b|\bpr:open\s+create\b/ };
/** What the draft rule holds: a pull request opened by `gh`. */
export const GH_OPEN: Held = { call: (call) => call === "gh pr create", text: /\bgh\s+pr\s+create\b/ };

export function reviewedVerdict(call: ReviewedVerdictCall): HookResult {
  const { toolName, input, ticketDir: ticketDirectory, cwd, git, verdict } = call;
  const review = prReviewSetting(ticketDirectory);
  return verdict.code === 0 ? prReviewVerdict({ toolName, input, ticketDir: ticketDirectory, cwd, git, review }) : verdict;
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
function prReviewVerdict(call: PrReviewCall): HookResult {
  const { toolName, input, ticketDir: ticketDirectory, cwd, git, review } = call;
  const target = toolName === "Bash" ? String(input.command ?? "") : (FILE_TOOLS.has(toolName) ? String(input.file_path ?? input.notebook_path ?? "") : "");
  const isPresent = review.skill !== null || review.problem !== undefined;
  if (isPresent && PR_REVIEW_FILE_REFUSAL.pattern.test(target)) return refuse(PR_REVIEW_FILE_REFUSAL.why);
  if (review.skill !== null) return prReviewGate({ toolName, input, ticketDir: ticketDirectory, cwd, git, skill: review.skill });
  if (toolName === "Bash" && review.problem !== undefined && isHeldCommand(target)) {
    return refuse(`${review.problem}, so the pre-PR review cannot be checked: a push or a pull request is refused until it can be read`);
  }
  return ALLOW;
}

/**
 * Whether a Bash command runs, or may run, a call that opens a pull request or pushes, not one that only mentions it: the commands the gate holds until the review has run. PURE.
 * @param command the Bash command
 */
export function isHeldCommand(command: string): boolean {
  return canRun(command, readCommand(command), PUSH_OR_OPEN);
}

/**
 * The gate for a tool call the other refusals allowed, when the setting names a skill. A push or a pull request is refused unless the review has seen what
 * it sends. A call that is a review or a commit is logged, one line, so parallel calls cannot lose one; a review's line holds what it saw, and a later review
 * is told what changed since. A log the gate cannot read or write refuses the call that needs it, since the gate would otherwise pass on state it could not check (A11-86).
 * @param call what is judged
 * @param call.toolName the tool that is called
 * @param call.input the tool's input
 * @param call.ticketDir the run's ticket folder
 * @param call.cwd the folder the call is made in
 * @param call.git runs git in a checkout
 * @param call.skill the review skill the setting names
 */
function prReviewGate(call: PrReviewGateCall): HookResult {
  const { toolName, input, skill } = call;
  const command = toolName === "Bash" ? String(input.command ?? "") : "";
  const event = prReviewEvent(toolName, input, skill);
  if (event === null && !isHeldCommand(command)) return ALLOW;
  return judgedByLog(call, command, event);
}

/** The gate's verdict for a held `command` of the `call`, or one to log as `event`, by what the log holds. */
function judgedByLog(call: PrReviewGateCall, command: string, event: ReviewEvent | null): HookResult {
  const { ticketDir: ticketDirectory, cwd, git, skill } = call;
  const log = join(ticketDirectory, PR_REVIEW_LOG_FILE);
  const read = readReviewLog(log);
  if ("problem" in read) return refuse(`${log} cannot be read (${read.problem}), so the pre-PR review cannot be checked for this call`);
  const content = event === "review" || isHeldCommand(command) ? readContent(ticketDirectory, git) : null;
  const refusal = prReviewRefusal(command, read.events, { skill, content, cwd });
  if (refusal !== null) return refuse(refusal);
  if (event === null) return ALLOW;
  const recorded = recordReviewEvent(log, event === "review" ? reviewLine(content) : event);
  return event === "review" && recorded.code === 0 ? withScope(recorded, lastReviewed(read.events), content) : recorded;
}

/** The `result` with what a later review is to read, when both what the last one saw (`seen`) and what is there `now` are known. */
function withScope(result: HookResult, seen: Content | null, now: Content | null): HookResult {
  return seen === null || now === null ? result : { ...result, context: reviewScope(seen, now) };
}

function readReviewLog(log: string): ReviewLogRead {
  try {
    return { events: existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line !== "") : [] };
  } catch (error) {
    return { problem: firstLine(error) };
  }
}

function recordReviewEvent(log: string, line: string): HookResult {
  try {
    appendFileSync(log, `${line}\n`);
    return ALLOW;
  } catch (error) {
    return refuse(`${log} cannot be written (${firstLine(error)}), so this ${line.split(" ", 1)[0]} cannot be recorded for the pre-PR review`);
  }
}

/**
 * The gate's refusal for a Bash command that would open a pull request or push, or null when it may run. The command may make no commit itself:
 * `git commit ... && git push` would push what the review never saw. PURE.
 *
 * With what the last review saw and what the checkouts hold now, it may run when every changed file's patch was reviewed as it stands. Without either, or
 * for a push of something the gate does not compare, it may run only when the log's last event is a review.
 * @param command the Bash command the call runs
 * @param log the gate's events so far, one per line of the log
 * @param gate the review skill the setting names, the run's checkouts and the folder the command runs in
 */
export function prReviewRefusal(command: string, log: readonly string[], gate: RefusalGate): string | null {
  const { skill } = gate;
  if (!isHeldCommand(command)) return null;
  const commits = gitSubcommands(command).some((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand));
  const why = commits ? "this command commits, so the skill cannot have reviewed what it pushes: commit first, run the skill, then push" : unseenWhy(command, log, gate);
  if (why === null) return null;
  return `run the \`${skill}\` skill before you push or open a pull request: ${why}. It says what to read. Gather every finding, fix them together, run the tests once, commit once, and run it again until it finds nothing.`;
}

/** Why the review has not seen what the held `command` would send from `cwd`, given the `log` and the checkouts' `content`; null when it has. */
function unseenWhy(command: string, log: readonly string[], { content, cwd }: GateNow): string | null {
  const seen = lastReviewed(log);
  if (seen !== null && content !== null && doesSendComparedContent(command, cwd, content)) {
    const entries = unreviewed(seen, content);
    return entries.length === 0 ? null : unreviewedWhy(entries);
  }
  return isReviewLine(log.at(-1)) ? null : "it has not run since your last commit";
}

/**
 * What a tool call means to the pre-PR review gate: `review` when it runs the configured skill, `commit` when it is a git command that makes a commit,
 * and null for any other call. A skill named with a leading `/` is the same skill. PURE.
 * @param toolName the tool that is called
 * @param input the tool's input
 * @param skill the review skill the setting names
 */
export function prReviewEvent(toolName: string, input: Record<string, unknown>, skill: string): ReviewEvent | null {
  if (toolName === "Skill") return String(input.skill ?? input.name ?? "").replace(/^\//, "") === skill ? "review" : null;
  return toolName === "Bash" && gitSubcommands(String(input.command ?? "")).some((subcommand) => COMMIT_SUBCOMMANDS.has(subcommand)) ? "commit" : null;
}

/**
 * The pre-PR review setting from the copy of `tickets.prReview` beside the outcome file. No copy is no review: `skill` null and no `problem`. A copy
 * that names a skill is `skill`. A copy that is there but cannot be read, or names no skill, is a `problem`: the gate cannot tell what the machine asked
 * for, so the pushes and pull requests it holds are refused, and its files stay protected (A11-86).
 * @param ticketDirectory the run's ticket folder
 * @param read reads the text of the setting's copy at a path
 */
export function prReviewSetting(ticketDirectory: string, read: ReadText = (p) => readFileSync(p, "utf8")): PrReviewSetting {
  const file = join(ticketDirectory, PR_REVIEW_FILE);
  try {
    const skill = JSON.parse(read(file)) as unknown;
    return typeof skill === "string" && skill !== "" ? { skill } : { skill: null, problem: `${file} names no skill` };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { skill: null };
    return { skill: null, problem: `${file} cannot be read` };
  }
}

