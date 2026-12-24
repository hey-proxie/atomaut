// @ts-check
import { join } from "node:path";
import type { StackBase } from "./board-view/pull-status-and-notes.ts";
import { neverFinishes } from "./board-view/waits-on.ts";
import type { OverlapStackRecord } from "./board-view/overlap-stack.ts";
import { AFTER_MERGE_BRIEF_RULE } from "./after-merge/body-part.ts";
import { passOfRun, type MergedStep, type StepBase } from "./board-view/plan-steps.ts";
import { isStackedOnOpenStep } from "./board-view/step-stack.ts";
import { stackedStepText } from "./stacked-step-text.ts";
import type { DenyRule } from "./settings.ts";
import { HOST_FILE_ENV } from "./jobserver/ticket-state-dir.ts";
import type { Continues, PullRequest, WriterForm, WriterMode } from "./queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "./queue/writer-modes.ts";
import type { Placement } from "./writer-placement.ts";
import { DEFAULT_KEYWORDS, type Blocker, type Keywords, type Ticket } from "./source.ts";
import { PUBLISHED_FILE } from "../plugins/contracts/publisher.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import { trackerRenamedTools } from "../plugins/registry.ts";
import { type RenamedTools, newNamesOf } from "../plugins/renamed-tools.ts";
import { DECISIONS_FILE, MAX_CREATED, PRIORITIES, type Priority } from "./writer.ts";
import { boardFiledBriefText } from "./run-filing/brief.ts";
import { repoOfProject } from "./project-repo.ts";
import { OUTCOME_FILE, outcomeExamples } from "./outcome.ts";
import { closingWordsOf } from "./ticket-references.ts";
import { ESCALATION_RULE } from "./escalation.ts";
import { DISPUTE_PHRASES } from "./standoff-dispute.ts";
import { MOVE_RULE } from "./after-merge-move.ts";
import { BLOCKED_BY_RULE } from "./plan-blockers.ts";
import { AFTER_MERGE_CHECKS_RULE } from "./after-merge/plan-section.ts";
import { CHECK_CHANGED_RULE, heldText, PUSH_ONCE_RULE } from "./ci-spend/rules.ts";
import { END_AT_PUSH } from "./ci-wait.ts";
import { EVIDENCE_BUDGET_RULE, PLANNER_EVIDENCE_BUDGET_RULE } from "./evidence-budget.ts";
import { LIVE_HOST_RULE } from "./live-host-rule.ts";
import { openDecisionOf, sectionsNeeded } from "./open-decisions.ts";
import { claimsText, type HeldClaim } from "./path-claims.ts";
import { PLANNER_TICKET_DECISIONS, RELAY_DECISION, TICKET_DECISIONS } from "./brief-decisions.ts";
import { LIVE_CHECK_RULE, PLANNER_SCOPE_RULE, SCOPE_RULE } from "./brief-scope.ts";
import { closedWorkText, type KeptClosedWork } from "./closed-work-account.ts";
import { connectorsText, MISSING_SKILL, quoted, STALLING_COMMANDS } from "./brief-common.ts";
import { decisionsChange, decisionsChangedSection } from "./decisions-change.ts";
import { diffText, type Finding, findingsText, lostText, type OpenedPull, openedText, readLine, type Replan, replanText } from "./brief-ticket-text.ts";
import { replacedLine } from "./fallback-once.ts";
import type { ReleasedWait } from "./queue/queue-blocker-wait.ts";
import type { TicketRead } from "./ticket-read.ts";
import { commentsText, type CommentsRead } from "./ticket-comments.ts";
import { localReviewStep } from "./local-review-record.ts";
import { lessonsText, type RepoLessons } from "./retro/lessons-brief.ts";
import { repeatingPassText } from "./repeating-pass-text.ts";
import { stepPartText } from "./step-part-text.ts";

/** The file a worker writes last, and the one thing the pool and the stop hook read to know a run has ended. It is defined in `outcome.ts`, which reads it. */
export { OUTCOME_FILE };
/**
 * Beside the outcome file once a person answers a parked run or talks to a finished one: the time (ms) the outcome it parked on was final. The stop
 * hook judges an outcome written at or before it as no outcome, so the worker writes a new one. Nothing is moved (A11-152).
 */
export const STALE_OUTCOME_FILE = "outcome-stale-before";
/**
 * Beside the outcome file while a stop hook reads it: the time (ms) the stop began, written by the hook and removed when it ends. The board does not
 * move the outcome while it is fresh (A11-152).
 */
export const STOP_ACTIVE_FILE = "stop-active";
/** How long a `stop-active` file holds the board off: an older one is a hook that crashed, which the board does not wait for. */
export const STOP_ACTIVE_MS = 60_000;
export const BRIEF_FILE = "brief.md";
/** The stop hook's count of refused stops in a row, beside the outcome file. */
export const STOP_COUNT_FILE = "stop-refusals";
/**
 * Beside a planning run's outcome file: the pull requests its brief listed as needing a line in the plan's `## What the blockers found` section, per ticket (A11-207). The board writes it from the
 * same list as the brief, and the stop hook checks the plan against it before the planner ends. No worker may write it.
 */
export const FINDINGS_GIVEN_FILE = "findings-given.json";
/**
 * Beside a planning run's outcome file: written by the stop hook when it asked the planner, once, to add the lines its plan missed (A11-207). Its presence ends the retry, and the settle step reads it to
 * say on the card that the retry was made. The board removes it when it prepares a run. No worker may write it.
 */
export const FINDINGS_RETRIED_FILE = "findings-retried.json";
/**
 * The time of the `working` outcome the stop hook last let a stop through on, beside the outcome file. A later stop on that same file is a turn
 * its background work woke and that ended without saying how the run stands, so the hook asks for a new outcome.
 */
export const WORKING_STOP_FILE = "working-stop";
/** The host file's `tickets.deny`, copied beside the outcome file, where the PreToolUse hook reads it. */
export const DENY_FILE = "deny.json";
/** The host file's `tickets.connectors`, copied beside the outcome file, where the PreToolUse hook reads it. */
export const CONNECTORS_FILE = "connectors.json";
/** The host's own programs a worker may not write (A11-84), copied beside the outcome file, where the PreToolUse hook reads it. */
export const PROTECTED_FILE = "protected-paths.json";

/** The host's programs a worker may not write, by name in its bin directory: the routing `gh` and the launcher `atomaut`. Their writers are the host's (`host:install`). */
export const PROTECTED_PROGRAMS = ["gh", "atomaut"] as const;
/**
 * The bin directory the installer uses when `host.json` names none.
 * @param home the user's home directory, which the default bin directory is under
 */
export const defaultBinDir = (home: string): string => join(home, ".local", "bin");
/** The paths of the host's protected programs in `binDir`. */
export const protectedPaths = (binDir: string): string[] => PROTECTED_PROGRAMS.map((name) => join(binDir, name));
/**
 * Present beside the outcome file while the run is a REVIEW RUN, one a person started by approving its pull requests. It lets the PreToolUse
 * hook allow `gh pr ready`, which only that person's approval makes the worker's to run.
 */
export const REVIEW_FILE = "review-run";
/**
 * Present beside a PUBLISH RUN's outcome file, written by the board: the connector tool names it may call, as `{ "connectors": [...] }`. It lets
 * the PreToolUse hook allow the publisher plugin's skill and those connectors, which only a person's Publish makes a run's to use.
 */
export const PUBLISH_FILE = "publish-run";
/**
 * Present beside the outcome file of a NEW-TICKET run (A11-94), written by the board: it lets the PreToolUse hook allow the read-only connector tools
 * `tickets.connectors` names, and no other connector, since the run may only read the tracker and never create a ticket.
 */
export const WRITER_FILE = "writer-run";
/**
 * Present beside the outcome file of a TALK SESSION (A11-257), written by the board: a person has opened the run's terminal and is in it. The stop hook does not refuse the session's `needs-human` for naming no item of the
 * escalation list, because that outcome only says the agent waits for the person. No worker may write it.
 */
export const TALK_FILE = "talk-run";
/**
 * The tracker tools a new-ticket run may call to file its ticket and attach its plan, which the board grants by name in the writer's mark beside the
 * outcome file (A11-135): the tracker plugin's create tool and attach tools (`TrackerWriting`). Creation only: `hook.ts` refuses any call with an input the plugin
 * names (an `id`, a relation that writes on another ticket) and an attachment to a ticket the run did not create. A build worker is granted none of them.
 * @param tools the tracker plugin's writing tools, by their names
 * @param tools.createTool the tool that creates a ticket
 * @param tools.attachTools the tools that attach a file to a ticket
 */
export const writerTools = ({ createTool, attachTools }: Pick<TrackerWriting, "createTool" | "attachTools">): readonly string[] => Object.freeze([createTool, ...attachTools]);
/**
 * Present beside the outcome file of a grill run that is waiting for the person (A11-129), written by the board: the question its agent asked, as
 * `{ "question": "...", "at": <ms> }`. The stop hook writes it when the agent ends its turn with no outcome, and the board shows it on the run's card.
 */
export const WAITING_FILE = "waiting.json";
/**
 * Where a grill run's outcome file is moved once it is a question, so the board does not read the same outcome again after the person answers
 * (A11-129). Only the board writes it.
 */
export const ASKED_FILE = "asked.json";
/**
 * Present beside the outcome file of a run on a machine with `tickets.drafts: false`, written by the pool before the worker starts. It lets the
 * PreToolUse hook allow `gh pr create` without `--draft`, and the marking of the run's own pull requests ready: a worker on such a machine opens its pull request ready for review, whatever round it is on, and no machine that keeps drafts may.
 */
export const READY_FILE = "ready-run";
/**
 * The pull requests a run opened while it ran, one address a line, beside the outcome file (A11-358). Only the PostToolUse hook writes it, from the command that created one and printed its address: the board reads it so a pull
 * request a run opened in another repository is the run's, and watched, even when the run never ended on an outcome that lists it. It is also what lets a `drafts: false` run mark one of them ready by its address.
 */
export const OPENED_FILE = "opened-pulls.jsonl";
/**
 * The skill the host file's `tickets.prReview` names, beside the outcome file as a JSON string, where the PreToolUse hook reads it. Absent when the
 * machine names none, and then the hook gates no push or pull request on a review (A11-86).
 */
export const PR_REVIEW_FILE = "pr-review.json";
/**
 * The hook's log of the pre-PR review gate, beside the outcome file: one line per event, `review` when the skill ran and `commit` when a commit
 * was made. A push or a pull request is refused unless its last line is `review`. Only the hook writes it, so no worker may (A11-86).
 */
export const PR_REVIEW_LOG_FILE = "pr-review-log";
/** What a publish run writes beside its outcome file: the messages it posted, as `{ "links": ["<message url>", ...] }`. The publisher contract names it (A11-158). */
export { PUBLISHED_FILE };
/** A publish run's brief. It lives in `publish-protocol.ts`, a leaf a publisher plugin's helpers reach without this file (HEY-92). */
export { publishBriefText } from "./publish-protocol.ts";

/**
 * How a review round waits on its own processes. It never waits on CI or on the review ({@link END_AT_PUSH}). A worker that ended its turn to wait on a process it started was read as a run that stopped: the Stop hook let the third stop through, the
 * agent went idle with no outcome, and the board parked the run mid-review (NBF-1463, 2026-10-16). So that wait is in the foreground.
 */
const OWN_PROCESS_WAIT = `Wait on a process you started yourself, such as a build or a test run, in the foreground, with a blocking command, and keep each Bash call under 10 minutes. Never end your turn to wait for it, and never wait with \`run_in_background\` or a background task: the board reads a turn that ends without an outcome file as a run that stopped. The one background wait the brief allows is a Monitor on a process you started detached (with \`nohup\`, \`&\`, \`setsid\` or a unit), since such a process wakes you when it ends only if a Monitor is armed on its PID or its log, such as \`until ! kill -0 <pid>; do sleep 5; done\`: write \`working\` for it only while that Monitor runs, since a bare \`working\` for a detached process is refused.`;

/**
 * What a review round does when no check has started on its head commit (A11-89). GitHub runs no `pull_request` workflow on a pull request that
 * conflicts with its base, so a worker that waited for one parked as "CI never started" and asked a person to re-run CI, which a merge of the base
 * clears and a re-run cannot. It reads the merge state first.
 */
const CHECKS_NOT_STARTED = `If you find that no check has started on your head commit, run \`gh pr view <url> --json mergeable,mergeStateStatus\` for each pull request first. GitHub runs no \`pull_request\` workflow on a pull request that conflicts with its base, so if it says CONFLICTING or DIRTY, merge the base branch in: \`git fetch\`, then \`git merge origin/<base>\` in its worktree. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, push, and end the round at the push. Never write \`needs-human\`, and never ask a person to re-run CI, for checks that did not start while the pull request is CONFLICTING or DIRTY. If it says UNKNOWN, GitHub is still computing it: the board reads it again. Do not wait for checks that have not started or have not finished, and do not write \`needs-human\` for them: they are not on the escalation list, and the board watches them.`;

/**
 * What a planner does with a ticket that is only a parent: an epic whose work is all in the tickets under it is not work for one run, so its plan
 * says so and points the person at the children, rather than planning a run of its own (A11-24, an epic, was handed to a person on 2026-10-17).
 */
const PARENT_ONLY_PLAN = "A ticket that is only a parent, an epic whose work is all in the tickets under it, gets no plan for a run of its own. Its plan says that it is only a parent, names the child tickets that hold its work, and suggests the person queues those children instead of a run on it.";

/**
 * When a worker writes `done`, `checked` and `needs-human` (A11-91). `done` completes the ticket on the board, so it is written only when every Done-when
 * item is verified and the evidence says what was seen. `checked` is for a run that found nothing to change and cannot write `done`: it says whether its
 * ticket is finished, which the board then closes, or what is left (HEY-273). `needs-human` puts the run in the board's Needs you and keeps its workspace open for an answer, so a worker that only found nothing to change
 * must not write it.
 */
const DONE_CHECKED_OR_NEEDS_HUMAN = [
  "Write `done` only when no code and no pull request is needed and **every Done-when item of the ticket is verified**: you ran or read what each item asks, and it holds. The `evidence` list has one line per Done-when item: what you ran or read, and what it showed (a command and its result, a link, a file and line). A prediction is not evidence: say what you saw, not what you expect. The board completes the ticket on your `done`. Never write `done` for a ticket with open sub-issues, which complete it, and never after you opened a pull request, whose merge completes the ticket.",
  "Write `checked` when you looked at what the ticket asks and nothing needs to change, but you cannot write `done`. Say in its reason what you checked and what you found, and say whether the ticket is finished. Write `\"finished\": true` only when nothing is left for anyone to do on it (it is superseded, say): the board then closes the ticket with your reason, unless it sees a plan step, an open pull request or an open sub-issue. Otherwise write `\"finished\": false` with `\"left\"`, what is left to do, and `\"who\"`, who acts on it: a Done-when item is not verifiable by you, or the ticket is only a parent whose work is all in its child tickets (name them, so the person queues them). The ticket then stays open.",
  "Write `needs-human` only for an item on the escalation list, with its id in `escalation`: it asks a person for an answer, and the run waits for one. Any other question you decide yourself and list under \"Decisions made without a person\" in the pull request body: it is not a reason to stop.",
].join("\n\n");

