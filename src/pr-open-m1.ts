/**
 * Split out of `src/pr-open.ts` so every part stays within 500 lines (max-lines burndown, module 24 declarations).,Moved: AcceptanceStepDeps, EXIT_NOTHING_SENT, acceptanceEnv, acceptanceStep, armAfterCreate, bodyFromArgs, checkBody, ciPendingLine, claimedRowStep, defaultGit, diffBaseOf, draftRefusal, flagAfter, localDiffReading, loginThrough, messageOf, mutationVerdict, originRepoOf, otherRepositoryHeadRefusal, readPrHead, repoFlagHint, runForReal, sendFailureLine, verifyStampStep. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  acceptanceSourceOf, extractClosesDeclaration, runCiBodyReports,
} from "./acceptance-commands/acceptance-report-and-closure.ts";
import { runAcceptanceCommand } from "./acceptance-commands/suite-and-checkout-commands.ts";
import { sectionsTextOf } from "./acceptance-file.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT, homeProjectDeclaration } from "./project-config.ts";
import { leakRefusalReason } from "./lib/leak-patterns.ts";
import { baseFrom, ORIGIN_HEAD_ARGS } from "./lib/diff-base.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { REPO } from "./project-identity.ts";
import { APP_ROLE_LANE_OWNER } from "./lane-ownership.ts";
import { rows } from "./plugins/rows.ts";
import { VERIFY_STATE, verifyRefusalLine } from "./verify-stamp.ts";
import { claimedBranchReport, type ClaimedRow, type ClaimedRows } from "./closes-mismatch-check.ts";
import { ticketBodyReports, type TicketContext } from "./ticket-mode/pr-open-ticket.ts";

// The header's EXIT CODES, named because 1 and 3 ask a caller for opposite next steps.
export const EXIT_NOTHING_SENT = 1;

/**
 * #811: THE LOGIN `gh` WILL AUTHOR THE PULL REQUEST AS, FROM `gh api user` AND, WHERE THAT IS REFUSED, FROM THE GRAPHQL VIEWER.
 *
 * Since #4910 a worker's `gh` runs on a GitHub App's installation token, and `GET /user` answers an installation token
 * `HTTP 403 Resource not accessible by integration`, so `gh api user` refused every worker's PR into a review-only lane.
 * GraphQL `viewer { login }` answers for the same token (`a11ign-workers[bot]`; measured 2026-10-11 from a worker session,
 * the 403 and the answer side by side). The second read runs only after the first fails, so a user token pays one call.
 *
 * #796: A THIRD READ, THE ROLE, WHEN BOTH FAIL AND THE CALLER KNOWS ONE. `role` is `ATOMAUT_GH_ROLE`, the value `plugins/github/wrapper/gh` routes the
 * call's token by and records as `app:<role>` in the ledger, so it names the same App `gh pr create` will author as. It answers
 * `app:<role>`, which `ownsReviewOnlyLane` resolves through `APP_ROLE_LANE_OWNER`: the lane check still decides, where it used to refuse
 * "could not say who is opening it" for every manager. A role the wrapper does not declare is no identity (the third read is skipped, and
 * `ATOMAUT_GH_ROLE` unset is the ordinary case, where the workspace decides and only the two reads above can say).
 *
 * AN IDENTITY NONE OF THE READS ANSWERS THROWS, naming the failures: `authorshipRefusal` refuses on it, because a login that
 * cannot be read is never read as "not the owner" (#3254). An empty answer is a failure too, not a login.
 *
 * @param gh runs `gh` with the args and returns its stdout, or throws
 * @param role the caller's declared App role; absent in a test unless it is the subject, so the environment cannot reach it
 * @returns
 */
export function loginThrough(gh: (args: string[]) => string, role?: string): string {
  const found = rows().authoringLoginOf({ run: gh });
  if ("login" in found) return found.login;
  if (role && Object.hasOwn(APP_ROLE_LANE_OWNER, role)) return `app:${role}`;
  throw new Error(found.failures.join("; "));
}

/** The body check's seams: the invocation's mode, args and body, the acceptance runner, and the readers the reports ask. */
type AcceptanceStepDeps = {
  mode: string; body: string; rest: string[]; git?: (args: string[]) => string; runAcceptance?: (command: string) => number;
  readFile?: (path: string) => string; rowLabels?: (number: number, repo: string) => string[]; ticket?: TicketContext; out: (line: string) => void; err: (line: string) => void;
};

