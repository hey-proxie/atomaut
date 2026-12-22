/**
 * Split out of `src/work-gate/reads/read-memo-and-exit.ts` so every part stays within 500 lines (max-lines burndown, module 21 declarations).,Moved: ConditionalReads, EXIT, GH_READS, GH_READ_TIMEOUT_MS, GIT_READS, OPEN_PRS_FIRST_PAGE, activeRepo, ghAskWithin, ghCallName, ghWithin, inRepo, isGateProcess, methodOf, pageFilesOf, prFields, readMemo, readPagedFilesCache, rememberOpenPrs, repoNow, topLevelFields, viewPr. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { type Ask, parseReply } from "../../trace/publish.ts";
import { writePrList } from "../../pr-list-memory.ts";
import { REPO } from "../../project-identity.ts";
import { projectRepositoryOrRefuse } from "../../lib/settings-root.ts";
import { conditionalGetArgs, pullViewArgs } from "../../ticket-port/conditional-reads.ts";
import { rows } from "../../plugins/rows.ts";
import { attempt } from "../../lib/attempt.ts";

/**
 * FOUR STATES, AND THE POLARITY IS DELIBERATE.
 *
 * `0` is QUIET, matching `org-watch`, `stranded-branches` and `merge-guard`. The reason is not symmetry.
 * Under this polarity the predictable misuse -- `if work-gate.ts; then wake; fi` -- wakes EVERY session
 * on EVERY quiet tick, which is impossible to miss for more than one tick. Under the opposite polarity
 * the same mistake sleeps silently through a rate limit and nobody finds out for ten hours, which is the
 * 2026-09-08 outage this whole design exists to prevent. Choose the polarity whose misuse announces itself.
 *
 * `3` PARTIAL exists because this asks about several lanes at once (ADR 0037). One unreadable lane must
 * not void the other's orders and must not be reported as quiet either: the orders on stdout are real and
 * the lane that could not be read is NAMED on stderr.
 *
 * `4` PACED is PARTIAL's twin for a tick whose ONLY unread lanes were skipped BY DESIGN (`gate.graphqlPacing`, or no event named the repository):
 * nothing was refused, so the tick must not say a lane "could not be read" (agent-org#1414). A single refused lane is still `3`.
 */
export const EXIT = { QUIET: 0, WORK: 1, CANNOT_ASK: 2, PARTIAL: 3, PACED: 4 };

/**
 * THE REPOSITORY THE READS ARE ABOUT, when it is not the checkout's own (#2618, child 3c of #69). `undefined` -- the primary
 * project's, and every read before a second repository existed -- runs `gh` exactly as it always ran, with no `env` option
 * added, so one declared project makes the same calls it made. Any other repository is `GH_REPO`, which `gh pr`, `gh issue`,
 * `gh label` and the `{owner}/{repo}` placeholders of `gh api` all honour, so ONE seam scopes every reader including the zero-argument
 * wrappers `main` calls, without threading a repository through thirty signatures.
 *
 * Synchronous (`execFileSync`) and restored in a `finally`, which is what makes an ambient safe: no read of one repository
 * can run while another's is set.
 */
export let activeRepo: string | undefined;

/**
 * Run `read` with every `gh` call it makes aimed at `repo` (`undefined` is the checkout's own).
 */
export function inRepo<T>(repo: string | undefined, read: () => T): T {
  const outer = activeRepo;
  activeRepo = repo;
  try {
    return read();
  } finally {
    activeRepo = outer;
  }
}

/**
 * THE MOST ONE `gh` MAY TAKE before the gate cuts it (#3737). Without a bound a `gh` that never returned held the whole tick until `TimeoutStartSec=600`
 * killed it, and `systemctlRun` and `herdrRun` already carry one. The same 30 s as `wake.ts`'s `defaultGh`, so a `gh` is cut at one time wherever it runs.
 *
 * DERIVED, NOT TYPED, AND THE LEDGER HAS NO DURATION COLUMN (`plugins/github/wrapper/gh` writes a call's end second, no more), so the slowest single call is read as the
 * longest gap between consecutive `work-gate.ts` calls inside one run, which holds a call's time and the gate's own between calls, so it can only overstate.
 * Measured 2026-10-06 over the workers' and leads' ledgers (1,396 gate calls, 17:22Z to 19:27Z and from 00:35Z): within a run the gaps ran 0 to 10 s, and two
 * gaps (28 s, 42 s) cannot be told from the quiet between two runs. So 10 s is the slowest call the ledger shows, 42 s the most it could be, and 30 s is three
 * times the first and under the gate's own 40.6 s (measured 2026-10-05) for all of its 17 `pr list` reads.
 */
export const GH_READ_TIMEOUT_MS = 30_000;

/**
 * agent-org#1095: AN IDENTICAL READ IS ASKED ONCE A TICK. The gate's readers each ask for the lists they need and several ask for the same one: 567 to 745
 * `gh` calls a tick, `pr list --state merged --limit 100` eight times and `pr list --state open --limit 20` seven, until the tick's 300 s ran out
 * (`GATE OUT OF BUDGET`, 30 times in 3 h) and a release it had decided was refused for the primary rate limit it had spent on its own repeats. `plugins/github/wrapper/gh`
 * answers an identical read from disk for 20 s, which is shorter than the tick, so the repeat went to GitHub.
 *
 * WHAT IS REMEMBERED is the successful answer to a read-only call, by repository and argv (`readOnlyGh`). A refusal is never kept, so a read that failed is
 * asked again as it was. ANY OTHER CALL FORGETS EVERYTHING, before its answer is used and whether it threw or not, so a read after a write is fresh; a
 * write by another process is not seen from here, which is why the memo is held by the gate alone (`isGateProcess`) and never by a CLI that imports
 * this file (`row-claim` writes and then reads back through `runBatch`). A process the tick ends is the memo's end: nothing is written to disk.
 */
