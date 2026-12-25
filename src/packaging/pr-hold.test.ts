/**
 * TAKING A HOLD MUST NOT SUCCEED SILENTLY OVER SOMEBODY ELSE'S (#266).
 *
 * `gh pr edit --add-label` is idempotent, so taking a PR another session holds succeeds and prints the
 * same nothing as taking a free one. That is this repo's most-recorded shape — an operation whose
 * success says nothing about what it did — so the decision is a pure function with three distinct
 * outcomes, and the two that matter cannot be produced on demand against a live API.
 * The unit tests call only pure functions, so none reaches gh; the tests that run the CLI do so over a gh stub.
 * A steal names the holders it displaces and then reads the labels back, because two label writes can half-succeed and a zero exit only means the request was accepted.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { holdDecision } from "../pulls/pr-hold.ts";
import { armVerdict, disarmVerdict, REARM_LABEL } from "../pulls/pr-hold-state.ts";
import { holdOverFake, type HoldPull, type HoldRepoSpec } from "../plugins/fakes/pr-hold-cli.test.support.ts";

test("an unheld PR is taken, and says it was unheld", () => {
  const decision = holdDecision({ holders: [], session: "worker-capture", steal: false });
  assert.equal(decision.act, true);
  assert.equal(decision.code, 0);
  assert.match(decision.message, /unheld/);
});

test("a PR you already hold is a NO-OP, not a second take", () => {
  const decision = holdDecision({ holders: ["worker-capture"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.equal(decision.code, 0, "already holding it is success, not refusal");
  assert.match(decision.message, /already hold it/);
});

test("a PR somebody else holds is REFUSED, and the holder is named", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.equal(decision.code, 1);
  assert.match(decision.message, /dispatcher holds it/,
    "'refused' and 'refused, dispatcher holds it' are different instructions");
  assert.match(decision.message, /--steal/, "and it must name the way through, or it reads as a dead end");
});

test("--steal acts, and SAYS WHOSE hold it took — the whole point of not being silent", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: true });
  assert.equal(decision.act, true);
  assert.match(decision.message, /STEALING from dispatcher/,
    "a bypass that does not name who it displaced is a bypass nobody can audit");
});

test("a PR held by me AND somebody else is still a collision", () => {
  const decision = holdDecision({ holders: ["worker-capture", "dispatcher"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.equal(decision.code, 1);
  assert.match(decision.message, /dispatcher/);
});

test("a steal NAMES who it displaces, so the caller can actually remove them", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: true });
  assert.equal(decision.act, true);
  assert.deepEqual(decision.displaces, ["dispatcher"],
    "printing 'STEALING from X' while displacing nobody is how #268 left two holders on one PR");
});

test("a steal from SEVERAL holders displaces all of them", () => {
  const decision = holdDecision({ holders: ["dispatcher", "worker-judge"], session: "worker-capture", steal: true });
  assert.deepEqual(decision.displaces, ["dispatcher", "worker-judge"]);
});

test("taking an UNHELD PR displaces nobody — no spurious removals", () => {
  assert.deepEqual(holdDecision({ holders: [], session: "worker-capture", steal: false }).displaces, []);
});

test("a REFUSED take displaces nobody, however many hold it", () => {
  const decision = holdDecision({ holders: ["dispatcher"], session: "worker-capture", steal: false });
  assert.equal(decision.act, false);
  assert.deepEqual(decision.displaces, []);
});

test("your own label is never in `displaces` — re-stealing must not remove yourself", () => {
  const decision = holdDecision({ holders: ["worker-capture", "dispatcher"], session: "worker-capture", steal: true });
  assert.deepEqual(decision.displaces, ["dispatcher"],
    "removing your own label as part of taking the hold would end with the PR unheld");
});

test("armVerdict reads the STATE, not the exit code — non-null autoMergeRequest is the only proof", () => {
  assert.equal(armVerdict({ autoMergeRequest: { mergeMethod: "MERGE" } }).armed, true);
});

test("MUTATION: a null autoMergeRequest after arming is NOT armed, however `gh pr merge` exited", () => {
  const verdict = armVerdict({ autoMergeRequest: null });
  assert.equal(verdict.armed, false);
  assert.match(verdict.reason, /STILL UNARMED/);
  assert.match(verdict.reason, /gh pr merge --auto --merge/, "the message must be followable");
});

test("MUTATION: an UNREADABLE PR is not armed either — unverified is not armed, the mirror of the disarm rule", () => {
  assert.equal(armVerdict(null).armed, false);
});

test("the re-arm label is a real, distinct label — the take records what the release cannot recover", () => {
  assert.equal(REARM_LABEL, "rearm-on-release");
  assert.ok(!REARM_LABEL.startsWith("session:"),
    "it must not collide with the hold vocabulary `claimStatus` parses, or a hold marker becomes a holder");
});

test("armVerdict and disarmVerdict are OPPOSITE readings of the same field, not two spellings of one", () => {
  const armed = { autoMergeRequest: { mergeMethod: "MERGE" } };
  assert.equal(armVerdict(armed).armed, true);
  assert.equal(disarmVerdict(armed).disarmed, false);
  assert.equal(armVerdict({ autoMergeRequest: null }).armed, false);
  assert.equal(disarmVerdict({ autoMergeRequest: null }).disarmed, true);
});

test("MUTATION: a MERGED PR is not `disarmed` -- reporting it so makes takeHold announce a hold over a "
  + "PR that has already landed", () => {
  const verdict = disarmVerdict({ autoMergeRequest: null, state: "MERGED" });
  assert.equal(verdict.disarmed, false, "this is the reassuring direction, which is the one that matters");
  assert.match(verdict.reason, /ALREADY MERGED/);
});

test("REST's spelling too -- `merged: true` with state `closed`, since `closed` alone does not "
  + "distinguish a merged PR from one somebody shut", () => {
  assert.equal(disarmVerdict({ autoMergeRequest: null, state: "closed", merged: true }).disarmed, false);
  assert.equal(disarmVerdict({ autoMergeRequest: null, state: "closed", merged: false }).disarmed, true,
    "a PR somebody CLOSED really is disarmed -- only a merge is the special case");
});

test("MUTATION: a MERGED PR is not `unarmed` either -- the mirror, and it would send an operator to "
  + "re-arm something that has already landed", () => {
  const verdict = armVerdict({ autoMergeRequest: null, state: "MERGED" });
  assert.equal(verdict.armed, true);
  assert.match(verdict.reason, /MERGED/);
});

test("CONTROL: the ordinary readings are untouched -- null is disarmed, non-null is armed", () => {
  assert.equal(disarmVerdict({ autoMergeRequest: null, state: "OPEN" }).disarmed, true);
  assert.equal(armVerdict({ autoMergeRequest: { mergeMethod: "MERGE" }, state: "OPEN" }).armed, true);
  assert.equal(armVerdict({ autoMergeRequest: null, state: "OPEN" }).armed, false);
  assert.equal(disarmVerdict(null).disarmed, true,
    "and an unreadable PR keeps whatever it meant before -- this row does not change that question");
});

test("#822's two writes are verified the SAME WAY -- the source proves the marker is read back, not "
  + "trusted to `gh pr edit`'s exit code", () => {
  const src = readFileSync(
    fileURLToPath(new URL("../pulls/pr-hold.ts", import.meta.url)), "utf8");
  const marker = src.slice(src.indexOf("function markForRearm"));
  const body = marker.slice(0, marker.indexOf("\n}"));
  assert.match(body, /prLabels\(pr\.number, pr\.repo\)/,
    "it must ASK the PR what it now carries -- an exit code says the request was accepted");
  assert.match(body, /includes\(REARM_LABEL\)/);
  assert.doesNotMatch(body, /return true;\s*$/,
    "no path may report success without the read");

  assert.match(src, /!markForRearm\(pr\)/,
    "and takeHold must ACT on the answer: an unverified marker is a re-arm that silently will not happen");
  const bodyOf = (name: string) => src.slice(src.indexOf(`function ${name}(`)).split("\n}")[0]!;
  assert.match(bodyOf("takeHold"), /disarmUnderHold\(/, "takeHold must reach the disarm that says it");
  assert.match(bodyOf("disarmUnderHold"), /could not mark it/,
    "the refusal must say what will happen next -- `pr:release` leaving the PR unarmed is the "
    + "consequence, and a message naming only the failed write does not tell the operator that");
});

const PR_HOLD_CLI = fileURLToPath(new URL("../pulls/pr-hold.ts", import.meta.url));
/** The exit code pr-hold.ts documents for DISPLACED_NOT_HELD. */
const DISPLACED_NOT_HELD_EXIT = 3;
const PR = "9001";
const FIRST = "a11ign/a11ign";
const PROJECT = { first: FIRST, keyed: {} };
const LABEL_WRITE = `editHeldPullLabel #${PR}`;

