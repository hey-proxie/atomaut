// @ts-check
import { homeProjectDeclaration } from "../project/project-config.ts";
import { checkRunsOfHead, failedLogOfRun, headOfChange, jobsOfRun, workflowRunsOf, type CiJob } from "../ticket-port/ci-reads.ts";
import { isTicketKey } from "../ticket-mode/ticket-source/ticket-references.ts";
import { newestVerdictRun, trunkOfCodeRepository } from "../trunk/trunk-red.ts";
import type { TrunkSource } from "../trunk/trunk-red.types.ts";

/**
 * THE LEG'S NAME RULE, the same one `trunk-red.ts` keeps as a private constant (`CROSS_REPO_LEG`): `cross-repo`, `checks (cross-repo)` or
 * `ci / cross-repo`, and not `cross-repo-copies`. It is not exported there and that file is not this row's Region, so the copy is held
 * to the original by a parity test that drives `readTrunkRed` with the same names (`cross-repo-red-refusal.test.ts`).
 */
export const CROSS_REPO_LEG = /(^|[\s(/])cross-repo\)?$/;

/** The line a body carries to declare the red, and what the refusal tells the author to add. */
export const DECLARATION = "Cross-repo-red";

export type CrossRepoRedVerdict = { kind: "clear" } | { kind: "cross-repo-red"; why: string; files: string[] } | { kind: "cannot-ask"; why: string };

/** `gh` as the caller has it: arguments in, stdout out, a refusal THROWN. */
type Run = (ghArgs: string[]) => string;

type Leg = CiJob;

/**
 * COLOUR ESCAPES, in both forms the log arrives in: the raw ESC byte (what GitHub stores) and the two characters `^[` (what the log was
 * printed as when the lab#81 leg was read through the host's `gh`, measured 2026-10-11). Stripped before any line is read, because
 * rstest paints the directory, the file name and the `>` separately.
 */