export const readMemo = { on: false, answers: new Map<string, string>(), bytes: 0, hits: 0 };

/** Is this process the gate (`work-gate.ts`)? The same test `tick.ts` makes (`runningAsGate`) and `work-gate.ts` makes of itself: importing this file is not running a tick. */
export function isGateProcess(): boolean {
  if (process.argv[1] === undefined) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === new URL("../../work-gate.ts", import.meta.url).href;
  } catch {
    return false; // "cannot tell" (`node -e`, a REPL) is never the gate
  }
}

/** The `--method` an `api` call names, in any of `--method M`, `--method=M`, `-X M` and `-XM`; `undefined` when it names none. */
export function methodOf(args: string[]): string | undefined {
  for (const [at, arg] of args.entries()) {
    if (arg === "--method" || arg === "-X") return args[at + 1];
    const joined = /^(?:--method=|-X)(.+)$/.exec(arg);
    if (joined !== null) return joined[1];
  }
  return undefined;
}

/** The names a GraphQL selection asks of the row itself, nested selections and their arguments left out: `number labels(first:50){nodes{name}}` is `number`, `labels`. */
export function topLevelFields(select: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let word = "";
  for (const char of select) {
    if (depth === 0 && /\w/.test(char)) { word += char; continue; }
    if (word !== "") names.push(word);
    word = "";
    if (char === "(" || char === "{") depth += 1;
    else if (char === ")" || char === "}") depth -= 1;
  }
  return word === "" ? names : [...names, word];
}

/**
 * #3674: THE OPEN LIST IS ASKED AT THE SMALLEST PAGE THAT CAN BE COMPLETE, AND AT `OPEN_PRS_LIMIT` ONLY WHEN IT WAS NOT. The request's price is
 * the size of the page it asks for times the nested connections each pull request carries (comments, labels, files, reviews, closing issues,
 * check contexts), NOT the number of pull requests that answer: at 100 it costs 7 GraphQL points and at 20 it costs 1, MEASURED 2026-10-05 by
 * replaying the query `gh` sends (`GH_DEBUG=api`) with `rateLimit { cost }`, the same answer for every repository. The gate asked 100 of each
 * of six code repositories every two minutes, and they held 1, 1, 0, 0, 0 and 0 open pull requests: 42 of the run's 49 `pr list` points.
 * A page that comes back FULL may have been cut, so it is asked again at the limit; a page with room left is the whole list, and no pull
 * request can fall out of it silently, which is the property the 100 was chosen for.
 */
export const OPEN_PRS_FIRST_PAGE = 20;

/**
 * a11ign#5169, THE WIRING OF #5128: `readPrs` AND `readOpenRows` ASK GITHUB LESS WHEN `gate.restConditional` IS ON, and are what they always were when it is not.
 *
 * WHY THE LISTING IS REST. A GraphQL `pr list` is charged by the page and the connections each pull request carries (1 point at 20, 7 at 100, measured
 * 2026-10-05, above), and a REST list of the same repository is a conditional GET: its `ETag` comes back `304` when nothing in it changed, which GitHub does
 * not charge to the primary limit (documented, NOT measured here; the live hour is what says). The REST list carries only what CHANGES a pull request's
 * detail (its head sha and `updated_at`), so it decides which pull requests' detail must be asked again, and everything else is kept.
 *
 * WHAT IS KEPT IS THE GRAPHQL ANSWER, NOT THE REST ONE (`gate-conditional/kept-reads.json`, beside the validators), because the gate reads
 * `statusCheckRollup`, `reviewDecision` and `mergeStateStatus` and the REST list has none of them. Three of those do NOT move `updated_at`: a check
 * finishing, a re-run, and `main` moving under a pull request (the #2209 conflict). So a kept detail is trusted only while (1) its head and `updatedAt` are
 * unchanged, (2) no check in its rollup is still running (`withChecksPending`, the one reader of that meaning) and (3) it is under
 * `KEPT_READ_MAX_AGE_MS` old. A pull request that fails any is asked again. (3) is the one place the flag makes a reading LATER than it was: a conflict is
 * seen up to ten minutes after `main` moved, where it was seen on the next tick.
 *
 * NOTHING HERE IS ALLOWED TO MAKE A READ WORSE THAN THE FLAG-OFF ONE. Every failure (the REST call, its parse, a view, a store that will not read) is said
 * on stderr and answered by the read as it always was; a list that fills its page may be cut, so it is asked as it always was too; and an answer is
 * NEVER KEPT UNLESS IT AGREES WITH THE LISTING IT WAS VALIDATED AGAINST (open rows), or EMPTY (pull
 * requests). That is what lets the first-wave rehearsal (`readWithFirstWaveTogether`, which answers every call `[]`) run these readers without a `[]` ever
 * being kept in place of a list.
 */
export type ConditionalReads = { ask: Ask; dir: string; now: number; repo: string; };

