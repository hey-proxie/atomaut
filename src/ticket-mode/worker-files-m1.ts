/**
 * Split out of `src/ticket-mode/worker-files.ts` so every part stays within 500 lines (max-lines burndown, module 31 declarations).,Moved: CHOICE_LANDS, DISPUTED_REVIEW, DONE_CHECKED_OR_NEEDS_HUMAN, PARENT_ONLY_PLAN, PATHS_RULE, PLANNER_DECISIONS, PLANNING_DENY, PLAN_DEVIATION, ParentTicket, STOP_ACTIVE_MS, blockersText, captureStep, changedText, claimsSection, commitStep, continuesText, filesText, grillBriefText, openPullRequestStep, overlapText, parentText, planBriefText, plannerInstruction, projectRepoLine, replacedText, reposText, roundPushStep, stepsText, teamRule, ticketCommentsText, unclonedText. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { neverFinishes } from "./board-view/waits-on.ts";
import type { OverlapStackRecord } from "./board-view/overlap-stack.ts";
import type { MergedStep, StepBase } from "./board-view/plan-steps.ts";
import { isStackedOnOpenStep } from "./board-view/step-stack.ts";
import { stackedStepText } from "./stacked-step-text.ts";
import type { DenyRule } from "./settings.ts";
import type { Continues, WriterForm } from "./queue/queue-entries-and-outcomes.ts";
import { type Blocker, type Keywords, type Ticket } from "./source.ts";
import type { TrackerWriting } from "../plugins/contracts/tracker.ts";
import { DECISIONS_FILE } from "./writer.ts";
import { repoOfProject } from "./project-repo.ts";
import { OUTCOME_FILE, outcomeExamples } from "./outcome.ts";
import { closingWordsOf } from "./ticket-references.ts";
import { ESCALATION_RULE } from "./escalation.ts";
import { DISPUTE_PHRASES } from "./standoff-dispute.ts";
import { MOVE_RULE } from "./after-merge-move.ts";
import { BLOCKED_BY_RULE } from "./plan-blockers.ts";
import { AFTER_MERGE_CHECKS_RULE } from "./after-merge/plan-section.ts";
import { PLANNER_EVIDENCE_BUDGET_RULE } from "./evidence-budget.ts";
import { openDecisionOf, sectionsNeeded } from "./open-decisions.ts";
import { claimsText, type HeldClaim } from "./path-claims.ts";
import { PLANNER_TICKET_DECISIONS } from "./brief-decisions.ts";
import { PLANNER_SCOPE_RULE } from "./brief-scope.ts";
import { closedWorkText, type KeptClosedWork } from "./closed-work-account.ts";
import { connectorsText, MISSING_SKILL, quoted, STALLING_COMMANDS } from "./brief-common.ts";
import {
  diffText, type Finding, findingsText, readLine, type Replan, replanText,
} from "./brief-ticket-text.ts";
import { replacedLine } from "./fallback-once.ts";
import type { TicketRead } from "./ticket-read.ts";
import { commentsText, type CommentsRead } from "./ticket-comments.ts";
import { lessonsText, type RepoLessons } from "./retro/lessons-brief.ts";

/** How long a `stop-active` file holds the board off: an older one is a hook that crashed, which the board does not wait for. */
export const STOP_ACTIVE_MS = 60_000;

/**
 * What a planner does with a ticket that is only a parent: an epic whose work is all in the tickets under it is not work for one run, so its plan
 * says so and points the person at the children, rather than planning a run of its own (A11-24, an epic, was handed to a person on 2026-10-17).
 */
export const PARENT_ONLY_PLAN = "A ticket that is only a parent, an epic whose work is all in the tickets under it, gets no plan for a run of its own. Its plan says that it is only a parent, names the child tickets that hold its work, and suggests the person queues those children instead of a run on it.";

/**
 * When a worker writes `done`, `checked` and `needs-human` (A11-91). `done` completes the ticket on the board, so it is written only when every Done-when
 * item is verified and the evidence says what was seen. `checked` is for a run that found nothing to change and cannot write `done`: it says whether its
 * ticket is finished, which the board then closes, or what is left (HEY-273). `needs-human` puts the run in the board's Needs you and keeps its workspace open for an answer, so a worker that only found nothing to change
 * must not write it.
 */
