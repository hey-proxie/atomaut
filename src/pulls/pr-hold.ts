// @ts-check
/**
 * TAKE OR RELEASE A HOLD ON A PULL REQUEST — the record `merge-guard` reads (#266).
 *
 *   pnpm run pr:hold <n> --session=<name>       # take it; prints who held it before
 *   pnpm run pr:release <n> --session=<name>    # give it back
 *   pnpm run pr:hold <n>                        # no --session: REPORTS who holds it, writes nothing
 *   pnpm run pr:hold <n> --session=<name> --until="closed #2867"
 *                                                 # take it AND say what it waits for: closed|merged <ref>,
 *                                                 # labelled|unlabelled <label> <ref>, or `manual` (#2996)
 *   pnpm run pr:hold <n> --repo-key=agent-org --session=<name> --until="merged a11ign/agent-org#148"
 *   pnpm run pr:hold a11ign/agent-org#<n> --session=<name>
 *                                                 # a pull request of ANOTHER repository the project declares (#3479): the key
 *                                                 # `.agent-org/project.json`'s `code` gives it, or `owner/repo#n`. Absent is the first
 *                                                 # repository, so every call without it is what it always was. A key the project does
 *                                                 # not declare is REFUSED, naming the declared ones, and nothing is written.
 *   `--until="closed #N"` is REFUSED while #N is open, has no `in-progress` or `session:` label and no open pull request closes it (#4661):
 *                                                 # nobody is working it, so the condition cannot come true. `manual` is the way out.
 *
 * **THERE IS NO `pr-release.mjs`.** `pr:release` is this file with `--release` (see `package.json`), and
 * the two being named as a pair everywhere else makes a sibling script the natural thing to go looking
 * for — `dispatcher` did, and got a module-not-found. One command because the two operations share the
 * lookup, the holder parsing and the refusals; splitting them would be two spellings of one fact.
 *
 * ## Why this is a command rather than a remembered `gh pr edit --add-label`
 *
 * #197's finding was not that people are careless, it was that **a claim depending on somebody
 * remembering to record it does not get recorded**: `row-claim.ts` only wrote the label when a worker
 * ran `claim`, so a row named in a dispatch message carried no label at all and three double-dispatches
 * followed. A hold that costs a hand-typed `gh` invocation with a label name spelled from memory is a
 * sentence with extra steps — it will be skipped exactly when things are busy, which is when it matters.
 *
 * ## It PRINTS THE PREVIOUS HOLDER rather than silently succeeding
 *
 * Adding a label is idempotent, so taking a PR somebody else holds succeeds and looks identical to
 * taking a free one. That is the shape this repo pays for most — an operation whose success says nothing
 * about what it did. So this reports the prior state, and taking a PR held by someone else REFUSES
 * unless `--steal` is passed, which prints the name of who is being displaced.
 *
 * ## `session:*`, the same vocabulary rows use
 *
 * Deliberately not GitHub's PR assignees: `session:<name>` already marks a ROW as held and
 * `merge-guard` already parses it, so a PR hold reads through the same field with the same code. Two
 * spellings of one fact is the shape half this repo's defects share.
 *
 * ## Exit codes (#1481)
 *
 *   0  DONE -- the hold was taken or released as asked, or (no --session) reported
 *   1  REFUSED -- somebody else holds it and --steal was not passed, or `--until=closed #N` names a row that is open, unclaimed
 *      and has no open pull request (#4661); nothing was written. An unexpected failure BEFORE any label is written also
 *      exits 1, Node's own, with nothing written.
 *   2  CANNOT_ASK -- usage, a repository the project does not declare, a lookup that could not be answered, or a write whose
 *      read-back disagreed; each message names the state it found
 *   3  DISPLACED_NOT_HELD -- a --steal REMOVED another session's hold, and a later label write then failed,
 *      so this session's hold was not added. The message names every label that came off. Measured on
 *      #1481 at `8244cf0f`: that failure escaped as an uncaught throw and Node exited 1, "nothing done",
 *      after `hold:dispatcher` had already been removed.
 */

import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { EXIT, pullRequestOf, refuseAndExit, untilOf } from "../pr-hold/command-line.ts";
import { mention, prLabels } from "../pr-hold/host-reads.ts";
import type { HeldPr } from "../pr-hold/host-reads.types.ts";
import { releaseHold } from "../pr-hold/release-hold.ts";
import { takeHold } from "../pr-hold/take-hold.ts";
import { idleTargetRefusal } from "../pr-hold/target-refusals.ts";
import type { UntilFlag } from "./pr-hold.types.ts";
import { HOLD_PREFIX, holdersOf } from "./pr-state/pr-hold-state.ts";

export { holdRepository } from "../pr-hold/command-line.ts";
export { prLabels } from "../pr-hold/host-reads.ts";

const KNOWN_FLAGS = ["--session=", "--release", "--steal", "--until=", "--repo-key="];

/**
 * Reads the holders with `holdersOf`, never `claimStatus(...).sessions`: the two read different label prefixes, so the row reading would report every PR its author labelled as held.
 */
export function main() {
  refuseUnknownFlags(KNOWN_FLAGS, { entry: new URL("../commands/pulls/pr-hold-cli.ts", import.meta.url).href, command: "pnpm run pr:hold" });
  const pr = pullRequestOf(process.argv);
  const until = untilOf(process.argv);
  refuseBeforeWriting(pr, until);
  process.exit(holdCommandCode(pr, until));
}

function refuseBeforeWriting(pr: HeldPr, until: UntilFlag): void {
  if (until.error) {
    refuseAndExit(`${until.error}\n`, EXIT.CANNOT_ASK);
  }
  const releasing = process.argv.includes("--release");
  const refusal = !releasing && flagValue(process.argv, "session") ? idleTargetRefusal(pr, until.value) : null;
  if (refusal) {
    refuseAndExit(`${refusal}\n`, EXIT.REFUSED);
  }
}

function holdCommandCode(pr: HeldPr, until: UntilFlag): number {
  const holders = holdersNow(pr);
  const session = flagValue(process.argv, "session");
  if (!session) {
    process.stdout.write(holderReport(pr, holders));
    return EXIT.DONE;
  }
  return process.argv.includes("--release")
    ? releaseHold(pr, session, holders)
    : takeHold({ pr, session, holders, steal: process.argv.includes("--steal"), until: until.value });
}

function holdersNow(pr: HeldPr): string[] {
  const labels = prLabels(pr.number, pr.repo);
  if (labels === null) {
    refuseAndExit(`CANNOT SAY who holds ${mention(pr)}: could not read its labels. This is `
      + "INCONCLUSIVE, not 'nobody holds it' -- refusing rather than handing out a hold on a failed "
      + "lookup.\n", EXIT.CANNOT_ASK);
  }
  return holdersOf(labels).map((label) => label.slice(HOLD_PREFIX.length));
}

function holderReport(pr: HeldPr, holders: string[]): string {
  return holders.length === 0
    ? `${mention(pr)} is UNHELD.\n`
    : `${mention(pr)} is held by ${holders.join(", ")}.\n`;
}