/**
 * One GET of `path`, with the `If-None-Match` it is given. `-H` comes FIRST so the `gh` ledger (two words) counts the conditional reads apart (`api -H`).
 * Made through `ghWithin`, the one place this file spawns `gh`, so the read is cut at the same bound and the call-site ratchet (agent-org#826) holds no new spawn;
 * the arguments are the ticket port's (`conditionalGetArgs`), which is where a new call shape goes.
 * `gh` exits 1 on a 304, so a numeric exit status is an ANSWER to parse; a timeout or a failure to start (no status) is thrown as it is.
 */
export const ghAskWithin = (timeoutMs: number): Ask => {
  const run = ghWithin(timeoutMs, { stdio: "pipe" });
  return (path, etag) => {
    try {
      return parseReply({ stdout: run(conditionalGetArgs(path, etag)), stderr: "", path, sent: etag });
    } catch (error) {
      const { status, stdout, stderr } = error as { status?: unknown; stdout?: unknown; stderr?: unknown; };
      if (typeof status !== "number") throw error;
      return parseReply({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), path, sent: etag });
    }
  };
};

/**
 * `gh`, run to completion or cut at `timeoutMs`. A call that hits the bound is TOLD (naming the subcommand) and then thrown as `execFileSync` throws it
 * (`code: "ETIMEDOUT"`), which is a refusal every reader already turns into `null` for ITS lane and nobody else's: nothing new is thrown. `SIGKILL`, because a
 * `gh` that has hung is not one that answers a polite request.
 *
 * @param timeoutMs how long a call may run before it is cut
 * @param [how] `stdio: "pipe"` captures `gh`'s stderr on the error instead of inheriting it; `log` is where the cut is told
 * @param how.stdio whether `gh`'s stderr is captured on the error instead of inherited
 * @param how.log where the cut is told
 */
export const ghWithin = (timeoutMs: number, { stdio, log = (line) => process.stderr.write(line) }: { stdio?: "pipe"; log?: (line: string) => void; } = {}) => {
  // The code host is asked when the first call is MADE, not when the runner is: `defaultRun` is built as this file loads, and a program that imports it asks no code host until it reads.
  let started: { host: ReturnType<typeof rows>; run: (args: string[], repo?: string) => string } | undefined;
  const launch = (args: string[], repo: string | undefined) => {
    projectRepositoryOrRefuse(repo, REPO);
    const host = rows();
    // Made again when the code host is another one (a test that substitutes the host, an activation that came after the first read).
    if (started?.host !== host) started = { host, run: rows().gateRun({ timeoutMs, capture: stdio === "pipe" }) };
    return started.run(args, repo);
  };
  return (args: string[], repo = activeRepo) => {
    try {
      return launch(args, repo);
    } catch (error) {
      if ((error as { code?: string })?.code === "ETIMEDOUT") {
        log(`GH CUT in ${repoNow()}: \`gh ${ghCallName(args)}\` ran past ${timeoutMs / 1000} s and was killed. That read is refused (null); the other reads go on.\n`);
      }
      throw error;
    }
  };
};

/** The repository a literal-path read (`repos/<repo>/...`) asks about: the scoped one, else the checkout's own. */
export const repoNow = () => activeRepo ?? REPO;

/** The two words a `gh` call is named by in the ledger and in a line: `pr list`, `api repos/o/r/issues`. A body, a query or a token is never among them. */
export const ghCallName = (args: string[]) => args.slice(0, 2).join(" ");

/** One pull request's detail, with the fields the open list asks (so a view and a list can never disagree about shape). */
export function viewPr(number: number, run: (args: string[]) => string): any {
  const pr = JSON.parse(run(pullViewArgs(number, prFields())));
  if (Array.isArray(pr)) return null; // `gh pr view` answers an object: a list is a stand-in (the first wave's `[]`), and says so
  if (pr?.number !== number) throw new Error(`gh pr view ${number} answered something else`);
  return pr;
}

