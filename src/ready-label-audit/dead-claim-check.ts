/** The `claim activity` check: the `in-progress` rows nobody is working, with the ages of their pushed branches. */
import { execFileSync } from "node:child_process";

import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import type { BranchAgeLine, CommandRunner } from "../queue/ready-label-audit.types.ts";
import { claimsNobodyIsWorking, fetchClaimActivity, formatDeadClaimLine } from "./dead-claims.ts";
import type { StaleClaim } from "./dead-claims.types.ts";
import { fetchOpenIssuesChecked } from "./tracker-walk.ts";

/**
 * Runs `git`, and only git (`branchAges`); the GitHub reads go through the code host, with `ghRun`.
 * @param command the program to run
 * @param commandArguments its arguments
 */
const defaultRun: CommandRunner = (command, commandArguments): string => execFileSync(command, commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });

/** Reports the claims nobody is working. Returns the count, so the caller decides severity. */
export function reportDeadClaims() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const claimed = issues.filter((i) => i.labels.includes(CLAIM_LABEL));
  const stale = claimsNobodyIsWorking(claimed, fetchClaimActivity(claimed.map((i) => i.number), { branchAgesOf: (numbers) => branchAges(numbers, defaultRun) }));
  if (stale.length === 0) {
    reportNoDeadClaims(issues.length, reportedCount);
    return 0;
  }
  reportStaleClaims(stale);
  return stale.length;
}

/**
 * The `OK` line for a read that found no claim nobody is working.
 * @param checked the open issues examined
 * @param reportedCount the open issues GitHub's search index reports
 */
function reportNoDeadClaims(checked: number, reportedCount: number): void {
  process.stdout.write(`OK  ${checked} of ${reportedCount} open issue(s) checked; every `
    + `\`${CLAIM_LABEL}\` row has an open PR, a push, or a comment in the last four hours -- the same `
    + "three legs as `ceo`'s release rule (#723)\n");
}

/**
 * One `DEAD-CLAIM` line per stale claim, then the count on stderr.
 * @param stale the claims nobody is working
 */
function reportStaleClaims(stale: StaleClaim[]): void {
  for (const claim of stale) {
    process.stdout.write(formatDeadClaimLine(claim));
  }
  process.stderr.write(`\n${stale.length} \`in-progress\` row(s) nobody is working. A claim with no `
    + "holder is invisible to everyone reading the board.\n");
}

/**
 * The age of the newest branch whose name ends in each row number. A row with no branch stays absent rather than becoming a large age, since the caller must tell "not pushed yet" from "never existed".
 * @param numbers the row numbers to look for
 * @param run runs `git`
 */
function branchAges(numbers: number[], run: typeof defaultRun): Map<number, number> {
  const ages: Map<number, number> = new Map();
  const refs = run("git", ["for-each-ref", "--format=%(refname:short) %(committerdate:unix)",
    "refs/remotes/origin"]);
  const now = Math.floor(Date.now() / 1000);
  for (const line of refs.split("\n")) {
    recordBranchAge(ages, { line, now, numbers });
  }
  return ages;
}

/**
 * Records one `for-each-ref` line's age against the row its branch name ends in, keeping the newest.
 * @param ages the ages recorded so far, updated in place
 * @param given the line to read
 * @param given.line one line of `for-each-ref`: the branch name and its commit time
 * @param given.now the current time, in unix seconds
 * @param given.numbers the row numbers to look for
 */
function recordBranchAge(ages: Map<number, number>, { line, now, numbers }: BranchAgeLine): void {
  const [name, when] = line.trim().split(/\s+/, 2);
  if (!name || !when) return;
  const match = /-(\d+)$/.exec(name);
  if (!match || !numbers.includes(Number(match[1]))) return;
  const rowNumber = Number(match[1]);
  const minutes = Math.floor((now - Number(when)) / 60);
  const previous = ages.get(rowNumber);
  if (previous === undefined || minutes < previous) ages.set(rowNumber, minutes);
}