export const DONE_CHECKED_OR_NEEDS_HUMAN = [
  "Write `done` only when no code and no pull request is needed and **every Done-when item of the ticket is verified**: you ran or read what each item asks, and it holds. The `evidence` list has one line per Done-when item: what you ran or read, and what it showed (a command and its result, a link, a file and line). A prediction is not evidence: say what you saw, not what you expect. The board completes the ticket on your `done`. Never write `done` for a ticket with open sub-issues, which complete it, and never after you opened a pull request, whose merge completes the ticket.",
  "Write `checked` when you looked at what the ticket asks and nothing needs to change, but you cannot write `done`. Say in its reason what you checked and what you found, and say whether the ticket is finished. Write `\"finished\": true` only when nothing is left for anyone to do on it (it is superseded, say): the board then closes the ticket with your reason, unless it sees a plan step, an open pull request or an open sub-issue. Otherwise write `\"finished\": false` with `\"left\"`, what is left to do, and `\"who\"`, who acts on it: a Done-when item is not verifiable by you, or the ticket is only a parent whose work is all in its child tickets (name them, so the person queues them). The ticket then stays open.",
  "Write `needs-human` only for an item on the escalation list, with its id in `escalation`: it asks a person for an answer, and the run waits for one. Any other question you decide yourself and list under \"Decisions made without a person\" in the pull request body: it is not a reason to stop.",
].join("\n\n");

/**
 * What a planner does with a decision (A11-257, which replaced A11-134's rule that a product decision ends in a `QUESTION.md`). "The planner should have already planned anything out": it settles everything that is not on the escalation
 * list, taking the option it would have recommended, and writes each decision in the plan for the worker and the reviewer, which both treat the plan's decisions as binding. A screen's behaviour is settled the same way, under
 * `**Behaviour:** settled by the planner`; the plan check refuses a screen plan without it (`missingBehaviour`, `open-decisions.ts`).
 */
export const PLANNER_DECISIONS = `${ESCALATION_RULE}\n\nYou decide everything that is not on the list yourself, from the boards, the code, the ADRs and the ticket's Decisions, so that a worker finds it settled in the plan and has nothing to ask. Where you would have recommended an option, take it. That covers a product decision, a wording question, an open line in the ticket such as "decide whether ...", and a screen's behaviour: there is no behaviour grill to wait for. A \`QUESTION.md\` is written only for an item on the list, and starts with \`**Escalation:** <id>\`; the plan check refuses one that does not. A decision of the ticket's that your plan cannot follow is the \`contradicts\` item: stop with a \`QUESTION.md\` that starts \`**Escalation:** contradicts\`, rather than a plan with a \`Conflicts:\` bullet. The plan records its decisions in a \`## Key decisions\` section and in its \`## Decisions made without a person\` section, which a worker and a reviewer are bound by. Each bullet of the second starts with \`Technical:\` or \`Product:\` and gives its reason; a \`Product:\` bullet is no defect. When the work changes a screen and the ticket has no \`**Behaviour:** settled\` line, the plan carries the line \`**Behaviour:** settled by the planner\`, followed by each behaviour decision with its reason: what the person sees, what each control does, and what happens on an empty and a failed state. The board refuses the plan of a screen ticket without that line.`;

/** What a planning run may not do, beside the machine's own refusals: it reads the repositories and changes none. */
export const PLANNING_DENY: readonly DenyRule[] = Object.freeze([
  // git's subcommand, after any -C/-c/--option: a word only searched for, as in `git grep add`, is not one.
  { pattern: "\\bgit(?:\\s+-[Cc]\\s+\\S+|\\s+--?[\\w-]+(?:=\\S+)?)*\\s+(?:commit|push|checkout|switch|worktree|add|reset|restore|stash|merge|rebase|cherry-pick|am|apply|rm|mv|clean|tag)\\b",
    reason: "a planning run changes no repository: it reads them, and writes its plan's files and nothing else" },
  { pattern: "\\bgh\\s+pr\\s+(?:create|edit|ready|merge|close|comment|review)\\b", reason: "a planning run opens and changes no pull request: a worker does, once the plan is attached" },
  { pattern: "ticket:worktree", reason: "a planning run makes no worktree: it reads the repositories as they are" },
]);

/** The ticket a worker's ticket is part of, and the paths of its downloaded files. */
export type ParentTicket = Readonly<{ ticket: Ticket; attachments: readonly string[] }>;

