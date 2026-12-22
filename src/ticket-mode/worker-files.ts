// @ts-check
// module: what a ticket-mode worker is given -- its brief, and the settings file that holds its rules -- built as pure functions
//
// THE RULES LIVE IN A FILE, NOT ONLY IN FLAGS. herdr restores a session after its own restart as a bare `claude --resume`, which keeps none of the
// flags the pool started it with (`host-units.ts` records the shape). So the permission mode, the model and both hooks are written to the ticket
// folder's `.claude/settings.local.json`, which a resumed session reads again. The flags repeat them for the first start.
//
// THE WORKER CHOOSES THE REPOSITORY AND FINDS ITS COMMANDS. It starts in the ticket's own folder beside the person's repositories, reads the ticket,
// decides where the work lands, and makes a worktree there with `ticket:worktree`. Each repository's `CLAUDE.md`/`AGENTS.md` names how to install,
// test and typecheck it, which is where any engineer looks, so nothing about a repository is declared here or in the host file.
import { join } from "node:path";
import type { StackBase } from "./board-view/pull-status-and-notes.ts";
import type { OverlapStackRecord } from "./board-view/overlap-stack.ts";
import type { MergedStep, StepBase } from "./board-view/plan-steps.ts";
import type { Continues, WriterForm, WriterMode } from "./queue/queue-entries-and-outcomes.ts";
import type { TicketWriterMode } from "./queue/writer-modes.ts";
import type { Placement } from "./writer-placement.ts";
import { DEFAULT_KEYWORDS, type Blocker, type Keywords, type Ticket } from "./source.ts";
import { PUBLISHED_FILE } from "../plugins/contracts/publisher.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import { MAX_CREATED, PRIORITIES, type Priority } from "./writer.ts";
import { OUTCOME_FILE, outcomeExamples } from "./outcome.ts";
import { MOVE_RULE } from "./after-merge-move.ts";
import { AFTER_MERGE_CHECKS_RULE } from "./after-merge/plan-section.ts";
import { CHECK_CHANGED_RULE, heldText, PUSH_ONCE_RULE } from "./ci-spend/rules.ts";
import { END_AT_PUSH } from "./ci-wait.ts";
import { EVIDENCE_BUDGET_RULE, PLANNER_EVIDENCE_BUDGET_RULE } from "./evidence-budget.ts";
import { LIVE_HOST_RULE } from "./live-host-rule.ts";
import { type HeldClaim } from "./path-claims.ts";
import { PLANNER_TICKET_DECISIONS, RELAY_DECISION, TICKET_DECISIONS } from "./brief-decisions.ts";
import { LIVE_CHECK_RULE, PLANNER_SCOPE_RULE, SCOPE_RULE } from "./brief-scope.ts";
import { closedWorkText, type KeptClosedWork } from "./closed-work-account.ts";
import { connectorsText, MISSING_SKILL, quoted, STALLING_COMMANDS } from "./brief-common.ts";
import {
  type Finding, findingsText, lostText, type OpenedPull, openedText, readLine,
} from "./brief-ticket-text.ts";
import type { ReleasedWait } from "./queue/queue-blocker-wait.ts";
import type { TicketRead } from "./ticket-read.ts";
import { type CommentsRead } from "./ticket-comments.ts";
import { localReviewStep } from "./local-review-record.ts";
import { lessonsText, type RepoLessons } from "./retro/lessons-brief.ts";
import {
  CHOICE_LANDS, DONE_CHECKED_OR_NEEDS_HUMAN, PARENT_ONLY_PLAN, PATHS_RULE, PLANNER_DECISIONS,
  PLAN_DEVIATION, blockersText, captureStep, claimsSection, commitStep, continuesText, filesText,
  grillBriefText, parentText, plannerInstruction, projectRepoLine, replacedText, reposText,
  stepsText, teamRule, ticketCommentsText, unclonedText,
} from "./worker-files-m1.ts";
import type { ParentTicket } from "./worker-files-m1.ts";
import { MODE_TEXT, PROPOSE_EDIT, STEP_NOTES, WORKER_DECISIONS, WORKING_OR_NEEDS_HUMAN, draftPullRequestStep, plannedText, readyPullRequestStep, releasedWaitText, stackText } from "./worker-files-m2.ts";
export { ASKED_FILE, CONFLICT_LINE, DENY_FILE, FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, OPENED_FILE, PR_REVIEW_FILE, PR_REVIEW_LOG_FILE, PUBLISH_FILE, READY_FILE, REVIEW_FILE, STALE_OUTCOME_FILE, STOP_ACTIVE_FILE, STOP_COUNT_FILE, TALK_FILE, UNMEETABLE_FINDING, WAITING_FILE, WORKING_STOP_FILE, WRITER_FILE, conflictLine, releasedWaitText, reviewBriefText, talkPrompt, workerFlags, writerTools } from "./worker-files-m2.ts";
export { PLANNING_DENY, PLAN_DEVIATION, STOP_ACTIVE_MS, planBriefText } from "./worker-files-m1.ts";
export type { ParentTicket } from "./worker-files-m1.ts";

