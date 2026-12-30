/**
 * A hold that waits for a row nobody is working never ends, so the take refuses it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseWaits } from "../../holds/wait-condition.ts";
import { holdOverFake } from "../../plugins/fakes/pulls/pr-hold-cli.test.support.ts";
import type { HoldTarget, PullRequestRef } from "../../pulls/pr-state/pr-hold-state.ts";
import { holdTargetIdleReason } from "../../pulls/pr-state/pr-hold-state.ts";
import { WAIT_MARKER } from "../../wait-condition/declared-waits.ts";
import type { TargetRow } from "./pr-hold-idle-target.types.ts";

const FIRST = "a11ign/a11ign";
const KEYED = "a11ign/agent-org";
const waitOf = (value: string) => parseWaits(`Waiting-for: ${value}`)[0];
const target = (value: string, fact: Partial<HoldTarget["fact"]> = {}): HoldTarget => ({
  wait: waitOf(value), fact: { state: "open", labels: ["ready", "lane:any"], resolvedAt: null, changedAt: null, ...fact } });
const NO_PULL_REQUESTS: PullRequestRef[] = [];
const A_PULL_REQUEST: PullRequestRef[] = [{ number: 518, repo: KEYED }];

test("POSITIVE CONTROL: the #4524 fixture (open, `ready`, no claim, no pull request) has a reason, and it names the row and what is missing", () => {
  const reason = holdTargetIdleReason(target(`closed ${FIRST}#4524`), { openPullRequests: NO_PULL_REQUESTS });
  assert.ok(reason !== null, "the one case the rule exists for must read as idle, or every `null` below is a rule that never fires");
  assert.match(reason, /a11ign\/a11ign#4524 is OPEN, nobody holds it/);
  assert.match(reason, /no open pull request closes it/);
});

test("a claim, or an open pull request, is not idle: `in-progress`, a `session:` label (alone), and a closing pull request each read null", () => {
  const closed = `closed ${FIRST}#4524`;
  assert.equal(holdTargetIdleReason(target(closed, { labels: ["ready", "in-progress"] }), { openPullRequests: NO_PULL_REQUESTS }), null);
  assert.equal(holdTargetIdleReason(target(closed, { labels: ["session:worker-4524"] }), { openPullRequests: NO_PULL_REQUESTS }), null);
  assert.equal(holdTargetIdleReason(target(closed), { openPullRequests: A_PULL_REQUEST }), null);
});

test("the question does not apply to a `manual`, `merged`, `labelled` or `unlabelled` wait, or to a target already closed", () => {
  const facts = { openPullRequests: NO_PULL_REQUESTS };
  assert.equal(holdTargetIdleReason(target("manual"), facts), null);
  assert.equal(holdTargetIdleReason(target(`merged ${FIRST}#4524`), facts), null);
  assert.equal(holdTargetIdleReason(target(`labelled ready ${FIRST}#4524`), facts), null);
  assert.equal(holdTargetIdleReason(target(`unlabelled hold ${FIRST}#4524`), facts), null);
  assert.equal(holdTargetIdleReason(target(`closed ${FIRST}#4524`, { state: "closed" }), facts), null);
});

const PROJECT = { first: FIRST, keyed: { "agent-org": KEYED } };
const AGENT_ORG_550 = "550";
const UNTIL_4524 = `closed ${FIRST}#4524`;

async function assertTakenWithMarker(name: string, facts: Record<string, TargetRow>) {
  const taken = await take(facts, `--until=${UNTIL_4524}`);
  assert.equal(taken.status, 0, `${name}: ${taken.stderr}`);
  assert.deepEqual(taken.pr.labels, ["hold:ceo", "rearm-on-release"], `${name}: the hold landed`);
  assert.deepEqual(taken.pr.comments, [`${WAIT_MARKER}\nHeld by \`ceo\`.\nWaiting-for: ${UNTIL_4524}`], `${name}: and its marker`);
}

async function assertTakenWithoutRowRead(until: string) {
  const taken = await take(row(["ready"]), `--until=${until}`);
  assert.equal(taken.status, 0, `${until}: ${taken.stderr}`);
  assert.deepEqual(taken.pr.labels, ["hold:ceo", "rearm-on-release"]);
  assert.deepEqual(rowReads(taken.asked), [], `${until}: nothing about a claimant was asked`);
}

/**
 * Takes a hold on agent-org#550 over the fake code host, which holds that pull request (armed, unlabelled), the rows in `rows` (by `repo#n`, `n` for agent-org's own) and the open pull requests that close the
 * first repository's #4524; every row it does not hold is one it cannot read. Returns what the command said, the pull request afterwards and every operation of the code host it asked.
 * @param rows the code host's rows, keyed by `repo#n` (`n` alone for agent-org's own)
 * @param argv the command-line words after the pull request number
 */