/**
 * What a worker does with a choice the ticket and the plan did not settle (A11-257, which replaced A11-134's stop). Nobody answers a worker, and a stop for a choice the plan could have settled reached the chairman for nothing: the worker
 * decides in line with the plan and the ticket's Decisions, and lists the choice in its pull request, unless it falls on the escalation list. A product decision is still what it was: what a person sees or does, what a control is called or does,
 * what happens on an empty or failed state, or a trade-off between two behaviours the ticket names.
 */
const WORKER_DECISIONS = `${ESCALATION_RULE}\n\nA choice the plan and the ticket leave open, a product one or a technical one, is made in line with the plan and the ticket's Decisions, and listed in the pull request body under the heading "Decisions made without a person", as \`Technical:\` or \`Product:\` with its reason, so the reviewer checks it against the code. A product decision is what a person sees or does, what a control is called or does, what happens on an empty or failed state, or a trade-off between two behaviours the ticket names.`;

/**
 * What a planner does with a decision (A11-257, which replaced A11-134's rule that a product decision ends in a `QUESTION.md`). "The planner should have already planned anything out": it settles everything that is not on the escalation
 * list, taking the option it would have recommended, and writes each decision in the plan for the worker and the reviewer, which both treat the plan's decisions as binding. A screen's behaviour is settled the same way, under
 * `**Behaviour:** settled by the planner`; the plan check refuses a screen plan without it (`missingBehaviour`, `open-decisions.ts`).
 */
const PLANNER_DECISIONS = `${ESCALATION_RULE}\n\nYou decide everything that is not on the list yourself, from the boards, the code, the ADRs and the ticket's Decisions, so that a worker finds it settled in the plan and has nothing to ask. Where you would have recommended an option, take it. That covers a product decision, a wording question, an open line in the ticket such as "decide whether ...", and a screen's behaviour: there is no behaviour grill to wait for. A \`QUESTION.md\` is written only for an item on the list, and starts with \`**Escalation:** <id>\`; the plan check refuses one that does not. A decision of the ticket's that your plan cannot follow is the \`contradicts\` item: stop with a \`QUESTION.md\` that starts \`**Escalation:** contradicts\`, rather than a plan with a \`Conflicts:\` bullet. The plan records its decisions in a \`## Key decisions\` section and in its \`## Decisions made without a person\` section, which a worker and a reviewer are bound by. Each bullet of the second starts with \`Technical:\` or \`Product:\` and gives its reason; a \`Product:\` bullet is no defect. When the work changes a screen and the ticket has no \`**Behaviour:** settled\` line, the plan carries the line \`**Behaviour:** settled by the planner\`, followed by each behaviour decision with its reason: what the person sees, what each control does, and what happens on an empty and a failed state. The board refuses the plan of a screen ticket without that line.`;

/**
 * A worker's proposed edit to its ticket's own text (A11-91). The board never changes the ticket on the worker's word: a person applies the edit on the
 * board, and the board refuses it when the ticket has changed since the worker read it.
 */
const PROPOSE_EDIT = "A ticket's own title or description may be what is wrong: it names the wrong thing, or a Done-when item cannot be verified as it is written. Then propose the correction in the same outcome, as `\"edit\"`: a `title`, the whole `description` it should have, or both (a field you leave out stays as it is), and a `why` that says what is wrong with the text and what you found that shows it. The board does not change the ticket: a person applies the edit on the board. Propose an edit only to correct the text, never to narrow what the ticket asks.";


/**
 * The brief's paragraph for a plan with numbered steps (A11-219): the board shows the step the run is on, from the `currentStep` its worker writes in the outcome file as it moves on. A `working` written for it is a
 * progress note, written and carried on from in the same turn, so it says it is the one `working` that is not about background work.
 */
const STEP_NOTES = "The plan has numbered steps, and the board shows which one you are on. As you begin each step, write the outcome file with `{ \"kind\": \"working\", \"reason\": \"<the step you are on>\", \"currentStep\": <N> }` and carry on in the same turn. That is the one `working` that is not about background work: it is only a progress note, and your turn still ends on a real outcome, which may carry `currentStep` too. `currentStep` is a whole number of 1 or more, the number of the plan's step.";

/**
 * When a worker writes `working` rather than `needs-human` (A11-80). A worker that ends its turn while its own background work runs on, a long
 * Ansible run watched by a Monitor say, must still write an outcome, and `needs-human` put the run in Needs you though nothing was asked of
 * anyone. `working` keeps the run In progress, with its reason as the run's note. It is never a way to park a question: that is `needs-human`.
 */
const WORKING_OR_NEEDS_HUMAN = "To wait for a fleet job, a CI run, a pull request, a ticket or a fleet lease, declare it: write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": [ { \"fleetJob\": \"<id>\" } | { \"ciRun\": \"<owner/repo>#<runId>\" } | { \"pullRequest\": \"<url>\", \"until\": \"merged|reviewed\" } | { \"ticket\": \"<KEY>\", \"until\": \"done\" } | { \"fleetLease\": \"<holder or label>\" } | { \"fleet\": \"free\" } ], \"until\": \"<ISO time>\" }` and END YOUR TURN. The board reads each event itself and prompts you once, when all of them have finished or any has failed, saying what happened (a job's state and results path, a run's conclusion), and once more if `until` passes with some still pending; act on that prompt and do not declare the same wait again. A lease wait takes no `until`: `{ \"fleetLease\": \"A11-794\" }` is over when no lease has that exact holder (`fleet-jobs:<job id>`) or that exact label (a job's label is its ticket key), and `{ \"fleet\": \"free\" }` when no `capture` or `maintain` lease is held (`read` leases are shared and do not count). When you need only the boxes of another ticket's job, wait on its lease, not on the ticket: a ticket wait holds you until the whole ticket is done, its report included. The board reads a lease wait as it reads a fleet job and keeps you in your pane. A `ticket` wait ends your turn like the others: the board records that ticket as a blocker of yours, closes your run and queues the ticket behind it, and resumes your own session once that ticket is done, so you never hold the wait in your pane and never keep your files while you wait. `until` is optional here too (3 hours after you wrote the file when there is none). When you need only one job or one artifact of a CI run, not the whole run, wait on that: `{ \"ciRun\": \"<owner/repo>#<runId>\", \"job\": \"<job name>\" }` is over when the job ends, whatever its conclusion, and `{ \"ciRun\": \"<owner/repo>#<runId>\", \"artifact\": \"<artifact name>\" }` when the run's latest attempt has uploaded it, and you are told if the run ends without it. An artifact from an older attempt does not count, so after \"Re-run failed jobs\" do not wait on an artifact of a job that was not run again. Never write a loop, a `sleep`, an `until` or `while` poll or a `pgrep -f` to wait for any of these: a loop that can never end sleeps the run for hours, and the board does the waiting for you. Otherwise, write `working` only while your own background work (a background shell, a Monitor or a background agent) is genuinely still running and will wake you when it finishes. Say in its reason what is running and what you will do when it ends. Before a long wait, write `{ \"kind\": \"working\", \"reason\": \"...\", \"waitingOn\": \"<what>\", \"until\": \"<ISO time>\" }`: the board shows the run as waiting on background work until `until`, which is a time still ahead when you write it (3 hours after you wrote the file when there is no `until`), and prompts you once when `until` passes, then marks it stalled if you stay idle and write nothing newer, naming what it waited on. The board keeps the run In progress, and marks it stalled if you stay idle too long with no newer outcome and no such wait. When the work wakes you, finish, and write the outcome file again with how the run ended, or with `working` again if more of it is still running. Never write `working` to park a question or to wait on a person: that is `needs-human`. A process you started detached is not background work of yours until a Monitor holds it: it wakes nothing when it ends, so arm a Monitor on its PID or its log (`until ! kill -0 <pid>; do sleep 5; done`) before you write `working`, or wait for it in the foreground. A `working` with no declared events and no shell, Monitor or background agent running is refused: nothing will wake you.";

/** The folder in the ticket's own directory that a planning run writes its plan's files in, for the board to attach. */
export const PLAN_DIR = "plan";
/** What a batch planning run leaves in a ticket's folder, in place of its plan, when only a person can settle the plan. */
export const QUESTION_FILE = "QUESTION.md";
/** A batch planning run's order: each ticket's repository, and the tickets of the batch it waits on (`batch-order.ts`). */
export const ORDER_FILE = "order.json";

/**
 * What a planning run may not do, beside the machine's own refusals: it reads the repositories and changes none. The git and `gh pr` rules are matched against the calls a command runs, so a search
 * that names one is a read. A command the reader cannot follow is matched as text as well (`unread-commands.ts`).
 */
export const PLANNING_DENY: readonly DenyRule[] = Object.freeze([
  { pattern: "\\bgit(?:\\s+-[Cc]\\s+\\S+|\\s+-[\\w-]+(?:=\\S+)?)*\\s+(?:commit|push|checkout|switch|worktree|add|reset|restore|stash|merge|rebase|cherry-pick|am|apply|rm|mv|clean|tag)\\b",
    reason: "a planning run changes no repository: it reads them, and writes its plan's files and nothing else", readsCalls: true },
  { pattern: "\\bgh\\s+pr\\s+(?:create|edit|ready|merge|close|comment|review)\\b", reason: "a planning run opens and changes no pull request: a worker does, once the plan is attached", readsCalls: true },
  { pattern: "ticket:worktree", reason: "a planning run makes no worktree: it reads the repositories as they are" },
]);

/** The ticket a worker's ticket is part of, and the paths of its downloaded files. */
export type ParentTicket = Readonly<{ ticket: Ticket; attachments: readonly string[] }>;

/** How a run recorded as stacked opens its pull request, on a machine that keeps drafts and on one that does not (A11-116): with no `--base`, since a pull request is based on the default branch (HEY-184). */
const STACK_OPENED_AS_DRAFT = "`gh pr create --draft`";
const STACK_OPENED_READY = "`gh pr create`, ready";

/**
 * One stacked base as the brief lists it: its pull request when it has one, or its pushed branch when it has none yet. PURE.
 * @param base one blocker the run is stacked on
 * @param base.key the blocker's ticket key
 * @param base.url the blocker's pull request, or null when it has none yet
 * @param base.repo the repository its branch is pushed in
 * @param base.branch the branch the run builds on
 */
const stackLine = ({ key, url, repo, branch }: StackBase): string => (url === null
  ? `- ${key}: its branch \`${branch}\` is pushed in \`${repo}\`; there is no pull request yet`
  : `- ${key}: ${url}, on branch \`${branch}\``);

/**
 * The host file's `tickets.planner.run` with the tickets it plans, comma-separated, and the folder their plans go in filled in.
 * @param run the host file's `tickets.planner.run` text, with its placeholders
 * @param keys the keys of the tickets the planner plans
 * @param dir the folder the plans go in
 */
const plannerInstruction = (run: string, keys: readonly string[], dir: string): string =>
  run.replaceAll("{keys}", keys.join(", ")).replaceAll("{key}", keys.join(", ")).replaceAll("{dir}", dir);

/**
 * The `clones` keys, each quoted, for a brief that asks for one of them by name.
 * @param clones the host file's clones: each repository's key and its checkout path
 */
const cloneNames = (clones: Readonly<Record<string, string>>): string => Object.keys(clones).map((name) => `\`${name}\``).join(", ");

/**
 * What a planner is told of a ticket's repository: its project's, from the address in the project's summary (`project-repo.ts`), which is the default for
 * its `repo` unless the work belongs in another repository. A project naming none leaves the choice to the planner. PURE.
 * @param ticket the ticket whose project names the repository
 * @param clones the host file's clones: each repository's key and its checkout path
 * @param uncloned the organisation's repositories with no clone on this machine
 */
const projectRepoLine = (ticket: Ticket, clones: Readonly<Record<string, string>>, uncloned: readonly string[] = []): string => {
  const repo = repoOfProject(ticket.projectSummary, [...Object.keys(clones), ...uncloned]);
  const project = ticket.project === null ? "No project" : `Its project, ${ticket.project},`;
  return repo === null
    ? `${project} names no repository on this machine, so the plan names the one its work lands in.`
    : `${project} names the repository \`${repo}\`: the plan's \`repo\` is \`${repo}\` unless the work belongs in another repository, which the plan names.`;
};

export const reposText = (clones: Readonly<Record<string, string>>): string => Object.entries(clones).map(([name, path]) => `- \`${name}\` at \`${path}\``).join("\n");

/**
 * The organisation's live repositories this machine has no clone of (A11-355), for a planner to choose from beside the clones: the board clones one when a plan names it, so a ticket whose work belongs in a repository nobody cloned is planned
 * into it. Empty when there are none, or the organisation could not be listed. PURE.
 * @param uncloned the names of the organisation's repositories with no clone on this machine
 */
const unclonedText = (uncloned: readonly string[]): string => (uncloned.length === 0 ? "" : `

These repositories of the organisation are not cloned on this machine yet. They are as good a choice as the ones above: name one, and the board clones it before a worker starts. You cannot read them, so plan from the ticket.

${uncloned.map((name) => `- \`${name}\``).join("\n")}`);

/**
 * The feedback line for a pull request that conflicts with its base, as `pool.ts` writes it into a round's feedback. `CONFLICT_LINE` finds it there,
 * so a round whose feedback names a conflict is briefed to merge the base in first.
 * @param url the pull request's address
 * @param base the base branch it conflicts with, or null when it is not known
 */
export const conflictLine = (url: string, base: string | null): string => `${url} conflicts with its base branch ${base ?? "unknown"}.`;

export const CONFLICT_LINE = /conflicts with its base branch/;

/** One conflict sentence, as `conflictLine` writes it: the pull request's address, then its base branch. */
const CONFLICT_SENTENCE = /\S+ conflicts with its base branch \S+\./g;

/**
 * The conflict lines a text names, one per line, or null when it names none. PURE.
 * @param text the feedback text to search
 */
export function conflictsIn(text: string): string | null {
  const found = text.match(CONFLICT_SENTENCE);
  return found === null ? null : found.join("\n");
}


/**
 * The planning run's brief, as markdown: plan the ticket with this machine's planner, change no code, and leave the plan's files in `planDir`
 * for the board to attach. `run` is the host file's `tickets.planner.run`, with the ticket and the folder filled in. `replaced` is why the board replaced the run's planner with this fresh one, when it did.
 * @param brief the planning run's inputs, as one object
 * @param brief.ticket the ticket to plan
 * @param brief.ticketDir the ticket's own folder, where the outcome file goes
 * @param brief.planDir the folder the plan's files go in
 * @param brief.attachments the paths of the ticket's downloaded files
 * @param brief.parent the parent ticket and its files, or null for a ticket with no parent
 * @param brief.clones the host file's clones: each repository's key and its checkout path
 * @param brief.uncloned the organisation's repositories with no clone on this machine
 * @param brief.run the host file's planner command, with the ticket and the folder filled in
 * @param brief.notes the host file's notes on how this machine works
 * @param brief.connectors the connector tools the run may call
 * @param brief.read the ticket as it was read, when it was read
 * @param brief.comments the ticket's comments, when they were read
 * @param brief.blockers the tickets the ticket waited on
 * @param brief.findings the saved files of what the blockers' merged pull requests found
 * @param brief.closed the closed work the plan keeps out of its scope
 * @param brief.claims the paths other tickets hold
 * @param brief.replan the replan the board asked for, when it did
 * @param brief.lessons the lessons of the repository the ticket is planned for, read as the run starts while tickets.lessons is on; none otherwise
 * @param brief.replaced why the board replaced the planner with this fresh one, when it did
 */
export function planBriefText({ ticket, ticketDir, planDir, attachments, parent = null, clones, uncloned = [], run, notes, connectors = [], read, comments, blockers = [], findings = [], closed = [], claims = [], replan, replaced, lessons = [] }: {
  ticket: Ticket; ticketDir: string; planDir: string; attachments: readonly string[]; parent?: ParentTicket | null;
  clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; claims?: readonly HeldClaim[]; replan?: Replan;
  lessons?: readonly RepoLessons[];
  replaced?: string;
}): string {
  const repos = reposText(clones);
  const instruction = plannerInstruction(run, [ticket.key], planDir);
  return `# Plan ${ticket.key}: ${ticket.title}

${replacedText(replaced)}You are an unattended planner. Nobody will answer a question. Plan this ticket, and change no code: make no worktree, commit, push or pull request. A worker implements the plan once the board has attached it to the ticket.

## The ticket

${ticket.url}

${readLine(read)}${ticket.description.trim() || "(no description)"}

${projectRepoLine(ticket, clones, uncloned)}
${ticketCommentsText(comments, ticket, "plan")}
## Files from the ticket

${filesText(attachments)}
${parentText(parent)}${findingsText(blockers, findings)}${closedWorkText(closed, "plan")}${replanText(replan)}
## The repositories on this machine

Read them to plan, but never change them, commit in them or change their branches:

${repos}${unclonedText(uncloned)}

${claimsSection(claims)}${lessonsText(lessons, "planner")}
## What to do

${instruction}

${PARENT_ONLY_PLAN}

${PLANNER_DECISIONS}

${PLANNER_SCOPE_RULE}

${BLOCKED_BY_RULE}

${PLANNER_TICKET_DECISIONS}

${PLANNER_EVIDENCE_BUDGET_RULE}

${MOVE_RULE}

${AFTER_MERGE_CHECKS_RULE}

${MISSING_SKILL}

${STALLING_COMMANDS}

The plan's files go in \`${planDir}\`, and nowhere else. The board attaches each one to the ticket under its file name. Write only markdown files there, each 1 MB or less: anything else stops the board attaching any of them.

${PATHS_RULE}
${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${outcomeExamples(["planned", "needs-human"])}
\`\`\`

Write \`planned\` only when the plan's files are in \`${planDir}\`. A person may answer you here after a \`needs-human\` outcome. If one does, finish the plan with what they said, and write the outcome file again as the last thing you do.
`;
}

/**
 * A ticket's downloaded files as a list, with the order to read them first, or "None.".
 * @param attachments the paths of the downloaded files
 */
function filesText(attachments: readonly string[]): string {
  if (attachments.length === 0) return "None.";
  return `Read every file here before you start. A plan among them is the agreed approach, so follow it.\n\n${attachments.map((path) => `- \`${path}\``).join("\n")}`;
}

/**
 * The parent's section of the brief, or nothing for a ticket with no parent. Its description is quoted, so its own headings, such as its acceptance
 * criteria for every part, cannot read as the worker's.
 * @param parent the parent ticket and its downloaded files, or null for a ticket with no parent
 */
function parentText(parent: ParentTicket | null): string {
  if (parent === null) return "";
  const { ticket, attachments } = parent;
  return `
