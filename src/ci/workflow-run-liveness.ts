#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: watchdog: did CI actually run before this commit reached main, checked automatically
/**
 * It runs on push to main, never on a schedule: GitHub disables a scheduled workflow after 60 days without repository activity, silently, and a push cannot be disabled that way.
 * Imports stay relative, not the package specifier: that export map points at `dist/`, which needs node_modules and a completed build. This file is reachable from a pre-install entry, where the package specifier dies with ERR_MODULE_NOT_FOUND.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { REPO } from "../project/project-identity.ts";
import { gh, lookup, lookupRequiredContexts, lookupCheckRuns, checkReasons } from "../pulls/merge-guard.ts";
import { rows } from "../plugins/rows.ts";

export const EXIT = { TESTED: 0, NOT_TESTED: 1, CANNOT_TELL: 2 };

function main() {
  const KNOWN_FLAGS = ["--sha"];
  refuseUnknownFlags(KNOWN_FLAGS, { entry: import.meta.url, command: "node packages/agent-org/src/ci/workflow-run-liveness.ts" });
  const sha = flagValue(process.argv, "sha") ?? process.env.GITHUB_SHA;
  if (!sha) {
    printUsage();
    process.exit(EXIT.CANNOT_TELL);
  }

  const verdict = commitLiveness(facts(sha));
  reportVerdict(verdict, sha);
  process.exit(verdict.code);
}

function printUsage() {
  console.error("Usage: node packages/agent-org/src/ci/workflow-run-liveness.ts --sha=<commit>\n"
    + "Answers whether the pull request that produced this commit was actually tested before it reached\n"
    + "main, by reading its check RUNS rather than `mergeStateStatus`. Defaults to $GITHUB_SHA.");
}

function reportVerdict(verdict: ReturnType<typeof commitLiveness>, sha: string) {
  const short = sha.slice(0, 10);
  if (verdict.code === EXIT.TESTED) {
    console.log(`${short} (#${verdict.pr}) is tested: every required context present and concluded before `
      + "it reached main.");
  } else {
    console.error(`${verdict.code === EXIT.NOT_TESTED ? "NOT TESTED" : "CANNOT TELL"} — ${short}:\n`
      + verdict.reasons.map((r) => `- ${r}`).join("\n"));
  }
}

/**
 * Reads the check runs of the pull request's own head, not the merge commit: `ci.yml` runs only on `pull_request` and `merge_group`, by design ("a check that runs after a merge cannot stop it"), so looking up `sha` would report NOT TESTED for every commit that reaches main through the intended flow.
 * Check runs are read rather than `mergeStateStatus`, which reports CLEAN for a pull request nothing has tested.
 * @param sha the commit on main being checked
 */
function facts(sha: string) {
  const pulls = lookupAssociatedPulls(sha);
  const required = lookupRequiredContexts();
  const runs = pulls && pulls.length > 0 ? lookupCheckRuns(latestPull(pulls).headRefOid) : null;
  return { sha, pulls, required, runs };
}

/**
 * A commit CAN be attributed to more than one pull request (a revert re-lands an earlier PR's diff, for
 * one) -- the most recently OPENED one is the one that actually produced this specific push, so it is the
 * one whose checks matter.
 * @param pulls the pull requests GitHub associates with the commit
 */
function latestPull(pulls: { number: number; headRefOid: string; }[]) {
  return pulls.reduce((latest, candidate) => (candidate.number > latest.number ? candidate : latest));
}

/**
 * Every pull request GitHub associates with a commit, or `null` if the lookup failed.
 * @param sha the commit to look up
 */
function lookupAssociatedPulls(sha: string) {
  return lookup(() => rows().commitAssociatedPullsOf({ repo: REPO, sha, run: gh }));
}

/**
 * THE VERDICT is pure, so every state, including no pull request, is testable without a network.
 * A failed lookup is CANNOT TELL and never healthy, because a rate limit or a network failure must not read as nothing to see here.
 * `checkReasons` supplies the reasons; it reads `headRefOid` only to print a sha, so the merge commit's sha is passed and names the right commit.
 * @param given the commit and the three lookups it was built from
 * @param given.sha the commit on main
 * @param given.pulls the pull requests GitHub associates with it, or null when the lookup failed
 * @param given.required the required status contexts of main, or null when they could not be read
 * @param given.runs the check runs of the latest pull request's head, or null when they could not be read
 */
export function commitLiveness({ sha, pulls, required, runs }: {
        sha: string;
        pulls: { number: number; headRefOid: string; }[] | null;
        required: string[] | null;
        runs: { name: string; status: string; conclusion: string | null; completedAt: string | null; }[] | null;
    }): { code: number; reasons: string[]; pr: number | null; } {
  if (pulls === null) return cannotReadPulls(sha);
  if (pulls.length === 0) return noPullRequest(sha);
  const pr = latestPull(pulls);
  if (required === null || runs === null) return unreadableChecks({ sha, pr: pr.number, requiredUnread: required === null, runsUnread: runs === null });
  return verdictFromChecks({ sha, pr: pr.number, required, runs });
}

function verdictFromChecks({ sha, pr, required, runs }: {
  sha: string; pr: number; required: string[]; runs: NonNullable<Parameters<typeof commitLiveness>[0]["runs"]>;
}): ReturnType<typeof commitLiveness> {
  const reasons = checkReasons({ headRefOid: sha }, required, runs).map((reason) => `${reason} (pull request #${pr})`);
  return { code: reasons.length > 0 ? EXIT.NOT_TESTED : EXIT.TESTED, pr, reasons };
}

function cannotReadPulls(sha: string): ReturnType<typeof commitLiveness> {
  const short = sha.slice(0, 10);
  return { code: EXIT.CANNOT_TELL, pr: null,
    reasons: [`CANNOT SAY whether ${short} was tested: could not read which pull request produced it.\n`
      + "  This is INCONCLUSIVE, not clear. Re-run with a network and a `gh` credential."] };
}

function noPullRequest(sha: string): ReturnType<typeof commitLiveness> {
  const short = sha.slice(0, 10);
  return { code: EXIT.NOT_TESTED, pr: null,
    reasons: [`${short} HAS NO ASSOCIATED PULL REQUEST -- it reached main outside the PR flow, so\n`
      + "  branch protection's required checks never had a PR to run against. This is the exact shape\n"
      + "  #118 was filed against: a commit landing on main with no CI having examined it."] };
}

function unreadableChecks({ sha, pr, requiredUnread, runsUnread }: {
  sha: string; pr: number; requiredUnread: boolean; runsUnread: boolean;
}): ReturnType<typeof commitLiveness> {
  const short = sha.slice(0, 10);
  const missing = [requiredUnread && "the required status checks for `main` (branch protection)",
    runsUnread && `the check runs for pull request #${pr}`].filter(Boolean);
  return { code: EXIT.CANNOT_TELL, pr,
    reasons: [`CANNOT SAY whether ${short} (#${pr}) was tested: could not read ${missing.join("; ")}.\n`
      + "  This is INCONCLUSIVE, not clear. Re-run with a network and a `gh` credential."] };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
