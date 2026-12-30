import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { AheadCountRecord, AuditReport, HeadRefs, LineSink, ListingDependencies, MainDependencies, MaybeExitCodedError, PushedAndPRs, StrandedCandidate, StrandedDependencies, SweepCommandDependencies, SweepOptions, SweepOutcome } from "./stranded-branches.types.ts";
import { EXIT } from "./stranded-branches/exit-codes.ts";
import { PR_LIST_LIMIT, sweepPullRequests } from "./stranded-branches/lifetime-sweep.ts";
import { fetchAllPRHeadRefs,PR_PAGE_SIZE } from "./stranded-branches/pull-head-refs.ts";
import { aheadCount, branchesWithNoPR, defaultRun, fetchPushedBranches, strandedCandidates } from "./stranded-branches/pushed-branches.ts";

const writeOut: LineSink = (line) => { process.stdout.write(line); };
const writeError: LineSink = (line) => { process.stderr.write(line); };

/**
 * The CLI, returning the exit code (see `EXIT`). It reports candidates, never certainties: a rebase whose content landed under another branch's PR has the same shape, so a person reads each branch's own diff. The fetch's call count is printed whether or not anything is found, so its cost can be attributed.
 * @param argv the command-line arguments after the program and script names
 * @param deps the injected reads and output sinks, each defaulting to the real one
 * @param deps.run the function that runs git, so the reads can be driven without a repository
 * @param deps.gh the code host's runner; a `--close` that fails part-way can be driven end to end on a fake host without reaching GitHub
 * @param deps.out where normal output goes
 * @param deps.err where error output goes
 */
export function main(argv: string[], { run = defaultRun, gh, out = writeOut, err: error = writeError }: MainDependencies = {}): number {
  refuseUnknownFlags(["--dry-run", "--close", "--max-age-hours="],
    { entry: new URL("../commands/worktree/stranded-branches-cli.ts", import.meta.url).href, argv, command: "node packages/agent-org/src/commands/worktree/stranded-branches-cli.ts" });
  if (argv.includes("--dry-run") || argv.includes("--close")) return sweepCommand(argv, { gh, err: error });
  const listed = listPushedAndPRs({ run, gh, err: error });
  if (listed === undefined) return EXIT.CANNOT_ASK;
  out(prListingLine(listed.prs));
  const noPR = branchesWithNoPR(listed.pushed, listed.prs.refs);
  const candidates = strandedOf(noPR, { run, err: error });
  if (candidates === undefined) return EXIT.CANNOT_ASK;
  return reportAudit({ candidates, pushedCount: listed.pushed.length, out, err: error });
}

function listPushedAndPRs({ run, gh, err }: ListingDependencies): PushedAndPRs | undefined {
  try {
    return { pushed: fetchPushedBranches({ run }), prs: fetchAllPRHeadRefs({ gh }) };
  } catch (error) {
    err(`COULD NOT AUDIT: ${(error as Error).message}\n`);
    return undefined;
  }
}

function prListingLine(prs: HeadRefs): string {
  return `PR listing: ${prs.prs} PR(s), ${prs.refs.size} distinct head ref(s), `
    + `over ${prs.calls} REST call(s) `
    + `(core, ${PR_PAGE_SIZE}/page; \`gh pr list\` spent GraphQL and capped at ${PR_LIST_LIMIT})\n`;
}

function strandedOf(noPR: string[], { run, err }: StrandedDependencies): StrandedCandidate[] | undefined {
  const aheadCounts = new Map<string, number>();
  for (const branch of noPR) {
    if (!didRecordAheadCount({ counts: aheadCounts, branch, run, err })) return undefined;
  }
  return strandedCandidates(noPR, aheadCounts);
}

function didRecordAheadCount({ counts, branch, run, err }: AheadCountRecord): boolean {
  try {
    counts.set(branch, aheadCount(branch, { run }));
    return true;
  } catch (error) {
    err(`COULD NOT AUDIT: ${(error as Error).message}\n`);
    return false;
  }
}

function reportAudit({ candidates, pushedCount, out, err }: AuditReport): number {
  if (candidates.length === 0) {
    out(`OK  ${pushedCount} pushed branch(es) examined, none are stranded-branch `
      + `candidates (no PR of any state, and commits main does not have)\n`);
    return EXIT.OK;
  }
  for (const { branch, aheadCount: count } of candidates) out(`CANDIDATE  ${branch}  +${count} commit(s) ahead of main, no PR ever opened\n`);
  err(`\n${candidates.length} branch(es) are CANDIDATES for stranded work, out of `
    + `${pushedCount} pushed. NOT a finding: a rebase whose content landed under a DIFFERENT branch's PR `
    + `produces the identical shape. Read each branch's own diff against main before opening a PR for it.\n`);
  return EXIT.CANDIDATES;
}

/**
 * The `--dry-run`/`--close` half of `main`. A throw from the `gh pr list` lookup changed nothing, so it is CANNOT_ASK; a throw from `sweepFailure` carries its own exit code.
 * @param argv the command-line arguments after the program and script names
 * @param deps the code host's runner and where errors are written
 * @param deps.gh the code host's runner; the real one when absent
 * @param deps.err where error output goes
 */
function sweepCommand(argv: string[], { gh, err }: SweepCommandDependencies): number {
  const hours = flagValue(argv, "max-age-hours");
  const outcome = sweepOutcome({ close: argv.includes("--close"), maxAgeHours: hours ? Number(hours) : 4, gh });
  if (outcome === undefined) return EXIT.OK;
  const { exitCode, message } = (outcome.error as MaybeExitCodedError);
  err(`${exitCode === undefined ? `COULD NOT SWEEP: ${message}` : message}\n`);
  return exitCode ?? EXIT.CANNOT_ASK;
}

function sweepOutcome(options: SweepOptions): SweepOutcome | undefined {
  try {
    sweepPullRequests(options);
    return undefined;
  } catch (error) {
    return { error };
  }
}