## The parent ticket

${ticket.key}: ${ticket.title}

${ticket.url}

Your ticket is one part of ${ticket.key}, and its description covers every part. Do only your ticket's part, and follow each decision of the parent's that applies to it.

${quoted(ticket.description)}

### Files from ${ticket.key}

${filesText(attachments)}
`;
}

/**
 * The section that carries a ticket's comments (`ticket-comments.ts`), or nothing for a caller that read none. PURE.
 * @param comments the comments the ticket was read with, or undefined for a caller that read none
 * @param ticket the ticket the comments are on
 * @param audience who the section is written for: the plan, or the pull request
 * @param heading the section's own heading, when it has one
 */
function ticketCommentsText(comments: CommentsRead | undefined, ticket: Ticket, audience: "plan" | "pull request", heading?: string): string {
  return comments === undefined ? "" : commentsText(comments, { url: ticket.url, audience, heading });
}

/** One ticket of a batch, as its planning brief names it: the ticket, its downloaded files, and the ticket it is part of. */
export type BatchTicket = Readonly<{ ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[] }>;

/**
 * A batch planning run's brief, as markdown: plan every ticket in `tickets` in one run, change no code, and leave a folder of plan files (or a
 * question) per ticket, and the batch's order, in `planDir`. `runDir` holds the run's outcome file. `run` is the host file's
 * `tickets.planner.run`, with the tickets and the folder filled in.
 * @param brief the batch's inputs, as one object
 * @param brief.tickets the tickets the batch plans, each with its files and its parent
 * @param brief.runDir the folder that holds the run's outcome file
 * @param brief.planDir the folder the batch's plans and order go in
 * @param brief.clones the host file's clones: each repository's key and its checkout path
 * @param brief.uncloned the organisation's repositories with no clone on this machine
 * @param brief.run the host file's planner command, with the tickets and the folder filled in
 * @param brief.notes the host file's notes on how this machine works
 * @param brief.connectors the connector tools the run may call
 * @param brief.claims the paths other tickets hold
 * @param brief.lessons the lessons of the repositories the batch's tickets are planned for, read as the run starts while tickets.lessons is on; none otherwise
 */
export function batchPlanBriefText({ tickets, runDir, planDir, clones, uncloned = [], run, notes, connectors = [], claims = [], lessons = [] }: {
  tickets: readonly BatchTicket[]; runDir: string; planDir: string; clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; claims?: readonly HeldClaim[];
  lessons?: readonly RepoLessons[];
}): string {
  const keys = tickets.map(({ ticket }) => ticket.key);
  return `# Plan ${keys.length} tickets together: ${keys.join(", ")}

You are an unattended planner. Nobody will answer a question. A person queued these tickets together, so they are likely linked: plan them as one batch, and change no code. Make no worktree, commit, push or pull request. A worker implements each plan once the board has attached it to its ticket.
${tickets.map((member) => batchTicketText(member, clones, uncloned)).join("")}
## The repositories on this machine

Read them to plan, but never change them, commit in them or change their branches:

${reposText(clones)}${unclonedText(uncloned)}

${claimsSection(claims, BATCH_CLAIMS_BULLET)}${lessonsText(lessons, "planner")}
## What to do

${plannerInstruction(run, keys, planDir)}

${PARENT_ONLY_PLAN}

${PLANNER_DECISIONS}

${PLANNER_SCOPE_RULE}

${PLANNER_TICKET_DECISIONS}

${PLANNER_EVIDENCE_BUDGET_RULE}

${MOVE_RULE}

${AFTER_MERGE_CHECKS_RULE}

${MISSING_SKILL}

${STALLING_COMMANDS}

## Where the plans go

Write everything in \`${planDir}\`, and nowhere else:

- \`${planDir}/<KEY>/\` for each ticket above holds that ticket's plan files, or a \`${QUESTION_FILE}\` when its plan needs an item of the escalation list. The board attaches each plan file to its own ticket under its file name. Write only markdown files there, each 1 MB or less: anything else stops the board attaching that ticket's plan. A question about one ticket does not stop the others, so plan the rest. ${PATHS_RULE}
- \`${planDir}/${ORDER_FILE}\` is one object with an entry for each ticket: \`{ "<KEY>": { "repo": "<repository>", "after": ["<KEY>", ...], "wait": "merged" } }\`, where \`wait\` is optional and changes nothing (HEY-184). \`repo\` is the repository the ticket's work lands in, or \`null\` for a ticket with a question. A ticket's \`repo\` is its project's repository, named with it above, unless its work belongs in another repository. It must be exactly one of these names, which are the host file's \`clones\` keys: ${cloneNames(clones)}${uncloned.length === 0 ? "" : `, or one of the repositories of the organisation that are not cloned yet, which the board clones for you: ${uncloned.map((name) => `\`${name}\``).join(", ")}`}. A name is not the folder its checkout sits in, so never take a \`repo\` from a path: the board refuses any other name, and hands that ticket to a person. \`after\` names the tickets of this batch whose work it needs first. Name only tickets of this batch, never the ticket itself, and make no cycle. The board records each one in the tracker as blocking the ticket, and its worker starts only once they are done, or, where it stacks on one, on that one's branch.

How \`wait\` says how a ticket waits on each ticket in its \`after\`:

- A ticket waits until every ticket in its \`after\` has merged, in the same repository or another, and then starts on the default branch. Its pull request is based on the default branch: GitHub will not auto-merge a pull request stacked on another's (HEY-184), so the board starts no stacked run, and \`wait\` no longer changes that. \`"wait": "merged"\` and no \`wait\` mean the same. Where a plan says "wait until X merges", that is what the board does already.
- Order a ticket after another only when it needs that ticket's code, or both must change the same file. Tickets whose paths do not overlap get no \`after\` and run side by side: a shared folder, or the same area of the code, is no reason to order them. The board holds back a run whose paths overlap a run already in progress, so \`after\` is what keeps two tickets that change one file in turn, and a folder two tickets of the batch both claim is sent back once until each claims its own files.
${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
## The outcome file

Write \`${runDir}/${OUTCOME_FILE}\` as the last thing you do, after every plan, question and \`${ORDER_FILE}\`, with exactly one of:

\`\`\`json
${outcomeExamples(["planned", "needs-human"])}
\`\`\`

Write \`planned\` once every ticket has its plan files or its \`${QUESTION_FILE}\`. A \`needs-human\` outcome hands every ticket of the batch back to a person, so write it only when no ticket can be planned without an item of the escalation list, and name the item in \`escalation\`. A person may answer you here after a \`needs-human\` outcome, and after a \`planned\` one that leaves a \`${QUESTION_FILE}\`: the board keeps this terminal open for them. If one does, finish the plans with what they said: once a person answers a ticket's question, replace that ticket's \`${QUESTION_FILE}\` with its plan files, and write the outcome file again as the last thing you do.
`;
}

/**
 * One ticket's section of a batch's brief. Its description is quoted, as a parent's is, so its headings cannot read as the brief's.
 * @param member one ticket of the batch, with its files, its parent and what was read of it
 * @param member.ticket the ticket
 * @param member.attachments the paths of the ticket's downloaded files
 * @param member.parent the parent ticket and its files, or null
 * @param member.read the ticket as it was read, when it was read
 * @param member.comments the ticket's comments, when they were read
 * @param member.blockers the tickets the ticket waited on
 * @param member.findings the saved files of what the blockers' merged pull requests found
 * @param member.closed the closed work the plan keeps out of its scope
 * @param clones the host file's clones: each repository's key and its checkout path
 * @param uncloned the organisation's repositories with no clone on this machine
 */