const ANSI = /(?:\u001b|\^\[)\[[0-9;]*m/g;
/** `<timestamp> ` that `gh run view --log-failed` puts in front of every line: it has to come off before an anchored pattern can match. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/;
/** ` FAIL  <file>` and then either ` > <test name>` or the end of the line (a file that failed to load has no test name). */
const FAIL_LINE = /^\s*FAIL\s+(\S+\.[cm]?[jt]sx?)(?::\d+(?::\d+)?)?(?:\s+>\s|\s*$)/;

const firstLine = (cause: unknown) => String((cause as Error)?.message ?? cause).split("\n")[0];

/**
 * THE VERDICT. Asks nothing for a repository with no leg (the primary, one the project does not declare): `clear`, with ZERO `gh`
 * calls. Otherwise: the PR head's leg, and only when it is red the newest trunk verdict run's leg, and only when the difference is not
 * empty the body's declaration and the row it names. A leg that is not `failure` is `clear`.
 * The newest trunk verdict run is read by the gate's own definition of a red `main` (`newestVerdictRun`), over the events `readTrunkRed` asks.
 *
 * `cannot-ask` IS A REFUSAL TO ARM, as for an unreadable label list: a log or a run that could not be read is not a red that is
 * inherited. It is never `clear`. The leg is `continue-on-error`, so the gate reads green while it is red, and `readTrunkRed` sees that only after the merge: the refusal must come before the arm. An unread page of check runs may hold the leg, so a leg not found is not proof it is absent.
 *
 * @param pr `codeRepositories` is the project's declared set, read from its declaration when omitted
 * @param pr.number the string or number
 * @param pr.repo the string
 * @param pr.prBody the string or literal
 * @param pr.run the Run
 * @param pr.codeRepositories `codeRepositories` is the project's declared set, read from its declaration when omitted
 */
export function crossRepoRedVerdict({ number, repo, prBody, run, codeRepositories }: {
  number: string | number; repo: string; prBody: string | null | undefined; run: Run; codeRepositories?: readonly { key: string; repo: string }[];
}): CrossRepoRedVerdict {
  const failed = failedLegAtHead({ repo, number, run, codeRepositories });
  if ("verdict" in failed) return failed.verdict;
  const ownRead = legOwnFiles({ repo, number, leg: failed.leg, run });
  if ("verdict" in ownRead) return ownRead.verdict;
  return verdictFromTrunk({ source: failed.source, repo, run, number, own: ownRead.own, prBody });
}

function verdictFromTrunk({ source, repo, run, number, own, prBody }: { source: TrunkSource; repo: string; run: Run; number: string | number; own: { files: string[] }; prBody: string | null | undefined }): CrossRepoRedVerdict {
  const trunkRead = newestTrunkRead({ source, repo, run, number, own });
  if ("verdict" in trunkRead) return trunkRead.verdict;
  const addedRead = inheritedAdded({ trunk: trunkRead.trunk, trunkLeg: trunkRead.trunkLeg, own, repo, run, number });
  if ("verdict" in addedRead) return addedRead.verdict;
  return prBodyVerdict({ added: addedRead.added, trunk: trunkRead.trunk, number, prBody });
}

function failedLegAtHead({ repo, number, run, codeRepositories }: { repo: string; number: string | number; run: Run; codeRepositories?: readonly { key: string; repo: string }[] }): { verdict: CrossRepoRedVerdict } | { source: TrunkSource; leg: Leg } {
  const declared = declaredLegSource(repo, codeRepositories);
  if ("verdict" in declared) return declared;
  if (declared.source === null) return { verdict: { kind: "clear" } };
  const head = headLegRead(repo, number, run);
  if ("verdict" in head) return head;
  const leg = head.leg;
  if (leg === undefined || leg.conclusion !== "failure") return { verdict: { kind: "clear" } };
  return { source: declared.source, leg };
}

function declaredLegSource(repo: string, codeRepositories: readonly { key: string; repo: string }[] | undefined): { source: TrunkSource | null } | { verdict: CrossRepoRedVerdict } {
  try {
    return { source: legSourceOf(repo, codeRepositories ?? homeProjectDeclaration().code) };
  } catch (cause) {
    return { verdict: { kind: "cannot-ask", why: `the project's declared code repositories were not read, so whether ${repo} has a cross-repo leg is unknown (${firstLine(cause)})` } };
  }
}

function headLegRead(repo: string, number: string | number, run: Run): { leg: Leg | undefined } | { verdict: CrossRepoRedVerdict } {
  try {
    return { leg: headLegOf(repo, number, run) };
  } catch (cause) {
    return { verdict: { kind: "cannot-ask", why: `the cross-repo leg of #${number}'s head was not read (${firstLine(cause)})` } };
  }
}

function headLegOf(repo: string, number: string | number, run: Run): Leg | undefined {
  const { checks, total } = checkRunsOfHead(repo, headOfChange(repo, number, run), run);
  const leg = checks.find((check) => CROSS_REPO_LEG.test(String(check?.name)));
  if (leg === undefined && total > checks.length) throw new Error(`${total} check runs exist and ${checks.length} were read`);
  return leg;
}

function newestTrunkRead({ source, repo, run, number, own }: { source: TrunkSource; repo: string; run: Run; number: string | number; own: { files: string[] } }): { trunk: TrunkVerdictRun; trunkLeg: Leg } | { verdict: CrossRepoRedVerdict } {
  try {
    return newestTrunkRun(source, repo, run);
  } catch (cause) {
    return { verdict: { kind: "cannot-ask", why: `#${number}'s cross-repo leg failed on ${own.files.join(", ")} and the newest trunk run could not be compared with (${firstLine(cause)})` } };
  }
}

function newestTrunkRun(source: TrunkSource, repo: string, run: Run): { trunk: TrunkVerdictRun; trunkLeg: Leg } {
  const runs = source.eventFilters.flatMap((filter) => workflowRunsOf(repo, { workflow: source.workflow, eventFilter: filter }, run));
  const trunk = newestVerdictRun({ workflow_runs: runs });
  if (trunk === null) throw new Error(`${repo} has no completed ${source.workflow} run on main`);
  const trunkLeg = jobsOfRun(repo, trunk.id, run).find((job) => CROSS_REPO_LEG.test(String(job?.name)));
  if (trunkLeg === undefined) throw new Error(`run ${trunk.id} has no cross-repo job`);
  return { trunk, trunkLeg };
}

type TrunkVerdictRun = NonNullable<ReturnType<typeof newestVerdictRun>>;

function legOwnFiles({ repo, number, leg, run }: { repo: string; number: string | number; leg: Leg; run: Run; }): { own: { files: string[] } } | { verdict: CrossRepoRedVerdict } {
  const prRun = /\/actions\/runs\/(\d+)(?:\/|$)/.exec(String(leg.details_url ?? ""))?.[1];
  if (prRun === undefined) return { verdict: { kind: "cannot-ask", why: `the cross-repo leg of #${number} failed and names no run (${leg.details_url ?? "no details_url"}), so its failing files are unread` } };
  const own = filesOfLeg({ repo, runId: prRun, jobName: leg.name, run });
  if ("cannotAsk" in own) return { verdict: { kind: "cannot-ask", why: `#${number}'s cross-repo leg failed and ${own.cannotAsk}` } };
  return { own };
}

type InheritedArgs = { trunk: TrunkVerdictRun; trunkLeg: Leg; own: { files: string[] }; repo: string; run: Run; number: string | number };

/**
 * The test files the pull request adds to the leg's failures: the ones the newest trunk run's leg did not fail.
 * A file `main` already fails is `main`'s red, not the pull request's, so refusing on it would hold every pull request behind one nobody here caused.
 * @param args the pull request's failing files, the newest trunk run and its leg, and the repository
 * @param args.trunk the newest trunk verdict run
 * @param args.trunkLeg the cross-repo job of that run
 * @param args.own the files the pull request's own leg failed on
 * @param args.own.files the failing test files of that leg
 * @param args.repo the repository of the pull request
 * @param args.run the gh reader
 * @param args.number the pull request's number
 */
function inheritedAdded(args: InheritedArgs): { added: string[] } | { verdict: CrossRepoRedVerdict } {
  const inheritedRead = inheritedFilesOf(args);
  if ("verdict" in inheritedRead) return inheritedRead;
  const added = args.own.files.filter((file) => !inheritedRead.inherited.includes(file));
  if (added.length === 0) return { verdict: { kind: "clear" } };
  return { added };
}

function inheritedFilesOf(args: InheritedArgs): { inherited: string[] } | { verdict: CrossRepoRedVerdict } {
  if (args.trunkLeg.conclusion === "failure") return trunkLegFailingFiles(args);
  if (args.trunkLeg.conclusion !== "success") return { verdict: { kind: "cannot-ask", why: `#${args.number}'s cross-repo leg failed on ${args.own.files.join(", ")} and the newest trunk run's leg read ${args.trunkLeg.conclusion ?? "unfinished"}, which says nothing to compare with` } };
  return { inherited: [] };
}

function trunkLegFailingFiles({ trunk, trunkLeg, own, repo, run, number }: InheritedArgs): { inherited: string[] } | { verdict: CrossRepoRedVerdict } {
  const theirs = filesOfLeg({ repo, runId: String(trunk.id), jobName: trunkLeg.name, run });
  if ("cannotAsk" in theirs) return { verdict: { kind: "cannot-ask", why: `#${number}'s cross-repo leg failed on ${own.files.join(", ")} and the newest trunk run's leg failed too and ${theirs.cannotAsk}` } };
  return { inherited: theirs.files };
}

function prBodyVerdict({ added, trunk, number, prBody }: { added: string[]; trunk: TrunkVerdictRun; number: string | number; prBody: string | null | undefined; }): CrossRepoRedVerdict {
  const named = `${added.length === 1 ? "a test file" : `${added.length} test files`} the newest trunk run (${trunk.html_url}, ${trunk.conclusion}) did not fail: ${added.join(", ")}`;
  const todo = `Add a line \`${DECLARATION}: <ticket>\` to the PR body naming the ticket that owns greening the leg (its key, for example \`A11-123\`)`;
  const refuse = (reason: string): CrossRepoRedVerdict => ({ kind: "cross-repo-red", files: added,
    why: `the cross-repo leg of #${number} fails on ${named}, and ${reason}. ${todo}` });
  if (typeof prBody !== "string") return { kind: "cannot-ask", why: `#${number}'s cross-repo leg fails on ${named}, and the PR body was not read, so its \`${DECLARATION}:\` line is unknown` };
  const { tickets, malformed } = declaredTickets(prBody);
  if (malformed.length > 0) return refuse(`its \`${DECLARATION}:\` line is malformed (${malformed.map((text) => `\`${text}\``).join(", ")} is not a ticket key such as \`A11-123\`)`);
  if (tickets.length === 0) return refuse(`its body carries no \`${DECLARATION}:\` line`);
  return { kind: "clear" };
}

