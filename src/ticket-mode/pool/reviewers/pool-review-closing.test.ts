// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer and the clock are injected fakes; nothing is spawned
/**
 * The reviewer's brief carries the closing word because a reviewer cannot see a run's sibling pull requests.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../../plugins/fakes/reviewer.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { briefOf } from "../../pool-reviewers/pool-reviewers.ts";
import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../../lib/code-unit-order.ts";

const REPOS = ["a11ign/one", "a11ign/two", "a11ign/three"];
const URLS = REPOS.map((repository) => `https://github.com/${repository}/pull/1`);
const [FIRST, SECOND, THIRD] = URLS;
const LAST_STEP = "Refs A11-253\n\nPartial: step 2 of 2\n";
const LAST_PULL = "Closes A11-253\n";

/**
 * A context whose one run, A11-253, holds the three pull requests the host has seeded (every one open, or as `states` says), with the run's own reads of their states in `pullStates` when given.
 * @param states the state of each seeded pull request by its address, open when not given
 * @param pullStates the states the run last read of its pull requests, when it read them
 */
function holdingThree(states: Partial<Record<string, "open" | "merged" | "closed">> = {}, pullStates?: Entry["pullStates"]) {
  const host = createFakeCodeHost("worker-bot");
  for (const [at, repository] of REPOS.entries()) host.seedPull(repository, 1, { state: states[URLS[at]] ?? "open" });
  const entry = { ticket: { key: "A11-253", description: "" }, review: REPOS.map((repository, at) => ({ repo: repository, url: URLS[at] })), ...(pullStates === undefined ? {} : { pullStates }) } as unknown as Entry;
  const context = { codeHost: host, settings: { plan: null, stateDir: temporaryDirectory("brief-closing-") }, store: { get: () => ({ entries: [entry] }) } } as unknown as PoolContext;
  return { ctx: context, host };
}

/**
 * `context` with its one run, of ticket `key`, holding the first pull request only.
 * @param context the context to copy
 * @param key the ticket key of the run
 */
const holdingOnlyFirst = (context: PoolContext, key: string): PoolContext =>
  ({ ...context, store: { get: () => ({ entries: [{ ticket: { key, description: "" }, review: [{ repo: "a11ign/one", url: FIRST }] }] }) } }) as unknown as PoolContext;

const bodied = (body: string) => ({ view: { body } }) as unknown as ReviewState;

/**
 * The closing word of the brief `briefOf` writes, with the siblings it names.
 * @param arguments_ the arguments `briefOf` is called with
 */
const closingOf = async (...arguments_: Parameters<typeof briefOf>) => {
  const brief = await briefOf(...arguments_);
  return brief.closing;
};

/**
 * The closing word of the brief `briefOf` writes, when it has one.
 * @param arguments_ the arguments `briefOf` is called with
 */
const wordOf = async (...arguments_: Parameters<typeof briefOf>) => {
  const closing = await closingOf(...arguments_);
  return closing?.word;
};

test("A11-274: a run holding three pull requests, two of them open, briefs the third's reviewer Refs, naming the two still open", async () => {
  const { ctx } = holdingThree();
  assert.deepEqual(await closingOf(ctx, THIRD, bodied(LAST_STEP)), { key: "A11-253", word: "refs", open: [FIRST, SECOND], merged: [] });
});

test("A11-274: once the other two have merged, the third's brief is Closes, naming them", async () => {
  const { ctx } = holdingThree({ [FIRST]: "merged", [SECOND]: "merged" });
  assert.deepEqual(await closingOf(ctx, THIRD, bodied(LAST_PULL)), { key: "A11-253", word: "closes", open: [], merged: [FIRST, SECOND] });
});

test("A11-274: a sibling the run read merged is merged, and the host is not asked for it", async () => {
  const { ctx, host } = holdingThree({}, { [FIRST]: "merged", [SECOND]: "merged" });
  assert.equal(await wordOf(ctx, THIRD, bodied(LAST_PULL)), "closes", "the run read both merged, whatever the host's seed says");
  assert.deepEqual(host.calls.filter((call) => call.startsWith("readPullState")), [], "a merge is final, so the host is not asked");
});