async function take(rows: Record<string, TargetRow>, ...argv: string[]) {
  const closing = Object.fromEntries(Object.values(rows).flatMap((row) => row.closedBy ?? []).map((number) => [number, { closes: [`${FIRST}#4524`] }]));
  const run = await holdOverFake(PROJECT, { home: KEYED, repos: { [KEYED]: {
    pulls: { [AGENT_ORG_550]: { armed: true }, ...closing },
    rows: Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, { state: row.state, labels: row.labels }])),
  } } }, AGENT_ORG_550, "--repo-key=agent-org", "--session=ceo", ...argv);
  const held = run.repos[KEYED];
  return { ...run, pr: held.pulls[Number(AGENT_ORG_550)], written: held.written };
}

const row = (labels: string[], closedBy: number[] = []): Record<string, TargetRow> => ({ [`${FIRST}#4524`]: { state: "OPEN", labels, closedBy } });
const rowReads = (asked: string[]) => asked.filter((call) => call.startsWith("holdTargetRowOf"));

test("REFUSED: `--until=closed #4524` on an open, unclaimed row with no pull request exits 1, names the way out, and makes no write at all", async () => {
  const refused = await take(row(["ready", "lane:any"]), `--until=${UNTIL_4524}`);
  assert.equal(refused.status, 1, `${refused.stderr}\n${refused.asked.join("\n")}`);
  assert.match(refused.stderr, /^REFUSING --until="closed a11ign\/a11ign#4524": a11ign\/a11ign#4524 is OPEN, nobody holds it/m);
  assert.match(refused.stderr, /no open pull request closes it/);
  assert.match(refused.stderr, /Nothing was written\. Merge agent-org#550 and let the row rebase/);
  assert.match(refused.stderr, /--until=manual/);
  assert.deepEqual(refused.pr.labels, [], "no hold label");
  assert.deepEqual(refused.pr.comments, [], "no marker comment");
  assert.equal(refused.pr.armed, true, "and it was not disarmed");
  assert.deepEqual(refused.written, [], "the label call is never reached: no edit, comment or merge");
  assert.deepEqual(refused.asked, [`holdTargetRowOf ${FIRST}#4524`], "the one read the decision needs, and nothing after it");
});

test("CONTROL: the same hold is TAKEN when the row carries `in-progress`, or a `session:` label, or has an open pull request that closes it", async () => {
  for (const [name, facts] of [
    ["in-progress", row(["in-progress", "started"])],
    ["a session label", row(["session:worker-4524"])],
    ["an open closing pull request", row(["ready"], [518])],
  ] as const) {
    await assertTakenWithMarker(name, facts);
  }
});

test("CONTROL: a `manual` hold and a `merged` hold are not refused by this rule, and read no row", async () => {
  for (const until of ["manual", `merged ${KEYED}#518`]) {
    await assertTakenWithoutRowRead(until);
  }
});

test("a target that cannot be read is NOT refused: the hold is taken as asked, with a note, because absence is not proof it is idle", async () => {
  const taken = await take({}, `--until=${UNTIL_4524}`);
  assert.equal(taken.status, 0, taken.stderr);
  assert.match(taken.stderr, /NOTE: could not read a11ign\/a11ign#4524, so whether anybody is working it was not checked/);
  assert.deepEqual(taken.pr.labels, ["hold:ceo", "rearm-on-release"]);
});

test("a bare `#4524` names the held pull request's OWN repository, and is read there", async () => {
  const taken = await take({ "4524": { labels: ["ready"] } }, "--until=closed #4524");
  assert.equal(taken.status, 1, taken.stderr);
  assert.match(taken.stderr, /a11ign\/agent-org#4524 is OPEN, nobody holds it/);
  assert.equal(rowReads(taken.asked)[0], `holdTargetRowOf ${KEYED}#4524`);
});

test("a release is untouched: it does not read a row", async () => {
  const released = await take(row(["ready"]), "--release", `--until=${UNTIL_4524}`);
  assert.deepEqual(rowReads(released.asked), [], "a release does not ask who is working the target");
});