/** The file a worker writes last, and the one thing the pool and the stop hook read to know a run has ended. It is defined in `outcome.ts`, which reads it. */
export { OUTCOME_FILE };
export const BRIEF_FILE = "brief.md";
/** The host file's `tickets.connectors`, copied beside the outcome file, where the PreToolUse hook reads it. */
export const CONNECTORS_FILE = "connectors.json";
/** The host's own programs a worker may not write (A11-84), copied beside the outcome file, where the PreToolUse hook reads it. */
export const PROTECTED_FILE = "protected-paths.json";

/** The host's programs a worker may not write, by name in its bin directory: the routing `gh` and the launcher `atomaut`. Their writers are the host's (`host:install`). */
export const PROTECTED_PROGRAMS = ["gh", "atomaut"] as const;
/** The bin directory the installer uses when `host.json` names none. */
export const defaultBinDir = (home: string): string => join(home, ".local", "bin");
/** The paths of the host's protected programs in `binDir`. */
export const protectedPaths = (binDir: string): string[] => PROTECTED_PROGRAMS.map((name) => join(binDir, name));
/** What a publish run writes beside its outcome file: the messages it posted, as `{ "links": ["<message url>", ...] }`. The publisher contract names it (A11-158). */
export { PUBLISHED_FILE };
/** A publish run's brief. It lives in `publish-protocol.ts`, a leaf a publisher plugin's helpers reach without this file (HEY-92). */
export { publishBriefText } from "./publish-protocol.ts";

/** The folder in the ticket's own directory that a planning run writes its plan's files in, for the board to attach. */
export const PLAN_DIR = "plan";
/** What a batch planning run leaves in a ticket's folder, in place of its plan, when only a person can settle the plan. */
export const QUESTION_FILE = "QUESTION.md";
/** A batch planning run's order: each ticket's repository, and the tickets of the batch it waits on (`batch-order.ts`). */
export const ORDER_FILE = "order.json";

/** How a run recorded as stacked opens its pull request, on a machine that keeps drafts and on one that does not (A11-116): with no `--base`, since a pull request is based on the default branch (HEY-184). */
const STACK_OPENED_AS_DRAFT = "`gh pr create --draft`";
const STACK_OPENED_READY = "`gh pr create`, ready";

/** The \`clones\` keys, each quoted, for a brief that asks for one of them by name. */
const cloneNames = (clones: Readonly<Record<string, string>>): string => Object.keys(clones).map((name) => `\`${name}\``).join(", ");

/** One conflict sentence, as `conflictLine` writes it: the pull request's address, then its base branch. */
const CONFLICT_SENTENCE = /\S+ conflicts with its base branch \S+\./g;

/** The conflict lines a text names, one per line, or null when it names none. PURE. */
export function conflictsIn(text: string): string | null {
  const found = text.match(CONFLICT_SENTENCE);
  return found === null ? null : found.join("\n");
}

/** One ticket of a batch, as its planning brief names it: the ticket, its downloaded files, and the ticket it is part of. */
export type BatchTicket = Readonly<{ ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[] }>;

/**
 * A batch planning run's brief, as markdown: plan every ticket in `tickets` in one run, change no code, and leave a folder of plan files (or a
 * question) per ticket, and the batch's order, in `planDir`. `runDir` holds the run's outcome file. `run` is the host file's
 * `tickets.planner.run`, with the tickets and the folder filled in.
 */