/**
 * The label writes the command asked of the code host, in order, as `add hold:x` / `remove hold:x`.
 * @param asked the calls the command made on the code host, in order
 */
const labelWrites = (asked: string[]) => asked.flatMap((call) => /^editHeldPullLabel (add|remove) (\S+)/.exec(call)?.slice(1).join(" ") ?? []);

/** Runs `pr-hold.ts` for PR 9001 over the fake code host holding `pull` (and what else `repository` says), with `argv` after the number. */
async function holdOver(pull: HoldPull, repository: HoldRepoSpec, ...argv: string[]) {
  const run = await holdOverFake(PROJECT, { home: FIRST, repos: { [FIRST]: { ...repository, pulls: { [PR]: pull } } } }, PR, ...argv);
  const held = run.repos[FIRST];
  return { ...run, labels: held.pulls[PR].labels, comments: held.pulls[PR].comments, repoLabels: held.repoLabels };
}

test("#1481 ACCEPTANCE: a --steal removes the other hold, then the ADD fails -- exit 3 naming the removed label, never 1", async () => {
  const result = await holdOver({ labels: ["hold:dispatcher", "lane:any"] }, { refuse: { [`${LABEL_WRITE} add hold:worker-judge`]: "simulated: API rate limit already exceeded" } },
    "--session=worker-judge", "--steal");
  assert.equal(result.status, DISPLACED_NOT_HELD_EXIT, `a failure after a landed removal must be DISPLACED_NOT_HELD; got ${result.status}: ${result.stderr}`);
  assert.match(result.stdout, /#9001: STEALING from dispatcher/);
  assert.match(result.stderr, /^#9001: DISPLACED BUT NOT HELD \(exit 3\) -- removed hold:dispatcher; /m);
  assert.match(result.stderr, /hold:worker-judge was NOT added: [\s\S]*simulated: API rate limit already exceeded/);
  assert.deepEqual(result.labels, ["lane:any"], "the removal LANDED and the add did not -- read from the world's state");
  assert.deepEqual(labelWrites(result.asked), ["remove hold:dispatcher", "add hold:worker-judge"], "the removal precedes the failing add, and nothing else is written");
});

test("#1481: a steal from TWO holders whose second removal fails -- exit 3 naming only the removal that landed", async () => {
  const result = await holdOver({ labels: ["hold:dispatcher", "hold:worker-capture"] }, { refuse: { [`${LABEL_WRITE} remove hold:worker-capture`]: "simulated: removing hold:worker-capture failed" } },
    "--session=worker-judge", "--steal");
  assert.equal(result.status, DISPLACED_NOT_HELD_EXIT, result.stderr);
  assert.match(result.stderr, /-- removed hold:dispatcher; the next label write failed, so hold:worker-judge was NOT added/);
  assert.doesNotMatch(result.stderr, /removed hold:dispatcher, hold:worker-capture/);
  assert.deepEqual(result.labels, ["hold:worker-capture"]);
});

test("#1481 CONTROL: the FIRST removal fails -- nothing landed, so it exits 1 as before, with no DISPLACED report", async () => {
  const result = await holdOver({ labels: ["hold:dispatcher"] }, { refuse: { [`${LABEL_WRITE} remove hold:dispatcher`]: "simulated: removing hold:dispatcher failed" } },
    "--session=worker-judge", "--steal");
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stderr, /DISPLACED BUT NOT HELD/);
  assert.deepEqual(result.labels, ["hold:dispatcher"], "nothing was written");
  assert.deepEqual(labelWrites(result.asked), ["remove hold:dispatcher"], "the add is never reached");
});

test("#1481 CONTROL: every write succeeds -- exit 0, and the PR is held by this session alone", async () => {
  const result = await holdOver({ labels: ["hold:dispatcher"] }, {}, "--session=worker-judge", "--steal");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.labels, ["hold:worker-judge"]);
  assert.match(result.stdout, /#9001 is now held by worker-judge, and dispatcher no longer holds it/);
});

test("#2996: a take records WHY as a marker comment, `--until` as a readable `Waiting-for:` line and no `--until` as an honest 'no condition' note", async () => {
  const until = await holdOver({}, {}, "--session=ceo", "--until=closed #2867");
  assert.equal(until.status, 0, until.stderr);
  assert.equal(until.comments.length, 1);
  assert.match(until.comments[0], /^<!-- pr-hold-until -->\nHeld by `ceo`\.\nWaiting-for: closed #2867$/);
  const none = await holdOver({}, {}, "--session=ceo");
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.comments[0], /No condition was named/);
  assert.doesNotMatch(none.comments[0], /Waiting-for:/, "a hold with no reason must not inherit one");
});

test("#1481: the header documents exit 3, DISPLACED_NOT_HELD", () => {
  const header = readFileSync(PR_HOLD_CLI, "utf8").split("import ")[0];
  assert.match(header, /^ \*\s+3\s+DISPLACED_NOT_HELD -- a --steal REMOVED another session's hold/m);
});

test("#3862 ACCEPTANCE: the first hold by a session ASKS for its label to be made, with the description the hand-made ones carry, and holds the PR", async () => {
  const result = await holdOver({}, { repoLabels: ["lane:any"] }, "--session=worker-new");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.labels, ["hold:worker-new"], "read from the world's state: the label LANDED on the PR");
  assert.deepEqual(result.repoLabels, ["lane:any", "hold:worker-new"], "and the repository holds it now: the add was made with a description to make it with");
  assert.ok(result.asked.includes(`editHeldPullLabel add hold:worker-new (made with "This PR is HELD by worker-new and must not merge.") ${FIRST}#${PR}`), JSON.stringify(result.asked));
});

test("#3862 CONTROL: a label that already exists is held with, and the repository's labels are as they were", async () => {
  const result = await holdOver({}, { repoLabels: ["hold:worker-old"] }, "--session=worker-old");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.repoLabels, ["hold:worker-old"]);
  assert.deepEqual(result.labels, ["hold:worker-old"]);
});

test("#3862: a refusal of the add is raised, exit 1 `REFUSED-nothing-done`, and nothing is made or held", async () => {
  const result = await holdOver({}, { repoLabels: [], refuse: { [`${LABEL_WRITE} add hold:worker-new`]: "simulated: API rate limit already exceeded" } }, "--session=worker-new");
  assert.equal(result.status, 1, "REFUSED-nothing-done, as before");
  assert.match(result.stderr, /simulated: API rate limit already exceeded/);
  assert.deepEqual(result.repoLabels, [], "a rate limit is not a missing label");
  assert.deepEqual(result.labels, []);
});