/**
 * The planning run's brief, as markdown: plan the ticket with this machine's planner, change no code, and leave the plan's files in `planDir`
 * for the board to attach. `run` is the host file's `tickets.planner.run`, with the ticket and the folder filled in. `replaced` is why the board replaced the run's planner with this fresh one (A11-490), when it did.
 */
export function planBriefText({ ticket, ticketDir, planDir, attachments, parent = null, clones, uncloned = [], run, notes, connectors = [], read, comments, blockers = [], findings = [], closed = [], claims = [], replan, replaced, lessons = [] }: {
  ticket: Ticket; ticketDir: string; planDir: string; attachments: readonly string[]; parent?: ParentTicket | null;
  clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; claims?: readonly HeldClaim[]; replan?: Replan;
  /** The lessons of the repository the ticket is planned for (A11-432), read as the run starts while `tickets.lessons` is on; none otherwise. */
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

/** The host file's `tickets.planner.run` with the tickets it plans, comma-separated, and the folder their plans go in filled in. */
export const plannerInstruction = (run: string, keys: readonly string[], dir: string): string =>
  run.replaceAll("{keys}", keys.join(", ")).replaceAll("{key}", keys.join(", ")).replaceAll("{dir}", dir);

/**
 * What a planner is told of a ticket's repository: its project's, from the address in the project's summary (`project-repo.ts`), which is the default for
 * its `repo` unless the work belongs in another repository. A project naming none leaves the choice to the planner (A11-116). PURE.
 */
export const projectRepoLine = (ticket: Ticket, clones: Readonly<Record<string, string>>, uncloned: readonly string[] = []): string => {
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
 */
export const unclonedText = (uncloned: readonly string[]): string => (uncloned.length === 0 ? "" : `

These repositories of the organisation are not cloned on this machine yet. They are as good a choice as the ones above: name one, and the board clones it before a worker starts. You cannot read them, so plan from the ticket.

${uncloned.map((name) => `- \`${name}\``).join("\n")}`);

/**
 * The parent's section of the brief, or nothing for a ticket with no parent. Its description is quoted, so its own headings, such as its acceptance
 * criteria for every part, cannot read as the worker's.
 */
export function parentText(parent: ParentTicket | null): string {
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

/** A ticket's downloaded files as a list, with the order to read them first, or "None.". */
export function filesText(attachments: readonly string[]): string {
  if (attachments.length === 0) return "None.";
  return `Read every file here before you start. A plan among them is the agreed approach, so follow it.\n\n${attachments.map((path) => `- \`${path}\``).join("\n")}`;
}

/** The section that carries a ticket's comments (`ticket-comments.ts`), or nothing for a caller that read none. PURE. */
export function ticketCommentsText(comments: CommentsRead | undefined, ticket: Ticket, audience: "plan" | "pull request", heading?: string): string {
  return comments === undefined ? "" : commentsText(comments, { url: ticket.url, audience, heading });
}

/**
 * The brief's section on the paths other tickets hold and how to plan beside them (A11-212): the list, printed from the same array the board writes to the run's claims file, and the rules that keep tickets side by side.
 * `extra` is a bullet added after the rules. PURE.
 */
export function claimsSection(claims: readonly HeldClaim[], extra = ""): string {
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
export const PATHS_RULE = "Each plan file ends with a `## Paths` section listing every file or directory its work will change, one bullet each, as `- \`<repo>:<path>\``: `<repo>` is one of the repository names above, and a path ending in `/` names a directory. That one section is what the board's overlap wait and `pr:open` both read, so list the narrowest paths that hold the work, and no more: each file the work changes, or a folder only this ticket writes into. Do not list `.acceptance/` or `.changeset/`: the board ignores them, and a pull request needs them whatever the plan says. A plan delivered in numbered steps, one pull request each, gives each step a `### Step <N> of <M>: <title>` section that ends with that step's own `- \`<repo>:<path>\`` bullets: the board holds only the current step's paths and its open pull requests' files, and gives a reviewer that step's section. `## Paths` still lists every path of every step, because `pr:open` reads it as the Region.";

/**
 * Step 6 of the brief: how the worker opens its pull requests, as a draft (the default) or ready for review (`tickets.drafts: false`). The command is
 * `pr:open`, which checks the body and the diff against the ticket before it sends anything (A11-74); `gh pr create` is not used. The body names the
 * ticket with the tracker's closing keyword when the pull request completes it, and with its non-closing one, plus a `Partial:` line, when it is partial
 * (A11-92): the tracker closes a ticket on a merge only for the first.
 */
export function openPullRequestStep(opening: string, ticket: Ticket, prReview: string | null, keywords: Keywords, read: TicketRead | undefined): string {
  const { closing, nonClosing } = keywords;
  // A reviewer reads the pull request and not this brief, so the body says which version of the ticket the work was done against (A11-167).
  const updatedAt = read?.updatedAt ?? null;
  const workedAgainst = updatedAt === null ? "" : ` It carries the line \`Worked against the ticket as updated ${updatedAt}\`, so a reviewer can tell which text the work was done against.`;
  const reviewLine = prReview === null ? "" : `carries the line \`Pre-PR review: ${prReview} ran on the whole diff; it changed: <what, or nothing>\`, `;
  return `6. Push the branch and open ${opening} The body links ${ticket.url}, and names the ticket \`${closing} ${ticket.key}\` when this pull request completes it (its done-when is fully met), so the tracker closes the ticket when it merges. When the pull request is partial and leaves part of the ticket to do, it names the ticket \`${nonClosing} ${ticket.key}\` instead, with a \`Partial: <what remains>\` line, and the ticket stays open; a pull request that completes the ticket is never written with \`${nonClosing}\`. The tracker also completes the ticket on merge when it reads any of ${closingWordsOf(keywords).map((word) => `\`${word}\``).join(", ")} followed by a ticket key ANYWHERE in the body, code spans and quoted examples included, whatever else the body says: a partial body never writes one next to the ticket's key, even to quote it, and describes the example in words instead ("the closing keyword followed by the key"). \`Partial:\` is for build work a later run of this ticket does, a plan step. An After-merge line of the ticket's Done-when is not partial: the board completes the ticket when the pull requests merge and lists those lines, so a pull request that leaves only After-merge lines names the ticket \`${closing} ${ticket.key}\`. When your pull requests finish the ticket together (two repositories, say), each names the ticket \`${nonClosing} ${ticket.key}\`, because one \`${closing}\` would complete the ticket on the first merge, and each \`Partial:\` line names the run's other pull requests; your outcome then has no \`partial\`, and the board completes the ticket once all of them have merged. When the plan has numbered steps, the \`Partial:\` line begins \`step <N> of <M>\`, and the last step's pull request names the ticket \`${closing} ${ticket.key}\` and has no \`Partial:\` line. A pull request that names the ticket with \`${nonClosing}\` also carries the line \`Closes: none — step <N> of <M> of ${ticket.key}; <what closes it>\` (its first word is the code host's own, whatever the tracker's words are), so that a repository whose CI reads a row declaration (a pull request number, or \`Closes: none — <reason>\`) accepts it; pull requests that finish the ticket together each carry \`Closes: none — ${ticket.key} completes when <the other pull requests> merge\`. The last step's pull request carries no \`Closes: none\` line. The key goes after \`none\`, never straight after a closing word. The body says what changed and how you verified it, ${reviewLine}and, when the change is visible, shows it: take screenshots with what this machine provides (see "On this machine" when there is such a section), or else end the body with "Screenshot pending". It carries an \`Outside-Region: <path> — <reason>\` line for each path outside the plan's \`## Paths\` (or its \`## Region\`, in a plan written before \`## Paths\`), and either a changeset or a \`no-release: <reason>\` line. A pull request that needs another repository's unmerged one says so in its body. If \`pr:open\` refuses, fix what it names and run it again. Exit code 3 means the pull request exists: do not run it again, and run only the step its message names.${workedAgainst}`;
}