function batchTicketText({ ticket, attachments, parent, read, comments, blockers = [], findings = [], closed = [] }: BatchTicket, clones: Readonly<Record<string, string>>, uncloned: readonly string[]): string {
  const parentPart = parent === null ? "" : `
### ${ticket.key} is part of ${parent.ticket.key}: ${parent.ticket.title}

${parent.ticket.url}

${quoted(parent.ticket.description)}

#### Files from ${parent.ticket.key}

${filesText(parent.attachments)}
`;
  return `
## ${ticket.key}: ${ticket.title}

${ticket.url}

${readLine(read)}${quoted(ticket.description)}

${projectRepoLine(ticket, clones, uncloned)}
${ticketCommentsText(comments, ticket, "plan", `### Comments on ${ticket.key}`)}
### Files from ${ticket.key}

${filesText(attachments)}
${parentPart}${findingsText(blockers, findings).replace(/^\n## /, "\n### ")}${closedWorkText(closed, "plan").replace(/^\n## /, "\n### ")}`;
}

/** The bullet the batch brief adds to its section on the paths other tickets hold: its own tickets are held against each other. */
const BATCH_CLAIMS_BULLET = `- **The tickets of this batch are held against each other the same way:** a folder two of them claim is sent back once, unless \`${ORDER_FILE}\` orders them.\n`;

/**
 * The brief's section on the paths other tickets hold and how to plan beside them (A11-212): the list, printed from the same array the board writes to the run's claims file, and the rules that keep tickets side by side.
 * `extra` is a bullet added after the rules. PURE.
 * @param claims the paths other tickets hold
 * @param extra a bullet added after the rules, or nothing
 */
function claimsSection(claims: readonly HeldClaim[], extra = ""): string {
  return `## Paths other tickets hold

Every other ticket queued or running holds these paths. The board holds this ticket back for any file it shares with one of them, so plan it to run beside them:

${claimsText(claims)}

- **Claim the narrowest paths that hold the change:** files, or a folder only this ticket writes into. Never a shared parent such as a repository's whole \`test/\` or \`captures/\`. The board refuses a plan that claims a folder another queued or running ticket writes into, and names the narrower paths to use.
- **Plan around the held paths where the design allows:** per-feature folders, per-feature test data beside its tests, and no edit to a shared registration point that another ticket already prepared. Say in the plan, under \`## Overlaps that remain\`, which held paths it still shares and why.
- **A shared integration point many tickets would edit** (a route table, a registry, a fixtures file) is named in the plan of the ticket that first creates it. That ticket prepares it, with per-feature entries or placeholders, so later tickets do not edit it.
- **Steps:** prefer steps that can be worked side by side over a chain. A step depends on another only when it needs that step's code, never just because they touch the same folder. The board queues a ticket's next step after the last one has merged, so "side by side" is between tickets, and between a step and the tickets beside it: give each step only the paths it needs.
${extra}`;
}

/**
 * What every plan says of the paths its work touches, in its one `## Paths` section: the board's overlap wait reads it (`overlap.ts`), and `pr:open`
 * reads it as the Region its pull request's diff is checked against (A11-125). The board holds back a ticket whose paths overlap a run in progress, so
 * the list must be complete. A plan in numbered steps also lists each step's own paths in its step section, which is all the board holds for a run on that step (A11-175).
 */
const PATHS_RULE = "Each plan file ends with a `## Paths` section listing every file or directory its work will change, one bullet each, as `- \`<repo>:<path>\``: `<repo>` is one of the repository names above, and a path ending in `/` names a directory. That one section is what the board's overlap wait and `pr:open` both read, so list the narrowest paths that hold the work, and no more: each file the work changes, or a folder only this ticket writes into. Do not list `.acceptance/` or `.changeset/`: the board ignores them, and a pull request needs them whatever the plan says. A plan delivered in numbered steps, one pull request each, gives each step a `### Step <N> of <M>: <title>` section that ends with that step's own `- \`<repo>:<path>\`` bullets: the board holds only the current step's paths and its open pull requests' files, and gives a reviewer that step's section. `## Paths` still lists every path of every step, because `pr:open` reads it as the Region.";

/** Step 7 of the brief on a machine with no design tool, the default: a worker declines a design gate's check, and says so in the pull request body. */
const DESIGN_CHECK_DECLINED = "7. If a design gate asks for a design check, decline it with \"unattended worker, no design tool access\" and say so in the pull request body.";

/** Step 7 of the brief on a machine with `tickets.designTools: true`: a worker does the check, and declines it only when a design tool call is refused. */
const DESIGN_CHECK_DONE = "7. If a design gate asks for a design check, do it: read the design's values with the design tool, measure your result in the running app, look at the design node, and fill in the check the gate gives you. Decline it only when a design tool call is refused, quoting the refusal in the pull request body.";

/**
 * The brief, as markdown. `worktreeCommand` is the full command line that makes a worktree, short of the repository's name, and `prOpenCommand` the one
 * that opens a pull request (`pr:open`). `notes` is the host
 * file's `tickets.brief`, how workers behave on this machine, and `connectors` its `tickets.connectors`. `blockers` are the tickets this one
 * waited on, and `stackedOn` the ones it starts on top of. `drafts` false (`tickets.drafts`) has the worker open its pull requests ready for review.
 * `prReview` is the skill `tickets.prReview` names, which the worker runs on its whole diff before any push or pull request, or null for none.
 * `keywords` are the two words the tracker reads a pull request's body by (`source.ts`), which the brief names; a source without its own gets the defaults.
 * `stepBase` is the open pull request of the step before this run's, when the run is stacked on it (A11-557): the brief then says so, and how to make the worktree and open the pull request on it.
 * `continues` is what merged and what remains, for a run a person's Queue started for work no numbered step names (HEY-225): the brief says to build only that.
 * `numberedSteps` is true when the run's plan numbers its steps, which has the worker write the step it is on in its outcome file (A11-219).
 * `localReviewCommand` is the command that runs the reviewer on the worker's local diff (`ticket:review-local`), given when the machine has `tickets.localReview: true` (A11-440); absent, the brief asks for no such review.
 * `replaced` is why the board replaced the run's agent with this fresh one (A11-490), when it did: the brief opens with it, and with where the earlier agent's work is. `released` lists the tickets the run no longer waits on (HEY-248): the brief says which, and what ended each wait.
 * The worker chooses the repository and finds its commands itself: each repository's CLAUDE.md or AGENTS.md names how to install, test and typecheck it, so nothing about a repository is declared in the code or the host file.
 * @param brief the run's inputs, as one object
 * @param brief.ticket the ticket the worker works on
 * @param brief.folder the ticket's own folder, where the worker starts
 * @param brief.ticketDir the ticket's folder on the board, where the outcome file goes
 * @param brief.attachments the paths of the ticket's downloaded files
 * @param brief.parent the parent ticket and its files, or null for a ticket with no parent
 * @param brief.blockers the tickets this one waited on
 * @param brief.stackedOn the blockers whose branches this run is stacked on
 * @param brief.overlapStack the run this one is stacked on for the files they share, when it is
 * @param brief.steps the plan steps already merged
 * @param brief.continues what merged and what remains, for a run a person queued for what is left of a merged partial run
 * @param brief.stepBase the open pull request of the step before this run's, when the run is stacked on it
 * @param brief.clones the host file's clones: each repository's key and its checkout path
 * @param brief.worktreeCommand the command that makes a worktree, short of the repository's name
 * @param brief.prOpenCommand the command that opens a pull request
 * @param brief.notes the host file's notes on how this machine's workers behave
 * @param brief.connectors the connector tools the run may call
 * @param brief.planned whether the plan was written by an unattended planning run, not agreed with a person
 * @param brief.drafts whether the run opens its pull requests as drafts
 * @param brief.designTools whether the run does the design check, rather than declining it
 * @param brief.capture whether the run captures the pages its change alters
 * @param brief.prReview the pre-PR review skill the run runs before a push, or null for none
 * @param brief.keywords the two words the tracker reads a pull request's body by
 * @param brief.repo the repository the plan names for the work, or null
 * @param brief.read the ticket as it was read, when it was read
 * @param brief.comments the ticket's comments, when they were read
 * @param brief.findings the saved files of what the blockers' merged pull requests found
 * @param brief.closed the closed work the brief keeps out of its scope
 * @param brief.numberedSteps whether the plan numbers its steps
 * @param brief.opened the pull requests the run opened earlier
 * @param brief.held why the run is held back, when it is
 * @param brief.released the waits the board let the run go from
 * @param brief.lost when the board found the run lost in a restart and queued it again, the section that says its worktree holds the earlier run's work
 * @param brief.replaced why the board replaced the run's agent with this fresh one, when it did
 * @param brief.localReviewCommand the command that runs the reviewer on the worker's local diff, when the machine has one
 * @param brief.lessons the lessons of the run's repositories, read as it starts while tickets.lessons is on; none otherwise
 */
export function briefText({ ticket, folder, ticketDir, attachments, parent = null, blockers = [], stackedOn = [], overlapStack, steps = [], continues, stepBase, clones, worktreeCommand, prOpenCommand, notes,
  connectors = [], planned = false, drafts = true, designTools = false, capture = false, prReview = null, keywords = DEFAULT_KEYWORDS, repo = null, read, comments, findings = [], closed = [], numberedSteps = false, opened = [], held, released = [], lost, replaced, localReviewCommand, lessons = [] }: {
  ticket: Ticket; folder: string; ticketDir: string; attachments: readonly string[]; parent?: ParentTicket | null; blockers?: readonly Blocker[];
  stackedOn?: readonly StackBase[]; overlapStack?: OverlapStackRecord; steps?: readonly MergedStep[]; continues?: Continues; stepBase?: StepBase; clones: Readonly<Record<string, string>>; worktreeCommand: string; prOpenCommand: string; notes?: string;
  connectors?: readonly string[]; planned?: boolean; drafts?: boolean; designTools?: boolean; capture?: boolean; prReview?: string | null; keywords?: Keywords; repo?: string | null;
  read?: TicketRead; comments?: CommentsRead; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; numberedSteps?: boolean; opened?: readonly OpenedPull[]; held?: string; released?: readonly ReleasedWait[];
  lost?: number;
  replaced?: string;
  localReviewCommand?: string;
  lessons?: readonly RepoLessons[];
}): string {
  const stacked = new Set(stackedOn.map(({ key }) => key));
  const repos = Object.entries(clones).map(([name, path]) => `- \`${name}\` at \`${path}\``).join("\n");
  return `# ${ticket.key}: ${ticket.title}

${heldText(held)}${releasedWaitText(released)}${lostText(lost)}${replacedText(replaced)}You are an unattended worker. Nobody will answer you in this run. Decide anything that is not on the escalation list yourself, in line with the plan and the ticket's Decisions, and list each such choice under "Decisions made without a person" in the pull request body. End with \`needs-human\` only for an item on the list, naming its id.

${WORKER_DECISIONS}

${PLAN_DEVIATION}

${TICKET_DECISIONS}

${RELAY_DECISION}

${SCOPE_RULE}

${LIVE_CHECK_RULE}

## The ticket

${ticket.url}

${readLine(read)}${ticket.description.trim() || "(no description)"}
${ticketCommentsText(comments, ticket, "pull request")}
## Files from the ticket

${filesText(attachments)}
${parentText(parent)}${blockersText(blockers.filter(({ key }) => !stacked.has(key)), findings)}${stackText(stackedOn, worktreeCommand, drafts ? STACK_OPENED_AS_DRAFT : STACK_OPENED_READY, overlapStack)}${stepsText(steps, { base: stepBase, worktreeCommand, opening: drafts ? STACK_OPENED_AS_DRAFT : STACK_OPENED_READY })}${continuesText(continues, ticket.key, keywords.closing)}${openedText(opened)}${closedWorkText(closed, "pull request")}
## Where the work lands: you decide

You are in this ticket's own folder, \`${folder}\`. These are the repositories on this machine, checked out by the person you work for. Read them, but never commit or change branches in them:

${repos}

1. From the ticket, decide which repository the fix belongs in. ${repo === null ? "" : `The ticket's plan, project or an earlier run names \`${repo}\`, so its work lands there unless it belongs in another of these repositories: then name that one. `}A ticket may name a repository that has since been retired or moved into another one: check where the code lives now, and use that. If the fix belongs in none of these (a backend service, a plugin, another team's code), change nothing and write a \`wrong-repo\` outcome naming where it belongs. When it belongs in another repository of the organisation, name it as \`owner/repo\`: the board clones it if this machine has not, and starts you again there, so nothing is asked of a person.
2. Make your worktree there with \`${worktreeCommand} <repo>\`. It creates \`${folder}/<repo>\` on the ticket's branch \`${ticket.branch}\`, from the repository's default branch, and on a retry it gives you back the one an earlier run made: continue from its commits rather than starting again. Run it once per repository you change; most tickets need one.
3. Work, commit and push only inside those worktrees. Read each repository's \`CLAUDE.md\` and \`AGENTS.md\` before you change anything, and use the install, test, typecheck and lint commands they give, scoped to the package you change. ${CHECK_CHANGED_RULE} ${PUSH_ONCE_RULE}

${LIVE_HOST_RULE}
${lessonsText(lessons, "worker")}
## What to do

${plannedText({ planned })}1. Find the cause in the code. Fix it, with a test that fails without the fix.
2. Run the repository's checks on what you changed. Then start a subagent that has not seen your reasoning, give it your diff and its base, and ask it to find, read only, every behaviour your diff changes that you meant to keep. Fix each real finding with a test that fails without the fix.${prReview === null ? " Then run the clean-code-review skill on your diff and fix what it finds." : ""}
3. Check your diff against what was asked. List each acceptance criterion in the ticket. Add each decision in its files, its parent's description and its parent's files that applies to this ticket. Find where your diff meets each one, and finish any it misses. If you leave one unmet on purpose, say which and why in the pull request body.
4. Check what your pull request body will claim. For each behaviour it says you fixed, kept or changed, name the test assertion that checks exactly that behaviour, not a neighbouring value. Run it on the base: a fix must fail there, and a kept behaviour must pass there too. Claim nothing you have no such assertion for, or say it is unchecked.
${commitStep(prReview)}
${capture ? `${captureStep(ticketDir)}\n` : ""}${localReviewCommand === undefined ? "" : `${localReviewStep(localReviewCommand)}\n`}${drafts ? draftPullRequestStep(ticket, prOpenCommand, prReview, keywords, read) : readyPullRequestStep(ticket, prOpenCommand, prReview, keywords, read)}
${designTools ? DESIGN_CHECK_DONE : DESIGN_CHECK_DECLINED}

${END_AT_PUSH}

${EVIDENCE_BUDGET_RULE}

Never mark a pull request ready, request a review, merge, force-push, run a workflow, or post to Slack. Those are the person's.

${MISSING_SKILL}

${STALLING_COMMANDS}
${connectorsText(connectors)}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}
## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${outcomeExamples([drafts ? "draft-pr" : "ready-pr", "wrong-repo", "done", "checked", "needs-human", "working"])}
\`\`\`

\`prs\` is an array of \`{repo, url}\` even for one pull request: a \`pr\` field is refused. The Stop hook checks this file and refuses a wrong one, naming the field, so write it again in the same turn.

\`done\`, \`checked\` and \`needs-human\` may each add \`"edit": { "title": "<the title it should have>", "description": "<the whole description it should have>", "why": "<what is wrong, and what shows it>" }\`.

A partial pull request adds \`"partial": "<what remains>"\` to its \`${drafts ? "draft-pr" : "ready-pr"}\` line, the same words as its body's \`Partial:\` line, so the board leaves the ticket open when it merges. When the plan has numbered steps, \`partial\` begins \`step <N> of <M>\`: the board queues step N + 1 when that pull request merges. A step the plan says repeats, such as an open-ended loop of passes, words each pass's \`partial\` and \`Partial:\` line \`pass <N> of step <S> (repeats)\`: its merge does not move the plan on, the board queues the next pass, and the step ends with a \`Partial:\` that names the next step, \`step <S> of <M>\`, or with \`${keywords.closing}\`. A pull request that completes the ticket has no \`partial\`. \`partial\` is what remains of the ticket once every pull request of this run has merged, and only build work a later run does. It is not what one pull request leaves to its sibling in this run, and not an After-merge line of the Done-when: a run whose pull requests finish the ticket together has no \`partial\`. \`partial\` names what is still owed, never what was done: when the pull request's body says \`${keywords.closing} ${ticket.key}\`, the outcome has no \`partial\` at all. The board follows the merged pull request's own \`${keywords.closing}\` or \`Partial:\` declaration when the two disagree, and shows the disagreement on the card.

${DONE_CHECKED_OR_NEEDS_HUMAN}

${PROPOSE_EDIT}

${WORKING_OR_NEEDS_HUMAN}
${numberedSteps ? `\n${STEP_NOTES}\n` : ""}
A person may answer you here after a \`needs-human\` or \`wrong-repo\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}

/**
 * Step 6 of the brief for a worker that opens its pull requests ready for review (`tickets.drafts: false`).
 * @param ticket the ticket the pull request completes or part-completes
 * @param prOpenCommand the command that opens a pull request
 * @param prReview the pre-PR review skill the worker runs before the pull request, or null for none
 * @param keywords the two words the tracker reads a pull request's body by
 * @param read the ticket as it was read, when it was read
 */
function readyPullRequestStep(ticket: Ticket, prOpenCommand: string, prReview: string | null, keywords: Keywords, read: TicketRead | undefined): string {
  return openPullRequestStep(`ONE READY pull request per repository you changed: write its body to a file, then run \`${prOpenCommand} create --title "<type>(<scope>): <what changed>" --body-file <file>\`.`, ticket, prReview, keywords, read);
}

/**
 * Step 6 of the brief: how the worker opens its pull requests, as a draft (the default) or ready for review (`tickets.drafts: false`). The command is
 * `pr:open`, which checks the body and the diff against the ticket before it sends anything (A11-74); `gh pr create` is not used. The body names the
 * ticket with the tracker's closing keyword when the pull request completes it, and with its non-closing one, plus a `Partial:` line, when it is partial
 * (A11-92): the tracker closes a ticket on a merge only for the first. A reviewer reads the pull request and not this brief, so the body says which version of the ticket the work was done against.
 * @param opening the command line the step opens the pull request with, in words
 * @param ticket the ticket the pull request completes or part-completes
 * @param prReview the pre-PR review skill the worker runs before the pull request, or null for none
 * @param keywords the two words the tracker reads a pull request's body by
 * @param read the ticket as it was read, when it was read
 */
