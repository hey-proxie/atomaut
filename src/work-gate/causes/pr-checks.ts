import { anyChecksRed, mergeCandidates } from "../pr-state.ts";
import { defaultRun } from "../reads/read-memo-and-exit.ts";
import { rows } from "../../plugins/rows.ts";

/**
 * Paid only on a red tick, so a healthy queue pays neither this nor the base-tip read: it makes no call at all when nothing is red.
 * @param prs the open pull requests
 * @param run runs `gh` with the given arguments and returns its output
 */
export function baseTipWhenRed(prs: any[], run: (args: string[]) => string = defaultRun): { sha: string; date: string; } | null {
  return anyChecksRed(prs) ? readBaseTip(run) : null;
}

/** What `readRequiredContexts` found: the contexts, or `null` and the report of why neither source gave any. */
export type RequiredContexts = import("../../plugins/contracts/code-host-rows.ts").RequiredContexts;

/**
 * The checks that can actually block a merge, or `null` when that could not be read. `main` requires one aggregator check, and every other job can be red without holding a pull request, so only the checks it needs count.
 * A refused or malformed read returns `null`, and the caller then counts every red check as before: a wasted turn is the failure this guards against, and a red pull request nobody is told about is the failure it must not introduce.
 * @param run runs `gh` with the given arguments and returns its output
 * @param log where a failed read is announced, on stderr by default, so failing open is not mistaken for never having worked
 */
export function requiredCheckNames(run: (args: string[]) => string = defaultRun, log: (line: string) => void = (line) => process.stderr.write(line)): string[] | null {
  const read = readRequiredContexts(run);
  if (read.contexts === null) log(cannotReadRequiredChecks(read.diagnosis));
  return read.contexts;
}

/**
 * THE ONE READER OF "WHICH CHECKS CAN BLOCK A MERGE ON `main`", shared by this gate's `requiredCheckNames` and `queue-table.ts`'s `requiredContexts`. It is the code host's: rulesets first, classic branch
 * protection only when they give nothing (`plugins/github/rows/pulls/gate-pull-reads.ts`). Neither -> `null`, which is still UNKNOWN and still fails open at every caller -- never `[]`, which would read as "nothing blocks".
 *
 * `repo` is `owner/name`, or gh's own `{owner}/{repo}` placeholder (the gate's default). Never throws: a refusal, or a code host that cannot be asked, becomes part of `diagnosis`.
 * @param run runs `gh` with the given arguments and returns its output
 * @param repo the repository as `owner/name`, or gh's `{owner}/{repo}` placeholder
 */
export function readRequiredContexts(run: (args: string[]) => string, repo = "{owner}/{repo}"): RequiredContexts {
  try {
    return rows().readRequiredContexts({ run, repo });
  } catch (error) {
    return { contexts: null, diagnosis: `the code host could not be asked (${String((error as Error)?.message ?? error).split("\n")[0]}).` };
  }
}

/**
 * The one report, whatever went wrong, ending in what the gate does about it. It names the fallback because a bare "could not read" would look like an outage: nothing is missed, only the saving is.
 * @param diagnosis why the read failed, in a few words
 */
function cannotReadRequiredChecks(diagnosis: string) {
  return `CANNOT READ the required checks: ${diagnosis} `
    + "Falling back to EVERY check on the head (pre-#1750 behaviour): no red pull request is missed, "
    + "but the wasted prompts #1750 was filed to stop are still being sent.\n";
}

/** A commit id, abbreviated or whole. An empty or non-hex `sha` would render as a blank tip in the prompt. */
const HEX_SHA = /^[0-9a-f]{7,40}$/i;

/**
 * `main`'s tip commit and its committer date, or `null`.
 *
 * This is a fact for a prompt and never a predicate: `null` (refused, malformed, no date) makes the prompt say "not read" and changes nothing about whether or to whom the order is sent. The committer date is a reading of when `main` last changed, not the instant of the push: a rebased commit keeps an older date, so the prompt quotes the date and lets a reader `git log`.
 * @param run runs `gh` with the given arguments and returns its output
 * @param log where a refusal is announced, on stderr by default, because a read that fails silently is indistinguishable from one that never ran
 */
export function readBaseTip(run: (args: string[]) => string = defaultRun, log: (line: string) => void = (line) => process.stderr.write(line)): { sha: string; date: string; } | null {
  const tip = mainTipOrNull(run, log);
  return HEX_SHA.test(String(tip?.sha)) && Number.isFinite(Date.parse(String(tip?.date))) ? tip as { sha: string; date: string; } : null;
}

function mainTipOrNull(run: (args: string[]) => string, log: (line: string) => void) {
  try {
    return rows().mainTipOf({ run });
  } catch (error) {
    announceRefusedTipRead(error, log);
    return null;
  }
}

function announceRefusedTipRead(error: unknown, log: (line: string) => void): void {
  const why = String((error as any)?.message ?? error).split("\n")[0].trim();
  log(`CANNOT READ main's tip: the read of the repository's main commit was REFUSED (${why}). `
    + "pr-checks-failing prompts will call `has main moved` UNKNOWN; no order is withheld for it.\n");
}

/**
 * PURE. Which open pull requests look like they should be merging already: not a draft, not held, and settled green on every check that can actually block them.
 * The merge-queue question is asked only once a PR already looks green, unheld and unqueued, so this answers from the list the gate already holds.
 * `armabilityOf` is the hold predicate: `arm-pr.ts` and `auto-arm-sweep.ts` refuse a held PR with the same function, and a copy here would report a deliberately held pull request as stranded.
 * Only required checks count: a PR green on `gate` merges whatever else is red, and counting every check would silence this for any PR carrying a red `sweep`.
 * @param prs the open pull requests the gate holds
 * @param required the checks that can block a merge, or `null` when they could not be read
 * @returns PR numbers, ascending
 */
export function shouldBeMerging(prs: any[], required: string[] | null = null): number[] {
  return mergeCandidates(prs, required).map((pr) => Number(pr.number)).sort((a, b) => a - b);
}
