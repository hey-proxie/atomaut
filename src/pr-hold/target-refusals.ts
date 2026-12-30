/**
 * The two refusals a hold meets before anything is written: a `--until` target nobody is working (#4661), and a hold that would close a
 * cycle of waits (#1396). Each reads the target and its pull requests through the code host reads, and refuses only on a positive reading.
 */
import { closedRefsOf } from "../board-truth-audit/row-readings.ts";
import { holdCycleOf, holdCycleText, refKey } from "../holds/hold-cycle.ts";
import type { CycleParty } from "../holds/hold-cycle.types.ts";
import { MANUAL_WAIT_HOURS, parseWaits } from "../holds/wait-condition.ts";
import { holdTargetIdleReason } from "../pulls/pr-state/pr-hold-state.ts";
import type { PullRequestRef } from "../pulls/pr-state/pr-hold-state.types.ts";
import { declaredWaitsOf } from "../wait-condition/declared-waits.ts";
import { waitItemOf } from "../wait-condition/wait-item.ts";
import { mention, readPullRequest, readTargetFacts } from "./host-reads.ts";
import type { HeldPr } from "./host-reads.types.ts";
import type { CycleRefusal, TargetWithKey } from "./target-refusals.types.ts";

/**
 * A HOLD THAT WAITS FOR A ROW NOBODY IS WORKING NEVER ENDS, SO THE TAKE REFUSES IT (#4661, class `hold-on-idle-row`, chairman). `--until=closed #N` where #N is
 * open, has no claim and has no open pull request closing it is refused, naming the way out. The reading is `holdTargetIdleReason`'s; this only fetches the facts.
 * A target somebody IS working is then checked for a CYCLE (`holdCycleRefusal`, #1396).
 *
 * ABSENCE IS NOT PROOF, so only a POSITIVE reading refuses. A target that cannot be read (a pull request number, a repository this token cannot see, a failed
 * call) leaves the hold taken as it always was, with a note on stderr, and the gate's detector (`idleHoldIncident`) is what catches it later. Refusing on
 * a failed lookup would make every network error a refused hold. Runs BEFORE the first write for the reason `untilOf` does: a refusal after the label was taken
 * would leave a hold nobody can read.
 * A bare `#n` in `--until` names the held pull request's own repository, so it is resolved the same way here.
 * @param pr the held pull request
 * @param until the validated `--until` value, or `null` when none was given
 * @returns the refusal text, or `null` to go on
 */
export function idleTargetRefusal(pr: HeldPr, until: string | null): string | null {
  const [parsed] = until === null ? [] : parseWaits(`Waiting-for: ${until}`);
  if (parsed?.state !== "closed") return null;
  const repository = parsed.repo ?? pr.repo;
  const target = { number: parsed.number, repo: repository, key: `${repository}#${parsed.number}` };
  const facts = readTargetOrNote(target);
  if (facts === null) return null;
  const reason = holdTargetIdleReason({ wait: { ...parsed, repo: repository, key: target.key }, fact: facts.fact }, { openPullRequests: facts.openPullRequests });
  if (reason !== null) return idleRefusalText(pr, until, reason);
  return holdCycleRefusal({ pr, until, target, facts });
}

function readTargetOrNote(target: TargetWithKey) {
  const facts = readTargetFacts(target);
  if (facts === null) {
    process.stderr.write(`NOTE: could not read ${target.key}, so whether anybody is working it was not checked; the hold is taken as asked.\n`);
  }
  return facts;
}

function idleRefusalText(pr: HeldPr, until: string | null, reason: string): string {
  return `REFUSING --until=${JSON.stringify(until)}: ${reason}. Nothing was written. Merge ${mention(pr)} and let the row rebase when it lands (a row that lands `
    + `after you has nothing to wait for), or take the hold with \`--until=manual\`, which is counted and expires after ${MANUAL_WAIT_HOURS} hours.`;
}

/**
 * A HOLD THAT CLOSES A CYCLE IS REFUSED (#1396, chairman class 1). The target is open and somebody is working it, so the idle rule passed, but the held pull request
 * waits on it and the target, or the open pull request that closes it, waits back: `merged <held>`, or `closed <row>` on a row the held pull request closes. Neither
 * can move, and no tick names it (agent-org#1365 and #1378 sat about 2 h, 2026-10-13). The reading is `holdCycleOf`'s; this reads the parties.
 *
 * THE SAME DISCIPLINE AS `idleTargetRefusal`: only a positive reading refuses, and an edge that cannot be read is absent, with a NOTE, so the hold is taken as asked.
 * The held pull request's key needs no read; its body (for the rows it closes) and each closing pull request's body and comments are read here.
 * @param hold the hold being judged
 * @param hold.pr the held pull request
 * @param hold.until the hold's `--until` value
 * @param hold.target the hold's target, as the cycle reading reads it
 * @param hold.target.number the target's number
 * @param hold.target.repo the target's repository
 * @param hold.target.key the target's reference key, as refusals name it
 * @param hold.facts what `readTargetFacts` read
 * @param hold.facts.row the row
 * @param hold.facts.openPullRequests the list of PullRequestRef
 * @returns the refusal text, or `null` to go on
 */
function holdCycleRefusal(hold: CycleRefusal): string | null {
  const held = heldPartyOf(hold.pr);
  const targetParty: CycleParty = { key: refKey(null, hold.target.number, hold.target.repo), home: hold.target.repo,
    waits: declaredWaitsOf(waitItemOf({ ...hold.facts.row, number: hold.target.number }, "row")).waits, closes: [] };
  const closing = closingPartiesOf(hold.facts.openPullRequests, hold.target.key);
  const cycle = holdCycleOf(held, targetParty, closing);
  if (cycle === null) return null;
  return `REFUSING --until=${JSON.stringify(hold.until)}: the hold would close a cycle, ${holdCycleText(cycle)}: each waits on the next, so none can move. Nothing was written. `
    + `Route it to orchestrator, which decides which of the two holds waits on nothing. \`--until=manual\` is counted and expires after ${MANUAL_WAIT_HOURS} hours.`;
}

function heldPartyOf(pr: HeldPr): CycleParty {
  const heldRaw = readPullRequest(pr.repo, pr.number, "body");
  if (heldRaw === null) process.stderr.write(`NOTE: could not read ${mention(pr)}'s body, so the rows it closes were not checked for a cycle; the hold is taken as asked.\n`);
  return { key: refKey(null, pr.number, pr.repo), home: pr.repo, waits: [],
    closes: heldRaw === null ? [] : closedRefsOf(String(heldRaw.body ?? "")).map((ref) => refKey(ref.repo, ref.number, pr.repo)) };
}

function closingPartiesOf(openPullRequests: PullRequestRef[], targetKey: string): CycleParty[] {
  const closing: CycleParty[] = [];
  for (const ref of openPullRequests) {
    const party = closingPartyOf(ref, targetKey);
    if (party !== null) closing.push(party);
  }
  return closing;
}

function closingPartyOf(ref: PullRequestRef, targetKey: string): CycleParty | null {
  const raw = readPullRequest(ref.repo, ref.number, "body,comments");
  if (raw === null) {
    process.stderr.write(`NOTE: could not read ${refKey(null, ref.number, ref.repo)}, a pull request that closes ${targetKey}, so whether it waits on the held pull request was not checked.\n`);
    return null;
  }
  return { key: refKey(null, ref.number, ref.repo), home: ref.repo, waits: declaredWaitsOf(waitItemOf({ ...raw, number: ref.number }, "pr")).waits, closes: [] };
}