test("A11-274: a sibling the run read open or closed is read from the host again, since it may have merged or reopened since", async () => {
  const { ctx } = holdingThree({ [FIRST]: "merged", [SECOND]: "open" }, { [FIRST]: "open", [SECOND]: "closed" });
  assert.deepEqual(await closingOf(ctx, THIRD, bodied(LAST_STEP)), { key: "A11-253", word: "refs", open: [SECOND], merged: [FIRST] });
});

test("A11-274: a sibling whose state cannot be read leaves the word out, and the reviewer judges it as before", async () => {
  const { ctx } = holdingThree();
  const unread = { ...ctx, codeHost: { ...ctx.codeHost, readPullState: async (url: string) => (url === SECOND ? null : "MERGED") } } as PoolContext;
  assert.equal("closing" in await briefOf(unread, THIRD, bodied(LAST_STEP)), false);
});

test("A11-274: a pull request no run holds has no word, and neither has a run's only pull request whose body has no Partial: line", async () => {
  const { ctx } = holdingThree();
  assert.equal("closing" in await briefOf(ctx, "https://github.com/a11ign/four/pull/1", bodied(LAST_STEP)), false, "one a person opened");
  const alone = holdingOnlyFirst(ctx, "A11-1");
  assert.equal("closing" in await briefOf(alone, FIRST, bodied("Closes A11-1\n")), false);
  assert.equal(await wordOf(alone, FIRST, bodied("Refs A11-1\n\nPartial: step 1 of 3\n")), "refs", "a step that is not the last says Refs, with no sibling");
});

test("HEY-140: a pass of an open-ended loop, with no step and no sibling, is briefed Refs, and so is one whose siblings have all merged", async () => {
  const pass = bodied("Refs A11-253\n\nPartial: pass 2 of the development loop (open-ended)\n");
  const { ctx } = holdingThree({ [FIRST]: "merged", [SECOND]: "merged" });
  assert.equal(await wordOf(ctx, THIRD, pass), "refs");
  const alone = holdingOnlyFirst(ctx, "A11-253");
  assert.deepEqual(await closingOf(alone, FIRST, pass), { key: "A11-253", word: "refs", open: [], merged: [] });
});

test("HEY-140: a run's only recorded pull request whose Partial: line does not leave the ticket to do has no word, so the reviewer judges it as before", async () => {
  const { ctx } = holdingThree();
  const alone = holdingOnlyFirst(ctx, "A11-1");
  for (const line of ["The ticket completes when both have merged.", "none; this is the last step", "<what remains>"]) {
    assert.equal("closing" in await briefOf(alone, FIRST, bodied(`Refs A11-1\n\nPartial: ${line}\n`)), false, line);
  }
});

test("A11-274: the word reaches the reviewer the pool starts on a sweep", async () => {
  await loadReviewerGate();
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => 0 });
  const host = createFakeCodeHost("worker-bot");
  const urls = [1, 2].map((number) => host.seedPull("a11ign/nbl-ui-netbox", number, { head: `h${number}`, body: "Refs NBF-1\n\nPartial: step 1 of 1\n", settled: true, trust: "inside" }).url);
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", review: urls.map((url) => ({ repo: "nbl-ui-netbox", url })) }] });
  await fixture.restart({ codeHost: host, reviewer }).reviewNewHeads();
  const told = new Map(reviewer.started.map(({ pr }, at) => [pr, reviewer.briefs[at]?.closing]));
  assert.deepEqual(told.keys().toArray().toSorted(compareCodeUnits), urls.toSorted(compareCodeUnits), "both heads are started");
  assert.deepEqual(told.get(urls[1]), { key: "NBF-1", word: "refs", open: [urls[0]], merged: [] });
});