/**
 * Step 5a of the brief on a machine with `tickets.capture: true`, before step 6 opens the pull request: a change that alters a page of the board is captured, and the
 * image is shown there, so the worker does not end `needs-human` to ask a person to look (A11-151). The image is committed under `.acceptance/`, which the
 * board ignores, and linked by its commit's sha, which exists once it is committed.
 */
export function captureStep(ticketDir: string): string {
  return `5a. If your change alters what a page of the board looks like, capture each such page before you open the pull request in step 6: run \`atomaut ticket:capture <route> --size 1280x800 --out ${ticketDir}/captures/\`, where <route> is the board's route to the page, such as \`/settings/models\` for the Settings page or \`/tickets\` for the board. The command prints the PNG's path, or names what stopped it: fix what it names and run it again. Commit each PNG as \`.acceptance/captures/<name>.png\` on your branch, and link it in the pull request body as \`![<name>](https://github.com/<owner>/<repo>/blob/<head sha>/.acceptance/captures/<name>.png?raw=true)\`, with the sha of the commit that adds it. If step 5 names a review skill, run it again after this commit, as step 5 says of any commit. Do not end \`needs-human\` to ask a person to look at the page: the capture is that check.`;
}

/**
 * Step 5 of the brief, the commit. With the machine's pre-PR review skill named, the review runs after the commit, on the whole diff, before a push or a
 * pull request, and again after each commit of a fix: the hook gates a push on a review since the last commit, so this is the order it allows (A11-86).
 */
