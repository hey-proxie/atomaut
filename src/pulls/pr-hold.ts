#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: take or release a hold on a pull request, the record merge-guard reads before treating it as free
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
 * for — `dispatcher` did, and got a module-not-found. One file because the two operations share the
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
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { REARM_LABEL, HOLD_PREFIX, holdersOf } from "./pr-hold-state.ts";
import { rows } from "../plugins/rows.ts";
import { WAIT_MARKER } from "../holds/wait-condition.ts";
import { aimedFlags, hostRun, mention, prLabels, readAutoMerge } from "../pr-hold/host-reads.ts";
import { disarmAutoMerge, rearmAfterRelease, writeRawLabel } from "../pr-hold/auto-merge-steps.ts";
import type { HeldPr } from "../pr-hold/host-reads.ts";
import { idleTargetRefusal } from "../pr-hold/target-refusals.ts";
import { EXIT, pullRequestOf, refuseAndExit, untilOf } from "../pr-hold/command-line.ts";

export type { HeldPr } from "../pr-hold/host-reads.ts";
export { prLabels } from "../pr-hold/host-reads.ts";
export { holdRepository } from "../pr-hold/command-line.ts";

const KNOWN_FLAGS = ["--session=", "--release", "--steal", "--until=", "--repo-key="];

/**
 * Reads the holders with `holdersOf`, never `claimStatus(...).sessions`: the two read different label prefixes, so the row reading would report every PR its author labelled as held.
 */
export function main() {
  refuseUnknownFlags(KNOWN_FLAGS, { entry: import.meta.url, command: "pnpm run pr:hold" });
  const pr = pullRequestOf(process.argv);
  const until = untilOf(process.argv);
  refuseBeforeWriting(pr, until);
  process.exit(holdCommandCode(pr, until));
}

function refuseBeforeWriting(pr: HeldPr, until: { value: string | null; error?: string; }): void {
  if (until.error) {
    refuseAndExit(`${until.error}\n`, EXIT.CANNOT_ASK);
  }
  const releasing = process.argv.includes("--release");
  const refusal = flagValue(process.argv, "session") && !releasing ? idleTargetRefusal(pr, until.value) : null;
  if (refusal) {
    refuseAndExit(`${refusal}\n`, EXIT.REFUSED);
  }
}