/** @returns the `--json` fields of a pull request: the open list's, and one pull request's alike */
export function prFields(): string {
  return "number,isDraft,headRefOid,baseRefName,statusCheckRollup,author,comments,labels,files,changedFiles,body,"
      // #2084: `reviewDecision` IS WHAT GITHUB ITSELF MERGES ON, AND NO QUEUE READ HERE TOUCHED IT.
      // Measured at `468a74f1b`: `git grep -l reviewDecision -- '*.mjs'` returns exactly ONE file, and it
      // is not a queue read -- `row-claim/own-pr-health-rule.ts` (#2126, merged the same day #2084 was
      // filed) reads it to answer "may this session claim ANOTHER ROW". That refusal emits no order, wakes
      // nobody, fires only on `CHANGES_REQUESTED`, and only for the session holding that row. Nothing that
      // reads the QUEUE touched the field: not this file, not `queue-table.ts`, not `merge-guard.ts`,
      // not `auto-arm-sweep.ts` -- so #2049 sat green, armed and unmergeable for over seven hours with
      // every org read calling it healthy. (#2084's own body says the grep returned zero; that was true
      // when it was filed at 08:5xZ and #2126 landed the same day. The list of readers it names is right.)
      // It arrives on the `pr list` call this function already makes -- one more name in the `--json`
      // list, no extra request and no extra pool -- which is the whole reason the blind spot is worth
      // closing HERE rather than in `queue-table.ts`, whose own header records dropping
      // `mergeStateStatus` precisely because a GraphQL-only field meant a second, refusable call.
      + "reviewDecision,"
      // #2470: `headRefName` -- WHICH BRANCH a pull request is on, so a claimed row can be asked "does it have an open
      // one". One more name on the call already made, like the two above; it is what keeps a row whose author is in
      // review out of `claim-stalled`, whose subject is the build and not the wait for a verdict.
      + "headRefName,"
      // #3445: `title`, the third rung of `ownsPr` (a title ending in the row's `owner/repo#n`); `labels` is already above, the fourth.
      + "title,"
      // #1311: `isCrossRepository` AND `headRepository`, on the same call. The reviewer's trust (`review-trust.ts`) is INSIDE only for a
      // pull request GitHub says is NOT from a fork, so the flag is the one input the decision cannot do without; `headRepository` names
      // the fork for the record. Two more names on a request already made, like the ones above.
      + "isCrossRepository,headRepository,"
      // #2209: `mergeStateStatus` AND `mergeable`, BOTH ON THE SAME CALL, because nothing here read whether
      // a pull request CONFLICTS with `main`. #2203 went DIRTY when #2205 merged, was green and approved,
      // and was reported as a credential outage while six Ready rows sat behind it. `gh pr list --json`
      // offers both names (checked 2026-09-24), so this is two more names on a request already made --
      // not the second, refusable call `queue-table.ts`'s header records avoiding. GitHub computes them
      // lazily and may answer `UNKNOWN`; `conflictStateOf` reads that as unread, never as clean.
      + "mergeStateStatus,mergeable,"
      // #2365: `reviews` AND NOT `latestReviews`, MEASURED 2026-09-24 against `gh` on this host. Both ride on
      // the `--limit 100` call without tripping GraphQL's node limit (which `commits` does), but
      // `latestReviews[].commit.oid` comes back the EMPTY STRING and `reviews[].commit.oid` carries the sha the
      // review was posted at -- and "was this convinced verdict converted into a review AT THIS HEAD" is a
      // question about exactly that sha. `gh api .../pulls/N/reviews` `commit_id` agrees with it. No second call.
      + "reviews,"
      // #2823: `closingIssuesReferences` (what GitHub will close) and `createdAt` (how long the condition has stood), on the
      // same call, so `closesUnresolvedOrders` reads the Closes condition without a second request.
      // #2996: `updatedAt`, the QUIET SINCE of a wait with no stated reason, on the same call.
      + "closingIssuesReferences,createdAt,updatedAt";
}

/** A list that cannot be remembered is said, and the tick still has its list: the next webhook tick then reads whole, which is the safe answer. */
export function rememberOpenPrs({ memoryPath, repo, prs, readAtMs }: { memoryPath: string; repo: string; prs: any[]; readAtMs: number; }): void {
  try {
    writePrList({ path: memoryPath, repo, prs, readAtMs });
  } catch (error) {
    process.stderr.write(`work-gate: the open list could not be remembered (${String((error as Error).message).split("\n")[0]}); the next webhook tick reads whole\n`);
  }
}

/** @returns `null` when the pages could not be read whole */
export function pageFilesOf(pr: any, { run, log }: { run: (args: string[]) => string; log: (line: string) => void; }): string[] | null {
  const paged = attempt((): string[] | null => {
    const files = rows().pullFileNamesOf({ number: pr.number, run });
    if (files.length === pr.changedFiles) return files;
    log(`work-gate: #${pr.number} lists ${files.length} files when paged, not the ${pr.changedFiles} it reports -- left out of B4's comparison; the claim still refuses (#3365)\n`);
    return null;
  });
  if (paged.ok) return paged.value;
  log(`work-gate: could not page #${pr.number}'s files past ${pr.files.length} (${String((paged.error as Error).message).split("\n")[0]}) `
    + "-- left out of B4's comparison, so the gate fails open and the claim still refuses (#3365)\n");
  return null;
}

/** @returns an absent file is an empty cache; an unreadable one is said aloud and is too */
export function readPagedFilesCache(path: string, log: (line: string) => void): Record<string, string[]> {
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    log(`work-gate: ${path} is unreadable (${(error as Error).message}); paging again (#3365)\n`);
    return {};
  }
}

/**
 * WHAT A TICK ACTUALLY COSTS, COUNTED RATHER THAN REMEMBERED.
 *
 * "Two `gh` calls, no model" is this org's shorthand for the gate -- it is in `agent-practices.md`, it was
 * in two comments in this file, and IT WAS WRONG. `main` has made four unconditional reads since long
 * before the recent causes: the pull-request list, the Ready rows, the promotable backlog and the
 * chairman-blocked rows. The number was true when the file was written and nobody re-counted it while
 * three readers were added.
 *
 * FOUND BY A REVIEWER, ON A CHANGE THAT REPEATED IT. #1769's own comment claimed "the two-call steady
 * state is unchanged"; `reviewer` measured the call sites and reported it as a should-fix. The claim that
 * mattered -- that the new read is CONDITIONAL and a healthy tick does not pay it -- was true. The number
 * it was attached to was inherited, and this constant exists so the next person inherits a count that is
 * checked instead.
 *
 * The conditional reads are deliberately NOT in this number: `requiredCheckNames` is paid only by a tick
 * that saw a settled-red check.
 *
 * THERE IS NO LONGER A SILENCE-CONDITIONAL READ, and its removal is #1938. `readOpenRowState` used to
 * ask for `number,body,blockedBy` over the same 500 open rows the UNCONDITIONAL `readOpenRows` had
 * already fetched in the same process, one tick earlier -- a strict subset of a list the gate held in
 * hand. `openRowState` now derives the same answer from those rows without asking again. The key that
 * named it is gone rather than emptied, so nothing reads a stale name.
 *
 * THERE IS NO LONGER AN EMPTY-SHELF-CONDITIONAL READ EITHER, and its removal is #4042. `readEpics` (`issue list
 * --label epic`) was paid only by a tick that found no Ready row, so a finished epic reached nobody while a
 * single row was Ready (#2899 sat at 13 of 13 for three days). `readOpenRows` now carries `subIssuesSummary`
 * and `epicRowsOf` filters the epics out of it: the unconditional count is UNCHANGED at the number the test
 * pins, and the conditional read is gone, so a tick makes one `gh` call fewer on an empty shelf and none more
 * on a busy one.
 *
 * THE THREE LABEL LISTS BELOW ARE A CEILING, NOT A COUNT (#4899). `readWithFirstWaveTogether` makes `issue list --label ready|backlog|needs:chairman`
 * from the one 500-row open list when that list came back COMPLETE (under 500 rows) and names the fields the label read asked for, so a healthy tick sends
 * ONE `issue list` per tracker where it sent three or four. A full page falls back to the per-label reads, which is why they stay in this list and the
 * number the test pins stays where it was: the ceiling is what a tick with 500 or more open rows pays. `src/work-gate.test.ts` counts the calls of a
 * fixed fixture, in both shapes.
 */