/**
 * The body's own check: `checkBody` runs the Acceptance in this working tree, its lines are printed, and a body that
 * would fail CI's acceptance job is refused with nothing sent. #4123: a bare `#N` is the tracker's, as in `rowsNamed`.
 * @param deps the invocation's mode, args and body, the acceptance runner, and the readers the reports ask
 */
export function acceptanceStep(deps: AcceptanceStepDeps): number | null {
  const rowLabels = deps.rowLabels;
  const result = checkBody(deps.body, { run: deps.runAcceptance, diff: localDiffReading(deps.rest, deps.git), readFile: deps.readFile,
    rowLabels: rowLabels && ((row) => rowLabels(row.number, row.repo ?? REPO)),
    reports: deps.ticket === undefined ? undefined : ticketBodyReports(deps.ticket.key, deps.ticket.prReview, deps.ticket.keywords, { acceptance: HOME_CHECKOUT !== TICKET_ONLY_CHECKOUT }) });
  for (const line of result.lines) deps.out(`${line}\n`);
  if (!result.ok) {
    deps.err(`pr-open: REFUSED -- this body would fail CI's own acceptance job; fix it before gh pr ${deps.mode} runs (nothing was sent to GitHub).\n`);
    return EXIT_NOTHING_SENT;
  }
  return null;
}

/**
 * #3209: THE DIFF `mutationRecordReport` READS, taken from the local tree the way CI takes it from the merge commit:
 * the files the PR adds or changes (`ACMR`, a deletion leaves no test to owe a mutant; `--no-renames`, so a moved test
 * reads as delete + add and the add is kept, #939). Not the Region's read, which keeps deletions: a deleted file is
 * still a path the row did not name. #1344/#1446 already require this tree to be the head being sent.
 *
 * UNREADABLE IS `ok: false`, NEVER AN EMPTY LIST: `mutationRecordReport` turns that into a loud `UNCHECKED` that does
 * not refuse, because a git hiccup is not the author's to fix, while an empty list would read as "no test, nothing owed".
 * @param rest the args handed to `gh pr <mode>`
 * @param [git]
 * @returns
 */
export function localDiffReading(rest: string[], git: (args: string[]) => string = defaultGit): import("./acceptance-commands/acceptance-report-and-closure.ts").DiffReading {
  const base = diffBaseOf(rest, git);
  try {
    const files = git(["diff", "--name-only", "--no-renames", "--diff-filter=ACMR", "-z", `${base}...HEAD`]);
    const added = git(["diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", `${base}...HEAD`]);
    return { ok: true, files: files.split("\0").filter(Boolean), added: added.split("\0").filter(Boolean) };
  } catch (error) {
    return { ok: false, why: `git said: ${messageOf(error).split("\n")[0]}` };
  }
}

/**
 * The ref a pull request's diff is taken against: `--base`, else the branch `origin/HEAD` names, else `main`. A repository whose default branch is
 * `develop` has no `origin/main`, so a diff against it read nothing and refused every create.
 * @param rest the args handed to `gh pr <mode>` @param {(args: string[]) => string} git @returns {string}
 */
export function diffBaseOf(rest: string[], git: (args: string[]) => string): string {
  const named = flagAfter(rest, "--base");
  if (named !== null) return baseFrom(named, null);
  try {
    return baseFrom(null, git(ORIGIN_HEAD_ARGS));
  } catch (error) {
    void error; // no `origin/HEAD` to read is a clone that never set one: `main`, as before
    return baseFrom(null, null);
  }
}

/**
 * #3149: WHICH DECLARED REPOSITORY THIS CHECKOUT IS, said when `--repo` was not passed -- or "" when nothing needs saying. `treeKeyOf` reads
 * the flag only, so a session in another repository's worktree who left it off had that tree read as the first repository's and was refused
 * its own paths, in words that never named the flag; and followed the refusal's remedy (`Outside-Region:`) into false statements. The hint
 * is a line on the refusal, not an inference: `gh pr` picks its repository from the same remote, but WHICH TREE the Region is read against
 * stays a thing the caller says.
 * @param rest the list of string
 * @param prRepo the repository the PR is read as opened in
 * @returns
 */