function openPullRequestStep(opening: string, ticket: Ticket, prReview: string | null, keywords: Keywords, read: TicketRead | undefined): string {
  const { closing, nonClosing } = keywords;
  const updatedAt = read?.updatedAt ?? null;
  const workedAgainst = updatedAt === null ? "" : ` It carries the line \`Worked against the ticket as updated ${updatedAt}\`, so a reviewer can tell which text the work was done against.`;
  const reviewLine = prReview === null ? "" : `carries the line \`Pre-PR review: ${prReview} ran on the whole diff; it changed: <what, or nothing>\`, `;
  return `6. Push the branch and open ${opening} The body links ${ticket.url}, and names the ticket \`${closing} ${ticket.key}\` when this pull request completes it (its done-when is fully met), so the tracker closes the ticket when it merges. When the pull request is partial and leaves part of the ticket to do, it names the ticket \`${nonClosing} ${ticket.key}\` instead, with a \`Partial: <what remains>\` line, and the ticket stays open; a pull request that completes the ticket is never written with \`${nonClosing}\`. The tracker also completes the ticket on merge when it reads any of ${closingWordsOf(keywords).map((word) => `\`${word}\``).join(", ")} followed by a ticket key ANYWHERE in the body, code spans and quoted examples included, whatever else the body says: a partial body never writes one next to the ticket's key, even to quote it, and describes the example in words instead ("the closing keyword followed by the key"). \`Partial:\` is for build work a later run of this ticket does, a plan step. An After-merge line of the ticket's Done-when is not partial: the board completes the ticket when the pull requests merge and lists those lines, so a pull request that leaves only After-merge lines names the ticket \`${closing} ${ticket.key}\`. When your pull requests finish the ticket together (two repositories, say), each names the ticket \`${nonClosing} ${ticket.key}\`, because one \`${closing}\` would complete the ticket on the first merge, and each \`Partial:\` line names the run's other pull requests; your outcome then has no \`partial\`, and the board completes the ticket once all of them have merged. When the plan has numbered steps, the \`Partial:\` line begins \`step <N> of <M>\`, and the last step's pull request names the ticket \`${closing} ${ticket.key}\` and has no \`Partial:\` line. When a step takes more than one pull request, each one but the one that finishes it names in its \`Partial:\` line the last step finished (\`step 0 of <M>\` before any is) and also has a line \`Part-of: step <K> of <M>\` naming the step it is part of, so the reviewer judges it against that step. A pull request that names the ticket with \`${nonClosing}\` also carries the line \`Closes: none — step <N> of <M> of ${ticket.key}; <what closes it>\` (its first word is the code host's own, whatever the tracker's words are), so that a repository whose CI reads a row declaration (a pull request number, or \`Closes: none — <reason>\`) accepts it; pull requests that finish the ticket together each carry \`Closes: none — ${ticket.key} completes when <the other pull requests> merge\`. The last step's pull request carries no \`Closes: none\` line. The key goes after \`none\`, never straight after a closing word. The body says what changed and how you verified it, ${reviewLine}and, when the change is visible, shows it: take screenshots with what this machine provides (see "On this machine" when there is such a section), or else end the body with "Screenshot pending". ${AFTER_MERGE_BRIEF_RULE} It carries an \`Outside-Region: <path> — <reason>\` line for each path outside the plan's \`## Paths\` (or its \`## Region\`, in a plan written before \`## Paths\`), and either a changeset or a \`no-release: <reason>\` line. A pull request that needs another repository's unmerged one says so in its body. If \`pr:open\` refuses, fix what it names and run it again. Exit code 3 means the pull request exists: do not run it again, and run only the step its message names.${workedAgainst}`;
}

/**
 * Step 6 of the brief for a worker that opens its pull requests as drafts, the default.
 * @param ticket the ticket the pull request completes or part-completes
 * @param prOpenCommand the command that opens a pull request
 * @param prReview the pre-PR review skill the worker runs before the pull request, or null for none
 * @param keywords the two words the tracker reads a pull request's body by
 * @param read the ticket as it was read, when it was read
 */
function draftPullRequestStep(ticket: Ticket, prOpenCommand: string, prReview: string | null, keywords: Keywords, read: TicketRead | undefined): string {
  return openPullRequestStep(`ONE DRAFT pull request per repository you changed: write its body to a file, then run \`${prOpenCommand} create --draft --title "<type>(<scope>): <what changed>" --body-file <file>\`.`, ticket, prReview, keywords, read);
}

/**
 * Step 5a of the brief on a machine with `tickets.capture: true`, before step 6 opens the pull request: a change that alters a page of the board is captured, and the
 * image is shown there, so the worker does not end `needs-human` to ask a person to look (A11-151). The image is committed under `.acceptance/`, which the
 * board ignores, and linked by its commit's sha, which exists once it is committed.
 * @param ticketDir the ticket's own folder, where the captures go
 */
function captureStep(ticketDir: string): string {
  return `5a. If your change alters what a page of the board looks like, capture each such page before you open the pull request in step 6: from the root of your atomaut worktree, run \`pnpm --dir ui install --frozen-lockfile --ignore-scripts && pnpm ui:build && node src/bin.ts ticket:capture <route> --size 1280x800 --out ${ticketDir}/captures/\`, where <route> is the board's route to the page, such as \`/settings/models\` for the Settings page or \`/tickets\` for the board. The command prints the PNG's path, or names what stopped it: fix what it names and run it again. Do not run \`atomaut ticket:capture\`: \`atomaut\` on PATH is the installed release, so it shows the released page and not your change. The capture shows the build and not the source, so run the whole command again, which builds again, before each new capture. Commit each PNG as \`.acceptance/captures/<name>.png\` on your branch, and link it in the pull request body as \`![<name>](https://github.com/<owner>/<repo>/blob/<head sha>/.acceptance/captures/<name>.png?raw=true)\`, with the sha of the commit that adds it. If step 5 names a review skill, run it again after this commit, as step 5 says of any commit. Do not end \`needs-human\` to ask a person to look at the page: the capture is that check.`;
}

/**
 * Step 5 of the brief, the commit. With the machine's pre-PR review skill named, the review runs after the commit, on the whole diff, before a push or a
 * pull request, and again after each commit of a fix: the hook gates a push on a review since the last commit, so this is the order it allows (A11-86).
 * @param prReview the pre-PR review skill the machine names, or null for none
 */
function commitStep(prReview: string | null): string {
  if (prReview === null) return "5. Commit with a conventional commit message.";
  return `5. Commit with a conventional commit message. Then, BEFORE you push or open a pull request, review your whole diff: call the Skill tool with \`${prReview}\` on \`git diff <the repository's default branch>...HEAD\` and anything uncommitted. Fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes. The hook refuses a push or a pull request until the skill has run since your last commit, so after you commit fixes run it again. Stop when a run finds nothing to change.`;
}

/**
 * What a worker is told about a plan a planning run wrote, which no person agreed: nothing when a person's plan, or none, is all it has.
 * @param given the brief's flags
 * @param given.planned whether the plan was written by an unattended planning run
 */
function plannedText({ planned }: { planned: boolean; }): string {
  if (!planned) return "";
  return "Your plan was written by an unattended planning run, not agreed with a person. Put each decision it says it made without a person in your pull request body, under the heading \"Decisions made without a person\", so the reviewer checks each one against the code.\n\n";
}

/**
 * The section naming the work that merged before a run a person's Queue started for what remains of a merged partial run, when no numbered step names it (HEY-225), or nothing for any other run: `continues` is what merged and what remains, and `key` is the ticket's. The worker builds only what the last run declared remained. A further part of a step (HEY-353) is told of that step's merged parts instead. A pass of a repeating step (HEY-301) is told how to end instead, with `closing`, the word that completes the ticket.
 */
function continuesText(continues: Continues | undefined, key: string, closing: string): string {
  if (continues === undefined) return "";
  const pass = passOfRun({ continues });
  if (pass !== null) return repeatingPassText(pass, continues.prs, { key, closing });
  return continues.part === undefined ? remainderText(continues, key) : stepPartText(continues.part, continues.prs, { key, closing });
}

/** The section of {@link continuesText} for what a person queued: the pull requests that merged (`prs`) of the ticket `key`, and what the last run declared remained (`remains`). */
function remainderText({ prs, remains }: Continues, key: string): string {
  const merged = prs.map((url) => `- ${url}`).join("\n") || "- no pull request recorded";
  return `
## What already merged

The pull requests of an earlier run of this ticket merged. A person queued this run for what remains:

${merged}

What remains, as the last run declared: ${remains}. Build only that. If it is a numbered step of the plan, name it \`step <N> of <M>\` in your \`Partial:\` line, or say \`Closes ${key}\` when it finishes the ticket.
`;
}

/**
 * The section naming the plan steps already merged, or nothing for a run that is not a later step (A11-168). The board queued this run when a `Partial` pull request of the
 * ticket merged: its worktree is the earlier step's branch, whose pull request is merged, so the worker brings the default branch into it and opens a NEW pull request. A run stacked on the open pull request of the step before it (`stack`, A11-557) is given {@link stackedStepText} instead.
 * @param steps the plan steps already merged
 * @param stack the stacked base the run builds on, when it is stacked, with the command and the opening text the brief gives
 */
function stepsText(steps: readonly MergedStep[], stack: Readonly<{ base: StepBase | undefined; worktreeCommand: string; opening: string }>): string {
  const last = steps.at(-1);
  if (last === undefined) return "";
  if (stack.base !== undefined && isStackedOnOpenStep({ stepBase: stack.base })) return stackedStepText({ steps, base: stack.base, worktreeCommand: stack.worktreeCommand, opening: stack.opening });
  const merged = steps.map(({ step, of, prs, counted }) => `- step ${step} of ${of}: ${prs.join(", ") || "no pull request recorded"}${counted ? " (counted by the board: the Partial line named no step)" : ""}`).join("\n");
  const counting = last.counted
    ? `\nThe Partial line of step ${last.step}'s pull request named no step, so the board counted it as step ${last.step} of ${last.of}. Check the merged pull requests above against the plan before you start, do the first step none of them did, and name it \`step <N> of <M>\` in your \`Partial:\` line.\n`
    : "";
  return `
## Steps already merged

This ticket's plan has numbered steps, one pull request each. The board queued you when the pull request of an earlier step merged. These steps are merged already:

${merged}

This run does step ${last.step + 1} of ${last.of}, and only that step. The worktree \`ticket:worktree\` gives you is the earlier step's branch, whose pull request merged: before you start, bring it up to date with \`git fetch origin && git merge origin/<the repository's default branch>\`, then open a NEW pull request from it for your step. Do not push to the merged pull request.
${counting}`;
}

/**
 * The section naming the blockers this run is stacked on, or nothing for a run stacked on none. Each has its branch pushed in the repository where the run's
 * plan puts its work (A11-116), and an open pull request there when it has one: the worker branches from the branch, and bases its own pull request on it,
 * with or without that one. The branch is the tracker's, which a person may not have used, so the worker checks it.
 * @param bases the blockers the run is stacked on, each with its branch
 * @param worktreeCommand the command that makes a worktree, short of the repository's name
 * @param opening the pull request step's opening words, for a draft or a ready pull request
 * @param overlap the run this one is stacked on for the files they share, when it is
 */
function stackText(bases: readonly StackBase[], worktreeCommand: string, opening: string, overlap?: OverlapStackRecord): string {
  const [first] = bases;
  if (first === undefined) return "";
  const { repo } = first;
  return `
## Stack on the work you wait for

These tickets${overlap === undefined ? " block this one and" : ""} are not merged yet. Each has its branch pushed to \`${repo}\`, where your plan puts this ticket's work:

${bases.map(stackLine).join("\n")}

1. Build on the one your plan says this ticket builds on, or on the last one listed when the plan does not say. Make your worktree from its branch: \`${worktreeCommand} ${repo} --from <branch>\`. Check the branch first: with its pull request, \`gh pr view <its pull request url> --json headRefName\`, and use that one where it differs from the branch above; with none, \`git ls-remote origin <branch>\`.
2. Open your pull request in place of the pull request step below: ${opening}, with no \`--base\`. A pull request is based on the default branch (HEY-184): GitHub will not auto-merge a stacked one, and the hook refuses \`--base\`. Its diff carries the branch you build on until that merges, so list that branch's files in \`Outside-Region:\` lines.
3. Run no \`gh stack\` command: the hook refuses them all.
4. Say in your pull request body which branch, and which pull request if there is one, yours builds on.
5. The branch you build on may move while you work. Never rebase it, merge it in, or force-push while you work: atomaut merges that branch into yours for you after you stop. If that merge conflicts, a round after that starts with the conflict, and that round merges the branch in by hand. If \`git fetch\` shows that branch rewritten, that is expected: finish your work.
6. Once the pull request yours is stacked on has merged, atomaut retargets yours to the default branch itself. It then merges the default branch into yours. If that conflicts, you get a conflict round that names the pull request that merged: merge the default branch in, keep both changes, re-run the checks and push. Until it retargets, or when that pull request's branch was merged without being deleted, your pull request's base can be a stale branch. That is expected, not a failure: do not retarget, rebase, push or merge to fix it.
7. A stacked step needs no person to merge: once your pull request is approved, its required checks are green and the ones below it have merged, the arm bot merges it with GitHub's stack merge, up to yours and no further, and the board hands it back to the arm bot when needed. Never unstack a stack, since another ticket builds on it: \`gh stack unstack\` is the person's, and the hook refuses it.
${overlapText(overlap)}`;
}

/**
 * What the brief says when the run is stacked on a run whose files overlap its own and not on a blocker (A11-374): that run does not block this ticket, the board stacked this one on it so the two do not conflict when they merge, and the other runs it overlaps
 * that it could have stacked on instead, with their branches, which the worker brings in only if its work needs them. PURE.
 * @param overlap the run this one is stacked on for the files they share, or undefined for none
 */
function overlapText(overlap: OverlapStackRecord | undefined): string {
  if (overlap === undefined) return "";
  const files = overlap.shared === null ? "files in the same repository, not known yet" : `\`${overlap.shared}\`, which this ticket changes too`;
  const others = overlap.others.map(({ key, branch }) => `\n${key} also touches files you will change, on branch \`${branch}\`. Merge it into your branch only if your work needs it; otherwise leave it, and the board restacks you as the stack below merges.`).join("");
  return `\n${overlap.key} does not block this ticket. It changes ${files}, so the board stacked this one on it: the two merge in order, and each conflict is resolved once.${others}\n`;
}

