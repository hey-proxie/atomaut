// @ts-check

/**
 * The pull request steps of a work brief: how a worker opens its pull request, as a draft or ready for review, and how it captures its pages and commits its change.
 */

import { AFTER_MERGE_BRIEF_RULE } from "../after-merge/body-part.ts";
import { closingWordsOf } from "../ticket-source/ticket-references/reference-lines.ts";
import type { OpeningStepInput, PullRequestStepInputs } from "./work-pull-request-steps.types.ts";

/** That step 6's command is the one way to open the pull request. A machine's notes file is never overwritten, so one written before `pr:open` may still name `gh` (HEY-423). */
const ONLY_PR_OPEN = "Open it only with that command, never with `gh` directly: this holds over any line under \"On this machine\" that names another way, since an older notes file may still have one.";

/** When a run holds its pull request (HEY-561). */
const HOLD_RULE = "When a Decision, the plan or the ticket says the work must not merge until something else has happened, open it with `--hold \"<what it waits for>\"` (or hold one already open with `pr:open edit <number> --hold \"<what it waits for>\"`): it is then a draft that only the owner releases. Never use it for unfinished work.";

/**
 * Step 6 of the brief for a worker that opens its pull requests ready for review (`tickets.drafts: false`).
 * @param given the step's inputs, as one object
 * @param given.ticket the ticket the pull request completes or part-completes
 * @param given.prOpenCommand the command that opens a pull request
 * @param given.prReview the pre-PR review skill the worker runs before the pull request, or null for none
 * @param given.keywords the two words the tracker reads a pull request's body by
 * @param given.read the ticket as it was read, when it was read
 */
export function readyPullRequestStep({ ticket, prOpenCommand, prReview, keywords, read }: PullRequestStepInputs): string {
  return openPullRequestStep({ opening: `ONE READY pull request per repository you changed: write its body to a file, then run \`${prOpenCommand} create --title "<type>(<scope>): <what changed>" --body-file <file>\`.`, ticket, prReview, keywords, read });
}

/**
 * Step 6 of the brief: how the worker opens its pull requests, as a draft (the default) or ready for review (`tickets.drafts: false`). The command is
 * `pr:open`, which checks the body and the diff against the ticket before it sends anything (A11-74); `gh pr create` is not used. The body names the
 * ticket with the tracker's closing keyword when the pull request completes it, and with its non-closing one, plus a `Partial:` line, when it is partial
 * (A11-92): the tracker closes a ticket on a merge only for the first. A reviewer reads the pull request and not this brief, so the body says which version of the ticket the work was done against.
 * @param given the step's inputs, as one object
 * @param given.opening the command line the step opens the pull request with, in words
 * @param given.ticket the ticket the pull request completes or part-completes
 * @param given.prReview the pre-PR review skill the worker runs before the pull request, or null for none
 * @param given.keywords the two words the tracker reads a pull request's body by
 * @param given.read the ticket as it was read, when it was read
 */
function openPullRequestStep({ opening, ticket, prReview, keywords, read }: OpeningStepInput): string {
  const { closing, nonClosing } = keywords;
  const updatedAt = read?.updatedAt ?? null;
  const workedAgainst = updatedAt === null ? "" : ` It carries the line \`Worked against the ticket as updated ${updatedAt}\`, so a reviewer can tell which text the work was done against.`;
  const reviewLine = prReview === null ? "" : `carries the line \`Pre-PR review: ${prReview} ran on the whole diff; it changed: <what, or nothing>\`, `;
  return `6. Push the branch and open ${opening} ${ONLY_PR_OPEN} The body links ${ticket.url}, and names the ticket \`${closing} ${ticket.key}\` when this pull request completes it (its done-when is fully met), so the tracker closes the ticket when it merges. When the pull request is partial and leaves part of the ticket to do, it names the ticket \`${nonClosing} ${ticket.key}\` instead, with a \`Partial: <what remains>\` line, and the ticket stays open; a pull request that completes the ticket is never written with \`${nonClosing}\`. The tracker also completes the ticket on merge when it reads any of ${closingWordsOf(keywords).map((word) => `\`${word}\``).join(", ")} followed by a ticket key ANYWHERE in the body, code spans and quoted examples included, whatever else the body says: a partial body never writes one next to the ticket's key, even to quote it, and describes the example in words instead ("the closing keyword followed by the key"). \`Partial:\` is for build work a later run of this ticket does, a plan step. An After-merge line of the ticket, wherever it stands, is not partial: the board completes the ticket when the pull requests merge and lists those lines, so a pull request that leaves only After-merge lines names the ticket \`${closing} ${ticket.key}\`. When your pull requests finish the ticket together (two repositories, say), each names the ticket \`${nonClosing} ${ticket.key}\`, because one \`${closing}\` would complete the ticket on the first merge, and each \`Partial:\` line names the run's other pull requests; your outcome then has no \`partial\`, and the board completes the ticket once all of them have merged. When the plan has numbered steps, the \`Partial:\` line begins \`step <N> of <M>\`, and the last step's pull request names the ticket \`${closing} ${ticket.key}\` and has no \`Partial:\` line. When a step takes more than one pull request, each one but the one that finishes it names in its \`Partial:\` line the last step finished (\`step 0 of <M>\` before any is) and also has a line \`Part-of: step <K> of <M>\` naming the step it is part of, so the reviewer judges it against that step. When your pull requests finish step <K> together (the last step too), each names the ticket \`${nonClosing} ${ticket.key}\`, has that \`Part-of:\` line and a \`Partial:\` line that reads \`step <K-1> of <M>; step <K> finishes when <the other pull requests> have merged\`, naming each one by its web address or as \`<owner>/<repo>#<n>\`, and the board finishes the step once all of them have merged. A pull request that names the ticket with \`${nonClosing}\` also carries the line \`Closes: none — step <N> of <M> of ${ticket.key}; <what closes it>\` (its first word is the code host's own, whatever the tracker's words are), so that a repository whose CI reads a row declaration (a pull request number, or \`Closes: none — <reason>\`) accepts it; pull requests that finish the ticket together each carry \`Closes: none — ${ticket.key} completes when <the other pull requests> merge\`. The last step's pull request carries no \`Closes: none\` line. The key goes after \`none\`, never straight after a closing word. The body says what changed and how you verified it, ${reviewLine}and, when the change is visible, shows it: take screenshots with what this machine provides (see "On this machine" when there is such a section), or else end the body with "Screenshot pending". ${AFTER_MERGE_BRIEF_RULE} It carries an \`Outside-Region: <path> — <reason>\` line for each path outside the plan's \`## Paths\` (or its \`## Region\`, in a plan written before \`## Paths\`; for a plan step's pull request, outside that step's own paths), and either a changeset or a \`no-release: <reason>\` line. A pull request that needs another repository's unmerged one says so in its body. If \`pr:open\` refuses, fix what it names and run it again. Exit code 3 means the pull request exists: do not run it again, and run only the step its message names. ${HOLD_RULE}${workedAgainst}`;
}

