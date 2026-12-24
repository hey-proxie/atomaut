/**
 * The wording of a red `main`'s order: the paragraphs its prompt is built from, each named for what it tells the fixer. The order's text is decided in `trunk-red.ts`; the words are here.
 */
import { READY_LABEL } from "../claims/claim-labels.ts";
import { LANE_PREFIX } from "../project/project-vocabulary.ts";

/**
 * THE LEG, NAMED. The run and `gate` read `success`, so the fixer reading the run page sees green and would stop: the order says
 * where the red is and why nothing blocked.
 * @param leg the job name of the red leg
 */
export const legParagraph = (leg: string) => `THE RED IS THE \`${leg}\` LEG, NOT \`own\`, AND \`gate\` READ GREEN. That leg is \`continue-on-error\`, so the run and the required check say `
  + `\`success\` while it fails and nothing blocked. Its tests read what is outside the repository (the core's workflows and baselines, the tool at its `
  + "newest tag), so it goes red when no commit of this repository changed. Read that job's log, not `gate`'s.\n";

export const NIGHTLY_PARAGRAPH = "THIS IS THE SCHEDULED (NIGHTLY) RUN, NOT A MERGE: it has no commit of its own, so it reads red because something it reads moved "
  + "(the tool at its newest tag, the registry, a pinned core). The commit above is only the newest on `main`; it is not the cause until you have shown it is.\n";

/** What a repository with no parent re-check can say (decision 1 of the header): never that a merge is to blame. */
export const NO_RECHECK_PARAGRAPH = "NO PARENT RE-CHECK RUNS FOR THIS REPOSITORY, so this cannot say whether the merge is the cause. Its `gate` "
  + "tests the tool against the project at `main`, which moves on its own: the failure may be the project's change and not this merge's. "
  + "Treat it as nobody's until you have read the run and shown otherwise.";

export const RULING_PARAGRAPH = "THE RULING (chairman, 2026-09-24): the org always fixes forward. Nothing reverts a merge, no CI job "
  + "and no session -- not a `revert/` branch, not `git revert`, not \"revert as a fallback after N minutes\". "
  + "#2341 would have removed a correct doc for a two-entry map miss in a test, and the fix was smaller "
  + "than the re-land.\n";

/**
 * What makes the fix findable by `readFixRow` (`messaging/sources/readers.ts`), which lists open items labelled `incident` and matches an `Incident: <key>` body
 * line. Without this sentence the fix is invisible and the chairman's message says nobody has picked the incident up while a pull request is open.
 */
const FIX_MARKER = "Mark it so the chairman's messages can find it: label it `incident` (`gh label create incident` first if `gh` says it does not exist) "
  + "and put the line `Incident: incident:trunk-red` on a line of its own in its body.";

export const OWN_INSTRUCTIONS = "SO: read the failing test, find the smallest change that makes it true, and open THAT as a pull "
  + "request now, naming this merge in it. " + FIX_MARKER + " Other pull requests KEEP MERGING while you do (a red main "
  + "already stops the ones that touch the break, and `trunkGate` still refuses a merge that silently "
  + "undoes work); the fix goes first because this order outranks every other, not because the queue stops.\n"
  + "If you cannot tell what to fix, say so on the merged pull request and route it -- but say it there, "
  + "do not hold this order in silence. It is offered again every twenty minutes until `main` is green.";

/** For the receiver that is not an engineer: it files the work, and the gate's own `ready-row-unclaimed` order carries it to one who can claim. */
export const ROUTED_INSTRUCTIONS = "SO, AND YOU ARE NOT ASKED TO FIX IT YOURSELF: read the run, then FILE ONE "
  + `\`${READY_LABEL}\`, \`${LANE_PREFIX}any\` row (\`pnpm run row-file\`; `
  + "rows for this repository are tracked in the primary's tracker) naming the run above, the failing job and this sha, with the failing file "
  + "as its Region and the fix-forward as its done-when. " + FIX_MARKER + " An engineer claims it from the gate's `ready-row-unclaimed` order. If a row for "
  + "this red is already open, say so on it and stop. Other pull requests KEEP MERGING meanwhile. "
  + "It is offered again every twenty minutes until `main` is green.";

export const OWN_ATTRIBUTION = "THE RE-CHECK SAYS THIS MERGE'S OWN: the parent does not fail this now (or fails only tests this merge "
  + "did not, or only the silent-undo guard failed, which asks about this merge's own two parents) -- so the "
  + "failure arrived with it.";

export function inheritedAttribution(shared: string[]): string {
  return "THE RE-CHECK SAYS INHERITED: the parent fails the SAME test now "
    + `(${shared.map((n) => `\`${n}\``).join("; ")}), on a tree this merge did not touch -- so nothing `
    + "about it is this merge's own. It is the world's or an earlier merge's, and it still has to be fixed.";
}

export const UNKNOWN_ATTRIBUTION = "THE RE-CHECK COULD NOT SAY whether it is this merge's own (it did not run, or could not name the tests on "
  + "one side). Treat it as this merge's until you have read the run and shown otherwise.";