/**
 * @param args the run to read and the job in it
 * @param args.repo the repository the run is in
 * @param args.runId the run's id
 * @param args.jobName the job's name
 * @param args.run the gh reader
 * @returns the failing files of one job of one run, read from the run's failed log
 */
function filesOfLeg({ repo, runId, jobName, run }: { repo: string; runId: string; jobName: string; run: Run }): { files: string[] } | { cannotAsk: string } {
  try {
    const files = failingFilesFromRstestLog(failedLogOfRun(repo, runId, run), jobName);
    return files === null ? { cannotAsk: `the failed log of ${repo} run ${runId} names no failing test file for \`${jobName}\`` } : { files };
  } catch (cause) {
    return { cannotAsk: `could not read the failed log of ${repo} run ${runId} (${firstLine(cause)})` };
  }
}

/**
 * The test FILES that failed, from the lines of the named job inside a `gh run view --log-failed` dump (`job\tstep\tline`): distinct and
 * sorted. `null` when the job has no lines here or none of them is a `FAIL` line -- which is "could not tell" and never "none failed",
 * so a TAP log (`not ok N`) and an empty one are `null` too. The leg logs in rstest's FAIL format, not TAP, so its failing files are read here.
 * @param logFailed the text of a `gh run view --log-failed` dump
 * @param jobName the job whose lines are read
 */