export function repoFlagHint(rest: string[], prRepo: string, { git, code = homeProjectDeclaration().code }: { git: (args: string[]) => string; code?: readonly { key: string; repo: string; }[]; }): string {
  if (flagAfter(rest, "--repo") !== null) return "";
  const remote = originRepoOf(git, code);
  if (remote === undefined || remote === prRepo) return "";
  return `\nThis checkout's origin is ${remote}, a repository of the project, and \`--repo\` was not passed, so these paths were read as ${prRepo}'s tree. `
    + `If the PR is for ${remote}, pass \`--repo ${remote}\` BEFORE writing any Outside-Region line (#3149).`;
}

/**
 * agent-org#744: A PULL REQUEST ON A CLAIMED ROW'S BRANCH CANNOT DECLARE `Closes: none`, AND THE AUTHOR IS TOLD HERE. `closes-mismatch-check.ts`
 * refuses it in CI, after the pull request exists and after the worker has moved on; three rows (agent-org#475 and #560, a11ign#4874) stayed
 * open with a worker holding the claim because the refusal was never reached for a pull request in another tracker. This is the same
 * comparison (`claimedBranchReport`, the head ref against every declared tracker's `Claimed-branch:` records), run before anything is sent.
 *
 * ONLY A MATCH REFUSES. A tracker that cannot be read is printed as `UNCHECKED` and goes on: CI asks again, and a GitHub blip must not stop
 * a pull request that finishes no row. A body that is not `Closes: none` is not asked (no read is made for it), and so is a pull request on
 * a branch no claim names, which passes with `Closes: none -- <reason>` as before. OFF when no `claimedRows` is wired, which is every direct
 * caller of `main` and none of the shipped CLI (the entry block wires it, as `regionStep`'s `rowBody` is).
 * @param body the string
 * @param rest the caller's arguments
 * @returns EXIT_NOTHING_SENT for a refusal, else null
 */
export function claimedRowStep(body: string, rest: string[], { git = defaultGit, code, claimedRows, out, err }: {
        git?: (args: string[]) => string; code?: readonly { key: string; repo: string; }[];
        claimedRows?: (prRepo: string) => ClaimedRow[] | ClaimedRows | null; out: (line: string) => void; err: (line: string) => void;
    }): number | null {
  if (!claimedRows) return null;
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind !== "none") return null;
  let branch = flagAfter(rest, "--head");
  if (branch === null) {
    try {
      branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    } catch (error) {
      void error; // an unreadable branch is "could not tell", reported by the report below
    }
  }
  const head = branch ? { branch, fork: false } : null;
  const prRepo = flagAfter(rest, "--repo") ?? originRepoOf(git, code ?? homeProjectDeclaration().code) ?? REPO;
  const report = claimedBranchReport(declaration, head, claimedRows(prRepo), prRepo);
  if (report.ok === null) {
    out(`pr-open: UNCHECKED -- the claimed-row comparison for \`Closes: none\` was skipped: ${report.reason}. CI asks again.\n`);
    return null;
  }
  if (report.ok) return null;
  err(`pr-open: REFUSED -- a claimed row's own pull request cannot declare \`Closes: none\`, because the merge is what closes the row:\n`
    + `${report.reasons.map((reason) => `  ${reason}`).join("\n")}\nNothing was sent (agent-org#744).\n`);
  return EXIT_NOTHING_SENT;
}