export const GH_READS = Object.freeze({
  // #3674: ONE `pr list` PER CODE REPOSITORY (readPrs, at `OPEN_PRS_FIRST_PAGE`, 1 point each), the primary's here and the others' in `perOtherCodeRepositoryOpenList`.
  unconditional: ["pr list --state open --limit 20 (readPrs)",
    // #5050: THE THREE LABEL LISTS ARE CONNECTIONS, NOT SEARCHES -- `repository.issues(labels:, states: OPEN)` over `gh api graphql`, charged to the GraphQL points and never to the
    // search allowance a `gh issue list --label` spends. On a tick whose open list is complete they are made from it and never sent (`foldIntoOpenRows`).
    "api graphql repository.issues(labels: ready, states: OPEN) (readReadyRows)", "api graphql repository.issues(labels: backlog, states: OPEN) (readPromotableRows)",
    "api graphql repository.issues(labels: needs:chairman, states: OPEN) (readChairmanBlocked)", "issue list (all open: answer/blocked labels)",
    // #2202: TWO SMALL CALLS, because a closed row still owing an answer is invisible to the open read above
    // and `gh` cannot filter a label PREFIX. The first lists the repo's `answer:` label names, the second
    // asks for the closed rows carrying any of them -- exact, so no window a row can fall out of silently.
    "label list --search answer: (readClosedAnswerRows)",
    "api graphql repository { a<n>: issues(labels: [<answer label>], states: CLOSED) } (readClosedAnswerRows -- answer-owed on a closed row; one alias per label, since a search's OR is a connection's AND)",
    // #2641: THE THIRD OF THEM, and the one that moved the count from 9 to 10. A pull request that is no longer open is
    // not an `issue list` row and not a `readPrs` row, and a stuck cause whose subject is a MERGED one (`trunkRedOrders`)
    // labels it `answer:ceo` where nothing looked. Same label names as the call above, so no second `label list`.
    "api graphql repository { a<n>: pullRequests(labels: [<answer label>], states: [CLOSED, MERGED]) } (readClosedAnswerRows -- answer-owed on a merged or closed pull request)",
    // #2356: ONE REST CALL on the core pool -- the newest runs of `trunk.yml` on `main` (readTrunkRed).
    "api actions/workflows/trunk.yml/runs (readTrunkRed -- trunk-red)",
    // #2075: ONE GRAPHQL CALL PER 100 OPEN ROWS (one, at 50 open), each row carrying ITS OWN `projectItems` -- never the board
    // listing, which lags minutes behind an add (see `readRowsOffBoard`).
    "api graphql repository.issues(states: OPEN) { projectItems } (readRowsOffBoard -- row-off-board)",
    // #2936: ONE REST CALL on the core pool -- the 20 newest-updated closed pull requests, of which the latest `merged_at` is the last merge.
    "api repos/{repo}/pulls?state=closed&sort=updated (readLastMergedAt -- org-health's no-merge-while-work-exists)",
    // #4001: ONE REST CALL on the core pool -- the 30 newest `release.yml` runs on `main` (readReleaseRuns -- org-health's release-run-failed). While the newest verdict is a failure it makes TWO
    // MORE (that run's jobs, and `.changeset/` on `main`), which are the failure's detail and are not counted here.
    // agent-org#887: THE SAME CALL FOR EACH OTHER REPOSITORY THE ORG RELEASES (`releaseRepositories`: the project's, then every `dora` entry -- eight today, so eight calls a tick, 240 an hour of the
    // 5,000 core pool). A failing repository costs ONE MORE (the failed job's log, for its first error line), and the open `incident` list is read while any release verdict is read (the same call
    // `readFleetBuildIncidents` makes, which `plugins/github/wrapper/gh` answers from disk inside 20 s).
    "api repos/{repo}/actions/workflows/release.yml/runs (readReleaseRuns -- org-health's release-run-failed)",
    // #4126: ONE REST CALL on the core pool -- the 100 newest-updated closed rows, projected to number, state, close time and labels (readClassRepeat -- org-health's class-repeat). It makes ONE MORE
    // PER CLASS whose newest instance closed in the last 90 minutes (that class's closed rows, all time), which are the repeat's detail and are not counted here.
    "api repos/{repo}/issues?state=closed (readClassRepeat -- org-health's class-repeat)",
    // #4405: ONE REST CALL on the core pool -- the open issues labelled `incident` (readFleetBuildIncidents -- org-health's fleet-build-mixed-over-4h), kept when their body carries the fleet-build line.
    "api repos/{repo}/issues?state=open&labels=incident (readFleetBuildIncidents -- org-health's fleet-build-mixed-over-4h)"],
  // #4128: NOT A PER-TICK READ, so it is in none of these lists. `releaseBehindNow` reads every dora repository at most ONCE AN HOUR (`cachedReleaseBehind`, kept in the state directory) and
  // judges the kept facts against the clock on every tick. Per hour, per repository: the latest release (the npm registry, or ONE `releases` call), one `commits?path=` call per releasable
  // path, and TWO calls (`commits/{sha}`, `commits/{sha}/pulls`) per unreleased commit up to 20 -- measured in the pull request that added it.
  // #3535: ONE GRAPHQL CALL, ONLY WHEN HERDR LISTS AT LEAST ONE `worker-<n>`, for THOSE rows' numbers (one aliased `issue(number: n)` each, state, labels and comments), asked with the
  // follow-ups' wave (`readOpenRowFollowUps`) so its wall time overlaps theirs. A row CLOSED while it still carries the claim is in none of the open lists above, and the instance
  // holding it is only ever visible in herdr; an org running no per-row instance pays nothing. NOT the closed `in-progress` list, with their comments: 264 rows today, none a live claim.
  // #3883: ONE CALL, EVERY TICK THAT HAS A COMPLETE HERDR LISTING (always, on a live org): the CLOSED rows still carrying `in-progress`, `number,labels` only, filtered
  // server-side, so what comes back is the claim debris and nothing else (the 25 live-seat rows plus whatever a hand close left since the last tick), never 264 rows' comments.
  conditionalOnCompleteHerdrListing: "api graphql repository.issues(labels: in-progress, states: CLOSED) number,labels,closedAt, the newest 500 (readClosedClaimLabelRows, once per declared tracker -- a closed row's claim labels, stripped when the holder is not listed, or is an idle worker past ten minutes)",
  conditionalOnListedWorker: "api repos/<repo>/issues/<n> for each listed worker-<n>, and each worker-<key>-<n> in its own tracker, then issues/<n>/comments, issues/<n>/timeline and pulls/<n> for each CLOSED claimed row (readClosedClaimedRows -- a closed row's claim, over REST: GraphQL's pool can run dry, REST's does not, agent-org#1113)",
  // #3390: TWO REST CALLS PER ROW LABELLED `needs:chairman` (its `labeled` events, and its comments), and NONE when nothing carries the label.
  conditionalOnChairmanLabelledRow: "api repos/{owner}/{repo}/issues/{n}/events and /comments (withChairmanEventTimes -- chairman-answered)",
  // #3079: THREE REST CALLS PER NON-PRIMARY CODE REPOSITORY, every tick (agent-org#539; it was one) -- the newest push runs and the newest schedule runs of its `ci.yml` on
  // `main`, and the jobs of the newest verdict run, which a green run needs for a red `cross-repo` leg -- and three more on a tick that finds it red. None for one declared project, which is why it is not in `unconditional`: that list is the primary's own.
  // #3674: AND TWO MORE `pr list` PER NON-PRIMARY CODE REPOSITORY -- its open list (`readLanes`) and its merged one (`readElsewherePrs`, paid when any row is claimed). 1 point
  // each; the primary's own merged list is `conditionalOnClaimedBranches`. A list that FILLS its first page is asked again at `OPEN_PRS_LIMIT` (7 points): `conditionalOnFullOpenPage`.
  perOtherCodeRepositoryOpenList: "pr list --state open --limit 20 (readPrs via readLanes -- per non-primary code repository)",
  perOtherCodeRepositoryMergedList: "pr list --state merged --limit 100 (readMergedPrs via readElsewherePrs -- per non-primary code repository, while a row is claimed)",
  conditionalOnFullOpenPage: "pr list --state open --limit 100 (readPrs -- only for a repository whose first page of OPEN_PRS_FIRST_PAGE came back full)",
  perOtherCodeRepository: "api repos/{repo}/actions/workflows/ci.yml/runs, once for event=push and once for event=schedule, and actions/runs/{id}/jobs of the newest verdict run (readTrunkRed -- trunk-red for a declared code repository)",
  // ONE call, and it needs no admin (#2331). It used to be two -- the admin-only protection endpoint, then
  // `branches/main` as the discriminator for its 404 (#2106, #2022) -- and the discriminator's only job
  // was to explain the admin-only 404, which `branches/main` does not give a non-admin credential. Conditional on a settled-red check.
  // #3448: AND ON A GREEN DRAFT, which the ready-flip over a red verify stamp needs the required list for (`requiredWhenNeeded`).
  // #5020: TWO calls when the rulesets give nothing -- `rules/branches/main` first, `branches/main` only then.
  conditionalOnRed: "api rules/branches/main, then branches/main only if that gave no list (requiredCheckNames)",
  // #2117: ONE MORE CORE READ ON THE SAME RED TICK -- `main`'s tip commit, so the `pr-checks-failing` prompt can
  // say whether `main` moved after the failing run started. `branches/main` already carries that commit, but
  // `requiredCheckNames` returns a bare list and four tests pin its shape; a second read costs one call on a tick
  // that is already paying one, and never touches a healthy tick.
  conditionalOnRedBase: "api commits/main (readBaseTip -- pr-checks-failing's `has main moved`)",
  // #1969, AND IT IS COUNTED HERE BECAUSE THE LAST ONE WAS NOT. This constant exists because "two `gh`
  // calls" was repeated for weeks while three readers were added, and a reviewer had to measure the call
  // sites to find it. The condition is `shouldBeMerging` finding a green, unheld, non-draft PR -- which
  // on a healthy queue is the COMMON case, so unlike the two above this one is usually paid. It is still
  // conditional rather than unconditional: a tick with nothing green and unheld makes no call at all.
  // #3045 (was #2176's commit chain): ONE REST CALL PER PULL REQUEST THE REVIEW QUESTION IS ASKED OF, plus one per older head a review or
  // verdict names (at most MAX_EVIDENCE_HEADS), on the CORE pool; a pull request whose checks are running adds the commit list. `commits`
  // cannot ride on `pr list`: GraphQL refuses it.
  conditionalOnUnreviewedGreenPr: "api repos/{repo}/compare/{base}...{head} (withPatchIds -- the patch id), and pulls/{n}/commits while checks run",
  // a11ign#3199: ONE REST CALL PER COMMIT COMPARED, and only for a pull request with a refusal at an older head whose patch equals the head's
  // (`refusalHeads`): each such commit, then the head when one of them had a failing check. A pull request with no such refusal pays none.
  conditionalOnEqualPatchRefusal: "api repos/{repo}/commits/{sha}/check-runs (withFailingChecks -- does the refusal still apply)",
  // #2416: ONE REST CALL PER OPEN PULL REQUEST CARRYING `awaiting-evidence`, and NONE when no open pull
  // request carries it -- the label's age is not on `pr list`, so the labelled ones are asked and only those.
  conditionalOnAwaitingEvidenceLabel: "api repos/{repo}/issues/{n}/events (readEvidenceLabelledAt -- awaiting-evidence-stale)",
  // #3384: ONE REST CALL PER CLAIMED ROW ALREADY OVER THE CALL-COUNT THRESHOLD that declares no wait now -- the events say when its last wait was lifted,
  // so the calls made during the wait are not charged to it. A row at or under the threshold, or waiting, pays none.
  conditionalOnCallCountedRow: "api repos/{repo}/issues/{n}/events (readWaitClearedAt -- row-call-count-signal)",
  // #3632: ONE REST CALL PER CLAIMED OPEN ROW UPDATED IN THE LAST `ANSWER_GIVEN_WINDOW_MS` (its timeline -- a label's removal writes `updatedAt`),
  // and NONE when no claimed row moved in that window, nor when herdr says the claimant is not live.
  conditionalOnRecentlyTouchedClaimedRow: "api repos/{repo}/issues/{n}/timeline (readRowTimeline -- answer-given)",
  conditionalOnGreenUnheldPr: "api graphql (open PRs' mergeQueueEntry -- readUnarmed)",
  // #3019: ONE GRAPHQL CALL PER UNARMED CANDIDATE (the timeline's queue events, readEjections), and for one the queue EJECTED, one REST
  // call for the failed `merge_group` run and one `run view --log-failed`. A healthy tick has no unarmed candidate and pays none of it.
  conditionalOnUnarmedPr: "api graphql timelineItems (readEjections); api actions/runs?event=merge_group; run view --log-failed (readEjectionRun)",
  // #2110, AND IT IS ONE CALL FOR THE WHOLE CLAIMED POPULATION RATHER THAN ONE PER ROW. `--label
  // in-progress` filters server-side, so the page is the claimed rows and nothing else -- 8 of them on
  // 2026-09-23 against 500 open rows -- and asking every one of them for its comments in a single
  // `issue list` is what keeps this a bounded read as the org grows. A per-row `issue view` would have
  // been N calls and would have made the tick's cost a function of how busy the org is, which is the one
  // property `work:tick` cannot trade away.
  //
  // CONDITIONAL, AND HONESTLY SO: the condition is that ANY row is claimed, which a busy org always
  // satisfies. It is counted as conditional rather than unconditional because a quiet org genuinely pays
  // nothing, and because the answer is already in hand -- `readOpenRows` has fetched the labels, so
  // asking costs no call of its own. The comment bodies are NOT added to the unconditional 500-row read:
  // that would carry every comment on every open row through a 32MB buffer on every tick.
  conditionalOnClaimedRows: "issue list --label in-progress --json number,comments"
    + " (readClaimedRowComments -- claimed-row-amended); plus, only when a row comes back at the 100-comment cap, ONE batched"
    + " api graphql for those rows' last 100 comments (#3821)",
  // #2470: ONE MORE READ, PAID BY THE SAME CONDITION (some row is claimed) and for the same reason it is one call and not
  // one per row: the newest merged pull requests, of which the claimed branches' are found by name. It bounds what a
  // release for a MERGED row can see to the newest 100 -- at this org's rate about a day -- and a merge older than that,
  // seen only after the gate was down for longer, is missed, not guessed.
  conditionalOnClaimedBranches: "pr list --state merged --limit 100 --json number,headRefName,mergedAt,title,labels"
    + " (readMergedPrs -- claim-stalled's merged release)",
  // #2286, WIDENED BY #2741: ONE CALL FOR EVERY BLOCKER, paid only when some unclaimed row OR some
  // claimed one has a cleared blocker to ask about. `gh`'s `blockedBy` nodes carry no closing time, and a
  // per-blocker read would make the tick's cost a function of how many rows are waiting.
  // #3892: ONE `pr list --head <branch> --state all` PER BRANCH on `origin` carrying an UNCLAIMED READY row's number -- none for a tick with no such branch,
  // which is the ordinary tick. `ls-remote` cannot say whether a branch's pull request was closed on purpose, and a bulk `--state closed` page would miss an old one.
  conditionalOnBranchedReadyRows: "pr list --head <branch> --state all --limit 100 --json number,state (readBranchPrs -- a closed-unmerged branch is a replacement, not unshipped work; a full page is refused)",
  conditionalOnClearedRows: "issue list --state closed --limit 100 --search sort:updated-desc --json number,closedAt,updatedAt"
    + " (readRecentlyClosed -- unclaimed-blocker-cleared's and blocker-cleared's backoff)",
  // #2356: FOUR MORE REST CALLS, paid ONLY by a tick that found `main` red -- the run's jobs, the recheck
  // job's annotations, `run view --log-failed` for the failing test names, and the merged PR's session.
  // A healthy `main` pays none of them; a red one is rare and short-lived by the ruling this cause serves.
  conditionalOnRedTrunk: "api runs/{id}/jobs, check-runs/{id}/annotations, run view --log-failed,"
    + " commits/{sha}/pulls (readTrunkRed -- trunk-red)",
  // agent-org#492: ONE GRAPHQL CALL (`issue(number:)` through the ticket port's `readItem`) PER REPEATING LINE AN OPEN ROW CITES, at most three candidates for a line,
  // and one more `issue comment` write at a count milestone. A tick with no repeating line, or with one no row cites, pays none (`settleCitedRepeatingLines`).
  conditionalOnCitedRepeatingLine: "api graphql repository.issue(number) (settleCitedRepeatingLines -- repeating-log-line, through the ticket port)",
  // agent-org#491: ONE `issue comment` WRITE (the ticket port's `postDecision`) PER CHANGE OF THE `overdue` LIST, and no read at all. A tick whose list is what it was at the last write pays none.
  conditionalOnOverdueList: "issue comment (settleOverdueLists -- org-health's overdue list, through the ticket port)",
  // agent-org#490: PER ROW THE GATE BOARDS, which is a row off Project 1 whose label names a Status (none for a tick with no such row, the ordinary tick): ONE GRAPHQL CALL (the port's
  // `changeState` reads the row), `project item-add`, a scoped board snapshot read and `project item-edit`, and one `issue comment`. The off-board read above is the same one as before.
  conditionalOnOffBoardRows: "api graphql issue(number), project item-add, project item-edit, issue comment (settleOffBoardRows -- row-off-board, through the ticket port)",
  // agent-org#488: PER UNARMED PR THE GATE ARMS, which is a green unheld PR nothing armed in a queue that has an armed one (none for the ordinary tick, and none for an
  // all-unarmed queue, which is a manager's): `arm-pr`'s own reads (`pr view`, the closing rows' blockers, the PR's timeline), `pr merge --auto`, the armed read-back and one `issue comment`.
  conditionalOnUnarmedArm: "pr view, api graphql (blockers, ejection, armed read-back), pr merge --auto, issue comment (settleUnarmedPrs -- pr-green-unarmed, through the code-host port)",
});