export function batchPlanBriefText({ tickets, runDir, planDir, clones, uncloned = [], run, notes, connectors = [], claims = [], lessons = [] }: {
  tickets: readonly BatchTicket[]; runDir: string; planDir: string; clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; claims?: readonly HeldClaim[];
  /** The lessons of the repositories the batch's tickets are planned for (A11-432), read as the run starts while `tickets.lessons` is on; none otherwise. */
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

/** One ticket's section of a batch's brief. Its description is quoted, as a parent's is, so its headings cannot read as the brief's. */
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
 */
export function briefText({ ticket, folder, ticketDir, attachments, parent = null, blockers = [], stackedOn = [], overlapStack, steps = [], continues, stepBase, clones, worktreeCommand, prOpenCommand, notes,
  connectors = [], planned = false, drafts = true, designTools = false, capture = false, prReview = null, keywords = DEFAULT_KEYWORDS, repo = null, read, comments, findings = [], closed = [], numberedSteps = false, opened = [], held, released = [], lost, replaced, localReviewCommand, lessons = [] }: {
  ticket: Ticket; folder: string; ticketDir: string; attachments: readonly string[]; parent?: ParentTicket | null; blockers?: readonly Blocker[];
  stackedOn?: readonly StackBase[]; overlapStack?: OverlapStackRecord; steps?: readonly MergedStep[]; continues?: Continues; stepBase?: StepBase; clones: Readonly<Record<string, string>>; worktreeCommand: string; prOpenCommand: string; notes?: string;
  connectors?: readonly string[]; planned?: boolean; drafts?: boolean; designTools?: boolean; capture?: boolean; prReview?: string | null; keywords?: Keywords; repo?: string | null;
  read?: TicketRead; comments?: CommentsRead; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; numberedSteps?: boolean; opened?: readonly OpenedPull[]; held?: string; released?: readonly ReleasedWait[];
  /** When the board found the run lost in a restart and queued it again (A11-279), for the section that says its worktree holds the earlier run's work. */
  lost?: number;
  replaced?: string;
  localReviewCommand?: string;
  /** The lessons of the run's repositories (A11-432), read as it starts while `tickets.lessons` is on; none otherwise. */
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
${parentText(parent)}${blockersText(blockers.filter(({ key }) => !stacked.has(key)), findings)}${stackText(stackedOn, worktreeCommand, drafts ? STACK_OPENED_AS_DRAFT : STACK_OPENED_READY, overlapStack)}${stepsText(steps, { base: stepBase, worktreeCommand, opening: drafts ? STACK_OPENED_AS_DRAFT : STACK_OPENED_READY })}${continuesText(continues, ticket.key)}${openedText(opened)}${closedWorkText(closed, "pull request")}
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

A partial pull request adds \`"partial": "<what remains>"\` to its \`${drafts ? "draft-pr" : "ready-pr"}\` line, the same words as its body's \`Partial:\` line, so the board leaves the ticket open when it merges. When the plan has numbered steps, \`partial\` begins \`step <N> of <M>\`: the board queues step N + 1 when that pull request merges. A step the plan says repeats, such as an open-ended loop of passes, words each pass's \`partial\` and \`Partial:\` line \`pass <N> of step <S> (repeats)\`: its merge does not move the plan on, and the step ends with a \`Partial:\` that names the next step, \`step <S> of <M>\`, or with \`${keywords.closing}\`. A pull request that completes the ticket has no \`partial\`. \`partial\` is what remains of the ticket once every pull request of this run has merged, and only build work a later run does. It is not what one pull request leaves to its sibling in this run, and not an After-merge line of the Done-when: a run whose pull requests finish the ticket together has no \`partial\`. \`partial\` names what is still owed, never what was done: when the pull request's body says \`${keywords.closing} ${ticket.key}\`, the outcome has no \`partial\` at all. The board follows the merged pull request's own \`${keywords.closing}\` or \`Partial:\` declaration when the two disagree, and shows the disagreement on the card.

${DONE_CHECKED_OR_NEEDS_HUMAN}

${PROPOSE_EDIT}

${WORKING_OR_NEEDS_HUMAN}
${numberedSteps ? `\n${STEP_NOTES}\n` : ""}
A person may answer you here after a \`needs-human\` or \`wrong-repo\` outcome. If one does, carry on with what they said, and write the outcome file again as the last thing you do.
`;
}

/** The hook command a settings file names: this tool's `ticket:hook`, by absolute path, so it runs without the tool on `PATH`. */
export type HookCommand = Readonly<{ node: string; bin: string }>;

/**
 * The ticket folder's `.claude/settings.local.json`. `readDirs` are the person's repositories, which the worker reads but never changes.
 * `plugins` are enabled here because a worker starts in the ticket's folder, where no project settings of the person's apply. A new-ticket run
 * (`writer`, the tracker's create tool) also records each ticket it creates, as the creation returns (`ticket:hook post-tool-use`), so the board can check its outcome. Any other run records, the same way, the pull request a Bash command of its own opens.
 */
export function workerSettings({ model, ticketDir, readDirs, hook, plugins = [], writer = null }: {
  model: string; ticketDir: string; readDirs: readonly string[]; hook: HookCommand; plugins?: readonly string[]; writer?: Pick<TrackerWriting, "createTool"> | null;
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
      // A new-ticket run records each ticket it creates; every other run records the pull request a command of its own opens (A11-358).
      PostToolUse: [{ matcher: writer === null ? "Bash" : writer.createTool, hooks: [command("post-tool-use")] }],
    },
  };
}

/** The first prompt of a new-ticket run: a pointer to its brief. */
export function writerPrompt(dir: string, mode: WriterMode = "quick"): string {
  const first = mode === "grill" ? " Your first message to me is your first question." : "";
  return `Read ${dir}/${BRIEF_FILE} and follow it.${first}`;
}

/** The first prompt: a pointer to the brief, short enough that no quoting or argument limit can cut it. */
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

/** A review run's first prompt, which a resumed worker reads after its own earlier turns. */
export function reviewPrompt(ticketDir: string, cause: RoundCause = "approved"): string {
  return `${ROUND_CAUSES[cause]} Read ${ticketDir}/${BRIEF_FILE} and follow it.`;
}

/** The request, quoted line by line, so a request that names a command or a path reads as the person's words, not as instructions to this run. */
const requestQuoted = (request: string): string => request.split("\n").map((line) => `> ${line}`).join("\n");

/** How many choices the form offers: project, repository, goal, priority and parent. */
const CHOICES_OFFERED = Object.keys(CHOICE_LANDS).length;

/** What the brief says of an `auto` request: the writer makes each of the five choices (A11-199). */
const AUTO_TEXT = "Auto placement: choose the project, repository, goal, priority and parent from the request, as the skill's Steps 7 and 8 say.";

/**
 * The form's choices as the brief's requirements (A11-199). An `auto` request names none, and the writer makes all five. A `manual` request lists each
 * choice the person made, as a requirement, and leaves the rest to the writer. PURE.
 */
const formText = (placement: Placement, form: WriterForm, priorities: TrackerWriting["priorities"]): string => {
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

/** The priorities as the brief lists them for the writer to choose from: each name with the tracker's number, most urgent first. PURE. */
const priorityChoices = (priorities: TrackerWriting["priorities"]): string => PRIORITIES.map((name) => `${name} ${priorities[name]}`).join(", ");

/**
 * A new-ticket run's brief (A11-94, A11-124, A11-135): the instruction the machine configures, with the person's request, the folder and the board's mode
 * filled in, the choices the form made and where each lands, the team, the repositories it may read, and the outcome it writes last. The run runs the
 * create-ticket skill in full, in the mode the board chose, and files its own ticket and plan through the tracker's tools (`writerTools`).
 * Its one prohibition is an update to a ticket it did not create. PURE.
 */
export function writerBriefText({ run, request, mode, placement, form, clones, dir, team = null, pickTeam, ticket, writing }: {
  run: string; request: string; mode: TicketWriterMode; placement: Placement; form: WriterForm; clones: Readonly<Record<string, string>>; dir: string;
  /** What the tracker plugin files a ticket with: its tools, its priority numbers and what to call it. */
  writing: TrackerWriting;
  /** The team the board set on this request (`WriterRun.team`), or null: the first team the brief's Team rule takes (A11-267). */
  team?: string | null;
  /** The team `tickets.pick` lists, or null: the configured tracker team, the second the Team rule takes. */
  pickTeam: string | null;
  /** The ticket a Grill run grills, read as it is now. A Grill run's brief is the grill of that ticket, and files nothing (A11-134). */
  ticket?: Ticket;
}): string {
  if (ticket !== undefined) return grillBriefText({ ticket, dir });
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

Check the tracker before you file, with the read-only ${writing.label} tools (\`get\`, \`list\`, \`search\`, \`extract\`), for an open ticket that already asks for the same thing. Name each one under "Possible duplicates" in the description, with the reason. Read the repositories below to write the Done-when from what the code does today.

Repositories on this machine (read only; never change them):

${reposText(clones)}

${MISSING_SKILL}

${STALLING_COMMANDS}

## The ticket

- **Team:** ${teamRule({ team, pickTeam, writing })}
- **Title, description, labels, project and goal:** the skill's Steps 5, 7 and 8, as written. The description ends with \`**Repository:** <repo>\`: the form's repository or, when it names none, the one of the repositories below that holds the work, if one clearly does.
- **Priority:** the number of the form's priority when it names one, else the priority the request warrants, as one of these numbers: ${priorityChoices(writing.priorities)}.
- **Relations:** \`parentId\`, \`blockedBy\` and \`relatedTo\` are set on the ticket you create. Never set \`blocks\`: it writes a relation on another ticket.
- **Status:** make no status move. The skill's Planned move does not happen in this run: the ticket stays in the state it lands in, since a ticket is never updated after it is created here.
- **Plan:** write the plan and its ADRs as the skill's unattended create form says, with "Decisions made without a person", and attach them to the ticket you created, as its Step 10 and \`plan-attachment.md\` say.
- **Tracker tools:** create the ticket with \`${writing.createTool}\`, with no \`id\`. Attach files with ${writing.attachTools.map((tool) => `\`${tool}\``).join(" and ")}, naming only a ticket this run created. ${writing.briefNote}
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