function holdCommandCode(pr: HeldPr, until: { value: string | null; }): number {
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

/**
 * Give back a hold you own. Releasing one you do NOT own writes nothing and says so — `--remove-label`
 * is idempotent in the same direction `--add-label` is, so quietly succeeding here would be the same
 * false success `--steal` exists to prevent, pointed the other way.
 * The hold label comes off first: a PR left armed and still labelled is the dangerous half, since merge-guard refuses it while auto-merge merges it.
 *
 * @param pr the held pull request
 * @param session the session that releases its hold
 * @param holders the sessions that hold the PR
 * @returns the exit code
 */
function releaseHold(pr: HeldPr, session: string, holders: string[]): number {
  if (!holders.includes(session)) {
    return reportNotHeld(pr, session, holders);
  }
  writeLabel(pr, session, "remove");
  process.stdout.write(`${mention(pr)}: ${session} released it.\n`);
  return rearmIfMarked(pr);
}

function reportNotHeld(pr: HeldPr, session: string, holders: string[]): number {
  process.stdout.write(`${mention(pr)} was not held by ${session}`
    + `${holders.length > 0 ? ` (it is held by ${holders.join(", ")})` : ""} — nothing released.\n`);
  return EXIT.DONE;
}

function rearmIfMarked(pr: HeldPr): number {
  const labels = prLabels(pr.number, pr.repo);
  if (labels === null) {
    process.stderr.write(unreadAfterReleaseText(pr));
    return EXIT.CANNOT_ASK;
  }
  if (!labels.includes(REARM_LABEL)) {
    process.stdout.write(unmarkedAfterReleaseText(pr));
    return EXIT.DONE;
  }
  return rearmAfterRelease(pr);
}

function unreadAfterReleaseText(pr: HeldPr): string {
  return `${mention(pr)}: RELEASED, but its labels could not be read back, so whether the `
    + `hold disarmed it is unknown. Check for \`${REARM_LABEL}\` and re-arm by hand if it is there.\n`;
}

function unmarkedAfterReleaseText(pr: HeldPr): string {
  return `${mention(pr)}: not re-armed — it carried no \`${REARM_LABEL}\`, so it was `
    + "already unarmed when the hold was taken and putting auto-merge on it now would arm something "
    + "nobody armed.\n";
}

/**
 * #3862: A SESSION'S FIRST HOLD ADDS A LABEL THE REPOSITORY DOES NOT HAVE YET. `gh pr edit --add-label` refuses
 * one (`'hold:worker-x' not found`), so the take died with a Node stack and every new session created its label by
 * hand. Create it, with the description the hand-made ones carry, and add it ONCE MORE; any other failure, and a
 * failed create, is rethrown as it always was. The one retry is deliberate: a second `not found` is a fault, not a
 * label still to be made.
 *
 * @param pr the held pull request
 * @param session the session whose hold label is written
 * @param how `add` puts the label on, `remove` takes it off
 */
function writeLabel(pr: HeldPr, session: string, how: "add" | "remove") {
  rows().editHeldPullLabel({ repo: pr.repo, number: pr.number, label: `${HOLD_PREFIX}${session}`, how, createdWith: `This PR is HELD by ${session} and must not merge.`, run: hostRun() });
}

/**
 * Take the hold, displacing anyone else who has it — and then PROVE the PR says so.
 *
 * DISPLACE FIRST, THEN TAKE, so a half-failed write leaves the PR UNHELD rather than doubly held. Unheld
 * is visible and recoverable; two holders is the state that had `merge-guard` refusing the very session
 * that had just been told it succeeded.
 * Read before the disarm, since afterwards armed and unarmed look the same; that read decides what the release puts back, not whether to disarm.
 *
 * @param take the hold's inputs
 * @param take.pr the pull request to hold
 * @param take.session the session taking the hold
 * @param take.holders the sessions that already hold it
 * @param take.steal whether `--steal` was passed
 * @param take.until what the hold waits for (#2996), `null` for no stated reason
 * @returns the exit code
 */
function takeHold(take: Take): number {
  const { pr, session, holders, steal } = take;
  const decision = holdDecision({ holders, session, steal });
  process.stdout.write(`${mention(pr)}: ${decision.message}\n`);
  if (!decision.act) return decision.code;
  return writeHold(take, decision.displaces) ?? disarmUnderHold(take, decision.displaces);
}

type Take = { pr: HeldPr; session: string; holders: string[]; steal: boolean; until: string | null };

/**
 * The labels and the reason's marker, each proved to have landed.
 *
 * @param take the hold's inputs
 * @param take.pr the pull request to hold
 * @param take.session the session taking the hold
 * @param take.until what the hold waits for, or `null`
 * @param displaces the sessions whose holds are removed first
 * @returns the exit code of the write that failed, or `null` when the hold is on the PR
 */
function writeHold({ pr, session, until }: Take, displaces: string[]): number | null {
  const partial = displaceThenTake(pr, session, displaces);
  if (partial !== null) return refuseHold(partial, EXIT.DISPLACED_NOT_HELD);
  const landed = holdLanded(pr, session);
  if (landed !== null) return refuseHold(landed, EXIT.CANNOT_ASK);
  if (writeUntilMarker(pr, session, until)) return null;
  return refuseHold(`${mention(pr)}: HELD, but the hold's reason did not land as a comment, so the gate reads it as a hold with NO reason. `
    + "Post a `Waiting-for:` line on the PR by hand, or release and take it again.\n", EXIT.CANNOT_ASK);
}

function refuseHold(message: string, code: number): number {
  process.stderr.write(message);
  return code;
}

/**
 * Disarms the PR under a hold that is already written, and marks it so the release re-arms it.
 *
 * @param take the hold's inputs
 * @param take.pr the held pull request
 * @param take.session the session that holds it
 * @param displaces the sessions whose holds were removed
 * @returns the exit code
 */
function disarmUnderHold({ pr, session }: Take, displaces: string[]): number {
  const wasArmed = (readAutoMerge(pr)?.autoMergeRequest ?? null) !== null;
  const disarm = disarmAutoMerge(pr);
  if (wasArmed && disarm.disarmed && !markForRearm(pr)) {
    return refuseHold(`${mention(pr)}: HELD AND DISARMED, but could not mark it \`${REARM_LABEL}\`.\n`
      + "  `pnpm run pr:release` will therefore leave this PR UNARMED, and nothing on the PR will say so.\n"
      + `  Add the label by hand (\`gh pr edit ${pr.number} ${aimedFlags(pr)}--add-label ${REARM_LABEL}\`, creating it first `
      + "if it does not exist), or re-arm by hand after releasing.\n", EXIT.CANNOT_ASK);
  }
  if (!disarm.disarmed) return refuseHold(`${mention(pr)}: ${disarm.reason}\n`, EXIT.CANNOT_ASK);
  return announceHeld({ pr, session, displaces, wasArmed, reason: disarm.reason });
}

function announceHeld({ pr, session, displaces, wasArmed, reason }: { pr: HeldPr; session: string; displaces: string[]; wasArmed: boolean; reason: string }): number {
  process.stdout.write(`${mention(pr)} is now held by ${session}${displaces.length > 0
    ? `, and ${displaces.join(", ")} no longer holds it` : ""}. ${reason}`
    + `${wasArmed ? `, and it WAS armed — labelled \`${REARM_LABEL}\` so the release puts it back`
      : ", and it was not armed, so a release will leave it that way"}.\n`);
  return EXIT.DONE;
}

/**
 * #1481: THE DISPLACING WRITES, THEN THE TAKE -- and once a displacement has LANDED, a failure is REPORTED,
 * naming every label that came off, never thrown. Thrown, it escaped `main` and Node exited 1, which this
 * file's header defines as REFUSED, "nothing done", while another session's hold was already gone.
 *
 * A failure before any label came off is rethrown unchanged: nothing is known to have landed, so it stays
 * the exit it always was. The displace-first ORDER stays too -- see `takeHold`'s own header for why.
 *
 * @param pr the held pull request
 * @param session the session taking the hold
 * @param displaces the sessions whose holds are removed first
 * @returns the operator-facing message for a partial write, or `null` when every write succeeded
 */
function displaceThenTake(pr: HeldPr, session: string, displaces: string[]): string | null {
  const removed: string[] = [];
  try {
    takeAfterDisplacing({ pr, session, displaces, removed });
    return null;
  } catch (error) {
    if (removed.length === 0) throw error;
    return partialTakeText({ pr, session, removed, error });
  }
}

function takeAfterDisplacing({ pr, session, displaces, removed }: { pr: HeldPr; session: string; displaces: string[]; removed: string[]; }): void {
  for (const displaced of displaces) {
    writeLabel(pr, displaced, "remove");
    removed.push(`${HOLD_PREFIX}${displaced}`);
  }
  writeLabel(pr, session, "add");
}

function partialTakeText({ pr, session, removed, error }: { pr: HeldPr; session: string; removed: string[]; error: unknown; }): string {
  return `${mention(pr)}: DISPLACED BUT NOT HELD (exit ${EXIT.DISPLACED_NOT_HELD}) -- removed ${removed.join(", ")}; `
    + `the next label write failed, so ${HOLD_PREFIX}${session} was NOT added: `
    + `${(error as Error).message.trim()}\n`
    + `  Read ${mention(pr)}'s labels before acting, then take it again (\`pnpm run pr:hold ${pr.number} `
    + `${pr.key === "" ? "" : `--repo-key=${pr.key} `}--session=${session} --steal\`) or tell the displaced session its hold is gone.\n`;
}

/**
 * DID THE HOLD LABEL ACTUALLY LAND? `null` when it did, an operator-facing message when it did not.
 *
 * READ BACK, because taking a hold is two or more writes and either can half-succeed. `gh pr edit`
 * exiting 0 says the request was accepted, not that the PR now says what you think -- the same reason
 * `/health.code` is checked over HTTP rather than through the channel that performed the deploy.
 *
 * Extracted from `takeHold` when the re-arm marker gained the same read-back and pushed that function
 * over its complexity budget: two writes verified the same way is one step written twice, and the
 * extraction is what makes them look alike rather than a coincidence.
 *
 * @param pr the held pull request
 * @param session the session that should hold it
 */
function holdLanded(pr: HeldPr, session: string): string | null {
  const after = prLabels(pr.number, pr.repo);
  const nowHeld = after === null ? null : holdersOf(after).map((label) => label.slice(HOLD_PREFIX.length));
  if (nowHeld !== null && nowHeld.length === 1 && nowHeld[0] === session) return null;
  return `${mention(pr)}: THE WRITE DID NOT LAND AS INTENDED. Expected exactly `
    + `${HOLD_PREFIX}${session}; the PR now reads `
    + `${nowHeld === null ? "unreadable" : nowHeld.join(", ") || "no holder"}.\n`
    + "  Fix it by hand with `gh pr edit --add-label/--remove-label` before anyone acts on this PR.\n";
}

/**
 * RECORD WHY THE PR IS HELD, as a comment, because a label holds no text. THE MARKER IS WRITTEN FOR EVERY TAKE, with or without \`--until\`: the
 * newest marker is the hold's reason, so a hold taken with none must supersede an older hold's condition rather than inherit it. Read back, like
 * every write here.
 * @param pr the held pull request
 * @param session the session taking the hold
 * @param until what the hold waits for, or `null` when no condition was named
 * @returns whether the marker is on the PR
 */
function writeUntilMarker(pr: HeldPr, session: string, until: string | null): boolean {
  const body = [WAIT_MARKER, `Held by \`${session}\`.`,
    until === null ? "No condition was named, so nothing says when this hold ends." : `Waiting-for: ${until}`].join("\n");
  try {
    return postAndReadBack(pr, body);
  } catch {
    return false;
  }
}

function postAndReadBack(pr: HeldPr, body: string): boolean {
  const run = hostRun();
  rows().commentOnPull({ repo: pr.repo, number: pr.number, body, run });
  return rows().readPullComments({ repo: pr.repo, number: pr.number, run }).some((comment) => comment.body.trim() === body);
}

/**
 * PURE: what should taking a hold do, given who already holds it?
 *
 * Separated from the `gh` calls so every outcome is testable without a network — including the two that
 * cannot be produced on demand against a live API (a failed lookup, and a PR held by a third party).
 *
 * `displaces` IS THE WHOLE FIX FOR #268's FIRST REAL USE. `--steal` printed "STEALING from X" and then
 * only ADDED its own label, leaving both holders on the PR — so the thief was simultaneously a holder and
 * refused by `merge-guard`, and the refusal named somebody who no longer thought they held it. That is
 * this command's own argument turned on itself: `--steal` exists because `--add-label` is idempotent and
 * so says nothing about what happened, and the fix said nothing about what happened either.
 *
 * Found by `dispatcher` running it against the real PR within a minute of it being pushed, which no unit
 * test here could have done — these exercise the decision, and the defect was in the WRITE.
 *
 * @param given the hold's inputs
 * @param given.holders the sessions that already hold it
 * @param given.session the session taking the hold
 * @param given.steal whether `--steal` was passed
 */
export function holdDecision({ holders, session, steal }: { holders: string[]; session: string; steal: boolean; }): { act: boolean; code: number; message: string; displaces: string[]; } {
  const others = holders.filter((held) => held !== session);
  if (others.length === 0) {
    return holders.includes(session) ? ownHoldDecision(session) : unheldDecision();
  }
  if (!steal) {
    return refusedDecision(others);
  }
  return { act: true, code: EXIT.DONE, displaces: others,
    message: `STEALING from ${others.join(", ")} — say why to them` };
}

function ownHoldDecision(session: string): { act: boolean; code: number; message: string; displaces: string[]; } {
  return { act: false, code: EXIT.DONE, displaces: [], message: `you (${session}) already hold it — nothing to do` };
}

function unheldDecision(): { act: boolean; code: number; message: string; displaces: string[]; } {
  return { act: true, code: EXIT.DONE, displaces: [], message: "it was unheld" };
}

function refusedDecision(others: string[]): { act: boolean; code: number; message: string; displaces: string[]; } {
  return { act: false, code: EXIT.REFUSED, displaces: [],
    message: `REFUSING: ${others.join(", ")} holds it. Ask them `
    + "to release it, or pass --steal, which says so in the output rather than doing it quietly" };
}

/**
 * MARK THIS PR FOR RE-ARMING, AND PROVE THE MARK LANDED.
 *
 * `gh pr edit --add-label` exits non-zero for a label the repository does not have, so the write can fail
 * for a reason that has nothing to do with this PR -- and the label is the ONLY thing that carries the
 * decision from the hold to the release, which may be another session hours later. An unverified marker
 * is a re-arm that silently will not happen.
 *
 * Reads the labels back rather than trusting the edit's exit code, for the reason this file already
 * states about the hold label: `gh pr edit` exiting 0 says the request was accepted, not that the PR now
 * says what you think.
 *
 * A failed write is not the verdict either, so a throw is read back like any other result.
 *
 * @param pr the held pull request
 * @returns whether the PR now carries the marker
 */
function markForRearm(pr: HeldPr): boolean {
  if (!writeRearmLabel(pr)) return false;
  const after = prLabels(pr.number, pr.repo);
  return after !== null && after.includes(REARM_LABEL);
}

function writeRearmLabel(pr: HeldPr): boolean {
  try {
    writeRawLabel(pr, REARM_LABEL, "add");
    return true;
  } catch {
    return false;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