/**
 * THE READS THAT SPEND NO API POOL AT ALL, counted separately BECAUSE they are free rather than left out
 * because they are.
 *
 * `GH_READS` above exists because "two `gh` calls" was repeated for weeks while three readers were added,
 * and a reviewer had to measure the call sites to find it. A read that costs no pool is even easier to
 * add uncounted, and this one is load-bearing in a way that makes its cost worth writing down: #2031's
 * detection MUST NOT spend GraphQL, because the board goes stale precisely when the pool is exhausted
 * and a detector that spent it would be blind in the same outage that produces the defect. That is a
 * property of the implementation, so it is stated where the next person adding a read will read it, and
 * pinned behaviourally in `work-gate.test.ts` (the seam is handed a spy and the binary it spawns is
 * asserted to be `git`, never `gh`).
 */
export const GIT_READS = Object.freeze({
  unconditional: ["git ls-remote --heads origin (readRowBranches -- row-branch-unshipped)"],
  // #2470: LOCAL, AND SPENDS NO POOL. Per claimed row: `git rev-parse` and `git log` for the newest commit on its branch and
  // on `origin/<branch>`; `git status`, `git rev-list` only for a row that is quiet or blocked or merged. Plus one
  // `systemctl --user show herdr.service` for the restart the no-progress clock may not start before.
  // #2941: LOCAL, ONE CALL AT MOST. `git worktree list --porcelain` plus a `.a11y-owner` read per stamped tree, made only when a
  // pull request reaches the stamp rung of `ownerOfPr` -- no label, no live row, no live session in its head ref.
  conditionalOnUnownedPr: "git worktree list --porcelain; .a11y-owner per stamped tree (withNamedOwners -- ownerOfPr's stamp rung)",
  conditionalOnClaimedRows: "git rev-parse/log per claimed branch; git status/rev-list per QUIET claimed worktree;"
    + " systemctl --user show herdr.service (claim-stalled)",
});
