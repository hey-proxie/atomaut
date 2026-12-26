/**
 * #645: A HOLD MEANT "CANNOT BE ARMED", AND THE ACTOR TO STOP WAS "MERGING-ONCE-ARMED".
 *
 * On 2026-09-09 a ruling changed an open PR's required shape at 09:05Z; `auto-arm` merged the
 * pre-correction commit at 09:16Z. Nothing was wrong with the PR — green, armed, mutation-checked,
 * correct against the instruction its author held. The remedy proposed was `pr:hold`, on the stated
 * ground that the queue already refuses a held PR.
 *
 * **Demonstrating that rather than citing it is what found the hole**, and there were three:
 *
 *   1. `auto-arm-sweep.ts` refuses to ARM a held PR — and was the only place that did.
 *   2. `auto-arm.yml`'s per-PR `arm` job gated on `draft == false && base.ref == 'main'` and nothing
 *      else, re-arming a held PR on its own next event.
 *   3. **Nothing disarmed.** `git grep "disable-auto"` over the tree was EMPTY, so an already-armed PR
 *      merged when its checks went green with no label consulted, by GitHub or by us.
 *
 * A hold taken at 09:05 on a PR armed at 09:00 changed a label and nothing else.
 *
 * ## What these tests hold to
 *
 * The three states a hold can be in are DIFFERENT and must not print the same word: **not held**,
 * **held and disarmed**, and **labelled but still armed** — the last being the most dangerous, because
 * it LOOKS held while merging on green.
 *
 * ## ASSERTING ON WIRING IS NOT ASSERTING ON BEHAVIOUR
 *
 * The first version of these tests checked that the workflow CALLS `arm-pr.ts` and that `arm-pr.ts`
 * MENTIONS the shared predicate. Both true, both passing, and `npm run mutate` reported
 * `THE GUARD DID NOT BITE` when the hold check inside that script was disabled — **the wiring was intact
 * and the predicate did nothing.**
 *
 * It is the same family as an empty positive control, and as a pin asserting the wrong half: in each,
 * the test observes something ADJACENT to the property and the adjacency holds while the property fails.
 * Found twice in one session in this author's own work — once here, once on #622's boundary pin — which
 * is why it is written down rather than merely fixed.
 *
 * The remedy is the same each time: **drive the decision, do not read the file that contains it.**
 * `armDecision` and `armabilityOf` are exported and called with real shapes below. The two assertions
 * about the project's WORKFLOWS (`auto-arm.yml` calls `arm-pr`, `ci.yml` re-runs on `labeled`) are the
 * project's to make, not the tool's, and left this file with #3233.
 *
 * Nothing here calls `gh`: `mergeSafetyVerdict` takes its facts from its caller, and a lookup added inside it makes this file refuse to run without a token.
 *
 * And the ordinary case must be untouched. A hold that fires routinely is routed around; this
 * repository's own record of that is `A11Y_SKIP_VERIFY=1` reached for six times in one evening.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { armabilityOf, holdersOf, disarmVerdict, HOLD_PREFIX } from "../../pulls/pr-hold-state.ts";
import { mergeSafetyVerdict } from "../../pulls/merge-guard.ts";

/** A head sha that matches its branch tip -- the clean #294 case, so these tests isolate the hold. */
const HEAD = "1c81c2076c750203a1b49b152736e1fa57269b68";
import { sweepDecision } from "../../pulls/auto-arm-sweep-program.ts";
import { armDecision } from "../../pulls/arm-pr-program.ts";

/**
 * A file of the TOOL's own tree, `src` up one from here.
 *
 * @param file the path of the file, relative to `src`
 */
const readTool = (file: string) => readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), "utf8");

test("THE ORDINARY CASE IS UNTOUCHED -- an unheld PR with check runs still arms, exactly as today. A "
  + "hold that fires routinely is one that gets routed around, which is what `A11Y_SKIP_VERIFY=1` "
  + "reached for six times in one evening already proved here", () => {
  assert.equal(armabilityOf({ labels: ["ready", "backlog"] }).arm, true);
  assert.equal(sweepDecision({ labels: [], checkRunCount: 3 }).arm, true);
  assert.equal(sweepDecision({ labels: ["ready"], checkRunCount: 1 }).arm, true);
});