export function failingFilesFromRstestLog(logFailed: string, jobName: string): string[] | null {
  const prefix = `${jobName}\t`;
  const files = new Set<string>();
  let jobLines = 0;
  for (const raw of logFailed.split("\n")) {
    if (raw.startsWith(prefix)) {
      jobLines += 1;
      addFailingFile(files, raw);
    }
  }
  return jobLines === 0 || files.size === 0 ? null : [...files].sort();
}

function addFailingFile(files: Set<string>, raw: string): void {
  const line = raw.split("\t").slice(2).join("\t").replace(ANSI, "").replace(TIMESTAMP, "");
  const file = FAIL_LINE.exec(line)?.[1];
  if (file !== undefined) files.add(file);
}

/**
 * The code repository a pull request is in, as a trunk source, or `null` for the primary and for a repository the project does not declare (no leg to ask about).
 * @param repo the pull request's repository
 * @param codeRepositories the project's declared code repositories
 */
function legSourceOf(repo: string, codeRepositories: readonly { key: string; repo: string }[]): TrunkSource | null {
  const declared = codeRepositories.find((code) => code.repo === repo);
  if (declared === undefined || declared.key === "") return null;
  const source = trunkOfCodeRepository(declared.key, declared.repo);
  return source.crossRepoLeg ? source : null;
}

/**
 * Every `Cross-repo-red:` line of a body, read. `malformed` carries the text after the colon of each line that is not exactly one ticket key.
 * The key is read by its shape only: CI and the arm bot hold no tracker credential, so they cannot ask whether the ticket is open.
 * @param body the pull request body
 */
export function declaredTickets(body: string): { tickets: string[]; malformed: string[] } {
  const tickets: string[] = [];
  const malformed: string[] = [];
  for (const match of body.matchAll(new RegExp(`^[ \\t]*${DECLARATION}:[ \\t]*(.*?)[ \\t]*$`, "gim"))) {
    const text = match[1] ?? "";
    if (isTicketKey(text)) tickets.push(text);
    else malformed.push(text);
  }
  return { tickets, malformed };
}

/**
 * The line that makes a once-only comment findable again; the files are in it, so a CHANGED set is said afresh.
 * @param files the test files the refusal names
 */
export const crossRepoRedMarker = (files: readonly string[]) => `<!-- arm-refused: cross-repo-red ${[...files].sort().join(",")} -->`;