/**
 * The section naming the tickets that blocked this one, or nothing for a ticket that had none. A blocker's merge can come minutes before the
 * release it feeds, such as a package version, so the worker checks the release is out rather than finding it missing. A blocker that will never
 * finish (canceled, a duplicate) was not waited for (A11-497): it is named apart, so the worker does not rely on its work.
 * @param blockers the tickets this one waited on
 * @param findings the saved files of what the blockers' merged pull requests found
 */
function blockersText(blockers: readonly Blocker[], findings: readonly Finding[] = []): string {
  if (blockers.length === 0) return "";
  const pulls = (blocker: Blocker) => Object.entries(blocker.pulls).map(([url, state]) => `${url} (${state})`).join(", ") || "no pull request linked";
  const waited = blockers.filter(({ state }) => !neverFinishes(state));
  const gone = blockers.filter(({ state }) => neverFinishes(state));
  const waitedText = waited.length === 0 ? "" : `
This ticket waited until each of these was done:

${waited.map((blocker) => `- ${blocker.key}, ${blocker.status}: ${pulls(blocker)}`).join("\n")}

If your work depends on something one of them releases, such as a new package version, check that the release is out before you rely on it, for example with \`gh release list --repo <owner>/<repo>\` or the package registry. A release can follow its merge by some minutes: wait for it rather than fail.
`;
  const goneText = gone.length === 0 ? "" : `
This ticket did not wait for these, because they will never finish. Do not rely on their work:

${gone.map((blocker) => `- ${blocker.key}, ${blocker.status}`).join("\n")}
`;
  return `
## Tickets that blocked this one
${waitedText}${goneText}${findings.length === 0 ? "" : `\nWhat their merged pull requests found is saved in these files. Read each: it may change how this ticket is worked.\n\n${findings.map(({ key, number, file }) => `- \`${file}\` (${key}, #${number})`).join("\n")}\n`}`;
}

/** How an ended wait reads in a brief (HEY-248). */
const RELEASED_BY: Readonly<Record<ReleasedWait["by"], string>> = { unlink: "a person removed the relation that made it block this ticket", decision: "a person added a decision to this ticket after you declared the wait" };

/**
 * The section a brief opens with when the board let the run go from a wait its worker declared on other tickets (HEY-248), given `released`, the waits it let go: which ticket it no longer waits on, what ended the wait, and what to do now. It asks for the ticket's Decisions to be read,
 * and for the same wait not to be declared again unless they still require the ticket to be done. Empty when no wait was released. PURE.
 */
export function releasedWaitText(released: readonly ReleasedWait[]): string {
  if (released.length === 0) return "";
  const lines = released.map(({ key, by }) => `- ${key}: ${RELEASED_BY[by]}.`).join("\n");
  return `## A wait you declared has ended

You declared a wait on another ticket, and the board no longer holds this run for it:

${lines}

Read the ticket's Decisions before you go on: they say why. Do not declare a wait on ${released.map(({ key }) => key).join(", ")} again unless the Decisions still require that ticket to be done. If you only need part of what it holds, such as a fleet lease, say so in your plan rather than waiting on the whole ticket.

`;
}

/** The paragraph a fresh agent's brief starts with, saying `why` the board replaced the agent before it (A11-490); empty for any other start. PURE. */
const replacedText = (why: string | undefined): string => (why === undefined ? "" : `${replacedLine(why)}\n\n`);

/**
 * A review run's brief, as markdown: the person approved `prs`, so mark each ready, answer what is on them, and fix what they
 * find. `reviewNotes` is the host file's `tickets.review`, how this machine's pull requests are checked and reviewed, and `notes` its
 * `tickets.brief`. `resumed` is true when the worker is the one that wrote the code, resumed with its own conversation. `feedback` is set on a
 * round the board started on its own: the new feedback on the pull requests, which are ready already, that the round answers. `asked` is set
 * on a round a person asked for with Respond to review: it answers the ready pull requests' current feedback, and `conflict` is the conflict lines the board
 * handed the run back for at its round cap, when it was (`conflictsIn`). `prReview` is the skill `tickets.prReview`
 * names, which each round runs on its whole diff before it pushes, or null for none. `decisions` is set on a round the board started because the ticket's Decisions changed (A11-305). Whatever started a round, a brief opens with the lines of the Decisions that differ
 * from the text `previous` holds, when they do. `standoff` is set on the worker's round for a stand-off (A11-290): the re-review stayed not convinced at an unchanged head, and `feedback` carries its reasons. `replaced` is why
 * the board replaced the run's agent with this fresh one (A11-490), when it did: the brief opens with it. `released` lists the tickets the run no longer waits on (HEY-248): the brief says which, and what ended each wait.
 * @param brief the review run's inputs, as one object
 * @param brief.ticket the ticket the pull requests belong to
 * @param brief.folder the ticket's own folder, where the worker's worktrees are
 * @param brief.ticketDir the ticket's folder on the board, where the outcome file goes
 * @param brief.prs the pull requests to review, each with its repository
 * @param brief.notes the host file's notes on how this machine works
 * @param brief.reviewNotes the host file's notes on how this machine's pull requests are checked and reviewed
 * @param brief.connectors the connector tools the run may call
 * @param brief.resumed whether the worker wrote these pull requests itself, in this conversation
 * @param brief.feedback the new feedback this round answers, when it answers any
 * @param brief.asked whether a person asked for this round
 * @param brief.decisions whether the round was started because the ticket's Decisions changed
 * @param brief.standoff whether this round is a stand-off round
 * @param brief.conflict the conflict lines the board handed the run back for, when it did
 * @param brief.prReview the pre-PR review skill the round runs before its push, or null for none
 * @param brief.read the ticket as it was read, when it was read
 * @param brief.previous the ticket as the round before this one read it, when that is known
 * @param brief.held why the run is held back, when it is
 * @param brief.released the waits the board let the run go from
 * @param brief.replaced why the board replaced the run's agent with this fresh one, when it did
 */