test("a held PR is refused, and the refusal NAMES THE RULING rather than the state when one was "
  + "recorded -- `held` sends a reader to the label; the ruling sends them to the thing they must do", () => {
  const ruled = armabilityOf({ labels: ["hold:ceo"], holdReason: "the guard keys on the field name, not the path" });
  assert.equal(ruled.arm, false);
  assert.match(ruled.reason, /the guard keys on the field name/);

  const bare = armabilityOf({ labels: ["hold:ceo"] });
  assert.equal(bare.arm, false);
  assert.match(bare.reason, /no reason was recorded/,
    "a hold with no reason must SAY it has none -- the next person carrying this PR current drops it in "
    + "good faith, and 'held' does not tell them what they are dropping");
});

test("DISARM IS VERIFIED FROM THE STATE, NEVER THE EXIT CODE -- `gh pr merge --disable-auto` returns "
  + "success on a PR that is already merging, having changed nothing. That is a verification sharing a "
  + "failure mode with the action, the shape that made a broken `exec` read as a flaky tool", () => {
  assert.equal(disarmVerdict({ autoMergeRequest: null }).disarmed, true);

  const stillArmed = disarmVerdict({ autoMergeRequest: { enabledAt: "2026-09-09T09:00:00Z" } });
  assert.equal(stillArmed.disarmed, false);
  assert.match(stillArmed.reason, /LOOKS held/,
    "labelled-but-armed is the most dangerous of the three states and the message must say so: it "
    + "merges on green while every reader of the label believes it cannot");
});

test("ONE PREDICATE, TWO CALLERS -- the hole opened because `is this PR held` was written twice and only "
  + "one copy was correct. A second CORRECT copy would be the same shape with a longer fuse", () => {
  assert.equal(sweepDecision({ labels: ["hold:x"], checkRunCount: 9 }).arm,
    armabilityOf({ labels: ["hold:x"] }).arm);
  assert.match(readTool("pulls/auto-arm-sweep-program.ts"), /from "\.\.\/auto-arm\/sweep-decision\.ts"/);
  assert.match(readTool("auto-arm/sweep-decision.ts"), /from "\.\.\/pulls\/pr-hold-state\.ts"/);
  assert.match(readTool("pulls/arm-pr-program.ts"), /from "\.\/pr-hold-state\.ts"/);
  assert.equal(/labels\.filter\(\(l\) => l\.startsWith\("session:"\)\)/.test(readTool("pulls/auto-arm-sweep-program.ts") + readTool("auto-arm/sweep-decision.ts")),
    false, "the sweep must not carry its own copy of the predicate any more");
});

test("THE PER-PR PATH'S OWN DECISION, driven rather than read -- a held PR is refused and an unheld one "
  + "is armed. The first version of this test asserted that the workflow CALLS the script and that the "
  + "script MENTIONS the predicate, and `npm run mutate` reported THE GUARD DID NOT BITE when the check "
  + "was disabled: asserting on wiring is not asserting on behaviour", () => {
  assert.equal(armDecision(["ready"]).arm, true);
  assert.equal(armDecision(["hold:ceo"]).arm, false);
  assert.equal(armDecision(["session:ceo"]).arm, true,
    "an OWNERSHIP label is not a hold -- the per-PR path must arm it, or #725 stops the org");
  assert.equal(armDecision([]).arm, true, "the ordinary case still arms");
});

test("UNREADABLE IS NOT UNHELD -- arm-pr refuses when it cannot read the labels, because the whole "
  + "failure being fixed is a merge that happened when nothing looked", () => {
  const verdict = armDecision(null);
  assert.equal(verdict.arm, false);
  assert.match(verdict.reason, /Unreadable is not unheld/);
});