/**
 * Step 6 of the brief for a worker that opens its pull requests as drafts, the default.
 * @param given the step's inputs, as one object
 * @param given.ticket the ticket the pull request completes or part-completes
 * @param given.prOpenCommand the command that opens a pull request
 * @param given.prReview the pre-PR review skill the worker runs before the pull request, or null for none
 * @param given.keywords the two words the tracker reads a pull request's body by
 * @param given.read the ticket as it was read, when it was read
 */
export function draftPullRequestStep({ ticket, prOpenCommand, prReview, keywords, read }: PullRequestStepInputs): string {
  return openPullRequestStep({ opening: `ONE DRAFT pull request per repository you changed: write its body to a file, then run \`${prOpenCommand} create --draft --title "<type>(<scope>): <what changed>" --body-file <file>\`.`, ticket, prReview, keywords, read });
}

/**
 * Step 5a of the brief on a machine with `tickets.capture: true`, before step 6 opens the pull request: a change that alters a page of the board is captured, and the
 * image is shown there, so the worker does not end `needs-human` to ask a person to look (A11-151). The image is committed under `.acceptance/`, which the
 * board ignores, and linked by its commit's sha, which exists once it is committed.
 * @param ticketDirectory the ticket's own folder, where the captures go
 */
export function captureStep(ticketDirectory: string): string {
  return `5a. If your change alters what a page of the board looks like, capture each such page before you open the pull request in step 6: from the root of your atomaut worktree, run \`pnpm --dir ui install --frozen-lockfile --ignore-scripts && pnpm ui:build && node src/bin.ts ticket:capture <route> --size 1280x800 --out ${ticketDirectory}/captures/\`, where <route> is the board's route to the page, such as \`/settings/models\` for the Settings page or \`/tickets\` for the board. The command prints the PNG's path, or names what stopped it: fix what it names and run it again. Commit each PNG as \`.acceptance/captures/<name>.png\` on your branch, and link it in the pull request body as \`![<name>](https://github.com/<owner>/<repo>/blob/<head sha>/.acceptance/captures/<name>.png?raw=true)\`, with the sha of the commit that adds it. If step 5 names a review skill, run it again after this commit, as step 5 says of any commit. Do not end \`needs-human\` to ask a person to look at the page: the capture is that check.`;
}

/**
 * Step 5 of the brief, the commit. With the machine's pre-PR review skill named, the review runs after the commit, on the whole diff, before a push or a
 * pull request, and again after each commit of a fix: the hook gates a push on a review since the last commit, so this is the order it allows (A11-86).
 * @param prReview the pre-PR review skill the machine names, or null for none
 */
export function commitStep(prReview: string | null): string {
  if (prReview === null) return "5. Commit with a conventional commit message.";
  return `5. Commit with a conventional commit message. Then, BEFORE you push or open a pull request, review your whole diff: call the Skill tool with \`${prReview}\` on \`git diff <the repository's default branch>...HEAD\` and anything uncommitted. Gather every finding, fix them together, re-run the repository's tests, typecheck and lint once, and commit once. Then run the skill again, to review what changed. The hook refuses a push or a pull request while a change is not as the skill last reviewed it, and tells a later run of the skill what to read. Stop when a run finds nothing to change.`;
}