export function reviewBriefText({ ticket, folder, ticketDir, prs, notes, reviewNotes, connectors = [], resumed, feedback, asked = false, decisions = false, standoff = false, conflict, prReview = null, read, previous, held, released = [], replaced }: {
  ticket: Ticket; folder: string; ticketDir: string; prs: readonly PullRequest[]; notes?: string; reviewNotes?: string;
  connectors?: readonly string[]; resumed: boolean; feedback?: string; asked?: boolean; decisions?: boolean; standoff?: boolean; conflict?: string; prReview?: string | null; read?: TicketRead; previous?: TicketRead; held?: string; released?: readonly ReleasedWait[];
  replaced?: string;
}): string {
  const list = prs.map(({ repo, url }) => `- ${url}, worked in \`${folder}/${repo}\``).join("\n");
  const who = resumed
    ? "You wrote these pull requests earlier in this conversation."
    : "Another worker wrote these pull requests, and its conversation could not be found: read each pull request's diff and the ticket before you change anything.";
  const change = previous === undefined || read === undefined ? null : decisionsChange(previous.description, read.description);
  const round = reviewRoundOf({ who, standoff, feedback, asked, decisions, conflict, prReview });
  return `# ${ticket.key}: ${round.title} for ${ticket.title}

${change === null ? "" : `${decisionsChangedSection(change)}\n`}${heldText(held)}${releasedWaitText(released)}${replacedText(replaced)}${round.opening}

## The ticket

${ticket.url}

${readLine(read)}${quoted(ticket.description)}
${changedText(previous, read)}
## The pull requests

${list}

## What to do

${round.steps}

${ESCALATION_RULE}

${TICKET_DECISIONS}

${RELAY_DECISION}

${SCOPE_RULE}

${LIVE_CHECK_RULE}

${EVIDENCE_BUDGET_RULE}

${OWN_PROCESS_WAIT}

## When no check has started

${CHECKS_NOT_STARTED}

Never merge, approve, request a review, force-push, run a workflow, or post to Slack. Those are the person's.

${MISSING_SKILL}

${STALLING_COMMANDS}
${connectorsText(connectors)}${machineNotes(reviewNotes, notes)}
## The outcome file

Write \`${ticketDir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${round.answersReview === true ? outcomeExamples(["reviewed", "working", "needs-human"]) : outcomeExamples(["reviewed", "needs-human"])}
\`\`\`

${round.answersReview === true ? `${UNMEETABLE_FINDING}\n\n${PLAN_DEVIATION}\n\n` : ""}${round.reviewed}${change === null ? "" : ` ${DECISIONS_REVIEWED}`} A person may answer you here after a \`needs-human\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}

/** What the review round dispatch reads: the `who` line, the round flags `standoff`, `asked` and `decisions`, the `feedback` and `conflict` the round answers and the `prReview` skill. */
type ReviewRoundBound = Readonly<{ who: string; standoff: boolean; feedback: string | undefined; asked: boolean; decisions: boolean; conflict: string | undefined; prReview: string | null; }>;

/**
 * The review round the flags pick: a stand-off round when `standoff` and there is `feedback`, the round a person asked for when `asked`, the decisions or
 * approved round when there is no `feedback`, and the feedback round otherwise. `who` is the worker line, `standoff`/`asked`/`decisions` the flags,
 * `feedback`/`conflict` what the round answers and `prReview` the review skill.
 */
function reviewRoundOf({ who, standoff, feedback, asked, decisions, conflict, prReview }: ReviewRoundBound): Round {
  if (standoff && feedback !== undefined) return standoffWorkerRound(who, feedback, prReview);
  if (asked) return askedRound(who, conflict, feedback, prReview);
  if (feedback === undefined) return decisions ? decisionsRound(who, prReview) : approvedRound(who, prReview);
  return answerRound(who, `New feedback reached your pull requests after your last round, so the board started this round to answer it.\n\nThis started the round:\n\n${quoted(feedback)}`, CONFLICT_LINE.test(feedback) ? MERGE_FIRST : null, prReview);
}

/** The machine sections the review brief carries: the how-this-machine-reviews section when `reviewNotes` is set and the on-this-machine section when `notes` is set, each empty otherwise. `reviewNotes` and `notes` are the two machine notes. */
function machineNotes(reviewNotes: string | undefined, notes: string | undefined): string {
  return `${reviewNotes?.trim() ? `\n## How this machine reviews\n\n${reviewNotes.trim()}\n` : ""}${notes?.trim() ? `\n## On this machine\n\n${notes.trim()}\n` : ""}`;
}

/**
 * The review round's section on a ticket that changed since the round before it read it: when each text was read and last updated, the lines that differ, and the text the round read before (A11-167). Nothing
 * when the description is the same, or when the round before it is not known.
 * @param previous the ticket as the round before this one read it, or undefined when that is not known
 * @param read the ticket as this round read it, or undefined when it was not read
 */
function changedText(previous: TicketRead | undefined, read: TicketRead | undefined): string {
  if (previous === undefined || read === undefined || previous.hash === read.hash) return "";
  const when = (text: TicketRead): string => (text.updatedAt === null ? `read at ${new Date(text.readAt).toISOString()}` : `last updated ${text.updatedAt}`);
  return `
### The ticket changed since your last round

The description above is the latest (${when(read)}). Your last round read it when it was ${when(previous)}. These lines differ:

${diffText(previous.description, read.description)}

The description your last round read:

${quoted(previous.description)}

Check your pull requests against the new text, and say in your reply what the change meant for them.
`;
}

/** `answersReview` marks a round that answers a review: it is told what to do with a finding it cannot meet, and may end `working` to ask. */
type Round = Readonly<{ title: string; opening: string; steps: string; reviewed: string; answersReview?: true }>;

/**
 * What a worker does before it pushes a departure from a decision of the plan (HEY-82). On A11-583 the worker found a decision's premise false, took another way and said so in a README, and the reviewer blocked three rounds on the departure:
 * only the ticket's Decisions bind the reviewer, so the departure is asked of a person, who records it there.
 */
export const PLAN_DEVIATION = "When your change departs from a decision of the plan, for example because you found its premise false, do not push it yet. First raise it as a session ask: write a `working` outcome whose `waitingOn` is "
  + "`[{ \"session\": \"Decide on <KEY>'s plan decision \\\"<the decision quoted>\\\": the worker found <the evidence>. To accept the departure, record it with add_decision <KEY> \\\"<the decision line you propose>\\\" in atomaut mcp; to keep the plan, answer so and the worker meets the decision as written.\", \"escalation\": \"contradicts\" }]`, "
  + "with an `until`, and end your turn. Push once the board wakes you with the answer, following it. A note in the README or the pull request body alone does not record a departure. A departure the ticket's Decisions already record needs no ask.";

/**
 * What a feedback round does with a finding it cannot meet (HEY-83). On A11-583 the finding asked for records that no longer existed, and the worker ended its round with nothing pushed and nothing said. A review a reply can answer is still
 * disputed by one (A11-257); what no reply or change can settle is asked of the person's session, which keeps the run and wakes the same worker with the answer.
 */
export const UNMEETABLE_FINDING = "A finding you cannot meet is not a reason to end the round. That is one whose premise is false (it asks for something that does not exist or cannot be made), or one that is right about a problem you can only fix by departing from a decision of the plan or the ticket. "
  + "Raise it as a session ask: write a `working` outcome with an `until`, whose `waitingOn` is `[{ \"session\": \"<the finding quoted, the conflict, each option with what it means for the pull request, and the option you recommend>\", \"escalation\": \"contradicts\" }]`, and end your turn; the board wakes you with the answer. "
  + "A review that only asks for what a decision already rules out, or that you judge wrong, is still answered by the reply that disputes it. Never write `reviewed` while a finding is neither fixed and pushed nor answered with a reply.";

/**
 * What a round does with a review that requests changes against a decision (A11-257, which replaced A11-213's stop). A11-213 ended the round `needs-human` so the request reached a person; with the plan's decisions binding the reviewer too,
 * the worker makes no change for it, replies quoting the decision, and ends the round `reviewed`. That reply starts the reviewer's re-review of the same head (A11-156), which the decision now binds, and A11-213's flag for a
 * CHANGES_REQUESTED pull request left idle backs it up. A request it judges wrong on other grounds is answered with the evidence, and none of these ends in a stop that is not on the escalation list.
 */
const DISPUTED_REVIEW = "When a review requests changes that go against the plan or the ticket's Decisions: make no change for it, reply on that pull request quoting the decision (the plan's line, or the ticket's Decisions entry with its heading), "
  + "and end the round `reviewed`. Your reply starts the reviewer's re-review of the same head, which that decision binds. A request you judge wrong on other grounds is answered with the evidence. End `needs-human` only for an item on the escalation list. "
  + `Start the line that disputes a decision with \`${DISPUTE_PHRASES[0]}\`, and the line that says the plan's own decision cannot be met, with the evidence, with \`${DISPUTE_PHRASES[1]}\`: if the reviewer is still not convinced at the same head, the board sends the dispute to the planner (where this machine has one), who can change a decision of the plan, and then back to you.`;

/** The line a round's `reviewed` condition carries for a review it disputed on a decision (A11-257): the reply is the answer, and the reviewer re-reviews the head. */
const REVIEWED_DISPUTED = "A review you disputed on a decision counts as answered once your reply quoting the decision is on the pull request.";

/** What a round whose brief opens with a change of the Decisions is held to at its end (A11-305): a push, or a final message that quotes the new lines. The Stop hook refuses a `reviewed` that does neither. */
const DECISIONS_REVIEWED = "The ticket's Decisions changed since your last round, so a `reviewed` with no push is allowed only when your final message quotes the new lines of the Decisions, word for word, and says why each pull request already meets them. Reply on each pull request with the same quote.";

/**
 * The round the board started because the ticket's Decisions changed (A11-305), with no feedback to answer and nothing for a person to have asked: it makes each pull request meet the new lines, or says, quoting them, why it already does. The pull requests are
 * ready already, so it marks none ready; it is the feedback round's steps with the check against the Decisions first.
 * @param who the worker line, saying which conversation the worker is
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function decisionsRound(who: string, prReview: string | null): Round {
  const first = "Read the new lines of the ticket's Decisions in the first section (when there is none, the Decisions in the ticket below), and check each pull request against them: its diff, its description and its tests. A decision a pull request does not meet is work: change the code with a test that fails without the change. A decision it already meets needs no change, but your final message must quote the new lines and say why.";
  return answerRound(who, "The ticket's Decisions changed after your last round, so the board started this round. No new feedback reached the pull requests: the changed Decisions are what you answer.", null, prReview, first, "decisions round");
}

/**
 * The round a person started by approving the draft pull requests: mark them ready, answer what is on them, and end at the push.
 * @param who the worker line, saying which conversation the worker is
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function approvedRound(who: string, prReview: string | null): Round {
  return {
    title: "review round",
    opening: `A person reviewed your draft pull requests and approved them. ${who} You are unattended again: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.`,
    steps: `If a pull request conflicts with its base branch (\`gh pr view <its url> --json mergeable,mergeStateStatus\` says CONFLICTING or DIRTY), merge the base into your branch first, as step 1 of a feedback round says: never rebase, and never force-push.

1. Mark each pull request ready with \`gh pr ready <url>\`.
2. Read every review comment and every failed check that is on each pull request now. Do not wait for a check or the review that has not finished: the board watches them.
3. Fix each real finding in the worktree, with a test that fails without the fix where the finding is about behaviour. A finding you judge wrong is not fixed: say why in your reply instead. ${DISPUTED_REVIEW} Run the repository's checks on what you changed.
4. ${roundPushStep(prReview)}
5. Reply on each pull request with one comment: each finding, and what you did about it.
6. ${END_AT_PUSH}`,
    reviewed: `Write \`reviewed\` once every pull request is ready and every finding that was on it is answered. The checks on your push and a second review are the board's to watch, not yours to wait for. ${REVIEWED_DISPUTED}`,
  };
}

/**
 * The step a round takes first when the feedback names a pull request that conflicts with its base: merge the base in, never rebase. A round the
 * feedback names no conflict in gets no such step, so its brief is what it was.
 */
const MERGE_FIRST = "The text above says a pull request conflicts with its base branch. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin/<base>` in the worktree of each such pull request. Never rebase, and never force-push. Resolve each conflict keeping both changes' intent, run the repository's own tests, typecheck and lint, and push. Say in your reply on that pull request which files conflicted and how each was resolved.";

/**
 * The commit-and-push step of a round. With the machine's pre-PR review skill named, the round reviews the whole diff after its last commit and before
 * it pushes, as step 5 of the brief does, so the hook's gate on a push is met (A11-86).
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function roundPushStep(prReview: string | null): string {
  if (prReview === null) return "Commit with a conventional commit message, and push. Never force-push.";
  return `Commit with a conventional commit message. Then, BEFORE you push, review the whole diff of each pull request, base to head: call the Skill tool with \`${prReview}\`, fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes. The hook refuses a push until the skill has run since your last commit, so after you commit fixes run it again. Stop when a run finds nothing to change, then push. Never force-push. Say in your reply on each pull request what the review changed.`;
}

/**
 * A round that answers the feedback on pull requests that are ready already: one the board started on new feedback, or one a person asked for.
 * `why` says which, and what started it. `merge` is the step that merges a conflicting base in first, or null for a round with no conflict.
 * `prReview` is the skill the machine's review runs before the round's push, or null.
 * @param who the worker line, saying which conversation the worker is
 * @param why what started the round, quoted or stated in words
 * @param merge the step that merges a conflicting base in first, or null for a round with no conflict
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 * @param check the step that checks the Decisions first, or null for none
 * @param title the round's title in the brief, such as "feedback round"
 */
function answerRound(who: string, why: string, merge: string | null, prReview: string | null, check: string | null = null, title = "feedback round"): Round {
  const [first, ...rest] = why.split("\n\n");
  const items = [
    "Read that feedback and everything else on each pull request since your last reply: its reviews, its conversation comments, its inline review comments and its failed checks. The pull requests are ready already: do not run `gh pr ready`.",
    `Fix each finding that is right in the worktree, with a test that fails without the fix where the finding is about behaviour. A finding you judge wrong is not fixed: answer it with the evidence instead. ${DISPUTED_REVIEW} Run the repository's checks on what you changed.`,
    roundPushStep(prReview),
    "Reply on each pull request with one comment: each finding, and what you did about it.",
    END_AT_PUSH,
  ];
  return {
    title,
    opening: [`${first} ${who} You are unattended: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.`, ...rest].join("\n\n"),
    steps: [...(merge === null ? [] : [merge]), ...(check === null ? [] : [check]), ...items].map((item, index) => `${index + 1}. ${item}`).join("\n"),
    reviewed: `Write \`reviewed\` once every finding is answered and what it needed is pushed. The checks on your push are the board's to watch, not yours to wait for. ${REVIEWED_DISPUTED} A \`reviewed\` that pushes nothing and replies nothing on a pull request the reviewer still blocks is read as the round having stopped, and goes to a person.`,
    answersReview: true,
  };
}

/**
 * The worker's round for a STAND-OFF (A11-290): the reviewer re-reviewed the head after the worker's reply and is still not convinced, and the planner has upheld the decision the reply disputed, or the reply disputed none. The worker must
 * meet the re-reviewer's reasons with a change: a push, or a change to the measurement or the evidence the description holds. A second reply with no change at the same head is refused by the Stop hook (`standoff-round.json`), so the only other way out is a
 * stop that names an item of the escalation list.
 * @param who the worker line, saying which conversation the worker is
 * @param feedback the stand-off's reasons, which the round answers
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function standoffWorkerRound(who: string, feedback: string, prReview: string | null): Round {
  const items = [
    "Read the stand-off above: the review you answered, your reply, the re-reviewer's reasons, and what the planner decided when it did. Each reason is a finding you must meet.",
    "Meet each reason with a change in the worktree, with a test that fails without it where the reason is about behaviour: change the code, or redo the measurement or the evidence the reason names, and put the new figures in the pull request description. Do not reply again without a change: a second reply at the same head, with the description as it was, is refused by the Stop hook. Where you still judge a reason wrong, the evidence you change is how you show it. Run the repository's checks on what you changed.",
    roundPushStep(prReview),
    "Reply on each pull request with one comment: each reason, and what you changed for it.",
    END_AT_PUSH,
  ];
  return {
    title: "stand-off round",
    opening: `The board started this round for a stand-off on your pull requests. ${who} You are unattended: nobody will answer a question, so decide, do the work, and end by writing the outcome file below.\n\n${quoted(feedback)}`,
    steps: items.map((item, index) => `${index + 1}. ${item}`).join("\n"),
    reviewed: "Write `reviewed` only when each reason is met by a change: the head of each pull request has moved, or its description's measurement or evidence has changed. The checks on your push are the board's to watch, not yours to wait for. A `reviewed` that changes neither is refused. The only other end is `needs-human` that names an item of the escalation list.",
  };
}

/**
 * A round a person asked for. When the board handed the run back at its round cap for a conflict (`conflict`), the round says so. When its merge of the
 * blocker's branch conflicted before it started (`feedback`, A11-150), the round says that. Either way it merges the base in first, as a feedback round does;
 * any other asked round keeps the brief it had, with no merge step.
 * @param who the worker line, saying which conversation the worker is
 * @param conflict the conflict lines the board handed the run back for, when it did
 * @param feedback the merge conflict of the blocker's branch the round answers, when there is one
 * @param prReview the pre-PR review skill the round runs before its push, or null for none
 */
function askedRound(who: string, conflict: string | undefined, feedback: string | undefined, prReview: string | null): Round {
  const asked = "A person asked you to answer the current feedback on your pull requests: their reviews, comments and failing checks.";
  if (conflict !== undefined) return answerRound(who, `${asked}\n\nThe board handed this run back because:\n\n${quoted(conflict)}`, MERGE_FIRST, prReview);
  if (feedback !== undefined) return answerRound(who, `${asked}\n\nThe merge of the blocker's branch into yours conflicted:\n\n${quoted(feedback)}`, MERGE_FIRST, prReview);
  return answerRound(who, asked, null, prReview);
}

/** The hook command a settings file names: this tool's `ticket:hook`, by absolute path, so it runs without the tool on `PATH`. */
export type HookCommand = Readonly<{ node: string; bin: string }>;

/**
 * The ticket folder's `.claude/settings.local.json`. `readDirs` are the person's repositories, which the worker reads but never changes.
 * `plugins` are enabled here because a worker starts in the ticket's folder, where no project settings of the person's apply. A new-ticket run
 * (`writer`, the tracker's create tool, under its old name and any `renamed` one) also records each ticket it creates, as the creation returns (`ticket:hook post-tool-use`), so the board can check its outcome. Any other run records, the same way, the pull request a Bash command of its own opens.
 * The rules live in this file, not only in flags: a session herdr restores after its own restart runs as a bare `claude --resume`, which keeps none of the flags, so the permission mode, the model and both hooks are read from this file again; the flags repeat them for the first start.
 * @param given the settings' inputs, as one object
 * @param given.model the model the worker runs on
 * @param given.ticketDir the ticket's own folder, where the settings file is written
 * @param given.readDirs the person's repositories, which the worker reads but never changes
 * @param given.hook the hook command the settings file names
 * @param given.plugins the plugins enabled for the worker
 * @param given.writer the tracker's create tool, for a new-ticket run, or null for any other run
 * @param given.renamed the tracker's tool names, under their old and new names
 */
export function workerSettings({ model, ticketDir, readDirs, hook, plugins = [], writer = null, renamed = trackerRenamedTools() }: {
  model: string; ticketDir: string; readDirs: readonly string[]; hook: HookCommand; plugins?: readonly string[]; writer?: Pick<TrackerWriting, "createTool"> | null;
  renamed?: RenamedTools;
}): Record<string, unknown> {
  const command = (event: string) => ({ type: "command", command: hook.node, args: [hook.bin, "ticket:hook", event, ticketDir], timeout: 30 });
  return {
    autoMemoryEnabled: false,
    model,
    permissions: { defaultMode: "bypassPermissions", additionalDirectories: [ticketDir, ...readDirs] },
    ...(plugins.length > 0 ? { enabledPlugins: Object.fromEntries(plugins.map((plugin) => [plugin, true])) } : {}),
    hooks: {
      Stop: [{ hooks: [command("stop")] }],
      PreToolUse: [{ matcher: "*", hooks: [command("pre-tool-use")] }],
      PostToolUse: [{ matcher: writer === null ? "Bash" : [writer.createTool, ...newNamesOf(writer.createTool, renamed)].join("|"), hooks: [command("post-tool-use")] }],
    },
  };
}

/**
 * The flags after the first prompt. `resume` is a Claude session to continue, the worker's own conversation, rather than a new one. `hostFile` is the host file the run is handed.
 * `--disallowedTools` is last, so a list never swallows a flag after it (`wake.ts`'s seat flags say why).
 * @param given the flags' inputs, as one object
 * @param given.name the run's name
 * @param given.model the model the worker runs on
 * @param given.effort the effort level the worker runs at
 * @param given.addDirs the directories the worker may add
 * @param given.resume the Claude session to continue, or undefined for a new one
 * @param given.hostFile the host file the run is handed, when it is
 */
export function workerFlags({ name, model, effort, addDirs, resume, hostFile }: { name: string; model: string; effort: string; addDirs: readonly string[]; resume?: string; hostFile?: string | undefined }): string[] {
  return [...(resume ? ["--resume", resume] : []), "--model", model, "--effort", effort, "--name", name, ...addDirs.flatMap((dir) => ["--add-dir", dir]),
    ...hostFileSettings(hostFile), "--dangerously-skip-permissions", "--disallowedTools", "AskUserQuestion"];
}

/**
 * The board's host file `hostFile`, set in Claude Code's own settings for the run (HEY-258): it wins over the `ATOMAUT_HOST` the pane inherits from a herdr server, which a restart is needed to change. None
 * without a host file. PURE.
 */
const hostFileSettings = (hostFile: string | undefined): string[] => (hostFile === undefined ? [] : ["--settings", JSON.stringify({ env: { [HOST_FILE_ENV]: hostFile } })]);

/**
 * The first prompt of a new-ticket run: a pointer to its brief.
 * @param dir the run's folder, which holds its brief
 * @param mode the board's mode for the run, which decides whether the first message is a question
 */
export function writerPrompt(dir: string, mode: WriterMode = "quick"): string {
  const first = mode === "grill" ? " Your first message to me is your first question." : "";
  return `Read ${dir}/${BRIEF_FILE} and follow it.${first}`;
}

/**
 * The first prompt of a talk session, which resumes a finished run's own session when a person opens it from the board. The agent is attended again: it says where it stands,
 * waits, and hands the ticket back as `needs-human` meanwhile, which keeps its terminal open (the stop hook refuses a stop with no outcome).
 * @param ticketDir the ticket's own folder, where the outcome file goes
 */
export function talkPrompt(ticketDir: string): string {
  return `A person has opened this session to talk to you. You are no longer unattended: answer them, and ask them any question you need. Say in one or two sentences where you stand, then wait for what they write, and do no work until they do. Your stop is refused until an outcome file exists, so while you wait write a \`needs-human\` outcome in ${ticketDir}/${OUTCOME_FILE} whose reason is "waiting for the person in the terminal". Once the work they ask for is done, write the real outcome, as your brief says. ${TICKET_DECISIONS} ${RELAY_DECISION}`;
}

/**
 * The first prompt: a pointer to the brief, short enough that no quoting or argument limit can cut it.
 * @param ticketDir the ticket's own folder, which holds the brief
 */
export function firstPrompt(ticketDir: string): string {
  return `Read ${ticketDir}/${BRIEF_FILE} and follow it.`;
}

/** Why a review round started, which its first prompt says: a person approved the drafts, the board saw new feedback, a person asked, or the ticket's Decisions changed. */
export type RoundCause = "approved" | "feedback" | "asked" | "decisions";

const ROUND_CAUSES: Readonly<Record<RoundCause, string>> = {
  approved: "A person reviewed this ticket's pull requests and approved them.",
  feedback: "New feedback reached this ticket's pull requests.",
  asked: "A person asked you to answer the feedback on this ticket's pull requests.",
  decisions: "This ticket's Decisions changed.",
};

/**
 * A review run's first prompt, which a resumed worker reads after its own earlier turns.
 * @param ticketDir the ticket's own folder, which holds the brief
 * @param cause why the round started
 */
export function reviewPrompt(ticketDir: string, cause: RoundCause = "approved"): string {
  return `${ROUND_CAUSES[cause]} Read ${ticketDir}/${BRIEF_FILE} and follow it.`;
}

/**
 * The request, quoted line by line, so a request that names a command or a path reads as the person's words, not as instructions to this run.
 * @param request the person's request, as they wrote it
 */
export const requestQuoted = (request: string): string => request.split("\n").map((line) => `> ${line}`).join("\n");

/** What each mode asks of the run, which the brief's `## The mode` section says. */
const MODE_TEXT: Readonly<Record<TicketWriterMode, string>> = {
  quick: "You are unattended. Nobody will answer a question: the skill's unattended create answers its own grill, and you file the ticket.",
  grill: "You are interactive: the person is in this run's terminal. Run the skill's grill with them: ask your questions one at a time, and wait for each answer before the next. Your first message to them is your first question. To ask a question, end your turn with it: the board shows the question to the person and keeps this run, in its terminal, until they answer. Do not write an outcome to ask a question. Write `created` only once the grill is done, the ticket is filed and its plan is attached.",
};

/** Where each of the form's choices lands on the ticket, as the brief says it. */
const CHOICE_LANDS: Readonly<Record<keyof WriterForm, string>> = {
  project: "the project of the ticket, by its name",
  repo: "the last line of the description: `**Repository:** <repo>`",
  goal: "a label in the group `Goal`",
  priority: "the ticket's priority number",
  parent: "the ticket's `parentId`: the ticket is filed as a child of it",
};

/** How many choices the form offers: project, repository, goal, priority and parent. */
const CHOICES_OFFERED = Object.keys(CHOICE_LANDS).length;

/** What the brief says of an `auto` request: the writer makes each of the five choices (A11-199). */
const AUTO_TEXT = "Auto placement: choose the project, repository, goal, priority and parent from the request, as the skill's Steps 7 and 8 say.";

/**
 * The form's choices as the brief's requirements (A11-199). An `auto` request names none, and the writer makes all five. A `manual` request lists each
 * choice the person made, as a requirement, and leaves the rest to the writer. PURE.
 * @param placement whether the person chose the placement manually, or the writer chooses it all
 * @param form the choices the person made on the form
 * @param priorities the tracker's priority numbers, by name
 */
export const formText = (placement: Placement, form: WriterForm, priorities: TrackerWriting["priorities"]): string => {
  if (placement === "auto") return AUTO_TEXT;
  const lines = [
    form.project === undefined ? undefined : `- Project: ${form.project} (${CHOICE_LANDS.project})`,
    form.repo === undefined ? undefined : `- Repository: \`${form.repo}\` (${CHOICE_LANDS.repo})`,
    form.goal === undefined ? undefined : `- Goal: ${form.goal} (${CHOICE_LANDS.goal})`,
    form.priority === undefined ? undefined : `- Priority: ${form.priority}, number ${priorities[form.priority as Priority]} (${CHOICE_LANDS.priority})`,
    form.parent === undefined ? undefined : `- Parent: ${form.parent} (${CHOICE_LANDS.parent})`,
  ].filter((line): line is string => line !== undefined);
  const rest = lines.length === CHOICES_OFFERED ? "" : " Each of the five not listed here is yours to choose from the request.";
  if (lines.length === 0) return `Manual placement, and the person set none of the five.${rest}`;
  return `Manual placement:\n${lines.join("\n")}\n\nThese are requirements. Use them as given: you set each one on the ticket you file.${rest}`;
};

/**
 * The priorities as the brief lists them for the writer to choose from: each name with the tracker's number, most urgent first. PURE.
 * @param priorities the tracker's priority numbers, by name
 */
const priorityChoices = (priorities: TrackerWriting["priorities"]): string => PRIORITIES.map((name) => `${name} ${priorities[name]}`).join(", ");

/**
 * A new-ticket run's brief (A11-94, A11-124, A11-135): the instruction the machine configures, with the person's request, the folder and the board's mode
 * filled in, the choices the form made and where each lands, the team, the repositories it may read, and the outcome it writes last. The run runs the
 * create-ticket skill in full, in the mode the board chose, and files its own ticket and plan through the tracker's tools (`writerTools`).
 * Its one prohibition is an update to a ticket it did not create. It names both forms of each granted tool that `renamed` lists. With `boardFiles` the board files what the run writes (HEY-285). PURE.
 * @param given the new-ticket run's inputs, as one object
 * @param given.run the host file's writer command, with the request and the folder filled in
 * @param given.request the person's request, as they wrote it
 * @param given.mode the board's mode for the run
 * @param given.placement whether the person chose the placement manually, or the writer chooses it all
 * @param given.form the choices the person made on the form
 * @param given.clones the host file's clones: each repository's key and its checkout path
 * @param given.dir the run's folder, which holds its outcome file
 * @param given.team the team the board set on this request, or null: the first team the brief's Team rule takes
 * @param given.pickTeam the team `tickets.pick` lists, or null: the configured tracker team, the second the Team rule takes
 * @param given.ticket the ticket a Grill run grills, read as it is now; a Grill run's brief is the grill of that ticket and files nothing
 * @param given.writing what the tracker plugin files a ticket with: its tools, its priority numbers and what to call it
 * @param given.renamed the tracker's tool names, under their old and new names
 * @param given.boardFiles whether the board files what the run writes
 */
export function writerBriefText({ run, request, mode, placement, form, clones, dir, team = null, pickTeam, ticket, writing, renamed = trackerRenamedTools(), boardFiles = false }: {
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string;
  writing: TrackerWriting;
  renamed?: RenamedTools;
  team?: string | null;
  pickTeam: string | null;
  ticket?: Ticket;
  boardFiles?: boolean;
}): string {
  if (ticket !== undefined) return grillBriefText({ ticket, dir });
  if (boardFiles) return boardFiledBriefText({ run, request, mode, placement, form, clones, dir, team, pickTeam, writing });
  const instruction = run.replaceAll("{request}", request).replaceAll("{dir}", dir).replaceAll("{mode}", mode);
  return `# New ticket: ${request.split("\n")[0].slice(0, 120)}

You are a ticket writer on this machine. A person asked for a ticket on the board. Run the \`a11ign:create-ticket\` skill in full for it: its grill, its plan, its ticket in the skill's format, and the plan attached to the ticket. You file the ticket yourself, through the tracker's tools, and the board shows the ticket it made when this run ends.

The one thing you must not do: call the tracker's create-or-update tool with an \`id\`, or change, close, move or delete a ticket you did not create in this run. Create a ticket only with no \`id\`.

## The request

${requestQuoted(request)}

## The person's choices

${formText(placement, form, writing.priorities)}

## The mode

The board chose this run's mode, and it decides how the run works, whatever the instruction under "What to do" says: \`${mode}\`.

${MODE_TEXT[mode]}

## What to do

${instruction}

If the instruction above mentions draft files, ignore that: this run writes no draft, and it files its ticket as this brief says.

Check the tracker before you file, with the read-only ${writing.label} tools, for an open ticket that already asks for the same thing. Name each one under "Possible duplicates" in the description, with the reason. Read the repositories below to write the Done-when from what the code does today.

Repositories on this machine (read only; never change them):

${reposText(clones)}

${MISSING_SKILL}

${STALLING_COMMANDS}

## The ticket

- **Team:** ${teamRule({ team, pickTeam, writing })}
- **Title, description, labels, project and goal:** the skill's Steps 5, 7 and 8, as written. The description ends with \`**Repository:** <repo>\`: the form's repository or, when it names none, the one of the repositories below that holds the work, if one clearly does.
- **Priority:** the number of the form's priority when it names one, else the priority the request warrants, as one of these numbers: ${priorityChoices(writing.priorities)}.
- **Relations:** \`parentId\`, \`blockedBy\` and \`relatedTo\` are set on the ticket you create. Never set \`blocks\`: it writes a relation on another ticket.${renamedRelationsText(writing, renamed)}
- **Status:** make no status move. The skill's Planned move does not happen in this run: the ticket stays in the state it lands in, since a ticket is never updated after it is created here.
- **Plan:** write the plan and its ADRs as the skill's unattended create form says, with "Decisions made without a person", and attach them to the ticket you created, as its Step 10 and \`plan-attachment.md\` say.
- **Tracker tools:** create the ticket with ${bothNames(writing.createTool, renamed)}, with no \`id\`. Attach files with ${writing.attachTools.map((tool) => bothNames(tool, renamed)).join(" and ")}, naming only a ticket this run created.${renamedNamesText(writing, renamed)} ${writing.briefNote}
- **Several tickets:** an epic is its parent and one child per repository. This run creates at most ${MAX_CREATED} tickets.

## The outcome file

Write \`${dir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
{ "kind": "created", "created": ["A11-140"] }
{ "kind": "needs-human", "reason": "<why the run cannot finish, which the board shows as its failure>", "created": ["A11-140"] }
\`\`\`

List in \`created\` every ticket you made, each by its key. Write \`created\` once every ticket is filed and its plan is attached. Write \`needs-human\` only when the run cannot finish at all, and then list in \`created\` any ticket you made before it stopped, so the board shows it. The board checks each key against the tickets this run created, so a key it did not make fails the run.
`;
}

/** A `tool` by its name and each new name in `renamed` that stands for it, as the brief writes them. PURE. */
const bothNames = (tool: string, renamed: RenamedTools): string => [tool, ...newNamesOf(tool, renamed)].map((name) => `\`${name}\``).join(" or ");

/** Whether the creation tool of `writing` has a new name in `renamed`. PURE. */
const isRenamed = (writing: TrackerWriting, renamed: RenamedTools): boolean => newNamesOf(writing.createTool, renamed).length > 0;

const renamedNamesText = (writing: TrackerWriting, renamed: RenamedTools): string => (isRenamed(writing, renamed)
  ? " Use the names your session offers. The new ones take UUIDs for `project`, `parent` and `issue`, and a UUID or the key for `team`." : "");

const renamedRelationsText = (writing: TrackerWriting, renamed: RenamedTools): string => (isRenamed(writing, renamed)
  ? " A tool under a new name takes `parent` as `{ id }`, and `relationships` with `isBlockedBy` and `isRelatedTo` only." : "");

/**
 * The Team line of a new-ticket brief (A11-267): ONE ordered rule, in the same words for every run, so two runs of the same request cannot decide differently. The teams it names are the only part that varies, and they come from the
 * request and the host, never from the run: the request's own team (the board's, set on a request it makes itself), else the team the parent the form names is in, then the configured tracker team (`tickets.pick`), then the workspace's only
 * team, which the run reads with the tracker's read-only tools (the create-ticket skill's own unattended rule), and needs-human only when none is left. PURE.
 * @param given the team inputs, as one object
 * @param given.team the team the board set on the request, or null
 * @param given.pickTeam the team `tickets.pick` lists, or null
 * @param given.writing what the tracker plugin files a ticket with, and its read-only label
 */
function teamRule({ team, pickTeam, writing }: Readonly<{ team: string | null; pickTeam: string | null; writing: TrackerWriting }>): string {
  const requested = team === null
    ? "the request sets no team of its own, so the team of the parent ticket the form names, if it names one. A parent you choose yourself under Auto placement takes its team in the same way"
    : `\`${team}\`, the team the board set on this request. File the ticket in it`;
  const configured = pickTeam === null ? "no team is set on this machine" : `\`${pickTeam}\`, the team the Pick view lists`;
  return `the first of these four that gives a team. The skill's Step 6 takes the team from this brief, and asks nobody.
  1. **The request's own team:** ${requested}.
  2. **The configured tracker team:** ${configured}.
  3. **The workspace's only team:** list the teams with the read-only ${writing.label} tools, leave out each team that is retired or archived, and use the one team left when exactly one is.
  4. **Otherwise** end needs-human, since no team is known. Never choose among several teams.`;
}

/**
 * A Grill run's brief (A11-134): the grill of one existing ticket, which the board holds back until its open decisions are settled. The run asks the person,
 * in its terminal, each open line and, for a screen, its behaviour, and writes the answers to `decisions.md` in its folder. The board writes them into the
 * ticket when the run ends `decided`. The run files nothing and changes nothing in the tracker.
 * @param given the grill's inputs, as one object
 * @param given.ticket the ticket the grill is on
 * @param given.dir the run's folder, which holds its decisions file and its outcome file
 */
function grillBriefText({ ticket, dir }: { ticket: Ticket; dir: string }): string {
  const open = openDecisionOf(ticket.description);
  const needed = sectionsNeeded(ticket);
  const decisions = needed.includes("Decisions")
    ? `- **Decisions:** the open line is \`${open?.line ?? ""}\`, in ${open?.section ?? "the ticket"}. Ask the person about it, and about each other open decision in the ticket's Acceptance, Done-when and Open-check, one question at a time.`
    : "- **Decisions:** none is open.";
  const behaviour = needed.includes("Behaviour")
    ? "- **Behaviour:** the ticket changes a screen. Ask the person what they see, what each control does, and what the empty and the failed states show, one question at a time."
    : "- **Behaviour:** none is to be grilled.";
  return `# Grill ${ticket.key}: ${ticket.title}

You are a ticket writer on this machine, and a person asked for a grill on ${ticket.key}. The board holds the ticket back from a worker until the person has settled its open decisions, and this run is where they settle them.

## The ticket

${ticket.url}

${quoted(ticket.description)}

## What to settle

${decisions}
${behaviour}

## The mode

You are interactive: the person is in this run's terminal. Ask one question at a time, and wait for each answer before the next. To ask a question, end your turn with it: the board shows the question to the person and keeps this run until they answer. Do not write an outcome to ask a question.

## What to do

1. Run the \`a11ign:create-ticket\` skill's grill on ${ticket.key}, in its "grill ${ticket.key}" form, and ask only what is listed under "What to settle".
2. Write \`${dir}/${DECISIONS_FILE}\`: a \`## Decisions\` section when a decision was open, and a \`## Behaviour\` section when the behaviour was to be grilled. Each holds each question and the person's answer, in the person's words as they confirmed them in the terminal. Write nothing else in it.
3. Write \`${dir}/${OUTCOME_FILE}\` as the last thing you do.

File no ticket, attach nothing, and change nothing in the tracker: no create, update, comment or attachment. The read-only tracker tools are yours to use. Change no repository.

${MISSING_SKILL}

## The outcome file

Write \`${dir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
{ "kind": "decided", "ticket": "${ticket.key}" }
{ "kind": "needs-human", "reason": "<the one question the person must answer before the grill can finish>" }
\`\`\`

Write \`decided\` once \`${DECISIONS_FILE}\` holds each section listed under "What to settle" that is not "none". A person may answer you here after a \`needs-human\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}