test("holdersOf reads `hold:` and NOT `session:` -- an ownership label is not a hold, which is the "
  + "collision this namespace exists to end", () => {
  assert.deepEqual(holdersOf(["hold:a", "ready", "hold:b", "blocked"]), ["hold:a", "hold:b"]);
  assert.deepEqual(holdersOf(["blocked", "ready"]), []);
  assert.deepEqual(holdersOf(["session:orchestrator", "ready"]), [],
    "twelve PRs carried exactly this on 2026-09-09 to mark ownership; reading it as a hold is the defect");
  assert.equal(armabilityOf({ labels: ["session:orchestrator"] }).arm, true,
    "and the consequence that matters: an owned PR must still be armable");
  assert.equal(sweepDecision({ labels: ["blocked"], checkRunCount: 3 }).reason.includes("blocked"), true);
});


test("the label pr-hold WRITES is the label pr-hold READS BACK, and it yields the session name again", () => {
  const written = `${HOLD_PREFIX}worker-capture`;
  assert.deepEqual(holdersOf([written, "ready"]), [written]);
  assert.deepEqual(holdersOf([written]).map((label) => label.slice(HOLD_PREFIX.length)), ["worker-capture"]);
});

test("MUTATION: the row vocabulary and the hold vocabulary do not overlap -- one prefix must not be a "
  + "prefix of the other, or every row claim reads as a hold again", () => {
  assert.ok(!HOLD_PREFIX.startsWith("session:") && !"session:".startsWith(HOLD_PREFIX),
    `HOLD_PREFIX is ${HOLD_PREFIX}; if either prefix contains the other the split is cosmetic`);
});

test("THE REQUIRED GATE REFUSES A HELD PR, and the refusal names the holder and the way out", () => {
  const verdict = mergeSafetyVerdict({
    pr: { number: 819, headRefOid: HEAD }, branchTip: HEAD, prLabels: ["hold:ceo", "ready"] });
  assert.equal(verdict.code, 1, `expected REFUSED, got ${verdict.code}: ${verdict.reasons.join(" | ")}`);
  assert.match(verdict.reasons[0], /IS HELD by ceo/);
  assert.match(verdict.reasons[0], /pr:release/, "a refusal a reader cannot act on is one they route around");
});

test("CONTROL: an OWNERSHIP label is not a hold, and the normal case is a PR with no label at all -- a "
  + "required job refusing the normal case is how a gate gets bypassed", () => {
  assert.equal(mergeSafetyVerdict({ pr: { number: 1, headRefOid: HEAD }, branchTip: HEAD,
    prLabels: ["session:orchestrator", "ready"] }).code, 0);
  assert.equal(mergeSafetyVerdict({ pr: { number: 1, headRefOid: HEAD }, branchTip: HEAD,
    prLabels: [] }).code, 0);
  assert.equal(mergeSafetyVerdict({ pr: { number: 1, headRefOid: HEAD }, branchTip: HEAD }).code, 0,
    "and an omitted prLabels defaults to unheld, so every existing caller keeps its meaning");
});

test("MUTATION: UNREADABLE LABELS ARE CANNOT_ASK, NOT UNHELD -- and the message must not say `held`, "
  + "because `nobody looked` and `somebody holds it` send a reader to different places", () => {
  const verdict = mergeSafetyVerdict({
    pr: { number: 819, headRefOid: HEAD }, branchTip: HEAD, prLabels: null });
  assert.equal(verdict.code, 2, `expected CANNOT_ASK, got ${verdict.code}`);
  assert.match(verdict.reasons[0], /labels could not be read/);
  assert.match(verdict.reasons[0], /INCONCLUSIVE, not unheld/);
  assert.doesNotMatch(verdict.reasons[0], /IS HELD by/);
});

test("A CLOSED PR IS NEVER REFUSED FOR A HOLD -- it cannot merge, so the refusal protects nothing and "
  + "the red would be permanent", () => {
  const held = { prLabels: ["hold:ceo"], branchTip: HEAD };
  assert.equal(mergeSafetyVerdict({ ...held, pr: { number: 1, headRefOid: HEAD, state: "open" } }).code, 1);
  assert.equal(mergeSafetyVerdict({ ...held, pr: { number: 1, headRefOid: HEAD, state: "closed" } }).code, 0,
    "a closed PR carrying a stale hold label must not be red for ever");
  assert.equal(mergeSafetyVerdict({ ...held, pr: { number: 1, headRefOid: HEAD } }).code, 1,
    "and an omitted state is treated as open -- the refusing direction, since an unknown state must not "
    + "become a way past the hold");
});