export function commitStep(prReview: string | null): string {
  if (prReview === null) return "5. Commit with a conventional commit message.";
  return `5. Commit with a conventional commit message. Then, BEFORE you push or open a pull request, review your whole diff: call the Skill tool with \`${prReview}\` on \`git diff <the repository's default branch>...HEAD\` and anything uncommitted. Fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes. The hook refuses a push or a pull request until the skill has run since your last commit, so after you commit fixes run it again. Stop when a run finds nothing to change.`;
}

/**
 * The section naming the work that merged before a run a person's Queue started for what remains of a merged partial run, when no numbered step names it (HEY-225), or nothing for any other run: `continues` is what merged and what remains, and `key` is the ticket's. The worker builds only what the last run declared remained.
 */
export function continuesText(continues: Continues | undefined, key: string): string {
  if (continues === undefined) return "";
  const merged = continues.prs.map((url) => `- ${url}`).join("\n") || "- no pull request recorded";
  return `
## What already merged

The pull requests of an earlier run of this ticket merged. A person queued this run for what remains:

${merged}

What remains, as the last run declared: ${continues.remains}. Build only that. If it is a numbered step of the plan, name it \`step <N> of <M>\` in your \`Partial:\` line, or say \`Closes ${key}\` when it finishes the ticket.
`;
}

/**
 * The section naming the plan steps already merged, or nothing for a run that is not a later step (A11-168). The board queued this run when a `Partial` pull request of the
 * ticket merged: its worktree is the earlier step's branch, whose pull request is merged, so the worker brings the default branch into it and opens a NEW pull request. A run stacked on the open pull request of the step before it (`stack`, A11-557) is given {@link stackedStepText} instead.
 */