/** `sandboxGitEnv()` CALLED: git exports GIT_DIR into every hook environment. @param {string[]} args */
export const defaultGit = (args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", env: sandboxGitEnv() }).trim();

/**
 * #3149/#4469: THE DECLARED REPOSITORY THIS CHECKOUT'S `origin` IS, or undefined when `origin` cannot be read or is no repository the project
 * declares. Shared by the `--repo` hint and by the bare `Closes #N` test, which must not fall back to the tracker for a PR opened from
 * another repository's checkout (lab#39: `Closes: #4305, #4372` accepted, #4372 shelved by B4 for 71 ticks).
 * @param git @param {readonly { key: string, repo: string }[]} code the project's code repositories
 * @returns
 */
export function originRepoOf(git: (args: string[]) => string, code: readonly { key: string; repo: string; }[]): string | undefined {
  let remote;
  try {
    remote = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(git(["remote", "get-url", "origin"]))?.[1];
  } catch (error) {
    void error; // no origin to read is "cannot say", and the callers lose only a hint or a refusal they could not have made
    return undefined;
  }
  return code.some((entry) => entry.repo === remote) ? remote : undefined;
}

/**
 * a11ign#5036: A DRAFT IS OPENED ONLY WITH A REASON, IN THE BODY. An approved draft is a wait with no purpose: `auto-arm.yml` ignored drafts,
 * so a draft sat until a worker turn marked it ready (19-34 minutes on 10-10 night), and #4968 made READY the default without stopping a worker
 * passing `--draft` itself ("I opened it as a draft because it is control-plane product code"; a11ign#5035, agent-org#949, control#51-#54 were
 * open drafts at 12:40Z on 10-11). The reviewer and the merge queue are the gate, so "this is product code" is not a reason to wait. A real
 * "not now" costs one line, `Draft-because: <reason>` (for example `work in progress, do not review`), which the reviewer then reads.
 * A body-line and never an override flag: it is a declaration a reader can argue with, like `Closes: none -- <reason>`. Pure; `create`
 * only, because `gh pr edit` has no `--draft`. `null` is "go on".
 * @param mode @param {string[]} rest @param {string} body
 * @returns
 */
export function draftRefusal(mode: string, rest: string[], body: string): string | null {
  if (mode !== "create" || !rest.includes("--draft")) return null;
  if (/^Draft-because:[ \t]*\S/m.test(body)) return null;
  return "pr-open: REFUSED -- `--draft` without a reason. An approved draft is a wait with no purpose, and the reviewer and the merge queue are "
    + "the gate, so open it READY (drop `--draft`). If it genuinely must not be reviewed yet, add a line to the body: "
    + "`Draft-because: <reason>`, for example `Draft-because: work in progress, do not review`. Nothing was sent (a11ign#5036).";
}

/**
 * PR N's head through `prHead`, or null when the read throws or answers without both a ref and a commit -- a
 * failed read is never a head this tree could match.
 * @returns
 */
export function readPrHead(prHead: (repo: string, number: string) => { ref: string; oid: string; } | null, repo: string, number: string): { ref: string; oid: string; } | null {
  try {
    const head = prHead(repo, number);
    return head && head.ref && head.oid ? head : null;
  } catch {
    return null;
  }
}

/**
 * agent-org#753: THE BRANCH OF THE REPOSITORY THE PULL REQUEST OPENS IN, READ FROM THAT REPOSITORY. `origin/<head>` is this tree's own remote, and
 * for a row whose Region is another repository's (a11ign#4889: `atomaut:` paths, branch pushed to a11ign/agent-org) it is "unreadable --
 * push the branch first" whatever was pushed, so the row stalled with finished work. A branch the repository does not hold, one it holds at
 * another commit, and a read that fails each refuse and name the repository; none is read as a match. `null` is "this tree is that head".
 * @param head the string
 * @param repo the repository the pull request opens in
 * @param local the commit the Acceptance runs on
 * @param branchHead the commit `repo` holds `branch` at, or null when it holds none
 * @returns
 */
export function otherRepositoryHeadRefusal(head: string, repo: string, local: string | null, branchHead: (repo: string, branch: string) => string | null): string | null {
  const nothingRan = "Nothing ran and nothing was sent (agent-org#753).";
  let held: string | null;
  try {
    held = branchHead(repo, head);
  } catch (error) {
    return `pr-open: REFUSED -- could not read branch \`${head}\` of ${repo} (${messageOf(error).split("\n")[0]}), where this pull request opens, so the tree under `
      + `test cannot be compared with its head. Retry once GitHub answers. ${nothingRan}`;
  }
  if (held === null) {
    return `pr-open: REFUSED -- ${repo} holds no branch \`${head}\`, and the pull request opens there (the row's Region names ${repo}). `
      + `Push \`${head}\` to ${repo} first. ${nothingRan}`;
  }
  if (local === null || local !== held) {
    return `pr-open: REFUSED -- this tree is on \`${head}\` at \`${local ?? "(unreadable)"}\`, but ${repo} holds \`${head}\` at \`${held}\`. `
      + `The Acceptance would test a tree that is not the head GitHub opens; push or pull until they are the same commit. ${nothingRan}`;
  }
  return null;
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * THE CHECK -- every report CI's acceptance job runs over a body (`CI_BODY_REPORTS`: Acceptance, Closes, `Mutation:`,
 * `## Measured`), through the SAME `runCiBodyReports` the CLI entry calls, so the two cannot be spelled apart again
 * (#3209: a body passed here and went red in CI on `MUTATION: MISSING`). `ok: false` means refuse; `lines` is
 * exactly what the CI acceptance job itself would print for this body.
 *
 * `diff` is what `mutationRecordReport` needs and the only thing a body check reads from the tree. A caller that has
 * none gets `UNCHECKED`, which is loud and not a refusal, exactly as CI treats a diff it could not read.
 * @param body
 * #4123: `rowLabels` is the reader of a closed row's labels, for the `Class:` line a defect row's pull request owes; a caller with none gets
 * `CLASS: NOT CHECKED`, printed. ADR 0044: `readFile` reads the acceptance file the diff adds, from the head's tree (the working directory, by default).
 * A ticket-mode run passes `reports`, CI's list with its `closes` report replaced for the ticket (A11-74); absent, it is CI's list.
 * @param [deps]
 * @param deps.run the function
 * @param deps.diff `diff` is what `mutationRecordReport` needs and the only thing a body check reads from the tree.
 * @param deps.rowLabels the rowLabels
 * @param deps.readFile the function
 * @param deps.reports the list
 * @returns
 */
export function checkBody(body: string, { run = runForReal, diff = { ok: false, why: "no diff was handed to checkBody" }, rowLabels, readFile, reports }: {
    run?: (command: string) => number; diff?: import("./acceptance-commands/acceptance-report-and-closure.ts").DiffReading;
    rowLabels?: import("./acceptance-commands/acceptance-report-and-closure.ts").BodyReportInput["rowLabels"]; readFile?: (path: string) => string;
    reports?: import("./acceptance-commands/acceptance-report-and-closure.ts").BodyReport[];
} = {}): { ok: boolean; lines: string[]; } {
  // #891: checked BEFORE anything else, and returned on its own -- `acceptanceReport` actually RUNS the
  // body's Acceptance command for real, and a body worth refusing for a leak is not worth running
  // anything from first. The same `allLeaksIn` predicate the tree-wide guards already drive, never
  // restated.
  // ADR 0044: and the file's text too -- it is what gets run when the pull request adds one, so it is the text a leak must not hide in.
  const input = { body, run, diff, rowLabels, readFile };
  const acceptance = acceptanceSourceOf(input);
  const leak = leakRefusalReason(body) ?? leakRefusalReason(sectionsTextOf(acceptance) ?? "");
  if (leak) return { ok: false, lines: [leak] };
  return runCiBodyReports({ ...input, acceptance }, reports);
}

/**
 * Runs a command FOR REAL, through the SAME `runAcceptanceCommand` CI's `main` calls (#859: in the worktree this process was started in, a
 * leading `cd` into the primary checkout run there instead) -- this is the injectable execution seam `acceptanceReport` was built to take, not
 * a second parser: nothing here interprets the body or classifies a command, it only runs the ones the real parser already decided are runnable.
 * #1578: with `acceptanceEnv`'s `PATH`.
 * @returns
 */
export function runForReal(command: string): number {
  return runAcceptanceCommand(command, { env: acceptanceEnv(process.env) });
}

/**
 * #1578: THE ACCEPTANCE'S OWN `PATH`, and only the Acceptance's.
 *
 * pr-open's `gh pr create`/`gh pr edit` and its head read resolve `gh` from the process `PATH`, and until this
 * the Acceptance child inherited that same `PATH`. So a refusing `gh` shim first on `PATH` refused pr-open's own
 * create, and with no shim a tracker-reaching test ran against the real `gh` inside pr-open, where nothing could
 * count its calls (#1576). `A11Y_ACCEPTANCE_PATH` is prepended to the CHILD's `PATH` alone:
 *
 *     A11Y_ACCEPTANCE_PATH="$SHIM_DIR" node packages/agent-org/src/pr-open.ts create --draft --body-file body.md ...
 *
 * runs the Acceptance against the shim's `gh` while pr-open's own calls keep the real one. Unset or empty, the
 * child's environment is the process's, unchanged.
 * @returns
 */
export function acceptanceEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const prefix = env.A11Y_ACCEPTANCE_PATH;
  if (!prefix) return env;
  return { ...env, PATH: env.PATH ? `${prefix}:${env.PATH}` : prefix };
}

/**
 * The body to check, read from the SAME flags `gh pr create`/`gh pr edit` themselves read -- never a
 * shape this wrapper invents. `null` when neither is given, which `main` treats as a hard refusal: a body
 * typed into `gh`'s own interactive editor cannot be checked synchronously before it is sent.
 * @returns
 */
export function bodyFromArgs(args: readonly string[]): string | null {
  const bodyIndex = args.indexOf("--body");
  if (bodyIndex !== -1 && args[bodyIndex + 1] !== undefined) return args[bodyIndex + 1];
  const bodyFileIndex = args.indexOf("--body-file");
  if (bodyFileIndex !== -1 && args[bodyFileIndex + 1] !== undefined) {
    return readFileSync(args[bodyFileIndex + 1], "utf8");
  }
  return null;
}

/**
 * #909: A PR THIS WRAPPER OPENS READY IS ARMED AT CREATION, BY THE WRAPPER. Pure: the extra `gh` argv to run
 * after `gh pr create`, or none. #4968: READY IS THE DEFAULT FOR EVERY PR, product or docs-and-tests. A product PR
 * used to open as a draft (#912) and wait for someone to mark it ready, because `auto-arm.yml` ignores drafts and
 * does not fire on a review: 0-8 minutes usually, 117 minutes at worst, and a worker turn each time. The merge
 * queue's `require_last_push_approval` now makes an approval cover the latest push, so the draft no longer stands
 * in for that rule. This wrapper never adds `--draft`; a create without it is armed here. Merge commits only, the
 * org's rule. `--draft` anywhere in the args means "not now" and is never armed; `edit` never arms.
 * @param mode the string
 * @param rest the args handed to `gh pr <mode>`
 * @param branch the tree's own branch, which the create was made from
 * @returns
 */
export function armAfterCreate(mode: string, rest: string[], branch: string | null = null): string[][] {
  if (mode !== "create" || rest.includes("--draft")) return [];
  return rows().armArgsAfterCreate({ rest, branch });
}

/**
 * #2929: SAID AT THE MOMENT OF OPENING, because that is the only place every author is certain to be reading. A recap
 * ended "PR #2925 is open with its test passing" while `acceptance / run` and `gate` were red on that head: the author
 * had run a subset locally and the claim "passing" was that subset wearing CI's name. The author's turn cannot be held
 * open to wait for the checks, so the wording is fixed here, before the turn ends. It carries no judgment and changes
 * no exit code.
 * @param at the short head that was opened
 * @param at.head the string
 * @returns
 */
export function ciPendingLine({ head }: { head: string; }): string {
  return `pr-open: opened \`${head}\` -- CI has NOT run on it. If a check goes red the gate wakes you with the result; `
    + `until then your recap must say \`opened, CI pending on ${head}\` and never "passing" until the checks on that head `
    + `are green. A local run of a subset (a test file, \`test:changed\`) is reported as that subset, not as passing.\n`;
}

/**
 * #1277: A FAILED `gh pr create` SAYS WHERE IT STOPPED, IN ONE LINE, LIKE EVERY OTHER REFUSAL HERE.
 *
 * Measured 2026-09-13 11:32Z, filing #1254 while the account's GraphQL budget was exhausted: the
 * acceptance ran and passed, `gh pr create` failed, and the failure arrived as a raw `execFileSync`
 * throw -- 29 lines, 9 of them stack frames, ending in a dump whose `stdout: null, stderr: null` reads
 * as "the command produced no output" when the output is four lines above it. The two useful lines were
 * there; they were buried in twenty-seven that were not, in a file whose three deliberate refusals are
 * each a single sentence naming the remedy.
 *
 * THE SPAWN'S OWN MESSAGE IS NOT SWALLOWED, and it is worth being exact about which message that is:
 * `execFileSync` throws with "Command failed: <argv>", naming WHICH command died. The CAUSE -- the
 * `GraphQL: API rate limit already exceeded` that tells an operator to wait rather than to edit -- is
 * `gh`'s own, written to stderr, which `stdio: "inherit"` has already put on screen one line above. So
 * the two together are the answer and neither alone is; dropping the argv would leave a run that spawns
 * more than one `gh` unable to say which failed.
 *
 * The branch and head are here because the retry needs them, and reconstructing which head the
 * acceptance passed against is the thing the stack does not say at all.
 */
export function sendFailureLine({ mode, branch, head, message }: { mode: string; branch: string; head: string; message: string; }) {
  // ONE PHRASE, NOT A TEMPLATE WITH A HOLE. `Branch `detached at abc123` at `abc123`` prints the sha
  // twice and reads as a branch literally named "detached at ..." -- the first fix for the detached
  // case produced exactly that, which is why the whole clause is chosen rather than the field filled.
  const where = branch.startsWith("detached at ") ? `Detached at \`${head}\``
    : `Branch \`${branch}\` at \`${head}\``;
  return `pr-open: the body passed and the acceptance ran, but \`gh pr ${mode}\` FAILED -- nothing was `
    + `created. ${where}; retry the same command unchanged once the cause below is gone.`
    + `\n  ${message.split("\n")[0]}`;
}

/**
 * #2307: what `packages/guards/src/mutation-check.mjs` means by each exit code, said as the line an author reads
 * beside the Acceptance result. Only `0` is not a warning -- and even that one says what it cannot know, because
 * the tool "observes a nonzero exit, not WHY": a mutation that broke the build reports the same red.
 * @returns
 */
export function mutationVerdict(command: string, code: number): { line: string; warned: boolean; } {
  const named = `\`${command}\``;
  if (code === 0) {
    return { warned: false, line: `MUTATION: ${named} -> the guard bites (exit 0). That means the suite went red, `
      + "not that it went red for the reason you mutated: read its output above." };
  }
  const because = {
    1: "THE GUARD DID NOT BITE (exit 1): the code was broken and the test still passed. Suspect the guard "
      + "before the code.",
    2: "mutate refused before mutating (exit 2), so this says nothing either way about the guard.",
    3: "THE RESTORE FAILED (exit 3): the file on disk is not what it was. Restore it by hand before "
      + "pushing anything.",
  }[code] ?? `exit ${code} is not one of mutate's four codes, so nothing was learned about the guard.`;
  return { warned: true, line: `MUTATION: WARNING -- ${named} -> ${because} Nothing is refused (ceo, #2305).` };
}

/**
 * #3215: A READY pull request is opened only on a green verify stamp for this head and this body; a DRAFT opens without one, because it is
 * where CI starts and work is shared, and refusing it would put the cost on the one step that cannot be re-run cheaply. `edit` opens nothing.
 * A project that declares no verify script is not refused, and the line says so by name (`verify-stamp.ts`). WIRED IN THE ENTRY BLOCK like
 * `rowBody`: the tests call `main` directly, and in CI's plain clone a refusal inside it would refuse them. `null` is "go on".
 * @param mode the string
 * @param rest the caller's arguments
 * @param body the body the verify stamp is read for
 * @returns
 */
export function verifyStampStep(mode: string, rest: string[], body: string, { verifyStamp, out, err }: { verifyStamp?: (body: string) => import("./verify-stamp.ts").VerifyReading; out: (line: string) => void; err: (line: string) => void; }): number | null {
  if (mode !== "create" || rest.includes("--draft") || !verifyStamp) return null;
  const reading = verifyStamp(body);
  if (reading.state === VERIFY_STATE.NO_VERIFY) {
    out(`pr-open: no verify declared for ${reading.project} -- a ready pull request is not checked against a verify stamp here.\n`);
    return null;
  }
  if (reading.state === VERIFY_STATE.GREEN) return null;
  err(`${verifyRefusalLine(reading, { bodyFile: flagAfter(rest, "--body-file") })}\n`);
  return EXIT_NOTHING_SENT;
}

/**
 * The value after a `--flag` (or `--flag=value`), or null.
 * @returns
 */
export function flagAfter(args: string[], flag: string): string | null {
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const flagIndex = args.indexOf(flag);
  return flagIndex >= 0 && flagIndex + 1 < args.length ? args[flagIndex + 1] : null;
}