export function stepsText(steps: readonly MergedStep[], stack: Readonly<{ base: StepBase | undefined; worktreeCommand: string; opening: string }>): string {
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
 * What the brief says when the run is stacked on a run whose files overlap its own and not on a blocker (A11-374): that run does not block this ticket, the board stacked this one on it so the two do not conflict when they merge, and the other runs it overlaps
 * that it could have stacked on instead, with their branches, which the worker brings in only if its work needs them. PURE.
 */
export function overlapText(overlap: OverlapStackRecord | undefined): string {
  if (overlap === undefined) return "";
  const files = overlap.shared === null ? "files in the same repository, not known yet" : `\`${overlap.shared}\`, which this ticket changes too`;
  const others = overlap.others.map(({ key, branch }) => `\n${key} also touches files you will change, on branch \`${branch}\`. Merge it into your branch only if your work needs it; otherwise leave it, and the board restacks you as the stack below merges.`).join("");
  return `\n${overlap.key} does not block this ticket. It changes ${files}, so the board stacked this one on it: the two merge in order, and each conflict is resolved once.${others}\n`;
}

/**
 * The section naming the tickets that blocked this one, or nothing for a ticket that had none. A blocker's merge can come minutes before the
 * release it feeds, such as a package version, so the worker checks the release is out rather than finding it missing. A blocker that will never
 * finish (canceled, a duplicate) was not waited for (A11-497): it is named apart, so the worker does not rely on its work.
 */
export function blockersText(blockers: readonly Blocker[], findings: readonly Finding[] = []): string {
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

/** The paragraph a fresh agent's brief starts with, saying `why` the board replaced the agent before it (A11-490); empty for any other start. PURE. */
export const replacedText = (why: string | undefined): string => (why === undefined ? "" : `${replacedLine(why)}\n\n`);

/**
 * The review round's section on a ticket that changed since the round before it read it: when each text was read and last updated, the lines that differ, and the text the round read before (A11-167). Nothing
 * when the description is the same, or when the round before it is not known.
 */
export function changedText(previous: TicketRead | undefined, read: TicketRead | undefined): string {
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

/**
 * What a worker does before it pushes a departure from a decision of the plan (HEY-82). On A11-583 the worker found a decision's premise false, took another way and said so in a README, and the reviewer blocked three rounds on the departure:
 * only the ticket's Decisions bind the reviewer, so the departure is asked of a person, who records it there.
 */
export const PLAN_DEVIATION = "When your change departs from a decision of the plan, for example because you found its premise false, do not push it yet. First raise it as a session ask: write a `working` outcome whose `waitingOn` is "
  + "`[{ \"session\": \"Decide on <KEY>'s plan decision \\\"<the decision quoted>\\\": the worker found <the evidence>. To accept the departure, record it with add_decision <KEY> \\\"<the decision line you propose>\\\" in atomaut mcp; to keep the plan, answer so and the worker meets the decision as written.\", \"escalation\": \"contradicts\" }]`, "
  + "with an `until`, and end your turn. Push once the board wakes you with the answer, following it. A note in the README or the pull request body alone does not record a departure. A departure the ticket's Decisions already record needs no ask.";

/**
 * What a round does with a review that requests changes against a decision (A11-257, which replaced A11-213's stop). A11-213 ended the round `needs-human` so the request reached a person; with the plan's decisions binding the reviewer too,
 * the worker makes no change for it, replies quoting the decision, and ends the round `reviewed`. That reply starts the reviewer's re-review of the same head (A11-156), which the decision now binds, and A11-213's flag for a
 * CHANGES_REQUESTED pull request left idle backs it up. A request it judges wrong on other grounds is answered with the evidence, and none of these ends in a stop that is not on the escalation list.
 */
export const DISPUTED_REVIEW = "When a review requests changes that go against the plan or the ticket's Decisions: make no change for it, reply on that pull request quoting the decision (the plan's line, or the ticket's Decisions entry with its heading), "
  + "and end the round `reviewed`. Your reply starts the reviewer's re-review of the same head, which that decision binds. A request you judge wrong on other grounds is answered with the evidence. End `needs-human` only for an item on the escalation list. "
  + `Start the line that disputes a decision with \`${DISPUTE_PHRASES[0]}\`, and the line that says the plan's own decision cannot be met, with the evidence, with \`${DISPUTE_PHRASES[1]}\`: if the reviewer is still not convinced at the same head, the board sends the dispute to the planner (where this machine has one), who can change a decision of the plan, and then back to you.`;

/**
 * The commit-and-push step of a round. With the machine's pre-PR review skill named, the round reviews the whole diff after its last commit and before
 * it pushes, as step 5 of the brief does, so the hook's gate on a push is met (A11-86).
 */
export function roundPushStep(prReview: string | null): string {
  if (prReview === null) return "Commit with a conventional commit message, and push. Never force-push.";
  return `Commit with a conventional commit message. Then, BEFORE you push, review the whole diff of each pull request, base to head: call the Skill tool with \`${prReview}\`, fix every finding, re-run the repository's tests, typecheck and lint, and commit the fixes. The hook refuses a push until the skill has run since your last commit, so after you commit fixes run it again. Stop when a run finds nothing to change, then push. Never force-push. Say in your reply on each pull request what the review changed.`;
}

/** Where each of the form's choices lands on the ticket, as the brief says it. */
export const CHOICE_LANDS: Readonly<Record<keyof WriterForm, string>> = {
  project: "the project of the ticket, by its name",
  repo: "the last line of the description: `**Repository:** <repo>`",
  goal: "a label in the group `Goal`",
  priority: "the ticket's priority number",
  parent: "the ticket's `parentId`: the ticket is filed as a child of it",
};

/**
 * The Team line of a new-ticket brief (A11-267): ONE ordered rule, in the same words for every run, so two runs of the same request cannot decide differently. The teams it names are the only part that varies, and they come from the
 * request and the host, never from the run: the request's own team (the board's, set on a request it makes itself), else the team the parent the form names is in, then the configured tracker team (`tickets.pick`), then the workspace's only
 * team, which the run reads with the tracker's read-only tools (the create-ticket skill's own unattended rule), and needs-human only when none is left. PURE.
 */
export function teamRule({ team, pickTeam, writing }: Readonly<{ team: string | null; pickTeam: string | null; writing: TrackerWriting }>): string {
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
 */
export function grillBriefText({ ticket, dir }: { ticket: Ticket; dir: string }): string {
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
